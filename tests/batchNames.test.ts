import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newBook, noteSaved, placeFor, type FileBook, type WhoseFile } from '../src/main/savePlace'
import type { ConflictBehavior } from '../src/shared/types'

// Two photos in one batch that come out with the same name never replace each other, even with "overwrite" chosen. (Files from earlier downloads:
// saferDownloads346.test.ts.)
const dir = (): string => mkdtempSync(join(tmpdir(), 'ff-batch-'))
const nobody: WhoseFile = { inside: async () => null, recorded: () => null, namesOf: () => [] }
const nameFor = async (folder: string, name: string, photoId: string, behavior: ConflictBehavior, book: FileBook): Promise<string | null> =>
  (await placeFor({ folder, name, ext: 'jpg', photoId, behavior, book, whose: nobody }))?.path.slice(folder.length + 1) ?? null

test('no setting replaces or leaves out a different photo saved earlier in the same batch: it gets _2, _3…', async () => {
  for (const behavior of ['overwrite', 'skip', 'rename'] as const) {
    const d = dir(), book = newBook(), names: string[] = []
    for (const id of ['1', '2', '3']) {
      const n = (await nameFor(d, 'Sunset', id, behavior, book))!
      names.push(n); noteSaved(book, join(d, n), id)
    }
    assert.deepEqual(names, ['Sunset.jpg', 'Sunset_2.jpg', 'Sunset_3.jpg'], behavior)
  }
})
test('names that differ only in capitals, or in how an accent is stored, count as the same name (the Mac does not tell them apart)', async () => {
  const d = dir(), book = newBook()
  noteSaved(book, join(d, 'sunset.jpg'), '1')
  noteSaved(book, join(d, 'Cafe\u0301.jpg'), '1')
  assert.equal(await nameFor(d, 'Sunset', '2', 'overwrite', book), 'Sunset_2.jpg')
  assert.equal(await nameFor(d, 'Caf\u00e9', '2', 'overwrite', book), 'Caf\u00e9_2.jpg')
})
test('every download passes on the files it has saved so far', () => {
  const src = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  const calls = src.match(/downloadToFolder\([^\n]*\)/g) ?? []
  assert.equal(calls.length, 1, 'one loop for every kind of download')
  assert.match(calls[0], /, book, \{ pause: pauseController\.signal \}\)/)
  assert.match(readFileSync(join(process.cwd(), 'src/main/downloadRun.ts'), 'utf8'), /book = newBook\(\)/)
})
