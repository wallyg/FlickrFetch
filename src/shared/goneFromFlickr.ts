// Whether an error is Flickr saying a photo doesn't exist (#425): shared so Download history can tell "not found" from being offline (code review, 8 Dec)
export function isGoneFromFlickr(err: unknown): boolean {
  const text = err instanceof Error ? err.message : String(err ?? '')
  return /\bphoto\b[^.]*\bnot found\b/i.test(text)
}
