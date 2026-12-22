# Auto-instalador y actualizador de "lit-nx" para Windows (sin permisos de administrador).
# Instala en %LOCALAPPDATA%\lit-nx\bin y actualiza la variable PATH a nivel de USUARIO.
# Apunta siempre a la ultima release en https://github.com/DevToolsCli/lit-nx-devlayer/releases/latest
#
# Uso en PowerShell:
#   irm https://devtoolscli.github.io/lit-nx-devlayer/install.ps1 | iex
#
# Uso con curl.exe:
#   curl.exe -fsSL https://devtoolscli.github.io/lit-nx-devlayer/install.ps1 | powershell -NoProfile -ExecutionPolicy Bypass -Command -
#
# Opciones por variables de entorno (al usar "| iex"):
#   $env:LIT_NX_FORCE="1"                # Reinstalar aunque ya este en la ultima version
#   $env:LIT_NX_UNINSTALL="1"            # Desinstalar lit-nx y limpiar PATH de usuario
#   $env:LIT_NX_VSCODE_PROFILE="mi-perfil" # Perfil de VS Code destino para sincronizar la extension

param(
    [switch]$Force,
    [switch]$Uninstall,
    [string]$InstallDir = "",
    [Alias('Profile')]
    [string]$EditorProfile = ""
)

$ErrorActionPreference = "Stop"

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
} catch {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}

$RepoSlug = "DevToolsCli/lit-nx-devlayer"
$AssetName = "lit-nx.exe"

if (-not $Force -and ($env:LIT_NX_FORCE -eq "1" -or $env:LIT_NX_FORCE -eq "true")) { $Force = $true }
if (-not $Uninstall -and ($env:LIT_NX_UNINSTALL -eq "1" -or $env:LIT_NX_UNINSTALL -eq "true")) { $Uninstall = $true }
if ([string]::IsNullOrWhiteSpace($EditorProfile)) {
    if (-not [string]::IsNullOrWhiteSpace($env:LIT_NX_VSCODE_PROFILE)) {
        $EditorProfile = $env:LIT_NX_VSCODE_PROFILE.Trim()
    } elseif (-not [string]::IsNullOrWhiteSpace($env:VSCODE_PROFILE)) {
        $EditorProfile = $env:VSCODE_PROFILE.Trim()
    }
}

if ([string]::IsNullOrWhiteSpace($InstallDir)) {
    if (-not [string]::IsNullOrWhiteSpace($env:LIT_NX_INSTALL_DIR)) {
        $InstallDir = $env:LIT_NX_INSTALL_DIR
    } else {
        $localBase = if ($env:LOCALAPPDATA) { $env:LOCALAPPDATA } else { Join-Path $HOME "AppData\Local" }
        $InstallDir = Join-Path $localBase "lit-nx\bin"
    }
}

$BinDest = Join-Path $InstallDir $AssetName

function Normalize-Version([string]$Raw) {
    if ([string]::IsNullOrWhiteSpace($Raw)) { return "" }
    $clean = $Raw.Trim()
    if ($clean.StartsWith("v") -or $clean.StartsWith("V")) { $clean = $clean.Substring(1) }
    return ($clean -split "\s+")[0]
}

