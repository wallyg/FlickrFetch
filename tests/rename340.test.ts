import test from 'node:test'
import assert from 'node:assert/strict'
import { describeEdit } from '../src/main/editLine'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { lineDb } from '../src/main/editLine'
import { openDatabase, getDb } from '../src/main/database'
import { renamePageUrl, flickrTagOf, flickrAnswer, renameOffer, noteRename, hasSample, openRenames, renamedSince, renamedDuring, lookForOthers, readAgain, worked, settleRenames, settledSpellings, WHY_NOT, SAMPLE, LOOK_MAX, WAIT_DAYS } from '../src/main/renameOnFlickr'
import { newNamesFor, offersFlickr } from '../src/shared/renameNames'
import { AUDIT_CATEGORIES } from '../src/main/tagAudit'
import { editLines, FLICKR_MAX_PHOTOS, tagMenuLines } from '../src/shared/tagMenu'
import { overLimit, limitLine, flickrStart } from '../src/renderer/components/EditPair'
import { ensureTagEditTables, registerTagEngine, editInWay, undoOffFor, withNoUndo } from '../src/main/tagEdit'
import { BACKUP_TABLES } from '../src/main/backup'
import { memoryDb, libraryTables, addTag } from './helpers'
import type Database from 'better-sqlite3'

// #660 (3.40): Edit on Flickr. Vera's rules W1 and W2, Clara's F8 to F10, and the two-ways review after UAT (M1 to M9).
const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8')
const spell = (db: Database.Database, id: number, ...raw: string[]): void => { for (const r of raw) db.prepare('INSERT OR IGNORE INTO tag_raw (tag_id, raw, raw_lower) VALUES (?, ?, ?)').run(id, r, r.toLowerCase()) }

test('the address is exactly Flickr’s edit page for one tag of one account, or nothing', () => {
  assert.equal(renamePageUrl('12345678@N00', 'orangecounty'), 'https://www.flickr.com/photos/12345678@N00/tags/orangecounty/edit/')
  assert.equal(renamePageUrl('12345678@N00', 'café'), 'https://www.flickr.com/photos/12345678@N00/tags/caf%C3%A9/edit/')
  for (const [id, tag] of [['me', 'paris'], ['', 'paris'], [null, 'paris'], ['12345678@N00/x', 'paris'], ['12345678@N00', ''], ['12345678@N00', '..'], ['12345678@N00', '.'], ['12345678@N00', 'a/b'], ['12345678@N00', 'a?b=1'], ['12345678@N00', 'Orange County'], ['12345678@N00', 'church”'],
    ['12345678@N00', 'москва'], ['12345678@N00', '東京'], ['12345678@N00', 'musã©e'], ['12345678@N00', 'øre'], ['12345678@N00', 'cafe\u0301'], ['12345678@N00', 'écoleÉtoile'], ['12345678@N00', 'a%2fb']] as [string | null, string][]) {
    assert.equal(renamePageUrl(id, tag), '', `${id} ${tag}`)
  }
})

const named = (db: Database.Database, id: number, name: string): void => { db.prepare('UPDATE tag_names SET name = ? WHERE id = ?').run(name, id) }
test('offered for one Flickr tag, accents and all, and otherwise the reason is said', () => {
  const db = memoryDb()
  spell(db, addTag(db, 'Orange County', ['a', 'b']), 'Orange County', 'orange county', 'OrangeCounty')
  spell(db, addTag(db, 'Church', ['a']), 'Church', 'Church”')          // two entries on Flickr
  spell(db, addTag(db, 'cafe', ['a']), 'cafe')
  const accented = addTag(db, 'cafx', ['b']); db.prepare("UPDATE tag_names SET name = 'café', display = 'café' WHERE id = ?").run(accented); spell(db, accented, 'Café')
  const russian = addTag(db, 'Москва', ['b']); named(db, russian, 'москва'); spell(db, russian, 'Москва')
  addTag(db, 'Unknown', ['a'])                                          // no spelling known
  spell(db, addTag(db, 'Empty', []), 'Empty')
  const ok = flickrTagOf(db, 'Orange County')
  assert.deepEqual(ok.ok && [ok.name, ok.photos], ['orangecounty', 2])
  for (const t of ['cafe', 'Café']) assert.equal(flickrTagOf(db, t).ok, true, t)
  for (const [t, why] of [['Church', 'two'], ['Unknown', 'spellings'], ['Empty', 'list'], ['Not there', 'list'], ['Москва', 'letters'], ['musã©e', 'letters'], ['', 'letters']] as const) {
    const r = flickrTagOf(db, t); assert.equal(r.ok ? 'ok' : r.why, why, t); assert.deepEqual(flickrAnswer(db, t), { ok: false, message: WHY_NOT[why] })
  }
  assert.deepEqual(renameOffer(db, 'Orange County', () => 'Wait'), { ok: false, kind: 'wait', message: 'Wait' })
  assert.equal(renameOffer(db, { tag: 'x' }, () => '').ok, false)
  noteRename(db, { name: 'orangecounty', shown: 'Orange County', photos: 2 }, ['Orange'], 1)
  assert.equal(renameOffer(db, 'Orange County', () => '').ok, true, 'it can be opened again: nothing waits for you in FlickrFetch')
})

