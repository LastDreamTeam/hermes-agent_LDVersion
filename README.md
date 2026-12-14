<p align="center">
  <img src="assets/ld-banner.svg" width="100%" alt="Hermes Agent · LDVersion — LastDreamTeam 日系定制版">
</p>

<p align="center">
  <strong>日系视觉定制　·　简体中文优先　·　多智能体协作</strong>
</p>
<p align="center">
  <a href="#快速安装">快速安装</a>　·
  <a href="#日常使用">日常使用</a>　·
  <a href="https://github.com/LastDreamTeam/hermes-agent_LDVersion/releases">版本发布</a>　·
  <a href="docs/ld-issues/README.md">更新记录</a>　·
  <a href="https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues">反馈问题</a>
</p>

**Hermes Agent · LDVersion** 是 LastDreamTeam 基于 [Nous Research 的 Hermes Agent](https://github.com/NousResearch/hermes-agent) 维护的日系定制版。你可以在终端里与智能体对话，在桌面端或 WebApp 里组建群聊、分派任务，再去收件箱查看结果。

## 这一版有什么不同

| | 日常用起来的变化 |
| --- | --- |
| **一眼认出 LD 版** | 保留 Hermes 少女标志的黑发、发箍和侧脸，用日系线稿重绘。桌面、网页、安装器和登录回调页共用这张脸。深色版单独勾出发梢和五官，群聊成员仍显示各自的头像。 |
| **打开就是中文** | 桌面端和 WebApp 首次使用时优先显示简体中文，记住你主动选择的语言。插件市场、连接器和更新进度也有中文说明。 |
| **分清谁在做什么** | 群聊和看板显示成员头像与名称，同名智能体按连接和身份区分。侧栏分区可以改名、排序，收件箱汇总不同智能体的例行任务结果。 |
| **接着上次的工作** | 打开群聊先看最新消息，长对话压缩后仍能回查原文。重新授权时保留已选模型，网关重连后可以继续查看同一次更新的进度。 |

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
| 进入对话，切换模型 | `hermes` · `hermes model` |
| 选择工具，查看已安装的插件 | `hermes tools` · `hermes plugins list` |
| 管理设置，检查运行环境 | `hermes config` · `hermes doctor` |
| 管理消息网关，接入 Telegram、Discord 等渠道 | `hermes gateway` · [渠道配置](https://hermes-agent.nousresearch.com/docs/user-guide/messaging) |
| 连接外部工具，扩展智能体技能 | [MCP 集成](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp) · [Agent Skills](https://agentskills.io) |

Hermes 还能从任务中积累技能和记忆，检索历史会话，定时执行任务，或把工作交给独立的子智能体。支持本机、Docker、SSH 等执行环境。连接远程设备前，请先阅读[安全指南](https://hermes-agent.nousresearch.com/docs/user-guide/security)。

## 更新与分支

通过本仓库 `main_ld` 安装后，运行 `hermes update` 或使用 WebApp 的更新入口。默认跟随 LD 定制分支，手动指定的来源和分支优先。

| 分支 | 用途 |
| --- | --- |
| [`main_ld`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/tree/main_ld) | 默认使用。包含日系图标、中文体验与日常维护。 |
| [`main`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/tree/main) | 用于对照同步时的上游原版。 |
| [`legacy/main_ld_20261119`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/tree/legacy/main_ld_20261119) | 升级到 1.0 之前的 0.23 系列历史快照。 |

[定制记录与回归说明](docs/ld-issues/README.md) · [近期提交](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commits/main_ld/) · [参与贡献](CONTRIBUTING.md)

## 文档与致谢

[上游中文介绍](README.zh-CN.md) · [官方文档](https://hermes-agent.nousresearch.com/docs/) · [CLI 指南](https://hermes-agent.nousresearch.com/docs/user-guide/cli) · [配置说明](https://hermes-agent.nousresearch.com/docs/user-guide/configuration) · [社区讨论](https://discord.gg/NousResearch)

感谢 [Nous Research](https://nousresearch.com) 提供 Hermes Agent 和原始少女标志。LastDreamTeam 维护本分支的日系视觉、中文体验与功能改进。项目采用 [MIT 许可证](LICENSE)。
