import { useEffect, useRef, useState } from 'react'
import {
  Check, Plus, QrCode, Save, Trash2, Upload, X,
} from 'lucide-react'
import Modal from '../components/Modal'
import {
  bcApi,
  type BcAdminMenu, type BcProduct, type BcSettings,
} from './api'
import BarCheckerShell from './BarCheckerShell'
import Finance from './Finance'
import Menu from './Menu'
import Prices from './Prices'
import Shop from './Shop'
import Semis from './Semis'
import Home from './Home'
import Stock, { type StockView } from './Stock'
import { getRole } from '../auth'
import { plural, volumeText } from './columns'
import './barchecker.css'

type Tab = 'home' | 'recount' | 'menu' | 'products' | 'stock' | 'semis' | 'shop' | 'finance' | 'prices' | 'settings'
type ProductForm = Partial<BcProduct> & { id?: number }

const COLORS = [
  ['#c9a24a', 'Латунь'], ['#b0653a', 'Медь'], ['#8d2f3f', 'Бордо'],
  ['#2f6b57', 'Изумруд'], ['#2d4f7c', 'Индиго'], ['#7a5c8e', 'Слива'],
  ['#c45a2c', 'Терракота'], ['#1e1b16', 'Графит'],
]

const emptyProduct = (): ProductForm => ({
  name: '', category: '', volume: 1, unit: 'л', price: null, supplier: '',
  purchase_group: '',
})

