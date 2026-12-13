import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { canShuffleKeeping, growTo, isOldestFirst, publicSwap, replaceChoices, shrinkTo, shuffleKeeping } from '../src/renderer/ui/collagePicks'
import { anyOrder, canShuffle, defaultCount, planPicks, shufflePicks } from '../src/renderer/ui/shuffle'
import type { DayPhoto } from '../src/shared/types'

// The collage's own list of photos (3.29): How many keeps your photos, Remove, Keep and Shuffle, Public photos only.
const photo = (id: string, year: number, time = '10:00:00', privacy = 0): DayPhoto => ({ id, title: id, thumbUrl: '', dateTaken: `${year}-11-26 ${time}`, privacy, media: 'photo' })
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const ids = (l: DayPhoto[]): string => l.map(p => p.id).join(',')
const years = (l: DayPhoto[]): string[] => l.map(p => p.dateTaken.slice(0, 4))
const none = new Set<string>()

const pool = [
  photo('a1', 2025, '09:00:00'), photo('a2', 2025, '12:00:00'), photo('a3', 2025, '18:00:00'), photo('b1', 2023), photo('c1', 2021, '08:00:00'), photo('c2', 2021, '17:00:00'),
  photo('d1', 2018), photo('e1', 2015, '07:00:00'), photo('e2', 2015, '20:00:00'), photo('f1', 2014), photo('g1', 2013), photo('h1', 2010), photo('i1', 2008)
]

test('more photos keep every photo and add new ones from years not in the picture, spread out (#459)', () => {
  const four = planPicks('years', pool, 4)
  const grown = growTo('years', pool, four, 6)
  assert.equal(grown.list.length, 6)
  for (const p of four) assert.ok(grown.list.includes(p), `${p.id} stayed`)
  assert.equal(new Set(years(grown.list)).size, 6, 'one photo per year while there are new years')
  assert.ok(isOldestFirst(grown.list), 'a list still oldest first stays that way')
  assert.equal(grown.added.length, 2)
})

test('fewer photos take away the most recently added first, so 4 → 6 → 4 gives back the same 4 (#459)', () => {
  const four = planPicks('years', pool, 4)
  const grown = growTo('years', pool, four, 6)
  assert.equal(ids(shrinkTo('years', grown.list, 4, none, grown.added)), ids(four))
})

test('fewer photos never drop a kept photo, and otherwise keep the oldest and newest years', () => {
  const six = planPicks('years', pool, 6)
  const kept = new Set([six[2].id])
  const three = shrinkTo('years', six, 3, kept, [])
  assert.equal(three.length, 3)
  assert.ok(three.includes(six[2]), 'the kept photo stays')
  assert.ok(three.includes(six[0]) && three.includes(six[5]), 'oldest and newest stay')
  // a repeated year goes before a year of its own
  const withTwin = [photo('x1', 2010), photo('x2', 2015, '08:00:00'), photo('x3', 2015, '19:00:00'), photo('x4', 2020)]
  assert.equal(ids(shrinkTo('years', withTwin, 3, none, [])).split(',').filter(id => id.startsWith('x2') || id.startsWith('x3')).length, 1)
  // shrinking in steps is the same as shrinking at once, so photos hidden for room are the first to go when How many goes down
  assert.equal(ids(shrinkTo('years', shrinkTo('years', six, 5, none, []), 3, none, [])), ids(shrinkTo('years', six, 3, none, [])))
})

test('shrinking keeps your order: a list you reordered is not sorted', () => {
  const mine = [photo('p3', 2020), photo('p1', 2010), photo('p2', 2015), photo('p4', 2024)]
  const out = shrinkTo('years', mine, 3, none, [])
  assert.deepEqual(out.map(p => mine.indexOf(p)), [...out.map(p => mine.indexOf(p))].sort((a, b) => a - b))
})

test('a reordered list keeps its order when it grows: the new photo goes at the end', () => {
  const mine = [photo('p3', 2020), photo('p1', 2010)]
  const grown = growTo('years', [...mine, photo('p2', 2015)], mine, 3)
  assert.equal(ids(grown.list), 'p3,p1,p2')
})

