export const bidTimer = { min: 5, max: 120, default: 10 } as const

export const franchises = ['CSK','MI','RCB','GT','KKR','RR','SRH','DC','PBKS','LSG'] as const
export type Franchise = typeof franchises[number]
export type Player = {
  id: string; name: string; role: string; base: number
  nationality?: string | null; photoUrl?: string | null; franchise?: Franchise | null
}
export type Member = { name: string; teamName?: string; team?: Franchise; ready: boolean; exited?: boolean }
export type Purchase = Player & { price: number }
export type Room = {
  liveMatch?: {id:string; home:Franchise; away:Franchise; day:string}
  code: string; name: string; host: string; creator?: string; limit: number; capacity: number; budget: number;
  members: Record<string, Member>;
  teams: Partial<Record<Franchise, { captain: string; purse: number; squad: Purchase[] }>>;
  squadLimit?: number;
  bidSeconds?: number;
  skipped?: string[];
  budgetSkipped?: string[];
  highestBidder?: string;
  remainingMs?: number
  roundTwoStart?: number
  results?: { lot:number; outcome:'sold'|'unsold'; team?:Franchise; price?:number; at:number }[]
  bidHistory?: { lot: number; team: Franchise; amount: number; at: number; bidder?:string }[];
  pool: Player[]; index: number; version: number;
  phase: 'waiting' | 'ready' | 'bidding' | 'paused' | 'closed' | 'transition' | 'selecting' | 'sold' | 'unsold' | 'complete';
  deadline: number | null; bid: { team: Franchise; amount: number } | null;
}

export const squadSize = { min: 1, max: 1000, default: 11 } as const

export function squadFull(room: Room, team?: Franchise) {
  return !!team && room.squadLimit !== undefined &&
    (room.teams[team]?.squad.length ?? 0) >= room.squadLimit
}

// Franchise codes remain stable internal keys for persisted squads and bids.
export function assignLobbyTeams(room: Room) {
  if (!inLobby(room)) return
  for (const [id, member] of Object.entries(room.members)) {
    if (member.team || member.exited) continue
    const slot = franchises.find(code => !room.teams[code])
    if (!slot || Object.keys(room.teams).length >= room.limit) return
    member.team = slot
    member.teamName ||= member.name
    room.teams[slot] = { captain: id, purse: room.budget, squad: [] }
  }
}

export function inLobby(room: Room) {
  return room.phase === 'waiting' || room.phase === 'ready'
}

export function lobbyReady(room: Room) {
  return Object.keys(room.teams).length === room.limit &&
    Object.values(room.members).every(m => m.team && m.ready)
}

export function isLiveAuction(room: Room) {
  return !inLobby(room) && room.phase !== 'complete'
}

export const bidIncrements = [20, 100, 500] as const
export type BidIncrement = typeof bidIncrements[number]

export function formatIncrement(lakhs: BidIncrement) {
  return lakhs < 100 ? '₹' + lakhs + ' L' : '₹' + lakhs / 100 + ' Cr'
}

export function nextBid(room: Room, increase: BidIncrement) {
  return (room.bid?.amount ?? room.pool[room.index]?.base ?? 0) + increase
}

export function biddingDeadline(room: Room, now: number) {
  return now + (room.bidSeconds ?? bidTimer.default) * 1000
}

export function holdsHighestBid(room: Room, userId: string) {
  if (!room.bid) return false
  // Earlier persisted lots did not record the individual who placed the bid.
  return room.highestBidder ? room.highestBidder === userId : room.members[userId]?.team === room.bid.team
}

export const resultDurationMs = 2500

export const transitionMs = 600

export function decide(room: Room, outcome: 'sold'|'unsold', now: number) {
  const player = room.pool[room.index]
  if (room.phase !== 'closed' || !player || room.results?.some(r=>r.lot===room.index))
    return 'Wait for bidding to close on the current player.'
  const bid = room.bid
  const results = room.results ??= []
  if (outcome === 'sold') {
    if (!bid) return 'A highest bid is required to sell.'
    const team = room.teams[bid.team]
    if (!team || squadFull(room,bid.team) || !Number.isSafeInteger(bid.amount) ||
        bid.amount <= player.base || bid.amount > team.purse ||
        !room.highestBidder || room.members[room.highestBidder]?.team !== bid.team)
      return 'The current bid is not eligible for sale.'
    if (Object.values(room.teams).some(t=>t.squad.some(p=>p.id===player.id)))
      return 'This player already belongs to a team.'
    team.squad.push({...player, price:bid.amount})
    team.purse -= bid.amount
    results.push({lot:room.index, outcome, team:bid.team, price:bid.amount, at:now})
  } else {
    results.push({lot:room.index, outcome, at:now})
    room.bid = null
    delete room.highestBidder
  }
  room.phase = outcome
  room.deadline = now + resultDurationMs
}

export function unsoldLots(room: Room) {
  // Squad ownership also covers older rooms with incomplete results.
  const sold = new Set(Object.values(room.teams).flatMap(team => team.squad.map(p => p.id)))
  return room.pool.flatMap((player, lot) => sold.has(player.id) ? [] : [lot])
}

function allSquadsFull(room: Room) {
  return Object.values(room.members).every(m => m.exited || squadFull(room,m.team))
}

export function startUnsoldRound(room: Room, lots: number[], now: number) {
  if (room.phase !== 'selecting' || room.roundTwoStart != null) return 'Selection is closed.'
  const selected = new Set(lots)
  const eligible = unsoldLots(room).filter(lot => selected.has(lot))
  if (eligible.length !== lots.length) return 'Choose each unsold player only once.'
  if (!eligible.length || allSquadsFull(room)) {
    room.phase = 'complete'
    room.deadline = null
    return
  }
  // Append in original order to preserve lot numbers in results and bid history.
  room.roundTwoStart = room.pool.length
  room.pool.push(...eligible.map(lot => room.pool[lot]))
  room.phase = 'bidding'
  room.deadline = biddingDeadline(room, now)
}

// Advance only one boundary per locked mutation, even after a long outage.
export function advance(room: Room, now: number) {
  if ((room.phase === 'selecting' && allSquadsFull(room)) ||
      (isLiveAuction(room) && Object.values(room.members).every(member => member.exited))) {
    room.phase = 'complete'
    room.deadline = null
    delete room.remainingMs
    return true
  }
  // Also finish lots left awaiting a manual decision by earlier servers.
  if (room.phase === 'closed' || (room.phase === 'bidding' && room.deadline !== null && now >= room.deadline)) {
    room.phase = 'closed'
    const error = decide(room, room.bid ? 'sold' : 'unsold', now)
    if (error) throw new Error(error)
    return true
  }
  if (room.deadline === null || now < room.deadline) return false
  switch (room.phase) {
    case 'sold':
    case 'unsold':
      room.phase = 'transition'
      room.deadline = now + transitionMs
      break
    case 'transition': {
      const allFull = allSquadsFull(room)
      room.index = allFull ? room.pool.length : room.index + 1
      room.bid = null
      delete room.highestBidder
      delete room.skipped
      delete room.budgetSkipped
      room.phase = room.index < room.pool.length ? 'bidding'
        : !allFull && room.roundTwoStart == null && unsoldLots(room).length ? 'selecting' : 'complete'
      room.deadline = room.phase === 'bidding' ? biddingDeadline(room,now) : null
      break
    }
    default: return false
  }
  return true
}
