// routes/pontoVerificacao.js - Checkpoints
const express = require('express');
const router = express.Router();
const { query, queryOne, allQuery } = require('../database');
const { semIdNovo, STATUS } = require('../utils/checkpointTransferencia');
const { verifyToken, isMaster, requireRole } = require('../utils/middleware');
const comandos = require('../utils/comandosCheckpoint');
const trocaServidor = require('../utils/trocaServidorCheckpoints');
const { entrarNoEventoAtivo } = require('../utils/checkpointsDoEvento');
const { getCheckpointTreasureStatus } = require('../utils/treasure');
const { getCheckpointMonsterStatus } = require('../utils/monster');
const { ONLINE_ATE_MS, statusEfetivo } = require('../utils/statusCheckpoint');
const { resolverCorDaCrianca } = require('../utils/corDoDono');
const { normalizarPosicao3d } = require('../utils/mapa3d');

function sameId(left, right) {
  return left !== null && left !== undefined
    && right !== null && right !== undefined
    && String(left).trim().toLowerCase() === String(right).trim().toLowerCase();
}

function removeCheckpointFromJson(value, checkpointId) {
  if (!value) return { changed: false, value };

  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return { changed: false, value };

    const filtered = parsed.filter(item => {
      const itemId = item && typeof item === 'object' ? item.id : item;
      return !sameId(itemId, checkpointId);
    });

    return {
      changed: filtered.length !== parsed.length,
      value: JSON.stringify(filtered),
    };
  } catch {
    return { changed: false, value };
  }
}

// IP que a placa informa no heartbeat. Só aceita IPv4 válido; qualquer outra coisa é ignorado.
function ipDoCheckpoint(valor) {
  if (typeof valor !== 'string') return null;
  const ip = valor.trim();
  const partes = ip.split('.');
  const valido = partes.length === 4 && partes.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255);
  return valido ? ip : null;
}

function ipLocalDeOrigem(req) {
  const privado = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
  const candidatos = [
    String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(),
    String(req.socket?.remoteAddress || '').replace(/^::ffff:/, ''),
  ];
  return candidatos.find((ip) => privado.test(ip)) || null;
}

