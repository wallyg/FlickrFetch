import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openDatabase, getDb } from '../src/main/database'
import { detectFindings, auditList, auditSet, looksLikeName } from '../src/main/tagAudit'
import { ruleState } from '../src/shared/cleanupRules'
import { addTag, libraryTables } from './helpers'

// Check Tuning (3.20): a wider net for typos (#336), fewer false alarms (#335).

type Tag = { id: number; name: string; display: string; count: number; raws: string[] }
let id = 0
const tag = (display: string, count: number, raws: string[] = [display]): Tag => ({ id: ++id, name: display.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), display, count, raws })
// Other tags that use a word, so it counts as one of yours
const using = (word: string, n: number): Tag[] => Array.from({ length: n }, (_, i) => tag(`${word} ${'abcdefghij'[i]}qzx${'jklmnopqrs'[i]}`, 1))
const typo = (tags: Tag[], name: string): ReturnType<typeof detectFindings>[number] | undefined => detectFindings(tags).find(f => f.category === 'typo' && f.tag === name)

test('a typo within the usual limits keeps its usual level', () => {
  const tags = [tag('Brooklyn', 40), ...using('Brooklyn', 5), tag('Brooklyin', 1)]
  assert.equal(typo(tags, 'brooklyin')?.confidence, 'high')
})

test('one limit stretched lists the typo as less certain, and says which', () => {
  const onMore = [tag('Brooklyn', 60), ...using('Brooklyn', 5), tag('Brooklyin', 5)]
  assert.equal(typo(onMore, 'brooklyin')?.confidence, 'low')
  assert.match(typo(onMore, 'brooklyin')?.evidence ?? '', /less certain, because it is on 5 photos/)
  const smallTarget = [tag('Brooklyn', 9), ...using('Brooklyn', 5), tag('Brooklyin', 1)]
  assert.match(typo(smallTarget, 'brooklyin')?.evidence ?? '', /the other spelling is on only 9 photos/)
  const fewTags = [tag('Brooklyn', 40), ...using('Brooklyn', 1), tag('Brooklyin', 1)]
  assert.match(typo(fewTags, 'brooklyin')?.evidence ?? '', /the other word is in only 2 of your tags/)
  const repeated = [tag('Brooklyn', 40), ...using('Brooklyn', 5), ...using('Brooklyin', 3), tag('Brooklyin', 1)]
  assert.match(typo(repeated, 'brooklyin')?.evidence ?? '', /the odd word is in 4 of your tags/)
})

test('two limits stretched at once is not listed, and nor is a tag on many photos whose usual spelling isn\'t 8 times as common', () => {
  assert.equal(typo([tag('Brooklyn', 9), ...using('Brooklyn', 1), tag('Brooklyin', 1)], 'brooklyin'), undefined)
  assert.equal(typo([tag('Brooklyn', 50), ...using('Brooklyn', 5), tag('Brooklyin', 7)], 'brooklyin'), undefined)   // 3.36 (#591): any number of photos, if 8 times as common
})

test('a run-on you have also typed with a space is left alone', () => {
  const parts = [tag('baseball', 50), tag('stadium', 50)]
  const runon = (t: Tag): boolean => detectFindings([...parts, t]).some(f => f.category === 'runon')
  assert.equal(runon(tag('baseballstadium', 2)), true)
  assert.equal(runon(tag('baseballstadium', 2, ['baseballstadium', 'Baseball stadium'])), false)
})

test('a spaced run-on you already planned or marked fine stays listed', () => {
  const tags = [tag('baseball', 50), tag('stadium', 50), tag('baseballstadium', 2, ['baseballstadium', 'Baseball stadium'])]
  assert.equal(detectFindings(tags, [], new Set(['baseballstadium'])).some(f => f.category === 'runon'), true)
})

test('a mostly capitalized long name comes last among sentence tags, a pasted sentence does not', () => {
  const name = 'National Museum of the American Indian George Gustav Heye Center Lower Manhattan New York'
  const sentence = 'the park served as a zone for prostitution and drug trafficking for a great many long years'
  assert.equal(looksLikeName(name), true); assert.equal(looksLikeName(sentence), false)
  const found = detectFindings([tag(name, 3), tag(sentence, 1)]).filter(f => f.category === 'sentence')
  assert.deepEqual(found.map(f => f.confidence), ['medium', 'low'])
  assert.equal(found[1].display, name)
})

