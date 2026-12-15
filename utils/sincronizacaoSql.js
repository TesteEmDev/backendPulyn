// utils/sincronizacaoSql.js - funções puras do sincronizador (sem acesso a banco).

const LIMITE_PARAMETROS = 60000; // o Postgres aceita 65535 parâmetros por comando

function aspas(identificador) {
  return `"${String(identificador).replace(/"/g, '""')}"`;
}

function dividirEmLotes(itens, tamanho) {
  const lotes = [];
  for (let i = 0; i < itens.length; i += tamanho) lotes.push(itens.slice(i, i + tamanho));
  return lotes;
}

// Quantas linhas cabem num comando, dado o número de parâmetros por linha.
function linhasPorComando(parametrosPorLinha) {
  return Math.max(1, Math.floor(LIMITE_PARAMETROS / Math.max(1, parametrosPorLinha)));
}

// Junta entradas da fila que apontam para a mesma linha (mesma tabela e mesma chave). A ordem é a
// da primeira ocorrência: o pai de uma chave estrangeira entra na fila antes do filho, e manter
// essa ordem faz o envio respeitar as dependências. Todos os ids ficam anotados para serem
// marcados como enviados juntos.
function agruparFila(entradas, colunasChavePorTabela) {
  const grupos = new Map();
  for (const entrada of entradas) {
    const colunas = colunasChavePorTabela[entrada.tabela] || Object.keys(entrada.chave).sort();
    const valores = colunas.map((coluna) => String(entrada.chave[coluna]));
    const id = `${entrada.tabela}|${JSON.stringify(valores)}`;
    let grupo = grupos.get(id);
    if (!grupo) {
      grupo = { tabela: entrada.tabela, chave: entrada.chave, colunas, valores, ids: [], tentativas: 0, primeiroId: null, ultimoId: null };
      grupos.set(id, grupo);
    }
    grupo.ids.push(entrada.filaId);
    // Primeira e última alteração da linha: a gravação vai na ordem da primeira, a exclusão na da última (planejarAplicacao)
    const filaId = Number(entrada.filaId);
    if (grupo.primeiroId === null || filaId < grupo.primeiroId) grupo.primeiroId = filaId;
    if (grupo.ultimoId === null || filaId > grupo.ultimoId) grupo.ultimoId = filaId;
    grupo.tentativas = Math.max(grupo.tentativas, Number(entrada.tentativas) || 0);
  }
  return [...grupos.values()];
}

// Sequências consecutivas da mesma tabela, para enviar várias linhas num só comando sem trocar
// a ordem entre tabelas.
function particionarPorTabela(grupos) {
  const blocos = [];
  for (const grupo of grupos) {
    const ultimo = blocos[blocos.length - 1];
    if (ultimo && ultimo.tabela === grupo.tabela) ultimo.grupos.push(grupo);
    else blocos.push({ tabela: grupo.tabela, grupos: [grupo] });
  }
  return blocos;
}

function listaDeChaves(colunas, chaves, primeiroParametro = 1) {
  const values = [];
  const tuplas = chaves.map((valores) => {
    const marcadores = valores.map((valor) => {
      values.push(valor);
      return `$${primeiroParametro + values.length - 1}`;
    });
    return `(${marcadores.join(', ')})`;
  });
  return { texto: `(${colunas.map(aspas).join(', ')}) IN (${tuplas.join(', ')})`, values };
}

function montarSelectPorChave({ tabela, colunas, chaves }) {
  const filtro = listaDeChaves(colunas, chaves);
  return { text: `SELECT * FROM ${aspas(tabela)} WHERE ${filtro.texto}`, values: filtro.values };
}

function montarDelete({ tabela, colunas, chaves }) {
  const filtro = listaDeChaves(colunas, chaves);
  return { text: `DELETE FROM ${aspas(tabela)} WHERE ${filtro.texto}`, values: filtro.values };
}

// INSERT de várias linhas com ON CONFLICT na chave primária: grava a linha inteira (estado atual).
function montarUpsert({ tabela, colunas, colunasChave, linhas }) {
  const values = [];
  const tuplas = linhas.map((linha) => {
    const marcadores = colunas.map((coluna) => {
      values.push(linha[coluna] === undefined ? null : linha[coluna]);
      return `$${values.length}`;
    });
    return `(${marcadores.join(', ')})`;
  });
  const atualizaveis = colunas.filter((coluna) => !colunasChave.includes(coluna));
  const conflito = atualizaveis.length
    ? `DO UPDATE SET ${atualizaveis.map((coluna) => `${aspas(coluna)} = EXCLUDED.${aspas(coluna)}`).join(', ')}`
    : 'DO NOTHING';
  const text = `INSERT INTO ${aspas(tabela)} (${colunas.map(aspas).join(', ')}) VALUES ${tuplas.join(', ')} `
    + `ON CONFLICT (${colunasChave.map(aspas).join(', ')}) ${conflito}`;
  return { text, values };
}

// 5s, 10s, 20s... até 15 minutos.
function atrasoTentativaMs(tentativas) {
  const n = Math.max(1, Number(tentativas) || 1);
  return Math.min(5000 * 2 ** (n - 1), 15 * 60 * 1000);
}

