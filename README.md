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

During live bidding, Skip Player passes on that lot for the current manager. The manager who placed the highest bid cannot skip while it leads. A lot sells early when no eligible manager can outbid the leader, or closes unsold when everyone passes without a bid. Skips reset when the next lot opens.
