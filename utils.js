const toEn = s => String(s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const rand = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
const fmtDur = sec => {
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h}س ${m}د` : `${m}د`;
};
// يقبل ايدي / منشن / يوزرنيم
async function resolveMember(guild, input) {
  input = String(input).trim();
  const m = input.match(/\d{17,20}/);
  if (m) return guild.members.fetch(m[0]).catch(() => null);
  const res = await guild.members.search({ query: input.replace(/^@/, ''), limit: 1 }).catch(() => null);
  return res?.first() || null;
}
// يحول 1d / 2h30m / 90m / 3 ايام ... الى ميلي ثانية (null اذا غير صحيح)
const UNITS = { w: 604800, اسبوع: 604800, أسبوع: 604800, d: 86400, يوم: 86400, ي: 86400, h: 3600, ساعة: 3600, ساعه: 3600, س: 3600,
  m: 60, دقيقة: 60, دقيقه: 60, دقايق: 60, د: 60, s: 1, ثانية: 1, ث: 1 };
function parseDuration(str) {
  const re = /(\d+)\s*(اسبوع|أسبوع|يوم|ساعة|ساعه|دقيقة|دقيقه|دقايق|ثانية|w|d|h|m|s|ي|س|د|ث)/gi;
  let total = 0, found = false, m;
  const t = toEn(str).toLowerCase();
  while ((m = re.exec(t))) { total += Number(m[1]) * UNITS[m[2]]; found = true; }
  return found ? total * 1000 : null;
}
module.exports = { toEn, rand, fmtDur, resolveMember, parseDuration };
