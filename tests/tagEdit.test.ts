import test from 'node:test'
import assert from 'node:assert/strict'
import { parseNewTags, addTypedTags, replaceOnPhoto, tagsParam, MAX_TAGS_PER_PHOTO } from '../src/shared/tagEdit'

// What an edit does to one photo's tags (#311).

test('typed and pasted tags: commas, new lines and quotes all work', () => {
  assert.deepEqual(parseNewTags('nyc, new york city'), ['nyc', 'new york city'])
  assert.deepEqual(parseNewTags('nyc; ny\nbig apple'), ['nyc', 'ny', 'big apple'])
  assert.deepEqual(parseNewTags('nyc "new york" ny'), ['nyc', 'new york', 'ny'])
  assert.deepEqual(parseNewTags('“nyc” “new york”'), ['nyc', 'new york'])
  assert.deepEqual(parseNewTags('  '), [])
  assert.deepEqual(parseNewTags('"a", , "b"'), ['a', 'b'])
})

test('two typed tags that are the same tag on Flickr are added once, and it says so', () => {
  const r = addTypedTags([], ['New York', 'newyork', 'paris'])
  assert.deepEqual(r.list, ['New York', 'paris'])
  assert.equal(r.notes.length, 1)
  assert.match(r.notes[0], /same tag as “New York”/)
  assert.deepEqual(addTypedTags([], ['a', 'a']).notes, [])   // the very same spelling needs no note
})

test('rename: the old tag comes off in any spelling, the new one goes on, everything else stays in place', () => {
  const r = replaceOnPhoto(['sunset', 'NYC', 'beach'], ['nyc'], ['New York City'])
  assert.deepEqual(r.next, ['sunset', 'beach', 'New York City'])
  assert.equal(r.changed, true)
  assert.equal(replaceOnPhoto(['sunset', 'New York', 'beach'], ['newyork'], ['nyc']).next.join(','), 'sunset,beach,nyc')
})

test('split: one tag becomes several; merge: a new tag the photo already has is not added again', () => {
  assert.deepEqual(replaceOnPhoto(['Kantō'], ['kantō'], ['Kanto', 'Japan']).next, ['Kanto', 'Japan'])
  assert.deepEqual(replaceOnPhoto(['nyc', 'new york city'], ['nyc'], ['New York City']).next, ['new york city'])
})

test('keeping the old tag as one of the new ones adds the others; a photo that already has them is left alone', () => {
  assert.deepEqual(replaceOnPhoto(['Kantō', 'x'], ['kantō'], ['Kantō', 'Kanto']).next, ['x', 'Kantō', 'Kanto'])
  const done = replaceOnPhoto(['x', 'Kantō', 'Kanto'], ['kantō'], ['Kantō', 'Kanto'])
  assert.equal(done.changed, false)
})

test('a photo that does not have the tag is untouched', () => {
  const r = replaceOnPhoto(['a', 'b'], ['nyc'], ['x'])
  assert.deepEqual(r.next, ['a', 'b'])
  assert.equal(r.changed, false)
})

test('a spelling fix keeps the tag and puts the typed spelling on it', () => {
  const r = replaceOnPhoto(['SunsetBeach', 'x'], ['sunsetbeach'], ['Sunset Beach'])
  assert.deepEqual(r.next, ['x', 'Sunset Beach'])
  assert.equal(r.changed, true)
  // already spelled that way: nothing to do
  assert.equal(replaceOnPhoto(['Sunset Beach'], ['sunsetbeach'], ['Sunset Beach']).changed, false)
})

test('an empty list takes the tag off and nothing goes on', () => {
  assert.deepEqual(replaceOnPhoto(['a', 'nyc'], ['nyc'], []).next, ['a'])
})

test('machine tags and other tags come through untouched', () => {
  const r = replaceOnPhoto(['geo:lat=40.7', 'nyc', 'taxi'], ['nyc'], ['New York'])
  assert.deepEqual(r.next, ['geo:lat=40.7', 'taxi', 'New York'])
})

