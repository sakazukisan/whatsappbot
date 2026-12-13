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
  const input = text.trim()
  const legal = chess.moves({ verbose: true })
  const uci = input.match(/^([a-h][1-8])([a-h][1-8])([qrbn])?$/i)
  const move = uci
    ? legal.find(m => m.from === uci[1].toLowerCase() && m.to === uci[2].toLowerCase() && (m.promotion || '') === (uci[3] || '').toLowerCase())
    : legal.find(m => {
      const san = input.replace(/^0-0(-0)?/i, m => m.toUpperCase().replaceAll('0', 'O'))
      const normalize = s => s.toLowerCase().replace(/[+#]$/, '').replaceAll('=', '')
      return normalize(m.san) === normalize(san)
    })
  return move ? chess.move({ from: move.from, to: move.to, promotion: move.promotion }) : null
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
  let result = winner ? `${tag(winner)} is victorious by ${reason}` : `A draw, by ${reason}`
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
      if (got.length) result += `\n🏅 ${tag(winner)} has earned ${got.join(', ')}`
      result += ` (+${3 + upset + hot} points)${upset ? ' 🗡️ A giant has been felled!' : ''}${hot ? ` 🔥 ${win.streak} victories in succession!` : ''}`
      for (const [fan, pick] of Object.entries(game.picks || {})) if (pick === winner) { stats(fan).fan = (stats(fan).fan || 0) + 1; fans.push(fan) }
      if (fans.length) result += `\n🔮 Correctly foretold by: ${fans.map(tag).join(' ')}`
    } else {
      for (const u of [game.w, game.b]) { const p = stats(u); p.d++; p.pts++; p.streak = 0 }
      result += ' (+1 point apiece)'
    }
    await save()
  } else result += ' (too brief an affair to merit points)'
  if (loser) {
    if (isProtected(loser)) result += `\n\n${RESPECT[Math.floor(Math.random() * RESPECT.length)]}`
    else if (!g.roastOff && !g.noroast?.[loser]) result += `\n\n🔥 ${lossLine(game.chess, tag(loser), loser === game.w ? 'w' : 'b', reason)}`
  }
  if (game.chess.history().length) result += `\n\nTo study the contest: https://lichess.org/analysis/pgn/${game.chess.history().map(encodeURIComponent).join('_')}\nBOT REMATCH for another bout · BOT REPLAY to witness it again`
  lastGame.set(jid, { w: game.w, b: game.b, control: game.control })
  const name = opening(game.chess.history())
  if (name) result += `\nThe opening: ${name}`
  if (game.chess.history().length) { g.replay = game.chess.history(); await save() }
  game.fans = fans
  game.board = undefined // keep the final position
  await show(sock, jid, game, `🏁 ${result}`)
}

function arm(sock, jid, g, save) {
  const game = games.get(jid), side = game.chess.turn(), other = side === 'w' ? 'b' : 'w'
  clearTimeout(game.timer)
  game.since = Date.now()
  const clockId = game.clockId = (game.clockId || 0) + 1
  game.timer = setTimeout(() => {
    if (games.get(jid) !== game || game.clockId !== clockId) return
    if (Date.now() - game.since < game.time[side]) return arm(sock, jid, g, save)
    game.time[side] = 0
    const draw = game.chess.isInsufficientMaterial()
    finish(sock, jid, g, save, draw ? null : game[other], draw ? 'timeout against insufficient material' : 'timeout').catch(console.error)
  }, game.time[side])
}

export function clockExpired(game, now = Date.now()) {
  const side = game.chess.turn()
  return now - game.since >= game.time[side]
}

