import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown, ArrowUp, Check, Pencil, Plus, QrCode, Save, Trash2, Upload, X,
} from 'lucide-react'
import Modal from '../components/Modal'
import {
  bcApi,
  type BcAdminMenu, type BcCategory, type BcItem, type BcProduct, type BcSettings,
} from './api'
import BarCheckerShell from './BarCheckerShell'
import Finance from './Finance'
import Prices from './Prices'
import Shop from './Shop'
import Semis from './Semis'
import Home from './Home'
import Stock, { type StockView } from './Stock'
import { getRole } from '../auth'
import type { DeliveryDraft } from './deliveryDraft'
import { plural, splitColumns, volumeText } from './columns'
import './barchecker.css'

type Tab = 'home' | 'recount' | 'menu' | 'products' | 'stock' | 'semis' | 'shop' | 'finance' | 'prices' | 'settings'
type CatForm = Partial<BcCategory> & { id?: number }
type RecipeDraft = { product_id: number; qty: number }
type ItemForm = Omit<Partial<BcItem>, 'recipe'> & {
  id?: number
  recipe?: RecipeDraft[]
  output_num?: string
  output_unit?: 'мл' | 'г' | 'шт'
}
type ProductForm = Partial<BcProduct> & { id?: number }

const COLORS = [
  ['#c9a24a', 'Латунь'], ['#b0653a', 'Медь'], ['#8d2f3f', 'Бордо'],
  ['#2f6b57', 'Изумруд'], ['#2d4f7c', 'Индиго'], ['#7a5c8e', 'Слива'],
  ['#c45a2c', 'Терракота'], ['#1e1b16', 'Графит'],
]

const emptyCategory = (): CatForm => ({
  name_ru: '', name_en: '', column_no: 1, visible_internal: true,
  visible_public: true, page_break: false, major: false,
})
const emptyItem = (categoryId: number): ItemForm => ({
  category_id: categoryId, name_ru: '', name_en: '', description_ru: '',
  description_en: '', output: '', output_num: '', output_unit: 'мл',
  price: null, bottle_price: null,
  visible_internal: true, visible_public: true, recipe: [],
})

const parseOutput = (text: string | undefined) => {
  const match = String(text || '').match(/([\d.,]+)\s*(мл|ml|г|гр|кг|шт)?/i)
  if (!match) return { output_num: '', output_unit: 'мл' as const }
  const unitRaw = (match[2] || 'мл').toLowerCase()
  const unit = unitRaw === 'ml' ? 'мл' : unitRaw === 'гр' ? 'г' : unitRaw === 'кг' ? 'г' : unitRaw
  return {
    output_num: match[1].replace(',', '.'),
    output_unit: (['мл', 'г', 'шт'].includes(unit) ? unit : 'мл') as 'мл' | 'г' | 'шт',
  }
}

const itemToForm = (item: BcItem): ItemForm => ({
  ...item,
  ...parseOutput(item.output),
})
const emptyProduct = (): ProductForm => ({
  name: '', category: '', volume: 1, unit: 'л', price: null, supplier: '',
  purchase_group: '',
})

const money2 = (v: number) => v.toLocaleString('ru-RU', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
})

function lineCost(product: BcProduct | undefined, qty: number): number {
  if (!product || product.price == null || !qty) return 0
  if (product.unit === 'шт') return qty * product.price
  if (!product.volume) return 0
  return qty / (product.volume * 1000) * product.price
}
function recipeCost(rows: RecipeDraft[], products: BcProduct[]): number {
  return rows.reduce((sum, r) => sum +
    lineCost(products.find((p) => p.id === r.product_id), r.qty), 0)
}

