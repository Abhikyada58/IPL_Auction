import { ScoreImport } from './score-import-ui'
import { projections } from './squad-rating'
import { scoringNote, isDerived, retiredKeys } from './scoring'
import {TeamRoster} from './team-roster'
import { groupByRole } from './squad-roles'
import { LiveMatches } from './live-matches'
import { OriginButton } from './components/ui/origin-button'
import type { Room } from './auction'
import './points-field.css'
import { ConfirmAction } from './confirm-action'
import { useEffect, useState, type FormEvent } from 'react'
import { TeamBadge } from './team-badge'
import type { AdminPlayer, Match, Performance, PlayerScore, ScoringRule, Standing } from './fantasy'

export async function fantasyRequest<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch('/api/fantasy' + path, {
    method,
    ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw new Error(result.error ?? (response.status === 403 ? 'Administrator access required.' : 'Could not load or save the requested data.'))
  }
  return response.json()
}

export function Rules({ rules }: { rules: ScoringRule[] }) {
  return <details className="fantasy-rules">
    <summary>Scoring rules</summary>
    <p>{scoringNote}</p>
    {rules.length ? <table><thead><tr><th scope="col">Performance</th><th scope="col">Points per unit</th></tr></thead>
      <tbody>{rules.map(rule => <tr key={rule.key}><td>{rule.label}</td><td>{rule.points}</td></tr>)}</tbody></table>
      : <p>No scoring rules configured.</p>}
  </details>
}

export function RoomStandings({ teams, code, revision, myTeam, compact = false, complete = false }: {
  teams?: Room['teams']; code: string; revision: number; myTeam?: string; compact?: boolean; complete?: boolean
}) {
  const [result, setResult] = useState<Standing[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    const refresh = () => fantasyRequest<Standing[]>('/leaderboard/' + code).then(data => {
      if (current) { setResult(data); setError('') }
    }).catch(err => { if (current) setError(err.message) })
    void refresh()
    const timer=setInterval(()=>{if(!document.hidden)void refresh()},60000)
    return () => { current = false; clearInterval(timer) }
  }, [code, revision, complete])
  const rows = (result ?? []).map(row => {
    const squad = teams?.[row.team]?.squad
    const groups = groupByRole(row.players.map(player => ({
      ...squad?.find(p => p.id === player.id), ...player
    })))
    return {...row, groups, players: Object.values(groups).flat()}
  })
  const [selected, select] = useState<Standing['team']>()
  const active = rows.find(row => row.team === selected)
  const estimates = compact && complete ? projections(rows, teams) : []
  const estimate = estimates.find(row => row.team === selected)
  const board = active && <TeamRoster team={active.jersey ?? active.team}
    title={active.teamName || active.team} summary={estimate ? 'Projected #'+estimate.rank+' · '+estimate.score+'/100' : 'Rank #'+active.rank+' · '+points.format(active.total)+' pts'}
    players={active.players}
    close={()=>select(undefined)}/>
  if (compact) {
    if (error) return <p role="alert">{error}</p>
    if (!result) return <p role="status">Loading team points…</p>
    if (!rows.length) return <p>No teams participated.</p>
    return <>
      {estimates.length > 0 && <details>
        <summary>Projected rankings · Squad balance &amp; form</summary>
        <p>These estimates out of 100 give way to fantasy points when squad scores are published.</p>
        <p>60% comes from runs, wickets and catches per game in the <a href="https://cricsheet.org/downloads/">2024–26 IPL records from Cricsheet</a> (<a href="https://opendatacommons.org/licenses/by/1-0/">ODC-By 1.0</a>). Players with limited records start near average. The other 40% rewards a mix of 1 keeper, 2 all-rounders, 4 batters and 4 bowlers per XI. Smaller squads lose credit for empty spots compared with the largest squad.</p>
        {estimates.map(r => <div key={r.team}>{r.teamName || r.team} · {r.known}/{r.players.length} players with IPL records</div>)}
      </details>}
      <ol className="room-ranks" aria-label="Team rankings">
      {(estimates.length ? estimates : rows).map(row => <li key={row.team} data-own={row.team === myTeam}>
        <button type="button" aria-haspopup="dialog" onClick={()=>select(row.team)}>
          <b>#{row.rank}</b><span>{row.teamName || row.team}</span><b>{'score' in row ? row.score+'/100' : row.total+' pts'}</b>
        </button>
      </li>)}
    </ol>{board}</>
  }
  if (complete) return <section className="final-scoreboard">
    {error && <p className="message" role="alert">{error}</p>}
    {!result && !error && <p role="status">Loading team scores…</p>}
    {result && <FinalScores select={select} rows={rows} myTeam={myTeam}/>}
    {board}
  </section>
  return <section className="panel fantasy-standings">
    <h2>Room Leaderboard</h2>
    <p>Points from all purchased players in published matches.</p>
    {error && <p role="alert">{error}</p>}
    {rows.length === 0 && !error && <p>Rankings appear when teams join.</p>}
    {rows.map(row => <details key={row.team} open={row.team === myTeam || undefined}>
      <summary className="leaderboard-row">
        <span className="leaderboard-rank">{row.rank === 1 && row.total > 0 && <span aria-label="First place trophy">🏆 </span>}#{row.rank}</span>
        <TeamBadge team={row.team} name={row.teamName}/>
        {row.team === myTeam && <small>Your franchise</small>}
        <span className="rank-movement" data-direction={Math.sign(row.movement ?? 0)}
          aria-label={row.movement ? `Rank ${row.movement > 0 ? 'up' : 'down'} ${Math.abs(row.movement)} after the latest match` : 'Rank unchanged'}>
          {row.movement ? (row.movement > 0 ? '↑' : '↓') + Math.abs(row.movement) : '—'}
        </span>
        <strong>{row.total} <small>PTS</small></strong>
      </summary>
      {row.players.length ? <ul>{row.players.map(player => <li key={player.id}>{player.name} · {player.points} pts</li>)}</ul>
        : <p>No players purchased yet.</p>}
    </details>)}
  </section>
}

