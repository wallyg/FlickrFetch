import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, getDb } from '../src/main/database'
import { libraryTables, addPhotos, addTag } from './helpers'
import { dbStore, queuedEdit, othersWorked, shownInViewer, theirItem, straightKept, laterTouched, undoOffFor, finishRunHere, makeRun, photosFor, previewEdit, latestProgress, lastEdit, editInWay, ALL_HAVE } from '../src/main/tagEdit'
import { theirTags, plainName } from '../src/main/flickr'
import { BACKUP_TABLES, restoreTables } from '../src/main/backup'
import { keepsAndAdds, addPace, LONG_ADD, finishLines, editLabel, longRunNotice } from '../src/shared/tagEdit'
import { byPerson, whoOf, removeNote, stoppedLine } from '../src/renderer/components/TheirTags'
import { undoWords } from '../src/renderer/components/EditTagCard'
import { PER_TAG_NOTE, TRIED_NOTE } from '../src/main/tagEditRun'
import { writeSidecar } from '../src/main/downloader'
import type { TagEditProgress, PhotoInfo, MetadataSettings } from '../src/shared/types'

// 3.41 Other People's Tags
const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8')
const BY = '12345@N01'

before(() => {
  openDatabase('others341@N00')
  const d = getDb()!
  libraryTables(d)
  d.exec('CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, scan_id INTEGER)')
  addPhotos(d, ['1', '2', '3'].map(id => ({ id })))
  for (const p of ['1', '2', '3']) d.prepare('INSERT OR IGNORE INTO tag_indexed_photo (photo_id, scan_id) VALUES (?, 1)').run(p)
  addTag(d, 'Theatre', ['1', '2', '3']); addTag(d, 'Theater', ['2']); addTag(d, 'both1', ['1']); addTag(d, 'both2', ['1'])
})

test('an edit that keeps its tag and adds another covers only the photos without the new one, and the preview counts the same (#698)', () => {
  const found = photosFor({ from: ['Theatre'], to: ['Theatre', 'Theater'] })
  assert.ok('ids' in found); assert.deepEqual(found.ids.sort(), ['1', '3'])
  const p = previewEdit(['Theatre'], ['Theatre', 'Theater'])
  assert.equal(p.willChange, 2); assert.equal(p.alreadyHave, 1); assert.ok(!p.respell)
  assert.deepEqual(photosFor({ from: ['both1'], to: ['both1', 'both2'] }), { message: ALL_HAVE })
})

test('which edits only add: every kept tag typed exactly the same, and no new one a respelling of it (#698)', () => {
  assert.equal(keepsAndAdds(['a'], ['a', 'b']), true)
  assert.equal(keepsAndAdds(['a', 'b'], ['a', 'b', 'c']), true)
  assert.equal(keepsAndAdds(['a'], ['b', 'c']), false)
  assert.equal(keepsAndAdds(['a'], ['A', 'b']), false, 'a respelling is a change')
  assert.equal(keepsAndAdds(['a'], ['a', 'A']), false)
  assert.equal(keepsAndAdds([], ['a']), false)
  assert.equal(addPace(LONG_ADD), 1); assert.equal(addPace(LONG_ADD + 1), 3)
  assert.ok(longRunNotice(3000, false, true)!.length > 0)
})

test('one tag on one photo is all a removal takes, and anything odd is refused (Vera rules 2, 3 and 8)', () => {
  assert.deepEqual(theirItem('1', 'w 1360'), ['1', 'w 1360'])
  for (const [p, t] of [[null, 'a'], ['x', 'a'], ['1', ''], ['1', ' '], ['1', 'a "b"'], ['1', 'geo:lat=1'], ['1', 3], ['1', 'x'.repeat(301)], [['1', '2'], 'a'], ['1', ['a', 'b']]] as [unknown, unknown][]) assert.equal(theirItem(p, t), null, JSON.stringify([p, t]))
})

test('a kept tag with a long dash or a curly mark stays as typed, so the edit is still an add; new tags are straightened (#698, Vera)', () => {
  assert.deepEqual(straightKept(['Stoke–on–Trent'], ['Stoke–on–Trent', 'Joe’s']), ['Stoke–on–Trent', 'Joe\'s'])
  assert.equal(keepsAndAdds(['Stoke–on–Trent'], straightKept(['Stoke–on–Trent'], ['Stoke–on–Trent', 'Stoke'])), true)
  assert.deepEqual(straightKept(['a'], ['Joe’s']), ['Joe\'s'])
})

