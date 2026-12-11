import { useDeferredValue, useMemo, useState } from 'react'
import { useCash } from '../context/CashContext'
import type { AppData, SaleReturnEntry } from '../types'
import SaleReturnModal from './SaleReturnModal'
import { buildCustomerReturnHistory, type CustomerReturnHistoryRow } from '../utils/customerAdvance'
import { formatDate, formatMoney } from '../utils/format'
import { formatReturnSourceBillNumber, stampReturnBillNumberOnEntries } from '../utils/returnBillNumbers'
import { printReturnBill, type ReturnBillPrintInput } from '../utils/returnBillPrint'
import {
  saleBillGroupPaidTotal,
  saleBillPaymentLines,
  saleGrossBillAmount,
  saleReturnGridFromEntries,
  saleReturnGridTotals,
  type SaleReturnGridRow,
} from '../utils/saleReturns'
import './ReturnLookupPanel.css'

type ReturnBillCard = {
  key: string
  customerName: string
  at: string
  amount: number
  itemCount: number
  source: 'bill' | 'advance'
  saleId?: string
  advanceId?: string
  searchText: string
  returnEntries?: SaleReturnEntry[]
}

type ViewerState = {
  card: ReturnBillCard
  mode: 'view' | 'edit'
}

function toCards(history: CustomerReturnHistoryRow[]): ReturnBillCard[] {
  return history.map((row) => {
    const entries = row.returnEntries ?? []
    return {
      key: `${row.source}-${row.id}`,
      customerName: row.customerName,
      at: row.at,
      amount: row.amount,
      itemCount: entries.length > 0 ? entries.length : 1,
      source: row.source,
      saleId: row.saleId,
      advanceId: row.advanceId,
      searchText: [row.customerName, row.itemLabel, ...(entries.map((e) => e.itemName) ?? [])]
        .join(' ')
        .toLowerCase(),
      returnEntries: entries.length > 0 ? entries : undefined,
    }
  })
}

function buildPrintInputFromEntries(
  customerName: string,
  entries: SaleReturnEntry[],
  printedAt?: string,
): ReturnBillPrintInput | null {
  if (entries.length === 0) return null
  const { entries: stamped, returnBillNumber } = stampReturnBillNumberOnEntries(entries)
  const state = saleReturnGridFromEntries(stamped)
  const { rows, discountAmount, taxAmount, gstPercent, cgstAmount, sgstAmount } = state
  const totals = saleReturnGridTotals(rows, {
    discountAmount,
    taxAmount,
    cgstAmount,
    sgstAmount,
  })
  const at =
    printedAt ??
    [...stamped].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    )[0]?.createdAt

  return {
    customerName,
    returnNumber: returnBillNumber,
    rows,
    itemsSubtotal: totals.itemsSubtotal,
    discountAmount: totals.discountAmount,
    taxAmount: totals.taxAmount,
    gstPercent,
    cgstAmount: totals.cgstAmount,
    sgstAmount: totals.sgstAmount,
    grandTotal: totals.grandTotal,
    printedAt: at,
  }
}

function buildPrintInputFromSale(
  data: AppData,
  saleId: string,
): ReturnBillPrintInput | null {
  const sale = data.sales.find((row) => row.id === saleId)
  const entries = sale?.returns ?? []
  if (!sale || entries.length === 0) return null
  return buildPrintInputFromEntries(
    sale.customerName ?? 'Walk-in',
    entries,
    sale.updatedAt,
  )
}

function buildPrintInputFromAdvanceFallback(card: ReturnBillCard): ReturnBillPrintInput {
  const row: SaleReturnGridRow = {
    id: card.key,
    itemName: 'Return',
    quantity: 1,
    rate: card.amount,
    createdAt: card.at,
  }
  const { returnBillNumber } = stampReturnBillNumberOnEntries([])
  return {
    customerName: card.customerName,
    returnNumber: returnBillNumber,
    rows: [row],
    itemsSubtotal: card.amount,
    discountAmount: 0,
    taxAmount: 0,
    grandTotal: card.amount,
    printedAt: card.at,
  }
}

