import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

/* ---------- Hash de senha (RNF01): scrypt com sal aleatório ---------- */
export async function hashSenha(senha) {
  const sal = randomBytes(16);
  const hash = await scryptAsync(senha, sal, 64);
  return `scrypt$${sal.toString('hex')}$${hash.toString('hex')}`;
}

export async function verificaSenha(senha, armazenado) {
  const [alg, salHex, hashHex] = String(armazenado).split('$');
  if (alg !== 'scrypt' || !salHex || !hashHex) return false;
  const esperado = Buffer.from(hashHex, 'hex');
  const calculado = await scryptAsync(senha, Buffer.from(salHex, 'hex'), esperado.length);
  return timingSafeEqual(esperado, calculado);
}

/* ---------- JWT HS256 com expiração (RF01) ---------- */
const b64 = (v) => Buffer.from(v).toString('base64url');
const assina = (dados, segredo) => createHmac('sha256', segredo).update(dados).digest();

export function geraJwt(payload, segredo, ttlSegundos = 2 * 60 * 60) {
  const agora = Math.floor(Date.now() / 1000);
  const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const p = b64(JSON.stringify({ ...payload, iat: agora, exp: agora + ttlSegundos }));
  return `${h}.${p}.${assina(`${h}.${p}`, segredo).toString('base64url')}`;
}

/** Lança Error('invalido') ou Error('expirado'). */
export function verificaJwt(token, segredo) {
  const partes = String(token).split('.');
  if (partes.length !== 3) throw new Error('invalido');
  const [h, p, s] = partes;
  let cab;
  try { cab = JSON.parse(Buffer.from(h, 'base64url')); } catch { throw new Error('invalido'); }
  if (cab.alg !== 'HS256') throw new Error('invalido');
  const esperado = assina(`${h}.${p}`, segredo);
  const recebido = Buffer.from(s, 'base64url');
  if (recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) throw new Error('invalido');
  let payload;
  try { payload = JSON.parse(Buffer.from(p, 'base64url')); } catch { throw new Error('invalido'); }
  if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) throw new Error('expirado');
  return payload;
}
