import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, getDb } from '../src/main/database'
import { saveSettings } from '../src/main/settings'
import { healthList, healthSet, healthSummary, titleSpellingReady, healthIds } from '../src/main/photoHealth'
import { carryOverCurly } from '../src/main/titleTidy'
import { titleSuggestion } from '../src/main/textEdit'
import { setSpellRunner } from '../src/main/spellChecker'
import { acceptedList, forgetAccepted } from '../src/main/titleSpelling'
import { farClue } from '../src/main/locationHints'
import { titleChanges, changedWords } from '../src/shared/titleDiff'
import { fileNumber, markFixed, markSlips, tidyKindsOn, tidyPlan, tidyTitle, titleSlips, TIDY_KINDS } from '../src/shared/titleTidy'
import { isCameraTag, isCameraTitle } from '../src/shared/cameraNames'
import { straightTitle } from '../src/shared/straighten'
import { ruleById } from '../src/shared/cleanupRules'
import { healthJob } from '../src/shared/planLine'
import { addPhotos, addTag, libraryTables } from './helpers'

// 3.42 Title Tidy: Spacing and punctuation in title (#372), File number at the end of a title (#540), slips repeated down an outing (#594), one save for
// every fix with its reasons (#499), Far from the place its title names (#548) and the accepted spellings (#515)
const src = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')
const ZW = '\u200B', JOIN = '\u200D'

test('each kind of slip is found, and a title without one is left alone', () => {
  assert.deepEqual(titleSlips('Lakeport:  Old Mill'), ['space'])
  assert.deepEqual(titleSlips('Lakeport, , Old Mill'), ['comma'])
  assert.deepEqual(titleSlips('Lakeport: Old Mill,'), ['comma'])
  assert.deepEqual(titleSlips('Lakeport,: Old Mill'), ['comma'])
  assert.deepEqual(titleSlips('Musée d’Orsay'), ['curly'])
  assert.deepEqual(titleSlips(`Old${ZW} Mill`), ['hidden'])
  assert.deepEqual(titleSlips('Cafe\u0301'), ['accent'])
  for (const t of ['Lakeport: Old Mill', 'Lakeport, Old Mill', 'Hawaiʻi', "Macy's", 'A – B', '', '❤️ Mill']) assert.deepEqual(titleSlips(t), [], t)
  assert.deepEqual(titleSlips('שלום\u200F עולם'), [], 'in right-to-left text an invisible mark can matter')
})

test('a fix changes only its own kinds, never a word, and a second run changes nothing', () => {
  assert.equal(tidyTitle('Lakeport, ,  Old  Mill,', ['comma', 'space']), 'Lakeport, Old Mill')
  assert.equal(tidyTitle('Lakeport,: Old Mill', ['comma']), 'Lakeport: Old Mill')
  assert.equal(tidyTitle('Macy’s  Mill', ['space']), 'Macy’s Mill')
  const made = ['Lakeport, , , Old  Mill , ', `Old ${ZW} Mill`, ', , Mill’s “Cafe\u0301”', 'A ,: B  ,,C', ` ${ZW}, Mill ,${ZW}`, 'A  \u00a0 B']
  for (const t of made) {
    const once = tidyTitle(t, TIDY_KINDS)
    assert.equal(tidyTitle(once, TIDY_KINDS), once, t)
    assert.deepEqual(titleSlips(once), [], t)
    assert.equal(once.replace(/[^\p{L}]/gu, ''), t.normalize('NFC').replace(/[^\p{L}]/gu, ''), 'the letters are the same')
  }
})

test('one of many: exactly what is sent, or why it is left out', () => {
  assert.deepEqual(tidyPlan('Mill,  B', ['space']), { after: 'Mill, B', kinds: ['space'] })
  assert.deepEqual(tidyPlan('Cafe\u0301  B', ['space']), { after: 'Café B', kinds: ['space', 'accent'] }, 'accents joined on any change, and named')
  assert.deepEqual(tidyPlan('Macy’s  B', ['space']), { after: 'Macy’s B', kinds: ['space'] }, 'only what was asked for')
  assert.deepEqual(tidyPlan(`👩${JOIN}🚀  B`, ['space']), { skip: 'joiner' })
  assert.deepEqual(tidyPlan(', ,', ['comma']), { skip: 'empty' })
  assert.deepEqual(tidyPlan('St. Mark&#39;s  B', ['space']), { skip: 'garbled' })
  assert.deepEqual(tidyPlan('שלום\u200F  עולם', ['space', 'hidden']), { skip: 'direction' })
  assert.deepEqual(tidyPlan('Old Mill', ['space']), { skip: 'same' })
})

