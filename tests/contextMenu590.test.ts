import test from 'node:test'
import assert from 'node:assert/strict'
import { contextItems } from '../src/main/contextMenu'

// #590: every window gets a right-click menu, so selected words can be copied
const flags = { canCut: true, canCopy: true, canPaste: true, canUndo: false, canRedo: false, canDelete: true, canSelectAll: true, canEditRichly: false }
const what = (items: ReturnType<typeof contextItems>): string[] => items.map(i => i.role ?? i.label ?? i.type ?? '')

test('selected words offer Copy and Look Up; a link offers Copy Link; a text box offers Cut, Copy and Paste', () => {
  assert.deepEqual(what(contextItems({ selectionText: 'Pearl Harbor', isEditable: false, linkURL: '', editFlags: flags }, () => undefined, () => undefined)), ['copy', 'Look Up “Pearl Harbor”', 'separator', 'selectAll'])
  let copied = ''
  const link = contextItems({ selectionText: '', isEditable: false, linkURL: 'https://www.flickr.com/photos/x/1', editFlags: flags }, u => { copied = u })
  assert.deepEqual(what(link), ['Copy Link', 'separator', 'selectAll'])
  ;(link[0].click as () => void)()
  assert.equal(copied, 'https://www.flickr.com/photos/x/1')
  assert.deepEqual(what(contextItems({ selectionText: '', isEditable: true, linkURL: '', editFlags: flags }, () => undefined)), ['cut', 'copy', 'paste', 'separator', 'selectAll'])
  assert.deepEqual(what(contextItems({ selectionText: '', isEditable: false, linkURL: 'file:///x', editFlags: flags }, () => undefined)), ['selectAll'], 'only web links are offered')
})

test('#503: the Spelling languages boxes under the three checks follow each other', async () => {
  const src = (await import('node:fs')).readFileSync('src/renderer/components/SpellingLanguages.tsx', 'utf8')
  assert.match(src, /window\.dispatchEvent\(new CustomEvent\(LANGUAGES_CHANGED, \{ detail: next \}\)\)/)
  assert.match(src, /window\.addEventListener\(LANGUAGES_CHANGED, follow\)/)
})

test('3.35: a new check is New until its list is opened once, or for 30 days', async () => {
  ;(globalThis as { window?: unknown }).window ??= { addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true }
  const { isNewCheck, NEW_CHECK_IDS } = await import('../src/renderer/ui/newChecks')
  for (const id of ['photos:mayBePrivate', 'tags:placetag', 'tags:twocaps', 'tags:pairs']) assert.ok(NEW_CHECK_IDS.includes(id), id)   // every check with an added version (3.36 adds more)
  const day = 86_400_000, now = 100 * day
  assert.equal(isNewCheck('tags:twocaps', { 'tags:twocaps': { first: now - 29 * day } }, now), true)
  assert.equal(isNewCheck('tags:twocaps', { 'tags:twocaps': { first: now - 31 * day } }, now), false, 'after 30 days')
  assert.equal(isNewCheck('tags:twocaps', { 'tags:twocaps': { first: now, opened: true } }, now), false, 'once opened')
  assert.equal(isNewCheck('tags:typo', {}, now), false)
})

test('3.35 UAT: Tune checks has a Find a check box that narrows the list by name, description or details', async () => {
  const src = (await import('node:fs')).readFileSync('src/renderer/components/TuneChecks.tsx', 'utf8')
  assert.match(src, /placeholder="Find a check"/)
  assert.match(src, /\[r\.name, r\.blurb, logicOf\(r\.id\) \?\? ''\]\.some\(t => t\.toLowerCase\(\)\.includes\(findText\)\)/)
})

test('3.35 UAT: Off checks stay in Tune checks, dimmed and last, and a Show menu narrows to Issue, Warning or Off', async () => {
  const src = (await import('node:fs')).readFileSync('src/renderer/components/TuneChecks.tsx', 'utf8')
  assert.match(src, /aria-label="Show which checks"/)
  assert.match(src, /\(stateOf\(a\.id\) === 'off' \? 1 : 0\) - \(stateOf\(b\.id\) === 'off' \? 1 : 0\)/)
  assert.match(src, /now === 'off' \? \{ opacity: 0\.55 \}/)
})

test('3.35 cold read: the line when no check is listed names the Show choice and what to do', async () => {
  const { noneText } = await import('../src/renderer/components/TuneChecks')
  assert.equal(noneText('all', 'venue'), 'No check mentions "venue".')
  assert.equal(noneText('optional', 'venue'), 'None of the Warning checks mention "venue". Choose All checks to search them all.')
  assert.equal(noneText('off', 'venue'), 'None of the checks turned off mention "venue". Choose All checks to search them all.')
  assert.equal(noneText('off', ''), 'No checks are turned off.')
  assert.equal(noneText('on', ''), 'No checks are set to Issue.')
})
