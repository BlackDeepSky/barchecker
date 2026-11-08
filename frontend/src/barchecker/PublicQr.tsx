import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { bcApi, type BcSettings } from './api'
import './barchecker.css'

/** Отдельная карточка с QR: печатается на A5/A6 и ставится на стол. */
export default function PublicQr() {
  const [params] = useSearchParams()
  const lang = params.get('lang') === 'en' ? 'en' : 'ru'
  const [settings, setSettings] = useState<BcSettings | null>(null)

  useEffect(() => {
    bcApi.publicSettings().then(setSettings).catch(() => {})
    document.title = 'QR меню'
  }, [])

  return (
    <div className="bar-page bar-shell" style={{ '--bc-accent': settings?.accent || '#c9a24a' } as React.CSSProperties}>
      <header className="bar-appbar">
        <Link to={`/menu?lang=${lang}`} className="bar-action" aria-label="Назад">
          <ArrowLeft size={18} />
        </Link>
        <div className="bar-appbar-left">
          <div className="bar-appbar-titles">
            <div className="bar-eyebrow">BarChecker</div>
            <h1 className="bar-appbar-title">QR меню</h1>
          </div>
        </div>
        <div className="bar-appbar-actions">
          <button type="button" className="bar-action" onClick={() => window.print()}
                  aria-label="Печать QR">
            <Printer size={18} />
          </button>
        </div>
      </header>

      <div className="bar-menu-sheet">
        <div className="bar-menu-col bc-qr-card">
          <div className="bc-qr-name">{settings?.venue_name || 'BarChecker'}</div>
          <div className="bc-qr-title">
            {lang === 'ru' ? 'Меню на телефоне' : 'Menu on your phone'}
          </div>
          <img src={`/api/bc/public/qr?lang=${lang}`} alt="QR меню" className="bc-qr-big" />
          <div className="bc-qr-hint">
            {lang === 'ru' ? 'Наведите камеру телефона' : 'Point your phone camera'}
          </div>
        </div>
      </div>
    </div>
  )
}
