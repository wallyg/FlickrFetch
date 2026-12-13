import { readFileSync } from 'fs'
import enableWords from './data/enable1.txt?raw'

// The words used to tell real words from slips (the tag checks; the Caps Lock rule when picking a tag's spelling, #397): the bundled public-domain
// list, plus the Mac's own list when it exists on this computer.
let wordSet: Set<string> | null = null
export function realWords(): Set<string> {
  if (wordSet) return wordSet
  const set = new Set<string>()
  for (const w of enableWords.split('\n')) if (w) set.add(w.trim().toLowerCase())
  try {
    for (const w of readFileSync('/usr/share/dict/words', 'utf-8').split('\n')) if (w) set.add(w.trim().toLowerCase())
  } catch { /* not a Mac, or the file is gone: the bundled list is enough */ }
  wordSet = set
  return set
}
