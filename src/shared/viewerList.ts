/**
 * The photos the viewer steps through, when the album behind it changes while a photo is open (#823): more loaded, or the order settled. It stays on
 * the same photo. A photo that has left the album's list (just downloaded, or its title changed, with a filter on) keeps its place in the list it was
 * opened from, and what has loaded since joins the end, so Next still reaches it. Null when nothing changes.
 */
export function followList<T extends { id: string }>(shown: T[], list: T[], index: number): { list: T[]; index: number } | null {
  if (shown === list) return null
  const at = shown.findIndex(p => p.id === list[index]?.id)
  if (at !== -1) return { list: shown, index: at }
  const have = new Set(list.map(p => p.id)), more = shown.filter(p => !have.has(p.id))
  return list[index] && more.length ? { list: [...list, ...more], index } : null
}
