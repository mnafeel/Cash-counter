export type PayType = 'cash' | 'bank' | 'credit' | 'split' | 'cheque'
export type SaleStatus = 'pending' | 'paid'

export interface SalePaymentEvent {
  at: string
  amount: number
  cash?: number
  bank?: number
  cheque?: number
  /** Set when this cheque/bank approval is cancelled in Settings. */
  cancelled?: boolean
  cancelledAt?: string
}

/** Audit trail when open credit/cheque balance moves between pending legs. */
export interface PendingBalanceTransfer {
  at: string
  amount: number
  direction: 'credit_to_cheque' | 'cheque_to_credit'
}

/** Customer prepayment held for future bills (cash or bank only). */
export type CustomerAdvanceKind = 'received' | 'applied' | 'from_return' | 'refunded'

export interface CustomerAdvanceLedgerEntry {
  id: string
  customerName: string
  at: string
  kind: CustomerAdvanceKind
  amount: number
  cashAmount?: number
  bankAmount?: number
  saleId?: string
  returnEntryId?: string
  note?: string
  /** Salesman who owns this advance / return credit (Superman). */
  staffId?: string
  /** Full return lines when kind is from_return — used to view/print the bill later. */
  returnEntries?: SaleReturnEntry[]
  /**
   * Received advances only: when true, this cash counts toward Sales as soon as it is collected.
   * When false/omitted (and not legacy on_receive), it counts when applied to a bill instead.
   */
  countInSalesOnReceive?: boolean
  /**
   * Applied advances only: portion of `amount` that should count toward Sales on the bill
   * (exclude cash that already counted when the advance was received).
   */
  salesCountAmount?: number
}

/** Item returned against a sales / credit bill — reduces amount due. */
export interface SaleReturnEntry {
  id: string
  itemName: string
  quantity: number
  rate: number
  /** Line subtotal before discount/GST (qty × rate). */
  subtotal?: number
  /** Flat discount in ₹ before tax (often stored on the first line for the whole return). */
  discountAmount?: number
  /** GST % applied on (subtotal − discount) — legacy; prefer taxAmount when set. */
  gstPercent?: number
  /** Flat tax in ₹ for the return (often stored on the first line). */
  taxAmount?: number
  /** Half of taxAmount when GST % is applied (CGST). */
  cgstAmount?: number
  /** Half of taxAmount when GST % is applied (SGST). */
  sgstAmount?: number
  /** Final deducted amount after discount + tax. */
  amount: number
  /**
   * Sequential return bill number for this return document (stored on the first line).
   * Printed as “R NO: 25”.
   */
  returnBillNumber?: number
  createdAt: string
}

/** How a catalog product is sold. */
export type BillingProductUnit = 'pieces' | 'boxes'

/** Pre-configured bill item with alias shortcut (e.g. FR → frock). */
export interface BillingProduct {
  id: string
  alias: string
  name: string
  unit: BillingProductUnit
  defaultRate?: number
  createdAt: string
  updatedAt?: string
}

/** Saved customer contact details for Utilities billing. */
export interface CustomerProfile {
  id: string
  name: string
  phone?: string
  address?: string
  updatedAt: string
}

/** One line on a Utilities billing document. */
export interface SaleBillLine {
  id: string
  productId?: string
  alias?: string
  itemName: string
  unit: BillingProductUnit
  quantity: number
  rate: number
  amount: number
}

