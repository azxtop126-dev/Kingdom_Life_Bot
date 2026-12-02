const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder,
  TextInputBuilder, TextInputStyle, EmbedBuilder, ChannelType, PermissionFlagsBits: P, MessageFlags,
} = require('discord.js');
const transcripts = require('discord-html-transcripts');
const config = require('../config');
const { data: db, save } = require('../db');
const { resolveMember } = require('../utils');
const points = require('./points');

const EPH = MessageFlags.Ephemeral;
const NOPING = { parse: [] };
const locks = new Set();
const pad = n => String(n).padStart(4, '0');
const findByChannel = id => Object.values(db.tickets).find(t => t.channelId === id && t.status !== 'deleted');
const openOf = uid => Object.values(db.tickets).find(t => t.userId === uid && t.status === 'open');
const deny = (i, content) => i.reply({ content, flags: EPH });
const isAdmin = m => m.permissions.has(P.Administrator);
const canManage = (m, t) => isAdmin(m) || (m.roles.cache.has(t.roleId) && (!t.claimedBy || t.claimedBy === m.id));
const USER_PERMS = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true };

const btn = (id, label, style, emoji) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setEmoji(emoji);
const typeMenu = () => new ActionRowBuilder().addComponents(
  new StringSelectMenuBuilder().setCustomId('tk_open').setPlaceholder('اختر نوع التيكت...')
    .addOptions(Object.entries(config.types).map(([value, t]) => ({ label: t.label, value, emoji: { name: t.emoji } }))));
const field = (id, label, style, required = true) => new ActionRowBuilder().addComponents(
  new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required));

// ---------- /ticket setup ----------
const setupModal = i => i.showModal(new ModalBuilder().setCustomId('tk_setup').setTitle('اعداد لوحة التيكت').addComponents(
  field('title', 'عنوان الايمبد', TextInputStyle.Short),
  field('desc', 'رسالة الايمبد', TextInputStyle.Paragraph),
  field('image', 'رابط الصورة (اختياري)', TextInputStyle.Short, false)));

async function ensureCategory(guild, type) {
  const saved = db.settings.categories?.[type];
  let cat = saved && guild.channels.cache.get(saved);
  if (cat) return cat;
  cat = await guild.channels.create({
    name: config.types[type].category, type: ChannelType.GuildCategory,
    permissionOverwrites: [{ id: guild.id, deny: [P.ViewChannel] }],
  });
  (db.settings.categories ??= {})[type] = cat.id;
  save();
  return cat;
}

async function setupSubmit(i) {
  if (!isAdmin(i.member)) return deny(i, '❌ للادارة العليا فقط.');
  await i.deferReply({ flags: EPH });
  const embed = new EmbedBuilder().setColor(config.color)
    .setTitle(i.fields.getTextInputValue('title')).setDescription(i.fields.getTextInputValue('desc'));
  const img = i.fields.getTextInputValue('image').trim();
  if (/^https?:\/\//i.test(img)) embed.setImage(img);
  await i.channel.send({ embeds: [embed], components: [typeMenu()] });
  for (const k of Object.keys(config.types)) await ensureCategory(i.guild, k);
  await i.editReply('✅ تم إرسال لوحة التيكت وتجهيز الكاتيغوري.');
}

// ---------- فتح تيكت ----------
async function openTicket(i) {
  i.message.edit({ components: [typeMenu()] }).catch(() => {}); // يرجع المنيو فاضي
  await i.deferReply({ flags: EPH });
  if (locks.has(i.user.id) || openOf(i.user.id))
    return i.editReply('لايمكنك فتح تيكت اخر يلزم اغلاق التيكت اللذي لديك');
  locks.add(i.user.id);
  try {
    const type = i.values[0], cfg = config.types[type];
    const cat = await ensureCategory(i.guild, type);
    const num = ++db.counters.ticket;
    const ch = await i.guild.channels.create({
      name: `${pad(num)}-${i.user.username}`.slice(0, 100),
      type: ChannelType.GuildText, parent: cat.id, topic: `تيكت ${cfg.label} — ${i.user.tag} (${i.user.id})`,
      permissionOverwrites: [
        { id: i.guild.id, deny: [P.ViewChannel] },
        { id: i.user.id, allow: Object.keys(USER_PERMS).map(k => P[k]) },
        { id: cfg.roleId, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks] },
        { id: i.client.user.id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.ManageChannels, P.EmbedLinks, P.AttachFiles] },
      ],
    });
    db.tickets[num] = { number: num, userId: i.user.id, channelId: ch.id, type, roleId: cfg.roleId,
      status: 'open', claimedBy: null, added: [], createdAt: Date.now(), pointGiven: false };
    save();
    const embed = new EmbedBuilder().setColor(config.color)
      .setDescription(`<@&${cfg.roleId}> اهلا وسهلا بك يرجى انتظار الاداري لياتي ليستلم التيكت . شكرا لك`);
    await ch.send({
      content: `<@&${cfg.roleId}> ${i.user}`, embeds: [embed],
      components: [new ActionRowBuilder().addComponents(
        btn('tk_claim', 'استلام', ButtonStyle.Primary, '🙋'),
        btn('tk_options', 'خيارات اخرى', ButtonStyle.Secondary, '⚙️'))],
      allowedMentions: { roles: [cfg.roleId], users: [i.user.id] },
    });
    await i.editReply(`✅ تم فتح تيكتك: ${ch}`);
  } finally { locks.delete(i.user.id); }
}

