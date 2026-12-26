import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { ensureFixTables } from '../src/main/fixRecord'
import { ensureCorrectionTables, SOURCE_PLAN } from '../src/main/correctionLog'
import { PHOTO_META_DDL } from '../src/main/tagIndex'
import { clearedAt, clearDone, doneItems, planDone, undoClearDone, type Unflagged } from '../src/main/planDone'

// 3.37 (#620): your plan counts to-dos only, and one Done group holds what no longer needs doing, until Clear done

const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 18, 12)

function db(): Database.Database {
  const d = new Database(':memory:')
  d.exec(PHOTO_META_DDL)
  ensureFixTables(d)
  ensureCorrectionTables(d)
  d.prepare("INSERT INTO photo_meta (photo_id, title, thumb_url) VALUES ('9', 'Harbor at dawn', 'q9')").run()
  const fix = d.prepare('INSERT INTO health_fix (at, check_id, item_key, label, before, after, planned) VALUES (?, ?, ?, ?, ?, ?, ?)')
  fix.run(NOW - 2 * DAY, 'photos:title', '9', 'IMG_3307', 'IMG_3307', 'Harbor at dawn', 1)
  fix.run(NOW - 1 * DAY, 'photos:location', '8', 'Pier', 'Pier', 'no longer in your library', 1)
  fix.run(NOW - 1 * DAY, 'photos:title', '7', 'DSC_1', 'DSC_1', 'Bridge', 0)              // fixed outside your plan: not listed
  fix.run(NOW - 30 * DAY, 'photos:title', '6', 'IMG_1', 'IMG_1', 'Old fix', 1)            // before the first look: not listed
  d.prepare('INSERT INTO tag_correction (at, check_id, tag_name, display, suggested, used, source, photo_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(NOW - 3 * DAY, 'junk', 'moma', 'MoMA:', 'MoMA', 'MoMA', SOURCE_PLAN, 3)
  return d
}

const crowded: Unflagged = { report: 'photos', check: 'photos:tagsMany', id: '700', title: 'Crowded', flickrUrl: 'u700' }

test('Done lists planned fixes, departures and planned tag fixes from the last week, newest first, then what is no longer flagged', () => {
  const items = doneItems(db(), [crowded], NOW)
  assert.deepEqual(items.map(i => [i.title, i.kind, i.detail]), [
    ['Pier', 'gone', 'Deleted from Flickr'],
    ['IMG_3307', 'fixed', 'Fixed: Harbor at dawn'],
    ['MoMA:', 'fixed', 'Fixed: now “MoMA”'],
    ['Crowded', 'unflagged', 'No longer flagged'],
  ])
  assert.equal(items[1].thumbUrl, 'q9')
  assert.equal(items[1].flickrUrl, 'https://www.flickr.com/photo.gne?id=9')
  assert.equal(items[0].flickrUrl, '', 'a photo that left has no link')
})

test('Clear done empties the group and takes no-longer-flagged items off the plan; Undo puts both back', () => {
  const d = db()
  const unplanned: Unflagged[] = []
  const token = clearDone(d, [crowded], items => unplanned.push(...items), NOW)
  assert.deepEqual(unplanned.map(u => u.id), ['700'])
  assert.equal(planDone(d, [], NOW + 1000).total, 0, 'nothing fixed since')
  const replanned: Unflagged[] = []
  undoClearDone(d, token, items => replanned.push(...items))
  assert.deepEqual(replanned.map(u => u.id), ['700'])
  assert.equal(planDone(d, [], NOW).total, 3, 'the fixes are listed again')
})

test('nothing leaves Done by itself: a fix stays listed however long ago it was, until Clear done', () => {
  const d = db()
  clearedAt(d, NOW)   // the first look starts a week back
  assert.equal(planDone(d, [], NOW + 60 * DAY).total, 3)
})

test('the badge and the title count to-dos only, and the box has one Done group with Clear done and Undo', async () => {
  const { readFileSync } = await import('node:fs')
  const box = readFileSync('src/renderer/components/PlanBox.tsx', 'utf8')
  assert.match(box, /const total = todoTags\.length \+ health\.total/)
  assert.match(box, /Your plan · \{total > 0 \? `\$\{total\.toLocaleString\(\)\} to do` : 'nothing to do'\}/)
  assert.match(box, />Clear done</)
  assert.match(box, /Cleared \{cleared\.count\.toLocaleString\(\)\}\. <button style=\{styles\.link\} onClick=\{\(\) => void undoClear\(\)\}>Undo</)
  assert.match(box, /<Icon name=\{d\.kind === 'unflagged' \? 'minus' : 'check'\} \/>/, 'a mark and words, not color alone')
  assert.ok(!/NotFlaggedPill/.test(box), 'no-longer-flagged items are no longer mixed into the to-dos')
})

test('one Reason menu on every Health Check list: every line a choice, a group line picks the group, a fixed order, zeros dimmed (#611)', async () => {
  const { readFileSync } = await import('node:fs')
  const { reasonLines, filteredLine, reasonChosen } = await import('../src/renderer/ui/ReasonMenu')
  const lines = reasonLines({ 'garbled characters': 3, 'stray quote mark': 0, 'hashtag symbol': 2 }, { groups: [{ key: 'broken', label: 'Broken characters', reasons: ['garbled characters'] }, { key: 'stray', label: 'Stray punctuation', reasons: ['stray quote mark', 'hashtag symbol'] }] })
  assert.deepEqual(lines.map(l => [l.value, l.label, l.count, !!l.indent]), [
    ['', 'All', 5, false],
    ['group:broken', 'Broken characters', 3, false], ['garbled characters', 'Garbled characters', 3, true],
    ['group:stray', 'Stray punctuation', 2, false], ['stray quote mark', 'Stray quote mark', 0, true], ['hashtag symbol', 'Hashtag symbol', 2, true],
  ])
  assert.equal(reasonChosen(lines, 'hashtag symbol'), 'Hashtag symbol')
  assert.equal(filteredLine({ reason: true }), 'Nothing here has this reason. Choose All in the Reason menu to see the whole list.')
  assert.equal(filteredLine({ search: 'harb' }), 'Nothing matches “harb”. Clear the filter box to see the whole list.')
  for (const f of ['AuditPanel', 'HealthPanel', 'AlbumsPanel']) {
    const s = readFileSync(`src/renderer/components/${f}.tsx`, 'utf8')
    assert.match(s, /<ReasonMenu /, f)
    assert.ok(!/<optgroup/.test(s) && !/Show only one kind/.test(s), `${f} builds a menu of its own`)
  }
  const audit = readFileSync('src/renderer/components/AuditPanel.tsx', 'utf8')
  assert.match(audit, /label: 'Spellings', allValue: 'all'/, 'Typed more than one way says Spellings, All first, and still opens on Spacing or punctuation')
  assert.match(audit, /reason: menu && reason \? reason : undefined/, 'Export follows the menu on every tag list')
})

test('an empty list with several filters says each step to see the whole list, joined so it reads', async () => {
  const { filteredLine } = await import('../src/renderer/ui/ReasonMenu')
  // A list whose matches have just been fixed isn't a search that found nothing (#751)
  assert.equal(filteredLine({ search: 'harb', emptied: true }), 'Nothing left here matches “harb”. Clear the filter box to see the whole list.')
  assert.equal(filteredLine({ reason: true, emptied: true }), 'Nothing left here has this reason. Choose All in the Reason menu to see the whole list.')
  assert.match(filteredLine({ year: 2019, emptied: true }), /^Nothing left here was taken in 2019\./)
  assert.equal(filteredLine({ search: 'harb', reason: true }), 'Nothing matches your filters. To see the whole list, clear the filter box and choose All in the Reason menu.')
  assert.equal(filteredLine({ search: 'harb', year: 2019, reason: true }), 'Nothing matches your filters. To see the whole list, clear the filter box, press × on the year, and choose All in the Reason menu.')
})

test('a location fix never puts the photo\'s position into the Done group, the checklist or the spreadsheet (Vera, 3.37 security pass)', async () => {
  const { fixedDetail } = await import('../src/main/planDone')
  assert.equal(fixedDetail('photos:location', 'no location', '40.712800, -74.006000 (accuracy 16)'), 'Fixed: location added')
  assert.equal(fixedDetail('photos:locWrong', '41.1, -73.2 (accuracy 11)', '40.7128, -74.006 (accuracy 16)'), 'Fixed: location changed')
  assert.equal(fixedDetail('photos:locWrong', '41.1, -73.2 (accuracy 11)', 'location removed'), 'Fixed: location removed')
  assert.equal(fixedDetail('photos:title', 'IMG_1', 'Harbor at dawn'), 'Fixed: Harbor at dawn')
  assert.equal(fixedDetail('photos:other', 'x', 'near 40.71, -74.00'), 'Fixed', 'no check may show a position')
  const d = db()
  d.prepare('INSERT INTO health_fix (at, check_id, item_key, label, before, after, planned) VALUES (?, ?, ?, ?, ?, ?, ?)').run(NOW - DAY, 'photos:location', '9', 'Harbor at dawn', 'no location', '40.712800, -74.006000 (accuracy 16)', 1)
  for (const i of doneItems(d, [], NOW)) assert.ok(!/-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+/.test(i.detail + i.title), i.detail)
})

test('Title or description doesn\'t match a link\'s code in a description', async () => {
  const { titleMatcher } = await import('../src/shared/titleSearch')
  const m = titleMatcher('desc', 'href')
  assert.equal(m('Harbor', 'See <a href="https://example.org">my site</a>'), false)
  assert.equal(titleMatcher('desc', 'site')('Harbor', 'See <a href="https://example.org">my site</a>'), true)
})

test('code review: an item listed as fixed is not listed again as no longer flagged', () => {
  const alsoUnflagged: Unflagged = { report: 'tags', check: 'tags:junk', id: 'moma', title: 'MoMA:' }
  const items = doneItems(db(), [alsoUnflagged, crowded], NOW)
  assert.equal(items.filter(i => i.key === 'tags:junk|moma').length, 1)
  assert.equal(items.find(i => i.key === 'tags:junk|moma')?.kind, 'fixed')
  assert.ok(items.some(i => i.title === 'Crowded'))
})

test('code review: dates in Done read like Jan 19, 2016, 4:43 PM', async () => {
  const { friendlyDate, fixedDetail } = await import('../src/main/planDone')
  assert.equal(friendlyDate('2016-01-19 16:43:55'), 'Jan 19, 2016, 4:43 PM')
  assert.equal(friendlyDate('2016-01-19'), 'Jan 19, 2016')
  assert.equal(friendlyDate('2016-02-30'), null, 'not a real day')
  assert.equal(friendlyDate('Harbor at dawn'), null)
  assert.equal(fixedDetail('photos:takenafter', '2023-11-08 10:43:49', '2016-01-19 16:43:55'), 'Date taken changed to Jan 19, 2016, 4:43 PM')
})

test('3.37 UAT (Tess): Health Check top is one line that moves its tools down together only when needed, the find bar keeps its place and sits over the photo, May not fit names the reason, Discover has Clear all', async () => {
  const { readFileSync } = await import('node:fs')
  const panel = readFileSync('src/renderer/components/CleanupPanel.tsx', 'utf8')
  assert.match(panel, /<div ref=\{rowRef\} style=\{styles\.toolbar\}>[\s\S]*<div ref=\{toolbarRef\} className="ff-tools" style=\{narrow \? \{ \.\.\.styles\.tools, \.\.\.styles\.toolsNarrow \} : styles\.tools\}>[\s\S]*<PlanBox/, 'the tools and Plan are one group inside the row')
  assert.match(panel, /tools: \{ display: 'flex', alignItems: 'center', gap: 12, flex: 'none', marginLeft: 'auto' \}/, 'the group never squeezes and moves down as one')
  const find = readFileSync('src/renderer/ui/FindBar.tsx', 'utf8')
  assert.match(find, /closest\('\[data-ff-findbar\]'\)/, 'its own counter never restarts the search')
  assert.match(find, /setNow\(i => \(first \? 0 : Math\.min\(i, Math\.max\(0, r\.length - 1\)\)\)\)/)
  assert.match(readFileSync('src/renderer/components/AlbumsPanel.tsx', 'utf8'), /` · Reason: \$\{reasonChosen\(misfitLines, reason\)\}`/)
  const discover = readFileSync('src/renderer/components/DiscoverPeople.tsx', 'utf8')
  assert.match(discover, /<button style=\{ss\.clearFiltersLink\} onClick=\{handleClearAll\}>Clear all<\/button>/)
  assert.ok((discover.match(/onClick=\{handleClearAll\}>Clear all filters<\/button>/g) ?? []).length === 2)
})

test('3.37 UAT (Tess run 2): every photo list holds each photo once, so a repeat from Flickr never leaves stray tiles on screen', async () => {
  const { oncePerPhoto } = await import('../src/renderer/components/PhotoGridShared')
  const a = { id: '1', title: 'a' }, b = { id: '2', title: 'b' }
  assert.deepEqual(oncePerPhoto([a, b, a]).map(p => p.id), ['1', '2'])
  assert.deepEqual(oncePerPhoto([a], [b, a, b]).map(p => p.id), ['1', '2'], 'a later page never repeats one already shown')
  const { readFileSync } = await import('node:fs')
  assert.match(readFileSync('src/renderer/components/PhotoGrid.tsx', 'utf8'), /setPhotos\(prev => pageNum === 1 \? oncePerPhoto\(result\.photos\) : oncePerPhoto\(prev, result\.photos\)\)/)
  assert.match(readFileSync('src/renderer/components/AlbumPhotoGrid.tsx', 'utf8'), /oncePerPhoto\(prev, data\.photos\)/)
  assert.match(readFileSync('src/renderer/components/DiscoverPeople.tsx', 'utf8'), /setUserPhotos\(prev => oncePerPhoto\(prev, result\.photos\)\)/)
})
