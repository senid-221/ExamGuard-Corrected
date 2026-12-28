[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateScript({ Test-Path -LiteralPath $_ -PathType Container })]
  [string]$PublishDirectory
)

$ErrorActionPreference = 'Stop'
$serviceName = 'ExamGuardProtectedRecovery'
$studentName = 'EGPilotStudent01'
$programFilesRoot = Join-Path $env:ProgramFiles 'ExamGuard'
$programDataRoot = Join-Path $env:ProgramData 'ExamGuard'
$tempKey = Join-Path $env:RUNNER_TEMP 'examguard-recovery-smoke-public.pem'
$installer = Join-Path $PWD 'windows-kiosk/Install-ExamGuard-RecoveryService.ps1'
$deviceId = [guid]::NewGuid().ToString()
$keyId = 'ci-windows-smoke'

function Assert([bool]$Condition, [string]$Message) {
  if (-not $Condition) { throw $Message }
}

function Wait-ForPipe([string]$Name, [int]$TimeoutSeconds = 15) {
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  $lastError = 'No connection attempt was made.'
  do {
    $client = [System.IO.Pipes.NamedPipeClientStream]::new('.', $Name, [System.IO.Pipes.PipeDirection]::InOut)
    try {
      $client.Connect(500)
      return
    } catch {
      $lastError = $_.Exception.GetType().FullName + ': ' + $_.Exception.Message
      Start-Sleep -Milliseconds 250
    } finally {
      $client.Dispose()
    }
  } while ([DateTime]::UtcNow -lt $deadline)
  $visiblePipes = @()
  try { $visiblePipes = @(Get-ChildItem -Path '\\.\pipe\' -ErrorAction Stop | ForEach-Object { $_.Name } | Where-Object { $_ -like '*ExamGuard*' }) } catch { $visiblePipes = @('Pipe enumeration failed: ' + $_.Exception.Message) }
  $serviceEvents = @()
  try {
    $serviceEvents = @(Get-WinEvent -FilterHashtable @{ LogName = 'Application'; StartTime = (Get-Date).AddMinutes(-5) } -ErrorAction Stop |
      Where-Object { $_.Message -match 'ExamGuard|Recovery|pipe' } |
      Select-Object -First 8 |
      ForEach-Object { $_.ProviderName + ': ' + $_.Message })
  } catch { $serviceEvents = @('Application event lookup failed: ' + $_.Exception.Message) }
  $serviceProcess = Get-CimInstance Win32_Service -Filter "Name='$serviceName'" -ErrorAction SilentlyContinue
  throw "Named pipe '$Name' did not accept a local client before timeout. Last error: $lastError. Visible ExamGuard pipes: $($visiblePipes -join ', '). Service: $($serviceProcess.State), PID=$($serviceProcess.ProcessId). Recent events: $($serviceEvents -join ' || ') ."
}

$createdStudent = $false
$createdProgramFilesRoot = $false
$createdProgramDataRoot = $false
$createdService = $false
$rsa = $null

try {
  Assert (-not (Get-Service -Name $serviceName -ErrorAction SilentlyContinue)) "Refusing to overwrite an existing $serviceName service on this runner."
  Assert (-not (Test-Path -LiteralPath $programFilesRoot)) "Refusing to overwrite existing $programFilesRoot."
  Assert (-not (Test-Path -LiteralPath $programDataRoot)) "Refusing to overwrite existing $programDataRoot."

  $securePassword = ConvertTo-SecureString ([guid]::NewGuid().ToString('N') + 'aA1!') -AsPlainText -Force
  New-LocalUser -Name $studentName -Password $securePassword -PasswordNeverExpires -UserMayNotChangePassword | Out-Null
  $createdStudent = $true

  $rsa = [System.Security.Cryptography.RSA]::Create(3072)
  [IO.File]::WriteAllText($tempKey, $rsa.ExportSubjectPublicKeyInfoPem(), [Text.UTF8Encoding]::new($false))

  $createdProgramFilesRoot = $true
  $createdProgramDataRoot = $true
  $installArgs = @{
    PublishDirectory = (Resolve-Path -LiteralPath $PublishDirectory).Path
    DeviceId = $deviceId
    StudentUserName = $studentName
    KeyId = $keyId
    PublicKeyPath = $tempKey
  }
  & $installer @installArgs
  if ($LASTEXITCODE -ne 0) { throw "Recovery Service installation script failed with exit code $LASTEXITCODE." }

  $service = Get-CimInstance Win32_Service -Filter "Name='$serviceName'"
  Assert ($null -ne $service) 'Windows did not register the Recovery Service.'
  Assert ($service.State -eq 'Running') "Recovery Service is not running (state: $($service.State))."
  Assert ($service.StartName -eq 'LocalSystem') "Recovery Service is not running as LocalSystem (identity: $($service.StartName))."

  $privateKey = Join-Path $programDataRoot 'DeviceIdentity/ack-private.pem'
  $publicKey = Join-Path $programDataRoot 'DeviceIdentity/ack-public.pem'
  $trustedApiKey = Join-Path $programDataRoot ("Keys/$keyId.pem")
  Assert (Test-Path -LiteralPath $privateKey -PathType Leaf) 'Device acknowledgement private key was not created.'
  Assert (Test-Path -LiteralPath $publicKey -PathType Leaf) 'Device acknowledgement public key was not created.'
  Assert (Test-Path -LiteralPath $trustedApiKey -PathType Leaf) 'Trusted API public key was not provisioned.'

  $studentSid = (Get-LocalUser -Name $studentName).SID.Value
  $privateAcl = Get-Acl -LiteralPath $privateKey
  $privateRules = $privateAcl.GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier])
  $privateAllowed = @($privateRules | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object { $_.IdentityReference.Value })
  Assert ($privateAllowed -contains 'S-1-5-18') 'SYSTEM is missing private-key access.'
  Assert ($privateAllowed -contains 'S-1-5-32-544') 'Administrators are missing private-key access.'
  Assert (-not ($privateAllowed -contains $studentSid)) 'The student account can access the acknowledgement private key.'

  $publicAcl = Get-Acl -LiteralPath $publicKey
  $publicRules = $publicAcl.GetAccessRules($true, $false, [Security.Principal.SecurityIdentifier])
  $publicAllowed = @($publicRules | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object { $_.IdentityReference.Value })
  Assert ($publicAllowed -contains $studentSid) 'The student account cannot read its acknowledgement public key.'

  Wait-ForPipe 'ExamGuard.Recovery.v1'

  $clientCode = @'
$pipe = [System.IO.Pipes.NamedPipeClientStream]::new('.', 'ExamGuard.PrepareSession.v1', [System.IO.Pipes.PipeDirection]::InOut)
try { $pipe.Connect(10000); exit 0 } catch { Write-Error $_; exit 31 } finally { $pipe.Dispose() }
'@
  $encodedClientCode = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($clientCode))
  $credential = [pscredential]::new($studentName, $securePassword)
  $studentProcess = Start-Process -FilePath (Join-Path $PSHOME 'pwsh.exe') -Credential $credential -ArgumentList @('-NoProfile', '-NonInteractive', '-EncodedCommand', $encodedClientCode) -Wait -PassThru
  Assert ($studentProcess.ExitCode -eq 0) "Configured student account could not connect to the PrepareSession pipe (exit $($studentProcess.ExitCode))."

  Write-Host 'PASS: Recovery Service installed and running as LocalSystem.'
  Write-Host 'PASS: Protected acknowledgement private key excludes the student account.'
  Write-Host 'PASS: Public key is readable by the configured student account.'
  Write-Host 'PASS: Admin recovery pipe and student PrepareSession pipe accept local clients.'
  Write-Host 'PASS: This smoke test did not enable Assigned Access, Keyboard Filter, or Windows lockdown.'
}
finally {
  if ($rsa) { $rsa.Dispose() }
  if (Get-Service -Name $serviceName -ErrorAction SilentlyContinue) {
    Stop-Service -Name $serviceName -Force -ErrorAction SilentlyContinue
    & sc.exe delete $serviceName | Out-Null
    Start-Sleep -Seconds 2
  }
  if ($createdProgramFilesRoot -and (Test-Path -LiteralPath $programFilesRoot)) {
    Remove-Item -LiteralPath $programFilesRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($createdProgramDataRoot -and (Test-Path -LiteralPath $programDataRoot)) {
    Remove-Item -LiteralPath $programDataRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($createdStudent) { Remove-LocalUser -Name $studentName -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $tempKey -Force -ErrorAction SilentlyContinue
}