// ---------- الاستلام ----------
const claimMsg = uid => ({
  content: '',
  embeds: [new EmbedBuilder().setColor(0x8b5cf6)
    .setDescription(`لقد استلم <@${uid}> التيكت.\nفي حال تريد استلام التيكت او تلغي استلام التيكت اضغط الزر.`)],
  components: [new ActionRowBuilder().addComponents(
    btn('tk_claim', 'استلام التيكت', ButtonStyle.Primary, '🙋'),
    btn('tk_unclaim', 'الغاء الاستلام', ButtonStyle.Secondary, '↩️'))],
});

async function claim(i, t) {
  if (t.status !== 'open') return deny(i, '❌ التيكت مغلق.');
  if (!i.member.roles.cache.has(t.roleId)) return deny(i, 'عذرا لايمكنك استلام التيكت ليس لديك الرتبه الملزمة');
  if (t.claimedBy === i.user.id) return deny(i, 'انت مستلم التيكت بالفعل.');
  if (t.claimedBy) {
    return i.reply({
      content: `<@${t.claimedBy}> ${i.user} يريد استلام التيكت، هل تريد تسليمه؟`,
      components: [new ActionRowBuilder().addComponents(
        btn(`tk_hand_yes:${i.user.id}`, 'اي', ButtonStyle.Primary, '✅'),
        btn(`tk_hand_no:${i.user.id}`, 'لا', ButtonStyle.Secondary, '❌'))],
      allowedMentions: { users: [t.claimedBy] },
    });
  }
  t.claimedBy = i.user.id; save();
  return i.reply(claimMsg(i.user.id));
}

async function handover(i, t) {
  const [kind, reqId] = i.customId.split(':');
  if (t.claimedBy !== i.user.id && !isAdmin(i.member)) return deny(i, '❌ فقط الاداري المستلم يقدر يرد على الطلب.');
  if (kind === 'tk_hand_yes') {
    t.claimedBy = reqId; save();
    return i.update(claimMsg(reqId));
  }
  return i.update({ content: `❌ <@${i.user.id}> رفض تسليم التيكت إلى <@${reqId}>.`, components: [], allowedMentions: NOPING });
}

async function unclaim(i, t) {
  if (!t.claimedBy) return deny(i, 'ما فيه أحد مستلم التيكت.');
  if (t.claimedBy !== i.user.id && !isAdmin(i.member)) return deny(i, '❌ فقط المستلم يقدر يلغي الاستلام.');
  const old = t.claimedBy; t.claimedBy = null; save();
  return i.update({
    content: '',
    embeds: [new EmbedBuilder().setColor(0x99aab5)
      .setDescription(`تم إلغاء استلام التيكت من <@${old}>.\nيقدر أي إداري يستلمه الحين.`)],
    components: [new ActionRowBuilder().addComponents(btn('tk_claim', 'استلام التيكت', ButtonStyle.Primary, '🙋'))],
  });
}

