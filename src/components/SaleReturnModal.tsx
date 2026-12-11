import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useCash } from '../context/CashContext'
import type { SaleReturnEntry } from '../types'
import { formatMoney } from '../utils/format'
import { listAssignableSalesStaff } from '../utils/salesman'
import SalesmanPicker from './SalesmanPicker'
import { printReturnBill } from '../utils/returnBillPrint'
import {
  allocateReturnBillNumber,
  getReturnBillNumberFromEntries,
  stampReturnBillNumberOnEntries,
} from '../utils/returnBillNumbers'
import {
  buildSaleReturnEntriesFromGrid,
  resolveSaleReturnFooterAmounts,
  saleReturnGridFromEntries,
  saleReturnGridTotals,
  saleReturnLineSubtotal,
  type SaleReturnDraft,
  type SaleReturnGridRow,
  type SaleReturnMoneyMode,
} from '../utils/saleReturns'
import type { SaleBillPaymentLine } from '../utils/saleReturns'
import {
  formatProductUnit,
  matchProductsByAliasPrefix,
  resolveProductFromQuery,
} from '../utils/utilityBilling'
import './SaleReturnModal.css'

export type { SaleReturnDraft }

type SaleReturnModalProps = {
  open: boolean
  onClose: () => void
  customerName?: string
  /** Estimate / party name on the printed return bill. */
  estimateName?: string
  /** Original bill reference shown on the return bill. */
  billNumber?: string
  /** Scope key for sequential "R Number" (usually sale id). */
  returnNumberScope?: string
  originalBill: number
  paidSoFar?: number
  paymentLines?: SaleBillPaymentLine[]
  existingReturns: SaleReturnEntry[]
  /** Max total return value allowed (gross − paid). */
  maxReturnable: number
  /** Replace the full return list (add / edit / delete) and recalculate. */
  onChangeReturns: (returns: SaleReturnEntry[]) => void
  /** No bill at counter — confirm crediting return amount to customer advance. */
  creditToAdvancePrompt?: boolean
  /** Open the billing grid as view-only (qty / rate / amount visible, no edits). */
  readOnly?: boolean
  /** Shown beside Close when readOnly — switches into edit mode. */
  onRequestEdit?: () => void
  /** Large bright page-style layout (Utilities View) instead of a dim bottom sheet. */
  fullPage?: boolean
  staffId?: string
  onStaffIdChange?: (staffId: string | null) => void
}

function emptyRow(): SaleReturnGridRow {
  return {
    id: crypto.randomUUID(),
    itemName: '',
    quantity: 0,
    rate: 0,
    createdAt: new Date().toISOString(),
  }
}

/** No item name, qty, or rate — blank draft line, not a real item. */
function isEmptyGridRow(row: SaleReturnGridRow): boolean {
  return !row.itemName.trim() && !(row.quantity > 0) && !(row.rate > 0)
}

/** Row is not a complete billable line (needs name + qty + rate). */
function isIncompleteGridRow(row: SaleReturnGridRow): boolean {
  return !row.itemName.trim() || !(row.quantity > 0) || !(row.rate > 0)
}

function stripTrailingEmptyRows(rows: SaleReturnGridRow[]): SaleReturnGridRow[] {
  const next = [...rows]
  while (next.length > 0 && isEmptyGridRow(next[next.length - 1])) {
    next.pop()
  }
  return next
}

function stripTrailingIncompleteRows(rows: SaleReturnGridRow[]): SaleReturnGridRow[] {
  const next = [...rows]
  while (next.length > 0 && isIncompleteGridRow(next[next.length - 1])) {
    next.pop()
  }
  return next
}

function focusCell(rowId: string, field: 'item' | 'qty' | 'rate') {
  window.requestAnimationFrame(() => {
    const el = document.querySelector<HTMLInputElement>(
      `[data-return-row="${rowId}"][data-return-field="${field}"]`,
    )
    el?.focus()
    el?.select()
  })
}

function focusDiscountField() {
  window.requestAnimationFrame(() => {
    const el = document.querySelector<HTMLInputElement>('[data-return-field="discount"]')
    el?.focus()
    el?.select()
  })
}

function parsePositiveInput(raw: string): number {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}

