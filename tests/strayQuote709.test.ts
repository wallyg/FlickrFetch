// Odd characters finds a single quote with no partner (#709), and leaves apostrophes that belong
import test from 'node:test'
import assert from 'node:assert/strict'
import { oddReason, strayQuoteAt, withoutStrayQuote } from '../src/shared/oddTags'

test('a single quote left at the end or in the middle of a name is a stray quote mark', () => {
  const fixes: [string, string][] = [
    ["Tower'", 'Tower'], ["town of clinton'", 'town of clinton'], ["What are you Making?'", 'What are you Making?'], ["mi'", 'mi'], ["café'", 'café'],
    ["Father's Day' card art", "Father's Day card art"], ["Baha'i' House of Worship", "Baha'i House of Worship"], ["Lynn O''Neal", "Lynn O'Neal"],
    // Only words the name already has come after the quote: the start of the next piece, so it goes too
    ["Jonathan Netanyahu Memorial' Jonathan", 'Jonathan Netanyahu Memorial'], ["Mecca & Sons Trucking Co.' Mecca", 'Mecca & Sons Trucking Co.'], ["Saint gabriel' saint", 'Saint gabriel']
  ]
  for (const [raw, fixed] of fixes) { assert.equal(oddReason(raw), 'stray quote mark', raw); assert.equal(withoutStrayQuote(raw), fixed, raw) }
})

test('apostrophes that belong are left alone', () => {
  for (const ok of ["Joe's", "O'Neill", "guss'", "murrays'", "chavez' catch", "Sailors' Memorial", "Smokin'", "Free Fallin'", "Dunkin' Donuts", "Man o' War", "Marie de' Medici", "Place d' Armes",
    "Pok Ta' Pok", "Strike Rock N' Bowl", "good ol' charlie brown", "Twin 6' Hearts", "Miles Gilbert 'Tim' Horton", "edgar 'daddy' allen", "Chip 'n' Dale", "'wichcraft",
    "'56 Bel Air", "'Ola 'Awa", "'Ete'eleualani", "Maison de L' Inopos", "Musée d'Orsay", "Hawai'i", '']) {
    assert.equal(strayQuoteAt(ok), -1, ok); assert.equal(withoutStrayQuote(ok), ok, ok)
  }
})
