import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { endedSummary, videoParts, endedAt } from '../src/shared/batchSummary'
import { keptSpelling, keptLabel } from '../src/shared/titleDiff'
import { openDatabase, writeBatchLog, getBatchLog } from '../src/main/database'
import type { BatchProgress } from '../src/shared/types'

// 3.28 fix pass, round 2 (12 Dec UAT): #479 the bar's finished downloads, #473 "saved separately" after Stop, #480 Refresh in one place,
// #481 Clear download record, and the Video originals list after a clear.

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')
const base: BatchProgress = { current: 4, total: 4, albumTitle: 'Test with videos', activeTitle: '', latestTitle: '', latestFilePath: null, status: 'done' }

test('#479: the bar names the videos the Videos choice left out, as Download history does', () => {
  assert.equal(endedSummary({ ...base, videosLeft: 3, videosHow: 'separately' }), '4 saved · 3 videos saved separately')
  assert.equal(endedSummary({ ...base, videosLeft: 1, videosHow: 'skipped' }), '4 saved · 1 video skipped')
  assert.equal(endedSummary({ ...base, smartFilteredCount: 2 }), '4 saved · 2 already downloaded')
})

test('#473: a video stopped in the save window before its original was saved is "not saved yet", not "saved separately"', () => {
  assert.deepEqual(videoParts({ videosLeft: 2, videosHow: 'separately', videosNotSaved: 1 }), ['1 video saved separately', '1 video not saved yet'])
  assert.deepEqual(videoParts({ videosLeft: 2, videosHow: 'separately', videosNotSaved: 2 }), ['2 videos not saved yet'])
  assert.deepEqual(videoParts({ videosLeft: 2, videosHow: 'skipped', videosNotSaved: 2 }), ['2 videos skipped'], 'skipped videos were never meant to be saved')
  assert.deepEqual(videoParts({ videosLeft: 1, videosHow: 'separately', videosNotSaved: 9 }), ['1 video not saved yet'], 'never more than were left out')
})

test('#479: a canceled download keeps its own line, with the videos it left out, and the list shows when each ended', () => {
  const canceled: BatchProgress = { ...base, albumTitle: 'Twins: 12–13', current: 19, total: 304, status: 'cancelled', videosLeft: 23, videosHow: 'skipped' }
  assert.equal(endedSummary(canceled), 'Canceled after 19 of 304 · 23 videos skipped')
  const at = new Date(2026, 11, 12, 2, 5).getTime()
  assert.equal(endedSummary({ ...canceled, completedAt: at }, true), `Canceled after 19 of 304 · 23 videos skipped · ${endedAt({ completedAt: at })}`)
  assert.ok(!endedSummary({ ...canceled, completedAt: at }).includes(endedAt({ completedAt: at })!), "the bar's own line leaves the time out")
})

test('#479: a download is stamped when it ends, not when the next one starts; canceled ones stay in the list; one closed with × stays closed', () => {
  const page = src('src/renderer/pages/MainPage.tsx')
  // One that couldn't start counts as ended too (#350)
  assert.match(page, /if \(p\.status !== 'running'\) p = \{ \.\.\.p, completedAt: Date\.now\(\) \}/)
  assert.match(page, /if \(prev && prev\.status !== 'running' && !dismissedRef\.current && !sameAgain\) setCompletedBatches\(old => \[prev, \.\.\.old\]\)/)
  assert.match(src('src/main/index.ts'), /lastBatchProgress = null    \/\/ it has ended/, 'nothing more is sent about it')
  assert.ok(!page.includes('completedAt: Date.now() }, ...old'), 'no stamp at the next start')
  assert.match(page, /const handleBatchDismiss = useCallback\(\(\) => \{ dismissedRef\.current = true; setBatchProgress\(null\) \}, \[\]\)/)
  const bar = src('src/renderer/components/DownloadQueueBar.tsx')
  assert.ok(!bar.includes('CANCEL_DISMISS_MS') && !bar.includes('dismissTimer'), 'a canceled download no longer vanishes after 10 seconds')
  assert.match(bar, /<span style=\{styles\.batchMeta\}>\{endedSummary\(b, true\)\}<\/span>/, 'each row in the list shows its time')
  assert.match(bar, /\{\(isDone \|\| isCancelled \|\| isError\) && progress && endedSummary\(progress, true\)\}/, 'and so does the newest')
})

