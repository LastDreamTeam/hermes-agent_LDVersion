<p align="center">
  <img src="assets/banner.png" alt="Hermes Agent" width="100%">
</p>

# Hermes Agent — LDVersion ☤

<p align="center">
  <a href="https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues"><img src="https://img.shields.io/badge/LDVersion-main__ld-2ea44f?style=for-the-badge" alt="LDVersion main_ld"></a>
  <a href="https://github.com/NousResearch/hermes-agent"><img src="https://img.shields.io/badge/Upstream-NousResearch%2Fhermes--agent-blueviolet?style=for-the-badge" alt="Upstream"></a>
  <a href="https://hermes-agent.nousresearch.com/docs/"><img src="https://img.shields.io/badge/Docs-官方文档-FFD700?style=for-the-badge" alt="Documentation"></a>
  <a href="https://github.com/NousResearch/hermes-agent/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-green?style=for-the-badge" alt="License: MIT"></a>
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/上游中文-README.zh--CN-red?style=for-the-badge" alt="上游中文文档"></a>
</p>

> 本仓库是 **[NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)** 的 LastDreamTeam 维护分支（**LDVersion**），用于跟进上游正式版本，在官方修复落地前以**最小侵入、低合并冲突**的方式沉淀生产环境遇到的问题修复、桌面端/WebApp 中文优先体验与增量汉化补丁，并为每一项自维护改动建立配套的 [GitHub Issues](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues?q=is%3Aissue) 归档记录。

---

## 2026.12.14 更新

### LD 第三版

