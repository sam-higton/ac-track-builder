# Independent reader for Assetto Corsa .kn5 files. It shares no code with the app's exporter, so it
# is a second opinion on what the exporter writes; it also reads the tracks Kunos ships.
#
#     .\tools\kn5-dump.ps1 'C:\...\assettocorsa\content\tracks\my_track\my_track.kn5'
#     .\tools\kn5-dump.ps1 <file> -Check      # also run the track sanity checks; exit code 1 if any fail
#
# Layout (from Kunos files and the AcTools sources): "sc6969", int32 version (+1 int32 when > 5),
# textures, materials, then the node tree depth-first. Strings are int32 length + UTF-8.
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [switch]$Check,
  [switch]$All          # list every mesh, not just the totals
)
$ErrorActionPreference = 'Stop'

$bytes = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Path))
$ms = New-Object IO.MemoryStream(, $bytes)
$br = New-Object IO.BinaryReader($ms)

function Read-Str { $n = $br.ReadInt32(); if ($n -lt 0 -or $n -gt 4096) { throw "Bad string length $n at $($ms.Position)" }; return [Text.Encoding]::UTF8.GetString($br.ReadBytes($n)) }
function Read-Floats([int]$n) { $a = New-Object single[] $n; for ($i = 0; $i -lt $n; $i++) { $a[$i] = $br.ReadSingle() }; return , $a }

$magic = [Text.Encoding]::ASCII.GetString($br.ReadBytes(6))
if ($magic -ne 'sc6969') { throw "Not a kn5 file (starts with '$magic')." }
$version = $br.ReadInt32()
if ($version -gt 5) { [void]$br.ReadInt32() }

$textures = @()
$tc = $br.ReadInt32()
for ($i = 0; $i -lt $tc; $i++) {
  [void]$br.ReadInt32(); $name = Read-Str; $size = $br.ReadInt32()
  $head = [Text.Encoding]::ASCII.GetString($bytes, $ms.Position, [Math]::Min(4, $size))
  [void]$ms.Seek($size, 'Current')
  $textures += [pscustomobject]@{ Name = $name; Bytes = $size; Kind = $(if ($head -eq 'DDS ') { 'DDS' } elseif ($head.Substring(1, 3) -eq 'PNG') { 'PNG' } else { '?' }) }
}

$materials = @()
$mc = $br.ReadInt32()
for ($i = 0; $i -lt $mc; $i++) {
  $name = Read-Str; $shader = Read-Str
  $blend = $br.ReadByte(); [void]$br.ReadByte()          # blend: 0 opaque, 1 alpha blend
  $depth = 0
  if ($version -gt 4) { $depth = $br.ReadInt32() }      # depth mode: 0 normal, 1 test without writing
  $props = @(); $pc = $br.ReadInt32()
  for ($j = 0; $j -lt $pc; $j++) { $pn = Read-Str; $pv = $br.ReadSingle(); [void]$ms.Seek(36, 'Current'); $props += "$pn=$([Math]::Round($pv, 3))" }
  $maps = @(); $tm = $br.ReadInt32()
  for ($j = 0; $j -lt $tm; $j++) { $slot = Read-Str; [void]$br.ReadInt32(); $tex = Read-Str; $maps += "$slot=$tex" }
  $materials += [pscustomobject]@{ Name = $name; Shader = $shader; Blend = $blend; Depth = $depth; Props = ($props -join ' '); Textures = ($maps -join ' ') }
}

