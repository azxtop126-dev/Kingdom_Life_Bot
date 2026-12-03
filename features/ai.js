const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
const config = require('../config');

const history = new Map();   // channelId:userId -> [{role:'user'|'assistant', content}]
const cooldown = new Map();

// المزود يتحدد تلقائياً من بداية المفتاح، او من AI_PROVIDER
const KEY = () => process.env.AI_API_KEY || process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY || process.env.OPENROUTER_API_KEY || process.env.ANTHROPIC_API_KEY || '';
function provider() {
  if (process.env.AI_PROVIDER) return process.env.AI_PROVIDER.toLowerCase();
  const k = KEY();
  if (k.startsWith('AIza')) return 'gemini';
  if (k.startsWith('gsk_')) return 'groq';
  if (k.startsWith('sk-or-')) return 'openrouter';
  if (k.startsWith('sk-ant-')) return 'anthropic';
  if (k.startsWith('sk-')) return 'openai';
  return 'gemini';
}
const DEFAULT_MODEL = { gemini: 'gemini-flash-latest', groq: 'llama-3.3-70b-versatile', openrouter: 'meta-llama/llama-3.3-70b-instruct:free', openai: 'gpt-4o-mini', anthropic: 'claude-sonnet-5-5' };
const OPENAI_URL = { groq: 'https://api.groq.com/openai/v1/chat/completions', openrouter: 'https://openrouter.ai/api/v1/chat/completions', openai: 'https://api.openai.com/v1/chat/completions' };
const model = () => process.env.AI_MODEL || DEFAULT_MODEL[provider()];

const SYSTEM = guild => `أنت مساعد ذكي جداً داخل سيرفر ديسكورد اسمه "${guild}".
- تجاوب بالعربية بلهجة خليجية بيضاء مفهومة، الا اذا المستخدم كتب بلغة ثانية فرد بلغته.
- ردودك دقيقة ومختصرة ومفيدة، وما تطوّل الا اذا الموضوع يحتاج (شرح، كود).
- اذا ما تعرف الجواب قل "ما أعرف" ولا تخترع معلومات.
- تساعد في البرمجة (Lua/Luau وروبلوكس ستوديو، JavaScript، Python وغيرها) وتكتب الكود داخل كتل \`\`\`.
- ما تساعد في اي شيء ضار او مخالف.
التاريخ اليوم: ${new Date().toISOString().slice(0, 10)}.`;

async function post(url, headers, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) { const e = new Error(`HTTP ${res.status}: ${text.slice(0, 400)}`); e.status = res.status; throw e; }
  return JSON.parse(text);
}

async function ask(guildName, hist) {
  const key = KEY(), p = provider(), mdl = model(), system = SYSTEM(guildName);
  if (!key) throw Object.assign(new Error('ما انحط مفتاح API (AI_API_KEY)'), { status: 0 });
  if (p === 'gemini') {
    const d = await post(`https://generativelanguage.googleapis.com/v1beta/models/${mdl}:generateContent`, { 'x-goog-api-key': key }, {
      systemInstruction: { parts: [{ text: system }] },
      contents: hist.map(h => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.content }] })),
      generationConfig: { maxOutputTokens: 2048 },
    });
    const t = (d.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join('').trim();
    if (!t) throw new Error(`رد فاضي (${d.candidates?.[0]?.finishReason || d.promptFeedback?.blockReason || 'unknown'})`);
    return t;
  }
  if (p === 'anthropic') {
    const d = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, { model: mdl, max_tokens: 1500, system, messages: hist });
    return d.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  }
  const url = OPENAI_URL[p];
  if (!url) throw new Error(`مزود غير معروف: ${p}`);
  const d = await post(url, { authorization: `Bearer ${key}` }, { model: mdl, max_tokens: 1500, messages: [{ role: 'system', content: system }, ...hist] });
  const t = d.choices?.[0]?.message?.content?.trim();
  if (!t) throw new Error('رد فاضي');
  return t;
}

function chunks(t, n = 1900) {
  const out = [];
  while (t.length > n) { let k = t.lastIndexOf('\n', n); if (k < n * 0.5) k = n; out.push(t.slice(0, k)); t = t.slice(k); }
  out.push(t);
  return out.filter(s => s.trim());
}

async function onMessage(m) {
  if (m.author.bot || !m.guild) return;
  if (!m.mentions.has(m.client.user, { ignoreEveryone: true, ignoreRoles: true })) return;
  if (config.aiChannelIds.length && !config.aiChannelIds.includes(m.channelId)) return;
  const noPing = { parse: [], repliedUser: false };
  const text = m.content.replace(new RegExp(`<@!?${m.client.user.id}>`, 'g'), '').trim();
  if (!text) return m.reply({ content: 'هلا! اكتب سؤالك بعد المنشن 😊', allowedMentions: noPing });
  if (!KEY()) return m.reply({ content: '⚠️ الذكاء الاصطناعي غير مفعّل (ما انحط مفتاح API).', allowedMentions: noPing });
  if (Date.now() - (cooldown.get(m.author.id) || 0) < 5000) return m.reply({ content: '⏳ لحظة، انتظر 5 ثواني بين كل سؤال.', allowedMentions: noPing });
  cooldown.set(m.author.id, Date.now());

  m.channel.sendTyping().catch(() => {});
  const key = `${m.channelId}:${m.author.id}`;
  const hist = history.get(key) || [];
  hist.push({ role: 'user', content: `${m.member?.displayName || m.author.username}: ${text}` });
  while (hist.length > 12) hist.shift();
  while (hist[0]?.role !== 'user') hist.shift();
  const typing = setInterval(() => m.channel.sendTyping().catch(() => {}), 8000);
  try {
    const answer = await ask(m.guild.name, hist);
    hist.push({ role: 'assistant', content: answer });
    history.set(key, hist);
    const parts = chunks(answer);
    await m.reply({ content: parts[0], allowedMentions: noPing });
    for (const p of parts.slice(1)) await m.channel.send({ content: p, allowedMentions: { parse: [] } });
  } catch (e) {
    console.error(`AI error [${provider()}/${model()}]:`, e.message);
    hist.pop();
    const msg = e.status === 429 ? '⏳ الذكاء الاصطناعي عليه ضغط/وصلنا حد الاستخدام المجاني، حاول بعد شوي.' : '❌ الذكاء الاصطناعي مو متاح حالياً، حاول بعد شوي.';
    m.reply({ content: msg, allowedMentions: noPing }).catch(() => {});
  } finally { clearInterval(typing); }
}

const builders = [new SlashCommandBuilder().setName('ai').setDescription('اختبار الذكاء الاصطناعي (يعرض الخطأ الحقيقي)')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand(s => s.setName('test').setDescription('تجربة اتصال'))];

async function route(i) {
  if (!i.isChatInputCommand() || i.commandName !== 'ai') return false;
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const info = `المزود: \`${provider()}\` • الموديل: \`${model()}\` • المفتاح: ${KEY() ? `\`${KEY().slice(0, 4)}…\`` : '❌ مو موجود'}`;
  try {
    const t = await ask(i.guild.name, [{ role: 'user', content: 'قل: تم الاتصال بنجاح' }]);
    await i.editReply(`✅ يشتغل!\n${info}\nالرد: ${t.slice(0, 300)}`);
  } catch (e) { await i.editReply(`❌ فشل الاتصال\n${info}\n\`\`\`${String(e.message).slice(0, 900)}\`\`\``); }
  return true;
}

module.exports = { onMessage, builders, route };
