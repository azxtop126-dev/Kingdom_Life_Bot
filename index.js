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
const security = require('./features/security');
const recovery = require('./features/recovery');
const giveaway = require('./features/giveaway');
const tools = require('./features/tools');
const logger = require('./features/logger');
const logs = require('./features/logs');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,        // Privileged
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,      // Privileged (كلمات ممنوعة + حماية + حفظ الرسائل)
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildModeration,     // لوق الادارة (Audit Log) + البان
  ],
});

const separateDuty = !!process.env.DUTY_TOKEN;
const modules = [security, logger, recovery, giveaway, tools, ai];   // كل واحد له route(i) و builders
const commands = [
  new SlashCommandBuilder().setName('panel').setDescription('ارسال لوحة نقاط الادارة').setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('ticket').setDescription('نظام التيكت').setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand(s => s.setName('setup').setDescription('ارسال لوحة التيكت')),
  suggestions.builder, broadcast.builder, ...moderation.builders,
  ...modules.flatMap(m => m.builders),
  ...(separateDuty ? [] : [duty.builder]),
].map(c => c.toJSON());

client.once(Events.ClientReady, async c => {
  console.log(`✅ شغال باسم ${c.user.tag}`);
  await new REST().setToken(config.token).put(
    config.guildId ? Routes.applicationGuildCommands(config.clientId, config.guildId) : Routes.applicationCommands(config.clientId),
    { body: commands },
  ).then(() => console.log(`✅ تم تسجيل ${commands.length} أمر`)).catch(console.error);
  activity.init(c); giveaway.init(c); recovery.init(c);
  if (!separateDuty) duty.init(c);
});

client.on(Events.InteractionCreate, async i => {
  try {
    if (await duty.route(i)) return;
    for (const m of modules) if (await m.route(i)) return;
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

const safe = fn => (...a) => { try { const r = fn(...a); if (r?.catch) r.catch(e => console.error(e)); } catch (e) { console.error(e); } };

client.on(Events.MessageCreate, safe(async m => {
  if (await security.onMessage(m)) return;          // رسالة ممنوعة/سبام: ما تنحسب
  recovery.onMessage(m); activity.onMessage(m); ai.onMessage(m);
}));
client.on(Events.MessageDelete, safe(m => { recovery.onDelete(m); logs.onDelete(m); }));
client.on(Events.MessageUpdate, safe((o, n) => { recovery.onEdit(o, n); logs.onEdit(o, n); }));
client.on(Events.GuildMemberAdd, safe(async m => {
  if (await security.onJoin(m)) return;             // انطرد (هجوم / حساب جديد)
  logs.onJoin(m); moderation.onJoin(m); tools.onJoin(m); recovery.onJoin(m);
}));
client.on(Events.GuildMemberRemove, safe(logs.onLeave));
client.on(Events.GuildMemberUpdate, safe(logs.onMemberUpdate));
client.on(Events.GuildAuditLogEntryCreate, safe((entry, guild) => security.onAudit(entry, guild)));
client.on(Events.GuildBanAdd, safe(b => logs.onBan(b, true)));
client.on(Events.GuildBanRemove, safe(b => logs.onBan(b, false)));
client.on(Events.ChannelCreate, safe(c => logs.onChan(c, true)));
client.on(Events.ChannelDelete, safe(c => { tickets.onChannelDelete(c); logs.onChan(c, false); }));
client.on(Events.GuildRoleCreate, safe(r => logs.onRole(r, true)));
client.on(Events.GuildRoleDelete, safe(r => logs.onRole(r, false)));
client.on(Events.VoiceStateUpdate, safe((o, n) => { activity.onVoice(o, n); logs.onVoice(o, n); }));
process.on('unhandledRejection', e => console.error('unhandledRejection', e));

if (process.env.PORT) http.createServer((_, r) => r.end('OK')).listen(process.env.PORT);

duty.startSeparate();
client.login(config.token);
