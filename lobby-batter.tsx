import {useEffect,useRef,useState} from 'react'

import { BatterJersey } from './batter-jersey'

export function LobbyBatter({jersey}:{jersey?:string|null}){
  const surface=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const player=surface.current!
    const lobby=player.closest<HTMLElement>('.auction-lobby')!
    const reduced=matchMedia('(prefers-reduced-motion: reduce)')
    function center(){
      player.style.removeProperty('--follow-x')
      player.style.removeProperty('--follow-y')
      player.style.removeProperty('--lean')
    }
    function follow(event:PointerEvent){
      if(event.pointerType!=='mouse'||event.buttons||reduced.matches)return
      const rect=player.getBoundingClientRect()
      const clamp=(n:number)=>Math.max(-1,Math.min(1,n))
      const x=clamp((event.clientX-rect.left-rect.width/2)/rect.width)
      const y=clamp((event.clientY-rect.top-rect.height/2)/rect.height)
      player.style.setProperty('--follow-x',x*5+'%')
      player.style.setProperty('--follow-y',y*4+'%')
      player.style.setProperty('--lean',x*6+'deg')
    }
    lobby.addEventListener('pointermove',follow)
    lobby.addEventListener('pointerleave',center)
    lobby.addEventListener('pointerdown',center)
    window.addEventListener('blur',center)
    reduced.addEventListener('change',center)
    return ()=>{
      lobby.removeEventListener('pointermove',follow)
      lobby.removeEventListener('pointerleave',center)
      lobby.removeEventListener('pointerdown',center)
      window.removeEventListener('blur',center)
      reduced.removeEventListener('change',center)
    }
  },[])
  const [loaded,setLoaded]=useState(false)
  const [frame,setFrame]=useState(0)
  const [spinning,setSpinning]=useState(false)
  useEffect(()=>{
    if(!spinning)return
    let steps=0
    const timer=window.setInterval(()=>{
      setFrame(previous=>(previous+1)%9)
      if(++steps===9)setSpinning(false)
    },180)
    return ()=>window.clearInterval(timer)
  },[spinning])
  const drag=useRef({x:0,start:0})
  function turn(value:number){setFrame((Math.round(value)%9+9)%9)}
  return <div className="lobby-art">
    <div ref={surface} className="batter-spin" role="slider" tabIndex={loaded?0:-1}
      aria-label="Rotate cricket player" aria-valuenow={frame*40} aria-valuemin={0} aria-valuemax={320}
      aria-valuetext={frame*40+' degrees'}
      onPointerDown={e=>{
        if(!loaded || !e.isPrimary || e.button!==0)return
        setSpinning(false)
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current={x:e.clientX,start:frame}
      }}
      onPointerMove={e=>{
        if(e.currentTarget.hasPointerCapture(e.pointerId) && e.isPrimary)
          turn(drag.current.start+(e.clientX-drag.current.x)*9/e.currentTarget.getBoundingClientRect().width)
      }}
      onKeyDown={e=>{
        if(!loaded)return
        if(e.key==='ArrowLeft'||e.key==='ArrowDown')turn(frame-1)
        else if(e.key==='ArrowRight'||e.key==='ArrowUp')turn(frame+1)
        else if(e.key==='Home')turn(0)
        else if(e.key==='End')turn(8)
        else return
        setSpinning(false)
        e.preventDefault()
      }}>
      <div className="batter-follow">
      <img className="spin-views" draggable={false} src="/batter-turn.png" alt="" onLoad={()=>setLoaded(true)}
        style={{visibility:frame?'visible':'hidden',transform:'translate('+(-100*(frame%3)/3)+'%,'+(-100*Math.floor(frame/3)/3)+'%)'}}/>
      <img className="spin-front" draggable={false} src="/lobby-batter.png" alt="" style={{visibility:frame?'hidden':'visible'}}/>
      {jersey && <BatterJersey team={jersey} frame={frame}/>}
      </div>
    </div>
    {loaded && <button type="button" className="spin-hint" onClick={()=>setSpinning(!spinning)}>
      {spinning?'Stop rotation':'↻ Rotate 360°'}
    </button>}
  </div>
}
