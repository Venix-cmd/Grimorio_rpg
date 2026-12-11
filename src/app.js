import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { openDb } from './db.js';
import { verificaJwt } from './auth.js';
import { HttpError, createRouter, enviaJson, readJson } from './http.js';
import { registerRoutes } from './routes.js';

export function createApp({ dbPath = ':memory:', secret = randomBytes(32).toString('hex'), corsOrigin = '*' } = {}) {
  const db = openDb(dbPath);
  const ctx = { db, secret };
  const router = createRouter();
  registerRoutes(router.add);

  function autentica(req) {
    const h = req.headers.authorization || '';
    const m = /^Bearer (.+)$/.exec(h);
    if (!m) throw new HttpError(401, 'Token de acesso ausente. Faça login.');
    let payload;
    try { payload = verificaJwt(m[1], secret); } catch (e) {
      throw new HttpError(401, e.message === 'expirado' ? 'Sua sessão expirou. Entre novamente.' : 'Token inválido.');
    }
    const user = db.prepare('SELECT id, nome, email FROM usuarios WHERE id = ?').get(payload.sub);
    if (!user) throw new HttpError(401, 'Usuário não encontrado.');
    return user;
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      const achou = router.find(req.method, pathname);
      if (!achou) throw new HttpError(404, 'Rota não encontrada.');
      const user = achou.route.auth ? autentica(req) : null;
      const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJson(req) : {};
      const out = await achou.route.handler({ ctx, user, params: achou.params, body });
      if (out && out.__reply) enviaJson(res, out.status, out.data);
      else enviaJson(res, 200, out ?? {});
    } catch (e) {
      if (e instanceof HttpError) return enviaJson(res, e.status, { erro: e.message });
      console.error(e);
      enviaJson(res, 500, { erro: 'Erro interno do servidor.' });
    }
  });
  server.ctx = ctx;
  return server;
}
