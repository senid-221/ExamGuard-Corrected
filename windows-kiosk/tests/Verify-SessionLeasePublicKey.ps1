$ErrorActionPreference = 'Stop'
$agentPath = Join-Path $PSScriptRoot '..\ExamGuard-Kiosk-Agent.ps1'
$fixturePath = Join-Path $PSScriptRoot '..\recovery-service.Tests\Fixtures\typescript-session-lease.json'
$agentText = [IO.File]::ReadAllText((Resolve-Path $agentPath))
$start = $agentText.IndexOf('function Read-DerElement')
$end = $agentText.IndexOf('function Schedule-LocalRelease', $start)
if ($start -lt 0 -or $end -le $start) { throw 'Could not locate the Agent public-key parser functions.' }
. ([scriptblock]::Create($agentText.Substring($start, $end - $start)))

$fixture = [IO.File]::ReadAllText((Resolve-Path $fixturePath)) | ConvertFrom-Json
$keyPath = Join-Path $env:TEMP ('ExamGuard-Lease-Public-' + [Guid]::NewGuid().ToString('N') + '.pem')
$rsa = $null
try {
  [IO.File]::WriteAllText($keyPath, [string]$fixture.publicKeyPem, [Text.Encoding]::ASCII)
  $rsa = Import-RsaPublicKeyPem $keyPath
  if ($rsa.KeySize -ne 3072) { throw "Expected 3072-bit test key, got $($rsa.KeySize)." }

  $parts = ([string]$fixture.lease).Split('.')
  if ($parts.Count -ne 3 -or $parts[0] -cne [string]$fixture.keyId) { throw 'Fixture lease envelope is invalid.' }
  $payloadText = $parts[1].Replace('-','+').Replace('_','/')
  while ($payloadText.Length % 4) { $payloadText += '=' }
  $signatureText = $parts[2].Replace('-','+').Replace('_','/')
  while ($signatureText.Length % 4) { $signatureText += '=' }
  $payloadBytes = [Convert]::FromBase64String($payloadText)
  $signature = [Convert]::FromBase64String($signatureText)

  $valid = $rsa.VerifyData(
    [Text.Encoding]::ASCII.GetBytes($parts[1]),
    $signature,
    [Security.Cryptography.HashAlgorithmName]::SHA256,
    [Security.Cryptography.RSASignaturePadding]::Pss
  )
  if (-not $valid) { throw 'Agent DER parser did not verify the cross-runtime RSA-PSS fixture.' }

  $tamperedPayload = [Text.Encoding]::ASCII.GetBytes($parts[1] + 'x')
  if ($rsa.VerifyData(
    $tamperedPayload,
    $signature,
    [Security.Cryptography.HashAlgorithmName]::SHA256,
    [Security.Cryptography.RSASignaturePadding]::Pss
  )) { throw 'Agent DER parser accepted a tampered lease payload.' }

  Write-Host 'Agent RSA-PSS public-key parser and cross-runtime lease fixture verified.'
} finally {
  if ($rsa) { $rsa.Dispose() }
  if (Test-Path -LiteralPath $keyPath) { Remove-Item -LiteralPath $keyPath -Force }
}
