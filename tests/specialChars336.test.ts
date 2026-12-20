import test from 'node:test'
import assert from 'node:assert/strict'
import { keepCaseForm, listNames, editNames } from '../src/shared/tags'
import { ruleById } from '../src/shared/cleanupRules'

// 3.36 Special Characters: tag names as Flickr stores them

const TWO_PIECE_DALI = 'Salvador Dali\u0301'   // an accent stored as a separate mark after the letter

test('Flickr keeps an accented capital in some tag names, so a tag is looked up under that form too, first', () => {
  assert.equal(keepCaseForm("Place de l'Étoile"), 'placedelÉtoile')
  assert.deepEqual(listNames("Place de l'Étoile"), ['placedelÉtoile', 'placedelétoile'])
  assert.ok(editNames('École Militaire').includes('Écolemilitaire'), 'an edit reaches the photos Flickr lists under the capital form')
  assert.deepEqual(listNames('New York'), ['newyork'])
})

test('a tag with an accent stored in two pieces is looked up by its own form first; the plain form comes last', () => {
  const names = listNames(TWO_PIECE_DALI)
  assert.equal(names[0], 'salvadordali\u0301')
  assert.equal(names[names.length - 1], 'salvadordali')
})

test('a library read uses the first form that has photos, so a two-piece tag never brings in the plain tag\'s photos', async () => {
  const held: Record<string, string[]> = { 'salvadordali\u0301': ['2'], salvadordali: ['1', '3'] }
  ;(globalThis as unknown as { window: unknown }).window = { flickrAPI: { getAuditPhotoIds: async (n: string) => held[n] ?? [] } }
  const { libraryPhotoIds } = await import('../src/renderer/components/useTagPeek')
  assert.deepEqual(await libraryPhotoIds([listNames(TWO_PIECE_DALI)], 'any'), ['2'])
  assert.deepEqual(await libraryPhotoIds([listNames('Salvador Dali')], 'any'), ['3', '1'])
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { searchMisses } from '../src/shared/tags'
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('Flickr\'s tag search misses accented Latin tags (it finds them only through a plain twin), so those open from the library list (#342)', () => {
  assert.equal(searchMisses('cemitérios'), true)
  assert.equal(searchMisses("Inventaire suisse des biens culturels d'importance nationale et régionale"), true)
  assert.equal(searchMisses('YaxcabÃ¡'), true, 'a kept symbol, as before')
  assert.equal(searchMisses('Kantō'), true, 'a Latin letter with a mark')
  assert.equal(searchMisses('Ελλάδα'), false, 'other alphabets are found by the search')
  assert.equal(searchMisses('New York'), false)
  assert.equal(searchMisses("St. Mary's"), false)
})

test('every way to view a tag\'s photos uses the library list for a tag the search misses', () => {
  assert.match(src('src/renderer/components/TagMenu.tsx'), /onClick: searchMisses\(tag\) \? showHere : onShow/)
  assert.match(src('src/renderer/components/PhotoDetail.tsx'), /if \(searchMisses\(tag\)\) showInViewer/)
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /if \(searchMisses\(display\)\) tagPeek\.show/)
  assert.match(src('src/renderer/components/TagsPanel.tsx'), /tags\.some\(searchMisses\)/)
  assert.match(src('src/main/leftoverTags.ts'), /!searchMisses\(tag\)/)
})

test('when Flickr\'s search finds no photos for a tag but the library list has some, the Photostream offers them', () => {
  const grid = src('src/renderer/components/PhotoGrid.tsx')
  assert.match(grid, /libraryPhotoIds\(groups, mode\)/)
  assert.match(grid, /\{libraryPeek\}/)
})

import { staysOnPhotos } from '../src/shared/tagEdit'

test('changing a lookalike tag to its straight spelling moves its photos to another Flickr tag; it isn\'t only a respelling', () => {
  assert.deepEqual(staysOnPhotos(['Musée d’Orsay'], ["Musée d'Orsay"]), [])
  assert.deepEqual(staysOnPhotos(['Wilkes–Barre'], ['Wilkes-Barre']), [])
  assert.deepEqual(staysOnPhotos(['NewYork'], ['new york']), ['NewYork'], 'capitals and spaces: the same Flickr tag, as before')
})

test('the Edit tag card shows the tags as they\'ll be saved, with a note when they were straightened', () => {
  const card = src('src/renderer/components/EditTagCard.tsx')
  assert.match(card, /straightNote\(/)
  assert.match(card, /chips\(toAll\.map\(straightTag\)\)/)
})

test('the Edit title and description boxes say when Save will straighten what\'s in them', () => {
  const card = src('src/renderer/components/EditTextCard.tsx')
  assert.match(card, /straightNote\(title, 'title'\)/)
  assert.match(card, /straightNote\(description, 'description'\)/)
})

import { oddReason, REASON_GROUPS, LOOKALIKE_REASONS } from '../src/shared/oddTags'
import { detectFindings } from '../src/main/tagAudit'

test('four lookalike kinds, a list of their own: Lookalike characters (#484, 3.36 UAT)', () => {
  assert.equal(oddReason('Original McDonald’s'), 'curly apostrophe')
  assert.equal(oddReason('Wilkes–Barre'), 'long dash')
  assert.equal(oddReason('Saint\u2011Germain'), 'long dash', 'a no-break hyphen counts here')
  assert.equal(oddReason(TWO_PIECE_DALI), 'accent separate from its letter')
  assert.equal(oddReason('Tel Aviv\u200E'), 'invisible character')
  assert.equal(oddReason('V\uFE0Falladolid'), 'invisible character')
  assert.equal(oddReason('“Blue Hour”'), 'stray quote mark', 'curly double quotes stay where they were')
  for (const fine of ['Hawaiʻi', 'I \u2764\uFE0F NY', "Musée d'Orsay", 'Saint-Germain']) assert.equal(oddReason(fine), null, fine)
  assert.deepEqual(LOOKALIKE_REASONS, ['curly apostrophe', 'long dash', 'accent separate from its letter', 'invisible character'])
  assert.equal(REASON_GROUPS.some(g => g.reasons.some(r => LOOKALIKE_REASONS.includes(r))), false, 'not also a group in Odd characters')
  const rule = ruleById('tags:lookalike')!
  assert.equal(rule.name, 'Lookalike characters'); assert.equal(rule.added, '3.36'); assert.equal(rule.defaultState, 'on')
  assert.ok(rule.blurb.split(/\s+/).length < 50)
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /'junk', 'pairs', 'lookalike',/)
})

test('a lookalike tag\'s fix is its straight spelling', () => {
  const tag = (display: string): Parameters<typeof detectFindings>[0][number] => ({ id: 1, name: display.toLowerCase(), display, count: 4, raws: [display] }) as Parameters<typeof detectFindings>[0][number]
  const fix = (display: string): string | undefined => detectFindings([tag(display)]).find(d => d.category === 'lookalike')?.replacement
  assert.equal(fix('Original McDonald’s'), "Original McDonald's")
  assert.equal(fix('Wilkes–Barre'), 'Wilkes-Barre')
  assert.equal(fix(TWO_PIECE_DALI), 'Salvador Dalí')
})

test('rows whose fix looks the same say so', () => {
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /Looks the same, but Flickr sees a different tag\./)
})

