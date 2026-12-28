using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Restores only the Keyboard Filter rule inventory captured by ExamGuard.
/// It deliberately refuses to change the optional-feature installation state:
/// enabling/disabling that Windows feature requires a reboot.
/// </summary>
public sealed class WindowsKeyboardFilterRestoreAdapter : IRecoveryPolicyRestoreAdapter
{
    private readonly IReadOnlyCommandRunner _runner;
    private readonly IWindowsRecoveryExecutionContext _executionContext;

    public WindowsKeyboardFilterRestoreAdapter(IReadOnlyCommandRunner runner)
        : this(runner, new WindowsRecoveryExecutionContext()) { }

    public WindowsKeyboardFilterRestoreAdapter(
        IReadOnlyCommandRunner runner,
        IWindowsRecoveryExecutionContext executionContext)
    {
        _runner = runner ?? throw new ArgumentNullException(nameof(runner));
        _executionContext = executionContext ?? throw new ArgumentNullException(nameof(executionContext));
    }

    public string AdapterId => "KeyboardFilter";

    public async Task RestoreBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
    {
        RecoveryBaselineStateValidator.Validate(AdapterId, originalState);
        var result = await RunAsync(originalState, apply: true, cancellationToken);
        if (result.ExitCode != 0)
            throw new InvalidOperationException("Keyboard Filter restore failed closed. " + SafeError(result.StandardError));
    }

    public async Task<bool> VerifyBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
    {
        RecoveryBaselineStateValidator.Validate(AdapterId, originalState);
        var result = await RunAsync(originalState, apply: false, cancellationToken);
        if (result.ExitCode != 0)
            throw new InvalidOperationException("Keyboard Filter state query failed closed. " + SafeError(result.StandardError));

        using var document = JsonDocument.Parse(result.StandardOutput);
        var observed = document.RootElement;
        if (observed.ValueKind != JsonValueKind.Object ||
            !observed.TryGetProperty("featureEnabled", out var enabled) ||
            enabled.ValueKind is not (JsonValueKind.True or JsonValueKind.False) ||
            !observed.TryGetProperty("rules", out var rules) ||
            rules.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("Keyboard Filter verification returned an invalid report.");

        if (enabled.GetBoolean() != originalState.GetProperty("featureEnabled").GetBoolean())
            return false;

        var expected = ReadRules(originalState.GetProperty("rules"));
        var actual = ReadRules(rules);
        return expected.Count == actual.Count &&
            expected.All(pair => actual.TryGetValue(pair.Key, out var value) && value == pair.Value);
    }

    private async Task<CommandResult> RunAsync(JsonElement originalState, bool apply, CancellationToken cancellationToken)
    {
        _executionContext.EnsureLocalSystem();

        var stateBase64 = Convert.ToBase64String(Encoding.UTF8.GetBytes(originalState.GetRawText()));
        var script = BuildScript(stateBase64, apply);
        var encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(script));
        return await _runner.RunAsync("powershell.exe",
            "-NoLogo -NoProfile -NonInteractive -EncodedCommand " + encoded,
            cancellationToken);
    }

