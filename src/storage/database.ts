import type { AppData, AppTheme, BillingProduct, BillingProductUnit, CustomerAdvanceLedgerEntry, CustomerProfile, Expense, ExpenseCreditPayment, ExpensePayType, Loan, LoanKind, LoanPaySource, PayType, PendingBalanceTransfer, ReminderAlertSettings, Sale, SaleBillLine, SaleReturnEntry, StaffBonusMemberShare, StaffBonusMonthSettings, StaffBonusPart, StaffLeave, StaffLeaveType, StaffMember, StaffSalaryAdvance, SupplierEntry, TransferDirection, CustomerReminderMap, TrashedRecord, TrashKind } from '../types'
import { DEFAULT_REMINDER_ALERTS, LOCAL_UPDATED_AT_KEY, LOCAL_USER_UID_KEY, STORAGE_KEY } from '../types'
import { buildCustomerSummaries } from '../utils/customerLedger'
import {
  appendCustomerAdvanceEntry,
  allocateAdvanceApplication,
  allocateAdvanceRefund,
  advanceSalesCountOnApplyAmount,
  customerAdvanceBalance,
  customerAdvanceBalanceBreakdown,
  customerAdvanceCashBankTotals,
} from '../utils/customerAdvance'
import { collectSplitNameTargets, getSaleCustomerName } from '../utils/saleCustomerName'
import { stripExpenseBillSuffix, isPurchaseExpense } from '../utils/expenseBillLabels'
import {
  buildCreditPaymentUpdate,
  isPurchaseCreditExpense,
  normalizeCreditPaymentPayType,
  purchaseCreditAmount,
  purchasePaidComponents,
  seedPurchaseCreditPaymentsOnCreate,
  type CreditPaymentInput,
} from '../utils/purchaseHistory'
import { notifyDataChanged, notifyDataChangedImmediate } from '../firebase/sync'
import { getCloudUser, markLocalBackupTime } from '../firebase/backup'
import { assertBackupData } from '../firebase/backupChunks'
import { persistRecoverySnapshot, queueLocalBackupSnapshot } from './localBackup'
import { applyStoredCustomerReminderToSale, listOpenBillIdsForCustomer } from '../utils/customerReminders'
import type { BillReminderKind } from '../utils/billReminders'
import {
  appendSalePaymentEvent,
  buildIncrementalPaymentEvent,
  buildPaidSalePaymentEvents,
  clearSalePaymentCaches,
  normalizeCollectedBreakdown,
  normalizePaymentEvent,
  paymentEventFromCollectedBreakdown,
  migrateSalePaymentEvents,
  repairSalePaymentEvents,
  saleCollectedAmount,
  saleCollectedComponentBreakdown,
  saleCollectionTimestamp,
  salePendingCreditPaidBreakdown,
  salePendingRawCollectedParts,
  saleActiveCollectedParts,
  sanitizeSplitParentChildChequeOverlap,
} from '../utils/salePayment'
import type { SalePaymentEvent } from '../types'
import { normalizePin } from '../utils/numpad'
import { normalizeTheme } from '../utils/theme'
import {
  loanBankToBalance,
  loanCashToDrawer,
  loanRemainingAmount,
  loanSettlementEvents,
} from '../utils/loanLedger'
import { getStaffMonthSummary, getStaffMonthExcessLeft, getStaffMonthUnappliedLeft, getStaffUnappliedSalaryBalance, isStaffLinkableExpense, type SalaryMonthKey } from '../utils/staffLedger'
import { getStaffCommissionSummary, getStaffPayoutAllocation } from '../utils/staffCommission'
import { validateStaffLeaveInput, resolveStaffSalaryDays, normalizeStaffLeaveTypeValue, isSundayDate, isRedundantStaffLeaveRecord } from '../utils/staffAttendance'
import { isoToDateInputValue } from '../utils/format'
import { sealTodayDrawerOpenings } from '../utils/dayDrawerOpenings'
import {
  buildSaleReturnEntry,
  saleBillGroupPaidTotal,
  saleCreditBalanceDue,
  saleGrossBillAmount,
  salePendingLegAmount,
  saleReturnTotal,
} from '../utils/saleReturns'
import {
  allocateUtilityBillNumber,
  findUtilityPendingChild,
  noteUtilityBillNumberUsed,
  resolveUtilityCreatedBill,
} from '../utils/utilityBilling'

const defaultData: AppData = {
  openingBalance: 0,
  openingBankBalance: 0,
  dayBalances: {},
  homePin: '0000',
  theme: 'premium',
  suppliers: [],
  billingProducts: [],
  customerProfiles: [],
  sales: [],
  expenses: [],
  loans: [],
  staff: [],
  staffLeaves: [],
  staffSalaryAdvances: [],
}

function normalizeDayBalances(raw: unknown): AppData['dayBalances'] {
  if (!raw || typeof raw !== 'object') return {}
  const out: NonNullable<AppData['dayBalances']> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !value || typeof value !== 'object') continue
    const row = value as { cashOpening?: unknown; bankOpening?: unknown; sealedAt?: unknown }
    const cashOpening = Number(row.cashOpening)
    const bankOpening = Number(row.bankOpening)
    if (!Number.isFinite(cashOpening) || !Number.isFinite(bankOpening)) continue
    out[key] = {
      cashOpening,
      bankOpening,
      sealedAt: typeof row.sealedAt === 'string' ? row.sealedAt : new Date().toISOString(),
    }
  }
  return out
}

function normalizeItemList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Map<string, string>()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed) continue
    seen.set(trimmed.toLowerCase(), trimmed)
  }
  return Array.from(seen.values())
}

export function normalizeSuppliers(raw: unknown): SupplierEntry[] {
  if (!Array.isArray(raw)) return []
  const seen = new Map<string, SupplierEntry>()
  for (const item of raw) {
    if (typeof item === 'string') {
      const trimmed = item.trim()
      if (!trimmed) continue
      const key = trimmed.toLowerCase()
      if (!seen.has(key)) seen.set(key, { name: trimmed, items: [] })
      continue
    }
    if (!item || typeof item !== 'object') continue
    const record = item as Partial<SupplierEntry>
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (!name) continue
    const key = name.toLowerCase()
    const prev = seen.get(key)
    const items = normalizeItemList(record.items)
    const mergedItems = new Map<string, string>()
    for (const label of [...(prev?.items ?? []), ...items]) {
      mergedItems.set(label.toLowerCase(), label)
    }
    seen.set(key, { name, items: Array.from(mergedItems.values()) })
  }
  return Array.from(seen.values())
}

function normalizeBillingUnit(value: unknown): BillingProductUnit {
  return value === 'boxes' ? 'boxes' : 'pieces'
}

export function normalizeBillingProducts(raw: unknown): BillingProduct[] {
  if (!Array.isArray(raw)) return []
  const seen = new Map<string, BillingProduct>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<BillingProduct>
    const alias = typeof row.alias === 'string' ? row.alias.trim().toUpperCase().replace(/\s+/g, '') : ''
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!alias || !name) continue
    const id =
      typeof row.id === 'string' && row.id.trim() ? row.id.trim() : crypto.randomUUID()
    const key = alias.toLowerCase()
    const defaultRate =
      row.defaultRate != null && Number.isFinite(Number(row.defaultRate)) && Number(row.defaultRate) >= 0
        ? Math.round(Number(row.defaultRate) * 100) / 100
        : undefined
    seen.set(key, {
      id,
      alias,
      name,
      unit: normalizeBillingUnit(row.unit),
      defaultRate,
      createdAt:
        typeof row.createdAt === 'string' && row.createdAt ? row.createdAt : new Date().toISOString(),
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : undefined,
    })
  }
  return Array.from(seen.values()).sort((a, b) => a.alias.localeCompare(b.alias))
}

export function normalizeCustomerProfiles(raw: unknown): CustomerProfile[] {
  if (!Array.isArray(raw)) return []
  const seen = new Map<string, CustomerProfile>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Partial<CustomerProfile>
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!name) continue
    const key = name.toLowerCase()
    const phone = typeof row.phone === 'string' ? row.phone.trim() : ''
    const address = typeof row.address === 'string' ? row.address.trim() : ''
    const prev = seen.get(key)
    seen.set(key, {
      id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : prev?.id ?? crypto.randomUUID(),
      name: prev?.name ?? name,
      phone: phone || prev?.phone,
      address: address || prev?.address,
      updatedAt:
        typeof row.updatedAt === 'string' && row.updatedAt
          ? row.updatedAt
          : prev?.updatedAt ?? new Date().toISOString(),
    })
  }
  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name))
}

export function upsertBillingProduct(
  data: AppData,
  input: {
    id?: string
    alias: string
    name: string
    unit: BillingProductUnit
    defaultRate?: number
  },
): AppData {
  const alias = input.alias.trim().toUpperCase().replace(/\s+/g, '')
  const name = input.name.trim()
  if (!alias || !name) return data
  const now = new Date().toISOString()
  const list = normalizeBillingProducts(data.billingProducts)
  const existingIdx = list.findIndex(
    (row) =>
      (input.id && row.id === input.id) || row.alias.toLowerCase() === alias.toLowerCase(),
  )
  const nextRow: BillingProduct = {
    id: existingIdx >= 0 ? list[existingIdx].id : input.id?.trim() || crypto.randomUUID(),
    alias,
    name,
    unit: input.unit === 'boxes' ? 'boxes' : 'pieces',
    defaultRate:
      input.defaultRate != null && Number.isFinite(input.defaultRate) && input.defaultRate >= 0
        ? Math.round(input.defaultRate * 100) / 100
        : undefined,
    createdAt: existingIdx >= 0 ? list[existingIdx].createdAt : now,
    updatedAt: now,
  }
  const nextList =
    existingIdx >= 0
      ? list.map((row, i) => (i === existingIdx ? nextRow : row))
      : [...list, nextRow]
  const next = { ...data, billingProducts: nextList }
  saveData(next)
  return next
}

export function removeBillingProduct(data: AppData, productId: string): AppData {
  const list = normalizeBillingProducts(data.billingProducts).filter((row) => row.id !== productId)
  const next = { ...data, billingProducts: list.length > 0 ? list : [] }
  saveData(next)
  return next
}

export function upsertCustomerProfile(
  data: AppData,
  input: { name: string; phone?: string; address?: string },
): AppData {
  const name = input.name.trim()
  if (!name) return data
  const now = new Date().toISOString()
  const list = normalizeCustomerProfiles(data.customerProfiles)
  const key = name.toLowerCase()
  const idx = list.findIndex((row) => row.name.toLowerCase() === key)
  const phone = input.phone?.trim() || undefined
  const address = input.address?.trim() || undefined
  const nextRow: CustomerProfile = {
    id: idx >= 0 ? list[idx].id : crypto.randomUUID(),
    name: idx >= 0 ? list[idx].name : name,
    phone: phone !== undefined ? phone || undefined : list[idx]?.phone,
    address: address !== undefined ? address || undefined : list[idx]?.address,
    updatedAt: now,
  }
  // When phone/address explicitly passed as empty string, clear; when undefined keep previous
  if (input.phone !== undefined) nextRow.phone = phone || undefined
  if (input.address !== undefined) nextRow.address = address || undefined

  const nextList =
    idx >= 0 ? list.map((row, i) => (i === idx ? nextRow : row)) : [...list, nextRow]
  const next = { ...data, customerProfiles: nextList }
  saveData(next)
  return next
}

export function ensureSupplierInData(data: AppData, rawName: string): AppData {
  const name = stripExpenseBillSuffix(rawName.trim())
  if (!name) return data
  const key = name.toLowerCase()
  const existing = normalizeSuppliers(data.suppliers)
  if (existing.some((supplier) => supplier.name.toLowerCase() === key)) return data
  return { ...data, suppliers: [{ name, items: [] }, ...existing] }
}

export function addSupplier(data: AppData, rawName: string): AppData {
  const next = ensureSupplierInData(data, rawName)
  if (next === data) return data
  saveData(next)
  return next
}

/** Drop supplier registry entries that have no purchase bills. */
export function pruneSuppliersWithoutBills(data: AppData): AppData {
  const billKeys = new Set<string>()
  for (const expense of data.expenses) {
    if (!isPurchaseExpense(expense)) continue
    const raw = stripExpenseBillSuffix(expense.name ?? '').trim()
    if (!raw) continue
    billKeys.add(raw.toLowerCase())
  }

  const suppliers = normalizeSuppliers(data.suppliers).filter((supplier) =>
    billKeys.has(supplier.name.trim().toLowerCase()),
  )

  const current = normalizeSuppliers(data.suppliers)
  if (suppliers.length === current.length) return data

  const next: AppData = {
    ...data,
    suppliers: suppliers.length > 0 ? suppliers : undefined,
  }
  saveData(next)
  return next
}

export function addSupplierItem(data: AppData, rawName: string, item: string): AppData {
  const supplierName = stripExpenseBillSuffix(rawName.trim())
  const itemLabel = item.trim()
  if (!supplierName || !itemLabel) return data

  const key = supplierName.toLowerCase()
  const itemKey = itemLabel.toLowerCase()
  let suppliers = normalizeSuppliers(data.suppliers)
  const index = suppliers.findIndex((supplier) => supplier.name.toLowerCase() === key)

  if (index < 0) {
    suppliers = [{ name: supplierName, items: [itemLabel] }, ...suppliers]
  } else {
    const entry = suppliers[index]
    const items = entry.items ?? []
    if (items.some((label) => label.toLowerCase() === itemKey)) return data
    suppliers = [...suppliers]
    suppliers[index] = { ...entry, items: [itemLabel, ...items] }
  }

  const next = { ...data, suppliers }
  saveData(next)
  return next
}

function normalizeCustomerReminders(raw: unknown): CustomerReminderMap | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const map: CustomerReminderMap = {}
  for (const [name, entry] of Object.entries(raw as CustomerReminderMap)) {
    const trimmed = name.trim()
    if (!trimmed || !entry || typeof entry !== 'object') continue
    const creditReminderAt =
      typeof entry.creditReminderAt === 'string' ? entry.creditReminderAt : undefined
    const creditReminderNote =
      typeof entry.creditReminderNote === 'string' ? entry.creditReminderNote.trim() || undefined : undefined
    const chequeReminderAt =
      typeof entry.chequeReminderAt === 'string' ? entry.chequeReminderAt : undefined
    const chequeReminderNote =
      typeof entry.chequeReminderNote === 'string' ? entry.chequeReminderNote.trim() || undefined : undefined
    if (!creditReminderAt && !chequeReminderAt) continue
    map[trimmed] = {
      creditReminderAt,
      creditReminderNote,
      chequeReminderAt,
      chequeReminderNote,
    }
  }
  return Object.keys(map).length > 0 ? map : undefined
}

function normalizeExpensePayType(payType: unknown): ExpensePayType {
  if (
    payType === 'bank' ||
    payType === 'split' ||
    payType === 'credit' ||
    payType === 'cheque'
  ) {
    return payType
  }
  return 'cash'
}

function normalizeExpense(expense: Expense): Expense {
  return {
    ...expense,
    name: expense.name ?? expense.note ?? 'Expense',
    payType: normalizeExpensePayType(expense.payType),
    kind:
      expense.kind === 'add' ? 'add' : expense.kind === 'transfer' ? 'transfer' : 'expense',
    transferDirection:
      expense.kind === 'transfer'
        ? expense.transferDirection === 'bank-to-cash'
          ? 'bank-to-cash'
          : 'cash-to-bank'
        : undefined,
  }
}

function recordTimestamp(iso?: string): number {
  if (!iso) return 0
  const ms = new Date(iso).getTime()
  return Number.isFinite(ms) ? ms : 0
}

function sortRecordsNewestFirst<T extends { createdAt: string }>(items: T[]): T[] {
  return items.sort(
    (a, b) => recordTimestamp(b.createdAt) - recordTimestamp(a.createdAt),
  )
}

function isPendingSale(sale: Sale): boolean {
  return sale.status === 'pending'
}

function saleHasCollectionProof(sale: Sale): boolean {
  if (sale.status === 'paid') return true
  if ((sale.paymentEvents?.length ?? 0) > 0) return true
  return false
}

/** Prefer open pending bills unless the other copy clearly collected payment. */
function mergeSalePair(local: Sale, remote: Sale): Sale {
  const localTime = recordTimestamp(local.updatedAt ?? local.createdAt)
  const remoteTime = recordTimestamp(remote.updatedAt ?? remote.createdAt)
  const localPending = isPendingSale(local)
  const remotePending = isPendingSale(remote)

  if (localPending && !remotePending) {
    if (!saleHasCollectionProof(remote) || remoteTime <= localTime) return local
    return remote
  }
  if (!localPending && remotePending) {
    if (!saleHasCollectionProof(local) || localTime <= remoteTime) return remote
    return local
  }

  return localTime >= remoteTime ? local : remote
}

function mergeSaleLists(local: Sale[], remote: Sale[]): Sale[] {
  const byId = new Map<string, Sale>()
  for (const item of remote) byId.set(item.id, item)
  for (const item of local) {
    const other = byId.get(item.id)
    byId.set(item.id, other ? mergeSalePair(item, other) : item)
  }
  return sortRecordsNewestFirst(Array.from(byId.values()))
}

function expenseHasOpenBalance(expense: Expense): boolean {
  if (isPurchaseCreditExpense(expense)) return purchaseCreditAmount(expense) > 0
  if (expense.payType === 'cheque' && !expense.chequeApproved) return true
  if (
    expense.payType === 'split' &&
    (expense.chequeAmount ?? 0) > 0 &&
    !expense.chequeApproved
  ) {
    return true
  }
  return false
}

function expenseBalanceSettled(expense: Expense): boolean {
  if (isPurchaseCreditExpense(expense)) return purchaseCreditAmount(expense) <= 0
  if (expense.payType === 'cheque') return Boolean(expense.chequeApproved)
  if (
    expense.payType === 'split' &&
    (expense.chequeAmount ?? 0) > 0
  ) {
    return Boolean(expense.chequeApproved)
  }
  return true
}

/** Prefer open purchase credit / pending cheque unless the other copy clearly settled. */
function mergeExpensePair(local: Expense, remote: Expense): Expense {
  const localTime = recordTimestamp(local.updatedAt ?? local.createdAt)
  const remoteTime = recordTimestamp(remote.updatedAt ?? remote.createdAt)
  const localOpen = expenseHasOpenBalance(local)
  const remoteOpen = expenseHasOpenBalance(remote)

  if (localOpen && !remoteOpen) {
    if (!expenseBalanceSettled(remote) || remoteTime <= localTime) return local
    if (purchaseCreditAmount(local) > purchaseCreditAmount(remote)) return local
    return remote
  }
  if (!localOpen && remoteOpen) {
    if (!expenseBalanceSettled(local) || localTime <= remoteTime) return remote
    return local
  }

  return localTime >= remoteTime ? local : remote
}

function mergeExpenseLists(local: Expense[], remote: Expense[]): Expense[] {
  const byId = new Map<string, Expense>()
  for (const item of remote) byId.set(item.id, item)
  for (const item of local) {
    const other = byId.get(item.id)
    byId.set(item.id, other ? mergeExpensePair(item, other) : item)
  }
  return sortRecordsNewestFirst(Array.from(byId.values()))
}

function mergeLoanLists(local: Loan[], remote: Loan[]): Loan[] {
  const byId = new Map<string, Loan>()
  for (const item of remote) byId.set(item.id, item)
  for (const item of local) {
    const other = byId.get(item.id)
    if (!other) {
      byId.set(item.id, item)
      continue
    }
    const localTime = new Date(item.settledAt ?? item.createdAt).getTime()
    const remoteTime = new Date(other.settledAt ?? other.createdAt).getTime()
    byId.set(item.id, localTime >= remoteTime ? item : other)
  }
  return sortRecordsNewestFirst(Array.from(byId.values()))
}

function mergeStaffLists(local: StaffMember[], remote: StaffMember[]): StaffMember[] {
  const byId = new Map<string, StaffMember>()
  for (const item of remote) byId.set(item.id, item)
  for (const item of local) {
    const other = byId.get(item.id)
    if (!other) {
      byId.set(item.id, item)
      continue
    }
    const localTime = new Date(item.createdAt).getTime()
    const remoteTime = new Date(other.createdAt).getTime()
    byId.set(item.id, localTime >= remoteTime ? item : other)
  }
  return sortRecordsNewestFirst(Array.from(byId.values()))
}

function mergeStaffSalaryAdvanceLists(
  local: StaffSalaryAdvance[],
  remote: StaffSalaryAdvance[],
): StaffSalaryAdvance[] {
  const byId = new Map<string, StaffSalaryAdvance>()
  for (const item of remote) byId.set(item.id, item)
  for (const item of local) {
    const other = byId.get(item.id)
    if (!other) {
      byId.set(item.id, item)
      continue
    }
    const localTime = new Date(item.createdAt).getTime()
    const remoteTime = new Date(other.createdAt).getTime()
    byId.set(item.id, localTime >= remoteTime ? item : other)
  }
  return sortRecordsNewestFirst(Array.from(byId.values()))
}

function mergeStaffLeaveLists(local: StaffLeave[], remote: StaffLeave[]): StaffLeave[] {
  const byId = new Map<string, StaffLeave>()
  for (const item of remote) byId.set(item.id, item)
  for (const item of local) {
    const other = byId.get(item.id)
    if (!other) {
      byId.set(item.id, item)
      continue
    }
    const localTime = new Date(item.createdAt).getTime()
    const remoteTime = new Date(other.createdAt).getTime()
    byId.set(item.id, localTime >= remoteTime ? item : other)
  }
  return sortRecordsNewestFirst(Array.from(byId.values()))
}

function countPendingSales(data: AppData): number {
  return data.sales.filter((sale) => sale.status === 'pending').length
}

function countOpenPurchaseBalances(data: AppData): number {
  return data.expenses.filter((expense) => expenseHasOpenBalance(expense)).length
}

export function mergeCloudAppData(local: AppData, remote: AppData): AppData {
  const normalizedRemote = normalizeData(remote)
  const normalizedLocal = normalizeData(local)
  return normalizeData({
    ...normalizedRemote,
    sales: mergeSaleLists(normalizedLocal.sales, normalizedRemote.sales),
    expenses: mergeExpenseLists(normalizedLocal.expenses, normalizedRemote.expenses),
    loans: mergeLoanLists(normalizedLocal.loans ?? [], normalizedRemote.loans ?? []),
    staff: mergeStaffLists(normalizedLocal.staff ?? [], normalizedRemote.staff ?? []),
    staffLeaves: mergeStaffLeaveLists(normalizedLocal.staffLeaves ?? [], normalizedRemote.staffLeaves ?? []),
    staffSalaryAdvances: mergeStaffSalaryAdvanceLists(
      normalizedLocal.staffSalaryAdvances ?? [],
      normalizedRemote.staffSalaryAdvances ?? [],
    ),
    suppliers: normalizeSuppliers([
      ...(normalizedRemote.suppliers ?? []),
      ...(normalizedLocal.suppliers ?? []),
    ]),
    billingProducts: normalizeBillingProducts([
      ...(normalizedRemote.billingProducts ?? []),
      ...(normalizedLocal.billingProducts ?? []),
    ]),
    customerProfiles: normalizeCustomerProfiles([
      ...(normalizedRemote.customerProfiles ?? []),
      ...(normalizedLocal.customerProfiles ?? []),
    ]),
    customerReminders: {
      ...(normalizedRemote.customerReminders ?? {}),
      ...(normalizedLocal.customerReminders ?? {}),
    },
    dayBalances: mergeDayBalances(normalizedLocal.dayBalances, normalizedRemote.dayBalances),
    trashPurgedKeys: mergeTrashPurgedKeys(
      normalizedLocal.trashPurgedKeys,
      normalizedRemote.trashPurgedKeys,
    ),
    trash: mergeTrash(
      normalizedLocal.trash,
      normalizedRemote.trash,
      mergeTrashPurgedKeys(normalizedLocal.trashPurgedKeys, normalizedRemote.trashPurgedKeys),
    ),
    customerAdvances: mergeCustomerAdvanceLists(
      normalizedLocal.customerAdvances ?? [],
      normalizedRemote.customerAdvances ?? [],
    ),
  })
}

function normalizeCustomerAdvanceEntry(raw: unknown): CustomerAdvanceLedgerEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Partial<CustomerAdvanceLedgerEntry>
  if (!row.id || !row.customerName || !row.at || !row.kind) return null
  if (
    row.kind !== 'received' &&
    row.kind !== 'applied' &&
    row.kind !== 'from_return' &&
    row.kind !== 'refunded'
  ) {
    return null
  }
  const amount = Number(row.amount)
  if (!Number.isFinite(amount) || amount <= 0) return null

  const normalizeAdvanceReturnEntries = (
    list: unknown,
  ): SaleReturnEntry[] | undefined => {
    if (!Array.isArray(list) || list.length === 0) return undefined
    const out: SaleReturnEntry[] = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const entry = item as Partial<SaleReturnEntry>
      const itemName = typeof entry.itemName === 'string' ? entry.itemName.trim() : ''
      const quantity = Number(entry.quantity)
      const rate = Number(entry.rate)
      const lineAmount = Number(entry.amount)
      if (!itemName || !(quantity > 0) || !Number.isFinite(rate) || rate < 0) continue
      if (!Number.isFinite(lineAmount) || lineAmount <= 0) continue
      out.push({
        id: typeof entry.id === 'string' && entry.id ? entry.id : crypto.randomUUID(),
        itemName,
        quantity,
        rate,
        subtotal:
          entry.subtotal != null && Number.isFinite(Number(entry.subtotal))
            ? Math.round(Number(entry.subtotal) * 100) / 100
            : undefined,
        discountAmount:
          entry.discountAmount != null && Number.isFinite(Number(entry.discountAmount))
            ? Math.round(Number(entry.discountAmount) * 100) / 100
            : undefined,
        gstPercent:
          entry.gstPercent != null && Number.isFinite(Number(entry.gstPercent))
            ? Number(entry.gstPercent)
            : undefined,
        taxAmount:
          entry.taxAmount != null && Number.isFinite(Number(entry.taxAmount))
            ? Math.round(Number(entry.taxAmount) * 100) / 100
            : undefined,
        cgstAmount:
          entry.cgstAmount != null && Number.isFinite(Number(entry.cgstAmount))
            ? Math.round(Number(entry.cgstAmount) * 100) / 100
            : undefined,
        sgstAmount:
          entry.sgstAmount != null && Number.isFinite(Number(entry.sgstAmount))
            ? Math.round(Number(entry.sgstAmount) * 100) / 100
            : undefined,
        amount: Math.round(lineAmount * 100) / 100,
        returnBillNumber:
          entry.returnBillNumber != null &&
          Number.isFinite(Number(entry.returnBillNumber)) &&
          Number(entry.returnBillNumber) >= 1
            ? Math.floor(Number(entry.returnBillNumber))
            : undefined,
        createdAt:
          typeof entry.createdAt === 'string' && entry.createdAt
            ? entry.createdAt
            : new Date().toISOString(),
      })
    }
    return out.length > 0 ? out : undefined
  }
  return {
    id: row.id,
    customerName: row.customerName.trim(),
    at: row.at,
    kind: row.kind,
    amount: Math.round(amount * 100) / 100,
    cashAmount: row.cashAmount != null ? Number(row.cashAmount) : undefined,
    bankAmount: row.bankAmount != null ? Number(row.bankAmount) : undefined,
    saleId: typeof row.saleId === 'string' ? row.saleId : undefined,
    returnEntryId: typeof row.returnEntryId === 'string' ? row.returnEntryId : undefined,
    note: typeof row.note === 'string' ? row.note : undefined,
    staffId: typeof row.staffId === 'string' && row.staffId.trim() ? row.staffId.trim() : undefined,
    returnEntries: normalizeAdvanceReturnEntries(row.returnEntries),
    countInSalesOnReceive:
      typeof row.countInSalesOnReceive === 'boolean' ? row.countInSalesOnReceive : undefined,
    salesCountAmount:
      row.salesCountAmount != null && Number.isFinite(Number(row.salesCountAmount))
        ? Math.round(Number(row.salesCountAmount) * 100) / 100
        : undefined,
  }
}

