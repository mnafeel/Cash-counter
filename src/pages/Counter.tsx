import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useSearchParams } from 'react-router-dom'
import AmountDisplay from '../components/AmountDisplay'
import NumberKeyboard from '../components/NumberKeyboard'
import PayTypeChips, { type PayType } from '../components/PayTypeChips'
import PendingBillsPanel from '../components/PendingBillsPanel'
import CounterCustomerNameField, {
  type CounterCustomerNameFieldHandle,
} from '../components/CounterCustomerNameField'
import SalesmanPicker, {
  type SalesmanPickerHandle,
} from '../components/SalesmanPicker'
import RoundTypeChips from '../components/RoundTypeChips'
import SaleReturnModal from '../components/SaleReturnModal'
import AdvanceRecordPanel from '../components/AdvanceRecordPanel'
import AdvanceRefundPanel from '../components/AdvanceRefundPanel'
import { useRouteNumpadKeyboard } from '../hooks/useNumpadKeyboard'
import { useCashActions } from '../context/CashContext'
import { useCashSnapshot } from '../hooks/useCashSnapshot'
import type { Sale, SalePaymentEvent, SaleReturnEntry } from '../types'
import { formatDate, formatMoney, formatSaleCreatedUpdatedLabel, parseAmount } from '../utils/format'
import { formatReturnSourceBillNumber } from '../utils/returnBillNumbers'
import { isReminderDue } from '../utils/billReminders'
import {
  getEffectiveSaleReminderAt,
  getEffectiveSaleReminderNote,
} from '../utils/customerReminders'
import { buildCustomerSummaries } from '../utils/customerLedger'
import {
  buildCustomerAdvanceGroups,
  customerAdvanceBalance,
  advanceApplyFromReturnAmount,
  advanceSalesCountOnApplyAmount,
  normalizeCustomerAdvanceKey,
} from '../utils/customerAdvance'
import { buildChequeCustomerSummaries } from '../utils/chequeLedger'
import { getSaleCustomerName } from '../utils/saleCustomerName'
import { listAssignableSalesStaff, resolveSaleStaffId } from '../utils/salesman'
import { saleCollectedAmount, salePendingCreditPaidBreakdown } from '../utils/salePayment'
import {
  isChequePendingSale,
  isCreditPendingSale,
  saleBalanceLinkId,
  saleBillGroupPaidTotal,
  saleBillPaymentLines,
  linkedPendingChequeTotal,
  linkedPendingCreditTotal,
  saleCreditBalanceDue,
  saleGrossBillAmount,
  saleLinkedPendingLegs,
  salePendingLegAmount,
  saleReturnTotal,
} from '../utils/saleReturns'
import { useDeferredSearch } from '../hooks/useDeferredSearch'
import { applyNumpadAction, type NumpadAction } from '../utils/numpad'
import { getBillRoundOptions, effectiveCollectTarget } from '../utils/roundSuggestions'
import './Counter.css'

type ActiveField =
  | 'bill'
  | 'give'
  | 'paid'
  | 'cashSplit'
  | 'bankSplit'
  | 'chequeSplit'
  | 'creditSplit'
  | 'roundCustom'

const COUNTER_PAY_TYPES: PayType[] = ['cash', 'bank', 'credit', 'split', 'cheque']
const CREDIT_COLLECT_PAY_TYPES: PayType[] = ['cash', 'bank', 'credit', 'split', 'cheque']
const CHEQUE_COLLECT_PAY_TYPES: PayType[] = ['cash', 'bank', 'credit', 'split', 'cheque']

function needsGive(payType: PayType): boolean {
  return payType === 'cash'
}

function keyboardHint(activeField: ActiveField, roundOtherTyping?: boolean): string {
  if (activeField === 'bill') return 'Bill Amount'
  if (activeField === 'give') return 'Customer Give'
  if (activeField === 'paid') {
    return roundOtherTyping ? 'Custom collect amount' : 'Customer Paid'
  }
  if (activeField === 'cashSplit') return 'Cash'
  if (activeField === 'bankSplit') return 'Bank'
  if (activeField === 'chequeSplit') return 'Cheque'
  if (activeField === 'creditSplit') return 'Credit'
  if (activeField === 'roundCustom') return 'Custom round amount'
  return 'Amount'
}

function formatSplitPart(amount: number): string {
  if (amount <= 0) return '0'
  return Number.isInteger(amount) ? String(amount) : String(amount)
}

function getPaidSaleBreakdown(sale: Sale | undefined): {
  cash: number
  bank: number
  cheque: number
  total: number
} {
  const empty = { cash: 0, bank: 0, cheque: 0, total: 0 }
  if (!sale || sale.status !== 'paid') return empty

  const cash = sale.cashAmount ?? 0
  const cheque = sale.chequeAmount ?? 0
  let bank = sale.bankAmount ?? 0
  if (sale.chequeApproved && cheque > 0) {
    bank = Math.max(0, bank - cheque)
  }

  if (sale.payType === 'cash') {
    const amount = cash > 0 ? cash : sale.billAmount
    return { cash: amount, bank: 0, cheque: 0, total: amount }
  }
  if (sale.payType === 'bank') {
    const amount = bank > 0 ? bank : sale.billAmount
    return { cash: 0, bank: amount, cheque: 0, total: amount }
  }
  if (sale.payType === 'cheque') {
    const amount = cheque > 0 ? cheque : sale.billAmount
    return { cash: 0, bank: 0, cheque: amount, total: amount }
  }
  if (sale.payType === 'split') {
    const total = cash + bank + cheque
    return { cash, bank, cheque, total: total > 0 ? total : sale.billAmount }
  }

  return { cash: 0, bank: 0, cheque: 0, total: sale.billAmount }
}

function getSplitParentSale(
  sales: Sale[],
  opts: {
    collectingCreditId: string | null
    collectingChequeId: string | null
    loadedPendingId: string | null
  },
): Sale | undefined {
  let parentId: string | undefined
  if (opts.collectingCreditId) {
    parentId = sales.find((sale) => sale.id === opts.collectingCreditId)?.parentSplitId
  } else if (opts.collectingChequeId) {
    parentId = sales.find((sale) => sale.id === opts.collectingChequeId)?.parentSplitId
  } else if (opts.loadedPendingId) {
    parentId = sales.find((sale) => sale.id === opts.loadedPendingId)?.parentSplitId
  }
  if (!parentId) return undefined
  return sales.find((sale) => sale.id === parentId)
}

function getPendingBillPayType(bill: Sale): PayType {
  if (bill.pendingPayType === 'credit' || bill.pendingPayType === 'cheque') {
    return bill.pendingPayType
  }
  if (bill.payType === 'credit' || bill.payType === 'cheque') {
    return bill.payType
  }
  if (bill.status === 'pending' && bill.parentSplitId) {
    if ((bill.chequeAmount ?? 0) > 0 && !(bill.creditAmount ?? 0)) return 'cheque'
    if ((bill.creditAmount ?? 0) > 0 && !(bill.chequeAmount ?? 0)) return 'credit'
  }
  return bill.payType ?? 'cash'
}

function findSplitChildPending(
  sales: Sale[],
  parentId: string,
): {
  chequeId: string | null
  creditId: string | null
  chequeAmount: number
  creditAmount: number
} {
  const children = sales.filter(
    (sale) => sale.parentSplitId === parentId && sale.status === 'pending',
  )
  const cheque = children.find((sale) => getPendingBillPayType(sale) === 'cheque')
  const credit = children.find((sale) => getPendingBillPayType(sale) === 'credit')
  return {
    chequeId: cheque?.id ?? null,
    creditId: credit?.id ?? null,
    chequeAmount: cheque?.billAmount ?? 0,
    creditAmount: credit?.billAmount ?? 0,
  }
}

function isChequePendingBill(bill: Sale): boolean {
  return getPendingBillPayType(bill) === 'cheque'
}

function stepListHighlight(current: number, length: number, direction: 'down' | 'up'): number {
  if (length <= 0) return -1
  if (direction === 'down') {
    if (current < 0) return 0
    return Math.min(current + 1, length - 1)
  }
  if (current < 0) return length - 1
  return Math.max(current - 1, 0)
}

function resolveChequeCollectDue(bill: Sale, sales: Sale[]): number {
  const linked = linkedPendingChequeTotal(bill, sales)
  const due = saleCreditBalanceDue(bill, sales)
  if (linked > 0.01 && due > 0.01) return Math.min(linked, due)
  if (linked > 0.01) return linked
  return Math.max(0, due)
}

function openChequeListAmount(bill: Sale, sales: Sale[]): number {
  if (!isChequePendingBill(bill) || bill.status !== 'pending') {
    return Math.max(0, saleCreditBalanceDue(bill, sales))
  }
  const linked = linkedPendingChequeTotal(bill, sales)
  if (linked > 0.01) return linked
  const leg = Math.max(bill.billAmount ?? 0, bill.chequeAmount ?? 0)
  if (leg > 0.01) return leg
  const due = saleCreditBalanceDue(bill, sales)
  return due > 0.01 ? due : 0
}

/** One open cheque row per balance group (linked legs or same original bill). */
function chequePendingGroupKey(bill: Sale): string {
  if (bill.parentSplitId) return `link:${bill.parentSplitId}`
  const gross = bill.originalBillAmount ?? bill.billAmount ?? 0
  const name = (bill.customerName ?? '').trim().toLowerCase()
  return `orphan:${bill.createdAt}:${name}:${gross}`
}

function pickChequePendingListRow(current: Sale, candidate: Sale, sales: Sale[]): Sale {
  const linkId = candidate.parentSplitId ?? current.parentSplitId
  if (linkId) {
    if (candidate.id === linkId && current.id !== linkId) return candidate
    if (current.id === linkId && candidate.id !== linkId) return current
  }
  return openChequeListAmount(candidate, sales) > openChequeListAmount(current, sales)
    ? candidate
    : current
}

function openCreditListAmount(bill: Sale, sales: Sale[]): number {
  if (!isCreditPendingBill(bill) || bill.status !== 'pending') {
    return Math.max(0, saleCreditBalanceDue(bill, sales))
  }
  const linked = linkedPendingCreditTotal(bill, sales)
  if (linked > 0.01) return linked
  const leg = Math.max(bill.billAmount ?? 0, bill.creditAmount ?? 0)
  if (leg > 0.01) return leg
  const due = saleCreditBalanceDue(bill, sales)
  return due > 0.01 ? due : 0
}

function splitPendingSiblingHint(bill: Sale, sales: Sale[]): string | null {
  const legs = saleLinkedPendingLegs(bill, sales)
  if (legs.length < 2) return null
  if (isCreditPendingBill(bill)) {
    const chequeLeg =
      legs.find((row) => isChequePendingBill(row) && row.id !== bill.id) ??
      legs.find((row) => isChequePendingSale(row))
    const amount = chequeLeg ? salePendingLegAmount(chequeLeg) : 0
    if (amount > 0) return `🧾 Cheque ${formatMoney(amount)}`
  }
  if (isChequePendingBill(bill)) {
    const creditLeg =
      legs.find((row) => isCreditPendingBill(row) && row.id !== bill.id) ??
      legs.find((row) => isCreditPendingSale(row))
    const amount = creditLeg ? salePendingLegAmount(creditLeg) : 0
    if (amount > 0) return `💳 Credit ${formatMoney(amount)}`
  }
  return null
}

function isCreditPendingBill(bill: Sale): boolean {
  // Utilities estimate bills belong in the main Pending list (name + total).
  // Permanent "created" documents are never collectable pending rows.
  if (bill.source === 'utilities') {
    if (bill.utilityDocKind === 'created') return false
    return false
  }
  return getPendingBillPayType(bill) === 'credit'
}

function resolveLoadedPendingBill(
  sales: Sale[],
  id: string | null,
): Sale | undefined {
  if (!id) return undefined
  return sales.find((sale) => sale.id === id)
}

type SavedAction = 'collect' | 'pending' | null

