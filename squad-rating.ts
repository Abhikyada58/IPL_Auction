import { history } from './ipl-history'
import type { Room } from './auction'
import type { Standing } from './fantasy'

export function projections(rows: Standing[], teams: Room['teams'] = {}) {
  if (!rows.length || rows.some(row => row.hasPublishedScores || row.total !== 0)) return []
  const size = Math.max(...rows.map(row => row.players.length))
  if (!size) return []
  const scores = rows.map(row => {
    const squad = teams[row.team]?.squad ?? []
    let form = 0, known = 0, roles = 0
    const counts = [0, 0, 0, 0]
    for (const player of row.players) {
      const name = player.name.trim().toLowerCase()
      const record = Object.hasOwn(history, name) ? history[name] : undefined
      // Five average games reduce the influence of a single exceptional appearance.
      if (record) {
        const [games, runs, wickets, catches] = record
        form += Math.min(1, (runs + 25*wickets + 8*catches + 125) / (50*(games+5)))
        known++
      } else form += .5
      const role = squad.find(p => p.id === player.id)?.role ?? ''
      const index = /keeper|wk/i.test(role) ? 0 : /all[ -]?round/i.test(role) ? 1 :
        /bat/i.test(role) ? 2 : /bowl/i.test(role) ? 3 : -1
      if (index >= 0) { counts[index]++; roles++ }
    }
    // Compare the team's role distribution to a 1/2/4/4 XI, scaled for smaller rooms.
    const target = [1,2,4,4]
    const coverage = counts.reduce((sum,n,i) => sum + Math.min(n, size*target[i]/11), 0)
    const unknown = row.players.length - roles
    const score = Math.round((60*form + 40*(coverage + unknown*.5))/size)
    return { ...row, score, known, roles }
  })
  if (!scores.some(r => r.known || r.roles)) return []
  scores.sort((a,b) => b.score-a.score)
  return scores.map(row => ({...row, rank: scores.findIndex(r => r.score === row.score)+1}))
}
