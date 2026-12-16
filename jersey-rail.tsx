import {useState} from 'react'
import type {Franchise} from './auction'
import './jersey-rail.css'

const kits: Franchise[] = ['RCB','MI','GT','PBKS','LSG','KKR','RR','DC','CSK','SRH']

export function JerseyRail(){
  const [selected, select] = useState<Franchise>()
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
      <div className="hangers">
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
            <span className="hook"/>
            <span className="garment" data-back={open&&back}>
              <span className="wood"/>
              <img loading="lazy" src={'/kits/'+team+'-front.webp'} alt=""/>
              <img loading="lazy" src={'/kits/'+team+'-back.webp'} alt=""/>
            </span>
            <span className="kit-tag">{team}</span>
          </button>
        })}
      </div>
    </div>
  </section>
}
