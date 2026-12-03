const {
  SlashCommandBuilder, PermissionFlagsBits: P, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags,
} = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');
const { toEn, rand, parseDuration } = require('../utils');
const { log } = require('./logger');

db.identities ??= {};
const EPH = MessageFlags.Ephemeral;
const NOPING = { parse: [] };
const isHigh = m => m.permissions.has(P.Administrator) || m.roles.cache.has(config.pointsRoleId);
const deny = (i, t = '❌ ما عندك صلاحية.') => i.reply({ content: t, flags: EPH });
const opt = (name, desc, req = false) => o => o.setName(name).setDescription(desc).setRequired(req);

const builders = [
  new SlashCommandBuilder().setName('say').setDescription('البوت يرسل اللي تكتبه (بدون نص = مربع كتابة طويل)')
    .setDefaultMemberPermissions(P.Administrator)
    .addStringOption(opt('message', 'النص')).addChannelOption(o => o.setName('channel').setDescription('الروم (فاضي = الحالي)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addBooleanOption(opt('embed', 'ارسال بايمبد؟')).addStringOption(opt('title', 'عنوان الايمبد')),
  new SlashCommandBuilder().setName('userinfo').setDescription('معلومات عضو').addUserOption(opt('user', 'العضو')),
  new SlashCommandBuilder().setName('serverinfo').setDescription('معلومات السيرفر'),
  new SlashCommandBuilder().setName('avatar').setDescription('صورة عضو').addUserOption(opt('user', 'العضو')),
  new SlashCommandBuilder().setName('status').setDescription('اعلان حالة سيرفر الرول بلاي').setDefaultMemberPermissions(P.ManageGuild)
    .addStringOption(o => o.setName('type').setDescription('الحالة').setRequired(true).addChoices(
      { name: '🔵 مفتوح', value: 'open' }, { name: '⚪ مغلق', value: 'closed' }, { name: '🔄 ريستارت', value: 'restart' }, { name: '🛠️ صيانة', value: 'maint' }))
    .addStringOption(opt('note', 'ملاحظة / رابط')).addRoleOption(opt('ping', 'رتبة تنشن')),
  new SlashCommandBuilder().setName('identity').setDescription('هوية الشخصية (رول بلاي)')
    .addSubcommand(s => s.setName('create').setDescription('اصدار هوية'))
    .addSubcommand(s => s.setName('view').setDescription('عرض هوية').addUserOption(opt('user', 'العضو')))
    .addSubcommand(s => s.setName('delete').setDescription('حذف هوية (للادارة)').addUserOption(opt('user', 'العضو', true))),
  new SlashCommandBuilder().setName('verify').setDescription('لوحة التحقق (كابتشا بسيطة)').setDefaultMemberPermissions(P.Administrator)
    .addRoleOption(opt('role', 'الرتبة اللي تنعطى بعد التحقق', true)),
  new SlashCommandBuilder().setName('autorole').setDescription('رتبة تلقائية للداخلين الجدد').setDefaultMemberPermissions(P.Administrator)
    .addRoleOption(opt('role', 'الرتبة (فاضي = ايقاف)')),
  new SlashCommandBuilder().setName('lock').setDescription('قفل روم').setDefaultMemberPermissions(P.ManageChannels).addChannelOption(o => o.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildText)),
  new SlashCommandBuilder().setName('unlock').setDescription('فتح روم').setDefaultMemberPermissions(P.ManageChannels).addChannelOption(o => o.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildText)),
  new SlashCommandBuilder().setName('slowmode').setDescription('سلو مود').setDefaultMemberPermissions(P.ManageChannels)
    .addIntegerOption(o => o.setName('seconds').setDescription('ثواني (0 = ايقاف)').setRequired(true).setMinValue(0).setMaxValue(21600)),
  new SlashCommandBuilder().setName('ban').setDescription('حظر عضو').setDefaultMemberPermissions(P.BanMembers)
    .addUserOption(opt('user', 'العضو', true)).addStringOption(opt('reason', 'السبب')),
  new SlashCommandBuilder().setName('unban').setDescription('فك حظر').setDefaultMemberPermissions(P.BanMembers).addStringOption(opt('user_id', 'ايدي العضو', true)),
  new SlashCommandBuilder().setName('kick').setDescription('طرد عضو').setDefaultMemberPermissions(P.KickMembers)
    .addUserOption(opt('user', 'العضو', true)).addStringOption(opt('reason', 'السبب')),
  new SlashCommandBuilder().setName('mute').setDescription('تايم اوت').setDefaultMemberPermissions(P.ModerateMembers)
    .addUserOption(opt('user', 'العضو', true)).addStringOption(opt('duration', 'المدة مثل 10m او 1h او 1d', true)).addStringOption(opt('reason', 'السبب')),
  new SlashCommandBuilder().setName('unmute').setDescription('ازالة التايم اوت').setDefaultMemberPermissions(P.ModerateMembers).addUserOption(opt('user', 'العضو', true)),
  new SlashCommandBuilder().setName('role').setDescription('اعطاء/سحب رتبة').setDefaultMemberPermissions(P.ManageRoles)
    .addStringOption(o => o.setName('action').setDescription('العملية').setRequired(true).addChoices({ name: 'اعطاء', value: 'add' }, { name: 'سحب', value: 'remove' }))
    .addUserOption(opt('user', 'العضو', true)).addRoleOption(opt('role', 'الرتبة', true)),
  new SlashCommandBuilder().setName('nick').setDescription('تغيير لقب عضو').setDefaultMemberPermissions(P.ManageNicknames)
    .addUserOption(opt('user', 'العضو', true)).addStringOption(opt('nickname', 'اللقب (فاضي = ازالة)')),
  new SlashCommandBuilder().setName('organize').setDescription('يرتب السيرفر بقالب جاهز (ينشئ الناقص فقط، ما يحذف شي)')
    .setDefaultMemberPermissions(P.Administrator)
    .addStringOption(o => o.setName('template').setDescription('القالب').setRequired(true).addChoices(
      { name: 'سيرفر رول بلاي', value: 'roleplay' }, { name: 'سيرفر بيع / شوب', value: 'shop' }, { name: 'مجتمع عام', value: 'community' }))
    .addRoleOption(opt('staff_role', 'رتبة اضافية تشوف رومات الادارة')),
];

