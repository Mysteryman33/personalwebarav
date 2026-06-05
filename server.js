require('dotenv').config();
const express = require('express');
const multer = require('multer');
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname)));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const db = new DatabaseSync(path.join(__dirname, 'gallery.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL,
    caption TEXT,
    position INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  )
`);
try { db.exec('ALTER TABLE photos ADD COLUMN position INTEGER DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE photos ADD COLUMN crop_x REAL DEFAULT 50'); } catch {}
try { db.exec('ALTER TABLE photos ADD COLUMN crop_y REAL DEFAULT 50'); } catch {}
try { db.exec('ALTER TABLE photos ADD COLUMN crop_scale REAL DEFAULT 1'); } catch {}

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
  },
});

const upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 } });

function checkPassword(req, res) {
  const pw = req.body?.password || req.query?.password;
  if (!pw || pw !== process.env.GALLERY_PASSWORD) {
    res.status(401).json({ error: 'Wrong password' });
    return false;
  }
  return true;
}

app.get('/api/photos', (_req, res) => {
  const rows = db.prepare('SELECT * FROM photos ORDER BY position ASC, created_at ASC').all();
  res.json(rows);
});

app.post('/api/photos', upload.array('photos', 20), (req, res) => {
  if (!checkPassword(req, res)) return;
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: 'No files uploaded' });
  }
  const maxPos = db.prepare('SELECT COALESCE(MAX(position), -1) as m FROM photos').get().m;
  const insertStmt = db.prepare('INSERT INTO photos (url, caption, position) VALUES (?, ?, ?)');
  const getStmt = db.prepare('SELECT * FROM photos WHERE id = ?');
  const inserted = req.files.map((file, i) => {
    const url = `/uploads/${file.filename}`;
    const { lastInsertRowid } = insertStmt.run(url, req.body.caption || null, maxPos + 1 + i);
    return getStmt.get(lastInsertRowid);
  });
  res.json(inserted);
});

app.post('/api/photos/reorder', (req, res) => {
  if (!checkPassword(req, res)) return;
  const { order } = req.body;
  if (!Array.isArray(order)) return res.status(400).json({ error: 'order must be array' });
  const stmt = db.prepare('UPDATE photos SET position = ? WHERE id = ?');
  order.forEach(({ id, position }) => stmt.run(position, id));
  res.json({ ok: true });
});

app.patch('/api/photos/:id/crop', (req, res) => {
  if (!checkPassword(req, res)) return;
  const { x, y, scale } = req.body;
  db.prepare('UPDATE photos SET crop_x=?, crop_y=?, crop_scale=? WHERE id=?')
    .run(x ?? 50, y ?? 50, scale ?? 1, req.params.id);
  res.json({ ok: true });
});

app.delete('/api/photos/:id', (req, res) => {
  if (!checkPassword(req, res)) return;
  const row = db.prepare('SELECT * FROM photos WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  const filePath = path.join(__dirname, row.url);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  db.prepare('DELETE FROM photos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Running on http://localhost:${PORT}`));
