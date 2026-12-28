using System.Security.Cryptography;
using System.Text;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Signs the baseline-capture acknowledgement with a machine private key that
/// is readable only by LocalSystem and local Administrators. The interactive
/// student agent may relay the signature but cannot mint one.
/// </summary>
public sealed class RecoveryPrepareAcknowledgementSigner
{
    public const string Domain = "ExamGuard.PrepareSessionAck.v1";
    private readonly string _privateKeyPath;

    public RecoveryPrepareAcknowledgementSigner()
        : this(Environment.GetEnvironmentVariable("EXAMGUARD_DEVICE_ACK_PRIVATE_KEY_PATH")?.Trim()
            is { Length: > 0 } configured
                ? configured
                : Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                    "ExamGuard", "DeviceIdentity", "ack-private.pem"))
    {
    }

    public RecoveryPrepareAcknowledgementSigner(string privateKeyPath)
    {
        if (string.IsNullOrWhiteSpace(privateKeyPath))
            throw new ArgumentException("A device acknowledgement private-key path is required.", nameof(privateKeyPath));
        _privateKeyPath = privateKeyPath;
    }

    public RecoveryPipeResponse Sign(RecoveryPipeResponse response)
    {
        ArgumentNullException.ThrowIfNull(response);
        if (!string.Equals(response.Status, "BaselineCaptured", StringComparison.Ordinal) ||
            !string.Equals(response.Command, "PrepareSession", StringComparison.Ordinal) ||
            !string.Equals(response.CurrentState, "Captured", StringComparison.Ordinal))
            throw new InvalidOperationException("Only a successful PrepareSession baseline-capture response may be signed.");

        var canonical = Canonicalize(response);
        if (!File.Exists(_privateKeyPath))
            throw new InvalidOperationException("The protected device acknowledgement private key is not provisioned.");

        var pem = File.ReadAllText(_privateKeyPath);
        if (!pem.Contains("PRIVATE KEY", StringComparison.Ordinal) ||
            pem.Contains("PUBLIC KEY", StringComparison.Ordinal))
            throw new InvalidDataException("The device acknowledgement key file is not a private PEM key.");

        using var rsa = RSA.Create();
        rsa.ImportFromPem(pem);
        if (rsa.KeySize < 2048)
            throw new InvalidDataException("The device acknowledgement signing key must be at least 2048 bits.");

        var signature = rsa.SignData(
            canonical,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pss);

        return response with { AcknowledgementSignature = Convert.ToBase64String(signature) };
    }

    public static byte[] Canonicalize(RecoveryPipeResponse response)
    {
        ArgumentNullException.ThrowIfNull(response);
        if (!string.Equals(response.Status, "BaselineCaptured", StringComparison.Ordinal) ||
            !string.Equals(response.Command, "PrepareSession", StringComparison.Ordinal) ||
            !string.Equals(response.CurrentState, "Captured", StringComparison.Ordinal) ||
            response.ErrorCode is not null ||
            !IsCanonicalUuid(response.CommandId) ||
            !IsCanonicalUuid(response.TransactionId) ||
            !IsCanonicalUuid(response.DeviceId) ||
            !IsCanonicalUuid(response.SessionId) ||
            !IsCanonicalUuid(response.AttemptId) ||
            string.IsNullOrWhiteSpace(response.BaselineSha256) ||
            string.IsNullOrWhiteSpace(response.JournalEntrySha256) ||
            response.JournalSequence != 1 ||
            !IsSha256(response.BaselineSha256) ||
            !IsSha256(response.JournalEntrySha256))
            throw new InvalidDataException("The baseline acknowledgement is incomplete or malformed.");

        var value = string.Join("\n",
            Domain,
            response.Status,
            response.Command,
            response.CurrentState,
            response.CommandId,
            response.TransactionId,
            response.DeviceId,
            response.SessionId,
            response.AttemptId,
            response.BaselineSha256,
            response.JournalSequence.Value.ToString(System.Globalization.CultureInfo.InvariantCulture),
            response.JournalEntrySha256);

        return new UTF8Encoding(false, true).GetBytes(value);
    }

    private static bool IsCanonicalUuid(string? value) =>
        Guid.TryParseExact(value, "D", out _);

    private static bool IsSha256(string value) =>
        value.Length == 64 && value.All(c =>
            c is >= '0' and <= '9' or >= 'a' and <= 'f');
}
