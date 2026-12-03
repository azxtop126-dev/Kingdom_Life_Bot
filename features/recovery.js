const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, SlashCommandBuilder, PermissionFlagsBits: P,
  MessageFlags, AttachmentBuilder,
} = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');
const { log } = require('./logger');
const { DANGEROUS, isTrusted } = require('./trust');

db.recovery ??= { dm: { guildId: null, done: [], failed: 0 }, pending: null, frozenUntil: 0 };
const EPH = MessageFlags.Ephemeral;
const GRAY = 0x99aab5;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DIR = path.join(__dirname, '..', 'data', 'backups');
const MSG_FILE = path.join(__dirname, '..', 'data', 'messages.json');
fs.mkdirSync(DIR, { recursive: true });
let client = null;

// ---------- مخزن الرسائل (آخر N رسالة لكل روم) ----------
const MAX_BUF = 100;
const msgBuf = new Map();
let msgDirty = false;
try {
  if (fs.existsSync(MSG_FILE)) for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(MSG_FILE, 'utf8')))) msgBuf.set(k, v);
} catch (e) { console.error('messages.json', e.message); }
function flushMsgs() {
  if (!msgDirty) return;
  msgDirty = false;
  fs.writeFileSync(MSG_FILE + '.tmp', JSON.stringify(Object.fromEntries(msgBuf)));
  fs.renameSync(MSG_FILE + '.tmp', MSG_FILE);
}
setInterval(flushMsgs, 120_000);
process.on('exit', flushMsgs);

const isTicket = id => Object.values(db.tickets).some(t => t.channelId === id);
function onMessage(m) {
  if (!m.guild || m.guild.id !== config.guildId || m.author.bot || m.system || isTicket(m.channelId)) return;
  const arr = msgBuf.get(m.channelId) || [];
  arr.push({
    i: m.id, a: (m.member?.displayName || m.author.username).slice(0, 80), av: m.author.displayAvatarURL({ size: 128, extension: 'png' }),
    c: (m.content || '').slice(0, 1800), at: m.createdTimestamp,
    e: m.embeds.slice(0, 3).map(e => e.toJSON()), att: [...m.attachments.values()].map(x => x.name).slice(0, 5),
  });
  while (arr.length > MAX_BUF) arr.shift();
  msgBuf.set(m.channelId, arr); msgDirty = true;
}
function onDelete(m) {
  const arr = msgBuf.get(m.channelId);
  if (!arr) return;
  const n = arr.filter(x => x.i !== m.id);
  if (n.length !== arr.length) { msgBuf.set(m.channelId, n); msgDirty = true; }
}
function onEdit(_old, m) {
  const x = msgBuf.get(m.channelId)?.find(y => y.i === m.id);
  if (x && m.content != null) { x.c = m.content.slice(0, 1800); msgDirty = true; }
}

// ---------- النسخ الاحتياطي ----------
const files = () => fs.readdirSync(DIR).filter(f => /^backup-\d+\.json$/.test(f)).sort();
function latest() {
  const f = files().pop();
  if (!f) return null;
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return null; }
}
function writeBackup(b) {
  fs.writeFileSync(path.join(DIR, `backup-${b.at}.json`), JSON.stringify(b));
  const all = files();
  while (all.length > 8) fs.unlinkSync(path.join(DIR, all.shift()));
}

let iconCache = { hash: null, b64: null };
async function getIcon(guild) {
  if (!guild.icon) return null;
  if (iconCache.hash === guild.icon) return iconCache.b64;
  try {
    const res = await fetch(guild.iconURL({ extension: 'png', size: 1024 }));
    iconCache = { hash: guild.icon, b64: Buffer.from(await res.arrayBuffer()).toString('base64') };
  } catch { /* نبقى على القديم */ }
  return iconCache.b64;
}

