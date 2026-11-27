import { constants } from 'node:fs'
import { copyFile, link, mkdir, readFile, realpath, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { ProjectLibrary } from '../dist/library.js'

const project = process.argv[2]
if (!project || process.argv.length !== 3)
  throw new Error('Usage: npm run example:graph -- <path to the Claude Code reference checkout>')
const defaultBase =
  process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support')
    : process.platform === 'win32'
      ? process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
      : process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
const data = resolve(process.env.KNOMI_HOME || join(defaultBase, 'knomi'))
await mkdir(data, { recursive: true, mode: 0o700 })
const library = new ProjectLibrary(await realpath(data), await realpath(project))
const example = new URL('../extensions/graphs/claude-code/graph.json', import.meta.url)
const publicGraph = JSON.parse(await readFile(example, 'utf8'))
const present = library.graph()
if (present.revision)
  throw new Error('This project already has a graph. Open Project graph in knomi to maintain it.')
const temp = join(library.directory, randomUUID() + '.tmp')
try {
  await copyFile(example, temp, constants.COPYFILE_EXCL)
  await link(temp, join(library.directory, 'graph.json'))
} finally {
  await unlink(temp).catch(() => {})
}
const installed = library.graph()
if (installed.nodes.length !== publicGraph.nodes.length) throw new Error('Graph verification failed')
console.log('Project library:', library.directory)
console.log(installed.nodes.length + ' nodes, ' + installed.edges.length + ' relationships')
