import assert from 'node:assert/strict'
import {keyPlayers,upcomingKeyPlayers} from '../key-players.ts'
import {history} from '../ipl-history.ts'
import {startUnsoldRound} from '../auction.ts'

const roster = Object.entries(keyPlayers).map(([id,name])=>({id,name}))
assert.equal(roster.length,60)
assert.deepEqual(roster.filter(p=>!history[p.name.toLowerCase()]).map(p=>p.name),['Ben Stokes'])
const room = {code:'AB1234',phase:'bidding',index:0,teams:{MI:{squad:[]}},members:{a:{team:'MI'}},
  pool:[...roster,{id:'other',name:roster[0].name}]}
const ids = r=>upcomingKeyPlayers(r).map(({player})=>player.id)
const order = ids(room)
assert.equal(order.length,59)
assert.deepEqual(ids(structuredClone(room)),order)
assert.notDeepEqual(ids({...room,code:'CD5678'}),order)
assert.deepEqual(ids({...room,pool:[roster[0],...room.pool.slice(1).reverse()]}),order)
room.teams.MI.squad.push(roster[4])
room.index = 2
assert.deepEqual(ids(room),order.filter(id=>![roster[1].id,roster[2].id,roster[4].id].includes(id)))
room.phase = 'selecting'
room.index = room.pool.length
assert.deepEqual(ids(room),[])
startUnsoldRound(room,[0,1,2],100)
assert.deepEqual(ids(room).sort(),[roster[1].id,roster[2].id].sort())
room.index++
assert.deepEqual(ids(room),[roster[2].id])
room.phase = 'complete'
assert.deepEqual(ids(room),[])
console.log('PASS 60 picks, stable room shuffle, ownership, current lot and selected Round 2 players')
