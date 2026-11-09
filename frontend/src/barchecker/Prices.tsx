import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, ScanLine, Search, Tag, X } from 'lucide-react'
import { bcApi, type BcPrice } from './api'
import { plural, volumeText } from './columns'
import { draftFromScan, type DeliveryDraft } from './deliveryDraft'
import './barchecker.css'

const money = (value: number | null | undefined, currency: string) =>
  value == null ? '—' : `${value.toLocaleString('ru-RU', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })} ${currency}`

const shortDate = (iso: string) => {
  const [y, m, d] = iso.split('-')
  return y && m && d ? `${d}.${m}.${y}` : iso
}

/** Поставщики и цены: последняя закупка, предыдущая и изменение. */
export default function Prices({
  currency, onTtnScanned,
}: {
  currency: string
  onTtnScanned: (draft: DeliveryDraft, info: string) => void
}) {
  const [items, setItems] = useState<BcPrice[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [scanning, setScanning] = useState(false)
  const scanInput = useRef<HTMLInputElement | null>(null)

  const handleScan = async (file?: File | null) => {
    if (!file) return
    setScanning(true)
    setError('')
    try {
      const result = await bcApi.scanTtn(file)
      const doc = result.documents[0]
      if (!doc || doc.lines.length === 0) {
        setError('На скане не нашлось строк ТТН')
        return
      }
      const { draft, info } = draftFromScan(doc, result.documents.length)
      onTtnScanned(draft, info)
    } catch (e: any) {
      setError(e.message || 'Не удалось распознать скан')
    } finally {
      setScanning(false)
    }
  }

  useEffect(() => {
    bcApi.prices()
      .then((d) => setItems(d.items))
      .catch((e) => setError(e.message || 'Не удалось загрузить цены'))
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((item) =>
      !q || item.name.toLowerCase().includes(q) || item.category.toLowerCase().includes(q)
      || item.last_supplier.toLowerCase().includes(q))
  }, [items, query])

  const withPrice = items.filter((item) => item.last_price != null).length

  return (
    <main>
      {error && (
        <div className="bar-message bar-message-error bar-error-dismiss">
          <span>{error}</span>
          <button type="button" className="bar-error-close" onClick={() => setError('')}>
            <X size={16} />
          </button>
        </div>
      )}

      <div className="bar-menu-controls">
        <div className="bar-menu-meta">
          <span><b>{withPrice}</b> из <b>{items.length}</b> с ценой</span>
        </div>
        <button type="button" className="btn btn-primary" disabled={scanning}
                onClick={() => scanInput.current?.click()}>
          {scanning ? <Loader2 size={16} className="bar-spin" /> : <ScanLine size={16} />}
          {scanning ? 'Распознаю…' : 'Скан ТТН'}
        </button>
        <input ref={scanInput} type="file" hidden
               accept="application/pdf,image/jpeg,image/png,image/webp"
               onChange={(e) => {
                 void handleScan(e.target.files?.[0])
                 e.currentTarget.value = ''
               }} />
      </div>

      <div className="bar-search-row">
        <div className="bar-search">
          <Search size={16} />
          <input className="form-input" placeholder="Продукт или поставщик..."
                 value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bar-empty">
          <Tag size={26} />
          <div>{items.length ? 'Ничего не нашлось' : 'Цен пока нет'}</div>
          <p>{items.length ? 'Измените запрос.' : 'Внесите приход — цены появятся здесь.'}</p>
        </div>
      ) : (
        <div className="bar-menu-sheet">
          <div className="bar-menu-col">
            {filtered.map((item) => (
              <div className="bar-menu-line" key={item.id}>
                <span className="bar-menu-line-head">
                  <span className="bar-menu-line-name">{item.name}</span>
                  <span className="bar-menu-line-dots" aria-hidden="true" />
                  <span className="bar-menu-line-price">
                    {money(item.last_price ?? item.price, currency)}
                  </span>
                </span>
                <span className="bar-menu-line-sub">
                  <span>
                    {item.last_supplier || item.supplier || 'без поставщика'}
                    {item.last_date ? ` · ${shortDate(item.last_date)}` : ''}
                  </span>
                  {item.volume != null && <span>{volumeText(item.volume, item.unit)}</span>}
                  {item.prev_price != null && (
                    <span>было {money(item.prev_price, currency)}</span>
                  )}
                  {item.change_pct != null && item.change_pct !== 0 && (
                    <span className={item.change_pct > 0 ? 'bc-variance-neg' : 'bc-variance-pos'}>
                      {item.change_pct > 0 ? '+' : ''}{item.change_pct}%
                    </span>
                  )}
                  {item.last_price == null && (
                    <span className="bar-menu-meta-warn">не закупали</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="bar-note">
        Цена продукта обновляется из прихода автоматически. Показана последняя
        закупка и предыдущая отличающаяся цена.
      </p>
    </main>
  )
}