async function buildBackup(guild) {
  await guild.channels.fetch(); await guild.roles.fetch();
  const roles = [...guild.roles.cache.values()].filter(r => r.id !== guild.id).map(r => ({
    id: r.id, name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable,
    permissions: r.permissions.bitfield.toString(), position: r.position, managed: r.managed }));
  const channels = [...guild.channels.cache.values()].filter(c => !c.isThread() && !isTicket(c.id)).map(c => ({
    id: c.id, name: c.name, type: c.type, parentId: c.parentId, position: c.rawPosition, topic: c.topic ?? null,
    nsfw: !!c.nsfw, rateLimit: c.rateLimitPerUser ?? 0, bitrate: c.bitrate ?? null, userLimit: c.userLimit ?? null,
    overwrites: [...c.permissionOverwrites.cache.values()].map(o => ({ id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() })) }));
  const members = [], memberRoles = {};
  for (const m of guild.members.cache.values()) {
    if (m.user.bot) continue;
    members.push(m.id);
    const rs = [...m.roles.cache.filter(r => r.id !== guild.id && !r.managed).keys()];
    if (rs.length) memberRoles[m.id] = rs;
  }
  return {
    v: 1, at: Date.now(), guildId: guild.id, name: guild.name, iconB64: await getIcon(guild),
    verificationLevel: guild.verificationLevel, defaultMessageNotifications: guild.defaultMessageNotifications,
    explicitContentFilter: guild.explicitContentFilter, everyonePerms: guild.roles.everyone.permissions.bitfield.toString(),
    roles, channels, members, memberRoles,
  };
}

async function autoBackup(force = false) {
  const g = client?.guilds.cache.get(config.guildId);
  if (!g) return null;
  if (!force && db.recovery.frozenUntil > Date.now()) return null;
  const b = await buildBackup(g), prev = latest();
  if (!force && prev && (b.channels.length < prev.channels.length * 0.6 || b.roles.length < prev.roles.length * 0.6)) {
    freeze();
    log(g, 'backup', new EmbedBuilder().setColor(GRAY).setTitle('⚠️ تم تخطي النسخة الاحتياطية')
      .setDescription('اكتشفت نقص مفاجئ كبير في الرومات/الرتب، فما استبدلت النسخة السليمة. النسخ التلقائي متوقف 6 ساعات.'));
    return null;
  }
  writeBackup(b);
  return b;
}
function freeze() { db.recovery.frozenUntil = Date.now() + 6 * 3600_000; save(); }
let schedTimer = null;
function scheduleBackup() { clearTimeout(schedTimer); schedTimer = setTimeout(() => autoBackup().catch(console.error), 20_000); }

// ---------- بناء الرومات والرتب ----------
const TEXTY = [0, 5, 15, 16];
function overwritesFor(g, c, roleMap) {
  return c.overwrites.map(o => {
    const id = o.type === 0 ? roleMap.get(o.id) : (g.members.cache.has(o.id) ? o.id : null);
    return id ? { id, type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) } : null;
  }).filter(Boolean);
}
async function makeChannel(g, c, parentId, roleMap) {
  const base = { name: c.name, type: c.type, parent: parentId || undefined, permissionOverwrites: overwritesFor(g, c, roleMap), reason: 'Recovery' };
  if (TEXTY.includes(c.type)) { base.topic = c.topic || undefined; base.nsfw = c.nsfw; if (c.rateLimit) base.rateLimitPerUser = c.rateLimit; }
  if (c.type === 2 || c.type === 13) { base.bitrate = Math.min(c.bitrate || 64000, g.maximumBitrate); if (c.userLimit) base.userLimit = c.userLimit; }
  try { return await g.channels.create(base); }
  catch (e) {
    const fb = { 5: 0, 15: 0, 16: 0, 13: 2 }[c.type];       // السيرفر الجديد ممكن ما يدعم المجتمع/الستيج
    if (fb === undefined) throw e;
    return g.channels.create({ ...base, type: fb });
  }
}

const cleanEmbed = e => {
  const o = {};
  for (const k of ['title', 'description', 'url', 'color', 'timestamp']) if (e[k]) o[k] = e[k];
  if (e.fields?.length) o.fields = e.fields.slice(0, 10);
  if (e.author?.name) o.author = { name: e.author.name };
  if (e.footer?.text) o.footer = { text: e.footer.text };
  if (e.image?.url) o.image = { url: e.image.url };
  if (e.thumbnail?.url) o.thumbnail = { url: e.thumbnail.url };
  return o;
};

