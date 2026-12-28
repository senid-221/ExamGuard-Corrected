using Xunit;
using ExamGuard.RecoveryService;

namespace ExamGuard.RecoveryService.Tests;

public sealed class ReplayProtectionStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(
        Path.GetTempPath(), "ExamGuard-ReplayTests-" + Guid.NewGuid().ToString("N"));
    private readonly string _mutexName = "Local\\ExamGuard.ReplayTests." + Guid.NewGuid().ToString("N");

    private ReplayProtectionStore CreateStore() => new(_root, _mutexName);

    [Fact]
    public async Task ReservesFirstCommand()
    {
        var now = DateTimeOffset.UtcNow;
        await CreateStore().ReserveAsync(
            Guid.NewGuid().ToString("D"), NewNonce(), now.AddMinutes(2), now, CancellationToken.None);

        Assert.True(File.Exists(Path.Combine(_root, "replay-ledger.tsv")));
        Assert.Single(File.ReadAllLines(Path.Combine(_root, "replay-ledger.tsv")));
    }

    [Fact]
    public async Task RejectsDuplicateCommandId()
    {
        var now = DateTimeOffset.UtcNow;
        var commandId = Guid.NewGuid().ToString("D");
        var store = CreateStore();
        await store.ReserveAsync(commandId, NewNonce(), now.AddMinutes(2), now, CancellationToken.None);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            store.ReserveAsync(commandId, NewNonce(), now.AddMinutes(2), now, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsDuplicateNonceAcrossDifferentCommands()
    {
        var now = DateTimeOffset.UtcNow;
        var nonce = NewNonce();
        var store = CreateStore();
        await store.ReserveAsync(Guid.NewGuid().ToString("D"), nonce, now.AddMinutes(2), now, CancellationToken.None);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            store.ReserveAsync(Guid.NewGuid().ToString("D"), nonce, now.AddMinutes(2), now, CancellationToken.None));
    }

    [Fact]
    public async Task RejectsCorruptLedgerAndDoesNotOverwriteEvidence()
    {
        Directory.CreateDirectory(_root);
        var ledger = Path.Combine(_root, "replay-ledger.tsv");
        const string corrupt = "not-a-valid-ledger-entry";
        await File.WriteAllTextAsync(ledger, corrupt);

        await Assert.ThrowsAsync<InvalidDataException>(() =>
            CreateStore().ReserveAsync(Guid.NewGuid().ToString("D"), NewNonce(),
                DateTimeOffset.UtcNow.AddMinutes(2), DateTimeOffset.UtcNow, CancellationToken.None));

        Assert.Equal(corrupt, await File.ReadAllTextAsync(ledger));
    }

    [Fact]
    public async Task SerializesConcurrentReservationsWithoutLosingEntries()
    {
        var now = DateTimeOffset.UtcNow;
        var store = CreateStore();
        var operations = Enumerable.Range(0, 20).Select(_ =>
            store.ReserveAsync(Guid.NewGuid().ToString("D"), NewNonce(),
                now.AddMinutes(2), now, CancellationToken.None));

        await Task.WhenAll(operations);

        Assert.Equal(20, File.ReadAllLines(Path.Combine(_root, "replay-ledger.tsv")).Length);
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_root))
                Directory.Delete(_root, recursive: true);
        }
        catch
        {
            // Temporary test data cleanup must not hide the test result.
        }
    }

    private static string NewNonce() => Convert.ToHexString(Guid.NewGuid().ToByteArray()) +
                                        Convert.ToHexString(Guid.NewGuid().ToByteArray());
}