test('off for tags on more than 3,000 photos, where Flickr has dropped tags (owner, 22 Dec 2026)', () => {
  const db = memoryDb()
  const id = addTag(db, 'New Jersey', ['a']); spell(db, id, 'New Jersey', 'new jersey')
  const on = (n: number): void => { db.prepare('UPDATE tag_names SET photo_count = ? WHERE id = ?').run(n, id) }
  on(FLICKR_MAX_PHOTOS); assert.equal(renameOffer(db, 'New Jersey', () => '').ok, true)
  on(FLICKR_MAX_PHOTOS + 1)
  assert.deepEqual(renameOffer(db, 'New Jersey', () => ''), { ok: false, kind: 'no', message: WHY_NOT.big })
  assert.deepEqual(flickrAnswer(db, 'New Jersey'), { ok: false, message: WHY_NOT.big })
  assert.match(WHY_NOT.big, /more than 3,000 photos/)
})

test('the new name is checked before it is copied; other capitals, spacing or accents are allowed (owner’s tests, 3.40 UAT)', () => {
  assert.deepEqual(newNamesFor([' Paris ', 'New York']), { names: ['Paris', 'New York'] })
  for (const good of [['PAIRIS'], ['Pai ris'], ['Café']]) assert.ok('names' in newNamesFor(good), good[0])
  for (const bad of [[], [''], null, ['say "hi"'], ['geo:lat=1'], ['!!!'], ['x'.repeat(101)], [1]]) assert.ok('message' in newNamesFor(bad), JSON.stringify(bad))
})

// ── Capitals or spacing only (Clara M6) ──
const typedLibrary = (n: number, differing: number): { db: Database.Database; typed: Map<string, string> } => {
  const db = memoryDb()
  const ids = Array.from({ length: n }, (_, i) => `p${i}`)
  spell(db, addTag(db, 'New York', ids), 'New York', 'new york')
  return { db, typed: new Map(ids.map((id, i) => [id, i < differing ? 'new york' : 'New York'])) }
}
const reader = (typed: Map<string, string>, seen: string[] = []) => async (id: string): Promise<string[]> => { seen.push(id); const t = typed.get(id); if (t === undefined) throw new Error('gone'); return ['Other', t] }
const ny = { name: 'newyork', shown: 'New York', photos: 0 }

const DAY = 24 * 60 * 60 * 1000
const settle = (db: Database.Database, typed: Map<string, string>, at: number, seen: string[] = []): Promise<number> => settleRenames(db, at, reader(typed, seen), { now: () => at })

test('after an update: not saved, partly saved, saved. Only every photo being right settles it, with nothing to press (owner, 3.40 UAT)', async () => {
  const { db, typed } = typedLibrary(12, 8)
  const id = noteRename(db, { ...ny, photos: 12 }, ['New York'], 1)
  await lookForOthers(db, id, reader(typed))
  const seen: string[] = []
  assert.equal(await settle(db, typed, 2, seen), 0); assert.equal(openRenames(db).length, 1)
  assert.ok(seen.length <= 5, 'a tag that hasn’t changed costs a few reads, not one for each photo')
  for (let i = 0; i < 7; i++) typed.set(`p${i}`, 'New York')
  assert.equal(await settle(db, typed, 3), 0, 'a big change still going on waits for the next update'); assert.equal(settledSpellings(db).size, 0)
  typed.set('p7', 'New York')
  assert.equal(await settle(db, typed, 4), 1); assert.equal(openRenames(db).length, 0)
  assert.deepEqual([...settledSpellings(db).get('newyork')!].sort(), ['New York', 'new york'])
})

