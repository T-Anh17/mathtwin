param([string]$Python = 'C:\Users\arthur.anh\AppData\Local\Programs\Python\Python311\python.exe')
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'env.ps1')
$venv = Join-Path $env:MATHTWIN_TRAIN_ROOT 'venv'
if (-not (Test-Path (Join-Path $venv 'Scripts\python.exe'))) {
    & $Python -I -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw 'venv creation failed' }
}
$trainPython = Join-Path $venv 'Scripts\python.exe'
& $trainPython -I -m pip install --timeout 120 -r (Join-Path $PSScriptRoot 'requirements.txt') --extra-index-url https://download.pytorch.org/whl/cu121
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed' }
& $trainPython -I (Join-Path $PSScriptRoot 'fetch.py')
if ($LASTEXITCODE -ne 0) { throw 'Pinned model download failed' }
& $trainPython -I -m pip freeze | Set-Content -Encoding UTF8 (Join-Path $env:MATHTWIN_TRAIN_ROOT 'logs\environment.txt')
