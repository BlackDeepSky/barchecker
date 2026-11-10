import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Check, Plus, Search, Trash2, Wine } from 'lucide-react'
import Modal from '../components/Modal'
import {
  bcApi, type BcAdminMenu, type BcCategory, type BcItem, type BcProduct,
} from './api'
import { plural, volumeText } from './columns'
import './barchecker.css'

const money = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString('ru-RU', { maximumFractionDigits: 2 })

const money2 = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString('ru-RU', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })

const pct = (v: number | null | undefined) => (v == null ? '—' : `+${Math.round(v)}%`)

/** Пустое поле → null, «2,5» и «2.5» → число. */
function num(value: string): number | null {
  const s = value.trim()
  if (!s) return null
  const v = Number(s.replace(',', '.'))
  return Number.isFinite(v) ? v : null
}

/** Убирает вложенные скобки с латиницей (бренды), не трогая русские уточнения. */
function stripBrandGroups(text: string): string {
  let out = text
  let prev = ''
  while (out !== prev) {
    prev = out
    out = out.replace(/\((?=[^()]*[A-Za-z])[^()]*\)/g, ' ')
    out = out.replace(/\[(?=[^\[\]]*[A-Za-z])[^\[\]]*\]/g, ' ')
  }
  return out
}

/** Убирает все скобки, включая вложенные: для структурированных техкарт. */
function stripAllGroups(text: string): string {
  let out = text
  let prev = ''
  while (out !== prev) {
    prev = out
    out = out.replace(/\([^()]*\)/g, ' ').replace(/\[[^\[\]]*\]/g, ' ')
  }
  return out
}

/**
 * Состав в мастер-файле записан для бухгалтерии: «Ром [Havana Club | ...] — 50 мл;
 * Сок лайма (Le Concentre...) — 20 мл». На карте это читается плохо, поэтому убираем
 * бренды в скобках и приводим к виду «ром (50 мл), сок лайма (20 мл)».
 */
