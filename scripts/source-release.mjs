import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const name = 'knomi-' + pkg.version
const release = join(root, 'release'),
  temporary = join(release, randomUUID() + '.tmp')
const stage = await mkdtemp(join(tmpdir(), 'knomi-source-'))
const included = [
  '.gitignore',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'README.md',
  'README.en.md',
  'package.json',
  'package-lock.json',
  'config.example.json',
  'tsconfig.json',
  'src',
  'assets',
  'docs',
  'examples',
  'extensions',
  'scripts',
  'tests'
]
const filenames = []
async function stagePath(relative) {
  const file = join(root, relative),
    meta = await lstat(file),
    leaf = basename(relative)
  if (
    meta.isSymbolicLink() ||
    /^(?:\.git|node_modules|\.env(?:\..*)?|models\.json|.*\.sqlite(?:[-.].*)?|.*\.(?:pem|key|p12))$/i.test(
      leaf
    )
  )
    throw new Error('Unexpected private path in source tree: ' + relative)
  if (meta.isDirectory()) {
    for (const child of (await readdir(file)).sort()) await stagePath(join(relative, child))
    return
  }
  if (!meta.isFile()) throw new Error('Unsupported file: ' + relative)
  const contents = (await readFile(file)).toString('latin1')
  if (
    /sk-[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{28,}|github_pat_[A-Za-z0-9_]{30,}|-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/.test(
      contents
    )
  )
    throw new Error('Potential credential in ' + relative)
  const target = join(stage, name, relative)
  await mkdir(dirname(target), { recursive: true })
  await copyFile(file, target)
  filenames.push(relative)
}
try {
  await mkdir(release, { recursive: true })
  for (const path of included) await stagePath(path)
  const archive = join(release, name + '-source.tar.gz')
  execFileSync('tar', ['-czf', temporary, '-C', stage, name], {
    env: { ...process.env, COPYFILE_DISABLE: '1', LC_ALL: 'C' }
  })
  await rename(temporary, archive)
  console.log(archive + ' · ' + filenames.length + ' source files')
} finally {
  await rm(stage, { recursive: true, force: true })
  await rm(temporary, { force: true })
}
