const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  SlashCommandBuilder, PermissionFlagsBits: P, MessageFlags,
} = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');
const { toEn, parseDuration } = require('../utils');
const { isTrusted } = require('./trust');

db.giveaways ??= {};
db.settings.giveawayManagers ??= [];
const EPH = MessageFlags.Ephemeral;
const GRAY = 0x99aab5;
const pendingOpts = new Map();

const canHost = m => m.roles.cache.has(config.giveawayRoleId) || db.settings.giveawayManagers.includes(m.id);
const canManageList = m => m.permissions.has(P.Administrator) || m.roles.cache.has(config.pointsRoleId) || isTrusted(m.guild, m.id);

const builder = new SlashCommandBuilder().setName('giveaway').setDescription('نظام القيف اواي')
  .addSubcommand(s => s.setName('start').setDescription('بدء قيف اواي جديد')
    .addRoleOption(o => o.setName('role').setDescription('رتبة مطلوبة للمشاركة (اختياري)')))
  .addSubcommand(s => s.setName('end').setDescription('انهاء قيف اواي الان').addStringOption(o => o.setName('message_id').setDescription('ايدي رسالة القيف اواي').setRequired(true)))
  .addSubcommand(s => s.setName('reroll').setDescription('اختيار فائزين جدد').addStringOption(o => o.setName('message_id').setDescription('ايدي رسالة القيف اواي').setRequired(true)))
  .addSubcommand(s => s.setName('cancel').setDescription('الغاء قيف اواي').addStringOption(o => o.setName('message_id').setDescription('ايدي رسالة القيف اواي').setRequired(true)))
  .addSubcommand(s => s.setName('list').setDescription('القيف اوايات الشغالة'))
  .addSubcommandGroup(g => g.setName('managers').setDescription('مسؤولي القيف اواي')
    .addSubcommand(s => s.setName('add').setDescription('اضافة مسؤول').addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand(s => s.setName('remove').setDescription('ازالة مسؤول').addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand(s => s.setName('list').setDescription('عرض المسؤولين')));

const row = (gw, disabled = false) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('gw_join').setLabel(`دخول السحب (${gw.entrants.length})`).setStyle(ButtonStyle.Primary).setEmoji('🎉').setDisabled(disabled));

const embedFor = (gw, ended = false) => {
  const e = new EmbedBuilder().setColor(ended ? GRAY : config.color).setTitle(`🎉 ${gw.title}`)
    .setDescription([gw.desc || '',
      ended ? '**انتهى السحب**' : `⏳ ينتهي: <t:${Math.floor(gw.endAt / 1000)}:R> (<t:${Math.floor(gw.endAt / 1000)}:f>)`,
      `🏆 عدد الفائزين: **${gw.winners}**`, `👤 بواسطة: <@${gw.hostId}>`,
      gw.requiredRole ? `🔑 مطلوب رتبة: <@&${gw.requiredRole}>` : '',
      ended ? `🎊 الفائزين: ${gw.winnerIds.length ? gw.winnerIds.map(id => `<@${id}>`).join(' ') : 'لا يوجد مشاركين'}` : 'اضغط الزر بالاسفل للمشاركة!']
      .filter(Boolean).join('\n'))
    .setFooter({ text: `${gw.entrants.length} مشارك` });
  if (gw.image) e.setImage(gw.image);
  return e;
};

const inp = (id, label, ph, style = TextInputStyle.Short, req = true, max = 100) => new ActionRowBuilder().addComponents(
  new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(ph).setStyle(style).setRequired(req).setMaxLength(max));

async function pickWinners(guild, gw, exclude = []) {
  const pool = gw.entrants.filter(id => !exclude.includes(id));
  for (let k = pool.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [pool[k], pool[j]] = [pool[j], pool[k]]; }
  const winners = [];
  for (const id of pool) {
    if (winners.length >= gw.winners) break;
    const m = await guild.members.fetch(id).catch(() => null);
    if (m && (!gw.requiredRole || m.roles.cache.has(gw.requiredRole))) winners.push(id);
  }
  return winners;
}

async function finish(client, gw, { reroll = false } = {}) {
  if (gw.ended && !reroll) return;
  const guild = client.guilds.cache.get(gw.guildId);
  const ch = guild && await guild.channels.fetch(gw.channelId).catch(() => null);
  if (!ch) { gw.ended = true; save(); return; }
  const winners = await pickWinners(guild, gw, reroll ? gw.winnerIds : []);
  gw.ended = true; gw.winnerIds = reroll ? winners : winners; save();
  const msg = await ch.messages.fetch(gw.messageId).catch(() => null);
  await msg?.edit({ embeds: [embedFor(gw, true)], components: [row(gw, true)] }).catch(() => {});
  await ch.send({
    content: winners.length ? `🎉 مبروك ${winners.map(id => `<@${id}>`).join(' ')} فزتم بـ **${gw.title}**!` : `😔 انتهى **${gw.title}** بدون فائزين (ما فيه مشاركين).`,
    allowedMentions: { users: winners }, reply: msg ? { messageReference: msg.id, failIfNotExists: false } : undefined,
  }).catch(() => {});
  for (const id of winners) {
    const u = await client.users.fetch(id).catch(() => null);
    u?.send({ embeds: [new EmbedBuilder().setColor(config.color).setTitle('🎉 مبروك فزت!').setDescription(`فزت بـ **${gw.title}** في **${guild.name}**\n${msg?.url || ''}`)] }).catch(() => {});
  }
}

async function command(i) {
  const sub = i.options.getSubcommand(), group = i.options.getSubcommandGroup(false);
  if (group === 'managers') {
    if (!canManageList(i.member)) return i.reply({ content: '❌ تعديل المسؤولين للادارة العليا فقط.', flags: EPH });
    const list = db.settings.giveawayManagers;
    if (sub === 'list') return i.reply({ content: `🎁 الرتبة المسموحة: <@&${config.giveawayRoleId}>\n👤 مسؤولين اضافيين:\n${list.map(id => `<@${id}>`).join('\n') || '—'}`, flags: EPH, allowedMentions: { parse: [] } });
    const u = i.options.getUser('user');
    if (sub === 'add' && !list.includes(u.id)) list.push(u.id);
    if (sub === 'remove') db.settings.giveawayManagers = list.filter(x => x !== u.id);
    save();
    return i.reply({ content: `✅ تم (${sub}) ${u}`, flags: EPH, allowedMentions: { parse: [] } });
  }
  if (!canHost(i.member)) return i.reply({ content: '❌ ما عندك صلاحية استخدام القيف اواي.', flags: EPH });

  if (sub === 'start') {
    pendingOpts.set(i.user.id, { role: i.options.getRole('role')?.id || null });
    return i.showModal(new ModalBuilder().setCustomId('gw_modal').setTitle('قيف اواي جديد').addComponents(
      inp('title', 'العنوان (الجائزة)', 'مثال: نيترو / 100 الف كاش'),
      inp('winners', 'كم شخص يفوز؟', 'مثال: 1'),
      inp('duration', 'المدة', 'مثال: 1d او 2h او 30m او 1d12h'),
      inp('desc', 'وصف (اختياري)', 'تفاصيل او شروط', TextInputStyle.Paragraph, false, 500),
      inp('image', 'رابط صورة (اختياري)', 'https://...', TextInputStyle.Short, false, 300)));
  }
  if (sub === 'list') {
    const act = Object.values(db.giveaways).filter(g => !g.ended && g.guildId === i.guild.id);
    return i.reply({ content: act.map(g => `• **${g.title}** — ينتهي <t:${Math.floor(g.endAt / 1000)}:R> — \`${g.messageId}\``).join('\n') || 'ما فيه قيف اوايات شغالة.', flags: EPH });
  }
  const gw = db.giveaways[i.options.getString('message_id')];
  if (!gw || gw.guildId !== i.guild.id) return i.reply({ content: '❌ ما لقيت قيف اواي بهذا الايدي.', flags: EPH });
  await i.deferReply({ flags: EPH });
  if (sub === 'end') { if (gw.ended) return i.editReply('⚠️ منتهي اصلاً.'); await finish(i.client, gw); return i.editReply('✅ تم الانهاء.'); }
  if (sub === 'reroll') { if (!gw.ended) return i.editReply('⚠️ لسه ما انتهى.'); await finish(i.client, gw, { reroll: true }); return i.editReply('✅ تم اختيار فائزين جدد.'); }
  if (sub === 'cancel') {
    gw.ended = true; gw.winnerIds = []; save();
    const ch = await i.guild.channels.fetch(gw.channelId).catch(() => null);
    const msg = await ch?.messages.fetch(gw.messageId).catch(() => null);
    await msg?.edit({ embeds: [embedFor(gw, true).setDescription(`❌ تم الغاء هذا القيف اواي.`)], components: [row(gw, true)] }).catch(() => {});
    return i.editReply('✅ تم الالغاء.');
  }
}

async function modal(i) {
  const opts = pendingOpts.get(i.user.id) || {};
  pendingOpts.delete(i.user.id);
  const winners = Number(toEn(i.fields.getTextInputValue('winners')).replace(/[^\d]/g, ''));
  const ms = parseDuration(i.fields.getTextInputValue('duration'));
  if (!Number.isInteger(winners) || winners < 1 || winners > 20) return i.reply({ content: '❌ عدد الفائزين من 1 الى 20.', flags: EPH });
  if (!ms || ms < 60_000 || ms > 60 * 86_400_000) return i.reply({ content: '❌ المدة غير صحيحة (من دقيقة الى 60 يوم). مثال: 1d او 2h30m', flags: EPH });
  const img = i.fields.getTextInputValue('image').trim();
  const gw = { guildId: i.guild.id, channelId: i.channelId, hostId: i.user.id, title: i.fields.getTextInputValue('title'),
    desc: i.fields.getTextInputValue('desc'), image: /^https?:\/\//i.test(img) ? img : null, winners, endAt: Date.now() + ms,
    requiredRole: opts.role || null, entrants: [], ended: false, winnerIds: [] };
  await i.deferReply({ flags: EPH });
  const msg = await i.channel.send({ embeds: [embedFor(gw)], components: [row(gw)] });
  gw.messageId = msg.id; db.giveaways[msg.id] = gw; save();
  return i.editReply('✅ انطلق القيف اواي!');
}

async function join(i) {
  const gw = db.giveaways[i.message.id];
  if (!gw || gw.ended) return i.reply({ content: '⚠️ هذا القيف اواي انتهى.', flags: EPH });
  if (gw.requiredRole && !i.member.roles.cache.has(gw.requiredRole))
    return i.reply({ content: `❌ لازم تكون معك رتبة <@&${gw.requiredRole}> للمشاركة.`, flags: EPH, allowedMentions: { parse: [] } });
  const left = gw.entrants.includes(i.user.id);
  gw.entrants = left ? gw.entrants.filter(x => x !== i.user.id) : [...gw.entrants, i.user.id];
  save();
  await i.update({ embeds: [embedFor(gw)], components: [row(gw)] });
  i.followUp({ content: left ? '↩️ انسحبت من السحب.' : '✅ تم تسجيلك في السحب، حظ موفق!', flags: EPH }).catch(() => {});
}

async function route(i) {
  if (i.isChatInputCommand() && i.commandName === 'giveaway') { await command(i); return true; }
  if (i.isModalSubmit() && i.customId === 'gw_modal') { await modal(i); return true; }
  if (i.isButton() && i.customId === 'gw_join') { await join(i); return true; }
  return false;
}

function init(client) {
  setInterval(async () => {
    for (const gw of Object.values(db.giveaways)) {
      if (!gw.ended && gw.endAt <= Date.now()) await finish(client, gw).catch(e => console.error('giveaway', e.message));
    }
  }, 10_000);
}

module.exports = { builders: [builder], route, init };
