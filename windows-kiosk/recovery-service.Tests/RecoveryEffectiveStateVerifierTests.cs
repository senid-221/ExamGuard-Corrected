using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryEffectiveStateVerifierTests
{
    private const string TransactionId = "7c1c4a78-0c8b-4bb6-8f3d-7a0f66a76e71";
    private const string SessionId = "b3e8a6b0-4c8e-4e85-9a6d-6d5e4a9a1234";
    private static readonly DateTimeOffset RestoreAt = DateTimeOffset.Parse("2026-12-21T08:00:00Z");
    private const string Snapshot = """
    {
      "schemaVersion": 1,
      "transactionId": "7c1c4a78-0c8b-4bb6-8f3d-7a0f66a76e71",
      "deviceId": "device-123",
      "sessionId": "b3e8a6b0-4c8e-4e85-9a6d-6d5e4a9a1234",
      "capturedAtUtc": "2026-12-21T07:00:00Z",
      "adapters": [
        { "adapter": "AssignedAccess", "originalState": { "wasConfigured": false, "profileXml": null } },
        { "adapter": "KeyboardFilter", "originalState": { "featureEnabled": false, "rules": [] } }
      ]
    }
    """;

    [Fact]
    public async Task ReportsVerifiedOnlyWhenBothEffectiveStatesMatchAfterReboot()
    {
        var calls = new List<string>();
        var verifier = new RecoveryEffectiveStateVerifier(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", calls, true),
            new FakeAdapter("KeyboardFilter", calls, true)
        });

        var result = await verifier.VerifyAsync(Manifest(), Journal(), RestoreAt.AddMinutes(2), CancellationToken.None);

        Assert.Equal("Verified", result.Status);
        Assert.Equal(new[] { "AssignedAccess", "KeyboardFilter" }, result.VerifiedAdapters);
        Assert.Empty(result.BlockingReasons);
        Assert.Equal(new[] { "AssignedAccess", "KeyboardFilter" }, calls);
    }

    [Fact]
    public async Task ProviderReadBackAloneCannotAuthorizeEffectiveRestoration()
    {
        var calls = new List<string>();
        var verifier = new RecoveryEffectiveStateVerifier(new IRecoveryPolicyRestoreAdapter[]
        {
            new ProviderOnlyAdapter("AssignedAccess", calls),
            new ProviderOnlyAdapter("KeyboardFilter", calls)
        });

        var result = await verifier.VerifyAsync(Manifest(), Journal(), RestoreAt.AddMinutes(2), CancellationToken.None);

        Assert.Equal("RecoveryRequired", result.Status);
        Assert.Empty(result.VerifiedAdapters);
        Assert.Equal(2, result.BlockingReasons.Count);
        Assert.Contains(result.BlockingReasons, reason => reason.Contains("No adapter-specific effective Windows behavior check is implemented.", StringComparison.Ordinal));
        Assert.Empty(calls);
    }

    [Fact]
    public async Task KeepsRecoveryRequiredWhenAnyAdapterReportsMismatch()
    {
        var calls = new List<string>();
        var verifier = new RecoveryEffectiveStateVerifier(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", calls, true),
            new FakeAdapter("KeyboardFilter", calls, false)
        });

        var result = await verifier.VerifyAsync(Manifest(), Journal(), RestoreAt.AddMinutes(2), CancellationToken.None);

        Assert.Equal("RecoveryRequired", result.Status);
        Assert.Contains(result.BlockingReasons, reason => reason.Contains("KeyboardFilter", StringComparison.Ordinal));
    }

    [Fact]
    public async Task DoesNotCallAdaptersBeforePostRebootGatePasses()
    {
        var calls = new List<string>();
        var verifier = new RecoveryEffectiveStateVerifier(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", calls, true),
            new FakeAdapter("KeyboardFilter", calls, true)
        });

        var result = await verifier.VerifyAsync(Manifest(), Journal(), RestoreAt, CancellationToken.None);

        Assert.Equal("RecoveryRequired", result.Status);
        Assert.Empty(calls);
    }

    [Fact]
    public async Task MissingAdapterPreventsVerifiedStatus()
    {
        var verifier = new RecoveryEffectiveStateVerifier(new[]
        {
            new FakeAdapter("AssignedAccess", new List<string>(), true)
        });

        var result = await verifier.VerifyAsync(Manifest(), Journal(), RestoreAt.AddMinutes(2), CancellationToken.None);

        Assert.Equal("RecoveryRequired", result.Status);
        Assert.Contains(result.BlockingReasons, reason => reason.Contains("KeyboardFilter", StringComparison.Ordinal));
    }

    [Fact]
    public async Task RejectsBaselineHashMismatchBeforeCallingAdapters()
    {
        var calls = new List<string>();
        var verifier = new RecoveryEffectiveStateVerifier(new IRecoveryPolicyRestoreAdapter[]
        {
            new FakeAdapter("AssignedAccess", calls, true),
            new FakeAdapter("KeyboardFilter", calls, true)
        });

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            verifier.VerifyAsync(Manifest(new string('0', 64)), Journal(), RestoreAt.AddMinutes(2), CancellationToken.None));
        Assert.Empty(calls);
    }

    [Fact]
    public async Task DoesNotWriteJournalOrInvokeRestoreMethods()
    {
        var adapter = new FakeAdapter("AssignedAccess", new List<string>(), true);
        var verifier = new RecoveryEffectiveStateVerifier(new IRecoveryPolicyRestoreAdapter[]
        {
            adapter, new FakeAdapter("KeyboardFilter", new List<string>(), true)
        });

        await verifier.VerifyAsync(Manifest(), Journal(), RestoreAt.AddMinutes(2), CancellationToken.None);

        Assert.Equal(0, adapter.RestoreCalls);
    }

    private static RecoveryTransactionManifest Manifest(string? hash = null)
    {
        var actualHash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Snapshot))).ToLowerInvariant();
        return new RecoveryTransactionManifest(1, TransactionId, "device-123", SessionId,
            "2026-12-21T07:00:00Z", Snapshot, hash ?? actualHash);
    }

    private static IReadOnlyList<RecoveryTransactionJournalEntry> Journal() =>
        new[]
        {
            new RecoveryTransactionJournalEntry(1, TransactionId, "Restoring",
                RestoreAt.ToString("O"), new string('0', 64), new string('c', 64))
        };

    private sealed class FakeAdapter(string id, List<string> calls, bool matches) : IRecoveryPolicyRestoreAdapter
    {
        public string AdapterId => id;
        public int RestoreCalls { get; private set; }

        public Task RestoreBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
        {
            RestoreCalls++;
            throw new InvalidOperationException("Read-only verification must not invoke restore.");
        }

        public Task<bool> VerifyBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
        {
            calls.Add(id + ":provider");
            return Task.FromResult(matches);
        }

        public Task<RecoveryEffectiveStateEvidence> VerifyEffectiveStateWithEvidenceAsync(
            JsonElement originalState, CancellationToken cancellationToken)
        {
            calls.Add(id);
            return Task.FromResult(matches
                ? new RecoveryEffectiveStateEvidence(true, "test:effective-runtime", null)
                : RecoveryEffectiveStateEvidence.Unsupported("Test runtime state did not match."));
        }
    }

    private sealed class ProviderOnlyAdapter(string id, List<string> calls) : IRecoveryPolicyRestoreAdapter
    {
        public string AdapterId => id;
        public Task RestoreBaselineAsync(JsonElement originalState, CancellationToken cancellationToken) =>
            throw new InvalidOperationException("Effective-state verification must be read-only.");
        public Task<bool> VerifyBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
        {
            calls.Add(id + ":provider");
            return Task.FromResult(true);
        }
        // Deliberately relies on the fail-closed default VerifyEffectiveStateAsync.
    }
}
