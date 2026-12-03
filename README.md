# بوت نقاط الادارة + التيكت

## التشغيل (VS Code)
1. نزّل Node.js 20+
2. افتح المجلد في VS Code ثم في التيرمنال: `npm install`
3. انسخ `.env.example` الى `.env` وعبّي: TOKEN, CLIENT_ID, GUILD_ID, TICKET_LOG_CHANNEL_ID
4. `npm start`

## صلاحيات البوت
اعطه Administrator (الاسهل)، او: Manage Channels, Manage Roles, View Channels, Send Messages, Embed Links, Attach Files, Read Message History.
ورتبة البوت لازم تكون فوق رتب الادارة.
لا تحتاج اي Privileged Intents.

## الاستخدام
- `/panel` : يرسل منيو نقاط الادارة (للرتبة 1557843629060521984 فقط)
- `/ticket setup` : يفتح مودال لاعداد لوحة التيكت وينشئ 4 كاتيغوري تلقائيا

## ملاحظات
- البيانات تنحفظ في `data/db.json` — خذ نسخة احتياطية، وعلى الاستضافات اللي تمسح الملفات استخدم Volume دائم.
- للتشغيل الدائم على VPS: `npm i -g pm2 && pm2 start index.js --name bot && pm2 save && pm2 startup`
- لا ترفع ملف `.env` على GitHub ابدا.

## لوحة الدوام (`/duty setup`)
- `/duty setup channel:#الروم` يرسل اللوحة في الروم اللي تحدده (او الروم الحالي).
- ازرار: كشف نقاطي / تسجيل دخول / تسجيل خروج (للادارة فقط). الخروج يرسل المدة لروم `DUTY_LOG_CHANNEL_ID`.
- كل 1000 رسالة للاداري = نقطة تلقائيا (`msgsPerPoint` في config.js).
- لو تبي بوت منفصل: ضع `DUTY_TOKEN` و `DUTY_CLIENT_ID` (يشتغل داخل نفس المشروع ويشارك نفس البيانات).

## الاضافات الجديدة
- **الاجازات:** من لوحة `/duty setup` > طلب اجازة. يوصل الطلب لروم `LEAVE_CHANNEL_ID` (قبول/رفض). عند القبول تنسحب رتب الاداري وتنعطى رتبة الاجازة، وتنحفظ الرتب ويوصله بالخاص زر الغاء الاجازة. ترجع الرتب تلقائيا عند انتهاء المدة.
  رتبة البوت لازم تكون **اعلى** من رتب الاداريين ورتبة الاجازة.
- **`/broadcast message:`** يرسل لكل الاعضاء بالخاص (مع معاينة وتأكيد)، ويقدر يحدد رتبة. يحتاج Server Members Intent.
- **`/suggest setup`** لوحة اقتراحات + تصويت 👍👎.
- **`/warn` `/warnings` `/clearwarns` `/clear`** : التحذير يوصل بالخاص، وكل 3 تحذيرات = ميوت ساعة.
- **الذكاء الاصطناعي:** منشن البوت واكتب سؤالك. يحتاج `ANTHROPIC_API_KEY`.
- **ترحيب** بالاعضاء الجدد في `WELCOME_CHANNEL_ID`، و**خروج تلقائي** للدوام بعد 12 ساعة.
- ملاحظة: بعد التحديث اعد ارسال لوحة الدوام بـ `/duty setup` (صارت سليكت منيو).
- لازم تفعل **Server Members Intent** من Discord Developer Portal > Bot > Privileged Gateway Intents.

## الحماية والاسترجاع (مهم)
- **Intents:** فعّل من Developer Portal: Server Members + **Message Content**.
- رتبة البوت لازم تكون **اعلى رتبة تحت المالك** (فوق كل الرتب) وعنده Administrator، وإلا ما يقدر يعاقب او يسترجع.
- `/security status` | `toggle` | `punishment` | `accountage` | `raidconfig` | `lockdown` | `whitelist add/remove/list` (المالك فقط)
- `/badwords add|remove|list|timeout` — الكلمات الممنوعة (تايم 60 ثانية افتراضيا) والوغ في `/setlog type:لوق الكلمات`
- `/setlog` لتحديد رومات اللوق (حماية، كلمات، عام، عقوبات، حالة السيرفر، نسخ)
- `/organize template:` يرتب السيرفر بقالب (رول بلاي / شوب / عام)
- `/backup create|status|export|import` و `/recovery panel` (زر الطوارئ) — النسخ التلقائي كل 30 دقيقة + نسخة يومية بالخاص للمالك
- `/giveaway start|end|reroll|cancel|list|managers` — الرتبة المسموحة في config.js (`giveawayRoleId`)
- `/ai test` يكشف سبب فشل الذكاء الاصطناعي
- `/say` `/status` `/identity` `/verify` `/autorole` `/ban` `/kick` `/mute` `/unmute` `/unban` `/role` `/nick` `/lock` `/unlock` `/slowmode` `/userinfo` `/serverinfo` `/avatar`

## الذكاء الاصطناعي المجاني (Gemini)
1. ادخل https://aistudio.google.com/apikey بحساب قوقل > Create API key.
2. الصق المفتاح (يبدأ بـ AIza) في `.env` عند `AI_API_KEY=` ثم اعد تشغيل البوت.
3. جرّب `/ai test` — اذا فشل يعرض لك الخطأ الحقيقي.
> الطبقة المجانية لها حد استخدام يتغير، والبيانات فيها تُستخدم لتحسين منتجات قوقل — لا ترسل اسرار.
