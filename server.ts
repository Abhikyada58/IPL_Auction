import 'dotenv/config'
import express from 'express'
import helmet from 'helmet'
import { createServer } from 'node:http'
import { randomInt } from 'node:crypto'
import { resolve } from 'node:path'
import { Server } from 'socket.io'
import { installAuth } from './auth'
import { fantasyApi } from './fantasy-api'
import pg from 'pg'
import { z } from 'zod'
import { advance, biddingDeadline, bidIncrements, bidTimer, squadFull, squadSize, franchises, holdsHighestBid, isLiveAuction, nextBid, settleIfUncontested, type Room } from './auction'

const config = z.object({
  DATABASE_URL: z.string().min(1), PORT: z.coerce.number().default(3000)
}).parse(process.env)
const db = new pg.Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 7000,
  statement_timeout: 8000, query_timeout: 10000, idle_in_transaction_session_timeout: 10000 })
db.on('error', error => console.error('Idle database connection failed', error.message))
const app = express()
const server = createServer(app)
const io = new Server(server, { maxHttpBufferSize: 8192 })
class RuleError extends Error {}
function requireRule(condition: unknown, message: string): asserts condition {
  if (!condition) throw new RuleError(message)
}

app.use(helmet({ contentSecurityPolicy: { directives: {
  imgSrc: ["'self'", "https:"],
  upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
} } }))
const session = installAuth(app, io, db)
app.use('/api/fantasy', fantasyApi(db, session, () => io.emit('fantasy:updated')))
app.use(express.static(resolve('dist')))
app.get(['/', '/admin'], (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(resolve('dist/index.html')))

const codeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/)
const nameSchema = z.string().trim().min(2).max(32)
const int = (min: number, max: number) => z.number().int().min(min).max(max)
const actions = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), code: codeSchema, name: nameSchema }),
  z.object({ type: z.literal('exit'), code: codeSchema }),
  z.object({ type: z.literal('team'), code: codeSchema, team: z.enum(franchises) }),
  z.object({ type: z.literal('ready'), code: codeSchema, ready: z.boolean() }),
  z.object({ type: z.literal('start'), code: codeSchema }),
  z.object({ type: z.literal('skip'), code: codeSchema, lot: int(0, Number.MAX_SAFE_INTEGER) }),
  z.object({ type: z.literal('bid'), code: codeSchema, id: z.uuid(), version: int(0, Number.MAX_SAFE_INTEGER),
    increase: z.literal(bidIncrements).optional() })
])
const creation = z.object({ name: nameSchema, manager: nameSchema, limit: int(2, 10),
  squadLimit: int(squadSize.min, squadSize.max).default(squadSize.default),
  budget: int(100, 100000),
  bidSeconds: int(bidTimer.min, bidTimer.max).default(bidTimer.default) })

async function transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect()
  try {
    await client.query('begin')
    const result = await work(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback')
    throw error
  } finally { client.release() }
}

async function ensureAvailable(client: pg.PoolClient, userIds: string[], exceptCode = '') {
  // Serialize competing room starts and membership changes for the same accounts.
  await client.query(`select pg_advisory_xact_lock(lock_id)
    from (select distinct hashtextextended(id, 0) as lock_id from unnest($1::text[]) as ids(id)) ordered
    order by lock_id`, [userIds])
  const { rows: [conflict] } = await client.query<{ code: string; member: string }>(
    `select r.code, u.member
     from public.auction_rooms r cross join unnest($1::text[]) as u(member)
     where r.deadline is not null and r.code <> $2 and (r.state->'members') ? u.member
       and (r.state->'members'->u.member->>'exited') is distinct from 'true'
     order by r.code,u.member limit 1`, [userIds, exceptCode])
  if (conflict) throw new RuleError(
    `${userIds.length === 1 ? 'You are' : 'A participant is'} already in live room ${conflict.code}. Exit that room or wait for its auction to finish.`)
}

async function mutate(code: string, apply: (room: Room, client: pg.PoolClient, now: number) => Promise<boolean>) {
  const result = await transaction(async client => {
    const row = await client.query('select state from public.auction_rooms where code = $1 for update', [code])
    requireRule(row.rowCount, 'Room not found.')
    const room: Room = row.rows[0].state
    const now = (await client.query<{ now: Date }>('select clock_timestamp() as now')).rows[0].now.getTime()
    const sampledAt = performance.now()
    const changed = await apply(room, client, now)
    if (changed) {
      room.version++
      await client.query('update public.auction_rooms set state = $2, deadline = $3 where code = $1',
        [code, room, room.deadline === null ? null : new Date(room.deadline)])
    }
    return { room, changed, now, sampledAt }
  })
  // The persisted deadline and the timestamp sent to clients use the same database clock.
  const serverTime = result.now + (performance.now() - result.sampledAt)
  if (result.changed) io.to(code).emit('snapshot', result.room, serverTime)
  if (result.changed && result.room.phase === 'complete') {
    for (const id of Object.keys(result.room.members)) {
      io.to('account:' + id).emit('auction:complete', result.room)
    }
  }
  return { ...result.room, serverTime }
}

