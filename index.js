import makeWASocket, { useMultiFileAuthState, DisconnectReason, downloadMediaMessage, jidNormalizedUser, normalizeMessageContent, fetchLatestBaileysVersion } from 'baileys'
import pino from 'pino'
import qrcode from 'qrcode-terminal'
import ffmpeg from 'ffmpeg-static'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs/promises'
import os from 'node:os'
import readline from 'node:readline/promises'
import { sendSoundSticker } from './sound.js'
import { daily, library, read } from './puzzles.js'
import { submit, top, weekOf } from './game.js'
import { chessMessage, MOVE, gameFacts, replayVideo } from './chessgame.js'
import { learn, isProtected, namesBoss, backfire, roastLine, aiReply, remember } from './banter.js'
import { downloadVideo, downloadSong, DownloadError, MAX_VIDEO_MB } from './download.js'
import { parseClip } from './clip.js'
import { parseVoice, speak } from './tts.js'
import { flip, eightBall, dice, choose, calc } from './fun.js'
import path from 'node:path'

const BOT_PREFIX = /^bot\b\s*/i
const TZ = 'Africa/Lagos', DAILY_HOUR = 8
const run = promisify(execFile)
const DATA = process.env.SIM ? 'data-sim.json' : 'data.json'
const sent = new Map(), warned = new Set(), panels = new Map() // sent: ids of the bot's own messages
const sssPending = new Map(), commandCooldowns = new Map()
let activeDownloads = 0
const DM_ALLOWED = (process.env.DM_ALLOWED || '').split(/[\s,]+/).map(n => n.replace(/\D/g, '')).filter(Boolean)
const LIMITED_COMMANDS = new Set(['s', 'ss', 'sss', 'note', 'toimg', 'poll', 'puzzle', 'library', 'solution', 'answer', 'top', 'ranks', 'roast', 'noroast', 'profile', 'replay', 'menu', 'download', 'play', 'mp3', 'vn'])
const COMMANDS = new Set([...LIMITED_COMMANDS, 'flip', 'dice', '8ball', 'choose', 'calc', 'ping', 'chess', 'accept', 'decline', 'rematch', 'p', 'predict', 'resign', 'draw', 'kick', 'ban', 'unban', 'warn', 'resetwarn', 'promote', 'demote', 'del', 'tagall', 'antilink', 'welcome', 'daily'])
const CHESS_COMMANDS = new Set(['chess', 'ranks', 'rematch', 'p', 'accept', 'decline', 'predict', 'resign', 'draw'])
let db = {}
try { db = JSON.parse(await fs.readFile(DATA, 'utf8')) } catch (e) { if (e.code !== 'ENOENT') throw e }
let writing = Promise.resolve()
const save = () => (writing = writing.catch(() => {}).then(() => fs.writeFile(DATA, JSON.stringify(db, null, 2))))
const group = id => (db[id] ??= { banned: [], warns: {}, antilink: false, welcome: false, daily: false, posted: '' })

const ids = p => (typeof p === 'string' ? [p] : [p?.id, p?.lid, p?.phoneNumber]).filter(Boolean).map(jidNormalizedUser)
const same = (a, b) => ids(a).some(x => ids(b).includes(x))

// max length of animated/sound stickers in seconds (env STICKER_SECONDS, default 10)
const STICKER_SECONDS = Math.min(Math.max(Number(process.env.STICKER_SECONDS) || 10, 1), 30)

