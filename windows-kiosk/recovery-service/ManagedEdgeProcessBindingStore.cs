using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

public sealed record ManagedEdgeProcessBindingRecord(
    int SchemaVersion,
    string TransactionId,
    string DeviceId,
    string SessionId,
    string AttemptId,
    string BaselineSha256,
    ManagedEdgeProcessBinding Binding,
    DateTimeOffset AcceptedAtUtc);

public sealed record ManagedEdgeProcessBindingAcceptanceResult(
    ManagedEdgeProcessBindingRecord Record,
    bool AlreadyAccepted);

public interface IManagedEdgeProcessBindingStore
{
    Task<ManagedEdgeProcessBindingAcceptanceResult> AcceptVerifiedAsync(
        ManagedEdgeProcessBindingRecord record, CancellationToken cancellationToken);
    Task<ManagedEdgeProcessBindingRecord?> ReadAsync(CancellationToken cancellationToken);
}

/// <summary>
/// SYSTEM/Administrators-only durable store for a process identity independently
/// verified by the recovery service. This class does not authorize process release.
/// Its caller must validate the active transaction, enrolled device, student SID,
/// live process metadata, and isolated profile before accepting a record.
/// </summary>
public sealed class ManagedEdgeProcessBindingStore : IManagedEdgeProcessBindingStore
{
    private const int MaximumRecordBytes = 16 * 1024;
    private readonly string _root;
    private readonly string _profilesRoot;
    private readonly string _mutexName;
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    public ManagedEdgeProcessBindingStore()
        : this(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                "ExamGuard", "Recovery", "ProcessBindings"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                "ExamGuard", "EdgeProfiles"),
            @"Global\ExamGuard.Recovery.ManagedEdgeBinding")
    {
    }

    internal ManagedEdgeProcessBindingStore(string root, string profilesRoot, string mutexName)
    {
        if (string.IsNullOrWhiteSpace(root)) throw new ArgumentException("Binding store path is required.", nameof(root));
        if (string.IsNullOrWhiteSpace(profilesRoot)) throw new ArgumentException("Isolated profile root is required.", nameof(profilesRoot));
        if (string.IsNullOrWhiteSpace(mutexName)) throw new ArgumentException("Binding store mutex is required.", nameof(mutexName));
        _root = Path.GetFullPath(root);
        _profilesRoot = Path.GetFullPath(profilesRoot);
        _mutexName = mutexName;
    }

    public Task<ManagedEdgeProcessBindingAcceptanceResult> AcceptVerifiedAsync(
        ManagedEdgeProcessBindingRecord record, CancellationToken cancellationToken)
    {
        Validate(record, _profilesRoot);
        return WithLockAsync(async () =>
        {
            var path = RecordPath;
            if (File.Exists(path))
            {
                RejectReparsePoint(path);
                var previous = await ReadFileAsync(path, cancellationToken);
                if (previous.TransactionId == record.TransactionId)
                {
                    if (!SameTransaction(previous, record))
                        throw new InvalidDataException("An active transaction cannot change its process identity or recovery bindings.");
                    if (previous.Binding != record.Binding)
                        throw new InvalidDataException("A process binding is immutable for the lifetime of an accepted kiosk transaction.");
                    return new ManagedEdgeProcessBindingAcceptanceResult(previous, AlreadyAccepted: true);
                }
            }

            await AtomicWriteAsync(path, JsonSerializer.Serialize(record, _json), cancellationToken);
            ProtectFile(path);
            return new ManagedEdgeProcessBindingAcceptanceResult(record, AlreadyAccepted: false);
        }, cancellationToken);
    }

    public Task<ManagedEdgeProcessBindingRecord?> ReadAsync(CancellationToken cancellationToken) =>
        WithLockAsync(async () =>
        {
            if (!File.Exists(RecordPath)) return null;
            RejectReparsePoint(RecordPath);
            return await ReadFileAsync(RecordPath, cancellationToken);
        }, cancellationToken);

    private string RecordPath => Path.Combine(_root, "active-edge-process-binding.json");

    private async Task<ManagedEdgeProcessBindingRecord> ReadFileAsync(
        string path, CancellationToken cancellationToken)
    {
        var info = new FileInfo(path);
        if (info.Length is < 2 or > MaximumRecordBytes)
            throw new InvalidDataException("Managed Edge process binding record size is invalid.");
        var json = await File.ReadAllTextAsync(path, new UTF8Encoding(false, true), cancellationToken);
        var record = JsonSerializer.Deserialize<ManagedEdgeProcessBindingRecord>(json, _json)
            ?? throw new InvalidDataException("Managed Edge process binding record is corrupt.");
        Validate(record, _profilesRoot);
        return record;
    }

    private async Task AtomicWriteAsync(string path, string contents, CancellationToken cancellationToken)
    {
        var bytes = new UTF8Encoding(false, true).GetBytes(contents);
        if (bytes.Length > MaximumRecordBytes)
            throw new InvalidDataException("Managed Edge process binding record is oversized.");

        var temp = Path.Combine(_root, ".edge-binding-" + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            await using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write,
                FileShare.None, 4096, FileOptions.Asynchronous | FileOptions.WriteThrough))
            {
                await stream.WriteAsync(bytes, cancellationToken);
                await stream.FlushAsync(cancellationToken);
                stream.Flush(flushToDisk: true);
            }
            ProtectFile(temp);
            File.Move(temp, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }

    private async Task<T> WithLockAsync<T>(Func<Task<T>> action, CancellationToken token)
    {
        Directory.CreateDirectory(_root);
        RejectReparsePoint(_root);
        ProtectDirectory(_root);
        // Semaphore is used because async I/O may resume on a different thread.
        using var gate = new Semaphore(1, 1, _mutexName);
        var acquired = false;
        try
        {
            acquired = gate.WaitOne(TimeSpan.FromSeconds(10));
            if (!acquired) throw new IOException("Timed out acquiring managed Edge binding lock.");
            token.ThrowIfCancellationRequested();
            return await action();
        }
        finally { if (acquired) gate.Release(); }
    }

    private static bool SameTransaction(
        ManagedEdgeProcessBindingRecord left, ManagedEdgeProcessBindingRecord right) =>
        left.SchemaVersion == right.SchemaVersion &&
        left.TransactionId == right.TransactionId &&
        left.DeviceId == right.DeviceId &&
        left.SessionId == right.SessionId &&
        left.AttemptId == right.AttemptId &&
        left.BaselineSha256 == right.BaselineSha256;

    private static void Validate(ManagedEdgeProcessBindingRecord record, string profilesRoot)
    {
        ArgumentNullException.ThrowIfNull(record);
        ArgumentNullException.ThrowIfNull(record.Binding);
        var binding = record.Binding;
        if (record.SchemaVersion != 1 ||
            !IsUuid(record.TransactionId) || !IsUuid(record.DeviceId) ||
            !IsUuid(record.SessionId) || !IsUuid(record.AttemptId) ||
            !IsSha256(record.BaselineSha256) ||
            record.AcceptedAtUtc.Offset != TimeSpan.Zero ||
            binding.ProcessId <= 0 || binding.WindowsSessionId < 0 ||
            binding.ProcessCreatedAtUtc.Offset != TimeSpan.Zero ||
            binding.ProcessCreatedAtUtc > record.AcceptedAtUtc.AddSeconds(5) ||
            !System.Text.RegularExpressions.Regex.IsMatch(binding.OwnerSid ?? "",
                @"^S-1-5-21-(?:[0-9]+-){3}[0-9]+$",
                System.Text.RegularExpressions.RegexOptions.CultureInvariant |
                System.Text.RegularExpressions.RegexOptions.IgnoreCase) ||
            string.IsNullOrWhiteSpace(binding.ExecutablePath) ||
            string.IsNullOrWhiteSpace(binding.IsolatedProfilePath))
            throw new InvalidDataException("Managed Edge process binding fields are invalid.");

        if (!TryNormalizePath(binding.ExecutablePath, out var executable) ||
            !string.Equals(Path.GetFileName(executable), "msedge.exe", StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("The bound executable must be an absolute msedge.exe path.");

        if (!TryNormalizePath(profilesRoot, out var root) ||
            !TryNormalizePath(binding.IsolatedProfilePath, out var profile))
            throw new InvalidDataException("The isolated Edge profile path is invalid.");

        var expectedProfile = Path.Combine(root, record.SessionId);
        if (!string.Equals(profile, expectedProfile, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("The isolated Edge profile must be the exact session-specific ExamGuard profile directory.");
    }

    private static bool IsUuid(string value) => Guid.TryParseExact(value, "D", out _);
    private static bool IsSha256(string value) =>
        value is { Length: 64 } && value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    private static bool TryNormalizePath(string value, out string normalized)
    {
        normalized = "";
        try
        {
            var full = Path.GetFullPath(value.Trim());
            if (!Path.IsPathFullyQualified(full)) return false;
            normalized = Path.TrimEndingDirectorySeparator(full);
            return normalized.Length > 0;
        }
        catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException)
        {
            return false;
        }
    }

    private static void RejectReparsePoint(string path)
    {
        if (!OperatingSystem.IsWindows()) return;
        FileAttributes attributes;
        try { attributes = File.GetAttributes(path); }
        catch (FileNotFoundException) { return; }
        if ((attributes & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("Managed Edge binding storage cannot use reparse points.");
    }

    private static void ProtectDirectory(string path)
    {
        if (!OperatingSystem.IsWindows()) return;
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(true, false);
        AddSystemAndAdmins(security, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit);
        new DirectoryInfo(path).SetAccessControl(security);
    }

    private static void ProtectFile(string path)
    {
        if (!OperatingSystem.IsWindows()) return;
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
}
