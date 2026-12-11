const RETURN_SEQ_KEY = 'cash-counter-return-bill-seq'
/** Global sequential counter (one number per return bill document). */
const GLOBAL_KEY = '__global__'

function readSeqMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(RETURN_SEQ_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, number>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function writeSeqMap(map: Record<string, number>) {
  localStorage.setItem(RETURN_SEQ_KEY, JSON.stringify(map))
}

/** Highest allocated return bill number (global). */
export function getLastReturnBillNumber(): number {
  const map = readSeqMap()
  let max = 0
  for (const value of Object.values(map)) {
    const n = Math.floor(Number(value) || 0)
    if (n > max) max = n
  }
  return max
}

/**
 * Allocate the next global return bill number (1, 2, 3, …).
 * Call once per return document — reuse the same number on reprint.
 */
export function allocateReturnBillNumber(_scopeKey?: string): number {
  try {
    const map = readSeqMap()
    const next = Math.max(1, getLastReturnBillNumber() + 1)
    map[GLOBAL_KEY] = next
    writeSeqMap(map)
    return next
  } catch {
    return 1
  }
}

/** Peek at the next number without allocating. */
export function peekReturnBillNumber(_scopeKey?: string): number {
  return Math.max(1, getLastReturnBillNumber() + 1)
}

/** Raise the global counter if data already has a higher stamped number. */
export function noteReturnBillNumberUsed(n: number) {
  const value = Math.floor(Number(n) || 0)
  if (value < 1) return
  try {
    const map = readSeqMap()
    if (value > getLastReturnBillNumber()) {
      map[GLOBAL_KEY] = value
      writeSeqMap(map)
    }
  } catch {
    // ignore
  }
}

export function getReturnBillNumberFromEntries(
  entries: Array<{ returnBillNumber?: number } | null | undefined> | null | undefined,
): number | undefined {
  if (!entries?.length) return undefined
  for (const entry of entries) {
    const n = Math.floor(Number(entry?.returnBillNumber) || 0)
    if (n >= 1) {
      noteReturnBillNumberUsed(n)
      return n
    }
  }
  return undefined
}

/** Stamp a return bill number onto the first line (create or reuse). */
export function stampReturnBillNumberOnEntries<T extends { returnBillNumber?: number }>(
  entries: T[],
  preferred?: number | null,
): { entries: T[]; returnBillNumber: number } {
  if (entries.length === 0) {
    const returnBillNumber =
      preferred != null && preferred >= 1 ? Math.floor(preferred) : allocateReturnBillNumber()
    noteReturnBillNumberUsed(returnBillNumber)
    return { entries, returnBillNumber }
  }

  const existing = getReturnBillNumberFromEntries(entries)
  const returnBillNumber =
    existing ??
    (preferred != null && preferred >= 1 ? Math.floor(preferred) : allocateReturnBillNumber())
  noteReturnBillNumberUsed(returnBillNumber)

  const next = entries.map((entry, index) => {
    if (index === 0) return { ...entry, returnBillNumber }
    if (entry.returnBillNumber != null) {
      const { returnBillNumber: _drop, ...rest } = entry
      return rest as T
    }
    return entry
  })

  return { entries: next, returnBillNumber }
}

/** Compact bill reference for return print headers. */
export function formatReturnSourceBillNumber(sale: {
  id: string
  createdAt: string
}): string {
  const date = new Date(sale.createdAt)
  const stamp = Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'short',
        year: '2-digit',
      }).format(date)
  const shortId = sale.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase()
  return [stamp, shortId].filter(Boolean).join(' · ') || shortId || '—'
}
