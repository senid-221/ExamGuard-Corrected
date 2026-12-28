using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

public sealed record RecoverySessionLeaseIdentity(
    string DeviceId,
    string SessionId,
    string AttemptId,
    string? InstitutionId = null,
    string? ExamId = null);

public sealed record VerifiedRecoverySessionLease(
    int Version,
    string KeyId,
    string DeviceId,
    string SessionId,
    string AttemptId,
    string InstitutionId,
    string ExamId,
    DateTimeOffset IssuedAtUtc,
    DateTimeOffset DeadlineUtc);

/// <summary>
/// Pure verifier for API-issued RSA-PSS kiosk leases. It uses only a trusted
/// public key and never needs the student-readable device bearer credential.
/// It performs no DPAPI access, persistence, IPC, or Windows policy action.
/// </summary>
public static class RecoverySessionLeaseVerifier
{
    private const int MaximumLeaseCharacters = 12 * 1024;
    private const int MaximumPayloadBytes = 8 * 1024;
    private const int MaximumSignatureBytes = 1024;
    private static readonly TimeSpan ClockSkew = TimeSpan.FromSeconds(30);
    private static readonly HashSet<string> ClaimNames = new(StringComparer.Ordinal)
    {
        "v", "sessionId", "deviceId", "attemptId", "institutionId", "examId", "issuedAt", "deadline"
    };

    public static VerifiedRecoverySessionLease Verify(
        string lease,
        string expectedKeyId,
        string publicKeyPem,
        RecoverySessionLeaseIdentity expected,
        DateTimeOffset nowUtc)
    {
        ArgumentNullException.ThrowIfNull(expected);
        if (string.IsNullOrWhiteSpace(lease) || lease.Length > MaximumLeaseCharacters)
            throw new InvalidDataException("Session lease size is invalid.");
        if (string.IsNullOrWhiteSpace(expectedKeyId) || expectedKeyId.Length > 128 ||
            !expectedKeyId.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '-'))
            throw new InvalidDataException("Trusted session lease key ID is invalid.");
        if (string.IsNullOrWhiteSpace(publicKeyPem) || publicKeyPem.Length > 16 * 1024 ||
            publicKeyPem.Contains("PRIVATE KEY", StringComparison.Ordinal))
            throw new InvalidDataException("Trusted session lease key must contain public PEM material only.");
        ValidateExpectedIdentity(expected);

        var parts = lease.Split('.');
        if (parts.Length != 3)
            throw new InvalidDataException("Session lease format is invalid.");
        if (!string.Equals(parts[0], expectedKeyId, StringComparison.Ordinal))
            throw new InvalidDataException("Session lease signing key ID is not trusted.");

        var payloadBytes = DecodeBase64Url(parts[1], MaximumPayloadBytes, "payload");
        var suppliedSignature = DecodeBase64Url(parts[2], MaximumSignatureBytes, "signature");

        using var rsa = RSA.Create();
        try
        {
            rsa.ImportFromPem(publicKeyPem);
        }
        catch (ArgumentException ex)
        {
            throw new InvalidDataException("Trusted session lease public key is malformed.", ex);
        }
        if (rsa.KeySize is < 2048 or > 8192 || suppliedSignature.Length != rsa.KeySize / 8)
            throw new InvalidDataException("Trusted session lease key or signature size is invalid.");

