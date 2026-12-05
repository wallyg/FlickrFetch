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
