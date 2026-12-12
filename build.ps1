# Builds the desktop app:  dist\AC Track Builder\AC Track Builder.exe
#
# It needs no Node.js. It takes the official prebuilt Electron for Windows and drops the app
# (index.html, css\, js\ and the small shell in .\electron) into its resources\app folder.
#
# Run it again after editing the app:
#     powershell -ExecutionPolicy Bypass -File .\build.ps1
#
# Electron (about 151 MB) is looked for in .\.cache, then in ..\tyov-companion\.cache, and only
# downloaded from github.com/electron/electron if neither has it. Either way it is checked against
# the checksums published with the release before it is used.
param(
  [string]$ElectronVersion = '45.6.1'
)
$ErrorActionPreference = 'Stop'

$root    = $PSScriptRoot
$appName = 'AC Track Builder'
$cache   = Join-Path $root '.cache'
$dist    = Join-Path $root 'dist'
$out     = Join-Path $dist $appName
$zipName = "electron-v$ElectronVersion-win32-x64.zip"
$sumName = "SHASUMS256-v$ElectronVersion.txt"
$base    = "https://github.com/electron/electron/releases/download/v$ElectronVersion"

foreach ($f in 'index.html', 'css\app.css', 'js\app.js', 'electron\main.js', 'electron\preload.js', 'electron\package.json', 'electron\icon.png', 'electron\icon.ico') {
  if (-not (Test-Path (Join-Path $root $f))) { throw "Missing $f" }
}

# 1. Find Electron (own cache, then the copy another project already downloaded), else fetch it once.
$zip = $null; $sums = $null
foreach ($dir in $cache, (Join-Path $root '..\tyov-companion\.cache')) {
  if ((Test-Path (Join-Path $dir $zipName)) -and (Test-Path (Join-Path $dir $sumName))) {
    $zip = Join-Path $dir $zipName; $sums = Join-Path $dir $sumName; break
  }
}
if (-not $zip) {
  New-Item -ItemType Directory -Force $cache | Out-Null
  $zip = Join-Path $cache $zipName; $sums = Join-Path $cache $sumName
  if (-not (Test-Path $zip)) {
    Write-Host "Downloading $zipName from github.com/electron/electron ..."
    & curl.exe -L --fail --silent --show-error -o "$zip.part" "$base/$zipName"
    if ($LASTEXITCODE -ne 0) { throw "The Electron download failed (curl exit code $LASTEXITCODE)." }
    Move-Item -Force "$zip.part" $zip
  }
  if (-not (Test-Path $sums)) {
    & curl.exe -L --fail --silent --show-error -o $sums "$base/SHASUMS256.txt"
    if ($LASTEXITCODE -ne 0) { throw "Could not fetch the Electron checksums (curl exit code $LASTEXITCODE)." }
  }
}
$line = Get-Content $sums | Where-Object { $_ -match ('\*?' + [regex]::Escape($zipName) + '\s*$') } | Select-Object -First 1
if (-not $line) { throw "No checksum listed for $zipName." }
$expected = ($line -split '\s+')[0].ToLower()
$actual = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($expected -ne $actual) { throw "Checksum mismatch for $zip. Delete it and run the build again." }
Write-Host "Electron $ElectronVersion verified ($zip)."

# 2. Start from a clean copy of Electron.
if (Test-Path $out) {
  # Is the app open? Find out BEFORE removing anything: deleting what can be deleted from under a
  # running copy leaves it without its files. A running program's .exe cannot be opened for writing.
  $exe = Join-Path $out "$appName.exe"
  $running = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like (Join-Path $out '*') })
  if (-not $running.Count -and (Test-Path $exe)) {
    try { $fs = [IO.File]::Open($exe, 'Open', 'ReadWrite', 'None'); $fs.Close() } catch { $running = @('in use') }
  }
  if ($running.Count) { throw "$appName is open. Nothing was changed. Save your work, close it, then run the build again." }
  try { Remove-Item -Recurse -Force $out }
  catch { throw "Could not replace the previous build. Close $appName if it is running, then try again." }
}
New-Item -ItemType Directory -Force $out | Out-Null
Write-Host 'Unpacking ...'
# Windows' own tar reads zip files; name it in full so that another tar on the PATH (Git has one that cannot) is not picked up.
& (Join-Path $env:SystemRoot 'System32\tar.exe') -xf $zip -C $out
if ($LASTEXITCODE -ne 0) { throw "Unpacking failed (tar exit code $LASTEXITCODE)." }

# 3. Make it the track builder: rename the program, and replace Electron's demo app with ours.
Rename-Item (Join-Path $out 'electron.exe') "$appName.exe"
Remove-Item (Join-Path $out 'resources\default_app.asar') -ErrorAction SilentlyContinue
$app = Join-Path $out 'resources\app'
New-Item -ItemType Directory -Force $app | Out-Null
Copy-Item (Join-Path $root 'index.html') $app
Copy-Item (Join-Path $root 'css') $app -Recurse
Copy-Item (Join-Path $root 'js') $app -Recurse
foreach ($f in 'main.js', 'preload.js', 'package.json', 'icon.png', 'icon.ico') { Copy-Item (Join-Path $root "electron\$f") $app }

# 4. A shortcut with the app's own icon, beside this script. Copy it to the desktop or pin it as you like.
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut((Join-Path $root "$appName.lnk"))
$lnk.TargetPath = Join-Path $out "$appName.exe"
$lnk.WorkingDirectory = $out
$lnk.IconLocation = (Join-Path $app 'icon.ico') + ',0'
$lnk.Description = 'Draw and export tracks for Assetto Corsa'
$lnk.Save()

$mb = [math]::Round((Get-ChildItem $out -Recurse -File | Measure-Object Length -Sum).Sum / 1MB)
Write-Host "Built: $(Join-Path $out "$appName.exe")  ($mb MB)"
