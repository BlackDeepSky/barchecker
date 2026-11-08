/** Токен BarChecker. Ключи свои, но старую сессию logist_pwa_token подхватываем,
 *  чтобы переезд на отдельный домен не выкинул владельца из кабинета. */

const TOKEN_KEY = 'barchecker_token'
const ROLE_KEY = 'barchecker_role'

export type Role = 'admin' | 'bar'

export function getToken(): string {
  const own = localStorage.getItem(TOKEN_KEY)
  if (own) return own
  const legacy = localStorage.getItem('logist_pwa_token')
    || localStorage.getItem('logist_bar_token') || ''
  if (legacy) localStorage.setItem(TOKEN_KEY, legacy)
  return legacy
}

export function getRole(): Role | '' {
  const role = localStorage.getItem(ROLE_KEY)
  if (role === 'admin' || role === 'bar') return role
  const legacy = localStorage.getItem('logist_bar_role')
  return legacy === 'admin' || legacy === 'bar' ? legacy : ''
}

export function setSession(token: string, role: string) {
  localStorage.setItem(TOKEN_KEY, token)
  localStorage.setItem(ROLE_KEY, role === 'bar' ? 'bar' : 'admin')
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(ROLE_KEY)
}
