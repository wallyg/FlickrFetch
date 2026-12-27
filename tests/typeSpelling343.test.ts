import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, getDb } from '../src/main/database'
import { healthList, misspelledRows, titleSpellingReady } from '../src/main/photoHealth'
import { setSpellRunner } from '../src/main/spellChecker'
import { isAccepted, spellingUsed } from '../src/main/titleSpelling'
import { batchProgress, createBatch, ensureTitleBatchTables } from '../src/main/titleBatch'
import { changedWord, respellOne, respellPlace, saidAs, typedSpelling } from '../src/shared/titleSpelling'
import type { TitleBatchReply, TitlePreview, TitlePreviewReply, TypedReply } from '../src/shared/titleBatch'
import { addPhotos, addTag, libraryTables } from './helpers'
import { safeStorage } from 'electron'
import { saveToken } from '../src/main/auth'
import { forgetOwnerNsid } from '../src/main/owner'
import { keyPrint, saveOwnKey } from '../src/main/credentials'
import { loadSecrets } from '../src/main/secretStore'
import { requireEditing } from '../src/main/editing'

// The right spelling, typed by you, for one misspelling in many titles (#755, 3.43). Every title is made up. The rules are Vera's (docs/reviews/security-3.43-start.md).

const word = { word: 'Harbro', to: 'Harbor' }, place = { word: 'Lakport - Old Mill', to: 'Lakeport - Old Mill', place: true }, whole = { word: 'Lakport - Old Mlil', to: 'Lakeport - Old Mill', place: true }
const to = (typed: string, m: typeof word = word): string => { const r = typedSpelling(typed, m); return 'to' in r ? r.to : `no: ${r.why}` }

test('what can be typed for a word: letters, accents, apostrophes, hyphens and single spaces, tidied first', () => {
  for (const [typed, now] of [['Harbour', 'Harbour'], ['  Harbour ', 'Harbour'], ['New   Harbor', 'New Harbor'], ['Harb\u00F6r', 'Harb\u00F6r'], ['Harbo\u0308r', 'Harb\u00F6r'], ['O\u2019Harbor', "O'Harbor"], ['Har-Bor', 'Har-Bor'], ['Hawai\u02BBi', 'Hawai\u02BBi'], ['H\u00E1rbro', 'H\u00E1rbro']]) assert.equal(to(typed), now)
})

test('refused, each with a reason: nothing, the same word, the misspelling still in it, and anything that is not a plain letter', () => {
  for (const t of ['', '   ', '\u200B']) assert.equal(to(t), 'no: Type the right spelling.')
  for (const t of ['Harbro', 'HARBRO', ' harbro ']) assert.match(to(t), /how it’s spelled now/)
  assert.match(to('Harbro Bay'), /still has “Harbro”/); assert.match(to('Old Harbro'), /still has/)
  for (const t of ['Harbor\nView', 'Harbor\tView', 'Harbor\u00A0View', '\u2066Harbor', 'Harb\u200Dor', '<b>Harbor</b>', '&amp;Harbor', 'Harbor \u{1F600}', 'Harbor: View', 'Harbor|', 'Harbor\uFF1A', '@Harbor', '#Harbor', '"Harbor"', 'Har_bor', 'harbor.com', 'Harbor 8', '-Harbor', "Harbor'", 'Harbor  -  View']) assert.match(to(t), /^no: Use only letters/, JSON.stringify(t))
  for (const t of ['\u041Darbor', 'Harb\u03BFr', '\uFF28arbor', '\uFB01sh', 'Harbor\u3164', 'Harb\u034For', '\u6E2F']) assert.match(to(t), /^no: (One of these letters|Use only letters)/, JSON.stringify(t))
  assert.match(to('x'.repeat(61)), /60 characters/); assert.match(to('x'.repeat(5000)), /60 characters/); assert.equal(to('x'.repeat(60)), 'x'.repeat(60))
})

test('a place: only its one wrong word is typed, or the whole place when more is wrong, and a title must still start with exactly that', () => {
  assert.equal(to('Lake Port', place), 'Lake Port - Old Mill'); assert.match(to('lakport', place), /how it’s spelled now/); assert.match(to('Lake 9', place), /Use only letters/)
  assert.equal(to('Lakeside (No. 4), Old Mill \u2013 East/West', whole), 'Lakeside (No. 4), Old Mill \u2013 East/West')
  for (const t of ['Lakeport: Old Mill', 'Lakeport | Mill', 'www.lakeport', 'lakeport.com', 'Lakeport & #1', '???']) assert.match(to(t, whole), /^no:/, t)
  assert.match(to('x'.repeat(121), whole), /120 characters/)
  assert.deepEqual(respellPlace('Lakport - Old Mill: Lakport Gate', 'Lakport - Old Mill', to('Lake Port', place)), { after: 'Lake Port - Old Mill: Lakport Gate' })
  assert.deepEqual(saidAs({ ...place, to: 'Lake Port - Old Mill' }), { from: 'Lakport', to: 'Lake Port' })
})

