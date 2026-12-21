import { createConnection } from 'node:net'

import { session } from 'electron'

import { configuredUpdateHosts } from './update-hosts'

/**
 * The OS proxy for the update's child processes (#123387).
 *
 * git, Python's urllib, npm, uv and electron-builder's downloads all honour
 * HTTPS_PROXY/HTTP_PROXY/NO_PROXY, but none of them reads the macOS or Windows
 * system proxy. A Desktop user whose only proxy is the system one got updates
 * that went direct and died where direct access is blocked. Chromium already
 * resolves the system proxy (PAC included), so ask it for the hosts the update
 * reaches and hand the answer to the children as proxy env. Explicit proxy env
 * wins unless Windows has replaced a refused, unauthenticated local listener
 * with another live loopback proxy. Never fall back to DIRECT on a failure.
 *
 * The env is for the update's children only. The hand-off script, the staged
 * updater and `hermes update` start the relaunched Desktop and gateways, which
 * would otherwise inherit it as if the user had set it: every LAN host the PAC
 * sends direct would be proxied, and the next update would read the stale value
 * as an explicit setting. So every variable the Desktop adds is named in
 * UPDATE_PROXY_MARKER and every NO_PROXY it extends is saved under SAVED_PREFIX;
 * restoreUserProxyEnv (and its ports in posix.sh, windows.ps1 and gateway
 * start) puts the user's own env back.
 */

const PROXY_ENV_KEYS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']
const PROXY_SET_KEYS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy']
const NO_PROXY_KEYS = ['NO_PROXY', 'no_proxy']

/** Comma list of the variables the Desktop added to an update child's env. */
export const UPDATE_PROXY_MARKER = 'HERMES_UPDATE_SYSTEM_PROXY'
/** `${SAVED_PREFIX}NO_PROXY` holds the user's own NO_PROXY that the Desktop extended. */
export const SAVED_PREFIX = 'HERMES_UPDATE_USER_'

// git + the GitHub API and assets, the release pointer, npm, PyPI + uv, Electron downloads.
export const UPDATE_HOSTS = [
  'github.com',
  'api.github.com',
  'codeload.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'hermes-assets.nousresearch.com',
  'registry.npmjs.org',
  'pypi.org',
  'files.pythonhosted.org',
  'releases.astral.sh'
]

// Loopback, RFC 1918, Tailscale CGNAT/MagicDNS and mDNS names never go through a remote proxy.
// curl (git) and uv read the CIDR entries; urllib and npm match the names.
export const LOCAL_BYPASS = [
  'localhost',
  '127.0.0.1',
  '::1',
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '100.64.0.0/10',
  '.local',
  '.ts.net'
]

function pacKind(answer: string): [string, string] {
  const [kind = '', hostPort = ''] = (answer.split(';')[0] ?? '').trim().split(/\s+/)

  return [kind.toUpperCase(), hostPort]
}

/**
 * Chromium's PAC-style answer ("PROXY host:port; DIRECT") as a proxy URL every
 * update child can use; null for DIRECT and for kinds they cannot use. Python's
 * urllib speaks neither SOCKS nor TLS to a proxy (it sends a plaintext CONNECT),
 * npm reads no SOCKS env, httpx refuses socks4, and the update's own git calls
 * drop injected git config, so only a plain PROXY answer is exportable.
 */
export function proxyUrlFromPac(answer: string): string | null {
  const [kind, hostPort] = pacKind(answer)

  return kind === 'PROXY' && hostPort ? `http://${hostPort}` : null
}

/** Undo what systemProxyEnv added: drop the marked variables, restore saved NO_PROXY values. */
export function restoreUserProxyEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  for (const key of (env[UPDATE_PROXY_MARKER] ?? '').split(',')) {
    if ([...PROXY_SET_KEYS, ...NO_PROXY_KEYS].includes(key)) {
      delete env[key]
    }
  }

  for (const key of NO_PROXY_KEYS) {
    const saved = env[`${SAVED_PREFIX}${key}`]

    if (saved !== undefined) {
      env[key] = saved
      delete env[`${SAVED_PREFIX}${key}`]
    }
  }

  delete env[UPDATE_PROXY_MARKER]

  return env
}

