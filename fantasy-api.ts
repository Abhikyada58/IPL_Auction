import { feedReady, fetchMatch, ImportError, parseUpload } from './score-import.js'
import { effectiveRules, scoredStat, scoringRules } from './scoring.js'
import { randomUUID } from 'node:crypto'
import { Router, json } from 'express'
import type pg from 'pg'
import { z } from 'zod'
import { franchises, type Room } from './auction.js'
import type { Match, PlayerScore, ScoringRule, Standing } from './fantasy'

type Principal = { id: string; is_admin: boolean }
type Lookup = (header?: string) => Promise<Principal | undefined>

const statKey = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/)
const rulesSchema = z.array(z.object({
  key: statKey, label: z.string().trim().min(1).max(50),
  points: z.number().min(-100000).max(100000).refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-7)
})).max(40).refine(rules => new Set(rules.map(rule => rule.key)).size === rules.length)
const playerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.string().trim().min(1).max(40),
  base: z.number().int().min(0).max(100000),
  nationality: z.string().trim().max(70).nullish(),
  photoUrl: z.union([z.literal(''), z.url({ protocol: /^https$/ }).max(1024)]).nullish()
})
const playerId = z.string().min(1).max(80)
const matchSchema = z.object({
  imported: z.boolean().optional(), providerId: z.uuid().optional(),
  id: z.uuid().optional(), revision: z.number().int().positive().optional(),
  title: z.string().trim().min(1).max(100), playedOn: z.iso.date(), published: z.boolean(),
  performances: z.array(z.object({
    playerId, stats: z.record(statKey, z.number().int().min(0).max(100000))
      .refine(stats => Object.keys(stats).length <= 100)
      .refine(stats => !stats.duck || (stats.duck === 1 && stats.runs === 0))
  })).max(80).refine(rows => new Set(rows.map(row => row.playerId)).size === rows.length)
})

function ranks(room: Room, points: Map<string, number>) {
  const standings = Object.entries(room.teams).map(([team, squad]) => {
    const players = squad.squad.map(player => ({
      id: player.id, name: player.name, points: points.get(player.id) ?? 0
    }))
    const cents = players.reduce((sum, player) => sum + Math.round(player.points * 100), 0)
    return { team: team as Standing['team'], teamName: room.members[squad.captain]?.teamName, players, total: cents / 100 }
  }).sort((a, b) => b.total - a.total || a.team.localeCompare(b.team))
  let rank = 1
  return standings.map((standing, i): Standing => {
    if (i > 0 && standing.total !== standings[i - 1].total) rank = i + 1
    return { ...standing, rank }
  })
}

