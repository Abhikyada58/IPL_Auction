import type { Franchise, Player } from './auction'

export type ScoringRule = { key: string; label: string; points: number }
export type AdminPlayer = Player & { active: boolean }
export type Performance = { playerId: string; stats: Record<string, number> }
export type Match = {
  id: string
  title: string
  playedOn: string
  published: boolean
  revision: number
  performances: Performance[]
}
export type Standing = {
  jersey?: Franchise
  teamName?: string
  team: Franchise
  rank: number
  movement?: number
  hasPublishedScores?: boolean
  total: number
  players: { id: string; name: string; points: number }[]
}

export type PlayerScore = {
  id: string
  name: string
  role: string
  active: boolean
  points: number
  matches: number
  stats: Record<string, number>
}