test('with every year in, more photos add a second photo from the busiest year', () => {
  const small = [photo('a1', 2020, '08:00:00'), photo('a2', 2020, '20:00:00'), photo('a3', 2020, '13:00:00'), photo('b1', 2010)]
  const grown = growTo('years', small, [small[0], small[3]], 3)
  assert.equal(grown.added.length, 1)
  assert.equal(grown.added[0], 'a2', 'the one farthest in time from the 2020 photo already in')
})

test('shuffle leaves kept photos in their places and changes the rest (#462)', () => {
  const five = planPicks('years', pool, 5)
  const kept = new Set([five[1].id, five[3].id])
  for (let seed = 1; seed <= 40; seed++) {
    const next = shuffleKeeping('years', pool, five, kept, rng(seed))
    assert.equal(next.length, 5)
    assert.equal(next[1], five[1]); assert.equal(next[3], five[3])
    assert.equal(new Set(next.map(p => p.id)).size, 5, 'no photo twice')
  }
  assert.ok(canShuffleKeeping('years', pool, five, kept))
  assert.ok(!canShuffleKeeping('years', pool, five, new Set(five.map(p => p.id))), 'every photo kept: nothing to shuffle')
})

test('shuffle with nothing kept is the ordinary shuffle', () => {
  const five = planPicks('years', pool, 5)
  const next = shuffleKeeping('years', pool, five, none, rng(3))
  assert.equal(next.length, 5)
  assert.ok(isOldestFirst(next))
  assert.notEqual(ids(next), ids(five))
})

test('Public photos only swaps out only the photos that aren\'t public, from the same year when it can', () => {
  const mixed = [photo('m1', 2010), photo('m2', 2015, '09:00:00', 2), photo('m3', 2015, '18:00:00'), photo('m4', 2020, '10:00:00', 4), photo('m5', 2022)]
  const list = [mixed[0], mixed[1], mixed[3]]
  const out = publicSwap('years', mixed.filter(p => p.privacy === 0), list)
  assert.equal(out[0], mixed[0], 'a public photo stays put')
  assert.equal(out[1].id, 'm3', 'the 2015 photo is swapped for the public 2015 one')
  assert.equal(out[2].id, 'm5', 'no public 2020 photo: another public photo takes its place')
  assert.ok(out.every(p => p.privacy === 0))
  assert.equal(publicSwap('years', [], [mixed[1]]).length, 0, 'nothing public left: it goes')
})

test('the collage window: one click selects, one toolbar, double-click replaces, Esc steps back, a click outside keeps the window', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  assert.match(code, /Click a photo to select it, or double-click to replace it\./)
  assert.ok(!/Click one below to replace it/.test(code), 'the old three-sentence instructions are gone')
  assert.match(code, /onClick=\{\(\) => selectThumb\(p\.id\)\}/, 'a small photo selects')
  assert.match(code, /onDoubleClick=\{\(\) => openReplace\(p\.id\)\}/, 'double-click on a small photo replaces')
  assert.match(code, /onDoubleClick=\{doubleClick\}/, 'double-click in the picture replaces')
  assert.match(code, /role="toolbar"/)
  for (const label of ['Replace…', 'Remove', 'Keep', 'Move left', 'Move right', 'Zoom']) assert.ok(code.includes(label), `toolbar has ${label}`)
  assert.ok(!/Move and zoom the/.test(code), 'the old box at the bottom of the picture is gone')
  assert.match(code, /aria-label="Add a photo"/, 'the + after the small photos')
  assert.match(code, /onBackdrop=\{\(\) => undefined\}/, 'a click outside the window does not close it and lose your work')
  assert.match(code, /document\.addEventListener\('keydown', onKey, true\)/, 'Esc is heard before the window\'s own Esc')
  assert.match(code, /else if \(picker\) setPicker\(null\)/, 'Esc closes the Replace box, not the window (#460)')
  assert.match(code, /onDoubleClick=\{\(\) => void replaceWith\(picker\.id, p\)\}/, 'double-click in the Replace box uses the photo (#458)')
  assert.ok(code.indexOf('Use this one') < code.indexOf('styles.popGrid'), 'Use this one sits above the photos in the Replace box (#458)')
  assert.match(code, /Replace the \{pickerPhoto\.dateTaken\.slice\(0, 4\)\} photo/)
  assert.match(code, /p\.privacy > 0 && <span style=\{styles\.thumbLock\}/, 'non-public photos show a lock in the Replace box')
  assert.ok(!/oldestFirst\(list\)/.test(code), 'a replaced photo stays where it was, not re-sorted')
})