// ✨ NOVO: Heartbeat - Checkpoint registra que está online
// SEM autenticação: Arduino envia heartbeat sem token
// O corpo pode trazer o IP da placa ({"ip":"192.168.0.50"}). Placas antigas mandam "{}" e o IP fica como está.
router.post('/:checkpointId/heartbeat', async (req, res) => {
  try {
    const { checkpointId } = req.params;
    const now = new Date();
    // Placas antigas não mandam o IP no corpo: usa o endereço de origem da conexão quando é da rede local. Atrás de um
    // proxy (IIS) vale o primeiro endereço do X-Forwarded-For; na nuvem a origem não é a da placa e fica de fora.
    const ip = ipDoCheckpoint(req.body?.ip) || ipDoCheckpoint(ipLocalDeOrigem(req));
    const campoIp = ip ? ', ip = @ip' : '';
    const extra = ip ? { ip } : {};

    const checkpoint = await queryOne(
      'SELECT checkpointId, numCheck, statusTransferencia, eventoId, empresaId, macAddress FROM pontoVerificacao WHERE checkpointId = @id',
      { id: checkpointId }
    );
    if (!checkpoint) {
      return res.status(404).json({ error: 'Checkpoint não encontrado' });
    }

    // O Arduino envia heartbeat sem JWT; a existência do checkpoint ainda é
    // validada para não aceitar IDs arbitrários.
    try {
      await query(
        `UPDATE pontoVerificacao SET status = 'online', ultimoVisto = @now${campoIp} WHERE checkpointId = @id`,
        { id: checkpointId, now, ...extra }
      );
    } catch (err) {
      // Se coluna ultimoVisto não existe, só atualiza o status
      if (err.message.includes('ultimoVisto')) {
        await query(
          `UPDATE pontoVerificacao SET status = 'online'${campoIp} WHERE checkpointId = @id`,
          { id: checkpointId, ...extra }
        );
      } else {
        throw err;
      }
    }
    
    // Ligou com um evento em andamento e ainda sem evento: entra nele
    if (!checkpoint.eventoId && checkpoint.statusTransferencia === STATUS.ACEITO) {
      try {
        await entrarNoEventoAtivo(checkpoint);
      } catch (err) {
        console.warn(`⚠️ [CHECKPOINT] ${checkpointId} não entrou no evento ativo: ${err.message}`);
      }
    }

    // numCheck e statusTransferencia deixam o aparelho (identificado pelo MAC) saber o número que o buffet deu a ele
    // e se já foi aceito.
    // comando = teste de LED/som pedido pelo admin (utils/comandosCheckpoint.js); a recepção só o recebe por aqui.
    const comando = comandos.retirar(checkpoint.checkpointId);
    // Troca em massa do servidor (pedida pelo master): a placa testa o endereço novo e, se der certo, salva e reinicia.
    // Ela informa o endereço em uso (`servidor`) e, se o teste falhou, o motivo (`trocaErro`).
    const novoServidor = trocaServidor.aoReceberHeartbeat(checkpoint.checkpointId, req.body || {});
    res.json({
      ok: true, message: 'Checkpoint online', timestamp: now,
      numCheck: checkpoint.numCheck, statusTransferencia: checkpoint.statusTransferencia,
      ...(comando ? { comando } : {}),
      ...(novoServidor ? { novoServidor } : {}),
    });
  } catch (err) {
    console.error('❌ Erro ao processar heartbeat:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST - Testar o LED ou o som da placa. O comando espera na fila até a placa buscá-lo (até ~10 s); ver
// utils/comandosCheckpoint.js. Só o admin do buffet dono do checkpoint que já aceitou, e só se a placa está online.
router.post('/:checkpointId/testar', verifyToken, requireRole('admin'), async (req, res) => {
  try {
    const tipo = String(req.body?.tipo || '').toLowerCase();
    if (!comandos.TIPOS.includes(tipo)) {
      return res.status(400).json({ error: `Informe o tipo do teste: ${comandos.TIPOS.join(' ou ')}` });
    }
    const checkpoint = await queryOne(
      `SELECT checkpointId, ultimoVisto, proposito FROM pontoVerificacao
       WHERE LOWER(checkpointId) = LOWER(@id) AND LOWER(empresaId) = LOWER(@empresaId) AND statusTransferencia = @aceito`,
      { id: req.params.checkpointId, empresaId: req.user.empresaId, aceito: STATUS.ACEITO }
    );
    if (!checkpoint) return res.status(404).json({ error: 'Checkpoint não encontrado' });
    const visto = checkpoint.ultimoVisto ? new Date(checkpoint.ultimoVisto).getTime() : 0;
    if (Date.now() - visto > ONLINE_ATE_MS) {
      return res.status(409).json({ error: 'O checkpoint está offline: não há como mandar o teste' });
    }
    comandos.agendar(checkpoint.checkpointId, tipo);
    // A placa de jogo busca o comando a cada ~10 s (checkpoint-mode); a de recepção só no heartbeat, a cada 60 s.
    // Leitores de recepção e de pontuação só falam no heartbeat (a cada 60 s); a placa de jogo busca o comando a cada ~10 s
    const recepcao = String(checkpoint.proposito || 'game').toLowerCase() !== 'game';
    res.json({ ok: true, tipo, esperaSegundos: recepcao ? 60 : 10 });
  } catch (err) {
    console.error('❌ Erro ao agendar teste do checkpoint:', err);
    res.status(500).json({ error: 'Não foi possível enviar o teste' });
  }
});

// Resumo dos pontoVerificacao de jogo de TODOS os evento da empresa: quantos estão
// cadastrados e quantos online, por evento. Os pontoVerificacao de recepção ficam de fora.
// "Indisponíveis" = cadastrados - online (offline ou sem status).
// Endereço deste servidor na rede local, para o QR code de instalação: o admin costuma abrir o sistema por "localhost",
// que o checkpoint não alcança. Devolve o primeiro IPv4 não interno da máquina com a porta em que o servidor escuta.
router.get('/instalacao', verifyToken, (req, res) => {
  const os = require('os');
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
  const porta = req.socket.localPort;
  const protocolo = req.socket.encrypted ? 'https' : 'http';
  const padrao = (protocolo === 'https' && porta === 443) || (protocolo === 'http' && porta === 80);
  // CHECKPOINT_SERVER_URL fixa o endereço que os checkpoints usam (por exemplo https://192.168.0.50 quando há um proxy
  // na porta 443 na frente do Node); sem ela vale o endereço direto do Node.
  const configurado = String(process.env.CHECKPOINT_SERVER_URL || '').trim().replace(/\/+$/, '');
  res.json({ ips, servidor: configurado || (ips[0] ? `${protocolo}://${ips[0]}${padrao ? '' : `:${porta}`}` : null) });
});

router.get('/resumo', verifyToken, async (req, res) => {
  try {
    const rows = await allQuery(`
      SELECT
        c.eventoId,
        e.nome AS evento_nome,
        e.status AS evento_status,
        e.data AS evento_date,
        COUNT(*) AS total,
        SUM(CASE WHEN c.status = 'online' AND c.ultimoVisto >= @limite THEN 1 ELSE 0 END) AS online
      FROM pontoVerificacao c
      INNER JOIN evento e ON e.eventoId = c.eventoId
      WHERE e.empresaId = @empresaId
        AND LOWER(COALESCE(c.proposito, 'game')) = 'game'
      GROUP BY c.eventoId, e.nome, e.status, e.data
      ORDER BY e.data DESC
    `, { empresaId: req.user.empresaId, limite: new Date(Date.now() - ONLINE_ATE_MS) });

    res.json(rows.map((row) => {
      const total = Number(row.total) || 0;
      const online = Number(row.online) || 0;
      return {
        eventoId: row.eventoId,
        eventoName: row.evento_nome,
        eventoStatus: row.evento_status,
        eventoDate: row.evento_date,
        total,
        online,
        offline: total - online,
      };
    }));
  } catch (err) {
    console.error('❌ Erro ao resumir checkpoints:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/evento/:eventoId', verifyToken, async (req, res) => {
  try {
    const { eventoId } = req.params;
    console.log(`📍 [CHECKPOINTS] GET /evento/:eventoId chamado`);
    console.log(`   👤 User: ${req.user.email} (role: ${req.user.role})`);
    console.log(`   🎯 eventoId: ${eventoId}`);
    
    const evento = await queryOne(
      'SELECT eventoId, empresaId FROM evento WHERE eventoId = @eventoId',
      { eventoId }
    );

    if (!evento) {
      console.log(`❌ [CHECKPOINTS] Evento ${eventoId} NÃO ENCONTRADO no banco`);
      return res.status(404).json({ error: 'Evento não encontrado' });
    }

    console.log(`✅ [CHECKPOINTS] Evento encontrado: ${evento.eventoId}, empresaId: ${evento.empresaId}`);

    // Permitir: master (acesso total), family (acesso a leitura), ou mesma empresa
    if (!isMaster(req) && req.user.role !== 'family' && !sameId(evento.empresaId, req.user.empresaId)) {
      console.log(`❌ [CHECKPOINTS] Acesso negado para usuario ${req.user.email}`);
      return res.status(403).json({ error: 'Acesso negado: evento não pertence a esta empresa' });
    }

    // Por padrão só os checkpoints de jogo; ?proposito=reception ou score lista os dessa finalidade e ?proposito=todos todos.
    const pedido = String(req.query.proposito || '').toLowerCase();
    const finalidade = ['reception', 'score'].includes(pedido) ? pedido : 'game';
    const filtroFinalidade = pedido === 'todos' ? '' : `AND LOWER(COALESCE(proposito, 'game')) = '${finalidade}'`;
    const pontoVerificacao = await allQuery(
      `SELECT * FROM pontoVerificacao
       WHERE eventoId = @eventoId
         AND empresaId = @empresaId
         ${filtroFinalidade}
       ORDER BY nome`,
      { eventoId, empresaId: evento.empresaId }
    );

    // `codigo` é o número do checkpoint (o que o buffet vê); o checkpointId é só o ID interno, gerado pelo banco.
    // `status` é calculado na hora: online só se a placa avisou que está viva nos últimos minutos (o banco não volta para offline sozinho).
    const agora = Date.now();
    const comCodigo = semIdNovo(pontoVerificacao || []).map((cp) => ({
      ...cp,
      codigo: cp.numCheck || cp.codigo || cp.checkpointId,
      status: statusEfetivo(cp.status, cp.ultimoVisto, agora),
    }));

    console.log(`📊 [CHECKPOINTS] Encontrados ${comCodigo.length} checkpoints para evento ${eventoId}`);
    res.json(comCodigo);
  } catch (err) {
    console.error('❌ Erro ao listar checkpoints:', err.message);
    res.status(500).json({ error: err.message || 'Erro ao consultar checkpoints' });
  }
});

router.get('/:id/config', verifyToken, async (req, res) => {
  try {
    const checkpoint = await queryOne(
      `SELECT * FROM pontoVerificacao 
       WHERE checkpointId = @id AND empresaId = @empresaId`,
      { id: req.params.id, empresaId: req.user.empresaId }
    );

    if (!checkpoint) {
      return res.status(404).json({ error: 'Checkpoint não encontrado' });
    }

    // Buscar tags autorizadas
    const tags = await allQuery(
      'SELECT tagUid FROM "etiquetaCheckpoint" WHERE checkpointId = @id',
      { id: req.params.id }
    );

    checkpoint.tagsAutorizadas = tags.map(t => t.tagUid);
    checkpoint.corLed = checkpoint.corLed || '#00FF00';

    res.json(semIdNovo(checkpoint));
  } catch (err) {
    console.error('❌ Erro ao buscar configuração do checkpoint:', err);
    res.status(500).json({ error: err.message });
  }
});

// ✨ NOVO: Buscar status do território de um checkpoint
router.get('/:id/territory', async (req, res) => {
  try {
    const checkpoint = await queryOne(
      `SELECT 
        checkpointId,
        territorioTravadoAte,
        territorioCooldownAte,
        territorioDonoTimeId,
        territorioDonosCriancaId,
        proposito
      FROM pontoVerificacao WHERE checkpointId = @id`,
      { id: req.params.id }
    );

    if (!checkpoint) {
      return res.status(404).json({ error: 'Checkpoint não encontrado' });
    }
    if (String(checkpoint.proposito || 'game').toLowerCase() === 'reception') {
      return res.status(404).json({ error: 'Checkpoint de recepção não possui território de jogo' });
    }

    const now = new Date();
    const isLocked = checkpoint.territorioTravadoAte && new Date(checkpoint.territorioTravadoAte) > now;
    const isCooldown = checkpoint.territorioCooldownAte && new Date(checkpoint.territorioCooldownAte) > now;

    // Se tem owner, buscar informações do time
    let ownerTeam = null;
    if (checkpoint.territorioDonoTimeId) {
      ownerTeam = await queryOne(
        `SELECT timeId, nome, cor FROM "time" WHERE timeId = @id`,
        { id: checkpoint.territorioDonoTimeId }
      );
    }

    // Zona individual: o dono é uma criança, não uma equipe. A placa só olha ownerTeam.cor para pintar o LED, então a cor da
    // criança vai nesse mesmo campo (sem ela o LED ficava apagado depois da conquista).
    if (!ownerTeam && checkpoint.territorioDonosCriancaId) {
      const dono = await resolverCorDaCrianca(checkpoint.territorioDonosCriancaId);
      if (dono && dono.cor) ownerTeam = { timeId: null, nome: dono.nome, cor: dono.cor };
    }

    const treasureStatus = await getCheckpointTreasureStatus(req.params.id);
    const monsterStatus = await getCheckpointMonsterStatus(req.params.id);

    // O ESP32 decide a cor do LED pelo campo `gameType`. Resolvemos ele de forma
    // explícita para que o espalhamento de um status não sobrescreva o do outro.
    const activeGameType = [treasureStatus.gameType, monsterStatus.gameType]
      .find(type => type && type !== 'none') || 'none';

    // `monsters` traz o progresso de todas as equipes e é grande demais para o
    // buffer JSON do firmware. Ele continua disponível em /api/monster/...
    const { monsters, ...monsterSummary } = monsterStatus;

    res.json({
      checkpointId: checkpoint.checkpointId,
      isLocked,
      isCooldown,
      ownerTeam: ownerTeam || null,
      lockedUntil: checkpoint.territorioTravadoAte,
      cooldownUntil: checkpoint.territorioCooldownAte,
      remainingSeconds: isLocked ? Math.max(0, Math.ceil((new Date(checkpoint.territorioTravadoAte) - now) / 1000)) : 0,
      cooldownRemaining: isCooldown ? Math.max(0, Math.ceil((new Date(checkpoint.territorioCooldownAte) - now) / 1000)) : 0,
      ...treasureStatus,
      ...monsterSummary,
      gameType: activeGameType
    });
  } catch (err) {
    console.error('❌ Erro ao buscar status do território:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST - Autorizar tags para checkpoint
// SEM autenticação: Arduino envia tags sem token
router.post('/:checkpointId/authorize-tags', async (req, res) => {
  try {
    const { checkpointId } = req.params;
    console.log(`\n📖 [CHECKPOINTS-AUTH-TAGS] POST recebido: checkpointId=${checkpointId}, body=${JSON.stringify(req.body)}`);
    const { tags } = req.body; // Array de UIDs: ["1C:AB:3A:72", "AA:BB:CC:DD"]

    if (!Array.isArray(tags) || tags.length === 0) {
      return res.status(400).json({ error: 'Tags não fornecidas ou inválidas' });
    }

    // ✅ Verificar se checkpoint existe (sem validação de empresa - é Arduino)
    const checkpoint = await queryOne(
      'SELECT checkpointId FROM pontoVerificacao WHERE checkpointId = @id',
      { id: checkpointId }
    );

    if (!checkpoint) {
      return res.status(404).json({ error: 'Checkpoint não encontrado' });
    }

    // Limpar tags antigas
    await query('DELETE FROM "etiquetaCheckpoint" WHERE checkpointId = @id', { id: checkpointId });

    // Inserir novas tags
    for (const tag of tags) {
      if (tag && tag.trim()) {
        await query(
          'INSERT INTO "etiquetaCheckpoint" (checkpointId, tagUid) VALUES (@checkpointId, @tagUid)',
          { checkpointId: checkpointId, tagUid: tag.trim().toUpperCase() }
        );
      }
    }

    console.log(`✅ ${tags.length} tags autorizadas para checkpoint ${checkpointId}`);
    res.json({ ok: true, message: 'Tags autorizadas com sucesso', count: tags.length });
  } catch (err) {
    console.error('❌ Erro ao autorizar tags:', err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE - Excluir checkpoint
router.delete('/evento/:eventoId/:checkpointId', verifyToken, async (req, res) => {
  try {
    const { eventoId, checkpointId } = req.params;
    const empresaId = req.user.empresaId;

    const evento = await queryOne(
      'SELECT eventoId, empresaId FROM evento WHERE LOWER(eventoId) = LOWER(@id)',
      { id: eventoId }
    );

    if (!evento) {
      return res.status(404).json({ error: 'Evento não encontrado' });
    }

    if (!sameId(evento.empresaId, empresaId)) {
      return res.status(403).json({ error: 'Acesso negado: evento não pertence a esta empresa' });
    }

    const checkpoint = await queryOne(
      `SELECT checkpointId, proposito, macAddress FROM pontoVerificacao
       WHERE LOWER(checkpointId) = LOWER(@id)
         AND LOWER(eventoId) = LOWER(@eventoId)
         AND LOWER(empresaId) = LOWER(@empresaId)`,
      { id: checkpointId, eventoId, empresaId }
    );

    if (!checkpoint) {
      return res.status(404).json({ error: 'Checkpoint não encontrado' });
    }

    // Evita apagar a recepção por engano: ela só é excluída quando o pedido diz que é de recepção.
    const ehRecepcao = String(checkpoint.proposito || 'game').toLowerCase() === 'reception';
    const pedidoRecepcao = String(req.query.proposito || '').toLowerCase() === 'reception';
    if (ehRecepcao !== pedidoRecepcao) {
      return res.status(409).json({
        error: ehRecepcao
          ? 'Este é um checkpoint de recepção: exclua pela seção de recepção'
          : 'Este não é um checkpoint de recepção',
      });
    }

    // Não alterar a estrutura de uma partida enquanto o jogo está ativo.
    const activeTreasure = await queryOne(
      `SELECT partidaId FROM cacaTesourPartida
       WHERE LOWER(eventoId) = LOWER(@eventoId) AND status = 'active'`,
      { eventoId }
    );
    if (activeTreasure) {
      return res.status(409).json({
        error: 'Não é possível excluir checkpoint enquanto o Caça ao Tesouro está ativo. Finalize o jogo primeiro.',
      });
    }

    const activeMonster = await queryOne(
      `SELECT id FROM "monsterCacaPartida"
       WHERE LOWER(eventoId) = LOWER(@eventoId) AND status = 'active'`,
      { eventoId }
    );
    if (activeMonster) {
      return res.status(409).json({
        error: 'Não é possível excluir checkpoint enquanto o Caça ao Monstro está ativo. Finalize o jogo primeiro.',
      });
    }

    // Remover o checkpoint de históricos JSON de partidas encerradas.
    const treasureSessions = await allQuery(
      `SELECT partidaId, checkpointAlvoId, checkpointsCompletadosIds
       FROM cacaTesourPartida
       WHERE LOWER(eventoId) = LOWER(@eventoId)`,
      { eventoId }
    );
    for (const session of treasureSessions) {
      const completed = removeCheckpointFromJson(session.checkpointsCompletadosIds, checkpointId);
      const targetWasDeleted = sameId(session.checkpointAlvoId, checkpointId);
      if (completed.changed || targetWasDeleted) {
        await query(
          `UPDATE cacaTesourPartida
           SET checkpointAlvoId = @targetCheckpointId,
               checkpointsCompletadosIds = @completedCheckpointIds
           WHERE LOWER(partidaId) = LOWER(@partidaId)`,
          {
            partidaId: session.partidaId,
            targetCheckpointId: targetWasDeleted ? null : session.checkpointAlvoId,
            completedCheckpointIds: completed.changed
              ? completed.value
              : session.checkpointsCompletadosIds,
          }
        );
      }
    }

    // Remover referências serializadas da configuração dos jogos do evento.
    const jogosDoEvento = await allQuery(
      `SELECT brincadeiraId, checkpoints
       FROM brincadeira
       WHERE LOWER(empresaId) = LOWER(@empresaId)
         AND LOWER(COALESCE(status, 'active')) <> 'archived'
         AND (
           LOWER(eventoId) = LOWER(@eventoId)
           OR EXISTS (
             SELECT 1 FROM eventoBrincadeira eb
             WHERE LOWER(eb.brincadeiraId) = LOWER(brincadeira.brincadeiraId)
               AND LOWER(eb.eventoId) = LOWER(@eventoId)
           )
         )`,
      { empresaId: evento.empresaId, eventoId }
    );
    for (const jogo of jogosDoEvento) {
      const cleaned = removeCheckpointFromJson(jogo.checkpoints, checkpointId);
      if (cleaned.changed) {
        await query(
          `UPDATE brincadeira SET checkpoints = @pontoVerificacao
           WHERE LOWER(brincadeiraId) = LOWER(@brincadeiraId)`,
          { brincadeiraId: jogo.brincadeiraId, pontoVerificacao: cleaned.value }
        );
      }
    }

    // As FKs do schema não usam ON DELETE CASCADE; limpar dependências antes
    // do registro principal evita a violação de FK sem afetar outros evento.
    await query(
      `DELETE FROM "monsterCacaLeitura"
       WHERE LOWER(checkpointId) = LOWER(@checkpointId)
         AND LOWER(eventoId) = LOWER(@eventoId)`,
      { checkpointId: checkpoint.checkpointId, eventoId }
    );
    await query(
      `DELETE FROM cacaTesourScan
       WHERE LOWER(checkpointId) = LOWER(@checkpointId)
         AND LOWER(eventoId) = LOWER(@eventoId)`,
      { checkpointId: checkpoint.checkpointId, eventoId }
    );
    await query(
      `DELETE FROM pontuacao
       WHERE LOWER(checkpointId) = LOWER(@checkpointId)
         AND LOWER(eventoId) = LOWER(@eventoId)`,
      { checkpointId: checkpoint.checkpointId, eventoId }
    );
    await query(
      `DELETE FROM leitura
       WHERE LOWER(checkpointId) = LOWER(@checkpointId)
         AND (criancaId IS NULL OR criancaId IN (SELECT criancaId FROM crianca WHERE LOWER(eventoId) = LOWER(@eventoId)))`,
      { checkpointId: checkpoint.checkpointId, eventoId }
    );
    await query(
      `DELETE FROM "etiquetaCheckpoint"
       WHERE LOWER(checkpointId) = LOWER(@checkpointId)`,
      { checkpointId: checkpoint.checkpointId }
    );
    // Um checkpoint com MAC é um aparelho cadastrado pelo super admin: o buffet não o apaga, devolve. Ele volta ao
    // estoque, sem buffet, evento nem número, e o histórico dele neste buffet foi limpo acima como na exclusão.
    if (checkpoint.macAddress) {
      await query(
        `UPDATE pontoVerificacao
         SET statusTransferencia = @estoque, empresaId = NULL, eventoId = NULL, empresaDestinoId = NULL, transferidoEm = NULL,
             devolvidoEm = now(), devolvidoMotivo = 'devolvido',
             devolvidoPorNome = (SELECT nome FROM empresa WHERE empresaId = @empresaId),
             numCheck = NULL, codigo = NULL, territorioDonoTimeId = NULL, territorioDonosCriancaId = NULL,
             territorioTravadoAte = NULL, territorioCooldownAte = NULL, ultimoConquistadoEm = NULL, atualizadoEm = now()
         WHERE LOWER(checkpointId) = LOWER(@checkpointId)
           AND LOWER(eventoId) = LOWER(@eventoId)
           AND LOWER(empresaId) = LOWER(@empresaId)`,
        { estoque: STATUS.ESTOQUE, checkpointId: checkpoint.checkpointId, eventoId, empresaId }
      );
      return res.json({ success: true, devolvido: true, message: 'Checkpoint devolvido ao super admin' });
    }

    await query(
      `DELETE FROM pontoVerificacao
       WHERE LOWER(checkpointId) = LOWER(@checkpointId)
         AND LOWER(eventoId) = LOWER(@eventoId)
         AND LOWER(empresaId) = LOWER(@empresaId)`,
      { checkpointId: checkpoint.checkpointId, eventoId, empresaId }
    );

    res.json({ success: true, message: 'Checkpoint excluído com sucesso' });
  } catch (err) {
    console.error('❌ Erro ao excluir checkpoint:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/evento/:eventoId/config/:id', verifyToken, async (req, res) => {
  try {
    const { eventoId, id } = req.params;
    const empresaId = req.user.empresaId; // ✅ Pegar empresaId do token
    const { nome, status, location, tipo, zone, ip, points, authorizedTags, mapX, mapY, mapa3dX, mapa3dY } = req.body;

    // ✅ Validar que o evento pertence à empresa do usuário
    const evento = await queryOne(
      'SELECT eventoId, empresaId FROM evento WHERE eventoId = @id',
      { id: eventoId }
    );

    if (!evento) {
      return res.status(404).json({ error: 'Evento não encontrado' });
    }

    if (!isMaster(req) && !sameId(evento.empresaId, empresaId)) {
      return res.status(403).json({ error: 'Acesso negado: evento não pertence a esta empresa' });
    }

    // Construir UPDATE dinamicamente
    let updateFields = [];
    let params = { id, eventoId };

    if (nome !== undefined) {
      updateFields.push('nome = @nome');
      params.nome = nome;
    }
    if (status !== undefined) {
      updateFields.push('status = @status');
      params.status = status;
    }
    if (location !== undefined) {
      updateFields.push('localizacao = @localizacao');
      params.localizacao = location;
    }
    if (tipo !== undefined) {
      updateFields.push('tipo = @tipo');
      params.tipo = tipo;
    }
    if (zone !== undefined) {
      updateFields.push('zona = @zona');
      params.zona = zone;
    }
    if (ip !== undefined) {
      updateFields.push('ip = @ip');
      params.ip = ip;
    }
    if (points !== undefined) {
      updateFields.push('pontos = @pontos');
      params.pontos = points;
    }
    if (authorizedTags !== undefined) {
      updateFields.push('tagsAutorizadas = @tagsAutorizadas');
      params.tagsAutorizadas = authorizedTags ? JSON.stringify(authorizedTags) : null;
    }
    if (mapX !== undefined) {
      updateFields.push('mapaX = @mapaX');
      params.mapaX = Number.isFinite(Number(mapX)) ? Math.round(Number(mapX)) : null;
    }
    if (mapY !== undefined) {
      updateFields.push('mapaY = @mapaY');
      params.mapaY = Number.isFinite(Number(mapY)) ? Math.round(Number(mapY)) : null;
    }
    // Posição sobre a maquete 3D, em % da imagem (0 a 100)
    if (mapa3dX !== undefined) {
      updateFields.push('mapa3dX = @mapa3dX');
      params.mapa3dX = normalizarPosicao3d(mapa3dX);
    }
    if (mapa3dY !== undefined) {
      updateFields.push('mapa3dY = @mapa3dY');
      params.mapa3dY = normalizarPosicao3d(mapa3dY);
    }

    if (updateFields.length === 0) {
      return res.status(400).json({ error: 'Nenhum campo para atualizar' });
    }

    const updateQuery = `
      UPDATE pontoVerificacao 
      SET ${updateFields.join(', ')}
      WHERE checkpointId = @id AND eventoId = @eventoId AND empresaId = @empresaId
    `;
    
    params.empresaId = empresaId; // ✅ Validar empresaId

    await query(updateQuery, params);

    res.json({ success: true, message: 'Configuração salva com sucesso' });
  } catch (err) {
    console.error('❌ Erro ao salvar configuração:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
