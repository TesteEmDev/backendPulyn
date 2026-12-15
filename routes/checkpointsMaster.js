// routes/checkpointsMaster.js - checkpoints cadastrados pelo super admin (master) e transferidos para os buffets
// Montada em /api/master/checkpoints. Só o master acessa. Regras e ciclo de vida: utils/checkpointTransferencia.js
const express = require('express');
const router = express.Router();
const { query, queryOne, allQuery, withTransaction } = require('../database');
const { verifyToken, requireRole } = require('../utils/middleware');
const { varrerRede, normalizarMac: normalizarMacDeRede } = require('../utils/descobrirIp');
const { statusEfetivo } = require('../utils/statusCheckpoint');
const trocaServidor = require('../utils/trocaServidorCheckpoints');
const {
  STATUS, PROPOSITOS, normalizarMac, normalizarEpc,
  podeTransferir, podeExcluir,
} = require('../utils/checkpointTransferencia');

// O ID do checkpoint é gerado pelo banco (autoincremento, só números) e o único valor que uma pessoa define é o
// número do checkpoint (numCheck), e só o admin do buffet, ao aceitar. O master nunca informa nem altera o número.
const ERRO_NUMERO_DO_BUFFET = 'O número do checkpoint é definido pelo admin do buffet, ao aceitar';
const informouNumero = (corpo) => corpo && corpo.numCheck !== undefined && corpo.numCheck !== null && String(corpo.numCheck).trim() !== '';

router.use(verifyToken, requireRole('master'));

// IPv4 da placa. Vazio vira null (apaga o IP); inválido devolve { ok: false }. O heartbeat também grava este campo.
function normalizarIp(valor) {
  const ip = String(valor ?? '').trim();
  if (!ip) return { ok: true, valor: null };
  const partes = ip.split('.');
  const valido = partes.length === 4 && partes.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
  if (!valido) return { ok: false, erro: `IP inválido: "${ip}". Use o formato 192.168.0.50` };
  return { ok: true, valor: partes.map(Number).join('.') };
}

// Aceita o valor do banco (game) e o rótulo da tela/planilha (Jogos, Recepção, Pontuação).
const SINONIMOS_PROPOSITO = {
  jogos: 'game', jogo: 'game', recepcao: 'reception', pontuacao: 'score',
};
function normalizarProposito(valor) {
  const texto = String(valor ?? '').trim().toLowerCase();
  if (!texto) return null;
  const semAcento = texto.normalize('NFD').replace(/[̀-ͯ]/g, '');
  const proposito = SINONIMOS_PROPOSITO[semAcento] || semAcento;
  return PROPOSITOS.includes(proposito) ? proposito : undefined;
}

const COLUNAS = `
  p.id, p.numCheck, p.macAddress, p.ip, p.nome, p.tipo, p.proposito, p.status, p.ultimoVisto,
  p.statusTransferencia, p.empresaId, p.empresaDestinoId, p.eventoId, p.transferidoEm, p.criadoEm,
  p.devolvidoEm, p.devolvidoMotivo, p.devolvidoPorNome, p.epc,
  e.nome AS empresaNome, d.nome AS empresaDestinoNome`;
const JUNCOES = `
  FROM pontoVerificacao p
  LEFT JOIN empresa e ON e.empresaId = p.empresaId
  LEFT JOIN empresa d ON d.empresaId = p.empresaDestinoId`;

const buscar = (id) => queryOne(`SELECT ${COLUNAS} ${JUNCOES} WHERE p.id = @id`, { id });

function lerId(req, res) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ error: 'ID de checkpoint inválido' });
    return null;
  }
  return id;
}

// O MAC é único no sistema inteiro. `ignorarId` serve para a edição não bater com o próprio checkpoint.
async function macEmUso(mac, ignorarId = null) {
  return queryOne(
    'SELECT id, nome FROM pontoVerificacao WHERE macAddress = @mac AND (@ignorarId::int IS NULL OR id <> @ignorarId::int)',
    { mac, ignorarId }
  );
}

