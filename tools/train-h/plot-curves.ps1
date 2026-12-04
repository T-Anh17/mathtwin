param([string]$RunDirectory)
$ErrorActionPreference = 'Stop'
$resolvedRun = [IO.Path]::GetFullPath($RunDirectory)
$allowedRoot = 'D:\work_place\mathtwin-train\lo-8.3\'
if (-not $resolvedRun.StartsWith($allowedRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Curves must stay in the training directory.' }
Add-Type -AssemblyName System.Windows.Forms.DataVisualization
Add-Type -AssemblyName System.Drawing
$history = Get-Content -LiteralPath (Join-Path $resolvedRun 'history.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$chart = New-Object System.Windows.Forms.DataVisualization.Charting.Chart
try {
    $chart.Width = 1100
    $chart.Height = 650
    $chart.BackColor = [Drawing.Color]::White
    $chart.Titles.Add('Fine-tune h: training loss and validation CER') | Out-Null
    foreach ($metric in @('trainLoss', 'cer')) {
        $area = New-Object System.Windows.Forms.DataVisualization.Charting.ChartArea($metric)
        $area.AxisX.Title = 'Epoch'
        $area.AxisX.Interval = 1
        $area.AxisY.Title = $(if ($metric -eq 'cer') { 'Val-dev CER (%)' } else { 'Training cross entropy (token mean)' })
        $area.AxisY.IsStartedFromZero = $false
        $area.AxisX.MajorGrid.LineColor = [Drawing.Color]::LightGray
        $area.AxisY.MajorGrid.LineColor = [Drawing.Color]::LightGray
        $chart.ChartAreas.Add($area)
        $series = New-Object System.Windows.Forms.DataVisualization.Charting.Series($metric)
        $series.ChartArea = $metric
        $series.ChartType = 'Line'
        $series.MarkerStyle = 'Circle'
        $series.MarkerSize = 7
        $series.BorderWidth = 3
        $series.Color = $(if ($metric -eq 'cer') { [Drawing.Color]::FromArgb(22, 112, 77) } else { [Drawing.Color]::FromArgb(38, 90, 185) })
        foreach ($row in $history) {
            if ($null -ne $row.$metric) {
                $value = [double]$row.$metric
                if ($metric -eq 'cer') { $value *= 100 }
                $series.Points.AddXY([int]$row.epoch, $value) | Out-Null
            }
        }
        $chart.Series.Add($series)
    }
    $chart.SaveImage((Join-Path $resolvedRun 'curves.png'), 'Png')
    $history | Select-Object epoch, trainLoss, cer, trainSeconds, elapsedSeconds, optimizerUpdates, ampSkippedUpdates, fp32ForwardRetries | Export-Csv -LiteralPath (Join-Path $resolvedRun 'curves.csv') -NoTypeInformation -Encoding UTF8
} finally { $chart.Dispose() }
