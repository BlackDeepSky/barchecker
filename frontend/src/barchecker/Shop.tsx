import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft, ChevronRight, FileUp, Loader2, Plus, ShoppingBasket, Trash2, X,
} from 'lucide-react'
import Modal from '../components/Modal'
import { bcApi, type BcProduct, type BcShopPurchase, type BcShopSummary } from './api'
import { plural } from './columns'
import './barchecker.css'

type DraftLine = {
  kind: 'stock' | 'expense'
  product_id: number
  name: string
  qty: string
  unit: string
  price: string
  category: string
}

const money = (value: number | null | undefined, currency: string) =>
  value == null ? '—' : `${value.toLocaleString('ru-RU', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })} ${currency}`

const num = (value: number, digits = 3) =>
  value.toLocaleString('ru-RU', { maximumFractionDigits: digits })

const isoToday = () => {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

const mondayOf = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`)
  const shift = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - shift)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const shiftWeek = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00`)
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const shortDate = (iso: string) => {
  const [y, m, d] = iso.split('-')
  return y && m && d ? `${d}.${m}.${y}` : iso
}

const isoFromRu = (value: string) => {
  const [d, m, y] = (value || '').split('.')
  return d && m && y ? `${y}-${m}-${d}` : ''
}

const weekLabel = (start: string, end: string) => {
  const a = new Date(`${start}T00:00:00`)
  const b = new Date(`${end}T00:00:00`)
  const month = b.toLocaleDateString('ru-RU', { month: 'long' })
  return `${a.getDate()}–${b.getDate()} ${month} ${b.getFullYear()}`
}

const emptyLine = (): DraftLine => ({
  kind: 'stock', product_id: 0, name: '', qty: '1', unit: 'шт', price: '', category: 'Хозтовары',
})

