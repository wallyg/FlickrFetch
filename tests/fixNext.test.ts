import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nextAfter } from '../src/renderer/ui/tagFinding'

// Working down a tag list: Change, then Fix the next typo (#408)

const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
type Row = { tag: string; editable?: boolean }
const rows = (...tags: string[]): Row[] => tags.map(tag => ({ tag, editable: !tag.startsWith('~') }))
const key = (r: Row): string => r.tag
const can = (r: Row): boolean => r.editable !== false

test('the next finding is the row below the one the card was opened from', () => {
  assert.equal(nextAfter(rows('pairs', 'londn', 'chicgo'), key, { key: 'londn', at: 1 }, can)?.row.tag, 'chicgo')
})

test('once the list is read again without the fixed row, the row now in its place is next', () => {
  assert.equal(nextAfter(rows('pairs', 'chicgo', 'bostn'), key, { key: 'londn', at: 1 }, can)?.row.tag, 'chicgo')
})

test('rows that cannot be edited are passed over, and the end of the list has no next', () => {
  assert.equal(nextAfter(rows('londn', '~odd', 'chicgo'), key, { key: 'londn', at: 0 }, can)?.row.tag, 'chicgo')
  assert.equal(nextAfter(rows('pairs', 'londn'), key, { key: 'londn', at: 1 }, can), null)
  assert.equal(nextAfter(rows('pairs'), key, { key: 'londn', at: 5 }, can), null)
})

