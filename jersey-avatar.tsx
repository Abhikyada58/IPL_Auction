import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {franchises} from './auction'
import './jersey-avatar.css'

export function JerseyAvatar({id,team,save}:{id:string;team?:string|null;save:(team:string)=>Promise<void>}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  useEffect(()=>{
    if(sessionStorage.getItem('chooseJersey')===id && !team) dialog.current?.showModal()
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
    <button className="profile-kit" aria-label={team?'Change profile jersey, current team '+team:'Choose profile jersey'} aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}>
      {team?<img alt={team} src={'/kits/'+team+'-front.webp'}/>:<svg viewBox="0 0 24 24" width="23" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0116 0"/></svg>}
    </button>
    {createPortal(<dialog className="avatar-picker" ref={dialog} aria-labelledby="avatar-title"
      onClose={()=>sessionStorage.removeItem('chooseJersey')} onCancel={e=>{if(busy)e.preventDefault()}}>
      <button className="avatar-close" aria-label="Close jersey picker" disabled={busy} onClick={()=>dialog.current?.close()}>×</button>
      <h2 id="avatar-title">Choose your jersey</h2>
      <p>Select a jersey to use as your profile picture.</p>
      <div>{franchises.map(value=><button key={value} disabled={busy} aria-pressed={team===value} onClick={()=>choose(value)}>
        <img src={'/kits/'+value+'-front.webp'} alt=""/>{value}
      </button>)}</div>
      {busy && <p role="status">Saving jersey…</p>}
      {error && <p role="alert">{error}</p>}
    </dialog>,document.body)}
  </>
}
