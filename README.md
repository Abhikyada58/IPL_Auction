# CRICVERSE multiplayer auction

Register with an email and password to create or join invite-code rooms, select a franchise, bid live, and save your squad. PostgreSQL stores accounts, sessions, and auction state.

## Run locally

1. Run `schema.sql` in the Supabase SQL editor. Run `seed.sql` to load 48 fictional players into an empty player pool.
2. Copy `.env.example` to `.env` and enter the server-only PostgreSQL connection string. Use a direct connection or session pooler with TLS.
3. Run `npm ci`, `npm run build`, then `npm start`. Open **http://localhost:3000**.
4. Register a different email in each of two browser profiles. Create a two-franchise room in one profile and join using its invite code in the other. Select two different franchises, ready both accounts, and start as host. Bid and check **My Teams** for saved purchases and the remaining purse.

Email addresses are unique regardless of capitalization. Registration requires no email code. Older username-only accounts and their room history are retained, with no automatic email linking.

Choose 5–120 seconds per player when creating a room. The default is ten seconds. An accepted bid leaves at least five seconds on the clock. Prices and purses use integer lakh. The server runs as one Node instance, and the PostgreSQL deadline worker resumes persisted auctions on restart. Serve the game over HTTPS with `NODE_ENV=production` when deploying it for others.

`npm run typecheck` checks the client and server.


## Admin and scoring

Open `/admin` with an administrator account. An operator can grant access to an existing CRICVERSE account with a parameterized update of `public.cricverse_accounts.is_admin` by its exact email. Public registration always creates a regular account.

The player pool includes every active player when an auction starts. Removing a player archives them for future auctions and retains historical purchases and match stats. All room rankings use published matches and the current global scoring rules, including points from all players a franchise purchased. Rules changes and published corrections recalculate past points using the stored stats. Tied franchises share the same rank.

Player profiles support nationality and an optional HTTPS photograph URL in the Admin Panel. Live cards show statistics from published matches. Leaderboard arrows compare each franchise's current rank with its rank before the latest published match, ordered by match date.

During live bidding, Skip Player passes on that lot for the current manager. The manager who placed the highest bid cannot skip while it leads. A lot sells early when no eligible manager can outbid the leader, or closes unsold when everyone passes without a bid. The server automatically skips a team when the minimum opening or next bid exceeds its remaining purse. A team can bid its exact balance. Skips reset when the next lot opens.

During bidding, **Key Players** lists upcoming picks in a stable shuffle for each room. The current lot and squad members are excluded. The [60-player shortlist](Key-Players.csv) combines name recognition with IPL 2024-26 performances from [Cricsheet](https://cricsheet.org/downloads/ipl_json.zip) under [ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/). Stats exclude super overs. Ben Stokes is a name-recognition pick without a record in this dataset. Filter by role or choose Overseas only to see players from outside India.

After Round 1, if squad slots remain, the auctioneer can search and select unsold players for Round 2 or end the auction. Only selected players return, in their original order and at their original base prices.

### Import scores

Sign in as an administrator and open /admin > Import scores. Download the template
and player IDs from the dashboard. Upload one complete match per JSON file (up
to 80 players and 500 KB). Use playerId or a unique active player name. If both
are present they must match. Example with a name from your player list:

```json
{
  "title": "Team A vs Team B",
  "playedOn": "2027-04-01",
  "performances": [
    {"name": "Player name", "stats": {"runs": 50, "balls_faced": 32, "fours": 5, "sixes": 2, "dismissed": 1}}
  ]
}
```

Supply non-negative integer counts. Use dismissed 1 for out and 0 for not out.
Other inputs include wickets, balls_bowled, runs_conceded, maidens, wides,
no_balls, catches, stumpings and run_outs. Bonuses are calculated automatically.
Review the preview and select Publish points. For corrections use the same title
and date, include every original player and review Replace match scores.
Omitted statistics on a player are cleared. Published scores apply across rooms.

To enable Fetch scorecard, configure CRICKETDATA_API_KEY and CRICKETDATA_SERIES_ID
on the server and restart or redeploy. Enter a CricketData match UUID in the
dashboard. The key stays on the server. Dashboard publishing counts as a manual
edit and stops the optional worker from overwriting that match.

## T20 fantasy scoring and optional live feed

The base preset expands to 26 rules at read time. Saving the rules
in Admin stores the expanded list. The values are house rules, not an official
IPL formula. Stat counts are per player per match. Use legal balls, not decimal
overs. A batting milestone, wicket haul, strike rate and economy each use a
single band. The homepage and room rules show the point amounts. As before,
published match scores count across rooms for every player on a roster.

### One-time setup

1. Get a CricketData subscription with live IPL coverage and access to
   [Series Info and Match Scorecard](https://cricketdata.org/python-code-samples/).
   Verify latency, redistribution rights and quota with the provider. Use the
   actual IPL season UUID from their series directory. The worker trusts that
   selection. Do not enter an individual match ID or an auction room code.
2. Use a trusted Node worker with this repo and npm ci. Provide DATABASE_URL,
   CRICKETDATA_API_KEY and CRICKETDATA_SERIES_ID as private environment variables.
   The local command also reads .env. Never prefix secrets with VITE_.
3. For existing databases apply just this additive statement before enabling
   publication. Fresh schema.sql installations include it.

   ```sql
   alter table public.fantasy_matches add column if not exists feed_revision integer;
   ```

4. During a match, run npm run fantasy:sync without flags. It reads the
   schedule and checks active scorecards against the player pool without writes.
   Compare the raw provider data and point totals with a real match before
   enabling automatic publication. To resolve unmatched or ambiguous names set
   CRICKETDATA_PLAYER_MAP to a JSON object mapping provider player IDs to local
   auction_players.id strings. Exact normalized names are used otherwise.
5. Run npm run fantasy:sync -- --watch --publish as a supervised, always-on
   process separate from the web service. Stop it to pause imports. Alternatively
   schedule npm run fantasy:sync -- --publish once per minute on a trusted host.
   Use only one scheduler. Deploying the website alone does not run the worker.

### Operations

Watch mode checks the series every 30 minutes and polls each scorecard about
once a minute for six hours after the scheduled start (up to about 360 requests
per game plus schedule calls). It uses the scheduled date in India. Check worker
logs for delayed, incomplete or unmatched data. A match outside that window,
a super over, an abandoned match or a provider correction after the window needs
admin review. Unpublishing or editing an imported match in Admin pauses further
imports for it. The importer skips a new match when an existing manual match
shares its date. Avoid importing the same event manually under another ID.
Live points are provisional. Room standings refresh every minute while visible.
The source is a scorecard, not ball-by-ball tracking. No inferred dot-ball,
playing XI or direct-hit bonuses are awarded.
