import { amountInIndianRupeesWords } from './amountInWords'
import { formatMoney } from './format'
import { getPrinterSettings } from './printerSettings'
import { printHtmlReportAsync } from './printHtmlReport'
import type { SaleReturnGridRow } from './saleReturns'
import { saleReturnLineSubtotal } from './saleReturns'

export type ReturnBillPrintInput = {
  customerName?: string
  /** @deprecated unused on the printed bill */
  estimateName?: string
  /** @deprecated unused on the printed bill */
  billNumber?: string
  /** Sequential return document number (printed as the digits only, e.g. 25). */
  returnNumber?: number | string
  rows: SaleReturnGridRow[]
  itemsSubtotal: number
  discountAmount: number
  taxAmount: number
  gstPercent?: number
  cgstAmount?: number
  sgstAmount?: number
  grandTotal: number
  printedAt?: string
}

/**
 * Layout budget for A4 return bills (millimetres).
 * Items stay on the current page until the totals box no longer fits.
 */
const LAYOUT = {
  sheetHeightMm: 271,
  headingMm: 7,
  metaMm: 14,
  theadMm: 7,
  /** Compact line height like a normal shop bill (~5mm). */
  rowMm: 5,
  footerMm: 38,
} as const

function frameInnerHeightMm(): number {
  return LAYOUT.sheetHeightMm - LAYOUT.headingMm
}

function rowsThatFit(reservedAboveMm: number, reservedBelowMm: number): number {
  const available =
    frameInnerHeightMm() - reservedAboveMm - LAYOUT.theadMm - reservedBelowMm
  return Math.max(0, Math.floor(available / LAYOUT.rowMm))
}

/** One page: name block + items + totals. */
function capacitySinglePage(): number {
  return rowsThatFit(LAYOUT.metaMm, LAYOUT.footerMm)
}

/** First page when more pages follow: name block + items only. */
function capacityFirstPageItemsOnly(): number {
  return rowsThatFit(LAYOUT.metaMm, 0)
}

/** Middle pages: items only inside the border box. */
function capacityMiddlePageItemsOnly(): number {
  return rowsThatFit(0, 0)
}

/** Last page after a page break: items + totals (no name block). */
function capacityLastPageWithTotals(): number {
  return rowsThatFit(0, LAYOUT.footerMm)
}

/**
 * Split rows across pages so totals stay with the last items.
 * Everything stays on one page when it fits; otherwise items move only
 * when the totals box would not fit on the current page.
 */
export function paginateReturnBillRows<T>(rows: T[]): T[][] {
  const total = rows.length
  if (total === 0) return [[]]

  const singleCap = capacitySinglePage()
  if (total <= singleCap) {
    return [rows]
  }

  const firstCap = Math.max(1, capacityFirstPageItemsOnly())
  const middleCap = Math.max(1, capacityMiddlePageItemsOnly())
  const lastCap = Math.max(1, capacityLastPageWithTotals())

  const pageSizes: number[] = []
  let remaining = total

  while (remaining > lastCap) {
    const isFirst = pageSizes.length === 0
    const pageCap = isFirst ? firstCap : middleCap
    // Fill this page only; leftover beyond lastCap means another items page follows.
    const take = Math.max(1, Math.min(pageCap, remaining - 1))
    pageSizes.push(take)
    remaining -= take
  }

  // More than a single page with name + totals, but still ≤ lastCap without name:
  // move enough items so the totals box fits on the following page.
  if (pageSizes.length === 0 && remaining > singleCap) {
    const take = Math.max(1, Math.min(firstCap, remaining - 1))
    pageSizes.push(take)
    remaining -= take
  }

  pageSizes.push(remaining)

  const pages: T[][] = []
  let offset = 0
  for (const size of pageSizes) {
    pages.push(rows.slice(offset, offset + size))
    offset += size
  }
  return pages
}

/** Approximate single-page item count when name block and totals both fit. */
export const RETURN_BILL_ITEMS_PER_PAGE = capacitySinglePage()

function formatBillDate(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso))
}

function formatReturnNumberValue(value: number | string | undefined): string {
  if (value == null || value === '') return '—'
  const raw = String(value).trim()
  const stripped = raw.replace(/^r\s*(number|no\.?)\s*:?\s*/i, '').trim()
  const digits = stripped.replace(/[^\d]/g, '')
  if (digits) return String(Math.max(1, Math.floor(Number(digits)) || 1))
  return stripped || '—'
}

function formatQtyValue(quantity: number): string {
  if (Number.isInteger(quantity)) return String(quantity)
  const rounded = Math.round(quantity * 100) / 100
  return String(rounded)
}

