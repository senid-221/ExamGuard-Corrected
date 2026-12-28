using System.Text.Encodings.Web;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Produces the RFC 8785-compatible canonical form for the fixed recovery
/// payload schema. Property names are emitted in UTF-16 ordinal order.
/// All payload values are strings, an optional string, or an integer.
/// </summary>
internal static class RecoveryCommandCanonicalizer
{
    private static readonly JsonWriterOptions WriterOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        Indented = false,
        SkipValidation = false
    };

    public static byte[] Serialize(RecoveryCommandPayload payload)
    {
        ArgumentNullException.ThrowIfNull(payload);
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream, WriterOptions))
        {
            writer.WriteStartObject();
            if (payload.AttemptId is not null)
                writer.WriteString("attemptId", payload.AttemptId);
            writer.WriteString("command", payload.Command);
            writer.WriteString("commandId", payload.CommandId);
            writer.WriteString("deviceId", payload.DeviceId);
            writer.WriteString("expiresAtUtc", payload.ExpiresAtUtc);
            writer.WriteString("issuedAtUtc", payload.IssuedAtUtc);
            writer.WriteString("nonce", payload.Nonce);
            if (payload.Reason is not null)
                writer.WriteString("reason", payload.Reason);
            writer.WriteNumber("schemaVersion", payload.SchemaVersion);
            writer.WriteString("sessionId", payload.SessionId);
            writer.WriteString("transactionId", payload.TransactionId);
            writer.WriteEndObject();
            writer.Flush();
        }
        return stream.ToArray();
    }
}
