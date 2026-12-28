using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.Json;

namespace ExamGuard.RecoveryService;

/// <summary>
/// Local-only command intake. Authenticates the connecting Windows token,
/// verifies a complete signed envelope, and dispatches it to the recovery
/// command coordinator. Release commands record durable intent only; this
/// pipe never applies Windows policy, invokes restore adapters, or reboots.
/// </summary>
public sealed class RecoveryCommandPipeServer : BackgroundService
{
    public const string PipeName = "ExamGuard.Recovery.v1";
    private const int MaximumInstances = 1;
    private static readonly TimeSpan ClientIoTimeout = TimeSpan.FromSeconds(10);
    private readonly ILogger<RecoveryCommandPipeServer> _logger;
    private readonly IRecoveryCommandVerifier _verifier;
    private readonly IRecoveryCommandDispatcher _dispatcher;

    public RecoveryCommandPipeServer(
        ILogger<RecoveryCommandPipeServer> logger,
        IRecoveryCommandVerifier verifier,
        IRecoveryCommandDispatcher dispatcher)
    {
        _logger = logger;
        _verifier = verifier;
        _dispatcher = dispatcher;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!OperatingSystem.IsWindows())
            throw new PlatformNotSupportedException("The recovery command pipe is available only on Windows.");

        _logger.LogInformation("ExamGuard recovery command pipe is listening for SYSTEM and local Administrators.");

        while (!stoppingToken.IsCancellationRequested)
        {
            await using var pipe = CreateServerInstance();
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
                _logger.LogWarning(ex, "Recovery pipe client disconnected or sent an invalid frame.");
            }
            catch (UnauthorizedAccessException ex)
            {
                _logger.LogWarning(ex, "Recovery pipe rejected an unauthorized client.");
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Recovery pipe request failed closed.");
            }
        }
    }

    private static NamedPipeServerStream CreateServerInstance()
    {
        var security = new PipeSecurity();
        security.SetAccessRuleProtection(isProtected: true, preserveInheritance: false);
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            PipeAccessRights.FullControl,
            AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            PipeAccessRights.ReadWrite | PipeAccessRights.CreateNewInstance,
            AccessControlType.Allow));

        return NamedPipeServerStreamAcl.Create(
            PipeName,
            PipeDirection.InOut,
            MaximumInstances,
            PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous,
            RecoveryPipeProtocol.MaximumFrameBytes,
            RecoveryPipeProtocol.MaximumFrameBytes,
            security,
            HandleInheritability.None);
    }

    private async Task HandleClientAsync(NamedPipeServerStream pipe, CancellationToken stoppingToken)
    {
        if (!IsAuthorizedClient(pipe))
        {
            _logger.LogWarning("Recovery pipe connection rejected: client token is not SYSTEM or local Administrators.");
            throw new UnauthorizedAccessException("Client is not authorized.");
        }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        timeout.CancelAfter(ClientIoTimeout);
        try
        {
            var envelopeBytes = await RecoveryPipeProtocol.ReadFrameAsync(pipe, timeout.Token);
            var envelopeJson = new UTF8Encoding(false, true).GetString(envelopeBytes);
            var verified = await _verifier.VerifyAndReserveAsync(envelopeJson, timeout.Token);

            // GetStatus is read-only. Release commands may persist a signed,
            // transaction-bound intent and readiness assessment, but restoration
            // remains blocked by the independent Windows acceptance gate.
            var response = await _dispatcher.DispatchAsync(verified, timeout.Token);
            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe, RecoveryPipeProtocol.SerializeResponse(response), timeout.Token);

            _logger.LogInformation(
                "Recovery command dispatched. Status={Status}; CommandId={CommandId}; Command={Command}; State={State}",
                response.Status, verified.Payload.CommandId, verified.Payload.Command, response.CurrentState);
        }
        catch (OperationCanceledException) when (!stoppingToken.IsCancellationRequested)
        {
            _logger.LogWarning("Recovery pipe request exceeded its 10-second I/O deadline.");
            throw new IOException("Recovery pipe request timed out.");
        }
        catch (Exception ex) when (ex is InvalidDataException or JsonException or DecoderFallbackException or
                                   System.Security.Cryptography.CryptographicException or InvalidOperationException)
        {
            _logger.LogWarning(ex, "Recovery pipe envelope verification failed.");
            var response = new RecoveryPipeResponse("Rejected", null, null, "VerificationFailed");
            await RecoveryPipeProtocol.WriteFrameAsync(
                pipe, RecoveryPipeProtocol.SerializeResponse(response), stoppingToken);
        }
    }

    private static bool IsAuthorizedClient(NamedPipeServerStream pipe)
    {
        var authorized = false;
        pipe.RunAsClient(() =>
        {
            using var identity = WindowsIdentity.GetCurrent();
            var isAdministrator = new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
            authorized = RecoveryPipeProtocol.IsAuthorizedClient(identity.User?.Value, isAdministrator);
        });
        return authorized;
    }
}
