import ytdlp from 'yt-dlp-exec'
import ffmpeg from 'ffmpeg-static'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

// video download cap: DOWNLOAD_MAX_MB (default 1980 = 1.98 GB). WhatsApp refuses files over 2 GB, so it is clamped to 1980. The bot holds the whole file in memory, so lower it if the service runs out of RAM.
export const MAX_VIDEO_MB = Math.min(Math.max(Number(process.env.DOWNLOAD_MAX_MB) || 1980, 1), 1980)
const MAX_BYTES = MAX_VIDEO_MB * 1_000_000
const SUPPORTED_HOSTS = [
  'instagram.com',
  'youtube.com', 'youtu.be',
  'tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com',
  'facebook.com', 'fb.watch',
  'x.com', 'twitter.com',
  'vimeo.com', 'reddit.com', 'redd.it', 'twitch.tv',
  'streamable.com', 'dailymotion.com', 'snapchat.com',
  'pinterest.com', 'rumble.com'
]

export class DownloadError extends Error {}

export function validateDownloadUrl(input) {
  if (typeof input !== 'string' || input.length > 2048) {
    throw new DownloadError('Pray send a single public video link from a site I am acquainted with.')
  }

  let url
  try { url = new URL(input.trim().replace(/[.,!?;]+$/, '')) } catch {
    throw new DownloadError('That does not appear to be a proper video link.')
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new DownloadError('I can attend only to public HTTP(S) video links.')
  }
  if (!SUPPORTED_HOSTS.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
    throw new DownloadError('I am not acquainted with that establishment. Pray try a public Instagram Reel, YouTube Short, or another link I can serve.')
  }
  return url.href
}

// WhatsApp calls a video corrupt unless it is H.264 (yuv420p) with AAC sound, so convert whatever is not
export async function toWhatsAppMp4(input, output) {
  // ffmpeg -i with no output exits with an error, but describes the streams first
  const info = await run(ffmpeg, ['-hide_banner', '-i', input]).then(r => r.stderr, e => String(e.stderr || ''))
  if (!/Stream #.*Video:/.test(info)) throw new DownloadError('I found no playable video at that address.')
  const videoOk = /Stream #.*Video: h264\b.*\byuv420p\b/.test(info)
  const audioOk = !/Stream #.*Audio:/.test(info) || /Stream #.*Audio: aac\b/.test(info)
  await run(ffmpeg, [
    '-y', '-loglevel', 'error', '-i', input, '-map', '0:v:0', '-map', '0:a:0?',
    ...(videoOk ? ['-c:v', 'copy'] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p',
      '-vf', "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"]),
    ...(audioOk ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k']),
    '-movflags', '+faststart', output
  ], { timeout: 900_000 })
}

export async function downloadVideo(input) {
  const url = validateDownloadUrl(input)
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'video-'))
  const output = path.join(dir, 'video.%(ext)s')
  try {
    await ytdlp(url, {
      format: 'bv*+ba/b',
      formatSort: 'vcodec:h264,res:1080,acodec:aac',
      ffmpegLocation: ffmpeg,
      maxFilesize: `${MAX_BYTES}`,
      mergeOutputFormat: 'mp4',
      noPlaylist: true,
      noProgress: true,
      noWarnings: true,
      jsRuntimes: 'node',
      remoteComponents: 'ejs:github',
      output
    }, { timeout: 900_000 })

    const files = (await fs.readdir(dir)).filter(name => name.startsWith('video.'))
    if (files.length !== 1) throw new DownloadError('I found no MP4 video to be had at that address.')
    const file = path.join(dir, 'whatsapp.mp4')
    await toWhatsAppMp4(path.join(dir, files[0]), file)
    const { size } = await fs.stat(file)
    if (size > MAX_BYTES) throw new DownloadError(`That video exceeds my limit of ${MAX_VIDEO_MB} MB.`)
    return await fs.readFile(file)
  } catch (error) {
    if (error instanceof DownloadError) throw error
    const stderr = String(error.stderr || '')
    const output = `${error.message || ''}\n${stderr}`
    if (/filesize|max-filesize|file is larger/i.test(output)) {
      throw new DownloadError(`That video exceeds my limit of ${MAX_VIDEO_MB} MB.`)
    }
    const ytError = stderr.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('ERROR:')).at(-1)
    const reason = ytError?.replace(/^ERROR:\s*/, '').replace(/https?:\/\/\S+/gi, '[link]').slice(0, 240)
    console.error('Video download failed:', reason || error.message)
    throw new DownloadError('Alas, I could not fetch that video. It may be private, unsuitable, or indisposed for the moment.')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

const SONG_MAX_BYTES = 30_000_000
const SONG_MAX_SECONDS = 20 * 60

// Finds a song on YouTube by name (or takes a supported link) and returns it as an MP3.
export async function downloadSong(input) {
  const query = String(input || '').replace(/\s+/g, ' ').trim()
  if (!query) throw new DownloadError('Pray name the song, e.g. BOT PLAY Blinding Lights.')
  if (query.length > 150) throw new DownloadError('That title is excessively long.')
  const target = /^https?:\/\//i.test(query) ? validateDownloadUrl(query) : `ytsearch1:${query}`
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'song-'))
  try {
    await ytdlp(target, {
      format: 'bestaudio/best',
      extractAudio: true,
      audioFormat: 'mp3',
      audioQuality: 5,
      ffmpegLocation: ffmpeg,
      maxFilesize: `${SONG_MAX_BYTES}`,
      matchFilters: `duration<=${SONG_MAX_SECONDS}`,
      writeInfoJson: true,
      noPlaylist: true,
      noProgress: true,
      noWarnings: true,
      jsRuntimes: 'node',
      remoteComponents: 'ejs:github',
      output: path.join(dir, 'song.%(ext)s')
    }, { timeout: 180_000 })

    const files = await fs.readdir(dir)
    const mp3 = files.find(name => name.endsWith('.mp3'))
    if (!mp3) throw new DownloadError('I could find no suitable song (none above 20 minutes).')
    const audio = await fs.readFile(path.join(dir, mp3))
    if (audio.length > SONG_MAX_BYTES) throw new DownloadError('That song is too weighty to send.')
    let title = query
    try { title = JSON.parse(await fs.readFile(path.join(dir, 'song.info.json'), 'utf8')).title || query } catch {}
    return { audio, title: title.slice(0, 120) }
  } catch (error) {
    if (error instanceof DownloadError) throw error
    const stderr = String(error.stderr || '')
    const ytError = stderr.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('ERROR:')).at(-1)
    const reason = ytError?.replace(/^ERROR:\s*/, '').replace(/https?:\/\/\S+/gi, '[link]').slice(0, 240)
    console.error('Song download failed:', reason || error.message)
    throw new DownloadError('Alas, I could not procure that song. Pray try another title.')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}
