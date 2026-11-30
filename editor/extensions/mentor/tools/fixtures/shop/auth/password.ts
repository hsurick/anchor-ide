import { createHash, timingSafeEqual } from 'crypto'

// Passwords are never stored: only a salted hash of each one is.
export function hashPassword(password: string, salt: string): string {
  return createHash('sha256').update(salt + password).digest('hex')
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':')
  const attempt = hashPassword(password, salt)
  // Comparing in constant time stops an attacker timing how many characters matched
  return timingSafeEqual(Buffer.from(attempt), Buffer.from(hash))
}