// ---------- قوالب الترتيب ----------
const T = {
  roleplay: [
    { cat: '📌・المعلومات', ch: [{ n: '📜・القوانين', ro: 1 }, { n: '📢・الاعلانات', ro: 1 }, { n: '👋・الترحيب', ro: 1 }, { n: '✅・التحقق', ro: 1 }, { n: '🟢・حالة-السيرفر', ro: 1, log: 'status' }] },
    { cat: '💬・العام', ch: [{ n: '💬・الدردشة' }, { n: '📷・الصور' }, { n: '💡・الاقتراحات' }, { n: '🤖・الاوامر' }] },
    { cat: '🎭・الرول بلاي', ch: [{ n: '🪪・الهويات' }, { n: '🚔・بلاغات-الشرطة' }, { n: '🏥・طلب-اسعاف' }, { n: '📰・اخبار-المدينة', ro: 1 }] },
    { cat: '🎫・الدعم', ch: [{ n: '🎫・فتح-تيكت', ro: 1 }, { n: '📝・التقديمات', ro: 1 }] },
    { cat: '🔊・الصوتيات', ch: [{ n: '🔊 عام 1', v: 1 }, { n: '🔊 عام 2', v: 1 }, { n: '🎧 انتظار الدعم', v: 1 }, { n: '🚓 راديو الشرطة', v: 1 }] },
    { cat: '🛡️・الادارة', staff: 1, ch: [{ n: '💬・شات-الادارة' }, { n: '🔒・لوق-الحماية', log: 'security' }, { n: '🚫・لوق-الكلمات', log: 'badwords' },
      { n: '📋・لوق-عام', log: 'logs' }, { n: '⚖️・لوق-العقوبات', log: 'mod' }, { n: '💾・لوق-النسخ', log: 'backup' }, { n: '🕘・لوق-الدوام' }, { n: '🏖️・الاجازات' }, { n: '🎫・لوق-التيكت' }] },
  ],
  shop: [
    { cat: '📌・المعلومات', ch: [{ n: '📜・القوانين', ro: 1 }, { n: '📢・الاعلانات', ro: 1 }, { n: '✅・التحقق', ro: 1 }] },
    { cat: '🛒・المتجر', ch: [{ n: '🛍️・المنتجات', ro: 1 }, { n: '💳・طرق-الدفع', ro: 1 }, { n: '🎟️・العروض', ro: 1 }, { n: '⭐・آراء-العملاء', ro: 1 }] },
    { cat: '💬・العام', ch: [{ n: '💬・الدردشة' }, { n: '💡・الاقتراحات' }] },
    { cat: '🎫・الدعم', ch: [{ n: '🎫・فتح-تيكت', ro: 1 }] },
    { cat: '🛡️・الادارة', staff: 1, ch: [{ n: '💬・شات-الادارة' }, { n: '🔒・لوق-الحماية', log: 'security' }, { n: '📋・لوق-عام', log: 'logs' }, { n: '⚖️・لوق-العقوبات', log: 'mod' }, { n: '💾・لوق-النسخ', log: 'backup' }] },
  ],
  community: [
    { cat: '📌・المعلومات', ch: [{ n: '📜・القوانين', ro: 1 }, { n: '📢・الاعلانات', ro: 1 }, { n: '👋・الترحيب', ro: 1 }] },
    { cat: '💬・العام', ch: [{ n: '💬・الدردشة' }, { n: '📷・الصور' }, { n: '🤖・الاوامر' }, { n: '💡・الاقتراحات' }] },
    { cat: '🔊・الصوتيات', ch: [{ n: '🔊 عام 1', v: 1 }, { n: '🔊 عام 2', v: 1 }] },
    { cat: '🛡️・الادارة', staff: 1, ch: [{ n: '💬・شات-الادارة' }, { n: '🔒・لوق-الحماية', log: 'security' }, { n: '📋・لوق-عام', log: 'logs' }, { n: '⚖️・لوق-العقوبات', log: 'mod' }, { n: '💾・لوق-النسخ', log: 'backup' }] },
  ],
};