test('an edit limited to the oddly spelled photos is remembered as one, through a pause or a wait in the queue, and never counts as only adding (#740)', () => {
  const limited = makeRun({ from: ['Theatre'], to: ['Theatre', 'NYC'], oddTag: 'theatre' }, ['1'])
  assert.equal(dbStore.getRun(limited)?.limited, true)
  assert.equal(dbStore.getRun(makeRun({ from: ['Theatre'], to: ['Theatre', 'NYC'] }, ['1']))?.limited, undefined)
  assert.deepEqual(straightKept(['Joe’s'], ['Joe’s', 'NYC'], true), ['Joe\'s', 'NYC'], 'its own name is saved straight, as before 3.41')
  const main = src('main/tagEdit.ts'), card = src('renderer/components/EditTagCard.tsx')
  assert.ok(main.includes('straightKept(from, to, !!oddTag)')); assert.ok(main.includes("straightKept(f, t, typeof oddTag === 'string' && !!oddTag)"))
  assert.ok(card.includes('const adding = !deleting && !limit && keepsAndAdds(fromAll, toAll)'))
  getDb()!.exec('DELETE FROM tag_edit_row; DELETE FROM tag_edit_run')
})

test('the list is fixed when the run is made, only for photos in the library, and the account is cleared once it is done (Vera rules 3 and 12)', () => {
  const ask = { from: [], to: [], theirs: { by: BY, items: [['1', 'w 1360'], ['3', 'nice'], ['999', 'w 1360']] as [string, string][] } }
  const found = photosFor(ask)
  assert.ok('ids' in found); assert.deepEqual(found.ids.sort(), ['1', '3'], 'a photo not in the library is left out')
  const id = makeRun(ask, found.ids)
  const run = dbStore.getRun(id)!
  assert.deepEqual([run.kind, run.from, run.to], ['others', [], []], 'an older FlickrFetch finds nothing to do')
  assert.deepEqual(dbStore.theirsOn!(id, '1'), [{ tag: 'w 1360', author: BY }]); assert.deepEqual(dbStore.theirsOn!(id, '2'), []); assert.deepEqual(dbStore.theirsOn!(id, '999'), [])
  dbStore.setState(id, 'running'); dbStore.setState(id, 'paused')
  assert.notEqual(editInWay('nice'), '', 'a tag being removed can\'t be renamed on Flickr at the same time (Vera W4)')
  dbStore.saveRow(id, { photoId: '1', status: 'changed', before: ['w 1360'], after: [] })
  dbStore.saveRow(id, { photoId: '3', status: 'skipped' })
  dbStore.setState(id, 'done')
  assert.deepEqual(dbStore.theirsOn!(id, '1'), [])
  assert.equal((getDb()!.prepare("SELECT COUNT(*) AS n FROM tag_edit_theirs WHERE author != ''").get() as { n: number }).n, 0)
  assert.equal(latestProgress()?.kind, 'others')
  const last = lastEdit()
  assert.equal(last?.kind, 'others'); assert.equal(last?.changed, 1); assert.match(last?.label ?? '', /added by someone else$/)
  assert.ok(!JSON.stringify(last).includes(BY))
})

test('who added a tag is never in a backup, and a restore clears the lists (Vera H4)', () => {
  assert.ok(!(BACKUP_TABLES as readonly string[]).includes('tag_edit_theirs'))
  assert.match(src('main/backup.ts'), /DELETE FROM tag_edit_theirs/)
})

test('which tags are someone else\'s: not yours, not machine tags, not ones with no author; names are made safe to show (Vera H3)', () => {
  const list = [{ raw: 'mine', author: 'me' }, { raw: 'w 1360', author: BY, authorname: 'A\u202Eb\u200B  c' }, { raw: 'x', author: '' }, { raw: 'geo:lat=1', author: BY, machine_tag: 1 }]
  assert.deepEqual(theirTags(list, 'me'), [{ tag: 'w 1360', by: BY, name: 'Ab c' }])
  assert.deepEqual(theirTags(list, ''), []); assert.deepEqual(theirTags(undefined, 'me'), [])
  assert.equal([...plainName('é'.repeat(100))].length, 60); assert.equal(plainName(undefined), '')
})

