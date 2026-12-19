import 'dotenv/config'
import pg from 'pg'
import {z} from 'zod'
import {setTimeout as sleep} from 'node:timers/promises'
import {publishFeed,scorecard} from './fantasy-feed.js'

const config=z.object({
  DATABASE_URL:z.string().min(1),CRICKETDATA_API_KEY:z.string().min(1),
  CRICKETDATA_SERIES_ID:z.uuid(), CRICKETDATA_PLAYER_MAP:z.string().default('{}')
}).safeParse(process.env)
if(!config.success){
  console.error('Missing or invalid configuration:',config.error.issues.map(i=>i.path[0]).join(', '))
  process.exit(1)
}
const {DATABASE_URL,CRICKETDATA_API_KEY,CRICKETDATA_SERIES_ID:series,CRICKETDATA_PLAYER_MAP}=config.data
const mapping=z.record(z.string(),z.string().min(1)).parse(JSON.parse(CRICKETDATA_PLAYER_MAP))
const write=process.argv.includes('--publish')
const watch=process.argv.includes('--watch')
const pool=new pg.Pool({connectionString:DATABASE_URL,max:1,connectionTimeoutMillis:8000})
const schedule=z.object({matchList:z.array(z.object({id:z.uuid(),dateTimeGMT:z.string()})).min(1)})
async function request(endpoint:string,id:string){
  const url=new URL('https://api.cricapi.com/v1/'+endpoint)
  url.search=new URLSearchParams({apikey:CRICKETDATA_API_KEY,id,offset:'0'}).toString()
  const res=await fetch(url,{signal:AbortSignal.timeout(12000),redirect:'error'})
  if(!res.ok)throw Error('Feed HTTP '+res.status)
  const payload=await res.json()
  if(payload.status!=='success')throw Error('Feed unavailable. Check API access and quota.')
  return payload.data
}
let fixtures:z.infer<typeof schedule>['matchList']=[]
let refreshAt=0
async function sync(){
  if(Date.now()>=refreshAt){
    fixtures=schedule.parse(await request('series_info',series)).matchList
    refreshAt=Date.now()+30*60000
    console.log('Loaded',fixtures.length,'fixtures')
  }
  for(const game of fixtures){
    const kickoff=Date.parse(game.dateTimeGMT.replace(/Z?$/,'Z'))
    if(!Number.isFinite(kickoff))throw Error('Invalid fixture start time')
    const age=Date.now()-kickoff
    if(age<0 || age>6*3600000)continue
    const day=new Date(kickoff+330*60000).toISOString().slice(0,10)
    const db=await pool.connect()
    try{
      await db.query('begin')
      const lock=await db.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) as acquired',[game.id])
      if(!lock.rows[0].acquired){await db.query('rollback');continue}
      const data=await request('match_scorecard',game.id)
      const players=await db.query('select id,name from public.auction_players where active')
      const match=scorecard(data,series,game.id,players.rows,mapping)
      const status=write?await publishFeed(db,match,day):'preview'
      await db.query('commit')
      console.log(status,match.title,match.performances.length,'players')
    }catch(error){
      await db.query('rollback')
      console.error(game.id,error instanceof z.ZodError ? 'Incomplete scorecard: '+error.issues[0].path.join('.') : (error as Error).message)
      if(!watch)process.exitCode=1
    }finally{db.release()}
  }
}
do{
  try{await sync()}catch(error){
    console.error(error instanceof z.ZodError?'Unexpected series schedule':(error as Error).message)
    if(!watch)process.exitCode=1
  }
  if(watch)await sleep(60000)
}while(watch)
await pool.end()