/**
 * Every value set under ``name`` in any letter case. Python's urllib lowercases env names on
 * every OS, and Windows env names are case-insensitive, so `Https_Proxy` / `No_Proxy` are real
 * settings even though a copied `process.env` is an ordinary, case-sensitive object.
 */
function valuesAnyCase(env: NodeJS.ProcessEnv, name: string): string[] {
  return Object.keys(env)
    .filter((key: string): boolean => key.toLowerCase() === name)
    .map((key: string): string => env[key] ?? '')
}

/** The user's own NO_PROXY entries, extended (never replaced) by the local bypass and DIRECT update hosts. */
function noProxyEnv(
  userEnv: NodeJS.ProcessEnv,
  direct: string[],
  isWindows: boolean
): { env: NodeJS.ProcessEnv; added: string[] } {
  const userValues = valuesAnyCase(userEnv, 'no_proxy')
  const entries = userValues
    .join(',')
    .split(',')
    .map((entry: string): string => entry.trim())
  const value = [...new Set([...entries.filter(Boolean), ...LOCAL_BYPASS, ...direct])].join(',')
  const env: NodeJS.ProcessEnv = {}
  const added: string[] = []

  for (const key of NO_PROXY_KEYS) {
    env[key] = value
    // Windows passes just one case-insensitive variable. Save one canonical
    // copy and remove the injected alias before restoring the user's entry.
    const own = isWindows ? (key === 'NO_PROXY' ? userValues[0] : undefined) : userEnv[key]

    if (own === undefined) {
      added.push(key)
    } else {
      env[`${SAVED_PREFIX}${key}`] = own
    }
  }

  return { env, added }
}

/** Only compare plain, credential-free loopback listeners. Never dial a remote host to test a setting. */
function localListener(raw: string): URL | null {
  try {
    const url = new URL(raw)

    return url.protocol === 'http:' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash
      ? url
      : null
  } catch {
    return null
  }
}

/** A timeout, name resolution error or policy denial cannot prove the old listener has gone. */
function listenerState(url: URL): Promise<'open' | 'refused' | 'unknown'> {
  return new Promise(resolve => {
    const socket = createConnection({ host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 80) })
    const finish = (state: 'open' | 'refused' | 'unknown') => {
      socket.destroy()
      resolve(state)
    }

    // Windows can take about two seconds to return WSAECONNREFUSED.
    socket.setTimeout(3000, () => finish('unknown'))
    socket.once('connect', () => finish('open'))
    socket.once('error', (error: NodeJS.ErrnoException) =>
      finish(error.code === 'ECONNREFUSED' ? 'refused' : 'unknown')
    )
  })
}

/** Windows spawn keeps only one case-insensitive key. Remove stale mixed-case aliases in the child copy. */
export function withUpdateProxy(env: NodeJS.ProcessEnv, patch: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const child = { ...env }

  if (patch[UPDATE_PROXY_MARKER] && Object.keys(child).some(key => PROXY_ENV_KEYS.includes(key.toUpperCase()))) {
    for (const key of Object.keys(child)) {
      if (PROXY_ENV_KEYS.includes(key.toUpperCase()) || NO_PROXY_KEYS.includes(key.toUpperCase())) {
        delete child[key]
      }
    }
  }

  return { ...child, ...patch }
}

