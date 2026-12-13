// local browser test: the real bot code with a pretend WhatsApp. Run: npm run sim
import http from 'node:http'
const people = { You: '2340000000001', Tunde: '2340000000002', Ada: '2340000000003', Johnpaul: '2347051691662' }
const jidOf = n => people[n] + '@s.whatsapp.net'
const nameOf = t => Object.keys(people).reduce((s, n) => s.replaceAll('@' + people[n], '@' + n), t)
let chat = [], next = 1
const sock = {
  user: { id: '2349999999999@s.whatsapp.net' },
  groupMetadata: async () => ({ participants: [...Object.keys(people).map(n => ({ id: jidOf(n) })), { id: '2349999999999@s.whatsapp.net', admin: 'admin' }] }),
  groupSettingUpdate: async () => {}, groupParticipantsUpdate: async () => {},
  sendMessage: async (jid, c) => {
    if (c.delete) { chat = chat.filter(m => m.id !== c.delete.id); return }
    const id = 'b' + next++
    const media = c.image ? ['img', 'image/png', c.image] : c.video ? ['video', 'video/mp4', c.video] : c.sticker ? ['img', 'image/webp', c.sticker] : null
    chat.push({ id, who: 'Bot', text: nameOf(c.text || c.caption || (c.poll ? c.poll.name : '')), tag: media?.[0], src: media && `data:${media[1]};base64,${media[2].toString('base64')}` })
    return { key: { id, remoteJid: jid, fromMe: true } }
  }
}
const PAGE = `<!doctype html><meta name=viewport content="width=device-width"><title>Bot simulator</title>
<style>body{font:15px sans-serif;max-width:520px;margin:auto;padding:8px 8px 90px;background:#0b141a;color:#e9edef}div.m{background:#202c33;padding:8px;border-radius:8px;margin:6px 0;white-space:pre-wrap}img,video{max-width:100%}footer{position:fixed;bottom:0;left:0;right:0;padding:8px;background:#202c33;display:flex;gap:4px;flex-wrap:wrap}input{flex:1}</style>
<main></main><footer><small id=r style="width:100%">Tap a message to reply to it</small><select id=w>${Object.keys(people).map(n => `<option>${n}</option>`).join('')}</select><input id=t placeholder="BOT CHESS @Tunde"><button id=b>Send</button></footer>
<script>let reply='',seen='';const go=async()=>{if(!t.value)return;const body=JSON.stringify({who:w.value,text:t.value,reply});t.value=reply='';r.textContent='';await fetch('/send',{method:'POST',headers:{'content-type':'application/json'},body})}
b.onclick=go;t.onkeydown=e=>e.key==='Enter'&&go()
setInterval(async()=>{const s=await(await fetch('/chat')).text();if(s===seen)return;seen=s;document.querySelector('main').replaceChildren(...JSON.parse(s).map(m=>{const d=document.createElement('div');d.className='m';d.textContent=m.who+': '+m.text;if(m.src){const e=document.createElement(m.tag);e.src=m.src;if(m.tag==='video')e.controls=e.autoplay=true;d.append(e)}d.onclick=()=>{reply=m.id;r.textContent='Replying to: '+m.text.slice(0,50)};return d}));scrollTo(0,1e9)},1000)</script>`
export function serve(handle, track) {
  track(sock)
  http.createServer(async (req, res) => {
    if (req.url === '/chat') return res.end(JSON.stringify(chat))
    if (req.url !== '/send') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE)
    // JSON only, so other websites can't post into the simulator
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return res.writeHead(400).end()
    let body = ''
    for await (const part of req) body += part
    const { who, text, reply } = JSON.parse(body), id = 'u' + next++
    const q = chat.find(m => m.id === reply)
    chat.push({ id, who, text })
    const mentionedJid = Object.keys(people).filter(n => text.includes('@' + n)).map(jidOf)
    const msg = { key: { id, remoteJid: 'sim@g.us', participant: jidOf(who), fromMe: false }, pushName: who, message: { extendedTextMessage: { text, contextInfo: { mentionedJid, stanzaId: reply || undefined, participant: q && (q.who === 'Bot' ? sock.user.id : jidOf(q.who)), quotedMessage: q && { conversation: q.text } } } } }
    res.end()
    handle(sock, msg).catch(e => { console.error(e); sock.sendMessage('sim@g.us', { text: 'That failed: ' + e.message }) })
  }).listen(3000, '127.0.0.1', () => console.log('Simulator: http://localhost:3000'))
}
