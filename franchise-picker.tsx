import { franchises, type Franchise, type Room } from './auction'
import { WorksWheel } from './components/ui/works-wheel'

export const identity: Record<Franchise, readonly [string, string]> = {
  CSK: ['Chennai Super Kings', '#f9d649'],
  MI: ['Mumbai Indians', '#63abff'],
  RCB: ['Royal Challengers Bengaluru', '#fa5361'],
  GT: ['Gujarat Titans', '#96d8fa'],
  KKR: ['Kolkata Knight Riders', '#ac86f8'],
  RR: ['Rajasthan Royals', '#ed6db7'],
  SRH: ['Sunrisers Hyderabad', '#ff8d54'],
  DC: ['Delhi Capitals', '#6689ff'],
  PBKS: ['Punjab Kings', '#ff596a'],
  LSG: ['Lucknow Super Giants', '#4edbd7']
}

export function FranchisePicker({ room, userId, disabled, onSelect }: {
  room: Room
  userId: string
  disabled: boolean
  onSelect: (team: Franchise) => void
}) {
  const current = room.members[userId]?.team
  const members = Object.values(room.members)
  const leavingEmpty = current && members.filter(member => member.team === current).length === 1
  const roomHasSlot = Object.keys(room.teams).length - Number(Boolean(leavingEmpty)) < room.limit
  const items = franchises.map(code => {
    const [title, color] = identity[code]
    const count = members.filter(member => member.team === code).length
    const selected = code === current
    const full = count >= room.capacity
    const noSlot = !room.teams[code] && !roomHasSlot
    const availability = selected ? 'Your franchise' : full ? 'Franchise full' :
      noSlot ? 'Room franchise limit reached' : 'Available'
    return { code, title, color, status: `${count}/${room.capacity} managers · ${availability}`,
      available: !selected && !full && !noSlot }
  })

  return <select aria-label="Select franchise" value={current ?? ''} disabled={disabled}
    onChange={event => {
      const team = franchises.find(code => code === event.currentTarget.value)
      if (team) onSelect(team)
    }}>
    <option value="" disabled>Select franchise</option>
    {items.map(item => <option key={item.code} value={item.code} disabled={!item.available}
      title={item.status}>{item.code}</option>)}
  </select>
}