export async function toSticker(buf, video, secs = STICKER_SECONDS) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 's-'))
  const input = path.join(dir, 'in'), out = path.join(dir, 'out.webp')
  try {
    await fs.writeFile(input, buf)
    // lower quality until it fits WhatsApp's sticker size limit
    // longer clips need a lower frame rate as well as lower quality to stay under the size limit
    for (const [q, fps] of video ? [[60, 12], [40, 10], [25, 8], [15, 8], [8, 6], [5, 5]] : [[60], [35], [15], [5]]) {
      const vf = `${video ? `fps=${fps},` : ''}scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000`
      await run(ffmpeg, ['-y', '-i', input, ...(video ? ['-t', String(secs), '-loop', '0'] : ['-frames:v', '1']), '-an', '-vf', vf, '-c:v', 'libwebp', '-q:v', String(q), out], { timeout: 120000 })
      const res = await fs.readFile(out)
      if (res.length <= (video ? 500_000 : 100_000)) return res
    }
    throw new Error('Too large for a sticker, try a shorter clip')
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
async function sendPuzzle(sock, jid, date) {
  const p = await read(date)
  await sock.sendMessage(jid, { image: await fs.readFile(`library/${date}.png`), caption: `♟️ Lichess puzzle ${p.rating} (${date})\n${p.color} to move. ${date === today() ? 'Send BOT ANSWER <move>. Solution tomorrow.' : `Answer: BOT SOLUTION ${date}`}` })
}

async function ffconvert(buf, args, ext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'c-'))
  try {
    await fs.writeFile(path.join(dir, 'in'), buf)
    await run(ffmpeg, ['-y', '-i', path.join(dir, 'in'), ...args, path.join(dir, 'out.' + ext)], { timeout: 60000 })
    return await fs.readFile(path.join(dir, 'out.' + ext))
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

// cuts [start, start+length) out of any audio and returns it as a padded opus file
const clipAudio = (buf, { start, length }) => ffconvert(buf, [
  '-vn', '-ss', String(start), '-t', String(length), '-af', `apad,atrim=duration=${length}`,
  '-c:a', 'libopus', '-ac', '1', '-ar', '48000', '-b:a', '32k'
], 'ogg')

async function sssVideo(video, audio, secs = STICKER_SECONDS) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sss-'))
  const input = path.join(dir, 'video'), sound = path.join(dir, 'audio'), out = path.join(dir, 'out.mp4')
  try {
    await Promise.all([fs.writeFile(input, video), fs.writeFile(sound, audio)])
    await run(ffmpeg, [
      '-y', '-i', input, '-i', sound,
      '-map', '0:v:0', '-map', '1:a:0', '-t', String(secs),
      '-vf', `tpad=stop_mode=clone:stop_duration=${secs}`,
      '-af', `apad,atrim=duration=${secs}`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30',
      '-c:a', 'aac', '-b:a', '96k', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', out
    ], { timeout: 60000 })
    return await fs.readFile(out)
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

const MENU = `╭━━━━━━━━━━━━━━━━━━╮
   🤖  *BOT MENU*
╰━━━━━━━━━━━━━━━━━━╯
_Start every message with_ *BOT*

🎬 *MEDIA*
▸ *BOT DOWNLOAD* <link> — Reels, Shorts, TikTok & more (max ${MAX_VIDEO_MB} MB)
   _or just_ *BOT* <link>
▸ *BOT PLAY* <song> — get a song as MP3
▸ *BOT VN* <text> — I send it as a voice note _(e.g._ *BOT VN fr: bonjour*_)_
▸ *BOT MP3* [0:10-0:40] — audio from a video or voice note _(reply to it)_
▸ *BOT NOTE* — video note _(reply to a video)_

🎨 *STICKERS*
▸ *BOT S* — image/video to sticker
▸ *BOT SS* [0:30-0:40] — video sound sticker
▸ *BOT SSS* — picture/video + your audio, first 10 s
▸ *BOT SSS* <song> 0:30-0:40 — I fetch the song, range optional
▸ *BOT TOIMG* — still sticker back to image
▸ *BOT POLL* Question | A | B

🎲 *FUN*
▸ *BOT FLIP* · *BOT DICE* [2d6]
▸ *BOT 8BALL* <question>
▸ *BOT CHOOSE* a | b | c
▸ *BOT CALC* (12+8)*3 · *BOT PING*
▸ *BOT ROAST* @name · *BOT NOROAST* — roast opt-out

♟️ *CHESS*
▸ *BOT CHESS* @name — challenge, then *BOT ACCEPT* / *BOT DECLINE*
▸ *BOT CHESS STOP* — cancel your game or challenge
▸ *BOT RESIGN* · *BOT DRAW* · *BOT REMATCH*
▸ *BOT P* <move> — premove · *BOT PREDICT* @player
▸ *BOT RANKS* · *BOT PROFILE* [@name] · *BOT REPLAY*

🧩 *PUZZLES*
▸ *BOT PUZZLE* [date] · *BOT SOLUTION* [date]
▸ *BOT ANSWER* Qxf7+ · *BOT LIBRARY*
▸ *BOT TOP* [last] — weekly scores

💬 _Chat with me:_ *BOT* <anything>
`
const MOD_MENU = `━━━━━━━━━━━━━━━━━━━━
🛡️ *GROUP ADMIN*
▸ *BOT KICK* · *BAN* · *UNBAN* · *WARN* · *RESETWARN* · *PROMOTE* · *DEMOTE* _(reply or @tag)_
▸ *BOT ANTILINK* · *WELCOME* · *DAILY* on|off
▸ *BOT ROAST* on|off · *BOT TAGALL*
▸ *BOT DEL* — delete a message _(reply to it)_`

const cache = new Map()
async function groupInfo(sock, jid) {
  const hit = cache.get(jid)
  if (hit && Date.now() - hit.at < 60000) return hit.meta
  const meta = await sock.groupMetadata(jid)
  cache.set(jid, { meta, at: Date.now() })
  return meta
}

async function handle(sock, msg, forced) {
  // builds the sound sticker / sound video from a picture or video plus an audio clip
  const finishSss = async (visual, video, audio, clip) => {
    const ogg = await clipAudio(audio, clip)
    if (video) {
      return sock.sendMessage(msg.key.remoteJid, {
        video: await sssVideo(visual, ogg, clip.length),
        mimetype: 'video/mp4',
        caption: `🔊 ${Math.round(clip.length)}-second sound overlay`
      })
    }
    return sendSoundSticker(sock, msg.key.remoteJid, await toSticker(visual, false), ogg, false)
  }
  const jid = msg.key.remoteJid
  const content = normalizeMessageContent(msg.message)
  const incoming = forced || (content?.conversation || content?.extendedTextMessage?.text || content?.imageMessage?.caption || content?.videoMessage?.caption || content?.audioMessage?.caption || '').trim()
  const prefixed = Boolean(forced) || BOT_PREFIX.test(incoming)
  const text = (forced ? incoming.replace(/^\./, '') : prefixed ? incoming.replace(BOT_PREFIX, '') : incoming).trim()
  if (!forced && text.startsWith('.')) return
  const inGroup = jid.endsWith('@g.us')
  const sender = { id: msg.key.participant || jid, phoneNumber: msg.key.participantAlt }
  const ctx = (content?.extendedTextMessage || content?.imageMessage || content?.videoMessage || content?.audioMessage)?.contextInfo
  const reply = t => sock.sendMessage(jid, { text: t }, { quoted: msg })

  // private chats: only the owner (this account, the boss numbers, or DM_ALLOWED numbers) may use the bot
  if (!inGroup && !msg.key.fromMe && ![jid, msg.key.remoteJidAlt, sender.id, sender.phoneNumber].some(j => j && (isProtected(j) || DM_ALLOWED.includes(String(j).split('@')[0].split(':')[0].replace(/\D/g, ''))))) return
  if (!prefixed && (!inGroup || !group(jid).antilink)) return
  const chessy = inGroup && (MOVE.test(text) || /^[1-6]$/.test(text))
  const me = { id: sock.user.id, lid: sock.user.lid }
  const waitingSss = [...sssPending.values()].find(p => p.jid === jid && p.promptId === ctx?.stanzaId && p.expiresAt > Date.now())
  const sssAudioReply = Boolean(waitingSss && content?.audioMessage)
  const commandWord = text.toLowerCase().split(/\s+/)[0]
  const directDownload = /^https?:\/\/\S+$/i.test(text)
  const isCommand = COMMANDS.has(commandWord) || directDownload
  const talking = inGroup && !forced && Boolean(text) && !isCommand && !chessy && !sssAudioReply && !sent.has(msg.key.id)
  if (inGroup && text && !forced && !sent.has(msg.key.id)) remember(jid, msg.pushName || 'someone', text)
  const meta = inGroup ? await groupInfo(sock, jid) : null
  if (meta) learn(meta.participants)
  const find = who => meta?.participants.find(p => same(p, who))
  const user = inGroup ? find(sender)?.id || sender.id : sender.id
  const isAdmin = Boolean(find(sender)?.admin) || msg.key.fromMe
  const botAdmin = Boolean(find({ id: sock.user.id, lid: sock.user.lid })?.admin)
  const g = inGroup ? group(jid) : null

  if (g?.antilink && !isAdmin && botAdmin && /(https?:\/\/|chat\.whatsapp\.com|wa\.me\/)/i.test(text))
    return sock.sendMessage(jid, { delete: msg.key })
  if (!prefixed) return
  if (inGroup) {
    // never treat the bot itself as the target when someone is replying to it
    const other = ctx?.mentionedJid?.find(j => !same(j, me)) || (sent.has(ctx?.stanzaId) ? undefined : ctx?.participant)
    const boss = msg.key.fromMe || isProtected(user) || isProtected(sender.phoneNumber)
    if (!botAdmin && /^(chess|antilink)\b/i.test(text) && !warned.has(jid)) {
      warned.add(jid)
      await sock.sendMessage(jid, { text: '⚠️ I’m not a group admin, so I can’t delete your commands and moves. Make me admin to keep the chat clean.' })
    }
    if ((LIMITED_COMMANDS.has(commandWord) || directDownload) && !msg.key.fromMe) {
      const key = `${jid}:${user}`, now = Date.now()
      if (now - (commandCooldowns.get(key) || 0) < 15000) return
      commandCooldowns.set(key, now)
      if (commandCooldowns.size > 5000) commandCooldowns.delete(commandCooldowns.keys().next().value)
    }
    if (sssAudioReply) {
      if (!same(waitingSss.user, sender)) return reply('Only the person who requested this can add the audio.')
      const audioMessage = content.audioMessage
      if ([msg.message].some(m => m?.viewOnceMessage || m?.viewOnceMessageV2 || m?.viewOnceMessageV2Extension) || audioMessage.viewOnce)
        return reply('I don’t convert view-once media.')
      if (Number(audioMessage.fileLength) > 25_000_000 || Number(audioMessage.seconds) > 1800)
        return reply('Audio must be under 25 MB and 30 minutes.')
      // the user may name the part of the song in the caption, e.g. BOT 0:30-0:40; otherwise the first seconds are used
      const own = parseClip(text, STICKER_SECONDS)
      if (own.error) return reply(own.error)
      const clip = text.trim() ? own : waitingSss.clip
      sssPending.delete(waitingSss.key)
      const audio = await downloadMediaMessage({ key: msg.key, message: content }, 'buffer', {})
      return finishSss(waitingSss.visual, waitingSss.video, audio, clip)
    }
    const chessText = CHESS_COMMANDS.has(commandWord) ? `.${text}` : text
    if (await chessMessage({ sock, jid, g, user, target: other && find(other)?.id, text: chessText, save,
      tidy: () => { if (botAdmin || msg.key.fromMe) sock.sendMessage(jid, { delete: msg.key }).catch(() => {}) } })) return

    const [word, option] = text.toLowerCase().split(/\s+/)
    if (word === 'noroast') {
      const off = (g.noroast ??= {})
      off[user] = !off[user]; await save()
      return reply(off[user] ? 'Fine. You’re safe from me.' : 'Back on the menu 😈')
    }
    if (word === 'roast') {
      if (['on', 'off'].includes(option)) {
        if (!isAdmin) return reply('Admins only.')
        g.roastOff = option === 'off'; await save(); return reply(`roast: ${option}`)
      }
      if (g.roastOff) return reply('Roasting is off here.')
      const t = (other && find(other)?.id) || user
      if (!boss && (isProtected(t) || namesBoss(text))) return reply(backfire())
      if (isProtected(t)) return reply('I don’t roast the boss. Not even for the boss.')
      if (g.noroast?.[t]) return reply('They opted out.')
      return sock.sendMessage(jid, { text: roastLine('@' + t.split('@')[0]), mentions: [t] })
    }
    if (word === 'profile') {
      const t = (other && find(other)?.id) || user, s = g.chess?.[t]
      return sock.sendMessage(jid, { text: s ? `👤 @${t.split('@')[0]}\n${s.pts} pts · ${s.w}W ${s.d}D ${s.l}L · streak ${s.streak || 0}\n${s.ach?.join('\n') || 'No achievements yet'}` : 'No games yet.', mentions: [t] })
    }
    if (word === 'replay') {
      if (!g.replay) return reply('No finished game yet.')
      return sock.sendMessage(jid, { video: await replayVideo(g.replay), gifPlayback: true, caption: 'Last game' })
    }
    if (talking) {
      const aimed = other && isProtected(find(other)?.id || other)
      if (!boss && (namesBoss(text) || aimed)) return reply(backfire())
      const rows = Object.entries(g.chess || {}).sort((a, b) => b[1].pts - a[1].pts)
      const at = rows.findIndex(r => r[0] === user), s = rows[at]?.[1]
      const facts = `${s ? `rank ${at + 1} of ${rows.length}, ${s.w}W ${s.l}L` : 'never played'}; ${gameFacts(jid, user)}`
      const q = normalizeMessageContent(ctx?.quotedMessage)
      const theirs = q?.conversation || q?.extendedTextMessage?.text || q?.imageMessage?.caption || q?.videoMessage?.caption
      const quoted = sent.has(ctx?.stanzaId) ? `(yours) ${sent.get(ctx.stanzaId)}` : theirs && !g.noroast?.[find(ctx.participant)?.id] ? `(another member's) ${theirs.slice(0, 500)}` : ''
      const answer = await aiReply({ jid, user, name: msg.pushName || 'Player', text, quoted, facts, boss, gentle: g.roastOff || g.noroast?.[user] })
      if (!answer) return
      if (answer.text) {
        remember(jid, 'Bot', answer.text)
        await reply(answer.text)
      }
      if (answer.cmd) await handle(sock, msg, answer.cmd)
      return
    }
  }
  const [cmd, arg] = text.toLowerCase().split(/\s+/)

  if (cmd === 'download' || directDownload) {
    const url = directDownload ? text : text.slice(cmd.length).trim()
    if (activeDownloads >= 2) return reply('Downloads are busy. Try again shortly.')
    activeDownloads++
    try {
      const video = await downloadVideo(url)
      return sock.sendMessage(jid, { video, mimetype: 'video/mp4', caption: 'Downloaded video' })
    } catch (error) {
      if (error instanceof DownloadError) return reply(error.message)
      throw error
    } finally {
      activeDownloads--
    }
  }

  if (cmd === 'play') {
    if (activeDownloads >= 2) return reply('Downloads are busy. Try again shortly.')
    activeDownloads++
    try {
      const song = await downloadSong(text.slice(cmd.length))
      await sock.sendMessage(jid, { audio: song.audio, mimetype: 'audio/mpeg', fileName: `${song.title}.mp3` }, { quoted: msg })
      return sock.sendMessage(jid, { text: `🎵 ${song.title}\nWant a sticker with it? Send a photo or video with BOT SSS ${song.title.slice(0, 40)} 0:30-0:40` })
    } catch (error) {
      if (error instanceof DownloadError) return reply(error.message)
      throw error
    } finally { activeDownloads-- }
  }
  if (cmd === 'vn') {
    const { lang, text: words } = parseVoice(text.slice(cmd.length))
    try {
      const ogg = await ffconvert(await speak(words, lang), ['-vn', '-c:a', 'libopus', '-ac', '1', '-ar', '48000', '-b:a', '32k'], 'ogg')
      return sock.sendMessage(jid, { audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: msg })
    } catch (error) {
      return reply(error.message.startsWith('Tell me') || error.message.startsWith('That is') || error.message.startsWith('The voice') ? error.message : 'I could not make that voice note.')
    }
  }
  if (cmd === 'mp3') {
    const raw = ctx?.quotedMessage || msg.message
    const inner = normalizeMessageContent(raw)
    const media = inner?.videoMessage || inner?.audioMessage
    if (!media) return reply('Reply to a video or voice note with BOT MP3. Add a range to cut it, e.g. BOT MP3 0:10-0:40.')
    if (raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension || media.viewOnce) return reply('I don’t convert view-once media.')
    if (Number(media.fileLength) > 25_000_000 || media.seconds > 1800) return reply('Max 25 MB / 30 minutes.')
    const range = parseClip(text.slice(cmd.length), 600)
    if (range.error) return reply(range.error)
    const buf = await downloadMediaMessage({ key: msg.key, message: inner }, 'buffer', {})
    const cut = range.query === '' && /\d/.test(text.slice(cmd.length)) ? ['-ss', String(range.start), '-t', String(range.length)] : []
    const out = await ffconvert(buf, ['-vn', ...cut, '-c:a', 'libmp3lame', '-b:a', '128k'], 'mp3')
    return sock.sendMessage(jid, { audio: out, mimetype: 'audio/mpeg', fileName: 'audio.mp3' }, { quoted: msg })
  }
  if (cmd === 'flip') return reply(`🪙 ${flip()}`)
  if (cmd === 'dice') return reply(dice(arg))
  if (cmd === '8ball') return reply(text.slice(cmd.length).trim() ? `🎱 ${eightBall()}` : 'Ask a question, e.g. BOT 8BALL will I win?')
  if (cmd === 'choose') {
    const pick = choose(text.slice(cmd.length))
    return reply(pick ? `🤔 I pick: ${pick}` : 'Give me options, e.g. BOT CHOOSE pizza | rice | burger')
  }
  if (cmd === 'calc') {
    try { return reply(`🧮 ${calc(text.slice(cmd.length))}`) } catch { return reply('I can’t work that out. Try BOT CALC (12+8)*3') }
  }
  if (cmd === 'ping') return reply(`🏓 pong · up ${Math.floor(process.uptime() / 3600)}h ${Math.floor(process.uptime() / 60) % 60}m`)

  // moderation is listed only where the bot can actually do it
  // keep only the newest copy of long panels
  const panel = async content => {
    const key = jid + cmd, old = panels.get(key)
    panels.set(key, (await sock.sendMessage(jid, content))?.key)
    if (old) sock.sendMessage(jid, { delete: old }).catch(() => {})
  }
  if (cmd === 'menu') return panel({ text: botAdmin ? MENU + '\n' + MOD_MENU : MENU })

  if (cmd === 'poll') {
    const [name, ...values] = text.slice(cmd.length).trim().split('|').map(x => x.trim()).filter(Boolean)
    if (values.length < 2 || values.length > 12) return reply('Use BOT POLL Question | A | B')
    return sock.sendMessage(jid, { poll: { name, values, selectableCount: 1 } })
  }
  if (cmd === 'toimg') {
    const st = normalizeMessageContent(ctx?.quotedMessage)?.stickerMessage
    if (!st || st.isAnimated) return reply('Reply to a still sticker.')
    const buf = await downloadMediaMessage({ key: msg.key, message: { stickerMessage: st } }, 'buffer', {})
    return sock.sendMessage(jid, { image: await ffconvert(buf, [], 'png') })
  }
  if (cmd === 'sss') {
    const quoted = normalizeMessageContent(ctx?.quotedMessage)
    const own = content?.imageMessage || content?.videoMessage ? content : quoted
    const visual = own?.imageMessage || own?.videoMessage
    const raw = own === content ? msg.message : ctx?.quotedMessage
    if (!visual) return reply('Send or reply to an image/video with BOT SSS.')
    if (raw?.viewOnceMessage || raw?.viewOnceMessageV2 || raw?.viewOnceMessageV2Extension || visual.viewOnce)
      return reply('I don’t convert view-once media.')
    if (Number(visual.fileLength) > 16_000_000 || Number(visual.seconds) > 60)
      return reply('Media must be under 16 MB and 60 seconds.')
    const mediaKey = own === content ? msg.key : {
      remoteJid: jid,
      id: ctx.stanzaId,
      participant: ctx.participant || sender.id,
      fromMe: same(ctx.participant, me)
    }
    const visualBuffer = await downloadMediaMessage({ key: mediaKey, message: own }, 'buffer', {})
    const key = `${jid}:${user}`
    // BOT SSS [song name] [0:30-0:40]: a song name fetches the audio for the user; a time range picks the part
    const asked = parseClip(text.slice(cmd.length), STICKER_SECONDS)
    if (asked.error) return reply(asked.error)
    if (asked.query) {
      if (activeDownloads >= 2) return reply('Downloads are busy. Try again shortly.')
      activeDownloads++
      try {
        const song = await downloadSong(asked.query)
        return await finishSss(visualBuffer, Boolean(own.videoMessage), song.audio, asked)
      } catch (error) {
        if (error instanceof DownloadError) return reply(error.message)
        throw error
      } finally { activeDownloads-- }
    }
    const prompt = await reply(`Reply to this message with audio captioned BOT (any length, I take the first ${asked.length} seconds). To pick a part, caption it like BOT 0:30-0:40. Or use BOT SSS <song name>.`)
    for (const [k, p] of sssPending) if (p.expiresAt <= Date.now()) sssPending.delete(k)
    if (sssPending.size >= 25) sssPending.delete(sssPending.keys().next().value)
    sssPending.set(key, {
      key, jid, user, promptId: prompt?.key?.id, visual: visualBuffer,
      video: Boolean(own.videoMessage), clip: asked, expiresAt: Date.now() + 5 * 60_000
    })
    return
  }
  if (cmd === 'ss') {
    const quoted = normalizeMessageContent(ctx?.quotedMessage)
    const own = content.imageMessage || content.videoMessage ? content : quoted
    const visual = own?.imageMessage || own?.videoMessage
    const sound = own?.videoMessage ? own : quoted?.audioMessage ? quoted : null
    const hidden = [msg.message, ctx?.quotedMessage].some(m => m?.viewOnceMessage || m?.viewOnceMessageV2 || m?.viewOnceMessageV2Extension)
    if (hidden || visual?.viewOnce || quoted?.audioMessage?.viewOnce) return reply('I don’t convert view-once media.')
    if (!visual || !sound) return reply('Send a video with BOT SS, or reply to a voice note with a photo captioned BOT SS.')
    if ([visual, sound.audioMessage].some(m => Number(m?.fileLength) > 25_000_000 || m?.seconds > 1800)) return reply('Max 25 MB / 30 minutes.')
    const clip = parseClip(text.slice(cmd.length), STICKER_SECONDS)
    if (clip.error) return reply(clip.error)
    const get = message => downloadMediaMessage({ key: msg.key, message }, 'buffer', {})
    const buf = await get(own), video = Boolean(own.videoMessage)
    const ogg = await ffconvert(sound === own ? buf : await get(sound), ['-vn', '-ss', String(clip.start), '-t', String(clip.length), '-c:a', 'libopus', '-ac', '1', '-ar', '48000', '-b:a', '32k'], 'ogg')
    return sendSoundSticker(sock, jid, await toSticker(buf, video), ogg, video)
  }

  if (cmd === 's' || cmd === 'note') {
    const raw = ctx?.quotedMessage || msg.message
    const inner = normalizeMessageContent(raw)
    const media = inner?.imageMessage || inner?.videoMessage
    if (raw.viewOnceMessage || raw.viewOnceMessageV2 || raw.viewOnceMessageV2Extension || media?.viewOnce)
      return reply('I don’t convert view-once media.')
    if (!media) return reply('Send or reply to an image or video.')
    if (Number(media.fileLength) > 16_000_000 || media.seconds > 60) return reply('Max 16 MB / 60 seconds.')
    const buf = await downloadMediaMessage({ key: msg.key, message: inner }, 'buffer', {})
    if (cmd === 'note') return inner.videoMessage ? sock.sendMessage(jid, { video: buf, ptv: true }) : reply('That needs a video.')
    return sock.sendMessage(jid, { sticker: await toSticker(buf, Boolean(inner.videoMessage)) })
  }

  if (cmd === 'puzzle') {
    const date = arg || await daily(today())
    if (!(await library()).includes(date)) return reply('Not in the library. Try BOT LIBRARY')
    return sendPuzzle(sock, jid, date)
  }
  if (cmd === 'library') return panel({ text: (await library()).slice(-30).join('\n') || 'Empty. Send BOT PUZZLE first.' })
  if (cmd === 'solution') {
    const all = await library(), date = arg || all.filter(d => d < today()).at(-1)
    if (date === today()) return reply('Today’s solution unlocks tomorrow.')
    if (!all.includes(date)) return reply('Not in the library.')
    return reply((await read(date)).solution)
  }

  if (cmd === 'answer' || cmd === 'top') {
    if (!inGroup) return reply('Groups only.')
    if (cmd === 'top') {
      const rows = top(g, weekOf(today(), arg === 'last' ? 1 : 0))
      if (!rows.length) return reply('No points yet.')
      return panel({ text: '🏆 Puzzle leaderboard\n' + rows.map(([u, n], i) => `${i + 1}. @${u.split('@')[0]}: ${n}`).join('\n'), mentions: rows.map(r => r[0]) })
    }
    const guess = text.split(/\s+/)[1], date = today()
    if (!guess) return reply('Use BOT ANSWER <move>, e.g. BOT ANSWER Qxf7+')
    if (!(await library()).includes(date)) return reply('Send BOT PUZZLE first.')
    const user = find(sender)?.id || sender.id
    const result = submit(g, user, guess, (await read(date)).solution, date)
    await save()
    // hide the guess so others cannot copy it
    if (botAdmin) await sock.sendMessage(jid, { delete: msg.key })
    return sock.sendMessage(jid, { text: `@${user.split('@')[0]} ${result}`, mentions: [user] })
  }

  const adminCmds = ['kick', 'ban', 'unban', 'warn', 'resetwarn', 'promote', 'demote', 'del', 'tagall', 'antilink', 'welcome', 'daily']
  if (!adminCmds.includes(cmd)) return
  if (!inGroup) return reply('Groups only.')
  if (!isAdmin) return reply('Admins only.')

  // these need the bot to be a group admin; everything else works without it
  const needsBotAdmin = ['kick', 'ban', 'unban', 'warn', 'resetwarn', 'promote', 'demote', 'antilink']
  if (!botAdmin && needsBotAdmin.includes(cmd)) return reply('That only works when I’m a group admin.')

  if (['antilink', 'welcome', 'daily'].includes(cmd)) {
    if (!['on', 'off'].includes(arg)) return reply(`Use BOT ${cmd.toUpperCase()} ON|OFF`)
    g[cmd] = arg === 'on'; await save(); return reply(`${cmd}: ${arg}`)
  }
  if (cmd === 'tagall') return sock.sendMessage(jid, { text: meta.participants.map(p => '@' + p.id.split('@')[0]).join(' '), mentions: meta.participants.map(p => p.id) })

  const mine = who => same(who, { id: sock.user.id, lid: sock.user.lid })
  if (cmd === 'del') {
    if (!ctx?.stanzaId) return reply('Reply to the message to delete.')
    const own = mine(ctx.participant)
    if (!own && !botAdmin) return reply('Without admin I can only delete my own messages.')
    return sock.sendMessage(jid, { delete: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant, fromMe: own } })
  }
  const targetId = ctx?.mentionedJid?.[0] || ctx?.participant
  if (!targetId) return reply('Reply to or @tag someone.')
  const member = find(targetId), target = member || { id: targetId }
  if (cmd === 'unban') { g.banned = g.banned.filter(b => !same(target, b)); await save(); return reply('Unbanned.') }
  if (cmd === 'resetwarn') { delete g.warns[target.id]; await save(); return reply('Warnings cleared.') }
  if (['kick', 'ban', 'warn', 'demote'].includes(cmd) && (member?.admin || same(target, { id: sock.user.id, lid: sock.user.lid })))
    if (cmd !== 'demote' || member?.admin === 'superadmin') return reply('I won’t do that to an admin.')
  if (cmd === 'promote' || cmd === 'demote') return sock.groupParticipantsUpdate(jid, [target.id], cmd)
  if (cmd === 'warn') {
    const n = g.warns[target.id] = (g.warns[target.id] || 0) + 1
    await save()
    if (n < 3) return reply(`Warning ${n}/3`)
    delete g.warns[target.id]; await save()
  }
  if (cmd === 'ban') { g.banned.push(...ids(target)); await save() }
  if (member) await sock.groupParticipantsUpdate(jid, [member.id], 'remove')
  return reply(cmd === 'ban' ? 'Banned.' : 'Removed.')
}

let phone = (process.env.PAIR_NUMBER || '').replace(/\D/g, '')
if (!phone && !process.env.SIM && process.stdin.isTTY && !await fs.access('auth/creds.json').then(() => true, () => false)) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  phone = (await rl.question('Your WhatsApp number with country code (e.g. 2348012345678), or Enter for QR: ')).replace(/\D/g, '')
  rl.close()
}

