const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder,
  TextInputStyle, PermissionFlagsBits, MessageFlags,
} = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');
const { toEn } = require('../utils');

db.leaves ??= {};
db.counters.leave ??= 0;

const EPH = MessageFlags.Ephemeral;
const NOPING = { parse: [] };
const GRAY = 0x99aab5;
const isAdmin = m => m.permissions.has(PermissionFlagsBits.Administrator);
const canDecide = m => isAdmin(m) || m.roles.cache.has(config.pointsRoleId);
const dm = (user, payload) => user.send(payload).then(() => true).catch(() => false);
const T = ts => `<t:${Math.floor(ts / 1000)}:f>`;

const inp = (id, label, ph, style = TextInputStyle.Short) => new ActionRowBuilder().addComponents(
  new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(ph).setStyle(style).setRequired(true).setMaxLength(style === TextInputStyle.Paragraph ? 500 : 100));

const modal = () => new ModalBuilder().setCustomId('leave_req').setTitle('طلب اجازة').addComponents(
  inp('user', 'يوزرك في ديسكورد', 'اكتب يوزرك'),
  inp('rank', 'رتبتك', 'مثال: مشرف'),
  inp('days', 'كم يوم؟', 'مثال: 3'),
  inp('reason', 'السبب', 'اكتب سبب الاجازة', TextInputStyle.Paragraph));

const btn = (id, label, style, emoji) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setEmoji(emoji);

function withStatus(embed, text, color) {
  const e = EmbedBuilder.from(embed);
  const fields = (e.data.fields || []).filter(f => f.name !== 'الحالة');
  return e.setFields(...fields, { name: 'الحالة', value: text }).setColor(color);
}

async function updateStatus(guild, l, text) {
  try {
    const ch = await guild.channels.fetch(l.channelId);
    const msg = await ch.messages.fetch(l.messageId);
    await msg.edit({ embeds: [withStatus(msg.embeds[0], text, config.color)], components: [] });
  } catch { /* الرسالة انحذفت */ }
}

async function applyLeave(guild, member) {
  const leaveRole = guild.roles.cache.get(config.leaveRoleId);
  if (!leaveRole) throw new Error('رتبة الاجازة غير موجودة');
  const me = await guild.members.fetchMe();
  const top = me.roles.highest.position;
  const keep = [], removed = [];
  for (const r of member.roles.cache.values()) {
    if (r.id === guild.id || r.id === leaveRole.id) continue;
    (r.managed || r.position >= top ? keep : removed).push(r.id);
  }
  await member.roles.set([...keep, leaveRole.id], 'بداية اجازة');
  return removed;
}

async function restore(guild, l, reason) {
  const member = await guild.members.fetch(l.userId).catch(() => null);
  if (!member) return;
  const ids = new Set([...member.roles.cache.keys()].filter(id => id !== guild.id && id !== config.leaveRoleId));
  for (const r of l.removedRoles || []) if (guild.roles.cache.has(r)) ids.add(r);
  await member.roles.set([...ids], reason);
}

// ---------- ارسال الطلب ----------
async function submit(i) {
  await i.deferReply({ flags: EPH });
  const typed = toEn(i.fields.getTextInputValue('user')).trim().replace(/^@/, '').toLowerCase();
  const mine = [i.user.id, i.user.username, i.member.displayName, i.user.tag].map(x => String(x).toLowerCase());
  if (!mine.includes(typed) && !typed.includes(i.user.id))
    return i.editReply('❌ لازم تكتب يوزرك انت (او ايديك).');
  const days = Number(toEn(i.fields.getTextInputValue('days')).replace(/[^\d]/g, ''));
  if (!Number.isInteger(days) || days < 1 || days > config.maxLeaveDays)
    return i.editReply(`❌ عدد الايام لازم يكون بين 1 و ${config.maxLeaveDays}.`);
  if (Object.values(db.leaves).some(l => l.userId === i.user.id && ['pending', 'active'].includes(l.status)))
    return i.editReply('❌ عندك طلب اجازة قيد المراجعة او اجازة فعّالة حالياً.');
  const ch = config.leaveChannelId && await i.guild.channels.fetch(config.leaveChannelId).catch(() => null);
  if (!ch) return i.editReply('❌ روم الاجازات غير محدد، كلّم الادارة العليا.');

  const rank = i.fields.getTextInputValue('rank'), reason = i.fields.getTextInputValue('reason');
  const id = ++db.counters.leave;
  const embed = new EmbedBuilder().setColor(config.color).setTitle(`🏖️ طلب اجازة #${id}`)
    .setThumbnail(i.user.displayAvatarURL())
    .addFields(
      { name: 'الاداري', value: `${i.user}`, inline: true },
      { name: 'الرتبة', value: rank, inline: true },
      { name: 'المدة', value: `${days} يوم`, inline: true },
      { name: 'السبب', value: reason },
      { name: 'الحالة', value: '⏳ قيد المراجعة' })
    .setTimestamp();
  const msg = await ch.send({
    content: `<@&${config.pointsRoleId}>`, embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      btn(`leave_accept:${id}`, 'قبول', ButtonStyle.Primary, '✅'),
      btn(`leave_reject:${id}`, 'رفض', ButtonStyle.Secondary, '✖️'))],
    allowedMentions: { roles: [config.pointsRoleId] },
  });
  db.leaves[id] = { id, userId: i.user.id, rank, days, reason, status: 'pending',
    channelId: ch.id, messageId: msg.id, createdAt: Date.now(), removedRoles: [] };
  save();
  return i.editReply('✅ تم إرسال طلب اجازتك للإدارة، بيوصلك رد بالخاص.');
}

