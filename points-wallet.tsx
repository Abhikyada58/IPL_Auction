import { OriginButton } from './components/ui/origin-button'
import { useRef, useEffect, useState, useLayoutEffect, type ReactNode } from 'react'

import './points-wallet.css'

export type GuideChoice = 'points' | 'rules'

export function PointsWallet({selected,choose,children}:{
  children: ReactNode
  selected: GuideChoice | null
  choose: (choice:GuideChoice|null)=>void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [touchOpen,setTouchOpen] = useState(false)
  useEffect(()=>{
    if(!touchOpen) return
    const outside = (e:PointerEvent)=>{
      if(!ref.current?.contains(e.target as Node) && !dialog.current) setTouchOpen(false)
    }
    document.addEventListener('pointerdown',outside)
    return ()=>document.removeEventListener('pointerdown',outside)
  },[touchOpen])
  const dialog = useRef<HTMLDivElement>(null)
  const origin = useRef<HTMLButtonElement | null>(null)
  const closing = useRef(false)

  function moveCard(reverse: boolean) {
    const panel = dialog.current!
    const button = origin.current!
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    panel.getAnimations().forEach(a=>a.cancel())
    const from = button.getBoundingClientRect()
    const to = panel.getBoundingClientRect()
    const x = from.left + from.width/2 - to.left - to.width/2
    const y = from.top + from.height/2 - to.top - to.height/2
    const tilt = button.dataset.choice==='points' ? -7 : 7
    const start = 'scale(' + from.width/to.width + ',' + from.height/to.height + ') rotate(' + tilt + 'deg)'
    return panel.animate([
      {transform:'translate('+x+'px,'+y+'px) '+start},
      {transform:'translate('+x*.88+'px,'+(y-75)+'px) '+start, offset:.31},
      {transform:'translateY(-4px) scale(1.01)',offset:.86},
      {transform:'none'}
    ],{duration:reverse?420:620,easing:'ease-in-out',direction:reverse?'reverse':'normal'})
  }

  useLayoutEffect(()=>{
    if (!selected) return
    const panel = dialog.current!

    panel.querySelector('button')?.focus()
    panel.scrollTop=0
    moveCard(false)
  },[selected])

  async function close(){
    if(closing.current) return
    closing.current=true
    await moveCard(true)?.finished.catch(()=>{})

    choose(null)
    closing.current=false
  }

  return <><div ref={ref} className="points-wallet" data-open={touchOpen || !!selected}
    onPointerEnter={e=>{if(e.pointerType==='mouse')setTouchOpen(true)}}
    onPointerLeave={e=>{if(e.pointerType==='mouse')setTouchOpen(false)}}
    onKeyDown={e=>{if(e.key==='Escape')setTouchOpen(false)}}
    onPointerDown={e=>{if(e.pointerType!=='mouse' && !(e.target as HTMLElement).closest('button'))setTouchOpen(v=>!v)}}
    role="group" aria-label="Choose a guide">
    <div className="wallet-space">
      <div className="wallet-body">
        <div className="wallet-back"/>
        <button type="button" className="album-cover" aria-label="Open guide book"
          aria-expanded={touchOpen || !!selected}
          onClick={e=>setTouchOpen(e.detail===0 ? !touchOpen : true)}>
          <img src="/guide-logo.png" width="71" height="71" alt=""/>
          <strong>Auction<br/>Guide</strong>
          <span>CRICVERSE</span>

        </button>
        {(['points','rules'] as const).map(key=>
          <button key={key} type="button" className="guide-choice" data-choice={key}
            aria-haspopup="dialog" aria-expanded={selected===key} aria-controls="guide-detail"
            onClick={event=>{origin.current=event.currentTarget;choose(key)}}>
            <img src={key==='points'?'/guide-points-auction.png':'/guide-rules.png'} alt=""/>
            {key==='points'?'Fantasy Points':'Auction Rules'}
          </button>)}
      </div>
    </div>
  </div>
  {selected && <div className="cv-overlay" onKeyDown={e=>{if(e.key==="Escape")void close()}}><div role="dialog" aria-modal="true" className="cv-window" id="guide-detail" ref={dialog} data-guide={selected}
    aria-label={selected==='points'?'Fantasy Points':'Auction Rules'}

    onClick={e=>{if(e.target===e.currentTarget)void close()}}>
    <div className="rule-columns">
      <OriginButton type="button" className="return-card" aria-label="Return card to wallet" onClick={close}>×</OriginButton>
      {children}
    </div>
  </div></div>}</>
}
