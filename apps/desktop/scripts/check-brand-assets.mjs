// Run against compiled renderers. Checking only the PNGs on disk misses stale
// CDN URLs in the actual page, even when the package contains the new artwork.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const roots = process.argv.slice(2)
assert(roots.length, 'Pass a built WebApp or Desktop renderer directory')

for (const root of roots) {
  const manifest = JSON.parse(readFileSync(join(root, 'renderer-manifest.json'), 'utf8'))
  const html = readFileSync(join(root, 'index.html'), 'utf8')
  const links = [...html.matchAll(/<link\b[^>]+>/gi)].map(match => match[0])

  for (const name of ['nous-girl.png', 'nous-girl-dark.png', 'apple-touch-icon.png']) {
    const file = manifest[`public/${name}`]?.file
    assert(file?.startsWith('assets/') && file.endsWith('.png'), `Missing versioned ${name} in ${root}`)
    assert(readFileSync(join(root, file)).equals(readFileSync(join(root, name))), `Mismatched ${file}`)
    assert(Object.values(manifest).some(chunk => chunk.assets?.includes(file)), `Unused ${file}`)
  }

  const icon = manifest['public/apple-touch-icon.png'].file
  for (const rel of ['icon', 'shortcut icon', 'apple-touch-icon']) {
    const matching = links.filter(link => link.includes(`rel="${rel}"`))
    assert.equal(matching.length, 1, `Expected one ${rel} link`)
    assert(matching[0].includes(`href="./${icon}"`), `Stale ${rel} link in ${root}`)
  }
  console.log(`Brand assets verified in ${root}`)
}
