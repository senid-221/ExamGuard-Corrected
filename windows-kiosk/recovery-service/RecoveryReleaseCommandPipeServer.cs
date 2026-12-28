using System.ComponentModel;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Student-facing, local-only intake for signed release commands. It accepts
/// only ReleaseExam/EmergencyRelease from the configured interactive SID.
/// The dispatcher persists release intent only; this broker never terminates Edge.
/// </summary>
public sealed class RecoveryReleaseCommandPipeServer : BackgroundService
{
    public const string PipeName = "ExamGuard.ReleaseCommand.v1";
    public const uint PipeRejectRemoteClientsFlag = 0x00000008;
    private const int MaximumInstances = 1;
    private static readonly TimeSpan ClientIoTimeout = TimeSpan.FromSeconds(10);
    private readonly ILogger<RecoveryReleaseCommandPipeServer> _logger;
    private readonly IRecoveryCommandVerifier _verifier;
    private readonly IRecoveryCommandDispatcher _dispatcher;
    private readonly string _studentSid;

    public RecoveryReleaseCommandPipeServer(
        ILogger<RecoveryReleaseCommandPipeServer> logger,
        IRecoveryCommandVerifier verifier,
        IRecoveryCommandDispatcher dispatcher)
    {
        _logger = logger;
        _verifier = verifier;
        _dispatcher = dispatcher;
        _studentSid = Environment.GetEnvironmentVariable("EXAMGUARD_STUDENT_SID")?.Trim() ?? "";
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("The release command broker is available only on Windows.");
        if (!IsValidSid(_studentSid))
        {
            _logger.LogError("Release command broker is disabled: EXAMGUARD_STUDENT_SID is missing or invalid.");
            return;
        }

        _logger.LogInformation("ExamGuard release command broker is listening for the configured student SID; remote clients are rejected.");
        while (!stoppingToken.IsCancellationRequested)
        {
            await using var pipe = CreateServerInstance(_studentSid);
            try
            {
                await pipe.WaitForConnectionAsync(stoppingToken);
                await HandleClientAsync(pipe, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (IOException ex)
            {
                _logger.LogWarning(ex, "Release command broker client disconnected or sent an invalid frame.");
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.LogWarning(ex, "Release command broker rejected an unauthorized client or command.");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Release command broker request failed closed.");
            }
        }
    }

    internal static PipeSecurity CreatePipeSecurity(string studentSid)
    {
        if (!IsValidSid(studentSid))
            throw new ArgumentException("A valid local/domain student account SID is required.", nameof(studentSid));

        var security = new PipeSecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            PipeAccessRights.FullControl,
            AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(studentSid),
            PipeAccessRights.ReadWrite,
            AccessControlType.Allow));
        return security;
    }

    internal static NamedPipeServerStream CreateServerInstance(string studentSid)
    {
        var security = CreatePipeSecurity(studentSid);

        var descriptorBytes = security.GetSecurityDescriptorBinaryForm();
        var descriptor = Marshal.AllocHGlobal(descriptorBytes.Length);
        try
        {
            Marshal.Copy(descriptorBytes, 0, descriptor, descriptorBytes.Length);
            var attributes = new NativeSecurityAttributes
            {
                Length = Marshal.SizeOf<NativeSecurityAttributes>(),
                SecurityDescriptor = descriptor,
                InheritHandle = false
            };
            var handle = CreateNamedPipeW(
                $@"\\.\pipe\{PipeName}",
                PipeAccessDuplex | FileFlagOverlapped,
                BuildPipeMode(),
                MaximumInstances,
                RecoveryPipeProtocol.MaximumFrameBytes,
                RecoveryPipeProtocol.MaximumFrameBytes,
                0,
                ref attributes);
            if (handle.IsInvalid)
            {
                var error = Marshal.GetLastWin32Error();
                handle.Dispose();
                throw new Win32Exception(error, "Unable to create the local-only release command broker pipe.");
            }
            return new NamedPipeServerStream(PipeDirection.InOut, isAsync: true, isConnected: false, handle);
        }
        finally
        {
            Marshal.FreeHGlobal(descriptor);
        }
    }

    private const uint PipeAccessDuplex = 0x00000003;
    private const uint FileFlagOverlapped = 0x40000000;
    private const uint PipeTypeByte = 0x00000000;
    private const uint PipeReadModeByte = 0x00000000;
    private const uint PipeWait = 0x00000000;

