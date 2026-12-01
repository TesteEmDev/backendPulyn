const test = require('node:test');
const assert = require('node:assert/strict');
const { ONLINE_ATE_MS, statusEfetivo } = require('../utils/statusCheckpoint');

const agora = Date.parse('2026-10-30T15:00:00Z');
const haSegundos = (s) => new Date(agora - s * 1000);

test('online só com heartbeat recente', () => {
  assert.equal(statusEfetivo('online', haSegundos(5), agora), 'online');
  assert.equal(statusEfetivo('online', haSegundos(ONLINE_ATE_MS / 1000), agora), 'online');
  assert.equal(statusEfetivo('online', haSegundos(ONLINE_ATE_MS / 1000 + 1), agora), 'offline');
  assert.equal(statusEfetivo('online', haSegundos(3600), agora), 'offline');
});

test('placa desligada: o banco ainda diz online, mas a lista mostra offline', () => {
  assert.equal(statusEfetivo('online', haSegundos(15 * 60), agora), 'offline');
});

test('sem registro de quando foi vista, ou status que não é online: offline', () => {
  assert.equal(statusEfetivo('online', null, agora), 'offline');
  assert.equal(statusEfetivo('online', undefined, agora), 'offline');
  assert.equal(statusEfetivo('online', 'lixo', agora), 'offline');
  assert.equal(statusEfetivo('offline', haSegundos(1), agora), 'offline');
  assert.equal(statusEfetivo(null, haSegundos(1), agora), 'offline');
  assert.equal(statusEfetivo(' ONLINE ', haSegundos(1), agora), 'online');
});

test('marcarSemSinalComoOffline: só quem está online e sem sinal há mais de 3 min, pela mesma janela das telas', async () => {
  const { marcarSemSinalComoOffline, ONLINE_ATE_MS } = require('../utils/statusCheckpoint');
  let sql = null;
  let params = null;
  const query = async (texto, valores) => { sql = texto; params = valores; return { rowsAffected: [4] }; };
  const agora = Date.parse('2026-12-01T15:00:00Z');
  assert.equal(await marcarSemSinalComoOffline(query, agora), 4);
  assert.match(sql, /SET status = 'offline'/);
  assert.match(sql, /= 'online'/, 'só mexe em quem está online');
  assert.match(sql, /ultimoVisto IS NULL OR ultimoVisto < @limite/);
  assert.equal(params.limite.getTime(), agora - ONLINE_ATE_MS);
  assert.equal(ONLINE_ATE_MS, 3 * 60 * 1000);
  assert.equal(await marcarSemSinalComoOffline(async () => ({}), agora), 0, 'sem rowsAffected: 0');
});
