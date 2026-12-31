import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import RowActions from '../src/renderer/components/RowActions'

// #345: every Health Check finding offers the same buttons in the same order: the place to fix it, Add to plan, This one is fine, Open.
const src = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8')
const nothing = (): void => undefined
const page = (button: string): { line: string; button: string; external: boolean; go: () => void } => ({ line: button, button, external: true, go: nothing })
const organizer = { line: "In Flickr's organizer", button: "Open in Flickr's organizer", ids: async (): Promise<string[]> => [] }
const buttons = (props: Record<string, unknown>): string[] => {
  const html = renderToStaticMarkup(React.createElement(RowActions, { onStatus: nothing, ...props } as unknown as React.ComponentProps<typeof RowActions>))
  return [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1].replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").trim())
}
const lead = React.createElement('button', null, 'Show the photos')

test('an open row reads: show the photos, the fix, Add to plan, This one is fine, Open', () => {
  assert.deepEqual(buttons({ status: 'open', lead, fix: page('Open on Flickr'), places: [organizer] }), ['Show the photos', 'Open on Flickr', 'Add to plan', 'This one is fine', 'Open'])
  assert.deepEqual(buttons({ status: 'open', fix: organizer, places: [page('Open photo'), page('Open album')] }), ["Open in Flickr's organizer", 'Add to plan', 'This one is fine', 'Open'])
  assert.deepEqual(buttons({ status: 'open', edit: React.createElement('button', null, 'Edit in FlickrFetch…'), menu: React.createElement('button', null, 'Open') }), ['Edit in FlickrFetch…', 'Add to plan', 'This one is fine', 'Open'])
})

test('a planned row is the same, with Remove from plan where Add to plan was', () => {
  assert.deepEqual(buttons({ status: 'plan', fix: page('Open on Flickr'), places: [organizer] }), ['Open on Flickr', 'Remove from plan', 'This one is fine', 'Open'])
})

test('a row marked fine has Undo and the places to look, with nothing to fix and nothing to unfold', () => {
  assert.deepEqual(buttons({ status: 'fine', lead, fix: page('Open on Flickr'), places: [organizer] }), ['Undo', 'Open'])
  assert.deepEqual(buttons({ status: 'fine', edit: React.createElement('button', null, 'Edit in FlickrFetch…'), menu: React.createElement('button', null, 'Open') }), ['Undo', 'Open'])
})

test('a row with only one place to go has no Open menu, open or fine', () => {
  assert.deepEqual(buttons({ status: 'open', fix: page('Open on Flickr') }), ['Open on Flickr', 'Add to plan', 'This one is fine'])
  assert.deepEqual(buttons({ status: 'fine', fix: page('Open on Flickr') }), ['Undo', 'Open on Flickr'])
  assert.deepEqual(buttons({ status: 'open', fix: organizer, fineLabel: 'Not duplicates' }), ["Open in Flickr's organizer", 'Add to plan', 'Not duplicates'])
})

test('while there is nothing for the fix button to open, the row says why in its place', () => {
  assert.deepEqual(buttons({ status: 'open', lead, noFix: 'Select a photo', fix: organizer }), ['Show the photos', 'Add to plan', 'This one is fine'])
})

// #346: FlickrFetch itself is a place to look on every row, and comes first under Open
test('under Open, FlickrFetch comes first and the organizer last, whatever order a list gives them in', () => {
  const code = src('src/renderer/components/RowActions.tsx')
  assert.match(code, /const rank = \(p: RowPlace\): number => \(p\.rule \? 3 : p\.inApp \? 0 : p\.ids \? 2 : 1\)/)
  assert.match(code, /items=\{inOrder\(places\)\.map\(menuItem\)\}/)
  assert.match(code, /const all = inOrder\(fix \? \[fix, \.\.\.places\] : places\)/)
})

test('every kind of Health Check row offers a way to look in FlickrFetch', () => {
  for (const f of ['HealthPanel', 'AlbumsPanel', 'AuditPanel', 'DuplicatesList']) assert.match(src(`src/renderer/components/${f}.tsx`), /inApp: true/, f)
  assert.match(src('src/renderer/components/AlbumFitRows.tsx'), /places=\{\[\.\.\.places, /)   // AlbumsPanel gives them, In FlickrFetch first
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /<TagMenu where="health"/)   // other tag rows: In FlickrFetch is the tag menu's first line
  assert.match(src('src/renderer/components/CleanupPanel.tsx'), /<AlbumsPanel refreshKey=\{refreshKey\} onOpenAlbum=\{onOpenAlbum\}/)
})

// The class of mistake this prevents: a list typing out its own row of buttons again, so that the lists drift apart
const LISTS = ['HealthPanel', 'AlbumsPanel', 'AlbumFitRows', 'AuditPanel', 'DuplicatesList']

test('every Health Check list takes its row buttons from RowActions', () => {
  for (const f of LISTS) {
    const code = src(`src/renderer/components/${f}.tsx`)
    assert.match(code, /<RowActions /, f)
    assert.doesNotMatch(code, /card, \.\.\.\([^)]*opacity/, `${f}: dim what is above the buttons (faded), not the whole card, or its Open menu is dimmed and covered`)
  }
})

test('no other screen types out Add to plan, This one is fine or Not duplicates as a button of its own', () => {
  const bad = readdirSync(join(process.cwd(), 'src/renderer/components')).filter(f => f.endsWith('.tsx') && f !== 'RowActions.tsx')
    .filter(f => />\s*(Add to plan|This one is fine|Not duplicates)\s*<\/button>/.test(src(`src/renderer/components/${f}`)))
  assert.deepEqual(bad, [], 'Use <RowActions> so the row reads like every other list.')
})