export default function BarCheckerAdmin() {
  const [tab, setTab] = useState<Tab>('home')
  const [stockView, setStockView] = useState<StockView>('stock')
  const admin = getRole() === 'admin'

  const go = (next: 'products' | 'deliveries' | 'stock' | 'recount' | 'history') => {
    if (next === 'deliveries') {
      setStockView('supplies')
      setTab('stock')
    } else if (next === 'history') {
      setStockView('history')
      setTab('recount')
    } else if (next === 'stock' || next === 'recount') {
      setStockView(next === 'recount' ? 'recount' : 'stock')
      setTab(next === 'recount' ? 'recount' : 'stock')
    } else {
      setTab(next)
    }
  }
  const [data, setData] = useState<BcAdminMenu | null>(null)
  const [settings, setSettings] = useState<BcSettings | null>(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  const [productForm, setProductForm] = useState<ProductForm | null>(null)
  const logoInput = useRef<HTMLInputElement | null>(null)

  const showToast = (text: string) => {
    setToast(text)
    window.setTimeout(() => setToast(''), 2500)
  }

  const load = async () => {
    try {
      const res = await bcApi.adminMenu()
      setData(res)
      setSettings(res.settings)
      setError('')
    } catch (e: any) {
      setError(e.message || 'Не удалось загрузить меню')
    }
  }
  useEffect(() => { void load() }, [])

  const saveProduct = async () => {
    if (!productForm) return
    setBusy(true)
    try {
      if (productForm.id) await bcApi.updateProduct(productForm.id, productForm)
      else await bcApi.createProduct(productForm)
      setProductForm(null); await load(); showToast('Продукт сохранён')
    } catch (e: any) { setError(e.message || 'Не удалось сохранить продукт') }
    finally { setBusy(false) }
  }

  const saveSettings = async () => {
    if (!settings) return
    setBusy(true)
    try {
      await bcApi.saveSettings(settings); await load(); showToast('Настройки сохранены')
    } catch (e: any) { setError(e.message || 'Не удалось сохранить настройки') }
    finally { setBusy(false) }
  }

  const uploadLogo = async (file?: File | null) => {
    if (!file) return
    setBusy(true)
    try {
      const res = await bcApi.uploadLogo(file)
      if (settings) setSettings({ ...settings, logo_url: res.logo_url })
      await load(); showToast('Логотип загружен')
    } catch (e: any) { setError(e.message || 'Не удалось загрузить логотип') }
    finally { setBusy(false) }
  }

  const allProducts = data?.products || []
  const products = allProducts.filter((p) => !p.is_semi)

  return (
    <BarCheckerShell tab={tab} onTab={(t) => {
      if (t === 'stock') setStockView('stock')
      if (t === 'recount') setStockView('recount')
      setTab(t as Tab)
    }}>
      {error && (
        <div className="bar-message bar-message-error bar-error-dismiss">
          <span>{error}</span>
          <button type="button" className="bar-error-close" onClick={() => setError('')}>
            <X size={16} />
          </button>
        </div>
      )}
      {toast && <div className="bar-toast">{toast}</div>}

      {tab === 'home' && (
        <Home onGo={go} />
      )}

      {tab === 'menu' && data && (
        <Menu data={data} currency={settings?.currency || 'BYN'} onChanged={load} />
      )}

      {tab === 'products' && (
        <main>
          <div className="bar-menu-controls">
            <div className="bar-menu-meta">
              <b>{products.length}</b>{' '}
              {plural(products.length, ['продукт', 'продукта', 'продуктов'])}
            </div>
            <button type="button" className="btn btn-primary"
                    onClick={() => setProductForm(emptyProduct())}>
              <Plus size={16} /> Продукт
            </button>
          </div>
          {products.length === 0 ? (
            <div className="bar-empty">
              <div>Продуктов пока нет</div>
              <p>Добавьте джин, ром, сок, сироп — из них собираются позиции.</p>
              <button type="button" className="btn btn-primary"
                      onClick={() => setProductForm(emptyProduct())}>
                <Plus size={16} /> Добавить продукт
              </button>
            </div>
          ) : (
            <div className="bar-menu-sheet">
              <div className="bar-menu-col">
                {products.map((p) => (
                  <button type="button" className="bar-menu-line" key={p.id}
                          style={{ width: '100%', textAlign: 'left' }}
                          onClick={() => setProductForm({ ...p })}>
                    <span className="bar-menu-line-head">
                      <span className="bar-menu-line-name">{p.name}</span>
                      <span className="bar-menu-line-dots" />
                      <span className="bar-menu-line-price">
                        {p.price != null ? p.price.toLocaleString('ru-RU') : '—'}
                      </span>
                    </span>
                    <span className="bar-menu-line-sub">
                      <span>{p.category || 'без категории'}</span>
                      {p.volume != null && <span>{volumeText(p.volume, p.unit)}</span>}
                      {p.purchase_group && <span>{p.purchase_group}</span>}
                      {p.supplier && <span>{p.supplier}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </main>
      )}

      {tab === 'semis' && data && (
        <Semis products={allProducts} currency={settings?.currency || 'BYN'}
               onChanged={load} />
      )}

      {tab === 'shop' && data && (
        <Shop products={products} currency={settings?.currency || 'BYN'}
              onChanged={load} />
      )}

      {(tab === 'stock' || tab === 'recount') && (
        <Stock currency={settings?.currency || 'BYN'} admin={admin}
               view={stockView}
               onView={(next) => {
                 setStockView(next)
                 setTab(next === 'stock' || next === 'supplies' ? 'stock' : 'recount')
               }}
               products={products}
               onDeliverySaved={load} />
      )}

      {tab === 'finance' && admin && (
        <Finance currency={settings?.currency || 'BYN'} />
      )}

      {tab === 'prices' && admin && (
        <Prices currency={settings?.currency || 'BYN'}
 />
      )}

      {tab === 'settings' && settings && admin && (
        <main>
          <div className="bar-menu-sheet">
            <div className="bar-menu-col">
              <div className="bar-form-grid">
                <label className="bar-field">
                  <span>Название</span>
                  <input className="form-input" value={settings.venue_name}
                         onChange={(e) => setSettings({
                           ...settings,
                           venue_name: e.target.value,
                           venue_short: settings.venue_short || e.target.value,
                         })} />
                </label>
                <label className="bar-field">
                  <span>Короткое название</span>
                  <input className="form-input" maxLength={40} value={settings.venue_short}
                         placeholder="Например, SECRET BAR"
                         onChange={(e) => setSettings({ ...settings, venue_short: e.target.value })} />
                </label>
                <label className="bar-field">
                  <span>Валюта</span>
                  <input className="form-input" value={settings.currency}
                         onChange={(e) => setSettings({ ...settings, currency: e.target.value })} />
                </label>
                <label className="bar-field">
                  <span>Язык по умолчанию</span>
                  <select className="form-input" value={settings.default_lang}
                          onChange={(e) => setSettings({
                            ...settings, default_lang: e.target.value as 'ru' | 'en',
                          })}>
                    <option value="ru">Русский</option>
                    <option value="en">English</option>
                  </select>
                </label>
              </div>
              <div className="bar-field" style={{ marginTop: 10 }}>
                <span>Цвет меню</span>
                <div className="bc-colors">
                  {COLORS.map(([value, label]) => (
                    <button key={value} type="button" title={label}
                            className={`bc-color${settings.accent.toLowerCase() === value ? ' is-active' : ''}`}
                            style={{ background: value }}
                            aria-label={label}
                            onClick={() => setSettings({ ...settings, accent: value })} />
                  ))}
                  <label className="bc-color bc-color-custom" title="Свой цвет">
                    <input type="color" value={settings.accent}
                           onChange={(e) => setSettings({ ...settings, accent: e.target.value })} />
                    <span>+</span>
                  </label>
                </div>
              </div>
              <div className="bc-logo-line">
                {settings.logo_url
                  ? <img src={settings.logo_url} alt="" className="bc-logo-thumb" />
                  : <div className="bc-logo-thumb bc-logo-empty">Лого</div>}
                <div>
                  <button type="button" className="btn btn-secondary" disabled={busy}
                          onClick={() => logoInput.current?.click()}>
                    <Upload size={16} /> Загрузить логотип
                  </button>
                  <div className="bar-note" style={{ marginTop: 5 }}>
                    PNG, JPG или WebP · до 2 МБ · рекомендуем 512 × 512 px
                  </div>
                  <input ref={logoInput} type="file" hidden
                         accept="image/png,image/jpeg,image/webp"
                         onChange={(e) => {
                           void uploadLogo(e.target.files?.[0])
                           e.currentTarget.value = ''
                         }} />
                </div>
              </div>
              <div className="btn-group" style={{ marginTop: 12 }}>
                <button type="button" className="btn btn-primary" disabled={busy}
                        onClick={() => void saveSettings()}>
                  <Save size={16} /> Сохранить
                </button>
                <a className="btn btn-secondary" href="#/menu/qr" target="_blank" rel="noreferrer">
                  <QrCode size={16} /> QR для стола
                </a>
              </div>
            </div>
          </div>
        </main>
      )}

      {productForm && (
        <Modal title={productForm.id ? 'Продукт' : 'Новый продукт'}
               onClose={() => setProductForm(null)} maxWidth={520}
               footer={<div className="btn-group bar-modal-actions">
                 {productForm.id && (
                   <button className="btn btn-danger" disabled={busy}
                           onClick={async () => {
                             if (!window.confirm(`Удалить «${productForm.name}»?`)) return
                             try {
                               await bcApi.deleteProduct(productForm.id!)
                               setProductForm(null); await load()
                             } catch (e: any) { setError(e.message || 'Не удалось удалить') }
                           }}>
                     <Trash2 size={16} /> Удалить
                   </button>
                 )}
                 <button className="btn btn-secondary" onClick={() => setProductForm(null)}>Отмена</button>
                 <button className="btn btn-primary" disabled={busy}
                         onClick={() => void saveProduct()}>
                   <Check size={16} /> {busy ? 'Сохраняю…' : 'Сохранить'}
                 </button>
               </div>}>
          <label className="bar-field"><span>Название</span>
            <input className="form-input" value={productForm.name || ''}
                   onChange={(e) => setProductForm({ ...productForm, name: e.target.value })} />
          </label>
          <div className="bar-form-grid">
            <label className="bar-field"><span>Категория</span>
              <input className="form-input" value={productForm.category || ''}
                     onChange={(e) => setProductForm({ ...productForm, category: e.target.value })} />
            </label>
            <label className="bar-field"><span>Поставщик</span>
              <input className="form-input" value={productForm.supplier || ''}
                     onChange={(e) => setProductForm({ ...productForm, supplier: e.target.value })} />
            </label>
            <label className="bar-field"><span>Группа закупки</span>
              <input className="form-input" value={productForm.purchase_group || ''}
                     placeholder="например, виски"
                     onChange={(e) => setProductForm({
                       ...productForm, purchase_group: e.target.value,
                     })} />
            </label>
            <label className="bar-field"><span>Объём упаковки</span>
              <input className="form-input" inputMode="decimal" value={productForm.volume ?? ''}
                     onChange={(e) => setProductForm({
                       ...productForm,
                       volume: e.target.value === '' ? null : Number(e.target.value.replace(',', '.')),
                     })} />
            </label>
            <label className="bar-field"><span>Единица</span>
              <select className="form-input" value={productForm.unit || 'л'}
                      onChange={(e) => setProductForm({
                        ...productForm, unit: e.target.value as 'л' | 'кг' | 'шт',
                      })}>
                <option value="л">литр</option>
                <option value="кг">килограмм</option>
                <option value="шт">штука</option>
              </select>
            </label>
            <label className="bar-field"><span>Цена за упаковку</span>
              <input className="form-input" inputMode="decimal" value={productForm.price ?? ''}
                     onChange={(e) => setProductForm({
                       ...productForm,
                       price: e.target.value === '' ? null : Number(e.target.value.replace(',', '.')),
                     })} />
            </label>
          </div>
          <p className="bar-note">
            Литры/кг — количество в составе в мл/г; штуки — в шт.
          </p>
        </Modal>
      )}
    </BarCheckerShell>
  )
}
