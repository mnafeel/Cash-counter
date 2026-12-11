/**
 * Shared print helpers for the Vite middleware and standalone print agent.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export async function listPrintersWindows() {
  const ps = `
    $ErrorActionPreference = 'Stop'
    Get-Printer | Select-Object Name, PrinterStatus, @{N='isDefault';E={ $_.Default }} | ConvertTo-Json -Compress
  `
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', ps],
    { windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
  )
  const raw = stdout.trim()
  if (!raw) return []
  const parsed = JSON.parse(raw)
  const rows = Array.isArray(parsed) ? parsed : [parsed]
  return rows
    .map((row) => ({
      name: String(row.Name || '').trim(),
      isDefault: Boolean(row.isDefault),
    }))
    .filter((row) => row.name)
}

export async function listPrintersUnix() {
  let defaultName = ''
  try {
    const { stdout } = await execFileAsync('lpstat', ['-d'])
    const match = stdout.match(/system default destination:\s*(.+)$/im)
    defaultName = (match?.[1] || '').trim()
  } catch {
    // ignore
  }
  const { stdout } = await execFileAsync('lpstat', ['-a'])
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const name = line.split(/\s+/)[0]
      return { name, isDefault: name === defaultName }
    })
    .filter((row) => row.name)
}

export async function listPrinters() {
  if (process.platform === 'win32') return listPrintersWindows()
  return listPrintersUnix()
}

function findChromeLikeBinary() {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'),
          path.join(process.env['PROGRAMFILES(X86)'] || '', 'Google/Chrome/Application/chrome.exe'),
          path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
          path.join(process.env.PROGRAMFILES || '', 'Microsoft/Edge/Application/msedge.exe'),
          path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']

  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      if (candidate.includes('/') || candidate.includes('\\')) {
        if (fs.existsSync(candidate)) return candidate
      } else {
        return candidate
      }
    } catch {
      // try next
    }
  }
  return null
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: 'ignore',
      windowsHide: true,
      shell: process.platform === 'win32' && !command.endsWith('.exe'),
    })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${command} exited with code ${code}`))
    })
  })
}

async function htmlToPdf(html, pdfPath) {
  const browser = findChromeLikeBinary()
  if (!browser) {
    throw new Error('Chrome or Edge not found. Install Chrome/Edge to print return bills.')
  }
  const dir = path.dirname(pdfPath)
  const htmlPath = path.join(dir, `cash-counter-print-${Date.now()}.html`)
  fs.writeFileSync(htmlPath, html, 'utf8')
  const fileUrl = `file://${htmlPath.replace(/\\/g, '/')}`
  try {
    await run(browser, [
      '--headless=new',
      '--disable-gpu',
      '--no-pdf-header-footer',
      `--print-to-pdf=${pdfPath}`,
      fileUrl,
    ])
  } finally {
    try {
      fs.unlinkSync(htmlPath)
    } catch {
      // ignore
    }
  }
  if (!fs.existsSync(pdfPath)) {
    throw new Error('Failed to create PDF for printing.')
  }
}

/**
 * Stamp real page numbers ("Page 1 of 2") onto each PDF page.
 * CSS counters are unreliable in Chrome headless print-to-PDF.
 */
async function stampPdfPageNumbers(pdfBuffer) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const doc = await PDFDocument.load(pdfBuffer)
  // Clear metadata so print/PDF viewers do not show the app title.
  doc.setTitle('Return Bill')
  doc.setAuthor('')
  doc.setSubject('')
  doc.setCreator('')
  doc.setProducer('')
  doc.setKeywords([])
  const pages = doc.getPages()
  const total = pages.length
  if (total < 1) return Buffer.from(await doc.save())
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const size = 11
  const color = rgb(0.22, 0.22, 0.22)

  for (let i = 0; i < total; i += 1) {
    const page = pages[i]
    const { width } = page.getSize()
    const label = `Page ${i + 1} of ${total}`
    const textWidth = font.widthOfTextAtSize(label, size)
    page.drawText(label, {
      x: Math.max(24, (width - textWidth) / 2),
      y: 16,
      size,
      font,
      color,
    })
  }

  return Buffer.from(await doc.save())
}

