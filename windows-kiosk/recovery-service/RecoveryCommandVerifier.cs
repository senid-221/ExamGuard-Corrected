using System.Globalization;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Security.Cryptography;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Verifies device-bound, short-lived recovery command envelopes and reserves
/// command IDs/nonces before any future dispatcher is allowed to act.
/// This component deliberately does not execute commands or mutate Windows policy.
/// </summary>
public sealed class RecoveryCommandVerifier : IRecoveryCommandVerifier
{
    private const int MaximumEnvelopeBytes = 16 * 1024;
    private static readonly TimeSpan MaximumLifetime = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan ClockSkew = TimeSpan.FromSeconds(30);
    private readonly ILogger<RecoveryCommandVerifier> _logger;
    private readonly IReplayProtectionStore _replayStore;
    private readonly IProtectedRecoveryTransactionStore _transactionStore;
    private readonly string _deviceId;
    private readonly string _trustedKeyDirectory;

    public RecoveryCommandVerifier(
        ILogger<RecoveryCommandVerifier> logger,
        IReplayProtectionStore replayStore,
        IProtectedRecoveryTransactionStore transactionStore)
    {
        _logger = logger;
        _replayStore = replayStore;
        _transactionStore = transactionStore;
        _deviceId = Environment.GetEnvironmentVariable("EXAMGUARD_DEVICE_ID")?.Trim() ?? "";
        _trustedKeyDirectory = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
            "ExamGuard", "Keys");
    }

    public async Task<VerifiedRecoveryCommand> VerifyAndReserveAsync(
        string envelopeJson,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(envelopeJson);
        if (System.Text.Encoding.UTF8.GetByteCount(envelopeJson) is 0 or > MaximumEnvelopeBytes)
            throw new InvalidDataException("Recovery command envelope size is invalid.");
        if (string.IsNullOrWhiteSpace(_deviceId))
            throw new InvalidOperationException("EXAMGUARD_DEVICE_ID has not been provisioned.");

        using var document = JsonDocument.Parse(envelopeJson, new JsonDocumentOptions
        {
            AllowTrailingCommas = false,
            CommentHandling = JsonCommentHandling.Disallow,
            MaxDepth = 8
        });
        RejectDuplicateProperties(document.RootElement);

        var root = document.RootElement;
        RequireObject(root, "envelope");
        EnsureOnlyProperties(root, "keyId", "payload", "signature");

        var keyId = RequiredString(root, "keyId", 1, 128);
        if (!IsSafeKeyId(keyId))
            throw new InvalidDataException("The recovery command key ID is invalid.");

        var signatureText = RequiredString(root, "signature", 16, 2048);
        byte[] signature;
        try { signature = Convert.FromBase64String(signatureText); }
        catch (FormatException ex) { throw new InvalidDataException("The command signature is not valid Base64.", ex); }

        var payloadElement = root.GetProperty("payload");
        RequireObject(payloadElement, "payload");
        EnsureOnlyProperties(payloadElement,
            "schemaVersion", "commandId", "deviceId", "transactionId", "sessionId",
            "command", "issuedAtUtc", "expiresAtUtc", "nonce", "reason", "attemptId");

        var payload = ParsePayload(payloadElement);
        ValidatePayload(payload);

        var canonicalBytes = RecoveryCommandCanonicalizer.Serialize(payload);
        VerifySignature(keyId, canonicalBytes, signature);

        var now = DateTimeOffset.UtcNow;
        var issuedAt = ParseUtc(payload.IssuedAtUtc, "issuedAtUtc");
        var expiresAt = ParseUtc(payload.ExpiresAtUtc, "expiresAtUtc");
        if (issuedAt > now + ClockSkew)
            throw new InvalidDataException("The recovery command was issued in the future.");
        if (expiresAt < now - ClockSkew)
            throw new InvalidDataException("The recovery command has expired.");
        if (expiresAt <= issuedAt || expiresAt - issuedAt > MaximumLifetime)
            throw new InvalidDataException("The recovery command lifetime is invalid.");
        if (!string.Equals(payload.DeviceId, _deviceId, StringComparison.Ordinal))
            throw new InvalidDataException("The recovery command targets a different device.");

        // Status is read-only and must remain available when no transaction exists.
        // GetStatus and PrepareSession are the only commands that may be verified
        // without an existing transaction. Release commands require a binding.
        if (payload.Command is not ("GetStatus" or "PrepareSession"))
            await ValidateActiveTransactionAsync(payload, cancellationToken);

        await _replayStore.ReserveAsync(
            payload.CommandId, payload.Nonce, expiresAt, now, cancellationToken);

        _logger.LogInformation(
            "Signed recovery command authenticated and replay-reserved. KeyId={KeyId}; CommandId={CommandId}; DeviceId={DeviceId}; Command={Command}",
            keyId, payload.CommandId, payload.DeviceId, payload.Command);

        return new VerifiedRecoveryCommand(keyId, payload, now);
    }

    private void VerifySignature(string keyId, byte[] canonicalPayload, byte[] signature)
    {
        Directory.CreateDirectory(_trustedKeyDirectory);
        ProtectKeyDirectory(_trustedKeyDirectory);
        var keyPath = Path.Combine(_trustedKeyDirectory, keyId + ".pem");
        if (!File.Exists(keyPath))
            throw new CryptographicException("The recovery command signing key is not trusted on this device.");
        ProtectKeyFile(keyPath);

        using var rsa = RSA.Create();
        rsa.ImportFromPem(File.ReadAllText(keyPath));
        if (!rsa.VerifyData(canonicalPayload, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pss))
            throw new CryptographicException("The recovery command signature is invalid.");
    }


    private async Task ValidateActiveTransactionAsync(
        RecoveryCommandPayload payload,
        CancellationToken cancellationToken)
    {
        // The protected store validates the immutable manifest and complete journal
        // chain. No legacy active-transaction JSON is trusted by the verifier.
        var manifest = await _transactionStore.ReadActiveAsync(cancellationToken)
            ?? throw new InvalidDataException("No active recovery transaction exists for this command.");
        var journal = await _transactionStore.ReadJournalAsync(manifest.TransactionId, cancellationToken);
        RecoveryCommandTransactionBinding.Validate(payload, manifest, journal);
    }

    private static void ProtectKeyDirectory(string path)
    {
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            FileSystemRights.FullControl,
            InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
            PropagationFlags.None,
            AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            FileSystemRights.FullControl,
            InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit,
            PropagationFlags.None,
            AccessControlType.Allow));
        new DirectoryInfo(path).SetAccessControl(security);
    }

    private static void ProtectKeyFile(string path)
    {
        var security = new FileSecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            FileSystemRights.FullControl,
            AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            FileSystemRights.FullControl,
            AccessControlType.Allow));
        new FileInfo(path).SetAccessControl(security);
    }

    private static RecoveryCommandPayload ParsePayload(JsonElement element)
    {
        if (!element.TryGetProperty("schemaVersion", out var version) ||
            version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out var schemaVersion))
            throw new InvalidDataException("schemaVersion must be an integer.");

        return new RecoveryCommandPayload(
            schemaVersion,
            RequiredString(element, "commandId", 36, 36),
            RequiredString(element, "deviceId", 1, 256),
            RequiredString(element, "transactionId", 16, 256),
            RequiredString(element, "sessionId", 1, 256),
            RequiredString(element, "command", 1, 32),
            RequiredString(element, "issuedAtUtc", 20, 64),
            RequiredString(element, "expiresAtUtc", 20, 64),
            RequiredString(element, "nonce", 32, 128),
            element.TryGetProperty("reason", out var reason)
                ? reason.ValueKind == JsonValueKind.String
                    ? reason.GetString()
                    : throw new InvalidDataException("reason must be a string.")
                : null,
            element.TryGetProperty("attemptId", out var attemptId)
                ? attemptId.ValueKind == JsonValueKind.String
                    ? attemptId.GetString()
                    : throw new InvalidDataException("attemptId must be a string.")
                : null);
    }

    private static void ValidatePayload(RecoveryCommandPayload payload)
    {
        if (payload.SchemaVersion != 1)
            throw new InvalidDataException("Unsupported recovery command schema version.");
        if (!Guid.TryParseExact(payload.CommandId, "D", out _))
            throw new InvalidDataException("commandId must be a canonical UUID.");
        if (payload.Command is not ("ReleaseExam" or "EmergencyRelease" or "GetStatus" or "PrepareSession"))
            throw new InvalidDataException("The recovery command type is not allowed.");
        if (payload.Command == "PrepareSession" && !Guid.TryParse(payload.AttemptId, out _))
            throw new InvalidDataException("PrepareSession requires a valid attemptId.");
        if (payload.Command != "PrepareSession" && payload.AttemptId is not null)
            throw new InvalidDataException("attemptId is only valid for PrepareSession.");
        if (payload.Command == "EmergencyRelease" && string.IsNullOrWhiteSpace(payload.Reason))
            throw new InvalidDataException("EmergencyRelease requires an audit reason.");
        if (payload.Reason?.Length > 1000)
            throw new InvalidDataException("The recovery command reason is too long.");
        if (payload.Nonce.Length is < 32 or > 128 ||
            payload.Nonce.Any(c => !(char.IsAsciiLetterOrDigit(c) || c is '-' or '_')))
            throw new InvalidDataException("nonce must be 32-128 URL-safe characters.");
    }

    private static DateTimeOffset ParseUtc(string value, string field)
    {
        if (!DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var parsed) ||
            !value.EndsWith('Z'))
            throw new InvalidDataException($"{field} must be a UTC ISO-8601 timestamp ending in Z.");
        return parsed;
    }

    private static string RequiredString(JsonElement element, string name, int min, int max)
    {
        if (!element.TryGetProperty(name, out var value) || value.ValueKind != JsonValueKind.String)
            throw new InvalidDataException($"{name} is required and must be a string.");
        var result = value.GetString() ?? "";
        if (result.Length < min || result.Length > max)
            throw new InvalidDataException($"{name} length is invalid.");
        return result;
    }

    private static void RequireObject(JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException($"{name} must be a JSON object.");
    }

    private static void EnsureOnlyProperties(JsonElement element, params string[] allowed)
    {
        var allow = new HashSet<string>(allowed, StringComparer.Ordinal);
        foreach (var property in element.EnumerateObject())
            if (!allow.Contains(property.Name))
                throw new InvalidDataException($"Unknown property '{property.Name}'.");
    }

    private static void RejectDuplicateProperties(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in element.EnumerateObject())
            {
                if (!names.Add(property.Name))
                    throw new InvalidDataException($"Duplicate JSON property '{property.Name}'.");
                RejectDuplicateProperties(property.Value);
            }
        }
        else if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in element.EnumerateArray())
                RejectDuplicateProperties(item);
        }
    }

    private static bool IsSafeKeyId(string keyId) =>
        keyId.All(c => char.IsAsciiLetterOrDigit(c) || c is '.' or '_' or '-');
}
