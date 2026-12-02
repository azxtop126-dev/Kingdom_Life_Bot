const config = require('../config');

const history = new Map();   // channelId:userId -> [{role, content}]
const cooldown = new Map();

const SYSTEM = guild => `أنت مساعد ذكي جداً داخل سيرفر ديسكورد اسمه "${guild}".
- تجاوب بالعربية بلهجة خليجية بيضاء مفهومة، الا اذا المستخدم كتب بلغة ثانية فرد بلغته.
- ردودك دقيقة ومختصرة ومفيدة، وما تطوّل الا اذا الموضوع يحتاج (شرح، كود).
- اذا ما تعرف الجواب قل "ما أعرف" ولا تخترع معلومات.
- تساعد في البرمجة (Lua/Luau وروبلوكس ستوديو، JavaScript، Python وغيرها) وتكتب الكود داخل كتل \`\`\`.
- ما تساعد في اي شيء ضار او مخالف.
التاريخ اليوم: ${new Date().toISOString().slice(0, 10)}.`;

function chunks(t, n = 1900) {
  const out = [];
  while (t.length > n) {
    let k = t.lastIndexOf('\n', n);
    if (k < n * 0.5) k = n;
    out.push(t.slice(0, k)); t = t.slice(k);
  }
  out.push(t);
  return out.filter(s => s.trim());
}

async function ask(guildName, hist) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: config.aiModel, max_tokens: 1500, system: SYSTEM(guildName), messages: hist }),
  });
  if (!res.ok) throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
}

async function onMessage(m) {
  if (m.author.bot || !m.guild) return;
  if (!m.mentions.has(m.client.user, { ignoreEveryone: true, ignoreRoles: true })) return;
  if (config.aiChannelIds.length && !config.aiChannelIds.includes(m.channelId)) return;
  const noPing = { parse: [], repliedUser: false };
  const text = m.content.replace(new RegExp(`<@!?${m.client.user.id}>`, 'g'), '').trim();
  if (!text) return m.reply({ content: 'هلا! اكتب سؤالك بعد المنشن 😊', allowedMentions: noPing });
  if (!process.env.ANTHROPIC_API_KEY) return m.reply({ content: '⚠️ الذكاء الاصطناعي غير مفعّل (ما انحط مفتاح API).', allowedMentions: noPing });
  if (Date.now() - (cooldown.get(m.author.id) || 0) < 5000)
    return m.reply({ content: '⏳ لحظة، انتظر 5 ثواني بين كل سؤال.', allowedMentions: noPing });
  cooldown.set(m.author.id, Date.now());

  m.channel.sendTyping().catch(() => {});
  const key = `${m.channelId}:${m.author.id}`;
  const hist = history.get(key) || [];
  hist.push({ role: 'user', content: `${m.member?.displayName || m.author.username}: ${text}` });
  while (hist.length > 12) hist.shift();
  while (hist[0]?.role !== 'user') hist.shift();
  try {
    const typing = setInterval(() => m.channel.sendTyping().catch(() => {}), 8000);
    let answer;
    try { answer = await ask(m.guild.name, hist); } finally { clearInterval(typing); }
    if (!answer) throw new Error('empty');
    hist.push({ role: 'assistant', content: answer });
    history.set(key, hist);
    const parts = chunks(answer);
    await m.reply({ content: parts[0], allowedMentions: noPing });
    for (const p of parts.slice(1)) await m.channel.send({ content: p, allowedMentions: { parse: [] } });
  } catch (e) {
    console.error('AI error:', e.message);
    hist.pop();
    m.reply({ content: '❌ الذكاء الاصطناعي مو متاح حالياً، حاول بعد شوي.', allowedMentions: noPing }).catch(() => {});
  }
}

module.exports = { onMessage };
