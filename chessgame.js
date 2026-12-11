import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import ffmpeg from 'ffmpeg-static'
import { createRequire } from 'node:module'
import { Chess } from 'chess.js'
import { Resvg } from '@resvg/resvg-js'
import { isProtected, lossLine, RESPECT, opening, award } from './banter.js'

// board images are drawn locally, so no web request per move
const sprite = fs.readFileSync(createRequire(import.meta.url).resolve('cm-chessboard/assets/pieces/standard.svg'), 'utf8')
const defs = sprite.slice(sprite.indexOf('>', sprite.indexOf('<svg')) + 1, sprite.lastIndexOf('</svg>'))
// 3x5 pixel labels, so the server needs no fonts
const FONT = { a: '000011101101111', b: '100100111101111', c: '000111100100111', d: '001001111101111', e: '111101111100111', f: '011100110100100', g: '111101111001110', h: '100100111101101', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001', 5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111' }
const label = (ch, x, y) => [...FONT[ch]].map((on, i) => on === '1' ? `<rect x="${x + i % 3 * 4}" y="${y + Math.floor(i / 3) * 4}" width="4" height="4" fill="#222"/>` : '').join('')

export function render(chess, flip, last) {
  let body = ''
  const files = 'abcdefgh'
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const sq = files[flip ? 7 - c : c] + (flip ? r + 1 : 8 - r)
    const x = 32 + c * 80, y = r * 80
    const hit = last && (sq === last.from || sq === last.to)
    body += `<rect x="${x}" y="${y}" width="80" height="80" fill="${hit ? '#cdd26a' : (r + c) % 2 ? '#b58863' : '#f0d9b5'}"/>`
    const p = chess.get(sq)
    if (p) body += `<g transform="translate(${x},${y}) scale(2)"><use href="#${p.color}${p.type}"/></g>`
    if (c === 0) body += label(sq[1], 10, y + 30)
    if (r === 7) body += label(sq[0], x + 34, 646)
  }
  return new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="672" height="672"><defs>${defs}</defs><rect width="672" height="672" fill="#eee"/>${body}</svg>`, { font: { loadSystemFonts: false } }).render().asPng()
}

const TIMES = [['Bullet', 1, 0], ['Blitz', 3, 2], ['Blitz', 5, 0], ['Rapid', 10, 0], ['Rapid', 15, 10], ['Daily', 1440, 0]]
export const MOVE = /^([a-h][1-8][a-h][1-8][qrbn]?|[kqrbn]?[a-h]?[1-8]?x?[a-h][1-8](=?[qrbn])?[+#]?|[o0]-[o0](-[o0])?[+#]?)$/i
const lastGame = new Map()
const title = pts => ['Pawn', 'Knight', 'Bishop', 'Rook', 'Queen', 'King'][[10, 25, 50, 100, 200].filter(n => pts >= n).length]
const blank = () => ({ pts: 0, w: 0, d: 0, l: 0, streak: 0, fan: 0 })
const material = chess => {
  const diff = chess.board().flat().reduce((n, p) => p ? n + (p.color === 'w' ? 1 : -1) * { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }[p.type] : n, 0)
  return diff ? ` | ${diff > 0 ? 'White' : 'Black'} +${Math.abs(diff)}` : ''
}
const boards = new Map()
const games = new Map() // one per group; unfinished games end if the bot restarts

const tag = u => '@' + u.split('@')[0]
const clock = ms => ms >= 3600000 ? `${Math.ceil(ms / 3600000)}h` : `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

