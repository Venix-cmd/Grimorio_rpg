import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { geraJwt } from '../src/auth.js';

const SECRET = 'segredo-de-teste';
let server, base, n = 0;

before(async () => {
  server = createApp({ secret: SECRET });
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

async function api(method, path, { token, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
async function novoUsuario(nome = 'Usuário') {
  const email = `u${++n}-${Date.now()}@teste.com`;
  const r = await api('POST', '/auth/cadastro', { body: { nome, email, senha: 'segredo1', consentimento: true } });
  assert.equal(r.status, 201);
  return { token: r.body.token, id: r.body.usuario.id, email, nome };
}
/** Cria mestre + campanha + um jogador que entra pelo convite. */
async function cenario() {
  const mestre = await novoUsuario('Mestre');
  const camp = (await api('POST', '/campanhas', { token: mestre.token, body: { nome: 'Strahd', sistema: 'D&D 5e', resumo: 'Horror' } })).body;
  const conv = (await api('POST', `/campanhas/${camp.id}/convites`, { token: mestre.token, body: { dias: 7, usosMaximos: 5 } })).body;
  const jogador = await novoUsuario('Jogador');
  const ac = await api('POST', `/convites/${conv.token}/aceitar`, { token: jogador.token });
  assert.equal(ac.status, 200);
  return { mestre, jogador, camp, conv };
}

test('RF01: cadastro, login, erros e LGPD', async () => {
  const email = `a${Date.now()}@teste.com`;
  assert.equal((await api('POST', '/auth/cadastro', { body: { nome: 'A', email, senha: 'segredo1' } })).status, 400); // sem consentimento
  assert.equal((await api('POST', '/auth/cadastro', { body: { nome: 'A', email, senha: '123', consentimento: true } })).status, 400); // senha curta
  const ok = await api('POST', '/auth/cadastro', { body: { nome: 'A', email, senha: 'segredo1', consentimento: true } });
  assert.equal(ok.status, 201); assert.ok(ok.body.token);
  assert.equal((await api('POST', '/auth/cadastro', { body: { nome: 'B', email, senha: 'segredo1', consentimento: true } })).status, 409);
  const login = await api('POST', '/auth/login', { body: { email, senha: 'segredo1' } });
  assert.equal(login.status, 200);
  const ruim = await api('POST', '/auth/login', { body: { email, senha: 'errada' } });
  assert.equal(ruim.status, 401); assert.match(ruim.body.erro, /incorretos/);
  const hash = server.ctx.db.prepare('SELECT senha_hash FROM usuarios WHERE email = ?').get(email).senha_hash;
  assert.ok(hash.startsWith('scrypt$') && !hash.includes('segredo1')); // RNF01
});

test('RF01: token ausente, inválido e expirado retornam 401', async () => {
  assert.equal((await api('GET', '/campanhas')).status, 401);
  assert.equal((await api('GET', '/campanhas', { token: 'abc.def.ghi' })).status, 401);
  const u = await novoUsuario();
  const expirado = geraJwt({ sub: u.id }, SECRET, -10);
  const r = await api('GET', '/campanhas', { token: expirado });
  assert.equal(r.status, 401); assert.match(r.body.erro, /expirou/);
  assert.equal((await api('GET', '/campanhas', { token: geraJwt({ sub: u.id }, 'outro-segredo') })).status, 401);
});

test('RN01: só o mestre edita campanha, convida, remove e encerra', async () => {
  const { mestre, jogador, camp } = await cenario();
  const j = jogador.token;
  assert.equal((await api('PUT', `/campanhas/${camp.id}`, { token: j, body: { nome: 'Hack' } })).status, 403);
  assert.equal((await api('POST', `/campanhas/${camp.id}/convites`, { token: j, body: {} })).status, 403);
  assert.equal((await api('POST', `/campanhas/${camp.id}/encerrar`, { token: j })).status, 403);
  assert.equal((await api('GET', `/campanhas/${camp.id}/notas`, { token: j })).status, 403); // RNF07
  assert.equal((await api('DELETE', `/campanhas/${camp.id}/jogadores/${mestre.id}`, { token: j })).status, 403);
  const ed = await api('PUT', `/campanhas/${camp.id}`, { token: mestre.token, body: { nome: 'Novo nome' } });
  assert.equal(ed.status, 200); assert.equal(ed.body.nome, 'Novo nome');
  const lista = await api('GET', '/campanhas', { token: j });
  assert.equal(lista.body.jogando.length, 1); assert.equal(lista.body.mestro.length, 0);
  const estranho = await novoUsuario();
  assert.equal((await api('GET', `/campanhas/${camp.id}`, { token: estranho.token })).status, 403);
});

test('RN03: convite exige login, expira, esgota e pode ser revogado', async () => {
  const mestre = await novoUsuario('M');
  const camp = (await api('POST', '/campanhas', { token: mestre.token, body: { nome: 'C' } })).body;
  const t = mestre.token;
  assert.equal((await api('GET', '/convites/qualquer')).status, 401); // sem login
  assert.equal((await api('GET', '/convites/naoexiste', { token: t })).status, 410);

  const um = (await api('POST', `/campanhas/${camp.id}/convites`, { token: t, body: { usosMaximos: 1 } })).body;
  const prev = await api('GET', `/convites/${um.token}`, { token: (await novoUsuario()).token });
  assert.equal(prev.status, 200); assert.equal(prev.body.campanha.nome, 'C'); assert.equal(prev.body.convite.usosRestantes, 1);
  assert.equal((await api('POST', `/convites/${um.token}/aceitar`, { token: t })).status, 409); // mestre
  const a = await novoUsuario(), b = await novoUsuario();
  assert.equal((await api('POST', `/convites/${um.token}/aceitar`, { token: a.token })).status, 200);
  assert.equal((await api('POST', `/convites/${um.token}/aceitar`, { token: a.token })).status, 410); // esgotado
  assert.equal((await api('POST', `/convites/${um.token}/aceitar`, { token: b.token })).status, 410);

  const exp = (await api('POST', `/campanhas/${camp.id}/convites`, { token: t, body: {} })).body;
  server.ctx.db.prepare('UPDATE convites SET expira_em = ? WHERE token = ?').run(Date.now() - 1000, exp.token);
  assert.equal((await api('GET', `/convites/${exp.token}`, { token: b.token })).status, 410);

  const rev = (await api('POST', `/campanhas/${camp.id}/convites`, { token: t, body: {} })).body;
  assert.notEqual(rev.token, exp.token); // tokens únicos
  assert.equal((await api('DELETE', `/campanhas/${camp.id}/convites/${rev.token}`, { token: t })).body.status, 'revogado');
  assert.equal((await api('POST', `/convites/${rev.token}/aceitar`, { token: b.token })).status, 410);
  const todos = await api('GET', `/campanhas/${camp.id}/convites`, { token: t });
  assert.equal(todos.body.length, 3);
});

test('RN02: dono edita a ficha; mestre só lê e anota; outro jogador não vê', async () => {
  const { mestre, jogador, camp, conv } = await cenario();
  const outro = await novoUsuario('Outro');
  await api('POST', `/convites/${conv.token}/aceitar`, { token: outro.token });
  const base = `/campanhas/${camp.id}/fichas`;
  const f = await api('POST', base, { token: jogador.token, body: { nome: 'Lyra', atributos: [['Força', '12']], vida: 8, vidaMax: 10, historia: 'Elfa' } });
  assert.equal(f.status, 201); assert.deepEqual(f.body.atributos, [['Força', '12']]);
  assert.equal(f.body.anotacaoMestre, undefined);

  assert.equal((await api('PUT', `${base}/${f.body.id}`, { token: mestre.token, body: { nome: 'X' } })).status, 403);
  assert.equal((await api('PUT', `${base}/${f.body.id}`, { token: outro.token, body: { nome: 'X' } })).status, 403);
  assert.equal((await api('GET', `${base}/${f.body.id}`, { token: outro.token })).status, 403);
  assert.equal((await api('GET', base, { token: outro.token })).body.length, 0);

  const up = await api('PUT', `${base}/${f.body.id}`, { token: jogador.token, body: { vida: 5 } });
  assert.equal(up.status, 200); assert.equal(up.body.vida, 5); assert.equal(up.body.nome, 'Lyra'); // atualização parcial

  const lm = await api('GET', base, { token: mestre.token });
  assert.equal(lm.body.length, 1);
  const an = await api('PUT', `${base}/${f.body.id}/anotacao`, { token: mestre.token, body: { texto: 'Desconfia do barão' } });
  assert.equal(an.status, 200);
  assert.equal((await api('PUT', `${base}/${f.body.id}/anotacao`, { token: jogador.token, body: { texto: 'x' } })).status, 403);
  assert.equal((await api('GET', `${base}/${f.body.id}`, { token: mestre.token })).body.anotacaoMestre, 'Desconfia do barão');
  assert.equal((await api('GET', `${base}/${f.body.id}`, { token: jogador.token })).body.anotacaoMestre, undefined);

  const inimigo = await api('POST', base, { token: mestre.token, body: { nome: 'Strahd' } }); // ficha de inimigo
  assert.equal(inimigo.status, 201);
  assert.equal((await api('GET', base, { token: jogador.token })).body.length, 1); // jogador não vê inimigo
  assert.equal((await api('DELETE', `${base}/${f.body.id}`, { token: mestre.token })).status, 403);
  assert.equal((await api('DELETE', `${base}/${f.body.id}`, { token: jogador.token })).status, 200);
  assert.equal((await api('POST', base, { token: jogador.token, body: { atributos: 'x' } })).status, 400);
});

test('RF08/RNF05: rolagem de dados no servidor com histórico', async () => {
  const { mestre, jogador, camp } = await cenario();
  const p = `/campanhas/${camp.id}/rolagens`;
  for (let i = 0; i < 150; i++) {
    const r = await api('POST', p, { token: jogador.token, body: { expressao: '1d20' } });
    assert.equal(r.status, 201);
    assert.ok(r.body.total >= 1 && r.body.total <= 20);
  }
  const r = await api('POST', p, { token: mestre.token, body: { expressao: '2d6+3' } });
  assert.ok(r.body.total >= 5 && r.body.total <= 15); assert.equal(r.body.resultados.length, 2);
  assert.equal((await api('POST', p, { token: mestre.token, body: { expressao: 'abc' } })).status, 400);
  assert.equal((await api('POST', p, { token: mestre.token, body: { expressao: '99d6' } })).status, 400);
  const h = await api('GET', p, { token: jogador.token });
  assert.equal(h.body.length, 50); assert.equal(h.body[0].autor.nome, 'Mestre'); // mais recente primeiro
});

test('RF10: remover jogador e encerrar campanha', async () => {
  const { mestre, jogador, camp } = await cenario();
  const f = await api('POST', `/campanhas/${camp.id}/fichas`, { token: jogador.token, body: { nome: 'Lyra' } });
  assert.equal((await api('DELETE', `/campanhas/${camp.id}/jogadores/${jogador.id}`, { token: mestre.token })).status, 200);
  assert.equal((await api('GET', `/campanhas/${camp.id}`, { token: jogador.token })).status, 403);
  const fm = await api('GET', `/campanhas/${camp.id}/fichas`, { token: mestre.token });
  assert.equal(fm.body.length, 0); assert.ok(f.body.id);
  assert.equal((await api('DELETE', `/campanhas/${camp.id}/jogadores/${jogador.id}`, { token: mestre.token })).status, 404);

  const enc = await api('POST', `/campanhas/${camp.id}/encerrar`, { token: mestre.token });
  assert.equal(enc.body.status, 'encerrada');
  assert.equal((await api('POST', `/campanhas/${camp.id}/fichas`, { token: mestre.token, body: {} })).status, 409);
  assert.equal((await api('POST', `/campanhas/${camp.id}/rolagens`, { token: mestre.token, body: { expressao: 'd20' } })).status, 409);
  assert.equal((await api('PUT', `/campanhas/${camp.id}/notas`, { token: mestre.token, body: { notas: 'x' } })).status, 409);
  assert.equal((await api('GET', `/campanhas/${camp.id}/fichas`, { token: mestre.token })).status, 200); // leitura continua
});

test('RF12/RNF04: editar perfil e excluir conta (LGPD)', async () => {
  const { mestre, jogador, camp } = await cenario();
  const outro = await novoUsuario();
  assert.equal((await api('PUT', '/perfil', { token: jogador.token, body: { email: outro.email } })).status, 409);
  const pf = await api('PUT', '/perfil', { token: jogador.token, body: { nome: 'Novo Nome' } });
  assert.equal(pf.status, 200); assert.equal((await api('GET', '/perfil', { token: jogador.token })).body.nome, 'Novo Nome');

  await api('POST', `/campanhas/${camp.id}/fichas`, { token: jogador.token, body: { nome: 'L' } });
  assert.equal((await api('DELETE', '/perfil', { token: jogador.token })).status, 200);
  assert.equal((await api('POST', '/auth/login', { body: { email: jogador.email, senha: 'segredo1' } })).status, 401);
  assert.equal((await api('GET', '/perfil', { token: jogador.token })).status, 401);
  assert.equal((await api('GET', `/campanhas/${camp.id}/fichas`, { token: mestre.token })).body.length, 0);

  await api('DELETE', '/perfil', { token: mestre.token }); // mestre: campanhas somem junto
  const restam = server.ctx.db.prepare('SELECT COUNT(*) AS n FROM campanhas WHERE id = ?').get(camp.id).n;
  assert.equal(restam, 0);
});

test('Geral: rota inexistente, JSON inválido e CORS', async () => {
  assert.equal((await api('GET', '/nada')).status, 404);
  const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{quebrado' });
  assert.equal(r.status, 400);
  const o = await fetch(base + '/campanhas', { method: 'OPTIONS' });
  assert.equal(o.status, 204); assert.equal(o.headers.get('access-control-allow-origin'), '*');
  assert.equal((await api('GET', '/health')).body.ok, true);
});

test('Convite: código curto e legível, aceito em minúsculas e sem hífen', async () => {
  const mestre = await novoUsuario('M');
  const camp = (await api('POST', '/campanhas', { token: mestre.token, body: { nome: 'C' } })).body;
  const conv = (await api('POST', `/campanhas/${camp.id}/convites`, { token: mestre.token, body: {} })).body;
  assert.match(conv.token, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  const j = await novoUsuario('J');
  const digitado = conv.token.toLowerCase().replace('-', '');
  assert.equal((await api('GET', `/convites/${digitado}`, { token: j.token })).status, 200);
  assert.equal((await api('POST', `/convites/${digitado}/aceitar`, { token: j.token })).status, 200);
});
