import { randomBytes } from 'node:crypto';
import { createApp } from './app.js';

try { process.loadEnvFile(); } catch { /* .env é opcional */ }

let secret = process.env.JWT_SECRET;
if (!secret) {
  secret = randomBytes(32).toString('hex');
  console.warn('⚠  JWT_SECRET não definido: usando um segredo temporário (os logins serão perdidos ao reiniciar).');
}
const port = Number(process.env.PORT || 3000);
const server = createApp({ dbPath: process.env.DB_PATH || './data/grimorio.db', secret, corsOrigin: process.env.CORS_ORIGIN || '*' });
server.listen(port, () => console.log(`Grimório API rodando em http://localhost:${port}`));
