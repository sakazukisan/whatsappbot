import fs from 'node:fs'
import path from 'node:path'
// settings can live in a .env file next to this one (works on Windows, Mac and Linux)
try { process.loadEnvFile() } catch (e) { if (e.code !== 'ENOENT') console.warn('.env not loaded:', e.message) }
if (process.argv[2] === 'sim') process.env.SIM = '1'
// DATA_DIR (a Railway volume) keeps the login, scores and puzzles across deploys
const dir = process.env.DATA_DIR && path.resolve(process.env.DATA_DIR)
if (dir) {
  fs.mkdirSync(dir, { recursive: true })
  // a mounted volume sits on its own device; same device as its parent means no volume is attached
  if (dir !== '/' && fs.statSync(dir).dev === fs.statSync(path.dirname(dir)).dev)
    console.warn(`WARNING: no volume is mounted at ${dir}. The bot will run, but the WhatsApp login and scores are wiped on every redeploy.`)
  process.chdir(dir)
}
await import('./index.js')
