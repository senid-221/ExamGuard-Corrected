using System.Security.Cryptography;
using System.Text;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryCommandCanonicalizerTests
{
    [Fact]
    public void EmitsPropertiesInCanonicalOrdinalOrderAndOmitsNullReason()
    {
        var payload = new RecoveryCommandPayload(
            1,
            "00000000-0000-4000-8000-000000000001",
            "device-01",
            "transaction-01",
            "session-01",
            "GetStatus",
            "2026-12-21T05:00:00Z",
            "2026-12-21T05:05:00Z",
            "0123456789abcdef0123456789abcdef",
            null);

        var actual = Encoding.UTF8.GetString(RecoveryCommandCanonicalizer.Serialize(payload));

        Assert.Equal(
            "{\"command\":\"GetStatus\",\"commandId\":\"00000000-0000-4000-8000-000000000001\",\"deviceId\":\"device-01\",\"expiresAtUtc\":\"2026-12-21T05:05:00Z\",\"issuedAtUtc\":\"2026-12-21T05:00:00Z\",\"nonce\":\"0123456789abcdef0123456789abcdef\",\"schemaVersion\":1,\"sessionId\":\"session-01\",\"transactionId\":\"transaction-01\"}",
            actual);
    }

    [Fact]
    public void EscapesStringsAndPreservesUnicodeDeterministically()
    {
        var payload = new RecoveryCommandPayload(
            1, "id", "device", "txn", "session", "EmergencyRelease",
            "2026-12-21T05:00:00Z", "2026-12-21T05:01:00Z",
            "0123456789abcdef0123456789abcdef", "Raison \"école\" \\ test");

        var first = RecoveryCommandCanonicalizer.Serialize(payload);
        var second = RecoveryCommandCanonicalizer.Serialize(payload);

        Assert.Equal(first, second);
        Assert.Contains("\"reason\":\"Raison \\\"école\\\" \\\\ test\"", Encoding.UTF8.GetString(first));
    }


    [Fact]
    public void IncludesAttemptIdInCanonicalPayloadForPrepareSession()
    {
        var payload = new RecoveryCommandPayload(
            1, "00000000-0000-4000-8000-000000000001", "device-01",
            "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222",
            "PrepareSession", "2026-12-21T05:00:00Z", "2026-12-21T05:05:00Z",
            "0123456789abcdef0123456789abcdef", null,
            "33333333-3333-4333-8333-333333333333");

        var actual = Encoding.UTF8.GetString(RecoveryCommandCanonicalizer.Serialize(payload));

        Assert.StartsWith("""{"attemptId":"33333333-3333-4333-8333-333333333333",""", actual);
        Assert.Contains(""" "command":"PrepareSession" """.Trim(), actual);
    }

    [Fact]
    public void CanonicalPayloadSignatureRoundTripsWithRsaPssSha256()
    {
        using var rsa = RSA.Create(2048);
        var payload = new RecoveryCommandPayload(
            1, "00000000-0000-4000-8000-000000000001", "device-01",
            "transaction-01", "session-01", "ReleaseExam",
            "2026-12-21T05:00:00Z", "2026-12-21T05:05:00Z",
            "0123456789abcdef0123456789abcdef", null);
        var canonical = RecoveryCommandCanonicalizer.Serialize(payload);
        var signature = rsa.SignData(canonical, HashAlgorithmName.SHA256, RSASignaturePadding.Pss);

        Assert.True(rsa.VerifyData(canonical, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pss));

        var changed = canonical.Concat(Encoding.UTF8.GetBytes(" ")).ToArray();
        Assert.False(rsa.VerifyData(changed, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pss));
    }
}