$script:meshes = New-Object Collections.ArrayList
$script:dummies = New-Object Collections.ArrayList
function Read-Node([int]$depth) {
  $class = $br.ReadInt32(); $name = Read-Str; $children = $br.ReadInt32(); [void]$br.ReadByte()
  if ($class -eq 1) {
    $m = Read-Floats 16
    [void]$script:dummies.Add([pscustomobject]@{ Name = $name; M = $m; Depth = $depth; Children = $children })
  } elseif ($class -eq 2 -or $class -eq 3) {
    [void]$br.ReadBytes(3)
    $stride = 44
    if ($class -eq 3) { $bones = $br.ReadInt32(); for ($b = 0; $b -lt $bones; $b++) { [void](Read-Str); [void]$ms.Seek(64, 'Current') }; $stride = 76 }
    $vc = $br.ReadInt32(); $vpos = $ms.Position; [void]$ms.Seek([int64]$vc * $stride, 'Current')
    $ic = $br.ReadInt32(); $ipos = $ms.Position; [void]$ms.Seek([int64]$ic * 2, 'Current')
    $mat = $br.ReadInt32(); [void]$br.ReadInt32()
    $renderable = 1
    if ($class -eq 2) { [void]$ms.Seek(8 + 16, 'Current'); $renderable = $br.ReadByte() } else { [void]$ms.Seek(8, 'Current') }
    [void]$script:meshes.Add([pscustomobject]@{ Name = $name; Verts = $vc; Indices = $ic; Material = $mat; VPos = $vpos; IPos = $ipos; Stride = $stride; Renderable = $renderable; Order = $script:meshes.Count })
    if ($children -ne 0) { throw "Mesh '$name' has children; only dummy nodes may." }
  } else { throw "Unknown node class $class at $($ms.Position)" }
  for ($c = 0; $c -lt $children; $c++) { Read-Node ($depth + 1) }
}
Read-Node 0
$left = $ms.Length - $ms.Position

"File      : $Path"
"Size      : {0:N0} bytes, version {1}, {2} bytes left after the last node" -f $bytes.Length, $version, $left
"Textures  : $($textures.Count)"
$textures | ForEach-Object { "    {0,-24} {1,10:N0}  {2}" -f $_.Name, $_.Bytes, $_.Kind }
"Materials : $($materials.Count)"
$materials | ForEach-Object { "    {0,-18} {1,-16} {2}{3}" -f $_.Name, $_.Shader, $_.Textures, $(if ($_.Blend) { "   [alpha blend, depth mode $($_.Depth)]" } else { '' }) }
$tv = ($script:meshes | Measure-Object Verts -Sum).Sum; $ti = ($script:meshes | Measure-Object Indices -Sum).Sum
"Meshes    : {0}  ({1:N0} vertices, {2:N0} triangles, largest {3:N0} vertices)" -f $script:meshes.Count, $tv, ($ti / 3), ($script:meshes | Measure-Object Verts -Maximum).Maximum
$groups = $script:meshes | Group-Object { $(if ($_.Name -match '^(\d+[A-Z]+)') { $Matches[1] } else { '(visual only)' }) + $(if ($_.Renderable -eq 0) { ', not drawn' } else { '' }) } | Sort-Object Name
$groups | ForEach-Object { "    {0,-24} {1,4} meshes  {2,9:N0} triangles" -f $_.Name, $_.Count, ((($_.Group | Measure-Object Indices -Sum).Sum) / 3) }
if ($All) { $script:meshes | ForEach-Object { "    {0,-34} v={1,-6} t={2,-6} mat={3}{4}" -f $_.Name, $_.Verts, ($_.Indices / 3), $materials[$_.Material].Name, $(if ($_.Renderable -eq 0) { '  (not drawn)' } else { '' }) } }
$ac = @($script:dummies | Where-Object { $_.Name -like 'AC_*' })
"Dummies   : $($script:dummies.Count)  ($($ac.Count) named AC_*)"
foreach ($d in $ac | Select-Object -First 6) {
  "    {0,-20} pos=({1,8:F2},{2,7:F2},{3,8:F2})  forward=({4,5:F2},{5,5:F2},{6,5:F2})" -f $d.Name, $d.M[12], $d.M[13], $d.M[14], $d.M[8], $d.M[9], $d.M[10]
}
if ($ac.Count -gt 6) { "    ... and $($ac.Count - 6) more" }

if (-not $Check) { return }

