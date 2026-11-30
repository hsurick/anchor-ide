// Counts failed logins per email, so someone guessing passwords gets locked out for a while.
const WINDOW_MS = 15 * 60 * 1000
const failures = new Map<string, number[]>()

export const limiter = {
  count(email: string): number {
    const recent = (failures.get(email) ?? []).filter(t => Date.now() - t < WINDOW_MS)
    failures.set(email, recent)
    return recent.length
  },
  hit(email: string): void {
    failures.set(email, [...(failures.get(email) ?? []), Date.now()])
  },
  reset(email: string): void {
    failures.delete(email)
  },
}
