const { PermissionFlagsBits: P } = require('discord.js');
const { data: db } = require('../db');

db.security ??= { whitelist: [], settings: {}, badwords: [], raid: { until: 0 }, lock: {} };
db.settings.logs ??= {};

const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ManageWebhooks];
// الموثوقين: مالك السيرفر + البوت نفسه + القائمة البيضاء (المالك فقط يعدلها)
const isTrusted = (guild, id) => id === guild.ownerId || id === guild.client.user.id || db.security.whitelist.includes(id);

module.exports = { DANGEROUS, isTrusted };
