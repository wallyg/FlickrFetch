import test from 'node:test'
import assert from 'node:assert/strict'
import { memoryDb, addTag } from './helpers'
import { saveText, undoText, MAYBE_SAVED, MAYBE_UNDONE, NOT_YOURS, type TextFlickr, type TextLog } from '../src/main/textEditRun'
import { textLog, ensureTextEditTable, lastEdit, noteText, titleSuggestion } from '../src/main/textEdit'
import { StopEdit } from '../src/main/tagEditRun'
import { forEditing, changeFor, clearsDescription, changedWhen, takenLine, undoPartly, CHANGED_SINCE_OPEN, UNDO_LEFT_ALONE } from '../src/shared/textEdit'
import { titleChanges, type Piece } from '../src/shared/titleDiff'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DESC_COPIES_TITLE } from '../src/shared/descriptionFlags'
import type { PhotoText, TextChange } from '../src/shared/types'

// Editing one photo's title and description (#337). Names and places here are made up.

const ME = '1@N01'

// A stand-in for Flickr that stores text the way the trial showed: titles lose spaces at the ends; descriptions come back as web code
const stored = (d: string): string => d.replace(/&(?!(?:amp|quot|lt|gt);)/g, '&amp;').replace(/"(?![^<>]*>)/g, '&quot;')
class Fake implements TextFlickr {
  writes: TextChange[] = []
  failRead = 0                    // this many reads fail
  failWrite: 'before' | 'after' | 'stop' | null = null
  readsOffAfterWrite = false
  constructor(public text: PhotoText, public owner = ME) {}
  async read(): Promise<PhotoText & { owner: string }> {
    if (this.failRead > 0) { this.failRead--; throw new Error('timeout') }
    return { ...this.text, owner: this.owner }
  }
  async write(_id: string, change: TextChange): Promise<void> {
    if (this.failWrite === 'stop') throw new StopEdit('Flickr is asking us to slow down.')
    if (this.failWrite === 'before') { if (this.readsOffAfterWrite) this.failRead = 9; throw new Error('timeout') }
    this.writes.push(change)
    if (change.title !== undefined) this.text = { ...this.text, title: change.title.trim() }
    if (change.description !== undefined) this.text = { ...this.text, description: stored(change.description) }
    if (this.readsOffAfterWrite) this.failRead = 9
    if (this.failWrite === 'after') throw new Error('timeout')
  }
}
function setup(text: PhotoText): { log: TextLog; flickr: Fake; db: ReturnType<typeof memoryDb> } {
  const db = memoryDb()
  ensureTextEditTable(db)
  return { db, log: textLog(db), flickr: new Fake(text) }
}
const noWait = async (): Promise<void> => undefined
const start: PhotoText = { title: 'Brookyln: Bridge', description: 'From the street.' }
const save = (s: { log: TextLog; flickr: Fake }, change: TextChange, opened: PhotoText = s.flickr.text, mayClear = false): ReturnType<typeof saveText> =>
  saveText(s.log, s.flickr, ME, { photoId: 'p1', opened: { ...opened }, change, mayClear }, noWait)

test('only the changed field is sent, and what the photo had is logged before sending', async () => {
  const s = setup(start)
  let loggedAtSend = ''
  const real = s.flickr.write.bind(s.flickr)
  s.flickr.write = async (id, change) => { loggedAtSend = (s.db.prepare('SELECT status FROM text_edit').get() as { status: string }).status; await real(id, change) }
  const r = await save(s, { title: 'Brooklyn: Bridge' })
  assert.equal(r.ok, true)
  assert.equal(loggedAtSend, 'sending')
  assert.deepEqual(s.flickr.writes, [{ title: 'Brooklyn: Bridge' }])
  const row = s.log.get(r.ok ? r.editId! : 0)!
  assert.deepEqual(row.before, start)
  assert.equal(row.status, 'saved')
  assert.equal(s.flickr.text.description, 'From the street.')
})

test('nothing is sent when the text on Flickr changed after the card opened', async () => {
  const s = setup(start)
  const opened = { ...start }
  s.flickr.text = { ...start, title: 'Brooklyn: Bridge at night' }
  const r = await save(s, { title: 'Brooklyn: Bridge' }, opened)
  assert.ok(!r.ok && r.why === 'changed' && r.message === CHANGED_SINCE_OPEN && r.text?.title === 'Brooklyn: Bridge at night')
  assert.equal(s.flickr.writes.length, 0)
  // a field you are not changing does not stop the save
  const other = await save(s, { description: 'New words.' }, opened)
  assert.equal(other.ok, true)
})

test("someone else's photo is never written to, and neither is a photo that cannot be read", async () => {
  const s = setup(start)
  s.flickr.owner = '2@N02'
  const r = await save(s, { title: 'x' })
  assert.ok(!r.ok && r.message === NOT_YOURS)
  s.flickr.owner = ME; s.flickr.failRead = 1
  const again = await save(s, { title: 'x' })
  assert.ok(!again.ok && again.why === 'failed')
  assert.equal(s.flickr.writes.length, 0)
})

test('a description is never removed unless that was confirmed', async () => {
  const s = setup(start)
  const r = await save(s, { description: '' })
  assert.equal(r.ok, false)
  assert.equal(s.flickr.writes.length, 0)
  const sure = await save(s, { description: '' }, s.flickr.text, true)
  assert.equal(sure.ok, true)
  assert.equal(s.flickr.text.description, '')
})

test('with no answer from Flickr the photo is read: saved, not saved, or not known', async () => {
  const went = setup(start); went.flickr.failWrite = 'after'
  const a = await save(went, { title: 'Brooklyn: Bridge' })
  assert.equal(a.ok, true)

  const not = setup(start); not.flickr.failWrite = 'before'
  const b = await save(not, { title: 'Brooklyn: Bridge' })
  assert.ok(!b.ok && b.why === 'failed' && /Nothing was changed/.test(b.message))
  assert.equal(lastEdit(not.db, 'p1'), null)

  const unknown = setup(start); unknown.flickr.failWrite = 'before'; unknown.flickr.readsOffAfterWrite = true
  const c = await save(unknown, { title: 'Brooklyn: Bridge' })
  assert.ok(!c.ok && c.why === 'unsure' && c.message === MAYBE_SAVED && c.editId)
  assert.equal(lastEdit(unknown.db, 'p1')?.sure, false)
  // Undo looks first: the save never went through, so there is nothing to send
  unknown.flickr.failWrite = null; unknown.flickr.failRead = 0
  const u = await undoText(unknown.log, unknown.flickr, c.ok ? 0 : c.editId!)
  assert.equal(u.ok, true)
  assert.equal(unknown.flickr.writes.length, 0)
})

test('Flickr turning a save away changes nothing and leaves nothing to undo', async () => {
  const s = setup(start); s.flickr.failWrite = 'stop'
  const r = await save(s, { title: 'Brooklyn: Bridge' })
  assert.ok(!r.ok && r.why === 'failed' && /slow down/.test(r.message))
  assert.equal(lastEdit(s.db, 'p1'), null)
})

test('Undo puts back only what was sent, in the form Flickr stores', async () => {
  const s = setup({ title: 'Old', description: 'Say &quot;hi&quot;' })
  const r = await save(s, { description: 'Say "bye" & go' })
  assert.ok(r.ok)
  assert.equal(r.text.description, 'Say &quot;bye&quot; &amp; go')
  const u = await undoText(s.log, s.flickr, r.editId!)
  assert.ok(u.ok && u.left.length === 0)
  assert.deepEqual(s.flickr.writes[1], { description: 'Say &quot;hi&quot;' })
  assert.deepEqual(s.flickr.text, { title: 'Old', description: 'Say &quot;hi&quot;' })
  assert.equal(lastEdit(s.db, 'p1'), null)
})

test('Undo leaves alone a field changed on Flickr since, and puts back the other', async () => {
  const s = setup(start)
  const r = await save(s, { title: 'Brooklyn: Bridge', description: 'Better.' })
  assert.ok(r.ok)
  s.flickr.text = { ...s.flickr.text, description: 'Written on Flickr since.' }
  const u = await undoText(s.log, s.flickr, r.editId!)
  assert.ok(u.ok && u.left.join() === 'description')
  assert.deepEqual(s.flickr.text, { title: start.title, description: 'Written on Flickr since.' })
  assert.match(undoPartly(['description']), /description has changed/)

  const t = setup(start)
  const only = await save(t, { title: 'Brooklyn: Bridge' })
  assert.ok(only.ok)
  t.flickr.text = { ...t.flickr.text, title: 'Something else' }
  const left = await undoText(t.log, t.flickr, only.editId!)
  assert.ok(!left.ok && left.why === 'changed' && left.message === UNDO_LEFT_ALONE)
  assert.equal(t.flickr.writes.length, 1)
})

test('two saves on a photo are undone one at a time, newest first', async () => {
  const s = setup(start)
  await save(s, { title: 'One' })
  await save(s, { title: 'Two' })
  await undoText(s.log, s.flickr, lastEdit(s.db, 'p1')!.editId)
  assert.equal(s.flickr.text.title, 'One')
  await undoText(s.log, s.flickr, lastEdit(s.db, 'p1')!.editId)
  assert.equal(s.flickr.text.title, start.title)
  assert.equal(lastEdit(s.db, 'p1'), null)
})

test('an Undo with no answer stays available', async () => {
  const s = setup(start)
  const r = await save(s, { title: 'Brooklyn: Bridge' })
  assert.ok(r.ok)
  s.flickr.failWrite = 'before'; s.flickr.readsOffAfterWrite = true
  const u = await undoText(s.log, s.flickr, r.editId!)
  assert.ok(!u.ok && u.why === 'unsure' && u.message === MAYBE_UNDONE)
  s.flickr.failWrite = null; s.flickr.readsOffAfterWrite = false; s.flickr.failRead = 0
  const again = await undoText(s.log, s.flickr, r.editId!)
  assert.ok(again.ok)
  assert.equal(s.flickr.text.title, start.title)
})

test('when the saved text could not be read back, Undo still knows its own words', async () => {
  const s = setup(start)
  s.flickr.readsOffAfterWrite = true
  const r = await save(s, { description: 'Say "bye"' })
  assert.ok(!r.ok && r.why === 'unsure' && r.message === MAYBE_SAVED, 'not called saved until the photo shows it (3.42)')
  s.flickr.readsOffAfterWrite = false; s.flickr.failRead = 0
  const u = await undoText(s.log, s.flickr, r.editId!)
  assert.ok(u.ok && u.left.length === 0)
  assert.equal(s.flickr.text.description, start.description)
})

test('the card shows quotes and ampersands as themselves, keeps other web code, and sends nothing for text left alone', () => {
  const flickr = 'A <a href="https://www.example.com/?a=1&amp;b=2" rel="noreferrer nofollow">link</a> &quot;said&quot; &amp; 5 &lt; 6'
  const shown = forEditing(flickr)
  assert.equal(shown, 'A <a href="https://www.example.com/?a=1&amp;b=2" rel="noreferrer nofollow">link</a> "said" & 5 &lt; 6')
  assert.equal(forEditing('&amp;lt; typed'), '&amp;lt; typed', 'decoding this would change what is stored')
  assert.deepEqual(changeFor({ title: 'T ', description: flickr }, { title: 'T ', description: shown }), {})
  assert.deepEqual(changeFor({ title: 'T', description: 'a\r\nb' }, { title: 'T  ', description: 'a\nb' }), {})
  assert.deepEqual(changeFor({ title: 'T', description: '' }, { title: ' New ', description: '  ' }), { title: 'New' })
  const cleared = changeFor({ title: 'T', description: 'd' }, { title: 'T', description: '' })
  assert.deepEqual(cleared, { description: '' })
  assert.equal(clearsDescription({ title: 'T', description: 'd' }, cleared), true)
})

test('when a save was made is said in words', () => {
  assert.equal(changedWhen(new Date(2026, 11, 5, 9).getTime(), new Date(2026, 11, 5, 20).getTime()), 'today')
  assert.equal(changedWhen(new Date(2026, 11, 4, 9).getTime(), new Date(2026, 11, 5, 20).getTime()), 'on Dec 4')
})

test('the new text goes into the local library list at once, description marks included', () => {
  const db = memoryDb()
  db.prepare("INSERT INTO photo_meta (photo_id, title) VALUES ('p1', 'Old')").run()
  addTag(db, 'harbor', ['p1'])
  noteText(db, 'p1', { title: 'Harbor', description: 'Harbor' })
  const row = db.prepare("SELECT title, has_description, desc_flags FROM photo_meta WHERE photo_id = 'p1'").get() as { title: string; has_description: number; desc_flags: number }
  assert.deepEqual([row.title, row.has_description, row.desc_flags & DESC_COPIES_TITLE], ['Harbor', 1, DESC_COPIES_TITLE])
})

test('a garbled title is suggested as it should read, unless you marked it fine', () => {
  const db = memoryDb()
  assert.deepEqual(titleSuggestion(db, 'p1', 'St. Mark&#39;s'), { title: "St. Mark's", kind: 'fix' })
  db.prepare("INSERT INTO photo_health_state (photo_id, condition, status, updated_at) VALUES ('p1', 'titleGarbled', 'fine', 0)").run()
  assert.equal(titleSuggestion(db, 'p1', 'St. Mark&#39;s'), undefined)
})

test('the date taken says the day, and the time unless it is the made-up midnight', () => {
  assert.equal(takenLine('2026-04-19 15:42:10'), 'Taken April 19, 2026 at 3:42 PM')
  assert.equal(takenLine('2026-04-19 00:05:00'), 'Taken April 19, 2026 at 12:05 AM')
  assert.equal(takenLine('2019-12-29 00:00:00'), 'Taken December 29, 2019')
  assert.equal(takenLine('2019-12-29'), 'Taken December 29, 2019')
  assert.equal(takenLine('2026-04-19 12:30:00'), 'Taken April 19, 2026 at 12:30 PM')
  assert.equal(takenLine(''), '')
  assert.equal(takenLine('0000-00-00 00:00:00'), '')
})

// What a suggestion changes, with the letters that differ marked (#337)
const show = (pieces: Piece[]): string => pieces.map(p => (p.marked ? `[${p.text}]` : p.text)).join('')
const changes = (from: string, to: string): string[] => titleChanges(from, to).map(c => `${show(c.from)} > ${show(c.to)}`)

test('a suggestion is shown as the words that change, with the differing letters marked', () => {
  assert.deepEqual(changes('Budapest - Szent István-bazilika - Mária-oltár', 'Budapest - Szent István-bazilika - Mária-altar'), ['[o]lt[á]r > [a]lt[a]r'])
  assert.deepEqual(changes('NY - Mountauk: Montauk Point Lighthouse', 'NY - Montauk: Montauk Point Lighthouse'), ['Mo[u]ntauk > Montauk'])
  assert.deepEqual(changes('Rocky Mountan - Captiol', 'Rocky Mountain - Capitol'), ['Mountan > Mounta[i]n', 'Cap[ti]ol > Cap[it]ol'])
  assert.deepEqual(changes('Capitol Captiol', 'Capitol Capitol'), ['Cap[ti]ol > Cap[it]ol'], 'two letters that changed places are both marked')
  assert.deepEqual(changes('BBoston - North End', 'Boston - North End'), ['B[B]oston > Boston'])
  assert.deepEqual(changes('Baker&#39;s stall', "Baker's stall"), ["Baker[&#39;]s > Baker[']s"])
  assert.deepEqual(changes('Mária-oltár, Edwin (1884)', 'Mária-altar, Edwin (1884)'), ['[o]lt[á]r > [a]lt[a]r'], 'a comma or a bracket is not part of the word')
  assert.deepEqual(changes('Same title', 'Same title'), [])
})

test('a word added or taken away is shown against nothing, and several changes are all listed', () => {
  assert.deepEqual(changes('Paris Louvre', 'Paris Louvre museum'), [' > [museum]'])
  assert.deepEqual(changes('Paris Louvre museum', 'Paris Louvre'), ['[museum] > '])
  assert.deepEqual(changes('Phialdelphia - Elfreths Alely', 'Philadelphia - Elfreths Alley'), ['Phi[al]delphia > Phi[la]delphia', 'Al[el]y > Al[le]y'])
})

test("the card's buttons never change places, and say nothing about reading from Flickr just now", () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTextCard.tsx'), 'utf8')
  assert.match(card, /foot = <>\{fineFoot\}\{leaveButton\}\{saveButton\(!walk \|\| !walking\)\}\{walk && nextButton\(walking\)\}<\/>/)   // Cancel or Close, Save, Save and next; only the pink one moves
  assert.doesNotMatch(card, /Read from Flickr just now/)
  assert.match(card, /<Dialog label=\{heading\} width=\{560\}/)   // the width of the agreed mock-up
  assert.match(card, /spellCheck=\{false\}/)   // the Mac's red underlines would compete with the marked change
})