test('the slips are marked in the title, and the pieces add up to it', () => {
  const t = `Lakeport, ,  Macy’s${ZW} Mill`
  assert.equal(markSlips(t, TIDY_KINDS).map(s => s.text).join(''), t)
  assert.deepEqual(markSlips('A  B', ['space']).map(s => [s.text, s.said]), [['A', undefined], ['  ', 'two spaces'], ['B', undefined]])
  assert.deepEqual(markSlips('A  B', ['curly']), [{ text: 'A  B' }])
})

test('file numbers at the end of a title (#540)', () => {
  assert.deepEqual(fileNumber('Old Mill: Water Wheel_8020'), { number: '_8020', after: 'Old Mill: Water Wheel', tail: '_8020' })
  assert.deepEqual(fileNumber('Lakeport: Mill IMG_4156'), { number: 'IMG_4156', after: 'Lakeport: Mill', tail: 'IMG_4156' })
  assert.equal(fileNumber('Old Mill - _8020')?.tail, '- _8020', 'the dash goes too, so it is marked too')
  assert.equal(fileNumber('Lakeport: IMG_4156')?.after, 'Lakeport', 'a colon with nothing after it goes too')
  assert.equal(fileNumber('Mural XV_7880')?.after, 'Mural XV')
  assert.equal(fileNumber('Mill _7489')?.after, 'Mill')
  for (const t of ['Picnic_1975', 'Mill 2_2024', 'Mural AB_1087', 'Bus 8020', 'IMG_4156', 'AB1_0123', 'Mill_12', 'Mill_123456', 'Mill', '']) assert.equal(fileNumber(t), null, t)
})

test("a camera's own code counts as no title, but not as a camera-file tag", () => {
  assert.ok(isCameraTitle('AB1_0123') && isCameraTitle('ABC_045'))
  assert.ok(!isCameraTitle('AB_1998') && !isCameraTitle('Garage_004') && !isCameraTitle('ABCD_0123'))
  assert.ok(!isCameraTag('AB1_0123') && isCameraTag('IMG_0123'))
})

test('the two checks are Warnings with their own words, and are fixed with Edit title', () => {
  for (const id of ['photos:titleSpacing', 'photos:titleNumber']) {
    assert.equal(ruleById(id)!.defaultState, 'optional'); assert.equal(ruleById(id)!.added, '3.42')
    assert.ok(!healthJob(id, 'x').startsWith('Fix "x"'))
  }
  assert.equal(ruleById('photos:titleCurly'), undefined)
  assert.match(src('src/renderer/components/HealthPanel.tsx'), /'titleSpelling', 'titleSpacing', 'titleNumber', 'description'/)
  assert.deepEqual(tidyKindsOn(undefined), ['space', 'comma', 'curly', 'hidden'], 'two-piece accents start off')
  assert.match(src('src/main/backup.ts'), /'title_tidy_fine'/)
})

