import { randomUUID } from 'crypto'
import { db } from '../lib/db'

const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000

export interface Session {
  id: string
  userId: number
  expires: number
}

export async function createSession(userId: number): Promise<Session> {
  const session = { id: randomUUID(), userId, expires: Date.now() + THIRTY_DAYS }
  await db.sessions.insert(session)
  return session
}

export async function endSession(id: string): Promise<void> {
  await db.sessions.remove(id)
}
