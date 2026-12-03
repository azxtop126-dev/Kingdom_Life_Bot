const {
  SlashCommandBuilder, PermissionFlagsBits: P, EmbedBuilder, AuditLogEvent: A, ModalBuilder, TextInputBuilder,
  TextInputStyle, ActionRowBuilder, MessageFlags, PermissionsBitField, ChannelType,
} = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');
const { log } = require('./logger');
const { DANGEROUS, isTrusted } = require('./trust');

const EPH = MessageFlags.Ephemeral;
const GRAY = 0x99aab5;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DEFAULTS = {
  antiNuke: true, antiRaid: true, antiSpam: true, antiInvite: true, antiLinks: false, mentionSpam: true, badWords: true,
  minAccountAgeDays: 2, punishment: 'ban', raidJoins: 8, raidSeconds: 10, raidMinutes: 10, badwordTimeoutSec: 60,
};
const S = () => ({ ...DEFAULTS, ...db.security.settings });
const NAMES = { antiNuke: 'الحماية من التخريب (Anti-Nuke)', antiRaid: 'الحماية من الهجمات (Anti-Raid)', antiSpam: 'منع السبام',
  antiInvite: 'منع روابط الدعوات', antiLinks: 'منع كل الروابط', mentionSpam: 'منع سبام المنشن', badWords: 'الكلمات الممنوعة' };

// ================= Anti-Nuke =================
// [الحد المسموح خلال دقيقة, الوصف]  — يتجاوز الحد = عقوبة
const LIMITS = {
  [A.ChannelDelete]: [1, 'حذف رومات'], [A.ChannelCreate]: [3, 'انشاء رومات'],
  [A.RoleDelete]: [1, 'حذف رتب'], [A.RoleCreate]: [3, 'انشاء رتب'],
  [A.MemberBanAdd]: [2, 'حظر اعضاء'], [A.MemberKick]: [2, 'طرد اعضاء'],
  [A.WebhookCreate]: [2, 'انشاء ويب هوك'], [A.EmojiDelete]: [3, 'حذف ايموجي'], [A.MemberPrune]: [0, 'طرد جماعي (Prune)'],
};
const STRUCT = new Set([A.ChannelCreate, A.ChannelDelete, A.ChannelUpdate, A.RoleCreate, A.RoleDelete, A.RoleUpdate, A.GuildUpdate]);
const hits = new Map();
const created = new Map(); // exec -> [{kind,id,t}]
function count(exec, act) {
  const k = `${exec}:${act}`, now = Date.now();
  const arr = (hits.get(k) || []).filter(t => now - t < 60_000);
  arr.push(now); hits.set(k, arr);
  return arr.length;
}

async function punish(guild, userId, reason) {
  const mode = S().punishment, out = [];
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member?.manageable) {
    const keep = [...member.roles.cache.filter(r => r.managed).keys()];
    await member.roles.set(keep, `[حماية] ${reason}`).then(() => out.push('سحب كل الرتب')).catch(() => {});
  }
  try {
    if (mode === 'ban') { await guild.members.ban(userId, { reason: `[حماية] ${reason}` }); out.push('حظر'); }
    else if (mode === 'kick' && member) { await member.kick(`[حماية] ${reason}`); out.push('طرد'); }
  } catch (e) { out.push(`تعذر ${mode}: ${e.message}`); }
  return out.join(' + ') || 'ما انفذت عقوبة (رتبته اعلى من رتبة البوت؟ ارفع رتبة البوت لفوق)';
}

async function alertAndPunish(guild, execId, reason) {
  const result = await punish(guild, execId, reason);
  require('./recovery').freeze();           // نوقف النسخ التلقائي عشان ما تتخرب النسخة السليمة
  // نمسح اللي سواه المخرب
  const list = (created.get(execId) || []).filter(x => Date.now() - x.t < 120_000);
  for (const x of list) {
    if (x.kind === 'channel') await guild.channels.delete(x.id, '[حماية]').catch(() => {});
    else await guild.roles.delete(x.id, '[حماية]').catch(() => {});
  }
  created.delete(execId);
  const embed = new EmbedBuilder().setColor(config.color).setTitle('🚨 تم صد محاولة تخريب')
    .addFields({ name: 'المنفذ', value: `<@${execId}> (${execId})`, inline: true }, { name: 'السبب', value: reason, inline: true },
      { name: 'الاجراء', value: result }, { name: 'تنظيف', value: `${list.length} عنصر انحذف` }).setTimestamp();
  log(guild, 'security', embed);
  const owner = await guild.fetchOwner().catch(() => null);
  owner?.send({ embeds: [embed] }).catch(() => {});
}

