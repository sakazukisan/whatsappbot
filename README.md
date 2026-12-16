# WhatsApp group bot
Needs Node 20+.

    npm install
    npm start

Link the WhatsApp account with the pairing code shown in the logs. Start commands with `BOT`, for example `BOT MENU` or `BOT CHESS @name`. Ordinary chat is ignored: the bot does not keep chat history or send chat messages to an AI service.

The `auth/` folder contains the WhatsApp login and must remain private.

## Media and moderation
Use `BOT SSS` on an image or video (or reply to one with `BOT SSS`), then reply to the bot's prompt with audio captioned `BOT`. Temporary conversion files are removed after use.

Generated pictures are sent directly from memory and are not saved by the bot. The image prompt is sent to the configured image-generation provider. Set `IMAGE_API_KEY` (or `AI_API_KEY`) and optionally `IMAGE_MODEL`.

Paste a public video link after `BOT`, or use `BOT DOWNLOAD <link>`, to fetch supported Instagram Reels, YouTube Shorts, TikToks, and other supported videos. Downloads are limited to 1.98 GB by default (set `DOWNLOAD_MAX_MB` to lower it); private/login-only links are not supported. Only download videos you own or have permission to use.

Group commands include stickers, polls, games, and admin tools. Moderation settings such as welcome and anti-link are group-level settings. Per-user bans, warnings, profiles, rankings, and stored game replays are not retained.

## Chess
Games are played in the group using `chess.js` for legal moves. During the other player's turn, set one pending move with `BOT P <move>`; it runs automatically if legal when your turn starts. A new `BOT P <move>` replaces your pending move, and `BOT P undo` cancels it. Completed games are not saved; players' identifiers are held only while a challenge or game is active.

## Test in a browser
    npm run sim     # then open http://localhost:3000 (no WhatsApp needed)

## Railway
1. Push to a private GitHub repo (never commit `auth/`, `data.json` or API keys), then deploy it on Railway.
2. Add a volume mounted at `/data`.
3. Set `DATA_DIR=/data`, `PAIR_NUMBER=234...`, and any media API keys you use.
4. Read the pairing code in the deploy logs and link it in WhatsApp. Stop your local copy first.

The volume stores the login and small group-level settings only. On startup, the bot removes the old puzzle archive and cache, strips previously saved per-user records from `data.json`, and removes redundant auth backup files only when their main JSON file is valid. Keep the `auth/` folder private; deleting it requires pairing again.
