import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { GUESSED_DATE_SQL, DATE_REASON_SQL } from '../src/main/photoHealth'
import { addPhotos, memoryDb, type PhotoRow } from './helpers'

// #368: Unknown or default date also finds a clock reset to January 1 (scanned slides), and a date taken that is the upload time to the second
const hits = (rows: PhotoRow[], sql: string): string[] => {
  const db = memoryDb(); addPhotos(db, rows)
  return (db.prepare(`SELECT p.photo_id AS id FROM photo_meta p WHERE ${sql} ORDER BY p.photo_id`).all() as { id: string }[]).map(r => r.id)
}
const two = (n: number): string => String(n).padStart(2, '0')
const slides = Array.from({ length: 25 }, (_, i) => ({ id: `s${two(i)}`, taken: `2021-01-01 ${two(Math.floor(i / 10))}:${two(3 + (i % 10) * 5)}:15` }))
const party = Array.from({ length: 25 }, (_, i) => ({ id: `p${two(i)}`, taken: `2016-01-01 00:${two(5 + i)}:00`, lat: 40.7, lon: -74 }))   // a New Year's party, with locations
const day = Array.from({ length: 25 }, (_, i) => ({ id: `d${two(i)}`, taken: `2017-01-01 ${two(11 + Math.floor(i / 6))}:${two(i * 2)}:00` }))   // a real New Year's Day, later times

test('a clock reset is found; a New Year\'s party with locations and a real New Year\'s Day are left alone', () => {
  assert.equal(hits([...slides, ...party, ...day], DATE_REASON_SQL.reset).length, 25)
  assert.ok(hits([...slides, ...party, ...day], DATE_REASON_SQL.reset).every(id => id.startsWith('s')))
  assert.deepEqual(hits(slides.slice(0, 19), GUESSED_DATE_SQL), [], 'fewer than 20 is not a reset')
})

test('a date taken that is the upload time to the second, give or take a time zone, is Date unknown; a real date is not', () => {
  const up = Date.UTC(2020, 5, 1, 17, 30, 12) / 1000
  const rows: PhotoRow[] = [
    { id: 'tz', taken: '2020-06-01 13:30:12', uploaded: up },   // 4 hours behind
    { id: 'half', taken: '2020-06-01 23:00:12', uploaded: up },   // 5.5 hours ahead
    { id: 'real', taken: '2020-06-01 13:29:40', uploaded: up }]
  assert.deepEqual(hits(rows, DATE_REASON_SQL.unknown), ['half', 'tz'])
  assert.deepEqual(hits(rows, GUESSED_DATE_SQL), ['half', 'tz'])
})

test('each photo has one reason; a default day wins over the others', () => {
  const rows: PhotoRow[] = [{ id: 'def', taken: '1970-01-01 00:00:00' }, ...slides]
  assert.deepEqual(hits(rows, DATE_REASON_SQL.default), ['def'])
  assert.equal(hits(rows, DATE_REASON_SQL.reset).length, 25)
  assert.equal(hits(rows, DATE_REASON_SQL.unknown).length, 0)
  assert.match(readFileSync('src/renderer/components/HealthPanel.tsx', 'utf8'), /datePlaceholder: \{ aria: 'Show only one kind of date problem', options: \[\['unknown', 'Date unknown'\], \['default', 'Default date \(like January 1, 1970\)'\], \['reset', 'Camera clock reset \(January 1\)'\]\] \}/)
})
