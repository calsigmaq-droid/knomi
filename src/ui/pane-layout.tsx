import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { AppSettings } from '../preferences.js'
import type { Action } from './controls.js'
import { useText } from './language.js'

type Side = 'sidebarWidth' | 'detailWidth'
interface Size {
  value: number
  min: number
  max: number
}
const clamp = (n: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, n)))
export function paneSizes(
  width: number,
  collapsed: boolean,
  details: boolean,
  left: number | null,
  right: number | null
): Record<Side, Size> {
  const sideMin = Math.min(148, Math.round(width * 0.22))
  const sideMax = Math.max(
    sideMin,
    Math.min(560, width - Math.min(300, width * 0.36) - (details ? Math.min(200, width * 0.26) : 0))
  )
  const side = clamp(left ?? (width > 900 ? 228 : 190), sideMin, sideMax)
  const main = width - (collapsed ? 0 : side)
  const detailMin = Math.min(220, Math.round(main * 0.36)),
    detailMax = main - Math.min(290, Math.round(main * 0.45))
  return {
    sidebarWidth: { value: side, min: sideMin, max: sideMax },
    detailWidth: { value: clamp(right ?? main * 0.44, detailMin, detailMax), min: detailMin, max: detailMax }
  }
}
export function usePaneLayout(
  settings: AppSettings | undefined,
  collapsed: boolean,
  details: boolean,
  act: Action
) {
  const [viewport, setViewport] = useState(() => window.innerWidth)
  const [drag, setDrag] = useState<{ side: Side; width: number }>()
  useEffect(() => {
    const resize = () => setViewport(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const sizes = paneSizes(
    viewport,
    collapsed,
    details,
    drag?.side === 'sidebarWidth' ? drag.width : (settings?.sidebarWidth ?? null),
    drag?.side === 'detailWidth' ? drag.width : (settings?.detailWidth ?? null)
  )
  return {
    dragging: !!drag,
    style: {
      '--sidebar-width': sizes.sidebarWidth.value + 'px',
      '--detail-width': sizes.detailWidth.value + 'px'
    } as CSSProperties,
    separator: (side: Side) => (
      <Divider
        side={side}
        size={sizes[side]}
        preview={(width) => setDrag({ side, width })}
        cancel={() => setDrag(undefined)}
        commit={async (width) => {
          try {
            await act({ type: 'settings', patch: { [side]: width } })
          } finally {
            setDrag(undefined)
          }
        }}
      />
    )
  }
}
function Divider({
  side,
  size,
  preview,
  cancel,
  commit
}: {
  side: Side
  size: Size
  preview: (n: number) => void
  cancel: () => void
  commit: (n: number | null) => void
}) {
  const ui = useText(),
    gesture = useRef<{ id: number; x: number; start: number; latest: number } | undefined>(undefined)
  const direction = side === 'sidebarWidth' ? 1 : -1
  const end = (id: number, save: boolean) => {
    const g = gesture.current
    if (!g || g.id !== id) return
    gesture.current = undefined
    if (save) commit(g.latest)
    else cancel()
  }
  return (
    <div
      className={'pane-divider ' + (direction === 1 ? 'left-divider' : 'right-divider')}
      role="separator"
      tabIndex={0}
      aria-label={ui(direction === 1 ? '调整侧栏宽度' : '调整详情面板宽度')}
      aria-orientation="vertical"
      aria-valuemin={size.min}
      aria-valuemax={size.max}
      aria-valuenow={size.value}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.currentTarget.focus()
        e.currentTarget.setPointerCapture(e.pointerId)
        gesture.current = { id: e.pointerId, x: e.clientX, start: size.value, latest: size.value }
        preview(size.value)
      }}
      onPointerMove={(e) => {
        const g = gesture.current
        if (g?.id !== e.pointerId) return
        g.latest = clamp(g.start + (e.clientX - g.x) * direction, size.min, size.max)
        preview(g.latest)
      }}
      onPointerUp={(e) => end(e.pointerId, true)}
      onPointerCancel={(e) => end(e.pointerId, false)}
      onLostPointerCapture={(e) => end(e.pointerId, false)}
      onDoubleClick={() => commit(null)}
      onKeyDown={(e) => {
        const width =
          e.key === 'ArrowLeft'
            ? size.value - 16 * direction
            : e.key === 'ArrowRight'
              ? size.value + 16 * direction
              : e.key === 'Home'
                ? size.min
                : e.key === 'End'
                  ? size.max
                  : null
        if (width !== null) {
          e.preventDefault()
          commit(clamp(width, size.min, size.max))
        }
      }}
    />
  )
}
