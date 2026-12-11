import type { AppData, Sale, StaffMember } from '../types'
import type { CashDateFilter } from './cashActivity'
import { matchesCashDateFilter } from './cashActivity'
import { getSaleCustomerName } from './saleCustomerName'
import {
  saleCollectedForFilter,
  toInputDate,
  type SalesReportFilter,
} from './salesReport'
import {
  linkedPendingChequeTotal,
  saleCreditBalanceDue,
  saleNetBillAmount,
} from './saleReturns'
import { listActiveStaffMembers } from './staffLedger'

export type SupermanPeriod = Extract<
  CashDateFilter,
  'all' | 'today' | 'yesterday' | 'week' | 'month' | 'range'
>

export interface SalesmanCustomerRow {
  name: string
  billCount: number
  collected: number
  sameDay: number
  withCredit: number
  salesAmount: number
  creditPending: number
  chequePending: number
}

export interface SalesmanBillRow {
  id: string
  relatedSaleIds: string[]
  at: string
  customerName: string
  salesAmount: number
  collected: number
  sameDay: number
  withCredit: number
  creditPending: number
  chequePending: number
  staffId?: string
}

export interface SalesmanStaffRow {
  staffId: string
  name: string
  active: boolean
  billCount: number
  collected: number
  sameDay: number
  withCredit: number
  salesAmount: number
  creditPending: number
  chequePending: number
  customers: SalesmanCustomerRow[]
  bills: SalesmanBillRow[]
}

export interface SupermanOverview {
  period: SupermanPeriod
  salesPersonCount: number
  billCount: number
  collected: number
  sameDay: number
  withCredit: number
  salesAmount: number
  unlistedBillCount: number
  unlistedCollected: number
  unlistedSameDay: number
  unlistedWithCredit: number
  staff: SalesmanStaffRow[]
  unlistedBills: SalesmanBillRow[]
  leader: SalesmanStaffRow | null
}