        if (!rsa.VerifyData(
                Encoding.ASCII.GetBytes(parts[1]),
                suppliedSignature,
                HashAlgorithmName.SHA256,
                RSASignaturePadding.Pss))
            throw new CryptographicException("Session lease RSA-PSS signature is invalid.");

        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(payloadBytes, new JsonDocumentOptions
            {
                AllowTrailingCommas = false,
                CommentHandling = JsonCommentHandling.Disallow,
                MaxDepth = 4
            });
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException("Session lease payload is not valid JSON.", ex);
        }

        using (document)
        {
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                throw new InvalidDataException("Session lease payload must be a JSON object.");

            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in root.EnumerateObject())
            {
                if (!ClaimNames.Contains(property.Name) || !seen.Add(property.Name))
                    throw new InvalidDataException("Session lease contains an unknown or duplicate claim.");
            }
            if (!seen.SetEquals(ClaimNames))
                throw new InvalidDataException("Session lease is missing one or more required claims.");

            var version = RequiredInt32(root, "v");
            var deviceId = RequiredString(root, "deviceId");
            var sessionId = RequiredString(root, "sessionId");
            var attemptId = RequiredString(root, "attemptId");
            var institutionId = RequiredString(root, "institutionId");
            var examId = RequiredString(root, "examId");
            var issuedAtMs = RequiredInt64(root, "issuedAt");
            var deadlineMs = RequiredInt64(root, "deadline");

            if (version != 1)
                throw new InvalidDataException("Session lease version is not supported.");
            ValidateUuid(deviceId, "deviceId");
            ValidateUuid(sessionId, "sessionId");
            ValidateUuid(attemptId, "attemptId");
            ValidateUuid(institutionId, "institutionId");
            ValidateUuid(examId, "examId");

            Match(deviceId, expected.DeviceId, "deviceId");
            Match(sessionId, expected.SessionId, "sessionId");
            Match(attemptId, expected.AttemptId, "attemptId");
            if (expected.InstitutionId is not null) Match(institutionId, expected.InstitutionId, "institutionId");
            if (expected.ExamId is not null) Match(examId, expected.ExamId, "examId");

            DateTimeOffset issuedAt;
            DateTimeOffset deadline;
            try
            {
                issuedAt = DateTimeOffset.FromUnixTimeMilliseconds(issuedAtMs);
                deadline = DateTimeOffset.FromUnixTimeMilliseconds(deadlineMs);
            }
            catch (ArgumentOutOfRangeException ex)
            {
                throw new InvalidDataException("Session lease timestamps are outside the supported range.", ex);
            }

            var now = nowUtc.ToUniversalTime();
            if (issuedAt > now + ClockSkew)
                throw new InvalidDataException("Session lease was issued too far in the future.");
            if (deadline <= now || deadline <= issuedAt)
                throw new InvalidDataException("Session lease is expired or has an invalid deadline.");

            return new VerifiedRecoverySessionLease(
                version, parts[0], deviceId, sessionId, attemptId, institutionId, examId,
                issuedAt, deadline);
        }
    }

    public static string GetKeyId(string lease)
    {
        if (string.IsNullOrWhiteSpace(lease) || lease.Length > MaximumLeaseCharacters)
            throw new InvalidDataException("Session lease size is invalid.");
        var parts = lease.Split('.');
        if (parts.Length != 3 || string.IsNullOrWhiteSpace(parts[0]) || parts[0].Length > 128 ||
            !parts[0].All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '-'))
            throw new InvalidDataException("Session lease format or signing key ID is invalid.");
        return parts[0];
    }

    private static byte[] DecodeBase64Url(string value, int maximumBytes, string field)
    {
        if (string.IsNullOrEmpty(value) || value.Length > maximumBytes * 2 ||
            value.Contains('=') || value.Any(c =>
                !(c is >= 'A' and <= 'Z' or >= 'a' and <= 'z' or >= '0' and <= '9' or '-' or '_')))
            throw new InvalidDataException($"Session lease {field} is not canonical base64url.");

        var base64 = value.Replace('-', '+').Replace('_', '/');
        base64 += new string('=', (4 - base64.Length % 4) % 4);
        byte[] decoded;
        try { decoded = Convert.FromBase64String(base64); }
        catch (FormatException ex) { throw new InvalidDataException($"Session lease {field} is malformed.", ex); }

        var canonical = Convert.ToBase64String(decoded).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        if (!string.Equals(canonical, value, StringComparison.Ordinal) || decoded.Length > maximumBytes)
            throw new InvalidDataException($"Session lease {field} is not canonical or exceeds its limit.");
        return decoded;
    }

    private static int RequiredInt32(JsonElement root, string name)
    {
        var value = root.GetProperty(name);
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt32(out var result))
            throw new InvalidDataException($"Session lease claim '{name}' must be an integer.");
        return result;
    }

    private static long RequiredInt64(JsonElement root, string name)
    {
        var value = root.GetProperty(name);
        if (value.ValueKind != JsonValueKind.Number || !value.TryGetInt64(out var result))
            throw new InvalidDataException($"Session lease claim '{name}' must be an integer.");
        return result;
    }

    private static string RequiredString(JsonElement root, string name)
    {
        var value = root.GetProperty(name);
        if (value.ValueKind != JsonValueKind.String)
            throw new InvalidDataException($"Session lease claim '{name}' must be a string.");
        var result = value.GetString();
        if (string.IsNullOrWhiteSpace(result) || result.Length > 128)
            throw new InvalidDataException($"Session lease claim '{name}' is empty or too long.");
        return result;
    }

    private static void ValidateExpectedIdentity(RecoverySessionLeaseIdentity identity)
    {
        ValidateUuid(identity.DeviceId, "expected deviceId");
        ValidateUuid(identity.SessionId, "expected sessionId");
        ValidateUuid(identity.AttemptId, "expected attemptId");
        if (identity.InstitutionId is not null) ValidateUuid(identity.InstitutionId, "expected institutionId");
        if (identity.ExamId is not null) ValidateUuid(identity.ExamId, "expected examId");
    }

    private static void ValidateUuid(string value, string name)
    {
        if (!Guid.TryParseExact(value, "D", out _))
            throw new InvalidDataException($"Session lease {name} must be a canonical UUID.");
    }

    private static void Match(string actual, string expected, string name)
    {
        if (!string.Equals(actual, expected, StringComparison.Ordinal))
            throw new InvalidDataException($"Session lease {name} does not match the active transaction.");
    }
}