/** Магазин: покупки в магазине — складские строки и расходы. */
export default function Shop({
  products, currency, onChanged,
}: {
  products: BcProduct[]
  currency: string
  onChanged: () => Promise<void> | void
}) {
  const [week, setWeek] = useState(() => mondayOf(isoToday()))
  const [data, setData] = useState<BcShopSummary | null>(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<{
    date: string; store: string; note: string; lines: DraftLine[]
  } | null>(null)
  const [scanInfo, setScanInfo] = useState('')
  const [scanning, setScanning] = useState(false)
  const scanInput = useRef<HTMLInputElement | null>(null)

  const showToast = (text: string) => {
    setToast(text)
    window.setTimeout(() => setToast(''), 2500)
  }

  const load = async (target = week) => {
    try {
      setData(await bcApi.shop(target))
      setError('')
    } catch (e: any) {
      setError(e.message || 'Не удалось загрузить покупки')
    }
  }
  useEffect(() => { void load(week) }, [week])

  const openNew = () => {
    setError('')
    setScanInfo('')
    setForm({ date: isoToday(), store: '', note: '', lines: [emptyLine()] })
  }

  const handleScan = async (file?: File | null) => {
    if (!file) return
    setScanning(true)
    setError('')
    try {
      const result = await bcApi.scanReceipt(file)
      if (result.lines.length === 0) {
        setError('На чеке не нашлось товарных строк')
        return
      }
      setForm({
        date: isoFromRu(result.date) || isoToday(),
        store: result.store || '',
        note: '',
        lines: result.lines.map((line) => ({
          kind: line.is_stock ? 'stock' : 'expense',
          product_id: line.product_id || 0,
          name: line.name,
          qty: String(line.qty || 1),
          unit: line.is_stock
            ? (line.unit === 'шт' ? 'шт' : 'уп.')
            : (line.unit || 'шт'),
          price: String(line.price ?? ''),
          category: line.category || 'Прочее',
        })),
      })
      setScanInfo(
        `Распознано строк: ${result.lines.length}`
        + (result.store ? ` · ${result.store}` : '')
        + (result.total != null ? ` · итого ${money(result.total, currency)}` : ''),
      )
    } catch (e: any) {
      setError(e.message || 'Не удалось распознать чек')
    } finally {
      setScanning(false)
    }
  }

  const patchLine = (index: number, patch: Partial<DraftLine>) => {
    if (!form) return
    const lines = [...form.lines]
    lines[index] = { ...lines[index], ...patch }
    setForm({ ...form, lines })
  }

  const pickProduct = (index: number, productId: number) => {
    const product = products.find((p) => p.id === productId)
    patchLine(index, {
      product_id: productId,
      unit: product ? (product.unit === 'шт' ? 'шт' : 'уп.') : 'шт',
      price: product?.price != null ? String(product.price) : '',
    })
  }

  const total = form
    ? form.lines.reduce((sum, line) =>
      sum + (Number(line.qty.replace(',', '.')) || 0)
        * (Number(line.price.replace(',', '.')) || 0), 0)
    : 0

  const valid = Boolean(form)
    && form!.lines.length > 0
    && form!.lines.every((line) => {
      const qty = Number(line.qty.replace(',', '.')) || 0
      const price = Number(line.price.replace(',', '.')) || 0
      return qty > 0 && price >= 0
        && (line.kind === 'stock' ? line.product_id > 0 : line.name.trim().length > 0)
    })

  const save = async () => {
    if (!form || !valid) return
    setBusy(true)
    try {
      const saved = await bcApi.createShop({
        date: form.date,
        store: form.store.trim(),
        note: form.note.trim(),
        items: form.lines.map((line) => ({
          product_id: line.kind === 'stock' ? line.product_id : null,
          name: line.kind === 'stock' ? '' : line.name.trim(),
          qty: Number(line.qty.replace(',', '.')) || 0,
          unit: line.kind === 'stock' ? line.unit : (line.unit || 'шт'),
          price: Number(line.price.replace(',', '.')) || 0,
          is_stock: line.kind === 'stock',
          expense_category: line.kind === 'expense' ? line.category : '',
        })),
      })
      setForm(null)
      setWeek(mondayOf(saved.purchase_date))
      await load(mondayOf(saved.purchase_date))
      await onChanged()
      showToast('Покупка добавлена')
    } catch (e: any) {
      setError(e.message || 'Не удалось сохранить покупку')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (purchase: BcShopPurchase) => {
    if (!window.confirm(
      `Удалить покупку от ${shortDate(purchase.purchase_date)} на ${money(purchase.total, currency)}?`)) return
    setBusy(true)
    try {
      await bcApi.deleteShop(purchase.id)
      await load()
      await onChanged()
      showToast('Покупка удалена')
    } catch (e: any) {
      setError(e.message || 'Не удалось удалить покупку')
    } finally {
      setBusy(false)
    }
  }

  const lines = useMemo(() => form?.lines || [], [form])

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
      {toast && <div className="bar-toast">{toast}</div>}

      <div className="bar-menu-controls">
        <div className="bc-week-nav">
          <button type="button" className="bar-action" aria-label="Предыдущая неделя"
                  onClick={() => setWeek(shiftWeek(week, -7))}>
            <ChevronLeft size={18} />
          </button>
          <button type="button" className="bar-link"
                  onClick={() => setWeek(mondayOf(isoToday()))}>
            {data ? weekLabel(data.week_start, data.week_end) : '…'}
          </button>
          <button type="button" className="bar-action" aria-label="Следующая неделя"
                  onClick={() => setWeek(shiftWeek(week, 7))}>
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="btn-group">
          <button type="button" className="btn btn-secondary" disabled={scanning}
                  onClick={() => scanInput.current?.click()}>
            {scanning ? <Loader2 size={16} className="bar-spin" /> : <FileUp size={16} />}
            {scanning ? 'Распознаю…' : 'Скан чека'}
          </button>
          <button type="button" className="btn btn-primary" onClick={openNew}>
            <Plus size={16} /> Покупка
          </button>
        </div>
        <input ref={scanInput} type="file" hidden
               accept="application/pdf,image/jpeg,image/png,image/webp"
               onChange={(e) => {
                 void handleScan(e.target.files?.[0])
                 e.currentTarget.value = ''
               }} />
      </div>

      <div className="bar-kpis bar-kpis-3">
        <div className="bar-kpi">
          <span>Потрачено</span>
          <b>{money(data?.spent, currency)}</b>
          <small>магазин + поставки</small>
        </div>
        <div className="bar-kpi">
          <span>Магазин</span>
          <b>{money(data?.store_total, currency)}</b>
          <small>{data?.purchases.length ?? 0} {plural(data?.purchases.length ?? 0, ['покупка', 'покупки', 'покупок'])}</small>
        </div>
        <div className="bar-kpi">
          <span>Поставки</span>
          <b>{money(data?.supply_total, currency)}</b>
          <small>за неделю</small>
        </div>
      </div>

      {!data ? (
        <div className="bar-empty">Загружаю…</div>
      ) : data.purchases.length === 0 ? (
        <div className="bar-empty">
          <ShoppingBasket size={26} />
          <div>Покупок на этой неделе нет</div>
          <p>Добавьте чек: складские строки попадут в остаток, остальное — в расходы.</p>
          <button type="button" className="btn btn-primary" onClick={openNew}>
            <Plus size={16} /> Добавить покупку
          </button>
        </div>
      ) : (
        <div className="bc-shop-list">
          {data.purchases.map((purchase) => (
            <section className="bar-menu-sheet bc-shop-purchase" key={purchase.id}>
              <div className="bar-menu-col">
                <div className="bc-shop-head">
                  <div>
                    <b>{shortDate(purchase.purchase_date)}</b>
                    <span>{purchase.store || 'магазин'}</span>
                  </div>
                  <span className="bc-shop-total">{money(purchase.total, currency)}</span>
                  <button type="button" className="bar-action" aria-label="Удалить покупку"
                          disabled={busy} onClick={() => void remove(purchase)}>
                    <Trash2 size={15} />
                  </button>
                </div>
                {purchase.items.map((item) => (
                  <div className="bc-shop-item" key={item.id}>
                    <span className="bc-shop-name">{item.name}</span>
                    <span className="bc-shop-qty">
                      {num(item.qty)} × {money(item.price, currency)}
                    </span>
                    <span className="bc-shop-sum">{money(item.total, currency)}</span>
                    <span className={`bar-badge bc-shop-badge${item.is_stock ? ' is-stock' : ''}`}>
                      {item.is_stock ? 'склад' : (item.expense_category || 'расход')}
                    </span>
                  </div>
                ))}
                {purchase.note && <div className="bar-note">{purchase.note}</div>}
              </div>
            </section>
          ))}
        </div>
      )}

      {form && (
        <Modal title="Новая покупка" onClose={() => { setForm(null); setScanInfo('') }} maxWidth={660}
               footer={<div className="btn-group bar-modal-actions">
                 <button className="btn btn-secondary" onClick={() => setForm(null)}>
                   Отмена
                 </button>
                 <button className="btn btn-primary" disabled={busy || !valid}
                         onClick={() => void save()}>
                   <Plus size={16} /> {busy ? 'Сохраняю…' : 'Сохранить'}
                 </button>
               </div>}>
          {scanInfo && <div className="bar-message bc-scan-info">{scanInfo}</div>}
          <div className="bar-form-grid">
            <label className="bar-field"><span>Дата</span>
              <input className="form-input" type="date" value={form.date}
                     onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </label>
            <label className="bar-field"><span>Магазин</span>
              <input className="form-input" value={form.store}
                     placeholder="Евроопт, рынок…"
                     onChange={(e) => setForm({ ...form, store: e.target.value })} />
            </label>
          </div>

          <div className="bar-ingredients">
            <div className="bar-section-head">
              <h3>Строки</h3>
              <button type="button" className="bar-link"
                      onClick={() => setForm({ ...form, lines: [...form.lines, emptyLine()] })}>
                <Plus size={14} /> Строка
              </button>
            </div>
            {lines.map((line, index) => (
              <div className="bc-shop-row" key={index}>
                <select className="form-input bc-shop-kind" value={line.kind}
                        onChange={(e) => patchLine(index, {
                          kind: e.target.value as 'stock' | 'expense',
                          product_id: 0,
                          name: '',
                          unit: e.target.value === 'stock' ? 'шт' : 'шт',
                        })}>
                  <option value="stock">На склад</option>
                  <option value="expense">Расход</option>
                </select>

                {line.kind === 'stock' ? (
                  <select className="form-input bc-shop-product" value={line.product_id || 0}
                          onChange={(e) => pickProduct(index, Number(e.target.value))}>
                    <option value={0}>— продукт —</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.volume != null ? ` · ${num(p.volume)} ${p.unit}` : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input className="form-input bc-shop-product" value={line.name}
                         placeholder="салфетки, лампочки…"
                         onChange={(e) => patchLine(index, { name: e.target.value })} />
                )}

                <input className="form-input" inputMode="decimal" placeholder="кол-во"
                       value={line.qty}
                       onChange={(e) => patchLine(index, { qty: e.target.value })} />
                <span className="bc-shop-unit">{line.unit || 'шт'}</span>
                <input className="form-input" inputMode="decimal" placeholder="цена"
                       value={line.price}
                       onChange={(e) => patchLine(index, { price: e.target.value })} />

                {line.kind === 'expense' && (
                  <select className="form-input bc-shop-category" value={line.category}
                          onChange={(e) => patchLine(index, { category: e.target.value })}>
                    <option value="Хозтовары">Хозтовары</option>
                    <option value="Продукты">Продукты</option>
                    <option value="Прочее">Прочее</option>
                  </select>
                )}

                <button type="button" className="bar-action" aria-label="Убрать строку"
                        onClick={() => setForm({
                          ...form,
                          lines: form.lines.filter((_, i) => i !== index),
                        })}>
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            <div className="bar-form-calc">
              <span>Итого <b>{money(total, currency)}</b></span>
              <span>
                склад: {form.lines.filter((l) => l.kind === 'stock').length}
                {' · '}расход: {form.lines.filter((l) => l.kind === 'expense').length}
              </span>
            </div>
          </div>
          <p className="bar-note">
            «На склад» — товар из карточки продукта, количество попадёт в остаток.
            «Расход» — хозтовары и продукты без складского учёта.
          </p>
        </Modal>
      )}
    </main>
  )
}
