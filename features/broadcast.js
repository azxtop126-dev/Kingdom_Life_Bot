const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, SlashCommandBuilder, PermissionFlagsBits, MessageFlags,
} = require('discord.js');
const config = require('../config');

const EPH = MessageFlags.Ephemeral;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pending = new Map();

const builder = new SlashCommandBuilder().setName('broadcast').setDescription('ارسال رسالة بالخاص لكل الاعضاء')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addStringOption(o => o.setName('message').setDescription('نص الرسالة').setRequired(true).setMaxLength(1500))
  .addRoleOption(o => o.setName('role').setDescription('ارسال لرتبة محددة فقط (اختياري)'));

async function command(i) {
  await i.deferReply({ flags: EPH });
  await i.guild.members.fetch();
  const role = i.options.getRole('role');
  const text = i.options.getString('message');
  const ids = [...i.guild.members.cache.filter(m => !m.user.bot && (!role || m.roles.cache.has(role.id))).keys()];
  const key = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  pending.set(key, { text, ids, by: i.user.id });
  setTimeout(() => pending.delete(key), 5 * 60_000);
  const eta = Math.ceil((ids.length * 1.5) / 60);
  return i.editReply({
    embeds: [new EmbedBuilder().setColor(config.color).setTitle('📢 معاينة البرودكاست')
      .setDescription(text)
      .addFields({ name: 'المستلمين', value: `${ids.length} عضو${role ? ` (رتبة ${role.name})` : ''}`, inline: true },
        { name: 'الوقت التقريبي', value: `~${eta} دقيقة`, inline: true })
      .setFooter({ text: 'الارسال الجماعي بالخاص قد يعرّض البوت للتقييد من ديسكورد، فنرسل ببطء. الاعضاء اللي خاصهم مقفل ينتخطون.' })],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`bc_ok:${key}`).setLabel('تأكيد الارسال').setStyle(ButtonStyle.Primary).setEmoji('📨'),
      new ButtonBuilder().setCustomId(`bc_no:${key}`).setLabel('الغاء').setStyle(ButtonStyle.Secondary))],
  });
}

async function handle(i) {
  const [kind, key] = i.customId.split(':');
  const p = pending.get(key);
  if (!p || p.by !== i.user.id) return i.update({ content: '⌛ انتهت صلاحية هذا الطلب.', embeds: [], components: [] });
  pending.delete(key);
  if (kind === 'bc_no') return i.update({ content: 'تم الالغاء.', embeds: [], components: [] });

  await i.update({ content: `⏳ جاري الارسال إلى ${p.ids.length} عضو...`, embeds: [], components: [] });
  const guild = i.guild;
  const embed = new EmbedBuilder().setColor(config.color).setTitle(`📢 إعلان من ${guild.name}`)
    .setDescription(p.text).setThumbnail(guild.iconURL()).setTimestamp();
  let ok = 0, fail = 0;
  for (const [n, id] of p.ids.entries()) {
    const member = guild.members.cache.get(id);
    try {
      await member.send({ content: `${member}`, embeds: [embed] });
      ok++;
    } catch (e) {
      fail++;
      if (e.code === 40003) await sleep(30_000); // فتح خاص بسرعة: نهدّي
    }
    await sleep(1500);
    if ((n + 1) % 25 === 0) i.editReply(`⏳ ${n + 1}/${p.ids.length} — ✅ ${ok} | ❌ ${fail}`).catch(() => {});
  }
  const done = `✅ انتهى البرودكاست\nوصلت: **${ok}**\nما وصلت (الخاص مقفل): **${fail}**`;
  i.editReply(done).catch(() => {});
  i.user.send(done).catch(() => {});
}

module.exports = { builder, command, handle };
