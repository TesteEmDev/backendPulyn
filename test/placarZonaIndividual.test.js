const test = require('node:test');
const assert = require('node:assert/strict');
const { numero, montarParticipantes } = require('../utils/placarZonaIndividual');

test('numero: texto do numeric do banco vira número; lixo vira 0', () => {
  assert.equal(numero('166.00'), 166);
  assert.equal(numero('0.00'), 0);
  assert.equal(numero(null), 0);
  assert.equal(numero('abc'), 0);
});

test('o bug: o total vem do banco como texto, e texto + 10 não é uma soma', () => {
  assert.equal('0.00' + 10, '0.0010');            // o que o código fazia
  assert.equal(numero('0.00') + 10, 10);          // o que deve fazer
  assert.equal(numero('10.00') + 11, 21);
});

test('montarParticipantes: pontos como número, mais pontos primeiro, posição calculada', () => {
  const lista = montarParticipantes([
    { criancaId: 'a', nome: 'Ana', pontosTotais: '30.00', checkpointsLidos: 3, status: 'active', cor: '#FF0000' },
    { criancaId: 'b', nome: 'Beto', pontosTotais: '166.00', checkpointsLidos: 16, status: 'active', cor: '#00FF00' },
    { criancaId: 'c', nome: 'Caio', pontosTotais: '0.00', checkpointsLidos: 0, status: 'active', cor: null },
  ], () => '#123456');
  assert.deepEqual(lista.map((p) => [p.name, p.totalPoints, p.ranking]), [['Beto', 166, 1], ['Ana', 30, 2], ['Caio', 0, 3]]);
  assert.equal(typeof lista[0].totalPoints, 'number');
  assert.equal(lista[2].color, '#123456');        // sem cor guardada: usa a de reserva
  assert.equal(lista[0].color, '#00FF00');
});

test('montarParticipantes: empate divide a posição, desempata por leituras e depois por nome; todos entram, mesmo zerados', () => {
  const lista = montarParticipantes([
    { criancaId: '1', nome: 'Zeca', pontosTotais: '0.00', checkpointsLidos: 0 },
    { criancaId: '2', nome: 'Ana', pontosTotais: '0.00', checkpointsLidos: 0 },
    { criancaId: '3', nome: 'Bia', pontosTotais: '50.00', checkpointsLidos: 5 },
    { criancaId: '4', nome: 'Davi', pontosTotais: '50.00', checkpointsLidos: 4 },
  ]);
  assert.deepEqual(lista.map((p) => [p.name, p.ranking]), [['Bia', 1], ['Davi', 1], ['Ana', 3], ['Zeca', 3]]);
});

test('montarParticipantes: lista vazia ou ausente', () => {
  assert.deepEqual(montarParticipantes([]), []);
  assert.deepEqual(montarParticipantes(undefined), []);
});
