using System.ComponentModel;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.Json;
using Microsoft.Win32.SafeHandles;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Student-SID-only, local-only pipe for asking LocalSystem to verify a server-signed
/// lease against the active attempt-bound recovery manifest. It returns verified
/// claims only; it does not persist acceptance or execute Windows actions.
/// </summary>
public sealed class RecoverySessionLeasePipeServer : BackgroundService
{
    public const string PipeName = "ExamGuard.SessionLease.v1";
    public const uint PipeRejectRemoteClientsFlag = 0x00000008;
    private const int MaximumInstances = 1;
    private const int MaximumLeaseCharacters = 12 * 1024;
    private static readonly TimeSpan ClientIoTimeout = TimeSpan.FromSeconds(10);
    private readonly ILogger<RecoverySessionLeasePipeServer> _logger;
    private readonly RecoverySessionLeaseAcceptanceService _acceptance;
    private readonly string _studentSid;

    public RecoverySessionLeasePipeServer(
        ILogger<RecoverySessionLeasePipeServer> logger,
        RecoverySessionLeaseAcceptanceService acceptance)
    {
        _logger = logger;
        _acceptance = acceptance;
        _studentSid = Environment.GetEnvironmentVariable("EXAMGUARD_STUDENT_SID")?.Trim() ?? "";
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("The session lease pipe is available only on Windows.");
        if (!IsValidSid(_studentSid))
        {
            _logger.LogError("Session lease pipe is disabled: EXAMGUARD_STUDENT_SID is missing or invalid.");
            return;
        }

        _logger.LogInformation("ExamGuard session lease verifier is listening for the configured student SID only; remote clients are rejected.");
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
                _logger.LogWarning(ex, "Session lease pipe client disconnected or sent an invalid frame.");
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.LogWarning(ex, "Session lease pipe rejected an unauthorized client.");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Session lease verification pipe failed closed.");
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
                throw new Win32Exception(error, "Unable to create the local-only session lease pipe.");
            }
            return new NamedPipeServerStream(PipeDirection.InOut, isAsync: true, isConnected: false, handle);
        }
        finally
        {
            Marshal.FreeHGlobal(descriptor);
        }
    }

    private async Task HandleClientAsync(NamedPipeServerStream pipe, CancellationToken stoppingToken)
    {
        if (!IsConfiguredStudentClient(pipe, _studentSid))
            throw new UnauthorizedAccessException("Session lease pipe caller SID is not the configured interactive account.");

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        timeout.CancelAfter(ClientIoTimeout);
        try
        {
            var frame = await RecoveryPipeProtocol.ReadFrameAsync(pipe, timeout.Token);
            var lease = ParseLeaseRequest(frame);
            var accepted = await _acceptance.AcceptActiveLeaseAsync(
                lease, DateTimeOffset.UtcNow, timeout.Token);
            var verified = accepted.Lease;
            var claims = new
            {
                v = verified.Version,
                keyId = verified.KeyId,
                deviceId = verified.DeviceId,
                sessionId = verified.SessionId,
                attemptId = verified.AttemptId,
                institutionId = verified.InstitutionId,
                examId = verified.ExamId,
                issuedAt = verified.IssuedAtUtc.ToUnixTimeMilliseconds(),
                deadline = verified.DeadlineUtc.ToUnixTimeMilliseconds()
            };
            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe,
                JsonSerializer.SerializeToUtf8Bytes(new
                {
                    status = "Verified",
                    durable = true,
                    alreadyAccepted = accepted.AlreadyAccepted,
                    acceptanceSha256 = accepted.Acceptance.LeaseSha256,
                    claims
                }),
                timeout.Token);
        }
        catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
        {
            throw new IOException("Session lease pipe request timed out.");
        }
        catch (Exception ex) when (ex is InvalidDataException or JsonException or DecoderFallbackException or
                                   CryptographicException or ArgumentException or InvalidOperationException)
        {
            _logger.LogWarning(ex, "Session lease rejected by LocalSystem verification.");
            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe,
                JsonSerializer.SerializeToUtf8Bytes(new { status = "Rejected", errorCode = "LeaseVerificationFailed" }),
                stoppingToken);
        }
    }

    private static string ParseLeaseRequest(byte[] frame)
    {
        using var document = JsonDocument.Parse(frame, new JsonDocumentOptions
        {
            AllowTrailingCommas = false,
            CommentHandling = JsonCommentHandling.Disallow,
            MaxDepth = 3
        });
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Lease request must be a JSON object.");
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in root.EnumerateObject())
        {
            if (property.Name != "lease" || !seen.Add(property.Name))
                throw new InvalidDataException("Lease request contains an unknown or duplicate property.");
        }
        if (!seen.Contains("lease") || !root.TryGetProperty("lease", out var leaseElement) ||
            leaseElement.ValueKind != JsonValueKind.String)
            throw new InvalidDataException("Lease request is missing its lease string.");
        var lease = leaseElement.GetString();
        if (string.IsNullOrWhiteSpace(lease) || lease.Length > MaximumLeaseCharacters)
            throw new InvalidDataException("Lease request size is invalid.");
        return lease;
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

    private static bool IsValidSid(string sid) =>
        System.Text.RegularExpressions.Regex.IsMatch(
            sid,
            @"^S-1-5-21-(?:[0-9]+-){3}[0-9]+$",
            System.Text.RegularExpressions.RegexOptions.CultureInvariant |
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);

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
}