function Add-UserPath([string]$Dir) {
    $normTarget = $Dir.TrimEnd('\')
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $entries = @()
    if (-not [string]::IsNullOrWhiteSpace($userPath)) {
        $entries = $userPath -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    }
    $alreadyInUser = $false
    foreach ($e in $entries) {
        if ($e.Trim().TrimEnd('\').Equals($normTarget, [System.StringComparison]::OrdinalIgnoreCase)) {
            $alreadyInUser = $true
            break
        }
    }
    if (-not $alreadyInUser) {
        $nextPath = if ($entries.Count -gt 0) { ($entries + $normTarget) -join ';' } else { $normTarget }
        [Environment]::SetEnvironmentVariable("Path", $nextPath, "User")
        Write-Host "✓ PATH de usuario actualizado (sin permisos de administrador): $normTarget" -ForegroundColor Green
    }

    $sessionEntries = ($env:Path -split ';') | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    $inSession = $false
    foreach ($e in $sessionEntries) {
        if ($e.Trim().TrimEnd('\').Equals($normTarget, [System.StringComparison]::OrdinalIgnoreCase)) {
            $inSession = $true
            break
        }
    }
    if (-not $inSession) {
        $env:Path = "$normTarget;$env:Path"
    }
}

function Remove-UserPath([string]$Dir) {
    $normTarget = $Dir.TrimEnd('\')
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if ([string]::IsNullOrWhiteSpace($userPath)) { return }
    $entries = $userPath -split ';' | Where-Object {
        -not [string]::IsNullOrWhiteSpace($_) -and
        -not $_.Trim().TrimEnd('\').Equals($normTarget, [System.StringComparison]::OrdinalIgnoreCase)
    }
    [Environment]::SetEnvironmentVariable("Path", ($entries -join ';'), "User")
}

if ($Uninstall) {
    if (Test-Path $BinDest) {
        Remove-Item -Force $BinDest
        Write-Host "✓ lit-nx desinstalado de $BinDest" -ForegroundColor Green
    } else {
        Write-Host "ℹ lit-nx no estaba instalado en $BinDest" -ForegroundColor Yellow
    }
    Remove-UserPath $InstallDir
    Write-Host "✓ Ruta removida del PATH de usuario." -ForegroundColor Green
    return
}

Write-Host "→ Consultando la ultima release de $RepoSlug..." -ForegroundColor Cyan
$LatestTag = ""
try {
    $req = [System.Net.HttpWebRequest]::Create("https://github.com/$RepoSlug/releases/latest")
    $req.AllowAutoRedirect = $true
    $req.UserAgent = "lit-nx-installer"
    $resp = $req.GetResponse()
    $finalUri = $resp.ResponseUri.AbsoluteUri
    $resp.Close()
    if ($finalUri -match "/releases/tag/([^/?#]+)") {
        $LatestTag = $Matches[1]
    }
} catch {
    try {
        $api = Invoke-RestMethod -Uri "https://api.github.com/repos/$RepoSlug/releases/latest" -Headers @{ "User-Agent" = "lit-nx-installer" }
        if ($api.tag_name) { $LatestTag = [string]$api.tag_name }
    } catch {
        $LatestTag = ""
    }
}

$LatestVer = Normalize-Version $LatestTag
$DownloadUrl = if ($LatestTag) {
    "https://github.com/$RepoSlug/releases/download/$LatestTag/$AssetName"
} else {
    "https://github.com/$RepoSlug/releases/latest/download/$AssetName"
}

$Mode = "install"
$InstalledVer = ""
if (Test-Path $BinDest) {
    $Mode = "update"
    try {
        $rawVer = (& $BinDest --version 2>$null | Out-String)
        $InstalledVer = Normalize-Version $rawVer
    } catch {
        $InstalledVer = ""
    }
}

if ($Mode -eq "update" -and -not $Force -and $InstalledVer -and $LatestVer -and ($InstalledVer -eq $LatestVer)) {
    Write-Host "✓ lit-nx v$InstalledVer ya esta instalado y actualizado en $BinDest." -ForegroundColor Green
    Add-UserPath $InstallDir
    return
}

if (-not (Test-Path $InstallDir)) {
    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
}

$TmpFile = Join-Path $InstallDir ".lit-nx.tmp.$([guid]::NewGuid().ToString('N')).exe"

try {
    if ($Mode -eq "update") {
        $verInfo = if ($InstalledVer) { "v$InstalledVer → $LatestTag" } else { "→ $LatestTag" }
        Write-Host "↻ Actualizando lit-nx ($verInfo)..." -ForegroundColor Cyan
    } else {
        $label = if ($LatestTag) { $LatestTag } else { "latest" }
        Write-Host "↓ Instalando lit-nx $label en $BinDest..." -ForegroundColor Cyan
    }

    if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
        & curl.exe -fL --progress-bar $DownloadUrl -o $TmpFile
        if ($LASTEXITCODE -ne 0) { throw "curl.exe fallo al descargar $DownloadUrl" }
    } else {
        Invoke-WebRequest -Uri $DownloadUrl -OutFile $TmpFile -UseBasicParsing
    }

    if (-not (Test-Path $TmpFile) -or (Get-Item $TmpFile).Length -lt 1024) {
        throw "El archivo descargado esta vacio o incompleto."
    }

    # Verificar cabecera PE ('MZ') para evitar guardar paginas HTML de error
    $header = [System.IO.File]::ReadAllBytes($TmpFile)[0..1]
    if ($header[0] -ne 0x4D -or $header[1] -ne 0x5A) {
        throw "El archivo descargado no parece un ejecutable Windows valido."
    }

    Move-Item -Force $TmpFile $BinDest
} finally {
    if (Test-Path $TmpFile) { Remove-Item -Force $TmpFile -ErrorAction SilentlyContinue }
}

$FinalVer = ""
try {
    $FinalVer = Normalize-Version (& $BinDest --version 2>$null | Out-String)
} catch {
    $FinalVer = $LatestVer
}

if ($Mode -eq "update") {
    $diff = if ($InstalledVer) { " (v$InstalledVer → v$FinalVer)" } else { "" }
    Write-Host "✓ lit-nx actualizado correctamente$diff en $BinDest" -ForegroundColor Green
} else {
    Write-Host "✓ lit-nx v$FinalVer instalado correctamente en $BinDest" -ForegroundColor Green
}

try {
    $vsArgs = @("vscode", "install")
    if (-not [string]::IsNullOrWhiteSpace($EditorProfile)) {
        $vsArgs += @("--profile", $EditorProfile)
    }
    & $BinDest @vsArgs *> $null
    if ($LASTEXITCODE -eq 0) {
        $profileMsg = if (-not [string]::IsNullOrWhiteSpace($EditorProfile)) { " (perfil: $EditorProfile)" } else { "" }
        Write-Host "✓ Extension de VS Code sincronizada$profileMsg." -ForegroundColor Green
    }
} catch {
    # VS Code opcional
}

Add-UserPath $InstallDir
Write-Host "→ Listo. Prueba ejecutando: lit-nx" -ForegroundColor Cyan
