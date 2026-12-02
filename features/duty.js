const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, SlashCommandBuilder, PermissionFlagsBits,
  ChannelType, MessageFlags, Client, GatewayIntentBits, Events, REST, Routes,
} = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');

db.duty ??= { sessions: {}, totals: {} }; // sessions: userId -> وقت الدخول | totals: userId -> ثواني

const EPH = MessageFlags.Ephemeral;
const isStaff = m => !!m && config.staffRoleIds.some(r => m.roles.cache.has(r));
const full = sec => {
  sec = Math.floor(sec);
  return `${Math.floor(sec / 3600)}س ${Math.floor((sec % 3600) / 60)}د ${sec % 60}ث`;
};

const builder = new SlashCommandBuilder().setName('duty').setDescription('لوحة الاداريين (نقاطي + تسجيل دخول/خروج)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(s => s.setName('setup').setDescription('ارسال اللوحة في الروم المحدد')
    .addChannelOption(o => o.setName('channel').setDescription('الروم (اذا تركته فاضي = الروم الحالي)')
      .addChannelTypes(ChannelType.GuildText)));

async function setup(i) {
  const ch = i.options.getChannel('channel') || i.channel;
  const embed = new EmbedBuilder().setColor(config.color).setTitle('🗂️ لوحة الإداريين')
    .setDescription('📊 **كشف نقاطي** — تشوف نقاطك ورسائلك ووقت دوامك.\n🟢 **تسجيل دخول** — يبدأ العد.\n🔴 **تسجيل خروج** — يوقف العد ويرسل مدتك للسجل.\n\n> كل **1000 رسالة** = **نقطة واحدة** تلقائياً.');
  await ch.send({
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('duty_points').setLabel('كشف نقاطي').setStyle(ButtonStyle.Primary).setEmoji('📊'),
      new ButtonBuilder().setCustomId('duty_in').setLabel('تسجيل دخول').setStyle(ButtonStyle.Success).setEmoji('🟢'),
      new ButtonBuilder().setCustomId('duty_out').setLabel('تسجيل خروج').setStyle(ButtonStyle.Danger).setEmoji('🔴'))],
  });
  return i.reply({ content: `✅ تم إرسال اللوحة في ${ch}`, flags: EPH });
}

async function handle(i) {
  if (!isStaff(i.member)) return i.reply({ content: '❌ هذي اللوحة للإدارة فقط.', flags: EPH });
  const uid = i.user.id, d = db.duty;

  if (i.customId === 'duty_points') {
    const pts = db.points[uid] || 0;
    const msgs = db.activity[uid]?.msgs || 0;
    const into = msgs % config.msgsPerPoint;
    let total = d.totals[uid] || 0;
    if (d.sessions[uid]) total += (Date.now() - d.sessions[uid]) / 1000;
    const embed = new EmbedBuilder().setColor(config.color).setTitle(`📊 نقاط ${i.member.displayName}`)
      .addFields(
        { name: '⭐ النقاط', value: `**${pts}**`, inline: true },
        { name: '💬 الرسائل', value: `${msgs} (${into}/${config.msgsPerPoint} للنقطة الجاية)`, inline: true },
        { name: '⏱ إجمالي وقت الدوام', value: full(total), inline: true },
        { name: 'الحالة', value: d.sessions[uid] ? `🟢 مسجل دخول منذ <t:${Math.floor(d.sessions[uid] / 1000)}:R>` : '🔴 غير مسجل' });
    return i.reply({ embeds: [embed], flags: EPH });
  }

  if (i.customId === 'duty_in') {
    if (d.sessions[uid])
      return i.reply({ content: `⚠️ انت مسجل دخول بالفعل منذ <t:${Math.floor(d.sessions[uid] / 1000)}:R>.`, flags: EPH });
    d.sessions[uid] = Date.now(); save();
    return i.reply({ content: `🟢 تم تسجيل دخولك <t:${Math.floor(d.sessions[uid] / 1000)}:T> — بدأ العد.`, flags: EPH });
  }

  if (i.customId === 'duty_out') {
    const start = d.sessions[uid];
    if (!start) return i.reply({ content: '⚠️ انت مو مسجل دخول.', flags: EPH });
    const end = Date.now(), sec = (end - start) / 1000;
    delete d.sessions[uid];
    d.totals[uid] = (d.totals[uid] || 0) + sec; save();

    if (config.dutyLogChannelId) {
      const ch = await i.guild.channels.fetch(config.dutyLogChannelId).catch(() => null);
      ch?.send({
        embeds: [new EmbedBuilder().setColor(0xed4245).setTitle('🔴 تسجيل خروج')
          .addFields(
            { name: 'الاداري', value: `${i.user}`, inline: true },
            { name: 'الدخول', value: `<t:${Math.floor(start / 1000)}:f>`, inline: true },
            { name: 'الخروج', value: `<t:${Math.floor(end / 1000)}:f>`, inline: true },
            { name: '⏱ المدة', value: `**${full(sec)}**`, inline: true },
            { name: 'إجمالي الدوام', value: full(d.totals[uid]), inline: true })
          .setTimestamp()],
        allowedMentions: { parse: [] },
      }).catch(console.error);
    } else console.warn('DUTY_LOG_CHANNEL_ID غير محدد');
    return i.reply({ content: `🔴 تم تسجيل خروجك. المدة: **${full(sec)}**`, flags: EPH });
  }
}

// يرجع true اذا كان التفاعل يخص لوحة الدوام
async function route(i) {
  if (i.isChatInputCommand() && i.commandName === 'duty') { await setup(i); return true; }
  if (i.isButton() && i.customId.startsWith('duty_')) { await handle(i); return true; }
  return false;
}

// بوت منفصل (اختياري) اذا حطيت DUTY_TOKEN
function startSeparate() {
  const token = process.env.DUTY_TOKEN;
  if (!token) return;
  const c = new Client({ intents: [GatewayIntentBits.Guilds] });
  c.once(Events.ClientReady, async u => {
    console.log(`✅ بوت الدوام شغال باسم ${u.user.tag}`);
    const appId = process.env.DUTY_CLIENT_ID;
    await new REST().setToken(token).put(
      config.guildId ? Routes.applicationGuildCommands(appId, config.guildId) : Routes.applicationCommands(appId),
      { body: [builder.toJSON()] }).catch(console.error);
  });
  c.on(Events.InteractionCreate, async i => {
    try { await route(i); } catch (e) {
      console.error(e);
      const m = { content: '❌ صار خطأ غير متوقع.', flags: EPH };
      (i.deferred || i.replied ? i.followUp(m) : i.reply(m)).catch(() => {});
    }
  });
  c.login(token);
}

module.exports = { builder, route, startSeparate };
