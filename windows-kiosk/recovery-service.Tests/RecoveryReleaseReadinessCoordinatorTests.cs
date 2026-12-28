using System.Security.Cryptography;
using System.Text;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryReleaseReadinessCoordinatorTests
{
    [Fact]
    public async Task ProductionAcceptanceProviderFailsClosedWithExplicitLiveWindowsGates()
    {
        const string snapshot = "{}";
        var manifest = Manifest(snapshot);
        var journal = new[]
        {
            new RecoveryTransactionJournalEntry(1, manifest.TransactionId, "Captured",
                DateTimeOffset.UtcNow.ToString("O"), new string('0', 64), new string('a', 64)),
            new RecoveryTransactionJournalEntry(2, manifest.TransactionId, "Locked",
                DateTimeOffset.UtcNow.ToString("O"), new string('a', 64), new string('b', 64)),
            new RecoveryTransactionJournalEntry(3, manifest.TransactionId, "ReleaseRequested",
                DateTimeOffset.UtcNow.ToString("O"), new string('b', 64), new string('c', 64))
        };

        var coordinator = new RecoveryReleaseReadinessCoordinator(new UnverifiedWindowsReleaseAcceptanceProvider());
        var result = await coordinator.AssessAsync(manifest, journal, CancellationToken.None);

        Assert.False(result.IsReady);
        Assert.Contains(result.BlockingReasons, reason => reason.Contains("Windows 10/11", StringComparison.Ordinal));
        Assert.Contains(result.BlockingReasons, reason => reason.Contains("effective Windows behavior", StringComparison.Ordinal));
        Assert.True(result.BlockingReasons.Count >= 5);
    }

    [Fact]
    public async Task RejectsBaselineHashMismatchBeforeAcceptanceAssessment()
    {
        const string snapshot = "{}";
        var manifest = Manifest(snapshot) with { BaselineSha256 = new string('0', 64) };
        var journal = new[]
        {
            new RecoveryTransactionJournalEntry(1, manifest.TransactionId, "ReleaseRequested",
                DateTimeOffset.UtcNow.ToString("O"), new string('0', 64), new string('a', 64))
        };
        var coordinator = new RecoveryReleaseReadinessCoordinator(new UnverifiedWindowsReleaseAcceptanceProvider());

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            coordinator.AssessAsync(manifest, journal, CancellationToken.None));
    }

    [Fact]
    public async Task RequiresReleaseRequestedJournalTail()
    {
        const string snapshot = "{}";
        var manifest = Manifest(snapshot);
        var journal = new[]
        {
            new RecoveryTransactionJournalEntry(1, manifest.TransactionId, "Locked",
                DateTimeOffset.UtcNow.ToString("O"), new string('0', 64), new string('a', 64))
        };
        var coordinator = new RecoveryReleaseReadinessCoordinator(new UnverifiedWindowsReleaseAcceptanceProvider());

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            coordinator.AssessAsync(manifest, journal, CancellationToken.None));
    }

    private static RecoveryTransactionManifest Manifest(string snapshot) =>
        new(1, "11111111-1111-4111-8111-111111111111", "device-01",
            "22222222-2222-4222-8222-222222222222", DateTimeOffset.UtcNow.ToString("O"),
            snapshot, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot))).ToLowerInvariant());
}
