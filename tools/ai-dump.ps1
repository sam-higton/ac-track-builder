# Reads an Assetto Corsa AI line file (ai\fast_lane.ai or ai\pit_lane.ai) and says what is in it.
# It shares no code with the app, so it is an independent check of what the app writes; it reads
# Kunos' own files the same way, which is how the layout was worked out.
#
#   powershell -ExecutionPolicy Bypass -File tools\ai-dump.ps1 <file.ai> [-Check]
#
# -Check: test the file against the rules below and exit with 1 if any is broken.

param([Parameter(Mandatory = $true)][string]$Path, [switch]$Check)
$ErrorActionPreference = 'Stop'

$bytes = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Path))
$script:o = 0
function I32 { $v = [BitConverter]::ToInt32($bytes, $script:o); $script:o += 4; $v }
function F32 { $v = [BitConverter]::ToSingle($bytes, $script:o); $script:o += 4; $v }

$problems = New-Object System.Collections.Generic.List[string]
function Rule([bool]$ok, [string]$text) { if (-not $ok) { $problems.Add($text) } }

"{0}: {1:N0} bytes" -f (Split-Path -Leaf $Path), $bytes.Length
$version = I32
if ($bytes.Length -le 12) {
  "  an empty placeholder (version $version): no AI line"
  if ($Check) { 'Nothing to check.' }
  exit 0
}
$n = I32; $lapTime = I32; $samples = I32
"  version $version, $n points, lap time $lapTime, samples $samples"
Rule ($version -eq 7) "version is $version, not 7"
Rule ($n -gt 10 -and (16 + $n * 20) -lt $bytes.Length) "$n points do not fit in the file"
if ($problems.Count) { $problems | ForEach-Object { "  PROBLEM: $_" }; exit 1 }

# ---- the points
$px = New-Object 'double[]' $n; $py = New-Object 'double[]' $n; $pz = New-Object 'double[]' $n; $pl = New-Object 'double[]' $n
$badId = 0; $notGrowing = 0
for ($i = 0; $i -lt $n; $i++) {
  $px[$i] = F32; $py[$i] = F32; $pz[$i] = F32; $pl[$i] = F32; $id = I32
  if ($id -ne $i) { $badId++ }
  if ($i -gt 0 -and $pl[$i] -le $pl[$i - 1]) { $notGrowing++ }
}
$minStep = [double]::MaxValue; $maxStep = 0.0
for ($i = 1; $i -lt $n; $i++) {
  $d = [Math]::Sqrt(($px[$i] - $px[$i - 1]) * ($px[$i] - $px[$i - 1]) + ($pz[$i] - $pz[$i - 1]) * ($pz[$i] - $pz[$i - 1]))
  if ($d -lt $minStep) { $minStep = $d }; if ($d -gt $maxStep) { $maxStep = $d }
}
$gap = [Math]::Sqrt(($px[0] - $px[$n - 1]) * ($px[0] - $px[$n - 1]) + ($pz[0] - $pz[$n - 1]) * ($pz[0] - $pz[$n - 1]))
$minX = ($px | Measure-Object -Minimum).Minimum; $maxX = ($px | Measure-Object -Maximum).Maximum
$minZ = ($pz | Measure-Object -Minimum).Minimum; $maxZ = ($pz | Measure-Object -Maximum).Maximum
$minY = ($py | Measure-Object -Minimum).Minimum; $maxY = ($py | Measure-Object -Maximum).Maximum
"  length {0:N1} m; points {1:N2} to {2:N2} m apart; last point to first {3:N2} m" -f $pl[$n - 1], $minStep, $maxStep, $gap
"  x {0:N1} .. {1:N1}, y {2:N2} .. {3:N2}, z {4:N1} .. {5:N1}" -f $minX, $maxX, $minY, $maxY, $minZ, $maxZ
Rule ($badId -eq 0) "$badId points are not numbered in order"
Rule ($notGrowing -eq 0) "the distance does not grow at $notGrowing points"
Rule ($pl[0] -eq 0) "the first point's distance is $($pl[0]), not 0"
Rule ($maxStep -lt 6) ("two points are {0:N1} m apart" -f $maxStep)

