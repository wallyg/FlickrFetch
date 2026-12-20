import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptyKind } from '../src/renderer/ui/listCount'
import { tagPageUrl } from '../src/shared/tagLink'
import { watchStart } from '../src/main/startWatch'
import { addIgnore, addNotRule, removeNotRule, readNotRules, readIgnores, PENDING_IGNORES } from '../src/main/myAudits'

// Code review of 3.27 (9 Dec, high): the seven findings, each shown failing first.
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('1. an empty list under a Reason filter is "matches the filter", never the all-clear', () => {
  assert.equal(emptyKind('open', false), 'clear')
  assert.equal(emptyKind('open', true), 'filtered', 'search, year or Reason')
  assert.equal(emptyKind('plan', true), 'filtered')
  assert.equal(emptyKind('plan', false), 'plan')
  assert.equal(emptyKind('fine', false), 'fine')
  for (const [file, reason] of [['AuditPanel', 'emptyKind(status, !!search || narrowed)'], ['HealthPanel', 'REASON_MENU[condition] && reason'], ['AlbumsPanel', "condition === 'misfit' && reason"]]) {
    const s = src(`src/renderer/components/${file}.tsx`)
    assert.match(s, /emptyKind\(status, /, file)
    assert.ok(s.includes(reason), `${file} counts its Reason menu as a filter`)
  }
})

test('3 and 6. "Not a rule" keeps one line per dismissed suggestion, beside the photo ignores', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ff-audits-'))
  assert.equal(addIgnore(folder, 'Web addresses used as tags', '479917101', 'A title'), true)
  assert.equal(addNotRule(folder, 'Spring Break > Europe'), true)
  assert.equal(addNotRule(folder, 'Spring Break > Europe'), true, 'twice is once')
  assert.equal(addNotRule(folder, 'Two\nlines'), true, 'made one line')
  assert.equal(addNotRule(folder, ''), false)
  const file = readFileSync(join(folder, PENDING_IGNORES), 'utf8').split('\n')
  assert.ok(file.includes('not a rule: Spring Break > Europe'))
  assert.deepEqual(readNotRules(folder), ['Spring Break > Europe', 'Two lines'])
  assert.deepEqual(readIgnores(folder).map(r => r.photo), ['479917101'], 'photo ignores are kept')
  addIgnore(folder, 'Another list', '5', '')
  assert.deepEqual(readNotRules(folder), ['Spring Break > Europe', 'Two lines'], 'writing an ignore keeps the not-a-rule lines')
  assert.equal(removeNotRule(folder, 'Two lines'), true)
  assert.deepEqual(readNotRules(folder), ['Spring Break > Europe'])
  assert.match(src('src/preload/audits.ts'), /notRule:/)
})

test('4. an accented tag links to a Flickr search of that tag, not of every word', () => {
  assert.equal(tagPageUrl('12345678@N00', 'café'), 'https://www.flickr.com/search/?user_id=12345678%40N00&tags=caf%C3%A9&view_all=1')
})

test('4b. a garbled tag in a checklist goes to the same tag search, not one photo', () => {
  assert.match(src('src/main/tagAudit.ts'), /if \(owner\) return tagSearchUrl\(owner, flickrForm\(display\)\)/)
})

test('5. the late show is only for a window that never got ready, not one you hid', () => {
  const jobs: (() => void)[] = []
  let ready = true, shown = 0, reloads = 0
  watchStart({ getURL: () => 'about:blank', reload: () => { reloads++ }, show: () => { shown++ }, isVisible: () => false, ready: () => ready }, (_ms, run) => { jobs.push(run) })
  jobs.forEach(j => j())
  assert.equal(shown, 0, 'ready-to-show came; you hid it (Cmd+H)')
  assert.equal(reloads, 0)
  ready = false
  const jobs2: (() => void)[] = []
  watchStart({ getURL: () => 'about:blank', reload: () => { reloads++ }, show: () => { shown++ }, isVisible: () => false, ready: () => ready }, (_ms, run) => { jobs2.push(run) })
  jobs2.forEach(j => j())
  assert.equal(reloads, 1)
  assert.equal(shown, 1)
})

test('7. the audits window opens only its own page; other local files open in their app', () => {
  const s = src('src/main/myAudits.ts')
  assert.match(s, /pathToFileURL\(page\)/)
  assert.match(s, /shell\.openPath\(fileURLToPath\(url\)\)/)
})