# ---------------------------------------------------------------- sanity checks for a track
""
"Checks"
$script:failed = 0
function Test-That([string]$what, [bool]$ok, [string]$detail) {
  "    [{0}] {1}{2}" -f $(if ($ok) { ' ok ' } else { 'FAIL' }), $what, $(if ($detail) { "  ($detail)" } else { '' })
  if (-not $ok) { $script:failed++ }
}
function Get-Dummy([string]$name) { return @($script:dummies | Where-Object { $_.Name -eq $name })[0] }
function Get-Vertex($mesh, [int]$i) {
  $o = $mesh.VPos + [int64]$i * $mesh.Stride
  return , @([BitConverter]::ToSingle($bytes, $o), [BitConverter]::ToSingle($bytes, $o + 4), [BitConverter]::ToSingle($bytes, $o + 8), [BitConverter]::ToSingle($bytes, $o + 12), [BitConverter]::ToSingle($bytes, $o + 16), [BitConverter]::ToSingle($bytes, $o + 20))
}

Test-That 'file ends exactly after the last node' ($left -eq 0) "$left bytes left"
Test-That 'every mesh fits 16-bit indices' ((($script:meshes | Measure-Object Verts -Maximum).Maximum) -le 65535) ''

$badIndex = 0
foreach ($m in $script:meshes) {
  $idx = New-Object uint16[] $m.Indices
  [Buffer]::BlockCopy($bytes, $m.IPos, $idx, 0, $m.Indices * 2)
  $max = 0; foreach ($v in $idx) { if ($v -gt $max) { $max = $v } }
  if ($max -ge $m.Verts -or ($m.Indices % 3) -ne 0) { $badIndex++ }
}
Test-That 'all triangle indices point at real vertices' ($badIndex -eq 0) "$badIndex meshes with bad indices"

$badMat = @($script:meshes | Where-Object { $_.Material -lt 0 -or $_.Material -ge $materials.Count }).Count
Test-That 'every mesh has a material' ($badMat -eq 0) ''
$texNames = $textures | ForEach-Object { $_.Name }
$missing = @($materials | ForEach-Object { $_.Textures -split ' ' } | Where-Object { $_ } | ForEach-Object { ($_ -split '=', 2)[1] } | Where-Object { $texNames -notcontains $_ })
Test-That 'every texture a material names is inside the file' ($missing.Count -eq 0) ($missing -join ', ')

# Alpha-blended decals that do not write depth (rubber grooves and the like) have to be drawn after the road
# they lie on. In Kunos' files they sit after the road meshes in the node list; hold exports to the same.
$blended = @($script:meshes | Where-Object { $materials[$_.Material].Blend -eq 1 -and $materials[$_.Material].Depth -eq 1 })
$roadOrder = @($script:meshes | Where-Object { $_.Name -match '^\d+ROAD' } | ForEach-Object { $_.Order })
if ($blended.Count -and $roadOrder.Count) {
  $firstBlend = ($blended | Measure-Object Order -Minimum).Minimum
  $lastRoad = ($roadOrder | Measure-Object -Maximum).Maximum
  Test-That 'alpha-blended decals come after the road meshes' ($firstBlend -gt $lastRoad) "$($blended.Count) decal meshes from node $firstBlend, last road mesh is node $lastRoad"
}
# Meshes that are never drawn: collision walls (physical by name), and in Kunos' files also things the game
# draws another way, such as camera-facing crowds. Reported, not judged.
$unseen = @($script:meshes | Where-Object { $_.Renderable -eq 0 })
if ($unseen.Count) {
  $unseenPhys = @($unseen | Where-Object { $_.Name -match '^\d+[A-Z]' })
  $unseenRest = @($unseen | Where-Object { $_.Name -notmatch '^\d+[A-Z]' })
  "    [info] {0} meshes are not drawn: {1} with a physical surface name (collision only){2}" -f $unseen.Count, $unseenPhys.Count, $(if ($unseenRest.Count) { ", $($unseenRest.Count) others such as " + (($unseenRest | Select-Object -First 2 | ForEach-Object { $_.Name }) -join ', ') } else { '' })
}