# ---- the second list: 18 numbers per point
$m = I32
Rule ($m -eq $n) "the second list has $m entries for $n points"
$names = 'speed', 'gas', 'brake', 'latG', 'radius', 'sideL', 'sideR', 'camber', 'direction', 'normalX', 'normalY', 'normalZ', 'length', 'forwardX', 'forwardY', 'forwardZ', 'tag', 'grade'
$E = New-Object 'double[]' ($m * 18)
for ($i = 0; $i -lt $m * 18; $i++) { $E[$i] = F32 }
$lo = New-Object 'double[]' 18; $hi = New-Object 'double[]' 18
for ($k = 0; $k -lt 18; $k++) { $lo[$k] = [double]::MaxValue; $hi[$k] = [double]::MinValue }
for ($i = 0; $i -lt $m; $i++) { for ($k = 0; $k -lt 18; $k++) { $v = $E[$i * 18 + $k]; if ($v -lt $lo[$k]) { $lo[$k] = $v }; if ($v -gt $hi[$k]) { $hi[$k] = $v } } }
for ($k = 0; $k -lt 18; $k++) { "    {0,-10} {1,12:N3} .. {2,12:N3}" -f $names[$k], $lo[$k], $hi[$k] }
$nan = 0; for ($i = 0; $i -lt $E.Length; $i++) { if ([double]::IsNaN($E[$i]) -or [double]::IsInfinity($E[$i])) { $nan++ } }
Rule ($nan -eq 0) "$nan values are not numbers"
Rule ($lo[0] -ge 0 -and $hi[0] -gt 5 -and $hi[0] -lt 120) ("speeds run from {0:N1} to {1:N1} m/s" -f $lo[0], $hi[0])
Rule ($lo[1] -ge 0 -and $hi[1] -le 1 -and $lo[2] -ge 0 -and $hi[2] -le 1) 'a pedal is outside 0..1'

$hasGrid = I32
$full = ($hi[4] -gt 0)      # a racing line carries every value; a pit lane only speed, gas and lateral g
if ($full) {
  # which way each corner turns, the step from the previous point, and the edges of the track
  $turns = 0; $turnOk = 0; $worstStep = 0.0; $worstFwd = 0.0; $worstGrade = 0.0; $worstNormal = 0.0; $signBad = 0; $worstCamber = 0.0
  for ($i = 0; $i -lt $m; $i++) {
    $a = ($i - 1 + $m) % $m; $b = ($i + 1) % $m; $r = $i * 18
    $dx = $px[$i] - $px[$a]; $dy = $py[$i] - $py[$a]; $dz = $pz[$i] - $pz[$a]
    $step = [Math]::Sqrt($dx * $dx + $dy * $dy + $dz * $dz)
    $worstStep = [Math]::Max($worstStep, [Math]::Abs($E[$r + 12] - $step))
    if ($step -gt 0) { $worstFwd = [Math]::Max($worstFwd, [Math]::Abs($E[$r + 13] - $dx / $step) + [Math]::Abs($E[$r + 15] - $dz / $step)) }
    $worstGrade = [Math]::Max($worstGrade, [Math]::Abs($E[$r + 17] - $E[$r + 14]))
    $nl = [Math]::Sqrt($E[$r + 9] * $E[$r + 9] + $E[$r + 10] * $E[$r + 10] + $E[$r + 11] * $E[$r + 11])
    $worstNormal = [Math]::Max($worstNormal, [Math]::Abs($nl - 1))
    $cross = $dz * ($px[$b] - $px[$i]) - $dx * ($pz[$b] - $pz[$i])
    if ([Math]::Abs($cross) -gt 0.02) { $turns++; if ([Math]::Sign($cross) -eq [Math]::Sign($E[$r + 8])) { $turnOk++ } }
    if ($E[$r + 3] -ne 0 -and [Math]::Abs($E[$r + 3]) -gt 0.05 -and [Math]::Sign($E[$r + 3]) -ne [Math]::Sign($E[$r + 8])) { $signBad++ }
    $cam = $E[$r + 8] * ($E[$r + 9] * $E[$r + 15] - $E[$r + 11] * $E[$r + 13])
    $worstCamber = [Math]::Max($worstCamber, [Math]::Abs($E[$r + 7] - $cam))
  }
  "  direction agrees with the turn at {0} of {1} clear corners points" -f $turnOk, $turns
  "  worst errors: step {0:N4} m, forward {1:N4}, grade {2:N5}, normal length {3:N5}, camber {4:N4}; lateral g against direction at {5} points" -f $worstStep, $worstFwd, $worstGrade, $worstNormal, $worstCamber, $signBad
  "  track width at the line: {0:N2} to {1:N2} m" -f (($lo[5] + $lo[6])), (($hi[5] + $hi[6]))
  Rule ($turns -eq 0 -or $turnOk / $turns -gt 0.97) "direction disagrees with the turn at $($turns - $turnOk) of $turns points"
  Rule ($worstStep -lt 0.5) ("the step from the previous point is out by {0:N3} m" -f $worstStep)
  Rule ($worstFwd -lt 0.01) ("forward is out by {0:N3}" -f $worstFwd)
  Rule ($worstGrade -lt 0.001) 'grade is not forward.y'
  Rule ($worstNormal -lt 0.01) 'a surface normal is not of length 1'
  Rule ($lo[10] -gt 0.5) 'a surface normal does not point up'
  Rule ($signBad -le $m * 0.03) "lateral g has the wrong sign at $signBad points"
  Rule ($lo[4] -gt 0) 'a radius is not positive'
  Rule ($lo[5] -ge 0 -and $lo[6] -ge 0) 'the line is outside the track somewhere'
  Rule (($lo[8] -eq -1 -or $lo[8] -eq 1) -and ($hi[8] -eq -1 -or $hi[8] -eq 1)) 'direction is not +1 or -1'
} else {
  '  only speed, gas and lateral g are filled in (a pit lane file)'
}