// O EPC também é único no sistema inteiro.
async function epcEmUso(epc, ignorarId = null) {
  return queryOne(
    'SELECT id, nome FROM pontoVerificacao WHERE epc = @epc AND (@ignorarId::int IS NULL OR id <> @ignorarId::int)',
    { epc, ignorarId }
  );
}

// Buffets que podem receber um checkpoint (tabela empresa, a mesma que a transferência valida), sem a conta do master
// nem as contas de família.
router.get('/buffets', async (req, res) => {
  try {
    res.json(await allQuery(
      `SELECT empresaId, nome, cidade, estado FROM empresa
       WHERE nome <> 'Master Admin' AND LOWER(COALESCE(plano, '')) <> 'family'
       ORDER BY nome`
    ));
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao listar buffets:', err);
    res.status(500).json({ error: err.message });
  }
});

// ---- Troca em massa do endereço do servidor (utils/trocaServidorCheckpoints.js) ----

// Escolhe os checkpoints. `ids` (ids do banco) vale sozinho; sem ele, `empresaId` filtra por buffet (vazio = todos).
// Só entram os que já são de um buffet (aceitos) e estão online: placa desligada não recebe o pedido.
async function alvosDaTroca(corpo) {
  const params = { aceito: STATUS.ACEITO };
  let onde = 'p.statusTransferencia = @aceito AND p.checkpointId IS NOT NULL';
  if (Array.isArray(corpo.ids) && corpo.ids.length > 0) {
    const ids = corpo.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) return { erro: 'Escolha ao menos um checkpoint' };
    onde += ` AND p.id IN (${ids.map((_, i) => `@i${i}`).join(', ')})`;
    ids.forEach((id, i) => { params[`i${i}`] = id; });
  } else if (corpo.empresaId) {
    onde += ' AND p.empresaId = @empresaId';
    params.empresaId = String(corpo.empresaId);
  }
  const linhas = await allQuery(
    `SELECT p.id, p.checkpointId, p.nome, p.status, p.ultimoVisto, e.nome AS empresaNome
     FROM pontoVerificacao p LEFT JOIN empresa e ON e.empresaId = p.empresaId WHERE ${onde} ORDER BY p.id`,
    params
  );
  return { linhas };
}

// Pede a troca. Corpo: { servidor, ids? | empresaId? }. Só os online recebem; o resto vem em `ignorados`.
router.post('/trocar-servidor', async (req, res) => {
  try {
    const servidor = trocaServidor.normalizarServidor(req.body?.servidor);
    if (!servidor) {
      return res.status(400).json({ error: 'Endereço inválido. Use https:// e nada mais, por exemplo https://192.168.0.60' });
    }
    const { linhas, erro } = await alvosDaTroca(req.body || {});
    if (erro) return res.status(400).json({ error: erro });

    const online = linhas.filter((c) => statusEfetivo(c.status, c.ultimoVisto) === 'online');
    const offline = linhas.filter((c) => !online.includes(c));
    if (online.length === 0) {
      return res.status(409).json({ error: 'Nenhum dos checkpoints escolhidos está online agora', ignorados: offline.map((c) => c.nome) });
    }
    trocaServidor.agendar(online.map((c) => c.checkpointId), servidor);
    console.log(`🔁 [MASTER-CHECKPOINTS] ${req.user?.email || 'master'} pediu a troca de servidor para ${servidor} em ${online.length} checkpoint(s)`);
    res.json({
      servidor,
      agendados: online.map((c) => ({ id: c.id, checkpointId: c.checkpointId, nome: c.nome })),
      ignorados: offline.map((c) => ({ id: c.id, nome: c.nome })),
      esperaSegundos: 60,
    });
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao pedir a troca de servidor:', err);
    res.status(500).json({ error: err.message });
  }
});

// Como está cada pedido (aguardando / trocado / falhou), com o nome do checkpoint
router.get('/trocar-servidor', async (req, res) => {
  try {
    const pedidos = trocaServidor.listar();
    if (pedidos.length === 0) return res.json([]);
    const nomes = await allQuery('SELECT id, checkpointId, nome FROM pontoVerificacao WHERE checkpointId IS NOT NULL');
    const porCheckpoint = new Map(nomes.map((c) => [String(c.checkpointId).toLowerCase(), c]));
    res.json(pedidos.map((p) => ({ ...p, id: porCheckpoint.get(p.checkpointId)?.id ?? null, nome: porCheckpoint.get(p.checkpointId)?.nome ?? p.checkpointId })));
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao ver a troca de servidor:', err);
    res.status(500).json({ error: err.message });
  }
});