function normalizeCustomerAdvances(raw: unknown): CustomerAdvanceLedgerEntry[] {
  if (!Array.isArray(raw)) return []
  const out: CustomerAdvanceLedgerEntry[] = []
  for (const row of raw) {
    const entry = normalizeCustomerAdvanceEntry(row)
    if (entry) out.push(entry)
  }
  return [...out].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
}

function mergeCustomerAdvanceLists(
  local: CustomerAdvanceLedgerEntry[],
  remote: CustomerAdvanceLedgerEntry[],
): CustomerAdvanceLedgerEntry[] {
  const byId = new Map<string, CustomerAdvanceLedgerEntry>()
  for (const item of remote) byId.set(item.id, item)
  for (const item of local) {
    const other = byId.get(item.id)
    if (!other) {
      byId.set(item.id, item)
      continue
    }
    const localTime = new Date(item.at).getTime()
    const remoteTime = new Date(other.at).getTime()
    byId.set(item.id, localTime >= remoteTime ? item : other)
  }
  return [...Array.from(byId.values())].sort(
    (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
  )
}

function mergeDayBalances(
  local?: AppData['dayBalances'],
  remote?: AppData['dayBalances'],
): AppData['dayBalances'] {
  const out: NonNullable<AppData['dayBalances']> = { ...(remote ?? {}) }
  for (const [key, row] of Object.entries(local ?? {})) {
    const other = out[key]
    if (!other) {
      out[key] = row
      continue
    }
    const localTime = new Date(row.sealedAt).getTime()
    const remoteTime = new Date(other.sealedAt).getTime()
    if (Number.isFinite(localTime) && (!Number.isFinite(remoteTime) || localTime < remoteTime)) {
      out[key] = row
    }
  }
  return out
}

function cloudDataPreservedLocalRecords(local: AppData, remote: AppData, merged: AppData): boolean {
  const remoteExpenseIds = new Set(remote.expenses.map((e) => e.id))
  const remoteSaleIds = new Set(remote.sales.map((s) => s.id))
  const remoteLoanIds = new Set((remote.loans ?? []).map((loan) => loan.id))
  const remoteStaffIds = new Set((remote.staff ?? []).map((member) => member.id))
  const remoteStaffLeaveIds = new Set((remote.staffLeaves ?? []).map((leave) => leave.id))
  const remoteStaffSalaryAdvanceIds = new Set((remote.staffSalaryAdvances ?? []).map((row) => row.id))
  const localOnlyExpenses = local.expenses.some((e) => !remoteExpenseIds.has(e.id))
  const localOnlySales = local.sales.some((s) => !remoteSaleIds.has(s.id))
  const localOnlyLoans = (local.loans ?? []).some((loan) => !remoteLoanIds.has(loan.id))
  const localOnlyStaff = (local.staff ?? []).some((member) => !remoteStaffIds.has(member.id))
  const localOnlyStaffLeaves = (local.staffLeaves ?? []).some((leave) => !remoteStaffLeaveIds.has(leave.id))
  const localOnlyStaffSalaryAdvances = (local.staffSalaryAdvances ?? []).some(
    (row) => !remoteStaffSalaryAdvanceIds.has(row.id),
  )
  return (
    localOnlyExpenses ||
    localOnlySales ||
    localOnlyLoans ||
    localOnlyStaff ||
    localOnlyStaffLeaves ||
    localOnlyStaffSalaryAdvances ||
    merged.expenses.length > remote.expenses.length ||
    merged.sales.length > remote.sales.length ||
    (merged.loans?.length ?? 0) > (remote.loans?.length ?? 0) ||
    (merged.staff?.length ?? 0) > (remote.staff?.length ?? 0) ||
    (merged.staffLeaves?.length ?? 0) > (remote.staffLeaves?.length ?? 0) ||
    (merged.staffSalaryAdvances?.length ?? 0) > (remote.staffSalaryAdvances?.length ?? 0) ||
    countPendingSales(merged) > countPendingSales(remote) ||
    countOpenPurchaseBalances(merged) > countOpenPurchaseBalances(remote)
  )
}

export function normalizeData(parsed: Partial<AppData>): AppData {
  const alerts = parsed.reminderAlerts
  const normalizedExpenses = (parsed.expenses ?? []).map((expense) => normalizeExpense(expense))
  return {
    openingBalance: parsed.openingBalance ?? 0,
    openingBankBalance: parsed.openingBankBalance ?? 0,
    dayBalances: normalizeDayBalances(parsed.dayBalances),
    homePin: normalizePin(parsed.homePin, '0000'),
    pinLength: parsed.pinLength === 6 ? 6 : 4,
    theme: normalizeTheme(parsed.theme),
    advanceSalesCountMode:
      parsed.advanceSalesCountMode === 'on_receive' ? 'on_receive' : 'on_bill',
    suppliers: normalizeSuppliers(parsed.suppliers),
    billingProducts: normalizeBillingProducts(parsed.billingProducts),
    customerProfiles: normalizeCustomerProfiles(parsed.customerProfiles),
    reminderAlerts: {
      creditDaysBefore: Math.max(0, alerts?.creditDaysBefore ?? DEFAULT_REMINDER_ALERTS.creditDaysBefore),
      chequeDaysBefore: Math.max(0, alerts?.chequeDaysBefore ?? DEFAULT_REMINDER_ALERTS.chequeDaysBefore),
      loanDaysBefore: Math.max(0, alerts?.loanDaysBefore ?? DEFAULT_REMINDER_ALERTS.loanDaysBefore),
      alertIntervalDays: Math.max(1, alerts?.alertIntervalDays ?? DEFAULT_REMINDER_ALERTS.alertIntervalDays),
      notificationShowSeconds: Math.max(
        0,
        alerts?.notificationShowSeconds ?? DEFAULT_REMINDER_ALERTS.notificationShowSeconds,
      ),
      notificationSoundEnabled:
        alerts?.notificationSoundEnabled ?? DEFAULT_REMINDER_ALERTS.notificationSoundEnabled,
      notificationSoundMode:
        alerts?.notificationSoundMode ?? DEFAULT_REMINDER_ALERTS.notificationSoundMode,
      notificationSoundRepeatSeconds: Math.max(
        5,
        alerts?.notificationSoundRepeatSeconds ?? DEFAULT_REMINDER_ALERTS.notificationSoundRepeatSeconds,
      ),
    },
    customerReminders: normalizeCustomerReminders(parsed.customerReminders),
    sales: (() => {
      const advances = normalizeCustomerAdvances(parsed.customerAdvances)
      const hydrated = hydrateSaleAdvanceAppliedFromLedger(
        sanitizeSplitParentChildChequeOverlap(parsed.sales ?? []),
        advances,
      )
      return hydrated.map((sale) => repairSalePaymentEvents(sale))
    })(),
    expenses: normalizedExpenses,
    loans: (parsed.loans ?? []).map((loan) => normalizeLoan(loan)),
    staff: (parsed.staff ?? []).map((member) => normalizeStaffMember(member)),
    staffLeaves: (parsed.staffLeaves ?? [])
      .map((leave) => normalizeStaffLeave(leave))
      .filter((leave) => !isRedundantStaffLeaveRecord(leave.date, leave.type)),
    staffSalaryAdvances: (parsed.staffSalaryAdvances ?? []).map((row) => normalizeStaffSalaryAdvance(row)),
    staffCommissionDefaultPercent:
      parsed.staffCommissionDefaultPercent === undefined
        ? undefined
        : Math.max(0, Math.min(100, Number(parsed.staffCommissionDefaultPercent) || 0)),
    staffBonusMonthSettings: normalizeStaffBonusMonthSettings(parsed.staffBonusMonthSettings),
    trash: normalizeTrash(parsed.trash, normalizeTrashPurgedKeys(parsed.trashPurgedKeys)),
    trashPurgedKeys: normalizeTrashPurgedKeys(parsed.trashPurgedKeys),
    customerAdvances: normalizeCustomerAdvances(parsed.customerAdvances),
  }
}

/** Restore sale.customerAdvanceApplied from ledger when the field was missing on older saves. */
function hydrateSaleAdvanceAppliedFromLedger(
  sales: Sale[],
  advances: CustomerAdvanceLedgerEntry[],
): Sale[] {
  if (sales.length === 0 || advances.length === 0) return sales
  const appliedBySale = new Map<string, number>()
  for (const row of advances) {
    if (row.kind !== 'applied' || !row.saleId) continue
    appliedBySale.set(
      row.saleId,
      Math.round(((appliedBySale.get(row.saleId) ?? 0) + row.amount) * 100) / 100,
    )
  }
  if (appliedBySale.size === 0) return sales
  return sales.map((sale) => {
    const fromLedger = appliedBySale.get(sale.id) ?? 0
    if (fromLedger <= 0.01) return sale
    const existing = sale.customerAdvanceApplied ?? 0
    if (existing >= fromLedger - 0.01) return sale
    return { ...sale, customerAdvanceApplied: fromLedger }
  })
}

const TRASH_CAP = 200
const TRASH_PURGED_CAP = 500

function trashRecordKey(kind: TrashKind, id: string): string {
  return `${kind}:${id}`
}

function normalizeTrashPurgedKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const key of raw) {
    if (typeof key !== 'string' || !key.includes(':')) continue
    const [kind] = key.split(':')
    if (kind !== 'sale' && kind !== 'expense' && kind !== 'loan') continue
    if (!out.includes(key)) out.push(key)
  }
  return out.slice(-TRASH_PURGED_CAP)
}

function mergeTrashPurgedKeys(local?: string[], remote?: string[]): string[] {
  const set = new Set<string>([...(remote ?? []), ...(local ?? [])])
  return [...set].slice(-TRASH_PURGED_CAP)
}

function markTrashPurged(data: AppData, keys: string[]): AppData {
  if (keys.length === 0) return data
  const trashPurgedKeys = [...new Set([...(data.trashPurgedKeys ?? []), ...keys])].slice(
    -TRASH_PURGED_CAP,
  )
  return { ...data, trashPurgedKeys }
}

function clearTrashPurgedKey(data: AppData, key: string): AppData {
  const trashPurgedKeys = (data.trashPurgedKeys ?? []).filter((row) => row !== key)
  if (trashPurgedKeys.length === (data.trashPurgedKeys ?? []).length) return data
  return { ...data, trashPurgedKeys }
}

function normalizeTrash(raw: unknown, purgedKeys?: string[]): TrashedRecord[] {
  const purged = new Set(purgedKeys ?? [])
  if (!Array.isArray(raw)) return []
  const out: TrashedRecord[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const entry = row as Partial<TrashedRecord>
    if (!entry.id || !entry.kind || !entry.snapshot || !entry.deletedAt) continue
    if (entry.kind !== 'sale' && entry.kind !== 'expense' && entry.kind !== 'loan') continue
    if (purged.has(trashRecordKey(entry.kind, entry.id))) continue
    out.push({
      id: entry.id,
      kind: entry.kind,
      deletedAt: entry.deletedAt,
      label: typeof entry.label === 'string' ? entry.label : entry.id,
      amount: Number(entry.amount) || 0,
      snapshot: entry.snapshot as Sale | Expense | Loan,
      relatedSaleIds: Array.isArray(entry.relatedSaleIds)
        ? entry.relatedSaleIds.filter((id): id is string => typeof id === 'string')
        : undefined,
    })
  }
  return out.slice(-TRASH_CAP)
}

function mergeTrash(
  local?: TrashedRecord[],
  remote?: TrashedRecord[],
  purgedKeys?: string[],
): TrashedRecord[] {
  const purged = new Set(purgedKeys ?? [])
  const map = new Map<string, TrashedRecord>()
  for (const row of remote ?? []) {
    const key = trashRecordKey(row.kind, row.id)
    if (!purged.has(key)) map.set(key, row)
  }
  for (const row of local ?? []) {
    const key = trashRecordKey(row.kind, row.id)
    if (purged.has(key)) {
      map.delete(key)
      continue
    }
    const other = map.get(key)
    if (!other || new Date(row.deletedAt).getTime() >= new Date(other.deletedAt).getTime()) {
      map.set(key, row)
    }
  }
  return [...map.values()]
    .filter((row) => !purged.has(trashRecordKey(row.kind, row.id)))
    .sort((a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime())
    .slice(0, TRASH_CAP)
}

function pushTrash(data: AppData, entry: TrashedRecord): AppData {
  const key = trashRecordKey(entry.kind, entry.id)
  const withoutPurged =
    (data.trashPurgedKeys ?? []).includes(key)
      ? { ...data, trashPurgedKeys: (data.trashPurgedKeys ?? []).filter((row) => row !== key) }
      : data
  const without = (withoutPurged.trash ?? []).filter(
    (row) => !(row.kind === entry.kind && row.id === entry.id),
  )
  return { ...withoutPurged, trash: [...without, entry].slice(-TRASH_CAP) }
}

function normalizeStaffSalaryAdvance(raw: Partial<StaffSalaryAdvance>): StaffSalaryAdvance {
  const kind = raw.kind === 'unapplied' || raw.kind === 'overpaid' ? raw.kind : undefined
  return {
    id: raw.id ?? crypto.randomUUID(),
    staffId: raw.staffId ?? '',
    fromMonth: typeof raw.fromMonth === 'string' ? raw.fromMonth.trim().slice(0, 7) : '',
    toMonth: typeof raw.toMonth === 'string' ? raw.toMonth.trim().slice(0, 7) : '',
    amount: Math.max(0, Number(raw.amount) || 0),
    createdAt: raw.createdAt ?? new Date().toISOString(),
    kind,
  }
}

function normalizeStaffLeaveType(raw: unknown): StaffLeaveType {
  return normalizeStaffLeaveTypeValue(raw) ?? 'present'
}

function normalizeStaffLeave(raw: Partial<StaffLeave>): StaffLeave {
  const date = typeof raw.date === 'string' ? raw.date.trim().slice(0, 10) : ''
  return {
    id: raw.id ?? crypto.randomUUID(),
    staffId: raw.staffId ?? '',
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10),
    type: normalizeStaffLeaveType(raw.type),
    createdAt: raw.createdAt ?? new Date().toISOString(),
  }
}

function normalizeStaffBonusMemberShare(raw: unknown): StaffBonusMemberShare | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Partial<StaffBonusMemberShare>
  if (!row.staffId) return null
  const share: StaffBonusMemberShare = { staffId: row.staffId }
  if (row.percent !== undefined && row.percent !== null) {
    share.percent = Math.max(0, Math.min(100, Number(row.percent) || 0))
  }
  return share
}

function normalizeStaffBonusPart(raw: unknown): StaffBonusPart | null {
  if (!raw || typeof raw !== 'object') return null
  const row = raw as Partial<StaffBonusPart>
  if (!row.id) return null
  const members = Array.isArray(row.members)
    ? row.members
        .map((member) => normalizeStaffBonusMemberShare(member))
        .filter((member): member is StaffBonusMemberShare => member !== null)
    : undefined
  const subParts = Array.isArray(row.subParts)
    ? row.subParts
        .map((part) => normalizeStaffBonusPart(part))
        .filter((part): part is StaffBonusPart => part !== null)
    : undefined
  return {
    id: row.id,
    amount: Math.max(0, Number(row.amount) || 0),
    percent:
      row.percent !== undefined && row.percent !== null
        ? Math.max(0, Math.min(100, Number(row.percent) || 0))
        : undefined,
    members: members && members.length > 0 ? members : undefined,
    subParts: subParts && subParts.length > 0 ? subParts : undefined,
  }
}

function normalizeStaffBonusMonthSettings(
  raw: unknown,
): Record<string, StaffBonusMonthSettings> | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: Record<string, StaffBonusMonthSettings> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}$/.test(key) || !value || typeof value !== 'object') continue
    const row = value as Partial<StaffBonusMonthSettings> & {
      salesRounded?: number
      collectedRounded?: number
    }
    const entry: StaffBonusMonthSettings = {}
    const collectedRounded =
      row.collectedRounded !== undefined && row.collectedRounded !== null
        ? row.collectedRounded
        : row.salesRounded
    if (collectedRounded !== undefined && collectedRounded !== null) {
      entry.collectedRounded = Math.max(0, Number(collectedRounded) || 0)
    }
    if (row.poolPercent !== undefined && row.poolPercent !== null) {
      entry.poolPercent = Math.max(0, Math.min(100, Number(row.poolPercent) || 0))
    }
    if (Array.isArray(row.parts)) {
      const parts = row.parts
        .map((part) => normalizeStaffBonusPart(part))
        .filter((part): part is StaffBonusPart => part !== null)
      if (parts.length > 0) entry.parts = parts
    }
    if (Array.isArray(row.remainderMembers)) {
      const remainderMembers = row.remainderMembers
        .map((member) => normalizeStaffBonusMemberShare(member))
        .filter((member): member is StaffBonusMemberShare => member !== null)
      if (remainderMembers.length > 0) entry.remainderMembers = remainderMembers
    }
    if (Object.keys(entry).length > 0) out[key] = entry
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeStaffMember(raw: Partial<StaffMember>): StaffMember {
  const active = raw.active !== false
  return {
    id: raw.id ?? crypto.randomUUID(),
    name: (raw.name ?? 'Staff').trim() || 'Staff',
    monthlySalary: Math.max(0, Number(raw.monthlySalary) || 0),
    salaryDaysPerMonth: resolveStaffSalaryDays(raw.salaryDaysPerMonth),
    commissionPercent:
      raw.commissionPercent === undefined || raw.commissionPercent === null
        ? undefined
        : Math.max(0, Math.min(100, Number(raw.commissionPercent) || 0)),
    active,
    inactiveAt: active ? undefined : raw.inactiveAt ?? undefined,
    isSalesStaff: raw.isSalesStaff === true ? true : undefined,
    createdAt: raw.createdAt ?? new Date().toISOString(),
  }
}

function normalizeLoan(raw: Partial<Loan>): Loan {
  const kind: LoanKind = raw.kind === 'borrow' ? 'borrow' : 'lend'
  const paySource: LoanPaySource = raw.paySource === 'bank' ? 'bank' : 'cash'
  const settlementPaySource =
    raw.settlementPaySource === 'bank'
      ? 'bank'
      : raw.settlementPaySource === 'cash'
        ? 'cash'
        : undefined
  const amount = Math.max(0, Number(raw.amount) || 0)
  const settlementEvents = Array.isArray(raw.settlementEvents)
    ? raw.settlementEvents.map((event) => ({
        id: typeof event.id === 'string' ? event.id : crypto.randomUUID(),
        at: typeof event.at === 'string' ? event.at : new Date().toISOString(),
        amount: Math.max(0, Number(event.amount) || 0),
        paySource: event.paySource === 'bank' ? ('bank' as const) : ('cash' as const),
      }))
    : undefined
  const eventPaid = settlementEvents?.reduce((sum, event) => sum + event.amount, 0) ?? 0
  const paidAmount = Math.max(0, Number(raw.paidAmount) || eventPaid || 0)
  const legacyPaid =
    raw.status === 'settled' && paidAmount <= 0 && (!settlementEvents || settlementEvents.length === 0)
      ? amount
      : paidAmount
  const status = legacyPaid >= amount && amount > 0 ? ('settled' as const) : ('pending' as const)
  return {
    id: typeof raw.id === 'string' ? raw.id : crypto.randomUUID(),
    kind,
    personName: typeof raw.personName === 'string' ? raw.personName.trim() : 'Unknown',
    amount,
    paySource,
    status,
    note: typeof raw.note === 'string' ? raw.note.trim() || undefined : undefined,
    reminderAt: typeof raw.reminderAt === 'string' ? raw.reminderAt : undefined,
    reminderNote: typeof raw.reminderNote === 'string' ? raw.reminderNote.trim() || undefined : undefined,
    reminderUrgent: raw.reminderUrgent === true ? true : undefined,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    paidAmount: legacyPaid > 0 ? legacyPaid : undefined,
    settlementEvents,
    settledAt: typeof raw.settledAt === 'string' ? raw.settledAt : undefined,
    settlementPaySource,
  }
}

export function getLocalUserUid(): string | null {
  try {
    return localStorage.getItem(LOCAL_USER_UID_KEY)
  } catch {
    return null
  }
}

export function setLocalUserUid(uid: string): void {
  localStorage.setItem(LOCAL_USER_UID_KEY, uid)
}

export function clearLocalUserUid(): void {
  localStorage.removeItem(LOCAL_USER_UID_KEY)
}

export function isLocalDataOwnedByUser(uid: string): boolean {
  const stored = getLocalUserUid()
  return stored === uid
}

export function loadData(): AppData {
  if (pendingSaveData) return pendingSaveData
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const empty = { ...defaultData }
      return sealAndPersistDayOpenings(empty)
    }
    const parsed = JSON.parse(raw) as AppData
    assertBackupData(parsed)
    return sealAndPersistDayOpenings(normalizeData(parsed))
  } catch {
    throw new Error('Local data could not be read. It has been preserved. Do not clear browser storage; recover from a verified backup.')
  }
}

function sealAndPersistDayOpenings(data: AppData): AppData {
  const live = computeDrawerBalances(data)
  const sealed = sealTodayDrawerOpenings(data, live.cash, live.bank)
  if (sealed !== data) {
    saveLocalData(sealed)
  }
  return sealed
}

let pendingSaveData: AppData | null = null
let saveDataTimer: ReturnType<typeof setTimeout> | null = null
const SAVE_DEBOUNCE_MS = 100
const LOCAL_DIRTY_KEY = 'cash-counter-local-unsynced'

export function hasUnsyncedLocalData(): boolean {
  return pendingSaveData !== null || localStorage.getItem(LOCAL_DIRTY_KEY) === 'true'
}

/** Force pending localStorage write — call on page hide / before cloud push. */
export function flushSaveData(options?: { cloudImmediate?: boolean }): void {
  if (saveDataTimer) {
    clearTimeout(saveDataTimer)
    saveDataTimer = null
  }
  if (!pendingSaveData) return
  const data = pendingSaveData
  clearSalePaymentCaches()
  const serialized = JSON.stringify(data)
  localStorage.setItem(LOCAL_DIRTY_KEY, 'true')
  localStorage.setItem(STORAGE_KEY, serialized)
  localStorage.setItem(LOCAL_UPDATED_AT_KEY, new Date().toISOString())
  pendingSaveData = null
  queueLocalBackupSnapshot(data)
  if (options?.cloudImmediate) notifyDataChangedImmediate(data)
  else notifyDataChanged(data)
}

export function saveData(data: AppData, options?: { cloudImmediate?: boolean; immediate?: boolean }): void {
  pendingSaveData = data
  if (options?.immediate || options?.cloudImmediate) {
    flushSaveData(options)
    return
  }
  if (saveDataTimer) clearTimeout(saveDataTimer)
  saveDataTimer = setTimeout(() => flushSaveData(options), SAVE_DEBOUNCE_MS)
}

/** Persist locally without cloud backup — used for migrations and cloud restore. */
export function saveLocalData(data: AppData): void {
  const serialized = JSON.stringify(data)
  localStorage.setItem(STORAGE_KEY, serialized)
  queueLocalBackupSnapshot(data)
}

export function getLocalDataUpdatedAt(): string | null {
  try {
    return localStorage.getItem(LOCAL_UPDATED_AT_KEY)
  } catch {
    return null
  }
}

export function markLocalDataSynced(at: string): void {
  localStorage.removeItem(LOCAL_DIRTY_KEY)
  localStorage.setItem(LOCAL_UPDATED_AT_KEY, at)
  markLocalBackupTime(at)
}

export function isLocalDataEmpty(data: AppData): boolean {
  return (
    data.sales.length === 0 &&
    data.expenses.length === 0 &&
    (data.loans?.length ?? 0) === 0 &&
    (data.openingBalance ?? 0) === 0 &&
    (data.openingBankBalance ?? 0) === 0
  )
}

/** Backfill paymentEvents and strip erroneous cheque→cash / parent+child doubles. */
export function scheduleSalePaymentEventsMigration(data: AppData): void {
  // Probe RAW localStorage — loadData()/normalizeData already sanitize in memory,
  // so checking only `data` would skip persisting cleanup of dirty stored rows.
  let stored: AppData | null = null
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) stored = JSON.parse(raw) as AppData
  } catch {
    stored = null
  }
  const probe = stored?.sales ?? data.sales

  const needsMigration = probe.some((sale) => {
    const paidMissingEvents =
      sale.status === 'paid' && (!sale.paymentEvents || sale.paymentEvents.length === 0)
    const chequeHasCash =
      (sale.payType === 'cheque' || sale.pendingPayType === 'cheque') &&
      sale.payType !== 'split' &&
      ((sale.cashAmount ?? 0) > 0 ||
        (sale.paymentEvents ?? []).some((event) => (event.cash ?? 0) > 0))
    const splitChequeDupCash =
      sale.payType === 'split' &&
      sale.chequeApproved === true &&
      (sale.cashAmount ?? 0) > 0 &&
      (sale.chequeAmount ?? 0) > 0 &&
      Math.abs((sale.cashAmount ?? 0) - (sale.chequeAmount ?? 0)) < 0.01
    const chequeChildren = probe.filter(
      (child) =>
        child.parentSplitId === sale.id &&
        (child.payType === 'cheque' || child.pendingPayType === 'cheque'),
    )
    const splitParentWithChequeFields =
      !sale.parentSplitId &&
      chequeChildren.length > 0 &&
      ((sale.chequeAmount ?? 0) > 0 || sale.chequeApproved === true)
    const paidChequeChildTotal = chequeChildren.reduce((sum, child) => {
      if (child.status === 'pending') return sum
      const childCheque =
        child.chequeApproved && (child.chequeAmount ?? 0) > 0 ? child.chequeAmount ?? 0 : 0
      let childBank = child.bankAmount ?? 0
      if (childCheque > 0) childBank = Math.max(0, childBank - childCheque)
      const collected = (child.cashAmount ?? 0) + childBank + childCheque
      return sum + (collected > 0 ? collected : child.billAmount)
    }, 0)
    const parentCash =
      (sale.cashAmount ?? 0) > 0
        ? sale.cashAmount ?? 0
        : (sale.paymentEvents ?? []).reduce((sum, e) => sum + (e.cash ?? 0), 0)
    const parentBank = sale.bankAmount ?? 0
    const splitParentCashDupChequeChild =
      !sale.parentSplitId &&
      chequeChildren.length > 0 &&
      paidChequeChildTotal > 0 &&
      parentCash > 0 &&
      Math.abs(parentCash - paidChequeChildTotal) < 0.01 &&
      (Math.abs(parentBank - paidChequeChildTotal) < 0.01 ||
        ((sale.originalBillAmount ?? 0) > 0 &&
          (Math.abs((sale.originalBillAmount ?? 0) - paidChequeChildTotal) < 0.01 ||
            parentCash + parentBank + paidChequeChildTotal > (sale.originalBillAmount ?? 0) + 0.01)))
    return (
      paidMissingEvents ||
      chequeHasCash ||
      splitChequeDupCash ||
      splitParentWithChequeFields ||
      splitParentCashDupChequeChild
    )
  })
  if (!needsMigration) return

  const run = () => {
    let parsed: AppData
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return
      parsed = JSON.parse(raw) as AppData
    } catch {
      return
    }
    const before = parsed.sales ?? []
    const sales = sanitizeSplitParentChildChequeOverlap(before).map((sale) =>
      migrateSalePaymentEvents(sale),
    )
    const changed = sales.some((sale, index) => {
      try {
        return JSON.stringify(sale) !== JSON.stringify(before[index])
      } catch {
        return sale !== before[index]
      }
    })
    if (changed) {
      clearSalePaymentCaches()
      saveLocalData(normalizeData({ ...parsed, sales }))
    }
  }

  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(run, { timeout: 8000 })
  } else {
    setTimeout(run, 2000)
  }
}