export function listSalesStaffMembers(data: AppData): StaffMember[] {
  return (data.staff ?? [])
    .filter((member) => member.isSalesStaff)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

export function listAssignableSalesStaff(data: AppData): StaffMember[] {
  return listSalesStaffMembers(data).filter((member) => member.active !== false)
}

export function salesmanName(data: AppData, staffId?: string): string {
  if (!staffId) return ''
  return (data.staff ?? []).find((member) => member.id === staffId)?.name.trim() || ''
}

export function resolveSaleStaffId(sale: Sale, sales: Sale[]): string | undefined {
  if (sale.staffId) return sale.staffId
  if (!sale.parentSplitId) return undefined
  return sales.find((row) => row.id === sale.parentSplitId)?.staffId
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

function emptyCustomer(name: string): SalesmanCustomerRow {
  return {
    name,
    billCount: 0,
    collected: 0,
    sameDay: 0,
    withCredit: 0,
    salesAmount: 0,
    creditPending: 0,
    chequePending: 0,
  }
}

function emptyStaffRow(member: StaffMember): SalesmanStaffRow {
  return {
    staffId: member.id,
    name: member.name.trim() || 'Sales person',
    active: member.active !== false,
    billCount: 0,
    collected: 0,
    sameDay: 0,
    withCredit: 0,
    salesAmount: 0,
    creditPending: 0,
    chequePending: 0,
    customers: [],
    bills: [],
  }
}

export function supermanPeriodToFilter(
  period: SupermanPeriod,
  fromDate = '',
  toDate = '',
): SalesReportFilter {
  const today = toInputDate()
  if (period === 'all') return { dateMode: 'collected' }
  if (period === 'today') return { fromDate: today, toDate: today, dateMode: 'collected' }
  if (period === 'yesterday') {
    const y = new Date()
    y.setDate(y.getDate() - 1)
    const d = toInputDate(y)
    return { fromDate: d, toDate: d, dateMode: 'collected' }
  }
  if (period === 'week') {
    const start = new Date()
    start.setDate(start.getDate() - 6)
    return { fromDate: toInputDate(start), toDate: today, dateMode: 'collected' }
  }
  if (period === 'month') {
    const start = new Date()
    start.setDate(1)
    return { fromDate: toInputDate(start), toDate: today, dateMode: 'collected' }
  }
  const from = fromDate && toDate && fromDate > toDate ? toDate : fromDate
  const to = fromDate && toDate && fromDate > toDate ? fromDate : toDate
  return {
    fromDate: from || today,
    toDate: to || today,
    dateMode: 'collected',
  }
}

function relatedSaleIds(root: Sale, data: AppData): string[] {
  const ids = [root.id]
  for (const sale of data.sales) {
    if (sale.parentSplitId === root.id) ids.push(sale.id)
  }
  return ids
}

function groupMembers(root: Sale, data: AppData): Sale[] {
  const children = data.sales.filter((sale) => sale.parentSplitId === root.id)
  return [root, ...children]
}

function groupSalesAmount(members: Sale[]): number {
  if (members.length <= 1) return saleNetBillAmount(members[0])
  const root = members[0]
  const original = root.originalBillAmount ?? members[1]?.originalBillAmount
  if (original && original > 0) return original
  return roundMoney(members.reduce((sum, sale) => sum + saleNetBillAmount(sale), 0))
}

function groupCollected(members: Sale[], filter: SalesReportFilter): number {
  return roundMoney(
    members.reduce((sum, sale) => sum + saleCollectedForFilter(sale, filter).total, 0),
  )
}

function groupCreditPending(members: Sale[], data: AppData): number {
  return roundMoney(
    members.reduce((sum, sale) => sum + saleCreditBalanceDue(sale, data.sales), 0),
  )
}

function groupChequePending(members: Sale[], data: AppData): number {
  return roundMoney(
    members.reduce((sum, sale) => sum + linkedPendingChequeTotal(sale, data.sales), 0),
  )
}

function ensureStaffRow(
  staffMap: Map<string, SalesmanStaffRow>,
  data: AppData,
  staffId: string,
  fallbackAt: string,
): SalesmanStaffRow {
  let row = staffMap.get(staffId)
  if (row) return row
  const member = (data.staff ?? []).find((entry) => entry.id === staffId)
  row = emptyStaffRow(
    member ?? {
      id: staffId,
      name: 'Unknown',
      monthlySalary: 0,
      createdAt: fallbackAt,
      active: false,
    },
  )
  staffMap.set(staffId, row)
  return row
}

function bumpCustomer(
  row: SalesmanStaffRow,
  customerName: string,
  patch: {
    billDelta?: number
    collected?: number
    sameDay?: number
    withCredit?: number
    salesAmount?: number
    creditPending?: number
    chequePending?: number
  },
) {
  const key = customerName.trim() || 'No name'
  let customer = row.customers.find((entry) => entry.name === key)
  if (!customer) {
    customer = emptyCustomer(key)
    row.customers.push(customer)
  }
  if (patch.billDelta) customer.billCount += patch.billDelta
  if (patch.collected) customer.collected = roundMoney(customer.collected + patch.collected)
  if (patch.sameDay) customer.sameDay = roundMoney(customer.sameDay + patch.sameDay)
  if (patch.withCredit) customer.withCredit = roundMoney(customer.withCredit + patch.withCredit)
  if (patch.salesAmount) customer.salesAmount = roundMoney(customer.salesAmount + patch.salesAmount)
  if (patch.creditPending) {
    customer.creditPending = roundMoney(customer.creditPending + patch.creditPending)
  }
  if (patch.chequePending) {
    customer.chequePending = roundMoney(customer.chequePending + patch.chequePending)
  }
}

/**
 * Lightweight Superman board: one pass over root sales using the same collection
 * filters as the sales report (collected / same-day / with-credit).
 */
export function buildSupermanOverview(
  data: AppData,
  period: SupermanPeriod,
  fromDate = '',
  toDate = '',
): SupermanOverview {
  const staffMap = new Map<string, SalesmanStaffRow>()
  for (const member of listSalesStaffMembers(data)) {
    staffMap.set(member.id, emptyStaffRow(member))
  }

  const collectedFilter = supermanPeriodToFilter(period, fromDate, toDate)
  const sameDayFilter: SalesReportFilter = {
    ...collectedFilter,
    sameDayCreatedAndPaid: true,
  }
  const hasDateWindow = Boolean(collectedFilter.fromDate || collectedFilter.toDate)

  const unlistedBills: SalesmanBillRow[] = []
  let totalCollected = 0
  let totalSameDay = 0
  let totalOpenedPending = 0
  let unlistedCollected = 0
  let unlistedSameDay = 0
  let unlistedWithCredit = 0
  let billCount = 0

  for (const root of data.sales) {
    if (root.parentSplitId) continue

    const members = groupMembers(root, data)
    const collected = groupCollected(members, collectedFilter)
    const sameDay = groupCollected(members, sameDayFilter)
    const createdInPeriod = matchesCashDateFilter(
      root.createdAt,
      period,
      fromDate || collectedFilter.fromDate || '',
      toDate || collectedFilter.toDate || '',
    )
    const creditPending = createdInPeriod ? groupCreditPending(members, data) : 0
    const chequePending = createdInPeriod ? groupChequePending(members, data) : 0
    const openedPending = roundMoney(creditPending + chequePending)
    const withCreditPart = roundMoney(collected + openedPending)

    const hasSignal =
      collected > 0.01 ||
      sameDay > 0.01 ||
      openedPending > 0.01 ||
      (createdInPeriod && !hasDateWindow)

    if (!hasSignal && !createdInPeriod) continue

    const salesAmount = groupSalesAmount(members)
    const staffId = resolveSaleStaffId(root, data.sales)
    const customerName = getSaleCustomerName(root, data.sales) ?? ''
    const bill: SalesmanBillRow = {
      id: root.id,
      relatedSaleIds: relatedSaleIds(root, data),
      at: root.createdAt,
      customerName,
      salesAmount,
      collected,
      sameDay,
      withCredit: withCreditPart,
      creditPending,
      chequePending,
      staffId,
    }

    if (collected > 0.01 || sameDay > 0.01 || openedPending > 0.01 || createdInPeriod) {
      billCount += 1
    }
    totalCollected = roundMoney(totalCollected + collected)
    totalSameDay = roundMoney(totalSameDay + sameDay)
    totalOpenedPending = roundMoney(totalOpenedPending + openedPending)

    if (!staffId) {
      if (createdInPeriod || collected > 0.01 || sameDay > 0.01) {
        unlistedBills.push(bill)
      }
      unlistedCollected = roundMoney(unlistedCollected + collected)
      unlistedSameDay = roundMoney(unlistedSameDay + sameDay)
      unlistedWithCredit = roundMoney(unlistedWithCredit + withCreditPart)
      continue
    }

    const row = ensureStaffRow(staffMap, data, staffId, root.createdAt)
    row.bills.push(bill)
    row.billCount += 1
    row.collected = roundMoney(row.collected + collected)
    row.sameDay = roundMoney(row.sameDay + sameDay)
    row.withCredit = roundMoney(row.withCredit + withCreditPart)
    row.salesAmount = roundMoney(row.salesAmount + salesAmount)
    row.creditPending = roundMoney(row.creditPending + creditPending)
    row.chequePending = roundMoney(row.chequePending + chequePending)
    bumpCustomer(row, customerName, {
      billDelta: 1,
      collected,
      sameDay,
      withCredit: withCreditPart,
      salesAmount,
      creditPending,
      chequePending,
    })
  }

  const staff = [...staffMap.values()]
    .map((row) => ({
      ...row,
      bills: row.bills.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()),
      customers: row.customers.sort(
        (a, b) =>
          b.collected - a.collected ||
          b.withCredit - a.withCredit ||
          a.name.localeCompare(b.name),
      ),
    }))
    .sort(
      (a, b) =>
        b.collected - a.collected ||
        b.withCredit - a.withCredit ||
        b.sameDay - a.sameDay ||
        a.name.localeCompare(b.name),
    )

  return {
    period,
    salesPersonCount: listAssignableSalesStaff(data).length,
    billCount,
    collected: totalCollected,
    sameDay: totalSameDay,
    withCredit: roundMoney(totalCollected + totalOpenedPending),
    salesAmount: totalCollected,
    unlistedBillCount: unlistedBills.length,
    unlistedCollected,
    unlistedSameDay,
    unlistedWithCredit,
    staff,
    unlistedBills: unlistedBills.sort(
      (a, b) => new Date(b.at).getTime() - new Date(a.at).getTime(),
    ),
    leader: staff.find((row) => row.collected > 0.01 || row.withCredit > 0.01) ?? null,
  }
}

export function searchSalesStaff(members: StaffMember[], query: string): StaffMember[] {
  const q = query.trim().toLowerCase()
  if (!q) return members
  return members.filter((member) => member.name.toLowerCase().includes(q))
}

export function listActiveStaffForSupermanMark(data: AppData): StaffMember[] {
  return listActiveStaffMembers(data)
}