test('Public photos only: replacements spread out from each other too, not only from the photos that stayed', () => {
  const day = [photo('k1', 2010), photo('k2', 2012, '10:00:00', 1), photo('k3', 2014, '10:00:00', 1), photo('p1', 2016), photo('p2', 2020), photo('p3', 2024)]
  const out = publicSwap('years', day.filter(p => p.privacy === 0), [day[0], day[1], day[2]])
  assert.deepEqual(out.map(p => p.id), ['k1', 'p3', 'p1'], 'the second replacement keeps away from the first (2016 is 6 years from 2010; 2020 is 4 from 2024)')
})

test('the Replace box lists a whole year, earliest first, without the photos in the picture; its count is the list (#458)', () => {
  // The page shows only some of each year (here 1 of 2015's 3); the box uses the whole year once it is loaded
  const page = [photo('e2', 2015, '20:00:00'), photo('h1', 2010)]
  const loaded = { '2015': [photo('e3', 2015, '23:00:00', 2), photo('e2', 2015, '20:00:00'), photo('e1', 2015, '07:00:00')] }
  const base = { loaded, fallback: page, inPicture: new Set<string>(), publicOnly: false }
  assert.equal(ids(replaceChoices({ ...base, years: ['2015'] })), 'e1,e2,e3', 'every photo of the year, earliest first')
  assert.equal(ids(replaceChoices({ ...base, years: ['2015'], inPicture: new Set(['e2']) })), 'e1,e3', 'a photo in the picture is left out')
  assert.equal(ids(replaceChoices({ ...base, years: ['2015'], publicOnly: true })), 'e1,e2', 'Public photos only leaves out the friends-only one')
  assert.equal(ids(replaceChoices({ ...base, years: ['2010'] })), 'h1', 'a year not loaded yet uses what the page has')
  assert.equal(ids(replaceChoices({ ...base, years: ['2015', '2010'] })), 'h1,e1,e2,e3', 'All years: earliest first across the years')
})

test('the collage window wires the Replace box year menu and paging (#458)', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  assert.match(code, /for \(const y of years\) \{\s*void loadYear\(y\.year\)/, 'every year is loaded when the window opens')
  assert.match(code, /year: p \? p\.dateTaken\.slice\(0, 4\) : 'all'/, 'the box opens on the year of the photo being replaced')
  assert.match(code, /<option value="all">All years/)
  assert.match(code, /replaceCount\(y\.year\)/, 'each year in the menu counts what its list shows')
  assert.match(code, /others\.slice\(0, picker\.shown\)/)
  assert.match(code, /shown: from \+ REPLACE_PAGE/, 'Show more adds another page')
  assert.match(code, /yearPhotos\(y\.year\)\?\.length/, 'Photos from counts the photos that year’s collage can use')
})

