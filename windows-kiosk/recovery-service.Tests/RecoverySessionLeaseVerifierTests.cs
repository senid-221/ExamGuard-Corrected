using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoverySessionLeaseVerifierTests
{
    private const string KeyId = "examguard-recovery-2026";
    private static readonly DateTimeOffset Now =
        new(2026, 12, 25, 20, 30, 0, TimeSpan.Zero);
    private static readonly RecoverySessionLeaseIdentity Expected = new(
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333",
        "44444444-4444-4444-8444-444444444444",
        "55555555-5555-4555-8555-555555555555");

    private static (string KeyId, string PublicKeyPem, string Lease) Fixture()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "Fixtures", "typescript-session-lease.json");
        using var fixture = JsonDocument.Parse(File.ReadAllText(path));
        return (
            fixture.RootElement.GetProperty("keyId").GetString()!,
            fixture.RootElement.GetProperty("publicKeyPem").GetString()!,
            fixture.RootElement.GetProperty("lease").GetString()!);
    }

    [Fact]
    public void VerifiesApiCompatibleRsaPssLeaseAndAllIdentityClaims()
    {
        var fixture = Fixture();
        var verified = RecoverySessionLeaseVerifier.Verify(fixture.Lease, fixture.KeyId, fixture.PublicKeyPem, Expected, Now);

        Assert.Equal(1, verified.Version);
        Assert.Equal(KeyId, verified.KeyId);
        Assert.Equal(Expected.DeviceId, verified.DeviceId);
        Assert.Equal(Expected.SessionId, verified.SessionId);
        Assert.Equal(Expected.AttemptId, verified.AttemptId);
        Assert.Equal(Expected.InstitutionId, verified.InstitutionId);
        Assert.Equal(Expected.ExamId, verified.ExamId);
        Assert.Equal(DateTimeOffset.Parse("2026-12-25T20:00:00Z"), verified.IssuedAtUtc);
        Assert.Equal(DateTimeOffset.Parse("2026-12-25T21:00:00Z"), verified.DeadlineUtc);
    }

    [Fact]
    public void VerifiesWithOnlyTheTransactionBoundDeviceSessionAndAttemptClaims()
    {
        var fixture = Fixture();
        var transactionIdentity = new RecoverySessionLeaseIdentity(
            Expected.DeviceId, Expected.SessionId, Expected.AttemptId);

        var verified = RecoverySessionLeaseVerifier.Verify(
            fixture.Lease, fixture.KeyId, fixture.PublicKeyPem, transactionIdentity, Now);

        Assert.Equal(Expected.DeviceId, verified.DeviceId);
        Assert.Equal(Expected.SessionId, verified.SessionId);
        Assert.Equal(Expected.AttemptId, verified.AttemptId);
    }

    [Fact]
    public void RejectsUntrustedKeyIdAndWrongPublicKey()
    {
        var fixture = Fixture();
        Assert.Throws<InvalidDataException>(() =>
            RecoverySessionLeaseVerifier.Verify(fixture.Lease, "other-key", fixture.PublicKeyPem, Expected, Now));

        using var other = RSA.Create(3072);
        Assert.Throws<CryptographicException>(() =>
            RecoverySessionLeaseVerifier.Verify(fixture.Lease, fixture.KeyId, other.ExportSubjectPublicKeyInfoPem(), Expected, Now));
    }

    [Fact]
    public void RejectsTamperedPayload()
    {
        var fixture = Fixture();
        var parts = fixture.Lease.Split('.');
        var payload = Encoding.UTF8.GetString(Decode(parts[1])).Replace("\"examId\":\"5555", "\"examId\":\"6555");
        var tampered = parts[0] + "." + Encode(Encoding.UTF8.GetBytes(payload)) + "." + parts[2];

        Assert.Throws<CryptographicException>(() =>
            RecoverySessionLeaseVerifier.Verify(tampered, fixture.KeyId, fixture.PublicKeyPem, Expected, Now));
    }

    [Theory]
    [InlineData("DeviceId")]
    [InlineData("SessionId")]
    [InlineData("AttemptId")]
    [InlineData("InstitutionId")]
    [InlineData("ExamId")]
    public void RejectsEveryIdentityMismatch(string property)
    {
        var fixture = Fixture();
        var mismatched = property switch
        {
            "DeviceId" => Expected with { DeviceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
            "SessionId" => Expected with { SessionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
            "AttemptId" => Expected with { AttemptId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
            "InstitutionId" => Expected with { InstitutionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
            _ => Expected with { ExamId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" }
        };

        Assert.Throws<InvalidDataException>(() =>
            RecoverySessionLeaseVerifier.Verify(fixture.Lease, fixture.KeyId, fixture.PublicKeyPem, mismatched, Now));
    }

    [Fact]
    public void RejectsExpiredAndFutureIssuedLeases()
    {
        var expired = SignPayload("{\"v\":1,\"sessionId\":\"22222222-2222-4222-8222-222222222222\",\"deviceId\":\"11111111-1111-4111-8111-111111111111\",\"attemptId\":\"33333333-3333-4333-8333-333333333333\",\"institutionId\":\"44444444-4444-4444-8444-444444444444\",\"examId\":\"55555555-5555-4555-8555-555555555555\",\"issuedAt\":1798228800000,\"deadline\":1798230599999}");
        var future = SignPayload("{\"v\":1,\"sessionId\":\"22222222-2222-4222-8222-222222222222\",\"deviceId\":\"11111111-1111-4111-8111-111111111111\",\"attemptId\":\"33333333-3333-4333-8333-333333333333\",\"institutionId\":\"44444444-4444-4444-8444-444444444444\",\"examId\":\"55555555-5555-4555-8555-555555555555\",\"issuedAt\":1798230631000,\"deadline\":1798232400000}");

        Assert.Throws<InvalidDataException>(() => RecoverySessionLeaseVerifier.Verify(expired.Lease, expired.KeyId, expired.PublicKeyPem, Expected, Now));
        Assert.Throws<InvalidDataException>(() => RecoverySessionLeaseVerifier.Verify(future.Lease, future.KeyId, future.PublicKeyPem, Expected, Now));
    }

    [Fact]
    public void RejectsUnknownAndDuplicateClaims()
    {
        var unknown = SignPayload("{\"v\":1,\"sessionId\":\"22222222-2222-4222-8222-222222222222\",\"deviceId\":\"11111111-1111-4111-8111-111111111111\",\"attemptId\":\"33333333-3333-4333-8333-333333333333\",\"institutionId\":\"44444444-4444-4444-8444-444444444444\",\"examId\":\"55555555-5555-4555-8555-555555555555\",\"issuedAt\":1798228800000,\"deadline\":1798232400000,\"admin\":true}");
        var duplicate = SignPayload("{\"v\":1,\"v\":1,\"sessionId\":\"22222222-2222-4222-8222-222222222222\",\"deviceId\":\"11111111-1111-4111-8111-111111111111\",\"attemptId\":\"33333333-3333-4333-8333-333333333333\",\"institutionId\":\"44444444-4444-4444-8444-444444444444\",\"examId\":\"55555555-5555-4555-8555-555555555555\",\"issuedAt\":1798228800000,\"deadline\":1798232400000}");

        Assert.Throws<InvalidDataException>(() => RecoverySessionLeaseVerifier.Verify(unknown.Lease, unknown.KeyId, unknown.PublicKeyPem, Expected, Now));
        Assert.Throws<InvalidDataException>(() => RecoverySessionLeaseVerifier.Verify(duplicate.Lease, duplicate.KeyId, duplicate.PublicKeyPem, Expected, Now));
    }

    [Theory]
    [InlineData("a.b.c")]
    [InlineData("bad-key.====.abcd")]
    [InlineData("bad-key.eyJ2IjoxfQ==.abcd")]
    public void RejectsMalformedOrNonCanonicalBase64Url(string lease)
    {
        var fixture = Fixture();
        Assert.ThrowsAny<Exception>(() =>
            RecoverySessionLeaseVerifier.Verify(lease, fixture.KeyId, fixture.PublicKeyPem, Expected, Now));
    }

    private static (string KeyId, string PublicKeyPem, string Lease) SignPayload(string json)
    {
        using var rsa = RSA.Create(3072);
        const string keyId = "examguard-test-key";
        var payload = Encode(Encoding.UTF8.GetBytes(json));
        var signature = rsa.SignData(
            Encoding.ASCII.GetBytes(payload), HashAlgorithmName.SHA256, RSASignaturePadding.Pss);
        return (keyId, rsa.ExportSubjectPublicKeyInfoPem(), keyId + "." + payload + "." + Encode(signature));
    }

    private static byte[] Decode(string value)
    {
        var normalized = value.Replace('-', '+').Replace('_', '/');
        normalized += new string('=', (4 - normalized.Length % 4) % 4);
        return Convert.FromBase64String(normalized);
    }

    private static string Encode(byte[] value) =>
        Convert.ToBase64String(value).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