async function replay(ch, list, limit) {
  const msgs = (list || []).slice(-limit);
  if (!msgs.length || ![0, 5].includes(ch.type)) return 0;
  const wh = await ch.createWebhook({ name: 'Recovery' }).catch(() => null);
  if (!wh) return 0;
  let n = 0;
  for (const m of msgs) {
    const date = new Date(m.at).toISOString().slice(0, 16).replace('T', ' ');
    const content = `-# ${date}\n${m.c || ''}${m.att?.length ? '\n' + m.att.map(x => `📎 ${x}`).join('\n') : ''}`.slice(0, 2000);
    const payload = { content, username: m.a || 'عضو', avatarURL: m.av, embeds: (m.e || []).map(cleanEmbed), allowedMentions: { parse: [] } };
    const sent = await wh.send(payload).then(() => true).catch(() => wh.send({ ...payload, username: 'عضو' }).then(() => true).catch(() => false));
    if (sent) n++;
    await sleep(450);
  }
  await wh.delete().catch(() => {});
  return n;
}

// ---------- استرجاع رومة / رتبة واحدة انحذفت (من الحماية) ----------
async function restoreDeletedChannel(guild, id) {
  const b = latest();
  const c = b?.channels.find(x => x.id === id);
  if (!c || guild.id !== b.guildId) return;
  const roleMap = new Map(b.roles.filter(r => guild.roles.cache.has(r.id)).map(r => [r.id, r.id]));
  roleMap.set(guild.id, guild.id);
  const parent = c.parentId && guild.channels.cache.has(c.parentId) ? c.parentId : null;
  const ch = await makeChannel(guild, c, parent, roleMap);
  if (c.position != null) await ch.setPosition(c.position).catch(() => {});
  await replay(ch, msgBuf.get(c.id), config.restoreMessagesPerChannel);
  log(guild, 'security', new EmbedBuilder().setColor(config.color).setTitle('♻️ تم استرجاع روم محذوف').setDescription(`${ch} (${c.name})`));
}
async function restoreDeletedRole(guild, id) {
  const b = latest();
  const r = b?.roles.find(x => x.id === id);
  if (!r || r.managed || guild.id !== b.guildId) return;
  const role = await guild.roles.create({ name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: BigInt(r.permissions), reason: 'Recovery' });
  // نرجع الرتبة لأصحابها حسب النسخة
  let n = 0;
  for (const [uid, rs] of Object.entries(b.memberRoles)) {
    if (!rs.includes(id)) continue;
    const m = guild.members.cache.get(uid);
    if (m && await m.roles.add(role, 'Recovery').then(() => true).catch(() => false)) n++;
    await sleep(300);
  }
  log(guild, 'security', new EmbedBuilder().setColor(config.color).setTitle('♻️ تم استرجاع رتبة محذوفة').setDescription(`${role} — رجعت لـ ${n} عضو`));
}