- [群聊压缩与超长工具回包 #43](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/43) 适用于已有群聊与 RoomLink。默认按 12 万输入 token 和模型比例阈值中较小的值触发压缩。连接器大批返回支持分页读取。原始群消息仍可查阅。
- [自动复盘 #44](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/44) 保留技能和记忆学习，控制首次重放长度和累计输入。[计费估算 #46](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/46) 处理 Nous Grok 4.7 的 20 万输入分档。预估以供应商账单为准。
- [例行任务 #45](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/45) 在默认保护开启时，同一轮两次因无人审批而被拒绝使用本机桌面会停止。重新执行前先核对已完成的写入。
- [更新状态 #47](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/47) 按更新编号匹配后台进度和结果。内置看板缺省开启，保留用户选择。简体中文入口统一为「插件市场」。
- [发布记录 #50](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/50) 列出官方同步点与包校验信息。`main` 与同步时的官方主线提交完全一致，LD 补丁只进入 `main_ld`。

### 前两版

- [收件箱汇总各智能体的例行任务结果](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/39)，[打开群聊先显示最新消息](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/40)。
- 重新授权保留默认模型（#7），修复 Windows 文件搜索（#36），旧网关移除后不再反复重连（#38）。
- [简体中文更新说明](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/41)已覆盖以上变更。点「查看全部更改」可核对原始记录。

维护 `main_ld` 时，请用中文写合并请求标题和面向用户的提交摘要，例如 `fix(inbox): 切换智能体后保留各自的未读状态`。旧版更新弹窗优先使用匹配的合并请求标题，离线时使用提交摘要。发版页的中文正文不会自动替换这两处文字。

## 2026.12.13 舰队更新

- [发行记录与渠道验收 #35](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/35) 汇总本轮改动。源码安装、桌面引导及 LD 源码压缩包更新默认跟随本仓库 `main_ld`，保留显式指定的其他来源。
- #23–#25 减少空闲查询、无工作时的写锁、重复状态发布和批量检索的进程开销。#26–#28 处理插件发现、热重载和断线时的最终回复。
- #21、#29、#30 处理 Codex 大会话恢复、Astra 6.3 推理档位和工具完成后的空答。空答不会自动重放工具。
- #31–#34 覆盖长会话输入、中文输入法、首屏与侧栏缓存、群聊停止、MCP 连接状态及定时任务历史。

## LDVersion 现状与分支说明

| 项目 | 说明 |
| --- | --- |
| **本次同步基线** | 上游 [`5562a1fda11`](https://github.com/NousResearch/hermes-agent/commit/5562a1fda114d316c6583f0de0c1fb17a3dcf2f8)，含 `v1.0.2` 之后的开发中变更 |
| **`main_ld`（默认分支）** | 保留 LDVersion 补丁。使用本仓库的 `main_ld` 源码安装时，CLI 和 WebApp 的主线更新检查默认跟随 `main_ld`。显式指定的分支优先。 |
| **`main`** | 纯净上游镜像，按同步时的 `NousResearch/hermes-agent` 主线快进 |
| **`legacy/main_ld_20261119`** | 升级 `v1.0.0` 前保留的旧版 `v0.23.x` `main_ld` 历史快照分支 |

---

## LDVersion 补丁与配套 Issue 归档（v1.0.x）

本次同步沿用群聊自定义头像，按连接和成员身份区分同名智能体。桌面端及网关还保留自定义端点的模型显示名，实际调用仍使用原模型 ID。

每一项在官方修复前落地的自研修复、反向移植补丁或迁移运维记录，均在仓库 Issues 中留有截图、根因与提交追踪：

| Issue | 类型 | 摘要 | 对应提交 / 状态 |
| --- | --- | --- | --- |
| [#1](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/1) | `bug` | 修复多路复用网关下运行「体检（Doctor）」/「安全审计（Security Audit）」报 HTTP 500（`UnscopedSecretError: GH_CONFIG_DIR`） | [`7a3e2ad14e`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/7a3e2ad14ef2aaa6e4bab4ea0d45408c7faeca89) · 已关闭 |
| [#2](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/2) | `bug` | 修复新版桌面端/WebApp 群聊消息流与标题栏未显示成员自定义头像、回退为默认彩色圆球的问题 | [`2ab60b34b7`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/2ab60b34b79557c7f545721447b7a5cdf514c44c) · 已关闭 |
| [#3](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/3) | `bug` `enhancement` | 默认优先简体中文、增加 `localStorage` 语言缓存与同步运行时初始化，为 `getHermesConfigRecord()` 启用 60s 启动超时，消除首屏/刷新闪现英文与远程渲染英文弹窗 | [`3c03911a96`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/3c03911a96e2c56eddb776767a8056e0fd385a90) · 已关闭 |
| [#4](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/4) | `enhancement` | 通过独立增量覆盖文件 `zh_ld_overlay.ts` 补齐 `v1.0.0` 桌面端/WebApp 缺失的 **527 条简体中文翻译**（连接器、Hermes Market、远程渲染提示、备份与定时任务设置等） | [`fe76c43720`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/fe76c43720d6fc4cb62b340042279974f2f8c0d8) · 已关闭 |
| [#5](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/5) | `bug` | 反向移植上游 `4ca20f9c09` / `0ed062aa17`，修复远程 Windows 设备 CUA 命名管道寻址与截图回传 | [`ab8480540e`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/ab8480540e87ca74d0de73b16103df8de96321a6) · 已关闭（已并入上游 `v1.0.1+`） |
| [#6](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/6) | `bug` `文档` | 归档 `v0.23 -> v1.0.0` 迁移期 QQBot 权限残留提示（`left-core-notices.jsonl`）、插件升级至 `2.0.1`、清理非官方 UI 插件与 `systemd --user` 原生更新适配 | 运维归档 · 已关闭 |
| [#7](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/7) | `bug` | 记录 OAuth 授权登录收尾流程自动改写当前默认 Profile 模型配置的问题（已归档复现与修复建议，暂不强制修改） | 跟踪中 · 开放 |
| [#8](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/8) | `bug` | 修复 WebApp 手动更新将 Fork 自定义维护分支（`main_ld`）切回 `main` 及前端 6 分钟轮询误报超时的问题（自动追加 `--branch` 并将超时放宽至 20 分钟） | [`7c764e95cf`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/7c764e95cf6a3f9fcfcd3df74061cc69cfd64a55) · 已修复 |
| [#9](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/9) | `enhancement` | 为 Portal「智能体」目录页与对话侧边栏自定义分区补齐 `⋯` 菜单、右键菜单与双击重命名（支持重命名、上下排序与删除撤销） | [`8f3577e12e`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/8f3577e12e356f496a0900cb9b8ed7f2213936b4) · 已实现 |
| [#10](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/10) | `enhancement` | 为看板（Kanban）负责人菜单、卡片、筛选/批量指派、创建者及编排设置显示智能体自定义头像（`AgentOrb`）与显示名称（`display_name`） | [`155aaf0d69`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/155aaf0d69dd7bbe657843d3e4790084130e2c51) · 已实现 |
| [#11](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/11) | `bug` | 群聊只查询当前任务和执行代次的完成回执，减少长会话对共用网关的阻塞 | `85ce65ac0bd` |
| [#12](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/12) | `bug` | 群概览在历史消息返回前显示，切走时停止过期翻页 | `a6d7a0afea4` · `8a4ff5681b2` |
| [#13](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/13) | `bug` | 会话恢复时允许紧邻的群只读查询，分离数据库读写等待并复查权限 | `1b05f5e01ce` · `7740428a084` · `8a4ff5681b2` |
| [#14](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/14) | `performance` | 跟踪长工具任务期间的实际网页响应速度，状态统计不再加载消息预览 | `7740428a084` · 继续观察 |
| [#15](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/15) | `enhancement` | 保留自定义端点的模型显示名 | `5707943deb1` |
| [#16](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/16) | `bug` | Antigravity ACP 0.10.0 拆分批量调用后校验子项并续接原会话 | [按档案应用或撤回](maintenance/antigravity-acp/README.md) |

### 群聊与会话恢复回归检查

在上游提供等效修复后，按以下三组场景复测，再决定是否移除 LD 补丁。上游相关讨论见 [历史加载](https://github.com/NousResearch/hermes-agent/issues/146643)、[会话恢复](https://github.com/NousResearch/hermes-agent/issues/141422) 和 [控制读取调度](https://github.com/NousResearch/hermes-agent/pull/144701)。

1. 使用临时档案和无推理测试配置，运行 `tests/gateway/test_hosted_observation_bounded.py` 与 `test_session_hosted_rpc.py`。超过私有通道单次响应上限时仍需找到指定任务的回执。重连不能重复提交、重复结算或接收其他代次的回执。
2. 运行 `tests/tui_gateway/test_ws_control_lane.py`、`tests/gateway/test_session_group_controls.py`、`test_resume_read_then_lock.py` 和 `tests/persistence_sqlite/hosted/test_rooms_owner.py`。在恢复被延迟时检查群读、写入顺序、断线、跨档案拒绝和并发 WAL 写事务。
3. 在桌面端的 `hermes-bots` 测试中延迟群状态与日志，依次切换个人页、群 A、群 B。确认个人屏幕立即消失，群 A 的迟到响应不会写进群 B，发送仍等待日志与待发记录就绪。

此补丁无需数据迁移。部署时保持同一网关的成员版本一致，等待在途任务结束，使用新提交构建并校验 WebApp，再由服务管理器按空闲重启流程逐个更新网关。回退时同时恢复前一提交及其对应的 WebApp，保留当前档案和消息库。任务超时后先核实工具操作结果，再由操作者决定是否重试。

### 低冲突维护原则

- **增量汉化与独立交互模块隔离**：补充的 527 条简体中文词条独立存放在 `apps/desktop/src/i18n/zh_ld_overlay.ts`（仅在 `zh.ts` 末尾轻量合并）；Portal 分区编辑菜单独立封装于 `apps/desktop/src/app/chat/sidebar/portal/portal-section-menu.tsx`，极大减少后续拉取上游更新时的合并冲突；上游原生补齐对应能力后可直接裁剪移除。
- **不破坏上游测试**：保留 `apps/desktop/src/i18n/languages.ts` 中的上游常量 `DEFAULT_LOCALE = 'en'`，通过应用层 `ProfileI18nProvider` 实现简体中文优先回退与本地持久化。
- **支持原生构建与更新**：通过官方脚本 `node apps/desktop/scripts/build-webapp.mjs` 重新生成 `apps/desktop/dist-webapp`（构建完成后可清理 `.build/` 临时目录以节省服务器磁盘空间）；生产源码目录建议仅保留指向本仓库的 `origin` 远程，并遵循 Linux `systemd --user` 标准单元命名（`hermes-gateway-*` / `hermes-dashboard-*`）以兼容 WebApp 一键停留在 `main_ld` 分支原生更新。

---

## Hermes Agent 核心特性简介

**由 [Nous Research](https://nousresearch.com) 构建的自进化 AI 智能体平台。** 内置完整的闭环学习机制——从任务经验中沉淀技能、在使用中迭代优化、持久化跨会话记忆与对话检索，同时支持终端 TUI、桌面端 / WebApp 与多平台消息网关。

| 核心能力 | 说明 |
| --- | --- |
| **终端与 WebApp / 桌面端** | 提供完整多行 TUI 以及现代桌面端 / WebApp，支持多智能体 Profile 管理、多智能体群聊、可视化连接器与系统故障排查。 |
| **多平台消息网关** | 单一多路复用网关即可同时承载多个 Profile 与消息渠道（Telegram、Discord、Slack、WhatsApp、Signal、QQBot 插件等）。 |
| **闭环学习与记忆** | 自主记忆整理、过程技能沉淀（兼容 [agentskills.io](https://agentskills.io)）、FTS5 跨会话全文搜索与摘要回忆。 |
| **定时自动化与委派** | 内置 Cron 调度器与多平台投递，支持隔离子代理并行委派与 MCP 服务器/工具生态扩展。 |
| **多终端与远程执行后端** | 支持本地、Docker、SSH、Modal、Daytona、Vercel Sandbox 以及远程设备 Computer Use（CUA）能力。 |
| **模型无锁定** | 支持 Nous Portal、OpenRouter、OpenAI、Anthropic、Gemini、GLM、Kimi、MiniMax 及自定义兼容端点，使用 `hermes model` 随时切换。 |

---

## 快速安装与常用命令

### 从 LDVersion 源码部署 / 构建 WebApp

```bash
# 克隆 LDVersion 默认分支（main_ld）
git clone -b main_ld https://github.com/LastDreamTeam/hermes-agent_LDVersion.git
cd hermes-agent_LDVersion

# 按上游说明完成 Python / Node 环境安装后，构建 WebApp 静态产物：
node apps/desktop/scripts/build-webapp.mjs
```

### 上游官方一键安装（原版）

```bash
# Linux / macOS / WSL2
curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash
```

```powershell
# Windows（原生 PowerShell）
iex (irm https://hermes-agent.nousresearch.com/install.ps1)
```

### 常用 CLI 命令

```bash
hermes              # 启动交互式终端对话
hermes model        # 选择模型服务商与模型
hermes tools        # 管理启用工具集与插件工具
hermes plugins list # 查看已安装插件
hermes config set   # 修改配置项
hermes gateway      # 启动/管理消息网关
hermes doctor       # 运行系统健康体检
hermes update       # 检查与更新版本
```

---

## 文档与上游社区

- 📖 **[官方文档](https://hermes-agent.nousresearch.com/docs/)**：[快速开始](https://hermes-agent.nousresearch.com/docs/getting-started/quickstart) · [CLI 指南](https://hermes-agent.nousresearch.com/docs/user-guide/cli) · [配置说明](https://hermes-agent.nousresearch.com/docs/user-guide/configuration) · [消息网关](https://hermes-agent.nousresearch.com/docs/user-guide/messaging) · [安全指南](https://hermes-agent.nousresearch.com/docs/user-guide/security) · [MCP 集成](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp)
- 🏛️ **[上游仓库（NousResearch/hermes-agent）](https://github.com/NousResearch/hermes-agent)** · **[上游中文 README](README.zh-CN.md)**
- 💬 **[Nous Research Discord](https://discord.gg/NousResearch)** · **[技能中心 agentskills.io](https://agentskills.io)**

---

## 许可证

MIT — 详见 [LICENSE](LICENSE)。  
核心项目由 [Nous Research](https://nousresearch.com) 构建，本仓库由 LastDreamTeam 维护 LDVersion 定制补丁与中文体验增强。