/** Login restore — replace local with full cloud copy (no merge). */
export async function applyFullRemoteCloudData(data: AppData, backupAt: string, uid?: string, options?: { automatic?: boolean }): Promise<AppData> {
  assertBackupData(data)
  flushSaveData()
  const before = localStorage.getItem(STORAGE_KEY)
  const owner = getLocalUserUid()
  if (before) {
    const protect = !options?.automatic || hasUnsyncedLocalData() || owner !== uid
    await persistRecoverySnapshot(JSON.parse(before) as AppData, owner ?? uid ?? null, 'Before cloud restore', protect)
  }
  // A bill saved while IndexedDB was committing must not be overwritten.
  if (pendingSaveData || before !== localStorage.getItem(STORAGE_KEY) || owner !== getLocalUserUid()) {
    throw new Error('Local data changed during restore. Restore cancelled; retry when billing is idle.')
  }
  if (uid && getCloudUser()?.uid !== uid) throw new Error('Account changed during restore. Local data has not been replaced.')
  const next = normalizeData(data)
  clearSalePaymentCaches()
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  localStorage.setItem(LOCAL_UPDATED_AT_KEY, backupAt)
  localStorage.removeItem(LOCAL_DIRTY_KEY)
  markLocalBackupTime(backupAt)
  if (uid) setLocalUserUid(uid)
  scheduleSalePaymentEventsMigration(next)
  return next
}

export function applyRemoteCloudData(
  data: AppData,
  backupAt: string,
): { data: AppData; preservedLocal: boolean } {
  const local = loadData()
  const remote = normalizeData(data)
  const merged = mergeCloudAppData(local, remote)
  const preservedLocal = cloudDataPreservedLocalRecords(local, remote, merged)
  const next = preservedLocal
    ? merged
    : normalizeData({
        ...merged,
        openingBalance: remote.openingBalance,
        openingBankBalance: remote.openingBankBalance,
        homePin: remote.homePin,
        pinLength: remote.pinLength === 6 ? 6 : 4,
        theme: remote.theme,
        reminderAlerts: remote.reminderAlerts,
      })
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  localStorage.setItem(LOCAL_UPDATED_AT_KEY, preservedLocal ? new Date().toISOString() : backupAt)
  markLocalBackupTime(backupAt)
  return { data: next, preservedLocal }
}

export function replaceData(data: AppData): AppData {
  const next = normalizeData(data)
  saveData(next)
  return next
}

/** Wipe local counter data — used on cloud logout / account switch. Does not trigger cloud backup. */
export function clearAllLocalData(): AppData {
  const next = { ...defaultData }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  localStorage.setItem(LOCAL_UPDATED_AT_KEY, new Date().toISOString())
  clearLocalUserUid()
  return next
}

function collectionTimestampFromSale(sale: Sale): string {
  return saleCollectionTimestamp(sale)
}

function paymentEventFromCollected(
  at: string,
  cash: number,
  bank: number,
  cheque: number,
): SalePaymentEvent {
  return paymentEventFromCollectedBreakdown(at, {
    cash,
    bank,
    cheque,
    total: cash + bank + cheque,
  })
}

export interface PaidSalePaymentEdit {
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
  customerName?: string
  creditPending?: number
  chequePending?: number
}

/** Rewrite a paid bill's payment split — can reopen open credit/cheque balance. */
export function editPaidSalePayment(
  data: AppData,
  id: string,
  payment: PaidSalePaymentEdit,
  relatedSaleIds?: string[],
): AppData {
  const sale = data.sales.find((s) => s.id === id)
  if (!sale || sale.status === 'pending') return data

  const collectionAt = collectionTimestampFromSale(sale)
  const originalBillAmount = payment.originalBillAmount
  const creditPending = payment.creditPending ?? 0
  const chequePending = payment.chequePending ?? 0
  const cash = payment.cashAmount ?? 0
  const bank = payment.bankAmount ?? 0
  const cheque =
    payment.chequeApproved && (payment.chequeAmount ?? 0) > 0 ? payment.chequeAmount ?? 0 : 0
  const collectedTotal = normalizeCollectedBreakdown({
    cash,
    bank,
    cheque,
    total: cash + bank + cheque,
  }).total
  const correctedEvent = paymentEventFromCollected(collectionAt, cash, bank, cheque)
  const isSplit = payment.payType === 'split'

  const nameTargets = new Set<string>([id])
  if (relatedSaleIds) {
    for (const saleId of relatedSaleIds) {
      if (data.sales.some((s) => s.id === saleId)) nameTargets.add(saleId)
    }
  }

  let next: AppData = {
    ...data,
    sales: data.sales.map((s) => {
      if (!nameTargets.has(s.id) && s.id !== id) return s
      if (s.id !== id) {
        return payment.customerName !== undefined
          ? { ...s, customerName: payment.customerName.trim() || undefined }
          : s
      }

      if ((creditPending > 0 || chequePending > 0) && !isSplit) {
        const openAmount = creditPending > 0 ? creditPending : chequePending
        const isCheque = chequePending > 0
        return {
          ...s,
          status: 'pending' as const,
          payType: isCheque ? ('cheque' as const) : ('credit' as const),
          pendingPayType: isCheque ? ('cheque' as const) : ('credit' as const),
          billAmount: openAmount,
          originalBillAmount,
          paidAmount: collectedTotal,
          changeAmount: payment.changeAmount,
          cashAmount: cash > 0 ? cash : undefined,
          bankAmount: bank > 0 ? bank : undefined,
          chequeAmount: cheque > 0 ? cheque : undefined,
          creditAmount: undefined,
          chequeApproved: cheque > 0 ? true : undefined,
          customerName: payment.customerName?.trim() || s.customerName,
          paymentEvents: collectedTotal > 0 ? [correctedEvent] : [],
          updatedAt: collectionAt,
        }
      }

      const settledPayType = isSplit
        ? ('split' as const)
        : payTypeFromCollectedTotals(cash, bank, cheque, payment.payType)
      const parentBillAmount = isSplit ? collectedTotal : payment.billAmount

      return {
        ...s,
        status: 'paid' as const,
        payType: settledPayType,
        billAmount: parentBillAmount,
        originalBillAmount,
        paidAmount: payment.paidAmount,
        changeAmount: payment.changeAmount,
        cashAmount: cash > 0 ? cash : undefined,
        bankAmount: bank > 0 ? bank : undefined,
        chequeAmount: cheque > 0 ? cheque : undefined,
        creditAmount:
          payment.creditAmount && payment.creditAmount > 0 ? payment.creditAmount : undefined,
        chequeApproved:
          cheque > 0 ? true : settledPayType === 'cheque' ? true : undefined,
        pendingPayType: undefined,
        customerName: payment.customerName?.trim() || s.customerName,
        paymentEvents: collectedTotal > 0 ? [correctedEvent] : [],
        updatedAt: collectionAt,
      }
    }),
  }

  if (isSplit) {
    const existingCredit = next.sales.find(
      (s) => s.parentSplitId === id && isPendingCreditSale(s),
    )
    const existingCheque = next.sales.find(
      (s) => s.parentSplitId === id && isPendingChequeSale(s),
    )

    if (creditPending > 0) {
      if (existingCredit) {
        next = updatePendingBill(next, existingCredit.id, {
          billAmount: creditPending,
          originalBillAmount,
          customerName: payment.customerName?.trim() || existingCredit.customerName,
          payType: 'credit',
          pendingPayType: 'credit',
        })
      } else {
        const parent = next.sales.find((s) => s.id === id)
        next = addSale(next, {
          billAmount: creditPending,
          originalBillAmount,
          paidAmount: 0,
          changeAmount: 0,
          payType: 'credit',
          pendingPayType: 'credit',
          customerName: payment.customerName?.trim() || parent?.customerName,
          parentSplitId: id,
          status: 'pending',
        })
      }
    } else if (existingCredit) {
      next = deleteSale(next, existingCredit.id)
    }

    if (chequePending > 0) {
      if (existingCheque) {
        next = updatePendingBill(next, existingCheque.id, {
          billAmount: chequePending,
          originalBillAmount,
          customerName: payment.customerName?.trim() || existingCheque.customerName,
          payType: 'cheque',
          pendingPayType: 'cheque',
        })
      } else {
        const parent = next.sales.find((s) => s.id === id)
        next = addSale(next, {
          billAmount: chequePending,
          originalBillAmount,
          paidAmount: 0,
          changeAmount: 0,
          payType: 'cheque',
          pendingPayType: 'cheque',
          customerName: payment.customerName?.trim() || parent?.customerName,
          parentSplitId: id,
          status: 'pending',
        })
      }
    } else if (existingCheque) {
      next = deleteSale(next, existingCheque.id)
    }
  }

  saveData(next)
  return next
}

export interface DrawerBalances {
  cash: number
  bank: number
}

/** Single pass over sales/expenses/loans — used for header balances. */
export function computeDrawerBalances(data: AppData): DrawerBalances {
  // Dedupe split parent cheque copies so cash/bank headers stay correct live.
  const sales = sanitizeSplitParentChildChequeOverlap(data.sales)
  let salesCash = 0
  let salesBank = 0
  for (const sale of sales) {
    const breakdown = saleCollectedComponentBreakdown(sale)
    salesCash += breakdown.cash
    salesBank += breakdown.bank + breakdown.cheque
  }

  let expenseCash = 0
  let expenseBank = 0
  for (const expense of data.expenses) {
    expenseCash += expenseCashToDrawer(expense)
    expenseBank += expenseBankToBalance(expense)
  }

  let loanCash = 0
  let loanBank = 0
  for (const loan of data.loans ?? []) {
    loanCash += loanCashToDrawer(loan)
    loanBank += loanBankToBalance(loan)
  }

  const advanceTotals = customerAdvanceCashBankTotals(data)

  return {
    cash: data.openingBalance + salesCash - expenseCash + loanCash + advanceTotals.cash,
    bank: (data.openingBankBalance ?? 0) + salesBank - expenseBank + loanBank + advanceTotals.bank,
  }
}

export function getPendingBills(data: AppData): Sale[] {
  return data.sales
    .filter((s) => s.status === 'pending')
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
}

function splitExpenseBankAmount(expense: Expense): number {
  const bank = expense.bankAmount ?? 0
  const cheque = expense.chequeAmount ?? 0
  if (!expense.chequeApproved || cheque <= 0) return bank
  const bankOnly = bank >= cheque ? bank - cheque : bank
  return bankOnly + cheque
}

function expenseCashToDrawer(expense: Expense): number {
  if (expense.kind === 'transfer') {
    if (expense.transferDirection === 'cash-to-bank') return expense.amount
    if (expense.transferDirection === 'bank-to-cash') return -expense.amount
    return 0
  }
  if (isPurchaseExpense(expense)) {
    const { cash } = purchasePaidComponents(expense)
    return expense.kind === 'add' ? -cash : cash
  }
  if (expense.payType === 'bank' || expense.payType === 'cheque' || expense.payType === 'credit') return 0
  if (expense.payType === 'split') {
    const cash = expense.cashAmount ?? 0
    return expense.kind === 'add' ? -cash : cash
  }
  return expense.kind === 'add' ? -expense.amount : expense.amount
}

function expenseBankToBalance(expense: Expense): number {
  if (expense.kind === 'transfer') {
    if (expense.transferDirection === 'cash-to-bank') return -expense.amount
    if (expense.transferDirection === 'bank-to-cash') return expense.amount
    return 0
  }
  if (isPurchaseExpense(expense)) {
    const { bank, cheque } = purchasePaidComponents(expense)
    const paid = bank + cheque
    return expense.kind === 'add' ? -paid : paid
  }
  if (expense.payType === 'cash' || expense.payType === 'credit') return 0
  if (expense.payType === 'cheque') {
    if (!expense.chequeApproved) return 0
    const cheque = expense.chequeAmount ?? expense.amount
    return expense.kind === 'add' ? -cheque : cheque
  }
  if (expense.payType === 'split') {
    const bank = splitExpenseBankAmount(expense)
    return expense.kind === 'add' ? -bank : bank
  }
  return expense.kind === 'add' ? -expense.amount : expense.amount
}

export function getBankBalance(data: AppData): number {
  return computeDrawerBalances(data).bank
}

export function getCurrentBalance(data: AppData): number {
  return computeDrawerBalances(data).cash
}

export function addSale(
  data: AppData,
  sale: Omit<Sale, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
): AppData {
  const presetId = sale.id
  const { id: _id, createdAt: presetCreatedAt, ...rest } = sale
  const now = new Date().toISOString()
  const createdAt = presetCreatedAt ?? now
  const newSale: Sale = applyStoredCustomerReminderToSale(data, {
    ...rest,
    status: rest.status ?? 'paid',
    id: presetId ?? crypto.randomUUID(),
    createdAt,
    updatedAt: now,
  })
  const withEvents =
    newSale.status !== 'pending'
      ? { ...newSale, paymentEvents: buildPaidSalePaymentEvents(newSale, now) }
      : newSale
  let next = { ...data, sales: [withEvents, ...data.sales] }
  next = applyCustomerAdvanceLedgerForSale(next, withEvents)
  saveData(next)
  return next
}

/** Create or update a Utilities bill.
 *  - asPending true  → one row, status `pending` (shows on Counter Pending)
 *  - asPending false → one row, status `paid` (Settled — not on Counter Pending)
 */
export function saveUtilityPendingBill(
  data: AppData,
  input: {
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
    /** true = Save Pending (Counter); false = Settled */
    asPending?: boolean
  },
): AppData {
  const name = input.customerName.trim()
  const lines = input.billLines.filter((row) => row.itemName.trim() && row.quantity > 0)
  const grandTotal = Math.round(Math.max(0, input.grandTotal) * 100) / 100
  const asPending = input.asPending === true
  if (!name || lines.length === 0 || !(grandTotal > 0)) return data

  let next = upsertCustomerProfile(data, {
    name,
    phone: input.customerPhone,
    address: input.customerAddress,
  })

  const now = new Date().toISOString()
  const existing = input.id ? next.sales.find((row) => row.id === input.id) : undefined
  const created = existing ? resolveUtilityCreatedBill(existing, next.sales) : undefined
  const billNo =
    input.utilityBillNo ??
    created?.utilityBillNo ??
    existing?.utilityBillNo ??
    allocateUtilityBillNumber()
  noteUtilityBillNumberUsed(billNo)

  const paidSoFar = created
    ? Math.round(saleBillGroupPaidTotal(created, next.sales) * 100) / 100
    : Math.round(Math.max(0, existing?.paidAmount ?? 0) * 100) / 100

  if (paidSoFar > 0.01 && grandTotal + 0.01 < paidSoFar) return data

  const remaining = Math.round(Math.max(0, grandTotal - paidSoFar) * 100) / 100
  // Save Pending with nothing left to collect → treat as settled.
  const wantPending = asPending && remaining > 0.01

  const sharedFields = {
    customerName: name,
    customerPhone: input.customerPhone?.trim() || undefined,
    customerAddress: input.customerAddress?.trim() || undefined,
    billLines: lines,
    discountAmount: input.discountAmount > 0 ? input.discountAmount : undefined,
    gstPercent: input.gstPercent > 0 ? input.gstPercent : undefined,
    cgstAmount: input.cgstAmount > 0 ? input.cgstAmount : undefined,
    sgstAmount: input.sgstAmount > 0 ? input.sgstAmount : undefined,
    utilityBillNo: billNo,
    source: 'utilities' as const,
    utilityDocKind: 'created' as const,
    payType: 'cash' as const,
    pendingPayType: undefined,
    creditAmount: undefined,
    chequeAmount: undefined,
    changeAmount: 0,
    parentSplitId: undefined,
    updatedAt: now,
  }

  const billStatus = wantPending ? ('pending' as const) : ('paid' as const)
  const billAmount = wantPending ? remaining : grandTotal

  // Drop any legacy pending_balance child — one row is the source of truth now.
  const legacyPending = created ? findUtilityPendingChild(created, next.sales) : undefined
  if (legacyPending) {
    next = {
      ...next,
      sales: next.sales.filter((row) => row.id !== legacyPending.id),
    }
  }

  // —— New bill ——
  if (!created && !existing) {
    const sale = applyStoredCustomerReminderToSale(next, {
      id: crypto.randomUUID(),
      ...sharedFields,
      status: billStatus,
      billAmount,
      originalBillAmount: grandTotal,
      paidAmount: paidSoFar,
      createdAt: now,
    })
    next = { ...next, sales: [sale, ...next.sales] }
    saveData(next, { cloudImmediate: true })
    return next
  }

  const createdId = created?.id ?? existing!.id
  next = {
    ...next,
    sales: next.sales.map((row) =>
      row.id === createdId
        ? {
            ...row,
            ...sharedFields,
            status: billStatus,
            billAmount,
            originalBillAmount: grandTotal,
            paidAmount: paidSoFar,
          }
        : row,
    ),
  }
  saveData(next, { cloudImmediate: true })
  return next
}

/** Trash + remove one sale id without cascading to parent/children. */
export function deleteSaleSingle(data: AppData, id: string): AppData {
  const sale = data.sales.find((row) => row.id === id)
  if (!sale) return data

  const name = getSaleCustomerName(sale, data.sales) || 'Bill'
  const label =
    sale.source === 'utilities' &&
    (sale.utilityDocKind === 'pending_balance' ||
      (sale.status === 'pending' && Boolean(sale.parentSplitId)))
      ? `Pending · ${name} · Counter`
      : sale.source === 'utilities' && sale.utilityDocKind === 'created'
        ? `Bill created · ${sale.utilityBillNo != null ? `#${sale.utilityBillNo} · ` : ''}${name}`.trim()
        : name

  let trashed = pushTrash(data, {
    id: sale.id,
    kind: 'sale',
    deletedAt: new Date().toISOString(),
    label,
    amount: sale.originalBillAmount ?? sale.billAmount,
    snapshot: sale,
  })

  // Detach pending children if removing the created document.
  let sales = trashed.sales.map((row) =>
    row.parentSplitId === id ? { ...row, parentSplitId: undefined } : row,
  )
  sales = sales.filter((row) => row.id !== id)

  const next = removeCustomerAdvanceAppliedForSales({ ...trashed, sales }, new Set([id]))
  saveData(next, { cloudImmediate: true })
  return next
}

/**
 * Remove only the pending-balance entry for a Utilities bill.
 * The permanent created bill document is left intact.
 */
export function deleteUtilityPendingBalance(data: AppData, pendingId: string): AppData {
  const sale = data.sales.find((row) => row.id === pendingId)
  if (!sale || sale.source !== 'utilities') return data

  if (sale.utilityDocKind === 'pending_balance' || sale.parentSplitId) {
    return deleteSaleSingle(data, pendingId)
  }

  if (sale.status === 'pending' && !sale.utilityDocKind) {
    const next = {
      ...data,
      sales: data.sales.map((row) =>
        row.id === pendingId
          ? {
              ...row,
              utilityDocKind: 'created' as const,
              status: 'paid' as const,
              paidAmount: row.paidAmount ?? 0,
              updatedAt: new Date().toISOString(),
            }
          : row,
      ),
    }
    saveData(next, { cloudImmediate: true })
    return next
  }

  return data
}

/** Remove the created bill document only — open pending rows stay in the pending list. */
export function deleteUtilityCreatedBill(data: AppData, createdId: string): AppData {
  const sale = data.sales.find((row) => row.id === createdId)
  if (!sale || sale.source !== 'utilities') return data
  const created = resolveUtilityCreatedBill(sale, data.sales)
  return deleteSaleSingle(data, created.id)
}

function applyCustomerAdvanceLedgerForSale(data: AppData, sale: Sale): AppData {
  const appliedTarget = sale.customerAdvanceApplied ?? 0
  if (appliedTarget <= 0 || !sale.customerName?.trim()) return data

  const alreadyApplied = (data.customerAdvances ?? [])
    .filter((row) => row.kind === 'applied' && row.saleId === sale.id)
    .reduce((sum, row) => sum + row.amount, 0)
  const need = Math.round((appliedTarget - alreadyApplied) * 100) / 100
  if (need <= 0.01) return data

  const balance = customerAdvanceBalance(data, sale.customerName)
  const use = Math.min(need, balance)
  if (use <= 0) return data

  const pools = customerAdvanceBalanceBreakdown(data, sale.customerName)
  const split = allocateAdvanceApplication(use, pools)
  const salesCountAmount = advanceSalesCountOnApplyAmount(data, sale.customerName, use)
  const noteParts: string[] = []
  if (split.credit > 0) noteParts.push(`Return credit ${split.credit}`)
  if (split.cash > 0 && split.bank > 0) {
    noteParts.push(`Cash ${split.cash} · Bank ${split.bank}`)
  }
  const billNote = `Bill ${Math.round((sale.originalBillAmount ?? sale.billAmount) * 100) / 100}`
  const note = [billNote, ...noteParts].filter(Boolean).join(' · ')
  return appendCustomerAdvanceEntry(data, {
    customerName: sale.customerName.trim(),
    at: sale.updatedAt ?? sale.createdAt,
    kind: 'applied',
    amount: use,
    cashAmount: split.cash > 0 ? split.cash : undefined,
    bankAmount: split.bank > 0 ? split.bank : undefined,
    saleId: sale.id,
    note: note || undefined,
    salesCountAmount,
  })
}

/**
 * Credit an open sale with advance just received (or existing balance).
 * Reduces pending due so bill collection does not apply the same amount again.
 */
export function applyAdvanceBalanceToSale(
  data: AppData,
  saleId: string,
  amount: number,
): AppData {
  const sale = data.sales.find((row) => row.id === saleId)
  if (!sale || !sale.customerName?.trim()) return data
  const want = Math.round(Math.max(0, amount) * 100) / 100
  if (want <= 0) return data

  const isCredit =
    sale.status === 'pending' &&
    (sale.payType === 'credit' || sale.pendingPayType === 'credit')
  const isCheque =
    sale.status === 'pending' &&
    (sale.payType === 'cheque' || sale.pendingPayType === 'cheque')
  const isPending = sale.status === 'pending'

  const due = isPending
    ? Math.max(
        0,
        Math.round(
          (isCredit || isCheque
            ? Math.max(sale.billAmount ?? 0, isCredit ? sale.creditAmount ?? 0 : sale.chequeAmount ?? 0)
            : sale.billAmount) * 100,
        ) / 100,
      )
    : Math.max(
        0,
        Math.round(
          ((sale.originalBillAmount ?? sale.billAmount) -
            saleCollectedAmount(sale) -
            (sale.customerAdvanceApplied ?? 0)) *
            100,
        ) / 100,
      )

  const use = Math.min(want, due, customerAdvanceBalance(data, sale.customerName))
  if (use <= 0.01) return data

  const now = new Date().toISOString()
  const prevApplied = sale.customerAdvanceApplied ?? 0
  const nextApplied = Math.round((prevApplied + use) * 100) / 100
  const remaining = Math.round(Math.max(0, due - use) * 100) / 100
  const originalBillAmount =
    sale.originalBillAmount ??
    Math.round((due + saleCollectedAmount(sale) + prevApplied) * 100) / 100

  let patched: Sale
  if (isPending && remaining <= 0.01) {
    patched = {
      ...sale,
      status: 'paid',
      billAmount: originalBillAmount,
      originalBillAmount,
      paidAmount: saleCollectedAmount(sale),
      changeAmount: 0,
      customerAdvanceApplied: nextApplied,
      creditAmount: undefined,
      pendingPayType: undefined,
      updatedAt: now,
    }
  } else if (isPending) {
    patched = {
      ...sale,
      billAmount: remaining,
      originalBillAmount,
      customerAdvanceApplied: nextApplied,
      creditAmount: isCredit ? remaining : sale.creditAmount,
      chequeAmount: isCheque ? remaining : sale.chequeAmount,
      updatedAt: now,
    }
  } else {
    patched = {
      ...sale,
      customerAdvanceApplied: nextApplied,
      updatedAt: now,
    }
  }

  let next: AppData = {
    ...data,
    sales: data.sales.map((row) => (row.id === saleId ? patched : row)),
  }
  next = applyCustomerAdvanceLedgerForSale(next, patched)
  return next
}

/**
 * Remove an applied-advance ledger row and restore that amount onto the sale due / balance.
 */
export function unapplyCustomerAdvanceFromSale(
  data: AppData,
  appliedEntryId: string,
): AppData {
  const entry = (data.customerAdvances ?? []).find(
    (row) => row.id === appliedEntryId && row.kind === 'applied',
  )
  if (!entry?.saleId || entry.amount <= 0.01) return data

  const sale = data.sales.find((row) => row.id === entry.saleId)
  if (!sale) {
    const nextAdvances = (data.customerAdvances ?? []).filter((row) => row.id !== appliedEntryId)
    const next = { ...data, customerAdvances: nextAdvances }
    saveData(next)
    return next
  }

  const amount = Math.round(entry.amount * 100) / 100
  const now = new Date().toISOString()
  const prevApplied = sale.customerAdvanceApplied ?? 0
  const nextApplied = Math.round(Math.max(0, prevApplied - amount) * 100) / 100
  const drawerCollected = saleCollectedAmount(sale)
  const wasCredit =
    sale.pendingPayType === 'credit' ||
    sale.payType === 'credit' ||
    (sale.status === 'paid' && drawerCollected <= 0.01 && prevApplied > 0.01)
  const wasCheque =
    sale.pendingPayType === 'cheque' || sale.payType === 'cheque'

  let patched: Sale
  if (sale.status === 'pending') {
    const restoredDue = Math.round((sale.billAmount + amount) * 100) / 100
    patched = {
      ...sale,
      billAmount: restoredDue,
      customerAdvanceApplied: nextApplied > 0.01 ? nextApplied : undefined,
      creditAmount: wasCredit || sale.payType === 'credit' ? restoredDue : sale.creditAmount,
      chequeAmount: wasCheque || sale.payType === 'cheque' ? restoredDue : sale.chequeAmount,
      updatedAt: now,
    }
  } else if (drawerCollected <= 0.01 && nextApplied <= 0.01) {
    // Fully advance-settled bill — reopen as pending credit for the unapplied amount.
    const reopenDue = Math.round(
      Math.max(amount, (sale.originalBillAmount ?? sale.billAmount) - drawerCollected) * 100,
    ) / 100
    patched = {
      ...sale,
      status: 'pending',
      billAmount: reopenDue,
      originalBillAmount: sale.originalBillAmount ?? sale.billAmount,
      paidAmount: 0,
      changeAmount: 0,
      payType: wasCheque ? 'cheque' : 'credit',
      pendingPayType: wasCheque ? 'cheque' : 'credit',
      creditAmount: wasCheque ? undefined : reopenDue,
      chequeAmount: wasCheque ? reopenDue : undefined,
      customerAdvanceApplied: undefined,
      paymentEvents: undefined,
      updatedAt: now,
    }
  } else {
    // Paid bill with drawer cash — reopen only the unapplied slice as credit pending on same row.
    const reopenDue = amount
    patched = {
      ...sale,
      status: 'pending',
      billAmount: reopenDue,
      originalBillAmount: sale.originalBillAmount ?? sale.billAmount,
      payType: 'credit',
      pendingPayType: 'credit',
      creditAmount: reopenDue,
      customerAdvanceApplied: nextApplied > 0.01 ? nextApplied : undefined,
      updatedAt: now,
    }
  }

  const nextAdvances = (data.customerAdvances ?? []).filter((row) => row.id !== appliedEntryId)
  const next: AppData = {
    ...data,
    sales: data.sales.map((row) => (row.id === sale.id ? patched : row)),
    customerAdvances: nextAdvances,
  }
  saveData(next)
  return next
}