async function onAudit(entry, guild) {
  try {
    if (!S().antiNuke) return;
    const exec = entry.executorId, act = entry.action;
    if (!exec) return;
    const recovery = require('./recovery');
    if (isTrusted(guild, exec)) { if (STRUCT.has(act)) recovery.scheduleBackup(); return; }

    if (act === A.BotAdd) {
      await guild.members.kick(entry.targetId, '[حماية] بوت مضاف بدون صلاحية').catch(() => {});
      return alertAndPunish(guild, exec, 'اضافة بوت بدون صلاحية');
    }
    if (act === A.RoleUpdate) {
      const ch = entry.changes?.find(c => c.key === 'permissions');
      if (ch) {
        const oldP = new PermissionsBitField(BigInt(ch.old ?? 0)), newP = new PermissionsBitField(BigInt(ch.new ?? 0));
        if (DANGEROUS.some(f => newP.has(f) && !oldP.has(f))) {
          await guild.roles.cache.get(entry.targetId)?.setPermissions(oldP, '[حماية] تراجع').catch(() => {});
          return alertAndPunish(guild, exec, 'اعطاء صلاحيات خطيرة لرتبة');
        }
      }
    }
    if (act === A.MemberRoleUpdate) {
      const add = entry.changes?.find(c => c.key === '$add');
      let bad = false;
      for (const r of add?.new || []) {
        const role = guild.roles.cache.get(r.id);
        if (role?.permissions.any([P.Administrator, P.ManageGuild, P.ManageRoles])) {
          const m = await guild.members.fetch(entry.targetId).catch(() => null);
          await m?.roles.remove(role.id, '[حماية] رتبة خطيرة').catch(() => {});
          bad = true;
        }
      }
      if (bad) return alertAndPunish(guild, exec, 'اعطاء رتبة خطيرة لعضو');
    }
    if (act === A.ChannelCreate || act === A.RoleCreate) {
      const arr = created.get(exec) || [];
      arr.push({ kind: act === A.ChannelCreate ? 'channel' : 'role', id: entry.targetId, t: Date.now() });
      created.set(exec, arr);
    }
    if (act === A.ChannelDelete) recovery.restoreDeletedChannel(guild, entry.targetId).catch(e => console.error('restore ch', e.message));
    if (act === A.RoleDelete) recovery.restoreDeletedRole(guild, entry.targetId).catch(e => console.error('restore role', e.message));

    const lim = LIMITS[act];
    if (!lim) return;
    const n = count(exec, act);
    if (n > lim[0]) await alertAndPunish(guild, exec, `${lim[1]} (${n} خلال دقيقة)`);
  } catch (e) { console.error('anti-nuke error', e); }
}

// ================= Anti-Raid =================
const recentJoins = [];
async function kickRaider(member, why) {
  await member.send(`⛔ تم رفض دخولك لـ **${member.guild.name}**: ${why}`).catch(() => {});
  await member.kick(`[حماية] ${why}`).catch(() => {});
  log(member.guild, 'security', new EmbedBuilder().setColor(GRAY).setTitle('🛡️ طرد عضو جديد')
    .setDescription(`${member.user.tag} (${member.id})\nالسبب: ${why}`).setTimestamp());
}

