const { EmbedBuilder } = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');
const { rand, fmtDur } = require('../utils');

const entry = id => (db.activity[id] ??= { msgs: 0, textXp: 0, voiceSec: 0, voiceXp: 0, last: 0 });
const isStaff = m => !!m && config.staffRoleIds.some(r => m.roles.cache.has(r));
const sessions = new Map();

function onMessage(m) {
  if (m.author.bot || !m.guild || !isStaff(m.member)) return;
  const e = entry(m.author.id);
  const now = Date.now();
  if (now - (e.lastMsgAt || 0) < 3000) return;   // حماية بسيطة من السبام: رسالة كل 3 ثواني تنحسب
  e.lastMsgAt = now;
  e.msgs++;

  // كل 1000 رسالة = نقطة (العد يكمل من اللي عنده، بدون رجعي)
  e.rewardedMsgs ??= Math.floor((e.msgs - 1) / config.msgsPerPoint);
  const due = Math.floor(e.msgs / config.msgsPerPoint) - e.rewardedMsgs;
  if (due > 0) {
    e.rewardedMsgs += due;
    const milestone = e.rewardedMsgs * config.msgsPerPoint;
    require('./points').applyPoints({
      targetId: m.author.id, byId: m.client.user.id, type: 'give', amount: due,
      reason: `الوصول إلى ${milestone} رسالة`,
    });
    if (config.pointsLogChannelId) {
      m.guild.channels.fetch(config.pointsLogChannelId).then(ch => ch?.send({
        embeds: [new EmbedBuilder().setColor(0x57f287).setTitle('💬 نقطة تفاعل')
          .setDescription(`${m.author} وصل **${milestone}** رسالة وحصل على **${due}** نقطة.`)],
        allowedMentions: { parse: [] },
      })).catch(() => {});
    }
  }
  if (Date.now() - e.last >= config.textXpCooldownMs) {
    e.textXp += rand(...config.textXpRange);
    e.last = Date.now();
  }
  save();
}

function addVoice(id, sec) {
  if (sec <= 0) return;
  const e = entry(id);
  e.voiceSec += sec;
  e.voiceXp += (sec / 60) * config.voiceXpPerMinute;
  save();
}

function onVoice(oldS, newS) {
  const m = newS.member || oldS.member;
  if (!m || m.user.bot) return;
  const inVoice = newS.channelId && newS.channelId !== newS.guild.afkChannelId;
  const was = sessions.has(m.id);
  if (inVoice && !was && isStaff(m)) sessions.set(m.id, Date.now());
  else if (!inVoice && was) {
    addVoice(m.id, Math.floor((Date.now() - sessions.get(m.id)) / 1000));
    sessions.delete(m.id);
  }
}

async function init(client) {
  for (const guild of client.guilds.cache.values()) {
    for (const [id, vs] of guild.voiceStates.cache) {
      if (!vs.channelId || vs.channelId === guild.afkChannelId) continue;
      const m = await guild.members.fetch(id).catch(() => null);
      if (m && !m.user.bot && isStaff(m)) sessions.set(id, Date.now());
    }
  }
  setInterval(() => {            // حفظ دوري عشان ما نخسر الوقت لو طفى البوت
    const now = Date.now();
    for (const [id, start] of sessions) { addVoice(id, Math.floor((now - start) / 1000)); sessions.set(id, now); }
  }, 60_000);
}

function topEmbed() {
  const all = Object.entries(db.activity);
  const voice = all.filter(([, e]) => e.voiceSec > 0).sort((a, b) => b[1].voiceXp - a[1].voiceXp).slice(0, 10);
  const text = all.filter(([, e]) => e.msgs > 0).sort((a, b) => b[1].textXp - a[1].textXp).slice(0, 10);
  const v = voice.map(([id, e], i) => `**${i + 1}.** <@${id}> — ⏱ ${fmtDur(e.voiceSec)} • ✨ ${Math.floor(e.voiceXp)} XP`).join('\n') || 'لا توجد بيانات بعد';
  const t = text.map(([id, e], i) => `**${i + 1}.** <@${id}> — 💬 ${e.msgs} رسالة • ✨ ${Math.floor(e.textXp)} XP`).join('\n') || 'لا توجد بيانات بعد';
  return new EmbedBuilder().setColor(config.color).setTitle('📊 توب تفاعل الإدارة')
    .addFields({ name: '🎙️ أعلى 10 — التفاعل الصوتي', value: v }, { name: '💬 أعلى 10 — التفاعل الكتابي', value: t });
}

module.exports = { onMessage, onVoice, init, topEmbed };
