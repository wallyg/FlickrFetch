/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from 'electron'

// The personal audits window (#451, 3.27): only what that page needs. Refresh it, say when it was last refreshed, and keep the photos you ignore.
// The page works in a browser too; there it finds no flickrFetchAudits and keeps ignores in the browser as before.
contextBridge.exposeInMainWorld('flickrFetchAudits', {
  refresh: (): Promise<{ refreshed: boolean }> => ipcRenderer.invoke('auditsWin:refresh'),
  lastRefreshed: (): Promise<number | null> => ipcRenderer.invoke('auditsWin:lastRefreshed'),
  ignored: (): Promise<{ list: string; photo: string; title: string }[]> => ipcRenderer.invoke('auditsWin:ignored'),
  ignore: (list: string, photo: string, title: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:ignore', list, photo, title),
  unignore: (list: string, photo: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:unignore', list, photo),
  // Ignore all / Bring back all on a section, sub-list or group (9 Dec): many photos of one list in one go
  ignoreMany: (list: string, rows: { photo: string; title: string }[]): Promise<number> => ipcRenderer.invoke('auditsWin:ignoreMany', list, rows),
  unignoreMany: (list: string, photos: string[]): Promise<number> => ipcRenderer.invoke('auditsWin:unignoreMany', list, photos),
  // Not a rule on a Rules to consider list (code review 3.27): one line for the suggestion, so it isn't suggested again
  notRule: (rule: string, reason?: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:notRule', rule, reason),
  // Not a rule › one tag inside the other (#457, 3.28): FlickrFetch writes that rule into place-rules.txt
  insideRule: (inside: string, around: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:insideRule', inside, around),
  undoNotRule: (rule: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:undoNotRule', rule),
})

// ── Shown in the window itself (3.35 UAT) ────────────────────────────────────
// The page opens at once and is refreshed behind it; when that ends, a bar offers the newer page instead of reloading under you.
// ⌘F opens a find bar, as in a browser: Enter finds the next match, Shift+Enter the one before, Esc closes it.
const STYLE = 'position:fixed;z-index:2147483647;font:13px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#222;border:1px solid #ccc;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.15);padding:8px 12px;display:flex;gap:8px;align-items:center'
const button = (label: string, go: () => void): HTMLButtonElement => {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = label
  b.style.cssText = 'font:inherit;padding:2px 8px;border:1px solid #bbb;border-radius:6px;background:#f6f6f6;cursor:pointer'
  b.addEventListener('click', go); return b
}
const whenReady = (go: () => void): void => { if (document.body) go(); else window.addEventListener('DOMContentLoaded', go, { once: true }) }

ipcRenderer.on('auditsWin:refreshed', (_e, ok: boolean) => whenReady(() => {
  document.getElementById('ff-refreshed')?.remove()
  const bar = document.createElement('div'); bar.id = 'ff-refreshed'; bar.setAttribute('role', 'status')
  bar.style.cssText = `${STYLE};left:50%;transform:translateX(-50%);bottom:16px`
  const text = document.createElement('span')
  text.textContent = ok ? 'This page is refreshed with your latest library list.' : "Couldn't refresh this page, so it shows your list as it was."
  bar.append(text)
  if (ok) bar.append(button('Show it', () => { void ipcRenderer.invoke('auditsWin:reload') }))
  bar.append(button('Close', () => bar.remove()))
  document.body.append(bar)
}))

let findBar: HTMLDivElement | null = null
let findBox: HTMLInputElement | null = null
let findCount: HTMLSpanElement | null = null
const find = (forward: boolean, next: boolean): void => {
  const text = findBox?.value ?? ''
  if (text) void ipcRenderer.invoke('auditsWin:find', text, forward, next)
  else { void ipcRenderer.invoke('auditsWin:stopFind'); if (findCount) findCount.textContent = '' }
}
const closeFind = (): void => { void ipcRenderer.invoke('auditsWin:stopFind'); findBar?.remove(); findBar = null }
function openFind(): void {
  if (findBar) { findBox?.focus(); findBox?.select(); return }
  findBar = document.createElement('div'); findBar.setAttribute('role', 'search')
  findBar.style.cssText = `${STYLE};top:12px;right:16px`
  findBox = document.createElement('input'); findBox.type = 'search'; findBox.placeholder = 'Find on this page'; findBox.setAttribute('aria-label', 'Find on this page')
  findBox.style.cssText = 'font:inherit;width:220px;padding:2px 6px;border:1px solid #bbb;border-radius:6px'
  findCount = document.createElement('span'); findCount.style.cssText = 'color:#666;min-width:64px'
  // Typing waits a moment before searching, so it doesn't jump on every key (3.35 UAT)
  let wait: ReturnType<typeof setTimeout> | undefined
  findBox.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(() => find(true, false), 300) })
  findBox.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); find(!e.shiftKey, true) }
    if (e.key === 'Escape') { e.preventDefault(); closeFind() }
  })
  findBar.append(findBox, findCount, button('Done', closeFind))
  document.body.append(findBar)
  findBox.focus()
}
ipcRenderer.on('auditsWin:found', (_e, r: { active: number; matches: number }) => {
  // Finding a match takes the keyboard to the page; give it back to the box, with the cursor where it was (3.35 UAT: it lost focus on every key)
  if (findBox && findBar && document.activeElement !== findBox) { const at = findBox.selectionStart ?? findBox.value.length; findBox.focus(); findBox.setSelectionRange(at, at) }
  if (findCount) findCount.textContent = !findBox?.value ? '' : r.matches ? `${r.active} of ${r.matches}` : 'Not found'
})
window.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); whenReady(openFind) }
  else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g' && findBar) { e.preventDefault(); find(!e.shiftKey, true) }
}, true)