# ---- the grid
if ($hasGrid -eq 1) {
  $maxE = @((F32), (F32), (F32)); $minE = @((F32), (F32), (F32))
  $neigh = I32; $cell = F32; $nx = I32
  $cells = New-Object 'System.Collections.Generic.List[int[]]'
  $nz = 0; $ragged = 0
  for ($ix = 0; $ix -lt $nx; $ix++) {
    $cz = I32; if ($ix -eq 0) { $nz = $cz } elseif ($cz -ne $nz) { $ragged++ }
    for ($iz = 0; $iz -lt $cz; $iz++) { $c = I32; $ids = New-Object 'int[]' $c; for ($j = 0; $j -lt $c; $j++) { $ids[$j] = I32 }; $cells.Add($ids) }
  }
  "  grid: {0} x {1} cells of {2} m, {3} neighbours; from ({4:N1}, {5:N1}) to ({6:N1}, {7:N1})" -f $nx, $nz, $cell, $neigh, $minE[0], $minE[2], $maxE[0], $maxE[2]
  Rule ($ragged -eq 0) 'the columns of the grid differ in length'
  Rule ([Math]::Abs($minE[0] - ($minX - 350)) -lt 0.01 -and [Math]::Abs($maxE[0] - ($maxX + 350)) -lt 0.01 -and [Math]::Abs($minE[2] - ($minZ - 350)) -lt 0.01 -and [Math]::Abs($maxE[2] - ($maxZ + 350)) -lt 0.01) 'the grid is not the bounds of the points and 350 m'
  Rule ($nx -eq [Math]::Floor(($maxE[0] - $minE[0]) / $cell) -and $nz -eq [Math]::Floor(($maxE[2] - $minE[2]) / $cell)) "the grid is $nx x $nz cells for its size"
  Rule ($neigh -eq 10 -and $cell -eq 10) "the grid has $neigh neighbours and cells of $cell m"
  # a few cells: do they list the points nearest their middle, nearest first?
  $wrong = 0; $tested = 0
  foreach ($pick in @(@(0, 0), @(($nx - 1), ($nz - 1)), @([int]($nx / 2), [int]($nz / 2)), @([int]($nx / 3), [int]($nz * 2 / 3)), @([int]($nx * 3 / 4), [int]($nz / 4)), @([int]($nx / 2), [int]($nz / 3)))) {
    $ix = $pick[0]; $iz = $pick[1]; $ids = $cells[$ix * $nz + $iz]
    $qx = $minE[0] + ($ix + 0.5) * $cell; $qz = $minE[2] + ($iz + 0.5) * $cell
    $dist = New-Object 'double[]' $n
    for ($i = 0; $i -lt $n; $i++) { $dist[$i] = ($px[$i] - $qx) * ($px[$i] - $qx) + ($pz[$i] - $qz) * ($pz[$i] - $qz) }
    $sorted = [double[]]$dist.Clone(); [Array]::Sort($sorted)
    for ($j = 0; $j -lt $ids.Length; $j++) { $tested++; if ([Math]::Abs([Math]::Sqrt($dist[$ids[$j]]) - [Math]::Sqrt($sorted[$j])) -gt 0.01) { $wrong++ } }
  }
  "  {0} of {1} grid entries tested are the nearest points to the middle of their cell, nearest first" -f ($tested - $wrong), $tested
  Rule ($wrong -eq 0) "$wrong of $tested grid entries are not the nearest points"
} else {
  "  no grid (the file ends with $hasGrid)"
}
$left = $bytes.Length - $script:o
"  bytes left unread: $left"
Rule ($left -eq 0) "$left bytes are left over at the end"

if ($problems.Count) { ''; $problems | ForEach-Object { "PROBLEM: $_" }; if ($Check) { exit 1 } }
elseif ($Check) { ''; 'All checks passed.' }
