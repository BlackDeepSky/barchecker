import { useEffect, useMemo, useState } from 'react'
import { Search, Tag, X } from 'lucide-react'
import { bcApi, type BcPrice } from './api'
import { plural, volumeText } from './columns'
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
export default function Prices({ currency }: { currency: string }) {
  const [items, setItems] = useState<BcPrice[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')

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
