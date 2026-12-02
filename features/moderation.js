const { SlashCommandBuilder, PermissionFlagsBits: P, EmbedBuilder, MessageFlags } = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');

db.warns ??= {};
db.counters.warn ??= 0;
const EPH = MessageFlags.Ephemeral;
const user = o => o.setName('user').setDescription('العضو').setRequired(true);
const canMod = i => i.member.roles.cache.has(config.pointsRoleId) || i.memberPermissions.has(P.ModerateMembers);

const builders = [
  new SlashCommandBuilder().setName('warn').setDescription('تحذير عضو (يوصله بالخاص)')
    .setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption(user).addStringOption(o => o.setName('reason').setDescription('السبب').setRequired(true).setMaxLength(300)),
  new SlashCommandBuilder().setName('warnings').setDescription('عرض تحذيرات عضو')
    .setDefaultMemberPermissions(P.ModerateMembers).addUserOption(user),
  new SlashCommandBuilder().setName('clearwarns').setDescription('مسح تحذيرات عضو')
    .setDefaultMemberPermissions(P.ModerateMembers).addUserOption(user),
  new SlashCommandBuilder().setName('clear').setDescription('حذف رسائل من الروم')
    .setDefaultMemberPermissions(P.ManageMessages)
    .addIntegerOption(o => o.setName('amount').setDescription('العدد (1-100)').setMinValue(1).setMaxValue(100).setRequired(true)),
];

const warnsEmbed = (u, list) => new EmbedBuilder().setColor(config.color).setTitle(`⚠️ تحذيرات ${u.username} (${list.length})`)
  .setDescription(list.slice(-10).map(w => `**#${w.id}** — ${w.reason}\n> بواسطة <@${w.byId}> • <t:${Math.floor(w.at / 1000)}:R>`).join('\n\n') || 'لا يوجد تحذيرات.');

async function command(i) {
  if (!canMod(i)) return i.reply({ content: '❌ ما عندك صلاحية.', flags: EPH });
  const name = i.commandName;

  if (name === 'clear') {
    await i.deferReply({ flags: EPH });
    const del = await i.channel.bulkDelete(i.options.getInteger('amount'), true).catch(() => null);
    return i.editReply(del ? `🧹 تم حذف ${del.size} رسالة (الأقدم من 14 يوم ما تنحذف).` : '❌ تعذر الحذف.');
  }

  const u = i.options.getUser('user');
  if (name === 'warnings') return i.reply({ embeds: [warnsEmbed(u, db.warns[u.id] || [])], flags: EPH, allowedMentions: { parse: [] } });
  if (name === 'clearwarns') { delete db.warns[u.id]; save(); return i.reply({ content: `✅ تم مسح تحذيرات ${u}.`, flags: EPH, allowedMentions: { parse: [] } }); }

  // warn
  if (u.bot || u.id === i.user.id) return i.reply({ content: '❌ ما تقدر تحذر هذا الحساب.', flags: EPH });
  await i.deferReply({ flags: EPH });
  const reason = i.options.getString('reason');
  const list = (db.warns[u.id] ??= []);
  list.push({ id: ++db.counters.warn, reason, byId: i.user.id, at: Date.now() });
  save();

  const embed = new EmbedBuilder().setColor(config.color).setTitle('⚠️ تحذير')
    .setDescription(`${u} تم تحذيرك في **${i.guild.name}**`)
    .addFields({ name: 'السبب', value: reason },
      { name: 'بواسطة', value: i.member.displayName, inline: true },
      { name: 'عدد تحذيراتك', value: `${list.length}`, inline: true })
    .setFooter({ text: `كل ${config.warnTimeoutAt} تحذيرات = ميوت مؤقت` }).setTimestamp();
  const sent = await u.send({ embeds: [embed] }).then(() => true).catch(() => false);

  let timedOut = false;
  if (list.length % config.warnTimeoutAt === 0) {
    const m = await i.guild.members.fetch(u.id).catch(() => null);
    timedOut = !!(m && await m.timeout(config.warnTimeoutMs, `${config.warnTimeoutAt} تحذيرات`).then(() => true).catch(() => false));
  }
  if (config.warnLogChannelId) {
    const ch = await i.guild.channels.fetch(config.warnLogChannelId).catch(() => null);
    ch?.send({ embeds: [embed.setDescription(`${u} حذّره ${i.user}`)], allowedMentions: { parse: [] } }).catch(() => {});
  }
  return i.editReply({
    content: `✅ تم تحذير ${u} (التحذير رقم ${list.length})${sent ? '' : '\n⚠️ ما قدرت أرسل له بالخاص (الخاص مقفل).'}${timedOut ? '\n🔇 وصل الحد، تم اعطاؤه ميوت مؤقت.' : ''}`,
    allowedMentions: { parse: [] },
  });
}

async function onJoin(member) {
  if (!config.welcomeChannelId || member.user.bot) return;
  const ch = await member.guild.channels.fetch(config.welcomeChannelId).catch(() => null);
  ch?.send({
    content: `${member}`,
    embeds: [new EmbedBuilder().setColor(config.color).setTitle('👋 حياك الله!')
      .setDescription(`نورت **${member.guild.name}** يا ${member}\nانت العضو رقم **${member.guild.memberCount}**`)
      .setThumbnail(member.user.displayAvatarURL()).setTimestamp()],
  }).catch(() => {});
}

module.exports = { builders, command, onJoin };