async function organize(i) {
  if (!i.memberPermissions.has(P.Administrator)) return deny(i);
  await i.deferReply({ flags: EPH });
  const g = i.guild, tpl = T[i.options.getString('template')];
  const staffIds = [...new Set([...config.staffRoleIds, i.options.getRole('staff_role')?.id].filter(Boolean))].filter(id => g.roles.cache.has(id));
  await g.channels.fetch();
  const made = [], ids = [];
  for (const { cat, staff, ch } of tpl) {
    const staffOw = [{ id: g.id, deny: [P.ViewChannel] }, ...staffIds.map(id => ({ id, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.Connect, P.Speak] }))];
    let parent = g.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name === cat);
    if (!parent) { parent = await g.channels.create({ name: cat, type: ChannelType.GuildCategory, permissionOverwrites: staff ? staffOw : [] }); made.push(cat); }
    for (const c of ch) {
      let ex = g.channels.cache.find(x => x.parentId === parent.id && x.name === c.n.toLowerCase().replace(/ /g, c.v ? ' ' : '-'));
      ex ??= g.channels.cache.find(x => x.parentId === parent.id && x.name === c.n);
      if (!ex) {
        const ow = staff ? staffOw : c.ro ? [{ id: g.id, deny: [P.SendMessages, P.AddReactions] }] : [];
        ex = await g.channels.create({ name: c.n, type: c.v ? ChannelType.GuildVoice : ChannelType.GuildText, parent: parent.id, permissionOverwrites: ow });
        made.push(c.n); ids.push(`${c.n}: \`${ex.id}\``);
      }
      if (c.log && !db.settings.logs[c.log]) { db.settings.logs[c.log] = ex.id; save(); }
    }
  }
  return i.editReply({ embeds: [new EmbedBuilder().setColor(config.color).setTitle('🧩 تم ترتيب السيرفر')
    .setDescription(`انشئ **${made.length}** عنصر جديد (الموجود ما انلمس).\nرومات اللوق انربطت تلقائياً.\n\n${ids.join('\n').slice(0, 3000)}\n\n> انسخ ايديات رومات (الدوام / الاجازات) الى ملف \`.env\`.`)] });
}

