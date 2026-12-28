using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

public sealed record WindowsRecoveryBaselineCapture(
    JsonElement AssignedAccessState,
    JsonElement KeyboardFilterState,
    DateTimeOffset CapturedAtUtc);

/// <summary>
/// Reads the exact Assigned Access CSP configuration and Keyboard Filter WMI
/// rule values. This creates only an in-memory candidate; it never writes OS
/// settings or a protected recovery transaction.
/// </summary>
public interface IWindowsReadOnlyRecoveryBaselineCapture
{
    Task<WindowsRecoveryBaselineCapture> CaptureAsync(CancellationToken cancellationToken);
}

public sealed class WindowsReadOnlyRecoveryBaselineCapture : IWindowsReadOnlyRecoveryBaselineCapture
{
    private const string CaptureScript = """
        $ErrorActionPreference = 'Stop'
        $ProgressPreference = 'SilentlyContinue'

        $aa = Get-CimInstance -Namespace 'root\cimv2\mdm\dmmap' -ClassName 'MDM_AssignedAccess' -ErrorAction Stop
        if ($null -eq $aa) { throw 'Assigned Access CSP instance is unavailable; state cannot be proven.' }
        $configuration = $aa.Configuration
        if ([string]::IsNullOrWhiteSpace([string]$configuration)) {
          $assigned = [ordered]@{ wasConfigured = $false; profileXml = $null }
        } else {
          $xml = [System.Net.WebUtility]::HtmlDecode([string]$configuration)
          if ($xml.Length -gt 1048576) { throw 'Assigned Access configuration exceeds the safety limit.' }
          $assigned = [ordered]@{ wasConfigured = $true; profileXml = $xml }
        }

        $feature = Get-WindowsOptionalFeature -Online -FeatureName 'Client-KeyboardFilter' -ErrorAction Stop
        if ($feature.State -notin @('Enabled','Disabled')) {
          throw ('Keyboard Filter feature state is not definitive: ' + [string]$feature.State)
        }
        $rules = @()
        $namespace = 'root\standardcimv2\embedded'
        $predefined = @(Get-CimInstance -Namespace $namespace -ClassName 'WEKF_PredefinedKey' -ErrorAction Stop)
        foreach ($item in $predefined) {
          $rules += [ordered]@{ key = 'Predefined:' + [string]$item.Id; action = 'Enabled'; originalValue = [bool]$item.Enabled }
        }
        $custom = @(Get-CimInstance -Namespace $namespace -ClassName 'WEKF_CustomKey' -ErrorAction Stop)
        foreach ($item in $custom) {
          $rules += [ordered]@{ key = 'Custom:' + [string]$item.Id; action = 'Enabled'; originalValue = [bool]$item.Enabled }
        }
        $scancodes = @(Get-CimInstance -Namespace $namespace -ClassName 'WEKF_Scancode' -ErrorAction Stop)
        foreach ($item in $scancodes) {
          $key = 'Scancode:' + [string]$item.Modifiers + ':' + ([int]$item.Scancode).ToString('X4')
          $rules += [ordered]@{ key = $key; action = 'Enabled'; originalValue = [bool]$item.Enabled }
        }
        if ($rules.Count -gt 512) { throw 'Keyboard Filter rule count exceeds the safety limit.' }
        $keyboard = [ordered]@{ featureEnabled = ([string]$feature.State -eq 'Enabled'); rules = @($rules) }
        [ordered]@{ assignedAccess = $assigned; keyboardFilter = $keyboard } |
          ConvertTo-Json -Compress -Depth 8
        """;

    private readonly IReadOnlyCommandRunner _runner;

    public WindowsReadOnlyRecoveryBaselineCapture(IReadOnlyCommandRunner runner) =>
        _runner = runner ?? throw new ArgumentNullException(nameof(runner));

    public async Task<WindowsRecoveryBaselineCapture> CaptureAsync(CancellationToken cancellationToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Recovery baseline capture is Windows-only.");

        var encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(CaptureScript));
        var result = await _runner.RunAsync("powershell.exe",
            "-NoLogo -NoProfile -NonInteractive -EncodedCommand " + encoded,
            cancellationToken);
        if (result.ExitCode != 0)
            throw new InvalidDataException("Windows baseline capture failed; no candidate baseline was produced.");

        return ParseAndValidate(result.StandardOutput, DateTimeOffset.UtcNow);
    }

    public static WindowsRecoveryBaselineCapture ParseAndValidate(
        string json, DateTimeOffset capturedAtUtc)
    {
        if (string.IsNullOrWhiteSpace(json) || json.Length > 2_500_000)
            throw new InvalidDataException("Baseline capture output is empty or exceeds the safety limit.");
        if (capturedAtUtc.Offset != TimeSpan.Zero)
            throw new InvalidDataException("Capture timestamp must be UTC.");

        using var document = JsonDocument.Parse(json, new JsonDocumentOptions
        {
            AllowTrailingCommas = false,
            CommentHandling = JsonCommentHandling.Disallow,
            MaxDepth = 16
        });
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Baseline capture output must be an object.");

        var assigned = root.GetProperty("assignedAccess").Clone();
        var keyboard = root.GetProperty("keyboardFilter").Clone();
        RecoveryBaselineStateValidator.Validate("AssignedAccess", assigned);
        RecoveryBaselineStateValidator.Validate("KeyboardFilter", keyboard);
        return new WindowsRecoveryBaselineCapture(assigned, keyboard, capturedAtUtc);
    }
}
