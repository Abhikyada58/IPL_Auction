import { z } from 'zod'
import { scorecard, requestFeed } from './fantasy-feed.js'
import { isDerived } from './scoring.js'
import type { ScoringRule } from './fantasy'

export class ImportError extends Error {}

const upload = z.object({
  title: z.string().trim().min(1).max(100),
  playedOn: z.iso.date(),
  performances: z.array(z.object({
    playerId: z.string().trim().min(1).optional(),
    name: z.string().trim().min(1).optional(),
    stats: z.record(z.string(), z.number().int().min(0).max(100000))
  }).strict()).min(1).max(80)
}).strict()
const normalize = (name:string) => name.trim().replace(/\s+/g,' ').toLowerCase()
type Player = { id:string; name:string }

export function parseUpload(input:unknown, players:Player[], rules:ScoringRule[]) {
  const result = upload.safeParse(input)
  if (!result.success) {
    const field = result.error.issues[0].path.join('.') || 'file'
    throw new ImportError('Invalid '+field+'. Check the template and use non-negative whole numbers for stats.')
  }
  const allowed = new Set(['runs','balls_faced','dismissed','balls_bowled','runs_conceded',
    ...rules.filter(r=>!isDerived(r.key)).map(r=>r.key)])
  const seen = new Set<string>()
  const performances = result.data.performances.map(({name,playerId,stats},i)=>{
    const found = players.filter(p=>playerId ? p.id===playerId : name && normalize(name)===normalize(p.name))
    if (found.length!==1 || (name && normalize(name)!==normalize(found[0].name))) {
      throw new ImportError('Row '+(i+1)+': check the player name or use a unique playerId for '+(name || playerId || 'this player')+'.')
    }
    const player = found[0]
    if (seen.has(player.id)) throw new ImportError('Duplicate player: '+player.name)
    seen.add(player.id)
    if (!Object.keys(stats).length) throw new ImportError('Missing stats for '+player.name)
    for (const key of Object.keys(stats)) {
      if (!allowed.has(key)) throw new ImportError('Unsupported stat for '+player.name+': '+key)
    }
    if (stats.dismissed>1 || (stats.dismissed!=null && stats.runs==null) ||
        (stats.fours??0)*4+(stats.sixes??0)*6 > (stats.runs??0))
      throw new ImportError('Check runs, boundaries and dismissal for '+player.name)
    return {playerId:player.id, stats}
  })
  return {...result.data, performances}
}

const config = z.object({CRICKETDATA_API_KEY:z.string().trim().min(1), CRICKETDATA_SERIES_ID:z.uuid()})
export function feedReady() { return config.safeParse(process.env).success }

export async function fetchMatch(id:string, players:Player[]) {
  const settings = config.safeParse(process.env)
  if (!settings.success) throw new ImportError('CricketData is not configured yet.')
  const {CRICKETDATA_API_KEY:key, CRICKETDATA_SERIES_ID:series} = settings.data
  let data, mapping
  try {
    mapping = z.record(z.string(),z.string().min(1)).parse(JSON.parse(process.env.CRICKETDATA_PLAYER_MAP || '{}'))
    data = await requestFeed('match_scorecard',id,key)
  } catch {
    throw new ImportError('Could not fetch match. Check the match ID, API settings, player mapping and quota.')
  }
  const start = Date.parse(String(data?.dateTimeGMT).replace(/Z?$/,'Z'))
  if (!Number.isFinite(start)) throw new ImportError('Missing match start time.')
  try {
    return {...scorecard(data,series,id,players,mapping), playedOn:new Date(start+330*60000).toISOString().slice(0,10)}
  } catch (error) {
    throw new ImportError(error instanceof Error && !(error instanceof z.ZodError) ? error.message : 'Incomplete T20 scorecard.')
  }
}
