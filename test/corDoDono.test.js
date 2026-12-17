const test = require('node:test');
const assert = require('node:assert/strict');
const { corParaHex, resolverCorDaCrianca } = require('../utils/corDoDono');

test('corParaHex: hex com ou sem #, de 3 ou 6 dígitos, sempre maiúsculo com #', () => {
  assert.equal(corParaHex('#ffb300'), '#FFB300');
  assert.equal(corParaHex('8BE28B'), '#8BE28B');
  assert.equal(corParaHex('#fa0'), '#FFAA00');
  assert.equal(corParaHex('  #FF8FA3 '), '#FF8FA3');
});

test('corParaHex: converte o hsl(...) usado como cor de reserva da criança', () => {
  assert.equal(corParaHex('hsl(0, 100%, 50%)'), '#FF0000');
  assert.equal(corParaHex('hsl(120, 100%, 50%)'), '#00FF00');
  assert.equal(corParaHex('hsl(240, 100%, 50%)'), '#0000FF');
  assert.equal(corParaHex('hsl(360, 100%, 50%)'), '#FF0000');
  assert.match(corParaHex('hsl(210, 70%, 60%)'), /^#[0-9A-F]{6}$/);
});

test('corParaHex: o que a placa não entende vira texto vazio', () => {
  for (const ruim of ['', null, undefined, 'vermelho', '#12', '#GGGGGG', 'rgb(1,2,3)', 'hsl(a, b, c)']) {
    assert.equal(corParaHex(ruim), '', String(ruim));
  }
});

test('resolverCorDaCrianca: prefere a cor do jogo, depois a do cadastro, depois a da equipe', async () => {
  const consulta = (linha) => async () => linha;
  assert.deepEqual(await resolverCorDaCrianca('c1', consulta({ nome: 'Ana', corParticipante: '#FFB300', corCrianca: '#111111', corTime: '#222222' })), { nome: 'Ana', cor: '#FFB300' });
  assert.deepEqual(await resolverCorDaCrianca('c1', consulta({ nome: 'Ana', corParticipante: null, corCrianca: '#8BE28B', corTime: '#222222' })), { nome: 'Ana', cor: '#8BE28B' });
  assert.deepEqual(await resolverCorDaCrianca('c1', consulta({ nome: 'Ana', corParticipante: null, corCrianca: null, corTime: '#1E9BD7' })), { nome: 'Ana', cor: '#1E9BD7' });
});

test('resolverCorDaCrianca: cor inválida é pulada para a próxima; sem nenhuma, cor vazia', async () => {
  const consulta = (linha) => async () => linha;
  assert.equal((await resolverCorDaCrianca('c1', consulta({ nome: 'Ana', corParticipante: 'azul', corCrianca: '#112233', corTime: null }))).cor, '#112233');
  assert.equal((await resolverCorDaCrianca('c1', consulta({ nome: 'Ana', corParticipante: null, corCrianca: null, corTime: null }))).cor, '');
});

test('resolverCorDaCrianca: criança que não existe ou id vazio devolve null', async () => {
  assert.equal(await resolverCorDaCrianca('x', async () => undefined), null);
  assert.equal(await resolverCorDaCrianca('', async () => { throw new Error('não deveria consultar'); }), null);
});
