// Opt-in integration: node --import tsx tests/auction-recovery.mjs
// One Supabase session owns temporary copies of the two room tables.
// Child servers restart independently. No real room or account is written.
import 'dotenv/config'
import pg from 'pg'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {io} from 'socket.io-client'
import assert from 'node:assert/strict'

if (process.send) {
  process.env.VERCEL='1'
  process.env.DATABASE_URL='postgres://localhost/unused'
  const pending=new Map()
  process.on('message',({id,result,error})=>{
    const {resolve,reject}=pending.get(id)
    pending.delete(id)
    if(error) reject(Error(error))
    else resolve(result)
  })
  function query(sql,args=[],transaction=false){
    if(sql.includes('select a.id, a.is_admin')) return Promise.resolve({rows:[
      {id:args[0].replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/,'$1-$2-$3-$4-$5'),expires_at:new Date(Date.now()+600000)}
    ]})
    const id=randomUUID()
    return new Promise((resolve,reject)=>{
      pending.set(id,{resolve,reject})
      process.send({id,sql,args,transaction})
    })
  }
  pg.Pool.prototype.query=(sql,args)=>query(sql,args)
  pg.Pool.prototype.connect=async function(){
    const previous=this.lock
    let release
    this.lock=new Promise(resolve=>release=resolve)
    await previous
    return {query:(sql,args)=>query(sql,args,true),release}
  }
  const {default:server}=await import('../server.ts')
  server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}))
} else {
  const db=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:8000})
  const children=new Set(),sockets=[]
  // Serialize the test's single temporary connection and use savepoints in place of commits.
  let owner=null
  const queue=[]
  let busy=false
  async function drain(){
    if(busy)return
    busy=true
    try {
      while(queue.length){
        const i=owner ? queue.findIndex(x=>x.child===owner && x.transaction) : 0
        if(i<0)break
        const {child,id,sql,args}=queue.splice(i,1)[0]
        if(sql==='begin')owner=child
        try {
          const stmt=({begin:'savepoint mutation',commit:'release savepoint mutation',rollback:'rollback to savepoint mutation'})[sql] ??
            sql.replaceAll('public.auction_rooms','pg_temp.auction_rooms').replaceAll('public.auction_bid_requests','pg_temp.auction_bid_requests')
          assert(!/\b(update|insert into|delete from)\s+public\./i.test(stmt))
          const {rows,rowCount}=await db.query(stmt,args)
          if(child.connected)child.send({id,result:{rows,rowCount}})
        }catch(e){
          if(child.connected)child.send({id,error:e.message})
        }finally{if(sql==='commit'||sql==='rollback')owner=null}
      }
    }finally{busy=false}
  }
  async function boot(){
    const child=fork(new URL(import.meta.url),[],{serialization:'advanced'})
    children.add(child)
    return new Promise((resolve,reject)=>{
      child.once('error',reject)
      child.on('message',m=>{
        if(m.port)return resolve({child,url:'http://127.0.0.1:'+m.port})
        queue.push({child,...m})
        void drain()
      })
    })
  }
  async function client(server,n){
    const socket=io(server.url,{forceNew:true,reconnection:false,extraHeaders:{Cookie:'cricverse_session='+String(n).repeat(64)}})
    sockets.push(socket)
    socket.on('snapshot',room=>{socket.latest=room})
    await once(socket,'connect')
    return socket
  }
  const send=(s,e,d)=>s.timeout(12000).emitWithAck(e,d)
  async function ok(s,e,d){
    const reply=await send(s,e,d)
    assert(!reply.error,reply.error)
    return reply.data
  }
  const act=(s,code,type,extra={})=>ok(s,'action',{type,code,...extra})
  async function start(host,guests){
    const {code}=await ok(host,'create',{manager:'Host',name:'Test',limit:guests.length+1,budget:500,bidSeconds:25})
    for(const g of guests)await act(g,code,'join',{name:'Guest'})
    for(const g of [host,...guests])await act(g,code,'ready',{ready:true})
    return act(host,code,'start')
  }
  async function waitFor(s,condition){
    for(let i=0;i<420;i++){
      if(s.latest && condition(s.latest))return s.latest
      await sleep(100)
    }
    throw Error('Snapshot timeout: '+s.latest?.phase)
  }
  const timeout=setTimeout(()=>{for(const child of children)child.kill();process.exit(1)},180000)
  try {
    await db.connect()
    await db.query('begin')
    await db.query("set local statement_timeout='6s'")
    for(const table of ['auction_rooms','auction_bid_requests'])
      await db.query('create temp table '+table+' (like public.'+table+' including all) on commit drop')
    const one=await boot(), two=await boot()
    let a=await client(one,1)
    const b=await client(two,2),c=await client(two,3),d=await client(two,4),e=await client(two,5)
    const second=await start(d,[e])
    const paused=await act(d,second.code,'pause',{version:second.version,lot:0})
    const first=await start(a,[b,c])
    const {code}=first
    const bid={increase:1,version:first.version,id:randomUUID()}
    const opening=await act(a,code,'bid',bid)
    assert.equal(opening.bid.amount,first.pool[0].base+1)
    await waitFor(c,r=>r.version===opening.version)
    const resumed=await act(d,second.code,'resume',{version:paused.version,lot:0})
    const other=await act(e,second.code,'bid',{increase:10,version:resumed.version,id:randomUUID()})
    assert.equal(other.bid.amount,second.pool[0].base+10)
    assert.equal(c.latest.code,code)
    console.log('PASS independent live rooms and cross-instance broadcast')
    one.child.kill()
    await once(one.child,'exit')
    const restarted=await boot()
    a=await client(restarted,1)
    const restored=await ok(a,'syncRoom',{code,version:-1,restore:true})
    assert.equal(restored.snapshot.deadline,opening.deadline)
    assert.equal(restored.snapshot.version,opening.version)
    assert.match((await send(a,'action',{code,type:'bid',...bid})).error,/already submitted/)
    console.log('PASS restart, persisted deadline and duplicate rejection')
    const raised=await act(b,code,'bid',{increase:5,version:opening.version,id:randomUUID()})
    assert.equal(raised.bid.amount,opening.bid.amount+5)
    const closed=await waitFor(a,r=>r.phase==='closed')
    const sell={type:'sold',code,version:closed.version,lot:0}
    assert.match((await send(c,'action',sell)).error,/auctioneer/)
    const sold=await ok(a,'action',sell)
    assert((await send(a,'action',sell)).error)
    assert.equal(sold.teams.MI.purse,500-raised.bid.amount)
    assert.equal(sold.teams.MI.squad.length,1)
    const otherClosed=await waitFor(d,r=>r.phase==='closed')
    const unsold=await act(d,second.code,'unsold',{version:otherClosed.version,lot:0})
    assert.equal(unsold.teams.MI.purse,500)
    assert.equal(unsold.teams.MI.squad.length,0)
    assert.equal(unsold.bid,null)
    await waitFor(c,r=>r.index===1 && r.phase==='bidding')
    console.log('PASS host-only sale, duplicate decision rejected, unsold with bids, next lot')
  } finally {
    clearTimeout(timeout)
    for(const s of sockets)s.disconnect()
    for(const child of children)if(!child.killed)child.kill()
    await db.query('rollback').finally(()=>db.end())
  }
}