test('photos that were right before anything changed never settle a row, unless every photo was read', async () => {
  const { db, typed } = typedLibrary(500, 0)
  const id = noteRename(db, { ...ny, photos: 500 }, ['New York'], 1), seen: string[] = []
  await lookForOthers(db, id, reader(typed, seen))
  assert.ok(seen.length <= LOOK_MAX + 4, 'a big tag isn’t read whole')
  assert.equal(await settle(db, typed, 2), 0); assert.equal(settledSpellings(db).size, 0)
  const small = typedLibrary(9, 0)
  noteRename(small.db, { ...ny, photos: 9 }, ['New York'], 1)
  await lookForOthers(small.db, openRenames(small.db)[0].id, reader(small.typed))
  small.typed.set('p4', 'new york')
  assert.equal(await settle(small.db, small.typed, 2), 0, 'the look from before isn’t trusted: one came in since (Vera N2)')
  small.typed.set('p4', 'New York')
  assert.equal(await settle(small.db, small.typed, 3), 1, 'all 9 were read and none is typed another way')
})

test('a row that leaves is looked at afresh first: photos beyond the first 20 count too (Vera N2)', async () => {
  const { db, typed } = typedLibrary(50, 50)
  const id = noteRename(db, { ...ny, photos: 50 }, ['New York'], 1)
  await lookForOthers(db, id, reader(typed))
  const chosen = new Set(JSON.parse(openRenames(db)[0].sample_json!) as string[])
  for (const k of typed.keys()) if (chosen.has(k)) typed.set(k, 'New York')
  assert.equal(await settle(db, typed, 2), 0, '30 are still wrong'); assert.equal(openRenames(db).length, 1)
  for (const k of typed.keys()) typed.set(k, 'New York')
  // Flickr stops answering partway through the last look: it waits
  let n = 0; assert.equal(await settleRenames(db, 3, async () => { if (++n > 25) throw new Error('offline'); return ['New York'] }, { now: () => 3 }), 0)
  assert.equal(await settle(db, typed, 4), 1)
})

test('many tags waiting: no reads once the limit is reached, names still settle, and the tag looked at longest ago goes first (Vera N4)', async () => {
  const { db, typed } = typedLibrary(30, 30)
  const id = noteRename(db, { ...ny, photos: 30 }, ['New York'], 1)
  await lookForOthers(db, id, reader(typed))
  noteRename(db, { name: 'pairis', shown: 'Pairis', photos: 1 }, ['Paris'], 1)
  await settleRenames(db, 2, async () => { throw new Error('no reads now') }, { now: () => 2, busy: () => true })
  assert.deepEqual(openRenames(db).map(r => [r.tag, r.checked]), [['newyork', null]])
  await settle(db, typed, 3); assert.equal(openRenames(db)[0].checked, 3)
  assert.equal(await settleRenames(db, 4, reader(typed), { gone: () => true }), 0)
})

test('an update that began before the page was opened settles nothing, and waiting ends a few days after an update still finds the old tag', async () => {
  const { db, typed } = typedLibrary(6, 6)
  addTag(db, 'Pairis', ['a'])
  const id = noteRename(db, { ...ny, photos: 6 }, ['New York'], 1000)
  noteRename(db, { name: 'pairis', shown: 'Pairis', photos: 1 }, ['Paris'], 1000)
  await lookForOthers(db, id, reader(typed))
  for (const k of typed.keys()) typed.set(k, 'New York')
  assert.equal(await settle(db, typed, 999), 0); assert.equal(openRenames(db).length, 2)
  for (const k of typed.keys()) typed.set(k, 'new york')
  await settle(db, typed, 1000 + WAIT_DAYS * DAY); assert.equal(openRenames(db).length, 2)
  // Offline then isn't a look, so only the tag the library list still shows stops waiting
  await settleRenames(db, 5e9, async () => { throw new Error('offline') }, { now: () => 5e9 })
  assert.deepEqual(openRenames(db).map(r => r.tag), ['newyork'])
  await settle(db, typed, 5e9); assert.equal(openRenames(db).length, 0); assert.equal(settledSpellings(db).size, 0)
})