// يرجع true اذا انطرد العضو
async function onJoin(member) {
  const s = S();
  if (!s.antiRaid || member.user.bot || isTrusted(member.guild, member.id)) return false;
  const now = Date.now();
  if (db.security.raid.until > now) { await kickRaider(member, 'السيرفر في وضع حماية من الهجمات مؤقتاً، حاول بعد شوي'); return true; }
  recentJoins.push({ id: member.id, t: now });
  while (recentJoins.length && now - recentJoins[0].t > s.raidSeconds * 1000) recentJoins.shift();
  if (recentJoins.length >= s.raidJoins) {
    db.security.raid.until = now + s.raidMinutes * 60_000; save();
    log(member.guild, 'security', new EmbedBuilder().setColor(config.color).setTitle('🚨 هجوم دخول جماعي')
      .setDescription(`${recentJoins.length} دخلوا خلال ${s.raidSeconds} ثانية.\nتم تفعيل وضع الحماية ${s.raidMinutes} دقيقة (كل داخل جديد ينطرد).`).setTimestamp());
    for (const j of recentJoins.splice(0)) {
      const m = await member.guild.members.fetch(j.id).catch(() => null);
      if (m) await kickRaider(m, 'هجوم دخول جماعي');
    }
    return true;
  }
  if (s.minAccountAgeDays > 0 && now - member.user.createdTimestamp < s.minAccountAgeDays * 86_400_000) {
    await kickRaider(member, `حسابك جديد (اقل من ${s.minAccountAgeDays} يوم)`);
    return true;
  }
  return false;
}

// ================= الكلمات الممنوعة =================
function norm(s) {
  return String(s).toLowerCase().normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/(.)\1{2,}/gu, '$1')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}
const words = () => db.security.badwords.map(norm).filter(Boolean);
function matchBad(text) {
  const list = words();
  if (!list.length) return null;
  const n = norm(text), toks = n.split(' ').filter(Boolean);
  const merged = []; let run = '';
  for (const t of toks) {                       // "ع ب د" => "عبد"
    if ([...t].length === 1) run += t;
    else { if (run) { merged.push(run); run = ''; } merged.push(t); }
  }
  if (run) merged.push(run);
  const spaced = ` ${n} `, compact = n.replace(/ /g, '');
  for (const w of list) {
    if (w.includes(' ') ? spaced.includes(` ${w} `) : (toks.includes(w) || merged.includes(w))) return w;
    if (!w.includes(' ') && w.length >= 4 && compact.includes(w)) return w;
  }
  return null;
}

async function tempWarn(m, text) {
  const w = await m.channel.send({ content: `${m.author} ${text}`, allowedMentions: { users: [m.author.id] } }).catch(() => null);
  if (w) setTimeout(() => w.delete().catch(() => {}), 6000);
}

async function handleBad(m, word) {
  const sec = S().badwordTimeoutSec;
  await m.delete().catch(() => {});
  const ok = await m.member.timeout(sec * 1000, `كلمة ممنوعة: ${word}`).then(() => true).catch(() => false);
  tempWarn(m, `❌ كلمة ممنوعة${ok ? `، تم إعطاؤك تايم ${sec >= 60 ? Math.round(sec / 60) + ' دقيقة' : sec + ' ثانية'}.` : '.'}`);
  log(m.guild, 'badwords', new EmbedBuilder().setColor(config.color).setTitle('🤬 كلمة ممنوعة')
    .addFields({ name: 'العضو', value: `${m.author} (${m.author.id})`, inline: true }, { name: 'الروم', value: `${m.channel}`, inline: true },
      { name: 'الكلمة', value: word, inline: true }, { name: 'الرسالة', value: (m.content || '—').slice(0, 500) },
      { name: 'العقوبة', value: ok ? `تايم ${sec} ثانية` : 'تعذر التايم (رتبته اعلى من البوت)' }).setTimestamp());
}

// ================= الحماية من السبام / الروابط =================
const bursts = new Map();
async function punishMsg(m, reason, ms) {
  await m.delete().catch(() => {});
  const ok = ms && await m.member.timeout(ms, reason).then(() => true).catch(() => false);
  tempWarn(m, `⚠️ ${reason}${ok ? ' — تم اعطاؤك تايم.' : ''}`);
  log(m.guild, 'security', new EmbedBuilder().setColor(GRAY).setTitle('🛡️ حماية تلقائية')
    .addFields({ name: 'العضو', value: `${m.author} (${m.author.id})`, inline: true }, { name: 'السبب', value: reason, inline: true },
      { name: 'الروم', value: `${m.channel}`, inline: true }).setTimestamp());
}

