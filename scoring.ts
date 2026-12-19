import type {ScoringRule} from './fantasy'

// Inputs are per match. Use ratios of legal balls, never decimal cricket overs.
const value = (key:string) => "(p.stats->>'"+key+"')::numeric"
const runs=value('runs'), balls=value('balls_faced'), wickets=value('wickets')
const economy='(6 * '+value('runs_conceded')+' / nullif('+value('balls_bowled')+',0))'
const conditions:Record<string,string>={
  duck:runs+" = 0 and coalesce("+value('dismissed')+","+value('duck')+",0)=1",
  fifty:runs+' >= 50 and '+runs+' < 100',
  century:runs+' >= 100',
  sr_under_50:balls+' > 0 and 2 * '+runs+' < '+balls,
  sr_50_to_100:balls+' > 0 and 2 * '+runs+' >= '+balls+' and '+runs+' <= '+balls,
  strike_200:balls+' > 0 and '+runs+' >= 2 * '+balls,
  three_catches:value('catches')+' >= 3'
}
const extras:ScoringRule[]=[]
function add(key:string,label:string,points:number){
  extras.push({key,label,points})
}
function tiers(key:string,metric:string,min:string,bands:[number,number|null,number,string][]){
  for(const [from,to,points,label] of bands){
    const id=key+'_'+from
    conditions[id]=min+' and '+metric+' >= '+from+(to===null?'':' and '+metric+' < '+to)
    add(id,label,points)
  }
}
add('fifty','50 runs',10)
add('century','100 runs',16)
add('sr_under_50','Strike rate below 50',-10)
add('sr_50_to_100','Strike rate 50 to 100 inclusive',-5)
add('strike_200','Strike rate 200+ (once per match)',10)
add('wides','Wides',-1)
add('no_balls','No-balls',-2)
add('maidens','Maiden overs',12)
tiers('haul',wickets,'true',[
  [3,4,20,'3 wickets'],[4,5,25,'4 wickets'],[5,null,30,'5+ wickets']
])
tiers('economy',economy,value('balls_bowled')+' >= 12',[
  [0,5,6,'Economy below 5'],[5,6,4,'Economy 5 to below 6'],[6,7,2,'Economy 6 to below 7'],
  [10,11,-2,'Economy 10 to below 11'],[11,12,-4,'Economy 11 to below 12'],[12,null,-6,'Economy 12+']
])
add('three_catches','3+ catches (once per match)',20)

// Upgrade the original preset without mutating stored rules or overriding admin edits.
const original=['runs','sixes','fours','wickets','catches','stumpings','run_outs','duck']
const json=(v:unknown)=>"'"+JSON.stringify(v).replaceAll("'","''")+"'::jsonb"
export const retiredKeys=['bat_25','bat_50','bat_75','bat_100','strike_130','strike_150','strike_170','sr_50_to_99','bowled_lbw']
const replaced=[...retiredKeys,'fifty','century','strike_200','sr_under_50','sr_50_to_100','haul_3','haul_4','haul_5','three_catches']
const keys=(list:string[])=>list.map(key=>"'"+key+"'").join(',')
// Keep unrelated custom values and append only missing defaults during upgrades.
export const effectiveRules=`(case when
  (jsonb_array_length(s.rules)=8 and s.rules @> ${json(original.map(key=>({key})))})
  or exists (select 1 from jsonb_array_elements(s.rules) prior where prior->>'key' in (${keys(retiredKeys)}))
  then (select jsonb_agg(item order by n)
    from jsonb_array_elements(s.rules || ${json(extras)}) with ordinality as combined(item,n)
    where case when n <= jsonb_array_length(s.rules)
      then item->>'key' not in (${keys(replaced)})
      else item->>'key' in (${keys(replaced)}) or not (s.rules @> jsonb_build_array(jsonb_build_object('key',item->>'key')))
    end)
  else s.rules end)`
export const scoredStat='(case r.key '+Object.entries(conditions).map(([key,condition])=>
  "when '"+key+"' then case when "+condition+" then 1 else 0 end").join(' ')+
  ' else coalesce((p.stats->>r.key)::numeric,0) end) * r.points'
export const scoringRules='cross join public.fantasy_scoring s left join lateral jsonb_to_recordset('+
  effectiveRules+') as r(key text, points numeric) on true'
export function isDerived(key:string){return Object.hasOwn(conditions,key)}
export const scoringNote='Only the highest batting milestone and wicket haul count. Strike rate requires at least one ball faced. Rates above 100 and below 200 score zero. The catch bonus applies once. Economy requires 12 legal balls and earns no adjustment from 7 to below 10. A duck requires dismissal for zero. Run-outs do not count as bowling wickets.'
