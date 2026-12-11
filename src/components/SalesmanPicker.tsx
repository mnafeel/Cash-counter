import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { StaffMember } from '../types'
import { searchSalesStaff } from '../utils/salesman'
import Portal from './Portal'
import './SalesmanPicker.css'

interface SalesmanPickerProps {
  staff: StaffMember[]
  value?: string
  onChange: (staffId: string | null) => void
  compact?: boolean
  disabled?: boolean
  /** Show the control even when no sales persons are marked yet. */
  alwaysShow?: boolean
  emptyLabel?: string
}

type MenuPos = { top: number; left: number; width: number }

export default function SalesmanPicker({
  staff,
  value,
  onChange,
  compact = false,
  disabled = false,
  alwaysShow = false,
  emptyLabel = 'Salesman',
}: SalesmanPickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [menuPos, setMenuPos] = useState<MenuPos | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const selected = staff.find((member) => member.id === value)
  const matches = useMemo(() => searchSalesStaff(staff, query), [staff, query])

  function updateMenuPosition() {
    const btn = btnRef.current
    if (!btn) return
    const rect = btn.getBoundingClientRect()
    const width = Math.max(compact ? 168 : rect.width, 160)
    let left = compact ? rect.left : rect.left
    if (left + width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - width - 8)
    }
    const top = rect.bottom + 4
    setMenuPos({ top, left, width })
  }

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null)
      return
    }
    updateMenuPosition()
  }, [open, compact])

  useEffect(() => {
    if (!open) return
    const onDoc = (event: MouseEvent) => {
      const target = event.target as Node
      if (rootRef.current?.contains(target)) return
      if (menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onReposition = () => updateMenuPosition()
    document.addEventListener('mousedown', onDoc)
    window.addEventListener('resize', onReposition)
    window.addEventListener('scroll', onReposition, true)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      window.removeEventListener('resize', onReposition)
      window.removeEventListener('scroll', onReposition, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    const id = window.setTimeout(() => searchRef.current?.focus(), 0)
    return () => window.clearTimeout(id)
  }, [open])

  if (!alwaysShow && staff.length === 0 && !value) return null

  const menu = open && menuPos ? (
    <Portal>
      <div
        ref={menuRef}
        className={`salesman-picker-menu salesman-picker-menu--portal ${compact ? 'salesman-picker-menu--history' : ''}`}
        role="listbox"
        style={{
          top: menuPos.top,
          left: menuPos.left,
          width: menuPos.width,
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <input
          ref={searchRef}
          className="salesman-picker-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search sales person"
          aria-label="Search salesman"
        />
        {staff.length === 0 ? (
          <p className="salesman-picker-hint">Add sales persons in Superman first.</p>
        ) : matches.length === 0 ? (
          <p className="salesman-picker-empty">No match.</p>
        ) : (
          <ul className="salesman-picker-list">
            {matches.map((member) => (
              <li key={member.id}>
                <button
                  type="button"
                  className={`salesman-picker-option ${member.id === value ? 'salesman-picker-option--active' : ''}`}
                  onClick={() => {
                    onChange(member.id)
                    setOpen(false)
                  }}
                >
                  {member.name}
                </button>
              </li>
            ))}
          </ul>
        )}
        {value ? (
          <button
            type="button"
            className="salesman-picker-clear"
            onClick={() => {
              onChange(null)
              setOpen(false)
            }}
          >
            Clear
          </button>
        ) : null}
      </div>
    </Portal>
  ) : null

  return (
    <div
      ref={rootRef}
      className={`salesman-picker ${compact ? 'salesman-picker--history' : 'salesman-picker--counter'}`}
    >
      <button
        ref={btnRef}
        type="button"
        className={`salesman-picker-btn ${compact ? 'salesman-picker-btn--history' : ''} ${selected ? '' : 'salesman-picker-btn--empty'}`}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation()
          setOpen((next) => !next)
        }}
      >
        <span className="salesman-picker-name">{selected?.name ?? emptyLabel}</span>
        <span className="salesman-picker-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {menu}
    </div>
  )
}
