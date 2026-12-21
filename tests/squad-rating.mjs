import assert from 'node:assert/strict'
import { projections } from '../squad-rating.ts'
const roles = ['Wicketkeeper','All-rounder','All-rounder',...Array(4).fill('Batter'),...Array(4).fill('Bowler')]
const squad = roles.map((role,id)=>({role,id,name:'Unknown '+id}))
const teams = {MI:{squad},RCB:{squad:squad.map(p=>({...p,role:'Batter'}))},CSK:{squad}}
const rows = ['RCB','MI','CSK'].map(team=>({team,total:0,players:teams[team].squad}))
const ratings = projections(rows,teams)
assert.deepEqual(ratings.map(r=>r.rank),[1,1,3])
assert.equal(ratings[2].team,'RCB')
assert.equal(ratings[0].known,0)
assert.equal(ratings[0].score,70)
assert.deepEqual(projections([{...rows[0],hasPublishedScores:true},rows[1]],teams),[])
assert.deepEqual(projections([{...rows[0],players:[]}],teams),[])
const stars = projections([rows[1],{...rows[2],players:[{...squad[0],name:'Virat Kohli'},...squad.slice(1)]}],teams)
assert.equal(stars[0].team,'CSK')
assert.equal(stars[0].known,1)
assert.ok(stars[0].score>stars[1].score)