export interface Sale {
  id: string
  billAmount: number
  originalBillAmount?: number
  paidAmount: number
  changeAmount: number
  payType?: PayType
  cashAmount?: number
  bankAmount?: number
  chequeAmount?: number
  creditAmount?: number
  /** Split sale: cheque portion approved straight to bank (not pending). */
  chequeApproved?: boolean
  /** Pending credit/cheque bill created from a split sale. */
  parentSplitId?: string
  /** Original bill kind when a credit/cheque pending bill is collected another way. */
  pendingPayType?: PayType
  status?: SaleStatus
  customerName?: string
  customerPhone?: string
  customerAddress?: string
  /** Line items when created from Utilities Billing. */
  billLines?: SaleBillLine[]
  /** Document-level discount before GST (Utilities bills). */
  discountAmount?: number
  /** GST % applied on (subtotal − discount). */
  gstPercent?: number
  cgstAmount?: number
  sgstAmount?: number
  /** Sequential Utilities bill number (UB NO). */
  utilityBillNo?: number
  /**
   * Utilities billing document split:
   * - `created` — permanent bill record (never in Counter pending)
   * - `pending_balance` — collectable remaining balance linked via parentSplitId
   */
  utilityDocKind?: 'created' | 'pending_balance'
  /** Sales / credit item returns deducted from the bill. */
  returns?: SaleReturnEntry[]
  /** Origin when imported from Tally Prime (deduped by sourceId). */
  source?: 'tally' | 'utilities'
  sourceId?: string
  createdAt: string
  updatedAt?: string
  /** Per payment collection — used so later credit pay-down only counts on that day. */
  paymentEvents?: SalePaymentEvent[]
  /** Open credit balance cleared via Settings / History cancel (partial collection kept). */
  creditCancelledAt?: string
  creditCancelledAmount?: number
  /** When open credit/cheque balance was reclassified (e.g. credit → cheque pending). */
  pendingBalanceReclassifiedAt?: string
  pendingBalanceReclassifiedFrom?: PayType
  pendingBalanceTransfers?: PendingBalanceTransfer[]
  /** Follow-up date to remind about collecting this pending bill. */
  reminderAt?: string
  /** Optional note shown with reminder alerts. */
  reminderNote?: string
  /** Staff member who made / owns this sale (for commission). */
  staffId?: string
  /** Advance balance applied when this bill was paid (not cash/bank again). */
  customerAdvanceApplied?: number
}

export type ExpensePayType = Extract<PayType, 'cash' | 'bank' | 'credit' | 'split' | 'cheque'>
export type ExpenseKind = 'expense' | 'add' | 'transfer'
export type TransferDirection = 'cash-to-bank' | 'bank-to-cash'
export type AppTheme = 'brown' | 'navy' | 'light' | 'premium'

/** One cash/bank/cheque payment against purchase credit (dated when money left). */
export interface ExpenseCreditPayment {
  id: string
  at: string
  cash: number
  bank: number
  cheque: number
  chequeApproved?: boolean
}

export interface Expense {
  id: string
  amount: number
  name: string
  /** Purchase item or expense description. */
  description?: string
  /** Supplier invoice / bill reference number (purchase). */
  billNo?: string
  /** Supplier bill date (YYYY-MM-DD) — used for purchase history ordering. */
  billDate?: string
  payType: ExpensePayType
  cashAmount?: number
  bankAmount?: number
  creditAmount?: number
  chequeAmount?: number
  /** Split/cheque expense: cheque portion approved to bank. */
  chequeApproved?: boolean
  /**
   * Ledger of payments that cleared credit (and any cash/bank paid with the bill).
   * Expense reports use these dates — unpaid credit never appears until paid here.
   */
  creditPayments?: ExpenseCreditPayment[]
  giveAmount?: number
  changeAmount?: number
  /** Dual purchase: 1 = GST bill, 2 = without GST. */
  billNumber?: 1 | 2
  pairedExpenseId?: string
  kind?: ExpenseKind
  transferDirection?: TransferDirection
  /** @deprecated legacy field — migrated to name */
  note?: string
  createdAt: string
  /** Set when bill or credit balance is updated (e.g. partial credit payment). */
  updatedAt?: string
  /** Links general expense to a staff member's salary record. */
  staffId?: string
  /** YYYY-MM — which salary month this payment applies to. */
  staffSalaryMonth?: string
  /** When false, expense is recorded but does not reduce salary balance. */
  staffSalaryLink?: boolean
  /**
   * Portion of `amount` that counts toward `staffSalaryMonth`.
   * When omitted, the full payment counts. The rest stays as an unapplied salary balance.
   */
  staffSalaryCredit?: number
}

export interface SupplierEntry {
  name: string
  items?: string[]
}