const meta = (key: string, value: string): void => { getDb()!.prepare('INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES (?, ?)').run(key, value) }
let scans = 0
const scan = (): void => meta('last_scan_at', String(++scans))
const words = (n: number, w: string): { id: string; title: string }[] => Array.from({ length: n }, (_, i) => ({ id: `${w}${i}`, title: `${w} street ${String.fromCharCode(97 + (i % 26))}${i}` }))
before(async () => {
  setSpellRunner(async list => new Map(list.map(w => [w, !/^(?:musuem|harbr|hollyw|horrison|hullywood|moseum)$/i.test(w)])) as never)
  openDatabase('a@N00')
  const db = getDb()!
  libraryTables(db)
  meta('has_photo_meta', '1'); scan()
  addPhotos(db, [...words(60, 'Museum'), ...words(60, 'Harbor'), ...words(40, 'Hollywood'), ...words(30, 'Holly'), ...words(40, 'Morrison')])
  addPhotos(db, [
    { id: '1', title: 'Lakeport:  Old Mill' }, { id: '2', title: 'Macy’s' }, { id: '3', title: 'Macy’s  Mill' }, { id: '4', title: 'Water Wheel_8020' }, { id: '5', title: 'Plain' },
    ...['a', 'b', 'c', 'd'].map(x => ({ id: `m${x}`, title: `Musuem - room ${x}` })), { id: 'all', title: 'Lakeport, , Musuem  hall_8020' }, { id: 'hw', title: 'Sign: Hollyw' }
  ])
  await titleSpellingReady().catch(() => undefined)
})
const list = (condition: Parameters<typeof healthList>[0]['condition'], status: 'open' | 'fine' = 'open', reason?: string): string[] => healthList({ condition, status, offset: 0, limit: 100, sort: 'title', ...(reason ? { reason } : {}) }).rows.map(r => r.photoId).sort()

test('the list, its Reason menu and its counts', () => {
  assert.deepEqual(list('titleSpacing'), ['1', '2', '3', 'all'])
  assert.deepEqual(list('titleSpacing', 'open', 'curly'), ['2', '3'])
  const page = healthList({ condition: 'titleSpacing', status: 'open', offset: 0, limit: 10 })
  assert.deepEqual(page.reasons, { space: 3, comma: 1, curly: 2, hidden: 0 })
  assert.deepEqual(page.rows.find(r => r.photoId === '3')?.slips, ['space', 'curly'])
  assert.deepEqual(list('titleNumber'), ['4', 'all'])
  assert.equal(healthSummary().rows.find(r => r.condition === 'titleSpacing')?.open, 4)
})

test('This one is fine is kept for each kind: a new slip lists the title again, and only that slip is fixed', () => {
  const db = getDb()!
  healthSet({ photoId: '2', condition: 'titleSpacing', status: 'fine' })
  assert.deepEqual(list('titleSpacing', 'fine'), ['2'])
  db.prepare("UPDATE photo_meta SET title = 'Macy’s  x' WHERE photo_id = '2'").run()
  assert.ok(list('titleSpacing').includes('2'))
  assert.deepEqual(healthList({ condition: 'titleSpacing', status: 'open', offset: 0, limit: 10 }).rows.find(r => r.photoId === '2')?.slips, ['space'])
  db.prepare("UPDATE photo_meta SET title = 'Macy’s' WHERE photo_id = '2'").run()
  assert.deepEqual(list('titleSpacing', 'fine'), ['2'], 'fine again once only the slip you kept is left')
  healthSet({ photoId: '2', condition: 'titleSpacing', status: 'open' })
  assert.ok(list('titleSpacing').includes('2'))
})

test('a kind switched off is not looked for', () => {
  saveSettings({ titleTidy: { kinds: ['space'] } })
  assert.deepEqual(list('titleSpacing'), ['1', '3', 'all'])
  assert.deepEqual(list('titleSpacing', 'open', 'curly'), [], 'its reason lists nothing, as its count says')
  assert.deepEqual(Object.keys(healthList({ condition: 'titleSpacing', status: 'open', offset: 0, limit: 1 }).reasons ?? {}), ['space'])
  saveSettings({ titleTidy: { kinds: ['space', 'comma', 'curly', 'hidden'] } })
})

test('marks made on the old curly quotes check carry over, and doing it twice changes nothing', () => {
  const db = getDb()!
  db.prepare("INSERT INTO photo_health_state (photo_id, condition, status, updated_at) VALUES ('2', 'titleCurly', 'fine', 5), ('3', 'titleCurly', 'plan', 5)").run()
  carryOverCurly(db); carryOverCurly(db)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM photo_health_state WHERE condition = 'titleCurly'").get() !== undefined && (db.prepare("SELECT COUNT(*) AS n FROM photo_health_state WHERE condition = 'titleCurly'").get() as { n: number }).n, 0)
  assert.deepEqual(list('titleSpacing', 'fine'), ['2'])
  assert.deepEqual(healthIds({ condition: 'titleSpacing', status: 'plan' }), ['3'])
})