test('one word can become several: the capitals follow each title, a repeat beside it is caught, and the fix is named by all of it', () => {
  const now = (t: string, s: string, w = 'Oldmill'): string => { const r = respellOne(t, w, s); return r && 'after' in r ? r.after : `skip:${r?.skip}` }
  assert.equal(now('Oldmill Gate', 'Old Mill'), 'Old Mill Gate'); assert.equal(now('OLDMILL GATE', 'Old Mill'), 'OLD MILL GATE'); assert.equal(now('the oldmill gate', 'Old Mill'), 'the old mill gate')
  assert.equal(now('Harbro Harbor View', 'New Harbor', 'Harbro'), 'skip:twice'); assert.equal(now('New Harbro', 'New Harbor', 'Harbro'), 'skip:twice')
  assert.equal(now('Harbro Harbro', 'New Harbor', 'Harbro'), 'skip:twice'); assert.equal(now('Harbro, Harbor View', 'New Harbor', 'Harbro'), 'New Harbor, Harbor View')
  for (const [a, b, name] of [['Oldmill Gate', 'Old Mill Gate', 'Old Mill'], ['Gate at Oldmill', 'Gate at Old Mill', 'Old Mill'], ['Oldmill, Oldmill Gate', 'Old Mill, Old Mill Gate', 'Old Mill'], ['Oldmill', 'Old-Time Mill', 'Old-Time Mill'], ['Harbro Pier', 'Harbor Pier', 'Harbor']]) assert.equal(changedWord(a, b)!.to, name, a)
})

