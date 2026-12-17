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
  highestBidder?: string;
  bidHistory?: { lot: number; team: Franchise; amount: number; at: number }[];
  pool: Player[]; index: number; version: number;
  phase: 'waiting' | 'bidding' | 'sold' | 'unsold' | 'complete';
  deadline: number | null; bid: { team: Franchise; amount: number } | null;
}

export const squadSize = { min: 1, max: 1000, default: 11 } as const

export function squadFull(room: Room, team?: Franchise) {
  return !!team && room.squadLimit !== undefined &&
    (room.teams[team]?.squad.length ?? 0) >= room.squadLimit
}

// Franchise codes remain stable internal keys for persisted squads and bids.
export function assignLobbyTeams(room: Room) {
  if (room.phase !== 'waiting') return
  for (const [id, member] of Object.entries(room.members)) {
    if (member.team || member.exited) continue
    const slot = franchises.find(code => !room.teams[code])
    if (!slot || Object.keys(room.teams).length >= room.limit) return
    member.team = slot
    member.teamName ||= member.name
    room.teams[slot] = { captain: id, purse: room.budget, squad: [] }
  }
}

export function isLiveAuction(room: Room) {
  return room.phase === 'bidding' || room.phase === 'sold' || room.phase === 'unsold'
}

export const bidIncrements = [1, 5, 10] as const
export type BidIncrement = typeof bidIncrements[number]

export function nextBid(room: Room, increase?: BidIncrement) {
  const bid = room.bid?.amount
  if (bid === undefined) return room.pool[room.index]?.base ?? 0
  const increment = bid < 100 ? 5 : bid < 200 ? 10 : bid < 500 ? 20 : 25
  return bid + (increase ?? increment)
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

function settle(room: Room, now: number) {
  // Recheck stored bids on every settlement path, including timer expiry and exits.
  if (room.bid && squadFull(room, room.bid.team)) {
    room.bid = null
    delete room.highestBidder
  }
  if (room.bid) {
    const team = room.teams[room.bid.team]!
    team.squad.push({ ...room.pool[room.index], price: room.bid.amount })
    team.purse -= room.bid.amount
    room.phase = 'sold'
  } else room.phase = 'unsold'
  room.deadline = now + resultDurationMs
}

export function settleIfUncontested(room: Room, now: number) {
  if (room.phase !== 'bidding') return
  const remaining = Object.entries(room.members).filter(([id, member]) =>
    member.team && !member.exited && !squadFull(room, member.team) && !room.skipped?.includes(id))
  if (room.bid) {
    const openingRaise = nextBid(room, bidIncrements[0])
    const canChallenge = remaining.some(([, member]) =>
      member.team !== room.bid?.team && (room.teams[member.team!]?.purse ?? 0) >= openingRaise)
    if (!canChallenge) settle(room, now)
  } else if (!remaining.length) settle(room, now)
}

export function advance(room: Room, now: number) {
  if (isLiveAuction(room) && Object.values(room.members).every(member => member.exited)) {
    // Honor a committed bid once, even if the last manager leaves mid-lot.
    if (room.phase === 'bidding' && room.bid) settle(room, now)
    room.phase = 'complete'
    room.deadline = null
    room.index = room.pool.length
    room.bid = null
    delete room.highestBidder
    delete room.skipped
    return true
  }
  if (room.deadline === null || now < room.deadline) return false
  if (room.phase === 'bidding') settle(room, now)
  else {
    const allFull = Object.values(room.members).every(m => m.exited || squadFull(room, m.team))
    room.index = allFull ? room.pool.length : room.index + 1
    room.bid = null
    delete room.highestBidder
    delete room.skipped
    room.phase = room.index === room.pool.length ? 'complete' : 'bidding'
    room.deadline = room.phase === 'complete' ? null : biddingDeadline(room, now)
  }
  return true
}
