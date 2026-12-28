using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class ManagedEdgeProcessBindingVerifierTests
{
    private const string TransactionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    private const string DeviceId = "11111111-1111-4111-8111-111111111111";
    private const string SessionId = "22222222-2222-4222-8222-222222222222";
    private const string AttemptId = "33333333-3333-4333-8333-333333333333";
    private const string StudentSid = "S-1-5-21-100-200-300-1001";
    private const string EdgePath = @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe";
    private const int Pid = 4820;
    private static readonly DateTimeOffset Created = new(2026, 12, 25, 18, 30, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset Now = new(2026, 12, 25, 18, 30, 2, TimeSpan.Zero);
    private readonly string _profilesRoot = Path.Combine(Path.GetTempPath(), "ExamGuard-Profiles-" + Guid.NewGuid().ToString("N"));

    private RecoveryTransactionManifest Manifest() =>
        new(2, TransactionId, DeviceId, SessionId, Now.ToString("O"), "{}", new string('a', 64), AttemptId);

    private RecoverySessionLeaseAcceptanceRecord Lease() =>
        new(1, TransactionId, DeviceId, SessionId, AttemptId, "44444444-4444-4444-8444-444444444444",
            "55555555-5555-4555-8555-555555555555", new string('a', 64), new string('b', 64),
            Now.AddSeconds(-1), Now.AddMinutes(30), Now);

    private ManagedEdgeProcessSnapshot Snapshot() =>
        new(Pid, Created, 4, EdgePath,
            string.Concat("\"", EdgePath, "\" --user-data-dir=\"",
                Path.Combine(_profilesRoot, SessionId), "\" --kiosk https://examguard.example"))
        { OwnerSid = StudentSid };

    private ManagedEdgeProcessBindingRecord Verify(
        RecoveryTransactionManifest? manifest = null,
        RecoverySessionLeaseAcceptanceRecord? lease = null,
        ManagedEdgeProcessSnapshot? process = null,
        string? studentSid = null,
        IReadOnlyCollection<string>? trustedPaths = null,
        DateTimeOffset? acceptedAt = null) =>
        ManagedEdgeProcessBindingVerifier.Verify(
            manifest ?? Manifest(), lease ?? Lease(), process ?? Snapshot(),
            studentSid ?? StudentSid, DeviceId, _profilesRoot,
            trustedPaths ?? new[] { EdgePath }, acceptedAt ?? Now);

    [Fact]
    public void AcceptsOnlyLiveEdgeOwnedByEnrolledStudentAndBoundToExactSessionProfile()
    {
        var record = Verify();

        Assert.Equal(Pid, record.Binding.ProcessId);
        Assert.Equal(4, record.Binding.WindowsSessionId);
        Assert.Equal(SessionId, record.SessionId);
        Assert.Equal(StudentSid, Snapshot().OwnerSid);
    }

    [Fact]
    public void RejectsProcessOwnedByDifferentWindowsAccount()
    {
        var process = Snapshot() with { OwnerSid = "S-1-5-21-100-200-300-1002" };
        Assert.Throws<InvalidDataException>(() => Verify(process: process));
    }

    [Fact]
    public void RejectsProcessUsingAnotherSessionProfile()
    {
        var otherProfile = Path.Combine(_profilesRoot, SessionId + "-other");
        var process = Snapshot() with
        {
            CommandLine = $"\"{EdgePath}\" --user-data-dir=\"{otherProfile}\" --kiosk"
        };
        Assert.Throws<InvalidDataException>(() => Verify(process: process));
    }

    [Fact]
    public void RejectsLeaseForDifferentAttempt()
    {
        var lease = Lease() with { AttemptId = "99999999-9999-4999-8999-999999999999" };
        Assert.Throws<InvalidDataException>(() => Verify(lease: lease));
    }

    [Fact]
    public void RejectsExpiredLease()
    {
        var lease = Lease() with { DeadlineUtc = Now };
        Assert.Throws<InvalidDataException>(() => Verify(lease: lease));
    }

    [Fact]
    public void RejectsExecutableOutsideApprovedEdgeInstallation()
    {
        Assert.Throws<InvalidDataException>(() => Verify(trustedPaths: new[] { @"C:\Temp\msedge.exe" }));
    }

    [Fact]
    public void RejectsWrongEnrolledDevice()
    {
        var manifest = Manifest() with { DeviceId = "99999999-9999-4999-8999-999999999999" };
        Assert.Throws<InvalidDataException>(() => Verify(manifest: manifest));
    }
}