// #605: Same words in two tags
type Rec = Parameters<typeof detectFindings>[0][number]
const rec = (id: number, display: string, count: number, name?: string): Rec => ({ id, name: name ?? keepCaseForm(display), display, count, raws: [display] }) as Rec

test('two tags that read the same but are two Flickr tags make a pair, fixed toward the straight spelling', () => {
  const found = detectFindings([rec(1, 'Musée d’Orsay', 4), rec(2, "Musée d'Orsay", 169), rec(3, 'Wilkes–Barre', 47), rec(4, 'Wilkes-Barre', 39)])
  const pairs = found.filter(d => d.category === 'pairs')
  assert.deepEqual(pairs.map(d => [d.display, d.replacement]).sort(), [['Musée d’Orsay', "Musée d'Orsay"], ['Wilkes–Barre', 'Wilkes-Barre']], 'toward the straight one even when the odd side has more photos')
  assert.match(pairs.find(d => d.display === 'Musée d’Orsay')!.evidence, /^Two tags on Flickr: this one, with a curly apostrophe \(4 photos\), and one with a straight one \(169 photos\)$/)
  assert.equal(found.filter(d => d.category === 'junk').length, 0, 'one tag, one list: not also under Odd characters')
})

test('a two-piece accent pair is a pair too, and isn\'t also under Accented tags missing a plain spelling; an accented-capital pair is left out (UAT 3.36)', () => {
  const found = detectFindings([rec(1, TWO_PIECE_DALI, 3), rec(2, 'Salvador Dalí', 76), rec(5, 'Salvador Dali', 76),
    rec(3, "Place de l'Étoile", 1), rec(4, "place de l'Étoile", 46, 'placedelétoile'), rec(6, 'Ελλάδα', 219, 'Ελλάδα'), rec(7, 'Ελλάδα', 28, 'ελλάδα')])
  const pairs = found.filter(d => d.category === 'pairs')
  assert.deepEqual(pairs.map(d => [d.display, d.replacement]), [[TWO_PIECE_DALI, 'Salvador Dalí']], 'the typed text of a capital pair is the same, so an edit cannot tell its photos apart')
  assert.equal(found.some(d => d.tag === keepCaseForm(TWO_PIECE_DALI) && (d.category === 'notwin' || d.category === 'junk')), false)
})

