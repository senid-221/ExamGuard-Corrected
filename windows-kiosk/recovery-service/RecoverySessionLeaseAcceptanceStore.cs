using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

public sealed record RecoverySessionLeaseAcceptanceRecord(
    int SchemaVersion,
    string TransactionId,
    string DeviceId,
    string SessionId,
    string AttemptId,
    string InstitutionId,
    string ExamId,
    string BaselineSha256,
    string LeaseSha256,
    DateTimeOffset IssuedAtUtc,
    DateTimeOffset DeadlineUtc,
    DateTimeOffset AcceptedAtUtc);

public sealed record RecoverySessionLeaseAcceptanceResult(
    RecoverySessionLeaseAcceptanceRecord Record,
    bool AlreadyAccepted);

public interface IRecoverySessionLeaseAcceptanceStore
{
    Task<RecoverySessionLeaseAcceptanceResult> AcceptAsync(
        RecoverySessionLeaseAcceptanceRecord record, CancellationToken cancellationToken);
    Task<RecoverySessionLeaseAcceptanceRecord?> ReadAsync(CancellationToken cancellationToken);
}

/// <summary>
/// Durable, SYSTEM/Administrators-only acceptance record. Stores signed-lease claims
/// and a digest, never the bearer lease itself. Replays are idempotent; newer signed
/// leases may refresh only the issue time while preserving the exact session deadline.
/// </summary>
public sealed class RecoverySessionLeaseAcceptanceStore : IRecoverySessionLeaseAcceptanceStore
{
    private const int MaximumRecordBytes = 16 * 1024;
    private readonly string _root;
    private readonly string _mutexName;
    private readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    public RecoverySessionLeaseAcceptanceStore()
        : this(
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                "ExamGuard", "Recovery", "Leases"),
            @"Global\ExamGuard.Recovery.SessionLeaseAcceptance")
    {
    }

    internal RecoverySessionLeaseAcceptanceStore(string root, string mutexName)
    {
        if (string.IsNullOrWhiteSpace(root)) throw new ArgumentException("Lease acceptance path is required.", nameof(root));
        if (string.IsNullOrWhiteSpace(mutexName)) throw new ArgumentException("Lease acceptance mutex is required.", nameof(mutexName));
        _root = Path.GetFullPath(root);
        _mutexName = mutexName;
    }

    public Task<RecoverySessionLeaseAcceptanceResult> AcceptAsync(
        RecoverySessionLeaseAcceptanceRecord record, CancellationToken cancellationToken)
    {
        Validate(record);
        return WithLockAsync(async () =>
        {
            var path = RecordPath;
            if (File.Exists(path))
            {
                RejectReparsePoint(path);
                var previous = await ReadFileAsync(path, cancellationToken);
                if (string.Equals(previous.TransactionId, record.TransactionId, StringComparison.Ordinal))
                {
                    if (!SameSession(previous, record))
                        throw new InvalidDataException("A lease cannot change identity bindings within an active recovery transaction.");

                    if (string.Equals(previous.LeaseSha256, record.LeaseSha256, StringComparison.Ordinal) &&
                        previous.IssuedAtUtc == record.IssuedAtUtc &&
                        previous.DeadlineUtc == record.DeadlineUtc)
                        return new RecoverySessionLeaseAcceptanceResult(previous, AlreadyAccepted: true);

                    if (record.IssuedAtUtc <= previous.IssuedAtUtc)
                        throw new InvalidDataException("A replayed or out-of-order session lease cannot replace the accepted lease.");
                    if (record.DeadlineUtc != previous.DeadlineUtc)
                        throw new InvalidDataException("A renewed lease cannot change the accepted exam deadline.");
                }
            }

            await AtomicWriteAsync(path, JsonSerializer.Serialize(record, _json), cancellationToken);
            ProtectFile(path);
            return new RecoverySessionLeaseAcceptanceResult(record, AlreadyAccepted: false);
        }, cancellationToken);
    }

    public Task<RecoverySessionLeaseAcceptanceRecord?> ReadAsync(CancellationToken cancellationToken) =>
        WithLockAsync(async () =>
        {
            if (!File.Exists(RecordPath)) return null;
            RejectReparsePoint(RecordPath);
            return await ReadFileAsync(RecordPath, cancellationToken);
        }, cancellationToken);

    private string RecordPath => Path.Combine(_root, "active-session-lease.json");

    private async Task<RecoverySessionLeaseAcceptanceRecord> ReadFileAsync(
        string path, CancellationToken cancellationToken)
    {
        var info = new FileInfo(path);
        if (info.Length is < 2 or > MaximumRecordBytes)
            throw new InvalidDataException("Durable session lease acceptance record size is invalid.");
        var json = await File.ReadAllTextAsync(path, new UTF8Encoding(false, true), cancellationToken);
        var record = JsonSerializer.Deserialize<RecoverySessionLeaseAcceptanceRecord>(json, _json)
            ?? throw new InvalidDataException("Durable session lease acceptance record is corrupt.");
        Validate(record);
        return record;
    }

    private async Task AtomicWriteAsync(string path, string contents, CancellationToken cancellationToken)
    {
        var temp = Path.Combine(_root, ".lease-" + Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            var bytes = new UTF8Encoding(false, true).GetBytes(contents);
            if (bytes.Length > MaximumRecordBytes)
                throw new InvalidDataException("Durable session lease acceptance record is oversized.");
            await using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                4096, FileOptions.Asynchronous | FileOptions.WriteThrough))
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
        using var gate = new Semaphore(1, 1, _mutexName);
        var acquired = false;
        try
        {
            acquired = gate.WaitOne(TimeSpan.FromSeconds(10));
            if (!acquired) throw new IOException("Timed out acquiring durable lease acceptance lock.");
            token.ThrowIfCancellationRequested();
            return await action();
        }
        finally { if (acquired) gate.Release(); }
    }

    private static bool SameSession(
        RecoverySessionLeaseAcceptanceRecord left, RecoverySessionLeaseAcceptanceRecord right) =>
        left.SchemaVersion == right.SchemaVersion &&
        left.TransactionId == right.TransactionId &&
        left.DeviceId == right.DeviceId &&
        left.SessionId == right.SessionId &&
        left.AttemptId == right.AttemptId &&
        left.InstitutionId == right.InstitutionId &&
        left.ExamId == right.ExamId &&
        left.BaselineSha256 == right.BaselineSha256;

    private static void Validate(RecoverySessionLeaseAcceptanceRecord record)
    {
        ArgumentNullException.ThrowIfNull(record);
        if (record.SchemaVersion != 1 ||
            !IsUuid(record.TransactionId) || !IsUuid(record.DeviceId) ||
            !IsUuid(record.SessionId) || !IsUuid(record.AttemptId) ||
            !IsUuid(record.InstitutionId) || !IsUuid(record.ExamId) ||
            !IsSha256(record.BaselineSha256) || !IsSha256(record.LeaseSha256) ||
            record.IssuedAtUtc.Offset != TimeSpan.Zero ||
            record.DeadlineUtc.Offset != TimeSpan.Zero ||
            record.AcceptedAtUtc.Offset != TimeSpan.Zero ||
            record.DeadlineUtc <= record.IssuedAtUtc ||
            record.AcceptedAtUtc < record.IssuedAtUtc.AddSeconds(-30))
            throw new InvalidDataException("Durable session lease acceptance record is invalid.");
    }

    private static bool IsUuid(string value) => Guid.TryParseExact(value, "D", out _);
    private static bool IsSha256(string value) =>
        value.Length == 64 && value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    private static void RejectReparsePoint(string path)
    {
        if (!OperatingSystem.IsWindows()) return;
        FileAttributes attributes;
        try { attributes = File.GetAttributes(path); }
        catch (FileNotFoundException) { return; }
        if ((attributes & FileAttributes.ReparsePoint) != 0)
            throw new InvalidDataException("Durable lease acceptance path cannot be a reparse point.");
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
