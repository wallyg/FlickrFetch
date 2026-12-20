import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 3.37 color-safe check (#612, Clara): color is never the only way to tell two things apart. Each fix adds a shape, an icon, an outline or words.
const src = (f: string): string => readFileSync(f, 'utf8')

test('C2 and C3: one shared Issue/Warning dot, and the Albums ring runs Issue, Warning, No problems like every other ring', () => {
  for (const f of ['src/renderer/components/RuleRail.tsx', 'src/renderer/components/AlbumsPanel.tsx']) {
    assert.match(src(f), /<StatusDot /, f)
    assert.ok(!/borderRadius: '50%'[^\n]*(--ff-error|--ff-warning)|(--ff-error|--ff-warning)[^\n]*borderRadius: '50%'/.test(src(f)), `${f} draws its own status dot`)
  }
  const albums = src('src/renderer/components/AlbumsPanel.tsx')
  assert.ok(albums.indexOf("short: 'issue'") < albums.indexOf("short: 'warning'") && albums.indexOf("short: 'warning'") < albums.indexOf("short: 'no problems'"))
})

test('C4 and C5: a single check says its kind under the year chart; an old library list says "out of date" with a warning icon, and no hover note names colors', () => {
  assert.match(src('src/renderer/components/HealthOverview.tsx'), /This check is set to \{[^}]*'Issue' : 'Warning'\} in Tune checks\./)
  const scan = src('src/renderer/components/TagScanParts.tsx')
  assert.match(scan, /, out of date' : ''\}\. Opens a menu/, 'screen readers still hear "out of date"')
  assert.match(scan, /\{old && <Icon name="warning"/)
  assert.doesNotMatch(scan, /background: 'var\(--ff-success\)'/, 'no green dot when all is well (3.37 UAT)')
  assert.ok(!/Green:|Amber:/.test(scan))
})

test('C6 to C10: download marks have shapes and names; view switches use the selected look with pressed state; List view privacy icons show; lookalike marks are bold and underlined; header dots are named', () => {
  assert.match(src('src/renderer/components/HistoryPanel.tsx'), /complete: \{ icon: 'check', name: 'Complete' \}, partial: \{ icon: 'warning'/)
  const shared = src('src/renderer/components/PhotoGridShared.tsx')
  assert.match(shared, /densityBtnActive: \{ \.\.\.kitSelectedOn \}/)
  for (const f of ['AlbumList', 'CollectionDetail']) {
    const s = src(`src/renderer/components/${f}.tsx`)
    assert.ok(!/densityBtnActive: \{/.test(s), `${f} defines its own selected look`)
    assert.match(s, /aria-pressed=\{viewMode === 'list'\}/, f)
  }
  assert.match(shared, /<PrivacyIcon level=\{privacyLevel\} ink="var\(--ff-text-secondary\)" \/>/)
  assert.match(src('src/renderer/components/AuditPanel.tsx'), /lookalike: \{[^}]*fontWeight: 700, textDecoration: 'underline dotted'/)
  const main = src('src/renderer/pages/MainPage.tsx')
  assert.match(main, /badgeNote=\{updateVersion \? `FlickrFetch \$\{updateVersion\} is available` : undefined\}/)
  assert.match(main, /<span style=\{SR_ONLY\}> has a note<\/span>/)
})

test('C1 (revised in UAT): every Health Check chart draws Issue bright red, Warning solid pale amber with an edge and No problems outlined, from one helper, with gaps between parts', () => {
  const parts = src('src/renderer/components/DashboardParts.tsx')
  assert.match(parts, /export function statusFill\(color: string\)/)
  assert.match(parts, /if \(color === COLORS\.warn\) return \{ background: 'var\(--ff-warning-fill\)', boxShadow: 'inset 0 0 0 1px var\(--ff-warning\)' \}/)
  assert.match(parts, /stroke=\{p\.color === COLORS\.warn \? 'var\(--ff-warning-fill\)' : p\.color\}/, 'ring slices use the pale amber')
  assert.match(parts, /export const COLORS = \{ open: 'var\(--ff-error\)'/, 'Issue charts are the bright red')
  assert.ok(!/stripes|repeating-linear-gradient/.test(parts.replace(/\/\/.*$/gm, '')), 'no stripes left')
  assert.match(src('src/renderer/index.html'), /--ff-warning-fill: +#F6C978;/)
  assert.match(parts, /display: 'flex', gap: 2, width:/, 'bars have gaps between parts')
  // No chart paints a status color as a background by itself
  for (const f of ['HealthOverview', 'AuditOverview', 'HealthBand', 'AlbumsPanel', 'DashboardCards', 'DashboardParts']) {
    const s = src(`src/renderer/components/${f}.tsx`).replace(/export function statusFill[\s\S]*?\n\}/, '')   // the helper itself is the one place that paints
    assert.ok(!/background: (COLORS\.(open|warn|fine)|r\.color|p\.color|i\.color|color)\b/.test(s), `${f} paints a status color directly`)
  }
})
