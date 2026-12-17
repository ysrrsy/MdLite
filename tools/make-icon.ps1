# Generates host\app.ico (multi-size, PNG entries): rounded square with "M" and a down arrow.
Add-Type -AssemblyName System.Drawing
$out = Join-Path $PSScriptRoot '..\host\app.ico'
$sizes = 16, 24, 32, 48, 64, 256

function Draw([int]$s) {
    $bmp = New-Object System.Drawing.Bitmap $s, $s
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $r = [Math]::Max(2, [int]($s * 0.22))
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $w = $s - 1
    $path.AddArc(0, 0, $r * 2, $r * 2, 180, 90)
    $path.AddArc($w - $r * 2, 0, $r * 2, $r * 2, 270, 90)
    $path.AddArc($w - $r * 2, $w - $r * 2, $r * 2, $r * 2, 0, 90)
    $path.AddArc(0, $w - $r * 2, $r * 2, $r * 2, 90, 90)
    $path.CloseFigure()
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point 0, $s), ([System.Drawing.Color]::FromArgb(255, 108, 108, 230)), ([System.Drawing.Color]::FromArgb(255, 72, 72, 200))
    $g.FillPath($brush, $path)

    $white = [System.Drawing.Brushes]::White
    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), ([Math]::Max(1.2, $s * 0.085))
    $pen.LineJoin = 'Round'; $pen.StartCap = 'Round'; $pen.EndCap = 'Round'
    # "M"
    $l = $s * 0.18; $t = $s * 0.30; $b = $s * 0.70; $mr = $s * 0.56
    $pts = @(
        (New-Object System.Drawing.PointF $l, $b),
        (New-Object System.Drawing.PointF $l, $t),
        (New-Object System.Drawing.PointF (($l + $mr) / 2), ($t + ($b - $t) * 0.45)),
        (New-Object System.Drawing.PointF $mr, $t),
        (New-Object System.Drawing.PointF $mr, $b)
    )
    $g.DrawLines($pen, $pts)
    # down arrow
    $ax = $s * 0.76
    $g.DrawLine($pen, $ax, $t, $ax, $b - $s * 0.16)
    $tri = @(
        (New-Object System.Drawing.PointF ($ax - $s * 0.11), ($b - $s * 0.14)),
        (New-Object System.Drawing.PointF ($ax + $s * 0.11), ($b - $s * 0.14)),
        (New-Object System.Drawing.PointF $ax, ($b + $s * 0.02))
    )
    $g.FillPolygon($white, $tri)
    $g.Dispose()
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    return , $ms.ToArray()
}

$images = foreach ($s in $sizes) { , (Draw $s) }
$fs = [System.IO.File]::Create($out)
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $s = $sizes[$i]; $data = $images[$i]
    $dim = if ($s -ge 256) { 0 } else { $s }
    $bw.Write([byte]$dim); $bw.Write([byte]$dim); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([UInt16]1); $bw.Write([UInt16]32)
    $bw.Write([UInt32]$data.Length); $bw.Write([UInt32]$offset)
    $offset += $data.Length
}
foreach ($data in $images) { $bw.Write($data) }
$bw.Close()
Write-Host "Wrote $out"
