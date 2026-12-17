import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { inspectPayload, metadata, requireOutside } from './payload.mjs'

const [source, target, commit] = process.argv.slice(2)
if (source === '--before-pack' && target) {
  // The local cache records absolute paths. Sanitize before Electron computes ASAR integrity hashes.
  const build = resolve(target, basename(metadata))
  if (existsSync(build)) {
    if (!lstatSync(build).isFile()) throw new Error('构建缓存必须为普通文件。')
    const info = JSON.parse(readFileSync(build, 'utf8'))
    if (info.product !== 'desktop') throw new Error('不是桌面版构建缓存。')
    for (const input of info.inputs?.prepared ?? []) delete input.path
    const safe = JSON.stringify(info) + '\n'
    if (/[a-z]:[\\/]|\/(?:home|Users)\//i.test(safe)) throw new Error('构建元数据含其他本机路径。')
    writeFileSync(build, safe)
    console.log('桌面版构建路径已脱敏。')
  }
} else {
  if (!commit) throw new Error('用法：node prepare.mjs --before-pack <dist> 或 node prepare.mjs <win-unpacked> <新目录> <main_ld 完整提交号>')
  const from = resolve(source)
  const to = resolve(target)
  requireOutside(from, to)
  if (existsSync(to)) throw new Error('请指定尚未创建的中转目录。')
  const { files, folders } = inspectPayload(from, commit)
  mkdirSync(to)
  for (const dir of folders) mkdirSync(join(to, dir))
  for (const file of files) copyFileSync(join(from, file), join(to, file))
  console.log('已校验桌面包，共 ' + files.length + ' 个文件。')
}
