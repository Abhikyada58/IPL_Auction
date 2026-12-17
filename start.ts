import 'dotenv/config'
import express from 'express'
import helmet from 'helmet'
import { z } from 'zod'

const environment = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000)
})

const result = environment.safeParse(process.env)
if (result.success) {
  await import('./server')
} else {
  const port = Number(process.env.PORT) || 3000
  const invalid = [...new Set(result.error.issues.map(issue => String(issue.path[0])))]
  if (invalid.includes('PORT')) throw new Error('PORT must be a valid TCP port.')
  const app = express()
  app.use(helmet())
  app.get('/', (_req, res) => {
    res.status(503).type('html').send(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>IPL Auction setup</title>
<h1>IPL Auction</h1>
<h2>Supabase setup required</h2>
<p>Set these values in the local <code>.env</code> file, then restart IPL Auction.</p>
<ul>${invalid.map(key => `<li><code>${key}</code></li>`).join('')}</ul>
<p>Registration and the multiplayer auction will be available after setup.</p>
</html>`)
  })
  app.listen(port, '127.0.0.1', () => console.log(`IPL Auction setup page at http://localhost:${port}`))
}
