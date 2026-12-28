import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { openDatabase, getDb } from '../src/main/database'
import { healthList, healthSet, misspelledRows, titleSpellingReady } from '../src/main/photoHealth'
import { setSpellRunner } from '../src/main/spellChecker'
import { isAccepted, lookAtWords, spellingFix } from '../src/main/titleSpelling'
import { acceptedSince, batchProgress, createBatch, ensureTitleBatchTables, findWord, photoIds, planLines, titleStore, wordLines } from '../src/main/titleBatch'
import { TitleBatchRunner, type TitleRunOptions } from '../src/main/titleBatchRun'
import type { TextFlickr } from '../src/main/textEditRun'
import { textLog } from '../src/main/textEdit'
import { FixWordButton, sharedWord } from '../src/renderer/components/TitleFixes'
import { RespelledTitle } from '../src/renderer/components/MarkedTitle'
import { batchList, batchName } from '../src/shared/titleBatch'
import { changedWord, placesAfter, respelled, respellOne, respellPlace, saidAs, wordKey, wordPlaces } from '../src/shared/titleSpelling'
import { addPhotos, addTag, libraryTables } from './helpers'
import type { PhotoText, TextChange } from '../src/shared/types'

// One misspelling put right in every title that has it (#594, 3.42). Every title is made up. The rules are Vera's (docs/reviews/security-3.42-word-fix.md).

const after = (t: string): string => { const p = respellOne(t, 'Harbro', 'Harbor'); return p && 'after' in p ? p.after : p ? `skip:${p.skip}` : 'none' }

test('only the word changes: every other slip in the title stays character for character', () => {
  const title = 'Lakeport -  Harbro: Rosa\u2019s \u201COld\u201D Cafe\u0301, , Clcok Tower'
  assert.equal(after(title), title.replace('Harbro', 'Harbor'))
  assert.equal(after('Pier $& $1 Harbro $$'), 'Pier $& $1 Harbor $$')
})

test('the capitals used are kept, every copy of the word changes, and a hyphenated name does too', () => {
  assert.equal(after('Harbro, HARBRO and harbro'), 'Harbor, HARBOR and harbor')
  assert.equal(after('Harbro Pier: Harbro at night'), 'Harbor Pier: Harbor at night')
  assert.equal(after('The Harbro-Front (Harbro)'), 'The Harbor-Front (Harbor)')
  assert.equal(after('HarBro Pier'), 'Harbor Pier', 'odd capitals: as your titles have it')
  assert.equal(respellOne('Rosaz Cafe', 'Rosaz', 'Rosa\u2019s') && (respellOne('Rosaz Cafe', 'Rosaz', 'Rosa\u2019s') as { after: string }).after, "Rosa's Cafe", 'the new word gets a straight mark')
})

test('the edit card and the fix in many titles write a word the same way, with its own capitals', () => {
  for (const [from, word, to, now] of [["Musee d'Orrsay", "d'Orrsay", "d'Orsay", "Musee d'Orsay"], ['HarBro Pier', 'Harbro', 'Harbor', 'Harbor Pier'], ['HarBro Pier', 'harbro', 'harbor', 'Harbor Pier'], ['iHarbro Pier', 'iharbro', 'iharbor', 'iharbor Pier'], ['Old McDonnald Farm', 'McDonnald', 'McDonald', 'Old McDonald Farm'], ['HARBRO Pier', 'Harbro', 'Harbor', 'HARBOR Pier'], ['Harbro Pier', 'harbro', 'harbor', 'Harbor Pier']]) {
    assert.equal(respelled(from, new Map([[wordKey(word), to]])), now)
    assert.deepEqual(respellOne(from, word, to), { after: now })
  }
})

test('a different word is left alone and not counted; a title the fix would harm is left out and says why', () => {
  for (const t of ["Harbro's Pier", 'Harbros', 'Harbor Pier', '']) assert.equal(after(t), 'none', t)
  assert.equal(after('Harbro Harbro Pier'), 'skip:twice'); assert.equal(after('Harbro Harbor View'), 'skip:twice'); assert.equal(after('Harbor  HARBRO View'), 'skip:twice')
  for (const t of ['Harbro_8020', '8020Harbro', 'Harbro2', '#Harbro', '@Harbro', '@old-harbro', '(#old-harbro)', 'see harbro.com now', 'https://example.com/harbro', 'harbro.jpg', 'Harbro\u200B Pier', '\u200EHarbro Pier']) assert.equal(after(t), 'skip:joined', t)
  assert.equal(after('H\u00E1rbro Pier'), 'skip:accent')
  assert.equal(after('Harbro ??? Pier'), 'skip:garbled')
  assert.equal(after('Harbro \u{1F468}\u200D\u{1F469}\u200D\u{1F467}'), 'skip:joiner')
  assert.equal(after(' Harbro Pier'), 'skip:ends'); assert.equal(after('Harbro Pier '), 'skip:ends')
})