test('opened again for the same name, the photos found the first time stay: Save may have been pressed since', async () => {
  const { db, typed } = typedLibrary(300, 300)
  const id = noteRename(db, { ...ny, photos: 300 }, ['New York'], 1)
  await lookForOthers(db, id, reader(typed))
  for (const k of typed.keys()) typed.set(k, 'New York')
  assert.equal(noteRename(db, { ...ny, photos: 300 }, ['New York'], 5), id); assert.ok(hasSample(db, id))
  assert.equal(await settle(db, typed, 6), 1)
  const other = typedLibrary(300, 300), again = noteRename(other.db, { ...ny, photos: 300 }, ['New York'], 1)
  await lookForOthers(other.db, again, reader(other.typed))
  noteRename(other.db, { ...ny, photos: 300 }, ['NEW YORK'], 5); assert.equal(hasSample(other.db, again), false, 'another name needs its own look')
})

test('a big tag is judged by a sample, and photos that lost the tag or can’t be read prove nothing', async () => {
  const { db, typed } = typedLibrary(400, 400)
  const id = noteRename(db, { ...ny, photos: 400 }, ['New York'], 1)
  await lookForOthers(db, id, reader(typed))
  const lost = await readAgain(db, id, async () => ['Other'])
  assert.deepEqual(lost, { left: 0, right: 0, failed: 0, lost: SAMPLE }); assert.equal(worked(lost), false, 'the quotation marks were left out (Vera M4)')
  const none = await readAgain(db, id, async () => { throw new Error('offline') })
  assert.equal(worked(none), false); assert.ok(none.failed <= 6, 'a few failures in a row stop the reading (Vera M3)')
  for (const k of typed.keys()) typed.set(k, 'New York')
  assert.deepEqual(await readAgain(db, id, reader(typed)), { left: 0, right: SAMPLE, failed: 0, lost: 0 })
})

test('a tag with a new name is settled by the library list alone, once no photo has the old one', async () => {
  const db = memoryDb()
  const tag = addTag(db, 'Pairis', ['a', 'b', 'c'])
  const id = noteRename(db, { name: 'pairis', shown: 'Pairis', photos: 3 }, ['New York'], 1000)
  assert.equal(noteRename(db, { name: 'pairis', shown: 'Pairis', photos: 3 }, ['Paris'], 2500), id, 'opened again: one row, not two')
  const never = async (): Promise<string[]> => { throw new Error('no photo needs reading') }
  await settleRenames(db, 2600, never, { now: () => 2600 }); assert.equal(openRenames(db).length, 1)
  db.prepare('UPDATE tag_names SET photo_count = 1 WHERE id = ?').run(tag)
  await settleRenames(db, 2700, never, { now: () => 2700 }); assert.equal(openRenames(db).length, 1, 'a big change part of the way through')
  db.prepare('UPDATE tag_names SET photo_count = 0 WHERE id = ?').run(tag)
  await settleRenames(db, 2800, never, { now: () => 2800 }); assert.equal(openRenames(db).length, 0)
  assert.equal(renamedSince(db, 2400), 'Pairis'); assert.equal(renamedSince(db, 2600), null)
  // A row left from before the Check step was dropped is settled the same way
  noteRename(db, { name: 'pairis', shown: 'Pairis', photos: 3 }, ['Paris'], 3000); db.prepare("UPDATE tag_flickr_rename SET state = 'renamed', how = 'sample' WHERE opened = 3000").run()
  await settleRenames(db, 3100, never, { now: () => 3100 }); assert.equal(openRenames(db).length, 0)
})

