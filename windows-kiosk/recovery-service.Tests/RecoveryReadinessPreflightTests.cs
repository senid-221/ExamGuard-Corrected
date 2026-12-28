using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryReadinessPreflightTests
{
    [Fact]
    public void AllowsOnlyFullyVerifiedWindows11EnterpriseReadinessFacts()
    {
        var result = RecoveryReadinessPreflight.Evaluate(ReadyFacts());

        Assert.True(result.CanBeginLockdown);
        Assert.Empty(result.BlockingReasons);
    }

    [Theory]
    [InlineData("Professional")]
    [InlineData("Core")]
    [InlineData("EnterpriseS")]
    [InlineData("")]
    public void BlocksEditionsOutsideTheExplicitKeyboardFilterAllowlist(string edition)
    {
        var result = RecoveryReadinessPreflight.Evaluate(ReadyFacts() with { EditionId = edition });

        Assert.False(result.CanBeginLockdown);
        Assert.Contains(result.BlockingReasons, reason => edition.Length == 0
            ? reason.Contains("could not be identified", StringComparison.Ordinal)
            : reason.Contains("allowlist", StringComparison.Ordinal));
    }

    [Fact]
    public void AllowsEducationAndIoTEnterpriseEditions()
    {
        foreach (var edition in new[] { "Education", "IoTEnterprise" })
        {
            var result = RecoveryReadinessPreflight.Evaluate(ReadyFacts() with { EditionId = edition });
            Assert.True(result.CanBeginLockdown);
        }
    }

    [Fact]
    public void BlocksWhenAnyRequiredRecoveryEvidenceIsMissing()
    {
        var result = RecoveryReadinessPreflight.Evaluate(ReadyFacts() with
        {
            IsAdministrator = false,
            AssignedAccessProviderAvailable = false,
            KeyboardFilterProviderAvailable = false,
            BaselineVerified = false
        });

        Assert.False(result.CanBeginLockdown);
        Assert.Equal(4, result.BlockingReasons.Count);
    }

    [Fact]
    public void BlocksUnsupportedWindowsBuildsAndNonClientOperatingSystems()
    {
        var oldBuild = RecoveryReadinessPreflight.Evaluate(ReadyFacts() with { BuildNumber = 19044 });
        var server = RecoveryReadinessPreflight.Evaluate(ReadyFacts() with { IsWindowsClient = false });

        Assert.False(oldBuild.CanBeginLockdown);
        Assert.False(server.CanBeginLockdown);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(false)]
    public void BlocksWindows10TwentyTwoH2WhenSecurityUpdateCoverageIsNotConfirmed(bool? confirmed)
    {
        var result = RecoveryReadinessPreflight.Evaluate(ReadyFacts() with
        {
            BuildNumber = 19045,
            Windows10SecurityUpdatesConfirmed = confirmed
        });

        Assert.False(result.CanBeginLockdown);
        Assert.Contains(result.BlockingReasons, reason => reason.Contains("security-update coverage", StringComparison.Ordinal));
    }

    [Fact]
    public void AllowsWindows10TwentyTwoH2OnlyWhenServicingCoverageIsConfirmed()
    {
        var result = RecoveryReadinessPreflight.Evaluate(ReadyFacts() with
        {
            BuildNumber = 19045,
            Windows10SecurityUpdatesConfirmed = true
        });

        Assert.True(result.CanBeginLockdown);
    }

    private static RecoveryReadinessFacts ReadyFacts() => new(
        IsWindowsClient: true,
        BuildNumber: 26100,
        EditionId: "Enterprise",
        IsAdministrator: true,
        AssignedAccessProviderAvailable: true,
        KeyboardFilterProviderAvailable: true,
        BaselineVerified: true,
        Windows10SecurityUpdatesConfirmed: null);
}