test('feedback sits on the button you pressed: Loading… on Use this one, errors in the Replace box, one dock action at a time (#467)', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  assert.match(code, /\{picker\.busy \? 'Loading…' : 'Use this one'\}/)
  assert.match(code, /disabled=\{!picker\.candidate \|\| picker\.busy\}/, 'Use this one waits while the photo loads')
  assert.match(code, /error: 'Couldn’t load that photo\. Try another\.'/, 'the error is the box’s own')
  assert.match(code, /\{picker\.error && <div style=\{styles\.warn\} role="alert">/)
  assert.ok(!/setNote\('Loading the photo…'\)|setNote\('Couldn’t load that photo/.test(code), 'nothing about Replace goes to the dock any more')
  assert.match(code, /if \(pendingReplace\.current !== cand\.id\) return/, 'closing the box while a photo loads drops the change')
  assert.match(code, /\{working === 'save' \? 'Saving…' : 'Save'\}/)
  assert.match(code, /label=\{working === 'copy' \? 'Copying…' : 'Copy'\}/)
  assert.match(code, /label=\{working === 'share' \? 'Sharing…' : 'Share'\}/)
  assert.match(code, /if \(busyRef\.current\) return/, 'a second press while one is running does nothing')
})

test('the enlarged photo shows its title and when it was taken, on hover and on keyboard focus (#467)', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  assert.match(code, /\{takenLine\(hover\.p\.dateTaken\) \|\| hover\.p\.dateTaken\.slice\(0, 4\)\}/)
  assert.equal((code.match(/onFocus=\{e => focusCard\(e, p\)\}/g) ?? []).length, 2, 'the small photos and the Replace box photos')
  assert.equal((code.match(/onBlur=\{\(\) => setHover\(null\)\}/g) ?? []).length, 2)
  assert.match(code, /matches\(':focus-visible'\)/, 'a mouse click doesn’t open it a second time')
  assert.match(code, /Photo \$\{i \+ 1\}, \$\{yr\}\$\{clock\(p\)\}/, 'screen readers hear the time too')
  assert.match(code, /aria-label=\{photoName\(p\)\}/, 'the Replace box photos say their date and time through photoName')
})

test('the year on each small photo is a dark pill, readable on a bright photo (#467)', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  assert.match(code, /thumbYear: \{[^}]*background: 'var\(--ff-badge-bg\)'/)
  assert.ok(!/thumbYear: \{[^}]*textShadow/.test(code), 'no more white text with only a shadow')
})

test('the Saved or Copied message clears as soon as the picture changes (#467)', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  assert.match(code, /const pictureKey = JSON\.stringify\(\[chosen\.map\(p => p\.id\), layout, frame, shape, resolution, frame === 'matched' \? tint : '', crops\]\)/)
  assert.match(code, /if \(lastPicture\.current !== pictureKey\) \{ lastPicture\.current = pictureKey; setNote\(''\) \}/)
})

test('the privacy question is asked once for a set of photos, and again when the photos change (#467)', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  assert.match(code, /const photoSet = chosen\.map\(p => p\.id\)\.sort\(\)\.join\(','\)\s*const okSoFar = privacyOkFor\.current\?\.photos === photoSet/, 'remembered for one set of photos')
  assert.match(code, /if \(ok\) privacyOkFor\.current = /, 'only a yes is remembered: after Cancel it asks again')
})

