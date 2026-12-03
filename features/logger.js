const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags } = require('discord.js');
const { data: db, save } = require('../db');
require('./trust');

const ENV = {
  security: process.env.SECURITY_LOG_CHANNEL_ID, badwords: process.env.BADWORDS_LOG_CHANNEL_ID,
  logs: process.env.LOGS_CHANNEL_ID, mod: process.env.MOD_LOG_CHANNEL_ID,
  status: process.env.STATUS_CHANNEL_ID, backup: process.env.BACKUP_LOG_CHANNEL_ID,
};
const chId = type => db.settings.logs[type] || ENV[type];

async function log(guild, type, embed) {
  const id = chId(type);
  if (!id) return;
  const ch = await guild.channels.fetch(id).catch(() => null);
  ch?.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
}

const builder = new SlashCommandBuilder().setName('setlog').setDescription('تحديد روم لوق / اعلانات')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addStringOption(o => o.setName('type').setDescription('النوع').setRequired(true).addChoices(
    { name: 'لوق الحماية', value: 'security' }, { name: 'لوق الكلمات الممنوعة', value: 'badwords' },
    { name: 'لوق عام (رسائل/اعضاء/صوت/رتب)', value: 'logs' }, { name: 'لوق العقوبات', value: 'mod' },
    { name: 'اعلانات حالة السيرفر', value: 'status' }, { name: 'لوق النسخ الاحتياطي', value: 'backup' }))
  .addChannelOption(o => o.setName('channel').setDescription('الروم').setRequired(true).addChannelTypes(ChannelType.GuildText));

async function route(i) {
  if (!i.isChatInputCommand() || i.commandName !== 'setlog') return false;
  const ch = i.options.getChannel('channel'), type = i.options.getString('type');
  db.settings.logs[type] = ch.id; save();
  await i.reply({ content: `✅ تم تحديد ${ch} للوق (${type}).`, flags: MessageFlags.Ephemeral });
  return true;
}

module.exports = { log, builders: [builder], route };
