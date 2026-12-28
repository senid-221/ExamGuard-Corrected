using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryPrepareBrokerPipeServerTests
{
    [Fact]
    public void BrokerPipeCreationEnablesRemoteClientRejection()
    {
        Assert.Equal(0x00000008u, RecoveryPrepareBrokerPipeServer.PipeRejectRemoteClientsFlag);
    }

    [Theory]
    [InlineData("S-1-5-21-100-200-300-1001", "S-1-5-21-100-200-300-1001", true)]
    [InlineData("S-1-5-21-100-200-300-1002", "S-1-5-21-100-200-300-1001", false)]
    [InlineData("S-1-5-18", "S-1-5-21-100-200-300-1001", false)]
    [InlineData("S-1-5-32-544", "S-1-5-21-100-200-300-1001", false)]
    [InlineData(null, "S-1-5-21-100-200-300-1001", false)]
    [InlineData("S-1-5-21-100-200-300-1001", "S-1-5-18", false)]
    public void BrokerAuthorizesOnlyTheExactConfiguredInteractiveAccount(
        string? actualSid, string expectedSid, bool expected)
    {
        Assert.Equal(expected,
            RecoveryPrepareBrokerPipeServer.IsAuthorizedStudentSid(actualSid, expectedSid));
    }
}
