import { memo, useEffect, useMemo, useRef, useState, useCallback, type MouseEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useCashActions } from '../context/CashContext'
import PurchaseHistoryPanel from '../components/PurchaseHistoryPanel'
import SalesmanPicker, {
  type SalesmanPickerHandle,
} from '../components/SalesmanPicker'
import ActivityTrendChart from '../components/ActivityTrendChart'
import { useDeferredSearch } from '../hooks/useDeferredSearch'
import { usePageEscape } from '../hooks/usePageEscape'
import { useResetOnTabEnter } from '../hooks/useIsActiveRoute'
import { useCashSnapshot } from '../hooks/useCashSnapshot'
import { useCashDerivedSnapshot } from '../hooks/useCashDerivedSnapshot'
import { formatMoney, formatTimestamp } from '../utils/format'
import { counterBillPath, resolveHistoryItemBillId } from '../utils/counterBillRoute'
import { readBillEditMode } from '../utils/billEditMode'
import {
  isPaidCreditOriginSale,
  isPendingCreditSale,
} from '../storage/database'
import { saleCollectedAmount } from '../utils/salePayment'
import {
  getHistoryPaymentLabel,
  getHistoryPaymentSortKey,
  getHistoryItemListPaymentParts,
  getHistoryListPaymentPartIcon,
  getHistoryListPaymentPartLabel,
  getHistoryItemTypeLabel,
  historyItemCreatedTime,
  historyItemFilteredAmount,
  historyItemSalesTotalForDateFilter,
  historyItemIsAdvanceReceivedCash,
  historyItemSortTime,
  historyItemActivityLabel,
  historyItemListDateLabel,
  historyItemListPaymentTypeText,
  historyItemListRowSub,
  matchesHistoryDateFilter,
  matchesHistoryPaymentFilter,
  matchesHistorySearch,
  type HistoryFilter,
  type HistoryItem,
  type HistoryItemType,
  type HistoryPaymentFilter,
} from '../utils/historyItems'
import { getAdvanceSalesCountMode } from '../utils/customerAdvance'
import {
  listAssignableSalesStaff,
  resolveSaleStaffId,
  salesmanName,
} from '../utils/salesman'
import './History.css'

type HistorySort =
  | 'date-desc'
  | 'created-desc'
  | 'date-asc'
  | 'amount-desc'
  | 'amount-asc'
  | 'payment-asc'
  | 'payment-desc'
  | 'name-asc'
  | 'name-desc'
type DateFilter = 'all' | 'today' | 'yesterday' | 'week' | 'date'

const FILTER_OPTIONS: { id: HistoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'sale', label: 'Bills' },
  { id: 'expense', label: 'Expenses' },
  { id: 'loan', label: 'Loans' },
  { id: 'purchase', label: 'Purchases' },
  { id: 'deposit', label: 'Added' },
  { id: 'transfer', label: 'Transfer' },
]

const SORT_OPTIONS: { id: HistorySort; label: string }[] = [
  { id: 'date-desc', label: 'Latest → Oldest' },
  { id: 'date-asc', label: 'Oldest → Latest' },
  { id: 'created-desc', label: 'Newest bill first' },
  { id: 'amount-desc', label: 'Highest amount' },
  { id: 'amount-asc', label: 'Lowest amount' },
  { id: 'payment-asc', label: 'Payment A → Z' },
  { id: 'payment-desc', label: 'Payment Z → A' },
  { id: 'name-asc', label: 'Name A → Z' },
  { id: 'name-desc', label: 'Name Z → A' },
]

const DATE_FILTER_OPTIONS: { id: DateFilter; label: string }[] = [
  { id: 'all', label: 'All time' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'This week' },
  { id: 'date', label: 'Pick a date…' },
]

const TYPE_SUMMARY: { id: HistoryItemType; label: string; icon: string; sign: string }[] = [
  { id: 'sale', label: 'Bills', icon: '💵', sign: '+' },
  { id: 'expense', label: 'Expenses', icon: '📤', sign: '-' },
  { id: 'loan', label: 'Loans', icon: '🤝', sign: '' },
  { id: 'purchase', label: 'Purchases', icon: '🛒', sign: '-' },
  { id: 'deposit', label: 'Added', icon: '📥', sign: '+' },
  { id: 'transfer', label: 'Transfer', icon: '🔄', sign: '' },
]

const PAYMENT_FILTER_OPTIONS: { id: HistoryPaymentFilter; label: string }[] = [
  { id: 'all', label: 'All payments' },
  { id: 'cash', label: '💵 Cash' },
  { id: 'bank', label: '🏦 Bank' },
  { id: 'credit', label: '💳 Credit' },
  { id: 'cheque', label: '🧾 Cheque' },
  { id: 'split', label: '➗ Split' },
  { id: 'pending', label: '⏳ Pending' },
]

function historyIcon(type: HistoryItemType): string {
  if (type === 'sale') return '💵'
  if (type === 'deposit') return '📥'
  if (type === 'advance') return '💰'
  if (type === 'transfer') return '🔄'
  if (type === 'purchase') return '🛒'
  if (type === 'loan') return '🤝'
  return '📤'
}

function nameLabel(type: HistoryItemType): string {
  if (type === 'sale') return 'Customer name'
  if (type === 'purchase') return 'Supplier name'
  if (type === 'advance') return 'Customer name'
  return 'Note / name'
}

function namePlaceholder(type: HistoryItemType): string {
  if (type === 'sale') return 'Customer name'
  if (type === 'purchase') return 'Supplier name'
  return 'Note or name'
}

function editKey(item: HistoryItem): string {
  return `${item.type}:${item.id}`
}