export async function systemProxyEnv(
  env: NodeJS.ProcessEnv,
  resolveProxy: (url: string) => Promise<string>,
  hosts: string[] = UPDATE_HOSTS,
  note: (message: string) => void = () => {},
  isWindows: boolean = process.platform === 'win32'
): Promise<NodeJS.ProcessEnv> {
  // A value an earlier update marked as the Desktop's is never the user's own.
  const userEnv = restoreUserProxyEnv({ ...env })
  const explicit = Object.entries(userEnv)
    .filter(([key, value]) => PROXY_ENV_KEYS.includes(key.toUpperCase()) && value?.trim())
    .map(([, value]) => value!.trim())
  const previous = isWindows && explicit.length ? localListener(explicit[0]) : null

  if (explicit.length && (!previous || explicit.some(value => localListener(value)?.origin !== previous.origin))) {
    return {}
  }

  // A user NO_PROXY of `*` bypasses every proxy, but `*,localhost,…` bypasses none in curl or
  // urllib: inject nothing, as agent/proxy_bypass.py honours it (review S4).
  if (valuesAnyCase(userEnv, 'no_proxy').some(value => value.split(/[\s,]+/).includes('*'))) {
    return {}
  }

  // Each host is asked on its own: a PAC can send each one a different way.
  const answers = await Promise.all(
    hosts.map(async (host: string) => {
      // A PAC script that fails to load leaves Chromium itself going direct.
      const raw = await resolveProxy(`https://${host}/`).catch((): string => (previous ? 'UNKNOWN' : 'DIRECT'))

      return { host, kind: pacKind(raw)[0] || 'DIRECT', proxy: proxyUrlFromPac(raw) }
    })
  )

  const routed = answers.filter(answer => answer.kind !== 'DIRECT')
  const proxies = new Set(routed.map(answer => answer.proxy))

  // Do not weaken an existing proxy requirement. A partial PAC answer could
  // otherwise silently add api.github.com (or a private mirror) to NO_PROXY.
  if (!routed.length || (previous && routed.length !== answers.length)) {
    return {}
  }

  // One env proxy serves every host, so it is exported only when the system
  // sends each update host either through that one plain proxy or direct.
  if (proxies.size > 1 || proxies.has(null)) {
    const answered = routed.map(answer => `${answer.host}=${answer.kind}`).join(', ')

    note(`[updates] system proxy not passed to the update: ${answered} (only one plain PROXY answer can be)`)

    return {}
  }

  const proxy = routed[0].proxy as string
  if (previous) {
    const next = localListener(proxy)

    if (!next || next.origin === previous.origin) {
      return {}
    }
    if ((await listenerState(previous)) !== 'refused' || (await listenerState(next)) !== 'open') {
      return {}
    }
    note(`[updates] 旧回环代理 ${previous.host} 拒绝连接，本次更新使用系统代理 ${next.host}`)
  }

  const direct = answers.filter(answer => answer.kind === 'DIRECT').map(answer => answer.host)
  const noProxy = noProxyEnv(userEnv, direct, isWindows)

  return {
    ...Object.fromEntries(PROXY_SET_KEYS.map((key: string) => [key, proxy])),
    ...noProxy.env,
    [UPDATE_PROXY_MARKER]: [...PROXY_SET_KEYS, ...noProxy.added].join(',')
  }
}

/**
 * The system proxy env for an update child; empty outside Electron (unit tests, scripts).
 * Besides the public UPDATE_HOSTS, the checkout's origin and the user's configured package
 * indexes are asked too, so one the system sends direct stays direct.
 */
export async function updateProxyEnv(
  env: NodeJS.ProcessEnv = process.env,
  note?: (message: string) => void,
  updateRoot?: string,
  hermesHome?: string
): Promise<NodeJS.ProcessEnv> {
  const defaultSession = session?.defaultSession

  const hosts = [
    ...new Set([...UPDATE_HOSTS, ...(updateRoot ? configuredUpdateHosts(updateRoot, env, undefined, hermesHome) : [])])
  ]

  return defaultSession ? systemProxyEnv(env, url => defaultSession.resolveProxy(url), hosts, note) : {}
}
