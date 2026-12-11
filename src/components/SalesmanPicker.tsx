import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { StaffMember } from '../types'
import { searchSalesStaff } from '../utils/salesman'
import Portal from './Portal'
import './SalesmanPicker.css'

export type SalesmanPickerHandle = {
  focus: () => void
  toggle: () => void
  close: () => void
}

interface SalesmanPickerProps {
  staff: StaffMember[]
  value?: string
  onChange: (staffId: string | null) => void
  compact?: boolean
  disabled?: boolean
  /** Show the control even when no sales persons are marked yet. */
  alwaysShow?: boolean
  emptyLabel?: string
  id?: string
  shortcutHint?: string
}

type MenuPos = { top: number; left: number; width: number }

const SalesmanPicker = forwardRef<SalesmanPickerHandle, SalesmanPickerProps>(
  function SalesmanPicker(
    {
      staff,
      value,
      onChange,
      compact = false,
      disabled = false,
      alwaysShow = false,
      emptyLabel = 'Add',
      id,
      shortcutHint,
    },
    ref,
  ) {
    const selected = staff.find((member) => member.id === value)
    const [open, setOpen] = useState(false)
    const [focused, setFocused] = useState(false)
    const [draft, setDraft] = useState(selected?.name ?? '')
    const [highlight, setHighlight] = useState(0)
    const [menuPos, setMenuPos] = useState<MenuPos | null>(null)
    const rootRef = useRef<HTMLDivElement>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const menuRef = useRef<HTMLDivElement>(null)
    const listRef = useRef<HTMLUListElement>(null)
    const openRef = useRef(false)
    openRef.current = open

    const matches = useMemo(() => searchSalesStaff(staff, draft), [staff, draft])

    useImperativeHandle(ref, () => ({
      focus: () => {
        const input = inputRef.current
        if (!input) return
        input.focus()
        input.select()
        setOpen(true)
      },
      toggle: () => {
        if (openRef.current) {
          setOpen(false)
          return
        }
        const input = inputRef.current
        if (!input) return
        input.focus()
        input.select()
        setOpen(true)
      },
      close: () => setOpen(false),
    }))

    useEffect(() => {
      if (focused) return
      setDraft(selected?.name ?? '')
    }, [selected?.name, value, focused])

    useEffect(() => {
      setHighlight(0)
    }, [draft, matches.length, open])

    function updateMenuPosition() {
      const input = inputRef.current
      if (!input) return
      const rect = input.getBoundingClientRect()
      const width = Math.max(compact ? 168 : rect.width, 160)
      let left = rect.left
      if (left + width > window.innerWidth - 8) {
        left = Math.max(8, window.innerWidth - width - 8)
      }
      setMenuPos({ top: rect.bottom + 4, left, width })
    }

    useLayoutEffect(() => {
      if (!open) {
        setMenuPos(null)
        return
      }
      updateMenuPosition()
    }, [open, compact, draft, matches.length])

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
      if (!open || !listRef.current) return
      const active = listRef.current.querySelector<HTMLElement>('[data-highlight="true"]')
      active?.scrollIntoView({ block: 'nearest' })
    }, [highlight, open, matches.length])

    if (!alwaysShow && staff.length === 0 && !value) return null

    function pick(member: StaffMember) {
      onChange(member.id)
      setDraft(member.name)
      setOpen(false)
      inputRef.current?.focus()
    }

    function clearSelection() {
      onChange(null)
      setDraft('')
      setOpen(true)
      inputRef.current?.focus()
    }

    function commitHighlight() {
      if (matches.length === 0) return
      const member = matches[highlight] ?? matches[0]
      if (member) pick(member)
    }

    const menu =
      open && menuPos ? (
        <Portal>
          <div
            ref={menuRef}
            className={`salesman-picker-menu salesman-picker-menu--portal ${compact ? 'salesman-picker-menu--history' : ''}`}
            role="listbox"
            id={id ? `${id}-list` : undefined}
            style={{
              top: menuPos.top,
              left: menuPos.left,
              width: menuPos.width,
            }}
            onMouseDown={(event) => event.preventDefault()}
          >
            {staff.length === 0 ? (
              <p className="salesman-picker-hint">Add sales persons in Superman first.</p>
            ) : matches.length === 0 ? (
              <p className="salesman-picker-empty">No match.</p>
            ) : (
              <ul ref={listRef} className="salesman-picker-list">
                {matches.map((member, index) => (
                  <li key={member.id}>
                    <button
                      type="button"
                      className={`salesman-picker-option ${
                        member.id === value ? 'salesman-picker-option--active' : ''
                      } ${index === highlight ? 'salesman-picker-option--highlight' : ''}`}
                      data-highlight={index === highlight ? 'true' : undefined}
                      role="option"
                      aria-selected={index === highlight}
                      onMouseEnter={() => setHighlight(index)}
                      onClick={() => pick(member)}
                    >
                      {member.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {value ? (
              <button type="button" className="salesman-picker-clear" onClick={clearSelection}>
                Clear
              </button>
            ) : null}
          </div>
        </Portal>
      ) : null

    return (
      <div
        ref={rootRef}
        className={`salesman-picker ${compact ? 'salesman-picker--history' : 'salesman-picker--counter'}${
          focused ? ' salesman-picker--focused' : ''
        }${selected ? ' salesman-picker--filled' : ''}`}
      >
        <input
          ref={inputRef}
          id={id}
          type="text"
          className={`salesman-picker-input ${compact ? 'salesman-picker-input--history' : ''} ${
            selected ? '' : 'salesman-picker-input--empty'
          }`}
          value={draft}
          disabled={disabled}
          placeholder={emptyLabel}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={id ? `${id}-list` : undefined}
          aria-autocomplete="list"
          aria-label="Salesman"
          onChange={(event) => {
            const next = event.target.value
            setDraft(next)
            setOpen(true)
            if (!next.trim()) onChange(null)
          }}
          onFocus={() => {
            setFocused(true)
            setOpen(true)
          }}
          onBlur={() => {
            setFocused(false)
            setOpen(false)
            setDraft(selected?.name ?? '')
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              event.stopPropagation()
              setOpen(true)
              setHighlight((i) => Math.min(i + 1, Math.max(0, matches.length - 1)))
              return
            }
            if (event.key === 'ArrowUp') {
              event.preventDefault()
              event.stopPropagation()
              setOpen(true)
              setHighlight((i) => Math.max(i - 1, 0))
              return
            }
            if (event.key === 'Enter') {
              if (!open || matches.length === 0) return
              event.preventDefault()
              event.stopPropagation()
              commitHighlight()
              return
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              setOpen(false)
              setDraft(selected?.name ?? '')
              return
            }
          }}
        />
        {shortcutHint ? (
          <span className="salesman-picker-shortcut" aria-hidden="true">
            {shortcutHint}
          </span>
        ) : null}
        {menu}
      </div>
    )
  },
)

export default SalesmanPicker