// Pai antes do filho (ordenação topológica); empate em ordem alfabética. Ciclos vão para o fim.
function ordenarTabelas(tabelas, dependencias) {
  const pais = new Map(tabelas.map((tabela) => [tabela, new Set()]));
  for (const { filho, pai } of dependencias) {
    if (filho !== pai && pais.has(filho) && pais.has(pai)) pais.get(filho).add(pai);
  }
  const pendentes = new Set(tabelas);
  const resultado = [];
  while (pendentes.size) {
    const prontas = [...pendentes].filter((tabela) => [...pais.get(tabela)].every((pai) => !pendentes.has(pai))).sort();
    if (!prontas.length) { resultado.push(...[...pendentes].sort()); break; }
    for (const tabela of prontas) { resultado.push(tabela); pendentes.delete(tabela); }
  }
  return resultado;
}

// Falha de rede/conexão (a nuvem está fora do ar): não deve penalizar as linhas da fila.
function ehErroDeConexao(erro) {
  if (!erro) return false;
  const codigosDeRede = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH']);
  if (codigosDeRede.has(erro.code)) return true;
  if (/^(08|57P0|53300|28)/.test(String(erro.code || ''))) return true; // conexão, desligamento, limite, autenticação
  return /connection terminated|connection timeout|timeout expired|server closed|socket/i.test(String(erro.message || ''))
    && !erro.severity;
}

// Coluna que liga a linha a uma empresa. `empresas` se liga pelo próprio id. Tabela sem essa ligação (clientes, zonas
// etc.) não tem como ser separada por empresa aqui, então não sobe quando há uma empresa definida.
function colunaDeEmpresa(tabela, colunas) {
  if (tabela === 'empresas') return 'id';
  return ['empresaId', 'empresa_id'].find((coluna) => colunas.includes(coluna)) || null;
}

// Diz se a linha pode subir para a nuvem. Sem empresa definida, sobe tudo. `linha` vazia é uma exclusão: o banco local
// só guarda a empresa desta instalação, então a exclusão também é dela.
//
// Exceção: a pulseira em ESTOQUE do master que o buffet recusou ou devolveu. Ela passa a ser do master, mas a mudança
// aconteceu aqui e a nuvem precisa saber (senão a nuvem continua achando que ela está pendente ou com o buffet).
function podeEnviarDaEmpresa({ tabela, colunas, linha, empresaId }) {
  if (!empresaId) return true;
  const coluna = colunaDeEmpresa(tabela, colunas);
  if (!coluna) return false;
  if (!linha) return true;
  if (String(linha[coluna]) === String(empresaId)) return true;
  return tabela === 'pulseira' && linha.statusTransferencia === 'estoque';
}

// Diz se a linha que está na NUVEM deve existir no banco local desta empresa. Além do que é da empresa, o buffet recebe
// as pulseiras que o master enviou a ele e ainda esperam o aceite: elas continuam com o dono master, mas o admin do
// buffet precisa vê-las (e aceitar ou recusar) no servidor local.
function chegaNaEmpresa({ tabela, colunas, linha, empresaId }) {
  if (!linha) return false;
  if (!empresaId) return true;
  const coluna = colunaDeEmpresa(tabela, colunas);
  if (coluna && String(linha[coluna]) === String(empresaId)) return true;
  return tabela === 'pulseira'
    && linha.statusTransferencia === 'pendente'
    && String(linha.empresaDestinoId) === String(empresaId);
}

// Ordem para aplicar um lote de alterações no outro banco. Cada item é uma linha: { tabela, valores (chave), linha (o
// estado atual; null = foi apagada), primeiro e ultimo (posição da primeira e da última alteração dela na fila) }.
//   1. primeiro TODAS as gravações, na ordem da PRIMEIRA alteração de cada linha: o pai criado antes do filho;
//   2. depois TODAS as exclusões, na ordem da ÚLTIMA alteração: o filho apagado antes do pai.
// Antes as exclusões vinham antes das gravações (ou na posição da primeira alteração). Ex.: a pulseira desvinculada
// (gravação) e depois a criança apagada: a criança era apagada enquanto a pulseira ainda apontava para ela, o banco
// recusava e, na puxada da nuvem, o lote voltava a falhar a cada ciclo. Linhas seguidas da mesma tabela viram um passo só.
function planejarAplicacao(itens) {
  const juntar = (lista, campo) => {
    const passos = [];
    for (const item of lista) {
      const ultimo = passos[passos.length - 1];
      if (ultimo && ultimo.tabela === item.tabela) ultimo.itens.push(item[campo]);
      else passos.push({ tabela: item.tabela, itens: [item[campo]] });
    }
    return passos;
  };
  const posicao = (valor) => (Number.isFinite(Number(valor)) ? Number(valor) : 0);
  const gravar = itens.filter((item) => item.linha).sort((a, b) => posicao(a.primeiro) - posicao(b.primeiro));
  const apagar = itens.filter((item) => !item.linha).sort((a, b) => posicao(a.ultimo) - posicao(b.ultimo));
  return { gravar: juntar(gravar, 'linha'), apagar: juntar(apagar, 'valores') };
}

module.exports = {
  planejarAplicacao,
  aspas,
  colunaDeEmpresa,
  podeEnviarDaEmpresa,
  chegaNaEmpresa,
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
};
