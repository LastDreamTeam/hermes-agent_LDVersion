# Antigravity ACP 0.10.0 批量续接补丁

适用于 [LD #16](https://github.com/LastDreamTeam/hermes-agent_LDVersion/issues/16)。仅为已部署的 [0.10.0](https://github.com/rhgo1749/hermes-antigravity-acp/tree/73b8e7bec230d2e3e9865a52671cc91250ed624e) 提供可选维护补丁。上游 [#147](https://github.com/rhgo1749/hermes-antigravity-acp/issues/147) 已在 [PR #159](https://github.com/rhgo1749/hermes-antigravity-acp/pull/159) 修复，首个包含该提交的标签为 v0.11.0。更新插件后不要叠加本补丁。

## 适用条件

在同一轮中观察到多次 `assistant tool-call ids differ`，且 Hermes 将同一个本地 `tool_call` 拆成多项。原来每次拆分都可能丢弃已打开的 ACP 会话并传入整段历史。

本补丁移植上游结果合并逻辑，并在分发时记录当前轮次各项的预期编号、工具名与参数摘要。只有历史前缀与调用列表匹配、结果一一对应时才续接。结果允许乱序到达，返回时按调用顺序合并。拒绝、错误、媒体结果沿用工具返回内容。无法验证时保留重放保护。正常单项调用和纯连接器批次保持原路径。

不更改模型、OAuth、审批、工具执行、会话数据或超时。工具数量、模型计算耗时及其他重放原因仍会影响速度。安装或更新 LD 仓库本身不会改写用户档案。

## 安装与回退

仅在目标档案执行。先等任务排空，停止相关网关或使用受控的空闲更新窗口。使用插件文件所有者的账号，将 `FIX` 指向此目录的绝对路径，将 `PLUGIN` 指向目标档案内的 `plugins/model-providers/antigravity-acp`。任一步校验失败就停止，不要强制套用。

```sh
set -eu
cd "$PLUGIN"
sha256sum -c "$FIX/base.sha256"
git -c core.autocrlf=false apply --check "$FIX/resume.patch"
git -c core.autocrlf=false apply "$FIX/resume.patch"
sha256sum -c "$FIX/patched.sha256"
```

平滑重启受影响的网关。核对档案及连接状态，观察有多项工具的下一轮是否以 `resume_held` 续接。若需撤回，等任务排空后执行下列命令并重新加载该网关。回退仅涉及两个 Python 文件，保留原数据。

```sh
set -eu
cd "$PLUGIN"
sha256sum -c "$FIX/patched.sha256"
git -c core.autocrlf=false apply --check -R "$FIX/resume.patch"
git -c core.autocrlf=false apply -R "$FIX/resume.patch"
sha256sum -c "$FIX/base.sha256"
```

## 回归测试

单独检出插件 v0.10.0。在隔离目录中的插件副本上应用补丁。将本目录的 `verify_batch.py` 复制到插件仓库的 `tests/design_c/test_ld_batch.py`。使用带有 LD 依赖的测试环境，令 `PYTHONPATH` 包含 LD 源码根目录，指定空的临时 `HERMES_HOME`，在插件仓库运行

```sh
python -m pytest -q tests/design_c/test_ld_batch.py tests/design_c/test_matcher.py
```

测试通过真实的 Hermes 拆分函数及模拟的 ACP 子进程检查一次提示、一次合并结果。测试不使用 Google 账号。插件原生完整测试套件另在不带 LD 的独立环境下执行。

本补丁的结果合并逻辑源自 rhgo1749/hermes-antigravity-acp 的 c103bdb，遵循随附 MIT 许可证。
