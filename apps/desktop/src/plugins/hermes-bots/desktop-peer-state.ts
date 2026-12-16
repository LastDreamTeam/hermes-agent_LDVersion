import { getPluginCtx } from './shared'

interface PeerState {
  recent: string[]
  threads: Record<string, string | null>
}

const slot = (device: string) => 'desktop-relay-v2:' + device

function read(device: string): PeerState {
  return getPluginCtx()?.storage.get<PeerState | null>(slot(device), null) ?? { recent: [], threads: {} }
}

function write(device: string, state: PeerState) {
  getPluginCtx()?.storage.set(slot(device), state)
  // The storage adapter may silently reject writes when out of space. A new
  // local admission is unsafe until we know the identity can be retained.
  if (JSON.stringify(read(device)) !== JSON.stringify(state)) {
    throw new Error('未能保存桌面对话标识。')
  }
}

export function forgetPeerState(device: string) {
  getPluginCtx()?.storage.remove(slot(device))
}

// This local guard supplements the gateway's claim lock. Even a duplicate
// claim after restarting Desktop must not reopen a turn on a different chat.
export function acceptClaim(device: string, request: string) {
  const state = read(device)
  if (state.recent.includes(request)) {
    return false
  }
  state.recent = [request, ...state.recent.slice(0, 255)]
  write(device, state)
  return true
}

export function peerThread(device: string, profile: string, thread: string, fresh: boolean) {
  const id = JSON.stringify([profile, thread])
  const session = read(device).threads[id]
  if (typeof session === 'string' && session) {
    return { session }
  }
  if (!fresh || session !== undefined) {
    // null is an uncertain create, e.g. lost acknowledgement. Never mint again.
    throw new Error('无法核实原对话，请在本机检查。')
  }
  return {
    reserve() {
      const state = read(device)
      if (state.threads[id] !== undefined) {
        throw new Error('对话已在创建。')
      }
      state.threads[id] = null
      write(device, state)
    },
    remember(created: string) {
      const state = read(device)
      if (!created || state.threads[id] !== null) {
        throw new Error('对话绑定已失效。')
      }
      state.threads[id] = created
      write(device, state)
    }
  }
}