test('a photo that would pass 75 tags is flagged so nothing is written to it', () => {
  const many = Array.from({ length: MAX_TAGS_PER_PHOTO }, (_, i) => `t${i}`)
  assert.equal(replaceOnPhoto([...many.slice(0, MAX_TAGS_PER_PHOTO - 1), 'old'], ['old'], ['a', 'b']).overLimit, true)
  assert.equal(replaceOnPhoto([...many.slice(0, MAX_TAGS_PER_PHOTO - 1), 'old'], ['old'], ['a']).overLimit, false)
})

test('the list sent to Flickr puts a tag with a space in double quotes', () => {
  assert.equal(tagsParam(['nyc', 'New York', 'Kantō']), 'nyc "New York" Kantō')
  assert.equal(tagsParam([]), '')
})

import { previewReplace } from '../src/shared/tagEdit'

test('the preview counts the photos that carry the tag and how many would change', () => {
  const photos = [['nyc', 'x'], ['nyc', 'newyork'], ['nyc'], ['other']]
  assert.deepEqual(previewReplace(photos, ['nyc'], ['newyork'], false), { photos: 3, willChange: 3, alreadyHave: 0, bothForms: 1 })   // the photo with both only loses nyc (#691)
  // keeping the old tag among the new ones: only photos missing one of the new tags change
  assert.deepEqual(previewReplace([['kantō', 'kanto'], ['kantō']], ['kantō'], ['kantō', 'kanto'], false), { photos: 2, willChange: 1, alreadyHave: 1 })
  // a spelling fix changes every photo that carries the tag
  assert.deepEqual(previewReplace([['sunsetbeach'], ['sunsetbeach', 'a']], ['sunsetbeach'], ['sunsetbeach'], true), { photos: 2, willChange: 2, alreadyHave: 0, respell: true })
  assert.deepEqual(previewReplace([], ['nyc'], ['x'], false), { photos: 0, willChange: 0, alreadyHave: 0 })
})

import { parseTypedEntry } from '../src/shared/tagEdit'
import { readFileSync as readSrc, readdirSync as listSrc } from 'node:fs'
import { join as joinPath } from 'node:path'

test('typing and pasting read tags the same way: a space stays in a tag, separators end one, quotes only group (3.30)', async () => {
  const { readTags, endsATag } = await import('../src/shared/tagEdit')
  const cases: [string, string[]][] = [
    ['New York', ['New York']],                                   // pasted used to split into New · York
    ['"New York"', ['New York']],
    ['New York, Brooklyn', ['New York', 'Brooklyn']],
    ['"New York" Brooklyn', ['New York', 'Brooklyn']],            // typed used to make one chip with a quote mark in it
    ['nyc "new york" brooklyn', ['nyc', 'new york', 'brooklyn']], // a Flickr-style list is read the Flickr way
    ["Musée d'Orsay", ["Musée d'Orsay"]],
    ['Musée d’Orsay', ['Musée d’Orsay']],                         // curly apostrophe left as typed (#484 decides)
    ['“Times Square”', ['Times Square']],
    ['‘Times Square’', ['Times Square']],
    ['a\nb c\nd', ['a', 'b c', 'd']],
    ['a\tb c', ['a', 'b c']],                                     // a tab ends a tag; the space does not
    ["'90s", ["'90s"]],                                           // apostrophes kept, also at the ends
    ["Kings'", ["Kings'"]],
    ['  a  ', ['a']],
    ['big   apple', ['big apple']],                               // the chip is what is sent
    ['"Washington, D.C."', ['Washington, D.C.']],                 // a comma inside quotes stays in the tag
    ['nyc brooklyn sunset', ['nyc brooklyn sunset']],             // no quotes, no separators: one tag
    ['"a", , "b"', ['a', 'b']],
    ['   ', []]
  ]
  for (const [text, tags] of cases) assert.deepEqual(readTags(text).tags, tags, text)
  assert.deepEqual(readTags('bad"tag'), { tags: ['badtag'], strayQuote: true }, 'a stray straight quote is taken out, and said')
  assert.equal(endsATag('"Washington,'), false, 'typing a comma inside an open quote does not finish the tag')
  assert.equal(endsATag('paris,'), true)
  assert.deepEqual(parseTypedEntry('golden gate'), ['golden gate'])
  assert.deepEqual(parseNewTags('golden gate'), ['golden gate'], 'pasted reads the same as typed')
})