// Cancela os pedidos que ainda não foram entregues (endereço digitado errado, por exemplo). Quem já trocou, trocou.
router.post('/trocar-servidor/cancelar', (req, res) => {
  const pendentes = trocaServidor.listar().filter((p) => p.estado === 'aguardando').map((p) => p.checkpointId);
  res.json({ cancelados: trocaServidor.cancelar(pendentes) });
});

// Lista tudo que o master cadastrou ou já transferiu. ?statusTransferencia=estoque|pendente|aceito e ?empresaId=
router.get('/', async (req, res) => {
  try {
    const filtros = [];
    const params = {};
    if (req.query.statusTransferencia) {
      filtros.push('p.statusTransferencia = @statusTransferencia');
      params.statusTransferencia = String(req.query.statusTransferencia).toLowerCase();
    }
    if (req.query.empresaId) {
      filtros.push('(p.empresaId = @empresaId OR p.empresaDestinoId = @empresaId)');
      params.empresaId = String(req.query.empresaId);
    }
    const onde = filtros.length ? `WHERE ${filtros.join(' AND ')}` : '';
    res.json(await allQuery(`SELECT ${COLUNAS} ${JUNCOES} ${onde} ORDER BY p.id`, params));
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao listar:', err);
    res.status(500).json({ error: err.message });
  }
});

// Cadastra um checkpoint no estoque do super admin. O `id` é gerado pelo banco; o MAC identifica o aparelho.
router.post('/', async (req, res) => {
  try {
    const mac = normalizarMac(req.body.macAddress);
    if (!mac) return res.status(400).json({ error: 'MAC inválido: use o formato AA:BB:CC:DD:EE:FF' });

    if (informouNumero(req.body)) return res.status(400).json({ error: ERRO_NUMERO_DO_BUFFET });

    const proposito = String(req.body.proposito || 'game').trim().toLowerCase();
    if (!PROPOSITOS.includes(proposito)) return res.status(400).json({ error: 'Finalidade inválida: use game, reception ou score' });

    const tipo = String(req.body.tipo || 'NFC').trim();
    if (tipo.length > 20) return res.status(400).json({ error: 'O tipo deve ter até 20 caracteres' });

    const nomeInformado = String(req.body.nome || '').trim();
    if (nomeInformado.length > 100) return res.status(400).json({ error: 'O nome deve ter até 100 caracteres' });

    const existente = await macEmUso(mac);
    if (existente) return res.status(409).json({ error: `O MAC ${mac} já está cadastrado (checkpoint ${existente.id})` });

    const epc = normalizarEpc(req.body.epc);
    if (!epc.ok) return res.status(400).json({ error: epc.erro });
    if (epc.valor) {
      const epcExistente = await epcEmUso(epc.valor);
      if (epcExistente) return res.status(409).json({ error: `O EPC ${epc.valor} já está cadastrado (checkpoint ${epcExistente.id})` });
    }

    const ip = normalizarIp(req.body.ip);
    if (!ip.ok) return res.status(400).json({ error: ip.erro });

    // Sem id nem chave no INSERT: o banco gera o id (autoincremento) e o gatilho copia o mesmo número para o
    // checkpointId (migrations/checkpointIdNumerico.js). O nome padrão leva o id, que só existe depois do INSERT.
    const id = await withTransaction(async (tx) => {
      const { id: novoId } = await tx.queryOne(
        `INSERT INTO pontoVerificacao (nome, tipo, proposito, macAddress, ip, epc, statusTransferencia, empresaId, eventoId)
         VALUES (@nome, @tipo, @proposito, @mac, @ip, @epc, @estoque, NULL, NULL)
         RETURNING id`,
        { nome: nomeInformado || 'Checkpoint', tipo, proposito, mac, ip: ip.valor, epc: epc.valor, estoque: STATUS.ESTOQUE }
      );
      if (!nomeInformado) await tx.query('UPDATE pontoVerificacao SET nome = @nome WHERE id = @id', { nome: `Checkpoint ${novoId}`, id: novoId });
      return Number(novoId);
    });

    console.log(`✅ [MASTER-CHECKPOINTS] Cadastrado no estoque: id ${id}, MAC ${mac}`);
    res.status(201).json(await buscar(id));
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao cadastrar:', err);
    res.status(500).json({ error: err.message });
  }
});

