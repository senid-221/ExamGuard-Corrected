[CmdletBinding()]
param(
  [string]$StatePath = "$env:ProgramData\ExamGuard\Agent",
  [switch]$ReleaseOnly,
  [string]$ReleaseSessionId
)
$ErrorActionPreference = 'Stop'
$AgentVersion = '0.3.2'
$ConfigPath = Join-Path $StatePath 'agent-config.json'
$DevicePath = Join-Path $StatePath 'device.json'
$TokenPath = Join-Path $StatePath 'device-token.dpapi'
$EnrollmentPath = Join-Path $StatePath 'enrollment-token.dpapi'
$LogPath = Join-Path $StatePath 'agent.log'
$ProfilePath = Join-Path $StatePath 'EdgeProfile'
$ActiveSessionPath = Join-Path $StatePath 'active-session.json'
$PendingReleasePath = Join-Path $StatePath 'pending-release.json'
$LocalPort = 17831
$TaskScriptPath = $MyInvocation.MyCommand.Path
$script:ActiveSessionId = $null
$script:ActiveStopwatch = $null
$script:ActiveRemainingMs = 0
$script:LastHeartbeat = [DateTimeOffset]::MinValue
$script:DeviceToken = $null
$script:DeviceId = $null
$script:Config = $null
$script:Listener = $null
$script:EdgePath = $null
$script:AckKeyRegistered = $false

