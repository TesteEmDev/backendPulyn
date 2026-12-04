// Tag UHF extra da pulseira: um único EPC vale no mapa de calor (a extra, quando existe; senão a tag da pulseira).
const test = require('node:test');
const assert = require('node:assert/strict');

const { indexarPulseirasPorTag, epcEmUso, juntarBaldes, filtroDePulseiras } = require('../utils/uhfMapa');
const { JANELA_MS } = require('../utils/uhfLote');
const { conferirTagExtra } = require('../routes/uhf');

const EPC_A = '000000000000000000000A01';   // EPC vinculado da pulseira A (tag no lote: A01)
const EXTRA_A = 'E28011700000020F1A2B3C4D'; // tag extra da pulseira A
const EXTRA_B = 'E28011700000020F1A2B3C99';

test('sem tag extra: vale a tag da pulseira (EPC vinculado e o padrão antigo), como antes', () => {
  const { porTag, substituidas } = indexarPulseirasPorTag([
    { codigo: 'AA11', epc: EPC_A, epcExtra: null, criancaId: 'c1' },
    { codigo: 'BB22', epc: null, epcExtra: null, criancaId: 'c2' },
  ]);
  assert.equal(porTag.get('A01').codigo, 'AA11');
  assert.equal(porTag.get('AA11').codigo, 'AA11');   // padrão antigo continua
  assert.equal(porTag.get('BB22').codigo, 'BB22');
  assert.equal(substituidas.size, 0);
});

test('com tag extra: só a extra vale; a tag da pulseira fica fora do mapa e aparece como substituída', () => {
  const { porTag, substituidas } = indexarPulseirasPorTag([
    { codigo: 'AA11', epc: EPC_A, epcExtra: EXTRA_A, criancaId: 'c1' },
  ]);
  assert.equal(porTag.get('E28011700000020F1A2B3C4D').codigo, 'AA11');
  assert.equal(porTag.has('A01'), false);
  assert.equal(porTag.has('AA11'), false);
  assert.equal(substituidas.get('A01').codigo, 'AA11');
  assert.equal(substituidas.get('AA11').codigo, 'AA11');
});

test('a tag da pulseira substituída não tira a tag de outra pulseira', () => {
  // A usa a extra; o padrão antigo de A (AA11) coincide com o EPC vinculado de B: continua sendo de B.
  const { porTag, substituidas } = indexarPulseirasPorTag([
    { codigo: 'AA11', epc: null, epcExtra: EXTRA_A },
    { codigo: 'BB22', epc: '0000000000000000000000AA11'.slice(-24), epcExtra: null },
  ]);
  assert.equal(porTag.get('AA11').codigo, 'BB22');
  assert.equal(substituidas.has('AA11'), false);
});

test('epcEmUso: extra > EPC vinculado > código NFC com zeros', () => {
  assert.equal(epcEmUso({ codigo: 'AA11', epc: EPC_A, epcExtra: EXTRA_A }), EXTRA_A);
  assert.equal(epcEmUso({ codigo: 'AA11', epc: EPC_A, epcExtra: null }), EPC_A);
  assert.equal(epcEmUso({ codigo: 'AA11', epc: null, epcExtra: null }), '00000000000000000000AA11');
});

test('mapa: criança com tag extra aparece uma vez só, mesmo com as duas tags lidas', () => {
  const pulseiras = indexarPulseirasPorTag([
    { codigo: 'AA11', epc: EPC_A, epcExtra: EXTRA_A, criancaId: 'c1', eventoId: 'e1' },
  ]).porTag;
  const antenas = [
    { antenaId: 'a1', leitorId: 'l1', mapaX: 100, mapaY: 100, raioMetros: 1.2, ativa: true },
    { antenaId: 'a2', leitorId: 'l1', mapaX: 300, mapaY: 200, raioMetros: 1.2, ativa: true },
  ];
  const alvo = new Date(Math.floor(Date.parse('2026-12-04T15:00:00Z') / JANELA_MS) * JANELA_MS);
  const amostra = (antenaId, codigo, rssiMed) => ({ balde: alvo, antenaId, codigo, n: 5, ciclos: 5, rssiMed });
  const amostras = [
    amostra('a1', 'E28011700000020F1A2B3C4D', -50),   // tag extra perto da antena 1
    amostra('a2', 'A01', -55),                         // tag da pulseira (ignorada) perto da antena 2
  ];
  const ciclos = new Map();
  const { atual } = juntarBaldes({
    antenas, amostras, ciclos, escala: null, incluir: filtroDePulseiras(pulseiras, { eventoId: 'e1' }), alvo, modo: 'agora',
  });
  assert.equal(atual.posicoes.length, 1);
  assert.equal(atual.posicoes[0].codigo, 'E28011700000020F1A2B3C4D');
});

test('conferirTagExtra: aceita tag livre e a extra atual; recusa a tag da própria pulseira e a de outra', () => {
  const todas = [
    { codigo: 'AA11', epc: EPC_A, epcExtra: null },
    { codigo: 'BB22', epc: null, epcExtra: EXTRA_B },
    { codigo: 'CC33', epc: null, epcExtra: null },
  ];
  const a = todas[0];
  assert.doesNotThrow(() => conferirTagExtra(todas, a, 'E28011700000020F1A2B3C4D'));
  assert.throws(() => conferirTagExtra(todas, a, 'A01'), (e) => e.statusCode === 400);          // EPC da própria pulseira
  assert.throws(() => conferirTagExtra(todas, a, 'AA11'), (e) => e.statusCode === 400);         // NFC da própria pulseira
  assert.throws(() => conferirTagExtra(todas, a, 'E28011700000020F1A2B3C99'), (e) => e.statusCode === 409 && /BB22 \(tag extra\)/.test(e.message));
  assert.throws(() => conferirTagExtra(todas, a, 'CC33'), (e) => e.statusCode === 409);         // NFC de outra pulseira
  assert.doesNotThrow(() => conferirTagExtra(todas, todas[1], 'E28011700000020F1A2B3C99'));     // a extra que já é dela
});

test('conferirTagExtra: a tag substituída de outra pulseira continua sendo dela', () => {
  const todas = [
    { codigo: 'AA11', epc: EPC_A, epcExtra: EXTRA_A },
    { codigo: 'CC33', epc: null, epcExtra: null },
  ];
  assert.throws(() => conferirTagExtra(todas, todas[1], 'A01'), (e) => e.statusCode === 409 && /AA11/.test(e.message));
});
