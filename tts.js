// Text to speech for BOT VN, using Google Translate's free speech endpoint (no key needed).
const MAX_CHARS = 600

// "fr: bonjour" -> { lang: 'fr', text: 'bonjour' }; defaults to English
export function parseVoice(input = '') {
  const m = String(input).trim().match(/^([a-z]{2}(?:-[a-z]{2})?)\s*:\s*([\s\S]+)$/i)
  return m ? { lang: m[1].toLowerCase(), text: m[2].trim() } : { lang: 'en', text: String(input).trim() }
}

// splits into pieces of at most `size` characters, preferring sentence and word breaks
export function chunks(text, size = 180) {
  const out = []
  let rest = text.replace(/\s+/g, ' ').trim()
  while (rest.length > size) {
    let at = Math.max(...['. ', '! ', '? ', ', ', '; ', ' '].map(s => rest.lastIndexOf(s, size)))
    if (at < size / 3) at = size
    out.push(rest.slice(0, at + 1).trim())
    rest = rest.slice(at + 1).trim()
  }
  if (rest) out.push(rest)
  return out
}

export async function speak(text, lang = 'en') {
  if (!text) throw new Error('Pray tell me what to say, e.g. BOT VN good morning everyone')
  if (text.length > MAX_CHARS) throw new Error(`That is far too long to recite (not above ${MAX_CHARS} characters).`)
  const parts = []
  for (const piece of chunks(text)) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(piece)}`
    const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw new Error('The voice service is indisposed at present. Pray try again later.')
    parts.push(Buffer.from(await res.arrayBuffer()))
  }
  return Buffer.concat(parts)
}
