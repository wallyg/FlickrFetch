import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// #470: new albums made on Flickr needed a restart to show, and Refresh photostream hid under the ⋯ menu. Both views get a visible Refresh.

const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')

test('Albums: a Refresh button loads the list again, and the loader runs again when it is pressed', () => {
  const s = src('src/renderer/components/AlbumList.tsx')
  assert.match(s, /onClick=\{\(\) => setReloadKey\(k => k \+ 1\)\}/)
  assert.match(s, /\}, \[reloadKey\]\)/, 'the album loader depends on the refresh, not only on the app opening')
  assert.match(s, /<Icon name="refresh" \/> \{refreshing \? 'Refreshing…' : 'Refresh'\}/)
  assert.match(s, /disabled=\{refreshing \|\| loadingAll\}/, 'no second refresh while one is running')
})

test('Albums: a failed refresh keeps the list on screen and says so', () => {
  const s = src('src/renderer/components/AlbumList.tsx')
  assert.match(s, /if \(reloadKey > 0\) \{ setRefreshNote\('Couldn\\u2019t refresh the album list\. Check your connection and try again\.'\)/)
})

test('Photostream: Refresh is a visible button; ⋯ shows only when it has something in it', () => {
  const s = src('src/renderer/pages/MainPage.tsx')
  assert.ok(!s.includes("label: 'Refresh photostream'"), 'Refresh photostream is no longer a ⋯ menu item')
  assert.match(s, /<Icon name="refresh" \/> Refresh\n\s*<\/button>\n\s*\{photostreamFiltersActive && photostreamFilteredPhotos\.length > 0 && \(\n\s*<MoreMenu>/)
  assert.match(s, /setPhotostreamRefreshKey\(k => k \+ 1\)/)
})

test('Refresh says it reloads from Flickr, so it does not read like Update now (which re-reads the library list)', () => {
  assert.match(src('src/renderer/components/AlbumList.tsx'), /title="Load the album list again from Flickr/)
  assert.match(src('src/renderer/pages/MainPage.tsx'), /title="Load your photostream again from Flickr, to show photos added or changed there since it last loaded"/)
})
