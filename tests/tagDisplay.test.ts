import test from 'node:test'
import assert from 'node:assert/strict'
import { pickDisplay } from '../src/main/tagIndex'

// Which spelling of a tag is shown (#392). Flickr gives every spelling you have typed, without saying how often.

test('a Caps Lock slip is passed over for the same name typed properly', () => {
  assert.equal(pickDisplay(['New YOrk', 'New York', 'new york']), 'New York')
  assert.equal(pickDisplay(['LOndon', 'London', 'london']), 'London')
  assert.equal(pickDisplay(['Smith, JOnes & Co', 'Smith, Jones & Co', 'smith, jones & co']), 'Smith, Jones & Co')
})

test('a name that is only odd or all lower case otherwise keeps its capitals', () => {
  assert.equal(pickDisplay(['soho', 'SoHo']), 'SoHo')
  assert.equal(pickDisplay(['loft', 'LOft']), 'LOft')
  assert.equal(pickDisplay(['djs', 'Djs', 'DJs']), 'DJs')
  assert.equal(pickDisplay(['ExPo']), 'ExPo')
})

test('as before: spaces first, then more capitals', () => {
  assert.equal(pickDisplay(['NewYork', 'new york']), 'new york')
  assert.equal(pickDisplay(['New york', 'New York']), 'New York')
})

test('a name styled with two capitals on purpose is not a Caps Lock slip; real slips still are (#397)', async () => {
  const { styledName, hasCapsSlip } = await import('../src/main/tagIndex')
  const words = new Set(['jasper', 'harbor', 'wall', 'philip', 'zero', 'mike', 'mart', 'rex', 'robots', 'ist'])
  for (const w of ['SFist', 'DCist', 'NYer', 'BMike', 'TRex', 'KMart', 'RRobots']) assert.equal(styledName(w, words), true, w)
  for (const w of ['JAsper', 'HArbor', 'WAll', 'PHilip', 'ZEro', 'HAupt', 'LExington', 'SAntorini']) assert.equal(styledName(w, words), false, w)
  assert.equal(hasCapsSlip('Pearl HArbor', words), true)
  assert.equal(hasCapsSlip('Brandan BMike Odums', words), false)
  assert.equal(hasCapsSlip('SFist', words), false)
})
