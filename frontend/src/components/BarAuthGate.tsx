import { useEffect, useState, type ReactNode } from 'react'
import { clearSession, getToken, setSession } from '../auth'

const API_BASE = import.meta.env.VITE_API_URL || ''

/** Вход в кабинет: тот же экран, что у бара, но с названием заведения клиента. */
export default function BarAuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'checking' | 'authed' | 'login'>('checking')
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [brand, setBrand] = useState({ name: 'BarChecker', logo: '', accent: '' })

  useEffect(() => {
    fetch(`${API_BASE}/api/bc/public/settings`)
      .then((r) => r.json())
      .then((data) => setBrand({
        name: data.venue_name || 'BarChecker',
        logo: data.logo_url || '',
        accent: data.accent || '',
      }))
      .catch(() => { /* остаётся BarChecker */ })
  }, [])

  useEffect(() => {
    let alive = true
    const token = getToken()
    if (!token) {
      setState('login')
      return
    }
    fetch(`${API_BASE}/api/auth/check`, { headers: { 'x-pwa-token': token } })
      .then((r) => {
        if (!alive) return
        if (r.ok) setState('authed')
        else {
          clearSession()
          setState('login')
        }
      })
      .catch(() => { if (alive) setState('login') })
    return () => { alive = false }
  }, [])

  const handleLogin = async () => {
    setError('')
    setLoading(true)
    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login, password }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.detail || 'Неверный логин или пароль')
        return
      }
      const data = await res.json()
      setSession(data.token, data.role)
      setState('authed')
    } catch {
      setError('Ошибка соединения')
    } finally {
      setLoading(false)
    }
  }

  const brandVisual = brand.logo
    ? <img src={brand.logo} alt={brand.name} className="bar-auth-logo" />
    : (
      <div className="bar-auth-mark"
           style={{ borderColor: brand.accent || undefined, color: brand.accent || undefined }}>
        {brand.name.slice(0, 1).toUpperCase()}
      </div>
    )

  if (state === 'checking') {
    return (
      <div className="auth-container bar-auth-app">
        <div className="auth-card">
          {brandVisual}
          <div className="auth-title">{brand.name}</div>
          <div className="auth-subtitle" style={{ marginBottom: 0 }}>Проверка авторизации...</div>
        </div>
      </div>
    )
  }

  if (state === 'authed') return <>{children}</>

  return (
    <div className="auth-container bar-auth-app">
      <div className="auth-card">
        {brandVisual}
        <h1 className="auth-title">{brand.name}</h1>
        <p className="auth-subtitle">Вход по логину и паролю</p>
        <input
          type="text"
          className="form-input"
          placeholder="Логин"
          aria-label="Логин"
          autoComplete="username"
          value={login}
          onChange={(e) => setLogin(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleLogin()}
          style={{ textAlign: 'center', marginBottom: 12 }}
          autoFocus
        />
        <input
          type="password"
          className="form-input"
          placeholder="Пароль"
          aria-label="Пароль"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleLogin()}
          style={{ textAlign: 'center', marginBottom: 12 }}
        />
        {error && <p className="auth-error">{error}</p>}
        <button className="btn btn-primary" onClick={handleLogin} disabled={loading}
                style={{ width: '100%' }}>
          {loading ? 'Вход...' : 'Войти'}
        </button>
      </div>
    </div>
  )
}