// ---------- say ----------
const sayPending = new Map();
async function say(i) {
  const text = i.options.getString('message'), ch = i.options.getChannel('channel') || i.channel;
  const opts = { channelId: ch.id, embed: i.options.getBoolean('embed'), title: i.options.getString('title') };
  if (!text) {
    sayPending.set(i.user.id, opts);
    return i.showModal(new ModalBuilder().setCustomId('say_modal').setTitle('ارسال رسالة').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel('الرسالة').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(4000))));
  }
  return sendSay(i, text, opts);
}
async function sendSay(i, text, opts) {
  const ch = await i.guild.channels.fetch(opts.channelId).catch(() => null);
  if (!ch) return i.reply({ content: '❌ الروم غير موجود.', flags: EPH });
  const am = { parse: ['users', 'roles'] };
  await ch.send(opts.embed ? { embeds: [new EmbedBuilder().setColor(config.color).setTitle(opts.title || null).setDescription(text)], allowedMentions: am } : { content: text.slice(0, 2000), allowedMentions: am })
    .catch(e => i.reply({ content: `❌ ${e.message}`, flags: EPH }));
  if (!i.replied) await i.reply({ content: `✅ تم الارسال في ${ch}`, flags: EPH });
}

// ---------- معلومات ----------
async function userinfo(i) {
  const u = i.options.getUser('user') || i.user, m = await i.guild.members.fetch(u.id).catch(() => null);
  const e = new EmbedBuilder().setColor(config.color).setTitle(u.tag).setThumbnail(u.displayAvatarURL({ size: 256 }))
    .addFields({ name: 'الايدي', value: u.id, inline: true }, { name: 'انشاء الحساب', value: `<t:${Math.floor(u.createdTimestamp / 1000)}:R>`, inline: true });
  if (m) e.addFields({ name: 'دخل السيرفر', value: `<t:${Math.floor(m.joinedTimestamp / 1000)}:R>`, inline: true },
    { name: 'الرتب', value: m.roles.cache.filter(r => r.id !== i.guild.id).map(r => `${r}`).slice(0, 15).join(' ') || '—' },
    { name: 'تحذيرات', value: `${db.warns?.[u.id]?.length || 0}`, inline: true }, { name: 'نقاط', value: `${db.points[u.id] || 0}`, inline: true });
  return i.reply({ embeds: [e], allowedMentions: NOPING });
}
const serverinfo = i => i.reply({ embeds: [new EmbedBuilder().setColor(config.color).setTitle(i.guild.name).setThumbnail(i.guild.iconURL())
  .addFields({ name: 'المالك', value: `<@${i.guild.ownerId}>`, inline: true }, { name: 'الاعضاء', value: `${i.guild.memberCount}`, inline: true },
    { name: 'الرومات', value: `${i.guild.channels.cache.size}`, inline: true }, { name: 'الرتب', value: `${i.guild.roles.cache.size}`, inline: true },
    { name: 'البوستات', value: `${i.guild.premiumSubscriptionCount || 0}`, inline: true }, { name: 'انشاء', value: `<t:${Math.floor(i.guild.createdTimestamp / 1000)}:D>`, inline: true })], allowedMentions: NOPING });
const avatar = i => { const u = i.options.getUser('user') || i.user; return i.reply({ embeds: [new EmbedBuilder().setColor(config.color).setTitle(u.username).setImage(u.displayAvatarURL({ size: 1024 }))] }); };

// ---------- حالة السيرفر ----------
const STATUS = { open: ['🔵 السيرفر مفتوح', 'حياكم الله، تقدرون تدخلون الحين!'], closed: ['⚪ السيرفر مغلق', 'تم اغلاق السيرفر، شكراً لتفاعلكم.'],
  restart: ['🔄 ريستارت', 'السيرفر يعمل ريستارت، انتظروا شوي.'], maint: ['🛠️ صيانة', 'السيرفر تحت الصيانة حالياً.'] };