// The class of mistake (#315): a tag filter that is a plain text box works differently from every other tag box
test('every place that filters by tags uses the chip tag box, not a plain text box', () => {
  const dir = joinPath(__dirname, '..', 'src', 'renderer')
  const files: string[] = []
  const walk = (d: string): void => { for (const f of listSrc(d, { withFileTypes: true })) { const p = joinPath(d, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx$/.test(f.name)) files.push(p) } }
  walk(dir)
  let found = 0
  for (const file of files) {
    for (const line of readSrc(file, 'utf-8').split('\n')) {
      if (!line.includes('placeholder="paris, travel')) continue
      found++
      assert.ok(/<TagQueryBox/.test(line), `${file} filters by tags with a plain text box; use TagQueryBox from ui/TagBox`)
    }
  }
  assert.ok(found >= 3, 'the tag filters (the shared Tags box, Map, Discover groups) were found')
  // Photostream, an album's photos and someone else's photos use the shared Tags box beside search (3.37)
  for (const f of ['PhotoGrid.tsx', 'AlbumPhotoGrid.tsx', 'DiscoverPeople.tsx']) assert.match(readSrc(joinPath(dir, 'components', f), 'utf-8'), /<TagsSearchBox/, f)
})

// ── Words for the Edit tag card ──
import { photosWord, editMinutes, staysOnPhotos, finishLines, runFraction, stillToDo } from '../src/shared/tagEdit'
import type { TagEditProgress } from '../src/shared/types'
const prog = (o: Partial<TagEditProgress>): TagEditProgress => ({ runId: 1, state: 'done', message: '', total: 10, done: 10, changed: 10, skipped: 0, tooMany: 0, failed: 0, undone: 0, ...o })

test('photo counts read naturally, and a run says how long it takes only by the minute', () => {
  assert.equal(photosWord(1), '1 photo')
  assert.equal(photosWord(2), '2 photos')
  assert.equal(photosWord(1234), '1,234 photos')
  assert.equal(editMinutes(30), 1)
  assert.equal(editMinutes(600), 20)
})

test('a tag that is in both lists stays on the photos, whatever its spelling', () => {
  assert.deepEqual(staysOnPhotos(['NewYork', 'paris'], ['new york', 'travel']), ['NewYork'])
  assert.deepEqual(staysOnPhotos(['a'], ['b']), [])
})

test('the finished screen says what was changed and what was left alone and why', () => {
  assert.deepEqual(finishLines(prog({ changed: 1 })), ['1 photo changed.'])
  assert.deepEqual(finishLines(prog({ changed: 8, skipped: 1, tooMany: 1 })), [
    '8 photos changed.', '1 photo left alone: already right, or carrying tags added by someone else.', "1 photo left alone: the change would pass Flickr's limit of 75 tags on a photo."
  ])
  assert.deepEqual(finishLines(prog({ changed: 9, failed: 1 })).at(-1), "1 photo couldn't be saved. It is as it was.")
  assert.deepEqual(finishLines(prog({ state: 'undone', changed: 0, undone: 3 })), ['Undone. 3 photos have the earlier tags back.', ])
})

test('the bar counts photos done, or photos put back while undoing, and a stopped run knows what it never reached', () => {
  assert.equal(runFraction(prog({ total: 10, done: 5 })), 0.5)
  assert.equal(runFraction(prog({ total: 0, done: 0 })), 1)
  assert.equal(runFraction(prog({ state: 'undoing', undone: 1, changed: 3 })), 0.25)
  assert.equal(stillToDo(prog({ total: 10, changed: 4, skipped: 1, done: 5 })), 5)
  assert.equal(stillToDo(prog({ total: 10, changed: 0, undone: 4 })), 6)
})

// ── Delete a tag (#309): a replace with nothing in the tags' place ──
import { previewReplace } from '../src/shared/tagEdit'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

test('a delete takes the tag off in whatever spelling and leaves every other tag, in order', () => {
  const e = replaceOnPhoto(['sunset', 'New York', 'beach'], ['newyork'], [])
  assert.deepEqual(e.next, ['sunset', 'beach'])
  assert.equal(e.changed, true)
  assert.equal(e.overLimit, false)
})