export function tryMove(chess, text) {
  const uci = text.match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/i)
  const san = text.replace(/^[o0]-[o0](-[o0])?/i, m => m.toUpperCase().replaceAll('0', 'O'))
    .replace(/^[nrqk]/, c => c.toUpperCase()).replace(/=?[qrbn](?=[+#]?$)/, c => c.toUpperCase())
  const options = uci ? [{ from: uci[1].toLowerCase(), to: uci[2].toLowerCase(), promotion: uci[3]?.toLowerCase() }] : [san, san.replace(/^b/, 'B')]
  for (const m of options) try { return chess.move(m, { strict: false }) } catch {}
  return null
}

async function show(sock, jid, game, note) {
  const turn = game.chess.turn()
  const text = `${note}\n⬜ ${tag(game.w)} ${clock(game.time.w)}\n⬛ ${tag(game.b)} ${clock(game.time.b)}${material(game.chess)}`
  const sent = await sock.sendMessage(jid, { image: render(game.chess, turn === 'b', game.last), caption: text, mentions: [game.w, game.b, ...(game.fans || [])] })
  // keep one board in the chat (a bot can delete its own messages without admin)
  const old = game.board
  game.board = sent?.key
  if (old) sock.sendMessage(jid, { delete: old }).catch(() => {})
}

async function finish(sock, jid, g, save, winner, reason) {
  const game = games.get(jid)
  if (!game?.chess) return
  games.delete(jid)
  clearTimeout(game.timer)
  let result = winner ? `${tag(winner)} wins by ${reason}` : `Draw: ${reason}`
  const loser = winner && (winner === game.w ? game.b : game.w), fans = []
  // very short games score nothing, to stop point farming
  if (game.chess.history().length >= 4) {
    const table = (g.chess ??= {}), stats = u => (table[u] ??= blank())
    if (winner) {
      const win = stats(winner), lose = stats(loser)
      const upset = lose.pts - win.pts >= 10 ? 2 : 0
      win.streak = (win.streak || 0) + 1
      const hot = win.streak >= 3 ? 1 : 0
      win.pts += 3 + upset + hot
      win.w++; lose.l++; lose.streak = 0
      const plies = game.chess.history().length
      const got = award(win, { won: true, upset, plies })
      award(lose, { plies })
      if (got.length) result += `\n🏅 ${tag(winner)} unlocked ${got.join(', ')}`
      result += ` (+${3 + upset + hot} points)${upset ? ' 🗡️ giant killer!' : ''}${hot ? ` 🔥 ${win.streak} in a row!` : ''}`
      for (const [fan, pick] of Object.entries(game.picks || {})) if (pick === winner) { stats(fan).fan = (stats(fan).fan || 0) + 1; fans.push(fan) }
      if (fans.length) result += `\n🔮 Called it: ${fans.map(tag).join(' ')}`
    } else {
      for (const u of [game.w, game.b]) { const p = stats(u); p.d++; p.pts++; p.streak = 0 }
      result += ' (+1 point each)'
    }
    await save()
  } else result += ' (too short to score)'
  if (loser) {
    if (isProtected(loser)) result += `\n\n${RESPECT[Math.floor(Math.random() * RESPECT.length)]}`
    else if (!g.roastOff && !g.noroast?.[loser]) result += `\n\n🔥 ${lossLine(game.chess, tag(loser), loser === game.w ? 'w' : 'b', reason)}`
  }
  if (game.chess.history().length) result += `\n\nReview: https://lichess.org/analysis/pgn/${game.chess.history().map(encodeURIComponent).join('_')}\n.rematch to play again · .replay to watch`
  lastGame.set(jid, { w: game.w, b: game.b, control: game.control })
  const name = opening(game.chess.history())
  if (name) result += `\nOpening: ${name}`
  if (game.chess.history().length) { g.replay = game.chess.history(); await save() }
  game.fans = fans
  game.board = undefined // keep the final position
  await show(sock, jid, game, `🏁 ${result}`)
}

function arm(sock, jid, g, save) {
  const game = games.get(jid), side = game.chess.turn(), other = side === 'w' ? 'b' : 'w'
  clearTimeout(game.timer)
  game.since = Date.now()
  game.timer = setTimeout(() => {
    game.time[side] = 0
    const bare = game.chess.board().flat().filter(p => p?.color === other).length === 1
    finish(sock, jid, g, save, bare ? null : game[other], bare ? 'timeout against a bare king' : 'timeout').catch(console.error)
  }, game.time[side])
}

// returns true when the message was part of a chess game
export async function chessMessage({ sock, jid, g, user, target, text, save, tidy }) {
  const game = games.get(jid), [word] = text.toLowerCase().split(/\s+/)
  const post = (t, mentions = []) => sock.sendMessage(jid, { text: t, mentions })
  const say = (t, mentions) => post(t, mentions).then(m => { setTimeout(() => remove(m?.key), 20000).unref(); return true })
  const remove = key => key && sock.sendMessage(jid, { delete: key }).catch(() => {})

  if (word === '.ranks') {
    const rows = Object.entries(g.chess || {}).sort((a, b) => b[1].pts - a[1].pts).slice(0, 10)
    return post(rows.length ? '♟️ Chess ranks\n' + rows.map(([u, s], i) => `${i + 1}. ${tag(u)} ${s.pts} pts · ${title(s.pts)}${s.fan ? ` · 🔮${s.fan}` : ''} (${s.w}W ${s.d}D ${s.l}L)`).join('\n') : 'No games yet.', rows.map(r => r[0])).then(m => { const old = boards.get(jid); boards.set(jid, m?.key); remove(old); return true })
  }
  if (word === '.chess') {
    if (game && (game.chess || Date.now() - game.made < 120000)) return say('A game or challenge is already open here.')
    if (!target || target === user) return say('Use .chess @opponent')
    const challenge = { from: user, to: target, made: Date.now() }
    games.set(jid, challenge)
    challenge.menu = (await post(`⏱️ ${tag(user)}, pick a time control (reply with the number):\n` + TIMES.map(([n, m, i], k) => `${k + 1}. ${n} ${m === 1440 ? '24h each' : `${m}+${i}`}`).join('\n'), [user]))?.key
    return true
  }
  if (word === '.rematch') {
    const old = lastGame.get(jid)
    if (game || !old || ![old.w, old.b].includes(user)) return say('No finished game of yours to rematch.')
    const to = user === old.w ? old.b : old.w
    games.set(jid, { from: user, to, control: old.control, colors: [old.b, old.w], made: Date.now() })
    return post(`${tag(to)}, rematch with colours swapped? .accept or .decline`, [to]).then(() => true)
  }
  if (!game) return false

  if (!game.chess) {
    if (user === game.from && !game.control && TIMES[word - 1]) {
      game.control = TIMES[word - 1]
      tidy()
      game.prompt = (await post(`${tag(game.to)}, ${tag(user)} challenges you. Send .accept or .decline`, [game.to, user]))?.key
      return true
    }
    if (word === '.decline' && [game.from, game.to].includes(user)) { games.delete(jid); return say('Challenge cancelled.') }
    if (word !== '.accept' || user !== game.to || !game.control) return false
    const [, minutes, inc] = game.control
    const [w, b] = game.colors || (Math.random() < 0.5 ? [game.from, game.to] : [game.to, game.from])
    Object.assign(game, { chess: new Chess(), w, b, inc: inc * 1000, time: { w: minutes * 60000, b: minutes * 60000 } })
    tidy(); remove(game.menu); remove(game.prompt)
    await show(sock, jid, game, 'Game on! Others: .predict @player. White to move. Just type your move, e.g. e4 or e2e4')
    arm(sock, jid, g, save)
    return true
  }

  if (word === '.predict') {
    if ([game.w, game.b].includes(user) || ![game.w, game.b].includes(target)) return say('Spectators only: .predict @player')
    if (game.chess.history().length >= 10 || (game.picks ??= {})[user]) return say('Predictions are closed for you.')
    game.picks[user] = target
    tidy()
    return true
  }
  if (![game.w, game.b].includes(user)) return false
  const opponent = user === game.w ? game.b : game.w
  if (word === '.resign') { await finish(sock, jid, g, save, opponent, 'resignation'); return true }
  if (word === '.draw') {
    if (game.offer && game.offer !== user) { await finish(sock, jid, g, save, null, 'agreement'); return true }
    game.offer = user
    return post(`Draw offered. ${tag(opponent)} send .draw to accept.`, [opponent]).then(() => true)
  }
  const side = game.chess.turn()
  if (user !== game[side] || !MOVE.test(text)) return false
  const left = game.time[side] - (Date.now() - game.since)
  const move = tryMove(game.chess, text)
  tidy()
  if (!move) {
    const notice = await post(`Illegal move: ${text}`)
    setTimeout(() => remove(notice?.key), 5000)
    return true
  }
  game.time[side] = Math.max(left, 0) + game.inc
  game.last = move
  game.offer = null
  if (game.chess.isCheckmate()) await finish(sock, jid, g, save, user, 'checkmate')
  else if (game.chess.isDraw()) await finish(sock, jid, g, save, null, 'rule')
  else {
    arm(sock, jid, g, save)
    await show(sock, jid, game, `${move.san}${game.chess.inCheck() ? ' check!' : ''}${opening(game.chess.history()) ? ` · ${opening(game.chess.history())}` : ''}`)
    if (games.get(jid) === game && game.chess.turn() !== side) arm(sock, jid, g, save) // upload time is not charged
  }
  return true
}

export const gameFacts = (jid, user) => {
  const g = games.get(jid)
  if (!g?.chess) return 'no live game'
  const side = user === g.w ? 'White' : user === g.b ? 'Black' : 'spectating'
  return `live game, they are ${side}, moves: ${g.chess.history().join(' ') || 'none'}${material(g.chess)}`
}

// MP4 of a finished game, one position per frame
export async function replayVideo(moves) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'r-'))
  try {
    const chess = new Chess()
    for (let i = 0; i <= moves.length; i++) {
      const last = i ? chess.move(moves[i - 1]) : null
      await fs.promises.writeFile(path.join(dir, `f${String(i).padStart(4, '0')}.png`), render(chess, false, last))
    }
    const out = path.join(dir, 'out.mp4')
    await promisify(execFile)(ffmpeg, ['-y', '-framerate', '1.25', '-i', path.join(dir, 'f%04d.png'), '-vf', 'fps=10,format=yuv420p', '-c:v', 'libx264', out], { timeout: 120000 })
    return await fs.promises.readFile(out)
  } finally { await fs.promises.rm(dir, { recursive: true, force: true }) }
}
