import { useEffect, useState, type ReactNode } from 'react'
import {
  Boxes, ClipboardList, Eye, FlaskConical, Home, LogOut, Moon, MoreHorizontal, Printer, Settings,
  ShoppingBasket,
  Sun, Tag,
  Wallet, Warehouse, Wine,
} from 'lucide-react'
import { clearSession, getRole } from '../auth'
import { getEffectiveTheme, setTheme, type Theme } from '../theme'

type Tab = 'home' | 'recount' | 'menu' | 'products' | 'stock' | 'semis' | 'shop' | 'finance' | 'prices' | 'settings'

const TABS: { id: Tab; label: string; icon: typeof Wine }[] = [
  { id: 'home', label: 'Главная', icon: Home },
  { id: 'recount', label: 'Переучёт', icon: ClipboardList },
  { id: 'menu', label: 'Меню', icon: Wine },
  { id: 'stock', label: 'Склад', icon: Warehouse },
]

/** Оболочка BarChecker: та же шапка/лента/лист «Ещё», что у bar.*. */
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
  const [sheetOpen, setSheetOpen] = useState(false)
  const admin = getRole() === 'admin'
  const sheetActive = tab === 'products' || tab === 'semis' || tab === 'shop'
    || tab === 'finance' || tab === 'prices' || tab === 'settings'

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

  useEffect(() => {
    if (!sheetOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSheetOpen(false) }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [sheetOpen])

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    setThemeState(next)
  }

  const logout = () => {
    clearSession()
    window.location.reload()
  }

  const pick = (next: Tab) => {
    onTab(next)
    setSheetOpen(false)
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
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button"
                  className={`bar-tab${tab === id ? ' active' : ''}`}
                  aria-current={tab === id ? 'page' : undefined}
                  onClick={() => onTab(id)}>
            <Icon size={18} />
            <span>{label}</span>
          </button>
        ))}
        <button type="button"
                className={`bar-tab bar-tab-more${sheetActive ? ' active' : ''}`}
                onClick={() => setSheetOpen(true)}
                aria-expanded={sheetOpen}
                aria-controls="bc-sheet">
          <MoreHorizontal size={18} />
          <span>Ещё</span>
        </button>
      </nav>

      {children}

      {sheetOpen && (
        <>
          <div className="bar-sheet-backdrop" onClick={() => setSheetOpen(false)} />
          <div className="bar-sheet" id="bc-sheet" role="dialog" aria-modal="true"
               aria-label="Ещё">
            <div className="bar-sheet-handle" aria-hidden="true" />
            <div className="bar-sheet-head">
              {brand.logo
                ? <img src={brand.logo} alt="" className="bar-sheet-mark" />
                : (
                  <span className="bar-sheet-mark bc-sheet-mark">
                    {brand.name.slice(0, 1)}
                  </span>
                )}
              <span className="bar-sheet-title">Ещё</span>
            </div>

            <div className="bar-sheet-group">Справочники</div>
            <button type="button" className="bar-sheet-item"
                    onClick={() => pick('products')}>
              <Boxes size={19} />
              <span className="bar-sheet-label">Продукты</span>
              <span className="bar-sheet-hint">цены и поставщики</span>
            </button>
            <button type="button" className="bar-sheet-item"
                    onClick={() => pick('semis')}>
              <FlaskConical size={19} />
              <span className="bar-sheet-label">Полуфабрикаты</span>
              <span className="bar-sheet-hint">сиропы и настойки</span>
            </button>
            <button type="button" className="bar-sheet-item"
                    onClick={() => pick('shop')}>
              <ShoppingBasket size={19} />
              <span className="bar-sheet-label">Магазин</span>
              <span className="bar-sheet-hint">покупки и расходы</span>
            </button>
            <a className="bar-sheet-item" href="#/menu?print=1" target="_blank"
               rel="noreferrer" onClick={() => setSheetOpen(false)}>
              <Printer size={19} />
              <span className="bar-sheet-label">Печать меню</span>
              <span className="bar-sheet-hint">A5 из браузера</span>
            </a>

            {admin && (
              <>
                <div className="bar-sheet-group">Данные</div>
                <button type="button" className="bar-sheet-item"
                        onClick={() => pick('finance')}>
                  <Wallet size={19} />
                  <span className="bar-sheet-label">Финансы</span>
                  <span className="bar-sheet-hint">выручка, расходы, прибыль</span>
                </button>
                <button type="button" className="bar-sheet-item"
                        onClick={() => pick('prices')}>
                  <Tag size={19} />
                  <span className="bar-sheet-label">Поставщики и цены</span>
                  <span className="bar-sheet-hint">последняя закупка</span>
                </button>
                <button type="button" className="bar-sheet-item"
                        onClick={() => pick('settings')}>
                  <Settings size={19} />
                  <span className="bar-sheet-label">Настройки</span>
                  <span className="bar-sheet-hint">название, логотип, цвет</span>
                </button>
              </>
            )}

            <div className="bar-sheet-group">Аккаунт</div>
            <button type="button" className="bar-sheet-item" onClick={toggleTheme}>
              {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
              <span className="bar-sheet-label">
                {theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
              </span>
            </button>
            <div className="bar-sheet-divider" aria-hidden="true" />
            <button type="button" className="bar-sheet-item bar-sheet-danger"
                    onClick={logout}>
              <LogOut size={19} />
              <span className="bar-sheet-label">Выйти</span>
            </button>
          </div>
        </>
      )}
    </div>
  )
}
