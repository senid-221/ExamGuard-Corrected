using System.Text.Json.Serialization;

namespace ExamGuard.RecoveryService;

public sealed record RecoveryCommandPayload(
    [property: JsonPropertyName("schemaVersion"), JsonPropertyOrder(7)] int SchemaVersion,
    [property: JsonPropertyName("commandId"), JsonPropertyOrder(1)] string CommandId,
    [property: JsonPropertyName("deviceId"), JsonPropertyOrder(2)] string DeviceId,
    [property: JsonPropertyName("transactionId"), JsonPropertyOrder(9)] string TransactionId,
    [property: JsonPropertyName("sessionId"), JsonPropertyOrder(8)] string SessionId,
    [property: JsonPropertyName("command"), JsonPropertyOrder(0)] string Command,
    [property: JsonPropertyName("issuedAtUtc"), JsonPropertyOrder(4)] string IssuedAtUtc,
    [property: JsonPropertyName("expiresAtUtc"), JsonPropertyOrder(3)] string ExpiresAtUtc,
    [property: JsonPropertyName("nonce"), JsonPropertyOrder(5)] string Nonce,
    [property: JsonPropertyName("reason"), JsonPropertyOrder(6)] string? Reason,
    [property: JsonPropertyName("attemptId"), JsonPropertyOrder(10)] string? AttemptId = null);

public sealed record VerifiedRecoveryCommand(
    string KeyId,
    RecoveryCommandPayload Payload,
    DateTimeOffset AcceptedAtUtc);

public interface IRecoveryCommandVerifier
{
    Task<VerifiedRecoveryCommand> VerifyAndReserveAsync(
        string envelopeJson,
        CancellationToken cancellationToken);
}
