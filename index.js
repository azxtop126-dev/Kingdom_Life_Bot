const {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, PermissionFlagsBits, Events, MessageFlags,
} = require('discord.js');
const http = require('http');
const config = require('./config');
const points = require('./features/points');
const tickets = require('./features/tickets');
const activity = require('./features/activity');
const duty = require('./features/duty');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildVoiceStates],
});

const commands = [
  new SlashCommandBuilder().setName('panel').setDescription('ارسال لوحة نقاط الادارة')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('ticket').setDescription('نظام التيكت')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('setup').setDescription('ارسال لوحة التيكت')),
  ...(process.env.DUTY_TOKEN ? [] : [duty.builder]),
].map(c => c.toJSON());

client.once(Events.ClientReady, async c => {
  console.log(`✅ شغال باسم ${c.user.tag}`);
  const rest = new REST().setToken(config.token);
  await rest.put(
    config.guildId ? Routes.applicationGuildCommands(config.clientId, config.guildId) : Routes.applicationCommands(config.clientId),
    { body: commands },
  ).then(() => console.log('✅ تم تسجيل الأوامر')).catch(console.error);
  activity.init(c);
});

client.on(Events.InteractionCreate, async i => {
  try {
    if (await duty.route(i)) return;
    if (i.isChatInputCommand()) {
      if (i.commandName === 'panel') return points.sendPanel(i);
      if (i.commandName === 'ticket') return tickets.setupModal(i);
    } else if (i.isButton() || i.isStringSelectMenu() || i.isModalSubmit()) {
      if (i.customId.startsWith('pts_')) return points.handle(i);
      if (i.customId.startsWith('tk_')) return tickets.handle(i);
    }
  } catch (e) {
    console.error(e);
    const m = { content: '❌ صار خطأ غير متوقع.', flags: MessageFlags.Ephemeral };
    (i.deferred || i.replied ? i.followUp(m) : i.reply(m)).catch(() => {});
  }
});

client.on(Events.MessageCreate, activity.onMessage);
client.on(Events.VoiceStateUpdate, activity.onVoice);
client.on(Events.ChannelDelete, tickets.onChannelDelete);
process.on('unhandledRejection', e => console.error('unhandledRejection', e));

// سيرفر صغير (بعض الاستضافات تطلب بورت مفتوح)
if (process.env.PORT) http.createServer((_, r) => r.end('OK')).listen(process.env.PORT);

duty.startSeparate();
client.login(config.token);
