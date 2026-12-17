# Hermes LD · Android

Android 8.0 及以上。应用 ID 为 `team.lastdream.hermes`，图标复用同仓库桌面版资源。

## 连接

输入可信网关的域名或完整 HTTPS 地址，支持端口和子路径。应用会打开系统浏览器的 [Custom Tabs](https://developer.chrome.com/docs/android/custom-tabs/)，不支持时使用普通浏览器。需要登录时，选择网关提供的 Nous OAuth 或账号密码。授权回到原网关后，直接在同一浏览器中使用 WebApp。使用 Tailscale 域名时先连接相应私网。

客户端只提供网关选择和快速打开。消息、模型及会话由网关和 WebApp 提供，不包含官方移动端专有的推送、设备控制或离线能力。地址不接受用户信息、查询参数或片段。最多记住 5 个地址。移除地址不等于注销，请在 WebApp 中退出账号。APK 不申请任何系统权限，也不接收 OAuth 回调、读取浏览器 Cookie 或存储密码。

## 本地构建

设置 `JAVA_HOME` 和 `ANDROID_HOME`，使用 JDK 11、Android SDK Platform 35 和 Build Tools 34.0.0。也可用 `ANDROID_BUILD_TOOLS` 指定兼容版本。仓库根目录执行下列命令，版本参数与发行标签保持一致。

```powershell
python apps/android/build.py ld-2026.12.17.2
./apps/android/sign.ps1
```

构建先执行地址校验测试，再用 AAPT2、javac、D8 和 zipalign 生成 `build/unsigned.apk`。签名脚本要求 Windows PowerShell 7，生成 `build/Hermes-LD-Android.apk` 并验签。首次创建**独立发行渠道**才使用 `-InitKey`，将密钥保存在当前用户的 `.android/hermes-ld-release` 目录，口令通过 Windows DPAPI 保护。密钥和口令文件不得提交。LD 正式更新必须复用原签名，切勿重新生成。更换构建机前需由发行负责人安全迁移签名密钥。

LD 发行证书 SHA-256 为 `b5179f30f857d49230e0e68109dfe77ce24c86ebb5cec259205cdddaffc6251f`。可用 `apksigner verify --verbose --print-certs` 核对 APK。每次发版同时上传同名 APK 和 `Hermes-LD-Setup-x64.exe` 后再标记为 Latest，避免 WebApp 的固定链接失效。
