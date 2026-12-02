param([string]$TrainRoot = 'D:\work_place\mathtwin-train')
if ([IO.Path]::GetPathRoot([IO.Path]::GetFullPath($TrainRoot)) -ne 'D:\') { throw 'Training files must stay on D:.' }
$env:MATHTWIN_TRAIN_ROOT = $TrainRoot
$env:HF_HOME = Join-Path $TrainRoot 'cache\huggingface'
$env:TORCH_HOME = Join-Path $TrainRoot 'cache\torch'
$env:PIP_CACHE_DIR = Join-Path $TrainRoot 'cache\pip'
$env:npm_config_cache = Join-Path $TrainRoot 'cache\npm'
$env:TEMP = Join-Path $TrainRoot 'tmp'
$env:TMP = $env:TEMP
$env:PYTHONPYCACHEPREFIX = Join-Path $TrainRoot 'cache\pycache'
$env:HF_HUB_DISABLE_TELEMETRY = '1'
$env:HF_HUB_OFFLINE = '1'
$env:WANDB_MODE = 'disabled'
foreach ($directory in @($env:HF_HOME, $env:TORCH_HOME, $env:PIP_CACHE_DIR, $env:npm_config_cache, $env:TEMP, $env:PYTHONPYCACHEPREFIX, (Join-Path $TrainRoot 'logs'))) {
    New-Item -ItemType Directory -Force -Path $directory -ErrorAction Stop | Out-Null
}
