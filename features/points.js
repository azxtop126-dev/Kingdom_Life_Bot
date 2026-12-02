const {
  ActionRowBuilder, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  EmbedBuilder, AttachmentBuilder, MessageFlags,
} = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');
const { toEn, resolveMember } = require('../utils');
const activity = require('./activity');

const EPH = MessageFlags.Ephemeral;
const NOPING = { parse: [] };

const menuRow = () => new ActionRowBuilder().addComponents(
  new StringSelectMenuBuilder().setCustomId('pts_menu').setPlaceholder('اختر العملية المطلوبة...').addOptions(
    { label: 'اعطاء نقاط لاداري', value: 'give', emoji: { name: '➕' } },
    { label: 'كشف نقاط اداري', value: 'view', emoji: { name: '🔍' } },
    { label: 'سحب نقاط من اداري', value: 'remove', emoji: { name: '➖' } },
    { label: 'لوق عمليات الاداري', value: 'log', emoji: { name: '📜' } },
    { label: 'توب ادارة تفاعل صوتي وكتابي', value: 'top_activity', emoji: { name: '🎙️' } },
    { label: 'توب نقاط الادارة', value: 'top_points', emoji: { name: '🏆' } },
  ),
);

const input = (id, label, placeholder) => new ActionRowBuilder().addComponents(
  new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(placeholder)
    .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100));

const userInput = () => input('user', 'يوزر / ايدي الاداري', 'ايدي الاداري او اسمه');
const simpleModal = (id, title) => new ModalBuilder().setCustomId(id).setTitle(title).addComponents(userInput());
const pointsModal = type => new ModalBuilder()
  .setCustomId('pts_m_' + type).setTitle(type === 'give' ? 'اعطاء نقاط' : 'سحب نقاط')
  .addComponents(userInput(), input('reason', 'السبب', 'اكتب السبب'), input('amount', 'عدد النقاط', 'مثال: 5'));

function applyPoints({ targetId, byId, type, amount, reason }) {
  const before = db.points[targetId] || 0;
  const after = type === 'give' ? before + amount : Math.max(0, before - amount);
  db.points[targetId] = after;
  db.counters.op = (db.counters.op || 0) + 1;
  const op = { id: db.counters.op, type, targetId, byId, amount, reason, before, after, at: Date.now() };
  db.ops.push(op);
  save();
  return op;
}

async function sendPanel(i) {
  const embed = new EmbedBuilder().setColor(config.color).setTitle('⚙️ لوحة نقاط الإدارة')
    .setDescription('اختر العملية من القائمة بالأسفل.\n> هذي اللوحة مخصصة للرتبة المصرّح لها فقط.');
  await i.channel.send({ embeds: [embed], components: [menuRow()] });
  await i.reply({ content: '✅ تم إرسال اللوحة.', flags: EPH });
}

const lineFor = (o, plain) => {
  const who = plain ? o.byId : `<@${o.byId}>`;
  const time = plain ? new Date(o.at).toISOString() : `<t:${Math.floor(o.at / 1000)}:f>`;
  return `#${o.id} | ${o.type === 'give' ? '➕ اعطاء' : '➖ سحب'} ${o.amount} | بواسطة: ${who} | السبب: ${o.reason} | قبل: ${o.before} ← بعد: ${o.after} | ${time}`;
};

