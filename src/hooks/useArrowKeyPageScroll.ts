import { useEffect } from 'react'

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target.isContentEditable
}

function isOverflowScrollable(el: HTMLElement): boolean {
  const style = getComputedStyle(el)
  const oy = style.overflowY
  if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') return false
  return el.scrollHeight > el.clientHeight + 1
}

function findScrollableAncestor(start: HTMLElement | null): HTMLElement | null {
  let node: HTMLElement | null = start
  while (node && node !== document.body && node !== document.documentElement) {
    if (isOverflowScrollable(node)) return node
    node = node.parentElement
  }
  return null
}

function findBestScrollableIn(root: ParentNode | null): HTMLElement | null {
  if (!root) return null
  let best: HTMLElement | null = null
  let bestDelta = 0
  const visit = (el: Element) => {
    if (el instanceof HTMLElement && isOverflowScrollable(el)) {
      const delta = el.scrollHeight - el.clientHeight
      if (delta > bestDelta) {
        bestDelta = delta
        best = el
      }
    }
    for (const child of el.children) visit(child)
  }
  if (root instanceof Element) visit(root)
  else root.childNodes.forEach((n) => {
    if (n instanceof Element) visit(n)
  })
  return best
}

function resolvePageScroller(from: HTMLElement | null): HTMLElement | null {
  const fromAncestor = findScrollableAncestor(from)
  if (fromAncestor) return fromAncestor

  const overlay = document.querySelector('.sale-return-overlay--fullpage')
  if (overlay instanceof HTMLElement && isOverflowScrollable(overlay)) return overlay

  const main = document.querySelector('main')
  const inMain = findBestScrollableIn(main)
  if (inMain) return inMain

  return findBestScrollableIn(document.body)
}

function shouldSkipArrowScroll(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('.sale-return-grid-wrap') ||
      target.closest('[data-arrow-nav="true"]') ||
      target.closest('.expense-name-suggestions') ||
      target.closest('.counter-customer-suggestions'),
  )
}

/**
 * When focus is on buttons/cards (not inputs), ArrowUp/ArrowDown often do nothing
 * because the page scroll lives on an inner overflow container. Scroll that
 * container instead, and clear non-input focus so list items are not "selected".
 */
export function useArrowKeyPageScroll() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      if (isTypingTarget(e.target)) return
      if (shouldSkipArrowScroll(e.target)) return

      const direction = e.key === 'ArrowDown' ? 1 : -1
      const start =
        (e.target instanceof HTMLElement ? e.target : null) ||
        (document.activeElement instanceof HTMLElement ? document.activeElement : null)

      // Let page-specific arrow handlers (Counter lists, Staff, etc.) run first.
      queueMicrotask(() => {
        if (e.defaultPrevented) return
        const scroller = resolvePageScroller(start)
        if (!scroller) return

        const step = Math.min(140, Math.max(56, Math.floor(scroller.clientHeight * 0.14)))
        scroller.scrollBy({ top: direction * step, behavior: 'auto' })

        const active = document.activeElement
        if (
          active instanceof HTMLElement &&
          active !== document.body &&
          !isTypingTarget(active) &&
          !active.closest('.sale-return-grid-wrap')
        ) {
          active.blur()
        }
      })
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
