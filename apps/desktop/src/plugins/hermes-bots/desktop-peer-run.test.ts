import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { runDesktopChat } from './desktop-peer-run'
import type { ProfileRoute } from './types'

const { request, retain, release } = vi.hoisted(() => ({
  request: vi.fn(),
  retain: vi.fn(),
  release: vi.fn()
}))

vi.mock('@hermes/plugin-sdk', () => ({ host: { requestProfile: request, retainProfile: retain } }))
vi.mock('./canonical-chat', () => ({ CANONICAL_CHAT_TITLE: 'Bot Chat' }))

const local: ProfileRoute = { connectionId: 'local', mode: 'local', profile: 'pilot', targetProfile: 'pilot' }
const active = () => true
const input = '  你好！\n这是纯文本。  '
const listing = { sessions: [{ id: 'root', root_title: 'Bot Chat', title: 'part 2', resolved_id: 'tip' }] }
const idle = { session_id: 'tip', queue_held: false, running: false, open_requests: [], pending: [], prompts: [] }
const ack = { ref: { session_id: 'tip', profile_id: 'local-home' }, admission_id: 'turn', status: 'started' }
const done = {
  ...ack,
  status: 'terminal',
  outcome: 'completed',
  result: { final_response: '这次的回复', messages: ['other content'] },
  usage: { sensitive: true }
}
const run = (allowed = active) => runDesktopChat(local, 'event-1', input, allowed)

function ready() {
  request.mockResolvedValueOnce(listing).mockResolvedValueOnce(idle)
}

beforeEach(() => {
  vi.resetAllMocks()
  retain.mockResolvedValue(release)
})
afterEach(() => vi.useRealTimers())

describe('local Desktop peer chat', () => {
  it('pins the local owner across a compressed chat and returns only the exact completed admission', async () => {
    vi.useFakeTimers()
    ready()
    request.mockResolvedValueOnce(ack).mockResolvedValueOnce(ack).mockResolvedValueOnce(done)
    const answer = run()
    await vi.advanceTimersByTimeAsync(1500)
    await expect(answer).resolves.toBe('这次的回复')
    expect(retain).toHaveBeenCalledWith(local)
    expect(
      request.mock.calls.every(([route, , params]) => route.connectionId === 'local' && params.profile === 'pilot')
    ).toBe(true)
    expect(request.mock.calls.map(([, method]) => method)).toEqual([
      'session.list',
      'session.resume',
      'prompt.submit',
      'prompt.receipt',
      'prompt.receipt'
    ])
    expect(request.mock.calls[0][2]).toMatchObject({ title: 'Bot Chat', include_hidden: true })
    expect(request.mock.calls[1][2]).toMatchObject({ session_id: 'tip', omit_messages: true })
    expect(request.mock.calls[2][2]).toEqual({
      profile: 'pilot',
      session_id: 'tip',
      submission_id: 'desktop-peer:event-1',
      text: input,
      attachments: null
    })
    expect(request.mock.calls[3][2]).toEqual({
      profile: 'pilot',
      session_id: 'tip',
      admission_id: 'turn',
      include_result: true
    })
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('rejects remote routes, aliases, commands and revoked access before dialing', async () => {
    for (const route of [{ connectionId: 'remote' }, { mode: 'remote' as const }, { targetProfile: 'another' }]) {
      await expect(runDesktopChat({ ...local, ...route }, 'id', input, active)).rejects.toThrow('本机')
    }
    await expect(runDesktopChat(local, 'id', '\n /new', active)).rejects.toThrow('斜杠')
    await expect(run(() => false)).rejects.toThrow('授权')
    expect(retain).not.toHaveBeenCalled()
  })

  it('never adopts a side chat or creates a replacement when the registry has no exact match', async () => {
    request.mockResolvedValueOnce({ sessions: [{ id: 'other', title: 'Bot Chat', root_title: 'some project' }] })
    await expect(run()).rejects.toThrow('先在本机打开')
    expect(request).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it.each([{ queue_held: true }, { running: true }, { prompts: [{}] }, { pending: [{}] }])(
    'never submits over a held or busy chat %o',
    async patch => {
      request.mockResolvedValueOnce(listing).mockResolvedValueOnce({ ...idle, ...patch })
      await expect(run()).rejects.toThrow('等待')
      expect(request).toHaveBeenCalledTimes(2)
    }
  )

  it.each([{ session_id: 'other' }, { info: { profile_name: 'other' } }])(
    'rejects an unexpected route after resume %o',
    async patch => {
      request.mockResolvedValueOnce(listing).mockResolvedValueOnce({ ...idle, ...patch })
      await expect(run()).rejects.toThrow('对话归属')
      expect(request).toHaveBeenCalledTimes(2)
    }
  )

  it('sends just once when a concurrent request arrives and the admission acknowledgement is lost', async () => {
    ready()
    request.mockRejectedValueOnce(new Error('sensitive local detail'))
    const first = run()
    await expect(run()).rejects.toThrow('等待')
    await expect(first).rejects.toThrow('无法确认本机是否已接收消息')
    expect(request).toHaveBeenCalledTimes(3)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it.each([
    { admission_id: 'another' },
    { ref: { ...ack.ref, profile_id: 'another' } },
    { ref: { ...ack.ref, session_id: 'another' } },
    { status: 'unknown' },
    { outcome: 'interrupted' },
    { result: { failed: true, final_response: 'sensitive' } },
    { result: { final_response: '   ' } }
  ])('withholds mismatched and unsuccessful results %o', async patch => {
    ready()
    request.mockResolvedValueOnce(ack).mockResolvedValueOnce({ ...done, ...patch })
    await expect(run()).rejects.toThrow(/尚未确认本轮回复|未成功回复/)
    expect(request).toHaveBeenCalledTimes(4)
  })

  it('checks revocation before submission and again after the final receipt', async () => {
    request.mockResolvedValueOnce(listing).mockResolvedValueOnce(idle)
    await expect(run(() => request.mock.calls.length < 2)).rejects.toThrow('授权')
    expect(request).toHaveBeenCalledTimes(2)
    ready()
    request.mockResolvedValueOnce(ack).mockResolvedValueOnce(done)
    await expect(run(() => request.mock.calls.length < 6)).rejects.toThrow('授权')
    expect(release).toHaveBeenCalledTimes(2)
  })

  it.each(['denied', 'offline', 'disposed'])('fails closed when the last authorization check is %s', async reason => {
    ready()
    let enabled = true
    const verify = vi.fn(async () => {
      if (reason === 'offline') {
        throw new Error('sensitive local detail')
      }
      if (reason === 'disposed') {
        enabled = false
      }

      return reason !== 'denied'
    })

    await expect(runDesktopChat(local, 'event-1', input, () => enabled, verify)).rejects.toThrow('授权')
    expect(verify).toHaveBeenCalledTimes(1)
    expect(request.mock.calls.map(([, method]) => method)).toEqual(['session.list', 'session.resume'])
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('stops polling without resubmission after five minutes', async () => {
    vi.useFakeTimers()
    ready()
    request.mockResolvedValue(ack)
    const expired = expect(run()).rejects.toThrow('尚未确认')
    await vi.advanceTimersByTimeAsync(300_000)
    await expired
    expect(request.mock.calls.filter(([, method]) => method === 'prompt.submit')).toHaveLength(1)
    expect(release).toHaveBeenCalledTimes(1)
  })
})