test('a delete on a photo that does not carry the tag changes nothing', () => {
  const e = replaceOnPhoto(['sunset', 'beach'], ['paris'], [])
  assert.deepEqual(e.next, ['sunset', 'beach'])
  assert.equal(e.changed, false)
})

test('a photo whose only tag is deleted ends with an empty list (the case to try on a photo of your own before relying on it)', () => {
  assert.deepEqual(replaceOnPhoto(['paris'], ['paris'], []).next, [])
  assert.equal(tagsParam([]), '')
})

test('the preview counts a delete from the local list: every photo that has the tag will change', () => {
  const photos = [['paris', 'trip'], ['paris'], ['rome']]
  assert.deepEqual(previewReplace(photos, ['paris'], [], false), { photos: 2, willChange: 2, alreadyHave: 0 })
})

test('the finished screen says a delete was a delete', () => {
  assert.deepEqual(finishLines(prog({ changed: 12, removing: true })), ['Deleted from 12 photos.'])
  assert.deepEqual(finishLines(prog({ changed: 1, removing: true })), ['Deleted from 1 photo.'])
  assert.deepEqual(finishLines(prog({ state: 'undone', changed: 0, undone: 3, removing: true })), ['Undone. 3 photos have the earlier tags back.'])
})

// The class of mistake this prevents: a delete that quietly turns into a replace, or the one-photo scope being dropped on the way to main
test('the card offers Delete, never lets a replace run with an empty box, and passes the one photo to main', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, /disabled=\{!fromAll\.length \|\| \(!deleting && !toAll\.length\) \|\| busy\}/)
  assert.match(card, /const toAll = deleting \? \[\] : withDraft\(to, toDraft\)/)
  assert.match(card, /startTagEdit\(fromAll, toAll, scope\?\.id, limit, limit \? typed\?\.category : undefined, queueIt\)/)
  const main = readFileSync(join(process.cwd(), 'src/main/tagEdit.ts'), 'utf8')
  assert.match(main, /if \(a\.photo \|\| a\.onlyPhotoId\) return a\.onlyPhotoId \? \{ ids: \[a\.onlyPhotoId\] \}/)
})

test('the card has a Replace | Delete switch at the top (not a hidden checkbox), and the title does not change with it', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, /role="tablist" aria-label="What to do with the tag"/)
  assert.match(card, /\[\[false, 'Replace'\], \[true, 'Delete'\]\]/)
  assert.doesNotMatch(card, /type="checkbox"/)
  assert.match(card, /: shownTags\.length > 1 \? `Edit \$\{shownTags\.length\} tags: \$\{shownTags\.map\(t => `“\$\{t\}”`\)\.join\(', '\)\}` : shownTags\.length \? `Edit “\$\{shownTags\[0\]\}” \$\{scope \? 'on this photo' : 'in FlickrFetch'\}` : 'Edit a tag in FlickrFetch'/, 'the title names the tag, never Replace or Delete (3.38: several are counted)')
  assert.doesNotMatch(card, /title = deleting/)
  assert.match(card, /tabActive: \{ color: 'var\(--ff-pink\)', borderBottom: '2px solid var\(--ff-pink\)' \}/)   // the screens' own tabs (a pink underline), not a pink box that looks like a tag beside the tag chips
  assert.doesNotMatch(card, /segGroup|selectedOn/)
})

// ── The Tags list updates by itself after an edit ──
import { needsListUpdate } from '../src/shared/tagEdit'

test('the tag list is updated after a run that changed photos, and after an undo that put some back, and not otherwise', () => {
  assert.equal(needsListUpdate(prog({ state: 'done', changed: 3 })), true)
  assert.equal(needsListUpdate(prog({ state: 'undone', changed: 0, undone: 3 })), true)
  assert.equal(needsListUpdate(prog({ state: 'done', changed: 0, skipped: 3 })), false)
  assert.equal(needsListUpdate(prog({ state: 'paused', changed: 3 })), false)
  assert.equal(needsListUpdate(prog({ state: 'running', changed: 3 })), false)
  assert.equal(needsListUpdate(prog({ state: 'undone', undone: 0 })), false)
})

