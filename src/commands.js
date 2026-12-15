import { REST, Routes, SlashCommandBuilder } from 'discord.js';
import { LIMBO_MAX_TARGET, LIMBO_MIN_TARGET, MAX_BET } from './games.js';

function amountOption(option) {
  return option
    .setName('amount')
    .setDescription('Robux to bet')
    .setRequired(true)
    .setMinValue(1)
    .setMaxValue(MAX_BET);
}

export const commandData = [
  new SlashCommandBuilder()
    .setName('wallet')
    .setDescription('View your Robux wallet balance and game stats.'),

  new SlashCommandBuilder()
    .setName('account')
    .setDescription('View your account dashboard with balance, profit and loss, and room.'),

  new SlashCommandBuilder()
    .setName('deposit')
    .setDescription('Open a private ticket to deposit Robux.'),

  new SlashCommandBuilder()
    .setName('room')
    .setDescription('Buy, manage, or close your private gambling room.'),

  new SlashCommandBuilder()
    .setName('fair')
    .setDescription('View provably fair verification details, or set your client seed.')
    .addStringOption((option) =>
      option
        .setName('seed')
        .setDescription('New client seed (1 to 60 characters)')
        .setMinLength(1)
        .setMaxLength(60),
    ),

  new SlashCommandBuilder()
    .setName('transfer')
    .setDescription('Send Robux to another server member.')
    .addUserOption((option) =>
      option
        .setName('user')
        .setDescription('Member who receives the Robux')
        .setRequired(true),
    )
    .addIntegerOption((option) =>
      option
        .setName('amount')
        .setDescription('Robux to send')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(MAX_BET),
    ),

  new SlashCommandBuilder()
    .setName('coinflip')
    .setDescription('Bet Robux on a coin flip. A win pays 2x.')
    .addIntegerOption(amountOption)
    .addStringOption((option) =>
      option
        .setName('choice')
        .setDescription('Pick heads or tails')
        .setRequired(true)
        .addChoices(
          { name: 'Heads', value: 'heads' },
          { name: 'Tails', value: 'tails' },
        ),
    ),

  new SlashCommandBuilder()
    .setName('limbo')
    .setDescription('Pick a multiplier and test your luck.')
    .addIntegerOption(amountOption)
    .addNumberOption((option) =>
      option
        .setName('target')
        .setDescription('Win multiplier from 1.01x to 100x (default 2x)')
        .setMinValue(LIMBO_MIN_TARGET)
        .setMaxValue(LIMBO_MAX_TARGET),
    ),

  new SlashCommandBuilder()
    .setName('dice')
    .setDescription('Guess a dice roll from 1 to 6. An exact match pays 6x.')
    .addIntegerOption(amountOption)
    .addIntegerOption((option) =>
      option
        .setName('guess')
        .setDescription('Your guess from 1 to 6')
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(6),
    ),

  new SlashCommandBuilder()
    .setName('slots')
    .setDescription('Spin the slot machine and bet Robux.')
    .addIntegerOption(amountOption),

  new SlashCommandBuilder()
    .setName('blackjack')
    .setDescription('Play blackjack against the dealer. Blackjack pays 3:2.')
    .addIntegerOption(amountOption),

  new SlashCommandBuilder()
    .setName('mines')
    .setDescription('Reveal safe tiles on a 5x5 grid and cash out anytime.')
    .addIntegerOption(amountOption)
    .addIntegerOption((option) =>
      option
        .setName('mines')
        .setDescription('Number of mines from 1 to 24 (default 3)')
        .setMinValue(1)
        .setMaxValue(24),
    ),
].map((command) => command.toJSON());

export async function registerCommands(config, logger = console) {
  const rest = new REST({ version: '10' }).setToken(config.botToken);
  const registered = await rest.put(
    Routes.applicationGuildCommands(config.clientId, config.guildId),
    { body: commandData },
  );
  logger.log(`[commands] Registered ${registered.length} commands in guild ${config.guildId}.`);
  return registered;
}
