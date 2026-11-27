import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** Follow esbuild's input graph so tooling-only packages don't enter the runtime notices. */
export async function writeNotices(...metafiles) {
  const roots = new Set()
  for (const meta of metafiles)
    for (const file of Object.keys(meta.inputs)) {
      const match = file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)
      if (match) roots.add(match[1])
    }
  const result = []
  for (const root of [...roots].sort()) {
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const names = (await readdir(root, { withFileTypes: true }))
      .filter((e) => e.isFile() && /^(licen[cs]es?|copying|notice|copyright)(?:[. -]|$)/i.test(e.name))
      .map((e) => e.name)
      .sort()
    const texts = []
    for (const name of names) texts.push(await readFile(join(root, name), 'utf8'))
    if (!texts.length) {
      // boolbase 1.0.0 declares ISC and its author in package.json but omits a license file.
      if (pkg.name === 'boolbase' && pkg.version === '1.0.0' && pkg.license === 'ISC')
        texts.push(await readFile(new URL('./licenses/boolbase-1.0.0.txt', import.meta.url), 'utf8'))
      else throw new Error('Missing license notice for ' + pkg.name)
    }
    result.push(pkg.name + ' ' + pkg.version + '\n' + texts.join('\n').trim())
  }
  await writeFile('dist/THIRD_PARTY_NOTICES.txt', result.join('\n\n' + '='.repeat(64) + '\n\n') + '\n')
}
