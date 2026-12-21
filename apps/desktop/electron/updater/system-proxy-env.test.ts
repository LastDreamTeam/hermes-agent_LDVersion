import { once } from 'node:events'
import fs from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { LOCAL_BYPASS, restoreUserProxyEnv, systemProxyEnv, updateProxyEnv, withUpdateProxy } from './system-proxy-env'

// Chromium's answer for the system proxy: only github.com goes through it, every other host direct.
vi.mock('electron', () => ({
  session: {
    defaultSession: {
      resolveProxy: async (url: string) => (new URL(url).hostname === 'github.com' ? 'PROXY 10.0.0.7:7890' : 'DIRECT')
    }
  }
}))

const pac = (answers: Record<string, string>) => async (url: string) => answers[new URL(url).hostname] ?? 'DIRECT'
const proxied = (value: string) => ({ HTTPS_PROXY: value, https_proxy: value, HTTP_PROXY: value, http_proxy: value })

describe('update child proxy env from the system proxy (#123387)', () => {
  it('switches only the Windows update child when a local proxy moves, with real loopback sockets', async () => {
    const open = async () => {
      const server = createServer(socket => socket.end())
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()

      if (!address || typeof address === 'string') {
        throw new Error('Expected a TCP address')
      }

      return { server, host: `127.0.0.1:${address.port}` }
    }
    const first = await open()
    const next = await open()
    const user = { Https_Proxy: `http://${first.host}`, ALL_PROXY: `http://${first.host}`, No_Proxy: 'private.local' }
    const resolve = pac({ 'github.com': `PROXY ${next.host}` })
    const patch = () => systemProxyEnv(user, resolve, ['github.com'], undefined, true)

    try {
      expect(await patch()).toEqual({})
      first.server.close()
      await once(first.server, 'close')
      expect(await systemProxyEnv(user, resolve, ['github.com', 'api.github.com'], undefined, true)).toEqual({})
      const child = withUpdateProxy(user, await patch())

      expect(child.HTTPS_PROXY).toBe(`http://${next.host}`)
      expect(child.ALL_PROXY).toBeUndefined()
      expect(child.Https_Proxy).toBeUndefined()
      expect(child.NO_PROXY?.split(',')).toContain('private.local')
      expect(restoreUserProxyEnv({ ...child }).HTTPS_PROXY).toBeUndefined()
      expect(user.Https_Proxy).toBe(`http://${first.host}`)
      next.server.close()
      await once(next.server, 'close')
      expect(await patch()).toEqual({})
    } finally {
      if (first.server.listening) {
        first.server.close()
      }
      if (next.server.listening) {
        next.server.close()
      }
    }
  }, 15_000)

  it('does not override authenticated or mixed proxies, bypass-all, or non-Windows settings', async () => {
    const resolve = vi.fn(async () => 'PROXY 127.0.0.1:7899')
    const local = { HTTPS_PROXY: 'http://127.0.0.1:7890' }

    for (const env of [
      { HTTPS_PROXY: 'http://user:secret@127.0.0.1:7890' },
      { ...local, HTTP_PROXY: 'http://corp:8123' },
      { ...local, NO_PROXY: '*' }
    ]) {
      expect(await systemProxyEnv(env, resolve, ['github.com'], undefined, true)).toEqual({})
    }
    expect(await systemProxyEnv(local, resolve, ['github.com'], undefined, false)).toEqual({})
    expect(resolve).not.toHaveBeenCalled()
  })

  it('hands the system proxy to children that read only proxy env, bypassing hosts the system sends direct', async () => {
    const env = await systemProxyEnv(
      { PATH: '/usr/bin' },
      pac({ 'github.com': 'PROXY 10.0.0.7:7890; DIRECT', 'pypi.org': 'PROXY 10.0.0.7:7890' }),
      ['github.com', 'registry.npmjs.org', 'pypi.org']
    )

    const noProxy = [...LOCAL_BYPASS, 'registry.npmjs.org'].join(',')

    expect(env).toEqual({
      ...proxied('http://10.0.0.7:7890'),
      NO_PROXY: noProxy,
      no_proxy: noProxy,
      HERMES_UPDATE_SYSTEM_PROXY: 'HTTPS_PROXY,https_proxy,HTTP_PROXY,http_proxy,NO_PROXY,no_proxy'
    })
  })

  it('bypasses loopback, private ranges, Tailscale and .local names a PAC sends direct', async () => {
    const env = await systemProxyEnv({}, pac({ 'github.com': 'PROXY 10.0.0.7:7890' }), ['github.com'])

    for (const entry of [
      '127.0.0.0/8',
      '10.0.0.0/8',
      '172.16.0.0/12',
      '192.168.0.0/16',
      '100.64.0.0/10',
      '::1',
      '.local',
      '.ts.net'
    ]) {
      expect(env.NO_PROXY?.split(',')).toContain(entry)
    }
  })

  it('leaves an explicit proxy env alone and adds nothing when the system goes direct', async () => {
    const asked: string[] = []

    const resolve = async (url: string) => {
      asked.push(url)

      return 'PROXY 10.0.0.9:1080'
    }

    expect(await systemProxyEnv({ https_proxy: 'http://corp:3128' }, resolve)).toEqual({})
    expect(asked).toEqual([])
    expect(await systemProxyEnv({}, async () => 'DIRECT')).toEqual({})
  })

  it('exports no SOCKS or TLS proxy, which urllib and npm cannot use, and says so', async () => {
    for (const answer of ['SOCKS 10.0.0.9:1080', 'SOCKS5 10.0.0.9:1080', 'HTTPS 10.0.0.9:443']) {
      const notes: string[] = []

      expect(
        await systemProxyEnv(
          {},
          async () => answer,
          ['github.com'],
          note => notes.push(note)
        )
      ).toEqual({})
      expect(notes.join()).toContain(`github.com=${answer.split(' ')[0]}`)
    }
  })

  it('never routes one host through the proxy the PAC chose for another', async () => {
    const notes: string[] = []

    const env = await systemProxyEnv(
      {},
      pac({ 'github.com': 'PROXY 10.0.0.7:7890', 'pypi.org': 'PROXY 10.0.0.8:3128' }),
      ['github.com', 'pypi.org'],
      note => notes.push(note)
    )

    expect(env).toEqual({})
    expect(notes).toHaveLength(1)
  })

  it("extends the user's own NO_PROXY instead of replacing it, and restores it for the relaunched app", async () => {
    const user = { PATH: '/usr/bin', NO_PROXY: 'corp.internal' }
    const env = await systemProxyEnv(user, pac({ 'github.com': 'PROXY 10.0.0.7:7890' }), ['github.com'])

    expect(env.NO_PROXY).toBe(['corp.internal', ...LOCAL_BYPASS].join(','))
    expect(env.no_proxy).toBe(env.NO_PROXY)
    expect(restoreUserProxyEnv({ ...user, ...env })).toEqual(user)
  })

  it('never reads a proxy an earlier update marked as the user setting', async () => {
    const first = await systemProxyEnv({}, pac({ 'github.com': 'PROXY 10.0.0.7:7890' }), ['github.com'])
    // The system proxy moved; an env still carrying the first answer must not pin it.
    const next = await systemProxyEnv(first, pac({ 'github.com': 'PROXY 10.0.0.42:8080' }), ['github.com'])

    expect(next.HTTPS_PROXY).toBe('http://10.0.0.42:8080')
  })

  it('reads proxy settings in any letter case, as urllib and Windows do', async () => {
    const github = pac({ 'github.com': 'PROXY 10.0.0.7:7890' })

    expect(await systemProxyEnv({ Https_Proxy: 'http://explicit.corp:3128' }, github, ['github.com'])).toEqual({})

    // Windows hands the child one variable per case-insensitive name: the user's No_Proxy entries
    // must survive in the value the update sets, and come back alone after the relaunch restore.
    const user = { No_Proxy: 'corp.internal' }
    const env = await systemProxyEnv(user, github, ['github.com'], () => {}, true)
    const restored = restoreUserProxyEnv({ ...user, ...env })

    expect(env.NO_PROXY?.split(',')).toContain('corp.internal')
    expect(env.HERMES_UPDATE_SYSTEM_PROXY?.split(',')).not.toContain('NO_PROXY')
    expect(
      new Set(
        Object.entries(restored)
          .filter(([key]) => key.toLowerCase() === 'no_proxy')
          .map(([, v]) => v)
      )
    ).toEqual(new Set(['corp.internal']))
  })

  it("keeps a fork origin and the user's package mirrors direct when the system sends them direct (S2)", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-update-hosts-'))

    try {
      fs.mkdirSync(path.join(root, '.git'))
      fs.writeFileSync(
        path.join(root, '.git', 'config'),
        '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://git.corp.example/me/hermes-agent.git\n'
      )
      fs.writeFileSync(path.join(root, 'npmrc'), 'registry=https://npm.corp.example/\n')
      const user = { UV_INDEX_URL: 'https://pypi.corp.example/simple', npm_config_userconfig: path.join(root, 'npmrc') }

      const env = await updateProxyEnv(user, undefined, root)

      for (const mirror of ['git.corp.example', 'pypi.corp.example', 'npm.corp.example']) {
        expect(env.NO_PROXY?.split(',')).toContain(mirror)
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it("keeps the npm mirror of the profile's $HERMES_HOME/npmrc direct, as the update's pnpm reads it", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-update-hosts-'))

    try {
      fs.mkdirSync(path.join(root, '.git'))
      fs.writeFileSync(path.join(root, '.git', 'config'), '[remote "origin"]\n\turl = https://github.com/x/y.git\n')
      const hermesHome = path.join(root, 'home')
      fs.mkdirSync(hermesHome)
      fs.writeFileSync(path.join(hermesHome, 'npmrc'), 'registry=http://npm.lan.example:4873/\n')

      const env = await updateProxyEnv({}, undefined, root, hermesHome)

      expect(env.NO_PROXY?.split(',')).toContain('npm.lan.example')
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })

  it('injects nothing over a user NO_PROXY of *, which curl and urllib read as bypass-all only alone (S4)', async () => {
    const github = pac({ 'github.com': 'PROXY 10.0.0.7:7890' })

    expect(await systemProxyEnv({ no_proxy: '*' }, github, ['github.com'])).toEqual({})
  })
})
