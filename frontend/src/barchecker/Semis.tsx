import { useEffect, useMemo, useState } from 'react'
import { Check, FlaskConical, Plus, Save, Trash2, X } from 'lucide-react'
import Modal from '../components/Modal'
import { bcApi, type BcProduct, type BcSemi } from './api'
import { plural, volumeText } from './columns'
import './barchecker.css'

type DraftLine = { component_id: number; qty: string }
type Draft = {
  id?: number
  name: string
  volume: string
  unit: 'л' | 'кг'
  lines: DraftLine[]
}

const num = (value: number | null | undefined, digits = 2) =>
  value == null ? '—' : value.toLocaleString('ru-RU', { maximumFractionDigits: digits })

function lineCost(product: BcProduct | undefined, qty: number): number {
  if (!product || product.price == null || !qty) return 0
  if (product.unit === 'шт') return qty * product.price
  if (!product.volume) return 0
  return qty / (product.volume * 1000) * product.price
}

const empty = (): Draft => ({ name: '', volume: '0,5', unit: 'л', lines: [] })

/** Полуфабрикаты: сиропы, настойки. Цена считается из состава, не вводится. */
export default function Semis({
  products, currency, onChanged,
}: {
  products: BcProduct[]
  currency: string
  onChanged: () => Promise<void> | void
}) {
  const [rows, setRows] = useState<BcSemi[]>([])
  const [form, setForm] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)

  const showToast = (text: string) => {
    setToast(text)
    window.setTimeout(() => setToast(''), 2500)
  }

  const load = async () => {
    try {
      setRows((await bcApi.semis()).semis)
      setError('')
    } catch (e: any) {
      setError(e.message || 'Не удалось загрузить полуфабрикаты')
    }
  }
  useEffect(() => { void load() }, [])

  const openNew = () => setForm(empty())
  const openEdit = (semi: BcSemi) => setForm({
    id: semi.id,
    name: semi.name,
    volume: semi.volume != null ? String(semi.volume).replace('.', ',') : '',
    unit: semi.unit === 'кг' ? 'кг' : 'л',
    lines: (semi.lines || []).map((line) => ({
      component_id: line.component_id,
      qty: String(line.qty),
    })),
  })

  const draftCost = useMemo(() => {
    if (!form) return 0
    return (form.lines || []).reduce((sum, line) => {
      const product = products.find((p) => p.id === line.component_id)
      return sum + lineCost(product, Number(line.qty.replace(',', '.')) || 0)
    }, 0)
  }, [form, products])

  const valid = Boolean(form)
    && form!.name.trim().length > 0
    && Number(String(form!.volume).replace(',', '.')) > 0
    && (form!.lines || []).length > 0
    && form!.lines.every((line) =>
      line.component_id > 0 && (Number(line.qty.replace(',', '.')) || 0) > 0)

  const save = async () => {
    if (!form || !valid) return
    setBusy(true)
    try {
      const payload = {
        name: form.name.trim(),
        volume: Number(String(form.volume).replace(',', '.')) || 0,
        unit: form.unit,
        lines: form.lines.map((line) => ({
          component_id: line.component_id,
          qty: Number(line.qty.replace(',', '.')) || 0,
        })),
      }
      if (form.id) await bcApi.updateSemi(form.id, payload)
      else await bcApi.createSemi(payload)
      setForm(null)
      await load()
      await onChanged()
      showToast('Полуфабрикат сохранён')
    } catch (e: any) {
      setError(e.message || 'Не удалось сохранить полуфабрикат')
    } finally {
      setBusy(false)
    }
  }

  const remove = async (semi: BcSemi) => {
    if (!window.confirm(`Удалить «${semi.name}»?`)) return
    setBusy(true)
    try {
      await bcApi.deleteSemi(semi.id)
      await load()
      await onChanged()
      showToast('Полуфабрикат удалён')
    } catch (e: any) {
      setError(e.message || 'Не удалось удалить полуфабрикат')
    } finally {
      setBusy(false)
    }
  }

  const components = products.filter((p) => !form?.id || p.id !== form.id)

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
          <span><b>{rows.length}</b> {plural(rows.length, ['полуфабрикат', 'полуфабриката', 'полуфабрикатов'])}</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={openNew}>
          <Plus size={16} /> Полуфабрикат
        </button>
      </div>

      {rows.length === 0 ? (
        <div className="bar-empty">
          <FlaskConical size={26} />
          <div>Полуфабрикатов пока нет</div>
          <p>Сироп, настойка, соус: состав задаётся один раз, цена считается сама.</p>
          <button type="button" className="btn btn-primary" onClick={openNew}>
            <Plus size={16} /> Создать
          </button>
        </div>
      ) : (
        <div className="bar-menu-sheet">
          <div className="bar-menu-col">
            {rows.map((semi) => (
              <button type="button" className="bar-menu-line bc-semi-line"
                      key={semi.id} onClick={() => openEdit(semi)}>
                <span className="bar-menu-line-head">
                  <span className="bar-menu-line-name">{semi.name}</span>
                  <span className="bar-menu-line-dots" aria-hidden="true" />
                  <span className="bar-menu-line-price">
                    {semi.cost != null ? `${num(semi.cost)} ${currency}` : '—'}
                  </span>
                </span>
                <span className="bar-menu-line-sub">
                  <span>партия {semi.volume != null ? volumeText(semi.volume, semi.unit) : '—'}</span>
                  <span>{(semi.lines || []).length} {plural((semi.lines || []).length, ['компонент', 'компонента', 'компонентов'])}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {form && (
        <Modal title={form.id ? 'Полуфабрикат' : 'Новый полуфабрикат'}
               onClose={() => setForm(null)} maxWidth={600}
               footer={<div className="btn-group bar-modal-actions">
                 {form.id && (
                   <button className="btn btn-danger" disabled={busy}
                           onClick={() => {
                             const semi = rows.find((s) => s.id === form.id)
                             if (semi) void remove(semi)
                           }}>
                     <Trash2 size={16} /> Удалить
                   </button>
                 )}
                 <button className="btn btn-secondary" onClick={() => setForm(null)}>
                   Отмена
                 </button>
                 <button className="btn btn-primary" disabled={busy || !valid}
                         onClick={() => void save()}>
                   <Check size={16} /> {busy ? 'Сохраняю…' : 'Сохранить'}
                 </button>
               </div>}>
          <div className="bar-form-grid">
            <label className="bar-field"><span>Название</span>
              <input className="form-input" value={form.name}
                     placeholder="Сироп лайма"
                     onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="bar-field"><span>Объём партии</span>
              <input className="form-input" inputMode="decimal" value={form.volume}
                     onChange={(e) => setForm({ ...form, volume: e.target.value })} />
            </label>
            <label className="bar-field"><span>Единица</span>
              <select className="form-input" value={form.unit}
                      onChange={(e) => setForm({
                        ...form, unit: e.target.value as 'л' | 'кг',
                      })}>
                <option value="л">литр</option>
                <option value="кг">килограмм</option>
              </select>
            </label>
          </div>

          <div className="bar-ingredients">
            <div className="bar-section-head">
              <h3>Состав</h3>
              <button type="button" className="bar-link"
                      onClick={() => setForm({
                        ...form,
                        lines: [...form.lines, { component_id: 0, qty: '' }],
                      })}>
                <Plus size={14} /> Компонент
              </button>
            </div>
            {components.length === 0 && (
              <div className="bar-note">
                Сначала добавьте продукты или другой полуфабрикат.
              </div>
            )}
            {form.lines.map((line, index) => {
              const product = products.find((p) => p.id === line.component_id)
              const lineNet = lineCost(product, Number(line.qty.replace(',', '.')) || 0)
              return (
                <div className="bc-semi-row" key={index}>
                  <select className="form-input bc-semi-product"
                          value={line.component_id || 0}
                          onChange={(e) => {
                            const lines = [...form.lines]
                            lines[index] = {
                              ...lines[index], component_id: Number(e.target.value),
                            }
                            setForm({ ...form, lines })
                          }}>
                    <option value={0}>— компонент —</option>
                    {components.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.is_semi ? ' · п/ф' : ''}
                        {p.volume != null ? ` · ${volumeText(p.volume, p.unit)}` : ''}
                      </option>
                    ))}
                  </select>
                  <input className="form-input" inputMode="decimal"
                         placeholder={product?.unit === 'шт' ? 'шт' : 'мл/г'}
                         value={line.qty}
                         onChange={(e) => {
                           const lines = [...form.lines]
                           lines[index] = { ...lines[index], qty: e.target.value }
                           setForm({ ...form, lines })
                         }} />
                  <button type="button" className="bar-action" aria-label="Убрать"
                          onClick={() => setForm({
                            ...form,
                            lines: form.lines.filter((_, i) => i !== index),
                          })}>
                    <Trash2 size={16} />
                  </button>
                  {lineNet > 0 && (
                    <span className="bc-semi-line-cost">
                      = {num(lineNet)} {currency}
                    </span>
                  )}
                </div>
              )
            })}
            <div className="bar-form-calc">
              <span>Партия <b>{num(draftCost)} {currency}</b></span>
              {Number(String(form.volume).replace(',', '.')) > 0 && (
                <span>
                  за 1 {form.unit}{' '}
                  <b>{num(draftCost / (Number(String(form.volume).replace(',', '.')) || 1))} {currency}</b>
                </span>
              )}
            </div>
          </div>
          <p className="bar-note">
            Цена полуфабриката считается из состава: в меню он подставляется как
            обычный продукт. Количество — в мл/г или шт, как в составе позиции.
          </p>
        </Modal>
      )}
    </main>
  )
}