io.on('connection', socket => {
  const uid: string = socket.data.user
  const accountChannel = 'account:' + uid
  void socket.join(accountChannel)
  const expiry = setTimeout(() => socket.disconnect(true), socket.data.expires - Date.now())
  socket.on('disconnect', () => clearTimeout(expiry))
  let windowStarted = Date.now()
  let requests = 0
  function handle(event: string, operation: (data: unknown) => Promise<unknown>) {
    socket.on(event, async (data, reply) => {
      if (typeof reply !== 'function') return
      if (Date.now() - windowStarted >= 10000) {
        windowStarted = Date.now()
        requests = 0
      }
      if (++requests > 35) return reply({ error: 'Too many requests. Try again shortly.' })
      try {
        requireRule(Date.now() < socket.data.expires, 'Session expired.')
        reply({ data: await operation(data) })
      } catch (error) {
        if (!(error instanceof RuleError || error instanceof z.ZodError)) console.error(error)
        reply({ error: error instanceof RuleError ? error.message :
          error instanceof z.ZodError ? 'Check the submitted values.' : 'The server could not save that action.' })
      }
    })
  }

  async function subscribe(code: string) {
    const previous: string | undefined = socket.data.room
    if (previous && previous !== code) await socket.leave(previous)
    await socket.join(code)
    socket.data.room = code
  }

  handle('syncRoom', async data => {
    const { code, version } = z.object({ code: codeSchema, version: z.number().int() }).parse(data)
    const read = async () => {
      const { rows } = await db.query(
        `select case when (state->>'version')::bigint <> $3 then state end as snapshot,
          clock_timestamp() as sampled
         from public.auction_rooms where code=$1 and (state->'members') ? $2
         and (state->'members'->$2->>'exited' is distinct from 'true' or state->>'phase'='complete')`,
        [code, uid, version])
      return rows[0]
    }
    let row = await read()
    if (!row) return { removed: true }
    if (!socket.rooms.has(code)) {
      await subscribe(code)
      row = await read()
      if (!row) {
        await socket.leave(code)
        return { removed: true }
      }
    }
    return { snapshot: row.snapshot, serverTime: row.sampled.getTime() }
  })

  handle('myTeams', async () => {
    const result = await db.query(
      "select state from public.auction_rooms where state->'members' ? $1 order by code", [uid])
    return result.rows.map(row => row.state)
  })

  handle('create', async data => {
    const input = creation.parse(data)
    const room = await transaction(async client => {
      await ensureAvailable(client, [uid])
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
        const candidate: Room = {
          code, name: input.name, host: uid, limit: input.limit, capacity: 1, squadLimit: input.squadLimit, budget: input.budget,
          bidSeconds: input.bidSeconds, members: { [uid]: { name: input.manager, ready: false } }, teams: {},
          pool: [], index: 0, version: 0, phase: 'waiting', deadline: null, bid: null
        }
        const inserted = await client.query('insert into public.auction_rooms(code,state) values ($1,$2) on conflict do nothing', [code, candidate])
        if (inserted.rowCount) return candidate
      }
      throw new RuleError('Could not allocate a room code. Try again.')
    })
    await subscribe(room.code)
    return room
  })

  handle('action', async data => {
    const action = actions.parse(data)
    const updated = await mutate(action.code, async (room, client, now) => {
      const member = room.members[uid]
      if (action.type === 'exit') {
        if (!member || member.exited || room.phase === 'complete') return false
        await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [uid])
        if (isLiveAuction(room)) member.exited = true
        else delete room.members[uid]
        const staying = Object.entries(room.members).filter(([, person]) => !person.exited)
        if (member.team) {
          const team = room.teams[member.team]
          const nextCaptain = staying.find(([, person]) => person.team === member.team)?.[0]
          if (team && nextCaptain && team.captain === uid) team.captain = nextCaptain
          if (!nextCaptain && room.phase === 'waiting') delete room.teams[member.team]
        }
        if (room.host === uid && staying.length) room.host = staying[0][0]
        if (!staying.length && room.phase === 'waiting') room.phase = 'complete'
        if (!advance(room, now)) settleIfUncontested(room, now)
        return true
      }
      if (action.type === 'join') {
        if (member) {
          requireRule(!member.exited || room.phase === 'complete', 'You exited this auction. Your results will be available when it finishes.')
          if (room.phase === 'waiting') await ensureAvailable(client, [uid], room.code)
          return false
        }
        await ensureAvailable(client, [uid], room.code)
        requireRule(room.phase === 'waiting', 'This auction has already started.')
        requireRule(Object.keys(room.members).length < room.limit * room.capacity, 'This room is full.')
        room.members[uid] = { name: action.name, ready: false }
        return true
      }
      requireRule(member && !member.exited, 'Join the room before taking an auction action.')
      if (action.type === 'skip') {
        requireRule(action.lot === room.index, 'The auction has moved to another player.')
        if (room.skipped?.includes(uid)) return false
        requireRule(room.phase === 'bidding' && room.deadline !== null && now < room.deadline, 'Bidding has closed.')
        requireRule(member.team, 'Select a franchise before skipping.')
        requireRule(!squadFull(room, member.team), 'Your squad is full.')
        requireRule(!holdsHighestBid(room, uid), 'Your highest bid is committed.')
        room.skipped ??= []
        room.skipped.push(uid)
        settleIfUncontested(room, now)
        return true
      }
      if (action.type === 'bid') {
        const duplicate = await client.query(
          'select 1 from public.auction_bid_requests where room_code=$1 and user_id=$2 and request_id=$3',
          [room.code, uid, action.id])
        if (duplicate.rowCount) return false
        requireRule(room.phase === 'bidding' && room.deadline !== null && now < room.deadline, 'Bidding has closed.')
        requireRule(!room.skipped?.includes(uid), 'You skipped this player.')
        requireRule(room.version === action.version, 'The bid changed. Check the current price.')
        const team = member.team && room.teams[member.team]
        requireRule(member.team && team, 'Select a franchise before bidding.')
        requireRule(!squadFull(room, member.team), 'Your squad is full.')
        requireRule(room.bid?.team !== member.team, 'Your franchise already leads.')
        requireRule(room.bid || action.increase === undefined, 'The opening bid starts at the base price.')
        const amount = nextBid(room, action.increase)
        requireRule(amount <= team.purse, 'Your purse cannot cover this bid.')
        await client.query('insert into public.auction_bid_requests values ($1,$2,$3)', [room.code, uid, action.id])
        room.bid = { team: member.team, amount }
        room.highestBidder = uid
        room.deadline = Math.max(room.deadline, now + 5000)
        settleIfUncontested(room, now)
        return true
      }
      requireRule(room.phase === 'waiting', 'The lobby is locked.')
      if (action.type === 'team') {
        if (member.team === action.team) return false
        const teammates = Object.entries(room.members).filter(([id, m]) => id !== uid && m.team === member.team)
        const target = room.teams[action.team]
        if (target) requireRule(Object.values(room.members).filter(m => m.team === action.team).length < room.capacity, 'This franchise is full.')
        else requireRule(Object.keys(room.teams).length - Number(Boolean(member.team && !teammates.length)) < room.limit, 'All franchise slots are taken.')
        if (member.team) {
          const previous = room.teams[member.team]!
          if (!teammates.length) delete room.teams[member.team]
          else if (previous.captain === uid) previous.captain = teammates[0][0]
        }
        room.teams[action.team] ??= { captain: uid, purse: room.budget, squad: [] }
        member.team = action.team
        member.ready = false
        return true
      }
      if (action.type === 'ready') {
        requireRule(member.team, 'Select a franchise first.')
        member.ready = action.ready
        return true
      }
      requireRule(room.host === uid, 'Only the host can start.')
      requireRule(Object.keys(room.teams).length === room.limit &&
        Object.values(room.members).every(m => m.team && m.ready), 'Fill every franchise slot and ready all managers.')
      await ensureAvailable(client, Object.keys(room.members), room.code)
      const pool = await client.query('select id,name,role,base,nationality,photo_url as "photoUrl" from public.auction_players where active order by pool_order')
      requireRule(pool.rowCount, 'Import an auction player pool first.')
      room.pool = pool.rows
      room.phase = 'bidding'
      room.deadline = biddingDeadline(room, now)
      return true
    })
    if (action.type === 'exit') {
      io.to(accountChannel).emit('room:exited', action.code)
      io.in(accountChannel).socketsLeave(action.code)
      if (socket.data.room === action.code) delete socket.data.room
      return { code: action.code }
    }
    if (action.type === 'join') {
      await subscribe(action.code)
      // Refresh after subscribing so a concurrent transition cannot be missed.
      try {
        return await mutate(action.code, async room => {
          const member = room.members[uid]
          requireRule(member && (!member.exited || room.phase === 'complete'), 'You exited this room.')
          return false
        })
      } catch (error) {
        await socket.leave(action.code)
        if (socket.data.room === action.code) delete socket.data.room
        throw error
      }
    }
    return updated
  })
})

// Recover previously abandoned auctions without waiting for their next deadline.
const abandoned = await db.query(`select code from public.auction_rooms
  where state->>'phase' in ('bidding','sold','unsold')
  and not exists (select 1 from jsonb_each(state->'members') m
    where m.value->>'exited' is distinct from 'true')`)
for (const {code} of abandoned.rows) {
  await mutate(code, async (room, _client, now) => advance(room, now))
}

let ticking = false
const worker = setInterval(async () => {
  if (ticking) return
  ticking = true
  try {
    const { rows } = await db.query('select code from public.auction_rooms where deadline <= now() order by deadline limit 100')
    await Promise.allSettled(rows.map(async ({ code }) => {
      try { await mutate(code, async (room, _client, now) => advance(room, now)) }
      catch (error) { console.error('Auction transition failed', code, error) }
    }))
  } catch (error) { console.error('Auction worker failed', error) }
  finally { ticking = false }
}, 250)
worker.unref()
await db.query('select 1 from public.auction_rooms limit 1')
server.listen(config.PORT, () => console.log('CRICVERSE listening on port', config.PORT))