test('a pair is read from Flickr\'s own tag names, and its fix is its own typing straightened, never the other tag\'s squashed name (UAT 3.36)', () => {
  const found = detectFindings([
    rec(1, 'Vieux-Québec–Cap-Blanc–colline Parlementaire', 199), { id: 2, name: 'vieuxquébeccapblanccollineparlementaire', display: '', count: 1, raws: [] } as unknown as Rec,
    rec(3, 'Inner City – Leopold Town', 5), rec(4, 'Inner City  Leopold Town', 158),
    rec(5, 'Star Tours – The Adventures Continue', 4), rec(6, 'Star Tours: The Adventures Continue', 1),
    rec(7, 'Ayres–Ayres', 4), rec(8, 'Ayres & Ayres', 4),
    rec(9, '純米吟醸\u3000生酒', 2), rec(10, '純米吟醸', 3)])
  const pairs = new Map(found.filter(d => d.category === 'pairs').map(d => [d.display, d]))
  assert.equal(pairs.get('Vieux-Québec–Cap-Blanc–colline Parlementaire')?.replacement, 'Vieux-Québec-Cap-Blanc-colline Parlementaire')
  assert.equal(pairs.get('Inner City – Leopold Town')?.replacement, 'Inner City - Leopold Town', 'keeps its dash, as a hyphen, with single spaces')
  assert.equal(pairs.get('Ayres–Ayres')?.replacement, 'Ayres-Ayres')
  assert.equal(pairs.get('Star Tours – The Adventures Continue')?.evidence, 'Two tags on Flickr: this one, with a long dash (4 photos), and \u201cStar Tours: The Adventures Continue\u201d (1 photo)')
  assert.equal(pairs.get('Vieux-Québec–Cap-Blanc–colline Parlementaire')?.evidence, 'Two tags on Flickr: this one, with long dashes (199 photos), and one with hyphens (1 photo)', 'a tag with no typed spelling is described plainly')
  assert.equal(pairs.has('純米吟醸\u3000生酒'), false, 'a Japanese space is left alone, so the two-word tag is not a pair of the one-word tag')
  assert.equal([...pairs.values()].some(d => /[a-z]{30,}/.test(d.replacement)), false)
})

test('Same words in two tags is a check of its own: an Issue in the Typos group, with a New label', () => {
  const rule = ruleById('tags:pairs')!
  assert.equal(rule.name, 'Same words in two tags')
  assert.equal(rule.defaultState, 'on')
  assert.equal(rule.added, '3.36')
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /pairs: 'Move photos to'/)
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /'typo', 'junk', 'pairs',/)
})

