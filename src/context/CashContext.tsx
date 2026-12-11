import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type {
  AppData,
  AppTheme,
  BillingProductUnit,
  ExpenseKind,
  ExpensePayType,
  LoanPaySource,
  PayType,
  ReminderAlertSettings,
  Sale,
  SaleBillLine,
  SalePaymentEvent,
  SaleReturnEntry,
  SaleStatus,
  StaffLeaveType,
  TransferDirection,
  TrashKind,
} from '../types'
import type { SalaryMonthKey } from '../utils/staffLedger'
import {
  addExpenseBatch,
  addExpenseWithOptionalStaff,
  addSale,
  addSupplier as addSupplierToData,
  pruneSuppliersWithoutBills,
  addSupplierItem as addSupplierItemToData,
  addLoan,
  addStaffMember,
  addStaffLeave,
  setStaffAttendance,
  applyStaffSalaryAdvance,
  applyUnappliedSalaryBalance,
  applyStaffExcessToNextMonth,
  removeStaffSalaryAdvance,
  addTransfer,
  applyPartialBalanceSaleCollection,
  applyPurchaseCreditPayment,
  applyBulkPurchaseCreditPayments,
  applyBulkSaleCreditPayments,
  cancelApprovedCheque,
  cancelApprovedChequeEntry,
  cancelCreditCollectionEntry,
  updateCreditCollectionEntryDate,
  cancelPurchaseCredit,
  cancelSaleCredit,
  cancelSaleCheque,
  cancelSaleChequeAsUnpaid,
  cancelSaleCreditAsUnpaid,
  collectPendingBill,
  transferPendingCreditToCheque,
  transferPendingChequeToCredit,
  clearAllLocalData,
  deleteExpense,
  deleteLoan,
  deleteLoanSettlement,
  deleteStaffMember,
  deleteStaffLeave,
  deleteSale,
  emptyTrash,
  editPaidSalePayment,
  type BillCreatePayType,
  type PaidSalePaymentEdit,
  computeDrawerBalances,
  getPendingBills,
  importManualTallyPendingBill,
  importTallyBills,
  loadData,
  purgeTrashRecord,
  replaceData,
  restoreTrashRecord,
  saveData,
  scheduleSalePaymentEventsMigration,
  setHomePin,
  setPinLength,
  setTheme,
  setAdvanceSalesCountMode,
  setCustomerAdvanceCountInSales,
  setOpeningBalance,
  setOpeningBankBalance,
  setLoanReminder,
  setReminderAlertSettings,
  setSaleReminder,
  settleLoan,
  updateApprovedChequeEntryDate,
  setCustomerReminder,
  updateExpenseName,
  updateExpense,
  updateStaffMember,
  updateStaffCommissionDefaultPercent,
  updateStaffBonusMonthSettings,
  updateExpenseStaffSalaryMonth,
  unlinkExpenseFromStaff,
  updatePendingBill,
  updateSaleBill,
  updateSaleCustomerName,
  updateSaleStaffId,
  applySaleReturn,
  cancelSaleReturn,
  replaceSaleReturns,
  creditCustomerAdvanceFromReturn,
  replaceAdvanceReturnEntries,
  recordCustomerAdvance,
  upsertBillingProduct,
  removeBillingProduct,
  upsertCustomerProfile,
  saveUtilityPendingBill,
  deleteUtilityPendingBalance,
  deleteUtilityCreatedBill,
  unapplyCustomerAdvanceFromSale,
  refundCustomerAdvance,
  deleteCustomerAdvanceEntry,
  renameCustomer,
  renameSupplier,
} from '../storage/database'
import { getCloudUser } from '../firebase/backup'
import { recordCloudPinChange } from '../firebase/cloudUsernameRegistry'
import { setCloudRemoteListener } from '../firebase/sync'
import {
  fetchTallyBills,
  getTallyApiUrl,
  getTallyDateScope,
  setTallyApiUrl,
  setTallyDateScope,
  testTallyConnection,
  type TallyDateScope,
} from '../tally/localSource'
import { applyTheme } from '../utils/theme'
import { createCashDataStore, type CashDataStore } from '../utils/cashDataStore'
import { createCashDerivedStore, type CashDerivedSnapshot, type CashDerivedStore } from '../utils/cashDerivedStore'
import { buildBankActivityItems } from '../utils/bankActivity'
import { buildCashActivityItems } from '../utils/cashActivity'
import { sealTodayDrawerOpenings } from '../utils/dayDrawerOpenings'
import { buildHistoryItems } from '../utils/historyItems'
import { buildPurchaseCreditItems, buildPurchaseHistoryItems } from '../utils/purchaseHistory'
import { buildNormalExpenseHistoryItems } from '../utils/normalExpenseHistory'
import { buildLoanOutflowHistoryItems } from '../utils/loanLedger'
import { PIN_SESSION_MS } from '../utils/pinSession'

export const CashDataStoreContext = createContext<CashDataStore | null>(null)
export const CashDerivedStoreContext = createContext<CashDerivedStore | null>(null)

