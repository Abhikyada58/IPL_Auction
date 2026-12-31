import { useMemo, useState } from 'react'
import type { Room } from './auction'
import { OriginButton } from './components/ui/origin-button'
import { Modal } from './confirm-action'
import { history } from './ipl-history'
import { upcomingKeyPlayers } from './key-players'

export function KeyPlayersPanel({room,seconds}:{room:Room;seconds:number}) {
  const [open,setOpen] = useState(false)
  const [query,setQuery] = useState('')
  const players = useMemo(()=>upcomingKeyPlayers(room),[room])
  const visible = players.filter(({player})=>
    [player.name,player.nationality,player.role].some(value=>value?.toLowerCase().includes(query.trim().toLowerCase())))
  const current = room.pool[room.index]
  return <>
    <OriginButton className="key-trigger" aria-haspopup="dialog" onClick={()=>{setQuery('');setOpen(true)}}>
      <span aria-hidden="true">&#9733;</span> Key Players ({players.length})
    </OriginButton>
    {open && <Modal title="Key Players" close={()=>setOpen(false)}>
      <div className="key-watch">
        <div className="key-current">
          <strong>{current?.name}</strong>
          <span>{room.phase==='bidding' ? seconds+'s left' : room.phase==='transition' ? 'Next lot' : room.phase}</span>
        </div>
        <p role="status">{players.length ? players.length+' still to come in this round. Shown in random order.' : 'No more key players in this round.'}</p>
        {players.length>0 && <>
          <input type="search" placeholder="Search name, role or country" aria-label="Search key players"
            value={query} onChange={e=>setQuery(e.target.value)}/>
          <small>IPL 2024&ndash;26 &middot; Cricsheet</small>
          <ul>
            {visible.map(({player,recordName})=>{
              const [games,runs,wickets,catches] = history[recordName.toLowerCase()]
              return <li key={player.id}>
                <strong>{player.name}</strong>
                <small>{[player.role,player.nationality].filter(Boolean).join(' / ')}</small>
                <span>{games} matches &middot; {runs} runs &middot; {wickets} wickets &middot; {catches} catches</span>
              </li>
            })}
            {!visible.length && <li>No matching players.</li>}
          </ul>
        </>}
        <OriginButton onClick={()=>setOpen(false)}>Back to auction</OriginButton>
      </div>
    </Modal>}
  </>
}
