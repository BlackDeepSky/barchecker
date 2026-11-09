import type { BcScanTtnDocument } from './api'

export type DeliveryDraft = {
  supplier: string
  doc_no: string
  doc_date: string
  vat_pct: string
  note: string
  lines: { product_id: number; qty: string; price_net: string }[]
}

/** Сегодняшняя дата по местному времени: у Минска UTC+3, ISO-дата может отстать. */
export function today(): string {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

export function isoFromRu(value: string): string {
  const [d, m, y] = (value || '').split('.')
  return d && m && y ? `${y}-${m}-${d}` : ''
}

export function newDeliveryDraft(): DeliveryDraft {
  return {
    supplier: '', doc_no: '', doc_date: today(), vat_pct: '20', note: '',
    lines: [{ product_id: 0, qty: '1', price_net: '' }],
  }
}

/** Распознанная ТТН → черновик прихода. Один документ на форму. */
export function draftFromScan(
  doc: BcScanTtnDocument, documentsCount = 1,
): { draft: DeliveryDraft; info: string } {
  const priced = doc.lines.find((line) => line.price_net && line.price_gross)
  const derived = priced && priced.price_net
    ? Math.round((Number(priced.price_gross) / Number(priced.price_net) - 1) * 100)
    : null
  const vat = derived != null && derived >= 0 && derived <= 60 ? derived : 20
  return {
    draft: {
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
    },
    info: `Распознано строк: ${doc.lines.length}`
      + (doc.supplier ? ` · ${doc.supplier}` : '')
      + (documentsCount > 1 ? ` · документ 1 из ${documentsCount}` : ''),
  }
}
