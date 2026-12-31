// Run after npm run build with node --import tsx tests/multiplayer.mjs.
// Real server, Socket.IO, React and Edge. Offline fixture replaces pg, including serialized transactions.
import WebSocket from 'ws'
import pg from 'pg'
import { scryptSync } from 'node:crypto'
import {spawn} from 'node:child_process'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
let adminSession=false
const fixtures=new Map()
const avatars=new Map()
let rejectDelete=false, deletes=0
let delayedBid=false
let busyBid=false
let committedAt=0
const phases=[]
const rooms=new Map(), bids=new Set()
const rows=(...rows)=>({rows,rowCount:rows.length})
async function query(sql,args=[],sampledAt){
 const [code,uid,version]=args
 const room=structuredClone(rooms.get(code))
 if(sql.includes('insert into public.live_auctions')){
   const id=crypto.randomUUID()
   fixtures.set(id,{id,home:code,away:uid,day:version,kickoff:args[3],open:true})
   return rows({id})
 }
 if(sql.includes('update public.live_auctions')){
   if(!fixtures.has(code))return rows()
   fixtures.get(code).open=uid
   return rows({})
 }
 if(sql.includes('from public.live_auctions') && sql.includes('for share'))return fixtures.get(code)?.open?rows(fixtures.get(code)):rows()
 if(sql.includes('from public.live_auctions') && sql.includes('order by match_day'))return rows(...fixtures.values())
 if(sql.includes('with account as'))return rows({})
 if(sql.includes('as accounts,'))return rows({accounts:1,rooms:rooms.size,live:0,completed:0})
 if(sql.includes('select id,password_hash'))return rows({id:'qa-test',password_hash:'fixture:'+scryptSync('qa-password','fixture',64).toString('hex')})
 if(sql.includes('delete from public.auction_rooms')){
   if(!room || (room.creator??room.host)!==uid || !room.members[uid])return rows()
   const phase=room.phase
   if(!['waiting','ready','complete'].includes(phase))return rows({phase,members:null})
   deletes++
   await sleep(350)
   if(rejectDelete)throw Object.assign(new Error('busy'),{code:'55P03'})
   rooms.delete(code)
   return rows({phase,members:Object.keys(room.members)})
 }
 if(sql.includes('order by code'))return rows(...[...rooms.values()].filter(item=>item.members[code]).map(state=>({state})))
 if(sql.includes('select state from public.auction_rooms') && sql.includes('members'))return room?.members[uid]?rows({state:room}):rows()
 if(sql.includes('select rules'))return rows({rules:[]})
 if(sql.includes('select id, avatar_team from public.cricverse_accounts'))
   return rows(...code.map(id=>({id,avatar_team:avatars.get(id)})))
 if(sql.includes('from public.cricverse_sessions s') && sql.includes('join public.cricverse_accounts a'))
   return rows({id:code,avatar_team:avatars.get(code)??null,is_admin:adminSession,expires_at:new Date(Date.now()+3600000)})
 if(sql.includes('update public.cricverse_accounts set avatar_team')){
   avatars.set(args[1],args[0])
   return rows({})
 }
 if(sql.includes('jsonb_set')){
   rooms.get(code).deadline=version
   return rows({})
 }
 if(sql.includes('insert into public.auction_rooms')||sql.includes('update public.auction_rooms')) {
   if(room?.phase!==uid.phase && uid.phase!=='waiting') phases.push([uid.index,uid.phase,sampledAt ?? Date.now()])
   rooms.set(code,JSON.parse(JSON.stringify(uid)));return rows({})
 }
 if(sql.includes('for update'))return room?rows({state:room,sampled:new Date()}):rows()
 if(sql.includes('as sampled'))return room && (room.members[uid]||!['waiting','ready','complete'].includes(room.phase))?rows({sampled:new Date(),snapshot:version===room.version?null:room}):rows()
 if(sql.includes('as now'))return rows({now:new Date()})
 if(sql.includes('deadline <='))return rows(...[...rooms.values()].filter(r=>r.deadline && r.deadline<=Date.now()).map(({code})=>({code})))
 if(sql.includes('insert into public.fantasy_matches'))return rows({})
 if(sql.includes('select id,name from public.auction_players where active'))return rows({id:'1',name:'Player 1'})
 if(sql.includes('select p."playerId",coalesce(sum'))return rows({playerId:'1',points:60})
 if(sql.includes('pool_order') && sql.includes('where active order by pool_order') && process.argv.length===2)
   return rows(...[['cb-9249-1413','Virat Kohli'],['cb-9249-576','Rohit Sharma'],['cb-9249-11808','Shubman Gill']]
     .map(([id,name])=>({id,name,nationality:'India',role:'Batter',base:200})))
 if(sql.includes('pool_order'))return rows(...[1,2,3].map(i=>({id:String(i),name:'Player '+i,active:true,base:200,role:'Batter',franchise:['CSK','KKR','MI'][i-1]})))
 return rows()
}
let lock=Promise.resolve()
pg.Pool.prototype.query=query
pg.Pool.prototype.connect=async function(){
 const previous=lock
 let release
 lock=new Promise(resolve=>release=resolve)
 await previous
 let reserved, sampledAt
 return {release,async query(sql,args){
   if(sql.includes('auction_bid_requests')){
     if(busyBid){busyBid=false;throw new Error('(EMAXCONNSESSION) max clients reached in session mode')}
     const key=args.join('/')
     if(delayedBid){delayedBid=false;await sleep(1200)}
     const locked=await query(sql,args)
     locked.rows[0].reserved=!bids.has(key)
     if(!bids.has(key))reserved=key
     return locked
   }
   if(sql==='commit' && reserved){committedAt=Date.now();bids.add(reserved)}
   const result=await query(sql,args,sampledAt)
   // Match the locked timestamp used to calculate deadlines, before the write.
   if(sql.includes('for update'))sampledAt=result.rows[0]?.sampled?.getTime()
   return result
 }}
}
process.env.AUCTION_BIND_HOST='127.0.0.1'
process.env.PORT='19876'
process.env.DATABASE_URL='postgres://localhost/test'
const {default:testServer}=await import('../server.ts')
const base='http://127.0.0.1:19876'
if(process.argv.includes('--avatar')){
 const headers={Cookie:'cricverse_session='+'1'.repeat(64),'Content-Type':'application/json'}
 const save=team=>fetch(base+'/api/auth/avatar',{method:'POST',headers,body:JSON.stringify({team})})
 assert.equal((await save('invalid')).status,400)
 assert.equal((await save('CSK')).status,200)
 const session=await fetch(base+'/api/auth/session',{headers})
 assert.equal((await session.json()).user.avatar,'CSK')
 console.log('PASS jersey validation, save and session reload')
 await new Promise(resolve=>testServer.close(resolve))
 await sleep(100)
 process.exit(0)
}
if(process.argv.includes('--skip')){
 const {io}=await import('socket.io-client')
 const clients=()=>[1,2,3].map(i=>io(base,{forceNew:true,extraHeaders:{Cookie:'cricverse_session='+String(i).repeat(64)}}))
 const [a,b,c]=clients()
 const send=async(s,event,data)=>{
   const result=await s.timeout(5000).emitWithAck(event,data)
   assert.ifError(result.error)
   return result.data
 }
 const settings={name:'Purse test',manager:'Host',limit:2}
 for(const budgetCrore of [1,120,120.25,4.01,1000]){
   const {code}=await send(a,'create',{...settings,budgetCrore})
   const room=rooms.get(code)
   assert.equal(room.budget,Math.round(budgetCrore*100))
   assert.equal(room.teams.CSK.purse,room.budget)
   rooms.delete(code)
 }
 for(const invalid of [{},{budgetCrore:0.99},{budgetCrore:1001},{budgetCrore:3.001},{budgetCrore:120,budget:120}]){
   assert.ok((await a.timeout(5000).emitWithAck('create',{...settings,...invalid})).error)
 }
 console.log('PASS crore purse conversion and validation')
 {
   const [a,b,c]=clients()
   {
     const {code}=await send(a,'create',{...settings,limit:3,budget:500})
     const act=(s,type,extra={})=>send(s,'action',{code,type,...extra})
     for(const s of [b,c])await act(s,'join',{name:'Guest'})
     for(const s of [a,b,c])await act(s,'ready',{ready:true})
     const room=()=>rooms.get(code)
     room().teams.CSK.purse=300
     room().teams.MI.purse=320
     room().teams.RCB.purse=319
     const {teams}=await act(a,'start')
     const bid=(s,increase)=>act(s,'bid',{increase,id:crypto.randomUUID(),version:room().version})
     const first=await bid(a,100)
     assert.equal(first.phase,'bidding')
     assert.deepEqual(first.skipped,[teams.RCB.captain])
     assert.deepEqual(first.budgetSkipped,first.skipped)
     const sale=await bid(b,20)
     assert.equal(sale.phase,'sold')
     assert.deepEqual(new Set(sale.skipped),new Set([teams.RCB.captain,teams.CSK.captain]))
     assert.equal(sale.teams.MI.purse,0)
     assert.equal(sale.teams.CSK.purse,300)
     for(let i=0;i<60 && room().index===0;i++)await sleep(100)
     assert.equal(room().index,1)
     assert.deepEqual(room().skipped,[teams.MI.captain])
     assert.deepEqual(room().budgetSkipped,room().skipped)
     assert.equal((await bid(c,20)).phase,'bidding')
     rooms.delete(code)
     console.log('PASS budget skip, exact purse, outbid leader, opening price and next-lot reset')
   }
   {
     const {code}=await send(a,'create',{...settings,budget:219})
     const act=(s,type,extra={})=>send(s,'action',{code,type,...extra})
     await act(b,'join',{name:'Guest'})
     for(const s of [a,b])await act(s,'ready',{ready:true})
     const result=await act(a,'start')
     assert.equal(result.phase,'unsold')
     assert.equal(result.skipped.length,2)
     rooms.delete(code)
     console.log('PASS unaffordable opening bid immediately closes unsold')
   }
   for(const socket of [a,b,c])socket.disconnect()
 }
 for(const scenario of ['last opponent','skip first','three teams','all skip','exit before bid','exit after bid']){
   const players=scenario==='three teams'?[a,b,c]:[a,b]
   const {code}=await send(a,'create',{name:'Skip test',manager:'Host',limit:players.length,budgetCrore:5})
   const act=(s,type,extra={})=>send(s,'action',{code,type,...extra})
   for(const s of players.slice(1))await act(s,'join',{name:'Guest'})
   for(const s of players)await act(s,'ready',{ready:true})
   await act(a,'start')
   const bid=()=>act(a,'bid',{increase:100,id:crypto.randomUUID(),version:rooms.get(code).version})
   const skip=s=>act(s,'skip',{lot:0})
   if(scenario==='all skip'){
     await skip(a)
     assert.equal((await skip(b)).phase,'unsold')
   }else if(scenario.startsWith('exit')){
     const exitFirst=scenario==='exit before bid'
     const leave=()=>act(b,'exit')
     const actions=exitFirst?[leave,bid]:[bid,leave]
     await actions[0]()
     assert.equal(rooms.get(code).phase,'bidding')
     await actions[1]()
     const result=rooms.get(code)
     assert.equal(result.phase,'sold')
     assert.equal(result.results.length,1)
     assert.equal(result.teams.CSK.squad.length,1)
     assert.equal(result.teams.CSK.purse,200)
   }else{
     if(scenario==='skip first')await skip(b)
     await bid()
     if(scenario!=='skip first')await skip(b)
     if(players.length===3){
       assert.equal(rooms.get(code).phase,'bidding')
       await skip(c)
     }
     const result=await skip(b)
     assert.equal(result.phase,'sold')
     assert.equal(result.results.length,1)
     assert.equal(result.teams.CSK.squad.length,1)
     assert.equal(result.teams.CSK.purse,200)
   }
   console.log('PASS',scenario)
   rooms.delete(code)
 }
 process.exit(0)
}
if(process.argv.includes('--delete-room')){
 const {io}=await import('socket.io-client')
 const client=n=>io(base,{forceNew:true,extraHeaders:{Cookie:'cricverse_session='+String(n).repeat(64)}})
 const owner=client(1), peer=client(2)
 const send=(socket,event,data)=>socket.timeout(3000).emitWithAck(event,data)
 const {data:{code}}=await send(owner,'create',{name:'Deletion test',manager:'Owner',limit:2,budget:500})
 await send(peer,'action',{type:'join',code,name:'Guest'})
 const events=[]
 peer.on('room:deleted',id=>events.push(id))
 const remove=socket=>send(socket,'deleteRoom',code)
 assert.match((await remove(peer)).error,/owner/)
 rooms.get(code).phase='bidding'
 assert.match((await remove(owner)).error,/Live auctions/)
 rooms.get(code).phase='waiting'
 rejectDelete=true
 assert.match((await remove(owner)).error,/being updated/)
 assert(rooms.has(code))
 assert.deepEqual(events,[])
 rejectDelete=false
 assert.equal((await remove(owner)).data.code,code)
 await sleep(100)
 assert.deepEqual(events,[code])
 assert(!rooms.has(code))
 console.log('PASS owner checks, live protection, lock contention, retry and participant notification')
 owner.disconnect()
 peer.disconnect()
 process.exit(0)
}
if(process.argv.includes('--late-bid')){
 const {io}=await import('socket.io-client')
 const {createHash}=await import('node:crypto')
 const token='1'.repeat(64)
 const uid=createHash('sha256').update(token).digest('hex')
 const code='ABC123'
 const socket=io(base,{extraHeaders:{Cookie:'cricverse_session='+token}})
 const room={code,version:1,phase:'bidding',deadline:Date.now()+5000,index:0,
  members:{[uid]:{team:'CSK',ready:true}},teams:{CSK:{purse:500,squad:[]}},
  pool:[{base:200}],bid:null}
 rooms.set(code,room)
 const reply=await socket.timeout(3000).emitWithAck('syncRoom',{code,version:-1,restore:true})
 assert.equal(reply.data.snapshot.version,1)
 // Inject an expired deadline between worker ticks to exercise rejection before settlement.
 room.deadline=Date.now()-1
 const result=await socket.timeout(3000).emitWithAck('action',{type:'bid',increase:20,id:crypto.randomUUID(),code,version:1})
 assert.equal(result.error,'Bidding has closed.')
 assert.equal(bids.size,0)
 console.log('PASS direct post-deadline bid rejected with no reservation')
 socket.disconnect()
 process.exit(0)
}
const profile=mkdtempSync(join(tmpdir(),'auction-'))
const edge=spawn(process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
 ['--headless=new','--no-first-run','--disable-gpu','--disable-background-networking','--disable-features=msEdgeShoppingAssistant,msEdgeSidebarV2','--disable-background-timer-throttling','--disable-renderer-backgrounding','--user-data-dir='+profile,'--remote-debugging-port=19331','about:blank'],{windowsHide:true,stdio:'ignore'})
