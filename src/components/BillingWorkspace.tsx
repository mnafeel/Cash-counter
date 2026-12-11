import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useCash, useCashActions } from '../context/CashContext'
import type { BillingProductUnit, Sale } from '../types'
import CustomerNameAutocomplete from './CustomerNameAutocomplete'
import { formatDate, formatMoney } from '../utils/format'
import { saleBillGroupPaidTotal, saleGrossBillAmount } from '../utils/saleReturns'
import {
  computeUtilityBillTotals,
  draftLinesToSaleBillLines,
  findUtilityPendingChild,
  formatProductUnit,
  isUtilityCreatedBill,
  matchProductsByAliasPrefix,
  normalizeAlias,
  peekUtilityBillNumber,
  resolveProductFromQuery,
  resolveUtilityCreatedBill,
  syncUtilityBillSequenceFromSales,
  type UtilityBillLineDraft,
} from '../utils/utilityBilling'
import { printUtilityBill } from '../utils/utilityBillPrint'
import './BillingWorkspace.css'

function emptyLine(): UtilityBillLineDraft {
  return {
    id: crypto.randomUUID(),
    alias: '',
    itemName: '',
    unit: 'pieces',
    quantity: 0,
    rate: 0,
  }
}

type Screen = 'list' | 'editor' | 'products'

