<p align="center">
  <img src="assets/ld-banner.svg" width="100%" alt="Hermes Agent · LDVersion — LastDreamTeam">
</p>

<p align="center">
  <strong>简体中文 · 多智能体协作</strong>
</p>
<p align="center">
  <a href="#快速安装">安装</a> · <a href="#日常使用">使用</a> · <a href="https://github.com/LastDreamTeam/hermes-agent_LDVersion/releases">发行版</a> · <a href="docs/ld-issues/README.md">更新记录</a> · <a href="https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues">反馈</a>
</p>

**LDVersion** 是 LastDreamTeam 基于 [Hermes Agent](https://github.com/NousResearch/hermes-agent) 维护的中文发行版。你可以在终端里对话，也可以在桌面端或 WebApp 里管理群聊与任务。

## 这一版有什么不同

**中文优先**　桌面端和 WebApp 默认使用简体中文。切换语言后，下次打开会沿用你的选择。

**群聊和看板**　同名智能体保留各自的头像和身份。对话分区可以改名、排序，例行任务结果集中在收件箱。

**长会话与重连**　群聊先显示新消息，压缩后仍能查阅原文。重新授权保留已选模型，网关重连后可接着看更新进度。

<a id="快速安装与常用命令"></a>

## 快速安装

[下载 Windows x64 安装程序](https://github.com/LastDreamTeam/hermes-agent_LDVersion/releases/latest/download/Hermes-LD-Setup-x64.exe)　·　[下载 Android APK](https://github.com/LastDreamTeam/hermes-agent_LDVersion/releases/latest/download/Hermes-LD-Android.apk)　·　[版本说明与 SHA-256](https://github.com/LastDreamTeam/hermes-agent_LDVersion/releases/latest)

WebApp 左下角也可点击「下载客户端」。手机上先展开侧栏。

- **Android 8 及以上**　打开 Hermes LD，输入你信任的网关域名，在浏览器中选择网关已启用的登录方式。登录后直接使用中文 WebApp。应用只记住你选择保存的网关地址。[查看实现与构建方法](apps/android/README.md)
- **Windows x64**　下载并运行 EXE。首次安装请选择空目录，首次启动需要联网完成环境安装。已有源码安装的用户可继续使用原更新入口，无需覆盖原目录。[查看打包方法](apps/desktop/packaging/ld-windows/README.md)

### 从源码安装

准备好 Git，在空目录下获取 `main_ld`。以下命令用于新安装，已有 LD 版请查看[更新与分支](#更新与分支)。

```sh
git clone --branch main_ld https://github.com/LastDreamTeam/hermes-agent_LDVersion.git
cd hermes-agent_LDVersion
```

在刚进入的目录中，按系统选择一条安装命令。

**Linux、macOS 或 WSL** 需要 Bash 和 curl。如需桌面端，在命令末尾加上 `--include-desktop`。

```bash
bash scripts/install.sh --dir "$PWD" --branch main_ld
```

**Windows PowerShell** 如需桌面端，在命令末尾加上 `-IncludeDesktop`。

```powershell
& .\scripts\install.ps1 -InstallDir $PWD.Path -Branch main_ld
```

安装结束后，按安装器提示打开终端，运行 `hermes model` 选择服务商和模型，再运行 `hermes` 开始对话。

<details>
<summary>从源码构建 WebApp</summary>

完成安装后，在仓库根目录运行 `source ./activate`（Bash）或 `. ./activate.ps1`（PowerShell）激活项目环境，然后构建前端。

```sh
node apps/desktop/scripts/build-webapp.mjs
```

构建产物位于 `apps/desktop/dist-webapp`。桌面端打包请参考[构建指南](apps/desktop/BUILDING.md)。

</details>

## 日常使用

| 想做什么 | 从这里开始 |
| --- | --- |
| 选择模型 | `hermes` · `hermes model` |
| 查看插件 | `hermes tools` · `hermes plugins list` |
| 检查环境 | `hermes config` · `hermes doctor` |
| 消息渠道 | `hermes gateway` · [渠道配置](https://hermes-agent.nousresearch.com/docs/user-guide/messaging) |
| 扩展技能 | [MCP 集成](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp) · [Agent Skills](https://agentskills.io) |

Hermes 还能从任务中积累技能和记忆，检索历史会话，定时执行任务，或把工作交给独立的子智能体。支持本机、Docker、SSH 等执行环境。连接远程设备前，请先阅读[安全指南](https://hermes-agent.nousresearch.com/docs/user-guide/security)。

### 连接另一台电脑

在两台机器上连接同一 Tailscale 网络，为目标 Hermes 开启原生网页访问。到「设置 → 机器」添加目标的 HTTPS 地址并登录。选择对应机器下的智能体即可继续原有会话。无需开放公网端口。

## 更新与分支

通过本仓库 `main_ld` 安装后，运行 `hermes update` 或使用 WebApp 的更新入口。默认跟随 LD 定制分支，手动指定的来源和分支优先。

- [`main_ld`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/tree/main_ld)　默认使用。包含中文体验与日常维护。
- [`main`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/tree/main)　用于对照同步时的上游原版。
- [`legacy/main_ld_20261119`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/tree/legacy/main_ld_20261119)　升级到 1.0 之前的 0.23 系列历史快照。

[定制记录与回归说明](docs/ld-issues/README.md) · [近期提交](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commits/main_ld/) · [参与贡献](CONTRIBUTING.md)

## 文档与致谢

[上游中文介绍](README.zh-CN.md) · [官方文档](https://hermes-agent.nousresearch.com/docs/) · [CLI 指南](https://hermes-agent.nousresearch.com/docs/user-guide/cli) · [配置说明](https://hermes-agent.nousresearch.com/docs/user-guide/configuration) · [社区讨论](https://discord.gg/NousResearch)

感谢 [Nous Research](https://nousresearch.com) 提供 Hermes Agent 和原始少女标志。LastDreamTeam 维护本分支的中文体验与功能改进。项目采用 [MIT 许可证](LICENSE)。
