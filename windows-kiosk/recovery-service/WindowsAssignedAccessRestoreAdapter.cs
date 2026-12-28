using System.Text;
using System.Text.Json;
using System.Xml;
using System.Xml.Linq;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Restores the exact captured Assigned Access configuration through the
/// MDM Bridge provider. The host process must run as LocalSystem.
/// Windows applies the resulting configuration after a reboot/sign-in cycle;
/// this adapter verifies provider read-back, not post-reboot effective state.
/// </summary>
public sealed class WindowsAssignedAccessRestoreAdapter : IRecoveryPolicyRestoreAdapter
{
    private readonly IReadOnlyCommandRunner _runner;
    private readonly IWindowsRecoveryExecutionContext _executionContext;

    public WindowsAssignedAccessRestoreAdapter(IReadOnlyCommandRunner runner)
        : this(runner, new WindowsRecoveryExecutionContext()) { }

    public WindowsAssignedAccessRestoreAdapter(
        IReadOnlyCommandRunner runner,
        IWindowsRecoveryExecutionContext executionContext)
    {
        _runner = runner ?? throw new ArgumentNullException(nameof(runner));
        _executionContext = executionContext ?? throw new ArgumentNullException(nameof(executionContext));
    }

    public string AdapterId => "AssignedAccess";

    public async Task RestoreBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
    {
        RecoveryBaselineStateValidator.Validate(AdapterId, originalState);
        EnsureWindows();
        var result = await RunAsync(originalState, apply: true, cancellationToken);
        if (result.ExitCode != 0)
            throw new InvalidOperationException("Assigned Access restore failed closed. " + SafeError(result.StandardError));

        using var output = ParseOutput(result.StandardOutput);
        if (!Matches(originalState, output.RootElement))
            throw new InvalidOperationException("Assigned Access provider did not read back the captured baseline.");
    }

    public async Task<bool> VerifyBaselineAsync(JsonElement originalState, CancellationToken cancellationToken)
    {
        RecoveryBaselineStateValidator.Validate(AdapterId, originalState);
        EnsureWindows();
        var result = await RunAsync(originalState, apply: false, cancellationToken);
        if (result.ExitCode != 0)
            throw new InvalidOperationException("Assigned Access verification failed closed. " + SafeError(result.StandardError));

        using var output = ParseOutput(result.StandardOutput);
        return Matches(originalState, output.RootElement);
    }

    private async Task<CommandResult> RunAsync(JsonElement originalState, bool apply, CancellationToken cancellationToken)
    {
        _executionContext.EnsureLocalSystem();
        var payload = Convert.ToBase64String(Encoding.UTF8.GetBytes(originalState.GetRawText()));
        var script = BuildScript(payload, apply);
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

        return """
            $ErrorActionPreference = 'Stop'
            $ProgressPreference = 'SilentlyContinue'
            $apply = __APPLY__
            $namespace = 'root\cimv2\mdm\dmmap'
            $className = 'MDM_AssignedAccess'
            $baselineJson = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__BASELINE__'))
            $baseline = $baselineJson | ConvertFrom-Json -ErrorAction Stop
            if ($baseline.wasConfigured -isnot [bool]) { throw 'Assigned Access baseline flag is invalid.' }
            if ($baseline.wasConfigured -and [string]::IsNullOrWhiteSpace([string]$baseline.profileXml)) {
              throw 'Configured Assigned Access baseline has no XML.'
            }
            if (!$baseline.wasConfigured -and $null -ne $baseline.profileXml) {
              throw 'Unconfigured Assigned Access baseline must have a null XML value.'
            }

            function Read-AssignedAccess {
              $instances = @(Get-CimInstance -Namespace $namespace -ClassName $className -ErrorAction Stop)
              if ($instances.Count -ne 1) { throw 'Assigned Access provider did not return exactly one configuration instance.' }
              $value = $instances[0].Configuration
              if ([string]::IsNullOrWhiteSpace([string]$value)) {
                return [ordered]@{ wasConfigured = $false; profileXml = $null }
              }
              $xml = [System.Net.WebUtility]::HtmlDecode([string]$value)
              if ($xml.Length -gt 1048576) { throw 'Assigned Access configuration exceeds the safety limit.' }
              return [ordered]@{ wasConfigured = $true; profileXml = $xml }
            }

            if ($apply) {
              $instance = Get-CimInstance -Namespace $namespace -ClassName $className -ErrorAction Stop
              if ($null -eq $instance) { throw 'Assigned Access provider instance is unavailable.' }
              if ([bool]$baseline.wasConfigured) {
                $instance.Configuration = [System.Net.WebUtility]::HtmlEncode([string]$baseline.profileXml)
              } else {
                $instance.Configuration = $null
              }
              Set-CimInstance -CimInstance $instance -ErrorAction Stop | Out-Null
            }

            Read-AssignedAccess | ConvertTo-Json -Compress -Depth 4
            """.Replace("__APPLY__", apply ? "true" : "false", StringComparison.Ordinal)
               .Replace("__BASELINE__", stateBase64, StringComparison.Ordinal);
    }

    private static JsonDocument ParseOutput(string output)
    {
        if (string.IsNullOrWhiteSpace(output) || output.Length > 1_100_000)
            throw new InvalidDataException("Assigned Access provider returned empty or oversized output.");
        var document = JsonDocument.Parse(output, new JsonDocumentOptions
        {
            AllowTrailingCommas = false,
            CommentHandling = JsonCommentHandling.Disallow,
            MaxDepth = 8
        });
        try
        {
            RecoveryBaselineStateValidator.Validate("AssignedAccess", document.RootElement);
            return document;
        }
        catch
        {
            document.Dispose();
            throw;
        }
    }

    private static bool Matches(JsonElement expected, JsonElement actual)
    {
        if (expected.GetProperty("wasConfigured").GetBoolean() != actual.GetProperty("wasConfigured").GetBoolean())
            return false;
        if (!expected.GetProperty("wasConfigured").GetBoolean())
            return actual.GetProperty("profileXml").ValueKind == JsonValueKind.Null;

        var expectedXml = expected.GetProperty("profileXml").GetString();
        var actualXml = actual.GetProperty("profileXml").GetString();
        return expectedXml is not null && actualXml is not null && EquivalentXml(expectedXml, actualXml);
    }

    internal static bool EquivalentXml(string left, string right)
    {
        var settings = new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            IgnoreComments = false,
            IgnoreWhitespace = true,
            MaxCharactersInDocument = 1_048_576
        };
        using var leftReader = XmlReader.Create(new StringReader(left), settings);
        using var rightReader = XmlReader.Create(new StringReader(right), settings);
        var leftDocument = XDocument.Load(leftReader, LoadOptions.None);
        var rightDocument = XDocument.Load(rightReader, LoadOptions.None);
        return XNode.DeepEquals(leftDocument, rightDocument);
    }

    private static void EnsureWindows()
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Assigned Access restoration is Windows-only.");
    }

    private static string SafeError(string? error) =>
        string.IsNullOrWhiteSpace(error) ? "No diagnostic output was returned." :
        error.Length > 500 ? error[..500] : error;
}
