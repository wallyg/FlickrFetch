import test, { before } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { clearFineReason, fineReasonsFor, setFineReason } from '../src/main/fineReasons'
import { openDatabase } from '../src/main/database'

before(() => { openDatabase('review330@N00') })

// Guards for the fixes from the 3.30 code review

test('3.30 review: Undo of a fine mark clears it first, then puts an In plan row back in the plan', () => {
  for (const file of ['AuditPanel', 'HealthPanel', 'AlbumsPanel', 'DuplicatesList']) {
    const src = readFileSync(`src/renderer/components/${file}.tsx`, 'utf8')
    const from = file === 'AlbumsPanel' ? src.indexOf('const mark = ') : 0   // its fit checks save photos: the reason goes there in one step (albumFit.test.ts)
    const undo = src.slice(src.indexOf('undo: () =>', from), src.indexOf('undo: () =>', from) + 600)
    assert.match(undo, /status: 'open' \}\);? if \([a-z]+\.status === 'plan'\) await/, `${file}: open first, then plan, so twins and reasons are cleared`)
    assert.doesNotMatch(undo, /status === 'plan' \? 'plan' : 'open'/, `${file}: no straight jump back to plan`)
  }
})

test('3.30 review: every Cancel and Close of Edit tag goes through close(), so edited tags leave the Tags tray', () => {
  const src = readFileSync('src/renderer/components/EditTagCard.tsx', 'utf8')
  assert.doesNotMatch(src, /onClick=\{\(\) => onClose\(\)\}/)
  assert.match(src, /const close = \(\): void => \{ noteEdited\(\); onClose\(/)
})

test('3.30 review: Esc that closes the Plan box is marked handled, so it does not clear the selected rows', () => {
  const plan = readFileSync('src/renderer/components/PlanBox.tsx', 'utf8')
  assert.match(plan, /e\.preventDefault\(\); setOpen\(false\)/)
  assert.match(plan, /addEventListener\('keydown', esc, true\)/, 'heard before the tray’s own Esc')
  const tray = readFileSync('src/renderer/components/SelectBar.tsx', 'utf8')
  assert.match(tray, /e\.defaultPrevented/)
})

test('3.30 review: the tray’s organizer button gathers the photos itself when they are still being counted', () => {
  const src = readFileSync('src/renderer/components/AuditPanel.tsx', 'utf8')
  assert.match(src, /ids=\{\(\) => tickIds \?\? Promise\.all\(/)
})

test('3.30 review: a key press on a row button does nothing while the list updates (#436)', () => {
  const src = readFileSync('src/renderer/components/AuditPanel.tsx', 'utf8')
  assert.match(src, /style=\{updating \? styles\.waiting : styles\.asIs\} onClickCapture=\{updating \?/)
})

test('3.30 review: reasons show on a Marked fine list longer than 500 rows', () => {
  const keys = Array.from({ length: 620 }, (_, i) => `typo|review-tag-${i}`)
  setFineReason({ checkId: 'tags:typo', key: keys[610], label: 'review-tag-610', reason: 'A real word' })
  setFineReason({ checkId: 'tags:typo', key: keys[3], label: 'review-tag-3', reason: 'Other', note: 'My own words' })
  const got = fineReasonsFor('tags:typo', keys)
  assert.equal(got[keys[610]], 'A real word', 'row 611 still gets its reason')
  assert.equal(got[keys[3]], 'My own words', 'Other shows what you typed')
  assert.equal(Object.keys(got).length, 2, 'only the keys asked about')
  assert.deepEqual(fineReasonsFor('tags:typo', ['typo|not-there']), {})
  clearFineReason('tags:typo', keys[610]); clearFineReason('tags:typo', keys[3])
})

test('3.30 review: the title-word list is kept between reads until something it depends on changes', () => {
  const src = readFileSync('src/main/titleSpelling.ts', 'utf8')
  assert.match(src, /if \(typoMemo && typoMemo\.s === s && typoMemo\.key === memoKey\) return typoMemo\.words/)
  assert.match(src, /const memoKey = `\$\{s\.stamp\}\|\$\{s\.flagged\.size\}\|\$\{s\.pending\.length\}\|\$\{\[\.\.\.ok\]\.sort\(\)\.join\(','\)\}`/, 'accepting a word changes the key')
})