test('#473: the videos note is read when the download ends, from which originals are really saved, and goes to the bar too', () => {
  const main = src('src/main/index.ts')
  const fn = main.slice(main.indexOf('function videoNote('), main.indexOf('type BatchJob = '))
  assert.match(fn, /return \(\) => \{/, 'worked out at the end, not when the download starts')
  assert.match(fn, /const saved = savedOriginals\(ids\)/)
  assert.equal((main.match(/videoNote: videoNote\(job\.videos, /g) ?? []).length, 3, 'album, selected and photostream downloads')
  assert.equal((src('src/main/downloadRun.ts').match(/\.\.\.\(plan\.videoNote\?\.\(\) \?\? \{\}\)/g) ?? []).length, 2, 'the bar and the history, however it ended')
  assert.match(src('src/renderer/pages/MainPage.tsx'), /count: leftOut\.length, ids: leftOut \}/, 'a list of photos sends which videos it left out')
})

test('#473: Download history keeps how many videos were not saved yet', () => {
  openDatabase('fixpass328@N00')
  writeBatchLog({ createdAt: Date.now(), source: 'Test with videos', sourceType: 'album', total: 4, downloaded: 2, skippedCollision: 0, failed: 0, status: 'complete', videosLeft: 2, videosHow: 'separately', videosNotSaved: 1 })
  writeBatchLog({ createdAt: Date.now() + 1, source: 'Twins', sourceType: 'album', total: 4, downloaded: 2, skippedCollision: 0, failed: 0, status: 'complete', videosLeft: 3, videosHow: 'skipped', videosNotSaved: 3 })
  const log = getBatchLog()
  assert.equal(log.find(e => e.source === 'Test with videos')?.videosNotSaved, 1)
  assert.equal(log.find(e => e.source === 'Twins')?.videosNotSaved, undefined, 'skipped videos are never "not saved yet"')
  assert.match(src('src/renderer/components/HistoryPanel.tsx'), /' go to Health Check \\u203a Backup \\u203a Video originals\.'/)
})

test('#480: Refresh sits at the far right on Photostream, Albums and Collections', () => {
  const albums = src('src/renderer/components/AlbumList.tsx')
  assert.ok(albums.indexOf("<Icon name=\"refresh\" />") > albums.indexOf('<GridIcon size={v} />'), 'Albums: after the view buttons')
  const cols = src('src/renderer/components/CollectionList.tsx')
  assert.match(cols, /\}, \[reloadKey\]\)/, 'Collections loads again when Refresh is pressed')
  assert.match(cols, /\{refreshBtn\}\n\s*<\/div>/, 'Collections: the last thing in its toolbar')
  assert.match(cols, /if \(reloadKey > 0 && !error\) setRefreshNote\('Couldn\\u2019t refresh the collection list\. Check your connection and try again\.'\)/, 'a failed refresh keeps the list and says so')
})

test('#481: the photo page says Clear download record, and that the file is not touched', () => {
  const s = src('src/renderer/components/PhotoDetail.tsx')
  assert.match(s, /title="Forget that this photo was downloaded\. Your file on your Mac isn\\u2019t touched\.">\n\s*Clear download record\n/)
  assert.ok(!/>\n\s*Reset\n\s*<\/button>/.test(s))
})