/** Drop applied-advance ledger rows for deleted bills so the balance returns as if never used. */
function removeCustomerAdvanceAppliedForSales(data: AppData, saleIds: Set<string>): AppData {
  if (saleIds.size === 0) return data
  const advances = data.customerAdvances ?? []
  if (advances.length === 0) return data
  const nextAdvances = advances.filter(
    (row) => !(row.kind === 'applied' && row.saleId && saleIds.has(row.saleId)),
  )
  if (nextAdvances.length === advances.length) return data
  return { ...data, customerAdvances: nextAdvances }
}

/**
 * Delete an advance ledger entry. Applied amounts become pending credit so money
 * is not lost from both the bill and the advance book.
 */
export function deleteCustomerAdvanceEntry(data: AppData, entryId: string): AppData {
  const entry = (data.customerAdvances ?? []).find((row) => row.id === entryId)
  if (!entry) return data

  if (entry.kind === 'applied') {
    return unapplyCustomerAdvanceFromSale(data, entryId)
  }

  if (entry.kind === 'refunded') {
    const next = {
      ...data,
      customerAdvances: (data.customerAdvances ?? []).filter((row) => row.id !== entryId),
    }
    saveData(next)
    return next
  }

  if (entry.kind === 'received' || entry.kind === 'from_return') {
    const remainingById = (() => {
      // inline remaining for this entry via FIFO replay
      const key = entry.customerName.trim().toLowerCase().replace(/\s+/g, ' ')
      const sorted = [...(data.customerAdvances ?? [])].sort(
        (a, b) => new Date(a.at).getTime() - new Date(b.at).getTime(),
      )
      type Lot = { id: string; remaining: number }
      const lots: Lot[] = []
      const rem = new Map<string, number>()
      for (const row of sorted) {
        const rowKey = row.customerName.trim().toLowerCase().replace(/\s+/g, ' ')
        if (rowKey !== key) continue
        if (row.kind === 'received' || row.kind === 'from_return') {
          lots.push({ id: row.id, remaining: row.amount })
          rem.set(row.id, row.amount)
        } else if (row.kind === 'applied' || row.kind === 'refunded') {
          let need = row.amount
          for (const lot of lots) {
            if (need <= 0.01) break
            if (lot.remaining <= 0.01) continue
            const take = Math.min(lot.remaining, need)
            lot.remaining = Math.round((lot.remaining - take) * 100) / 100
            rem.set(lot.id, lot.remaining)
            need = Math.round((need - take) * 100) / 100
          }
        }
      }
      return rem
    })()

    const remaining = remainingById.get(entry.id) ?? 0
    const appliedAmount = Math.round(Math.max(0, entry.amount - remaining) * 100) / 100
    let next = data

    if (appliedAmount > 0.01) {
      // Unapply related bill applications into credit, then remove this receive lot.
      const appliedRows = (next.customerAdvances ?? [])
        .filter(
          (row) =>
            row.kind === 'applied' &&
            row.customerName.trim().toLowerCase().replace(/\s+/g, ' ') ===
              entry.customerName.trim().toLowerCase().replace(/\s+/g, ' '),
        )
        .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      let left = appliedAmount
      for (const row of appliedRows) {
        if (left <= 0.01) break
        next = unapplyCustomerAdvanceFromSale(next, row.id)
        left = Math.round((left - row.amount) * 100) / 100
      }
    }

    // Remove whatever remains of this receive / return entry.
    next = {
      ...next,
      customerAdvances: (next.customerAdvances ?? []).filter((row) => row.id !== entryId),
    }
    saveData(next)
    return next
  }

  return data
}

/** Pay customer back from advance balance (cash/bank out of drawer). */
export function refundCustomerAdvance(
  data: AppData,
  input: {
    customerName: string
    amount: number
    cashAmount?: number
    bankAmount?: number
    note?: string
  },
): AppData {
  const name = input.customerName.trim()
  if (!name) return data
  const pools = customerAdvanceBalanceBreakdown(data, name)
  const maxRefund = pools.total
  const amount = Math.round(Math.min(input.amount, maxRefund) * 100) / 100
  if (amount <= 0) return data

  const ledgerAmount = roundMoney(Math.min(amount, maxRefund))
  if (ledgerAmount <= 0) return data

  let cash = input.cashAmount ?? 0
  let bank = input.bankAmount ?? 0
  if (cash <= 0 && bank <= 0) {
    const auto = allocateAdvanceRefund(ledgerAmount, pools)
    cash = auto.cash
    bank = auto.bank
  }

  const now = new Date().toISOString()
  const next = appendCustomerAdvanceEntry(data, {
    customerName: name,
    at: now,
    kind: 'refunded',
    amount: ledgerAmount,
    cashAmount: cash > 0 ? cash : undefined,
    bankAmount: bank > 0 ? bank : undefined,
    note: input.note?.trim() || undefined,
  })
  saveData(next)
  return next
}

function roundMoney(amount: number): number {
  return Math.round(amount * 100) / 100
}

/** Record customer prepayment (cash or bank). */
export function recordCustomerAdvance(
  data: AppData,
  input: {
    customerName: string
    amount: number
    payType: 'cash' | 'bank'
    note?: string
    /** When true, count this advance toward Sales immediately. */
    countInSalesOnReceive?: boolean
    staffId?: string
    /** @deprecated Prefer countInSalesOnReceive; apply-at-create removed from UI. */
    applyToSaleId?: string
  },
): AppData {
  const name = input.customerName.trim()
  const amount = Math.round(input.amount * 100) / 100
  if (!name || amount <= 0) return data
  const now = new Date().toISOString()
  const cashAmount = input.payType === 'cash' ? amount : 0
  const bankAmount = input.payType === 'bank' ? amount : 0
  const countInSalesOnReceive =
    typeof input.countInSalesOnReceive === 'boolean'
      ? input.countInSalesOnReceive
      : data.advanceSalesCountMode === 'on_receive'
  let next = appendCustomerAdvanceEntry(data, {
    customerName: name,
    at: now,
    kind: 'received',
    amount,
    cashAmount,
    bankAmount,
    note: input.note?.trim() || undefined,
    countInSalesOnReceive,
    staffId: input.staffId?.trim() || undefined,
  })
  const applyToSaleId = input.applyToSaleId?.trim()
  if (applyToSaleId) {
    next = applyAdvanceBalanceToSale(next, applyToSaleId, amount)
  }
  saveData(next)
  return next
}

/** Standalone sales return (no open bill) — credit customer advance balance. */
export function creditCustomerAdvanceFromReturn(
  data: AppData,
  input: {
    customerName: string
    amount: number
    returnEntryId?: string
    note?: string
    returnEntries?: SaleReturnEntry[]
    staffId?: string
  },
): AppData {
  const name = input.customerName.trim()
  const amount = Math.round(input.amount * 100) / 100
  if (!name || amount <= 0) return data
  const now = new Date().toISOString()
  const returnEntries =
    input.returnEntries && input.returnEntries.length > 0 ? input.returnEntries : undefined
  const next = appendCustomerAdvanceEntry(data, {
    customerName: name,
    at: now,
    kind: 'from_return',
    amount,
    returnEntryId: input.returnEntryId,
    note: input.note?.trim() || undefined,
    returnEntries,
    staffId: input.staffId?.trim() || undefined,
  })
  saveData(next)
  return next
}

/** Update item lines on an existing return→advance ledger entry. */
export function replaceAdvanceReturnEntries(
  data: AppData,
  advanceId: string,
  nextReturns: SaleReturnEntry[],
): AppData {
  const advances = data.customerAdvances ?? []
  const entry = advances.find((row) => row.id === advanceId)
  if (!entry || entry.kind !== 'from_return') return data

  const returns = nextReturns.filter((row) => row.amount > 0 && row.itemName.trim())
  if (returns.length === 0) return data

  const amount =
    Math.round(returns.reduce((sum, row) => sum + Math.max(0, row.amount), 0) * 100) / 100
  if (!(amount > 0)) return data

  const next = {
    ...data,
    customerAdvances: advances.map((row) =>
      row.id !== advanceId
        ? row
        : {
            ...row,
            amount,
            returnEntryId: returns[0]?.id ?? row.returnEntryId,
            note: returns.map((line) => line.itemName).filter(Boolean).join(', '),
            returnEntries: returns,
          },
    ),
  }
  saveData(next)
  return next
}

/**
 * Import a Tally sales voucher as a pending bill (party name + amount).
 * De-duplicates on sourceId. Does not persist — use importTallyBills for batch save.
 */
export function addTallyPendingBill(
  data: AppData,
  bill: { sourceId: string; billAmount: number; customerName?: string; createdAt?: string },
): AppData {
  if (!bill.sourceId || !(bill.billAmount > 0)) return data
  if (data.sales.some((s) => s.source === 'tally' && s.sourceId === bill.sourceId)) {
    return data
  }
  const now = new Date().toISOString()
  const newSale: Sale = {
    id: crypto.randomUUID(),
    billAmount: bill.billAmount,
    paidAmount: 0,
    changeAmount: 0,
    status: 'pending',
    payType: 'cash',
    customerName: bill.customerName?.trim() || undefined,
    source: 'tally',
    sourceId: bill.sourceId,
    createdAt: bill.createdAt ?? now,
    updatedAt: now,
  }
  return { ...data, sales: [newSale, ...data.sales] }
}

/** Manual Tally entry from Settings when the HTTP API is unavailable. */
export function importManualTallyPendingBill(
  data: AppData,
  bill: { billAmount: number; customerName?: string },
): AppData {
  if (!(bill.billAmount > 0)) return data
  return importTallyBills(data, [
    {
      sourceId: `manual:${crypto.randomUUID()}`,
      billAmount: bill.billAmount,
      customerName: bill.customerName,
    },
  ])
}

export function importTallyBills(
  data: AppData,
  bills: { sourceId: string; billAmount: number; customerName?: string; createdAt?: string }[],
): AppData {
  let next = data
  for (const bill of bills) {
    next = addTallyPendingBill(next, bill)
  }
  if (next !== data) saveData(next)
  return next
}

function mergePreservedTallyPending(local: AppData, restored: AppData): AppData {
  const restoredIds = new Set(
    restored.sales
      .filter((s) => s.source === 'tally' && s.sourceId)
      .map((s) => s.sourceId as string),
  )
  const extra = local.sales.filter(
    (s) =>
      s.status === 'pending' &&
      s.source === 'tally' &&
      s.sourceId &&
      !restoredIds.has(s.sourceId),
  )
  if (extra.length === 0) return restored
  return { ...restored, sales: [...extra, ...restored.sales] }
}

export function replaceDataPreservingTallyPending(local: AppData, restored: AppData): AppData {
  return replaceData(mergePreservedTallyPending(local, restored))
}

export function addTransfer(
  data: AppData,
  transfer: { amount: number; name: string; direction: TransferDirection },
): AppData {
  const newTransfer: Expense = {
    id: crypto.randomUUID(),
    amount: transfer.amount,
    name: transfer.name.trim(),
    payType: transfer.direction === 'cash-to-bank' ? 'cash' : 'bank',
    kind: 'transfer',
    transferDirection: transfer.direction,
    createdAt: new Date().toISOString(),
  }
  const next = { ...data, expenses: [newTransfer, ...data.expenses] }
  saveData(next)
  return next
}

export function addExpense(data: AppData, expense: Omit<Expense, 'id' | 'createdAt'>): AppData {
  const createdAt = new Date().toISOString()
  let newExpense: Expense = {
    ...expense,
    id: crypto.randomUUID(),
    createdAt,
  }
  if (isPurchaseExpense(newExpense)) {
    newExpense = seedPurchaseCreditPaymentsOnCreate(newExpense)
  }
  const next = { ...data, expenses: [newExpense, ...data.expenses] }
  saveData(next)
  return next
}

export function addLoan(
  data: AppData,
  loan: {
    kind: LoanKind
    personName: string
    amount: number
    paySource?: LoanPaySource
    note?: string
    reminderAt?: string
    reminderNote?: string
  },
): AppData {
  const amount = loan.amount
  if (!(amount > 0)) return data
  const personName = loan.personName.trim()
  if (!personName) return data

  const kind = loan.kind
  const paySource: LoanPaySource = loan.paySource === 'bank' ? 'bank' : 'cash'

  if (kind === 'lend') {
    if (paySource === 'cash' && getCurrentBalance(data) < amount) return data
    if (paySource === 'bank' && getBankBalance(data) < amount) return data
  }

  const newLoan: Loan = {
    id: crypto.randomUUID(),
    kind,
    personName,
    amount,
    paySource,
    status: 'pending',
    note: loan.note?.trim() || undefined,
    reminderAt: loan.reminderAt,
    reminderNote: loan.reminderNote?.trim() || undefined,
    createdAt: new Date().toISOString(),
  }
  const next = { ...data, loans: [newLoan, ...(data.loans ?? [])] }
  saveData(next)
  return next
}

export function settleLoan(
  data: AppData,
  id: string,
  settlementPaySource: LoanPaySource,
  options?: { amount?: number; settledAt?: string },
): AppData {
  const loan = (data.loans ?? []).find((entry) => entry.id === id)
  if (!loan) return data

  const remaining = loanRemainingAmount(loan)
  if (remaining <= 0) return data

  const payAmount = Math.min(Math.max(0, options?.amount ?? remaining), remaining)
  if (payAmount <= 0) return data

  if (loan.kind === 'borrow') {
    if (settlementPaySource === 'cash' && getCurrentBalance(data) < payAmount) return data
    if (settlementPaySource === 'bank' && getBankBalance(data) < payAmount) return data
  }

  const at = options?.settledAt ?? new Date().toISOString()
  const event = {
    id: crypto.randomUUID(),
    at,
    amount: payAmount,
    paySource: settlementPaySource,
  }
  const priorEvents = loan.settlementEvents ?? []
  const newPaid = (loan.paidAmount ?? 0) + payAmount
  const fullySettled = newPaid >= loan.amount

  const nextLoans = (data.loans ?? []).map((entry) =>
    entry.id === id
      ? {
          ...entry,
          paidAmount: newPaid,
          settlementEvents: [...priorEvents, event],
          status: fullySettled ? ('settled' as const) : ('pending' as const),
          settledAt: fullySettled ? at : entry.settledAt,
          settlementPaySource,
        }
      : entry,
  )
  const next = { ...data, loans: nextLoans }
  saveData(next)
  return next
}

export function deleteLoanSettlement(data: AppData, loanId: string, eventId: string): AppData {
  const loan = (data.loans ?? []).find((entry) => entry.id === loanId)
  if (!loan) return data

  const events = loanSettlementEvents(loan)
  const nextEvents = events.filter((event) => event.id !== eventId)
  if (nextEvents.length === events.length) return data

  const paidAmount = Math.round(nextEvents.reduce((sum, event) => sum + event.amount, 0) * 100) / 100
  const fullySettled = paidAmount >= loan.amount - 0.01
  const lastEvent = nextEvents[nextEvents.length - 1]

  const nextLoans = (data.loans ?? []).map((entry) =>
    entry.id === loanId
      ? {
          ...entry,
          paidAmount,
          settlementEvents: nextEvents,
          status: fullySettled ? ('settled' as const) : ('pending' as const),
          settledAt: fullySettled ? lastEvent?.at : undefined,
          settlementPaySource: lastEvent?.paySource,
        }
      : entry,
  )
  const next = { ...data, loans: nextLoans }
  saveData(next, { cloudImmediate: true })
  return next
}

export function setLoanReminder(
  data: AppData,
  id: string,
  reminderAt: string | null,
  reminderNote?: string | null,
  reminderUrgent?: boolean | null,
): AppData {
  const nextLoans = (data.loans ?? []).map((loan) => {
    if (loan.id !== id) return loan
    return {
      ...loan,
      reminderAt: reminderAt ?? undefined,
      reminderNote: reminderNote?.trim() ? reminderNote.trim() : undefined,
      reminderUrgent: reminderUrgent === true ? true : reminderUrgent === false ? undefined : loan.reminderUrgent,
    }
  })
  const next = { ...data, loans: nextLoans }
  saveData(next)
  return next
}

export function addExpenseBatch(
  data: AppData,
  expenses: (Omit<Expense, 'id' | 'createdAt' | 'pairedExpenseId'> & { createdAt?: string })[],
): AppData {
  if (expenses.length === 0) return data
  const now = new Date().toISOString()
  const ids = expenses.map(() => crypto.randomUUID())
  const newExpenses: Expense[] = expenses.map((expense, index) => {
    let row: Expense = {
      ...expense,
      id: ids[index],
      createdAt: expense.createdAt ?? now,
      billNumber:
        expense.billNumber ??
        (expenses.length > 1 ? ((index === 0 ? 1 : 2) as 1 | 2) : undefined),
      pairedExpenseId: expenses.length > 1 ? ids[1 - index] : undefined,
    }
    if (isPurchaseExpense(row)) {
      row = seedPurchaseCreditPaymentsOnCreate(row)
    }
    return row
  })
  const next = { ...data, expenses: [...newExpenses, ...data.expenses] }
  const supplierName = stripExpenseBillSuffix(expenses[0]?.name?.trim() ?? '')
  const withSupplier = supplierName ? ensureSupplierInData(next, supplierName) : next
  const description = expenses[0]?.description?.trim()
  const withItem =
    supplierName && description
      ? addSupplierItem(withSupplier, supplierName, description)
      : withSupplier
  saveData(withItem)
  return withItem
}

export function setTheme(data: AppData, theme: AppTheme): AppData {
  const next = { ...data, theme }
  saveData(next)
  return next
}

export function setOpeningBankBalance(data: AppData, amount: number): AppData {
  const next = { ...data, openingBankBalance: amount }
  saveData(next)
  return next
}

export function setHomePin(data: AppData, pin: string): AppData {
  const len = data.pinLength === 6 ? 6 : 4
  const next = { ...data, homePin: normalizePin(pin, '0000', len) }
  saveData(next)
  return next
}

export function setPinLength(data: AppData, pinLength: 4 | 6): AppData {
  const len: 4 | 6 = pinLength === 6 ? 6 : 4
  const next: AppData = {
    ...data,
    pinLength: len,
  }
  saveData(next)
  return next
}

export function setAdvanceSalesCountMode(
  data: AppData,
  mode: 'on_bill' | 'on_receive',
): AppData {
  const next: AppData = {
    ...data,
    advanceSalesCountMode: mode === 'on_receive' ? 'on_receive' : 'on_bill',
  }
  saveData(next)
  return next
}

/** Toggle whether a received advance counts toward Sales when collected. */
export function setCustomerAdvanceCountInSales(
  data: AppData,
  entryId: string,
  countInSalesOnReceive: boolean,
): AppData {
  const advances = data.customerAdvances ?? []
  const index = advances.findIndex((row) => row.id === entryId && row.kind === 'received')
  if (index < 0) return data
  const current = advances[index]
  if (current.countInSalesOnReceive === countInSalesOnReceive) return data
  const nextAdvances = [...advances]
  nextAdvances[index] = { ...current, countInSalesOnReceive }
  const next = { ...data, customerAdvances: nextAdvances }
  saveData(next)
  return next
}

export function setOpeningBalance(data: AppData, amount: number): AppData {
  const next = { ...data, openingBalance: amount }
  saveData(next)
  return next
}