const points = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

function ScoreCounter({total}:{total:number}) {
  const [value,setValue] = useState(total)
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setValue(total)
      return
    }
    const start = performance.now()
    let id = requestAnimationFrame(function update(now) {
      const progress = Math.max(0, Math.min(1,(now-start)/650))
      setValue(Math.round(total*progress*100)/100)
      if (progress < 1) id = requestAnimationFrame(update)
    })
    return () => cancelAnimationFrame(id)
  }, [total])
  return <strong>{points.format(value)} pts</strong>
}

type RankedTeam = Standing & { groups: Record<string, Standing['players']> }
function FinalScores({ rows, myTeam, select }: { rows: RankedTeam[]; myTeam?: string; select: (team: Standing['team']) => void }) {
  if (!rows.length) return <p>No teams competed in this room.</p>
  const roles = Object.keys(rows[0].groups).filter(role => role !== 'Other' || rows.some(row => row.groups.Other.length))
  const hasResults = rows.some(row => row.hasPublishedScores)
  const leaders = rows.filter(row => row.rank === 1)
  const mine = rows.find(row => row.team === myTeam)
  const signedPoints = (amount: number) => (amount > 0 ? '+' : '') + points.format(amount)

  return <>
    {hasResults && <div className="scoreboard-winner">
      <img src="/cup.webp" alt=""/>
      <div><strong>{leaders.length === 1 ? 'Auction winner' : 'Joint auction winners'}</strong>
        <div className="controls">{leaders.map(row => <TeamBadge key={row.team} team={row.team} name={row.teamName}/>)}</div></div>
      <ScoreCounter total={leaders[0].total}/>
    </div>}
    {hasResults && <div className="medals">{rows.filter(row => row.rank <= 3).map(row =>
      <article key={row.team} data-rank={row.rank}>
        <b>#{row.rank}</b><TeamBadge team={row.team} name={row.teamName}/><ScoreCounter total={row.total}/>
      </article>)}</div>}
    <div className="panel scoreboard-table">
      <table>
        <caption>Team rankings by total fantasy points</caption>
        <thead><tr><th scope="col">Rank</th><th scope="col">Team</th>
          {roles.map(role => <th scope="col" key={role}>{role}</th>)}
          <th scope="col">Total</th>{mine && <th scope="col">vs. your team</th>}</tr></thead>
        <tbody>{rows.map(row => {
          const difference = (Math.round(row.total * 100) - Math.round((mine?.total ?? 0) * 100)) / 100
          return <tr key={row.team} onClick={()=>select(row.team)} data-winner={hasResults && row.rank === 1} data-own={row.team === myTeam}>
            <td>#{row.rank}</td><th scope="row"><button type="button" className="field-open" aria-haspopup="dialog" aria-label={'View points board for '+(row.teamName || row.team)}><TeamBadge team={row.team} name={row.teamName}/></button>{row.team === myTeam && <small> Your team</small>}</th>
            {roles.map(role => {
              const picks = row.groups[role]
              const cents = picks.reduce((sum, p) => sum + Math.round(p.points * 100), 0)
              return <td key={role} className="role-score">
                <strong>{picks.length}</strong> {picks.length === 1 ? 'player' : 'players'}
                <small>{points.format(cents / 100)} pts</small>
              </td>
            })}
            <td><strong>{points.format(row.total)}</strong> pts</td>
            {mine && <td data-direction={Math.sign(difference)}>{row.team === myTeam ? '—' : signedPoints(difference) + ' pts'}</td>}
          </tr>
        })}</tbody>
      </table>
    </div>

  </>
}

