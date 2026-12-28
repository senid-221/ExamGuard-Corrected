using System.Buffers.Binary;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Bounded, length-prefixed framing for the local recovery pipe.
/// A frame is one UTF-8 JSON document preceded by a 4-byte little-endian length.
/// </summary>
public static class RecoveryPipeProtocol
{
    public const int MaximumFrameBytes = 16 * 1024;

    public static async Task<byte[]> ReadFrameAsync(Stream stream, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(stream);
        var header = new byte[sizeof(int)];
        await stream.ReadExactlyAsync(header, cancellationToken);
        var length = BinaryPrimitives.ReadInt32LittleEndian(header);
        if (length is <= 0 or > MaximumFrameBytes)
            throw new InvalidDataException("Recovery pipe frame length is outside the allowed range.");

        var payload = new byte[length];
        await stream.ReadExactlyAsync(payload, cancellationToken);
        return payload;
    }

    public static async Task WriteFrameAsync(Stream stream, ReadOnlyMemory<byte> payload, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(stream);
        if (payload.Length is <= 0 or > MaximumFrameBytes)
            throw new InvalidDataException("Recovery pipe response length is outside the allowed range.");

        var header = new byte[sizeof(int)];
        BinaryPrimitives.WriteInt32LittleEndian(header, payload.Length);
        await stream.WriteAsync(header, cancellationToken);
        await stream.WriteAsync(payload, cancellationToken);
        await stream.FlushAsync(cancellationToken);
    }

    public static byte[] SerializeResponse(RecoveryPipeResponse response) =>
        JsonSerializer.SerializeToUtf8Bytes(response);

    public static bool IsAuthorizedClient(string? userSid, bool isLocalAdministrator)
    {
        const string localSystemSid = "S-1-5-18";
        return string.Equals(userSid, localSystemSid, StringComparison.Ordinal) || isLocalAdministrator;
    }
}

public sealed record RecoveryPipeResponse(
    string Status,
    string? CommandId,
    string? Command,
    string? ErrorCode,
    string? CurrentState = null,
    RecoveryStatusDiagnostic? Diagnostic = null,
    RecoveryReleaseReadiness? Readiness = null,
    string? BaselineSha256 = null,
    string? TransactionId = null,
    string? DeviceId = null,
    string? SessionId = null,
    string? AttemptId = null,
    long? JournalSequence = null,
    string? JournalEntrySha256 = null,
    string? AcknowledgementSignature = null);