/** Build a PDF buffer from HTML (Chrome/Edge headless), with correct page numbers. */
export async function htmlToPdfBuffer(html) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cash-counter-pdf-'))
  const pdfPath = path.join(dir, 'document.pdf')
  try {
    await htmlToPdf(html, pdfPath)
    const raw = fs.readFileSync(pdfPath)
    try {
      return await stampPdfPageNumbers(raw)
    } catch {
      return raw
    }
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

async function forcePrinterOneSidedUnix(printerName) {
  // Persist CUPS defaults so every future job is one-sided from this printer.
  // Include vendor keys (Canon CNDuplex, Brother BRDuplex, generic Duplex).
  const attempts = [
    ['-p', printerName, '-o', 'sides=one-sided'],
    ['-p', printerName, '-o', 'Duplex=None'],
    ['-p', printerName, '-o', 'duplex=none'],
    ['-p', printerName, '-o', 'CNDuplex=None'],
    ['-p', printerName, '-o', 'BRDuplex=None'],
    ['-p', printerName, '-o', 'BRDuplex=OFF'],
  ]
  for (const args of attempts) {
    try {
      await execFileAsync('lpoptions', args)
    } catch {
      // Option may not exist on this driver — try the next.
    }
  }
}

async function forcePrinterOneSidedWindows(printerName) {
  const safePrinter = printerName.replace(/'/g, "''")
  const ps = `
    $ErrorActionPreference = 'Stop'
    $printer = '${safePrinter}'
    try {
      Set-PrintConfiguration -PrinterName $printer -DuplexingMode OneSided -ErrorAction Stop
      @{ ok = $true; mode = 'OneSided' } | ConvertTo-Json -Compress
    } catch {
      @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
    }
  `
  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      { windowsHide: true, maxBuffer: 1024 * 1024 },
    )
  } catch {
    // Driver may not expose duplex configuration.
  }
}

/** Make this printer always print one-sided (persists on the OS printer). */
export async function forcePrinterOneSided(printerName) {
  const name = String(printerName || '').trim()
  if (!name) return false
  if (process.platform === 'win32') {
    await forcePrinterOneSidedWindows(name)
    return true
  }
  await forcePrinterOneSidedUnix(name)
  return true
}

