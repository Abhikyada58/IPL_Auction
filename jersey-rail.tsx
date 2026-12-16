import {useEffect, useRef, useState} from 'react'
import type {Franchise} from './auction'
import './jersey-rail.css'

const kits: Franchise[] = ['RCB','MI','GT','PBKS','LSG','KKR','RR','DC','CSK','SRH']

// Coupled, damped pendulums. Angles are radians and velocity is radians/second.
function useHangerMotion(selected?: Franchise) {
  const rail = useRef<HTMLDivElement>(null)
  const previous = useRef<Franchise | undefined>(undefined)
  const motion = useRef(kits.map(() => ({angle:0, velocity:0})))

  useEffect(() => {
    const hangers = rail.current!.querySelectorAll<HTMLElement>('.kit-swing')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const bodies = motion.current
    const last = previous.current
    previous.current = selected
    let frame = 0
    function reset() {
      cancelAnimationFrame(frame)
      bodies.forEach((body,i) => {
        body.angle = body.velocity = 0
        hangers[i].style.removeProperty('rotate')
      })
    }
    if (reduced.matches) { reset(); return }
    if (last === selected) return

    // Push adjacent hangers out on opening and draw them back on release.
    // Keep existing momentum when the pointer crosses several shirts quickly.
    function impulse(team: Franchise, strength: number) {
      const center = kits.indexOf(team)
      for (const side of [-1,1]) {
        const neighbor = bodies[center + side]
        if (neighbor) neighbor.velocity -= side * strength
      }
    }
    if (last) impulse(last, .72)
    if (selected) impulse(selected, 1.65)

    let time = performance.now()
    const maxAngle = .16
    function step(now: number) {
      let remaining = Math.min((now-time)/1000, .05)
      time = now
      // Small integration steps keep the swing stable even on slower displays.
      while (remaining > 0) {
        const dt = Math.min(remaining, 1/120)
        bodies.forEach((body,i) => {
          const left = bodies[i-1]?.angle ?? body.angle
          const right = bodies[i+1]?.angle ?? body.angle
          const coupling = 44 * (left + right - 2 * body.angle)
          const damping = kits[i] === selected ? 13 : 5.5
          body.velocity += (coupling - 106*Math.sin(body.angle) - damping*body.velocity)*dt
        })
        for (const body of bodies) {
          body.angle += body.velocity*dt
          if (Math.abs(body.angle) > maxAngle) {
            body.angle = Math.sign(body.angle)*maxAngle
            body.velocity *= -.2
          }
        }
        remaining -= dt
      }
      if (bodies.every(b=>Math.abs(b.angle)<.0006 && Math.abs(b.velocity)<.008)) {
        reset()
        return
      }
      bodies.forEach((body,i)=>{ hangers[i].style.rotate = body.angle+'rad' })
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    reduced.addEventListener('change',reset)
    return () => {
      cancelAnimationFrame(frame)
      reduced.removeEventListener('change',reset)
    }
  }, [selected])
  return rail
}

export function JerseyRail(){
  const [selected, select] = useState<Franchise>()
  const rail = useHangerMotion(selected)
  const [back, flip] = useState(false)
  function face(team?:Franchise){
    select(team)
    flip(false)
  }
  return <section className="jersey-rail" aria-labelledby="jersey-title">
    <small>IPL · Franchise collection</small>
    <h2 id="jersey-title">Team jerseys</h2>
    <p>Hover or tap to bring a jersey forward. Select it again to turn it around.</p>
    <div className="rail-scroll" onMouseLeave={()=>face()} onKeyDown={e=>{if(e.key==='Escape')face()}}
      onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))face()}}>
      <div className="hangers" ref={rail}>
        {kits.map(team=>{
          const open=team===selected
          return <button type="button" key={team} className="kit" aria-expanded={open}
            aria-label={team+' jersey · '+(open && back?'Back':'Front')}
            onPointerEnter={e=>{if(e.pointerType==='mouse'&&!open)face(team)}}
            onFocus={e=>{if(e.target.matches(':focus-visible')&&!open)face(team)}}
            onClick={e=>{
              if(open)flip(!back)
              else face(team)
              if(e.detail && !matchMedia('(hover:hover)').matches){
                const button=e.currentTarget
                setTimeout(()=>button.scrollIntoView({inline:'center',block:'nearest'}),450)
              }
            }}>
            <span className="kit-swing">
              <span className="hook"/>
              <span className="garment" data-back={open&&back}>
                <span className="wood"/>
                <img loading="lazy" src={'/kits/'+team+'-front.webp'} alt=""/>
                <img loading="lazy" src={'/kits/'+team+'-back.webp'} alt=""/>
              </span>
              <span className="kit-tag">{team}</span>
            </span>
          </button>
        })}
      </div>
    </div>
  </section>
}
