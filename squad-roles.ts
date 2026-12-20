export function groupByRole<T extends {role?: string}>(players: T[]) {
  const groups: Record<string, T[]> = {
    Wicketkeepers: [], Bowlers: [], Batsmen: [], 'All-rounders': [], Other: []
  }
  for (const player of players) {
    const role = player.role?.toLowerCase().replace(/[\s-]/g, '') ?? ''
    const group = role.includes('keeper') || role.startsWith('wk') ? 'Wicketkeepers'
      : role === 'bowler' ? 'Bowlers'
      : role === 'batter' || role === 'batsman' ? 'Batsmen'
      : role === 'allrounder' ? 'All-rounders' : 'Other'
    groups[group]!.push(player)
  }
  return groups
}
