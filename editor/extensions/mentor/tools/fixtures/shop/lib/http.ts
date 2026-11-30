export interface Request {
  body: any
  cookies: Record<string, string>
  userId: number
}

export interface Response {
  status(code: number): Response
  send(body: unknown): Response
  cookie(name: string, value: string, options?: object): Response
  clearCookie(name: string): Response
  redirect(path: string): Response
}

type Handler = (req: Request, res: Response) => unknown

export class Router {
  private readonly routes = new Map<string, Handler>()
  post(path: string, handler: Handler) { this.routes.set(`POST ${path}`, handler) }
  get(path: string, handler: Handler) { this.routes.set(`GET ${path}`, handler) }
}