interface CashContextValue {
  data: AppData
  /** True while a large cloud dataset is being applied — show loading overlay. */
  dataBooting: boolean
  balance: number
  bankBalance: number
  pendingBills: Sale[]
  homeUnlocked: boolean
  sensitiveUnlocked: boolean
  unlockHome: () => void
  lockHome: () => void
  unlockSensitive: () => void
  lockSensitive: () => void
  pinSessionLastActivityAt: number | null
  setProtectedRouteActive: (active: boolean) => void
  touchProtectedSession: () => void
  updatePinLength: (pinLength: 4 | 6) => void
  updateAdvanceSalesCountMode: (mode: 'on_bill' | 'on_receive') => void
  setCustomerAdvanceCountInSales: (entryId: string, countInSalesOnReceive: boolean) => void
  recordSale: (sale: {
    id?: string
    billAmount: number
    originalBillAmount?: number
    paidAmount: number
    changeAmount: number
    payType?: PayType
    cashAmount?: number
    bankAmount?: number
    chequeAmount?: number
    creditAmount?: number
    chequeApproved?: boolean
    parentSplitId?: string
    pendingPayType?: PayType
    customerName?: string
    status?: SaleStatus
    returns?: SaleReturnEntry[]
    staffId?: string
    customerAdvanceApplied?: number
  }) => void
  updatePendingSale: (
    id: string,
    sale: {
      billAmount: number
      originalBillAmount?: number
      customerName?: string
      payType?: PayType
      cashAmount?: number
      bankAmount?: number
      chequeAmount?: number
      creditAmount?: number
      pendingPayType?: PayType
      paidAmount?: number
      paymentEvents?: SalePaymentEvent[]
      chequeApproved?: boolean
      pendingBalanceReclassifiedAt?: string
      pendingBalanceReclassifiedFrom?: PayType
      returns?: SaleReturnEntry[]
      staffId?: string
    },
  ) => void
  collectPendingSale: (
    id: string,
    sale: {
      billAmount: number
      originalBillAmount?: number
      paidAmount: number
      changeAmount: number
      payType: PayType
      cashAmount?: number
      bankAmount?: number
      chequeAmount?: number
      creditAmount?: number
      chequeApproved?: boolean
      customerName?: string
      customerAdvanceApplied?: number
    },
  ) => void
  transferPendingCreditToCheque: (
    creditSaleId: string,
    amount: number,
    customerName?: string,
  ) => void
  transferPendingChequeToCredit: (
    chequeSaleId: string,
    amount: number,
    customerName?: string,
  ) => void
  applySaleReturn: (
    saleId: string,
    input: {
      itemName: string
      quantity: number
      rate: number
      discountAmount?: number
      gstPercent?: number
      taxAmount?: number
    },
  ) => void
  replaceSaleReturns: (saleId: string, returns: SaleReturnEntry[]) => void
  replaceAdvanceReturnEntries: (advanceId: string, returns: SaleReturnEntry[]) => void
  upsertBillingProduct: (input: {
    id?: string
    alias: string
    name: string
    unit: BillingProductUnit
    defaultRate?: number
  }) => void
  removeBillingProduct: (productId: string) => void
  upsertCustomerProfile: (input: { name: string; phone?: string; address?: string }) => void
  saveUtilityPendingBill: (input: {
    id?: string
    customerName: string
    customerPhone?: string
    customerAddress?: string
    billLines: SaleBillLine[]
    discountAmount: number
    gstPercent: number
    cgstAmount: number
    sgstAmount: number
    grandTotal: number
    utilityBillNo?: number
    asPending?: boolean
  }) => { id: string; utilityBillNo?: number } | null
  deleteUtilityPendingBalance: (pendingId: string) => void
  deleteUtilityCreatedBill: (createdId: string) => void
  cancelSaleReturn: (saleId: string, returnId: string) => void
  recordCustomerAdvance: (input: {
    customerName: string
    amount: number
    payType: 'cash' | 'bank'
    note?: string
    countInSalesOnReceive?: boolean
    staffId?: string
    applyToSaleId?: string
  }) => boolean
  unapplyCustomerAdvanceFromSale: (appliedEntryId: string) => boolean
  deleteCustomerAdvanceEntry: (entryId: string) => boolean
  creditCustomerAdvanceFromReturn: (input: {
    customerName: string
    amount: number
    returnEntryId?: string
    note?: string
    returnEntries?: SaleReturnEntry[]
    staffId?: string
  }) => boolean
  refundCustomerAdvance: (input: {
    customerName: string
    amount: number
    cashAmount?: number
    bankAmount?: number
    note?: string
  }) => boolean
  recordExpense: (expense: {
    amount: number
    name: string
    description?: string
    payType: ExpensePayType
    cashAmount?: number
    bankAmount?: number
    chequeAmount?: number
    chequeApproved?: boolean
    giveAmount?: number
    changeAmount?: number
    kind?: ExpenseKind
    staffId?: string
    staffSalaryMonth?: string
    staffSalaryLink?: boolean
    staffSalaryCredit?: number
    createStaffIfMissing?: boolean
  }) => boolean
  recordExpenses: (
    expenses: {
      amount: number
      name: string
      description?: string
      billNo?: string
      billDate?: string
      createdAt?: string
      payType: ExpensePayType
      cashAmount?: number
      bankAmount?: number
      creditAmount?: number
      chequeAmount?: number
      chequeApproved?: boolean
      giveAmount?: number
      changeAmount?: number
      billNumber?: 1 | 2
      kind?: ExpenseKind
    }[],
  ) => void
  recordIndependentExpenses: (
    expenses: {
      amount: number
      name: string
      description?: string
      billNo?: string
      billDate?: string
      createdAt?: string
      payType: ExpensePayType
      cashAmount?: number
      bankAmount?: number
      creditAmount?: number
      chequeAmount?: number
      chequeApproved?: boolean
      giveAmount?: number
      changeAmount?: number
      billNumber?: 1 | 2
      kind?: ExpenseKind
    }[],
  ) => void
  recordTransfer: (transfer: {
    amount: number
    name: string
    direction: TransferDirection
  }) => void
  updateOpeningBalance: (amount: number) => void
  updateOpeningBankBalance: (amount: number) => void
  updateHomePin: (pin: string) => void
  setAppTheme: (theme: AppTheme) => void
  removeSale: (id: string, relatedSaleIds?: string[]) => void
  removeExpense: (id: string) => void
  removeLoan: (id: string) => void
  removeLoanSettlement: (loanId: string, eventId: string) => void
  addStaff: (input: {
    name: string
    monthlySalary: number
    linkExisting?: boolean
    commissionPercent?: number
    isSalesStaff?: boolean
  }) => boolean
  updateStaff: (id: string, updates: {
    name?: string
    monthlySalary?: number
    salaryDaysPerMonth?: number
    commissionPercent?: number
    active?: boolean
    isSalesStaff?: boolean
  }) => void
  updateStaffCommissionDefault: (percent: number) => void
  updateStaffBonusMonthSettings: (
    monthKey: string,
    updates: {
      collectedRounded?: number | null
      poolPercent?: number | null
      parts?: import('../types').StaffBonusPart[] | null
      remainderMembers?: import('../types').StaffBonusMemberShare[] | null
      plan?: import('../types').StaffBonusMonthSettings | null
    },
  ) => void
  removeStaff: (id: string) => void
  addStaffLeave: (input: { staffId: string; date: string; type: StaffLeaveType }) => string | null
  setStaffAttendance: (input: {
    staffId: string
    date: string
    type: StaffLeaveType | 'unset'
  }) => string | null
  removeStaffLeave: (leaveId: string) => void
  applyStaffSalaryAdvance: (input: {
    staffId: string
    fromMonth: string
    amount?: number
  }) => string | null
  applyUnappliedSalaryBalance: (input: {
    staffId: string
    fromMonth: string
    toMonth: string
    amount: number
  }) => string | null
  applyStaffExcessToNextMonth: (input: {
    staffId: string
    fromMonth: string
    amount: number
  }) => string | null
  removeStaffSalaryAdvance: (advanceId: string) => string | null
  updateExpenseStaffSalaryMonth: (expenseId: string, staffSalaryMonth: string) => void
  unlinkExpenseFromStaff: (expenseId: string) => void
  cancelApprovedCheque: (id: string, eventIndex?: number | null) => boolean
  cancelCreditCollection: (id: string, eventIndex?: number | null) => boolean
  updateApprovedChequeDate: (
    id: string,
    eventIndex: number | null,
    atIso: string,
    options?: { applyToAll?: boolean },
  ) => boolean
  updateCreditCollectionDate: (
    id: string,
    eventIndex: number | null,
    atIso: string,
    options?: { applyToAll?: boolean },
  ) => boolean
  cancelPurchaseCredit: (id: string) => void
  cancelSaleCredit: (id: string, relatedSaleIds?: string[]) => void
  cancelSaleCheque: (id: string, relatedSaleIds?: string[]) => void
  cancelSaleChequeAsUnpaid: (id: string, relatedSaleIds?: string[]) => boolean
  cancelSaleCreditAsUnpaid: (id: string, relatedSaleIds?: string[]) => boolean
  setBillReminder: (id: string, reminderAt: string | null, reminderNote?: string | null) => void
  setCustomerReminder: (
    customerName: string,
    kind: 'credit' | 'cheque',
    reminderAt: string | null,
    reminderNote?: string | null,
  ) => void
  updateReminderAlertSettings: (settings: ReminderAlertSettings) => void
  applyPurchaseCreditPayment: (
    id: string,
    payment: {
      payType: ExpensePayType
      payAmount: number
      cashAmount?: number
      bankAmount?: number
      chequeAmount?: number
      chequeApproved?: boolean
    },
  ) => void
  applyBulkPurchaseCreditPayments: (
    payments: Array<{
      id: string
      payment: {
        payType: ExpensePayType
        payAmount: number
        cashAmount?: number
        bankAmount?: number
        chequeAmount?: number
        chequeApproved?: boolean
      }
    }>,
  ) => void
  applyBulkSaleCreditPayments: (
    payments: Array<{
      id: string
      payment: {
        collected: number
        payType: PayType
        cashAmount?: number
        bankAmount?: number
        chequeAmount?: number
        chequeApproved?: boolean
        customerName?: string
        changeAmount?: number
        collectTarget?: number
      }
    }>,
  ) => void
  restoreTrashRecord: (kind: TrashKind, id: string) => void
  purgeTrashRecord: (kind: TrashKind, id: string) => void
  emptyTrash: () => void
  collectChequePayment: (
    id: string,
    payment: {
      dueAmount: number
      collected: number
      payType: PayType
      cashAmount?: number
      bankAmount?: number
      chequeAmount?: number
      chequeApproved?: boolean
      customerName?: string
      changeAmount?: number
      collectTarget?: number
    },
  ) => void
  collectCreditPayment: (
    id: string,
    payment: {
      dueAmount: number
      collected: number
      payType: PayType
      cashAmount?: number
      bankAmount?: number
      chequeAmount?: number
      chequeApproved?: boolean
      customerName?: string
      changeAmount?: number
      collectTarget?: number
    },
  ) => void
  addSupplier: (name: string) => void
  pruneOrphanSuppliers: () => void
  addSupplierItem: (name: string, item: string) => void
  updateHistoryName: (
    type: 'sale' | 'expense' | 'deposit' | 'transfer',
    id: string,
    name: string,
    relatedSaleIds?: string[],
  ) => void
  updateSaleStaffId: (id: string, staffId: string | null, relatedSaleIds?: string[]) => void
  renameCustomerProfile: (fromName: string, toName: string) => boolean
  renameSupplierProfile: (shopKey: string, newName: string) => boolean
  updateExpense: (
    id: string,
    expense: {
      amount: number
      name: string
      description?: string
      billNo?: string
      billDate?: string
      createdAt?: string
      payType: ExpensePayType
      cashAmount?: number
      bankAmount?: number
      creditAmount?: number
      chequeAmount?: number
      chequeApproved?: boolean
      giveAmount?: number
      changeAmount?: number
      billNumber?: 1 | 2
      kind?: ExpenseKind
    },
  ) => void
  updateSaleBill: (
    id: string,
    updates: {
      customerName?: string
      billAmount?: number
      originalBillAmount?: number
      paidCollected?: number
      payType?: BillCreatePayType
      pendingPayType?: Extract<PayType, 'credit' | 'cheque'>
      createdAt?: string
    },
    relatedSaleIds?: string[],
  ) => void
  editPaidSalePayment: (id: string, payment: PaidSalePaymentEdit, relatedSaleIds?: string[]) => void
  replaceAllData: (data: AppData) => void
  /** Update React state from data already persisted locally (cloud restore). */
  hydrateData: (data: AppData) => void
  resetAllData: () => void
  refresh: () => void
  getTallyApiUrl: () => string
  getTallyDateScope: () => TallyDateScope
  saveTallyApiUrl: (url: string) => void
  saveTallyDateScope: (scope: TallyDateScope) => void
  syncTallyBills: () => Promise<{ connected: boolean; billCount: number; imported: number }>
  addManualTallyPendingBill: (customerName: string, billAmount: number) => void
  giveLoan: (input: {
    personName: string
    amount: number
    paySource: LoanPaySource
    note?: string
    reminderAt?: string
    reminderNote?: string
  }) => boolean
  takeLoan: (input: {
    personName: string
    amount: number
    paySource: LoanPaySource
    note?: string
    reminderAt?: string
    reminderNote?: string
  }) => boolean
  settleLoanRecord: (
    id: string,
    settlementPaySource: LoanPaySource,
    options?: { amount?: number; settledAt?: string },
  ) => boolean
  setLoanReminder: (
    id: string,
    reminderAt: string | null,
    reminderNote?: string | null,
    reminderUrgent?: boolean | null,
  ) => void
}

