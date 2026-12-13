import { useEffect, type RefObject } from 'react'

// Cmd+F (Ctrl+F on Windows) jumps to a screen's own search box instead of doing nothing. Only the screen that is
// showing (active) answers, so hidden tabs do not steal it.
export function useFindShortcut(active: boolean, ref: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && ref.current) {
        // A box open on top (Edit title, Edit tag…) owns the keyboard: the list's filter behind it is left alone (3.30 testing)
        const top = [...document.querySelectorAll('[data-dialog]')].pop()
        if (top && !top.contains(ref.current)) return
        e.preventDefault()
        ref.current.focus()
        ref.current.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, ref])
}
