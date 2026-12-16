// Pictures (NVIDIA) and music (Google Lyria).
export class MediaError extends Error {}

async function post(url, headers, body, what) {
  const res = await fetch(url, {
    method: 'POST', signal: AbortSignal.timeout(120000),
    headers: { accept: 'application/json', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  })
  if (!res.ok) {
    console.error(`${what} ${res.status}: ${(await res.text()).slice(0, 300)}`)
    throw new MediaError(res.status === 429 ? 'The studio is overrun at present. Pray try again presently.' : `Alas, the ${what} studio declined the commission.`)
  }
  return res.json()
}

export async function makeImage(prompt) {
  const key = process.env.IMAGE_API_KEY || process.env.AI_API_KEY
  if (!key) throw new MediaError('My easel is not yet furnished. The master must set IMAGE_API_KEY.')
  const model = process.env.IMAGE_MODEL || 'black-forest-labs/flux.1-schnell'
  const data = await post(`https://ai.api.nvidia.com/v1/genai/${model}`, { authorization: `Bearer ${key}` },
    { prompt, width: 1024, height: 1024, steps: 4, seed: 0 }, 'picture')
  const art = data.artifacts?.[0]
  if (art?.finishReason === 'CONTENT_FILTERED') throw new MediaError('I must decline to paint that subject.')
  if (!art?.base64) throw new MediaError('The canvas returned blank. Pray try another description.')
  return Buffer.from(art.base64, 'base64')
}

export async function makeMusic(prompt) {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new MediaError('My orchestra is not yet engaged. The master must set GEMINI_API_KEY.')
  const model = process.env.MUSIC_MODEL || 'lyria-3-clip-preview'
  const data = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { 'x-goog-api-key': key },
    { contents: [{ parts: [{ text: prompt }] }] }, 'music')
  const audio = data.candidates?.[0]?.content?.parts?.find(p => p.inlineData)?.inlineData
  if (!audio?.data) throw new MediaError('The orchestra produced no sound. Pray try another description.')
  return Buffer.from(audio.data, 'base64')
}
