# PowerShell 7, Windows. The private key never leaves the signing machine.
[CmdletBinding()]
param([switch]$InitKey)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Requires Windows DPAPI and PowerShell 7.' }
$homeDir = Join-Path $env:USERPROFILE '.android\hermes-ld-release'
$store = Join-Path $homeDir 'release.p12'
$protected = Join-Path $homeDir 'release.dpapi'
$tools = if ($env:ANDROID_BUILD_TOOLS) { $env:ANDROID_BUILD_TOOLS } else { '34.0.0' }
$jar = Join-Path $env:ANDROID_HOME "build-tools\$tools\lib\apksigner.jar"
$java = Join-Path $env:JAVA_HOME 'bin\java.exe'
$keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
$unsigned = Join-Path $PSScriptRoot 'build\unsigned.apk'
$apk = Join-Path $PSScriptRoot 'build\Hermes-LD-Android.apk'
foreach ($file in @($jar, $java, $keytool, $unsigned)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing $file" }
}
try {
    if ($InitKey) {
        if (Test-Path -LiteralPath $homeDir) { throw 'Signing directory already exists. Do not rotate the release key.' }
        $dir = New-Item -ItemType Directory -Path $homeDir
        $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl = [System.Security.AccessControl.DirectorySecurity]::new()
        $acl.SetAccessRuleProtection($true, $false)
        $acl.SetOwner($sid)
        $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
            $sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
        Set-Acl -LiteralPath $dir.FullName -AclObject $acl
        $env:LD_ANDROID_PASSWORD = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        ConvertTo-SecureString $env:LD_ANDROID_PASSWORD -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $protected
        & $keytool -genkeypair -alias hermes-ld -storetype PKCS12 -keystore $store -keyalg RSA -keysize 3072 -validity 10950 -dname 'CN=Hermes LD, O=LastDreamTeam' -storepass:env LD_ANDROID_PASSWORD -keypass:env LD_ANDROID_PASSWORD
        if ($LASTEXITCODE) { throw 'Key generation failed' }
    }
    $secret = Get-Content -LiteralPath $protected | ConvertTo-SecureString
    $env:LD_ANDROID_PASSWORD = [Net.NetworkCredential]::new('', $secret).Password
    & $java -jar $jar sign --ks $store --ks-key-alias hermes-ld --ks-pass env:LD_ANDROID_PASSWORD --v4-signing-enabled false --out $apk $unsigned
    if ($LASTEXITCODE) { throw 'APK signing failed' }
    & $java -jar $jar verify --verbose --print-certs $apk
    if ($LASTEXITCODE) { throw 'APK verification failed' }
} finally {
    Remove-Item Env:LD_ANDROID_PASSWORD -ErrorAction SilentlyContinue
}