export default function BarCheckerAdmin() {
  const [tab, setTab] = useState<Tab>('home')
  const [stockView, setStockView] = useState<StockView>('stock')
  const [pendingDelivery, setPendingDelivery] = useState<{ draft: DeliveryDraft; info: string } | null>(null)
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
  const [catForm, setCatForm] = useState<CatForm | null>(null)
  const [itemForm, setItemForm] = useState<ItemForm | null>(null)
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

  const saveCategory = async () => {
    if (!catForm) return
    setBusy(true)
    try {
      if (catForm.id) await bcApi.updateCategory(catForm.id, catForm)
      else await bcApi.createCategory(catForm)
      setCatForm(null); await load(); showToast('Категория сохранена')
    } catch (e: any) { setError(e.message || 'Не удалось сохранить категорию') }
    finally { setBusy(false) }
  }

  const saveItem = async () => {
    if (!itemForm) return
    setBusy(true)
    try {
      const { recipe: _recipe, output_num, output_unit, ...itemPayload } = itemForm
      itemPayload.output = output_num
        ? `${output_num} ${output_unit || 'мл'}`
        : ''
      const saved = itemForm.id
        ? await bcApi.updateItem(itemForm.id, itemPayload)
        : await bcApi.createItem(itemPayload)
      const lines = (itemForm.recipe || [])
        .filter((r) => r.product_id && r.qty > 0)
        .map((r) => ({ product_id: r.product_id, qty: r.qty }))
      await bcApi.saveRecipe(saved.id, lines)
      setItemForm(null); await load(); showToast('Позиция сохранена')
    } catch (e: any) { setError(e.message || 'Не удалось сохранить позицию') }
    finally { setBusy(false) }
  }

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
        <main>
          <div className="bar-menu-controls">
            <div className="bar-menu-meta">
              <span><b>{data.categories.length}</b> {plural(data.categories.length, ['категория', 'категории', 'категорий'])}</span>
              <span className="bar-dot">·</span>
              <span><b>{data.categories.reduce((n, c) => n + c.items.length, 0)}</b> {plural(data.categories.reduce((n, c) => n + c.items.length, 0), ['позиция', 'позиции', 'позиций'])}</span>
            </div>
            <button type="button" className="btn btn-primary"
                    onClick={() => setCatForm(emptyCategory())}>
              <Plus size={16} /> Категория
            </button>
          </div>

          {data.categories.length === 0 && (
            <div className="bar-empty">
              <div>Меню пока пустое</div>
              <p>Начните с категории: «Коктейли», «Вино», «Закуски».</p>
              <button type="button" className="btn btn-primary"
                      onClick={() => setCatForm(emptyCategory())}>
                <Plus size={16} /> Создать категорию
              </button>
            </div>
          )}

          {data.categories.length > 0 && (
            <div className="bar-menu-sheet">
              {splitColumns(data.categories).map((col, colIdx) => (
                <div className="bar-menu-col" key={colIdx}>
                  {col.map((cat) => {
                    const ci = data.categories.findIndex((c) => c.id === cat.id)
                    return (
                  <section className="bar-menu-cat" key={cat.id}>
                    <div className="bar-menu-cat-title bc-cat-row">
                      <span>{cat.name_ru}</span>
                      <span className="bc-cat-actions">
                        <button type="button" className="bar-action" disabled={ci === 0}
                                aria-label="Выше"
                                onClick={async () => { await bcApi.moveCategory(cat.id, 'up'); await load() }}>
                          <ArrowUp size={14} />
                        </button>
                        <button type="button" className="bar-action"
                                disabled={ci === data.categories.length - 1}
                                aria-label="Ниже"
                                onClick={async () => { await bcApi.moveCategory(cat.id, 'down'); await load() }}>
                          <ArrowDown size={14} />
                        </button>
                        <button type="button" className="bar-action" aria-label="Изменить"
                                onClick={() => setCatForm({ ...cat })}>
                          <Pencil size={14} />
                        </button>
                        <button type="button" className="bar-action" aria-label="Удалить"
                                onClick={async () => {
                                  if (!window.confirm(`Удалить «${cat.name_ru}» и все позиции?`)) return
                                  await bcApi.deleteCategory(cat.id); await load()
                                }}>
                          <Trash2 size={14} />
                        </button>
                      </span>
                    </div>
                    <div className="bar-menu-lines">
                      {cat.items.map((it) => (
                        <button type="button" className="bar-menu-line"
                                key={it.id} style={{ width: '100%', textAlign: 'left' }}
                                onClick={() => setItemForm({
                                  ...itemToForm(it),
                                  recipe: (it.recipe || []).map((r) => ({
                                    product_id: r.product_id, qty: r.qty,
                                  })),
                                })}>
                          <span className="bar-menu-line-head">
                            <span className="bar-menu-line-name">{it.name_ru}</span>
                            <span className="bar-menu-line-dots" />
                            <span className="bar-menu-line-price">
                              {it.price != null ? it.price.toLocaleString('ru-RU') : '—'}
                            </span>
                          </span>
                          <span className="bar-menu-line-sub">
                            {it.description_ru && <span>{it.description_ru}</span>}
                            {it.cost != null && (
                              <span className="bar-menu-line-cost">
                                себест. {money2(it.cost)}
                                {it.markup_pct != null && (
                                  <b className="bar-menu-line-markup">+{it.markup_pct}%</b>
                                )}
                              </span>
                            )}
                          </span>
                        </button>
                      ))}
                    </div>
                    <button type="button" className="bar-link bc-add-line"
                            onClick={() => setItemForm(emptyItem(cat.id))}>
                      <Plus size={14} /> Позиция
                    </button>
                  </section>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
        </main>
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
               pendingDelivery={pendingDelivery}
               onDeliveryScanConsumed={() => setPendingDelivery(null)}
               onDeliverySaved={load} />
      )}

      {tab === 'finance' && admin && (
        <Finance currency={settings?.currency || 'BYN'} />
      )}

      {tab === 'prices' && admin && (
        <Prices currency={settings?.currency || 'BYN'}
                onTtnScanned={(draft, info) => {
                  setPendingDelivery({ draft, info })
                  setStockView('supplies')
                  setTab('stock')
                }} />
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

      {catForm && (
        <Modal title={catForm.id ? 'Категория' : 'Новая категория'}
               onClose={() => setCatForm(null)}
               footer={<div className="btn-group">
                 <button className="btn btn-secondary" onClick={() => setCatForm(null)}>Отмена</button>
                 <button className="btn btn-primary" disabled={busy}
                         onClick={() => void saveCategory()}>{busy ? 'Сохраняю…' : 'Сохранить'}</button>
               </div>}>
          <div className="bar-form-grid">
            <label className="bar-field"><span>Название (RU)</span>
              <input className="form-input" value={catForm.name_ru || ''}
                     onChange={(e) => setCatForm({ ...catForm, name_ru: e.target.value })} />
            </label>
            <label className="bar-field"><span>Название (EN)</span>
              <input className="form-input" value={catForm.name_en || ''}
                     onChange={(e) => setCatForm({ ...catForm, name_en: e.target.value })} />
            </label>
            <label className="bar-field"><span>Колонка</span>
              <select className="form-input" value={catForm.column_no || 1}
                      onChange={(e) => setCatForm({ ...catForm, column_no: Number(e.target.value) })}>
                <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
              </select>
            </label>
          </div>
          <div className="bc-checks">
            <label><input type="checkbox" checked={catForm.visible_public !== false}
                          onChange={(e) => setCatForm({ ...catForm, visible_public: e.target.checked })} />
              Показывать гостям</label>
            <label><input type="checkbox" checked={!!catForm.major}
                          onChange={(e) => setCatForm({ ...catForm, major: e.target.checked })} />
              Крупный заголовок</label>
            <label><input type="checkbox" checked={!!catForm.page_break}
                          onChange={(e) => setCatForm({ ...catForm, page_break: e.target.checked })} />
              С новой страницы</label>
          </div>
        </Modal>
      )}

      {itemForm && (
        <Modal title={itemForm.id ? 'Изменить позицию' : 'Новая позиция'}
               onClose={() => setItemForm(null)} maxWidth={560}
               footer={<div className="btn-group bar-modal-actions">
                 {itemForm.id && (
                   <button className="btn btn-danger" disabled={busy}
                           onClick={async () => {
                             if (!window.confirm(`Удалить «${itemForm.name_ru}»?`)) return
                             await bcApi.deleteItem(itemForm.id!); setItemForm(null); await load()
                           }}>
                     <Trash2 size={16} /> Удалить
                   </button>
                 )}
                 <button className="btn btn-secondary" onClick={() => setItemForm(null)}>Отмена</button>
                 <button className="btn btn-primary"
                         disabled={busy || !itemForm.name_ru?.trim()
                           || !(Number(itemForm.output_num) > 0)}
                         onClick={() => void saveItem()}>
                   <Check size={16} /> {busy ? 'Сохраняю…' : 'Сохранить'}
                 </button>
               </div>}>
          <label className="bar-field"><span>Название</span>
            <input className="form-input" value={itemForm.name_ru || ''}
                   onChange={(e) => setItemForm({ ...itemForm, name_ru: e.target.value })} />
          </label>
          <div className="bar-form-grid">
            <label className="bar-field"><span>Название (EN)</span>
              <input className="form-input" value={itemForm.name_en || ''}
                     onChange={(e) => setItemForm({ ...itemForm, name_en: e.target.value })} />
            </label>
            <label className="bar-field"><span>Выход</span>
              <span className="bc-output-row">
                <input className="form-input" inputMode="decimal"
                       placeholder="100"
                       value={itemForm.output_num || ''}
                       onChange={(e) => setItemForm({
                         ...itemForm,
                         output_num: e.target.value.replace(',', '.'),
                         output: `${e.target.value} ${itemForm.output_unit || 'мл'}`,
                       })} />
                <select className="form-input" value={itemForm.output_unit || 'мл'}
                        aria-label="Единица выхода"
                        onChange={(e) => setItemForm({
                          ...itemForm,
                          output_unit: e.target.value as 'мл' | 'г' | 'шт',
                        })}>
                  <option value="мл">мл</option>
                  <option value="г">г</option>
                  <option value="шт">шт</option>
                </select>
              </span>
            </label>
            <label className="bar-field"><span>Цена</span>
              <input className="form-input" inputMode="decimal" value={itemForm.price ?? ''}
                     onChange={(e) => setItemForm({
                       ...itemForm,
                       price: e.target.value === '' ? null : Number(e.target.value.replace(',', '.')),
                     })} />
            </label>
            <label className="bar-field"><span>Цена бутылки</span>
              <input className="form-input" inputMode="decimal" value={itemForm.bottle_price ?? ''}
                     onChange={(e) => setItemForm({
                       ...itemForm,
                       bottle_price: e.target.value === '' ? null : Number(e.target.value.replace(',', '.')),
                     })} />
            </label>
          </div>
          <label className="bar-field"><span>Описание (RU)</span>
            <textarea className="form-input" rows={2} value={itemForm.description_ru || ''}
                      onChange={(e) => setItemForm({ ...itemForm, description_ru: e.target.value })} />
          </label>
          <label className="bar-field"><span>Описание (EN)</span>
            <textarea className="form-input" rows={2} value={itemForm.description_en || ''}
                      onChange={(e) => setItemForm({ ...itemForm, description_en: e.target.value })} />
          </label>

          <div className="bar-ingredients">
            <div className="bar-section-head">
              <h3>Состав</h3>
              <button type="button" className="bar-link"
                      onClick={() => setItemForm({
                        ...itemForm,
                        recipe: [...(itemForm.recipe || []), { product_id: 0, qty: 0 }],
                      })}>
                <Plus size={14} /> Ингредиент
              </button>
            </div>
            {allProducts.length === 0 && (
              <div className="bar-note">Сначала добавьте продукты на вкладке «Продукты».</div>
            )}
            {(itemForm.recipe || []).map((row, idx) => {
              const product = allProducts.find((p) => p.id === row.product_id)
              return (
                <div className="bar-ingredient-row" key={idx}>
                  <select className="form-input" value={row.product_id || 0}
                          onChange={(e) => {
                            const rows = [...(itemForm.recipe || [])]
                            rows[idx] = { ...rows[idx], product_id: Number(e.target.value) }
                            setItemForm({ ...itemForm, recipe: rows })
                          }}>
                    <option value={0}>— продукт —</option>
                    {allProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}{p.is_semi ? ' · п/ф' : ''}
                        {p.volume != null ? ` · ${volumeText(p.volume, p.unit)}` : ''}
                      </option>
                    ))}
                  </select>
                  <input className="form-input" inputMode="decimal"
                         placeholder={product?.unit === 'шт' ? 'шт' : 'мл/г'}
                         value={row.qty || ''}
                         onChange={(e) => {
                           const rows = [...(itemForm.recipe || [])]
                           rows[idx] = {
                             ...rows[idx],
                             qty: Number(e.target.value.replace(',', '.')) || 0,
                           }
                           setItemForm({ ...itemForm, recipe: rows })
                         }} />
                  <button type="button" className="bar-action" aria-label="Убрать"
                          onClick={() => setItemForm({
                            ...itemForm,
                            recipe: (itemForm.recipe || []).filter((_, i) => i !== idx),
                          })}>
                    <Trash2 size={16} />
                  </button>
                </div>
              )
            })}
            {(() => {
              const cost = recipeCost(itemForm.recipe || [], allProducts)
              const recipeTotal = (itemForm.recipe || []).reduce(
                (sum, row) => sum + (Number(row.qty) || 0), 0)
              if (!cost && !recipeTotal) return null
              return (
                <div className="bar-form-calc">
                  {cost > 0 && <span>Себестоимость <b>{money2(cost)}</b></span>}
                  {recipeTotal > 0 && (
                    <span>Состав <b>{recipeTotal.toLocaleString('ru-RU')}</b> мл/г/шт</span>
                  )}
                  {itemForm.price != null && itemForm.price > 0 && (
                    <span>Маржа <b>{money2(itemForm.price - cost)}</b></span>
                  )}
                  {itemForm.price != null && cost > 0 && (
                    <span>Наценка <b>+{Math.round((itemForm.price - cost) / cost * 100)}%</b></span>
                  )}
                </div>
              )
            })()}
          </div>

          <div className="bc-checks">
            <label><input type="checkbox" checked={itemForm.visible_public !== false}
                          onChange={(e) => setItemForm({ ...itemForm, visible_public: e.target.checked })} />
              Показывать гостям</label>
            {itemForm.id && (
              <span className="bc-order-actions">
                <button type="button" className="bar-link"
                        onClick={async () => { await bcApi.moveItem(itemForm.id!, 'up'); await load() }}>
                  <ArrowUp size={14} /> выше
                </button>
                <button type="button" className="bar-link"
                        onClick={async () => { await bcApi.moveItem(itemForm.id!, 'down'); await load() }}>
                  <ArrowDown size={14} /> ниже
                </button>
              </span>
            )}
          </div>
        </Modal>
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
