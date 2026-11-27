const test = require('node:test');
const assert = require('node:assert/strict');
const { lerAssinaturas, prepararConexaoUnica, recebeEvento, MAX_EVENTOS } = require('../utils/conexaoUnica');

const endereco = (busca) => new URL(`ws://servidor/${busca}`);

test('lê evento, empresa e dados do endereço (sem repetir evento)', () => {
  const a = lerAssinaturas(endereco('?scope=multi&evento=Ev1&evento=ev1&evento=ev2&empresa=1&dados=1'));
  assert.deepEqual(a, { eventos: ['Ev1', 'ev2'], empresa: true, dados: true });
  assert.deepEqual(lerAssinaturas(endereco('?scope=multi')), { eventos: [], empresa: false, dados: false });
  const muitos = lerAssinaturas(endereco(`?scope=multi${[1, 2, 3, 4, 5].map((n) => `&evento=e${n}`).join('')}`));
  assert.equal(muitos.eventos.length, MAX_EVENTOS);
});

test('sem token não conecta', async () => {
  const r = await prepararConexaoUnica({ assinaturas: { eventos: [], empresa: true, dados: true }, usuario: null, autorizarEvento: async () => true });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 1008);
});

test('evento de outra empresa fecha a conexão; o master pode qualquer evento', async () => {
  const assinaturas = { eventos: ['ev-de-outro'], empresa: false, dados: false };
  const negado = await prepararConexaoUnica({ assinaturas, usuario: { role: 'admin' }, autorizarEvento: async () => false });
  assert.equal(negado.ok, false);
  assert.equal(negado.codigo, 1008);
  let consultou = false;
  const master = await prepararConexaoUnica({ assinaturas, usuario: { role: 'master' }, autorizarEvento: async () => { consultou = true; return false; } });
  assert.equal(master.ok, true);
  assert.equal(consultou, false);
});

test('falha no banco ao autorizar fecha com 1011', async () => {
  const r = await prepararConexaoUnica({
    assinaturas: { eventos: ['ev1'], empresa: false, dados: false },
    usuario: { role: 'reception' },
    autorizarEvento: async () => { throw new Error('banco fora'); },
  });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 1011);
});

test('o kiosk não recebe o canal de dados; os demais recebem', async () => {
  const assinaturas = { eventos: ['EV1'], empresa: true, dados: true };
  const kiosk = await prepararConexaoUnica({ assinaturas, usuario: { role: 'kiosk' }, autorizarEvento: async () => true });
  assert.equal(kiosk.ok, true);
  assert.equal(kiosk.dados, false);
  assert.equal(kiosk.empresa, true);
  const recepcao = await prepararConexaoUnica({ assinaturas, usuario: { role: 'reception' }, autorizarEvento: async () => true });
  assert.equal(recepcao.dados, true);
  assert.deepEqual([...recepcao.eventos], ['ev1']);
});

test('recebeEvento vale para a conexão única e para as antigas', () => {
  assert.equal(recebeEvento({ eventos: new Set(['ev1', 'ev2']) }, ' EV2 '), true);
  assert.equal(recebeEvento({ eventos: new Set(['ev1']) }, 'ev3'), false);
  assert.equal(recebeEvento({ eventos: new Set() }, 'ev1'), false);
  assert.equal(recebeEvento({ eventoId: 'Ev1' }, 'ev1'), true);
  assert.equal(recebeEvento({ eventoId: 'company-control' }, 'ev1'), false);
  assert.equal(recebeEvento({ eventoId: 'ev1' }, ''), false);
});
