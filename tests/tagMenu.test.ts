import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tagMenuLines } from '../src/shared/tagMenu'
import { fixTags, previewReplace } from '../src/shared/tagEdit'
import { editNames } from '../src/shared/tags'
import { joinViewers } from '../src/renderer/ui/viewerStack'
import { popDialog, pushDialog } from '../src/renderer/ui/dialogStack'
import { planLine, cutLong, PLAN_TAG_MAX } from '../src/shared/planLine'

// One menu on every tag (#310) and the plan row (#321)

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('a tag on the Tags screen offers the three Open lines, then the two ways to edit it and Delete on every photo with it', () => {
  assert.deepEqual(tagMenuLines('tags', 12, false, true), [
    'Open in FlickrFetch', 'Open on Flickr', "Open in Flickr's organizer", 'Edit in FlickrFetch…', 'Edit on Flickr…', 'Delete this tag from all 12 photos…'
  ])
  // on a photo, with only that photo carrying the tag, "this photo only" would repeat the pair (Clara, 3.40)
  assert.deepEqual(tagMenuLines('viewer', 1, true, true).slice(3), ['Edit in FlickrFetch…', 'Edit on Flickr…', 'Remove this tag from this photo…'])
})

test('a tag in the photo viewer adds the lines for this photo', () => {
  assert.deepEqual(tagMenuLines('viewer', undefined, true, true), [
    'Open in FlickrFetch', 'Open on Flickr', "Open in Flickr's organizer", 'Edit in FlickrFetch…', 'Edit on Flickr…', 'Edit this tag on this photo only…', 'Remove this tag from this photo…', 'Delete this tag from every photo that has it…'
  ])
})

test('under a button that already says Open the lines drop the verb, and the Edit lines are the buttons beside it', () => {
  assert.deepEqual(tagMenuLines('health', 5, false, true), ['In FlickrFetch', 'On Flickr', "In Flickr's organizer"])
})

test('where a tag cannot be edited (somebody else\'s photo) only the Open lines show', () => {
  assert.equal(tagMenuLines('viewer', undefined, true, false).length, 3)
})

// The class of mistake this prevents: a screen growing its own tag buttons instead of the shared menu, or a Health Check row keeping the buttons that moved
test('the Tags screen, Health Check and the photo viewer all use the one tag menu', () => {
  assert.match(src('src/renderer/components/TagsPanel.tsx'), /<TagMenu where="tags"/)
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /<TagMenu where="health"/)
  assert.match(src('src/renderer/components/PhotoDetail.tsx'), /<TagMenu where="viewer"/)
})

test('the ⋯ on a Tags row is always shown (it was hover-only and nobody found it), and it tints when pointed at', () => {
  const row = src('src/renderer/components/TagsPanel.tsx')
  assert.doesNotMatch(row.slice(row.indexOf('<TagMenu where="tags"'), row.indexOf('<TagMenu where="tags"') + 200), /faded/)
  assert.doesNotMatch(row, /hoverRow/)
  const menu = src('src/renderer/ui/MoreMenu.tsx')
  assert.match(menu, /!offNote && \(btnHot \|\| open\) \? \{ background: 'var\(--ff-wash-hover\)'/)
})

test('with two or more tags ticked the menu on a row is off, with a note that says why, and still shows', () => {
  const row = src('src/renderer/components/TagsPanel.tsx')
  assert.match(row, /offNote=\{selected\.size >= 2 \? SEVERAL_TICKED : undefined\}/)
  assert.match(row, /const SEVERAL_TICKED = 'This menu works on one tag, and several are selected\. Use Edit in FlickrFetch… or Open in FlickrFetch in the bar at the bottom, or press Clear selection there\.'/)
  const menu = src('src/renderer/ui/MoreMenu.tsx')
  assert.match(menu, /onClick=\{\(\) => \{ if \(!offNote\) setOpen\(o => !o\) \}\}/)   // pressing it does nothing, and (not being a disabled button) the press still never reaches the row
  assert.match(menu, /aria-disabled=\{offNote \? true : undefined\}/)
})

test('the bar under the ticked tags has Edit in FlickrFetch… beside Open in FlickrFetch, working on all of them', () => {
  const row = src('src/renderer/components/TagsPanel.tsx')
  const bar = row.slice(row.indexOf('style={styles.trayActions}'))
  assert.match(bar, /setEditCard\(\{ from: \[\.\.\.selected\.values\(\)\] \}\)\} title=[^>]*>Edit in FlickrFetch…<\/button>\s*(?:\{\/\*[^\n]*\*\/\}\s*)?<button [^\n]*onClick=\{viewTicked\}>Open in FlickrFetch/)
})