test('one save has every fix, with a reason only for the spelling (#499, 3.42 UAT), and nothing you marked fine', () => {
  const db = getDb()!
  const s = titleSuggestion(db, 'all', 'Lakeport, , Musuem  hall_8020')!
  assert.equal(s.title, 'Lakeport, Museum hall')
  assert.equal(s.why, 'Why: “Museum” is in 60 of your titles, and “Musuem” is in 5.')
  assert.equal(s.guessWhy, undefined)
  healthSet({ photoId: 'all', condition: 'titleNumber', status: 'fine' })
  assert.equal(titleSuggestion(db, 'all', 'Lakeport, , Musuem  hall_8020')!.title, 'Lakeport, Museum hall_8020')
  healthSet({ photoId: 'all', condition: 'titleNumber', status: 'open' })
})

test('a slip repeated down an outing is listed with how many titles have it (#594), and stays out of the tag check', () => {
  const rows = healthList({ condition: 'titleSpelling', status: 'open', offset: 0, limit: 50 }).rows
  assert.equal(rows.find(r => r.photoId === 'ma')?.kind, 'In 5 titles')
  assert.equal(rows.filter(r => r.title.includes('Musuem')).length, 5)
})

test('a cut-off word at the end of a title is the longer word', () => {
  assert.equal(titleSuggestion(getDb()!, 'hw', 'Sign: Hollyw')?.title, 'Sign: Hollywood')
})

test('two likely spellings are both offered and neither is filled in (#499)', async () => {
  const db = getDb()!
  addPhotos(db, [{ id: 'h', title: 'Harbr  view' }, ...Array.from({ length: 80 }, (_, i) => ({ id: `t${i}`, title: '' }))])
  addTag(db, 'Harbr1', [])
  addTag(db, 'Harb', Array.from({ length: 80 }, (_, i) => `t${i}`))
  scan(); healthSummary(); await titleSpellingReady().catch(() => undefined)
  const s = titleSuggestion(db, 'h', 'Harbr  view')!
  assert.equal(s.title, 'Harbr view', 'the other fixes are in; the word waits')
  assert.deepEqual(s.choices?.[0].options.map(o => [o.word, o.where]), [['Harb', 'tags'], ['Harbor', 'titles']])
})

test('a row with two likely spellings says why, and its card has nothing to be unsure of yet (3.42 smoke test)', async () => {
  const db = getDb()!
  addPhotos(db, [{ id: 'o', title: 'Horrison mill' }])
  addTag(db, 'Harrison', Array.from({ length: 80 }, (_, i) => `t${i}`))
  scan(); healthSummary(); await titleSpellingReady().catch(() => undefined)
  const row = healthList({ condition: 'titleSpelling', status: 'open', offset: 0, limit: 50 }).rows.find(r => r.photoId === 'o')!
  assert.equal(row.kind, 'Less certain')
  assert.equal(row.shouldRead, undefined, 'neither is picked for you')
  assert.match(row.hint ?? '', /^Why: “Horrison” could be “Harrison” \(a tag on 80 photos\) or “Morrison” \(in 40 of your titles\)\./)
  const s = titleSuggestion(db, 'o', 'Horrison mill')!
  assert.equal(s.title, 'Horrison mill')
  assert.equal(s.guess, undefined, 'no letter was changed, so the card does not say one was')
  assert.equal(s.choices?.length, 1)
  assert.equal(s.why, undefined, 'the two buttons say it')
})