test('keyboard and screen readers: the Replace box, the step tabs and the size buttons (#467)', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  // focus goes into the Replace box when it opens, and back where it came from when it closes
  assert.match(code, /if \(pickerOpen\) \{ popRef\.current\?\.focus\(\); return \}/)
  assert.match(code, /<div ref=\{popRef\} tabIndex=\{-1\}[^>]*role="dialog"/)
  assert.match(code, /opener\.current = from instanceof HTMLElement && from !== document\.body/, 'remembers what had focus when the box opened')
  assert.match(code, /if \(now && now !== document\.body && document\.contains\(now\)\) return/, 'focus the person moved on purpose is left alone')
  assert.match(code, /querySelector<HTMLElement>\(`\[data-slot="\$\{from\.slot\}"\]`\)/, 'after a replace, focus goes to the photo now in that place')
  assert.match(code, /data-slot=\{i\}/)
  // each photo in the box has its own name, and the chosen one says so
  assert.match(code, /const photoName = \(p: DayPhoto\): string => `\$\{p\.title\.trim\(\) \|\| 'Untitled'\}, \$\{takenLine\(p\.dateTaken\)/)
  assert.match(code, /aria-label=\{photoName\(p\)\} aria-pressed=\{picker\.candidate\?\.id === p\.id\}/)
  assert.match(code, /if \(e\.key === 'Enter' && picker\.candidate\?\.id === p\.id\) \{ e\.preventDefault\(\); void replaceWith\(picker\.id, p\) \}/, 'Enter on the chosen photo uses it, like a double-click')
  assert.match(code, /onClick=\{showMore\}/)
  assert.match(code, /role="dialog"[^>]*onKeyDown=\{keepTabInBox\}/, 'Tab goes round inside the Replace box (3.29 UAT: it reached the window Close button)')
  assert.match(code, /if \(e\.shiftKey && \(now === first \|\| now === e\.currentTarget\)\) \{ e\.preventDefault\(\); last\.focus\(\) \}/)
  // the steps are real tabs: one tab stop, arrows move between them
  assert.match(code, /tabIndex=\{step === i \+ 1 \? 0 : -1\}/)
  assert.match(code, /e\.key === 'ArrowRight' \? \(i \+ 1\) % 3 : e\.key === 'ArrowLeft' \? \(i \+ 2\) % 3 : e\.key === 'Home' \? 0 : e\.key === 'End' \? 2 : -1/)
  assert.match(code, /role="tabpanel" id=\{`\$\{tabIds\}-panel`\} aria-labelledby=\{`\$\{tabIds\}-tab\$\{step\}`\}/)
  // Standard and Large say which one is on
  assert.match(code, /aria-pressed=\{resolution === 'standard'\}/)
  assert.match(code, /aria-pressed=\{resolution === 'large'\}/)
})

test('dragging shows a hand, fades the photo being moved and rings where it will land (#467)', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  assert.match(code, /thumb: \{[^}]*cursor: 'grab'/, 'the small photos show an open hand')
  assert.match(code, /plus: \{[^}]*cursor: 'pointer'/, 'the + button is not dragged, so it keeps the pointing hand')
  assert.match(code, /thumbDrop: \{ border: '2px solid var\(--ff-blue\)', boxShadow: '0 0 0 2px var\(--ff-blue\)' \}/)
  assert.match(code, /dropOn === p\.id && dragId !== p\.id \? styles\.thumbDrop/, 'a photo dragged over itself isn’t ringed')
  assert.match(code, /dragId === p\.id \? styles\.thumbDragging/)
  assert.match(code, /onDragEnd=\{\(\) => \{ setDropOn\(null\); setDragId\(null\) \}\}/, 'a drag let go anywhere clears both')
  assert.match(code, /cursor: panning \? 'grabbing' : selId \? 'grab' : 'pointer'/, 'the hand closes while a photo in the picture is moved')
  assert.match(code, /const pointerUp = \(\): void => \{ dragRef\.current = null; setPanning\(false\) \}/)
})

test('Any photos from this day: the same mix each time it opens, one more is the next one along, Shuffle draws a new mix (#308)', () => {
  assert.equal(ids(anyOrder(pool)), ids(anyOrder(pool.slice().reverse())), 'the order depends on the photos, not on how the list arrived')
  for (let n = 1; n < 8; n++) {
    const a = planPicks('any', pool, n), b = planPicks('any', pool, n + 1)
    assert.ok(isOldestFirst(a), 'oldest first, like the other sources')
    assert.ok(a.every(p => b.some(q => q.id === p.id)), `the plan for ${n + 1} holds the plan for ${n}`)
  }
  const grown = growTo('any', pool, planPicks('any', pool, 3), 5)
  assert.equal(ids(grown.list), ids(planPicks('any', pool, 5)), 'More photos adds the same ones the plan would')
  assert.equal(defaultCount('any', 9, 13), 6, 'opens with at most 6')
  assert.equal(defaultCount('any', 2, 3), 3)
  assert.ok(canShuffle('any', pool, 4))
  const now = planPicks('any', pool, 4)
  assert.notEqual(ids(shufflePicks('any', pool, now, 4, rng(3))), ids(now))
})

test('Any photos from this day gives a busy year more places on average (#308)', () => {
  const busy = [...Array.from({ length: 30 }, (_, i) => photo(`x${i}`, 2020, `${String(8 + Math.floor(i / 3)).padStart(2, '0')}:${String((i % 3) * 20).padStart(2, '0')}:00`)), photo('y1', 2015), photo('z1', 2010)]
  const r = rng(11)
  let from2020 = 0
  for (let i = 0; i < 200; i++) from2020 += shufflePicks('any', busy, [], 4, r).filter(p => p.dateTaken.startsWith('2020')).length
  assert.ok(from2020 / 200 > 3.4, `about 30 in 32 of the places go to the busy year (got ${from2020 / 200})`)
})

test('the window wires in Any photos, remembers the look, and has the FlickrFetch style (#308, #465, #464)', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  assert.match(code, /\{years\.length >= 2 && <option value="any">Any year, at random<\/option>\}/, 'offered when the day has two years or more')
  assert.match(code, /source === 'any' && years\.every\(y => yearPool\[y\.year\]\) \? years\.flatMap\(y => yearPool\[y\.year\]\)/, 'draws from every photo of every year')
  // remember the look
  assert.match(code, /const LOOK_KEY = 'ff-collage-look'/)
  assert.match(code, /localStorage\.setItem\(LOOK_KEY, JSON\.stringify\(\{ frame, layout, shape, resolution, tint \}\)\)/, 'style, layout, shape, size and tint, nothing else')
  assert.match(code, /frame: FRAMES\.find\(f => f\.key === v\.frame\)\?\.key \?\? LOOK_DEFAULTS\.frame/, 'a style that no longer exists falls back to the default')
  assert.match(code, /const LOOK_DEFAULTS: SavedLook = \{ frame: 'polaroid'/, 'FlickrFetch is never the default')
  // the FlickrFetch style
  assert.match(code, /\{ key: 'brand', label: 'FlickrFetch',/)
  assert.match(code, /brand: \{ bg: brand\.cream, fg: brand\.navy, rule: brand\.blue, tab: brand\.blue, tabText: brand\.white, dark: false \}/, 'brand tokens, no hand-typed colors')
  assert.match(code, /if \(frame === 'brand'\) drawWaves\(ctx, OW, pad - 20, pad \+ 124 \+ 50, brand\.blue, brand\.pink, true\)/, 'the top wave is ghosted behind the heading and fades out before the line, never behind the photos')
  assert.match(code, /const GHOST = 0\.4/)
  assert.match(code, /fade\.addColorStop\(0, 'transparent'\)[^\n]*fade\.addColorStop\(1, 'transparent'\)/, 'no hard edge at the top or bottom')
  assert.match(code, /if \(frame === 'brand'\) drawWaves\(ctx, OW, H - 48, H, brand\.blue, brand\.pink\)/)
  assert.match(readFileSync('src/renderer/ui/mapColours.ts', 'utf8'), /cream: v\('--ff-cream'\)/)
  // Tinted's strength is a real choice (#466): Light, Medium or Strong, Medium unless chosen, shown only for Tinted, remembered with the look
  assert.ok(!/TINT_MOCKUP|Mock-up: try each tint/.test(code), 'the mock-up is gone')
  assert.match(code, /tint: 'medium' \}/, 'Medium is the default')
  assert.match(code, /\{frame === 'matched' && \(/, 'shown only for Tinted')
  assert.match(code, /aria-pressed=\{tint === t\.key\}/)
  assert.match(code, /frame === 'matched' \? tint : ''/, 'a new tint clears the Saved note, like any change to the picture')
  assert.match(code, /matched: \{ bg: css\(palette\.tint\)/, 'Tinted has its own clear color; Polaroid keeps palette.mat')
  assert.match(code, /polaroid: \{ bg: css\(palette\.mat\)/)
})

test('code review fixes before the 3.29 release', () => {
  const code = readFileSync('src/renderer/components/ShareDialog.tsx', 'utf8')
  // a yes to Copy links alone doesn't skip the picture's question
  assert.match(code, /if \(okSoFar && \(okSoFar\.picture \|\| send === 'links'\)\) return true/)
  assert.match(code, /privacyOkFor\.current = \{ photos: photoSet, picture: send !== 'links' \|\| !!okSoFar\?\.picture \}/)
  // Esc on an open Copy or Share menu only closes the menu
  assert.match(code, /if \(document\.querySelector\('\[data-dock-menu\]'\)\) return/)
  assert.match(code, /<div role="menu" data-dock-menu/)
  // Replace finishes on the photos as they are after its photo loads
  assert.match(code, /const list = picksNow\.current\.slice\(\)/)
  // only a small photo from this window can be dropped
  assert.match(code, /if \(chosen\.some\(c => c\.id === from\)\) \{ swapPlaces\(from, p\.id\); setSelId\(from\) \}/)
})
