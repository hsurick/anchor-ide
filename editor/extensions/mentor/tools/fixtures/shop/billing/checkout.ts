import { db } from '../lib/db'
import { Request, Response } from '../lib/http'

export interface CartLine {
  name: string
  price: number
  quantity: number
}

export function orderTotal(cart: CartLine[]): number {
  let total = 0
  for (const line of cart) {
    total += line.price * line.quantity
  }
  return Math.round(total * 100) / 100
}

export async function handleCheckout(req: Request, res: Response) {
  const cart: CartLine[] = req.body.cart
  if (cart.length === 0) return res.status(400).send('Your cart is empty')

  const total = orderTotal(cart)
  const order = await db.orders.insert({ userId: req.userId, total, lines: cart })
  return res.status(201).send({ orderId: order.id, total })
}
