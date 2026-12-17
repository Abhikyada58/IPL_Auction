import type { CSSProperties } from 'react'
import type { Franchise } from './auction'

export const teamColors: Record<Franchise, string> = {
  CSK: '#facc15', MI: '#60a5fa', RCB: '#f87171', GT: '#6cc5ec', KKR: '#c084fc',
  RR: '#f472b6', SRH: '#fb923c', DC: '#818cf8', PBKS: '#fb7185', LSG: '#22d3ee'
}

export function TeamBadge({ team, name }: { team: Franchise; name?: string }) {
  return <span className="team-badge" style={{ '--team': teamColors[team] } as CSSProperties}>{name || team}</span>
}

