# 生成发安装包要用的签名密钥，只用跑一次：
#   powershell -ExecutionPolicy Bypass -File scripts\release\make-signing-keys.ps1
# 想换个地方存：在后面加 -Folder E:\某个目录
param([string]$Folder = (Join-Path $HOME "zday-signing-keys"))

$ErrorActionPreference = "Stop"
# Windows 自带的 PowerShell 往别的程序传字时可能在开头塞看不见的字符，密钥和密码只有英文和数字
$OutputEncoding = New-Object System.Text.ASCIIEncoding
$Repository = "zho-run/zday"
$Root = (Get-Item (Join-Path $PSScriptRoot "..\..")).FullName
$Config = Join-Path $Root "apps\desktop\src-tauri\tauri.conf.json"
$Placeholder = "REPLACE_WITH_UPDATER_PUBKEY"
# 直接用 node 跑，不走 pnpm exec：它失败时会把整条命令连密码一起印出来
$Tauri = Join-Path $Root "apps\desktop\node_modules\@tauri-apps\cli\tauri.js"

function Stop-Script($message) {
  Write-Host ""
  Write-Host $message -ForegroundColor Red
  exit 1
}
function Assert-Command($name, $howToGet) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
    Stop-Script "这台电脑上没有 $name。$howToGet`n装好后关掉这个窗口，重新打开再跑一次。"
  }
}
function New-Password {
  $bytes = New-Object byte[] 24
  $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $random.GetBytes($bytes)
  $random.Dispose()
  -join ($bytes | ForEach-Object { $_.ToString("x2") })
}
function Set-RepoSecret($name, $value) {
  # 从标准输入给，不上命令行
  $value | gh secret set $name -R $Repository
  if ($LASTEXITCODE -ne 0) {
    Stop-Script "$name 没写进 GitHub 仓库。看看网络，然后删掉文件夹 $Folder ，再跑一次（还没发过版，删了不要紧）。"
  }
}

# 先把缺什么查清楚，查完之前什么都不生成
Assert-Command "keytool" "它在 Java 开发包（JDK）里：运行 winget install EclipseAdoptium.Temurin.21.JDK ，或到 https://adoptium.net 下载。"
Assert-Command "gh" "它是 GitHub 的命令行工具：运行 winget install GitHub.cli ，或到 https://cli.github.com 下载。"
Assert-Command "node" "到 https://nodejs.org 下载安装 Node.js 22。"
Assert-Command "pnpm" "装好 Node.js 后运行 corepack enable 。"
if (-not (Test-Path $Tauri)) { Stop-Script "还没装 Tauri 命令。在 $Root 里运行 pnpm install ，再跑一次。" }

$Folder = [System.IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Folder))
if (($Folder.TrimEnd("\") + "\").StartsWith($Root.TrimEnd("\") + "\", [System.StringComparison]::OrdinalIgnoreCase)) {
  Stop-Script "密钥不能放在代码仓库里（推上去就收不回）。换一个仓库外面的文件夹。"
}
if ((Test-Path $Folder) -and (Get-ChildItem $Folder -File | Where-Object { $_.Name -eq "signing-passwords.txt" -or $_.Name -match "\.(keystore|jks|key|pub)$" })) {
  Stop-Script "$Folder 里已经有密钥了，不会覆盖。要是这就是以前生成的那一套，留好它，不用再跑。"
}
if (-not [System.IO.File]::ReadAllText($Config).Contains($Placeholder)) {
  Stop-Script "公钥已经填过了，说明密钥生成过。换新密钥的话，装过的 App 就再也覆盖不了，所以到这里停下。"
}

gh auth status | Out-Null
if ($LASTEXITCODE -ne 0) { Stop-Script "还没登录 GitHub。运行 gh auth login ，照提示登录，再跑一次。" }
$secrets = gh secret list -R $Repository
if ($LASTEXITCODE -ne 0) { Stop-Script "看不到仓库 $Repository 的设置。确认登录的是仓库主人的账号（gh auth login）。" }
if ($secrets -match "^ANDROID_KEYSTORE_BASE64\b") {
  Stop-Script "仓库里已经有签名密钥了。换新的话，装过的 App 就再也覆盖不了，所以到这里停下。原来那一套在生成时的文件夹里。"
}

New-Item -ItemType Directory -Force $Folder | Out-Null
$keystore = Join-Path $Folder "zday-release.keystore"
$updaterKey = Join-Path $Folder "tauri-updater.key"
$keystorePassword = New-Password
$updaterPassword = New-Password
# 密码先落盘再生成密钥：反过来的话，中途断掉会留下一把不知道密码的钥匙
Set-Content -Path (Join-Path $Folder "signing-passwords.txt") -Encoding UTF8 -Value @(
  "安卓密钥（zday-release.keystore，别名 zday）的密码：$keystorePassword",
  "电脑版更新密钥（tauri-updater.key）的密码：$updaterPassword"
)

$env:ZDAY_KEYSTORE_PASSWORD = $keystorePassword
keytool -genkeypair -keystore $keystore -storetype PKCS12 -alias zday -keyalg RSA -keysize 2048 `
  -validity 36500 -dname "CN=zday" "-storepass:env" ZDAY_KEYSTORE_PASSWORD
$keytoolExit = $LASTEXITCODE
Remove-Item Env:ZDAY_KEYSTORE_PASSWORD
if ($keytoolExit -ne 0) { Stop-Script "安卓密钥没生成成功。删掉文件夹 $Folder ，再跑一次。" }

node $Tauri signer generate --ci -p $updaterPassword -w $updaterKey
if ($LASTEXITCODE -ne 0) { Stop-Script "电脑版更新密钥没生成成功。删掉文件夹 $Folder ，再跑一次。" }

Set-RepoSecret "TAURI_SIGNING_PRIVATE_KEY" ([System.IO.File]::ReadAllText($updaterKey))
Set-RepoSecret "TAURI_SIGNING_PRIVATE_KEY_PASSWORD" $updaterPassword
Set-RepoSecret "ANDROID_KEYSTORE_PASSWORD" $keystorePassword
# 这一项放最后：上面靠它判断「以前是不是配完过」，中途失败时还能重来
Set-RepoSecret "ANDROID_KEYSTORE_BASE64" ([Convert]::ToBase64String([System.IO.File]::ReadAllBytes($keystore)))

$publicKey = [System.IO.File]::ReadAllText("$updaterKey.pub").Trim()
$text = [System.IO.File]::ReadAllText($Config).Replace($Placeholder, $publicKey)
[System.IO.File]::WriteAllText($Config, $text, (New-Object System.Text.UTF8Encoding($false)))

Write-Host ""
Write-Host "做好了。还有两件事：" -ForegroundColor Green
Write-Host "1. 备份这个文件夹：$Folder"
Write-Host "   丢了就再也发不了能覆盖安装的新版（只能卸掉重装）。别发给别人，别放进代码仓库。" -ForegroundColor Yellow
Write-Host "2. 把改过的 apps\desktop\src-tauri\tauri.conf.json 提交并推到 GitHub（不会的话让帮你写代码的人做）。"