// ---------- الاسترجاع الكامل ----------
async function restoreStructure(g, b, say, same) {
  const me = await g.members.fetchMe();
  const top = me.roles.highest.position;
  await g.roles.fetch(); await g.channels.fetch();

  // 1) اسم + صورة + اعدادات
  await g.setName(b.name).then(() => say(`✅ اسم السيرفر: ${b.name}`)).catch(e => say(`⚠️ الاسم: ${e.message}`));
  if (b.iconB64) await g.setIcon(Buffer.from(b.iconB64, 'base64')).then(() => say('✅ صورة السيرفر')).catch(e => say(`⚠️ الصورة: ${e.message}`));
  await g.edit({ verificationLevel: b.verificationLevel, defaultMessageNotifications: b.defaultMessageNotifications, explicitContentFilter: b.explicitContentFilter }).catch(() => {});

  // 2) الرتب (من الاعلى للادنى عشان الترتيب يطلع صح)
  const roleMap = new Map([[b.guildId, g.id]]);
  const sorted = b.roles.filter(r => !r.managed).sort((x, y) => y.position - x.position);
  let made = 0, fixed = 0;
  for (const r of sorted) {
    let role = same ? g.roles.cache.get(r.id) : null;
    role ??= g.roles.cache.find(x => x.name === r.name && !x.managed && x.id !== g.id);
    const data = { name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: BigInt(r.permissions), reason: 'Recovery' };
    try {
      if (role) { if (role.position < top) { await role.edit(data); fixed++; } }
      else { role = await g.roles.create(data); made++; }
    } catch (e) { say(`⚠️ رتبة ${r.name}: ${e.message}`); }
    if (role) roleMap.set(r.id, role.id);
  }
  await g.roles.everyone.setPermissions(BigInt(b.everyonePerms)).catch(() => {});
  try {
    let pos = top - 1;
    const arr = sorted.map(r => g.roles.cache.get(roleMap.get(r.id))).filter(r => r && !r.managed && r.position < top).map(role => ({ role, position: Math.max(1, pos--) }));
    await g.roles.setPositions(arr);
  } catch { /* الترتيب افضل جهد */ }
  say(`✅ الرتب: ${made} انشئت، ${fixed} انصلحت`);

  // 3) الرومات
  const catMap = new Map();
  const createdList = [];
  let cMade = 0, cFixed = 0;
  const parentOf = c => (c.parentId ? catMap.get(c.parentId) : undefined);
  const ordered = [...b.channels.filter(c => c.type === 4).sort((x, y) => x.position - y.position),
    ...b.channels.filter(c => c.type !== 4).sort((x, y) => x.position - y.position)];
  for (const c of ordered) {
    try {
      let ch = same ? g.channels.cache.get(c.id) : null;
      ch ??= g.channels.cache.find(x => x.name === c.name && x.type === c.type && (x.parentId || null) === (parentOf(c) || null)
        && !createdList.some(z => z.ch.id === x.id));
      if (ch) {
        await ch.edit({ name: c.name, parent: c.type === 4 ? undefined : (parentOf(c) ?? null), permissionOverwrites: overwritesFor(g, c, roleMap) }).catch(() => {});
        cFixed++;
      } else {
        ch = await makeChannel(g, c, parentOf(c), roleMap);
        createdList.push({ ch, c }); cMade++;
      }
      if (c.type === 4) catMap.set(c.id, ch.id);
    } catch (e) { say(`⚠️ روم ${c.name}: ${e.message}`); }
  }
  say(`✅ الرومات: ${cMade} انشئت، ${cFixed} انصلحت`);
  return { roleMap, createdList };
}

async function cleanupExtra(g, b, keepId, say) {
  const keep = new Set(b.channels.map(c => c.id));
  const ticketCats = new Set(Object.values(db.settings.categories || {}));
  const extra = [...g.channels.cache.values()].filter(c => !c.isThread() && !keep.has(c.id) && !isTicket(c.id) && !ticketCats.has(c.id) && c.id !== keepId);
  for (const c of extra) { await c.delete('Recovery: روم مو في النسخة').catch(() => {}); await sleep(300); }
  say(`🧹 انحذف ${extra.length} روم جديد مو في النسخة`);
}
function extraChannels(g, b, keepId) {
  const keep = new Set(b.channels.map(c => c.id));
  const ticketCats = new Set(Object.values(db.settings.categories || {}));
  return [...g.channels.cache.values()].filter(c => !c.isThread() && !keep.has(c.id) && !isTicket(c.id) && !ticketCats.has(c.id) && c.id !== keepId);
}

async function unbanLegit(g, b, say) {
  const bans = await g.bans.fetch().catch(() => null);
  if (!bans) return;
  const were = new Set(b.members);
  let n = 0;
  for (const ban of bans.values()) {
    if (!were.has(ban.user.id)) continue;          // كان عضو وقت النسخة = انحظر بعدها (غالباً من المخرب)
    if (await g.bans.remove(ban.user.id, 'Recovery').then(() => true).catch(() => false)) n++;
    await sleep(400);
  }
  say(`✅ فك حظر ${n} عضو كانوا اعضاء وقت النسخة`);
}

