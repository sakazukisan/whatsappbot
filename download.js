import ytdlp from 'yt-dlp-exec'
import ffmpeg from 'ffmpeg-static'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const MAX_BYTES = 64_000_000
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
    throw new DownloadError('Send one public video link from a supported site.')
  }

  let url
  try { url = new URL(input.trim().replace(/[.,!?;]+$/, '')) } catch {
    throw new DownloadError('That does not look like a valid video link.')
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new DownloadError('Only public HTTP(S) video links are supported.')
  }
  if (!SUPPORTED_HOSTS.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
    throw new DownloadError('That site is not supported. Try a public Instagram Reel, YouTube Short, or another supported video link.')
  }
  return url.href
}

export async function downloadVideo(input) {
  const url = validateDownloadUrl(input)
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'video-'))
  const output = path.join(dir, 'video.%(ext)s')
  try {
    await ytdlp(url, {
      format: 'best[ext=mp4][acodec!=none]/bestvideo[ext=mp4]+bestaudio[ext=m4a]',
      ffmpegLocation: ffmpeg,
      maxFilesize: `${MAX_BYTES}`,
      mergeOutputFormat: 'mp4',
      noPlaylist: true,
      noProgress: true,
      noWarnings: true,
      jsRuntimes: 'node',
      remoteComponents: 'ejs:github',
      output
    }, { timeout: 180_000 })

    const files = (await fs.readdir(dir)).filter(name => name.startsWith('video.'))
    if (files.length !== 1) throw new DownloadError('No downloadable MP4 video was found at that link.')
    const file = path.join(dir, files[0])
    const { size } = await fs.stat(file)
    if (size > MAX_BYTES) throw new DownloadError('That video is over the 64 MB download limit.')
    return await fs.readFile(file)
  } catch (error) {
    if (error instanceof DownloadError) throw error
    const stderr = String(error.stderr || '')
    const output = `${error.message || ''}\n${stderr}`
    if (/filesize|max-filesize|file is larger/i.test(output)) {
      throw new DownloadError('That video is over the 64 MB download limit.')
    }
    const ytError = stderr.split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('ERROR:')).at(-1)
    const reason = ytError?.replace(/^ERROR:\s*/, '').replace(/https?:\/\/\S+/gi, '[link]').slice(0, 240)
    console.error('Video download failed:', reason || error.message)
    throw new DownloadError(reason
      ? `Video download failed: ${reason}`
      : 'Could not download that video. It may be private, unsupported, or temporarily unavailable.')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}
