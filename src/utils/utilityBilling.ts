import type { BillingProduct, BillingProductUnit, Sale, SaleBillLine } from '../types'
import { computeGstOnTaxable } from './gstSplit'
import { roundToWholeRupee } from './saleReturns'

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100
}

export function normalizeAlias(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, '')
}

export function formatProductUnit(unit: BillingProductUnit): string {
  return unit === 'boxes' ? 'Box' : 'Nos'
}

export function formatProductUnitPlural(unit: BillingProductUnit): string {
  return unit === 'boxes' ? 'Boxes' : 'Nos'
}

export { computeGstOnTaxable, splitGstHalf } from './gstSplit'

export type UtilityBillLineDraft = {
  id: string
  productId?: string
  alias: string
  itemName: string
  unit: BillingProductUnit
  quantity: number
  rate: number
}

export type UtilityBillTotals = {
  itemsSubtotal: number
  discountAmount: number
  taxable: number
  gstPercent: number
  taxAmount: number
  cgstAmount: number
  sgstAmount: number
  grandTotal: number
}

export function computeUtilityBillTotals(
  lines: Array<Pick<UtilityBillLineDraft, 'itemName' | 'quantity' | 'rate'>>,
  discountAmount: number,
  gstPercent: number,
): UtilityBillTotals {
  const itemsSubtotal = roundMoney(
    lines.reduce((sum, row) => {
      if (!row.itemName.trim() || !(row.quantity > 0)) return sum
      return sum + roundMoney(Math.max(0, row.quantity) * Math.max(0, row.rate))
    }, 0),
  )
  const discount = Math.max(0, Math.min(itemsSubtotal, roundMoney(discountAmount)))
  const taxable = roundMoney(Math.max(0, itemsSubtotal - discount))
  const gst = computeGstOnTaxable(taxable, gstPercent)
  const grandTotal = roundToWholeRupee(roundMoney(taxable + gst.taxAmount))
  return {
    itemsSubtotal,
    discountAmount: discount,
    taxable,
    gstPercent: gst.gstPercent,
    taxAmount: gst.taxAmount,
    cgstAmount: gst.cgstAmount,
    sgstAmount: gst.sgstAmount,
    grandTotal,
  }
}

export function draftLinesToSaleBillLines(lines: UtilityBillLineDraft[]): SaleBillLine[] {
  return lines
    .filter((row) => row.itemName.trim() && row.quantity > 0 && row.rate >= 0)
    .map((row) => ({
      id: row.id,
      productId: row.productId,
      alias: row.alias.trim() || undefined,
      itemName: row.itemName.trim(),
      unit: row.unit,
      quantity: row.quantity,
      rate: row.rate,
      amount: roundMoney(row.quantity * row.rate),
    }))
}

export function findProductByAlias(
  products: BillingProduct[],
  aliasRaw: string,
): BillingProduct | undefined {
  const key = normalizeAlias(aliasRaw)
  if (!key) return undefined
  return products.find((row) => normalizeAlias(row.alias) === key)
}

/** Match products by alias or name as the user types (FR, FRO, frock, …). */
export function matchProductsByAliasPrefix(
  products: BillingProduct[],
  query: string,
  limit = 8,
): BillingProduct[] {
  const raw = query.trim()
  const qAlias = normalizeAlias(raw)
  const qName = raw.toLowerCase()
  if (!qAlias && !qName) return products.slice(0, limit)

  const exact: BillingProduct[] = []
  const starts: BillingProduct[] = []
  const contains: BillingProduct[] = []
  for (const row of products) {
    const alias = normalizeAlias(row.alias)
    const name = row.name.trim().toLowerCase()
    if ((qAlias && alias === qAlias) || (qName && name === qName)) {
      exact.push(row)
      continue
    }
    if (
      (qAlias && alias.startsWith(qAlias)) ||
      (qName && name.startsWith(qName))
    ) {
      starts.push(row)
      continue
    }
    if (
      (qAlias && alias.includes(qAlias)) ||
      (qName && name.includes(qName))
    ) {
      contains.push(row)
    }
  }
  return [...exact, ...starts, ...contains].slice(0, limit)
}