test('Possessive on its own is off unless you turn it on', () => {
  assert.equal(ruleState(undefined, 'tags:possessive'), 'off')
  assert.equal(ruleState({ 'tags:possessive': 'optional' }, 'tags:possessive'), 'optional')
})

// ---- "This one is fine" covers the accent twin
before(() => {
  openDatabase('tuning@N00')
  const db = getDb()!
  libraryTables(db)
  addTag(db, 'Kyoto', Array.from({ length: 5 }, (_, i) => `k${i}`))
  const put = (name: string, display: string): void => {
    const r = db.prepare('INSERT INTO tag_names (name, display, photo_count) VALUES (?, ?, 1)').run(name, display)
    db.prepare("INSERT INTO tag_photo (photo_id, tag_id) VALUES ('x', ?)").run(r.lastInsertRowid)
  }
  put('manju123', '#manju123'); put('mánju123', '#mánju123')
  db.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', '1')").run()
})
const list = (status: 'open' | 'fine'): string[] => auditList({ category: 'junk', status, offset: 0, limit: 50 } as Parameters<typeof auditList>[0]).rows.map(r => r.tag).sort()
const rescan = (n: number): void => { getDb()!.prepare("INSERT OR REPLACE INTO tag_index_meta (key, value) VALUES ('last_scan_at', ?)").run(String(n)) }

test('marking a tag fine covers its accent twin on the same check, now and after a scan, and undo brings both back', () => {
  assert.deepEqual(list('open'), ['manju123', 'mánju123'])
  assert.deepEqual(auditSet({ tag: 'manju123', category: 'junk', status: 'fine' }).map(t => t.tag), ['mánju123'])
  assert.deepEqual(list('fine'), ['manju123', 'mánju123'])
  rescan(2)
  assert.deepEqual(list('fine'), ['manju123', 'mánju123'])
  // Undo from the twin, which has no mark of its own
  assert.deepEqual(auditSet({ tag: 'mánju123', category: 'junk', status: 'open' }).map(t => t.tag), ['manju123'])
  assert.deepEqual(list('open'), ['manju123', 'mánju123'])
  rescan(3)
  assert.deepEqual(list('open'), ['manju123', 'mánju123'])
})

test('Possible typos skips tags that differ only in accents, also on a capital letter that Flickr keeps as it is (#340)', () => {
  // Flickr lowercases only A to Z, so "École Militaire" is stored as "Écolemilitaire": the capital É must count as the same letter as e
  const flickrName = (display: string): string => display.replace(/[^\p{L}\p{N}]/gu, '').replace(/[A-Z]/g, c => c.toLowerCase())
  const t = (display: string, count: number): Tag => ({ id: ++id, name: flickrName(display), display, count, raws: [display] })
  const filler = ['Ecole Normale', 'Ecole Polytechnique', 'Ecole du Louvre', 'Ecole Centrale', 'Ecole Alsacienne', 'Etoile du Nord', 'Etoile Rouge', 'Etoile Filante', 'Etoile Polaire', 'Etoile Noire'].map(d => t(d, 3))
  const tags = [t('École Militaire', 1), t('Ecole Militaire', 12), t("Place de l'Étoile", 1), t("Place de l'Etoile", 47), ...filler]
  assert.equal(typo(tags, 'Écolemilitaire'), undefined)
  assert.equal(typo(tags, 'placedelÉtoile'), undefined)
})