async function status(i) {
  if (!isHigh(i.member) && !i.memberPermissions.has(P.ManageGuild)) return deny(i);
  const [title, desc] = STATUS[i.options.getString('type')], note = i.options.getString('note'), ping = i.options.getRole('ping');
  const id = db.settings.logs.status || process.env.STATUS_CHANNEL_ID;
  const ch = (id && await i.guild.channels.fetch(id).catch(() => null)) || i.channel;
  await ch.send({ content: ping ? `${ping}` : undefined, embeds: [new EmbedBuilder().setColor(config.color).setTitle(title)
    .setDescription(`${desc}${note ? `\n\n${note}` : ''}`).setFooter({ text: `بواسطة ${i.member.displayName}` }).setTimestamp()], allowedMentions: { roles: ping ? [ping.id] : [] } });
  return i.reply({ content: `✅ تم النشر في ${ch}`, flags: EPH });
}

// ---------- الهوية ----------
const inp = (id, label, ph) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(ph).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(60));
const idCard = (u, d) => new EmbedBuilder().setColor(config.color).setTitle('🪪 بطاقة هوية').setThumbnail(u.displayAvatarURL({ size: 256 }))
  .addFields({ name: 'الاسم', value: d.name, inline: true }, { name: 'العمر', value: d.age, inline: true }, { name: 'الجنس', value: d.gender, inline: true },
    { name: 'الجنسية', value: d.nation, inline: true }, { name: 'الوظيفة', value: d.job, inline: true }, { name: 'رقم الهوية', value: d.number, inline: true })
  .setFooter({ text: `صدرت ${new Date(d.at).toISOString().slice(0, 10)}` });
async function identity(i) {
  const sub = i.options.getSubcommand();
  if (sub === 'create') {
    if (db.identities[i.user.id]) return i.reply({ content: '❌ عندك هوية بالفعل، اطلب من الادارة حذفها.', flags: EPH });
    return i.showModal(new ModalBuilder().setCustomId('id_modal').setTitle('اصدار هوية').addComponents(
      inp('name', 'الاسم الكامل (للشخصية)', 'مثال: خالد العتيبي'), inp('age', 'العمر', '25'), inp('gender', 'الجنس', 'ذكر / انثى'),
      inp('nation', 'الجنسية', 'سعودي'), inp('job', 'الوظيفة', 'مدني')));
  }
  if (sub === 'view') {
    const u = i.options.getUser('user') || i.user, d = db.identities[u.id];
    return d ? i.reply({ embeds: [idCard(u, d)] }) : i.reply({ content: '❌ ما عنده هوية.', flags: EPH });
  }
  if (!isHigh(i.member)) return deny(i);
  const u = i.options.getUser('user');
  delete db.identities[u.id]; save();
  return i.reply({ content: `✅ انحذفت هوية ${u}.`, flags: EPH, allowedMentions: NOPING });
}

// ---------- التحقق ----------
const captcha = new Map();
async function verifySetup(i) {
  const role = i.options.getRole('role');
  db.settings.verifyRole = role.id; save();
  await i.channel.send({ embeds: [new EmbedBuilder().setColor(config.color).setTitle('✅ التحقق')
    .setDescription('اضغط الزر وجاوب على السؤال البسيط عشان تدخل السيرفر.')],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('vf_go').setLabel('تحقق').setStyle(ButtonStyle.Primary).setEmoji('✅'))] });
  return i.reply({ content: `✅ تم. الرتبة: ${role}`, flags: EPH, allowedMentions: NOPING });
}
async function verifyButton(i) {
  const a = rand(2, 9), b = rand(2, 9);
  captcha.set(i.user.id, { ans: a + b, exp: Date.now() + 180_000 });
  return i.showModal(new ModalBuilder().setCustomId('vf_modal').setTitle('التحقق').addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('a').setLabel(`كم ناتج ${a} + ${b} ؟`).setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(3))));
}
async function verifySubmit(i) {
  const c = captcha.get(i.user.id);
  captcha.delete(i.user.id);
  if (!c || c.exp < Date.now() || Number(toEn(i.fields.getTextInputValue('a')).trim()) !== c.ans) return i.reply({ content: '❌ اجابة غلط، حاول من جديد.', flags: EPH });
  const role = i.guild.roles.cache.get(db.settings.verifyRole);
  if (!role) return i.reply({ content: '❌ رتبة التحقق غير موجودة.', flags: EPH });
  await i.member.roles.add(role).catch(() => {});
  return i.reply({ content: '✅ تم التحقق، حياك الله!', flags: EPH });
}