    internal static string BuildScript(string stateBase64, bool apply)
    {
        if (string.IsNullOrWhiteSpace(stateBase64) ||
            stateBase64.Any(c => !(char.IsAsciiLetterOrDigit(c) || c is '+' or '/' or '=')))
            throw new ArgumentException("Invalid baseline payload.", nameof(stateBase64));

        var mode = apply ? "true" : "false";
        return """
            $ErrorActionPreference = 'Stop'
            $ProgressPreference = 'SilentlyContinue'
            $apply = __APPLY__
            $namespace = 'root\standardcimv2\embedded'
            $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__BASELINE__'))
            $baseline = $json | ConvertFrom-Json -ErrorAction Stop
            $feature = Get-WindowsOptionalFeature -Online -FeatureName 'Client-KeyboardFilter' -ErrorAction Stop
            if ($feature.State -notin @('Enabled','Disabled')) { throw 'Keyboard Filter feature state is indeterminate.' }
            $featureEnabled = ([string]$feature.State -eq 'Enabled')
            if ($featureEnabled -ne [bool]$baseline.featureEnabled) {
              throw 'Keyboard Filter feature state differs from baseline; feature changes require a separately approved reboot workflow.'
            }

            $expected = @{}
            foreach ($rule in @($baseline.rules)) {
              if ($rule.action -ne 'Enabled' -or $rule.originalValue -isnot [bool]) { throw 'Unsupported baseline rule shape.' }
              if ($expected.ContainsKey([string]$rule.key)) { throw 'Duplicate baseline Keyboard Filter rule.' }
              $expected[[string]$rule.key] = [bool]$rule.originalValue
            }

            $predefined = @(Get-WmiObject -Namespace $namespace -Class WEKF_PredefinedKey -ErrorAction Stop)
            $custom = @(Get-WmiObject -Namespace $namespace -Class WEKF_CustomKey -ErrorAction Stop)
            $scancodes = @(Get-WmiObject -Namespace $namespace -Class WEKF_Scancode -ErrorAction Stop)
            $currentPredefined = @{}
            foreach ($item in $predefined) { $currentPredefined['Predefined:' + [string]$item.Id] = $item }
            $currentCustom = @{}
            foreach ($item in $custom) { $currentCustom['Custom:' + [string]$item.Id] = $item }
            $currentScancodes = @{}
            foreach ($item in $scancodes) {
              $key = 'Scancode:' + [string]$item.Modifiers + ':' + ([int]$item.Scancode).ToString('X4')
              $currentScancodes[$key] = $item
            }

            foreach ($key in $expected.Keys) {
              if ($key.StartsWith('Predefined:', [StringComparison]::Ordinal) -and !$currentPredefined.ContainsKey($key)) { throw ('Missing predefined key: ' + $key) }
              if (!$key.StartsWith('Predefined:', [StringComparison]::Ordinal) -and
                  !$key.StartsWith('Custom:', [StringComparison]::Ordinal) -and
                  !$key.StartsWith('Scancode:', [StringComparison]::Ordinal)) { throw ('Unknown rule type: ' + $key) }
            }

            if ($apply) {
              foreach ($key in @($currentCustom.Keys)) {
                if (!$expected.ContainsKey($key)) {
                  $id = $key.Substring(7)
                  $class = [wmiclass]"\\.\root\standardcimv2\embedded:WEKF_CustomKey"
                  $status = $class.Remove($id)
                  if ($status.ReturnValue -ne 0 -and $status.ReturnValue -ne 2147942523) { throw ('Could not remove extra custom key: ' + $key) }
                }
              }
              foreach ($key in @($currentScancodes.Keys)) {
                if (!$expected.ContainsKey($key)) {
                  $suffix = $key.Substring(9)
                  $split = $suffix.LastIndexOf(':')
                  if ($split -lt 1) { throw 'Invalid captured scan-code identity.' }
                  $modifiers = $suffix.Substring(0, $split)
                  $code = [Convert]::ToUInt16($suffix.Substring($split + 1), 16)
                  $class = [wmiclass]"\\.\root\standardcimv2\embedded:WEKF_Scancode"
                  $status = $class.Remove($modifiers, $code)
                  if ($status.ReturnValue -ne 0 -and $status.ReturnValue -ne 2147942523) { throw ('Could not remove extra scan code: ' + $key) }
                }
              }

              foreach ($key in $expected.Keys) {
                $desired = [uint32]([bool]$expected[$key])
                if ($key.StartsWith('Predefined:', [StringComparison]::Ordinal)) {
                  $item = $currentPredefined[$key]
                  $item.Enabled = $desired
                  $item.Put() | Out-Null
                } elseif ($key.StartsWith('Custom:', [StringComparison]::Ordinal)) {
                  $id = $key.Substring(7)
                  $item = $currentCustom[$key]
                  if ($null -eq $item) {
                    $class = [wmiclass]"\\.\root\standardcimv2\embedded:WEKF_CustomKey"
                    $status = $class.Add($id)
                    if ($status.ReturnValue -ne 0) { throw ('Could not recreate custom key: ' + $key) }
                    $item = Get-WmiObject -Namespace $namespace -Class WEKF_CustomKey -ErrorAction Stop | Where-Object { $_.Id -eq $id }
                  }
                  if ($null -eq $item) { throw ('Custom key was not recreated: ' + $key) }
                  $item.Enabled = $desired
                  $item.Put() | Out-Null
                } else {
                  $suffix = $key.Substring(9)
                  $split = $suffix.LastIndexOf(':')
                  if ($split -lt 1) { throw 'Invalid captured scan-code identity.' }
                  $modifiers = $suffix.Substring(0, $split)
                  $code = [Convert]::ToUInt16($suffix.Substring($split + 1), 16)
                  $item = $currentScancodes[$key]
                  if ($null -eq $item) {
                    $class = [wmiclass]"\\.\root\standardcimv2\embedded:WEKF_Scancode"
                    $status = $class.Add($modifiers, $code)
                    if ($status.ReturnValue -ne 0) { throw ('Could not recreate scan code: ' + $key) }
                    $item = Get-WmiObject -Namespace $namespace -Class WEKF_Scancode -ErrorAction Stop |
                      Where-Object { $_.Modifiers -eq $modifiers -and $_.Scancode -eq $code }
                  }
                  if ($null -eq $item) { throw ('Scan code was not recreated: ' + $key) }
                  $item.Enabled = $desired
                  $item.Put() | Out-Null
                }
              }
            }

            $outputRules = @()
            foreach ($item in @(Get-WmiObject -Namespace $namespace -Class WEKF_PredefinedKey -ErrorAction Stop)) {
              $key = 'Predefined:' + [string]$item.Id
              $outputRules += [ordered]@{ key = $key; action = 'Enabled'; originalValue = [bool]$item.Enabled }
            }
            foreach ($item in @(Get-WmiObject -Namespace $namespace -Class WEKF_CustomKey -ErrorAction Stop)) {
              $key = 'Custom:' + [string]$item.Id
              $outputRules += [ordered]@{ key = $key; action = 'Enabled'; originalValue = [bool]$item.Enabled }
            }
            foreach ($item in @(Get-WmiObject -Namespace $namespace -Class WEKF_Scancode -ErrorAction Stop)) {
              $key = 'Scancode:' + [string]$item.Modifiers + ':' + ([int]$item.Scancode).ToString('X4')
              $outputRules += [ordered]@{ key = $key; action = 'Enabled'; originalValue = [bool]$item.Enabled }
            }
            [ordered]@{ featureEnabled = $featureEnabled; rules = @($outputRules | Sort-Object key) } |
              ConvertTo-Json -Compress -Depth 6
            """.Replace("__APPLY__", mode, StringComparison.Ordinal)
               .Replace("__BASELINE__", stateBase64, StringComparison.Ordinal);
    }

    private static Dictionary<string, bool> ReadRules(JsonElement rules)
    {
        var result = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var rule in rules.EnumerateArray())
        {
            var key = rule.GetProperty("key").GetString()
                ?? throw new InvalidDataException("Keyboard Filter rule key is missing.");
            if (rule.GetProperty("action").GetString() != "Enabled")
                throw new InvalidDataException("Keyboard Filter rule action is unsupported.");
            var value = rule.GetProperty("originalValue");
            if (value.ValueKind is not (JsonValueKind.True or JsonValueKind.False) ||
                !result.TryAdd(key, value.GetBoolean()))
                throw new InvalidDataException("Keyboard Filter rule inventory is invalid or duplicated.");
        }
        return result;
    }

    private static string SafeError(string? error) =>
        string.IsNullOrWhiteSpace(error) ? "No diagnostic output was returned." :
        error.Length > 500 ? error[..500] : error;
}
