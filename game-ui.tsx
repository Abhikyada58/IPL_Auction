import { useEffect, useState } from 'react'
import type { Player } from './auction'
import { fantasyRequest } from './fantasy-ui'
import type { ScoringRule } from './fantasy'

export function PlayerCard({ player, rules, revision }: { player: Player; rules: ScoringRule[]; revision: number }) {
  const [stats, setStats] = useState<Record<string, number>>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    fantasyRequest<Record<string, number>>('/players/' + encodeURIComponent(player.id) + '/stats')
      .then(value => { if (active) setStats(value) })
      .catch(() => { if (active) setStats(undefined) })
    return () => { active = false }
  }, [player.id, revision])
  const labels = new Map(rules.map(rule => [rule.key, rule.label]))

  return <div className="player-card" data-role={player.role}>
    <div className="player-portrait">
      {player.photoUrl && !failed
        ? <img src={player.photoUrl} alt="" onError={() => setFailed(true)} referrerPolicy="no-referrer"/>
        : <span aria-hidden="true">{player.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</span>}
    </div>
    <div className="player-profile">
      <h2>{player.name}</h2>
      <p className="player-meta">
        <span className="player-role">{/^wicket[ -]?keeper$/i.test(player.role) ? 'Keeper' : player.role}</span>
        {player.nationality}
      </p>
      {player.franchise && <p>IPL 2027 squad - {player.franchise}</p>}
      <p className="player-base">Base price <strong>₹{player.base.toLocaleString('en-IN')} L</strong></p>
      {stats && (Object.keys(stats).length ? <dl className="player-stats">
        {Object.entries(stats).map(([key, value]) => <div key={key}>
          <dt>{labels.get(key) ?? key.replaceAll('_', ' ')}</dt><dd>{value}</dd>
        </div>)}
      </dl> : <p className="player-stat-empty">No published match stats</p>)}
    </div>
  </div>
}
