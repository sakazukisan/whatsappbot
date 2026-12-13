import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import readline from 'node:readline'
import { Decompress } from 'fzstd'
import { Readable } from 'node:stream'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Chess } from 'chess.js'
import ffmpeg from 'ffmpeg-static'

const DB = 'https://database.lichess.org/lichess_db_puzzle.csv.zst'
const MIN = 2500, SIZE = 2000
await fs.mkdir('library', { recursive: true })

// stream every zstd frame (the built-in and fzstd streams stop after the first)
export async function* unzip(body) {
  let buf = Buffer.alloc(0), z, checksum, out = []
  for await (const chunk of body) {
    buf = Buffer.concat([buf, chunk])
    while (buf.length >= 3) {
      let n, last
      if (!z) {
        if (buf.length < 8) break
        if ((buf.readUInt32LE(0) & 0xfffffff0) >>> 0 === 0x184d2a50) {
          n = 8 + buf.readUInt32LE(4)
          if (buf.length < n) break
          buf = buf.subarray(n)
          continue
        }
        const d = buf[4], single = d & 32
        n = 5 + (single ? 0 : 1) + [0, 1, 2, 4][d & 3] + [single ? 1 : 0, 2, 4, 8][d >> 6]
        if (buf.length < n) break
        checksum = d & 4
        z = new Decompress(c => out.push(Buffer.from(c)))
        z.push(buf.subarray(0, n))
      } else {
        const h = buf.readUIntLE(0, 3)
        last = h & 1
        n = 3 + (((h >> 1) & 3) === 1 ? 1 : h >> 3) + (last && checksum ? 4 : 0)
        if (buf.length < n) break
        z.push(buf.subarray(0, n), Boolean(last))
        if (last) z = undefined
      }
      buf = buf.subarray(n)
    }
    yield* out
    out = []
  }
}

// first run: stream the Lichess database and keep SIZE well-liked puzzles rated MIN+
async function pool() {
  try { return JSON.parse(await fs.readFile('pool.json', 'utf8')) } catch {}
  const abort = new AbortController()
  const res = await fetch(DB, { signal: abort.signal })
  if (!res.ok) throw new Error('Lichess database unavailable')
  const list = []
  // aborting the download ends the stream with an error; without handlers that crashed the bot on the first puzzle
  const input = Readable.from(unzip(res.body)).on('error', () => {})
  const rl = readline.createInterface({ input, crlfDelay: Infinity }).on('error', () => {})
  for await (const line of rl) {
    const [id, fen, moves, rating, , popularity] = line.split(',')
    if (Number(rating) >= MIN && Number(popularity) >= 80) list.push({ id, fen, moves, rating: Number(rating) })
    if (list.length >= SIZE) break
  }
  abort.abort()
  if (!list.length) throw new Error('No puzzles read')
  await fs.writeFile('pool.json', JSON.stringify(list))
  return list
}

export const library = async () => (await fs.readdir('library')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort()
export const read = async date => JSON.parse(await fs.readFile(`library/${date}.json`, 'utf8'))

export async function daily(date) {
  if ((await library()).includes(date)) return date
  const used = new Set(await Promise.all((await library()).map(async d => (await read(d)).id)))
  const fresh = (await pool()).filter(p => !used.has(p.id))
  const p = fresh[Math.floor(Math.random() * fresh.length)]
  const [first, ...rest] = p.moves.split(' ')
  const board = new Chess(p.fen)
  const play = m => board.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
  play(first) // Lichess FEN is one move before the puzzle starts
  const fen = board.fen(), color = board.turn() === 'w' ? 'white' : 'black'
  const solution = rest.map(m => play(m).san).join(' ')
  const res = await fetch('https://lichess1.org/export/fen.gif?' + new URLSearchParams({ fen, color, lastMove: first }))
  if (!res.ok) throw new Error('Lichess image unavailable')
  const gif = path.join(os.tmpdir(), `${p.id}.gif`)
  await fs.writeFile(gif, Buffer.from(await res.arrayBuffer()))
  await promisify(execFile)(ffmpeg, ['-y', '-i', gif, '-frames:v', '1', `library/${date}.png`])
  await fs.rm(gif)
  await fs.writeFile(`library/${date}.json`, JSON.stringify({ id: p.id, rating: p.rating, color, solution }))
  return date
}