test('a finished run starts one quiet update of the tag list, a few seconds later', () => {
  const main = readFileSync(join(process.cwd(), 'src/main/tagEdit.ts'), 'utf8')
  assert.match(main, /updateListAfter\(p, getWindow\)/)
  assert.match(readFileSync(join(process.cwd(), 'src/main/tagIndex.ts'), 'utf8'), /startTagScan\('refresh', getWindow, true, true\)/)   // 'refresh' reads only the changed photos; the first true keeps it quiet, the second leaves albums alone
  assert.match(main, /updateAsked\.has\(key\)/)                      // once for each run and state, not once for each progress message
  assert.match(main, /const UPDATE_DELAY_MS = 2000/)
})

// ── A photo left alone because of someone else's tags is said plainly, with a way on ──
test('the finished screen tells photos that were already right from photos with someone else\'s tags, and says what to do', () => {
  // Since 3.38 a photo is only left alone when the tag being changed is one someone else added (FlickrFetch never removes their tags)
  const theirs = '1 photo left alone: someone else added this tag to it, and edits change only your own tags. To remove it, open the photo in FlickrFetch, point at the tag, press its arrow and choose Remove.'
  assert.deepEqual(finishLines(prog({ changed: 0, skipped: 1, othersTags: 1 })), ['No photos changed.', theirs])
  assert.deepEqual(finishLines(prog({ changed: 2, skipped: 3, othersTags: 1 })).slice(1), ['2 photos already have the right spelling.', theirs])
  assert.deepEqual(finishLines(prog({ changed: 5, skipped: 2, othersTags: 0 })).slice(1), ['2 photos already have the right spelling.'])
})

test('a retyping that found no photo with the old spelling says so plainly, instead of "0 photos changed" (3.38 UAT, flickr-quirks 11b)', () => {
  const lines = finishLines(prog({ changed: 0, skipped: 3, othersTags: 0, total: 3, from: ['Cupid’s Span'], to: ['Cupid\'s Span'] }))
  assert.deepEqual(lines.slice(1), ['No photo has the spelling “Cupid’s Span” anymore, so there was nothing to change. Flickr can keep listing a spelling after no photo uses it, which is why it showed up. It no longer shows in Health Check.'])
  assert.deepEqual(finishLines(prog({ changed: 0, skipped: 3, othersTags: 0, total: 3, from: ['nyc'], to: ['New York'] })).slice(1), ['3 photos already have the right spelling.'], 'a rename to another tag says what it always did')
})

test('the finished screen offers those photos in the organizer, and main can list them', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, /getTagEditLeftAlone\(p\.runId\)\)\.ids/)
  const main = readFileSync(join(process.cwd(), 'src/main/tagEdit.ts'), 'utf8')
  assert.match(main, /ipcMain\.handle\('tagEdit:leftAlone'/)
  assert.match(main, /note LIKE \?/)
})

// ── A tag with a symbol in it (a garbled "musã©e") is found, and only it ──
import { sameTag, listNames, flickrForm } from '../src/shared/tags'

test('a tag with a symbol in it is found in the library list under the name it is kept by, as well as its clean form', () => {
  assert.deepEqual(listNames('musã©e'), ['musã©e', 'musãe'])   // most exact first (3.36): a screen reads the first that has photos
  assert.deepEqual(listNames('New York'), ['newyork'])
  assert.equal(flickrForm('Musã©e'), 'musã©e')
})

test('the preview counts photos that carry a garbled tag: it was 0 photos, because the symbol was dropped before looking it up', () => {
  const photos = [['musã©e', 'paris'], ['musã©e'], ['musee']]
  assert.deepEqual(previewReplace(photos, ['musã©e'], ['musée'], false), { photos: 2, willChange: 2, alreadyHave: 0 })
})

test('replacing or deleting a garbled tag leaves a plain tag that only looks like it, and changes the garbled one', () => {
  assert.deepEqual(replaceOnPhoto(['musã©e', 'musãe', 'x'], ['musã©e'], ['musée']).next, ['musãe', 'x', 'musée'])
  assert.deepEqual(replaceOnPhoto(['musã©e', 'x'], ['musã©e'], []).next, ['x'])
  assert.equal(sameTag('Musã©e', 'musã©e'), true)
  assert.equal(sameTag('musãe', 'musã©e'), false)
})

test('plain tags still match by their clean form, whatever their spelling', () => {
  assert.equal(sameTag('New York', 'newyork'), true)
  assert.equal(sameTag("Don't", 'dont'), true)
  assert.equal(sameTag('Paris', 'London'), false)
})

