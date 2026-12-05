// Servidor local para generar video con la API de Higgsfield.
// Sin dependencias. Requiere Node 20.6+  ->  node --env-file=.env server.js
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const API = 'https://api.higgsfield.ai';
const PLATFORM = 'https://platform.higgsfield.ai';
const KEY_ID = (process.env.HF_API_KEY_ID || '').trim();
let KEY_SECRET = (process.env.HF_API_KEY_SECRET || '').trim();
const OUT_DIR = path.join(__dirname, 'videos');

if (!KEY_ID || !KEY_SECRET) {
  console.error('Faltan HF_API_KEY_ID y HF_API_KEY_SECRET en el archivo .env');
  process.exit(1);
}

// Si en el .env se pegó el secret con el KEY_ID como prefijo (ej. "ID:SECRET"), se limpia para no duplicarlo
if (KEY_SECRET.startsWith(`${KEY_ID}:`)) {
  KEY_SECRET = KEY_SECRET.slice(KEY_ID.length + 1);
}

const AUTH = `Key ${KEY_ID}:${KEY_SECRET}`;

const send = (res, code, data) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
};
const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
const readJson = async (req) => JSON.parse((await readBody(req)).toString() || '{}');

const ALLOWED_TYPES = [
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif',
  'video/mp4', 'video/quicktime', 'video/webm',
];

const routes = {
  // 1) Sube una imagen local a Higgsfield y devuelve su URL pública
  'POST /api/upload': async (req, res) => {
    const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.includes(type)) return send(res, 400, { error: `Tipo no soportado: ${type}` });
    const file = await readBody(req);
    if (!file.length) return send(res, 400, { error: 'Archivo vacío' });

    const r = await fetch(`${PLATFORM}/files/generate-upload-url`, {
      method: 'POST',
      headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_type: type }),
    });
    const info = await r.json();
    if (!r.ok) return send(res, r.status, info);

    // La URL prefirmada NO lleva las credenciales de Higgsfield
    const put = await fetch(info.upload_url, {
      method: 'PUT',
      headers: info.upload_headers,
      body: file,
    });
    if (!put.ok) return send(res, 502, { error: `Falló la subida (${put.status})`, detail: await put.text() });
    send(res, 200, { public_url: info.public_url });
  },

  // 2) Envía la generación al modelo elegido
  'POST /api/generate': async (req, res) => {
    const { endpoint, params } = await readJson(req);
    if (!endpoint || !/^[\w.\-\/]+$/.test(endpoint) || endpoint.includes('..')) return send(res, 400, { error: 'Endpoint inválido' });
    if (Array.isArray(params?.image_urls) && params.image_urls.length > 30) {
      return send(res, 400, { error: 'Máximo 30 imágenes permitidas en image_urls' });
    }
    const r = await fetch(`${API}/${endpoint}`, {
      method: 'POST',
      headers: {
        Authorization: AUTH,
        'Content-Type': 'application/json',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify(params),
    });
    send(res, r.status, await r.json().catch(() => ({})));
  },

  // 3) Consulta el estado de una solicitud
  'GET /api/status': async (req, res, id) => {
    if (!/^[\w-]+$/.test(id || '')) return send(res, 400, { error: 'ID inválido' });
    const r = await fetch(`${API}/requests/${id}/status`, { headers: { Authorization: AUTH } });
    send(res, r.status, await r.json().catch(() => ({})));
  },

  // 4) Descarga el video terminado a ./videos (los resultados expiran en ~7 días)
  'POST /api/save': async (req, res) => {
    const { url, name } = await readJson(req);
    if (!/^https:\/\//.test(url || '')) return send(res, 400, { error: 'URL inválida' });
    const r = await fetch(url);
    if (!r.ok) return send(res, 502, { error: `No se pudo descargar (${r.status})` });
    await fs.mkdir(OUT_DIR, { recursive: true });
    const safe = String(name || Date.now()).replace(/[^\w-]/g, '').slice(0, 60) || Date.now();
    const file = path.join(OUT_DIR, `${safe}.mp4`);
    await fs.writeFile(file, Buffer.from(await r.arrayBuffer()));
    send(res, 200, { saved: file });
  },
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const [, a, b, id] = url.pathname.split('/'); // /api/status/<id>
      const handler = routes[`${req.method} /${a}/${b}`];
      if (a === 'api' && handler) return await handler(req, res, id);

      // archivos estáticos
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const file = path.join(__dirname, 'public', path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
      const data = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    } catch (e) {
      if (e.code === 'ENOENT') return send(res, 404, { error: 'No encontrado' });
      console.error(e);
      send(res, 500, { error: e.message });
    }
  })
  .listen(PORT, '127.0.0.1', () => console.log(`Listo en http://localhost:${PORT}`));
