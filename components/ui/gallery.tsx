import { Children, useEffect, useRef, useState, type ReactNode } from 'react'
import { motion, useReducedMotion, useScroll, useTransform, type MotionValue } from 'framer-motion'
import './gallery.css'

function FlightCard({position,group,index,count,children}:{
  position:MotionValue<number>,group:number,index:number,count:number,children:ReactNode
}) {
  const lane = index-(count-1)/2
  const angle = (index+group)%2 ? 12 : -12
  const x = lane * (count<=2 ? 47 : 92/count)
  const y = count===1 ? 0 : angle*.55
  const delay = index*.045
  const stops = [-1,-.65,-.15,.13,.56,.9].map(t=>group+t+delay)
  const transform = useTransform(position,stops,[.02,.35,1,1,1.55,2.65].map((d,i)=>
    `translate3d(${x*d}cqw,${y*d}cqh,${[-450,-210,0,0,130,240][i]}px) rotateY(${angle*(1-d)*2}deg) rotateZ(${angle*(d-.82)}deg) scale(${d})`
  ))
  const opacity = useTransform(position,stops,[0,.8,1,1,.55,0])
  return <motion.div className="flight-card" style={{transform,opacity}}>
    <motion.div initial={group===0?{scale:.12,rotateY:angle*3,opacity:0}:false}
      whileInView={{scale:1,rotateY:0,opacity:1}} viewport={{once:true}} transition={{duration:.65,delay:index*.07}}
      whileHover={{scale:1.06}} whileTap={{scale:1.04}}>
      {children}
    </motion.div>
  </motion.div>
}

export function PhotoGallery({children}:{children:ReactNode}) {
  const cards = Children.toArray(children)
  const root = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const [columns,setColumns] = useState(2)
  const [current,setCurrent] = useState(0)
  const groups = Math.ceil(cards.length/columns)
  const {scrollYProgress} = useScroll({container:root})
  const position = useTransform(scrollYProgress,[0,1],[0,Math.max(0,groups-1)])
  useEffect(()=>position.on('change',v=>setCurrent(Math.round(v))),[position])
  useEffect(()=>{
    const el = root.current
    if(!el) return
    const observer = new ResizeObserver(([entry])=>{
      setColumns(Math.max(2,Math.min(5,Math.floor(entry.contentRect.width/210))))
    })
    observer.observe(el)
    return ()=>observer.disconnect()
  },[reduced,cards.length])

  if(!cards.length) return <p role="status">No players match your search.</p>
  if(reduced) return <div className="player-gallery static-gallery" tabIndex={0}>{cards}</div>
  const first = Math.max(0,current-1)*columns
  return <div className="pool-window">
    <div className="pool-scroll" ref={root} tabIndex={0} aria-label="Auction players">
      <div className="flight">
        <strong aria-hidden="true">IPL<br/>Auction</strong>
        {cards.slice(first,(current+2)*columns).map((card,i)=>{
          const id = first+i
          const group = Math.floor(id/columns)
          return <FlightCard key={id} position={position} group={group} index={id%columns}
            count={Math.min(columns,cards.length-group*columns)}>{card}</FlightCard>
        })}
      </div>
      {Array.from({length:groups-1},(_,i)=><div className="flight-step" key={i}/>)}
    </div>
    {groups>1 && <div className="flight-controls">
      <button aria-label="Previous players" disabled={!current} onClick={()=>root.current?.scrollTo({top:(current-1)*root.current.clientHeight,behavior:'smooth'})}>←</button>
      <span>{current*columns+1}{current*columns+1<cards.length && '–'+Math.min(cards.length,(current+1)*columns)} of {cards.length}</span>
      <button aria-label="Next players" disabled={current>=groups-1} onClick={()=>root.current?.scrollTo({top:(current+1)*root.current.clientHeight,behavior:'smooth'})}>→</button>
    </div>}
  </div>
}