import { leftAloneTags } from '../src/shared/tagEdit'
test('the tags added by someone else are read back from the notes, each once', () => {
  assert.deepEqual(leftAloneTags(['Has tags added by someone else: Columbus, Ohio.', 'Has tags added by someone else: Ohio, USA.']), ['Columbus', 'Ohio', 'USA'])
  assert.deepEqual(leftAloneTags(['Has tags added by someone else']), [])   // an older note with no names
  assert.deepEqual(leftAloneTags(['Has tags added by someone else: a, b, c.'], 2), ['a', 'b'])
})

// ── A fix of spelling ("BOston" to "Boston") can be run: the preview used to say no photo needed to change ──
import { respellNeeded } from '../src/shared/tagEdit'

test('a fix of spelling needs every photo read unless the tag has only the one spelling that was typed', () => {
  assert.equal(respellNeeded(['BOston', 'Boston', 'boston'], 'Boston'), true)    // the spelling exists, but others do too: some photos carry them
  assert.equal(respellNeeded(['Boston'], 'Boston'), false)                       // already one spelling, nothing to fix
  assert.equal(respellNeeded(['boston'], 'Boston'), true)                        // the typed spelling is not on any photo yet
  assert.equal(respellNeeded([], 'Boston'), true)
})

test('the preview of a fix of spelling counts every photo with the tag, and says so', () => {
  const photos = [['boston'], ['boston', 'x'], ['boston']]
  assert.deepEqual(previewReplace(photos, ['BOston'], ['Boston'], true), { photos: 3, willChange: 3, alreadyHave: 0, respell: true })
  assert.deepEqual(previewReplace(photos, ['BOston'], ['Boston'], false), { photos: 3, willChange: 0, alreadyHave: 3 })
})

test('the card says a fix of spelling reads every photo and changes only some', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, /preview\.respell && preview\.willChange > 0/)
  assert.match(readFileSync(join(process.cwd(), 'src/main/tagEdit.ts'), 'utf8'), /return respellNeeded\(raws, t\)/)
})

import { respellTooBig, RESPELL_MAX_PHOTOS } from '../src/shared/tagEdit'
test('a spelling-only run over 200 photos is refused with a plain reason; smaller runs and ordinary replaces are not', () => {
  assert.equal(respellTooBig(true, RESPELL_MAX_PHOTOS), null)
  assert.match(respellTooBig(true, 7148) ?? '', /read all 7,148 photos to find the ones that differ, about 4 hours\. Its limit for that is 200\./)
  assert.equal(respellTooBig(false, 7148), null)       // a normal replace or delete knows exactly which photos, and shows its time
  assert.equal(respellTooBig(undefined, 7148), null)
  assert.match(respellTooBig(true, 201) ?? '', /about 7 minutes/)
})

import { flickrForm } from '../src/shared/tags'
test("a tag's Flickr form keeps marks and symbols that are not on the keyboard, so a garbled tag is found under its own name", () => {
  assert.equal(flickrForm('YaxcabÃ¡'), 'yaxcabã¡')            // ¡ stays: this is the name the library holds
  assert.equal(flickrForm('Musée du Louvre'), 'muséedulouvre')
  assert.equal(flickrForm('Cycle de Marie de MÃ©dicis'), 'cycledemariedemã©dicis')
  assert.equal(flickrForm('Al’Hotel des Invalides'), 'al’hoteldesinvalides')   // a curly apostrophe stays
  assert.equal(flickrForm('Skolnick + Design, Inc.'), 'skolnickdesigninc')     // + , . and spaces go
  assert.equal(flickrForm('Christ $9.98'), 'christ998')
  assert.equal(flickrForm('Brooklyn: DUMBO'), 'brooklyndumbo')
})

