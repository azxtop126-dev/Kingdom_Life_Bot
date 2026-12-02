require('dotenv').config();

const HIGH = '1557843629060521984';    // رتبة المنيو + الشكاوى + الشراء
const SUPPORT = '1557846136423981179'; // رتبة الدعم الفني + الشراكة

module.exports = {
  token: process.env.TOKEN,
  clientId: process.env.CLIENT_ID,
  guildId: process.env.GUILD_ID,
  pointsRoleId: HIGH,
  staffRoleIds: [HIGH, SUPPORT],          // الرتب اللي يتتبع تفاعلها
  ticketLogChannelId: process.env.TICKET_LOG_CHANNEL_ID,
  pointsLogChannelId: process.env.POINTS_LOG_CHANNEL_ID,
  color: 0x5865f2,
  msgsPerPoint: 1000,                     // كل كم رسالة = نقطة
  dutyLogChannelId: process.env.DUTY_LOG_CHANNEL_ID,
  voiceXpPerMinute: 5,
  textXpRange: [15, 25],
  textXpCooldownMs: 60_000,
  types: {
    support:   { label: 'الدعم الفني', emoji: '🛠️', category: '🛠️ الدعم الفني', roleId: SUPPORT },
    partner:   { label: 'طلب شراكة',  emoji: '🤝', category: '🤝 الشراكات',   roleId: SUPPORT },
    complaint: { label: 'شكوى',        emoji: '📢', category: '📢 الشكاوى',    roleId: HIGH },
    purchase:  { label: 'شراء',        emoji: '🛒', category: '🛒 المشتريات',  roleId: HIGH },
  },
};
