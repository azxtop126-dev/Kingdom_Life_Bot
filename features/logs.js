const { EmbedBuilder } = require('discord.js');
const config = require('../config');
const { log } = require('./logger');

const E = (title, desc) => new EmbedBuilder().setColor(config.color).setTitle(title).setDescription(desc).setTimestamp();
const cut = (s, n = 900) => (s && s.length > n ? s.slice(0, n) + '…' : s || '—');

const onDelete = m => {
  if (!m.guild || m.author?.bot || m.partial) return;
  log(m.guild, 'logs', E('🗑️ رسالة محذوفة', `**العضو:** ${m.author} \n**الروم:** ${m.channel}\n**المحتوى:** ${cut(m.content)}${m.attachments?.size ? `\n📎 ${m.attachments.size} مرفق` : ''}`));
};
const onEdit = (o, n) => {
  if (!n.guild || n.author?.bot || o.partial || o.content === n.content) return;
  log(n.guild, 'logs', E('✏️ رسالة معدّلة', `**العضو:** ${n.author} • ${n.channel} • [الرابط](${n.url})\n**قبل:** ${cut(o.content, 450)}\n**بعد:** ${cut(n.content, 450)}`));
};
const onJoin = m => log(m.guild, 'logs', E('📥 دخول عضو', `${m} (${m.user.tag})\nعمر الحساب: <t:${Math.floor(m.user.createdTimestamp / 1000)}:R>`));
const onLeave = m => log(m.guild, 'logs', E('📤 خروج عضو', `${m.user.tag} (${m.id})`));
const onMemberUpdate = (o, n) => {
  const lines = [];
  if (o.nickname !== n.nickname) lines.push(`**اللقب:** ${o.nickname || '—'} ← ${n.nickname || '—'}`);
  const add = n.roles.cache.filter(r => !o.roles.cache.has(r.id)), rem = o.roles.cache.filter(r => !n.roles.cache.has(r.id));
  if (add.size) lines.push(`**رتب انضافت:** ${add.map(r => r.name).join('، ')}`);
  if (rem.size) lines.push(`**رتب انسحبت:** ${rem.map(r => r.name).join('، ')}`);
  if (lines.length) log(n.guild, 'logs', E('👤 تحديث عضو', `${n}\n${lines.join('\n')}`));
};
const onVoice = (o, n) => {
  if (o.channelId === n.channelId || !(n.member || o.member)) return;
  const m = n.member || o.member;
  const t = !o.channelId ? `🔊 دخل ${n.channel}` : !n.channelId ? `🔇 خرج من ${o.channel}` : `🔀 انتقل ${o.channel} ← ${n.channel}`;
  log(m.guild, 'logs', E('🎙️ صوت', `${m} ${t}`));
};
const onBan = (ban, add) => log(ban.guild, 'logs', E(add ? '🔨 حظر' : '♻️ فك حظر', `${ban.user.tag} (${ban.user.id})${add && ban.reason ? `\nالسبب: ${ban.reason}` : ''}`));
const onChan = (ch, add) => ch.guild && log(ch.guild, 'logs', E(add ? '📁 انشاء روم' : '🗑️ حذف روم', `${ch.name} (${ch.id})`));
const onRole = (r, add) => log(r.guild, 'logs', E(add ? '🏷️ انشاء رتبة' : '🗑️ حذف رتبة', `${r.name} (${r.id})`));

module.exports = { onDelete, onEdit, onJoin, onLeave, onMemberUpdate, onVoice, onBan, onChan, onRole };