async function dmPhase(g, b, say) {
  const chId = config.recoveryInviteChannelId;
  const ich = await client.channels.fetch(chId).catch(() => null);
  if (!ich?.createInvite) throw new Error(`روم الدعوة (${chId}) غير موجود او البوت ما يشوفه`);
  const inv = await ich.createInvite({ maxAge: 0, maxUses: 0, unique: true, reason: 'Recovery' });
  await ich.send({ embeds: [new EmbedBuilder().setColor(config.color).setTitle('🔗 رابط السيرفر الجديد').setDescription(inv.url)] }).catch(() => {});
  say(`✅ انشئ رابط الدعوة ونزل في <#${chId}>`);

  await ich.guild.members.fetch().catch(() => {});
  const dm = db.recovery.dm;
  if (dm.guildId !== ich.guild.id) { dm.guildId = ich.guild.id; dm.done = []; dm.failed = 0; }
  const done = new Set(dm.done);
  const targets = b.members.filter(id => !done.has(id) && !ich.guild.members.cache.has(id) && id !== client.user.id);
  say(`📨 بدأ ارسال الرسائل لـ ${targets.length} عضو (بطيء عمداً: ~1.5 ثانية لكل واحد)`);
  let ok = 0, fail = 0;
  for (const [n, id] of targets.entries()) {
    const user = await client.users.fetch(id).catch(() => null);
    let sent = false;
    if (user) {
      try {
        await user.send({
          content: `<@${id}>`,
          embeds: [new EmbedBuilder().setColor(config.color).setTitle(`📢 ${b.name}`)
            .setDescription(`المعذره تهكرنا، حياك هذا رابط السيرفر الجديد:\n${inv.url}`).setTimestamp()],
        });
        sent = true;
      } catch (e) { if (e.code === 40003) await sleep(30_000); }
    }
    if (sent) { ok++; dm.done.push(id); } else { fail++; dm.failed++; }
    if ((n + 1) % 25 === 0) { save(); say(`📨 ${n + 1}/${targets.length} — ✅ ${ok} | ❌ ${fail}`); }
    await sleep(1500);
  }
  save();
  return { ok, fail, url: inv.url };
}

async function runRecovery(i, mode) {
  const g = i.guild, b = latest(), same = g.id === b.guildId, lines = [];
  const say = async t => {
    lines.push(t); console.log('[recovery]', t);
    await i.editReply({ content: '', embeds: [new EmbedBuilder().setColor(config.color).setTitle('🆘 جاري الاسترجاع...').setDescription(lines.slice(-14).join('\n').slice(0, 3900))], components: [] }).catch(() => {});
  };
  await say(`بدأت العملية (${mode}) على ${g.name}`);
  try {
    if (mode !== 'dm') {
      await g.members.fetch().catch(() => {});
      const { roleMap, createdList } = await restoreStructure(g, b, say, same);
      if (same) { await cleanupExtra(g, b, i.channelId, say); await unbanLegit(g, b, say); }
      else {
        db.recovery.pending = { guildId: g.id, roleMap: Object.fromEntries(roleMap), memberRoles: b.memberRoles, since: Date.now() }; save();
        await say('✅ جهزت اعادة الرتب تلقائياً لكل عضو يدخل بالرابط');
      }
      let total = 0;
      for (const { ch, c } of createdList) {
        const n = await replay(ch, msgBuf.get(c.id), config.restoreMessagesPerChannel);
        total += n;
      }
      if (total) await say(`✅ رجعت ${total} رسالة داخل الرومات المسترجعة`);
    }
    if (mode !== 'restore') {
      const r = await dmPhase(g, b, say);
      await say(`📨 انتهى الارسال: وصلت ${r.ok} • ما وصلت ${r.fail} (الخاص مقفل غالباً)`);
    }
    await say('🎉 انتهت العملية');
  } catch (e) { console.error(e); await say(`❌ توقفت العملية: ${e.message}`); }
  const summary = lines.join('\n').slice(0, 3900);
  i.user.send({ embeds: [new EmbedBuilder().setColor(config.color).setTitle('🆘 تقرير الاسترجاع').setDescription(summary)] }).catch(() => {});
  log(g, 'security', new EmbedBuilder().setColor(config.color).setTitle('🆘 تقرير الاسترجاع').setDescription(summary));
}

