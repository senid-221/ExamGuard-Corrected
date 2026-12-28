[CmdletBinding()]
param(
  [ValidatePattern('^https://')][string]$ApiBaseUrl,
  [ValidatePattern('^https://')][string]$WebOrigin,
  [string]$EnrollmentToken,
  [string]$KioskUserName = 'ExamGuardStudent'
)
$ErrorActionPreference='Stop'

# The EXE wrapper intentionally leaves these values out of process arguments.
# Prompt interactively so enrollment tokens are not exposed in command history.
if ([string]::IsNullOrWhiteSpace($ApiBaseUrl)) {
  $ApiBaseUrl = Read-Host 'Enter the HTTPS ExamGuard API/base URL'
}
if ($ApiBaseUrl -notmatch '^https://[^\s]+$') { throw 'A valid HTTPS API/base URL is required.' }
if ([string]::IsNullOrWhiteSpace($WebOrigin)) {
  $WebOrigin = Read-Host 'Enter the HTTPS ExamGuard web application URL'
}
if ($WebOrigin -notmatch '^https://[^\s]+$') { throw 'A valid HTTPS web application URL is required.' }
if ([string]::IsNullOrWhiteSpace($EnrollmentToken)) {
  $secureToken = Read-Host 'Paste the one-time device enrollment token (input is hidden)' -AsSecureString
  $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
  try { $EnrollmentToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer) }
}
if ([string]::IsNullOrWhiteSpace($EnrollmentToken)) { throw 'A one-time enrollment token is required.' }
$statePath=Join-Path $env:ProgramData 'ExamGuard\Agent'
$installPath=Join-Path $env:ProgramFiles 'ExamGuard'
$account="$env:COMPUTERNAME\$KioskUserName"
$os=Get-CimInstance Win32_OperatingSystem
$edition=(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion').EditionID
if($edition -match '^(Core|CoreN|CoreSingleLanguage)$'){throw 'Windows Home has limited managed kiosk support. Use Windows Pro, Education, or Enterprise for this school deployment.'}
if ($KioskUserName -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$') {
  throw 'Kiosk account name must be 1-20 characters and use only letters, numbers, dot, underscore, or hyphen.'
}
$student = Get-LocalUser -Name $KioskUserName -ErrorAction SilentlyContinue
if (-not $student) {
  Write-Host "The dedicated Windows account '$KioskUserName' is missing. The installer will create it as a standard local user."
  $studentPassword = Read-Host "Create a strong password for $KioskUserName (minimum 14 characters)" -AsSecureString
  $confirmPassword = Read-Host 'Confirm the Windows kiosk account password' -AsSecureString
  try {
    $passwordPointer = [IntPtr]::Zero
    $confirmPointer = [IntPtr]::Zero
    try {
      $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($studentPassword)
      $confirmPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($confirmPassword)
      $passwordLength = [Runtime.InteropServices.Marshal]::ReadInt32($passwordPointer, -4) / 2
      $confirmLength = [Runtime.InteropServices.Marshal]::ReadInt32($confirmPointer, -4) / 2
      if ($passwordLength -lt 14) { throw 'The Windows kiosk account password must contain at least 14 characters.' }
      if ($passwordLength -ne $confirmLength) { throw 'The passwords do not match. Run the installer again and retry.' }
      for ($index = 0; $index -lt $passwordLength; $index++) {
        if ([Runtime.InteropServices.Marshal]::ReadInt16($passwordPointer, $index * 2) -ne
            [Runtime.InteropServices.Marshal]::ReadInt16($confirmPointer, $index * 2)) {
          throw 'The passwords do not match. Run the installer again and retry.'
        }
      }
    } finally {
      if ($passwordPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer) }
      if ($confirmPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($confirmPointer) }
    }
    New-LocalUser -Name $KioskUserName -Password $studentPassword -Description 'Standard Windows account used only for ExamGuard student kiosk sessions.' -ErrorAction Stop | Out-Null
  } finally {
    if ($studentPassword) { $studentPassword.Dispose() }
    if ($confirmPassword) { $confirmPassword.Dispose() }
  }
  $student = Get-LocalUser -Name $KioskUserName -ErrorAction Stop
  Write-Host "Created standard Windows account '$env:COMPUTERNAME\\$KioskUserName'. Store its password securely; Windows sign-in will use this account."
}
if (-not $student.Enabled) { throw "The Windows kiosk account '$KioskUserName' exists but is disabled. Enable it through Windows account administration before continuing." }
$studentSid = $student.SID.Value
$adminMembers = @(Get-LocalGroupMember -Group 'Administrators' -ErrorAction Stop)
if ($adminMembers | Where-Object { $_.SID.Value -eq $studentSid }) {
  throw "$KioskUserName is an administrator. Kiosk account must remain a standard user."
}
$edgeCandidates=@((Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft\Edge\Application\msedge.exe'),(Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'))
if(-not ($edgeCandidates|Where-Object {Test-Path -LiteralPath $_})){throw 'Microsoft Edge is not installed. Install Edge before continuing.'}
$agentSource=Join-Path $PSScriptRoot 'ExamGuard-Kiosk-Agent.ps1'
$embeddedAgentBase64='__EXAMGUARD_EMBEDDED_AGENT_BASE64__'
New-Item -ItemType Directory -Path $installPath -Force|Out-Null
if(Test-Path -LiteralPath $agentSource){
  Copy-Item -LiteralPath $agentSource -Destination (Join-Path $installPath 'ExamGuard-Kiosk-Agent.ps1') -Force
} elseif($embeddedAgentBase64 -ne '__EXAMGUARD_EMBEDDED_AGENT_BASE64__'){
  [IO.File]::WriteAllBytes((Join-Path $installPath 'ExamGuard-Kiosk-Agent.ps1'),[Convert]::FromBase64String($embeddedAgentBase64))
} else {
  throw "Agent script not found beside installer and no embedded agent payload is present."
}
New-Item -ItemType Directory -Path $statePath -Force|Out-Null
$systemSid=New-Object Security.Principal.SecurityIdentifier('S-1-5-18')
$adminsSid=New-Object Security.Principal.SecurityIdentifier('S-1-5-32-544')
$stateAcl=Get-Acl $statePath
$stateAcl.SetAccessRuleProtection($true,$false)
$stateAcl.SetAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($systemSid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))
$stateAcl.SetAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($adminsSid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))
$stateAcl.SetAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($account,'Modify','ContainerInherit,ObjectInherit','None','Allow')))
Set-Acl -LiteralPath $statePath -AclObject $stateAcl
$installAcl=Get-Acl $installPath
$installAcl.SetAccessRuleProtection($true,$false)
$installAcl.SetAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($systemSid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))
$installAcl.SetAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($adminsSid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))
$installAcl.SetAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($account,'ReadAndExecute','ContainerInherit,ObjectInherit','None','Allow')))
Set-Acl -LiteralPath $installPath -AclObject $installAcl
@{ApiBaseUrl=$ApiBaseUrl.TrimEnd('/');WebOrigin=$WebOrigin.TrimEnd('/')}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $statePath 'agent-config.json') -Encoding UTF8
Add-Type -AssemblyName System.Security
$entropy=[Text.Encoding]::UTF8.GetBytes('ExamGuard-Windows-Agent-v1')
$protected=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($EnrollmentToken),$entropy,[Security.Cryptography.DataProtectionScope]::LocalMachine)
[Convert]::ToBase64String($protected)|Set-Content -LiteralPath (Join-Path $statePath 'enrollment-token.dpapi') -Encoding ASCII
$EnrollmentToken = $null
& netsh.exe http add urlacl url=http://127.0.0.1:17831/ user=$account | Out-Null
$agentPath=Join-Path $installPath 'ExamGuard-Kiosk-Agent.ps1'
$arguments='-NoProfile -ExecutionPolicy Bypass -File "'+$agentPath+'" -StatePath "'+$statePath+'"'
$action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
$trigger=New-ScheduledTaskTrigger -AtLogOn -User $account
$principal=New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'ExamGuard Windows Kiosk Agent' -Action $action -Trigger $trigger -Principal $principal -Description 'Starts the ExamGuard school-owned Windows kiosk agent in the dedicated student desktop session.' -Force|Out-Null
$wsh=New-Object -ComObject WScript.Shell
$shortcut=$wsh.CreateShortcut((Join-Path $env:PUBLIC 'Desktop\ExamGuard.lnk'))
$shortcut.TargetPath=($edgeCandidates|Where-Object {Test-Path -LiteralPath $_}|Select-Object -First 1)
$shortcut.Arguments='--user-data-dir="'+(Join-Path $statePath 'EdgeProfile')+'" "'+$WebOrigin.TrimEnd('/')+'"'
$shortcut.WorkingDirectory=(Split-Path -Parent $shortcut.TargetPath)
$shortcut.Description='Open the ExamGuard student workspace. The Windows Agent switches this browser into kiosk mode only during an authorized exam.'
$shortcut.Save()
Write-Host ''
Write-Host 'ExamGuard agent bootstrap installed.' -ForegroundColor Green
Write-Host "Windows: $($os.Caption) / $edition"
Write-Host "Kiosk account: $account (standard user)"
Write-Host "Agent program: $installPath`nAgent data: $statePath"
Write-Host 'The agent will enroll and start when the dedicated kiosk account next signs in. Use the ExamGuard desktop shortcut to open the student workspace.'
Write-Host 'This bootstrap does not configure Windows Assigned Access or Keyboard Filter; it manages an Edge kiosk process only.'