type AdminData = {
  feedReady: boolean
  players: AdminPlayer[]; rules: ScoringRule[]; matches: Match[]
  metrics: { accounts: number; rooms: number; live: number; completed: number }
}
type MatchDraft = Omit<Match, 'id' | 'revision'> & Partial<Pick<Match, 'id' | 'revision'>>
const emptyMatch = (): MatchDraft => ({ title: '', playedOn: '', published: false, performances: [] })

export function AdminPanel() {
  const [data, setData] = useState<AdminData>()
  const [rules, setRules] = useState<ScoringRule[]>([])
  const [player, setPlayer] = useState<AdminPlayer | null>(null)
  const [match, setMatch] = useState<MatchDraft>(emptyMatch)
  const [tab, setTab] = useState<'players' | 'matches' | 'rules' | 'scores' | 'live' | 'import'>('import')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState('')
  const [nextPlayer, setNextPlayer] = useState('')

  async function load() {
    const result = await fantasyRequest<AdminData>('/admin')
    setData(result)
    return result
  }

  useEffect(() => {
    void load().then(result => setRules(result.rules)).catch(err => setError(err.message))
  }, [])

  async function save(task: () => Promise<void>, message: string) {
    setPending(true)
    setNotice('')
    setError('')
    try { await task(); setNotice(message) }
    catch (err) { setError(err instanceof Error ? err.message : 'The change could not be saved.') }
    finally { setPending(false) }
  }

  function savePlayer(event: FormEvent) {
    event.preventDefault()
    if (!player) return
    void save(async () => {
      await fantasyRequest('/admin/players/' + player.id, 'PUT', player)
      setPlayer(null)
      await load()
    }, 'Player saved.')
  }

  function updateStats(playerId: string, key: string, value: string) {
    setMatch(previous => ({ ...previous, performances: previous.performances.map(row => {
      if (row.playerId !== playerId) return row
      const stats = { ...row.stats }
      if (value === '') delete stats[key]
      else stats[key] = Number(value)
      if (key === 'runs' || key === 'dismissed') {
        if (key === 'runs' && stats.runs == null) delete stats.dismissed
        if (stats.runs === 0 && stats.dismissed === 1) stats.duck = 1
        else delete stats.duck
      }
      return { ...row, stats }
    }) }))
  }

  function saveMatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    const published = submitter?.value === 'publish'
    void save(async () => {
      const { id } = await fantasyRequest<{ id: string }>('/admin/matches', 'PUT', { ...match, published })
      const result = await load()
      const saved = result.matches.find(item => item.id === id)
      if (saved) setMatch(saved)
    }, published ? 'Match published. Rankings updated.' : 'Draft saved.')
  }

  const updateRule = (index: number, rule: Partial<ScoringRule>) =>
    setRules(previous => previous.map((value, i) => i === index ? { ...value, ...rule } : value))

  const duckRule = data?.rules.find(rule=>rule.key==='duck')
  const editColumns = (data?.rules ?? []).filter(rule=>!isDerived(rule.key))
  if (data?.rules.some(rule=>isDerived(rule.key))) {
    if (!editColumns.some(rule=>rule.key==='runs')) editColumns.unshift({key:'runs',label:'Runs',points:0})
    if (!editColumns.some(rule=>rule.key==='balls_faced')) {
      editColumns.splice(editColumns.findIndex(rule=>rule.key==='runs')+1,0,{key:'balls_faced',label:'Balls faced',points:0})
    }
  }
  if(data?.rules.some(rule=>rule.key.startsWith('economy_'))){
    for(const [key,label] of [['balls_bowled','Legal balls bowled'],['runs_conceded','Runs conceded']]){
      if(!editColumns.some(rule=>rule.key===key)) editColumns.push({key,label,points:0})
    }
  }
  const extraKeys = new Set(match.performances.flatMap(row => Object.keys(row.stats)))
  for (const key of retiredKeys) extraKeys.delete(key)
  extraKeys.delete('duck')
  extraKeys.delete('dismissed')
  for (const rule of editColumns) extraKeys.delete(rule.key)
  for (const key of extraKeys) if (!isDerived(key)) editColumns.push({ key, label: key, points: 0 })
  const available = data?.players.filter(item => !match.performances.some(row => row.playerId === item.id)) ?? []

  return <section className="fantasy-admin">
    <h1>Admin Panel</h1>
    <nav aria-label="Admin sections">
      <OriginButton aria-pressed={tab === 'live'} onClick={() => setTab('live')}>Add Live Match</OriginButton>
      <OriginButton aria-pressed={tab === 'import'} onClick={() => setTab('import')}>Import scores</OriginButton>
      <OriginButton aria-pressed={tab === 'players'} onClick={() => setTab('players')}>Auction players</OriginButton>
      <OriginButton aria-pressed={tab === 'matches'} onClick={() => setTab('matches')}>Match performance</OriginButton>
      <OriginButton aria-pressed={tab === 'scores'} onClick={() => setTab('scores')}>Player scores</OriginButton>
      <OriginButton aria-pressed={tab === 'rules'} onClick={() => setTab('rules')}>Scoring rules</OriginButton>
    </nav>
    {error && <p className="message" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!data && !error && <p>Loading the admin panel…</p>}
    {data && <dl className="admin-metrics">
      {Object.entries({ Accounts: data.metrics.accounts, Rooms: data.metrics.rooms,
        'Live auctions': data.metrics.live, 'Completed auctions': data.metrics.completed,
        'Active players': data.players.filter(item => item.active).length,
        'Published matches': data.matches.filter(item => item.published).length }).map(([label, count]) =>
        <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}
    </dl>}

    {data && tab === 'import' && <ScoreImport players={data.players} feedReady={data.feedReady}
      request={fantasyRequest} onPublished={async ()=>{
        setMatch(emptyMatch())
        setNotice('Match published. Player points and team rankings updated.')
        await load()
        setTab('scores')
      }}/>}
    {tab === 'live' && <LiveMatches admin/>}
    {data && tab === 'players' && <div className={player ? 'grid admin-grid' : 'admin-grid'}>
      <div className="panel admin-list">
        <h2>Player pool</h2>
        <label>Search players<input value={filter} onChange={e => setFilter(e.target.value)}/></label>
        {data.players.filter(item => item.name.toLowerCase().includes(filter.toLowerCase())).map(item => <article className="admin-row" key={item.id}>
          <div><strong>{item.name}</strong><small>{item.role} · ₹{item.base} L · {item.active ? 'In pool' : 'Archived'}</small>{item.franchise && <small>{item.franchise}</small>}</div>
          <OriginButton disabled={pending} onClick={() => setPlayer(item)} aria-label={`Edit ${item.name}`}>Edit</OriginButton>
        </article>)}
      </div>
      {player && <form onSubmit={savePlayer}>
        <h2>Edit player</h2>
        <label>Player name<input required maxLength={80} value={player.name} onChange={e => setPlayer({ ...player, name: e.target.value })}/></label>
        <label>Role<input required maxLength={40} value={player.role} onChange={e => setPlayer({ ...player, role: e.target.value })}/></label>
        <label>Nationality<input maxLength={70} value={player.nationality ?? ''} onChange={e => setPlayer({ ...player, nationality: e.target.value })}/></label>
        <label>Player photograph URL<input type="url" maxLength={1024} placeholder="https://" value={player.photoUrl ?? ''} onChange={e => setPlayer({ ...player, photoUrl: e.target.value })}/></label>
        <label>Base price in lakhs<input required type="number" min={0} max={100000} value={player.base ?? ''} onChange={e => setPlayer({ ...player, base: Number(e.target.value) })}/></label>
        {!data.players.find(item => item.id === player.id)?.active && <label className="admin-checkbox">
          <input type="checkbox" checked={player.active} onChange={e => setPlayer({ ...player, active: e.target.checked })}/> Return to auction pool
        </label>}
        <OriginButton className="primary" disabled={pending}>Save player</OriginButton>
        <OriginButton type="button" disabled={pending} onClick={() => setPlayer(null)}>Cancel</OriginButton>
        {data.players.find(item => item.id === player.id)?.active && <ConfirmAction label="Remove player" disabled={pending}
          message={`Remove ${player.name} from future auctions?`} onConfirm={() => {
            void save(async () => {
              await fantasyRequest('/admin/players/' + player.id, 'DELETE')
              setPlayer(null)
              await load()
            }, 'Player removed from future auctions.')
          }}/>}
      </form>}
    </div>}

    {data && tab === 'scores' && <PlayerScores matches={data.matches} rules={data.rules}/>}

    {data && tab === 'rules' && <form className="admin-grid" onSubmit={event => {
      event.preventDefault()
      void save(async () => {
        await fantasyRequest('/admin/rules', 'PUT', rules)
        setRules((await load()).rules)
      }, 'Scoring rules saved. Rankings recalculated.')
    }}>
      <h2>Scoring rules</h2>
      <p>Use a unique stat key, a display name and points per unit. Changes apply to all published match stats. Keep a stat key the same when renaming its display label to retain its existing data.</p>
      {rules.map((rule, i) => <div className="admin-rule" key={i}>
        <label>Stat key<input required readOnly={isDerived(rule.key)} pattern="[a-z][a-z0-9_]{0,31}" value={rule.key} onChange={e => updateRule(i, { key: e.target.value })}/></label>
        <label>Display name<input required maxLength={50} value={rule.label} onChange={e => updateRule(i, { label: e.target.value })}/></label>
        <label>Points per unit<input required type="number" step=".01" min={-100000} max={100000} value={Number.isNaN(rule.points) ? '' : rule.points}
          onChange={e => updateRule(i, { points: e.target.valueAsNumber })}/></label>
        <OriginButton type="button" disabled={pending} onClick={() => setRules(rules.filter((_item, index) => index !== i))}>Remove</OriginButton>
      </div>)}
      <OriginButton type="button" disabled={pending || rules.length >= 40} onClick={() => setRules([...rules, { key: '', label: '', points: 0 }])}>Add rule</OriginButton>
      <OriginButton className="primary" disabled={pending}>Save scoring rules</OriginButton>
    </form>}

    {data && tab === 'matches' && <form className="admin-grid" onSubmit={saveMatch}>
      <h2>Match performance</h2>
      <label>Match<select value={match.id ?? ''} onChange={e => {
        setMatch(data.matches.find(item => item.id === e.target.value) ?? emptyMatch())
        setNextPlayer('')
      }}>
        <option value="">New match</option>
        {data.matches.map(item => <option key={item.id} value={item.id}>{item.playedOn} · {item.title} · {item.published ? 'Published' : 'Draft'}</option>)}
      </select></label>
      <label>Match name<input required maxLength={100} value={match.title} onChange={e => setMatch({ ...match, title: e.target.value })}/></label>
      <label>Match date<input required type="date" value={match.playedOn} onChange={e => setMatch({ ...match, playedOn: e.target.value })}/></label>
      <label>Add a player<select value={nextPlayer} onChange={e => setNextPlayer(e.target.value)}>
        <option value="">Choose player</option>
        {available.map(item => <option key={item.id} value={item.id}>{item.name}{!item.active ? ' (archived)' : ''}</option>)}
      </select></label>
      <OriginButton type="button" disabled={!nextPlayer || pending || match.performances.length >= 80} onClick={() => {
        const row: Performance = { playerId: nextPlayer, stats: {} }
        setMatch({ ...match, performances: [...match.performances, row] })
        setNextPlayer('')
      }}>Add performance row</OriginButton>
      {data.rules.some(rule=>isDerived(rule.key)) && <p>{scoringNote} Enter legal balls as a count (3.2 overs = 20 balls).</p>}
      {duckRule && <p>Out for 0 earns {duckRule.points} points. Choose Not out for an unbeaten zero. Leave runs blank if the player did not bat.</p>}
      {match.performances.map(row => <fieldset key={row.playerId}>
        <legend>{data.players.find(item => item.id === row.playerId)?.name ?? row.playerId}</legend>
        <div className="admin-stats">{editColumns.map(rule => <label key={rule.key}>{rule.label}
          <input type="number" min={0} max={100000} value={row.stats[rule.key] ?? ''} onChange={e => updateStats(row.playerId, rule.key, e.target.value)}/>
        </label>)}
          <label>Batting status
            <select required={row.stats.runs===0} value={row.stats.dismissed ?? (row.stats.runs === 0 ? row.stats.duck ? 1 : '' : '')}
              onChange={e=>updateStats(row.playerId,'dismissed',e.target.value)}>
              <option value="" disabled={row.stats.runs === 0}>Select status</option>
              <option value="1">Out{row.stats.runs === 0 && duckRule ? ' ('+duckRule.points+' pts)' : ''}</option>
              <option value="0">Not out</option>
            </select>
          </label>
        </div>
        <OriginButton type="button" disabled={pending} onClick={() => setMatch({
          ...match, performances: match.performances.filter(item => item.playerId !== row.playerId)
        })}>Remove performance row</OriginButton>
      </fieldset>)}
      <div className="controls">
        {!match.published && <OriginButton value="draft" disabled={pending}>Save draft</OriginButton>}
        <OriginButton className="primary" value="publish" disabled={pending}>{match.published ? 'Publish corrections' : 'Publish match'}</OriginButton>
      </div>
    </form>}
  </section>
}

