import { packager } from '@electron/packager'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
const root = fileURLToPath(new URL('../',import.meta.url))
const [platform = process.platform, arch = process.arch] = process.argv.slice(2)
if (!['darwin','win32','linux'].includes(platform) || !['arm64','x64'].includes(arch)) throw new Error('Use darwin, win32 or linux with arm64 or x64')
const files = await packager({
  dir: root, out: join(root,'release'), name: 'knomi', executableName: 'knomi',
  platform, arch, appBundleId: 'dev.knomi.desktop', appCategoryType: 'public.app-category.developer-tools',
  icon: platform === 'darwin' ? join(root,'assets','knomi.icns') : platform === 'win32' ? join(root,'assets','knomi.ico') : undefined,
  asar: true, overwrite: true, prune: false,
  ignore: [/^\/(?=.)(?!assets(?:\/|$)|dist(?:\/|$)|extensions(?:\/|$)|package\.json$|LICENSE$|THIRD_PARTY_NOTICES\.md$)/, /^\/dist\/ui\//],
})
if (platform === 'darwin' && process.platform === 'darwin') {
  for (const directory of files) {
    const bundle = join(directory,'knomi.app')
    execFileSync('/usr/bin/codesign',['--force','--deep','--sign','-','--preserve-metadata=entitlements',bundle])
    execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',bundle])
  }
}
console.log(files.join('\n'))
