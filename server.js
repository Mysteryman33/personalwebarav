require('dotenv').config();
const express = require('express');
const multer = require('multer');
const { Pool } = require('pg');
const cloudinary = require('cloudinary').v2;
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname)));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes('localhost') ? false : { rejectUnauthorized: false },
});

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS photos (
      id SERIAL PRIMARY KEY,
      url TEXT NOT NULL,
      public_id TEXT,
      caption TEXT,
      position INTEGER DEFAULT 0,
      crop_x REAL DEFAULT 50,
      crop_y REAL DEFAULT 50,
      crop_scale REAL DEFAULT 1,
      created_at TIMESTAMP DEFAULT NOW()
    )
  `);
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

function checkPassword(req, res) {
  const pw = req.body?.password || req.query?.password;
  if (!pw || pw !== process.env.GALLERY_PASSWORD) {
    res.status(401).json({ error: 'Wrong password' });
    return false;
  }
  return true;
}

function uploadToCloudinary(buffer, mimetype) {
  return new Promise((resolve, reject) => {
    const dataURI = `data:${mimetype};base64,${buffer.toString('base64')}`;
    cloudinary.uploader.upload(dataURI, { folder: 'gallery' }, (err, result) => {
      if (err) reject(err);
      else resolve(result);
    });
  });
}

app.get('/api/photos', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM photos ORDER BY position ASC, created_at ASC');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/photos', upload.array('photos', 20), async (req, res) => {
  if (!checkPassword(req, res)) return;
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: 'No files uploaded' });
  }
  try {
    const { rows: [{ m: maxPos }] } = await pool.query('SELECT COALESCE(MAX(position), -1) as m FROM photos');
    const inserted = await Promise.all(req.files.map(async (file, i) => {
      const result = await uploadToCloudinary(file.buffer, file.mimetype);
      const { rows } = await pool.query(
        'INSERT INTO photos (url, public_id, caption, position) VALUES ($1, $2, $3, $4) RETURNING *',
        [result.secure_url, result.public_id, req.body.caption || null, Number(maxPos) + 1 + i]
      );
      return rows[0];
    }));
    res.json(inserted);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/photos/reorder', async (req, res) => {
  if (!checkPassword(req, res)) return;
  const { order } = req.body;
  if (!Array.isArray(order)) return res.status(400).json({ error: 'order must be array' });
  try {
    await Promise.all(order.map(({ id, position }) =>
      pool.query('UPDATE photos SET position = $1 WHERE id = $2', [position, id])
    ));
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/photos/:id/crop', async (req, res) => {
  if (!checkPassword(req, res)) return;
  const { x, y, scale } = req.body;
  try {
    await pool.query(
      'UPDATE photos SET crop_x=$1, crop_y=$2, crop_scale=$3 WHERE id=$4',
      [x ?? 50, y ?? 50, scale ?? 1, req.params.id]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/photos/:id', async (req, res) => {
  if (!checkPassword(req, res)) return;
  try {
    const { rows } = await pool.query('SELECT * FROM photos WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Not found' });
    if (rows[0].public_id) await cloudinary.uploader.destroy(rows[0].public_id);
    await pool.query('DELETE FROM photos WHERE id = $1', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
initDB()
  .then(() => app.listen(PORT, () => console.log(`Running on http://localhost:${PORT}`)))
  .catch(err => { console.error('DB init failed:', err); process.exit(1); });
