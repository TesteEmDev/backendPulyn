const test = require('node:test');
const assert = require('node:assert/strict');
const {
  aspas,
  dividirEmLotes,
  linhasPorComando,
  agruparFila,
  particionarPorTabela,
  montarSelectPorChave,
  montarDelete,
  montarUpsert,
  atrasoTentativaMs,
  ordenarTabelas,
  ehErroDeConexao,
  colunaDeEmpresa,
  podeEnviarDaEmpresa,
  chegaNaEmpresa,
  planejarAplicacao,
} = require('../utils/sincronizacaoSql');

test('aspas protege nomes camelCase e aspas dentro do nome', () => {
  assert.equal(aspas('eventoId'), '"eventoId"');
  assert.equal(aspas('a"b'), '"a""b"');
});

test('dividirEmLotes respeita o tamanho e mantém a ordem', () => {
  assert.deepEqual(dividirEmLotes([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(dividirEmLotes([], 3), []);
});

test('linhasPorComando nunca passa do limite de parâmetros do Postgres', () => {
  assert.ok(linhasPorComando(20) * 20 <= 65535);
  assert.equal(linhasPorComando(100000), 1);
});

test('agruparFila junta a mesma linha, mantém a ordem da primeira ocorrência e guarda todos os ids', () => {
  const chaves = { time: ['timeId'], crianca: ['criancaId'] };
  const grupos = agruparFila([
    { filaId: 1, tabela: 'time', chave: { timeId: 'A' }, tentativas: 0 },
    { filaId: 2, tabela: 'crianca', chave: { criancaId: 'C1' }, tentativas: 0 },
    { filaId: 3, tabela: 'time', chave: { timeId: 'A' }, tentativas: 2 },
    { filaId: 4, tabela: 'time', chave: { timeId: 'B' }, tentativas: 0 },
  ], chaves);
  assert.deepEqual(grupos.map((g) => [g.tabela, g.valores[0], g.ids]), [
    ['time', 'A', [1, 3]],
    ['crianca', 'C1', [2]],
    ['time', 'B', [4]],
  ]);
  assert.equal(grupos[0].tentativas, 2);
});

test('agruparFila anota a primeira e a última alteração de cada linha', () => {
  const grupos = agruparFila([
    { filaId: '10', tabela: 'crianca', chave: { criancaId: 'X' } },
    { filaId: '11', tabela: 'pulseira', chave: { codigo: 'P' } },
    { filaId: '12', tabela: 'crianca', chave: { criancaId: 'X' } },
  ], { crianca: ['criancaId'], pulseira: ['codigo'] });
  assert.deepEqual(grupos.map((g) => [g.tabela, g.primeiroId, g.ultimoId]), [['crianca', 10, 12], ['pulseira', 11, 11]]);
});

test('planejarAplicacao grava antes de apagar: a pulseira é desvinculada antes de a criança sumir', () => {
  // Na origem: criança X editada (10), pulseira P desvinculada (11), criança X apagada (12)
  const plano = planejarAplicacao([
    { tabela: 'crianca', valores: ['X'], linha: null, primeiro: 10, ultimo: 12 },
    { tabela: 'pulseira', valores: ['P'], linha: { codigo: 'P', criancaId: null }, primeiro: 11, ultimo: 11 },
  ]);
  assert.deepEqual(plano.gravar, [{ tabela: 'pulseira', itens: [{ codigo: 'P', criancaId: null }] }]);
  assert.deepEqual(plano.apagar, [{ tabela: 'crianca', itens: [['X']] }]);
});

test('planejarAplicacao: gravações na ordem da primeira alteração (pai antes do filho, mesmo se o pai mudou depois)', () => {
  // time T criado (1), criança C criada no time (2), time T editado (3)
  const plano = planejarAplicacao([
    { tabela: 'crianca', valores: ['C'], linha: { criancaId: 'C' }, primeiro: 2, ultimo: 2 },
    { tabela: 'time', valores: ['T'], linha: { timeId: 'T' }, primeiro: 1, ultimo: 3 },
  ]);
  assert.deepEqual(plano.gravar.map((p) => p.tabela), ['time', 'crianca']);
});

test('planejarAplicacao: exclusões na ordem da última alteração (filhos antes do pai, como na exclusão de um evento)', () => {
  // evento E editado (1), leitura L apagada (2), criança C apagada (3), time T apagado (4), evento E apagado (5)
  const plano = planejarAplicacao([
    { tabela: 'evento', valores: ['E'], linha: null, primeiro: 1, ultimo: 5 },
    { tabela: 'leitura', valores: ['L'], linha: null, primeiro: 2, ultimo: 2 },
    { tabela: 'crianca', valores: ['C1'], linha: null, primeiro: 3, ultimo: 3 },
    { tabela: 'crianca', valores: ['C2'], linha: null, primeiro: 3, ultimo: 3 },
    { tabela: 'time', valores: ['T'], linha: null, primeiro: 4, ultimo: 4 },
  ]);
  assert.deepEqual(plano.gravar, []);
  assert.deepEqual(plano.apagar.map((p) => [p.tabela, p.itens.length]), [['leitura', 1], ['crianca', 2], ['time', 1], ['evento', 1]]);
});

test('agruparFila trata a chave numérica e a textual como a mesma linha', () => {
  const grupos = agruparFila([
    { filaId: 1, tabela: 'configuracao', chave: { configuracaoId: 7 } },
    { filaId: 2, tabela: 'configuracao', chave: { configuracaoId: '7' } },
  ], { configuracao: ['configuracaoId'] });
  assert.equal(grupos.length, 1);
  assert.deepEqual(grupos[0].ids, [1, 2]);
});

test('particionarPorTabela só junta sequências consecutivas, sem trocar a ordem entre tabelas', () => {
  const blocos = particionarPorTabela([{ tabela: 'a' }, { tabela: 'a' }, { tabela: 'b' }, { tabela: 'a' }]);
  assert.deepEqual(blocos.map((b) => [b.tabela, b.grupos.length]), [['a', 2], ['b', 1], ['a', 1]]);
});

test('montarSelectPorChave e montarDelete suportam chave simples e composta', () => {
  const simples = montarSelectPorChave({ tabela: 'time', colunas: ['timeId'], chaves: [['A'], ['B']] });
  assert.equal(simples.text, 'SELECT * FROM "time" WHERE ("timeId") IN (($1), ($2))');
  assert.deepEqual(simples.values, ['A', 'B']);

  const composta = montarDelete({ tabela: 'criancaConquista', colunas: ['criancaId', 'conquistaId'], chaves: [['c', 'q'], ['d', 'r']] });
  assert.equal(composta.text, 'DELETE FROM "criancaConquista" WHERE ("criancaId", "conquistaId") IN (($1, $2), ($3, $4))');
  assert.deepEqual(composta.values, ['c', 'q', 'd', 'r']);
});

test('montarUpsert grava a linha inteira e atualiza tudo menos a chave', () => {
  const { text, values } = montarUpsert({
    tabela: 'time',
    colunas: ['timeId', 'nome', 'cor'],
    colunasChave: ['timeId'],
    linhas: [{ timeId: 'A', nome: 'Azul', cor: '#00f' }, { timeId: 'B', nome: 'Verde', cor: undefined }],
  });
  assert.equal(
    text,
    'INSERT INTO "time" ("timeId", "nome", "cor") VALUES ($1, $2, $3), ($4, $5, $6) '
    + 'ON CONFLICT ("timeId") DO UPDATE SET "nome" = EXCLUDED."nome", "cor" = EXCLUDED."cor"'
  );
  assert.deepEqual(values, ['A', 'Azul', '#00f', 'B', 'Verde', null]);
});

test('montarUpsert usa DO NOTHING quando a tabela só tem colunas de chave', () => {
  const { text } = montarUpsert({
    tabela: 'eventoBrincadeira', colunas: ['eventoId', 'brincadeiraId'], colunasChave: ['eventoId', 'brincadeiraId'],
    linhas: [{ eventoId: 'e', brincadeiraId: 'b' }],
  });
  assert.match(text, /ON CONFLICT \("eventoId", "brincadeiraId"\) DO NOTHING$/);
});

test('atrasoTentativaMs cresce e para em 15 minutos', () => {
  assert.equal(atrasoTentativaMs(1), 5000);
  assert.equal(atrasoTentativaMs(2), 10000);
  assert.equal(atrasoTentativaMs(3), 20000);
  assert.equal(atrasoTentativaMs(50), 15 * 60 * 1000);
  assert.equal(atrasoTentativaMs(0), 5000);
});

test('ordenarTabelas põe o pai antes do filho e tolera ciclos', () => {
  const ordem = ordenarTabelas(['crianca', 'time', 'evento', 'empresa'], [
    { filho: 'crianca', pai: 'time' }, { filho: 'crianca', pai: 'evento' },
    { filho: 'time', pai: 'evento' }, { filho: 'evento', pai: 'empresa' }, { filho: 'time', pai: 'empresa' },
  ]);
  assert.deepEqual(ordem, ['empresa', 'evento', 'time', 'crianca']);

  const comCiclo = ordenarTabelas(['a', 'b', 'c'], [{ filho: 'a', pai: 'b' }, { filho: 'b', pai: 'a' }]);
  assert.deepEqual(comCiclo.sort(), ['a', 'b', 'c']);
});

test('ehErroDeConexao separa queda de rede de erro de dados', () => {
  assert.equal(ehErroDeConexao({ code: 'ECONNREFUSED' }), true);
  assert.equal(ehErroDeConexao({ code: 'ENOTFOUND' }), true);
  assert.equal(ehErroDeConexao({ code: '57P01' }), true);
  assert.equal(ehErroDeConexao({ message: 'Connection terminated unexpectedly' }), true);
  assert.equal(ehErroDeConexao({ code: '23503', message: 'violates foreign key', severity: 'ERROR' }), false);
  assert.equal(ehErroDeConexao({ code: '23505', message: 'duplicate key' }), false);
  assert.equal(ehErroDeConexao(null), false);
});

test('colunaDeEmpresa acha o vínculo com a empresa, nos dois nomes de coluna', () => {
  assert.equal(colunaDeEmpresa('evento', ['eventoId', 'empresaId']), 'empresaId');
  assert.equal(colunaDeEmpresa('evento', ['eventoId', 'empresa_id']), 'empresa_id');
  assert.equal(colunaDeEmpresa('empresas', ['id', 'nome']), 'id');
  assert.equal(colunaDeEmpresa('clientes', ['clienteId', 'nome']), null);
});

test('podeEnviarDaEmpresa sobe tudo sem empresa definida e só a empresa com ela', () => {
  const colunas = ['eventoId', 'empresaId'];
  assert.equal(podeEnviarDaEmpresa({ tabela: 'evento', colunas, linha: { empresaId: 'x' }, empresaId: null }), true);
  assert.equal(podeEnviarDaEmpresa({ tabela: 'evento', colunas, linha: { empresaId: 'A' }, empresaId: 'A' }), true);
  assert.equal(podeEnviarDaEmpresa({ tabela: 'evento', colunas, linha: { empresaId: 'B' }, empresaId: 'A' }), false);
  assert.equal(podeEnviarDaEmpresa({ tabela: 'evento', colunas, linha: undefined, empresaId: 'A' }), true, 'exclusão da empresa passa');
  assert.equal(podeEnviarDaEmpresa({ tabela: 'clientes', colunas: ['clienteId'], linha: { clienteId: '1' }, empresaId: 'A' }), false, 'tabela sem vínculo não sobe');
  assert.equal(podeEnviarDaEmpresa({ tabela: 'empresas', colunas: ['id'], linha: { id: 'A' }, empresaId: 'A' }), true);
  assert.equal(podeEnviarDaEmpresa({ tabela: 'empresas', colunas: ['id'], linha: { id: 'B' }, empresaId: 'A' }), false);
});

const colunasPulseira = ['codigo', 'empresaId', 'statusTransferencia', 'empresaDestinoId'];
const pulseira = (campos) => ({ codigo: 'X', empresaId: 'MASTER', statusTransferencia: 'estoque', empresaDestinoId: null, ...campos });

test('pulseira do master recusada ou devolvida (estoque) sobe; pendente e de outro buffet não', () => {
  const sobe = (linha) => podeEnviarDaEmpresa({ tabela: 'pulseira', colunas: colunasPulseira, linha, empresaId: 'BUFFET' });
  assert.equal(sobe(pulseira({ empresaId: 'BUFFET', statusTransferencia: 'aceito' })), true, 'a do buffet');
  assert.equal(sobe(pulseira({ statusTransferencia: 'estoque' })), true, 'voltou ao estoque do master');
  assert.equal(sobe(pulseira({ statusTransferencia: 'pendente', empresaDestinoId: 'BUFFET' })), false, 'pendente só desce');
  assert.equal(sobe(pulseira({ empresaId: 'OUTRO', statusTransferencia: 'aceito' })), false, 'de outro buffet');
  // outra tabela não ganha a exceção
  assert.equal(podeEnviarDaEmpresa({ tabela: 'evento', colunas: ['eventoId', 'empresaId'], linha: { empresaId: 'MASTER', statusTransferencia: 'estoque' }, empresaId: 'BUFFET' }), false);
});

test('chegaNaEmpresa: a pulseira pendente enviada ao buffet desce, o resto do master não', () => {
  const chega = (linha, empresaId = 'BUFFET') => chegaNaEmpresa({ tabela: 'pulseira', colunas: colunasPulseira, linha, empresaId });
  assert.equal(chega(pulseira({ empresaId: 'BUFFET', statusTransferencia: 'aceito' })), true, 'do buffet');
  assert.equal(chega(pulseira({ statusTransferencia: 'pendente', empresaDestinoId: 'BUFFET' })), true, 'pendente para ele');
  assert.equal(chega(pulseira({ statusTransferencia: 'pendente', empresaDestinoId: 'OUTRO' })), false, 'pendente para outro buffet');
  assert.equal(chega(pulseira({ statusTransferencia: 'estoque' })), false, 'estoque do master (inclusive depois de recusada)');
  assert.equal(chega(undefined), false, 'sumiu da nuvem');
  assert.equal(chega(pulseira({ statusTransferencia: 'pendente', empresaDestinoId: 'BUFFET' }), null), true, 'sem empresa definida, tudo');
  assert.equal(chegaNaEmpresa({ tabela: 'clientes', colunas: ['clienteId'], linha: { clienteId: '1' }, empresaId: 'BUFFET' }), false, 'tabela sem vínculo');
});
