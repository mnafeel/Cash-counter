import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { searchNamesByPrefix } from '../utils/normalExpenseHistory'
import './CustomerNameAutocomplete.css'

export interface CustomerNameAutocompleteProps {
  id?: string
  value: string
  suggestions: string[]
  onChange: (value: string) => void
  placeholder?: string
  label?: string
}

export default function CustomerNameAutocomplete({
  id = 'customer-name-autocomplete',
  value,
  suggestions,
  onChange,
  placeholder = 'Customer name',
  label = 'Customer',
}: CustomerNameAutocompleteProps) {
  const [open, setOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const [listPos, setListPos] = useState<{ top: number; left: number; width: number } | null>(
    null,
  )
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const filtered = useMemo(() => {
    const q = value.trim()
    if (!q) return suggestions.slice(0, 12)
    return searchNamesByPrefix(suggestions, q, 12)
  }, [value, suggestions])

  const showList = open && (filtered.length > 0 || value.trim().length > 0)

  useLayoutEffect(() => {
    if (!showList || !inputRef.current) {
      setListPos(null)
      return
    }
    const place = () => {
      const rect = inputRef.current?.getBoundingClientRect()
      if (!rect) return
      setListPos({
        top: rect.bottom + 4,
        left: rect.left,
        width: rect.width,
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [showList, value, filtered.length])

  useEffect(() => {
    setHighlight(0)
  }, [value, filtered.length])

  useEffect(() => {
    if (!showList || !listRef.current) return
    const active = listRef.current.querySelector<HTMLElement>('[data-highlight="true"]')
    active?.scrollIntoView({ block: 'nearest' })
  }, [highlight, showList])

  function pick(name: string) {
    onChange(name)
    setOpen(false)
    inputRef.current?.focus()
  }

  return (
    <div className="customer-name-ac">
      <label className="customer-name-ac__label" htmlFor={id}>
        {label}
      </label>
      <div className="customer-name-ac__field">
        <input
          ref={inputRef}
          id={id}
          className="customer-name-ac__input"
          value={value}
          onChange={(e) => {
            onChange(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 160)}
          onKeyDown={(e) => {
            if (!showList) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setOpen(true)
              setHighlight((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)))
              return
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault()
              setHighlight((i) => Math.max(i - 1, 0))
              return
            }
            if (e.key === 'Enter' && filtered.length > 0 && open) {
              e.preventDefault()
              const name = filtered[highlight] ?? filtered[0]
              if (name) pick(name)
              return
            }
            if (e.key === 'Escape') {
              setOpen(false)
            }
          }}
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-expanded={showList}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
        />
      </div>
      {showList && listPos
        ? createPortal(
            <ul
              ref={listRef}
              id={`${id}-list`}
              className="customer-name-ac__list customer-name-ac__list--portal"
              role="listbox"
              style={{
                top: listPos.top,
                left: listPos.left,
                width: listPos.width,
              }}
            >
              {filtered.length === 0 ? (
                <li>
                  <p className="customer-name-ac__empty">
                    {value.trim()
                      ? `No saved match — “${value.trim()}” will be used as a new customer`
                      : 'Type a name, or pick from saved customers'}
                  </p>
                </li>
              ) : (
                filtered.map((name, index) => (
                  <li key={name}>
                    <button
                      type="button"
                      className={`customer-name-ac__option${index === highlight ? ' is-active' : ''}`}
                      data-highlight={index === highlight ? 'true' : undefined}
                      role="option"
                      aria-selected={index === highlight}
                      onMouseEnter={() => setHighlight(index)}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        pick(name)
                      }}
                    >
                      {name}
                    </button>
                  </li>
                ))
              )}
            </ul>,
            document.body,
          )
        : null}
    </div>
  )
}