// يرجع true اذا انحظرت الرسالة (ما تنحسب في التفاعل)
async function onMessage(m) {
  if (!m.guild || m.author.bot || !m.member) return false;
  const s = S(), mem = m.member, text = m.content || '';
  const trusted = isTrusted(m.guild, mem.id), admin = mem.permissions.has(P.Administrator);
  if (s.badWords && !trusted && !admin) { const hit = matchBad(text); if (hit) { await handleBad(m, hit); return true; } }
  const exempt = trusted || admin || mem.permissions.has(P.ManageMessages) || mem.roles.cache.has(config.pointsRoleId);
  if (exempt) return false;

  if (s.mentionSpam) {
    if (/@(everyone|here)/.test(text)) { await punishMsg(m, 'ممنوع منشن everyone/here', 5 * 60_000); return true; }
    if (m.mentions.users.size + m.mentions.roles.size >= 5) { await punishMsg(m, 'سبام منشن', 10 * 60_000); return true; }
  }
  if (s.antiInvite && /(discord\.gg|discord(app)?\.com\/invite|dsc\.gg)\/[\w-]+/i.test(text)) { await punishMsg(m, 'ممنوع نشر روابط الدعوات', 5 * 60_000); return true; }
  if (s.antiLinks && /https?:\/\/\S+/i.test(text)) { await punishMsg(m, 'ممنوع نشر الروابط', 0); return true; }
  if (s.antiSpam) {
    const now = Date.now(), arr = (bursts.get(mem.id) || []).filter(x => now - x.t < 20_000);
    arr.push({ t: now, c: text, id: m.id }); bursts.set(mem.id, arr);
    const fast = arr.filter(x => now - x.t < 5000).length;
    const dup = text.length > 3 ? arr.filter(x => x.c === text).length : 0;
    if (fast >= 6 || dup >= 4) {
      bursts.delete(mem.id);
      const recent = await m.channel.messages.fetch({ limit: 30 }).catch(() => null);
      const mine = recent?.filter(x => x.author.id === mem.id && now - x.createdTimestamp < 30_000);
      if (mine?.size) await m.channel.bulkDelete(mine, true).catch(() => {});
      await punishMsg(m, 'سبام', 10 * 60_000);
      return true;
    }
  }
  return false;
}

// ================= Lockdown =================
async function lockdown(guild, on) {
  const lock = db.security.lock;
  const chans = [...guild.channels.cache.values()].filter(c => c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement);
  let n = 0;
  for (const ch of chans) {
    try {
      if (on) {
        if (!(ch.id in lock)) {
          const ow = ch.permissionOverwrites.cache.get(guild.id);
          lock[ch.id] = ow?.allow.has(P.SendMessages) ? 'allow' : ow?.deny.has(P.SendMessages) ? 'deny' : 'null';
        }
        await ch.permissionOverwrites.edit(guild.id, { SendMessages: false }, { reason: 'Lockdown' });
      } else if (ch.id in lock) {
        const st = lock[ch.id];
        await ch.permissionOverwrites.edit(guild.id, { SendMessages: st === 'allow' ? true : st === 'deny' ? false : null }, { reason: 'Unlock' });
        delete lock[ch.id];
      }
      n++; await sleep(250);
    } catch { /* روم ما نقدر نعدله */ }
  }
  save();
  return n;
}

