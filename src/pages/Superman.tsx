import {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import DateFilterBar from '../components/DateFilterBar'
import { PageCorners } from '../components/PageCorners'
import SalesmanPicker from '../components/SalesmanPicker'
import { useCash } from '../context/CashContext'
import { useAppPageBack } from '../hooks/useAppPageBack'
import { useDeferredSearch } from '../hooks/useDeferredSearch'
import { useOpenTiming } from '../hooks/useOpenTiming'
import { formatDate, formatMoney } from '../utils/format'
import { toInputDate } from '../utils/salesReport'
import {
  buildSupermanOverview,
  listActiveStaffForSupermanMark,
  listAssignableSalesStaff,
  type SupermanOverview,
  type SupermanPeriod,
} from '../utils/salesman'
import './Superman.css'

const PERIODS: { id: SupermanPeriod; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'range', label: 'Range' },
  { id: 'all', label: 'All' },
]

export default function Superman() {
  useOpenTiming('Superman', true, false)
  useAppPageBack('/', { route: '/superman' })
  const { data, addStaff, updateStaff, updateSaleStaffId } = useCash()
  const [period, setPeriod] = useState<SupermanPeriod>('today')
  const [fromDate, setFromDate] = useState(toInputDate())
  const [toDate, setToDate] = useState(toInputDate())
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(null)
  const [showUnlisted, setShowUnlisted] = useState(false)
  const [showSalesPersonSetup, setShowSalesPersonSetup] = useState(false)
  const [setupMarks, setSetupMarks] = useState<Record<string, boolean>>({})
  const [setupExtraNames, setSetupExtraNames] = useState<string[]>([])
  const [newPersonName, setNewPersonName] = useState('')
  const { value: query, setValue: setQuery, deferredValue: deferredQuery } = useDeferredSearch()
  const frozenOverviewRef = useRef<SupermanOverview | null>(null)

  const boardData = useDeferredValue(data)
  const liveOverview = useMemo(
    () => buildSupermanOverview(boardData, period, fromDate, toDate),
    [boardData, period, fromDate, toDate],
  )
  useEffect(() => {
    if (!showSalesPersonSetup) frozenOverviewRef.current = liveOverview
  }, [showSalesPersonSetup, liveOverview])
  const overview =
    showSalesPersonSetup && frozenOverviewRef.current
      ? frozenOverviewRef.current
      : liveOverview

  const roster = useMemo(() => listActiveStaffForSupermanMark(data), [data])
  const assignable = useMemo(() => listAssignableSalesStaff(data), [data])
  const selected = overview.staff.find((row) => row.staffId === selectedStaffId) ?? null
  const search = deferredQuery.trim().toLowerCase()

  const setupRoster = useMemo(() => {
    const names = new Set(roster.map((member) => member.name.trim().toLowerCase()))
    const extras = setupExtraNames
      .filter((name) => !names.has(name.trim().toLowerCase()))
      .map((name) => ({
        id: `pending:${name.trim().toLowerCase()}`,
        name,
        monthlySalary: 0,
        createdAt: '',
        active: true,
        isSalesStaff: true,
      }))
    return [...extras, ...roster]
  }, [roster, setupExtraNames])

  const markedSummary = useMemo(() => {
    const names: string[] = []
    for (const member of setupRoster) {
      const on =
        setupMarks[member.id] ??
        (member.id.startsWith('pending:') ? true : member.isSalesStaff === true)
      if (on) names.push(member.name)
    }
    return names
  }, [setupRoster, setupMarks])

  const filteredStaff = overview.staff.filter((row) => {
    if (!search) return true
    if (row.name.toLowerCase().includes(search)) return true
    return row.customers.some((customer) => customer.name.toLowerCase().includes(search))
  })

  const filteredUnlisted = overview.unlistedBills.filter((bill) => {
    if (!search) return true
    const amount = String(Math.round(bill.salesAmount || bill.collected))
    return (
      bill.customerName.toLowerCase().includes(search) ||
      amount.includes(search.replace(/,/g, ''))
    )
  })

  function openSalesPersonSetup() {
    const marks: Record<string, boolean> = {}
    for (const member of listActiveStaffForSupermanMark(data)) {
      marks[member.id] = member.isSalesStaff === true
    }
    setSetupMarks(marks)
    setSetupExtraNames([])
    setNewPersonName('')
    setShowSalesPersonSetup(true)
  }

  function closeSalesPersonSetup() {
    setShowSalesPersonSetup(false)
    setSetupMarks({})
    setSetupExtraNames([])
    setNewPersonName('')
  }

  function toggleSalesPerson(memberId: string, currentlyOn: boolean) {
    const nextOn = !currentlyOn
    setSetupMarks((prev) => ({ ...prev, [memberId]: nextOn }))
    if (memberId.startsWith('pending:')) return
    startTransition(() => {
      updateStaff(memberId, { isSalesStaff: nextOn })
    })
  }

  function submitNewSalesPerson() {
    const name = newPersonName.trim()
    if (!name) return
    setNewPersonName('')
    const existing = (data.staff ?? []).find(
      (member) => member.name.trim().toLowerCase() === name.toLowerCase(),
    )
    if (existing) {
      setSetupMarks((prev) => ({ ...prev, [existing.id]: true }))
      startTransition(() => {
        updateStaff(existing.id, { isSalesStaff: true, active: true })
      })
      return
    }
    setSetupExtraNames((prev) =>
      prev.some((row) => row.trim().toLowerCase() === name.toLowerCase())
        ? prev
        : [name, ...prev],
    )
    startTransition(() => {
      addStaff({ name, monthlySalary: 0, linkExisting: false, isSalesStaff: true })
    })
  }

  return (
    <div className="superman-page page-shell">
      <PageCorners
        right={
          <button
            type="button"
            className={`superman-corner-btn ${showSalesPersonSetup ? 'superman-corner-btn--active' : ''}`}
            onClick={openSalesPersonSetup}
          >
            <span aria-hidden="true">✦</span>
            <span>Sales person</span>
          </button>
        }
      />

      <header className="superman-hero">
        <div>
          <p className="superman-kicker">Superman</p>
          <h1 className="superman-hero-title">Leaderboard</h1>
          <p className="superman-subtitle">
            Collected · same-day · with credit — ranked by sales person.
          </p>
        </div>
        <div className="superman-hero-total">
          <span>Total collected</span>
          <strong>{formatMoney(overview.collected)}</strong>
        </div>
      </header>

      <DateFilterBar
        value={period}
        options={PERIODS}
        onChange={(next) => startTransition(() => setPeriod(next))}
      />
      {period === 'range' ? (
        <div className="superman-range">
          <label>
            From
            <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
          </label>
          <label>
            To
            <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} />
          </label>
        </div>
      ) : null}

      <div className="superman-case-strip">
        <div className="superman-case">
          <span>Sales collected</span>
          <strong>{formatMoney(overview.collected)}</strong>
        </div>
        <div className="superman-case">
          <span>Same-day sales</span>
          <strong>{formatMoney(overview.sameDay)}</strong>
        </div>
        <div className="superman-case">
          <span>With credit</span>
          <strong>{formatMoney(overview.withCredit)}</strong>
        </div>
      </div>

      <input
        className="superman-search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search sales person, customer, or amount"
        aria-label="Search Superman"
      />

      <div className="superman-body">
        <div className="superman-pane">
          <h2 className="superman-section-title">Ranks</h2>
          {filteredStaff.length === 0 ? (
            <p className="superman-empty">Mark sales persons to build the board.</p>
          ) : (
            filteredStaff.map((row, index) => (
              <button
                key={row.staffId}
                type="button"
                className={`superman-rank-card ${selectedStaffId === row.staffId ? 'superman-rank-card--active' : ''}`}
                onClick={() => {
                  setSelectedStaffId(row.staffId)
                  setShowUnlisted(false)
                }}
              >
                <span className="superman-rank-badge">#{index + 1}</span>
                <span className="superman-rank-main">
                  <strong className="superman-staff-name">{row.name}</strong>
                  <span className="superman-rank-metrics">
                    <em>Collected {formatMoney(row.collected)}</em>
                    <em>Same-day {formatMoney(row.sameDay)}</em>
                    <em>Credit {formatMoney(row.withCredit)}</em>
                  </span>
                </span>
              </button>
            ))
          )}

          <button
            type="button"
            className={`superman-rank-card superman-rank-card--unlisted ${showUnlisted ? 'superman-rank-card--active' : ''}`}
            onClick={() => {
              setShowUnlisted(true)
              setSelectedStaffId(null)
            }}
          >
            <span className="superman-rank-badge">—</span>
            <span className="superman-rank-main">
              <strong className="superman-staff-name">Unlisted</strong>
              <span className="superman-rank-metrics">
                <em>{overview.unlistedBillCount} bills</em>
                <em>Collected {formatMoney(overview.unlistedCollected)}</em>
                <em>Credit {formatMoney(overview.unlistedWithCredit)}</em>
              </span>
            </span>
          </button>
        </div>

        <div className="superman-pane">
          {showUnlisted ? (
            <>
              <div className="superman-detail-head">
                <h2 className="superman-section-title">Unlisted bills</h2>
                <span>{filteredUnlisted.length}</span>
              </div>
              <p className="superman-subtitle">Assign or switch a sales person on each bill.</p>
              {filteredUnlisted.length === 0 ? (
                <p className="superman-empty">Every bill in this period has a sales person.</p>
              ) : (
                filteredUnlisted.map((bill) => (
                  <div key={bill.id} className="superman-bill">
                    <div className="superman-bill-top">
                      <strong>{bill.customerName || 'No name'}</strong>
                      <SalesmanPicker
                        compact
                        alwaysShow
                        staff={assignable}
                        value={bill.staffId}
                        onChange={(staffId) =>
                          startTransition(() =>
                            updateSaleStaffId(bill.id, staffId, bill.relatedSaleIds),
                          )
                        }
                      />
                    </div>
                    <span className="superman-bill-meta">
                      {formatDate(bill.at)} · bill {formatMoney(bill.salesAmount)}
                      {bill.collected > 0.01 ? ` · collected ${formatMoney(bill.collected)}` : ''}
                    </span>
                  </div>
                ))
              )}
            </>
          ) : selected ? (
            <>
              <div className="superman-detail-head">
                <h2 className="superman-section-title">{selected.name}</h2>
                <strong>{formatMoney(selected.collected)}</strong>
              </div>
              <div className="superman-case-strip superman-case-strip--detail">
                <div className="superman-case">
                  <span>Collected</span>
                  <strong>{formatMoney(selected.collected)}</strong>
                </div>
                <div className="superman-case">
                  <span>Same-day</span>
                  <strong>{formatMoney(selected.sameDay)}</strong>
                </div>
                <div className="superman-case">
                  <span>With credit</span>
                  <strong>{formatMoney(selected.withCredit)}</strong>
                </div>
              </div>

              <h3 className="superman-section-title">Bills</h3>
              {selected.bills.length === 0 ? (
                <p className="superman-empty">No bills linked yet.</p>
              ) : (
                selected.bills.map((bill) => (
                  <div key={bill.id} className="superman-bill">
                    <div className="superman-bill-top">
                      <strong>{bill.customerName || 'No name'}</strong>
                      <SalesmanPicker
                        compact
                        alwaysShow
                        staff={assignable}
                        value={bill.staffId ?? selected.staffId}
                        onChange={(staffId) =>
                          startTransition(() =>
                            updateSaleStaffId(bill.id, staffId, bill.relatedSaleIds),
                          )
                        }
                      />
                    </div>
                    <span className="superman-bill-meta">
                      {formatDate(bill.at)} · collected {formatMoney(bill.collected)} · same-day{' '}
                      {formatMoney(bill.sameDay)} · with credit {formatMoney(bill.withCredit)}
                    </span>
                  </div>
                ))
              )}
            </>
          ) : (
            <p className="superman-empty">Open a rank or Unlisted to see bills.</p>
          )}
        </div>
      </div>

      {showSalesPersonSetup ? (
        <div
          className="superman-setup-overlay"
          role="presentation"
          onMouseDown={closeSalesPersonSetup}
        >
          <div
            className="superman-setup-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Sales person setup"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="superman-setup-head">
              <div>
                <h2>Sales person</h2>
                <p>Mark who can be attached on bills — or add a new name.</p>
              </div>
              <button
                type="button"
                className="superman-setup-close"
                onClick={closeSalesPersonSetup}
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <form
              className="superman-setup-add"
              onSubmit={(event) => {
                event.preventDefault()
                submitNewSalesPerson()
              }}
            >
              <input
                value={newPersonName}
                onChange={(event) => setNewPersonName(event.target.value)}
                placeholder="New sales person name"
                aria-label="New sales person name"
              />
              <button type="submit">Add</button>
            </form>

            {setupRoster.length === 0 ? (
              <p className="superman-empty">No people yet — add a sales person above.</p>
            ) : (
              <ul className="superman-setup-list">
                {setupRoster.map((member) => {
                  const on =
                    setupMarks[member.id] ??
                    (member.id.startsWith('pending:') ? true : member.isSalesStaff === true)
                  return (
                    <li key={member.id}>
                      <button
                        type="button"
                        className={`superman-setup-row ${on ? 'superman-setup-row--on' : ''}`}
                        aria-pressed={on}
                        onClick={() => toggleSalesPerson(member.id, on)}
                      >
                        <span className="superman-setup-check" aria-hidden="true">
                          {on ? '✓' : ''}
                        </span>
                        <span className="superman-setup-name">{member.name}</span>
                        <span className="superman-setup-tag">{on ? 'Sales person' : 'Off'}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            <p className="superman-mark-summary">
              {markedSummary.length > 0
                ? `${markedSummary.length} active · ${markedSummary.join(', ')}`
                : 'None marked yet'}
            </p>
            <button type="button" className="superman-setup-done" onClick={closeSalesPersonSetup}>
              Done
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