// #606: Curly quotes or apostrophes in title
import { whatChanged } from '../src/main/fixRecord'
import { textFieldOf } from '../src/shared/textEdit'
import { healthJob } from '../src/shared/planLine'

test('Curly quotes or apostrophes in title: a Warning photo check after Misspelled title, fixed with Edit title', () => {
  const rule = ruleById('photos:titleCurly')!
  assert.equal(rule.name, 'Curly quotes or apostrophes in title')
  assert.equal(rule.defaultState, 'optional')
  assert.equal(rule.added, '3.36')
  assert.equal(textFieldOf('titleCurly'), 'title', 'its rows offer Edit title…, not Open on Flickr')
  assert.match(src('src/renderer/components/HealthPanel.tsx'), /'titleSpelling', 'titleCurly',/)
  assert.ok(!healthJob('photos:titleCurly', 'x').startsWith('Fix "x"'))
})

test('a planned curly title that you straighten counts as fixed', () => {
  const facts = { t: 'Macy’s', d: 0, f: 0, n: 1, loc: '', taken: '2020-01-01', u: 0, priv: 0 }
  assert.deepEqual(whatChanged('photos:titleCurly', facts, { ...facts, t: "Macy's" }), { before: 'Macy’s', after: "Macy's" })
})

test('the check finds curly apostrophes and quotes in titles, never the ʻokina, and each row says which and shows the fix', () => {
  const health = src('src/main/photoHealth.ts')
  assert.match(health, /case 'titleCurly': return CURLY_TITLE_SQL/)
  assert.match(health, /curlyKind\(r\.title\)/)
  assert.match(health, /straightTitle\(r\.title\)/)
})

// #607: one-piece accents in download file and folder names
import { readdirSync } from 'node:fs'
import { cleanForFileName } from '../src/main/fileNaming'
import { safeFolderName } from '../src/main/safeName'

test('file and folder names made from titles join two-piece accents', () => {
  const twoPiece = 'NY - Saratoga Springs: Caffe\u0300 Lena'
  assert.equal(cleanForFileName(twoPiece), 'NY - Saratoga Springs_ Caffè Lena')
  assert.equal(safeFolderName('Caffe\u0300 Lena'), 'Caffè Lena')
})

