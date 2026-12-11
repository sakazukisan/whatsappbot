// settings can live in a .env file next to this one (works on Windows, Mac and Linux)
try { process.loadEnvFile() } catch (e) { if (e.code !== 'ENOENT') console.warn('.env not loaded:', e.message) }
if (process.argv[2] === 'sim') process.env.SIM = '1'
// DATA_DIR (a Railway volume) keeps the login, scores and puzzles across deploys
if (process.env.DATA_DIR) process.chdir(process.env.DATA_DIR)
await import('./index.js')
