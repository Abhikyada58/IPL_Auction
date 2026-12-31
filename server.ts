import 'dotenv/config'
import express from 'express'
import helmet from 'helmet'
import { createServer } from 'node:http'
import { randomInt } from 'node:crypto'
import { resolve } from 'node:path'
import { Server } from 'socket.io'
import { installAuth } from './auth.js'
import { fantasyApi } from './fantasy-api.js'
import pg from 'pg'
import { z } from 'zod'
import { startUnsoldRound, assignLobbyTeams, decide, advance, biddingDeadline, bidIncrements, bidTimer, squadFull, squadSize, franchises, holdsHighestBid, inLobby, lobbyReady, isLiveAuction, nextBid, type Room } from './auction.js'

const config = z.object({
  DATABASE_URL: z.string().min(1), PORT: z.coerce.number().default(3000)
}).parse(process.env)
// All transactions are pinned to one client. Avoid holding scarce Supavisor session slots.
const databaseUrl = new URL(config.DATABASE_URL)
if (databaseUrl.hostname.endsWith('.pooler.supabase.com') && databaseUrl.port === '5432') {
  databaseUrl.port = '6543'
}
const db = new pg.Pool({ connectionString: databaseUrl.href, max: process.env.VERCEL ? 2 : 5, connectionTimeoutMillis: 5000,
  statement_timeout: 8000, query_timeout: 10000, idle_in_transaction_session_timeout: 10000 })
db.on('error', error => console.error('Idle database connection failed', error.message))
const app = express()
const server = createServer(app)
export default server
const onVercel = process.env.VERCEL === '1'
if (onVercel) app.set('trust proxy', 1)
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
app.get(['/', '/admin', '/login', '/signup', '/teams', '/teams/*path'], (_req, res) => res.set('Cache-Control', 'no-cache').sendFile(resolve('dist/index.html')))

const codeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/)
const nameSchema = z.string().trim().min(2).max(32)
const int = (min: number, max: number) => z.number().int().min(min).max(max)
const actions = z.discriminatedUnion('type', [
  z.object({ type: z.literal('join'), liveMatchId: z.uuid().optional(), code: codeSchema, name: nameSchema, teamName: nameSchema.optional() }),
  z.object({ type: z.literal('exit'), code: codeSchema }),
  z.object({ type: z.literal('team'), code: codeSchema, team: z.enum(franchises) }),
  z.object({ type: z.literal('ready'), code: codeSchema, ready: z.boolean() }),
  z.object({ type: z.literal('start'), code: codeSchema }),
  z.object({ type: z.literal('startUnsold'), code: codeSchema, version: int(0, Number.MAX_SAFE_INTEGER),
    lots: z.array(int(0, Number.MAX_SAFE_INTEGER)) }),
  ...(['pause','resume'] as const).map(type => z.object({
    type:z.literal(type), code:codeSchema, lot:int(0,Number.MAX_SAFE_INTEGER), version:int(0,Number.MAX_SAFE_INTEGER)
  })),
  z.object({ type: z.literal('skip'), code: codeSchema, lot: int(0, Number.MAX_SAFE_INTEGER) }),
  z.object({ type: z.literal('bid'), code: codeSchema, id: z.uuid(), version: int(0, Number.MAX_SAFE_INTEGER),
    increase: z.literal(bidIncrements) })
])
const creation = z.object({ teamName: nameSchema.optional(), name: nameSchema, manager: nameSchema, limit: int(2, 10),
  liveMatchId: z.uuid().optional(),
  squadLimit: int(squadSize.min, squadSize.max).default(squadSize.default),
  budgetCrore: z.number().min(1).max(1000).multipleOf(0.01).optional(),
  budget: int(100, 100000).optional(), // Older clients send integer lakhs.
  bidSeconds: int(bidTimer.min, bidTimer.max).default(bidTimer.default) })
  .refine(data => (data.budgetCrore === undefined) !== (data.budget === undefined))
  .transform(({budgetCrore, budget, ...room}) => ({
    ...room,
    // Keep persisted purses and bids in whole lakhs.
    budget: budgetCrore === undefined ? budget! : Math.round(budgetCrore * 100)
  }))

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
     where r.state->>'phase' not in ('waiting','ready','complete') and r.code <> $2 and (r.state->'members') ? u.member
       and (r.state->'members'->u.member->>'exited') is distinct from 'true'
     order by r.code,u.member limit 1`, [userIds, exceptCode])
  if (conflict) throw new RuleError(
    `${userIds.length === 1 ? 'You are' : 'A participant is'} already in live room ${conflict.code}. Exit that room or wait for its auction to finish.`)
}

// Serialize locally. PostgreSQL row locks and request IDs also cover other processes.
type BidKey = { uid: string; id: string }
type Mutation = (room: Room, client: pg.PoolClient, now: number) => Promise<boolean>
const tails = new Map<string, Promise<void>>()
const delivered = new Map<string, number>()

function publish(room:Room, serverTime:number) {
  if ((delivered.get(room.code) ?? -1) >= room.version) return
  if (io.sockets.adapter.rooms.has(room.code)) delivered.set(room.code,room.version)
  io.to(room.code).emit('snapshot',room,serverTime)
  if (room.phase === 'complete') {
    for (const id of Object.keys(room.members)) io.to('account:' + id).emit('auction:complete',room)
  }
}
io.sockets.adapter.on('delete-room',code=>delivered.delete(code))

// Another function instance may own the winning socket. Fetch only changed
// versions in one batched read per tick, never a separate timer per client.
async function relayChanges() {
  const codes = Array.from(io.sockets.adapter.rooms.keys()).filter(code=>/^[A-Z0-9]{6}$/.test(code))
  if (!codes.length) return
  const {rows} = await db.query<{state:Room; sampled:Date}>(`
    select r.state,clock_timestamp() as sampled from public.auction_rooms r
    join unnest($1::text[], $2::bigint[]) as seen(code,version) on r.code=seen.code
    where (r.state->>'version')::bigint > seen.version`,
    [codes,codes.map(code=>delivered.get(code) ?? -1)])
  for (const row of rows) publish(row.state,row.sampled.getTime())
}

function temporaryDatabaseError(error: unknown) {
  return error instanceof Error && (/EMAXCONNSESSION|too many clients|connection terminated unexpectedly/i.test(error.message) ||
    ['53300','40001','40P01','ECONNRESET','EPIPE'].includes(String((error as NodeJS.ErrnoException).code)))
}
function mutate(code: string, apply: Mutation, bid?: BidKey) {
  const next = (tails.get(code) ?? Promise.resolve()).then(async () => {
    // Keep the original place in the room queue and reuse the same reservation on retry.
    const started = performance.now()
    for (let attempt=0; ; attempt++) {
      try { return await commitRoom(code, apply, bid) }
      catch (error) {
        if (!bid || !temporaryDatabaseError(error) || attempt >= 2 || performance.now()-started > 2500) throw error
        await new Promise(resolve=>setTimeout(resolve,150 * (attempt+1)))
      }
    }
  })
  const tail = next.then(cleanup, cleanup)
  tails.set(code, tail)
  function cleanup() {
    if (tails.get(code) === tail) tails.delete(code)
  }
  return next
}

async function commitRoom(code: string, apply: Mutation, bid?: BidKey) {
  const result = await transaction(async client => {
    // One round trip locks the room and reserves the id. Validation errors roll both back.
    const row = bid ? await client.query<{ state: Room; reserved: boolean; sampled: Date }>(
      `with locked as materialized (
         select code,state from public.auction_rooms where code=$1 for update
       ), reservation as (
         insert into public.auction_bid_requests(room_code,user_id,request_id)
         select code,$2::uuid,$3::uuid from locked where true on conflict do nothing returning request_id
       ) select state, clock_timestamp() as sampled, exists(select 1 from reservation) as reserved from locked`,
      [code, bid.uid, bid.id]) : await client.query<{ state: Room; reserved?: boolean; sampled: Date }>(
      'select state, clock_timestamp() as sampled from (select state from public.auction_rooms where code = $1 for update) locked', [code])
    requireRule(row.rowCount, 'Room not found.')
    const room = row.rows[0].state
    requireRule(row.rows[0].reserved !== false, 'This bid was already submitted.')
    const now = row.rows[0].sampled.getTime()
    const changed = await apply(room, client, now)
    if (changed) {
      settleUncontestedLot(room, now)
      if (inLobby(room)) room.phase = lobbyReady(room) ? 'ready' : 'waiting'
      room.version++
      await client.query('update public.auction_rooms set state = $2, deadline = $3 where code = $1',
        [code, room, room.deadline === null ? null : new Date(room.deadline)])
    }
    return { room, changed, serverTime: now }
  })
  if (result.changed) publish(result.room, result.serverTime)
  return { ...result.room, serverTime: result.serverTime }
}

// Settle early under the same room lock used for timer expiry.
function settleUncontestedLot(room: Room, now: number) {
  if (room.phase !== 'bidding') return
  const minimum = nextBid(room, bidIncrements[0])
  let challenger = false
  // Visit every manager, even after finding a team that can still bid.
  for (const [id, member] of Object.entries(room.members)) {
    const team = member.team
    if (!team || team === room.bid?.team || member.exited ||
        squadFull(room, team) || room.skipped?.includes(id)) continue
    if ((room.teams[team]?.purse ?? 0) >= minimum) {
      challenger = true
    } else {
      room.skipped ??= []
      room.skipped.push(id)
      room.budgetSkipped ??= []
      room.budgetSkipped.push(id)
    }
  }
  if (challenger) return
  room.phase = 'closed'
  const error = decide(room, room.bid ? 'sold' : 'unsold', now)
  if (error) throw new RuleError(error)
}

io.on('connection', socket => {
  const uid: string = socket.data.user
  const accountChannel = 'account:' + uid
  void socket.join(accountChannel)
  const expiry = setTimeout(() => socket.disconnect(true), socket.data.expires - Date.now())
  socket.on('disconnect', () => clearTimeout(expiry))
  let windowStarted = Date.now()
  let requests = 0
  // Keep subscriptions in wire order even when a previous database read is slow.
  let queue = Promise.resolve()
  function handle(event: string, operation: (data: unknown) => Promise<unknown>) {
    socket.on(event, async (data, reply) => {
      if (typeof reply !== 'function') return
      if (Date.now() - windowStarted >= 10000) {
        windowStarted = Date.now()
        requests = 0
      }
      if (++requests > 35) return reply({ error: 'Too many requests. Try again shortly.' })
      const execute = async () => {
        if (!socket.connected) return
        try {
          requireRule(Date.now() < socket.data.expires, 'Session expired.')
          reply({ data: await operation(data) })
        } catch (error) {
          if (!(error instanceof RuleError || error instanceof z.ZodError)) console.error(error)
          reply({ error: error instanceof RuleError ? error.message :
            error instanceof z.ZodError ? 'Check the submitted values.' :
            temporaryDatabaseError(error) ? 'Database busy. Check the current price and try again.' : 'The server could not save that action.' })
        }
      }
      // A sync read cannot delay admission of a bid for an already subscribed room.
      if (event === 'deleteRoom' || (event === 'action' && data?.type === 'bid')) void execute()
      else queue = queue.then(execute, execute)
    })
  }

  handle('detachRoom', async data => {
    const code = codeSchema.parse(data)
    await socket.leave(code)
    if (socket.data.room === code) delete socket.data.room
    return true
  })

  async function subscribe(code: string) {
    const previous: string | undefined = socket.data.room
    if (previous && previous !== code) await socket.leave(previous)
    await socket.join(code)
    socket.data.room = code
  }

  handle('syncRoom', async data => {
    const { code, version, restore } = z.object({ code: codeSchema, version: z.number().int(), restore: z.boolean().optional() }).parse(data)
    if (!restore && socket.data.room && socket.data.room !== code) return { obsolete: true }
    const read = async () => {
      const { rows } = await db.query(
        `select case when (state->>'version')::bigint <> $3 then state end as snapshot,
          clock_timestamp() as sampled
         from public.auction_rooms where code=$1 and ((state->'members') ? $2::text or state->>'phase' not in ('waiting','ready','complete'))
         and (state->'members'->($2::text)->>'exited' is distinct from 'true' or state->>'phase'='complete')`,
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
    if (row.snapshot?.phase === 'closed') {
      const snapshot = await mutate(code, async (room, _client, now) =>
        room.phase === 'closed' && advance(room, now))
      return {snapshot, serverTime:snapshot.serverTime}
    }
    return { snapshot: row.snapshot, serverTime: row.sampled.getTime() }
  })

  handle('deleteRoom', async data => {
    const code = codeSchema.parse(data)
    // Lock only an owned room. Keep the player pool and bid history inside Postgres.
    // A single implicit transaction commits before the pool resolves this query.
    const started = performance.now()
    let members: string[]
    try {
      const result = await db.query<{phase: Room['phase']; members: string[] | null}>(
        `with owned as materialized (
           select code, state->>'phase' as phase
           from public.auction_rooms
           where code = $1 and coalesce(state->>'creator', state->>'host') = $2::text
             and (state->'members') ? $2::text
           for update nowait
         ), removed as (
           delete from public.auction_rooms r using owned
           where r.code = owned.code and owned.phase in ('waiting','ready','complete')
           returning r.state->'members' as participants
         )
         select owned.phase,
           (select array(select jsonb_object_keys(participants)) from removed) as members
         from owned`, [code, uid])
      const row = result.rows[0]
      requireRule(row, 'Only the room owner can delete this room.')
      requireRule(row.phase === 'waiting' || row.phase === 'ready' || row.phase === 'complete', 'Live auctions cannot be deleted.')
      requireRule(row.members, 'Room was not deleted. Please retry.')
      members = row.members
    } catch (error) {
      if (error instanceof RuleError) throw error
      const failure = error as {code?:string; message?:string}
      console.warn('Room deletion failed', {code, elapsedMs: Math.round(performance.now()-started),
        reason: failure.code ?? failure.message})
      if (failure.code === '55P03') throw new RuleError('This room is being updated. Please retry in a moment.')
      if (failure.code === '57014' || failure.message === 'Query read timeout')
        throw new RuleError('Database response timed out. Check My Teams before retrying.')
      throw error
    }
    io.to([code, ...members.map(id => 'account:' + id)]).emit('room:deleted', code)
    io.in(code).socketsLeave(code)
    return {code}
  })

  handle('myTeams', async () => {
    const result = await db.query(
      "select state from public.auction_rooms where state->'members' ? $1 order by code", [uid])
    return result.rows.map(row => row.state)
  })

  handle('create', async data => {
    const input = creation.parse(data)
    const room = await transaction(async client => {
      let liveMatch: Room['liveMatch']
      if (input.liveMatchId) {
        const result = await client.query(`select id,home,away,match_day::text as day from public.live_auctions
          where id=$1 and is_open and match_day >= (now() at time zone 'Asia/Kolkata')::date
          for share`,[input.liveMatchId])
        liveMatch = result.rows[0]
        requireRule(liveMatch,'This match auction is closed. New rooms cannot be created.')
      }
      await ensureAvailable(client, [uid])
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
        const candidate: Room = {
          ...(liveMatch ? {liveMatch} : {}),
          code, name: input.name, host: uid, creator: uid, limit: input.limit, capacity: 1, squadLimit: input.squadLimit, budget: input.budget,
          bidSeconds: input.bidSeconds, members: { [uid]: { name: input.manager, teamName: input.teamName, ready: false } }, teams: {},
          pool: [], index: 0, version: 0, phase: 'waiting', deadline: null, bid: null
        }
        assignLobbyTeams(candidate)
        const inserted = await client.query('insert into public.auction_rooms(code,state) values ($1,$2) on conflict do nothing', [code, candidate])
        if (inserted.rowCount) return candidate
      }
      throw new RuleError('Could not allocate a room code. Try again.')
    })
    await subscribe(room.code)
    return room
  })

  handle('action', async data => {
    if (data && typeof data === 'object' && 'type' in data && data.type === 'bid' &&
        'increase' in data && typeof data.increase === 'number' && data.increase <= 0) {
      throw new RuleError('Bid too low. Choose a positive increase.')
    }
    const action = actions.parse(data)
    if (action.type !== 'join' && action.type !== 'exit') {
      requireRule(socket.rooms.has(action.code), 'Reconnect to this room before continuing.')
    }
    const updated = await mutate(action.code, async (room, client, now) => {
      requireRule(socket.connected && Date.now() < socket.data.expires, 'Reconnect before continuing.')
      if (action.type !== 'join' && action.type !== 'exit')
        requireRule(socket.rooms.has(action.code), 'Reconnect to this room before continuing.')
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
          if (!nextCaptain && inLobby(room)) delete room.teams[member.team]
        }
        room.creator ??= room.host
        if (room.host === uid && staying.length) room.host = staying[0][0]
        if (!staying.length && inLobby(room)) room.phase = 'complete'
        advance(room, now)
        return true
      }
      if (action.type === 'join') {
        requireRule(!action.liveMatchId || room.liveMatch?.id === action.liveMatchId, 'This room code belongs to a different match.')
        if (member) {
          requireRule(!member.exited || room.phase === 'complete', 'You exited this auction. Your results will be available when it finishes.')
          if (inLobby(room)) await ensureAvailable(client, [uid], room.code)
          return false
        }
        if (isLiveAuction(room)) return false // Late arrivals watch without acquiring a franchise.
        await ensureAvailable(client, [uid], room.code)
        requireRule(inLobby(room), 'This auction has already started.')
        requireRule(Object.keys(room.members).length < room.limit * room.capacity, 'This room is full.')
        room.members[uid] = { name: action.name, teamName: action.teamName, ready: false }
        assignLobbyTeams(room)
        return true
      }
      requireRule(member && !member.exited, 'Join the room before taking an auction action.')
      if (action.type === 'startUnsold') {
        requireRule(room.host === uid, 'Only the auctioneer can choose unsold players.')
        requireRule(action.version === room.version, 'Auction changed. Review your selection.')
        const error = startUnsoldRound(room, action.lots, now)
        if (error) throw new RuleError(error)
        return true
      }
      if (action.type === 'pause' || action.type === 'resume') {
        requireRule(room.host === uid, 'Only the auctioneer can do this.')
        requireRule(action.version === room.version && action.lot === room.index, 'Auction changed. Check the current lot.')
        if (action.type === 'pause') {
          requireRule(room.phase === 'bidding' && room.deadline !== null && room.deadline > now, 'Bidding is not open.')
          room.remainingMs = room.deadline - now
          room.deadline = null
          room.phase = 'paused'
        } else {
          requireRule(room.phase === 'paused' && room.remainingMs && room.remainingMs > 0, 'Auction is not paused.')
          room.deadline = now + room.remainingMs
          delete room.remainingMs
          room.phase = 'bidding'
        }
        return true
      }
      if (action.type === 'skip') {
        requireRule(action.lot === room.index, 'The auction has moved to another player.')
        if (room.skipped?.includes(uid)) return false
        requireRule(room.phase === 'bidding' && room.deadline !== null && now < room.deadline, 'Bidding has closed.')
        requireRule(member.team, 'Select a franchise before skipping.')
        requireRule(!squadFull(room, member.team), 'Your squad is full.')
        requireRule(!holdsHighestBid(room, uid), 'Your highest bid is committed.')
        room.skipped ??= []
        room.skipped.push(uid)
        return true
      }
      if (action.type === 'bid') {
        requireRule(room.phase !== 'complete', 'Auction already finished.')
        requireRule(room.phase !== 'sold', 'This player has already been sold.')
        requireRule(room.phase === 'bidding' && room.deadline !== null && now < room.deadline, 'Bidding has closed.')
        requireRule(!room.skipped?.includes(uid), 'You skipped this player.')
        requireRule(room.version === action.version, 'Bid rejected. The lot or price has changed. Check the latest bid.')
        const team = member.team && room.teams[member.team]
        requireRule(member.team && team, 'Select a franchise before bidding.')
        requireRule(!squadFull(room, member.team), 'Your squad is full.')
        requireRule(room.bid?.team !== member.team, 'Your franchise already leads.')
        const amount = nextBid(room, action.increase)
        requireRule(room.pool[room.index] && Number.isSafeInteger(amount) && amount > (room.bid?.amount ?? room.pool[room.index].base), 'Bid too low. Choose a higher price.')
        requireRule(amount <= team.purse, 'Your purse cannot cover this bid.')
        room.bid = { team: member.team, amount }
        room.bidHistory ??= []
        room.bidHistory.push({ lot: room.index, team: member.team, bidder: uid, amount, at: now })
        room.highestBidder = uid
        room.deadline = biddingDeadline(room, now)
        return true
      }
      requireRule(inLobby(room), 'The lobby is locked.')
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
        assignLobbyTeams(room)
        requireRule(member.team, 'No team slots available.')
        member.ready = action.ready
        return true
      }
      requireRule(room.host === uid, 'Only the host can start.')
      requireRule(lobbyReady(room), 'Fill every team slot and ready all managers.')
      await ensureAvailable(client, Object.keys(room.members), room.code)
      const pool = await client.query('select id,name,role,base,nationality,photo_url as "photoUrl",source_data->>\'franchise\' as "franchise" from public.auction_players where active order by pool_order')
      const match = room.liveMatch
      const eligible = match
        ? pool.rows.filter(player => player.franchise === match.home || player.franchise === match.away)
        : pool.rows
      requireRule(eligible.length, match ? 'No active players for this match.' : 'Import an auction player pool first.')
      requireRule(new Set(eligible.map(p=>p.id)).size === eligible.length, 'Player pool contains duplicates.')
      // Shuffle once at start so every manager and reconnect sees the saved order.
      for (let i = eligible.length - 1; i > 0; i--) {
        const j = randomInt(i + 1)
        const player = eligible[i]
        eligible[i] = eligible[j]
        eligible[j] = player
      }
      room.pool = eligible
      room.phase = 'bidding'
      room.deadline = biddingDeadline(room, (await client.query('select clock_timestamp() as now')).rows[0].now.getTime())
      return true
    }, action.type === 'bid' ? { uid, id: action.id } : undefined)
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
          requireRule(member ? (!member.exited || room.phase === 'complete') : isLiveAuction(room), 'You exited this room.')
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

async function recoverAuctions() {
  // Legacy closed lots and abandoned auctions may have no deadline to wake the worker.
  const pending = await db.query(`select code from public.auction_rooms
    where state->>'phase' = 'closed' or (state->>'phase' not in ('waiting','ready','complete')
    and not exists (select 1 from jsonb_each(state->'members') m
      where m.value->>'exited' is distinct from 'true'))`)
  for (const {code} of pending.rows) {
    await mutate(code, async (room, _client, now) => advance(room, now))
  }
}

let ticking = false
const worker = setInterval(async () => {
  if (ticking || (onVercel && !io.engine.clientsCount)) return
  ticking = true
  try {
    const [{rows}] = await Promise.all([
      db.query('select code from public.auction_rooms where deadline <= statement_timestamp() order by deadline limit 100'),
      onVercel ? relayChanges().catch(error=>console.error('Auction relay failed',error)) : undefined
    ])
    await Promise.allSettled(rows.map(async ({ code }) => {
      try { await mutate(code, async (room, _client, now) => advance(room, now)) }
      catch (error) { console.error('Auction transition failed', code, error) }
    }))
  } catch (error) { console.error('Auction worker failed', error) }
  finally { ticking = false }
}, 250)
worker.unref()
if (!onVercel) {
  await recoverAuctions()
  await db.query('select 1 from public.auction_rooms limit 1')
  server.listen(config.PORT, process.env.AUCTION_BIND_HOST, () => console.log('IPL Auction listening on port', config.PORT))
}

