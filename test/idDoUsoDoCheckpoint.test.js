const test = require('node:test');
const assert = require('node:assert/strict');

// O módulo abre o banco ao ser carregado em alguns ambientes: só precisamos da função pura.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://x:x@127.0.0.1:1/x';
const { idDoUsoDoCheckpoint } = require('../utils/checkpointsDoEvento');

test('o id do uso do checkpoint é o mesmo em qualquer servidor (nuvem e buffet gravam a mesma linha)', () => {
  const a = idDoUsoDoCheckpoint('1895e573-7c6a-4d11-9a10-aaaaaaaaaaaa', '14');
  assert.equal(a, idDoUsoDoCheckpoint('1895e573-7c6a-4d11-9a10-aaaaaaaaaaaa', '14'));
  assert.equal(a, idDoUsoDoCheckpoint('1895E573-7C6A-4D11-9A10-AAAAAAAAAAAA', 14), 'caixa do evento e tipo do checkpoint não mudam o id');
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, 'cabe em varchar(36) e é um uuid v5');
});

test('eventos ou checkpoints diferentes geram ids diferentes', () => {
  const base = idDoUsoDoCheckpoint('evento-1', '14');
  assert.notEqual(base, idDoUsoDoCheckpoint('evento-2', '14'));
  assert.notEqual(base, idDoUsoDoCheckpoint('evento-1', '15'));
  // O ID do checkpoint só aceita letras, números, - e _ (nunca |), e o do evento é um uuid: o separador não confunde os campos.
});
