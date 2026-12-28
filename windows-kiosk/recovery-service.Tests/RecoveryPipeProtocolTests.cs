using System.Buffers.Binary;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class RecoveryPipeProtocolTests
{
    [Theory]
    [InlineData("S-1-5-18", false, true)]
    [InlineData("S-1-5-21-1000", true, true)]
    [InlineData("S-1-5-21-1000", false, false)]
    [InlineData(null, true, true)]
    [InlineData(null, false, false)]
    public void AuthorizesOnlySystemOrAdministrators(string? userSid, bool isAdministrator, bool expected)
    {
        Assert.Equal(expected, RecoveryPipeProtocol.IsAuthorizedClient(userSid, isAdministrator));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(16385)]
    public async Task RejectsInvalidFrameLengths(int length)
    {
        var header = new byte[sizeof(int)];
        BinaryPrimitives.WriteInt32LittleEndian(header, length);
        await using var stream = new MemoryStream(header);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            RecoveryPipeProtocol.ReadFrameAsync(stream, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsTruncatedHeader()
    {
        await using var stream = new MemoryStream(new byte[] { 1, 2 });

        await Assert.ThrowsAsync<EndOfStreamException>(() =>
            RecoveryPipeProtocol.ReadFrameAsync(stream, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsTruncatedPayload()
    {
        var bytes = new byte[sizeof(int) + 2];
        BinaryPrimitives.WriteInt32LittleEndian(bytes, 5);
        await using var stream = new MemoryStream(bytes);

        await Assert.ThrowsAsync<EndOfStreamException>(() =>
            RecoveryPipeProtocol.ReadFrameAsync(stream, CancellationToken.None));
    }

    [Fact]
    public async Task RoundTripsLengthPrefixedFrame()
    {
        var expected = System.Text.Encoding.UTF8.GetBytes("{\"hello\":\"examguard\"}");
        await using var stream = new MemoryStream();

        await RecoveryPipeProtocol.WriteFrameAsync(stream, expected, CancellationToken.None);
        stream.Position = 0;
        var actual = await RecoveryPipeProtocol.ReadFrameAsync(stream, CancellationToken.None);

        Assert.Equal(expected, actual);
    }

    [Fact]
    public async Task RejectsOversizedResponse()
    {
        await using var stream = new MemoryStream();
        var payload = new byte[RecoveryPipeProtocol.MaximumFrameBytes + 1];

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            RecoveryPipeProtocol.WriteFrameAsync(stream, payload, CancellationToken.None));
    }
}
