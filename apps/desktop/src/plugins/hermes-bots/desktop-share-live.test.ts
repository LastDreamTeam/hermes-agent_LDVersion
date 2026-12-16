// Opt in with HERMES_DESKTOP_LIVE_PYTHON=<repo test interpreter>. Uses two
// independent loopback gateways, three ticketed sockets and no user account.
// Only the model and Electron host wiring are test doubles.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

import { expect, it, vi } from 'vitest'

import { HermesGateway } from '@/api/client'

import { desktopRequestId, listDesktops, sendDesktopMessage } from './desktop-peers'
import {
  enroll,
  localBots,
  sharingStatus,
  startDesktopSharing,
  stopDesktopSharing,
  unshare
} from './desktop-share-service'
import type { ProfileRoute } from './types'

const app = vi.hoisted(() => ({
  call: vi.fn(),
  store: new Map<string, unknown>(),
  events: new Map<string, (event: unknown) => void>()
}))
vi.mock('@hermes/plugin-sdk', () => ({
  randomUuid: () => crypto.randomUUID(),
  host: {
    requestProfile: app.call,
    retainProfile: () => () => {},
    retainProfileSocket: () => () => {},
    onEvent: (name: string, listener: (event: unknown) => void) => {
      app.events.set(name, listener)
      return () => app.events.delete(name)
    },
    connections: async () => [{ id: 'server', kind: 'remote' }]
  }
}))
vi.mock('./canonical-chat', () => ({ CANONICAL_CHAT_TITLE: 'Bot Chat' }))
vi.mock('./shared', () => ({
  isBrowserBotHost: () => false,
  getPluginCtx: () => ({
    storage: {
      get: (k: string) => app.store.get(k),
      set: (k: string, v: unknown) => app.store.set(k, structuredClone(v)),
      remove: (k: string) => app.store.delete(k)
    }
  })
}))

const fixture = String.raw`import asyncio, json, os, sys, threading, time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, str(Path.cwd()))
user = Path(sys.argv[1]).resolve()
os.chdir(user)
def loopback(event, args):
    if event == "socket.connect" and isinstance(args[1], tuple) and args[1][0] not in ("::1", "127.0.0.1"):
        raise PermissionError("Test only allows loopback")
sys.addaudithook(loopback)
for key, folder in {"HOME": ".", "USERPROFILE": ".", "HERMES_HOME": ".hermes", "HERMES_RUNTIME_DIR": "run",
                    "TMP": "tmp", "TEMP":"tmp", "TMPDIR":"tmp", "APPDATA":"app", "LOCALAPPDATA":"local",
                    "XDG_DATA_HOME":"data", "XDG_CONFIG_HOME":"config", "XDG_CACHE_HOME":"cache", "PROGRAMDATA":"program"}.items():
    path = user / folder
    path.mkdir(exist_ok=True, mode=0o700)
    os.environ[key] = str(path)
os.environ.update(HERMES_DISABLE_LAZY_INSTALLS="1", HF_HUB_OFFLINE="1", DO_NOT_TRACK="1", HERMES_TELEMETRY="0",
                  HERMES_DISABLE_AUTO_UPDATE="1")
from tests.gateway.test_session_authorities_multiplex import _runner
from gateway.run_api import start_gateway_api, stop_gateway_api
from gateway.run_runtime import initialize_gateway_runtime
from gateway.runtime_ownership import process_ownership
from hermes_cli.install_identity import read_or_create_install_id

class Echo(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        turns = [m["content"] for m in body["messages"] if m["role"] == "user"]
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for text, finish in [("OK_", None), ("|".join(turns), "stop")]:
            delta = {"role": "assistant", "content": text}
            data = {"id":"echo", "model":body["model"], "choices":[{"index":0,"delta":delta,"finish_reason":finish}]}
            self.wfile.write(("data: " + json.dumps(data) + "\n\n").encode())
            self.wfile.flush()
            if not finish:
                time.sleep(2)
        self.wfile.write(b"data: [DONE]\n\n")

async def serve():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Echo)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/v1"
    os.environ.update(OPENAI_API_KEY="loopback-only", OPENAI_BASE_URL=url)
    home = user / ".hermes"
    homes = [("default", home), ("pilot", home / "profiles" / "pilot")]
    for _, folder in homes:
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "config.yaml").write_text(json.dumps({
            "model": {"provider":"custom", "default":"native-model", "base_url":url, "context_length":64000},
            "auxiliary": {"title_generation":{"enabled":False}}, "platform_toolsets": {"cli":[]}}))
    read_or_create_install_id(home)
    runner = _runner(home, homes)
    process_ownership.reserve([folder for _,folder in homes])
    await initialize_gateway_runtime(runner)
    listener = await start_gateway_api(runner)
    runner.session_runtime_descriptor["state"] = "ready"
    def ticket():
        value = runner.session_ticket_store.mint(profile_id=str(home.resolve()),subject="uid:desktop",purpose="interactive",scope="host")
        return listener.api_origin.replace("http:", "ws:") + "/api/ws?native_dial=test&ticket=" + value
    print("SOCKETS "+json.dumps([ticket(),ticket()]),flush=True)
    await asyncio.to_thread(sys.stdin.readline)
    await stop_gateway_api(listener)
    server.shutdown()
    server.server_close()
asyncio.run(serve())`

