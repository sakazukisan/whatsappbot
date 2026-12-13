import test from 'node:test'
import assert from 'node:assert/strict'
import { parseClip } from './clip.js'
import { calc, choose, dice } from './fun.js'

test('parseClip ranges and defaults', () => {
  assert.deepEqual(parseClip('', 10), { start: 0, length: 10, query: '' })
  assert.deepEqual(parseClip('0:30-0:36', 10), { start: 30, length: 6, query: '' })
  assert.deepEqual(parseClip('from 1:05 to 2:00', 10), { start: 65, length: 10, query: '' })
  assert.deepEqual(parseClip('at 45', 10), { start: 45, length: 10, query: '' })
  assert.deepEqual(parseClip('90', 10), { start: 90, length: 10, query: '' })
  assert.deepEqual(parseClip('blinding lights 1:10-1:18', 10), { start: 70, length: 8, query: 'blinding lights' })
  assert.deepEqual(parseClip('21 savage a lot', 10), { start: 0, length: 10, query: '21 savage a lot' })
  assert.ok(parseClip('40-30', 10).error)
})

test('calc', () => {
  assert.equal(calc('2+2*3'), 8)
  assert.equal(calc('(2+2)*3'), 12)
  assert.equal(calc('2^3^2'), 512)
  assert.equal(calc('-5 + 10 / 4'), -2.5)
  assert.throws(() => calc('2+'))
  assert.throws(() => calc('process.exit()'))
  assert.throws(() => calc('1/0'))
})

test('choose and dice', () => {
  assert.equal(choose('only'), null)
  assert.ok(['a', 'b', 'c'].includes(choose('a | b or c')))
  assert.match(dice('2d6'), /^🎲 \d+ \+ \d+ = \d+ \(d6\)$/)
})
