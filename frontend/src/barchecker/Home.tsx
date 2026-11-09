import { useEffect, useState } from 'react'
import { Check, ChevronRight, ClipboardList, RefreshCw, Truck } from 'lucide-react'
import { bcApi, type BcHome } from './api'
import { plural } from './columns'
import './barchecker.css'

const num = (value: number | null | undefined, digits = 1) =>
  value == null ? '—' : value.toLocaleString('ru-RU', { maximumFractionDigits: digits })

const money = (value: number | null | undefined, currency: string) =>
  value == null ? '—' : `${value.toLocaleString('ru-RU', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })} ${currency}`

const shortDate = (iso: string) => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function daysAgo(iso: string): number | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const now = new Date()
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((b.getTime() - a.getTime()) / 86400000)
}

function agoText(iso: string): string {
  const days = daysAgo(iso)
  if (days == null) return shortDate(iso)
  if (days <= 0) return 'Сегодня'
  if (days === 1) return 'Вчера'
  if (days < 5) return `${days} дня назад`
  return `${days} дн. назад`
}

type Tab = 'products' | 'deliveries' | 'stock'

/** Главная: переучёт, остаток и последние поставки одним взглядом. */
export default function Home({ onGo }: { onGo: (tab: Tab) => void }) {
  const [data, setData] = useState<BcHome | null>(null)
  const [error, setError] = useState('')

  const load = () => {
    bcApi.home()
      .then((d) => { setData(d); setError('') })
      .catch((e) => setError(e.message || 'Не удалось загрузить главную'))
  }
  useEffect(() => { load() }, [])

  if (error) {
    return (
      <div className="bar-empty">
        <div>{error}</div>
        <button type="button" className="btn btn-secondary" onClick={load}>
          <RefreshCw size={16} /> Повторить
        </button>
      </div>
    )
  }
  if (!data) {
    return <div className="bar-empty">Загружаю…</div>
  }

  const currency = data.currency
  const last = data.last_recount
  const draft = data.draft
  const hero = draft
    ? {
      eyebrow: 'Переучёт идёт',
      title: `${draft.counted} из ${draft.positions} посчитано`,
      meta: `Черновик от ${shortDate(draft.created_at)}`,
      action: 'Продолжить',
    }
    : last
      ? {
        eyebrow: 'Последний переучёт',
        title: agoText(last.counted_at),
        meta: `${shortDate(last.counted_at)} · ${last.counted} из ${last.positions} поз.`
          + (last.shortage_value > 0
            ? ` · недостача ${money(last.shortage_value, currency)}` : ''),
        action: 'Новый переучёт',
      }
      : {
        eyebrow: 'Переучёт',
        title: 'Ещё не проводился',
        meta: 'Остаток появится после первого переучёта',
        action: 'Начать',
      }

  return (
    <div className="bar-home bc-home">
      <section className={`bar-hero${draft ? ' is-draft' : ''}`}>
        <div className="bar-hero-body">
          <div className="bar-hero-eyebrow">{hero.eyebrow}</div>
          <h2 className="bar-hero-title">{hero.title}</h2>
          <div className="bar-hero-meta">{hero.meta}</div>
        </div>
        <div className="bar-hero-actions">
          <button type="button" className="btn btn-primary" onClick={() => onGo('stock')}>
            <ClipboardList size={16} /> {hero.action}
          </button>
        </div>
      </section>

      <div className="bar-kpis bar-kpis-3">
        <div className="bar-kpi">
          <span>Стоимость</span>
          <b>{money(data.stock.value, currency)}</b>
          <small>по закупке</small>
        </div>
        <div className="bar-kpi">
          <span>Остаток</span>
          <b>{num(data.stock.liters)} л</b>
          <small>{num(data.stock.kg)} кг · {num(data.stock.pieces, 0)} шт</small>
        </div>
        <div className="bar-kpi">
          <span>Закупки</span>
          <b>{money(data.week_deliveries.total, currency)}</b>
          <small>
            за неделю · {data.week_deliveries.count}{' '}
            {plural(data.week_deliveries.count, ['приход', 'прихода', 'приходов'])}
          </small>
        </div>
      </div>

      <div className="bar-home-main">
        <section className="bar-home-card bar-home-alerts">
          <div className="bar-section-head">
            <h2>Требует внимания</h2>
            {data.attention.length > 0 && <span>{data.attention.length}</span>}
          </div>
          {data.attention.length === 0 ? (
            <div className="bar-alert-ok">
              <Check size={16} /> Всё в порядке
            </div>
          ) : (
            <div className="bar-alert-list">
              {data.attention.map((item) => (
                <button type="button" className="bar-alert" key={item.kind + item.text}
                        onClick={() => onGo(
                          item.kind === 'products' || item.kind === 'price' ? 'products' : 'stock')}>
                  <span className="bar-alert-dot" aria-hidden="true" />
                  <span>{item.text}</span>
                  <ChevronRight size={15} />
                </button>
              ))}
            </div>
          )}
        </section>

        <div className="bar-home-side">
          <section className="bar-home-card bar-home-supplies">
            <div className="bar-section-head">
              <h2>Поставки</h2>
              <button type="button" className="bar-link"
                      onClick={() => onGo('deliveries')}>
                все →
              </button>
            </div>
            {data.recent_deliveries.length === 0 ? (
              <div className="bar-home-line">Приходов пока нет</div>
            ) : (
              data.recent_deliveries.map((row) => (
                <button type="button" className="bar-home-row bc-home-row"
                        key={row.id} onClick={() => onGo('deliveries')}>
                  <div className="bar-home-row-main">
                    <b>{row.supplier}</b>
                    <span>
                      {shortDate(row.doc_date)}
                      {row.doc_no ? ` · № ${row.doc_no}` : ''}
                    </span>
                  </div>
                  <div className="bar-home-row-side">
                    <b>{money(row.total_gross, row.currency)}</b>
                  </div>
                </button>
              ))
            )}
          </section>

          {last && (
            <section className="bar-home-card">
              <div className="bar-section-head">
                <h2>Последний переучёт</h2>
                <button type="button" className="bar-link" onClick={() => onGo('stock')}>
                  история →
                </button>
              </div>
              <button type="button" className="bar-home-row bc-home-row"
                      onClick={() => onGo('stock')}>
                <div className="bar-home-row-main">
                  <b>{shortDate(last.counted_at)}</b>
                  <span>
                    {last.counted} из {last.positions} поз.
                    {last.shortage_value > 0
                      ? ` · недостача ${money(last.shortage_value, currency)}` : ''}
                  </span>
                </div>
                <div className="bar-home-row-side">
                  {last.revenue != null
                    ? <><b>{money(last.revenue, currency)}</b><span>выручка</span></>
                    : <span>без выручки</span>}
                </div>
              </button>
            </section>
          )}
        </div>
      </div>

      {data.stock.items === 0 && (
        <button type="button" className="bar-message bc-draft-banner"
                onClick={() => onGo('products')}>
          <Truck size={17} />
          <span>Склад пуст: добавьте продукты и внесите приход</span>
          <span className="bar-link">Перейти</span>
        </button>
      )}
    </div>
  )
}