test('one letter changed is a guess: offered on a button, never filled in, and the sure fixes still are (Clara, 3.42)', async () => {
  const db = getDb()!
  addPhotos(db, [{ id: 'g', title: 'Hullywood,  mill_8020' }, { id: 'g2', title: 'Moseum mill' }])
  scan(); healthSummary(); await titleSpellingReady().catch(() => undefined)
  const s = titleSuggestion(db, 'g', 'Hullywood,  mill_8020')!
  assert.equal(s.title, 'Hullywood, mill')
  assert.equal(s.guess, 'Hollywood, mill')
  assert.equal(s.why, undefined, 'a comma, a space and a number need no reason')
  assert.match(s.guessWhy!, /^Why: “Hollywood” is in 40 of your titles/)
  const only = titleSuggestion(db, 'g2', 'Moseum mill')!
  assert.equal(only.title, 'Moseum mill', 'nothing to save until you press Use this fix')
  assert.equal(only.guess, 'Museum mill')
  assert.equal(healthList({ condition: 'titleSpelling', status: 'open', offset: 0, limit: 50 }).rows.find(r => r.photoId === 'g2')?.shouldRead, 'Museum mill', 'the row still shows it, as Less certain')
})

test('a number taken off after a dash names the word before it, and a joined accent keeps the other marks', () => {
  const said = (from: string, to: string): string[] => titleChanges(from, to).map(c => [c.from, c.to].map(x => x.map(p => p.text).join('')).join(' > '))
  assert.deepEqual(said('Old Water Wheel - _8020', 'Old Water Wheel'), ['Wheel - _8020 > Wheel'])
  assert.deepEqual(said('Old Mill the', 'Old Mill'), ['the > '], 'a word that goes is still shown as going')
  assert.deepEqual(markFixed('Cafe\u0301  Mill', 'Café Mill', ['space', 'accent']).map(s => s.kind ?? '-'), ['-', 'space', '-'])
})

test('questions and boxes from the 3.42 smoke test', () => {
  const card = src('src/renderer/components/EditTextCard.tsx')
  assert.match(card, /<div style=\{styles\.bodyBox\}[^\n]*>\{body\}<\/div>\n\s*\{pinned\}/, 'outside the part that scrolls')
  const pinned = card.slice(card.indexOf('pinned = ('), card.indexOf('const off ='))
  for (const said of ['This removes the description from the photo', 'Your changes here aren’t saved.', '{message}']) assert.ok(pinned.includes(said), said)
  const page = src('src/renderer/pages/MainPage.tsx')
  assert.match(page.slice(page.indexOf('const albumAll'), page.indexOf('// The first Esc drops what is selected')), /querySelector\('\[data-dialog\]'\) \|\| viewerOnScreen\(\)\) return/, 'Esc and Command-A belong to an open box, not the photos behind it')
  assert.match(src('src/renderer/components/EditTagCard.tsx'), /const typedHere = !selection &&/, 'a tag picked from a list is not typing: Esc closes')
  assert.match(src('src/renderer/components/HealthPanel.tsx'), /onTuneCheck\('photos:titleSpelling', 'accepted'\)/)
  assert.match(src('src/renderer/components/TuneChecks.tsx'), /data-part="accepted"/)
})

test('accepted spellings: listed with their titles, newest first, and Remove brings the titles back (#515)', () => {
  const db = getDb()!
  healthSet({ photoId: 'ma', condition: 'titleSpelling', status: 'fine' })
  assert.deepEqual(acceptedList(db).map(w => [w.word, w.kind, w.photos]), [['Musuem', 'word', 5]])
  assert.equal(titleSuggestion(db, 'all', 'Lakeport, , Musuem  hall_8020')!.title, 'Lakeport, Musuem hall', 'an accepted spelling is never changed')
  assert.equal(forgetAccepted(db, 'musuem'), 5)
  assert.deepEqual(acceptedList(db), [])
})

