import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fineLead, fineSaved, shortLabel } from '../src/renderer/ui/fineReason'

// The bar after "This one is fine" says what was marked and what was saved, because the row has already left the list (#319).

test('the question names what was marked and the check', () => {
  assert.equal(fineLead('FiDidowntown', 'Run-ons'), 'Marked "FiDidowntown" fine (Run-ons). Why is it fine?')
  assert.equal(fineLead('', undefined), 'Marked fine. Why is it fine?')
})

test('a long name is cut to one line with an ellipsis, a short one is left alone', () => {
  assert.equal(shortLabel('Short'), 'Short')
  const long = shortLabel('A very long album title that would push the whole bar onto two lines and beyond')
  assert.ok(long.length <= 40 && long.endsWith('…'))
})

test('the saved line says what was marked and the reason, or the note typed under Other', () => {
  assert.equal(fineSaved('FiDidowntown', 'A real word or name'), 'Reason saved: A real word or name. "FiDidowntown" is marked fine.')
  assert.equal(fineSaved('FiDidowntown', 'Other', ' a street name '), 'Reason saved: a street name. "FiDidowntown" is marked fine.')
})

// The class of mistake this prevents: the bar going back to a bare "Marked fine" that does not say what
test('the bar builds its wording from the name it was given', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/components/FineReasonHost.tsx'), 'utf8')
  assert.match(src, /fineLead\(ask\.label/)
  assert.match(src, /fineSaved\(ask\.label/)
})

test('a note that already ends with a full stop does not end the saved line with two', () => {
  assert.equal(fineSaved('Paris', 'Other', 'I will fix this later.'), 'Reason saved: I will fix this later. "Paris" is marked fine.')
  assert.equal(fineSaved('Paris', 'Other', 'maybe...  '), 'Reason saved: maybe. "Paris" is marked fine.')
})

test('the saved line stays up long enough to read, and "Other" has one name everywhere', () => {
  const src = readFileSync(join(process.cwd(), 'src/renderer/components/FineReasonHost.tsx'), 'utf8')
  assert.match(src, /SAVED_MS = 3500/)
  assert.doesNotMatch(src, /save\('Other'/)
})

test('after Undo the bar names the row that came back, and says when its reason went too (3.30 fresh-eyes read)', async () => {
  const { fineUndone } = await import('../src/renderer/ui/fineReason')
  assert.equal(fineUndone('Bronx Zoo', false), '"Bronx Zoo" is back on the list.')
  assert.equal(fineUndone('Bronx Zoo', true), '"Bronx Zoo" is back on the list. Its reason was removed.')
})
