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
let rejectDelete=false, deletes=0
let delayedBid=false
let committedAt=0
const phases=[]
const rooms=new Map(), bids=new Set()
const rows=(...rows)=>({rows,rowCount:rows.length})
async function query(sql,args=[]){
 const [code,uid,version]=args
 const room=structuredClone(rooms.get(code))
 if(sql.includes('with account as'))return rows({})
 if(sql.includes('as accounts,'))return rows({accounts:1,rooms:rooms.size,live:0,completed:0})
 if(sql.includes('select id,password_hash'))return rows({id:'qa-test',password_hash:'fixture:'+scryptSync('qa-password','fixture',64).toString('hex')})
 if(sql.includes('delete from public.auction_rooms')){
   if(!room || (room.creator??room.host)!==uid || !room.members[uid])return rows()
   const phase=room.phase
   if(!['waiting','complete'].includes(phase))return rows({phase,members:null})
   deletes++
   await sleep(350)
   if(rejectDelete)throw Object.assign(new Error('busy'),{code:'55P03'})
   rooms.delete(code)
   return rows({phase,members:Object.keys(room.members)})
 }
 if(sql.includes('order by code'))return rows(...[...rooms.values()].filter(item=>item.members[code]).map(state=>({state})))
 if(sql.includes('select state from public.auction_rooms') && sql.includes('members'))return room?.members[uid]?rows({state:room}):rows()
 if(sql.includes('select rules'))return rows({rules:[]})
 if(sql.includes('select a.id, a.is_admin')) return rows({id:code,is_admin:adminSession,expires_at:new Date(Date.now()+3600000)})
 if(sql.includes('jsonb_set')){
   rooms.get(code).deadline=version
   return rows({})
 }
 if(sql.includes('insert into public.auction_rooms')||sql.includes('update public.auction_rooms')) {
   if(room?.phase!==uid.phase && uid.phase!=='waiting') phases.push([uid.index,uid.phase,Date.now()])
   rooms.set(code,structuredClone(uid));return rows({})
 }
 if(sql.includes('for update'))return room?rows({state:room,sampled:new Date()}):rows()
 if(sql.includes('as sampled'))return room && (room.members[uid]||room.phase==='bidding')?rows({sampled:new Date(),snapshot:version===room.version?null:room}):rows()
 if(sql.includes('as now'))return rows({now:new Date()})
 if(sql.includes('deadline <='))return rows(...[...rooms.values()].filter(r=>r.deadline && r.deadline<=Date.now()).map(({code})=>({code})))
 if(sql.includes('pool_order'))return rows(...[1,2,3].map(i=>({id:String(i),name:'Player '+i,base:200,role:'Batter'})))
 return rows()
}
let lock=Promise.resolve()
pg.Pool.prototype.query=query
pg.Pool.prototype.connect=async function(){
 const previous=lock
 let release
 lock=new Promise(resolve=>release=resolve)
 await previous
 let reserved
 return {release,async query(sql,args){
   if(sql.includes('auction_bid_requests')){
     const key=args.join('/')
     if(delayedBid){delayedBid=false;await sleep(1200)}
     const locked=await query(sql,args)
     locked.rows[0].reserved=!bids.has(key)
     if(!bids.has(key))reserved=key
     return locked
   }
   if(sql==='commit' && reserved){committedAt=Date.now();bids.add(reserved)}
   return query(sql,args)
 }}
}
process.env.AUCTION_BIND_HOST='127.0.0.1'
process.env.PORT='19876'
process.env.DATABASE_URL='postgres://localhost/test'
await import('../server.ts')
const base='http://127.0.0.1:19876'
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
 const result=await socket.timeout(3000).emitWithAck('action',{type:'bid',id:crypto.randomUUID(),code,version:1})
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
 const a=await browser(1)
 await a.cmd('Page.navigate',{url:base+'/'})
 await until(()=>a.run("!!document.querySelector('.bar > .origin-button')"))
 for(const theme of ['light','dark']){
 await a.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:400})
 await a.run("document.documentElement.dataset.theme='"+theme+"'")
 await sleep(1050)
 const pos=await a.run("var btn=document.querySelector('.bar > .origin-button');var r=btn.getBoundingClientRect();[r.left+5,r.top+r.height/2,btn.textContent]")
 const read=()=>a.run("[getComputedStyle(btn).backgroundColor,new DOMMatrix(getComputedStyle(btn,'::before').transform).a]")
 const start=await read()
 await a.cmd('Input.dispatchMouseEvent',{type:'mouseMoved',x:pos[0],y:pos[1]})
 await sleep(300);const mid=await read()
 await sleep(720);const end=await read()
 console.log(theme,pos,start,mid,end)
 assert.equal(pos[2],'My Teams');assert.equal(start[0],mid[0]);assert(mid[1]>0&&mid[1]<1);assert.equal(end[1],1)
 }
} catch(e){console.error(e);process.exitCode=1}
finally {if(ws?.readyState===1)ws.send(JSON.stringify({id:999999,method:'Browser.close'}));else edge.kill();await sleep(400);process.exit(process.exitCode||0)}


