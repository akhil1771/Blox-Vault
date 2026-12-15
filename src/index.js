import { Client, Events, GatewayIntentBits } from 'discord.js';
import { loadConfig } from './config.js';
import { registerCommands } from './commands.js';
import { startHealthServer, startKeepAlive } from './health.js';
import { createInteractionHandler } from './interactions.js';
import { RoomManager } from './rooms.js';
import { WalletStore } from './store.js';
import { TicketManager } from './tickets.js';
import { DepositManager } from './deposits.js';

async function main() {
  const config = loadConfig();
  const logger = console;

  const store = new WalletStore({
    databaseUrl: config.databaseUrl,
    dataFile: config.dataFile,
    startingBalance: config.startingBalance,
    logger,
  });
  await store.init();

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const tickets = new TicketManager({ client, config, logger });
  const rooms = new RoomManager({ client, config, logger });
  const deposits = new DepositManager({ client, config, logger, store, tickets });

  const healthServer = startHealthServer({
    port: config.port,
    getBotStatus: () => (client.isReady() ? 'online' : 'starting'),
    logger,
  });
  const stopKeepAlive = startKeepAlive({ url: config.keepAliveUrl, logger });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.log(`[app] ${signal} received. Shutting down...`);
    tickets.shutdown();
    rooms.shutdown();
    stopKeepAlive();
    healthServer.close();
    try {
      await client.destroy();
    } catch (error) {
      logger.warn(`[app] Client close failed: ${error.message}`);
    }
    try {
      await store.close();
    } catch (error) {
      logger.warn(`[app] Store close failed: ${error.message}`);
    }
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  client.on('error', (error) => logger.error('[discord] Client error:', error));
  const interactionHandler = createInteractionHandler({ store, tickets, rooms, deposits, config, logger });
  client.on(Events.InteractionCreate, interactionHandler);
  client.once(Events.ClientReady, (readyClient) => {
    logger.log(`[discord] Logged in as ${readyClient.user.tag}.`);
    logger.log(
      `[discord] Invite URL: https://discord.com/oauth2/authorize?client_id=${config.clientId}` +
        '&permissions=85008&scope=bot%20applications.commands',
    );
    tickets.restoreTickets().catch((error) => {
      logger.error(`[tickets] Restore failed: ${error.message}`);
    });
    rooms.restoreRooms().catch((error) => {
      logger.error(`[rooms] Restore failed: ${error.message}`);
    });
    if (typeof interactionHandler.restoreGames === 'function') {
      interactionHandler.restoreGames().catch((error) => {
        logger.error(`[games] Restore failed: ${error?.message ?? error}`);
      });
    }
  });

  await registerCommands(config, logger);
  await client.login(config.botToken);
}

main().catch((error) => {
  console.error(`[app] Fatal startup error: ${error.message}`);
  process.exit(1);
});