test('a finding opens straight on Before and After, and the finished screen offers the next one with Close made quiet', () => {
  const card = read('src/renderer/components/EditTagCard.tsx')
  assert.match(card, /if \(step !== 'choose' \|\| !straightOnce\.current\) return[\s\S]*toPreview\(\)/)
  assert.match(card, /onClick=\{close\}>Close<\/button>\{nextHere && <button[\s\S]{0,120}?onClick=\{fixNext\}>\{next\.label\}/)
  assert.match(card, /offer > 0 \|\| nextHere \|\| asAsked \? quietBtn : primaryBtn/)
  assert.match(card, /<button style=\{quietBtn\} onClick=\{close\}>Cancel<\/button>\s+[\s\S]{0,1400}?foot = <>\{skip\}<button[^\n]*\{straight && !editedFix \? 'Edit the fix' : 'Back'\}/, 'Before and After has Cancel (Skip while walking, 3.38), and Edit the fix when opened from a finding')
  const panel = read('src/renderer/components/AuditPanel.tsx')
  assert.match(panel, /'Fix the next typo'/)
})

test('a second edit while one runs or waits keeps your fix on screen, with Change off and the reason beside it (#488)', () => {
  const card = readFileSync('src/renderer/components/EditTagCard.tsx', 'utf8')
  assert.match(card, /if \(e\.on && p && WAITING\.includes\(p\.state\) && initialFrom\?\.length\) \{ setProgress\(p\); setStep\('choose'\); return \}/, 'opened with a fix, the card opens on the fix, not on the other edit')
  assert.match(card, /Another edit is running \(\$\{tagsOf\(inWay\)\}, /)
  assert.match(card, /is \$\{inWay\.state === 'stopped' \? 'stopped' : 'paused'\}\. Edits wait for it: resume it, finish it here or discard it, and they start\./, 'a paused edit is named too')
  // 3.38 (#489): Change is no longer off while another edit runs; it keeps its name and joins the queue, with a note saying so (owner, 20 Dec)
  assert.match(card, /const can = preview\.willChange > 0 && !busy && !tooBig/)
  assert.match(card, /const queueIt = true/)   // Change is one action: now, or after what's running (owner, 3.38 UAT)
  assert.doesNotMatch(card, /'Add to queue'/)
  assert.match(card, />Show it<\/button>/)
  assert.match(card, />Back to \{initialFrom\?\.join\(', '\)\}<\/span><\/button>/, 'from the other edit, Back returns to your fix')
  assert.match(card, /const nextHere = !!next && p\.state === 'done' && !earlier && startedHere/, 'the next finding is offered only after an edit started from this card')
  assert.match(card, /setStartedHere\(true\)/)
})

test('a stray click or Esc never throws away typed tags; since 3.38 a finished result closes, as Undo stays on the Tags toolbar (3.30 review; Clara, 3.38)', () => {
  const card = readFileSync('src/renderer/components/EditTagCard.tsx', 'utf8')
  assert.match(card, /const keep = typedHere   \/\/ Undo stays available later/)
  assert.match(card, /onClose=\{escape\} onBackdrop=\{keep \? \(\) => undefined : close\}/)
  assert.match(card, /if \(fromDraft \|\| toDraft\) \{ setFromDraft\(''\); setToDraft\(''\); return \}/, 'Esc first clears a half-typed tag')
  assert.match(card, /useEffect\(\(\) => \{ if \(ended\) resultRef\.current\?\.focus\(\) \}, \[ended\]\)/, 'focus moves to the result when an edit finishes')
})

test('the Edit tag card and its messages say what to press (3.30 copy review)', () => {
  const card = readFileSync('src/renderer/components/EditTagCard.tsx', 'utf8')
  const main = readFileSync('src/main/tagEdit.ts', 'utf8')
  for (const gone of ['pick it up again', 'Pick it up again', 'Try Undo again.\'', 'Undo them first', 'This edit is not paused', 'still waiting', 'in hand to finish', 'picks up where it left off', "Couldn't do that. Try again."])
    assert.ok(!card.includes(gone) && !main.includes(gone), gone)
  assert.match(main, /export const BUSY_MESSAGE = 'Another tag edit is still running\. Nothing was changed\. Wait for it to finish, then try again\.'/)
  assert.match(main, /'The edit stopped partway\. Press Resume to carry on\.'/)
  assert.match(main, /'Undo stopped partway\. Press Undo this edit to finish putting photos back\.'/)
  assert.match(card, /If you quit FlickrFetch, the edit stays paused\. To come back here, press \$\{p\.state === 'stopped' \? 'Tag edit stopped' : 'Tag edit paused'\} at the top of the window\./, 'it names the pill you press to come back (top bar since 3.38)')
  assert.match(card, /of \$\{photosWord\(p\.total\)\}/, '"1 of 1 photo", not "1 of 1 photos"')
  assert.match(card, /deleting \? \{ \.\.\.dangerBtn, fontWeight: 700 \} : primaryBtn/, 'Delete has the red-edged look')
})

test('the tag lists hold still while they are read again, so Edit tag can\'t land on a row that is about to move (#436)', () => {
  const panel = readFileSync('src/renderer/components/AuditPanel.tsx', 'utf8')
  assert.match(panel, /limit: again \? Math\.max\(PAGE, shown\.current\) : PAGE/, 'a reload keeps as many rows as were showing, so Show more does not snap back')
  assert.match(panel, /const same = lastLoad\.current === loadRows[\s\S]{0,80}void loadRows\(0, same\)/, 'a new scan keeps the rows; a new check, filter or sort starts from the top')
  assert.match(panel, /usePlanChanged\(\['box'\], \(\) => \{ forgetOverview\(\); void loadSummary\(\); void loadRows\(0, true\) \}\)/)
  assert.match(panel, /ticks\.current % 20 === 0 && rows\.length === 0\)\)\) void loadRows\(0, true\)/, 'counting odd spellings no longer reloads rows under the pointer')
  assert.match(panel, /title=\{updating \? 'Updating the list…' : undefined\}/)
  assert.match(panel, /waiting: \{ display: 'contents', pointerEvents: 'none' \}/, 'the row buttons wait while the list is read')
  assert.match(panel, /\$\{updating \? ' · Updating…' : ''\}/, 'the count says the list is updating')
})

