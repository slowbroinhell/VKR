require('dotenv').config();
const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const nodemailer = require('nodemailer');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const app = express();
const PORT = 3001;

app.use(cors({
  origin: '*'
}));

app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || 'пока нету';

const SMTP_HOST = process.env.SMTP_HOST || '';
const SMTP_PORT = process.env.SMTP_PORT || 587;
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';

let emailTransporter = null;
if (SMTP_HOST && SMTP_USER && SMTP_PASS) {
  emailTransporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT == 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
} else {
  console.warn('SMTP не настроен. Email-уведомления отключены.');
}

const db = new Database('sensors.db');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sensors (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    unit TEXT NOT NULL,
    min_value REAL,
    max_value REAL,
    group_name TEXT,
    last_notified_at TEXT,
    last_value REAL,
    last_timestamp TEXT
  );

  CREATE TABLE IF NOT EXISTS measurements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sensor_id TEXT NOT NULL,
    value REAL NOT NULL,
    timestamp TEXT NOT NULL,
    FOREIGN KEY (sensor_id) REFERENCES sensors(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`);

const migrations = [
  `ALTER TABLE sensors ADD COLUMN group_name TEXT`,
  `ALTER TABLE sensors ADD COLUMN last_notified_at TEXT`,
];
for (const m of migrations) {
  try { db.exec(m); } catch (e) { /* уже существует */ }
}

const insertDefaultSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
insertDefaultSetting.run('notify_enabled', '0');
insertDefaultSetting.run('notify_contact', '');

// Датчики по умолчанию
const defaultSensors = [
  { id: 'temperature', name: 'Температура', unit: '°C', min_value: null, max_value: null, group_name: 'Тест' },
  { id: 'humidity', name: 'Влажность', unit: '%', min_value: null, max_value: null, group_name: 'Тест' },
];
const insertSensor = db.prepare(
  'INSERT OR IGNORE INTO sensors (id, name, unit, min_value, max_value, group_name) VALUES (?, ?, ?, ?, ?, ?)'
);
for (const s of defaultSensors) {
  insertSensor.run(s.id, s.name, s.unit, s.min_value, s.max_value, s.group_name);
}
db.prepare(`UPDATE sensors SET group_name = 'Тест' WHERE group_name IS NULL`).run();

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN
  if (!token) return res.status(401).json({ error: 'Требуется токен' });
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Неверный или истёкший токен' });
    req.user = user;
    next();
  });
};

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}
async function sendEmail(to, subject, text) {
  if (!emailTransporter) return;
  try {
    await emailTransporter.sendMail({ from: SMTP_USER, to, subject, text });
    console.log(`Email отправлен на ${to}`);
  } catch (err) {
    console.error('Ошибка отправки email:', err);
  }
}
function shouldNotify(sensor) {
  if (sensor.last_value === null || sensor.last_value === undefined) return false;
  const val = sensor.last_value;
  const min = sensor.min_value;
  const max = sensor.max_value;
  if (min !== null && val < min) return true;
  if (max !== null && val > max) return true;
  return false;
}
function canNotifyNow(sensor) {
  if (!sensor.last_notified_at) return true;
  const last = new Date(sensor.last_notified_at).getTime();
  const now = Date.now();
  return (now - last) >= 10 * 60 * 1000; // 10 минут
}
async function processNotifications(sensorId) {
  if (getSetting('notify_enabled') !== '1') return;
  const contact = getSetting('notify_contact') || '';
  if (!contact) return;
  const sensor = db.prepare('SELECT * FROM sensors WHERE id = ?').get(sensorId);
  if (!sensor || !shouldNotify(sensor) || !canNotifyNow(sensor)) return;
  const message = `⚠️ Датчик "${sensor.name}" вышел за границы.\n` +
    `Текущее значение: ${sensor.last_value} ${sensor.unit}\n` +
    `Допустимый диапазон: ${sensor.min_value !== null ? 'от ' + sensor.min_value : '—'} … ` +
    `${sensor.max_value !== null ? 'до ' + sensor.max_value : '—'} ${sensor.unit}\n` +
    `Время: ${new Date().toLocaleString()}`;
  await sendEmail(contact, `Оповещение IoT: ${sensor.name}`, message);
  db.prepare('UPDATE sensors SET last_notified_at = ? WHERE id = ?')
    .run(new Date().toISOString(), sensorId);
}

app.get('/api/auth/status', (req, res) => {
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  res.json({ initialized: userCount > 0 });
});
app.post('/api/auth/register', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Логин и пароль обязательны' });
  }
  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (userCount > 0) {
    return res.status(403).json({ error: 'Регистрация уже завершена. Используйте вход.' });
  }
  try {
    const passwordHash = bcrypt.hashSync(password, 10);
    db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(username, passwordHash);
    const token = jwt.sign({ username, role: 'admin' }, JWT_SECRET, { expiresIn: '24h' });
    res.json({ token });
  } catch (err) {
    res.status(500).json({ error: 'Ошибка при создании пользователя' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }
  const token = jwt.sign({ username: user.username, role: 'admin' }, JWT_SECRET, { expiresIn: '24h' });
  res.json({ token });
});

app.use('/api/sensors', authenticateToken);
app.use('/api/settings', authenticateToken);
app.use('/api/groups', authenticateToken);
app.get('/api/sensors', (req, res) => {
  const sensors = db.prepare('SELECT * FROM sensors').all();
  res.json(sensors);
});
app.post('/api/sensors', (req, res) => {
  const { id, name, unit, min_value, max_value, group_name } = req.body;
  if (!id || !name || !unit) {
    return res.status(400).json({ error: 'id, name, unit обязательны' });
  }
  const min = min_value !== undefined && min_value !== '' ? parseFloat(min_value) : null;
  const max = max_value !== undefined && max_value !== '' ? parseFloat(max_value) : null;
  if (min !== null && max !== null && min >= max) {
    return res.status(400).json({ error: 'Минимальное значение должно быть меньше максимального' });
  }
  try {
    db.prepare('INSERT INTO sensors (id, name, unit, min_value, max_value, group_name) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name, unit, min, max, group_name || null);
    res.json({ status: 'ok' });
  } catch (err) {
    res.status(400).json({ error: 'Датчик уже существует или неверные данные' });
  }
});
app.delete('/api/sensors/:id', (req, res) => {
  const { id } = req.params;
  db.prepare('DELETE FROM sensors WHERE id = ?').run(id);
  res.json({ status: 'ok' });
});
app.post('/api/data', async (req, res) => {
  const data = req.body;
  const now = new Date().toISOString();
  const update = db.prepare('UPDATE sensors SET last_value = ?, last_timestamp = ? WHERE id = ?');
  const insert = db.prepare('INSERT INTO measurements (sensor_id, value, timestamp) VALUES (?, ?, ?)');

  const transaction = db.transaction(() => {
    for (const [key, value] of Object.entries(data)) {
      const sensor = db.prepare('SELECT id FROM sensors WHERE id = ?').get(key);
      if (sensor) {
        update.run(value, now, key);
        insert.run(key, value, now);
      }
    }
  });
  transaction();
  for (const key of Object.keys(data)) {
    await processNotifications(key);
  }
  res.json({ status: 'ok' });
});
app.get('/api/sensors/:id/history', (req, res) => {
  const { id } = req.params;
  const limit = parseInt(req.query.limit) || 20;
  const history = db.prepare(
    'SELECT value, timestamp FROM measurements WHERE sensor_id = ? ORDER BY timestamp DESC LIMIT ?'
  ).all(id, limit);
  res.json(history.reverse());
});
app.get('/api/sensors/:id/history/range', (req, res) => {
  const { id } = req.params;
  const { start, end } = req.query;
  if (!start || !end) return res.status(400).json({ error: 'start и end обязательны' });
  const history = db.prepare(
    `SELECT value, timestamp FROM measurements
     WHERE sensor_id = ? AND timestamp >= ? AND timestamp <= ?
     ORDER BY timestamp ASC`
  ).all(id, start, end);
  res.json(history);
});
app.get('/api/settings', (req, res) => {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const settings = Object.fromEntries(rows.map(r => [r.key, r.value]));
  res.json(settings);
});
app.patch('/api/settings', (req, res) => {
  const { notify_enabled, notify_contact } = req.body;
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  if (notify_enabled !== undefined) stmt.run('notify_enabled', notify_enabled ? '1' : '0');
  if (notify_contact !== undefined) stmt.run('notify_contact', notify_contact);
  res.json({ status: 'ok' });
});
app.patch('/api/groups/:oldName', (req, res) => {
  const { oldName } = req.params;
  const { newName } = req.body;
  if (!newName || typeof newName !== 'string' || newName.trim() === '') {
    return res.status(400).json({ error: 'Необходимо новое имя группы' });
  }
  const stmt = db.prepare('UPDATE sensors SET group_name = ? WHERE group_name = ?');
  const result = stmt.run(newName.trim(), oldName);
  if (result.changes === 0) return res.status(404).json({ error: 'Группа не найдена' });
  res.json({ status: 'ok' });
});
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Сервер запущен на http://0.0.0.0:${PORT}`);
});