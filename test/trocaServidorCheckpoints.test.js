const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizarServidor, agendar, cancelar, aoReceberHeartbeat, listar, VALIDADE_MS } = require('../utils/trocaServidorCheckpoints');

test('o endereço precisa ser https:// sem espaço, e a barra do final é tirada', () => {
  assert.equal(normalizarServidor(' https://192.168.0.60/ '), 'https://192.168.0.60');
  assert.equal(normalizarServidor('https://backendpulyn.onrender.com'), 'https://backendpulyn.onrender.com');
  assert.equal(normalizarServidor('http://192.168.0.60'), null);
  assert.equal(normalizarServidor('192.168.0.60'), null);
  assert.equal(normalizarServidor('https://a b.com.br'), null);
  assert.equal(normalizarServidor('https://x"y.com.br'), null);
  assert.equal(normalizarServidor('https://'), null);
  assert.equal(normalizarServidor(null), null);
});

test('a placa recebe o endereço novo até informar que já usa ele', () => {
  agendar(['t1'], 'https://192.168.0.60', 1000);
  assert.equal(aoReceberHeartbeat('t1', { servidor: 'https://192.168.0.50' }, 2000), 'https://192.168.0.60');
  assert.equal(aoReceberHeartbeat('T1', { servidor: 'https://192.168.0.50' }, 62000), 'https://192.168.0.60');
  assert.equal(listar(62000).find((p) => p.checkpointId === 't1').estado, 'aguardando');

  // Depois da troca a placa se apresenta no endereço novo: o pedido some da entrega e fica marcado como trocado
  assert.equal(aoReceberHeartbeat('t1', { servidor: 'https://192.168.0.60/' }, 122000), null);
  assert.equal(listar(122000).find((p) => p.checkpointId === 't1').estado, 'trocado');
  assert.equal(aoReceberHeartbeat('t1', { servidor: 'https://192.168.0.60' }, 182000), null);
});

test('se a placa não consegue usar o endereço novo, o pedido falha e não é repetido a cada minuto', () => {
  agendar(['t2'], 'https://10.0.0.9', 1000);
  assert.equal(aoReceberHeartbeat('t2', { servidor: 'https://192.168.0.50' }, 2000), 'https://10.0.0.9');
  assert.equal(aoReceberHeartbeat('t2', { servidor: 'https://192.168.0.50', trocaErro: 'sem conexão com o servidor novo' }, 3000), null);
  const pedido = listar(3000).find((p) => p.checkpointId === 't2');
  assert.equal(pedido.estado, 'falhou');
  assert.match(pedido.detalhe, /sem conexão/);
  assert.equal(aoReceberHeartbeat('t2', { servidor: 'https://192.168.0.50' }, 63000), null);

  // O master pode pedir de novo
  agendar(['t2'], 'https://10.0.0.9', 70000);
  assert.equal(aoReceberHeartbeat('t2', { servidor: 'https://192.168.0.50' }, 71000), 'https://10.0.0.9');
});

test('placa sem pedido não recebe nada; placa antiga (sem "servidor" no corpo) continua aguardando', () => {
  assert.equal(aoReceberHeartbeat('sem-pedido', {}, 1000), null);
  agendar(['t3'], 'https://192.168.0.60', 1000);
  assert.equal(aoReceberHeartbeat('t3', {}, 2000), 'https://192.168.0.60');
  assert.equal(listar(2000).find((p) => p.checkpointId === 't3').estado, 'aguardando');
});

test('o pedido vence depois da validade e pode ser cancelado', () => {
  agendar(['t4'], 'https://192.168.0.60', 1000);
  agendar(['t5'], 'https://192.168.0.60', 5000);
  assert.equal(aoReceberHeartbeat('t4', {}, 1000 + VALIDADE_MS + 1), null);
  assert.equal(listar(1000 + VALIDADE_MS + 1).some((p) => p.checkpointId === 't4'), false);
  assert.equal(cancelar(['t5', 'nao-existe']), 1);
  assert.equal(aoReceberHeartbeat('t5', {}, 2000), null);
});