test('Possible typos leaves out a rare tag whose photos all carry the tag it looks like a slip for: a second spelling typed on purpose (3.30)', async () => {
  const { memoryDb, libraryTables, addTag } = await import('./helpers')
  const { dropBothTagged } = await import('../src/main/tagAudit')
  const db = memoryDb(); libraryTables(db)
  const ebisu = addTag(db, 'Ebisu', ['p1', 'p2', 'p3']), yebisu = addTag(db, 'Yebisu', ['p1'])          // Yebisu only where Ebisu is too
  const paris = addTag(db, 'Paris', ['q1', 'q2', 'q3']), pairis = addTag(db, 'Pairis', ['q9'])          // a real slip: not on a Paris photo
  const records = [{ id: ebisu, name: 'ebisu' }, { id: yebisu, name: 'yebisu' }, { id: paris, name: 'paris' }, { id: pairis, name: 'pairis' }]
  const drafts = [{ category: 'typo' as const, tag: 'yebisu', twin: 'ebisu' }, { category: 'typo' as const, tag: 'pairis', twin: 'paris' }]
  assert.deepEqual(dropBothTagged(db, drafts, records).map(d => d.tag), ['pairis'])
})

test('a typo word the Mac knows in one of your spelling languages stays listed as Less certain, with why; a run-together real word is left out (#406)', async () => {
  const { withSpelling, languageName } = await import('../src/main/tagAudit')
  assert.equal(languageName('it'), 'Italian')
  const known = new Map([['stadio', { lang: 'it', name: false }], ['aragon', { lang: 'en', name: true }], ['lungotevere', { lang: 'it', name: false }]])
  const out = withSpelling([
    { category: 'typo' as const, word: 'stadio', confidence: 'high' as const, evidence: 'stadio is in only 1 of your tags' },
    { category: 'typo' as const, word: 'aragon', confidence: 'medium' as const, evidence: 'aragon is in only 1 of your tags' },
    { category: 'runon' as const, word: 'lungotevere', confidence: 'high' as const, evidence: '2 popular tags run together' },
    { category: 'typo' as const, word: 'pairis', confidence: 'high' as const, evidence: 'pairis is in only 1 of your tags' }
  ], known)
  assert.deepEqual(out.map(f => [f.word, f.confidence]), [['stadio', 'low'], ['aragon', 'low'], ['pairis', 'high']])
  assert.match(out[0].evidence, /less certain, because stadio is a word in Italian$/)
  assert.match(out[1].evidence, /less certain, because aragon looks like a name$/)
})