const CashLockContext = createContext<{
  lockHome: () => void
  unlockHome: () => void
  lockSensitive: () => void
  unlockSensitive: () => void
} | null>(null)

export function useCashLock() {
  const ctx = useContext(CashLockContext)
  if (!ctx) throw new Error('useCashLock must be used within CashProvider')
  return ctx
}

const CashContext = createContext<CashContextValue | null>(null)
const CashBootContext = createContext(false)

export type CashActionsValue = Omit<
  CashContextValue,
  | 'data'
  | 'dataBooting'
  | 'balance'
  | 'bankBalance'
  | 'pendingBills'
  | 'homeUnlocked'
  | 'sensitiveUnlocked'
  | 'pinSessionLastActivityAt'
>

const CashActionsContext = createContext<CashActionsValue | null>(null)

export function useCashActions(): CashActionsValue {
  const ctx = useContext(CashActionsContext)
  if (!ctx) throw new Error('useCashActions must be used within CashProvider')
  return ctx
}

export function useCashBooting(): boolean {
  return useContext(CashBootContext)
}

function tallyBillsToImport(bills: Awaited<ReturnType<typeof fetchTallyBills>>) {
  return bills.map((bill) => ({
    sourceId: bill.id,
    billAmount: bill.billAmount,
    customerName: bill.customerName,
    createdAt: bill.createdAt,
  }))
}

function applyTallyImport(data: AppData, bills: Awaited<ReturnType<typeof fetchTallyBills>>) {
  if (bills.length === 0) return { next: data, imported: 0 }
  const existing = new Set(
    data.sales
      .filter((s) => s.source === 'tally' && s.sourceId)
      .map((s) => s.sourceId as string),
  )
  const imported = bills.filter((b) => !existing.has(b.id)).length
  const next = importTallyBills(data, tallyBillsToImport(bills))
  return { next, imported }
}

function withTodayDrawerOpenings(data: AppData): AppData {
  const live = computeDrawerBalances(data)
  return sealTodayDrawerOpenings(data, live.cash, live.bank)
}