    internal static uint BuildPipeMode() =>
        PipeTypeByte | PipeReadModeByte | PipeWait | PipeRejectRemoteClientsFlag;

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeSecurityAttributes
    {
        public int Length;
        public IntPtr SecurityDescriptor;
        [MarshalAs(UnmanagedType.Bool)]
        public bool InheritHandle;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "CreateNamedPipeW")]
    private static extern SafePipeHandle CreateNamedPipeW(
        string name, uint openMode, uint pipeMode, int maximumInstances,
        int outputBufferSize, int inputBufferSize, int defaultTimeout,
        ref NativeSecurityAttributes securityAttributes);

    private async Task HandleClientAsync(NamedPipeServerStream pipe, CancellationToken stoppingToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        timeout.CancelAfter(ClientIoTimeout);
        try
        {
            // Windows named-pipe impersonation is available only after the server
            // has read client data. Read one bounded protocol frame first, then
            // authenticate the connected caller before parsing or dispatching it.
            var bytes = await RecoveryPipeProtocol.ReadFrameAsync(pipe, timeout.Token);
            if (!IsConfiguredStudentClient(pipe, _studentSid))
                throw new UnauthorizedAccessException("Release command broker caller SID is not the configured interactive account.");

            var json = new UTF8Encoding(false, true).GetString(bytes);
            // Reject non-student commands before signature verification reserves
            // their command ID/nonce. Otherwise a student could consume a signed
            // administrator EmergencyRelease envelope and prevent its later use.
            if (!IsStudentReleaseEnvelope(json))
                throw new UnauthorizedAccessException("The student release broker accepts only ReleaseExam.");

            var verified = await _verifier.VerifyAndReserveAsync(json, timeout.Token);
            if (!IsReleaseCommand(verified.Payload.Command))
                throw new UnauthorizedAccessException("The student release broker accepts only ReleaseExam.");

            // The dispatcher validates the signed transaction binding and records
            // durable intent. It does not close Edge or mutate Windows policy.
            var response = await _dispatcher.DispatchAsync(verified, timeout.Token);
            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe, RecoveryPipeProtocol.SerializeResponse(response), timeout.Token);
            _logger.LogInformation(
                "Signed release intent processed. Status={Status}; CommandId={CommandId}; SessionId={SessionId}; State={State}",
                response.Status, verified.Payload.CommandId, verified.Payload.SessionId, response.CurrentState);
        }
        catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
        {
            throw new IOException("Release command broker request timed out.");
        }
        catch (Exception ex) when (ex is InvalidDataException or JsonException or DecoderFallbackException or
                                   System.Security.Cryptography.CryptographicException or InvalidOperationException)
        {
            _logger.LogWarning(ex, "Release command envelope verification failed.");
            var rejected = new RecoveryPipeResponse("Rejected", null, null, "VerificationFailed");
            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe, RecoveryPipeProtocol.SerializeResponse(rejected), stoppingToken);
        }
    }

    internal static bool IsConfiguredStudentClient(NamedPipeServerStream pipe, string expectedSid)
    {
        var authorized = false;
        pipe.RunAsClient(() =>
        {
            using var identity = WindowsIdentity.GetCurrent();
            authorized = IsAuthorizedStudentSid(identity.User?.Value, expectedSid);
        });
        return authorized;
    }

    public static bool IsAuthorizedStudentSid(string? actualSid, string expectedSid) =>
        IsValidSid(expectedSid) &&
        string.Equals(actualSid, expectedSid, StringComparison.Ordinal);

    public static bool IsReleaseCommand(string? command) =>
        string.Equals(command, "ReleaseExam", StringComparison.Ordinal);

    internal static bool IsStudentReleaseEnvelope(string json)
    {
        if (string.IsNullOrWhiteSpace(json) ||
            Encoding.UTF8.GetByteCount(json) is 0 or > 16 * 1024)
            return false;

        try
        {
            using var document = JsonDocument.Parse(json, new JsonDocumentOptions
            {
                AllowTrailingCommas = false,
                CommentHandling = JsonCommentHandling.Disallow,
                MaxDepth = 8
            });
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return false;

            var rootNames = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in root.EnumerateObject())
                if (!rootNames.Add(property.Name))
                    return false;

            if (!root.TryGetProperty("payload", out var payload) ||
                payload.ValueKind != JsonValueKind.Object)
                return false;

            var commandNames = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in payload.EnumerateObject())
                if (!commandNames.Add(property.Name))
                    return false;

            return payload.TryGetProperty("command", out var command) &&
                   command.ValueKind == JsonValueKind.String &&
                   string.Equals(command.GetString(), "ReleaseExam", StringComparison.Ordinal);
        }
        catch (JsonException)
        {
            return false;
        }
    }

    internal static bool IsValidSid(string? sid) =>
        !string.IsNullOrWhiteSpace(sid) &&
        System.Text.RegularExpressions.Regex.IsMatch(
            sid,
            @"^S-1-5-21-(?:[0-9]+-){3}[0-9]+$",
            System.Text.RegularExpressions.RegexOptions.CultureInvariant |
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);
}
