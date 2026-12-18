import 'dotenv/config'
import pg from 'pg'
import { io } from 'socket.io-client'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'

const clients = []
const base = 'http://127.0.0.1:' + (process.env.PORT || 3000)
let code, db, stage = 'configuration'
const send = (p,event,data) => p.socket.timeout(8000).emitWithAck(event,data)
async function action(p,type,extra={}) {
  const reply = await send(p,'action',{code,type,...extra})
  assert.ok(reply.data)
  return reply.data
}
async function run() {
  assert.ok(process.env.DATABASE_URL)
  db = new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:7000,query_timeout:10000})
  assert.ok(db.host.endsWith('.supabase.com') || db.host.endsWith('.supabase.co'))
  stage = 'PostgreSQL connection'
  await db.connect()
  stage = 'schema and player pool'
  const check = await db.query('select exists(select 1 from public.auction_players where active) as populated, (select ssl from pg_stat_ssl where pid=pg_backend_pid()) as tls')
  console.log('PostgreSQL connected. Active players:',check.rows[0].populated,'Backend TLS:',check.rows[0].tls)
  if (!process.argv.includes('--live')) return
  assert.ok(check.rows[0].populated)
  stage = 'local server registration'
  for (const team of ['CSK','MI','RCB']) {
    const r = await fetch(base+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:'qa-'+randomUUID()+'@example.com',password:randomUUID()})})
    assert.ok(r.ok)
    const cookie = r.headers.get('set-cookie').split(';')[0]
    const socket = io(base,{forceNew:true,extraHeaders:{Cookie:cookie},reconnection:false})
    const p = {socket,team,cookie,events:[]}
    clients.push(p)
    socket.on('snapshot',s=>p.events.push({s,time:performance.now()}))
  }
  stage = 'create and join'
  const [a,b,c] = clients
  const created = await send(a,'create',{manager:'QA CSK',name:'QA live auction',limit:3,budget:100000,bidSeconds:10,squadLimit:1})
  code = created.data.code
  console.log('QA room',code)
  for (const p of [b,c]) await action(p,'join',{name:'QA '+p.team})
  for (const p of clients) {
    await action(p,'team',{team:p.team})
    await action(p,'ready',{ready:true})
  }
  stage = 'auction start'
  await action(a,'start')
  const end=Date.now()+12000
  const opened=()=>a.events.find(e=>e.s.code===code && e.s.phase==='bidding')?.s
  while(!opened() && Date.now()<end)await sleep(50)
  const start=opened()
  assert(start,'Auction Hall did not finish')
  const bid = version=>({type:'bid',increase:1,code,version,id:randomUUID()})
  stage = 'opening bid and broadcast'
  const t = performance.now()
  const opening = await send(a,'action',bid(start.version))
  const ack = performance.now()-t
  assert.equal(opening.data.bid.team,'CSK')
  async function verify(version) {
    const deadline = Date.now()+5000
    const find = p=>p.events.find(e=>e.s.code===code && e.s.version===version)
    while (!clients.every(find) && Date.now()<deadline) await sleep(10)
    const state = (await db.query('select state from public.auction_rooms where code=$1',[code])).rows[0].state
    assert.equal(state.version,version)
    for (const p of clients) assert.deepEqual(find(p).s,state)
    return clients.map(find)
  }
  const seen = await verify(opening.data.version)
  console.log('Opening bid ACK ms',Math.round(ack),'broadcast ms',seen.map(e=>Math.round(e.time-t)))
  stage = 'simultaneous raises'
  const results = await Promise.all([b,c].map(p=>send(p,'action',{...bid(opening.data.version),increase:1})))
  assert.equal(results.filter(x=>x.data).length,1)
  const winner = results.find(x=>x.data).data
  assert.equal(winner.bid.amount,opening.data.bid.amount+1)
  await verify(winner.version)
  stage = 'sale and purse'
  for(let i=0;i<180 && !clients.every(p=>p.events.some(e=>e.s.phase==='sold'));i++) await sleep(100)
  for(const p of clients){
    const sold = p.events.find(e=>e.s.phase==='sold').s
    assert.equal(sold.teams[winner.bid.team].purse,100000-winner.bid.amount)
  }
  console.log('PASS three sessions, matching database snapshots, one winning raise and sale')
}
try { await run() }
catch(e) { console.error('FAILED at',stage,e.code || e.cause?.code || e.name);process.exitCode=1 }
finally {
  for(const p of clients){
    if(code && p.socket.connected) await action(p,'exit').catch(()=>console.warn('Check QA room exit'))
    p.socket.disconnect()
    await fetch(base+'/api/auth/logout',{method:'POST',headers:{Cookie:p.cookie,'Content-Type':'application/json'},body:'{}'}).catch(()=>{})
  }
  if(db) await db.end().catch(()=>{})
}
