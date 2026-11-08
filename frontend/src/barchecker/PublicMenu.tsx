import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Globe, Moon, Printer, Sun } from 'lucide-react'
import { bcApi, type BcPublicMenu } from './api'
import { plural, splitColumns } from './columns'
import { getEffectiveTheme, setTheme, type Theme } from '../theme'
import './barchecker.css'

const money = (v: number | null | undefined, currency: string) =>
  v == null ? '' : `${v.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${currency}`

/** Публичное меню: гости, QR, печать A5. Без логина и себестоимости. */
export default function PublicMenu() {
  const [params, setParams] = useSearchParams()
  const lang = params.get('lang') === 'en' ? 'en' : 'ru'
  const printRequested = params.get('print') === '1'
  const [data, setData] = useState<BcPublicMenu | null>(null)
  const [error, setError] = useState('')
  const [theme, setThemeState] = useState<Theme>(getEffectiveTheme())
  const printed = useRef(false)

  useEffect(() => {
    bcApi.publicMenu(lang)
      .then((d) => { setData(d); document.title = d.venue.name })
      .catch((e) => setError(e.message || 'Не удалось загрузить меню'))
  }, [lang])

  // Печать по ссылке из админки: меню уже загружено — открываем диалог печати.
  useEffect(() => {
    if (!data || !printRequested || printed.current) return
    printed.current = true
    const id = window.setTimeout(() => window.print(), 350)
    return () => window.clearTimeout(id)
  }, [data, printRequested])

  const accent = data?.venue.accent || '#c9a24a'
  const sections = useMemo(() => data?.categories || [], [data])
  const columns = useMemo(() => splitColumns(sections), [sections])
  const toggleLang = () => setParams({ lang: lang === 'ru' ? 'en' : 'ru' })

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    setThemeState(next)
  }

  if (error) return <div className="bar-page"><div className="bar-empty">{error}</div></div>
  if (!data) return <div className="bar-page"><div className="bar-empty">Загружаю меню…</div></div>

  return (
    <div className="bar-page bar-shell bc-accent"
         style={{ '--bc-accent': accent } as React.CSSProperties}>
      <header className="bar-appbar">
        <span className="bar-appbar-brand">
          {data.venue.logo_url
            ? <img src={data.venue.logo_url} alt="" className="bar-appbar-logo" />
            : (
              <span className="bar-appbar-logo bc-appbar-mark">
                {data.venue.short.slice(0, 1)}
              </span>
            )}
          <span className="bar-appbar-brandtext">
            <span className="bar-appbar-name">
              <span className="bar-name-full">{data.venue.name}</span>
              <span className="bar-name-short">{data.venue.short}</span>
            </span>
            <span className="bar-appbar-prev">{lang === 'ru' ? 'Меню' : 'Menu'}</span>
          </span>
        </span>
        <div className="bar-appbar-actions">
          <button type="button" className="bar-action" onClick={toggleLang}
                  title={lang === 'ru' ? 'English' : 'Русский'}
                  aria-label="Сменить язык">
            <Globe size={17} /><span className="bc-lang-label">{lang === 'ru' ? 'EN' : 'RU'}</span>
          </button>
          <button type="button" className="bar-action" onClick={() => window.print()}
                  aria-label="Печать">
            <Printer size={17} />
          </button>
          <button type="button" className="bar-action" onClick={toggleTheme}
                  title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}>
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </header>

      <div className="bar-menu-controls">
        <div className="bar-menu-meta">
          <span><b>{sections.length}</b> {lang === 'ru'
            ? plural(sections.length, ['раздел', 'раздела', 'разделов'])
            : sections.length === 1 ? 'section' : 'sections'}</span>
          <span className="bar-dot">·</span>
          <span>{lang === 'ru' ? 'нажмите «Печать» для A5' : 'print for A5'}</span>
        </div>
      </div>

      {sections.length === 0 && (
        <div className="bar-empty">
          <div>{lang === 'ru' ? 'Меню скоро появится' : 'Menu coming soon'}</div>
        </div>
      )}

      {columns.length > 0 && (
        <div className="bar-menu-sheet bc-public-sheet">
          {columns.map((col, idx) => (
            <div className="bar-menu-col" key={idx}>
              {col.map((cat) => (
                <section className={`bar-menu-cat${cat.page_break ? ' bc-page-break' : ''}`}
                         key={cat.id}>
                  <h2 className={`bar-menu-cat-title${cat.major ? ' is-major' : ''}`}>
                    {cat.name}
                  </h2>
                  <div className="bar-menu-lines">
                    {cat.items.map((it) => (
                      <div className="bar-menu-line" key={it.id}>
                        <span className="bar-menu-line-head">
                          <span className="bar-menu-line-name">{it.name}</span>
                          <span className="bar-menu-line-dots" aria-hidden="true" />
                          <span className="bar-menu-line-price">
                            {money(it.price, data.venue.currency)}
                          </span>
                        </span>
                        {(it.output || it.description || it.bottle_price != null) && (
                          <span className="bar-menu-line-sub">
                            {it.output && <span>{it.output}</span>}
                            {it.description && <span>{it.description}</span>}
                            {it.bottle_price != null && (
                              <span>
                                {lang === 'ru' ? 'бутылка' : 'bottle'} ·{' '}
                                {money(it.bottle_price, data.venue.currency)}
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ))}
        </div>
      )}

      <footer className="bc-public-footer">
        <div>
          <div className="bc-footer-title">{data.venue.name}</div>
          <div className="bc-footer-sub">
            {lang === 'ru' ? 'Меню на телефоне' : 'Menu on your phone'}
          </div>
        </div>
        <img src={`/api/bc/public/qr?lang=${lang}`} alt="QR" className="bc-qr-small" />
      </footer>
    </div>
  )
}
