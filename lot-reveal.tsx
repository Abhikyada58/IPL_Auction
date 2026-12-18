import {useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {introDurationMs,type Player} from './auction'
import './lot-reveal.css'

export function AuctionHall({deadline,offset}:{deadline:number;offset:number}){
  const [still,setStill]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [elapsedMs]=useState(()=>Math.max(0,performance.now()+offset-deadline+introDurationMs))
  return createPortal(<div style={{animationDuration:introDurationMs+'ms',animationDelay:-elapsedMs+'ms'}} className="auction-hall" role="status" aria-label="Auction Hall. Bidding starts shortly.">
    {still ? <strong>Auction Hall</strong> :
      <video poster="/auction-hall.webp" muted playsInline autoPlay src="/auction-hall.mp4" onError={()=>setStill(true)}
        onLoadedMetadata={e=>{
          const video=e.currentTarget
          const elapsed=(performance.now()+offset-deadline+introDurationMs)/1000
          if(elapsed>.18)video.currentTime=Math.min(elapsed,video.duration-.08)
          video.play().catch(()=>{if(video.isConnected)setStill(true)})
        }}/>}
    <span>Opening bids shortly</span>
  </div>,document.body)
}

type Props = {player:Player; outcome:'sold'|'unsold'; team?:string; price?:string}

export function LotReveal({player,outcome,team,price}:Props) {
  const card=useRef<HTMLDivElement>(null)
  const [failed,setFailed]=useState(false)
  useLayoutEffect(()=>{
    const source=document.querySelector('.auction .player-portrait')?.getBoundingClientRect()
    const node=card.current
    if(!node || !source?.width || matchMedia('(prefers-reduced-motion: reduce)').matches)return
    const dest=node.getBoundingClientRect()
    const dx=source.left+source.width/2-dest.left-dest.width/2
    const dy=source.top+source.height/2-dest.top-dest.height/2
    const origin=source.bottom>0 && source.top<innerHeight
      ? 'translate3d('+dx+'px,'+dy+'px,0) scale('+source.width/dest.width+','+source.height/dest.height+')'
      : 'translateY(24px) scale(.8)'
    const flight=node.animate([{transform:origin},{transform:'none'}],
      {duration:430,easing:'cubic-bezier(.2,.8,.3,1)'})
    return ()=>flight.cancel()
  },[])
  return createPortal(<div className="lot-reveal" data-outcome={outcome} aria-hidden="true">
    <div ref={card} className="lot-flight">
      <div className="lot-turn">
        <div className="lot-front">
          {player.photoUrl && !failed ? <img src={player.photoUrl} alt="" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>
            : player.name.split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase()}
        </div>
        <div className="lot-verdict">
          <svg viewBox="0 0 160 108" fill="currentColor">
            <rect x="22" y="93" width="74" height="8" rx="4"/>
            <path d="M30 91l5-6h48l5 6z"/>
            <g className="lot-hammer" fill="#efbb62">
              <path fill="#405578" d="M132 37L177 39V75L130 67Z"/>
              <path fill="#fff" d="M129 38L141 39L138 69L126 66Z"/>
              <path fill="#fff" d="M95 50L99 42Q103 38 111 38L132 42L130 65L115 72Q102 76 98 66Z"/>
              <rect x="67" y="48" width="83" height="11" rx="5"/>
              <rect x="42" y="33" width="34" height="41" rx="4"/>
              <rect x="36" y="23" width="46" height="8" rx="3"/>
              <rect x="36" y="76" width="46" height="8" rx="3"/>
              <path d="M48 38v30" stroke="white" strokeWidth="4" opacity=".5"/>
              <path fill="#fff" stroke="#d6dfed" strokeWidth="1.4" d="M99 51Q92 51 95 45L102 37Q105 34 111 36L125 42L120 49L108 44Z"/>
              {[96,103,110,117].map((x,i)=><rect key={x} x={x} y={55+i%2} width="7.6" height={14-i} rx="3.8" fill="#fff" stroke="#d6dfed" strokeWidth="1.2"/>)}
            </g>
            <path className="lot-sparks" d="M18 80L5 75M25 70L16 58M97 71l10-12M102 81l15-5" stroke="currentColor" strokeWidth="4" strokeLinecap="round"/>
          </svg>
          <b>{outcome.toUpperCase()}</b>
        </div>
      </div>
    </div>
    <div className="lot-caption">
      <strong>{player.name}</strong>
      {outcome==='sold' && <div>{team} <b>{price}</b></div>}
    </div>
  </div>,document.body)
}
