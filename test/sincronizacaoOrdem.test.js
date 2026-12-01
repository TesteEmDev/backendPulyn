// Sincronização com bancos falsos que impõem a chave estrangeira pulseira.criancaId -> crianca, como o PostgreSQL.
// Reproduz o caso que travava a puxada da nuvem (21 mil vezes no log de um buffet): na nuvem a pulseira foi
// desvinculada e a criança apagada; aqui a criança era apagada antes de a pulseira ser desvinculada e o lote falhava
// a cada ciclo. E o caso do envio (a nuvem recusava apagar a criança antes de a pulseira sair dela).
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarSincronizador } = require('../utils/sincronizacao');

const EMPRESA = 'E1';
const TABELAS = {
  crianca: { chave: ['criancaId'], colunas: ['criancaId', 'nome', 'empresaId'] },
  pulseira: { chave: ['codigo'], colunas: ['codigo', 'criancaId', 'empresaId'] },
};
const FKS = [{ filho: 'pulseira', coluna: 'criancaId', pai: 'crianca' }];

function erroFk(texto) {
  const erro = new Error(texto);
  erro.code = '23503';
  return erro;
}

// Banco falso: guarda as linhas por tabela e entende só os comandos que o sincronizador usa.
function criarBanco({ fila = [] } = {}) {
  let dados = { crianca: new Map(), pulseira: new Map() };
  const estado = new Map();
  const filaLocal = fila;   // entradas { filaId, tabela, chave, tentativas, enviadoEm, erro }
  const filaNuvem = [];      // entradas { filaId, tabela, chave, criadoEm, empresaId }
  const chaveTexto = (tabela, linha) => JSON.stringify(TABELAS[tabela].chave.map((c) => String(linha[c])));
  const comandos = [];

  const conferirFkAoGravar = (tabela, linha) => {
    for (const fk of FKS) {
      if (fk.filho !== tabela || linha[fk.coluna] == null) continue;
      if (!dados[fk.pai].has(JSON.stringify([String(linha[fk.coluna])]))) {
        throw erroFk(`insert or update on table "${tabela}" violates foreign key constraint (pai ${linha[fk.coluna]} não existe)`);
      }
    }
  };
  const conferirFkAoApagar = (tabela, linha) => {
    for (const fk of FKS) {
      if (fk.pai !== tabela) continue;
      const id = String(linha[TABELAS[tabela].chave[0]]);
      for (const filho of dados[fk.filho].values()) {
        if (String(filho[fk.coluna]) === id) throw erroFk(`update or delete on table "${tabela}" violates foreign key constraint on table "${fk.filho}"`);
      }
    }
  };

  function executar(text, values = []) {
    const sql = String(text).trim();
    if (/information_schema\.columns/.test(sql)) {
      return { rows: Object.entries(TABELAS).map(([tabela, t]) => ({ tabela, colunas: t.colunas })) };
    }
    if (/contype = 'p'/.test(sql)) return { rows: Object.entries(TABELAS).map(([tabela, t]) => ({ tabela, chave: t.chave })) };
    if (/contype = 'f'/.test(sql)) return { rows: FKS.map((fk) => ({ filho: fk.filho, pai: fk.pai })) };
    if (/pg_index/.test(sql)) return { rows: Object.entries(TABELAS).map(([tabela, t]) => ({ tabela, chave: t.chave })) };
    if (/^SELECT "valor" FROM "sincronizacaoEstado"/.test(sql)) {
      return { rows: estado.has(values[0]) ? [{ valor: estado.get(values[0]) }] : [] };
    }
    if (/^INSERT INTO "sincronizacaoEstado"/.test(sql)) {
      for (let i = 0; i < values.length; i += 2) estado.set(values[i], values[i + 1]);
      return { rows: [] };
    }
    if (/WHERE "chave" LIKE 'carga:%'/.test(sql)) return { rows: Object.keys(TABELAS).map((t) => ({ chave: `carga:${t}` })) };
    if (/COALESCE\(MAX\("filaId"\)/.test(sql)) return { rows: [{ maximo: 0 }] };
    if (/sincronizacaoPerdeuAlteracoesDesde/.test(sql)) return { rows: [{ perdeu: false }] };
    if (/FROM "sincronizacaoFila"\s+WHERE "enviadoEm" IS NULL AND "proximaTentativaEm"/.test(sql)) {
      return { rows: filaLocal.filter((e) => !e.enviadoEm && !e.erro).slice(0, values[0]) };   // LIMIT do lote
    }
    if (/^SELECT "chave" FROM "sincronizacaoFila" WHERE "enviadoEm" IS NULL AND "tabela"/.test(sql)) {
      return { rows: filaLocal.filter((e) => !e.enviadoEm && e.tabela === values[0]) };
    }
    if (/^UPDATE "sincronizacaoFila" SET "enviadoEm"/.test(sql)) {
      for (const e of filaLocal) if (values[0].includes(e.filaId)) e.enviadoEm = new Date();
      return { rows: [] };
    }
    if (/^UPDATE "sincronizacaoFila"\s+SET "tentativas"/.test(sql)) {
      for (const e of filaLocal) if (values[0].includes(e.filaId)) e.erro = values[3];
      return { rows: [] };
    }
    if (/^DELETE FROM "sincronizacaoFila"/.test(sql) || /CREATE/i.test(sql)) return { rows: [] };
    if (/^SELECT "filaId", "tabela", "chave", "criadoEm" FROM "sincronizacaoFila"/.test(sql)) {
      return { rows: filaNuvem.filter((e) => e.filaId > Number(values[0]) && e.empresaId === values[1]).slice(0, values[3]) };
    }
    if (/^SELECT DISTINCT "chave" FROM "sincronizacaoFila"/.test(sql)) {
      const [tabela, depoisDe, chaves] = values;
      const textos = new Set(chaves);
      const fonte = /"enviadoEm" IS NULL/.test(sql) ? filaLocal.filter((e) => !e.enviadoEm) : filaNuvem.filter((e) => e.empresaId === values[3]);
      return { rows: fonte.filter((e) => e.tabela === tabela && Number(e.filaId) > Number(depoisDe) && textos.has(JSON.stringify(e.chave))).map((e) => ({ chave: e.chave })) };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || /set_config/.test(sql)) return { rows: [] };

    let m = sql.match(/^SELECT \* FROM "(\w+)" WHERE/);
    if (m) {
      const tabela = m[1];
      const n = TABELAS[tabela].chave.length;
      const rows = [];
      for (let i = 0; i < values.length; i += n) {
        const linha = dados[tabela].get(JSON.stringify(values.slice(i, i + n).map(String)));
        if (linha) rows.push({ ...linha });
      }
      return { rows };
    }
    m = sql.match(/^INSERT INTO "(\w+)" \((.+?)\) VALUES/);
    if (m) {
      const tabela = m[1];
      const colunas = m[2].split(',').map((c) => c.trim().replace(/"/g, ''));
      for (let i = 0; i < values.length; i += colunas.length) {
        const linha = Object.fromEntries(colunas.map((c, j) => [c, values[i + j]]));
        conferirFkAoGravar(tabela, linha);
        dados[tabela].set(chaveTexto(tabela, linha), linha);
        comandos.push(`gravar ${tabela} ${linha[TABELAS[tabela].chave[0]]}`);
      }
      return { rows: [] };
    }
    m = sql.match(/^DELETE FROM "(\w+)" WHERE/);
    if (m) {
      const tabela = m[1];
      const n = TABELAS[tabela].chave.length;
      for (let i = 0; i < values.length; i += n) {
        const texto = JSON.stringify(values.slice(i, i + n).map(String));
        const linha = dados[tabela].get(texto);
        if (!linha) continue;
        conferirFkAoApagar(tabela, linha);
        dados[tabela].delete(texto);
        comandos.push(`apagar ${tabela} ${values[i]}`);
      }
      return { rows: [] };
    }
    throw new Error(`banco falso não entende: ${sql.slice(0, 80)}`);
  }

  const copiar = (d) => Object.fromEntries(Object.entries(d).map(([t, mapa]) => [t, new Map([...mapa].map(([k, v]) => [k, { ...v }]))]));
  const banco = {
    query: async (text, values) => executar(text, values),
    // Cliente de transação: ROLLBACK volta os dados ao que eram no BEGIN
    connect: async () => {
      let antes = null;
      return {
        query: async (text, values) => {
          const sql = String(text).trim();
          if (sql === 'BEGIN') antes = copiar(dados);
          if (sql === 'ROLLBACK' && antes) { dados = antes; antes = null; }
          if (sql === 'COMMIT') antes = null;
          return executar(text, values);
        },
        release: () => {},
      };
    },
    gravar: (tabela, linha) => dados[tabela].set(chaveTexto(tabela, linha), { ...linha }),
    linha: (tabela, id) => dados[tabela].get(JSON.stringify([String(id)])),
    estado,
    filaLocal,
    filaNuvem,
    comandos,
  };
  return banco;
}

const logMudo = { info: () => {}, warn: () => {}, error: () => {}, log: () => {} };

test('puxada: pulseira desvinculada e criança apagada na nuvem não travam mais a sincronização', async () => {
  const local = criarBanco();
  const nuvem = criarBanco();
  // Aqui (antes da puxada): a criança X com a pulseira P
  local.gravar('crianca', { criancaId: 'X', nome: 'Ana', empresaId: EMPRESA });
  local.gravar('pulseira', { codigo: 'P', criancaId: 'X', empresaId: EMPRESA });
  // Na nuvem: P desvinculada (fila 1) e X apagada (fila 2)
  nuvem.gravar('pulseira', { codigo: 'P', criancaId: null, empresaId: EMPRESA });
  nuvem.filaNuvem.push(
    { filaId: 1, tabela: 'pulseira', chave: { codigo: 'P' }, criadoEm: '2026-12-01', empresaId: EMPRESA },
    { filaId: 2, tabela: 'crianca', chave: { criancaId: 'X' }, criadoEm: '2026-12-01', empresaId: EMPRESA },
  );
  const sinc = criarSincronizador({ local, nuvem, empresaId: EMPRESA, log: logMudo });
  const recebidas = await sinc.puxarDaNuvem();
  assert.equal(recebidas, 2);
  assert.equal(local.linha('pulseira', 'P').criancaId, null, 'a pulseira foi desvinculada aqui');
  assert.equal(local.linha('crianca', 'X'), undefined, 'a criança foi apagada aqui');
  assert.equal(local.estado.get('puxarCursor'), '2', 'o cursor avançou (antes ficava preso)');
  assert.deepEqual(local.comandos, ['gravar pulseira P', 'apagar crianca X']);
});

test('envio: criança editada, pulseira desvinculada e criança apagada aqui chegam à nuvem sem recusa', async () => {
  const fila = [
    { filaId: 10, tabela: 'crianca', chave: { criancaId: 'X' }, tentativas: 0 },
    { filaId: 11, tabela: 'pulseira', chave: { codigo: 'P' }, tentativas: 0 },
    { filaId: 12, tabela: 'crianca', chave: { criancaId: 'X' }, tentativas: 0 },
  ];
  const local = criarBanco({ fila });
  const nuvem = criarBanco();
  // Aqui: X já apagada e P sem criança. Na nuvem ainda: X com a pulseira P
  local.gravar('pulseira', { codigo: 'P', criancaId: null, empresaId: EMPRESA });
  nuvem.gravar('crianca', { criancaId: 'X', nome: 'Ana', empresaId: EMPRESA });
  nuvem.gravar('pulseira', { codigo: 'P', criancaId: 'X', empresaId: EMPRESA });
  const sinc = criarSincronizador({ local, nuvem, empresaId: EMPRESA, log: logMudo });
  const resultado = await sinc.executarAgora();
  assert.equal(resultado.ok, true, resultado.erro);
  assert.equal(nuvem.linha('pulseira', 'P').criancaId, null);
  assert.equal(nuvem.linha('crianca', 'X'), undefined);
  assert.ok(fila.every((e) => e.enviadoEm && !e.erro), 'tudo enviado de primeira, sem nenhuma recusa');
  assert.deepEqual(nuvem.comandos, ['gravar pulseira P', 'apagar crianca X']);
});

test('puxada: pai criado e filho ligado a ele na nuvem chegam na ordem certa', async () => {
  const local = criarBanco();
  const nuvem = criarBanco();
  nuvem.gravar('crianca', { criancaId: 'Y', nome: 'Bia', empresaId: EMPRESA });
  nuvem.gravar('pulseira', { codigo: 'Q', criancaId: 'Y', empresaId: EMPRESA });
  nuvem.filaNuvem.push(
    { filaId: 1, tabela: 'crianca', chave: { criancaId: 'Y' }, criadoEm: '2026-12-01', empresaId: EMPRESA },
    { filaId: 2, tabela: 'pulseira', chave: { codigo: 'Q' }, criadoEm: '2026-12-01', empresaId: EMPRESA },
    { filaId: 3, tabela: 'crianca', chave: { criancaId: 'Y' }, criadoEm: '2026-12-01', empresaId: EMPRESA },
  );
  const sinc = criarSincronizador({ local, nuvem, empresaId: EMPRESA, log: logMudo });
  assert.equal(await sinc.puxarDaNuvem(), 3);
  assert.equal(local.linha('pulseira', 'Q').criancaId, 'Y');
  assert.deepEqual(local.comandos, ['gravar crianca Y', 'gravar pulseira Q']);
});

// O caso real (teste de carga em 01/12): a sincronização alcançou a fila depois de a criança e a pulseira já terem
// sido apagadas aqui. A primeira alteração da criança (pontos) caiu num lote; a exclusão da pulseira, noutro mais
// adiante. Apagar a criança já no primeiro lote fazia a nuvem recusar (a pulseira ainda apontava para ela).
test('envio entre lotes: a criança só é apagada na nuvem depois da pulseira, mesmo em lotes diferentes', async () => {
  const fila = [
    { filaId: 20, tabela: 'crianca', chave: { criancaId: 'X' }, tentativas: 0 },   // pontos zerados
    { filaId: 21, tabela: 'pulseira', chave: { codigo: 'P' }, tentativas: 0 },     // pulseira apagada
    { filaId: 22, tabela: 'crianca', chave: { criancaId: 'X' }, tentativas: 0 },   // criança apagada
  ];
  const local = criarBanco({ fila });
  const nuvem = criarBanco();
  nuvem.gravar('crianca', { criancaId: 'X', nome: 'Ana', empresaId: EMPRESA });
  nuvem.gravar('pulseira', { codigo: 'P', criancaId: 'X', empresaId: EMPRESA });
  const sinc = criarSincronizador({ local, nuvem, empresaId: EMPRESA, lote: 1, log: logMudo });
  const resultado = await sinc.executarAgora();
  assert.equal(resultado.ok, true, resultado.erro);
  assert.ok(fila.every((e) => e.enviadoEm && !e.erro), `nenhuma recusa: ${JSON.stringify(fila.map((e) => e.erro || 'ok'))}`);
  assert.equal(nuvem.linha('pulseira', 'P'), undefined);
  assert.equal(nuvem.linha('crianca', 'X'), undefined);
  assert.deepEqual(nuvem.comandos, ['apagar pulseira P', 'apagar crianca X']);
});

test('puxada entre lotes: a criança só é apagada aqui depois de a pulseira sair dela (não trava a cada ciclo)', async () => {
  const local = criarBanco();
  const nuvem = criarBanco();
  local.gravar('crianca', { criancaId: 'X', nome: 'Ana', empresaId: EMPRESA });
  local.gravar('pulseira', { codigo: 'P', criancaId: 'X', empresaId: EMPRESA });
  // Na nuvem já: P desvinculada e X apagada. A fila de lá: X editada (1), P desvinculada (2), X apagada (3)
  nuvem.gravar('pulseira', { codigo: 'P', criancaId: null, empresaId: EMPRESA });
  nuvem.filaNuvem.push(
    { filaId: 1, tabela: 'crianca', chave: { criancaId: 'X' }, criadoEm: '2026-12-01', empresaId: EMPRESA },
    { filaId: 2, tabela: 'pulseira', chave: { codigo: 'P' }, criadoEm: '2026-12-01', empresaId: EMPRESA },
    { filaId: 3, tabela: 'crianca', chave: { criancaId: 'X' }, criadoEm: '2026-12-01', empresaId: EMPRESA },
  );
  const sinc = criarSincronizador({ local, nuvem, empresaId: EMPRESA, lote: 1, log: logMudo });
  assert.equal(await sinc.puxarDaNuvem(), 3);
  assert.equal(local.estado.get('puxarCursor'), '3', 'a puxada chegou ao fim');
  assert.equal(local.linha('pulseira', 'P').criancaId, null);
  assert.equal(local.linha('crianca', 'X'), undefined);
  assert.deepEqual(local.comandos, ['gravar pulseira P', 'apagar crianca X']);
});
