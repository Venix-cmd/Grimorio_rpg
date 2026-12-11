import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS usuarios (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  consentimento_em INTEGER NOT NULL,
  criado_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS campanhas (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  sistema TEXT NOT NULL,
  resumo TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ativa',
  mestre_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  notas TEXT NOT NULL DEFAULT '',
  criada_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS participacoes (
  usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  campanha_id TEXT NOT NULL REFERENCES campanhas(id) ON DELETE CASCADE,
  entrou_em INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (usuario_id, campanha_id)
);
CREATE TABLE IF NOT EXISTS convites (
  token TEXT PRIMARY KEY,
  campanha_id TEXT NOT NULL REFERENCES campanhas(id) ON DELETE CASCADE,
  expira_em INTEGER NOT NULL,
  usos_maximos INTEGER NOT NULL,
  usos_atuais INTEGER NOT NULL DEFAULT 0,
  revogado INTEGER NOT NULL DEFAULT 0,
  criado_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fichas (
  id TEXT PRIMARY KEY,
  campanha_id TEXT NOT NULL REFERENCES campanhas(id) ON DELETE CASCADE,
  dono_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  atributos TEXT NOT NULL DEFAULT '[]',
  vida INTEGER NOT NULL DEFAULT 10,
  vida_max INTEGER NOT NULL DEFAULT 10,
  itens TEXT NOT NULL DEFAULT '',
  habilidades TEXT NOT NULL DEFAULT '',
  historia TEXT NOT NULL DEFAULT '',
  anotacao_mestre TEXT NOT NULL DEFAULT '',
  atualizada_em INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rolagens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campanha_id TEXT NOT NULL REFERENCES campanhas(id) ON DELETE CASCADE,
  autor_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  expressao TEXT NOT NULL,
  resultados TEXT NOT NULL,
  modificador INTEGER NOT NULL,
  total INTEGER NOT NULL,
  criada_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fichas_campanha ON fichas(campanha_id);
CREATE INDEX IF NOT EXISTS idx_rolagens_campanha ON rolagens(campanha_id, id);
`;

export function openDb(path = ':memory:') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}
