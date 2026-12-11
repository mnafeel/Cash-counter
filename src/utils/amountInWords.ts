/** Convert a rupee amount to Indian-style words (e.g. "Rupees One Hundred Only"). */
const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
]
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

function twoDigits(n: number): string {
  if (n < 20) return ONES[n]
  const t = Math.floor(n / 10)
  const o = n % 10
  return `${TENS[t]}${o ? ` ${ONES[o]}` : ''}`.trim()
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100)
  const rest = n % 100
  if (h === 0) return twoDigits(rest)
  return `${ONES[h]} Hundred${rest ? ` ${twoDigits(rest)}` : ''}`.trim()
}

function integerToWords(n: number): string {
  if (n === 0) return 'Zero'
  const crore = Math.floor(n / 1_00_00_000)
  const lakh = Math.floor((n % 1_00_00_000) / 1_00_000)
  const thousand = Math.floor((n % 1_00_000) / 1000)
  const hundred = n % 1000
  const parts: string[] = []
  if (crore) parts.push(`${threeDigits(crore)} Crore`)
  if (lakh) parts.push(`${threeDigits(lakh)} Lakh`)
  if (thousand) parts.push(`${threeDigits(thousand)} Thousand`)
  if (hundred) parts.push(threeDigits(hundred))
  return parts.join(' ')
}

export function amountInIndianRupeesWords(amount: number): string {
  const safe = Math.max(0, Math.round(amount * 100) / 100)
  const whole = Math.floor(safe)
  const paise = Math.round((safe - whole) * 100)
  let words = `Rupees ${integerToWords(whole)}`
  if (paise > 0) words += ` and ${twoDigits(paise)} Paise`
  return `${words} Only`
}