test('both lines that leave the app for the browser carry the arrow, so the menu does not show it on one line only', () => {
  const menu = src('src/renderer/components/TagMenu.tsx')
  assert.match(menu, /key: 'flickr', label: lines\[1\], external: true/)
  assert.match(menu, /<BatchEditButton style=\{styles\.menuBtn\} label=\{lines\[2\]\}/)   // the organizer button draws its own arrow
  assert.match(src('src/renderer/ui/MoreMenu.tsx'), /it\.external && <span aria-hidden/)
})

test('a Health Check finding row has the two ways to edit and Open ▾, and its old View photos and organizer buttons are gone from the row', () => {
  const audit = src('src/renderer/components/AuditPanel.tsx')
  const row = audit.slice(audit.indexOf('<EditPair f={f}'), audit.indexOf('<TagMenu where="health"') + 200)
  assert.match(row, /onFlickr=\{\(\) => setFlickrCard\(flickrStart\(f, drafts\[key\] \?\? f\.replacement\)\)\}/)
  assert.doesNotMatch(row, />View photos</)
  assert.doesNotMatch(row, /<BatchEditButton/)
  assert.doesNotMatch(row, /Open on Flickr/)
})

test('a fix of nothing opens the edit card on Delete, and a fix with tags fills the with box', () => {
  const audit = src('src/renderer/ui/tagFinding.ts')
  assert.match(audit, /to\.length === 0 \? \{ from: \[f\.display\], deleting: true, \.\.\.typed \} : \{ from: \[f\.display\], to, \.\.\.typed \}/)
  assert.match(audit, /fixTags\(fix, f\.category\)/)
})

test('the menu opens upward when it would run out of sight below a list', () => {
  const menu = src('src/renderer/ui/MoreMenu.tsx')
  assert.match(menu, /btn\.bottom \+ gap \+ m\.offsetHeight > bottom && btn\.top - gap - m\.offsetHeight >= top/)
  assert.match(menu, /top: 'auto', bottom: 'calc\(100% \+ 4px\)'/)
  assert.match(menu, /onClick=\{trigger === 'button' \? undefined : e => e\.stopPropagation\(\)\}/)   // pressing a tag's menu never ticks its row
})

// ── The plan row (#321) ──
const SENTENCE = 'NJGreat Falls of the Passaic and Society for Useful Manufactures Historic DistrictGreat Falls of the Passaic and S.U.M. Historic DistrictNational Register of Historic Places'

