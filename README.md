# WhatsApp group bot
Needs Node 20+.

    npm install
    npm start

Enter your number, then on your phone: WhatsApp > Linked devices > Link a device > Link with phone number instead, and type the code. Start every bot command or chat message with `BOT`, for example `BOT MENU` or `BOT LET'S PLAY`. Messages without `BOT` at the start are ignored. Admin is only needed for moderation.
`BOT DAILY ON` posts the puzzle after 8am Lagos time. Puzzles are Lichess, rated 2500+; the first one takes longer. Images are saved in `library/`.
Keep the `auth/` folder private: it is your login.

## Media and moderation
Use `BOT SSS` on an image or video (or reply to one with `BOT SSS`), then reply to the bot's prompt with audio captioned `BOT`. The bot uses a six-second audio clip: images become sound stickers, while videos are muted and returned with the new audio overlay. The request expires after five minutes.

Paste a public video link after `BOT`, or use `BOT DOWNLOAD <link>`, to download and send supported Instagram Reels, YouTube Shorts, TikToks, and other supported videos. Downloads are limited to 64 MB by default (set `DOWNLOAD_MAX_MB` to change it, up to 1900); private/login-only links are not supported. Only download videos you own or have permission to use.

To limit command spam, members have a 15-second cooldown on general bot commands and banter replies. Chess moves and game controls are exempt so games remain playable.

## Chess
Games are played in the group using `chess.js` for legal moves. During the other player's turn, set one pending move with `BOT P <move>`; it runs automatically if legal when your turn starts. A new `BOT P <move>` replaces your pending move, and `BOT P undo` cancels it. Puzzles come from Lichess, and finished games include Lichess analysis/review links. The player who started a game or challenge can stop it with `BOT CHESS STOP`.

## Test in a browser
    npm run sim     # then open http://localhost:3000 (no WhatsApp needed)

## AI replies
Set `AI_API_KEY` and `AI_MODEL` (a current chat model ID from build.nvidia.com). `AI_BASE_URL` switches to any OpenAI-compatible provider. Without them the bot uses fixed comebacks.
Locally, put those lines in a `.env` file in this folder, e.g. `AI_API_KEY=nvapi-...`

## Railway
1. Push to a private GitHub repo (never commit `auth/`, `data.json` or your key), then deploy it on Railway.
2. Add a volume mounted at `/data`.
3. Variables: `DATA_DIR=/data`, `PAIR_NUMBER=234...`, `AI_API_KEY`, `AI_MODEL`.
4. Read the pairing code in the deploy logs and link it in WhatsApp. Stop your local copy first.
