import { useEffect, useState } from 'react'
import { Plus, Save, Trash2, Wallet, X } from 'lucide-react'
import Modal from '../components/Modal'
import { bcApi, type BcFinance } from './api'
import './barchecker.css'

const money = (value: number | null | undefined, currency: string) =>
  value == null ? '—' : `${value.toLocaleString('ru-RU', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })} ${currency}`

const shortDate = (iso: string) => {
  const [y, m, d] = iso.split('-')
  return y && m && d ? `${d}.${m}.${y}` : iso
}

const currentMonth = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

const today = () => {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

/** Финансы: выручка, приход по ТТН, расходы и прибыль за месяц. */
export default function Finance({ currency }: { currency: string }) {
  const [month, setMonth] = useState(currentMonth())
  const [data, setData] = useState<BcFinance | null>(null)
  const [revenue, setRevenue] = useState('')
  const [revenueNote, setRevenueNote] = useState('')
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const [expenseOpen, setExpenseOpen] = useState(false)
  const [expense, setExpense] = useState({
    date: today(), category: '', amount: '', note: '',
  })

  const showToast = (text: string) => {
    setToast(text)
    window.setTimeout(() => setToast(''), 2500)
  }

  const apply = (next: BcFinance) => {
    setData(next)
    setRevenue(String(next.revenue))
    setRevenueNote(next.revenue_note || '')
    setError('')
  }

  const load = async (target = month) => {
    try {
      apply(await bcApi.finance(target))
    } catch (e: any) {
      setError(e.message || 'Не удалось загрузить финансы')
    }
  }
  useEffect(() => { void load(month) }, [month])

  const saveRevenue = async () => {
    setBusy(true)
    try {
      const amount = Number(revenue.replace(',', '.')) || 0
      await bcApi.saveRevenue(month, amount, revenueNote)
      await load()
      showToast('Выручка сохранена')
    } catch (e: any) {
      setError(e.message || 'Не удалось сохранить выручку')
    } finally {
      setBusy(false)
    }
  }

  const addExpense = async () => {
    setBusy(true)
    try {
      await bcApi.createExpense({
        date: expense.date,
        category: expense.category.trim(),
        amount: Number(expense.amount.replace(',', '.')) || 0,
        note: expense.note.trim(),
      })
      setExpenseOpen(false)
      setExpense({ date: today(), category: '', amount: '', note: '' })
      await load()
      showToast('Расход добавлен')
    } catch (e: any) {
      setError(e.message || 'Не удалось добавить расход')
    } finally {
      setBusy(false)
    }
  }

  const removeExpense = async (id: number) => {
    if (!window.confirm('Удалить расход?')) return
    setBusy(true)
    try {
      await bcApi.deleteExpense(id)
      await load()
      showToast('Расход удалён')
    } catch (e: any) {
      setError(e.message || 'Не удалось удалить расход')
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
        <div className="bar-menu-meta"><b>Финансы</b> · месяц</div>
        <input className="form-input bc-month-input" type="month" value={month}
               onChange={(e) => setMonth(e.target.value)} />
      </div>

      <div className="bar-kpis bar-kpis-4">
        <div className="bar-kpi">
          <span>Выручка</span>
          <b>{money(data?.revenue, currency)}</b>
          <small>{data?.revenue_source === 'manual' ? 'введена вручную' : 'из переучётов'}</small>
        </div>
        <div className="bar-kpi">
          <span>Закупки</span>
          <b>{money((data?.purchases || 0) + (data?.shop_total || 0), currency)}</b>
          <small>
            ТТН {money(data?.purchases, currency)}
            {data?.shop_total ? ` · магазин ${money(data.shop_total, currency)}` : ''}
          </small>
        </div>
        <div className="bar-kpi">
          <span>Расходы</span>
          <b>{money(data?.expenses_total, currency)}</b>
          <small>{data?.expenses.length ?? 0} шт.</small>
        </div>
        <div className="bar-kpi">
          <span>Прибыль</span>
          <b className={(data?.profit ?? 0) < 0 ? 'bc-variance-neg' : undefined}>
            {money(data?.profit, currency)}
          </b>
          <small>выручка − приход − расходы</small>
        </div>
      </div>

      <div className="bar-menu-sheet">
        <div className="bar-menu-col">
          <div className="bar-section-head">
            <h3>Выручка за месяц</h3>
            {data?.revenue_source === 'recounts' && (
              <span className="bar-note">пока из переучётов</span>
            )}
          </div>
          <div className="bar-form-grid">
            <label className="bar-field"><span>Сумма, {currency}</span>
              <input className="form-input" inputMode="decimal" value={revenue}
                     onChange={(e) => setRevenue(e.target.value)} />
            </label>
            <label className="bar-field"><span>Заметка</span>
              <input className="form-input" value={revenueNote}
                     placeholder="необязательно"
                     onChange={(e) => setRevenueNote(e.target.value)} />
            </label>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy}
                  style={{ marginTop: 10 }} onClick={() => void saveRevenue()}>
            <Save size={16} /> Сохранить выручку
          </button>

          <div className="bar-section-head" style={{ marginTop: 18 }}>
            <h3>Расходы</h3>
            <button type="button" className="bar-link" onClick={() => setExpenseOpen(true)}>
              <Plus size={14} /> Расход
            </button>
          </div>
          {data?.expenses.length === 0 ? (
            <div className="bar-note">Расходов за месяц нет</div>
          ) : (
            <div className="bc-expense-list">
              {data?.expenses.map((item) => (
                <div className="bc-expense-row" key={item.id}>
                  <div className="bc-expense-main">
                    <span className="bc-expense-category">
                      {item.category || 'Без категории'}
                    </span>
                    <span className="bc-expense-meta">
                      {shortDate(item.date)}
                      {item.note ? ` · ${item.note}` : ''}
                    </span>
                  </div>
                  <span className="bc-expense-money">{money(item.amount, currency)}</span>
                  <button type="button" className="bar-action" aria-label="Удалить расход"
                          disabled={busy} onClick={() => void removeExpense(item.id)}>
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {expenseOpen && (
        <Modal title="Новый расход" onClose={() => setExpenseOpen(false)} maxWidth={520}
               footer={<div className="btn-group bar-modal-actions">
                 <button className="btn btn-secondary" onClick={() => setExpenseOpen(false)}>
                   Отмена
                 </button>
                 <button className="btn btn-primary" disabled={busy}
                         onClick={() => void addExpense()}>
                   <Plus size={16} /> Добавить
                 </button>
               </div>}>
          <div className="bar-form-grid">
            <label className="bar-field"><span>Дата</span>
              <input className="form-input" type="date" value={expense.date}
                     onChange={(e) => setExpense({ ...expense, date: e.target.value })} />
            </label>
            <label className="bar-field"><span>Категория</span>
              <input className="form-input" value={expense.category}
                     placeholder="аренда, зарплата…"
                     onChange={(e) => setExpense({ ...expense, category: e.target.value })} />
            </label>
            <label className="bar-field"><span>Сумма, {currency}</span>
              <input className="form-input" inputMode="decimal" value={expense.amount}
                     onChange={(e) => setExpense({ ...expense, amount: e.target.value })} />
            </label>
            <label className="bar-field"><span>Заметка</span>
              <input className="form-input" value={expense.note}
                     placeholder="необязательно"
                     onChange={(e) => setExpense({ ...expense, note: e.target.value })} />
            </label>
          </div>
          <p className="bar-note">
            Расход попадает в месяц по дате. Приход считается по ТТН, выручка — вручную.
          </p>
        </Modal>
      )}
    </main>
  )
}
