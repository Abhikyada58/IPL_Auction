import { OriginButton } from './origin-button'
﻿import { Children, useEffect, useRef, useState, type ReactNode } from 'react'
import { useReducedMotion, useScroll, useSpring, useTransform } from 'framer-motion'
import { PerspectiveTunnelHero } from './perspective-tunnel-hero'
import './gallery.css'

export function PhotoGallery({children}:{children:ReactNode}) {
  const cards = Children.toArray(children)
  const reduced = useReducedMotion()
  if(!cards.length) return <p role="status">No players match your search.</p>
  if(reduced || cards.length < 4)
    return <div className="player-gallery static-gallery" tabIndex={0}>{cards}</div>
  return <PlayerTunnel cards={cards}/>
}

function PlayerTunnel({cards}:{cards:ReactNode[]}) {
  const root = useRef<HTMLDivElement>(null)
  const [current,setCurrent] = useState(0)
  const {scrollYProgress} = useScroll({container:root})
  const last = cards.length - 1
  const target = useTransform(scrollYProgress,[0,1],[0,last])
  const position = useSpring(target,{stiffness:105,damping:26,restDelta:.001})
  useEffect(()=>position.on('change',value=>setCurrent(Math.round(value))),[position])

  function move(step:number) {
    const el = root.current
    if(el) el.scrollTop = (el.scrollHeight-el.clientHeight) * (current+step) / last
  }

  return <div className="pool-window">
    <div className="pool-scroll" ref={root} tabIndex={0} aria-label="Auction players">
      <PerspectiveTunnelHero cards={cards} position={position} current={current}
        title={<>IPL<br/>Auction<br/>2027</>} caption="Scroll to explore the player pool"/>
      <div aria-hidden="true" style={{height:last*145}}/>
    </div>
    <div className="flight-controls">
      <OriginButton aria-label="Previous players" disabled={!current} onClick={()=>move(-1)}>&larr;</OriginButton>
      <span>{current+1} of {cards.length}</span>
      <OriginButton aria-label="Next players" disabled={current>=last} onClick={()=>move(1)}>&rarr;</OriginButton>
    </div>
  </div>
}