/** Global alert timing for credit, cheque & loan reminders. */
export interface ReminderAlertSettings {
  /** Days before reminder date/time to start credit alerts. */
  creditDaysBefore: number
  /** Days before reminder date/time to start cheque collect alerts. */
  chequeDaysBefore: number
  /** Days before reminder date/time to start loan alerts. */
  loanDaysBefore: number
  /** Repeat alert every N days while in the alert window (1 = daily). */
  alertIntervalDays: number
  /** Seconds to show top notification (0 = until manually closed). */
  notificationShowSeconds: number
  /** Play a short notification sound when alerts appear. */
  notificationSoundEnabled: boolean
  /** once = single ping; interval = repeat every N seconds; continuous = ring until stopped. */
  notificationSoundMode: 'once' | 'interval' | 'continuous'
  /** Seconds between sounds when notificationSoundMode is interval. */
  notificationSoundRepeatSeconds: number
}

export type NotificationSoundMode = ReminderAlertSettings['notificationSoundMode']

/** Interval options (seconds) for repeating reminder sounds. */
export const NOTIFICATION_SOUND_REPEAT_OPTIONS = [15, 30, 60, 120, 300] as const

/** Per-customer follow-up reminder (applies to all open credit/cheque bills). */
export interface CustomerReminderEntry {
  creditReminderAt?: string
  creditReminderNote?: string
  chequeReminderAt?: string
  chequeReminderNote?: string
}

export type CustomerReminderMap = Record<string, CustomerReminderEntry>

export const DEFAULT_REMINDER_ALERTS: ReminderAlertSettings = {
  creditDaysBefore: 3,
  chequeDaysBefore: 7,
  loanDaysBefore: 3,
  alertIntervalDays: 1,
  notificationShowSeconds: 0,
  notificationSoundEnabled: true,
  notificationSoundMode: 'once',
  notificationSoundRepeatSeconds: 30,
}

/** Top notification auto-hide duration options (0 = manual close). */
export const NOTIFICATION_SHOW_SECOND_OPTIONS = [0, 5, 10, 15, 30, 60, 120, 300] as const

export type LoanKind = 'lend' | 'borrow'
export type LoanStatus = 'pending' | 'settled'
export type LoanPaySource = 'cash' | 'bank'

/** One partial or full loan settlement — dated for history and balance activity. */
export interface LoanSettlementEvent {
  id: string
  at: string
  amount: number
  paySource: LoanPaySource
}

/** Zero-interest loan — lend (receivable) or borrow (payable). */
export interface Loan {
  id: string
  kind: LoanKind
  personName: string
  amount: number
  /** Cash or bank used when giving or taking the loan. */
  paySource: LoanPaySource
  status: LoanStatus
  note?: string
  reminderAt?: string
  reminderNote?: string
  /** Mark loan reminder as urgent — longer, stronger alert sound. */
  reminderUrgent?: boolean
  createdAt: string
  /** Total returned / collected so far (partial settlements supported). */
  paidAmount?: number
  settlementEvents?: LoanSettlementEvent[]
  settledAt?: string
  /** Cash or bank used when settling / returning the loan. */
  settlementPaySource?: LoanPaySource
}

/** Staff member with a fixed monthly salary. */
export interface StaffMember {
  id: string
  name: string
  monthlySalary: number
  /** Days used to divide monthly salary for daily rate (default 30). */
  salaryDaysPerMonth?: number
  /** Share of the monthly bonus pool for this staff member (0–100). */
  commissionPercent?: number
  /** When false, hidden from salary and incentive lists (default true). */
  active?: boolean
  /** Set when the member is marked inactive. */
  inactiveAt?: string
  /** Marked in Superman as a salesperson who can be attached to bills. */
  isSalesStaff?: boolean
  createdAt: string
}

export type StaffLeaveType = 'present' | 'half' | 'off' | 'leave' | 'not_paid'

/** Attendance on a calendar day. */
export interface StaffLeave {
  id: string
  staffId: string
  /** Local calendar date YYYY-MM-DD */
  date: string
  type: StaffLeaveType
  createdAt: string
}

export type StaffBonusBaseSource = 'sales' | 'collected'

/** Staff share within a bonus part or remainder. */
export interface StaffBonusMemberShare {
  staffId: string
  /** Portion within the part (0–100). Equal split when omitted. */
  percent?: number
}

