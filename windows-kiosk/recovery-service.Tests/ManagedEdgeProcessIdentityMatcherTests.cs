using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class ManagedEdgeProcessIdentityMatcherTests
{
    private static readonly DateTimeOffset Created =
        new(2026, 12, 25, 18, 30, 0, TimeSpan.Zero);
    private const int Pid = 4820;
    private const int SessionId = 3;
    private const string EdgePath = @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe";
    private const string ProfilePath = @"C:\ProgramData\ExamGuard\EdgeProfile\Session-abc";
    private const string StudentSid = "S-1-5-21-100-200-300-1001";
    private const string OtherProfilePath = @"C:\Users\Student\AppData\Local\Microsoft\Edge\User Data";

    private static ManagedEdgeProcessBinding Binding() =>
        new(Pid, Created, SessionId, EdgePath, ProfilePath) { OwnerSid = StudentSid };

    private static ManagedEdgeProcessSnapshot Snapshot(
        int? pid = null,
        DateTimeOffset? created = null,
        int? sessionId = null,
        string? executablePath = null,
        string? commandLine = null) =>
        new(
            pid ?? Pid,
            created ?? Created,
            sessionId ?? SessionId,
            executablePath ?? EdgePath,
            commandLine ?? $"\"{EdgePath}\" --user-data-dir=\"{ProfilePath}\" --kiosk https://examguard.example")
        { OwnerSid = StudentSid };

    [Fact]
    public void MatchesOnlyExactManagedEdgeProcessIdentity()
    {
        Assert.True(ManagedEdgeProcessIdentityMatcher.Matches(Binding(), Snapshot()));
    }

    [Fact]
    public void RejectsDifferentPid()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(Binding(), Snapshot(pid: Pid + 1)));
    }

    [Fact]
    public void RejectsPidReusedByNewProcessCreationTime()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot(created: Created.AddSeconds(1))));
    }

    [Fact]
    public void RejectsDifferentWindowsOwnerSid()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot() with { OwnerSid = "S-1-5-21-100-200-300-1002" }));
    }

    [Fact]
    public void RejectsDifferentWindowsSession()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot(sessionId: SessionId + 1)));
    }

    [Fact]
    public void RejectsDifferentExecutableEvenWhenItIsNamedEdge()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot(executablePath: @"C:\Temp\msedge.exe")));
    }

    [Fact]
    public void RejectsNonEdgeExecutable()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot(executablePath: @"C:\Program Files\Other\browser.exe")));
    }

    [Fact]
    public void RejectsDifferentIsolatedProfile()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot(commandLine: $"\"{EdgePath}\" --user-data-dir=\"{OtherProfilePath}\"")));
    }

    [Fact]
    public void RejectsProfilePathPrefixCollision()
    {
        var sibling = ProfilePath + "-not-the-same-profile";
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot(commandLine: $"\"{EdgePath}\" --user-data-dir=\"{sibling}\"")));
    }

    [Fact]
    public void RejectsMissingUserDataDirectoryArgument()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot(commandLine: $"\"{EdgePath}\" --kiosk https://examguard.example")));
    }

    [Fact]
    public void RejectsDuplicateUserDataDirectoryArguments()
    {
        var command = $"\"{EdgePath}\" --user-data-dir=\"{ProfilePath}\" --user-data-dir=\"{OtherProfilePath}\"";
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(Binding(), Snapshot(commandLine: command)));
    }

    [Fact]
    public void AcceptsCaseDifferencesInWindowsPaths()
    {
        Assert.True(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(),
            Snapshot(
                executablePath: EdgePath.ToUpperInvariant(),
                commandLine: $"\"{EdgePath.ToUpperInvariant()}\" --user-data-dir=\"{ProfilePath.ToUpperInvariant()}\"")));
    }

    [Fact]
    public void RejectsRelativeOrMalformedProfilePath()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot(commandLine: "\"msedge.exe\" --user-data-dir=relative-profile")));
    }

    [Fact]
    public void RejectsInvalidBinding()
    {
        var invalid = Binding() with { ProcessId = 0 };
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(invalid, Snapshot()));
    }

    [Fact]
    public void RejectsNullOrInvalidSnapshot()
    {
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(Binding(), null));
        Assert.False(ManagedEdgeProcessIdentityMatcher.Matches(
            Binding(), Snapshot(executablePath: "")));
    }
}