// Importa uma lista (a tela lê a planilha e manda as linhas). Cada linha é independente: uma com erro não impede as outras.
//  - MAC ainda não cadastrado: entra no estoque como novo.
//  - MAC já cadastrado: atualiza só o que a linha traz preenchido (IP, nome, tipo, finalidade, EPC); célula vazia não apaga nada.
// Resposta: { criados, atualizados, semMudanca, erros: [{ linha, mac, erro }] }. `linha` é a posição na planilha (cabeçalho = 1).
router.post('/importar', async (req, res) => {
  try {
    const linhas = Array.isArray(req.body.linhas) ? req.body.linhas : [];
    if (linhas.length === 0) return res.status(400).json({ error: 'A lista está vazia' });
    if (linhas.length > 1000) return res.status(400).json({ error: 'Importe no máximo 1000 checkpoints por vez' });

    const resultado = { criados: 0, atualizados: 0, semMudanca: 0, erros: [] };
    const vistos = new Set();

    for (let i = 0; i < linhas.length; i++) {
      const dados = linhas[i] || {};
      const numeroDaLinha = i + 2;
      const falhar = (erro) => resultado.erros.push({ linha: numeroDaLinha, mac: String(dados.macAddress ?? '').trim(), erro });

      try {
        const mac = normalizarMac(dados.macAddress);
        if (!mac) { falhar('MAC inválido: use o formato AA:BB:CC:DD:EE:FF'); continue; }
        if (vistos.has(mac)) { falhar(`O MAC ${mac} aparece mais de uma vez na lista`); continue; }
        vistos.add(mac);

        const ip = normalizarIp(dados.ip);
        if (!ip.ok) { falhar(ip.erro); continue; }

        const epc = normalizarEpc(dados.epc);
        if (!epc.ok) { falhar(epc.erro); continue; }

        const proposito = normalizarProposito(dados.proposito);
        if (proposito === undefined) { falhar('Finalidade inválida: use game, reception ou score'); continue; }

        const tipo = String(dados.tipo ?? '').trim().toUpperCase();
        if (tipo.length > 20) { falhar('O tipo deve ter até 20 caracteres'); continue; }

        const nome = String(dados.nome ?? '').trim();
        if (nome.length > 100) { falhar('O nome deve ter até 100 caracteres'); continue; }

        const atual = await queryOne(
          'SELECT id, nome, tipo, proposito, epc, ip FROM pontoVerificacao WHERE macAddress = @mac',
          { mac }
        );

        if (epc.valor) {
          const emUso = await epcEmUso(epc.valor, atual ? atual.id : null);
          if (emUso) { falhar(`O EPC ${epc.valor} já está cadastrado (checkpoint ${emUso.id})`); continue; }
        }

        if (!atual) {
          await withTransaction(async (tx) => {
            const { id: novoId } = await tx.queryOne(
              `INSERT INTO pontoVerificacao (nome, tipo, proposito, macAddress, ip, epc, statusTransferencia, empresaId, eventoId)
               VALUES (@nome, @tipo, @proposito, @mac, @ip, @epc, @estoque, NULL, NULL)
               RETURNING id`,
              { nome: nome || 'Checkpoint', tipo: tipo || 'NFC', proposito: proposito || 'game', mac, ip: ip.valor, epc: epc.valor, estoque: STATUS.ESTOQUE }
            );
            if (!nome) await tx.query('UPDATE pontoVerificacao SET nome = @nome WHERE id = @id', { nome: `Checkpoint ${novoId}`, id: novoId });
          });
          resultado.criados++;
          continue;
        }

        const campos = [];
        const params = { id: atual.id };
        const mudar = (coluna, valor, valorAtual) => {
          if (valor === null || valor === undefined || valor === '' || valor === valorAtual) return;
          campos.push(`${coluna} = @${coluna}`);
          params[coluna] = valor;
        };
        mudar('ip', ip.valor, atual.ip);
        mudar('nome', nome, atual.nome);
        mudar('tipo', tipo, atual.tipo);
        mudar('proposito', proposito, atual.proposito);
        mudar('epc', epc.valor, atual.epc);

        if (campos.length === 0) { resultado.semMudanca++; continue; }
        await query(`UPDATE pontoVerificacao SET ${campos.join(', ')}, atualizadoEm = now() WHERE id = @id`, params);
        resultado.atualizados++;
      } catch (err) {
        falhar(err.message);
      }
    }

    console.log(`📥 [MASTER-CHECKPOINTS] Importação: ${resultado.criados} criado(s), ${resultado.atualizados} atualizado(s), ${resultado.semMudanca} sem mudança, ${resultado.erros.length} com erro`);
    res.json(resultado);
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao importar:', err);
    res.status(500).json({ error: err.message });
  }
});

