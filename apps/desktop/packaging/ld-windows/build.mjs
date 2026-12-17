import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { icon, inspectPayload, requireOutside } from './payload.mjs'

const [source, output, tag, commit, compiler] = process.argv.slice(2)
if (!compiler || !/^ld-\d{4}\.\d{1,2}\.\d{1,2}\.\d{1,4}$/.test(tag)) {
  throw new Error('用法：node build.mjs <已校验目录> <输出目录> ld-YYYY.MM.DD.N <完整提交号> <makensis.exe>')
}
const input = resolve(source)
const out = resolve(output)
requireOutside(input, out)
const setup = join(out, 'Hermes-LD-Setup-x64.exe')
const script = fileURLToPath(new URL('./setup.nsi', import.meta.url))
if ([input, setup, icon, tmpdir()].some(p => /[$"\r\n]/.test(p))) throw new Error('路径含特殊字符。')
const { files, folders } = inspectPayload(input, commit)
mkdirSync(out, { recursive: true })
const temp = mkdtempSync(join(tmpdir(), 'ld-setup-'))
const manifest = join(temp, 'uninstall.nsh')
// Only remove files in this payload. Never recurse through user-created directories on uninstall.
writeFileSync(manifest, '\ufeff' + [
  ...files.map(path => 'Delete "$INSTDIR\\' + path + '"'),
  ...folders.reverse().map(path => 'RMDir "$INSTDIR\\' + path + '"'),
  '',
].join('\n'))
try {
  execFileSync(resolve(compiler), [
    '/NOCONFIG', '/INPUTCHARSET', 'UTF8', '/V2', '/WX', '/DAPPVERSION=' + tag.slice(3),
    '/DINPUT=' + input, '/DOUTPUT=' + setup, '/DICONFILE=' + icon,
    '/DUNINSTALL_LIST=' + manifest, script,
  ], { stdio: 'inherit' })
  console.log('已生成 ' + setup)
} finally {
  unlinkSync(manifest)
  rmdirSync(temp)
}
