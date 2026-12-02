const {
  ActionRowBuilder, StringSelectMenuBuilder, EmbedBuilder, SlashCommandBuilder, PermissionFlagsBits,
  ChannelType, MessageFlags, Client, GatewayIntentBits, Events, REST, Routes,
} = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');
const leave = require('./leave');

db.duty ??= { sessions: {}, totals: {} }; // sessions: userId -> وقت الدخول | totals: userId -> ثواني

const EPH = MessageFlags.Ephemeral;
const isStaff = m => !!m && config.staffRoleIds.some(r => m.roles.cache.has(r));
const full = sec => {
  sec = Math.floor(sec);
  return `${Math.floor(sec / 3600)}س ${Math.floor((sec % 3600) / 60)}د ${sec % 60}ث`;
};

const builder = new SlashCommandBuilder().setName('duty').setDescription('لوحة الاداريين')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(s => s.setName('setup').setDescription('ارسال اللوحة في الروم المحدد')
    .addChannelOption(o => o.setName('channel').setDescription('الروم (فاضي = الروم الحالي)')
      .addChannelTypes(ChannelType.GuildText)));

const menuRow = () => new ActionRowBuilder().addComponents(
  new StringSelectMenuBuilder().setCustomId('duty_menu').setPlaceholder('اختر من القائمة...').addOptions(
    { label: 'كشف نقاطي', value: 'points', description: 'نقاطك ورسائلك ووقت دوامك', emoji: { name: '📊' } },
    { label: 'تسجيل دخول', value: 'in', description: 'يبدأ عد وقت دوامك', emoji: { name: '▶️' } },
    { label: 'تسجيل خروج', value: 'out', description: 'يوقف العد ويسجل مدتك', emoji: { name: '⏹️' } },
    { label: 'طلب اجازة', value: 'leave', description: 'ارسال طلب اجازة للادارة', emoji: { name: '🏖️' } },
    { label: 'تحذيراتي', value: 'warns', description: 'عرض تحذيراتك', emoji: { name: '⚠️' } },
    { label: 'توب الدوام', value: 'top', description: 'اكثر 10 اداريين وقت دوام', emoji: { name: '🏆' } }));

async function setup(i) {
  const ch = i.options.getChannel('channel') || i.channel;
  const embed = new EmbedBuilder().setColor(config.color).setTitle('🗂️ لوحة الإداريين')
    .setDescription([
      '📊 **كشف نقاطي** — نقاطك ورسائلك ووقت دوامك',
      '▶️ **تسجيل دخول** — يبدأ العد',
      '⏹️ **تسجيل خروج** — يوقف العد ويرسل مدتك للسجل',
      '🏖️ **طلب اجازة** — يوصل للإدارة العليا للقبول او الرفض',
      '⚠️ **تحذيراتي** — تحذيراتك المسجلة',
      '🏆 **توب الدوام** — اعلى 10 بوقت الدوام',
      '', '> كل **1000 رسالة** = **نقطة واحدة** تلقائياً.'].join('\n'));
  await ch.send({ embeds: [embed], components: [menuRow()] });
  return i.reply({ content: `✅ تم إرسال اللوحة في ${ch}`, flags: EPH });
}

async function endSession(guild, user, auto = false) {
  const d = db.duty, start = d.sessions[user.id];
  if (!start) return null;
  const end = Date.now();
  let sec = (end - start) / 1000;
  if (auto) sec = Math.min(sec, config.maxDutyHours * 3600);
  delete d.sessions[user.id];
  d.totals[user.id] = (d.totals[user.id] || 0) + sec;
  save();
  if (config.dutyLogChannelId) {
    const ch = await guild.channels.fetch(config.dutyLogChannelId).catch(() => null);
    ch?.send({
      embeds: [new EmbedBuilder().setColor(config.color).setTitle(auto ? '⏰ تسجيل خروج تلقائي' : '⏹️ تسجيل خروج')
        .addFields(
          { name: 'الاداري', value: `${user}`, inline: true },
          { name: 'الدخول', value: `<t:${Math.floor(start / 1000)}:f>`, inline: true },
          { name: 'الخروج', value: `<t:${Math.floor(end / 1000)}:f>`, inline: true },
          { name: '⏱ المدة', value: `**${full(sec)}**`, inline: true },
          { name: 'إجمالي الدوام', value: full(d.totals[user.id]), inline: true })
        .setTimestamp()],
      allowedMentions: { parse: [] },
    }).catch(console.error);
  } else console.warn('DUTY_LOG_CHANNEL_ID غير محدد');
  return { start, end, sec };
}

