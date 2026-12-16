<p align="center">
  <img src="assets/ld-banner.svg" width="100%" alt="Hermes Agent · LDVersion — LastDreamTeam 日系定制版">
</p>

<p align="center">
  <strong>日系美化 · 简体中文 · 多智能体协作</strong>
</p>
<p align="center">
  <a href="#快速安装">安装</a> · <a href="#日常使用">使用</a> · <a href="https://github.com/LastDreamTeam/hermes-agent_LDVersion/releases">发行版</a> · <a href="docs/ld-issues/README.md">更新记录</a> · <a href="https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues">反馈</a>
</p>

**LDVersion** 是 LastDreamTeam 基于 [Hermes Agent](https://github.com/NousResearch/hermes-agent) 打造的日系定制版。你可以在终端里对话，也可以在桌面端或 WebApp 里管理群聊与任务。

## 这一版有什么不同

**日系线稿**　黑发、发箍和侧脸依旧熟悉。新画的眉眼与发梢，在深色背景上也清晰可见。

**中文优先**　桌面端和 WebApp 默认使用简体中文。切换语言后，下次打开会沿用你的选择。

**群聊和看板**　同名智能体保留各自的头像和身份。对话分区可以改名、排序，例行任务结果集中在收件箱。

**长会话与重连**　群聊先显示新消息，压缩后仍能查阅原文。重新授权保留已选模型，网关重连后可接着看更新进度。

## 快速安装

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

### 从网关网页联系桌面智能体

两端更新至同一版 LDVersion 后，在 **Desktop → 连接** 中连接你信任的远程网关。先点开一次要共享的本机智能体名片，再到 **对话 → 智能体 → 共享本机智能体**，选择网关、填写设备名、勾选智能体并确认。默认不共享。每台 Desktop 同时只向一个网关共享。

打开该网关的 WebApp，在 **对话 → 智能体 → 已连接的桌面** 展开设备，点选智能体即可发送文字。消息交给本机默认对话，网页只显示本次文字回复。拥有该网关整机操作权限的人可向所选智能体下达请求，智能体可按本机既有授权调用工具。涉及确认时请回本机处理。结果不明时先查本机对话，避免重复执行。

Desktop 须保持运行，无需开放电脑入站端口。失联约 45 秒后设备标为离线，网页每 15 秒刷新。重新连接会自动上线。对遗失的设备可在网页选择 **移除桌面**，旧配对随即失效。也可在本机 **停止共享**。这两项都不会撤回已经提交的工作、删除本机聊天或注销原有网关登录。重新共享须再次在本机确认。

## 更新与分支

通过本仓库 `main_ld` 安装后，运行 `hermes update` 或使用 WebApp 的更新入口。默认跟随 LD 定制分支，手动指定的来源和分支优先。

- [`main_ld`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/tree/main_ld)　默认使用。包含日系图标、中文体验与日常维护。
- [`main`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/tree/main)　用于对照同步时的上游原版。
- [`legacy/main_ld_20261119`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/tree/legacy/main_ld_20261119)　升级到 1.0 之前的 0.23 系列历史快照。

[定制记录与回归说明](docs/ld-issues/README.md) · [近期提交](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commits/main_ld/) · [参与贡献](CONTRIBUTING.md)

## 文档与致谢

[上游中文介绍](README.zh-CN.md) · [官方文档](https://hermes-agent.nousresearch.com/docs/) · [CLI 指南](https://hermes-agent.nousresearch.com/docs/user-guide/cli) · [配置说明](https://hermes-agent.nousresearch.com/docs/user-guide/configuration) · [社区讨论](https://discord.gg/NousResearch)

感谢 [Nous Research](https://nousresearch.com) 提供 Hermes Agent 和原始少女标志。LastDreamTeam 维护本分支的日系视觉、中文体验与功能改进。项目采用 [MIT 许可证](LICENSE)。
