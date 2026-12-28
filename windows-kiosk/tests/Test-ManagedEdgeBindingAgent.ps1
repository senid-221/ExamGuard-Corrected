# Focused contract tests for the Agent -> LocalSystem managed Edge binding handshake.
$ErrorActionPreference = 'Stop'
$agentPath = Join-Path $PSScriptRoot '..\ExamGuard-Kiosk-Agent.ps1'
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile(
  (Resolve-Path $agentPath).Path, [ref]$tokens, [ref]$parseErrors)
if ($parseErrors.Count -gt 0) {
  throw "Agent PowerShell parse failed: $($parseErrors[0].Message)"
}

$assertionAst = $ast.Find({
  param($node)
  $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
    $node.Name -eq 'Assert-ManagedEdgeBindingAcknowledgement'
}, $true)
if (-not $assertionAst) { throw 'Durable acknowledgement validator was not found.' }
Invoke-Expression $assertionAst.Extent.Text

$testProcessId = 4820
$valid = [pscustomobject]@{
  status = 'Accepted'
  durable = $true
  processId = $testProcessId
  transactionId = [Guid]::NewGuid().ToString()
  sessionId = [Guid]::NewGuid().ToString()
}
if (-not (Assert-ManagedEdgeBindingAcknowledgement $valid $testProcessId $valid.sessionId)) {
  throw 'A valid durable acknowledgement was not accepted.'
}

$invalidResponses = @(
  [pscustomobject]@{ status='Rejected'; durable=$true; processId=$testProcessId; transactionId=$valid.transactionId; sessionId=$valid.sessionId },
  [pscustomobject]@{ status='Accepted'; durable=$false; processId=$testProcessId; transactionId=$valid.transactionId; sessionId=$valid.sessionId },
  [pscustomobject]@{ status='Accepted'; durable=$true; processId=($testProcessId + 1); transactionId=$valid.transactionId; sessionId=$valid.sessionId },
  [pscustomobject]@{ status='Accepted'; durable=$true; processId=$testProcessId; transactionId='not-a-guid'; sessionId=$valid.sessionId },
  [pscustomobject]@{ status='Accepted'; durable=$true; processId=$testProcessId; transactionId=$valid.transactionId; sessionId=$null }
  [pscustomobject]@{ status='Accepted'; durable=$true; processId=$testProcessId; transactionId=$valid.transactionId; sessionId=[Guid]::NewGuid().ToString() }
)
foreach ($response in $invalidResponses) {
  $rejected = $false
  try { Assert-ManagedEdgeBindingAcknowledgement $response $testProcessId $valid.sessionId | Out-Null }
  catch { $rejected = $true }
  if (-not $rejected) { throw 'An invalid or non-durable SYSTEM acknowledgement was accepted.' }
}

$source = Get-Content -LiteralPath (Resolve-Path $agentPath) -Raw
$registrationCall = $source.IndexOf('Register-ManagedEdgeProcessBinding $edgePid')
$startedCall = $source.IndexOf("Invoke-AgentApi '/agent/started'")
if ($registrationCall -lt 0 -or $startedCall -lt 0 -or $registrationCall -ge $startedCall) {
  throw 'Agent must receive the durable SYSTEM binding acknowledgement before reporting the exam session started.'
}
if ($source -notmatch '\$payload\s*=\s*\[Text\.Encoding\]::UTF8\.GetBytes\(\(@\{\s*processId=\$ProcessId\s*\}') {
  throw 'Agent registration payload must contain only the positive Edge processId.'
}
if ($source -notmatch '\$started\s*=\s*Start-Process[^\r\n]*-PassThru' -or
    $source -notmatch 'Get-CimInstance Win32_Process -Filter "ProcessId=\$\(\[int\]\$started\.Id\)"') {
  throw 'Agent must bind the exact process returned by Start-Process, not an arbitrary Edge child.'
}
Write-Host 'Managed Edge Agent binding acknowledgement tests passed.'