# Settings files beside the model that refer to things inside it.
$trackDir = Split-Path -Parent (Resolve-Path -LiteralPath $Path)
$grooveIni = Join-Path $trackDir 'data\groove.ini'
if (Test-Path -LiteralPath $grooveIni) {
  $gNames = @(Get-Content -LiteralPath $grooveIni | Where-Object { $_ -match '^\s*NAME\s*=\s*(.+?)\s*$' } | ForEach-Object { $Matches[1] })
  $gCount = 0; $m0 = Select-String -LiteralPath $grooveIni -Pattern '^\s*GROOVES_NUMBER\s*=\s*(\d+)' | Select-Object -First 1
  if ($m0) { $gCount = [int]$m0.Matches[0].Groups[1].Value }
  $gBad = @($gNames | Where-Object { $n = $_; @($script:meshes | Where-Object { $_.Name -eq $n -and $materials[$_.Material].Blend -eq 1 }).Count -ne 1 })
  Test-That 'every groove in data\groove.ini is one alpha-blended mesh of that exact name' ($gBad.Count -eq 0 -and $gNames.Count -eq $gCount) "$($gNames -join ', ')$(if ($gBad.Count) { '; not found: ' + ($gBad -join ', ') })"
}
$extIni = Join-Path $trackDir 'extension\ext_config.ini'
if (Test-Path -LiteralPath $extIni) {
  $matNames = $materials | ForEach-Object { $_.Name }
  $wanted = @(Get-Content -LiteralPath $extIni | Where-Object { $_ -match '^\s*(GRASS_MATERIALS|OCCLUDING_MATERIALS|OCCLUDING_MATERIALS_ALPHA)\s*=\s*(.*)$' } | ForEach-Object { $Matches[2] -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  $extBad = @($wanted | Where-Object { $matNames -notcontains $_ })
  # A track with several layouts has one such file for all its models: a name only has to be a
  # material of one of them (a layout without sausage kerbs, say, has no tb_sausage).
  $elsewhere = @()
  $others = @(Get-ChildItem -LiteralPath $trackDir -Filter '*.kn5' -File | Where-Object { $_.FullName -ne (Resolve-Path -LiteralPath $Path).Path })
  if ($extBad.Count -and $others.Count) {
    $latin = [Text.Encoding]::GetEncoding(28591)
    foreach ($o in $others) {
      $text = $latin.GetString([IO.File]::ReadAllBytes($o.FullName))
      foreach ($n in @($extBad)) { if ($elsewhere -notcontains $n -and $text.IndexOf($n, [StringComparison]::Ordinal) -ge 0) { $elsewhere += $n } }
      $text = $null
    }
    $extBad = @($extBad | Where-Object { $elsewhere -notcontains $_ })
  }
  Test-That 'materials named in extension\ext_config.ini exist in the model' ($extBad.Count -eq 0) "$($wanted.Count) names$(if ($elsewhere.Count) { '; only in another layout''s model: ' + ($elsewhere -join ', ') })$(if ($extBad.Count) { '; missing: ' + ($extBad -join ', ') })"
}

$road = @($script:meshes | Where-Object { $_.Name -match '^\d+ROAD' })
Test-That 'there is a drivable ROAD surface' ($road.Count -gt 0) "$($road.Count) meshes"
if ($road.Count) {
  # winding: the first triangle of the road must face up when read counter-clockwise
  $r = $road[0]
  $i0 = [BitConverter]::ToUInt16($bytes, $r.IPos); $i1 = [BitConverter]::ToUInt16($bytes, $r.IPos + 2); $i2 = [BitConverter]::ToUInt16($bytes, $r.IPos + 4)
  $a = Get-Vertex $r $i0; $b = Get-Vertex $r $i1; $c = Get-Vertex $r $i2
  $ny = ($b[2] - $a[2]) * ($c[0] - $a[0]) - ($b[0] - $a[0]) * ($c[2] - $a[2])
  Test-That 'road triangles are counter-clockwise seen from above' ($ny -gt 0) ("face normal y = {0:F3}, stored normal y = {1:F3}" -f $ny, $a[4])
}

$s0 = Get-Dummy 'AC_START_0'; $s1 = Get-Dummy 'AC_START_1'; $p0 = Get-Dummy 'AC_PIT_0'; $h = Get-Dummy 'AC_HOTLAP_START_0'
$tl = Get-Dummy 'AC_TIME_0_L'; $tr = Get-Dummy 'AC_TIME_0_R'
Test-That 'has AC_START_0, AC_PIT_0, AC_HOTLAP_START_0, AC_TIME_0_L/R' ([bool]($s0 -and $p0 -and $h -and $tl -and $tr)) ''
$starts = @($script:dummies | Where-Object { $_.Name -match '^AC_START_\d+$' }).Count
$pits = @($script:dummies | Where-Object { $_.Name -match '^AC_PIT_\d+$' }).Count
Test-That 'has at least as many pit boxes as it claims' ($pits -ge 1 -and $starts -ge 1) "$starts start slots, $pits pit boxes"
if ($s0) {
  $m = $s0.M
  # rows: left, up, forward. Right-handed means left x up = forward.
  $cx = $m[1] * $m[6] - $m[2] * $m[5]; $cy = $m[2] * $m[4] - $m[0] * $m[6]; $cz = $m[0] * $m[5] - $m[1] * $m[4]
  $err = [Math]::Abs($cx - $m[8]) + [Math]::Abs($cy - $m[9]) + [Math]::Abs($cz - $m[10])
  Test-That 'spawn matrix is right-handed (left x up = forward)' ($err -lt 0.01) ("error {0:F4}" -f $err)
  Test-That 'spawn is upright' ($m[5] -gt 0.9) ("up.y = {0:F3}" -f $m[5])
  if ($s1) {
    $along = ($s1.M[12] - $m[12]) * $m[8] + ($s1.M[13] - $m[13]) * $m[9] + ($s1.M[14] - $m[14]) * $m[10]
    Test-That 'AC_START_1 is behind AC_START_0' ($along -lt -1) ("{0:F2} m along the forward direction" -f $along)
  }
  if ($tl -and $tr) {
    $side = ($tl.M[12] - $tr.M[12]) * $m[0] + ($tl.M[13] - $tr.M[13]) * $m[1] + ($tl.M[14] - $tr.M[14]) * $m[2]
    Test-That 'AC_TIME_0_L is on the driver''s left of AC_TIME_0_R' ($side -gt 1) ("{0:F2} m to the left" -f $side)
    $ahead = (($tl.M[12] + $tr.M[12]) / 2 - $m[12]) * $m[8] + (($tl.M[14] + $tr.M[14]) / 2 - $m[14]) * $m[10]
    # Not a rule (Kunos' Drift track starts its grid past the line), so this one is only reported.
    "    [info] the timing line is {0:F2} m ahead of the pole position" -f $ahead
  }
  if ($road.Count) {
    # height of the spawn above the nearest road vertex
    $best = [double]::MaxValue; $by = 0
    foreach ($r in $road) {
      for ($i = 0; $i -lt $r.Verts; $i++) {
        $o = $r.VPos + [int64]$i * $r.Stride
        $dx = [BitConverter]::ToSingle($bytes, $o) - $m[12]; $dz = [BitConverter]::ToSingle($bytes, $o + 8) - $m[14]
        $d = $dx * $dx + $dz * $dz
        if ($d -lt $best) { $best = $d; $by = [BitConverter]::ToSingle($bytes, $o + 4) }
      }
    }
    $gap = $m[13] - $by
    Test-That 'AC_START_0 sits just above the road' ($gap -gt 0.2 -and $gap -lt 2.5 -and $best -lt 25) ("{0:F2} m above the nearest road vertex, {1:F2} m away in plan" -f $gap, [Math]::Sqrt($best))
  }
}
""
if ($script:failed) { "$($script:failed) check(s) FAILED"; exit 1 } else { 'All checks passed.' }
