import { type CommitChangelogInput, isVisibleCommit, parseCommitHeader } from './commit-changelog'
import { BRANCH } from './distribution-links'

// Previously published LD subjects are immutable. Match the entire subject, never just
// an issue number or the position in a release. New LD commits can use Chinese directly.
const subjects = new Map<string, string>([
  [
    'skip missing session sources and show their status without rebinding (#38)',
    '旧网关移除后，历史会话会标明来源不可用，不再反复重连（#38）'
  ],
  [
    'normalize Windows Git paths and CRLF without translating remote paths (#36)',
    '修复 Windows 文件搜索中的 Git 忽略规则、路径和换行问题（#36）'
  ],
  ['keep the saved profile model when authorizing OAuth (#7)', '重新授权 OAuth 时保留当前智能体的默认模型（#7）'],
  [
    'show routine deliveries by authorized profile on the selected connection (#39)',
    '收件箱汇总当前连接下各智能体的例行任务结果，可按智能体筛选（#39）'
  ],
  [
    'show the newest page before backfilling history and window message rows (#40)',
    '打开群聊先显示最新消息，较早的记录在后台加载（#40）'
  ],
  [
    'keep embedded checks and repair links on LD and preserve foreign checkouts',
    '内置更新检查和修复链接跟随 LD 版本，保留其他来源的安装'
  ],
  ['keep installer, bootstrap and ZIP defaults on main_ld', '安装程序、桌面引导和压缩包默认跟随 main_ld 更新'],
  [
    'accelerate chat and improve IME, group stop, MCP and cron history',
    '加快对话加载，改进中文输入、群聊停止、MCP 连接和定时任务历史'
  ],
  [
    'bound idle work and harden gateway reload, delivery and Codex turns',
    '减少空闲开销，改进网关重载、消息投递和 Codex 对话的稳定性'
  ],
  ['avoid timeouts when resuming large app-server threads', '减少恢复 Codex 长会话时的超时']
])

/** Keep the conventional header for grouping and leave the original history available to copy. */
export function ldChineseChanges(
  locale: string,
  branch: string | undefined,
  commits: readonly CommitChangelogInput[]
): CommitChangelogInput[] | null {
  if (locale !== 'zh' || branch !== BRANCH) {
    return null
  }

  let localized = false
  const rows = commits.map(commit => {
    const header = (commit.summary ?? '').split(/\r?\n/, 1)[0].trim()
    const parsed = parseCommitHeader(header)

    if (!isVisibleCommit(parsed)) {
      return commit
    }

    const { subject } = parsed
    const translation = subjects.get(subject)

    if (translation) {
      localized = true
      return { summary: header.slice(0, -subject.length) + translation }
    }
    if (/\p{Script=Han}/u.test(subject)) {
      localized = true
    }

    return commit
  })

  return localized ? rows : null
}