test('in random titles nothing outside the word changes, the new word is marked in its place, and a second fix finds nothing', () => {
  const bits = ['Lakeport', 'Harbro', 'HARBRO', 'harbro', 'Rosa\u2019s', '  ', ', ,', '\u201C', '(', ')', '-', ':', 'Cafe\u0301', '\u00C9glise', '\u{1F600}', '8020', 'Harbros', '\u6771\u4EAC']
  let seed = 7; const next = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  let fixed = 0
  for (let i = 0; i < 3000; i++) {
    const t = Array.from({ length: 1 + next(8) }, () => bits[next(bits.length)]).join(next(3) ? ' ' : '')
    const p = respellOne(t, 'Harbro', 'Harbor')
    if (!p || !('after' in p)) continue
    fixed++
    assert.equal(p.after.replace(/harbor/gi, ''), t.replace(/harbro(?!s)/gi, ''), t)
    assert.deepEqual(placesAfter(t, p.after, 'Harbro').map(w => p.after.slice(w.at, w.end).toLowerCase()), wordPlaces(t, 'Harbro').map(() => 'harbor'), t)
    assert.equal(respellOne(p.after, 'Harbro', 'Harbor'), null)
  }
  assert.ok(fixed > 300, String(fixed))
})

// ── On a library ──
const many = (word: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${word} - Street ${String.fromCharCode(65 + (i % 26))}${i}`)
const db = (): NonNullable<ReturnType<typeof getDb>> => getDb()!
const meta = (key: string, value: string): void => { db().prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
const HARBRO = ['Old Mill: Harbro Lights', 'Harbro  Pier', 'Clock Tower at Harbro', 'Harbro Wharf - Gulls', 'Harbro_8020 Pier']
const list = (status: 'open' | 'plan' | 'fine' = 'open'): ReturnType<typeof healthList>['rows'] => healthList({ condition: 'titleSpelling', status, offset: 0, limit: 100 }).rows
const planWord = (d: ReturnType<typeof db>, rows: ReturnType<typeof misspelledRows>, word: string, to: string, ticked?: string[], place = false): ReturnType<typeof wordLines> | null => {
  const f = findWord(d, rows, word, to, ticked, place)
  return f && wordLines(d, f.fix, f.ask, !ticked, f.fix)
}
const plan = (word: string, to: string, ticked?: string[]): ReturnType<typeof wordLines> | null => planWord(db(), misspelledRows(), word, to, ticked)

before(async () => {
  openDatabase('word@N00')
  libraryTables(db()); ensureTitleBatchTables(db())
  meta('has_photo_meta', '1')
  addPhotos(db(), [
    ...many('Harbor', 80).map((title, i) => ({ id: String(1000 + i), title })), ...many('Hollywood', 80).map((title, i) => ({ id: String(2000 + i), title })),
    ...many('Holly', 80).map((title, i) => ({ id: String(3000 + i), title })), ...many('Garden', 80).map((title, i) => ({ id: String(4000 + i), title })),
    ...many('Morrison', 80).map((title, i) => ({ id: String(5000 + i), title })),
    ...HARBRO.map((title, i) => ({ id: String(i + 1), title })),
    { id: '20', title: 'Hollyw' }, { id: '21', title: 'Hollyw Sign' },
    { id: '22', title: 'Gardne Gate' }, { id: '23', title: 'Gardne Wall and Harbro' },
    { id: '24', title: 'Horrison Hall' }, { id: '25', title: 'Horrison House' }
  ])
  addTag(db(), 'Harrison', Array.from({ length: 200 }, (_, i) => `h${i}`))
  meta('last_scan_at', '1')
  setSpellRunner(async words => new Map(words.map(w => [w, false])))
  await titleSpellingReady()
})

test('a row offers the fix for its misspellings, the one in most titles first, and its count is the number the review holds', () => {
  const row = list().find(r => r.photoId === '23')!
  assert.deepEqual(row.words, [{ word: 'Harbro', to: 'Harbor', photos: 5, some: true }, { word: 'Gardne', to: 'Garden', photos: 2 }])
  assert.equal(row.otherSlip, true); assert.equal(list().find(r => r.photoId === '1')!.otherSlip, undefined)
  const p = plan('Harbro', 'Harbor')!
  assert.equal(p.lines.length, 5); assert.equal(p.more, 0)
  assert.deepEqual(p.left.map(l => l.photoId), ['5'], 'the one joined to a number is shown as left out')
  assert.equal(list().find(r => r.photoId === '5')!.words, undefined, 'and has no button of its own: it would not fix that row')
  assert.equal(p.lines.find(l => l.photoId === '2')!.after, 'Harbor  Pier', 'its two spaces stay')
  assert.equal(p.lines.find(l => l.photoId === '23')!.after, 'Gardne Wall and Harbor', 'the other misspelling stays')
  assert.deepEqual(p.word, { word: 'Harbro', to: 'Harbor', unsure: false, every: true, offered: { from: 'Harbro', to: 'Harbor' } })
})

test('refused, changing nothing: a word that is not flagged, and a spelling that is not the one offered', () => {
  assert.equal(plan('Harbor', 'Harbro'), null); assert.equal(plan('Pier', 'Peer'), null)
  assert.equal(plan('Harbro', 'Harbour'), null); assert.equal(plan('Harbro', 'harbor'), null); assert.equal(plan('', ''), null)
  assert.equal(plan('Horrison', 'Morrison'), null, 'the first of two is what names the offer')
})

test('only the ticked photos, and one that is not on the list for this word is shown as left out, never dropped', () => {
  const p = plan('Harbro', 'Harbor', ['1', '3', '22', '999'])!
  assert.deepEqual(p.lines.map(l => l.photoId), ['1', '3'])
  assert.deepEqual(p.left.map(l => [l.photoId, l.title]), [['22', 'Gardne Gate'], ['999', '(no longer in your library list)']])
  assert.equal(p.word.every, false)
  assert.equal(planWord(db(), misspelledRows(), 'Harbro', 'Harbor', [])!.lines.length, 0, 'no ticks is never all of them')
})

test('a missing, empty, too long or odd list of photos is refused', () => {
  for (const bad of [undefined, null, [], '1', {}, [1], ['1; drop'], ['1', null], Array.from({ length: 5001 }, () => '1')]) assert.equal(photoIds(bad), false)
  assert.equal(photoIds(['1', '53955867110']), true)
  const main = readFileSync(join(process.cwd(), 'src/main/titleBatch.ts'), 'utf8')
  assert.match(main, /'titleBatch:checkWord'/)
  assert.match(main, /return photoIds\(ids\) \? checkWord\(word, to, place, ids\) : \{ ok: false, message: NOT_SURE \}/)
  assert.match(main, /ruleState\(loadSettings\(\)\.cleanupRules, 'photos:titleSpelling'\) === 'off'\) return \{ ok: false/)
})

test('the count is right after a title is fixed by hand, before the next library update', () => {
  db().prepare("UPDATE photo_meta SET title = 'Harbor Wharf - Gulls' WHERE photo_id = '4'").run()
  assert.equal(list().find(r => r.photoId === '1')!.words![0].photos, 4)
  assert.equal(plan('Harbro', 'Harbor')!.lines.length, 4)
  assert.match(spellingFix(db(), HARBRO[0], false, lookAtWords(db(), misspelledRows()).live)!.why, /\S/)
  db().prepare("UPDATE photo_meta SET title = ? WHERE photo_id = '4'").run(HARBRO[3])
})

test('titles in the plan are included; an accepted word is neither offered nor changed beside a wrong one', () => {
  healthSet({ photoId: '1', condition: 'titleSpelling', status: 'plan' })
  assert.ok(plan('Harbro', 'Harbor')!.lines.some(l => l.photoId === '1'))
  assert.equal(list('plan')[0].words![0].photos, 5)
  healthSet({ photoId: '1', condition: 'titleSpelling', status: 'open' })
  healthSet({ photoId: '22', condition: 'titleSpelling', status: 'fine' })
  assert.equal(isAccepted(db(), 'Gardne'), true)
  assert.equal(plan('Gardne', 'Garden'), null)
  assert.deepEqual(list().find(r => r.photoId === '23')!.words!.map(w => w.word), ['Harbro'])
  assert.equal(list('fine')[0].words, undefined, 'no button on a row marked fine')
  healthSet({ photoId: '22', condition: 'titleSpelling', status: 'open' })
})

class Fake implements TextFlickr {
  sent: TextChange[] = []
  constructor(public titles: Map<string, string>) {}
  async read(id: string): Promise<PhotoText & { owner: string }> { return { title: this.titles.get(id)!, description: 'By the lake', owner: '1@N01' } }
  async write(id: string, change: TextChange): Promise<void> { this.sent.push(change); this.titles.set(id, change.title!) }
}
const run = (flickr: Fake, o: Partial<TitleRunOptions> = {}): TitleBatchRunner => new TitleBatchRunner(titleStore(db()), textLog(db()), flickr, { ownerNsid: '1@N01', line: job => job(), sleep: async () => undefined, ...o })

test('stopped halfway, carried on and undone, every title is back exactly; the batch is kept as a word fix and names its word', async () => {
  const lines = plan('Harbro', 'Harbor')!.lines, flickr = new Fake(new Map(lines.map(l => [l.photoId, l.before])))
  const id = createBatch(db(), lines, 'word')
  let n = 0
  const first = run(flickr, { onChange: c => { if (c.last && ++n === 2) first.pause() } })
  await first.run(id)
  assert.equal(batchProgress(db(), id)!.state, 'paused')
  await run(flickr).run(id)
  const done = batchProgress(db(), id)!
  assert.equal(done.fixed, 5); assert.deepEqual(flickr.sent, lines.map(l => ({ title: l.after })))
  assert.equal(batchName(done), 'Harbro \u2192 Harbor'); assert.equal(batchList(done), 'Misspelled title')
  assert.equal((db().prepare('SELECT kind FROM title_batch WHERE id = ?').get(id) as { kind: string }).kind, 'word')
  await run(flickr).undo(id)
  for (const l of lines) assert.equal(flickr.titles.get(l.photoId), l.before)
})

test('a word fix and a spacing fix on the same photo are undone exactly, last one first; undoing the older one first leaves the newer fix alone', async () => {
  for (const [wordFirst, oldestFirst] of [[true, false], [false, false], [true, true], [false, true]]) {
    const flickr = new Fake(new Map([['2', 'Harbro  Pier']]))
    const make = (kind: 'word' | 'spacing', before: string): number => createBatch(db(), [{ photoId: '2', before, after: kind === 'word' ? before.replace('Harbro', 'Harbor') : before.replace('  ', ' '), kinds: kind === 'word' ? [] : ['space'] }], kind)
    const a = make(wordFirst ? 'word' : 'spacing', 'Harbro  Pier'); await run(flickr).run(a)
    const b = make(wordFirst ? 'spacing' : 'word', flickr.titles.get('2')!); await run(flickr).run(b)
    assert.equal(flickr.titles.get('2'), 'Harbor Pier')
    if (oldestFirst) { await run(flickr).undo(a); assert.equal(flickr.titles.get('2'), 'Harbor Pier', 'changed since, so left alone'); assert.equal(batchProgress(db(), a)!.kept, 1); continue }
    await run(flickr).undo(b); await run(flickr).undo(a)
    assert.equal(flickr.titles.get('2'), 'Harbro  Pier')
  }
})

test('a spacing fix still names its own list, and what it works out is unchanged', () => {
  const id = createBatch(db(), planLines(db(), ['2']).lines)
  const p = batchProgress(db(), id)!
  assert.equal(p.word, undefined); assert.equal(batchName(p), 'Spacing and punctuation'); assert.equal(batchList(p), 'Spacing and punctuation in title')
  assert.deepEqual(changedWord('Harbro_8020 at Harbro', 'Harbro_8020 at Harbor'), { from: 'Harbro', to: 'Harbor' })
})

test('the buttons: all titles from a row, only the ticked ones from the bar, and a mix says why it can\'t', () => {
  Object.assign(globalThis, { window: { flickrAPI: { getTitleFixes: async () => null, onTitleFixes: () => () => undefined, anyChanges: async () => false } } })
  const o = { word: 'Harbro', to: 'Harbor', photos: 5 }, g = { word: 'Gardne', to: 'Garden', photos: 2 }
  const text = (named: boolean, photos: number): string => renderToStaticMarkup(React.createElement(FixWordButton, { offer: { ...o, photos }, named, onPress: () => undefined }))
  assert.match(text(false, 5), />Fix it in all 5 titles…</); assert.match(text(false, 2), />Fix it in both titles…</); assert.match(text(true, 5), />Fix “Harbro” in all 5 titles…</)
  assert.match(text(false, 5), /aria-label="Fix it in all 5 titles…: Harbro to Harbor"/); assert.match(text(true, 5), /aria-label="Fix “Harbro” in all 5 titles…: Harbro to Harbor"/)
  assert.match(renderToStaticMarkup(React.createElement(FixWordButton, { offer: { ...o, some: true }, named: false, onPress: () => undefined })), />Fix it in 5 titles…</, 'not "all" when one more has it but is left out')
  assert.deepEqual(sharedWord([{ words: [o] }, { words: [o] }]), { offer: o, named: false })
  assert.deepEqual(sharedWord([{ words: [o] }, { words: [o, g], otherSlip: true }]), { offer: o, named: true })
  assert.match((sharedWord([{ words: [o] }, { words: [g] }]) as { why: string }).why, /different misspellings/)
  assert.match((sharedWord([{ words: [o] }, {}]) as { why: string }).why, /can’t be fixed together/)
  assert.match((sharedWord([{}, {}]) as { why: string }).why, /can’t be fixed together/)
  assert.match(renderToStaticMarkup(React.createElement(RespelledTitle, { title: 'Harbor  Pier', words: [{ at: 0, end: 6 }] })), /<mark[^>]*>Harbor<\/mark>  Pier/)
})

test('the review shows every line of a word fix, never says the words stay the same, and nothing about it goes in the log', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/components/TitleFixes.tsx'), 'utf8')
  assert.match(src, /\{word && lines\.map\(l => <WordLine /)
  assert.match(src, /lines\.length === 1 \? 'Only the marked part changes\.' : word \? 'Only the marked words change\.' : 'Only the marked parts change\.'/)
  assert.match(src, /const showing = word \|\| single \? lines\.length/)
  const main = readFileSync(join(process.cwd(), 'src/main/titleBatch.ts'), 'utf8')
  assert.ok(!/logError\([^)]*(word|title|before|after)\b/.test(main.replace(/'[^']*'/g, "''")))
})

test('with two likely spellings, the button at the bottom left of the edit card names the one word it keeps', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/components/EditTextCard.tsx'), 'utf8')
  assert.match(src, /const only = suggestion\?\.choices\?\.length === 1 && !suggestion\.why && !suggestion\.guessWhy \? suggestion\.choices\[0\]\.word : null/)
  assert.match(src, /\? only \?\? keptSpelling\(/)
})

test('a title that also has another misspelling says which word the button fixes', () => {
  addPhotos(db(), [{ id: '26', title: 'Old Harbro and Horrison' }]); meta('last_scan_at', '2')
  const row = list().find(r => r.photoId === '26')!
  assert.deepEqual(row.words!.map(w => w.word), ['Harbro', 'Horrison']); assert.equal(row.otherSlip, true)
})

test('the calls themselves refuse an odd list, word or spelling, and Resume stops once the word is accepted', async () => {
  const { ipcMain } = await import('electron') as unknown as { ipcMain: { handle: (name: string, f: (...a: unknown[]) => unknown) => void } }
  const { registerTitleBatchIpc } = await import('../src/main/titleBatch')
  const calls = new Map<string, (...a: unknown[]) => unknown>(), was = ipcMain.handle
  ipcMain.handle = (name, f) => { calls.set(name, f) }
  try { registerTitleBatchIpc(() => null) } finally { ipcMain.handle = was }
  const call = (name: string, ...a: unknown[]): { ok: boolean; message?: string } => calls.get(name)!(null, ...a) as { ok: boolean; message?: string }
  for (const ids of [undefined, null, [], 'all', {}, [1], ['x']]) assert.equal(call('titleBatch:checkWordSome', 'Harbro', 'Harbor', ids).ok, false, JSON.stringify(ids))
  for (const [w, t] of [[undefined, 'Harbor'], ['Harbro', null], [1, 2], ['', ''], ['x'.repeat(101), 'Harbor'], ['Harbro', 'Harbour']]) assert.equal(call('titleBatch:checkWord', w, t).ok, false)
  const id = createBatch(db(), [{ photoId: '22', before: 'Gardne Gate', after: 'Garden Gate', kinds: [] }], 'word')
  assert.equal(acceptedSince(db(), id), '')
  healthSet({ photoId: '22', condition: 'titleSpelling', status: 'fine' })
  assert.match(acceptedSince(db(), id), /You marked “Gardne” as a correct spelling/)
  assert.match(readFileSync(join(process.cwd(), 'src/main/titleBatch.ts'), 'utf8'), /return stateOf\(id\) === 'paused' \? acceptedSince\(db\(\), id\) : ''/)
  healthSet({ photoId: '22', condition: 'titleSpelling', status: 'open' })
})

test('a misspelled place: only the place at the start changes, and one typed another way is left out', () => {
  const p = (t: string): string => { const r = respellPlace(t, 'Lakport - Old Mill', 'Lakeport - Old Mill'); return r && 'after' in r ? r.after : r ? `skip:${r.skip}` : 'none' }
  assert.equal(p('Lakport - Old Mill:  Lakport \u201CGate\u201D, , 1'), 'Lakeport - Old Mill:  Lakport \u201CGate\u201D, , 1')
  assert.equal(p('LAKPORT - Old Mill: Gate'), 'skip:place'); assert.equal(p('Lakport -  Old Mill: Gate'), 'skip:place')
  assert.equal(p(' Lakport - Old Mill: Gate'), 'skip:ends'); assert.equal(p('Lakport - Old Mill: \u{1F468}\u200D\u{1F469}'), 'skip:joiner')
  for (const t of ['Lakport: Gate', 'Lakeport - Old Mill: Gate', 'Gate', 'Lakport - Old Mill']) assert.equal(p(t), 'none', t)
  assert.deepEqual(saidAs({ word: 'Lakport - Old Mill', to: 'Lakeport - Old Mill', place: true }), { from: 'Lakport', to: 'Lakeport' })
  // More than one word changes, a word comes or goes, or a dash changes: the whole place is named, so nothing changes unsaid (Vera)
  for (const [word, to] of [['Lakport - Old Mlil', 'Lakeport - Old Mill'], ['Harbor Pier 5', 'Harbor Pier 5B'], ['Harbor Pier 5x', 'Harbor Pier 5'], ['Lakport - Old Mill', 'Lakeport \u2013 Old Mill']]) assert.deepEqual(saidAs({ word, to, place: true }), { from: word, to })
})

test('a place the dictionary knows as a word can still be fixed in every title that starts with it (3.42 UAT)', async () => {
  const start = 6000, bad = ['Gate', 'Gate', 'Wheel', 'Millpond'].map((x, i) => ({ id: String(7000 + i), title: `Lakport - Old Mill: ${x}` }))
  addPhotos(db(), [...Array.from({ length: 80 }, (_, i) => ({ id: String(start + i), title: `Lakeport - Old Mill: Street ${String.fromCharCode(65 + (i % 26))}${i}` })), ...bad, { id: '7010', title: 'LAKPORT - Old Mill: Loud' }, { id: '7011', title: 'Lakport Diner' }])
  setSpellRunner(async words => new Map(words.map(w => [w, wordKey(w) === 'lakport'])))
  meta('last_scan_at', '3'); await titleSpellingReady()
  const row = list().find(r => r.photoId === '7000')!
  assert.deepEqual(row.words, [{ word: 'Lakport - Old Mill', to: 'Lakeport - Old Mill', photos: 4, some: true, place: true }]); assert.equal(row.otherSlip, undefined)
  assert.equal(list().find(r => r.photoId === '7011'), undefined, 'the word alone is not a slip')
  assert.equal(list().find(r => r.photoId === '7010')!.words, undefined, 'typed another way, so it has no button')
  const p = planWord(db(), misspelledRows(), 'Lakport - Old Mill', 'Lakeport - Old Mill', undefined, true)!
  assert.deepEqual(p.lines.map(l => l.photoId).sort(), bad.map(b => b.id)); assert.deepEqual(p.left.map(l => l.photoId), ['7010'])
  assert.deepEqual(p.word, { word: 'Lakport - Old Mill', to: 'Lakeport - Old Mill', unsure: false, every: true, place: true, offered: { from: 'Lakport', to: 'Lakeport' } })
  assert.equal(plan('Lakport - Old Mill', 'Lakeport - Old Mill'), null, 'a place is only fixed when a place is asked for'); assert.equal(planWord(db(), misspelledRows(), 'Harbro', 'Harbor', undefined, true), null)
  assert.equal(planWord(db(), misspelledRows(), 'Lakport - Old Mill', 'Lakeport', undefined, true), null)
  assert.deepEqual(planWord(db(), misspelledRows(), 'Lakport - Old Mill', 'Lakeport - Old Mill', ['7001', '1'], true)!.left.map(l => l.photoId), ['1'])
  // Fixed, named by its word, and put back exactly
  const flickr = new Fake(new Map(p.lines.map(l => [l.photoId, l.before]))), id = createBatch(db(), p.lines, 'place')
  await run(flickr).run(id)
  assert.deepEqual(batchProgress(db(), id)!.word, { from: 'Lakport', to: 'Lakeport' }); assert.equal(batchList(batchProgress(db(), id)!), 'Misspelled title')
  assert.ok([...flickr.titles.values()].every(t => t.startsWith('Lakeport - Old Mill: ')))
  await run(flickr).undo(id)
  for (const l of p.lines) assert.equal(flickr.titles.get(l.photoId), l.before)
  // Saying the place is right takes the offer away, and stops a paused one
  assert.equal(acceptedSince(db(), id), '')
  healthSet({ photoId: '7000', condition: 'titleSpelling', status: 'fine' })
  assert.equal(planWord(db(), misspelledRows(), 'Lakport - Old Mill', 'Lakeport - Old Mill', undefined, true), null); assert.match(acceptedSince(db(), id), /You marked “Lakport”/)
  healthSet({ photoId: '7000', condition: 'titleSpelling', status: 'open' })
})

test('a place fix is named from the place alone, even when a word in it comes or goes', () => {
  for (const [before, after, name] of [['Harbor Pier 5: Pond', 'Harbor Pier 5B: Pond', 'Harbor Pier 5 \u2192 Harbor Pier 5B'], ['Harbor Pier 5x: 12', 'Harbor Pier 5: 12', 'Harbor Pier 5x \u2192 Harbor Pier 5']]) {
    const id = createBatch(db(), [{ photoId: '1', before, after, kinds: [] }], 'place')
    assert.equal(batchName(batchProgress(db(), id)!), name); assert.equal(acceptedSince(db(), id), '')
  }
})

test('a slip both checks find has one offer, not two', async () => {
  setSpellRunner(async words => new Map(words.map(w => [w, false])))
  db().prepare('DELETE FROM title_spelling_word').run(); meta('last_scan_at', '4'); await titleSpellingReady()
  const words = list().find(r => r.photoId === '7000')!.words!
  assert.equal(words.length, 1); assert.equal(words[0].place, undefined); assert.equal(words[0].word, 'Lakport')
})

test('a finished fix that has been looked at isn\'t the newest one any more, and a kind the list doesn\'t have is refused', async () => {
  const { ipcMain } = await import('electron') as unknown as { ipcMain: { handle: (name: string, f: (...a: unknown[]) => unknown) => void } }
  const { registerTitleBatchIpc, titleBatchStatus } = await import('../src/main/titleBatch')
  const calls = new Map<string, (...a: unknown[]) => unknown>(), was = ipcMain.handle
  ipcMain.handle = (name, f) => { calls.set(name, f) }
  try { registerTitleBatchIpc(() => null) } finally { ipcMain.handle = was }
  db().prepare("UPDATE title_batch SET state = 'done', seen = 0").run()
  assert.equal(titleBatchStatus()!.batchId, (db().prepare('SELECT MAX(id) AS id FROM title_batch').get() as { id: number }).id)
  db().prepare('UPDATE title_batch SET seen = 1').run()
  assert.equal(titleBatchStatus(), null)
  // A kind of slip the list doesn't have is refused, not read as every title
  const all = (reason?: string): { ok: boolean } => calls.get('titleBatch:checkAll')!(null, { condition: 'titleSpacing', status: 'open', reason }) as { ok: boolean }
  assert.equal(all('nonsense').ok, false); assert.equal(all('toString').ok, false)
  assert.equal((calls.get('titleBatch:checkWord')!(null, 'Harbro', 'Harbor', 'yes') as { ok: boolean }).ok, false)
})