// Descobre o IP pelo MAC: o servidor varre a rede dele e lê a tabela ARP (utils/descobrirIp.js). Só acha aparelhos
// na MESMA rede do servidor (o servidor local do buffet); na nuvem a resposta explica que não dá.
//  - POST /descobrir-ips           -> uma varredura, atualiza todos os checkpoints que têm MAC. Corpo opcional: { ids: [..] }
//  - POST /:id/descobrir-ip        -> o mesmo para um checkpoint só
async function descobrirEGravar(checkpoints) {
  const { redes, tabela } = await varrerRede();
  if (redes.length === 0) return { semRede: true, resultados: [] };

  const resultados = [];
  for (const cp of checkpoints) {
    const ip = tabela.get(normalizarMacDeRede(cp.macAddress)) || null;
    if (!ip) { resultados.push({ id: cp.id, nome: cp.nome, macAddress: cp.macAddress, ip: null, mudou: false }); continue; }
    const mudou = ip !== cp.ip;
    if (mudou) await query('UPDATE pontoVerificacao SET ip = @ip, atualizadoEm = now() WHERE id = @id', { ip, id: cp.id });
    resultados.push({ id: cp.id, nome: cp.nome, macAddress: cp.macAddress, ip, mudou });
  }
  return { semRede: false, resultados };
}

const ERRO_SEM_REDE = 'Este servidor não está numa rede local (provavelmente é o da nuvem), então não consegue procurar aparelhos pelo MAC. Faça isso no servidor local do buffet.';

router.post('/descobrir-ips', async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(Number))].filter((n) => Number.isInteger(n) && n > 0) : null;
    let checkpoints = await allQuery('SELECT id, nome, macAddress, ip FROM pontoVerificacao WHERE macAddress IS NOT NULL ORDER BY id');
    if (ids) checkpoints = checkpoints.filter((cp) => ids.includes(Number(cp.id)));

    const { semRede, resultados } = await descobrirEGravar(checkpoints);
    if (semRede) return res.status(409).json({ error: ERRO_SEM_REDE });
    res.json({
      procurados: resultados.length,
      encontrados: resultados.filter((r) => r.ip).length,
      atualizados: resultados.filter((r) => r.mudou).length,
      resultados,
    });
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao descobrir IPs:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/:id/descobrir-ip', async (req, res) => {
  try {
    const id = lerId(req, res);
    if (id === null) return;

    const cp = await queryOne('SELECT id, nome, macAddress, ip FROM pontoVerificacao WHERE id = @id', { id });
    if (!cp) return res.status(404).json({ error: 'Checkpoint não encontrado' });
    if (!cp.macAddress) return res.status(400).json({ error: 'Este checkpoint não tem MAC cadastrado' });

    const { semRede, resultados } = await descobrirEGravar([cp]);
    if (semRede) return res.status(409).json({ error: ERRO_SEM_REDE });
    if (!resultados[0].ip) {
      return res.status(404).json({ error: `Não achei o MAC ${cp.macAddress} na rede. Confira se a placa está ligada e conectada ao mesmo Wi-Fi do servidor.` });
    }
    res.json(await buscar(id));
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao descobrir IP:', err);
    res.status(500).json({ error: err.message });
  }
});