// ================= الاوامر =================
const securityBuilder = new SlashCommandBuilder().setName('security').setDescription('اعدادات الحماية')
  .setDefaultMemberPermissions(P.Administrator)
  .addSubcommand(s => s.setName('status').setDescription('حالة الحماية'))
  .addSubcommand(s => s.setName('toggle').setDescription('تشغيل/ايقاف خاصية')
    .addStringOption(o => o.setName('module').setDescription('الخاصية').setRequired(true)
      .addChoices(...Object.entries(NAMES).map(([value, name]) => ({ name, value }))))
    .addBooleanOption(o => o.setName('enabled').setDescription('تشغيل؟').setRequired(true)))
  .addSubcommand(s => s.setName('punishment').setDescription('عقوبة المخرب')
    .addStringOption(o => o.setName('type').setDescription('العقوبة').setRequired(true)
      .addChoices({ name: 'حظر', value: 'ban' }, { name: 'طرد', value: 'kick' }, { name: 'سحب الرتب فقط', value: 'strip' })))
  .addSubcommand(s => s.setName('accountage').setDescription('اقل عمر حساب مسموح (0 = ايقاف)')
    .addIntegerOption(o => o.setName('days').setDescription('ايام').setRequired(true).setMinValue(0).setMaxValue(60)))
  .addSubcommand(s => s.setName('raidconfig').setDescription('حساسية كشف الهجوم')
    .addIntegerOption(o => o.setName('joins').setDescription('عدد الداخلين').setRequired(true).setMinValue(3).setMaxValue(50))
    .addIntegerOption(o => o.setName('seconds').setDescription('خلال كم ثانية').setRequired(true).setMinValue(3).setMaxValue(120)))
  .addSubcommand(s => s.setName('lockdown').setDescription('قفل/فتح كل الرومات الكتابية')
    .addBooleanOption(o => o.setName('enabled').setDescription('قفل؟').setRequired(true)))
  .addSubcommandGroup(g => g.setName('whitelist').setDescription('القائمة البيضاء (المالك فقط)')
    .addSubcommand(s => s.setName('add').setDescription('اضافة موثوق').addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand(s => s.setName('remove').setDescription('ازالة موثوق').addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true)))
    .addSubcommand(s => s.setName('list').setDescription('عرض الموثوقين')));

const badwordsBuilder = new SlashCommandBuilder().setName('badwords').setDescription('الكلمات الممنوعة (تايم تلقائي)')
  .setDefaultMemberPermissions(P.ManageMessages)
  .addSubcommand(s => s.setName('add').setDescription('اضافة كلمات (تفتح لك مربع تكتب فيه القائمة)'))
  .addSubcommand(s => s.setName('remove').setDescription('حذف كلمة').addStringOption(o => o.setName('word').setDescription('الكلمة').setRequired(true)))
  .addSubcommand(s => s.setName('list').setDescription('عرض الكلمات'))
  .addSubcommand(s => s.setName('timeout').setDescription('مدة التايم بالثواني')
    .addIntegerOption(o => o.setName('seconds').setDescription('ثواني').setRequired(true).setMinValue(5).setMaxValue(86400)));

async function securityCmd(i) {
  const sub = i.options.getSubcommand(), group = i.options.getSubcommandGroup(false);
  const owner = i.user.id === i.guild.ownerId;
  if (group === 'whitelist') {
    if (!owner) return i.reply({ content: '❌ القائمة البيضاء يعدلها مالك السيرفر فقط (عشان حساب ادمن مخترق ما يضيف نفسه).', flags: EPH });
    const wl = db.security.whitelist;
    if (sub === 'list') return i.reply({ content: wl.length ? wl.map(id => `<@${id}>`).join('\n') : 'ما فيه موثوقين (غير المالك والبوت).', flags: EPH, allowedMentions: { parse: [] } });
    const u = i.options.getUser('user');
    if (sub === 'add' && !wl.includes(u.id)) wl.push(u.id);
    if (sub === 'remove') db.security.whitelist = wl.filter(x => x !== u.id);
    save();
    return i.reply({ content: `✅ تم (${sub}) ${u}`, flags: EPH, allowedMentions: { parse: [] } });
  }
  if (!isTrusted(i.guild, i.user.id)) return i.reply({ content: '❌ هذا الامر للمالك والموثوقين فقط.', flags: EPH });

  if (sub === 'status') {
    const s = S();
    return i.reply({ flags: EPH, embeds: [new EmbedBuilder().setColor(config.color).setTitle('🛡️ حالة الحماية')
      .setDescription(Object.entries(NAMES).map(([k, n]) => `${s[k] ? '✅' : '❌'} ${n}`).join('\n'))
      .addFields({ name: 'العقوبة', value: s.punishment, inline: true }, { name: 'اقل عمر حساب', value: `${s.minAccountAgeDays} يوم`, inline: true },
        { name: 'كشف الهجوم', value: `${s.raidJoins} خلال ${s.raidSeconds} ث`, inline: true },
        { name: 'الموثوقين', value: `${db.security.whitelist.length}`, inline: true },
        { name: 'كلمات ممنوعة', value: `${db.security.badwords.length}`, inline: true },
        { name: 'وضع الهجوم', value: db.security.raid.until > Date.now() ? `🔴 فعّال حتى <t:${Math.floor(db.security.raid.until / 1000)}:R>` : '🟢 طبيعي', inline: true })] });
  }
  if (sub === 'toggle') { db.security.settings[i.options.getString('module')] = i.options.getBoolean('enabled'); save(); return i.reply({ content: '✅ تم.', flags: EPH }); }
  if (sub === 'punishment') { db.security.settings.punishment = i.options.getString('type'); save(); return i.reply({ content: '✅ تم.', flags: EPH }); }
  if (sub === 'accountage') { db.security.settings.minAccountAgeDays = i.options.getInteger('days'); save(); return i.reply({ content: '✅ تم.', flags: EPH }); }
  if (sub === 'raidconfig') {
    Object.assign(db.security.settings, { raidJoins: i.options.getInteger('joins'), raidSeconds: i.options.getInteger('seconds') }); save();
    return i.reply({ content: '✅ تم.', flags: EPH });
  }
  if (sub === 'lockdown') {
    await i.deferReply({ flags: EPH });
    const on = i.options.getBoolean('enabled'), n = await lockdown(i.guild, on);
    return i.editReply(on ? `🔒 تم قفل ${n} روم.` : `🔓 تم فتح ${n} روم.`);
  }
}

