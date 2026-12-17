import { OriginButton } from './components/ui/origin-button'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function LoadingIndicator({children}: {children: ReactNode}) {
  return <p className="loading-line" role="status">{children}</p>
}

export function Toast({message, dismiss, error=false}: {error?:boolean; message:string; dismiss:()=>void}) {
  const close = useRef(dismiss)
  close.current = dismiss
  useEffect(() => {
    const timer = setTimeout(() => close.current(), 4000)
    return () => clearTimeout(timer)
  }, [message])
  return <aside className="team-toast" role={error?"alert":"status"}>{message}<OriginButton onClick={dismiss} aria-label="Dismiss">×</OriginButton></aside>
}

export function Modal({title, heading, children, close, busy=false}: {
  title:string; heading?:ReactNode; children:ReactNode; close:()=>void; busy?:boolean
}) {
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement
    const root = document.getElementById('root')!
    root.inert = true
    panel.current?.focus()
    return () => { root.inert = false; previous?.focus() }
  }, [])
  return createPortal(<div className="cv-overlay" onKeyDown={e=>{
    if(e.key==='Escape' && !busy) close()
    if(e.key==='Tab'){
      const nodes = panel.current!.querySelectorAll<HTMLElement>('button:enabled,input:enabled,summary,a[href],select:enabled')
      const first=nodes[0], last=nodes[nodes.length-1]
      if(!first || (e.shiftKey && (e.target===first || e.target===panel.current)) || (!e.shiftKey && e.target===last)){
        e.preventDefault()
        ;(e.shiftKey ? last : first)?.focus()
      }
    }
  }}>
    <div ref={panel} className="room-dialog cv-modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
      <div className="room-heading"><h2>{heading ?? title}</h2><OriginButton aria-label="Close" disabled={busy} onClick={close}>×</OriginButton></div>
      {children}
    </div>
  </div>,document.body)
}

export function ConfirmationModal({label,message,disabled,onConfirm,close}:{
  label:string;message:string;disabled:boolean;onConfirm:()=>void;close:()=>void
}) {
  return <Modal title={label} close={close} busy={disabled}>
    <p>{message}</p><div className="controls">
      <OriginButton type="button" disabled={disabled} onClick={close}>Cancel</OriginButton>
      <OriginButton className="cv-danger" type="button" disabled={disabled} onClick={()=>{close();onConfirm()}}>{label}</OriginButton>
    </div>
  </Modal>
}

export function ConfirmAction({label,message,disabled,onConfirm}:{
  label:string;message?:string;disabled:boolean;onConfirm:()=>void
}) {
  const [show,setShow]=useState(false)
  return <>
    <OriginButton type="button" className="exit-room" disabled={disabled} onClick={()=>message ? setShow(true) : onConfirm()}>{label}</OriginButton>
    {show && message && <ConfirmationModal {...{label,message,disabled,onConfirm}} close={()=>setShow(false)}/>}
  </>
}
