import { getToken, setSession } from '../auth'

export interface BcSettings {
  venue_name: string
  venue_short: string
  logo_url: string
  accent: string
  theme: string
  currency: string
  default_lang: 'ru' | 'en'
}

export interface BcProduct {
  id: number
  name: string
  category: string
  volume: number | null
  unit: 'л' | 'кг' | 'шт'
  price: number | null
  supplier: string
  purchase_group: string
  is_semi: boolean
}

export interface BcRecipeLine {
  product_id: number
  name: string
  qty: number
  unit: 'л' | 'кг' | 'шт'
  volume: number | null
  price: number | null
  supplier: string
  cost: number
}

export interface BcItem {
  id: number
  category_id: number
  name_ru: string
  name_en: string
  description_ru: string
  description_en: string
  output: string
  price: number | null
  bottle_price: number | null
  sort: number
  visible_internal: boolean
  visible_public: boolean
  recipe?: BcRecipeLine[]
  cost?: number | null
  margin?: number | null
  markup_pct?: number | null
}

export interface BcCategory {
  id: number
  name_ru: string
  name_en: string
  sort: number
  column_no: number
  visible_internal: boolean
  visible_public: boolean
  page_break: boolean
  major: boolean
  items: BcItem[]
}

export interface BcAdminMenu {
  settings: BcSettings
  categories: BcCategory[]
  products: BcProduct[]
}

export interface BcPublicItem {
  id: number
  name: string
  description: string
  output: string
  price: number | null
  bottle_price: number | null
}

export interface BcPublicCategory {
  id: number
  name: string
  column_no: number
  page_break: boolean
  major: boolean
  items: BcPublicItem[]
}

export interface BcPublicMenu {
  venue: {
    name: string
    short: string
    logo_url: string
    accent: string
    theme: string
    currency: string
  }
  lang: 'ru' | 'en'
  categories: BcPublicCategory[]
}

export interface BcDeliveryLine {
  id: number
  product_id: number
  name: string
  unit: 'л' | 'кг' | 'шт'
  volume: number | null
  qty: number
  price_net: number
  price_gross: number
  total_net: number
  total_gross: number
}

export interface BcDelivery {
  id: number
  supplier: string
  doc_no: string
  doc_date: string
  vat_pct: number
  currency: string
  note: string
  total_net: number
  total_gross: number
  positions: number
  created_at: string
  lines?: BcDeliveryLine[]
}

export interface BcDeliveryIn {
  supplier: string
  doc_no: string
  doc_date: string
  vat_pct: number
  note: string
  lines: { product_id: number; qty: number; price_net: number }[]
}

export interface BcStockItem extends BcProduct {
  stock_base: number
  stock_display: number
  stock_value: number
}

export interface BcStock {
  items: BcStockItem[]
  totals: { value: number; liters: number; kg: number; pieces: number }
  based_on: string
}

export interface BcRecountItem {
  id: number
  product_id: number
  name: string
  unit: 'л' | 'кг' | 'шт'
  volume: number | null
  price: number | null
  expected_base: number
  actual_base: number | null
  variance_base: number | null
  variance_value: number
}

export interface BcHomeDelivery {
  id: number
  supplier: string
  doc_no: string
  doc_date: string
  total_gross: number
  currency: string
}

export interface BcHome {
  currency: string
  stock: { items: number; value: number; liters: number; kg: number; pieces: number }
  last_recount: BcRecount | null
  draft: { id: number; created_at: string; positions: number; counted: number } | null
  week_deliveries: { count: number; total: number }
  recent_deliveries: BcHomeDelivery[]
  attention: { kind: string; text: string }[]
}

export interface BcOrderItem {
  product_id: number
  name: string
  volume: number | null
  unit: 'л' | 'кг' | 'шт'
  packs: number
  supplier: string
  price: number | null
  sum: number
  stock_display: number
  usage_display: number
  need_display: number
}