// Edita nome, tipo, finalidade, MAC, IP e (enquanto não aceito) o número.
router.patch('/:id', async (req, res) => {
  try {
    const id = lerId(req, res);
    if (id === null) return;

    const atual = await buscar(id);
    if (!atual) return res.status(404).json({ error: 'Checkpoint não encontrado' });

    const campos = [];
    const params = { id };

    if (req.body.macAddress !== undefined) {
      const mac = normalizarMac(req.body.macAddress);
      if (!mac) return res.status(400).json({ error: 'MAC inválido: use o formato AA:BB:CC:DD:EE:FF' });
      const existente = await macEmUso(mac, id);
      if (existente) return res.status(409).json({ error: `O MAC ${mac} já está cadastrado (checkpoint ${existente.id})` });
      campos.push('macAddress = @mac');
      params.mac = mac;
    }
    if (req.body.epc !== undefined) {
      const epc = normalizarEpc(req.body.epc);
      if (!epc.ok) return res.status(400).json({ error: epc.erro });
      if (epc.valor) {
        const epcExistente = await epcEmUso(epc.valor, id);
        if (epcExistente) return res.status(409).json({ error: `O EPC ${epc.valor} já está cadastrado (checkpoint ${epcExistente.id})` });
      }
      campos.push('epc = @epc');
      params.epc = epc.valor;
    }
    if (req.body.ip !== undefined) {
      const ip = normalizarIp(req.body.ip);
      if (!ip.ok) return res.status(400).json({ error: ip.erro });
      campos.push('ip = @ip');
      params.ip = ip.valor;
    }
    if (req.body.nome !== undefined) {
      const nome = String(req.body.nome).trim();
      if (!nome || nome.length > 100) return res.status(400).json({ error: 'O nome deve ter de 1 a 100 caracteres' });
      campos.push('nome = @nome');
      params.nome = nome;
    }
    if (req.body.tipo !== undefined) {
      const tipo = String(req.body.tipo).trim();
      if (!tipo || tipo.length > 20) return res.status(400).json({ error: 'O tipo deve ter de 1 a 20 caracteres' });
      campos.push('tipo = @tipo');
      params.tipo = tipo;
    }
    if (req.body.proposito !== undefined) {
      const proposito = String(req.body.proposito).trim().toLowerCase();
      if (!PROPOSITOS.includes(proposito)) return res.status(400).json({ error: 'Finalidade inválida: use game, reception ou score' });
      campos.push('proposito = @proposito');
      params.proposito = proposito;
    }
    if (informouNumero(req.body)) return res.status(400).json({ error: ERRO_NUMERO_DO_BUFFET });

    if (campos.length === 0) return res.status(400).json({ error: 'Nenhum campo para atualizar' });

    await query(`UPDATE pontoVerificacao SET ${campos.join(', ')}, atualizadoEm = now() WHERE id = @id`, params);
    res.json(await buscar(id));
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao editar:', err);
    res.status(500).json({ error: err.message });
  }
});