// رجوع الرتب القديمة لمن يدخل السيرفر الجديد
async function onJoin(member) {
  const p = db.recovery.pending;
  if (!p || member.guild.id !== p.guildId) return;
  const olds = p.memberRoles[member.id];
  if (!olds) return;
  const ids = [], skipped = [];
  for (const o of olds) {
    const role = member.guild.roles.cache.get(p.roleMap[o]);
    if (!role || role.managed) continue;
    if (role.permissions.any(DANGEROUS) && !isTrusted(member.guild, member.id)) { skipped.push(role.name); continue; }
    ids.push(role.id);
  }
  if (ids.length) await member.roles.add(ids, 'Recovery: رتبك القديمة').catch(() => {});
  if (skipped.length) log(member.guild, 'security', new EmbedBuilder().setColor(GRAY).setTitle('⚠️ رتب خطيرة تحتاج يدوي')
    .setDescription(`${member} كان عنده: ${skipped.join('، ')}\nما انعطت تلقائياً للأمان.`));
}

// ---------- الاوامر / الازرار ----------
const backupBuilder = new SlashCommandBuilder().setName('backup').setDescription('النسخ الاحتياطي للسيرفر')
  .setDefaultMemberPermissions(P.Administrator)
  .addSubcommand(s => s.setName('create').setDescription('انشاء نسخة الان'))
  .addSubcommand(s => s.setName('status').setDescription('حالة النسخ'))
  .addSubcommand(s => s.setName('export').setDescription('ارسال النسخة لك بالخاص (ملف)'))
  .addSubcommand(s => s.setName('import').setDescription('استيراد نسخة (من ملف export)')
    .addAttachmentOption(o => o.setName('file').setDescription('ملف .json.gz').setRequired(true)));
const recoveryBuilder = new SlashCommandBuilder().setName('recovery').setDescription('زر الطوارئ (استرجاع السيرفر)')
  .setDefaultMemberPermissions(P.Administrator)
  .addSubcommand(s => s.setName('panel').setDescription('ارسال لوحة الطوارئ في هذا الروم'))
  .addSubcommand(s => s.setName('reset').setDescription('تصفير قائمة من وصلتهم رسالة (لاعادة الارسال للكل)'));

const canRecover = i => i.user.id === i.guild.ownerId || db.security.whitelist.includes(i.user.id);
const pending = new Map();

async function exportBundle() {
  const b = latest();
  if (!b) return null;
  const gz = zlib.gzipSync(JSON.stringify({ backup: b, messages: Object.fromEntries(msgBuf) }));
  return new AttachmentBuilder(gz, { name: `server-backup-${b.at}.json.gz` });
}