test('guard: every place in the main process that cleans a name for a file or folder also joins accents', () => {
  const dir = join(process.cwd(), 'src/main')
  const misses: string[] = []
  for (const f of readdirSync(dir).filter(n => n.endsWith('.ts'))) {
    src(`src/main/${f}`).split('\n').forEach((line, i) => { if (/replace\(\/\[\/\\\\:\*\?"<>\|/.test(line) && !/normalize\('NFC'\)/.test(line)) misses.push(`${f}:${i + 1}`) })
  }
  assert.deepEqual(misses, [])
})

// #591: Possible typos on more than 6 photos
test('a typo on many photos is found (as Less certain) when the right spelling is on 8 times as many; one-letter Roman numerals are left alone', () => {
  const others = ['Pennsylvania Turnpike', 'Pennsylvania Avenue', 'Pennsylvania Station', 'Pennsylvania Dutch', 'Pennsylvania Railroad'].map((d, i) => rec(100 + i, d, 30))
  const found = detectFindings([rec(1, 'Pennsylania', 102), rec(2, 'Pennsylvania', 2000), ...others])
  const typo = found.find(d => d.category === 'typo' && d.display === 'Pennsylania')
  assert.ok(typo, 'found though it is on 102 photos')
  assert.equal(typo!.replacement, 'Pennsylvania')
  assert.equal(typo!.confidence, 'low')
  const roman = detectFindings([rec(3, 'Xe arrondissement', 20), rec(4, 'Ve arrondissement', 400), ...['Ve', 'Ve marché', 'Ve Paris', 'Ve quartier', 'Ve rue'].map((d, i) => rec(200 + i, d, 30))])
  assert.equal(roman.some(d => d.category === 'typo' && d.display === 'Xe arrondissement'), false)
})

// #596: a word typed twice in a row
test('a tag with a word typed twice in a row is a Possible typo when the tag without the repeat is one of yours, fixed by dropping the repeat', () => {
  const twiceIn = (recs: Rec[]): Draft[] => detectFindings(recs).filter(d => d.category === 'typo' && /typed twice/.test(d.evidence))
  type Draft = ReturnType<typeof detectFindings>[number]
  assert.deepEqual(twiceIn([rec(7, 'Old Bridge Bridge', 2), rec(8, 'Old Bridge', 40)]).map(d => [d.replacement, d.confidence]), [['Old Bridge', 'medium']])
  assert.deepEqual(twiceIn([rec(1, 'kava kava', 1), rec(2, 'kava', 5), rec(3, 'cochlearius cochlearius', 1), rec(4, 'Lisa Lisa Lisa', 11), rec(5, 'Poke Poke Poke bowl', 2)]), [],
    'a tag that is only the repeated word, or a word typed three times, is a name (UAT 3.36)')
  assert.deepEqual(twiceIn([rec(4, 'Luna Luna', 9), rec(5, 'Luna Luna Restaurant', 9)]), [], 'a name you also use inside another tag')
  assert.deepEqual(twiceIn([rec(4, 'Guilo Guilo', 28), rec(5, 'Guilo Guilo Hitoshina', 28)]), [])
  assert.deepEqual(twiceIn([rec(1, 'Bison bison', 9), rec(2, 'Bison', 30), rec(3, 'Caretta caretta', 2)]), [], 'a species name')
  const twice = twiceIn([rec(1, 'Brooklyn Bridge Bridge', 6), rec(9, 'Brooklyn Bridge', 300), rec(2, 'Sixth arrondissement arrondissement', 3), rec(3, 'Miami Miami-Dade', 4), rec(6, 'Route 66 66', 2)])
  assert.deepEqual(twice.map(d => [d.display, d.replacement, d.evidence, d.confidence]).sort(), [
    ['Brooklyn Bridge Bridge', 'Brooklyn Bridge', '\u201cBridge\u201d is typed twice in a row', 'medium'],
    ['Sixth arrondissement arrondissement', 'Sixth arrondissement', "\u201carrondissement\u201d is typed twice in a row. The fix makes a new tag: you don't have \u201cSixth arrondissement\u201d yet", 'low']])
  assert.deepEqual(twiceIn([rec(1, 'Dance Dance Revolution', 3), rec(2, 'Yo Gabba Gabba', 3)]).map(d => d.confidence), ['low', 'low'], 'may be a name: Less certain, not Possible')
})

test('a title that repeats a word one of your tags repeats is left alone: Luna Luna is a name (UAT 3.36)', async () => {
  const { memoryDb, addPhotos } = await import('./helpers')
  const { spellingFix } = await import('../src/main/titleSpelling')
  const db = memoryDb()
  addPhotos(db, [{ id: '1', title: 'NYC: Luna Luna Forgotten Fantasy' }, { id: '2', title: 'West Palm Palm Beach' }, { id: '3', title: 'Mirror Mirror' }, { id: '4', title: 'Tickle tickle' }])
  db.prepare("INSERT INTO tag_names (id, name, photo_count, display) VALUES (1, 'lunaluna', 139, 'Luna Luna')").run()
  assert.equal(spellingFix(db, 'Mirror Mirror'), null, 'a title that is only the repeated word')
  assert.equal(spellingFix(db, 'Tickle tickle'), null)
  assert.equal(spellingFix(db, 'NYC: Luna Luna Forgotten Fantasy'), null)
  assert.equal(spellingFix(db, 'West Palm Palm Beach')?.shouldRead, 'West Palm Beach')
})

test('a language written in another alphabet is asked only about words in that alphabet: no more "pennsylania is a word in Greek" (UAT 3.36)', async () => {
  const { languagesFor, askSpelling, setSpellRunner } = await import('../src/main/spellChecker')
  const { loadSettings, saveSettings } = await import('../src/main/settings')
  const before = loadSettings()
  saveSettings({ ...before, spellLanguages: ['en', 'el'] })
  assert.deepEqual(languagesFor('pennsylania', ['en', 'fr', 'el', 'ru']), ['en', 'fr'])
  assert.deepEqual(languagesFor('Αθήνα', ['en', 'el']), ['en', 'el'])
  const asked: string[][] = []
  setSpellRunner(async (words: string[], langs: string[]) => { asked.push([words.join(','), langs.join(',')]); return new Map(words.map(w => [w, { lang: langs.includes('el') ? 'el' : null, name: false }])) })
  try {
    const answers = await askSpelling(['pennsylania', 'Αθήνα'])
    assert.equal(answers.get('pennsylania')?.lang, null)
    assert.equal(answers.get('Αθήνα')?.lang, 'el')
    assert.ok(asked.every(([w, l]) => !(w.includes('pennsylania') && l.includes('el'))))
  } finally { setSpellRunner(null); saveSettings(before) }
})

test('a title with a word typed twice is a Misspelled title, read as the title without the repeat; This spelling is fine keeps it', async () => {
  const { memoryDb, addPhotos } = await import('./helpers')
  const { spellingFix, acceptSpelling, spellingNow } = await import('../src/main/titleSpelling')
  const db = memoryDb()
  addPhotos(db, [{ id: '1', title: 'Florida - Palm Palm Beach: Worth Avenue' }, { id: '2', title: 'Sing Sing' }])
  const fix = spellingFix(db, 'Florida - Palm Palm Beach: Worth Avenue')
  assert.equal(fix?.shouldRead, 'Florida - Palm Beach: Worth Avenue')
  assert.match(fix!.why, /\u201cPalm\u201d is typed twice in a row/)
  acceptSpelling(db, '1', true)
  assert.equal((db.prepare("SELECT status FROM photo_health_state WHERE photo_id = '1' AND condition = 'titleSpelling'").get() as { status: string } | undefined)?.status, 'fine')
  assert.ok(spellingNow(db).titles.has('Florida - Palm Palm Beach: Worth Avenue'))
  assert.equal(spellingFix(db, 'Sing Sing'), null, 'a short word: left alone')
})

// #597: web addresses as tags
import { isWebAddressTag } from '../src/shared/cameraNames'
test('a tag that is a web address is listed in File names and web addresses, and never suggested by Photos missing a tag', () => {
  for (const t of ['www.example.org', 'wwwexampleorg', 'https://flickr.com/photos/x', 'example.com', 'nycgo.com']) assert.equal(isWebAddressTag(t), true, t)
  for (const t of ['Fort Worth', 'Worldwide', 'www', 'dotcom', 'St. Louis', 'Washington D.C.']) assert.equal(isWebAddressTag(t), false, t)
  const found = detectFindings([rec(1, 'www.example.org', 3)])
  assert.deepEqual(found.filter(d => d.category === 'filename').map(d => [d.replacement, d.evidence]), [['', 'Looks like a web address']])
  assert.equal(ruleById('tags:filename')!.name, 'File names and web addresses')
  assert.match(src('src/main/missingTags.ts'), /isWebAddressTag\(/)
})

// Filters find a lookalike spelling when you type the usual one (Clara, 3.36)
import { searchFold } from '../src/shared/straighten'
test('the title and tag list filters treat curly and straight marks, dashes and accents alike', () => {
  assert.equal(searchFold('Musée d’Orsay'), searchFold("musee d'orsay"))
  assert.equal(searchFold('Wilkes–Barre'), searchFold('wilkes-barre'))
  for (const f of ['src/main/photoHealth.ts', 'src/main/albumDb.ts', 'src/main/backupReport.ts']) assert.match(src(f), /db\.function\('ff_fold', \{ deterministic: true \}, \(t: unknown\) => \(typeof t === 'string' \? searchFold\(t\) : ''\)\)/, f)
  assert.match(src('src/main/tagAudit.ts'), /const needle = searchFold\(\(q\.search \?\? ''\)\.trim\(\)\)/)
})

test('File names and web addresses rows say which they are (UAT 3.36)', () => {
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /SHOWS_EVIDENCE: AuditCategory\[\] = \[[^\]]*'filename'/)
})

test('Flickr writes a Greek final sigma as a plain one in today\'s names, so a tag with ς is found under σ, and under ς for old names (UAT 3.36)', async () => {
  const { flickrForm, cleanTag } = await import('../src/shared/tags')
  assert.equal(flickrForm('Σαμοθράκης daru'), 'σαμοθράκησdaru')
  assert.equal(cleanTag('Κυκλάδες'), 'κυκλάδεσ')
  assert.ok(listNames('Ελλάς').includes('ελλάσ'))
  assert.ok(listNames('Ελλάς').includes('ελλάς'), 'an old name that kept ς')
  assert.ok(editNames('Κυκλάδες').includes('κυκλάδεσ'))
})

test('a pair row marked fine shows its own straightened spelling, not a replacement saved earlier (UAT 3.36)', () => {
  assert.match(src('src/main/tagAudit.ts'), /replacement: \(d\.category === 'pairs' \? '' : s\?\.replacement\) \|\| d\.replacement/)
})

test('a list\'s Show details scrolls inside its own box, so long details never run off the window (UAT 3.36)', () => {
  assert.match(src('src/renderer/components/RuleRail.tsx'), /data-list-details style=\{\{[^}]*maxHeight: '40vh', overflowY: 'auto'/)
})

test('a tag marked fine or planned under Odd characters before the split moves to Lookalike characters with its mark (3.36 UAT)', () => {
  const t = src('src/main/tagAudit.ts')
  assert.match(t, /UPDATE tag_audit_state SET category = 'lookalike' WHERE tag_name = \? AND category = 'junk'/)
  assert.match(t, /movedLookalikes\(db, states, new Set\(baseCache\.drafts\.filter\(d => d\.category === 'lookalike'\)/)
})

test('the Reason menus keep their shape: Lookalike lists all four kinds, a 0 dimmed, and the choice in force always shows (Clara, 3.36 UAT)', () => {
  // Since 3.37 every list uses the shared Reason menu (#611): a fixed order, zeros dimmed, the choice in force always choosable
  const p = src('src/renderer/components/AuditPanel.tsx')
  assert.match(p, /reasonLines\(reasons, \{ reasons: LOOKALIKE_REASONS \}\)/)
  assert.match(src('src/renderer/ui/ReasonMenu.tsx'), /disabled=\{l\.count === 0 && l\.value !== value\}/)
})

test('guard: the left column tells an Issue from a Warning by shape, not only color: filled dot, or a ring (3.36 UAT)', () => {
  // Since 3.37 the dot is one shared StatusDot (Clara C2), used by the rail and the Albums summary, with its kind as hidden words
  const r = src('src/renderer/components/RuleRail.tsx')
  assert.match(r, /<StatusDot issue=\{!ring\} \/>/)
  assert.match(r, /ring=\{stateOf\(r\.id\) !== 'on'\}/)
  const d = src('src/renderer/ui/StatusDot.tsx')
  assert.match(d, /\.\.\.\(issue \? \{ background: color \} : \{ border: `2px solid \$\{color\}`, background: 'transparent' \}\)/)
  assert.match(d, /\{issue \? 'Issue' : 'Warning'\}/)
  assert.match(src('src/renderer/components/AlbumsPanel.tsx'), /<StatusDot issue=\{stateOf\(`albums:\$\{c\}`\) === 'on'\} \/>/)
})

test('photo strips show 96-point tiles from the sharper picture, falling back to the small square (3.36 UAT)', () => {
  const p = src('src/renderer/components/PhotoStrip.tsx')
  assert.match(p, /tile: \{ position: 'relative', width: 96, height: 96,/)
  assert.match(p, /src=\{wholeThumb\(p\.thumbUrl\)\}/)
})
