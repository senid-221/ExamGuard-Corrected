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
/// Local-only student pipe for registering one Edge PID. The PID is treated as
/// untrusted input; LocalSystem independently queries both the pipe client and
/// requested process before the protected store accepts a binding.
/// </summary>
public sealed class ManagedEdgeProcessBindingPipeServer : BackgroundService
{
    public const string PipeName = "ExamGuard.ManagedEdgeBinding.v1";
    public const uint PipeRejectRemoteClientsFlag = 0x00000008;
    private const int MaximumInstances = 1;
    private static readonly TimeSpan ClientIoTimeout = TimeSpan.FromSeconds(10);
    private readonly ILogger<ManagedEdgeProcessBindingPipeServer> _logger;
    private readonly ManagedEdgeProcessBindingAcceptanceService _acceptance;
    private readonly IManagedEdgeProcessController _processes;
    private readonly string _studentSid;

    public ManagedEdgeProcessBindingPipeServer(
        ILogger<ManagedEdgeProcessBindingPipeServer> logger,
        ManagedEdgeProcessBindingAcceptanceService acceptance,
        IManagedEdgeProcessController processes)
    {
        _logger = logger;
        _acceptance = acceptance;
        _processes = processes;
        _studentSid = Environment.GetEnvironmentVariable("EXAMGUARD_STUDENT_SID")?.Trim() ?? "";
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("Managed Edge binding pipe is available only on Windows.");
        if (!IsValidSid(_studentSid))
        {
            _logger.LogError("Managed Edge binding pipe is disabled: EXAMGUARD_STUDENT_SID is missing or invalid.");
            return;
        }

        _logger.LogInformation("Managed Edge binding pipe accepts local requests from the configured student SID only.");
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
                _logger.LogWarning(ex, "Managed Edge binding client disconnected or sent an invalid frame.");
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.LogWarning(ex, "Managed Edge binding pipe rejected an unauthorized client.");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Managed Edge binding request failed closed.");
            }
        }
    }

    private static NamedPipeServerStream CreateServerInstance(string studentSid)
    {
        var security = new PipeSecurity();
        security.SetAccessRuleProtection(true, false);
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            PipeAccessRights.FullControl, AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(studentSid),
            PipeAccessRights.ReadWrite, AccessControlType.Allow));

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
                throw new Win32Exception(error, "Unable to create the local-only managed Edge binding pipe.");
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
        if (!IsAuthorizedStudentClient(pipe, _studentSid))
            throw new UnauthorizedAccessException("Managed Edge binding caller SID is not the configured student account.");

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        timeout.CancelAfter(ClientIoTimeout);
        try
        {
            if (!GetNamedPipeClientProcessId(pipe.SafePipeHandle, out var clientPid) || clientPid == 0)
                throw new UnauthorizedAccessException("Unable to identify the named-pipe client process.");

            var clientProcess = await _processes.GetSnapshotAsync(checked((int)clientPid), timeout.Token)
                ?? throw new UnauthorizedAccessException("The named-pipe client process could not be verified.");
            if (!string.Equals(clientProcess.OwnerSid, _studentSid, StringComparison.Ordinal))
                throw new UnauthorizedAccessException("Named-pipe client process owner does not match the enrolled student.");

            var frame = await RecoveryPipeProtocol.ReadFrameAsync(pipe, timeout.Token);
            var processId = ParseRegistrationRequest(frame);
            var accepted = await _acceptance.AcceptAsync(
                processId, clientProcess, DateTimeOffset.UtcNow, timeout.Token);

            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe,
                JsonSerializer.SerializeToUtf8Bytes(new
                {
                    status = "Accepted",
                    durable = true,
                    alreadyAccepted = accepted.AlreadyAccepted,
                    processId = accepted.Record.Binding.ProcessId,
                    transactionId = accepted.Record.TransactionId,
                    sessionId = accepted.Record.SessionId
                }),
                timeout.Token);
        }
        catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
        {
            throw new IOException("Managed Edge binding request timed out.");
        }
        catch (Exception ex) when (ex is InvalidDataException or JsonException or DecoderFallbackException or
                                   ArgumentException or InvalidOperationException or UnauthorizedAccessException)
        {
            _logger.LogWarning(ex, "Managed Edge binding registration rejected by LocalSystem.");
            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe,
                JsonSerializer.SerializeToUtf8Bytes(new { status = "Rejected", errorCode = "ProcessBindingRejected" }),
                stoppingToken);
        }
    }

    public static int ParseRegistrationRequest(byte[] frame)
    {
        using var document = JsonDocument.Parse(frame, new JsonDocumentOptions
        {
            AllowTrailingCommas = false,
            CommentHandling = JsonCommentHandling.Disallow,
            MaxDepth = 2
        });
        var root = document.RootElement;
        if (root.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Managed Edge registration request must be an object.");
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in root.EnumerateObject())
        {
            if (property.Name != "processId" || !seen.Add(property.Name))
                throw new InvalidDataException("Managed Edge registration request contains an unknown or duplicate property.");
        }
        if (!seen.Contains("processId") ||
            !root.TryGetProperty("processId", out var pid) ||
            pid.ValueKind != JsonValueKind.Number ||
            !pid.TryGetInt32(out var processId) ||
            processId <= 0)
            throw new InvalidDataException("Managed Edge registration request processId is invalid.");
        return processId;
    }

    private static bool IsAuthorizedStudentClient(NamedPipeServerStream pipe, string expectedSid)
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
            sid, @"^S-1-5-21-(?:[0-9]+-){3}[0-9]+$",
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
        string name, uint openMode, uint pipeMode, int maximumInstances,
        int outputBufferSize, int inputBufferSize, int defaultTimeout,
        ref NativeSecurityAttributes securityAttributes);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetNamedPipeClientProcessId(
        SafePipeHandle pipe, out uint clientProcessId);
}
