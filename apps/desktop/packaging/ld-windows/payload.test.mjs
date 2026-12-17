import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { icon, inspectPayload, metadata, requireOutside } from './payload.mjs'

const commit = 'a'.repeat(40)
const prepare = fileURLToPath(new URL('./prepare.mjs', import.meta.url))

function payload(t) {
  const root = mkdtempSync(join(tmpdir(), 'ld-payload-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dist = dirname(join(root, metadata))
  mkdirSync(dist, { recursive: true })
  writeFileSync(join(dist, 'index.html'), '')
  writeFileSync(join(dist, 'electron-main.mjs'), '')
  writeFileSync(join(root, 'resources/app.asar'), '')
  copyFileSync(icon, join(root, 'resources/icon.ico'))
  const header = Buffer.alloc(70)
  header.writeUInt16LE(0x5a4d)
  header.writeUInt32LE(64, 60)
  header.writeUInt32LE(0x4550, 64)
  header.writeUInt16LE(0x8664, 68)
  writeFileSync(join(root, 'Hermes.exe'), header)
  const stamp = { commit, branch: 'main_ld', dirty: false, payload: 'bootstrap', distribution: 'desktop-app' }
  const setStamp = overrides => writeFileSync(join(root, 'resources/install-stamp.json'), JSON.stringify({ ...stamp, ...overrides }))
  setStamp({})
  return { root, dist, setStamp }
}

test('构建前脱敏可重复执行，保留输入哈希，打包后拒绝含本地路径的元数据', t => {
  const { root, dist } = payload(t)
  const build = join(root, metadata)
  const input = { name: 'icons', hash: commit }
  writeFileSync(build, JSON.stringify({ product: 'desktop', inputs: { prepared: [{ ...input, path: 'C:\\Users\\sample\\app' }] } }))
  assert.throws(() => inspectPayload(root, commit), /本机路径/)
  for (let i = 0; i < 2; i++) execFileSync(process.execPath, [prepare, '--before-pack', dist])
  assert.deepEqual(JSON.parse(readFileSync(build)).inputs.prepared, [input])
  assert.equal(inspectPayload(root, commit).files.length, 7)
})

test('拒绝错误分支、脏构建、提交号不符和混入密钥', t => {
  const { root, setStamp } = payload(t)
  for (const change of [{ branch: 'main' }, { dirty: true }, { commit: 'b'.repeat(40) }]) {
    setStamp(change)
    assert.throws(() => inspectPayload(root, commit), /main_ld/)
  }
  setStamp({})
  writeFileSync(join(root, '.env.local'), '')
  assert.throws(() => inspectPayload(root, commit), /不应发布/)
  assert.throws(() => requireOutside(root, join(root, 'release')), /输出目录/)
})
