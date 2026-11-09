import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft, Check, ClipboardList, Copy, History, Printer, Save, Search, ShoppingCart, Trash2,
  Truck, Warehouse, X,
} from 'lucide-react'
import Modal from '../components/Modal'
import { bcApi, type BcOrder, type BcProduct, type BcRecount, type BcRecountItem, type BcStock } from './api'
import Deliveries from './Deliveries'
import { plural, volumeText } from './columns'
import './barchecker.css'

export type StockView = 'stock' | 'supplies' | 'recount' | 'history'

const num = (value: number | null | undefined, digits = 3) =>
  value == null ? '—' : value.toLocaleString('ru-RU', { maximumFractionDigits: digits })

const money = (value: number | null | undefined, currency: string) =>
  value == null ? '—' : `${value.toLocaleString('ru-RU', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })} ${currency}`

/** Ввод и показ — в л/кг/шт, внутри склада — мл/г/шт. */
const display = (base: number, unit: string) => (unit === 'шт' ? base : base / 1000)
const toBase = (raw: string, unit: string) => {
  const n = Number(raw.replace(',', '.').trim()) || 0
  return unit === 'шт' ? n : n * 1000
}
const inputValue = (base: number | null, unit: string) =>
  base == null ? '' : String(Math.round(display(base, unit) * 1000) / 1000)

