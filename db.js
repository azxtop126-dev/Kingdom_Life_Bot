const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'data', 'db.json');

const data = {
  points: {},                 // userId -> points
  ops: [],                    // سجل العمليات
  activity: {},               // userId -> تفاعل
  tickets: {},                // number -> ticket
  counters: { ticket: 0, op: 0 },
  settings: { categories: {} },
};

if (fs.existsSync(FILE)) {
  try { Object.assign(data, JSON.parse(fs.readFileSync(FILE, 'utf8'))); }
  catch (e) { console.error('تعذر قراءة db.json', e); }
}

let dirty = false;
const save = () => { dirty = true; };
function flush() {
  if (!dirty) return;
  dirty = false;
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(data));
  fs.renameSync(FILE + '.tmp', FILE);
}
setInterval(flush, 3000);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { flush(); process.exit(0); });

module.exports = { data, save, flush };