/** One slice of the bonus pool — can contain nested sub-parts. */
export interface StaffBonusPart {
  id: string
  /** Fixed slice amount (top-level parts and fixed sub-parts). */
  amount: number
  /** Portion of parent part (0–100). Used for sub-parts when set. */
  percent?: number
  members?: StaffBonusMemberShare[]
  subParts?: StaffBonusPart[]
}

/** Per-month bonus plan — rounding applies to collected only. */
export interface StaffBonusMonthSettings {
  /** Optional rounded sales-collected figure for bonus pool only. */
  collectedRounded?: number
  /** Pool rate for this month (e.g. 0.25). Falls back to staffCommissionDefaultPercent. */
  poolPercent?: number
  /** Top-level splits of the pool. */
  parts?: StaffBonusPart[]
  /** Staff for any pool amount not covered by parts. */
  remainderMembers?: StaffBonusMemberShare[]
}

export interface AppData {
  openingBalance: number
  openingBankBalance?: number
  /**
   * Sealed cash/bank in the drawer at local 12 AM for each calendar day.
   * Key = YYYY-MM-DD. Once written, Opening (12 AM) for that day stays fixed.
   */
  dayBalances?: Record<string, DayDrawerOpening>
  homePin?: string
  /** Security PIN length — 4 or 6 digits. Defaults to 4. */
  pinLength?: 4 | 6
  theme?: AppTheme
  /** Saved purchase suppliers and their item descriptions. */
  suppliers?: SupplierEntry[]
  reminderAlerts?: ReminderAlertSettings
  /** Customer-level credit/cheque collection reminders. */
  customerReminders?: CustomerReminderMap
  sales: Sale[]
  expenses: Expense[]
  loans?: Loan[]
  staff?: StaffMember[]
  staffLeaves?: StaffLeave[]
  /** Overpaid salary moved from one month to count as paid in the next. */
  staffSalaryAdvances?: StaffSalaryAdvance[]
  /** Default bonus pool % of sales/collected (e.g. 0.25). Staff shares split this pool. */
  staffCommissionDefaultPercent?: number
  /** Per-month bonus rounding and base source (YYYY-MM). */
  staffBonusMonthSettings?: Record<string, StaffBonusMonthSettings>
  /** Recently deleted records — restore from Settings. */
  trash?: TrashedRecord[]
  /** Permanently purged recycle-bin keys (`kind:id`) — survives cloud merge. */
  trashPurgedKeys?: string[]
  /** Customer advance ledger (prepayments and applications). */
  customerAdvances?: CustomerAdvanceLedgerEntry[]
  /**
   * When advance cash counts toward Sales totals:
   * - on_bill: include when advance is used on a generated bill (default)
   * - on_receive: include when the advance is first collected
   */
  advanceSalesCountMode?: 'on_bill' | 'on_receive'
  /** Utilities Billing product catalog (alias → name, unit). */
  billingProducts?: BillingProduct[]
  /** Customer name / phone / address book for Utilities Billing. */
  customerProfiles?: CustomerProfile[]
}

export type TrashKind = 'sale' | 'expense' | 'loan'

export interface TrashedRecord {
  id: string
  kind: TrashKind
  deletedAt: string
  label: string
  amount: number
  snapshot: Sale | Expense | Loan
  /** Split groups — restore/delete together. */
  relatedSaleIds?: string[]
}

/** Cash/bank that was in the drawer at the start of a local calendar day. */
export interface DayDrawerOpening {
  cashOpening: number
  bankOpening: number
  sealedAt: string
}

/** Carry-forward when a month is overpaid — counts as paid in `toMonth`. */
export interface StaffSalaryAdvance {
  id: string
  staffId: string
  fromMonth: string
  toMonth: string
  amount: number
  createdAt: string
  /**
   * `overpaid` — moved from a month that was paid above salary.
   * `unapplied` — moved from a payment balance that was never counted on a month.
   */
  kind?: 'overpaid' | 'unapplied'
}

export const STORAGE_KEY = 'cash-counter-data'
export const LOCAL_UPDATED_AT_KEY = 'cash-counter-local-updated-at'
/** Firebase UID that owns the current local `cash-counter-data` blob. */
export const LOCAL_USER_UID_KEY = 'cash-counter-local-user-uid'