export function CashProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(() => loadData())
  const dataRef = useRef(data)
  const seenDataRef = useRef(data)
  if (seenDataRef.current !== data) {
    seenDataRef.current = data
    dataRef.current = data
  }
  const [dataBooting, setDataBooting] = useState(false)
  const [homeUnlocked, setHomeUnlocked] = useState(false)
  const [sensitiveUnlocked, setSensitiveUnlocked] = useState(false)
  const [pinSessionLastActivityAt, setPinSessionLastActivityAt] = useState<number | null>(null)
  const lastPinActivityRef = useRef(0)
  const pinIdleCheckRef = useRef<number | null>(null)
  const protectedRouteActiveRef = useRef(false)
  const activityFrameRef = useRef(0)

  const clearPinIdleCheck = useCallback(() => {
    if (pinIdleCheckRef.current !== null) {
      window.clearInterval(pinIdleCheckRef.current)
      pinIdleCheckRef.current = null
    }
  }, [])

  const lockAllPins = useCallback(() => {
    clearPinIdleCheck()
    setHomeUnlocked(false)
    setSensitiveUnlocked(false)
    setPinSessionLastActivityAt(null)
  }, [clearPinIdleCheck])

  const recordPinActivity = useCallback(() => {
    const now = Date.now()
    lastPinActivityRef.current = now
    setPinSessionLastActivityAt(now)
  }, [])

  const bumpProtectedActivity = useCallback(() => {
    if (!protectedRouteActiveRef.current) return
    const now = Date.now()
    lastPinActivityRef.current = now
    if (activityFrameRef.current) return
    activityFrameRef.current = window.requestAnimationFrame(() => {
      setPinSessionLastActivityAt(lastPinActivityRef.current)
      activityFrameRef.current = 0
    })
  }, [])

  const setProtectedRouteActive = useCallback((active: boolean) => {
    protectedRouteActiveRef.current = active
  }, [])

  const touchProtectedSession = useCallback(() => {
    if (!homeUnlocked) return
    recordPinActivity()
  }, [homeUnlocked, recordPinActivity])

  const activatePinSession = useCallback(() => {
    setHomeUnlocked(true)
    setSensitiveUnlocked(true)
    recordPinActivity()
  }, [recordPinActivity])

  const unlockHome = useCallback(() => activatePinSession(), [activatePinSession])
  const lockHome = useCallback(() => lockAllPins(), [lockAllPins])
  const unlockSensitive = useCallback(() => activatePinSession(), [activatePinSession])
  const lockSensitive = useCallback(() => lockAllPins(), [lockAllPins])

  useEffect(() => {
    if (!homeUnlocked && !sensitiveUnlocked) {
      clearPinIdleCheck()
      return
    }

    pinIdleCheckRef.current = window.setInterval(() => {
      if (Date.now() - lastPinActivityRef.current >= PIN_SESSION_MS) {
        lockAllPins()
      }
    }, 200)

    return () => clearPinIdleCheck()
  }, [homeUnlocked, sensitiveUnlocked, clearPinIdleCheck, lockAllPins])

  useEffect(() => {
    if (!homeUnlocked && !sensitiveUnlocked) return

    const onActivity = () => bumpProtectedActivity()
    const onPointerMove = () => bumpProtectedActivity()

    const opts: AddEventListenerOptions = { passive: true, capture: true }
    const activityEvents = [
      'pointerdown',
      'pointerup',
      'keydown',
      'keyup',
      'touchstart',
      'touchend',
      'touchmove',
      'click',
      'wheel',
      'input',
      'change',
      'focusin',
      'submit',
    ] as const
    const moveEvents = ['pointermove', 'mousemove'] as const
    const scrollEvents = ['scroll'] as const

    const root = document
    const scrollRoots = new Set<EventTarget>([
      window,
      document,
      document.documentElement,
      document.body,
      ...document.querySelectorAll('.main, .main--fit, .sidebar-nav, .layout-shell, .tab-panel'),
    ])

    for (const event of activityEvents) {
      root.addEventListener(event, onActivity, opts)
    }
    for (const event of moveEvents) {
      root.addEventListener(event, onPointerMove, opts)
    }
    for (const target of scrollRoots) {
      for (const event of scrollEvents) {
        target.addEventListener(event, onActivity, opts)
      }
    }

    return () => {
      if (activityFrameRef.current) {
        window.cancelAnimationFrame(activityFrameRef.current)
        activityFrameRef.current = 0
      }
      for (const event of activityEvents) {
        root.removeEventListener(event, onActivity, opts)
      }
      for (const event of moveEvents) {
        root.removeEventListener(event, onPointerMove, opts)
      }
      for (const target of scrollRoots) {
        for (const event of scrollEvents) {
          target.removeEventListener(event, onActivity, opts)
        }
      }
    }
  }, [homeUnlocked, sensitiveUnlocked, bumpProtectedActivity])

  useEffect(() => {
    return () => clearPinIdleCheck()
  }, [clearPinIdleCheck])

  useEffect(() => {
    applyTheme(data.theme)
  }, [data.theme])

  useEffect(() => {
    scheduleSalePaymentEventsMigration(loadData())
  }, [])

  useEffect(() => {
    const sealDayOpenings = () => {
      setData((prev) => {
        const live = computeDrawerBalances(prev)
        const next = sealTodayDrawerOpenings(prev, live.cash, live.bank)
        if (next === prev) return prev
        saveData(next)
        return next
      })
    }
    sealDayOpenings()
    const onVisible = () => {
      if (document.visibilityState === 'visible') sealDayOpenings()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', sealDayOpenings)
    const timer = window.setInterval(sealDayOpenings, 60_000)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', sealDayOpenings)
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    setCloudRemoteListener((remoteData) => {
      const heavy = remoteData.sales.length > 250 || remoteData.expenses.length > 400
      if (!heavy) {
        setDataBooting(false)
        setData(withTodayDrawerOpenings(remoteData))
        return
      }
      setDataBooting(true)
      const apply = () => {
        setData(withTodayDrawerOpenings(remoteData))
        requestAnimationFrame(() => setDataBooting(false))
      }
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(apply, { timeout: 2000 })
      } else {
        setTimeout(apply, 32)
      }
    })
    return () => setCloudRemoteListener(null)
  }, [])

  useEffect(() => {
    if (!dataBooting) return
    const timer = window.setTimeout(() => setDataBooting(false), 15000)
    return () => window.clearTimeout(timer)
  }, [dataBooting])

  // Local data loads from localStorage on mount. Cloud sync uses live Firestore
  // listener — applies remote only when cloud backup is newer than local edits.

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setInterval> | null = null

    const importBills = async () => {
      const apiUrl = getTallyApiUrl()
      if (!apiUrl) return
      const bills = await fetchTallyBills()
      if (!active || bills.length === 0) return
      setData((prev) => applyTallyImport(prev, bills).next)
    }

    void importBills()
    timer = setInterval(() => void importBills(), 30000)

    return () => {
      active = false
      if (timer) clearInterval(timer)
    }
  }, [])

  const refresh = useCallback(() => setData(loadData()), [])

  const addManualTallyPendingBill = useCallback((customerName: string, billAmount: number) => {
    setData((prev) =>
      importManualTallyPendingBill(prev, {
        billAmount,
        customerName: customerName.trim() || undefined,
      }),
    )
  }, [])

  const syncTallyBills = useCallback(async () => {
    const apiUrl = getTallyApiUrl()
    if (!apiUrl) return { connected: false, billCount: 0, imported: 0 }
    const test = await testTallyConnection(apiUrl, getTallyDateScope())
    if (!test.connected) return { connected: false, billCount: 0, imported: 0 }
    const bills = await fetchTallyBills()
    let imported = 0
    setData((prev) => {
      const result = applyTallyImport(prev, bills)
      imported = result.imported
      return result.next
    })
    return { connected: true, billCount: bills.length, imported }
  }, [])

  const saveTallyApiUrlHandler = useCallback(
    (url: string) => {
      setTallyApiUrl(url)
      void syncTallyBills()
    },
    [syncTallyBills],
  )

  const saveTallyDateScopeHandler = useCallback(
    (scope: TallyDateScope) => {
      setTallyDateScope(scope)
      void syncTallyBills()
    },
    [syncTallyBills],
  )

  const balances = useMemo(() => computeDrawerBalances(data), [data])
  const balance = balances.cash
  const bankBalance = balances.bank
  const pendingBills = useMemo(() => getPendingBills(data), [data])

  const recordSale = useCallback(
    (sale: {
      id?: string
      billAmount: number
      originalBillAmount?: number
      paidAmount: number
      changeAmount: number
      payType?: PayType
      cashAmount?: number
      bankAmount?: number
      chequeAmount?: number
      creditAmount?: number
      chequeApproved?: boolean
      parentSplitId?: string
      pendingPayType?: PayType
      customerName?: string
      status?: SaleStatus
      returns?: SaleReturnEntry[]
      staffId?: string
      customerAdvanceApplied?: number
    }) => {
      setData((prev) => addSale(prev, sale))
    },
    [],
  )

  const updatePendingSale = useCallback(
    (
      id: string,
      sale: {
        billAmount: number
        originalBillAmount?: number
        customerName?: string
        payType?: PayType
        cashAmount?: number
        bankAmount?: number
        chequeAmount?: number
        creditAmount?: number
        pendingPayType?: PayType
        paidAmount?: number
        paymentEvents?: SalePaymentEvent[]
        chequeApproved?: boolean
        pendingBalanceReclassifiedAt?: string
        pendingBalanceReclassifiedFrom?: PayType
        returns?: SaleReturnEntry[]
        staffId?: string
      },
    ) => {
      setData((prev) => updatePendingBill(prev, id, sale))
    },
    [],
  )

  const collectPendingSale = useCallback(
    (
      id: string,
      sale: {
        billAmount: number
        originalBillAmount?: number
        paidAmount: number
        changeAmount: number
        payType: PayType
        cashAmount?: number
        bankAmount?: number
        chequeAmount?: number
        creditAmount?: number
        chequeApproved?: boolean
        customerName?: string
        customerAdvanceApplied?: number
      },
    ) => {
      setData((prev) => collectPendingBill(prev, id, sale))
    },
    [],
  )

  const transferPendingCreditToChequeAction = useCallback(
    (creditSaleId: string, amount: number, customerName?: string) => {
      setData((prev) => transferPendingCreditToCheque(prev, creditSaleId, amount, customerName))
    },
    [],
  )

  const transferPendingChequeToCreditAction = useCallback(
    (chequeSaleId: string, amount: number, customerName?: string) => {
      setData((prev) => transferPendingChequeToCredit(prev, chequeSaleId, amount, customerName))
    },
    [],
  )

  const recordExpense = useCallback(
    (expense: {
      amount: number
      name: string
      payType: ExpensePayType
      cashAmount?: number
      bankAmount?: number
      chequeAmount?: number
      chequeApproved?: boolean
      giveAmount?: number
      changeAmount?: number
      kind?: ExpenseKind
      staffId?: string
      staffSalaryMonth?: string
      staffSalaryLink?: boolean
      staffSalaryCredit?: number
      createStaffIfMissing?: boolean
    }) => {
      let ok = false
      setData((prev) => {
        const result = addExpenseWithOptionalStaff(
          prev,
          {
            amount: expense.amount,
            name: expense.name.trim(),
            payType: expense.payType,
            cashAmount: expense.payType === 'split' ? expense.cashAmount : undefined,
            bankAmount:
              expense.payType === 'split' || expense.payType === 'bank'
                ? expense.bankAmount ?? (expense.payType === 'bank' ? expense.amount : undefined)
                : undefined,
            chequeAmount:
              expense.payType === 'split' || expense.payType === 'cheque'
                ? expense.chequeAmount ?? (expense.payType === 'cheque' ? expense.amount : undefined)
                : undefined,
            chequeApproved: expense.chequeApproved,
            giveAmount: expense.giveAmount,
            changeAmount: expense.changeAmount,
            kind: expense.kind ?? 'expense',
          },
          {
            staffId: expense.staffId,
            staffSalaryMonth: expense.staffSalaryMonth,
            staffSalaryLink: expense.staffSalaryLink,
            staffSalaryCredit: expense.staffSalaryCredit,
            createStaffIfMissing: expense.createStaffIfMissing,
          },
        )
        if (!result.ok) return prev
        ok = true
        return result.data
      })
      return ok
    },
    [],
  )

  const recordExpenses = useCallback(
    (
      expenses: {
        amount: number
        name: string
        description?: string
        billNo?: string
        billDate?: string
        createdAt?: string
        payType: ExpensePayType
        cashAmount?: number
        bankAmount?: number
        creditAmount?: number
        chequeAmount?: number
        chequeApproved?: boolean
        giveAmount?: number
        changeAmount?: number
        billNumber?: 1 | 2
        kind?: ExpenseKind
      }[],
    ) => {
      if (expenses.length === 0) return
      setData((prev) =>
        addExpenseBatch(
          prev,
          expenses.map((expense) => ({
            amount: expense.amount,
            name: expense.name.trim(),
            description: expense.description?.trim() || undefined,
            billNo: expense.billNo?.trim() || undefined,
            billDate: expense.billDate?.trim() || undefined,
            createdAt: expense.createdAt,
            payType: expense.payType,
            cashAmount: expense.payType === 'split' ? expense.cashAmount : undefined,
            bankAmount:
              expense.payType === 'split' || expense.payType === 'bank'
                ? expense.bankAmount ?? (expense.payType === 'bank' ? expense.amount : undefined)
                : undefined,
            creditAmount:
              expense.payType === 'split' || expense.payType === 'credit'
                ? expense.creditAmount ?? (expense.payType === 'credit' ? expense.amount : undefined)
                : undefined,
            chequeAmount:
              expense.payType === 'split' || expense.payType === 'cheque'
                ? expense.chequeAmount ?? (expense.payType === 'cheque' ? expense.amount : undefined)
                : undefined,
            chequeApproved: expense.chequeApproved,
            giveAmount: expense.giveAmount,
            changeAmount: expense.changeAmount,
            billNumber: expense.billNumber,
            kind: expense.kind ?? 'expense',
          })),
        ),
      )
    },
    [],
  )

  const recordIndependentExpenses = useCallback(
    (
      expenses: {
        amount: number
        name: string
        description?: string
        billNo?: string
        billDate?: string
        createdAt?: string
        payType: ExpensePayType
        cashAmount?: number
        bankAmount?: number
        creditAmount?: number
        chequeAmount?: number
        chequeApproved?: boolean
        giveAmount?: number
        changeAmount?: number
        billNumber?: 1 | 2
        kind?: ExpenseKind
      }[],
    ) => {
      if (expenses.length === 0) return
      setData((prev) => {
        let next = prev
        for (const expense of expenses) {
          next = addExpenseBatch(next, [
            {
              amount: expense.amount,
              name: expense.name.trim(),
              description: expense.description?.trim() || undefined,
              billNo: expense.billNo?.trim() || undefined,
              billDate: expense.billDate?.trim() || undefined,
              createdAt: expense.createdAt,
              payType: expense.payType,
              cashAmount: expense.payType === 'split' ? expense.cashAmount : undefined,
              bankAmount:
                expense.payType === 'split' || expense.payType === 'bank'
                  ? expense.bankAmount ?? (expense.payType === 'bank' ? expense.amount : undefined)
                  : undefined,
              creditAmount:
                expense.payType === 'split' || expense.payType === 'credit'
                  ? expense.creditAmount ?? (expense.payType === 'credit' ? expense.amount : undefined)
                  : undefined,
              chequeAmount:
                expense.payType === 'split' || expense.payType === 'cheque'
                  ? expense.chequeAmount ?? (expense.payType === 'cheque' ? expense.amount : undefined)
                  : undefined,
              chequeApproved: expense.chequeApproved,
              giveAmount: expense.giveAmount,
              changeAmount: expense.changeAmount,
              billNumber: expense.billNumber,
              kind: expense.kind ?? 'expense',
            },
          ])
        }
        return next
      })
    },
    [],
  )

  const recordTransfer = useCallback(
    (transfer: { amount: number; name: string; direction: TransferDirection }) => {
      setData((prev) =>
        addTransfer(prev, {
          amount: transfer.amount,
          name: transfer.name.trim(),
          direction: transfer.direction,
        }),
      )
    },
    [],
  )

  const updateOpeningBankBalance = useCallback((amount: number) => {
    setData((prev) => setOpeningBankBalance(prev, amount))
  }, [])

  const updateHomePin = useCallback((pin: string) => {
    setData((prev) => setHomePin(prev, pin))
    const cloudUser = getCloudUser()
    if (cloudUser) {
      void recordCloudPinChange(cloudUser.uid)
    }
  }, [])

  const updatePinLength = useCallback((pinLength: 4 | 6) => {
    setData((prev) => setPinLength(prev, pinLength))
  }, [])

  const updateAdvanceSalesCountMode = useCallback((mode: 'on_bill' | 'on_receive') => {
    setData((prev) => setAdvanceSalesCountMode(prev, mode))
  }, [])

  const setCustomerAdvanceCountInSalesHandler = useCallback(
    (entryId: string, countInSalesOnReceive: boolean) => {
      setData((prev) => setCustomerAdvanceCountInSales(prev, entryId, countInSalesOnReceive))
    },
    [],
  )

  const setAppTheme = useCallback((theme: AppTheme) => {
    setData((prev) => setTheme(prev, theme))
    applyTheme(theme)
  }, [])

  const updateOpeningBalance = useCallback((amount: number) => {
    setData((prev) => setOpeningBalance(prev, amount))
  }, [])

  const removeSale = useCallback((id: string, relatedSaleIds?: string[]) => {
    setData((prev) => deleteSale(prev, id, relatedSaleIds))
  }, [])

  const removeExpense = useCallback((id: string) => {
    setData((prev) => deleteExpense(prev, id))
  }, [])

  const removeLoan = useCallback((id: string) => {
    setData((prev) => deleteLoan(prev, id))
  }, [])

  const removeLoanSettlement = useCallback((loanId: string, eventId: string) => {
    setData((prev) => deleteLoanSettlement(prev, loanId, eventId))
  }, [])

  const addStaff = useCallback(
    (input: {
      name: string
      monthlySalary: number
      linkExisting?: boolean
      commissionPercent?: number
      isSalesStaff?: boolean
    }): boolean => {
      let success = false
      setData((prev) => {
        const next = addStaffMember(prev, input)
        success = next !== prev
        return next
      })
      return success
    },
    [],
  )

  const updateStaff = useCallback(
    (
      id: string,
      updates: {
        name?: string
        monthlySalary?: number
        salaryDaysPerMonth?: number
        commissionPercent?: number
        active?: boolean
        isSalesStaff?: boolean
      },
    ) => {
      setData((prev) => updateStaffMember(prev, id, updates))
    },
    [],
  )

  const updateStaffCommissionDefault = useCallback((percent: number) => {
    setData((prev) => updateStaffCommissionDefaultPercent(prev, percent))
  }, [])

  const updateStaffBonusMonthSettingsHandler = useCallback(
    (
      monthKey: string,
      updates: {
        collectedRounded?: number | null
        poolPercent?: number | null
        parts?: import('../types').StaffBonusPart[] | null
        remainderMembers?: import('../types').StaffBonusMemberShare[] | null
        plan?: import('../types').StaffBonusMonthSettings | null
      },
    ) => {
      setData((prev) => updateStaffBonusMonthSettings(prev, monthKey, updates))
    },
    [],
  )

  const removeStaff = useCallback((id: string) => {
    setData((prev) => deleteStaffMember(prev, id))
  }, [])

  const addStaffLeaveHandler = useCallback(
    (input: { staffId: string; date: string; type: StaffLeaveType }): string | null => {
      let error: string | null = 'Could not save leave.'
      setData((prev) => {
        const result = addStaffLeave(prev, input)
        if (result.ok) {
          error = null
          return result.data
        }
        error = result.error ?? error
        return prev
      })
      return error
    },
    [],
  )

  const removeStaffLeaveHandler = useCallback((leaveId: string) => {
    setData((prev) => deleteStaffLeave(prev, leaveId))
  }, [])

  const setStaffAttendanceHandler = useCallback(
    (input: {
      staffId: string
      date: string
      type: StaffLeaveType | 'unset'
    }): string | null => {
      let error: string | null = 'Could not save attendance.'
      setData((prev) => {
        const result = setStaffAttendance(prev, input)
        if (result.ok) {
          error = null
          return result.data
        }
        error = result.error ?? error
        return prev
      })
      return error
    },
    [],
  )

  const applyStaffSalaryAdvanceHandler = useCallback(
    (input: { staffId: string; fromMonth: string; amount?: number }): string | null => {
      let error: string | null = 'Could not apply to next month.'
      setData((prev) => {
        const result = applyStaffSalaryAdvance(prev, {
          staffId: input.staffId,
          fromMonth: input.fromMonth as SalaryMonthKey,
          amount: input.amount,
        })
        if (result.ok) {
          error = null
          return result.data
        }
        error = result.error ?? error
        return prev
      })
      return error
    },
    [],
  )

  const applyUnappliedSalaryBalanceHandler = useCallback(
    (input: {
      staffId: string
      fromMonth: string
      toMonth: string
      amount: number
    }): string | null => {
      let error: string | null = 'Could not apply salary balance.'
      setData((prev) => {
        const result = applyUnappliedSalaryBalance(prev, {
          staffId: input.staffId,
          fromMonth: input.fromMonth as SalaryMonthKey,
          toMonth: input.toMonth as SalaryMonthKey,
          amount: input.amount,
        })
        if (result.ok) {
          error = null
          return result.data
        }
        error = result.error ?? error
        return prev
      })
      return error
    },
    [],
  )

  const applyStaffExcessToNextMonthHandler = useCallback(
    (input: { staffId: string; fromMonth: string; amount: number }): string | null => {
      let error: string | null = 'Could not apply to next month.'
      setData((prev) => {
        const result = applyStaffExcessToNextMonth(prev, {
          staffId: input.staffId,
          fromMonth: input.fromMonth as SalaryMonthKey,
          amount: input.amount,
        })
        if (result.ok) {
          error = null
          return result.data
        }
        error = result.error ?? error
        return prev
      })
      return error
    },
    [],
  )

  const removeStaffSalaryAdvanceHandler = useCallback((advanceId: string): string | null => {
    let error: string | null = 'Could not cancel the applied amount.'
    setData((prev) => {
      const result = removeStaffSalaryAdvance(prev, advanceId)
      if (result.ok) {
        error = null
        return result.data
      }
      error = result.error ?? error
      return prev
    })
    return error
  }, [])

  const updateExpenseStaffSalaryMonthHandler = useCallback((expenseId: string, staffSalaryMonth: string) => {
    setData((prev) => updateExpenseStaffSalaryMonth(prev, expenseId, staffSalaryMonth))
  }, [])

  const unlinkExpenseFromStaffHandler = useCallback((expenseId: string) => {
    setData((prev) => unlinkExpenseFromStaff(prev, expenseId))
  }, [])

  const addSupplier = useCallback((name: string) => {
    setData((prev) => addSupplierToData(prev, name))
  }, [])

  const pruneOrphanSuppliers = useCallback(() => {
    setData((prev) => pruneSuppliersWithoutBills(prev))
  }, [])

  const addSupplierItem = useCallback((name: string, item: string) => {
    setData((prev) => addSupplierItemToData(prev, name, item))
  }, [])

  const cancelApprovedChequeSale = useCallback(
    (id: string, eventIndex?: number | null): boolean => {
      let ok = false
      setData((prev) => {
        const next =
          eventIndex === undefined
            ? cancelApprovedCheque(prev, id)
            : cancelApprovedChequeEntry(prev, id, eventIndex)
        ok = next !== prev
        return next
      })
      return ok
    },
    [],
  )

  const updateApprovedChequeDateHandler = useCallback(
    (
      id: string,
      eventIndex: number | null,
      atIso: string,
      options?: { applyToAll?: boolean },
    ): boolean => {
      let ok = false
      setData((prev) => {
        const next = updateApprovedChequeEntryDate(prev, id, eventIndex, atIso, options)
        ok = next !== prev
        return next
      })
      return ok
    },
    [],
  )

  const cancelCreditCollectionHandler = useCallback(
    (id: string, eventIndex?: number | null): boolean => {
      let ok = false
      setData((prev) => {
        const next = cancelCreditCollectionEntry(prev, id, eventIndex ?? null)
        ok = next !== prev
        return next
      })
      return ok
    },
    [],
  )

  const updateCreditCollectionDateHandler = useCallback(
    (
      id: string,
      eventIndex: number | null,
      atIso: string,
      options?: { applyToAll?: boolean },
    ): boolean => {
      let ok = false
      setData((prev) => {
        const next = updateCreditCollectionEntryDate(prev, id, eventIndex, atIso, options)
        ok = next !== prev
        return next
      })
      return ok
    },
    [],
  )

  const cancelPurchaseCreditBalance = useCallback((id: string) => {
    setData((prev) => cancelPurchaseCredit(prev, id))
  }, [])

  const cancelSaleCreditBalance = useCallback((id: string, relatedSaleIds?: string[]) => {
    setData((prev) => cancelSaleCredit(prev, id, relatedSaleIds))
  }, [])

  const cancelSaleChequeBalance = useCallback((id: string, relatedSaleIds?: string[]) => {
    setData((prev) => cancelSaleCheque(prev, id, relatedSaleIds))
  }, [])

  const cancelSaleChequeAsUnpaidHandler = useCallback(
    (id: string, relatedSaleIds?: string[]): boolean => {
      let ok = false
      setData((prev) => {
        const next = cancelSaleChequeAsUnpaid(prev, id, relatedSaleIds)
        ok = next !== prev
        return next
      })
      return ok
    },
    [],
  )

  const cancelSaleCreditAsUnpaidHandler = useCallback(
    (id: string, relatedSaleIds?: string[]): boolean => {
      let ok = false
      setData((prev) => {
        const next = cancelSaleCreditAsUnpaid(prev, id, relatedSaleIds)
        ok = next !== prev
        return next
      })
      return ok
    },
    [],
  )

  const setBillReminderHandler = useCallback(
    (id: string, reminderAt: string | null, reminderNote?: string | null) => {
      setData((prev) => setSaleReminder(prev, id, reminderAt, reminderNote))
    },
    [],
  )

  const setCustomerReminderHandler = useCallback(
    (
      customerName: string,
      kind: 'credit' | 'cheque',
      reminderAt: string | null,
      reminderNote?: string | null,
    ) => {
      setData((prev) => setCustomerReminder(prev, customerName, kind, reminderAt, reminderNote))
    },
    [],
  )

  const updateReminderAlertSettingsHandler = useCallback((settings: ReminderAlertSettings) => {
    setData((prev) => setReminderAlertSettings(prev, settings))
  }, [])

  const commitLoanData = useCallback((next: AppData): boolean => {
    if (next === dataRef.current) return false
    dataRef.current = next
    setData(next)
    return true
  }, [])

  const giveLoanHandler = useCallback(
    (input: {
      personName: string
      amount: number
      paySource: LoanPaySource
      note?: string
      reminderAt?: string
      reminderNote?: string
    }): boolean => {
      return commitLoanData(addLoan(dataRef.current, { ...input, kind: 'lend' }))
    },
    [commitLoanData],
  )

  const takeLoanHandler = useCallback(
    (input: {
      personName: string
      amount: number
      paySource: LoanPaySource
      note?: string
      reminderAt?: string
      reminderNote?: string
    }): boolean => {
      return commitLoanData(addLoan(dataRef.current, { ...input, kind: 'borrow' }))
    },
    [commitLoanData],
  )

  const settleLoanRecordHandler = useCallback(
    (
      id: string,
      settlementPaySource: LoanPaySource,
      options?: { amount?: number; settledAt?: string },
    ): boolean => {
      return commitLoanData(settleLoan(dataRef.current, id, settlementPaySource, options))
    },
    [commitLoanData],
  )

  const setLoanReminderHandler = useCallback(
    (
      id: string,
      reminderAt: string | null,
      reminderNote?: string | null,
      reminderUrgent?: boolean | null,
    ) => {
      setData((prev) => setLoanReminder(prev, id, reminderAt, reminderNote, reminderUrgent))
    },
    [],
  )

  const applyPurchaseCreditPaymentHandler = useCallback(
    (
      id: string,
      payment: {
        payType: ExpensePayType
        payAmount: number
        cashAmount?: number
        bankAmount?: number
        chequeAmount?: number
        chequeApproved?: boolean
      },
    ) => {
      setData((prev) => applyPurchaseCreditPayment(prev, id, payment))
    },
    [],
  )

  const applyBulkPurchaseCreditPaymentsHandler = useCallback(
    (
      payments: Array<{
        id: string
        payment: {
          payType: ExpensePayType
          payAmount: number
          cashAmount?: number
          bankAmount?: number
          chequeAmount?: number
          chequeApproved?: boolean
        }
      }>,
    ) => {
      setData((prev) => applyBulkPurchaseCreditPayments(prev, payments))
    },
    [],
  )

  const applyBulkSaleCreditPaymentsHandler = useCallback(
    (
      payments: Array<{
        id: string
        payment: {
          collected: number
          payType: PayType
          cashAmount?: number
          bankAmount?: number
          chequeAmount?: number
          chequeApproved?: boolean
          customerName?: string
          changeAmount?: number
          collectTarget?: number
        }
      }>,
    ) => {
      setData((prev) => applyBulkSaleCreditPayments(prev, payments))
    },
    [],
  )

  const restoreTrashRecordHandler = useCallback((kind: TrashKind, id: string) => {
    setData((prev) => restoreTrashRecord(prev, kind, id))
  }, [])

  const purgeTrashRecordHandler = useCallback((kind: TrashKind, id: string) => {
    setData((prev) => purgeTrashRecord(prev, kind, id))
  }, [])

  const emptyTrashHandler = useCallback(() => {
    setData((prev) => emptyTrash(prev))
  }, [])

  const collectBalancePaymentHandler = useCallback(
    (
      id: string,
      payment: {
        dueAmount: number
        collected: number
        payType: PayType
        cashAmount?: number
        bankAmount?: number
        chequeAmount?: number
        chequeApproved?: boolean
        customerName?: string
        changeAmount?: number
        collectTarget?: number
      },
    ) => {
      setData((prev) => {
        if (payment.collected <= 0) return prev

        return applyPartialBalanceSaleCollection(prev, id, {
          collected: payment.collected,
          payType: payment.payType,
          cashAmount: payment.cashAmount,
          bankAmount: payment.bankAmount,
          chequeAmount: payment.chequeAmount,
          chequeApproved: payment.chequeApproved,
          customerName: payment.customerName,
          changeAmount: payment.changeAmount,
          collectTarget: payment.collectTarget,
        })
      })
    },
    [],
  )

  const updateHistoryName = useCallback(
    (
      type: 'sale' | 'expense' | 'deposit' | 'transfer',
      id: string,
      name: string,
      relatedSaleIds?: string[],
    ) => {
      setData((prev) =>
        type === 'sale'
          ? updateSaleCustomerName(prev, id, name, relatedSaleIds)
          : updateExpenseName(prev, id, name),
      )
    },
    [],
  )

  const updateSaleStaffIdHandler = useCallback(
    (id: string, staffId: string | null, relatedSaleIds?: string[]) => {
      setData((prev) => updateSaleStaffId(prev, id, staffId, relatedSaleIds))
    },
    [],
  )

  const renameCustomerProfileHandler = useCallback((fromName: string, toName: string) => {
    const from = fromName.trim()
    const to = toName.trim()
    if (!from || !to) return false

    let changed = false
    setData((prev) => {
      const next = renameCustomer(prev, from, to)
      if (next !== prev) changed = true
      return next
    })
    return changed
  }, [])

  const renameSupplierProfileHandler = useCallback((shopKey: string, newName: string) => {
    const trimmed = newName.trim()
    if (!shopKey.trim() || !trimmed) return false

    let changed = false
    setData((prev) => {
      const next = renameSupplier(prev, shopKey, trimmed)
      if (next !== prev) changed = true
      return next
    })
    return changed
  }, [])

  const updateExpenseHandler = useCallback(
    (
      id: string,
      expense: {
        amount: number
        name: string
        description?: string
        billNo?: string
        billDate?: string
        createdAt?: string
        payType: ExpensePayType
        cashAmount?: number
        bankAmount?: number
        creditAmount?: number
        chequeAmount?: number
        chequeApproved?: boolean
        giveAmount?: number
        changeAmount?: number
        billNumber?: 1 | 2
        kind?: ExpenseKind
      },
    ) => {
      setData((prev) =>
        updateExpense(prev, id, {
          amount: expense.amount,
          name: expense.name.trim(),
          description: expense.description?.trim() || undefined,
          billNo: expense.billNo?.trim() || undefined,
          billDate: expense.billDate?.trim() || undefined,
          createdAt: expense.createdAt,
          payType: expense.payType,
          cashAmount: expense.payType === 'split' ? expense.cashAmount : undefined,
          bankAmount:
            expense.payType === 'split' || expense.payType === 'bank'
              ? expense.bankAmount ?? (expense.payType === 'bank' ? expense.amount : undefined)
              : undefined,
          creditAmount:
            expense.payType === 'split' || expense.payType === 'credit'
              ? expense.creditAmount ?? (expense.payType === 'credit' ? expense.amount : undefined)
              : undefined,
          chequeAmount:
            expense.payType === 'split' || expense.payType === 'cheque'
              ? expense.chequeAmount ?? (expense.payType === 'cheque' ? expense.amount : undefined)
              : undefined,
          chequeApproved: expense.chequeApproved,
          giveAmount: expense.giveAmount,
          changeAmount: expense.changeAmount,
          billNumber: expense.billNumber,
          kind: expense.kind ?? 'expense',
        }),
      )
    },
    [],
  )

  const updateSaleBillHandler = useCallback(
    (
      id: string,
      updates: {
        customerName?: string
        billAmount?: number
        originalBillAmount?: number
        paidCollected?: number
        payType?: BillCreatePayType
        pendingPayType?: Extract<PayType, 'credit' | 'cheque'>
        createdAt?: string
      },
      relatedSaleIds?: string[],
    ) => {
      setData((prev) => updateSaleBill(prev, id, updates, relatedSaleIds))
    },
    [],
  )

  const applySaleReturnHandler = useCallback(
    (
      saleId: string,
      input: {
        itemName: string
        quantity: number
        rate: number
        discountAmount?: number
        gstPercent?: number
        taxAmount?: number
      },
    ) => {
      setData((prev) => applySaleReturn(prev, saleId, input))
    },
    [],
  )

  const replaceSaleReturnsHandler = useCallback(
    (saleId: string, returns: SaleReturnEntry[]) => {
      setData((prev) => replaceSaleReturns(prev, saleId, returns))
    },
    [],
  )

  const upsertBillingProductHandler = useCallback(
    (input: {
      id?: string
      alias: string
      name: string
      unit: BillingProductUnit
      defaultRate?: number
    }) => {
      setData((prev) => upsertBillingProduct(prev, input))
    },
    [],
  )

  const removeBillingProductHandler = useCallback((productId: string) => {
    setData((prev) => removeBillingProduct(prev, productId))
  }, [])

  const upsertCustomerProfileHandler = useCallback(
    (input: { name: string; phone?: string; address?: string }) => {
      setData((prev) => upsertCustomerProfile(prev, input))
    },
    [],
  )

  const saveUtilityPendingBillHandler = useCallback(
    (input: {
      id?: string
      customerName: string
      customerPhone?: string
      customerAddress?: string
      billLines: SaleBillLine[]
      discountAmount: number
      gstPercent: number
      cgstAmount: number
      sgstAmount: number
      grandTotal: number
      utilityBillNo?: number
      asPending?: boolean
    }): { id: string; utilityBillNo?: number } | null => {
      let result: { id: string; utilityBillNo?: number } | null = input.id
        ? { id: input.id, utilityBillNo: input.utilityBillNo }
        : null
      setData((prev) => {
        const beforeIds = new Set(prev.sales.map((row) => row.id))
        const next = saveUtilityPendingBill(prev, input)
        const sale = input.id
          ? next.sales.find((row) => row.id === input.id) ??
            next.sales.find(
              (row) =>
                row.source === 'utilities' &&
                row.utilityDocKind === 'created' &&
                row.utilityBillNo === input.utilityBillNo,
            )
          : next.sales.find(
              (row) =>
                row.source === 'utilities' &&
                row.utilityDocKind === 'created' &&
                !beforeIds.has(row.id),
            ) ??
            next.sales.find(
              (row) => row.source === 'utilities' && !beforeIds.has(row.id),
            )
        if (sale) {
          result = { id: sale.id, utilityBillNo: sale.utilityBillNo }
        }
        return next
      })
      return result
    },
    [],
  )

  const deleteUtilityPendingBalanceHandler = useCallback((pendingId: string) => {
    setData((prev) => deleteUtilityPendingBalance(prev, pendingId))
  }, [])

  const deleteUtilityCreatedBillHandler = useCallback((createdId: string) => {
    setData((prev) => deleteUtilityCreatedBill(prev, createdId))
  }, [])

  const replaceAdvanceReturnEntriesHandler = useCallback(
    (advanceId: string, returns: SaleReturnEntry[]) => {
      setData((prev) => replaceAdvanceReturnEntries(prev, advanceId, returns))
    },
    [],
  )

  const cancelSaleReturnHandler = useCallback((saleId: string, returnId: string) => {
    setData((prev) => cancelSaleReturn(prev, saleId, returnId))
  }, [])

  const recordCustomerAdvanceHandler = useCallback(
    (input: {
      customerName: string
      amount: number
      payType: 'cash' | 'bank'
      note?: string
      countInSalesOnReceive?: boolean
      staffId?: string
      applyToSaleId?: string
    }) => {
      let ok = false
      setData((prev) => {
        const next = recordCustomerAdvance(prev, input)
        ok = next !== prev
        return next
      })
      return ok
    },
    [],
  )

  const unapplyCustomerAdvanceFromSaleHandler = useCallback((appliedEntryId: string) => {
    let ok = false
    setData((prev) => {
      const next = unapplyCustomerAdvanceFromSale(prev, appliedEntryId)
      ok = next !== prev
      return next
    })
    return ok
  }, [])

  const deleteCustomerAdvanceEntryHandler = useCallback((entryId: string) => {
    let ok = false
    setData((prev) => {
      const next = deleteCustomerAdvanceEntry(prev, entryId)
      ok = next !== prev
      return next
    })
    return ok
  }, [])

  const creditCustomerAdvanceFromReturnHandler = useCallback(
    (input: {
      customerName: string
      amount: number
      returnEntryId?: string
      note?: string
      returnEntries?: SaleReturnEntry[]
      staffId?: string
    }) => {
      let ok = false
      setData((prev) => {
        const next = creditCustomerAdvanceFromReturn(prev, input)
        ok = next !== prev
        return next
      })
      return ok
    },
    [],
  )

  const refundCustomerAdvanceHandler = useCallback(
    (input: {
      customerName: string
      amount: number
      cashAmount?: number
      bankAmount?: number
      note?: string
    }) => {
      let ok = false
      setData((prev) => {
        const next = refundCustomerAdvance(prev, input)
        ok = next !== prev
        return next
      })
      return ok
    },
    [],
  )

  const editPaidSalePaymentHandler = useCallback(
    (id: string, payment: PaidSalePaymentEdit, relatedSaleIds?: string[]) => {
      setData((prev) => editPaidSalePayment(prev, id, payment, relatedSaleIds))
    },
    [],
  )

  const replaceAllData = useCallback((next: AppData) => {
    setData(replaceData(next))
  }, [])

  const hydrateData = useCallback((next: AppData) => {
    const heavy = next.sales.length > 250 || next.expenses.length > 400
    if (!heavy) {
      setDataBooting(false)
      setData(next)
      return
    }
    setDataBooting(true)
    const apply = () => {
      setData(next)
      requestAnimationFrame(() => setDataBooting(false))
    }
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(apply, { timeout: 2000 })
    } else {
      setTimeout(apply, 32)
    }
  }, [])

  const resetAllData = useCallback(() => {
    setData(clearAllLocalData())
    lockAllPins()
  }, [lockAllPins])

  const dataStore = useMemo(() => createCashDataStore(), [])
  const derivedStore = useMemo(() => createCashDerivedStore(), [])

  const dataSnapshot = useMemo(
    () => ({
      data,
      dataBooting,
      balance,
      bankBalance,
      pendingBills,
      homeUnlocked,
      sensitiveUnlocked,
      pinSessionLastActivityAt,
    }),
    [data, dataBooting, balance, bankBalance, pendingBills, homeUnlocked, sensitiveUnlocked, pinSessionLastActivityAt],
  )

  useEffect(() => {
    dataStore.setSnapshot(dataSnapshot)
  }, [dataStore, dataSnapshot])

  useEffect(() => {
    let cancelled = false
    let idleId: number | null = null
    let timeoutId: ReturnType<typeof setTimeout> | null = null

    const buildDerived = (): CashDerivedSnapshot => ({
      historyItems: buildHistoryItems(data),
      cashActivityItems: buildCashActivityItems(data),
      bankActivityItems: buildBankActivityItems(data),
      purchaseHistoryItems: buildPurchaseHistoryItems(data),
      purchaseCreditItems: buildPurchaseCreditItems(data),
      normalExpenseHistoryItems: buildNormalExpenseHistoryItems(data),
      loanOutflowHistoryItems: buildLoanOutflowHistoryItems(data),
    })

    const apply = () => {
      idleId = null
      timeoutId = null
      if (cancelled) return
      derivedStore.setDerived(buildDerived())
    }

    const schedule = () => {
      if (cancelled) return
      if (idleId !== null && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(idleId)
        idleId = null
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId)
        timeoutId = null
      }
      if (typeof requestIdleCallback === 'function') {
        idleId = requestIdleCallback(apply, { timeout: 120 })
      } else {
        timeoutId = window.setTimeout(apply, 0)
      }
    }

    schedule()
    return () => {
      cancelled = true
      if (idleId !== null && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(idleId)
      }
      if (timeoutId !== null) window.clearTimeout(timeoutId)
    }
  }, [data, derivedStore])

  const actionsValue = useMemo(
    (): CashActionsValue => ({
      unlockHome,
      lockHome,
      unlockSensitive,
      lockSensitive,
      setProtectedRouteActive,
      touchProtectedSession,
      recordSale,
      updatePendingSale,
      collectPendingSale,
      transferPendingCreditToCheque: transferPendingCreditToChequeAction,
      transferPendingChequeToCredit: transferPendingChequeToCreditAction,
      recordExpense,
      recordExpenses,
      recordIndependentExpenses,
      recordTransfer,
      updateOpeningBalance,
      updateOpeningBankBalance,
      updateHomePin,
      updatePinLength,
      updateAdvanceSalesCountMode,
      setCustomerAdvanceCountInSales: setCustomerAdvanceCountInSalesHandler,
      setAppTheme,
      removeSale,
      removeExpense,
      removeLoan,
      removeLoanSettlement,
      addStaff,
      updateStaff,
      updateStaffCommissionDefault,
      updateStaffBonusMonthSettings: updateStaffBonusMonthSettingsHandler,
      removeStaff,
      addStaffLeave: addStaffLeaveHandler,
      setStaffAttendance: setStaffAttendanceHandler,
      removeStaffLeave: removeStaffLeaveHandler,
      applyStaffSalaryAdvance: applyStaffSalaryAdvanceHandler,
      applyUnappliedSalaryBalance: applyUnappliedSalaryBalanceHandler,
      applyStaffExcessToNextMonth: applyStaffExcessToNextMonthHandler,
      removeStaffSalaryAdvance: removeStaffSalaryAdvanceHandler,
      updateExpenseStaffSalaryMonth: updateExpenseStaffSalaryMonthHandler,
      unlinkExpenseFromStaff: unlinkExpenseFromStaffHandler,
      addSupplier,
      pruneOrphanSuppliers,
      addSupplierItem,
      cancelApprovedCheque: cancelApprovedChequeSale,
      updateApprovedChequeDate: updateApprovedChequeDateHandler,
      cancelCreditCollection: cancelCreditCollectionHandler,
      updateCreditCollectionDate: updateCreditCollectionDateHandler,
      cancelPurchaseCredit: cancelPurchaseCreditBalance,
      cancelSaleCredit: cancelSaleCreditBalance,
      cancelSaleCheque: cancelSaleChequeBalance,
      cancelSaleChequeAsUnpaid: cancelSaleChequeAsUnpaidHandler,
      cancelSaleCreditAsUnpaid: cancelSaleCreditAsUnpaidHandler,
      setBillReminder: setBillReminderHandler,
      setCustomerReminder: setCustomerReminderHandler,
      updateReminderAlertSettings: updateReminderAlertSettingsHandler,
      applyPurchaseCreditPayment: applyPurchaseCreditPaymentHandler,
      applyBulkPurchaseCreditPayments: applyBulkPurchaseCreditPaymentsHandler,
      applyBulkSaleCreditPayments: applyBulkSaleCreditPaymentsHandler,
      restoreTrashRecord: restoreTrashRecordHandler,
      purgeTrashRecord: purgeTrashRecordHandler,
      emptyTrash: emptyTrashHandler,
      collectCreditPayment: collectBalancePaymentHandler,
      collectChequePayment: collectBalancePaymentHandler,
      updateHistoryName,
      updateSaleStaffId: updateSaleStaffIdHandler,
      renameCustomerProfile: renameCustomerProfileHandler,
      renameSupplierProfile: renameSupplierProfileHandler,
      updateExpense: updateExpenseHandler,
      updateSaleBill: updateSaleBillHandler,
      applySaleReturn: applySaleReturnHandler,
      replaceSaleReturns: replaceSaleReturnsHandler,
      replaceAdvanceReturnEntries: replaceAdvanceReturnEntriesHandler,
      upsertBillingProduct: upsertBillingProductHandler,
      removeBillingProduct: removeBillingProductHandler,
      upsertCustomerProfile: upsertCustomerProfileHandler,
      saveUtilityPendingBill: saveUtilityPendingBillHandler,
      deleteUtilityPendingBalance: deleteUtilityPendingBalanceHandler,
      deleteUtilityCreatedBill: deleteUtilityCreatedBillHandler,
      cancelSaleReturn: cancelSaleReturnHandler,
      recordCustomerAdvance: recordCustomerAdvanceHandler,
      unapplyCustomerAdvanceFromSale: unapplyCustomerAdvanceFromSaleHandler,
      deleteCustomerAdvanceEntry: deleteCustomerAdvanceEntryHandler,
      creditCustomerAdvanceFromReturn: creditCustomerAdvanceFromReturnHandler,
      refundCustomerAdvance: refundCustomerAdvanceHandler,
      editPaidSalePayment: editPaidSalePaymentHandler,
      replaceAllData,
      hydrateData,
      resetAllData,
      refresh,
      getTallyApiUrl,
      getTallyDateScope,
      saveTallyApiUrl: saveTallyApiUrlHandler,
      saveTallyDateScope: saveTallyDateScopeHandler,
      syncTallyBills,
      addManualTallyPendingBill,
      giveLoan: giveLoanHandler,
      takeLoan: takeLoanHandler,
      settleLoanRecord: settleLoanRecordHandler,
      setLoanReminder: setLoanReminderHandler,
    }),
    [
      unlockHome,
      lockHome,
      unlockSensitive,
      lockSensitive,
      setProtectedRouteActive,
      touchProtectedSession,
      recordSale,
      updatePendingSale,
      collectPendingSale,
      transferPendingCreditToChequeAction,
      transferPendingChequeToCreditAction,
      recordExpense,
      recordExpenses,
      recordIndependentExpenses,
      recordTransfer,
      updateOpeningBalance,
      updateOpeningBankBalance,
      updateHomePin,
      updatePinLength,
      updateAdvanceSalesCountMode,
      setCustomerAdvanceCountInSalesHandler,
      setAppTheme,
      removeSale,
      removeExpense,
      removeLoan,
      removeLoanSettlement,
      addStaff,
      updateStaff,
      updateStaffCommissionDefault,
      updateStaffBonusMonthSettingsHandler,
      removeStaff,
      addStaffLeaveHandler,
      setStaffAttendanceHandler,
      removeStaffLeaveHandler,
      applyStaffSalaryAdvanceHandler,
      applyUnappliedSalaryBalanceHandler,
      applyStaffExcessToNextMonthHandler,
      removeStaffSalaryAdvanceHandler,
      updateExpenseStaffSalaryMonthHandler,
      unlinkExpenseFromStaffHandler,
      addSupplier,
      pruneOrphanSuppliers,
      addSupplierItem,
      cancelApprovedChequeSale,
      updateApprovedChequeDateHandler,
      cancelCreditCollectionHandler,
      updateCreditCollectionDateHandler,
      cancelPurchaseCreditBalance,
      cancelSaleCreditBalance,
      cancelSaleChequeBalance,
      cancelSaleChequeAsUnpaidHandler,
      cancelSaleCreditAsUnpaidHandler,
      setBillReminderHandler,
      setCustomerReminderHandler,
      updateReminderAlertSettingsHandler,
      applyPurchaseCreditPaymentHandler,
      applyBulkPurchaseCreditPaymentsHandler,
      applyBulkSaleCreditPaymentsHandler,
      restoreTrashRecordHandler,
      purgeTrashRecordHandler,
      emptyTrashHandler,
      collectBalancePaymentHandler,
      updateHistoryName,
      updateSaleStaffIdHandler,
      renameCustomerProfileHandler,
      renameSupplierProfileHandler,
      updateExpenseHandler,
      updateSaleBillHandler,
      applySaleReturnHandler,
      replaceSaleReturnsHandler,
      replaceAdvanceReturnEntriesHandler,
      upsertBillingProductHandler,
      removeBillingProductHandler,
      upsertCustomerProfileHandler,
      saveUtilityPendingBillHandler,
      deleteUtilityPendingBalanceHandler,
      deleteUtilityCreatedBillHandler,
      cancelSaleReturnHandler,
      recordCustomerAdvanceHandler,
      unapplyCustomerAdvanceFromSaleHandler,
      deleteCustomerAdvanceEntryHandler,
      creditCustomerAdvanceFromReturnHandler,
      refundCustomerAdvanceHandler,
      editPaidSalePaymentHandler,
      replaceAllData,
      hydrateData,
      resetAllData,
      refresh,
      saveTallyApiUrlHandler,
      saveTallyDateScopeHandler,
      syncTallyBills,
      addManualTallyPendingBill,
      giveLoanHandler,
      takeLoanHandler,
      settleLoanRecordHandler,
      setLoanReminderHandler,
    ],
  )

  const value = useMemo(
    (): CashContextValue => ({
      ...dataSnapshot,
      ...actionsValue,
    }),
    [dataSnapshot, actionsValue],
  )

  const lockActions = useMemo(
    () => ({ lockHome, unlockHome, lockSensitive, unlockSensitive }),
    [lockHome, unlockHome, lockSensitive, unlockSensitive],
  )

  return (
    <CashDataStoreContext.Provider value={dataStore}>
      <CashDerivedStoreContext.Provider value={derivedStore}>
        <CashBootContext.Provider value={dataBooting}>
          <CashLockContext.Provider value={lockActions}>
            <CashActionsContext.Provider value={actionsValue}>
              <CashContext.Provider value={value}>{children}</CashContext.Provider>
            </CashActionsContext.Provider>
          </CashLockContext.Provider>
        </CashBootContext.Provider>
      </CashDerivedStoreContext.Provider>
    </CashDataStoreContext.Provider>
  )
}

export function useCash() {
  const ctx = useContext(CashContext)
  if (!ctx) throw new Error('useCash must be used within CashProvider')
  return ctx
}