export default function SaleReturnModal({
  open,
  onClose,
  customerName,
  estimateName,
  billNumber,
  returnNumberScope: _returnNumberScope,
  originalBill,
  paidSoFar = 0,
  paymentLines = [],
  existingReturns,
  maxReturnable,
  onChangeReturns,
  creditToAdvancePrompt = false,
  readOnly = false,
  onRequestEdit,
  fullPage = false,
  staffId,
  onStaffIdChange,
}: SaleReturnModalProps) {
  const { data } = useCash()
  const products = data.billingProducts ?? []
  const salesStaff = useMemo(() => listAssignableSalesStaff(data), [data])
  const [rows, setRows] = useState<SaleReturnGridRow[]>([emptyRow()])
  const [discountStr, setDiscountStr] = useState('')
  const [taxStr, setTaxStr] = useState('')
  const [discountMode, setDiscountMode] = useState<SaleReturnMoneyMode>('percent')
  const [error, setError] = useState('')
  const [printStatus, setPrintStatus] = useState('')
  const [printing, setPrinting] = useState(false)
  const [advanceConfirm, setAdvanceConfirm] = useState(false)
  const [assignedReturnNumber, setAssignedReturnNumber] = useState<number | null>(null)
  const [selectedCell, setSelectedCell] = useState<{
    rowId: string
    field: 'item' | 'rate' | 'qty' | 'amount'
  } | null>(null)
  const [suggestPos, setSuggestPos] = useState<{
    top: number
    left: number
    width: number
  } | null>(null)
  const itemInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const skipNextSync = useRef(false)
  const hydratedKey = useRef('')
  const wasOpen = useRef(false)
  const gridWrapRef = useRef<HTMLDivElement | null>(null)

  const noBillMode = originalBill <= 0 && paidSoFar <= 0 && creditToAdvancePrompt

  function resetGridLocal() {
    setRows([emptyRow()])
    setDiscountStr('')
    setTaxStr('')
    setDiscountMode('percent')
    setError('')
    setPrintStatus('')
    setPrinting(false)
    setAdvanceConfirm(false)
    setAssignedReturnNumber(null)
    setSelectedCell(null)
  }

  function ensureReturnBillNumber(): number {
    if (assignedReturnNumber != null && assignedReturnNumber >= 1) return assignedReturnNumber
    const existing = getReturnBillNumberFromEntries(existingReturns)
    if (existing != null) {
      setAssignedReturnNumber(existing)
      return existing
    }
    const next = allocateReturnBillNumber()
    setAssignedReturnNumber(next)
    return next
  }

  function stampBuiltEntries(built: SaleReturnEntry[]): SaleReturnEntry[] {
    const { entries, returnBillNumber } = stampReturnBillNumberOnEntries(
      built,
      ensureReturnBillNumber(),
    )
    if (assignedReturnNumber !== returnBillNumber) setAssignedReturnNumber(returnBillNumber)
    return entries
  }

  useEffect(() => {
    if (!open) {
      wasOpen.current = false
      hydratedKey.current = ''
      skipNextSync.current = false
      resetGridLocal()
      return
    }

    const openedNow = !wasOpen.current
    wasOpen.current = true
    const key = `${existingReturns.map((r) => `${r.id}:${r.amount}:${r.quantity}:${r.rate}`).join('|')}|${existingReturns.length}`

    // While open, skip one echo after we push commits to the parent.
    // Always re-hydrate when the modal first opens so a prior return never sticks.
    if (!openedNow && skipNextSync.current) {
      skipNextSync.current = false
      hydratedKey.current = key
      return
    }
    if (!openedNow && key === hydratedKey.current) return

    skipNextSync.current = false
    hydratedKey.current = key
    if (existingReturns.length > 0) {
      setAssignedReturnNumber(getReturnBillNumberFromEntries(existingReturns) ?? null)
      const state = saleReturnGridFromEntries(existingReturns)
      setRows(state.rows.length > 0 ? state.rows : [emptyRow()])
      if (state.discountAmount > 0) {
        setDiscountMode('amount')
        setDiscountStr(String(state.discountAmount))
      } else {
        setDiscountMode('percent')
        setDiscountStr('')
      }
      if (state.gstPercent != null && state.gstPercent > 0) {
        setTaxStr(String(state.gstPercent))
      } else if (state.taxAmount > 0 && state.rows.length > 0) {
        const sub = state.rows.reduce(
          (sum, row) => sum + saleReturnLineSubtotal(row.quantity, row.rate),
          0,
        )
        const afterDiscount = Math.max(0, sub - (state.discountAmount || 0))
        const pct =
          afterDiscount > 0
            ? Math.round((state.taxAmount / afterDiscount) * 10000) / 100
            : 0
        setTaxStr(pct > 0 ? String(pct) : '')
      } else {
        setTaxStr('')
      }
    } else {
      resetGridLocal()
      return
    }
    setError('')
    setAdvanceConfirm(false)
  }, [open, existingReturns])

  const itemsSubtotal = useMemo(
    () =>
      Math.round(
        rows.reduce((sum, row) => sum + saleReturnLineSubtotal(row.quantity, row.rate), 0) * 100,
      ) / 100,
    [rows],
  )

  const resolvedFooter = useMemo(() => {
    const resolved = resolveSaleReturnFooterAmounts(
      itemsSubtotal,
      parsePositiveInput(discountStr),
      discountMode,
      parsePositiveInput(taxStr),
      'percent',
    )
    return {
      discountAmount: resolved.discountAmount,
      taxAmount: resolved.taxAmount,
      gstPercent: resolved.gstPercent,
      cgstAmount: resolved.cgstAmount,
      sgstAmount: resolved.sgstAmount,
    }
  }, [itemsSubtotal, discountStr, discountMode, taxStr])

  const footer = {
    discountAmount: resolvedFooter.discountAmount,
    taxAmount: resolvedFooter.taxAmount,
    gstPercent: resolvedFooter.gstPercent,
    cgstAmount: resolvedFooter.cgstAmount,
    sgstAmount: resolvedFooter.sgstAmount,
  }

  const totals = useMemo(
    () => saleReturnGridTotals(rows, footer),
    [rows, footer.discountAmount, footer.taxAmount, footer.cgstAmount, footer.sgstAmount],
  )

  const FIELD_ORDER = ['item', 'rate', 'qty', 'amount'] as const
  type NavField = (typeof FIELD_ORDER)[number]

  const navigableRows = useMemo(
    () => (readOnly ? rows.filter((row) => !isEmptyGridRow(row)) : rows),
    [rows, readOnly],
  )

  const itemSuggestions = useMemo(() => {
    if (readOnly || !selectedCell || selectedCell.field !== 'item') return []
    const row = rows.find((r) => r.id === selectedCell.rowId)
    const query = row?.itemName.trim() ?? ''
    if (!query) return []
    return matchProductsByAliasPrefix(products, query, 8)
  }, [readOnly, selectedCell, rows, products])

  useLayoutEffect(() => {
    if (!open || itemSuggestions.length === 0 || !selectedCell || selectedCell.field !== 'item') {
      setSuggestPos(null)
      return
    }
    const place = () => {
      const el = itemInputRefs.current[selectedCell.rowId]
      if (!el) {
        setSuggestPos(null)
        return
      }
      const rect = el.getBoundingClientRect()
      setSuggestPos({
        top: rect.bottom + 4,
        left: rect.left,
        width: Math.max(rect.width, 220),
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, itemSuggestions.length, selectedCell, rows])

  useEffect(() => {
    if (!open) {
      setSelectedCell(null)
      return
    }
    // Keep selection only if that row still exists; never auto-select on open.
    setSelectedCell((prev) => {
      if (!prev) return null
      if (!navigableRows.some((row) => row.id === prev.rowId)) return null
      return prev
    })
    if (readOnly) {
      window.requestAnimationFrame(() => {
        gridWrapRef.current?.focus({ preventScroll: true })
      })
    }
  }, [open, navigableRows, readOnly])

  function scrollCellIntoView(rowId: string, field: NavField) {
    window.requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(
        `[data-return-row-id="${rowId}"] [data-nav-field="${field}"]`,
      )
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  }

  function selectCell(rowId: string, field: NavField, focusInput = true) {
    setSelectedCell({ rowId, field })
    scrollCellIntoView(rowId, field)
    if (readOnly) {
      // Never leave focus on a cell input — that keeps an old focus ring after arrow moves.
      const active = document.activeElement
      if (active instanceof HTMLElement && gridWrapRef.current?.contains(active)) {
        active.blur()
      }
      gridWrapRef.current?.focus({ preventScroll: true })
      return
    }
    if (focusInput && field !== 'amount') {
      focusCell(rowId, field)
    } else if (document.activeElement instanceof HTMLElement) {
      if (gridWrapRef.current?.contains(document.activeElement)) {
        document.activeElement.blur()
      }
    }
  }

  function moveSelection(rowDelta: number, fieldDelta: number) {
    if (navigableRows.length === 0) return

    if (!selectedCell) {
      const first = navigableRows[0]
      if (first) selectCell(first.id, 'item')
      return
    }

    const rowIndex = navigableRows.findIndex((row) => row.id === selectedCell.rowId)
    const fieldIndex = FIELD_ORDER.indexOf(selectedCell.field)
    if (rowIndex < 0 || fieldIndex < 0) {
      selectCell(navigableRows[0].id, 'item')
      return
    }

    if (fieldDelta !== 0) {
      const nextFieldIndex =
        (fieldIndex + fieldDelta + FIELD_ORDER.length) % FIELD_ORDER.length
      selectCell(selectedCell.rowId, FIELD_ORDER[nextFieldIndex])
      return
    }

    if (rowDelta !== 0) {
      const nextRowIndex = Math.max(
        0,
        Math.min(navigableRows.length - 1, rowIndex + rowDelta),
      )
      selectCell(navigableRows[nextRowIndex].id, selectedCell.field)
    }
  }

  function isTargetInReturnGrid(target: EventTarget | null): boolean {
    if (!(target instanceof Node)) return false
    if (gridWrapRef.current?.contains(target)) return true
    const active = document.activeElement
    return Boolean(active && gridWrapRef.current?.contains(active))
  }

  const balanceCap = Math.max(0, maxReturnable)
  const creditBeforeReturn = Math.max(0, originalBill - paidSoFar)
  const creditAfterReturn = Math.max(0, creditBeforeReturn - totals.grandTotal)

  function markCommitted(built: SaleReturnEntry[]) {
    skipNextSync.current = true
    hydratedKey.current = `${built.map((r) => `${r.id}:${r.amount}:${r.quantity}:${r.rate}`).join('|')}|${built.length}`
  }

  function commitReturns(nextRows: SaleReturnGridRow[], nextFooter = footer): SaleReturnEntry[] {
    const builtRaw = buildSaleReturnEntriesFromGrid(nextRows, nextFooter)
    if (!noBillMode && builtRaw.length > 0) {
      const total = builtRaw.reduce((sum, row) => sum + row.amount, 0)
      if (total > balanceCap + 0.01) {
        setError(`Return cannot exceed ${formatMoney(balanceCap)}.`)
        return builtRaw
      }
    }
    const built = builtRaw.length > 0 ? stampBuiltEntries(builtRaw) : builtRaw
    setError('')
    if (noBillMode) return built
    markCommitted(built)
    onChangeReturns(built)
    return built
  }

  function toggleDiscountMode() {
    const next: SaleReturnMoneyMode = discountMode === 'percent' ? 'amount' : 'percent'
    const raw = parsePositiveInput(discountStr)
    if (raw > 0 && itemsSubtotal > 0) {
      if (next === 'amount') {
        const pct = Math.min(100, raw)
        setDiscountStr(String(Math.round(itemsSubtotal * (pct / 100) * 100) / 100))
      } else {
        const pct = Math.min(100, Math.round((raw / itemsSubtotal) * 10000) / 100)
        setDiscountStr(String(pct))
      }
    }
    setDiscountMode(next)
  }

  function updateRow(id: string, patch: Partial<SaleReturnGridRow>, commit = false) {
    setRows((prev) => {
      const next = prev.map((row) => (row.id === id ? { ...row, ...patch } : row))
      if (commit) commitReturns(next)
      return next
    })
  }

  function removeRow(id: string) {
    setRows((prev) => {
      const next = prev.filter((row) => row.id !== id)
      const ensured = next.length > 0 ? next : [emptyRow()]
      commitReturns(ensured)
      return ensured
    })
  }

  /** Drop blank trailing lines (no name + no rate), e.g. when moving to discount. */
  function pruneEmptyTrailingRows(commit = true) {
    setRows((prev) => {
      const next = stripTrailingIncompleteRows(prev)
      if (commit) commitReturns(next)
      return next
    })
  }

  function finishGridToDiscount(row: SaleReturnGridRow) {
    setError('')
    setRows((prev) => {
      const mapped = prev.map((r) => (r.id === row.id ? row : r))
      const next = stripTrailingIncompleteRows(mapped)
      commitReturns(next)
      return next
    })
    focusDiscountField()
  }

  /** Item → Rate. Empty rate skips Qty and goes to discount. Alias Enter resolves product. */
  function handleItemEnter(row: SaleReturnGridRow) {
    const query = row.itemName.trim()
    if (!query) {
      finishGridToDiscount(row)
      return
    }
    const product = resolveProductFromQuery(products, query)
    if (product) {
      const nextRate =
        row.rate > 0
          ? row.rate
          : product.defaultRate != null && product.defaultRate > 0
            ? product.defaultRate
            : 0
      updateRow(row.id, { itemName: product.name, rate: nextRate })
      focusCell(row.id, 'rate')
      setSelectedCell({ rowId: row.id, field: 'rate' })
      return
    }
    focusCell(row.id, 'rate')
    setSelectedCell({ rowId: row.id, field: 'rate' })
  }

  /** Item → Rate. Empty rate skips Qty and goes to discount. */
  function handleRateEnter(row: SaleReturnGridRow) {
    const rate = Math.max(0, row.rate)

    // Empty / zero rate → skip quantity and go to discount.
    if (!(rate > 0)) {
      finishGridToDiscount({ ...row, rate: 0 })
      return
    }

    if (!row.itemName.trim()) {
      setError('Enter item name.')
      focusCell(row.id, 'item')
      return
    }

    setError('')
    if (rate !== row.rate) updateRow(row.id, { rate })
    focusCell(row.id, 'qty')
  }

  /** Qty completes the line. Empty qty also skips to discount. */
  function handleQtyEnter(row: SaleReturnGridRow) {
    const qty = Math.max(0, row.quantity)
    const rate = Math.max(0, row.rate)

    if (!(qty > 0) || !(rate > 0)) {
      finishGridToDiscount({ ...row, quantity: qty, rate })
      return
    }

    if (!row.itemName.trim()) {
      setError('Enter item name.')
      focusCell(row.id, 'item')
      return
    }

    setError('')
    const blank = emptyRow()
    setRows((prev) => {
      const mapped = prev.map((r) =>
        r.id === row.id ? { ...row, quantity: qty, rate } : r,
      )
      const cleaned = stripTrailingEmptyRows(mapped)
      const idx = cleaned.findIndex((r) => r.id === row.id)
      const next =
        idx >= 0
          ? [...cleaned.slice(0, idx + 1), blank, ...cleaned.slice(idx + 1)]
          : [...cleaned, blank]
      commitReturns(next)
      setSelectedCell({ rowId: blank.id, field: 'item' })
      focusCell(blank.id, 'item')
      return next
    })
  }

  function handleFooterFocus() {
    pruneEmptyTrailingRows(true)
  }

  function handleFooterCommit() {
    const pruned = stripTrailingIncompleteRows(rows)
    if (pruned.length !== rows.length) setRows(pruned)
    commitReturns(pruned, footer)
  }

  /** Enter on discount commits and leaves the field — do not jump to tax. */
  function handleDiscountEnter() {
    handleFooterCommit()
    window.requestAnimationFrame(() => {
      const el = document.querySelector<HTMLInputElement>('[data-return-field="discount"]')
      el?.blur()
    })
  }

  function handleTaxEnter() {
    handleFooterCommit()
    window.requestAnimationFrame(() => {
      const el = document.querySelector<HTMLInputElement>('[data-return-field="tax"]')
      el?.blur()
    })
  }

  function ensureDraftRow() {
    setRows((prev) => (prev.length === 0 ? [emptyRow()] : prev))
  }

  function printCurrentReturnBill(builtRows: SaleReturnGridRow[] = rows) {
    const nextTotals = saleReturnGridTotals(builtRows, footer)
    const returnNumber = ensureReturnBillNumber()
    return printReturnBill({
      customerName,
      estimateName: estimateName?.trim() || customerName,
      billNumber: billNumber?.trim() || undefined,
      returnNumber,
      rows: builtRows,
      itemsSubtotal: nextTotals.itemsSubtotal,
      discountAmount: nextTotals.discountAmount,
      taxAmount: nextTotals.taxAmount,
      gstPercent: footer.gstPercent,
      cgstAmount: nextTotals.cgstAmount,
      sgstAmount: nextTotals.sgstAmount,
      grandTotal: nextTotals.grandTotal,
    })
  }

  function prepareReturnEntries(): { pruned: SaleReturnGridRow[]; built: SaleReturnEntry[] } | null {
    const pruned = stripTrailingIncompleteRows(rows)
    if (pruned.length !== rows.length) setRows(pruned)
    const builtRaw = buildSaleReturnEntriesFromGrid(pruned, footer)
    if (builtRaw.length === 0) {
      setError('Add at least one return item.')
      return null
    }
    const built = stampBuiltEntries(builtRaw)
    if (!noBillMode) {
      const total = built.reduce((sum, row) => sum + row.amount, 0)
      if (total > balanceCap + 0.01) {
        setError(`Return cannot exceed ${formatMoney(balanceCap)}.`)
        return null
      }
    }
    setError('')
    return { pruned, built }
  }

  /** Print only — stay on this screen so Continue can finish afterward. */
  async function handlePrint() {
    const prepared = prepareReturnEntries()
    if (!prepared) return
    setPrinting(true)
    setPrintStatus('Printing…')
    try {
      const result = await printCurrentReturnBill(prepared.pruned)
      if (result === 'agent') {
        setPrintStatus('Sent to default printer. Click Continue when ready.')
      } else if (result === 'pdf') {
        setPrintStatus('Opened as PDF. Click Continue when ready.')
      } else if (result === 'dialog') {
        setPrintStatus('Print / Save as PDF dialog opened. Click Continue when ready.')
      } else if (result === 'cancelled') {
        setPrintStatus('Print cancelled.')
      } else {
        setPrintStatus('Print ready. Click Continue when ready.')
      }
    } catch {
      setPrintStatus('Could not print. You can still Continue.')
    } finally {
      setPrinting(false)
    }
  }

  /** Save / proceed without requiring a print. */
  function handleContinue() {
    const prepared = prepareReturnEntries()
    if (!prepared) return
    if (!noBillMode) {
      markCommitted(prepared.built)
      onChangeReturns(prepared.built)
      onClose()
      return
    }
    setAdvanceConfirm(true)
  }

  function handleAdvanceConfirm() {
    const builtRaw = buildSaleReturnEntriesFromGrid(rows, footer)
    if (builtRaw.length === 0) {
      setError('Add at least one return item.')
      return
    }
    const built = stampBuiltEntries(builtRaw)
    // Parent credits advance and closes; do not markCommitted — that skipped
    // empty hydrate and left the previous return visible on the next open.
    onChangeReturns(built)
    setAdvanceConfirm(false)
  }

  const advanceConfirmHandlerRef = useRef(handleAdvanceConfirm)
  const continueHandlerRef = useRef(handleContinue)
  advanceConfirmHandlerRef.current = handleAdvanceConfirm
  continueHandlerRef.current = handleContinue

  useEffect(() => {
    if (!open || readOnly) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || !e.altKey || e.ctrlKey || e.metaKey) return
      if (e.code !== 'KeyS') return
      e.preventDefault()
      e.stopPropagation()
      if (noBillMode && advanceConfirm) {
        advanceConfirmHandlerRef.current()
        return
      }
      continueHandlerRef.current()
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, noBillMode, advanceConfirm, readOnly])

  useEffect(() => {
    if (!open) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      if (
        e.key !== 'ArrowDown' &&
        e.key !== 'ArrowUp' &&
        e.key !== 'ArrowRight' &&
        e.key !== 'ArrowLeft'
      ) {
        return
      }

      const target = e.target
      if (
        target instanceof HTMLElement &&
        (target.closest('.sale-return-footer-fields') ||
          target.closest('.sale-return-actions') ||
          target.tagName === 'TEXTAREA')
      ) {
        return
      }

      // Only navigate the item grid when focus/click is inside it.
      // Elsewhere (Utilities, History, Dashboard, Settings, or bill chrome),
      // let arrow keys scroll the page normally.
      if (!isTargetInReturnGrid(target)) return
      if (navigableRows.length === 0) return

      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'ArrowDown') moveSelection(1, 0)
      else if (e.key === 'ArrowUp') moveSelection(-1, 0)
      else if (e.key === 'ArrowRight') moveSelection(0, 1)
      else if (e.key === 'ArrowLeft') moveSelection(0, -1)
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, navigableRows, selectedCell, readOnly])

  if (!open) return null

  const showTaxField = !readOnly || totals.taxAmount > 0.01 || Boolean(taxStr.trim())
  const showDiscountField =
    !readOnly || totals.discountAmount > 0.01 || Boolean(discountStr.trim())
  const isFullPage = fullPage || readOnly

  function isCellSelected(rowId: string, field: NavField) {
    return selectedCell?.rowId === rowId && selectedCell.field === field
  }
  return (
    <div
      className={`sale-return-overlay${isFullPage ? ' sale-return-overlay--fullpage' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Sale return"
    >
      <button type="button" className="sale-return-backdrop" aria-label="Close" onClick={onClose} />
      <div
        className={`sale-return-panel sale-return-panel--grid${readOnly ? ' sale-return-panel--readonly' : ''}${isFullPage ? ' sale-return-panel--fullpage' : ''}`}
        onMouseDown={(e) => {
          const target = e.target
          if (!(target instanceof Node)) return
          if (gridWrapRef.current?.contains(target)) return
          // Click outside the item grid clears selection and avoids a stuck border.
          setSelectedCell(null)
          if (
            document.activeElement instanceof HTMLElement &&
            gridWrapRef.current?.contains(document.activeElement)
          ) {
            document.activeElement.blur()
          }
        }}
      >
        <div className="sale-return-head">
          <div>
            <h3>
              {readOnly
                ? 'Return bill'
                : noBillMode
                  ? 'Return → advance'
                  : 'Sale return'}
            </h3>
            <p>
              {readOnly
                ? `${customerName?.trim() || 'Customer'} · View only — click a cell, then ←→↑↓ · Edit to change`
                : noBillMode
                  ? `${customerName?.trim() || 'Customer'} · Enter: name → rate → qty · ←→↑↓ to check · Print or Continue (Alt+S)`
                  : `${customerName?.trim() || 'Customer'} · Enter: name → rate → qty · ←→↑↓ to check · Print or Continue (Alt+S)`}
            </p>
          </div>
          <div className="sale-return-head-actions">
            {readOnly && onRequestEdit ? (
              <button
                type="button"
                className="sale-return-edit-btn"
                onClick={onRequestEdit}
              >
                Edit
              </button>
            ) : null}
            <button type="button" className="sale-return-close" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
        </div>

        {!readOnly && salesStaff.length > 0 && onStaffIdChange ? (
          <div className="sale-return-salesman">
            <span>Salesman</span>
            <SalesmanPicker
              staff={salesStaff}
              value={staffId}
              onChange={onStaffIdChange}
            />
          </div>
        ) : null}

        {!noBillMode && originalBill > 0 ? (
          <div className="sale-return-summary sale-return-summary--four">
            <div>
              <span>Original bill</span>
              <strong>{formatMoney(originalBill)}</strong>
            </div>
            <div>
              <span>Paid total</span>
              <strong>{formatMoney(paidSoFar)}</strong>
            </div>
            <div>
              <span>Returns</span>
              <strong>{formatMoney(totals.grandTotal)}</strong>
            </div>
            <div className="sale-return-summary-credit">
              <span>Balance after</span>
              <strong>{formatMoney(creditAfterReturn)}</strong>
            </div>
          </div>
        ) : null}

        {paymentLines.length > 0 ? (
          <ul className="sale-return-payments">
            {paymentLines.map((line) => (
              <li key={line.key}>
                <span>{line.label}</span>
                <strong>{formatMoney(line.amount)}</strong>
              </li>
            ))}
          </ul>
        ) : null}

        <div
          ref={gridWrapRef}
          className="sale-return-grid-wrap"
          data-arrow-nav="true"
          tabIndex={readOnly ? 0 : undefined}
          role={readOnly ? 'listbox' : undefined}
          aria-label={readOnly ? 'Return items' : undefined}
          onFocusCapture={readOnly ? undefined : ensureDraftRow}
        >
          <table className="sale-return-grid">
            <thead>
              <tr>
                <th className="sale-return-grid__num">#</th>
                <th className="sale-return-grid__item">Item</th>
                <th className="sale-return-grid__rate">Rate</th>
                <th className="sale-return-grid__qty">Qty</th>
                <th className="sale-return-grid__amt">Amount</th>
                {!readOnly ? <th className="sale-return-grid__del" aria-label="Remove" /> : null}
              </tr>
            </thead>
            <tbody>
              {!readOnly && rows.length === 0 ? (
                <tr className="sale-return-grid__row--draft">
                  <td colSpan={6}>
                    <button
                      type="button"
                      className="sale-return-grid-add"
                      onClick={() => {
                        const blank = emptyRow()
                        setRows([blank])
                        selectCell(blank.id, 'item')
                      }}
                    >
                      + Add item
                    </button>
                  </td>
                </tr>
              ) : null}
              {(readOnly ? navigableRows : rows).map((row, index) => {
                const lineAmt = saleReturnLineSubtotal(row.quantity, row.rate)
                const isBlank = isEmptyGridRow(row)
                const rowNumber = index + 1
                return (
                  <tr
                    key={row.id}
                    data-return-row-id={row.id}
                    className={isBlank ? 'sale-return-grid__row--draft' : ''}
                  >
                    <td className="sale-return-grid__num-cell">{rowNumber}</td>
                    <td
                      data-nav-field="item"
                      className={
                        isCellSelected(row.id, 'item')
                          ? 'sale-return-grid__cell--selected'
                          : undefined
                      }
                      onMouseDown={(e) => {
                        if (readOnly) e.preventDefault()
                        selectCell(row.id, 'item', !readOnly)
                      }}
                    >
                      <input
                        ref={(el) => {
                          itemInputRefs.current[row.id] = el
                        }}
                        data-return-row={row.id}
                        data-return-field="item"
                        type="text"
                        value={row.itemName}
                        placeholder="FR / FRO / frock…"
                        readOnly={readOnly}
                        tabIndex={readOnly ? -1 : undefined}
                        autoFocus={!readOnly && index === 0 && !row.itemName}
                        autoComplete="off"
                        onFocus={() => {
                          if (!readOnly) setSelectedCell({ rowId: row.id, field: 'item' })
                        }}
                        onChange={(e) => {
                          updateRow(row.id, { itemName: e.target.value })
                          if (!readOnly) setSelectedCell({ rowId: row.id, field: 'item' })
                        }}
                        onBlur={() => updateRow(row.id, {}, true)}
                        onKeyDown={(e) => {
                          if (readOnly) return
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            handleItemEnter({
                              ...row,
                              itemName: (e.target as HTMLInputElement).value,
                            })
                          }
                        }}
                      />
                    </td>
                    <td
                      data-nav-field="rate"
                      className={
                        isCellSelected(row.id, 'rate')
                          ? 'sale-return-grid__cell--selected'
                          : undefined
                      }
                      onMouseDown={(e) => {
                        if (readOnly) e.preventDefault()
                        selectCell(row.id, 'rate', !readOnly)
                      }}
                    >
                      <input
                        data-return-row={row.id}
                        data-return-field="rate"
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="any"
                        value={row.rate || ''}
                        placeholder="Rate"
                        readOnly={readOnly}
                        tabIndex={readOnly ? -1 : undefined}
                        onFocus={(e) => {
                          if (!readOnly) {
                            setSelectedCell({ rowId: row.id, field: 'rate' })
                            e.currentTarget.select()
                          }
                        }}
                        onChange={(e) =>
                          updateRow(row.id, {
                            rate: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        onBlur={() => updateRow(row.id, {}, true)}
                        onKeyDown={(e) => {
                          if (readOnly) return
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            handleRateEnter({
                              ...row,
                              rate: Math.max(
                                0,
                                Number((e.target as HTMLInputElement).value) || 0,
                              ),
                            })
                          }
                        }}
                      />
                    </td>
                    <td
                      data-nav-field="qty"
                      className={
                        isCellSelected(row.id, 'qty')
                          ? 'sale-return-grid__cell--selected'
                          : undefined
                      }
                      onMouseDown={(e) => {
                        if (readOnly) e.preventDefault()
                        selectCell(row.id, 'qty', !readOnly)
                      }}
                    >
                      <input
                        data-return-row={row.id}
                        data-return-field="qty"
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="any"
                        value={row.quantity || ''}
                        placeholder="Qty"
                        readOnly={readOnly}
                        tabIndex={readOnly ? -1 : undefined}
                        onFocus={(e) => {
                          if (!readOnly) {
                            setSelectedCell({ rowId: row.id, field: 'qty' })
                            e.currentTarget.select()
                          }
                        }}
                        onChange={(e) =>
                          updateRow(row.id, {
                            quantity: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        onBlur={() => {
                          updateRow(row.id, {}, true)
                        }}
                        onKeyDown={(e) => {
                          if (readOnly) return
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            handleQtyEnter({
                              ...row,
                              quantity: Math.max(
                                0,
                                Number((e.target as HTMLInputElement).value) || row.quantity || 0,
                              ),
                            })
                          }
                        }}
                      />
                    </td>
                    <td
                      data-nav-field="amount"
                      className={`sale-return-grid__amt-cell${
                        isCellSelected(row.id, 'amount')
                          ? ' sale-return-grid__cell--selected'
                          : ''
                      }`}
                      onMouseDown={(e) => {
                        if (readOnly) e.preventDefault()
                        selectCell(row.id, 'amount', false)
                      }}
                    >
                      {lineAmt > 0 ? formatMoney(lineAmt) : '—'}
                    </td>
                    {!readOnly ? (
                      <td>
                        {!isBlank ? (
                          <button
                            type="button"
                            className="sale-return-grid-del"
                            aria-label={`Remove ${row.itemName || 'item'}`}
                            onClick={() => removeRow(row.id)}
                          >
                            ✕
                          </button>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {itemSuggestions.length > 0 && suggestPos && selectedCell
          ? createPortal(
              <ul
                className="sale-return-alias-suggest"
                role="listbox"
                style={{
                  top: suggestPos.top,
                  left: suggestPos.left,
                  width: suggestPos.width,
                }}
              >
                {itemSuggestions.map((product) => (
                  <li key={product.id}>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault()
                        const rowId = selectedCell.rowId
                        updateRow(rowId, {
                          itemName: product.alias || product.name,
                          rate: 0,
                          quantity: 0,
                        })
                        setSelectedCell({ rowId, field: 'item' })
                        window.setTimeout(() => itemInputRefs.current[rowId]?.focus(), 0)
                      }}
                    >
                      <strong>{product.alias}</strong>
                      <span>{product.name}</span>
                      <small>{formatProductUnit(product.unit)}</small>
                    </button>
                  </li>
                ))}
              </ul>,
              document.body,
            )
          : null}

        {showTaxField || showDiscountField ? (
        <div className="sale-return-footer-fields">
          {showTaxField ? (
          <label className="sale-return-field">
            <span className="sale-return-field-label">Tax %</span>
            <div className="sale-return-field-compact">
              <input
                data-return-field="tax"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={taxStr}
                placeholder="0"
                readOnly={readOnly}
                tabIndex={readOnly ? -1 : undefined}
                onFocus={readOnly ? undefined : handleFooterFocus}
                onChange={(e) => setTaxStr(e.target.value)}
                onBlur={readOnly ? undefined : handleFooterCommit}
                onKeyDown={(e) => {
                  if (readOnly) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleTaxEnter()
                  }
                }}
              />
              <span className="sale-return-field-unit" aria-hidden="true">
                %
              </span>
              <span className="sale-return-field-rupee" aria-label="Tax in rupees">
                ₹{formatMoney(totals.taxAmount)}
              </span>
            </div>
          </label>
          ) : null}
          {showDiscountField ? (
          <label className="sale-return-field">
            <span className="sale-return-field-label">
              Discount
              {!readOnly ? (
                <button
                  type="button"
                  className="sale-return-mode-toggle"
                  onClick={(e) => {
                    e.preventDefault()
                    toggleDiscountMode()
                  }}
                  aria-label={
                    discountMode === 'percent'
                      ? 'Discount as percentage. Click for amount.'
                      : 'Discount as amount. Click for percentage.'
                  }
                  title={discountMode === 'percent' ? 'Percentage — click for ₹' : 'Amount — click for %'}
                >
                  {discountMode === 'percent' ? '%' : '₹'}
                </button>
              ) : (
                <span className="sale-return-mode-static">
                  {discountMode === 'percent' ? '%' : '₹'}
                </span>
              )}
            </span>
            <div className="sale-return-field-compact">
              <input
                data-return-field="discount"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={discountStr}
                placeholder={discountMode === 'percent' ? '0' : '0'}
                readOnly={readOnly}
                tabIndex={readOnly ? -1 : undefined}
                onFocus={readOnly ? undefined : handleFooterFocus}
                onChange={(e) => setDiscountStr(e.target.value)}
                onBlur={readOnly ? undefined : handleFooterCommit}
                onKeyDown={(e) => {
                  if (readOnly) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleDiscountEnter()
                  }
                }}
              />
              <span className="sale-return-field-unit" aria-hidden="true">
                {discountMode === 'percent' ? '%' : '₹'}
              </span>
              <span className="sale-return-field-rupee" aria-label="Discount in rupees">
                ₹{formatMoney(totals.discountAmount)}
              </span>
            </div>
          </label>
          ) : null}
        </div>
        ) : null}

        {!advanceConfirm ? (
          <div className="sale-return-preview">
            <div>
              <span>Items</span>
              <strong>{formatMoney(totals.itemsSubtotal)}</strong>
            </div>
            {totals.taxAmount > 0.01 ? (
              <>
                <div>
                  <span>CGST ({((resolvedFooter.gstPercent ?? 0) / 2).toFixed(2).replace(/\.00$/, '')}%)</span>
                  <strong>{formatMoney(totals.cgstAmount)}</strong>
                </div>
                <div>
                  <span>SGST ({((resolvedFooter.gstPercent ?? 0) / 2).toFixed(2).replace(/\.00$/, '')}%)</span>
                  <strong>{formatMoney(totals.sgstAmount)}</strong>
                </div>
              </>
            ) : null}
            {totals.discountAmount > 0.01 ? (
              <div>
                <span>Discount</span>
                <strong>{formatMoney(totals.discountAmount)}</strong>
              </div>
            ) : null}
            <div className="sale-return-preview-credit">
              <span>Grand Total</span>
              <strong>{formatMoney(totals.grandTotal)}</strong>
            </div>
          </div>
        ) : (
          <div className="sale-return-advance-confirm">
            <p>
              Add <strong>{formatMoney(totals.grandTotal)}</strong> to advance for{' '}
              <strong>{customerName?.trim() || 'this customer'}</strong>?
            </p>
          </div>
        )}

        {error ? <p className="sale-return-error">{error}</p> : null}
        {printStatus ? <p className="sale-return-print-status">{printStatus}</p> : null}

        <div className="sale-return-actions">
          {readOnly ? (
            <>
              <button
                type="button"
                className="sale-return-btn sale-return-btn--ghost"
                onClick={() => void handlePrint()}
                disabled={printing}
              >
                {printing ? 'Printing…' : 'Print'}
              </button>
              {onRequestEdit ? (
                <button
                  type="button"
                  className="sale-return-btn sale-return-btn--add"
                  onClick={onRequestEdit}
                >
                  Edit
                </button>
              ) : (
                <button
                  type="button"
                  className="sale-return-btn sale-return-btn--add"
                  onClick={onClose}
                >
                  Close
                </button>
              )}
            </>
          ) : advanceConfirm ? (
            <>
              <button
                type="button"
                className="sale-return-btn sale-return-btn--ghost"
                onClick={() => setAdvanceConfirm(false)}
              >
                Back
              </button>
              <button
                type="button"
                className="sale-return-btn sale-return-btn--add sale-return-btn--with-shortcut"
                onClick={handleAdvanceConfirm}
              >
                <span>Yes, add to advance</span>
                <span className="sale-return-btn-shortcut">Alt+S</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="sale-return-btn sale-return-btn--ghost"
                onClick={() => void handlePrint()}
                disabled={printing}
              >
                {printing ? 'Printing…' : 'Print'}
              </button>
              <button
                type="button"
                className="sale-return-btn sale-return-btn--add sale-return-btn--with-shortcut"
                onClick={handleContinue}
              >
                <span>Continue</span>
                <span className="sale-return-btn-shortcut">Alt+S</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