/** Pick the best product for Enter on the item field. */
export function resolveProductFromQuery(
  products: BillingProduct[],
  query: string,
): BillingProduct | undefined {
  const matches = matchProductsByAliasPrefix(products, query, 20)
  if (matches.length === 0) return undefined
  const qAlias = normalizeAlias(query)
  const qName = query.trim().toLowerCase()
  const exactAlias = matches.find((row) => normalizeAlias(row.alias) === qAlias)
  if (exactAlias) return exactAlias
  const exactName = matches.find((row) => row.name.trim().toLowerCase() === qName)
  if (exactName) return exactName
  if (matches.length === 1) return matches[0]
  const aliasStart = matches.find((row) => normalizeAlias(row.alias).startsWith(qAlias))
  if (aliasStart) return aliasStart
  const nameStart = matches.find((row) => row.name.trim().toLowerCase().startsWith(qName))
  return nameStart ?? matches[0]
}

const UTILITY_BILL_SEQ_KEY = 'cash-counter-utility-bill-seq'

export function allocateUtilityBillNumber(): number {
  try {
    const raw = localStorage.getItem(UTILITY_BILL_SEQ_KEY)
    const current = Math.max(0, Math.floor(Number(raw) || 0))
    const next = current + 1
    localStorage.setItem(UTILITY_BILL_SEQ_KEY, String(next))
    return next
  } catch {
    return 1
  }
}

export function noteUtilityBillNumberUsed(n: number) {
  const value = Math.floor(Number(n) || 0)
  if (value < 1) return
  try {
    const raw = localStorage.getItem(UTILITY_BILL_SEQ_KEY)
    const current = Math.max(0, Math.floor(Number(raw) || 0))
    if (value > current) localStorage.setItem(UTILITY_BILL_SEQ_KEY, String(value))
  } catch {
    // ignore
  }
}

/** Next utility bill number without allocating. */
export function peekUtilityBillNumber(): number {
  try {
    const raw = localStorage.getItem(UTILITY_BILL_SEQ_KEY)
    const current = Math.max(0, Math.floor(Number(raw) || 0))
    return current + 1
  } catch {
    return 1
  }
}

/** Keep local sequence at least as high as numbers already on Utilities bills. */
export function syncUtilityBillSequenceFromSales(sales: Sale[]) {
  let max = 0
  for (const sale of sales) {
    if (sale.source !== 'utilities') continue
    const n = Math.floor(Number(sale.utilityBillNo) || 0)
    if (n > max) max = n
  }
  noteUtilityBillNumberUsed(max)
}

/** Permanent Utilities bill document (stays in records forever). */
export function isUtilityCreatedBill(sale: Sale): boolean {
  if (sale.source !== 'utilities') return false
  if (sale.utilityDocKind === 'created') return true
  // Legacy single-row bill (pre parent/child split).
  return !sale.parentSplitId && sale.utilityDocKind !== 'pending_balance'
}

/** Collectable remaining-balance row linked to a created bill. */
export function isUtilityPendingBalance(sale: Sale): boolean {
  if (sale.source !== 'utilities' || sale.status !== 'pending') return false
  if (sale.utilityDocKind === 'pending_balance') return true
  if (sale.parentSplitId) return true
  // Legacy: the same row is both document and pending.
  return !sale.utilityDocKind
}

/** Created document that must not appear in Counter → Pending. */
export function isUtilityCreatedOnlyDoc(sale: Sale): boolean {
  return sale.source === 'utilities' && sale.utilityDocKind === 'created'
}

export function findUtilityPendingChild(created: Sale, sales: Sale[]): Sale | undefined {
  return sales.find(
    (row) =>
      row.source === 'utilities' &&
      row.status === 'pending' &&
      row.parentSplitId === created.id,
  )
}

export function resolveUtilityCreatedBill(sale: Sale, sales: Sale[]): Sale {
  if (sale.utilityDocKind === 'pending_balance' && sale.parentSplitId) {
    const parent = sales.find((row) => row.id === sale.parentSplitId)
    if (parent) return parent
  }
  return sale
}
