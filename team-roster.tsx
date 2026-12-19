import {createPortal} from 'react-dom'
import {useLayoutEffect,useRef,useState} from 'react'
import type {Player} from './auction'

type RosterPlayer=Pick<Player,'name'|'id'|'photoUrl'|'nationality'> & {role?:string;points:number|null}
function RosterPhoto({player}:{player:RosterPlayer}){
 const [failed,setFailed]=useState(false)
 const src=player.photoUrl && !/default|placeholder/i.test(player.photoUrl) ? player.photoUrl : ''
 return <span className="roster-photo" aria-hidden="true">
   {src && !failed
     ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>
     : player.name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase()}
 </span>
}
export function TeamRoster({team,source,players,close,title,summary}:{
 team:string;source?:HTMLElement;players?:RosterPlayer[]|null;close:()=>void;title?:string;summary?:string
}){
 const ref=useRef<HTMLDialogElement>(null)
 const shirt=useRef<HTMLButtonElement>(null)
 const [back,turn]=useState(false)
 const closing=useRef(false)
 function travel(returning:boolean){
   const node=shirt.current!
   if(!source || matchMedia('(prefers-reduced-motion: reduce)').matches) return
   const a=source.getBoundingClientRect(), b=node.getBoundingClientRect()
   const x=a.left+a.width/2-b.left-b.width/2
   const y=a.top+a.height/2-b.top-b.height/2
   const from='translate('+x+'px,'+y+'px) scale('+a.width/b.width+','+a.height/b.height+')'
   return node.animate([{transform:from},{transform:'none'}],{
     duration:returning?360:580,direction:returning?'reverse':'normal',easing:'cubic-bezier(.22,.75,.25,1)',fill:'both'
   })
 }
 useLayoutEffect(()=>{
   ref.current!.showModal()
   if(source) source.style.visibility='hidden'
   const motion=travel(false)
   return ()=>{motion?.cancel();source?.style.removeProperty('visibility')}
 },[source])
 function dismiss(){
   if(closing.current)return
   closing.current=true
   turn(false)
   shirt.current!.getAnimations().forEach(a=>a.cancel())
   const motion=travel(true)
   const dialog=ref.current!
   if(!motion){dialog.close();return}
   dialog.classList.add('returning')
   motion.onfinish=()=>dialog.close()
 }

 return createPortal(
   <dialog className="kit-roster" data-team={team} ref={ref} aria-labelledby="roster-title" onClose={close} onCancel={e=>{e.preventDefault();dismiss()}}
     onClick={e=>{if(e.target===e.currentTarget)dismiss()}}>
     <img className="roster-crest" src={'/roster-crests/'+team+'.svg'} alt=""/>
     <button type="button" className="roster-shirt" ref={shirt} aria-label={'Show '+(back?'front':'back')+' of '+team+' jersey'} onClick={()=>turn(!back)}>
       <span className="roster-spin" data-back={back}>
         <img src={'/kits/'+team+'-front.webp'} alt=""/>
         <img src={'/kits/'+team+'-back.webp'} alt=""/>
       </span>
       <span className="turn-label">↻ Turn jersey</span>
     </button>
     <div className="roster-list">
       <header>
         <div><h2 id="roster-title">{title || team+" players"} {players && <span>{players.length}</span>}</h2>{summary && <small>{summary}</small>}</div>
         <button type="button" aria-label="Close player list" onClick={dismiss}>×</button>
       </header>
       {!players ? <p role="status">{players===null?'Could not load players.':'Loading players…'}</p>
       : !players.length ? <p>{title?'No players purchased.':'No players available for this team.'}</p>
       : <ul>{players.map(p=><li key={p.id}>
           <RosterPhoto player={p}/>
           <div><strong>{p.name}</strong><small>{[p.role,p.nationality].filter(Boolean).join(' · ')}</small></div>
           <b>{p.points ?? 0} pts</b>
         </li>)}</ul>}
     </div>
   </dialog>,document.body)
}
