# Protected Recovery Service installation (pilot preparation only)

This installer deploys the existing .NET Recovery Service as a LocalSystem Windows service and provisions the device's trusted **public** signing key. It does not enable Assigned Access, Keyboard Filter, Edge kiosk mode, or Windows lockdown.

## Prerequisites

- A disposable Windows 10/11 test PC or VM. Do not start on production school PCs.
- An elevated PowerShell session.
- The dedicated, enabled `ExamGuardStudent` local account. It must remain a standard user; retain a separate administrator recovery account.
- The .NET 8 runtime (the current project publish is framework-dependent).
- A published `win-x64` Recovery Service folder.
- The enrolled device UUID, available in `%ProgramData%\ExamGuard\Agent\device.json` after the existing agent enrollment has completed.
- A PEM **public** key whose `KeyId` exactly matches the API signing key ID. The API private key must remain server-side and must never be copied to Windows.

## Publish

From the repository root on a Windows machine with the .NET 8 SDK:

```powershell
dotnet publish .\windows-kiosk\recovery-service\ExamGuard.RecoveryService.csproj --configuration Release --runtime win-x64 --self-contained false --output C:\ExamGuard\RecoveryPublish
```

## Install

Run from an elevated PowerShell session. Replace the device UUID, key ID, and public-key path with the values provisioned for this device:

```powershell
.\windows-kiosk\Install-ExamGuard-RecoveryService.ps1 `
  -PublishDirectory 'C:\ExamGuard\RecoveryPublish' `
  -DeviceId '00000000-0000-0000-0000-000000000000' `
  -StudentUserName 'ExamGuardStudent' `
  -KeyId 'examguard-recovery-2026' `
  -PublicKeyPath 'C:\ExamGuard\Keys\examguard-recovery-2026.pem'
```

The installer:
- verifies the local student account is enabled and is not in the local Administrators group;
- creates a per-device RSA acknowledgement key pair under `%ProgramData%\ExamGuard\DeviceIdentity`; the private key is ACL-restricted to SYSTEM/Administrators and the public key is readable by the configured student account;
- verifies that the public PEM key is RSA and at least 2048 bits, and rejects private-key PEM material;
- copies the published service files under Program Files with SYSTEM/Administrators-only ACLs;
- protects private key and transaction directories for SYSTEM/Administrators; trusted API public keys under `%ProgramData%\ExamGuard\Keys` are readable by the dedicated student account so the Agent can verify RSA-PSS session leases;
- configures the service to run as LocalSystem and writes `EXAMGUARD_DEVICE_ID`, `EXAMGUARD_STUDENT_SID`, and `EXAMGUARD_DEVICE_ACK_PRIVATE_KEY_PATH` as service-specific environment variables;
- configures service restart recovery and starts the service;
- exposes a local-only `ExamGuard.SessionLease.v1` pipe to the configured student SID. The pipe verifies server RSA-PSS leases against the active schema-v2 baseline and returns claims only; it does not persist a lease, change Windows policy, close Edge, or execute restoration.

Re-running with the same key ID is allowed only when the public key is identical. Key rotation must use a new key ID; do not overwrite trusted key material in place.

## API signing-key configuration

The matching API private key must be configured server-side as `RECOVERY_COMMAND_SIGNING_PRIVATE_KEY_B64` (base64-encoded PKCS#8 PEM) and `RECOVERY_COMMAND_SIGNING_KEY_ID`. Keep the private key in the hosting provider's secret manager only. Provision only the matching public PEM to this installer using `-PublicKeyPath`; never copy the private key to Windows or commit private material.

Example key generation on a trusted administrator workstation:

```sh
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out examguard-recovery-private.pem
openssl pkey -in examguard-recovery-private.pem -pubout -out examguard-recovery-public.pem
base64 -w 0 examguard-recovery-private.pem
```

Store the base64 output as the server secret, and give only `examguard-recovery-public.pem` to the Windows service installer. Use the same KeyId in the API configuration and installer. Do not paste the private key into chat or source control.

## Current integration boundary

The API/Agent code now implements a two-step flow: the student route issues a short-lived signed `PrepareSession` envelope only after validating the active attempt, teacher identity approval, recent device heartbeat, and device HMAC proof; the browser relays it through the loopback agent; the LocalSystem broker captures and signs the baseline acknowledgement; and the API verifies the device signature before creating an active `kiosk_sessions` row. The Agent registers the public acknowledgement key from `%ProgramData%\\ExamGuard\\DeviceIdentity\\ack-public.pem` on startup and retries registration while the key file is present.

This code still requires migration 042, the API signing secret and matching public key to be provisioned, and Windows 10/11 acceptance tests. Baseline capture remains read-only: it does not apply Assigned Access or Keyboard Filter policies and does not constitute full OS lockdown. Keep production approval false until the full acceptance gates pass.
