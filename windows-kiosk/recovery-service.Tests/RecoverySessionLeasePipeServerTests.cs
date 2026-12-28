using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoverySessionLeasePipeServerTests
{
    private const string StudentSid = "S-1-5-21-1000000000-2000000000-3000000000-1001";

    [Fact]
    public void AllowsOnlyTheConfiguredInteractiveStudentSid()
    {
        Assert.True(RecoverySessionLeasePipeServer.IsAuthorizedStudentSid(StudentSid, StudentSid));
        Assert.False(RecoverySessionLeasePipeServer.IsAuthorizedStudentSid(
            "S-1-5-21-1000000000-2000000000-3000000000-1002", StudentSid));
        Assert.False(RecoverySessionLeasePipeServer.IsAuthorizedStudentSid("S-1-5-32-544", StudentSid));
        Assert.False(RecoverySessionLeasePipeServer.IsAuthorizedStudentSid(null, StudentSid));
        Assert.False(RecoverySessionLeasePipeServer.IsAuthorizedStudentSid(StudentSid, "not-a-sid"));
    }
}