test('which is wrong, the title or the pin (#548): only when the photos taken around it agree', () => {
  const f = { lat: 10, lon: 10, mid: { lat: 40, lon: 40 }, reach: 160 }
  const at = (id: string, lat: number, lon: number): { id: string; lat: number; lon: number } => ({ id, lat, lon })
  const none = (): boolean => false
  assert.equal(farClue([at('a', 10.01, 10), at('b', 10, 10.01)], f, none), 'title', 'pinned here too')
  assert.equal(farClue([at('a', 40.01, 40), at('b', 40, 40.01)], f, none), 'location', 'the others are where the title says')
  assert.equal(farClue([at('a', 10, 10), at('b', 10, 10)], f, none), null, 'a batch dropped on one spot says nothing')
  assert.equal(farClue([at('a', 10.01, 10)], f, none), null, 'one is not enough')
  assert.equal(farClue([at('a', 10.01, 10), at('b', 40, 40)], f, none), null, 'they disagree')
  assert.equal(farClue([at('a', 10.01, 10), at('b', 10, 10.01)], f, () => true), null, 'photos listed themselves have no say')
  const panel = src('src/renderer/components/HealthPanel.tsx')
  assert.match(panel, /p\.clue === 'location' \|\| groupFix \|\| waits\.length \? quietBtn : doThisBtn/)
  assert.doesNotMatch(src('src/main/locationHints.ts'), /geotagged \$\{d\} km/)
})

test('what the fix gives is what a save would send', () => {
  for (const t of ['Lakeport, ,  Mill’s', `a${ZW}  b`, 'Cafe\u0301  x']) assert.equal(straightTitle(tidyTitle(t, TIDY_KINDS)), tidyTitle(t, TIDY_KINDS))
})

test('the old title marks the words a fix changes, and nothing else (3.42 UAT)', () => {
  const marked = (from: string, to: string): string[] => changedWords(from, to).map(w => from.slice(w.at, w.end))
  assert.deepEqual(marked('City Musuem', 'City Museum'), ['Musuem'])
  assert.deepEqual(marked('Lakepor - Old Mill', 'Lakeport - Old Mill'), ['Lakepor'])
  assert.deepEqual(marked('Old Old Mill', 'Old Mill'), ['Old'])
  assert.deepEqual(marked('Miller\u2019s  Mill, , east', "Miller's Mill, east"), [], 'marks and spaces are marked on their own')
  assert.deepEqual(marked('Cafe\u0301 Musuem', 'Caf\u00e9 Museum'), ['Musuem'], 'places hold after an accent in two pieces')
})

test('the shorter Edit title card: the old title only when it differs, a reason only for a spelling, warnings under their own box (3.42 UAT)', () => {
  const card = src('src/renderer/components/EditTextCard.tsx')
  assert.match(card, /\{changed && !onlyAccents && <div style=\{styles\.onFlickr\}>/)
  assert.match(card, /They could be two different names\./)
  assert.match(card, /change\.title === '' && <div style=\{styles\.warn\}/)
  assert.match(card, /clearsDescription\(loaded\.text, change\) && <div style=\{styles\.warn\}/)
  assert.match(card, /keptSpelling\(wordsOnly\(loaded\.text\.title\), guess \|\| suggestion\.title\)/, 'the button names the word when the fix is filled in too')
  assert.match(card, /aria-describedby="ff-title-note"/)
  assert.match(card, /'Nothing changed yet'/, 'on the hover of Save')
  assert.doesNotMatch(card, /styles\.send\b|only one letter apart/)
  const mark = src('src/renderer/components/MarkedTitle.tsx')
  assert.match(mark, /, file number`/)
  assert.match(mark, /, changes`/)
})

test('far from the place: short, and the likelier mistake comes first (#548, 3.42 UAT)', () => {
  const s = src('src/main/locationHints.ts')
  assert.match(s, /from your other \$\{f\.city\} photos`/)
  assert.match(s, /`Title may be wrong: \$\{far\}, but close to others taken around then\.`/)
  assert.match(s, /`Location may be wrong: \$\{far\}\. Others taken around then are near \$\{f\.city\}\.`/)
})

test('select mode: Cancel until something is selected, and Esc clears before it leaves (#749)', () => {
  const page = src('src/renderer/pages/MainPage.tsx')
  assert.match(src('src/renderer/components/PhotoSelectBar.tsx'), /onClick=\{onDone\}>\{n > 0 \? 'Done' : 'Cancel'\}<\/button>/)
  assert.match(page, /if \(albumSel\.ids\.size > 0\) albumSel\.clear\(\); else exitAlbumSelect\(\)/)
  assert.match(page, /if \(photostreamSel\.ids\.size > 0\) \{ photostreamSel\.clear\(\); setRemoveHint\(null\) \} else exitPhotostreamSelect\(\)/)
})
