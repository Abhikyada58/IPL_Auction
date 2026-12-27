import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {franchises} from './auction'
import {identity} from './franchise-picker'
import './jersey-avatar.css'

export function JerseyAvatar({id,team,save}:{id:string;team?:string|null;save:(team:string)=>Promise<void>}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [back,setBack]=useState(false)
  const [index,setIndex]=useState(0)
  const [direction,setDirection]=useState(1)
  const touch=useRef<number|null>(null)
  const selected=franchises[index]
  const [name,color]=identity[selected]
  function openPicker(){
    setBack(false)
    setIndex(Math.max(0,franchises.findIndex(t=>t===team)))
    setError('')
    dialog.current?.showModal()
  }
  function preview(next:number){
    if(busy)return
    setDirection(next<index?-1:1)
    setBack(false)
    setIndex((next+franchises.length)%franchises.length)
    setError('')
  }
  useEffect(()=>{
    const item=dialog.current?.querySelector<HTMLElement>('[aria-pressed=true]')
    if(item && dialog.current?.open)item.scrollIntoView({block:'nearest',inline:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  },[index])
  useEffect(()=>{
    if(sessionStorage.getItem('chooseJersey')===id && !team) openPicker()
  },[id,team])
  async function choose(value:string){
    setBusy(true)
    setError('')
    try {
      await save(value)
      dialog.current?.close()
    } catch {
      setError('Could not save your jersey. Please try again.')
    } finally {setBusy(false)}
  }
  return <>
    <button className="profile-kit" aria-label={team?'Change profile jersey, current team '+team:'Choose profile jersey'} aria-haspopup="dialog" onClick={openPicker}>
      {team?<img alt={team} src={'/kits/'+team+'-front.webp'}/>:<svg viewBox="0 0 24 24" width="23" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0116 0"/></svg>}
    </button>
    {createPortal(<dialog className="avatar-picker" ref={dialog} aria-labelledby="avatar-title" onKeyDown={e=>{
        if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
          e.preventDefault()
          preview(index+(e.key==='ArrowRight'?1:-1))
        }
      }}
      onClose={()=>sessionStorage.removeItem('chooseJersey')} onCancel={e=>{if(busy)e.preventDefault()}}>
      <button className="avatar-close" aria-label="Close jersey picker" disabled={busy} onClick={()=>dialog.current?.close()}>×</button>
      <h2 id="avatar-title">Choose your jersey</h2>
      <div className="kit-preview" data-reverse={direction<0} style={{backgroundColor:color+'30'}}
        onTouchStart={e=>touch.current=e.touches[0].clientX}
        onTouchEnd={e=>{
          if(touch.current===null)return
          const delta=touch.current-e.changedTouches[0].clientX
          if(Math.abs(delta)>40)preview(index+Math.sign(delta))
          touch.current=null
        }}>
        <div key={selected} className="kit-orbit">
          <button type="button" className="kit-flip" disabled={busy}
            aria-label={'Show '+(back?'front':'back')+' of '+selected+' jersey'} onClick={()=>setBack(v=>!v)}>
            <span className="kit-faces" data-back={back}>
              <img src={'/kits/'+selected+'-front.webp'} alt=""/>
              <img src={'/kits/'+selected+'-back.webp'} alt=""/>
            </span>
            <span className="kit-turn-label">↻ Flip jersey</span>
          </button>
        </div>
        <div aria-live="polite" aria-atomic="true"><div key={selected} className="kit-caption">
          <small>{index+1} / {franchises.length} · {selected}</small>
          <strong>{name}</strong>
          {team===selected && <span>Current avatar</span>}
        </div></div>
      </div>
      <div className="kit-selector">
        <button aria-label="Previous jersey" disabled={busy} onClick={()=>preview(index-1)}>‹</button>
        <div>{franchises.map((value,i)=><button key={value} disabled={busy} aria-pressed={selected===value} onClick={()=>preview(i)}>
          <img src={'/kits/'+value+'-front.webp'} alt=""/>{value}
        </button>)}</div>
        <button aria-label="Next jersey" disabled={busy} onClick={()=>preview(index+1)}>›</button>
      </div>
      <button className="kit-save" disabled={busy} onClick={()=>team===selected?dialog.current?.close():choose(selected)}>
        {team===selected?'Done':'Use '+selected+' jersey'}
      </button>
      {busy && <p role="status">Saving jersey…</p>}
      {error && <p role="alert">{error}</p>}
    </dialog>,document.body)}
  </>
}