// returns true when the message was part of a chess game
export async function chessMessage({ sock, jid, g, user, target, text, save, tidy }) {
  const game = games.get(jid), [word] = text.toLowerCase().split(/\s+/)
  const post = (t, mentions = []) => sock.sendMessage(jid, { text: t, mentions })
  const say = (t, mentions) => post(t, mentions).then(m => { setTimeout(() => remove(m?.key), 20000).unref(); return true })
  const remove = key => key && sock.sendMessage(jid, { delete: key }).catch(() => {})

  if (word === '.ranks') {
    const rows = Object.entries(g.chess || {}).sort((a, b) => b[1].pts - a[1].pts).slice(0, 10)
    return post(rows.length ? '♟️ The Chess Order of Merit\n' + rows.map(([u, s], i) => `${i + 1}. ${tag(u)} ${s.pts} pts · ${title(s.pts)}${s.fan ? ` · 🔮${s.fan}` : ''} (${s.w}W ${s.d}D ${s.l}L)`).join('\n') : 'No games have yet been played.', rows.map(r => r[0])).then(m => { const old = boards.get(jid); boards.set(jid, m?.key); remove(old); return true })
  }
  if (word === '.chess' && text.toLowerCase().trim() === '.chess stop') {
    if (!game) return say('There is no game or challenge to call off.')
    if (game.from !== user) return say('Only the party who began this game may call it off.')
    clearTimeout(game.timer)
    games.delete(jid)
    remove(game.board)
    remove(game.menu)
    remove(game.prompt)
    return say('♟️ The game has been called off by its instigator.')
  }
  if (game?.chess && clockExpired(game)) {
    const side = game.chess.turn(), other = side === 'w' ? 'b' : 'w'
    game.time[side] = 0
    const draw = game.chess.isInsufficientMaterial()
    await finish(sock, jid, g, save, draw ? null : game[other], draw ? 'timeout against insufficient material' : 'timeout')
    return true
  }
  if (word === '.p') {
    if (!game?.chess) return say('No game of chess is presently in progress.')
    if (![game.w, game.b].includes(user)) return say('Only the players may declare a move in advance.')
    const request = text.trim().slice(2).trim()
    game.premoves ??= {}
    if (request.toLowerCase() === 'undo') {
      if (!game.premoves[user]) return say('You have declared no advance move to withdraw.')
      delete game.premoves[user]
      return say('Your advance move is withdrawn.')
    }
    if (!MOVE.test(request)) return say('Pray use BOT P <move> or BOT P undo')
    if (user === game[game.chess.turn()]) return say('The turn is yours. Send BOT <move>; BOT P is reserved for your next.')
    game.premoves[user] = request
    tidy()
    return say(`Advance move noted: ${request}`)
  }
  if (word === '.chess') {
    if (game && (game.chess || Date.now() - game.made < 120000)) return say('A game or challenge is already afoot in this parlour.')
    if (!target || target === user) return say('Pray use BOT CHESS @opponent')
    const challenge = { from: user, to: target, made: Date.now() }
    games.set(jid, challenge)
    challenge.menu = (await post(`⏱️ ${tag(user)}, pray choose the measure of time (send BOT followed by the number):\n` + TIMES.map(([n, m, i], k) => `${k + 1}. ${n} ${m === 1440 ? '24 hours apiece' : `${m}+${i}`}`).join('\n'), [user]))?.key
    return true
  }
  if (word === '.rematch') {
    const old = lastGame.get(jid)
    if (game || !old || ![old.w, old.b].includes(user)) return say('You have no concluded game to contest anew.')
    const to = user === old.w ? old.b : old.w
    games.set(jid, { from: user, to, control: old.control, colors: [old.b, old.w], made: Date.now() })
    return post(`${tag(to)}, will you grant a return match, colours exchanged? Send BOT ACCEPT or BOT DECLINE`, [to]).then(() => true)
  }
  if (!game) return false

  if (!game.chess) {
    if (user === game.from && !game.control && TIMES[word - 1]) {
      game.control = TIMES[word - 1]
      tidy()
      game.prompt = (await post(`${tag(game.to)}, ${tag(user)} has thrown down the gauntlet. Send BOT ACCEPT or BOT DECLINE`, [game.to, user]))?.key
      return true
    }
    if (word === '.decline' && [game.from, game.to].includes(user)) { games.delete(jid); return say('The challenge is withdrawn.') }
    if (word !== '.accept' || user !== game.to || !game.control) return false
    const [, minutes, inc] = game.control
    const [w, b] = game.colors || (Math.random() < 0.5 ? [game.from, game.to] : [game.to, game.from])
    Object.assign(game, { chess: new Chess(), w, b, inc: inc * 1000, time: { w: minutes * 60000, b: minutes * 60000 } })
    tidy(); remove(game.menu); remove(game.prompt)
    await show(sock, jid, game, 'Let battle commence! Spectators: BOT PREDICT @player. White moves first. Precede your move with BOT, e.g. BOT e4 or BOT e2e4')
    arm(sock, jid, g, save)
    return true
  }

  if (word === '.predict') {
    if ([game.w, game.b].includes(user) || ![game.w, game.b].includes(target)) return say('For spectators only: BOT PREDICT @player')
    if (game.chess.history().length >= 10 || (game.picks ??= {})[user]) return say('The time for your prophecy has passed.')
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
    return post(`A draw is proposed. ${tag(opponent)} may send BOT DRAW to accept.`, [opponent]).then(() => true)
  }
  const side = game.chess.turn()
  if (user !== game[side] || !MOVE.test(text)) return false
  const left = game.time[side] - (Date.now() - game.since)
  const move = tryMove(game.chess, text)
  tidy()
  if (!move) {
    const notice = await post(`That move is not permitted: ${text}`)
    setTimeout(() => remove(notice?.key), 5000)
    return true
  }
  delete game.premoves?.[user]
  game.time[side] = Math.max(left, 0) + game.inc
  game.last = move
  game.offer = null
  if (game.chess.isCheckmate()) await finish(sock, jid, g, save, user, 'checkmate')
  else if (game.chess.isDraw()) await finish(sock, jid, g, save, null, 'rule')
  else {
    let note = move.san
    let lastMover = user
    const premoveUser = game.chess.turn() === 'w' ? game.w : game.b
    const premove = game.premoves?.[premoveUser]
    if (premove) {
      delete game.premoves[premoveUser]
      const premoveSide = game.chess.turn()
      const automatic = tryMove(game.chess, premove)
      if (automatic) {
        game.time[premoveSide] += game.inc
        game.last = automatic
        game.offer = null
        note += ` · ${tag(premoveUser)} had declared: ${automatic.san}`
        lastMover = premoveUser
      } else note += ` · ${tag(premoveUser)}’s advance move (${premove}) was not permitted and is discarded`
    }
    if (lastMover !== user && game.chess.isCheckmate()) {
      await finish(sock, jid, g, save, lastMover, 'checkmate')
      return true
    }
    if (lastMover !== user && game.chess.isDraw()) {
      await finish(sock, jid, g, save, null, 'rule')
      return true
    }
    clearTimeout(game.timer)
    game.clockId = (game.clockId || 0) + 1
    await show(sock, jid, game, `${note}${game.chess.inCheck() ? ' check!' : ''}${opening(game.chess.history()) ? ` · ${opening(game.chess.history())}` : ''}`)
    if (games.get(jid) === game) arm(sock, jid, g, save)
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
