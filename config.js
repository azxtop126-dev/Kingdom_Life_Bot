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
  color: 0x8b5cf6,                        // بنفسجي
  leaveRoleId: '1577808136113229824',     // رتبة الاجازة
  leaveChannelId: process.env.LEAVE_CHANNEL_ID,
  maxLeaveDays: 60,
  giveawayRoleId: '1568291693894049844',  // رتبة استخدام امر القيف اواي
  recoveryInviteChannelId: process.env.RECOVERY_INVITE_CHANNEL_ID || '1558060089078980618',
  restoreMessagesPerChannel: 50,          // كم رسالة ترجع لكل روم عند الاسترجاع
  backupIntervalMin: 30,
  autoExport: process.env.AUTO_EXPORT !== 'false',
  maxDutyHours: 12,                       // تسجيل خروج تلقائي لو نسي الاداري
  warnTimeoutAt: 3,                       // كل 3 تحذيرات = تايم اوت
  warnTimeoutMs: 60 * 60 * 1000,
  warnLogChannelId: process.env.WARN_LOG_CHANNEL_ID,
  welcomeChannelId: process.env.WELCOME_CHANNEL_ID,
  aiModel: process.env.AI_MODEL || 'claude-sonnet-5-5',
  aiChannelIds: (process.env.AI_CHANNEL_IDS || '').split(',').map(s => s.trim()).filter(Boolean),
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
