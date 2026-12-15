# LDVersion 定制记录

[返回首页](../../README.md) · [查看完整提交](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commits/main_ld/) · [反馈问题](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues)

## 视觉定制

LD 版保留原标志的发箍和黑发轮廓，用日系线稿重新描绘五官。浅色版使用黑色正稿，深色版保留黑发，用白色勾出轮廓。macOS 安装盘单独绘制，个人档案和群聊头像不随品牌图标变化。

| 浅色 | 深色 | macOS 安装盘 |
| :---: | :---: | :---: |
| <img src="../../apps/desktop/public/nous-girl.png" width="100" alt="浅色版"> | <img src="../../apps/desktop/public/nous-girl-dark.png" width="100" alt="深色版"> | <img src="../../assets/dmg-volume.png" width="100" alt="安装盘"> |

图标源文件和首页横幅模板放在 [assets](../../assets)。在仓库根目录运行 `node scripts/generate-icons.mjs` 生成各平台资源，使用 `node scripts/generate-icons.mjs --check` 核对格式与尺寸。安装盘的底图需要单独检查。

## 2026.12.15 更新

- 从「文件夹已不存在」提示新建对话时，沿用当前智能体和连接，放下已失效的目录。原对话保留，修复目录后仍可继续。
- 自动归档前重新检查整条会话链的最后活动、置顶和执行状态，保护默认对话。各智能体独立使用自己的归档设置，归档不会删除消息。
- 关于弹窗、首次设置、安装引导、浏览器标签和主屏幕图标现在随图像内容更新地址，避免 CDN 或浏览器继续显示上一个版本。保留原文件供原生窗口使用。构建后可运行 `node apps/desktop/scripts/check-brand-assets.mjs apps/desktop/dist-webapp apps/desktop/dist` 核对两个渲染目录中的引用与图片。
- [官方同步点 48e11bbb61](https://github.com/NousResearch/hermes-agent/commit/48e11bbb61befc7fc5bdba5a11c6aaa40d6d15b9) 包含快速输入的窗口捕获修复和桌面请求调度改进。沿用 LD 的群聊读取顺序及日系图标。
- [收件箱](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/39) 继续展示头像、来源名称和右上角的智能体筛选器。多个别名指向同一后端档案时只计一次，固定窗口和固定 SSH 档案只显示自己的结果。切换连接时清空上一个连接的列表，短暂故障后仍可重试。
- 同步时[上游收件箱提案 #170051](https://github.com/NousResearch/hermes-agent/pull/170051) 尚未合入官方主线。这里的多智能体收件箱由 LD 维护。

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

2026 年 12 月 14 日的上游同步点为 [`2e63d5f9637`](https://github.com/NousResearch/hermes-agent/commit/2e63d5f963722790b3531d1160a843eeac4901a0)。早期记录中的 [`5562a1fda11`](https://github.com/NousResearch/hermes-agent/commit/5562a1fda114d316c6583f0de0c1fb17a3dcf2f8) 是此前的同步点，包含 1.0.2 之后的开发中变更。

## LDVersion 补丁与配套 Issue 归档（v1.0.x）

LD 版沿用群聊自定义头像，按连接和成员身份区分同名智能体。桌面端及网关还保留自定义端点的模型显示名，实际调用仍使用原模型 ID。

下表保留当时的处理记录，最新状态请查看对应 Issue。

| Issue | 类型 | 摘要 | 对应提交 / 状态 |
| --- | --- | --- | --- |
| [#1](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/1) | `bug` | 修复多路复用网关下运行「体检（Doctor）」/「安全审计（Security Audit）」报 HTTP 500（`UnscopedSecretError: GH_CONFIG_DIR`） | [`7a3e2ad14e`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/7a3e2ad14ef2aaa6e4bab4ea0d45408c7faeca89) · 已关闭 |
| [#2](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/2) | `bug` | 修复新版桌面端/WebApp 群聊消息流与标题栏未显示成员自定义头像、回退为默认彩色圆球的问题 | [`2ab60b34b7`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/2ab60b34b79557c7f545721447b7a5cdf514c44c) · 已关闭 |
| [#3](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/3) | `bug` `enhancement` | 默认优先简体中文、增加 `localStorage` 语言缓存与同步运行时初始化，为 `getHermesConfigRecord()` 启用 60s 启动超时，消除首屏/刷新闪现英文与远程渲染英文弹窗 | [`3c03911a96`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/3c03911a96e2c56eddb776767a8056e0fd385a90) · 已关闭 |
| [#4](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/4) | `enhancement` | 通过独立增量覆盖文件 `zh_ld_overlay.ts` 补齐 `v1.0.0` 桌面端/WebApp 缺失的 **527 条简体中文翻译**（连接器、Hermes Market、远程渲染提示、备份与定时任务设置等） | [`fe76c43720`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/fe76c43720d6fc4cb62b340042279974f2f8c0d8) · 已关闭 |
| [#5](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/5) | `bug` | 反向移植上游 `4ca20f9c09` / `0ed062aa17`，修复远程 Windows 设备 CUA 命名管道寻址与截图回传 | [`ab8480540e`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/ab8480540e87ca74d0de73b16103df8de96321a6) · 已关闭（已并入上游 `v1.0.1+`） |
| [#6](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/6) | `bug` `文档` | 归档 `v0.23 -> v1.0.0` 迁移期 QQBot 权限残留提示（`left-core-notices.jsonl`）、插件升级至 `2.0.1`、清理非官方 UI 插件与 `systemd --user` 原生更新适配 | 运维归档 · 已关闭 |
| [#7](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/7) | `bug` | 重新进行 OAuth 授权时保留当前档案已选的模型 | [`b0a7c3fbed`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/b0a7c3fbeddee5b0958ab5f2274e4fabb98ac406) |
| [#8](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/8) | `bug` | 修复 WebApp 手动更新将 Fork 自定义维护分支（`main_ld`）切回 `main` 及前端 6 分钟轮询误报超时的问题（自动追加 `--branch` 并将超时放宽至 20 分钟） | [`7c764e95cf`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/7c764e95cf6a3f9fcfcd3df74061cc69cfd64a55) · 已修复 |
| [#9](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/9) | `enhancement` | 为 Portal「智能体」目录页与对话侧边栏自定义分区补齐 `⋯` 菜单、右键菜单与双击重命名（支持重命名、上下排序与删除撤销） | [`8f3577e12e`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/8f3577e12e356f496a0900cb9b8ed7f2213936b4) · 已实现 |
| [#10](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/10) | `enhancement` | 为看板（Kanban）负责人菜单、卡片、筛选/批量指派、创建者及编排设置显示智能体自定义头像（`AgentOrb`）与显示名称（`display_name`） | [`155aaf0d69`](https://github.com/LastDreamTeam/hermes-agent_LDVersion/commit/155aaf0d69dd7bbe657843d3e4790084130e2c51) · 已实现 |
| [#11](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/11) | `bug` | 群聊只查询当前任务和执行代次的完成回执，减少长会话对共用网关的阻塞 | `85ce65ac0bd` |
| [#12](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/12) | `bug` | 群概览在历史消息返回前显示，切走时停止过期翻页 | `a6d7a0afea4` · `8a4ff5681b2` |
| [#13](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/13) | `bug` | 会话恢复时允许紧邻的群只读查询，分离数据库读写等待并复查权限 | `1b05f5e01ce` · `7740428a084` · `8a4ff5681b2` |
| [#14](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/14) | `performance` | 跟踪长工具任务期间的实际网页响应速度，状态统计不再加载消息预览 | `7740428a084` · 继续观察 |
| [#15](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/15) | `enhancement` | 保留自定义端点的模型显示名 | `5707943deb1` |
| [#16](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/16) | `bug` | Antigravity ACP 0.10.0 拆分批量调用后校验子项并续接原会话 | [按档案应用或撤回](../../maintenance/antigravity-acp/README.md) |

### 群聊与会话恢复回归检查

在上游提供等效修复后，按以下三组场景复测，再决定是否移除 LD 补丁。上游相关讨论见 [历史加载](https://github.com/NousResearch/hermes-agent/issues/146643)、[会话恢复](https://github.com/NousResearch/hermes-agent/issues/141422) 和 [控制读取调度](https://github.com/NousResearch/hermes-agent/pull/144701)。

1. 使用临时档案和无推理测试配置，运行 `tests/gateway/test_hosted_observation_bounded.py` 与 `test_session_hosted_rpc.py`。超过私有通道单次响应上限时仍需找到指定任务的回执。重连不能重复提交、重复结算或接收其他代次的回执。
2. 运行 `tests/tui_gateway/test_ws_control_lane.py`、`tests/gateway/test_session_group_controls.py`、`test_resume_read_then_lock.py` 和 `tests/persistence_sqlite/hosted/test_rooms_owner.py`。在恢复被延迟时检查群读、写入顺序、断线、跨档案拒绝和并发 WAL 写事务。
3. 在桌面端的 `hermes-bots` 测试中延迟群状态与日志，依次切换个人页、群 A、群 B。确认个人屏幕立即消失，群 A 的迟到响应不会写进群 B，发送仍等待日志与待发记录就绪。

此补丁无需数据迁移。部署时保持同一网关的成员版本一致，等待在途任务结束，使用新提交构建并校验 WebApp，再由服务管理器按空闲重启流程逐个更新网关。回退时同时恢复前一提交及其对应的 WebApp，保留当前档案和消息库。任务超时后先核实工具操作结果，再由操作者决定是否重试。

### 低冲突维护原则

- 补充的 527 条简体中文词条独立存放在 `apps/desktop/src/i18n/zh_ld_overlay.ts`（仅在 `zh.ts` 末尾轻量合并）；Portal 分区编辑菜单独立封装于 `apps/desktop/src/app/chat/sidebar/portal/portal-section-menu.tsx`，极大减少后续拉取上游更新时的合并冲突。上游原生补齐对应能力后可直接裁剪移除。
- 保留 `apps/desktop/src/i18n/languages.ts` 中的上游常量 `DEFAULT_LOCALE = 'en'`，通过应用层 `ProfileI18nProvider` 实现简体中文优先回退与本地持久化。
- 通过官方脚本 `node apps/desktop/scripts/build-webapp.mjs` 重新生成 `apps/desktop/dist-webapp`（构建完成后可清理 `.build/` 临时目录以节省服务器磁盘空间）。生产源码目录建议仅保留指向本仓库的 `origin` 远程，并遵循 Linux `systemd --user` 标准单元命名（`hermes-gateway-*` / `hermes-dashboard-*`）以兼容 WebApp 一键停留在 `main_ld` 分支原生更新。
