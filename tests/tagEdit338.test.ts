import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, getDb } from '../src/main/database'
import { dbStore, laterTouched, lastEdit, cleanPhotoIds, previewOnPhotos, previewEdit, tagsOnPhotos, tagEditQueue, MAX_SELECTED } from '../src/main/tagEdit'
import { TagEditor, type EditFlickr, type EditableTag } from '../src/main/tagEditRun'
import { applyPhotoEdit, editLabel, finishLines } from '../src/shared/tagEdit'
import { listNames } from '../src/shared/tags'
import { separateReason, separateNote, separateParts } from '../src/shared/separateTag'
import { changeLine, savedForm } from '../src/renderer/components/PhotoTagsCard'
import { separateTags } from '../src/main/tagAudit'
import { pillText } from '../src/renderer/components/TagEditPill'
import type { TagEditProgress } from '../src/shared/types'

// 3.38 Tag Editing Upgrades: one photo's whole tag list (#559), removing a tag from selected photos (#560), waiting edits (#489), Undo of the last
// edit after the card closes (#500), Greek circumflex tags (#615), finished runs' unreached photos (#518) and tags Flickr keeps apart (#617).

const src = (rel: string): string => readFileSync(join(process.cwd(), 'src', rel), 'utf8')

before(() => {
  openDatabase('tagedit338@N00')
  getDb()!.exec(`
    CREATE TABLE IF NOT EXISTS tag_names (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, photo_count INTEGER NOT NULL DEFAULT 0, display TEXT);
    CREATE TABLE IF NOT EXISTS tag_photo (tag_id INTEGER NOT NULL, photo_id TEXT NOT NULL, PRIMARY KEY (tag_id, photo_id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS tag_raw (tag_id INTEGER NOT NULL, raw TEXT NOT NULL, raw_lower TEXT NOT NULL, PRIMARY KEY (tag_id, raw));
    CREATE TABLE IF NOT EXISTS tag_indexed_photo (photo_id TEXT PRIMARY KEY, last_update INTEGER NOT NULL, scan_id INTEGER NOT NULL);
    INSERT INTO tag_names (id, name, photo_count, display) VALUES (1, 'brooklyn', 5, 'brooklyn'), (2, 'bridge', 2, 'bridge'), (3, 'placedelÉtoile', 3, 'Place de l''Étoile');
    INSERT INTO tag_photo (tag_id, photo_id) VALUES (1, '11'), (1, '12'), (1, '13'), (1, '14'), (1, '15'), (2, '11'), (2, '12'), (3, '11'), (3, '20'), (3, '21');
    INSERT INTO tag_indexed_photo (photo_id, last_update, scan_id) VALUES ('11', 0, 1), ('12', 0, 1), ('13', 0, 1), ('14', 0, 1), ('15', 0, 1), ('16', 0, 1), ('20', 0, 1), ('21', 0, 1);`)
})

// ── #615 ──
test('a Greek tag with a circumflex is looked up under both of the names Flickr gives such tags (#615)', () => {
  assert.ok(listNames('Περικλῆς').includes('περικλη\u0342σ'), 'kept as a separate circumflex')
  assert.ok(listNames('Ἑρμοῦ πόλις').includes('ἑρμουπόλισ'), 'dropped')
  assert.deepEqual(listNames('Paris'), ['paris'])   // other tags are looked up as before
})

// ── #559 ──
test('one photo\'s edited list is applied to its tags as they are now: machine tags and tags not shown stay, a retyped tag is swapped (#559)', () => {
  const now = ['nyc', 'brooklyn', 'geo:lat=40.7', 'harbor']
  assert.deepEqual(applyPhotoEdit(now, ['nyc', 'brooklyn'], ['Brooklyn', 'night']), { next: ['geo:lat=40.7', 'harbor', 'Brooklyn', 'night'], changed: true, overLimit: false })
  assert.equal(applyPhotoEdit(now, [], ['Harbor']).changed, false, 'the same tag in other capitals, not taken off, is not added twice')
  assert.equal(applyPhotoEdit(Array.from({ length: 75 }, (_, i) => `t${i}`), [], ['one more']).overLimit, true)
})

test('the card says what a save changes, leaving out empty groups (#559)', () => {
  assert.equal(changeLine(['nyc', 'brooklyn'], ['Brooklyn', 'night', 'harbor']), 'Adds: night, harbor · Removes: nyc · Retyped: brooklyn → Brooklyn')
  assert.equal(changeLine(['a'], ['a']), '')
})

