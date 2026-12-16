// WhatsApp login and connection: pairing, reconnecting and clearing dead sessions.
// The files inside auth/ are made by WhatsApp when you pair. Never write them by hand.
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } from 'baileys'
import pino from 'pino'
import qrcode from 'qrcode-terminal'
import fs from 'node:fs/promises'
import readline from 'node:readline/promises'

const DIR = 'auth'
const MAX_PROMPTS = 5 // unanswered pairing codes or QR codes before giving up

const digits = s => (s || '').replace(/\D/g, '')

async function askNumber() {
  if (process.env.PAIR_NUMBER) return digits(process.env.PAIR_NUMBER)
  if (!process.stdin.isTTY || await fs.access(`${DIR}/creds.json`).then(() => true, () => false)) return ''
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  const n = digits(await rl.question('Your WhatsApp number with country code (e.g. 2348012345678), or Enter for QR: '))
  rl.close()
  return n
}

// onSocket(sock) runs for every new socket, so attach message listeners there.
// onStatus(true|false) reports whether the bot is online.
export async function connect({ onSocket, onStatus = () => {}, open = makeWASocket, getVersion = fetchLatestBaileysVersion }) {
  const phone = await askNumber()
  let wait = 3000, prompts = 0, timer

  const later = ms => {
    clearTimeout(timer)
    timer = setTimeout(() => start().catch(retry), ms)
  }
  const retry = e => {
    console.error('Connection failed:', e.message)
    later(wait)
    wait = Math.min(wait * 2, 60000)
  }
  const wipe = () => fs.rm(DIR, { recursive: true, force: true })

  async function start() {
    let auth = await useMultiFileAuthState(DIR)
    // a pairing that was started but never finished cannot log in, so begin afresh
    if (auth.state.creds.me && !auth.state.creds.account) {
      await wipe()
      auth = await useMultiFileAuthState(DIR)
    }
    const { state, saveCreds } = auth
    const { version } = await getVersion()
    const sock = open({ auth: state, version, logger: pino({ level: 'silent' }) })
    const save = () => saveCreds().catch(e => console.error('Could not save the login:', e.message))
    let asked = false

    sock.ev.on('creds.update', save)
    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      try {
        if (qr && phone && !state.creds.registered) {
          if (asked) return // one code per connection, so the one on screen stays valid
          asked = true
          prompts++
          console.log('Pairing code:', await sock.requestPairingCode(phone))
        } else if (qr) {
          prompts++
          qrcode.generate(qr, { small: true })
        }
        if (connection === 'open') {
          wait = 3000
          prompts = 0
          onStatus(true)
          console.log('Bot online')
        }
        if (connection !== 'close') return
        onStatus(false)
        sock.ev.off('creds.update', save)
        const code = lastDisconnect?.error?.output?.statusCode
        console.log(`Connection closed (${code ?? 'no code'}): ${lastDisconnect?.error?.message ?? 'unknown reason'}`)

        if (code === DisconnectReason.forbidden)
          return console.error('WhatsApp refused this number. Open WhatsApp on that phone and check for a ban, then restart the bot.')
        if (!state.creds.account && prompts >= MAX_PROMPTS)
          return console.error('Nobody linked the bot. Restart the service when you are ready to pair.')
        if (code === DisconnectReason.loggedOut) {
          console.log('Logged out. Clearing the old login, then pairing again.')
          await wipe()
          return later(3000)
        }
        if (code === DisconnectReason.restartRequired) return later(500) // normal right after pairing
        if (code === DisconnectReason.connectionReplaced) {
          console.error('Another copy of the bot is using this login. Stop it. Retrying in 60 seconds.')
          return later(60000)
        }
        later(wait)
        wait = Math.min(wait * 2, 60000)
      } catch (e) {
        console.error('Login error:', e.message)
      }
    })
    onSocket(sock)
  }

  await start().catch(retry)
}