const BILL_STYLES = `
  * { box-sizing: border-box; }
  @page {
    size: A4;
    margin: 8mm 10mm 12mm;
  }
  html, body {
    margin: 0;
    padding: 0;
    color: #161616;
    font-family: "Segoe UI", "Helvetica Neue", Helvetica, Arial, sans-serif;
    font-size: 11.5px;
    line-height: 1.3;
    background: #fff;
  }
  .sheet {
    width: 190mm;
    max-width: 190mm;
    margin: 0 auto;
    /* One sheet = one printed page. Prevents an empty overflow page. */
    height: 271mm;
    max-height: 271mm;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .sheet + .sheet {
    margin-top: 0;
  }
  .heading {
    margin: 0 0 3px;
    padding: 0;
    flex: 0 0 auto;
    text-align: center;
    font-size: 14px;
    font-weight: 800;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: #111;
  }
  .frame {
    border: 2px solid #1a1a1a;
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    height: 100%;
    background: #fff;
    overflow: hidden;
  }
  .meta {
    display: grid;
    grid-template-columns: 1.35fr 0.9fr;
    align-items: center;
    flex: 0 0 auto;
    min-height: 42px;
    padding: 0 12px 0 12px;
    border-bottom: 1.5px solid #1a1a1a;
    background: #fff;
  }
  .meta-left {
    min-width: 0;
    display: flex;
    align-items: center;
  }
  .meta-right {
    justify-self: end;
    width: max-content;
    max-width: 100%;
    text-align: left;
    padding-right: 20px;
  }
  .meta-line {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: #161616;
    line-height: 1.35;
  }
  .meta-line + .meta-line {
    margin-top: 2px;
  }
  .meta-line .lbl,
  .meta-line .val {
    font-size: 12px;
    font-weight: 600;
    color: #111;
  }
  .meta-line .lbl {
    font-weight: 700;
    margin-right: 4px;
  }
  .meta-line--rno .val {
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.02em;
    color: #000;
  }
  .items-wrap {
    flex: 1 1 auto;
    min-height: 0;
    position: relative;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .v-rules {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 2;
  }
  .v-rules i {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 0;
    border-left: 1.25px solid #1a1a1a;
  }
  .v-rules i:nth-child(1) { left: 7%; }
  .v-rules i:nth-child(2) { left: 52%; }
  .v-rules i:nth-child(3) { left: 60%; }
  .v-rules i:nth-child(4) { left: 73%; }
  .v-rules i:nth-child(5) { left: 86%; }
  table.items {
    width: 100%;
    /* Natural row height only — never stretch rows to fill the page. */
    height: auto;
    border-collapse: collapse;
    table-layout: fixed;
    position: relative;
    z-index: 1;
    flex: 0 0 auto;
  }
  table.items th,
  table.items td {
    border-right: none;
    border-bottom: none;
    padding: 1px 5px;
    vertical-align: middle;
    background: transparent;
    line-height: 1.25;
  }
  table.items thead th {
    border-bottom: 1.5px solid #1a1a1a;
    background: transparent;
    font-size: 9.5px;
    font-weight: 800;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    text-align: center;
    color: #222;
    padding-top: 3px;
    padding-bottom: 3px;
    line-height: 1.2;
  }
  table.items th.sl,
  table.items td.sl {
    width: 7%;
    text-align: center;
    font-weight: 700;
    white-space: nowrap;
  }
  table.items th.sl {
    font-size: 8.5px;
    letter-spacing: 0.01em;
    padding-left: 2px;
    padding-right: 2px;
  }
  table.items th.item,
  table.items td.item {
    width: 45%;
    text-align: left;
  }
  table.items td.item {
    font-weight: 600;
  }
  table.items th.unit,
  table.items td.unit {
    width: 8%;
    text-align: center;
  }
  table.items th.rate,
  table.items td.rate,
  table.items th.qty,
  table.items td.qty,
  table.items th.total,
  table.items td.total {
    width: 13.333%;
    text-align: right;
    white-space: nowrap;
  }
  table.items td.total {
    font-weight: 800;
  }
  table.items tr.item-row td {
    height: 5mm;
    max-height: 5mm;
  }
  /* Empty space under items (keeps the frame tall) without stretching product rows. */
  .items-fill {
    flex: 1 1 auto;
    min-height: 0;
  }
  .footer {
    display: grid;
    grid-template-columns: 1.2fr 0.95fr;
    flex: 0 0 auto;
    border-top: 2px solid #1a1a1a;
    margin-top: 0;
    background: #fff;
  }
  .footer-left {
    padding: 10px 12px 12px;
    border-right: 2px solid #1a1a1a;
  }
  .words-label {
    margin: 0 0 4px;
    font-size: 9.5px;
    font-weight: 800;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: #444;
  }
  .words-value {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.4;
  }
  .footer-right {
    padding: 10px 12px 12px;
  }
  .totals-row {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    padding: 2px 0;
    font-size: 10.5px;
  }
  .totals-row span { color: #444; font-weight: 600; }
  .totals-row strong {
    font-weight: 700;
    white-space: nowrap;
    color: #222;
  }
  .totals-row--discount {
    border-top: 1px solid #1a1a1a;
    margin-top: 2px;
    padding-top: 5px;
  }
  .totals-row--grand {
    margin-top: 5px;
    padding-top: 7px;
    border-top: 1.5px solid #1a1a1a;
    font-size: 14.5px;
  }
  .totals-row--grand span,
  .totals-row--grand strong {
    font-weight: 900;
    color: #000;
  }
  .page-foot {
    display: none;
  }
  @media print {
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .sheet {
      break-after: page;
      page-break-after: always;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .sheet:last-child {
      break-after: auto;
      page-break-after: auto;
    }
  }
  @media screen {
    .sheet + .sheet {
      margin-top: 16px;
      border-top: 1px dashed #ccc;
      padding-top: 16px;
      height: auto;
      max-height: none;
    }
    .sheet {
      height: auto;
      max-height: none;
      min-height: 271mm;
    }
    .frame {
      min-height: 255mm;
    }
  }
`

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function renderItemRows(
  lines: SaleReturnGridRow[],
  startIndex: number,
): string {
  return lines
    .map((row, index) => {
      const amount = saleReturnLineSubtotal(row.quantity, row.rate)
      return `<tr class="item-row">
        <td class="sl">${startIndex + index + 1}</td>
        <td class="item">${escapeHtml(row.itemName.trim())}</td>
        <td class="unit">Nos</td>
        <td class="rate">${escapeHtml(formatMoney(row.rate))}</td>
        <td class="qty">${escapeHtml(formatQtyValue(row.quantity))}</td>
        <td class="total">${escapeHtml(formatMoney(amount))}</td>
      </tr>`
    })
    .join('')
}

