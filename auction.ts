export const bidTimer = { min: 5, max: 120, default: 10 } as const

export const franchises = ['CSK','MI','RCB','GT','KKR','RR','SRH','DC','PBKS','LSG'] as const
export type Franchise = typeof franchises[number]
export type Player = { id: string; name: string; role: string; base: number; nationality?: string | null; photoUrl?: string | null }
export type Member = { name: string; team?: Franchise; ready: boolean; exited?: boolean }
export type Purchase = Player & { price: number }
export type Room = {
  code: string; name: string; host: string; limit: number; capacity: number; budget: number;
  members: Record<string, Member>;
  teams: Partial<Record<Franchise, { captain: string; purse: number; squad: Purchase[] }>>;
  bidSeconds?: number;
  pool: Player[]; index: number; version: number;
  phase: 'waiting' | 'bidding' | 'sold' | 'unsold' | 'complete';
  deadline: number | null; bid: { team: Franchise; amount: number } | null;
}

export function isLiveAuction(room: Room) {
  return room.phase === 'bidding' || room.phase === 'sold' || room.phase === 'unsold'
}

export function nextBid(room: Room) {
  const bid = room.bid?.amount
  if (bid === undefined) return room.pool[room.index]?.base ?? 0
  const increment = bid < 100 ? 5 : bid < 200 ? 10 : bid < 500 ? 20 : 25
  return bid + increment
}

export function biddingDeadline(room: Room, now: number) {
  return now + (room.bidSeconds ?? bidTimer.default) * 1000
}

export function advance(room: Room, now: number) {
  if (room.deadline === null || now < room.deadline) return false
  if (room.phase === 'bidding') {
    if (room.bid) {
      const team = room.teams[room.bid.team]!
      team.squad.push({ ...room.pool[room.index], price: room.bid.amount })
      team.purse -= room.bid.amount
      room.phase = 'sold'
    } else room.phase = 'unsold'
    room.deadline = now + 2500
  } else {
    room.index++
    room.bid = null
    room.phase = room.index === room.pool.length ? 'complete' : 'bidding'
    room.deadline = room.phase === 'complete' ? null : biddingDeadline(room, now)
  }
  return true
}