const db = (): NonNullable<ReturnType<typeof getDb>> => getDb()!
const meta = (key: string, value: string): void => { db().prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
const many = (w: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${w} - Street ${String.fromCharCode(65 + (i % 26))}${i}`)
const list = (): ReturnType<typeof healthList>['rows'] => healthList({ condition: 'titleSpelling', status: 'open', offset: 0, limit: 100 }).rows
const calls = new Map<string, (...a: unknown[]) => unknown>()
const call = <T>(name: string, ...a: unknown[]): T => calls.get(`titleBatch:${name}`)!(null, ...a) as T
const opened = (r: TitlePreviewReply | TypedReply): TitlePreview => { assert.ok(r.ok, r.ok ? '' : r.message); return (r as { preview: TitlePreview }).preview }
const refusedStart = (...a: unknown[]): void => { const r = call<TitleBatchReply>('start', ...a) as { ok: boolean; message: string }; assert.equal(r.ok, false); assert.match(r.message, /out of date|Couldn't tell which/, 'refused for the check, not because editing is off'); assert.equal((db().prepare('SELECT COUNT(*) AS n FROM title_batch').get() as { n: number }).n, 0) }

before(async () => {
  // A pretend account with editing on, in the test's own keychain stand-in, so Start gets as far as the check itself
  const KEY = '0123456789abcdef0123456789abcdef', flip = (t: string): string => t.split('').reverse().join('')
  Object.assign(safeStorage, { isEncryptionAvailable: () => true, encryptString: (t: string) => Buffer.from(flip(t), 'utf-8'), decryptString: (b: Buffer) => flip(b.toString('utf-8')) })
  await loadSecrets([]); saveOwnKey(KEY, '0123456789abcdef')
  const token = (perms: 'read' | 'write') => ({ accessToken: 'a', accessTokenSecret: 'b', nsid: '1@N01', username: 'me', realname: 'Me', keyPrint: keyPrint(KEY), perms })
  saveToken(token('read')); saveToken(token('write'), 'edit'); forgetOwnerNsid(); requireEditing()
  openDatabase('type@N00')
  libraryTables(db()); ensureTitleBatchTables(db()); meta('has_photo_meta', '1')
  addPhotos(db(), [
    ...many('Harbor', 80).map((title, i) => ({ id: String(1000 + i), title })), ...many('Morrison', 80).map((title, i) => ({ id: String(2000 + i), title })),
    ...['Harbro Lights', 'Harbro Harbor View', 'Old harbro'].map((title, i) => ({ id: String(i + 1), title })),
    { id: '24', title: 'Horrison Hall' }, { id: '25', title: 'Horrison House' }
  ])
  addTag(db(), 'Harrison', Array.from({ length: 200 }, (_, i) => `h${i}`))
  meta('last_scan_at', '1')
  setSpellRunner(async words => new Map(words.map(w => [w, w === 'Harbour'])))
  await titleSpellingReady()
  const { ipcMain } = await import('electron') as unknown as { ipcMain: { handle: (name: string, f: (...a: unknown[]) => unknown) => void } }
  const was = ipcMain.handle
  ipcMain.handle = (name, f) => { calls.set(name, f) }
  const { registerTitleBatchIpc } = await import('../src/main/titleBatch')
  try { registerTitleBatchIpc(() => null) } finally { ipcMain.handle = was }
})

test('typing makes a new check from the first one\'s own word and photos; the old one, and one with a spelling that was refused, can\'t start', () => {
  const first = opened(call('checkWord', 'Harbro', 'Harbor'))
  assert.equal(first.lines.length, 2); assert.deepEqual(first.left.map(l => l.photoId), ['2']); assert.equal(first.word!.typed, undefined)
  const next = opened(call('type', first.id, 'Harbour'))
  assert.notEqual(next.id, first.id); assert.equal(next.word!.to, 'Harbour'); assert.equal(next.word!.typed, true); assert.deepEqual(next.word!.offered, { from: 'Harbro', to: 'Harbor' })
  assert.deepEqual(Object.fromEntries(next.lines.map(l => [l.before, l.after])), { 'Harbro Lights': 'Harbour Lights', 'Harbro Harbor View': 'Harbour Harbor View', 'Old harbro': 'Old harbour' })
  refusedStart(first.id, [], 2, 'Harbor')
  refusedStart(next.id, [], 3, 'Harbor'); refusedStart(next.id, [], 3); refusedStart(next.id, [], 2, 'Harbour')
  assert.equal(call<TypedReply>('type', first.id, 'Harbour').ok, false, 'an answer for a check that has gone')
  const no = call<TypedReply>('type', next.id, 'Harbour: 1'); assert.equal(no.ok, false); assert.equal((no as { retype: boolean }).retype, true)
  refusedStart(next.id, [], 3, 'Harbour')
  assert.equal(opened(call('type', next.id, 'Harbor')).word!.typed, undefined, 'typing can go on, back to the one suggested')
  for (const odd of [undefined, null, 1, {}, ['Harbour']]) assert.equal(call<TypedReply>('type', next.id + 1, odd).ok, false)
})

test('a word with two likely spellings: both are offered, none is filled in, and nothing starts until one is picked or typed', () => {
  assert.deepEqual(list().find(r => r.photoId === '24')!.words, [{ word: 'Horrison', to: 'Harrison', photos: 2, options: ['Harrison', 'Morrison'] }])
  const p = opened(call('checkWord', 'Horrison', 'Harrison'))
  assert.equal(p.word!.to, ''); assert.ok(p.lines.every(l => l.after === l.before)); assert.deepEqual(p.word!.options, ['Harrison', 'Morrison'])
  refusedStart(p.id, [], 2, ''); refusedStart(p.id, [], 2, 'Harrison')
  const picked = opened(call('type', p.id, 'Morrison'))
  assert.equal(picked.word!.typed, undefined); assert.deepEqual(picked.lines.map(l => l.after).sort(), ['Morrison Hall', 'Morrison House'])
  assert.equal(opened(call('type', picked.id, 'Garrison')).word!.typed, true)
})

test('a spelling nothing knows is said so, and one in your titles, your tags or the dictionary isn\'t', async () => {
  assert.equal(await spellingUsed(db(), 'Morrison Lights'), true); assert.equal(await spellingUsed(db(), 'Harrison'), true)
  assert.equal(await spellingUsed(db(), 'Harbour'), true); assert.equal(await spellingUsed(db(), 'Harbork'), false)
  assert.equal(db().prepare("SELECT 1 FROM title_spelling_word WHERE word IN ('Harbour', 'Harbork')").get(), undefined, 'the answer is not kept')
  const p = opened(call('type', opened(call('checkWord', 'Harbro', 'Harbor')).id, 'Harbork'))
  assert.equal(await call<Promise<boolean>>('known', p.id), false); assert.equal(await call<Promise<boolean>>('known', p.id - 1), true)
  setSpellRunner(async () => { throw new Error('no checker') })
  assert.equal(await spellingUsed(db(), 'Harbork'), null, 'no warning when the Mac can\'t be asked')
  setSpellRunner(async words => new Map(words.map(w => [w, w === 'Harbour'])))
})

test('This spelling is fine, from the check, accepts that one word and nothing else in the title', () => {
  addPhotos(db(), [{ id: '30', title: 'Harbro and Horrison' }]); meta('last_scan_at', '2'); list()
  const p = opened(call('checkWord', 'Harbro', 'Harbor'))
  assert.equal(call('fine', p.id - 1), ''); assert.equal(isAccepted(db(), 'Harbro'), false)
  assert.equal(call('fine', p.id), 'harbro'); assert.equal(isAccepted(db(), 'Harbro'), true); assert.equal(isAccepted(db(), 'Horrison'), false)
  assert.equal(call<TitlePreviewReply>('checkWord', 'Harbro', 'Harbor').ok, false)
  assert.equal(call<TypedReply>('type', p.id, 'Harbour').ok, false, 'the check is gone with it')
  assert.ok(misspelledRows().some(r => r.photoId === '30'), 'its other word is still listed')
  assert.equal(call('newFine', 1), false)
})

test('nothing typed is saved or logged: only the old and new titles are, and the name is worked out from them', () => {
  const id = createBatch(db(), [{ photoId: '1', before: 'Oldmill Gate', after: 'Old Mill Gate', kinds: [] }], 'word')
  assert.deepEqual(batchProgress(db(), id)!.word, { from: 'Oldmill', to: 'Old Mill' }); assert.equal(batchProgress(db(), id)!.mayReturn, undefined)
  const main = readFileSync(join(process.cwd(), 'src/main/titleBatch.ts'), 'utf8')
  assert.ok(!/logError\([^)]*(typed|spelling|word|title)\b/.test(main.replace(/'[^']*'/g, "''")))
})
