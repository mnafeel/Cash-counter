import type { IncomingMessage, ServerResponse } from 'node:http'

type PrintNext = (err?: unknown) => void

export function createPrintMiddleware(
  basePath?: string,
): (req: IncomingMessage, res: ServerResponse, next: PrintNext) => void | Promise<void>