test('Video originals follows a clear of download records (it kept showing originals as saved)', () => {
  assert.match(src('src/renderer/components/VideoOriginalsList.tsx'), /window\.flickrAPI\.onRecordsChanged\(\(\) => \{ if \(t\) clearTimeout\(t\); t = setTimeout\(\(\) => \{ void load\(\)/)
})

test('code review, 12 Dec: the videos note counts only the videos a privacy level let in; list rows keep Show in Finder; Collections can retry a failed load', () => {
  const main = src('src/main/index.ts')
  assert.match(main, /const inPrivacy = !privacyFilter \|\| privacyFilter === 'all' \? all : all\.filter\(p => privacyLevelOf\(p\) === privacyFilter\)/)
  assert.match(main, /videoNote: videoNote\(job\.videos, mediaType, inPrivacy\)/)
  // Show in Finder only when files are really there (3.46): never for a ZIP that wasn't saved
  assert.match(src('src/renderer/components/DownloadQueueBar.tsx'), /const bFolder = folderOf\(b\)/)
  assert.match(src('src/renderer/components/DownloadQueueBar.tsx'), /return b\.saveFolder && savedCount\(b\) > 0 \? b\.saveFolder : null/)
  assert.match(src('src/renderer/components/CollectionList.tsx'), /<p style=\{styles\.message\}>\{error\}<\/p>\{refreshBtn\}/)
  assert.ok(!src('src/renderer/components/HistoryPanel.tsx').includes('The save window was stopped before'), 'the tip holds even if the window was still going')
})

test('clearing download records says it also forgets saved video originals (Wally, 12 Dec: it should, and should say so)', () => {
  assert.equal((src('src/renderer/components/HistoryPanel.tsx').match(/Videos will show as not saved in Video originals\./g) ?? []).length, 4)
  assert.match(src('src/renderer/pages/MainPage.tsx'), /\{\(selectedAlbum\.videoCount \?\? 0\) > 0 && ' Videos will show as not saved in Video originals\.'\}/)
})

test('#482: opened from a list, "This one is fine" always moves to the next photo and says so; opened alone it closes', () => {
  const s = src('src/renderer/components/EditTextCard.tsx')
  assert.match(s, /try \{ await fine!\.mark\(target\.photoId\); if \(walk\) await advance\(\); else onClose\(\) \}/, 'not only after a Save and next or Skip')
  assert.match(s, /const fineText = kept \? `Keep \\u201c\$\{keptLabel\(kept\)\}` : fine\?\.label \?\? '', fineEnd = `\$\{kept \? '\\u201d' : ''\}\$\{walk \? ', next' : ''\}`/)
  assert.ok(!s.includes('if (walking) await advance(); else onClose()'))
})

test('#482: the spelling link names the word it keeps, so it cannot read as approving the fix filled in above', () => {
  const on = 'Paris - Notre Dame: Monument funéraire du Hyacinthe-Louis de Quélen'
  assert.equal(keptSpelling(on, 'Paris - Notre Dame: Monument funéraire du Hyacinthe-Louis de Queen'), 'Quélen')
  assert.equal(keptSpelling('Teh big Brigde', 'The big Bridge'), null, 'two words: the general wording')
  assert.equal(keptSpelling('Same title', 'Same title'), null)
})

test('#482: hovering the named link says it covers every title with the word, and changes nothing on Flickr', () => {
  assert.match(src('src/renderer/components/EditTextCard.tsx'), /title=\{kept \? `Accept \\u201c\$\{kept\}\\u201d as a correct spelling in every title that has it\. Nothing is changed on Flickr\.` : 'Marks this photo fine, so it leaves this list\. Nothing is changed on Flickr\.'\}/)
})

test('#482 Option B (moved controls, confirmed by Wally): Keep … next sits at the left of the bottom row; the right-hand buttons keep their order', () => {
  const s = src('src/renderer/components/EditTextCard.tsx')
  assert.match(s, /foot = <>\{fineFoot\}\{leaveButton\}\{saveButton\(!walk \|\| !walking\)\}\{walk && nextButton\(walking\)\}<\/>/)
  assert.match(s, /fineFoot: \{ display: 'flex', alignItems: 'center', gap: 8, marginRight: 'auto'/, 'pushed to the left, apart from Cancel, Save and Save and next')
  assert.match(s, /const fineFoot = fine && loaded && \(\n\s*<span style=\{styles\.fineFoot\}><span style=\{\{ \.\.\.styles\.hint, whiteSpace: 'nowrap' \}\}>\{fine\.label === 'This spelling is fine' \? 'Not a typo\?' : 'Nothing to fix\?'\}<\/span><button style=\{styles\.fineButton\}/, 'a real button, not a gray link')
  assert.ok(!s.includes('fineLine'), 'no longer under the suggestion or the description')
  assert.match(s, /<div style=\{styles\.sugPanel\}>/, 'the suggestion has a panel with room to read')
})

test('#482: a long word is cut to 20 letters with … so the bottom row stays on one line; the hover keeps the whole word', () => {
  assert.equal(keptLabel('Christe'), 'Christe')
  assert.equal(keptLabel('Hyacinthe-Louis'), 'Hyacinthe-Louis')
  assert.equal(keptLabel('Erzsébetvárosiakkal'), 'Erzsébetvárosiakkal', '19 letters, accents count as one')
  assert.equal(keptLabel('Szentendreiszigetiekkel'), 'Szentendreiszigetie\u2026')
  assert.equal(Array.from(keptLabel('Szentendreiszigetiekkel')).length, 20)
  assert.equal(keptSpelling('Visit Szentendreiszigetiekkel', 'Visit Szentendreiszigetiekel'), 'Szentendreiszigetiekkel', 'a long word is still named, not dropped')
  assert.match(src('src/renderer/components/EditTextCard.tsx'), /title=\{kept \? `Accept \\u201c\$\{kept\}\\u201d/, 'the hover names it in full')
})
