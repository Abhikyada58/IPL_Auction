import { KeyPlayersPanel } from './key-players-panel'
import { JerseyAvatar } from './jersey-avatar'
import { LiveMatches, type LiveMatch } from './live-matches'
import { ThemeToggle } from './components/ui/theme-toggle'
import { OriginButton } from './components/ui/origin-button'
import { BrowserRouter, Link, Navigate, Route, useLocation, useNavigate, useParams } from 'react-router-dom'
import { PageTransition } from './page-transition'
import { LoadingIndicator, Modal, Toast, ConfirmAction } from './confirm-action'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { io, type Socket } from 'socket.io-client'
import { unsoldLots, formatIncrement, bidIncrements, bidTimer, squadFull, squadSize, holdsHighestBid, inLobby, lobbyReady, isLiveAuction, nextBid, type BidIncrement, type Room } from './auction'
import { FranchisePicker } from './franchise-picker'
import { AdminPanel, fantasyRequest, RoomStandings, Rules } from './fantasy-ui'
import { groupByRole } from './squad-roles'
import type { ScoringRule } from './fantasy'
import { PlayerCard } from './game-ui'
import { LotReveal } from './lot-reveal'
import { TeamBadge } from './team-badge'
import '@fontsource-variable/sora'
import '@fontsource-variable/plus-jakarta-sans'
import './style.css'
import { breakIce } from './account-ice'
import { Landing } from './landing'
import './royal.css'
import './teams.css'
import './theme.css'
import './auction-lobby.css'
import './jersey-theme.css'
import { franchises } from './auction'
import { LobbyBatter } from './lobby-batter'
import { enterLobby } from './lobby-intro'
import { inviteUrl } from './room-invite'

const roomCodePattern = /^[A-Z0-9]{6}$/
const invalidCodeMessage = 'Invalid room code. Enter six letters or digits.'

type RoomSnapshot = Room & { serverTime?: number }
type Reply<T> = { data?: T; error?: string }
const money = (lakhs: number) => lakhs < 100 ? `₹${lakhs} L` : `₹${(lakhs / 100).toFixed(2)} Cr`
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.'

type User = { avatar?:string|null; id: string; admin?: boolean }

async function authRequest(mode: string, body?: object): Promise<{ user: User | null }> {
  const response = await fetch('/api/auth/' + mode, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : undefined)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Account service unavailable.')
  return result
}

function SquadRoles({players}: {players: import('./auction').Purchase[]}) {
  const groups = groupByRole(players)
  return <div className="squad-roles">
    {Object.entries(groups).map(([label, picks]) =>
      (label !== 'Other' || picks.length > 0) && <div key={label}>
        <h3>{label} <span>{picks.length}</span></h3>
        {picks.length > 0 && <ul>{picks.map(p => <li key={p.id}>
          <span>{p.name}{label === 'Other' && ' · ' + p.role}</span>
          <strong>{money(p.price)}</strong>
        </li>)}</ul>}
      </div>)}
  </div>
}

function UnsoldPicker({room, disabled, submit}: {
  room: Room; disabled: boolean; submit: (lots: number[]) => void
}) {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const lots = unsoldLots(room)
  const matches = lots.filter(lot => {
    const {name, role} = room.pool[lot]
    return (name+' '+role).toLowerCase().includes(search.trim().toLowerCase())
  })
  return <div className="unsold-picker">
    <p className="eyebrow">Round 1 complete</p>
    <h2>Choose unsold players</h2>
    <p>Only selected players return for Round 2 at their original base price.</p>
    <input type="search" aria-label="Search unsold players" placeholder="Search by name or role"
      value={search} onChange={e=>setSearch(e.target.value)}/>
    <strong>{selected.length} of {lots.length} selected</strong>
    <div className="unsold-list">
      {!matches.length && <p>No matching players.</p>}
      {matches.map(lot => {
        const player = room.pool[lot]
        return <label key={lot}>
          <input type="checkbox" checked={selected.includes(lot)} disabled={disabled}
            onChange={e=>setSelected(e.target.checked ? [...selected,lot] : selected.filter(i=>i!==lot))}/>
          <span>{player.name}<small>{player.role}</small></span>
          <strong>{money(player.base)}</strong>
        </label>
      })}
    </div>
    <div className="controls">
      <OriginButton className="unsold-start" disabled={disabled || !selected.length}
        onClick={()=>submit(selected)}>Start Round 2 ({selected.length})</OriginButton>
      <ConfirmAction label="End Auction" disabled={disabled} onConfirm={()=>submit([])}
        message="End the auction without bringing back any unsold players?"/>
    </div>
  </div>
}

function LotResults({room}: {room:Room}) {
  const count = room.index + Number(room.phase === 'sold' || room.phase === 'unsold')
  const sales = new Map<string,string>()
  for (const [team, squad] of Object.entries(room.teams)) {
    const name = room.members[squad.captain]?.teamName || team
    for (const player of squad.squad) sales.set(player.id, name+' · '+money(player.price))
  }
  return <details className="lot-results">
    <summary>Lot results ({count})</summary>
    <ul>{room.pool.slice(0,count).reverse().map(player =>
      <li key={player.id}>{player.name} · {sales.get(player.id) ?? 'Unsold'}</li>
    )}</ul>
  </details>
}

