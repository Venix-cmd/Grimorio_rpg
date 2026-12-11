export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Resposta com status diferente de 200. */
export const created = (data) => ({ __reply: true, status: 201, data });

export function createRouter() {
  const routes = [];
  const add = (method, path, handler, { auth = true } = {}) => {
    const keys = [];
    const re = new RegExp('^' + path.replace(/:([a-zA-Z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    routes.push({ method, re, keys, handler, auth });
  };
  const find = (method, pathname) => {
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(pathname);
      if (m) return { route: r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
    }
    return null;
  };
  return { add, find };
}

export async function readJson(req, limite = 1_000_000) {
  const partes = [];
  let tamanho = 0;
  for await (const parte of req) {
    tamanho += parte.length;
    if (tamanho > limite) throw new HttpError(413, 'Requisição grande demais.');
    partes.push(parte);
  }
  if (!tamanho) return {};
  try {
    const v = JSON.parse(Buffer.concat(partes).toString('utf8'));
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new HttpError(400, 'Corpo da requisição não é um JSON válido.');
  }
}

export function enviaJson(res, status, dados) {
  const corpo = JSON.stringify(dados);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(corpo) });
  res.end(corpo);
}