test('one spelling-languages setting: English always in, asked in that order, and Misspelled title asks again when it changes (#406)', () => {
  const spell = readFileSync('src/main/spellChecker.ts', 'utf8'), titles = readFileSync('src/main/titleSpelling.ts', 'utf8')
  assert.match(spell, /return \['en', \.\.\.list\.filter\(l => l !== 'en'\)\]/)
  assert.match(spell, /child\.stdin\.end\(\[languages\.join\(','\), \.\.\.words\]\.join/)
  assert.match(titles, /db\.prepare\('DELETE FROM title_spelling_word'\)\.run\(\)/, 'answers for other languages are asked again')
  const tune = readFileSync('src/renderer/components/TuneChecks.tsx', 'utf8')
  assert.match(tune, /\(r\.id === 'photos:titleSpelling' \|\| r\.id === 'tags:typo' \|\| r\.id === 'tags:runon'\) && <SpellingLanguages \/>/)
})

test('a tag with a word Misspelled title flags is a Possible typo too, with the same fix; marking it fine accepts the word in titles (#483)', async () => {
  const { titleTypoTags } = await import('../src/main/tagAudit')
  const records = [
    { name: 'cemeteriosãopaulo', display: 'Cemeterio São Paulo', count: 9, raws: ['Cemeterio São Paulo'] },
    { name: 'cemeterio', display: 'Cemeterio', count: 6, raws: ['Cemeterio'] },
    { name: 'paris', display: 'Paris', count: 50, raws: ['Paris'] }
  ]
  const words = [{ key: 'cemeterio', word: 'Cemeterio', suggestion: 'Cementerio', photos: 9, used: 99, inTags: [{ word: 'cemitério', photos: 67 }] }]
  const out = titleTypoTags(records, [{ category: 'typo', tag: 'cemeterio' }], words)   // "Cemeterio" alone is already a typo finding: not listed twice
  assert.deepEqual(out.map(d => [d.tag, d.replacement, d.fromTitles]), [['cemeteriosãopaulo', 'Cementerio São Paulo', 'cemeterio']])
  assert.match(out[0].evidence, /^Cemeterio is flagged in your titles too: it is in the titles of 9 photos, and Cementerio in 99\. Your tags also use cemitério \(67 photos\)$/, 'the Portuguese spelling your tags use is named')
  assert.deepEqual(titleTypoTags(records, [], []), [], 'nothing flagged in titles, nothing added')
  const audit = readFileSync('src/main/tagAudit.ts', 'utf8')
  assert.match(audit, /if \(req\.status === 'fine' && finding\.fromTitles\) \{[^\n]*\n    try \{ acceptTitleWord\(db, finding\.fromTitles\); db\.prepare\('INSERT OR REPLACE INTO tag_index_meta \(key, value\) VALUES \(\?, \?\)'\)\.run\(titleOkKey\(req\.tag\), finding\.fromTitles\)/)
  assert.match(audit, /if \(req\.status === 'open' && req\.category === 'typo'\) \{[\s\S]{0,400}unacceptTitleWord\(db, word\)[\s\S]{0,200}const findings = currentFindings\(db\)/, 'Undo takes the title word back before the row is looked up, so the row comes back (review fix)')
  const titles = readFileSync('src/main/titleSpelling.ts', 'utf8')
  assert.match(titles, /const words = \[\.\.\.s\.flagged\.values\(\)\]\.filter\(f => !ok\.has\(f\.key\)\)/, 'a word accepted in titles is not offered to the tag check')
  assert.match(titles, /Your tags also use \$\{rest\.map\(t => `“\$\{t\.word\}” \(\$\{photosOf\(t\.photos\)\}\)`\)\.join\(' and '\)\}\./, 'a title fix names a spelling your tags use (Cemitério)')
})

test('names stuck together looks at words of 6 or more letters, so ParkNYC is found; the parts still need 20 photos each (#454)', () => {
  const tags = [tag('Park', 40), tag('NYC', 60), tag('Flushing Meadow ParkNYC', 1)]
  assert.ok(detectFindings(tags).some(f => f.category === 'glued' && f.display === 'Flushing Meadow ParkNYC'))
  const few = [tag('Park', 12), tag('NYC', 60), tag('Flushing Meadow ParkNYC', 1)]
  assert.equal(detectFindings(few).some(f => f.category === 'glued'), false, 'a part on fewer than 20 photos: left alone, as before')
  assert.match(readFileSync('src/shared/cleanupRules.ts', 'utf8'), /one word in it is 6 or more letters/)
})

test('Several tags in one: a pasted list of your own tags, or two spellings joined by a comma; names are left alone (#496)', async () => {
  const { memoryDb, libraryTables, addTag } = await import('./helpers')
  const { detectSeveral } = await import('../src/main/tagAudit')
  const db = memoryDb(); libraryTables(db)
  const recs: Tag[] = []
  const put = (display: string, photos: string[]): void => {
    const tid = addTag(db, display, photos)
    recs.push({ id: tid, name: display.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''), display, count: photos.length, raws: [display] })
  }
  const shared = Array.from({ length: 12 }, (_, i) => `s${i}`)
  for (const w of ['streetart', 'graffiti', 'brooklyn', 'statue', 'sculpture', 'apollo']) put(w, shared)
  put('park', shared); put('avenue', shared); put('Park Avenue', shared.slice(0, 3)); put('church', shared)
  put('Ecole Militaire', shared); put('École Militaire', ['e1'])
  put('John F. Kennedy', shared); put('Jr.', ['j1', 'j2'])
  put('streetart graffiti brooklyn', ['x1'])                 // a list: flagged
  put('apollo statue sculpture apollo', ['x2'])              // repeats a word: flagged
  put('park avenue church', ['x3'])                          // "park avenue" is already a tag: a name, left alone
  put('statue of apollo sculpture', ['x4'])                  // a joining word: a name, left alone
  put('Ecole Militaire,École Militaire', ['x5'])              // two spellings joined by a comma: flagged
  put('John F. Kennedy, Jr.', ['x6'])                        // a comma inside a name: left alone
  const found = detectSeveral(db, recs)
  assert.deepEqual(found.map(f => f.display).sort(), ['Ecole Militaire,École Militaire', 'apollo statue sculpture apollo', 'streetart graffiti brooklyn'])
  assert.equal(found.find(f => f.display === 'streetart graffiti brooklyn')!.replacement, 'streetart, graffiti, brooklyn')
  assert.equal(found.find(f => f.display.startsWith('apollo'))!.replacement, 'apollo, statue, sculpture', 'a repeated word is kept once')
  assert.equal(found.find(f => f.display.startsWith('Ecole'))!.confidence, 'high')
})

test('"This one is fine" reasons: one wording on every check, at most four, the pair named on Possible typos, and "later" puts the row in your plan (#495)', async () => {
  const { fineReasonsFor, LATER_REASONS, PAIR_REASON, CLEANUP_RULES } = await import('../src/shared/cleanupRules')
  for (const r of CLEANUP_RULES) {
    const reasons = fineReasonsFor(r.id)
    assert.ok(reasons.length <= 4, `${r.id}: at most four`)
    for (const x of reasons) {
      assert.ok(!x.includes(':'), `${r.id}: no colon in "${x}" (the saved line has one already)`)
      assert.ok(!/^(It is|I will|I do not)\b/.test(x), `${r.id}: "${x}" reads stiffly; use It's, I'll, I don't`)
    }
  }
  assert.deepEqual(fineReasonsFor('tags:typo'), ['A real word', 'A word in another language', 'A name of a person, place or business', PAIR_REASON])
  assert.ok(fineReasonsFor('tags:numbers').includes('A year (before 1900)'))
  assert.ok(fineReasonsFor('photos:descTags').includes('A list of names'))
  assert.ok(LATER_REASONS.has("I'll shorten it later") && !LATER_REASONS.has("I'll use it again"), "a tag used once that you'll use again has nothing to fix, so it is marked fine, not planned")
  const host = readFileSync('src/renderer/components/FineReasonHost.tsx', 'utf8')
  assert.match(host, /r === PAIR_REASON && ask\.pair \? `I use \$\{ask\.pair\[0\]\} and \$\{ask\.pair\[1\]\} on purpose` : r/)
  assert.match(host, /if \(later\) \{ ask\.later\?\.\(\)/)
  const audit = readFileSync('src/renderer/components/AuditPanel.tsx', 'utf8')
  assert.match(audit, /pair: \[f\.display, f\.replacement\] as \[string, string\]/)
  assert.match(audit, /later: \(\) => void change\(f, 'plan'\)/)
})


test('when your tags use a spelling more than your titles use theirs, that spelling is suggested and the titles\' one is still named (UAT 3.30)', async () => {
  const { bestSpelling } = await import('../src/main/titleSpelling')
  const { titleTypoTags } = await import('../src/main/tagAudit')
  // Horrison Square: Morrison is in 128 titles, but the tags say Harrison on 393 photos
  assert.deepEqual(bestSpelling([{ word: 'Harrison', photos: 393 }], { suggestion: 'Morrison', used: 128 }), { suggestion: 'Harrison', fromTags: { photos: 393, titleWord: 'Morrison', titleUsed: 128 } })
  // Cemeterio: Cementerio in 469 titles beats cemitério on 67 tagged photos, so the titles' spelling stays
  assert.deepEqual(bestSpelling([{ word: 'cemitério', photos: 67 }], { suggestion: 'Cementerio', used: 469 }), { suggestion: 'Cementerio' })
  assert.deepEqual(bestSpelling([], { suggestion: 'Stars', used: 70 }), { suggestion: 'Stars' })
  const out = titleTypoTags([{ name: 'horrisonsquare', display: 'Horrison Square', count: 1, raws: [] }], [],
    [{ key: 'horrison', word: 'Horrison', suggestion: 'Harrison', photos: 1, used: 128, inTags: [], fromTags: { photos: 393, titleWord: 'Morrison', titleUsed: 128 } }])
  assert.equal(out[0].replacement, 'Harrison Square')
  assert.equal(out[0].evidence, 'Horrison is flagged in your titles too: it is in the titles of 1 photo, and your tags use Harrison on 393 photos (Morrison is in 128 titles)')
  const why = readFileSync('src/main/titleSpelling.ts', 'utf8')
  assert.match(why, /your tags use “\$\{pick\.suggestion\}” on \$\{photosOf\(pick\.fromTags\.photos\)\}, or “\$\{pick\.fromTags\.titleWord\}” is in \$\{count\(pick\.fromTags\.titleUsed\)\} of your titles/, 'the Why line names both spellings')
})

test('#567: a Roman numeral written in capitals is not a typo, nor offered as a fix; everyday words that look like numerals are still checked', () => {
  const arr = [tag('IIIe arrondissement', 40), ...using('IIIe', 5), ...using('arrondissement', 5), tag('XIIIe arrondissement', 1)]
  assert.equal(typo(arr, 'xiiiearrondissement'), undefined, 'XIIIe is the 13th, not a slip for the 3rd')
  const back = [tag('XIVe arrondissement', 40), ...using('XIVe', 5), ...using('arrondissement', 5), tag('XIVa arrondissement', 1)]
  assert.equal(typo(back, 'xivaarrondissement'), undefined, 'a capital Roman numeral is never suggested as the fix')
  const mix = [tag('Remixes', 40), ...using('Remixes', 5), tag('Remxies', 1)]
  assert.ok(typo(mix, 'remxies'), 'ordinary words are still checked')
  const de = [tag('Musee de Brooklyn', 40), ...using('Musee', 5), ...using('Brooklyn', 5), tag('Musee de Brooklin', 1)]
  assert.ok(typo(de, 'museedebrooklin'), 'a lowercase "de" is not a Roman numeral')
})

test('#304: a pair of tags used together both ways is suggested on its own; a broader place still needs a second clue', async () => {
  const { detectMissingTags } = await import('../src/main/missingTags')
  const db = (await import('./helpers')).memoryDb()
  const ids = (p: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`)
  // 60 photos with both NY and New York, one with NY only; 60 with Paris and France, 40 more with France only, and one Paris photo without France
  addTag(db, 'NY', [...ids('n', 60), 'nOnly'])
  addTag(db, 'New York', ids('n', 60))
  addTag(db, 'Paris', [...ids('p', 60), 'pOnly'])
  addTag(db, 'France', [...ids('p', 60), ...ids('f', 40)])
  const r = detectMissingTags(db)
  assert.deepEqual(r.photoIds.get('newyork'), ['nOnly'], 'NY without New York: the missing partner is suggested')
  assert.equal(r.photoIds.get('france'), undefined, 'France on a Paris photo needs a second clue')
  assert.equal(r.drafts.find(d => d.tag === 'newyork')?.clues[0]?.key, 'pair')
})

test('#391: a word typed with two capitals at the start is listed, beside a normal spelling or when the word is real; it leaves Typed more than one way', () => {
  const slip = detectFindings([tag('Pearl Harbor', 40, ['Pearl Harbor', 'Pearl HArbor'])]).filter(f => f.tag === 'pearlharbor').map(f => [f.category, f.display, f.replacement, f.confidence])
  assert.deepEqual(slip, [['twocaps', 'Pearl HArbor', 'Pearl Harbor', 'high']])
  const lower = detectFindings([tag('Pearl Harbor', 40, ['Pearl HArbor', 'pearl harbor', 'PEARL HARBOR'])]).find(f => f.category === 'twocaps')
  assert.equal(lower?.replacement, 'Pearl Harbor', 'the corrected word, not the lowercase or all-capitals spelling (Tess D1)')
  assert.equal(detectFindings([tag('Ground ZEro', 3)]).find(f => f.category === 'twocaps')?.replacement, 'Ground Zero', 'only spelling, a real word')
  assert.equal(detectFindings([tag('DCist', 3)]).find(f => f.category === 'twocaps'), undefined, 'not a dictionary word and no other spelling: a name')
  assert.equal(detectFindings([tag('NYC Subway', 3), tag('McDonald', 3)]).find(f => f.category === 'twocaps'), undefined, 'all capitals and a capital in the middle are left alone')
  assert.match(readFileSync('src/renderer/components/AuditPanel.tsx', 'utf8'), /f\.category === 'twocaps' && f\.count > CAPS_EDIT_MAX \? <button[^>]*disabled/)
})