test('a one-photo run keeps machine tags and anything added on Flickr since, and never writes to someone else\'s photo (#559, Vera)', async () => {
  const photos: Record<string, EditableTag[]> = { '30': [{ raw: 'nyc', machine: false, author: 'me' }, { raw: 'geo:lat=1', machine: true, author: 'me' }, { raw: 'added later', machine: false, author: 'me' }] }
  const sets: [string, string[]][] = []
  const flickr: EditFlickr = { async getTags(id) { return photos[id] }, async setTags(id, tags) { sets.push([id, tags]) }, async addTags() { throw new Error('not used') }, async removeTag() { throw new Error('not used') } }
  const runId = dbStore.createRun(['nyc'], ['NYC', 'night'], ['30'], 'photo')
  await new TagEditor(dbStore, flickr, { ownerNsid: 'me', paceMs: 0, sleep: async () => undefined }).run(runId)
  assert.deepEqual(sets, [['30', ['geo:lat=1', 'added later', 'NYC', 'night']]])
  assert.equal(dbStore.getRun(runId)?.kind, 'photo')
  const main = src('main/tagEdit.ts')
  assert.match(main, /if \(!owner \|\| !me \|\| owner !== me\) throw new Error\(NOT_YOURS_NOTE\)/, 'never written to unless it is certainly yours (W5)')
  assert.match(main, /if \(!sameSet\(now\.tags, shown\)\) return \{ message: CHANGED_SINCE \}/, 'stops when the photo changed since the card opened')
  assert.doesNotMatch(main, /OTHERS_ON_PHOTO/, 'since the trial, a photo with someone else\'s tags is saved one tag at a time (W9)')
  assert.match(main, /if \(!got\.owner \|\| !me \|\| got\.owner !== me\) return \{ ok: false/, 'the viewer card fails closed too')
  assert.match(main, /if \(inLibrary\(\[photoId\]\)\.length === 0\) return \{ ok: false/, 'a one-photo save is checked against the library list (W5)')
  assert.match(main, /status = 'writing' AND note = \?"\)\.get\(runId, PER_TAG_NOTE\)/, 'Finish here waits for a photo stopped partway (W3)')
})

// ── #560 ──
test('a selection from the window is checked: digits only, no repeats, not empty, not too long; never widened to the whole tag (#560, Vera)', () => {
  assert.deepEqual(cleanPhotoIds(['11', '12', '11']), ['11', '12'])
  assert.equal(cleanPhotoIds([]), null)
  assert.equal(cleanPhotoIds(['11', '1; DROP']), null)
  assert.equal(cleanPhotoIds('11'), null)
  assert.equal(cleanPhotoIds(Array.from({ length: MAX_SELECTED + 1 }, (_, i) => String(i))), null)
  const main = src('main/tagEdit.ts')
  assert.match(main, /ipcMain\.handle\('tagEdit:startOnPhotos'[\s\S]*?if \(!f \|\| f\.length === 0 \|\| !ids\) return \{ ok: false/)
})

test('removing from selected photos counts only the selected photos that have the tag, and the others that keep it (#560)', () => {
  const p = previewOnPhotos(['brooklyn'], ['11', '12', '16'])
  assert.equal(p.photos, 2); assert.equal(p.willChange, 2); assert.equal(p.selected, 3); assert.equal(p.others, 3)
  assert.deepEqual(tagsOnPhotos(['11', '12']).slice(0, 2), [{ tag: 'bridge', photos: 2 }, { tag: 'brooklyn', photos: 2 }])
})

test('the select rows name the tag on the button when the screen is filtered to exactly one (#560, the owner\'s pick)', () => {
  const page = src('renderer/pages/MainPage.tsx')
  assert.match(page, /const label = tag \? `Remove \$\{tag\} from \$\{countOf\(ids\.size, 'photo'\)\}…` : `Remove a tag from \$\{countOf\(ids\.size, 'photo'\)\}…`/)
  assert.equal((page.match(/removeTagButton\((?:album|photostream)SelectedIds/g) ?? []).length, 2, 'on the Photostream and album select rows')
})

// ── #616 ──
test('the preview names other tags on the photos that Flickr still keeps under an old name, which a change could split (#616)', () => {
  const p = previewOnPhotos(['brooklyn'], ['11', '12'])
  assert.deepEqual(p.oldForms, ["Place de l'Étoile"])
  assert.equal(previewOnPhotos(['bridge'], ['12']).oldForms, undefined)
})

// ── #518 ──
test('a run that finishes or is undone marks the photos it never reached, so none is left "pending" (#518)', () => {
  const id = dbStore.createRun(['x'], [], ['40', '41'])
  dbStore.saveRow(id, { photoId: '40', status: 'changed', before: ['x'], after: [] })
  dbStore.setState(id, 'undone')
  const rows = getDb()!.prepare('SELECT status FROM tag_edit_row WHERE run_id = ? ORDER BY seq').all(id) as { status: string }[]
  assert.deepEqual(rows.map(r => r.status), ['changed', 'dropped'])
})

// ── #500 ──
test('Undo stays for the newest edit that changed photos, and an older edit a later one built on can\'t be undone (#500, Vera)', () => {
  const a = dbStore.createRun(['A'], ['B'], ['50'])
  dbStore.saveRow(a, { photoId: '50', status: 'changed', before: ['A'], after: ['B'] }); dbStore.setState(a, 'done')
  assert.equal(lastEdit()?.runId, a)
  assert.equal(lastEdit()?.label, 'A → B')
  const b = dbStore.createRun(['B'], ['C'], ['50', '51'])
  dbStore.saveRow(b, { photoId: '50', status: 'changed', before: ['B'], after: ['C'] }); dbStore.setState(b, 'done')
  assert.equal(laterTouched(a), true, 'undoing A now would leave a mix of both')
  assert.equal(laterTouched(b), false)
  assert.equal(lastEdit()?.runId, b)
  assert.equal(lastEdit()?.changed, 1)
  getDb()!.prepare("UPDATE tag_edit_row SET status = 'undone' WHERE run_id = ?").run(b); dbStore.setState(b, 'undone')
  assert.equal(lastEdit(), null, 'once the newest is undone, nothing older is offered')
  assert.match(src('main/tagEdit.ts'), /if \(laterTouched\(runId\)\) return \{ ok: false, message: LATER_TOUCHED \}/)
})

// ── #489 ──
test('waiting edits live in the account\'s database, start one after another from the main process, and hold on a stop (#489, Vera)', () => {
  assert.deepEqual(tagEditQueue(), { waiting: [], dropped: [] })
  const main = src('main/tagEdit.ts')
  assert.match(main, /if \(run\?\.state === 'done' \|\| run\?\.state === 'undone'\) startNextAfter\(runId, getWindow\)/, 'only a finished edit lets the next start')
  assert.match(main, /function startNext\([\s\S]*?if \(isBusy\(\) \|\| held\(\) \|\| waitingForUpdate\) return[^\n]*\s+try \{ requireEditing\(\) \} catch \{ return \}/)
  // 3.38 UAT (owner): after an edit that changed photos, the next waits for the library update that began after it ended, or 90 s at most
  assert.match(main, /if \(!asked \|\| waitingCount\(\) === 0\) \{ setTimeout\(\(\) => startNext\(getWindow\), PACE_MS\); return \}/)
  assert.match(main, /if \(!waitingForUpdate \|\| lastScanStartedAt\(\) < waitingForUpdate\.since\) return/)
  assert.match(main, /onScanFinished\(\(\) => updateFinished\(getWindow\)\)/)
  assert.match(src('main/tagIndex.ts'), /scanning = true\n  scanStartedAt = Date\.now\(\)/)
  assert.match(main, /const found = photosFor\(a\)\s+if \('message' in found\) \{[^\n]*\n[^\n]*\n\s+d\.prepare\("UPDATE tag_edit_queue SET state = \?, message = \? WHERE id = \?"\)\.run\(found\.message === NO_PHOTOS \? 'removed' : 'dropped'/, 'each worked out at its turn; one an earlier edit took care of leaves quietly (Clara)')
  assert.match(main, /if \(twin\) return \{ ok: true, queued: twin\.id, ahead: waiting, already: true/, 'the same edit is not queued twice (Clara)')
  assert.equal(pillText({ runId: 1, state: 'running', message: '', total: 1200, done: 340, changed: 0, skipped: 0, tooMany: 0, failed: 0, undone: 0, waiting: 2 } as TagEditProgress), 'Editing tags · 340 of 1,200 photos · 2 queued')
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /const queueIt = true/)   // Change is one action: now, or after what's running (owner, 3.38 UAT)
  assert.doesNotMatch(card, /'Add to queue'/)
  assert.match(card, /`It starts when \$\{queuedAhead === 1 \? 'the edit ahead of it finishes'/)
})

test('labels for the waiting list and Last edit line', () => {
  assert.equal(editLabel({ from: ['Pairis'], to: ['Paris'] }), 'Pairis → Paris')
  assert.equal(editLabel({ from: ['brooklyn'], to: [] }), 'Delete the tag \u201cbrooklyn\u201d')   // a whole-library delete says Delete, as its tab and result do (Clara)
  assert.equal(editLabel({ from: ['brooklyn'], to: [], kind: 'selected' }), 'Remove the tag \u201cbrooklyn\u201d')
  assert.match(src('renderer/components/EditTagCard.tsx'), /deleting \? 'Delete and next' : 'Change and next'/)
  assert.match(src('renderer/components/EditTagCard.tsx'), /foot: \{ display: 'flex', flexWrap: 'wrap'/)
  assert.equal(editLabel({ from: ['a'], to: ['b'], kind: 'photo' }), "Save this photo's tags")
})

// ── #410 ──
test('Change and next sends the edit to the waiting list and opens the next finding at once; Cancel is Skip while walking (#410)', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /if \(andNext && next\) \{ next\.go\(true, fromAll\); return \}/)
  assert.match(card, /walking && next \? <button style=\{quietBtn\} onClick=\{\(\) => next\.go\(true\)\}>Skip<\/button>/)
  assert.match(src('renderer/components/AuditPanel.tsx'), /canEdit\(f\) && !walk\.sent\.has\(f\.display\)/, 'rows just sent are not offered again')
})

// ── #617 ──
test('a tag Flickr keeps apart is marked, with a note that says why and where to fix it (#617)', () => {
  assert.equal(separateReason('Musée d\u2019Orsay'), 'its curly apostrophe')
  assert.equal(separateReason('Musée d\'Orsay'), null)
  assert.equal(separateNote('Musée d\u2019Orsay'), "Flickr keeps this apart from Musée d'Orsay because of its curly apostrophe, so a search for one misses photos with the other. Fix it in Health Check › Tags.")
  assert.deepEqual(separateParts('a\u2013b'), ['a', '\u2013', 'b'])
  assert.equal(separateReason('Cafe\u0301'), 'an accent typed apart from its letter')
  assert.match(src('renderer/components/TagMenu.tsx'), /label: 'Fix in Health Check', rule: true, onClick: \(\) => openTagCheck\('pairs'\)/)
})

test('the mark goes only on a tag whose twin is also one of your tags, and not once the pair is marked fine (#617, smoke test 3.38)', () => {
  const db = getDb()!
  db.exec(`CREATE TABLE IF NOT EXISTS tag_audit_state (tag_name TEXT NOT NULL, category TEXT NOT NULL, status TEXT NOT NULL, replacement TEXT, display TEXT, photo_count INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY (tag_name, category));
    INSERT INTO tag_names (id, name, photo_count, display) VALUES (40, 'wilkes\u2013barre', 9, 'Wilkes\u2013Barre'), (41, 'wilkesbarre', 1, 'Wilkes-Barre'),
      (42, 'vieuxqu\u00e9bec\u2013capblanc', 199, 'Vieux-Qu\u00e9bec\u2013Cap-Blanc'), (43, 'mus\u00e9ed\u2019orsay', 2, 'Mus\u00e9e d\u2019Orsay');`)
  assert.deepEqual(separateTags(db).sort(), ['wilkes\u2013barre'])   // Vieux-Québec's long dash and the lone curly apostrophe split nothing
  db.exec(`INSERT INTO tag_names (id, name, photo_count, display) VALUES (44, 'wilkes\u2013barr\u00e9', 1, 'Wilkes\u2013Barr\u00e9'), (45, 'wilkesbarr\u00e9', 1, 'Wilkes-Barr\u00e9')`)
  db.prepare("INSERT INTO tag_audit_state (tag_name, category, status, updated_at) VALUES ('wilkes\u2013barr\u00e9', 'pairs', 'fine', 0)").run()
  assert.deepEqual(separateTags(db), [], 'a fine mark covers the accent twin too, as in Health Check')
  db.exec("DELETE FROM tag_audit_state; DELETE FROM tag_names WHERE id >= 40")
  for (const f of ['TagsPanel.tsx', 'PhotoDetail.tsx', 'TagMenu.tsx']) assert.doesNotMatch(src(`renderer/components/${f}`), /separateReason\(/, `${f} marks from the library list, not the characters alone`)
})

test('a viewer save straightens only the tags you typed, never one already on the photo (smoke test 3.38)', () => {
  const shown = ['Vieux-Qu\u00e9bec\u2013Cap-Blanc', 'sunset']
  assert.deepEqual(savedForm(shown, [...shown, 'Wilkes\u2013Barre']), ['Vieux-Qu\u00e9bec\u2013Cap-Blanc', 'sunset', 'Wilkes-Barre'])
  assert.equal(changeLine(shown, savedForm(shown, shown)), '')   // opening the card on such a photo shows no change and Save stays off
  assert.match(src('main/tagEdit.ts'), /shown\.includes\(t\) \? \[t\] : straightTags\(\[t\]\)/)
})

test('Clara\'s 3.38 screenshot pass, as the owner chose: Queue words, a quiet Last edit Undo with a check, a gray spellings chip, Remove opens on its preview, viewer Edit', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /<div style=\{styles\.queueHead\} aria-label=\{`[^`]*in the queue`\}>Queue · \{queue\.waiting\.length\.toLocaleString\('en-US'\)\}<\/div>/)
  assert.doesNotMatch(card, /waiting list|Waiting to start/, 'the owner chose Queue over waiting list (20 Dec)')
  assert.match(card, /const lastLine = last && !inWay && !selection && !initialFrom\?\.length/, 'never under another tag\'s name')
  assert.match(card, /style=\{putAsideBtn\}[^>]*onClick=\{\(\) => setAskUndo\(true\)\}>Undo this edit/, 'Undo asks first')
  assert.match(card, /Undo this edit\? \{last\.changed === 1 \? 'The photo gets'/)
  assert.match(card, />Keep edit<\/button>/)
  assert.match(card, /\|\| !!selection\?\.tag\)/, 'Remove X from N photos opens on its preview')
  assert.match(src('renderer/components/TagsPanel.tsx'), /variantChip: \{ \.\.\.chipLabel, background: 'var\(--ff-grey-100\)'/)
  assert.match(src('renderer/components/PhotoDetail.tsx'), /aria-label="Edit this photo's tags"[^\n]{0,300}?setEditAllTags\(true\)\}>Edit<\/button>/)
})

test('a curly-apostrophe spelling Flickr filed inside the plain tag is found, and its fix is a retyping of those photos (3.38 UAT: Musee d\u2019Orsay)', () => {
  const db = getDb()!
  db.exec(`INSERT INTO tag_names (id, name, photo_count, display) VALUES (60, 'museedorsay', 3, 'Musee d\u2019Orsay');
    INSERT INTO tag_raw (tag_id, raw, raw_lower) VALUES (60, 'Musee d\u2019Orsay', 'musee d\u2019orsay'), (60, 'Musee d''Orsay', 'musee d''orsay');
    INSERT INTO tag_photo (tag_id, photo_id) VALUES (60, '11'), (60, '12'), (60, '13');`)
  const p = previewEdit(['Musee d\u2019Orsay'], ["Musee d'Orsay"])
  assert.equal(p.photos, 3, 'its photos are found under the tag Flickr filed the spelling under')
  assert.equal(p.willChange, 3)
  assert.equal(p.respell, true, 'a retyping: only the photos typed the curly way end up changed')
  db.exec("DELETE FROM tag_photo WHERE tag_id = 60; DELETE FROM tag_raw WHERE tag_id = 60; DELETE FROM tag_names WHERE id = 60")
})

test('opened for a tag, a clean result that finished while the card was closed doesn\'t take over; one with photos to deal with still does (3.38 UAT)', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /if \(e\.on && p && p\.unseen && initialFrom\?\.length && \(p\.state === 'done' \|\| p\.state === 'undone'\) && !leftToDeal\(p\)\) \{ void window\.flickrAPI\.markTagEditSeen\(p\.runId\)/)
  assert.match(card, /\(p\.failed \?\? 0\) \+ \(p\.tooMany \?\? 0\)[^\n]*\(p\.othersTags \?\? 0\)[^\n]*> 0/)
})

test('Clara\'s queue review: honest waiting words, a short queue in the card, a warned viewer save, named viewer saves and a quit warning (3.38)', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /'It starts once you resume or finish the paused edit\. To do that, press Tag edit paused at the top of the window\.'/)
  assert.match(card, /'Already in the queue\. '/)
  assert.match(card, /If you quit FlickrFetch, queued edits stay here\. A running edit pauses until you resume it, and the queue waits for it\./)
  assert.match(card, /queue\.waiting\.slice\(0, QUEUE_SHORT\)/)
  const viewer = src('renderer/components/PhotoTagsCard.tsx')
  assert.match(viewer, /When you press Save tags, your changes join the queue and are saved when that edit finishes\./)
  assert.match(viewer, /\{waitNote && <div style=\{styles\.warn\} role="status">/)
  assert.equal(editLabel({ from: [], to: [], kind: 'photo', title: 'Brooklyn Bridge at dusk' }), 'Save tags on \u201cBrooklyn Bridge at dusk\u201d')
  assert.equal(editLabel({ from: [], to: [], kind: 'photo', title: '' }), 'Save tags on an untitled photo')
  const index = src('main/index.ts')
  assert.match(index, /const edit = n === 0 \? tagEditRunning\(\) : null/)
  assert.match(index, /buttons: \["Don't quit", 'Quit'\], defaultId: 0, cancelId: 0/)
})

// ── Paige's 3.38 words ──
test('the Edit tag card uses the 3.38 words (Paige)', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  for (const w of ["placeholder={deleting ? 'The tag to delete' : 'The tag to replace'}", '`Edit ${shownTags.length} tags: ', '`Now edit ${initialFrom?.join', "Fix Flickr's search for {photosWord(offer)}", '>Undo this edit</button>', "This photo doesn't have this tag."]) assert.ok(card.includes(w), w)
  assert.ok(!card.includes('until you close this window'))
  assert.ok(!card.includes('Go on to'))
  const p = { runId: 1, state: 'done', message: '', total: 3, done: 3, changed: 2, skipped: 0, tooMany: 0, failed: 0, undone: 0, unsure: 1 } as TagEditProgress
  assert.match(finishLines(p).join(' '), /Undo this edit checks it/)
})

// ── 3.38 fix pass ──
test('a tag id is only used on the photo it was read from (H2), and only the owner\'s own tags are planned for removal (W1)', async () => {
  const { idBelongsTo, perTagPlan } = await import('../src/shared/perTag')
  assert.equal(idBelongsTo('1713009-55720404940-77064782', '55720404940'), true)
  assert.equal(idBelongsTo('1713009-55720404940-77064782', '55720404941'), false)
  assert.equal(idBelongsTo('77064782', '55720404940'), false)
  assert.equal(idBelongsTo('1-2-3&tag_id=4', '2'), false)
  const tags = [{ id: '1-9-1', raw: 'old', clean: 'old', author: 'me', machine: false }, { id: '1-9-2', raw: 'theirs', clean: 'theirs', author: 'x', machine: false }]
  const p = perTagPlan(tags, ['new'], 'me')
  assert.deepEqual(p.adds, ['new']); assert.deepEqual(p.removes.map(t => t.raw), ['old']); assert.deepEqual(p.others.map(t => t.raw), ['theirs'])
})

test('every progress update carries the edit\'s name, so the pill and progress screen say what is running (3.38 UAT)', () => {
  const main = src('main/tagEdit.ts')
  assert.match(main, /webContents\.send\('tagEdit:progress', \{ \.\.\.p, waiting: waitingCount\(\), dropped: droppedCount\(\), label: runLabel\(p\) \}\)/)
})

test('Lookalike characters can check its rows\' photos, so spellings no photo has anymore leave the list (owner, 3.38)', async () => {
  const { ghostLine } = await import('../src/shared/oddTags')
  const { lookalikeClearedNote, countScope } = await import('../src/main/tagAudit')
  assert.equal(ghostLine(43, 300), '43 rows may be out of date. Flickr can keep listing a spelling after no photo uses it anymore. Press Check photos to look at the 300 photos these rows cover (about 5 minutes). Nothing changes on Flickr. Rows with no photos left are removed from the list.')
  assert.match(ghostLine(1, 1), /^1 row may be out of date\. .* look at the photo this row covers/)
  assert.equal(lookalikeClearedNote(40, 3), 'Checked. 40 rows were for spellings no photo uses anymore, so they were removed. The other 3 still have photos with their spelling. Press Edit tag… to fix them.')
  assert.equal(lookalikeClearedNote(1), 'Checked. 1 row was for a spelling no photo uses anymore, so it was removed.')
  assert.equal(lookalikeClearedNote(0), 'Checked. Every spelling in this list is still on at least one photo.')
  assert.equal(countScope('lookalike'), 'lookalike'); assert.equal(countScope('anything else'), 'counted'); assert.equal(countScope(undefined), 'counted')
  const panel = src('renderer/components/AuditPanel.tsx')
  assert.match(panel, /<button style=\{styles\.primaryBtn\} onClick=\{startCount\}>Check photos<\/button>/)
})

test('an edit\'s name is remembered per library, so another account\'s run with the same number never shows it (3.38 code review)', () => {
  assert.match(src('main/tagEdit.ts'), /const key = `\$\{dbGeneration\(\)\}:\$\{p\.runId\}`/)
})

test('after a library update the Tags list keeps its rows until the new ones arrive, instead of flashing "0 tags" (3.38 UAT)', () => {
  const panel = src('renderer/components/TagsPanel.tsx')
  assert.match(panel, /if \(lastQueryRef\.current === query && pagesRef\.current\.size > 0\) \{[\s\S]{0,300}softRef\.current = true/)
  assert.match(panel, /if \(pageIndex === 0 && softRef\.current\) \{ softRef\.current = false; pagesRef\.current = new Map\(\) \}/)
})

test('a fix already waiting in the queue says so, and offers only Next, not a second Change (3.38 UAT)', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /const alreadyQueued = !selection && !scope \? queue\?\.waiting\.find\(/)
  assert.match(card, /This edit is already in the queue and will run on its own\. There's nothing more to do here\. \{next \? 'Press Next to go on\.' : 'Press Close\.'\}/)
  assert.match(card, /const can = preview\.willChange > 0 && !busy && !tooBig && !done/)
  assert.match(card, /onClick=\{\(\) => next\.go\(true, fromAll\)\}>Next<\/button>/)
})

test('queue rows are one line each with the full name on hover, and the list scrolls after about six (3.38 UAT)', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /<span style=\{styles\.queueLine\} title=\{w\.label\}>\{w\.label\}<\/span>/)
  assert.match(card, /queueRows: \{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 6 \* 22, overflowY: 'auto' \}/)
  assert.match(card, /queueLine: \{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' \}/)
})

test('Pause and Stop sit under the running edit\'s bar, not below the queue; the footer has Close (owner, 3.38 UAT)', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /\{\(going \|\| \(left > 0 && p\.undone === 0\)\) && <div style=\{styles\.runRow\}>[\s\S]{0,200}You can close this\. It keeps going\.[\s\S]{0,200}<button key="pause-resume"[^\n]{0,160}?>Pause<\/button>[\s\S]{0,400}<button key="stop"[^\n]{0,160}?>Stop<\/button>/)
  assert.match(card, /foot = going\n\s*\? <button style=\{quietBtn\} onClick=\{close\}>Close<\/button>/)
})

test('each list shows only its own count, and another list\'s count is mentioned only when this list has photos waiting (#682, #683)', async () => {
  const { otherCountLine, coversList } = await import('../src/shared/oddTags')
  assert.equal(otherCountLine('junk', 'lookalike'), 'Count odd spellings is running for Odd characters. Press Check photos here when it finishes.')
  assert.equal(otherCountLine('lookalike', 'twocaps'), 'Check photos is running for Lookalike characters. Press Count odd spellings here when it finishes.')
  assert.equal(coversList('counted', 'twocaps'), true, 'the all-three recount counts for each counted list')
  assert.equal(coversList('junk', 'twocaps'), false)
  const main = src('main/tagAudit.ts')
  assert.match(main, /if \(counting\.running\) return coversList\(countingScope, scope\) \? \{ ok: true \} : \{ ok: false, message: otherCountLine\(countingScope, scope\) \}/)
  const panel = src('renderer/components/AuditPanel.tsx')
  assert.match(panel, /\(otherRunning && oddCount\.toRead > 0\)/, 'the other count is mentioned only when this list has photos waiting')
})
