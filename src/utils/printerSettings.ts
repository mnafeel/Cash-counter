export const PRINTER_SETTINGS_KEY = 'cash-counter-printer-settings'

export type PrintOutputMode = 'pdf' | 'printer'

export interface PrinterSettings {
  /**
   * How jobs are delivered by default.
   * `pdf` downloads a PDF (save picker when available); `printer` sends to the saved default printer.
   */
  outputMode: PrintOutputMode
  /** Default printer chosen from the shop PC list (kept even when unavailable). */
  preferredPrinterName: string
  /**
   * True when the user manually picked a printer in Settings.
   * While true, an unavailable printer does not silently flip outputMode to PDF —
   * print jobs ask: "Printer not found. Shall I convert to PDF?"
   */
  printerManuallySelected: boolean
  /**
   * When true and falling back without a PDF service, open the browser print dialog
   * (Save as PDF). When false, skip the dialog.
   */
  autoOpenPrintDialog: boolean
}

const DEFAULT_SETTINGS: PrinterSettings = {
  outputMode: 'pdf',
  preferredPrinterName: '',
  printerManuallySelected: false,
  autoOpenPrintDialog: true,
}

function normalizeOutputMode(value: unknown): PrintOutputMode {
  return value === 'printer' ? 'printer' : 'pdf'
}

export function getPrinterSettings(): PrinterSettings {
  try {
    const raw = localStorage.getItem(PRINTER_SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<PrinterSettings>
    return {
      outputMode: normalizeOutputMode(parsed.outputMode),
      preferredPrinterName:
        typeof parsed.preferredPrinterName === 'string' ? parsed.preferredPrinterName.trim() : '',
      printerManuallySelected:
        typeof parsed.printerManuallySelected === 'boolean'
          ? parsed.printerManuallySelected
          : Boolean(
              typeof parsed.preferredPrinterName === 'string' &&
                parsed.preferredPrinterName.trim() &&
                normalizeOutputMode(parsed.outputMode) === 'printer',
            ),
      autoOpenPrintDialog:
        typeof parsed.autoOpenPrintDialog === 'boolean'
          ? parsed.autoOpenPrintDialog
          : DEFAULT_SETTINGS.autoOpenPrintDialog,
    }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function setPrinterSettings(next: Partial<PrinterSettings>): PrinterSettings {
  const current = getPrinterSettings()
  const preferredPrinterName = (
    next.preferredPrinterName !== undefined
      ? next.preferredPrinterName
      : current.preferredPrinterName
  )
    .trim()
    .slice(0, 120)

  const merged: PrinterSettings = {
    ...current,
    ...next,
    preferredPrinterName,
    outputMode: normalizeOutputMode(
      next.outputMode !== undefined ? next.outputMode : current.outputMode,
    ),
    printerManuallySelected:
      typeof next.printerManuallySelected === 'boolean'
        ? next.printerManuallySelected
        : current.printerManuallySelected,
  }

  localStorage.setItem(PRINTER_SETTINGS_KEY, JSON.stringify(merged))
  return merged
}

/** Choose PDF when no printer is usable, unless the user manually locked printer mode. */
export function resolveEffectiveOutputMode(
  settings: PrinterSettings,
  printerOnline: boolean,
): PrintOutputMode {
  if (settings.outputMode === 'pdf') return 'pdf'
  if (printerOnline && settings.preferredPrinterName.trim()) return 'printer'
  if (settings.printerManuallySelected) return 'printer'
  return 'pdf'
}
