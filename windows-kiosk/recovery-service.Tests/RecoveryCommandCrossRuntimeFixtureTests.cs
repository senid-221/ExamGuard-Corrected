using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryCommandCrossRuntimeFixtureTests
{
    [Fact]
    public void VerifiesTypescriptRsaPssFixtureUsingWindowsCanonicalizer()
    {
        var fixturePath = Path.Combine(AppContext.BaseDirectory, "Fixtures", "typescript-recovery-envelope.json");
        using var fixture = JsonDocument.Parse(File.ReadAllText(fixturePath));
        var root = fixture.RootElement;
        var payloadElement = root.GetProperty("payload");
        var payload = JsonSerializer.Deserialize<RecoveryCommandPayload>(payloadElement.GetRawText());
        Assert.NotNull(payload);

        var canonical = RecoveryCommandCanonicalizer.Serialize(payload!);
        var signature = Convert.FromBase64String(root.GetProperty("signature").GetString()!);
        using var rsa = RSA.Create();
        rsa.ImportFromPem(root.GetProperty("publicKeyPem").GetString());

        Assert.True(rsa.VerifyData(canonical, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pss),
            "The C# verifier could not validate the signature produced for the shared TypeScript fixture.");

        var expected = "{\"command\":\"GetStatus\",\"commandId\":\"123e4567-e89b-12d3-a456-426614174000\",\"deviceId\":\"device-123\",\"expiresAtUtc\":\"2026-12-21T06:05:00.000Z\",\"issuedAtUtc\":\"2026-12-21T06:00:00.000Z\",\"nonce\":\"0123456789abcdef0123456789abcdef\",\"schemaVersion\":1,\"sessionId\":\"session-123\",\"transactionId\":\"transaction-123456\"}";
        Assert.Equal(expected, Encoding.UTF8.GetString(canonical));
    }
}
