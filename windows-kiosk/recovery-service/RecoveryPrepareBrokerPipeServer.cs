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
/// Narrow student-facing IPC boundary. It accepts only a signed PrepareSession
/// envelope from the explicitly configured interactive-user SID. The existing
/// administrative recovery pipe remains unchanged.
/// </summary>
public sealed class RecoveryPrepareBrokerPipeServer : BackgroundService
{
    public const string PipeName = "ExamGuard.PrepareSession.v1";
    // CreateNamedPipeW flag: reject clients connecting from remote machines.
    public const uint PipeRejectRemoteClientsFlag = 0x00000008;
    private const int MaximumInstances = 1;
    private static readonly TimeSpan ClientIoTimeout = TimeSpan.FromSeconds(10);
    private readonly ILogger<RecoveryPrepareBrokerPipeServer> _logger;
    private readonly IRecoveryCommandVerifier _verifier;
    private readonly IRecoveryCommandDispatcher _dispatcher;
    private readonly RecoveryPrepareAcknowledgementSigner _acknowledgementSigner;
    private readonly string _studentSid;

    public RecoveryPrepareBrokerPipeServer(
        ILogger<RecoveryPrepareBrokerPipeServer> logger,
        IRecoveryCommandVerifier verifier,
        IRecoveryCommandDispatcher dispatcher,
        RecoveryPrepareAcknowledgementSigner acknowledgementSigner)
    {
        _logger = logger;
        _verifier = verifier;
        _dispatcher = dispatcher;
        _acknowledgementSigner = acknowledgementSigner;
        _studentSid = Environment.GetEnvironmentVariable("EXAMGUARD_STUDENT_SID")?.Trim() ?? "";
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("The prepare broker pipe is available only on Windows.");
        if (!IsValidSid(_studentSid))
        {
            _logger.LogError("Prepare broker is disabled: EXAMGUARD_STUDENT_SID is missing or is not a local/domain account SID.");
            return;
        }

        _logger.LogInformation("ExamGuard prepare broker is listening for the configured interactive account SID only; remote pipe clients are rejected.");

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
                _logger.LogWarning(ex, "Prepare broker client disconnected or sent an invalid frame.");
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.LogWarning(ex, "Prepare broker rejected an unauthorized client.");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Prepare broker request failed closed.");
            }
        }
    }

    private static NamedPipeServerStream CreateServerInstance(string studentSid)
    {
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

        // NamedPipeServerStreamAcl does not expose PIPE_REJECT_REMOTE_CLIENTS.
        // Create the handle natively so the remote-client rejection flag is
        // applied at pipe creation, while retaining the restrictive DACL.
        var descriptor = Marshal.AllocHGlobal(security.GetSecurityDescriptorBinaryForm().Length);
        try
        {
            var descriptorBytes = security.GetSecurityDescriptorBinaryForm();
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
                PipeTypeByte | PipeReadModeByte | PipeWait | PipeRejectRemoteClientsFlag,
                MaximumInstances,
                RecoveryPipeProtocol.MaximumFrameBytes,
                RecoveryPipeProtocol.MaximumFrameBytes,
                0,
                ref attributes);

            if (handle.IsInvalid)
            {
                var error = Marshal.GetLastWin32Error();
                handle.Dispose();
                throw new Win32Exception(error, "Unable to create the local-only prepare broker pipe.");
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
        string name,
        uint openMode,
        uint pipeMode,
        int maximumInstances,
        int outputBufferSize,
        int inputBufferSize,
        int defaultTimeout,
        ref NativeSecurityAttributes securityAttributes);

    private async Task HandleClientAsync(NamedPipeServerStream pipe, CancellationToken stoppingToken)
    {
        if (!IsConfiguredStudentClient(pipe, _studentSid))
            throw new UnauthorizedAccessException("Prepare broker caller SID is not the configured interactive account.");

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        timeout.CancelAfter(ClientIoTimeout);
        try
        {
            var bytes = await RecoveryPipeProtocol.ReadFrameAsync(pipe, timeout.Token);
            var json = new UTF8Encoding(false, true).GetString(bytes);
            var verified = await _verifier.VerifyAndReserveAsync(json, timeout.Token);
            if (!string.Equals(verified.Payload.Command, "PrepareSession", StringComparison.Ordinal))
                throw new UnauthorizedAccessException("The prepare broker accepts only PrepareSession commands.");

            var response = await _dispatcher.DispatchAsync(verified, timeout.Token);
            if (string.Equals(response.Status, "BaselineCaptured", StringComparison.Ordinal))
            {
                // Only LocalSystem can read the acknowledgement private key. The
                // student-facing broker relays the signature but never creates it.
                response = _acknowledgementSigner.Sign(response);
            }
            else
            {
                _logger.LogWarning("Prepare request was verified but no baseline was captured. CommandId={CommandId}; Error={ErrorCode}",
                    verified.Payload.CommandId, response.ErrorCode);
            }

            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe, RecoveryPipeProtocol.SerializeResponse(response), timeout.Token);
        }
        catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
        {
            throw new IOException("Prepare broker request timed out.");
        }
        catch (Exception ex) when (ex is InvalidDataException or JsonException or DecoderFallbackException or
                                   System.Security.Cryptography.CryptographicException or InvalidOperationException)
        {
            _logger.LogWarning(ex, "Prepare broker envelope verification failed.");
            var rejected = new RecoveryPipeResponse("Rejected", null, null, "VerificationFailed");
            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe, RecoveryPipeProtocol.SerializeResponse(rejected), stoppingToken);
        }
    }

    private static bool IsConfiguredStudentClient(NamedPipeServerStream pipe, string expectedSid)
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

    private static bool IsValidSid(string sid)
    {
        try
        {
            return System.Text.RegularExpressions.Regex.IsMatch(
                sid,
                @"^S-1-5-21-(?:[0-9]+-){3}[0-9]+$",
                System.Text.RegularExpressions.RegexOptions.CultureInvariant | System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        }
        catch (ArgumentException)
        {
            return false;
        }
    }
}
