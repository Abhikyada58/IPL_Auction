import assert from 'node:assert/strict'
import { advance, startUnsoldRound, unsoldLots } from '../auction.ts'

const room = {
  pool: ['a','b','c','d'].map(id => ({id, base: 100})),
  teams: {MI: {squad: [{id: 'b'}], purse: 500}},
  members: {host: {team: 'MI'}},
  index: 3, phase: 'transition', deadline: 100, bid: null
}
const full = structuredClone(room)
full.squadLimit = 1
advance(full, 100)
assert.equal(full.phase, 'complete')

advance(room, 100)
assert.equal(room.phase, 'selecting')
assert.equal(room.deadline, null)
assert.deepEqual(unsoldLots(room), [0,2,3])
assert.equal(advance(room, 50000), false)
for (const lots of [[1], [0,0], [2,4]]) {
  const before = structuredClone(room)
  assert.ok(startUnsoldRound(room, lots, 200))
  assert.deepEqual(room, before)
}

const skipped = structuredClone(room)
assert.equal(startUnsoldRound(skipped, [], 200), undefined)
assert.equal(skipped.phase, 'complete')
assert.equal(skipped.pool.length, 4)

assert.equal(startUnsoldRound(room, [3,0], 200), undefined)
assert.equal(room.index, 4)
assert.deepEqual(room.pool.slice(4).map(p => p.id), ['a','d'])
assert.ok(startUnsoldRound(room, [2], 201))
for (const index of [4,5]) {
  assert.equal(room.phase, 'bidding')
  assert.equal(room.index, index)
  advance(room, room.deadline)
  assert.equal(room.phase, 'unsold')
  advance(room, room.deadline)
  advance(room, room.deadline)
}
assert.equal(room.phase, 'complete')
assert.equal(room.deadline, null)
console.log('PASS unsold selection, invalid picks, skipping and final completion')