function resolvePrintInput(data: AppData, card: ReturnBillCard): ReturnBillPrintInput | null {
  if (card.returnEntries && card.returnEntries.length > 0) {
    return buildPrintInputFromEntries(card.customerName, card.returnEntries, card.at)
  }
  if (card.source === 'bill' && card.saleId) {
    return buildPrintInputFromSale(data, card.saleId)
  }
  // Prefer live advance ledger entries when available.
  if (card.advanceId) {
    const advance = (data.customerAdvances ?? []).find((row) => row.id === card.advanceId)
    if (advance?.returnEntries && advance.returnEntries.length > 0) {
      return buildPrintInputFromEntries(advance.customerName, advance.returnEntries, advance.at)
    }
  }
  return buildPrintInputFromAdvanceFallback(card)
}

function resolveExistingEntries(data: AppData, card: ReturnBillCard): SaleReturnEntry[] {
  if (card.source === 'bill' && card.saleId) {
    return data.sales.find((row) => row.id === card.saleId)?.returns ?? card.returnEntries ?? []
  }
  if (card.advanceId) {
    return (
      (data.customerAdvances ?? []).find((row) => row.id === card.advanceId)?.returnEntries ??
      card.returnEntries ??
      []
    )
  }
  return card.returnEntries ?? []
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none">
      <path
        d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  )
}

function PrintIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none">
      <path
        d="M7 8V4.8A1.8 1.8 0 0 1 8.8 3h6.4A1.8 1.8 0 0 1 17 4.8V8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M7 16H5.5A2.5 2.5 0 0 1 3 13.5v-3A2.5 2.5 0 0 1 5.5 8h13A2.5 2.5 0 0 1 21 10.5v3a2.5 2.5 0 0 1-2.5 2.5H17"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <rect
        x="7"
        y="14"
        width="10"
        height="7"
        rx="1.4"
        stroke="currentColor"
        strokeWidth="1.6"
      />
    </svg>
  )
}