export function fantasyApi(db: pg.Pool, lookup: Lookup, changed: () => void) {
  const api = Router()
  api.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
  api.use(json({ limit: '512kb' }))

  api.get('/live-auctions', async (_req,res) => {
    const {rows} = await db.query(`select id,home,away,match_day::text as day,
      to_char(kickoff,'HH24:MI') as kickoff,is_open as open
      from public.live_auctions where match_day >= (now() at time zone 'Asia/Kolkata')::date
      order by match_day,kickoff,id`)
    res.json(rows)
  })

  async function rules() {
    const { rows } = await db.query<{ rules: ScoringRule[] }>('select rules from (select '+effectiveRules+' as rules from public.fantasy_scoring s where id) preset')
    return rows[0].rules
  }

  api.get('/rules', async (_req, res) => { res.json(await rules()) })

  api.get('/showcase', async (_req, res) => {
    const { rows: players } = await db.query(`
      select a.id,a.name,a.role,a.nationality,a.base,a.photo_url as "photoUrl",a.source_data->>'franchise' as "franchise",coalesce(scores.points,0) as points
      from public.auction_players a left join (
        select p.player_id, sum(${scoredStat})::float as points
        from public.fantasy_performances p join public.fantasy_matches m on m.id=p.match_id and m.published
        ${scoringRules} group by p.player_id
      ) scores on scores.player_id=a.id
      where a.active order by a.name,a.id`)
    const { rows: [counts] } = await db.query(`
      select (select count(*)::int from public.live_auctions where is_open and match_day >= (now() at time zone 'Asia/Kolkata')::date) as "openMatches",
        count(*) filter(where state->>'phase'='complete' and jsonb_array_length(state->'pool')>0)::int as completed,
        count(*) filter(where state->>'phase' not in ('waiting','ready','complete'))::int as live
      from public.auction_rooms`)
    res.set('Cache-Control','public, max-age=30').json({ players, ...counts })
  })

  api.get('/players/:id/stats', async (req, res) => {
    const user = await lookup(req.headers.cookie)
    if (!user) { res.sendStatus(401); return }
    const { rows } = await db.query<{ key: string; total: string }>(
      `select stat.key, sum(stat.value::numeric) as total
       from public.fantasy_performances p join public.fantasy_matches m on m.id=p.match_id and m.published
       cross join lateral jsonb_each_text(p.stats) stat
       where p.player_id=$1 group by stat.key`, [playerId.parse(req.params.id)])
    res.json(Object.fromEntries(rows.map(row => [row.key, Number(row.total)])))
  })

  api.get('/leaderboard/:code', async (req, res) => {
    const user = await lookup(req.headers.cookie)
    if (!user) { res.sendStatus(401); return }
    const code = z.string().regex(/^[A-Z0-9]{6}$/).parse(req.params.code)
    const { rows: [room] } = await db.query<{ state: Room }>(
      "select state from public.auction_rooms where code=$1 and state->'members' ? $2", [code, user.id])
    if (!room) { res.sendStatus(404); return }
    const ids = Object.values(room.state.teams).flatMap(team => team.squad.map(player => player.id))
    const { rows } = await db.query<{ player_id: string; total: string; previous: string }>(
      `with latest as (select id from public.fantasy_matches where published order by played_on desc,id desc limit 1)
       select p.player_id, coalesce(sum(${scoredStat}),0) as total,
         coalesce(sum(${scoredStat})
           filter (where p.match_id <> (select id from latest)),0) as previous
       from public.fantasy_performances p join public.fantasy_matches m on m.id=p.match_id and m.published
       ${scoringRules}
       where p.player_id=any($1::text[])
       group by p.player_id`, [ids])
    const published = new Map(rows.map(row => [row.player_id, Number(row.total)]))
    const current = ranks(room.state, published)
    const captains = Object.values(room.state.teams).map(team=>team.captain)
    const kits = await db.query<{id:string;avatar_team:Standing['team']}>(
      'select id, avatar_team from public.cricverse_accounts where id=any($1::uuid[]) and avatar_team is not null',
      [captains.filter(id=>z.uuid().safeParse(id).success)])
    const jerseys = new Map(kits.rows.map(account=>[account.id,account.avatar_team]))
    const previous = ranks(room.state, new Map(rows.map(row => [row.player_id, Number(row.previous)])))
    res.json(current.map(row => ({
      ...row, jersey: jerseys.get(room.state.teams[row.team]!.captain),
      hasPublishedScores: row.players.some(player => published.has(player.id)),
      movement: (previous.find(before => before.team === row.team)?.rank ?? row.rank) - row.rank
    })))
  })

  api.use('/admin', async (req, res, next) => {
    const user = await lookup(req.headers.cookie)
    if (!user?.is_admin) { res.sendStatus(user ? 403 : 401); return }
    if (req.method !== 'GET' && !req.is('application/json')) { res.sendStatus(415); return }
    next()
  })

  api.post('/admin/live-auctions', async (req,res) => {
    const match = z.object({
      home:z.enum(franchises), away:z.enum(franchises), day:z.iso.date(),
      kickoff:z.iso.time({precision:-1})
    }).refine(m=>m.home!==m.away).parse(req.body)
    const result = await db.query(`insert into public.live_auctions(home,away,match_day,kickoff)
      select $1,$2,$3::date,$4::time where $3::date >= (now() at time zone 'Asia/Kolkata')::date
      on conflict do nothing returning id`,[match.home,match.away,match.day,match.kickoff])
    if (!result.rowCount) {
      res.status(409).json({error:'Choose a current or future fixture that is not already listed.'})
      return
    }
    changed()
    res.status(201).json(result.rows[0])
  })

  api.put('/admin/live-auctions/:id', async (req,res) => {
    const id = z.uuid().parse(req.params.id)
    const {open} = z.object({open:z.boolean()}).parse(req.body)
    const result = await db.query(`update public.live_auctions set is_open=$2
      where id=$1 and match_day >= (now() at time zone 'Asia/Kolkata')::date`,[id,open])
    if (!result.rowCount) { res.status(404).json({error:'Match no longer available.'}); return }
    changed()
    res.json({open})
  })

  api.get('/admin', async (_req, res) => {
    const [players, matches, scoring, metrics] = await Promise.all([
      db.query('select id,name,role,base,active,nationality,photo_url as "photoUrl",source_data->>\'franchise\' as "franchise" from public.auction_players order by active desc,pool_order'),
      db.query<Match>(`select id,title,played_on::text as "playedOn",published,revision,
        coalesce((select jsonb_agg(jsonb_build_object('playerId',p.player_id,'stats',p.stats) order by p.player_id)
                  from public.fantasy_performances p where p.match_id=m.id),'[]'::jsonb) as performances
        from public.fantasy_matches m order by played_on desc,title`),
      rules(),
      db.query(`select
        (select count(*)::int from public.cricverse_accounts) as accounts,
        count(*)::int as rooms,
        count(*) filter (where state->>'phase' not in ('waiting','ready','complete'))::int as live,
        count(*) filter (where state->>'phase' = 'complete')::int as completed
        from public.auction_rooms`)
    ])
    res.json({ feedReady: feedReady(), players: players.rows, matches: matches.rows, rules: scoring, metrics: metrics.rows[0] })
  })

  api.get('/admin/player-scores', async (req, res) => {
    const matchId = z.uuid().optional().parse(req.query.match)
    const { rows } = await db.query<Omit<PlayerScore, 'points'> & { points: string }>(
      `with performances as (
         select p.player_id, p.stats from public.fantasy_performances p
         join public.fantasy_matches m on m.id=p.match_id
         where m.published and ($1::uuid is null or m.id=$1)
       ), scored as (
         select p.player_id, coalesce(sum(${scoredStat}),0) as points
         from performances p ${scoringRules}
         group by p.player_id
       ), appearances as (
         select player_id, count(*)::int as matches from performances group by player_id
       ), stat_totals as (
         select p.player_id, stat.key, sum(stat.value::numeric) as total
         from performances p cross join lateral jsonb_each_text(p.stats) stat
         group by p.player_id,stat.key
       ), breakdowns as (
         select player_id, jsonb_object_agg(key,total) as stats from stat_totals group by player_id
       )
       select a.id,a.name,a.role,a.active,coalesce(s.points,0) as points,
         coalesce(c.matches,0) as matches,coalesce(b.stats,'{}'::jsonb) as stats
       from public.auction_players a
       left join scored s on s.player_id=a.id
       left join appearances c on c.player_id=a.id
       left join breakdowns b on b.player_id=a.id
       order by points desc,a.name,a.id`, [matchId ?? null])
    res.json(rows.map(row => ({ ...row, points: Number(row.points) })))
  })

  api.put('/admin/players/:id', async (req, res) => {
    const player = playerSchema.extend({ active: z.boolean() }).parse(req.body)
    const updated = await db.query(
      'update public.auction_players set name=$2,role=$3,base=$4,active=$5,nationality=$6,photo_url=$7 where id=$1',
      [playerId.parse(req.params.id), player.name, player.role, player.base, player.active, player.nationality || null, player.photoUrl || null])
    if (!updated.rowCount) { res.sendStatus(404); return }
    res.json({})
  })

  api.delete('/admin/players/:id', async (req, res) => {
    const updated = await db.query('update public.auction_players set active=false where id=$1', [playerId.parse(req.params.id)])
    if (!updated.rowCount) { res.sendStatus(404); return }
    res.json({})
  })

  api.put('/admin/rules', async (req, res) => {
    const scoring = rulesSchema.parse(req.body)
    await db.query('update public.fantasy_scoring set rules=$1 where id', [JSON.stringify(scoring)])
    changed()
    res.json({})
  })

  api.post('/admin/import-preview', async (req,res) => {
    const {rows:players} = await db.query<{id:string;name:string}>('select id,name from public.auction_players where active')
    const providerId = z.uuid().optional().parse(req.body?.providerId)
    const source = providerId ? await fetchMatch(providerId,players) : parseUpload(req.body?.file,players,await rules())
    const {title,playedOn,performances} = matchSchema.parse({...source,published:true})
    const existing = await db.query(
      `select id,revision from public.fantasy_matches
       where id=$1 or (played_on=$2 and lower(trim(title))=lower($3))`, [providerId,playedOn,title])
    if (existing.rows.length>1) throw new ImportError('Multiple matching games. Review Match performance first.')
    const {rows} = await db.query(
      `select p."playerId",coalesce(sum(${scoredStat}),0)::float as points
       from jsonb_to_recordset($1) as p("playerId" text,stats jsonb) ${scoringRules}
       group by p."playerId"`, [JSON.stringify(performances)])
    res.json({match:{title,playedOn,performances,providerId,...existing.rows[0]},
      points:Object.fromEntries(rows.map(row=>[row.playerId,row.points]))})
  })

  api.put('/admin/matches', async (req, res) => {
    const match = matchSchema.parse(req.body)
    const id = match.id ?? (match.imported ? match.providerId : undefined) ?? randomUUID()
    const client = await db.connect()
    try {
      await client.query('begin')
      if (match.imported) {
        if (!match.performances.length) throw new ImportError('No players to publish.')
        // Serialize imports so simultaneous first uploads cannot score the same fixture twice.
        await client.query("select pg_advisory_xact_lock(hashtextextended('fantasy-import',0))")
        const duplicate = await client.query(
          `select 1 from public.fantasy_matches where
           (played_on=$1 and lower(trim(title))=lower($2) or id=$3) and id is distinct from $4::uuid`,
          [match.playedOn, match.title, match.providerId, match.id])
        if (duplicate.rowCount) throw new ImportError('This match already exists. Preview the file again.')
        if (match.id) {
          const missing = await client.query(
            'select 1 from public.fantasy_performances where match_id=$1 and player_id <> all($2::text[]) limit 1',
            [match.id,match.performances.map(p=>p.playerId)])
          if (missing.rowCount) throw new ImportError('This update omits existing players. Upload the complete match or edit Match performance.')
        }
      }
      const result = match.id
        ? await client.query(`update public.fantasy_matches set title=$2,played_on=$3,published=$4,revision=revision+1
            where id=$1 and revision=$5`, [id, match.title, match.playedOn, match.published, match.revision])
        : await client.query('insert into public.fantasy_matches (id,title,played_on,published) values ($1,$2,$3,$4)',
          [id, match.title, match.playedOn, match.published])
      if (!result.rowCount) {
        await client.query('rollback')
        res.status(409).json({ error: 'This match changed. Reload the panel before editing it again.' })
        return
      }
      await client.query('delete from public.fantasy_performances where match_id=$1', [id])
      await client.query(`insert into public.fantasy_performances (match_id,player_id,stats)
        select $1,p."playerId",p.stats from jsonb_to_recordset($2) as p("playerId" text,stats jsonb)`,
      [id, JSON.stringify(match.performances)])
      await client.query('commit')
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally { client.release() }
    changed()
    res.json({ id })
  })

  api.use((error: unknown, _req: import('express').Request, res: import('express').Response, _next: import('express').NextFunction) => {
    if (error instanceof ImportError) { res.status(400).json({error:error.message}); return }
    if (error instanceof z.ZodError) { res.status(400).json({ error: 'Check the submitted values and remove duplicate entries.' }); return }
    if (typeof error === 'object' && error && 'code' in error && error.code === '23503') {
      res.status(400).json({ error: 'A player in this match could not be found.' }); return
    }
    console.error('Fantasy API error', error)
    res.status(500).json({ error: 'The server could not complete this request.' })
  })
  return api
}
