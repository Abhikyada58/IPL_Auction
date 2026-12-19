import {useEffect,useRef,useState} from 'react'

export function LobbyBatter(){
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
    <div className="batter-spin" role="slider" tabIndex={loaded?0:-1}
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
      <img className="spin-views" draggable={false} src="/batter-turn.png" alt="" onLoad={()=>setLoaded(true)}
        style={{visibility:frame?'visible':'hidden',transform:'translate('+(-100*(frame%3)/3)+'%,'+(-100*Math.floor(frame/3)/3)+'%)'}}/>
      <img className="spin-front" draggable={false} src="/lobby-batter.png" alt="" style={{visibility:frame?'hidden':'visible'}}/>
    </div>
    {loaded && <button type="button" className="spin-hint" onClick={()=>setSpinning(!spinning)}>
      {spinning?'Stop rotation':'↻ Rotate 360°'}
    </button>}
  </div>
}
