import { getPrinterSettings } from './printerSettings'

export type DiscoveredPrinter = {
  name: string
  isDefault?: boolean
}

const SAME_ORIGIN_BASE = '/__print__'
const AGENT_PORTS = [17823, 17824, 17825]

type PrintEndpoint =
  | { kind: 'same-origin'; base: string }
  | { kind: 'agent'; base: string }

function agentBase(port: number): string {
  return `http://127.0.0.1:${port}`
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.headers || {}),
    },
  })
  if (!response.ok) {
    let message = `Request failed (${response.status})`
    try {
      const body = (await response.json()) as { error?: string }
      if (body.error) message = body.error
    } catch {
      // ignore
    }
    throw new Error(message)
  }
  const contentType = response.headers.get('content-type') || ''
  if (!contentType.includes('application/json')) {
    throw new Error('Print service unavailable')
  }
  return (await response.json()) as T
}

let cachedEndpoint: PrintEndpoint | null = null

async function probeEndpoint(base: string, kind: PrintEndpoint['kind']): Promise<PrintEndpoint | null> {
  try {
    await fetchJson<{ ok: boolean }>(`${base}/health`, {
      signal: AbortSignal.timeout(900),
    })
    return { kind, base }
  } catch {
    return null
  }
}

export async function findPrintEndpoint(): Promise<PrintEndpoint | null> {
  if (cachedEndpoint != null) {
    const stillUp = await probeEndpoint(cachedEndpoint.base, cachedEndpoint.kind)
    if (stillUp) return stillUp
    cachedEndpoint = null
  }

  // Prefer same-origin Vite/dev middleware — no extra process needed.
  const sameOrigin = await probeEndpoint(SAME_ORIGIN_BASE, 'same-origin')
  if (sameOrigin) {
    cachedEndpoint = sameOrigin
    return sameOrigin
  }

  const results = await Promise.all(
    AGENT_PORTS.map(async (port) => probeEndpoint(agentBase(port), 'agent')),
  )
  const found = results.find((row): row is PrintEndpoint => row != null) ?? null
  cachedEndpoint = found
  return found
}

/** @deprecated use findPrintEndpoint */
export async function findPrintAgentPort(): Promise<number | null> {
  const endpoint = await findPrintEndpoint()
  if (!endpoint || endpoint.kind !== 'agent') return null
  const match = endpoint.base.match(/:(\d+)$/)
  return match ? Number(match[1]) : null
}

export async function isPrintAgentOnline(): Promise<boolean> {
  return (await findPrintEndpoint()) != null
}

export async function listSystemPrinters(): Promise<DiscoveredPrinter[]> {
  const endpoint = await findPrintEndpoint()
  if (!endpoint) return []
  const data = await fetchJson<{ printers?: DiscoveredPrinter[] }>(`${endpoint.base}/printers`)
  return (data.printers ?? [])
    .map((row) => ({
      name: String(row.name || '').trim(),
      isDefault: Boolean(row.isDefault),
    }))
    .filter((row) => row.name)
}

export async function printHtmlViaAgent(html: string, printerName: string): Promise<boolean> {
  const endpoint = await findPrintEndpoint()
  if (!endpoint) return false
  await fetchJson<{ ok: boolean }>(`${endpoint.base}/print`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ html, printerName }),
  })
  return true
}

/** Persist one-sided (no duplex) on the OS printer used by Cash Counter. */
export async function forcePrinterOneSidedViaAgent(printerName: string): Promise<boolean> {
  const name = printerName.trim()
  if (!name) return false
  const endpoint = await findPrintEndpoint()
  if (!endpoint) return false
  try {
    await fetchJson<{ ok: boolean }>(`${endpoint.base}/one-sided`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ printerName: name }),
    })
    return true
  } catch {
    return false
  }
}

/** Convert HTML to a PDF blob via the local print service. */
export async function htmlToPdfViaAgent(html: string): Promise<Blob | null> {
  const endpoint = await findPrintEndpoint()
  if (!endpoint) return null
  const response = await fetch(`${endpoint.base}/pdf`, {
    method: 'POST',
    headers: {
      Accept: 'application/pdf',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ html }),
  })
  if (!response.ok) {
    let message = `PDF failed (${response.status})`
    try {
      const body = (await response.json()) as { error?: string }
      if (body.error) message = body.error
    } catch {
      // ignore
    }
    throw new Error(message)
  }
  const contentType = response.headers.get('content-type') || ''
  if (!contentType.includes('application/pdf')) {
    throw new Error('Print service did not return a PDF')
  }
  return response.blob()
}

type SaveFilePickerWindow = Window & {
  showSaveFilePicker?: (options?: {
    suggestedName?: string
    types?: Array<{
      description?: string
      accept: Record<string, string[]>
    }>
  }) => Promise<FileSystemFileHandle>
}

export type SavePdfResult = 'saved' | 'downloaded' | 'cancelled'

/**
 * Save a PDF to a user-chosen location when the File System Access API is
 * available; otherwise trigger an instant browser download (no preview tab).
 */
export async function savePdfBlob(
  blob: Blob,
  fileName = 'document.pdf',
): Promise<SavePdfResult> {
  const safeName = fileName.trim() || 'document.pdf'
  const win = window as SaveFilePickerWindow

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: safeName,
        types: [
          {
            description: 'PDF document',
            accept: { 'application/pdf': ['.pdf'] },
          },
        ],
      })
      const writable = await handle.createWritable()
      await writable.write(blob)
      await writable.close()
      return 'saved'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'cancelled'
      }
      // Unsupported / permission error — fall through to download.
    }
  }

  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = safeName
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return 'downloaded'
}

/** @deprecated use savePdfBlob — kept for any callers that only need a download. */
export function openPdfBlob(blob: Blob, fileName = 'document.pdf'): void {
  void savePdfBlob(blob, fileName)
}

/** Prefer the saved default printer; otherwise the OS default from the agent list. */
export function resolveDefaultPrinterName(
  printers: DiscoveredPrinter[],
  preferredName = getPrinterSettings().preferredPrinterName,
): string {
  const preferred = preferredName.trim()
  if (preferred && printers.some((row) => row.name === preferred)) return preferred
  const systemDefault = printers.find((row) => row.isDefault)?.name
  if (systemDefault) return systemDefault
  return preferred || printers[0]?.name || ''
}
