using System.Security.Cryptography;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryPrepareAcknowledgementSignerTests
{
    [Fact]
    public void SignsOnlyCompleteBaselineCaptureAcknowledgements()
    {
        var path = Path.Combine(Path.GetTempPath(), "ExamGuardAck-" + Guid.NewGuid().ToString("N") + ".pem");
        using var rsa = RSA.Create(2048);
        File.WriteAllText(path, rsa.ExportPkcs8PrivateKeyPem());

        try
        {
            var response = ValidResponse();
            var signed = new RecoveryPrepareAcknowledgementSigner(path).Sign(response);

            Assert.NotNull(signed.AcknowledgementSignature);
            Assert.True(rsa.VerifyData(
                RecoveryPrepareAcknowledgementSigner.Canonicalize(response),
                Convert.FromBase64String(signed.AcknowledgementSignature!),
                HashAlgorithmName.SHA256,
                RSASignaturePadding.Pss));

            var tampered = signed with { BaselineSha256 = new string('b', 64) };
            Assert.False(rsa.VerifyData(
                RecoveryPrepareAcknowledgementSigner.Canonicalize(tampered),
                Convert.FromBase64String(signed.AcknowledgementSignature!),
                HashAlgorithmName.SHA256,
                RSASignaturePadding.Pss));
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public void RejectsNonCaptureAndIncompleteResponses()
    {
        var path = Path.Combine(Path.GetTempPath(), "ExamGuardAck-" + Guid.NewGuid().ToString("N") + ".pem");
        using var rsa = RSA.Create(2048);
        File.WriteAllText(path, rsa.ExportPkcs8PrivateKeyPem());

        try
        {
            var signer = new RecoveryPrepareAcknowledgementSigner(path);
            Assert.Throws<InvalidOperationException>(() =>
                signer.Sign(ValidResponse() with { Status = "Rejected" }));
            Assert.Throws<InvalidOperationException>(() =>
                signer.Sign(ValidResponse() with { CurrentState = "Locked" }));
            Assert.Throws<InvalidDataException>(() =>
                signer.Sign(ValidResponse() with { JournalSequence = 2 }));
            Assert.Throws<InvalidDataException>(() =>
                signer.Sign(ValidResponse() with { DeviceId = "device-01" }));
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public void RejectsPublicKeyMaterialAsSigningKey()
    {
        var path = Path.Combine(Path.GetTempPath(), "ExamGuardAck-" + Guid.NewGuid().ToString("N") + ".pem");
        using var rsa = RSA.Create(2048);
        File.WriteAllText(path, rsa.ExportSubjectPublicKeyInfoPem());

        try
        {
            Assert.Throws<InvalidDataException>(() =>
                new RecoveryPrepareAcknowledgementSigner(path).Sign(ValidResponse()));
        }
        finally
        {
            File.Delete(path);
        }
    }

    private static RecoveryPipeResponse ValidResponse() => new(
        "BaselineCaptured",
        "33333333-3333-4333-8333-333333333333",
        "PrepareSession",
        null,
        "Captured",
        BaselineSha256: new string('a', 64),
        TransactionId: "11111111-1111-4111-8111-111111111111",
        DeviceId: "55555555-5555-4555-8555-555555555555",
        SessionId: "22222222-2222-4222-8222-222222222222",
        AttemptId: "44444444-4444-4444-8444-444444444444",
        JournalSequence: 1,
        JournalEntrySha256: new string('c', 64));
}