test('the finished words of a removal, and Undo named for what it does', () => {
  const p = (x: Partial<TagEditProgress>): TagEditProgress => ({ runId: 1, state: 'done', kind: 'others', from: [], to: [], total: 1, done: 1, changed: 0, skipped: 0, tooMany: 0, failed: 0, undone: 0, message: '', ...x } as TagEditProgress)
  assert.deepEqual(finishLines(p({ changed: 1 })), ['Removed from 1 photo.'])
  assert.deepEqual(finishLines(p({ failed: 1 })), ['No photos changed.', 'This photo still has the tag: Flickr didn’t remove it. You can try again.'])
  assert.deepEqual(finishLines(p({ state: 'undone', undone: 2 })), ['Put back as your own tags on 2 photos.'])
  assert.equal(undoWords('others'), 'Put back as my tags'); assert.equal(undoWords(''), 'Undo this edit')
  assert.equal(editLabel({ from: [], to: [], kind: 'others', words: ['a'] }), 'Remove “a”, added by someone else')
})

test('the photo\'s page names who added the tags, and says what stays', () => {
  const t = (tag: string, by: string, name: string) => ({ tag, by, name })
  // Each person gets their own Added by line, in the photo's order
  assert.deepEqual(byPerson([t('a', '1', 'Sam'), t('b', '2', 'Lee'), t('c', '1', 'Sam')]).map(l => l.map(x => x.tag)), [['a', 'c'], ['b']])
  assert.equal(whoOf(t('a', '1', 'Sam')), 'Sam'); assert.equal(whoOf(t('a', '1', '')), 'someone else')
  assert.equal(removeNote('Sam', 0), 'Added by Sam. You can put it back, but only as your own tag.')
  assert.match(removeNote('Sam', 1), /^Added by Sam\. Your other photo with this tag keeps it\./); assert.match(removeNote('Sam', 1200), /^Added by Sam\. Your other 1,200 photos with this tag keep it\./)
})