export default function ReturnLookupPanel({ compact = false }: { compact?: boolean }) {
  const { data, replaceSaleReturns, replaceAdvanceReturnEntries } = useCash()
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [viewer, setViewer] = useState<ViewerState | null>(null)

  const history = useMemo(() => buildCustomerReturnHistory(data), [data])
  const bills = useMemo(() => toCards(history), [history])

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase()
    if (!q) return bills
    return bills.filter(
      (row) =>
        row.searchText.includes(q) ||
        String(row.amount).includes(q) ||
        (row.saleId ?? '').toLowerCase().includes(q),
    )
  }, [bills, deferredSearch])

  const limit = compact ? 40 : 200

  const viewerSale =
    viewer?.card.source === 'bill' && viewer.card.saleId
      ? data.sales.find((row) => row.id === viewer.card.saleId)
      : undefined

  const viewerEntries = viewer ? resolveExistingEntries(data, viewer.card) : []

  async function handlePrint(card: ReturnBillCard) {
    if (busyKey) return
    const existing = resolveExistingEntries(data, card)
    const hadNumber = existing.some(
      (row) => typeof row.returnBillNumber === 'number' && row.returnBillNumber >= 1,
    )
    let input: ReturnBillPrintInput | null = null
    if (existing.length > 0) {
      const { entries: stamped } = stampReturnBillNumberOnEntries(existing)
      if (!hadNumber) {
        if (card.source === 'bill' && card.saleId) {
          replaceSaleReturns(card.saleId, stamped)
        } else if (card.advanceId) {
          replaceAdvanceReturnEntries(card.advanceId, stamped)
        }
      }
      input = buildPrintInputFromEntries(card.customerName, stamped, card.at)
    } else {
      input = resolvePrintInput(data, card)
    }
    if (!input || input.rows.length === 0) {
      window.alert('Could not load this return bill.')
      return
    }
    setBusyKey(`${card.key}:print`)
    try {
      await printReturnBill(input)
    } catch {
      window.alert('Print failed.')
    } finally {
      setBusyKey(null)
    }
  }

  function openViewer(card: ReturnBillCard) {
    const entries = resolveExistingEntries(data, card)
    if (entries.length === 0) {
      window.alert('Item details are not available for this older return. Use Print if needed.')
      return
    }
    setViewer({ card, mode: 'view' })
  }

  return (
    <div className={`return-lookup ${compact ? 'return-lookup--compact' : ''}`}>
      {!compact ? (
        <p className="return-lookup-hint">
          Search return bills. View opens the return in read-only form; Edit unlocks changes. Print
          uses the return bill layout.
        </p>
      ) : null}

      <div className="return-lookup-search-wrap">
        <label className="return-lookup-search-label" htmlFor="return-lookup-search">
          Search returns
        </label>
        <input
          id="return-lookup-search"
          className="return-lookup-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Customer, item, or amount"
          autoComplete="off"
        />
      </div>

      <p className="return-lookup-count" aria-live="polite">
        {filtered.length} {filtered.length === 1 ? 'return bill' : 'return bills'}
      </p>

      {filtered.length === 0 ? (
        <p className="return-lookup-empty">
          {bills.length === 0 ? 'No returns recorded yet.' : 'No returns match this search.'}
        </p>
      ) : (
        <ul className="return-lookup-list">
          {filtered.slice(0, limit).map((card) => {
            const printing = busyKey === `${card.key}:print`
            const meta =
              card.source === 'advance'
                ? card.itemCount === 1
                  ? 'Credited to advance · 1 item'
                  : `Credited to advance · ${card.itemCount} items`
                : card.itemCount === 1
                  ? 'Return bill · 1 item'
                  : `Return bill · ${card.itemCount} items`

            return (
              <li key={card.key} className="return-lookup-card">
                <div className="return-lookup-card__body">
                  <div className="return-lookup-card__main">
                    <strong>{card.customerName}</strong>
                    <span className="return-lookup-meta">{meta}</span>
                    <span className="return-lookup-date">{formatDate(card.at)}</span>
                  </div>
                  <div className="return-lookup-card__side">
                    <strong className="return-lookup-amount">{formatMoney(card.amount)}</strong>
                    <div className="return-lookup-actions">
                      <button
                        type="button"
                        className="return-lookup-icon-btn"
                        title="View bill"
                        aria-label={`View return bill for ${card.customerName}`}
                        disabled={Boolean(busyKey)}
                        onClick={() => openViewer(card)}
                      >
                        <EyeIcon />
                        <span className="return-lookup-icon-btn__label">View</span>
                      </button>
                      <button
                        type="button"
                        className="return-lookup-icon-btn"
                        title="Print bill"
                        aria-label={`Print return bill for ${card.customerName}`}
                        disabled={Boolean(busyKey)}
                        onClick={() => void handlePrint(card)}
                      >
                        <PrintIcon />
                        <span className="return-lookup-icon-btn__label">
                          {printing ? '…' : 'Print'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {viewer ? (
        <SaleReturnModal
          open
          fullPage
          readOnly={viewer.mode === 'view'}
          onRequestEdit={() => setViewer({ ...viewer, mode: 'edit' })}
          onClose={() => setViewer(null)}
          customerName={viewer.card.customerName}
          estimateName={viewer.card.customerName}
          billNumber={
            viewerSale ? formatReturnSourceBillNumber(viewerSale) : undefined
          }
          returnNumberScope={
            viewer.card.saleId || viewer.card.advanceId || viewer.card.customerName || 'general'
          }
          originalBill={viewerSale ? saleGrossBillAmount(viewerSale) : 0}
          paidSoFar={
            viewerSale ? saleBillGroupPaidTotal(viewerSale, data.sales) : 0
          }
          paymentLines={
            viewerSale ? saleBillPaymentLines(viewerSale, data.sales) : []
          }
          existingReturns={viewerEntries}
          maxReturnable={
            viewerSale
              ? Math.max(
                  0,
                  saleGrossBillAmount(viewerSale) -
                    saleBillGroupPaidTotal(viewerSale, data.sales),
                )
              : Math.max(viewer.card.amount * 20, 1_000_000)
          }
          creditToAdvancePrompt={false}
          onChangeReturns={(returns) => {
            if (viewer.card.source === 'bill' && viewer.card.saleId) {
              replaceSaleReturns(viewer.card.saleId, returns)
              setViewer(null)
              return
            }
            if (viewer.card.advanceId) {
              replaceAdvanceReturnEntries(viewer.card.advanceId, returns)
              setViewer(null)
              return
            }
            setViewer(null)
          }}
        />
      ) : null}
    </div>
  )
}