async function backupCmd(i) {
  if (!canRecover(i)) return i.reply({ content: '❌ للمالك والموثوقين فقط.', flags: EPH });
  const sub = i.options.getSubcommand();
  await i.deferReply({ flags: EPH });
  if (sub === 'create') {
    const b = await autoBackup(true);
    return i.editReply(b ? `✅ تمت النسخة: ${b.channels.length} روم، ${b.roles.length} رتبة، ${b.members.length} عضو.` : '❌ ما قدرت (السيرفر الرئيسي GUILD_ID غير موجود).');
  }
  if (sub === 'status') {
    const b = latest();
    if (!b) return i.editReply('ما فيه نسخ بعد.');
    const msgs = [...msgBuf.values()].reduce((a, x) => a + x.length, 0);
    return i.editReply({ embeds: [new EmbedBuilder().setColor(config.color).setTitle('💾 حالة النسخ الاحتياطي')
      .addFields({ name: 'آخر نسخة', value: `<t:${Math.floor(b.at / 1000)}:R>`, inline: true }, { name: 'الرومات', value: `${b.channels.length}`, inline: true },
        { name: 'الرتب', value: `${b.roles.length}`, inline: true }, { name: 'الاعضاء', value: `${b.members.length}`, inline: true },
        { name: 'رسائل محفوظة', value: `${msgs}`, inline: true }, { name: 'عدد النسخ', value: `${files().length}`, inline: true },
        { name: 'النسخ التلقائي', value: db.recovery.frozenUntil > Date.now() ? `⏸️ متوقف حتى <t:${Math.floor(db.recovery.frozenUntil / 1000)}:R>` : '▶️ شغال', inline: true })] });
  }
  if (sub === 'export') {
    const f = await exportBundle();
    if (!f) return i.editReply('ما فيه نسخة.');
    const ok = await i.user.send({ content: '💾 نسخة السيرفر (احتفظ فيها خارج ديسكورد).', files: [f] }).then(() => true).catch(() => false);
    return i.editReply(ok ? '✅ وصلتك بالخاص.' : '❌ ما قدرت أرسلها (خاصك مقفل او الملف كبير).');
  }
  if (sub === 'import') {
    const att = i.options.getAttachment('file');
    try {
      const buf = Buffer.from(await (await fetch(att.url)).arrayBuffer());
      const raw = att.name.endsWith('.gz') ? zlib.gunzipSync(buf) : buf;
      const { backup, messages } = JSON.parse(raw.toString('utf8'));
      if (!backup?.guildId || !Array.isArray(backup.roles) || !Array.isArray(backup.channels)) throw new Error('ملف غير صالح');
      backup.at = Date.now();
      writeBackup(backup);
      for (const [k, v] of Object.entries(messages || {})) msgBuf.set(k, v);
      msgDirty = true;
      return i.editReply(`✅ تم الاستيراد: ${backup.channels.length} روم، ${backup.roles.length} رتبة، ${backup.members.length} عضو.`);
    } catch (e) { return i.editReply(`❌ فشل الاستيراد: ${e.message}`); }
  }
}

async function recoveryCmd(i) {
  if (!canRecover(i)) return i.reply({ content: '❌ للمالك والموثوقين فقط.', flags: EPH });
  if (i.options.getSubcommand() === 'reset') { db.recovery.dm = { guildId: null, done: [], failed: 0 }; save(); return i.reply({ content: '✅ تم التصفير.', flags: EPH }); }
  await i.channel.send({
    embeds: [new EmbedBuilder().setColor(config.color).setTitle('🆘 لوحة الطوارئ')
      .setDescription('تُستخدم فقط عند اختراق او تخريب السيرفر.\n\n**استرجاع كامل:** يرجّع الرومات والرتب واسم وصورة السيرفر والرسائل + يرسل لكل الاعضاء رابط السيرفر الجديد.\n**ترميم فقط:** بدون رسائل الخاص.\n**رسالة الاعضاء فقط:** بدون ترميم.\n\n> متاح للمالك والموثوقين فقط.')],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('rec_full').setLabel('استرجاع كامل (طوارئ)').setStyle(ButtonStyle.Primary).setEmoji('🆘'),
      new ButtonBuilder().setCustomId('rec_restore').setLabel('ترميم السيرفر فقط').setStyle(ButtonStyle.Secondary).setEmoji('🛠️'),
      new ButtonBuilder().setCustomId('rec_dm').setLabel('رسالة الاعضاء فقط').setStyle(ButtonStyle.Secondary).setEmoji('📨'))],
  });
  return i.reply({ content: '✅ تم ارسال اللوحة.', flags: EPH });
}

