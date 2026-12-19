import { franchises } from './auction.js'
import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { json, type Express } from 'express'
import { rateLimit } from 'express-rate-limit'
import type pg from 'pg'
import type { Server } from 'socket.io'
import { z } from 'zod'
import { createTransport } from 'nodemailer'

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
    const { rows } = await db.query<{ id: string; expires_at: Date; is_admin: boolean; avatar_team:string|null }>(
      `select a.id, a.avatar_team, a.is_admin, s.expires_at from public.cricverse_sessions s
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
    res.json({ user: account ? { id: account.id, admin: account.is_admin, avatar:account.avatar_team } : null })
  })
  app.post('/api/auth/avatar', async (req,res)=>{
    const account=await lookup(sessionHash(req.headers.cookie))
    if(!account) return res.status(401).json({error:'Sign in to change your jersey.'})
    const result=z.enum(franchises).safeParse(req.body?.team)
    if(!result.success) return res.status(400).json({error:'Choose a valid jersey.'})
    await db.query('update public.cricverse_accounts set avatar_team=$1 where id=$2',[result.data,account.id])
    res.json({user:{id:account.id,admin:account.is_admin,avatar:result.data}})
  })
  app.post('/api/auth/:mode', limit, async (req, res) => {
    if (!req.is('application/json')) {
      res.status(415).json({ error: 'Expected JSON.' })
      return
    }
    const oldHash = sessionHash(req.headers.cookie)
    if (req.params.mode === 'forgot') {
      const input = credentials.shape.email.safeParse(req.body?.email)
      if (!input.success) { res.status(400).json({error:'Enter a valid email address.'}); return }
      const { RESEND_API_KEY, RESET_FROM_EMAIL } = process.env
      const gmail = RESET_FROM_EMAIL?.toLowerCase().endsWith('@gmail.com')
      const appPassword = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '')
      if (!RESET_FROM_EMAIL || !(gmail ? appPassword : RESEND_API_KEY)) {
        res.status(503).json({error:'Password reset email is not configured. Contact the site administrator.'})
        return
      }
      const code = randomInt(1_000_000).toString().padStart(6,'0')
      const hash = digest(input.data + ':' + code)
      const result = await db.query(`update public.cricverse_accounts
        set reset_digest=$2, reset_attempts=0, reset_expires=now()+interval '15 minutes'
        where lower(email)=$1 and (reset_expires is null or reset_expires <= now()+interval '14 minutes')
        returning id`,[input.data,hash])
      if (result.rowCount) {
        try {
          const message = {
            to: input.data,
            subject: 'Reset your IPL Auction password',
            text: 'Your password reset code is '+code+'. It expires in 15 minutes. Do not share it. If you did not request this, ignore this email.'
          }
          if (gmail) {
            const smtp = createTransport({
              host:'smtp.gmail.com', port:465, secure:true,
              auth:{user:RESET_FROM_EMAIL, pass:appPassword},
              connectionTimeout:8000, greetingTimeout:8000, socketTimeout:10000
            })
            await smtp.sendMail({...message, from:{name:'IPL Auction 2027', address:RESET_FROM_EMAIL}})
          } else {
            const sent = await fetch('https://api.resend.com/emails',{
              method:'POST', signal:AbortSignal.timeout(8000),
              headers:{Authorization:'Bearer '+RESEND_API_KEY,'Content-Type':'application/json'},
              body:JSON.stringify({...message,from:RESET_FROM_EMAIL})
            })
            if (!sent.ok) throw Error()
          }
        } catch {
          console.error('Password reset email delivery failed')
          await db.query('update public.cricverse_accounts set reset_digest=null,reset_expires=null where id=$1 and reset_digest=$2',[result.rows[0].id,hash])
        }
      }
      res.json({})
      return
    }
    if (req.params.mode === 'reset') {
      const input = credentials.extend({code:z.string().trim().regex(/^[0-9]{6}$/)}).safeParse(req.body)
      const invalid = {error:'Invalid or expired code. Check your email or request a new code.'}
      if (!input.success) { res.status(400).json(invalid); return }
      const hash = digest(input.data.email + ':' + input.data.code)
      // Count guesses in Postgres so concurrent requests share the same limit.
      await db.query(`update public.cricverse_accounts set reset_attempts=reset_attempts+1
        where lower(email)=$1 and reset_digest<>$2 and reset_expires>now() and reset_attempts<5`,
        [input.data.email,hash])
      const salt = randomBytes(16).toString('hex')
      const key = await deriveKey(input.data.password,salt,64) as Buffer
      const result = await db.query(`with changed as (
        update public.cricverse_accounts set password_hash=$3,reset_digest=null,reset_expires=null,reset_attempts=0
        where lower(email)=$1 and reset_digest=$2 and reset_expires>now() and reset_attempts<5 returning id
      ), revoked as (
        delete from public.cricverse_sessions where account_id in (select id from changed) returning token_hash
      ) select revoked.token_hash from changed left join revoked on true`,
        [input.data.email,hash,salt+':'+key.toString('hex')])
      if (!result.rowCount) { res.status(400).json(invalid); return }
      for (const row of result.rows) if (row.token_hash) io.in(row.token_hash).disconnectSockets(true)
      res.json({})
      return
    }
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
    const profile=await lookup(digest(token))
    res.cookie(cookie, token, { ...cookieOptions, maxAge: lifetime }).json({ user: { id, admin: profile?.is_admin ?? false, avatar:profile?.avatar_team } })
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