// ---------- الخيارات ----------
async function options(i, t) {
  if (t.status !== 'open') return deny(i, '❌ التيكت مغلق.');
  if (!canManage(i.member, t))
    return deny(i, i.member.roles.cache.has(t.roleId) ? '❌ فقط الاداري اللي استلم التيكت يقدر يستخدم الخيارات.' : '❌ ما عندك صلاحية استخدام الخيارات.');
  return i.reply({
    content: 'اختر الخيار:', flags: EPH,
    components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('tk_opt_menu')
      .setPlaceholder('خيارات التيكت...').addOptions(
        { label: 'الغاء (اغلاق) التيكت', value: 'close', emoji: { name: '🔒' } },
        { label: 'اضافة شخص الى التيكت', value: 'add', emoji: { name: '➕' } },
        { label: 'ازالة شخص من التيكت', value: 'remove', emoji: { name: '➖' } },
        { label: 'تذكير العضو', value: 'remind', emoji: { name: '🔔' } },
        { label: 'نسخة من المحادثة', value: 'transcript', emoji: { name: '📄' } }))],
  });
}

const makeTranscript = ch => transcripts.createTranscript(ch, {
  limit: -1, returnType: 'attachment', filename: `ticket-${ch.name}.html`, saveImages: true, poweredBy: false,
}).catch(e => { console.error('transcript error', e); return null; });

async function optMenu(i, t) {
  if (t.status !== 'open' || !canManage(i.member, t)) return deny(i, '❌ ما تقدر تستخدم هذا الخيار.');
  const v = i.values[0];
  if (v === 'add' || v === 'remove') {
    return i.showModal(new ModalBuilder().setCustomId('tk_member:' + v)
      .setTitle(v === 'add' ? 'اضافة شخص للتيكت' : 'ازالة شخص من التيكت')
      .addComponents(field('user', 'ايدي العضو', TextInputStyle.Short)));
  }
  if (v === 'remind') {
    await i.channel.send({ content: `<@${t.userId}> 🔔 تذكير: الاداري ${i.user} بانتظار ردك على التيكت.`, allowedMentions: { users: [t.userId] } });
    return i.update({ content: '✅ تم تذكير العضو.', components: [] });
  }
  if (v === 'transcript') {
    await i.deferReply({ flags: EPH });
    const file = await makeTranscript(i.channel);
    return i.editReply(file ? { files: [file] } : '❌ تعذر إنشاء النسخة.');
  }
  if (v === 'close') {
    await i.deferUpdate();
    await closeTicket(i, t);
    return i.editReply({ content: '✅ تم إغلاق التيكت.', components: [] });
  }
}

async function memberSubmit(i, t) {
  await i.deferReply({ flags: EPH });
  const mode = i.customId.split(':')[1];
  const m = await resolveMember(i.guild, i.fields.getTextInputValue('user'));
  if (!m) return i.editReply('❌ ما لقيت هذا العضو.');
  if (mode === 'add') {
    await i.channel.permissionOverwrites.edit(m.id, USER_PERMS);
    if (!t.added.includes(m.id)) t.added.push(m.id);
    save();
    await i.channel.send({ content: `✅ تمت إضافة ${m} للتيكت بواسطة ${i.user}`, allowedMentions: { users: [m.id] } });
  } else {
    if (m.id === t.userId) return i.editReply('❌ ما تقدر تشيل صاحب التيكت.');
    await i.channel.permissionOverwrites.delete(m.id).catch(() => {});
    t.added = t.added.filter(x => x !== m.id); save();
    await i.channel.send({ content: `✅ تمت إزالة ${m} من التيكت بواسطة ${i.user}`, allowedMentions: NOPING });
  }
  return i.editReply('✅ تم.');
}

// ---------- اغلاق / حذف / فتح ----------
async function sendLog(ch, t, action, byId, extra = '') {
  if (!config.ticketLogChannelId) return;
  const logCh = await ch.guild.channels.fetch(config.ticketLogChannelId).catch(() => null);
  if (!logCh) return console.warn('روم لوق التيكت غير صحيح');
  const file = await makeTranscript(ch);
  const embed = new EmbedBuilder().setColor(action === 'closed' ? 0x99aab5 : 0x99aab5)
    .setTitle(`${action === 'closed' ? '🔒 تم إغلاق' : '🗑️ تم حذف'} التيكت #${pad(t.number)}`)
    .addFields(
      { name: 'العضو', value: `<@${t.userId}>`, inline: true },
      { name: 'الاداري المستلم', value: t.claimedBy ? `<@${t.claimedBy}>` : 'لا يوجد', inline: true },
      { name: action === 'closed' ? 'اللي سكر التيكت' : 'اللي حذف التيكت', value: `<@${byId}>`, inline: true },
      { name: 'النوع', value: config.types[t.type].label, inline: true })
    .setTimestamp();
  if (extra) embed.setDescription(extra);
  await logCh.send({ embeds: [embed], files: file ? [file] : [], allowedMentions: NOPING });
}

