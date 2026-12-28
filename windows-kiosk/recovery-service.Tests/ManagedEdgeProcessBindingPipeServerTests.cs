using System.Text;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class ManagedEdgeProcessBindingPipeServerTests
{
    private const string StudentSid = "S-1-5-21-100-200-300-1001";

    [Fact]
    public void AllowsOnlyConfiguredStudentSid()
    {
        Assert.True(ManagedEdgeProcessBindingPipeServer.IsAuthorizedStudentSid(StudentSid, StudentSid));
        Assert.False(ManagedEdgeProcessBindingPipeServer.IsAuthorizedStudentSid(
            "S-1-5-21-100-200-300-1002", StudentSid));
        Assert.False(ManagedEdgeProcessBindingPipeServer.IsAuthorizedStudentSid("S-1-5-32-544", StudentSid));
        Assert.False(ManagedEdgeProcessBindingPipeServer.IsAuthorizedStudentSid(null, StudentSid));
        Assert.False(ManagedEdgeProcessBindingPipeServer.IsAuthorizedStudentSid(StudentSid, "invalid"));
    }

    [Fact]
    public void ParsesOnlyPositiveProcessId()
    {
        var frame = Encoding.UTF8.GetBytes("{\"processId\":4820}");
        Assert.Equal(4820, ManagedEdgeProcessBindingPipeServer.ParseRegistrationRequest(frame));
    }

    [Theory]
    [InlineData("{\"processId\":0}")]
    [InlineData("{\"processId\":-1}")]
    [InlineData("{\"processId\":\"4820\"}")]
    [InlineData("{\"pid\":4820}")]
    [InlineData("{\"processId\":4820,\"profile\":\"C:\\\\Temp\"}")]
    [InlineData("{\"processId\":4820,\"processId\":4821}")]
    [InlineData("[]")]
    public void RejectsInvalidOrExpandedRegistrationRequests(string json)
    {
        Assert.ThrowsAny<Exception>(() =>
            ManagedEdgeProcessBindingPipeServer.ParseRegistrationRequest(Encoding.UTF8.GetBytes(json)));
    }
}
