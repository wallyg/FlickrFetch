import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseFollowerPage } from '../src/main/followers'
import { parseUserTags } from '../src/main/flickr'

// #302 (dashboard of the people you follow), #447 (who doesn't follow you back), #413 (someone else's tags) and #510 (People screen wording).
const read = (f: string): string => readFileSync(join(process.cwd(), f), 'utf8')

// The shape of Flickr's followers page, checked on 13 Dec 2026 (the names here are made up)
const row = (nsid: string, user: string, real: string, added: string): string => `<tr> <td class="contact-list-bicon"> <a href="/photos/${nsid}/" rel="contact"><img src="https://combo.staticflickr.com/pw/images/bbuddyicon10.png#${nsid}" alt="${user}" width="24" height="24" border="0" class="BuddyIconX"></a> </td> <td class="contact-list-name"> <a href="/photos/${nsid}/" rel="contact" title="View ${user}'s photos">${user}</a> <span class="contact-list-fullname"><a href="/people/${nsid}/" rel="contact" title="View ${user}'s profile">${real}</a></span> </td> <td class="contact-list-num"> 0 </td> <td class="contact-list-added contact-list-sorted"> ${added} </td> </tr>`
const page = (rows: string, own = true): string => `<select name="see" onchange="submit(); return false;"> <option value="all">all of your followers (3,112)</option> <option disabled="disabled">--------------------</option> <option value="one-way">followers you don't follow (3,055)</option>${own ? ' <option value="mutual">followers you follow (57)</option>' : ''} </select>
  <table>${rows}</table><div class="Pages" data-page-count="204" id="paginator-module"><div class="Paginator"><span class="this-page">2</span></div></div>`

test('the followers page gives exact counts and each person, newest first', () => {
  const r = parseFollowerPage(page(row('111@N01', 'rowan_p', 'Rowan &amp; Ivy', '8 hours ago') + row('222@N02', 'hometown_fan', '', '2 months ago')))
  assert.ok(r)
  assert.deepEqual(r.counts, { all: 3112, oneWay: 3055, mutual: 57 })
  assert.equal(r.pages, 204); assert.equal(r.page, 2)
  assert.deepEqual(r.people.map(p => [p.nsid, p.username, p.realname, p.added]), [['111@N01', 'rowan_p', 'Rowan & Ivy', '8 hours ago'], ['222@N02', 'hometown_fan', '', '2 months ago']])
  assert.equal(r.people[0].avatarUrl, 'https://combo.staticflickr.com/pw/images/bbuddyicon10.png')
})

test('a follower with a custom web address is still matched by account ID, and only Flickr pictures are used', () => {
  const aliasRow = `<tr> <td class="contact-list-bicon"> <a href="/photos/ivy-pics/" rel="contact"><img src="https://farm66.staticflickr.com/65535/buddyicons/333@N03.jpg" alt="ivy-pics"></a> </td> <td class="contact-list-name"><span class="contact-list-fullname"><a href="/people/ivy-pics/">Ivy</a></span></td> <td class="contact-list-added"> 1 day ago </td> <td class="contact-list-youthem"> <span class="contact-list-nothingyet" id="uber_contact_status_333@N03">Nothing yet</span> </td> </tr>`
  const badPicture = row('444@N04', 'odd', '', 'now').replace('https://combo.staticflickr.com/pw/images/bbuddyicon10.png#444@N04', 'https://example.com/x.png#444@N04')
  const r = parseFollowerPage(page(aliasRow + badPicture))!
  assert.deepEqual(r.people.map(p => p.nsid), ['333@N03', '444@N04'])
  assert.equal(r.people[0].avatarUrl, 'https://farm66.staticflickr.com/65535/buddyicons/333@N03.jpg')
  assert.equal(r.people[1].avatarUrl, '')
})

test('a page that is not your own list, or that Flickr changed, gives nothing rather than a 0', () => {
  assert.equal(parseFollowerPage(page(row('1@N01', 'a', '', 'now'), false)), null)
  assert.equal(parseFollowerPage('<html>Sign in</html>'), null)
})

test('someone\'s tags come back most used first', () => {
  const tags = parseUserTags({ who: { id: '1@N01', tags: { tag: [{ count: '3', _content: 'paris' }, { count: '12', _content: 'nyc' }, { count: '3', _content: 'brooklyn' }] } }, stat: 'ok' })
  assert.deepEqual(tags, [{ tag: 'nyc', count: 12 }, { tag: 'brooklyn', count: 3 }, { tag: 'paris', count: 3 }])
  assert.deepEqual(parseUserTags({}), [])
})