async function handleMenu(i) {
  i.message.edit({ components: [menuRow()] }).catch(() => {}); // يرجع المنيو فاضي
  if (!isStaff(i.member)) return i.reply({ content: '❌ هذي اللوحة للإدارة فقط.', flags: EPH });
  const v = i.values[0], uid = i.user.id, d = db.duty;

  if (v === 'leave') return i.showModal(leave.modal());

  if (v === 'points') {
    const pts = db.points[uid] || 0;
    const msgs = db.activity[uid]?.msgs || 0;
    let total = d.totals[uid] || 0;
    if (d.sessions[uid]) total += (Date.now() - d.sessions[uid]) / 1000;
    return i.reply({ flags: EPH, embeds: [new EmbedBuilder().setColor(config.color).setTitle(`📊 نقاط ${i.member.displayName}`)
      .addFields(
        { name: '⭐ النقاط', value: `**${pts}**`, inline: true },
        { name: '💬 الرسائل', value: `${msgs} (${msgs % config.msgsPerPoint}/${config.msgsPerPoint} للنقطة الجاية)`, inline: true },
        { name: '⏱ إجمالي الدوام', value: full(total), inline: true },
        { name: 'الحالة', value: d.sessions[uid] ? `▶️ مسجل دخول منذ <t:${Math.floor(d.sessions[uid] / 1000)}:R>` : '⏹️ غير مسجل' })] });
  }

  if (v === 'in') {
    if (d.sessions[uid])
      return i.reply({ content: `⚠️ انت مسجل دخول بالفعل منذ <t:${Math.floor(d.sessions[uid] / 1000)}:R>.`, flags: EPH });
    d.sessions[uid] = Date.now(); save();
    return i.reply({ content: `▶️ تم تسجيل دخولك <t:${Math.floor(d.sessions[uid] / 1000)}:T> — بدأ العد.`, flags: EPH });
  }

  if (v === 'out') {
    await i.deferReply({ flags: EPH });
    const r = await endSession(i.guild, i.user);
    return i.editReply(r ? `⏹️ تم تسجيل خروجك. المدة: **${full(r.sec)}**` : '⚠️ انت مو مسجل دخول.');
  }

  if (v === 'warns') {
    const list = db.warns?.[uid] || [];
    return i.reply({ flags: EPH, embeds: [new EmbedBuilder().setColor(config.color).setTitle(`⚠️ تحذيراتك (${list.length})`)
      .setDescription(list.slice(-10).map(w => `**#${w.id}** — ${w.reason}\n> <t:${Math.floor(w.at / 1000)}:R>`).join('\n\n') || 'ما عندك أي تحذيرات 👌')] });
  }

  if (v === 'top') {
    const top = Object.entries(d.totals).sort((a, b) => b[1] - a[1]).slice(0, 10);
    return i.reply({ flags: EPH, allowedMentions: { parse: [] }, embeds: [new EmbedBuilder().setColor(config.color).setTitle('🏆 توب وقت الدوام')
      .setDescription(top.map(([id, s], n) => `**${n + 1}.** <@${id}> — ${full(s)}`).join('\n') || 'لا توجد بيانات بعد')] });
  }
}

// يرجع true اذا كان التفاعل يخص لوحة الدوام
async function route(i) {
  if (await leave.route(i)) return true;
  if (i.isChatInputCommand() && i.commandName === 'duty') { await setup(i); return true; }
  if (i.isStringSelectMenu() && i.customId === 'duty_menu') { await handleMenu(i); return true; }
  return false;
}

function init(client) {
  leave.init(client);
  setInterval(async () => {          // خروج تلقائي لمن نسي
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) return;
    for (const [uid, start] of Object.entries(db.duty.sessions)) {
      if (Date.now() - start < config.maxDutyHours * 3600_000) continue;
      const u = await client.users.fetch(uid).catch(() => null);
      if (!u) { delete db.duty.sessions[uid]; save(); continue; }
      await endSession(guild, u, true);
      u.send(`⏰ تم تسجيل خروجك تلقائياً لأنك نسيت بعد ${config.maxDutyHours} ساعة. انحسب لك ${config.maxDutyHours} ساعة كحد أقصى.`).catch(() => {});
    }
  }, 5 * 60_000);
}

// بوت منفصل (اختياري) اذا حطيت DUTY_TOKEN
function startSeparate() {
  const token = process.env.DUTY_TOKEN;
  if (!token) return;
  const c = new Client({ intents: [GatewayIntentBits.Guilds] });
  c.once(Events.ClientReady, async u => {
    console.log(`✅ بوت الدوام شغال باسم ${u.user.tag}`);
    await new REST().setToken(token).put(
      config.guildId ? Routes.applicationGuildCommands(process.env.DUTY_CLIENT_ID, config.guildId) : Routes.applicationCommands(process.env.DUTY_CLIENT_ID),
      { body: [builder.toJSON()] }).catch(console.error);
    init(u);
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

module.exports = { builder, route, init, startSeparate };
