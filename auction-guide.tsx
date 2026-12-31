import { scoringNote } from './scoring'
import { OriginButton } from './components/ui/origin-button'
import { PointsWallet, type GuideChoice } from './points-wallet'
import { useEffect, useState } from 'react'
import { bidIncrements, formatIncrement } from './auction'
import type { ScoringRule } from './fantasy'
import { fantasyRequest } from './fantasy-ui'

export function AuctionGuide(){
  const [selected,choose] = useState<GuideChoice|null>(null)
  const [rules,setRules] = useState<ScoringRule[] | null>()
  const [attempt,retry] = useState(0)
  useEffect(()=>{
    let active = true
    async function refresh(){
      try {
        const latest = await fantasyRequest<ScoringRule[]>('/rules')
        if(active) setRules(latest)
      } catch {
        if(active) setRules(null)
      }
    }
    void refresh()
    window.addEventListener('focus',refresh)
    return ()=>{ active=false; window.removeEventListener('focus',refresh) }
  },[attempt])

  return <section id="rules" aria-labelledby="guide-heading">
    <small>IPL auction guide</small>
    <h2 id="guide-heading">Rules &amp; points system</h2>
    <PointsWallet selected={selected} choose={choose}>

      {selected==='rules' && <article>
        <h3>Auction rules</h3>
        <ol>
          <li><strong>Choose your franchise</strong>Every manager must pick a team and mark themselves ready before the host can start.</li>
          <li><strong>Bid within your purse</strong>Raise the base price or current bid by {bidIncrements.map(formatIncrement).join(', ')}. Your team cannot outbid itself.</li>
          <li><strong>Skip a player</strong>Your team automatically skips when the minimum bid exceeds its remaining purse. The highest bidder cannot skip. When the last eligible opponent skips, the highest bidder wins immediately. If everyone skips without a bid, the player goes unsold.</li>
          <li><strong>Win the bid</strong>Each bid resets the clock. At zero, the highest bidder wins automatically. Without a bid, the player goes unsold. Only a sale reduces the purse.</li>
          <li><strong>Second round</strong>If squad slots remain, the auctioneer can choose unsold players or end the auction. Only selected players return at their original base price. Teams keep their players and remaining purse.</li>
        </ol>
      </article>}
      {selected==='points' && <article>
        <h3>Fantasy points</h3>
        <p>{scoringNote}</p>
        {rules === undefined ? <p role="status">Loading scoring rules…</p> :
          rules === null ? <p role="alert">Scoring rules unavailable. <OriginButton onClick={()=>retry(n=>n+1)}>Retry</OriginButton></p> :
          !rules.length ? <p>No scoring rules have been set yet.</p> :
          <table aria-label="Fantasy points per action">
            <thead><tr><th scope="col">Performance</th><th scope="col">Points per action</th></tr></thead>
            <tbody>{rules.map(r=><tr key={r.key}><th scope="row">{r.label}</th>
              <td data-negative={r.points<0}>{r.points>0?'+':''}{r.points}</td></tr>)}</tbody>
          </table>}
        <p>Every player in your squad contributes points from published matches. The highest team total wins. Equal totals share the same rank.</p>
      </article>}
    </PointsWallet>
  </section>
}

