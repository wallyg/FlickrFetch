// "52 photos", "50 photos and 2 videos" or "3 videos": a count of mixed items worded the way people say it.
export function itemsLabel(total: number, videos: number): string {
  const v = Math.max(0, Math.min(videos || 0, total))
  const p = total - v
  const photos = `${p.toLocaleString()} photo${p === 1 ? '' : 's'}`
  const vids = `${v.toLocaleString()} video${v === 1 ? '' : 's'}`
  return v === 0 ? photos : p === 0 ? vids : `${photos} and ${vids}`
}

/** "1 photo", "12 photos", "1,204 people": a number with its noun, singular when the number is 1 (#511). Give the plural when it isn't one + s. */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`
}
