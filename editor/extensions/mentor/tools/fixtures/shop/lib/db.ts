// A stand-in for a real database, enough for the example to read like one.
interface User { id: number; email: string; hash: string }

const users: User[] = []
const sessions = new Map<string, unknown>()
const orders: { id: number }[] = []

export const db = {
  users: {
    async findByEmail(email: string): Promise<User | undefined> {
      return users.find(u => u.email === email)
    },
  },
  sessions: {
    async insert(session: { id: string }) { sessions.set(session.id, session) },
    async remove(id: string) { sessions.delete(id) },
  },
  orders: {
    async insert(order: object) {
      const saved = { id: orders.length + 1, ...order }
      orders.push(saved)
      return saved
    },
  },
}