function App() {
  const navigate = useNavigate()
  const { pathname: rawPath, search, state } = useLocation()
  const pathname = rawPath.replace(/\/+$/, '') || '/'
  const { teamId } = useParams()
  const routeCode = teamId?.toUpperCase() ?? ''
  const validCode = roomCodePattern.test(routeCode)
  const adminPage = pathname === '/admin'
  const dashboard = pathname === '/teams'
  const livePage = pathname === '/teams/live'
  const registering = pathname === '/signup'
  const invite = new URLSearchParams(search).get('room')?.trim().toUpperCase() ?? ''
  const [revision, refreshTeams] = useState(0)
  const [session, setSession] = useState<User | null>(null)
  useLayoutEffect(()=>{
    const root=document.documentElement
    const jersey=franchises.find(team=>team===session?.avatar)
    if(jersey)root.dataset.jersey=jersey
    else delete root.dataset.jersey
    return ()=>{delete root.dataset.jersey}
  },[session?.avatar])
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [recovery,setRecovery] = useState<'request'|'verify'|'done'>()
  useEffect(()=>{setRecovery(undefined)},[pathname])
  const [password, setPassword] = useState('')
  const [name, setName] = useState(localStorage.getItem('cricverse-name') ?? '')
  const [code, setCode] = useState(invite)
  const [room, setRoom] = useState<Room>()
  const [saved, setSaved] = useState<Room[]>()
  const [rules, setRules] = useState<ScoringRule[]>([])
  const [fantasyRevision, setFantasyRevision] = useState(0)
  const [squadRevision, setSquadRevision] = useState(0)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const listEpoch = useRef(0)
  const deletion = useRef('')
  const [deleting,setDeleting] = useState('')
  const [deleteError,setDeleteError] = useState('')
  const [notice, setNotice] = useState('')
  const [placing, setPlacing] = useState<number>()
  const [pending, setPending] = useState(false)
  const [now, setNow] = useState(() => performance.now())
  const loggingOut = useRef(false)
  const socketRef = useRef<Socket | null>(null)
  const activeRoom = useRef('')
  const refreshRoom = useRef<(() => void) | null>(null)
  const opening = useRef('')
  const pendingSnapshots = useRef(new Map<string, RoomSnapshot>())
  const nameRef = useRef(name)
  const clock = useRef<{ offset: number; delay: number } | undefined>(undefined)
  const localDeadline = useRef<number | null>(null)
  const latest = useRef<{ snapshot: RoomSnapshot; receivedAt: number } | undefined>(undefined)

  useEffect(() => {
    authRequest('session').then(({ user }) => setSession(user))
      .catch(err => setError(errorText(err))).finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (room?.phase !== 'bidding' || localDeadline.current == null) return
    // Render the next second boundary from the absolute deadline. Never decrement a local counter.
    let timer: number
    const paint = () => {
      const time = performance.now()
      setNow(time)
      const left = (localDeadline.current ?? time) - time
      if (left > 0) timer = window.setTimeout(paint, (left % 1000 || 1000) + 1)
    }
    paint()
    document.addEventListener('visibilitychange',paintOnce)
    function paintOnce() { clearTimeout(timer); paint() }
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange',paintOnce) }
  }, [room])

  useEffect(() => {
    if (!session) return
    let current = true
    fantasyRequest<ScoringRule[]>('/rules').then(data => {
      if (current) setRules(data)
    }).catch(error => { if (current) setError(errorText(error)) })
    return () => { current = false }
  }, [fantasyRevision, session?.id])

  function receive(snapshot: RoomSnapshot, serverTime = snapshot.serverTime, receivedAt = performance.now()) {
    if (snapshot.code !== activeRoom.current) return
    const current = latest.current
    if (current?.snapshot.code === snapshot.code && (
      current.snapshot.version > snapshot.version ||
      (current.snapshot.version === snapshot.version && (current.snapshot.serverTime ?? 0) > (serverTime ?? 0))
    )) return
    latest.current = { snapshot: { ...snapshot, serverTime }, receivedAt }
    if (snapshot.phase === 'sold' && (current?.snapshot.code !== snapshot.code || current.snapshot.version !== snapshot.version)) {
      setSquadRevision(previous => previous + 1)
    }
    const end = snapshot.phase === 'bidding' && snapshot.deadline !== null && serverTime !== undefined
      ? Math.min(snapshot.deadline - (clock.current?.offset ?? (serverTime - receivedAt)),
          receivedAt + (snapshot.bidSeconds ?? bidTimer.default)*1000)
      : null
    const unchanged = current?.snapshot.code === snapshot.code && current.snapshot.index === snapshot.index &&
      current.snapshot.phase === 'bidding' && current.snapshot.deadline === snapshot.deadline
    localDeadline.current = unchanged && end !== null && localDeadline.current !== null
      ? Math.min(localDeadline.current,end) : end
    setNow(performance.now())
    setRoom(snapshot)
  }

  useEffect(() => {
    setReady(false)
    if (!session) {
      setRoom(undefined)
      setSaved(undefined)
      return
    }
    const accountId = session.id
    const socket = io(import.meta.env.PROD ? { transports: ['websocket'] } : {})
    socketRef.current = socket
    let syncing: string | undefined
    let restoring = false
    async function sync() {
      const code = activeRoom.current
      if (!code || syncing === socket.id || !socket.connected) return
      if (!/^[A-Z0-9]{6}$/.test(code)) {
        clearRoom(code)
        restoring = false
        setError('Enter a valid six-character room code.')
        return
      }
      const connection = socket.id
      syncing = connection
      const sent = performance.now()
      try {
        const cached = latest.current?.snapshot
        const version = !restoring && cached?.code === code ? cached.version : -1
        const result = await send<{ obsolete?: boolean; removed?: boolean; snapshot?: RoomSnapshot; serverTime: number }>(
          'syncRoom', { code, version, restore: restoring })
        if (socketRef.current !== socket || socket.id !== connection || activeRoom.current !== code) return
        if (result.obsolete) return
        const delay = performance.now() - sent
        if (!result.removed && (!clock.current || delay <= clock.current.delay)) {
          const offset = result.serverTime - sent - delay / 2
          clock.current = { offset, delay }
          const current = latest.current?.snapshot
          if (current?.code === code && current.deadline != null && localDeadline.current !== null)
            localDeadline.current = Math.min(localDeadline.current,current.deadline - offset)
        }
        if (result.removed) {
          clearRoom(code)
          setCode(code)
          setError('Room not found or membership unavailable. Check the room code and join again.')
        } else if (result.snapshot) {
          if (restoring && result.snapshot.members[accountId]) localStorage.setItem('cricverse-room', code)
          receive(result.snapshot, result.serverTime)
        }
        if (restoring && !result.removed) setError('')
        restoring = false
        setReady(true)
      } catch {
        if (socket.id === connection && socket.connected && socketRef.current === socket && activeRoom.current === code) {
          restoring = true
          setReady(false)
          setError('Restoring auction updates. Retrying automatically.')
        }
      } finally { if (syncing === connection) syncing = undefined }
    }
    const refresh = () => {
      if (!document.hidden && (restoring || latest.current?.snapshot.phase !== 'complete')) void sync()
    }
    refreshRoom.current = refresh
    const timer = window.setInterval(refresh, 3000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', refresh)
    socket.on('connect', () => {
      setFantasyRevision(previous => previous + 1)
      clock.current = undefined
      restoring = Boolean(activeRoom.current)
      setReady(!restoring)
      setError('')
      if (restoring) void sync()
    })
    socket.on('disconnect', reason => {
      setReady(false)
      if (loggingOut.current || reason === 'io client disconnect') return
      if (reason === 'io server disconnect') {
        setError('')
        setSession(null)
        setRoomDialog(null)
        return
      }
      setError('Connection lost. Reconnecting to the auction...')
    })
    socket.on('connect_error', err => {
      if (!loggingOut.current) setError(socket.active ? 'Connection lost. Reconnecting to the auction...' : err.message)
    })
    const incoming = new Map<string, RoomSnapshot>()
    socket.on('snapshot', (snapshot: RoomSnapshot, serverTime: number) => {
      if (snapshot.code === activeRoom.current) receive(snapshot, serverTime)
      else if (opening.current === snapshot.code) {
        const previous = incoming.get(snapshot.code)
        if (!previous || previous.version < snapshot.version) incoming.set(snapshot.code, { ...snapshot, serverTime })
      }
    })
    pendingSnapshots.current = incoming
    socket.on('auction:complete', (finished: Room) => {
      setSaved(previous => previous?.map(item => item.code === finished.code ? finished : item))
    })
    socket.on('room:exited', (code: string) => {
      clearRoom(code, '/')
      refreshTeams(n=>n+1)
    })
    socket.on('room:deleted', roomDeleted)
    socket.on('fantasy:updated', () => setFantasyRevision(previous => previous + 1))
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', refresh)
      refreshRoom.current = null
      socket.removeAllListeners()
      socket.disconnect()
      socketRef.current = null
      latest.current = undefined
    }
  }, [session?.id])

  async function send<T>(event: string, data: unknown) {
    const socket = socketRef.current
    if (!socket?.connected) throw new Error('Connecting to the auction server.')
    const request = data as { type?: string; code?: string }
    if (event === 'action' && request.type === 'join') opening.current = request.code?.trim().toUpperCase() ?? ''
    const connection = socket.id
    const reply: Reply<T> = await socket.timeout(8000).emitWithAck(event, data)
    if (connection !== socket.id) throw new Error('Connection changed. Restoring the latest room state.')
    if (socket !== socketRef.current) throw new Error('Session changed. Please reconnect.')
    if (reply.error) {
      if (event === 'action') refreshRoom.current?.()
      throw new Error(reply.error)
    }
    return reply.data as T
  }

  const watchSaved = saved?.some(item => item.phase !== 'complete') ?? false
  useEffect(() => {
    if (!dashboard || !watchSaved || !ready) return
    let current = true
    const timer = window.setInterval(async () => {
      try {
        const epoch = listEpoch.current
        const rooms = await send<Room[]>('myTeams', {})
        if (current && epoch === listEpoch.current) setSaved(previous => previous && rooms.map(item => {
          const cached = previous.find(entry => entry.code === item.code)
          return cached && cached.version > item.version ? cached : item
        }))
      } catch { /* The next refresh retries an interrupted connection. */ }
    }, 8000)
    return () => { current = false; window.clearInterval(timer) }
  }, [watchSaved, ready, dashboard, revision])

  async function run(work: () => Promise<void>) {
    setPending(true)
    setError('')
    setNotice('')
    try { await work() }
    catch (err) { setError(errorText(err)) }
    finally { setPending(false) }
  }

  function open(snapshot: RoomSnapshot, manager = name) {
    const pendingSnapshot = pendingSnapshots.current.get(snapshot.code)
    opening.current = ''
    pendingSnapshots.current.clear()
    if (pendingSnapshot && pendingSnapshot.version > snapshot.version) snapshot = pendingSnapshot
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

  function clearRoom(code: string, destination = '/teams') {
    if (latest.current?.snapshot.code === code) latest.current = undefined
    if (activeRoom.current !== code) return
    if (socketRef.current?.connected) void send('detachRoom', code).catch(() => {})
    activeRoom.current = ''
    if (socketRef.current?.connected) setReady(true)
    localStorage.removeItem('cricverse-room')
    navigate(destination, { replace:true })
    setCode('')
    setRoom(undefined)
  }

  function exitRoom(snapshot: Room) {
    void run(async () => {
      await send<{ code: string }>('action', { type: 'exit', code: snapshot.code })
      clearRoom(snapshot.code, '/')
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
      const panel=document.querySelector<HTMLElement>('.account-ice')
      if(panel && !document.hidden)breakIce(panel)
      setPassword('')
      if(registering && user) sessionStorage.setItem("chooseJersey",user.id)
      setSession(user)
      if (user?.admin && !invite && !state?.choice) {
        navigate('/admin', {replace:true})
        return
      }
      if (state?.choice === 'live') {
        navigate('/teams/live', {replace:true})
        return
      }
      if (!invite && (state?.choice === 'create' || state?.choice === 'join')) {
        setRoomDialog(state.choice)
        navigate('/', {replace:true, state:{choice:state.choice}})
      } else navigate(invite ? '/teams'+search : '/', {replace:true})
    })
  }

  const uid = session?.id ?? ''
  const member = room?.members[uid]
  const myTeam = member?.team && room?.teams[member.team]
  const player = room?.pool[room.index]
  const remaining = room?.phase === 'paused' ? room.remainingMs ?? 0 : (localDeadline.current ?? now) - now
  const seconds = Math.max(0, Math.min(room?.bidSeconds ?? bidTimer.default, Math.ceil(remaining / 1000)))
  const hostControl = (type:'pause'|'resume') => {
    if (room && ready && !pending) action(type,{lot:room.index,version:room.version})
  }

  const hasSkipped = room?.skipped?.includes(uid) ?? false
  const budgetSkip = room?.budgetSkipped?.includes(uid) ?? false
  const committedBid = room ? holdsHighestBid(room, uid) : false
  const full = room && squadFull(room, member?.team)
  const participantCount = room ? Object.entries(room.members).filter(([, manager]) =>
    manager.team && !manager.exited && !squadFull(room, manager.team)).length : 0
  const skipCount = room?.skipped?.filter(id => !room.members[id]?.exited).length ?? 0
  const bidBlock = !ready ? 'Reconnecting to the auction.' :
    room?.phase === 'paused' ? 'Auction paused. The remaining time is frozen.' :
    room?.phase === 'closed' ? 'Finalizing the result…' :
    !seconds ? 'Bidding has closed for this lot.' :
    !member ? 'Watching live. Only registered teams can bid.' :
    !myTeam ? 'Join a team before bidding.' :
    full ? 'Your squad is full.' :
    budgetSkip ? 'Automatically skipped. The next bid exceeds your remaining purse.' :
    hasSkipped ? 'You skipped this player.' :
    room?.bid && room.bid.team === member?.team ? 'Your team already leads.' :
    room && nextBid(room, bidIncrements[0]) > myTeam.purse ? 'Your remaining purse is too low for the next bid.' : ''

  const bidInFlight = useRef(false)
  function placeBid(increase: BidIncrement) {
    if (!room || bidBlock || pending || bidInFlight.current) return
    bidInFlight.current = true
    setPlacing(increase)
    void run(async () => {
      try {
        receive(await send<RoomSnapshot>('action', {
          type: 'bid', code: room.code, version: room.version, id: crypto.randomUUID(), increase
        }))
      } finally { bidInFlight.current = false; setPlacing(undefined) }
    })
  }


  const [fixture,setFixture]=useState<LiveMatch>()
  const [roomDialog, setRoomDialog] = useState<'create'|'join'|null>(()=>pathname==='/' && (state?.choice==='join'||state?.choice==='create') ? state.choice : null)
  function enterRoom(snapshot: RoomSnapshot) {
    open(snapshot)
    setRoomDialog(null)
    navigate('/teams/'+snapshot.code+(snapshot.phase==='complete'?'/scoreboard':'/auction'))
  }
  const managerField = <label className="name">Manager name<input required minLength={2} maxLength={32} value={name} onChange={e => setName(e.target.value)}/></label>
  const createForm = <form onSubmit={e => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          void run(async () => {
            const snapshot = await send<RoomSnapshot>('create', {
              liveMatchId: livePage ? fixture?.id : undefined,
              manager: name, teamName: String(data.get('teamName') ?? '').trim() || undefined, name: data.get('roomName'), limit: Number(data.get('limit')),
              squadLimit: Number(data.get('squadLimit')), budgetCrore: Number(data.get('budgetCrore')),
              bidSeconds: Number(data.get('bidSeconds'))
            })
            enterRoom(snapshot)
          })
        }}>
          {managerField}
          <label>Team name<input name="teamName" type="text" placeholder="Enter your team name" minLength={2} maxLength={32}/></label>
          <Rules rules={rules}/>
          <label>Room name<input defaultValue={livePage && fixture ? fixture.home+" vs "+fixture.away : undefined} name="roomName" minLength={2} maxLength={32} required/></label>
          <label>Teams<input name="limit" type="number" min={2} max={10} defaultValue={2} required/></label>
          <label>Players per team<input name="squadLimit" type="number" min={squadSize.min} max={squadSize.max} defaultValue={squadSize.default} required/></label>
          <label>Starting purse (₹ crore)<input name="budgetCrore" type="number" inputMode="decimal" min={1} max={1000} step="0.01" defaultValue={120} required/></label>
          <label>Bidding time per player (seconds)<input name="bidSeconds" type="number"
            min={bidTimer.min} max={bidTimer.max} defaultValue={bidTimer.default} required/></label>
          <OriginButton className="primary" disabled={pending || !ready || name.trim().length < 2}>Create room</OriginButton>
        </form>
  const joinForm = <form onSubmit={e => {
          e.preventDefault()
          if (!roomCodePattern.test(code)) return setError(invalidCodeMessage)
          const teamName = String(new FormData(e.currentTarget).get('teamName') ?? '').trim() || undefined
          void run(async () => enterRoom(await send<RoomSnapshot>('action', { type: 'join', code, name, teamName, liveMatchId: livePage ? fixture?.id : undefined })))
        }}>
          {managerField}
          <label>Team name<input name="teamName" type="text" placeholder="Enter your team name" minLength={2} maxLength={32}/></label>
          <label>Six-character room code<input id="join-code" maxLength={6} minLength={6} required value={code} onChange={e => {setError('');setCode(e.target.value.toUpperCase())}}/></label>
          <OriginButton className="primary" disabled={pending || !ready || name.trim().length < 2}>Join room</OriginButton>
        </form>

  useEffect(()=>{
    if(!session) return
    const previous = activeRoom.current
    if(previous === routeCode) return
    if(!routeCode && socketRef.current?.connected) setReady(true)
    if(previous && socketRef.current?.connected) void send('detachRoom',previous).catch(()=>{})
    activeRoom.current = validCode ? routeCode : ''
    latest.current = undefined
    setRoom(undefined)
    setError('')
    if(validCode && socketRef.current?.connected) refreshRoom.current?.()
  },[routeCode,session?.id])

  useEffect(()=>{
    if(!dashboard || !session || !ready) return
    let current=true
    const epoch=listEpoch.current
    send<Room[]>('myTeams',{}).then(items=>{if(current && epoch===listEpoch.current)setSaved(items)})
      .catch(err=>{if(current)setError(errorText(err))})
    return ()=>{current=false}
  },[dashboard,session?.id,ready,revision])

  useEffect(()=>{
    if(!dashboard && !livePage && pathname!=="/") setRoomDialog(null)
    else if(dashboard && invite && session && ready){
      const existing=saved?.find(item=>item.code===invite)
      if(!saved)return
      if(existing)navigate('/teams/'+invite+(existing.phase==='complete'?'/scoreboard':'/auction'),{replace:true})
      else {
        setError(roomCodePattern.test(invite) ? '' : invalidCodeMessage)
        setCode(invite.length <= 6 ? invite : '')
        setRoomDialog('join')
        navigate('/teams',{replace:true})
      }
    }
  },[dashboard,pathname,invite,session?.id,ready,saved])

  function logout(){
    void run(async()=>{
      loggingOut.current = true
      try {
        await authRequest('logout',{})
        socketRef.current?.disconnect()
        activeRoom.current=''
        latest.current=undefined
        localStorage.removeItem('cricverse-room')
        localStorage.removeItem('cricverse-name')
        setName('');setCode('');setRoomDialog(null)
        setRoom(undefined);setSaved(undefined);setSession(null)
        navigate('/login',{replace:true})
      } finally {
        loggingOut.current = false
      }
    })
  }
  function roomDeleted(code:string) {
    // Invalidate list reads started before this commit, including the background poll.
    listEpoch.current++
    if(deletion.current===code) deletion.current=''
    clearRoom(code)
    setSaved(items=>items?.filter(item=>item.code!==code))
    refreshTeams(n=>n+1)
    setNotice('Room deleted for all participants.')
  }
  async function remove(item:Room){
    if(deletion.current) return
    deletion.current=item.code
    setDeleting(item.code)
    setDeleteError('')
    setNotice('')
    try {
      const result=await send<{code:string}>('deleteRoom',item.code)
      // The broadcast may already have confirmed this request.
      if(deletion.current===item.code && result.code===item.code) roomDeleted(item.code)
    } catch(err) {
      if(deletion.current===item.code) setDeleteError('Could not confirm deletion. '+errorText(err))
    } finally {
      deletion.current=''
      setDeleting('')
    }
  }
  function teamCard(item:Room,detail=false){
    const manager=item.members[uid]
    const team=manager?.team
    const squad=team && item.teams[team]
    const exited=manager?.exited && isLiveAuction(item)
    const complete=item.phase==='complete'
    const rankings=complete && !detail && !!manager
    const status=complete?'Auction complete':inLobby(item)?'Waiting lobby':exited?'Exited':item.phase==='paused'?'Paused':item.phase==='closed'?'Finalizing':'Live auction'
    const path='/teams/'+item.code
    return <article key={item.code} className="cv-card">
      <div className="cv-row"><span className="cv-status" data-live={!exited && isLiveAuction(item)}>{status}</span><small>{item.liveMatch && item.liveMatch.home+" vs "+item.liveMatch.away+" · "}Room {item.code}</small></div>
      <div className="cv-title">{!rankings && (team ? <TeamBadge team={team} name={manager?.teamName}/> : manager?.teamName)}<h2>{detail?item.name:<Link to={path}>{item.name}</Link>}</h2></div>
      {rankings ? <RoomStandings teams={item.teams} compact complete code={item.code} revision={fantasyRevision} myTeam={team}/> : squad ? <>
        <div className="cv-stats"><div>Remaining purse<strong>{money(squad.purse)}</strong></div>
        <div>Players<strong>{squad.squad.length}{item.squadLimit && ' / '+item.squadLimit}</strong></div></div>
        {squad.squad.length>0 && <ul>{squad.squad.map(p=><li key={p.id}><span>{p.name}</span><b>{money(p.price)}</b></li>)}</ul>}
      </> : <p>{manager?'Ready up in the lobby.':'Spectator access'}</p>}
      {detail && <p>{Object.keys(item.members).length} managers · {item.bidSeconds ?? bidTimer.default}s per player</p>}
      <footer>
        {exited?<span>Results available after the auction</span>:<OriginButton as="link" className="cv-action" to={path+(complete?'/scoreboard':'/auction')}>
          {complete?'View Scoreboard':inLobby(item)?'Open lobby':'Open auction'}</OriginButton>}
        {!detail && <OriginButton as="link" className="cv-details" to={path}>Details</OriginButton>}
        {manager && (item.creator??item.host)===uid && !isLiveAuction(item) &&
          <ConfirmAction label={deleting===item.code?"Deleting…":"Delete Room"} disabled={!ready || pending || !!deleting} onConfirm={()=>remove(item)}
            message={'Permanently delete “'+item.name+'” ('+item.code+')? All participants will lose this room, its squads, bid history and scoreboard. This cannot be undone.'}/>}
      </footer>
    </article>
  }

  const roomModal = roomDialog && <Modal title={livePage && fixture ? (roomDialog==='join'?'Join Room · ':'')+fixture.home+' vs '+fixture.away : roomDialog==='create'?'Create Room':'Join Room'} busy={pending} close={()=>{
        setRoomDialog(null)
        setError('')
        if (dashboard || state?.choice) navigate('/', {replace:true})
      }}>
        {error && <p role="alert">{error}</p>}
        {roomDialog==='create'?createForm:joinForm}
      </Modal>
  if(loading)return <LoadingIndicator>Restoring session…</LoadingIndicator>
  const avatar=session && <JerseyAvatar id={session.id} team={session.avatar} save={async team=>{
    const {user}=await authRequest('avatar',{team})
    if(user) setSession(current=>current?.id===user.id?user:current)
  }}/>
  if (livePage) {
    return <main className="live-directory">
      <header className="masthead cv-header">
        <Link className="wordmark" to="/"><img className="cv-anniversary" src="/ipl-20.svg" alt="IPL Auction home"/></Link>
        <nav><OriginButton as="link" to="/">Home</OriginButton>
          {session ? <OriginButton as="link" to="/teams">My Teams</OriginButton> :
            <OriginButton onClick={()=>navigate('/login',{state:{choice:'live'}})}>Sign in</OriginButton>}
          {avatar}<ThemeToggle/>
        </nav>
      </header>
      <h1 className="live-title">Live Match Auction</h1>
      <LiveMatches revision={fantasyRevision} onRoom={(match,action)=>{
        if(!session){navigate('/login',{state:{choice:'live'}});return}
        setError('')
        setFixture(match)
        setCode('')
        setRoomDialog(action)
      }}/>
      {session && fixture && roomModal}
    </main>
  }
  if(!session || (pathname==='/' && !invite)){
    if(!['/','/login','/signup'].includes(pathname) || (pathname==='/' && invite))
      return <Navigate to={'/login'+search} replace/>
    return <><Landing avatar={avatar} profile={session ? name || 'Manager' : undefined} invite={pathname!=='/'} pending={pending} onStart={mode=>{
      setError('')
      if(mode==='live'){navigate('/teams/live');return}
      if(mode==='logout'){
        logout()
        return
      }
      if(mode==='create-only' || mode==='join'){
        const choice=mode==='join'?'join':'create'
        if(session) setRoomDialog(choice)
        else navigate('/login',{state:{choice}})
        return
      }
      if(session){
        navigate('/teams')
        return
      }
      if(mode==='close') navigate('/',{replace:true})
      else navigate((mode==='register'?'/signup':'/login')+search)
    }}>
    {pathname==='/login' && (recovery==='request'||recovery==='verify') ?
      <form id="account" key={recovery} onSubmit={event=>{
        event.preventDefault()
        const fields=new FormData(event.currentTarget)
        void run(async()=>{
          if(recovery==='request'){
            await authRequest('forgot',{email})
            setRecovery('verify')
          } else {
            await authRequest('reset',{email,code:fields.get('code'),password:fields.get('newPassword')})
            setPassword('')
            setRecovery('done')
          }
        })
      }}>
        <h2>{recovery==='request'?'Forgot password?':'Reset password'}</h2>
        {error && <p role="alert">{error}</p>}
        {recovery==='request' ? <label>Account email<input type="email" autoComplete="email" required maxLength={254}
          value={email} onChange={e=>setEmail(e.target.value)}/></label> : <>
          <p>If this address is registered, check your inbox for a 6-digit code. It expires in 15 minutes.</p>
          <label>Email code<input name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6}/></label>
          <label>New password<input type="password" name="newPassword" autoComplete="new-password" required minLength={8} maxLength={128}/></label>
          <button type="button" className="reset-link" disabled={pending} onClick={()=>{setError('');setRecovery('request')}}>Request another code</button>
        </>}
        <OriginButton className="primary" disabled={pending}>{recovery==='request'?'Send reset code':'Reset password'}</OriginButton>
        <button type="button" className="reset-link" disabled={pending} onClick={()=>{setError('');setRecovery(undefined)}}>Back to sign in</button>
      </form> :
    <form id="account" onSubmit={authenticate}>
        {recovery==='done' && <p role="status">Password changed. Sign in with your new password.</p>}
        {error && <p role="alert">{error}</p>}<h2>{registering ? 'Create your account' : 'Sign in'}</h2>
        <label>Email<input type="email" autoComplete="username" required maxLength={254}
          value={email} onChange={e => setEmail(e.target.value)}/></label>
        <label>Password<input type="password" autoComplete={registering ? 'new-password' : 'current-password'}
          required minLength={8} maxLength={128} value={password} onChange={e => setPassword(e.target.value)}/></label>
        <OriginButton className="primary" disabled={pending}>{registering ? 'Register' : 'Sign in'}</OriginButton>
        <Link state={state} to={(registering ? "/login" : "/signup")+search} onClick={()=>setError("")}>
          {registering ? 'Already registered? Sign in' : 'Create an account'}
        </Link>
        {!registering && <button type="button" className="reset-link" disabled={pending}
          onClick={()=>{setError('');setPassword('');setRecovery('request')}}>Forgot password?</button>}
      </form>}

    </Landing>{session && roomModal}</>
  }
  if(['/', '/login','/signup'].includes(pathname))return <Navigate to={invite ? '/teams'+search : '/'} replace/>
  const current=room && room.code===routeCode
  const scoreboard=pathname.endsWith('/scoreboard')
  const auctionPage=pathname.endsWith('/auction')
  if(current && auctionPage && room.phase==='complete' && member)
    return <Navigate to={'/teams/'+routeCode+'/scoreboard'} replace/>
  return <main className={current && auctionPage && inLobby(room) ? 'lobby-page' : undefined}>
    {!auctionPage && <header className="masthead cv-header">
      <Link className="wordmark" to="/"><img className="cv-anniversary" src="/ipl-20.svg" alt="20 with a cricket batter"/></Link>
      <nav><OriginButton as="link" to="/">Home</OriginButton>
        {dashboard ? <OriginButton disabled={pending} onClick={logout}>Logout</OriginButton>
          : <OriginButton as="link" to="/teams">My Teams</OriginButton>}
        {session.admin && <OriginButton as="link" to="/admin" aria-current={adminPage?'page':undefined}>Admin Panel</OriginButton>}
        {!dashboard && <OriginButton disabled={pending} onClick={logout}>Logout</OriginButton>}
        {avatar}<ThemeToggle/>
      </nav>
    </header>}
    {deleteError && <Toast error message={deleteError} dismiss={()=>setDeleteError('')}/> }
    {!deleteError && notice && <Toast message={notice} dismiss={()=>setNotice('')}/>}
    {error && !roomDialog && <p className="message" role="alert">{error}</p>}
    {adminPage ? session.admin?<AdminPanel/>:<p role="alert">Administrator access required.</p>
    : dashboard ? <section>
      <div className="cv-heading"><h1>My Teams</h1></div>
      {!ready && <LoadingIndicator>Connecting to the auction server…</LoadingIndicator>}
      {!saved ? ready && (error?<OriginButton onClick={()=>{setError('');refreshTeams(n=>n+1)}}>Retry</OriginButton>:<LoadingIndicator>Loading teams…</LoadingIndicator>)
        : saved.length ? <div className="cv-grid">{saved.map(item=>teamCard(item))}</div>
        : <div className="panel cv-empty"><h2>No teams yet</h2><p>Go to Home to create or join a room.</p></div>}
      {roomModal}
    </section>
    : !validCode ? <p role="alert">Invalid room link. <Link to="/teams">Return to My Teams</Link></p>
    : !room || !current ? <LoadingIndicator>Restoring room…</LoadingIndicator>
    : !auctionPage && !scoreboard ? <section><h1>Room details</h1>{teamCard(room,true)}</section>
    : scoreboard ? <section><h1>{room.name}</h1>
      {member ? <RoomStandings teams={room.teams} key={room.code} code={room.code} complete={room.phase==='complete'} revision={fantasyRevision+squadRevision} myTeam={member.team}/> : <p>Scoreboards are for room members.</p>}
    </section>
    : <>
      <div ref={inLobby(room) ? enterLobby : undefined} className={inLobby(room) ? 'auction-lobby' : undefined}>
      <header className="masthead roomline auction-room-header">
        <div><h1>{room.name}</h1><p>{ready ? 'Connected' : 'Reconnecting…'} · Room {room.code}</p></div>
        <div className="controls">
        <OriginButton onClick={() => void run(async () => {
          try {
            await navigator.clipboard.writeText(inviteUrl(room.code))
            setNotice('Invite link copied.')
          } catch { setError('Clipboard unavailable. Share room code ' + room.code + ' instead.') }
        })}>Copy invite</OriginButton>
        <ConfirmAction label="Exit Room" disabled={pending || !ready} onConfirm={() => exitRoom(room)}
          message={isLiveAuction(room) ? 'Leave the live auction? Your saved results will be available after it finishes.' : undefined}/>
        </div>
      </header>
      {inLobby(room) && <div className="lobby-hero">
        <div>
          <span>IPL · Auction lobby</span>
          <h2>Build your<br/><em>dream team</em></h2>
          <p>Invite your friends and ready up. The host can start once everyone is ready.</p>
        </div>
        <LobbyBatter jersey={session.avatar}/>
      </div>}
      {room.liveMatch && <p className="eyebrow">Player pool · {room.liveMatch.home} and {room.liveMatch.away} only</p>}
      {inLobby(room) && <section className="panel lobby">
        <p className="eyebrow">{lobbyReady(room) ? 'Ready' : 'Waiting for teams'} · Auctioneer {room.members[room.host]?.name}</p>
        <ul className="roster">{Object.entries(room.members).map(([id, m]) => <li key={id}>
          <span className="manager-avatar" aria-hidden="true">{(m.teamName || m.team || m.name).charAt(0).toUpperCase()}</span>
          <div><strong>{m.teamName || m.team || m.name}</strong><small>{m.name}{room.host === id ? ' · Host' :
            m.team && room.teams[m.team]?.captain === id ? ' · Captain' : ''}</small></div>
          <span className="ready-state" data-ready={m.ready}>{m.ready ? 'Ready' : 'Not ready'}</span>
        </li>)}</ul>
        <div className="controls">

          <OriginButton disabled={!member || pending || !ready} onClick={() => action('ready', { ready: !member?.ready })}>{member?.ready ? 'Undo ready' : 'Ready up'}</OriginButton>
          {room.host === uid && <OriginButton className="primary" disabled={pending || !ready ||
            !lobbyReady(room)} onClick={() => action('start')}>Start Auction</OriginButton>}
        </div>
      </section>}
      </div>
      {!inLobby(room) && <Rules rules={rules}/>}
      {!inLobby(room) && room.phase !== 'complete' && <div className="grid auction">
        <section className="stage">
          {room.phase === 'selecting' ? room.host === uid
            ? <UnsoldPicker key={room.code} room={room} disabled={!ready || pending}
                submit={lots=>action('startUnsold',{lots,version:room.version})}/>
            : <div className="unsold-wait" role="status">
                <h2>Round 1 complete</h2>
                <p>The auctioneer is choosing unsold players for Round 2.</p>
              </div>
          : <>
            <div className="auction-header"><p className="eyebrow">
              {room.roundTwoStart == null ? 'Round 1' : 'Round 2 · Unsold players'} · LOT {room.index + 1 - (room.roundTwoStart ?? 0)} / {room.pool.length - (room.roundTwoStart ?? 0)}
            </p>
              <KeyPlayersPanel key={room.code} room={room} seconds={seconds}/>
              <span className="live-state" data-live={room.phase === 'bidding' && seconds>0}>{room.bidSeconds ?? bidTimer.default}s per player · {room.phase === 'bidding' ? (seconds ? 'Live bidding' : 'Closed') : room.phase.toUpperCase()}</span></div>
            {player && <PlayerCard key={player.id} player={player} rules={rules} revision={fantasyRevision}/>}
            {player && (room.phase==='sold' || room.phase==='unsold') &&
              <LotReveal key={room.index} player={player} outcome={room.phase}
                team={room.bid ? room.members[room.teams[room.bid.team]!.captain]?.teamName || room.bid.team : undefined}
                price={room.bid ? money(room.bid.amount) : undefined}/>}
            {(room.phase === 'bidding' || room.phase === 'paused' || room.phase === 'closed') ? <>
              <div className="bid-console">
                <div className="countdown" style={{backgroundImage: `radial-gradient(circle closest-side, white 85%, transparent 87%), conic-gradient(currentColor ${Math.min(100,100*seconds/(room.bidSeconds ?? bidTimer.default))}%, var(--elevated) 0)`}} data-urgent={room.phase==='bidding' && seconds>0 && seconds<=3} aria-label={seconds + ' seconds remaining'}>
                  <span key={seconds}>{String(seconds).padStart(2, '0')}</span><small> seconds</small>
                </div>
                <div className="highest-bid" key={room.bid?.amount ?? 'open'}>
                  {room.bid ? <><span>Highest bid</span><strong>{money(room.bid.amount)}</strong><TeamBadge team={room.bid.team} name={room.members[room.teams[room.bid.team]!.captain]?.teamName}/>{room.highestBidder && <small>Bid by {room.members[room.highestBidder]?.name}</small>}</>
                    : <span>{room.phase==='bidding' && seconds ? 'Opening bid available' : 'No bids'}</span>}
                </div>
              </div>
              <div className="bid-options" role="group" aria-label="Raise the highest bid">
                {bidIncrements.map(increase => {
                  const total = nextBid(room, increase)
                  return <OriginButton key={increase} type="button" className="primary"
                    disabled={pending || Boolean(bidBlock) || !myTeam || total > myTeam.purse}
                    onClick={() => placeBid(increase)}>
                    <strong>+{formatIncrement(increase)}</strong>
                    <span aria-live="polite">{placing === increase ? 'Placing bid...' : 'Bid ' + money(total)}</span>
                  </OriginButton>
                })}
              </div>
              {room.host===uid && (room.phase==='paused' || seconds>0) && <div className="auctioneer controls" aria-label="Auctioneer controls">
                <strong>Auctioneer</strong>
                {room.phase==='paused' ?
                  <OriginButton disabled={!ready || pending} onClick={()=>hostControl('resume')}>Resume</OriginButton> :
                  <OriginButton disabled={!seconds || !ready || pending} onClick={()=>hostControl('pause')}>Pause</OriginButton>}
              </div>}
              <div className="skip-controls">
                <OriginButton type="button" disabled={pending || !ready || room.phase!=='bidding' || !seconds || !myTeam || full || hasSkipped || committedBid}
                  onClick={() => action('skip', { lot: room.index })}>{budgetSkip ? 'Auto-skipped' : hasSkipped ? 'Skipped' : 'Skip Player'}</OriginButton>
                <span role="status">{skipCount}/{participantCount} skipped{committedBid && ' · Your highest bid is committed'}</span>
              </div>
              {bidBlock && <p className="bid-status" role="status">{bidBlock}</p>}
            </> : <div className={'result ' + room.phase} role="status">
              <strong>{room.phase==='transition' ? 'Moving on…' : room.phase.toUpperCase()}</strong>
              {room.phase==='sold' && room.bid && <span><TeamBadge team={room.bid.team} name={room.members[room.teams[room.bid.team]!.captain]?.teamName}/> {money(room.bid.amount)}</span>}
            </div>}
          </>}
        </section>
        <section className="panel"><h2>Team Squads</h2>
          {room.results?.length ? <details className="lot-results"><summary>Lot results ({room.results?.length ?? 0})</summary>
            <ol>{room.results?.map(r=><li key={r.lot}>{room.roundTwoStart != null && r.lot >= room.roundTwoStart && 'R2 · '}{room.pool[r.lot]?.name} · {r.outcome.toUpperCase()} {r.team && (room.members[room.teams[r.team]!.captain]?.teamName || r.team)} {r.price!=null && money(r.price)}</li>)}</ol>
          </details> : <LotResults room={room}/>}
          <details><summary>Bid history</summary>
            <ol className="bid-history">{room.bidHistory?.map((entry, i) => <li key={i}>{room.pool[entry.lot]?.name} / {room.members[room.teams[entry.team]!.captain]?.teamName || entry.team} / {money(entry.amount)}</li>)}</ol>
          </details>
          {myTeam && <div className="purse"><span>Your remaining purse</span><strong>{money(myTeam.purse)}</strong><progress aria-label="Remaining purse" value={myTeam.purse} max={room.budget}/></div>}
          {Object.entries(room.teams).map(([team, squad]) => <details key={team} open={team === member?.team || undefined}>
            <summary>{room.members[squad.captain]?.teamName || team} · {money(squad.purse)} left · {squad.squad.length}{room.squadLimit && <>/{room.squadLimit}</>} players</summary>
            <SquadRoles players={squad.squad}/>
          </details>)}
        </section>
      </div>}
      {!inLobby(room) && member && <RoomStandings teams={room.teams} key={room.code} code={room.code} complete={room.phase === 'complete'} revision={fantasyRevision + squadRevision} myTeam={member.team}/>}
    </>}
  </main>
}

const paths=['/', '/login','/signup','/admin','/teams','/teams/live','/teams/:teamId','/teams/:teamId/auction','/teams/:teamId/scoreboard','*']
createRoot(document.getElementById('root')!).render(<BrowserRouter><PageTransition>
  {paths.map(path=><Route key={path} path={path} element={<App/>}/>)}
</PageTransition></BrowserRouter>)