// ---------- قبول / رفض ----------
async function decide(i, accept) {
  const l = db.leaves[i.customId.split(':')[1]];
  if (!l || l.status !== 'pending') return i.reply({ content: '⚠️ هذا الطلب تم البت فيه مسبقاً.', flags: EPH });
  if (!canDecide(i.member)) return i.reply({ content: '❌ ما عندك صلاحية.', flags: EPH });
  await i.deferUpdate();
  const user = await i.client.users.fetch(l.userId).catch(() => null);

  if (!accept) {
    l.status = 'rejected'; l.decidedBy = i.user.id; save();
    await i.editReply({ embeds: [withStatus(i.message.embeds[0], `✖️ مرفوضة بواسطة ${i.user}`, GRAY)], components: [], allowedMentions: NOPING });
    const sent = user && await dm(user, { embeds: [new EmbedBuilder().setColor(GRAY).setTitle('✖️ تم رفض طلب اجازتك')
      .addFields({ name: 'المدة المطلوبة', value: `${l.days} يوم`, inline: true }, { name: 'بواسطة', value: `${i.user}`, inline: true })
      .setTimestamp()] });
    if (!sent) await i.followUp({ content: '⚠️ ما قدرت أرسل له بالخاص (الخاص مقفل).', flags: EPH });
    return;
  }

  const member = await i.guild.members.fetch(l.userId).catch(() => null);
  if (!member) return i.followUp({ content: '❌ الاداري مو موجود في السيرفر.', flags: EPH });
  let removed;
  try { removed = await applyLeave(i.guild, member); }
  catch (e) {
    console.error(e);
    return i.followUp({ content: '❌ تعذر تعديل الرتب. تأكد ان رتبة البوت اعلى من رتبة الاداري ورتبة الاجازة وعنده Manage Roles.', flags: EPH });
  }
  const now = Date.now();
  Object.assign(l, { status: 'active', decidedBy: i.user.id, startAt: now, endAt: now + l.days * 86400000, removedRoles: removed });
  // اذا كان مسجل دخول: نقفل جلسته
  const s = db.duty?.sessions?.[l.userId];
  if (s) { db.duty.totals[l.userId] = (db.duty.totals[l.userId] || 0) + (now - s) / 1000; delete db.duty.sessions[l.userId]; }
  save();

  await i.editReply({ embeds: [withStatus(i.message.embeds[0], `✅ مقبولة بواسطة ${i.user} — تنتهي ${T(l.endAt)}`, config.color)], components: [], allowedMentions: NOPING });
  const sent = user && await dm(user, {
    embeds: [new EmbedBuilder().setColor(config.color).setTitle('✅ تم قبول طلب اجازتك')
      .setDescription('اذا تبي تلغي اجازتك اضغط الزر بالاسفل.')
      .addFields({ name: 'المدة', value: `${l.days} يوم`, inline: true },
        { name: 'تنتهي', value: T(l.endAt), inline: true },
        { name: 'بواسطة', value: `${i.user}`, inline: true }).setTimestamp()],
    components: [new ActionRowBuilder().addComponents(btn(`leave_cancel:${l.id}`, 'الغاء الاجازة', ButtonStyle.Primary, '🔙'))],
  });
  if (!sent) await i.followUp({ content: '⚠️ انقبلت لكن ما قدرت أرسل له بالخاص (الخاص مقفل).', flags: EPH });
}

// ---------- الغاء الاجازة (من الخاص) ----------
async function cancel(i) {
  const l = db.leaves[i.customId.split(':')[1]];
  if (!l || l.userId !== i.user.id) return i.reply('❌ هذا الزر مو لك.');
  if (l.status !== 'active') return i.reply('⚠️ هذي الاجازة مو فعّالة.');
  const guild = i.client.guilds.cache.get(config.guildId);
  await i.deferUpdate();
  try { if (!guild) throw new Error('GUILD_ID غير محدد'); await restore(guild, l, 'الغاء الاجازة'); }
  catch (e) { console.error(e); return i.followUp('❌ تعذر ارجاع رتبك، كلّم الادارة.'); }
  l.status = 'cancelled'; l.endedAt = Date.now(); save();
  await i.editReply({ embeds: [new EmbedBuilder().setColor(config.color).setTitle('🔙 تم الغاء اجازتك')
    .setDescription('رجعت لك رتبك وانشالت رتبة الاجازة. حياك الله 🤍')], components: [] });
  updateStatus(guild, l, `🔙 ألغاها الاداري بنفسه ${T(l.endedAt)}`);
}

async function route(i) {
  if (i.isModalSubmit() && i.customId === 'leave_req') { await submit(i); return true; }
  if (i.isButton()) {
    if (i.customId.startsWith('leave_accept:')) { await decide(i, true); return true; }
    if (i.customId.startsWith('leave_reject:')) { await decide(i, false); return true; }
    if (i.customId.startsWith('leave_cancel:')) { await cancel(i); return true; }
  }
  return false;
}

// رجوع تلقائي عند انتهاء المدة
function init(client) {
  setInterval(async () => {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) return;
    for (const l of Object.values(db.leaves)) {
      if (l.status !== 'active' || l.endAt > Date.now()) continue;
      try {
        await restore(guild, l, 'انتهاء الاجازة');
        l.status = 'ended'; l.endedAt = Date.now(); save();
        updateStatus(guild, l, `⌛ انتهت ${T(l.endedAt)}`);
        const u = await client.users.fetch(l.userId).catch(() => null);
        if (u) dm(u, { embeds: [new EmbedBuilder().setColor(config.color).setTitle('⌛ انتهت اجازتك')
          .setDescription('رجعت لك رتبك تلقائياً. نورتنا من جديد 🤍')] });
      } catch (e) { console.error('leave expiry error', e.message); }
    }
  }, 60_000);
}

module.exports = { modal, route, init };
