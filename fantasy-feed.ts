import {z} from 'zod'
import type {PoolClient} from 'pg'
import type {Performance} from './fantasy'

const number=z.number().int().min(0).max(100000)
const person=z.object({id:z.string().min(1),name:z.string().trim().min(1)})
const innings=z.object({
  batting:z.array(z.object({
    batsman:person,r:number,b:number,'4s':number,'6s':number,
    dismissal:z.string().nullish(),'dismissal-text':z.string().nullish()
  })).min(1),
  bowling:z.array(z.object({bowler:person,o:z.number().min(0).max(20),r:number,m:number,w:number,wd:number,nb:number})).min(1),
  catching:z.array(z.object({catcher:person,catch:number,stumped:number,runout:number}))
})
const card=z.object({
  id:z.uuid(),series_id:z.uuid(),name:z.string().trim().min(1).max(100),
  matchType:z.literal('t20'),scorecard:z.array(innings).min(1).max(2)
})
const normalize=(name:string)=>name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g,'')

export function scorecard(data:unknown,series:string,id:string,players:{id:string;name:string}[],mapping:Record<string,string>={}){
  const match=card.parse(data)
  if(match.series_id!==series || match.id!==id)throw Error('Unexpected match or competition')
  const rows=new Map<string,Performance>()
  const identities=new Map<string,string>()
  function stats(p:z.infer<typeof person>){
    const selected=mapping[p.id]
    const found=players.filter(a=>selected ? a.id===selected : normalize(a.name)===normalize(p.name))
    if(found.length!==1)throw Error('Map player '+p.name+' ('+p.id+') to an active auction player ID')
    const playerId=found[0].id
    if(identities.has(playerId) && identities.get(playerId)!==p.id)throw Error('Conflicting identity for '+p.name)
    identities.set(playerId,p.id)
    if(!rows.has(playerId))rows.set(playerId,{playerId,stats:{}})
    return rows.get(playerId)!.stats
  }
  for(const inning of match.scorecard){
    for(const b of inning.bowling){
      const line=stats(b.bowler)
      const fraction=Math.round((b.o%1)*10)
      if(fraction>5 || Math.abs(b.o*10-Math.round(b.o*10))>1e-6 || line.wickets!=null)throw Error('Invalid bowling line')
      Object.assign(line,{balls_bowled:Math.floor(b.o)*6+fraction,runs_conceded:b.r,maidens:b.m,wickets:b.w,wides:b.wd,no_balls:b.nb})
    }
    for(const b of inning.batting){
      const line=stats(b.batsman)
      if(line.runs!=null || b['4s']*4+b['6s']*6>b.r)throw Error('Invalid batting line')
      const how=(b.dismissal||b['dismissal-text']||'').trim().toLowerCase()
      if(!how && !b.r)throw Error('Missing dismissal status for '+b.batsman.name)
      const out=Number(!!how && !/^(not out|notout|retired hurt|retired not out|batting|absent hurt|did not bat)/.test(how))
      Object.assign(line,{runs:b.r,balls_faced:b.b,fours:b['4s'],sixes:b['6s'],dismissed:out})
      if(!b.r && out)line.duck=1
    }
    for(const f of inning.catching){
      const line=stats(f.catcher)
      if(line.catches!=null)throw Error('Repeated fielding line')
      Object.assign(line,{catches:f.catch,stumpings:f.stumped,run_outs:f.runout})
    }
  }
  return {id,title:match.name,performances:[...rows.values()]}
}

// The caller holds a transaction and a single-worker advisory lock.
// A manual admin save increments revision alone, so future feed updates stop.
export async function publishFeed(db:PoolClient,match:ReturnType<typeof scorecard>,day:string){
  const {id,title,performances}=match
  const old=(await db.query('select revision,feed_revision,published from public.fantasy_matches where id=$1 for update',[id])).rows[0]
  if(old && (!old.published || old.feed_revision!==old.revision))throw Error('Manual changes detected. Automatic updates stopped for '+id)
  const previous=await db.query('select player_id,stats from public.fantasy_performances where match_id=$1',[id])
  for(const p of previous.rows){
    const next=performances.find(row=>row.playerId===p.player_id)
    if(!next || Object.keys(p.stats).some(key=>!(key in next.stats) && key!=='duck'))throw Error('Incomplete scorecard; keeping previous scores')
  }
  if(old && previous.rowCount===performances.length && previous.rows.every(p=>{
    const next=performances.find(row=>row.playerId===p.player_id)!.stats
    return Object.keys(next).length===Object.keys(p.stats).length && Object.entries(next).every(([k,v])=>p.stats[k]===v)
  }))return 'unchanged'
  if(old)await db.query('update public.fantasy_matches set revision=revision+1,feed_revision=revision+1 where id=$1',[id])
  else {
    const duplicate=await db.query('select 1 from public.fantasy_matches where played_on=$1 and (feed_revision is null or title=$2)',[day,title])
    if(duplicate.rowCount)throw Error('Check existing match for '+day+' before importing')
    await db.query('insert into public.fantasy_matches(id,title,played_on,published,feed_revision) values ($1,$2,$3,true,1)',[id,title,day])
  }
  await db.query(`insert into public.fantasy_performances(match_id,player_id,stats)
    select $1,p."playerId",p.stats from jsonb_to_recordset($2) p("playerId" text,stats jsonb)
    on conflict(match_id,player_id) do update set stats=excluded.stats`,[id,JSON.stringify(performances)])
  return 'published'
}

export async function requestFeed(endpoint:string,id:string,key:string){
  const url=new URL('https://api.cricapi.com/v1/'+endpoint)
  url.search=new URLSearchParams({apikey:key,id,offset:'0'}).toString()
  const res=await fetch(url,{signal:AbortSignal.timeout(12000),redirect:'error'})
  if(!res.ok)throw Error('Feed HTTP '+res.status)
  const payload=await res.json()
  if(payload.status!=='success')throw Error('Feed unavailable. Check API access and quota.')
  return payload.data
}