test('People stays one screen: count tiles choose the grid, the follower tiles hide when Flickr can\'t tell, and Refresh reads the lists again', () => {
  const p = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(p, /\{ key: 'following' as const, label: 'Following'/)
  assert.match(p, /label: "Don't follow you back"/)
  assert.match(p, /show: mutual\?\.ok !== false/)                    // left out, never 0, when the page can't be read
  assert.match(p, /'Counting…'/)
  assert.match(p, />Refresh<\/button>/)
  assert.match(p, /From your followers page on Flickr\. To follow or unfollow someone/)
  assert.match(p, /const FANS_STEP = 50/)
  assert.match(p, />Show more<\/button>/)
  assert.ok(!/unfollow\(|followUser\(/.test(p), 'no follow or unfollow buttons in FlickrFetch')
})

test('People wording and controls (#510): "people you follow", one back link in an album, names for screen readers, cards that are buttons', () => {
  const p = read('src/renderer/components/DiscoverPeople.tsx')
  assert.ok(!/Loading contacts|Filter contacts|No contacts match|Contacts matching/.test(p), 'no more "contacts"')
  assert.match(p, /placeholder="Search people you follow, or find anyone on Flickr by username…"/)
  assert.match(p, /<button\s+type="button"\s+aria-label=\{`Open \$\{contact\.realname \|\| contact\.username\}`\}/)
  assert.match(p, /aria-label="List view"/); assert.match(p, /aria-label="Photo size"/); assert.match(p, /<TitleSearchBox/)   // the shared box names its menu "Search by" (3.37)
  assert.match(p, /role="tablist"/); assert.match(p, /role="tab" aria-selected=\{userTab === 'tags'\}/)
  assert.match(p, /Date uploaded \(newest\)/); assert.match(p, />Clear all<\/button>/)
  assert.ok(!/`↓ \$\{foundUser/.test(p), 'the download name has no arrow')
  assert.match(p, /One way back from an album: ‹ Albums below goes back one step/)
  assert.doesNotMatch(p, /tagChip\(/, 'tags show in the Tags box, not again as a chip (3.37 UAT, layout C)')
  assert.match(p, />‹ Tags<\/button>/)
  assert.match(p, /'You follow each other'/)
})

test('someone\'s albums, collections and tags get My Flickr\'s search and sort (#533)', () => {
  const p = read('src/renderer/components/DiscoverPeople.tsx')
  assert.match(p, /<NameSearch value=\{albumsQuery\}/)
  assert.match(p, /<NameSearch value=\{collQuery\}/)
  // One search bar for My Flickr and Discover (3.32 UAT): the words live in the shared one, and My Flickr's albums and collections use it too
  const shared = read('src/renderer/components/PhotoGridShared.tsx')
  assert.match(shared, /<option value="contains">Name contains<\/option>[\s\S]{0,200}<option value="exact">Exact match<\/option>/)
  assert.match(read('src/renderer/components/AlbumList.tsx'), /<NameSearch value=\{searchQuery\}[^\n]*inputRef=\{searchRef\}/)
  assert.match(read('src/renderer/components/CollectionList.tsx'), /<NameSearch value=\{searchQuery\}[^\n]*inputRef=\{searchRef\}/)
  assert.match(p, /useState<NonNullable<TagListQuery\['sort'\]>>\('count'\)/)   // starts with Most photos first, the same words as My Flickr (3.31 UAT)
  assert.match(p, /aria-label="Show tags starting with a letter"/)
})

test('signing out of flickr.com drops the follower lists, and Sign out clears the saved thumbnails (#534)', () => {
  const main = read('src/main/index.ts')
  assert.match(main, /mainWindow\?\.webContents\.send\('flickrWeb:signedOut'\)/)
  assert.match(main, /await mainWindow\?\.webContents\.session\.clearCache\(\)/)
  assert.match(read('src/renderer/components/DiscoverPeople.tsx'), /window\.flickrAPI\.onFlickrWebSignedOut\(/)
  assert.match(read('src/renderer/components/FlickrAccessSettings.tsx'), /show who follows you/)
})
