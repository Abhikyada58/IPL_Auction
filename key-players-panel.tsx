import { groupByRole } from './squad-roles'
import { useMemo, useState } from 'react'
import type { Room } from './auction'
import { OriginButton } from './components/ui/origin-button'
import { Modal } from './confirm-action'
import { history } from './ipl-history'
import { upcomingKeyPlayers } from './key-players'

export function KeyPlayersPanel({room,seconds}:{room:Room;seconds:number}) {
  const [open,setOpen] = useState(false)
  const [query,setQuery] = useState('')
  const [category,setCategory] = useState('')
  const [overseas,setOverseas] = useState(false)
  const players = useMemo(()=>upcomingKeyPlayers(room),[room])
  const search = query.trim().toLowerCase()
  const matches = players.filter(({player})=>
    (!overseas || (player.nationality && player.nationality.trim().toLowerCase()!=='india')) &&
    [player.name,player.nationality,player.role].some(value=>value?.toLowerCase().includes(search)))
  const groups = groupByRole(matches.map(entry=>({...entry,role:entry.player.role})))
  const roles = ['Batsmen','Wicketkeepers','All-rounders','Bowlers']
  if (groups.Other.length || category==='Other') roles.push('Other')
  const visible = roles.filter(role=>(!category || role===category) && groups[role].length)
  const current = room.pool[room.index]
  return <>
    <OriginButton className="key-trigger" aria-haspopup="dialog" onClick={()=>{setQuery('');setCategory('');setOverseas(false);setOpen(true)}}>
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
          <div className="key-filters">
            <select aria-label="Player category" value={category} onChange={e=>setCategory(e.target.value)}>
              <option value="">All roles ({matches.length})</option>
              {roles.map(role=><option key={role} value={role}>{role} ({groups[role].length})</option>)}
            </select>
            <label><input type="checkbox" checked={overseas} onChange={e=>setOverseas(e.target.checked)}/> Overseas only</label>
          </div>
          <small>IPL 2024&ndash;26 &middot; Cricsheet</small>
          <div className="key-groups" key={category+overseas+search}>
            {visible.map(role=><section key={role}>
              <h3>{role} ({groups[role].length})</h3>
              <ul>{groups[role].map(({player,recordName})=>{
                const stats = history[recordName.toLowerCase()]
                return <li key={player.id}>
                  <strong>{player.name}</strong>
                  <small>{player.nationality}</small>
                  <span>{stats ? <>{stats[0]} matches &middot; {stats[1]} runs &middot; {stats[2]} wickets &middot; {stats[3]} catches</>
                    : 'IPL stats unavailable for this period'}</span>
                </li>
              })}</ul>
            </section>)}
            {!visible.length && <p role="status">No matching players.</p>}
          </div>
        </>}
        <OriginButton onClick={()=>setOpen(false)}>Back to auction</OriginButton>
      </div>
    </Modal>}
  </>
}