const python = process.env.HERMES_DESKTOP_LIVE_PYTHON
function gateway() {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-chat-'))
  const safe = [
    'PATH',
    'SYSTEMROOT',
    'SYSTEMDRIVE',
    'WINDIR',
    'COMSPEC',
    'PATHEXT',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE'
  ]
  const child = spawn(python!, ['-B', '-u', '-c', fixture, dir], {
    windowsHide: true,
    cwd: resolve(process.cwd(), '../..'),
    env: Object.fromEntries(safe.map(k => [k, process.env[k]])),
    stdio: ['pipe', 'pipe', 'inherit']
  })
  const exit = once(child, 'close')
  const urls = new Promise<[string, string]>((resolve, reject) => {
    child.on('error', reject)
    child.once('exit', () => reject(new Error('Test gateway exited before sending tickets')))
    createInterface({ input: child.stdout }).on('line', line => {
      if (line.startsWith('SOCKETS ')) {
        resolve(JSON.parse(line.slice(8)))
      }
    })
  })
  return {
    urls,
    close: async () => {
      child.stdin.end()
      const timer = setTimeout(() => child.kill(), 12_000)
      try {
        await exit
      } finally {
        clearTimeout(timer)
        rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
      }
    }
  }
}

it.runIf(python)(
  'relays a new thread and resumes it after a sharing restart, isolated from Bot Chat',
  async () => {
    vi.stubGlobal('window', { hermesDesktop: {}, location: { search: '' } })
    vi.stubGlobal('document', { documentElement: { lang: 'en' } })
    const desk = gateway()
    const server = gateway()
    const owner = new HermesGateway()
    const relay = new HermesGateway()
    const viewer = new HermesGateway()
    try {
      const [[local], [remote, web]] = await Promise.all([desk.urls, server.urls])
      await Promise.all([owner.connect(local), relay.connect(remote), viewer.connect(web)])
      const notifications: string[] = []
      for (const [connectionId, client] of [
        ['local', owner],
        ['server', relay]
      ] as const) {
        client.onEvent(event => {
          if (event.type === 'desktop.chat.pending') {
            notifications.push(event.type)
          }
          app.events.get(event.type)?.({ ...event, connectionId })
        })
      }
      const submitted: string[] = []
      app.call.mockImplementation(async (route: ProfileRoute, method: string, p: Record<string, unknown>) => {
        const socket = route.connectionId === 'server' ? relay : method === 'desktop.chat' ? viewer : owner
        if (method === 'prompt.submit') {
          submitted.push(String(p.session_id))
        }
        return socket.request(method, p)
      })
      const inventory = await localBots()
      const pilot = inventory.bots.find(b => b.profile === 'pilot')!
      const canonical = await owner.request<{ session_id: string }>('session.create', {
        profile: 'pilot',
        source: 'desktop',
        title: 'Bot Chat',
        hidden: true,
        follow_profile_config: true
      })
      startDesktopSharing()
      expect(
        await enroll({ gateway: 'server', name: 'PC', label: 'server', local: inventory.local, bots: [pilot] })
      ).toBe(true)
      const online = () => vi.waitFor(() => expect(sharingStatus().state).toBe('online'), { timeout: 15_000 })
      await online()
      const [device] = await listDesktops()
      expect(device.bots.map(b => b.profile)).toEqual(['pilot'])
      const thread = desktopRequestId()
      const request = desktopRequestId()
      const progress: string[] = []
      const opts = { thread, request, fresh: true, onProgress: (text: string) => progress.push(text) }
      expect(await sendDesktopMessage(device.id, 'pilot', 'FIRST', opts)).toBe('OK_FIRST')
      expect(notifications.length).toBeGreaterThan(0)
      expect(progress).toContain('OK_')
      expect(await sendDesktopMessage(device.id, 'pilot', 'FIRST', opts)).toBe('OK_FIRST')
      stopDesktopSharing()
      startDesktopSharing()
      await online()
      expect(await sendDesktopMessage(device.id, 'pilot', 'SECOND', { thread })).toBe('OK_FIRST|SECOND')
      expect(await sendDesktopMessage(device.id, 'pilot', 'MAIN')).toBe('OK_MAIN')
      expect(submitted).toEqual([submitted[0], submitted[0], canonical.session_id])
      expect(submitted[0]).not.toBe(canonical.session_id)
      await unshare()
      expect(await listDesktops()).toHaveLength(0)
    } finally {
      stopDesktopSharing()
      for (const client of [owner, relay, viewer]) {
        client.close()
      }
      vi.unstubAllGlobals()
      await Promise.all([desk.close(), server.close()])
    }
  },
  150_000
)
