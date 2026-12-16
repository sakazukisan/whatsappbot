import fs from 'node:fs'
import path from 'node:path'
// settings can live in a .env file next to this one (works on Windows, Mac and Linux)
try { process.loadEnvFile() } catch (e) { if (e.code !== 'ENOENT') console.warn('.env not loaded:', e.message) }
// the volume is small: keep only what the bot needs and delete anything else left in it
const KEEP = new Set(['auth', 'data.json', 'lost+found'])
const size = async p => {
  const st = await fs.promises.lstat(p).catch(() => null)
  if (!st) return 0
  if (!st.isDirectory()) return st.size
  let n = 0
  for (const f of await fs.promises.readdir(p).catch(() => [])) n += await size(path.join(p, f))
  return n
}
async function tidy(dir) {
  const mb = n => (n / 1048576).toFixed(1) + ' MB'
  for (const f of await fs.promises.readdir(dir)) {
    const p = path.join(dir, f), n = await size(p)
    if (KEEP.has(f)) { console.log(`Volume: kept ${f} (${mb(n)})`); continue }
    await fs.promises.rm(p, { recursive: true, force: true }).then(() => console.log(`Volume: deleted ${f} (${mb(n)})`), e => console.warn(`Volume: could not delete ${f}: ${e.message}`))
  }
}
if (process.argv[2] === 'sim') process.env.SIM = '1'
// DATA_DIR (a Railway volume) keeps the login and group settings across deploys
const dir = process.env.DATA_DIR && path.resolve(process.env.DATA_DIR)
if (dir) {
  fs.mkdirSync(dir, { recursive: true })
  // a mounted volume sits on its own device; same device as its parent means no volume is attached
  if (dir !== '/' && fs.statSync(dir).dev === fs.statSync(path.dirname(dir)).dev)
    console.warn(`WARNING: no volume is mounted at ${dir}. The bot will run, but the WhatsApp login and group settings are wiped on every redeploy.`)
  await tidy(dir)
  process.chdir(dir)
}
await fs.promises.rm('library', { recursive: true, force: true })
await fs.promises.rm('pool.json', { force: true })
await import('./index.js')
