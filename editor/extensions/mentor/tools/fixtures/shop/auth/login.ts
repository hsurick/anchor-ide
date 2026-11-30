import { checkPassword } from './password'
import { createSession, endSession } from './session'
import { db } from '../lib/db'
import { Request, Response } from '../lib/http'

export async function handleLogin(req: Request, res: Response) {
  const { email, password } = req.body
  const user = await db.users.findByEmail(email)
  if (!user) return res.status(401).send('Invalid login')

  const ok = await checkPassword(password, user.hash)
  if (!ok) return res.status(401).send('Invalid login')

  const session = await createSession(user.id)
  res.cookie('sid', session.id, { httpOnly: true })
  return res.redirect('/dashboard')
}

export async function handleLogout(req: Request, res: Response) {
  await endSession(req.cookies.sid)
  res.clearCookie('sid')
  return res.redirect('/')
}
