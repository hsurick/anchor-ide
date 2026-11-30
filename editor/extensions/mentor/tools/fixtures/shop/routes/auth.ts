import { Router } from '../lib/http'
import { handleLogin, handleLogout } from '../auth/login'

export const authRoutes = new Router()

authRoutes.post('/login', handleLogin)
authRoutes.post('/logout', handleLogout)
