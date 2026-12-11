import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AppData, ReminderAlertSettings } from '../types'
import { useDeferredSearch } from '../hooks/useDeferredSearch'
import { formatMoney, formatDate } from '../utils/format'
import {
  buildChequeCustomerSummaries,
  buildChequeOverview,
  filterCustomersWithCheque,
  getChequeCustomerSummary,
  searchChequeCustomerSummaries,
  type ChequeCustomerSummary,
} from '../utils/chequeLedger'
import { saleCreditBalanceDue } from '../utils/saleReturns'
import { buildCustomerSummaries } from '../utils/customerLedger'
import { getCustomerReminderAt } from '../utils/customerReminders'
import { evaluateBillReminderAlert, getReminderAlertSettings } from '../utils/billReminders'
import CustomerReminderControl from './CustomerReminderControl'
import BillReminderControl from './BillReminderControl'
import DetailDateFilter, { type DetailDateFilterMode } from './DetailDateFilter'
import { filterByDetailDate } from '../utils/detailDateFilter'
import { toInputDate } from '../utils/salesReport'
import { printChequeDuesReport } from '../utils/duesReport'
import './CustomerDashboard.css'
import Portal from './Portal'
import { PageBackButton, PageCloseButton, PageCorners } from './PageCorners'

export type ChequeListFilter = 'all' | 'cheque'

interface ChequeDashboardProps {
  open: boolean
  onClose: () => void
  data: AppData
  initialCustomer?: string
  initialFilter?: ChequeListFilter
  onSetCustomerReminder: (
    customerName: string,
    kind: 'credit' | 'cheque',
    reminderAt: string | null,
  ) => void
  onSetBillReminder: (saleId: string, reminderAt: string | null, reminderNote?: string | null) => void
  onSaveAlertSettings?: (settings: ReminderAlertSettings) => void
}

