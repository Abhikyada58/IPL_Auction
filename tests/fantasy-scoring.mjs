import 'dotenv/config'
import pg from 'pg'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {scorecard,publishFeed} from '../fantasy-feed.ts'
import {scoredStat,scoringRules,effectiveRules} from '../scoring.ts'

const series=randomUUID(),id=randomUUID()
const players=['A','B','C'].map(name=>({name,id:randomUUID()}))
const [batsman,bowler,catcher]=players
const feed={id,series_id:series,name:'Demo',matchType:'t20',scorecard:[{
  batting:[{batsman,r:50,b:25,'4s':4,'6s':2,dismissal:'bowled',bowler}],
  bowling:[{bowler,o:3.2,r:15,w:3,m:1,wd:2,nb:1}],
  catching:[{catcher,catch:3,runout:1,stumped:0}]
}]}
const match=scorecard(feed,series,id,players)
match.performances.sort((a,b)=>players.findIndex(p=>p.id===a.playerId)-players.findIndex(p=>p.id===b.playerId))
assert.equal(match.performances[1].stats.balls_bowled,20)
assert.throws(()=>scorecard(feed,series,id,players.slice(1)),/Map player/)
assert.throws(()=>scorecard(feed,series,id,[...players,{id:'other',name:'A'}]),/Map player/)
assert.throws(()=>scorecard(feed,series,randomUUID(),players),/Unexpected/)
const db=new pg.Client({connectionString:process.env.DATABASE_URL})
await db.connect()
try{
 await db.query('begin')
 const {rows:[{rules}]}=await db.query('select '+effectiveRules+' rules from public.fantasy_scoring s where id')
 assert.equal(rules.length,26)
 const legacy=[...rules.filter(r=>r.key!=='century'),{key:'bat_75',points:12},{key:'bowled_lbw',points:8}]
 const preset=async list=>(await db.query('select '+effectiveRules+' rules from (select $1::jsonb rules) s',[JSON.stringify(list)])).rows[0].rules
 const upgraded=await preset(legacy)
 assert.equal(upgraded.length,rules.length)
 assert.deepEqual(Object.fromEntries(upgraded.map(r=>[r.key,r.points])),Object.fromEntries(rules.map(r=>[r.key,r.points])))
 assert.deepEqual(await preset(upgraded),upgraded)
 const cases=[
  [{runs:0,balls_faced:9,dismissed:1},-15],[{runs:0,balls_faced:10,dismissed:0},-10],
  [{runs:4,balls_faced:10},-6],[{runs:5,balls_faced:10},0],
  [{runs:10,balls_faced:10},5],[{runs:11,balls_faced:10},11],[{runs:19,balls_faced:10},19],[{runs:20,balls_faced:10},30],
  [{runs:2,balls_faced:1},12],[{runs:2,balls_faced:0},2],[{runs:21,balls_faced:10},31],
  [{runs:25},25],[{runs:49},49],[{runs:50},60],[{runs:75},85],[{runs:99},109],[{runs:100},116],[{runs:101},117],
  [{wides:3},-3],[{no_balls:2},-4],[{fifty:1,strike_200:1},0],
  [{wickets:3},95],[{wickets:4},125],[{wickets:5},155],[{wickets:6},180],
  [{bowled_lbw:1,wickets:1},25],[{catches:2},16],[{catches:3},44],[{catches:4},52],
  [{balls_bowled:11,runs_conceded:0},0],[{balls_bowled:12,runs_conceded:0},6],
  ...[5,6,7,10,11,12].map((e,i)=>[{balls_bowled:12,runs_conceded:e*2},[4,2,0,-2,-4,-6][i]]),
  [{bat_100:10,three_catches:9,sr_under_50:1},0],
  ...match.performances.map((p,i)=>[p.stats,[78,109,54][i]])
 ]
 const result=await db.query('select n,sum('+scoredStat+')::float points from jsonb_array_elements($1) with ordinality p(stats,n) '+scoringRules+' group by n order by n',[JSON.stringify(cases.map(c=>c[0]))])
 assert.deepEqual(result.rows.map(r=>r.points),cases.map(c=>c[1]))
 console.log('PASS',cases.length,'score cases with',rules.length,'rules')
 for(const t of ['fantasy_matches','fantasy_performances'])
   await db.query('create temp table '+t+' (like public.'+t+' including all) on commit drop')
 await db.query('alter table pg_temp.fantasy_matches add column if not exists feed_revision integer')
 const temp={query:(sql,args)=>db.query(sql.replaceAll('public.fantasy_','pg_temp.fantasy_'),args)}
 const save=()=>publishFeed(temp,match,'2027-04-01')
 assert.equal(await save(),'published')
 assert.equal(await save(),'unchanged')
 match.performances[0].stats.runs=51
 assert.equal(await save(),'published')
 assert.equal((await db.query('select * from pg_temp.fantasy_performances')).rowCount,3)
 await db.query('update pg_temp.fantasy_matches set revision=revision+1')
 await assert.rejects(save,/Manual changes/)
 console.log('PASS temporary inserts, retry, correction, manual override')
}finally{await db.query('rollback');await db.end()}
