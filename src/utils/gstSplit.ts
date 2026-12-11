/** Shared GST helpers (avoid circular imports between saleReturns and utilityBilling). */

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100
}

/** Split GST into equal CGST + SGST (odd paise go to SGST). */
export function splitGstHalf(taxAmount: number): { cgstAmount: number; sgstAmount: number } {
  const tax = Math.max(0, roundMoney(taxAmount))
  const cgstAmount = roundMoney(tax / 2)
  const sgstAmount = roundMoney(tax - cgstAmount)
  return { cgstAmount, sgstAmount }
}

export function computeGstOnTaxable(
  taxable: number,
  gstPercent: number,
): {
  gstPercent: number
  taxAmount: number
  cgstAmount: number
  sgstAmount: number
} {
  const pct = Math.max(0, Number(gstPercent) || 0)
  const base = Math.max(0, roundMoney(taxable))
  const taxAmount = pct > 0 ? roundMoney(base * (pct / 100)) : 0
  const { cgstAmount, sgstAmount } = splitGstHalf(taxAmount)
  return { gstPercent: pct, taxAmount, cgstAmount, sgstAmount }
}
