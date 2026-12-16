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
async function validJson(file) {
  try {
    JSON.parse(await fs.promises.readFile(file, 'utf8'))
    return true
  } catch (e) {
    if (e.code === 'ENOENT' || e instanceof SyntaxError) return false
    throw e
  }
}
async function compactAuth(dir) {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(e => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  const files = new Set(entries.filter(e => e.isFile() && /\.(?:json\.(?:bak|tmp))$/.test(e.name)).map(e => e.name.slice(0, -4)))
  let removed = 0, bytes = 0
  for (const file of files) {
    if (!await validJson(path.join(dir, file))) continue
    for (const suffix of ['.bak', '.tmp']) {
      const backup = path.join(dir, file + suffix)
      const stat = await fs.promises.stat(backup).catch(e => {
        if (e.code === 'ENOENT') return null
        throw e
      })
      if (!stat) continue
      await fs.promises.rm(backup)
      removed++
      bytes += stat.size
    }
  }
  console.log(`Auth cleanup: removed ${removed} redundant files (${(bytes / 1048576).toFixed(1)} MB)`)
}
if (process.argv[2] === 'sim') process.env.SIM = '1'
// DATA_DIR (a Railway volume) keeps the login and group settings across deploys
const railway = Boolean(process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_SERVICE_ID || process.env.RAILWAY_ENVIRONMENT_NAME)
const dataPath = process.env.DATA_DIR || (railway ? '/data' : '')
const dir = dataPath && path.resolve(dataPath)
if (!dir) console.warn('DATA_DIR is not set; login and group settings will use the container filesystem.')
if (dir) {
  fs.mkdirSync(dir, { recursive: true })
  // a mounted volume sits on its own device; same device as its parent means no volume is attached
  if (dir !== '/' && fs.statSync(dir).dev === fs.statSync(path.dirname(dir)).dev)
    console.warn(`WARNING: no volume is mounted at ${dir}. The bot will run, but the WhatsApp login and group settings are wiped on every redeploy.`)
  await tidy(dir)
  process.chdir(dir)
}
console.log(`Storage path: ${process.cwd()}`)
await compactAuth(path.resolve('auth'))
await fs.promises.rm('library', { recursive: true, force: true })
await fs.promises.rm('pool.json', { force: true })
await import('./index.js')
