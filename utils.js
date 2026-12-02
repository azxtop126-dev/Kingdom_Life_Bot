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
module.exports = { toEn, rand, fmtDur, resolveMember };
