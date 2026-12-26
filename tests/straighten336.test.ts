import test from 'node:test'
import assert from 'node:assert/strict'
import { straightTag, straightTitle, straightDescription, straightNote, straightTitleNote } from '../src/shared/straighten'

// #485 (3.36): what FlickrFetch saves to Flickr uses straight marks, one-piece accents and no hidden marks

const TWO_PIECE = 'Dali\u0301'

test('a tag gets straight apostrophes and quotes, hyphens for long dashes, one-piece accents and no hidden marks', () => {
  assert.equal(straightTag('Original McDonald’s'), "Original McDonald's")
  assert.equal(straightTag('“Blue Hour”'), '"Blue Hour"')
  assert.equal(straightTag('Wilkes–Barre'), 'Wilkes-Barre')
  assert.equal(straightTag('Harrisburg—Carlisle'), 'Harrisburg-Carlisle')
  assert.equal(straightTag('Saint\u2011Germain'), 'Saint-Germain', 'a no-break hyphen too')
  assert.equal(straightTag(TWO_PIECE), 'Dalí')
  assert.equal(straightTag('Tel Aviv\u200E'), 'Tel Aviv', 'a left-to-right mark at the end')
  assert.equal(straightTag('\uFE0FValladolid'), 'Valladolid', 'an emoji marker at the start')
  assert.equal(straightTag('V\uFE0Falladolid'), 'Valladolid', 'an emoji marker inside a word')
})

test('what is left alone: the Hawaiian ʻokina (a letter), a heart\'s emoji marker, joined emoji, and plain text', () => {
  assert.equal(straightTag('Hawaiʻi'), 'Hawaiʻi')
  assert.equal(straightTag('I \u2764\uFE0F NY'), 'I \u2764\uFE0F NY')
  assert.equal(straightTag('\u2764\uFE0F\u200D\uD83D\uDD25'), '\u2764\uFE0F\u200D\uD83D\uDD25')
  assert.equal(straightTag("Musée d'Orsay"), "Musée d'Orsay")
})

test('a title keeps its long dashes; everything else as for tags', () => {
  assert.equal(straightTitle('Paris – Marais: Macy’s'), "Paris – Marais: Macy's")
  assert.equal(straightTitle('NY - Saratoga Springs: Caffe\u0300 Lena'), 'NY - Saratoga Springs: Caffè Lena')
})

test('a description changes only outside link code', () => {
  assert.equal(straightDescription('It’s <a href="https://x.org/it’s">“here”</a>'), 'It\'s <a href="https://x.org/it’s">"here"</a>')
})

test('the note says what was straightened, or nothing when nothing was', () => {
  assert.equal(straightNote('Macy’s', 'tag'), "Saved to Flickr with a straight apostrophe (') in place of ’, so it matches the usual way of typing it.")
  assert.equal(straightNote('Wilkes–Barre', 'tag'), "Saved to Flickr with a hyphen (-) in place of the long dash, so it matches the usual way of typing it.")
  assert.equal(straightNote('“Blue Hour”', 'title'), 'Saved with straight quote marks (") in place of “ ”, to match the titles FlickrFetch saves and show correctly in older apps.')
  assert.equal(straightNote(TWO_PIECE, 'description'), 'Saved with accents joined to their letters (they look the same), to match what FlickrFetch saves and show correctly in older apps.')
  assert.equal(straightNote('Macy’s “Blue”', 'title'), 'Saved with straight marks in place of curly ones, to match the titles FlickrFetch saves and show correctly in older apps.')
  assert.equal(straightTitleNote('Macy’s “Blue”'), 'Curly marks are saved as straight ones.')
  assert.equal(straightTitleNote(TWO_PIECE), 'Accents are joined to their letters (they look the same).')
  assert.equal(straightTitleNote('Paris – Marais'), '')
  assert.equal(straightNote('Paris – Marais', 'title'), '', 'a title keeps its long dash')
  assert.equal(straightNote("Macy's", 'title'), '')
})
