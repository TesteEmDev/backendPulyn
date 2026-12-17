const test = require('node:test');
const assert = require('node:assert/strict');
const { contarPorEmpresa } = require('../utils/statusCheckpoint');

const AGORA = Date.parse('2026-12-17T13:00:00Z');
const haSegundos = (s) => new Date(AGORA - s * 1000).toISOString();

test('contarPorEmpresa conta o total e só os checkpoints com sinal recente como online', () => {
  const mapa = contarPorEmpresa([
    { empresaId: 'ADV', status: 'online', ultimoVisto: haSegundos(30) },
    { empresaId: 'ADV', status: 'online', ultimoVisto: haSegundos(170) },   // dentro dos 3 min
    { empresaId: 'ADV', status: 'online', ultimoVisto: haSegundos(200) },   // passou de 3 min: offline
    { empresaId: 'ADV', status: 'offline', ultimoVisto: haSegundos(10) },   // banco diz offline
    { empresaId: 'ADV', status: 'online', ultimoVisto: null },              // nunca visto
  ], AGORA);
  assert.deepEqual(mapa.get('adv'), { total: 5, online: 2 });
});

test('contarPorEmpresa separa as empresas e ignora linhas sem empresa', () => {
  const mapa = contarPorEmpresa([
    { empresaId: 'A', status: 'online', ultimoVisto: haSegundos(5) },
    { empresaId: 'a', status: 'online', ultimoVisto: haSegundos(5) },       // mesmo id com outra caixa
    { empresaId: 'B', status: 'offline', ultimoVisto: null },
    { empresaId: null, status: 'online', ultimoVisto: haSegundos(5) },
  ], AGORA);
  assert.deepEqual(mapa.get('a'), { total: 2, online: 2 });
  assert.deepEqual(mapa.get('b'), { total: 1, online: 0 });
  assert.equal(mapa.size, 2);
});

test('contarPorEmpresa aceita lista vazia ou ausente', () => {
  assert.equal(contarPorEmpresa([]).size, 0);
  assert.equal(contarPorEmpresa(undefined).size, 0);
});