export default function ChequeDashboard({
  open,
  onClose,
  data,
  initialCustomer,
  initialFilter = 'cheque',
  onSetCustomerReminder,
  onSetBillReminder,
  onSaveAlertSettings,
}: ChequeDashboardProps) {
  const navigate = useNavigate()
  const { value: query, setValue: setQuery, deferredValue: deferredQuery } = useDeferredSearch()
  const [listFilter, setListFilter] = useState<ChequeListFilter>(initialFilter)
  const [selectedName, setSelectedName] = useState<string | null>(initialCustomer ?? null)
  const [detailDateMode, setDetailDateMode] = useState<DetailDateFilterMode>('all')
  const [detailSelectedDate, setDetailSelectedDate] = useState('')
  const [detailRangeTo, setDetailRangeTo] = useState(() => toInputDate())

  useEffect(() => {
    if (!open) return
    setListFilter(initialFilter)
    setSelectedName(initialCustomer ?? null)
    if (!initialCustomer) setQuery('')
    setDetailDateMode('all')
    setDetailSelectedDate('')
    setDetailRangeTo(toInputDate())
  }, [open, initialFilter, initialCustomer])

  useEffect(() => {
    if (!selectedName) return
    setDetailDateMode('all')
    setDetailSelectedDate('')
    setDetailRangeTo(toInputDate())
  }, [selectedName])

  const chequeOverview = useMemo(() => buildChequeOverview(data), [data])
  const summaries = useMemo(() => buildChequeCustomerSummaries(data), [data])
  const creditPendingByName = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of buildCustomerSummaries(data)) {
      map.set(row.name.trim().toLowerCase(), row.totalCreditPending)
    }
    return map
  }, [data])
  const baseList = useMemo(
    () => (listFilter === 'cheque' ? filterCustomersWithCheque(summaries) : summaries),
    [summaries, listFilter],
  )
  const filtered = useMemo(() => searchChequeCustomerSummaries(baseList, deferredQuery), [baseList, deferredQuery])
  const selected = useMemo(
    () => (selectedName ? getChequeCustomerSummary(summaries, selectedName) : undefined),
    [summaries, selectedName],
  )
  const filteredSelected = useMemo(() => {
    if (!selected) return undefined
    const purchases = filterByDetailDate(
      selected.purchases,
      detailDateMode,
      detailSelectedDate,
      detailRangeTo,
    )
    const chequeBills = filterByDetailDate(
      selected.chequeBills,
      detailDateMode,
      detailSelectedDate,
      detailRangeTo,
    )
    return {
      ...selected,
      purchases,
      chequeBills,
      purchaseCount: purchases.length,
      openChequeCount: chequeBills.length,
    }
  }, [selected, detailDateMode, detailSelectedDate, detailRangeTo])

  if (!open) return null

  return (
    <Portal>
    <div className="customer-overlay" role="dialog" aria-modal="true" aria-label="Cheques">
      <div className="customer-panel page-shell">
        <PageCorners
        left={
          selected ? (
            <PageBackButton onClick={() => setSelectedName(null)} ariaLabel="Back to customers" />
          ) : (
            <PageBackButton onClick={onClose} ariaLabel="Back" />
          )
        }
          right={
            <>
              <button
                type="button"
                className="customer-superman-btn"
                onClick={() => {
                  onClose()
                  navigate('/superman')
                }}
              >
                <span aria-hidden="true">🦸</span>
                <span>Superman</span>
              </button>
              <PageCloseButton onClick={onClose} />
            </>
          }
        />
        <header className="customer-head page-head--corners">
          <h1 className="customer-title">{selected?.name ?? 'Cheque Dashboard'}</h1>
        </header>

        {!selected ? (
          <>
        <div className="customer-total-banner customer-total-banner--cheque">
          <span>Total cheque open</span>
          <strong>{formatMoney(chequeOverview.totalPending)}</strong>
          <small>
            {chequeOverview.customerCount} customers · {chequeOverview.openBillCount} unpaid bills
            · Set date &amp; time reminder on each customer below
          </small>
          <button
            type="button"
            className="customer-dues-pdf-btn"
            disabled={chequeOverview.openBillCount === 0}
            onClick={() => printChequeDuesReport(data)}
          >
            PDF / Print all dues
          </button>
        </div>

            <div className="customer-filter-bar">
              <button
                type="button"
                className={`customer-filter-chip ${listFilter === 'all' ? 'customer-filter-chip--active' : ''}`}
                onClick={() => setListFilter('all')}
              >
                All cheque customers
              </button>
              <button
                type="button"
                className={`customer-filter-chip ${listFilter === 'cheque' ? 'customer-filter-chip--active' : ''}`}
                onClick={() => setListFilter('cheque')}
              >
                Cheque due
              </button>
            </div>

            <div className="customer-search">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  listFilter === 'cheque'
                    ? 'Search customers with open cheque…'
                    : 'Search customer name…'
                }
                aria-label="Search cheque customers"
              />
            </div>

            <div className="customer-body">
              {filtered.length === 0 ? (
                <p className="customer-empty">
                  {listFilter === 'cheque' ? 'No customers with open cheque.' : 'No cheque customers found.'}
                </p>
              ) : (
                <ul className="customer-list">
                  {filtered.map((summary) => (
                    <ChequeListItem
                      key={summary.name}
                      summary={summary}
                      data={data}
                      creditPending={creditPendingByName.get(summary.name.trim().toLowerCase()) ?? 0}
                      showInlineReminder={summary.totalChequePending > 0}
                      onSelect={() => setSelectedName(summary.name)}
                      onSetCustomerReminder={onSetCustomerReminder}
                      onSaveAlertSettings={onSaveAlertSettings}
                    />
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : filteredSelected ? (
          <>
            <DetailDateFilter
              mode={detailDateMode}
              selectedDate={detailSelectedDate}
              rangeTo={detailRangeTo}
              onModeChange={setDetailDateMode}
              onSelectedDateChange={setDetailSelectedDate}
              onRangeToChange={setDetailRangeTo}
            />
            <div className="customer-detail-scroll">
              <ChequeCustomerDetail
                summary={filteredSelected}
                data={data}
                creditPending={creditPendingByName.get(filteredSelected.name.trim().toLowerCase()) ?? 0}
                onSetCustomerReminder={onSetCustomerReminder}
                onSetBillReminder={onSetBillReminder}
                onSaveAlertSettings={onSaveAlertSettings}
              />
            </div>
          </>
        ) : null}
      </div>
    </div>
    </Portal>
  )
}

function ChequeListItem({
  summary,
  data,
  creditPending,
  showInlineReminder,
  onSelect,
  onSetCustomerReminder,
  onSaveAlertSettings,
}: {
  summary: ChequeCustomerSummary
  data: AppData
  creditPending: number
  showInlineReminder: boolean
  onSelect: () => void
  onSetCustomerReminder: ChequeDashboardProps['onSetCustomerReminder']
  onSaveAlertSettings?: ChequeDashboardProps['onSaveAlertSettings']
}) {
  const reminderAt = getCustomerReminderAt(data, summary.name, 'cheque')
  const alertInfo = reminderAt
    ? evaluateBillReminderAlert(reminderAt, 'cheque', getReminderAlertSettings(data))
    : null
  const canSetReminder = showInlineReminder && summary.totalChequePending > 0

  return (
    <li className={`customer-list-row ${canSetReminder ? 'customer-list-row--stack' : ''}`}>
      <button
        type="button"
        className={`customer-list-btn ${summary.totalChequePending > 0 ? 'customer-list-btn--credit' : ''}`}
        onClick={onSelect}
      >
        <strong>{summary.name}</strong>
        <small>
          {summary.purchaseCount} bills · Paid {formatMoney(summary.totalPaid)}
          {summary.totalChequePending > 0
            ? ` · Cheque ${formatMoney(summary.totalChequePending)}`
            : ''}
          {creditPending > 0 ? ` · Credit ${formatMoney(creditPending)}` : ''}{' '}
          · Last {summary.lastPurchaseLabel}
          {alertInfo?.isAlertActive
            ? ` · 🔔 Alert`
            : reminderAt
              ? ` · 🔔 ${formatDate(reminderAt)}`
              : ''}
        </small>
      </button>
      {canSetReminder ? (
        <CustomerReminderControl
          customerName={summary.name}
          reminderAt={reminderAt}
          billKind="cheque"
          data={data}
          onSet={onSetCustomerReminder}
          onSaveAlertSettings={onSaveAlertSettings}
          compact
        />
      ) : null}
    </li>
  )
}

function ChequeCustomerDetail({
  summary,
  data,
  creditPending,
  onSetCustomerReminder,
  onSetBillReminder,
  onSaveAlertSettings,
}: {
  summary: ChequeCustomerSummary
  data: AppData
  creditPending: number
  onSetCustomerReminder: ChequeDashboardProps['onSetCustomerReminder']
  onSetBillReminder: ChequeDashboardProps['onSetBillReminder']
  onSaveAlertSettings?: ChequeDashboardProps['onSaveAlertSettings']
}) {
  const chequeReminderAt = getCustomerReminderAt(data, summary.name, 'cheque')

  return (
    <>
      <div className="customer-detail-head">
        <h2>{summary.name}</h2>
        <p>
          {summary.purchaseCount} purchases in period · {summary.chequeTimes} cheque bills
          {creditPending > 0 ? ` · Credit open ${formatMoney(creditPending)}` : ''} · Last visit{' '}
          {summary.lastPurchaseLabel}
        </p>
        {summary.totalChequePending > 0 ? (
          <button
            type="button"
            className="customer-dues-pdf-btn customer-dues-pdf-btn--inline"
            onClick={() => printChequeDuesReport(data, summary.name)}
          >
            PDF / Print this party
          </button>
        ) : null}
      </div>

      <div className="customer-summary-grid">
        <div className="customer-summary-card customer-summary-card--alert">
          <span>Cheque open</span>
          <strong>{formatMoney(summary.totalChequePending)}</strong>
        </div>
        {creditPending > 0 ? (
          <div className="customer-summary-card customer-summary-card--peer">
            <span>Credit open</span>
            <strong>{formatMoney(creditPending)}</strong>
          </div>
        ) : null}
        <div className="customer-summary-card">
          <span>Open cheque bills</span>
          <strong>{summary.openChequeCount}</strong>
        </div>
        <div className="customer-summary-card">
          <span>Total paid</span>
          <strong>{formatMoney(summary.totalPaid)}</strong>
        </div>
        <div className="customer-summary-card">
          <span>Bill total</span>
          <strong>{formatMoney(summary.totalBillAmount)}</strong>
        </div>
        <div className="customer-summary-card">
          <span>Cheque times</span>
          <strong>{summary.chequeTimes}</strong>
        </div>
        <div className="customer-summary-card">
          <span>Purchases</span>
          <strong>{summary.purchaseCount}</strong>
        </div>
      </div>

      {summary.totalChequePending > 0 ? (
        <CustomerReminderControl
          customerName={summary.name}
          reminderAt={chequeReminderAt}
          billKind="cheque"
          data={data}
          onSet={onSetCustomerReminder}
          onSaveAlertSettings={onSaveAlertSettings}
          compact
        />
      ) : null}

      <div className="customer-body">
        {summary.chequeBills.length > 0 ? (
          <>
            <h3 className="customer-section-title customer-section-title--alert">
              Open cheque · {formatMoney(summary.totalChequePending)}
              {chequeReminderAt ? ` · 🔔 ${formatDate(chequeReminderAt)}` : ''}
            </h3>
            {summary.chequeBills.map((purchase) => {
              const sale = data.sales.find((entry) => entry.id === purchase.id)
              const toPay = sale
                ? saleCreditBalanceDue(sale, data.sales)
                : purchase.chequePending
              return (
              <div key={purchase.id} className="customer-purchase-item customer-purchase-item--credit customer-purchase-item--stack">
                <div className="customer-purchase-head">
                  <strong>Bill {purchase.billDateLabel}</strong>
                  <span>{formatMoney(toPay)}</span>
                </div>
                <div className="customer-purchase-meta">{purchase.payDetail}</div>
              {purchase.paymentHistory ? (
                <div className="customer-purchase-meta customer-purchase-meta--muted">
                  {purchase.paymentHistory}
                </div>
              ) : null}
                <BillReminderControl
                  saleId={purchase.id}
                  reminderAt={sale?.reminderAt}
                  reminderNote={sale?.reminderNote}
                  billKind="cheque"
                  billLabel={`${summary.name} · ${purchase.billDateLabel}`}
                  data={data}
                  onSet={onSetBillReminder}
                  onSaveAlertSettings={onSaveAlertSettings}
                  perBill
                  compact
                />
              </div>
              )
            })}
          </>
        ) : (
          <p className="customer-empty customer-empty--inline">No open cheque for this customer.</p>
        )}

        {creditPending > 0 ? (
          <p className="customer-peer-note" role="status">
            Also credit open · {formatMoney(creditPending)}
          </p>
        ) : null}

        <h3 className="customer-section-title">All cheque purchases</h3>
        {summary.purchases.length === 0 ? (
          <p className="customer-empty">No cheque history.</p>
        ) : (
          summary.purchases.map((purchase) => (
            <div
              key={purchase.id}
              className={`customer-purchase-item ${purchase.chequePending > 0 ? 'customer-purchase-item--credit' : ''}`}
            >
              <div className="customer-purchase-head">
                <strong>Bill {purchase.billDateLabel}</strong>
                <span>{formatMoney(purchase.billAmount)}</span>
              </div>
              <div className="customer-purchase-meta">{purchase.payDetail}</div>
              {purchase.paymentHistory ? (
                <div className="customer-purchase-meta customer-purchase-meta--muted">
                  {purchase.paymentHistory}
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </>
  )
}
