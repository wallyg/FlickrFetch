// A safety net for the app window at start (UAT 3.27, 9 Dec). Twice the page started loading and stayed blank (about:blank) after a keychain
// prompt held up the start, so "ready to show" never came and only the splash was left on screen. After 10 seconds a page still blank is
// reloaded; after 20 the window is shown whatever happened, so the app is never just a splash.
// ready: "ready to show" has come, so the start went fine; a window that isn't visible then was hidden or minimized by you, and is left alone
export interface StartWindow { getURL: () => string; reload: () => void; show: () => void; isVisible: () => boolean; ready?: () => boolean }

export const RELOAD_AFTER = 10_000
export const SHOW_AFTER = 20_000

export function watchStart(win: StartWindow, later: (ms: number, run: () => void) => void = (ms, run) => { setTimeout(run, ms) }): void {
  later(RELOAD_AFTER, () => {
    const url = win.getURL()
    if (!win.ready?.() && !win.isVisible() && (url === '' || url === 'about:blank')) win.reload()
  })
  later(SHOW_AFTER, () => { if (!win.ready?.() && !win.isVisible()) win.show() })
}
