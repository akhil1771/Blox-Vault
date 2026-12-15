# Blox Vault

A Discord gambling and Robux wallet bot. It has eight slash games, animated results, clean panels with no emoji, private deposit tickets, private gambling rooms, a bet confirmation step, and a persistent wallet. Winning results use a green accent line, losing results use a red accent line, and pushes use purple.

## Commands

| Command | What it does |
| --- | --- |
| `/wallet` | Shows your profile picture, name, balance, games played, wins, win rate, total wagered, and total winnings. It also has **Deposit** and **My Room** buttons. Everyone in the channel can see the reply. |
| `/account` | Shows your account dashboard: available balance, active coin, pending withdrawals, overall profit and loss, bets, win rate, and your private room. It also has **Wallet**, **Deposit**, and **My Room** buttons. Everyone in the channel can see the reply. |
| `/deposit` | Opens a private ticket channel. You pick a Robux amount, an admin sends a gamepass link, and you pay and enter your transaction ID for verification. |
| `/room` | Opens your private room panel. If you do not own a room, it shows room plans to buy. If you own a room, it shows **Add Member**, **Remove Member**, and **Close Room** in a dropdown. |
| `/fair [seed]` | Shows how provably fair verification works. Add a `seed` to set your own client seed for new bets. |
| `/transfer user amount` | Sends Robux from your wallet to another member of the server. |
| `/coinflip amount choice` | Flip a coin. Pick `heads` or `tails`. A win pays 2x. |
| `/limbo amount [target]` | Pick a target from `1.01x` to `100x` (default `2x`). A win pays your bet x target. |
| `/dice amount guess` | Guess a roll from 1 to 6. An exact match pays 6x. |
| `/slots amount` | Spin three reels. Three of a kind pays 3x to 50x. Two matching symbols return your bet. |
| `/blackjack amount` | Play against the dealer. Hit or stand using the buttons. A win pays 2x, blackjack pays 3:2, and a push returns your stake. The dealer stands on 17 or higher. |
| `/mines amount [mines]` | Play on a 5x5 grid with 1 to 24 mines (default 3). Reveal safe tiles, then cash out. Each safe tile raises the multiplier. A mine loses the stake. |

Payouts include your stake. All amounts are whole Robux.

## Bet confirmation and private rooms

- Every game command first shows a **Confirm Bet** panel. It shows the bet, where the game will play, and the total charge. Only the player who ran the command can press **Confirm Bet**, **Cancel**, or **Play in Room**.
- By default, the game plays in the normal channel where you ran the command. No room fee is charged.
- Press **Play in Room** in the confirmation to play in your private room instead. The button changes to **Play in Channel** if you want to switch back.
- When you pick the room option, the bot opens a private room channel (or uses your owned room) and posts the game there. Your friends in the room can watch and chat, but only you can play the game buttons.
- If you do not own a room, a one-game room costs 5% of the bet (rounded up). The room is removed after that game finishes.
- You can buy a room with `/room` or the wallet **My Room** button. Plans:
  - 5 Games · R$ 25
  - 25 Games · R$ 75
  - 1 Day · R$ 50
  - 1 Week · R$ 250
- A games plan uses one game each time you finish a room game. A time plan lasts for the full time. When games reach zero or the time ends, the room closes.
- Rooms live in the **Gambling Rooms** category. Only the owner, the bot, and added members can see a room.
- Use the `/room` dropdown: **Add Member** shows a member picker, **Remove Member** shows a list of current members, and **Close Room** deletes the room.
- Bet confirmations expire after 2 minutes. No Robux is charged if a confirmation expires or is cancelled.

## Provably fair verification

Every bet uses a provably fair system so players can check that results are not changed:

1. Before you confirm, the bot creates a new random 32-byte server seed and shows its SHA-256 hash in the **Confirm Bet** panel. The server seed is secret at this point.
2. Your client seed is used in the result. Use `/fair seed:<text>` to choose your own client seed. If you never set one, the default is `bloxvault`. The client seed applies to new bets.
3. The result comes from a deterministic random generator: `HMAC-SHA256(serverSeed, "<clientSeed>:<nonce>:<cursor>")`. Each 32-byte block gives eight numbers from its 4-byte big-endian groups. Cursor starts at 0 and goes up by 1 for each block. Integer draws use rejection sampling so every value in the range has the same chance.
4. After the game ends, the result panel shows the server seed, client seed, and nonce. Check that `SHA-256(serverSeed)` equals the seed hash from the confirmation. Then replay the result with the same seeds and nonce.

How each game uses the numbers:

- **Coinflip**: 1 number from 0 to 1. `0` is Heads and `1` is Tails.
- **Limbo**: 1 number from 1 to 1,000,000. Result is `floor(100,000,000 / number) / 100`.
- **Dice**: 1 number from 1 to 6.
- **Slots**: 3 numbers from 0 to 99. `0-39` Cherry, `40-69` Lemon, `70-87` Bell, `88-95` Diamond, `96-99` Seven.
- **Blackjack**: a 6-deck shoe is shuffled with Fisher-Yates from the last index down to 1 using `swap = int(0, index + 1)`. The last card is drawn first.
- **Mines**: 25 tiles are shuffled the same way. The first `mineCount` tiles are mines.

Blackjack and Mines show the server seed when the game ends. If a game expires, the expired panel also shows the seed.

## Game feedback

- Result colors: green for a win, red for a loss, and purple for a push.
- `/limbo` counts up the multiplier over several frames before it shows the result.
- `/coinflip`, `/dice`, and `/slots` show spinning frames before the result.
- `/blackjack` and `/mines` use buttons. Only the player who started the game can press them.
- Active blackjack and mines games expire after 5 minutes. If a game expires, the stake is forfeited and the game counts as a loss.
- Mines uses a 3% house edge on the fair multiplier, rounded down to two decimals. Payouts are rounded down to whole Robux.
- Limbo uses a 10% house edge on the payout multiplier. Payouts are rounded down to whole Robux.

New wallets start with `STARTING_BALANCE` Robux (default `1000`), so the games work before deposits go live. Set `STARTING_BALANCE=0` if you do not want this.

## Deposit tickets

- `/deposit` creates a private channel in the **Deposit Tickets** category. If the category does not exist, the bot creates it.
- Only the depositor and the bot can see the channel. You can also set `STAFF_ROLE_ID` so staff can see tickets.
- Only the depositor can use the Robux amount menu. Other users get a private "only the owner" reply.
- Each deposit gets a unique reference code. The depositor picks an amount, an admin sends a gamepass link for that amount, and the depositor pays and enters their Roblox transaction ID.
- The admin then approves or declines the deposit in the **deposit-request** channel. Approval credits the wallet, logs to **deposit-logs**, and closes the ticket.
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
| `ROOM_CATEGORY_ID` | No | — | Category for private gambling rooms. If empty, the bot uses or creates **Gambling Rooms**. |
| `STAFF_ROLE_ID` | No | — | Role that can see tickets and close them. It cannot use the depositor's amount menu. |
| `TICKET_LIFETIME_MINUTES` | No | `15` | Minutes before a deposit ticket closes itself (1 to 10080). |
| `KEEP_ALIVE_URL` | No | — | Public URL the bot pings every 10 minutes to stay awake. Render sets `RENDER_EXTERNAL_URL` automatically, and the bot uses it when `KEEP_ALIVE_URL` is empty. |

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

## Keeping the bot awake on Render

Render free web services spin down after about 15 minutes without inbound HTTP traffic. When the service is asleep, Discord commands stop working until something wakes it.

This project has three ways to keep it awake:

1. **Self keep-alive (included).** On Render, the bot reads `RENDER_EXTERNAL_URL` and pings its own `/health` endpoint every 10 minutes. This counts as inbound traffic and usually stops the spin-down. It cannot wake a service that is already asleep, for example right after a deploy.
2. **Free external monitor (recommended).** Create a free monitor at UptimeRobot, Better Stack, or cron-job.org and point it at `https://<your-service>.onrender.com/health` every 5 minutes. An external ping also wakes the service after a deploy or a rare sleep.
3. **GitHub Actions keep-alive (included).** The workflow `.github/workflows/keep-alive.yml` pings `/health` every 5 minutes. To turn it on, open your GitHub repository > **Settings** > **Secrets and variables** > **Actions** > **Variables**, add a repository variable named `BLOX_VAULT_URL` with value `https://<your-service>.onrender.com`, then run the workflow once from the **Actions** tab. If the variable is empty, the workflow does nothing.

If you need the bot to never spin down and cannot use a monitor, upgrade the Render web service to a paid instance.

Other Render free plan notes:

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
| `src/rooms.js` | Private gambling rooms, room plans, pricing, members, expiry, and cleanup. |
| `src/fair.js` | Provably fair seeds, seed hashes, and the deterministic random generator. |
| `src/ui.js` | Purple panels, menus, and buttons. |
| `src/health.js` | HTTP `/health` endpoint and self keep-alive ping for Render. |
| `render.yaml` | Render Blueprint with the web service and Postgres database. |
