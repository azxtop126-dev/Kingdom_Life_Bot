const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder,
  TextInputStyle, SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags,
} = require('discord.js');
const config = require('../config');
const { data: db, save } = require('../db');

db.suggestions ??= {};
const EPH = MessageFlags.Ephemeral;
const cooldown = new Map();

const builder = new SlashCommandBuilder().setName('suggest').setDescription('نظام الاقتراحات')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(s => s.setName('setup').setDescription('ارسال لوحة الاقتراحات في الروم المحدد')
    .addChannelOption(o => o.setName('channel').setDescription('الروم (فاضي = الحالي)').addChannelTypes(ChannelType.GuildText)));

async function setup(i) {
  const ch = i.options.getChannel('channel') || i.channel;
  await ch.send({
    embeds: [new EmbedBuilder().setColor(config.color).setTitle('💡 صندوق الاقتراحات')
      .setDescription('عندك فكرة تطوّر السيرفر؟ اضغط الزر بالاسفل وارسل اقتراحك.')],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('sg_open').setLabel('ارسال اقتراح').setStyle(ButtonStyle.Primary).setEmoji('💡'))],
  });
  return i.reply({ content: `✅ تم إرسال اللوحة في ${ch}`, flags: EPH });
}

const field = (id, label, style, max) => new ActionRowBuilder().addComponents(
  new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(true).setMaxLength(max));

const voteRow = v => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('sg_up').setLabel(String(v.up.length)).setStyle(ButtonStyle.Primary).setEmoji('👍'),
  new ButtonBuilder().setCustomId('sg_down').setLabel(String(v.down.length)).setStyle(ButtonStyle.Secondary).setEmoji('👎'));

async function handle(i) {
  if (i.customId === 'sg_open') {
    return i.showModal(new ModalBuilder().setCustomId('sg_modal').setTitle('ارسال اقتراح').addComponents(
      field('name', 'اسمك', TextInputStyle.Short, 60),
      field('text', 'الاقتراح', TextInputStyle.Paragraph, 1000),
      field('reason', 'السبب', TextInputStyle.Paragraph, 500)));
  }
  if (i.customId === 'sg_modal') {
    const last = cooldown.get(i.user.id) || 0;
    if (Date.now() - last < 30_000)
      return i.reply({ content: '⏳ انتظر شوي قبل ما ترسل اقتراح ثاني.', flags: EPH });
    cooldown.set(i.user.id, Date.now());
    const embed = new EmbedBuilder().setColor(config.color).setTitle('💡 اقتراح جديد')
      .setThumbnail(i.user.displayAvatarURL())
      .addFields(
        { name: '👤 المقترح', value: `${i.user}`, inline: true },
        { name: '📝 الاسم', value: i.fields.getTextInputValue('name'), inline: true },
        { name: '💬 الاقتراح', value: i.fields.getTextInputValue('text') },
        { name: '📌 السبب', value: i.fields.getTextInputValue('reason') })
      .setTimestamp();
    const v = { up: [], down: [] };
    const msg = await i.channel.send({ embeds: [embed], components: [voteRow(v)], allowedMentions: { parse: [] } });
    db.suggestions[msg.id] = v; save();
    return i.reply({ content: '✅ تم إرسال اقتراحك، شكراً لك!', flags: EPH });
  }
  if (i.customId === 'sg_up' || i.customId === 'sg_down') {
    const v = (db.suggestions[i.message.id] ??= { up: [], down: [] });
    const mine = i.customId === 'sg_up' ? 'up' : 'down', other = mine === 'up' ? 'down' : 'up';
    v[other] = v[other].filter(x => x !== i.user.id);
    v[mine] = v[mine].includes(i.user.id) ? v[mine].filter(x => x !== i.user.id) : [...v[mine], i.user.id];
    save();
    return i.update({ components: [voteRow(v)] });
  }
}

module.exports = { builder, setup, handle };