function PlayerScores({ matches, rules }: { matches: Match[]; rules: ScoringRule[] }) {
  const [match, setMatch] = useState('')
  const [filter, setFilter] = useState('')
  const [result, setResult] = useState<{ match: string; scores?: PlayerScore[]; error?: string }>()
  const labels = new Map(rules.map(rule => [rule.key, rule.label]))

  useEffect(() => {
    let current = true
    const query = match ? '?match=' + encodeURIComponent(match) : ''
    fantasyRequest<PlayerScore[]>('/admin/player-scores' + query).then(scores => {
      if (current) setResult({ match, scores })
    }).catch((error: Error) => {
      if (current) setResult({ match, error: error.message })
    })
    return () => { current = false }
  }, [match, matches, rules])

  const current = result?.match === match ? result : undefined
  const search = filter.trim().toLowerCase()
  const players = current?.scores?.filter(player => [player.name, player.role].some(value => value.toLowerCase().includes(search)))

  return <section className="panel admin-grid">
    <h2>Player Scores</h2>
    <p>Fantasy points use the current scoring rules and published match results.</p>
    <div className="player-score-filters">
      <label>Match<select aria-label="Filter by match" value={match} onChange={event => { setResult(undefined); setMatch(event.target.value) }}>
        <option value="">All published matches</option>
        {matches.filter(item => item.published).map(item =>
          <option key={item.id} value={item.id}>{item.title} · {item.playedOn}</option>)}
      </select></label>
      <label>Search by player or role<input value={filter} onChange={event => setFilter(event.target.value)}/></label>
    </div>
    {current?.error && <p role="alert">{current.error}</p>}
    {!current && <p role="status">Loading player scores…</p>}
    {players?.length === 0 && <p>No players match this search.</p>}
    {players && players.length > 0 && <div className="player-score-table">
      <table>
        <thead><tr><th scope="col">Player</th><th scope="col">Points</th><th scope="col">Match records</th><th scope="col">Performance</th></tr></thead>
        <tbody>{players.map(player => <tr key={player.id}>
          <th scope="row">{player.name}<small>{player.role}{!player.active && ' · Archived'}</small></th>
          <td className="player-score-value">{player.points.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
          <td>{player.matches}</td>
          <td>{Object.keys(player.stats).length ? <details>
            <summary>View stats for {player.name}</summary>
            <dl className="player-stats">
              {Object.entries(player.stats).map(([key, value]) => <div key={key}><dt>{labels.get(key) ?? key.replaceAll('_', ' ')}</dt><dd>{value}</dd></div>)}
            </dl>
          </details> : <span>—</span>}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>
}
