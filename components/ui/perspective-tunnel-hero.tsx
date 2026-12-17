import { motion, useMotionValue, useSpring, useTransform, type MotionValue } from 'framer-motion'
import { type ReactNode } from 'react'
import './perspective-tunnel-hero.css'

// Positions are relative to the stage centre at the opening camera distance.
const lanes = [
  [34, 4, 3], [-33, 23, -5], [2, -19, 7], [14, 23, -9],
  [-36, -7, 11], [31, -9, -3], [-9, 21, 5], [-13, -17, -7], [26, 12, 9]
]
type Value = MotionValue<number>

function TunnelCard({position, index, x, y, children}: {
  position: Value; index: number; x: Value; y: Value; children: ReactNode
}) {
  const [left, top, tilt] = lanes[index % lanes.length]
  const depth = useTransform(() => position.get() - index)
  const opacity = useTransform(depth, [-10,-8,-7,-6,-5,1.7,3.1], [0,.12,.38,.68,1,1,0])
  const transform = useTransform(() => {
    const z = Math.max(-1200, Math.min(650, depth.get() * 82))
    const distance = 1 + Math.min(Math.max(-depth.get(), 0), 6) * .05
    return 'translate3d(calc(-50% + '+(left*distance-x.get())+'cqw), calc(-50% + '+
      (top*distance-y.get())+'cqh), '+z+'px) rotateZ('+tilt+'deg)'
  })
  return <motion.div className="tunnel-card" style={{transform, opacity, zIndex: 12+Math.floor(position.get())-index}}>
    {children}
  </motion.div>
}

export function PerspectiveTunnelHero({cards, position, current, title, caption}: {
  cards: ReactNode[]; position: Value; current: number; title: ReactNode; caption: string
}) {
  const rawX = useMotionValue(0)
  const rawY = useMotionValue(0)
  const x = useSpring(rawX, {stiffness:160,damping:18,mass:.5})
  const y = useSpring(rawY, {stiffness:160,damping:18,mass:.5})
  const first = Math.max(0,current-3)
  return <div className="cv-tunnel" onPointerMove={event=>{
    if(event.pointerType !== 'mouse') return
    const rect = event.currentTarget.getBoundingClientRect()
    rawX.set(((event.clientX-rect.left)/rect.width-.5)*8)
    rawY.set(((event.clientY-rect.top)/rect.height-.5)*10)
  }} onPointerLeave={()=>{rawX.set(0);rawY.set(0)}}>
    <div className="tunnel-copy" aria-hidden="true">
      <span>PLAYER POOL</span><strong>{title}</strong><p>{caption}</p>
    </div>
    {cards.slice(first,current+11).map((card,i)=>
      <TunnelCard key={first+i} index={first+i} position={position} x={x} y={y}>{card}</TunnelCard>)}
  </div>
}