export interface BcOrder {
  available: boolean
  reason: string
  period_days?: number
  cover_days?: number
  data_from?: string
  data_to?: string
  groups: { group: string; items: BcOrderItem[]; sum: number }[]
  total: number
  items_count: number
}

export interface BcExpense {
  id: number
  date: string
  category: string
  amount: number
  note: string
}

export interface BcPrice extends BcProduct {
  last_price: number | null
  prev_price: number | null
  change_pct: number | null
  last_date: string
  last_supplier: string
}

export interface BcFinance {
  month: string
  revenue: number
  revenue_source: 'manual' | 'recounts'
  revenue_note: string
  purchases: number
  shop_total: number
  expenses: BcExpense[]
  expenses_total: number
  profit: number
}

export interface BcShopItem {
  id: number
  product_id: number | null
  name: string
  qty: number
  unit: string
  price: number
  total: number
  is_stock: boolean
  expense_category: string
}

export interface BcShopPurchase {
  id: number
  purchase_date: string
  store: string
  note: string
  total: number
  items: BcShopItem[]
}

export interface BcShopSummary {
  week_start: string
  week_end: string
  store_total: number
  supply_total: number
  spent: number
  purchases: BcShopPurchase[]
}

export interface BcScanCandidate {
  product_id: number
  name: string
  volume: number | null
  unit: string
  score: number
}

export interface BcScanTtnLine {
  raw_name: string
  name: string
  product_id: number | null
  volume: number | null
  unit: string
  qty: number | null
  price_net: number | null
  price_gross: number | null
  sum_net: number | null
  match_score: number
  candidates: BcScanCandidate[]
}

export interface BcScanTtnDocument {
  doc_number: string
  doc_date: string
  supplier: string
  lines: BcScanTtnLine[]
  totals: { qty: number | null; sum_net: number | null; sum_gross: number | null }
}

export interface BcScanReceiptLine {
  raw_name: string
  name: string
  product_id: number | null
  volume: number | null
  unit: string
  qty: number
  price: number
  sum: number
  is_stock: boolean
  category: string
  match_score: number
  candidates: BcScanCandidate[]
}

export interface BcScanReceipt {
  store: string
  date: string
  total: number | null
  lines: BcScanReceiptLine[]
}

export interface BcShopIn {
  date: string
  store: string
  note: string
  items: {
    product_id: number | null
    name: string
    qty: number
    unit: string
    price: number
    is_stock: boolean
    expense_category: string
  }[]
}

export interface BcSemiLine {
  component_id: number
  name: string
  unit: 'л' | 'кг' | 'шт'
  volume: number | null
  price: number | null
  qty: number
  cost: number
  is_semi: boolean
}

export interface BcSemi extends BcProduct {
  lines: BcSemiLine[]
  cost: number | null
}

export interface BcSemiIn {
  name: string
  volume: number
  unit: 'л' | 'кг'
  lines: { component_id: number; qty: number }[]
}

export interface BcRecount {
  id: number
  status: 'draft' | 'completed'
  note: string
  revenue: number | null
  purchases: number | null
  counted_at: string
  completed_at: string
  created_at: string
  positions: number
  counted: number
  shortage_value: number
  surplus_value: number
  markup: number | null
  foodcost: number | null
  items?: BcRecountItem[]
}

function token(): string {
  return getToken()
}

async function req<T>(path: string, options: RequestInit = {}, auth = false): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> || {}),
  }
  if (options.body && !(options.body instanceof FormData)) {
    headers['content-type'] = 'application/json'
  }
  if (auth) {
    const t = token()
    if (t) {
      headers['x-pwa-token'] = t
      headers['x-bar-token'] = t
    }
  }
  const res = await fetch(path, { ...options, headers })
  if (!res.ok) {
    let detail = ''
    try {
      const data = await res.json()
      detail = data.detail || ''
    } catch { /* ignore */ }
    throw new Error(detail ? `${detail} (${res.status})` : `Ошибка ${res.status}`)
  }
  return res.json() as Promise<T>
}

