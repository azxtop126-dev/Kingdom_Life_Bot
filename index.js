const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, PermissionFlagsBits, Events, MessageFlags } = require('discord.js');
const http = require('http');
const config = require('./config');
const points = require('./features/points');
const tickets = require('./features/tickets');
const activity = require('./features/activity');
const duty = require('./features/duty');
const suggestions = require('./features/suggestions');
const broadcast = require('./features/broadcast');
const moderation = require('./features/moderation');
const ai = require('./features/ai');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,       // Privileged: فعّله من Developer Portal
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

const separateDuty = !!process.env.DUTY_TOKEN;
const commands = [
  new SlashCommandBuilder().setName('panel').setDescription('ارسال لوحة نقاط الادارة')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('ticket').setDescription('نظام التيكت')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('setup').setDescription('ارسال لوحة التيكت')),
  suggestions.builder,
  broadcast.builder,
  ...moderation.builders,
  ...(separateDuty ? [] : [duty.builder]),
].map(c => c.toJSON());

client.once(Events.ClientReady, async c => {
  console.log(`✅ شغال باسم ${c.user.tag}`);
  await new REST().setToken(config.token).put(
    config.guildId ? Routes.applicationGuildCommands(config.clientId, config.guildId) : Routes.applicationCommands(config.clientId),
    { body: commands },
  ).then(() => console.log('✅ تم تسجيل الأوامر')).catch(console.error);
  activity.init(c);
  if (!separateDuty) duty.init(c);
});

client.on(Events.InteractionCreate, async i => {
  try {
    if (await duty.route(i)) return;
    if (i.isChatInputCommand()) {
      switch (i.commandName) {
        case 'panel': return points.sendPanel(i);
        case 'ticket': return tickets.setupModal(i);
        case 'suggest': return suggestions.setup(i);
        case 'broadcast': return broadcast.command(i);
        case 'warn': case 'warnings': case 'clearwarns': case 'clear': return moderation.command(i);
      }
    } else if (i.isButton() || i.isStringSelectMenu() || i.isModalSubmit()) {
      const id = i.customId;
      if (id.startsWith('pts_')) return points.handle(i);
      if (id.startsWith('tk_')) return tickets.handle(i);
      if (id.startsWith('sg_')) return suggestions.handle(i);
      if (id.startsWith('bc_')) return broadcast.handle(i);
    }
  } catch (e) {
    console.error(e);
    const m = { content: '❌ صار خطأ غير متوقع.', flags: MessageFlags.Ephemeral };
    (i.deferred || i.replied ? i.followUp(m) : i.reply(m)).catch(() => {});
  }
});

client.on(Events.MessageCreate, m => { activity.onMessage(m); ai.onMessage(m); });
client.on(Events.VoiceStateUpdate, activity.onVoice);
client.on(Events.ChannelDelete, tickets.onChannelDelete);
client.on(Events.GuildMemberAdd, moderation.onJoin);
process.on('unhandledRejection', e => console.error('unhandledRejection', e));

if (process.env.PORT) http.createServer((_, r) => r.end('OK')).listen(process.env.PORT);

duty.startSeparate();
client.login(config.token);