function renderItemsTable(itemRowsHtml: string): string {
  return `<div class="items-wrap">
        <div class="v-rules" aria-hidden="true">
          <i></i><i></i><i></i><i></i><i></i>
        </div>
        <table class="items">
          <thead>
            <tr>
              <th class="sl">SL&nbsp;NO</th>
              <th class="item">Item</th>
              <th class="unit">Unit</th>
              <th class="rate">Rate</th>
              <th class="qty">Qty</th>
              <th class="total">Total</th>
            </tr>
          </thead>
          <tbody>
            ${itemRowsHtml || ''}
          </tbody>
        </table>
        <div class="items-fill" aria-hidden="true"></div>
      </div>`
}

export function buildReturnBillHtml(input: ReturnBillPrintInput): string {
  const printedAt = input.printedAt ?? new Date().toISOString()
  const customer = (input.customerName ?? '').trim() || 'Walk-in'
  const returnNo = formatReturnNumberValue(input.returnNumber)
  const lines = input.rows.filter(
    (row) => row.itemName.trim() && row.quantity > 0 && row.rate >= 0,
  )
  const finalLabel = 'Grand Total'
  const pages = paginateReturnBillRows(lines)
  const pageCount = Math.max(1, pages.length)

  const taxBlock =
    input.taxAmount > 0.01
      ? (input.cgstAmount ?? 0) > 0.005 || (input.sgstAmount ?? 0) > 0.005
        ? `<div class="totals-row"><span>CGST${input.gstPercent != null && input.gstPercent > 0 ? ` (${escapeHtml(String(input.gstPercent / 2))}%)` : ''}</span><strong>${escapeHtml(formatMoney(input.cgstAmount ?? 0))}</strong></div>
          <div class="totals-row"><span>SGST${input.gstPercent != null && input.gstPercent > 0 ? ` (${escapeHtml(String(input.gstPercent / 2))}%)` : ''}</span><strong>${escapeHtml(formatMoney(input.sgstAmount ?? 0))}</strong></div>`
        : `<div class="totals-row"><span>Tax</span><strong>${escapeHtml(formatMoney(input.taxAmount))}</strong></div>`
      : ''

  const discountBlock =
    input.discountAmount > 0.01
      ? `<div class="totals-row totals-row--discount"><span>Discount</span><strong>− ${escapeHtml(formatMoney(input.discountAmount))}</strong></div>`
      : ''

  const words = amountInIndianRupeesWords(input.grandTotal)

  const footerHtml = `<footer class="footer">
        <div class="footer-left">
          <p class="words-label">Total in Words</p>
          <p class="words-value">${escapeHtml(words)}</p>
        </div>
        <div class="footer-right">
          <div class="totals-row"><span>Total</span><strong>${escapeHtml(formatMoney(input.itemsSubtotal))}</strong></div>
          ${taxBlock}
          ${discountBlock}
          <div class="totals-row totals-row--grand"><span>${finalLabel}</span><strong>${escapeHtml(formatMoney(input.grandTotal))}</strong></div>
        </div>
      </footer>`

  const metaHtml = `<section class="meta" aria-label="Customer details">
        <div class="meta-left">
          <p class="meta-line"><span class="lbl">Name :</span><span class="val">${escapeHtml(customer)}</span></p>
        </div>
        <div class="meta-right">
          <p class="meta-line meta-line--rno"><span class="lbl">R NO:</span><span class="val">${escapeHtml(returnNo)}</span></p>
          <p class="meta-line"><span class="lbl">Date :</span><span class="val">${escapeHtml(formatBillDate(printedAt))}</span></p>
        </div>
      </section>`

  let serialOffset = 0
  const sheets = pages
    .map((pageLines, pageIndex) => {
      const isFirst = pageIndex === 0
      const isLast = pageIndex === pageCount - 1
      const startIndex = serialOffset
      serialOffset += pageLines.length
      const itemRowsHtml = renderItemRows(pageLines, startIndex)
      const frameClass = isLast ? 'frame frame--last' : 'frame'

      return `<div class="sheet">
    <h1 class="heading">Return Bill</h1>
    <div class="${frameClass}">
      ${isFirst ? metaHtml : ''}
      ${renderItemsTable(itemRowsHtml)}
      ${isLast ? footerHtml : ''}
    </div>
  </div>`
    })
    .join('\n')

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="author" content="" />
  <title>&#8203;</title>
  <style>${BILL_STYLES}</style>
</head>
<body>
  ${sheets}
</body>
</html>`
}

/** Open the return bill on screen in the same layout used for printing. */
export async function viewReturnBill(input: ReturnBillPrintInput) {
  const html = buildReturnBillHtml(input)
  return openVisibleReturnBillPreview(html)
}

function openVisibleReturnBillPreview(html: string): Promise<'preview'> {
  return new Promise((resolve) => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const overlay = document.createElement('div')
    overlay.setAttribute('role', 'dialog')
    overlay.setAttribute('aria-modal', 'true')
    overlay.setAttribute('aria-label', 'Return bill')
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483646',
      'display:flex',
      'flex-direction:column',
      'gap:0.55rem',
      'padding:clamp(0.55rem,1.6vw,1.1rem)',
      'background:rgba(10,10,12,0.78)',
      'backdrop-filter:blur(6px)',
    ].join(';')

    const bar = document.createElement('div')
    bar.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;gap:0.75rem;flex-shrink:0'

    const title = document.createElement('p')
    title.textContent = 'Return Bill'
    title.style.cssText =
      'margin:0;color:#f4f1ea;font:700 0.95rem/1.2 "Segoe UI",system-ui,sans-serif;letter-spacing:0.04em;text-transform:uppercase'

    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.textContent = 'Close'
    closeBtn.style.cssText = [
      'appearance:none',
      'border:1px solid rgba(255,255,255,0.22)',
      'background:rgba(255,255,255,0.08)',
      'color:#f7f4ee',
      'border-radius:999px',
      'padding:0.4rem 0.95rem',
      'font:600 0.82rem/1 "Segoe UI",system-ui,sans-serif',
      'cursor:pointer',
    ].join(';')

    const frame = document.createElement('iframe')
    frame.title = 'Return bill preview'
    frame.style.cssText =
      'flex:1 1 auto;width:100%;min-height:0;border:0;border-radius:10px;background:#fff;box-shadow:0 18px 48px rgba(0,0,0,0.35)'
    frame.srcdoc = html

    const finish = () => {
      document.removeEventListener('keydown', onKey)
      if (document.body.contains(overlay)) overlay.remove()
      document.body.style.overflow = previousOverflow
      resolve('preview')
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish()
    }

    closeBtn.addEventListener('click', finish)
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) finish()
    })
    document.addEventListener('keydown', onKey)

    bar.append(title, closeBtn)
    overlay.append(bar, frame)
    document.body.appendChild(overlay)
    closeBtn.focus()
  })
}

export async function printReturnBill(input: ReturnBillPrintInput) {
  const settings = getPrinterSettings()
  return printHtmlReportAsync(buildReturnBillHtml(input), {
    autoPrint: settings.autoOpenPrintDialog !== false,
    preferDirectPrinter: true,
    pdfFileName: 'return-bill.pdf',
  })
}