test('the tag-edit pill sits in the top bar on every screen and says what\'s going on, queued, stuck or just finished (3.30 review; Clara, 3.38 queue review)', async () => {
  const { pillText, pillState, newsOf } = await import('../src/renderer/components/TagEditPill')
  const base = { runId: 1, total: 400, done: 120, changed: 100, undone: 0, skipped: 0, failed: 0, state: 'running' } as never
  assert.equal(pillText(base), 'Editing tags · 120 of 400 photos')
  assert.equal(pillText({ ...(base as object), state: 'paused' } as never), 'Tag edit paused')
  assert.equal(pillText({ ...(base as object), state: 'stopped' } as never), 'Tag edit stopped')
  assert.equal(pillText({ ...(base as object), state: 'done' } as never), '', 'nothing once it has finished and been seen')
  assert.equal(pillText(null), '')
  // 3.38: between two queued edits, a queued edit that couldn't start, and a finish nobody saw yet each keep it showing, with an icon and words
  assert.deepEqual(pillState({ ...(base as object), state: 'done', waiting: 3 } as never), { text: 'Tag edits · 3 queued · next starts in a moment', icon: 'soon' })
  assert.deepEqual(pillState({ ...(base as object), state: 'done', waiting: 1, titlesFirst: true } as never), { text: 'Tag edits · 1 queued · waiting for title fixes', icon: 'soon' })
  assert.deepEqual(pillState({ ...(base as object), state: 'done', dropped: 1 } as never), { text: "1 tag edit couldn't start", icon: 'warning' })
  assert.deepEqual(pillState({ ...(base as object), state: 'done', unseen: true } as never), { text: 'Tag edit finished', icon: 'check' })
  assert.equal(pillText({ ...(base as object), waiting: 2, dropped: 1 } as never), "Editing tags · 120 of 400 photos · 2 queued · 1 couldn't start")
  // VoiceOver hears a start, a finish or a failure, not every photo
  assert.equal(newsOf({ ...(base as object) } as never, { ...(base as object), done: 121 } as never), '')
  assert.equal(newsOf({ ...(base as object) } as never, { ...(base as object), state: 'done', label: 'Pairis → Paris', changed: 398 } as never), 'Pairis → Paris finished, 398 photos changed')
  const main = readFileSync('src/renderer/pages/MainPage.tsx', 'utf8')
  assert.match(main, /<div style=\{\{ \.\.\.styles\.headerActions, \.\.\.snug \}\}>[\s\S]{0,200}<TagEditPill onShown=\{setTagPill\} \/>\s*<TitleFixPill onShown=\{setTitlePill\} \/>\s*<IconBtn label="History"/, 'top bar, left of History')
  for (const f of ['CleanupPanel.tsx', 'TagScanParts.tsx']) assert.doesNotMatch(readFileSync(`src/renderer/components/${f}`, 'utf8'), /<TagEditPill/, `${f}: moved to the top bar`)
  const pill = readFileSync('src/renderer/components/TagEditPill.tsx', 'utf8')
  // 3.38 UAT: pressing the pill goes straight to the Tags edits screen (running with Pause and Stop, the queue with Remove), no panel in between
  assert.match(pill, /onClick=\{\(\) => setCard\(true\)\} aria-haspopup="dialog" aria-label=\{`\$\{text\}\. Opens Tag edits`\}/)
  assert.match(pill, /\{card && <EditTagCard activity onClose=\{closeCard\} \/>\}/)
  assert.match(pill, /setTimeout\(\(\) => \(pillRef\.current \?\? document\.querySelector<HTMLElement>\('button\[aria-label="History"\]/, 'focus goes back to the pill, or History when the pill has gone')
  const card = readFileSync('src/renderer/components/EditTagCard.tsx', 'utf8')
  assert.match(card, /if \(activity && e\.on && p\) \{ setProgress\(p\); setStep\('run'\); return \}/, 'opened from the pill, it shows what is going on')
  const { watchedLine } = await import('../src/renderer/components/EditTagCard')
  assert.equal(watchedLine({ ...(base as object), state: 'done', label: 'A → B', changed: 163, total: 173, othersTags: 6, failed: 2 } as never), "A → B · 163 photos changed · 6 photos left alone for someone else's tag, 2 photos couldn't be saved", 'a queued edit\'s problems are said on its line')
  assert.match(card, /const earlierDone = between \? watched : watched\.filter/, 'between two edits the one that just finished is listed too')
})

test('a finished edit started from the Tags tray leaves none of its tags ticked; Cancel, closing early and Undo all keep them (3.30)', () => {
  const card = readFileSync('src/renderer/components/EditTagCard.tsx', 'utf8')
  const tags = readFileSync('src/renderer/components/TagsPanel.tsx', 'utf8')
  assert.match(card, /const noteEdited = \(\): void => \{ if \(step === 'run' && startedHere && progress\?\.state === 'done' && progress\.changed > 0\)/, 'only an edit started here that finished and changed photos (Undo all leaves it undone)')
  assert.match(card, /onClose\(edited\.current\.length \? edited\.current : undefined\)/)
  assert.ok(!/onClick=\{onClose\}/.test(card), 'a click never reaches onClose as the edited tags')
  assert.match(tags, /onClose=\{edited => \{ setEditCard\(null\); if \(edited\) untickEdited\(edited\) \}\}/)
  assert.match(tags, /filter\(\(\[, display\]\) => !edited\.some\(e => sameTag\(e, display\)\)\)/, 'only the edited tags leave; anything else you gathered stays')
})

test('Cmd/Ctrl+F goes to a list\'s filter only when no box is open on top of the list (3.30 testing)', () => {
  const hook = readFileSync('src/renderer/hooks/useFindShortcut.ts', 'utf8')
  assert.match(hook, /const top = \[\.\.\.document\.querySelectorAll\('\[data-dialog\]'\)\]\.pop\(\)\n\s*if \(top && !top\.contains\(ref\.current\)\) return/)
  assert.match(readFileSync('src/renderer/ui/Dialog.tsx', 'utf8'), /data-dialog role="dialog"/, 'every box carries the mark the shortcut looks for')
})

test('every Health Check list ticks rows the same way, into one tray at the bottom that counts photos (#487)', async () => {
  const { tickRows, trayCount, organizerLabel } = await import('../src/renderer/components/SelectBar')
  const order = ['a', 'b', 'c', 'd', 'e']
  assert.deepEqual([...tickRows(new Set(), order, 'b', true, false, null)], ['b'])
  assert.deepEqual([...tickRows(new Set(['b']), order, 'd', true, true, 'b')].sort(), ['b', 'c', 'd'], 'Shift-click ticks the run')
  assert.deepEqual([...tickRows(new Set(['b', 'c', 'd']), order, 'b', false, true, 'd')], [], 'Shift-click unticks a run too')
  assert.equal(trayCount(3, 'photo'), '3 photos selected')
  assert.equal(trayCount(1, 'album'), '1 album selected')
  assert.equal(trayCount(3, 'tag', 2400), '3 tags selected · 2,400 photos')
  assert.equal(organizerLabel(2400), "Open 2,400 photos in Flickr's organizer")
  const bar = readFileSync('src/renderer/components/SelectBar.tsx', 'utf8')
  assert.match(bar, /tray: \{ position: 'sticky', bottom: 0/, 'at the bottom of the list: ticking never pushes the rows down')
  assert.match(bar, /if \(e\.key !== 'Escape' \|\| e\.defaultPrevented \|\| document\.querySelector\('\[data-dialog\]'\)\) return/, 'Esc clears the ticks unless a box is open')
  for (const f of ['HealthPanel', 'AlbumsPanel', 'DuplicatesList', 'AuditPanel']) {
    const src = readFileSync(`src/renderer/components/${f}.tsx`, 'utf8')
    assert.match(src, /tickRows\(prev, /, `${f}: Shift-click`)
    assert.doesNotMatch(src, /tickRows\([^)]*lastTick\.current\)/, `${f}: the last-ticked row is read before it is replaced, or a Shift-click run starts and ends on the same row`)
    assert.match(src, /aria-label=\{`Select \$\{/, `${f}: each box is named after its row`)
    const at = src.indexOf('<SelectBar'), list = src.indexOf('Show more (')
    assert.ok(at > list, `${f}: the tray comes after the list, not above it`)
  }
  const audit = readFileSync('src/renderer/components/AuditPanel.tsx', 'utf8')
  assert.match(audit, /\{category !== 'missing' && category !== 'placetag' && <SelectBar unit=\{category === 'broken' \? 'name' : 'tag'\}/, 'Photos missing a tag keeps its own photo ticks')
  assert.match(audit, /useEffect\(\(\) => \{ setTicked\(new Set\(\)\) \}, \[category, status, typed, reason\]\)/, 'ticks clear when the list changes, not on a sort')
  assert.match(readFileSync('src/renderer/components/FineReasonHost.tsx', 'utf8'), /var\(--ff-tray-lift, 0px\)/, 'the Why? bar sits above the tray')
  assert.match(readFileSync('src/renderer/components/OnThisDayCard.tsx', 'utf8'), /var\(--ff-tray-lift, 0px\)/, 'so does the On This Day card')
})

test('every spelling language has a name, even one the built-in list lacks (#406)', async () => {
  const { nameOf } = await import('../src/renderer/components/SpellingLanguages')
  assert.equal(nameOf('ars'), 'Arabic (Najdi)')
  assert.equal(nameOf('fr'), 'French')
  assert.equal(nameOf('en_AU'), 'Australian English')
  assert.equal(nameOf('zz'), 'Language code zz')
})

test('text that sends you to a setting in Tune checks writes the whole path the same way (3.30 fresh-eyes read)', () => {
  for (const f of ['src/shared/cleanupRules.ts', 'src/renderer/components/AuditPanel.tsx', 'src/renderer/components/SpellingLanguages.tsx', 'src/renderer/data/changelog.ts']) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/(change (?:it|the length) in|\() ?((?:Settings › )?(?:Health Check › )?Tune checks)( ›)?/g)) {
      if (m[1].startsWith('(') && !m[3]) continue   // "(Tune checks)" as a name, not a path to a setting inside it
      assert.equal(m[2], 'Settings › Health Check › Tune checks', `${f}: "${m[0]}"`)
    }
  }
})

test('3.30 UAT: counts read right — photos vs rows on May not fit, one photo not "1 photos", and the same percent everywhere', async () => {
  const albums = readFileSync('src/renderer/components/AlbumsPanel.tsx', 'utf8')
  assert.match(albums, /a photo in more than one album it may not fit shows once for each/, 'May not fit says why its rows outnumber the photos the summary counts')
  assert.match(readFileSync('src/renderer/components/TuneChecks.tsx', 'utf8'), /counts\[r\.id\] === 1 \? unitOf\(r\.id\)\.slice\(0, -1\)/, 'Tune checks: "1 photo", "1 tag"')
  assert.match(readFileSync('src/main/tagAudit.ts', 'utf8'), /it is in the titles of \$\{ph\(hit\.photos\)\}/, 'Possible typos: "in the titles of 1 photo"')
  for (const f of ['AuditOverview', 'HealthOverview']) assert.match(readFileSync(`src/renderer/components/${f}.tsx`, 'utf8'), /const pct = percent/, `${f}: "under 0.1%", never "0%" while something is left`)
  const { percent } = await import('../src/shared/dashboardInsights')
  assert.equal(percent(29, 88296), 'under 0.1%')
})

test('the Why? bar stays up while you tab through it and can take the mark back; Marked fine rows show your reason (UX review 22, 24)', async () => {
  const host = readFileSync('src/renderer/components/FineReasonHost.tsx', 'utf8')
  assert.match(host, /onFocus=\{\(\) => \{ hold\.current = true \}\}/, 'focus holds the bar like hovering does')
  assert.match(host, />Undo<\/button>/, 'an Undo link')
  for (const [f, check] of [['AuditPanel', '`tags:${category}`'], ['HealthPanel', '`photos:${condition}`'], ['AlbumsPanel', '`albums:${condition}`']]) {
    const src = readFileSync(`src/renderer/components/${f}.tsx`, 'utf8')
    assert.ok(src.includes(`useFineReasons(${check}`), `${f}: reads the reasons for its Marked fine rows`)
    assert.match(src, /undo: \(\) => void \(async/, `${f}: Undo puts the row back`)
  }
  const { reasonLine } = await import('../src/renderer/ui/useFineReasons')
  assert.equal(reasonLine('A name of a person, place or business'), 'Your reason: A name of a person, place or business')
  assert.equal(reasonLine('Typed it this way.'), 'Your reason: Typed it this way')
  assert.equal(reasonLine(undefined), null)
})
