# WhatsApp group bot
Needs Node 20+.

    npm install
    npm start

Enter your number, then on your phone: WhatsApp > Linked devices > Link a device > Link with phone number instead, and type the code. Send `.menu` in your group. Admin is only needed for moderation.
`.daily on` posts the puzzle after 8am Lagos time. Puzzles are Lichess, rated 2500+; the first one takes longer. Images are saved in `library/`.
Keep the `auth/` folder private: it is your login.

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
