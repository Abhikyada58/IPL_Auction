import { FixtureFilmstrip } from './auction-gallery'
import { franchises, type Room } from './auction'
import { OriginButton } from './components/ui/origin-button'
import { TeamBadge } from './team-badge'
import { useEffect, useRef, useState } from 'react'
import './live-matches.css'

export type LiveMatch = NonNullable<Room['liveMatch']> & {kickoff:string; open:boolean}
const today = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata'}).format(new Date())

export function LiveMatches({admin=false,revision=0,onRoom}:{
  admin?:boolean; revision?:number; onRoom?:(match:LiveMatch,action:'create'|'join')=>void
}) {
  const [selected, selectMatch] = useState<LiveMatch>()
  const [matches,setMatches] = useState<LiveMatch[]>()
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [busy,setBusy] = useState(false)
  const [refresh,reload] = useState(0)
  const [home,setHome] = useState<string>('CSK')
  const [away,setAway] = useState<string>('MI')

  useEffect(()=>{
    const controller = new AbortController()
    async function load(){
      try {
        const response = await fetch('/api/fantasy/live-auctions',{signal:controller.signal})
        if(!response.ok) throw Error()
        const data = await response.json()
        if(!controller.signal.aborted) {setMatches(data);setError('')}
      } catch {
        if(!controller.signal.aborted) setError('Could not refresh the match schedule.')
      }
    }
    void load()
    const timer=setInterval(()=>{if(!document.hidden) void load()},15000)
    return ()=>{controller.abort();clearInterval(timer)}
  },[revision,refresh])

  async function save(body:object,match?:LiveMatch){
    setBusy(true);setNotice('')
    try {
      const res=await fetch('/api/fantasy/admin/live-auctions'+(match?'/'+match.id:''),{
        method:match?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
      })
      if(!res.ok) throw Error((await res.json().catch(()=>null))?.error || 'Could not save the match.')
      setNotice(match ? (match.open?'Auction closed.':'Auction reopened.') : 'Live match added.')
      reload(n=>n+1)
    } catch(e){setNotice(e instanceof Error?e.message:'Could not save the match.')}
    finally {setBusy(false)}
  }

  return <div className="live-fixtures">
    {admin && <form className="panel fixture-form" onSubmit={event=>{
      event.preventDefault()
      void save(Object.fromEntries(new FormData(event.currentTarget)))
    }}>
      <h2>Add Live Match</h2>
      <label>Team 1<select name="home" value={home} onChange={e=>setHome(e.target.value)}>
        {franchises.map(team=><option key={team}>{team}</option>)}
      </select></label>
      <label>Team 2<select name="away" value={away} onChange={e=>setAway(e.target.value)}>
        {franchises.map(team=><option key={team}>{team}</option>)}
      </select></label>
      <label>Match date<input type="date" name="day" min={today()} defaultValue={today()} required/></label>
      <label>Start time (IST)<input type="time" name="kickoff" defaultValue="19:30" required/></label>
      {home===away && <p>Choose two different teams.</p>}
      <OriginButton className="primary" disabled={busy||home===away}>Add Live Match</OriginButton>
      <p>New matches open immediately. Closing an auction blocks new rooms for that match. Existing rooms stay available.</p>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error} <button onClick={()=>reload(n=>n+1)}>Retry</button></p>}
    {!matches && !error && <p role="status">Loading matches…</p>}
    {matches?.length===0 && <p className="panel">No matches scheduled yet.</p>}
    <div className="fixture-grid">{matches?.map(match=>
      <article key={match.id} className="panel fixture-card">
        <header><time>{match.day===today()?'Today':new Date(match.day+'T12:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'})} · {match.kickoff} IST</time>
          <strong data-open={match.open}>{match.open?'Open':'Closed'}</strong>
        </header>
        <div className="fixture-stage">
          {!admin && <FixtureFilmstrip home={match.home} away={match.away}/>}
          {admin
            ? <h2><TeamBadge team={match.home}/><small>vs</small><TeamBadge team={match.away}/></h2>
            : <h2 className="fixture-title">{match.home} vs {match.away}</h2>}
        </div>
        {!admin && <button type="button" className="fixture-points-link" aria-haspopup="dialog"
          aria-label={`View points table for ${match.home} vs ${match.away}`}
          onClick={()=>selectMatch(match)}>Points table ↗</button>}
        {admin ? <OriginButton disabled={busy} onClick={()=>save({open:!match.open},match)}>{match.open?'Close auction':'Reopen auction'}</OriginButton>
          : match.open && <div className="fixture-actions">
            <OriginButton className="primary" onClick={()=>onRoom?.(match,'create')}>Create Room</OriginButton>
            <OriginButton onClick={()=>onRoom?.(match,'join')}>Join Room</OriginButton>
          </div>}
      </article>)}</div>
    {selected && <FixturePoints match={selected} revision={revision} dismiss={()=>selectMatch(undefined)}/>}
  </div>
}

type FixturePlayer = {id:string; name:string; franchise:string; points:number}

function FixturePoints({match,revision,dismiss}:{match:LiveMatch;revision:number;dismiss:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [players,setPlayers] = useState<FixturePlayer[]>()
  const [failed,setFailed] = useState(false)
  const [attempt,retry] = useState(0)
  useEffect(()=>{dialog.current?.showModal()},[])
  useEffect(()=>{
    const controller = new AbortController()
    setFailed(false)
    async function load(){
      try {
        const response = await fetch('/api/fantasy/showcase',{signal:controller.signal,cache:'no-store'})
        if(!response.ok) throw Error()
        const {players}:{players:FixturePlayer[]} = await response.json()
        if(!controller.signal.aborted) setPlayers(players.filter(p=>
          p.franchise===match.home || p.franchise===match.away
        ).sort((a,b)=>b.points-a.points || a.name.localeCompare(b.name)))
      } catch {
        if(!controller.signal.aborted) setFailed(true)
      }
    }
    void load()
    return ()=>controller.abort()
  },[match,revision,attempt])

  const totals = [match.home,match.away].map(team=>({
    team, points: (players??[]).reduce((sum,p)=>sum+(p.franchise===team?Math.round(p.points*100):0),0)/100
  })).sort((a,b)=>b.points-a.points)
  return <dialog ref={dialog} className="fixture-points" aria-labelledby="points-heading" onClose={dismiss}>
    <header>
      <h2 id="points-heading">{match.home} vs {match.away} · Points table</h2>
      <button type="button" aria-label="Close points table" onClick={()=>dialog.current?.close()}>×</button>
    </header>
    <p>Fantasy points for active players across all published matches.</p>
    {failed ? <p role="alert">Could not load points. <button onClick={()=>retry(n=>n+1)}>Retry</button></p>
      : !players ? <p role="status">Loading points…</p>
      : !players.length ? <p>No players available for these teams.</p>
      : <>
        <div className="fixture-totals">{totals.map(({team,points})=>
          <strong key={team}><TeamBadge team={team}/> {points} pts</strong>)}</div>
        <table aria-label="Player points">
          <thead><tr><th>Rank</th><th>Player</th><th>Team</th><th>Points</th></tr></thead>
          <tbody>{players.map(p=><tr key={p.id}>
            <td>{players.findIndex(other=>other.points===p.points)+1}</td>
            <td>{p.name}</td><td>{p.franchise}</td><td>{p.points}</td>
          </tr>)}</tbody>
        </table>
      </>}
  </dialog>
}
