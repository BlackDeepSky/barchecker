import { useEffect, useMemo, useRef, useState } from 'react'
import { FileUp, Loader2, Plus, Save, Trash2, Truck, X } from 'lucide-react'
import Modal from '../components/Modal'
import {
  bcApi, type BcDelivery, type BcDeliveryIn, type BcProduct,
} from './api'
import { plural, volumeText } from './columns'
import './barchecker.css'

type DraftLine = { product_id: number; qty: string; price_net: string }
type Draft = {
  supplier: string
  doc_no: string
  doc_date: string
  vat_pct: string
  note: string
  lines: DraftLine[]
}

const num = (value: string | number) =>
  Number(String(value).replace(',', '.').trim()) || 0

/** Сегодняшняя дата по местному времени: у Минска UTC+3, ISO-дата может отстать. */
function today(): string {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

function newDraft(): Draft {
  return {
    supplier: '', doc_no: '', doc_date: today(), vat_pct: '20', note: '',
    lines: [{ product_id: 0, qty: '1', price_net: '' }],
  }
}

const money = (value: number, currency: string) =>
  `${value.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`

const shortDate = (iso: string) => {
  const [y, m, d] = iso.split('-')
  return y && m && d ? `${d}.${m}.${y}` : iso
}

const isoFromRu = (value: string) => {
  const [d, m, y] = (value || '').split('.')
  return d && m && y ? `${y}-${m}-${d}` : ''
}

/** «Ноябрь 2026» для заголовка колонки месяца. */
const monthLabel = (key: string) => {
  const parsed = new Date(`${key}-01T00:00:00`)
  if (Number.isNaN(parsed.getTime())) return key
  const label = parsed.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' })
    .replace(/\s*г\.$/, '')
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** Приходы: журнал ТТН, из которого продукты получают цену, а склад — количество. */
export default function Deliveries({
  products, currency, onSaved,
}: {
  products: BcProduct[]
  currency: string
  onSaved: () => Promise<void> | void
}) {
  const [rows, setRows] = useState<BcDelivery[]>([])
  const [suppliers, setSuppliers] = useState<string[]>([])
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<Draft | null>(null)
  const [detail, setDetail] = useState<BcDelivery | null>(null)
  const [scanInfo, setScanInfo] = useState('')
  const [scanning, setScanning] = useState(false)
  const scanInput = useRef<HTMLInputElement | null>(null)

  const showToast = (text: string) => {
    setToast(text)
    window.setTimeout(() => setToast(''), 2500)
  }

  const load = async () => {
    try {
      const [list, names] = await Promise.all([bcApi.deliveries(), bcApi.suppliers()])
      setRows(list.deliveries)
      setSuppliers(names.suppliers)
      setError('')
    } catch (e: any) {
      setError(e.message || 'Не удалось загрузить приходы')
    }
  }
  useEffect(() => { void load() }, [])

  const groups = useMemo(() => {
    const map = new Map<string, BcDelivery[]>()
    rows.forEach((row) => {
      const key = row.doc_date.slice(0, 7)
      const list = map.get(key) || []
      list.push(row)
      map.set(key, list)
    })
    return [...map.entries()]
  }, [rows])

  const month = today().slice(0, 7)
  const monthTotal = useMemo(
    () => rows.filter((r) => r.doc_date.startsWith(month))
      .reduce((sum, r) => sum + r.total_gross, 0),
    [rows, month],
  )

  const openNew = () => {
    setError('')
    setScanInfo('')
    setForm(newDraft())
  }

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
      const priced = doc.lines.find((line) => line.price_net && line.price_gross)
      const derivedVat = priced && priced.price_net
        ? Math.round((Number(priced.price_gross) / Number(priced.price_net) - 1) * 100)
        : null
      const vat = derivedVat != null && derivedVat >= 0 && derivedVat <= 60
        ? derivedVat
        : 20
      setForm({
        supplier: doc.supplier || '',
        doc_no: doc.doc_number || '',
        doc_date: isoFromRu(doc.doc_date) || today(),
        vat_pct: String(vat),
        note: '',
        lines: doc.lines.map((line) => ({
          product_id: line.product_id || 0,
          qty: line.qty != null ? String(line.qty) : '1',
          price_net: line.price_net != null ? String(line.price_net) : '',
        })),
      })
      setScanInfo(
        `Распознано строк: ${doc.lines.length}`
        + (doc.supplier ? ` · ${doc.supplier}` : '')
        + (result.documents.length > 1 ? ` · документ 1 из ${result.documents.length}` : ''),
      )
    } catch (e: any) {
      setError(e.message || 'Не удалось распознать скан')
    } finally {
      setScanning(false)
    }
  }

  const openDetail = async (id: number) => {
    try {
      setDetail(await bcApi.delivery(id))
    } catch (e: any) {
      setError(e.message || 'Не удалось открыть приход')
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
      price_net: product?.price != null ? String(product.price) : '',
      qty: form?.lines[index]?.qty || '1',
    })
  }

  const draftNet = form
    ? form.lines.reduce((sum, line) => sum + num(line.qty) * num(line.price_net), 0)
    : 0
  const draftVat = form
    ? draftNet * Math.max(0, Math.min(60, num(form.vat_pct))) / 100
    : 0
  const draftValid = !!form
    && form.supplier.trim().length > 0
    && form.doc_date.length === 10
    && form.lines.length > 0
    && form.lines.every((line) =>
      line.product_id > 0 && num(line.qty) > 0 && num(line.price_net) >= 0)

  const save = async () => {
    if (!form || !draftValid) return
    setBusy(true)
    try {
      const payload: BcDeliveryIn = {
        supplier: form.supplier.trim(),
        doc_no: form.doc_no.trim(),
        doc_date: form.doc_date,
        vat_pct: Math.max(0, Math.min(60, num(form.vat_pct))),
        note: form.note.trim(),
        lines: form.lines.map((line) => ({
          product_id: line.product_id,
          qty: num(line.qty),
          price_net: num(line.price_net),
        })),
      }
      await bcApi.createDelivery(payload)
      setForm(null)
      await load()
      await onSaved()
      showToast('Приход сохранён')
    } catch (e: any) {
      setError(e.message || 'Не удалось сохранить приход')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (delivery: BcDelivery) => {
    if (!window.confirm(
      `Удалить приход «${delivery.supplier}» от ${shortDate(delivery.doc_date)}? `
      + 'Количество вернётся со склада, цена продукта пересчитается по прошлому приходу.')) return
    setBusy(true)
    try {
      await bcApi.deleteDelivery(delivery.id)
      setDetail(null)
      await load()
      await onSaved()
      showToast('Приход удалён')
    } catch (e: any) {
      setError(e.message || 'Не удалось удалить приход')
    } finally {
      setBusy(false)
    }
  }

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
        <div className="bar-menu-meta">
          <span><b>{rows.length}</b> {plural(rows.length, ['приход', 'прихода', 'приходов'])}</span>
          <span className="bar-dot">·</span>
          <span>за месяц <b>{money(monthTotal, currency)}</b></span>
        </div>
        <div className="btn-group">
          <button type="button" className="btn btn-secondary" disabled={scanning}
                  onClick={() => scanInput.current?.click()}>
            {scanning ? <Loader2 size={16} className="bar-spin" /> : <FileUp size={16} />}
            {scanning ? 'Распознаю…' : 'Скан ТТН'}
          </button>
          <button type="button" className="btn btn-primary" onClick={openNew}>
            <Plus size={16} /> Приход
          </button>
        </div>
        <input ref={scanInput} type="file" hidden
               accept="application/pdf,image/jpeg,image/png,image/webp"
               onChange={(e) => {
                 void handleScan(e.target.files?.[0])
                 e.currentTarget.value = ''
               }} />
      </div>

      {rows.length === 0 ? (
        <div className="bar-empty">
          <Truck size={26} />
          <div>Приходов пока нет</div>
          <p>Внесите ТТН: цены и количества попадут в продукты и на склад.</p>
          <button type="button" className="btn btn-primary" onClick={openNew}>
            <Plus size={16} /> Внести приход
          </button>
        </div>
      ) : (
        <div className="bar-menu-sheet">
          {groups.map(([key, list]) => (
            <div className="bar-menu-col" key={key}>
              <h2 className="bar-menu-col-title">{monthLabel(key)}</h2>
              {list.map((row) => (
                <button type="button" className="bar-menu-line bc-delivery-line"
                        key={row.id} onClick={() => void openDetail(row.id)}>
                  <span className="bar-menu-line-head">
                    <span className="bar-menu-line-name">{row.supplier}</span>
                    <span className="bar-menu-line-dots" aria-hidden="true" />
                    <span className="bar-menu-line-price">
                      {money(row.total_gross, row.currency || currency)}
                    </span>
                  </span>
                  <span className="bar-menu-line-sub">
                    <span>
                      {shortDate(row.doc_date)}
                      {row.doc_no ? ` · № ${row.doc_no}` : ''}
                    </span>
                    <span>
                      {row.positions} поз. · без НДС {money(row.total_net, row.currency || currency)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      {form && (
        <Modal title="Новый приход" onClose={() => { setForm(null); setScanInfo('') }} maxWidth={640}
               footer={<div className="btn-group bar-modal-actions">
                 <button className="btn btn-secondary" onClick={() => setForm(null)}>Отмена</button>
                 <button className="btn btn-primary" disabled={busy || !draftValid}
                         onClick={() => void save()}>
                   <Save size={16} /> {busy ? 'Сохраняю…' : 'Сохранить'}
                 </button>
               </div>}>
          {scanInfo && <div className="bar-message bc-scan-info">{scanInfo}</div>}
          <div className="bar-form-grid">
            <label className="bar-field"><span>Поставщик</span>
              <input className="form-input" list="bc-suppliers" value={form.supplier}
                     placeholder="ООО «Поставщик»"
                     onChange={(e) => setForm({ ...form, supplier: e.target.value })} />
              <datalist id="bc-suppliers">
                {suppliers.map((name) => <option key={name} value={name} />)}
              </datalist>
            </label>
            <label className="bar-field"><span>Номер ТТН</span>
              <input className="form-input" value={form.doc_no}
                     placeholder="0214256"
                     onChange={(e) => setForm({ ...form, doc_no: e.target.value })} />
            </label>
            <label className="bar-field"><span>Дата</span>
              <input className="form-input" type="date" value={form.doc_date}
                     onChange={(e) => setForm({ ...form, doc_date: e.target.value })} />
            </label>
            <label className="bar-field"><span>НДС, %</span>
              <input className="form-input" inputMode="decimal" value={form.vat_pct}
                     onChange={(e) => setForm({ ...form, vat_pct: e.target.value })} />
            </label>
          </div>

          <div className="bar-ingredients">
            <div className="bar-section-head">
              <h3>Строки</h3>
              <button type="button" className="bar-link"
                      onClick={() => setForm({
                        ...form,
                        lines: [...form.lines,
                          { product_id: 0, qty: '1', price_net: '' }],
                      })}>
                <Plus size={14} /> Строка
              </button>
            </div>
            {products.length === 0 && (
              <div className="bar-note">
                Сначала добавьте продукты на вкладке «Продукты».
              </div>
            )}
            {form.lines.map((line, index) => {
              const product = products.find((p) => p.id === line.product_id)
              const lineNet = num(line.qty) * num(line.price_net)
              return (
                <div className="bc-delivery-row" key={index}>
                  <select className="form-input bc-delivery-product"
                          value={line.product_id || 0}
                          onChange={(e) => pickProduct(index, Number(e.target.value))}>
                    <option value={0}>— продукт —</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.volume != null ? ` · ${volumeText(p.volume, p.unit)}` : ''}
                      </option>
                    ))}
                  </select>
                  <input className="form-input" inputMode="decimal"
                         placeholder="кол-во"
                         title={`Количество упаковок${product ? `, ${product.unit}` : ''}`}
                         value={line.qty}
                         onChange={(e) => patchLine(index, { qty: e.target.value })} />
                  <input className="form-input" inputMode="decimal"
                         placeholder="цена без НДС"
                         value={line.price_net}
                         onChange={(e) => patchLine(index, { price_net: e.target.value })} />
                  <button type="button" className="bar-action" aria-label="Убрать строку"
                          onClick={() => setForm({
                            ...form,
                            lines: form.lines.filter((_, i) => i !== index),
                          })}>
                    <Trash2 size={16} />
                  </button>
                  {lineNet > 0 && (
                    <span className="bc-delivery-line-total">
                      {num(line.qty)} × {num(line.price_net).toLocaleString('ru-RU', {
                        minimumFractionDigits: 2, maximumFractionDigits: 2,
                      })} = {money(lineNet, currency)}
                    </span>
                  )}
                </div>
              )
            })}
            <div className="bar-form-calc">
              <span>Без НДС <b>{money(draftNet, currency)}</b></span>
              <span>НДС <b>{money(draftVat, currency)}</b></span>
              <span>С НДС <b>{money(draftNet + draftVat, currency)}</b></span>
            </div>
          </div>

          <label className="bar-field" style={{ marginTop: 10 }}><span>Заметка</span>
            <input className="form-input" value={form.note}
                   placeholder="Необязательно"
                   onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </label>
          <p className="bar-note">
            Количество — в упаковках. Цена — за упаковку без НДС: из неё считается
            себестоимость, а с НДС показывается в сумме прихода.
          </p>
        </Modal>
      )}

      {detail && (
        <Modal title={`Приход · ${detail.supplier}`} onClose={() => setDetail(null)}
               maxWidth={640}
               footer={<div className="btn-group bar-modal-actions">
                 <button className="btn btn-danger" disabled={busy}
                         onClick={() => void remove(detail)}>
                   <Trash2 size={16} /> Удалить
                 </button>
                 <button className="btn btn-secondary" onClick={() => setDetail(null)}>
                   Закрыть
                 </button>
               </div>}>
          <div className="bar-menu-meta">
            <span>{shortDate(detail.doc_date)}</span>
            <span className="bar-dot">·</span>
            <span>{detail.doc_no ? `№ ${detail.doc_no}` : 'без номера'}</span>
            <span className="bar-dot">·</span>
            <span>НДС {detail.vat_pct}%</span>
          </div>
          <div className="bc-delivery-lines">
            {detail.lines?.map((line) => (
              <div className="bc-delivery-line-row" key={line.id}>
                <span className="bc-delivery-line-name">{line.name}</span>
                <span className="bc-delivery-line-qty">
                  {line.qty} {line.unit === 'шт'
                    ? 'шт'
                    : `уп. × ${(line.volume ?? 0).toLocaleString('ru-RU')} ${line.unit}`}
                </span>
                <span className="bc-delivery-line-money">
                  {money(line.total_net, detail.currency)}
                </span>
              </div>
            ))}
          </div>
          <div className="bar-form-calc">
            <span>Без НДС <b>{money(detail.total_net, detail.currency)}</b></span>
            <span>С НДС <b>{money(detail.total_gross, detail.currency)}</b></span>
          </div>
          {detail.note && <p className="bar-note">{detail.note}</p>}
        </Modal>
      )}
    </main>
  )
}