async function button(i) {
  if (!canRecover(i)) return i.reply({ content: '❌ هذا الزر للمالك والموثوقين فقط.', flags: EPH });
  const [kind, key] = i.customId.split(':');
  const b = latest();

  if (kind === 'rec_cancel') { pending.delete(key); return i.update({ content: 'تم الالغاء.', embeds: [], components: [] }); }

  if (kind === 'rec_go') {
    const p = pending.get(key);
    if (!p || p.by !== i.user.id || !b) return i.update({ content: '⌛ انتهت صلاحية التأكيد، اضغط الزر من جديد.', embeds: [], components: [] });
    pending.delete(key);
    await i.update({ content: '', embeds: [new EmbedBuilder().setColor(config.color).setDescription('⏳ بدأ الاسترجاع...')], components: [] });
    return void runRecovery(i, p.mode);        // يشتغل بالخلفية
  }

  // rec_full / rec_restore / rec_dm
  if (!b) return i.reply({ content: '❌ ما فيه نسخة احتياطية محفوظة. استخدم `/backup import` او `/backup create`.', flags: EPH });
  const mode = { rec_full: 'full', rec_restore: 'restore', rec_dm: 'dm' }[kind];
  if (!mode) return;
  await i.deferReply({ flags: EPH });
  const g = i.guild, same = g.id === b.guildId;
  await g.members.fetch().catch(() => {});
  const extra = same && mode !== 'dm' ? extraChannels(g, b, i.channelId) : [];
  const dmCount = mode === 'restore' ? 0 : b.members.filter(id => !db.recovery.dm.done.includes(id) && !g.members.cache.has(id)).length;
  const msgs = [...msgBuf.values()].reduce((a, x) => a + x.length, 0);
  const key2 = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  pending.set(key2, { mode, by: i.user.id }); setTimeout(() => pending.delete(key2), 5 * 60_000);
  const lines = [`📅 النسخة: <t:${Math.floor(b.at / 1000)}:f> (من **${b.name}**)`, `📍 الهدف: **${g.name}** ${same ? '(نفس السيرفر الاصلي)' : '(سيرفر جديد)'}`];
  if (mode !== 'dm') lines.push(`🛠️ يرجع: ${b.roles.filter(r => !r.managed).length} رتبة • ${b.channels.length} روم • اسم وصورة السيرفر • حتى ${config.restoreMessagesPerChannel} رسالة لكل روم مسترجع (المحفوظ ${msgs})`);
  if (same && mode !== 'dm') lines.push(`🧹 **سيُحذف ${extra.length} روم** مو موجود في النسخة${extra.length ? ':\n' + extra.slice(0, 15).map(c => `• ${c.name}`).join('\n') + (extra.length > 15 ? '\n…' : '') : ''}`);
  if (!same && mode !== 'dm') lines.push('👥 الرتب القديمة ترجع تلقائياً لكل عضو يدخل بالرابط (الرتب الخطيرة للموثوقين فقط)');
  if (mode !== 'restore') lines.push(`📨 رسالة الرابط لـ **${dmCount}** عضو، والرابط من روم <#${config.recoveryInviteChannelId}>`);
  return i.editReply({
    embeds: [new EmbedBuilder().setColor(config.color).setTitle('⚠️ تأكيد الاسترجاع').setDescription(lines.join('\n'))],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`rec_go:${key2}`).setLabel('تأكيد وتنفيذ').setStyle(ButtonStyle.Primary).setEmoji('✅'),
      new ButtonBuilder().setCustomId(`rec_cancel:${key2}`).setLabel('الغاء').setStyle(ButtonStyle.Secondary))],
  });
}

async function route(i) {
  if (i.isChatInputCommand()) {
    if (i.commandName === 'backup') { await backupCmd(i); return true; }
    if (i.commandName === 'recovery') { await recoveryCmd(i); return true; }
  }
  if (i.isButton() && i.customId.startsWith('rec_')) { await button(i); return true; }
  return false;
}

async function init(c) {
  client = c;
  const g = c.guilds.cache.get(config.guildId);
  if (!g) return console.warn('GUILD_ID غير صحيح: النسخ الاحتياطي معطّل');
  await g.members.fetch().catch(() => {});
  setTimeout(() => autoBackup().catch(console.error), 60_000);
  setInterval(() => autoBackup().catch(console.error), config.backupIntervalMin * 60_000);
  if (config.autoExport) setInterval(async () => {        // نسخة يومية للمالك بالخاص (خارج السيرفر)
    const f = await exportBundle();
    const owner = await g.fetchOwner().catch(() => null);
    if (f && owner) owner.send({ content: '💾 نسخة يومية من السيرفر — احتفظ فيها.', files: [f] }).catch(() => {});
  }, 24 * 3600_000);
}

module.exports = {
  builders: [backupBuilder, recoveryBuilder], route, init, onMessage, onDelete, onEdit, onJoin,
  freeze, scheduleBackup, restoreDeletedChannel, restoreDeletedRole,
};
