import { useState } from 'react'
import type { AdminPlayer, Match } from './fantasy'
import { OriginButton } from './components/ui/origin-button'

type Preview = {
  match: Pick<Match,'title'|'playedOn'|'performances'> & Partial<Pick<Match,'id'|'revision'>> & {providerId?:string}
  points: Record<string,number>
}

function download(name:string, data:unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  const link = document.createElement('a')
  link.href = url
  link.download = name+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export function ScoreImport({players,feedReady,request,onPublished}:{
  players:AdminPlayer[]
  feedReady:boolean
  request:<T>(path:string,method:string,body:unknown)=>Promise<T>
  onPublished:()=>Promise<void>
}) {
  const [preview,setPreview] = useState<Preview>()
  const [pending,setPending] = useState(false)
  const [error,setError] = useState('')
  const [providerId,setProviderId] = useState('')
  const active = players.filter(p=>p.active).map(({id,name})=>({playerId:id,name}))
  const names = new Map(active.map(p=>[p.playerId,p.name]))
  const template = { title:'Team A vs Team B', playedOn:'2027-04-01',
    performances:active.slice(0,2).map((player,i)=>({...player,stats:i===0
      ? {runs:50,balls_faced:32,fours:5,sixes:2,dismissed:1,catches:1}
      : {wickets:2,balls_bowled:24,runs_conceded:18,maidens:1,wides:0,no_balls:0}})) }

  async function review(file?:File) {
    setPreview(undefined)
    setError('')
    setPending(true)
    try {
      if (file && file.size>500*1024) throw Error('Choose a JSON file under 500 KB.')
      const body = file ? {file:JSON.parse(await file.text())} : {providerId:providerId.trim()}
      setPreview(await request<Preview>('/admin/import-preview','POST',body))
    } catch (e) {
      setError(e instanceof SyntaxError ? 'Invalid JSON. Check the file against the template.' : (e as Error).message)
    } finally { setPending(false) }
  }

  async function publish() {
    if (!preview || pending) return
    setPending(true)
    setError('')
    try {
      await request('/admin/matches','PUT',{...preview.match,imported:true,published:true})
      setPreview(undefined)
      await onPublished()
    } catch (e) { setError((e as Error).message) }
    finally { setPending(false) }
  }

  return <div className="admin-grid score-import">
    <div className="grid">
      <section className="panel">
        <h2>Upload match JSON</h2>
        <p>Enter one match per file. Use a player ID or a unique name. Keep the title and date unchanged for corrections.</p>
        <div className="controls">
          <OriginButton onClick={()=>download('match-template',template)}>Download template</OriginButton>
          <OriginButton onClick={()=>download('player-ids',active)}>Player IDs</OriginButton>
        </div>
        <label>Choose a JSON file
          <input type="file" accept=".json,application/json" disabled={pending} onChange={e=>{
            const file = e.target.files?.[0]
            e.target.value=''
            if (file) void review(file)
          }}/>
        </label>
      </section>
      <section className="panel">
        <h2>CricketData API</h2>
        <p>{feedReady?'Fetch a T20 scorecard from the configured series.':'API not connected. Add the API key and series ID on the server to enable fetching.'}</p>
        <label>Match ID
          <input placeholder="CricketData match UUID" disabled={!feedReady || pending} value={providerId}
            onChange={e=>{setProviderId(e.target.value);setPreview(undefined)}}/>
        </label>
        <OriginButton disabled={!feedReady || pending || !providerId.trim()} onClick={()=>review()}>Fetch scorecard</OriginButton>
      </section>
    </div>
    {pending && <p role="status">{preview?'Publishing scores...':'Calculating points...'}</p>}
    {error && <p role="alert" className="message">{error}</p>}
    {preview && <section className="panel">
      <p className="eyebrow">Match preview</p>
      <h2>{preview.match.title}</h2>
      <p>{preview.match.playedOn} &middot; {preview.match.performances.length} players</p>
      <p>{preview.match.id?'Publishing replaces all existing match statistics. Omitted stats are cleared. Automatic updates pause for this match.':'Publishing adds this match to player totals and team rankings.'}</p>
      <div className="player-score-table">
        <table>
          <thead><tr><th>Player</th><th>Match points</th><th>Statistics</th></tr></thead>
          <tbody>{preview.match.performances.map(({playerId,stats})=><tr key={playerId}>
            <th scope="row">{names.get(playerId)}</th>
            <td className="player-score-value">{preview.points[playerId]}</td>
            <td>{Object.entries(stats).map(([k,v])=>k.replaceAll('_',' ')+' '+v).join(', ')}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="controls">
        <OriginButton className="primary" disabled={pending} onClick={publish}>{preview.match.id?'Replace match scores':'Publish points'}</OriginButton>
        <OriginButton disabled={pending} onClick={()=>setPreview(undefined)}>Cancel</OriginButton>
      </div>
    </section>}
  </div>
}