async function closeTicket(i, t) {
  const ch = i.channel;
  t.status = 'closed'; t.closedBy = i.user.id; save();
  for (const id of [t.userId, ...t.added]) await ch.permissionOverwrites.edit(id, { ViewChannel: false }).catch(() => {});
  let note = '';
  if (t.claimedBy && !t.pointGiven) {
    t.pointGiven = true;
    points.applyPoints({ targetId: t.claimedBy, byId: i.client.user.id, type: 'give', amount: 1, reason: `استلام وإغلاق تيكت #${pad(t.number)}` });
    note = `تم اعطاء الاداري اللذي استلم التيكت <@${t.claimedBy}> 1 نقطة وتم تسجيلها في نقاطه.`;
  }
  save();
  await ch.send({
    embeds: [new EmbedBuilder().setColor(0x99aab5)
      .setDescription(`🔒 تم اغلاق التيكت بواسطة ${i.user}.\nهل تريد حذف التيكت او فتحه مره اخرى؟${note ? '\n\n' + note : ''}`)],
    components: [new ActionRowBuilder().addComponents(
      btn('tk_delete', 'حذف التيكت', ButtonStyle.Secondary, '🗑️'),
      btn('tk_reopen', 'فتح التيكت', ButtonStyle.Primary, '🔓'))],
    allowedMentions: NOPING,
  });
  await sendLog(ch, t, 'closed', i.user.id, note);
}

async function del(i, t) {
  if (!canManage(i.member, t)) return deny(i, '❌ ما عندك صلاحية.');
  if (t.deleting) return deny(i, 'التيكت قيد الحذف.');
  t.deleting = true;
  await i.reply('🗑️ سيتم حذف التيكت بعد 5 ثواني...');
  const ch = i.channel, by = i.user.id;
  setTimeout(async () => {
    try { await sendLog(ch, t, 'deleted', by); } catch (e) { console.error(e); }
    t.status = 'deleted'; save();
    await ch.delete().catch(console.error);
  }, 5000);
}

async function reopen(i, t) {
  if (!canManage(i.member, t)) return deny(i, '❌ ما عندك صلاحية.');
  if (t.status !== 'closed') return deny(i, 'التيكت مفتوح أصلاً.');
  if (openOf(t.userId)) return deny(i, '❌ العضو عنده تيكت ثاني مفتوح.');
  t.status = 'open'; save();
  for (const id of [t.userId, ...t.added]) await i.channel.permissionOverwrites.edit(id, USER_PERMS).catch(() => {});
  await i.update({ components: [] });
  await i.channel.send({ content: `🔓 تم فتح التيكت مرة أخرى بواسطة ${i.user} — <@${t.userId}>`, allowedMentions: { users: [t.userId] } });
}

// ---------- الراوتر ----------
async function handle(i) {
  const id = i.customId;
  if (id === 'tk_setup') return setupSubmit(i);
  if (id === 'tk_open') return openTicket(i);
  const t = findByChannel(i.channelId);
  if (!t) return deny(i, '❌ هذا الروم مو تيكت مسجّل.');
  if (id === 'tk_claim') return claim(i, t);
  if (id === 'tk_unclaim') return unclaim(i, t);
  if (id.startsWith('tk_hand_')) return handover(i, t);
  if (id === 'tk_options') return options(i, t);
  if (id === 'tk_opt_menu') return optMenu(i, t);
  if (id.startsWith('tk_member:')) return memberSubmit(i, t);
  if (id === 'tk_delete') return del(i, t);
  if (id === 'tk_reopen') return reopen(i, t);
}

// اذا انحذف الروم يدوياً ما يعلق العضو
function onChannelDelete(ch) {
  const t = findByChannel(ch.id);
  if (t) { t.status = 'deleted'; save(); }
}

module.exports = { setupModal, handle, onChannelDelete };
