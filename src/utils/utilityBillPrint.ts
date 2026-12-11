import { amountInIndianRupeesWords } from './amountInWords'
import { formatMoney } from './format'
import { getPrinterSettings } from './printerSettings'
import { printHtmlReportAsync } from './printHtmlReport'
import { paginateReturnBillRows } from './returnBillPrint'
import type { Sale, SaleBillLine } from '../types'
import { formatProductUnit } from './utilityBilling'

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function formatBillDate(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso))
}

function formatQtyValue(quantity: number): string {
  if (Number.isInteger(quantity)) return String(quantity)
  const rounded = Math.round(quantity * 100) / 100
  return String(rounded)
}

/** Same layout budget as return bills so Estimate Bill matches Return Bill pagination. */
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
    height: 271mm;
    max-height: 271mm;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .sheet + .sheet { margin-top: 0; }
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
    padding: 0 12px;
    border-bottom: 1.5px solid #1a1a1a;
    background: #fff;
  }
  .meta-left { min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 2px; }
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
  .meta-line + .meta-line { margin-top: 2px; }
  .meta-line .lbl,
  .meta-line .val {
    font-size: 12px;
    font-weight: 600;
    color: #111;
  }
  .meta-line .lbl { font-weight: 700; margin-right: 4px; }
  .meta-line--bill .val {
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
  table.items td.item { width: 45%; text-align: left; }
  table.items td.item { font-weight: 600; }
  table.items th.unit,
  table.items td.unit { width: 8%; text-align: center; }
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
  table.items td.total { font-weight: 800; }
  table.items tr.item-row td {
    height: 5mm;
    max-height: 5mm;
  }
  .items-fill { flex: 1 1 auto; min-height: 0; }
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
    color: #161616;
    line-height: 1.35;
  }
  .footer-right { padding: 8px 12px 10px; }
  .totals-row {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    padding: 2px 0;
    font-size: 10.5px;
  }
  .totals-row strong { font-weight: 700; }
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
    .frame { min-height: 255mm; }
  }
`

function renderItemRows(lines: SaleBillLine[], startIndex: number): string {
  return lines
    .map((row, index) => {
      const amount = row.amount > 0 ? row.amount : row.quantity * row.rate
      return `<tr class="item-row">
        <td class="sl">${startIndex + index + 1}</td>
        <td class="item">${escapeHtml(row.itemName.trim())}</td>
        <td class="unit">${escapeHtml(formatProductUnit(row.unit))}</td>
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

export function buildUtilityBillHtml(sale: Sale): string {
  const lines = (sale.billLines ?? []).filter(
    (row) => row.itemName.trim() && row.quantity > 0 && row.rate >= 0,
  )
  const itemsSubtotal = lines.reduce(
    (sum, row) => sum + (row.amount > 0 ? row.amount : row.quantity * row.rate),
    0,
  )
  const discountAmount = sale.discountAmount ?? 0
  const gstPercent = sale.gstPercent ?? 0
  const cgstAmount = sale.cgstAmount ?? 0
  const sgstAmount = sale.sgstAmount ?? 0
  const taxAmount = cgstAmount + sgstAmount
  const grandTotal = sale.billAmount
  const billNo = sale.utilityBillNo != null ? String(sale.utilityBillNo) : '—'
  const customer = sale.customerName?.trim() || 'Walk-in'
  const phone = sale.customerPhone?.trim() || ''
  const printedAt = sale.createdAt
  const half = gstPercent > 0 ? gstPercent / 2 : 0
  const pages = paginateReturnBillRows(lines)
  const pageCount = Math.max(1, pages.length)

  const taxBlock =
    taxAmount > 0.01
      ? `<div class="totals-row"><span>CGST${half ? ` (${escapeHtml(String(half))}%)` : ''}</span><strong>${escapeHtml(formatMoney(cgstAmount))}</strong></div>
          <div class="totals-row"><span>SGST${half ? ` (${escapeHtml(String(half))}%)` : ''}</span><strong>${escapeHtml(formatMoney(sgstAmount))}</strong></div>`
      : ''

  const discountBlock =
    discountAmount > 0.01
      ? `<div class="totals-row totals-row--discount"><span>Discount</span><strong>− ${escapeHtml(formatMoney(discountAmount))}</strong></div>`
      : ''

  const footerHtml = `<footer class="footer">
        <div class="footer-left">
          <p class="words-label">Total in Words</p>
          <p class="words-value">${escapeHtml(amountInIndianRupeesWords(grandTotal))}</p>
        </div>
        <div class="footer-right">
          <div class="totals-row"><span>Total</span><strong>${escapeHtml(formatMoney(itemsSubtotal))}</strong></div>
          ${discountBlock}
          ${taxBlock}
          <div class="totals-row totals-row--grand"><span>Grand Total</span><strong>${escapeHtml(formatMoney(grandTotal))}</strong></div>
        </div>
      </footer>`

  const metaHtml = `<section class="meta" aria-label="Customer details">
        <div class="meta-left">
          <p class="meta-line"><span class="lbl">Name :</span><span class="val">${escapeHtml(customer)}</span></p>
          ${phone ? `<p class="meta-line"><span class="lbl">Phone :</span><span class="val">${escapeHtml(phone)}</span></p>` : ''}
        </div>
        <div class="meta-right">
          <p class="meta-line meta-line--bill"><span class="lbl">Bill NO:</span><span class="val">${escapeHtml(billNo)}</span></p>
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
    <h1 class="heading">Estimate Bill</h1>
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

export async function printUtilityBill(sale: Sale) {
  const settings = getPrinterSettings()
  return printHtmlReportAsync(buildUtilityBillHtml(sale), {
    autoPrint: settings.autoOpenPrintDialog !== false,
    preferDirectPrinter: true,
    pdfFileName: `estimate-bill-${sale.utilityBillNo ?? sale.id.slice(0, 6)}.pdf`,
  })
}