test('an edit begun before the page was opened can’t be undone, a later one can, and an edit of the tag holds the offer', () => {
  openDatabase('rename@N00')
  const db = getDb()!
  libraryTables(db); ensureTagEditTables()
  const run = (created: number, state: string, from: string[]): number => {
    const id = Number(db.prepare('INSERT INTO tag_edit_run (created, from_json, to_json, state, touched) VALUES (?, ?, ?, ?, ?)').run(created, JSON.stringify(from), '["Rome"]', state, created).lastInsertRowid)
    db.prepare("INSERT INTO tag_edit_row (run_id, photo_id, seq, status, before_json, after_json) VALUES (?, ?, 1, 'changed', '[]', '[]')").run(id, `p${id}`)
    return id
  }
  registerTagEngine(() => { throw new Error('nothing runs here') }, () => null)
  const first = run(1000, 'done', ['Roma'])
  assert.equal(describeEdit('tags', first)?.undoOff, undefined)
  noteRename(db, { name: 'pairis', shown: 'Pairis', photos: 9 }, ['Paris'], 2000)
  assert.match(describeEdit('tags', first)!.undoOff!, /Can’t be undone: you opened Flickr’s page for Pairis after this edit/)
  assert.notEqual(undoOffFor(first), '')
  const held = run(1500, 'paused', ['Tokio'])
  db.prepare("INSERT INTO tag_edit_row (run_id, photo_id, seq, status) VALUES (?, 'next', 2, 'pending')").run(held)
  assert.equal(undoOffFor(held), '', 'a paused edit can still be put back or finished')
  assert.match(editInWay('tokio'), /paused/); assert.match(editInWay('rome'), /paused/); assert.equal(editInWay('pairis'), '')
  db.prepare("UPDATE tag_edit_run SET state = 'done' WHERE id = ?").run(held)
  lineDb().prepare("INSERT INTO edit_line (created, kind, state, place, ask_json, photos) VALUES (1, 'tags', 'waiting', 1, ?, 1)").run(JSON.stringify({ from: ['New York'], to: ['NYC'] }))
  assert.match(editInWay('newyork'), /queue/)
  assert.equal(undoOffFor(run(3000, 'done', ['Oslo'])), '')
  assert.ok((BACKUP_TABLES as readonly string[]).includes('tag_flickr_rename'), 'a restore keeps Undo off too')
})

test('the window never gets or opens the address, it is never logged, and Undo is refused in the main process', () => {
  const main = src('main/renameOnFlickr.ts')
  assert.doesNotMatch(main, /logError|console\.|BrowserWindow\(|loadURL|url[,:}] *(url)? *\}/)
  assert.equal((main.match(/shell\.openExternal\(url\)/g) ?? []).length, 1)
  assert.doesNotMatch(src('renderer/components/RenameCard.tsx') + src('renderer/ui/renames.ts'), /openExternal|flickr\.com\//)
  assert.match(src('main/tagEdit.ts'), /laterWhy\(n\) : undoOffFor\(runId\)/)
})

