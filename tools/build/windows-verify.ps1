# THE LAST ECHO — Windows verification and packaging, one command.
#
#   pnpm windows:verify
#
# Runs every check that can run without a GPU, then builds the Tauri installer,
# then runs the 10-minute benchmark on this machine's GPU and writes the report.
# Nothing here can run on Linux: the Tauri bundle needs WebView2 headers and the
# benchmark needs a real GPU.

$ErrorActionPreference = "Stop"

function Step($name) {
    Write-Host ""
    Write-Host "=== $name ===" -ForegroundColor Cyan
}

Step "Toolchain"
node --version
pnpm --version
cargo --version

Step "Install (frozen lockfile)"
pnpm install --frozen-lockfile

Step "Verify: typecheck, tests, data, licences, glTF"
pnpm verify

Step "Build runtime"
pnpm build

Step "Build Windows installer (Tauri)"
pnpm --filter @echo/desktop tauri:build

Step "Benchmark on this machine (10 minutes, 1280x720)"
pnpm bench --duration-ms 600000

Write-Host ""
Write-Host "Done." -ForegroundColor Green
Write-Host "Installer:  apps\desktop\src-tauri\target\release\bundle\"
Write-Host "Benchmark:  reports\benchmark-*.json"
Write-Host ""
Write-Host "Check the report's environment.hardwareGpu and qualification block before"
Write-Host "quoting any number: a software-rendered capture is not a performance result."
