// Opens History from anywhere: the finished box's link and Recent changes… above the lists (#783). The window's main page holds the panel.
const OPEN = 'ff-open-history'
export const openHistory = (): void => { window.dispatchEvent(new Event(OPEN)) }
export function onHistoryAsked(fn: () => void): () => void { window.addEventListener(OPEN, fn); return () => window.removeEventListener(OPEN, fn) }
