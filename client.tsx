import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { io, type Socket } from 'socket.io-client'
import { bidTimer, isLiveAuction, nextBid, type Room } from './auction'
import { FranchisePicker } from './franchise-picker'
import { AdminPanel, fantasyRequest, RoomStandings, Rules } from './fantasy-ui'
import type { ScoringRule } from './fantasy'
import { PlayerCard } from './game-ui'
import { TeamBadge } from './team-badge'
import './style.css'

type RoomSnapshot = Room & { serverTime?: number }
type Reply<T> = { data?: T; error?: string }
const money = (lakhs: number) => lakhs < 100 ? `₹${lakhs} L` : `₹${(lakhs / 100).toFixed(2)} Cr`
const initialCode = new URLSearchParams(location.search).get('room') ?? ''
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.'

type User = { id: string; admin?: boolean }
const adminPage = location.pathname === "/admin"

async function authRequest(mode: string, body?: object): Promise<{ user: User | null }> {
  const response = await fetch('/api/auth/' + mode, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : undefined)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Account service unavailable.')
  return result
}

function App() {
  const [session, setSession] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [registering, setRegistering] = useState(true)
  const [name, setName] = useState(localStorage.getItem('cricverse-name') ?? '')
  const [code, setCode] = useState(initialCode)
  const [room, setRoom] = useState<Room>()
  const [saved, setSaved] = useState<Room[]>()
  const [rules, setRules] = useState<ScoringRule[]>([])
  const [fantasyRevision, setFantasyRevision] = useState(0)
  const [squadRevision, setSquadRevision] = useState(0)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const [now, setNow] = useState(() => performance.now())
  const socketRef = useRef<Socket | null>(null)
  const activeRoom = useRef(initialCode || localStorage.getItem('cricverse-room') || '')
  const nameRef = useRef(name)
  const localDeadline = useRef<number | null>(null)
  const latest = useRef<{ snapshot: RoomSnapshot; receivedAt: number } | undefined>(undefined)

  useEffect(() => {
    authRequest('session').then(({ user }) => setSession(user))
      .catch(err => setError(errorText(err))).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 100)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (adminPage || !session) return
    let current = true
    fantasyRequest<ScoringRule[]>('/rules').then(data => {
      if (current) setRules(data)
    }).catch(error => { if (current) setError(errorText(error)) })
    return () => { current = false }
  }, [fantasyRevision, session?.id])

  function receive(snapshot: RoomSnapshot, serverTime = snapshot.serverTime, receivedAt = performance.now()) {
    const current = latest.current
    if (current?.snapshot.code === snapshot.code && (
      current.snapshot.version > snapshot.version ||
      (current.snapshot.version === snapshot.version && (current.snapshot.serverTime ?? 0) > (serverTime ?? 0))
    )) return
    latest.current = { snapshot: { ...snapshot, serverTime }, receivedAt }
    if (snapshot.code !== activeRoom.current) return
    if (snapshot.phase === 'sold' && (current?.snapshot.code !== snapshot.code || current.snapshot.version !== snapshot.version)) {
      setSquadRevision(previous => previous + 1)
    }
    localDeadline.current = snapshot.deadline !== null && serverTime !== undefined
      ? receivedAt + Math.max(0, snapshot.deadline - serverTime)
      : null
    setNow(performance.now())
    setRoom(snapshot)
  }

  useEffect(() => {
    setReady(false)
    if (!session || adminPage) {
      setRoom(undefined)
      setSaved(undefined)
      return
    }
    const socket = io()
    socketRef.current = socket
    socket.on('connect', () => {
      setFantasyRevision(previous => previous + 1)
      setReady(true)
      setError('')
      if (activeRoom.current && nameRef.current.trim().length >= 2) {
        socket.timeout(8000).emit('action', {
          type: 'join', code: activeRoom.current, name: nameRef.current
        }, (timeout: Error | null, reply?: Reply<RoomSnapshot>) => {
          if (reply?.data) receive(reply.data)
          else setError(reply?.error ?? timeout?.message ?? 'Could not restore room.')
        })
      }
    })
    socket.on('disconnect', reason => {
      setReady(false)
      if (reason === 'io server disconnect') setSession(null)
    })
    socket.on('connect_error', err => setError(err.message))
    socket.on('snapshot', receive)
    socket.on('room:exited', (code: string) => clearRoom(code))
    socket.on('fantasy:updated', () => setFantasyRevision(previous => previous + 1))
    return () => { socket.disconnect(); socketRef.current = null }
  }, [session?.id])

  async function send<T>(event: string, data: unknown) {
    const socket = socketRef.current
    if (!socket?.connected) throw new Error('Connecting to the auction server.')
    const reply: Reply<T> = await socket.timeout(8000).emitWithAck(event, data)
    if (reply.error) throw new Error(reply.error)
    return reply.data as T
  }

  async function run(work: () => Promise<void>) {
    setPending(true)
    setError('')
    setNotice('')
    try { await work() }
    catch (err) { setError(errorText(err)) }
    finally { setPending(false) }
  }

  function open(snapshot: RoomSnapshot, manager = name) {
    activeRoom.current = snapshot.code
    nameRef.current = manager.trim()
    localStorage.setItem('cricverse-room', snapshot.code)
    setName(nameRef.current)
    localStorage.setItem('cricverse-name', nameRef.current)
    setSaved(undefined)
    const cached = latest.current
    if (cached?.snapshot.code === snapshot.code && (cached.snapshot.version > snapshot.version ||
      (cached.snapshot.version === snapshot.version && (cached.snapshot.serverTime ?? 0) > (snapshot.serverTime ?? 0)))) {
      receive(cached.snapshot, cached.snapshot.serverTime, cached.receivedAt)
    } else receive(snapshot)
  }

  function clearRoom(code: string) {
    if (latest.current?.snapshot.code === code) latest.current = undefined
    setSaved(previous => previous?.some(item => item.code === code) ? undefined : previous)
    if (activeRoom.current !== code) return
    activeRoom.current = ''
    localStorage.removeItem('cricverse-room')
    const url = new URL(location.href)
    if (url.searchParams.get('room')?.toUpperCase() === code) {
      url.searchParams.delete('room')
      history.replaceState(null, '', url)
    }
    setCode('')
    setRoom(undefined)
  }

  function exitRoom(snapshot: Room) {
    if (isLiveAuction(snapshot) && !confirm('Exit this auction? You can see your saved results after it finishes.')) return
    void run(async () => {
      await send<{ code: string }>('action', { type: 'exit', code: snapshot.code })
      clearRoom(snapshot.code)
      setNotice('You exited the room.')
    })
  }

  function action(type: string, extra = {}) {
    if (room) void run(async () => receive(await send<RoomSnapshot>('action', { type, code: room.code, ...extra })))
  }

  function authenticate(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const { user } = await authRequest(registering ? 'register' : 'login', { email, password })
      setPassword('')
      setSession(user)
    })
  }

  const uid = session?.id ?? ''
  const member = room?.members[uid]
  const myTeam = member?.team && room?.teams[member.team]
  const player = room?.pool[room.index]
  const seconds = Math.max(0, Math.ceil(((localDeadline.current ?? now) - now) / 1000))

  const bidBlock = !ready ? 'Reconnecting to the auction.' :
    !seconds ? 'Bidding has closed for this lot.' :
    !myTeam ? 'Choose a franchise before bidding.' :
    room?.bid && room.bid.team === member?.team ? 'Your franchise already leads.' :
    room && nextBid(room) > myTeam.purse ? 'Your remaining purse is too low for the next bid.' : ''

  return <main className={!session && !loading ? "landing" : undefined}>
    <header className="masthead">
      <strong className="wordmark">CRIC<span>VERSE</span></strong>
      {!session && !loading && <a className="game-link" href="#account">Play now</a>}
      {session && <nav aria-label="Game navigation">
        {adminPage ? <a className="game-link" href="/">Auction rooms</a> : <button onClick={() => {
          activeRoom.current = ''
          localStorage.removeItem('cricverse-room')
          setRoom(undefined)
          setSaved(undefined)
        }}>Rooms</button>}
        {!adminPage && <button disabled={!ready || pending} onClick={() => void run(async () => setSaved(await send<Room[]>('myTeams', {})))}>My Teams</button>}
        {session.admin && !adminPage && <a className="game-link" href="/admin">Admin Panel</a>}
        <button onClick={() => void run(async () => {
          await authRequest('logout', {})
          setSession(null)
          activeRoom.current = ''
          localStorage.removeItem('cricverse-room')
          setRegistering(false)
        })}>Sign out</button>
      </nav>}
    </header>
    {error && <p className="message" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading ? <p>Restoring session…</p> : !session ? <section className="hero">
      <div className="game-cover">
        <div className="cover-title">
          <h1>Own the team. Rule the auction.</h1>
        </div>
        <img src="/ipl-franchise-poster.webp" width={1450} height={967} alt="All ten IPL franchises: CSK, MI, RCB, GT, KKR, RR, SRH, DC, PBKS, and LSG." fetchPriority="high"/>
      </div>
      <form id="account" onSubmit={authenticate}>
        <h2>{registering ? 'Create your account' : 'Sign in'}</h2>
        <label>Email<input type="email" autoComplete="username" required maxLength={254}
          value={email} onChange={e => setEmail(e.target.value)}/></label>
        <label>Password<input type="password" autoComplete={registering ? 'new-password' : 'current-password'}
          required minLength={8} maxLength={128} value={password} onChange={e => setPassword(e.target.value)}/></label>
        <button className="primary" disabled={pending}>{registering ? 'Register' : 'Sign in'}</button>
        <button type="button" disabled={pending} onClick={() => { setRegistering(!registering); setError('') }}>
          {registering ? 'Already registered? Sign in' : 'Create an account'}
        </button>
      </form>
    </section> : adminPage ? session.admin ? <AdminPanel/> : <p role="alert">Administrator access required.</p> : saved ? <section>
      <h1>My Teams</h1>
      {saved.length === 0 && <p>Your rooms and squads will appear here.</p>}
      {saved.map(item => {
        const exited = Boolean(item.members[uid].exited && isLiveAuction(item))
        const team = item.members[uid].team
        const squad = team && item.teams[team]
        return <article className="panel" key={item.code}>
          <h2>{item.name} {team && <small>{team}</small>}</h2>
          <p>{item.phase === 'complete' ? 'Auction complete' : item.phase === 'waiting' ? 'Waiting lobby' : exited ? 'Exited · Results available after the auction' : 'Auction in progress'}</p>
          {squad && <><p>{money(squad.purse)} remaining</p><ul>{squad.squad.map(p => <li key={p.id}>{p.name} · {money(p.price)}</li>)}</ul></>}
          <button disabled={pending || !ready || exited} onClick={() => void run(async () =>
            open(await send<RoomSnapshot>('action', { type: 'join', code: item.code, name: item.members[uid].name }), item.members[uid].name)
          )}>Open room</button>
        </article>
      })}
    </section> : !room ? <section>
      <div className="room-banner">
        <h1>Auction Rooms</h1>
      </div>
      <label className="name">Manager name<input required minLength={2} maxLength={32} value={name} onChange={e => setName(e.target.value)}/></label>
      <div className="grid">
        <form onSubmit={e => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          void run(async () => open(await send<RoomSnapshot>('create', {
            manager: name, name: data.get('roomName'), limit: Number(data.get('limit')),
            capacity: Number(data.get('capacity')), budget: Number(data.get('budget')),
            bidSeconds: Number(data.get('bidSeconds'))
          })))
        }}>
          <h2>Create Room</h2>
          <Rules rules={rules}/>
          <label>Room name<input name="roomName" minLength={2} maxLength={32} required/></label>
          <label>Franchises<input name="limit" type="number" min={2} max={10} defaultValue={2} required/></label>
          <label>Managers per franchise<input name="capacity" type="number" min={1} max={5} defaultValue={1} required/></label>
          <label>Starting purse in lakh<input name="budget" type="number" min={100} max={100000} defaultValue={12000} required/></label>
          <label>Bidding time per player (seconds)<input name="bidSeconds" type="number"
            min={bidTimer.min} max={bidTimer.max} defaultValue={bidTimer.default} required/></label>
          <button className="primary" disabled={pending || !ready || name.trim().length < 2}>Create room</button>
        </form>
        <form onSubmit={e => {
          e.preventDefault()
          void run(async () => open(await send<RoomSnapshot>('action', { type: 'join', code, name })))
        }}>
          <h2>Join Room</h2>
          <label>Six-character room code<input maxLength={6} minLength={6} required value={code} onChange={e => setCode(e.target.value.toUpperCase())}/></label>
          <button className="primary" disabled={pending || !ready || name.trim().length < 2}>Join room</button>
        </form>
      </div>
    </section> : <>
      <div className="roomline">
        <div><h1>{room.name}</h1><p>{ready ? 'Connected' : 'Reconnecting…'} · Room {room.code}</p></div>
        <div className="controls">
        <button onClick={() => void run(async () => {
          const invite = new URL(location.origin)
          invite.searchParams.set('room', room.code)
          await navigator.clipboard.writeText(invite.href)
          setNotice('Invite link copied.')
        })}>Copy invite</button>
        <button className="exit-room" disabled={pending || !ready} onClick={() => exitRoom(room)}>Exit Room</button>
        </div>
      </div>
      <Rules rules={rules}/>
      {room.phase === 'waiting' ? <section className="panel lobby">
        <h2>Waiting Lobby</h2>
        <p>{Object.keys(room.teams).length}/{room.limit} franchises · {money(room.budget)} starting purse · {room.bidSeconds ?? bidTimer.default}s per player</p>
        <FranchisePicker room={room} userId={uid} disabled={pending || !ready}
          onSelect={team => action('team', { team })}/>
        <ul className="roster">{Object.entries(room.members).map(([id, m]) => <li key={id}>
          {m.team ? <TeamBadge team={m.team}/> : <span className="manager-avatar" aria-hidden="true">{m.name.charAt(0).toUpperCase()}</span>}
          <div><strong>{m.name}</strong><small>{m.team ?? 'Selecting franchise'}{room.host === id ? ' · Host' :
            m.team && room.teams[m.team]?.captain === id ? ' · Captain' : ''}</small></div>
          <span className="ready-state" data-ready={m.ready}>{m.ready ? 'Ready' : 'Not ready'}</span>
        </li>)}</ul>
        <div className="controls">
          <button disabled={!member?.team || pending || !ready} onClick={() => action('ready', { ready: !member?.ready })}>{member?.ready ? 'Undo ready' : 'Ready up'}</button>
          {room.host === uid && <button className="primary" disabled={pending || !ready ||
            Object.keys(room.teams).length !== room.limit || Object.values(room.members).some(m => !m.ready || !m.team)} onClick={() => action('start')}>Start Auction</button>}
        </div>
      </section> : <div className="grid auction">
        <section className="stage">
          {room.phase === 'complete' ? <h2>Auction Complete</h2> : <>
            <div className="auction-header"><p className="eyebrow">LOT {room.index + 1} / {room.pool.length}</p>
              <span className="live-state">{room.bidSeconds ?? bidTimer.default}s per player · {room.phase === 'bidding' ? 'Live bidding' : 'Lot closed'}</span></div>
            {player && <PlayerCard key={player.id} player={player} rules={rules} revision={fantasyRevision}/>}
            {room.phase === 'bidding' ? <>
              <div className="bid-console">
                <div className="countdown" data-urgent={seconds <= 3} aria-label={seconds + ' seconds remaining'}>
                  <span key={seconds}>{String(seconds).padStart(2, '0')}</span><small> seconds</small>
                </div>
                <div className="highest-bid" key={room.bid?.amount ?? 'open'}>
                  {room.bid ? <><span>Highest bid</span><strong>{money(room.bid.amount)}</strong><TeamBadge team={room.bid.team}/></>
                    : <span>Opening bid available</span>}
                </div>
              </div>
              <button className="primary bid" disabled={pending || Boolean(bidBlock)}
                onClick={() => action('bid', { version: room.version, id: crypto.randomUUID() })}>Bid {money(nextBid(room))}</button>
              {bidBlock && <p className="bid-status" role="status">{bidBlock}</p>}
            </> : <div className={'result ' + room.phase} role="status">
              <strong>{room.phase.toUpperCase()}</strong>
              {room.bid && <span><TeamBadge team={room.bid.team}/> {money(room.bid.amount)}</span>}
            </div>}
          </>}
        </section>
        <section className="panel"><h2>Franchise Squads</h2>
          {myTeam && <div className="purse"><span>Your remaining purse</span><strong>{money(myTeam.purse)}</strong></div>}
          {Object.entries(room.teams).map(([team, squad]) => <details key={team} open={team === member?.team || undefined}>
            <summary>{team} · {money(squad.purse)} left · {squad.squad.length} players</summary>
            <ul>{squad.squad.map(p => <li key={p.id}>{p.name} · {p.role} · {money(p.price)}</li>)}</ul>
          </details>)}
        </section>
      </div>}
      <RoomStandings key={room.code} code={room.code} revision={fantasyRevision + squadRevision + (room.phase === 'waiting' ? room.version : 0)} myTeam={member?.team}/>
    </>}
  </main>
}

const root = createRoot(document.getElementById('root')!)
root.render(<App/>)