const shortDate = (iso: string) => {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function varianceOf(draft: BcRecount, counts: Record<number, string>) {
  let shortage = 0
  let surplus = 0
  let counted = 0
  for (const item of draft.items || []) {
    const raw = counts[item.product_id]
    if (raw == null || raw.trim() === '') continue
    counted += 1
    const actual = toBase(raw, item.unit)
    const variance = actual - item.expected_base
    const value = item.price == null
      ? 0
      : item.unit === 'шт'
        ? variance * item.price
        : item.volume
          ? variance / (item.volume * 1000) * item.price
          : 0
    if (variance < 0) shortage += -value
    else surplus += value
  }
  return { shortage, surplus, counted }
}

/** Склад: остатки, переучёт и история. Остаток — сумма движений, не поле в карточке. */
export default function Stock({
  currency, admin, view, onView, products, onDeliverySaved,
  pendingDelivery, onDeliveryScanConsumed,
}: {
  currency: string
  admin: boolean
  view: StockView
  onView: (view: StockView) => void
  products: BcProduct[]
  onDeliverySaved: () => Promise<void> | void
  pendingDelivery?: { draft: import('./deliveryDraft').DeliveryDraft; info: string } | null
  onDeliveryScanConsumed?: () => void
}) {
  const [stock, setStock] = useState<BcStock | null>(null)
  const [recounts, setRecounts] = useState<BcRecount[]>([])
  const [draft, setDraft] = useState<BcRecount | null>(null)
  const [counts, setCounts] = useState<Record<number, string>>({})
  const [detail, setDetail] = useState<BcRecount | null>(null)
  const [completeOpen, setCompleteOpen] = useState(false)
  const [revenue, setRevenue] = useState('')
  const [note, setNote] = useState('')
  const [query, setQuery] = useState('')
  const [draftQuery, setDraftQuery] = useState('')
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const [order, setOrder] = useState<BcOrder | null>(null)
  const [orderOpen, setOrderOpen] = useState(false)
  const [cover, setCover] = useState(7)
  const [copied, setCopied] = useState(false)

  const showToast = (text: string) => {
    setToast(text)
    window.setTimeout(() => setToast(''), 2500)
  }

  const load = async () => {
    try {
      const [s, h] = await Promise.all([bcApi.stock(), bcApi.recounts()])
      setStock(s)
      setRecounts(h.recounts)
      const open = h.recounts.find((r) => r.status === 'draft') || null
      setDraft((current) => current ?? open)
      setError('')
    } catch (e: any) {
      setError(e.message || 'Не удалось загрузить склад')
    }
  }
  useEffect(() => { void load() }, [])

  const draftFromHistory = recounts.find((r) => r.status === 'draft') || null
  const completed = recounts.filter((r) => r.status === 'completed')

  const items = useMemo(() => {
    if (!stock) return []
    const q = query.trim().toLowerCase()
    return stock.items.filter((item) =>
      !q || item.name.toLowerCase().includes(q) || item.category.toLowerCase().includes(q))
  }, [stock, query])

  const startRecount = async () => {
    setBusy(true)
    try {
      const data = await bcApi.startRecount()
      setDraft(data)
      setCounts(Object.fromEntries((data.items || []).map((item) => [
        item.product_id, inputValue(item.actual_base, item.unit),
      ])))
      onView('recount')
      setQuery('')
      setError('')
    } catch (e: any) {
      setError(e.message || 'Не удалось начать переучёт')
    } finally {
      setBusy(false)
    }
  }

  const continueDraft = async (id: number) => {
    setBusy(true)
    try {
      const data = await bcApi.recount(id)
      setDraft(data)
      setCounts(Object.fromEntries((data.items || []).map((item) => [
        item.product_id, inputValue(item.actual_base, item.unit),
      ])))
      onView('recount')
    } catch (e: any) {
      setError(e.message || 'Не удалось открыть переучёт')
    } finally {
      setBusy(false)
    }
  }

  const payload = () => (draft?.items || []).map((item) => {
    const raw = counts[item.product_id]
    return {
      product_id: item.product_id,
      actual_base: raw == null || raw.trim() === '' ? null : toBase(raw, item.unit),
    }
  })

  const saveDraft = async () => {
    if (!draft) return
    setBusy(true)
    try {
      const updated = await bcApi.saveRecountItems(draft.id, payload())
      setDraft(updated)
      showToast('Черновик сохранён')
      await load()
    } catch (e: any) {
      setError(e.message || 'Не удалось сохранить переучёт')
    } finally {
      setBusy(false)
    }
  }

  const complete = async () => {
    if (!draft) return
    setBusy(true)
    try {
      const revenueNum = revenue.trim() === '' ? null : Number(revenue.replace(',', '.'))
      await bcApi.completeRecount(draft.id, payload(), revenueNum, note)
      setCompleteOpen(false)
      setDraft(null)
      setCounts({})
      setRevenue('')
      setNote('')
      onView('stock')
      await load()
      showToast('Переучёт проведён')
    } catch (e: any) {
      setError(e.message || 'Не удалось провести переучёт')
    } finally {
      setBusy(false)
    }
  }

  const openOrder = async (days = cover) => {
    setOrderOpen(true)
    setBusy(true)
    try {
      setOrder(await bcApi.order(days))
    } catch (e: any) {
      setError(e.message || 'Не удалось собрать заявку')
    } finally {
      setBusy(false)
    }
  }

  const copyOrder = async () => {
    if (!order?.available || order.groups.length === 0) return
    const lines = [`Заявка на ${order.cover_days} дн.`]
    for (const group of order.groups) {
      lines.push('', group.group)
      for (const item of group.items) {
        const qty = item.unit === 'шт'
          ? `${item.packs} шт`
          : `${item.packs} уп. по ${num(item.volume)} ${item.unit}`
        lines.push(`- ${item.name} — ${qty}${item.supplier ? ` (${item.supplier})` : ''}`)
      }
    }
    lines.push('', `Итого: ${money(order.total, currency)}`)
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Не удалось скопировать заявку')
    }
  }

  const printRecount = () => {
    if (!draft) return
    const esc = (value: string) => value.replace(/[&<>"]/g, (ch) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] || ch
    ))
    const rows = (draft.items || []).map((item, index) => `
      <tr>
        <td>${index + 1}. ${esc(item.name)}</td>
        <td class="num">${num(display(item.expected_base, item.unit))} ${item.unit}</td>
        <td class="blank"></td>
      </tr>`).join('')
    const win = window.open('', '_blank', 'width=800,height=1000')
    if (!win) return
    win.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8">
      <title>Переучёт</title>
      <style>
        @page { size: A4; margin: 12mm; }
        body { font-family: -apple-system, "Segoe UI", sans-serif; color: #111; }
        h1 { font-size: 20pt; margin: 0 0 2mm; }
        .meta { color: #555; font-size: 9pt; margin-bottom: 6mm; }
        table { width: 100%; border-collapse: collapse; font-size: 10pt; }
        th, td { border-bottom: 1px solid #bbb; padding: 2.2mm 1.5mm; text-align: left; }
        th { font-size: 8pt; text-transform: uppercase; letter-spacing: .06em; color: #555; }
        .num { width: 28mm; text-align: right; font-variant-numeric: tabular-nums; }
        .blank { width: 28mm; border-bottom: 1px solid #333; }
        .foot { margin-top: 6mm; font-size: 9pt; color: #555; display: flex; justify-content: space-between; }
      </style></head><body>
      <h1>Переучёт бара</h1>
      <div class="meta">${new Date().toLocaleDateString('ru-RU')} · позиций: ${draft.positions}</div>
      <table><thead><tr><th>Продукт</th><th class="num">Ожидается</th><th class="num">Факт</th></tr></thead>
      <tbody>${rows}</tbody></table>
      <div class="foot"><span>Бармен: ____________________</span><span>Проверил: ____________________</span></div>
      </body></html>`)
    win.document.close()
    win.focus()
    window.setTimeout(() => win.print(), 300)
  }

  const removeDraft = async () => {
    if (!draft || !window.confirm('Удалить черновик переучёта? Замеры пропадут.')) return
    setBusy(true)
    try {
      await bcApi.deleteRecount(draft.id)
      setDraft(null)
      setCounts({})
      onView('stock')
      await load()
      showToast('Черновик удалён')
    } catch (e: any) {
      setError(e.message || 'Не удалось удалить черновик')
    } finally {
      setBusy(false)
    }
  }

  const draftItems = useMemo(() => {
    const q = draftQuery.trim().toLowerCase()
    return (draft?.items || []).filter((item) => !q || item.name.toLowerCase().includes(q))
  }, [draft, draftQuery])

  const local = draft ? varianceOf(draft, counts) : { shortage: 0, surplus: 0, counted: 0 }
  const total = draft?.positions || 0

  const openDetail = async (id: number) => {
    try {
      setDetail(await bcApi.recount(id))
    } catch (e: any) {
      setError(e.message || 'Не удалось открыть переучёт')
    }
  }

  if (view === 'supplies') {
    return (
      <main>
        <div className="bar-segments" role="tablist" aria-label="Склад">
          <button type="button" role="tab" className="bar-segment"
                  onClick={() => onView('stock')}>
            <Warehouse size={15} /> Остатки
          </button>
          <button type="button" role="tab" aria-selected className="bar-segment active">
            <Truck size={15} /> Поставки
          </button>
        </div>
        <Deliveries products={products} currency={currency} onSaved={onDeliverySaved}
                     pendingScan={pendingDelivery}
                     onScanConsumed={onDeliveryScanConsumed} />
      </main>
    )
  }

  return (
    <main className={view === 'recount' ? 'bc-recount-page' : undefined}>
      {error && (
        <div className="bar-message bar-message-error bar-error-dismiss">
          <span>{error}</span>
          <button type="button" className="bar-error-close" onClick={() => setError('')}>
            <X size={16} />
          </button>
        </div>
      )}
      {toast && <div className="bar-toast">{toast}</div>}

      {view === 'recount' && draft ? (
        <>
          <div className="bar-menu-controls">
            <button type="button" className="bar-link bc-back-link"
                    onClick={() => onView('stock')}>
              <ArrowLeft size={15} /> Склад
            </button>
            <div className="bar-menu-meta">
              <b>{local.counted}</b> из <b>{total}</b> посчитано
            </div>
          </div>

          <div className="bar-search-row">
            <div className="bar-search">
              <Search size={16} />
              <input className="form-input" placeholder="Найти продукт..."
                     value={draftQuery}
                     onChange={(e) => setDraftQuery(e.target.value)} />
            </div>
          </div>

          <div className="bar-menu-sheet">
            <div className="bar-menu-col">
              {draftItems.map((item) => (
                <div className="bar-item" key={item.product_id}>
                  <div className="bar-item-main">
                    <div className="bar-item-head">
                      <span className="bar-item-name">{item.name}</span>
                    </div>
                    <div className="bar-item-meta">
                      <span>ожидается {num(display(item.expected_base, item.unit))} {item.unit}</span>
                      {item.volume != null && (
                        <span>упаковка {num(item.volume)} {item.unit}</span>
                      )}
                    </div>
                  </div>
                  <div className="bar-inputs">
                    <label>факт, {item.unit}
                      <input className="form-input bc-count-input" inputMode="decimal"
                             placeholder="—"
                             value={counts[item.product_id] ?? ''}
                             onChange={(e) => setCounts({
                               ...counts, [item.product_id]: e.target.value,
                             })} />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bc-recount-bar">
            <button type="button" className="btn btn-secondary" disabled={busy}
                    onClick={() => void saveDraft()}>
              <Save size={16} /> Сохранить
            </button>
            <button type="button" className="btn btn-primary"
                    disabled={busy || local.counted === 0}
                    onClick={() => setCompleteOpen(true)}>
              <Check size={16} /> Завершить
            </button>
            <button type="button" className="bar-action" aria-label="Печать переучёта"
                    title="Печать переучёта" onClick={printRecount}>
              <Printer size={16} />
            </button>
            <button type="button" className="bar-action" aria-label="Удалить черновик"
                    title="Удалить черновик" disabled={busy}
                    onClick={() => void removeDraft()}>
              <Trash2 size={16} />
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="bar-menu-controls">
            <div className="bar-menu-meta">
              {view === 'history' || view === 'recount'
                ? <span><b>{completed.length}</b> {plural(completed.length, ['переучёт', 'переучёта', 'переучётов'])}</span>
                : (
                  <span>
                    <b>{stock?.items.length ?? 0}</b>{' '}
                    {plural(stock?.items.length ?? 0, ['продукт', 'продукта', 'продуктов'])}
                  </span>
                )}
            </div>
            {view === 'stock' && (
              <div className="btn-group">
                {admin && (
                  <button type="button" className="btn btn-secondary" disabled={busy}
                          onClick={() => void openOrder()}>
                    <ShoppingCart size={16} /> Заявка
                  </button>
                )}
                <button type="button" className="btn btn-primary"
                        disabled={busy || !stock?.items.length}
                        onClick={() => void startRecount()}>
                  <ClipboardList size={16} /> Переучёт
                </button>
              </div>
            )}
          </div>

          {view === 'history' || view === 'recount' ? (
            <div className="bar-segments" role="tablist" aria-label="Переучёт">
              <button type="button" role="tab" aria-selected={view === 'recount'}
                      className={`bar-segment${view === 'recount' ? ' active' : ''}`}
                      onClick={() => onView('recount')}>
                <ClipboardList size={15} /> Считать
              </button>
              <button type="button" role="tab" aria-selected={view === 'history'}
                      className={`bar-segment${view === 'history' ? ' active' : ''}`}
                      onClick={() => onView('history')}>
                <History size={15} /> История
              </button>
            </div>
          ) : (
            <div className="bar-segments" role="tablist" aria-label="Склад">
              <button type="button" role="tab" aria-selected={view === 'stock'}
                      className={`bar-segment${view === 'stock' ? ' active' : ''}`}
                      onClick={() => onView('stock')}>
                <Warehouse size={15} /> Остатки
              </button>
              <button type="button" role="tab" aria-selected={false}
                      className="bar-segment"
                      onClick={() => onView('supplies')}>
                <Truck size={15} /> Поставки
              </button>
            </div>
          )}

          {draftFromHistory && view === 'stock' && (
            <button type="button" className="bar-message bc-draft-banner"
                    onClick={() => void continueDraft(draftFromHistory.id)}>
              <ClipboardList size={17} />
              <span>
                Черновик переучёта от {shortDate(draftFromHistory.created_at)}
                {' · '}посчитано {draftFromHistory.counted} из {draftFromHistory.positions}
              </span>
              <span className="bar-link">Продолжить</span>
            </button>
          )}

          {view === 'recount' && !draft && (
            <div className="bar-empty">
              <ClipboardList size={26} />
              <div>Переучёт не начат</div>
              <p>Ожидаемое количество зафиксируется на момент старта.</p>
              <button type="button" className="btn btn-primary" disabled={busy}
                      onClick={() => void startRecount()}>
                <ClipboardList size={16} /> Начать переучёт
              </button>
            </div>
          )}

          {view === 'stock' && (
            <>
              <div className="bar-kpis bar-kpis-3">
                <div className="bar-kpi">
                  <span>Стоимость</span>
                  <b>{money(stock?.totals.value, currency)}</b>
                  <small>по закупке</small>
                </div>
                <div className="bar-kpi">
                  <span>Остаток</span>
                  <b>{num(stock?.totals.liters, 1)} л</b>
                  <small>
                    {num(stock?.totals.kg, 1)} кг · {num(stock?.totals.pieces, 0)} шт
                  </small>
                </div>
                <div className="bar-kpi">
                  <span>Переучёт</span>
                  <b>{stock?.based_on ? shortDate(stock.based_on) : '—'}</b>
                  <small>последний</small>
                </div>
              </div>

              <div className="bar-search-row">
                <div className="bar-search">
                  <Search size={16} />
                  <input className="form-input" placeholder="Найти продукт..."
                         value={query}
                         onChange={(e) => setQuery(e.target.value)} />
                </div>
              </div>

              {items.length === 0 ? (
                <div className="bar-empty">
                  <Warehouse size={26} />
                  <div>{stock?.items.length ? 'Ничего не нашлось' : 'Склад пока пуст'}</div>
                  <p>
                    {stock?.items.length
                      ? 'Измените запрос.'
                      : 'Добавьте продукты и внесите приход — остаток появится сам.'}
                  </p>
                </div>
              ) : (
                <div className="bar-menu-sheet">
                  <div className="bar-menu-col">
                    {items.map((item) => (
                      <div className="bar-menu-line" key={item.id}>
                        <span className="bar-menu-line-head">
                          <span className="bar-menu-line-name">{item.name}</span>
                          <span className="bar-menu-line-dots" aria-hidden="true" />
                          <span className={`bar-menu-line-price${item.stock_base <= 0 ? ' bc-stock-zero' : ''}`}>
                            {num(item.stock_display)} {item.unit}
                          </span>
                        </span>
                        <span className="bar-menu-line-sub">
                          <span>{item.category || 'Без категории'}</span>
                          {item.stock_base > 0 && <span>{money(item.stock_value, currency)}</span>}
                          {item.price != null && (
                            <span>
                              {money(item.price, currency)} /{' '}
                              {item.volume != null ? volumeText(item.volume, item.unit) : item.unit}
                            </span>
                          )}
                          {item.stock_base <= 0 && (
                            <span className="bar-menu-meta-warn">нет в наличии</span>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {view === 'history' && (
            completed.length === 0 ? (
              <div className="bar-empty">
                <History size={26} />
                <div>Переучётов пока нет</div>
                <p>Проведите первый — здесь появится история и расхождения.</p>
              </div>
            ) : (
              <div className="bar-menu-sheet">
                <div className="bar-menu-col">
                  {completed.map((row) => (
                    <button type="button" className="bar-menu-line bc-history-line"
                            key={row.id} onClick={() => void openDetail(row.id)}>
                      <span className="bar-menu-line-head">
                        <span className="bar-menu-line-name">{shortDate(row.counted_at)}</span>
                        <span className="bar-menu-line-dots" aria-hidden="true" />
                        <span className="bar-menu-line-price">
                          {row.revenue != null ? money(row.revenue, currency) : 'без выручки'}
                        </span>
                      </span>
                      <span className="bar-menu-line-sub">
                        <span>{row.counted} из {row.positions} поз.</span>
                        {row.shortage_value > 0 && (
                          <span className="bc-variance-neg">
                            недостача {money(row.shortage_value, currency)}
                          </span>
                        )}
                        {row.surplus_value > 0 && (
                          <span className="bc-variance-pos">
                            излишек {money(row.surplus_value, currency)}
                          </span>
                        )}
                        {row.markup != null && <span>наценка ×{num(row.markup, 2)}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )
          )}
        </>
      )}

      {orderOpen && (
        <Modal title="Заявка поставщику" onClose={() => setOrderOpen(false)} maxWidth={620}
               footer={<div className="btn-group bar-modal-actions">
                 <button className="btn btn-secondary" onClick={() => setOrderOpen(false)}>
                   Закрыть
                 </button>
                 <button className="btn btn-primary" disabled={!order?.available || !order.groups.length}
                         onClick={() => void copyOrder()}>
                   <Copy size={16} /> {copied ? 'Скопировано' : 'Скопировать'}
                 </button>
               </div>}>
          <div className="bar-segments" role="tablist" aria-label="Горизонт заявки">
            {[7, 14, 30].map((days) => (
              <button type="button" key={days} role="tab"
                      className={`bar-segment${cover === days ? ' active' : ''}`}
                      onClick={() => { setCover(days); void openOrder(days) }}>
                {days} дн.
              </button>
            ))}
          </div>
          {!order ? (
            <div className="bar-empty">Собираю заявку…</div>
          ) : !order.available ? (
            <div className="bar-empty">
              <ClipboardList size={26} />
              <div>Пока не из чего собрать</div>
              <p>{order.reason}</p>
            </div>
          ) : order.groups.length === 0 ? (
            <div className="bar-empty">
              <div>Всё хватает</div>
              <p>Остатка достаточно на выбранный горизонт.</p>
            </div>
          ) : (
            <>
              <div className="bar-menu-meta">
                <span>расход за {order.period_days} дн.</span>
                <span className="bar-dot">·</span>
                <span>позиций: <b>{order.items_count}</b></span>
              </div>
              {order.groups.map((group) => (
                <div className="bc-order-group" key={group.group}>
                  <div className="bar-section-head">
                    <h3>{group.group}</h3>
                    <span className="bc-order-sum">{money(group.sum, currency)}</span>
                  </div>
                  {group.items.map((item) => (
                    <div className="bc-order-row" key={item.product_id}>
                      <span className="bc-order-name">{item.name}</span>
                      <span className="bc-order-meta">
                        нужно {num(item.need_display)} {item.unit}
                        {' · '}остаток {num(item.stock_display)} {item.unit}
                        {item.supplier ? ` · ${item.supplier}` : ''}
                      </span>
                      <span className="bc-order-qty">
                        {item.packs} {item.unit === 'шт' ? 'шт' : 'уп.'}
                      </span>
                      <span className="bc-order-money">{money(item.sum, currency)}</span>
                    </div>
                  ))}
                </div>
              ))}
              <div className="bar-form-calc">
                <span>Итого <b>{money(order.total, currency)}</b></span>
              </div>
            </>
          )}
        </Modal>
      )}

      {completeOpen && draft && (
        <Modal title="Завершить переучёт" onClose={() => setCompleteOpen(false)} maxWidth={520}
               footer={<div className="btn-group bar-modal-actions">
                 <button className="btn btn-secondary" onClick={() => setCompleteOpen(false)}>
                   Отмена
                 </button>
                 <button className="btn btn-primary" disabled={busy}
                         onClick={() => void complete()}>
                   <Check size={16} /> {busy ? 'Провожу…' : 'Провести'}
                 </button>
               </div>}>
          <div className="bar-menu-meta">
            <span>посчитано <b>{local.counted}</b> из <b>{total}</b></span>
            {total - local.counted > 0 && (
              <>
                <span className="bar-dot">·</span>
                <span className="bar-menu-meta-warn">
                  {total - local.counted} останутся без изменений
                </span>
              </>
            )}
          </div>
          <div className="bar-form-calc">
            <span>Недостача <b>{money(local.shortage, currency)}</b></span>
            <span>Излишек <b>{money(local.surplus, currency)}</b></span>
          </div>
          <div className="bar-form-grid">
            <label className="bar-field"><span>Выручка за период, {currency}</span>
              <input className="form-input" inputMode="decimal" value={revenue}
                     placeholder="необязательно"
                     onChange={(e) => setRevenue(e.target.value)} />
            </label>
            <label className="bar-field"><span>Заметка</span>
              <input className="form-input" value={note}
                     placeholder="необязательно"
                     onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
          <p className="bar-note">
            Выручка нужна для наценки и фудкоста; приход за период сервер посчитает
            по ТТН сам. Остаток изменится только у посчитанных позиций.
          </p>
        </Modal>
      )}

      {detail && (
        <Modal title={`Переучёт · ${shortDate(detail.counted_at)}`}
               onClose={() => setDetail(null)} maxWidth={620}
               footer={<div className="btn-group bar-modal-actions">
                 <button className="btn btn-secondary" onClick={() => setDetail(null)}>
                   Закрыть
                 </button>
               </div>}>
          <div className="bar-menu-meta">
            <span>{detail.counted} из {detail.positions} поз.</span>
            <span className="bar-dot">·</span>
            <span>приход с НДС {money(detail.purchases, currency)}</span>
            {detail.revenue != null && (
              <>
                <span className="bar-dot">·</span>
                <span>выручка {money(detail.revenue, currency)}</span>
              </>
            )}
          </div>
          <div className="bc-recount-lines">
            {(detail.items || [])
              .filter((item) => item.actual_base != null)
              .map((item: BcRecountItem) => (
                <div className="bc-recount-line" key={item.id}>
                  <span className="bc-recount-name">{item.name}</span>
                  <span className="bc-recount-nums">
                    {num(display(item.expected_base, item.unit))} →{' '}
                    {num(display(item.actual_base ?? 0, item.unit))} {item.unit}
                  </span>
                  {item.variance_base != null && item.variance_base !== 0 && (
                    <span className={item.variance_base < 0 ? 'bc-variance-neg' : 'bc-variance-pos'}>
                      {item.variance_base < 0 ? '−' : '+'}
                      {money(Math.abs(item.variance_value), currency)}
                    </span>
                  )}
                </div>
              ))}
          </div>
          <div className="bar-form-calc">
            <span>Недостача <b>{money(detail.shortage_value, currency)}</b></span>
            <span>Излишек <b>{money(detail.surplus_value, currency)}</b></span>
            {detail.markup != null && <span>Наценка <b>×{num(detail.markup, 2)}</b></span>}
            {detail.foodcost != null && <span>Фудкост <b>{num(detail.foodcost, 1)}%</b></span>}
          </div>
          {detail.note && <p className="bar-note">{detail.note}</p>}
        </Modal>
      )}
    </main>
  )
}