// ---------- الادارة ----------
function checkTarget(i, m, kind) {
  if (!m) return 'العضو مو موجود في السيرفر.';
  if (m.id === i.user.id) return 'ما تقدر تسوي هذا على نفسك.';
  if (m.id === i.guild.ownerId) return 'هذا مالك السيرفر.';
  if (i.user.id !== i.guild.ownerId && m.roles.highest.position >= i.member.roles.highest.position) return 'رتبته مساوية او اعلى من رتبتك.';
  if (kind === 'ban' && !m.bannable) return 'ما اقدر احظره (رتبته اعلى من البوت).';
  if (kind === 'kick' && !m.kickable) return 'ما اقدر اطرده (رتبته اعلى من البوت).';
  if (kind === 'mute' && !m.moderatable) return 'ما اقدر اعطيه تايم (رتبته اعلى من البوت).';
  return null;
}
const logMod = (i, action, u, reason, extra = '') => log(i.guild, 'mod', new EmbedBuilder().setColor(config.color).setTitle(`⚖️ ${action}`)
  .addFields({ name: 'العضو', value: `${u} (${u.id})`, inline: true }, { name: 'بواسطة', value: `${i.user}`, inline: true }, { name: 'السبب', value: reason || '—' }, ...(extra ? [{ name: 'تفاصيل', value: extra }] : [])).setTimestamp());
const dmNote = (u, g, action, reason) => u.send({ embeds: [new EmbedBuilder().setColor(config.color).setTitle(`⚠️ ${action}`).setDescription(`في **${g.name}**\nالسبب: ${reason || 'بدون سبب'}`)] }).catch(() => {});

async function modCmd(i) {
  const n = i.commandName, reason = i.options.getString('reason') || 'بدون سبب';
  if (n === 'unban') {
    const id = i.options.getString('user_id').trim();
    const ok = await i.guild.bans.remove(id, `${i.user.tag}`).then(() => true).catch(() => false);
    if (ok) logMod(i, 'فك حظر', { id, toString: () => `<@${id}>` }, '');
    return i.reply({ content: ok ? '✅ تم فك الحظر.' : '❌ ما لقيت حظر بهذا الايدي.', flags: EPH });
  }
  const u = i.options.getUser('user'), m = await i.guild.members.fetch(u.id).catch(() => null);
  if (n === 'ban') {
    const err = checkTarget(i, m, 'ban'); if (err) return i.reply({ content: `❌ ${err}`, flags: EPH });
    await dmNote(u, i.guild, 'تم حظرك', reason);
    await i.guild.members.ban(u.id, { reason: `${i.user.tag}: ${reason}` });
    logMod(i, 'حظر', u, reason); return i.reply({ content: `🔨 تم حظر ${u}`, allowedMentions: NOPING });
  }
  if (n === 'kick') {
    const err = checkTarget(i, m, 'kick'); if (err) return i.reply({ content: `❌ ${err}`, flags: EPH });
    await dmNote(u, i.guild, 'تم طردك', reason);
    await m.kick(`${i.user.tag}: ${reason}`);
    logMod(i, 'طرد', u, reason); return i.reply({ content: `👢 تم طرد ${u}`, allowedMentions: NOPING });
  }
  if (n === 'mute') {
    const ms = parseDuration(i.options.getString('duration'));
    if (!ms || ms > 28 * 86_400_000) return i.reply({ content: '❌ المدة غير صحيحة (حد اقصى 28 يوم). مثال: 10m او 1h', flags: EPH });
    const err = checkTarget(i, m, 'mute'); if (err) return i.reply({ content: `❌ ${err}`, flags: EPH });
    await m.timeout(ms, `${i.user.tag}: ${reason}`);
    await dmNote(u, i.guild, 'تم اعطاؤك تايم اوت', reason);
    logMod(i, 'تايم اوت', u, reason, `ينتهي <t:${Math.floor((Date.now() + ms) / 1000)}:R>`); return i.reply({ content: `🔇 تم اعطاء ${u} تايم اوت.`, allowedMentions: NOPING });
  }
  if (n === 'unmute') {
    if (!m) return i.reply({ content: '❌ العضو مو موجود.', flags: EPH });
    await m.timeout(null).catch(() => {}); logMod(i, 'ازالة تايم اوت', u, ''); return i.reply({ content: `🔊 تم ازالة التايم عن ${u}`, allowedMentions: NOPING });
  }
  if (n === 'role') {
    const role = i.options.getRole('role');
    if (!m) return i.reply({ content: '❌ العضو مو موجود.', flags: EPH });
    if (i.user.id !== i.guild.ownerId && role.position >= i.member.roles.highest.position) return i.reply({ content: '❌ الرتبة اعلى من او تساوي رتبتك.', flags: EPH });
    const add = i.options.getString('action') === 'add';
    await (add ? m.roles.add(role) : m.roles.remove(role)).then(() => i.reply({ content: `✅ تم ${add ? 'اعطاء' : 'سحب'} ${role} ${add ? 'ل' : 'من'} ${u}`, allowedMentions: NOPING }))
      .catch(e => i.reply({ content: `❌ ${e.message}`, flags: EPH }));
    return;
  }
  if (n === 'nick') {
    const err = checkTarget(i, m, 'mute'); if (err && m?.id !== i.user.id) return i.reply({ content: `❌ ${err}`, flags: EPH });
    await m.setNickname(i.options.getString('nickname') || null).catch(() => {});
    return i.reply({ content: '✅ تم.', flags: EPH });
  }
}