// Transfere do estoque para um buffet. O checkpoint já passa a ser do buffet, sem número: o admin dele o define depois,
// na tela local, e não precisa estar online para isso.
router.post('/:id/transferir', async (req, res) => {
  try {
    const id = lerId(req, res);
    if (id === null) return;

    const empresaId = String(req.body.empresaId || '').trim();
    if (!empresaId) return res.status(400).json({ error: 'Informe o buffet (empresaId) de destino' });

    const atual = await buscar(id);
    if (!atual) return res.status(404).json({ error: 'Checkpoint não encontrado' });
    if (!podeTransferir(atual.statusTransferencia)) {
      return res.status(409).json({ error: `Só dá para transferir um checkpoint em estoque (este está "${atual.statusTransferencia}")` });
    }

    const empresa = await queryOne('SELECT empresaId, nome FROM empresa WHERE empresaId = @empresaId', { empresaId });
    if (!empresa) return res.status(404).json({ error: 'Buffet de destino não encontrado' });

    // A condição no WHERE evita transferir duas vezes se dois pedidos chegarem juntos.
    const atualizado = await queryOne(
      `UPDATE pontoVerificacao
       SET statusTransferencia = @aceito, empresaId = @empresaId, empresaDestinoId = NULL, transferidoEm = now(), atualizadoEm = now(),
           devolvidoEm = NULL, devolvidoMotivo = NULL, devolvidoPorNome = NULL
       WHERE id = @id AND statusTransferencia = @estoque
       RETURNING id`,
      { id, empresaId, aceito: STATUS.ACEITO, estoque: STATUS.ESTOQUE }
    );
    if (!atualizado) return res.status(409).json({ error: 'O checkpoint mudou de situação; atualize a lista e tente de novo' });

    console.log(`📤 [MASTER-CHECKPOINTS] Checkpoint ${id} transferido para "${empresa.nome}"`);
    res.json(await buscar(id));
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao transferir:', err);
    res.status(500).json({ error: err.message });
  }
});

// Transfere vários checkpoints do estoque para o mesmo buffet de uma vez. Os que já não estão em estoque são ignorados.
router.post('/transferir-lote', async (req, res) => {
  try {
    const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(Number))];
    if (ids.length === 0 || ids.some((id) => !Number.isInteger(id) || id < 1)) {
      return res.status(400).json({ error: 'Escolha ao menos um checkpoint' });
    }
    if (ids.length > 500) return res.status(400).json({ error: 'Envie no máximo 500 checkpoints por vez' });

    const empresaId = String(req.body.empresaId || '').trim();
    if (!empresaId) return res.status(400).json({ error: 'Informe o buffet (empresaId) de destino' });
    const empresa = await queryOne('SELECT empresaId, nome FROM empresa WHERE empresaId = @empresaId', { empresaId });
    if (!empresa) return res.status(404).json({ error: 'Buffet de destino não encontrado' });

    const params = { empresaId, aceito: STATUS.ACEITO, estoque: STATUS.ESTOQUE };
    const marcadores = ids.map((id, i) => { params[`i${i}`] = id; return `@i${i}::int`; }).join(', ');
    // A condição no WHERE evita transferir duas vezes se dois pedidos chegarem juntos
    const r = await query(
      `UPDATE pontoVerificacao
       SET statusTransferencia = @aceito, empresaId = @empresaId, empresaDestinoId = NULL, transferidoEm = now(), atualizadoEm = now(),
           devolvidoEm = NULL, devolvidoMotivo = NULL, devolvidoPorNome = NULL
       WHERE statusTransferencia = @estoque AND id IN (${marcadores})
       RETURNING id`,
      params
    );
    const transferidos = (r.recordset || []).map((linha) => Number(linha.id));
    console.log(`📤 [MASTER-CHECKPOINTS] ${transferidos.length} checkpoint(s) transferido(s) para "${empresa.nome}"`);
    res.json({ transferidos, ignorados: ids.filter((id) => !transferidos.includes(id)), empresaNome: empresa.nome });
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao transferir em lote:', err);
    res.status(500).json({ error: err.message });
  }
});

// Exclui um checkpoint que ainda está no estoque (nunca foi para um buffet, então não tem histórico).
router.delete('/:id', async (req, res) => {
  try {
    const id = lerId(req, res);
    if (id === null) return;

    const atual = await buscar(id);
    if (!atual) return res.status(404).json({ error: 'Checkpoint não encontrado' });
    if (!podeExcluir(atual.statusTransferencia)) {
      return res.status(409).json({ error: `Só dá para excluir um checkpoint em estoque (este está "${atual.statusTransferencia}")` });
    }

    await query('DELETE FROM pontoVerificacao WHERE id = @id AND statusTransferencia = @estoque', { id, estoque: STATUS.ESTOQUE });
    console.log(`🗑️ [MASTER-CHECKPOINTS] Checkpoint ${id} excluído do estoque`);
    res.json({ success: true });
  } catch (err) {
    console.error('❌ [MASTER-CHECKPOINTS] Erro ao excluir:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