import { longRunNotice, isVeryLongRun, timeWord } from '../src/shared/tagEdit'
test('a run over 10 minutes gets a plain notice with its time; from an hour up the button says anyway', () => {
  assert.equal(longRunNotice(314), null)                                  // 10 minutes: not long
  assert.match(longRunNotice(315) ?? '', /about 11 minutes/)
  assert.match(longRunNotice(7148) ?? '', /long edit: about 4 hours\. You can pause it, .* press Undo this edit\./)
  assert.equal(isVeryLongRun(1784), false)
  assert.equal(isVeryLongRun(1785), true)                                 // 60 minutes, as the card rounds it
  assert.equal(timeWord(75), '75 minutes')
  assert.equal(timeWord(90), '1.5 hours')
})
test('the card shows the notice in the warning look and adds anyway to the button, but never for one photo', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, /const notice = scope \? null : longRunNotice\(preview\.willChange, !!preview\.noUndo, adding\)/)
  assert.match(card, /notice && !tooBig && <div style=\{styles\.warn\} role="note">/)
  assert.match(card, /!scope && isVeryLongRun\(preview\.willChange, adding\) \? ' anyway' : ''/)
  assert.match(card, /warn: \{[^}]*var\(--ff-warning-text\)[^}]*var\(--ff-warning-bg\)/)
})

test('a blocked spelling-only run says so in the headline and its button, instead of "will change" and "anyway"', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, /tooBig \? 'Too many photos for FlickrFetch' : preview\.willChange === 0/)
  assert.match(card, /const mainLabel = tooBig \|\| preview\.willChange === 0 \|\| next \? \(selection \? 'Remove' : deleting \? 'Delete' : 'Change'\)/)   // also beside Change and next (3.38 UAT)
})

// ── Editing that is not lost (#349) ──
test('turning editing back on in the card goes to a paused edit if one is waiting, and the main side never starts a new one on top of it', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, /setStep\('loading'\); load\(\) \}\}>Continue/)
  const main = readFileSync(join(process.cwd(), 'src/main/tagEdit.ts'), 'utf8')
  assert.match(main, /const held = \(\): boolean => \['paused', 'stopped'\]\.includes\(latestProgress\(\)\?\.state \?\? ''\)/)
  assert.match(main, /if \(!queue\) return \{ ok: false, message: busy \|\| waiting > 0 \? BUSY_MESSAGE : PAUSED_MESSAGE \}/, 'a new edit only waits behind a paused one (3.38), never starts on top of it')
})

test('an edit that finished while the card was closed is shown when it opens, until that screen is closed', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, /\|\| p\.unseen\)\)/)
  assert.match(card, /markTagEditSeen/)
})

test('signing out pauses a running edit before the database closes', () => {
  const index = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8')
  assert.match(index, /await pauseTagEditForSignOut\(\)[\s\S]{0,200}closeDatabase\(\)/)
})

// ── The buttons under a run (#389, #349) ──
test('a paused or stopped run that changed photos offers Finish here between Undo all and Resume; clearing offers it unless a tag may be on a photo that Resume has not yet tried', () => {
  const card = readFileSync(join(process.cwd(), 'src/renderer/components/EditTagCard.tsx'), 'utf8')
  assert.match(card, />\{undoWords\(p\.kind\)\}<\/button>\}\{changedSome && finishHere\}[\s\S]*?>Discard<\/button>\}<button style=\{quietBtn\} onClick=\{close\}>Close<\/button>/)
  assert.match(card, /<button key="pause-resume" style=\{\{ \.\.\.primaryBtn, opacity: busy \? 0\.5 : 1 \}\} disabled=\{busy\} onClick=\{\(\) => act\(\(\) => window\.flickrAPI\.resumeTagEdit\(p\.runId\)\)\}>Resume<\/button>/, 'Resume sits where Pause was, under the bar (Clara, 3.38)')
  assert.match(card, /const canGiveUp = midway === \(p\.clearing\.blocked \?\? 0\)/)
  assert.match(card, /\{canGiveUp && finishHere\}<button style=\{quietBtn\} onClick=\{close\}>Close/)
  assert.match(card, /\{retry && <button[\s\S]{0,160}>Try Undo again<\/button>\}\{\(asAsked \|\| !nextHere\) && <button style=\{\{ \.\.\.\(asAsked \? primaryBtn : quietBtn\), \.\.\.styles\.cutBtn \}\}[^>]*onClick=\{newEdit\}><span style=\{styles\.cutLabel\}>\{asAsked \? `Now edit/, 'Edit another tag steps aside when Fix the next… is offered, so the row fits (3.38 UAT)')
})
