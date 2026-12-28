using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

public sealed record RecoveryTransactionManifest(
    int SchemaVersion,
    string TransactionId,
    string DeviceId,
    string SessionId,
    string CreatedAtUtc,
    string BaselineSnapshotJson,
    string BaselineSha256,
    string? AttemptId = null);

public sealed record RecoveryTransactionJournalEntry(
    long Sequence,
    string TransactionId,
    string State,
    string RecordedAtUtc,
    string PreviousEntrySha256,
    string EntrySha256);

public sealed record RecoveryAdapterProgressEntry(
    long Sequence,
    string TransactionId,
    string AdapterId,
    string Stage,
    string RecordedAtUtc,
    string PreviousEntrySha256,
    string EntrySha256);

public interface IProtectedRecoveryTransactionStore
{
    Task CreateAsync(RecoveryTransactionManifest manifest, CancellationToken cancellationToken);
    Task<RecoveryTransactionManifest?> ReadActiveAsync(CancellationToken cancellationToken);
    Task<IReadOnlyList<RecoveryTransactionJournalEntry>> ReadJournalAsync(string transactionId, CancellationToken cancellationToken);
    Task<RecoveryAdapterProgressEntry> RecordAdapterProgressAsync(
        string transactionId, string adapterId, string stage, CancellationToken cancellationToken);
    Task<IReadOnlyList<RecoveryAdapterProgressEntry>> ReadAdapterProgressAsync(
        string transactionId, CancellationToken cancellationToken);
    Task<RecoveryTransactionJournalEntry> TransitionAsync(
        string transactionId, string nextState, CancellationToken cancellationToken);
    Task<RecoveryTransactionJournalEntry> CompleteVerifiedRestorationAsync(
        string transactionId, long expectedJournalSequence, string expectedJournalEntrySha256,
        CancellationToken cancellationToken);
}

/// <summary>
/// SYSTEM/Administrators-only durable transaction metadata store.
/// Writes immutable baseline manifests and a hash-linked append-only state journal.
/// </summary>
public sealed class ProtectedRecoveryTransactionStore : IProtectedRecoveryTransactionStore
{
    private static readonly HashSet<string> States = new(StringComparer.Ordinal)
    {
        "Captured", "LockdownApplying", "Locked", "ReleaseRequested", "EmergencyReleaseRequested",
        "Restoring", "Restored", "RecoveryRequired", "EmergencyReleased"
    };
    private static readonly IReadOnlyDictionary<string, HashSet<string>> AllowedTransitions =
        new Dictionary<string, HashSet<string>>(StringComparer.Ordinal)
        {
            ["Captured"] = Set("LockdownApplying", "RecoveryRequired"),
            ["LockdownApplying"] = Set("Locked", "RecoveryRequired"),
            ["Locked"] = Set("ReleaseRequested", "EmergencyReleaseRequested", "RecoveryRequired"),
            ["ReleaseRequested"] = Set("Restoring", "RecoveryRequired"),
            ["EmergencyReleaseRequested"] = Set("Restoring", "RecoveryRequired"),
            ["Restoring"] = Set("Restored", "RecoveryRequired"),
            ["RecoveryRequired"] = Set("Restoring", "EmergencyReleaseRequested"),
            ["Restored"] = Set(),
            ["EmergencyReleased"] = Set()
        };