test('both ways to edit are on the Tags screen, on a photo and on Health Check rows and plan lines, with the same names (owner, 3.40 UAT)', () => {
  for (const f of ['TagsPanel', 'PhotoDetail']) assert.match(src(`renderer/components/${f}.tsx`), /<TagMenu where="(tags|viewer)"[^\n]*onFlickr=\{/, f)
  for (const f of ['AuditPanel', 'PlanBox']) assert.match(src(`renderer/components/${f}.tsx`), /<EditPair f=/, f)
  for (const where of ['tags', 'viewer'] as const) assert.deepEqual(tagMenuLines(where, 9, where === 'viewer', true).slice(3, 5), ['Edit in FlickrFetch…', 'Edit on Flickr…'])
  assert.deepEqual(editLines(14806, false, true), { here: 'All 14,806 photos, about 7.9 hours. You can undo it.', flickr: 'All 14,806 photos. Flickr may need a while. You can’t undo it.' })
  assert.equal(editLines(312, false, true).flickr, 'All 312 photos. Usually takes seconds. You can’t undo it.')
  assert.equal(editLines(7148, true, true).here, 'All 7,148 photos, not just this one. About 3.7 hours. You can undo it.')
  assert.match(editLines(312, true, false).flickr, /not just this one/); assert.match(editLines(1, false, false).here, /^Its 1 photo, about 1 minute\. You can undo it\. Editing is off, so this turns it on first\.$/)
  assert.match(editLines(undefined, true, true).here, /^Every photo with this tag, not just this one\. You can undo it\.$/)
})

test('one name for the Flickr way everywhere: no screen says Rename on Flickr, and none says Edit tag… for the button that is gone', () => {
  const files = readdirSync(join(process.cwd(), 'src/renderer/components')).filter(f => f.endsWith('.tsx')).map(f => `renderer/components/${f}`).concat('shared/cleanupRules.ts', 'shared/tagEdit.ts', 'shared/tagMenu.ts', 'main/tagEdit.ts', 'main/tagAudit.ts', 'main/renameOnFlickr.ts', 'renderer/ui/renames.ts')
  for (const f of files) assert.doesNotMatch(src(f).split('\n').map(l => l.replace(/\/\/ .*$|\{?\/\*.*\*\/\}?/, '').replace(/^\s*\*.*$|^\/\*\*.*$/, '')).join('\n'), /Edit tag\b|Rename on Flickr|Renam(ing|ed) /, f)
})

test('a row offers Flickr only where one change to the whole tag makes the fix, and past 200 photos it leads there (Clara M4, M5)', () => {
  assert.deepEqual(AUDIT_CATEGORIES.filter(c => !offersFlickr(c)).sort(), ['broken', 'lookalike', 'missing', 'noaccent', 'notwin', 'pairs', 'placetag', 'possessive'])
  const f = { tag: 'newyork', display: 'new york', category: 'spelling' as const, count: 7148, onFlickr: { ok: true, message: '' } }
  assert.equal(overLimit(f, 'New York'), true); assert.equal(overLimit({ ...f, count: 200 }, 'New York'), false)
  assert.equal(overLimit(f, 'Manhattan'), false, 'another name turns FlickrFetch’s button back on'); assert.equal(overLimit(f, ''), false)
  assert.equal(limitLine(f, 'New York'), 'FlickrFetch can change capitals, spacing or punctuation on up to 200 photos, and this tag is on 7,148. Use Edit on Flickr… instead.')
  assert.match(limitLine({ ...f, onFlickr: { ok: false, message: 'x' } }, 'New York'), /Flickr’s page can’t safely change it either\. Use Flickr’s organizer, under Open\.$/)
  const odd = { spellings: ['PEarl HArbor'], tagCount: 900, found: 300, unread: 0 }
  assert.equal(overLimit({ ...f, category: 'junk', count: 300, odd }, 'New York'), false, 'a counted row knows which photos to change')
  assert.deepEqual(flickrStart({ ...f, odd }, 'New York').row, { photos: 300, spelled: 'PEarl HArbor' })
  assert.match(src('renderer/components/EditTagCard.tsx'), /tooBig \? canOnFlickr && toFlickr\(primaryBtn\) : change/)
})

test('an edit of the tag made while its rename was waiting can’t be undone, and other tags’ edits still can (Vera, 3.40 W2)', async () => {
  openDatabase('rename2@N00')
  const db = getDb()!
  libraryTables(db); ensureTagEditTables()
  const run = (created: number, from: string): number => Number(db.prepare("INSERT INTO tag_edit_run (created, from_json, to_json, state, touched) VALUES (?, ?, '[\"Rome\"]', 'done', ?)").run(created, JSON.stringify([from]), created).lastInsertRowid)
  noteRename(db, { name: 'pairis', shown: 'Pairis', photos: 9 }, ['Paris'], 1000)
  const same = run(1500, 'Pairis'), other = run(1500, 'Oslo')
  assert.match(withNoUndo({ photos: 1, willChange: 1, alreadyHave: 0 }, ['Pairis']).noUndo!, /won’t be able to undo this edit\. You recently opened Flickr’s page for “Pairis”/)
  assert.equal(withNoUndo({ photos: 1, willChange: 1, alreadyHave: 0 }, ['Oslo', 'Rome']).noUndo, undefined)
  assert.equal(renamedDuring(db, 1500, ['Oslo', 'Paris']), 'Pairis', 'an edit that puts on the new name counts too (Vera N3)')
  const offer = editLines(9, false, true, true); assert.match(offer.here, /You won’t be able to undo it\.$/)
  assert.match(undoOffFor(same), /You opened Flickr’s page for “Pairis” before making it/); assert.equal(undoOffFor(other), '')
  await settleRenames(db, 2000, async () => [], { now: () => 2001 }); assert.equal(openRenames(db).length, 0)
  assert.equal(renamedDuring(db, 1500, ['Pairis']), 'Pairis')
  // said before such an edit starts, and only then (Vera N1)
  const plain = { photos: 1, willChange: 1, alreadyHave: 0 }
  assert.equal(withNoUndo(plain, ['Pairis']).noUndo, undefined)
  assert.notEqual(undoOffFor(same), '', 'still so once the rename is done')
  assert.equal(undoOffFor(run(3000, 'Pairis')), '', 'an edit after the update that settled it is an ordinary one')
})

test('noted before the page opens (H2), and there is nothing to press afterward (owner, 3.40 UAT)', () => {
  const main = src('main/renameOnFlickr.ts')
  assert.ok(main.indexOf('const id = noteRename(') < main.indexOf('await shell.openExternal(url)'))
  assert.doesNotMatch(main, /refreshAfterChange/, 'your own next update brings the change in; opening the page doesn’t start one')
  for (const f of readdirSync(join(process.cwd(), 'src/renderer/components')).filter(f => f.endsWith('.tsx'))) assert.doesNotMatch(src(`renderer/components/${f}`), /Check your Flickr edit|I didn’t change it|checkRename/, f)
})

test('the rename card says why a name can’t be used while you type it, and never offers to copy it (Tess, 3.40)', () => {
  const card = src('renderer/components/RenameCard.tsx')
  assert.match(card, /problem && list\.length > 0 && <span role="status"/); assert.match(card, /const can = [^\n]*!problem/)
})

// ── Vera's review of the two ways (3.40 fix pass) ──
test('one photo that couldn’t be read leaves it for the next update, but a photo deleted on Flickr doesn’t hold it up (Vera M1)', async () => {
  const { db, typed } = typedLibrary(8, 8)
  const id = noteRename(db, { ...ny, photos: 8 }, ['New York'], 1)
  await lookForOthers(db, id, reader(typed))
  const flaky = await readAgain(db, id, async p => { if (p === 'p3') throw new Error('offline'); return ['New York'] })
  assert.deepEqual([flaky.left, flaky.right, worked(flaky)], [0, 7, false])
  const gone = await readAgain(db, id, async p => { if (p === 'p3') throw new Error('Photo "p3" not found (invalid ID)'); return ['New York'] })
  assert.deepEqual([gone.right, worked(gone)], [7, true])
})

test('a look that never finished isn’t “none found”: nothing is saved, so the next update looks again (Vera M2)', async () => {
  const { db, typed } = typedLibrary(30, 5)
  const id = noteRename(db, { ...ny, photos: 30 }, ['New York'], 1)
  assert.equal(hasSample(db, id), false)
  await lookForOthers(db, id, async () => { throw new Error('offline') })
  assert.equal(hasSample(db, id), false)
  await lookForOthers(db, id, reader(typed))
  assert.equal(hasSample(db, id), true)
  assert.match(src('main/renameOnFlickr.ts'), /if \(!hasSample\(db, id\) && !requestLog\.backgroundShouldWait\(\)\)/)
})

test('a name that two of your tags are typed as, and one beside an old capital accent, never open a page (Vera M5, L3)', () => {
  const db = memoryDb()
  spell(db, addTag(db, 'cafe', ['a']), 'cafe', 'Café')
  const acc = addTag(db, 'cafx', ['b']); named(db, acc, 'café'); spell(db, acc, 'café', 'CAFÉ')
  assert.equal(renameOffer(db, 'Café', () => '').ok, false)
  assert.equal(renameOffer(db, 'CAFÉ', () => '').ok, true)
  const db2 = memoryDb()
  const small = addTag(db2, 'ecx', ['a']); named(db2, small, 'école'); spell(db2, small, 'école')
  assert.equal(renameOffer(db2, 'école', () => '').ok, true)
  const db3 = memoryDb()
  const s3 = addTag(db3, 'ecx', ['a']); named(db3, s3, 'école'); spell(db3, s3, 'école')
  const big = addTag(db3, 'ecy', ['b']); named(db3, big, 'École'); spell(db3, big, 'École')
  assert.equal(renameOffer(db3, 'école', () => '').ok, false)
})