function Write-AgentLog([string]$Message) {
  Add-Content -LiteralPath $LogPath -Value "$(Get-Date -Format o) $Message" -Encoding UTF8
}
function Protect-Machine([string]$Value) {
  Add-Type -AssemblyName System.Security
  $bytes = [Text.Encoding]::UTF8.GetBytes($Value)
  $entropy = [Text.Encoding]::UTF8.GetBytes('ExamGuard-Windows-Agent-v1')
  $protected = [Security.Cryptography.ProtectedData]::Protect($bytes,$entropy,[Security.Cryptography.DataProtectionScope]::LocalMachine)
  return [Convert]::ToBase64String($protected)
}
function Unprotect-Machine([string]$Value) {
  Add-Type -AssemblyName System.Security
  $entropy = [Text.Encoding]::UTF8.GetBytes('ExamGuard-Windows-Agent-v1')
  $protected = [Convert]::FromBase64String($Value.Trim())
  $bytes = [Security.Cryptography.ProtectedData]::Unprotect($protected,$entropy,[Security.Cryptography.DataProtectionScope]::LocalMachine)
  return [Text.Encoding]::UTF8.GetString($bytes)
}
function Get-Fingerprint {
  $system = Get-CimInstance Win32_ComputerSystemProduct
  $computer = Get-CimInstance Win32_ComputerSystem
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    $identity = "$($system.UUID)|$($computer.Manufacturer)|$($computer.Model)"
    return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($identity)))).Replace('-','').ToLowerInvariant()
  } finally { $sha.Dispose() }
}
function Get-EdgePath {
  $x86 = [Environment]::GetFolderPath('ProgramFilesX86')
  $paths = @((Join-Path $x86 'Microsoft\Edge\Application\msedge.exe'),(Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'))
  foreach ($path in $paths) {
    if (Test-Path -LiteralPath $path) { return $path }
  }
  throw 'Microsoft Edge was not found. Install the current stable Microsoft Edge.'
}
function Invoke-AgentApi([string]$Path,[string]$Token,$Body) {
  $headers = @{}
  if ($Token) { $headers.Authorization = "Bearer $Token" }
  return Invoke-RestMethod -Method Post -Uri "$($script:Config.ApiBaseUrl)/api/kiosk$Path" -Headers $headers -ContentType 'application/json' -Body ($Body | ConvertTo-Json -Depth 8) -TimeoutSec 10
}
function Get-ManagedEdgeProcesses {
  Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($script:ProfilePath) }
}
function Get-ManagedKioskEdgeProcesses {
  Get-ManagedEdgeProcesses | Where-Object { $_.CommandLine.Contains('--kiosk') }
}
function Stop-ManagedEdge {
  foreach ($process in @(Get-ManagedEdgeProcesses)) {
    try { Stop-Process -Id ([int]$process.ProcessId) -Force -ErrorAction Stop } catch {}
  }
  for ($i=0; $i -lt 10 -and @(Get-ManagedEdgeProcesses).Count -gt 0; $i++) {
    Start-Sleep -Milliseconds 500
  }
}
function Clear-EdgeProfile {
  Stop-ManagedEdge
  if (Test-Path -LiteralPath $ProfilePath) {
    Remove-Item -LiteralPath $ProfilePath -Recurse -Force -ErrorAction SilentlyContinue
  }
}
function Start-ManagedEdge([string]$Url,[bool]$Kiosk) {
  $arguments = @('--user-data-dir="' + $ProfilePath + '"','--no-first-run','--disable-features=msEdgeSidebarV2')
  if ($Kiosk) {
    $arguments += @('--kiosk','"' + $Url + '"','--edge-kiosk-type=fullscreen')
  } else {
    $arguments += '"' + $Url + '"'
  }
  $started = Start-Process -FilePath $script:EdgePath -ArgumentList ($arguments -join ' ') -PassThru
  Start-Sleep -Seconds 2
  # Bind the exact process returned by Start-Process, not an arbitrary Edge child.
  $process = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$started.Id)" -ErrorAction SilentlyContinue
  $expectedProfileArgument = '--user-data-dir="' + $script:ProfilePath + '"'
  if (-not $process -or
      $process.Name -cne 'msedge.exe' -or
      -not [string]::Equals([string]$process.ExecutablePath, [string]$script:EdgePath, [StringComparison]::OrdinalIgnoreCase) -or
      -not ([string]$process.CommandLine).Contains($expectedProfileArgument)) {
    throw 'Could not verify the exact ExamGuard-managed Microsoft Edge browser process.'
  }
  return [int]$process.ProcessId
}
function Assert-ManagedEdgeBindingAcknowledgement($Response, [int]$ProcessId, [string]$ExpectedSessionId) {
  $transactionId = [Guid]::Empty
  $sessionId = [Guid]::Empty
  $expectedSession = [Guid]::Empty
  if ($ProcessId -le 0 -or
      [string]$Response.status -cne 'Accepted' -or
      $Response.durable -ne $true -or
      [int]$Response.processId -ne $ProcessId -or
      -not [Guid]::TryParse([string]$Response.transactionId, [ref]$transactionId) -or
      -not [Guid]::TryParse([string]$Response.sessionId, [ref]$sessionId) -or
      -not [Guid]::TryParse($ExpectedSessionId, [ref]$expectedSession) -or
      $sessionId -ne $expectedSession) {
    throw 'SYSTEM did not return a valid durable acknowledgement for this Edge process.'
  }
  return $true
}
function Register-ManagedEdgeProcessBinding([int]$ProcessId, [string]$ExpectedSessionId) {
  if ($ProcessId -le 0) { throw 'Managed Edge process ID must be positive.' }
  $pipe = [IO.Pipes.NamedPipeClientStream]::new(
    '.', 'ExamGuard.ManagedEdgeBinding.v1',
    [IO.Pipes.PipeDirection]::InOut,
    [IO.Pipes.PipeOptions]::None
  )
  try {
    $pipe.Connect(5000)
    $pipe.ReadTimeout = 10000
    $pipe.WriteTimeout = 10000
    $payload = [Text.Encoding]::UTF8.GetBytes((@{ processId=$ProcessId } | ConvertTo-Json -Compress))
    if ($payload.Length -le 0 -or $payload.Length -gt 16384) {
      throw 'Managed Edge registration request exceeds the pipe frame limit.'
    }
    $writer = [IO.BinaryWriter]::new($pipe, [Text.Encoding]::UTF8, $true)
    $reader = [IO.BinaryReader]::new($pipe, [Text.Encoding]::UTF8, $true)
    try {
      # RecoveryPipeProtocol uses a 4-byte little-endian length prefix.
      $writer.Write([int]$payload.Length)
      $writer.Write($payload)
      $writer.Flush()

      $header = $reader.ReadBytes(4)
      if ($header.Length -ne 4) { throw 'SYSTEM returned an incomplete binding response header.' }
      $responseLength = [BitConverter]::ToInt32($header, 0)
      if ($responseLength -le 0 -or $responseLength -gt 16384) {
        throw 'SYSTEM returned an invalid binding response length.'
      }
      $responseBytes = $reader.ReadBytes($responseLength)
      if ($responseBytes.Length -ne $responseLength) {
        throw 'SYSTEM returned an incomplete binding response.'
      }
      $response = [Text.Encoding]::UTF8.GetString($responseBytes) | ConvertFrom-Json -ErrorAction Stop
      Assert-ManagedEdgeBindingAcknowledgement $response $ProcessId $ExpectedSessionId | Out-Null
      Write-AgentLog "SYSTEM durably accepted managed Edge binding. EdgePID=$ProcessId"
      return $response
    } finally {
      $reader.Dispose()
      $writer.Dispose()
    }
  } finally {
    $pipe.Dispose()
  }
}
function Get-DeviceHmacKey([string]$DeviceToken) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try {
    return ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($DeviceToken)))).Replace('-','').ToLowerInvariant()
  } finally { $sha.Dispose() }
}
function Get-HmacBase64Url([string]$Key,[string]$Message) {
  $hmac = [Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($Key))
  try {
    return [Convert]::ToBase64String($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($Message))).TrimEnd('=').Replace('+','-').Replace('/','_')
  } finally { $hmac.Dispose() }
}
function Read-DerElement([byte[]]$Data,[int]$Offset) {
  $cursor = $Offset
  if ($cursor -lt 0 -or $cursor -ge $Data.Length) { throw "Public key DER is truncated at offset $cursor (length $($Data.Length))." }
  $tag = [int]$Data[$cursor]; $cursor++
  if ($cursor -ge $Data.Length) { throw 'Public key DER length is missing.' }
  $firstLength = [int]$Data[$cursor]; $cursor++
  if (($firstLength -band 0x80) -eq 0) { $length = $firstLength }
  else {
    $lengthBytes = $firstLength -band 0x7f
    if ($lengthBytes -lt 1 -or $lengthBytes -gt 4 -or ($cursor + $lengthBytes) -gt $Data.Length) { throw 'Public key DER length encoding is invalid.' }
    if ($Data[$cursor] -eq 0) { throw 'Public key DER length is not canonical.' }
    $length = 0
    for ($i=0; $i -lt $lengthBytes; $i++) { $length = ($length -shl 8) -bor [int]$Data[$cursor]; $cursor++ }
    if ($length -lt 128) { throw 'Public key DER length is not canonical.' }
  }
  if ($length -lt 0 -or $length -gt 16384 -or ($cursor + $length) -gt $Data.Length) { throw 'Public key DER element exceeds its bounds.' }
  return [pscustomobject]@{ Tag=$tag; Offset=$cursor; Length=$length; EndOffset=($cursor + $length) }
}
function Import-RsaPublicKeyPem([string]$Path) {
  $pem = [IO.File]::ReadAllText($Path)
  if ($pem -notmatch '^\s*-----BEGIN PUBLIC KEY-----' -or $pem -match 'PRIVATE KEY') { throw 'Trusted lease key must be a public SubjectPublicKeyInfo PEM.' }
  $body = [regex]::Replace($pem,'-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s','')
  $der = [Convert]::FromBase64String($body)
  $outer = Read-DerElement $der 0
  if ($outer.Tag -ne 0x30 -or $outer.EndOffset -ne $der.Length) { throw 'Public key DER outer sequence is invalid.' }
  $algorithm = Read-DerElement $der $outer.Offset
  if ($algorithm.Tag -ne 0x30 -or $algorithm.EndOffset -gt $outer.EndOffset) { throw 'Public key algorithm sequence is invalid.' }
  $oid = Read-DerElement $der $algorithm.Offset
  $expectedOid = [byte[]](0x2a,0x86,0x48,0x86,0xf7,0x0d,0x01,0x01,0x01)
  if ($oid.Tag -ne 0x06 -or $oid.Length -ne $expectedOid.Length) { throw 'Public key is not RSA.' }
  for ($i=0; $i -lt $expectedOid.Length; $i++) { if ($der[$oid.Offset + $i] -ne $expectedOid[$i]) { throw 'Public key is not RSA.' } }
  $algorithmOffset = $oid.EndOffset
  if ($algorithmOffset -lt $algorithm.EndOffset) {
    $nullElement = Read-DerElement $der $algorithmOffset
    if ($nullElement.Tag -ne 0x05 -or $nullElement.Length -ne 0) { throw 'RSA public key algorithm parameters are invalid.' }
    $algorithmOffset = $nullElement.EndOffset
  }
  if ($algorithmOffset -ne $algorithm.EndOffset) { throw 'RSA public key algorithm has unexpected data.' }
  $bitString = Read-DerElement $der $algorithm.EndOffset
  if ($bitString.Tag -ne 0x03 -or $bitString.Length -lt 2 -or $bitString.EndOffset -ne $outer.EndOffset -or $der[$bitString.Offset] -ne 0) { throw 'RSA public key bit string is invalid.' }
  $rsaSequence = Read-DerElement $der ($bitString.Offset + 1)
  if ($rsaSequence.Tag -ne 0x30 -or $rsaSequence.EndOffset -ne $bitString.EndOffset) { throw 'RSA key sequence is invalid.' }
  $modulusElement = Read-DerElement $der $rsaSequence.Offset
  $exponentElement = Read-DerElement $der $modulusElement.EndOffset
  if ($modulusElement.Tag -ne 0x02 -or $exponentElement.Tag -ne 0x02 -or $exponentElement.EndOffset -ne $rsaSequence.EndOffset) { throw 'RSA modulus or exponent is invalid.' }
  [byte[]]$modulus = $der[$modulusElement.Offset..($modulusElement.EndOffset - 1)]
  [byte[]]$exponent = $der[$exponentElement.Offset..($exponentElement.EndOffset - 1)]
  while ($modulus.Length -gt 1 -and $modulus[0] -eq 0) { $modulus = $modulus[1..($modulus.Length - 1)] }
  while ($exponent.Length -gt 1 -and $exponent[0] -eq 0) { $exponent = $exponent[1..($exponent.Length - 1)] }
  if ($modulus.Length -lt 256 -or $modulus.Length -gt 1024 -or $exponent.Length -lt 1 -or $exponent.Length -gt 8) { throw 'RSA public key size is outside the supported range.' }
  $parameters = New-Object Security.Cryptography.RSAParameters
  $parameters.Modulus = $modulus
  $parameters.Exponent = $exponent
  $rsa = [Security.Cryptography.RSACng]::new()
  try { $rsa.ImportParameters($parameters); return $rsa } catch { $rsa.Dispose(); throw }
}
function Test-SignedLease([string]$Lease) {
  if ([string]::IsNullOrWhiteSpace($Lease) -or $Lease.Length -gt 12288) { throw 'Lease size is invalid.' }
  $parts = $Lease.Split('.')
  if ($parts.Count -ne 3 -or $parts[0] -notmatch '^[A-Za-z0-9._-]{1,128}$') { throw 'Lease format or signing key ID is invalid.' }
  foreach ($segment in @($parts[1],$parts[2])) { if ($segment -notmatch '^[A-Za-z0-9_-]+$') { throw 'Lease contains non-canonical base64url data.' } }
  $payloadText = $parts[1].Replace('-','+').Replace('_','/')
  while ($payloadText.Length % 4) { $payloadText += '=' }
  $signatureText = $parts[2].Replace('-','+').Replace('_','/')
  while ($signatureText.Length % 4) { $signatureText += '=' }
  $payloadBytes = [Convert]::FromBase64String($payloadText)
  $signature = [Convert]::FromBase64String($signatureText)
  if ([Convert]::ToBase64String($payloadBytes).TrimEnd('=').Replace('+','-').Replace('/','_') -cne $parts[1] -or [Convert]::ToBase64String($signature).TrimEnd('=').Replace('+','-').Replace('/','_') -cne $parts[2]) { throw 'Lease base64url encoding is not canonical.' }
  $keyPath = Join-Path $env:ProgramData ('ExamGuard\Keys\' + $parts[0] + '.pem')
  if (-not (Test-Path -LiteralPath $keyPath -PathType Leaf)) { throw 'The trusted server lease verification public key is missing.' }
  $rsa = Import-RsaPublicKeyPem $keyPath
  try {
    if ($signature.Length -ne ($rsa.KeySize / 8)) { throw 'Lease signature size is invalid.' }
    $valid = $rsa.VerifyData([Text.Encoding]::ASCII.GetBytes($parts[1]),$signature,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pss)
    if (-not $valid) { throw 'Lease signature verification failed.' }
  } finally { $rsa.Dispose() }
  $claims = [Text.Encoding]::UTF8.GetString($payloadBytes) | ConvertFrom-Json -ErrorAction Stop
  $uuid = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  if ([int]$claims.v -ne 1 -or [string]$claims.deviceId -ne $script:DeviceId -or [string]$claims.sessionId -notmatch $uuid -or [string]$claims.attemptId -notmatch $uuid -or [string]$claims.institutionId -notmatch $uuid -or [string]$claims.examId -notmatch $uuid) { throw 'Lease identity or version is invalid for this enrolled device.' }
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ([int64]$claims.issuedAt -gt ($now + 30000)) { throw 'Lease issue time is too far in the future.' }
  if ([int64]$claims.deadline -le $now -or [int64]$claims.deadline -le [int64]$claims.issuedAt) { throw 'Lease has expired or its deadline is invalid.' }
  return $claims
}
function Schedule-LocalRelease([string]$SessionId,[int64]$RemainingMs) {
  try {
    $taskName = "ExamGuard-Kiosk-Release-$SessionId"
    $releaseAt = (Get-Date).AddMilliseconds([Math]::Max(1000,$RemainingMs))
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $TaskScriptPath + '" -StatePath "' + $StatePath + '" -ReleaseOnly -ReleaseSessionId ' + $SessionId
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
    $trigger = New-ScheduledTaskTrigger -Once -At $releaseAt
    $principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Force | Out-Null
    Write-AgentLog "Independent scheduled release watchdog registered for $SessionId at $releaseAt."
  } catch { Write-AgentLog "Could not register scheduled release watchdog: $($_.Exception.Message)" }
}
function Remove-LocalReleaseTask([string]$SessionId) {
  try { Unregister-ScheduledTask -TaskName "ExamGuard-Kiosk-Release-$SessionId" -Confirm:$false -ErrorAction SilentlyContinue } catch {}
}
function Send-ReleaseAck([string]$SessionId,[string]$Reason) {
  try {
    Invoke-AgentApi '/agent/released' $script:DeviceToken @{ sessionId=$SessionId; reason=$Reason } | Out-Null
    return $true
  } catch {
    Write-AgentLog "Release acknowledgement deferred: $($_.Exception.Message)"
    return $false
  }
}
function Save-PendingRelease([string]$SessionId,[string]$Reason) {
  @{ sessionId=$SessionId; reason=$Reason } | ConvertTo-Json | Set-Content -LiteralPath $PendingReleasePath -Encoding UTF8
}
function Retry-PendingRelease {
  if (-not (Test-Path -LiteralPath $PendingReleasePath)) { return }
  try {
    $pending = Get-Content -LiteralPath $PendingReleasePath -Raw | ConvertFrom-Json
    if (Send-ReleaseAck ([string]$pending.sessionId) ([string]$pending.reason)) {
      Remove-Item -LiteralPath $PendingReleasePath -Force
      Write-AgentLog "Deferred release acknowledgement delivered for $($pending.sessionId)."
    }
  } catch { Write-AgentLog "Pending release retry failed: $($_.Exception.Message)" }
}
function Release-ActiveSession([string]$Reason) {
  if (-not $script:ActiveSessionId) { return }
  $sessionId = $script:ActiveSessionId
  Write-AgentLog "Releasing kiosk session $sessionId ($Reason)."
  Clear-EdgeProfile
  if (-not (Send-ReleaseAck $sessionId $Reason)) { Save-PendingRelease $sessionId $Reason }
  Remove-LocalReleaseTask $sessionId
  $script:ActiveSessionId = $null
  $script:ActiveStopwatch = $null
  $script:ActiveRemainingMs = 0
  if (Test-Path -LiteralPath $ActiveSessionPath) { Remove-Item -LiteralPath $ActiveSessionPath -Force }
}
function Start-KioskSession($Reply) {
  $session = $Reply.session
  if (-not $session -or -not $session.lease) { throw 'Missing signed kiosk lease.' }
  $localClaims = Test-SignedLease $session.lease
  $claims = Invoke-SessionLeaseVerifier $session.lease
  foreach ($claimName in @('deviceId','sessionId','attemptId','institutionId','examId','issuedAt','deadline')) {
    if ([string]$localClaims.$claimName -cne [string]$claims.$claimName) {
      throw "LocalSystem lease verification did not match the signed claim '$claimName'."
    }
  }
  if ([string]$claims.sessionId -ne [string]$session.id) { throw 'Lease session does not match the command.' }
  if ($script:ActiveSessionId -eq [string]$session.id) {
    if (@(Get-ManagedKioskEdgeProcesses).Count -gt 0) { return }
  } elseif ($script:ActiveSessionId) {
    Release-ActiveSession 'replaced_by_new_session'
  }
  Stop-ManagedEdge
  $serverNow = [DateTimeOffset]::Parse([string]$Reply.serverTime).ToUnixTimeMilliseconds()
  $remaining = [Math]::Max(0,[int64]$claims.deadline - $serverNow)
  if ($remaining -le 0) { throw 'No remaining lease time.' }
  $url = "$($script:Config.WebOrigin.TrimEnd('/'))/student/exams/$($claims.examId)/take?egKioskSession=$($claims.sessionId)"
  # Persist the authorized session and register its local deadline watchdog
  # BEFORE launching Edge. If the agent is interrupted immediately after the
  # browser process starts, the scheduled task can still identify and close the
  # managed profile at the signed lease deadline.
  $leaseClock = [Diagnostics.Stopwatch]::StartNew()
  $script:ActiveSessionId = [string]$session.id
  $script:ActiveRemainingMs = $remaining
  $script:ActiveStopwatch = $leaseClock
  @{ sessionId=$script:ActiveSessionId; processId=$null; deadline=[int64]$claims.deadline } |
    ConvertTo-Json | Set-Content -LiteralPath $ActiveSessionPath -Encoding UTF8
  $watchdogRemaining = [Math]::Max(0, $remaining - $leaseClock.ElapsedMilliseconds)
  Schedule-LocalRelease $script:ActiveSessionId $watchdogRemaining

  try {
    $edgePid = Start-ManagedEdge $url $true
    # The exam is not considered started until LocalSystem has independently
    # verified the PID and durably stored its process identity binding.
    Register-ManagedEdgeProcessBinding $edgePid $script:ActiveSessionId | Out-Null
  } catch {
    Release-ActiveSession 'managed_edge_binding_or_launch_failed'
    throw
  }

  $elapsedDuringLaunch = $leaseClock.ElapsedMilliseconds
  if ($elapsedDuringLaunch -ge $remaining) {
    Release-ActiveSession 'lease_expired_during_edge_launch'
    throw 'The signed kiosk lease expired while Edge was launching.'
  }
  @{ sessionId=$script:ActiveSessionId; processId=$edgePid; deadline=[int64]$claims.deadline } |
    ConvertTo-Json | Set-Content -LiteralPath $ActiveSessionPath -Encoding UTF8
  Invoke-AgentApi '/agent/started' $script:DeviceToken @{ sessionId=$script:ActiveSessionId; processId=$edgePid } | Out-Null
  Write-AgentLog "Kiosk session started. SessionId=$($script:ActiveSessionId), EdgePID=$edgePid, leaseMs=$remaining"
}
function Initialize-Enrollment {
  if (Test-Path -LiteralPath $TokenPath) {
    $script:DeviceToken = Unprotect-Machine (Get-Content -LiteralPath $TokenPath -Raw)
    $device = Get-Content -LiteralPath $DevicePath -Raw | ConvertFrom-Json
    $script:DeviceId = [string]$device.deviceId
    return
  }
  if (-not (Test-Path -LiteralPath $EnrollmentPath)) { throw 'No device credential or enrollment token. Ask Platform Admin for a one-time enrollment token.' }
  $enrollmentToken = Unprotect-Machine (Get-Content -LiteralPath $EnrollmentPath -Raw)
  $os = Get-CimInstance Win32_OperatingSystem
  $edition = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').EditionID
  $result = Invoke-AgentApi '/agent/enroll' $null @{
    token=$enrollmentToken; fingerprint=(Get-Fingerprint); deviceName=$env:COMPUTERNAME
    windowsEdition="$edition ($($os.Caption))"; windowsBuild="$($os.Version).$($os.BuildNumber)"; agentVersion=$AgentVersion
  }
  $script:DeviceToken = [string]$result.deviceToken
  $script:DeviceId = [string]$result.deviceId
  Protect-Machine $script:DeviceToken | Set-Content -LiteralPath $TokenPath -Encoding ASCII
  @{ deviceId=$script:DeviceId; enrolledAt=(Get-Date).ToUniversalTime().ToString('o'); agentVersion=$AgentVersion } |
    ConvertTo-Json | Set-Content -LiteralPath $DevicePath -Encoding UTF8
  Remove-Item -LiteralPath $EnrollmentPath -Force
  Write-AgentLog "Device enrolled. DeviceId=$($script:DeviceId)"
}
function Register-DeviceAcknowledgementKey {
  $publicKeyPath = Join-Path $env:ProgramData 'ExamGuard\DeviceIdentity\ack-public.pem'
  if (-not (Test-Path -LiteralPath $publicKeyPath -PathType Leaf)) {
    throw 'Protected Recovery Service device public key is missing. Install the Recovery Service before activating protected exams.'
  }
  $publicKeyPem = Get-Content -LiteralPath $publicKeyPath -Raw
  if ($publicKeyPem -notmatch '-----BEGIN PUBLIC KEY-----' -or $publicKeyPem -match 'PRIVATE KEY') {
    throw 'The device acknowledgement key file must contain public PEM material only.'
  }
  $registration = Invoke-AgentApi '/agent/acknowledgement-key' $script:DeviceToken @{ publicKeyPem=$publicKeyPem }
  if (-not $registration.registered -or -not $registration.fingerprint) {
    throw 'The API did not confirm this device acknowledgement key registration.'
  }
  $script:AckKeyRegistered = $true
  Write-AgentLog "Device acknowledgement public key registered. Fingerprint=$($registration.fingerprint)"
}
function Invoke-PrepareBroker([string]$EnvelopeJson) {
  $envelopeBytes = [Text.Encoding]::UTF8.GetBytes($EnvelopeJson)
  if ($envelopeBytes.Length -lt 2 -or $envelopeBytes.Length -gt 16384) {
    throw 'Prepare envelope size is outside the allowed limit.'
  }
  # Parse for shape only; forward the original signed bytes unchanged so the
  # service verifies the exact canonical payload and rejects duplicate fields.
  $envelope = $EnvelopeJson | ConvertFrom-Json
  if (-not $envelope.payload -or -not $envelope.signature -or -not $envelope.keyId) {
    throw 'Prepare envelope is incomplete.'
  }

  $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', 'ExamGuard.PrepareSession.v1', [IO.Pipes.PipeDirection]::InOut)
  try {
    $pipe.Connect(5000)
    $header = [BitConverter]::GetBytes([int]$envelopeBytes.Length)
    $pipe.Write($header,0,$header.Length)
    $pipe.Write($envelopeBytes,0,$envelopeBytes.Length)
    $pipe.Flush()

    $responseHeader = New-Object byte[] 4
    $headerRead = 0
    while ($headerRead -lt 4) {
      $count = $pipe.Read($responseHeader,$headerRead,4-$headerRead)
      if ($count -le 0) { throw 'Prepare broker closed before returning a response header.' }
      $headerRead += $count
    }
    $responseLength = [BitConverter]::ToInt32($responseHeader,0)
    if ($responseLength -lt 2 -or $responseLength -gt 16384) {
      throw 'Prepare broker response size is invalid.'
    }
    $responseBytes = New-Object byte[] $responseLength
    $responseRead = 0
    while ($responseRead -lt $responseLength) {
      $count = $pipe.Read($responseBytes,$responseRead,$responseLength-$responseRead)
      if ($count -le 0) { throw 'Prepare broker returned an incomplete response.' }
      $responseRead += $count
    }
    return [Text.Encoding]::UTF8.GetString($responseBytes)
  } finally {
    $pipe.Dispose()
  }
}
function Invoke-SessionLeaseVerifier([string]$Lease) {
  $requestJson = @{ lease=$Lease } | ConvertTo-Json -Compress
  $requestBytes = [Text.Encoding]::UTF8.GetBytes($requestJson)
  if ($requestBytes.Length -lt 2 -or $requestBytes.Length -gt 16384) { throw 'Session lease request size is invalid.' }
  $pipe = [IO.Pipes.NamedPipeClientStream]::new('.', 'ExamGuard.SessionLease.v1', [IO.Pipes.PipeDirection]::InOut)
  try {
    $pipe.Connect(5000)
    $header = [BitConverter]::GetBytes([int]$requestBytes.Length)
    $pipe.Write($header,0,$header.Length)
    $pipe.Write($requestBytes,0,$requestBytes.Length)
    $pipe.Flush()
    $responseHeader = New-Object byte[] 4
    $headerRead = 0
    while ($headerRead -lt 4) {
      $count = $pipe.Read($responseHeader,$headerRead,4-$headerRead)
      if ($count -le 0) { throw 'Session lease service closed before returning a response header.' }
      $headerRead += $count
    }
    $responseLength = [BitConverter]::ToInt32($responseHeader,0)
    if ($responseLength -lt 2 -or $responseLength -gt 16384) { throw 'Session lease service response size is invalid.' }
    $responseBytes = New-Object byte[] $responseLength
    $responseRead = 0
    while ($responseRead -lt $responseLength) {
      $count = $pipe.Read($responseBytes,$responseRead,$responseLength-$responseRead)
      if ($count -le 0) { throw 'Session lease service returned an incomplete response.' }
      $responseRead += $count
    }
    $reply = [Text.Encoding]::UTF8.GetString($responseBytes) | ConvertFrom-Json -ErrorAction Stop
    if ([string]$reply.status -cne 'Verified' -or $reply.durable -ne $true -or -not $reply.claims) { throw 'LocalSystem did not durably accept the signed session lease.' }
    return $reply.claims
  } finally { $pipe.Dispose() }
}
function Write-LocalJsonResponse($Response,[int]$StatusCode,[string]$Json) {
  $bytes = [Text.Encoding]::UTF8.GetBytes($Json)
  $Response.StatusCode = $StatusCode
  $Response.ContentType = 'application/json; charset=utf-8'
  $Response.ContentLength64 = $bytes.Length
  $Response.OutputStream.Write($bytes,0,$bytes.Length)
  $Response.Close()
}
function Handle-LocalRequest($Context) {
  $request = $Context.Request
  $response = $Context.Response
  $origin = [string]$request.Headers['Origin']
  if ($origin -eq $script:Config.WebOrigin) {
    $response.Headers.Add('Access-Control-Allow-Origin',$origin)
    $response.Headers.Add('Vary','Origin')
    $response.Headers.Add('Access-Control-Allow-Methods','GET, POST, OPTIONS')
    $response.Headers.Add('Access-Control-Allow-Headers','Content-Type')
    if ($request.Headers['Access-Control-Request-Private-Network'] -eq 'true') {
      $response.Headers.Add('Access-Control-Allow-Private-Network','true')
    }
  }
  if ($request.HttpMethod -eq 'OPTIONS') {
    if ($origin -ne $script:Config.WebOrigin) { $response.StatusCode=403 } else { $response.StatusCode=204 }
    $response.Close()
    return
  }
  if ($origin -ne $script:Config.WebOrigin) {
    Write-LocalJsonResponse $response 403 '{"error":"ORIGIN_NOT_ALLOWED"}'
    return
  }
  if ($request.HttpMethod -eq 'POST' -and $request.Url.AbsolutePath -eq '/prepare-session') {
    try {
      if ($request.ContentLength64 -lt 2 -or $request.ContentLength64 -gt 16384) {
        Write-LocalJsonResponse $response 413 '{"error":"PREPARE_ENVELOPE_SIZE_INVALID"}'
        return
      }
      $reader = [IO.StreamReader]::new($request.InputStream,[Text.Encoding]::UTF8,$false,4096,$true)
      try { $envelopeJson = $reader.ReadToEnd() } finally { $reader.Dispose() }
      $brokerResponse = Invoke-PrepareBroker $envelopeJson
      $parsedResponse = $brokerResponse | ConvertFrom-Json
      $status = if ($parsedResponse.status -eq 'BaselineCaptured') { 200 } else { 409 }
      Write-LocalJsonResponse $response $status $brokerResponse
    } catch {
      Write-AgentLog "Prepare broker relay failed: $($_.Exception.Message)"
      Write-LocalJsonResponse $response 503 '{"error":"PROTECTED_PREPARATION_UNAVAILABLE"}'
    }
    return
  }
  if ($request.HttpMethod -ne 'GET' -or $request.Url.AbsolutePath -ne '/status') {
    Write-LocalJsonResponse $response 404 '{"error":"NOT_FOUND"}'
    return
  }
  $challenge = [string]$request.QueryString['challenge']
  $signature = $null
  if ($challenge -match '^[a-f0-9]{64}$') {
    $key = Get-DeviceHmacKey $script:DeviceToken
    $signature = Get-HmacBase64Url $key $challenge
  }
  $body = @{
    deviceId=$script:DeviceId
    agentVersion=$AgentVersion
    activeSessionId=$script:ActiveSessionId
    challengeSignature=$signature
    state=$(if($script:ActiveSessionId){'kiosk_active'}else{'idle'})
  } | ConvertTo-Json -Compress
  Write-LocalJsonResponse $response 200 $body
}
New-Item -ItemType Directory -Path $StatePath -Force | Out-Null
try {
  $script:Config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
  Initialize-Enrollment
  try { Register-DeviceAcknowledgementKey } catch { Write-AgentLog "Protected acknowledgement key registration unavailable: $($_.Exception.Message)" }
  if ($ReleaseOnly) {
    if (Test-Path -LiteralPath $ActiveSessionPath) {
      $saved = Get-Content -LiteralPath $ActiveSessionPath -Raw | ConvertFrom-Json
      if ([string]$saved.sessionId -eq $ReleaseSessionId) {
        Clear-EdgeProfile
        if (-not (Send-ReleaseAck $ReleaseSessionId 'scheduled_local_lease_watchdog')) {
          Save-PendingRelease $ReleaseSessionId 'scheduled_local_lease_watchdog'
        }
        Remove-Item -LiteralPath $ActiveSessionPath -Force
        Write-AgentLog "Scheduled watchdog released kiosk session $ReleaseSessionId."
      }
    }
    Remove-LocalReleaseTask $ReleaseSessionId
    exit 0
  }
  $script:EdgePath = Get-EdgePath
  if (Test-Path -LiteralPath $ActiveSessionPath) {
    Clear-EdgeProfile
    Remove-Item -LiteralPath $ActiveSessionPath -Force
    Write-AgentLog 'Interrupted session closed locally during recovery.'
  }
  New-Item -ItemType Directory -Path $ProfilePath -Force | Out-Null
  $script:Listener = [Net.HttpListener]::new()
  $script:Listener.Prefixes.Add("http://127.0.0.1:$LocalPort/")
  $script:Listener.Start()
  $asyncContext = $script:Listener.BeginGetContext($null,$null)
  Write-AgentLog "Agent ready. DeviceId=$($script:DeviceId); local status port=$LocalPort"
  while ($true) {
    if ($script:ActiveSessionId -and $script:ActiveStopwatch -and $script:ActiveStopwatch.ElapsedMilliseconds -ge $script:ActiveRemainingMs) {
      Release-ActiveSession 'local_monotonic_lease_expired'
    }
    if ($asyncContext.IsCompleted) {
      try {
        $context = $script:Listener.EndGetContext($asyncContext)
        Handle-LocalRequest $context
      } catch { Write-AgentLog "Local status error: $($_.Exception.Message)" }
      $asyncContext = $script:Listener.BeginGetContext($null,$null)
    }
    if (([DateTimeOffset]::UtcNow - $script:LastHeartbeat).TotalSeconds -ge 15) {
      try {
        Retry-PendingRelease
        if (-not $script:AckKeyRegistered -and (Test-Path -LiteralPath (Join-Path $env:ProgramData 'ExamGuard\DeviceIdentity\ack-public.pem'))) {
          try { Register-DeviceAcknowledgementKey } catch { Write-AgentLog "Acknowledgement key registration retry failed: $($_.Exception.Message)" }
        }
        $agentState = if ($script:ActiveSessionId) { 'active' } else { 'idle' }
        $reply = Invoke-AgentApi '/agent/heartbeat' $script:DeviceToken @{ agentState=$agentState; sessionId=$script:ActiveSessionId }
        $script:LastHeartbeat = [DateTimeOffset]::UtcNow
        if ($reply.command -eq 'start') {
          Start-KioskSession $reply
        } elseif ($reply.command -eq 'release' -and $reply.session) {
          if ($script:ActiveSessionId) {
            Release-ActiveSession ([string]$reply.session.reason)
          } elseif (-not (Send-ReleaseAck ([string]$reply.session.id) ([string]$reply.session.reason))) {
            Save-PendingRelease ([string]$reply.session.id) ([string]$reply.session.reason)
          }
        }
      } catch {
        Write-AgentLog "Heartbeat/command error: $($_.Exception.Message)"
        $script:LastHeartbeat = [DateTimeOffset]::UtcNow
      }
    }
    Start-Sleep -Milliseconds 250
  }
} catch {
  Write-AgentLog "Agent stopped: $($_.Exception.Message)"
  throw
} finally {
  if ($script:Listener -and $script:Listener.IsListening) {
    $script:Listener.Stop()
    $script:Listener.Close()
  }
}
