const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizarPosicao3d, validarImagemMapa3d, LIMITE_IMAGEM } = require('../utils/mapa3d');

test('normalizarPosicao3d: mantém 2 casas e limita entre 0 e 100', () => {
  assert.equal(normalizarPosicao3d(31.9123), 31.91);
  assert.equal(normalizarPosicao3d('46.335'), 46.34);
  assert.equal(normalizarPosicao3d(0), 0);
  assert.equal(normalizarPosicao3d(100), 100);
  assert.equal(normalizarPosicao3d(-5), 0);
  assert.equal(normalizarPosicao3d(250), 100);
});

test('normalizarPosicao3d: vazio ou texto inválido limpa a posição', () => {
  assert.equal(normalizarPosicao3d(null), null);
  assert.equal(normalizarPosicao3d(undefined), null);
  assert.equal(normalizarPosicao3d(''), null);
  assert.equal(normalizarPosicao3d('abc'), null);
  assert.equal(normalizarPosicao3d(NaN), null);
  assert.equal(normalizarPosicao3d(Infinity), null);
});

test('validarImagemMapa3d: aceita PNG, JPG e WEBP', () => {
  assert.equal(validarImagemMapa3d('data:image/webp;base64,AAAA'), null);
  assert.equal(validarImagemMapa3d('data:image/png;base64,AAAA'), null);
  assert.equal(validarImagemMapa3d('data:image/jpeg;base64,AAAA'), null);
});

test('validarImagemMapa3d: recusa o que não é imagem comum ou é grande demais', () => {
  assert.match(validarImagemMapa3d('data:text/html;base64,AAAA'), /PNG, JPG ou WEBP/);
  assert.match(validarImagemMapa3d('data:image/svg+xml;base64,AAAA'), /PNG, JPG ou WEBP/);
  assert.match(validarImagemMapa3d(null), /PNG, JPG ou WEBP/);
  assert.match(validarImagemMapa3d('http://x/y.png'), /PNG, JPG ou WEBP/);
  assert.match(validarImagemMapa3d('data:image/png;base64,' + 'A'.repeat(LIMITE_IMAGEM)), /muito grande/);
});
