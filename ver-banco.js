// Mostra o conteúdo do banco de dados no terminal.
// Uso:  node ver-banco.js            -> todas as tabelas
//       node ver-banco.js usuarios   -> só uma tabela
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';

try { process.loadEnvFile(); } catch { /* .env é opcional */ }
const caminho = process.env.DB_PATH || './data/grimorio.db';
if (!existsSync(caminho)) {
  console.log(`Banco não encontrado em ${caminho}. Rode o servidor (npm start) e use o site para criar dados.`);
  process.exit(1);
}

const db = new DatabaseSync(caminho, { readOnly: true });
const filtro = process.argv[2];
const tabelas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => t.name);

for (const t of tabelas) {
  if (filtro && filtro !== t) continue;
  const total = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  console.log(`\n=== ${t} (${total} registro${total === 1 ? '' : 's'}) ===`);
  const linhas = db.prepare(`SELECT * FROM ${t} LIMIT 50`).all().map((l) => {
    const o = { ...l };
    for (const k of Object.keys(o)) {
      if (k === 'senha_hash') o[k] = '[protegido]';                                  // nunca mostra o hash
      else if (k.endsWith('_em') && typeof o[k] === 'number' && o[k] > 1e11) o[k] = new Date(o[k]).toLocaleString('pt-BR');
      else if (typeof o[k] === 'string' && o[k].length > 40) o[k] = o[k].slice(0, 37) + '...';
    }
    return o;
  });
  if (linhas.length) console.table(linhas); else console.log('(vazia)');
}
if (filtro && !tabelas.includes(filtro)) console.log(`Tabela "${filtro}" não existe. Tabelas: ${tabelas.join(', ')}`);
