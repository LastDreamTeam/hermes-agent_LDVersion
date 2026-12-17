# Windows x64 安装包

从干净的 `main_ld` 发布提交构建。安装器使用简体中文，按当前用户安装，首次可选择空目录，更新沿用原位置。请先退出 Hermes。已有 ZIP 用户可选择新目录，原目录保留。安装器不修改账号、网关配置或会话，卸载只清理清单中的程序文件、快捷方式和安装记录。桌面客户端采用 bootstrap 包，首次启动需要联网。

## 构建

在 Windows 上准备桌面项目依赖和 [NSIS 3.13](https://sourceforge.net/projects/nsis/files/NSIS%203/3.13/) 的完整工具目录。将 makensis.exe 所在目录加入 PATH，在仓库根目录用 PowerShell 7 运行。版本号按实际发布标签填写。

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$version = 'ld-2026.12.17.2'
$sha = git rev-parse HEAD
$compiler = (Get-Command makensis.exe).Source
$pkg = 'apps/desktop/packaging/ld-windows'
$stage = Join-Path $env:TEMP ('hermes-ld-' + [guid]::NewGuid())
$out = 'apps/desktop/release'
node --test "$pkg/payload.test.mjs"
pnpm --dir apps/desktop run build
node "$pkg/prepare.mjs" --before-pack apps/desktop/dist
pnpm --dir apps/desktop run builder --win dir --x64 --publish never
node "$pkg/prepare.mjs" "$out/win-unpacked" $stage $sha
node "$pkg/build.mjs" $stage $out $version $sha $compiler
Get-FileHash "$out/Hermes-LD-Setup-x64.exe" -Algorithm SHA256
```

必须在 Electron 生成 ASAR 前清理缓存路径。打包后校验安装标记、架构及图标，遇到错误分支、提交不符、敏感文件或链接时终止。发布 ZIP 时使用同一份中转目录。可用 7-Zip 将 EXE 解压到另一空目录，对照中转目录逐文件核对 SHA-256，再发布 EXE 和校验值。单独核验代码签名，无签名构建可能出现 Windows 安全提示。
