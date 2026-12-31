import type { Room } from './auction'

// Editorial picks from the active roster using name recognition and 2024-26 IPL history.
// Use stable auction IDs so a profile edit or duplicate name cannot change ownership.
export const keyPlayers = {
  'cb-9249-1413': 'Virat Kohli',
  'cb-9249-576': 'Rohit Sharma',
  'cb-9249-11808': 'Shubman Gill',
  'cb-9249-13866': 'Sai Sudharsan',
  'cb-9249-7915': 'Suryakumar Yadav',
  'cb-9249-13940': 'Yashasvi Jaiswal',
  'cb-9249-9428': 'Shreyas Iyer',
  'cb-9249-11813': 'Ruturaj Gaikwad',
  'cb-9249-51791': 'Vaibhav Sooryavanshi',
  'cb-9249-10636': 'Rajat Patidar',
  'cb-9249-12086': 'Abhishek Sharma',
  'cb-9249-8733': 'KL Rahul',
  'cb-9249-8271': 'Sanju Samson',
  'cb-9249-10744': 'Rishabh Pant',
  'cb-9249-10276': 'Ishan Kishan',
  'cb-9249-2258': 'Jos Buttler',
  'cb-9249-10209': 'Heinrich Klaasen',
  'cb-9249-9406': 'Nicholas Pooran',
  'cb-9249-10479': 'Philip Salt',
  'cb-9249-9647': 'Hardik Pandya',
  'cb-9249-587': 'Ravindra Jadeja',
  'cb-9249-8808': 'Axar Patel',
  'cb-9249-2276': 'Sunil Narine',
  'cb-9249-12225': 'Cameron Green',
  'cb-9249-8095': 'Pat Cummins',
  'cb-9249-10738': 'Rashid Khan',
  'cb-9249-9311': 'Jasprit Bumrah',
  'cb-9249-13217': 'Arshdeep Singh',
  'cb-9249-10808': 'Mohammed Siraj',
  'cb-9249-1726': 'Bhuvneshwar Kumar',
  'cb-9249-7910': 'Yuzvendra Chahal',
  'cb-9249-8292': 'Kuldeep Yadav',
  'cb-9249-12926': 'Varun Chakaravarthy',
  'cb-9249-6258': 'Josh Hazlewood',
  'cb-9249-8117': 'Trent Boult',
  'cb-9249-9585': 'Kagiso Rabada',
  'cb-9249-11540': 'Jofra Archer',
  'cb-9249-15452': 'Noor Ahmad',
  'cb-9249-16458': 'Matheesha Pathirana',
  'cb-9249-10551': 'Prasidh Krishna',
  'cb-9249-6557': 'Ben Stokes',
  'cb-9249-15927': 'Cooper Connolly',
  'cb-9249-10693': 'Glenn Phillips',
  'cb-9249-8989': 'Marcus Stoinis',
  'cb-9249-11177': 'Rachin Ravindra',
  'cb-9249-13646': 'Romario Shepherd',
  'cb-9249-10420': 'Sam Curran',
  'cb-9249-13748': 'Sherfane Rutherford',
  'cb-9249-12258': 'Will Jacks',
  'cb-9249-9582': 'Aiden Markram',
  'cb-9249-6349': 'David Miller',
  'cb-9249-20538': 'Dewald Brevis',
  'cb-9249-11172': 'Finn Allen',
  'cb-9249-11445': 'Rovman Powell',
  'cb-9249-9789': 'Shimron Hetmyer',
  'cb-9249-13169': 'Tim David',
  'cb-9249-10637': 'Josh Inglis',
  'cb-9249-8520': 'Quinton de Kock',
  'cb-9249-13070': 'Ryan Rickelton',
  'cb-9249-19243': 'Tristan Stubbs',
} as const

export function upcomingKeyPlayers(room: Room) {
  if (['waiting','ready','selecting','complete'].includes(room.phase)) return []
  const owned = new Set(Object.values(room.teams).flatMap(team=>team.squad.map(p=>p.id)))
  const future = new Map(room.pool.slice(room.index+1)
    .filter(player=>!owned.has(player.id)).map(player=>[player.id,player]))

  // Shuffle the fixed shortlist independently of the lot order. The room code
  // keeps the relative order stable across bids, sales, devices and reconnects.
  const ids = Object.keys(keyPlayers) as (keyof typeof keyPlayers)[]
  let seed = parseInt(room.code,36)
  for (let i=ids.length-1; i>0; i--) {
    seed = (Math.imul(1664525,seed)+1013904223) >>> 0
    const j = Math.floor((seed / 4294967296) * (i+1))
    const temp = ids[i]
    ids[i] = ids[j]
    ids[j] = temp
  }
  return ids.flatMap(id=>{
    const player = future.get(id)
    return player ? [{player,recordName:keyPlayers[id]}] : []
  })
}
