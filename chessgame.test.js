import assert from 'node:assert/strict'
import test from 'node:test'
import { Chess } from 'chess.js'
import { chessMessage, clockExpired, tryMove } from './chessgame.js'

test('accepts legal SAN, UCI, castling, and promotion moves', () => {
  const start = new Chess()
  assert.equal(tryMove(start, 'e4')?.san, 'e4')
  assert.equal(tryMove(start, 'e7e5')?.san, 'e5')

  const castle = new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1')
  assert.equal(tryMove(castle, '0-0')?.san, 'O-O')

  const promotion = new Chess('7k/4P3/8/8/8/8/8/K7 w - - 0 1')
  assert.equal(tryMove(promotion, 'e7e8q')?.san, 'e8=Q+')
})

test('rejects illegal and ambiguous moves without changing the position', () => {
  const chess = new Chess('4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1')
  const before = chess.fen()

  assert.equal(tryMove(chess, 'Nd2'), null)
  assert.equal(tryMove(chess, 'Nbd2')?.san, 'Nbd2')
  assert.notEqual(chess.fen(), before)

  const start = new Chess()
  const startFen = start.fen()
  assert.equal(tryMove(start, 'e2e5'), null)
  assert.equal(start.fen(), startFen)
})

test('recognizes checkmate and timeout at the exact clock boundary', () => {
  const foolsmate = new Chess()
  for (const move of ['f3', 'e5', 'g4', 'Qh4']) assert.ok(tryMove(foolsmate, move))
  assert.equal(foolsmate.isCheckmate(), true)

  const game = { chess: new Chess(), since: 1000, time: { w: 60_000, b: 60_000 } }
  assert.equal(clockExpired(game, 60_999), false)
  assert.equal(clockExpired(game, 61_000), true)
})

test('a late move flags the player instead of being accepted', async () => {
  const jid = 'clock-test@g.us'
  const sent = []
  const sock = {
    sendMessage: async (_jid, content) => {
      sent.push(content)
      return { key: { id: `m${sent.length}` } }
    }
  }
  const options = { sock, jid, g: {}, tidy: () => {} }
  const originalNow = Date.now
  let now = originalNow()

  try {
    Date.now = () => now
    await chessMessage({ ...options, user: 'white', target: 'black', text: '.chess @black' })
    await chessMessage({ ...options, user: 'white', text: '1' })
    await chessMessage({ ...options, user: 'black', text: '.accept' })

    now += 60_001
    assert.equal(await chessMessage({ ...options, user: 'white', text: 'e4' }), true)
    const finalBoard = sent.filter(message => message.image).at(-1)
    assert.match(finalBoard.caption, /victorious by timeout/)
    assert.doesNotMatch(finalBoard.caption, /To study the contest:/)
  } finally {
    Date.now = originalNow
  }
})

test('one premove per player can be undone, replaced, and auto-played', async () => {
  const jid = 'premove-test@g.us'
  const sent = []
  const sock = {
    sendMessage: async (_jid, content) => {
      sent.push(content)
      return { key: { id: `m${sent.length}` } }
    }
  }
  const options = { sock, jid, g: {}, tidy: () => {} }
  const random = Math.random

  try {
    await chessMessage({ ...options, user: 'white', target: 'black', text: '.chess @black' })
    await chessMessage({ ...options, user: 'white', text: '2' })
    Math.random = () => 0
    await chessMessage({ ...options, user: 'black', text: '.accept' })
    Math.random = random

    await chessMessage({ ...options, user: 'black', text: '.p e5' })
    await chessMessage({ ...options, user: 'black', text: '.p undo' })
    assert.ok(sent.some(message => message.text === 'Your advance move is withdrawn.'))

    await chessMessage({ ...options, user: 'white', text: 'e4' })
    assert.doesNotMatch(sent.filter(message => message.image).at(-1).caption, /had declared: e5/)

    await chessMessage({ ...options, user: 'white', text: '.p Nf3' })
    await chessMessage({ ...options, user: 'black', text: 'e5' })
    assert.match(sent.filter(message => message.image).at(-1).caption, /@white had declared: Nf3/)

    await chessMessage({ ...options, user: 'white', text: '.p Bc4' })
    await chessMessage({ ...options, user: 'white', text: '.p d4' })
    await chessMessage({ ...options, user: 'black', text: 'Nc6' })
    assert.match(sent.filter(message => message.image).at(-1).caption, /@white had declared: d4/)

    await chessMessage({ ...options, user: 'black', text: 'Nf6' })
    assert.match(sent.filter(message => message.image).at(-1).caption, /^Nf6/)

    await chessMessage({ ...options, user: 'black', text: '.p c4' })
    await chessMessage({ ...options, user: 'white', text: 'c4' })
    assert.match(sent.filter(message => message.image).at(-1).caption, /advance move \(c4\) was not permitted/)
    await chessMessage({ ...options, user: 'black', text: 'd5' })
    assert.match(sent.filter(message => message.image).at(-1).caption, /^d5/)
  } finally {
    Math.random = random
    await chessMessage({ ...options, user: 'white', text: '.chess stop' })
  }
})

test('completed games do not persist player records or replays', async () => {
  const jid = 'no-history-test@g.us'
  const groupSettings = {}
  const sent = []
  const sock = {
    sendMessage: async (_jid, content) => {
      sent.push(content)
      return { key: { id: `m${sent.length}` } }
    }
  }
  const options = { sock, jid, g: groupSettings, tidy: () => {} }
  const random = Math.random

  try {
    Math.random = () => 0
    await chessMessage({ ...options, user: 'white', target: 'black', text: '.chess @black' })
    await chessMessage({ ...options, user: 'white', text: '1' })
    await chessMessage({ ...options, user: 'black', text: '.accept' })
    for (const [user, move] of [['white', 'f3'], ['black', 'e5'], ['white', 'g4'], ['black', 'Qh4']])
      await chessMessage({ ...options, user, text: move })

    assert.deepEqual(groupSettings, {})
    assert.match(sent.filter(message => message.image).at(-1).caption, /victorious by checkmate/)
  } finally {
    Math.random = random
    await chessMessage({ ...options, user: 'white', text: '.chess stop' })
  }
})
