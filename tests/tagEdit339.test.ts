import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 3.39 Adding Tags
const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8')

test('the edit that is running or paused is never queued behind itself, and limited edits only match limited ones (#663, #681)', async () => {
  const main = src('main/tagEdit.ts')
  assert.match(main, /if \(now && \(busy \|\| paused\) && !now\.kind && kindOf\(a\) === '' && !a\.onlyPhotoId && !a\.oddTag && sameList\(now\.from, a\.from\) && sameList\(now\.to, a\.to\)\) return \{ ok: false, message: RUNNING_SAME \}/)
  assert.match(main, /\.\.\.\(a\.oddTag \? \{ limited: true \} : \{\}\)/, 'queue rows say whether they are limited to counted photos')
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /queue\?\.waiting\.find\(w => w\.kind === '' && !!w\.limited === !!limit && sameEdit\(w\.from, w\.to\)\)/)
  assert.match(card, /This edit is running now\. There's nothing more to do here\./)
  const { RUNNING_SAME } = await import('../src/main/tagEdit')
  assert.equal(RUNNING_SAME, 'This edit is running now. There’s nothing more to do here.')
})

test('quitting mid-edit finishes the photo in hand and pauses first, with its own words for an Undo (#680)', async () => {
  const idx = src('main/index.ts')
  assert.match(idx, /const quitAfterPause = async \(\): Promise<void> => \{\s*try \{ await pauseTagEditForQuit\(\) \}/)
  assert.match(idx, /if \(r\.response !== 1\) return\s*void quitAfterPause\(\)/)
  assert.match(idx, /await quitAfterPause\(\)   \/\/ a tag edit running at the same time pauses too/)
  assert.match(idx, /Tags are being put back \(/)
  const main = src('main/tagEdit.ts')
  assert.match(main, /export const pauseTagEditForQuit = \(\): Promise<void> => pauseTagEditForSignOut\(QUIT_PAUSED_MESSAGE, 15_000, QUIT_UNDO_MESSAGE\)/)
})

test('quitting during an Undo says to press Undo this edit, never Resume, which a stopped Undo doesn\'t have (3.39 code review)', async () => {
  const main = src('main/tagEdit.ts')
  const { QUIT_UNDO_MESSAGE, QUIT_PAUSED_MESSAGE } = await import('../src/main/tagEdit')
  assert.match(QUIT_UNDO_MESSAGE, /Press Undo this edit/)
  assert.doesNotMatch(QUIT_UNDO_MESSAGE, /Resume/)
  assert.match(QUIT_PAUSED_MESSAGE, /Press Resume/)
  // the message follows what was running before the pause: an Undo, or the edit itself
  assert.match(main, /const was = dbStore\.getRun\(going\.runId\)\?\.state \?\? ''/)
  assert.match(main, /dbStore\.setState\(going\.runId, next, was === 'undoing' \? undoMessage : message\)/)
})

test('Add tags reads the rest of No tags when it gets to the end of what is loaded, and counts the whole list (3.39 code review)', async () => {
  const { nextPhotos } = await import('../src/renderer/components/AddTagsCard')
  const ph = (id: string) => ({ photoId: id, title: '', thumbUrl: '', status: 'open' }) as never
  assert.deepEqual(nextPhotos([ph('1'), ph('2')], [ph('2'), ph('3'), ph('4')]).map((p: { photoId: string }) => p.photoId), ['3', '4'], 'rows it already has are skipped')
  const card = src('renderer/components/AddTagsCard.tsx')
  assert.match(card, /if \(!more\) \{ setEnd\(true\); return \}/)
  assert.match(card, /if \(fresh\.length\) \{ setPhotos\(\[\.\.\.photos, \.\.\.fresh\]\); setAt\(at \+ 1\) \} else setEnd\(true\)/)
  assert.match(card, /const of = Math\.max\(photos\.length, total \?\? 0, at \+ 1\)/)
  const panel = src('renderer/components/HealthPanel.tsx')
  assert.match(panel, /<AddTagsCard photos=\{addTags\.list\} start=\{addTags\.at\} total=\{addTags\.total\} more=\{moreForAddTags\}/)
  assert.match(panel, /for \(let offset = Math\.max\(0, rowsRef\.current\.length - Object\.keys\(addedRef\.current\)\.length\); ; offset \+= PAGE\)/)
  assert.match(panel, /if \(fresh\.length \|\| page\.rows\.length < PAGE \|\| offset \+ PAGE >= page\.total\) return fresh/, 'pages of photos it already has are read past')
})

test('Albums and Backup keep what is loaded when you go back to Lists from Summary, past the first page too (#679, 3.39 code review)', () => {
  for (const f of ['AlbumsPanel', 'BackupPanel']) {
    const s = src(`renderer/components/${f}.tsx`)
    assert.match(s, /if \(listsFor\.current\?\.load === loadRows && listsFor\.current\.refreshKey === refreshKey\) return/, f)
  }
  assert.match(src('renderer/components/AlbumsPanel.tsx'), /if \(section === 'lists'\) void loadRows\(0\); else listsFor\.current = null/, 'a plan change while Summary shows is read on the way back')
})

test('focus stays inside a dialog when the focused button goes away (#664)', () => {
  const d = src('renderer/ui/Dialog.tsx')
  assert.match(d, /el\.addEventListener\('focusout', onOut\)/)
  assert.match(d, /if \(card\.current && document\.activeElement === document\.body\) card\.current\.focus\(\)/)
})

test('opened from the top bar for edits that could not start, the screen shows only those (#665)', () => {
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /const onlyStuck = activity && finished && !p\.unseen && \(p\.waiting \?\? 0\) === 0 && \(queue\?\.dropped\.length \?\? 0\) > 0/)
  assert.match(card, /'A queued edit couldn’t start\. The reason is below\.'/)
})

test('no screen text calls the top-bar button "the pill", and finished lines say what changed, not "N of M" (#666)', async () => {
  for (const f of ['renderer/components/EditTagCard.tsx', 'renderer/components/PhotoTagsCard.tsx']) {
    const text = src(f).split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n')
    assert.doesNotMatch(text, /['`][^'`\n]*\bpill\b[^'`\n]*['`]/, `${f} still says "pill" in screen text`)
  }
  const { watchedLine } = await import('../src/renderer/components/EditTagCard')
  assert.equal(watchedLine({ runId: 1, state: 'done', message: '', total: 173, done: 173, changed: 163, skipped: 10, tooMany: 0, failed: 0, undone: 0, label: 'A → B' } as never), 'A → B · 163 photos changed, 10 photos already right')
})

test('a Health Check row whose fix is waiting in the queue says Queued (#669)', () => {
  const panel = src('renderer/components/AuditPanel.tsx')
  assert.match(panel, /q\.waiting\.filter\(w => w\.kind === ''\)\.flatMap\(w => \(w\.to\.some\(t => w\.from\.includes\(t\)\) \? \[\.\.\.w\.from, \.\.\.w\.to\] : w\.from\)\.map\(cleanTag\)\)/)
  assert.match(panel, /\{queued\.has\(cleanTag\(f\.display\)\) && <span style=\{styles\.queuedLabel\} title="This fix is in the tag-edit queue\. It runs by itself when its turn comes\.">Queued<\/span>\}/)
})

test('a counted spelling no photo has leaves every counted list, not only Odd characters (Vice PResident stayed on Two capitals)', () => {
  const audit = src('main/tagAudit.ts')
  assert.match(audit, /if \(!COUNTED\.has\(f\.category\)\) return true   \/\/ Odd characters, Two capitals and One-word 's alike/)
})

test('Add tag starts from the finding in the main process; nothing ticked is nothing done, never "all" (#412, #684, Vera W1)', () => {
  const main = src('main/tagEdit.ts')
  assert.match(main, /ipcMain\.handle\('tagEdit:startAdd'[\s\S]{0,700}const target = addTarget\(findingTag, category\)[\s\S]{0,300}const mine = inLibrary\(ids\.filter\(id => allowed\.has\(id\)\)\)/)
  assert.match(main, /if \(a\.add\) \{ const ids = a\.photoIds \? inLibrary\(a\.photoIds\) : \[\]/)
  assert.match(main, /ipcMain\.handle\('tagEdit:startAddOnPhotos'[\s\S]{0,1400}const mine = inLibrary\(ids\)/)
  const audit = src('main/tagAudit.ts')
  assert.match(audit, /export function addTarget\(tag: string, category: AuditCategory\)/)
  const panel = src('renderer/components/AuditPanel.tsx')
  assert.match(panel, /`Add "\$\{f\.display\}" to \$\{pickedCount\.toLocaleString\(\)\} photo\$\{pickedCount === 1 \? '' : 's'\}…`/, 'the row button adds from FlickrFetch')
  assert.match(panel, /button: "Open in Flickr's organizer"/, 'the organizer is under Open')
})

test('the tag menu says Remove for one photo, and offers Remove this tag from some photos… on the Tags screen (#655)', () => {
  const menu = src('renderer/components/TagMenu.tsx')
  assert.match(menu, /label: 'Remove this tag from some photos…', onClick: onRemoveSome/)
  assert.match(src('renderer/pages/MainPage.tsx'), /if \(select\) \{ setPhotostreamSelectMode\(true\); setRemoveHint\(tags\[0\] \?\? null\) \}/)
})

test('a tag is never shown by a stray-quote leftover spelling like Church” or “park when it has another spelling (3.39, Dana)', async () => {
  const { pickDisplay } = await import('../src/main/tagIndex')
  assert.equal(pickDisplay(['church', 'Church”']), 'church')
  assert.equal(pickDisplay(['“park', 'park']), 'park')
  assert.equal(pickDisplay(['“Central Park”', 'central park', 'Central Park']), 'Central Park')
  assert.equal(pickDisplay(['Ladies’', 'ladies’']), 'Ladies’', 'an apostrophe at the end is not a stray quote')
  assert.equal(pickDisplay(['Church”']), 'Church”', 'with nothing else to show, it still shows')
})

test('a title that names its area suggests that tag on its own when most of the place\'s photos have it, ignoring accents and punctuation (#370)', async () => {
  const { memoryDb, addTag, addPhotos } = await import('./helpers')
  const { detectMissingTags } = await import('../src/main/missingTags')
  const db = memoryDb()
  const ids = Array.from({ length: 10 }, (_, i) => `b${i}`)
  addPhotos(db, ids.map(id => ({ id, title: `NYC - Hells Kitchen: Theater ${id}` })))
  addTag(db, "Hell's Kitchen", ids.slice(0, 6))           // on 6 of the 10: the other 4 get it
  addTag(db, 'NYC', ids)
  const r = detectMissingTags(db)
  assert.deepEqual([...(r.photoIds.get('hellskitchen') ?? [])].sort(), ['b6', 'b7', 'b8', 'b9'])
  const d = r.drafts.find(x => x.tag === 'hellskitchen')
  assert.ok(d?.clues.some(c => c.key === 'titleArea' && c.n === 4))
  const db2 = memoryDb()
  addPhotos(db2, ids.map(id => ({ id, title: `NYC - Hells Kitchen: Theater ${id}` })))
  addTag(db2, "Hell's Kitchen", ids.slice(0, 4))          // under half: not on its own
  assert.equal(detectMissingTags(db2).photoIds.get('hellskitchen'), undefined)
})

test('a title place that is itself one of your tags is a clue (#603)', () => {
  const ms = src('main/missingTags.ts')
  assert.match(ms, /for \(const sg of segs\) for \(const t of byFold\.get\(fold\(sg\)\) \?\? \[\]\) if \(!has\(pid, t\)\) mark\(pid, t, SIGNAL\.title\)/)
})

test('Two capitals rows mark the slipped capitals and leave all-capital words alone (#661)', async () => {
  const { twoCapsParts, twoCapsHint } = await import('../src/shared/oddTags')
  assert.deepEqual(twoCapsParts('A&A Scottish RIte'), ['A&A Scottish ', 'RI', 'te'])
  assert.deepEqual(twoCapsParts('Vice PResident'), ['Vice ', 'PR', 'esident'])
  assert.deepEqual(twoCapsParts('NYC Midtown'), ['NYC Midtown'])
  assert.equal(twoCapsHint('A&A Scottish RIte'), 'RI: two capitals at the start')
  assert.match(src('renderer/components/AuditPanel.tsx'), /inWord: \{ background: 'var\(--ff-warning-bg\)', color: 'inherit', fontWeight: 700/, 'no side padding inside a word (Clara D9)')
  assert.match(src('renderer/components/AuditPanel.tsx'), /category === 'twocaps' \? <TwoCapsName text=\{f\.display\} \/>/)
})

test('Add tags walks No tags one photo at a time, adding with addTags only, several tags at once on one photo (#145)', async () => {
  const health = src('renderer/components/HealthPanel.tsx')
  assert.match(health, /tagsList && !added\[p\.photoId\] \? <button style=\{doThisBtn\}[^\n]*>Add tags…<\/button>/)
  const card = src('renderer/components/AddTagsCard.tsx')
  assert.match(card, /window\.flickrAPI\.startAddTagOnPhotos\(adding, \[p\.photoId\], true\)/)
  assert.match(card, /e\.key === 'Enter' && e\.metaKey/, '⌘Return saves; Return stays for adding a tag')
  assert.match(card, /Your tags for this photo aren’t saved\./)
  const main = src('main/tagEdit.ts')
  assert.match(main, /tags\.length > 1 && ids\.length > 1/, 'several tags only on one photo')
  assert.match(src('shared/cleanupRules.ts'), /Press Add tags… to tag them here/)
})

test('neighbors\' tags come from the nearest tagged photos taken before and after, without machine tags (#145)', async () => {
  const { memoryDb, addTag, addPhotos } = await import('./helpers')
  const db = memoryDb()
  addPhotos(db, [{ id: '1', taken: '2020-01-01 10:00:00' }, { id: '2', taken: '2020-01-01 10:05:00' }, { id: '3', taken: '2020-01-01 10:06:00' }, { id: '4', taken: '2020-01-01 10:09:00' }])
  addTag(db, 'Harbor', ['1', '4']); addTag(db, 'geo:lat=1', ['1'])
  const { setDbForTest, neighborTags } = await import('../src/main/tagEdit') as unknown as { setDbForTest?: (d: unknown) => void; neighborTags: (id: string) => { before: { photoId: string; tags: string[] } | null; after: { photoId: string } | null } }
  if (!setDbForTest) { assert.match(src('main/tagEdit.ts'), /AND EXISTS \(SELECT 1 FROM tag_photo tp WHERE tp\.photo_id = pm\.photo_id\)/); return }
  setDbForTest(db)
  const n = neighborTags('2')
  assert.equal(n.before?.photoId, '1'); assert.deepEqual(n.before?.tags, ['Harbor'])
  assert.equal(n.after?.photoId, '4', 'photo 3 has no tags, so it is skipped')
})

test('one add with several tags logs only the tags that went on, so Undo never takes off one the photo had (#145)', () => {
  const run = src('main/tagEditRun.ts')
  assert.match(run, /const landed = \(now: LiveTag\[\]\): string\[\] => missing\.filter\(t => has\(now, t\)\)/)
  assert.match(run, /const on = wanted\.filter\(t => has\(now, t\) && !before\.some\(b => b === t \|\| sameTag\(b, t\)\)\)/)
  assert.match(run, /after: \[\.\.\.before, \.\.\.on\]/)
})

test('a letter that lost its second half is garbled, and its fix is the guess that is one of your tags, never a plain copy (owner, 3.39)', async () => {
  const { hasLostHalf, lostHalfGuesses } = await import('../src/shared/garbled')
  const { oddReason } = await import('../src/shared/oddTags')
  assert.equal(hasLostHalf('Ãle-de-France'), true)
  assert.equal(hasLostHalf('SÃO PAULO'), false, 'capitals are real Portuguese')
  assert.equal(hasLostHalf('Musée national du Moyen Âge'), false)
  assert.ok(lostHalfGuesses('Ãle-de-France').includes('Île-de-France'))
  assert.equal(oddReason('Ãle-de-France'), 'garbled characters')
  const { detectFindings } = await import('../src/main/tagAudit')
  const rec = (id: number, display: string, count: number): { id: number; name: string; display: string; count: number; raws: string[] } => ({ id, name: display.toLowerCase().replace(/[-\s']/g, ''), display, count, raws: [display] })
  const found = detectFindings([rec(1, 'Ãle-de-France', 17), rec(2, 'Île-de-France', 1859), rec(3, 'Ile-de-France', 1834)] as never)
  const row = found.find(f => f.tag === 'ãledefrance' && f.category === 'junk')
  assert.equal(row?.replacement, 'Île-de-France')
  assert.equal(found.some(f => f.tag === 'ãledefrance' && f.category === 'notwin'), false, 'no "Ale-de-France" plain copy')
})

test('Clara 3.39 screenshot fixes: Add card shows up to 120, Return never sends, comma and dropped photos said first; walk photo sharp and plain; queued adds labeled; album row stays put', () => {
  const add = src('renderer/components/AddTagCard.tsx')
  assert.match(add, /first=\{ADD_SHOWN\}/)
  assert.match(src('renderer/components/PhotoStrip.tsx'), /export const ADD_SHOWN = 120/)
  assert.match(add, /if \(e\.key === 'Enter'\) \{ e\.preventDefault\(\); addBtn\.current\?\.focus\(\) \}/, 'Return moves to the button, never sends (D7)')
  assert.match(add, /One tag at a time\. A comma would become part of the tag\./)
  assert.match(add, /in your library list yet, so/)
  const walk = src('renderer/components/AddTagsCard.tsx')
  assert.match(walk, /_z\.jpg/)
  assert.doesNotMatch(walk, /disabled=\{!onOpen\}/, 'the photo is not a dimmed button (D1)')
  assert.match(walk, /aria-live="polite">\{`Photo \$\{at \+ 1\} of/, 'the next photo is spoken (D5)')
  assert.match(walk, /if \(askClose\) setAskClose\(false\)/, 'Esc with the question up means Keep editing (D3)')
  const panel = src('renderer/components/AuditPanel.tsx')
  assert.match(panel, /w\.kind === 'add'\)\.flatMap\(w => w\.to\.map\(cleanTag\)\)/)
  assert.match(panel, /queuedLabel: \{ \.\.\.chipLabel/)
  assert.match(src('renderer/components/HealthPanel.tsx'), /if \(at >= 0\) keep\(new Map\(keptRef\.current\)\.set\(p\.photoId, \{ row: p, at \}\)\)\n\s*await set\(true\)/)
  assert.match(src('renderer/ui/MoreMenu.tsx'), /whiteSpace: 'nowrap' \},   \/\/ one line each/)
})

test('Health Check keeps each list built while Summary shows, so going back to Lists keeps your place (#679)', () => {
  for (const f of ['AuditPanel', 'HealthPanel', 'AlbumsPanel', 'BackupPanel']) {
    const s = src(`renderer/components/${f}.tsx`)
    assert.doesNotMatch(s, /\{section === 'overview' \? \(/, `${f}: Summary must not replace the list`)
    assert.match(s, /<div style=\{section === 'overview' \? \{ display: 'none' \} : \{ display: 'contents' \}\}>/, f)
  }
})

test('the Add card takes a tag typed in quotes the way Flickr\'s box wants it, and still refuses a quote inside a tag (3.39 UAT)', async () => {
  const { unquoted } = await import('../src/renderer/components/AddTagCard')
  assert.equal(unquoted('"cog railway"'), 'cog railway')
  assert.equal(unquoted('  “cog railway”  '), 'cog railway')
  assert.equal(unquoted('cog railway'), 'cog railway')
  assert.equal(unquoted('say "hi" there'), 'say "hi" there', 'a quote inside the tag is left, and refused')
  const card = src('renderer/components/AddTagCard.tsx')
  assert.match(card, /const tag = givenTag \?\? unquoted\(typed\)/)
  assert.match(card, /\/,\/\.test\(tag\)/)
  assert.match(card, /tag\.includes\('"'\)/)
})

test('the opened Tags box starts inside the field, clear of the Tags label, with a plain border (#658)', () => {
  const box = src('renderer/ui/TagBox.tsx')
  assert.match(box, /opened: \{ position: 'absolute', top: 0, left: 0, right: 0,/)
  assert.match(box, /border: '1px solid var\(--ff-line-strong\)'/)
  assert.doesNotMatch(box, /left: -4/)
  assert.match(src('renderer/components/PhotoGridShared.tsx'), /tagsWord: \{[^}]*paddingRight: 6/)
})

// ---- Names you usually write another way (#691)
test('a name you seldom write one way is listed beside your usual way, counting only the photos without it (#691)', async () => {
  const { memoryDb, addTag } = await import('./helpers')
  const { detectNameVariants } = await import('../src/main/nameVariants')
  const ids = (p: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`)
  const db = memoryDb()
  addTag(db, 'Theater', [...ids('u', 40), 'b0', 'b1']); addTag(db, 'Theatre', [...ids('r', 3), 'b0', 'b1'])
  const { drafts, photoIds } = detectNameVariants(db)
  assert.equal(drafts.length, 1)
  assert.equal(drafts[0].category, 'variant')
  assert.equal(drafts[0].display, 'Theatre'); assert.equal(drafts[0].replacement, 'Theater')
  assert.equal(drafts[0].count, 3, 'only the photos that have the rare way alone')
  assert.deepEqual([...photoIds.get(drafts[0].tag)!].sort(), ['r0', 'r1', 'r2'])
  assert.match(drafts[0].evidence, /^your usual way, on 42 photos$/)
})

test('the other ways of writing a name: St. and Saint, & and "and", Mt., Ft., Historical (#691)', async () => {
  const { memoryDb, addTag } = await import('./helpers')
  const { detectNameVariants } = await import('../src/main/nameVariants')
  const ids = (p: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`)
  const db = memoryDb()
  addTag(db, 'St. George', ids('a', 30)); addTag(db, 'Saint George', ids('b', 2))
  addTag(db, 'Tiffany & Co', ids('c', 20)); addTag(db, 'tiffany and co.', ids('d', 1))
  addTag(db, 'Mount Hood', ids('e', 12)); addTag(db, 'Mt. Hood', ids('f', 1))
  addTag(db, 'Fort Lee', ids('g', 12)); addTag(db, 'Ft. Lee', ids('h', 1))
  addTag(db, 'Historic District', ids('i', 50)); addTag(db, 'Historical District', ids('j', 4))
  const got = detectNameVariants(db).drafts.map(d => `${d.display} -> ${d.replacement}`).sort()
  assert.deepEqual(got, ['Ft. Lee -> Fort Lee', 'Historical District -> Historic District', 'Mt. Hood -> Mount Hood', 'Saint George -> St. George', 'tiffany and co. -> Tiffany & Co'])
})

test('left alone: both ways usually typed together, a usual way on too few photos, a rare way not rare enough, and a leading "The" (#691)', async () => {
  const { memoryDb, addTag } = await import('./helpers')
  const { detectNameVariants, USUAL_MIN } = await import('../src/main/nameVariants')
  const ids = (p: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${p}${i}`)
  const db = memoryDb()
  addTag(db, 'Centre Pompidou', [...ids('k', 20)]); addTag(db, 'Center Pompidou', ids('k', 3))           // the rare way is always beside the usual one
  addTag(db, 'Shubert Theater', ids('m', USUAL_MIN - 1)); addTag(db, 'Shubert Theatre', ids('n', 1))     // too few photos to learn a habit
  addTag(db, 'Main St. Station', ids('o', 40)); addTag(db, 'Main Saint Station', ids('p', 15))             // more than a quarter: both are in use
  addTag(db, 'Kiss', ids('q', 50)); addTag(db, 'The Kiss', ids('s', 2))                                    // an artwork's name, not another way to write kiss
  assert.deepEqual(detectNameVariants(db).drafts, [])
})

test('Edit tag says when some photos already have the new tag and only lose the old one (#691, Clara 1.5)', async () => {
  const { previewReplace } = await import('../src/shared/tagEdit')
  const p = previewReplace([['theatre', 'theater', 'nyc'], ['theatre', 'nyc'], ['nyc']], ['Theatre'], ['Theater'], false)
  assert.equal(p.photos, 2); assert.equal(p.willChange, 2); assert.equal(p.bothForms, 1)
  assert.equal(previewReplace([['theatre']], ['Theatre'], ['Theater'], false).bothForms, undefined)
  const card = src('renderer/components/EditTagCard.tsx')
  assert.match(card, /of these photos already \$\{preview\.bothForms === 1 \? 'has' : 'have'\} \$\{straightTag\(toAll\[0\]\)\}, so only \$\{fromAll\[0\]\} comes off/)
})

test('Names you usually write another way: its own list, place, words and photos (#691, Clara)', async () => {
  const { ruleById, fineReasonsFor, logicOf } = await import('../src/shared/cleanupRules')
  const rule = ruleById('tags:variant')!
  assert.equal(rule.name, 'Names you usually write another way')
  assert.equal(rule.defaultState, 'optional', 'a Warning')
  assert.equal(rule.added, '3.39')
  assert.match(rule.blurb, /Flickr keeps them as separate tags, so searching for your usual way misses them/)
  assert.ok(rule.blurb.split(/\s+/).length <= 50)
  assert.deepEqual(fineReasonsFor('tags:variant').slice(0, 3), ['They name different things', 'The official name is written like this tag', 'I write it both ways on purpose'])
  assert.match(logicOf('tags:variant') ?? '', /isn't also listed under Typed more than one way/)
  assert.match(logicOf('tags:spelling') ?? '', /are listed under Names you usually write another way, not here/)
  const panel = src('renderer/components/AuditPanel.tsx')
  assert.match(panel, /const ALL_CATEGORIES: AuditCategory\[\] = \[[^\]]*'plural', 'variant'/, 'right after Singular and plural in the rail')
  assert.match(panel, /'lookalike', 'plural', 'variant', 'possessive'/)
  assert.match(panel, /variant: 'Use this tag'/)
  assert.match(panel, /\(category === 'plural' \|\| category === 'variant'\) && <span style=\{styles\.besideBox\}>\{f\.evidence\}<\/span>/)
  assert.match(panel, /\.\.\.\(f\.category === 'typo' && f\.replacement \? \{ pair:/, 'no "I use X and Y on purpose" for names that contain "and" (Tess)')
  assert.match(logicOf('tags:variant') ?? '', /Theatre and Theater, Centre and Center, Historical and Historic/, 'the two -re words it knows, by name (Clara D3)')
  assert.match(panel, /NEVER_FOUND/)
  const audit = src('main/tagAudit.ts')
  assert.match(audit, /\.filter\(d => !\(d\.category === 'spelling' && rareForms\.has\(d\.tag\)\)\)/, 'one tag on one list')
  assert.match(audit, /if \(category === 'variant'\) \{ currentFindings\(db\); const ids = cache\?\.variantIds\.get\(tag\); if \(ids\) return ids \}/, 'the row\'s own photos everywhere')
  assert.match(audit, /const PAIR_FINE: ReadonlySet<AuditCategory> = new Set<AuditCategory>\(\['plural', 'variant'\]\)/)
  assert.match(audit, /'plural', 'variant', 'possessive', 'generic', 'sentence', 'several'\]\)/, 'a planned row stays when only the rule stops flagging it')
  assert.match(src('shared/tagEdit.ts'), /ONE_NAME_CHECKS[^\n]*'variant'/, 'a usual way with a comma stays one tag')
  assert.match(src('renderer/components/TagMenu.tsx'), /else if \(where !== 'health' && isVariantTag\(tag\)\) items\.push\(\{ key: 'fixCheck', label: 'Fix in Health Check'/)
})

test('3.39 screenshot pass: the Add card never repeats a refused tag, its error is read out, a long viewer name stays short, one background on the Tags box (Clara D1, D2, D4; #676)', () => {
  const card = src('renderer/components/AddTagCard.tsx')
  assert.match(card, /\{tag && !typedProblem \? `These photos get the tag “\$\{tag\}”\.` : 'These photos get the tag you type\.'\}/)
  assert.match(card, /<span id="add-tag-problem" role="status"/)
  assert.match(card, /aria-describedby=\{typedProblem \? 'add-tag-problem' : undefined\}/)
  assert.match(src('renderer/components/PhotoDetail.tsx'), /backBtnOverlay: \{[^}]*maxWidth: 'min\(60%, 520px\)', overflow: 'hidden', textOverflow: 'ellipsis'/)
  assert.doesNotMatch(src('renderer/ui/TagBox.tsx'), /opened: \{[^}]*backgroundColor/, 'one background property, so React never mixes them (#676)')
})

test('the new list\'s empty state is true after every row is fixed too, and Fix in Health Check only points at rows the list shows (Clara C2, C3)', () => {
  const panel = src('renderer/components/AuditPanel.tsx')
  assert.match(panel, /variant: 'Nothing here needs a look right now\. This check learns your usual way/)
  assert.match(panel, /<EmptyList clear title="Nothing to review">\{NEVER_FOUND\[category\]\}<\/EmptyList>/)
  assert.match(src('main/tagAudit.ts'), /return rows\.filter\(r => !fine\.has\(pairKey\(r\.tag, r\.replacement\)\) && !planned\.has\(r\.tag\)\)\.map\(r => r\.tag\)/)
})

test('Clara C1, C4, C5: a fix box names its tag, the notes beside the boxes share one width, and the photo strip says Uncheck like the Add card', () => {
  const panel = src('renderer/components/AuditPanel.tsx')
  assert.match(panel, /aria-label=\{`\$\{info\.label \|\| 'Replace with'\}, for \$\{f\.display\}`\}/)
  assert.doesNotMatch(panel, /Edit the replacement tags/)
  assert.match(panel, /besideBox: \{ fontSize: 13, color: 'var\(--ff-text-secondary\)', minWidth: 240 \}/)
  assert.match(src('renderer/components/PhotoStrip.tsx'), /Press a photo to see it larger\. Uncheck the ones that don’t belong\./)
})

test('Put both on every photo: two edits that each keep their tag and add the other, a name with a comma stays one tag, on the new list and Singular and plural (owner, 3.39 UAT; Clara)', async () => {
  const { bothEdits, BIG_SIDE } = await import('../src/renderer/components/PutBothCard')
  const a = 'Kevin Roche John Dinkeloo & Associates', b = 'Kevin Roche, John Dinkeloo and Associates'
  assert.deepEqual(bothEdits(a, b), [[[a], [a, b]], [[b], [b, a]]])
  assert.equal(BIG_SIDE, 200)
  const { previewReplace } = await import('../src/shared/tagEdit')
  // keeping the tag and adding the other: only photos missing the other one change, and a comma stays inside the name
  const p = previewReplace([['kevinrochejohndinkelooassociates'], ['kevinrochejohndinkelooassociates', 'kevinrochejohndinkelooandassociates']], [a], [a, b], false)
  assert.equal(p.photos, 2); assert.equal(p.willChange, 1)
  const card = src('renderer/components/PutBothCard.tsx')
  assert.match(card, /window\.flickrAPI\.startTagEdit\(from, to, undefined, undefined, undefined, true\)/, 'tags go as lists, queued')
  assert.match(card, /Undo this edit can take back only the second one, so the tag the first one adds stays\./, 'true to how Undo works: the newest edit only')
  assert.match(card, /“\$\{a\}” but not “\$\{b\}”/)
  assert.match(card, /n >= BIG_SIDE && <span key=\{i\} style=\{styles\.warn\}>\{`This adds “\$\{i === 0 \? b : a\}” to \$\{photosWord\(n\)\}\. That’s a lot of photos, so check that it’s what you want\.`\}/)
  const panel = src('renderer/components/AuditPanel.tsx')
  assert.match(panel, /\(f\.category === 'variant' \|\| f\.category === 'plural'\) && f\.replacement && <button style=\{styles\.secondaryBtn\}[^\n]*>Put both on every photo…<\/button>/)
  assert.match(panel, /w\.to\.some\(t => w\.from\.includes\(t\)\) \? \[\.\.\.w\.from, \.\.\.w\.to\] : w\.from/, 'both rows say Queued while the edits wait')
})

test('3.39 code review: a queued add or Put both says when a paused edit holds the queue, and the Add card\'s error area is always in the page', async () => {
  const { HELD_BY_PAUSED } = await import('../src/shared/tagEdit')
  assert.match(HELD_BY_PAUSED, /resume or finish the paused tag edit/)
  assert.match(src('renderer/components/AddTagCard.tsx'), /queued\.held \? HELD_BY_PAUSED/)
  assert.match(src('renderer/components/AddTagsCard.tsx'), /last\.held \? HELD_BY_PAUSED/)
  assert.match(src('renderer/components/PutBothCard.tsx'), /if \(r\.queued !== undefined && r\.heldBy === 'paused'\) setHeld\(true\)/)
  assert.match(src('renderer/components/AddTagCard.tsx'), /<span id="add-tag-problem" role="status" style=\{styles\.error\}>\{typedProblem\}<\/span>/)
})

test('the Tags list measures its box each time it appears, so after a library update it draws every row that fits, not 9 (3.39, owner)', () => {
  const panel = src('renderer/components/TagsPanel.tsx')
  assert.match(panel, /const listRef = useCallback\(\(el: HTMLDivElement \| null\): void => \{ scrollRef\.current = el; setListEl\(el\) \}, \[\]\)/)
  assert.match(panel, /<div ref=\{listRef\} style=\{styles\.list\}/)
  assert.match(panel, /ro\.observe\(el\)\n    return \(\) => ro\.disconnect\(\)\n  \}, \[listEl\]\)/, 'watched again for the new box')
})

test('No country or state tag says to press Add in FlickrFetch, not in Flickr\'s organizer, and no longer says nothing is sent (3.39 release review)', async () => {
  const { ruleById, logicOf } = await import('../src/shared/cleanupRules')
  const blurb = ruleById('tags:placetag')!.blurb, logic = logicOf('tags:placetag') ?? ''
  assert.doesNotMatch(blurb + logic, /Add in Flickr's organizer/)
  assert.doesNotMatch(logic, /Nothing is sent to Flickr/)
  assert.match(blurb, /press Add "\[tag\]" to \[N\] photos… on a row/)
  assert.match(logic, /Only Add sends anything to Flickr\./)
})

test('a tag Flickr lists in two entries ("Church" and "Church”") is named from both, so the stray-quote spelling never wins (3.39 release check)', async () => {
  const { spellingsByTag, pickDisplay } = await import('../src/main/tagIndex')
  const ids = new Map([['church', 209], ['park', 2630]])
  const entries = [
    { clean: 'church', raw: [{ _content: 'Church' }, { _content: 'church' }] },
    { clean: 'church”', raw: [{ _content: 'Church”' }, { _content: 'church”' }] },   // found through its own forms
    { clean: 'park', raw: [{ _content: '“park' }] },
    { clean: 'park', raw: [{ _content: 'Park' }, { _content: 'park' }] },
    { clean: 'nothing', raw: [] }
  ]
  const by = spellingsByTag(entries, ids)
  assert.deepEqual(by.get(209), ['Church', 'church', 'Church”', 'church”'])
  assert.equal(pickDisplay(by.get(209)!), 'Church')
  assert.equal(pickDisplay(by.get(2630)!), 'Park', 'order of the entries doesn\'t matter')
  assert.equal(by.size, 2)
  assert.match(src('main/tagIndex.ts'), /const DISPLAY_RULE = 6/, 'the stored names are chosen again at the next update')
})

test('Show details on both lists with Put both says what it does (3.39 release check)', async () => {
  const { logicOf } = await import('../src/shared/cleanupRules')
  assert.match(logicOf('tags:variant') ?? '', /To keep both ways, press Put both on every photo…\. It adds each tag to the photos that have only the other/)
  assert.match(logicOf('tags:plural') ?? '', /To keep both forms, press Put both on every photo…\./)
})
