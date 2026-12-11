import {
  getPrinterSettings,
  resolveEffectiveOutputMode,
  type PrintOutputMode,
} from './printerSettings'
import {
  htmlToPdfViaAgent,
  isPrintAgentOnline,
  listSystemPrinters,
  printHtmlViaAgent,
  savePdfBlob,
} from './printerBridge'

function openPdfInTab(blob: Blob): boolean {
  const url = URL.createObjectURL(blob)
  const opened = window.open(url, '_blank', 'noopener,noreferrer')
  if (!opened) {
    URL.revokeObjectURL(url)
    return false
  }
  // Keep the blob alive while the tab loads.
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000)
  return true
}

function isIosLikeDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  if (/iPad|iPhone|iPod/i.test(ua)) return true
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

function printViaVisibleIframe(html: string, autoPrint: boolean): Promise<'dialog' | 'preview'> {
  return new Promise((resolve) => {
    const blob = new Blob([html], { type: 'text/html' })
    const url = URL.createObjectURL(blob)
    const frame = document.createElement('iframe')
    frame.style.position = 'fixed'
    frame.style.right = '0'
    frame.style.bottom = '0'
    frame.style.width = '1px'
    frame.style.height = '1px'
    frame.style.opacity = '0.01'
    frame.style.border = '0'
    frame.style.zIndex = '2147483647'
    frame.setAttribute('aria-hidden', 'true')
    frame.src = url
    document.body.appendChild(frame)

    const previousTitle = document.title
    document.title = '\u200b'

    const cleanup = () => {
      document.title = previousTitle
      window.setTimeout(() => {
        if (document.body.contains(frame)) frame.remove()
        URL.revokeObjectURL(url)
      }, 1500)
    }

    let finished = false
    const triggerPrint = () => {
      if (finished) return
      finished = true
      const win = frame.contentWindow
      if (!win) {
        cleanup()
        resolve('preview')
        return
      }
      try {
        win.document.title = '\u200b'
      } catch {
        // ignore
      }
      if (!autoPrint) {
        cleanup()
        resolve('preview')
        return
      }
      const onAfterPrint = () => {
        win.removeEventListener('afterprint', onAfterPrint)
        cleanup()
      }
      win.addEventListener('afterprint', onAfterPrint)
      try {
        win.focus()
        win.print()
        resolve('dialog')
      } catch {
        cleanup()
        resolve('preview')
      }
      window.setTimeout(cleanup, 60_000)
    }

    frame.onload = () => {
      const win = frame.contentWindow
      if (!win) {
        triggerPrint()
        return
      }
      try {
        win.document.title = '\u200b'
      } catch {
        // ignore
      }
      win.requestAnimationFrame(() => {
        win.requestAnimationFrame(() => {
          window.setTimeout(triggerPrint, isIosLikeDevice() ? 250 : 0)
        })
      })
    }

    window.setTimeout(() => {
      if (!finished) triggerPrint()
    }, isIosLikeDevice() ? 900 : 400)
  })
}

export type PrintHtmlResult = 'agent' | 'pdf' | 'dialog' | 'preview' | 'cancelled' | 'failed'

export type PrintHtmlOptions = {
  autoPrint?: boolean
  /** Prefer the saved default printer via the local print service (no new tab). */
  preferDirectPrinter?: boolean
  /** Suggested download / tab name when opening a PDF. */
  pdfFileName?: string
}

async function openAsPdf(html: string, fileName: string): Promise<PrintHtmlResult> {
  try {
    const pdf = await htmlToPdfViaAgent(html)
    if (pdf) {
      // Settings → PDF: open the file immediately (fast path).
      if (openPdfInTab(pdf)) return 'pdf'
      const saved = await savePdfBlob(pdf, fileName)
      if (saved === 'cancelled') return 'cancelled'
      return 'pdf'
    }
  } catch {
    // Fall through to print dialog (Save as PDF).
  }
  const settings = getPrinterSettings()
  if (!settings.autoOpenPrintDialog) return 'failed'
  try {
    return await printViaVisibleIframe(html, true)
  } catch {
    return 'failed'
  }
}

async function printerIsUsable(printerName: string): Promise<boolean> {
  if (!printerName.trim()) return false
  if (!(await isPrintAgentOnline())) return false
  try {
    const printers = await listSystemPrinters()
    return printers.some((row) => row.name === printerName)
  } catch {
    return false
  }
}

function confirmConvertToPdf(): boolean {
  return window.confirm('Printer not found. Shall I convert to PDF?')
}

/**
 * Print or open PDF based on Settings → Print.
 * - Default mode is PDF.
 * - Printer mode uses the saved default when available.
 * - If the user manually selected a printer and it is unavailable, ask before PDF.
 * - If printer mode was not manually locked and the printer is down, auto-use PDF.
 */
export async function printHtmlReportAsync(
  html: string,
  options?: PrintHtmlOptions,
): Promise<PrintHtmlResult> {
  const autoPrint = options?.autoPrint !== false
  const preferDirect = options?.preferDirectPrinter !== false
  const fileName = options?.pdfFileName?.trim() || 'document.pdf'
  const settings = getPrinterSettings()
  const printerName = settings.preferredPrinterName.trim()
  const online = await isPrintAgentOnline()
  const usable = online && (await printerIsUsable(printerName))
  const effective: PrintOutputMode = resolveEffectiveOutputMode(settings, usable)

  if (!autoPrint) {
    try {
      return await printViaVisibleIframe(html, false)
    } catch {
      return 'failed'
    }
  }

  // Settings → PDF (or auto-fallback): open PDF directly.
  if (effective === 'pdf' || settings.outputMode === 'pdf') {
    return openAsPdf(html, fileName)
  }

  // Settings → physical printer.
  if (preferDirect && printerName && usable) {
    try {
      const sent = await printHtmlViaAgent(html, printerName)
      if (sent) return 'agent'
    } catch {
      // Ask / fall through below.
    }
  }

  // Printer unavailable: never silently clear a manual printer preference.
  if (settings.printerManuallySelected || settings.outputMode === 'printer') {
    if (!confirmConvertToPdf()) return 'cancelled'
    return openAsPdf(html, fileName)
  }

  return openAsPdf(html, fileName)
}

/** Fire-and-forget wrapper for reports that do not need a result. */
export function printHtmlReport(html: string, options?: PrintHtmlOptions): void {
  void printHtmlReportAsync(html, options)
}