const until=async(fn,ms=8000)=>{
 const end=Date.now()+ms
 while(Date.now()<end){const x=await fn();if(x)return x;await sleep(40)}
 throw Error('Timeout '+fn)
}
setTimeout(()=>{console.error('test timeout');edge.kill();process.exit(1)},125000).unref()
let ws
try {
 const info=await until(()=>fetch('http://127.0.0.1:19331/json/version').then(r=>r.json()).catch(()=>null))
 console.log('Edge ready')
 ws=new WebSocket(info.webSocketDebuggerUrl)
 await new Promise(r=>ws.onopen=r)
 const pending=new Map()
 let id=0
 ws.onmessage=e=>{
   const m=JSON.parse(e.data)
   if(m.id){pending.get(m.id)?.(m);pending.delete(m.id)}
 }
 const call=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(Error('CDP timeout '+method)),15000)
   pending.set(++id,m=>{clearTimeout(timeout);m.error?reject(Error(m.error.message)):resolve(m.result)})
   ws.send(JSON.stringify({id,method,params,sessionId}))
 })
 async function browser(n, context){
  const {browserContextId}=context ?? await call('Target.createBrowserContext')
  const {targetId}=await call('Target.createTarget',{browserContextId,url:'about:blank'})
  const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true})
  console.log('target',n)
  const cmd=(method,p)=>call(method,p,sessionId)
  const run=async expression=>{
    if(expression.includes('.requestSubmit()') || (expression.includes('.click()') && !expression.includes('.bid'))){
      await until(()=>run('!document.documentElement.dataset.cvTransition'))
    }
    const r=await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true}).catch(err=>{console.log('Failed expression',expression.slice(0,100));throw err})
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||expression)
    return r.result.value
  }
  await cmd('Runtime.runIfWaitingForDebugger')
  await cmd('Page.enable')
  await cmd('Network.enable')
  if(!context)await cmd('Page.addScriptToEvaluateOnNewDocument',{source:"if(!sessionStorage.seeded){document.cookie='cricverse_session="+String(n).repeat(64)+";path=/';sessionStorage.seeded=1}"})
  await cmd('Page.navigate',{url:context?base+'/teams/'+context.code+'/auction':base+'/teams'})
  await sleep(400)
  if(context){
    await until(()=>run('!!document.querySelector(".countdown")'))
    return {cmd,run}
  }
  await until(()=>run('!!document.querySelector(".cv-heading")'))
  console.log("loaded",n)
  await run("new Promise(r=>{const s=document.createElement('script');s.src='/socket.io/socket.io.js';s.onerror=()=>r(false);s.onload=()=>r(true);document.head.append(s)})")
  await run("window.s=io();window.events=[];s.on('snapshot',r=>events.push(r));true")
  const send=(event,data)=>run('s.timeout(4000).emitWithAck('+JSON.stringify(event)+','+JSON.stringify(data)+')')
  return {cmd,run,send,browserContextId,targetId,act:data=>send('action',data)}
 }
 if(process.argv.includes('--palette')){
  const {cmd,run}=await browser(1)
  await cmd('Page.navigate',{url:base+'/'})
  await until(()=>run('!!document.querySelector(".profile-kit")'))
  const colors=new Set()
  for(const team of ['MI','GT','KKR','RR','SRH','DC','PBKS','LSG','CSK','RCB']){
    await run('document.querySelector(".profile-kit").click()')
    await run(`[...document.querySelectorAll(".avatar-picker div button")].find(b=>b.textContent==='${team}').click()`)
    await until(()=>run(`document.documentElement.dataset.jersey==='${team}' && !document.querySelector(".avatar-picker").open`))
    await sleep(350)
    const color=await run('getComputedStyle(document.querySelector("button.launch")).backgroundColor')
    console.log(team,color)
    colors.add(color)
  }
  assert.equal(colors.size,10)
  await run('document.querySelector(".theme-toggle").click()')
  await until(()=>run('document.documentElement.dataset.theme==="dark"'))
  for(const path of ['/teams','/']){
    await cmd('Page.navigate',{url:base+path})
    await sleep(500)
    await until(()=>run('document.documentElement.dataset.jersey==="RCB" && document.documentElement.dataset.theme==="dark"'))
  }
  console.log('PASS all jersey palettes and dark mode persistence')
 }else if(process.argv.includes('--key-players')){
  const {cmd,run,send}=await browser(1)
  const {data:{code}}=await send('create',{name:'Key test',manager:'Host',limit:2,budget:500})
  const room=rooms.get(code)
  const {keyPlayers}=await import('../key-players.ts')
  const {readFileSync}=await import('node:fs')
  const lines=readFileSync('Key-Players.csv','utf8').trim().split('\n').slice(1)
  room.pool=[{id:'current',name:'Current',role:'Batter',base:100},...lines.map(line=>{
    const [name,nationality,role]=line.split(',')
    const [id]=Object.entries(keyPlayers).find(([,n])=>n===name)
    return {name,nationality,role,id,base:100}
  })]
  room.phase='paused'
  room.remainingMs=5000
  await cmd('Emulation.setDeviceMetricsOverride',{width:360,height:780,deviceScaleFactor:1,mobile:true})
  await cmd('Page.navigate',{url:base+'/teams/'+code+'/auction'})
  await until(()=>run('!!document.querySelector(".key-trigger")'))
  await run('document.querySelector(".key-trigger").click()')
  await until(()=>run('document.querySelectorAll(".key-groups li").length===60'))
  assert.deepEqual(await run('[...document.querySelectorAll(".key-groups h3")].map(el=>el.textContent)'),
    ['Batsmen (17)','Wicketkeepers (12)','All-rounders (16)','Bowlers (15)'])
  assert(await run('document.querySelector(".cv-modal").scrollWidth<=document.querySelector(".cv-modal").clientWidth'))
  await run('document.querySelector(".key-filters input").click()')
  await until(()=>run('!document.querySelector(".key-groups").textContent.includes("India")'))
  const select=role=>run('(()=>{const el=document.querySelector(".key-filters select");el.value='+JSON.stringify(role)+';el.dispatchEvent(new Event("change",{bubbles:true}))})()')
  await select('Batsmen')
  await until(()=>run('document.querySelectorAll(".key-groups li").length===7'))
  await select('All-rounders')
  await until(()=>run('document.querySelector(".key-groups").textContent.includes("Ben Stokes")'))
  assert(await run('document.querySelector(".key-groups").textContent.includes("stats unavailable")'))
  console.log('PASS mobile category counts, overseas batters and Stokes fallback')
 }else if(process.argv.includes('--roster')){
  const {cmd,run,send}=await browser(1)
  const {data:{code}}=await send('create',{name:'Roster test',manager:'Host',limit:2,budget:500})
  const room=rooms.get(code)
  const captain=crypto.randomUUID()
  avatars.set(captain,'RCB')
  room.members[captain]={team:'MI',teamName:'Royal Stars',name:'Guest'}
  room.teams.MI={captain,purse:300,squad:[{id:'1',name:'Auction Pick',role:'Bowler',nationality:'India',franchise:'CSK',price:200}]}
  room.phase='complete'
  await cmd('Emulation.setDeviceMetricsOverride',{width:476,height:686,deviceScaleFactor:1,mobile:true})
  await cmd('Page.reload')
  await sleep(450)
  await until(()=>run('!!document.querySelector(".room-ranks button")'))
  await run('[...document.querySelectorAll(".room-ranks button")].find(el=>el.textContent.includes("Royal Stars")).click()')
  await until(()=>run('!!document.querySelector("dialog.kit-roster[open]")'))
  assert.equal(await run('document.querySelector(".kit-roster").dataset.team'),'RCB')
  assert.match(await run('document.querySelector("#roster-title").textContent'),/Royal Stars 1/)
  assert.deepEqual(await run('[...document.querySelectorAll(".roster-list li strong")].map(el=>el.textContent)'),['Auction Pick'])
  await run('document.querySelector(".roster-shirt").click()')
  await until(()=>run('document.querySelector(".roster-spin").dataset.back==="true"'))
  await run('document.querySelector(".roster-list header button").click()')
  await until(()=>run('!document.querySelector(".kit-roster")'))
  console.log('PASS manager jersey, custom name, purchased squad, flip and close')
 }else if(process.argv.includes('--spin')){
  const {cmd,run,send}=await browser(1)
  await run(`fetch('/api/auth/avatar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({team:'RCB'})}).then(r=>r.ok)`)
  const {data:{code}}=await send('create',{name:'Spin test',manager:'Host',limit:2,budget:500})
  await cmd('Emulation.setDeviceMetricsOverride',{width:476,height:686,deviceScaleFactor:1,mobile:true})
  await cmd('Page.navigate',{url:base+'/teams/'+code+'/auction'})
  await until(()=>run('!!document.querySelector(".spin-hint")'))
  await until(()=>run('document.querySelector(".auction-lobby h1").getAnimations().length>0'))
  await until(()=>run('!document.querySelector(".panel.lobby").getAnimations().length'))
  assert.equal(await run('getComputedStyle(document.querySelector(".panel.lobby")).opacity'),'1')
  console.log('PASS lobby title and player entrance')
  await until(()=>run(`document.querySelector('canvas[data-kit="RCB"]')?.getContext('2d').getImageData(0,0,300,300).data.some(v=>v>0)`))
  console.log('PASS selected profile jersey on batter')
  const rect=await run('document.querySelector(".batter-spin").getBoundingClientRect().toJSON()')
  for(const direction of [-1,1]){
    await cmd('Input.dispatchMouseEvent',{type:'mouseMoved',
      x:rect.left+rect.width*(.5+.3*direction),y:rect.top+rect.height*(.5+.3*direction)})
    await sleep(350)
    const [dx,dy,visible]=await run(`(()=>{
      const matrix=new DOMMatrix(getComputedStyle(document.querySelector('.batter-follow')).transform)
      return [matrix.e,matrix.f,getComputedStyle(document.querySelector('.spin-front')).visibility]
    })()`)
    assert(dx*direction>0 && dy*direction>0)
    assert.equal(visible,'visible')
  }
  console.log('PASS mouse follows both axes with original player visible')
  await run(`window.views=new Set();new MutationObserver(()=>{
    const img=document.querySelector('.spin-views')
    if(getComputedStyle(img).visibility==='visible')views.add(getComputedStyle(img).transform)
  }).observe(document.querySelector('.spin-views'),{attributes:true})
  document.querySelector('.spin-hint').click()`)
  await until(()=>run('views.size===8 && document.querySelector(".batter-spin").ariaValueNow==="0"'))
  console.log('PASS full rotation button')
  for(const touch of [false,true]){
    await cmd('Emulation.setTouchEmulationEnabled',{enabled:touch})
    const angles=[]
    for(let i=0;i<=10;i++){
      const x=rect.left+rect.width*(.97-Math.min(i,9)/9),y=rect.top+rect.height/2
      if(touch)await cmd('Input.dispatchTouchEvent',{type:i===0?'touchStart':i===10?'touchEnd':'touchMove',touchPoints:i===10?[]:[{x,y}]})
      else await cmd('Input.dispatchMouseEvent',{type:i===0?'mousePressed':i===10?'mouseReleased':'mouseMoved',x,y,button:'left',buttons:i===10?0:1,clickCount:1})
      await sleep(70)
      angles.push(await run('document.querySelector(".batter-spin").ariaValueNow'))
      assert(await run(`(()=>{
        const ctx=document.querySelector('canvas[data-kit="RCB"]').getContext('2d')
        const helmet=ctx.getImageData(0,0,300,85).data
        const pants=ctx.getImageData(0,185,300,30).data
        return helmet.some((v,i)=>i%4===0 && helmet[i+3]>200 && helmet[i+2]>v+15)
          && pants.some((v,i)=>i%4===0 && pants[i+3]>200 && v>pants[i+2]+60)
      })()`))
    }
    console.log(touch?'touch':'mouse',angles)
    assert.equal(new Set(angles).size,9)
    assert.equal(angles.at(-1),'0')
  }
 }else if(process.argv.includes('--score-import')){
  delete process.env.CRICKETDATA_API_KEY
  adminSession=true
  const admin=await browser(2)
  await admin.cmd('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true})
  await admin.cmd('Page.navigate',{url:base+'/admin'})
  await until(()=>admin.run('!!document.querySelector(".score-import input[type=file]")'))
  assert(await admin.run('document.querySelector(".score-import input[placeholder]").disabled'))
  const upload=content=>admin.run(`(()=>{
    const input=document.querySelector('.score-import input[type=file]')
    const transfer=new DataTransfer()
    transfer.items.add(new File([${JSON.stringify(content)}],'match.json',{type:'application/json'}))
    input.files=transfer.files
    input.dispatchEvent(new Event('change',{bubbles:true}))
  })()`)
  await upload('broken')
  await until(()=>admin.run('!!document.querySelector(".score-import [role=alert]")'))
  await upload(JSON.stringify({title:'Demo',playedOn:'2027-04-01',performances:[{playerId:'1',stats:{runs:50}}]}))
  await until(()=>admin.run('document.querySelector(".score-import .player-score-value")?.textContent==="60"'))
  assert(await admin.run('document.documentElement.scrollWidth<=innerWidth'))
  await admin.run('document.querySelector(".score-import .primary").click()')
  await until(()=>admin.run('document.body.innerText.includes("Match published")'))
  console.log('PASS mobile JSON upload, error, points preview, publishing and disabled API')
 }else if(process.argv.includes('--live-match')){
  const user=await browser(1)
  const path=base+'/api/fantasy/admin/live-auctions'
  const post=()=>fetch(path,{method:'POST',headers:{Cookie:'cricverse_session='+'1'.repeat(64),'Content-Type':'application/json'},body:'{}'})
  assert.equal((await post()).status,403)
  adminSession=true
  const admin=await browser(2)
  await admin.cmd('Page.navigate',{url:base+'/admin'})
  await until(()=>admin.run('!!document.querySelector(".fantasy-admin nav button")'))
  await admin.run('document.querySelector(".fantasy-admin nav button").click()')
  await until(()=>admin.run('!!document.querySelector(".fixture-form")'))
  await admin.run('document.querySelector(".fixture-form").requestSubmit()')
  await until(()=>admin.run('!!document.querySelector(".fixture-card")'))
  const id=[...fixtures.keys()][0]
  await user.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
  await user.cmd('Page.navigate',{url:base+'/teams/live'})
  await until(()=>user.run('!!document.querySelector(".live-directory nav a[href$=teams]") && !!document.querySelector(".fixture-actions button")'))
  await user.run('document.querySelector(".fixture-actions button").click()')
  await until(()=>user.run('!!document.querySelector(".cv-modal form")'))
  await admin.run('document.querySelector(".fixture-card button").click()')
  await until(()=>user.run('document.querySelector(".fixture-card strong")?.textContent==="Closed" && !document.querySelector(".fixture-actions button")'))
  const client=(await import('socket.io-client')).io(base,{extraHeaders:{Cookie:'cricverse_session='+'3'.repeat(64)}})
  const make=liveMatchId=>client.timeout(3000).emitWithAck('create',{name:'Test room',manager:'Test',limit:2,budget:500,liveMatchId})
  assert.match((await make(id)).error,/closed/)
  assert.equal(rooms.size,0)
  const privateRoom=(await make()).data
  assert(privateRoom.code)
  await until(()=>admin.run('document.querySelector(".fixture-card button").innerText.includes("Reopen")'))
  await admin.run('document.querySelector(".fixture-card button").click()')
  await until(()=>user.run('document.querySelectorAll(".fixture-actions button:enabled").length===2'))
  const fixtureRoom=(await make(id)).data
  assert.equal(fixtureRoom.liveMatch.id,id)
  const join=liveMatchId=>client.timeout(3000).emitWithAck('action',{type:'join',name:'Test',code:fixtureRoom.code,liveMatchId})
  assert.match((await join(crypto.randomUUID())).error,/different match/)
  assert.equal((await join(id)).data.code,fixtureRoom.code)
  const peer=(await import('socket.io-client')).io(base,{extraHeaders:{Cookie:'cricverse_session='+'4'.repeat(64)}})
  const act=async(socket,action)=>{
    const reply=await socket.timeout(3000).emitWithAck('action',{code:fixtureRoom.code,...action})
    assert.ifError(reply.error)
    return reply.data
  }
  await act(peer,{type:'join',name:'Guest',liveMatchId:id})
  for(const socket of [client,peer]) await act(socket,{type:'ready',ready:true})
  const started=await act(client,{type:'start'})
  assert.deepEqual(started.pool.map(p=>p.franchise).sort(),['CSK','MI'])
  const opening=await act(client,{type:'bid',id:crypto.randomUUID(),increase:100,version:started.version})
  const skip={type:'skip',lot:0}
  const sold=await act(peer,skip)
  assert.equal(sold.phase,'sold')
  const winner=sold.teams[opening.bid.team]
  assert.equal(winner.squad[0].id,started.pool[0].id)
  assert.equal(winner.purse,started.budget-opening.bid.amount)
  const duplicate=await act(peer,skip)
  assert.equal(duplicate.results.length,1)
  assert.equal(duplicate.teams[opening.bid.team].purse,winner.purse)
  rooms.get(fixtureRoom.code).phase='complete'
  rooms.get(fixtureRoom.code).deadline=null
  const code=privateRoom.code
  await act(client,{code,type:'join',name:'Test'})
  await act(peer,{code,type:'join',name:'Guest'})
  for(const socket of [client,peer]) await act(socket,{code,type:'ready',ready:true})
  const regular=await act(client,{code,type:'start'})
  assert.deepEqual(regular.pool.map(p=>p.franchise).sort(),['CSK','KKR','MI'])
  const skipped=await act(peer,{code,...skip})
  assert.equal(skipped.phase,'bidding')
  const onlyBid=await act(client,{code,type:'bid',id:crypto.randomUUID(),increase:20,version:skipped.version})
  assert.equal(onlyBid.phase,'sold')
  console.log('PASS opponent skips before or after the bid, single sale and purse deduction')
  peer.disconnect()
  console.log('PASS fixture pool excludes KKR from CSK vs MI')
  await user.run('document.querySelector(".cv-modal button").click()')
  await user.run('document.querySelector(".fixture-actions button:last-child").click()')
  await until(()=>user.run('!!document.querySelector("#join-code")'))
  assert(await user.run('document.documentElement.scrollWidth<=innerWidth'))
  client.disconnect()
  console.log('PASS admin scheduling, closure, private room independence and reopening')
 } else if(process.argv.includes('--invite')){
  const host=await browser(1)
  const fill=(selector,value)=>`{
    const field=document.querySelector(${JSON.stringify(selector)})
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,${JSON.stringify(value)})
    field.dispatchEvent(new Event('input',{bubbles:true}))
  }`

  await host.cmd('Emulation.setDeviceMetricsOverride',{width:360,height:780,deviceScaleFactor:1,mobile:true})
  assert(await host.run('!document.querySelector(".cv-heading button")'))
  await until(()=>host.run('document.querySelector(".cv-header .cv-anniversary")?.naturalWidth>0'))
  await host.run('document.querySelector(".cv-header .wordmark").click()')
  await until(()=>host.run('!!document.querySelector(".rail .tile")'))
  await host.run('document.querySelector(".live-auction").click()')
  await until(()=>host.run('location.pathname==="/teams/live" && !!document.querySelector(".live-directory h1")'))
  assert(await host.run('!document.querySelector(".live-directory form, .live-directory section") && document.documentElement.scrollWidth<=innerWidth'))
  await host.cmd('Page.reload')
  await sleep(350)
  await until(()=>host.run('!!document.querySelector(".live-directory h1")'))
  await host.run('document.querySelector(".cv-header .wordmark").click()')
  await until(()=>host.run('!!document.querySelector(".rail .tile")'))
  console.log('PASS mobile live auction page, title and reload')
  await host.run('document.querySelector(".rail .tile").click()')
  await until(()=>host.run('!!document.querySelector("[name=roomName]")'))
  await host.run(fill('.cv-modal .name input','Captain')+fill('[name=roomName]','  '))
  await host.run('document.querySelector(".cv-modal form").requestSubmit()')
  await until(()=>host.run('!!document.querySelector(".cv-modal [role=alert]")'))
  assert.equal(rooms.size,0)
  assert(await host.run('!document.querySelector("#invite-code")'))
  await host.run(fill('[name=roomName]','Invite test'))
  await host.run('document.querySelector(".cv-modal form").requestSubmit()')
  await until(()=>host.run('!!document.querySelector(".roomline") && !document.documentElement.dataset.cvTransition'))
  assert(await host.run('!document.querySelector(".cv-modal") && document.documentElement.scrollWidth<=innerWidth'))
  const code=await host.run('location.pathname.split("/")[2]')
  assert.equal(rooms.size,1)
  assert(rooms.has(code))
  const link=base+'/?room='+code
  await host.run("Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>window.copied=t}});document.querySelector('.roomline button').click()")
  assert.equal(await host.run('window.copied'),link)
  console.log('PASS mobile creation without popup and copy invite')
  const guest=await browser(2)
  await guest.cmd('Network.clearBrowserCookies')
  await guest.cmd('Page.navigate',{url:link})
  await until(()=>guest.run('location.pathname==="/login" && !!document.querySelector("#account")'))
  await until(()=>guest.run('document.querySelector(".account-ice .cv-anniversary")?.naturalWidth>0'))
  await guest.run(fill('#account input[type=email]','qa@example.com')+fill('#account input[type=password]','qa-password'))
  await guest.run('document.querySelector("#account").requestSubmit()')
  await until(()=>guest.run('document.querySelector("#join-code")?.value==="'+code+'"'))
  await guest.run(fill('.cv-modal .name input','Guest')+fill('#join-code','000000'))
  await guest.run('document.querySelector(".cv-modal form").requestSubmit()')
  await until(()=>guest.run('document.body.innerText.includes("Room not found")'))
  await guest.run(fill('#join-code',code))
  await guest.run('document.querySelector(".cv-modal form").requestSubmit()')
  await until(()=>guest.run('location.pathname==="/teams/'+code+'/auction" && !!document.querySelector(".roster")'))
  assert.equal(Object.keys(rooms.get(code).members).length,2)
  const third=await browser(3)
  assert.match((await third.act({type:'join',code,name:'Third'})).error,/full/)
  await third.cmd('Page.navigate',{url:base+'/?room=BAD'})
  await until(()=>third.run('document.body?.innerText.includes("Invalid room code")'))
  await third.cmd('Page.navigate',{url:link})
  await until(()=>third.run('document.querySelector("#join-code")?.value==="'+code+'"'))
  await third.run(fill('.cv-modal .name input','Third'))
  await third.run('document.querySelector(".cv-modal form").requestSubmit()')
  await until(()=>third.run('document.body.innerText.includes("This room is full")'))
  rooms.delete(code)
  await third.run('document.querySelector(".cv-modal form").requestSubmit()')
  await until(()=>third.run('document.body.innerText.includes("Room not found")'))
  console.log('PASS invitation login, prefill, missing room, join and full room')
  await host.cmd('Page.navigate',{url:base+'/teams'})
  await until(()=>host.run('!!document.querySelector(".cv-heading")'))
  assert(await host.run(`document.querySelector(".cv-header nav > :nth-child(2)").innerText.trim()==="Logout" && !document.querySelector('.cv-header nav a[href="/teams"]') && document.documentElement.scrollWidth<=innerWidth`))
  await host.run('document.querySelector(".cv-header nav > :nth-child(2)").click()')
  await until(()=>host.run('location.pathname==="/login" && !!document.querySelector("#account")'))
  console.log('PASS mobile My Teams logout')
 } else {

 const [a,b,c,d]=[await browser(1),await browser(2),await browser(3),await browser(4)]
 const abc=[a,b,c]
 const create={name:'Test match',manager:'Manager',budget:1100,limit:3,bidSeconds:8,squadLimit:2}
 const {data:{code}}=await a.send('create',create)
 const other=(await d.send('create',create)).data.code
 assert.notEqual(other,code)
 assert.match((await b.send('deleteRoom',other)).error,/owner/)
 assert(rooms.has(other))
 const peer=await browser(6)
 assert((await peer.act({type:'join',code:other,name:'Observer'})).data)
 await peer.run('document.querySelector(".cv-header nav a").click()')
 await until(()=>peer.run('location.pathname==="/" && !!document.querySelector(".cinema .intro")'))
 await peer.cmd('Page.reload')
 await sleep(450)
 await until(()=>peer.run('!!document.querySelector(".cinema .poster canvas")'))
 assert(await peer.run('document.querySelector(".cinema").getAnimations({subtree:true}).some(a=>a.playState==="running")'))
 await peer.run('document.querySelector(".rail .tile").click()')
 await until(()=>peer.run('!!document.querySelector("[name=roomName]")'))
 await peer.run('document.querySelector(".cv-modal button").click()')
 await until(()=>peer.run('!!document.querySelector(".cinema .bar")'))
 await until(()=>peer.run('!!document.querySelector(".cinema .bar")'))
 await peer.run('document.querySelector(".cinema .bar > button:not(.profile-kit)").click()')
 await until(()=>peer.run('!!document.querySelector(".cv-card")'))
 console.log('PASS authenticated homepage refresh, animation, create tile and My Teams link')
 await d.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true})
 await d.cmd('Page.reload')
 await sleep(300)
 await until(()=>d.run('document.querySelectorAll(".cv-card").length===1'))
 assert(await d.run('document.body.innerText.includes("'+other+'") && !document.body.innerText.includes("'+code+'")'))
 assert(await d.run('document.documentElement.scrollWidth<=innerWidth'))
 assert(await d.run('!document.querySelector(".cv-heading button")'))
 await d.run('document.querySelector(".cv-card h2 a").click()')
 await until(()=>d.run('location.pathname.endsWith("'+other+'") && !!document.querySelector(".cv-card")'))
 await d.run('history.back()')
 await until(()=>d.run('!!document.querySelector(".cv-grid")'))
 await d.run('history.forward()')
 await until(()=>d.run('location.pathname.endsWith("'+other+'") && !!document.querySelector(".cv-card")'))
 console.log('PASS mobile width, create form, browser back and forward')
 await d.cmd('Page.reload')
 await sleep(350)
 await until(()=>d.run('!!document.querySelector(".cv-card")'))
 await d.run('document.querySelector(".cv-header nav a:nth-child(2)").click()')
 await until(()=>d.run('!!document.querySelector(".cv-grid")'))
 await d.run('document.querySelector(".exit-room").click()')
 assert(await d.run('!!document.querySelector(".cv-modal")'))
 await d.run('document.querySelector(".cv-modal .controls button").click()')
 assert(rooms.has(other))
 await d.run('document.querySelector(".exit-room").click()')
 rejectDelete=true
 await d.run('document.querySelector(".cv-danger").click()')
 await until(()=>d.run('document.querySelector(".exit-room")?.disabled && document.body.innerText.includes("Deleting")'))
 await until(()=>d.run('!!document.querySelector(".team-toast[role=alert]") && !!document.querySelector(".cv-card")'))
 assert(rooms.has(other))
 assert.equal(deletes,1)
 rejectDelete=false
 await d.run('document.querySelector(".exit-room").click()')
 await d.run('document.querySelector(".cv-danger").click()')
 await until(()=>peer.run('!!document.querySelector(".team-toast") && !document.querySelector(".cv-card")'),3000)
 assert.equal(deletes,2)
 console.log('PASS failed deletion retained card, loading, error toast and peer removal without refresh')
 await until(()=>d.run('!!document.querySelector(".team-toast") && !document.querySelector(".cv-card")'))
 assert(!rooms.has(other))
 await d.cmd('Page.reload')
 await sleep(400)
 await until(()=>d.run('!!document.querySelector(".cv-empty")'))
 console.log('PASS membership filter, details refresh, deletion authorization, cancel, confirm and toast')
 const isolated=await browser(5)
 const isolatedCode=(await isolated.send('create',create)).data.code
 assert.notEqual(isolatedCode,code)
 const action=async(p,type,extra={})=>{
   const reply=await p.act({type,code,...extra})
   assert(!reply.error,reply.error);return reply.data
 }
 for(const p of [b,c])await action(p,'join',{name:'Manager'})
 for(const [i,p] of abc.entries()){
   await action(p,'team',{team:['CSK','MI','RCB'][i]})
   await action(p,'ready',{ready:true})
 }
 const identical=async()=>{
   const expected=rooms.get(code)
   await until(async()=> (await Promise.all(abc.map(p=>p.run('events.at(-1)?.version')))).every(v=>v===expected.version))
   for(const p of abc)assert.deepEqual(await p.run('events.at(-1)'),expected)
 }
 await identical()
 console.log('PASS lobby in three Edge contexts')
 if(process.argv.includes('--navigation')){
   rooms.get(code).phase='complete'
   await a.cmd('Page.navigate',{url:base+'/teams/'+code+'/scoreboard'})
   await sleep(450)
 } else {
 await action(a,'start')
 assert.equal(rooms.get(code).phase,'bidding')
 assert.match((await a.send('deleteRoom',code)).error,/Live auctions/)
 await identical()
 const room=()=>rooms.get(code)
 const control=type=>({type,code,lot:room().index,version:room().version})
 const bid=increase=>({...control('bid'),increase,id:crypto.randomUUID()})
 const first=bid(20)
 assert.match((await b.act(control('pause'))).error,/auctioneer/)
 assert.ok((await a.act(control('sold'))).error)
 busyBid=true
 const retry=await Promise.all([a.act(first),a.act(first),a.act(first)])
 assert.equal(retry.filter(r=>r.data).length,1)
 assert.equal(room().bid.amount,220)
 assert.equal(room().bidHistory.length,1)
 assert.equal(bids.size,1)
 assert((await b.act(bid(100))).data)
 assert.equal(room().bid.amount,320)
 await identical()
 const race=await Promise.all([a.act(bid(500)),c.act(bid(500))])
 assert.equal(race.filter(r=>r.data).length,1)
 assert.equal(room().bid.amount,820)
 assert.match((await b.act(bid(0))).error,/too low/)
 for(let i=0;i<11;i++)assert((await (i%2?a:b).act(bid(20))).data)
 const before=structuredClone(room())
 assert.match((await c.act(bid(100))).error,/purse/)
 assert.deepEqual(room(),before)
 await identical()
 assert.deepEqual(await isolated.run('events'),[])
 console.log('PASS +20 L, +1 Cr, +5 Cr, retry, race, purse, identical snapshots')
 const load=async p=>{
  await p.cmd('Page.addScriptToEvaluateOnNewDocument',{source:"window.connections=[];window.WebSocket=class extends WebSocket{constructor(...args){super(...args);connections.push(this)}}"})
  await p.cmd('Page.navigate',{url:base+'/teams/'+code+'/auction'})
  await until(()=>p.run('!!document.querySelector(".countdown")').catch(()=>false))
 }
 await Promise.all([a,b,c,d].map(load))
 const hostClick=async label=>{
   const button='Array.from(document.querySelectorAll(".auctioneer button")).find(x=>x.textContent==='+JSON.stringify(label)+'&&!x.disabled)'
   await until(()=>a.run('!!'+button))
   await a.run(button+'.click()')
 }
 const timers=()=>Promise.all(abc.map(p=>p.run('Number(document.querySelector(".countdown span")?.textContent)')))
 assert(await d.run("document.body.innerText.includes('Watching live')"))
 await hostClick('Pause')
 await until(()=>room().phase==='paused')
 await until(()=>b.run('!document.querySelector(".bid-options button:enabled")'))
 if(process.argv.length===2){
   for(const page of [a,d]){
     await page.run('document.querySelector(".key-trigger").click()')
     await until(()=>page.run('document.querySelectorAll(".key-watch li").length===2'))
   }
   const listed='Array.from(document.querySelectorAll(".key-watch li strong"),el=>el.textContent)'
   const names=await a.run(listed)
   assert.deepEqual(names,await d.run(listed))
   assert.deepEqual(names.sort(),room().pool.slice(1).map(p=>p.name).sort())
   await a.run('document.querySelector(".key-watch button").click()')
 }
 const frozen=await timers()
 await sleep(1100)
 assert.deepEqual(await timers(),frozen)
 await hostClick('Resume')
 await until(()=>room().phase==='bidding')
 const deadline=room().deadline
 await b.cmd('Page.reload')
 await sleep(200)
 await until(()=>b.run('!!document.querySelector(".countdown")').catch(()=>false))
 assert.equal(room().deadline,deadline)
 const clocks=await timers()
 assert(Math.max(...clocks)-Math.min(...clocks)<=1 && Math.max(...clocks)<=8)
 console.log('PASS spectator, pause, resume and reload',clocks)
 const offline=offline=>b.cmd('Network.emulateNetworkConditions',{offline,latency:0,downloadThroughput:-1,uploadThroughput:-1})
 await offline(true)
 await b.run('connections.forEach(s=>s.close())')
 await until(()=>b.run("document.body.innerText.includes('Reconnecting')"))
 await a.run('document.querySelector(".bid-options button").click()')
 await until(()=>room().bid.amount===1060)
 await offline(false)
 await until(()=>b.run('document.querySelectorAll(".bid-history li").length==='+bids.size+' && !!document.querySelector(".bid-options button:enabled")'))
 assert.equal(await b.run('connections.filter(s=>s.readyState===1).length'),1)
 console.log('PASS missed bid recovered and one open socket')
 await until(()=>b.run('Number(document.querySelector(".countdown span")?.textContent)===1'),10000)
 const count=bids.size
 delayedBid=true
 await b.run('document.querySelector(".bid-options button").click()')
 await until(()=>room().phase==='sold')
 assert.equal(bids.size,count)
 console.log('PASS late bid rejected and winning bid settled')
 const price=room().bid.amount
 assert.equal(price,1060)
 for(const p of abc)await until(()=>p.run('!!document.querySelector(".result.sold")'))
 assert(await a.run('document.querySelector(".lot-results summary").textContent==="Lot results (1)"'))
 assert.equal(rooms.get(code).teams.CSK.purse,1100-price)
 assert.equal(rooms.get(code).teams.CSK.squad.length,1)
 console.log('PASS sale and single purse deduction')
 for(const p of abc)assert(await p.run('getComputedStyle(document.querySelector(".result.sold")).animationName.includes("sold-reveal")'))
 assert(await a.run(`getComputedStyle(document.querySelector('.lot-hammer rect:last-child')).fill==='rgb(255, 255, 255)'`))
 console.log('PASS SOLD animation CSS on three browsers')
 for(const p of abc)assert(await p.run(`document.querySelector('.lot-reveal[data-outcome=sold] .lot-caption b')?.textContent==='₹${(price/100).toFixed(2)} Cr' &&
   getComputedStyle(document.querySelector('.lot-hammer')).animationName==='lot-strike'`))
 const soldAt=Date.now()
 await offline(true)
 await b.run('connections.forEach(s=>s.close())')
 await c.cmd('Page.reload')
 await sleep(250)
 await offline(false)
 await until(()=>c.run('!!document.querySelector(".result.sold") && !document.querySelector(".countdown")').catch(()=>false))
 await until(()=>b.run('!!document.querySelector(".result.sold") && !document.querySelector(".countdown") && document.body.innerText.includes("Connected")'))
 console.log('PASS reload and reconnect during sold',Date.now()-soldAt)
 async function fresh(index){
   await until(()=>rooms.get(code).index===index)
   await Promise.all(abc.map(p=>until(()=>p.run('Number(document.querySelector(".countdown span")?.textContent)===8'),1500)))
   console.log('PASS three fresh countdowns for lot',index+1)
 }
 await fresh(1)
 assert(await a.run('document.querySelector(".skip-controls button").disabled && document.querySelector(".skip-controls button").textContent==="Auto-skipped"'))
 assert(await b.run('document.querySelector(".skip-controls span").textContent.includes("1/3 skipped")'))
 console.log('PASS automatic skip visible to affected team and opponents')
 if(process.argv.length===2){
   await until(()=>d.run('document.querySelectorAll(".key-watch li").length===1'))
   assert.equal(await d.run('document.querySelector(".key-watch li strong").textContent'),room().pool[2].name)
   console.log('PASS key players consistent for host and spectator, refreshed on next lot')
 }
 const secondDeadline=rooms.get(code).deadline
 await call('Target.closeTarget',{targetId:c.targetId})
 abc[2]=await browser(3,{browserContextId:c.browserContextId,code})
 assert.equal(rooms.get(code).deadline,secondDeadline)
 assert.equal(await abc[2].run('document.querySelectorAll(".bid-history li").length'),bids.size)
 console.log('PASS tab closed and reopened with saved account and room')
 await until(()=>rooms.get(code).phase==='unsold',11000)
 for(const p of abc)await until(()=>p.run('!!document.querySelector(".result.unsold")'))
 assert(await a.run('document.querySelector(".lot-results summary").textContent==="Lot results (2)"'))
 for(const p of abc)assert(await p.run('getComputedStyle(document.querySelector(".result.unsold")).animationName.includes("score-tick")'))
 console.log('PASS UNSOLD animation CSS on three browsers')
 for(const p of abc)assert(await p.run(`!!document.querySelector('.lot-reveal[data-outcome=unsold] .lot-turn') &&
   !document.querySelector('.lot-caption b')`))
 await fresh(2)
 const finalDeadline=rooms.get(code).deadline
 await sleep(Math.max(0,finalDeadline-Date.now()+30))
 await b.run('document.querySelector(".bid")?.click()')
 await until(()=>rooms.get(code).phase==='unsold',11000)
 await until(()=>room().phase==='selecting')
 assert.equal(room().deadline,null)
 await until(()=>a.run('document.querySelectorAll(".unsold-picker input[type=checkbox]").length===2'))
 await until(()=>b.run('!!document.querySelector(".unsold-wait")'))
 assert(await a.run('document.querySelector(".unsold-start").disabled'))
 await a.run('document.querySelector(".unsold-picker input[type=checkbox]").click()')
 await a.run('document.querySelector(".unsold-start").click()')
 await fresh(3)
 assert.equal(room().roundTwoStart,3)
 assert.deepEqual(room().pool.slice(3).map(p=>p.id),room().pool.slice(1,2).map(p=>p.id))
 assert.equal(room().teams.CSK.purse,1100-price)
 assert(await b.run('document.querySelector(".auction-header").textContent.includes("Round 2")'))
 await b.run('document.querySelector(".bid-options button").click()')
 await until(()=>room().bid?.amount===220)
 await until(()=>room().phase==='sold',11000)
 assert.equal(room().teams.MI.squad[0].id,room().pool[1].id)
 await until(()=>room().phase==='complete')
 assert.equal(room().pool.length,4)
 assert.deepEqual(room().results.map(r=>r.outcome),['sold','unsold','unsold','sold'])
 assert.deepEqual(phases.map(x=>x[1]),['ready','bidding','paused','bidding','sold','transition','bidding','unsold','transition','bidding','unsold','transition','selecting','bidding','sold','transition','complete'])
 for(const i of [4,7,10,14]){assert(phases[i+1][2]-phases[i][2]>=2500);assert(phases[i+2][2]-phases[i+1][2]>=600)}
 console.log('PASS no duplicate transitions',phases)
 assert.equal(rooms.get(code).deadline,null)
 console.log('PASS unsold and completion')
 }
 await until(()=>a.run('location.pathname.endsWith("/scoreboard") && !!document.querySelector(".final-scoreboard")'))
 console.log('scoreboard rendered')
 await a.cmd('Page.reload')
 await sleep(350)
 await until(()=>a.run('!!document.querySelector(".final-scoreboard")'))
 console.log('scoreboard refreshed')
 if(process.argv.includes('--navigation')){
 for(const p of [b,c,d,peer,isolated])await call('Target.disposeBrowserContext',{browserContextId:p.browserContextId})
 await a.run('document.querySelector(".cv-header button").click()')
 await until(()=>a.run('location.pathname==="/login" && !!document.querySelector("#account")'))
 console.log('logout redirect')
 await a.cmd('Page.navigate',{url:base+'/teams'})
 await sleep(400)
 await until(()=>a.run('location.pathname==="/login" && !!document.querySelector("#account")'))
 await a.cmd('Page.navigate',{url:base+'/signup'})
 await sleep(400)
 await until(()=>a.run('!!document.querySelector("#account a") && location.pathname==="/signup"'))
 await a.run('document.querySelector("#account a").click()')
 await until(()=>a.run('location.pathname==="/login"'))
 await a.run(`document.querySelectorAll('#account input').forEach((field,i)=>{
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,i?'qa-password':'qa@example.com')
 field.dispatchEvent(new Event('input',{bubbles:true}))
 }); document.querySelector('#account').requestSubmit()`)
 await until(()=>a.run('location.pathname==="/" && document.querySelector(".cinema .bar > button:not(.profile-kit)")?.textContent==="My Teams"'))
 console.log('PASS scoreboard reload, logout, protected route and login redirect')
 await a.cmd('Page.navigate',{url:base+'/admin'})
 await sleep(450)
 await until(()=>a.run('document.body.innerText.includes("Administrator access required")'))
 adminSession=true
 await a.cmd('Page.reload')
 await sleep(450)
 await until(()=>a.run('!!document.querySelector(".fantasy-admin")'))
 adminSession=false
 await a.run('document.querySelector(".cv-header button").click()')
 await until(()=>a.run('location.pathname==="/login" && !!document.querySelector("#account a")'))
 await a.run('document.querySelector("#account a").click()')
 await until(()=>a.run('location.pathname==="/signup"'))
 await a.run(`document.querySelectorAll('#account input').forEach((field,i)=>{
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,i?'qa-password':'qa@example.com')
 field.dispatchEvent(new Event('input',{bubbles:true}))
 }); document.querySelector('#account').requestSubmit()`)
 await until(()=>a.run('location.pathname==="/" && document.querySelector(".cinema .bar > button:not(.profile-kit)")?.textContent==="My Teams"'))
 console.log('PASS admin access check, admin refresh and signup redirect')
 }
 }
} catch(e){console.error(e);process.exitCode=1}
finally {if(ws?.readyState===1)ws.send(JSON.stringify({id:999999,method:'Browser.close'}));else edge.kill();await sleep(400);process.exit(process.exitCode||0)}