export const bcApi = {
  publicSettings: () => req<BcSettings>('/api/bc/public/settings'),
  publicMenu: (lang: string) =>
    req<BcPublicMenu>(`/api/bc/public/menu?lang=${lang}`),
  login: async (login: string, password: string) => {
    const res = await req<{ token: string; role: string }>('/api/auth/login', {
      method: 'POST', body: JSON.stringify({ login, password }),
    })
    setSession(res.token, res.role)
    return res
  },
  hasToken: () => !!token(),
  adminMenu: () => req<BcAdminMenu>('/api/bc/admin/menu', {}, true),
  saveSettings: (data: BcSettings) =>
    req<{ ok: boolean }>('/api/bc/admin/settings', {
      method: 'PUT', body: JSON.stringify(data),
    }, true),
  uploadLogo: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return req<{ ok: boolean; logo_url: string }>('/api/bc/admin/logo', {
      method: 'POST', body: form,
    }, true)
  },
  createCategory: (data: Partial<BcCategory>) =>
    req<BcCategory>('/api/bc/admin/categories', {
      method: 'POST', body: JSON.stringify(data),
    }, true),
  updateCategory: (id: number, data: Partial<BcCategory>) =>
    req<BcCategory>(`/api/bc/admin/categories/${id}`, {
      method: 'PUT', body: JSON.stringify(data),
    }, true),
  deleteCategory: (id: number) =>
    req<{ ok: boolean }>(`/api/bc/admin/categories/${id}`, { method: 'DELETE' }, true),
  moveCategory: (id: number, direction: 'up' | 'down') =>
    req<{ ok: boolean }>(`/api/bc/admin/categories/${id}/move?direction=${direction}`, {
      method: 'POST',
    }, true),
  createItem: (data: Partial<BcItem>) =>
    req<BcItem>('/api/bc/admin/items', {
      method: 'POST', body: JSON.stringify(data),
    }, true),
  updateItem: (id: number, data: Partial<BcItem>) =>
    req<BcItem>(`/api/bc/admin/items/${id}`, {
      method: 'PUT', body: JSON.stringify(data),
    }, true),
  deleteItem: (id: number) =>
    req<{ ok: boolean }>(`/api/bc/admin/items/${id}`, { method: 'DELETE' }, true),
  moveItem: (id: number, direction: 'up' | 'down') =>
    req<{ ok: boolean }>(`/api/bc/admin/items/${id}/move?direction=${direction}`, {
      method: 'POST',
    }, true),
  createProduct: (data: Partial<BcProduct>) =>
    req<BcProduct>('/api/bc/admin/products', {
      method: 'POST', body: JSON.stringify(data),
    }, true),
  updateProduct: (id: number, data: Partial<BcProduct>) =>
    req<BcProduct>(`/api/bc/admin/products/${id}`, {
      method: 'PUT', body: JSON.stringify(data),
    }, true),
  deleteProduct: (id: number) =>
    req<{ ok: boolean }>(`/api/bc/admin/products/${id}`, { method: 'DELETE' }, true),
  semis: () => req<{ semis: BcSemi[] }>('/api/bc/admin/semis', {}, true),
  createSemi: (data: BcSemiIn) =>
    req<BcSemi>('/api/bc/admin/semis', {
      method: 'POST', body: JSON.stringify(data),
    }, true),
  updateSemi: (id: number, data: BcSemiIn) =>
    req<BcSemi>(`/api/bc/admin/semis/${id}`, {
      method: 'PUT', body: JSON.stringify(data),
    }, true),
  saveSemiRecipe: (id: number, lines: { component_id: number; qty: number }[]) =>
    req<BcSemi>(`/api/bc/admin/semis/${id}/recipe`, {
      method: 'PUT', body: JSON.stringify({ lines }),
    }, true),
  deleteSemi: (id: number) =>
    req<{ ok: boolean }>(`/api/bc/admin/semis/${id}`, { method: 'DELETE' }, true),
  suppliers: () => req<{ suppliers: string[] }>('/api/bc/admin/suppliers', {}, true),
  deliveries: () => req<{ deliveries: BcDelivery[] }>('/api/bc/admin/deliveries', {}, true),
  delivery: (id: number) => req<BcDelivery>(`/api/bc/admin/deliveries/${id}`, {}, true),
  createDelivery: (data: BcDeliveryIn) =>
    req<BcDelivery>('/api/bc/admin/deliveries', {
      method: 'POST', body: JSON.stringify(data),
    }, true),
  deleteDelivery: (id: number) =>
    req<{ ok: boolean }>(`/api/bc/admin/deliveries/${id}`, { method: 'DELETE' }, true),
  stock: () => req<BcStock>('/api/bc/admin/stock', {}, true),
  home: () => req<BcHome>('/api/bc/admin/home', {}, true),
  prices: () => req<{ items: BcPrice[]; suppliers: string[] }>('/api/bc/admin/prices', {}, true),
  shop: (week = '') =>
    req<BcShopSummary>(`/api/bc/admin/shop?week=${week}`, {}, true),
  createShop: (data: BcShopIn) =>
    req<BcShopPurchase>('/api/bc/admin/shop', {
      method: 'POST', body: JSON.stringify(data),
    }, true),
  deleteShop: (id: number) =>
    req<{ ok: boolean }>(`/api/bc/admin/shop/${id}`, { method: 'DELETE' }, true),
  scanTtn: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return req<{ documents: BcScanTtnDocument[] }>('/api/bc/admin/scan/ttn', {
      method: 'POST', body: form,
    }, true)
  },
  scanReceipt: (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return req<BcScanReceipt>('/api/bc/admin/scan/receipt', {
      method: 'POST', body: form,
    }, true)
  },
  finance: (month: string) =>
    req<BcFinance>(`/api/bc/admin/finance?month=${month}`, {}, true),
  saveRevenue: (month: string, amount: number, note: string) =>
    req<{ ok: boolean }>('/api/bc/admin/finance/revenue', {
      method: 'PUT', body: JSON.stringify({ month, amount, note }),
    }, true),
  createExpense: (data: { date: string; category: string; amount: number; note: string }) =>
    req<BcExpense>('/api/bc/admin/expenses', {
      method: 'POST', body: JSON.stringify(data),
    }, true),
  deleteExpense: (id: number) =>
    req<{ ok: boolean }>(`/api/bc/admin/expenses/${id}`, { method: 'DELETE' }, true),
  order: (coverDays = 7) =>
    req<BcOrder>(`/api/bc/admin/order?cover_days=${coverDays}`, {}, true),
  recounts: () => req<{ recounts: BcRecount[] }>('/api/bc/admin/recounts', {}, true),
  recount: (id: number) => req<BcRecount>(`/api/bc/admin/recounts/${id}`, {}, true),
  startRecount: () => req<BcRecount>('/api/bc/admin/recounts', { method: 'POST' }, true),
  saveRecountItems: (id: number, items: { product_id: number; actual_base: number | null }[]) =>
    req<BcRecount>(`/api/bc/admin/recounts/${id}/items`, {
      method: 'PUT', body: JSON.stringify({ items }),
    }, true),
  completeRecount: (
    id: number,
    items: { product_id: number; actual_base: number | null }[],
    revenue: number | null,
    note: string,
  ) => req<BcRecount>(`/api/bc/admin/recounts/${id}/complete`, {
    method: 'POST', body: JSON.stringify({ items, revenue, note }),
  }, true),
  deleteRecount: (id: number) =>
    req<{ ok: boolean }>(`/api/bc/admin/recounts/${id}`, { method: 'DELETE' }, true),
  saveRecipe: (itemId: number, lines: { product_id: number; qty: number }[]) =>
    req<{ ok: boolean; cost: number }>(`/api/bc/admin/items/${itemId}/recipe`, {
      method: 'PUT', body: JSON.stringify({ lines }),
    }, true),
}
