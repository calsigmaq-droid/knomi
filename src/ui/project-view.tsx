import {useText} from './language.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow,
  Background,
  Controls,
  MarkerType,
  Position,
  ReactFlowProvider,
  useReactFlow
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import dagre from '@dagrejs/dagre'
import { ChevronLeft, ChevronRight, FileText, Folder, FolderOpen, Network, Upload, X } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import type { LibraryView, ProjectGraph } from '../features.js'
import { IconButton, leaf } from './controls.js'
import type { Action } from './controls.js'

const kinds = { project: '项目根', component: '组件', entry: '入口', dependency: '依赖' }
const nodeSize = {width: 145, height: 47}
function Canvas({ graph }: { graph: ProjectGraph }) {
  const ui=useText()

  const [focus, setFocus] = useState('project'),
    [all, setAll] = useState(false),
    [page, setPage] = useState(0)
  const flow = useReactFlow()
  const stage = useRef<HTMLDivElement>(null),
    [size, setSize] = useState({ width: 420, height: 420 })
  useEffect(() => {
    if (!stage.current) return
    const observer = new ResizeObserver(([entry]) =>
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    )
    observer.observe(stage.current)
    return () => observer.disconnect()
  }, [graph.nodes.length > 0])
  const current = graph.nodes.find((n) => n.id === focus) ?? graph.nodes[0]
  const related = graph.edges.filter((e) => e.from === current?.id || e.to === current?.id)
  const neighbors = [...new Set(related.map((e) => (e.from === current?.id ? e.to : e.from)))]
  const model = useMemo(() => {
    if (!current) return { nodes: [], edges: [] }
    const ids = new Set([current.id, ...neighbors.slice(page * 6, page * 6 + 6)])
    const visible = graph.nodes.filter((n) => all || ids.has(n.id)),
      active = new Set(visible.map((n) => n.id))
    const links = graph.edges.filter((e) => active.has(e.from) && active.has(e.to))
    const candidates = ['TB', 'LR'].map((direction) => {
      const layout = new dagre.graphlib.Graph()
      layout.setGraph({ rankdir: direction, nodesep: 18, ranksep: 42, marginx: 12, marginy: 12 })
      layout.setDefaultEdgeLabel(() => ({}))
      for (const n of visible) layout.setNode(n.id, { ...nodeSize })
      for (const e of links) layout.setEdge(e.from, e.to)
      dagre.layout(layout)
      const extent = layout.graph()
      return { layout, direction, scale: Math.min(size.width / extent.width!, size.height / extent.height!) }
    })
    const { layout, direction } = candidates.sort((a, b) => b.scale - a.scale)[0]
    return {
      nodes: visible.map((n) => ({
        id: n.id,
        initialWidth: nodeSize.width,
        initialHeight: nodeSize.height,
        position: { x: layout.node(n.id).x - nodeSize.width / 2, y: layout.node(n.id).y - nodeSize.height / 2 },
        sourcePosition: direction === 'TB' ? Position.Bottom : Position.Right,
        targetPosition: direction === 'TB' ? Position.Top : Position.Left,
        className: 'kg-node kg-' + n.kind + (n.id === current.id ? ' focused' : ''),
        data: {
          label: (
            <>
              <small>{ui(kinds[n.kind])}</small>
              <span title={n.label}>{n.label}</span>
            </>
          )
        }
      })),
      edges: links.map((e, i) => ({
        id: 'edge-' + i,
        source: e.from,
        target: e.to,
        label: e.manual?e.relation:ui(e.relation),
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed }
      }))
    }
  }, [graph, current?.id, all, page, size.width, size.height,ui])
  useEffect(() => {
    const timer = setTimeout(() => void flow.fitView({ padding: 0.12, maxZoom: 1.25 }), 70)
    return () => clearTimeout(timer)
  }, [model, flow.fitView])
  if (!current)
    return (
      <div className="page-empty">
        <Network />
        <p>{ui("此项目还没有知识图谱")}</p>
      </div>
    )
  const select = (id: string) => {
    setFocus(id)
    setPage(0)
  }
  return (
    <>
      <div className="graph-options">
        <select aria-label={ui("定位图谱节点")} value={current.id} onChange={(e) => select(e.target.value)}>
          {graph.nodes.map((n) => (
            <option key={n.id} value={n.id}>
              {ui(kinds[n.kind])} · {n.label}
            </option>
          ))}
        </select>
        <button className="secondary" onClick={() => setAll(!all)}>
          {all ? ui("邻接图") : ui("全图")}
        </button>
      </div>
      <div className="graph-stage" ref={stage}>
        <ReactFlow
          nodes={model.nodes}
          edges={model.edges}
          onNodeClick={(_e, n) => select(n.id)}
          fitView
          minZoom={0.04}
          maxZoom={3}
          nodesDraggable={false}
          nodesConnectable={false}
          onlyRenderVisibleElements
        >
          <Background gap={17} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <div className="graph-detail">
        <div className="spread">
          <h3>{current.label}</h3>
          <small>r{graph.revision}</small>
        </div>
        <p>{current.description}</p>
        {current.note && <p>{current.note}</p>}
        <div className="evidence">
          {current.evidence.map((p, i) => (
            <code key={i}>{p}</code>
          ))}
        </div>
        {neighbors.length > 6 && !all && (
          <div className="button-row">
            <IconButton label={ui("上一组关系")} disabled={!page} onClick={() => setPage(page - 1)}>
              <ChevronLeft />
            </IconButton>
            <small>{ui(" 关联 ")}{page * 6 + 1}–{Math.min(page * 6 + 6, neighbors.length)} / {neighbors.length}
            </small>
            <IconButton
              label={ui("下一组关系")}
              disabled={page * 6 + 6 >= neighbors.length}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight />
            </IconButton>
          </div>
        )}
      </div>
    </>
  )
}
export function Inspector({
  view,
  file,
  close
}: {
  view: LibraryView
  file?: { path: string; text: string }
  close: () => void
}) {
  const ui=useText()

  return (
    <section className="inspector">
      <header className="spread">
        <h2>
          {file ? (
            <>
              <FileText />
              {leaf(file.path)}
            </>
          ) : (
            <>
              <Network />{ui(" 项目知识图谱 ")}</>
          )}
        </h2>
        <IconButton label={ui("收起详情")} onClick={close}>
          <X />
        </IconButton>
      </header>
      {file ? (
        <div className="file-reader">
          {file.path.endsWith('.md') ? (
            <ReactMarkdown skipHtml components={{ img: ({ alt }) => <span>{alt}</span> }}>
              {file.text}
            </ReactMarkdown>
          ) : (
            <pre>{file.text}</pre>
          )}
        </div>
      ) : (
        <ReactFlowProvider>
          <Canvas graph={view.graph} />
        </ReactFlowProvider>
      )}
    </section>
  )
}
function FileBranches({paths,prefix='',open}:{paths:string[];prefix?:string;open:(path:string)=>void}) {
  const children=new Map<string,string[]>()
  for(const path of paths) {
    const name=path.slice(prefix.length).split('/')[0]
    if(name) children.set(name,[...(children.get(name)??[]),path])
  }
  return <>{[...children].map(([name,items])=>{
    const path=prefix+name
    if(items.length===1&&items[0]===path) return <button key={path} onClick={()=>open(path)}><FileText/>{name}</button>
    return <details key={path} open><summary><Folder/>{name}</summary><div className="tree-branch"><FileBranches paths={items} prefix={path+'/'} open={open}/></div></details>
  })}</>
}
export function FileNavigator({
  view,
  open,
  act,
  refresh,
  close
}: {
  view: LibraryView
  open: (p: string) => void
  act: Action
  refresh: () => void
  close: () => void
}) {
  const ui=useText()

  const [expanded, setExpanded] = useState(true)
  return (
    <section className="file-navigator" aria-label={ui("附加文件导航")}>
      <header className="spread">
        <h3>
          <FolderOpen />{ui(" 项目附加文件 ")}</h3>
        <div>
          <IconButton
            label={ui("导入附加文件")}
            onClick={async () => {
              if (await act({ type: 'importFile' })) refresh()
            }}
          >
            <Upload />
          </IconButton>
          <IconButton label={ui("打开系统目录")} onClick={() => void act({ type: 'revealLibrary' })}>
            <FolderOpen />
          </IconButton>
          <IconButton label={ui("收起文件导航")} onClick={close}>
            <X />
          </IconButton>
        </div>
      </header>
      <div className="tree">
        {view.files
          .filter((f) => !f.path.startsWith('files/'))
          .map((f) => (
            <button key={f.path} onClick={() => open(f.path)}>
              <FileText />
              {f.path}
            </button>
          ))}
        <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
          <Folder />
          files
        </button>
        {expanded && <div className="tree-branch"><FileBranches paths={view.files.map(f=>f.path).filter(p=>p.startsWith('files/'))} prefix="files/" open={open}/></div>}
      </div>
    </section>
  )
}
