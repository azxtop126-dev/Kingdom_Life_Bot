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