async function printPdfWindows(pdfPath, printerName) {
  const safePrinter = printerName.replace(/'/g, "''")
  const safeFile = pdfPath.replace(/'/g, "''")
  // Always leave the printer on OneSided — do not restore two-sided afterwards.
  await forcePrinterOneSidedWindows(printerName)
  const ps = `
    $ErrorActionPreference = 'Stop'
    $printer = '${safePrinter}'
    $file = '${safeFile}'
    try {
      Set-PrintConfiguration -PrinterName $printer -DuplexingMode OneSided -ErrorAction SilentlyContinue
    } catch {}
    Start-Process -FilePath $file -Verb PrintTo -ArgumentList $printer -WindowStyle Hidden -Wait
  `
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', ps],
    { windowsHide: true, maxBuffer: 1024 * 1024 },
  )
}

async function printPdfUnix(pdfPath, printerName) {
  await forcePrinterOneSidedUnix(printerName)
  // Per-job flags (multiple names — drivers differ).
  await execFileAsync('lp', [
    '-d',
    printerName,
    '-o',
    'media=A4',
    '-o',
    'sides=one-sided',
    '-o',
    'Duplex=None',
    '-o',
    'duplex=none',
    '-o',
    'CNDuplex=None',
    '-o',
    'BRDuplex=None',
    pdfPath,
  ])
}

export async function printHtml(html, printerName) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cash-counter-print-'))
  const pdfPath = path.join(dir, 'return-bill.pdf')
  try {
    await htmlToPdf(html, pdfPath)
    try {
      const stamped = await stampPdfPageNumbers(fs.readFileSync(pdfPath))
      fs.writeFileSync(pdfPath, stamped)
    } catch {
      // Keep unstamped PDF if stamping fails.
    }
    if (process.platform === 'win32') await printPdfWindows(pdfPath, printerName)
    else await printPdfUnix(pdfPath, printerName)
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Content-Length', Buffer.byteLength(payload))
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
  res.end(payload)
}

function sendOk(res) {
  res.statusCode = 204
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
  res.end()
}

function sendBinary(res, status, buffer, contentType) {
  res.statusCode = status
  res.setHeader('Content-Type', contentType)
  res.setHeader('Content-Length', buffer.length)
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
  res.end(buffer)
}

/**
 * Connect-style middleware for Vite (and the standalone agent).
 * Handles `${basePath}/health|printers|print|pdf`.
 */
export function createPrintMiddleware(basePath = '/__print__') {
  const prefix = basePath.replace(/\/$/, '')

  return async function printMiddleware(req, res, next) {
    const rawUrl = req.url || '/'
    const pathname = rawUrl.split('?')[0] || '/'
    if (prefix ? !pathname.startsWith(prefix) : false) {
      next()
      return
    }
    if (prefix === '' && pathname.startsWith('/__')) {
      next()
      return
    }

    const subPath = prefix ? pathname.slice(prefix.length) || '/' : pathname

    try {
      if (req.method === 'OPTIONS') {
        sendOk(res)
        return
      }

      if (req.method === 'GET' && (subPath === '/health' || subPath === '/')) {
        sendJson(res, 200, { ok: true, platform: process.platform, via: 'vite' })
        return
      }

      if (req.method === 'GET' && subPath === '/printers') {
        const printers = await listPrinters()
        sendJson(res, 200, { printers })
        return
      }

      if (req.method === 'POST' && subPath === '/print') {
        const raw = await readBody(req)
        const body = JSON.parse(raw || '{}')
        const printerName = String(body.printerName || '').trim()
        const html = String(body.html || '')
        if (!printerName) {
          sendJson(res, 400, { error: 'printerName is required' })
          return
        }
        if (!html) {
          sendJson(res, 400, { error: 'html is required' })
          return
        }
        await printHtml(html, printerName)
        sendJson(res, 200, { ok: true, printerName })
        return
      }

      if (req.method === 'POST' && subPath === '/one-sided') {
        const raw = await readBody(req)
        const body = JSON.parse(raw || '{}')
        const printerName = String(body.printerName || '').trim()
        if (!printerName) {
          sendJson(res, 400, { error: 'printerName is required' })
          return
        }
        await forcePrinterOneSided(printerName)
        sendJson(res, 200, { ok: true, printerName, duplex: 'one-sided' })
        return
      }

      if (req.method === 'POST' && subPath === '/pdf') {
        const raw = await readBody(req)
        const body = JSON.parse(raw || '{}')
        const html = String(body.html || '')
        if (!html) {
          sendJson(res, 400, { error: 'html is required' })
          return
        }
        const pdf = await htmlToPdfBuffer(html)
        sendBinary(res, 200, pdf, 'application/pdf')
        return
      }

      sendJson(res, 404, { error: 'Not found' })
    } catch (error) {
      sendJson(res, 500, {
        error: error instanceof Error ? error.message : 'Print agent error',
      })
    }
  }
}

export function startStandalonePrintAgent(port = 17823, host = '127.0.0.1') {
  const middleware = createPrintMiddleware('')
  const server = http.createServer((req, res) => {
    // Standalone paths are /health, /printers, /print (no prefix).
    void middleware(req, res, () => {
      sendJson(res, 404, { error: 'Not found' })
    })
  })
  server.listen(port, host, () => {
    console.log(`Cash Counter print agent listening on http://${host}:${port}`)
  })
  return server
}
