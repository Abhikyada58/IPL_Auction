import {createPortal} from 'react-dom'
import { ThemeToggle } from './components/ui/theme-toggle'
import { OriginButton } from './components/ui/origin-button'
import { frost } from './account-ice'
import { AuctionGuide } from './auction-guide'
import { JerseyRail } from './jersey-rail'
import { PhotoGallery } from './components/ui/gallery'
import {useLayoutEffect,useState,useEffect,useRef, type ReactNode} from 'react'
import {franchises,type Player} from './auction'
import './landing.css'

type Star = Player & {points:number|null}
type Feed = {players:Star[],completed:number,live:number,openMatches:number}
const links = {home:'Home',players:'Players',rules:'Rules & Points'}

function portrait(p:Star){return p.photoUrl && !/default|placeholder/i.test(p.photoUrl) ? p.photoUrl : ''}
function RosterPhoto({player}:{player:Star}){
 const [failed,setFailed]=useState(false)
 const src=portrait(player)
 return <span className="roster-photo" aria-hidden="true">
   {src && !failed
     ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>
     : player.name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase()}
 </span>
}
function Card({p}:{p:Star}){
 const [failed,fail]=useState(false)
 return <article className="collect" data-role={p.role} data-initials={p.name.split(" ").map(w=>w[0]).slice(0,2).join("")}>
 {portrait(p)&&!failed?<img loading="lazy" referrerPolicy="no-referrer" src={portrait(p)} alt="" onLoad={e=>e.currentTarget.classList.add("loaded")} onError={()=>fail(true)}/>:<div className="monogram">{p.name.split(' ').map(w=>w[0]).slice(0,2)}</div>}
 <strong>{p.name}</strong><small>{[p.franchise,p.role,p.nationality].filter(Boolean).join(' · ')}</small>
 <b>{'\u20b9' + p.base + ' L'} {p.points!=null && ' · '+p.points+' pts'}</b>
 </article>
}
type KitSelection = {team:string;source:HTMLElement}
function TeamRoster({team,source,data,close}:KitSelection & {data:Feed|null|undefined;close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null)
 const shirt=useRef<HTMLButtonElement>(null)
 const [back,turn]=useState(false)
 const closing=useRef(false)
 function travel(returning:boolean){
   const node=shirt.current!
   if(matchMedia('(prefers-reduced-motion: reduce)').matches) return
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
   source.style.visibility='hidden'
   const motion=travel(false)
   return ()=>{motion?.cancel();source.style.removeProperty('visibility')}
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
 const players=data?.players.filter(p=>p.franchise===team)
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
         <h2 id="roster-title">{team} players {players && <span>{players.length}</span>}</h2>
         <button type="button" aria-label="Close player list" onClick={dismiss}>×</button>
       </header>
       {!players ? <p role="status">{data===null?'Could not load players.':'Loading players…'}</p>
       : !players.length ? <p>No players available for this team.</p>
       : <ul>{players.map(p=><li key={p.id}>
           <RosterPhoto player={p}/>
           <div><strong>{p.name}</strong><small>{[p.role,p.nationality].filter(Boolean).join(' · ')}</small></div>
           <b>{p.points ?? 0} pts</b>
         </li>)}</ul>}
     </div>
   </dialog>,document.body)
}
function Counter({value}:{value:number}){
 const [n,set]=useState(value)
 useEffect(()=>{
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return
 const t=performance.now()
 let id=requestAnimationFrame(function frame(now){
 const f=Math.min(1,Math.max(0,(now-t)/900))
 set(Math.round(value*f))
 if(f<1)id=requestAnimationFrame(frame)
 })
 return ()=>cancelAnimationFrame(id)
 },[value])
 return <strong>{n}</strong>
}
export function Landing({onStart,profile,children,invite,pending}:{onStart:(mode:string)=>void,profile?:string,children:ReactNode,invite:boolean,pending?:boolean}){
 const [data,set]=useState<Feed|null>()
 const [roster,setRoster]=useState<KitSelection>()
 const [active,select]=useState('home')
 const [menu,toggle]=useState(false)
 const dialog=useRef<HTMLDivElement>(null)
 const ice=useRef<HTMLCanvasElement>(null)
 const openingRoom=useRef(false)
 async function openRoomCard(card:HTMLButtonElement,mode:string){
   if(openingRoom.current)return
   if(!card.animate || matchMedia('(prefers-reduced-motion: reduce)').matches){
     go(mode)
     return
   }
   openingRoom.current=true
   const timing={duration:280,easing:'ease-in-out'}
   card.querySelector('b')?.animate([
     {translate:'0 0'},{translate:'-3px 3px',offset:.3},
     {translate:'6px -6px',scale:'1.18',offset:.72},{translate:'0 0'}
   ],timing)
   try{
     await card.animate([
       {scale:'1'},{scale:'.95',offset:.3},
       {scale:'1.025',translate:'0 -4px',boxShadow:'0 10px 26px #ffc40066',offset:.72},
       {scale:'1',translate:'0 0'}
     ],timing).finished
     if(card.isConnected && !document.querySelector('[aria-modal="true"],dialog[open]'))go(mode)
   }finally{
     openingRoom.current=false
   }
 }
 function closeAccount(){
   if(dialog.current) onStart('close')
 }


 const ball=useRef<HTMLCanvasElement>(null)
 useLayoutEffect(()=>{
   if(!invite || !ice.current || !dialog.current)return
   const panel=dialog.current, canvas=ice.current
   panel.querySelector('input')?.focus()
   const draw=()=>frost(canvas,panel)
   const observer=new ResizeObserver(draw)
   observer.observe(panel)
   window.addEventListener('resize',draw)
   return ()=>{observer.disconnect();window.removeEventListener('resize',draw)}
 },[invite])
 function go(mode:string){toggle(false);onStart(mode)}
 useEffect(()=>{
 const refresh = () => {
   if (document.hidden) return
   fetch('/api/fantasy/showcase').then(r=>r.ok?r.json():null).then(set).catch(()=>set(null))
 }
 refresh()
 const timer = window.setInterval(refresh, 60000)
 document.addEventListener('visibilitychange',refresh)
 const observer=new IntersectionObserver(entries=>entries.forEach(e=>{
 if(e.isIntersecting){e.target.classList.add('shown');if(e.target.id)select(e.target.id)}
 }),{rootMargin:'0px 0px -15%'})
 document.querySelectorAll('.cinema section,#home').forEach(el=>observer.observe(el))
 let dispose:(()=>void)|undefined,live=true
 if(matchMedia('(min-width: 960px) and (prefers-reduced-motion: no-preference)').matches&&navigator.hardwareConcurrency>=4){
 import('./ball').then(m=>{if(live&&ball.current)dispose=m.mount(ball.current)}).catch(()=>{})
 }
 return ()=>{live=false;dispose?.();observer.disconnect();clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
 },[])

 const topPlayers = (data?.players ?? []).slice()
   .sort((a,b) => (b.points ?? 0) - (a.points ?? 0) || a.name.localeCompare(b.name))
   .slice(0,30)
 const stars=data?.players.filter(portrait).sort((a,b)=>Number(portrait(b).includes("wisden.com"))-Number(portrait(a).includes("wisden.com")))??[]
 const nav=Object.entries(links).map(([id,title])=><OriginButton as="a" key={id} href={'#'+id} aria-current={active===id?'location':undefined} onClick={e=>{e.preventDefault();document.getElementById(id)?.scrollIntoView();toggle(false)}}>{title}</OriginButton>)
 const logo=<img className="cv-anniversary" src="/ipl-20.svg" alt="20 with a cricket batter"/>
 return <main className="cinema royal"><div className="showcase">
 <div className="bar">{logo}<nav className={menu?'opened':''}>{nav}</nav>
 {profile?<><OriginButton onClick={()=>go('dashboard')}>My Teams</OriginButton><OriginButton className="plain" disabled={pending} onClick={()=>go('logout')}>Logout</OriginButton></>:<><OriginButton className="plain" onClick={()=>go('login')}>Login</OriginButton><OriginButton className="launch" onClick={()=>go('register')}>Sign up →</OriginButton></>}
 <ThemeToggle/>
 <OriginButton className="hamb" aria-label="Navigation" aria-expanded={menu} onClick={()=>toggle(!menu)}>☰</OriginButton></div>
 <div id="home" onPointerMove={e=>{
   if(e.pointerType!=='mouse'||matchMedia('(prefers-reduced-motion: reduce)').matches)return
   const box=e.currentTarget.getBoundingClientRect()
   const style=e.currentTarget.style
   style.setProperty('--yaw',((e.clientX-box.left)/box.width-.5)*3+'deg')
   style.setProperty('--dx',((e.clientX-box.left)/box.width-.5)*20+'px')
   style.setProperty('--dy',((e.clientY-box.top)/box.height-.5)*10+'px')
 }} onPointerLeave={e=>{
   e.currentTarget.style.removeProperty('--yaw')
   e.currentTarget.style.removeProperty('--dx')
   e.currentTarget.style.removeProperty('--dy')
 }}>

 <div className="intro">
   <small>CRICKET · MULTIPLAYER</small>
   <h1>IPL<br/><span>Auction</span></h1>
   <strong>Own the franchise.</strong><p>Bid against friends and build your dream cricket squad.</p>
   <OriginButton className="launch" onClick={()=>go('create')}>Play now　→</OriginButton>
   <div className="figures">{Object.entries({'Players':data?.players.length,'Teams':franchises.length,'Live rooms':data?.live}).map(([label,n])=>n!=null&&<div key={label}><Counter value={n}/>{label}</div>)}</div>
 </div>
 <OriginButton className="pool-link" onClick={()=>document.getElementById('players')?.scrollIntoView()}>
 {stars.slice(0,3).map(p=><img key={p.id} src={portrait(p)} alt="" onError={e=>e.currentTarget.hidden=true}/>)}<span>Explore players　↗</span></OriginButton>
 <div className="poster"><CricketScene/>
 <canvas ref={ball} width="96" height="96" aria-hidden="true"/></div>
 <aside className="rail">
 {['Create Room','Join Room'].map((title,i)=><button type="button" className="tile" key={title} onClick={event=>openRoomCard(event.currentTarget,i?'join':'create-only')}>
 <img src={i?'/join-room.png':'/create-room.png'} alt=""/><span><strong>{title}</strong>{i?'Enter with a code':'Host a private auction'}</span><b>↗</b></button>)}

 <button type="button" className="live-auction" onClick={()=>go('live')}>
   <svg width="30" height="30" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
     <circle cx="16" cy="16" r="3" fill="currentColor"/>
     <path d="M10 10a8.5 8.5 0 0 0 0 12m12-12a8.5 8.5 0 0 1 0 12M6 6a14 14 0 0 0 0 20M26 6a14 14 0 0 1 0 20"/>
   </svg>
   <span><strong>Live Match Auction</strong>
     {data ? data.openMatches ? `${data.openMatches} open for room creation` : 'View match schedule' : data===null ? 'Live status unavailable' : 'Checking live rooms…'}
   </span>
   <b aria-hidden="true">↗</b>
 </button>
 </aside></div></div>
 <JerseyRail onTeam={(team,source)=>setRoster({team,source})}/>
 {roster && <TeamRoster {...roster} data={data} close={()=>setRoster(undefined)}/>}
 <section id="players"><small>IPL auction pool</small><h2>Top 30 players by points</h2>
 {data?<PhotoGallery>{topPlayers.map(p=><Card key={p.id} p={p}/>)}</PhotoGallery>:data===undefined?<p>Loading players…</p>:<p>Player list unavailable. <OriginButton onClick={()=>{set(undefined);fetch('/api/fantasy/showcase').then(r=>r.ok?r.json():null).then(set).catch(()=>set(null))}}>Retry</OriginButton></p>}</section>
 <AuctionGuide/>
 <footer>{logo}<nav>{nav}</nav><p>© {new Date().getFullYear()} Unofficial multiplayer cricket auction simulation. No IPL affiliation.</p></footer>
 {invite && <div className="cv-overlay ice-overlay" onKeyDown={e=>{if(e.key==="Escape")closeAccount()}}><div role="dialog" aria-modal="true" className="account-ice cv-window" ref={dialog} aria-label="Account">{createPortal(<canvas className="ice-frost" ref={ice} aria-hidden="true"/>,document.body)}<OriginButton aria-label="Close" onClick={closeAccount}>×</OriginButton>{logo}{children}</div></div>}
 </main>
}




function CricketScene(){
 const stage=useRef<HTMLDivElement>(null)
 useEffect(()=>{
   const observer=new IntersectionObserver(([entry])=>{
     entry.target.classList.toggle('paused',!entry.isIntersecting)
   })
   if(stage.current)observer.observe(stage.current)
   return ()=>observer.disconnect()
 },[])
 return <div ref={stage} className="cricket-scene" role="img" aria-label="Illustrated cricket squad with a red ball and gold auction hammer in a floodlit stadium">
   <div className="depth arena"><div className="lights"/></div>
   <div className="depth athlete">
     <div className="breathing"><div className="batter"><div className="blade"/><div className="squad-body"/></div></div>
   </div>
   <div className="base"/>
   <div className="depth hammer"><div className="mallet"/></div>
   <div className="depth cricket-ball"><div className="leather"/></div>
   <div className="embers">{Array.from({length:14},(_,i)=>
     <i key={i} style={{left:(12+i*29%76)+'%',bottom:(i*17%55)+'%',animationDelay:-i*.83+'s',animationDuration:4+i%4+'s'}}/>
   )}</div>
 </div>
}





