// Run with node --import tsx tests/score-import.mjs. Writes only to session-local tables.
import 'dotenv/config'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import express from 'express'
import pg from 'pg'
import { fantasyApi } from '../fantasy-api.ts'
import { fetchMatch } from '../score-import.ts'

const db = new pg.Client({connectionString:process.env.DATABASE_URL})
await db.connect()
let server
try {
  for (const table of ['fantasy_matches','fantasy_performances']) {
    await db.query('create temp table '+table+' (like public.'+table+' including all)')
  }
  const temp = {
    connect:async()=>temp, release:()=>{},
    query:(sql,params)=>db.query(sql.replaceAll('public.fantasy_matches','pg_temp.fantasy_matches')
      .replaceAll('public.fantasy_performances','pg_temp.fantasy_performances'),params)
  }
  const {rows:[a,b]} = await db.query('select id,name from public.auction_players where active order by pool_order limit 2')
  let admin = false, changes = 0
  const app = express()
  app.use(fantasyApi(temp,async()=>({id:'tester',is_admin:admin}),()=>changes++))
  server = app.listen(0,'127.0.0.1')
  await new Promise(resolve=>server.once('listening',resolve))
  const url = 'http://127.0.0.1:'+server.address().port+'/admin/'
  async function call(path,method,body,status=200) {
    const res = await fetch(url+path,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)})
    const result = await res.text()
    assert.equal(res.status,status,result.slice(0,300))
    return res.ok ? JSON.parse(result) : result
  }
  const file = {title:'Demo',playedOn:'2027-04-01',performances:[
    {name:a.name,stats:{runs:50}}, {playerId:b.id,stats:{wickets:3}}
  ]}
  const preview = (input=file,status)=>call('import-preview','POST',{file:input},status)
  const publish = (match,status)=>call('matches','PUT',{...match,imported:true,published:true},status)
  await preview(file,403)
  admin = true
  delete process.env.CRICKETDATA_API_KEY
  await call('import-preview','POST',{providerId:randomUUID()},400)
  for (const row of [file.performances[0],{name:'unknown',stats:{runs:5}},{playerId:b.id,stats:{runz:4}}]) {
    await preview({...file,performances:[file.performances[0],row]},400)
  }
  const first = await preview()
  assert.equal(first.points[a.id],60)
  assert.equal(first.points[b.id],95)
  assert.equal(changes,0)
  const {id} = await publish(first.match)
  await publish(first.match,400)
  const incomplete = await preview({...file,performances:file.performances.slice(1)})
  await publish(incomplete.match,400)
  file.performances[0].stats.runs = 55
  const update = await preview()
  assert.equal(update.match.id,id)
  await publish(update.match)
  await publish(update.match,409)
  const scores = await call('player-scores','GET')
  assert.equal(scores.find(p=>p.id===a.id).points,65)
  assert.equal(scores.find(p=>p.id===b.id).points,95)
  assert.equal(changes,2)
  console.log('PASS admin restrictions, file validation, preview, publishing, retry, replacement and totals')

  const series = randomUUID(), game = randomUUID()
  process.env.CRICKETDATA_API_KEY = 'fixture'
  process.env.CRICKETDATA_SERIES_ID = series
  process.env.CRICKETDATA_PLAYER_MAP = '{}'
  const original = globalThis.fetch
  try {
    globalThis.fetch = async url=>{
      assert.equal(url.searchParams.get('id'),game)
      return Response.json({status:'success',data:{id:game,series_id:series,dateTimeGMT:'2027-04-02T19:00:00',
        name:'Demo API',matchType:'t20',scorecard:[{
          batting:[{batsman:a,r:50,b:25,'4s':4,'6s':2}],
          bowling:[{bowler:b,o:3.2,r:15,w:3,m:1,wd:2,nb:1}],catching:[]
        }]}})
    }
    const result = await fetchMatch(game,[a,b])
    assert.equal(result.playedOn,'2027-04-03')
    assert.equal(result.performances.length,2)
    console.log('PASS simulated CricketData fetch and match conversion')
  } finally { globalThis.fetch=original }
} finally {server?.close();await db.end()}