test('someone else\'s tags are read only on your own photos, and removing goes through its own call (Vera)', () => {
  assert.match(src('main/flickr.ts'), /tokenData\.nsid && photo\.owner\?\.nsid === tokenData\.nsid && theirTags\(/)
  const main = src('main/tagEdit.ts')
  assert.match(main, /ipcMain\.handle\('tagEdit:startRemoveTheirs'/)
  assert.equal(main.split('theirs: { by, items: [item] }').length - 1, 1, 'only that call makes such an edit')
  assert.match(src('renderer/components/PhotoDetail.tsx'), /!discoverMode && onTagClick && <TheirTags/)
})

test('a second removal on the same photo doesn\'t stop the first from being put back (Vera must-fix 2)', () => {
  const run = (tag: string): number => { const id = makeRun({ from: [], to: [], theirs: { by: BY, items: [['2', tag]] } }, ['2']); dbStore.saveRow(id, { photoId: '2', status: 'changed', before: [tag], after: [] }); dbStore.setState(id, 'done'); return id }
  const a = run('one'); run('two')
  assert.equal(laterTouched(a), false); assert.equal(undoOffFor(a), '')
})

test('Finish here waits for the first Resume of a photo without its tag, then may give up on it, and the finished screen names the tag (Vera must-fix 3)', () => {
  const id = dbStore.createRun(['ff trial'], ['FF Trial'], ['1'])
  const row = { photoId: '1', status: 'writing' as const, before: ['ff trial'], after: ['FF Trial'] }
  dbStore.saveRow(id, { ...row, note: PER_TAG_NOTE }); dbStore.setState(id, 'paused')
  assert.equal(finishRunHere(id).ok, false)
  dbStore.saveRow(id, { ...row, note: TRIED_NOTE }); dbStore.setMissing(id, '1', [['ff trial', 'FF Trial']])
  assert.equal(finishRunHere(id).ok, true)
  const p = latestProgress()!
  assert.deepEqual(p.missing, ['ff trial'])
  assert.ok(finishLines(p).includes('One photo is missing the tag “ff trial”. Undo this edit tries to put it back.'))
  assert.ok(finishLines({ ...p, changed: 4 }).includes('One photo is missing the tag “ff trial”. Undo this edit tries to put it back, and undoes the edit on your other photos too.'))
  assert.ok(finishLines({ ...p, state: 'undone', missing: ['a', 'b', 'a'] }).includes('Some photos are missing the tag “a” or “b”. Try Undo again tries to put them back.'))
})

test('details files never say who added a tag (Vera must-fix 1)', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ff341-')), 'a.jpg')
  const info = { id: '1', title: 't', description: '', tags: ['w 1360'], dateTaken: null, latitude: null, longitude: null, ownerName: '', ownerPathAlias: '', license: '0', isPrivate: false, theirTags: [{ tag: 'w 1360', by: BY, name: 'Sam' }] } as PhotoInfo
  writeSidecar(file, info, { writeSidecarJson: true } as MetadataSettings)
  const text = readFileSync(`${file}.json`, 'utf8')
  assert.ok(text.includes('w 1360')); assert.ok(!text.includes(BY) && !text.includes('Sam') && !text.includes('theirTags'))
})

test('a queued removal forgets the account once it starts, is removed or can\'t start (Vera H2)', () => {
  const main = src('main/tagEdit.ts')
  assert.equal(main.split('if (a.theirs) forgetWho(').length - 1, 3)
})

test('a queued removal can be followed to its own result, whatever ran after it (Clara)', () => {
  const add = (state: string, runId: number | null, message = ''): number => Number(getDb()!.prepare('INSERT INTO tag_edit_queue (created, ask_json, state, run_id, message) VALUES (1, ?, ?, ?, ?)').run('{"from":[],"to":[]}', state, runId, message).lastInsertRowid)
  const run = makeRun({ from: [], to: [], theirs: { by: BY, items: [['1', 'left']] } }, ['1'])
  dbStore.saveRow(run, { photoId: '1', status: 'changed', before: ['left'], after: [] }); dbStore.setState(run, 'done')
  dbStore.setState(dbStore.createRun(['x'], [], ['2']), 'done')
  const q = queuedEdit(add('started', run))
  assert.equal(q?.progress?.runId, run); assert.equal(q?.progress?.changed, 1)
  assert.deepEqual(queuedEdit(add('dropped', null, 'Why.')), { state: 'dropped', message: 'Why.', progress: null })
  assert.equal(queuedEdit(999999), null)
  getDb()!.exec('DELETE FROM tag_edit_queue')
})

test('a removal that did nothing stays unseen, so the top bar says it after the photo is closed (Clara)', () => {
  const id = makeRun({ from: [], to: [], theirs: { by: BY, items: [['1', 'left']] } }, ['1'])
  dbStore.saveRow(id, { photoId: '1', status: 'failed', note: 'x' }); dbStore.setState(id, 'done')
  assert.equal(othersWorked(id, 'done'), false)
  dbStore.saveRow(id, { photoId: '1', status: 'changed', before: ['left'], after: [] })
  assert.equal(othersWorked(id, 'done'), true); assert.equal(othersWorked(id, 'undone'), false)
})

test('an Undo of one photo\'s saved tags is left for the top bar to say, whether it worked or not (code review, 3.41)', () => {
  const id = dbStore.createRun(['a'], ['b'], ['1'], 'photo')
  dbStore.saveRow(id, { photoId: '1', status: 'undofailed', before: ['a'], after: ['b'] })
  assert.equal(shownInViewer(id, { kind: 'photo', state: 'undone' }), false)
  assert.equal(shownInViewer(id, { kind: 'photo', state: 'done' }), true, 'the photo\'s page shows how a save ended')
  assert.equal(shownInViewer(id, { kind: '', state: 'done' }), false)
  assert.equal(shownInViewer(id, { kind: 'others', state: 'undone' }), false, 'a Put back that failed')
  assert.ok(src('main/tagEdit.ts').includes('if (run && shownInViewer(runId, run)) markSeen(runId)'))
})

test('the words on the photo page can be followed from there, and a refused Put back keeps its button (Clara)', () => {
  assert.equal(stoppedLine({ state: 'paused', message: '' }), 'This change stopped partway. To finish it, close this photo and press Tag edit paused at the top of the window.')
  assert.match(stoppedLine({ state: 'stopped', message: 'Flickr is busy.' }), /^Flickr is busy\. To finish it, close this photo and press Tag edit stopped /)
  const ui = src('renderer/components/TheirTags.tsx')
  assert.ok(ui.includes("if (!r.ok) change(j.tag, { step: 'removed', message: r.message.replace("))
  assert.ok(ui.includes('searchMisses(t.tag)'))
})

test('moving to the next photo never shows the last one\'s details, not even for a moment (Tess)', () => {
  assert.ok(src('renderer/components/PhotoDetail.tsx').includes('const info = readInfo?.id === photo.id ? readInfo : null'))
})

test('a restore leaves no removal list behind, so a restored run has nothing to take off (Vera H4)', () => {
  const id = makeRun({ from: [], to: [], theirs: { by: BY, items: [['1', 'left']] } }, ['1'])
  assert.equal(dbStore.theirsOn!(id, '1').length, 1)
  restoreTables(getDb()!, { account: { nsid: 'me' }, tables: {} } as never, 'me')   // last here: it empties the tables
  assert.deepEqual(dbStore.theirsOn!(id, '1'), [])
})
