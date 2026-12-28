using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryReleaseCommandPipeServerTests
{
    private const string StudentSid = "S-1-5-21-100-200-300-1001";
    private const string OtherSid = "S-1-5-21-100-200-300-1002";

    [Fact]
    public void AuthorizesOnlyTheConfiguredStudentSid()
    {
        Assert.True(RecoveryReleaseCommandPipeServer.IsAuthorizedStudentSid(StudentSid, StudentSid));
        Assert.False(RecoveryReleaseCommandPipeServer.IsAuthorizedStudentSid(OtherSid, StudentSid));
        Assert.False(RecoveryReleaseCommandPipeServer.IsAuthorizedStudentSid("S-1-5-18", StudentSid));
        Assert.False(RecoveryReleaseCommandPipeServer.IsAuthorizedStudentSid(StudentSid, ""));
        Assert.False(RecoveryReleaseCommandPipeServer.IsAuthorizedStudentSid(StudentSid, "not-a-sid"));
        Assert.False(RecoveryReleaseCommandPipeServer.IsAuthorizedStudentSid(null, StudentSid));
    }

    [Theory]
    [InlineData("S-1-5-21-100-200-300-1001", true)]
    [InlineData("S-1-5-21-100-200-300-1002", true)]
    [InlineData("S-1-5-18", false)]
    [InlineData("S-1-5-32-544", false)]
    [InlineData("not-a-sid", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void ValidatesConfiguredStudentAccountSid(string? sid, bool expected)
    {
        Assert.Equal(expected, RecoveryReleaseCommandPipeServer.IsValidSid(sid));
    }

    [Theory]
    [InlineData("ReleaseExam", true)]
    [InlineData("EmergencyRelease", false)]
    [InlineData("PrepareSession", false)]
    [InlineData("GetStatus", false)]
    [InlineData("releaseexam", false)]
    [InlineData("ReleaseAll", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void AllowsOnlySignedReleaseCommandTypes(string? command, bool expected)
    {
        Assert.Equal(expected, RecoveryReleaseCommandPipeServer.IsReleaseCommand(command));
    }

    [Theory]
    [InlineData("{\"payload\":{\"command\":\"ReleaseExam\"}}", true)]
    [InlineData("{\"payload\":{\"command\":\"EmergencyRelease\"}}", false)]
    [InlineData("{\"payload\":{\"command\":\"GetStatus\"}}", false)]
    [InlineData("{\"payload\":{\"command\":\"ReleaseExam\",\"command\":\"EmergencyRelease\"}}", false)]
    [InlineData("{\"payload\":{\"command\":\"ReleaseExam\"},\"payload\":{\"command\":\"ReleaseExam\"}}", false)]
    [InlineData("{\"payload\":{\"command\":7}}", false)]
    [InlineData("not-json", false)]
    [InlineData("", false)]
    public void StudentEnvelopeAllowsOnlyUnambiguousReleaseExamCommand(string json, bool expected)
    {
        Assert.Equal(expected, RecoveryReleaseCommandPipeServer.IsStudentReleaseEnvelope(json));
    }

    [Fact]
    public void PipeDaclGrantsOnlySystemAndConfiguredStudent()
    {
        if (!OperatingSystem.IsWindows())
            return;

        var security = RecoveryReleaseCommandPipeServer.CreatePipeSecurity(StudentSid);
        Assert.True(security.AreAccessRulesProtected);

        var rules = security.GetAccessRules(
                includeExplicit: true,
                includeInherited: true,
                targetType: typeof(SecurityIdentifier))
            .Cast<PipeAccessRule>()
            .ToArray();

        Assert.Equal(2, rules.Length);
        Assert.Contains(rules, rule =>
            rule.IdentityReference.Value == new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null).Value &&
            rule.AccessControlType == AccessControlType.Allow &&
            (rule.PipeAccessRights & PipeAccessRights.FullControl) == PipeAccessRights.FullControl);
        Assert.Contains(rules, rule =>
            rule.IdentityReference.Value == StudentSid &&
            rule.AccessControlType == AccessControlType.Allow &&
            (rule.PipeAccessRights & PipeAccessRights.ReadWrite) == PipeAccessRights.ReadWrite);
        Assert.DoesNotContain(rules, rule =>
            rule.IdentityReference.Value == new SecurityIdentifier(WellKnownSidType.WorldSid, null).Value);
    }

    [Fact]
    public async Task NativeNamedPipeAcceptsTheConfiguredStudentSid()
    {
        if (!OperatingSystem.IsWindows())
            return;

        using var identity = WindowsIdentity.GetCurrent();
        var currentSid = identity.User?.Value;
        if (!RecoveryReleaseCommandPipeServer.IsValidSid(currentSid))
            return;

        await using var server = RecoveryReleaseCommandPipeServer.CreateServerInstance(currentSid!);
        using var client = new NamedPipeClientStream(
            ".",
            RecoveryReleaseCommandPipeServer.PipeName,
            PipeDirection.InOut,
            PipeOptions.Asynchronous);

        var connected = server.WaitForConnectionAsync();
        await client.ConnectAsync(5000);
        await connected.WaitAsync(TimeSpan.FromSeconds(5));

        Assert.True(server.IsConnected);
        Assert.True(client.IsConnected);

        // RunAsClient requires the server to read at least one byte first.
        await client.WriteAsync(new byte[] { 0x7B });
        var probe = new byte[1];
        var bytesRead = await server.ReadAsync(probe);
        Assert.Equal(1, bytesRead);
        Assert.Equal(0x7B, probe[0]);

        Assert.True(RecoveryReleaseCommandPipeServer.IsConfiguredStudentClient(server, currentSid!));
        Assert.False(RecoveryReleaseCommandPipeServer.IsConfiguredStudentClient(server, OtherSid));
        Assert.True((RecoveryReleaseCommandPipeServer.BuildPipeMode() &
            RecoveryReleaseCommandPipeServer.PipeRejectRemoteClientsFlag) != 0);
    }

    [Fact]
    public async Task NativeNamedPipeRejectsAnUnlistedSid()
    {
        if (!OperatingSystem.IsWindows())
            return;

        await using var server = RecoveryReleaseCommandPipeServer.CreateServerInstance(OtherSid);
        using var client = new NamedPipeClientStream(
            ".",
            RecoveryReleaseCommandPipeServer.PipeName,
            PipeDirection.InOut,
            PipeOptions.Asynchronous);

        Exception? connectionError = null;
        try
        {
            await client.ConnectAsync(1500);
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or IOException)
        {
            connectionError = ex;
        }

        Assert.NotNull(connectionError);
        Assert.False(client.IsConnected);
    }

    [Fact]
    public void PipeSecurityRejectsMalformedStudentSid()
    {
        if (!OperatingSystem.IsWindows())
            return;

        Assert.Throws<ArgumentException>(() =>
            RecoveryReleaseCommandPipeServer.CreatePipeSecurity("not-a-sid"));
    }
}