function shortComposition(desc: string): string {
  if (!desc) return ''
  // Свободный текст («база: бонаква + ...») не разбираем по «— мл»: только убираем
  // бренды в скобках, иначе остаются висящие запятые и закрывающие скобки.
  if (!/[;—–]/.test(desc) && !/\d\s*(мл|г|шт)/i.test(desc)) {
    return stripBrandGroups(desc)
      .replace(/[()\[\]{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\s*,\s*/g, ', ')
      .replace(/\s*\+\s*,\s*/g, ', ')
      .replace(/\s*\+\s*/g, ' + ')
      .trim()
  }
  const parts = desc.split(';').map((p) => p.trim()).filter(Boolean)
  const out = parts.map((part) => {
    const clean = stripAllGroups(part).replace(/\s+/g, ' ').trim()
    const amount = clean.match(/(\d+(?:[.,]\d+)?)\s*(мл|г|шт)/i)
    let name = clean.split(/\s+[—–]\s+/)[0]
    if (name === clean && amount) name = clean.replace(amount[0], '')
    name = name.trim().replace(/[,\s]+$/, '')
    if (!name) return ''
    const lower = name.charAt(0).toLocaleLowerCase('ru') + name.slice(1)
    return amount
      ? `${lower} (${amount[1].replace(',', '.')} ${amount[2].toLowerCase()})`
      : lower
  }).filter(Boolean)
  return out.length ? out.join(', ') : desc
}

/** Цена как на печатном меню: «12» или «12/60» (порция / бутылка). */
function priceLabel(it: BcItem): string {
  if (it.price == null && it.bottle_price == null) return '—'
  if (it.price == null) return money(it.bottle_price)
  if (it.bottle_price != null && it.bottle_price !== it.price) {
    return `${money(it.price)}/${money(it.bottle_price)}`
  }
  return money(it.price)
}

// Порядок разделов повторяет бумажное меню: сначала крепкое, потом коктейли,
// затем шоты и безалкогольное. Незнакомые разделы уходят в третью колонку.
const COLUMN_LAYOUT: { title: string; names: string[] }[] = [
  {
    title: 'Крепкие напитки',
    names: ['Виски', 'Ром', 'Ликёр', 'Джин', 'Бренди', 'Водка', 'Аперитив (Martini)',
      'Пиво', 'Игристые вина'],
  },
  { title: '', names: ['Коктейли'] },
  {
    title: '',
    names: ['Шоты', 'Настойки', 'Сеты', 'Безалкогольные напитки', 'Кофе и чай', 'Закуски'],
  },
]

/** Вино группируем по стране: «Вино · Грузия», «Вино · Италия» — без правок кода. */
const isWineCategory = (name: string) =>
  name === 'Вино в ассортименте' || /^Вино\s*[·:—-]\s*\S/.test(name)

// Разделы, которые на бумажной карте набраны крупно.
const MAJOR_CATEGORIES = new Set(['Коктейли', 'Шоты'])

const CATEGORY_TITLE: Record<string, string> = {
  'Коктейли': 'Алкогольные коктейли',
}

const smallUnit = (unit: string | undefined) => (unit === 'шт' ? 'шт' : unit === 'кг' ? 'г' : 'мл')

function lineCost(product: BcProduct | undefined, qty: number): number {
  if (!product || product.price == null || !qty) return 0
  if (product.unit === 'шт') return qty * product.price
  if (!product.volume) return 0
  return qty / (product.volume * 1000) * product.price
}

const parseOutput = (text: string | undefined) => {
  // В карте выход бывает «125 мл / 0,75 л»: берём первую часть (порцию),
  // бутылочная цена живёт в отдельном поле. «0,75 л» переводим в 750 мл —
  // backend всё равно хранит выход в мл/г.
  const match = String(text || '').match(/([\d.,]+)\s*(мл|ml|л|l|г|гр|кг|шт)?/i)
  if (!match) return { output_num: '', output_unit: 'мл' as const }
  const unitRaw = (match[2] || 'мл').toLowerCase()
  let amount = Number(match[1].replace(',', '.'))
  let unit: 'мл' | 'г' | 'шт' = 'мл'
  if (unitRaw === 'г' || unitRaw === 'гр') unit = 'г'
  else if (unitRaw === 'кг') { unit = 'г'; amount *= 1000 }
  else if (unitRaw === 'шт') unit = 'шт'
  else if (unitRaw === 'л' || unitRaw === 'l') { unit = 'мл'; amount *= 1000 }
  return {
    output_num: Number.isFinite(amount) ? String(Number(amount.toFixed(3))) : '',
    output_unit: unit,
  }
}

type DraftRow = { product_id: number; qty: string }
type Draft = {
  id?: number
  category_id: number
  name_ru: string
  name_en: string
  description_ru: string
  description_en: string
  output_num: string
  output_unit: 'мл' | 'г' | 'шт'
  price: string
  bottle_price: string
  visible_internal: boolean
  visible_public: boolean
  recipe: DraftRow[]
}

const itemToDraft = (item: BcItem): Draft => ({
  id: item.id,
  category_id: item.category_id,
  name_ru: item.name_ru,
  name_en: item.name_en,
  description_ru: item.description_ru,
  description_en: item.description_en,
  ...parseOutput(item.output),
  price: item.price != null ? String(item.price) : '',
  bottle_price: item.bottle_price != null ? String(item.bottle_price) : '',
  visible_internal: item.visible_internal,
  visible_public: item.visible_public,
  recipe: (item.recipe || []).map((r) => ({
    product_id: r.product_id,
    qty: String(r.qty),
  })),
})

const emptyDraft = (categoryId: number): Draft => ({
  category_id: categoryId,
  name_ru: '',
  name_en: '',
  description_ru: '',
  description_en: '',
  output_num: '',
  output_unit: 'мл',
  price: '',
  bottle_price: '',
  visible_internal: true,
  visible_public: true,
  recipe: [],
})

/** Меню в духе печатной карты bar.*: поиск, разделы, живые цены и правка позиции. */
export default function Menu({
  data, currency, onChanged,
}: {
  data: BcAdminMenu
  currency: string
  onChanged: () => Promise<void> | void
}) {
  const [query, setQuery] = useState('')
  const [activeCat, setActiveCat] = useState<number | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [ingQuery, setIngQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')

  const showToast = (text: string) => {
    setToast(text)
    window.setTimeout(() => setToast(''), 3000)
  }

  const allItems = useMemo(
    () => data.categories.flatMap((c) => c.items),
    [data.categories],
  )
  const products = data.products
  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  )

  const stats = useMemo(() => {
    const markups = allItems.map((i) => i.markup_pct).filter((v): v is number => v != null)
    const avgMarkup = markups.length
      ? Math.round(markups.reduce((s, v) => s + v, 0) / markups.length)
      : null
    // Считаем только позиции с составом: вино и кофе продаются без техкарты,
    // их «нет расчёта» — это норма, а не проблема.
    const uncosted = allItems.filter((i) => i.cost == null && (i.recipe?.length ?? 0) > 0).length
    return { total: allItems.length, avgMarkup, uncosted }
  }, [allItems])

  const categories = useMemo(() => {
    const q = query.trim().toLowerCase()
    return data.categories
      .filter((c) => activeCat === null || c.id === activeCat)
      .map((c) => ({
        ...c,
        items: q ? c.items.filter((i) => i.name_ru.toLowerCase().includes(q)) : c.items,
      }))
      .filter((c) => c.items.length > 0)
  }, [data.categories, query, activeCat])

  const columns = useMemo(() => {
    const byName = new Map(categories.map((c) => [c.name_ru, c]))
    const used = new Set<number>()
    const cols = COLUMN_LAYOUT.map(({ title, names }) => ({
      title,
      cats: names.flatMap((n) => {
        const cat = byName.get(n)
        if (!cat) return []
        used.add(cat.id)
        return [cat]
      }),
    }))
    // Страны вина — в колонку крепкого, перед игристыми. Новая страна
    // добавляется как «Вино · Италия» и попадает сюда сама.
    const wine = categories.filter((c) => isWineCategory(c.name_ru))
    if (wine.length && cols[0]) {
      const spark = cols[0].cats.findIndex((c) => c.name_ru === 'Игристые вина')
      cols[0].cats.splice(spark >= 0 ? spark : cols[0].cats.length, 0, ...wine)
    }
    const rest = categories.filter(
      (c) => !used.has(c.id) && !isWineCategory(c.name_ru))
    if (rest.length) cols[cols.length - 1].cats.push(...rest)
    return cols.filter((col) => col.cats.length > 0)
  }, [categories])

  // Крупные заголовки колонок — только в полном меню: при поиске и фильтре
  // они могут врать (например, «Крепкие напитки» над одной позицией вина).
  const showColumnTitles = activeCat === null && query.trim() === ''

  const openNew = () => {
    setError('')
    setIngQuery('')
    setDraft(emptyDraft(activeCat ?? data.categories[0]?.id ?? 0))
  }
  const openEdit = (item: BcItem) => {
    setError('')
    setIngQuery('')
    setDraft(itemToDraft(item))
  }

  // Поиск ингредиента по продуктам: не надо листать сотню строк.
  const ingMatches = useMemo(() => {
    const q = ingQuery.trim().toLowerCase()
    if (!q) return [] as BcProduct[]
    return products
      .filter((p) => p.name.toLowerCase().includes(q))
      .slice(0, 8)
  }, [ingQuery, products])

  const addIngredient = (product: BcProduct) => {
    if (!draft) return
    if (draft.recipe.some((r) => r.product_id === product.id)) return
    setDraft({
      ...draft,
      recipe: [...draft.recipe, { product_id: product.id, qty: '' }],
    })
    setIngQuery('')
  }

  const draftCost = draft
    ? draft.recipe.reduce((sum, r) => sum +
      lineCost(productById.get(r.product_id), num(r.qty) || 0), 0)
    : 0
  const draftPrice = draft ? num(draft.price) : null
  const draftMarkup = draftPrice && draftCost
    ? ((draftPrice - draftCost) / draftCost) * 100
    : null

  const save = async () => {
    if (!draft) return
    setError('')
    if (!draft.name_ru.trim()) { setError('Укажите название'); return }
    if (draft.price.trim() && draftPrice == null) {
      setError('Цена должна быть числом'); return
    }
    if (draft.bottle_price.trim() && num(draft.bottle_price) == null) {
      setError('Цена бутылки должна быть числом'); return
    }
    if (draft.output_num.trim() && !(Number(draft.output_num) > 0)) {
      setError('Выход должен быть больше нуля'); return
    }
    const badRow = draft.recipe.some((r) => !r.qty.trim() || !(num(r.qty)! > 0))
    if (badRow) { setError('Укажите количество для каждого ингредиента'); return }

    setBusy(true)
    try {
      const payload = {
        category_id: draft.category_id,
        name_ru: draft.name_ru.trim(),
        name_en: draft.name_en.trim(),
        description_ru: draft.description_ru.trim(),
        description_en: draft.description_en.trim(),
        output: draft.output_num.trim() ? `${draft.output_num.trim()} ${draft.output_unit}` : '',
        price: draftPrice,
        bottle_price: num(draft.bottle_price),
        visible_internal: draft.visible_internal,
        visible_public: draft.visible_public,
      }
      const saved = draft.id
        ? await bcApi.updateItem(draft.id, payload)
        : await bcApi.createItem(payload)
      await bcApi.saveRecipe(saved.id, draft.recipe
        .filter((r) => r.product_id && num(r.qty)! > 0)
        .map((r) => ({ product_id: r.product_id, qty: num(r.qty)! })))
      setDraft(null)
      await onChanged()
      showToast(`«${payload.name_ru}» сохранён`)
    } catch (e: any) {
      setError(e.message || 'Не удалось сохранить позицию')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!draft?.id) return
    if (!window.confirm(`Удалить «${draft.name_ru}» из меню?`)) return
    setBusy(true)
    try {
      await bcApi.deleteItem(draft.id)
      setDraft(null)
      await onChanged()
      showToast('Позиция удалена')
    } catch (e: any) {
      setError(e.message || 'Не удалось удалить позицию')
    } finally {
      setBusy(false)
    }
  }

  const move = async (direction: 'up' | 'down') => {
    if (!draft?.id) return
    try {
      await bcApi.moveItem(draft.id, direction)
      await onChanged()
    } catch (e: any) {
      setError(e.message || 'Не удалось изменить порядок')
    }
  }

  const categoriesCount = data.categories.length
  const itemsCount = allItems.length

  return (
    <main>
      {toast && <div className="bar-toast">{toast}</div>}
      {error && !draft && <div className="bar-message bar-message-error">{error}</div>}

      <div className="bar-menu-controls">
        <div className="bar-menu-meta">
          <span><b>{itemsCount}</b> {plural(itemsCount, ['позиция', 'позиции', 'позиций'])}</span>
          <span className="bar-dot">·</span>
          <span>цены в {currency}</span>
          {stats.avgMarkup != null && (
            <>
              <span className="bar-dot">·</span>
              <span>наценка +{stats.avgMarkup}%</span>
            </>
          )}
          {stats.uncosted > 0 && (
            <>
              <span className="bar-dot">·</span>
              <span className="bar-menu-meta-warn">{stats.uncosted} без расчёта</span>
            </>
          )}
        </div>
        <button type="button" className="btn btn-primary" onClick={openNew}
                disabled={categoriesCount === 0}>
          <Plus size={16} /> Позиция
        </button>
      </div>

      {categoriesCount === 0 ? (
        <div className="bar-empty">
          <Wine size={26} />
          <div>Меню пока пустое</div>
          <p>Категории и позиции приходят из мастера бара.</p>
        </div>
      ) : (
        <>
          <div className="bar-search-row">
            <div className="bar-search">
              <Search size={16} />
              <input className="form-input" placeholder="Найти в меню..."
                     value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          </div>

          <div className="bar-chips" role="group" aria-label="Категории меню">
            <button type="button" className={`bar-chip${activeCat === null ? ' active' : ''}`}
                    aria-pressed={activeCat === null} onClick={() => setActiveCat(null)}>
              Всё <span className="bar-chip-count">{itemsCount}</span>
            </button>
            {data.categories.map((c) => (
              <button key={c.id} type="button"
                      className={`bar-chip${activeCat === c.id ? ' active' : ''}`}
                      aria-pressed={activeCat === c.id}
                      onClick={() => setActiveCat(activeCat === c.id ? null : c.id)}>
                {c.name_ru || 'Без категории'}
                <span className="bar-chip-count">{c.items.length}</span>
              </button>
            ))}
          </div>

          {categories.length === 0 ? (
            <div className="bar-empty">
              <Wine size={26} />
              <div>Ничего не нашлось</div>
              <p>Измените запрос или сбросьте категорию.</p>
            </div>
          ) : (
            <div className="bar-menu-sheet">
              {columns.map((col, i) => (
                <div className="bar-menu-col" key={i}>
                  {showColumnTitles && col.title && (
                    <h2 className="bar-menu-col-title">{col.title}</h2>
                  )}
                  {col.cats.map((cat) => (
                    <MenuCategory key={cat.id} cat={cat} onOpen={openEdit} />
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {draft && (
        <Modal
          title={draft.id ? 'Изменить позицию' : 'Новая позиция'}
          onClose={() => { if (!busy) setDraft(null) }}
          maxWidth={560}
          footer={
            <div className="btn-group bar-modal-actions">
              {draft.id && (
                <button type="button" className="btn btn-danger" onClick={() => void remove()}
                        disabled={busy}>
                  <Trash2 size={16} /> Удалить
                </button>
              )}
              <button type="button" className="btn btn-secondary"
                      onClick={() => setDraft(null)} disabled={busy}>
                Отмена
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void save()}
                      disabled={busy || !draft.name_ru.trim()}>
                <Check size={16} /> {busy ? 'Сохраняю…' : 'Сохранить'}
              </button>
            </div>
          }
        >
          {error && <div className="bar-message bar-message-error">{error}</div>}

          <label className="bar-field">
            <span>Название</span>
            <input className="form-input" autoFocus value={draft.name_ru}
                   onChange={(e) => setDraft({ ...draft, name_ru: e.target.value })} />
          </label>

          <div className="bar-form-grid">
            <label className="bar-field">
              <span>Название (EN)</span>
              <input className="form-input" value={draft.name_en}
                     onChange={(e) => setDraft({ ...draft, name_en: e.target.value })} />
            </label>
            <label className="bar-field">
              <span>Категория</span>
              <select className="form-input" value={draft.category_id}
                      onChange={(e) => setDraft({ ...draft, category_id: Number(e.target.value) })}>
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name_ru}</option>
                ))}
              </select>
            </label>
            <label className="bar-field">
              <span>Выход</span>
              <span className="bc-output-row">
                <input className="form-input" inputMode="decimal" placeholder="100"
                       value={draft.output_num}
                       onChange={(e) => setDraft({ ...draft, output_num: e.target.value.replace(',', '.') })} />
                <select className="form-input" value={draft.output_unit}
                        aria-label="Единица выхода"
                        onChange={(e) => setDraft({
                          ...draft, output_unit: e.target.value as 'мл' | 'г' | 'шт',
                        })}>
                  <option value="мл">мл</option>
                  <option value="г">г</option>
                  <option value="шт">шт</option>
                </select>
              </span>
            </label>
            <label className="bar-field">
              <span>Цена, {currency}</span>
              <input className="form-input" inputMode="decimal" value={draft.price}
                     onChange={(e) => setDraft({ ...draft, price: e.target.value })} />
            </label>
            <label className="bar-field">
              <span>Цена бутылки, {currency}</span>
              <input className="form-input" inputMode="decimal" value={draft.bottle_price}
                     onChange={(e) => setDraft({ ...draft, bottle_price: e.target.value })} />
            </label>
          </div>

          <label className="bar-field">
            <span>Описание / состав</span>
            <textarea className="form-input" rows={2} value={draft.description_ru}
                      onChange={(e) => setDraft({ ...draft, description_ru: e.target.value })} />
          </label>
          <label className="bar-field">
            <span>Описание (EN)</span>
            <textarea className="form-input" rows={2} value={draft.description_en}
                      onChange={(e) => setDraft({ ...draft, description_en: e.target.value })} />
          </label>

          <div className="bar-ingredients">
            <div className="bar-section-head">
              <h3>Состав</h3>
              {draft.recipe.length > 0 && (
                <span className="text-secondary">{draft.recipe.length} ингр.</span>
              )}
            </div>
            <label className="bar-field" style={{ marginBottom: 4 }}>
              <span>Добавить в состав</span>
              <input className="form-input" placeholder="Начните вводить: ром, кола…"
                     value={ingQuery} onChange={(e) => setIngQuery(e.target.value)} />
            </label>
            <p className="bar-note" style={{ margin: '0 0 8px' }}>
              Выберите продукт из подсказок — он сразу добавится в состав.
            </p>
            {ingMatches.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                {ingMatches.map((p) => (
                  <button type="button" key={p.id} className="bar-manual-item"
                          onClick={() => addIngredient(p)}>
                    <span>{p.name}</span>
                    <span className="text-secondary">
                      {volumeText(p.volume, p.unit)}
                      {p.price == null ? ' · без цены' : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {draft.recipe.length === 0 && (
              <div className="bar-note" style={{ marginBottom: 8 }}>
                Состав пока пуст — найдите продукт в поле выше.
              </div>
            )}

            {draft.recipe.map((row, idx) => {
              const product = productById.get(row.product_id)
              return (
                <div className="bar-ingredient-row" key={idx}>
                  <div className="bar-ingredient-name">
                    <b>{product?.name || 'продукт не найден'}</b>
                    <span>
                      {product ? volumeText(product.volume, product.unit) : ''}
                    </span>
                  </div>
                  <input className="form-input" inputMode="decimal"
                         placeholder={smallUnit(product?.unit)}
                         aria-label={`Количество: ${product?.name || ''}`}
                         value={row.qty}
                         onChange={(e) => setDraft({
                           ...draft,
                           recipe: draft.recipe.map((r, i) =>
                             i === idx ? { ...r, qty: e.target.value.replace(',', '.') } : r),
                         })} />
                  <button type="button" className="bar-action" aria-label="Убрать ингредиент"
                          onClick={() => setDraft({
                            ...draft,
                            recipe: draft.recipe.filter((_, i) => i !== idx),
                          })}>
                    <Trash2 size={17} />
                  </button>
                </div>
              )
            })}
          </div>

          <div className="bar-form-calc">
            <span>Себестоимость<b>{draftCost ? `${money2(draftCost)} ${currency}` : '—'}</b></span>
            <span>Наценка<b>{pct(draftMarkup)}</b></span>
            {draftPrice != null && draftCost > 0 && (
              <span>Маржа<b>{money2(draftPrice - draftCost)} {currency}</b></span>
            )}
          </div>

          {draft.id && (
            <div className="bc-checks">
              <span className="bc-order-actions">
                <button type="button" className="bar-link" onClick={() => void move('up')}>
                  <ArrowUp size={14} /> выше
                </button>
                <button type="button" className="bar-link" onClick={() => void move('down')}>
                  <ArrowDown size={14} /> ниже
                </button>
              </span>
            </div>
          )}
        </Modal>
      )}
    </main>
  )
}

function MenuCategory({ cat, onOpen }: {
  cat: BcCategory & { items: BcItem[] }
  onOpen: (item: BcItem) => void
}) {
  // Объём выносим в заголовок, только если он одинаков у ВСЕХ позиций раздела.
  // Иначе «200 мл / 1 л» из сока попадёт в заголовок всем безалкогольным.
  const outputs = cat.items.map((i) => (i.output || '').trim())
  const sameOutput = outputs.length > 0 && outputs.every((o) => o === outputs[0])
    ? outputs[0]
    : ''
  // В заголовок выносим только объём/порцию, а не упаковку вроде «жест, банка».
  const commonOutput = /\d\s*(мл|л|г|шт|×)|^(бутылка|бокал|порция)\b/i.test(sameOutput)
    ? sameOutput
    : ''
  const outputSuffix = commonOutput.includes('(') ? ` ${commonOutput}` : ` (${commonOutput})`

  return (
    <section className="bar-menu-cat">
      <h3 className={`bar-menu-cat-title${MAJOR_CATEGORIES.has(cat.name_ru) ? ' is-major' : ''}`}>
        {CATEGORY_TITLE[cat.name_ru] || cat.name_ru || 'Без категории'}
        {commonOutput && <span className="bar-menu-cat-output">{outputSuffix}</span>}
      </h3>
      <div className="bar-menu-lines">
        {cat.items.map((it) => (
          <MenuLine key={it.id} item={it} showOutput={!commonOutput} onOpen={onOpen} />
        ))}
      </div>
    </section>
  )
}

function MenuLine({ item, showOutput, onOpen }: {
  item: BcItem
  showOutput: boolean
  onOpen: (item: BcItem) => void
}) {
  const composition = shortComposition(item.description_ru)
  const hasSub = Boolean(composition) || (showOutput && Boolean(item.output)) || item.cost != null

  return (
    <button type="button" className="bar-menu-line" onClick={() => onOpen(item)}
            aria-label={`Изменить позицию «${item.name_ru}»`}>
      <span className="bar-menu-line-head">
        <span className="bar-menu-line-name">{item.name_ru}</span>
        <span className="bar-menu-line-dots" aria-hidden="true" />
        <span className="bar-menu-line-price">{priceLabel(item)}</span>
      </span>
      {hasSub && (
        <span className="bar-menu-line-sub">
          {composition && <span>{composition}</span>}
          {showOutput && item.output && <span>{item.output}</span>}
          {item.cost != null && (
            <span className="bar-menu-line-cost">
              себест. {money2(item.cost)}
              {item.markup_pct != null && (
                <b className="bar-menu-line-markup">{pct(item.markup_pct)}</b>
              )}
            </span>
          )}
        </span>
      )}
    </button>
  )
}
