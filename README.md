# Blox Vault

A Discord gambling and Robux wallet bot. It has eight slash games, animated results, clean panels with no emoji, private deposit tickets, and a persistent wallet. Winning results use a green accent line, losing results use a red accent line, and pushes use purple.

## Commands

| Command | What it does |
| --- | --- |
| `/wallet` | Shows your wallet: balance, games played, wins, win rate, total wagered, and total winnings. Everyone in the channel can see the reply. |
| `/deposit` | Opens a private ticket channel for you. You pick a Robux amount from the menu and the bot replies that deposits are coming soon. |
| `/coinflip amount choice` | Flip a coin. Pick `heads` or `tails`. A win pays 2x. |
| `/limbo amount [target]` | Pick a target from `1.01x` to `100x` (default `2x`). A win pays your bet x target. |
| `/dice amount guess` | Guess a roll from 1 to 6. An exact match pays 6x. |
| `/slots amount` | Spin three reels. Three of a kind pays 3x to 50x. Two matching symbols return your bet. |
| `/blackjack amount` | Play against the dealer. Hit or stand using the buttons. A win pays 2x, blackjack pays 3:2, and a push returns your stake. The dealer stands on 17 or higher. |
| `/mines amount [mines]` | Play on a 5x5 grid with 1 to 24 mines (default 3). Reveal safe tiles, then cash out. Each safe tile raises the multiplier. A mine loses the stake. |

Payouts include your stake. All amounts are whole Robux.

## Game feedback

- Result colors: green for a win, red for a loss, and purple for a push.
- `/limbo` counts up the multiplier over several frames before it shows the result.
- `/coinflip`, `/dice`, and `/slots` show spinning frames before the result.
- `/blackjack` and `/mines` use buttons. Only the player who started the game can press them.
- Active blackjack and mines games expire after 5 minutes. If a game expires, the stake is forfeited and the game counts as a loss.
- Mines uses a 3% house edge on the fair multiplier, rounded down to two decimals. Payouts are rounded down to whole Robux.

New wallets start with `STARTING_BALANCE` Robux (default `1000`), so the games work before deposits go live. Set `STARTING_BALANCE=0` if you do not want this.

## Deposit tickets

- `/deposit` creates a private channel in the **Deposit Tickets** category. If the category does not exist, the bot creates it.
- Only the depositor and the bot can see the channel. You can also set `STAFF_ROLE_ID` so staff can see tickets.
- Only the depositor can use the Robux amount menu. Other users get a private "only the owner" reply.
- The menu shows **Coming Soon** for now.
- The ticket closes when the owner or a staff member clicks **Close Ticket**, or automatically after `TICKET_LIFETIME_MINUTES` (default 15).
- One open ticket per user. Running `/deposit` again points to the existing ticket.

## Deploy on Render (Blueprint)

1. Push this repository to GitHub.
2. In the Render Dashboard, choose **New > Blueprint** and connect this repository.
3. Render reads `render.yaml`. Enter values for the three secret variables when prompted:
   - `BOT_TOKEN`
   - `CLIENT_ID`
   - `GUILD_ID`
4. Apply the Blueprint. Render creates the web service and a Render Postgres database. It sets `DATABASE_URL` for the bot automatically, so you do not need to add it.

After the deploy is live, invite the bot to your server with this link (replace `YOUR_CLIENT_ID`):

```text
https://discord.com/api/oauth2/authorize?client_id=YOUR_CLIENT_ID&permissions=85008&scope=bot%20applications.commands
```

Permission `85008` gives: View Channels, Send Messages, Manage Channels, Embed Links, and Read Message History. Manage Channels is needed to create and delete ticket channels.

### Get the three values

- `BOT_TOKEN`: Discord Developer Portal > your application > **Bot** > **Reset Token**. Copy the token. No privileged intents are needed.
- `CLIENT_ID`: Discord Developer Portal > your application > **General Information** > **Application ID**.
- `GUILD_ID`: In Discord, turn on Developer Mode (Settings > Advanced), right-click your server icon, and choose **Copy Server ID**.

The bot registers its slash commands in `GUILD_ID` on every start.

### If you do not use the Blueprint

Create a Render **Web Service** with:

- Build command: `npm ci`
- Start command: `npm start`
- Health check path: `/health`
- Environment variables: `BOT_TOKEN`, `CLIENT_ID`, `GUILD_ID`

Then create a Render Postgres database and add its internal connection string to the web service as `DATABASE_URL`. Without `DATABASE_URL`, the bot uses `data/wallets.json` on local disk, which is lost when a Render service restarts or redeploys.

## Environment variables

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `BOT_TOKEN` | Yes | — | Discord bot token. |
| `CLIENT_ID` | Yes | — | Discord application ID. |
| `GUILD_ID` | Yes | — | Server where slash commands are registered. |
| `DATABASE_URL` | No | — | PostgreSQL connection string. The Blueprint sets this automatically. |
| `PORT` | No | `3000` | HTTP port for the health server. Render sets this automatically. |
| `STARTING_BALANCE` | No | `1000` | Starting Robux for a new wallet. |
| `DEPOSIT_CATEGORY_ID` | No | — | Category for deposit tickets. If empty, the bot uses or creates **Deposit Tickets**. |
| `STAFF_ROLE_ID` | No | — | Role that can see tickets and close them. It cannot use the depositor's amount menu. |
| `TICKET_LIFETIME_MINUTES` | No | `15` | Minutes before a deposit ticket closes itself (1 to 10080). |

## Run locally

Requires Node.js 20.18 or newer.

```bash
npm install
cp .env.example .env
# Fill BOT_TOKEN, CLIENT_ID, and GUILD_ID in .env
npm start
```

Without `DATABASE_URL`, local runs save wallets in `data/wallets.json`.

Checks:

```bash
npm run check
npm test
```

## Render free plan notes

- Free web services spin down after a period without inbound HTTP traffic. To keep the bot online, call `https://<your-service>.onrender.com/health` every 5 to 10 minutes with a free uptime monitor, or use a paid instance.
- Free Render Postgres databases expire 30 days after creation. Upgrade or back up before that date, or the wallet data will be lost.
- Do not commit `.env` or your bot token.

## Project layout

| Path | Purpose |
| --- | --- |
| `src/index.js` | Starts the bot, health server, and command registration. |
| `src/commands.js` | Slash command definitions and registration. |
| `src/interactions.js` | Command handlers, game animations, game buttons, deposit menu, and ticket close button. |
| `src/games.js` | Coinflip, limbo, dice, slots, blackjack, and mines logic. |
| `src/store.js` | Wallet storage in PostgreSQL or a local JSON file. |
| `src/tickets.js` | Private deposit ticket creation, expiry, and cleanup. |
| `src/ui.js` | Purple panels, menus, and buttons. |
| `src/health.js` | HTTP `/health` endpoint for Render. |
| `render.yaml` | Render Blueprint with the web service and Postgres database. |
