import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import { createPrintMiddleware } from './scripts/print-agent-lib.mjs'

/**
 * After deploy/rebase, git often leaves production `index.html` (hashed /assets/*).
 * Local Vite must serve `/src/main.tsx` or Git source updates never appear.
 */
function ensureDevIndexHtml(): Plugin {
  const sync = (root: string) => {
    const viteIndex = path.join(root, 'index.vite.html')
    const index = path.join(root, 'index.html')
    if (!fs.existsSync(viteIndex)) return
    let current = ''
    try {
      current = fs.readFileSync(index, 'utf8')
    } catch {
      current = ''
    }
    if (!current.includes('/src/main.tsx')) {
      fs.copyFileSync(viteIndex, index)
    }
  }

  return {
    name: 'ensure-dev-index-html',
    configureServer(server) {
      sync(server.config.root)
      server.middlewares.use((req, _res, next) => {
        const url = req.url?.split('?')[0] ?? ''
        if (url === '/' || url === '/index.html') {
          sync(server.config.root)
        }
        next()
      })
    },
  }
}

/** Forwards /__pinelabs-api → Pine Labs cloud (X-Pinelabs-Target header). Dev/preview only. */
function pinelabsApiProxy(): Plugin {
  const handler = (
    req: import('http').IncomingMessage,
    res: import('http').ServerResponse,
    next: () => void,
  ) => {
    if (req.url !== '/__pinelabs-api' || req.method !== 'POST') {
      next()
      return
    }

    const target = String(req.headers['x-pinelabs-target'] ?? '').replace(/\/+$/, '')
    if (!target || !/^https?:\/\//i.test(target)) {
      res.statusCode = 400
      res.end('Missing or invalid X-Pinelabs-Target header')
      return
    }

    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      let parsed: URL
      try {
        parsed = new URL(target)
      } catch {
        res.statusCode = 400
        res.end('Invalid Pine Labs URL')
        return
      }

      const lib = parsed.protocol === 'https:' ? https : http
      const proxyReq = lib.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: parsed.pathname + parsed.search || '/',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': body.length,
          },
        },
        (proxyRes) => {
          const out: Buffer[] = []
          proxyRes.on('data', (c) => out.push(c))
          proxyRes.on('end', () => {
            res.statusCode = proxyRes.statusCode ?? 502
            res.setHeader('Content-Type', proxyRes.headers['content-type'] ?? 'application/json')
            res.end(Buffer.concat(out))
          })
        },
      )
      proxyReq.on('error', (err) => {
        res.statusCode = 502
        res.end(err.message)
      })
      proxyReq.write(body)
      proxyReq.end()
    })
  }

  return {
    name: 'pinelabs-api-proxy',
    configureServer(server) {
      server.middlewares.use(handler)
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler)
    },
  }
}

/** Forwards /__tally-api → Tally HTTP server (X-Tally-Target header). Dev/preview only. */
function tallyApiProxy(): Plugin {
  const handler = (
    req: import('http').IncomingMessage,
    res: import('http').ServerResponse,
    next: () => void,
  ) => {
    if (req.url !== '/__tally-api' || req.method !== 'POST') {
      next()
      return
    }

    const target = String(req.headers['x-tally-target'] ?? '').replace(/\/+$/, '')
    if (!target || !/^https?:\/\//i.test(target)) {
      res.statusCode = 400
      res.end('Missing or invalid X-Tally-Target header')
      return
    }

    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      let parsed: URL
      try {
        parsed = new URL(target)
      } catch {
        res.statusCode = 400
        res.end('Invalid Tally URL')
        return
      }

      const lib = parsed.protocol === 'https:' ? https : http
      const proxyReq = lib.request(
        {
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: parsed.pathname + parsed.search || '/',
          method: 'POST',
          headers: { 'Content-Type': 'text/xml', 'Content-Length': body.length },
        },
        (proxyRes) => {
          const out: Buffer[] = []
          proxyRes.on('data', (c) => out.push(c))
          proxyRes.on('end', () => {
            res.statusCode = proxyRes.statusCode ?? 502
            res.end(Buffer.concat(out))
          })
        },
      )
      proxyReq.on('error', (err) => {
        res.statusCode = 502
        res.end(err.message)
      })
      proxyReq.write(body)
      proxyReq.end()
    })
  }

  return {
    name: 'tally-api-proxy',
    configureServer(server) {
      server.middlewares.use(handler)
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler)
    },
  }
}

/** Lists OS printers and silent-prints via /__print__ (dev/preview). */
function printAgentApi(): Plugin {
  const middleware = createPrintMiddleware('/__print__')
  return {
    name: 'print-agent-api',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // Production: https://dashboard.shalimarfashions.com/
  base: '/',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    watch: {
      awaitWriteFinish: {
        stabilityThreshold: 800,
        pollInterval: 100,
      },
      ignored: [
        '**/functions/**',
        '**/docs/**',
        '**/dist/**',
        '**/.git/**',
        '**/terminals/**',
        '**/.env',
        '**/.env.*',
        '**/index.html',
        '**/index.vite.html',
        '**/tsconfig.json',
        '**/tsconfig.*.json',
        '**/vite.config.ts',
        '**/pages-root/**',
        '**/scripts/**',
      ],
    },
  },
  optimizeDeps: {
    entries: ['index.html'],
    include: [
      'react',
      'react-dom',
      'react-router-dom',
      'firebase/app',
      'firebase/auth',
      'firebase/firestore',
      'firebase/functions',
      'pdfjs-dist/legacy/build/pdf.mjs',
    ],
    // Heavy / flaky packages — discovering them during cold start can ETIMEDOUT on Desktop/iCloud.
    exclude: ['tesseract.js', 'fast-xml-parser', 'xlsx'],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/firebase')) return 'firebase'
          if (id.includes('node_modules/tesseract.js')) return 'ocr'
          if (id.includes('node_modules/pdfjs-dist')) return 'pdfjs'
          if (
            id.includes('node_modules/react') ||
            id.includes('node_modules/react-dom') ||
            id.includes('node_modules/react-router') ||
            id.includes('node_modules/scheduler')
          ) {
            return 'vendor'
          }
        },
      },
    },
  },
  plugins: [
    react(),
    ...(command === 'serve' ? [ensureDevIndexHtml()] : []),
    pinelabsApiProxy(),
    tallyApiProxy(),
    printAgentApi(),
    {
      name: 'html-cache-bust',
      transformIndexHtml(html) {
        if (command !== 'build') return html
        return html.replace(
          '<head>',
          `<head>
    <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate" />
    <meta http-equiv="Pragma" content="no-cache" />
    <meta http-equiv="Expires" content="0" />
    <!-- build ${new Date().toISOString()} -->`,
        )
      },
    },
  ],
}))
