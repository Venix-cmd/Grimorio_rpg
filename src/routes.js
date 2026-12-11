import { randomInt, randomUUID } from 'node:crypto';
import { HttpError, created } from './http.js';
import { geraJwt, hashSenha, verificaSenha } from './auth.js';
import { rolar } from './dados.js';

/* ---------- validação ---------- */
const texto = (v, nome, { min = 0, max = 200, opcional = false } = {}) => {
  if (v === undefined && opcional) return undefined;
  if (typeof v !== 'string') throw new HttpError(400, `Campo inválido: ${nome}.`);
  const t = v.trim();
  if (t.length < min || t.length > max) throw new HttpError(400, `Campo "${nome}" deve ter entre ${min} e ${max} caracteres.`);
  return t;
};
const inteiro = (v, nome, min, max) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new HttpError(400, `Campo "${nome}" deve ser um inteiro entre ${min} e ${max}.`);
  return v;
};
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const agora = () => Date.now();

/* Código de convite curto e legível (ex.: K7MQ-3XPD). Sem 0/O/1/I para não confundir. */
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const novoToken = () => {
  const c = Array.from({ length: 8 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');
  return `${c.slice(0, 4)}-${c.slice(4)}`;
};
/** Aceita minúsculas, com ou sem hífen: "k7mq3xpd" vira "K7MQ-3XPD". */
const formataToken = (t) => {
  const n = String(t).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return n.length === 8 ? `${n.slice(0, 4)}-${n.slice(4)}` : n;
};

/* ---------- mapeamento de linhas do banco para JSON ---------- */
const usuarioJson = (u) => ({ id: u.id, nome: u.nome, email: u.email });
const campanhaJson = (c, papel) => ({
  id: c.id, nome: c.nome, sistema: c.sistema, resumo: c.resumo, status: c.status,
  mestre: { id: c.mestre_id, nome: c.mestre_nome }, papel, criadaEm: c.criada_em,
});
const statusConvite = (c) => (c.revogado ? 'revogado' : c.expira_em < agora() ? 'expirado' : c.usos_atuais >= c.usos_maximos ? 'esgotado' : 'ativo');
const conviteJson = (c) => ({
  token: c.token, status: statusConvite(c), expiraEm: c.expira_em,
  usosMaximos: c.usos_maximos, usosAtuais: c.usos_atuais, criadoEm: c.criado_em,
});
const fichaJson = (f, ehMestre) => {
  const j = {
    id: f.id, campanhaId: f.campanha_id, donoId: f.dono_id, donoNome: f.dono_nome, nome: f.nome,
    atributos: JSON.parse(f.atributos), vida: f.vida, vidaMax: f.vida_max,
    itens: f.itens, habilidades: f.habilidades, historia: f.historia, atualizadaEm: f.atualizada_em,
  };
  if (ehMestre) j.anotacaoMestre = f.anotacao_mestre; // jogadores não veem anotações do mestre (RNF07)
  return j;
};
const rolagemJson = (r) => ({
  id: r.id, autor: { id: r.autor_id, nome: r.autor_nome }, expressao: r.expressao,
  resultados: JSON.parse(r.resultados), modificador: r.modificador, total: r.total, criadaEm: r.criada_em,
});

export function registerRoutes(add) {
  const FICHA_SQL = `SELECT f.*, u.nome AS dono_nome FROM fichas f JOIN usuarios u ON u.id = f.dono_id`;
  const CAMP_SQL = `SELECT c.*, u.nome AS mestre_nome FROM campanhas c JOIN usuarios u ON u.id = c.mestre_id`;

  /** Carrega a campanha e descobre o papel do usuário (RF06). */
  const acesso = (db, user, id) => {
    const c = db.prepare(`${CAMP_SQL} WHERE c.id = ?`).get(id);
    if (!c) throw new HttpError(404, 'Campanha não encontrada.');
    if (c.mestre_id === user.id) return { c, papel: 'mestre' };
    const part = db.prepare('SELECT 1 AS ok FROM participacoes WHERE usuario_id = ? AND campanha_id = ?').get(user.id, id);
    if (!part) throw new HttpError(403, 'Você não participa desta campanha.');
    return { c, papel: 'jogador' };
  };
  const exigeMestre = (papel) => { if (papel !== 'mestre') throw new HttpError(403, 'Apenas o mestre da campanha pode fazer isso.'); };
  const exigeAtiva = (c) => { if (c.status !== 'ativa') throw new HttpError(409, 'Esta campanha está encerrada e é somente leitura.'); };
  const transacao = (db, fn) => {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };

  add('GET', '/health', () => ({ ok: true }), { auth: false });

  /* ================= RF01 – Autenticação ================= */
  add('POST', '/auth/cadastro', async ({ ctx, body }) => {
    const nome = texto(body.nome, 'nome', { min: 1, max: 80 });
    const email = texto(body.email, 'email', { min: 3, max: 120 }).toLowerCase();
    const senha = texto(body.senha, 'senha', { min: 6, max: 200 });
    if (!EMAIL.test(email)) throw new HttpError(400, 'E-mail inválido.');
    if (body.consentimento !== true) throw new HttpError(400, 'É necessário aceitar o tratamento de dados pessoais (LGPD).');
    if (ctx.db.prepare('SELECT 1 AS ok FROM usuarios WHERE email = ?').get(email)) throw new HttpError(409, 'Este e-mail já tem cadastro.');
    const u = { id: randomUUID(), nome, email };
    ctx.db.prepare('INSERT INTO usuarios (id, nome, email, senha_hash, consentimento_em, criado_em) VALUES (?, ?, ?, ?, ?, ?)')
      .run(u.id, nome, email, await hashSenha(senha), agora(), agora());
    return created({ token: geraJwt({ sub: u.id }, ctx.secret), usuario: u });
  }, { auth: false });

  add('POST', '/auth/login', async ({ ctx, body }) => {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const senha = typeof body.senha === 'string' ? body.senha : '';
    const u = ctx.db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email);
    // Mesma mensagem para e-mail ou senha errados, para não revelar quais e-mails existem.
    if (!u || !(await verificaSenha(senha, u.senha_hash))) throw new HttpError(401, 'E-mail ou senha incorretos.');
    return { token: geraJwt({ sub: u.id }, ctx.secret), usuario: usuarioJson(u) };
  }, { auth: false });

  /* ================= RF12 / RNF04 – Perfil e LGPD ================= */
  add('GET', '/perfil', ({ user }) => usuarioJson(user));

  add('PUT', '/perfil', ({ ctx, user, body }) => {
    const nome = texto(body.nome ?? user.nome, 'nome', { min: 1, max: 80 });
    const email = texto(body.email ?? user.email, 'email', { min: 3, max: 120 }).toLowerCase();
    if (!EMAIL.test(email)) throw new HttpError(400, 'E-mail inválido.');
    const outro = ctx.db.prepare('SELECT id FROM usuarios WHERE email = ? AND id <> ?').get(email, user.id);
    if (outro) throw new HttpError(409, 'Este e-mail já está em uso.');
    ctx.db.prepare('UPDATE usuarios SET nome = ?, email = ? WHERE id = ?').run(nome, email, user.id);
    return { id: user.id, nome, email };
  });

  // Exclusão de conta: remove usuário, campanhas que mestra, fichas e participações (ON DELETE CASCADE).
  add('DELETE', '/perfil', ({ ctx, user }) => {
    ctx.db.prepare('DELETE FROM usuarios WHERE id = ?').run(user.id);
    return { mensagem: 'Conta e dados pessoais excluídos.' };
  });

  /* ================= RF02 – Campanhas ================= */
  add('GET', '/campanhas', ({ ctx, user }) => ({
    mestro: ctx.db.prepare(`${CAMP_SQL} WHERE c.mestre_id = ? ORDER BY c.criada_em DESC`).all(user.id).map((c) => campanhaJson(c, 'mestre')),
    jogando: ctx.db.prepare(`${CAMP_SQL} JOIN participacoes p ON p.campanha_id = c.id WHERE p.usuario_id = ? ORDER BY c.criada_em DESC`).all(user.id).map((c) => campanhaJson(c, 'jogador')),
  }));

  add('POST', '/campanhas', ({ ctx, user, body }) => {
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO campanhas (id, nome, sistema, resumo, mestre_id, criada_em) VALUES (?, ?, ?, ?, ?, ?)').run(
      id, texto(body.nome, 'nome', { min: 1, max: 100 }),
      texto(body.sistema ?? 'Sistema livre', 'sistema', { min: 1, max: 100 }),
      texto(body.resumo ?? '', 'resumo', { max: 2000 }), user.id, agora());
    return created(campanhaJson(ctx.db.prepare(`${CAMP_SQL} WHERE c.id = ?`).get(id), 'mestre'));
  });

  add('GET', '/campanhas/:id', ({ ctx, user, params }) => {
    const { c, papel } = acesso(ctx.db, user, params.id);
    const jogadores = ctx.db.prepare('SELECT u.id, u.nome FROM participacoes p JOIN usuarios u ON u.id = p.usuario_id WHERE p.campanha_id = ? ORDER BY u.nome').all(c.id).map((j) => ({ id: j.id, nome: j.nome }));
    return { ...campanhaJson(c, papel), jogadores };
  });

  // RN01: só o mestre edita as informações gerais
  add('PUT', '/campanhas/:id', ({ ctx, user, params, body }) => {
    const { c, papel } = acesso(ctx.db, user, params.id);
    exigeMestre(papel); exigeAtiva(c);
    const nome = texto(body.nome ?? c.nome, 'nome', { min: 1, max: 100 });
    const sistema = texto(body.sistema ?? c.sistema, 'sistema', { min: 1, max: 100 });
    const resumo = texto(body.resumo ?? c.resumo, 'resumo', { max: 2000 });
    ctx.db.prepare('UPDATE campanhas SET nome = ?, sistema = ?, resumo = ? WHERE id = ?').run(nome, sistema, resumo, c.id);
    return campanhaJson({ ...c, nome, sistema, resumo }, papel);
  });

  // RF10: encerrar campanha (passa a ser somente leitura)
  add('POST', '/campanhas/:id/encerrar', ({ ctx, user, params }) => {
    const { c, papel } = acesso(ctx.db, user, params.id);
    exigeMestre(papel);
    ctx.db.prepare("UPDATE campanhas SET status = 'encerrada' WHERE id = ?").run(c.id);
    return campanhaJson({ ...c, status: 'encerrada' }, papel);
  });

  // RF10: remover jogador (suas fichas nesta campanha também são removidas)
  add('DELETE', '/campanhas/:id/jogadores/:uid', ({ ctx, user, params }) => {
    const { c, papel } = acesso(ctx.db, user, params.id);
    exigeMestre(papel); exigeAtiva(c);
    transacao(ctx.db, () => {
      const r = ctx.db.prepare('DELETE FROM participacoes WHERE campanha_id = ? AND usuario_id = ?').run(c.id, params.uid);
      if (!r.changes) throw new HttpError(404, 'Jogador não encontrado nesta campanha.');
      ctx.db.prepare('DELETE FROM fichas WHERE campanha_id = ? AND dono_id = ?').run(c.id, params.uid);
    });
    return { mensagem: 'Jogador removido.' };
  });

  // Notas gerais do mestre (anotações de sessão – RF13). Jogadores não têm acesso (RNF07).
  add('GET', '/campanhas/:id/notas', ({ ctx, user, params }) => {
    const { c, papel } = acesso(ctx.db, user, params.id); exigeMestre(papel);
    return { notas: c.notas };
  });
  add('PUT', '/campanhas/:id/notas', ({ ctx, user, params, body }) => {
    const { c, papel } = acesso(ctx.db, user, params.id); exigeMestre(papel); exigeAtiva(c);
    const notas = texto(body.notas, 'notas', { max: 50000 });
    ctx.db.prepare('UPDATE campanhas SET notas = ? WHERE id = ?').run(notas, c.id);
    return { notas };
  });

  /* ================= RF03 / RF04 – Convites ================= */
  add('POST', '/campanhas/:id/convites', ({ ctx, user, params, body }) => {
    const { c, papel } = acesso(ctx.db, user, params.id); exigeMestre(papel); exigeAtiva(c);
    const dias = inteiro(body.dias ?? 7, 'dias', 1, 365);
    const usosMaximos = inteiro(body.usosMaximos ?? 5, 'usosMaximos', 1, 500);
    const conv = { token: novoToken(), campanha_id: c.id, expira_em: agora() + dias * 86_400_000, usos_maximos: usosMaximos, usos_atuais: 0, revogado: 0, criado_em: agora() };
    ctx.db.prepare('INSERT INTO convites (token, campanha_id, expira_em, usos_maximos, usos_atuais, revogado, criado_em) VALUES (?, ?, ?, ?, 0, 0, ?)')
      .run(conv.token, c.id, conv.expira_em, usosMaximos, conv.criado_em);
    return created(conviteJson(conv));
  });

  add('GET', '/campanhas/:id/convites', ({ ctx, user, params }) => {
    const { c, papel } = acesso(ctx.db, user, params.id); exigeMestre(papel);
    return ctx.db.prepare('SELECT * FROM convites WHERE campanha_id = ? ORDER BY criado_em DESC').all(c.id).map(conviteJson);
  });

  add('DELETE', '/campanhas/:id/convites/:token', ({ ctx, user, params }) => {
    const { c, papel } = acesso(ctx.db, user, params.id); exigeMestre(papel);
    const r = ctx.db.prepare('UPDATE convites SET revogado = 1 WHERE token = ? AND campanha_id = ?').run(formataToken(params.token), c.id);
    if (!r.changes) throw new HttpError(404, 'Convite não encontrado.');
    return conviteJson(ctx.db.prepare('SELECT * FROM convites WHERE token = ?').get(formataToken(params.token)));
  });

  /** Retorna convite + campanha ou lança 410 (inválido, expirado, revogado ou esgotado). */
  const convitePublico = (db, token) => {
    const conv = db.prepare('SELECT * FROM convites WHERE token = ?').get(formataToken(token));
    const invalido = () => new HttpError(410, 'Convite inválido, expirado ou sem usos disponíveis. Peça um novo link ao mestre.');
    if (!conv || statusConvite(conv) !== 'ativo') throw invalido();
    const c = db.prepare(`${CAMP_SQL} WHERE c.id = ?`).get(conv.campanha_id);
    if (!c || c.status !== 'ativa') throw invalido();
    return { conv, c };
  };

  // RN03: exige usuário autenticado (rota com auth)
  add('GET', '/convites/:token', ({ ctx, params }) => {
    const { conv, c } = convitePublico(ctx.db, params.token);
    return {
      campanha: { nome: c.nome, sistema: c.sistema, resumo: c.resumo, mestre: c.mestre_nome },
      convite: { status: 'ativo', expiraEm: conv.expira_em, usosRestantes: conv.usos_maximos - conv.usos_atuais },
    };
  });

  add('POST', '/convites/:token/aceitar', ({ ctx, user, params }) => {
    const { conv, c } = convitePublico(ctx.db, params.token);
    if (c.mestre_id === user.id) throw new HttpError(409, 'Você é o mestre desta campanha.');
    transacao(ctx.db, () => {
      const r = ctx.db.prepare('INSERT OR IGNORE INTO participacoes (usuario_id, campanha_id, entrou_em) VALUES (?, ?, ?)').run(user.id, c.id, agora());
      if (r.changes > 0) ctx.db.prepare('UPDATE convites SET usos_atuais = usos_atuais + 1 WHERE token = ?').run(conv.token);
    });
    return campanhaJson(c, 'jogador');
  });

  /* ================= RF05 / RF07 / RF09 – Fichas ================= */
  const camposFicha = (body, parcial) => {
    const out = {};
    const quer = (k) => (parcial ? body[k] !== undefined : true);
    if (quer('nome')) out.nome = texto(body.nome ?? 'Novo personagem', 'nome', { min: 1, max: 100 });
    if (quer('vidaMax')) out.vida_max = inteiro(body.vidaMax ?? 10, 'vidaMax', 0, 1_000_000);
    if (quer('vida')) out.vida = inteiro(body.vida ?? 10, 'vida', -1_000_000, 1_000_000);
    for (const [k, col] of [['itens', 'itens'], ['habilidades', 'habilidades'], ['historia', 'historia']]) {
      if (quer(k)) out[col] = texto(body[k] ?? '', k, { max: 20000 });
    }
    if (quer('atributos')) {
      const a = body.atributos ?? [];
      if (!Array.isArray(a) || a.length > 50 || a.some((p) => !Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'string' || typeof p[1] !== 'string' || p[0].length > 60 || p[1].length > 60))
        throw new HttpError(400, 'Atributos devem ser uma lista de pares [nome, valor] (máx. 50).');
      out.atributos = JSON.stringify(a);
    }
    return out;
  };

  add('GET', '/campanhas/:id/fichas', ({ ctx, user, params }) => {
    const { c, papel } = acesso(ctx.db, user, params.id);
    // Mestre lê todas (RN02); jogador só as próprias.
    const linhas = papel === 'mestre'
      ? ctx.db.prepare(`${FICHA_SQL} WHERE f.campanha_id = ? ORDER BY f.atualizada_em DESC`).all(c.id)
      : ctx.db.prepare(`${FICHA_SQL} WHERE f.campanha_id = ? AND f.dono_id = ? ORDER BY f.atualizada_em DESC`).all(c.id, user.id);
    return linhas.map((f) => fichaJson(f, papel === 'mestre'));
  });

  add('POST', '/campanhas/:id/fichas', ({ ctx, user, params, body }) => {
    const { c, papel } = acesso(ctx.db, user, params.id); exigeAtiva(c);
    const d = camposFicha(body, false);
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO fichas (id, campanha_id, dono_id, nome, atributos, vida, vida_max, itens, habilidades, historia, atualizada_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, c.id, user.id, d.nome, d.atributos ?? '[]', d.vida, d.vida_max, d.itens, d.habilidades, d.historia, agora());
    return created(fichaJson(ctx.db.prepare(`${FICHA_SQL} WHERE f.id = ?`).get(id), papel === 'mestre'));
  });

  const carregaFicha = (db, c, fid) => {
    const f = db.prepare(`${FICHA_SQL} WHERE f.id = ? AND f.campanha_id = ?`).get(fid, c.id);
    if (!f) throw new HttpError(404, 'Ficha não encontrada.');
    return f;
  };

  add('GET', '/campanhas/:id/fichas/:fid', ({ ctx, user, params }) => {
    const { c, papel } = acesso(ctx.db, user, params.id);
    const f = carregaFicha(ctx.db, c, params.fid);
    if (papel !== 'mestre' && f.dono_id !== user.id) throw new HttpError(403, 'Você só pode ver as suas próprias fichas.');
    return fichaJson(f, papel === 'mestre');
  });

  // RN02: só o dono edita a ficha (o mestre apenas lê e anota)
  add('PUT', '/campanhas/:id/fichas/:fid', ({ ctx, user, params, body }) => {
    const { c, papel } = acesso(ctx.db, user, params.id); exigeAtiva(c);
    const f = carregaFicha(ctx.db, c, params.fid);
    if (f.dono_id !== user.id) throw new HttpError(403, 'Apenas o dono da ficha pode editá-la.');
    const d = camposFicha(body, true);
    const cols = Object.keys(d);
    if (cols.length) {
      ctx.db.prepare(`UPDATE fichas SET ${cols.map((k) => `${k} = ?`).join(', ')}, atualizada_em = ? WHERE id = ?`).run(...cols.map((k) => d[k]), agora(), f.id);
    }
    return fichaJson(ctx.db.prepare(`${FICHA_SQL} WHERE f.id = ?`).get(f.id), papel === 'mestre');
  });

  add('DELETE', '/campanhas/:id/fichas/:fid', ({ ctx, user, params }) => {
    const { c } = acesso(ctx.db, user, params.id); exigeAtiva(c);
    const f = carregaFicha(ctx.db, c, params.fid);
    if (f.dono_id !== user.id) throw new HttpError(403, 'Apenas o dono da ficha pode excluí-la.');
    ctx.db.prepare('DELETE FROM fichas WHERE id = ?').run(f.id);
    return { mensagem: 'Ficha excluída.' };
  });

  // RF07: anotação do mestre vinculada à ficha de um jogador
  add('PUT', '/campanhas/:id/fichas/:fid/anotacao', ({ ctx, user, params, body }) => {
    const { c, papel } = acesso(ctx.db, user, params.id); exigeMestre(papel); exigeAtiva(c);
    const f = carregaFicha(ctx.db, c, params.fid);
    const t = texto(body.texto, 'texto', { max: 20000 });
    ctx.db.prepare('UPDATE fichas SET anotacao_mestre = ? WHERE id = ?').run(t, f.id);
    return { anotacaoMestre: t };
  });

  /* ================= RF08 – Rolagem de dados ================= */
  add('POST', '/campanhas/:id/rolagens', ({ ctx, user, params, body }) => {
    const { c } = acesso(ctx.db, user, params.id); exigeAtiva(c);
    const r = rolar(body.expressao);
    if (!r) throw new HttpError(400, 'Expressão inválida. Use o formato 2d6+3 (1 a 50 dados, 2 a 1000 lados).');
    const t = agora();
    const info = ctx.db.prepare('INSERT INTO rolagens (campanha_id, autor_id, expressao, resultados, modificador, total, criada_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(c.id, user.id, r.expressao, JSON.stringify(r.resultados), r.modificador, r.total, t);
    return created({ id: Number(info.lastInsertRowid), autor: { id: user.id, nome: user.nome }, expressao: r.expressao, resultados: r.resultados, modificador: r.modificador, total: r.total, natural: r.natural, criadaEm: t });
  });

  add('GET', '/campanhas/:id/rolagens', ({ ctx, user, params }) => {
    const { c } = acesso(ctx.db, user, params.id);
    return ctx.db.prepare('SELECT r.*, u.nome AS autor_nome FROM rolagens r JOIN usuarios u ON u.id = r.autor_id WHERE r.campanha_id = ? ORDER BY r.id DESC LIMIT 50').all(c.id).map(rolagemJson);
  });
}
