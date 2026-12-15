import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { json, type Express } from 'express'
import { rateLimit } from 'express-rate-limit'
import type pg from 'pg'
import type { Server } from 'socket.io'
import { z } from 'zod'

const deriveKey = promisify(scrypt)
const cookie = 'cricverse_session'
const lifetime = 7 * 24 * 60 * 60 * 1000
const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, path: '/',
  secure: process.env.NODE_ENV === 'production' }
const credentials = z.object({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(128)
})
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

function sessionHash(header?: string) {
  const token = header?.match(/(?:^|;\s*)cricverse_session=([\da-f]{64})(?=;|$)/)?.[1]
  return token ? digest(token) : null
}

export function installAuth(app: Express, io: Server, db: pg.Pool) {
  async function lookup(hash: string | null) {
    if (!hash) return undefined
    const { rows } = await db.query<{ id: string; expires_at: Date; is_admin: boolean }>(
      `select a.id, a.is_admin, s.expires_at from public.cricverse_sessions s
       join public.cricverse_accounts a on a.id=s.account_id
       where s.token_hash=$1 and s.expires_at > now()`, [hash])
    return rows[0]
  }

  const limit = rateLimit({ windowMs: 60000, limit: 12,
    handler: (_req, res) => res.status(429).json({ error: 'Too many attempts. Try again in a minute.' }) })
  app.use('/api/auth', json({ limit: '4kb' }), (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })
  app.get('/api/auth/session', async (req, res) => {
    const account = await lookup(sessionHash(req.headers.cookie))
    res.json({ user: account ? { id: account.id, admin: account.is_admin } : null })
  })
  app.post('/api/auth/:mode', limit, async (req, res) => {
    if (!req.is('application/json')) {
      res.status(415).json({ error: 'Expected JSON.' })
      return
    }
    const oldHash = sessionHash(req.headers.cookie)
    if (req.params.mode === 'logout') {
      if (oldHash) {
        await db.query('delete from public.cricverse_sessions where token_hash=$1', [oldHash])
        io.in(oldHash).disconnectSockets(true)
      }
      res.clearCookie(cookie, cookieOptions).json({})
      return
    }
    const registering = req.params.mode === 'register'
    if (!registering && req.params.mode !== 'login') {
      res.sendStatus(404)
      return
    }
    const input = credentials.safeParse(req.body)
    if (!input.success) {
      res.status(400).json({ error: 'Enter a valid email and a password of 8–128 characters.' })
      return
    }
    const { email, password } = input.data
    const token = randomBytes(32).toString('hex')
    const expires = new Date(Date.now() + lifetime)
    let id: string
    if (registering) {
      id = randomUUID()
      const salt = randomBytes(16).toString('hex')
      const key = await deriveKey(password, salt, 64) as Buffer
      const result = await db.query(
        `with account as (
           insert into public.cricverse_accounts (id,email,password_hash) values ($1,$2,$3)
           on conflict (lower(email)) do nothing returning id
         )
         insert into public.cricverse_sessions
         select $4,id,$5 from account`, [id, email, salt + ':' + key.toString('hex'), digest(token), expires])
      if (!result.rowCount) {
        res.status(409).json({ error: 'That email is already registered.' })
        return
      }
    } else {
      const { rows: [account] } = await db.query<{ id: string; password_hash: string }>(
        'select id,password_hash from public.cricverse_accounts where lower(email)=$1', [email])
      const [salt, hash] = account?.password_hash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)]
      const key = await deriveKey(password, salt, 64) as Buffer
      if (!timingSafeEqual(key, Buffer.from(hash, 'hex')) || !account) {
        res.status(401).json({ error: 'Incorrect email or password.' })
        return
      }
      id = account.id
      await db.query('insert into public.cricverse_sessions values ($1,$2,$3)', [digest(token), id, expires])
    }
    if (oldHash) {
      await db.query('delete from public.cricverse_sessions where token_hash=$1', [oldHash])
      io.in(oldHash).disconnectSockets(true)
    }
    await db.query('delete from public.cricverse_sessions where account_id=$1 and expires_at <= now()', [id])
    res.cookie(cookie, token, { ...cookieOptions, maxAge: lifetime }).json({ user: { id, admin: (await lookup(digest(token)))?.is_admin ?? false } })
  })

  io.use(async (socket, next) => {
    try {
      const { origin, host, cookie: header } = socket.handshake.headers
      if (origin && new URL(origin).host !== host) return next(new Error('Invalid connection origin.'))
      const hash = sessionHash(header)
      const account = await lookup(hash)
      if (!hash || !account) return next(new Error('Sign in to join the auction.'))
      socket.data.user = account.id
      socket.data.expires = account.expires_at.getTime()
      socket.data.session = hash
      next()
    } catch { next(new Error('Authentication unavailable.')) }
  })
  io.on('connection', socket => { void socket.join(socket.data.session) })
  return (header?: string) => lookup(sessionHash(header))
}
