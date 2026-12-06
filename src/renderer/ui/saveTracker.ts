import type { PhotoText, TextChange, TextSaveResult } from '../../shared/types'

// Save and next in the title card hands the save over and opens the next photo at once (#407). This keeps track of the saves still on their way
// and of any that did not go through, so the card can say "Saving…" or "Didn't save", offer Try again, and never open a photo while its own save is
// still going. The main process sends them to Flickr one at a time. Kept apart from React and window so it can be tested on its own.

export type SaveTrouble = 'failed' | 'unsure' | 'changed'
export interface BackgroundSave {
  id: number
  photoId: string
  shown: string                                      // the title as it was typed, to name the photo in the line
  boxes: { title?: string; description?: string }    // what was typed in the fields being changed, put back if the photo is opened again to sort it out
  state: 'saving' | 'trouble'
  why?: SaveTrouble
  message?: string
}
export interface SaveRequest { photoId: string; shown: string; boxes: { title?: string; description?: string }; opened: PhotoText; change: TextChange; mayClear: boolean }
type Send = (photoId: string, opened: PhotoText, change: TextChange, mayClear: boolean) => Promise<TextSaveResult>

export const SAVE_FAILED = 'Something went wrong, so this may not have been saved.'

/** What the line says about a save that did not go through. */
export function troubleLine(why: SaveTrouble, message: string): string {
  if (why === 'changed') return 'It changed on Flickr after you opened it, so nothing was sent.'
  if (why === 'unsure') return "Flickr didn't answer, so this may or may not have been saved."
  return message
}

export interface SaveTracker {
  /** Hands a save over; gives its id. */
  send(req: SaveRequest): number
  /** Sends a save that failed again, as it was. Only for a save Flickr turned away: one that may have gone through, or changed, is opened again instead. */
  retry(id: number): void
  dismiss(id: number): void
  /** The card that made these saves has closed: forget them once they are settled (a row's note stays as the record). */
  release(ids: Iterable<number>): void
  entries(): readonly BackgroundSave[]
  /** Resolves once no save of this photo is on its way. */
  waitFor(photoId: string): Promise<void>
  /** Resolves once no save at all is on its way (its result already told everyone). */
  idle(): Promise<void>
  subscribe(fn: () => void): () => void
}

export function saveTracker(sendToFlickr: Send, onResult: (req: SaveRequest, result: TextSaveResult) => void): SaveTracker {
  let list: BackgroundSave[] = []
  let nextId = 1
  const requests = new Map<number, SaveRequest>()
  const released = new Set<number>()
  const listeners = new Set<() => void>()
  const waiters = new Map<string, Array<() => void>>()
  let idlers: Array<() => void> = []
  const changed = (): void => { listeners.forEach(l => l()) }
  const settle = (photoId: string): void => {
    if (list.some(e => e.photoId === photoId && e.state === 'saving')) return
    const w = waiters.get(photoId); waiters.delete(photoId); w?.forEach(done => done())
    if (!list.some(e => e.state === 'saving')) { const all = idlers; idlers = []; all.forEach(done => done()) }
  }
  const go = (id: number): void => {
    const req = requests.get(id)
    if (!req) return
    void sendToFlickr(req.photoId, req.opened, req.change, req.mayClear)
      .catch((): TextSaveResult => ({ ok: false, why: 'failed', message: SAVE_FAILED }))
      .then(r => {
        if (r.ok || released.has(id)) { list = list.filter(e => e.id !== id); requests.delete(id); released.delete(id) }
        else list = list.map(e => (e.id === id ? { ...e, state: 'trouble', why: r.why, message: r.message } : e))
        onResult(req, r)
        changed(); settle(req.photoId)
      })
  }
  return {
    send(req) {
      const id = nextId++
      requests.set(id, req)
      list = [...list, { id, photoId: req.photoId, shown: req.shown, boxes: req.boxes, state: 'saving' }]
      changed()
      go(id)
      return id
    },
    retry(id) {
      const e = list.find(x => x.id === id)
      if (!e || e.state !== 'trouble' || e.why !== 'failed') return
      list = list.map(x => (x.id === id ? { ...x, state: 'saving', why: undefined, message: undefined } : x))
      changed()
      go(id)
    },
    dismiss(id) {
      const e = list.find(x => x.id === id)
      if (!e || e.state === 'saving') return
      list = list.filter(x => x.id !== id); requests.delete(id)
      changed()
    },
    release(ids) {
      const gone = new Set<number>()
      for (const id of ids) { const e = list.find(x => x.id === id); if (!e) continue; if (e.state === 'saving') released.add(id); else gone.add(id) }
      if (!gone.size) return
      list = list.filter(x => !gone.has(x.id)); gone.forEach(id => requests.delete(id))
      changed()
    },
    entries: () => list,
    waitFor(photoId) {
      if (!list.some(e => e.photoId === photoId && e.state === 'saving')) return Promise.resolve()
      return new Promise(done => { waiters.set(photoId, [...(waiters.get(photoId) ?? []), done]) })
    },
    idle() {
      if (!list.some(e => e.state === 'saving')) return Promise.resolve()
      return new Promise(done => { idlers.push(done) })
    },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } }
  }
}
