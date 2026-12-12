# Draws the app icon (a small circuit with a chequered start line on a dark tile) and writes
# icon.png and icon.ico next to this script. Run it again only if you want to change the icon.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-IconBitmap([int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $k = $size / 256.0

  # rounded tile
  $r = 52 * $k; $d = 2 * $r; $m = 6 * $k; $w = $size - 2 * $m
  $tile = New-Object System.Drawing.Drawing2D.GraphicsPath
  $tile.AddArc($m, $m, $d, $d, 180, 90)
  $tile.AddArc($m + $w - $d, $m, $d, $d, 270, 90)
  $tile.AddArc($m + $w - $d, $m + $w - $d, $d, $d, 0, 90)
  $tile.AddArc($m, $m + $w - $d, $d, $d, 90, 90)
  $tile.CloseFigure()
  $bg = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 34, 60, 42))
  $g.FillPath($bg, $tile)

  # the circuit: a closed curve through a few points, drawn as kerb-red edge, then tarmac on top
  $pts = @(
    (New-Object System.Drawing.PointF([single](58 * $k), [single](92 * $k))),
    (New-Object System.Drawing.PointF([single](128 * $k), [single](58 * $k))),
    (New-Object System.Drawing.PointF([single](200 * $k), [single](86 * $k))),
    (New-Object System.Drawing.PointF([single](188 * $k), [single](150 * $k))),
    (New-Object System.Drawing.PointF([single](136 * $k), [single](146 * $k))),
    (New-Object System.Drawing.PointF([single](118 * $k), [single](196 * $k))),
    (New-Object System.Drawing.PointF([single](62 * $k), [single](178 * $k)))
  )
  $edge = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 236, 236, 232), [single](34 * $k))
  $edge.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $road = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 58, 60, 66), [single](24 * $k))
  $road.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $g.DrawClosedCurve($edge, $pts, [single]0.55, [System.Drawing.Drawing2D.FillMode]::Alternate)
  $g.DrawClosedCurve($road, $pts, [single]0.55, [System.Drawing.Drawing2D.FillMode]::Alternate)

  # start line across the top straight
  if ($size -ge 32) {
    $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 245, 245, 245))
    $red = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 214, 60, 48))
    $g.FillRectangle($white, [single](118 * $k), [single](46 * $k), [single](9 * $k), [single](26 * $k))
    $g.FillRectangle($red, [single](118 * $k), [single](46 * $k), [single](9 * $k), [single](6.5 * $k))
    $g.FillRectangle($red, [single](118 * $k), [single](59 * $k), [single](9 * $k), [single](6.5 * $k))
  }
  $g.Dispose()
  return $bmp
}

function Get-PngBytes($bmp) {
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  return ,$ms.ToArray()
}

$here = $PSScriptRoot
$big = New-IconBitmap 256
$big.Save((Join-Path $here 'icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)

# .ico holding PNG-encoded frames at the sizes Windows asks for
$sizes = 256, 64, 48, 32, 24, 16
$frames = foreach ($n in $sizes) { ,(Get-PngBytes (New-IconBitmap $n)) }
$out = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($out)
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $n = $sizes[$i]; $len = $frames[$i].Length
  $dim = if ($n -ge 256) { 0 } else { $n }
  $bw.Write([byte]$dim); $bw.Write([byte]$dim); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]$len); $bw.Write([uint32]$offset)
  $offset += $len
}
foreach ($f in $frames) { $bw.Write($f) }
$bw.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $here 'icon.ico'), $out.ToArray())
Write-Host "Wrote icon.png and icon.ico in $here"
