import { useLayoutEffect, useRef, type RefObject } from 'react'

// The lists of one screen share a scrolling box, so a list you pick would open as far down as the last one was (#764, 3.43). Give the box this ref, and it goes
// back to its first row when `key` changes: the list, Open / In plan / Marked fine, the filter or the sort. Never on a library update, on Show more, or on coming
// back to the screen, where your place is kept (#679).
export function useToTop(key: string): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement | null>(null), last = useRef(key)
  useLayoutEffect(() => {
    if (last.current === key) return
    last.current = key
    if (box.current) box.current.scrollTop = 0
  }, [key])
  return box
}