export function restoreTrashRecord(data: AppData, kind: TrashKind, id: string): AppData {
  const entry = (data.trash ?? []).find((row) => row.kind === kind && row.id === id)
  if (!entry) return data
  let nextBase = clearTrashPurgedKey(data, trashRecordKey(kind, id))

  if (kind === 'expense') {
    const expense = entry.snapshot as Expense
    if (data.expenses.some((row) => row.id === expense.id)) return data
    const next = {
      ...nextBase,
      expenses: [expense, ...data.expenses],
      trash: (data.trash ?? []).filter((row) => !(row.kind === kind && row.id === id)),
    }
    saveData(next, { cloudImmediate: true })
    return next
  }

  if (kind === 'loan') {
    const loan = entry.snapshot as Loan
    if ((data.loans ?? []).some((row) => row.id === loan.id)) return data
    const next = {
      ...nextBase,
      loans: [loan, ...(data.loans ?? [])],
      trash: (data.trash ?? []).filter((row) => !(row.kind === kind && row.id === id)),
    }
    saveData(next, { cloudImmediate: true })
    return next
  }

  const sale = entry.snapshot as Sale
  const ids = entry.relatedSaleIds?.length ? entry.relatedSaleIds : [sale.id]
  const trashPool = data.trash ?? []
  const restoreRows = ids
    .map(
      (saleId) =>
        trashPool.find((row) => row.kind === 'sale' && row.id === saleId)?.snapshot as
          | Sale
          | undefined,
    )
    .filter((row): row is Sale => !!row)
  const rows = restoreRows.length > 0 ? restoreRows : [sale]
  const existing = new Set(data.sales.map((row) => row.id))
  const fresh = rows.filter((row) => !existing.has(row.id))
  if (fresh.length === 0) return data
  const cleared = ids.reduce(
    (acc, saleId) => clearTrashPurgedKey(acc, trashRecordKey('sale', saleId)),
    nextBase,
  )
  let next: AppData = {
    ...cleared,
    sales: [...fresh, ...data.sales],
    trash: trashPool.filter((row) => !(row.kind === 'sale' && ids.includes(row.id))),
  }
  for (const row of fresh) {
    if ((row.customerAdvanceApplied ?? 0) > 0) {
      next = applyCustomerAdvanceLedgerForSale(next, row)
    }
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function purgeTrashRecord(data: AppData, kind: TrashKind, id: string): AppData {
  const entry = (data.trash ?? []).find((row) => row.kind === kind && row.id === id)
  if (!entry) return data
  const purgeKeys = [trashRecordKey(kind, id)]
  if (kind === 'sale' && entry.relatedSaleIds?.length) {
    for (const saleId of entry.relatedSaleIds) purgeKeys.push(trashRecordKey('sale', saleId))
  }
  let trash = (data.trash ?? []).filter((row) => !(row.kind === kind && row.id === id))
  if (kind === 'sale' && entry.relatedSaleIds?.length) {
    trash = trash.filter(
      (row) => !(row.kind === 'sale' && entry.relatedSaleIds!.includes(row.id)),
    )
  }
  const next = markTrashPurged({ ...data, trash }, purgeKeys)
  saveData(next, { cloudImmediate: true })
  return next
}

export function emptyTrash(data: AppData): AppData {
  if (!(data.trash ?? []).length) return data
  const purgeKeys = (data.trash ?? []).map((row) => trashRecordKey(row.kind, row.id))
  const next = markTrashPurged({ ...data, trash: [] }, purgeKeys)
  saveData(next, { cloudImmediate: true })
  return next
}

/**
 * Remove a pending credit/cheque anchor row after balance moved to linked legs.
 * Unlike deleteSale, does not cascade-delete children — they become standalone pending bills.
 */
function removePendingBalanceAnchor(data: AppData, anchorId: string): AppData {
  const anchor = data.sales.find((s) => s.id === anchorId)
  if (!anchor) return data

  const now = new Date().toISOString()
  let trashed = pushTrash(data, {
    id: anchor.id,
    kind: 'sale',
    deletedAt: now,
    label: getSaleCustomerName(anchor, data.sales) || 'Bill',
    amount: anchor.originalBillAmount ?? anchor.billAmount,
    snapshot: anchor,
  })

  return {
    ...trashed,
    sales: data.sales
      .filter((s) => s.id !== anchorId)
      .map((s) =>
        s.parentSplitId === anchorId
          ? { ...s, parentSplitId: undefined, updatedAt: now }
          : s,
      ),
  }
}

export function deleteSale(
  data: AppData,
  id: string,
  relatedSaleIds?: string[],
): AppData {
  const idsToRemove = new Set<string>()

  function addSaleTree(saleId: string) {
    if (!saleId || saleId.startsWith('split-group-')) return
    const sale = data.sales.find((s) => s.id === saleId)
    if (!sale || idsToRemove.has(saleId)) return
    idsToRemove.add(saleId)
    for (const child of data.sales) {
      if (child.parentSplitId !== saleId) continue
      // Utilities Counter pending is independent of the created bill document.
      if (
        child.source === 'utilities' &&
        (child.utilityDocKind === 'pending_balance' || child.status === 'pending')
      ) {
        continue
      }
      addSaleTree(child.id)
    }
  }

  if (relatedSaleIds?.length) {
    for (const saleId of relatedSaleIds) addSaleTree(saleId)
  } else {
    addSaleTree(id)
  }

  // Orphan split children share a parentSplitId with no parent sale — remove the whole group.
  for (const saleId of [...idsToRemove]) {
    const sale = data.sales.find((s) => s.id === saleId)
    const parentId = sale?.parentSplitId
    if (!parentId || data.sales.some((s) => s.id === parentId)) continue
    // Do not auto-remove Utilities pending when its created parent was already deleted.
    if (
      sale?.source === 'utilities' &&
      (sale.utilityDocKind === 'pending_balance' || sale.status === 'pending')
    ) {
      continue
    }
    for (const sibling of data.sales) {
      if (sibling.parentSplitId === parentId) addSaleTree(sibling.id)
    }
  }

  if (idsToRemove.size === 0) return data

  let trashed = data
  for (const saleId of idsToRemove) {
    const sale = data.sales.find((s) => s.id === saleId)
    if (!sale) continue
    trashed = pushTrash(trashed, {
      id: sale.id,
      kind: 'sale',
      deletedAt: new Date().toISOString(),
      label:
        sale.source === 'utilities' &&
        (sale.utilityDocKind === 'pending_balance' ||
          (sale.status === 'pending' && Boolean(sale.parentSplitId)))
          ? `Pending · ${getSaleCustomerName(sale, data.sales) || 'Bill'} · Counter`
          : sale.source === 'utilities' && sale.utilityDocKind === 'created'
            ? `Bill created · ${sale.utilityBillNo != null ? `#${sale.utilityBillNo} · ` : ''}${getSaleCustomerName(sale, data.sales) || 'Bill'}`.trim()
            : getSaleCustomerName(sale, data.sales) || 'Bill',
      amount: sale.originalBillAmount ?? sale.billAmount,
      snapshot: sale,
      relatedSaleIds: relatedSaleIds?.length ? relatedSaleIds : undefined,
    })
  }

  // Detach Utilities pending rows when their created parent is removed (pending stays collectable).
  let sales = data.sales.map((row) =>
    row.parentSplitId && idsToRemove.has(row.parentSplitId) && !idsToRemove.has(row.id)
      ? { ...row, parentSplitId: undefined }
      : row,
  )
  sales = sales.filter((s) => !idsToRemove.has(s.id))

  const next = removeCustomerAdvanceAppliedForSales(
    { ...trashed, sales },
    idsToRemove,
  )
  saveData(next, { cloudImmediate: true })
  return next
}

export function deleteExpense(data: AppData, id: string): AppData {
  const expense = data.expenses.find((e) => e.id === id)
  if (!expense) return data

  const idsToRemove = new Set<string>([id])
  if (expense.pairedExpenseId) idsToRemove.add(expense.pairedExpenseId)
  for (const row of data.expenses) {
    if (row.pairedExpenseId === id) idsToRemove.add(row.id)
  }

  let trashed = data
  for (const expenseId of idsToRemove) {
    const row = data.expenses.find((e) => e.id === expenseId)
    if (!row) continue
    trashed = pushTrash(trashed, {
      id: row.id,
      kind: 'expense',
      deletedAt: new Date().toISOString(),
      label: isPurchaseExpense(row)
        ? stripExpenseBillSuffix(row.name)
        : row.name.trim() || 'Expense',
      amount: row.amount,
      snapshot: row,
    })
  }

  const next = {
    ...trashed,
    expenses: data.expenses.filter((e) => !idsToRemove.has(e.id)),
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function deleteLoan(data: AppData, id: string): AppData {
  const loan = (data.loans ?? []).find((entry) => entry.id === id)
  if (!loan) return data
  const trashed = pushTrash(data, {
    id: loan.id,
    kind: 'loan',
    deletedAt: new Date().toISOString(),
    label: loan.personName.trim() || 'Loan',
    amount: loan.amount,
    snapshot: loan,
  })
  const next = {
    ...trashed,
    loans: (data.loans ?? []).filter((entry) => entry.id !== id),
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function ensureStaffMember(
  data: AppData,
  name: string,
  monthlySalary = 0,
): { data: AppData; staffId: string | null } {
  const key = name.trim().toLowerCase()
  if (!key) return { data, staffId: null }
  const existing = (data.staff ?? []).find((member) => member.name.trim().toLowerCase() === key)
  if (existing) return { data, staffId: existing.id }
  const next = addStaffMember(data, { name: name.trim(), monthlySalary, linkExisting: true })
  if (next === data) return { data, staffId: null }
  const created = (next.staff ?? []).find((member) => member.name.trim().toLowerCase() === key)
  return { data: next, staffId: created?.id ?? null }
}

export function addExpenseWithOptionalStaff(
  data: AppData,
  expense: Omit<Expense, 'id' | 'createdAt'>,
  options?: {
    staffId?: string
    staffSalaryMonth?: string
    staffSalaryLink?: boolean
    /** Portion counted on the salary month. Omit to count the full payment. */
    staffSalaryCredit?: number
    createStaffIfMissing?: boolean
  },
): { data: AppData; ok: boolean } {
  let next = data
  let staffId = options?.staffId
  const linkSalary = options?.staffSalaryLink === true

  if (!staffId) {
    const key = expense.name.trim().toLowerCase()
    const existing = (next.staff ?? []).find((member) => member.name.trim().toLowerCase() === key)
    if (existing) staffId = existing.id
  }

  if (linkSalary) {
    if (!staffId) {
      if (options?.createStaffIfMissing) {
        const ensured = ensureStaffMember(next, expense.name, 0)
        next = ensured.data
        staffId = ensured.staffId ?? undefined
      }
    }
    if (!staffId) return { data, ok: false }
    const credit =
      options?.staffSalaryCredit != null && Number.isFinite(options.staffSalaryCredit)
        ? Math.min(Math.max(0, expense.amount), Math.max(0, options.staffSalaryCredit))
        : undefined
    const newExpense: Expense = {
      ...expense,
      staffId,
      staffSalaryMonth: options?.staffSalaryMonth,
      staffSalaryLink: true,
      staffSalaryCredit:
        credit != null && credit + 0.01 < expense.amount ? Math.round(credit * 100) / 100 : undefined,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    }
    next = { ...next, expenses: [newExpense, ...next.expenses] }
    saveData(next, { cloudImmediate: true })
    return { data: next, ok: true }
  }

  next = addExpense(next, {
    ...expense,
    staffId: staffId || undefined,
    staffSalaryMonth: options?.staffSalaryLink === true ? options?.staffSalaryMonth : undefined,
    staffSalaryLink: options?.staffSalaryLink,
  })
  return { data: next, ok: true }
}

export function linkExistingExpensesToStaff(
  data: AppData,
  staffId: string,
  staffName: string,
): AppData {
  const key = staffName.trim().toLowerCase()
  if (!key) return data
  let changed = false
  const expenses = data.expenses.map((expense) => {
    if (!isStaffLinkableExpense(expense)) return expense
    if (expense.staffId) return expense
    if (expense.staffSalaryLink === false) return expense
    if (expense.name.trim().toLowerCase() !== key) return expense
    changed = true
    return {
      ...expense,
      staffId,
    }
  })
  if (!changed) return data
  const next = { ...data, expenses }
  saveData(next, { cloudImmediate: true })
  return next
}

export function addStaffMember(
  data: AppData,
  input: {
    name: string
    monthlySalary: number
    linkExisting?: boolean
    commissionPercent?: number
    isSalesStaff?: boolean
  },
): AppData {
  const name = input.name.trim()
  if (!name) return data
  const exists = (data.staff ?? []).some((member) => member.name.trim().toLowerCase() === name.toLowerCase())
  if (exists) return data
  const commissionPercent =
    input.commissionPercent !== undefined
      ? Math.max(0, Math.min(100, input.commissionPercent))
      : 0
  const member: StaffMember = {
    id: crypto.randomUUID(),
    name,
    monthlySalary: Math.max(0, input.monthlySalary),
    commissionPercent,
    active: true,
    isSalesStaff: input.isSalesStaff === true ? true : undefined,
    createdAt: new Date().toISOString(),
  }
  let next: AppData = { ...data, staff: [member, ...(data.staff ?? [])] }
  if (input.linkExisting !== false) {
    next = linkExistingExpensesToStaff(next, member.id, member.name)
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function updateStaffMember(
  data: AppData,
  id: string,
  updates: {
    name?: string
    monthlySalary?: number
    salaryDaysPerMonth?: number
    commissionPercent?: number
    active?: boolean
    isSalesStaff?: boolean
  },
): AppData {
  const current = (data.staff ?? []).find((member) => member.id === id)
  if (!current) return data
  const nextName = updates.name !== undefined ? updates.name.trim() : current.name
  if (!nextName) return data
  const nextSalary =
    updates.monthlySalary !== undefined ? Math.max(0, updates.monthlySalary) : current.monthlySalary
  const nextDays =
    updates.salaryDaysPerMonth !== undefined
      ? resolveStaffSalaryDays(updates.salaryDaysPerMonth)
      : resolveStaffSalaryDays(current.salaryDaysPerMonth)
  const nextCommission =
    updates.commissionPercent !== undefined
      ? Math.max(0, Math.min(100, updates.commissionPercent))
      : current.commissionPercent
  const nextActive = updates.active !== undefined ? updates.active : current.active !== false
  const nextInactiveAt =
    updates.active === true
      ? undefined
      : updates.active === false
        ? current.inactiveAt ?? new Date().toISOString()
        : current.inactiveAt
  const nextIsSalesStaff =
    updates.isSalesStaff !== undefined
      ? updates.isSalesStaff
        ? true
        : undefined
      : current.isSalesStaff
        ? true
        : undefined
  const nextStaff = (data.staff ?? []).map((member) =>
    member.id === id
      ? {
          ...member,
          name: nextName,
          monthlySalary: nextSalary,
          salaryDaysPerMonth: nextDays,
          commissionPercent: nextCommission,
          active: nextActive,
          inactiveAt: nextActive ? undefined : nextInactiveAt,
          isSalesStaff: nextIsSalesStaff,
        }
      : member,
  )
  let next: AppData = { ...data, staff: nextStaff }
  if (nextName.toLowerCase() !== current.name.trim().toLowerCase()) {
    next = linkExistingExpensesToStaff(next, id, nextName)
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function updateStaffCommissionDefaultPercent(data: AppData, percent: number): AppData {
  const next = {
    ...data,
    staffCommissionDefaultPercent: Math.max(0, Math.min(100, percent)),
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function updateStaffBonusMonthSettings(
  data: AppData,
  monthKey: string,
  updates: {
    collectedRounded?: number | null
    poolPercent?: number | null
    parts?: StaffBonusPart[] | null
    remainderMembers?: StaffBonusMemberShare[] | null
    plan?: StaffBonusMonthSettings | null
  },
): AppData {
  if ('plan' in updates) {
    const nextSettings = { ...(data.staffBonusMonthSettings ?? {}) }
    if (!updates.plan || Object.keys(updates.plan).length === 0) {
      delete nextSettings[monthKey]
    } else {
      nextSettings[monthKey] = updates.plan
    }
    const next: AppData = {
      ...data,
      staffBonusMonthSettings: Object.keys(nextSettings).length > 0 ? nextSettings : undefined,
    }
    saveData(next, { cloudImmediate: true })
    return next
  }

  const current = data.staffBonusMonthSettings?.[monthKey] ?? {}
  const nextEntry: StaffBonusMonthSettings = { ...current }

  if ('collectedRounded' in updates) {
    if (updates.collectedRounded === undefined || updates.collectedRounded === null) {
      delete nextEntry.collectedRounded
    } else {
      nextEntry.collectedRounded = Math.max(0, Number(updates.collectedRounded) || 0)
    }
  }
  if ('poolPercent' in updates) {
    if (updates.poolPercent === undefined || updates.poolPercent === null) {
      delete nextEntry.poolPercent
    } else {
      nextEntry.poolPercent = Math.max(0, Math.min(100, Number(updates.poolPercent) || 0))
    }
  }
  if ('parts' in updates) {
    if (!updates.parts || updates.parts.length === 0) {
      delete nextEntry.parts
    } else {
      nextEntry.parts = updates.parts
    }
  }
  if ('remainderMembers' in updates) {
    if (!updates.remainderMembers || updates.remainderMembers.length === 0) {
      delete nextEntry.remainderMembers
    } else {
      nextEntry.remainderMembers = updates.remainderMembers
    }
  }

  const nextSettings = { ...(data.staffBonusMonthSettings ?? {}) }
  if (Object.keys(nextEntry).length === 0) {
    delete nextSettings[monthKey]
  } else {
    nextSettings[monthKey] = nextEntry
  }

  const next: AppData = {
    ...data,
    staffBonusMonthSettings: Object.keys(nextSettings).length > 0 ? nextSettings : undefined,
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function updateExpenseStaffSalaryMonth(
  data: AppData,
  expenseId: string,
  staffSalaryMonth: string,
): AppData {
  const existing = data.expenses.find((expense) => expense.id === expenseId)
  if (!existing?.staffId) return data
  const next = {
    ...data,
    expenses: data.expenses.map((expense) =>
      expense.id === expenseId
        ? {
            ...expense,
            staffSalaryMonth,
            staffSalaryLink: true,
          }
        : expense,
    ),
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function unlinkExpenseFromStaff(data: AppData, expenseId: string): AppData {
  const existing = data.expenses.find((expense) => expense.id === expenseId)
  if (!existing?.staffId) return data
  const next = {
    ...data,
    expenses: data.expenses.map((expense) =>
      expense.id === expenseId
        ? {
            ...expense,
            staffSalaryMonth: undefined,
            staffSalaryLink: false,
          }
        : expense,
    ),
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function deleteStaffMember(data: AppData, id: string): AppData {
  if (!(data.staff ?? []).some((member) => member.id === id)) return data
  const expenses = data.expenses.map((expense) =>
    expense.staffId === id
      ? {
          ...expense,
          staffId: undefined,
          staffSalaryMonth: undefined,
          staffSalaryLink: undefined,
        }
      : expense,
  )
  const next = {
    ...data,
    staff: (data.staff ?? []).filter((member) => member.id !== id),
    staffLeaves: (data.staffLeaves ?? []).filter((leave) => leave.staffId !== id),
    staffSalaryAdvances: (data.staffSalaryAdvances ?? []).filter((row) => row.staffId !== id),
    expenses,
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function applyStaffSalaryAdvance(
  data: AppData,
  input: { staffId: string; fromMonth: SalaryMonthKey; amount?: number },
): { data: AppData; ok: boolean; error?: string } {
  const summary = getStaffMonthSummary(data, input.staffId, input.fromMonth)
  if (!summary) return { data, ok: false, error: 'Staff not found.' }
  const commission = getStaffCommissionSummary(data, input.staffId, input.fromMonth)
  const allocation = getStaffPayoutAllocation(summary, commission)
  if (!allocation.canApplyToNextMonth || allocation.overpaidAmount <= 0) {
    return { data, ok: false, error: 'Nothing to apply to next month.' }
  }
  const requested =
    input.amount != null && Number.isFinite(input.amount) && input.amount > 0
      ? input.amount
      : allocation.overpaidAmount
  const amount = Math.round(Math.min(allocation.overpaidAmount, requested) * 100) / 100
  if (!(amount > 0)) {
    return { data, ok: false, error: 'Enter an amount to apply.' }
  }

  const advance: StaffSalaryAdvance = {
    id: crypto.randomUUID(),
    staffId: input.staffId,
    fromMonth: input.fromMonth,
    toMonth: summary.nextMonthKey,
    amount,
    createdAt: new Date().toISOString(),
    kind: 'overpaid',
  }
  const next = {
    ...data,
    staffSalaryAdvances: [advance, ...(data.staffSalaryAdvances ?? [])],
  }
  saveData(next, { cloudImmediate: true })
  return { data: next, ok: true }
}

/** Move part of an unapplied salary balance onto a later month. The rest stays unapplied. */
export function applyUnappliedSalaryBalance(
  data: AppData,
  input: { staffId: string; fromMonth: SalaryMonthKey; toMonth: SalaryMonthKey; amount: number },
): { data: AppData; ok: boolean; error?: string } {
  if (!(data.staff ?? []).some((member) => member.id === input.staffId)) {
    return { data, ok: false, error: 'Staff not found.' }
  }
  const available = getStaffUnappliedSalaryBalance(data, input.staffId)
  if (!(available > 0.01)) {
    return { data, ok: false, error: 'No salary balance left to apply.' }
  }
  const amount = Math.round(Math.min(available, Math.max(0, input.amount)) * 100) / 100
  if (!(amount > 0)) {
    return { data, ok: false, error: 'Enter an amount to apply.' }
  }
  const toMonth = input.toMonth.trim().slice(0, 7)
  const fromMonth = input.fromMonth.trim().slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(toMonth) || !/^\d{4}-\d{2}$/.test(fromMonth)) {
    return { data, ok: false, error: 'Pick a valid month.' }
  }
  const advance: StaffSalaryAdvance = {
    id: crypto.randomUUID(),
    staffId: input.staffId,
    fromMonth,
    toMonth,
    amount,
    createdAt: new Date().toISOString(),
    kind: 'unapplied',
  }
  const next = {
    ...data,
    staffSalaryAdvances: [advance, ...(data.staffSalaryAdvances ?? [])],
  }
  saveData(next, { cloudImmediate: true })
  return { data: next, ok: true }
}

/** One amount from every excess on this month — installments share a single apply. */
export function applyStaffExcessToNextMonth(
  data: AppData,
  input: { staffId: string; fromMonth: SalaryMonthKey; amount: number },
): { data: AppData; ok: boolean; error?: string } {
  const summary = getStaffMonthSummary(data, input.staffId, input.fromMonth)
  if (!summary) return { data, ok: false, error: 'Staff not found.' }
  const incentive = getStaffCommissionSummary(data, input.staffId, input.fromMonth)?.commissionEarned ?? 0
  const excessLeft = getStaffMonthExcessLeft(data, input.staffId, input.fromMonth, incentive)
  if (!(excessLeft > 0.01)) {
    return { data, ok: false, error: 'Nothing to apply to next month.' }
  }
  const requested = Number(input.amount)
  if (!Number.isFinite(requested) || !(requested > 0)) {
    return { data, ok: false, error: 'Enter an amount to apply.' }
  }
  const amount = Math.round(Math.min(excessLeft, requested) * 100) / 100
  const monthUnapplied = getStaffMonthUnappliedLeft(data, input.staffId, input.fromMonth)
  const fromUnapplied = Math.round(Math.min(monthUnapplied, amount) * 100) / 100
  const fromOverpaid = Math.round((amount - fromUnapplied) * 100) / 100
  const createdAt = new Date().toISOString()
  const advances: StaffSalaryAdvance[] = []
  if (fromUnapplied > 0) {
    advances.push({
      id: crypto.randomUUID(),
      staffId: input.staffId,
      fromMonth: input.fromMonth,
      toMonth: summary.nextMonthKey,
      amount: fromUnapplied,
      createdAt,
      kind: 'unapplied',
    })
  }
  if (fromOverpaid > 0) {
    advances.push({
      id: crypto.randomUUID(),
      staffId: input.staffId,
      fromMonth: input.fromMonth,
      toMonth: summary.nextMonthKey,
      amount: fromOverpaid,
      createdAt,
      kind: 'overpaid',
    })
  }
  if (advances.length === 0) {
    return { data, ok: false, error: 'Enter an amount to apply.' }
  }
  const nextData = {
    ...data,
    staffSalaryAdvances: [...advances, ...(data.staffSalaryAdvances ?? [])],
  }
  saveData(nextData, { cloudImmediate: true })
  return { data: nextData, ok: true }
}

/** Drop one carry-forward so that month's extra can be applied again. */
export function removeStaffSalaryAdvance(
  data: AppData,
  advanceId: string,
): { data: AppData; ok: boolean; error?: string } {
  const existing = (data.staffSalaryAdvances ?? []).some((row) => row.id === advanceId)
  if (!existing) return { data, ok: false, error: 'Applied amount not found.' }
  const next = {
    ...data,
    staffSalaryAdvances: (data.staffSalaryAdvances ?? []).filter((row) => row.id !== advanceId),
  }
  saveData(next, { cloudImmediate: true })
  return { data: next, ok: true }
}

export function addStaffLeave(
  data: AppData,
  input: { staffId: string; date: string; type: StaffLeaveType },
): { data: AppData; ok: boolean; error?: string } {
  if (!(data.staff ?? []).some((member) => member.id === input.staffId)) {
    return { data, ok: false, error: 'Staff not found.' }
  }
  const date = input.date.trim().slice(0, 10)
  const error = validateStaffLeaveInput(data, input.staffId, date)
  if (error) return { data, ok: false, error }
  const leave: StaffLeave = {
    id: crypto.randomUUID(),
    staffId: input.staffId,
    date,
    type: normalizeStaffLeaveType(input.type),
    createdAt: new Date().toISOString(),
  }
  const next = { ...data, staffLeaves: [leave, ...(data.staffLeaves ?? [])] }
  saveData(next, { cloudImmediate: true })
  return { data: next, ok: true }
}

export function deleteStaffLeave(data: AppData, leaveId: string): AppData {
  if (!(data.staffLeaves ?? []).some((leave) => leave.id === leaveId)) return data
  const next = {
    ...data,
    staffLeaves: (data.staffLeaves ?? []).filter((leave) => leave.id !== leaveId),
  }
  saveData(next, { cloudImmediate: true })
  return next
}

export function setStaffAttendance(
  data: AppData,
  input: { staffId: string; date: string; type: StaffLeaveType | 'unset' },
): { data: AppData; ok: boolean; error?: string } {
  if (!(data.staff ?? []).some((member) => member.id === input.staffId)) {
    return { data, ok: false, error: 'Staff not found.' }
  }

  const date = input.date.trim().slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { data, ok: false, error: 'Pick a valid date.' }
  }

  const existing = (data.staffLeaves ?? []).find(
    (leave) => leave.staffId === input.staffId && leave.date === date,
  )

  if (input.type === 'unset') {
    if (!existing) return { data, ok: true }
    const next = deleteStaffLeave(data, existing.id)
    return { data: next, ok: true }
  }

  if (input.type === 'present' && !isSundayDate(date)) {
    if (!existing) return { data, ok: true }
    const next = deleteStaffLeave(data, existing.id)
    return { data: next, ok: true }
  }

  if (input.type === 'off' && isSundayDate(date)) {
    if (!existing) return { data, ok: true }
    const next = deleteStaffLeave(data, existing.id)
    return { data: next, ok: true }
  }

  if (input.type === 'not_paid' && !isSundayDate(date)) {
    return { data, ok: false, error: 'Unpaid is only for Sundays.' }
  }

  if (input.type === 'leave' && isSundayDate(date)) {
    return { data, ok: false, error: 'Leave is not marked on Sundays — Sunday is Off by default.' }
  }

  const normalized = normalizeStaffLeaveTypeValue(input.type)
  if (!normalized) {
    return { data, ok: false, error: 'Pick a valid attendance type.' }
  }
  const leaveType = normalized

  if (existing) {
    if (existing.type === leaveType) return { data, ok: true }
    const next = {
      ...data,
      staffLeaves: (data.staffLeaves ?? []).map((leave) =>
        leave.id === existing.id ? { ...leave, type: leaveType } : leave,
      ),
    }
    saveData(next, { cloudImmediate: true })
    return { data: next, ok: true }
  }

  return addStaffLeave(data, { staffId: input.staffId, date, type: leaveType })
}

export function updateSaleCustomerName(
  data: AppData,
  id: string,
  customerName: string,
  relatedSaleIds?: string[],
): AppData {
  const trimmed = customerName.trim()
  const targets = new Set<string>()

  if (data.sales.some((sale) => sale.id === id)) {
    for (const saleId of collectSplitNameTargets(data, id)) targets.add(saleId)
  }

  if (relatedSaleIds) {
    for (const saleId of relatedSaleIds) {
      if (data.sales.some((sale) => sale.id === saleId)) {
        for (const relatedId of collectSplitNameTargets(data, saleId)) {
          targets.add(relatedId)
        }
      }
    }
  }

  if (targets.size === 0) return data

  const next = {
    ...data,
    sales: data.sales.map((s) =>
      targets.has(s.id)
        ? {
            ...s,
            customerName: trimmed || undefined,
          }
        : s,
    ),
  }
  saveData(next)
  return next
}

export function updateSaleStaffId(
  data: AppData,
  id: string,
  staffId: string | null,
  relatedSaleIds?: string[],
): AppData {
  const nextStaffId = staffId?.trim() || undefined
  const targets = new Set<string>()

  if (data.sales.some((sale) => sale.id === id)) {
    for (const saleId of collectSplitNameTargets(data, id)) targets.add(saleId)
  }

  if (relatedSaleIds) {
    for (const saleId of relatedSaleIds) {
      if (data.sales.some((sale) => sale.id === saleId)) {
        for (const relatedId of collectSplitNameTargets(data, saleId)) {
          targets.add(relatedId)
        }
      }
    }
  }

  if (targets.size === 0) return data

  const next = {
    ...data,
    sales: data.sales.map((sale) =>
      targets.has(sale.id)
        ? {
            ...sale,
            staffId: nextStaffId,
          }
        : sale,
    ),
  }
  saveData(next)
  return next
}

export function updatePendingBill(
  data: AppData,
  id: string,
  updates: {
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
    pendingBalanceTransfers?: PendingBalanceTransfer[]
    returns?: SaleReturnEntry[]
    staffId?: string
  },
): AppData {
  const next = {
    ...data,
    sales: data.sales.map((s) => {
      if (s.id !== id || s.status !== 'pending') return s

      const isBalanceBill =
        s.payType === 'credit' ||
        s.payType === 'cheque' ||
        s.pendingPayType === 'credit' ||
        s.pendingPayType === 'cheque' ||
        updates.payType === 'credit' ||
        updates.payType === 'cheque' ||
        (s.paymentEvents?.length ?? 0) > 0
      const priorCollected = isBalanceBill ? salePendingCreditPaidBreakdown(s) : null

      const patched = {
        ...s,
        billAmount: updates.billAmount,
        originalBillAmount:
          updates.originalBillAmount !== undefined
            ? updates.originalBillAmount
            : s.originalBillAmount,
        customerName: updates.customerName ?? s.customerName,
        staffId: updates.staffId !== undefined ? updates.staffId || undefined : s.staffId,
        payType: updates.payType ?? s.payType,
        pendingPayType:
          'pendingPayType' in updates
            ? updates.pendingPayType
            : s.pendingPayType,
        returns: updates.returns !== undefined ? updates.returns : s.returns,
        cashAmount:
          updates.cashAmount !== undefined
            ? updates.cashAmount
            : updates.payType === 'split'
              ? updates.cashAmount
              : updates.payType === 'credit' || s.payType === 'credit' || isBalanceBill
                ? s.cashAmount ?? (priorCollected && priorCollected.cash > 0 ? priorCollected.cash : undefined)
                : undefined,
        bankAmount:
          'bankAmount' in updates
            ? updates.bankAmount
            : updates.payType === 'split'
              ? updates.bankAmount
              : updates.payType === 'credit' || s.payType === 'credit' || isBalanceBill
                ? s.bankAmount ??
                  (priorCollected && priorCollected.bank + priorCollected.cheque > 0
                    ? priorCollected.bank + priorCollected.cheque
                    : undefined)
                : undefined,
        chequeAmount:
          updates.chequeAmount !== undefined
            ? updates.chequeAmount
            : updates.payType === 'split'
              ? updates.chequeAmount
              : updates.payType === 'cheque' ||
                  (updates.payType == null &&
                    (s.payType === 'cheque' || s.pendingPayType === 'cheque'))
                ? // Open cheque face = remaining due only when nothing has been collected yet.
                  priorCollected && priorCollected.total > 0
                  ? s.chequeApproved
                    ? s.chequeAmount
                    : undefined
                  : updates.billAmount
                : updates.payType === 'credit' || s.payType === 'credit'
                  ? s.chequeAmount
                  : undefined,
        creditAmount:
          updates.creditAmount !== undefined
            ? updates.creditAmount
            : updates.payType === 'split'
              ? updates.creditAmount
              : updates.payType === 'credit' ||
                  (updates.payType == null &&
                    (s.payType === 'credit' || s.pendingPayType === 'credit'))
                ? updates.billAmount
                : undefined,
        chequeApproved:
          'chequeApproved' in updates
            ? updates.chequeApproved
            : updates.payType === 'cheque' ||
                (updates.payType == null &&
                  (s.payType === 'cheque' || s.pendingPayType === 'cheque'))
              ? s.chequeApproved
              : updates.payType === 'credit'
                ? undefined
                : s.chequeApproved,
        paidAmount:
          updates.paidAmount !== undefined
            ? updates.paidAmount
            : priorCollected && priorCollected.total > 0
              ? priorCollected.total
              : s.paidAmount,
        ...( 'paymentEvents' in updates
          ? { paymentEvents: updates.paymentEvents }
          : {}),
        ...( 'pendingBalanceReclassifiedAt' in updates
          ? { pendingBalanceReclassifiedAt: updates.pendingBalanceReclassifiedAt }
          : {}),
        ...( 'pendingBalanceReclassifiedFrom' in updates
          ? { pendingBalanceReclassifiedFrom: updates.pendingBalanceReclassifiedFrom }
          : {}),
        ...(updates.pendingBalanceTransfers !== undefined
          ? { pendingBalanceTransfers: updates.pendingBalanceTransfers }
          : {}),
      }

      const patchedCleared =
        updates.paidAmount === 0 && (updates.paymentEvents?.length ?? 0) === 0
          ? {
              ...patched,
              cashAmount: undefined,
              bankAmount: undefined,
              chequeAmount: undefined,
              chequeApproved: undefined,
            }
          : patched

      const financialChanged =
        patchedCleared.billAmount !== s.billAmount ||
        patchedCleared.originalBillAmount !== s.originalBillAmount ||
        patchedCleared.paidAmount !== s.paidAmount ||
        (patchedCleared.cashAmount ?? 0) !== (s.cashAmount ?? 0) ||
        (patchedCleared.bankAmount ?? 0) !== (s.bankAmount ?? 0) ||
        (patchedCleared.chequeAmount ?? 0) !== (s.chequeAmount ?? 0) ||
        (patchedCleared.creditAmount ?? 0) !== (s.creditAmount ?? 0) ||
        patchedCleared.payType !== s.payType ||
        patchedCleared.pendingPayType !== s.pendingPayType ||
        (patchedCleared.paymentEvents?.length ?? 0) !== (s.paymentEvents?.length ?? 0)

      return financialChanged
        ? { ...patchedCleared, updatedAt: new Date().toISOString() }
        : { ...patchedCleared, updatedAt: patchedCleared.updatedAt ?? new Date().toISOString() }
    }),
  }
  const updated = next.sales.find((s) => s.id === id)
  if (
    updated &&
    updated.parentSplitId &&
    isCreditPendingSale(updated)
  ) {
    const synced = syncParentSplitCreditAmount(next, updated, updates.billAmount)
    saveData(synced)
    return synced
  }
  saveData(next)
  return next
}

export function setSaleReminder(
  data: AppData,
  id: string,
  reminderAt: string | null,
  reminderNote?: string | null,
): AppData {
  const sale = data.sales.find((s) => s.id === id)
  if (!sale || sale.status !== 'pending') return data

  const next: AppData = {
    ...data,
    sales: data.sales.map((s) =>
      s.id === id
        ? {
            ...s,
            reminderAt: reminderAt ?? undefined,
            reminderNote: reminderAt ? reminderNote?.trim() || undefined : undefined,
          }
        : s,
    ),
  }
  saveData(next)
  return next
}

export function setCustomerReminder(
  data: AppData,
  customerName: string,
  kind: Extract<BillReminderKind, 'credit' | 'cheque'>,
  reminderAt: string | null,
  reminderNote?: string | null,
): AppData {
  const trimmed = customerName.trim()
  if (!trimmed) return data

  const trimmedNote = reminderNote?.trim() || undefined

  const existing = { ...(data.customerReminders ?? {}) }
  const entry = { ...(existing[trimmed] ?? {}) }
  if (kind === 'credit') {
    if (reminderAt) {
      entry.creditReminderAt = reminderAt
      entry.creditReminderNote = trimmedNote
    } else {
      delete entry.creditReminderAt
      delete entry.creditReminderNote
    }
  } else {
    if (reminderAt) {
      entry.chequeReminderAt = reminderAt
      entry.chequeReminderNote = trimmedNote
    } else {
      delete entry.chequeReminderAt
      delete entry.chequeReminderNote
    }
  }

  if (!entry.creditReminderAt && !entry.chequeReminderAt) delete existing[trimmed]
  else existing[trimmed] = entry

  let next: AppData = {
    ...data,
    customerReminders: Object.keys(existing).length > 0 ? existing : undefined,
  }

  const billIds = new Set(listOpenBillIdsForCustomer(next, trimmed, kind))
  if (billIds.size > 0) {
    next = {
      ...next,
      sales: next.sales.map((s) =>
        billIds.has(s.id)
          ? {
              ...s,
              reminderAt: reminderAt ?? undefined,
              reminderNote: reminderAt ? trimmedNote : undefined,
            }
          : s,
      ),
    }
  }

  saveData(next)
  return next
}

export function setReminderAlertSettings(
  data: AppData,
  settings: ReminderAlertSettings,
): AppData {
  const next: AppData = {
    ...data,
    reminderAlerts: {
      creditDaysBefore: Math.max(0, settings.creditDaysBefore),
      chequeDaysBefore: Math.max(0, settings.chequeDaysBefore),
      loanDaysBefore: Math.max(0, settings.loanDaysBefore),
      alertIntervalDays: Math.max(1, settings.alertIntervalDays),
      notificationShowSeconds: Math.max(0, settings.notificationShowSeconds),
      notificationSoundEnabled: settings.notificationSoundEnabled,
      notificationSoundMode: settings.notificationSoundMode,
      notificationSoundRepeatSeconds: Math.max(5, settings.notificationSoundRepeatSeconds),
    },
  }
  saveData(next)
  return next
}

export function isApprovedChequeSale(sale: Sale): boolean {
  return getApprovedChequeAmount(sale) > 0
}

export function getApprovedChequeAmount(sale: Sale): number {
  const events = (sale.paymentEvents ?? []).filter((event) => !event.cancelled && event.amount > 0)
  const isChequeOrigin =
    sale.payType === 'cheque' ||
    sale.pendingPayType === 'cheque' ||
    sale.chequeApproved === true
  if (events.length > 0 && isChequeOrigin) {
    return events.reduce((sum, event) => {
      const cheque = event.cheque ?? 0
      if (cheque > 0) return sum + cheque
      if ((event.bank ?? 0) > 0 && (event.cash ?? 0) <= 0) {
        return sum + event.amount
      }
      return sum
    }, 0)
  }
  if (sale.chequeApproved && (sale.chequeAmount ?? 0) > 0) {
    return sale.chequeAmount ?? 0
  }
  if (sale.status === 'paid' && sale.payType === 'cheque') {
    return sale.chequeAmount ?? sale.billAmount
  }
  return 0
}

export interface ApprovedChequeEntry {
  /** Unique row id for Settings list. */
  id: string
  saleId: string
  /** Index in sale.paymentEvents; null = legacy whole-sale cheque. */
  eventIndex: number | null
  amount: number
  at: string
  customerName?: string
  openBalance: number
  billTotal: number
  label: string
  partLabel?: string
}

/** One row per approved cheque slice (supports 2–3 partial approvals on one bill). */
export function listApprovedChequeEntries(data: AppData): ApprovedChequeEntry[] {
  const entries: ApprovedChequeEntry[] = []

  for (const sale of data.sales) {
    const isChequeOrigin =
      sale.payType === 'cheque' ||
      sale.pendingPayType === 'cheque' ||
      sale.chequeApproved === true
    if (!isChequeOrigin && sale.payType !== 'split') continue

    const events = sale.paymentEvents ?? []
    const chequeEvents = events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => {
        if (event.cancelled || event.amount <= 0) return false
        const cheque = event.cheque ?? 0
        const bank = event.bank ?? 0
        const cash = event.cash ?? 0
        // Prefer explicit cheque marker; fall back to legacy bank-only approvals.
        if (cheque > 0) return true
        if (!isChequeOrigin) return false
        return bank > 0 && cash <= 0
      })

    const billTotal =
      sale.originalBillAmount ??
      (sale.status === 'pending'
        ? sale.billAmount + saleCollectedAmount(sale)
        : sale.billAmount)
    const openBalance = sale.status === 'pending' ? sale.billAmount : 0
    const name = sale.customerName

    // Credit-origin bills with cheque collections are listed under credit
    // collections so cancel returns the slice to credit, not pending cheque.
    if (sale.pendingPayType === 'credit' || (sale.status === 'pending' && sale.payType === 'credit')) continue

    if (chequeEvents.length > 0 && (isChequeOrigin || sale.payType === 'split')) {
      const listable =
        sale.payType === 'split'
          ? chequeEvents.filter(
              ({ event }) =>
                (event.cheque ?? 0) > 0 ||
                sale.chequeApproved ||
                (sale.chequeAmount ?? 0) > 0,
            )
          : chequeEvents
      listable.forEach(({ event, index }, part) => {
        const ordinal =
          part === 0 ? '1st' : part === 1 ? '2nd' : part === 2 ? '3rd' : `${part + 1}th`
        const sliceAmount =
          (event.cheque ?? 0) > 0 ? event.cheque! : event.amount
        entries.push({
          id: `${sale.id}:${index}`,
          saleId: sale.id,
          eventIndex: index,
          amount: sliceAmount,
          at: event.at,
          customerName: name,
          openBalance,
          billTotal,
          label:
            sale.status === 'pending'
              ? 'Cheque → bank · open'
              : sale.payType === 'split'
                ? 'Split · cheque → bank'
                : 'Cheque → bank',
          partLabel: `${ordinal} cheque`,
        })
      })
      continue
    }

    const amount = getApprovedChequeAmount(sale)
    if (amount <= 0) continue
    entries.push({
      id: sale.id,
      saleId: sale.id,
      eventIndex: null,
      amount,
      at: sale.updatedAt ?? sale.createdAt,
      customerName: name,
      openBalance,
      billTotal,
      label:
        sale.status === 'pending'
          ? 'Cheque → bank · open'
          : sale.payType === 'split'
            ? 'Split · cheque → bank'
            : 'Cheque → bank',
      partLabel: '1st cheque',
    })
  }

  return entries.sort((a, b) => {
    const nameCmp = (a.customerName || '').localeCompare(b.customerName || '', undefined, {
      sensitivity: 'base',
    })
    if (nameCmp !== 0) return nameCmp
    return new Date(a.at).getTime() - new Date(b.at).getTime()
  })
}

export function listApprovedCheques(data: AppData): Sale[] {
  return data.sales
    .filter(isApprovedChequeSale)
    .sort(
      (a, b) =>
        new Date(b.updatedAt ?? b.createdAt).getTime() -
        new Date(a.updatedAt ?? a.createdAt).getTime(),
    )
}

export function listPendingCreditSales(data: AppData): Sale[] {
  return data.sales
    .filter(isPendingCreditSale)
    .sort(
      (a, b) =>
        new Date(b.updatedAt ?? b.createdAt).getTime() -
        new Date(a.updatedAt ?? a.createdAt).getTime(),
    )
}

/** Fully paid bill that originated as customer credit (not cheque). */
export function isPaidCreditOriginSale(sale: Sale): boolean {
  if (sale.status !== 'paid') return false
  if (getApprovedChequeAmount(sale) > 0 && sale.pendingPayType !== 'credit') return false
  return sale.pendingPayType === 'credit' || sale.payType === 'credit'
}

export function listPaidCreditSales(data: AppData): Sale[] {
  return data.sales
    .filter(isPaidCreditOriginSale)
    .sort(
      (a, b) =>
        new Date(b.updatedAt ?? b.createdAt).getTime() -
        new Date(a.updatedAt ?? a.createdAt).getTime(),
    )
}

function collectionOrdinalLabel(index: number): string {
  return index === 0 ? '1st' : index === 1 ? '2nd' : index === 2 ? '3rd' : `${index + 1}th`
}

function collectionEventKind(event: SalePaymentEvent): 'cash' | 'bank' | 'cheque' | 'split' {
  const cash = (event.cash ?? 0) > 0
  const cheque = (event.cheque ?? 0) > 0
  const extraBank = Math.max(0, (event.bank ?? 0) - (event.cheque ?? 0)) > 0
  const modes = [cash, extraBank, cheque].filter(Boolean).length
  if (cheque && !cash && !extraBank) return 'cheque'
  if (cash && !extraBank && !cheque) return 'cash'
  if (extraBank && !cash && !cheque) return 'bank'
  if (modes > 1) return 'split'
  if (cheque) return 'cheque'
  if (cash) return 'cash'
  return 'bank'
}

function collectionPartLabel(kind: 'cash' | 'bank' | 'cheque' | 'split', index: number): string {
  const ordinal = collectionOrdinalLabel(index)
  if (kind === 'cheque') return `${ordinal} cheque`
  if (kind === 'cash') return `${ordinal} cash`
  if (kind === 'bank') return `${ordinal} bank`
  return `${ordinal} payment`
}

export interface CreditCollectionEntry {
  id: string
  saleId: string
  eventIndex: number | null
  amount: number
  at: string
  customerName?: string
  openBalance: number
  billTotal: number
  label: string
  partLabel: string
  kind: 'cash' | 'bank' | 'cheque' | 'split'
}

function isCreditCollectionSale(sale: Sale): boolean {
  return (
    sale.pendingPayType === 'credit' ||
    isPendingCreditSale(sale) ||
    isPaidCreditOriginSale(sale)
  )
}

/** One row per credit collection slice (1st cash / 2nd cheque / …) for Settings. */
export function listCreditCollectionEntries(data: AppData): CreditCollectionEntry[] {
  const entries: CreditCollectionEntry[] = []

  for (const sale of data.sales) {
    if (!isCreditCollectionSale(sale)) continue

    const billTotal =
      sale.originalBillAmount ??
      (sale.status === 'pending'
        ? sale.billAmount + saleCollectedAmount(sale)
        : sale.billAmount)
    const openBalance = sale.status === 'pending' ? sale.billAmount : 0
    const name = sale.customerName
    const events = sale.paymentEvents ?? []
    const active = events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => !event.cancelled && event.amount > 0)

    if (active.length > 0) {
      active.forEach(({ event, index }, part) => {
        const kind = collectionEventKind(event)
        const sliceAmount =
          kind === 'cheque' && (event.cheque ?? 0) > 0 ? event.cheque! : event.amount
        entries.push({
          id: `${sale.id}:${index}`,
          saleId: sale.id,
          eventIndex: index,
          amount: sliceAmount,
          at: event.at,
          customerName: name,
          openBalance,
          billTotal,
          label: sale.status === 'pending' ? 'Credit · collected' : 'Credit · paid',
          partLabel: collectionPartLabel(kind, part),
          kind,
        })
      })
      continue
    }

    const collected = saleCollectedAmount(sale)
    if (collected <= 0) continue
    const kind: CreditCollectionEntry['kind'] =
      (sale.chequeAmount ?? 0) > 0 && sale.chequeApproved
        ? 'cheque'
        : (sale.cashAmount ?? 0) > 0 && (sale.bankAmount ?? 0) <= 0
          ? 'cash'
          : (sale.bankAmount ?? 0) > 0 && (sale.cashAmount ?? 0) <= 0
            ? 'bank'
            : 'split'
    entries.push({
      id: sale.id,
      saleId: sale.id,
      eventIndex: null,
      amount: collected,
      at: sale.updatedAt ?? sale.createdAt,
      customerName: name,
      openBalance,
      billTotal,
      label: sale.status === 'pending' ? 'Credit · collected' : 'Credit · paid',
      partLabel: collectionPartLabel(kind, 0),
      kind,
    })
  }

  return entries.sort((a, b) => {
    const nameCmp = (a.customerName || '').localeCompare(b.customerName || '', undefined, {
      sensitivity: 'base',
    })
    if (nameCmp !== 0) return nameCmp
    return new Date(a.at).getTime() - new Date(b.at).getTime()
  })
}

export function cancelCreditCollectionEntry(
  data: AppData,
  saleId: string,
  eventIndex: number | null,
): AppData {
  const sale = data.sales.find((s) => s.id === saleId)
  if (!sale || !isCreditCollectionSale(sale)) return data

  if (eventIndex != null) {
    return cancelApprovedChequeEntry(data, saleId, eventIndex)
  }

  const events = sale.paymentEvents ?? []
  const active = events
    .map((event, index) => ({ event, index }))
    .filter(({ event }) => !event.cancelled && event.amount > 0)
  if (active.length > 0) {
    return cancelApprovedChequeEntry(data, saleId, active[active.length - 1].index)
  }

  const collected = saleCollectedAmount(sale)
  if (collected <= 0) return data
  const now = new Date().toISOString()
  const billTotal =
    sale.originalBillAmount ??
    (sale.status === 'pending' ? sale.billAmount + collected : sale.billAmount)
  const patched: Sale = {
    ...sale,
    status: 'pending',
    billAmount: billTotal,
    originalBillAmount: billTotal,
    paidAmount: 0,
    cashAmount: undefined,
    bankAmount: undefined,
    chequeAmount: undefined,
    chequeApproved: undefined,
    creditAmount: billTotal,
    payType: 'credit',
    pendingPayType: 'credit',
    paymentEvents: (sale.paymentEvents ?? []).map((event) =>
      event.cancelled ? event : { ...event, cancelled: true, cancelledAt: now },
    ),
    updatedAt: now,
  }
  let next: AppData = {
    ...data,
    sales: data.sales.map((s) => (s.id === saleId ? patched : s)),
  }
  if (patched.parentSplitId) {
    next = syncParentSplitCreditAmount(next, patched, patched.billAmount)
  }
  clearSalePaymentCaches()
  saveData(next)
  return next
}

export function updateCreditCollectionEntryDate(
  data: AppData,
  saleId: string,
  eventIndex: number | null,
  atIso: string,
  options?: { applyToAll?: boolean },
): AppData {
  const sale = data.sales.find((s) => s.id === saleId)
  if (!sale || !isCreditCollectionSale(sale)) return data
  if (Number.isNaN(new Date(atIso).getTime())) return data

  const localDay = isoToDateInputValue(atIso)
  const [y, mo, d] = localDay.split('-').map(Number)
  if (!y || !mo || !d) return data
  const at = new Date(y, mo - 1, d, 12, 0, 0, 0).toISOString()
  const now = new Date().toISOString()
  const applyToAll = options?.applyToAll === true
  const events = [...(sale.paymentEvents ?? [])]

  const isActive = (event: SalePaymentEvent) => !event.cancelled && event.amount > 0

  let patched: Sale
  if (applyToAll) {
    let changed = false
    const nextEvents =
      events.length > 0
        ? events.map((event) => {
            if (!isActive(event)) return event
            if (isoToDateInputValue(event.at) === localDay) return event
            changed = true
            return { ...event, at }
          })
        : events
    if (!changed) {
      if (events.length > 0) return data
      const collected = saleCollectedAmount(sale)
      if (collected <= 0) return data
      patched = {
        ...sale,
        paymentEvents: [
          normalizePaymentEvent({
            at,
            amount: collected,
            cash: sale.cashAmount,
            bank: sale.bankAmount,
            cheque: sale.chequeApproved ? sale.chequeAmount : undefined,
          }),
        ],
        updatedAt: now,
      }
    } else {
      patched = { ...sale, paymentEvents: nextEvents, updatedAt: now }
    }
  } else if (eventIndex != null && events[eventIndex]) {
    const target = events[eventIndex]
    if (!isActive(target)) return data
    if (isoToDateInputValue(target.at) === localDay) return data
    patched = {
      ...sale,
      paymentEvents: events.map((event, index) =>
        index === eventIndex ? { ...event, at } : event,
      ),
      updatedAt: now,
    }
  } else {
    return updateApprovedChequeEntryDate(data, saleId, eventIndex, atIso, options)
  }

  clearSalePaymentCaches()
  const next = {
    ...data,
    sales: data.sales.map((s) => (s.id === saleId ? patched : s)),
  }
  saveData(next)
  return next
}

export function listPendingChequeSales(data: AppData): Sale[] {
  return data.sales
    .filter(isPendingChequeSale)
    .sort(
      (a, b) =>
        new Date(b.updatedAt ?? b.createdAt).getTime() -
        new Date(a.updatedAt ?? a.createdAt).getTime(),
    )
}

/** Clear open customer credit — deletes unpaid bills or finalizes partial collections. */
export function cancelSaleCredit(
  data: AppData,
  id: string,
  relatedSaleIds?: string[],
): AppData {
  const sale = data.sales.find((s) => s.id === id)
  if (!sale || !isPendingCreditSale(sale)) return data

  const collected = saleCollectedAmount(sale)
  if (collected <= 0) {
    let next = deleteSale(data, id, relatedSaleIds)
    if (sale.parentSplitId) {
      next = syncParentSplitCreditAmount(next, sale, 0)
      saveData(next)
    }
    return next
  }

  const cash = sale.cashAmount ?? 0
  const bank = sale.bankAmount ?? 0
  const cheque =
    sale.chequeApproved && (sale.chequeAmount ?? 0) > 0 ? sale.chequeAmount ?? 0 : 0
  const originalBillAmount = sale.originalBillAmount ?? sale.billAmount + collected
  const openCredit = sale.billAmount
  const now = new Date().toISOString()

  const next = collectPendingBill(data, id, {
    billAmount: originalBillAmount,
    originalBillAmount,
    paidAmount: collected,
    changeAmount: 0,
    payType: payTypeFromCollectedTotals(cash, bank, cheque, 'cash'),
    cashAmount: cash || undefined,
    bankAmount: bank || undefined,
    chequeAmount: cheque || undefined,
    chequeApproved: cheque > 0 ? true : undefined,
    customerName: sale.customerName,
  })

  if (openCredit <= 0) return next

  return {
    ...next,
    sales: next.sales.map((s) =>
      s.id === id
        ? {
            ...s,
            creditCancelledAt: now,
            creditCancelledAmount: openCredit,
          }
        : s,
    ),
  }
}

/**
 * Full credit cancel as if nothing was paid:
 * removes the bill and all its credit collections from cash/bank / History.
 */
export function cancelSaleCreditAsUnpaid(
  data: AppData,
  id: string,
  relatedSaleIds?: string[],
): AppData {
  const sale = data.sales.find((s) => s.id === id)
  if (!sale) return data

  const creditInvolved =
    isPendingCreditSale(sale) ||
    isPaidCreditOriginSale(sale) ||
    sale.pendingPayType === 'credit' ||
    sale.payType === 'credit'
  if (!creditInvolved) return data

  return deleteSale(data, id, relatedSaleIds)
}

/** Clear open cheque bill — keeps collections; remaining becomes credit balance (not cheque pending). */
export function cancelSaleCheque(
  data: AppData,
  id: string,
  relatedSaleIds?: string[],
): AppData {
  const sale = data.sales.find((s) => s.id === id)
  if (!sale || !isPendingChequeSale(sale)) return data

  const collected = saleCollectedAmount(sale)
  const remaining = sale.billAmount
  const originalBillAmount = sale.originalBillAmount ?? remaining + collected
  const now = new Date().toISOString()
  const prior = salePendingCreditPaidBreakdown(sale)

  // Nothing collected — same as unpaid credit cancel: remove the bill.
  if (collected <= 0) {
    return deleteSale(data, id, relatedSaleIds)
  }

  // Partial collections kept; open cheque remainder becomes credit balance.
  if (remaining > 0) {
    const next: AppData = {
      ...data,
      sales: data.sales.map((s) =>
        s.id === id
          ? {
              ...s,
              payType: 'credit',
              pendingPayType: 'credit',
              billAmount: remaining,
              originalBillAmount,
              creditAmount: remaining,
              cashAmount: prior.cash > 0 ? prior.cash : undefined,
              bankAmount: prior.bank + prior.cheque > 0 ? prior.bank + prior.cheque : undefined,
              chequeAmount: undefined,
              chequeApproved: undefined,
              paidAmount: collected,
              updatedAt: now,
            }
          : s,
      ),
    }
    saveData(next)
    return next
  }

  // Fully collected already — finalize as paid.
  return collectPendingBill(data, id, {
    billAmount: originalBillAmount,
    originalBillAmount,
    paidAmount: collected,
    changeAmount: 0,
    payType: payTypeFromCollectedTotals(prior.cash, prior.bank, prior.cheque, 'cheque'),
    cashAmount: prior.cash || undefined,
    bankAmount: prior.bank + prior.cheque > 0 ? prior.bank + prior.cheque : undefined,
    chequeAmount: prior.cheque || undefined,
    chequeApproved: prior.cheque > 0 ? true : undefined,
    customerName: sale.customerName,
  })
}

/**
 * Full cheque cancel as if nothing was paid:
 * removes the bill and all its cheque approvals from bank / History.
 */
export function cancelSaleChequeAsUnpaid(
  data: AppData,
  id: string,
  relatedSaleIds?: string[],
): AppData {
  const sale = data.sales.find((s) => s.id === id)
  if (!sale) return data

  const chequeInvolved =
    isPendingChequeSale(sale) ||
    isApprovedChequeSale(sale) ||
    sale.payType === 'cheque' ||
    sale.pendingPayType === 'cheque' ||
    sale.chequeApproved === true ||
    (sale.paymentEvents ?? []).some(
      (event) =>
        !event.cancelled && ((event.cheque ?? 0) > 0 || ((event.bank ?? 0) > 0 && (event.cash ?? 0) <= 0)),
    )
  if (!chequeInvolved) return data

  return deleteSale(data, id, relatedSaleIds)
}

function revertPendingPayTypes(sale: Sale): { payType: PayType; pendingPayType: PayType } {
  if (sale.pendingPayType === 'credit') {
    return { payType: 'credit', pendingPayType: 'credit' }
  }
  return { payType: 'cheque', pendingPayType: 'cheque' }
}

/** After open credit/cheque moved away, close leg as paid when collections remain. */
function settlePendingLegWhenOpenBalanceCleared(
  data: AppData,
  saleId: string,
  transferEvent: PendingBalanceTransfer,
): AppData {
  const sale = data.sales.find((row) => row.id === saleId)
  if (!sale) return data
  const now = new Date().toISOString()
  const withTransfer: Sale = {
    ...sale,
    pendingBalanceTransfers: [...(sale.pendingBalanceTransfers ?? []), transferEvent],
  }
  const settled = syncSaleFieldsFromActiveEvents({ ...withTransfer, billAmount: 0 })
  return {
    ...data,
    sales: data.sales.map((row) =>
      row.id === saleId ? { ...settled, updatedAt: now } : row,
    ),
  }
}

function syncSaleFieldsFromActiveEvents(sale: Sale): Sale {
  const prior = saleActiveCollectedParts(sale)
  const originalBillAmount =
    sale.originalBillAmount ??
    (sale.status === 'pending' ? sale.billAmount + prior.total : sale.billAmount)
  const remaining = Math.max(0, originalBillAmount - prior.total)
  const activeCheque = prior.cheque

  if (remaining <= 0 && prior.total > 0) {
    return {
      ...sale,
      status: 'paid',
      billAmount: originalBillAmount,
      originalBillAmount,
      paidAmount: prior.total,
      cashAmount: prior.cash > 0 ? prior.cash : undefined,
      bankAmount: prior.bank + prior.cheque > 0 ? prior.bank + prior.cheque : undefined,
      chequeAmount: activeCheque > 0 ? activeCheque : undefined,
      chequeApproved: activeCheque > 0 ? true : undefined,
      creditAmount: undefined,
    }
  }

  const keepAsCredit =
    sale.pendingPayType === 'credit' || sale.payType === 'credit'
  return {
    ...sale,
    status: 'pending',
    billAmount: remaining,
    originalBillAmount,
    paidAmount: prior.total,
    cashAmount: prior.cash > 0 ? prior.cash : undefined,
    bankAmount: prior.bank + prior.cheque > 0 ? prior.bank + prior.cheque : undefined,
    // chequeAmount = still-approved cheque total only — never the open balance.
    chequeAmount: activeCheque > 0 ? activeCheque : undefined,
    chequeApproved: activeCheque > 0 ? true : undefined,
    creditAmount: keepAsCredit ? remaining : undefined,
    payType: keepAsCredit ? 'credit' : 'cheque',
    pendingPayType: keepAsCredit ? 'credit' : 'cheque',
  }
}

/** Cancel one approved cheque slice (or whole legacy cheque) and reopen that amount as balance. */
export function cancelApprovedChequeEntry(
  data: AppData,
  saleId: string,
  eventIndex: number | null,
): AppData {
  const sale = data.sales.find((s) => s.id === saleId)
  if (!sale) return data
  const now = new Date().toISOString()

  if (eventIndex != null && sale.paymentEvents && sale.paymentEvents[eventIndex]) {
    const target = sale.paymentEvents[eventIndex]
    if (target.cancelled || target.amount <= 0) return data

    const events = sale.paymentEvents.map((event, index) =>
      index === eventIndex
        ? { ...event, cancelled: true, cancelledAt: now }
        : event,
    )

    const priorBefore = saleActiveCollectedParts(sale)
    const originalBillAmount =
      sale.originalBillAmount ??
      (sale.status === 'pending'
        ? sale.billAmount + priorBefore.total
        : sale.billAmount)

    const keepAsCredit = sale.pendingPayType === 'credit' || sale.payType === 'credit'
    let patched: Sale = {
      ...sale,
      paymentEvents: events,
      originalBillAmount,
      updatedAt: now,
      // Credit-origin collections return to open credit. Cheque-origin slices
      // reopen as pending cheque so they can be re-approved later.
      payType: keepAsCredit ? 'credit' : 'cheque',
      pendingPayType: keepAsCredit ? 'credit' : 'cheque',
    }
    patched = syncSaleFieldsFromActiveEvents(patched)

    let next: AppData = {
      ...data,
      sales: data.sales.map((s) => (s.id === saleId ? patched : s)),
    }
    if (keepAsCredit && patched.parentSplitId) {
      next = syncParentSplitCreditAmount(
        next,
        patched,
        patched.status === 'pending' ? patched.billAmount : 0,
      )
    }
    clearSalePaymentCaches()
    saveData(next)
    return next
  }

  return cancelApprovedCheque(data, saleId)
}

/**
 * Move one approved cheque slice (or every active slice) to a different calendar day.
 * Updates paymentEvents[].at so History / Today Sales / bank activity all use the new date.
 */
export function updateApprovedChequeEntryDate(
  data: AppData,
  saleId: string,
  eventIndex: number | null,
  atIso: string,
  options?: { applyToAll?: boolean },
): AppData {
  const sale = data.sales.find((s) => s.id === saleId)
  if (!sale) return data
  if (Number.isNaN(new Date(atIso).getTime())) return data

  // Normalize to local noon so the calendar day is stable across timezones.
  const localDay = isoToDateInputValue(atIso)
  const [y, mo, d] = localDay.split('-').map(Number)
  if (!y || !mo || !d) return data
  const at = new Date(y, mo - 1, d, 12, 0, 0, 0).toISOString()
  const now = new Date().toISOString()
  const applyToAll = options?.applyToAll === true

  const isChequeEvent = (event: SalePaymentEvent) =>
    !event.cancelled &&
    event.amount > 0 &&
    ((event.cheque ?? 0) > 0 ||
      (((event.bank ?? 0) > 0 || (event.cheque ?? 0) > 0) && (event.cash ?? 0) <= 0))

  let patched: Sale
  const events = [...(sale.paymentEvents ?? [])]

  if (applyToAll) {
    let changed = false
    const nextEvents = events.map((event) => {
      if (!isChequeEvent(event)) return event
      if (isoToDateInputValue(event.at) === localDay) return event
      changed = true
      return { ...event, at }
    })
    if (!changed) {
      if (events.length > 0) return data
      const amount = getApprovedChequeAmount(sale)
      if (amount <= 0) return data
      patched = {
        ...sale,
        paymentEvents: [
          normalizePaymentEvent({
            at,
            amount,
            bank: amount,
            cheque: amount,
          }),
        ],
        chequeApproved: true,
        updatedAt: now,
      }
    } else {
      patched = { ...sale, paymentEvents: nextEvents, updatedAt: now }
    }
  } else if (eventIndex != null && events[eventIndex]) {
    const target = events[eventIndex]
    if (target.cancelled || target.amount <= 0) return data
    if (isoToDateInputValue(target.at) === localDay) return data
    patched = {
      ...sale,
      paymentEvents: events.map((event, index) =>
        index === eventIndex ? { ...event, at } : event,
      ),
      updatedAt: now,
    }
  } else {
    const amount = getApprovedChequeAmount(sale)
    if (amount <= 0) return data

    const chequeIndexes = events
      .map((event, index) => ({ event, index }))
      .filter(({ event }) => isChequeEvent(event))

    if (chequeIndexes.length >= 1) {
      // No index: move every active cheque slice (safer than updating only one).
      let changed = false
      const nextEvents = events.map((event) => {
        if (!isChequeEvent(event)) return event
        if (isoToDateInputValue(event.at) === localDay) return event
        changed = true
        return { ...event, at }
      })
      if (!changed) return data
      patched = { ...sale, paymentEvents: nextEvents, updatedAt: now }
    } else {
      const created = normalizePaymentEvent({
        at,
        amount,
        bank: amount,
        cheque: amount,
      })
      patched = {
        ...sale,
        paymentEvents: [...events, created],
        chequeApproved: true,
        updatedAt: now,
      }
    }
  }

  clearSalePaymentCaches()
  const next = {
    ...data,
    sales: data.sales.map((s) => (s.id === saleId ? patched : s)),
  }
  saveData(next)
  return next
}

export function cancelApprovedCheque(data: AppData, id: string): AppData {
  const sale = data.sales.find((s) => s.id === id)
  if (!sale || !isApprovedChequeSale(sale)) return data

  const now = new Date().toISOString()
  const chequeAmt = getApprovedChequeAmount(sale)
  if (chequeAmt <= 0) return data

  // Prefer cancelling via payment events when multiple approvals exist.
  const events = sale.paymentEvents ?? []
  const activeChequeIndexes = events
    .map((event, index) => ({ event, index }))
    .filter(
      ({ event }) =>
        !event.cancelled &&
        event.amount > 0 &&
        ((event.bank ?? 0) > 0 || (event.cheque ?? 0) > 0) &&
        (event.cash ?? 0) <= 0,
    )
  if (activeChequeIndexes.length > 0) {
    // Cancel the latest approval slice first (Settings row without index).
    const latest = activeChequeIndexes[activeChequeIndexes.length - 1]
    return cancelApprovedChequeEntry(data, id, latest.index)
  }

  if (sale.status === 'pending' && sale.chequeApproved) {
    const cash = sale.cashAmount ?? 0
    const bank = Math.max(0, (sale.bankAmount ?? 0) - chequeAmt)
    const totalPaid = cash + bank
    let next: AppData = {
      ...data,
      sales: data.sales.map((s) =>
        s.id === id
          ? {
              ...s,
              chequeAmount: undefined,
              chequeApproved: undefined,
              bankAmount: bank > 0 ? bank : undefined,
              paidAmount: totalPaid,
              billAmount: s.billAmount + chequeAmt,
              updatedAt: now,
            }
          : s,
      ),
    }
    const updated = next.sales.find((s) => s.id === id)
    if (updated?.parentSplitId && isPendingCreditSale(updated)) {
      next = syncParentSplitCreditAmount(next, updated, updated.billAmount)
    }
    saveData(next)
    return next
  }

  if (sale.payType === 'split') {
    const bankOnly = Math.max(0, (sale.bankAmount ?? 0) - chequeAmt)
    const pendingCheque: Sale = {
      id: crypto.randomUUID(),
      billAmount: chequeAmt,
      originalBillAmount: sale.originalBillAmount ?? sale.billAmount,
      paidAmount: 0,
      changeAmount: 0,
      payType: 'cheque',
      pendingPayType: 'cheque',
      parentSplitId: sale.id,
      customerName: sale.customerName,
      status: 'pending',
      createdAt: sale.createdAt,
      updatedAt: now,
    }

    const next = {
      ...data,
      sales: [
        pendingCheque,
        ...data.sales.map((s) =>
          s.id === id
            ? {
                ...s,
                bankAmount: bankOnly > 0 ? bankOnly : undefined,
                chequeAmount: undefined,
                chequeApproved: undefined,
                updatedAt: now,
              }
            : s,
        ),
      ],
    }
    saveData(next)
    return next
  }

  const revert = revertPendingPayTypes(sale)
  const priorCollected = saleCollectedAmount(sale) - chequeAmt
  const originalBillAmount = sale.originalBillAmount ?? sale.billAmount
  const reopenDue = Math.max(0, originalBillAmount - Math.max(0, priorCollected))
  const next = {
    ...data,
    sales: data.sales.map((s) =>
      s.id === id
        ? {
            ...s,
            status: 'pending' as const,
            payType: revert.payType,
            pendingPayType: revert.pendingPayType,
            billAmount: reopenDue > 0 ? reopenDue : chequeAmt,
            originalBillAmount,
            paidAmount: Math.max(0, priorCollected),
            changeAmount: 0,
            chequeApproved: undefined,
            bankAmount: undefined,
            cashAmount: undefined,
            chequeAmount: revert.payType === 'cheque' ? (reopenDue > 0 ? reopenDue : chequeAmt) : undefined,
            creditAmount: revert.pendingPayType === 'credit' ? (reopenDue > 0 ? reopenDue : chequeAmt) : undefined,
            paymentEvents: (s.paymentEvents ?? []).map((event) =>
              !event.cancelled &&
              ((event.bank ?? 0) > 0 || (event.cheque ?? 0) > 0) &&
              (event.cash ?? 0) <= 0
                ? { ...event, cancelled: true, cancelledAt: now }
                : event,
            ),
            updatedAt: now,
          }
        : s,
    ),
  }
  saveData(next)
  return next
}

/** Record a partial collection against a pending credit sale — keeps balance open. */
function payTypeFromCollectedTotals(
  cash: number,
  bank: number,
  cheque: number,
  fallback: PayType,
): PayType {
  const modes = [cash > 0, bank > 0, cheque > 0].filter(Boolean).length
  if (modes > 1) return 'split'
  if (cash > 0) return 'cash'
  if (bank > 0) return 'bank'
  if (cheque > 0) return 'cheque'
  return fallback
}

function syncParentSplitCreditAmount(
  data: AppData,
  creditSale: Sale,
  remainingCredit: number,
): AppData {
  if (!creditSale.parentSplitId) return data

  const now = new Date().toISOString()
  return {
    ...data,
    sales: data.sales.map((s) =>
      s.id === creditSale.parentSplitId
        ? {
            ...s,
            creditAmount: remainingCredit > 0 ? remainingCredit : undefined,
            updatedAt: now,
          }
        : s,
    ),
  }
}

function balanceLinkIdForSale(sale: Sale): string {
  return sale.parentSplitId ?? sale.id
}

function consolidatePendingLegs(
  data: AppData,
  linkParentId: string,
  kind: 'cheque' | 'credit',
  excludeId: string,
): { data: AppData; keeper: Sale | undefined; priorTotal: number } {
  const pred = kind === 'cheque' ? isPendingChequeSale : isPendingCreditSale
  const legs = data.sales.filter(
    (sale) =>
      sale.status === 'pending' &&
      pred(sale) &&
      sale.id !== excludeId &&
      (sale.parentSplitId === linkParentId || sale.id === linkParentId),
  )
  if (legs.length === 0) {
    return { data, keeper: undefined, priorTotal: 0 }
  }
  const priorTotal = legs.reduce((sum, leg) => sum + salePendingLegAmount(leg), 0)
  const keeper = legs.reduce((best, row) =>
    salePendingLegAmount(row) >= salePendingLegAmount(best) ? row : best,
  )
  let next = data
  const dropIds = new Set(legs.filter((leg) => leg.id !== keeper.id).map((leg) => leg.id))
  if (dropIds.size > 0) {
    next = { ...next, sales: next.sales.filter((sale) => !dropIds.has(sale.id)) }
  }
  const refreshed = next.sales.find((sale) => sale.id === keeper.id)
  return { data: next, keeper: refreshed, priorTotal }
}

/** Atomically move open credit → cheque pending (cumulative on one cheque leg). */
export function transferPendingCreditToCheque(
  data: AppData,
  creditSaleId: string,
  amount: number,
  customerName?: string,
): AppData {
  const creditSale = data.sales.find(
    (sale) => sale.id === creditSaleId && sale.status === 'pending',
  )
  if (!creditSale || amount <= 0 || !isPendingCreditSale(creditSale)) return data

  const due = saleCreditBalanceDue(creditSale, data.sales)
  const transfer = Math.min(amount, due)
  if (transfer <= 0) return data

  const now = new Date().toISOString()
  const gross = creditSale.originalBillAmount ?? saleGrossBillAmount(creditSale)
  const linkParentId = balanceLinkIdForSale(creditSale)
  const transferEvent: PendingBalanceTransfer = {
    at: now,
    amount: transfer,
    direction: 'credit_to_cheque',
  }

  let next = data
  const consolidated = consolidatePendingLegs(next, linkParentId, 'cheque', creditSaleId)
  next = consolidated.data
  const totalCheque = Math.round((consolidated.priorTotal + transfer) * 100) / 100
  const name = customerName?.trim() || creditSale.customerName

  const chequeUpdates = {
    billAmount: totalCheque,
    originalBillAmount: gross,
    customerName: name,
    payType: 'cheque' as const,
    pendingPayType: 'cheque' as const,
    chequeAmount: totalCheque,
    chequeApproved: false as const,
    bankAmount: undefined,
    pendingBalanceTransfers: [
      ...(consolidated.keeper?.pendingBalanceTransfers ?? []),
      transferEvent,
    ],
  }

  if (consolidated.keeper) {
    next = updatePendingBill(next, consolidated.keeper.id, chequeUpdates)
  } else {
    next = addSale(next, {
      ...chequeUpdates,
      paidAmount: 0,
      changeAmount: 0,
      parentSplitId: linkParentId,
      status: 'pending',
      createdAt: creditSale.createdAt,
    })
  }

  const remainder = Math.round((due - transfer) * 100) / 100
  const priorPaid = saleCollectedAmount(creditSale)
  if (remainder <= 0.01) {
    if (priorPaid <= 0.01) {
      next = removePendingBalanceAnchor(next, creditSaleId)
    } else {
      next = settlePendingLegWhenOpenBalanceCleared(next, creditSaleId, transferEvent)
    }
  } else {
    next = updatePendingBill(next, creditSaleId, {
      billAmount: remainder,
      originalBillAmount: gross,
      customerName: name,
      payType: 'credit',
      pendingPayType: 'credit',
      creditAmount: remainder > 0 ? remainder : undefined,
      pendingBalanceTransfers: [
        ...(creditSale.pendingBalanceTransfers ?? []),
        transferEvent,
      ],
    })
  }

  saveData(next)
  return next
}

/** Atomically move open cheque → credit pending (cumulative on one credit leg). */
export function transferPendingChequeToCredit(
  data: AppData,
  chequeSaleId: string,
  amount: number,
  customerName?: string,
): AppData {
  const chequeSale = data.sales.find(
    (sale) => sale.id === chequeSaleId && sale.status === 'pending',
  )
  if (!chequeSale || amount <= 0 || !isPendingChequeSale(chequeSale)) return data

  const due = saleCreditBalanceDue(chequeSale, data.sales)
  const transfer = Math.min(amount, due)
  if (transfer <= 0) return data

  const now = new Date().toISOString()
  const gross = chequeSale.originalBillAmount ?? saleGrossBillAmount(chequeSale)
  const linkParentId = balanceLinkIdForSale(chequeSale)
  const transferEvent: PendingBalanceTransfer = {
    at: now,
    amount: transfer,
    direction: 'cheque_to_credit',
  }

  let next = data
  const consolidated = consolidatePendingLegs(next, linkParentId, 'credit', chequeSaleId)
  next = consolidated.data
  const totalCredit = Math.round((consolidated.priorTotal + transfer) * 100) / 100
  const name = customerName?.trim() || chequeSale.customerName

  const creditUpdates = {
    billAmount: totalCredit,
    originalBillAmount: gross,
    customerName: name,
    payType: 'credit' as const,
    pendingPayType: 'credit' as const,
    creditAmount: totalCredit,
    pendingBalanceTransfers: [
      ...(consolidated.keeper?.pendingBalanceTransfers ?? []),
      transferEvent,
    ],
  }

  if (consolidated.keeper) {
    next = updatePendingBill(next, consolidated.keeper.id, creditUpdates)
  } else {
    next = addSale(next, {
      ...creditUpdates,
      paidAmount: 0,
      changeAmount: 0,
      parentSplitId: linkParentId,
      status: 'pending',
      createdAt: chequeSale.createdAt,
    })
  }

  const remainder = Math.round((due - transfer) * 100) / 100
  const priorPaid = saleCollectedAmount(chequeSale)
  if (remainder <= 0.01) {
    if (priorPaid <= 0.01) {
      next = removePendingBalanceAnchor(next, chequeSaleId)
    } else {
      next = settlePendingLegWhenOpenBalanceCleared(next, chequeSaleId, transferEvent)
    }
  } else {
    next = updatePendingBill(next, chequeSaleId, {
      billAmount: remainder,
      originalBillAmount: gross,
      customerName: name,
      payType: 'cheque',
      pendingPayType: 'cheque',
      chequeAmount: remainder,
      chequeApproved: false,
      bankAmount: undefined,
      pendingBalanceTransfers: [
        ...(chequeSale.pendingBalanceTransfers ?? []),
        transferEvent,
      ],
    })
  }

  saveData(next)
  return next
}

export function isPendingCreditSale(sale: Sale): boolean {
  return (
    sale.status === 'pending' &&
    (sale.pendingPayType === 'credit' || sale.payType === 'credit')
  )
}

export function isPendingChequeSale(sale: Sale): boolean {
  return (
    sale.status === 'pending' &&
    (sale.pendingPayType === 'cheque' || sale.payType === 'cheque')
  )
}

export function isPendingBalanceSale(sale: Sale): boolean {
  return isPendingCreditSale(sale) || isPendingChequeSale(sale)
}

export type BillCreatePayType = Extract<PayType, 'cash' | 'bank' | 'credit' | 'cheque'>

export function saleBillCreatePayType(sale: Sale): BillCreatePayType {
  if (sale.pendingPayType === 'credit' || (sale.status === 'pending' && sale.payType === 'credit')) {
    return 'credit'
  }
  if (sale.pendingPayType === 'cheque' || (sale.status === 'pending' && sale.payType === 'cheque')) {
    return 'cheque'
  }
  if (sale.payType === 'bank') return 'bank'
  if (sale.payType === 'cheque') return 'cheque'
  if (sale.payType === 'credit') return 'credit'
  return 'cash'
}

function applyPaidBillPayType(sale: Sale, payType: BillCreatePayType, billAmount: number): Sale {
  const amount = billAmount
  const paidAmount = sale.paidAmount > 0 ? sale.paidAmount : amount
  const collectionAt = saleCollectionTimestamp(sale)
  const base: Sale = {
    ...sale,
    payType,
    billAmount: amount,
    paidAmount,
    pendingPayType: undefined,
    status: 'paid',
    cashAmount: undefined,
    bankAmount: undefined,
    chequeAmount: undefined,
    creditAmount: undefined,
    chequeApproved: undefined,
    updatedAt: collectionAt,
  }

  let patched: Sale
  if (payType === 'cash') {
    patched = { ...base, changeAmount: Math.max(0, paidAmount - amount) }
  } else if (payType === 'bank') {
    patched = { ...base, bankAmount: amount, changeAmount: 0 }
  } else if (payType === 'cheque') {
    patched = {
      ...base,
      bankAmount: amount,
      chequeAmount: amount,
      chequeApproved: true,
      changeAmount: 0,
    }
  } else {
    patched = { ...base, changeAmount: 0 }
  }

  const events = buildPaidSalePaymentEvents(patched, collectionAt)
  return events.length > 0 ? { ...patched, paymentEvents: events } : patched
}

function isCreditPendingSale(sale: Sale): boolean {
  return isPendingCreditSale(sale)
}

export function applyPartialBalanceSaleCollection(
  data: AppData,
  id: string,
  payment: {
    collected: number
    payType: PayType
    cashAmount?: number
    bankAmount?: number
    chequeAmount?: number
    chequeApproved?: boolean
    customerName?: string
    changeAmount?: number
    /** Rounded collect figure — remainder vs full due is waived, not left on balance. */
    collectTarget?: number
  },
): AppData {
  const sale = data.sales.find((s) => s.id === id && s.status === 'pending')
  if (!sale || !isPendingBalanceSale(sale)) return data

  const isCheque = isPendingChequeSale(sale)

  const due = sale.billAmount
  const collectTarget = Math.min(
    payment.collectTarget != null && payment.collectTarget > 0 ? payment.collectTarget : due,
    due,
  )
  const collected = Math.min(Math.max(0, payment.collected), due)
  if (collected <= 0) return data

  // Round-down remainder is waived (discount), not left on credit/cheque balance.
  const remaining = Math.max(0, collectTarget - collected)
  const now = new Date().toISOString()
  // Prefer paymentEvents when bill edits wiped cash/bank fields on the pending row.
  // Use raw parts so cumulative chequeAmount stays correct across partial approvals.
  const prior = salePendingRawCollectedParts(sale)
  const prevCash = prior.cash
  const prevBank = prior.bank
  const prevCheque = prior.cheque

  const addCash = payment.cashAmount ?? (payment.payType === 'cash' ? collected : 0)
  const addBankRaw = payment.bankAmount ?? (payment.payType === 'bank' ? collected : 0)
  const addCheque =
    payment.payType === 'cheque' && payment.chequeApproved
      ? payment.chequeAmount ?? collected
      : payment.chequeApproved
        ? payment.chequeAmount ?? 0
        : 0
  // Avoid double-counting when Counter sends bankAmount = chequeAmount on approve.
  const addBank = addCheque > 0 ? Math.max(0, addBankRaw - addCheque) : addBankRaw

  const totalCash = prevCash + addCash
  const totalBank = prevBank + addBank
  const totalCheque = prevCheque + addCheque
  const totalPaid = normalizeCollectedBreakdown({
    cash: totalCash,
    bank: totalBank,
    cheque: totalCheque,
    total: totalCash + totalBank + totalCheque,
  }).total
  const paymentEvent = normalizePaymentEvent({
    at: now,
    amount: collected,
    cash: addCash,
    bank: addBank,
    cheque: addCheque,
  })

  if (remaining <= 0) {
    const originalBillAmount = sale.originalBillAmount ?? due + (totalPaid - collected)
    const roundWaived = Math.max(0, due - collectTarget)
    const settledBillAmount =
      roundWaived > 0 && collectTarget > 0 ? collectTarget : originalBillAmount
    const settledPayType = payTypeFromCollectedTotals(
      totalCash,
      totalBank,
      totalCheque,
      payment.payType,
    )
    return collectPendingBill(data, id, {
      billAmount: settledBillAmount,
      originalBillAmount,
      paidAmount: totalPaid,
      changeAmount: payment.changeAmount ?? 0,
      payType: settledPayType,
      cashAmount: totalCash || undefined,
      // Store approved cheque inside bankAmount as well so field totals match events.
      bankAmount: totalBank + totalCheque > 0 ? totalBank + totalCheque : undefined,
      chequeAmount: totalCheque || undefined,
      chequeApproved: totalCheque > 0 ? true : undefined,
      customerName: payment.customerName,
    }, paymentEvent)
  }

  const balancePayType = isCheque ? 'cheque' : 'credit'
  const patched: Sale = appendSalePaymentEvent(
    {
      ...sale,
      billAmount: remaining,
      originalBillAmount:
        sale.originalBillAmount ?? (due > collectTarget ? due : remaining + totalPaid),
      paidAmount: totalPaid,
      payType: balancePayType,
      pendingPayType: balancePayType,
      cashAmount: totalCash || undefined,
      bankAmount: totalBank + totalCheque > 0 ? totalBank + totalCheque : undefined,
      // Keep approved cheque amount separate from remaining open balance.
      chequeAmount: totalCheque || undefined,
      chequeApproved: totalCheque > 0 ? true : undefined,
      creditAmount: isCheque ? undefined : remaining,
      customerName: payment.customerName ?? sale.customerName,
      status: 'pending',
      updatedAt: now,
    },
    paymentEvent,
  )

  let next: AppData = {
    ...data,
    sales: data.sales.map((s) => (s.id === id ? patched : s)),
  }
  if (!isCheque) {
    next = syncParentSplitCreditAmount(next, patched, remaining)
  }
  saveData(next)
  return next
}

/** @deprecated Use applyPartialBalanceSaleCollection */
export const applyPartialCreditSaleCollection = applyPartialBalanceSaleCollection

function applyCreditPaymentFields(expense: Expense, updates: Partial<Expense>): Expense {
  const payType = updates.payType ?? expense.payType
  const patched: Expense = {
    ...expense,
    ...updates,
    payType,
    updatedAt: new Date().toISOString(),
  }

  if (payType === 'cash') {
    patched.cashAmount = undefined
    patched.bankAmount = undefined
    patched.creditAmount = undefined
    patched.chequeAmount = undefined
    patched.chequeApproved = undefined
    return patched
  }

  if (payType === 'bank') {
    patched.bankAmount = updates.bankAmount ?? expense.amount
    patched.cashAmount = undefined
    patched.creditAmount = undefined
    patched.chequeAmount = undefined
    patched.chequeApproved = undefined
    return patched
  }

  if (payType === 'cheque') {
    patched.chequeAmount = updates.chequeAmount ?? expense.amount
    patched.chequeApproved = updates.chequeApproved ?? true
    patched.cashAmount = undefined
    patched.bankAmount = undefined
    patched.creditAmount = undefined
    return patched
  }

  if (payType === 'split') {
    patched.cashAmount = updates.cashAmount
    patched.bankAmount = updates.bankAmount
    patched.creditAmount = updates.creditAmount
    patched.chequeAmount = updates.chequeAmount
    patched.chequeApproved = updates.chequeApproved
  }

  return patched
}

/** Apply supplier credit pay-down — merges paid cash/bank/cheque correctly. */
export function applyPurchaseCreditPayment(
  data: AppData,
  id: string,
  payment: CreditPaymentInput,
): AppData {
  const expense = data.expenses.find((e) => e.id === id)
  if (!expense || !isPurchaseExpense(expense) || !isPurchaseCreditExpense(expense)) {
    return data
  }

  const payType = normalizeCreditPaymentPayType(payment.payType)
  const openCredit = purchaseCreditAmount(expense)
  const payNow = Math.min(Math.max(0, payment.payAmount), openCredit)
  if (!(payNow > 0)) return data

  let addCash = 0
  let addBank = 0
  let addCheque = 0
  let chequeApproved = expense.chequeApproved
  if (payType === 'cash') addCash = payNow
  else if (payType === 'bank') addBank = payNow
  else if (payType === 'cheque') {
    addCheque = payNow
    chequeApproved = payment.chequeApproved ?? false
  } else if (payType === 'split') {
    addCash = payment.cashAmount ?? 0
    addBank = payment.bankAmount ?? 0
    addCheque = payment.chequeApproved ? (payment.chequeAmount ?? 0) : 0
    chequeApproved = payment.chequeApproved ?? expense.chequeApproved
  }

  const at = new Date().toISOString()
  let creditPayments = [...(expense.creditPayments ?? [])]
  // Backfill create-day paid portion if older bills lack a ledger.
  if (creditPayments.length === 0) {
    const prior = purchasePaidComponents(expense)
    if (prior.cash + prior.bank + prior.cheque > 0) {
      creditPayments.push({
        id: crypto.randomUUID(),
        at: expense.createdAt,
        cash: prior.cash,
        bank: prior.bank,
        cheque: prior.cheque,
        chequeApproved: prior.cheque > 0 ? expense.chequeApproved : undefined,
      })
    }
  }
  const paymentEvent: ExpenseCreditPayment = {
    id: crypto.randomUUID(),
    at,
    cash: addCash,
    bank: addBank,
    cheque: addCheque,
    chequeApproved: addCheque > 0 ? chequeApproved : undefined,
  }
  creditPayments = [...creditPayments, paymentEvent]

  const updates = buildCreditPaymentUpdate(expense, payment)
  const patched = applyCreditPaymentFields(expense, {
    ...updates,
    amount: expense.amount,
    creditPayments,
  })

  let next: AppData = {
    ...data,
    expenses: data.expenses.map((e) => (e.id === id ? patched : e)),
  }

  const supplierName = stripExpenseBillSuffix(patched.name?.trim() ?? '')
  if (supplierName) next = ensureSupplierInData(next, supplierName)
  const item = patched.description?.trim()
  if (supplierName && item) next = addSupplierItem(next, supplierName, item)

  saveData(next)
  return next
}

/** Pay down multiple supplier credit bills in one action. */
export function applyBulkPurchaseCreditPayments(
  data: AppData,
  payments: Array<{ id: string; payment: CreditPaymentInput }>,
): AppData {
  let next = data
  for (const row of payments) {
    next = applyPurchaseCreditPayment(next, row.id, row.payment)
  }
  return next
}

/** Clear multiple open sale credit bills in one action. */
export function applyBulkSaleCreditPayments(
  data: AppData,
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
): AppData {
  let next = data
  for (const row of payments) {
    next = applyPartialBalanceSaleCollection(next, row.id, row.payment)
  }
  return next
}

export function collectPendingBill(
  data: AppData,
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
  paymentEvent?: Omit<SalePaymentEvent, 'amount'> & { amount: number },
): AppData {
  const original = data.sales.find((s) => s.id === id && s.status === 'pending')
  const now = new Date().toISOString()
  const next = {
    ...data,
    sales: data.sales.map((s) => {
      if (s.id !== id || s.status !== 'pending') return s

      const prior = salePendingCreditPaidBreakdown(s)
      const addCash = sale.cashAmount ?? 0
      const addBank = sale.bankAmount ?? 0
      const addCheque =
        sale.chequeApproved && (sale.chequeAmount ?? 0) > 0 ? sale.chequeAmount ?? 0 : 0
      const incoming = normalizeCollectedBreakdown({
        cash: addCash,
        bank: addBank,
        cheque: addCheque,
        total: addCash + addBank + addCheque,
      })
      const clearlyCumulative = incoming.total > prior.total + 0.01
      const matchesPriorOnly = Math.abs(incoming.total - prior.total) < 0.01
      const originalBill =
        sale.originalBillAmount ?? s.originalBillAmount ?? s.billAmount + prior.total
      const settledAsFullOriginal = Math.abs(sale.billAmount - originalBill) < 0.01
      // Incoming already covers prior totals → caller passed cumulative fields.
      // Incoming equal to prior while settling only the remaining due → this payment only.
      const alreadyIncludesPrior =
        prior.total <= 0 ||
        clearlyCumulative ||
        (matchesPriorOnly && settledAsFullOriginal)

      const totalCash = alreadyIncludesPrior ? incoming.cash : prior.cash + incoming.cash
      const totalBank = alreadyIncludesPrior ? incoming.bank : prior.bank + incoming.bank
      const totalCheque = alreadyIncludesPrior
        ? addCheque
        : prior.cheque + addCheque
      const totalPaid = normalizeCollectedBreakdown({
        cash: totalCash,
        bank: totalBank,
        cheque: totalCheque,
        total: totalCash + totalBank + totalCheque,
      }).total

      const originalBillAmount =
        sale.originalBillAmount ??
        s.originalBillAmount ??
        (prior.total > 0 ? s.billAmount + prior.total : sale.billAmount)
      const settledBillAmount =
        sale.originalBillAmount ??
        (prior.total > 0 && sale.billAmount + 0.01 < originalBillAmount
          ? originalBillAmount
          : sale.billAmount)

      const settledFields = {
        ...sale,
        billAmount: settledBillAmount,
        originalBillAmount,
        paidAmount: Math.max(sale.paidAmount, totalPaid),
        cashAmount: totalCash || undefined,
        bankAmount: totalBank || undefined,
        chequeAmount: totalCheque || undefined,
        chequeApproved:
          totalCheque > 0
            ? sale.chequeApproved ?? true
            : sale.payType === 'cheque'
              ? sale.chequeApproved
              : undefined,
      }

      const settled: Sale = {
        ...s,
        ...settledFields,
        pendingPayType:
          s.pendingPayType ??
          (s.payType === 'credit' || s.payType === 'cheque' ? s.payType : undefined),
        status: 'paid' as const,
        creditAmount: settledFields.payType === 'split' ? settledFields.creditAmount : undefined,
        chequeApproved:
          settledFields.payType === 'split' || settledFields.payType === 'cheque'
            ? settledFields.chequeApproved ??
              (settledFields.payType === 'cheque' ? true : undefined)
            : undefined,
        updatedAt: now,
      }

      const priorEvents = original?.paymentEvents ?? []

      if (priorEvents.length > 0) {
        const event =
          paymentEvent ??
          (alreadyIncludesPrior
            ? buildIncrementalPaymentEvent(original, settledFields, now)
            : paymentEventFromCollected(now, addCash, addBank, addCheque))
        if (event.amount > 0) {
          return appendSalePaymentEvent({ ...settled, paymentEvents: priorEvents }, event)
        }
        return { ...settled, paymentEvents: priorEvents }
      }

      const correctedEvent = paymentEventFromCollected(now, totalCash, totalBank, totalCheque)
      return {
        ...settled,
        paymentEvents: correctedEvent.amount > 0 ? [correctedEvent] : [],
      }
    }),
  }
  const settled = next.sales.find((s) => s.id === id)
  const synced =
    original?.parentSplitId && isCreditPendingSale(original) && settled
      ? syncParentSplitCreditAmount(next, settled, 0)
      : next
  const settledSale = synced.sales.find((s) => s.id === id)
  const withAdvance =
    settledSale && (settledSale.customerAdvanceApplied ?? 0) > 0
      ? applyCustomerAdvanceLedgerForSale(synced, settledSale)
      : synced
  saveData(withAdvance)
  return withAdvance
}

function defaultExpenseName(expense: Expense): string {
  if (expense.kind === 'add') return 'Added'
  if (expense.kind === 'transfer') return 'Transfer'
  return 'Expense'
}

function collectBillDateTargets(
  data: AppData,
  id: string,
  relatedSaleIds?: string[],
): Set<string> {
  const targets = new Set<string>([id])
  if (relatedSaleIds) {
    for (const saleId of relatedSaleIds) {
      if (data.sales.some((s) => s.id === saleId)) targets.add(saleId)
    }
  }
  const sale = data.sales.find((s) => s.id === id)
  if (sale?.parentSplitId) targets.add(sale.parentSplitId)
  for (const child of data.sales) {
    if (child.parentSplitId === id) targets.add(child.id)
  }
  return targets
}

function applyBillCreatedAt(
  data: AppData,
  id: string,
  createdAt: string,
  relatedSaleIds?: string[],
): AppData {
  const targets = collectBillDateTargets(data, id, relatedSaleIds)
  const anchorSale = data.sales.find((s) => s.id === id)
  const oldCreatedAt = anchorSale?.createdAt
  return {
    ...data,
    sales: data.sales.map((s) => {
      if (!targets.has(s.id)) return s
      let patched: Sale = { ...s, createdAt }
      if (oldCreatedAt && s.paymentEvents && s.paymentEvents.length > 0) {
        patched = {
          ...patched,
          paymentEvents: s.paymentEvents.map((event) => {
            const anchor = s.updatedAt ?? oldCreatedAt
            if (event.at === oldCreatedAt || event.at === anchor) {
              return { ...event, at: createdAt }
            }
            return event
          }),
        }
      }
      if (s.id === id || targets.has(s.id)) {
        patched = { ...patched, updatedAt: saleCollectionTimestamp(patched) }
      }
      return patched
    }),
  }
}

export function updateSaleBill(
  data: AppData,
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
): AppData {
  const sale = data.sales.find((s) => s.id === id)
  if (!sale) return data

  let working = updates.createdAt
    ? applyBillCreatedAt(data, id, updates.createdAt, relatedSaleIds)
    : data

  const customerName =
    updates.customerName !== undefined
      ? updates.customerName.trim() || undefined
      : sale.customerName

  const targetPayType = updates.payType ?? updates.pendingPayType

  if (sale.status === 'pending') {
    if (targetPayType === 'cash' || targetPayType === 'bank') {
      const total =
        updates.originalBillAmount != null && updates.originalBillAmount > 0
          ? updates.originalBillAmount
          : updates.billAmount != null && updates.billAmount > 0
            ? updates.billAmount
            : sale.originalBillAmount ?? sale.billAmount
      return collectPendingBill(working, id, {
        billAmount: total,
        originalBillAmount: total,
        paidAmount: total,
        changeAmount: 0,
        payType: targetPayType,
        cashAmount: targetPayType === 'cash' ? total : undefined,
        bankAmount: targetPayType === 'bank' ? total : undefined,
        customerName,
      })
    }

    const pendingPayType =
      targetPayType ??
      updates.pendingPayType ??
      sale.pendingPayType ??
      sale.payType
    const payType = targetPayType ?? updates.pendingPayType ?? sale.payType
    const isBalance = isPendingBalanceSale(sale) || payType === 'credit' || payType === 'cheque'

    let billAmount =
      updates.billAmount != null && updates.billAmount >= 0
        ? updates.billAmount
        : sale.billAmount
    let originalBillAmount =
      updates.originalBillAmount != null && updates.originalBillAmount > 0
        ? updates.originalBillAmount
        : sale.originalBillAmount ?? sale.billAmount

    let paidAmount = sale.paidAmount
    let cashAmount = sale.cashAmount
    let bankAmount = sale.bankAmount
    let chequeAmount = sale.chequeAmount
    let creditAmount: number | undefined

    if (isBalance && updates.paidCollected != null && updates.paidCollected >= 0) {
      const paid = Math.min(updates.paidCollected, originalBillAmount)
      paidAmount = paid
      if (paid !== saleCollectedAmount(sale)) {
        const prev = salePendingCreditPaidBreakdown(sale)
        if (prev.total > 0) {
          cashAmount = prev.cash > 0 ? Math.round((prev.cash / prev.total) * paid) : undefined
          bankAmount = prev.bank > 0 ? Math.round((prev.bank / prev.total) * paid) : undefined
          chequeAmount =
            prev.cheque > 0 ? Math.round((prev.cheque / prev.total) * paid) : undefined
          const sum = (cashAmount ?? 0) + (bankAmount ?? 0) + (chequeAmount ?? 0)
          if (sum !== paid) {
            if (bankAmount != null && bankAmount > 0) bankAmount += paid - sum
            else if (cashAmount != null && cashAmount > 0) cashAmount += paid - sum
            else cashAmount = paid
          }
        } else {
          cashAmount = paid > 0 ? paid : undefined
          bankAmount = undefined
          chequeAmount = undefined
        }
      }
      if (updates.billAmount == null) {
        billAmount = Math.max(0, originalBillAmount - paid)
      }
    }

    if (isBalance && updates.originalBillAmount != null && updates.originalBillAmount > 0) {
      originalBillAmount = updates.originalBillAmount
      if (updates.paidCollected == null && updates.billAmount == null) {
        billAmount = Math.max(0, originalBillAmount - saleCollectedAmount(sale))
      }
    }

    if (isBalance && updates.billAmount != null && updates.billAmount >= 0) {
      billAmount = updates.billAmount
      if (updates.originalBillAmount == null && updates.paidCollected == null) {
        const collected = saleCollectedAmount(sale)
        originalBillAmount = Math.max(billAmount + collected, billAmount)
      }
    }

    const resolvedPayType =
      payType === 'credit' || payType === 'cheque'
        ? payType
        : sale.payType === 'credit' || sale.payType === 'cheque'
          ? sale.payType
          : sale.payType
    const resolvedPending =
      pendingPayType === 'credit' || pendingPayType === 'cheque'
        ? pendingPayType
        : sale.pendingPayType

    if (resolvedPayType === 'credit') {
      creditAmount = billAmount
      chequeAmount = undefined
    } else if (resolvedPayType === 'cheque') {
      creditAmount = undefined
      const alreadyCollected = saleCollectedAmount(sale)
      // Remaining due lives in billAmount. Do not overwrite approved/collected cheque fields.
      if (alreadyCollected > 0 || (sale.paymentEvents?.length ?? 0) > 0) {
        chequeAmount = sale.chequeApproved ? sale.chequeAmount : undefined
        if (bankAmount == null && alreadyCollected > 0) {
          const prior = salePendingCreditPaidBreakdown(sale)
          bankAmount =
            prior.bank + prior.cheque > 0 ? prior.bank + prior.cheque : alreadyCollected
          cashAmount = prior.cash > 0 ? prior.cash : cashAmount
          paidAmount = Math.max(paidAmount, alreadyCollected)
        }
      } else {
        chequeAmount = billAmount
      }
    }

    return updatePendingBill(working, id, {
      billAmount,
      originalBillAmount,
      customerName,
      paidAmount,
      cashAmount,
      bankAmount,
      chequeAmount,
      creditAmount,
      payType: resolvedPayType,
      pendingPayType: resolvedPending,
    })
  }

  if (targetPayType) {
    const billAmount =
      updates.billAmount != null && updates.billAmount > 0
        ? updates.billAmount
        : sale.billAmount
    const nameTargets = new Set<string>()
    for (const saleId of collectSplitNameTargets(working, id)) nameTargets.add(saleId)
    if (relatedSaleIds) {
      for (const saleId of relatedSaleIds) {
        if (working.sales.some((s) => s.id === saleId)) {
          for (const relatedId of collectSplitNameTargets(working, saleId)) {
            nameTargets.add(relatedId)
          }
        }
      }
    }
    if (nameTargets.size === 0) nameTargets.add(id)

    const next = {
      ...working,
      sales: working.sales.map((s) => {
        if (!nameTargets.has(s.id) && s.id !== id) return s
        if (s.id !== id) {
          return customerName !== undefined ? { ...s, customerName } : s
        }
        let patched = applyPaidBillPayType(s, targetPayType, billAmount)
        if (customerName !== undefined) patched = { ...patched, customerName }
        if (updates.originalBillAmount != null && updates.originalBillAmount > 0) {
          patched = { ...patched, originalBillAmount: updates.originalBillAmount }
        }
        return patched
      }),
    }
    saveData(next)
    return next
  }

  const billAmount =
    updates.billAmount != null && updates.billAmount > 0 ? updates.billAmount : sale.billAmount

  const isSplitParent =
    sale.payType === 'split' || working.sales.some((s) => s.parentSplitId === sale.id)

  if (isSplitParent) {
    if (updates.customerName !== undefined) {
      return updateSaleCustomerName(working, id, updates.customerName, relatedSaleIds)
    }
    if (updates.createdAt) {
      saveData(working)
      return working
    }
    return data
  }

  const nameTargets = new Set<string>()
  for (const saleId of collectSplitNameTargets(working, id)) nameTargets.add(saleId)
  if (relatedSaleIds) {
    for (const saleId of relatedSaleIds) {
      if (working.sales.some((s) => s.id === saleId)) {
        for (const relatedId of collectSplitNameTargets(working, saleId)) {
          nameTargets.add(relatedId)
        }
      }
    }
  }
  if (nameTargets.size === 0) nameTargets.add(id)

  const next = {
    ...working,
    sales: working.sales.map((s) => {
      if (!nameTargets.has(s.id) && s.id !== id) return s

      let patched: Sale = { ...s }
      let touched = false
      if (nameTargets.has(s.id) && updates.customerName !== undefined) {
        patched = { ...patched, customerName }
        touched = true
      }
      if (s.id === id && updates.billAmount != null && updates.billAmount > 0) {
        const collectionAt = saleCollectionTimestamp(s)
        patched = {
          ...patched,
          billAmount,
          updatedAt: collectionAt,
        }
        touched = true
        if (s.payType === 'cash' || !s.payType) {
          patched.changeAmount = Math.max(0, s.paidAmount - billAmount)
        }
        if (s.payType === 'bank') {
          patched.bankAmount = billAmount
        }
        if (s.payType === 'cheque') {
          patched.chequeAmount = billAmount
          patched.bankAmount = billAmount
        }
        const events = buildPaidSalePaymentEvents(patched, collectionAt)
        if (events.length > 0) patched = { ...patched, paymentEvents: events }
      } else if (touched) {
        patched = { ...patched, updatedAt: saleCollectionTimestamp(patched) }
      }
      return patched
    }),
  }
  saveData(next)
  return next
}

/**
 * Record a sales/credit item return and reduce the remaining balance due.
 * Keeps originalBillAmount as the pre-return gross so receipts can show the breakdown.
 */
export function applySaleReturn(
  data: AppData,
  saleId: string,
  input: {
    itemName: string
    quantity: number
    rate: number
    discountAmount?: number
    gstPercent?: number
    taxAmount?: number
  },
): AppData {
  const sale = data.sales.find((s) => s.id === saleId)
  if (!sale) return data

  const entry = buildSaleReturnEntry(input)
  if (!entry) return data

  const collected = saleBillGroupPaidTotal(sale, data.sales)
  const gross = saleGrossBillAmount(sale)
  const prevReturns = saleReturnTotal(sale)
  const maxReturnable = Math.max(0, gross - collected - prevReturns)
  if (maxReturnable <= 0) return data

  const appliedAmount = Math.min(entry.amount, maxReturnable)
  const applied = { ...entry, amount: appliedAmount }

  const returns = [...(sale.returns ?? []), applied]
  const returnTotal = prevReturns + appliedAmount
  const newDue = Math.max(0, Math.round((gross - collected - returnTotal) * 100) / 100)
  const now = new Date().toISOString()

  const next = {
    ...data,
    sales: data.sales.map((s) => {
      if (s.id !== saleId) return s
      if (s.status === 'pending') {
        return {
          ...s,
          returns,
          originalBillAmount: gross,
          billAmount: newDue,
          updatedAt: now,
        }
      }
      return {
        ...s,
        returns,
        originalBillAmount: gross,
        updatedAt: now,
      }
    }),
  }
  saveData(next)
  return next
}

/**
 * Replace all return lines on a sale (grid edit / delete) and recalculate balance due.
 */
export function replaceSaleReturns(
  data: AppData,
  saleId: string,
  nextReturns: SaleReturnEntry[],
): AppData {
  const sale = data.sales.find((s) => s.id === saleId)
  if (!sale) return data

  const collected = saleBillGroupPaidTotal(sale, data.sales)
  const gross = saleGrossBillAmount(sale)
  const maxTotal = Math.max(0, Math.round((gross - collected) * 100) / 100)
  let returns = nextReturns.filter((row) => row.amount > 0 && row.itemName.trim())
  let returnTotal = saleReturnTotal({ returns })
  if (returnTotal > maxTotal + 0.01 && returnTotal > 0) {
    const scale = maxTotal / returnTotal
    returns = returns.map((row) => ({
      ...row,
      amount: Math.round(row.amount * scale * 100) / 100,
    }))
    returnTotal = saleReturnTotal({ returns })
  }
  const newDue = Math.max(0, Math.round((gross - collected - returnTotal) * 100) / 100)
  const now = new Date().toISOString()

  const next = {
    ...data,
    sales: data.sales.map((s) => {
      if (s.id !== saleId) return s
      if (s.status === 'pending') {
        return {
          ...s,
          returns: returns.length > 0 ? returns : undefined,
          originalBillAmount: gross,
          billAmount: newDue,
          updatedAt: now,
        }
      }
      return {
        ...s,
        returns: returns.length > 0 ? returns : undefined,
        originalBillAmount: gross,
        updatedAt: now,
      }
    }),
  }
  saveData(next)
  return next
}

/**
 * Undo a processed sale/credit return and restore the credit balance due.
 */
export function cancelSaleReturn(data: AppData, saleId: string, returnId: string): AppData {
  const sale = data.sales.find((s) => s.id === saleId)
  if (!sale?.returns?.length) return data

  const target = sale.returns.find((row) => row.id === returnId)
  if (!target) return data

  const returns = sale.returns.filter((row) => row.id !== returnId)
  return replaceSaleReturns(data, saleId, returns)
}

export function updateExpenseName(data: AppData, id: string, name: string): AppData {
  const trimmed = name.trim()
  const next = {
    ...data,
    expenses: data.expenses.map((e) =>
      e.id === id ? { ...e, name: trimmed || defaultExpenseName(e) } : e,
    ),
  }
  saveData(next)
  return next
}

function customerNameKey(name: string): string {
  return name.trim().toLowerCase()
}

export function findExistingCustomerName(data: AppData, name: string): string | undefined {
  const key = customerNameKey(name)
  if (!key) return undefined
  for (const summary of buildCustomerSummaries(data)) {
    if (customerNameKey(summary.name) === key) return summary.name
  }
  return undefined
}

function mergeCustomerReminderEntries(
  target: NonNullable<CustomerReminderMap[string]>,
  source: NonNullable<CustomerReminderMap[string]>,
): NonNullable<CustomerReminderMap[string]> {
  return {
    creditReminderAt: target.creditReminderAt ?? source.creditReminderAt,
    creditReminderNote: target.creditReminderNote ?? source.creditReminderNote,
    chequeReminderAt: target.chequeReminderAt ?? source.chequeReminderAt,
    chequeReminderNote: target.chequeReminderNote ?? source.chequeReminderNote,
  }
}

function migrateCustomerReminders(
  data: AppData,
  fromName: string,
  toName: string,
): AppData {
  const reminders = { ...(data.customerReminders ?? {}) }
  const fromKey = Object.keys(reminders).find((key) => customerNameKey(key) === customerNameKey(fromName))
  if (!fromKey) return data

  const fromEntry = reminders[fromKey]
  const toKey = Object.keys(reminders).find((key) => customerNameKey(key) === customerNameKey(toName))

  if (toKey && toKey !== fromKey) {
    reminders[toKey] = mergeCustomerReminderEntries(reminders[toKey] ?? {}, fromEntry)
    delete reminders[fromKey]
  } else {
    delete reminders[fromKey]
    reminders[toName] = fromEntry
  }

  return {
    ...data,
    customerReminders: Object.keys(reminders).length > 0 ? reminders : undefined,
  }
}

/** Rename a customer — moves all sales (and reminders) to the new name. */
export function renameCustomer(data: AppData, fromName: string, toName: string): AppData {
  const from = fromName.trim()
  const to = toName.trim()
  if (!from || !to || customerNameKey(from) === customerNameKey(to)) return data

  const targetIds = new Set<string>()
  for (const sale of data.sales) {
    const label = getSaleCustomerName(sale, data.sales)?.trim()
    if (!label || customerNameKey(label) !== customerNameKey(from)) continue
    for (const id of collectSplitNameTargets(data, sale.id)) {
      targetIds.add(id)
    }
  }

  if (targetIds.size === 0) return data

  const existing = findExistingCustomerName(data, to)
  const canonicalTo =
    existing && customerNameKey(existing) !== customerNameKey(from) ? existing : to

  let next: AppData = {
    ...data,
    sales: data.sales.map((sale) =>
      targetIds.has(sale.id) ? { ...sale, customerName: canonicalTo } : sale,
    ),
  }
  next = migrateCustomerReminders(next, from, canonicalTo)
  saveData(next)
  return next
}

function renameExpenseShopName(expenseName: string, newShop: string): string {
  const shop = stripExpenseBillSuffix(expenseName)
  const suffix = expenseName.trim().slice(shop.length)
  return `${newShop.trim()}${suffix}`
}

export function findExistingSupplierName(data: AppData, name: string): string | undefined {
  const key = customerNameKey(name)
  if (!key) return undefined
  for (const supplier of data.suppliers ?? []) {
    if (customerNameKey(supplier.name) === key) return supplier.name
  }
  for (const expense of data.expenses) {
    if (!isPurchaseExpense(expense)) continue
    const shop = stripExpenseBillSuffix(expense.name)
    if (customerNameKey(shop) === key) return shop
  }
  return undefined
}

/** Rename a supplier — updates all purchase expenses and the supplier registry. */
export function renameSupplier(data: AppData, shopKey: string, newName: string): AppData {
  const trimmed = newName.trim()
  const fromKey = shopKey.trim().toLowerCase()
  if (!trimmed || !fromKey || fromKey === customerNameKey(trimmed)) return data

  const existing = findExistingSupplierName(data, trimmed)
  const canonicalTo =
    existing && customerNameKey(existing) !== fromKey ? existing : trimmed

  const nextExpenses = data.expenses.map((expense) => {
    if (!isPurchaseExpense(expense)) return expense
    const shop = stripExpenseBillSuffix(expense.name)
    if (shop.trim().toLowerCase() !== fromKey) return expense
    // Rename only — do not bump updatedAt or old payments appear under Today.
    return {
      ...expense,
      name: renameExpenseShopName(expense.name, canonicalTo),
    }
  })

  let suppliers = [...(data.suppliers ?? [])]
  const fromIdx = suppliers.findIndex((entry) => customerNameKey(entry.name) === fromKey)
  const toIdx = suppliers.findIndex((entry) => customerNameKey(entry.name) === customerNameKey(canonicalTo))

  if (fromIdx >= 0) {
    const fromSupplier = suppliers[fromIdx]
    if (toIdx >= 0 && toIdx !== fromIdx) {
      const toSupplier = suppliers[toIdx]
      const mergedItems = [...new Set([...(toSupplier.items ?? []), ...(fromSupplier.items ?? [])])]
      suppliers[toIdx] = { ...toSupplier, items: mergedItems }
      suppliers.splice(fromIdx, 1)
    } else {
      suppliers[fromIdx] = { ...fromSupplier, name: canonicalTo }
    }
  } else if (toIdx < 0) {
    suppliers.push({ name: canonicalTo, items: [] })
  }

  const next: AppData = {
    ...data,
    expenses: nextExpenses,
    suppliers: suppliers.length > 0 ? suppliers : undefined,
  }
  saveData(next)
  return next
}

export function updateExpense(
  data: AppData,
  id: string,
  updates: Partial<Omit<Expense, 'id'>>,
): AppData {
  const existing = data.expenses.find((e) => e.id === id)
  if (!existing) return data

  const patched: Expense = {
    ...existing,
    ...updates,
    updatedAt: new Date().toISOString(),
    name: updates.name !== undefined ? updates.name.trim() || defaultExpenseName(existing) : existing.name,
    description:
      updates.description !== undefined
        ? updates.description.trim() || undefined
        : existing.description,
    billNo:
      updates.billNo !== undefined ? updates.billNo.trim() || undefined : existing.billNo,
    billDate:
      updates.billDate !== undefined ? updates.billDate.trim() || undefined : existing.billDate,
    createdAt:
      updates.createdAt !== undefined && updates.createdAt.trim()
        ? updates.createdAt
        : existing.createdAt,
  }

  let next: AppData = {
    ...data,
    expenses: data.expenses.map((e) => (e.id === id ? patched : e)),
  }

  const supplierName = stripExpenseBillSuffix(patched.name?.trim() ?? '')
  if (supplierName) next = ensureSupplierInData(next, supplierName)
  const item = patched.description?.trim()
  if (supplierName && item) next = addSupplierItem(next, supplierName, item)

  saveData(next)
  return next
}

/** Clear open supplier credit on a purchase — keeps the bill, removes credit balance. */
export function cancelPurchaseCredit(data: AppData, id: string): AppData {
  const expense = data.expenses.find((e) => e.id === id)
  if (!expense || !isPurchaseExpense(expense)) return data
  if (expense.payType === 'credit') {
    return updateExpense(data, id, { creditAmount: 0 })
  }
  if (expense.payType === 'split' && (expense.creditAmount ?? 0) > 0) {
    return updateExpense(data, id, { creditAmount: 0 })
  }
  return data
}
