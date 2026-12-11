#!/usr/bin/env node
/**
 * Standalone print helper for Cash Counter (needed for the live website).
 * Local `npm run dev` already lists printers via Vite — this is optional there.
 */
import { startStandalonePrintAgent } from './print-agent-lib.mjs'

const PORT = Number(process.env.CASH_COUNTER_PRINT_PORT || 17823)
startStandalonePrintAgent(PORT, '127.0.0.1')
console.log('Keep this running while using Print on the live dashboard.')
