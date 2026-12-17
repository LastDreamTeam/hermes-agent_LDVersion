import { existsSync, lstatSync, openSync, readSync, closeSync, readdirSync, readFileSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

export const icon = fileURLToPath(new URL('../../assets/icon.ico', import.meta.url))
export const metadata = 'resources/app.asar.unpacked/dist/hermes-build.json'

export function requireOutside(source, destination) {
  const path = relative(source, destination)
  if (!isAbsolute(path) && !/^\.\.(?:[\\/]|$)/.test(path)) {
    throw new Error('输出目录不能位于输入目录内。')
  }
}

function checkArchitecture(executable) {
  const file = openSync(executable, 'r')
  const header = Buffer.alloc(64)
  try {
    readSync(file, header, 0, 64, 0)
    const offset = header.readUInt32LE(60)
    if (header.readUInt16LE(0) === 0x5a4d && readSync(file, header, 0, 6, offset) === 6 &&
        header.readUInt32LE(0) === 0x4550 && header.readUInt16LE(4) === 0x8664) return
    throw new Error('Hermes.exe 必须是 x64 Windows 程序。')
  } finally {
    closeSync(file)
  }
}

export function inspectPayload(root, commit) {
  if (lstatSync(root).isSymbolicLink()) throw new Error('不支持链接目录。')
  const files = []
  const folders = []
  function visit(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const name = entry.name
      // Paths are embedded in a Unicode NSIS script. Never interpolate code, wildcards or user secrets.
      if ((!entry.isDirectory() && !entry.isFile()) || /[$"<>:|?*\r\n]/.test(name) ||
          /^(\.env(?:$|\.)|\.git$|uninstall\.exe$)|\.(?:key|jks|p12|pfx|keystore|pem|log)$/i.test(name)) {
        throw new Error('发现不应发布的文件、特殊路径或链接。')
      }
      const item = join(dir, name)
      if (entry.isDirectory()) {
        folders.push(item)
        visit(item)
      } else {
        files.push(item)
      }
    }
  }
  visit('')
  for (const path of ['Hermes.exe', 'resources/app.asar', 'resources/icon.ico', 'resources/install-stamp.json',
    'resources/app.asar.unpacked/dist/electron-main.mjs', 'resources/app.asar.unpacked/dist/index.html']) {
    if (!files.includes(join(path))) throw new Error('桌面包缺少 ' + path)
  }
  const stamp = JSON.parse(readFileSync(join(root, 'resources/install-stamp.json'), 'utf8'))
  if (!/^[0-9a-f]{40}$/.test(commit) || /^0+$/.test(commit) || stamp.commit !== commit ||
      stamp.branch !== 'main_ld' || stamp.distribution !== 'desktop-app' || stamp.dirty !== false || stamp.payload !== 'bootstrap') {
    throw new Error('安装标记与 main_ld 发布提交不符。')
  }
  checkArchitecture(join(root, 'Hermes.exe'))
  if (!readFileSync(icon).equals(readFileSync(join(root, 'resources/icon.ico')))) {
    throw new Error('桌面图标与 LD 发行图标不匹配。')
  }
  if (existsSync(join(root, metadata))) {
    const text = readFileSync(join(root, metadata), 'utf8')
    if (/[a-z]:[\\/]|\/(?:home|Users)\//i.test(text)) throw new Error('构建元数据含本机路径。')
  }
  return { files, folders }
}
