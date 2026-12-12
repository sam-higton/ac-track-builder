# Development helper: run a JavaScript expression inside the running desktop app, or take a
# screenshot of it, through Chromium's remote debugging port. Start the app with, for example:
#     & '.\dist\AC Track Builder\AC Track Builder.exe' --remote-debugging-port=9333
# then:
#     .\tools\cdp.ps1 -Expr "document.title"
#     .\tools\cdp.ps1 -ExprFile .\some-test.js
#     .\tools\cdp.ps1 -Screenshot .\shot.jpg
param(
  [int]$Port = 9333,
  [string]$Expr,
  [string]$ExprFile,
  [string]$Screenshot,
  [int]$TimeoutSec = 120
)
$ErrorActionPreference = 'Stop'

$targets = Invoke-RestMethod "http://127.0.0.1:$Port/json"
$page = @($targets | Where-Object { $_.type -eq 'page' })[0]
if (-not $page) { throw "No page found on port $Port." }

$ws = New-Object System.Net.WebSockets.ClientWebSocket
$none = [Threading.CancellationToken]::None
$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, $none).Wait()

function Send-Cdp([int]$id, [string]$method, $params) {
  $json = @{ id = $id; method = $method; params = $params } | ConvertTo-Json -Depth 8 -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $ws.SendAsync((New-Object 'ArraySegment[byte]' (, $bytes)), [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $none).Wait()
}
function Receive-Cdp([int]$id) {
  $buf = New-Object byte[] 262144
  while ($true) {
    $ms = New-Object IO.MemoryStream
    do {
      $task = $ws.ReceiveAsync((New-Object 'ArraySegment[byte]' (, $buf)), $none)
      if (-not $task.Wait($TimeoutSec * 1000)) { throw 'Timed out waiting for the app.' }
      $ms.Write($buf, 0, $task.Result.Count)
    } while (-not $task.Result.EndOfMessage)
    $text = [Text.Encoding]::UTF8.GetString($ms.ToArray())
    if ($text -match ('^\{"id":' + $id + '\b')) { return $text }
  }
}

try {
  if ($Screenshot) {
    Send-Cdp 1 'Page.captureScreenshot' @{ format = 'jpeg'; quality = 70 }
    $text = Receive-Cdp 1
    if ($text -notmatch '"data":"([^"]+)"') { throw "No image returned: $($text.Substring(0, [Math]::Min(300, $text.Length)))" }
    [IO.File]::WriteAllBytes($Screenshot, [Convert]::FromBase64String($Matches[1]))
    Write-Output "Saved $Screenshot"
  }
  if ($ExprFile) { $Expr = [IO.File]::ReadAllText($ExprFile) }
  if ($Expr) {
    Send-Cdp 2 'Runtime.evaluate' @{ expression = $Expr; awaitPromise = $true; returnByValue = $true }
    $text = Receive-Cdp 2
    $msg = $text | ConvertFrom-Json
    if ($msg.result.exceptionDetails) { Write-Output ("EXCEPTION: " + ($msg.result.exceptionDetails | ConvertTo-Json -Depth 6 -Compress)) }
    else { Write-Output $msg.result.result.value }
  }
} finally {
  $ws.Dispose()
}
