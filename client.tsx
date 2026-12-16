import { ConfirmAction } from './confirm-action'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { io, type Socket } from 'socket.io-client'
import { bidIncrements, bidTimer, squadFull, squadSize, holdsHighestBid, isLiveAuction, nextBid, type BidIncrement, type Room } from './auction'
import { FranchisePicker } from './franchise-picker'
import { AdminPanel, fantasyRequest, RoomStandings, Rules } from './fantasy-ui'
import type { ScoringRule } from './fantasy'
import { PlayerCard } from './game-ui'
import { TeamBadge } from './team-badge'
import '@fontsource-variable/sora'
import '@fontsource-variable/plus-jakarta-sans'
import './style.css'
import { Landing } from './landing'
import './royal.css'

type RoomSnapshot = Room & { serverTime?: number }
type Reply<T> = { data?: T; error?: string }
const money = (lakhs: number) => lakhs < 100 ? `₹${lakhs} L` : `₹${(lakhs / 100).toFixed(2)} Cr`
const initialCode = new URLSearchParams(location.search).get('room')?.trim().toUpperCase() ?? ''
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
    let syncing = false
    let restoring = false
    async function sync() {
      const code = activeRoom.current
      if (!code || syncing || !socket.connected) return
      if (!/^[A-Z0-9]{6}$/.test(code)) {
        clearRoom(code)
        restoring = false
        setError('Enter a valid six-character room code.')
        return
      }
      const connection = socket.id
      syncing = true
      try {
        const cached = latest.current?.snapshot
        const version = !restoring && cached?.code === code ? cached.version : -1
        const result = await send<{ removed?: boolean; snapshot?: RoomSnapshot; serverTime: number }>(
          'syncRoom', { code, version })
        if (socketRef.current !== socket || socket.id !== connection || activeRoom.current !== code) return
        if (result.removed) {
          clearRoom(code)
          setCode(code)
          setError('Join this room with your manager name to continue.')
        } else if (result.snapshot) {
          receive(result.snapshot, result.serverTime)
        }
        if (restoring && !result.removed) setError('')
        restoring = false
        setReady(true)
      } catch {
        if (socket.connected && socketRef.current === socket && activeRoom.current === code) {
          restoring = true
          setReady(false)
          setError('Restoring auction updates. Retrying automatically.')
        }
      } finally { syncing = false }
    }
    const refresh = () => {
      if (!document.hidden && (restoring || latest.current?.snapshot.phase !== 'complete')) void sync()
    }
    const timer = window.setInterval(refresh, 3000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    socket.on('connect', () => {
      setFantasyRevision(previous => previous + 1)
      restoring = Boolean(activeRoom.current)
      setReady(!restoring)
      setError('')
      if (restoring) void sync()
    })
    socket.on('disconnect', reason => {
      setReady(false)
      if (reason === 'io server disconnect') setSession(null)
    })
    socket.on('connect_error', err => setError(err.message))
    socket.on('snapshot', receive)
    socket.on('auction:complete', (finished: Room) => {
      setSaved(previous => previous?.map(item => item.code === finished.code ? finished : item))
    })
    socket.on('room:exited', (code: string) => clearRoom(code))
    socket.on('fantasy:updated', () => setFantasyRevision(previous => previous + 1))
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
      socket.disconnect()
      socketRef.current = null
      latest.current = undefined
    }
  }, [session?.id])

  async function send<T>(event: string, data: unknown) {
    const socket = socketRef.current
    if (!socket?.connected) throw new Error('Connecting to the auction server.')
    const reply: Reply<T> = await socket.timeout(8000).emitWithAck(event, data)
    if (reply.error) throw new Error(reply.error)
    return reply.data as T
  }

  const watchSaved = saved?.some(item => item.phase !== 'complete') ?? false
  useEffect(() => {
    if (!watchSaved || !ready) return
    let current = true
    const timer = window.setInterval(async () => {
      try {
        const rooms = await send<Room[]>('myTeams', {})
        if (current) setSaved(previous => previous && rooms.map(item => {
          const cached = previous.find(entry => entry.code === item.code)
          return cached && cached.version > item.version ? cached : item
        }))
      } catch { /* The next refresh retries an interrupted connection. */ }
    }, 8000)
    return () => { current = false; window.clearInterval(timer) }
  }, [watchSaved, ready])

  async function run(work: () => Promise<void>) {
    setPending(true)
    setError('')
    setNotice('')
    try { await work() }
    catch (err) { setError(errorText(err)) }
    finally { setPending(false) }
  }

  function open(snapshot: RoomSnapshot, manager = name) {
    const url = new URL(location.href)
    url.searchParams.set('room', snapshot.code)
    history.replaceState(null, '', url)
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
    if (socketRef.current?.connected) setReady(true)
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

  const hasSkipped = room?.skipped?.includes(uid) ?? false
  const committedBid = room ? holdsHighestBid(room, uid) : false
  const full = room && squadFull(room, member?.team)
  const participantCount = room ? Object.entries(room.members).filter(([, manager]) =>
    manager.team && !manager.exited && !squadFull(room, manager.team)).length : 0
  const skipCount = room?.skipped?.filter(id => !room.members[id]?.exited).length ?? 0
  const bidBlock = !ready ? 'Reconnecting to the auction.' :
    !seconds ? 'Bidding has closed for this lot.' :
    !myTeam ? 'Choose a franchise before bidding.' :
    full ? 'Your squad is full.' :
    hasSkipped ? 'You skipped this player.' :
    room?.bid && room.bid.team === member?.team ? 'Your franchise already leads.' :
    room && nextBid(room, bidIncrements[0]) > myTeam.purse ? 'Your remaining purse is too low for the next bid.' : ''

  function placeBid(increase?: BidIncrement) {
    if (!room) return
    action('bid', { version: room.version, id: crypto.randomUUID(), increase })
  }


  const [roomDialog, setRoomDialog] = useState<'create'|'join'|null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (session && roomDialog) dialogRef.current?.showModal()
  }, [session, roomDialog])

  function enterRoom(snapshot: RoomSnapshot) {
    open(snapshot)
    setRoomDialog(null)
    setHome(false)
    if (location.hash) history.replaceState(null, '', location.pathname + location.search)
  }
  const managerField = <label className="name">Manager name<input required minLength={2} maxLength={32} value={name} onChange={e => setName(e.target.value)}/></label>
  const createForm = <form onSubmit={e => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          void run(async () => enterRoom(await send<RoomSnapshot>('create', {
            manager: name, name: data.get('roomName'), limit: Number(data.get('limit')),
            squadLimit: Number(data.get('squadLimit')), budget: Number(data.get('budget')),
            bidSeconds: Number(data.get('bidSeconds'))
          })))
        }}>
          {roomDialog ? managerField : <h2>Create Room</h2>}
          <Rules rules={rules}/>
          <label>Room name<input name="roomName" minLength={2} maxLength={32} required/></label>
          <label>Franchises<input name="limit" type="number" min={2} max={10} defaultValue={2} required/></label>
          <label>Players per team<input name="squadLimit" type="number" min={squadSize.min} max={squadSize.max} defaultValue={squadSize.default} required/></label>
          <label>Starting purse in lakh<input name="budget" type="number" min={100} max={100000} defaultValue={12000} required/></label>
          <label>Bidding time per player (seconds)<input name="bidSeconds" type="number"
            min={bidTimer.min} max={bidTimer.max} defaultValue={bidTimer.default} required/></label>
          <button className="primary" disabled={pending || !ready || name.trim().length < 2}>Create room</button>
        </form>
  const joinForm = <form onSubmit={e => {
          e.preventDefault()
          void run(async () => enterRoom(await send<RoomSnapshot>('action', { type: 'join', code, name })))
        }}>
          {roomDialog ? managerField : <h2>Join Room</h2>}
          <label>Six-character room code<input id="join-code" maxLength={6} minLength={6} required value={code} onChange={e => setCode(e.target.value.toUpperCase())}/></label>
          <button className="primary" disabled={pending || !ready || name.trim().length < 2}>Join room</button>
        </form>
  const [home, setHome] = useState(location.hash === "#home")
  const [intent, setIntent] = useState('')
  useEffect(() => {
    if (intent !== 'dashboard' || !ready || !session || home) return
    let current = true
    send<Room[]>('myTeams', {}).then(teams => {
      if (!current) return
      setSaved(teams)
      setIntent('')
    }).catch(err => {
      if (current) setError(errorText(err))
    })
    return () => { current = false }
  }, [intent, ready, session, home])
  useEffect(() => {
    if (!session || !['create','join'].includes(intent) || room || adminPage) return
    const field = document.querySelector<HTMLInputElement>(intent === 'join' ? '#join-code' : '[name=roomName]')
    field?.focus()
    if (field) setIntent('')
  }, [session, intent, room])

  useEffect(() => {
    const change = () => setHome(location.hash === "#home")
    window.addEventListener("hashchange", change)
    return () => window.removeEventListener("hashchange", change)
  }, [])
  if (!loading && (!session || (home && !adminPage))) return <><Landing
    profile={session ? name || "Manager" : undefined} invite={!!initialCode} onStart={(mode) => {
    const choice = mode === 'create-only' ? 'create' : mode === 'join' ? 'join' : null
    setRoomDialog(choice)
    setError('')
    setRegistering(mode !== 'login')
    if (choice) {
      setHome(true)
      setIntent('')
      return
    }
    setHome(false)
    if (mode === 'dashboard') history.pushState(null, '', location.pathname + location.search)
    else if (location.hash) history.replaceState(null, '', location.pathname + location.search)
    if (session) {
      setSaved(undefined)
      if (mode !== 'dashboard' && room && !isLiveAuction(room)) clearRoom(room.code)
    }
    setIntent(mode)
  }}>
    <form id="account" onSubmit={authenticate}>
        {error && <p role="alert">{error}</p>}<h2>{registering ? 'Create your account' : 'Sign in'}</h2>
        <label>Email<input type="email" autoComplete="username" required maxLength={254}
          value={email} onChange={e => setEmail(e.target.value)}/></label>
        <label>Password<input type="password" autoComplete={registering ? 'new-password' : 'current-password'}
          required minLength={8} maxLength={128} value={password} onChange={e => setPassword(e.target.value)}/></label>
        <button className="primary" disabled={pending}>{registering ? 'Register' : 'Sign in'}</button>
        <button type="button" disabled={pending} onClick={() => { setRegistering(!registering); setError('') }}>
          {registering ? 'Already registered? Sign in' : 'Create an account'}
        </button>
      </form>
  </Landing>
  {session && roomDialog && <dialog ref={dialogRef} className="room-dialog" aria-labelledby="room-title"
    onCancel={e=>{if(pending)e.preventDefault()}}
    onClose={()=>{setRoomDialog(null);setError('')}}
    onClick={e=>{if(e.target===e.currentTarget && !pending) dialogRef.current?.close()}}>
    <div className="room-content">
      <div className="room-heading">
        <h2 id="room-title">{roomDialog==='create'?'Create Room':'Join Room'}</h2>
        <button type="button" disabled={pending} aria-label="Close" onClick={()=>dialogRef.current?.close()}>×</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {room && isLiveAuction(room) ? <p>Exit your live auction before entering another room.</p>
        : roomDialog==='create' ? createForm : joinForm}
    </div>
  </dialog>}
  </>

  const teamsHeading = <div className="teams-heading">
    <h1>My Teams</h1>
    <a className="game-link" href="/#home" onClick={() => window.scrollTo(0, 0)}>← Home</a>
  </div>
  return <main>
    {(!saved && intent !== 'dashboard') && <header className="masthead">
      <strong className="wordmark">CRIC<span>VERSE</span></strong>
      {session && <nav aria-label="Game navigation">
        <a className="game-link" href="/#home">Home</a>
        {adminPage ? <a className="game-link" href="/">Auction rooms</a> : <button onClick={() => {
          setIntent('')
          if (activeRoom.current) clearRoom(activeRoom.current)
          localStorage.removeItem('cricverse-room')
          setRoom(undefined)
          setSaved(undefined)
        }}>Rooms</button>}
        {!adminPage && <button disabled={!ready || pending} onClick={() => void run(async () => {
          setSaved(await send<Room[]>('myTeams', {}))
          setIntent('')
        })}>My Teams</button>}
        {session.admin && !adminPage && <a className="game-link" href="/admin">Admin Panel</a>}
        <button onClick={() => void run(async () => {
          await authRequest('logout', {})
          setSession(null)
          if (activeRoom.current) clearRoom(activeRoom.current)
          localStorage.removeItem('cricverse-room')
          setRegistering(false)
        })}>Sign out</button>
      </nav>}
    </header>}
    {error && <p className="message" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading ? <p className="session-loading" role="status">Restoring session…</p> : !session ? null : adminPage ? session.admin ? <AdminPanel/> : <p role="alert">Administrator access required.</p> : intent === 'dashboard' ? <section>
      {teamsHeading}
      {!error && <p role="status">{ready ? 'Loading teams…' : 'Connecting…'}</p>}
    </section> : saved ? <section>
      {teamsHeading}
      {saved.length === 0 && <p>Your rooms and squads will appear here.</p>}
      {saved.map(item => {
        const exited = Boolean(item.members[uid].exited && isLiveAuction(item))
        const team = item.members[uid].team
        const squad = team && item.teams[team]
        return <article className="panel" key={item.code}>
          <h2>{item.name} {team && <small>{team}</small>}</h2>
          <p>{item.phase === 'complete' ? 'Auction complete' : item.phase === 'waiting' ? 'Waiting lobby' : exited ? 'Exited · Results available after the auction' : 'Auction in progress'}</p>
          {squad && <><p>{money(squad.purse)} remaining</p><ul>{squad.squad.map(p => <li key={p.id}>{p.name} · {money(p.price)}</li>)}</ul></>}
          <button className={item.phase === 'complete' ? 'primary' : undefined} disabled={pending || !ready || exited} onClick={() => void run(async () =>
            open(await send<RoomSnapshot>('action', { type: 'join', code: item.code, name: item.members[uid].name }), item.members[uid].name)
          )}>{item.phase === 'complete' ? 'View Scoreboard' : exited ? 'Scoreboard pending' : 'Open room'}</button>
        </article>
      })}
    </section> : !room && activeRoom.current && !ready ? <p role="status">Restoring auction...</p> : !room ? <section>
      <div className="room-banner">
        <h1>Auction Rooms</h1>
      </div>
      {managerField}
      <div className="grid">{createForm}{joinForm}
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
        <ConfirmAction label="Exit Room" disabled={pending || !ready} onConfirm={() => exitRoom(room)}
          message={isLiveAuction(room) ? 'Leave the live auction? Your saved results will be available after it finishes.' : undefined}/>
        </div>
      </div>
      <Rules rules={rules}/>
      {room.phase === 'waiting' ? <section className="panel lobby">
        <h2>Waiting Lobby</h2>
        <p>{Object.keys(room.teams).length}/{room.limit} franchises · {room.squadLimit && <>{room.squadLimit} players per team · </>}{money(room.budget)} starting purse · {room.bidSeconds ?? bidTimer.default}s per player</p>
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
      </section> : room.phase !== 'complete' && <div className="grid auction">
        <section className="stage">
            <div className="auction-header"><p className="eyebrow">LOT {room.index + 1} / {room.pool.length}</p>
              <span className="live-state" data-live={room.phase === 'bidding'}>{room.bidSeconds ?? bidTimer.default}s per player · {room.phase === 'bidding' ? 'Live bidding' : 'Lot closed'}</span></div>
            {player && <PlayerCard key={player.id} player={player} rules={rules} revision={fantasyRevision}/>}
            {room.phase === 'bidding' ? <>
              <div className="bid-console">
                <div className="countdown" style={{backgroundImage: `radial-gradient(circle closest-side, white 85%, transparent 87%), conic-gradient(currentColor ${Math.min(100,100*seconds/(room.bidSeconds ?? bidTimer.default))}%, var(--elevated) 0)`}} data-urgent={seconds <= 3} aria-label={seconds + ' seconds remaining'}>
                  <span key={seconds}>{String(seconds).padStart(2, '0')}</span><small> seconds</small>
                </div>
                <div className="highest-bid" key={room.bid?.amount ?? 'open'}>
                  {room.bid ? <><span>Highest bid</span><strong>{money(room.bid.amount)}</strong><TeamBadge team={room.bid.team}/></>
                    : <span>Opening bid available</span>}
                </div>
              </div>
              {room.bid ? <div className="bid-options" role="group" aria-label="Raise the highest bid">
                {bidIncrements.map(increase => {
                  const total = nextBid(room, increase)
                  return <button key={increase} type="button" className="primary"
                    disabled={pending || Boolean(bidBlock) || !myTeam || total > myTeam.purse}
                    onClick={() => placeBid(increase)}>
                    <strong>+{money(increase)}</strong>
                    <span>Bid {money(total)}</span>
                  </button>
                })}
              </div> : <button type="button" className="primary bid" disabled={pending || Boolean(bidBlock)}
                onClick={() => placeBid()}>Bid {money(nextBid(room))}</button>}
              <div className="skip-controls">
                <button type="button" disabled={pending || !ready || !seconds || !myTeam || full || hasSkipped || committedBid}
                  onClick={() => action('skip', { lot: room.index })}>{hasSkipped ? 'Skipped' : 'Skip Player'}</button>
                <span role="status">{skipCount}/{participantCount} skipped{committedBid && ' · Your highest bid is committed'}</span>
              </div>
              {bidBlock && <p className="bid-status" role="status">{bidBlock}</p>}
            </> : <div className={'result ' + room.phase} role="status">
              <strong>{room.phase.toUpperCase()}</strong>
              {room.bid && <span><TeamBadge team={room.bid.team}/> {money(room.bid.amount)}</span>}
            </div>}
        </section>
        <section className="panel"><h2>Franchise Squads</h2>
          {myTeam && <div className="purse"><span>Your remaining purse</span><strong>{money(myTeam.purse)}</strong><progress aria-label="Remaining purse" value={myTeam.purse} max={room.budget}/></div>}
          {Object.entries(room.teams).map(([team, squad]) => <details key={team} open={team === member?.team || undefined}>
            <summary>{team} · {money(squad.purse)} left · {squad.squad.length}{room.squadLimit && <>/{room.squadLimit}</>} players</summary>
            <ul>{squad.squad.map(p => <li key={p.id}>{p.name} · {p.role} · {money(p.price)}</li>)}</ul>
          </details>)}
        </section>
      </div>}
      <RoomStandings key={room.code} code={room.code} complete={room.phase === 'complete'} revision={fantasyRevision + squadRevision + (room.phase === 'waiting' ? room.version : 0)} myTeam={member?.team}/>
    </>}
  </main>
}

const root = createRoot(document.getElementById('root')!)
root.render(<App/>)