export default function BillingWorkspace() {
  const { data } = useCash()
  const {
    upsertBillingProduct,
    removeBillingProduct,
    upsertCustomerProfile,
    saveUtilityPendingBill,
  } = useCashActions()

  const products = data.billingProducts ?? []
  const profiles = data.customerProfiles ?? []

  useEffect(() => {
    syncUtilityBillSequenceFromSales(data.sales)
  }, [data.sales])

  /** Permanent created bills (plus legacy single-row utilities bills). */
  const createdBills = useMemo(
    () =>
      data.sales
        .filter((row) => isUtilityCreatedBill(row))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [data.sales],
  )

  const customerNames = useMemo(() => {
    const names = new Set<string>()
    for (const row of profiles) names.add(row.name)
    for (const sale of data.sales) {
      const name = sale.customerName?.trim()
      if (name) names.add(name)
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b))
  }, [profiles, data.sales])

  const [screen, setScreen] = useState<Screen>('list')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerAddress, setCustomerAddress] = useState('')
  const [lines, setLines] = useState<UtilityBillLineDraft[]>([emptyLine()])
  const [activeLineId, setActiveLineId] = useState<string | null>(null)
  const [activeField, setActiveField] = useState<'item' | 'rate' | 'qty'>('item')
  const [discountStr, setDiscountStr] = useState('')
  const [discountMode, setDiscountMode] = useState<'percent' | 'amount'>('percent')
  const [gstStr, setGstStr] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  /** Fully paid bills open read-only; partial/unpaid stay editable. */
  const [editorLocked, setEditorLocked] = useState(false)
  const [paidReceivedPreview, setPaidReceivedPreview] = useState(0)

  const [productAlias, setProductAlias] = useState('')
  const [productName, setProductName] = useState('')
  const [productUnit, setProductUnit] = useState<BillingProductUnit>('pieces')
  const [productRate, setProductRate] = useState('')
  const [editingProductId, setEditingProductId] = useState<string | null>(null)

  const itemInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const rateInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const qtyInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const discountInputRef = useRef<HTMLInputElement | null>(null)
  const gstInputRef = useRef<HTMLInputElement | null>(null)
  /** Focus the next item row after React mounts a newly added blank line. */
  const pendingItemFocusRef = useRef<string | null>(null)

  useEffect(() => {
    const id = pendingItemFocusRef.current
    if (!id) return
    const el = itemInputRefs.current[id]
    if (!el) return
    pendingItemFocusRef.current = null
    setActiveLineId(id)
    setActiveField('item')
    el.focus()
  }, [lines])

  const itemsSubtotalPreview = useMemo(
    () =>
      lines.reduce((sum, row) => {
        if (!row.itemName.trim() || !(row.quantity > 0)) return sum
        return sum + Math.max(0, row.quantity) * Math.max(0, row.rate)
      }, 0),
    [lines],
  )

  const resolvedDiscountAmount = useMemo(() => {
    const input = Math.max(0, Number(discountStr) || 0)
    if (discountMode === 'percent') {
      return Math.round(itemsSubtotalPreview * (Math.min(100, input) / 100) * 100) / 100
    }
    return Math.min(itemsSubtotalPreview, input)
  }, [discountStr, discountMode, itemsSubtotalPreview])

  const totals = useMemo(
    () =>
      computeUtilityBillTotals(
        lines,
        resolvedDiscountAmount,
        Math.max(0, Number(gstStr) || 0),
      ),
    [lines, resolvedDiscountAmount, gstStr],
  )

  const itemSuggestions = useMemo(() => {
    if (!activeLineId || activeField !== 'item') return []
    const line = lines.find((row) => row.id === activeLineId)
    if (!line) return []
    const query = line.itemName.trim() || line.alias.trim()
    if (!query) return []
    return matchProductsByAliasPrefix(products, query, 8)
  }, [activeLineId, activeField, lines, products])

  const [suggestPos, setSuggestPos] = useState<{
    top: number
    left: number
    width: number
  } | null>(null)

  useLayoutEffect(() => {
    if (!activeLineId || activeField !== 'item' || itemSuggestions.length === 0) {
      setSuggestPos(null)
      return
    }
    const place = () => {
      const el = itemInputRefs.current[activeLineId]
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
  }, [activeLineId, activeField, itemSuggestions.length, lines])

  function resetEditor() {
    setEditingId(null)
    setCustomerName('')
    setCustomerPhone('')
    setCustomerAddress('')
    setLines([emptyLine()])
    setDiscountStr('')
    setDiscountMode('percent')
    setGstStr('')
    setStatus('')
    setActiveLineId(null)
    setActiveField('item')
    setEditorLocked(false)
    setPaidReceivedPreview(0)
  }

  function openNewBill() {
    const first = emptyLine()
    setEditingId(null)
    setCustomerName('')
    setCustomerPhone('')
    setCustomerAddress('')
    setLines([first])
    setDiscountStr('')
    setDiscountMode('percent')
    setGstStr('')
    setStatus('')
    setEditorLocked(false)
    setPaidReceivedPreview(0)
    setActiveLineId(first.id)
    setActiveField('item')
    setScreen('editor')
    window.setTimeout(() => itemInputRefs.current[first.id]?.focus(), 40)
  }

  function billEditState(sale: Sale): {
    created: Sale
    pending: Sale | undefined
    paid: number
    gross: number
    remaining: number
    fullyPaid: boolean
    canEdit: boolean
  } {
    const created = resolveUtilityCreatedBill(sale, data.sales)
    const legacyChild = findUtilityPendingChild(created, data.sales)
    // Single-row pending (status pending on the created doc) or legacy pending_balance child.
    const pending =
      legacyChild ??
      (created.status === 'pending' ? created : undefined)
    const paid = saleBillGroupPaidTotal(created, data.sales)
    const gross = saleGrossBillAmount(created)
    const remaining = Math.max(
      0,
      Math.round((gross - paid) * 100) / 100,
    )
    const fullyPaid =
      created.status === 'paid' &&
      !legacyChild &&
      (paid > 0.01 ? remaining <= 0.01 : true)
    const canEdit = created.status === 'pending' || Boolean(legacyChild) || !fullyPaid
    return { created, pending, paid, gross, remaining, fullyPaid, canEdit }
  }

  function openEditBill(sale: Sale, opts?: { forceEdit?: boolean }) {
    const state = billEditState(sale)
    const locked = state.fullyPaid && state.created.status === 'paid' && !opts?.forceEdit
    if (locked) {
      setStatus('This bill is settled and cannot be edited.')
    }
    setEditingId(state.created.id)
    setCustomerName(state.created.customerName ?? '')
    setCustomerPhone(state.created.customerPhone ?? '')
    setCustomerAddress(state.created.customerAddress ?? '')
    setDiscountMode('amount')
    setDiscountStr(state.created.discountAmount ? String(state.created.discountAmount) : '')
    setGstStr(state.created.gstPercent ? String(state.created.gstPercent) : '')
    const mapped =
      (state.created.billLines ?? []).map((row) => ({
        id: row.id,
        productId: row.productId,
        alias: row.alias ?? '',
        itemName: row.itemName,
        unit: row.unit,
        quantity: row.quantity,
        rate: row.rate,
      })) ?? []
    setLines(mapped.length > 0 ? withTrailingBlank(mapped) : [emptyLine()])
    setEditorLocked(locked)
    setPaidReceivedPreview(state.paid)
    setStatus(
      locked
        ? 'Settled bill — view / print only.'
        : state.paid > 0.01
          ? `Received ${formatMoney(state.paid)} kept. Only the remaining balance updates on save.`
          : '',
    )
    setScreen('editor')
  }

  function updateLine(id: string, patch: Partial<UtilityBillLineDraft>) {
    setLines((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  function isBlankLine(row: UtilityBillLineDraft) {
    return (
      !row.itemName.trim() &&
      !row.alias.trim() &&
      !row.productId &&
      !(row.quantity > 0) &&
      !(row.rate > 0)
    )
  }

  /** Drop empty rows so the grid only shows lines with data (keep one blank if nothing filled). */
  function pruneEmptyLines(prev: UtilityBillLineDraft[]): UtilityBillLineDraft[] {
    const filled = prev.filter((row) => !isBlankLine(row))
    return filled.length > 0 ? filled : [emptyLine()]
  }

  /** Keep filled rows plus one empty row at the bottom for the next item. */
  function withTrailingBlank(rows: UtilityBillLineDraft[]): UtilityBillLineDraft[] {
    const filled = rows.filter((row) => !isBlankLine(row))
    if (filled.length === 0) return [emptyLine()]
    const trailing = rows.find((row) => isBlankLine(row) && !filled.some((f) => f.id === row.id))
    return trailing ? [...filled, trailing] : [...filled, emptyLine()]
  }

  function focusRate(lineId: string) {
    setActiveLineId(lineId)
    setActiveField('rate')
    window.setTimeout(() => {
      const el = rateInputRefs.current[lineId]
      el?.focus()
      el?.select()
    }, 0)
  }

  function focusQty(lineId: string) {
    setActiveLineId(lineId)
    setActiveField('qty')
    window.setTimeout(() => {
      const el = qtyInputRefs.current[lineId]
      el?.focus()
      el?.select()
    }, 0)
  }

  function focusItem(lineId: string) {
    pendingItemFocusRef.current = lineId
    setActiveLineId(lineId)
    setActiveField('item')
    window.requestAnimationFrame(() => {
      const el = itemInputRefs.current[lineId]
      if (!el) return
      pendingItemFocusRef.current = null
      el.focus()
    })
  }

  function focusDiscount() {
    pendingItemFocusRef.current = null
    // Empty-item Enter: show only rows with data (no blank entry row).
    setLines((prev) => pruneEmptyLines(prev))
    setActiveLineId(null)
    setActiveField('item')
    window.setTimeout(() => discountInputRef.current?.focus(), 0)
  }

  function lineMatchesProduct(line: UtilityBillLineDraft, productId: string, alias: string, name: string) {
    if (line.productId && line.productId === productId) return true
    if (normalizeAlias(line.alias) && normalizeAlias(line.alias) === normalizeAlias(alias)) return true
    return line.itemName.trim().toLowerCase() === name.trim().toLowerCase()
  }

  function applyProductToLine(lineId: string, query: string): boolean {
    const product = resolveProductFromQuery(products, query)
    if (!product) return false
    const line = lines.find((row) => row.id === lineId)
    const sameProduct = line
      ? lineMatchesProduct(line, product.id, product.alias, product.name)
      : false

    if (sameProduct && line) {
      updateLine(lineId, {
        productId: product.id,
        alias: product.alias,
        itemName: product.name,
        unit: product.unit,
      })
    } else {
      updateLine(lineId, {
        productId: product.id,
        alias: product.alias,
        itemName: product.name,
        unit: product.unit,
        rate: product.defaultRate && product.defaultRate > 0 ? product.defaultRate : 0,
        quantity: 0,
      })
    }
    focusRate(lineId)
    return true
  }

  function handleItemEnter(lineId: string) {
    const line = lines.find((row) => row.id === lineId)
    if (!line) return
    const query = line.itemName.trim()
    if (!query) {
      focusDiscount()
      return
    }
    if (applyProductToLine(lineId, query)) return

    setStatus(`No product for “${query}”. Add it under Products, or pick a suggestion.`)
  }

  function handleRateEnter(lineId: string) {
    focusQty(lineId)
  }

  function handleQtyEnter(lineId: string) {
    const line = lines.find((row) => row.id === lineId)
    if (!line || !line.itemName.trim()) {
      focusDiscount()
      return
    }
    if (!(line.quantity > 0)) {
      setStatus('Enter quantity, then press Enter for the next line.')
      return
    }

    // Id created outside setState so Strict Mode double-invoke stays stable.
    const blankCandidate = emptyLine()
    let nextFocusId = blankCandidate.id

    setLines((prev) => {
      const idx = prev.findIndex((row) => row.id === lineId)
      if (idx < 0) return prev
      const filled = prev.filter((row) => !isBlankLine(row) || row.id === lineId)

      for (let i = idx + 1; i < prev.length; i += 1) {
        const row = prev[i]
        if (!row) continue
        if (isBlankLine(row)) {
          nextFocusId = row.id
          return withTrailingBlank(filled)
        }
        if (!isBlankLine(row)) {
          nextFocusId = row.id
          return withTrailingBlank(prev)
        }
      }

      nextFocusId = blankCandidate.id
      return [...filled.filter((row) => !isBlankLine(row) || row.id === lineId), blankCandidate]
    })

    focusItem(nextFocusId)
  }

  function toggleDiscountMode() {
    const input = Math.max(0, Number(discountStr) || 0)
    if (discountMode === 'percent') {
      const amount =
        Math.round(itemsSubtotalPreview * (Math.min(100, input) / 100) * 100) / 100
      setDiscountStr(amount > 0 ? String(amount) : '')
      setDiscountMode('amount')
    } else {
      const pct =
        itemsSubtotalPreview > 0
          ? Math.round((input / itemsSubtotalPreview) * 10000) / 100
          : 0
      setDiscountStr(pct > 0 ? String(pct) : '')
      setDiscountMode('percent')
    }
  }

  function saveProductForm() {
    const alias = normalizeAlias(productAlias)
    const name = productName.trim()
    if (!alias || !name) {
      setStatus('Product alias and name are required.')
      return
    }
    upsertBillingProduct({
      id: editingProductId ?? undefined,
      alias,
      name,
      unit: productUnit,
      defaultRate: productRate.trim() ? Number(productRate) : undefined,
    })
    setProductAlias('')
    setProductName('')
    setProductUnit('pieces')
    setProductRate('')
    setEditingProductId(null)
    setStatus(`Saved product ${alias} → ${name}`)
  }

  async function handleSave(opts: { asPending: boolean; andPrint: boolean }) {
    if (editorLocked) {
      setStatus('Settled bill cannot be edited.')
      return
    }
    const name = customerName.trim()
    if (!name) {
      setStatus('Customer name is required.')
      return
    }
    const billLines = draftLinesToSaleBillLines(lines)
    if (billLines.length === 0) {
      setStatus('Add at least one item.')
      return
    }
    if (!(totals.grandTotal > 0)) {
      setStatus('Grand total must be greater than zero.')
      return
    }
    if (paidReceivedPreview > 0.01 && totals.grandTotal + 0.01 < paidReceivedPreview) {
      setStatus(
        `Grand total cannot be below received payment (${formatMoney(paidReceivedPreview)}).`,
      )
      return
    }

    setBusy(true)
    setStatus('')
    try {
      upsertCustomerProfile({
        name,
        phone: customerPhone,
        address: customerAddress,
      })
      const editing = editingId
        ? data.sales.find((row) => row.id === editingId)
        : undefined
      const saved = saveUtilityPendingBill({
        id: editingId ?? undefined,
        customerName: name,
        customerPhone,
        customerAddress,
        billLines,
        discountAmount: totals.discountAmount,
        gstPercent: totals.gstPercent,
        cgstAmount: totals.cgstAmount,
        sgstAmount: totals.sgstAmount,
        grandTotal: totals.grandTotal,
        utilityBillNo: editing?.utilityBillNo,
        asPending: opts.asPending,
      })

      if (opts.andPrint && saved) {
        const snapshot: Sale = {
          id: saved.id,
          billAmount: totals.grandTotal,
          originalBillAmount: totals.grandTotal,
          paidAmount: 0,
          changeAmount: 0,
          payType: 'cash',
          status: 'pending',
          customerName: name,
          customerPhone: customerPhone.trim() || undefined,
          customerAddress: customerAddress.trim() || undefined,
          billLines,
          discountAmount: totals.discountAmount || undefined,
          gstPercent: totals.gstPercent || undefined,
          cgstAmount: totals.cgstAmount || undefined,
          sgstAmount: totals.sgstAmount || undefined,
          utilityBillNo: saved.utilityBillNo ?? editing?.utilityBillNo,
          source: 'utilities',
          utilityDocKind: 'created',
          createdAt: editing?.createdAt ?? new Date().toISOString(),
        }
        await printUtilityBill(snapshot)
      }

      setStatus(
        opts.andPrint
          ? 'Saved to pending and sent to print/PDF.'
          : opts.asPending
            ? 'Saved to pending.'
            : 'Bill settled (not sent to pending).',
      )
      setScreen('list')
      resetEditor()
    } catch {
      setStatus('Could not save bill.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (screen !== 'editor' || editorLocked || busy) return
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.altKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      if (key === 'b') {
        e.preventDefault()
        void handleSave({ asPending: true, andPrint: false })
        return
      }
      if (key === 's') {
        e.preventDefault()
        void handleSave({ asPending: false, andPrint: false })
        return
      }
      if (key === 'p') {
        e.preventDefault()
        void handleSave({ asPending: true, andPrint: true })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // handleSave closes over latest form state each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    screen,
    editorLocked,
    busy,
    customerName,
    customerPhone,
    customerAddress,
    lines,
    totals,
    editingId,
    paidReceivedPreview,
  ])

  const filteredBills = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return createdBills
    return createdBills.filter((row) => {
      const hay = [
        row.customerName,
        row.customerPhone,
        row.utilityBillNo,
        ...(row.billLines ?? []).map((line) => line.itemName),
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [createdBills, search])

  if (screen === 'products') {
    return (
      <div className="billing-workspace billing-product-panel">
        <header className="billing-workspace__bar">
          <button type="button" className="billing-workspace__back" onClick={() => setScreen('list')}>
            ← Billing
          </button>
          <h2>Products & aliases</h2>
          <span className="billing-workspace__hint">Type FR / FRO / frock in Item → Enter</span>
        </header>

        <form
          className="billing-product-form"
          onSubmit={(e) => {
            e.preventDefault()
            saveProductForm()
          }}
        >
          <p className="billing-product-form__title">
            {editingProductId ? 'Edit product' : 'Add product'}
          </p>
          <label className="billing-product-form__alias">
            Alias
            <input
              value={productAlias}
              onChange={(e) => setProductAlias(e.target.value.toUpperCase())}
              placeholder="FR"
              autoComplete="off"
            />
          </label>
          <label className="billing-product-form__name">
            Full name
            <input
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              placeholder="Frock"
              autoComplete="off"
            />
          </label>
          <label className="billing-product-form__unit">
            Unit
            <div className="billing-unit-toggle" role="group" aria-label="Product unit">
              <button
                type="button"
                className={productUnit === 'pieces' ? 'is-active' : undefined}
                onClick={() => setProductUnit('pieces')}
              >
                Pieces
              </button>
              <button
                type="button"
                className={productUnit === 'boxes' ? 'is-active' : undefined}
                onClick={() => setProductUnit('boxes')}
              >
                Boxes
              </button>
            </div>
          </label>
          <label className="billing-product-form__rate">
            Default rate
            <input
              value={productRate}
              onChange={(e) => setProductRate(e.target.value)}
              placeholder="Optional"
              inputMode="decimal"
            />
          </label>
          <div className="billing-product-form__actions">
            {editingProductId ? (
              <button
                type="button"
                className="billing-workspace__ghost"
                onClick={() => {
                  setEditingProductId(null)
                  setProductAlias('')
                  setProductName('')
                  setProductUnit('pieces')
                  setProductRate('')
                  setStatus('')
                }}
              >
                Cancel
              </button>
            ) : null}
            <button type="submit" className="billing-workspace__primary">
              {editingProductId ? 'Save changes' : 'Add product'}
            </button>
          </div>
        </form>

        {status ? <p className="billing-workspace__status">{status}</p> : null}

        {products.length === 0 ? (
          <p className="billing-workspace__empty">
            No products yet. Add an alias like <strong>FR</strong> for <strong>Frock</strong>.
          </p>
        ) : (
          <ul className="billing-product-list">
            {products.map((row) => (
              <li
                key={row.id}
                className={`billing-product-card${editingProductId === row.id ? ' is-editing' : ''}`}
              >
                <div>
                  <span className="billing-product-card__alias">{row.alias}</span>
                  <p className="billing-product-card__name">{row.name}</p>
                  <p className="billing-product-card__meta">
                    {formatProductUnit(row.unit)}
                    {row.defaultRate != null ? ` · ₹${formatMoney(row.defaultRate)}` : ''}
                  </p>
                </div>
                <div className="billing-product-card__actions">
                  <button
                    type="button"
                    className="billing-workspace__ghost"
                    onClick={() => {
                      setEditingProductId(row.id)
                      setProductAlias(row.alias)
                      setProductName(row.name)
                      setProductUnit(row.unit)
                      setProductRate(row.defaultRate != null ? String(row.defaultRate) : '')
                      setStatus(`Editing ${row.alias}`)
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="billing-workspace__danger"
                    onClick={() => {
                      if (window.confirm(`Delete product “${row.alias} — ${row.name}”?`)) {
                        removeBillingProduct(row.id)
                        if (editingProductId === row.id) {
                          setEditingProductId(null)
                          setProductAlias('')
                          setProductName('')
                          setProductUnit('pieces')
                          setProductRate('')
                        }
                      }
                    }}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  if (screen === 'editor') {
    const editingSale = editingId
      ? data.sales.find((row) => row.id === editingId)
      : undefined
    const displayBillNo = editingSale?.utilityBillNo ?? peekUtilityBillNumber()

    return (
      <div className="billing-workspace billing-workspace--editor">
        <header className="billing-workspace__bar billing-workspace__bar--compact">
          <button
            type="button"
            className="billing-workspace__back"
            onClick={() => {
              setScreen('list')
              resetEditor()
            }}
          >
            ← Bills
          </button>
          <div className="billing-workspace__bar-actions">
            <button
              type="button"
              className="billing-workspace__ghost"
              onClick={() => setScreen('products')}
            >
              Products
            </button>
          </div>
        </header>

        <div className={`billing-editor${editorLocked ? ' billing-editor--locked' : ''}`}>
          <span className="billing-bill-corner" title="Bill number">
            {displayBillNo}
          </span>
          <h2 className="billing-editor__title">
            {editingId ? (editorLocked ? 'View bill' : 'Edit bill') : 'New bill'}
          </h2>
          {paidReceivedPreview > 0.01 ? (
            <p className="billing-workspace__status billing-workspace__status--paid">
              Received {formatMoney(paidReceivedPreview)}
              {totals.grandTotal > paidReceivedPreview
                ? ` · Remaining pending ${formatMoney(Math.max(0, totals.grandTotal - paidReceivedPreview))}`
                : ' · Settled'}
            </p>
          ) : null}
          <section className="billing-customer" aria-label="Customer details">
            <CustomerNameAutocomplete
              value={customerName}
              suggestions={customerNames}
              onChange={(name) => {
                setCustomerName(name)
                const profile = profiles.find(
                  (row) => row.name.toLowerCase() === name.trim().toLowerCase(),
                )
                if (profile?.phone) setCustomerPhone(profile.phone)
                if (profile?.address) setCustomerAddress(profile.address)
              }}
              placeholder="Type or select customer"
            />
            <label className="billing-field">
              <span>Phone</span>
              <input
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Phone number"
                inputMode="tel"
                autoComplete="tel"
              />
            </label>
            <label className="billing-field">
              <span>Address (optional)</span>
              <input
                value={customerAddress}
                onChange={(e) => setCustomerAddress(e.target.value)}
                placeholder="Address"
                autoComplete="street-address"
              />
            </label>
          </section>

          <div className="billing-grid-wrap">
            <div className="billing-grid-scroll">
            <table className="billing-grid">
              <thead>
                <tr>
                  <th className="billing-grid__sl">SL</th>
                  <th className="billing-grid__item">Item</th>
                  <th className="billing-grid__unit">Unit</th>
                  <th className="billing-grid__rate">Rate</th>
                  <th className="billing-grid__qty">Qty</th>
                  <th className="billing-grid__amt">Amount</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((row, index) => {
                  const amount = row.itemName && row.quantity > 0 ? row.quantity * row.rate : 0
                  // Only show unit/rate/qty after Enter confirms the product (not while typing).
                  const productConfirmed = Boolean(row.productId)
                  const serialFromList = index + 1
                  return (
                    <tr key={row.id}>
                      <td className="billing-grid__sl-cell">
                        <span
                          className={`billing-grid__sl-icon${isBlankLine(row) ? ' billing-grid__sl-icon--empty' : ''}`}
                          title="Serial from bill list"
                        >
                          {serialFromList}
                        </span>
                      </td>
                      <td>
                        <input
                          ref={(el) => {
                            itemInputRefs.current[row.id] = el
                          }}
                          value={row.itemName}
                          onFocus={() => {
                            setActiveLineId(row.id)
                            setActiveField('item')
                            // After discount (blanks pruned), restore a bottom entry row.
                            setLines((prev) => {
                              if (prev.some((line) => isBlankLine(line))) return prev
                              if (!prev.some((line) => !isBlankLine(line))) return prev
                              return withTrailingBlank(prev)
                            })
                          }}
                          onChange={(e) => {
                            const value = e.target.value
                            updateLine(row.id, {
                              itemName: value,
                              productId: undefined,
                              alias: '',
                              unit: 'pieces',
                              quantity: 0,
                              rate: 0,
                            })
                            setActiveLineId(row.id)
                            setActiveField('item')
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleItemEnter(row.id)
                            }
                          }}
                          placeholder="FR / FRO / frock…"
                          autoComplete="off"
                        />
                      </td>
                      <td className="billing-grid__unit-cell">
                        {productConfirmed ? formatProductUnit(row.unit) : '—'}
                      </td>
                      <td>
                        <input
                          ref={(el) => {
                            rateInputRefs.current[row.id] = el
                          }}
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          value={productConfirmed && row.rate > 0 ? row.rate : ''}
                          disabled={!productConfirmed}
                          onFocus={(e) => {
                            setActiveLineId(row.id)
                            setActiveField('rate')
                            e.currentTarget.select()
                          }}
                          onChange={(e) => {
                            const raw = e.target.value
                            updateLine(row.id, {
                              rate: raw === '' ? 0 : Math.max(0, Number(raw) || 0),
                            })
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleRateEnter(row.id)
                            }
                          }}
                        />
                      </td>
                      <td>
                        <input
                          ref={(el) => {
                            qtyInputRefs.current[row.id] = el
                          }}
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          value={productConfirmed && row.quantity > 0 ? row.quantity : ''}
                          disabled={!productConfirmed}
                          onFocus={(e) => {
                            setActiveLineId(row.id)
                            setActiveField('qty')
                            e.currentTarget.select()
                          }}
                          onChange={(e) => {
                            const raw = e.target.value
                            updateLine(row.id, {
                              quantity: raw === '' ? 0 : Math.max(0, Number(raw) || 0),
                            })
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleQtyEnter(row.id)
                            }
                          }}
                        />
                      </td>
                      <td className="billing-grid__amt-cell">
                        {amount > 0 ? formatMoney(amount) : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            </div>

            {itemSuggestions.length > 0 && suggestPos
              ? createPortal(
                  <ul
                    className="billing-alias-suggest billing-alias-suggest--portal"
                    role="listbox"
                    style={{
                      top: suggestPos.top,
                      left: suggestPos.left,
                      width: suggestPos.width,
                    }}
                  >
                    {itemSuggestions.map((row) => (
                      <li key={row.id}>
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault()
                            if (!activeLineId) return
                            updateLine(activeLineId, {
                              itemName: row.alias || row.name,
                              productId: undefined,
                              alias: '',
                              unit: 'pieces',
                              quantity: 0,
                              rate: 0,
                            })
                            setActiveLineId(activeLineId)
                            setActiveField('item')
                            window.setTimeout(
                              () => itemInputRefs.current[activeLineId]?.focus(),
                              0,
                            )
                          }}
                        >
                          <strong>{row.alias}</strong>
                          <span>{row.name}</span>
                          <small>{formatProductUnit(row.unit)}</small>
                        </button>
                      </li>
                    ))}
                  </ul>,
                  document.body,
                )
              : null}
          </div>

          <section className="billing-footer">
            <div className="billing-footer-fields">
              <label className="billing-field">
                <span className="billing-field__label-row">
                  Discount
                  <button
                    type="button"
                    className="billing-mode-toggle"
                    onClick={(e) => {
                      e.preventDefault()
                      toggleDiscountMode()
                    }}
                    title={
                      discountMode === 'percent'
                        ? 'Percentage — click for ₹'
                        : 'Amount — click for %'
                    }
                    aria-label={
                      discountMode === 'percent'
                        ? 'Discount as percentage. Click for amount.'
                        : 'Discount as amount. Click for percentage.'
                    }
                  >
                    {discountMode === 'percent' ? '%' : '₹'}
                  </button>
                </span>
                <div className="billing-field__compact">
                  <input
                    ref={discountInputRef}
                    value={discountStr}
                    onChange={(e) => setDiscountStr(e.target.value)}
                    inputMode="decimal"
                    placeholder="0"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        gstInputRef.current?.focus()
                      }
                    }}
                  />
                  <span className="billing-field__unit" aria-hidden="true">
                    {discountMode === 'percent' ? '%' : '₹'}
                  </span>
                  {discountMode === 'percent' && totals.discountAmount > 0 ? (
                    <span className="billing-field__rupee">₹{formatMoney(totals.discountAmount)}</span>
                  ) : null}
                </div>
              </label>
              <label className="billing-field">
                <span>GST %</span>
                <input
                  ref={gstInputRef}
                  value={gstStr}
                  onChange={(e) => setGstStr(e.target.value)}
                  inputMode="decimal"
                  placeholder="5"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      // Jump to Save pending — do not auto-save.
                      document.getElementById('billing-action-pending')?.focus()
                    }
                  }}
                />
              </label>
            </div>
            <div className="billing-totals">
              <div>
                <span>Items</span>
                <strong>{formatMoney(totals.itemsSubtotal)}</strong>
              </div>
              {totals.discountAmount > 0.01 ? (
                <div>
                  <span>Discount</span>
                  <strong>−{formatMoney(totals.discountAmount)}</strong>
                </div>
              ) : null}
              {totals.taxAmount > 0.01 ? (
                <>
                  <div>
                    <span>CGST ({totals.gstPercent / 2}%)</span>
                    <strong>{formatMoney(totals.cgstAmount)}</strong>
                  </div>
                  <div>
                    <span>SGST ({totals.gstPercent / 2}%)</span>
                    <strong>{formatMoney(totals.sgstAmount)}</strong>
                  </div>
                </>
              ) : null}
              <div className="billing-totals__grand">
                <span>Grand Total</span>
                <strong>{formatMoney(totals.grandTotal)}</strong>
              </div>
            </div>
          </section>

          {status ? <p className="billing-workspace__status">{status}</p> : null}

          <div className="billing-actions">
            {!editorLocked ? (
              <>
                <button
                  type="button"
                  id="billing-action-settled"
                  className="billing-workspace__ghost"
                  disabled={busy}
                  onClick={() => void handleSave({ asPending: false, andPrint: false })}
                >
                  Settled
                  <span className="billing-action-shortcut">Alt+S</span>
                </button>
                <button
                  type="button"
                  id="billing-action-pending"
                  className="billing-workspace__primary"
                  disabled={busy}
                  onClick={() => void handleSave({ asPending: true, andPrint: false })}
                >
                  {busy ? 'Saving…' : 'Save pending'}
                  {!busy ? <span className="billing-action-shortcut">Alt+B</span> : null}
                </button>
                <button
                  type="button"
                  className="billing-workspace__ghost"
                  disabled={busy}
                  onClick={() => void handleSave({ asPending: true, andPrint: true })}
                >
                  Save pending & print
                  <span className="billing-action-shortcut">Alt+P</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="billing-workspace__primary"
                disabled={busy}
                onClick={() => {
                  const sale = editingId
                    ? data.sales.find((row) => row.id === editingId)
                    : undefined
                  if (sale) void printUtilityBill(sale)
                }}
              >
                Print
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="billing-workspace">
      <header className="billing-workspace__bar billing-workspace__bar--compact">
        <h2>Billing</h2>
        <div className="billing-workspace__bar-actions">
          <button type="button" className="billing-workspace__ghost" onClick={() => setScreen('products')}>
            Products
          </button>
          <button type="button" className="billing-workspace__primary" onClick={openNewBill}>
            New bill
          </button>
        </div>
      </header>

      <input
        className="billing-workspace__search"
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Search bills"
        aria-label="Search bills"
      />

      {status ? <p className="billing-workspace__status">{status}</p> : null}

      {filteredBills.length === 0 ? (
        <p className="billing-workspace__empty">No Utilities bills yet.</p>
      ) : (
        <ul className="billing-pending-list">
          {filteredBills.map((sale) => {
            const state = billEditState(sale)
            const pending = state.pending
            // Legacy unpaid single-row still pending on the created id itself.
            const legacyPending =
              !pending &&
              sale.status === 'pending' &&
              !sale.utilityDocKind
                ? sale
                : undefined
            const pendingRow = pending ?? legacyPending
            const label = sale.customerName || 'Walk-in'
            return (
              <li key={sale.id} className="billing-pending-list__card">
                <div className="billing-pending-list__head">
                  <strong>
                    {sale.utilityBillNo != null ? (
                      <span className="billing-pending-list__no" title="Bill number">
                        {sale.utilityBillNo}
                      </span>
                    ) : null}
                    {label}
                  </strong>
                  <span className="billing-pending-list__meta">
                    {formatDate(sale.createdAt)} · {formatMoney(state.gross)}
                    {pendingRow || sale.status === 'pending'
                      ? ` · Pending ${formatMoney(pendingRow?.billAmount ?? state.remaining)}`
                      : ' · Settled'}
                  </span>
                </div>

                <div className="billing-pending-list__actions">
                  {state.canEdit ? (
                    <button type="button" onClick={() => openEditBill(sale)}>
                      Edit
                    </button>
                  ) : (
                    <button type="button" disabled title="Paid bills cannot be edited">
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void printUtilityBill(state.created)
                    }}
                  >
                    Print
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