function Counter({ active }: { active: boolean }) {
  const routeActive = active
  const { data, pendingBills } = useCashSnapshot(active)
  const {
    recordSale: recordSaleAction,
    updatePendingSale: updatePendingSaleAction,
    collectPendingSale,
    collectCreditPayment,
    collectChequePayment,
    editPaidSalePayment,
    replaceSaleReturns,
    creditCustomerAdvanceFromReturn,
    transferPendingCreditToCheque,
    transferPendingChequeToCredit,
  } = useCashActions()
  const tabData = data
  const tabSales = data.sales
  const tabPendingBills = pendingBills
  const [searchParams, setSearchParams] = useSearchParams()
  const [billStr, setBillStr] = useState('')
  const [giveStr, setGiveStr] = useState('')
  const [paidStr, setPaidStr] = useState('')
  const [cashSplitStr, setCashSplitStr] = useState('')
  const [bankSplitStr, setBankSplitStr] = useState('')
  const [chequeSplitStr, setChequeSplitStr] = useState('')
  const [creditSplitStr, setCreditSplitStr] = useState('')
  const [draftReturns, setDraftReturns] = useState<SaleReturnEntry[]>([])
  const [showReturnModal, setShowReturnModal] = useState(false)
  /** Locked when Return opens so confirm still credits advance even if bill is typed behind the modal. */
  const returnCreditAdvanceSessionRef = useRef(false)
  const returnSessionCustomerRef = useRef('')
  const [useCustomerAdvance, setUseCustomerAdvance] = useState(true)
  const [showAdvanceRefundPrompt, setShowAdvanceRefundPrompt] = useState(false)
  const [showAdvanceCreateModal, setShowAdvanceCreateModal] = useState(false)
  const [roundOffAmount, setRoundOffAmount] = useState<number | null>(null)
  const [roundOtherActive, setRoundOtherActive] = useState(false)
  const [roundCustomStr, setRoundCustomStr] = useState('')
  const [paymentStep, setPaymentStep] = useState(false)
  const [payType, setPayType] = useState<PayType>('cash')
  const [activeField, setActiveField] = useState<ActiveField>('bill')
  const [savedAction, setSavedAction] = useState<SavedAction>(null)
  const [loadedPendingId, setLoadedPendingId] = useState<string | null>(null)
  const [nameSectionFocus, setNameSectionFocus] = useState(false)
  const [customerNameLedgerKey, setCustomerNameLedgerKey] = useState('')
  const [chequeListOpen, setChequeListOpen] = useState(false)
  const [highlightedChequeIndex, setHighlightedChequeIndex] = useState(-1)
  const [chequeListKeyboardNav, setChequeListKeyboardNav] = useState(false)
  const [creditListOpen, setCreditListOpen] = useState(false)
  const [highlightedCreditIndex, setHighlightedCreditIndex] = useState(-1)
  const [creditListKeyboardNav, setCreditListKeyboardNav] = useState(false)
  const {
    value: chequeListSearch,
    setValue: setChequeListSearch,
    deferredValue: deferredChequeListSearch,
  } = useDeferredSearch()
  const {
    value: creditListSearch,
    setValue: setCreditListSearch,
    deferredValue: deferredCreditListSearch,
  } = useDeferredSearch()
  const [collectingCreditId, setCollectingCreditId] = useState<string | null>(null)
  const [collectingChequeId, setCollectingChequeId] = useState<string | null>(null)
  const [creditCollectDue, setCreditCollectDue] = useState(0)
  const [chequeCollectDue, setChequeCollectDue] = useState(0)
  const [splitChequeApprovedAmount, setSplitChequeApprovedAmount] = useState(0)
  const [splitSiblingChequePending, setSplitSiblingChequePending] = useState(0)
  const [splitSiblingCreditPending, setSplitSiblingCreditPending] = useState(0)
  const [splitSiblingCreditPaid, setSplitSiblingCreditPaid] = useState(0)
  const [splitCreditPaidCash, setSplitCreditPaidCash] = useState(0)
  const [splitCreditPaidBank, setSplitCreditPaidBank] = useState(0)
  const [splitCreditPaidCheque, setSplitCreditPaidCheque] = useState(0)
  const [siblingChequePendingId, setSiblingChequePendingId] = useState<string | null>(null)
  const [balanceDueAmount, setBalanceDueAmount] = useState<number | null>(null)
  const [originalBillHint, setOriginalBillHint] = useState<number | null>(null)
  const [pendingSectionFocus, setPendingSectionFocus] = useState(false)
  const [highlightedPendingIndex, setHighlightedPendingIndex] = useState<number | null>(null)
  const customerNameFieldRef = useRef<CounterCustomerNameFieldHandle>(null)
  const salesmanPickerRef = useRef<SalesmanPickerHandle>(null)
  const [salesmanStaffId, setSalesmanStaffId] = useState('')
  const creditExitTimerRef = useRef<number | null>(null)
  const pendingPanelRef = useRef<HTMLElement>(null)
  const wasActiveRef = useRef(false)

  function getCustomerName(): string {
    return customerNameFieldRef.current?.getValue().trim() ?? ''
  }

  const customerNameSuggestions = useMemo(() => {
    const seen = new Map<string, string>()
    for (let i = tabSales.length - 1; i >= 0; i--) {
      const raw = tabSales[i]?.customerName?.trim()
      if (!raw) continue
      const key = raw.toLowerCase()
      if (!seen.has(key)) seen.set(key, raw)
    }
    return Array.from(seen.values())
  }, [tabSales])

  const chequePendingBills = useMemo(() => {
    const open = tabPendingBills
      .filter(isChequePendingBill)
      .filter((bill) => openChequeListAmount(bill, tabSales) > 0.01)
    const byGroup = new Map<string, Sale>()
    for (const bill of open) {
      const key = chequePendingGroupKey(bill)
      const prev = byGroup.get(key)
      byGroup.set(key, prev ? pickChequePendingListRow(prev, bill, tabSales) : bill)
    }
    return Array.from(byGroup.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
  }, [tabPendingBills, tabSales])

  const collectingCreditBill = useMemo(
    () =>
      collectingCreditId
        ? tabSales.find((sale) => sale.id === collectingCreditId)
        : undefined,
    [collectingCreditId, tabSales],
  )
  const collectingChequeBill = useMemo(
    () =>
      collectingChequeId
        ? tabSales.find((sale) => sale.id === collectingChequeId)
        : undefined,
    [collectingChequeId, tabSales],
  )
  const collectingCreditSyncKey = collectingCreditBill
    ? `${collectingCreditBill.updatedAt ?? ''}:${collectingCreditBill.billAmount}`
    : ''
  const collectingChequeSyncKey = collectingChequeBill
    ? `${collectingChequeBill.updatedAt ?? ''}:${collectingChequeBill.billAmount}`
    : ''

  const collectLinkedSalesKey = useMemo(() => {
    if (!collectingCreditId && !collectingChequeId) return ''
    const bill = collectingCreditBill ?? collectingChequeBill
    const parts: string[] = []
    if (!bill) {
      return `orphan:${collectingCreditId ?? ''}:${collectingChequeId ?? ''}`
    }
    const linkId = saleBalanceLinkId(bill) ?? bill.id
    for (const sale of tabSales) {
      if (
        sale.id === linkId ||
        sale.id === bill.id ||
        sale.parentSplitId === linkId ||
        sale.parentSplitId === bill.id
      ) {
        parts.push(
          `${sale.id}:${sale.updatedAt ?? ''}:${sale.billAmount}:${sale.status}:${sale.payType}`,
        )
      }
    }
    parts.sort()
    return parts.join('|')
  }, [
    collectingCreditId,
    collectingChequeId,
    collectingCreditBill,
    collectingChequeBill,
    tabSales,
  ])

  const creditCollectCustomerName = collectingCreditBill
    ? (getSaleCustomerName(collectingCreditBill, data.sales)?.trim() ||
        getCustomerName() ||
        '')
    : ''

  const creditPendingBills = useMemo(() => {
    const open = tabPendingBills
      .filter(isCreditPendingBill)
      .filter((bill) => openCreditListAmount(bill, tabSales) > 0.01)
    const byGroup = new Map<string, Sale>()
    for (const bill of open) {
      const key = bill.parentSplitId
        ? `link:${bill.parentSplitId}`
        : (() => {
            const gross = bill.originalBillAmount ?? bill.billAmount ?? 0
            const name = (bill.customerName ?? '').trim().toLowerCase()
            return `orphan:${bill.createdAt}:${name}:${gross}`
          })()
      const prev = byGroup.get(key)
      if (!prev) {
        byGroup.set(key, bill)
        continue
      }
      const linkId = bill.parentSplitId ?? prev.parentSplitId
      const next =
        linkId && bill.id === linkId && prev.id !== linkId
          ? bill
          : linkId && prev.id === linkId && bill.id !== linkId
            ? prev
            : openCreditListAmount(bill, tabSales) > openCreditListAmount(prev, tabSales)
              ? bill
              : prev
      byGroup.set(key, next)
    }
    return Array.from(byGroup.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
  }, [tabPendingBills, tabSales])

  const filteredChequePendingBills = useMemo(() => {
    const query = deferredChequeListSearch.trim().toLowerCase()
    if (!query) return chequePendingBills
    return chequePendingBills.filter((bill) => {
      const name = getSaleCustomerName(bill, data.sales)?.toLowerCase() ?? ''
      return name.includes(query) || String(bill.billAmount).includes(query)
    })
  }, [chequePendingBills, deferredChequeListSearch, data.sales])

  const filteredCreditPendingBills = useMemo(() => {
    const query = deferredCreditListSearch.trim().toLowerCase()
    if (!query) return creditPendingBills
    return creditPendingBills.filter((bill) => {
      const name = getSaleCustomerName(bill, data.sales)?.toLowerCase() ?? ''
      return name.includes(query) || String(bill.billAmount).includes(query)
    })
  }, [creditPendingBills, deferredCreditListSearch, data.sales])

  useEffect(() => {
    if (!chequeListOpen) setChequeListSearch('')
  }, [chequeListOpen, setChequeListSearch])

  useEffect(() => {
    if (!creditListOpen) setCreditListSearch('')
  }, [creditListOpen, setCreditListSearch])

  useEffect(() => {
    if (!chequeListOpen) return
    setHighlightedChequeIndex(filteredChequePendingBills.length > 0 ? 0 : -1)
  }, [deferredChequeListSearch, chequeListOpen, filteredChequePendingBills.length])

  useEffect(() => {
    if (!creditListOpen) return
    setHighlightedCreditIndex(filteredCreditPendingBills.length > 0 ? 0 : -1)
  }, [deferredCreditListSearch, creditListOpen, filteredCreditPendingBills.length])

  const chequePendingTotal = useMemo(
    () =>
      chequePendingBills.reduce(
        (sum, bill) => sum + openChequeListAmount(bill, tabSales),
        0,
      ),
    [chequePendingBills, tabSales],
  )

  const creditPendingTotal = useMemo(
    () =>
      creditPendingBills.reduce(
        (sum, bill) => sum + openCreditListAmount(bill, tabSales),
        0,
      ),
    [creditPendingBills, tabSales],
  )

  const billPendingBills = useMemo(() => {
    const nonUtility = tabPendingBills.filter(
      (bill) =>
        !isChequePendingBill(bill) &&
        !isCreditPendingBill(bill) &&
        bill.source !== 'utilities',
    )

    // Utilities Save Pending → status pending on the bill itself (shows here).
    // Settled utilities are status paid and never listed.
    const utilityPending = data.sales
      .filter(
        (bill) =>
          bill.source === 'utilities' &&
          bill.status === 'pending' &&
          (bill.utilityDocKind === 'created' ||
            bill.utilityDocKind === 'pending_balance' ||
            !bill.utilityDocKind),
      )
      .map((bill) => {
        if (bill.utilityBillNo != null) return bill
        const parent = bill.parentSplitId
          ? data.sales.find((row) => row.id === bill.parentSplitId)
          : undefined
        return parent?.utilityBillNo != null
          ? { ...bill, utilityBillNo: parent.utilityBillNo }
          : bill
      })
      .slice()
      .sort((a, b) => {
        const an = a.utilityBillNo ?? Number.MAX_SAFE_INTEGER
        const bn = b.utilityBillNo ?? Number.MAX_SAFE_INTEGER
        if (an !== bn) return an - bn
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      })

    return [...utilityPending, ...nonUtility]
  }, [tabPendingBills, data.sales])

  const loadedPendingBill = useMemo(
    () => resolveLoadedPendingBill(tabSales, loadedPendingId),
    [tabSales, loadedPendingId],
  )

  /** Cash/bank/split pending reopened from the list — payment mode can be changed (not credit/cheque collect). */
  const editableLoadedPendingPayType = Boolean(
    loadedPendingId &&
      !collectingCreditId &&
      !collectingChequeId &&
      loadedPendingBill &&
      !isCreditPendingBill(loadedPendingBill) &&
      !isChequePendingBill(loadedPendingBill),
  )

  const balanceOnlyMode =
    balanceDueAmount != null && balanceDueAmount > 0 && !editableLoadedPendingPayType

  useEffect(() => {
    if (!loadedPendingBill) return
    setDraftReturns(loadedPendingBill.returns ? [...loadedPendingBill.returns] : [])
  }, [
    loadedPendingBill?.id,
    loadedPendingBill?.returns?.map((row) => `${row.id}:${row.amount}`).join('|'),
  ])

  const effectiveCollectingChequeId = useMemo((): string | null => {
    if (collectingChequeId) return collectingChequeId
    if (loadedPendingBill && isChequePendingBill(loadedPendingBill)) {
      return loadedPendingBill.id
    }
    return null
  }, [collectingChequeId, loadedPendingBill])

  const effectiveCollectingCreditId = useMemo((): string | null => {
    if (collectingCreditId) return collectingCreditId
    if (loadedPendingBill && isCreditPendingBill(loadedPendingBill)) {
      return loadedPendingBill.id
    }
    return null
  }, [collectingCreditId, loadedPendingBill])

  const activeChequeCollectId = collectingChequeId ?? effectiveCollectingChequeId

  const collectingBalanceBillId =
    collectingCreditId ?? effectiveCollectingCreditId ?? activeChequeCollectId

  const showCreditSession = useMemo(
    () =>
      Boolean(collectingCreditId || effectiveCollectingCreditId) ||
      payType === 'credit' ||
      (payType === 'split' && parseAmount(creditSplitStr) > 0) ||
      (loadedPendingBill != null && isCreditPendingBill(loadedPendingBill)),
    [
      collectingCreditId,
      effectiveCollectingCreditId,
      payType,
      creditSplitStr,
      loadedPendingBill,
    ],
  )

  const showChequeSession = useMemo(
    () =>
      Boolean(effectiveCollectingChequeId) ||
      payType === 'cheque' ||
      (payType === 'split' && parseAmount(chequeSplitStr) > 0) ||
      (loadedPendingBill != null && isChequePendingBill(loadedPendingBill)),
    [effectiveCollectingChequeId, payType, chequeSplitStr, loadedPendingBill],
  )

  // Full ledger rebuild is expensive — only when credit/cheque panels or collect sessions need it.
  // Do NOT tie this to customer-name focus/typing or name suggestions freeze for seconds after save.
  const needsCustomerLedger =
    creditListOpen ||
    chequeListOpen ||
    showCreditSession ||
    showChequeSession
  const customerSummaries = useMemo(
    () => (needsCustomerLedger ? buildCustomerSummaries(tabData) : []),
    [tabData, needsCustomerLedger],
  )

  const [deferredPendingByName, setDeferredPendingByName] = useState(
    () => new Map<string, number>(),
  )
  const [deferredChequePendingByName, setDeferredChequePendingByName] = useState(
    () => new Map<string, number>(),
  )

  useEffect(() => {
    let cancelled = false
    let idleId = 0
    let timerId = 0
    const run = () => {
      if (cancelled) return
      const creditMap = new Map<string, number>()
      const chequeMap = new Map<string, number>()
      for (const summary of buildCustomerSummaries(tabData)) {
        if (summary.totalCreditPending > 0.01) {
          creditMap.set(normalizeCustomerAdvanceKey(summary.name), summary.totalCreditPending)
        }
      }
      for (const summary of buildChequeCustomerSummaries(tabData)) {
        if (summary.totalChequePending > 0.01) {
          chequeMap.set(normalizeCustomerAdvanceKey(summary.name), summary.totalChequePending)
        }
      }
      if (cancelled) return
      startTransition(() => {
        setDeferredPendingByName(creditMap)
        setDeferredChequePendingByName(chequeMap)
      })
    }
    if (typeof requestIdleCallback === 'function') {
      idleId = requestIdleCallback(run, { timeout: 1200 })
    } else {
      timerId = window.setTimeout(run, 0)
    }
    return () => {
      cancelled = true
      if (idleId && typeof cancelIdleCallback === 'function') cancelIdleCallback(idleId)
      if (timerId) window.clearTimeout(timerId)
    }
  }, [tabData])

  const customerPendingByName = useMemo(() => {
    if (!needsCustomerLedger) return deferredPendingByName
    const map = new Map<string, number>()
    for (const summary of customerSummaries) {
      if (summary.totalCreditPending > 0.01) {
        map.set(normalizeCustomerAdvanceKey(summary.name), summary.totalCreditPending)
      }
    }
    return map
  }, [needsCustomerLedger, customerSummaries, deferredPendingByName])

  const customerChequePendingByName = useMemo(() => {
    if (!needsCustomerLedger) return deferredChequePendingByName
    const map = new Map<string, number>()
    for (const summary of buildChequeCustomerSummaries(tabData)) {
      if (summary.totalChequePending > 0.01) {
        map.set(normalizeCustomerAdvanceKey(summary.name), summary.totalChequePending)
      }
    }
    return map
  }, [needsCustomerLedger, tabData, deferredChequePendingByName])

  const creditCollectPayTypes = useMemo(
    (): PayType[] => (collectingCreditId ? CREDIT_COLLECT_PAY_TYPES : COUNTER_PAY_TYPES),
    [collectingCreditId],
  )

  const balanceCollectPayTypes = useMemo((): PayType[] => {
    if (collectingCreditId || effectiveCollectingCreditId) return CREDIT_COLLECT_PAY_TYPES
    if (activeChequeCollectId) return CHEQUE_COLLECT_PAY_TYPES
    return COUNTER_PAY_TYPES
  }, [
    collectingCreditId,
    effectiveCollectingCreditId,
    activeChequeCollectId,
  ])

  const payTypeChipOptions = useMemo((): PayType[] => {
    if (collectingBalanceBillId) return balanceCollectPayTypes
    if (activeChequeCollectId) return CHEQUE_COLLECT_PAY_TYPES
    if (collectingCreditId || effectiveCollectingCreditId) return CREDIT_COLLECT_PAY_TYPES
    return COUNTER_PAY_TYPES
  }, [
    collectingBalanceBillId,
    balanceCollectPayTypes,
    activeChequeCollectId,
    collectingCreditId,
    effectiveCollectingCreditId,
  ])

  const typedBillAmount = parseAmount(billStr)
  const draftReturnTotal = useMemo(
    () => draftReturns.reduce((sum, row) => sum + Math.max(0, row.amount), 0),
    [draftReturns],
  )
  const loadedReturnTotal = loadedPendingBill ? saleReturnTotal(loadedPendingBill) : 0
  const activeReturnTotal = loadedPendingId ? loadedReturnTotal : draftReturnTotal
  const loadedGrossAmount = loadedPendingBill ? saleGrossBillAmount(loadedPendingBill) : 0
  const loadedPendingPaidTotal = loadedPendingBill
    ? saleBillGroupPaidTotal(loadedPendingBill, tabSales)
    : 0
  const loadedHasReturns = activeReturnTotal > 0.01
  const loadedGrossAboveSavedDue =
    loadedPendingBill?.originalBillAmount != null &&
    loadedPendingBill.originalBillAmount > (loadedPendingBill.billAmount ?? 0) + 0.01
  const hasReturnAdjustments = loadedHasReturns || loadedGrossAboveSavedDue
  const loadedHasPartialCollection = loadedPendingPaidTotal > 0.01
  const loadedPendingUsesOpenBalance =
    loadedPendingBill != null &&
    !collectingCreditId &&
    !collectingChequeId &&
    !isCreditPendingBill(loadedPendingBill) &&
    !isChequePendingBill(loadedPendingBill) &&
    (hasReturnAdjustments || loadedHasPartialCollection)
  /** New bill: bill field is gross; deduct returns for pay/credit due. */
  const deductDraftReturns =
    !loadedPendingId && !balanceOnlyMode && draftReturnTotal > 0
  const billAmount = loadedPendingBill
    ? balanceOnlyMode
      ? saleCreditBalanceDue(loadedPendingBill, tabSales)
      : loadedPendingUsesOpenBalance
        ? Math.max(
            0,
            Math.round(
              (typedBillAmount - loadedPendingPaidTotal - activeReturnTotal) * 100,
            ) / 100,
          )
        : typedBillAmount
    : deductDraftReturns
      ? Math.max(0, typedBillAmount - draftReturnTotal)
      : typedBillAmount
  const pendingReturnMeta = useMemo(() => {
    if (balanceOnlyMode && !editableLoadedPendingPayType) return null
    const returns = draftReturns.length > 0 ? draftReturns : undefined
    if (!returns?.length && !hasReturnAdjustments && !deductDraftReturns) return null
    const gross = loadedPendingBill
      ? editableLoadedPendingPayType && !balanceOnlyMode
        ? typedBillAmount
        : loadedGrossAmount > 0
          ? loadedGrossAmount
          : typedBillAmount + activeReturnTotal
      : typedBillAmount
    return {
      gross,
      returns: returns ?? loadedPendingBill?.returns,
    }
  }, [
    balanceOnlyMode,
    editableLoadedPendingPayType,
    draftReturns,
    hasReturnAdjustments,
    deductDraftReturns,
    loadedPendingBill,
    loadedGrossAmount,
    typedBillAmount,
    activeReturnTotal,
  ])

  const salesStaff = useMemo(() => listAssignableSalesStaff(data), [data])

  function recordSale(sale: Parameters<typeof recordSaleAction>[0]) {
    recordSaleAction({
      ...sale,
      staffId: sale.staffId || salesmanStaffId || undefined,
      ...(pendingReturnMeta ? { originalBillAmount: pendingReturnMeta.gross } : {}),
      ...(pendingReturnMeta?.returns?.length ? { returns: pendingReturnMeta.returns } : {}),
    })
  }

  function updatePendingSale(
    id: string,
    sale: Parameters<typeof updatePendingSaleAction>[1],
  ) {
    updatePendingSaleAction(id, {
      ...sale,
      staffId: sale.staffId || salesmanStaffId,
      ...(pendingReturnMeta ? { originalBillAmount: pendingReturnMeta.gross } : {}),
      ...(pendingReturnMeta?.returns?.length ? { returns: pendingReturnMeta.returns } : {}),
    })
  }

  const giveAmount = parseAmount(giveStr)
  const paidAmount = parseAmount(paidStr)
  const cashSplitAmount = parseAmount(cashSplitStr)
  const bankSplitAmount = parseAmount(bankSplitStr)
  const chequeSplitAmount = parseAmount(chequeSplitStr)
  const creditSplitAmount = parseAmount(creditSplitStr)
  const chequeInSplitTotal =
    splitChequeApprovedAmount > 0 ? splitChequeApprovedAmount : chequeSplitAmount
  const customerAdvanceByName = useMemo(() => {
    const map = new Map<string, number>()
    for (const group of buildCustomerAdvanceGroups(data)) {
      if (group.isActive && group.balance > 0.01) {
        map.set(group.key, group.balance)
      }
    }
    return map
  }, [data])

  const customerAdvanceAvailable = useMemo(
    () => customerAdvanceBalance(data, customerNameLedgerKey),
    [data, customerNameLedgerKey],
  )
  /** Advance applies to the gross bill first; round-off is on the remaining payable. */
  const advanceApplyAmount = useMemo(() => {
    if (!useCustomerAdvance || balanceOnlyMode) return 0
    if (
      collectingCreditId ||
      effectiveCollectingCreditId ||
      collectingChequeId ||
      effectiveCollectingChequeId
    ) {
      return 0
    }
    if (!customerNameLedgerKey.trim()) return 0
    if (billAmount <= 0) return 0
    const bal = customerAdvanceBalance(data, customerNameLedgerKey)
    return Math.min(bal, billAmount)
  }, [
    useCustomerAdvance,
    balanceOnlyMode,
    collectingCreditId,
    effectiveCollectingCreditId,
    collectingChequeId,
    effectiveCollectingChequeId,
    customerNameLedgerKey,
    data,
    billAmount,
  ])
  const customerAdvanceDisplayed = useMemo(() => {
    let bal = customerAdvanceAvailable
    if (bal <= 0.01) return null
    if (useCustomerAdvance && advanceApplyAmount > 0) {
      bal = Math.max(0, Math.round((bal - advanceApplyAmount) * 100) / 100)
    }
    return bal > 0.01 ? bal : null
  }, [customerAdvanceAvailable, useCustomerAdvance, advanceApplyAmount])
  const advanceExcessAfterApply = useMemo(() => {
    if (!useCustomerAdvance || !customerNameLedgerKey.trim()) return 0
    return Math.max(
      0,
      Math.round((customerAdvanceAvailable - advanceApplyAmount) * 100) / 100,
    )
  }, [
    useCustomerAdvance,
    customerNameLedgerKey,
    customerAdvanceAvailable,
    advanceApplyAmount,
  ])
  /** Portion of applied advance that will count in Sales on this bill (Add-to-sales OFF). */
  const advanceSalesOnThisBill = useMemo(() => {
    if (!useCustomerAdvance || advanceApplyAmount <= 0.01 || !customerNameLedgerKey.trim()) {
      return 0
    }
    return advanceSalesCountOnApplyAmount(data, customerNameLedgerKey, advanceApplyAmount)
  }, [useCustomerAdvance, advanceApplyAmount, customerNameLedgerKey, data])
  const advanceReturnOnThisBill = useMemo(() => {
    if (!useCustomerAdvance || advanceApplyAmount <= 0.01 || !customerNameLedgerKey.trim()) {
      return 0
    }
    return advanceApplyFromReturnAmount(data, customerNameLedgerKey, advanceApplyAmount)
  }, [useCustomerAdvance, advanceApplyAmount, customerNameLedgerKey, data])
  /** Payable after advance, before round-down. */
  const payableBeforeRound = Math.max(
    0,
    Math.round((billAmount - advanceApplyAmount) * 100) / 100,
  )
  const paymentDueAmount = useMemo(
    () => effectiveCollectTarget(payableBeforeRound, roundOffAmount),
    [payableBeforeRound, roundOffAmount],
  )
  /** Settled bill total after advance + optional round-down of the payable. */
  const billCollectTarget = Math.round((advanceApplyAmount + paymentDueAmount) * 100) / 100
  const dueAmount = paymentDueAmount
  const advanceCoversBill =
    advanceApplyAmount > 0 && paymentDueAmount <= 0.01 && billAmount > 0

  /** Keep advance already credited on the open bill; add any newly applied now. */
  function mergedCustomerAdvanceApplied(newApply: number): number | undefined {
    const priorSale =
      (loadedPendingId
        ? data.sales.find((sale) => sale.id === loadedPendingId)
        : undefined) ??
      (collectingCreditId
        ? data.sales.find((sale) => sale.id === collectingCreditId)
        : undefined) ??
      (effectiveCollectingCreditId
        ? data.sales.find((sale) => sale.id === effectiveCollectingCreditId)
        : undefined) ??
      (collectingChequeId
        ? data.sales.find((sale) => sale.id === collectingChequeId)
        : undefined) ??
      (effectiveCollectingChequeId
        ? data.sales.find((sale) => sale.id === effectiveCollectingChequeId)
        : undefined)
    const prior = priorSale?.customerAdvanceApplied ?? 0
    const total = Math.round((prior + Math.max(0, newApply)) * 100) / 100
    return total > 0.01 ? total : undefined
  }

  const returnGrossDisplay = deductDraftReturns
    ? typedBillAmount
    : balanceOnlyMode && originalBillHint
      ? originalBillHint
      : loadedPendingBill
        ? saleGrossBillAmount(loadedPendingBill)
        : collectingCreditBill
          ? saleGrossBillAmount(collectingCreditBill)
          : typedBillAmount
  const returnTotalDisplay = loadedPendingBill
    ? Math.max(saleReturnTotal(loadedPendingBill), draftReturnTotal)
    : collectingCreditBill
      ? saleReturnTotal(collectingCreditBill)
      : draftReturnTotal
  const paidSoFarDisplay = (() => {
    const bill = collectingCreditBill ?? loadedPendingBill
    if (!bill) return 0
    return saleBillGroupPaidTotal(bill, tabSales)
  })()
  /** Remaining due after collections + returns (what to collect now). */
  const balanceToPayDisplay = balanceOnlyMode
    ? (() => {
        const bill = collectingCreditBill ?? loadedPendingBill
        if (bill) {
          const due = saleCreditBalanceDue(bill, tabSales)
          if (roundOffAmount != null && roundOffAmount > 0) {
            return Math.min(roundOffAmount, due)
          }
          return due
        }
        return collectingCreditId || effectiveCollectingCreditId
          ? creditCollectDue > 0
            ? creditCollectDue
            : balanceDueAmount ?? billAmount
          : collectingChequeId || effectiveCollectingChequeId
            ? chequeCollectDue > 0
              ? chequeCollectDue
              : balanceDueAmount ?? billAmount
            : balanceDueAmount ?? billAmount
      })()
    : hasReturnAdjustments && loadedPendingBill
      ? saleCreditBalanceDue(loadedPendingBill, tabSales)
      : Math.max(0, dueAmount)
  const showBalanceBreakdown =
    paidSoFarDisplay > 0 ||
    returnTotalDisplay > 0 ||
    hasReturnAdjustments ||
    (balanceOnlyMode &&
      (paidSoFarDisplay > 0 ||
        returnTotalDisplay > 0 ||
        (returnGrossDisplay > 0 && returnGrossDisplay !== balanceToPayDisplay)))
  const returnCreditsToAdvance = useMemo(() => {
    if (!customerNameLedgerKey.trim()) return false
    if (loadedPendingId || balanceOnlyMode) return false
    if (
      collectingCreditId ||
      effectiveCollectingCreditId ||
      collectingChequeId ||
      effectiveCollectingChequeId
    ) {
      return false
    }
    return typedBillAmount <= 0
  }, [
    customerNameLedgerKey,
    loadedPendingId,
    balanceOnlyMode,
    collectingCreditId,
    effectiveCollectingCreditId,
    collectingChequeId,
    effectiveCollectingChequeId,
    typedBillAmount,
  ])

  const canOpenReturn =
    typedBillAmount > 0 ||
    balanceOnlyMode ||
    (loadedPendingBill?.billAmount ?? 0) > 0 ||
    returnCreditsToAdvance

  const creditCollectLayout = Boolean(collectingCreditId || effectiveCollectingCreditId)
  const chequeCollectLayout = Boolean(activeChequeCollectId)
  const showFullSplitGrid = payType === 'split'
  const creditCollectCashMode = creditCollectLayout && payType === 'cash'
  const creditCollectBankMode = creditCollectLayout && payType === 'bank'
  const creditCollectChequeMode = creditCollectLayout && payType === 'cheque'
  const creditCollectCreditMode = creditCollectLayout && payType === 'credit'

  /** Cheque pending bill → move amount back to credit (mirror of credit + Cheque chip). */
  const chequeCollectCreditMode =
    Boolean(activeChequeCollectId) && payType === 'credit'
  const isChequeCollectSplit =
    Boolean(activeChequeCollectId) && payType === 'split' && !chequeCollectCreditMode
  const chequeCollectCashMode = chequeCollectLayout && payType === 'cash'
  const chequeCollectBankMode = chequeCollectLayout && payType === 'bank'
  const chequeCollectChequeMode = chequeCollectLayout && payType === 'cheque'

  const customerPaidNumpadEditable =
    creditCollectLayout ||
    chequeCollectLayout ||
    (Boolean(collectingBalanceBillId) && (payType === 'bank' || payType === 'cheque'))

  const customerPaidRoundOtherMode =
    roundOtherActive && payType !== 'split' && !customerPaidNumpadEditable
  const showCustomerPaidAmountEntry =
    customerPaidNumpadEditable || customerPaidRoundOtherMode

  const chequeSplitCountsCredit = false

  const showSplitCashGive = showFullSplitGrid && cashSplitAmount > 0

  const hideChequeSplitGive = false

  const creditCollectDueAmount =
    creditCollectDue > 0 ? creditCollectDue : balanceDueAmount ?? 0

  const chequeCollectDueAmount =
    chequeCollectDue > 0 ? chequeCollectDue : balanceDueAmount ?? 0

  useEffect(() => {
    if (customerAdvanceAvailable > 0) {
      setUseCustomerAdvance(true)
    }
  }, [customerNameLedgerKey, customerAdvanceAvailable])

  /** Drop orphan draft returns when the customer changes (avoids prior return sticking on the next bill). */
  useEffect(() => {
    if (loadedPendingId || showReturnModal) return
    setDraftReturns((prev) => (prev.length > 0 ? [] : prev))
  }, [customerNameLedgerKey])

  useEffect(() => {
    if (roundOffAmount == null) return
    const cap =
      collectingCreditId
        ? creditCollectDueAmount
        : collectingChequeId
          ? chequeCollectDueAmount
          : payableBeforeRound
    if (roundOffAmount > cap + 0.01) {
      setRoundOffAmount(null)
      setRoundCustomStr('')
      setRoundOtherActive(false)
    }
  }, [
    billAmount,
    payableBeforeRound,
    roundOffAmount,
    collectingCreditId,
    collectingChequeId,
    creditCollectDueAmount,
    chequeCollectDueAmount,
  ])

  useEffect(() => {
    // While editing the bill, never leave a stale tender amount in Customer Give
    // (e.g. advance briefly covering a partial bill like ₹100 while typing ₹1000).
    if (activeField === 'bill') setGiveStr('')
  }, [billAmount, activeField])

  useEffect(() => {
    if (!paymentStep || balanceOnlyMode) return
    if (roundOtherActive) return
    if (
      collectingCreditId ||
      effectiveCollectingCreditId ||
      collectingChequeId ||
      effectiveCollectingChequeId
    ) {
      return
    }
    if (payType === 'split') return
    // Net payable after advance — Customer Paid only. Never auto-fill Customer Give.
    if (paymentDueAmount > 0) {
      setPaidStr(String(paymentDueAmount))
    } else if (advanceApplyAmount > 0) {
      setPaidStr('')
    }
  }, [
    useCustomerAdvance,
    advanceApplyAmount,
    paymentDueAmount,
    paymentStep,
    balanceOnlyMode,
    payType,
    collectingCreditId,
    effectiveCollectingCreditId,
    collectingChequeId,
    effectiveCollectingChequeId,
    roundOffAmount,
    roundOtherActive,
  ])

  const splitTotal =
    payType === 'split'
      ? collectingCreditId || effectiveCollectingCreditId
        ? roundOffAmount ?? creditCollectDueAmount
        : activeChequeCollectId
          ? roundOffAmount ?? chequeCollectDueAmount
          : paidAmount > 0
            ? paidAmount
            : dueAmount
      : 0

  const creditCollectDisplayAmount = useMemo(() => {
    if (!collectingCreditId && !effectiveCollectingCreditId) return 0
    return Math.max(
      0,
      splitTotal - cashSplitAmount - bankSplitAmount - chequeSplitAmount,
    )
  }, [
    collectingCreditId,
    effectiveCollectingCreditId,
    splitTotal,
    cashSplitAmount,
    bankSplitAmount,
    chequeSplitAmount,
  ])

  const chequeCollectRemainingAmount = useMemo(() => {
    if (!collectingChequeId || chequeCollectCreditMode) return 0
    if (payType === 'split') {
      return Math.max(
        0,
        chequeCollectDueAmount -
          cashSplitAmount -
          bankSplitAmount -
          chequeSplitAmount -
          creditSplitAmount,
      )
    }
    if (payType === 'cash' || payType === 'bank' || payType === 'cheque') {
      return Math.max(0, chequeCollectDueAmount - paidAmount)
    }
    return 0
  }, [
    collectingChequeId,
    chequeCollectCreditMode,
    payType,
    chequeCollectDueAmount,
    cashSplitAmount,
    bankSplitAmount,
    chequeSplitAmount,
    creditSplitAmount,
    paidAmount,
  ])

  const chequeCollectCreditRemainder = useMemo(() => {
    if (!collectingChequeId || payType !== 'credit') return 0
    return Math.max(0, chequeCollectDueAmount - paidAmount)
  }, [collectingChequeId, payType, chequeCollectDueAmount, paidAmount])

  const loadedChequeChildOfSplit = useMemo(() => {
    if (!loadedPendingBill || !isChequePendingBill(loadedPendingBill)) return false
    if (!loadedPendingBill.parentSplitId) return false
    const parent = tabSales.find((sale) => sale.id === loadedPendingBill.parentSplitId)
    return Boolean(parent)
  }, [loadedPendingBill, tabSales])

  const isLoadedChequeSplitCollect =
    payType === 'split' &&
    balanceOnlyMode &&
    loadedPendingId != null &&
    !collectingCreditId &&
    Boolean(effectiveCollectingChequeId) &&
    loadedChequeChildOfSplit &&
    !chequeCollectCreditMode

  const splitParentSale = useMemo(
    () =>
      getSplitParentSale(tabSales, {
        collectingCreditId,
        collectingChequeId,
        loadedPendingId,
      }),
    [tabSales, collectingCreditId, collectingChequeId, loadedPendingId],
  )

  const splitParentPriorBreakdown = useMemo(
    () =>
      getPaidSaleBreakdown(
        splitParentSale?.status === 'paid' ? splitParentSale : undefined,
      ),
    [splitParentSale],
  )

  const splitParentPriorPaid = splitParentPriorBreakdown.total
  const splitParentCashPrior = splitParentPriorBreakdown.cash

  const splitOriginCollect =
    Boolean(originalBillHint) &&
    (collectingCreditId ||
      collectingChequeId ||
      isLoadedChequeSplitCollect ||
      (loadedPendingId != null && balanceOnlyMode))

  const showSplitPaidTotal = showFullSplitGrid

  const splitDueDenominator =
    splitTotal > 0
      ? splitTotal
      : collectingCreditId
        ? creditCollectDueAmount
        : collectingChequeId
          ? chequeCollectDueAmount
          : dueAmount

  const splitFieldLocked = (() => {
    const unlocked = { cash: false, bank: false, credit: false, cheque: false }

    if (collectingCreditId && payType !== 'split') {
      return {
        cash: payType !== 'cash',
        bank: payType !== 'bank',
        credit: true,
        cheque: payType !== 'cheque',
      }
    }

    if (activeChequeCollectId && payType !== 'split') {
      return {
        cash: payType !== 'cash',
        bank: payType !== 'bank',
        credit: true,
        cheque: payType !== 'cheque',
      }
    }

    if (isChequeCollectSplit) {
      return {
        cash: false,
        bank: false,
        credit: false,
        cheque: false,
      }
    }

    const balanceChequeCollect =
      balanceOnlyMode &&
      payType === 'split' &&
      (splitChequeApprovedAmount > 0 ||
        splitSiblingCreditPending > 0 ||
        isLoadedChequeSplitCollect)
    if (
      payType !== 'split' ||
      (!collectingCreditId &&
        !collectingChequeId &&
        !isChequeCollectSplit &&
        !balanceChequeCollect)
    ) {
      return unlocked
    }

    const total = splitTotal
    const cashCovers = total > 0 && cashSplitAmount >= total
    const bankCovers = total > 0 && bankSplitAmount >= total
    const chequeCovers = total > 0 && chequeSplitAmount >= total

    return {
      cash:
        bankCovers ||
        chequeCovers ||
        (splitCreditPaidCash > 0 && cashSplitAmount <= 0 && !collectingCreditId),
      bank:
        cashCovers ||
        chequeCovers ||
        (splitCreditPaidBank > 0 && bankSplitAmount <= 0 && !collectingCreditId),
      credit:
        Boolean(collectingCreditId) ||
        (Boolean(collectingChequeId) && chequeCollectCreditMode) ||
        splitSiblingCreditPending > 0 ||
        splitSiblingCreditPaid > 0,
      cheque:
        cashCovers ||
        bankCovers ||
        splitChequeApprovedAmount > 0 ||
        (splitCreditPaidCheque > 0 &&
          chequeSplitAmount <= 0 &&
          splitChequeApprovedAmount <= 0 &&
          splitSiblingChequePending <= 0),
    }
  })()

  function isSplitFieldLocked(field: ActiveField): boolean {
    if (field === 'cashSplit') return splitFieldLocked.cash
    if (field === 'bankSplit') return splitFieldLocked.bank
    if (field === 'creditSplit') return splitFieldLocked.credit
    if (field === 'chequeSplit') return splitFieldLocked.cheque
    return false
  }

  function nextUnlockedSplitField(current: ActiveField): ActiveField {
    const order: ActiveField[] = ['cashSplit', 'bankSplit', 'chequeSplit', 'creditSplit']
    const idx = order.indexOf(current)
    if (idx < 0) return 'cashSplit'
    for (let step = 1; step <= order.length; step++) {
      const next = order[(idx + step) % order.length]
      if (!isSplitFieldLocked(next)) return next
    }
    return current
  }

  const splitPaidActive =
    cashSplitAmount + bankSplitAmount + chequeSplitAmount

  const splitChequeCounted =
    splitChequeApprovedAmount > 0
      ? splitChequeApprovedAmount
      : Math.max(chequeSplitAmount, splitSiblingChequePending)

  const splitCreditCounted = Math.max(creditSplitAmount, splitSiblingCreditPending)

  const splitPaidTotal =
    collectingCreditId || (activeChequeCollectId && chequeCollectCreditMode)
      ? splitPaidActive
      : isChequeCollectSplit
        ? cashSplitAmount +
          bankSplitAmount +
          creditSplitAmount +
          chequeSplitAmount
        : cashSplitAmount +
          bankSplitAmount +
          splitChequeCounted +
          splitCreditCounted

  const splitPaidTotalDisplay = (() => {
    if (showFullSplitGrid) {
      if (chequeSplitCountsCredit) {
        const total = splitPaidActive + creditSplitAmount
        return total > 0 ? total : 0
      }
      if (splitPaidTotal > 0) return splitPaidTotal
      if (collectingCreditId) return splitTotal
      if (balanceOnlyMode && payType === 'split') return 0
      return splitTotal > 0 ? splitTotal : 0
    }
    if (collectingCreditId) {
      return paidAmount > 0 ? paidAmount : 0
    }
    if (collectingChequeId) {
      return paidAmount > 0 ? paidAmount : 0
    }
    if (splitOriginCollect && (collectingCreditId || collectingChequeId)) {
      return paidAmount > 0 ? paidAmount : 0
    }
    if (isLoadedChequeSplitCollect) {
      if (splitPaidActive > 0) return splitPaidActive
      return splitTotal > 0 ? splitTotal : 0
    }
    return 0
  })()

  const showPriorChequeInPaidTotal =
    splitChequeApprovedAmount > 0 &&
    !collectingCreditId &&
    (isLoadedChequeSplitCollect ||
      splitOriginCollect ||
      creditSplitAmount > 0 ||
      cashSplitAmount > 0 ||
      bankSplitAmount > 0)

  const showPendingChequeInPaidTotal =
    splitSiblingChequePending > 0 &&
    !collectingCreditId &&
    splitOriginCollect

  const showPendingCreditInPaidTotal =
    splitSiblingCreditPending > 0 && loadedPendingId != null

  const showPaidCreditInPaidTotal =
    splitSiblingCreditPaid > 0 &&
    (isLoadedChequeSplitCollect ||
      splitOriginCollect ||
      splitCreditPaidCash > 0 ||
      splitCreditPaidBank > 0 ||
      splitCreditPaidCheque > 0)

  const showParentPriorPaidInPaidTotal =
    splitParentPriorPaid > 0 &&
    (collectingCreditId ||
      collectingChequeId ||
      isLoadedChequeSplitCollect ||
      splitOriginCollect)

  const showSplitDueHint =
    showSplitPaidTotal &&
    (splitDueDenominator > 0 || (originalBillHint ?? 0) > 0) &&
    (collectingCreditId ||
      collectingChequeId ||
      balanceOnlyMode ||
      splitOriginCollect ||
      showPriorChequeInPaidTotal ||
      showPendingChequeInPaidTotal ||
      showPendingCreditInPaidTotal ||
      showPaidCreditInPaidTotal ||
      showParentPriorPaidInPaidTotal)

  const splitPaidTotalBill =
    collectingCreditId || effectiveCollectingCreditId
      ? showFullSplitGrid
        ? originalBillHint ?? creditCollectDueAmount
        : creditCollectDueAmount
      : activeChequeCollectId
        ? showFullSplitGrid
          ? originalBillHint ?? chequeCollectDueAmount
          : chequeCollectDueAmount
        : originalBillHint && originalBillHint > splitDueDenominator
          ? originalBillHint
          : splitDueDenominator

  const paidForReturn =
    payType === 'split'
      ? cashSplitAmount
      : paymentStep
        ? paidAmount
        : balanceOnlyMode
          ? dueAmount
          : paymentDueAmount

  const splitShortfall =
    showFullSplitGrid && splitTotal > 0 && splitPaidTotal > 0 && splitPaidTotal < splitTotal
      ? splitTotal - splitPaidTotal
      : 0

  const splitExcess =
    showFullSplitGrid && splitTotal > 0 && splitPaidTotal > splitTotal
      ? splitPaidTotal - splitTotal
      : 0

  const splitCashChange =
    showSplitCashGive && giveAmount >= cashSplitAmount ? giveAmount - cashSplitAmount : 0

  const splitCashNeedMore =
    showSplitCashGive && giveAmount > 0 && giveAmount < cashSplitAmount

  const splitCashShortfall = splitCashNeedMore ? cashSplitAmount - giveAmount : 0

  const changeAmount =
    payType === 'cash'
      ? Math.max(0, giveAmount - paidForReturn)
      : showSplitCashGive
        ? splitCashChange
        : payType === 'bank' || payType === 'split' || payType === 'cheque' || payType === 'credit'
          ? 0
          : Math.max(0, giveAmount - paidForReturn)

  const needMore =
    (payType === 'cash' &&
      giveAmount > 0 &&
      paidForReturn > 0 &&
      giveAmount < paidForReturn) ||
    splitCashNeedMore

  const shortfallAmount = splitCashNeedMore
    ? splitCashShortfall
    : needMore
      ? paidForReturn - giveAmount
      : 0

  const showReturnLive =
    showFullSplitGrid
      ? splitTotal > 0 &&
        (splitPaidTotal > 0 ||
          cashSplitAmount > 0 ||
          bankSplitAmount > 0 ||
          chequeSplitAmount > 0 ||
          creditSplitAmount > 0 ||
          splitSiblingChequePending > 0 ||
          splitSiblingCreditPending > 0 ||
          (showSplitCashGive && giveAmount > 0))
      : (activeChequeCollectId ||
          collectingCreditId ||
          effectiveCollectingCreditId) &&
          (payType === 'bank' ||
            payType === 'cheque' ||
            payType === 'credit' ||
            payType === 'cash')
        ? paidAmount > 0 || (payType === 'cash' && giveAmount > 0)
        : payType === 'cash' && giveAmount > 0 && paidForReturn > 0

  const returnDisplay = (() => {
    if (showFullSplitGrid) {
      if (splitCashNeedMore) return `+${formatMoney(splitCashShortfall)}`
      if (splitCashChange > 0) return formatMoney(splitCashChange)
      if (splitTotal <= 0 || splitPaidTotal <= 0) return '—'
      if (splitShortfall > 0) return `+${formatMoney(splitShortfall)}`
      if (splitExcess > 0) return formatMoney(splitExcess)
      return '—'
    }
    if (
      activeChequeCollectId ||
      collectingCreditId ||
      effectiveCollectingCreditId
    ) {
      if (payType === 'cash') {
        if (needMore) return `+${formatMoney(shortfallAmount)}`
        if (paidAmount > 0 && giveAmount >= paidAmount && changeAmount > 0) {
          return formatMoney(changeAmount)
        }
        const rem = Math.max(0, chequeCollectDueAmount - paidAmount)
        if (activeChequeCollectId && rem > 0.01) return `+${formatMoney(rem)}`
        return '—'
      }
      if (payType === 'bank' || payType === 'cheque' || payType === 'credit') {
        const due = activeChequeCollectId
          ? chequeCollectDueAmount
          : creditCollectDueAmount
        const rem = Math.max(0, due - paidAmount)
        if (rem > 0.01) return `+${formatMoney(rem)}`
        return '—'
      }
    }
    if (payType === 'bank' || payType === 'cheque' || payType === 'credit') return '—'
    if (needMore) return `+${formatMoney(shortfallAmount)}`
    if (showReturnLive && changeAmount > 0) return formatMoney(changeAmount)
    return '—'
  })()

  const hasCollectDue =
    collectingCreditId || effectiveCollectingCreditId
      ? creditCollectDueAmount > 0
      : activeChequeCollectId
        ? chequeCollectDueAmount > 0
        : billAmount > 0

  const isValid =
    hasCollectDue &&
    (advanceCoversBill ||
    (collectingCreditId || effectiveCollectingCreditId
      ? payType === 'split'
        ? (cashSplitAmount > 0 || bankSplitAmount > 0 || chequeSplitAmount > 0) &&
          (cashSplitAmount === 0 || giveAmount === 0 || giveAmount >= cashSplitAmount)
        : payType === 'cash'
          ? paymentStep &&
            paidAmount > 0 &&
            (giveAmount === 0 || giveAmount >= paidAmount)
          : payType === 'bank' || payType === 'cheque'
            ? paymentStep && paidAmount > 0
            : false
      : activeChequeCollectId
        ? payType === 'split'
          ? (() => {
              const collected =
                cashSplitAmount +
                bankSplitAmount +
                creditSplitAmount +
                chequeSplitAmount
              if (collected <= 0 || collected > chequeCollectDueAmount + 0.01) {
                return false
              }
              if (cashSplitAmount > 0 && giveAmount > 0 && giveAmount < cashSplitAmount) {
                return false
              }
              return true
            })()
          : payType === 'credit'
            ? false
          : payType === 'cash'
            ? paymentStep && paidAmount > 0 && giveAmount >= paidAmount
            : payType === 'bank' || payType === 'cheque'
              ? paymentStep && paidAmount > 0
              : false
      : payType === 'bank' || payType === 'cheque'
        ? advanceCoversBill || (paymentStep && paidAmount > 0)
        : payType === 'credit'
          ? false
          : payType === 'cash'
            ? advanceCoversBill ||
              (paymentStep && paidAmount > 0 && giveAmount >= paidAmount)
            : payType === 'split'
              ? splitTotal > 0 &&
                splitPaidTotal === splitTotal &&
                cashSplitAmount >= 0 &&
                bankSplitAmount >= 0 &&
                chequeSplitAmount >= 0 &&
                creditSplitAmount >= 0 &&
                (cashSplitAmount > 0 ||
                  bankSplitAmount > 0 ||
                  chequeSplitAmount > 0 ||
                  creditSplitAmount > 0) &&
                (cashSplitAmount === 0 || giveAmount === 0 || giveAmount >= cashSplitAmount)
              : false))

  const isCreditToChequePendingAction =
    (Boolean(collectingCreditId || effectiveCollectingCreditId) && payType === 'cheque') ||
    (Boolean(
      loadedPendingBill &&
        isCreditPendingBill(loadedPendingBill) &&
        !collectingChequeId &&
        !collectingCreditId,
    ) &&
      payType === 'cheque')
  const isChequeToCreditPendingAction = Boolean(
    activeChequeCollectId && chequeCollectCreditMode,
  )

  const canSavePending =
    savedAction === null &&
    (isCreditToChequePendingAction
      ? paidAmount > 0
      : isChequeToCreditPendingAction
        ? paidAmount > 0
        : // Allow pending even when advance fully covers the collectable due.
          billAmount > 0)
  const isSaving = savedAction !== null

  const splitHasCredit = payType === 'split' && creditSplitAmount > 0
  const splitHasNewChequePending = payType === 'split' && chequeSplitAmount > 0
  const splitHasChequePending = splitHasNewChequePending
  const splitHasChequeApproved = payType === 'split' && splitChequeApprovedAmount > 0
  const splitHasCheque = splitHasNewChequePending || splitHasChequeApproved
  const splitHasBoth = splitHasCredit && splitHasNewChequePending
  const splitHasExtras =
    (splitHasCredit || splitHasCheque) &&
    (!collectingBalanceBillId || isChequeCollectSplit)
  const isSplitComplete = payType === 'split' && isValid

  const canSendSplitCreditPending =
    splitHasCredit &&
    !splitHasBoth &&
    (billAmount > 0 ||
      creditCollectDueAmount > 0 ||
      chequeCollectDueAmount > 0) &&
    savedAction === null
  const canSendSplitChequePending =
    splitHasChequePending && !splitHasBoth && billAmount > 0 && savedAction === null
  const canSendSplitBothPending =
    splitHasBoth && billAmount > 0 && savedAction === null

  const canSplitChequeApprove =
    savedAction === null &&
    payType === 'split' &&
    chequeSplitAmount > 0 &&
    !chequeCollectCreditMode &&
    !isChequeCollectSplit &&
    (Boolean(collectingChequeId)
      ? chequeSplitAmount <= chequeCollectDueAmount + 0.01 &&
        (cashSplitAmount === 0 || giveAmount === 0 || giveAmount >= cashSplitAmount)
      : splitHasChequePending &&
        (isSplitComplete ||
          (isLoadedChequeSplitCollect &&
            cashSplitAmount + bankSplitAmount + chequeSplitAmount === splitTotal)))

  const canApproveSiblingCheque =
    Boolean(collectingCreditId) &&
    payType === 'split' &&
    splitSiblingChequePending > 0 &&
    siblingChequePendingId != null &&
    savedAction === null

  const creditCollectExtraButtons =
    (canApproveSiblingCheque ? 1 : 0) +
    (collectingCreditId && payType === 'split' && splitHasChequePending ? 1 : 0)

  const chequeCollectExtraButtons = isChequeCollectSplit && splitHasCredit ? 1 : 0

  function pendingSaveButtonText(): string {
    if (savedAction === 'pending') {
      if (isCreditToChequePendingAction) return '✓ Cheque Pending'
      if (isChequeToCreditPendingAction) return '✓ Credit Pending'
      return '✓ Saved'
    }
    if (isCreditToChequePendingAction) return 'Cheque\nPending'
    if (isChequeToCreditPendingAction) return 'Credit\nPending'
    if (payType === 'cheque') {
      return loadedPendingId ? 'Update\nCheque' : 'Cheque\nPending'
    }
    if (payType === 'credit') {
      return loadedPendingId ? 'Update\nCredit' : 'Credit\nPending'
    }
    return loadedPendingId ? 'Update\nBill' : 'Bill\nPending'
  }
  const actionsLayoutClass = collectingCreditId
    ? creditCollectExtraButtons > 0
      ? 'counter-actions--split'
      : 'counter-actions--3'
    : collectingChequeId
      ? splitHasExtras || chequeCollectExtraButtons > 0
        ? 'counter-actions--split'
        : 'counter-actions--3'
      : splitHasExtras
        ? 'counter-actions--split'
        : 'counter-actions--3'

  const creditCollectRemaining =
    collectingCreditId && creditCollectDisplayAmount > 0
      ? creditCollectDisplayAmount
      : collectingChequeId && chequeCollectCreditMode && chequeCollectCreditRemainder > 0
        ? chequeCollectCreditRemainder
        : undefined

  const cashShowsCreditPaid =
    splitCreditPaidCash > 0 && cashSplitAmount <= 0 && !collectingCreditId
  const bankShowsCreditPaid =
    splitCreditPaidBank > 0 && bankSplitAmount <= 0 && !collectingCreditId
  const chequeShowsCreditPaid =
    splitCreditPaidCheque > 0 &&
    chequeSplitAmount <= 0 &&
    splitChequeApprovedAmount <= 0 &&
    splitSiblingChequePending <= 0

  const roundBaseAmount =
    collectingCreditId
      ? creditCollectDueAmount
      : collectingChequeId
        ? chequeCollectDueAmount
        : payableBeforeRound

  const billRoundOptions = useMemo(
    () => getBillRoundOptions(roundBaseAmount),
    [roundBaseAmount],
  )
  const showRoundChips = roundBaseAmount > 0

  function reconcileSplitCreditToCollectTarget(target: number) {
    if (collectingCreditId || (collectingChequeId && chequeCollectCreditMode)) {
      const cash = parseAmount(cashSplitStr)
      const bank = parseAmount(bankSplitStr)
      const cheque = chequeSplitAmount
      setCreditSplitStr(formatSplitPart(Math.max(0, target - cash - bank - cheque)))
      return
    }
    if (isSplitFieldLocked('creditSplit')) return
    const cash = parseAmount(cashSplitStr)
    const bank = parseAmount(bankSplitStr)
    const chequeCounted =
      splitChequeApprovedAmount > 0 ? splitChequeApprovedAmount : parseAmount(chequeSplitStr)
    if (splitSiblingCreditPending > 0) {
      pinSiblingCreditPending()
      return
    }
    if (parseAmount(creditSplitStr) > 0) {
      setCreditSplitStr(formatSplitPart(Math.max(0, target - cash - bank - chequeCounted)))
    }
  }

  function syncCollectTargetAfterRound(target: number) {
    if (payType === 'split') {
      setPaidStr(String(target))
      if (cashSplitStr) applySplitCash(cashSplitStr, target)
      else if (bankSplitStr) applySplitBank(bankSplitStr, target)
      else if (chequeSplitStr) applySplitCheque(chequeSplitStr, target)
      else if (collectingCreditId || (collectingChequeId && chequeCollectCreditMode)) {
        reconcileSplitCreditToCollectTarget(target)
      } else if (creditSplitStr) applySplitCredit(creditSplitStr, target)
      else openSplitMode()
      reconcileSplitCreditToCollectTarget(target)
    } else if (paymentStep) setPaidStr(String(target))
    else if (needsGive(payType)) setActiveField('give')
    else openPaymentStep()
  }

  function clearRoundDown() {
    setRoundOffAmount(null)
    setRoundOtherActive(false)
    setRoundCustomStr('')
    if (roundBaseAmount > 0) syncCollectTargetAfterRound(roundBaseAmount)
    else if (paymentStep) setPaidStr('')
  }

  function toggleRoundCollectAmount(amt: number) {
    if (!roundOtherActive && roundOffAmount === amt) {
      clearRoundDown()
      focusAfterStandardPayment()
      return
    }
    applyRoundCollectAmount(amt)
  }

  function applyRoundCollectAmount(amt: number) {
    if (amt <= 0 || amt > roundBaseAmount) return
    setRoundOffAmount(amt)
    setRoundOtherActive(false)
    setRoundCustomStr('')
    syncCollectTargetAfterRound(amt)
  }

  function applyCustomRoundAmount() {
    const amt = parseAmount(roundCustomStr)
    if (amt <= 0 || amt > roundBaseAmount) return
    applyRoundCollectAmount(amt)
    if (payType === 'split') setActiveField('cashSplit')
    else if (needsGive(payType)) setActiveField('give')
    else setActiveField('bill')
  }

  function focusAfterStandardPayment() {
    if (needsGive(payType)) setActiveField('give')
    else setActiveField('bill')
  }

  const customerPaidPreview =
    payType === 'split'
      ? splitPaidTotal > 0
        ? formatMoney(splitPaidTotal)
        : splitTotal > 0
          ? formatMoney(splitTotal)
          : '—'
      : paymentStep && paidAmount > 0
        ? formatMoney(paidAmount)
        : loadedPendingPaidTotal > 0 && loadedPendingId
          ? formatMoney(loadedPendingPaidTotal)
          : '—'

  function pinSiblingCreditPending() {
    if (splitSiblingCreditPending > 0) {
      setCreditSplitStr(formatSplitPart(splitSiblingCreditPending))
    }
  }

  function applySplitCash(nextCashStr: string, totalOverride?: number) {
    const total = totalOverride ?? splitTotal

    if (isLoadedChequeSplitCollect) {
      if (nextCashStr === '') {
        setCashSplitStr('')
        pinSiblingCreditPending()
        return
      }
      const cash = Math.min(parseAmount(nextCashStr), total)
      setCashSplitStr(formatSplitPart(cash))
      let bank = parseAmount(bankSplitStr)
      let cheque = chequeSplitAmount
      const room = Math.max(0, total - cash)
      if (cheque > 0) {
        cheque = Math.min(cheque, room)
        setChequeSplitStr(formatSplitPart(cheque))
        bank = Math.min(bank, Math.max(0, room - cheque))
        setBankSplitStr(formatSplitPart(bank))
      } else if (bank > 0) {
        bank = Math.min(bank, room)
        setBankSplitStr(formatSplitPart(bank))
        setChequeSplitStr(formatSplitPart(Math.max(0, total - cash - bank)))
      } else {
        setChequeSplitStr(formatSplitPart(Math.max(0, room)))
      }
      pinSiblingCreditPending()
      return
    }

    if (isChequeCollectSplit) {
      if (nextCashStr === '') {
        setCashSplitStr('')
        return
      }
      const cash = Math.min(parseAmount(nextCashStr), total)
      setCashSplitStr(formatSplitPart(cash))
      let bank = parseAmount(bankSplitStr)
      let credit = creditSplitAmount
      const room = Math.max(0, total - cash)
      if (credit > 0) {
        credit = Math.min(credit, room)
        setCreditSplitStr(formatSplitPart(credit))
        bank = Math.min(bank, Math.max(0, room - credit))
        setBankSplitStr(formatSplitPart(bank))
      } else if (bank > 0) {
        bank = Math.min(bank, room)
        setBankSplitStr(formatSplitPart(bank))
      }
      return
    }

    if (collectingCreditId) {
      if (nextCashStr === '') {
        setCashSplitStr('')
        const bank = parseAmount(bankSplitStr)
        const cheque = chequeSplitAmount
        setCreditSplitStr(formatSplitPart(Math.max(0, total - bank - cheque)))
        return
      }
      const cash = Math.min(parseAmount(nextCashStr), total)
      setCashSplitStr(formatSplitPart(cash))
      let bank = parseAmount(bankSplitStr)
      let cheque = chequeSplitAmount
      const room = Math.max(0, total - cash)
      if (cheque > 0) {
        cheque = Math.min(cheque, room)
        setChequeSplitStr(formatSplitPart(cheque))
        bank = Math.min(bank, Math.max(0, room - cheque))
        setBankSplitStr(formatSplitPart(bank))
      } else if (bank > 0) {
        bank = Math.min(bank, room)
        setBankSplitStr(formatSplitPart(bank))
      }
      setCreditSplitStr(formatSplitPart(Math.max(0, total - cash - bank - cheque)))
      return
    }

    if (collectingChequeId && chequeCollectCreditMode) {
      if (nextCashStr === '') {
        setCashSplitStr('')
        const bank = parseAmount(bankSplitStr)
        const cheque = chequeSplitAmount
        setCreditSplitStr(formatSplitPart(Math.max(0, total - bank - cheque)))
        return
      }
      const cash = Math.min(parseAmount(nextCashStr), total)
      setCashSplitStr(formatSplitPart(cash))
      let bank = parseAmount(bankSplitStr)
      let cheque = chequeSplitAmount
      const room = Math.max(0, total - cash)
      if (cheque > 0) {
        cheque = Math.min(cheque, room)
        setChequeSplitStr(formatSplitPart(cheque))
        bank = Math.min(bank, Math.max(0, room - cheque))
        setBankSplitStr(formatSplitPart(bank))
      } else if (bank > 0) {
        bank = Math.min(bank, room)
        setBankSplitStr(formatSplitPart(bank))
      }
      setCreditSplitStr(formatSplitPart(Math.max(0, total - cash - bank - cheque)))
      return
    }

    const fixed = chequeInSplitTotal + creditSplitAmount
    const room = Math.max(0, total - fixed)
    if (room <= 0) {
      setCashSplitStr('')
      setBankSplitStr('')
      return
    }
    if (nextCashStr === '') {
      setCashSplitStr('')
      setBankSplitStr('')
      return
    }
    const cash = Math.min(parseAmount(nextCashStr), room)
    setCashSplitStr(formatSplitPart(cash))
    let bank = parseAmount(bankSplitStr)
    if (bank > 0) {
      bank = Math.min(bank, Math.max(0, room - cash))
      setBankSplitStr(formatSplitPart(bank))
    } else {
      bank = Math.max(0, room - cash)
      setBankSplitStr(formatSplitPart(bank))
    }
  }

  function applySplitBank(nextBankStr: string, totalOverride?: number) {
    const total = totalOverride ?? splitTotal

    if (isLoadedChequeSplitCollect) {
      if (nextBankStr === '') {
        setBankSplitStr('')
        pinSiblingCreditPending()
        return
      }
      const bank = Math.min(parseAmount(nextBankStr), total)
      setBankSplitStr(formatSplitPart(bank))
      let cash = parseAmount(cashSplitStr)
      let cheque = chequeSplitAmount
      const room = Math.max(0, total - bank)
      if (cheque > 0) {
        cheque = Math.min(cheque, room)
        setChequeSplitStr(formatSplitPart(cheque))
        cash = Math.min(cash, Math.max(0, room - cheque))
        setCashSplitStr(formatSplitPart(cash))
      } else if (cash > 0) {
        cash = Math.min(cash, room)
        setCashSplitStr(formatSplitPart(cash))
        setChequeSplitStr(formatSplitPart(Math.max(0, total - bank - cash)))
      } else {
        setChequeSplitStr(formatSplitPart(Math.max(0, room)))
      }
      pinSiblingCreditPending()
      return
    }

    if (isChequeCollectSplit) {
      if (nextBankStr === '') {
        setBankSplitStr('')
        return
      }
      const bank = Math.min(parseAmount(nextBankStr), total)
      setBankSplitStr(formatSplitPart(bank))
      let cash = parseAmount(cashSplitStr)
      let credit = creditSplitAmount
      const room = Math.max(0, total - bank)
      if (credit > 0) {
        credit = Math.min(credit, room)
        setCreditSplitStr(formatSplitPart(credit))
        cash = Math.min(cash, Math.max(0, room - credit))
        setCashSplitStr(formatSplitPart(cash))
      } else if (cash > 0) {
        cash = Math.min(cash, room)
        setCashSplitStr(formatSplitPart(cash))
      }
      return
    }

    if (collectingCreditId) {
      if (nextBankStr === '') {
        setBankSplitStr('')
        const cash = parseAmount(cashSplitStr)
        const cheque = chequeSplitAmount
        setCreditSplitStr(formatSplitPart(Math.max(0, total - cash - cheque)))
        return
      }
      const bank = Math.min(parseAmount(nextBankStr), total)
      setBankSplitStr(formatSplitPart(bank))
      let cash = parseAmount(cashSplitStr)
      let cheque = chequeSplitAmount
      const room = Math.max(0, total - bank)
      if (cheque > 0) {
        cheque = Math.min(cheque, room)
        setChequeSplitStr(formatSplitPart(cheque))
        cash = Math.min(cash, Math.max(0, room - cheque))
        setCashSplitStr(formatSplitPart(cash))
      } else if (cash > 0) {
        cash = Math.min(cash, room)
        setCashSplitStr(formatSplitPart(cash))
      }
      setCreditSplitStr(formatSplitPart(Math.max(0, total - bank - cash - cheque)))
      return
    }

    if (collectingChequeId && chequeCollectCreditMode) {
      if (nextBankStr === '') {
        setBankSplitStr('')
        const cash = parseAmount(cashSplitStr)
        const cheque = chequeSplitAmount
        setCreditSplitStr(formatSplitPart(Math.max(0, total - cash - cheque)))
        return
      }
      const bank = Math.min(parseAmount(nextBankStr), total)
      setBankSplitStr(formatSplitPart(bank))
      let cash = parseAmount(cashSplitStr)
      let cheque = chequeSplitAmount
      const room = Math.max(0, total - bank)
      if (cheque > 0) {
        cheque = Math.min(cheque, room)
        setChequeSplitStr(formatSplitPart(cheque))
        cash = Math.min(cash, Math.max(0, room - cheque))
        setCashSplitStr(formatSplitPart(cash))
      } else if (cash > 0) {
        cash = Math.min(cash, room)
        setCashSplitStr(formatSplitPart(cash))
      }
      setCreditSplitStr(formatSplitPart(Math.max(0, total - bank - cash - cheque)))
      return
    }

    const fixed = chequeInSplitTotal + creditSplitAmount
    const room = Math.max(0, total - fixed)
    if (room <= 0) {
      setBankSplitStr('')
      setCashSplitStr('')
      return
    }
    if (nextBankStr === '') {
      setBankSplitStr('')
      setCashSplitStr('')
      return
    }
    const bank = Math.min(parseAmount(nextBankStr), room)
    setBankSplitStr(formatSplitPart(bank))
    let cash = parseAmount(cashSplitStr)
    if (cash > 0) {
      cash = Math.min(cash, Math.max(0, room - bank))
      setCashSplitStr(formatSplitPart(cash))
    } else {
      cash = Math.max(0, room - bank)
      setCashSplitStr(formatSplitPart(cash))
    }
  }

  function applySplitCheque(nextChequeStr: string, totalOverride?: number) {
    const total = totalOverride ?? splitTotal

    if (isChequeCollectSplit) {
      if (nextChequeStr === '') {
        setChequeSplitStr('')
        return
      }
      const cheque = Math.min(parseAmount(nextChequeStr), total)
      setChequeSplitStr(formatSplitPart(cheque))
      return
    }

    if (isLoadedChequeSplitCollect) {
      setChequeSplitStr(nextChequeStr)
      if (nextChequeStr === '') {
        pinSiblingCreditPending()
        return
      }
      const cheque = parseAmount(nextChequeStr)
      const room = Math.max(0, total - cheque)
      let cash = parseAmount(cashSplitStr)
      let bank = parseAmount(bankSplitStr)
      if (cash > 0) {
        cash = Math.min(cash, room)
        setCashSplitStr(formatSplitPart(cash))
        bank = Math.min(bank, Math.max(0, room - cash))
        setBankSplitStr(formatSplitPart(bank))
      } else if (bank > 0) {
        bank = Math.min(bank, room)
        setBankSplitStr(formatSplitPart(bank))
      }
      pinSiblingCreditPending()
      return
    }

    if (collectingCreditId) {
      setChequeSplitStr(nextChequeStr)
      if (nextChequeStr === '') {
        const cash = parseAmount(cashSplitStr)
        const bank = parseAmount(bankSplitStr)
        setCreditSplitStr(formatSplitPart(Math.max(0, total - cash - bank)))
        return
      }
      const cheque = parseAmount(nextChequeStr)
      let cash = parseAmount(cashSplitStr)
      let bank = parseAmount(bankSplitStr)
      const room = Math.max(0, total - cheque)
      if (cash > 0) {
        cash = Math.min(cash, room)
        setCashSplitStr(formatSplitPart(cash))
        bank = Math.min(bank, Math.max(0, room - cash))
        setBankSplitStr(formatSplitPart(bank))
      } else if (bank > 0) {
        bank = Math.min(bank, room)
        setBankSplitStr(formatSplitPart(bank))
      }
      setCreditSplitStr(formatSplitPart(Math.max(0, total - cheque - cash - bank)))
      return
    }

    if (collectingChequeId && chequeCollectCreditMode) {
      setChequeSplitStr(nextChequeStr)
      if (nextChequeStr === '') {
        const cash = parseAmount(cashSplitStr)
        const bank = parseAmount(bankSplitStr)
        setCreditSplitStr(formatSplitPart(Math.max(0, total - cash - bank)))
        return
      }
      const cheque = parseAmount(nextChequeStr)
      let cash = parseAmount(cashSplitStr)
      let bank = parseAmount(bankSplitStr)
      const room = Math.max(0, total - cheque)
      if (cash > 0) {
        cash = Math.min(cash, room)
        setCashSplitStr(formatSplitPart(cash))
        bank = Math.min(bank, Math.max(0, room - cash))
        setBankSplitStr(formatSplitPart(bank))
      } else if (bank > 0) {
        bank = Math.min(bank, room)
        setBankSplitStr(formatSplitPart(bank))
      }
      setCreditSplitStr(formatSplitPart(Math.max(0, total - cheque - cash - bank)))
      return
    }

    if (nextChequeStr === '') {
      setChequeSplitStr('')
      return
    }
    const maxCheque = Math.max(0, total - cashSplitAmount - creditSplitAmount)
    const cheque = Math.min(parseAmount(nextChequeStr), maxCheque)
    setChequeSplitStr(formatSplitPart(cheque))
    const base = Math.max(0, total - cheque)
    const bank = Math.max(0, base - cashSplitAmount - creditSplitAmount)
    setBankSplitStr(formatSplitPart(bank))
  }

  function applySplitCredit(nextCreditStr: string, totalOverride?: number) {
    const total = totalOverride ?? splitTotal

    if (isLoadedChequeSplitCollect) {
      setCreditSplitStr(nextCreditStr)
      if (nextCreditStr === '') {
        pinSiblingCreditPending()
        return
      }
      const credit = parseAmount(nextCreditStr)
      let bank = parseAmount(bankSplitStr)
      let cash = parseAmount(cashSplitStr)
      const room = Math.max(0, total - credit)
      if (cash > 0) {
        cash = Math.min(cash, room)
        setCashSplitStr(formatSplitPart(cash))
        bank = Math.min(bank, Math.max(0, room - cash))
        setBankSplitStr(formatSplitPart(bank))
      } else if (bank > 0) {
        bank = Math.min(bank, room)
        setBankSplitStr(formatSplitPart(bank))
      }
      pinSiblingCreditPending()
      return
    }

    if (isChequeCollectSplit) {
      if (nextCreditStr === '') {
        setCreditSplitStr('')
        return
      }
      const credit = Math.min(parseAmount(nextCreditStr), total)
      setCreditSplitStr(formatSplitPart(credit))
      let cash = parseAmount(cashSplitStr)
      let bank = parseAmount(bankSplitStr)
      const room = Math.max(0, total - credit)
      if (cash > 0) {
        cash = Math.min(cash, room)
        setCashSplitStr(formatSplitPart(cash))
        bank = Math.min(bank, Math.max(0, room - cash))
        setBankSplitStr(formatSplitPart(bank))
      } else if (bank > 0) {
        bank = Math.min(bank, room)
        setBankSplitStr(formatSplitPart(bank))
      }
      return
    }

    if (collectingCreditId) {
      const cash = parseAmount(cashSplitStr)
      const bank = parseAmount(bankSplitStr)
      const cheque = chequeSplitAmount
      setCreditSplitStr(
        formatSplitPart(Math.max(0, total - cash - bank - cheque)),
      )
      return
    }

    if (nextCreditStr === '') {
      setCreditSplitStr('')
      return
    }
    const maxCredit = Math.max(0, total - chequeInSplitTotal)
    const credit = Math.min(parseAmount(nextCreditStr), maxCredit)
    setCreditSplitStr(formatSplitPart(credit))
    const room = Math.max(0, total - credit - chequeInSplitTotal)
    let cash = parseAmount(cashSplitStr)
    let bank = parseAmount(bankSplitStr)
    if (cash > 0) {
      cash = Math.min(cash, room)
      setCashSplitStr(formatSplitPart(cash))
      bank = Math.min(bank, Math.max(0, room - cash))
      setBankSplitStr(formatSplitPart(bank))
    } else if (bank > 0) {
      bank = Math.min(bank, room)
      setBankSplitStr(formatSplitPart(bank))
    } else {
      bank = Math.max(0, room)
      setBankSplitStr(formatSplitPart(bank))
    }
  }

  function openSplitMode() {
    if (billAmount <= 0) {
      setPaymentStep(false)
      setActiveField('bill')
      return
    }

    setPaymentStep(true)
    if (dueAmount > 0) setPaidStr(String(dueAmount))
    setCashSplitStr('')
    setBankSplitStr('')
    setChequeSplitStr('')
    setCreditSplitStr('')
    setGiveStr('')
    setActiveField('cashSplit')
  }

  function applyAdvanceCoveredCheckoutAmounts() {
    if (!advanceCoversBill || billCollectTarget <= 0) return
    setPaymentStep(true)
    setPaidStr('')
    setGiveStr('')
  }

  function openPaymentStep() {
    if (payType === 'split') {
      openSplitMode()
      return
    }
    if (collectingBalanceBillId) return
    setPaymentStep(true)
    if (advanceCoversBill) {
      applyAdvanceCoveredCheckoutAmounts()
      return
    }
    if (paymentDueAmount > 0) setPaidStr(String(paymentDueAmount))
    else setPaidStr('')
    focusAfterStandardPayment()
  }

  function handleEnter() {
    if (activeField === 'bill') {
      if (payType === 'split') {
        if (billAmount > 0) openPaymentStep()
        return
      }
      if (billAmount <= 0) return
      setPaymentStep(true)
      setPaidStr(paymentDueAmount > 0 ? String(paymentDueAmount) : '')
      setGiveStr('')
      if (advanceCoversBill) {
        if (advanceExcessAfterApply > 0.01) setShowAdvanceRefundPrompt(true)
        return
      }
      if (needsGive(payType)) setActiveField('give')
      else openPaymentStep()
      return
    }
    if (activeField === 'give') {
      if (collectingBalanceBillId) return
      if (advanceCoversBill) {
        applyAdvanceCoveredCheckoutAmounts()
        if (advanceExcessAfterApply > 0.01) setShowAdvanceRefundPrompt(true)
        return
      }
      openPaymentStep()
      return
    }
    if (activeField === 'paid') {
      if (customerPaidRoundOtherMode) {
        applyCustomRoundAmount()
        return
      }
      if (needsGive(payType)) setActiveField('give')
      else setActiveField('bill')
      return
    }
    if (activeField === 'cashSplit') {
      if (showSplitCashGive && cashSplitAmount > 0) {
        setActiveField('give')
        return
      }
      setActiveField(nextUnlockedSplitField('cashSplit'))
      return
    }
    if (activeField === 'bankSplit') {
      setActiveField(nextUnlockedSplitField('bankSplit'))
      return
    }
    if (activeField === 'chequeSplit') {
      setActiveField(nextUnlockedSplitField('chequeSplit'))
      return
    }
    if (activeField === 'creditSplit') {
      setActiveField(nextUnlockedSplitField('creditSplit'))
      return
    }
    if (activeField === 'roundCustom') {
      applyCustomRoundAmount()
      return
    }
  }

  function handlePayTypeChange(type: PayType) {
    if (collectingCreditId) {
      if (!creditCollectPayTypes.includes(type)) return
      setPaymentStep(true)

      if (type === 'credit') {
        setPayType('credit')
        setGiveStr('')
        setCashSplitStr('')
        setBankSplitStr('')
        setChequeSplitStr('')
        setCreditSplitStr('')
        if (creditCollectDueAmount > 0) {
          setPaidStr(formatSplitPart(creditCollectDueAmount))
        } else {
          setPaidStr('')
        }
        setActiveField('paid')
        return
      }

      if (type === 'split') {
        setPayType('split')
        setGiveStr('')
        setPaidStr('')
        setCashSplitStr('')
        setBankSplitStr('')
        setChequeSplitStr('')
        setCreditSplitStr('')
        if (splitSiblingChequePending > 0) {
          setChequeSplitStr(formatSplitPart(splitSiblingChequePending))
        }
        setActiveField('cashSplit')
        return
      }

      setPayType(type)
      setCashSplitStr('')
      setBankSplitStr('')
      setChequeSplitStr('')
      setCreditSplitStr('')

      if (type === 'cash') {
        setGiveStr('')
        setPaidStr('')
        setActiveField('paid')
        return
      }

      if (type === 'bank' || type === 'cheque') {
        setGiveStr('')
        if (type === 'cheque' && creditCollectDueAmount > 0) {
          setPaidStr(formatSplitPart(creditCollectDueAmount))
        } else {
          setPaidStr('')
        }
        setActiveField('paid')
      }
      return
    }

    if (collectingChequeId || effectiveCollectingChequeId) {
      if (!collectingChequeId && effectiveCollectingChequeId) {
        setCollectingChequeId(effectiveCollectingChequeId)
        if (loadedPendingBill) {
          const openDue = resolveChequeCollectDue(loadedPendingBill, data.sales)
          setChequeCollectDue(openDue)
          setBalanceDueAmount(openDue)
        }
      }
      if (!CHEQUE_COLLECT_PAY_TYPES.includes(type)) return
      setPaymentStep(true)

      if (type === 'credit') {
        setPayType('credit')
        setGiveStr('')
        setCashSplitStr('')
        setBankSplitStr('')
        setChequeSplitStr('')
        setCreditSplitStr('')
        if (chequeCollectDueAmount > 0) {
          setPaidStr(formatSplitPart(chequeCollectDueAmount))
        } else {
          setPaidStr('')
        }
        setActiveField('paid')
        return
      }

      if (type === 'split') {
        setPayType('split')
        setGiveStr('')
        setPaidStr('')
        setCashSplitStr('')
        setBankSplitStr('')
        setCreditSplitStr('')
        const chequeSeed =
          paidAmount > 0 ? paidAmount : chequeCollectDueAmount
        setChequeSplitStr(
          chequeSeed > 0 ? formatSplitPart(chequeSeed) : '',
        )
        if (splitSiblingCreditPending > 0) {
          setCreditSplitStr(formatSplitPart(splitSiblingCreditPending))
        }
        setActiveField('chequeSplit')
        return
      }

      setPayType(type)
      setCashSplitStr('')
      setBankSplitStr('')
      setChequeSplitStr('')
      setCreditSplitStr('')

      if (type === 'cash') {
        setGiveStr('')
        setPaidStr('')
        setActiveField('paid')
        return
      }

      if (type === 'bank' || type === 'cheque') {
        setGiveStr('')
        if (chequeCollectDueAmount > 0) {
          setPaidStr(formatSplitPart(chequeCollectDueAmount))
        } else {
          setPaidStr('')
        }
        setActiveField('paid')
      }
      return
    }

    if (balanceOnlyMode && !collectingBalanceBillId && !editableLoadedPendingPayType) return
    setPayType(type)
    if (type !== 'cash') {
      setCollectingCreditId(null)
      setCollectingChequeId(null)
    }
    setCashSplitStr('')
    setBankSplitStr('')
    setChequeSplitStr('')
    setCreditSplitStr('')
    if (!needsGive(type)) setGiveStr('')
    if (!paidStr && dueAmount > 0) setPaidStr(String(dueAmount))

    if (type === 'split') {
      openSplitMode()
    } else if (paymentStep) {
      focusAfterStandardPayment()
    } else if (!needsGive(type) && billAmount > 0) {
      setActiveField('bill')
    }
  }

  function cyclePayType() {
    if (balanceOnlyMode && !collectingBalanceBillId && !editableLoadedPendingPayType) return
    const types = balanceCollectPayTypes
    const current = payType === 'split' ? 'split' : payType
    const idx = types.indexOf(current)
    const nextIdx = idx >= 0 ? (idx + 1) % types.length : 0
    const next = types[nextIdx]
    handlePayTypeChange(next)
  }

  function openChequeTab() {
    if (creditListOpen) {
      setCreditListOpen(false)
      setHighlightedCreditIndex(-1)
      setCreditListKeyboardNav(false)
      setChequeListOpen(true)
      setHighlightedChequeIndex(chequePendingBills.length > 0 ? 0 : -1)
      setChequeListKeyboardNav(false)
      return
    }
    setChequeListOpen((open) => {
      const next = !open
      if (next) {
        setHighlightedChequeIndex(chequePendingBills.length > 0 ? 0 : -1)
        setChequeListKeyboardNav(false)
      }
      else {
        setHighlightedChequeIndex(-1)
        setChequeListKeyboardNav(false)
      }
      return next
    })
  }

  function openCreditTab() {
    if (chequeListOpen) {
      setChequeListOpen(false)
      setHighlightedChequeIndex(-1)
      setChequeListKeyboardNav(false)
      setCreditListOpen(true)
      setHighlightedCreditIndex(creditPendingBills.length > 0 ? 0 : -1)
      setCreditListKeyboardNav(false)
      return
    }
    setCreditListOpen((open) => {
      const next = !open
      if (next) {
        setHighlightedCreditIndex(creditPendingBills.length > 0 ? 0 : -1)
        setCreditListKeyboardNav(false)
      }
      else {
        setHighlightedCreditIndex(-1)
        setCreditListKeyboardNav(false)
      }
      return next
    })
  }

  function handleNumpad(action: NumpadAction) {
    if (action === 'enter') {
      handleEnter()
      return
    }

    if (activeField === 'bill') {
      if (balanceOnlyMode) return
      const next = applyNumpadAction(billStr, action)
      setBillStr(next)
      setRoundOffAmount(null)
      setRoundOtherActive(false)
      setRoundCustomStr('')
      if (payType === 'split') {
        const newDue = parseAmount(next)
        if (newDue > 0) {
          setPaidStr(String(newDue))
          if (cashSplitStr) applySplitCash(cashSplitStr, newDue)
          else if (bankSplitStr) applySplitBank(bankSplitStr, newDue)
          else if (chequeSplitStr) applySplitCheque(chequeSplitStr, newDue)
          else if (creditSplitStr) applySplitCredit(creditSplitStr, newDue)
        } else {
          setPaidStr('')
          setCashSplitStr('')
          setBankSplitStr('')
          setChequeSplitStr('')
          setCreditSplitStr('')
        }
      } else {
        setPaymentStep(false)
        setPaidStr('')
        setCashSplitStr('')
        setBankSplitStr('')
        setChequeSplitStr('')
        setCreditSplitStr('')
      }
    } else     if (activeField === 'give') {
      setGiveStr((prev) => applyNumpadAction(prev, action))
    } else if (activeField === 'paid') {
      if (balanceOnlyMode && payType === 'cheque' && !collectingBalanceBillId) return
      if (customerPaidRoundOtherMode) {
        setRoundCustomStr((prev) => applyNumpadAction(prev, action))
        return
      }
      if (paymentStep && !customerPaidNumpadEditable) return
      setPaidStr((prev) => applyNumpadAction(prev, action))
    } else if (activeField === 'cashSplit') {
      if (isSplitFieldLocked('cashSplit')) return
      applySplitCash(applyNumpadAction(cashSplitStr, action))
    } else if (activeField === 'bankSplit') {
      if (isSplitFieldLocked('bankSplit')) return
      applySplitBank(applyNumpadAction(bankSplitStr, action))
    } else if (activeField === 'chequeSplit') {
      if (isSplitFieldLocked('chequeSplit')) return
      applySplitCheque(applyNumpadAction(chequeSplitStr, action))
    } else if (activeField === 'creditSplit') {
      if (isSplitFieldLocked('creditSplit')) return
      applySplitCredit(applyNumpadAction(creditSplitStr, action))
    } else if (activeField === 'roundCustom') {
      setRoundCustomStr((prev) => applyNumpadAction(prev, action))
    }
  }

  const numpadHandlerRef = useRef(handleNumpad)
  numpadHandlerRef.current = handleNumpad
  const stableNumpadPress = useCallback((action: NumpadAction) => {
    numpadHandlerRef.current(action)
  }, [])
  useRouteNumpadKeyboard(
    '/counter',
    stableNumpadPress,
    !pendingSectionFocus,
  )

  function cancelCreditExitTimer() {
    if (creditExitTimerRef.current != null) {
      window.clearTimeout(creditExitTimerRef.current)
      creditExitTimerRef.current = null
    }
  }

  function openAdvanceCreateModal() {
    const name = customerNameFieldRef.current?.getValue().trim() ?? ''
    if (name) setCustomerNameLedgerKey(name)
    setShowAdvanceCreateModal(true)
  }

  function clearBillAmounts() {
    setBillStr('')
    setGiveStr('')
    setPaidStr('')
    setCashSplitStr('')
    setBankSplitStr('')
    setChequeSplitStr('')
    setCreditSplitStr('')
    setRoundOffAmount(null)
    setRoundOtherActive(false)
    setRoundCustomStr('')
  }

  /** After recording advance: clear everything so a fresh bill can start. */
  function resetBillingAfterAdvanceSaved() {
    cancelCreditExitTimer()
    clearBillAmounts()
    clearPendingSection()
    setNameSectionFocus(false)
    customerNameFieldRef.current?.blur()
    setPaymentStep(false)
    setPayType('cash')
    customerNameFieldRef.current?.setValue('')
    setCustomerNameLedgerKey('')
    setSalesmanStaffId('')
    setUseCustomerAdvance(true)
    setSavedAction(null)
    setLoadedPendingId(null)
    setCollectingCreditId(null)
    setCollectingChequeId(null)
    setCreditCollectDue(0)
    setChequeCollectDue(0)
    setSplitChequeApprovedAmount(0)
    setSplitSiblingChequePending(0)
    setSplitSiblingCreditPending(0)
    clearSplitCreditPaidBreakdown()
    setSiblingChequePendingId(null)
    setBalanceDueAmount(null)
    setOriginalBillHint(null)
    setDraftReturns([])
    setShowReturnModal(false)
    setChequeListOpen(false)
    setCreditListOpen(false)
    setActiveField('bill')
  }

  function resetForm() {
    cancelCreditExitTimer()
    clearBillAmounts()
    clearPendingSection()
    setNameSectionFocus(false)
    customerNameFieldRef.current?.blur()
    setPaymentStep(false)
    setPayType('cash')
    customerNameFieldRef.current?.setValue('')
    setSalesmanStaffId('')
    setActiveField('bill')
    setSavedAction(null)
    setLoadedPendingId(null)
    setCollectingCreditId(null)
    setCollectingChequeId(null)
    setCreditCollectDue(0)
    setChequeCollectDue(0)
    setSplitChequeApprovedAmount(0)
    setSplitSiblingChequePending(0)
    setSplitSiblingCreditPending(0)
    clearSplitCreditPaidBreakdown()
    setSiblingChequePendingId(null)
    setBalanceDueAmount(null)
    setOriginalBillHint(null)
    setDraftReturns([])
    setShowReturnModal(false)
    setChequeListOpen(false)
    setCreditListOpen(false)
  }

  /** Clear the form immediately; keep a short button flash without locking typing. */
  function flashSaved(action: SavedAction, fullReset = true) {
    cancelCreditExitTimer()
    if (fullReset) {
      clearBillAmounts()
      clearPendingSection()
      setNameSectionFocus(false)
      customerNameFieldRef.current?.blur()
      setPaymentStep(false)
      setPayType('cash')
      customerNameFieldRef.current?.setValue('')
      setSalesmanStaffId('')
      setActiveField('bill')
      setLoadedPendingId(null)
      setCollectingCreditId(null)
      setCollectingChequeId(null)
      setCreditCollectDue(0)
      setChequeCollectDue(0)
      setSplitChequeApprovedAmount(0)
      setSplitSiblingChequePending(0)
      setSplitSiblingCreditPending(0)
      clearSplitCreditPaidBreakdown()
      setSiblingChequePendingId(null)
      setBalanceDueAmount(null)
      setOriginalBillHint(null)
      setDraftReturns([])
      setShowReturnModal(false)
      setChequeListOpen(false)
      setCreditListOpen(false)
    }
    setSavedAction(action)
    creditExitTimerRef.current = window.setTimeout(() => {
      creditExitTimerRef.current = null
      setSavedAction(null)
    }, 220)
  }

  function pendingBillGrossAmount(): number {
    if (
      loadedPendingBill &&
      !balanceOnlyMode &&
      !collectingCreditId &&
      !collectingChequeId &&
      !isCreditPendingBill(loadedPendingBill) &&
      !isChequePendingBill(loadedPendingBill)
    ) {
      return typedBillAmount
    }
    if (pendingReturnMeta?.gross) return pendingReturnMeta.gross
    if (originalBillHint != null && originalBillHint > 0) return originalBillHint
    return typedBillAmount
  }

  /**
   * Pending save only — the paid field is the collect target (auto-filled on Enter /
   * round-off), not money received. Do not treat that prefill as a collection or the
   * open pending balance becomes zero.
   */
  function pendingSaveCollection(netDue: number): {
    cash: number
    bank: number
    cheque: number
    applied: number
  } {
    const empty = { cash: 0, bank: 0, cheque: 0, applied: 0 }
    if (netDue <= 0) return empty
    if (payType === 'cheque' || payType === 'credit') {
      if (giveAmount > 0) {
        const applied = Math.min(netDue, giveAmount)
        return { cash: applied, bank: 0, cheque: 0, applied }
      }
      return empty
    }
    if (payType === 'cash') {
      // Only cash handed over (give) counts; paid is the bill/round target.
      if (giveAmount > 0 && giveAmount < netDue - 0.01) {
        const applied = Math.min(netDue, giveAmount)
        return { cash: applied, bank: 0, cheque: 0, applied }
      }
      return empty
    }
    if (payType === 'bank') {
      // Count bank paid only when it is a clear partial below the pending face.
      if (paidAmount > 0 && paidAmount < netDue - 0.01) {
        const applied = Math.min(netDue, paidAmount)
        return { cash: 0, bank: applied, cheque: 0, applied }
      }
      return empty
    }
    return pendingAppliedCollection(netDue)
  }

  function pendingAppliedCollection(netDue: number): {
    cash: number
    bank: number
    cheque: number
    applied: number
  } {
    const empty = { cash: 0, bank: 0, cheque: 0, applied: 0 }
    if (netDue <= 0) return empty

    if (payType === 'split') {
      const cash = cashSplitAmount
      const bank = bankSplitAmount
      const cheque = splitChequeApprovedAmount > 0 ? chequeSplitAmount : 0
      const sum = cash + bank + cheque
      const applied = Math.min(netDue, sum)
      return { cash, bank, cheque, applied }
    }
    if (payType === 'cash') {
      if (giveAmount > 0 && giveAmount < netDue - 0.01) {
        const applied = Math.min(netDue, giveAmount)
        return { cash: applied, bank: 0, cheque: 0, applied }
      }
      return empty
    }
    if (payType === 'bank') {
      if (paidAmount > 0 && paidAmount < netDue - 0.01) {
        const applied = Math.min(netDue, paidAmount)
        return { cash: 0, bank: applied, cheque: 0, applied }
      }
      return empty
    }
    if (payType === 'cheque') {
      if (giveAmount > 0) {
        const applied = Math.min(netDue, giveAmount)
        return { cash: applied, bank: 0, cheque: 0, applied }
      }
      return empty
    }
    return empty
  }

  function pendingCollectionEvents(parts: {
    cash: number
    bank: number
    cheque: number
    applied: number
  }): SalePaymentEvent[] {
    if (parts.applied <= 0) return []
    const at = new Date().toISOString()
    return [
      {
        at,
        amount: parts.applied,
        cash: parts.cash > 0 ? parts.cash : undefined,
        bank: parts.bank > 0 ? parts.bank : undefined,
        cheque: parts.cheque > 0 ? parts.cheque : undefined,
      },
    ]
  }

  function buildPendingPayload() {
    const name = getCustomerName() || undefined
    const gross = pendingBillGrossAmount()
    const returnsAmount = pendingReturnMeta?.returns
      ? saleReturnTotal({ returns: pendingReturnMeta.returns })
      : draftReturnTotal
    const rawNet = Math.max(0, Math.round((gross - returnsAmount) * 100) / 100)
    // Park the customer-facing amount after round-off (and advance when applied),
    // not only the typed gross — so Enter → round → Bill Pending keeps the rounded face.
    const netDue = Math.max(
      0,
      billCollectTarget > 0 ? billCollectTarget : effectiveCollectTarget(rawNet, roundOffAmount),
    )
    const parts = pendingSaveCollection(netDue)
    const openBalance =
      parts.applied > 0
        ? Math.max(0, Math.round((netDue - parts.applied) * 100) / 100)
        : netDue
    const due =
      payType === 'split'
        ? parts.applied > 0
          ? openBalance
          : splitTotal > 0
            ? Math.min(splitTotal, netDue)
            : netDue
        : openBalance

    const base = {
      billAmount: due,
      originalBillAmount: Math.max(gross, due),
      customerName: name,
      payType,
      pendingPayType:
        payType === 'credit' || payType === 'cheque' ? payType : undefined,
      paidAmount: parts.applied,
      paymentEvents: pendingCollectionEvents(parts),
      ...(pendingReturnMeta?.returns?.length ? { returns: pendingReturnMeta.returns } : {}),
    }

    if (payType === 'split') {
      return {
        ...base,
        cashAmount: cashSplitAmount,
        bankAmount: bankSplitAmount,
        chequeAmount: chequeSplitAmount,
        creditAmount: creditSplitAmount,
      }
    }

    if (payType === 'cheque' && netDue > 0) {
      const openCheque = parts.applied > 0 ? openBalance : netDue
      return {
        ...base,
        billAmount: openCheque,
        originalBillAmount: Math.max(gross, openCheque),
        paidAmount: parts.applied,
        paymentEvents: pendingCollectionEvents(parts),
        chequeAmount: openCheque,
        ...(parts.cash > 0 ? { cashAmount: parts.cash } : {}),
      }
    }

    if (payType === 'credit' && netDue > 0) {
      const openCredit = parts.applied > 0 ? openBalance : netDue
      return {
        ...base,
        billAmount: openCredit,
        originalBillAmount: Math.max(gross, openCredit),
        paidAmount: parts.applied,
        paymentEvents: pendingCollectionEvents(parts),
        creditAmount: openCredit,
        ...(parts.cash > 0 ? { cashAmount: parts.cash } : {}),
      }
    }

    if (parts.applied <= 0) {
      return base
    }

    if (payType === 'cash') {
      return { ...base, cashAmount: parts.cash }
    }
    if (payType === 'bank') {
      return { ...base, bankAmount: parts.bank }
    }

    return base
  }

  function findSiblingPending(bill: Sale) {
    const linkId = saleBalanceLinkId(bill) ?? bill.id
    const childPending = findSplitChildPending(data.sales, linkId)
    const parent = bill.parentSplitId
      ? data.sales.find((sale) => sale.id === bill.parentSplitId)
      : undefined

    let cheque = childPending.chequeAmount
    let chequeId = childPending.chequeId
    let credit = childPending.creditAmount
    let creditId = childPending.creditId

    if (parent && parent.status === 'pending') {
      if (isChequePendingBill(parent)) {
        cheque = Math.max(cheque, salePendingLegAmount(parent))
        chequeId = parent.id
      }
      if (isCreditPendingBill(parent)) {
        credit = Math.max(credit, salePendingLegAmount(parent))
        creditId = parent.id
      }
    }

    const siblings = data.sales.filter(
      (row) => row.parentSplitId === linkId && row.id !== bill.id,
    )
    const creditPaidSib = siblings.find(
      (row) => getPendingBillPayType(row) === 'credit' && row.status === 'paid',
    )

    return {
      cheque,
      chequeId,
      credit,
      creditId,
      creditPaid: creditPaidSib?.billAmount ?? 0,
      creditPaidSale: creditPaidSib,
    }
  }

  function applyPendingCreditPaidBreakdown(bill: Sale) {
    const breakdown = salePendingCreditPaidBreakdown(bill)
    setSplitCreditPaidCash(breakdown.cash)
    setSplitCreditPaidBank(breakdown.bank)
    setSplitCreditPaidCheque(breakdown.cheque)
    setSplitSiblingCreditPaid(0)
  }

  function applySplitCreditPaidBreakdown(sale: Sale | undefined) {
    const breakdown = getPaidSaleBreakdown(sale)
    setSplitSiblingCreditPaid(breakdown.total)
    setSplitCreditPaidCash(breakdown.cash)
    setSplitCreditPaidBank(breakdown.bank)
    setSplitCreditPaidCheque(breakdown.cheque)
  }

  function clearSplitCreditPaidBreakdown() {
    setSplitSiblingCreditPaid(0)
    setSplitCreditPaidCash(0)
    setSplitCreditPaidBank(0)
    setSplitCreditPaidCheque(0)
  }

  function loadPendingBill(bill: Sale) {
    const due = saleCreditBalanceDue(bill, data.sales)
    const original = saleGrossBillAmount(bill)
    const isCheque = isChequePendingBill(bill)
    const isCredit = isCreditPendingBill(bill)
    const type = getPendingBillPayType(bill)
    const isBalanceBill = isCheque || isCredit

    setChequeListOpen(false)
    setCreditListOpen(false)
    setHighlightedChequeIndex(-1)
    setHighlightedCreditIndex(-1)
    setChequeListKeyboardNav(false)
    setCreditListKeyboardNav(false)

    if (isCheque) {
      setCollectingCreditId(null)
      setCollectingChequeId(bill.id)
      setChequeCollectDue(resolveChequeCollectDue(bill, data.sales))
    } else {
      setCollectingChequeId(null)
      setChequeCollectDue(0)
    }
    if (isCredit) {
      setCollectingChequeId(null)
      setChequeCollectDue(0)
    } else {
      setCollectingCreditId(null)
      setCreditCollectDue(0)
    }

    const hasReturns = (bill.returns?.length ?? 0) > 0
    const paidSoFar = saleBillGroupPaidTotal(bill, data.sales)
    const hasPartialPaid = paidSoFar > 0.01
    const grossAboveDue =
      bill.originalBillAmount != null &&
      bill.originalBillAmount > (bill.billAmount ?? 0) + 0.01
    const collectedParts = salePendingCreditPaidBreakdown(bill)
    const chequeOpenDue = isCheque ? resolveChequeCollectDue(bill, data.sales) : due
    setLoadedPendingId(bill.id)
    setBalanceDueAmount(
      isCheque
        ? chequeOpenDue
        : isBalanceBill || hasReturns || hasPartialPaid
          ? due
          : null,
    )
    setOriginalBillHint(
      isCheque
        ? original !== chequeOpenDue
          ? original
          : null
        : hasReturns || hasPartialPaid
          ? original
          : isBalanceBill && original !== due
            ? original
            : null,
    )
    setDraftReturns(bill.returns ? [...bill.returns] : [])
    setBillStr(
      String(
        isCheque
          ? chequeOpenDue
          : isBalanceBill
            ? due
            : hasReturns || hasPartialPaid || grossAboveDue
              ? original
              : bill.billAmount ?? original,
      ),
    )
    setGiveStr('')
    setPaidStr('')
    setRoundOffAmount(null)
    customerNameFieldRef.current?.setValue(getSaleCustomerName(bill, data.sales) ?? '')
    setSalesmanStaffId(resolveSaleStaffId(bill, data.sales) ?? '')
    setPayType(type)
    setPaymentStep(true)
    setSavedAction(null)

    if (isCredit) {
      const parent = bill.parentSplitId
        ? data.sales.find((sale) => sale.id === bill.parentSplitId)
        : undefined

      setCashSplitStr('')
      setBankSplitStr('')
      setChequeSplitStr('')
      setCreditSplitStr('')
      setSplitChequeApprovedAmount(0)
      setSplitSiblingChequePending(0)
      setSplitSiblingCreditPending(0)
      clearSplitCreditPaidBreakdown()
      setSiblingChequePendingId(null)

      setCollectingCreditId(bill.id)
      setCreditCollectDue(due)
      setBalanceDueAmount(due)
      setBillStr(formatSplitPart(due))

      if (parent) {
        const siblings = findSiblingPending(bill)
        if (parent.chequeApproved && (parent.chequeAmount ?? 0) > 0) {
          setSplitChequeApprovedAmount(parent.chequeAmount ?? 0)
        } else {
          setSplitSiblingChequePending(siblings.cheque)
          setSiblingChequePendingId(siblings.chequeId)
        }
        if (isChequePendingBill(parent)) {
          setSplitSiblingChequePending(salePendingLegAmount(parent))
          setSiblingChequePendingId(parent.id)
        }
        setSplitSiblingCreditPending(siblings.credit)
        setOriginalBillHint(
          parent.originalBillAmount ??
            bill.originalBillAmount ??
            (original !== due ? original : null),
        )
      } else {
        const childPending = findSplitChildPending(data.sales, bill.id)
        setSplitSiblingChequePending(childPending.chequeAmount)
        setSiblingChequePendingId(childPending.chequeId)
        setSplitSiblingCreditPending(childPending.creditAmount)
        const collected = saleCollectedAmount(bill)
        setOriginalBillHint(
          bill.originalBillAmount ??
            (original !== due || collected > 0 ? Math.max(original, due + collected) : null),
        )
      }

      applyPendingCreditPaidBreakdown(bill)
      setPayType('split')
      setPaidStr('')
      setGiveStr('')
      setCashSplitStr('')
      setBankSplitStr('')
      setChequeSplitStr('')
      setCreditSplitStr('')
      if (splitSiblingChequePending > 0) {
        setChequeSplitStr(formatSplitPart(splitSiblingChequePending))
      }
      setActiveField('cashSplit')
      return
    }

    if (isCheque) {
      const parent = bill.parentSplitId
        ? data.sales.find((sale) => sale.id === bill.parentSplitId)
        : undefined

      setCashSplitStr('')
      setBankSplitStr('')
      setChequeSplitStr('')
      setCreditSplitStr('')
      setSplitChequeApprovedAmount(0)
      setSplitSiblingChequePending(0)
      setSplitSiblingCreditPending(0)
      clearSplitCreditPaidBreakdown()
      setSiblingChequePendingId(null)

      const chequeDue = resolveChequeCollectDue(bill, data.sales)
      const grossHint =
        parent?.originalBillAmount ??
        bill.originalBillAmount ??
        (original !== chequeDue ? original : null)

      setCollectingCreditId(null)
      setCollectingChequeId(bill.id)
      setChequeCollectDue(chequeDue)
      setBalanceDueAmount(chequeDue)
      setBillStr(formatSplitPart(chequeDue))
      setOriginalBillHint(grossHint)

      if (parent) {
        const siblings = findSiblingPending(bill)
        setSplitSiblingCreditPending(siblings.credit)
        applySplitCreditPaidBreakdown(siblings.creditPaidSale)
      } else {
        const childPending = findSplitChildPending(data.sales, bill.id)
        setSplitSiblingCreditPending(childPending.creditAmount)
        if (!grossHint && original !== chequeDue) {
          setOriginalBillHint(bill.originalBillAmount ?? original)
        }
      }

      setPayType('cheque')
      setPaidStr(formatSplitPart(chequeDue))
      setActiveField('paid')
      return
    }

    if (type === 'split') {
      const childPending = findSplitChildPending(data.sales, bill.id)
      clearSplitCreditPaidBreakdown()
      setCashSplitStr(bill.cashAmount ? formatSplitPart(bill.cashAmount) : '')
      if (bill.chequeApproved && (bill.chequeAmount ?? 0) > 0) {
        setSplitChequeApprovedAmount(bill.chequeAmount ?? 0)
        setChequeSplitStr('')
        const bankOnly = Math.max(0, (bill.bankAmount ?? 0) - (bill.chequeAmount ?? 0))
        setBankSplitStr(bankOnly ? formatSplitPart(bankOnly) : '')
      } else if (childPending.chequeId) {
        setSplitChequeApprovedAmount(0)
        setBankSplitStr(bill.bankAmount ? formatSplitPart(bill.bankAmount) : '')
        setChequeSplitStr(formatSplitPart(childPending.chequeAmount))
        setSiblingChequePendingId(childPending.chequeId)
        setSplitSiblingChequePending(childPending.chequeAmount)
      } else {
        setSplitChequeApprovedAmount(0)
        setBankSplitStr(bill.bankAmount ? formatSplitPart(bill.bankAmount) : '')
        setChequeSplitStr(bill.chequeAmount ? formatSplitPart(bill.chequeAmount) : '')
        setSiblingChequePendingId(null)
        setSplitSiblingChequePending(0)
      }
      if (childPending.creditId) {
        setCreditSplitStr(formatSplitPart(childPending.creditAmount))
        setSplitSiblingCreditPending(childPending.creditAmount)
      } else {
        setCreditSplitStr(bill.creditAmount ? formatSplitPart(bill.creditAmount) : '')
        setSplitSiblingCreditPending(0)
      }
      setActiveField('cashSplit')
      return
    }

    if (type === 'bank') {
      if (collectedParts.bank > 0) {
        setPaidStr(formatSplitPart(collectedParts.bank))
      }
      setActiveField('paid')
      return
    }

    if (type === 'cash' && collectedParts.cash > 0) {
      setGiveStr(formatSplitPart(collectedParts.cash))
      setPaidStr(formatSplitPart(collectedParts.cash))
    } else if (type === 'cheque' && collectedParts.cheque > 0) {
      setPaidStr(formatSplitPart(collectedParts.cheque))
    }

    setActiveField('give')
  }

  function selectPendingBill(bill: Sale) {
    loadPendingBill(bill)
    setPendingSectionFocus(false)
    setHighlightedPendingIndex(null)
  }

  function loadPaidBill(bill: Sale) {
    const amount = bill.originalBillAmount ?? bill.billAmount
    setChequeListOpen(false)
    setCreditListOpen(false)
    setHighlightedChequeIndex(-1)
    setHighlightedCreditIndex(-1)
    setChequeListKeyboardNav(false)
    setCreditListKeyboardNav(false)
    setCollectingCreditId(null)
    setCollectingChequeId(null)
    setCreditCollectDue(0)
    setChequeCollectDue(0)
    setBalanceDueAmount(null)
    setOriginalBillHint(null)
    setLoadedPendingId(bill.id)
    customerNameFieldRef.current?.setValue(getSaleCustomerName(bill, data.sales) ?? '')
    setSalesmanStaffId(resolveSaleStaffId(bill, data.sales) ?? '')
    setPaymentStep(true)
    setSavedAction(null)
    setGiveStr('')
    setPaidStr('')
    setRoundOffAmount(null)
    clearSplitCreditPaidBreakdown()
    setSplitChequeApprovedAmount(0)
    setSplitSiblingChequePending(0)
    setSplitSiblingCreditPending(0)
    setSiblingChequePendingId(null)

    if (bill.payType === 'split') {
      const childPending = findSplitChildPending(data.sales, bill.id)
      const original = bill.originalBillAmount ?? bill.billAmount
      const collected = bill.billAmount
      if (original > collected) setRoundOffAmount(collected)
      setBillStr(String(amount))
      setPayType('split')
      setCashSplitStr(bill.cashAmount ? formatSplitPart(bill.cashAmount) : '')
      if (bill.chequeApproved && (bill.chequeAmount ?? 0) > 0) {
        setSplitChequeApprovedAmount(bill.chequeAmount ?? 0)
        setChequeSplitStr('')
        const bankOnly = Math.max(0, (bill.bankAmount ?? 0) - (bill.chequeAmount ?? 0))
        setBankSplitStr(bankOnly ? formatSplitPart(bankOnly) : '')
      } else if (childPending.chequeId) {
        setSplitChequeApprovedAmount(0)
        setBankSplitStr(bill.bankAmount ? formatSplitPart(bill.bankAmount) : '')
        setChequeSplitStr(formatSplitPart(childPending.chequeAmount))
        setSiblingChequePendingId(childPending.chequeId)
        setSplitSiblingChequePending(childPending.chequeAmount)
      } else {
        setSplitChequeApprovedAmount(0)
        setBankSplitStr(bill.bankAmount ? formatSplitPart(bill.bankAmount) : '')
        setChequeSplitStr(bill.chequeAmount ? formatSplitPart(bill.chequeAmount) : '')
        setSiblingChequePendingId(null)
        setSplitSiblingChequePending(0)
      }
      if (childPending.creditId) {
        setCreditSplitStr(formatSplitPart(childPending.creditAmount))
        setSplitSiblingCreditPending(childPending.creditAmount)
      } else {
        setCreditSplitStr(bill.creditAmount ? formatSplitPart(bill.creditAmount) : '')
        setSplitSiblingCreditPending(0)
      }
      if (bill.cashAmount && bill.cashAmount > 0) {
        const giveTotal = bill.cashAmount + (bill.changeAmount ?? 0)
        setGiveStr(giveTotal > bill.cashAmount ? String(giveTotal) : '')
        setActiveField('give')
      } else {
        setActiveField('cashSplit')
      }
      return
    }

    setBillStr(String(amount))

    if (bill.payType === 'bank') {
      setPayType('bank')
      setPaidStr(String(bill.billAmount))
      setActiveField('paid')
      return
    }

    if (bill.payType === 'cheque') {
      setPayType('cheque')
      setPaidStr(String(bill.chequeAmount ?? bill.billAmount))
      setActiveField('paid')
      return
    }

    const paid = bill.paidAmount > 0 ? bill.paidAmount : bill.billAmount
    setPayType('cash')
    setPaidStr(String(paid))
    setGiveStr(String(paid))
    setActiveField('give')
  }

  function loadSaleBill(bill: Sale) {
    if (bill.status === 'pending') {
      loadPendingBill(bill)
      return
    }
    loadPaidBill(bill)
  }

  function openBillById(billId: string) {
    const bill = data.sales.find((sale) => sale.id === billId)
    if (!bill) return
    loadSaleBill(bill)
  }

  useEffect(() => {
    const billId = searchParams.get('bill')
    if (!billId) return
    openBillById(billId)
    setSearchParams({}, { replace: true })
  }, [searchParams, data.sales, setSearchParams])

  const counterHasDraftState = useCallback(() => {
    if (billStr.trim()) return true
    if (giveStr.trim() || paidStr.trim()) return true
    if (
      cashSplitStr.trim() ||
      bankSplitStr.trim() ||
      chequeSplitStr.trim() ||
      creditSplitStr.trim()
    ) {
      return true
    }
    if (roundCustomStr.trim() || roundOffAmount != null) return true
    if (loadedPendingId || collectingCreditId || collectingChequeId) return true
    if (balanceDueAmount != null) return true
    if (draftReturns.length > 0) return true
    if (customerNameFieldRef.current?.getValue().trim()) return true
    return false
  }, [
    billStr,
    giveStr,
    paidStr,
    cashSplitStr,
    bankSplitStr,
    chequeSplitStr,
    creditSplitStr,
    roundCustomStr,
    roundOffAmount,
    loadedPendingId,
    collectingCreditId,
    collectingChequeId,
    balanceDueAmount,
    draftReturns.length,
  ])

  useEffect(() => {
    const entering = !wasActiveRef.current && active
    wasActiveRef.current = active
    if (!entering || !active) return

    const run = () => {
      if (searchParams.get('bill')) return
      if (counterHasDraftState()) return
      setNameSectionFocus(false)
      customerNameFieldRef.current?.blur()
      clearPendingSection()
      setChequeListOpen(false)
      setCreditListOpen(false)
      setPaymentStep(false)
      setPayType('cash')
      setActiveField('bill')
    }

    const id = window.setTimeout(run, 0)
    return () => window.clearTimeout(id)
  }, [active, searchParams, counterHasDraftState])

  function clearPendingSection() {
    setPendingSectionFocus(false)
    setHighlightedPendingIndex(null)
  }

  function creditOpenBalanceAfterSplit(): number {
    const base = roundOffAmount ?? creditCollectDueAmount
    return Math.max(0, base - cashSplitAmount - bankSplitAmount - chequeSplitAmount)
  }

  function updateCreditPendingBill(id: string, name?: string) {
    const collecting = collectingCreditId || effectiveCollectingCreditId
    const orig = originalBillHint ?? billAmount

    if (collecting && payType === 'split' && chequeSplitAmount > 0) {
      // Credit leg already reduced in applyCreditToChequeTransfer.
      return
    }

    const amount = collecting
      ? payType === 'split'
        ? creditOpenBalanceAfterSplit()
        : creditCollectDisplayAmount > 0
          ? creditCollectDisplayAmount
          : roundOffAmount ?? creditCollectDueAmount
      : creditSplitAmount > 0
        ? creditSplitAmount
        : roundOffAmount ?? creditCollectDueAmount

    updatePendingSale(id, {
      billAmount: amount,
      originalBillAmount: orig,
      customerName: name,
      payType: 'credit',
      pendingPayType: 'credit',
      creditAmount: amount > 0 ? amount : undefined,
    })
  }

  function updateChequePendingBill(id: string, name?: string) {
    const amount =
      chequeSplitAmount > 0
        ? chequeSplitAmount
        : collectingChequeId
          ? chequeCollectDueAmount
          : balanceDueAmount ?? billAmount
    updatePendingSale(id, {
      billAmount: amount,
      originalBillAmount: originalBillHint ?? billAmount,
      customerName: name,
      payType: 'cheque',
      pendingPayType: 'cheque',
      chequeAmount: amount,
      bankAmount: undefined,
      chequeApproved: undefined,
    })
  }

  /** Move amount from open credit to cheque pending (cumulative on the cheque leg). */
  function applyCreditToChequeTransfer(
    creditId: string,
    transferAmount: number,
    name?: string,
  ) {
    if (transferAmount <= 0) return
    transferPendingCreditToCheque(creditId, transferAmount, name)
  }

  function persistCreditCollectChequePending(
    name?: string,
    creditId?: string | null,
    transferAmount?: number,
  ) {
    const id = creditId ?? collectingCreditId
    const amount = transferAmount ?? chequeSplitAmount
    if (!id || amount <= 0) return
    applyCreditToChequeTransfer(id, amount, name)
  }

  /** Move amount from open cheque to credit pending (cumulative on the credit leg). */
  function applyChequeToCreditTransfer(
    chequeId: string,
    transferAmount: number,
    name?: string,
  ) {
    if (transferAmount <= 0) return
    transferPendingChequeToCredit(chequeId, transferAmount, name)
  }

  function persistChequeCollectCreditPending(
    name?: string,
    chequeId?: string | null,
    transferAmount?: number,
  ) {
    const id = chequeId ?? collectingChequeId
    const amount = transferAmount ?? creditSplitAmount
    if (!id || amount <= 0) return
    applyChequeToCreditTransfer(id, amount, name)
  }

  function convertCreditPendingToCheque(id: string, name?: string) {
    const bill = data.sales.find((sale) => sale.id === id)
    const due =
      creditCollectDueAmount > 0
        ? creditCollectDueAmount
        : bill
          ? saleCreditBalanceDue(bill, data.sales)
          : 0
    if (due <= 0) return

    if (payType !== 'cheque' || paidAmount <= 0) return
    const transfer = Math.min(paidAmount, due)
    applyCreditToChequeTransfer(id, transfer, name)
  }

  function convertChequePendingToCredit(id: string, name?: string) {
    const bill = data.sales.find((sale) => sale.id === id)
    const due =
      chequeCollectDueAmount > 0
        ? chequeCollectDueAmount
        : bill
          ? saleCreditBalanceDue(bill, data.sales)
          : 0
    if (due <= 0) return

    const transferAmount =
      payType === 'split' && creditSplitAmount > 0
        ? Math.min(creditSplitAmount, due)
        : payType === 'credit' && paidAmount > 0
          ? Math.min(paidAmount, due)
          : 0
    if (transferAmount <= 0) return
    applyChequeToCreditTransfer(id, transferAmount, name)
  }

  function recordSplitPendingBills(
    name: string | undefined,
    options: {
      credit?: boolean
      cheque?: boolean
      splitSaleId?: string
      updateCreditId?: string | null
      updateChequeId?: string | null
    } = { credit: true, cheque: true },
  ) {
    const loadedBill = loadedPendingId
      ? data.sales.find((sale) => sale.id === loadedPendingId)
      : undefined
    let splitSaleId =
      options.splitSaleId ??
      (loadedPendingId && loadedBill?.status === 'pending' ? loadedPendingId : null)
    const collected =
      cashSplitAmount +
      bankSplitAmount +
      (chequeSplitAmount > 0 && splitChequeApprovedAmount > 0 ? chequeSplitAmount : 0)
    // Pending legs belong on children — never also on the parent (lists/history double-count).
    const chequeGoesToChild = Boolean(options.cheque && chequeSplitAmount > 0)
    const creditGoesToChild = Boolean(options.credit && creditSplitAmount > 0)
    const approvedChequeNow =
      chequeSplitAmount > 0 && splitChequeApprovedAmount > 0 ? splitChequeApprovedAmount : 0
    const parentChequeAmount = chequeGoesToChild
      ? approvedChequeNow > 0
        ? approvedChequeNow
        : undefined
      : chequeSplitAmount > 0
        ? chequeSplitAmount || approvedChequeNow || undefined
        : undefined
    const parentCreditAmount = creditGoesToChild
      ? undefined
      : creditSplitAmount > 0
        ? creditSplitAmount
        : undefined
    const parentChequeApproved =
      Boolean(parentChequeAmount && approvedChequeNow > 0) || undefined

    if (splitSaleId) {
      const parentBill = data.sales.find((sale) => sale.id === splitSaleId)
      if (parentBill?.status === 'pending') {
        if (collected > 0) {
          collectPendingSale(splitSaleId, {
            billAmount: dueAmount,
            originalBillAmount: deductDraftReturns ? typedBillAmount : billAmount,
            paidAmount: cashSplitAmount,
            changeAmount: 0,
            payType: 'split',
            cashAmount: cashSplitAmount || undefined,
            bankAmount: bankSplitAmount || undefined,
            chequeAmount: parentChequeAmount,
            creditAmount: parentCreditAmount,
            chequeApproved: parentChequeApproved,
            customerName: name,
          })
        } else {
          updatePendingSale(splitSaleId, {
            billAmount: dueAmount,
            originalBillAmount: deductDraftReturns ? typedBillAmount : billAmount,
            customerName: name,
            payType: 'split',
            cashAmount: cashSplitAmount || undefined,
            bankAmount: bankSplitAmount || undefined,
            chequeAmount: parentChequeAmount,
            creditAmount: parentCreditAmount,
            chequeApproved: parentChequeApproved,
          })
        }
      }
    }

    const existingChildren = splitSaleId
      ? findSplitChildPending(data.sales, splitSaleId)
      : { chequeId: null, creditId: null, chequeAmount: 0, creditAmount: 0 }

    const updateCreditId =
      options.updateCreditId ??
      existingChildren.creditId ??
      collectingCreditId ??
      null
    const updateChequeId =
      options.updateChequeId ??
      existingChildren.chequeId ??
      (loadedBill?.payType === 'cheque' && loadedBill?.status === 'pending'
        ? loadedPendingId
        : null) ??
      (collectingChequeId && !chequeCollectCreditMode ? collectingChequeId : null) ??
      null

    const creatingCredit =
      options.credit && creditSplitAmount > 0 && !updateCreditId
    const creatingCheque =
      options.cheque && chequeSplitAmount > 0 && !updateChequeId

    if ((creatingCredit || creatingCheque) && !splitSaleId) {
      splitSaleId = crypto.randomUUID()
      if (collected > 0) {
        const advanceAppliedNow =
          useCustomerAdvance && advanceApplyAmount > 0 && !balanceOnlyMode
            ? advanceApplyAmount
            : 0
        recordSale({
          id: splitSaleId,
          billAmount:
            advanceAppliedNow > 0
              ? billCollectTarget
              : Math.max(collected, creditSplitAmount + chequeSplitAmount + collected),
          originalBillAmount: deductDraftReturns
            ? typedBillAmount
            : Math.max(billAmount, billCollectTarget),
          paidAmount: cashSplitAmount,
          changeAmount: 0,
          payType: 'split',
          cashAmount: cashSplitAmount || undefined,
          bankAmount: bankSplitAmount || undefined,
          chequeAmount: parentChequeAmount,
          // Credit/cheque pending live on children — do not also store on parent.
          creditAmount: creditGoesToChild ? undefined : parentCreditAmount,
          chequeApproved: parentChequeApproved,
          customerName: name,
          customerAdvanceApplied: mergedCustomerAdvanceApplied(advanceAppliedNow),
          status: 'paid',
        })
      }
    }

    if (options.credit && creditSplitAmount > 0) {
      if (updateCreditId) {
        updateCreditPendingBill(updateCreditId, name)
      } else if (splitSaleId) {
        const splitBill = data.sales.find((sale) => sale.id === splitSaleId)
        if (splitBill && isCreditPendingBill(splitBill)) {
          updateCreditPendingBill(splitSaleId, name)
        } else {
          recordSale({
            billAmount: creditSplitAmount,
            originalBillAmount: deductDraftReturns ? typedBillAmount : billAmount,
            paidAmount: 0,
            changeAmount: 0,
            payType: 'credit',
            pendingPayType: 'credit',
            customerName: name,
            parentSplitId: splitSaleId ?? undefined,
            status: 'pending',
          })
        }
      } else {
        recordSale({
          billAmount: creditSplitAmount,
          originalBillAmount: deductDraftReturns ? typedBillAmount : billAmount,
          paidAmount: 0,
          changeAmount: 0,
          payType: 'credit',
          pendingPayType: 'credit',
          customerName: name,
          parentSplitId: splitSaleId ?? undefined,
          status: 'pending',
        })
      }
    }
    if (options.cheque && chequeSplitAmount > 0) {
      if (updateChequeId) {
        updateChequePendingBill(updateChequeId, name)
      } else {
        recordSale({
          billAmount: chequeSplitAmount,
          originalBillAmount: deductDraftReturns ? typedBillAmount : billAmount,
          paidAmount: 0,
          changeAmount: 0,
          payType: 'cheque',
          pendingPayType: 'cheque',
          chequeAmount: chequeSplitAmount,
          customerName: name,
          parentSplitId: splitSaleId ?? undefined,
          status: 'pending',
        })
      }
    }
  }

  function saveSplitCollected(
    name: string | undefined,
    options: {
      chequeToBank?: boolean
      createCreditPending?: boolean
      createChequePending?: boolean
    },
  ) {
    if (splitPaidTotal > splitTotal || splitExcess > 0) return undefined

    const chequeToBank = options.chequeToBank ?? false
    const createCreditPending = options.createCreditPending ?? false
    const createChequePending = options.createChequePending ?? false
    // Only treat cheque as part of THIS save when the user actually entered a cheque slice.
    const chequeSliceActive = chequeSplitAmount > 0.01 || createChequePending
    const approvedChequeNow =
      chequeSliceActive && splitChequeApprovedAmount > 0 ? splitChequeApprovedAmount : 0
    // Cheque pending child owns that leg — parent must not also store it (history/bank 2×).
    const chequeOnParentOnly = chequeToBank && !createChequePending && chequeSliceActive
    const bankAmount = chequeOnParentOnly
      ? bankSplitAmount + chequeSplitAmount
      : bankSplitAmount
    const parentChequeAmount = chequeOnParentOnly
      ? chequeSplitAmount || approvedChequeNow || undefined
      : createChequePending && chequeSplitAmount > 0
        ? approvedChequeNow > 0
          ? approvedChequeNow
          : undefined
        : approvedChequeNow > 0
          ? approvedChequeNow
          : undefined
    const parentChequeApproved = Boolean(
      parentChequeAmount && (chequeOnParentOnly || approvedChequeNow > 0),
    )
    const splitSaleId = loadedPendingId ?? crypto.randomUUID()

    const splitCashChangeAmount =
      cashSplitAmount > 0 ? Math.max(0, giveAmount - cashSplitAmount) : 0

    const parentCreditOnCollect =
      createCreditPending && creditSplitAmount > 0
        ? undefined
        : creditSplitAmount > 0
          ? creditSplitAmount
          : undefined

    const advanceAppliedNow =
      useCustomerAdvance && advanceApplyAmount > 0 && !balanceOnlyMode
        ? advanceApplyAmount
        : 0
    // Settled face = advance + cash/bank/cheque collected + open credit/cheque pending.
    const splitBillAmount =
      advanceAppliedNow > 0
        ? billCollectTarget
        : splitTotal
    const settledOriginalBill = deductDraftReturns
      ? typedBillAmount
      : Math.max(billAmount, splitBillAmount + advanceAppliedNow)
    const salePayload = {
      billAmount: splitBillAmount,
      originalBillAmount: settledOriginalBill,
      paidAmount: cashSplitAmount,
      changeAmount: splitCashChangeAmount,
      payType: 'split' as const,
      cashAmount: cashSplitAmount,
      bankAmount,
      chequeAmount: parentChequeAmount,
      creditAmount: parentCreditOnCollect,
      chequeApproved: parentChequeApproved || undefined,
      customerName: name,
      customerAdvanceApplied: mergedCustomerAdvanceApplied(advanceAppliedNow),
    }

    const loadedBill = loadedPendingId
      ? data.sales.find((sale) => sale.id === loadedPendingId)
      : undefined
    const loadedPendingOpen =
      Boolean(loadedPendingId && loadedBill?.status === 'pending')
    const isPaidBillEdit = Boolean(loadedPendingId && loadedBill?.status === 'paid')

    if (isPaidBillEdit && loadedPendingId) {
      savePaidBillEdit(loadedPendingId, name, {
        originalBillAmount: deductDraftReturns ? typedBillAmount : billAmount,
        billAmount: splitTotal,
        paidAmount: cashSplitAmount,
        changeAmount: splitCashChangeAmount,
        payType: 'split',
        cashAmount: cashSplitAmount > 0 ? cashSplitAmount : undefined,
        bankAmount: bankAmount > 0 ? bankAmount : undefined,
        chequeAmount: parentChequeAmount,
        creditAmount: creditSplitAmount > 0 ? creditSplitAmount : undefined,
        chequeApproved: parentChequeApproved || undefined,
        creditPending: options.createCreditPending ? creditSplitAmount : 0,
        chequePending: createChequePending ? chequeSplitAmount : 0,
      })
      return splitSaleId
    }

    const realizedCollect =
      cashSplitAmount +
      bankSplitAmount +
      (chequeSliceActive && approvedChequeNow > 0 ? chequeSplitAmount : 0)

    if (loadedPendingOpen && loadedPendingId) {
      if (realizedCollect > 0) {
        collectPendingSale(loadedPendingId, {
          ...salePayload,
          // collectPending must carry advance applied on the settled parent.
          customerAdvanceApplied: salePayload.customerAdvanceApplied,
        })
      } else {
        updatePendingSale(loadedPendingId, {
          billAmount: splitBillAmount,
          originalBillAmount: salePayload.originalBillAmount,
          customerName: name,
          payType: 'split',
          cashAmount: cashSplitAmount || undefined,
          bankAmount: bankSplitAmount || undefined,
          chequeAmount: parentChequeAmount,
          creditAmount: parentCreditOnCollect,
          chequeApproved: parentChequeApproved || undefined,
        })
      }
    } else if (!loadedPendingId) {
      recordSale({
        ...salePayload,
        id: splitSaleId,
        paidAmount: realizedCollect > 0 ? cashSplitAmount : 0,
        changeAmount: realizedCollect > 0 ? splitCashChangeAmount : 0,
        status: realizedCollect > 0 ? 'paid' : 'pending',
      })
    }

    const parentSplitId = loadedPendingOpen ? loadedPendingId! : splitSaleId
    const existingChildren = findSplitChildPending(data.sales, parentSplitId)

    recordSplitPendingBills(name, {
      credit: options.createCreditPending ?? false,
      cheque: options.createChequePending ?? false,
      splitSaleId: parentSplitId,
      updateCreditId: collectingCreditId ?? existingChildren.creditId,
      updateChequeId:
        (loadedBill?.payType === 'cheque' && loadedBill?.status === 'pending'
          ? loadedPendingId
          : null) ??
        existingChildren.chequeId ??
        (collectingChequeId && !chequeCollectCreditMode ? collectingChequeId : null),
    })

    return splitSaleId
  }

  function handleSplitCreditPending() {
    if (!canSendSplitCreditPending) return
    const name = getCustomerName() || undefined
    const activeCreditCollectId = collectingCreditId ?? effectiveCollectingCreditId

    if (activeCreditCollectId) {
      if (payType === 'split') {
        if (cashSplitAmount + bankSplitAmount > 0) {
          recordCreditCollection(name, activeCreditCollectId)
        }
        if (chequeSplitAmount > 0) {
          persistCreditCollectChequePending(name, activeCreditCollectId)
        }
        updateCreditPendingBill(activeCreditCollectId, name)
        flashSaved('pending')
        return
      }
      if (recordCreditCollection(name, activeCreditCollectId)) {
        finishCreditCollection()
        return
      }
      updateCreditPendingBill(activeCreditCollectId, name)
      flashSaved('pending')
      return
    }

    if (activeChequeCollectId && !chequeCollectCreditMode) {
      const collected = cashSplitAmount + bankSplitAmount + chequeSplitAmount
      if (collected > 0) {
        recordChequeCollection(name, activeChequeCollectId)
      }
      if (creditSplitAmount > 0) {
        persistChequeCollectCreditPending(name, activeChequeCollectId)
      }
      flashSaved('pending')
      return
    }

    if (isSplitComplete) {
      saveSplitCollected(name, { createCreditPending: true })
    } else {
      recordSplitPendingBills(name, { credit: true, cheque: false })
    }
    flashSaved('pending')
  }

  function handleSplitChequePending() {
    if (!canSendSplitChequePending) return
    const name = getCustomerName() || undefined
    const loadedBill = loadedPendingId
      ? data.sales.find((sale) => sale.id === loadedPendingId)
      : undefined
    const isLoadedChequePending =
      loadedBill?.payType === 'cheque' && loadedBill?.status === 'pending'

    if (collectingCreditId) {
      if (cashSplitAmount + bankSplitAmount > 0) {
        recordCreditCollection(name, collectingCreditId)
      }
      persistCreditCollectChequePending(name, collectingCreditId)
      updateCreditPendingBill(collectingCreditId, name)
      flashSaved('pending')
      return
    }

    if (isLoadedChequePending && loadedPendingId) {
      updateChequePendingBill(loadedPendingId, name)
      flashSaved('pending')
      return
    }

    if (isSplitComplete) {
      saveSplitCollected(name, { createChequePending: true })
    } else {
      recordSplitPendingBills(name, { credit: false, cheque: true })
    }
    flashSaved('pending')
  }

  function handleSplitCreditChequePending() {
    if (!canSendSplitBothPending) return
    const name = getCustomerName() || undefined
    if (isSplitComplete || loadedPendingId) {
      saveSplitCollected(name, { createCreditPending: true, createChequePending: true })
    } else {
      recordSplitPendingBills(name, { credit: true, cheque: true })
    }
    flashSaved('pending')
  }

  function handleApproveSiblingCheque() {
    if (!canApproveSiblingCheque || !siblingChequePendingId) return
    const name = getCustomerName() || undefined
    const amount = splitSiblingChequePending

    collectChequePayment(siblingChequePendingId, {
      dueAmount: amount,
      collected: amount,
      changeAmount: 0,
      payType: 'cheque',
      chequeAmount: amount,
      chequeApproved: true,
      bankAmount: amount,
      customerName: name,
    })

    setSplitChequeApprovedAmount(amount)
    setSplitSiblingChequePending(0)
    setSiblingChequePendingId(null)
    setChequeSplitStr('')
    setActiveField('cashSplit')
    flashSaved('collect', false)
  }

  function handleSplitChequeApprove() {
    if (!canSplitChequeApprove) return
    const name = getCustomerName() || undefined
    const approvedCheque = chequeSplitAmount
    const loadedBill = loadedPendingId
      ? data.sales.find((sale) => sale.id === loadedPendingId)
      : undefined
    const isLoadedChequePending =
      loadedBill?.payType === 'cheque' && loadedBill?.status === 'pending'
    const keepCreditOpen =
      splitHasCredit &&
      creditSplitAmount > 0 &&
      splitSiblingCreditPending === 0 &&
      !isLoadedChequePending

    if (isLoadedChequePending && loadedPendingId) {
      const due = loadedBill?.billAmount ?? approvedCheque
      collectChequePayment(loadedPendingId, {
        dueAmount: due,
        collected: Math.min(approvedCheque, due),
        changeAmount: 0,
        payType: 'cheque',
        chequeAmount: Math.min(approvedCheque, due),
        chequeApproved: true,
        bankAmount: Math.min(approvedCheque, due),
        customerName: name,
      })
      flashSaved('collect')
      return
    }

    if (collectingCreditId) {
      const creditBill = data.sales.find((sale) => sale.id === collectingCreditId)
      const due = creditBill?.billAmount ?? approvedCheque
      const slice = Math.min(approvedCheque, due)
      collectCreditPayment(collectingCreditId, {
        dueAmount: due,
        collectTarget: due,
        collected: slice,
        changeAmount: 0,
        payType: 'cheque',
        chequeAmount: slice,
        chequeApproved: true,
        customerName: name,
      })
      flashSaved('collect')
      return
    }

    saveSplitCollected(name, {
      chequeToBank: true,
      createCreditPending: keepCreditOpen,
      createChequePending: false,
    })

    if (keepCreditOpen) {
      setSplitChequeApprovedAmount(approvedCheque)
      setChequeSplitStr('')
      setCashSplitStr('')
      setBankSplitStr('')
      setPaidStr('')
      setGiveStr('')
      setLoadedPendingId(null)
      flashSaved('collect', false)
      return
    }

    flashSaved('collect')
  }

  function recordCreditCollection(name?: string, creditId?: string | null): boolean {
    const targetId = creditId ?? collectingCreditId ?? effectiveCollectingCreditId
    if (!targetId) return false

    const creditCollectTarget = effectiveCollectTarget(creditCollectDueAmount, roundOffAmount)

    const collected =
      payType === 'split'
        ? cashSplitAmount + bankSplitAmount
        : payType === 'cash' || payType === 'bank' || payType === 'cheque'
          ? paidAmount
          : 0

    if (collected <= 0) return false

    if (payType === 'split') {
      collectCreditPayment(targetId, {
        dueAmount: creditCollectDueAmount,
        collectTarget: creditCollectTarget,
        collected,
        changeAmount:
          cashSplitAmount > 0 ? Math.max(0, giveAmount - cashSplitAmount) : 0,
        payType:
          cashSplitAmount > 0 && bankSplitAmount > 0
            ? 'split'
            : bankSplitAmount > 0
              ? 'bank'
              : 'cash',
        cashAmount: cashSplitAmount > 0 ? cashSplitAmount : undefined,
        bankAmount: bankSplitAmount > 0 ? bankSplitAmount : undefined,
        customerName: name,
      })
      return true
    }

    const cashAmount = payType === 'cash' ? paidAmount : 0
    const bankAmount = payType === 'bank' ? paidAmount : 0
    const chequeAmount = payType === 'cheque' ? paidAmount : 0

    collectCreditPayment(targetId, {
      dueAmount: creditCollectDueAmount,
      collectTarget: creditCollectTarget,
      collected,
      changeAmount: payType === 'cash' ? changeAmount : 0,
      payType: payType === 'credit' ? 'cash' : payType,
      cashAmount: cashAmount > 0 ? cashAmount : undefined,
      bankAmount: bankAmount > 0 ? bankAmount : undefined,
      chequeAmount: chequeAmount > 0 ? chequeAmount : undefined,
      chequeApproved: payType === 'cheque' ? true : undefined,
      customerName: name,
    })
    return true
  }

  function recordChequeCollection(name?: string, chequeId?: string | null): boolean {
    const targetId = chequeId ?? collectingChequeId ?? effectiveCollectingChequeId
    if (!targetId) return false

    const chequeCollectTarget = effectiveCollectTarget(chequeCollectDueAmount, roundOffAmount)

    const collected =
      payType === 'split'
        ? cashSplitAmount + bankSplitAmount + chequeSplitAmount
        : payType === 'cash' || payType === 'bank' || payType === 'cheque'
          ? paidAmount
          : 0

    if (collected <= 0) return false

    const submitPayment = collectChequePayment

    if (payType === 'split') {
      submitPayment(targetId, {
        dueAmount: chequeCollectDueAmount,
        collectTarget: chequeCollectTarget,
        collected,
        changeAmount:
          cashSplitAmount > 0 ? Math.max(0, giveAmount - cashSplitAmount) : 0,
        payType:
          cashSplitAmount > 0 && (bankSplitAmount > 0 || chequeSplitAmount > 0)
            ? 'split'
            : bankSplitAmount > 0 && chequeSplitAmount > 0
              ? 'split'
              : chequeSplitAmount > 0
                ? 'cheque'
                : bankSplitAmount > 0
                  ? 'bank'
                  : 'cash',
        cashAmount: cashSplitAmount > 0 ? cashSplitAmount : undefined,
        bankAmount:
          bankSplitAmount > 0
            ? bankSplitAmount
            : chequeSplitAmount > 0
              ? chequeSplitAmount
              : undefined,
        chequeAmount: chequeSplitAmount > 0 ? chequeSplitAmount : undefined,
        chequeApproved:
          bankSplitAmount > 0 || chequeSplitAmount > 0 ? true : undefined,
        customerName: name,
      })
      return true
    }

    const cashAmount = payType === 'cash' ? paidAmount : 0
    const bankAmount = payType === 'bank' ? paidAmount : 0
    const chequeAmount = payType === 'cheque' ? paidAmount : 0

    submitPayment(targetId, {
      dueAmount: chequeCollectDueAmount,
      collectTarget: chequeCollectTarget,
      collected,
      changeAmount: payType === 'cash' ? changeAmount : 0,
      payType: payType === 'credit' ? 'cash' : payType,
      cashAmount: cashAmount > 0 ? cashAmount : undefined,
      // Mirror cheque into bankAmount so approve path always clears to bank once.
      bankAmount:
        bankAmount > 0 ? bankAmount : chequeAmount > 0 ? chequeAmount : undefined,
      chequeAmount: chequeAmount > 0 ? chequeAmount : undefined,
      chequeApproved:
        payType === 'cheque' || payType === 'bank' ? true : undefined,
      customerName: name,
    })
    return true
  }

  function finishCreditCollection() {
    flashSaved('collect')
  }

  useEffect(() => () => cancelCreditExitTimer(), [])

  useEffect(() => {
    if (!collectingCreditId || payType !== 'cash') return
    if (paidAmount <= 0) return
    setGiveStr((prev) => {
      const give = parseAmount(prev)
      return give >= paidAmount ? prev : paidStr
    })
  }, [collectingCreditId, payType, paidAmount, paidStr])

  function handleSavePending() {
    if (!canSavePending) return

    const name = getCustomerName() || undefined
    const activeCreditCollectId = collectingCreditId ?? effectiveCollectingCreditId

    if (activeCreditCollectId) {
      if (payType === 'cheque') {
        if (paidAmount <= 0) return
        convertCreditPendingToCheque(activeCreditCollectId, name)
        flashSaved('pending')
        return
      }
      if (payType === 'split') {
        if (cashSplitAmount + bankSplitAmount > 0) {
          recordCreditCollection(name, activeCreditCollectId)
        }
        if (chequeSplitAmount > 0) {
          persistCreditCollectChequePending(name, activeCreditCollectId)
        }
        updateCreditPendingBill(activeCreditCollectId, name)
        flashSaved('pending')
        return
      }
      if (recordCreditCollection(name, activeCreditCollectId)) {
        finishCreditCollection()
        return
      }
      updateCreditPendingBill(activeCreditCollectId, name)
      flashSaved('pending')
      return
    }

    if (activeChequeCollectId) {
      if (payType === 'credit') {
        if (paidAmount <= 0) return
        convertChequePendingToCredit(activeChequeCollectId, name)
        flashSaved('pending')
        return
      }
      if (payType === 'split') {
        if (cashSplitAmount + bankSplitAmount > 0) {
          recordChequeCollection(name, activeChequeCollectId)
        }
        if (creditSplitAmount > 0) {
          persistChequeCollectCreditPending(name, activeChequeCollectId)
        } else if (chequeSplitAmount > 0) {
          updateChequePendingBill(activeChequeCollectId, name)
        }
      } else if (payType === 'cheque' && paidAmount > 0) {
        updateChequePendingBill(activeChequeCollectId, name)
      }
      flashSaved('pending')
      return
    }

    const loadedBill = loadedPendingId
      ? data.sales.find((sale) => sale.id === loadedPendingId)
      : undefined

    if (loadedBill?.status === 'pending' && loadedBill.payType === 'cheque') {
      updateChequePendingBill(loadedPendingId!, name)
      flashSaved('pending')
      return
    }

    if (loadedBill?.status === 'pending' && isCreditPendingBill(loadedBill)) {
      if (payType === 'cheque') {
        if (paidAmount <= 0) return
        convertCreditPendingToCheque(loadedBill.id, name)
        flashSaved('pending')
        return
      }
      if (recordCreditCollection(name, loadedBill.id)) {
        finishCreditCollection()
        return
      }
      updateCreditPendingBill(loadedBill.id, name)
      flashSaved('pending')
      return
    }

    const pendingPayload = buildPendingPayload()

    if (loadedPendingId) {
      updatePendingSale(loadedPendingId, pendingPayload)
      if (
        payType === 'split' &&
        (creditSplitAmount > 0 || chequeSplitAmount > 0) &&
        !(loadedBill && isCreditPendingBill(loadedBill))
      ) {
        recordSplitPendingBills(name, { splitSaleId: loadedPendingId })
      }
    } else if (payType === 'split') {
      const newId = crypto.randomUUID()
      recordSale({
        id: newId,
        ...pendingPayload,
        paidAmount: pendingPayload.paidAmount ?? 0,
        changeAmount: 0,
        status: 'pending',
      })
      recordSplitPendingBills(name, { splitSaleId: newId })
    } else {
      recordSale({
        ...pendingPayload,
        paidAmount: pendingPayload.paidAmount ?? 0,
        changeAmount: 0,
        status: 'pending',
        pendingPayType:
          payType === 'credit' || payType === 'cheque' ? payType : undefined,
      })
    }

    flashSaved('pending')
  }

  function savePaidBillEdit(
    id: string,
    name: string | undefined,
    payment: {
      originalBillAmount: number
      billAmount: number
      paidAmount: number
      changeAmount: number
      payType: PayType
      cashAmount?: number
      bankAmount?: number
      chequeAmount?: number
      creditAmount?: number
      chequeApproved?: boolean
      creditPending?: number
      chequePending?: number
    },
  ) {
    editPaidSalePayment(id, {
      originalBillAmount: payment.originalBillAmount,
      billAmount: payment.billAmount,
      paidAmount: payment.paidAmount,
      changeAmount: payment.changeAmount,
      payType: payment.payType,
      cashAmount: payment.cashAmount,
      bankAmount: payment.bankAmount,
      chequeAmount: payment.chequeAmount,
      creditAmount: payment.creditAmount,
      chequeApproved: payment.chequeApproved,
      creditPending: payment.creditPending,
      chequePending: payment.chequePending,
      customerName: name,
    })
  }

  function handleSave() {
    if (!isValid) return

    const name = getCustomerName() || undefined
    const activeCreditCollectId = collectingCreditId ?? effectiveCollectingCreditId

    if (activeCreditCollectId) {
      if (payType === 'split') {
        if (chequeSplitAmount > 0 && canSplitChequeApprove) {
          handleSplitChequeApprove()
          return
        }
        if (canApproveSiblingCheque) {
          handleApproveSiblingCheque()
          return
        }
        if (cashSplitAmount + bankSplitAmount > 0) {
          if (recordCreditCollection(name, activeCreditCollectId)) {
            finishCreditCollection()
          }
        }
        return
      }
      if (recordCreditCollection(name, activeCreditCollectId)) {
        finishCreditCollection()
      }
      return
    }

    if (activeChequeCollectId) {
      if (recordChequeCollection(name, activeChequeCollectId)) {
        flashSaved('collect')
      }
      return
    }

    if (payType === 'split') {
      saveSplitCollected(name, {
        createCreditPending: splitHasCredit,
        createChequePending: splitHasChequePending,
      })
      flashSaved('collect')
      return
    }

    const cashAmount =
      advanceCoversBill ? 0 : payType === 'cash' ? paidAmount : 0
    const bankAmount = advanceCoversBill
      ? 0
      : payType === 'bank' || payType === 'cheque'
        ? paidAmount
        : 0
    const chequeAmount =
      advanceCoversBill ? 0 : payType === 'cheque' ? paidAmount : 0
    const creditAmount = 0
    const promptAdvanceRefundAfterCollect = advanceExcessAfterApply > 0.01
    const advanceAppliedNow =
      useCustomerAdvance && advanceApplyAmount > 0 ? advanceApplyAmount : 0
    // Always store the full settled bill when advance is used (not only the cash/bank balance).
    const settledBillAmount =
      advanceAppliedNow > 0 ? billCollectTarget : paidAmount
    const settledOriginalBill =
      deductDraftReturns
        ? typedBillAmount
        : Math.max(billAmount, settledBillAmount)

    const salePayload = {
      billAmount: settledBillAmount,
      originalBillAmount: settledOriginalBill,
      paidAmount: advanceCoversBill
        ? settledBillAmount
        : payType === 'bank' || payType === 'cheque'
          ? paidAmount
          : giveAmount,
      changeAmount: changeAmount,
      payType,
      cashAmount,
      bankAmount,
      chequeAmount,
      creditAmount,
      chequeApproved: payType === 'cheque' ? true : undefined,
      customerName: name,
      customerAdvanceApplied: mergedCustomerAdvanceApplied(advanceAppliedNow),
    }

    const loadedBill = loadedPendingId
      ? data.sales.find((sale) => sale.id === loadedPendingId)
      : undefined

    if (loadedPendingId && loadedBill?.status === 'paid') {
      const collectedTotal = cashAmount + bankAmount + chequeAmount
      const advanceOnBill = mergedCustomerAdvanceApplied(advanceAppliedNow) ?? 0
      const openCredit = Math.max(0, settledBillAmount - collectedTotal - advanceOnBill)
      savePaidBillEdit(loadedPendingId, name, {
        originalBillAmount: settledOriginalBill,
        billAmount: settledBillAmount,
        paidAmount: payType === 'bank' || payType === 'cheque' ? paidAmount : giveAmount,
        changeAmount,
        payType,
        cashAmount: cashAmount > 0 ? cashAmount : undefined,
        bankAmount: bankAmount > 0 ? bankAmount : undefined,
        chequeAmount: chequeAmount > 0 ? chequeAmount : undefined,
        chequeApproved: payType === 'cheque' ? true : undefined,
        creditPending: openCredit > 0 ? openCredit : 0,
      })
    } else if (loadedPendingId) {
      collectPendingSale(loadedPendingId, salePayload)
    } else {
      recordSale(salePayload)
    }
    flashSaved('collect')
    if (promptAdvanceRefundAfterCollect) setShowAdvanceRefundPrompt(true)
  }

  const saveLabel =
    savedAction === 'collect'
      ? '✓ Saved'
      : collectingCreditId
        ? payType === 'cheque'
          ? 'Approve\n& Bank'
          : payType === 'bank'
            ? 'Collect\nBank'
            : payType === 'cash'
              ? 'Collect\nCash'
              : chequeSplitAmount > 0 && cashSplitAmount === 0 && bankSplitAmount === 0
                ? 'Approve\n& Bank'
                : bankSplitAmount > 0 && cashSplitAmount === 0 && chequeSplitAmount === 0
                  ? 'Collect\nBank'
                  : 'Collect\nCash'
        : collectingChequeId
          ? payType === 'cheque'
            ? 'Approve\n& Bank'
            : payType === 'bank'
              ? 'Collect\nBank'
              : payType === 'cash'
                ? 'Collect\nCash'
                : chequeCollectCreditMode
                  ? bankSplitAmount > 0 && cashSplitAmount === 0 && chequeSplitAmount === 0
                    ? 'Collect\nBank'
                    : chequeSplitAmount > 0 && cashSplitAmount === 0 && bankSplitAmount === 0
                      ? 'Approve\n& Bank'
                      : 'Collect\nCash'
                  : chequeSplitAmount > 0 && cashSplitAmount === 0 && bankSplitAmount === 0
                    ? 'Approve\n& Bank'
                    : bankSplitAmount > 0 && cashSplitAmount === 0 && chequeSplitAmount === 0
                      ? 'Collect\nBank'
                      : 'Collect\nCash'
        : payType === 'cheque'
          ? 'Approve\n& Bank'
          : 'Save &\nCollect'

  function jumpToAmountField() {
    if (collectingBalanceBillId) {
      if (payType === 'cash') {
        setActiveField('give')
        return
      }
      if (payType === 'bank' || payType === 'cheque') {
        setActiveField('paid')
        return
      }
      setActiveField(nextUnlockedSplitField('cashSplit'))
      return
    }
    if (balanceOnlyMode && payType === 'split') {
      setActiveField(nextUnlockedSplitField('cashSplit'))
      return
    }
    if (balanceOnlyMode && payType === 'cheque' && !collectingBalanceBillId) {
      setActiveField('paid')
      return
    }
    if (payType === 'split') {
      if (billAmount > 0) {
        setPaymentStep(true)
        if (!paidStr && dueAmount > 0) setPaidStr(String(dueAmount))
        setActiveField('cashSplit')
      } else {
        setActiveField('bill')
      }
      return
    }
    if (payType === 'cash') {
      if (billAmount > 0) {
        setPaymentStep(true)
        setPaidStr(dueAmount > 0 ? String(dueAmount) : '')
        setGiveStr('')
        setActiveField('give')
      } else {
        setActiveField('bill')
      }
      return
    }
    if (billAmount > 0) openPaymentStep()
    else setActiveField('bill')
  }

  function openReturnModal() {
    const name =
      getCustomerName().trim() ||
      customerNameLedgerKey.trim() ||
      (loadedPendingBill
        ? getSaleCustomerName(loadedPendingBill, data.sales)?.trim() || ''
        : '')
    returnCreditAdvanceSessionRef.current = returnCreditsToAdvance
    returnSessionCustomerRef.current = name
    if (returnCreditsToAdvance) {
      setDraftReturns([])
    }
    setShowReturnModal(true)
  }

  function closeReturnModal() {
    returnCreditAdvanceSessionRef.current = false
    returnSessionCustomerRef.current = ''
    setShowReturnModal(false)
  }

  function handleReturnChange(returns: SaleReturnEntry[]) {
    const targetId =
      collectingCreditId ??
      effectiveCollectingCreditId ??
      collectingChequeId ??
      effectiveCollectingChequeId ??
      loadedPendingId

    if (targetId) {
      returnCreditAdvanceSessionRef.current = false
      replaceSaleReturns(targetId, returns)
      setDraftReturns(returns)
      return
    }

    const creditAdvanceSession = returnCreditAdvanceSessionRef.current
    const name =
      returnSessionCustomerRef.current.trim() ||
      getCustomerName().trim() ||
      customerNameLedgerKey.trim()

    const noBill =
      typedBillAmount <= 0 &&
      !loadedPendingId &&
      !balanceOnlyMode &&
      !collectingCreditId &&
      !effectiveCollectingCreditId &&
      !collectingChequeId &&
      !effectiveCollectingChequeId

    if ((creditAdvanceSession || noBill) && name && returns.length > 0) {
      const total = Math.round(returns.reduce((sum, row) => sum + row.amount, 0) * 100) / 100
      creditCustomerAdvanceFromReturn({
        customerName: name,
        amount: total,
        returnEntryId: returns[0]?.id,
        note: returns.map((row) => row.itemName).filter(Boolean).join(', '),
        returnEntries: returns,
        staffId: salesmanStaffId || undefined,
      })
      returnCreditAdvanceSessionRef.current = false
      returnSessionCustomerRef.current = ''
      setDraftReturns([])
      setShowReturnModal(false)
      // Return → advance only: clear customer and land on bill amount for the next entry.
      flashSaved('collect', false)
      clearBillAmounts()
      setPaymentStep(false)
      setPayType('cash')
      setLoadedPendingId(null)
      setCollectingCreditId(null)
      setCollectingChequeId(null)
      setCreditCollectDue(0)
      setChequeCollectDue(0)
      setBalanceDueAmount(null)
      setOriginalBillHint(null)
      setDraftReturns([])
      customerNameFieldRef.current?.setValue('')
      setCustomerNameLedgerKey('')
      setSalesmanStaffId('')
      setUseCustomerAdvance(true)
      setNameSectionFocus(false)
      clearPendingSection()
      customerNameFieldRef.current?.blur()
      setActiveField('bill')
      return
    }

    // Advance session without a customer name — keep modal open; do not stash as bill returns.
    if (creditAdvanceSession) {
      return
    }

    setDraftReturns(returns)
  }

  function focusNameSection() {
    setNameSectionFocus(true)
    clearPendingSection()
    customerNameFieldRef.current?.focus()
    customerNameFieldRef.current?.select()
  }

  function focusSalesmanSection() {
    clearPendingSection()
    setNameSectionFocus(false)
    salesmanPickerRef.current?.focus()
  }

  function focusPendingSection() {
    setPendingSectionFocus(true)
    setNameSectionFocus(false)
    customerNameFieldRef.current?.blur()

    const panel = pendingPanelRef.current
    if (panel) {
      panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      panel.focus()
    }

    if (billPendingBills.length === 0) {
      setHighlightedPendingIndex(null)
      return
    }

    if (loadedPendingId) {
      const idx = billPendingBills.findIndex((bill) => bill.id === loadedPendingId)
      setHighlightedPendingIndex(idx >= 0 ? idx : 0)
      return
    }

    setHighlightedPendingIndex(0)
  }

  function focusAmountSection() {
    const fromOtherSection =
      nameSectionFocus ||
      pendingSectionFocus ||
      customerNameFieldRef.current?.isFocused()

    setNameSectionFocus(false)
    clearPendingSection()
    customerNameFieldRef.current?.blur()

    if (fromOtherSection) {
      jumpToAmountField()
    } else {
      handleEnter()
    }
  }

  const focusNameRef = useRef(focusNameSection)
  const focusSalesmanRef = useRef(focusSalesmanSection)
  const focusPendingRef = useRef(focusPendingSection)
  const focusAmountRef = useRef(focusAmountSection)
  focusNameRef.current = focusNameSection
  focusSalesmanRef.current = focusSalesmanSection
  focusPendingRef.current = focusPendingSection
  focusAmountRef.current = focusAmountSection

  const lastCreditCollectStampRef = useRef<string | null>(null)
  const lastChequeCollectStampRef = useRef<string | null>(null)

  // After a persisted return on an open credit/cheque bill, refresh due fields.
  useEffect(() => {
    if (!loadedPendingId || !loadedPendingBill) return
    const returnCount = loadedPendingBill.returns?.length ?? 0
    if (returnCount === 0) return
    setDraftReturns([...(loadedPendingBill.returns ?? [])])
    if (!isCreditPendingBill(loadedPendingBill) && !isChequePendingBill(loadedPendingBill)) {
      return
    }
    const due = saleCreditBalanceDue(loadedPendingBill, tabSales)
    const gross = saleGrossBillAmount(loadedPendingBill)
    setBalanceDueAmount(due)
    setOriginalBillHint(gross !== due ? gross : null)
    setBillStr(String(due))
    if (isCreditPendingBill(loadedPendingBill)) {
      setCreditCollectDue(due)
      setCollectingCreditId(loadedPendingBill.id)
    }
    if (isChequePendingBill(loadedPendingBill)) {
      setChequeCollectDue(due)
      setCollectingChequeId(loadedPendingBill.id)
    }
  }, [
    loadedPendingId,
    loadedPendingBill,
    loadedPendingBill?.billAmount,
    loadedPendingBill?.updatedAt,
    tabSales,
  ])

  // Keep open credit/cheque dues in sync after partial credit ↔ cheque transfers.
  useEffect(() => {
    if (collectingCreditId) {
      const bill =
        collectingCreditBill ?? tabSales.find((sale) => sale.id === collectingCreditId)
      if (!bill) {
        const chequeChild = tabSales.find(
          (sale) =>
            sale.parentSplitId === collectingCreditId && isChequePendingSale(sale),
        )
        if (chequeChild) {
          const due = salePendingLegAmount(chequeChild)
          setCollectingCreditId(null)
          setCollectingChequeId(chequeChild.id)
          setLoadedPendingId(chequeChild.id)
          setChequeCollectDue(due)
          setBalanceDueAmount(due)
          setPayType('cheque')
          setPaidStr('')
          lastCreditCollectStampRef.current = null
        }
        return
      }
      if (!isCreditPendingSale(bill)) return
      const due = saleCreditBalanceDue(bill, tabSales)
      setCreditCollectDue((prev) => (prev === due ? prev : due))
      setBalanceDueAmount((prev) => (prev === due ? prev : due))
      const linkId = saleBalanceLinkId(bill) ?? bill.id
      const children = findSplitChildPending(tabSales, linkId)
      setSiblingChequePendingId(children.chequeId)
      setSplitSiblingChequePending(children.chequeAmount)
      const stamp = bill.updatedAt ?? bill.createdAt
      if (lastCreditCollectStampRef.current !== stamp) {
        lastCreditCollectStampRef.current = stamp
        if (payType === 'cheque') setPaidStr('')
      }
      return
    }

    if (collectingChequeId) {
      const bill = collectingChequeBill ?? tabSales.find((sale) => sale.id === collectingChequeId)
      if (!bill) {
        const creditChild = tabSales.find(
          (sale) =>
            sale.parentSplitId === collectingChequeId && isCreditPendingSale(sale),
        )
        if (creditChild) {
          const due = salePendingLegAmount(creditChild)
          setCollectingChequeId(null)
          setCollectingCreditId(creditChild.id)
          setLoadedPendingId(creditChild.id)
          setCreditCollectDue(due)
          setBalanceDueAmount(due)
          setPayType('split')
          setPaidStr('')
          setCashSplitStr('')
          setBankSplitStr('')
          setChequeSplitStr('')
          setCreditSplitStr('')
          setActiveField('cashSplit')
          lastChequeCollectStampRef.current = null
        }
        return
      }
      if (!isChequePendingSale(bill)) return
      const due = resolveChequeCollectDue(bill, tabSales)
      setChequeCollectDue((prev) => (prev === due ? prev : due))
      setBalanceDueAmount((prev) => (prev === due ? prev : due))
      const linkId = saleBalanceLinkId(bill) ?? bill.id
      const children = findSplitChildPending(tabSales, linkId)
      setSplitSiblingCreditPending(children.creditAmount)
      const stamp = bill.updatedAt ?? bill.createdAt
      if (lastChequeCollectStampRef.current !== stamp) {
        lastChequeCollectStampRef.current = stamp
        if (payType === 'credit') setPaidStr('')
      }
    }
  }, [
    collectingCreditId,
    collectingChequeId,
    collectingCreditSyncKey,
    collectingChequeSyncKey,
    collectLinkedSalesKey,
    payType,
    collectingCreditBill,
    collectingChequeBill,
    tabSales,
  ])

  const saveHandlerRef = useRef(handleSave)
  const savePendingHandlerRef = useRef(handleSavePending)
  const cyclePayTypeRef = useRef(cyclePayType)
  const openChequeRef = useRef(openChequeTab)
  const openCreditRef = useRef(openCreditTab)
  const chequePendingBillsRef = useRef(chequePendingBills)
  const creditPendingBillsRef = useRef(creditPendingBills)
  const highlightedChequeIndexRef = useRef(highlightedChequeIndex)
  const highlightedCreditIndexRef = useRef(highlightedCreditIndex)
  const activeChequeItemRef = useRef<HTMLButtonElement>(null)
  const activeCreditItemRef = useRef<HTMLButtonElement>(null)
  const chequeBarRef = useRef<HTMLDivElement>(null)
  const creditBarRef = useRef<HTMLDivElement>(null)
  const chequeListRef = useRef<HTMLUListElement>(null)
  const creditListRef = useRef<HTMLUListElement>(null)
  const chequeSearchInputRef = useRef<HTMLInputElement>(null)
  const creditSearchInputRef = useRef<HTMLInputElement>(null)
  const chequeScrollFromKeyboardRef = useRef(false)
  const creditScrollFromKeyboardRef = useRef(false)
  const pendingBillsRef = useRef(billPendingBills)
  const highlightedPendingIndexRef = useRef(highlightedPendingIndex)
  const selectPendingBillRef = useRef(selectPendingBill)
  saveHandlerRef.current = handleSave
  savePendingHandlerRef.current = handleSavePending
  cyclePayTypeRef.current = cyclePayType
  openChequeRef.current = openChequeTab
  openCreditRef.current = openCreditTab
  chequePendingBillsRef.current = filteredChequePendingBills
  creditPendingBillsRef.current = filteredCreditPendingBills
  highlightedChequeIndexRef.current = highlightedChequeIndex
  highlightedCreditIndexRef.current = highlightedCreditIndex
  pendingBillsRef.current = billPendingBills
  highlightedPendingIndexRef.current = highlightedPendingIndex
  selectPendingBillRef.current = selectPendingBill

  useEffect(() => {
    if (!routeActive || !pendingSectionFocus) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return

      const target = e.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return
        }
      }

      const bills = pendingBillsRef.current
      if (bills.length === 0) return

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setHighlightedPendingIndex((current) => {
          const idx = current ?? 0
          if (e.key === 'ArrowDown') return (idx + 1) % bills.length
          return (idx - 1 + bills.length) % bills.length
        })
        return
      }

      if (e.key === 'Enter') {
        const idx = highlightedPendingIndexRef.current
        if (idx == null || idx < 0 || idx >= bills.length) return
        e.preventDefault()
        selectPendingBillRef.current(bills[idx])
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [pendingSectionFocus, routeActive])

  useEffect(() => {
    if (!pendingSectionFocus || highlightedPendingIndex == null) return

    const panel = pendingPanelRef.current
    const billId = pendingBills[highlightedPendingIndex]?.id
    if (!panel || !billId) return

    const item = panel.querySelector(`[data-bill-id="${billId}"]`)
    item?.scrollIntoView({ block: 'nearest' })
  }, [pendingSectionFocus, highlightedPendingIndex, pendingBills])

  useEffect(() => {
    if (!routeActive || (!chequeListOpen && !creditListOpen)) return

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target
      if (!(target instanceof Node)) return
      if (chequeBarRef.current?.contains(target)) return
      if (creditBarRef.current?.contains(target)) return
      setChequeListOpen(false)
      setCreditListOpen(false)
      setHighlightedChequeIndex(-1)
      setHighlightedCreditIndex(-1)
      setChequeListKeyboardNav(false)
      setCreditListKeyboardNav(false)
    }

    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [chequeListOpen, creditListOpen, routeActive])

  useEffect(() => {
    if (!chequeListOpen) return
    const id = window.setTimeout(() => chequeSearchInputRef.current?.focus(), 0)
    return () => window.clearTimeout(id)
  }, [chequeListOpen])

  useEffect(() => {
    if (!creditListOpen) return
    const id = window.setTimeout(() => creditSearchInputRef.current?.focus(), 0)
    return () => window.clearTimeout(id)
  }, [creditListOpen])

  useEffect(() => {
    if (!routeActive || !chequeListOpen) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return

      const target = e.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName
        const inChequeBar = chequeBarRef.current?.contains(target)
        if (
          (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) &&
          !inChequeBar
        ) {
          return
        }
      }

      const bills = chequePendingBillsRef.current
      if (bills.length === 0) return

      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setChequeListKeyboardNav(true)
        chequeScrollFromKeyboardRef.current = true
        setHighlightedChequeIndex((current) => stepListHighlight(current, bills.length, 'down'))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setChequeListKeyboardNav(true)
        chequeScrollFromKeyboardRef.current = true
        setHighlightedChequeIndex((current) => stepListHighlight(current, bills.length, 'up'))
        return
      }
      if (e.key === 'Enter') {
        const idx = highlightedChequeIndexRef.current
        if (idx < 0 || idx >= bills.length) return
        e.preventDefault()
        selectPendingBillRef.current(bills[idx])
        setChequeListOpen(false)
        return
      }
      if (e.key === 'Escape') {
        setChequeListOpen(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [chequeListOpen, routeActive])

  useEffect(() => {
    if (!chequeListOpen || highlightedChequeIndex < 0) return
    if (!chequeScrollFromKeyboardRef.current) return
    chequeScrollFromKeyboardRef.current = false
    const item = activeChequeItemRef.current
    const list = chequeListRef.current
    if (!item || !list) return
    const itemTop = item.offsetTop
    const itemBottom = itemTop + item.offsetHeight
    if (itemTop < list.scrollTop) {
      list.scrollTop = itemTop
    } else if (itemBottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = itemBottom - list.clientHeight
    }
  }, [chequeListOpen, highlightedChequeIndex])

  useEffect(() => {
    if (!routeActive || !creditListOpen) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return

      const target = e.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName
        const inCreditBar = creditBarRef.current?.contains(target)
        if (
          (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) &&
          !inCreditBar
        ) {
          return
        }
      }

      const bills = creditPendingBillsRef.current
      if (bills.length === 0) return

      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setCreditListKeyboardNav(true)
        creditScrollFromKeyboardRef.current = true
        setHighlightedCreditIndex((current) => stepListHighlight(current, bills.length, 'down'))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setCreditListKeyboardNav(true)
        creditScrollFromKeyboardRef.current = true
        setHighlightedCreditIndex((current) => stepListHighlight(current, bills.length, 'up'))
        return
      }
      if (e.key === 'Enter') {
        const idx = highlightedCreditIndexRef.current
        if (idx < 0 || idx >= bills.length) return
        e.preventDefault()
        selectPendingBillRef.current(bills[idx])
        setCreditListOpen(false)
        return
      }
      if (e.key === 'Escape') {
        setCreditListOpen(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [creditListOpen, routeActive])

  useEffect(() => {
    if (!creditListOpen || highlightedCreditIndex < 0) return
    if (!creditScrollFromKeyboardRef.current) return
    creditScrollFromKeyboardRef.current = false
    const item = activeCreditItemRef.current
    const list = creditListRef.current
    if (!item || !list) return
    const itemTop = item.offsetTop
    const itemBottom = itemTop + item.offsetHeight
    if (itemTop < list.scrollTop) {
      list.scrollTop = itemTop
    } else if (itemBottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = itemBottom - list.clientHeight
    }
  }, [creditListOpen, highlightedCreditIndex])

  useEffect(() => {
    if (!routeActive) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || !e.altKey || e.ctrlKey || e.metaKey) return

      if (e.code === 'KeyS') {
        if (showReturnModal || showAdvanceCreateModal) return
        if (!isValid) return
        e.preventDefault()
        saveHandlerRef.current()
        return
      }

      if (e.code === 'KeyB') {
        if (!canSavePending) return
        e.preventDefault()
        savePendingHandlerRef.current()
        return
      }

      if (e.code === 'KeyA') {
        e.preventDefault()
        cyclePayTypeRef.current()
        return
      }

      if (e.code === 'KeyC') {
        e.preventDefault()
        openChequeRef.current()
        return
      }

      if (e.code === 'KeyT') {
        e.preventDefault()
        openCreditRef.current()
        return
      }

      if (e.code === 'KeyN') {
        e.preventDefault()
        focusNameRef.current()
        return
      }

      if (e.code === 'KeyM') {
        e.preventDefault()
        focusSalesmanRef.current()
        return
      }

      if (e.code === 'KeyW') {
        e.preventDefault()
        focusPendingRef.current()
        return
      }

      if (e.code === 'KeyE') {
        e.preventDefault()
        focusAmountRef.current()
        return
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isSaving, isValid, canSavePending, routeActive, showReturnModal, showAdvanceCreateModal])

  const payTypeChipValue: PayType = payType

  const creditCollectGridClass = ''

  const chequeCollectGridClass = ''

  return (
    <div className="counter-page">
      <div className="counter-body">
        <div className="counter-main">
          <div className="counter-top">
            {showBalanceBreakdown ? (
              <div className="counter-return-strip" aria-live="polite">
                <span>
                  <em>Original</em>
                  {formatMoney(returnGrossDisplay)}
                </span>
                <span className="counter-return-strip__paid">
                  <em>Paid</em>
                  {formatMoney(paidSoFarDisplay)}
                </span>
                <span>
                  <em>Return</em>
                  {returnTotalDisplay > 0 ? `−${formatMoney(returnTotalDisplay)}` : formatMoney(0)}
                </span>
                <strong>
                  <em>To pay</em>
                  {formatMoney(balanceToPayDisplay)}
                </strong>
              </div>
            ) : null}
            <div
              className={`counter-amounts ${
                showFullSplitGrid
                  ? 'counter-amounts--split'
                  : creditCollectGridClass || chequeCollectGridClass
              }`}
            >
            {balanceOnlyMode ? (
              <div className="counter-readonly counter-readonly--balance">
                <span className="counter-readonly-label">
                  {collectingCreditId || effectiveCollectingCreditId
                    ? 'To Pay'
                    : collectingChequeId || effectiveCollectingChequeId
                      ? 'Cheque due'
                      : 'Balance'}
                </span>
                <span className="counter-readonly-value">
                  {formatMoney(balanceToPayDisplay)}
                </span>
                {collectingCreditId && creditCollectCustomerName ? (
                  <span className="counter-balance-hint counter-balance-hint--customer">
                    {creditCollectCustomerName}
                  </span>
                ) : null}
                {collectingCreditId && payType === 'cheque' ? (
                  <span className="counter-balance-hint">
                    Move to cheque pending · Alt+B
                  </span>
                ) : null}
                {activeChequeCollectId && payType === 'credit' ? (
                  <span className="counter-balance-hint">
                    Move to credit pending · Alt+B
                  </span>
                ) : null}
                {(collectingCreditId ||
                  effectiveCollectingCreditId ||
                  activeChequeCollectId) &&
                (payType === 'cash' || payType === 'bank') ? (
                  <span className="counter-balance-hint">
                    Record {payType === 'cash' ? 'cash' : 'bank'} payment · Alt+S
                  </span>
                ) : null}
              </div>
            ) : (
            <AmountDisplay
              label="Bill"
              value={billStr}
              active={activeField === 'bill'}
              onSelect={() => {
                setNameSectionFocus(false)
                clearPendingSection()
                setActiveField('bill')
              }}
              compact
              shortcutHint="Alt+E"
            />
            )}
            {hideChequeSplitGive ? null : payType === 'split' ? (
              showSplitCashGive ? (
              <AmountDisplay
                label="Amount Tendered"
                value={giveStr}
                active={activeField === 'give'}
                onSelect={() => {
                  setNameSectionFocus(false)
                  clearPendingSection()
                  setActiveField('give')
                }}
                compact
              />
              ) : (
              <div className="counter-readonly counter-readonly--na">
                <span className="counter-readonly-label">Amount Tendered</span>
                <span className="counter-readonly-value">—</span>
              </div>
              )
            ) : needsGive(payType) ? (
              <AmountDisplay
                label="Customer Give"
                value={giveStr}
                active={activeField === 'give'}
                onSelect={() => {
                  setNameSectionFocus(false)
                  clearPendingSection()
                  setActiveField('give')
                }}
                compact
                highlightPaid={parseAmount(giveStr) > 0}
              />
            ) : (
              <div className="counter-readonly counter-readonly--na">
                <span className="counter-readonly-label">Customer Give</span>
                <span className="counter-readonly-value">—</span>
              </div>
            )}
            {showFullSplitGrid ? (
              <>
                <AmountDisplay
                  label="Cash"
                  value={
                    cashShowsCreditPaid
                      ? formatSplitPart(splitCreditPaidCash)
                      : cashSplitStr
                  }
                  active={cashShowsCreditPaid ? false : activeField === 'cashSplit'}
                  onSelect={() => {
                    if (!splitFieldLocked.cash) setActiveField('cashSplit')
                  }}
                  locked={splitFieldLocked.cash}
                  approved={cashShowsCreditPaid}
                  priorApprovedAmount={
                    splitParentCashPrior > 0 && cashSplitAmount <= 0 && !cashShowsCreditPaid
                      ? splitParentCashPrior
                      : undefined
                  }
                  remainingAmount={creditCollectRemaining}
                  compact
                />
                <AmountDisplay
                  label="Bank"
                  value={
                    bankShowsCreditPaid
                      ? formatSplitPart(splitCreditPaidBank)
                      : bankSplitStr
                  }
                  active={bankShowsCreditPaid ? false : activeField === 'bankSplit'}
                  onSelect={() => {
                    if (!splitFieldLocked.bank) setActiveField('bankSplit')
                  }}
                  locked={splitFieldLocked.bank}
                  approved={bankShowsCreditPaid}
                  remainingAmount={creditCollectRemaining}
                  compact
                />
                <AmountDisplay
                  label="Cheque"
                  value={
                    splitChequeApprovedAmount > 0 &&
                    chequeSplitAmount <= 0 &&
                    splitSiblingChequePending <= 0
                      ? formatSplitPart(splitChequeApprovedAmount)
                      : chequeShowsCreditPaid
                        ? formatSplitPart(splitCreditPaidCheque)
                        : chequeSplitStr
                  }
                  active={
                    splitChequeApprovedAmount > 0 &&
                    chequeSplitAmount <= 0 &&
                    splitSiblingChequePending <= 0
                      ? false
                      : chequeShowsCreditPaid
                        ? false
                        : activeField === 'chequeSplit'
                  }
                  onSelect={() => {
                    if (splitFieldLocked.cheque) return
                    if (isChequeCollectSplit && activeField === 'chequeSplit') {
                      const other =
                        cashSplitAmount + bankSplitAmount + creditSplitAmount
                      const room = Math.max(0, splitTotal - other)
                      if (chequeSplitAmount <= 0 && room > 0) {
                        setChequeSplitStr(formatSplitPart(room))
                        return
                      }
                    }
                    setActiveField('chequeSplit')
                  }}
                  locked={splitFieldLocked.cheque}
                  approved={
                    (splitChequeApprovedAmount > 0 &&
                      chequeSplitAmount <= 0 &&
                      splitSiblingChequePending <= 0) ||
                    chequeShowsCreditPaid
                  }
                  priorApprovedAmount={
                    splitChequeApprovedAmount > 0 && chequeSplitAmount > 0
                      ? splitChequeApprovedAmount
                      : splitCreditPaidCheque > 0 && chequeSplitAmount > 0
                        ? splitCreditPaidCheque
                        : undefined
                  }
                  priorPendingAmount={
                    collectingCreditId && splitSiblingChequePending > 0
                      ? splitSiblingChequePending
                      : undefined
                  }
                  remainingAmount={
                    collectingCreditId ? creditCollectRemaining : undefined
                  }
                  compact
                />
                {splitSiblingCreditPaid > 0 ? (
                  <AmountDisplay
                    label="Credit"
                    value={formatSplitPart(splitSiblingCreditPaid)}
                    approved
                    compact
                  />
                ) : collectingCreditId && creditCollectDisplayAmount > 0.01 ? (
                <AmountDisplay
                  label="Credit"
                  value={formatSplitPart(creditCollectDisplayAmount)}
                  locked
                  priorApprovedAmount={
                    splitParentCashPrior > 0 ? splitParentCashPrior : undefined
                  }
                  compact
                />
                ) : collectingCreditId ? null : isChequeCollectSplit &&
                  splitSiblingCreditPending > 0.01 ? (
                <AmountDisplay
                  label="Credit"
                  value={formatSplitPart(splitSiblingCreditPending)}
                  locked
                  priorPendingAmount={splitSiblingCreditPending}
                  compact
                />
                ) : creditSplitAmount <= 0.01 && splitFieldLocked.credit ? null : (
                <AmountDisplay
                  label="Credit"
                  value={creditSplitStr}
                  active={activeField === 'creditSplit'}
                  onSelect={() => {
                    if (!splitFieldLocked.credit) {
                      setActiveField('creditSplit')
                    }
                  }}
                  locked={splitFieldLocked.credit}
                  compact
                />
                )}
              </>
            ) : creditCollectCreditMode ? (
              <AmountDisplay
                label="Credit"
                value={paidStr}
                active={activeField === 'paid'}
                onSelect={() => {
                  setNameSectionFocus(false)
                  clearPendingSection()
                  setActiveField('paid')
                }}
                remainingAmount={
                  creditCollectDueAmount > 0 && paidAmount > 0
                    ? Math.max(0, creditCollectDueAmount - paidAmount)
                    : undefined
                }
                remainingKind="credit"
                compact
              />
            ) : creditCollectCashMode ? (
              <AmountDisplay
                label="Cash"
                value={paidStr}
                active={activeField === 'paid'}
                onSelect={() => setActiveField('paid')}
                remainingAmount={creditCollectRemaining}
                compact
              />
            ) : chequeCollectCashMode ? (
              <AmountDisplay
                label="Customer Paid"
                value={paidStr}
                active={activeField === 'paid'}
                onSelect={() => setActiveField('paid')}
                compact
              />
            ) : creditCollectBankMode ? (
              <AmountDisplay
                label="Bank"
                value={paidStr}
                active={activeField === 'paid'}
                onSelect={() => setActiveField('paid')}
                compact
              />
            ) : creditCollectChequeMode ? (
              <AmountDisplay
                label="Cheque"
                value={paidStr}
                active={activeField === 'paid'}
                onSelect={() => setActiveField('paid')}
                remainingAmount={
                  creditCollectDueAmount > 0 && paidAmount > 0
                    ? Math.max(0, creditCollectDueAmount - paidAmount)
                    : undefined
                }
                remainingKind="cheque"
                compact
              />
            ) : chequeCollectCreditMode ? (
              <AmountDisplay
                label="Credit"
                value={paidStr}
                active={activeField === 'paid'}
                onSelect={() => {
                  setNameSectionFocus(false)
                  clearPendingSection()
                  setActiveField('paid')
                }}
                remainingAmount={
                  chequeCollectCreditRemainder > 0 && paidAmount > 0
                    ? chequeCollectCreditRemainder
                    : undefined
                }
                remainingKind="credit"
                compact
              />
            ) : chequeCollectBankMode ? (
              <AmountDisplay
                label="Bank"
                value={paidStr}
                active={activeField === 'paid'}
                onSelect={() => {
                  setNameSectionFocus(false)
                  clearPendingSection()
                  setActiveField('paid')
                }}
                remainingAmount={
                  chequeCollectRemainingAmount > 0 && paidAmount > 0
                    ? chequeCollectRemainingAmount
                    : undefined
                }
                remainingKind="cheque"
                compact
              />
            ) : chequeCollectChequeMode ? (
              <AmountDisplay
                label="To Bank"
                value={paidStr}
                active={activeField === 'paid'}
                onSelect={() => {
                  setNameSectionFocus(false)
                  clearPendingSection()
                  setActiveField('paid')
                }}
                remainingAmount={
                  chequeCollectDueAmount > 0 && paidAmount > 0
                    ? Math.max(0, chequeCollectDueAmount - paidAmount)
                    : undefined
                }
                remainingKind="cheque"
                compact
              />
            ) : balanceOnlyMode && payType === 'cheque' && !collectingBalanceBillId ? (
              <div className="counter-readonly counter-readonly--balance">
                <span className="counter-readonly-label">Cheque</span>
                <span className="counter-readonly-value">
                  {formatMoney(balanceDueAmount ?? paidAmount)}
                </span>
              </div>
            ) : showCustomerPaidAmountEntry ? (
              <AmountDisplay
                label="Customer Paid"
                value={customerPaidRoundOtherMode ? roundCustomStr : paidStr}
                active={activeField === 'paid'}
                onSelect={() => {
                  if (customerPaidRoundOtherMode) setRoundOtherActive(true)
                  setActiveField('paid')
                }}
                compact
                highlightPaid={customerPaidRoundOtherMode && parseAmount(roundCustomStr) > 0}
              />
            ) : (
              <div
                className={`counter-readonly ${billStr ? 'counter-readonly--mirror' : ''}`}
              >
                <span className="counter-readonly-label">Customer Paid</span>
                <span className="counter-readonly-value">
                  {paymentStep
                    ? paidAmount > 0
                      ? formatMoney(paidAmount)
                      : paymentDueAmount > 0
                        ? formatMoney(paymentDueAmount)
                        : '—'
                    : customerPaidPreview}
                </span>
              </div>
            )}
            <div
              className={`counter-readonly counter-readonly--return ${showReturnLive && !needMore && !splitShortfall && (changeAmount > 0 || splitCashChange > 0 || (showFullSplitGrid && splitPaidTotal === splitTotal)) ? 'counter-readonly--ready' : ''} ${needMore || splitShortfall ? 'counter-readonly--warn' : ''} ${advanceExcessAfterApply > 0.01 ? 'counter-readonly--advance-excess' : ''} ${(activeField === 'give' || activeField === 'paid' || activeField === 'cashSplit' || activeField === 'bankSplit' || activeField === 'chequeSplit' || activeField === 'creditSplit') && showReturnLive ? 'counter-readonly--live' : ''}`}
            >
              <span className="counter-readonly-label">Return</span>
              <span className="counter-readonly-value counter-readonly-value--return-row">
                {advanceExcessAfterApply > 0.01 ? (
                  <>
                    <span title="Advance balance after this bill">{formatMoney(advanceExcessAfterApply)} adv.</span>
                    <button
                      type="button"
                      className="counter-advance-refund-btn"
                      title="Refund excess advance"
                      onClick={() => setShowAdvanceRefundPrompt(true)}
                    >
                      ↩
                    </button>
                  </>
                ) : (
                  returnDisplay
                )}
              </span>
            </div>
          </div>

          {showSplitPaidTotal && (
            <div className="counter-split-total">
              <span>Paid Total</span>
              <strong>
                {splitDueDenominator > 0 ||
                splitPaidTotal > 0 ||
                splitPaidTotalDisplay > 0 ||
                showPriorChequeInPaidTotal ||
                showPendingChequeInPaidTotal ||
                showPendingCreditInPaidTotal ||
                showPaidCreditInPaidTotal ||
                showParentPriorPaidInPaidTotal ? (
                  showSplitDueHint ? (
                    <>
                      {formatMoney(splitPaidTotalDisplay)}
                      {showParentPriorPaidInPaidTotal ? (
                        <span className="counter-split-total-prior">
                          {' '}
                          + ✓{formatMoney(splitParentPriorPaid)}
                        </span>
                      ) : null}
                      {showPriorChequeInPaidTotal ? (
                        <span className="counter-split-total-prior">
                          {' '}
                          + ✓{formatMoney(splitChequeApprovedAmount)}
                        </span>
                      ) : null}
                      {showPendingChequeInPaidTotal ? (
                        <span className="counter-split-total-pending">
                          {' '}
                          + ⏳{formatMoney(splitSiblingChequePending)}
                        </span>
                      ) : null}
                      {showPendingCreditInPaidTotal ? (
                        <span className="counter-split-total-pending">
                          {' '}
                          + ⏳{formatMoney(splitSiblingCreditPending)}
                        </span>
                      ) : null}
                      {showPaidCreditInPaidTotal ? (
                        <span className="counter-split-total-prior">
                          {' '}
                          + ✓{formatMoney(splitSiblingCreditPaid)}
                        </span>
                      ) : null}
                      {' / '}
                      {formatMoney(splitPaidTotalBill)}
                    </>
                  ) : (
                    formatMoney(splitPaidTotalDisplay)
                  )
                ) : (
                  '—'
                )}
              </strong>
            </div>
          )}

          <div className="counter-party-stack">
            <CounterCustomerNameField
              ref={customerNameFieldRef}
              customerNameSuggestions={customerNameSuggestions}
              customerPendingByName={customerPendingByName}
              customerChequePendingByName={customerChequePendingByName}
              sessionCreditAmount={
                (collectingCreditId || effectiveCollectingCreditId) && creditCollectDueAmount > 0
                  ? creditCollectDueAmount
                  : null
              }
              sessionChequeAmount={
                activeChequeCollectId && chequeCollectDueAmount > 0
                  ? chequeCollectDueAmount
                  : null
              }
              onNameChange={setCustomerNameLedgerKey}
              onFocusSection={clearPendingSection}
              onFocusChange={setNameSectionFocus}
              customerAdvanceBalance={customerAdvanceDisplayed}
              customerAdvanceLedgerKey={customerNameLedgerKey}
              customerAdvanceByName={customerAdvanceByName}
            />

            {customerAdvanceAvailable > 0 &&
            !balanceOnlyMode &&
            !collectingCreditId &&
            !effectiveCollectingCreditId &&
            !collectingChequeId &&
            !effectiveCollectingChequeId ? (
              <div className="counter-advance-strip">
                <button
                  type="button"
                  className={`counter-advance-strip__btn ${useCustomerAdvance ? 'counter-advance-strip__btn--on' : ''}`}
                  aria-pressed={useCustomerAdvance}
                  onClick={() => setUseCustomerAdvance((on) => !on)}
                >
                  {useCustomerAdvance ? 'Unapply' : 'Apply'}
                </button>
                {useCustomerAdvance ? (
                  <span className="counter-advance-strip__status" aria-label="Advance applied">
                    Applied
                  </span>
                ) : null}
                <span className="counter-advance-strip__balance">
                  {formatMoney(customerAdvanceAvailable)}
                  {useCustomerAdvance && advanceApplyAmount > 0
                    ? ` · −${formatMoney(advanceApplyAmount)}`
                    : ''}
                  {useCustomerAdvance && advanceApplyAmount > 0.01
                    ? advanceSalesOnThisBill > 0.01
                      ? ` · in bill sale ${formatMoney(advanceSalesOnThisBill)}`
                      : advanceReturnOnThisBill > 0.01
                        ? ` · Advance is applied (return · not in Sales)`
                        : ' · balance only (already in Sales)'
                    : ''}
                </span>
                <button
                  type="button"
                  className="counter-advance-strip__link"
                  onClick={openAdvanceCreateModal}
                >
                  + Add
                </button>
              </div>
            ) : null}

            <div className="counter-salesman-row">
              <button
                type="button"
                className="counter-salesman-label"
                onPointerDown={(e) => {
                  e.preventDefault()
                  salesmanPickerRef.current?.toggle()
                }}
              >
                Salesman <span className="counter-shortcut-hint">Alt+M</span>
              </button>
              <SalesmanPicker
                ref={salesmanPickerRef}
                id="counter-salesman"
                alwaysShow
                staff={salesStaff}
                value={salesmanStaffId || undefined}
                onChange={(staffId) => setSalesmanStaffId(staffId ?? '')}
                emptyLabel="Add"
              />
              <button
                type="button"
                className="counter-actions-inline__btn"
                onClick={() => openReturnModal()}
                disabled={!canOpenReturn || savedAction !== null}
                title="Sale return"
              >
                Return
              </button>
              <button
                type="button"
                className="counter-actions-inline__btn"
                onClick={openAdvanceCreateModal}
                title="Record customer advance"
              >
                Advance
              </button>
            </div>
          </div>

          <div className="counter-pay">
            <PayTypeChips
              value={payTypeChipValue}
              onChange={handlePayTypeChange}
              options={payTypeChipOptions}
              shortcutHint="Alt+A"
              disabled={
                balanceOnlyMode &&
                !collectingBalanceBillId &&
                !editableLoadedPendingPayType
              }
            />
          </div>

          </div>

          <div className="counter-keyboard-wrap">
            <NumberKeyboard
              onPress={stableNumpadPress}
              hint={keyboardHint(activeField, customerPaidRoundOtherMode)}
            />
          </div>

          <div className="counter-footer">
            <div className="counter-round">
            {showRoundChips ? (
              <RoundTypeChips
                label="Round down"
                options={billRoundOptions}
                onSelect={(amt) => toggleRoundCollectAmount(amt)}
                onOtherSelect={() => {
                  if (roundOtherActive) {
                    clearRoundDown()
                    focusAfterStandardPayment()
                    return
                  }
                  setRoundOtherActive(true)
                  const seed =
                    roundOffAmount != null
                      ? String(roundOffAmount)
                      : paymentDueAmount > 0
                        ? String(paymentDueAmount)
                        : ''
                  setRoundCustomStr(seed)
                  if (
                    !paymentStep &&
                    payType !== 'split' &&
                    !customerPaidNumpadEditable &&
                    billAmount > 0
                  ) {
                    setPaymentStep(true)
                  }
                  setActiveField('paid')
                }}
                otherActive={roundOtherActive}
                otherValue={roundCustomStr}
                activeAmount={roundOffAmount ?? undefined}
                compact
              />
            ) : (
              <p className="counter-round-empty">Round down</p>
            )}
            </div>

          <div className="counter-cheque-bar" ref={chequeBarRef}>
            <button
              type="button"
              className="counter-cheque-open"
              onClick={openChequeTab}
              disabled={chequePendingBills.length === 0}
            >
              <span>🧾 Cheque Bills ({chequePendingBills.length})</span>
              <span className="counter-cheque-open-meta">
                <span className="counter-cheque-open-total">{formatMoney(chequePendingTotal)}</span>
                <span className="counter-cheque-open-hint">Alt+C</span>
                <span className="counter-cheque-open-caret">{chequeListOpen ? '▲' : '▼'}</span>
              </span>
            </button>
            {chequeListOpen && chequePendingBills.length > 0 && (
              <>
                <input
                  ref={chequeSearchInputRef}
                  type="text"
                  className="counter-pending-search"
                  value={chequeListSearch}
                  onChange={(e) => setChequeListSearch(e.target.value)}
                  placeholder="Search cheque bills…"
                  autoComplete="off"
                  aria-label="Search cheque bills"
                  inputMode="search"
                />
              <ul
                ref={chequeListRef}
                className={`counter-cheque-list ${chequeListKeyboardNav ? 'counter-cheque-list--keyboard-nav' : ''}`}
                role="listbox"
                onMouseMove={() => setChequeListKeyboardNav(false)}
              >
                {filteredChequePendingBills.map((bill, index) => {
                  const billName = getSaleCustomerName(bill, data.sales)
                  const billReminderAt = getEffectiveSaleReminderAt(data, bill)
                  const billReminderNote = getEffectiveSaleReminderNote(data, bill)
                  const splitHint = splitPendingSiblingHint(bill, data.sales)
                  return (
                  <li key={bill.id}>
                    <button
                      type="button"
                      ref={index === highlightedChequeIndex ? activeChequeItemRef : null}
                      className={`counter-cheque-item ${index === highlightedChequeIndex ? 'counter-cheque-item--active' : ''}`}
                      onMouseEnter={() => {
                        if (chequeListKeyboardNav) return
                        setHighlightedChequeIndex(index)
                      }}
                      onClick={() => selectPendingBill(bill)}
                    >
                      <span className="counter-cheque-item-amount">
                        {formatMoney(openChequeListAmount(bill, data.sales))}
                      </span>
                      {splitHint ? (
                        <span className="counter-cheque-item-split">{splitHint}</span>
                      ) : null}
                      {billName ? (
                        <span className="counter-cheque-item-name">{billName}</span>
                      ) : null}
                      {billReminderAt ? (
                        <span
                          className={`counter-cheque-item-reminder ${
                            isReminderDue(billReminderAt) ? '' : 'counter-cheque-item-reminder--upcoming'
                          }`}
                        >
                          🔔 {formatDate(billReminderAt)}
                        </span>
                      ) : null}
                      {billReminderNote ? (
                        <span className="counter-cheque-item-reminder-note">📝 {billReminderNote}</span>
                      ) : null}
                      <span className="counter-cheque-item-date">
                        {formatSaleCreatedUpdatedLabel(bill)}
                      </span>
                    </button>
                  </li>
                  )
                })}
              </ul>
              {filteredChequePendingBills.length === 0 ? (
                <p className="counter-pending-search-empty">No bills match your search.</p>
              ) : null}
              </>
            )}
          </div>

          <div className="counter-credit-bar" ref={creditBarRef}>
            <button
              type="button"
              className="counter-credit-open"
              onClick={openCreditTab}
              disabled={creditPendingBills.length === 0}
            >
              <span>💳 Credit Bills ({creditPendingBills.length})</span>
              <span className="counter-credit-open-meta">
                <span className="counter-credit-open-total">{formatMoney(creditPendingTotal)}</span>
                <span className="counter-credit-open-hint">Alt+T</span>
                <span className="counter-credit-open-caret">{creditListOpen ? '▲' : '▼'}</span>
              </span>
            </button>
            {creditListOpen && creditPendingBills.length > 0 && (
              <>
                <input
                  ref={creditSearchInputRef}
                  type="text"
                  className="counter-pending-search"
                  value={creditListSearch}
                  onChange={(e) => setCreditListSearch(e.target.value)}
                  placeholder="Search credit bills…"
                  autoComplete="off"
                  aria-label="Search credit bills"
                  inputMode="search"
                />
              <ul
                ref={creditListRef}
                className={`counter-credit-list ${creditListKeyboardNav ? 'counter-credit-list--keyboard-nav' : ''}`}
                role="listbox"
                onMouseMove={() => setCreditListKeyboardNav(false)}
              >
                {filteredCreditPendingBills.map((bill, index) => {
                  const billName = getSaleCustomerName(bill, data.sales)
                  const billReminderAt = getEffectiveSaleReminderAt(data, bill)
                  const billReminderNote = getEffectiveSaleReminderNote(data, bill)
                  const splitHint = splitPendingSiblingHint(bill, data.sales)
                  return (
                  <li key={bill.id}>
                    <button
                      type="button"
                      ref={index === highlightedCreditIndex ? activeCreditItemRef : null}
                      className={`counter-credit-item ${index === highlightedCreditIndex ? 'counter-credit-item--active' : ''}`}
                      onMouseEnter={() => {
                        if (creditListKeyboardNav) return
                        setHighlightedCreditIndex(index)
                      }}
                      onClick={() => selectPendingBill(bill)}
                    >
                      <span className="counter-credit-item-amount">
                        {formatMoney(openCreditListAmount(bill, data.sales))}
                      </span>
                      {splitHint ? (
                        <span className="counter-credit-item-split">{splitHint}</span>
                      ) : null}
                      {billName ? (
                        <span className="counter-credit-item-name">{billName}</span>
                      ) : null}
                      {billReminderAt ? (
                        <span
                          className={`counter-credit-item-reminder ${
                            isReminderDue(billReminderAt) ? '' : 'counter-credit-item-reminder--upcoming'
                          }`}
                        >
                          🔔 {formatDate(billReminderAt)}
                        </span>
                      ) : null}
                      {billReminderNote ? (
                        <span className="counter-credit-item-reminder-note">📝 {billReminderNote}</span>
                      ) : null}
                      <span className="counter-credit-item-date">
                        {formatSaleCreatedUpdatedLabel(bill)}
                      </span>
                    </button>
                  </li>
                  )
                })}
              </ul>
              {filteredCreditPendingBills.length === 0 ? (
                <p className="counter-pending-search-empty">No bills match your search.</p>
              ) : null}
              </>
            )}
          </div>

          <div className={`counter-actions ${actionsLayoutClass}`}>
            <button type="button" className="btn btn-secondary" onClick={resetForm}>
              Clear
            </button>
            {(!collectingBalanceBillId || isChequeCollectSplit) &&
            (splitHasBoth && !collectingChequeId ? (
              <button
                type="button"
                className={`btn btn-pending btn-with-shortcut ${savedAction === 'pending' ? 'btn-saved' : ''}`}
                onClick={handleSplitCreditChequePending}
                disabled={!canSendSplitBothPending}
              >
                <span className="btn-text">
                  {savedAction === 'pending' ? '✓ Saved' : 'Credit·Cheque\nPending'}
                </span>
              </button>
            ) : (
              <>
                {splitHasCredit ? (
                  <button
                    type="button"
                    className={`btn btn-credit btn-with-shortcut ${savedAction === 'pending' ? 'btn-saved' : ''}`}
                    onClick={handleSplitCreditPending}
                    disabled={!canSendSplitCreditPending}
                  >
                    <span className="btn-text">
                      {savedAction === 'pending' ? '✓ Saved' : 'Credit\nPending'}
                    </span>
                  </button>
                ) : null}
                {splitHasCheque &&
                (!collectingChequeId || collectingCreditId) &&
                !isChequeCollectSplit ? (
                  <button
                    type="button"
                    className={`btn btn-cheque btn-with-shortcut ${savedAction === 'pending' ? 'btn-saved' : ''}`}
                    onClick={handleSplitChequePending}
                    disabled={!canSendSplitChequePending}
                  >
                    <span className="btn-text">
                      {savedAction === 'pending'
                        ? '✓ Saved'
                        : collectingCreditId &&
                            (siblingChequePendingId || splitSiblingChequePending > 0)
                          ? 'Update\nCheque'
                          : 'Cheque\nPending'}
                    </span>
                  </button>
                ) : null}
              </>
            ))}
            {canApproveSiblingCheque && !collectingCreditId ? (
              <button
                type="button"
                className={`btn btn-cheque btn-with-shortcut ${savedAction === 'collect' ? 'btn-saved' : ''}`}
                onClick={handleApproveSiblingCheque}
                disabled={isSaving}
              >
                <span className="btn-text">
                  {savedAction === 'collect' ? '✓ Approved' : 'Approve\nCheque'}
                </span>
              </button>
            ) : null}
            {collectingCreditId ? (
              <button
                type="button"
                className={`btn ${payType === 'cheque' ? 'btn-cheque' : 'btn-credit'} btn-with-shortcut ${savedAction === 'pending' ? 'btn-saved' : ''}`}
                onClick={handleSavePending}
                disabled={!canSavePending}
              >
                <span className="btn-text">
                  {payType === 'cheque'
                    ? pendingSaveButtonText()
                    : savedAction === 'pending'
                      ? '✓ Saved'
                      : 'Update\nCredit'}
                </span>
                {savedAction !== 'pending' ? (
                  <span className="btn-shortcut">Alt+B</span>
                ) : null}
              </button>
            ) : collectingChequeId ? (
              <button
                type="button"
                className={`btn ${chequeCollectCreditMode ? 'btn-credit' : 'btn-cheque'} btn-with-shortcut ${savedAction === 'pending' ? 'btn-saved' : ''}`}
                onClick={handleSavePending}
                disabled={!canSavePending}
              >
                <span className="btn-text">{pendingSaveButtonText()}</span>
                {savedAction !== 'pending' ? (
                  <span className="btn-shortcut">Alt+B</span>
                ) : null}
              </button>
            ) : !splitHasExtras ? (
              <button
                type="button"
                className={`btn ${payType === 'cheque' ? 'btn-cheque' : payType === 'credit' ? 'btn-credit' : 'btn-pending'} btn-with-shortcut ${savedAction === 'pending' ? 'btn-saved' : ''}`}
                onClick={handleSavePending}
                disabled={!canSavePending}
              >
                <span className="btn-text">{pendingSaveButtonText()}</span>
                {savedAction !== 'pending' ? (
                  <span className="btn-shortcut">Alt+B</span>
                ) : null}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-pending btn-with-shortcut"
                onClick={handleSavePending}
                disabled={!canSavePending}
              >
                <span className="btn-text">
                  {savedAction === 'pending' ? '✓ Saved' : 'Bill\nPending'}
                </span>
                {savedAction !== 'pending' ? (
                  <span className="btn-shortcut">Alt+B</span>
                ) : null}
              </button>
            )}
            <button
              type="button"
              className={`btn btn-primary btn-with-shortcut ${savedAction === 'collect' ? 'btn-saved' : ''}`}
              onClick={handleSave}
              disabled={!isValid || isSaving}
            >
              <span className="btn-text">{saveLabel}</span>
              {savedAction !== 'collect' ? (
                <span className="btn-shortcut">Alt+S</span>
              ) : null}
            </button>
          </div>
          </div>
        </div>

        <PendingBillsPanel
          bills={billPendingBills}
          allSales={data.sales}
          data={data}
          onSelect={selectPendingBill}
          focused={pendingSectionFocus}
          highlightedBillId={
            highlightedPendingIndex != null
              ? billPendingBills[highlightedPendingIndex]?.id
              : null
          }
          panelRef={pendingPanelRef}
          shortcutHint="Alt+W"
        />
      </div>

      <SaleReturnModal
        open={showReturnModal}
        onClose={closeReturnModal}
        customerName={
          returnSessionCustomerRef.current ||
          getCustomerName() ||
          (loadedPendingBill
            ? getSaleCustomerName(loadedPendingBill, data.sales)
            : undefined)
        }
        estimateName={
          returnSessionCustomerRef.current ||
          getCustomerName() ||
          (loadedPendingBill
            ? getSaleCustomerName(loadedPendingBill, data.sales)
            : undefined)
        }
        billNumber={
          (collectingCreditBill ?? loadedPendingBill)
            ? formatReturnSourceBillNumber(collectingCreditBill ?? loadedPendingBill!)
            : undefined
        }
        returnNumberScope={
          (collectingCreditBill ?? loadedPendingBill)?.id ||
          `advance:${(
            returnSessionCustomerRef.current ||
            getCustomerName() ||
            'walk-in'
          )
            .trim()
            .toLowerCase()}`
        }
        originalBill={
          returnCreditAdvanceSessionRef.current || returnCreditsToAdvance
            ? 0
            : Math.max(returnGrossDisplay, typedBillAmount, 0)
        }
        paidSoFar={
          returnCreditAdvanceSessionRef.current || returnCreditsToAdvance
            ? 0
            : loadedPendingBill || collectingCreditBill
              ? saleBillGroupPaidTotal(
                  (collectingCreditBill ?? loadedPendingBill)!,
                  data.sales,
                )
              : 0
        }
        creditToAdvancePrompt={
          returnCreditAdvanceSessionRef.current || returnCreditsToAdvance
        }
        paymentLines={
          loadedPendingBill || collectingCreditBill
            ? saleBillPaymentLines(
                (collectingCreditBill ?? loadedPendingBill)!,
                data.sales,
              )
            : []
        }
        existingReturns={draftReturns}
        maxReturnable={Math.max(
          0,
          loadedPendingBill || collectingCreditBill
            ? Math.max(
                0,
                saleGrossBillAmount((collectingCreditBill ?? loadedPendingBill)!) -
                  saleBillGroupPaidTotal(
                    (collectingCreditBill ?? loadedPendingBill)!,
                    data.sales,
                  ),
              )
            : Math.max(0, typedBillAmount),
        )}
        onChangeReturns={handleReturnChange}
        staffId={salesmanStaffId || undefined}
        onStaffIdChange={(staffId) => setSalesmanStaffId(staffId ?? '')}
      />

      {showAdvanceCreateModal ? (
        <div
          className="counter-advance-refund-overlay"
          role="presentation"
          onMouseDown={() => setShowAdvanceCreateModal(false)}
        >
          <div
            className="counter-advance-refund-sheet counter-advance-refund-sheet--create"
            role="dialog"
            aria-label="Create advance"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 className="counter-advance-create-title">Create advance</h3>
            <AdvanceRecordPanel
              compact
              formOnly
              numpadRoutePrefix="/counter"
              defaultCustomerName={customerNameLedgerKey}
              staffId={salesmanStaffId || undefined}
              onStaffIdChange={(staffId) => setSalesmanStaffId(staffId ?? '')}
              preferredSaleId={
                collectingCreditId ??
                effectiveCollectingCreditId ??
                collectingChequeId ??
                effectiveCollectingChequeId ??
                loadedPendingId
              }
              onSaved={() => {
                setShowAdvanceCreateModal(false)
                resetBillingAfterAdvanceSaved()
              }}
            />
            <button
              type="button"
              className="counter-advance-refund-close"
              onClick={() => setShowAdvanceCreateModal(false)}
            >
              Close
            </button>
          </div>
        </div>
      ) : null}

      {showAdvanceRefundPrompt ? (
        <div
          className="counter-advance-refund-overlay"
          role="presentation"
          onMouseDown={() => setShowAdvanceRefundPrompt(false)}
        >
          <div
            className="counter-advance-refund-sheet"
            role="dialog"
            aria-label="Refund advance"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <AdvanceRefundPanel
              compact
              defaultCustomerName={customerNameLedgerKey}
              defaultAmount={advanceExcessAfterApply}
              onRefunded={() => setShowAdvanceRefundPrompt(false)}
            />
            <button
              type="button"
              className="counter-advance-refund-close"
              onClick={() => setShowAdvanceRefundPrompt(false)}
            >
              Close
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default memo(Counter)
