import { useEffect, useState, type ReactNode } from 'react'
import {
  Boxes, Eye, Home, LogOut, Moon, Settings, Sun, Truck, Warehouse, Wine,
} from 'lucide-react'
import { clearSession, getRole } from '../auth'
import { getEffectiveTheme, setTheme, type Theme } from '../theme'

type Tab = 'home' | 'menu' | 'products' | 'deliveries' | 'stock' | 'settings'

const TABS: { id: Tab; label: string; icon: typeof Wine }[] = [
  { id: 'home', label: 'Главная', icon: Home },
  { id: 'menu', label: 'Меню', icon: Wine },
  { id: 'products', label: 'Продукты', icon: Boxes },
  { id: 'deliveries', label: 'Поставки', icon: Truck },
  { id: 'stock', label: 'Склад', icon: Warehouse },
  { id: 'settings', label: 'Настройки', icon: Settings },
]

/** Оболочка BarChecker: та же шапка/лента, что у bar.*, но свои разделы. */
export default function BarCheckerShell({
  tab, onTab, children,
}: {
  tab: Tab
  onTab: (tab: Tab) => void
  children: ReactNode
}) {
  const [brand, setBrand] = useState({
    name: 'BarChecker', short: 'BarChecker', logo: '', accent: '',
  })
  const [theme, setThemeState] = useState<Theme>(getEffectiveTheme())
  const admin = getRole() === 'admin'
  const tabs = TABS.filter((item) => admin || item.id !== 'settings')
  useEffect(() => {
    fetch('/api/bc/public/settings')
      .then((r) => r.json())
      .then((d) => setBrand({
        name: d.venue_name || 'BarChecker',
        short: d.venue_short || d.venue_name || 'BarChecker',
        logo: d.logo_url || '',
        accent: d.accent || '',
      }))
      .catch(() => {})
  }, [])

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    setThemeState(next)
  }

  const logout = () => {
    clearSession()
    window.location.reload()
  }

  return (
    <div
      className="bar-page bar-shell bc-accent"
      style={brand.accent ? ({ '--bc-accent': brand.accent } as React.CSSProperties) : undefined}
    >
      <header className="bar-appbar">
        <a href="#/" className="bar-appbar-brand" aria-label="BarChecker">
          {brand.logo
            ? <img src={brand.logo} alt="" className="bar-appbar-logo" />
            : (
              <span className="bar-appbar-logo bc-appbar-mark">
                {brand.name.slice(0, 1)}
              </span>
            )}
          <span className="bar-appbar-brandtext">
            <span className="bar-appbar-name">
              <span className="bar-name-full">{brand.name}</span>
              <span className="bar-name-short">{brand.short}</span>
            </span>
            <span className="bar-appbar-prev">BarChecker</span>
          </span>
        </a>
        <div className="bar-appbar-actions">
          <a className="bar-action" href="#/menu" target="_blank" rel="noreferrer"
             title="Публичное меню"><Eye size={18} /></a>
          <button type="button" className="bar-action" onClick={toggleTheme}
                  title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}>
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button type="button" className="bar-action" onClick={logout} title="Выйти">
            <LogOut size={18} />
          </button>
        </div>
      </header>

      <nav className="bar-tabs" aria-label="Разделы BarChecker">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button"
                  className={`bar-tab${tab === id ? ' active' : ''}`}
                  aria-current={tab === id ? 'page' : undefined}
                  onClick={() => onTab(id)}>
            <Icon size={18} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {children}
    </div>
  )
}