async function handle(i) {
  if (!i.member.roles.cache.has(config.pointsRoleId))
    return i.reply({ content: '❌ ما عندك صلاحية استخدام هذا المنيو.', flags: EPH });

  if (i.isStringSelectMenu()) {
    i.message.edit({ components: [menuRow()] }).catch(() => {}); // يرجع المنيو فاضي عشان تقدر تختار نفس الخيار
    const v = i.values[0];
    if (v === 'give' || v === 'remove') return i.showModal(pointsModal(v));
    if (v === 'view') return i.showModal(simpleModal('pts_m_view', 'كشف نقاط اداري'));
    if (v === 'log') return i.showModal(simpleModal('pts_m_log', 'لوق عمليات الاداري'));
    if (v === 'top_activity') return i.reply({ embeds: [activity.topEmbed()], flags: EPH, allowedMentions: NOPING });
    if (v === 'top_points') {
      const top = Object.entries(db.points).filter(([, p]) => p > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
      const desc = top.map(([id, p], n) => `**${n + 1}.** <@${id}> — **${p}** نقطة`).join('\n') || 'لا توجد نقاط بعد';
      return i.reply({ embeds: [new EmbedBuilder().setColor(config.color).setTitle('🏆 توب نقاط الإدارة').setDescription(desc)], flags: EPH, allowedMentions: NOPING });
    }
    return;
  }

  if (!i.isModalSubmit()) return;
  await i.deferReply({ flags: EPH });
  const target = await resolveMember(i.guild, i.fields.getTextInputValue('user'));
  if (!target) return i.editReply('❌ ما لقيت هذا العضو في السيرفر.');

  if (i.customId === 'pts_m_view') {
    const pts = db.points[target.id] || 0;
    return i.editReply({ embeds: [new EmbedBuilder().setColor(config.color).setTitle('🔍 كشف نقاط')
      .setDescription(`👤 الاداري: ${target}\n⭐ عدد النقاط: **${pts}**`)], allowedMentions: NOPING });
  }

  if (i.customId === 'pts_m_log') {
    const ops = db.ops.filter(o => o.targetId === target.id);
    if (!ops.length) return i.editReply(`ℹ️ ما فيه أي عمليات على ${target}.`);
    const lines = ops.map(o => lineFor(o, false));
    let desc = '', used = 0;
    for (let k = lines.length - 1; k >= 0; k--) {           // نبدأ من الأحدث
      if (desc.length + lines[k].length > 3500) break;
      desc = lines[k] + '\n\n' + desc; used++;
    }
    const embed = new EmbedBuilder().setColor(config.color)
      .setTitle(`📜 سجل عمليات ${target.displayName}`).setDescription(desc)
      .setFooter({ text: `إجمالي العمليات: ${ops.length} • النقاط الحالية: ${db.points[target.id] || 0}` });
    const payload = { embeds: [embed], allowedMentions: NOPING };
    if (used < lines.length) {
      payload.files = [new AttachmentBuilder(Buffer.from(ops.map(o => lineFor(o, true)).join('\n'), 'utf8'), { name: `log-${target.id}.txt` })];
      embed.setFooter({ text: `معروض آخر ${used} من ${ops.length} عملية — السجل الكامل في الملف المرفق` });
    }
    return i.editReply(payload);
  }

  // give / remove
  const type = i.customId === 'pts_m_give' ? 'give' : 'remove';
  const amount = Number(toEn(i.fields.getTextInputValue('amount')).trim());
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000)
    return i.editReply('❌ عدد النقاط لازم يكون رقم صحيح أكبر من صفر.');
  const reason = i.fields.getTextInputValue('reason').slice(0, 200);
  const op = applyPoints({ targetId: target.id, byId: i.user.id, type, amount, reason });

  const embed = new EmbedBuilder().setColor(type === 'give' ? 0x8b5cf6 : 0x99aab5)
    .setTitle(type === 'give' ? '➕ تم إعطاء نقاط' : '➖ تم سحب نقاط')
    .addFields(
      { name: 'الاداري', value: `${target}`, inline: true },
      { name: 'بواسطة', value: `${i.user}`, inline: true },
      { name: 'العدد', value: `${amount}`, inline: true },
      { name: 'قبل', value: `${op.before}`, inline: true },
      { name: 'بعد', value: `${op.after}`, inline: true },
      { name: 'السبب', value: reason },
    ).setTimestamp();
  if (config.pointsLogChannelId) {
    const ch = await i.guild.channels.fetch(config.pointsLogChannelId).catch(() => null);
    ch?.send({ embeds: [embed], allowedMentions: NOPING }).catch(() => {});
  }
  return i.editReply({ embeds: [embed], allowedMentions: NOPING });
}

module.exports = { sendPanel, handle, applyPoints };