let sock, online = false, retry, wait = 3000
const reconnect = () => {
  clearTimeout(retry)
  retry = setTimeout(() => start().catch(e => { console.error(e.message); reconnect() }), wait)
  wait = Math.min(wait * 2, 60000)
}
// remember what the bot sends, so replies to it can be recognised
function track(s) {
  const send = s.sendMessage.bind(s)
  s.sendMessage = async (...args) => {
    const m = await send(...args)
    if (m?.key?.id && !args[1].delete) {
      sent.set(m.key.id, args[1].text || args[1].caption || '')
      if (sent.size > 1000) sent.delete(sent.keys().next().value)
    }
    return m
  }
  return s
}
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth')
  const { version } = await fetchLatestBaileysVersion()
  sock = makeWASocket({ auth: state, version, logger: pino({ level: 'silent' }) })
  track(sock)
  sock.ev.on('creds.update', saveCreds)
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr && phone && !state.creds.registered) {
      try { console.log('Pairing code:', await sock.requestPairingCode(phone)) } catch (e) { console.error(e.message) }
    } else if (qr) qrcode.generate(qr, { small: true })
    if (connection === 'open') { online = true; wait = 3000; console.log('Bot online') }
    if (connection === 'close') {
      online = false
      if (lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut) reconnect()
      else {
        // a dead login can't be reused: wipe it and start pairing again
        console.log('Logged out. Clearing the old login, a new pairing code is coming...')
        await fs.rm('auth', { recursive: true, force: true }).catch(e => console.error(e.message))
        wait = 3000; reconnect()
      }
    }
  })
  const s = sock
  s.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const m of messages) {
      if (!m.message) continue
      try { await handle(s, m) } catch (e) {
        console.error(e)
        const t = m.message.conversation || m.message.extendedTextMessage?.text || m.message.imageMessage?.caption || m.message.videoMessage?.caption || m.message.audioMessage?.caption
        if (t && BOT_PREFIX.test(t)) await s.sendMessage(m.key.remoteJid, { text: 'That failed, try again.' }).catch(() => {})
      }
    }
  })
  s.ev.on('groups.update', updates => updates.forEach(u => cache.delete(u.id)))
  s.ev.on('group-participants.update', async ({ id, participants, action }) => {
    cache.delete(id)
    if (action !== 'add') return
    const g = group(id)
    for (const p of participants) {
      const [pid] = ids(p)
      try {
        if (g.banned.some(b => same(p, b))) await s.groupParticipantsUpdate(id, [pid], 'remove')
        else if (g.welcome) await s.sendMessage(id, { text: `Welcome @${pid.split('@')[0]} 👋`, mentions: [pid] })
      } catch (e) { console.error(e) }
    }
  })
}

setInterval(async () => {
  const hour = Number(new Date().toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }))
  if (!online || hour < DAILY_HOUR) return
  for (const [jid, g] of Object.entries(db)) {
    if (!g.daily || g.posted === today()) continue
    try { await sendPuzzle(sock, jid, await daily(today())); g.posted = today(); await save() } catch (e) { console.error(e.message) }
  }
}, 15 * 60_000)

if (process.env.SIM) (await import('./sim.js')).serve(handle, track)
else start().catch(e => { console.error(e.message); reconnect() })
