import {useText} from './language.js'
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { Command } from '../bridge.js'

export type Action = (command: Command) => Promise<boolean>
export type Panel = 'search' | 'workspace' | 'memory' | 'data' | 'account' | 'models'
export const leaf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
export function Mark({ large = false }: { large?: boolean }) {
  return <span aria-label="knomi" className={'mark' + (large ? ' large' : '')}>knomi</span>
}
export function IconButton({ label, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return <button {...props} aria-label={label} title={label} className={'icon-button ' + (props.className ?? '')}>{children}</button>
}
export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ui=useText()

  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const view = dialog.current!
    view.showModal()
    return () => view.close()
  },[])
  return <dialog ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); close() }}
    onClick={e => { if (e.target === e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close() } }}>
    <header className="modal-head"><h2>{title}</h2><IconButton label={ui("关闭")} onClick={close}><X size={18}/></IconButton></header>
    <div className="modal-body">{children}</div>
  </dialog>
}
