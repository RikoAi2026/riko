# ─────────────────────────────────────────────────────────────────────────
# setup-local.ps1 — stand up riko-ux-prototype for LOCAL dev on this Windows box.
#
# What it does (idempotent — safe to re-run):
#   1. Copies AWS CLI creds  (Desktop\AWS\aws\.aws\*)         -> %USERPROFILE%\.aws\
#   2. Copies the EC2 SSH key (Desktop\AWS\riko-proto-key)    -> %USERPROFILE%\.ssh\
#   3. Copies the nginx basic-auth pass (deploy-only)         -> .ec2-deploy\.basic-auth-pass
#   4. Runs `npm install`
#
# .env.local is already created at the project root by Claude — not touched here.
#
# Run from the project root in PowerShell:
#   cd C:\Users\marke\OneDrive\Desktop\riko-ux-prototype
#   powershell -ExecutionPolicy Bypass -File .\setup-local.ps1
# Then: npm run dev   ->  http://localhost:3000
# ─────────────────────────────────────────────────────────────────────────

$ErrorActionPreference = "Stop"
$AwsSrc  = "C:\Users\marke\OneDrive\Desktop\AWS"
$Home_   = $env:USERPROFILE
$Proj    = $PSScriptRoot

Write-Host "== 1/4  AWS CLI credentials ->  $Home_\.aws" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path "$Home_\.aws" | Out-Null
Copy-Item "$AwsSrc\aws\.aws\credentials" "$Home_\.aws\credentials" -Force
Copy-Item "$AwsSrc\aws\.aws\config"      "$Home_\.aws\config"      -Force

Write-Host "== 2/4  EC2 SSH key ->  $Home_\.ssh" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path "$Home_\.ssh" | Out-Null
Copy-Item "$AwsSrc\riko-proto-key\riko-proto-key.pem" "$Home_\.ssh\riko-proto-key.pem" -Force
# Tighten ACL so OpenSSH accepts the key (owner-only read).
icacls "$Home_\.ssh\riko-proto-key.pem" /inheritance:r /grant:r "$($env:USERNAME):R" | Out-Null

Write-Host "== 3/4  nginx basic-auth pass (deploy-only) ->  .ec2-deploy" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path "$Proj\.ec2-deploy" | Out-Null
Copy-Item "$AwsSrc\basic-auth-pass\.basic-auth-pass" "$Proj\.ec2-deploy\.basic-auth-pass" -Force

Write-Host "== 4/4  npm install" -ForegroundColor Cyan
Push-Location $Proj
npm install
Pop-Location

Write-Host ""
Write-Host "Done. Verify AWS:  aws sts get-caller-identity --output text" -ForegroundColor Green
Write-Host "Start the app:     npm run dev   ->  http://localhost:3000" -ForegroundColor Green
