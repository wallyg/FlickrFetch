import test from 'node:test'
import assert from 'node:assert/strict'
import { isCameraTitle, isCameraTag } from '../src/shared/cameraNames'

// #512: titles like IMAG0069, which many scanners and phones give their files, weren't seen as camera-file titles.
test('IMAG followed by digits is a camera-file title; a real word starting with Imag is not', () => {
  assert.equal(isCameraTitle('IMAG0069'), true)
  assert.equal(isCameraTitle('imag_0123.jpg'), true)
  assert.equal(isCameraTitle('IMAG0069 (2)'), true)
  assert.equal(isCameraTitle('Imagine'), false)
  assert.equal(isCameraTitle('Imaginarium 2019'), false)
  assert.equal(isCameraTitle('IMAG0069 at the beach'), false)   // someone typed more: left alone
  assert.equal(isCameraTag('imag0069'), true)
})
