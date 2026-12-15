import test from 'node:test';
import assert from 'node:assert/strict';
import { ButtonStyle, MessageFlags } from 'discord.js';
import { createInteractionHandler } from '../src/interactions.js';
import { BRAND_COLOR, LOSS_COLOR, WIN_COLOR } from '../src/ui.js';

const silentLogger = { log() {}, warn() {}, error() {} };
const EPHEMERAL_FLAGS = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;

const card = (rank, suit) => ({ rank, suit });

function panelText(component) {
  return component
    .toJSON()
    .components.filter((child) => child.type === 10)
    .map((child) => child.content)
    .join('\n');
}

function buttonsIn(component) {
  return component
    .toJSON()
    .components.filter((child) => child.type === 1)
    .flatMap((row) => row.components);
}

function countComponents(node) {
  if (Array.isArray(node)) {
    return node.reduce((sum, item) => sum + countComponents(item), 0);
  }
  if (!node || typeof node !== 'object') {
    return 0;
  }
  const self = typeof node.type === 'number' ? 1 : 0;
  return self + countComponents(node.components ?? []);
}

function createStore(initialBalance = 1000) {
  const state = {
    wallet: {
      balance: initialBalance,
      totalWagered: 0,
      totalWon: 0,
      gamesPlayed: 0,
      wins: 0,
    },
  };
  return {
    state,
    async getWallet() {
      return { ...state.wallet };
    },
    async updateWallet(guildId, userId, mutate) {
      const copy = { ...state.wallet };
      const result = mutate(copy);
      state.wallet = copy;
      return { wallet: { ...copy }, result };
    },
  };
}

function makeCommandInteraction(commandName, options = {}) {
  return {
    commandName,
    guildId: '900000000000000002',
    guild: { id: '900000000000000002' },
    user: { id: '111111111111111111' },
    deferred: false,
    replied: false,
    calls: [],
    options: {
      getInteger: (name) => options[name],
      getString: (name) => options[name],
      getNumber: (name) => options[name],
    },
    isChatInputCommand: () => true,
    isStringSelectMenu: () => false,
    isButton: () => false,
    isMessageComponent: () => false,
    isRepliable: () => true,
    async deferReply(payload = {}) {
      this.calls.push({ method: 'deferReply', payload });
      this.deferred = true;
    },
    async editReply(payload) {
      this.calls.push({ method: 'editReply', payload });
      this.replied = true;
    },
    async reply(payload) {
      this.calls.push({ method: 'reply', payload });
      this.replied = true;
    },
    async followUp(payload) {
      this.calls.push({ method: 'followUp', payload });
    },
  };
}

function makeButtonInteraction(customId, userId) {
  return {
    customId,
    user: { id: userId },
    deferred: false,
    replied: false,
    calls: [],
    isChatInputCommand: () => false,
    isStringSelectMenu: () => false,
    isButton: () => true,
    isMessageComponent: () => true,
    isRepliable: () => true,
    async reply(payload) {
      this.calls.push({ method: 'reply', payload });
      this.replied = true;
    },
    async deferReply(payload = {}) {
      this.calls.push({ method: 'deferReply', payload });
      this.deferred = true;
    },
    async deferUpdate() {
      this.calls.push({ method: 'deferUpdate', payload: {} });
      this.deferred = true;
    },
    async editReply(payload) {
      this.calls.push({ method: 'editReply', payload });
    },
    async followUp(payload) {
      this.calls.push({ method: 'followUp', payload });
    },
  };
}

function controlledBlackjack({ player, dealer, deck = [] }) {
  return {
    amount: 100,
    deck: [...deck],
    player,
    dealer,
    phase: 'player',
    outcome: null,
    payout: 0,
    profit: -100,
    won: false,
    pushed: false,
    playerNatural: false,
    dealerNatural: false,
  };
}