function History({ active }: { active: boolean }) {
  const { data } = useCashSnapshot(active)
  const derived = useCashDerivedSnapshot(active)
  const {
    updateHistoryName,
    updateSaleStaffId,
    cancelSaleCredit,
    cancelSaleCreditAsUnpaid,
  } = useCashActions()
  const navigate = useNavigate()
  const routeActive = active
  const location = useLocation()
  const [filter, setFilter] = useState<HistoryFilter>('all')
  const [paymentFilter, setPaymentFilter] = useState<HistoryPaymentFilter>('all')
  const [sort, setSort] = useState<HistorySort>('date-desc')
  const [dateFilter, setDateFilter] = useState<DateFilter>('today')
  const [selectedDate, setSelectedDate] = useState('')
  const {
    value: search,
    setValue: setSearch,
    deferredValue: deferredSearch,
    isPending: searchPending,
    reset: resetSearch,
  } = useDeferredSearch()
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [editingSalesmanKey, setEditingSalesmanKey] = useState<string | null>(null)
  const [draftSalesmanId, setDraftSalesmanId] = useState<string | null>(null)
  const [receiptSalesmanEditing, setReceiptSalesmanEditing] = useState(false)
  const [receiptDraftSalesmanId, setReceiptDraftSalesmanId] = useState<string | null>(null)
  const [receiptItem, setReceiptItem] = useState<HistoryItem | null>(null)
  const [billEditMode, setBillEditMode] = useState(() => readBillEditMode())
  const [showPurchaseHistory, setShowPurchaseHistory] = useState(false)
  const [purchaseOnlyMode, setPurchaseOnlyMode] = useState(false)
  const [purchasePanelSession, setPurchasePanelSession] = useState(0)
  const editInputRef = useRef<HTMLInputElement>(null)
  const salesmanEditRef = useRef<SalesmanPickerHandle>(null)
  const receiptSalesmanEditRef = useRef<SalesmanPickerHandle>(null)
  const salesStaff = useMemo(() => listAssignableSalesStaff(data), [data])

  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const fromQuery = params.get('purchases') === '1'
    const fromState = Boolean(
      (location.state as { showPurchaseHistory?: boolean } | null)?.showPurchaseHistory,
    )
    const purchaseMode = fromQuery || fromState
    setShowPurchaseHistory(purchaseMode)
    setPurchaseOnlyMode(purchaseMode)
  }, [location.key, location.search, location.state])

  const closePurchaseHistory = useCallback(() => {
    navigate('/')
  }, [navigate])

  useEffect(() => {
    function onBillEditModeChange(event: Event) {
      const detail = (event as CustomEvent<boolean>).detail
      if (typeof detail === 'boolean') setBillEditMode(detail)
    }
    window.addEventListener('bill-edit-mode', onBillEditModeChange)
    return () => window.removeEventListener('bill-edit-mode', onBillEditModeChange)
  }, [])

  const handlePageBack = useCallback(() => {
    if (receiptItem) {
      setReceiptItem(null)
      setReceiptSalesmanEditing(false)
      setReceiptDraftSalesmanId(null)
      return
    }
    if (editingSalesmanKey) {
      setEditingSalesmanKey(null)
      setDraftSalesmanId(null)
      return
    }
    if (editingKey) {
      setEditingKey(null)
      setEditValue('')
    }
  }, [receiptItem, editingKey, editingSalesmanKey])

  const resetHistoryUi = useCallback(() => {
    resetSearch()
    setFilter('all')
    setPaymentFilter('all')
    setSort('date-desc')
    setDateFilter('today')
    setSelectedDate('')
    setEditingKey(null)
    setEditValue('')
    setEditingSalesmanKey(null)
    setDraftSalesmanId(null)
    setReceiptSalesmanEditing(false)
    setReceiptDraftSalesmanId(null)
    setReceiptItem(null)

    // Keep purchase-history mode when opened from Home (query/state) — do not wipe it on tab enter.
    const params = new URLSearchParams(location.search)
    const fromQuery = params.get('purchases') === '1'
    const fromState = Boolean(
      (location.state as { showPurchaseHistory?: boolean } | null)?.showPurchaseHistory,
    )
    const purchaseMode = fromQuery || fromState
    setShowPurchaseHistory(purchaseMode)
    setPurchaseOnlyMode(purchaseMode)
    setPurchasePanelSession((session) => session + 1)
  }, [resetSearch, location.search, location.state])

  useResetOnTabEnter(active, resetHistoryUi)

  usePageEscape(handlePageBack, routeActive && !purchaseOnlyMode)

  const allItems = derived.historyItems

  function sortItems(list: HistoryItem[], purchasePaidDisplay: boolean): HistoryItem[] {
    return [...list].sort((a, b) => {
      const aUpdated = historyItemSortTime(a)
      const bUpdated = historyItemSortTime(b)
      const aCreated = historyItemCreatedTime(a)
      const bCreated = historyItemCreatedTime(b)
      const aAmount = historyItemFilteredAmount(
        a,
        dateFilter,
        selectedDate,
        paymentFilter,
        purchasePaidDisplay,
      )
      const bAmount = historyItemFilteredAmount(
        b,
        dateFilter,
        selectedDate,
        paymentFilter,
        purchasePaidDisplay,
      )
      if (sort === 'date-desc') return bUpdated - aUpdated
      if (sort === 'created-desc') return bCreated - aCreated
      if (sort === 'date-asc') return aUpdated - bUpdated
      if (sort === 'amount-desc') return bAmount - aAmount || bUpdated - aUpdated
      if (sort === 'amount-asc') return aAmount - bAmount || aUpdated - bUpdated
      if (sort === 'payment-asc' || sort === 'payment-desc') {
        const aKey = getHistoryPaymentSortKey(a)
        const bKey = getHistoryPaymentSortKey(b)
        const aLabel = a.paymentMode ? getHistoryPaymentLabel(a.paymentMode) : ''
        const bLabel = b.paymentMode ? getHistoryPaymentLabel(b.paymentMode) : ''
        if (aKey !== bKey) {
          return sort === 'payment-asc' ? aKey - bKey : bKey - aKey
        }
        return sort === 'payment-asc'
          ? aLabel.localeCompare(bLabel) || bUpdated - aUpdated
          : bLabel.localeCompare(aLabel) || bUpdated - aUpdated
      }
      const aName = (a.name ?? '').toLowerCase()
      const bName = (b.name ?? '').toLowerCase()
      if (sort === 'name-asc') return aName.localeCompare(bName) || bUpdated - aUpdated
      return bName.localeCompare(aName) || bUpdated - aUpdated
    })
  }

  const normalItems = useMemo(() => {
    let next = allItems.filter((item) => item.type !== 'purchase')
    next = next.filter((item) => {
      if (item.id.startsWith('staff-salary-carry-')) return filter === 'all'
      return filter === 'all' || item.type === filter
    })
    next = next.filter((item) => matchesHistoryDateFilter(item, dateFilter, selectedDate))
    next = next.filter((item) => matchesHistoryPaymentFilter(item, paymentFilter, dateFilter, selectedDate))
    next = next.filter((item) => matchesHistorySearch(item, deferredSearch))
    return sortItems(next, false)
  }, [allItems, filter, paymentFilter, sort, dateFilter, selectedDate, deferredSearch])

  const purchaseItems = useMemo(() => {
    if (!showPurchaseHistory) return []
    const includePurchases =
      filter === 'all' || filter === 'purchase' || (filter === 'expense' && showPurchaseHistory)
    if (!includePurchases) return []
    let next = allItems.filter(
      (item) => item.type === 'purchase' && (item.paidAmount ?? 0) > 0,
    )
    next = next.filter((item) => matchesHistoryDateFilter(item, dateFilter, selectedDate))
    next = next.filter((item) => matchesHistoryPaymentFilter(item, paymentFilter, dateFilter, selectedDate))
    next = next.filter((item) => matchesHistorySearch(item, deferredSearch))
    return sortItems(next, true)
  }, [allItems, showPurchaseHistory, filter, paymentFilter, sort, dateFilter, selectedDate, deferredSearch])

  const combinedItems = useMemo(() => {
    if (!showPurchaseHistory) return normalItems
    return sortItems([...normalItems, ...purchaseItems], true)
  }, [showPurchaseHistory, normalItems, purchaseItems, sort])

  const purchasePaidTotal = useMemo(
    () => purchaseItems.reduce((sum, item) => sum + (item.paidAmount ?? 0), 0),
    [purchaseItems],
  )

  const advanceSalesCountMode = getAdvanceSalesCountMode(data)

  const activityTrendPoints = useMemo(() => {
    const sorted = [...normalItems]
      .filter((item) => item.type !== 'transfer')
      .sort((a, b) => historyItemSortTime(a) - historyItemSortTime(b))

    return sorted.map((item) => {
      const raw =
        item.type === 'sale' && paymentFilter === 'all'
          ? historyItemSalesTotalForDateFilter(item, dateFilter, selectedDate, false, data)
          : historyItemFilteredAmount(
              item,
              dateFilter,
              selectedDate,
              paymentFilter,
              false,
            )
      const amount =
        item.type === 'expense' || item.type === 'purchase' || item.type === 'loan'
          ? -Math.abs(raw)
          : Math.abs(raw)
      const label = item.name?.trim()
        ? `${historyItemActivityLabel(item)} · ${item.name.trim()}`
        : historyItemActivityLabel(item)
      return {
        time: historyItemSortTime(item),
        amount,
        label,
      }
    })
  }, [normalItems, dateFilter, selectedDate, paymentFilter, data])

  const typeTotals = useMemo(() => {
    const totals: Record<HistoryItemType, { sum: number; count: number }> = {
      sale: { sum: 0, count: 0 },
      expense: { sum: 0, count: 0 },
      purchase: { sum: 0, count: 0 },
      deposit: { sum: 0, count: 0 },
      transfer: { sum: 0, count: 0 },
      loan: { sum: 0, count: 0 },
      advance: { sum: 0, count: 0 },
    }
    const items = showPurchaseHistory ? combinedItems : normalItems
    for (const item of items) {
      const amount =
        item.type === 'sale' && paymentFilter === 'all'
          ? historyItemSalesTotalForDateFilter(item, dateFilter, selectedDate, false, data)
          : historyItemFilteredAmount(
              item,
              dateFilter,
              selectedDate,
              paymentFilter,
              showPurchaseHistory && item.type === 'purchase',
            )
      totals[item.type].sum += amount
      totals[item.type].count += 1
      if (paymentFilter === 'all' && historyItemIsAdvanceReceivedCash(item)) {
        const entryId = item.id.replace(/^advance-/, '')
        const entry = data.customerAdvances?.find((row) => row.id === entryId)
        const counts =
          entry?.countInSalesOnReceive === true ||
          (entry?.countInSalesOnReceive == null && advanceSalesCountMode === 'on_receive')
        if (counts) totals.sale.sum += amount
      }
    }
    return totals
  }, [
    combinedItems,
    normalItems,
    showPurchaseHistory,
    dateFilter,
    selectedDate,
    paymentFilter,
    advanceSalesCountMode,
    data,
  ])

  const summaryTypes =
    filter === 'all'
      ? TYPE_SUMMARY.filter((t) => {
          if (t.id === 'purchase') return showPurchaseHistory && typeTotals.purchase.count > 0
          return typeTotals[t.id].count > 0
        })
      : TYPE_SUMMARY.filter((t) => t.id === filter)

  const showPaymentFilters = filter !== 'transfer'
  const paymentOptions =
    filter === 'all' || filter === 'sale'
      ? PAYMENT_FILTER_OPTIONS
      : PAYMENT_FILTER_OPTIONS.filter(
          (opt) => opt.id === 'all' || opt.id === 'cash' || opt.id === 'bank',
        )

  const normalFilterOptions = useMemo(
    () => FILTER_OPTIONS.filter((opt) => opt.id !== 'purchase'),
    [],
  )

  const searchHint =
    filter === 'sale'
      ? 'Search customer, payment mode, amount, date…'
      : filter === 'expense' || filter === 'deposit' || filter === 'transfer'
        ? 'Search note, amount, date…'
        : 'Search customer, expense, amount, date…'

  function cancelSalesmanEdit() {
    setEditingSalesmanKey(null)
    setDraftSalesmanId(null)
  }

  function startEdit(item: HistoryItem) {
    cancelSalesmanEdit()
    setEditingKey(editKey(item))
    setEditValue(item.name ?? '')
    requestAnimationFrame(() => editInputRef.current?.focus())
  }

  function cancelEdit() {
    setEditingKey(null)
    setEditValue('')
  }

  function startSalesmanEdit(item: HistoryItem, e: MouseEvent) {
    e.stopPropagation()
    cancelEdit()
    setEditingSalesmanKey(editKey(item))
    setDraftSalesmanId(salesmanIdForItem(item) ?? null)
    requestAnimationFrame(() => salesmanEditRef.current?.focus())
  }

  function saveSalesmanEdit(item: HistoryItem) {
    updateSaleStaffId(item.id, draftSalesmanId, item.groupSaleIds)
    cancelSalesmanEdit()
  }

  function startReceiptSalesmanEdit() {
    if (!receiptItem || receiptItem.type !== 'sale') return
    setReceiptSalesmanEditing(true)
    setReceiptDraftSalesmanId(salesmanIdForItem(receiptItem) ?? null)
    requestAnimationFrame(() => receiptSalesmanEditRef.current?.focus())
  }

  function cancelReceiptSalesmanEdit() {
    setReceiptSalesmanEditing(false)
    setReceiptDraftSalesmanId(null)
  }

  function saveReceiptSalesmanEdit() {
    if (!receiptItem || receiptItem.type !== 'sale') return
    updateSaleStaffId(receiptItem.id, receiptDraftSalesmanId, receiptItem.groupSaleIds)
    cancelReceiptSalesmanEdit()
  }

  function saveEdit(item: HistoryItem) {
    if (item.id.startsWith('staff-salary-carry-')) {
      cancelEdit()
      return
    }
    if (item.type === 'loan' || (data.loans ?? []).some((loan) => loan.id === item.id)) {
      cancelEdit()
      return
    }
    const updateType: 'sale' | 'expense' | 'deposit' | 'transfer' =
      item.type === 'sale'
        ? 'sale'
        : item.type === 'deposit' || item.type === 'transfer'
          ? item.type
          : 'expense'
    updateHistoryName(updateType, item.id, editValue, item.groupSaleIds)
    cancelEdit()
  }

  function openSaleBillEditor(item: HistoryItem) {
    const billId = resolveHistoryItemBillId(item)
    if (!billId) return
    setReceiptItem(null)
    navigate(counterBillPath(billId))
  }

  function receiptRelatedSaleIds(item: HistoryItem): string[] {
    return item.groupSaleIds ?? [item.id]
  }

  function salesmanIdForItem(item: HistoryItem): string | undefined {
    const sale = data.sales.find((row) => row.id === item.id)
    return sale ? resolveSaleStaffId(sale, data.sales) : undefined
  }

  function salesmanLabelForItem(item: HistoryItem): string {
    return salesmanName(data, salesmanIdForItem(item))
  }

  function handleReceiptCancelCredit(item: HistoryItem) {
    const sale = data.sales.find((s) => s.id === item.id)
    if (!sale || !isPendingCreditSale(sale)) return
    cancelSaleCredit(item.id, receiptRelatedSaleIds(item))
    setReceiptItem(null)
  }

  function handleReceiptCancelCreditAsUnpaid(item: HistoryItem) {
    const sale = data.sales.find((s) => s.id === item.id)
    if (!sale) return
    const billName = item.name?.trim() || 'this credit bill'
    const total = item.originalBillAmount ?? sale.billAmount + saleCollectedAmount(sale)
    const okConfirm = window.confirm(
      `Cancel ${billName} as unpaid?\n\nBill ${formatMoney(total)} will be removed. All collections leave cash/bank — same as if nothing was paid.`,
    )
    if (!okConfirm) return
    cancelSaleCreditAsUnpaid(item.id, receiptRelatedSaleIds(item))
    setReceiptItem(null)
  }

  function canCancelCreditFromReceipt(item: HistoryItem): boolean {
    if (item.type !== 'sale' || !billEditMode) return false
    const sale = data.sales.find((s) => s.id === item.id)
    if (!sale) return false
    return isPendingCreditSale(sale) || isPaidCreditOriginSale(sale)
  }

  function handleNameEditClick(item: HistoryItem, e: MouseEvent) {
    e.stopPropagation()
    if (item.id.startsWith('staff-salary-carry-')) return
    if (item.type === 'loan' || (data.loans ?? []).some((loan) => loan.id === item.id)) return
    startEdit(item)
  }

  function canEditBillFromHistory(item: HistoryItem): boolean {
    if (!billEditMode) return false
    if (item.type === 'sale') return true
    if (item.type === 'purchase' && item.hasOpenCredit && item.openCreditExpenseId) return true
    return false
  }

  function handleDateEditClick(item: HistoryItem, e: MouseEvent) {
    e.stopPropagation()
    if (!canEditBillFromHistory(item)) return
    if (item.type === 'sale') {
      openSaleBillEditor(item)
      return
    }
    if (item.type === 'purchase' && item.openCreditExpenseId) {
      openPurchaseCreditUpdate(item.openCreditExpenseId)
    }
  }

  function openPurchaseCreditUpdate(expenseId: string) {
    setReceiptItem(null)
    navigate(`/purchase?edit=${encodeURIComponent(expenseId)}`)
  }

  function renderHistoryList(
    listItems: HistoryItem[],
    purchasePaidRows: boolean,
    emptyIcon: string,
    emptyMessage: string,
  ) {
    if (listItems.length === 0) {
      return (
        <div className="history-empty history-empty--section">
          <span>{emptyIcon}</span>
          <p>{emptyMessage}</p>
        </div>
      )
    }

    return (
      <ul className={`history-list${searchPending ? ' history-list--pending' : ''}`}>
        {listItems.map((item) => {
          const key = editKey(item)
          const isEditing = editingKey === key
          const displayAmount = historyItemFilteredAmount(
            item,
            dateFilter,
            selectedDate,
            paymentFilter,
            purchasePaidRows && item.type === 'purchase',
          )
          const dateEditable = canEditBillFromHistory(item)
          const paymentDetail = historyItemListPaymentTypeText(
            item,
            dateFilter,
            selectedDate,
            paymentFilter,
          )
          const isEditingSalesman = editingSalesmanKey === key
          const salesmanLabel = item.type === 'sale' ? salesmanLabelForItem(item) : ''
          return (
            <li
              key={key}
              className={`history-item history-item--${item.type} ${item.isSplitGroup ? 'history-item--split' : ''}`}
            >
              <div
                className="history-item-main history-item-tap"
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (!isEditing && !isEditingSalesman) setReceiptItem(item)
                }}
                onKeyDown={(e) => {
                  if (isEditing || isEditingSalesman) return
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setReceiptItem(item)
                  }
                }}
              >
                <span className="history-item-icon">{historyIcon(item.type)}</span>
                <div className="history-item-info">
                  <div className="history-item-top">
                    <span className="history-item-type">{getHistoryItemTypeLabel(item)}</span>
                    {isEditing ? (
                      <form
                        className="history-name-edit"
                        onClick={(e) => e.stopPropagation()}
                        onSubmit={(e) => {
                          e.preventDefault()
                          saveEdit(item)
                        }}
                      >
                        <input
                          ref={editInputRef}
                          type="text"
                          className="history-name-input"
                          value={editValue}
                          onChange={(e) => setEditValue(e.target.value)}
                          placeholder={namePlaceholder(item.type)}
                          aria-label={nameLabel(item.type)}
                          autoComplete="off"
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') cancelEdit()
                          }}
                        />
                        <button type="button" className="history-name-save" aria-label="Save name">
                          ✓
                        </button>
                        <button
                          type="button"
                          className="history-name-cancel"
                          onClick={cancelEdit}
                          aria-label="Cancel edit"
                        >
                          ✕
                        </button>
                      </form>
                    ) : (
                      <div className="history-name-row">
                        {item.name ? (
                          <button
                            type="button"
                            className="history-item-name history-item-name--editable"
                            onClick={(e) => handleNameEditClick(item, e)}
                          >
                            {item.name}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="history-item-name history-item-name--empty history-item-name--add"
                            onClick={(e) => handleNameEditClick(item, e)}
                          >
                            Add name
                          </button>
                        )}
                        <button
                          type="button"
                          className="history-name-edit-btn"
                          onClick={(e) => handleNameEditClick(item, e)}
                          aria-label={
                            item.name
                              ? `Edit ${nameLabel(item.type)}`
                              : `Add ${nameLabel(item.type)}`
                          }
                        >
                          ✎
                        </button>
                        {item.type === 'sale' ? (
                          isEditingSalesman ? (
                            <form
                              className="history-salesman-edit"
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => e.stopPropagation()}
                              onSubmit={(e) => {
                                e.preventDefault()
                                saveSalesmanEdit(item)
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.preventDefault()
                                  cancelSalesmanEdit()
                                }
                              }}
                            >
                              <SalesmanPicker
                                ref={salesmanEditRef}
                                compact
                                alwaysShow
                                staff={salesStaff}
                                value={draftSalesmanId ?? undefined}
                                onChange={setDraftSalesmanId}
                                emptyLabel="+ Salesman"
                              />
                              <button
                                type="submit"
                                className="history-name-save"
                                aria-label="Save salesman"
                              >
                                ✓
                              </button>
                              <button
                                type="button"
                                className="history-name-cancel"
                                onClick={cancelSalesmanEdit}
                                aria-label="Cancel salesman edit"
                              >
                                ✕
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              className={`history-salesman-chip ${
                                salesmanLabel
                                  ? 'history-salesman-chip--filled'
                                  : 'history-salesman-chip--empty'
                              }`}
                              onClick={(e) => startSalesmanEdit(item, e)}
                              aria-label={
                                salesmanLabel
                                  ? `Edit salesman ${salesmanLabel}`
                                  : 'Add salesman'
                              }
                            >
                              {salesmanLabel || '+ Salesman'}
                            </button>
                          )
                        ) : null}
                      </div>
                    )}
                  </div>
                  <span className="history-item-sub">
                    {historyItemListRowSub(item, dateFilter, selectedDate)}
                  </span>
                  <span className="history-item-meta">
                    {paymentDetail ? (
                      <span className="history-item-payment">{paymentDetail}</span>
                    ) : null}
                    {dateEditable ? (
                      <button
                        type="button"
                        className="history-item-date history-item-date--editable"
                        onClick={(e) => handleDateEditClick(item, e)}
                        aria-label="Edit bill on Counter"
                      >
                        {historyItemListDateLabel(item, dateFilter, selectedDate)}
                      </button>
                    ) : (
                      <span className="history-item-date">
                        {historyItemListDateLabel(item, dateFilter, selectedDate)}
                      </span>
                    )}
                  </span>
                </div>
                <span
                  className={`history-item-amount ${
                    item.type === 'expense' || item.type === 'purchase'
                      ? 'negative'
                      : item.type === 'transfer'
                        ? 'neutral'
                        : 'positive'
                  }`}
                >
                  {item.type === 'expense' || item.type === 'purchase'
                    ? '-'
                    : item.type === 'transfer'
                      ? ''
                      : '+'}
                  {formatMoney(displayAmount)}
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    )
  }

  if (purchaseOnlyMode) {
    return (
      <div className="history-page history-page--purchase-only">
        <PurchaseHistoryPanel
          key={purchasePanelSession}
          open
          variant="embedded"
          data={data}
          onClose={closePurchaseHistory}
          embeddedBackLabel="Dashboard"
          embeddedActionLabel="Open Purchase"
        />
      </div>
    )
  }

  return (
    <div className="history-page page-shell">
      <div className="history-top">
      {showPurchaseHistory && purchaseItems.length > 0 ? (
        <p className="history-header-meta">
          {purchaseItems.length} paid purchases · {formatMoney(purchasePaidTotal)}
        </p>
      ) : null}
      <p className="history-header-hints">
        Tap row for receipt · tap name to rename · tap salesman, then ✓ to save
        {billEditMode ? ' · tap date to edit bill' : ''}
      </p>

      <div className="history-flow-fold">
        <details className="history-trend-details">
          <summary className="history-trend-summary">
            Activity trend · {normalItems.length} records · Sales {formatMoney(typeTotals.sale.sum)}
          </summary>
          <div className="history-flow-panel app-surface history-flow-panel--interactive">
            <ActivityTrendChart points={activityTrendPoints} />
          </div>
        </details>
      </div>

      <div className="history-date-chips app-chip-bar" role="group" aria-label="Date filter">
        {DATE_FILTER_OPTIONS.filter((o) => o.id !== 'date').map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`app-date-chip ${dateFilter === opt.id ? 'app-date-chip--active' : ''}`}
            onClick={() => {
              setDateFilter(opt.id)
              if (opt.id !== 'date') setSelectedDate('')
            }}
          >
            {opt.label}
          </button>
        ))}
        <button
          type="button"
          className={`app-date-chip ${dateFilter === 'date' ? 'app-date-chip--active' : ''}`}
          onClick={() => setDateFilter('date')}
        >
          Pick date
        </button>
      </div>

      <div className="history-toolbar">
        <div
          className={`history-toolbar-primary${showPaymentFilters ? '' : ' history-toolbar-primary--no-payment'}`}
        >
          <label
            className={`history-filter-field history-filter-field--search${searchPending ? ' history-filter-field--pending' : ''}`}
          >
            <span className="history-filter-label">Search names, amounts, notes</span>
            <div className="history-search-wrap">
              <span className="history-search-icon" aria-hidden="true">⌕</span>
              <input
                type="search"
                className="history-search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                }}
                placeholder={searchHint}
                autoComplete="off"
                enterKeyHint="search"
                aria-busy={searchPending}
              />
              {searchPending ? <span className="history-search-spinner" aria-hidden="true" /> : null}
            </div>
          </label>

          <label className="history-filter-field history-filter-field--type">
            <span className="history-filter-label">Type</span>
            <select
              className="history-select"
              value={filter}
              onChange={(e) => {
                const next = e.target.value as HistoryFilter
                setFilter(next)
                if (next === 'transfer') {
                  setPaymentFilter('all')
                } else if (next !== 'all' && next !== 'sale') {
                  const allowed: HistoryPaymentFilter[] = ['all', 'cash', 'bank']
                  if (!allowed.includes(paymentFilter)) setPaymentFilter('all')
                }
              }}
              aria-label="Filter by record type"
            >
              {normalFilterOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {showPaymentFilters ? (
            <label className="history-filter-field history-filter-field--payment">
              <span className="history-filter-label">Payment</span>
              <select
                className="history-select"
                value={paymentFilter}
                onChange={(e) => {
                  setPaymentFilter(e.target.value as HistoryPaymentFilter)
                }}
                aria-label="Filter by payment mode"
              >
                {paymentOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <div className="history-toolbar-secondary">
          <label className="history-filter-field history-filter-field--sort">
            <span className="history-filter-label">Sort</span>
            <select
              className="history-select"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as HistorySort)
              }}
              aria-label="Sort records"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="history-filter-field history-filter-field--date">
            <span className="history-filter-label">Date</span>
            <select
              className="history-select"
              value={dateFilter}
              onChange={(e) => {
                const next = e.target.value as DateFilter
                setDateFilter(next)
                if (next !== 'date') setSelectedDate('')
              }}
              aria-label="Filter by date"
            >
              {DATE_FILTER_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {dateFilter === 'date' ? (
          <input
            type="date"
            className="history-date-input history-date-input--active"
            value={selectedDate}
            max={new Date().toISOString().slice(0, 10)}
            onChange={(e) => {
              setSelectedDate(e.target.value)
            }}
            aria-label="Pick a date"
          />
        ) : null}
      </div>

      <label className="history-paid-toggle">
        <span className="history-paid-toggle-copy">
          <span className="history-paid-toggle-label">Paid purchases</span>
          <span className="history-paid-toggle-hint">Mix in time order</span>
        </span>
        <input
          type="checkbox"
          checked={showPurchaseHistory}
          onChange={(e) => {
            setShowPurchaseHistory(e.target.checked)
          }}
          aria-label="Include paid purchases in time order"
        />
      </label>
      </div>

      <div className="history-scroll">
        <section className="history-section">
          {summaryTypes.length > 0 ? (
            <div className="history-summary history-summary--grid">
              {summaryTypes.map((t) => (
                <div key={t.id} className={`history-summary-item history-summary-item--${t.id}`}>
                  <span className="history-summary-label">
                    {t.icon} {t.label} ({typeTotals[t.id].count})
                  </span>
                  <span className="history-summary-value">
                    {t.sign}
                    {formatMoney(typeTotals[t.id].sum)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          {renderHistoryList(
            combinedItems,
            showPurchaseHistory,
            '📋',
            allItems.length === 0
              ? 'No records yet. Use Cash Counter to save bills.'
              : 'No records match your filter or search.',
          )}
        </section>
      </div>

      {receiptItem ? (
        <div
          className="history-receipt-overlay"
          role="dialog"
          aria-modal="true"
          onClick={() => {
            cancelReceiptSalesmanEdit()
            setReceiptItem(null)
          }}
        >
          <div
            className="history-receipt-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="history-receipt-head">
              <div className="history-receipt-head-main">
                <span className={`history-receipt-type history-receipt-type--${receiptItem.type}`}>
                  {getHistoryItemTypeLabel(receiptItem)}
                </span>
                <h3>
                  {receiptItem.isSplitGroup ? 'Split bill' : 'Receipt'}
                </h3>
              </div>
              <div className="history-receipt-head-actions">
                {receiptItem.type === 'sale' ? (
                  receiptSalesmanEditing ? (
                    <form
                      className="history-salesman-edit history-salesman-edit--receipt"
                      onSubmit={(e) => {
                        e.preventDefault()
                        saveReceiptSalesmanEdit()
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          cancelReceiptSalesmanEdit()
                        }
                      }}
                    >
                      <SalesmanPicker
                        ref={receiptSalesmanEditRef}
                        compact
                        alwaysShow
                        id="history-receipt-salesman"
                        staff={salesStaff}
                        value={receiptDraftSalesmanId ?? undefined}
                        onChange={setReceiptDraftSalesmanId}
                        emptyLabel="+ Salesman"
                      />
                      <button
                        type="submit"
                        className="history-name-save"
                        aria-label="Save salesman"
                      >
                        ✓
                      </button>
                      <button
                        type="button"
                        className="history-name-cancel"
                        onClick={cancelReceiptSalesmanEdit}
                        aria-label="Cancel salesman edit"
                      >
                        ✕
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className={`history-salesman-chip history-salesman-chip--receipt ${
                        salesmanLabelForItem(receiptItem)
                          ? 'history-salesman-chip--filled'
                          : 'history-salesman-chip--empty'
                      }`}
                      onClick={startReceiptSalesmanEdit}
                      aria-label={
                        salesmanLabelForItem(receiptItem)
                          ? `Edit salesman ${salesmanLabelForItem(receiptItem)}`
                          : 'Add salesman'
                      }
                    >
                      {salesmanLabelForItem(receiptItem) || '+ Salesman'}
                    </button>
                  )
                ) : null}
                <button
                  type="button"
                  className="history-receipt-close"
                  onClick={() => {
                    cancelReceiptSalesmanEdit()
                    setReceiptItem(null)
                  }}
                  aria-label="Close"
                >
                  ✕
                </button>
              </div>
            </div>

            {(() => {
              const receiptPaymentParts = getHistoryItemListPaymentParts(receiptItem, 'all', '')
              const advanceLine = receiptItem.receiptLines?.find(
                (line) => line.label === 'Advance applied',
              )
              return (
                <div className="history-receipt-top">
                  <h4 className="history-receipt-top-name">{receiptItem.name || 'No name'}</h4>
                  <div className="history-receipt-top-total">
                    <span>Total</span>
                    <strong>
                      {formatMoney(receiptItem.originalBillAmount ?? receiptItem.amount)}
                    </strong>
                  </div>
                  {receiptItem.receiptLines?.some((line) =>
                    line.label.toLowerCase().includes('return'),
                  ) ? (
                    <p className="history-receipt-return-note">
                      Bill amount reduced by returns — see lines below for original, return, and
                      balance.
                    </p>
                  ) : null}
                  {advanceLine && advanceLine.amount > 0.01 ? (
                    <div className="history-receipt-split">
                      <div className="history-receipt-split-grid">
                        <div className="history-receipt-split-item history-receipt-split-item--advance">
                          <span className="history-receipt-split-item-label">
                            {advanceLine.label}
                          </span>
                          <strong className="history-receipt-split-item-amount">
                            {formatMoney(advanceLine.amount)}
                          </strong>
                        </div>
                      </div>
                    </div>
                  ) : null}
                  {receiptPaymentParts.length > 0 ? (
                    <div className="history-receipt-split">
                      <div className="history-receipt-split-grid">
                        {receiptPaymentParts.map((part, partIndex) => (
                          <div
                            key={`${part.mode}-${part.status}-${partIndex}`}
                            className={`history-receipt-split-item history-receipt-split-item--${part.mode} history-receipt-split-item--${part.status}`}
                          >
                            <span className="history-receipt-split-item-label">
                              {getHistoryListPaymentPartIcon(part.mode)}{' '}
                              {getHistoryListPaymentPartLabel(part.mode)}
                              {part.status === 'pending' ? ' · pending' : ''}
                            </span>
                            <strong className="history-receipt-split-item-amount">
                              {formatMoney(part.amount)}
                            </strong>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })()}

            <div className="history-receipt-body">
            <div className="history-receipt-meta">
              {receiptItem.billCreatedAt &&
              !(receiptItem.receiptTimeline && receiptItem.receiptTimeline.length > 0) ? (
                <div className="history-receipt-row">
                  <span>Bill created</span>
                  <strong>{formatTimestamp(receiptItem.billCreatedAt)}</strong>
                </div>
              ) : null}
              {receiptItem.isSplitGroup &&
              receiptItem.originalBillAmount &&
              receiptItem.collectionBreakdown ? (
                (() => {
                  const collectTarget =
                    receiptItem.collectionBreakdown.cash +
                    receiptItem.collectionBreakdown.bank +
                    receiptItem.collectionBreakdown.cheque +
                    (receiptItem.receiptLines ?? [])
                      .filter((line) => line.status === 'pending')
                      .reduce((sum, line) => sum + line.amount, 0)
                  return collectTarget > 0 &&
                    collectTarget !== receiptItem.originalBillAmount ? (
                    <div className="history-receipt-row">
                      <span>Round / Collect</span>
                      <strong>{formatMoney(collectTarget)}</strong>
                    </div>
                  ) : null
                })()
              ) : receiptItem.isSplitGroup &&
                receiptItem.originalBillAmount &&
                receiptItem.receiptLines ? (
                (() => {
                  // Sum unique payment channels only — paid cheque counts as bank, not twice.
                  const collectTarget = getHistoryItemListPaymentParts(receiptItem, 'all', '').reduce(
                    (sum, part) => sum + part.amount,
                    0,
                  )
                  return collectTarget > 0 &&
                    collectTarget !== receiptItem.originalBillAmount ? (
                    <div className="history-receipt-row">
                      <span>Round / Collect</span>
                      <strong>{formatMoney(collectTarget)}</strong>
                    </div>
                  ) : null
                })()
              ) : null}
              {receiptItem.type === 'sale' &&
              receiptItem.paymentCollections &&
              receiptItem.paymentCollections.filter((c) => c.amount > 0).length > 0 &&
              !(receiptItem.receiptTimeline && receiptItem.receiptTimeline.length > 0)
                ? receiptItem.paymentCollections
                    .filter((c) => c.amount > 0)
                    .map((collection, idx, arr) => (
                      <div key={`${collection.at}-${idx}`} className="history-receipt-row">
                        <span>
                          {arr.length > 1
                            ? `${idx === 0 ? '1st' : idx === 1 ? '2nd' : idx === 2 ? '3rd' : `${idx + 1}th`} collected`
                            : collection.cash > 0 && collection.bank <= 0
                              ? 'Cash collected'
                              : collection.bank > 0 && collection.cash <= 0
                                ? 'Bank collected'
                                : 'Collected'}
                        </span>
                        <strong>{formatTimestamp(collection.at)}</strong>
                      </div>
                    ))
                : null}
              {receiptItem.completedAt ? (
                <div className="history-receipt-row">
                  <span>
                    {receiptItem.type === 'purchase'
                      ? receiptItem.hasOpenCredit
                        ? 'Last payment'
                        : 'Fully paid'
                      : 'Fully collected'}
                  </span>
                  <strong>{formatTimestamp(receiptItem.completedAt)}</strong>
                </div>
              ) : null}
              {receiptItem.type === 'purchase' && (receiptItem.paidAmount ?? 0) > 0 ? (
                <div className="history-receipt-row">
                  <span>Paid</span>
                  <strong>{formatMoney(receiptItem.paidAmount ?? 0)}</strong>
                </div>
              ) : null}
              {receiptItem.type === 'purchase' && receiptItem.hasOpenCredit ? (
                <div className="history-receipt-row">
                  <span>Credit balance</span>
                  <strong>{formatMoney(receiptItem.openCreditAmount ?? 0)}</strong>
                </div>
              ) : null}
              <div className="history-receipt-row">
                <span>Last activity</span>
                <strong>{historyItemActivityLabel(receiptItem)}</strong>
              </div>
            </div>

            {receiptItem.receiptTimeline && receiptItem.receiptTimeline.length > 0 ? (
              <div className="history-receipt-timeline">
                <h4 className="history-receipt-section-title">Payment timeline</h4>
                <ul className="history-receipt-timeline-list">
                  {receiptItem.receiptTimeline.map((event, idx) => (
                    <li
                      key={`${event.label}-${event.date}-${idx}`}
                      className={`history-receipt-timeline-item history-receipt-timeline-item--${event.type}`}
                    >
                      <span className="history-receipt-timeline-dot" aria-hidden="true" />
                      <div className="history-receipt-timeline-body">
                        <div className="history-receipt-timeline-top">
                          <span className="history-receipt-timeline-label">{event.label}</span>
                          {event.amount != null ? (
                            <span className="history-receipt-timeline-amount">
                              {formatMoney(event.amount)}
                            </span>
                          ) : null}
                        </div>
                        {event.detail ? (
                          <span className="history-receipt-timeline-detail">{event.detail}</span>
                        ) : null}
                        <span className="history-receipt-timeline-date">{formatTimestamp(event.date)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {!(receiptItem.receiptTimeline && receiptItem.receiptTimeline.length > 0) ? (
              <>
                <h4 className="history-receipt-section-title">Details</h4>
                {(() => {
                  const lines =
                    receiptItem.receiptLines && receiptItem.receiptLines.length > 0
                      ? receiptItem.receiptLines.filter(
                          (line) =>
                            line.label !== 'Bill total' &&
                            line.label !== 'Purchase' &&
                            line.label !== 'Paid',
                        )
                      : [
                          {
                            label: getHistoryItemTypeLabel(receiptItem),
                            amount: receiptItem.amount,
                            status: 'paid' as const,
                            detail: receiptItem.sub,
                            date: receiptItem.date,
                          },
                        ]
                  const displayLines =
                    lines.length > 0
                      ? lines
                      : receiptItem.receiptLines && receiptItem.receiptLines.length > 0
                        ? receiptItem.receiptLines
                        : [
                            {
                              label: getHistoryItemTypeLabel(receiptItem),
                              amount: receiptItem.amount,
                              status: 'paid' as const,
                              detail: receiptItem.sub,
                              date: receiptItem.date,
                            },
                          ]
                  return (
                    <ul className="history-receipt-lines">
                      {displayLines.map((line, idx) => (
                        <li
                          key={`${line.label}-${idx}`}
                          className={`history-receipt-line history-receipt-line--${line.status}`}
                        >
                          <div className="history-receipt-line-top">
                            <span className="history-receipt-line-label">
                              {line.status === 'paid' ? '✓' : '⏳'} {line.label}
                            </span>
                            <span className="history-receipt-line-amount">
                              {formatMoney(line.amount)}
                            </span>
                          </div>
                          {line.detail ? (
                            <span className="history-receipt-line-detail">{line.detail}</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )
                })()}
              </>
            ) : null}

            {receiptItem.type === 'sale' && billEditMode ? (
              <div className="history-receipt-actions">
                <button
                  type="button"
                  className="btn btn-secondary history-receipt-edit-btn"
                  onClick={() => openSaleBillEditor(receiptItem)}
                >
                  Edit bill on Counter
                </button>
                {canCancelCreditFromReceipt(receiptItem) ? (
                  <>
                    {(() => {
                      const sale = data.sales.find((s) => s.id === receiptItem.id)
                      return sale && isPendingCreditSale(sale) ? (
                        <button
                          type="button"
                          className="btn btn-secondary history-receipt-edit-btn"
                          onClick={() => handleReceiptCancelCredit(receiptItem)}
                        >
                          Cancel credit
                        </button>
                      ) : null
                    })()}
                    <button
                      type="button"
                      className="btn btn-secondary history-receipt-edit-btn history-receipt-edit-btn--danger"
                      onClick={() => handleReceiptCancelCreditAsUnpaid(receiptItem)}
                    >
                      Cancel all · unpaid
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
            </div>

            <div className="history-receipt-foot">
              <span>{getHistoryItemTypeLabel(receiptItem)}</span>
              <strong>
                {receiptItem.type === 'expense' ||
                receiptItem.type === 'purchase' ||
                (receiptItem.type === 'loan' &&
                  (receiptItem.sub?.includes('given') || receiptItem.sub?.includes('returned')))
                  ? '-'
                  : '+'}
                {formatMoney(
                  receiptItem.type === 'purchase' && (receiptItem.paidAmount ?? 0) > 0
                    ? receiptItem.paidAmount ?? 0
                    : receiptItem.amount,
                )}
              </strong>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default memo(History)
