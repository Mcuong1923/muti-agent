$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if ($args.Count -gt 0) {
  Write-Error 'Dùng .\start.ps1 không có tham số. Dừng phiên cũ thủ công trước khi khởi động lại.'
  exit 1
}
if (-not (Get-Command node -ErrorAction SilentlyContinue) -or -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  Write-Error 'Cần cài Node.js 20.9 trở lên (khuyến nghị Node 24) và npm trên PATH.'
  exit 1
}
if (-not $env:OFFICE_DIST_DIR) { $env:OFFICE_DIST_DIR = '.next-hypexus' }
if (-not (Test-Path 'node_modules' -PathType Container)) {
  & npm.cmd install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
$buildId = Join-Path $env:OFFICE_DIST_DIR 'BUILD_ID'
if (-not (Test-Path $buildId -PathType Leaf) -or (Get-Item $buildId).Length -eq 0) {
  & npm.cmd run build -- --webpack
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
$port = if ($env:OFFICE_PORT) { $env:OFFICE_PORT } else { '4320' }
Write-Host "Hypexus: http://localhost:$port/hq"
& npm.cmd start
exit $LASTEXITCODE
