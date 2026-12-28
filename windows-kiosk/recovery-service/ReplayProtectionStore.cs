using System.Globalization;
using System.Security.AccessControl;
using System.Security.Principal;

namespace ExamGuard.RecoveryService;

public interface IReplayProtectionStore
{
    Task ReserveAsync(
        string commandId,
        string nonce,
        DateTimeOffset expiresAtUtc,
        DateTimeOffset nowUtc,
        CancellationToken cancellationToken);
}

/// <summary>
/// Durable, fail-closed replay ledger. Entries are retained for at least 90 days
/// after command expiry. Corruption, capacity exhaustion, or lock failure rejects
/// new commands rather than silently resetting replay history.
/// </summary>
public sealed class ReplayProtectionStore : IReplayProtectionStore
{
    private const int MaximumEntries = 100_000;
    private static readonly TimeSpan Retention = TimeSpan.FromDays(90);
    private readonly string _directory;
    private readonly string _ledgerPath;
    private readonly string _mutexName;

    public ReplayProtectionStore()
        : this(
            Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                "ExamGuard", "Recovery"),
            @"Global\ExamGuard.Recovery.ReplayLedger")
    {
    }

    internal ReplayProtectionStore(string directory, string mutexName)
    {
        _directory = directory ?? throw new ArgumentNullException(nameof(directory));
        _mutexName = string.IsNullOrWhiteSpace(mutexName)
            ? throw new ArgumentException("A mutex name is required.", nameof(mutexName))
            : mutexName;
        _ledgerPath = Path.Combine(_directory, "replay-ledger.tsv");
    }

    public Task ReserveAsync(
        string commandId,
        string nonce,
        DateTimeOffset expiresAtUtc,
        DateTimeOffset nowUtc,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        Directory.CreateDirectory(_directory);

        using var mutex = new Mutex(false, _mutexName);
        var acquired = false;
        try
        {
            try { acquired = mutex.WaitOne(TimeSpan.FromSeconds(10)); }
            catch (AbandonedMutexException) { acquired = true; }
            if (!acquired)
                throw new IOException("Timed out acquiring the recovery replay ledger lock.");

            ProtectDirectory(_directory);
            var entries = ReadEntries();
            var retained = entries
                .Where(entry => entry.ExpiresAtUtc >= nowUtc - Retention)
                .ToList();

            if (retained.Any(entry =>
                    string.Equals(entry.CommandId, commandId, StringComparison.Ordinal) ||
                    string.Equals(entry.Nonce, nonce, StringComparison.Ordinal)))
                throw new InvalidDataException("Recovery command replay detected.");

            if (retained.Count >= MaximumEntries)
                throw new IOException("Recovery replay ledger is full; technician maintenance is required.");

            retained.Add(new ReplayEntry(commandId, nonce, expiresAtUtc));
            WriteEntries(retained);
            return Task.CompletedTask;
        }
        finally
        {
            if (acquired) mutex.ReleaseMutex();
        }
    }

    private List<ReplayEntry> ReadEntries()
    {
        if (!File.Exists(_ledgerPath))
            return new List<ReplayEntry>();

        var result = new List<ReplayEntry>();
        foreach (var line in File.ReadLines(_ledgerPath))
        {
            var parts = line.Split('\t');
            if (parts.Length != 3 ||
                !Guid.TryParseExact(parts[0], "D", out _) ||
                parts[1].Length is < 32 or > 128 ||
                !DateTimeOffset.TryParse(parts[2], CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var expiry))
                throw new InvalidDataException("Replay ledger is corrupt; command processing is disabled.");
            result.Add(new ReplayEntry(parts[0], parts[1], expiry));
            if (result.Count > MaximumEntries)
                throw new InvalidDataException("Replay ledger exceeds its safety limit.");
        }
        return result;
    }

    private void WriteEntries(List<ReplayEntry> entries)
    {
        var temp = _ledgerPath + ".tmp";
        using (var stream = new FileStream(temp, FileMode.Create, FileAccess.Write, FileShare.None))
        using (var writer = new StreamWriter(stream, new System.Text.UTF8Encoding(false)))
        {
            foreach (var entry in entries)
            {
                writer.Write(entry.CommandId);
                writer.Write('\t');
                writer.Write(entry.Nonce);
                writer.Write('\t');
                writer.WriteLine(entry.ExpiresAtUtc.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture));
            }
            writer.Flush();
            stream.Flush(flushToDisk: true);
        }
        ProtectFile(temp);
        File.Move(temp, _ledgerPath, overwrite: true);
        ProtectFile(_ledgerPath);
    }

    private static void ProtectDirectory(string path)
    {
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        AddSystemAndAdministrators(security, includeChildren: true);
        new DirectoryInfo(path).SetAccessControl(security);
    }

    private static void ProtectFile(string path)
    {
        var security = new FileSecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        AddSystemAndAdministrators(security, includeChildren: false);
        new FileInfo(path).SetAccessControl(security);
    }

    private static void AddSystemAndAdministrators(FileSystemSecurity security, bool includeChildren)
    {
        var inheritance = includeChildren
            ? InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit
            : InheritanceFlags.None;
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            FileSystemRights.FullControl, inheritance, PropagationFlags.None, AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            FileSystemRights.FullControl, inheritance, PropagationFlags.None, AccessControlType.Allow));
    }

    private sealed record ReplayEntry(string CommandId, string Nonce, DateTimeOffset ExpiresAtUtc);
}