    private static HashSet<string> Set(params string[] values) => new(values, StringComparer.Ordinal);
    private readonly string _root;
    private readonly string _mutexName;
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    public ProtectedRecoveryTransactionStore()
        : this(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            "ExamGuard", "Recovery", "Transactions"), @"Global\ExamGuard.Recovery.TransactionStore") { }

    internal ProtectedRecoveryTransactionStore(string root, string mutexName)
    {
        _root = root ?? throw new ArgumentNullException(nameof(root));
        _mutexName = string.IsNullOrWhiteSpace(mutexName) ? throw new ArgumentException("Mutex required.") : mutexName;
    }

    public Task CreateAsync(RecoveryTransactionManifest manifest, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(manifest);
        ValidateManifest(manifest);
        return WithLockAsync(async () =>
        {
            Directory.CreateDirectory(_root);
            ProtectDirectory(_root);
            var manifestPath = ManifestPath(manifest.TransactionId);
            if (File.Exists(manifestPath))
                throw new InvalidOperationException("A transaction manifest already exists; manifests are immutable.");

            var activePath = Path.Combine(_root, "active-transaction.json");
            if (File.Exists(activePath))
                throw new InvalidOperationException("An active recovery transaction already exists.");

            // Write the immutable manifest and its first journal record before publishing
            // the active pointer. A crash can leave harmless orphan files, never an active
            // transaction whose initial journal entry was not durably recorded.
            await AtomicWriteAsync(manifestPath, JsonSerializer.Serialize(manifest, _json), cancellationToken);
            await AppendJournalAsync(manifest.TransactionId, "Captured", cancellationToken);
            await AtomicWriteAsync(activePath, JsonSerializer.Serialize(new ActivePointer(manifest.TransactionId), _json), cancellationToken);
        }, cancellationToken);
    }

    public Task<RecoveryTransactionManifest?> ReadActiveAsync(CancellationToken cancellationToken) =>
        WithLockAsync(async () =>
        {
            var activePath = Path.Combine(_root, "active-transaction.json");
            if (!File.Exists(activePath)) return null;
            var pointer = JsonSerializer.Deserialize<ActivePointer>(
                await File.ReadAllTextAsync(activePath, cancellationToken), _json)
                ?? throw new InvalidDataException("Active transaction pointer is corrupt.");
            if (!Guid.TryParse(pointer.TransactionId, out _))
                throw new InvalidDataException("Active transaction pointer has an invalid identifier.");
            var path = ManifestPath(pointer.TransactionId);
            if (!File.Exists(path)) throw new InvalidDataException("Active transaction manifest is missing.");
            var manifest = JsonSerializer.Deserialize<RecoveryTransactionManifest>(
                await File.ReadAllTextAsync(path, cancellationToken), _json)
                ?? throw new InvalidDataException("Active transaction manifest is corrupt.");
            ValidateManifest(manifest);
            if (!string.Equals(manifest.TransactionId, pointer.TransactionId, StringComparison.Ordinal))
                throw new InvalidDataException("Active pointer and manifest do not match.");
            var journal = await ReadJournalWithoutLockAsync(pointer.TransactionId, cancellationToken);
            if (journal.Count == 0)
                throw new InvalidDataException("Active pointer has no journal history.");
            if (journal[^1].State is "Restored" or "EmergencyReleased")
            {
                // Recover the crash window where the terminal journal record was flushed
                // but the active-pointer deletion had not yet completed.
                File.Delete(activePath);
                return null;
            }
            return manifest;
        }, cancellationToken);

    public Task<RecoveryTransactionJournalEntry> TransitionAsync(
        string transactionId, string nextState, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(transactionId, out _) || !States.Contains(nextState))
            throw new InvalidDataException("Transaction ID or recovery state is invalid.");
        if (nextState is "Restored" or "EmergencyReleased")
            throw new InvalidOperationException("Terminal release states can only be reached through a separately verified restoration completion path.");
        return WithLockAsync(async () =>
        {
            var active = await ReadActiveWithoutLockAsync(cancellationToken);
            if (active is null || !string.Equals(active.TransactionId, transactionId, StringComparison.Ordinal))
                throw new InvalidOperationException("Only the active transaction can change state.");
            var history = await ReadJournalWithoutLockAsync(transactionId, cancellationToken);
            if (history.Count == 0)
                throw new InvalidDataException("Transaction journal has no initial state.");
            var currentState = history[^1].State;
            if (!AllowedTransitions.TryGetValue(currentState, out var allowed) || !allowed.Contains(nextState))
                throw new InvalidOperationException($"Illegal recovery state transition: {currentState} -> {nextState}.");
            var entry = await AppendJournalAsync(transactionId, nextState, cancellationToken);
            if (nextState is "Restored" or "EmergencyReleased")
                File.Delete(Path.Combine(_root, "active-transaction.json"));
            return entry;
        }, cancellationToken);
    }

    /// <summary>
    /// Appends Restored only if the exact Restoring journal entry that was verified is still current.
    /// </summary>
    public Task<RecoveryTransactionJournalEntry> CompleteVerifiedRestorationAsync(
        string transactionId, long expectedJournalSequence, string expectedJournalEntrySha256,
        CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(transactionId, out _) || expectedJournalSequence <= 0 ||
            string.IsNullOrWhiteSpace(expectedJournalEntrySha256) || expectedJournalEntrySha256.Length != 64)
            throw new InvalidDataException("Verified-restoration completion binding is invalid.");
        byte[] expectedHash;
        try { expectedHash = Convert.FromHexString(expectedJournalEntrySha256); }
        catch (FormatException ex) { throw new InvalidDataException("Expected journal hash is invalid.", ex); }
        if (expectedHash.Length != 32) throw new InvalidDataException("Expected journal hash must be SHA-256.");

        return WithLockAsync(async () =>
        {
            var active = await ReadActiveWithoutLockAsync(cancellationToken);
            if (active is null || !string.Equals(active.TransactionId, transactionId, StringComparison.Ordinal))
                throw new InvalidOperationException("Only the active transaction can be completed.");
            var history = await ReadJournalWithoutLockAsync(transactionId, cancellationToken);
            if (history.Count == 0) throw new InvalidDataException("Transaction journal has no verified history.");
            var latest = history[^1];
            if (!string.Equals(latest.State, "Restoring", StringComparison.Ordinal) ||
                latest.Sequence != expectedJournalSequence ||
                !CryptographicOperations.FixedTimeEquals(
                    Convert.FromHexString(latest.EntrySha256), expectedHash))
                throw new InvalidOperationException("The verified Restoring journal entry is no longer current; completion was refused.");

            // A post-reboot OS read-back alone is not enough: the protected progress
            // journal must also prove that both approved adapters completed their
            // restore and passed their adapter-level verification.
            var progress = await ReadAdapterProgressWithoutLockAsync(transactionId, cancellationToken);
            var latestByAdapter = progress
                .GroupBy(item => item.AdapterId, StringComparer.Ordinal)
                .ToDictionary(group => group.Key, group => group.Last().Stage, StringComparer.Ordinal);
            if (latestByAdapter.Count != 2 ||
                !latestByAdapter.TryGetValue("AssignedAccess", out var assignedAccessStage) ||
                assignedAccessStage != "VerificationPassed" ||
                !latestByAdapter.TryGetValue("KeyboardFilter", out var keyboardFilterStage) ||
                keyboardFilterStage != "VerificationPassed")
                throw new InvalidOperationException(
                    "Both Assigned Access and Keyboard Filter must have durable VerificationPassed progress before restoration can complete.");

            var entry = await AppendJournalAsync(transactionId, "Restored", cancellationToken);
            File.Delete(Path.Combine(_root, "active-transaction.json"));
            return entry;
        }, cancellationToken);
    }
    public Task<IReadOnlyList<RecoveryTransactionJournalEntry>> ReadJournalAsync(
        string transactionId, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(transactionId, out _))
            throw new InvalidDataException("Transaction ID is invalid.");
        return WithLockAsync<IReadOnlyList<RecoveryTransactionJournalEntry>>(
            () => ReadJournalWithoutLockAsync(transactionId, cancellationToken), cancellationToken);
    }

    /// <summary>
    /// Appends a protected, hash-linked per-adapter progress record. Progress is accepted
    /// only while the active transaction is in Restoring; it never marks restoration complete.
    /// </summary>
    public Task<RecoveryAdapterProgressEntry> RecordAdapterProgressAsync(
        string transactionId, string adapterId, string stage, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(transactionId, out _) ||
            adapterId is not ("AssignedAccess" or "KeyboardFilter") ||
            stage is not ("RestoreStarted" or "RestoreCompleted" or "RestoreFailed" or "VerificationPassed" or "VerificationFailed"))
            throw new InvalidDataException("Adapter progress identity or stage is invalid.");

        return WithLockAsync(async () =>
        {
            var active = await ReadActiveWithoutLockAsync(cancellationToken);
            if (active is null || active.TransactionId != transactionId)
                throw new InvalidOperationException("Adapter progress requires the active transaction.");
            var stateHistory = await ReadJournalWithoutLockAsync(transactionId, cancellationToken);
            if (stateHistory.Count == 0 || stateHistory[^1].State != "Restoring")
                throw new InvalidOperationException("Adapter progress can only be recorded while Restoring.");

            var history = await ReadAdapterProgressWithoutLockAsync(transactionId, cancellationToken);
            var adapterHistory = history.Where(x => x.AdapterId == adapterId).ToArray();
            var previousStage = adapterHistory.LastOrDefault()?.Stage;
            var expected = previousStage switch
            {
                null => "RestoreStarted",
                "RestoreStarted" => "RestoreCompleted",
                "RestoreCompleted" => "VerificationPassed",
                _ => null
            };
            var validStage = previousStage switch
            {
                null => stage == "RestoreStarted",
                "RestoreStarted" => stage is "RestoreCompleted" or "RestoreFailed",
                "RestoreCompleted" => stage is "VerificationPassed" or "VerificationFailed",
                _ => false
            };
            if (expected is null && previousStage is not ("RestoreStarted" or "RestoreCompleted") ||
                !validStage)
                throw new InvalidOperationException("Adapter progress stage is out of order or already terminal.");

            var previousHash = history.Count == 0 ? new string('0', 64) : history[^1].EntrySha256;
            var sequence = history.Count == 0 ? 1 : checked(history[^1].Sequence + 1);
            var timestamp = DateTimeOffset.UtcNow.ToString("O");
            var hashInput = $"{sequence}\n{transactionId}\n{adapterId}\n{stage}\n{timestamp}\n{previousHash}";
            var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(hashInput))).ToLowerInvariant();
            var entry = new RecoveryAdapterProgressEntry(sequence, transactionId, adapterId, stage, timestamp, previousHash, hash);
            var path = AdapterProgressPath(transactionId);
            Directory.CreateDirectory(_root);
            ProtectDirectory(_root);
            await using var stream = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.Read,
                4096, FileOptions.Asynchronous | FileOptions.WriteThrough);
            await using var writer = new StreamWriter(stream, new UTF8Encoding(false));
            await writer.WriteLineAsync(JsonSerializer.Serialize(entry, _json));
            await writer.FlushAsync();
            stream.Flush(flushToDisk: true);
            ProtectFile(path);
            return entry;
        }, cancellationToken);
    }

    public Task<IReadOnlyList<RecoveryAdapterProgressEntry>> ReadAdapterProgressAsync(
        string transactionId, CancellationToken cancellationToken)
    {
        if (!Guid.TryParse(transactionId, out _))
            throw new InvalidDataException("Transaction ID is invalid.");
        return WithLockAsync<IReadOnlyList<RecoveryAdapterProgressEntry>>(
            () => ReadAdapterProgressWithoutLockAsync(transactionId, cancellationToken), cancellationToken);
    }

    private async Task<IReadOnlyList<RecoveryAdapterProgressEntry>> ReadAdapterProgressWithoutLockAsync(
        string transactionId, CancellationToken token)
    {
        var path = AdapterProgressPath(transactionId);
        if (!File.Exists(path)) return Array.Empty<RecoveryAdapterProgressEntry>();
        var lines = await File.ReadAllLinesAsync(path, token);
        if (lines.Length == 0) throw new InvalidDataException("Adapter progress journal is empty/corrupt.");
        var entries = new List<RecoveryAdapterProgressEntry>(lines.Length);
        var previousHash = new string('0', 64);
        var expectedSequence = 1L;
        var lastStage = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var line in lines)
        {
            var entry = JsonSerializer.Deserialize<RecoveryAdapterProgressEntry>(line, _json)
                ?? throw new InvalidDataException("Adapter progress record is invalid.");
            if (entry.Sequence != expectedSequence || entry.TransactionId != transactionId ||
                entry.AdapterId is not ("AssignedAccess" or "KeyboardFilter") ||
                entry.PreviousEntrySha256 != previousHash || !VerifyAdapterProgressEntry(entry) ||
                !DateTimeOffset.TryParse(entry.RecordedAtUtc, out var recorded) || recorded.Offset != TimeSpan.Zero)
                throw new InvalidDataException("Adapter progress journal integrity check failed.");
            var expectedStage = !lastStage.TryGetValue(entry.AdapterId, out var previous) ? "RestoreStarted" :
                previous == "RestoreStarted" ? "RestoreCompleted" :
                previous == "RestoreCompleted" ? "VerificationPassed" : null;
            var validStage = previous switch
            {
                null => entry.Stage == "RestoreStarted",
                "RestoreStarted" => entry.Stage is "RestoreCompleted" or "RestoreFailed",
                "RestoreCompleted" => entry.Stage is "VerificationPassed" or "VerificationFailed",
                _ => false
            };
            if (expectedStage is null && previous is not ("RestoreStarted" or "RestoreCompleted") ||
                !validStage)
                throw new InvalidDataException("Adapter progress journal contains an illegal stage sequence.");
            entries.Add(entry);
            lastStage[entry.AdapterId] = entry.Stage;
            previousHash = entry.EntrySha256;
            expectedSequence = checked(expectedSequence + 1);
        }
        return entries;
    }

    private static bool VerifyAdapterProgressEntry(RecoveryAdapterProgressEntry entry)
    {
        var input = $"{entry.Sequence}\n{entry.TransactionId}\n{entry.AdapterId}\n{entry.Stage}\n{entry.RecordedAtUtc}\n{entry.PreviousEntrySha256}";
        var actual = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
        return CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(actual), Encoding.ASCII.GetBytes(entry.EntrySha256));
    }

    private async Task<IReadOnlyList<RecoveryTransactionJournalEntry>> ReadJournalWithoutLockAsync(
        string transactionId, CancellationToken token)
    {
        var path = JournalPath(transactionId);
        if (!File.Exists(path)) return Array.Empty<RecoveryTransactionJournalEntry>();
        var lines = await File.ReadAllLinesAsync(path, token);
        if (lines.Length == 0) throw new InvalidDataException("Transaction journal is empty/corrupt.");
        var entries = new List<RecoveryTransactionJournalEntry>(lines.Length);
        var expectedSequence = 1L;
        var previousHash = new string('0', 64);
        foreach (var line in lines)
        {
            if (string.IsNullOrWhiteSpace(line))
                throw new InvalidDataException("Transaction journal contains an empty record.");
            var entry = JsonSerializer.Deserialize<RecoveryTransactionJournalEntry>(line, _json)
                ?? throw new InvalidDataException("Transaction journal contains an invalid record.");
            if (entry.Sequence != expectedSequence || entry.TransactionId != transactionId ||
                !States.Contains(entry.State) || entry.PreviousEntrySha256 != previousHash || !VerifyEntry(entry))
                throw new InvalidDataException("Transaction journal chain integrity check failed.");
            if (!DateTimeOffset.TryParse(entry.RecordedAtUtc, out var recorded) || recorded.Offset != TimeSpan.Zero)
                throw new InvalidDataException("Transaction journal timestamp is invalid.");
            if (entries.Count == 0 && entry.State != "Captured")
                throw new InvalidDataException("Transaction journal must begin with Captured.");
            if (entries.Count > 0 &&
                (!AllowedTransitions.TryGetValue(entries[^1].State, out var allowed) || !allowed.Contains(entry.State)))
                throw new InvalidDataException("Transaction journal contains an illegal state transition.");
            entries.Add(entry);
            previousHash = entry.EntrySha256;
            expectedSequence = checked(expectedSequence + 1);
        }
        return entries;
    }

    private async Task<RecoveryTransactionManifest?> ReadActiveWithoutLockAsync(CancellationToken token)
    {
        var path = Path.Combine(_root, "active-transaction.json");
        if (!File.Exists(path)) return null;
        var pointer = JsonSerializer.Deserialize<ActivePointer>(await File.ReadAllTextAsync(path, token), _json)
            ?? throw new InvalidDataException("Active pointer is corrupt.");
        if (!Guid.TryParse(pointer.TransactionId, out _))
            throw new InvalidDataException("Active transaction pointer has an invalid identifier.");
        var manifestPath = ManifestPath(pointer.TransactionId);
        if (!File.Exists(manifestPath)) throw new InvalidDataException("Active manifest is missing.");
        var manifest = JsonSerializer.Deserialize<RecoveryTransactionManifest>(
            await File.ReadAllTextAsync(manifestPath, token), _json)
            ?? throw new InvalidDataException("Manifest is corrupt.");
        ValidateManifest(manifest);
        if (manifest.TransactionId != pointer.TransactionId)
            throw new InvalidDataException("Active pointer and manifest do not match.");
        var history = await ReadJournalWithoutLockAsync(pointer.TransactionId, token);
        if (history.Count == 0 || history[^1].State is "Restored" or "EmergencyReleased")
            throw new InvalidDataException("Active pointer conflicts with the journal state.");
        return manifest;
    }

    private async Task<RecoveryTransactionJournalEntry> AppendJournalAsync(
        string transactionId, string state, CancellationToken token)
    {
        var path = JournalPath(transactionId);
        var history = await ReadJournalWithoutLockAsync(transactionId, token);
        var previousHash = history.Count == 0 ? new string('0', 64) : history[^1].EntrySha256;
        var sequence = history.Count == 0 ? 1 : checked(history[^1].Sequence + 1);
        if (history.Count == 0 && state != "Captured")
            throw new InvalidDataException("The first transaction journal state must be Captured.");
        if (history.Count > 0 &&
            (!AllowedTransitions.TryGetValue(history[^1].State, out var allowed) || !allowed.Contains(state)))
            throw new InvalidOperationException($"Illegal recovery state transition: {history[^1].State} -> {state}.");
        var timestamp = DateTimeOffset.UtcNow.ToString("O");
        var hashInput = $"{sequence}\n{transactionId}\n{state}\n{timestamp}\n{previousHash}";
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(hashInput))).ToLowerInvariant();
        var entry = new RecoveryTransactionJournalEntry(sequence, transactionId, state, timestamp, previousHash, hash);
        Directory.CreateDirectory(_root);
        ProtectDirectory(_root);
        await using var stream = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.Read,
            4096, FileOptions.Asynchronous | FileOptions.WriteThrough);
        await using var writer = new StreamWriter(stream, new UTF8Encoding(false));
        await writer.WriteLineAsync(JsonSerializer.Serialize(entry, _json));
        await writer.FlushAsync();
        stream.Flush(flushToDisk: true);
        ProtectFile(path);
        return entry;
    }

    private static bool VerifyEntry(RecoveryTransactionJournalEntry e)
    {
        var input = $"{e.Sequence}\n{e.TransactionId}\n{e.State}\n{e.RecordedAtUtc}\n{e.PreviousEntrySha256}";
        var actual = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
        return CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(actual), Encoding.ASCII.GetBytes(e.EntrySha256));
    }

    private static void ValidateManifest(RecoveryTransactionManifest m)
    {
        var supportedSchema = m is not null && m.SchemaVersion is 1 or 2;
        var attemptBindingValid = m is not null && (m.SchemaVersion switch
        {
            1 => m.AttemptId is null,
            2 => Guid.TryParse(m.AttemptId, out _),
            _ => false
        });
        if (m is null || m.BaselineSha256 is null || m.CreatedAtUtc is null || m.BaselineSnapshotJson is null ||
            !supportedSchema || !attemptBindingValid || !Guid.TryParse(m.TransactionId, out _) ||
            string.IsNullOrWhiteSpace(m.DeviceId) || m.DeviceId.Length > 256 ||
            !Guid.TryParse(m.SessionId, out _) || string.IsNullOrWhiteSpace(m.BaselineSnapshotJson) ||
            !DateTimeOffset.TryParse(m.CreatedAtUtc, out var created) ||
            created.Offset != TimeSpan.Zero || m.BaselineSha256.Length != 64)
            throw new InvalidDataException("Recovery transaction manifest fields are invalid.");
        byte[] expected;
        try { expected = Convert.FromHexString(m.BaselineSha256); }
        catch (FormatException ex) { throw new InvalidDataException("Manifest baseline hash is invalid.", ex); }
        var actual = SHA256.HashData(Encoding.UTF8.GetBytes(m.BaselineSnapshotJson));
        if (!CryptographicOperations.FixedTimeEquals(actual, expected))
            throw new InvalidDataException("Manifest baseline snapshot hash mismatch.");
    }

    private string ManifestPath(string id) => Path.Combine(_root, $"{id}.manifest.json");
    private string JournalPath(string id) => Path.Combine(_root, $"{id}.journal.jsonl");
    private string AdapterProgressPath(string id) => Path.Combine(_root, $"{id}.adapter-progress.jsonl");

    private async Task AtomicWriteAsync(string path, string content, CancellationToken token)
    {
        var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
        await using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None,
            4096, FileOptions.Asynchronous | FileOptions.WriteThrough))
        await using (var writer = new StreamWriter(stream, new UTF8Encoding(false)))
        {
            await writer.WriteAsync(content.AsMemory(), token);
            await writer.FlushAsync(token);
            stream.Flush(flushToDisk: true);
        }
        ProtectFile(temp);
        File.Move(temp, path, overwrite: false);
        ProtectFile(path);
    }

    private async Task<T> WithLockAsync<T>(Func<Task<T>> action, CancellationToken token)
    {
        Directory.CreateDirectory(_root);
        // Semaphore is intentionally used instead of Mutex: Mutex ownership is
        // thread-affine, while this method awaits I/O and may resume on another thread.
        // A named Semaphore remains process-wide and can safely be released after await.
        using var gate = new Semaphore(1, 1, _mutexName);
        var acquired = false;
        try
        {
            acquired = gate.WaitOne(TimeSpan.FromSeconds(10));
            if (!acquired) throw new IOException("Timed out acquiring transaction store lock.");
            token.ThrowIfCancellationRequested();
            ProtectDirectory(_root);
            return await action();
        }
        finally { if (acquired) gate.Release(); }
    }

    private async Task WithLockAsync(Func<Task> action, CancellationToken token) =>
        await WithLockAsync(async () => { await action(); return true; }, token);

    private static void ProtectDirectory(string path)
    {
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(true, false);
        AddSystemAndAdmins(security, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit);
        new DirectoryInfo(path).SetAccessControl(security);
    }

    private static void ProtectFile(string path)
    {
        var security = new FileSecurity();
        security.SetAccessRuleProtection(true, false);
        AddSystemAndAdmins(security, InheritanceFlags.None);
        new FileInfo(path).SetAccessControl(security);
    }

    private static void AddSystemAndAdmins(FileSystemSecurity security, InheritanceFlags inheritance)
    {
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null), FileSystemRights.FullControl,
            inheritance, PropagationFlags.None, AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null), FileSystemRights.FullControl,
            inheritance, PropagationFlags.None, AccessControlType.Allow));
    }

    private sealed record ActivePointer(string TransactionId);
}