test('a long tag is cut with an ellipsis on the plan screen and kept whole in the checklist line', () => {
  const short = planLine(SENTENCE, '', 1, 'sentence', true)
  assert.ok(short.includes('…'))
  assert.ok(short.length < SENTENCE.length)
  assert.match(short, /^Replace "NJGreat/)
  assert.match(short, /with nothing \(delete it\) \(1 photo\)$/)
  assert.ok(planLine(SENTENCE, '', 1, 'sentence').includes(SENTENCE))
  assert.equal(cutLong('short'), 'short')
  assert.equal(cutLong('x'.repeat(400)).length, PLAN_TAG_MAX)
})

test('the plan screen gives the text its own room and the checklist keeps the whole tag', () => {
  const audit = src('src/renderer/components/PlanBox.tsx')
  assert.match(audit, /planText: \{ flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' \}/)
  assert.match(audit, /planLine\(p\.display, p\.replacement, p\.count, p\.category, true, !!p\.odd && p\.odd\.unread > 0\)/)
  assert.match(src('src/main/tagAudit.ts'), /line: planLine\(display, s\.replacement \?\? '', count, s\.category, false, /)
})

// ── A video opened from On This Day or the Timeline (#323) ──
// The class of mistake this prevents: a list that opens the viewer through PhotoPeek dropping the media type, so a video opens as a still with no play button
test('a video opened from On This Day or the Timeline keeps its media type all the way to the viewer', () => {
  assert.match(src('src/shared/types.ts'), /export interface AlbumFitPhoto \{[^}]*media\?: 'photo' \| 'video'/)
  assert.match(src('src/renderer/components/PhotoPeek.tsx'), /\.\.\.\(p\.media \? \{ media: p\.media \} : \{\}\)/)
  assert.match(src('src/renderer/components/OnThisDayPanel.tsx'), /dateTaken: p\.dateTaken, media: p\.media \}/)
  assert.match(src('src/renderer/components/CameraRoll.tsx'), /dateTaken: p\.dateTaken, media: p\.media \}/)
})

// ── Capital-letter and spacing findings keep an edit, with a limit on how many photos one spelling-only run may read ──
test('every Typed more than one way finding has a way to edit it, whatever kind it is', () => {
  const audit = src('src/renderer/components/AuditPanel.tsx')
  assert.doesNotMatch(audit, /CASE_ONLY_NOTE|aria-disabled/)
  assert.match(audit, /: <>\s+<EditPair f=\{f\}/)
  assert.match(src('src/main/tagAudit.ts'), /lowers\.size === 1 \? CASE_ONLY_KIND/)   // the check's own wording is unchanged
})

test('the photo limit for a spelling-only run lives in the card and in the engine, so no door skips it', () => {
  assert.match(src('src/renderer/components/EditTagCard.tsx'), /const tooBig = scope \? null : respellTooBig\(preview\.respell, preview\.photos, addedToo\)/)
  assert.match(src('src/renderer/components/EditTagCard.tsx'), /const can = preview\.willChange > 0 && !busy && !tooBig/)
  assert.match(src('src/main/tagEdit.ts'), /const tooBig = typed \? null : respellTooBig\(needsRespell\(a\.from, a\.to\), ids\.length, alsoAdds\(a\.from, a\.to\)\)/)
})

// ── A tag with a symbol in it (a garbled "Yaxcabã¡") opens from the library list, because Flickr's signed search cannot find it ──
import { hasKeptSymbol, listNames } from '../src/shared/tags'
test('only tags with a kept symbol open from the library list; ordinary tags still use the Flickr search', () => {
  assert.equal(hasKeptSymbol('YaxcabÃ¡'), true)
  assert.equal(hasKeptSymbol('Cycle de Marie de MÃ©dicis'), true)
  assert.equal(hasKeptSymbol('New York'), false)
  assert.equal(hasKeptSymbol('Québec'), false)           // an accent is a letter; Flickr's search copes with it (by trying it without)
  assert.equal(hasKeptSymbol("St. Mary's"), false)
  assert.deepEqual(listNames('YaxcabÃ¡'), ['yaxcabÃ¡', 'yaxcabã¡', 'yaxcabã'])   // most exact first (3.36); the library holds it under the second
})
test('every way to view the photos of a tag opens a kept-symbol tag from the library list: the tag menu, the Tags screen bar and the viewer tag name', () => {
  const menu = src('src/renderer/components/TagMenu.tsx')
  assert.match(menu, /onClick: searchMisses\(tag\) \? showHere : onShow/)
  assert.match(menu, /libraryPhotoIds\(\[listNames\(tag\)\], 'any'\)/)       // the organizer reads every name the tag can have
  assert.match(menu, /getIds=\{libraryIds\}/)
  const hook = src('src/renderer/components/useTagPeek.tsx')
  assert.match(hook, /const ids = await window\.flickrAPI\.getAuditPhotoIds\(n\)\s+if \(!ids\.length\) continue/)   // the first name with photos (3.36), plus its capital or ς twin (code review 3.36; behavior in review336.test.ts)
  assert.match(hook, /mode === 'all' \? \[\.\.\.perTag\[0\]\]\.filter\(id => perTag\.every/)   // all-mode keeps only photos that have every tag
  const panel = src('src/renderer/components/TagsPanel.tsx')
  assert.match(panel, /tags\.some\(searchMisses\)\) showInViewer\(\[\.\.\.selected\.keys\(\)\]\.map\(k => \[k\]\), selectMode/)
  assert.match(panel, /onClick=\{viewTicked\}>Open in FlickrFetch/)
  assert.match(panel, /\{peekNode\}/)
  const viewer = src('src/renderer/components/PhotoDetail.tsx')
  assert.match(viewer, /if \(searchMisses\(tag\)\) showInViewer\(\[listNames\(tag\)\], 'any'/)
  assert.match(viewer, /onClick=\{showTag\}>\{separate \? <SeparateTagName tag=\{tag\} \/> : tag\}/)
  assert.match(src('src/main/photoCards.ts'), /media: \(found\.get\(id\)!\.media === 'video'/)   // a video in the list still plays
})

test('On Flickr for a kept-symbol tag opens its newest photo, because the tag page shows no matches when signed in', () => {
  const menu = src('src/renderer/components/TagMenu.tsx')
  assert.match(menu, /const url = hasKeptSymbol\(tag\)\n\s+\? libraryIds\(\)\.then\(ids => ids\.length \? window\.flickrAPI\.getPhotoCards\(\[ids\[0\]\]\) : \[\]\)\.then\(cards => cards\[0\]\?\.flickrUrl \|\| tagPage\(\)\)/)
})

// The Plan rethink (#326, #327) and the tag menu in pop-over viewers (#328)

test('a missing-tag plan line says it adds the tag, not that it replaces one', () => {
  assert.equal(planLine('Louvre', '', 12, 'missing'), 'Add "Louvre" to 12 photos that may need it')
  assert.equal(planLine('Louvre', '', 1, 'missing'), 'Add "Louvre" to 1 photo that may need it')
  assert.ok(!planLine('Louvre', '', 12, 'missing').includes('Replace'))
})

test('a plan row is a title line and an action line: the two ways to edit, the Open menu and a labeled Remove from plan, with no bare close mark', () => {
  const panel = src('src/renderer/components/PlanBox.tsx')
  assert.match(panel, /style=\{styles\.planActs\}/)
  assert.match(panel, /Remove from plan<\/button>/)
  assert.ok(!panel.includes('planRemove'), 'the faint close mark is gone')
  assert.match(panel, /<TagMenu where="health" tag=\{p\.display\}/)
  assert.match(panel, /setEditCard\(editStart\(p, p\.replacement\)\)/)
})

test('the Plan box is placed by where its button is, so it stays inside the window on both sides', () => {
  const panel = src('src/renderer/components/PlanBox.tsx')
  assert.match(panel, /useLayoutEffect/)
  assert.match(panel, /left: planLeft/)
  assert.ok(!/planPop: \{[^}]*right: 0/.test(panel), 'no longer pinned to the button\'s right edge')
})

test('every tag finding can be parked on the plan, a missing-tag row included', () => {
  const panel = src('src/renderer/components/AuditPanel.tsx')
  const missingRow = panel.slice(panel.indexOf('function MissingRow'), panel.indexOf('export default function AuditPanel'))
  assert.match(missingRow, /<RowActions status=\{f\.status\} onStatus=\{next => onChange\(f, next\)\}/)
  assert.match(src('src/renderer/components/RowActions.tsx'), /planLabel = 'Add to plan'[\s\S]*onStatus\('plan'\)\}>\{planLabel\}/)
})

test('every photo viewer of your own photos carries the tag menu: the pop-over viewer passes a tag click', () => {
  const peek = src('src/renderer/components/PhotoPeek.tsx')
  // 3.32 (#542): a tag or date click opens the Photostream with "Back to the photo", the same from every viewer
  assert.match(peek, /onTagClick=\{notMine \? \(onTheirDrill \? tag => onTheirDrill\(\{ kind: 'tag', tag \}\) : undefined\) : tag => \{ if \(!inPane\) onClose\(\); drill\(\{ kind: 'tag', tag, photo, stays: inPane, list: photos, at \}\) \}\}/)
  assert.match(peek, /onDateClick=\{notMine \? \(onTheirDrill \? \(field, day\) => onTheirDrill\(\{ kind: 'date', field, day \}\) : undefined\) : \(field, day\) => \{ if \(!inPane\) onClose\(\); drill\(/)
  assert.match(peek, /data-ff-viewer/)
  assert.match(src('src/renderer/components/PlanBox.tsx'), /closest\?\.\('\[data-ff-viewer\]'\)/)
  // a viewer rendered anywhere else must also pass onTagClick, or its tags are plain labels
  for (const f of ['OnThisDayPanel', 'CameraRoll', 'MapPanel', 'PhotoStrip']) assert.ok(!src(`src/renderer/components/${f}.tsx`).includes('<PhotoDetail'), `${f} opens a viewer only through PhotoPeek`)
})

// Found by the 3.18 code review

test('a suggestion that is one tag name keeps its comma; the checks that suggest several still split', () => {
  for (const check of ['spelling', 'typo', 'junk', 'plural', 'possessive']) assert.deepEqual(fixTags('Washington, D.C.', check), ['Washington, D.C.'], check)
  assert.deepEqual(fixTags('"Washington, D.C."', 'spelling'), ['Washington, D.C.'])
  for (const check of ['runon', 'glued', 'notwin', 'noaccent', 'sentence']) assert.deepEqual(fixTags('Columbus, Ohio', check), ['Columbus', 'Ohio'], check)
  assert.deepEqual(fixTags('', 'spelling'), [])
})

test('only the top photo viewer answers the keyboard', () => {
  const under = joinViewers()
  assert.ok(under.isTop())
  const over = joinViewers()
  assert.ok(over.isTop() && !under.isTop())
  over.leave()
  assert.ok(under.isTop())
  under.leave()
  const detail = src('src/renderer/components/PhotoDetail.tsx')
  assert.match(detail, /if \(e\.defaultPrevented \|\| \(seat\.current && !seat\.current\.isTop\(\)\)\) return/)
})

test('a viewer answers nothing while a dialog opened over it is still open (#399)', () => {
  const behindAll = pushDialog()      // a panel already open when the viewer opens does not silence it
  const viewer = joinViewers()
  assert.ok(viewer.isTop())
  const card = pushDialog(), question = pushDialog()
  assert.equal(viewer.isTop(), false)
  popDialog(question)
  assert.equal(viewer.isTop(), false)
  popDialog(card)
  assert.ok(viewer.isTop())
  viewer.leave(); popDialog(behindAll)
  // Escape is marked as taken by the dialog, so a viewer that hears it after the dialog has gone leaves it alone
  assert.match(src('src/renderer/ui/Dialog.tsx'), /isTopDialog\(id\) && !viewerOver\(id\)\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); ref\.current\(\) \}/)
})

test('a viewer out of sight on another tab answers nothing, and does not block the one on screen', () => {
  let hidden = false
  const left = joinViewers(() => !hidden)
  assert.ok(left.isTop())
  hidden = true                       // you moved to another tab without closing it
  assert.equal(left.isTop(), false)
  const seen = joinViewers()
  hidden = false; const later = joinViewers(() => false)   // opened above, but out of sight
  assert.ok(seen.isTop() && !later.isTop() && !left.isTop())
  later.leave(); seen.leave(); left.leave()
  assert.match(src('src/renderer/components/PhotoDetail.tsx'), /joinViewers\(\(\) => \(rootRef\.current\?\.getClientRects\(\)\.length \?\? 0\) > 0\)/)
})

test('a tag on thousands of photos is loaded a page at a time in the pop-over viewer, not cut at the first page', () => {
  const peek = src('src/renderer/components/useTagPeek.tsx')
  assert.match(peek, /hasMore=\{peek\.photos\.length < peek\.ids\.length\} loadMore=\{loadMore\}/)
})

test('previews match a tag with a kept symbol the way the run does: exactly', () => {
  assert.deepEqual(editNames('musã©e'), ['musã©e'])
  assert.deepEqual(editNames('New York'), ['newyork'])
  const preview = previewReplace([['musãe'], ['musã©e']], ['musã©e'], ['musée'], false)
  assert.equal(preview.photos, 1, 'the photo with only the plain look-alike is not counted')
  assert.match(src('src/renderer/components/EditTagCard.tsx'), /fromAll\.some\(f => sameTag\(t, f\)\)/)
})

test('a parked missing tag stays on the plan when the numbers behind the check change, and the tag menu reads the editing state each time it opens', () => {
  const audit = src('src/main/tagAudit.ts')
  // No country or state tag too (3.35 code review): a planned place stays when its privacy choice changes
  assert.match(audit, /PARKED\.has\(s\.category\) && plannedUnderOtherNumbers\(db, s\.tag_name, s\.category\)\) continue/)
  assert.match(audit, /PARKED\.has\(req\.category\) && req\.status === 'plan'/)
  assert.match(audit, /const PARKED = new Set<AuditCategory>\(\['missing', 'placetag'\]\)/)
  assert.match(src('src/renderer/components/TagMenu.tsx'), /<MoreMenu onOpen=\{\(\) => \{ readEditing\(\); setAsked/)
  assert.match(src('src/renderer/ui/MoreMenu.tsx'), /if \(open\) onOpen\?\.\(\)/)
})