async function lockCmd(i) {
  const ch = i.options.getChannel('channel') || i.channel, lock = i.commandName === 'lock';
  await ch.permissionOverwrites.edit(i.guild.id, { SendMessages: lock ? false : null }).catch(e => i.reply({ content: `❌ ${e.message}`, flags: EPH }));
  if (!i.replied) await i.reply({ content: lock ? `🔒 تم قفل ${ch}` : `🔓 تم فتح ${ch}` });
}

async function route(i) {
  if (i.isChatInputCommand()) {
    const n = i.commandName;
    if (['say'].includes(n)) { if (!isHigh(i.member)) return deny(i), true; await say(i); return true; }
    if (n === 'userinfo') { await userinfo(i); return true; }
    if (n === 'serverinfo') { await serverinfo(i); return true; }
    if (n === 'avatar') { await avatar(i); return true; }
    if (n === 'status') { await status(i); return true; }
    if (n === 'identity') { await identity(i); return true; }
    if (n === 'verify') { await verifySetup(i); return true; }
    if (n === 'autorole') { const r = i.options.getRole('role'); db.settings.autoRole = r?.id || null; save(); await i.reply({ content: r ? `✅ الرتبة التلقائية: ${r}` : '✅ تم ايقافها.', flags: EPH, allowedMentions: NOPING }); return true; }
    if (n === 'lock' || n === 'unlock') { await lockCmd(i); return true; }
    if (n === 'slowmode') { await i.channel.setRateLimitPerUser(i.options.getInteger('seconds')); await i.reply({ content: '✅ تم.', flags: EPH }); return true; }
    if (['ban', 'unban', 'kick', 'mute', 'unmute', 'role', 'nick'].includes(n)) { await modCmd(i); return true; }
    if (n === 'organize') { await organize(i); return true; }
  }
  if (i.isModalSubmit()) {
    if (i.customId === 'say_modal') { const o = sayPending.get(i.user.id); sayPending.delete(i.user.id); if (o) await sendSay(i, i.fields.getTextInputValue('text'), o); return true; }
    if (i.customId === 'id_modal') {
      const f = k => i.fields.getTextInputValue(k);
      db.identities[i.user.id] = { name: f('name'), age: toEn(f('age')), gender: f('gender'), nation: f('nation'), job: f('job'), number: String(rand(10000000, 99999999)), at: Date.now() };
      save();
      await i.reply({ embeds: [idCard(i.user, db.identities[i.user.id])] }); return true;
    }
    if (i.customId === 'vf_modal') { await verifySubmit(i); return true; }
  }
  if (i.isButton() && i.customId === 'vf_go') { await verifyButton(i); return true; }
  return false;
}

async function onJoin(member) {
  const id = db.settings.autoRole;
  if (id && !member.user.bot) await member.roles.add(id, 'Auto role').catch(() => {});
}

module.exports = { builders, route, onJoin };