// UAT 5 Dec: with no count to push it across, the close mark sat right after the title
test('the close mark is always at the right edge of the card, with or without a count', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTextCard.tsx'), 'utf8')
  assert.match(card, /<h2 style=\{\{ \.\.\.headingDialog, flex: 1 \}\}>\{heading\}<\/h2>\s+\{walk && count && <CardWalk [^\n]*\/>\}\s+<CloseButton onClick=\{dismiss\} \/><\/div>/)
})

// The five findings of the 3.23 code review
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

test('review 1: Hungarian is among the languages the spell checker is asked in unless you choose others, and the rule text points to the setting (#406)', () => {
  assert.match(read('src/main/spellChecker.ts'), /SPELL_DEFAULT = \['en', 'fr', 'es', 'it', 'de', 'nl', 'pt_BR', 'pt_PT', 'hu'\]/)
  assert.match(read('src/shared/cleanupRules.ts'), /doesn\\'t know it in any of your spelling languages \(Settings › Health Check › Tune checks › Spelling languages\)/)
  assert.match(read('src/renderer/components/SpellingLanguages.tsx'), /Dutch, Portuguese and Hungarian/)
})

test('review 2: a run of saves reads the list, the counts and the plan once, after a pause, and a closed Plan box does not reload at all', () => {
  const panel = read('src/renderer/components/HealthPanel.tsx')
  assert.match(panel, /clearTimeout\(settle\.current\)\n\s+settle\.current = setTimeout\(\(\) => \{ forgetOverview\(\); void loadRows\(0\); void loadSummary\(\); planChanged\('photos'\) \}, 1200\)/)
  assert.match(read('src/renderer/components/PlanBox.tsx'), /useTextNews\(n => \{ if \(active && open && n\.text\) void load\(\) \}\)/)
})

test('review 3: a suggestion that changes no word is still shown, as the plain Should read line', () => {
  assert.match(read('src/renderer/components/HealthPanel.tsx'), /p\.shouldRead && !done && titleChanges\(p\.title, p\.shouldRead\)\.length > 0 \?/)
  assert.deepEqual(changes('Café', 'Cafe'), ['Caf[é] > Caf[e]'])
  assert.deepEqual(titleChanges('A  B', 'A B'), [], 'a change in spacing only has no word to show')
})

test('review 4 and #499: every way out of the card asks first when typing would be lost: a click outside, Esc, the X, Cancel or Close, Previous, Next and This one is fine', () => {
  assert.match(read('src/renderer/ui/Dialog.tsx'), /\(onBackdrop \?\? onClose\)\(\)/)
  const card = read('src/renderer/components/EditTextCard.tsx')
  assert.match(card, /const typed = !!loaded && !busy && step === 'edit' && \(title !== started\.title \|\| description !== started\.description\)/)   // only typing beyond the filled-in suggestion
  assert.match(card, /if \(typed && !sure\) \{[^}]*setLeaving\(how\); return \}/)
  assert.match(card, /<Dialog label=\{heading\} width=\{560\} onClose=\{dismiss\} cardStyle/)   // Esc and a click outside
  for (const how of ["leave\\('close'\\)\\}>\\{walking \\? 'Close' : 'Cancel'\\}", "onMove=\\{by => leave\\(by > 0 \\? 'next' : 'previous'\\)\\}", "leave\\('fine'\\)\\}><span style=\\{styles\\.cut\\}>\\{fineText\\}"]) assert.match(card, new RegExp(how))
  assert.doesNotMatch(card, /onClick=\{\(\) => void (?:markFine|advance|move)\(\)\}/)
  assert.match(card, /WITHOUT = \{ close: 'Close', previous: 'Move on', next: 'Move on', fine: 'Mark it fine' \}/); assert.match(card, /\{typeof leaving === 'object' \? 'Open it' : WITHOUT\[leaving\]\} without saving/)
  assert.match(card, /onClick=\{\(\) => leave\(e\)\}>Open it/, 'Open it on a save that failed, while typing on another photo (Clara, 3.42)')
  assert.equal((card.match(/sortOut\(/g) ?? []).length, 1, 'nothing opens it without asking')
})

test('review 5: after a save the card holds what Flickr has, so nothing is left waiting if the next photo cannot be opened', () => {
  assert.match(read('src/renderer/components/EditTextCard.tsx'), /setLoaded\(\{ \.\.\.loaded, text: r\.text \}\); setTitle\(r\.text\.title\); setDescription\(forEditing\(r\.text\.description\)\); setStarted\(\{ title: r\.text\.title, description: forEditing\(r\.text\.description\) \}\)\n\s+if \(goOn && walk\)/)
})

test('3.36 (#485): a title or description is saved with straight marks and one-piece accents; link code in a description is left as it is', async () => {
  const s = setup({ title: 'Paris: Macy’s', description: 'It’s <a href="https://x.org/it’s">“here”</a>' })
  await save(s, { title: 'Paris: Macy’s', description: 'It’s <a href="https://x.org/it’s">“here”</a> again' })
  assert.deepEqual(s.flickr.writes[0], { title: "Paris: Macy's", description: 'It\'s <a href="https://x.org/it’s">"here"</a> again' })
})

test('3.36: the title suggestion straightens curly marks, so Edit title opens ready to save and Save is the fix', () => {
  const db = memoryDb()
  assert.deepEqual(titleSuggestion(db, 'p1', 'Paris - Marais: C215’s Simone Veil'), { title: "Paris - Marais: C215's Simone Veil", kind: 'fix' })
  assert.equal(titleSuggestion(db, 'p1', 'Hawaiʻi: Waikiki'), undefined, 'the ʻokina is a letter')
})

test('adding only a blank line at the end is saved, though Flickr drops it; a real change it does not show is still not called saved (3.42 code review)', async () => {
  for (const [typed, saved] of [['By the lake\n\n', true], ['By the sea\n', false]] as const) {
    const s = setup({ title: 'Old Mill', description: 'By the lake' })
    s.flickr.write = async () => undefined   // Flickr says OK and keeps the text as it was
    const r = await save(s, { description: typed })
    assert.equal(r.ok, saved, typed)
    if (!r.ok) assert.equal(r.why, 'unsure')
  }
})