async function badwordsCmd(i) {
  const ok = i.memberPermissions.has(P.Administrator) || i.member.roles.cache.has(config.pointsRoleId) || isTrusted(i.guild, i.user.id);
  if (!ok) return i.reply({ content: '❌ ما عندك صلاحية.', flags: EPH });
  const sub = i.options.getSubcommand();
  if (sub === 'add') {
    return i.showModal(new ModalBuilder().setCustomId('bw_add').setTitle('اضافة كلمات ممنوعة').addComponents(
      new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('words').setLabel('الكلمات (افصل بفاصلة او - او سطر جديد)')
        .setPlaceholder('كل - زق - عبد - سد').setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(2000))));
  }
  if (sub === 'remove') {
    const w = norm(i.options.getString('word')), before = db.security.badwords.length;
    db.security.badwords = db.security.badwords.filter(x => norm(x) !== w); save();
    return i.reply({ content: db.security.badwords.length < before ? '✅ انحذفت.' : '⚠️ الكلمة مو موجودة.', flags: EPH });
  }
  if (sub === 'timeout') { db.security.settings.badwordTimeoutSec = i.options.getInteger('seconds'); save(); return i.reply({ content: '✅ تم.', flags: EPH }); }
  return i.reply({ flags: EPH, embeds: [new EmbedBuilder().setColor(config.color).setTitle(`🚫 الكلمات الممنوعة (${db.security.badwords.length})`)
    .setDescription(db.security.badwords.map(w => `\`${w}\``).join(' • ') || 'ما فيه كلمات.').setFooter({ text: `التايم: ${S().badwordTimeoutSec} ثانية` })] });
}

async function route(i) {
  if (i.isChatInputCommand()) {
    if (i.commandName === 'security') { await securityCmd(i); return true; }
    if (i.commandName === 'badwords') { await badwordsCmd(i); return true; }
  }
  if (i.isModalSubmit() && i.customId === 'bw_add') {
    const add = i.fields.getTextInputValue('words').split(/[,،\n\-–—]+/).map(w => w.trim()).filter(Boolean);
    const have = new Set(db.security.badwords.map(norm));
    let n = 0;
    for (const w of add) if (!have.has(norm(w)) && norm(w)) { db.security.badwords.push(w); have.add(norm(w)); n++; }
    save();
    await i.reply({ content: `✅ انضافت ${n} كلمة (المجموع ${db.security.badwords.length}).`, flags: EPH });
    return true;
  }
  return false;
}

module.exports = { builders: [securityBuilder, badwordsBuilder], route, onAudit, onJoin, onMessage, punish, lockdown };