test('blackjack locks buttons to the owner, busts on hit, and shows a red loss', async () => {
  const store = createStore(1000);
  const handler = createInteractionHandler({
    store,
    tickets: {},
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
    startBlackjack: () =>
      controlledBlackjack({
        player: [card('10', 'Spades'), card('6', 'Hearts')],
        dealer: [card('10', 'Clubs'), card('7', 'Diamonds')],
        deck: [card('9', 'Spades')],
      }),
  });

  const start = makeCommandInteraction('blackjack', { amount: 100 });
  await handler(start);
  assert.deepEqual(start.calls[0], { method: 'deferReply', payload: {} });
  assert.equal(start.calls[1].payload.flags, MessageFlags.IsComponentsV2);
  const active = start.calls[1].payload.components[0];
  assert.equal(active.toJSON().accent_color, BRAND_COLOR);
  assert.match(panelText(active), /# Blackjack/);
  assert.match(panelText(active), /10 of Spades \+ 6 of Hearts/);
  const hitButton = buttonsIn(active).find((button) => button.label === 'Hit');
  const standButton = buttonsIn(active).find((button) => button.label === 'Stand');
  assert.ok(hitButton);
  assert.ok(standButton);
  assert.equal(store.state.wallet.balance, 900);
  assert.equal(store.state.wallet.gamesPlayed, 1);
  assert.equal(store.state.wallet.totalWagered, 100);

  const intruder = makeButtonInteraction(hitButton.custom_id, '222222222222222222');
  await handler(intruder);
  assert.equal(intruder.calls[0].method, 'reply');
  assert.equal(intruder.calls[0].payload.flags, EPHEMERAL_FLAGS);
  assert.match(panelText(intruder.calls[0].payload.components[0]), /Not Your Game/);
  assert.equal(store.state.wallet.balance, 900);

  const hit = makeButtonInteraction(hitButton.custom_id, '111111111111111111');
  await handler(hit);
  assert.equal(hit.calls[0].method, 'deferUpdate');
  assert.equal(hit.calls[1].method, 'editReply');
  assert.equal(hit.calls[1].payload.flags, MessageFlags.IsComponentsV2);
  const finalPanel = hit.calls[1].payload.components[0];
  assert.equal(finalPanel.toJSON().accent_color, LOSS_COLOR);
  assert.match(panelText(finalPanel), /busted with \*\*25\*\*/);
  assert.match(panelText(finalPanel), /\*\*Outcome\*\* · Loss/);
  assert.equal(buttonsIn(finalPanel).length, 0);
  assert.equal(store.state.wallet.balance, 900);
  assert.equal(store.state.wallet.wins, 0);

  const again = makeButtonInteraction(hitButton.custom_id, '111111111111111111');
  await handler(again);
  assert.equal(again.calls[0].method, 'reply');
  assert.match(panelText(again.calls[0].payload.components[0]), /Game Not Active/);
});

test('blackjack stand pays a win and natural blackjack pays 3:2', async () => {
  const store = createStore(1000);
  const handler = createInteractionHandler({
    store,
    tickets: {},
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
    startBlackjack: () =>
      controlledBlackjack({
        player: [card('10', 'Spades'), card('8', 'Hearts')],
        dealer: [card('10', 'Clubs'), card('6', 'Diamonds')],
        deck: [card('9', 'Spades')],
      }),
  });

  const start = makeCommandInteraction('blackjack', { amount: 100 });
  await handler(start);
  const active = start.calls[1].payload.components[0];
  const standButton = buttonsIn(active).find((button) => button.label === 'Stand');
  const stand = makeButtonInteraction(standButton.custom_id, '111111111111111111');
  await handler(stand);
  assert.equal(stand.calls[0].method, 'deferUpdate');
  const finalPanel = stand.calls[1].payload.components[0];
  assert.equal(finalPanel.toJSON().accent_color, WIN_COLOR);
  assert.match(panelText(finalPanel), /The dealer busted with \*\*25\*\*/);
  assert.match(panelText(finalPanel), /\*\*Outcome\*\* · Win · \*\*\+R\$ 100\*\* profit/);
  assert.equal(store.state.wallet.balance, 1100);
  assert.equal(store.state.wallet.wins, 1);
  assert.equal(store.state.wallet.totalWon, 100);

  const naturalStore = createStore(1000);
  const naturalHandler = createInteractionHandler({
    store: naturalStore,
    tickets: {},
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
    startBlackjack: () => ({
      amount: 100,
      deck: [],
      player: [card('A', 'Spades'), card('K', 'Hearts')],
      dealer: [card('10', 'Clubs'), card('9', 'Diamonds')],
      phase: 'done',
      outcome: 'win',
      payout: 250,
      profit: 150,
      won: true,
      pushed: false,
      playerNatural: true,
      dealerNatural: false,
    }),
  });
  const naturalStart = makeCommandInteraction('blackjack', { amount: 100 });
  await naturalHandler(naturalStart);
  assert.equal(naturalStart.calls.length, 2);
  const naturalPanel = naturalStart.calls[1].payload.components[0];
  assert.equal(naturalPanel.toJSON().accent_color, WIN_COLOR);
  assert.match(panelText(naturalPanel), /pay 3:2/);
  assert.match(panelText(naturalPanel), /R\$ 250/);
  assert.equal(buttonsIn(naturalPanel).length, 0);
  assert.equal(naturalStore.state.wallet.balance, 1150);
  assert.equal(naturalStore.state.wallet.gamesPlayed, 1);
  assert.equal(naturalStore.state.wallet.wins, 1);
  assert.equal(naturalStore.state.wallet.totalWon, 150);
});

test('mines reveals safe tiles, cashes out, and shows a green win', async () => {
  const store = createStore(1000);
  const handler = createInteractionHandler({
    store,
    tickets: {},
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
    placeMines: () => new Set([0, 2, 4]),
  });

  const start = makeCommandInteraction('mines', { amount: 100, mines: 3 });
  await handler(start);
  assert.deepEqual(start.calls[0], { method: 'deferReply', payload: {} });
  assert.equal(start.calls[1].payload.flags, MessageFlags.IsComponentsV2);
  const active = start.calls[1].payload.components[0];
  const activeJson = active.toJSON();
  assert.equal(activeJson.accent_color, BRAND_COLOR);
  assert.ok(countComponents(activeJson) <= 40);
  assert.match(panelText(active), /# Mines/);
  assert.match(panelText(active), /\*\*Mines\*\* · \*\*3\*\*/);
  assert.match(panelText(active), /\*\*Safe picks\*\* · \*\*0\*\*/);
  const startButtons = buttonsIn(active);
  assert.equal(startButtons.length, 26);
  const tileButton = startButtons.find((button) => button.custom_id.endsWith(':1'));
  assert.ok(tileButton);
  assert.equal(tileButton.style, ButtonStyle.Secondary);
  const gameId = tileButton.custom_id.split(':')[2];
  assert.equal(tileButton.custom_id, `mines:reveal:${gameId}:1`);
  const cashoutButton = startButtons.find((button) => button.label === 'Cash Out');
  assert.ok(cashoutButton);
  assert.equal(cashoutButton.disabled, true);
  assert.equal(store.state.wallet.balance, 900);
  assert.equal(store.state.wallet.gamesPlayed, 1);
  assert.equal(store.state.wallet.totalWagered, 100);

  const intruder = makeButtonInteraction(tileButton.custom_id, '222222222222222222');
  await handler(intruder);
  assert.equal(intruder.calls[0].method, 'reply');
  assert.equal(intruder.calls[0].payload.flags, EPHEMERAL_FLAGS);
  assert.match(panelText(intruder.calls[0].payload.components[0]), /Not Your Game/);
  assert.equal(store.state.wallet.balance, 900);

  const firstReveal = makeButtonInteraction(tileButton.custom_id, '111111111111111111');
  await handler(firstReveal);
  assert.equal(firstReveal.calls[0].method, 'deferUpdate');
  assert.equal(firstReveal.calls[1].payload.flags, MessageFlags.IsComponentsV2);
  const afterOne = firstReveal.calls[1].payload.components[0];
  assert.equal(afterOne.toJSON().accent_color, BRAND_COLOR);
  assert.match(panelText(afterOne), /\*\*Safe picks\*\* · \*\*1\*\*/);
  assert.match(panelText(afterOne), /\*\*Current multiplier\*\* · \*\*1\.10×\*\*/);
  assert.match(panelText(afterOne), /\*\*Cash out value\*\* · \*\*R\$ 110\*\*/);
  const afterOneButtons = buttonsIn(afterOne);
  const openedTile = afterOneButtons.find((button) => button.custom_id === `mines:open:${gameId}:1`);
  assert.equal(openedTile.style, ButtonStyle.Success);
  assert.equal(openedTile.disabled, true);
  const enabledCashout = afterOneButtons.find((button) => button.custom_id === `mines:cashout:${gameId}`);
  assert.equal(enabledCashout.label, 'Cash Out · R$ 110');
  assert.notEqual(enabledCashout.disabled, true);
  assert.equal(store.state.wallet.balance, 900);

  const secondReveal = makeButtonInteraction(`mines:reveal:${gameId}:3`, '111111111111111111');
  await handler(secondReveal);
  const afterTwo = secondReveal.calls[1].payload.components[0];
  assert.match(panelText(afterTwo), /\*\*Safe picks\*\* · \*\*2\*\*/);
  assert.match(panelText(afterTwo), /\*\*Current multiplier\*\* · \*\*1\.25×\*\*/);
  assert.match(panelText(afterTwo), /\*\*Cash out value\*\* · \*\*R\$ 125\*\*/);

  const cashout = makeButtonInteraction(`mines:cashout:${gameId}`, '111111111111111111');
  await handler(cashout);
  assert.equal(cashout.calls[0].method, 'deferUpdate');
  assert.equal(cashout.calls[1].payload.flags, MessageFlags.IsComponentsV2);
  const finalPanel = cashout.calls[1].payload.components[0];
  assert.equal(finalPanel.toJSON().accent_color, WIN_COLOR);
  assert.match(panelText(finalPanel), /cashed out after \*\*2\*\* safe picks at \*\*1\.25×\*\*/);
  assert.match(panelText(finalPanel), /\*\*Outcome\*\* · Win · \*\*\+R\$ 25\*\* profit/);
  assert.match(panelText(finalPanel), /\*\*Payout\*\* · `R\$ 125`/);
  assert.match(panelText(finalPanel), /\*\*New balance\*\* · \*\*R\$ 1,025\*\*/);
  assert.equal(buttonsIn(finalPanel).length, 25);
  assert.ok(buttonsIn(finalPanel).every((button) => button.disabled === true));
  assert.ok(buttonsIn(finalPanel).every((button) => button.label !== 'Mine'));
  assert.equal(store.state.wallet.balance, 1025);
  assert.equal(store.state.wallet.gamesPlayed, 1);
  assert.equal(store.state.wallet.wins, 1);
  assert.equal(store.state.wallet.totalWon, 25);

  const again = makeButtonInteraction(`mines:cashout:${gameId}`, '111111111111111111');
  await handler(again);
  assert.equal(again.calls[0].method, 'reply');
  assert.match(panelText(again.calls[0].payload.components[0]), /Game Not Active/);
});

test('mines shows mines in red and a red loss when a tile is a mine', async () => {
  const store = createStore(1000);
  const handler = createInteractionHandler({
    store,
    tickets: {},
    config: { staffRoleId: null, animationDelayMs: 0 },
    logger: silentLogger,
    placeMines: () => new Set([0, 2, 4]),
  });

  const start = makeCommandInteraction('mines', { amount: 100, mines: 3 });
  await handler(start);
  const active = start.calls[1].payload.components[0];
  const tileButton = buttonsIn(active).find((button) => button.custom_id.endsWith(':2'));
  const gameId = tileButton.custom_id.split(':')[2];

  const hit = makeButtonInteraction(tileButton.custom_id, '111111111111111111');
  await handler(hit);
  assert.equal(hit.calls[0].method, 'deferUpdate');
  const finalPanel = hit.calls[1].payload.components[0];
  assert.equal(finalPanel.toJSON().accent_color, LOSS_COLOR);
  assert.match(panelText(finalPanel), /hit a mine on tile \*\*3\*\* after \*\*0\*\* safe picks/);
  assert.match(panelText(finalPanel), /\*\*Outcome\*\* · Loss · \*\*-R\$ 100\*\*/);
  assert.match(panelText(finalPanel), /\*\*Payout\*\* · `R\$ 0`/);
  assert.match(panelText(finalPanel), /\*\*New balance\*\* · \*\*R\$ 900\*\*/);
  const finalButtons = buttonsIn(finalPanel);
  assert.equal(finalButtons.length, 25);
  assert.ok(finalButtons.every((button) => button.disabled === true));
  assert.equal(finalButtons.filter((button) => button.label === 'Mine').length, 3);
  assert.equal(finalButtons.filter((button) => button.style === ButtonStyle.Danger).length, 3);
  assert.equal(store.state.wallet.balance, 900);
  assert.equal(store.state.wallet.gamesPlayed, 1);
  assert.equal(store.state.wallet.wins, 0);
});
