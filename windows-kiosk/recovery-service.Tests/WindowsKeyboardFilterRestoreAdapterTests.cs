using System.Text;
using System.Text.Json;
using ExamGuard.RecoveryService;
using Xunit;

namespace ExamGuard.RecoveryService.Tests;

public sealed class WindowsKeyboardFilterRestoreAdapterTests
{
    private const string State = """{"featureEnabled":false,"rules":[{"key":"Predefined:Ctrl+Alt+Del","action":"Enabled","originalValue":false}]}""";

    [Fact]
    public void BuildsEncodedPowerShellRestoreAndReadOnlyScripts()
    {
        var payload = Convert.ToBase64String(Encoding.UTF8.GetBytes(State));
        var restore = WindowsKeyboardFilterRestoreAdapter.BuildScript(payload, apply: true);
        var verify = WindowsKeyboardFilterRestoreAdapter.BuildScript(payload, apply: false);

        Assert.Contains("$apply = true", restore, StringComparison.Ordinal);
        Assert.Contains("$apply = false", verify, StringComparison.Ordinal);
        Assert.Contains(payload, restore, StringComparison.Ordinal);
        Assert.Contains("WEKF_CustomKey", restore, StringComparison.Ordinal);
        Assert.Contains("WEKF_Scancode", restore, StringComparison.Ordinal);
        Assert.Contains("feature changes require a separately approved reboot workflow", restore, StringComparison.Ordinal);
    }

    [Fact]
    public void RejectsNonBooleanOrDuplicateRuleValues()
    {
        using var invalid = JsonDocument.Parse("""{"featureEnabled":false,"rules":[{"key":"Custom:X","action":"Enabled","originalValue":"false"}]}""");
        Assert.Throws<InvalidDataException>(() => RecoveryBaselineStateValidator.Validate("KeyboardFilter", invalid.RootElement));

        using var duplicate = JsonDocument.Parse("""{"featureEnabled":false,"rules":[{"key":"Custom:X","action":"Enabled","originalValue":true},{"key":"Custom:X","action":"Enabled","originalValue":false}]}""");
        Assert.Throws<InvalidDataException>(() => RecoveryBaselineStateValidator.Validate("KeyboardFilter", duplicate.RootElement));
    }

    [Fact]
    public void RejectsNonBase64Payload()
    {
        Assert.Throws<ArgumentException>(() => WindowsKeyboardFilterRestoreAdapter.BuildScript("not safe'; exit", apply: true));
    }

    [Fact]
    public async Task VerifiesCompleteReadBackInventory()
    {
        using var state = JsonDocument.Parse(State);
        var runner = new RecordingRunner("""{"featureEnabled":false,"rules":[{"key":"Predefined:Ctrl+Alt+Del","action":"Enabled","originalValue":false}]}""");
        var adapter = new WindowsKeyboardFilterRestoreAdapter(runner, new TestExecutionContext());

        Assert.True(await adapter.VerifyBaselineAsync(state.RootElement, CancellationToken.None));
        Assert.Equal("powershell.exe", runner.FileName);
        Assert.Contains("-EncodedCommand", runner.Arguments, StringComparison.Ordinal);
    }

    [Fact]
    public async Task VerificationFailsWhenAnyRuleOrFeatureDiffers()
    {
        using var state = JsonDocument.Parse(State);
        var runner = new RecordingRunner("""{"featureEnabled":true,"rules":[]}""");
        var adapter = new WindowsKeyboardFilterRestoreAdapter(runner, new TestExecutionContext());

        Assert.False(await adapter.VerifyBaselineAsync(state.RootElement, CancellationToken.None));
    }

    [Fact]
    public async Task RestoreInvokesOnlyEncodedPowerShellAfterBaselineValidation()
    {
        using var state = JsonDocument.Parse(State);
        var runner = new RecordingRunner(string.Empty);
        var adapter = new WindowsKeyboardFilterRestoreAdapter(runner, new TestExecutionContext());

        await adapter.RestoreBaselineAsync(state.RootElement, CancellationToken.None);

        Assert.Equal("powershell.exe", runner.FileName);
        Assert.Contains("-EncodedCommand", runner.Arguments, StringComparison.Ordinal);
    }

    [Fact]
    public async Task RefusesToRunOutsideLocalSystemBeforeStartingPowerShell()
    {
        using var state = JsonDocument.Parse(State);
        var runner = new RecordingRunner(string.Empty);
        var adapter = new WindowsKeyboardFilterRestoreAdapter(runner, new NonSystemExecutionContext());

        await Assert.ThrowsAsync<UnauthorizedAccessException>(() =>
            adapter.VerifyBaselineAsync(state.RootElement, CancellationToken.None));
        Assert.Null(runner.FileName);
    }

    private sealed class NonSystemExecutionContext : IWindowsRecoveryExecutionContext
    {
        public void EnsureLocalSystem() =>
            throw new UnauthorizedAccessException("LocalSystem is required.");
    }

    private sealed class TestExecutionContext : IWindowsRecoveryExecutionContext
    {
        public void EnsureLocalSystem() { }
    }

    private sealed class RecordingRunner(string output) : IReadOnlyCommandRunner
    {
        public string? FileName { get; private set; }
        public string? Arguments { get; private set; }

        public Task<CommandResult> RunAsync(string fileName, string arguments, CancellationToken cancellationToken)
        {
            FileName = fileName;
            Arguments = arguments;
            return Task.FromResult(new CommandResult(0, output, string.Empty));
        }
    }
}
