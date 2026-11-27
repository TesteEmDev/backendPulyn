// index.js - API Server Principal
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { query, allQuery, queryOne, closeDB, DB_DRIVER } = require('./database');

// Em produção o segredo dos tokens precisa vir do ambiente: o valor padrão está no código-fonte
// e permitiria forjar um token de qualquer perfil.
if (process.env.NODE_ENV === 'production'
  && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'sua-chave-secreta-super-segura-2026')) {
  console.error('❌ JWT_SECRET não definido (ou ainda é o valor padrão). Defina um segredo forte antes de iniciar em produção.');
  process.exit(1);
}

// Importar rotas
const authRoutes = require('./routes/auth');
const kioskRoutes = require('./routes/kiosk');
const scoreKioskRoutes = require('./routes/scoreKiosk');
const eventControlRoutes = require('./routes/eventControl');
const clientRoutes = require('./routes/clients');
const eventRoutes = require('./routes/events');
const brincadeirasRoutes = require('./routes/brincadeiras');
const timesRoutes = require('./routes/times');
const criancasRoutes = require('./routes/criancas');
const pulseiraRoutes = require('./routes/pulseiras');
const analyticsRoutes = require('./routes/analytics');
const reportsRoutes = require('./routes/reports');
const masterRoutes = require('./routes/master');
const checkpointsRoutes = require('./routes/checkpoints');
const checkpointsMasterRoutes = require('./routes/checkpointsMaster');
const checkpointsRecebimentoRoutes = require('./routes/checkpointsRecebimento');
const pulseirasMasterRoutes = require('./routes/pulseirasMaster');
const pulseirasRecebimentoRoutes = require('./routes/pulseirasRecebimento');
const { identificarPorMac } = require('./utils/dispositivoMac');
const comandosCheckpoint = require('./utils/comandosCheckpoint');
const leiturasRoutes = require('./routes/leituras');
const settingsRoutes = require('./routes/settings');
const empresaRoutes = require('./routes/empresa');
const rankingRoutes = require('./routes/ranking');
const logsRoutes = require('./routes/logs');
const loginsRoutes = require('./routes/logins');
const treasureRoutes = require('./routes/treasure');
const monsterRoutes = require('./routes/monster');
const planosRoutes = require('./routes/planos');
const monitoringRoutes = require('./routes/monitoring');
const supportRoutes = require('./routes/support');
const messagesRoutes = require('./routes/messages');
const familiasRoutes = require('./routes/familias');
const avataresRoutes = require('./routes/avatares');
const sincronizacaoRoutes = require('./routes/sincronizacao');
const { obterSincronizador, pararSincronizacao } = require('./utils/sincronizacao');
const qrcodeRoutes = require('./routes/qrcode');
const familyLinkingRoutes = require('./routes/family-linking');
const zoneConquestRoutes = require('./routes/zoneConquest');
const companyMapRoutes = require('./routes/companyMap');
const uhfRoutes = require('./routes/uhf');
const telaoRoutes = require('./routes/telao');
const gameSelectionRoutes = require('./routes/gameSelection');
const { ensureFamilySchema } = require('./migrations/family');
const { ensureGameStateSchema } = require('./migrations/gameState');
const { ensureEventControlSchema } = require('./migrations/eventControl');
const { ensureEventLifecycleSchema } = require('./migrations/eventLifecycle');
const { ensureEmpresaCnpjSchema } = require('./migrations/empresaCnpj');
const { ensureSettingsPerCompanySchema } = require('./migrations/settingsPerCompany');
const { ensureLoginPapeisSchema } = require('./migrations/loginPapeis');
const { ensureSessaoContaSchema } = require('./migrations/sessaoConta');
const { ensureCodigoEmailSchema } = require('./migrations/codigoEmail');
const { ensureCadastroFamiliaSchema } = require('./migrations/cadastroFamilia');
const { ensureClienteUnidadeSchema } = require('./migrations/clienteUnidade');
const { ensureBraceletHistorySchema } = require('./migrations/braceletHistory');
const { ensurePerfilCriancaSchema } = require('./migrations/perfilCrianca');
const { ensureBombaSchema } = require('./migrations/bomba');
const { ensureRefemSchema } = require('./migrations/refem');
const { ensureCodigoBuffetSchema } = require('./migrations/codigoBuffet');
const { ensureCheckpointTransferSchema } = require('./migrations/checkpointTransferencia');
const { garantirJogosDeTodasAsEmpresas, padronizarJogos } = require('./utils/jogosDoPlano');
const { criarEmissor, enviarParaCanal, middlewareDeAviso, iniciarVigiaDeCheckpoints } = require('./utils/feedDados');
const { statusEfetivo: statusEfetivoDoCheckpoint } = require('./utils/statusCheckpoint');
const { ensureCheckpointIdNumericoSchema } = require('./migrations/checkpointIdNumerico');
const { ensurePulseiraPorEmpresaSchema } = require('./migrations/pulseiraPorEmpresa');
const { ensureUhfSchema } = require('./migrations/uhf');
const refemRoutes = require('./routes/refem');
const refemJogo = require('./utils/refem');
const bombaRoutes = require('./routes/bomba');
const zonaDominioRoutes = require('./routes/zonaDominio');
const zonaDominioJogo = require('./utils/zonaDominio');
const { TIPOS_PULYNBALL } = require('./utils/planDefinitions');
const bombaJogo = require('./utils/bomba');
const { ensureCacaTesouroSchema } = require('./migrations/cacaTesouro');
const { ensureParallelGamesSchema } = require('./migrations/parallelGames');
const parallelGamesRoutes = require('./routes/parallelGames');
const { startBraceletReleaseScheduler } = require('./utils/braceletRelease');
const { startLifecycleScheduler, ensureEventActive, isClosedStatus } = require('./utils/eventLifecycle');
const { ensureCheckpointPurposeSchema } = require('./migrations/checkpointPurpose');
const { ensureCheckpointMapPositionSchema } = require('./migrations/checkpointMapPosition');
const { ensureMonsterHuntSchema } = require('./migrations/monster');
const { ensureGameWinnerBonusesSchema } = require('./migrations/gameWinnerBonuses');
const { ensureEventCheckpointHistorySchema } = require('./migrations/eventCheckpointHistory');
const { ensurePulseiraTransferenciaSchema } = require('./migrations/pulseiraTransferencia');
const { ensureAvatarSchema } = require('./migrations/avatar');
const { ensureCompanyMapSchema, migrateExistingEventMapDataToCompanies } = require('./migrations/companyMap');
const { ensureZoneConquestSchema } = require('./migrations/zoneConquest');
const { ensureGameSessionsSchema } = require('./migrations/gameSessions');
const { addSessionIdToLeituras } = require('./migrations/leiturasSessionId');
const { ensureZoneConquestIndividualSchema } = require('./migrations/zoneConquestIndividual');
const { addTerritoryOwnerCriancaIdColumn } = require('./migrations/addTerritoryOwnerCriancaId');
const { addColorToParticipantStates } = require('./migrations/addColorToParticipantStates');
const { getActiveEvent } = require('./utils/eventControl');
const { getGameState, saveGameState } = require('./utils/gameState');
const { checkGameStartRequirements } = require('./utils/gameRequirements');
const { verifyToken, requireRole, isMaster } = require('./utils/middleware');
const { eventoDaFamilia } = require('./utils/acessoEventoFamilia');
const { lerAssinaturas, prepararConexaoUnica, recebeEvento } = require('./utils/conexaoUnica');
const { iniciarTempoRealDireto } = require('./utils/tempoRealDireto');
const WS_JWT_SECRET = process.env.JWT_SECRET || 'sua-chave-secreta-super-segura-2026';
const {
  TREASURE_GAME_TYPE,
  getGameForEvent,
  startTreasureGame,
  validarQuantidadeCheckpoints,
  stopTreasureGame,
  awardTreasureBonusOnStop,
} = require('./utils/treasure');
const {
  MONSTER_GAME_TYPE,
  startMonsterGame,
  stopMonsterGame,
  awardMonsterBonusOnStop,
} = require('./utils/monster');
const {
  startZoneConquestIndividual,
  stopZoneConquestIndividual,
} = require('./utils/zoneConquestIndividualDB');
const { stopZoneConquestTeam, TEAM_CHECKPOINT_RESET_MS } = require('./utils/zoneConquestTeam');
const {
  ZONE_CONQUEST_GAME_TYPE,
  startZoneConquestGame,
  stopZoneConquestGame,
} = require('./utils/zoneConquest');

const app = express();
const server = http.createServer(app);
// Atrás do proxy do Render, o keep-alive do Node precisa ser maior que o do proxy (senão 502/reset em pedidos espaçados,
// como o mode check e o heartbeat dos ESP32).
server.keepAliveTimeout = 120 * 1000;
server.headersTimeout = 125 * 1000;
const WS_AUTH_PROTOCOL = 'pulyn-auth';

const wss = new WebSocket.Server({ 
  server,
  perMessageDeflate: false,
  maxPayload: 64 * 1024,   // as telas só mandam mensagens pequenas
  handleProtocols: (protocols) => protocols.has(WS_AUTH_PROTOCOL) ? WS_AUTH_PROTOCOL : undefined,
  // Permitir conexões de diferentes domínios (CORS para WebSocket)
  verifyClient: (info) => {
    // Aceitar conexões de qualquer origem (desenvolvimento)
    // Em produção, validar especificamente
    return true;
  }
});

// Heartbeat para manter WebSocket vivo
const interval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      return ws.terminate();
    }
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

// ✨ NOVO: Verificar pontoVerificacao offline (não enviaram leitura há 5 minutos)
// 🔴 DESABILITADO TEMPORARIAMENTE: Causa timeout ao tentar conectar ao banco remoto
// const offlineCheckInterval = setInterval(async () => {
//   try {
//     // Verificar se coluna last_seen existe
//     const checkColumn = await require('./database').queryOne(`
//       SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS 
//       WHERE TABLE_NAME = 'pontoVerificacao' AND COLUMN_NAME = 'last_seen'
//     `);
//     
//     if (!checkColumn) {
//       // Coluna não existe ainda, pular verificação
//       return;
//     }
//     
//     const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
//     
//     // Marcar como offline se não foram vistos há 5 minutos
//     await require('./database').query(
//       `UPDATE pontoVerificacao 
//        SET status = 'offline' 
//        WHERE status = 'online'
//        AND LOWER(COALESCE(proposito, 'game')) = 'game'
//        AND (last_seen IS NULL OR last_seen < @fiveMinutesAgo)`,
//       { fiveMinutesAgo }
//     );
//   } catch (err) {
//     console.error('❌ Erro ao verificar pontoVerificacao offline:', err);
//   }
// }, 60000); // A cada 1 minuto

wss.on('close', () => {
  clearInterval(interval);
  // clearInterval(offlineCheckInterval); // Desabilitado temporariamente
});

// Armazenar WebSocket globalmente para broadcast
global.wsServer = wss;

// Função de broadcast para todos os clientes WebSocket
global.broadcast = (message) => {
  const msgStr = typeof message === 'string' ? message : JSON.stringify(message);
  wss.clients.forEach((cliente) => {
    if (cliente.readyState === 1) { // 1 = OPEN
      cliente.send(msgStr);
    }
  });
};

// ✨ NOVO: Função de broadcast para um evento específico
global.broadcastToEvent = (eventoId, message) => {
  const msgStr = typeof message === 'string' ? message : JSON.stringify(message);
  
  wss.clients.forEach((cliente) => {
    // A conexão única de cada aba pode acompanhar mais de um evento (utils/conexaoUnica.js)
    if (cliente.readyState === 1 && recebeEvento(cliente, eventoId)) {
      cliente.send(msgStr);
    }
  });
};

// Sessões do master: recebem as pulseiras lidas pelo leitor de estoque dele (routes/leituras.js, /reception)
global.broadcastToMasters = (message) => {
  const msgStr = typeof message === 'string' ? message : JSON.stringify(message);
  wss.clients.forEach((cliente) => {
    if (cliente.readyState === 1 && cliente.user?.role === 'master') cliente.send(msgStr);
  });
};

// Controle operacional do evento, isolado por empresa.
global.broadcastToCompany = (empresaId, message) => {
  const msgStr = typeof message === 'string' ? message : JSON.stringify(message);
  wss.clients.forEach((cliente) => {
    if (cliente.readyState === 1
      && String(cliente.companyId || '').trim().toLowerCase() === String(empresaId || '').trim().toLowerCase()) {
      cliente.send(msgStr);
    }
  });
};

// Canal de dados: avisa as telas, na hora, quando algum dado muda (utils/feedDados.js)
const emitirDados = criarEmissor((topicos, empresas) => enviarParaCanal(wss, topicos, empresas));
global.avisarDados = (topicos, empresas = []) => emitirDados(topicos, empresas);

// ✨ NOVO: Função de broadcast para todos (manter para compatibilidade)
global.broadcastAll = (message) => {
  global.broadcast(message);
};

async function persistEventMode(eventoId, mode, gameType = currentGameType, details = {}) {
  if (!eventoId || eventoId === 'global') return;
  const evento = await queryOne(
    'SELECT eventoId, empresaId FROM "evento" WHERE LOWER("eventoId") = LOWER(@eventoId)',
    { eventoId }
  );
  if (!evento) return;

  await saveGameState({
    eventoId: evento.eventoId,
    empresaId: evento.empresaId,
    mode,
    gameType: gameType || 'none',
    gameId: details.gameId || null,
    gameName: details.gameName || null,
    startedAt: details.startedAt || null,
    stoppedAt: details.stoppedAt || null,
  });
}

// Middleware
app.use(express.json({ limit: '10mb' }));
app.use(cors());
app.use('/api', identificarPorMac);   // ESP32 que manda o MAC no lugar do ID do checkpoint (utils/dispositivoMac.js)

// 🆕 Monitoramento de pool de conexões
const { poolMonitoringMiddleware, setupPoolMonitoringEndpoints } = require('./utils/poolMonitoring');
app.use(poolMonitoringMiddleware);
setupPoolMonitoringEndpoints(app);

const KIOSK_ROLES = new Set(['kiosk', 'score_kiosk']);

// Depois de qualquer alteração bem-sucedida, as telas interessadas são avisadas (sem F5)
app.use('/api', middlewareDeAviso(wss));

app.use('/api', (req, res, next) => {
  if (/^\/(auth|kiosk|score-kiosk|event-control|leituras|uhf\/lote)(\/|$)/i.test(req.path) || !req.headers.authorization) {
    return next();
  }

  return verifyToken(req, res, () => {
    if (KIOSK_ROLES.has(req.user?.role)) {
      return res.status(403).json({ error: 'O perfil de autoatendimento só pode usar a API dedicada do kiosk' });
    }
    next();
  });
});

function getWebSocketToken(req, url) {
  const protocols = String(req.headers['sec-websocket-protocol'] || '')
    .split(',')
    .map((protocol) => protocol.trim())
    .filter(Boolean);
  const protocolToken = protocols.includes(WS_AUTH_PROTOCOL)
    ? protocols.find((protocol) => protocol !== WS_AUTH_PROTOCOL)
    : null;

  // Mantém compatibilidade temporária com clientes antigos que ainda usam
  // ?token=...; novos clientes não colocam mais o JWT na URL.
  return protocolToken || url.searchParams.get('token');
}

// O evento é deste usuário? As mesmas regras das conexões antigas por evento: família pelo acesso dela, kiosk só em
// evento da empresa que ainda não acabou, os demais em qualquer evento da empresa. (O master nem chega a consultar.)
async function eventoAutorizadoNoTempoReal(usuario, eventoId) {
  if (usuario.role === 'family') return Boolean(await eventoDaFamilia(usuario, eventoId));
  const evento = await queryOne(
    `SELECT eventoId, status FROM "evento"
     WHERE LOWER("eventoId") = LOWER(@eventoId)
       AND LOWER(empresaId) = LOWER(@empresaId)`,
    { eventoId, empresaId: usuario.empresaId }
  );
  if (!evento) return false;
  if (KIOSK_ROLES.has(usuario.role)) {
    return !['completed', 'cancelled', 'canceled', 'finished'].includes(String(evento.status || 'scheduled').toLowerCase());
  }
  return true;
}

// Conexão única da aba (?scope=multi): confere o que ela pediu, marca a conexão e manda as boas-vindas de cada parte.
async function conectarConexaoUnica(ws, url, wsUser, req) {
  const assinaturas = lerAssinaturas(url);
  const conexao = await prepararConexaoUnica({
    assinaturas,
    usuario: wsUser,
    autorizarEvento: (eventoId) => eventoAutorizadoNoTempoReal(wsUser, eventoId),
  });
  if (!conexao.ok) {
    if (conexao.erro) console.error('❌ Erro ao autorizar a conexão única:', conexao.erro.message);
    console.log(`⚠️ Conexão única recusada ${req?.viaDireta ? 'na porta direta' : 'pelo IIS'}: ${conexao.motivo}`);
    ws.close(conexao.codigo, conexao.motivo);
    return;
  }

  ws.conexaoUnica = true;
  ws.viaDireta = Boolean(req?.viaDireta);   // porta própria do tempo real (utils/tempoRealDireto.js) ou pelo IIS
  ws.eventos = conexao.eventos;
  ws.eventoId = 'conexao-unica';
  ws.companyId = wsUser.empresaId;
  ws.user = wsUser;
  ws.controlScope = conexao.empresa;
  ws.canalDados = conexao.dados;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', (err) => console.error('❌ Erro WebSocket:', err.message));
  ws.on('close', () => console.log(`❌ Conexão única desconectada (${wsUser.email}). Total: ${wss.clients.size}`));

  if (conexao.empresa) {
    try {
      const activeEvent = await getActiveEvent(wsUser.empresaId);
      ws.send(JSON.stringify({
        type: 'EVENT_SELECTED',
        payload: {
          eventoId: activeEvent?.id || null,
          eventName: activeEvent?.name || null,
          eventStatus: activeEvent?.status || null,
        },
      }));
    } catch (error) {
      console.error('❌ Erro ao carregar evento selecionado no WebSocket:', error.message);
      ws.close(1011, 'Não foi possível carregar o evento selecionado');
      return;
    }
  }
  if (conexao.dados) ws.send(JSON.stringify({ type: 'DADOS_CONECTADO' }));
  ws.send(JSON.stringify({
    type: 'TEMPO_REAL_CONECTADO',
    payload: { eventos: [...conexao.eventos], empresa: conexao.empresa, dados: conexao.dados },
  }));
  const motivoDoIis = ws.viaDireta ? '' : ({
    falhou: ' (a porta direta falhou neste aparelho)',
    desligada: ' (a tela não viu porta direta)',
  }[url.searchParams.get('direta')] || '');
  console.log(`✅ Conexão única ${ws.viaDireta ? 'DIRETA' : 'pelo IIS'}${motivoDoIis}: ${wsUser.email} (${wsUser.role}) eventos=[${[...conexao.eventos].join(',')}] empresa=${conexao.empresa} dados=${conexao.dados}. Total: ${wss.clients.size}`);
}

// WebSocket Connection com Rooms
wss.on('connection', async (ws, req) => {
  // Extrair eventoId da URL query string
  const url = new URL(req.url, `ws://${req.headers.host}`);
  const eventoId = url.searchParams.get('eventoId') || 'global';
  const controlScope = url.searchParams.get('scope') === 'company';
  const wsToken = getWebSocketToken(req, url);
  
  console.log(`🔍 [WebSocket] Nova tentativa: scope=${controlScope ? 'COMPANY' : 'EVENT'}, evento=${eventoId}, token=${wsToken ? '✓' : '✗'}`);

  // Kiosk usa token no handshake e só pode assinar o evento da própria empresa.
  let wsUser = null;
  if (wsToken) {
    try {
      wsUser = jwt.verify(wsToken, WS_JWT_SECRET);
      console.log(`   ✓ Token verificado para: ${wsUser.email} (${wsUser.role})`);
    } catch (err) {
      console.log(`   ❌ Token inválido: ${err.message}`);
      ws.close(1008, 'Token WebSocket inválido');
      return;
    }
  }

  // Conexão única da aba: evento, controle da empresa e canal de dados numa conexão só (utils/conexaoUnica.js)
  if (url.searchParams.get('scope') === 'multi') {
    await conectarConexaoUnica(ws, url, wsUser, req);
    return;
  }

  // Canal de dados: só recebe avisos "o assunto X mudou" (nunca dados) e não envia nada ao servidor
  if (url.searchParams.get('scope') === 'dados') {
    if (!wsUser || KIOSK_ROLES.has(wsUser.role)) {
      ws.close(1008, 'Token obrigatório para o canal de dados');
      return;
    }
    ws.canalDados = true;
    ws.companyId = wsUser.empresaId;
    ws.user = wsUser;
    ws.eventoId = 'canal-dados';
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.send(JSON.stringify({ type: 'DADOS_CONECTADO' }));
    return;
  }

  if (controlScope && !wsUser) {
    console.log(`   ❌ Controle de empresa requer token válido`);
    ws.close(1008, 'Token obrigatório para controle do evento');
    return;
  }

  if (wsUser && !controlScope && wsUser.role !== 'master') {
    try {
      // Família: vale o evento do buffet dela, o que entrou por código ou onde tem criança (mesmo de outro buffet)
      const authorizedEvent = wsUser.role === 'family'
        ? await eventoDaFamilia(wsUser, eventoId)
        : await queryOne(
          `SELECT eventoId FROM "evento"
           WHERE LOWER("eventoId") = LOWER(@eventoId)
             AND LOWER(empresaId) = LOWER(@empresaId)`,
          { eventoId, empresaId: wsUser.empresaId }
        );
      if (!authorizedEvent) {
        ws.close(1008, 'Evento não autorizado para esta empresa');
        return;
      }
    } catch (error) {
      console.error('❌ Erro ao autorizar WebSocket do evento:', error.message);
      ws.close(1011, 'Não foi possível autorizar o evento');
      return;
    }
  }

  ws.eventoId = controlScope ? 'company-control' : eventoId;
  ws.companyId = wsUser?.empresaId;
  ws.controlScope = controlScope;
  ws.user = wsUser;
  // Conexões sem usuário podem receber broadcasts públicos, mas nunca
  // podem enviar comandos ao backend.
  ws.kioskAuthorized = Boolean(wsUser) && !KIOSK_ROLES.has(wsUser.role);
  ws.isAlive = true;

  if (controlScope) {
    try {
      const activeEvent = await getActiveEvent(wsUser.empresaId);
      ws.send(JSON.stringify({
        type: 'EVENT_SELECTED',
        payload: {
          eventoId: activeEvent?.id || null,
          eventName: activeEvent?.name || null,
          eventStatus: activeEvent?.status || null,
        },
      }));
    } catch (error) {
      console.error('❌ Erro ao carregar evento selecionado no WebSocket:', error.message);
      ws.close(1011, 'Não foi possível carregar o evento selecionado');
      return;
    }
  }

  if (KIOSK_ROLES.has(wsUser?.role) && !controlScope) {
    try {
      const kioskEvent = await queryOne(
        `SELECT eventoId FROM "evento"
         WHERE "eventoId" = @eventoId
           AND empresaId = @empresaId
           AND LOWER(COALESCE(status, 'scheduled')) NOT IN ('completed', 'cancelled', 'canceled', 'finished')`,
        { eventoId, empresaId: wsUser.empresaId }
      );
      if (!kioskEvent) {
        ws.close(1008, 'Evento não autorizado para este kiosk');
        return;
      }
      ws.kioskAuthorized = true;
    } catch (error) {
      console.error('❌ Erro ao autorizar WebSocket do kiosk:', error.message);
      ws.close(1011, 'Não foi possível autorizar o kiosk');
      return;
    }
  }
  console.log(`✅ Cliente WebSocket conectado ao evento: ${eventoId}. Total: ${wss.clients.size}`);
  
  // Ping/Pong para manter vivo
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  
  ws.on('mensagem', (message) => {
    try {
      const data = JSON.parse(message.toString());
      
      // Ignorar heartbeats
      if (data.type === 'HEARTBEAT' || data.type === 'PONG') {
        return;
      }
      if (ws.controlScope) return;
      if (!ws.kioskAuthorized) return;
      
      // Os terminais de autoatendimento apenas recebem leituras; nunca alteram modo/comandos.
      if (KIOSK_ROLES.has(ws.user?.role) && (data.type === 'SET_MODE' || data.type === 'COMMAND')) {
        return;
      }

      // Comandos enviados pelas telas também atualizam o modo que o Arduino consulta via HTTP.
      if (data.type === 'SET_MODE') {
        const validModes = ['idle', 'checkin', 'bracelets', 'participants', 'game'];
        if (validModes.includes(data.mode)) {
          currentMode = data.mode;
          if (data.mode !== 'game') currentGameType = 'none';
          persistEventMode(eventoId, currentMode, currentGameType).catch((error) => {
            console.error('❌ Erro ao persistir modo do evento:', error.message);
          });
        }
      }

      // Se é comando para Arduino, broadcast para o evento
      if (data.type === 'SET_MODE' || data.type === 'COMMAND') {
        global.broadcastToEvent(eventoId, data);
      }
    } catch (err) {
      console.error('❌ Erro ao parsear mensagem WebSocket:', err);
    }
  });

  ws.on('close', () => {
    console.log(`❌ Cliente desconectado do evento: ${eventoId}. Total: ${wss.clients.size}`);
  });

  ws.on('error', (err) => {
    console.error('❌ Erro WebSocket:', err.message);
  });
});

// Porta própria do tempo real (utils/tempoRealDireto.js): as telas perguntam aqui se podem conectar direto, sem
// passar pelo IIS. null = não há porta direta (nuvem, ou desligada no .env): conectam pelo caminho de sempre.
const tempoRealDireto = iniciarTempoRealDireto({ wss });
app.get('/api/tempo-real', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ porta: tempoRealDireto.ativo ? tempoRealDireto.porta : null });
});

// Health Check
app.get('/api/test', async (req, res) => {
  try {
    res.json({
      status: 'ok',
      timestamp: new Date(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Obter modo atual do Arduino
let currentArduinoMode = 'default';
app.get('/api/arduino/mode', async (req, res) => {
  res.json({ mode: currentArduinoMode });
});

app.post('/api/arduino/mode', verifyToken, requireRole('master'), async (req, res) => {
  const { mode } = req.body;
  if (mode) {
    currentArduinoMode = mode;
    console.log(`📡 Modo Arduino mudou para: ${mode}`);
    global.broadcast({ type: 'MODE_CHANGED', payload: { mode } });
  }
  res.json({ ok: true, mode: currentArduinoMode });
});





// Status do jogo atual (para debug/monitoramento)
let gameStatus = {
  isRunning: false,
  gameId: null,
  gameName: null,
  startedAt: null,
};

app.get('/api/debug/game-status', verifyToken, requireRole('admin', 'reception', 'game_master', 'display', 'master'), async (req, res) => {
  res.json({
    status: gameStatus,
    connectedClients: wss.clients.size,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/debug/game-state/:eventoId', verifyToken, requireRole('admin', 'reception', 'game_master', 'display', 'master'), async (req, res) => {
  try {
    const evento = await queryOne(
      'SELECT eventoId, empresaId, status FROM evento WHERE LOWER("eventoId") = LOWER(@eventoId)',
      { eventoId: req.params.eventoId }
    );
    if (!evento) return res.status(404).json({ error: 'Evento não encontrado' });
    if (!isMaster(req) && String(evento.empresaId).trim().toLowerCase() !== String(req.user.empresaId).trim().toLowerCase()) {
      return res.status(403).json({ error: 'Acesso negado: evento não pertence à sua empresa' });
    }

    const state = await getGameState(evento.eventoId);
    const gameType = state?.tipoJogo || 'none';
    const active = state?.modo === 'game' && !isClosedStatus(evento.status);
    res.json({
      eventoId: evento.eventoId,
      mode: state?.modo || 'idle',
      gameType,
      gameId: state?.brincadeiraId || null,
      gameName: state?.nomeBrincadeira || null,
      startedAt: state?.iniciadoEm || null,
      stoppedAt: state?.paradoEm || null,
      active,
      selected: Boolean(gameType && gameType !== 'none'),
    });
  } catch (error) {
    console.error('❌ Erro ao carregar estado persistido do jogo:', error.message);
    res.status(500).json({ error: 'Não foi possível carregar o estado do jogo' });
  }
});

app.post('/api/debug/select-game', verifyToken, requireRole('admin', 'game_master', 'master'), async (req, res) => {
  try {
    const { gameId, eventoId } = req.body || {};
    if (!gameId || !eventoId) {
      return res.status(400).json({ error: 'gameId e eventoId são obrigatórios' });
    }

    const evento = await queryOne(
      'SELECT eventoId, empresaId, status FROM evento WHERE LOWER("eventoId") = LOWER(@eventoId)',
      { eventoId }
    );
    if (!evento) return res.status(404).json({ error: 'Evento não encontrado' });
    if (!isMaster(req) && String(evento.empresaId).toLowerCase() !== String(req.user.empresaId).toLowerCase()) {
      return res.status(403).json({ error: 'Acesso negado: evento não pertence à sua empresa' });
    }

    const game = await queryOne(
      'SELECT brincadeiraId, nome, tipo, eventoId, empresaId FROM "brincadeira" WHERE LOWER("brincadeiraId") = LOWER(@gameId) AND LOWER(COALESCE(status, \'active\')) <> \'archived\'',
      { gameId }
    );
    if (!game) return res.status(404).json({ error: 'Jogo não encontrado' });
    if (String(game.empresaId).toLowerCase() !== String(evento.empresaId).toLowerCase()) {
      return res.status(403).json({ error: 'Acesso negado: jogo e evento pertencem a empresas diferentes' });
    }

    const directEventMatch = game.eventoId
      && String(game.eventoId).trim().toLowerCase() === String(eventoId).trim().toLowerCase();
    const linkedEvent = directEventMatch
      ? true
      : await queryOne(
        `SELECT eventoId FROM eventoBrincadeira
         WHERE LOWER(brincadeiraId) = LOWER(@gameId)
           AND LOWER(eventoId) = LOWER(@eventoId)`,
        { gameId, eventoId }
      );
    if (!directEventMatch && !linkedEvent) {
      return res.status(400).json({ error: 'Jogo não pertence ao evento selecionado' });
    }

    const currentState = await getGameState(evento.eventoId);
    // "Jogo rodando" vem do estado do jogo; o status do evento (agendado/ativo/
    // encerrado) é só o ciclo de vida e ficaria sempre 'ativo' durante o evento.
    if (isClosedStatus(evento.status)) {
      return res.status(409).json({ error: 'Este evento já foi encerrado.' });
    }
    const eventIsRunning = currentState?.modo === 'game';
    if (eventIsRunning) {
      return res.status(409).json({ error: 'Finalize o jogo atual antes de selecionar outro jogo' });
    }

    const gameType = game.tipo === TREASURE_GAME_TYPE
      ? TREASURE_GAME_TYPE
      : game.tipo === MONSTER_GAME_TYPE ? MONSTER_GAME_TYPE
        : game.tipo === bombaJogo.BOMBA_GAME_TYPE ? bombaJogo.BOMBA_GAME_TYPE
          : game.tipo === refemJogo.REFEM_GAME_TYPE ? refemJogo.REFEM_GAME_TYPE : 'zone_conquest';
    await saveGameState({
      eventoId: evento.eventoId,
      empresaId: evento.empresaId,
      mode: 'idle',
      gameType,
      gameId: game.brincadeiraId,
      gameName: game.nome || null,
      startedAt: null,
      stoppedAt: currentState?.paradoEm || null,
    });

    const payload = {
      gameId: game.brincadeiraId,
      gameName: game.nome || null,
      gameType,
      eventoId: evento.eventoId,
      selectionOnly: true,
      selectedAt: new Date().toISOString(),
    };
    if (global.broadcastToEvent) {
      global.broadcastToEvent(evento.eventoId, { type: 'GAME_SELECTED', payload });
    }
    res.json({ ok: true, ...payload });
  } catch (error) {
    console.error('❌ Erro ao selecionar jogo para o telão:', error);
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/debug/start-game', verifyToken, requireRole('admin', 'game_master', 'master'), async (req, res) => {
  try {
    const { gameId, gameName, eventoId } = req.body;
    
    if (!eventoId) {
      return res.status(400).json({ error: 'eventoId é obrigatório' });
    }
    
    console.log(`\n🎮 [INICIAR-JOGO] Iniciando processo...`);
    console.log(`   Evento ID: ${eventoId}`);
    console.log(`   Nome do Jogo: ${gameName}`);
    console.log(`   ID do Jogo: ${gameId}`);
    
    // 🆕 Gerar novo ID de sessão/partida
    const { v4: uuidv4 } = require('uuid');
    const sessionId = uuidv4();
    console.log(`   📊 Nova sessão criada: ${sessionId}`);
    
    // ✅ IMPORTANTE: Verificar status ANTES de atualizar
    console.log(`📋 [INICIAR-JOGO] Verificando status atual do evento...`);
    const eventoAntes = await queryOne(
      `SELECT eventoId, empresaId, status FROM "evento" WHERE LOWER("eventoId") = LOWER(@eventoId)`,
      { eventoId }
    );
    console.log(`   Status ANTES: ${eventoAntes?.status || 'NÃO ENCONTRADO'}`);
    
    if (!eventoAntes) {
      console.error(`❌ [INICIAR-JOGO] Evento NÃO ENCONTRADO no banco de dados!`);
      return res.status(404).json({ error: 'Evento não encontrado' });
    }
    if (!isMaster(req) && String(eventoAntes.empresaId).toLowerCase() !== String(req.user.empresaId).toLowerCase()) {
      return res.status(403).json({ error: 'Acesso negado: evento não pertence à sua empresa' });
    }
    if (isClosedStatus(eventoAntes.status)) {
      return res.status(409).json({ error: 'Este evento já foi encerrado. Não é possível iniciar um jogo nele.' });
    }

    const selectedGame = await queryOne(
      `SELECT brincadeiraId, nome, tipo, eventoId, empresaId
       FROM "brincadeira"
       WHERE LOWER("brincadeiraId") = LOWER(@gameId)
         AND LOWER(COALESCE(status, 'active')) <> 'archived'`,
      { gameId }
    );
    if (!selectedGame) {
      return res.status(404).json({ error: 'Jogo não encontrado' });
    }
    if (String(selectedGame.empresaId).toLowerCase() !== String(eventoAntes.empresaId).toLowerCase()) {
      return res.status(403).json({ error: 'Acesso negado: jogo e evento pertencem a empresas diferentes' });
    }

    const directEventMatch = selectedGame.eventoId
      && String(selectedGame.eventoId).trim().toLowerCase() === String(eventoId).trim().toLowerCase();
    const linkedEvent = directEventMatch
      ? true
      : await queryOne(
        `SELECT eventoId FROM eventoBrincadeira
         WHERE LOWER(brincadeiraId) = LOWER(@gameId)
           AND LOWER(eventoId) = LOWER(@eventoId)`,
        { gameId, eventoId }
      );
    if (!directEventMatch && !linkedEvent) {
      return res.status(400).json({ error: 'Jogo não pertence ao evento selecionado' });
    }

    if (TIPOS_PULYNBALL.includes(selectedGame.tipo) && !isMaster(req) && !(await bombaJogo.empresaTemPlanoPulynBall(eventoAntes.empresaId))) {
      return res.status(403).json({ error: 'Este jogo é exclusivo do plano PulynBall.' });
    }

    // O jogo só começa se o evento tiver o mínimo de pontoVerificacao online para ele (confere antes de mexer em qualquer dado)
    const requirement = await checkGameStartRequirements(eventoId, selectedGame);
    if (!requirement.ok) {
      console.warn(`⛔ [INICIAR-JOGO] ${requirement.message}`);
      return res.status(409).json({ error: requirement.message, requirement });
    }

    const gameType = selectedGame.tipo === TREASURE_GAME_TYPE
      ? TREASURE_GAME_TYPE
      : selectedGame.tipo === MONSTER_GAME_TYPE ? MONSTER_GAME_TYPE
        : selectedGame.tipo === bombaJogo.BOMBA_GAME_TYPE ? bombaJogo.BOMBA_GAME_TYPE
          : selectedGame.tipo === refemJogo.REFEM_GAME_TYPE ? refemJogo.REFEM_GAME_TYPE : 'zone_conquest';
    // O modo (equipe/individual) é um dado persistido em brincadeiras.type,
    // escolhido pelo admin ao criar o jogo (AdminGameForm). Nunca inferir
    // isso do nome do jogo (texto livre) ou aceitar cegamente o que o
    // cliente mandou em zoneConquestMode — isso já causou domínios sendo
    // renderizados como se fossem do modo errado.
    const zoneMode = gameType === 'zone_conquest'
      ? (selectedGame.tipo === 'individual' ? 'individual' : 'team')
      : null;
    let treasureStart = null;
    // Caça ao Tesouro: quantos checkpoints usar (vazio = todos). Confere antes de mexer em qualquer jogo.
    const treasureQuantidade = gameType === TREASURE_GAME_TYPE
      ? await validarQuantidadeCheckpoints(eventoId, selectedGame.brincadeiraId, req.body.quantidadeCheckpoints)
      : null;
    let monsterStart = null;
    let zoneConquestStart = null;
    if (gameType !== bombaJogo.BOMBA_GAME_TYPE) await bombaJogo.pararJogo(eventoId);
    if (gameType !== refemJogo.REFEM_GAME_TYPE) await refemJogo.pararJogo(eventoId);
    
    if (gameType === TREASURE_GAME_TYPE) {
      console.log(`🎮 [INICIAR-JOGO] Entrando em branch TREASURE`);
      treasureStart = await startTreasureGame(eventoId, selectedGame.brincadeiraId, { quantidade: treasureQuantidade, checkpointFinalId: String(req.body.checkpointFinalId || '').trim() || null });
      await stopMonsterGame(eventoId);
      await stopZoneConquestGame(eventoId);
      console.log(`   ✓ Caça ao Tesouro iniciado com checkpoint alvo aleatório`);
    } else if (gameType === MONSTER_GAME_TYPE) {
      console.log(`🎮 [INICIAR-JOGO] Entrando em branch MONSTER`);
      monsterStart = await startMonsterGame(eventoId, selectedGame.brincadeiraId);
      await stopTreasureGame(eventoId);
      await stopZoneConquestGame(eventoId);
      console.log(`   ✓ Caça ao Monstro iniciado com checkpoint especial`);
    } else if (gameType === ZONE_CONQUEST_GAME_TYPE) {
      console.log(`🎮 [INICIAR-JOGO] Entrando em branch ZONE_CONQUEST`);
      zoneConquestStart = await startZoneConquestGame(eventoId, selectedGame.brincadeiraId);
      await stopTreasureGame(eventoId);
      await stopMonsterGame(eventoId);
      console.log(`   ✓ Zona Conquest iniciado`);
    } else if (gameType === refemJogo.REFEM_GAME_TYPE) {
      console.log(`🎮 [INICIAR-JOGO] Entrando em branch REFÉM (Resgate do Refém)`);
      await refemJogo.iniciarJogo(eventoId, selectedGame.brincadeiraId);
      await stopTreasureGame(eventoId);
      await stopMonsterGame(eventoId);
      await stopZoneConquestGame(eventoId);
      console.log(`   ✓ Resgate do Refém iniciado (round 1 aguardando)`);
    } else if (gameType === bombaJogo.BOMBA_GAME_TYPE) {
      console.log(`🎮 [INICIAR-JOGO] Entrando em branch BOMBA (Conquistar e Destruir)`);
      await bombaJogo.iniciarJogo(eventoId, selectedGame.brincadeiraId);
      await stopTreasureGame(eventoId);
      await stopMonsterGame(eventoId);
      await stopZoneConquestGame(eventoId);
      console.log(`   ✓ Conquistar e Destruir iniciado (round 1 aguardando)`);
    } else {
      console.log(`🎮 [INICIAR-JOGO] Entrando em branch STOP_ALL (tipo desconhecido: ${gameType})`);
      await stopTreasureGame(eventoId);
      await stopMonsterGame(eventoId);
      await stopZoneConquestGame(eventoId);
    }

    // Fecha qualquer game_session anterior presa como 'active' neste evento.
    // Sem isso, uma sessão fantasma de um teste anterior (nunca finalizado)
    // pode ficar com a duração já estourada, e checkExpiredGames acabaria
    // encerrando o evento inteiro pouco depois deste jogo novo começar.
    await query(
      `UPDATE sessaoJogo SET status = 'finished', finalizadoEm = CURRENT_TIMESTAMP
       WHERE LOWER(eventoId) = LOWER(@eventoId) AND status = 'active'`,
      { eventoId }
    );

    // 🆕 CRIAR NOVO REGISTRO DE SESSÃO NO BANCO
    await query(
      `INSERT INTO sessaoJogo (id, eventoId, brincadeiraId, tipoJogo, modo, status, iniciadoEm, criadoEm, atualizadoEm)
       VALUES (@sessionId, @eventoId, @gameId, @gameType, @mode, @status, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      {
        sessionId,
        eventoId,
        gameId,
        gameType,
        mode: zoneMode,
        status: 'active'
      }
    );
    console.log(`   ✓ Sessão de jogo registrada no banco: ${sessionId}`);

    // 🆕 Atualizar variável global de sessão atual
    currentSessionId = sessionId;
    currentSessionGameType = gameType;
    // As rotas de leitura gravam a partida em leitura.sessaoId lendo global.currentSessionId
    global.currentSessionId = sessionId;
    console.log(`   🔐 [SESSÃO] Variável global setada: currentSessionId=${currentSessionId}, gameType=${currentSessionGameType}`);

    // Cada novo início começa sem domínio visual da partida anterior.
    await query(`
      UPDATE pontoVerificacao SET
        territorioDonoTimeId = NULL,
        territorioDonosCriancaId = NULL,
        territorioTravadoAte = NULL,
        territorioCooldownAte = NULL,
        ultimoConquistadoEm = NULL
      WHERE LOWER(eventoId) = LOWER(@eventoId)
        AND LOWER(COALESCE(proposito, 'game')) = 'game'
    `, { eventoId });
    console.log(`   ✓ Territórios do evento limpos para uma nova partida`);
    
    
    // ✨ NOVO: Para Zone Conquest, inicializar estados de checkpoint e zona
    if (gameType === 'zone_conquest') {
      try {
        const {
          initializeCheckpointStates,
          initializeZoneStates,
        } = require('./utils/zoneConquestStateManager');
        
        const evento = await queryOne(
          `SELECT empresaId FROM evento WHERE LOWER("eventoId") = LOWER(@eventoId)`,
          { eventoId }
        );
        
        if (evento) {
          // 🔧 Criar partida em zone_conquest_team_partidas
          if (zoneMode === 'team') {
            // Fecha qualquer partida TEAM anterior presa como 'active' (mesmo
            // problema que existia no modo individual: sem isso, cada novo
            // início empilha mais uma linha 'active' e nenhuma é finalizada).
            // Em try/catch: uma falha aqui não pode impedir a criação da
            // partida nova abaixo — foi exatamente isso que aconteceu com o
            // bug do "column finalizadoEm does not exist", que abortava a
            // criação inteira da partida TEAM silenciosamente.
            try {
              await stopZoneConquestTeam(eventoId);
            } catch (err) {
              console.warn(`   ⚠️ Erro ao fechar partida TEAM anterior: ${err.message}`);
            }

            // Times sem nenhuma criança ativa não entram no rodízio de turnos
            // (senão o jogo pode começar travado numa equipe vazia, e
            // zone_conquest_team_tempos também precisa ter uma linha por
            // time pra pontuação/turno funcionarem). Em try/catch e SEM
            // bloquear a criação da partida abaixo: uma falha só aqui (como o
            // "ORDER BY must appear in SELECT DISTINCT" que já aconteceu)
            // não pode voltar a impedir o INSERT da partida TEAM em si.
            let teamsWithChildren = [];
            try {
              teamsWithChildren = await allQuery(
                `SELECT DISTINCT t.timeId, t.criadoEm
                 FROM "time" t
                 INNER JOIN crianca c ON c.timeId = t.timeId
                 WHERE LOWER(t.eventoId) = LOWER(@eventoId) AND c.status = 'active'
                 ORDER BY t.criadoEm ASC`,
                { eventoId }
              );
            } catch (err) {
              console.warn(`   ⚠️ Erro ao buscar equipes com participantes: ${err.message}`);
            }
            const firstTeamId = teamsWithChildren[0]?.timeId || null;

            const partidaId = require('uuid').v4();
            await query(
              `INSERT INTO zonaConquistaPartidaTime (id, eventoId, empresaId, brincadeiraId, status, numeroRonda, timeAtualId, iniciadoEm, criadoEm, atualizadoEm)
               VALUES (@id, @eventoId, @empresaId, @brincadeiraId, 'active', 1, @currentTeamId, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
              {
                id: partidaId,
                eventoId,
                empresaId: evento.empresaId,
                brincadeiraId: gameId,
                currentTeamId: firstTeamId,
              }
            );
            console.log(`   ✓ Partida TEAM criada: ${partidaId}`);

            try {
              for (const time of teamsWithChildren) {
                await query(
                  `INSERT INTO zonaConquistaTempoTime (id, partidaId, empresaId, eventoId, timeId, status, zonasDominadas, checkpointsLidos, pontosTotais, iniciadoEm)
                   VALUES (@id, @partidaId, @empresaId, @eventoId, @timeId, 'active', 0, 0, 0, CURRENT_TIMESTAMP)`,
                  {
                    id: require('uuid').v4(),
                    partidaId,
                    empresaId: evento.empresaId,
                    eventoId,
                    timeId: time.timeId,
                  }
                );
              }
              console.log(`   ✓ ${teamsWithChildren.length} time(s) inicializados em zone_conquest_team_tempos`);
            } catch (err) {
              console.warn(`   ⚠️ Erro ao inicializar zone_conquest_team_tempos: ${err.message}`);
            }
          } else if (zoneMode === 'individual') {
            // 🆕 Inicializar Zone Conquest INDIVIDUAL com participant states
            console.log(`   🎯 [INICIAR-JOGO] Inicializando modo INDIVIDUAL...`);
            try {
              const indivResult = await startZoneConquestIndividual(eventoId, gameId);
              console.log(`   ✓ Zone Conquest INDIVIDUAL iniciado:`, indivResult);
              console.log(`   ✓ Participants states inicializados para modo INDIVIDUAL`);
            } catch (indivErr) {
              console.error(`   ❌ [INICIAR-JOGO] Erro ao inicializar INDIVIDUAL:`, indivErr);
              console.warn(`   ⚠️ Erro ao inicializar participants states: ${indivErr.message}`);
            }
          }
          
          console.log(`   ✓ Zone Conquest iniciado (Modo: ${zoneMode})`);
        }
      } catch (err) {
        console.warn(`   ⚠️ Erro ao inicializar Zone Conquest: ${err.message}`);
      }
    }
    
    // ✅ IMPORTANTE: Atualizar o banco de dados
    console.log(`📝 [INICIAR-JOGO] Atualizando evento no banco de dados...`);
    // O status do evento não é mexido aqui: iniciar um jogo só garante que o
    // evento (se ainda agendado) passe a ativo; parar o jogo nunca o desativa.
    const updateResult = await query(
      `UPDATE "evento" SET
        brincadeiraAtivaId = @gameId,
        tipoJogoAtivo = @gameType
       WHERE LOWER("eventoId") = LOWER(@eventoId)`,
      { eventoId, gameId, gameType }
    );
    console.log(`   Atualização executada`);
    if (!Number(updateResult?.rowsAffected?.[0] || 0)) {
      console.error(`❌ [INICIAR-JOGO] ⚠️ FALHA NA ATUALIZAÇÃO! Nenhuma linha do evento foi atualizada`);
      return res.status(500).json({ error: 'Falha ao registrar o jogo ativo do evento' });
    }
    await ensureEventActive(eventoId);

    console.log(`✅ [INICIAR-JOGO] Banco de dados atualizado com SUCESSO!`);
    
    // ✅ Atualizar variável em memória também
    gameStatus = {
      isRunning: true,
      gameId,
      gameName: selectedGame.nome || gameName,
      gameType,
      eventoId,
      startedAt: new Date().toISOString(),
    };
    
    // Atualizar o tipo do jogo para o Arduino
    currentGameType = gameType;
    currentMode = 'game';
    await persistEventMode(eventoId, 'game', gameType, {
      gameId,
      gameName: selectedGame.nome || gameName,
      startedAt: gameStatus.startedAt,
    });
    console.log(`🎯 [INICIAR-JOGO] Modo alterado para: game (${gameType})`);
    
    console.log(`🎮 [INICIAR-JOGO] Jogo iniciado com sucesso!`);
    
    // O evento é a sala de sincronização. Nunca publicar estado de jogo para
    // clientes de outras empresas/eventos.
    console.log(`📡 [INICIAR-JOGO] Enviando broadcast apenas para o evento ${eventoId}...`);
    const gameStartedPayload = {
      gameId,
      gameName: selectedGame.nome || gameName,
      gameType,
      eventoId,
      startedAt: gameStatus.startedAt,
      treasure: treasureStart ? {
        startingTeamId: treasureStart.startingTeamId,
        startingTeamName: treasureStart.startingTeamName,
        turnTeamId: treasureStart.turnTeamId,
        turnTeamName: treasureStart.turnTeamName,
        turnAvailableAt: treasureStart.turnAvailableAt,
        turnRemainingSeconds: treasureStart.turnRemainingSeconds,
        turnWaitSeconds: treasureStart.turnWaitSeconds,
        initialWait: treasureStart.initialWait,
        targetCheckpointId: treasureStart.targetCheckpointId,
      } : null,
      monster: monsterStart ? {
        monsterHp: monsterStart.monsterHp,
        monsterMaxHp: monsterStart.monsterMaxHp,
        monsterSpecialCheckpoint: monsterStart.monsterSpecialCheckpoint,
        monsters: monsterStart.monsters || monsterStart.progress || [],
        progress: monsterStart.progress || monsterStart.monsters || [],
      } : null,
    };
    global.broadcastToEvent(eventoId, {
      type: 'GAME_STARTED',
      payload: {
        ...gameStartedPayload,
        sessionId: sessionId,
      },
    });
    
    // ✨ NOVO: Enviar evento para resetar leituras no frontend
    global.broadcastToEvent(eventoId, {
      type: 'READINGS_CLEARED',
      payload: { 
        eventoId,
        timestamp: new Date().toISOString(),
        message: 'Leituras de checkpoints foram resetadas. Novo jogo iniciado!'
      }
    });
    
    // ✨ NOVO: Mudar modo do checkpoint para 'game' via WebSocket
    console.log(`📡 [INICIAR-JOGO] Enviando comando: CHECKPOINT_MODE_CHANGED para modo 'game'`);
    global.broadcastToEvent(eventoId, {
      type: 'CHECKPOINT_MODE_CHANGED',
      payload: { 
        mode: 'game',
        gameType: gameType,
        brincadeiraId: gameId,
        timestamp: new Date().toISOString(),
        eventoId
      }
    });
    
    console.log(`✅ [INICIAR-JOGO] Processo finalizado com sucesso!\n`);
    
    const eventoDepois = await queryOne(
      `SELECT eventoId, status FROM evento WHERE LOWER("eventoId") = LOWER(@eventoId)`,
      { eventoId }
    );
    res.json({
      ok: true,
      sessionId: sessionId,
      status: gameStatus,
      verification: {
        statusAntes: eventoAntes?.status,
        statusDepois: eventoDepois?.status,
        updated: true
      }
    });
  } catch (err) {
    console.error('❌ [INICIAR-JOGO] Erro ao iniciar jogo:', err.message);
    console.error('   Stack:', err.stack);
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// Lógica compartilhada de "parar jogo": usada tanto pelo endpoint HTTP
// quanto pela varredura automática que finaliza a brincadeira sozinha
// quando o tempo (brincadeiras.duration) expira (ver checkExpiredGames).
async function stopGameForEvento(eventoId) {
    console.log(`\n⛔ [PARAR-JOGO] Iniciando processo...`);
    console.log(`   Evento ID: ${eventoId}`);

    // ✅ IMPORTANTE: Verificar status ANTES de atualizar
    console.log(`📋 [PARAR-JOGO] Verificando status atual do evento...`);
    const eventoAntes = await queryOne(
      `SELECT eventoId, empresaId, status FROM "evento" WHERE "eventoId" = @eventoId`,
      { eventoId }
    );
    console.log(`   Status ANTES: ${eventoAntes?.status || 'NÃO ENCONTRADO'}`);

    if (!eventoAntes) {
      console.error(`❌ [PARAR-JOGO] Evento NÃO ENCONTRADO no banco de dados!`);
      const error = new Error('Evento não encontrado');
      error.statusCode = 404;
      throw error;
    }

    // Avisa o telão JÁ, antes do trabalho demorado abaixo (bônus, partidas, domínios, sessões). Sem isso ele ficava vendo o jogo
    // se desmontar aos poucos (o mapa aparecia) e só trocava para o resultado no fim de tudo.
    if (typeof global.broadcastToEvent === 'function') {
      global.broadcastToEvent(eventoId, { type: 'GAME_STOPPING', payload: { eventoId } });
    }

    // Parar com Caça ao Tesouro/Monstro em andamento: se já existe uma equipe
    // vencedora (a mais rápida / a primeira a derrotar o monstro), ela leva o
    // bônus antes de a partida ser encerrada. Uma falha aqui não impede a parada.
    let premio = null;
    try {
      const premioTesouro = await awardTreasureBonusOnStop(eventoId);
      const premioMonstro = await awardMonsterBonusOnStop(eventoId);
      premio = [premioTesouro, premioMonstro].find((item) => item?.awarded) || null;
    } catch (bonusError) {
      console.error('❌ [PARAR-JOGO] Erro ao pagar bônus da equipe vencedora:', bonusError.message);
    }

    await stopTreasureGame(eventoId);
    await stopMonsterGame(eventoId);
    await stopZoneConquestGame(eventoId);
    await bombaJogo.pararJogo(eventoId);
    await refemJogo.pararJogo(eventoId);

    // Finalizar encerra o domínio atual, mas preserva pontuação e histórico.
    await query(`
      UPDATE pontoVerificacao SET
        territorioDonoTimeId = NULL,
        territorioTravadoAte = NULL,
        territorioCooldownAte = NULL,
        ultimoConquistadoEm = NULL
      WHERE eventoId = @eventoId
        AND LOWER(COALESCE(proposito, 'game')) = 'game'
    `, { eventoId });
    console.log(`   ✓ Domínios dos checkpoints encerrados`);
    
    // 🆕 ATUALIZAR STATUS DA SESSÃO PARA 'finished'
    await query(
      `UPDATE sessaoJogo 
       SET status = 'finished', finalizadoEm = GETDATE()
       WHERE LOWER(eventoId) = LOWER(@eventoId) AND status = 'active'`,
      { eventoId }
    );
    console.log(`   ✓ Sessões de jogo finalizadas`);
    
    // Guardar os ids das partidas de equipe que ainda estão ativas ANTES de
    // finalizá-las: stopZoneConquestTeam já marca status='finished', e o
    // clearPartidaStates logo abaixo precisa desses ids para limpar os states.
    const activeTeamPartidas = await allQuery(
      `SELECT id FROM zonaConquistaPartidaTime
       WHERE LOWER(eventoId) = LOWER(@eventoId) AND status = 'active'`,
      { eventoId }
    );

    // 🆕 Também finalizar as partidas de zone_conquest (equipe e individual)
    try {
      await stopZoneConquestTeam(eventoId);
      console.log(`   ✓ Partida de equipe de Zone Conquest finalizada (se havia alguma ativa)`);
    } catch (err) {
      console.warn(`   ⚠️ Erro ao finalizar partida de equipe de Zone Conquest: ${err.message}`);
    }

    // stopZoneConquestIndividual finaliza a partida individual ativa, os
    // participant_states e limpa territorioDonosCriancaId dos pontoVerificacao.
    // Faltava essa chamada aqui: a partida individual nunca era marcada como
    // 'finished' ao parar o jogo, só ficava "esquecida" como active para
    // sempre (a próxima partida individual criada nunca fechava a anterior).
    try {
      await stopZoneConquestIndividual(eventoId);
      console.log(`   ✓ Partida individual de Zone Conquest finalizada (se havia alguma ativa)`);
    } catch (err) {
      console.warn(`   ⚠️ Erro ao finalizar partida individual de Zone Conquest: ${err.message}`);
    }

    // 🆕 Limpar variável global de sessão
    currentSessionId = null;
    currentSessionGameType = null;
    global.currentSessionId = null;
    
    // ✨ NOVO: Para Zone Conquest, limpar os states da partida
    if (gameStatus.gameType === 'zone_conquest') {
      try {
        const { clearPartidaStates } = require('./utils/zoneConquestStateManager');

        // Limpar states das partidas que estavam ativas antes de serem
        // finalizadas acima (activeTeamPartidas foi capturado antes do
        // stopZoneConquestTeam mudar o status para 'finished').
        for (const partida of activeTeamPartidas) {
          await clearPartidaStates(partida.id, eventoId);
        }

        if (activeTeamPartidas.length > 0) {
          console.log(`   ✓ ${activeTeamPartidas.length} partida(s) de Zone Conquest limpas`);
        }
      } catch (err) {
        console.warn(`   ⚠️ Erro ao limpar Zone Conquest states: ${err.message}`);
      }
    }
    
    // Parar o jogo não muda o status do evento (ciclo de vida: agendado/ativo/
    // encerrado); só o encerramento do evento o fecha. Ver utils/eventLifecycle.js
    const eventoDepois = await queryOne(
      `SELECT eventoId, status FROM evento WHERE "eventoId" = @eventoId`,
      { eventoId }
    );
    console.log(`✅ [PARAR-JOGO] Jogo parado. Status do evento (inalterado): ${eventoDepois?.status || 'NÃO ENCONTRADO'}`);
    
    // ✅ Atualizar variável em memória também
    gameStatus = {
      isRunning: false,
      gameId: null,
      gameName: null,
      gameType: 'none',
      eventoId: null,
      startedAt: null,
    };
    
    currentGameType = 'none';
    // ✨ NOVO: Atualizar modo para 'idle'
    currentMode = 'idle';
    await persistEventMode(eventoId, 'idle', 'none', {
      stoppedAt: new Date().toISOString(),
    });
    console.log(`🎯 [PARAR-JOGO] Modo alterado para: idle`);
    
    console.log(`⛔ [PARAR-JOGO] Jogo parado com sucesso!`);
    
    console.log(`📡 [PARAR-JOGO] Enviando broadcast apenas para o evento ${eventoId}...`);
    const gameStoppedPayload = {
      eventoId,
      stoppedAt: new Date().toISOString(),
    };
    global.broadcastToEvent(eventoId, {
      type: 'GAME_STOPPED',
      payload: gameStoppedPayload,
    });
    
    // ✨ NOVO: Mudar modo do checkpoint para 'idle' via WebSocket
    console.log(`📡 [PARAR-JOGO] Enviando comando: CHECKPOINT_MODE_CHANGED para modo 'idle'`);
    global.broadcastToEvent(eventoId, {
      type: 'CHECKPOINT_MODE_CHANGED',
      payload: { 
        mode: 'idle',
        timestamp: new Date().toISOString(),
        eventoId
      }
    });
    
    console.log(`✅ [PARAR-JOGO] Processo finalizado com sucesso!\n`);

    return {
      ok: true,
      status: gameStatus,
      // Equipe que ganhou o bônus ao parar o jogo (Caça ao Tesouro / Monstro), para o recreacionista ver quem levou
      bonus: premio ? { teamName: premio.teamName, pointsPerMember: premio.pointsPerMember, membersAwarded: premio.membersAwarded } : null,
      verification: {
        statusAntes: eventoAntes?.status,
        statusDepois: eventoDepois?.status,
        stopped: true
      }
    };
}

// Permite que o encerramento do evento (manual ou automático) pare o jogo em andamento.
global.stopGameForEvento = stopGameForEvento;

app.post('/api/debug/stop-game', verifyToken, requireRole('admin', 'game_master', 'master'), async (req, res) => {
  try {
    const { eventoId } = req.body;

    if (!eventoId) {
      return res.status(400).json({ error: 'eventoId é obrigatório' });
    }

    const evento = await queryOne(
      `SELECT eventoId, empresaId FROM evento WHERE "eventoId" = @eventoId`,
      { eventoId }
    );
    if (!evento) {
      return res.status(404).json({ error: 'Evento não encontrado' });
    }
    if (!isMaster(req) && evento.empresaId !== req.user.empresaId) {
      return res.status(403).json({ error: 'Acesso negado: evento não pertence à sua empresa' });
    }

    const result = await stopGameForEvento(eventoId);
    res.json(result);
  } catch (err) {
    console.error('❌ [PARAR-JOGO] Erro ao parar jogo:', err.message);
    console.error('   Stack:', err.stack);
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// Varredura periódica que finaliza sozinha a brincadeira quando o tempo
// configurado (brincadeiras.duration, em minutos) se esgota. Antes disso,
// o fim do jogo dependia só de um timer no navegador do recreacionista
// (GameMasterDashboard) chamando /api/debug/stop-game — se a aba fosse
// fechada, atualizada ou perdesse a conexão antes do timer zerar, o jogo
// ficava 'active' no banco para sempre.
async function checkExpiredGames() {
  try {
    // Considera só a sessão 'active' mais recente de cada evento — uma sessão
    // fantasma mais antiga (nunca finalizada) não pode derrubar o jogo atual.
    const activeSessions = await allQuery(`
      SELECT gs.eventoId, gs.iniciadoEm, b.duracao
      FROM sessaoJogo gs
      INNER JOIN "brincadeira" b ON b."brincadeiraId" = gs.brincadeiraId
      WHERE gs.status = 'active'
        AND b.duracao IS NOT NULL
        AND b.duracao > 0
        AND NOT EXISTS (
          SELECT 1 FROM sessaoJogo gs2
          WHERE gs2.eventoId = gs.eventoId
            AND gs2.status = 'active'
            AND gs2.iniciadoEm > gs.iniciadoEm
        )
    `);

    const now = Date.now();
    for (const session of activeSessions) {
      const startedAt = new Date(session.iniciadoEm).getTime();
      const durationMs = Number(session.duration) * 60 * 1000;
      if (!Number.isFinite(startedAt) || !Number.isFinite(durationMs) || durationMs <= 0) continue;
      if (now - startedAt < durationMs) continue;

      console.log(`⏱️ [TIMER] Tempo esgotado para o evento ${session.eventoId}, finalizando a brincadeira automaticamente...`);
      try {
        await stopGameForEvento(session.eventoId);
      } catch (err) {
        console.error(`❌ [TIMER] Erro ao finalizar automaticamente o evento ${session.eventoId}:`, err.message);
      }
    }
  } catch (err) {
    console.error('❌ [TIMER] Erro ao verificar brincadeiras com tempo esgotado:', err.message);
  }
}

// DISABLED: Timer check incompatible with Supabase schema (brincadeira doesn't have duration column)
// const expiredGamesInterval = setInterval(checkExpiredGames, 15000);

// Zone Conquest TEAM não tem fila: qualquer equipe pode ler qualquer
// checkpoint disponível a qualquer momento. Mas um checkpoint dominado deve
// voltar a ficar livre (sem equipe dominando) sozinho depois de
// TEAM_CHECKPOINT_RESET_MS sem nenhuma leitura — isso precisa de uma
// varredura ativa, não só reagir na próxima leitura, porque o telão deve
// mostrar o checkpoint livre mesmo que ninguém escaneie nada depois.
async function checkStaleTeamCheckpoints() {
  try {
    const cutoff = new Date(Date.now() - TEAM_CHECKPOINT_RESET_MS);
    const staleCheckpoints = await allQuery(
      `SELECT c."checkpointId", c."eventoId"
       FROM "pontoVerificacao" c
       WHERE c."territorioDonoTimeId" IS NOT NULL
         AND c."ultimoConquistadoEm" IS NOT NULL
         AND c."ultimoConquistadoEm" < @cutoff
         AND EXISTS (
           SELECT 1 FROM zonaConquistaPartidaTime p
           LEFT JOIN brincadeira b ON LOWER(b.brincadeiraId) = LOWER(p.brincadeiraId)
           WHERE LOWER(p.eventoId) = LOWER(c."eventoId") AND p.status = 'active'
             AND COALESCE(b.tipo, '') <> 'zone_domination'
         )`,
      { cutoff }
    );

    const eventosAfetados = new Set();
    for (const checkpoint of staleCheckpoints) {
      await query(
        `UPDATE "pontoVerificacao" SET
           "territorioDonoTimeId" = NULL,
           "territorioDonosCriancaId" = NULL
         WHERE "checkpointId" = @id`,
        { id: checkpoint.checkpointId }
      );
      eventosAfetados.add(checkpoint.eventoId);
      console.log(`   🔓 [ZONE-TEAM] Checkpoint ${checkpoint.checkpointId} liberado após 1m30s sem leituras`);
    }

    for (const eventoId of eventosAfetados) {
      global.broadcastToEvent(eventoId, {
        type: 'TERRITORY_RESET',
        payload: { eventoId, timestamp: new Date().toISOString() },
      });
    }
  } catch (err) {
    console.error('❌ [ZONE-TEAM] Erro ao liberar checkpoints inativos:', err.message);
  }
}

const staleTeamCheckpointsInterval = setInterval(checkStaleTeamCheckpoints, 10000);

// Início e encerramento automáticos dos eventos, pela data/hora e duração
// cadastradas (só eventos com autoInicio/autoFim ligados). Ver utils/eventLifecycle.js
// Iniciada em startServer(), depois que o schema (colunas autoInicio/autoFim) existe.
let eventLifecycleInterval = null;
let braceletReleaseInterval = null;

// DEBUG: Reset territory lock de um checkpoint
app.post('/api/debug/reset-territory/:checkpointId', verifyToken, requireRole('admin', 'game_master', 'master'), async (req, res) => {
  try {
    const { checkpointId } = req.params;
    const checkpoint = await queryOne(
      'SELECT checkpointId, empresaId, proposito FROM pontoVerificacao WHERE checkpointId = @checkpointId',
      { checkpointId }
    );
    if (!checkpoint) {
      return res.status(404).json({ error: 'Checkpoint não encontrado' });
    }
    if (String(checkpoint.proposito || 'game').toLowerCase() === 'reception') {
      return res.status(409).json({ error: 'O checkpoint da recepção não possui território de jogo' });
    }

    await query(
      `UPDATE pontoVerificacao SET
        territorioTravadoAte = NULL,
        territorioCooldownAte = NULL,
        territorioDonoTimeId = NULL
       WHERE checkpointId = @checkpointId`,
      { checkpointId }
    );
    console.log(`✅ Territory lock resetado para checkpoint: ${checkpointId}`);
    res.json({ ok: true, message: 'Territory lock resetado' });
  } catch (err) {
    console.error('❌ Erro ao resetar territory:', err);
    res.status(500).json({ error: err.message });
  }
});

// DEBUG: Reset ALL territories
app.post('/api/debug/reset-all-territories', verifyToken, requireRole('admin', 'master'), async (req, res) => {
  try {
    const territoryScope = isMaster(req)
      ? " WHERE LOWER(COALESCE(proposito, 'game')) = 'game'"
      : " WHERE empresaId = @empresaId AND LOWER(COALESCE(proposito, 'game')) = 'game'";
    await query(
      `UPDATE pontoVerificacao SET
        territorioTravadoAte = NULL,
        territorioCooldownAte = NULL,
        territorioDonoTimeId = NULL${territoryScope ? territoryScope : ''}`,
      isMaster(req) ? {} : { empresaId: req.user.empresaId }
    );
    console.log(`✅ Todos os territory locks foram resetados`);
    res.json({ ok: true, message: 'Todos os territory locks resetados' });
  } catch (err) {
    console.error('❌ Erro ao resetar territories:', err);
    res.status(500).json({ error: err.message });
  }
});

// ✨ NOVO: Reset pontos de um evento
app.post('/api/debug/reset-scores/:eventoId', verifyToken, requireRole('admin', 'game_master', 'master'), async (req, res) => {
  try {
    const { eventoId } = req.params;
    const evento = await queryOne(
      'SELECT eventoId, empresaId FROM "evento" WHERE LOWER("eventoId") = LOWER(@eventoId)',
      { eventoId }
    );
    if (!evento) {
      return res.status(404).json({ error: 'Evento não encontrado' });
    }
    if (!isMaster(req) && String(evento.empresaId).toLowerCase() !== String(req.user.empresaId).toLowerCase()) {
      return res.status(403).json({ error: 'Acesso negado: evento não pertence à sua empresa' });
    }
    
    console.log(`🔄 Resetando pontos do evento ${eventoId}...`);
    
    // 1. Resetar scores das crianças
    await query(
      `UPDATE crianca SET pontos = 0 WHERE eventoId = @eventoId`,
      { eventoId }
    );
    console.log(`   ✓ Scores das crianças resetados`);
    
    // 2. Resetar pontos dos times
    await query(
      `UPDATE "time" SET pontos = 0 WHERE eventoId = @eventoId`,
      { eventoId }
    );
    console.log(`   ✓ Pontos dos times resetados`);
    
    // 3. Limpar histórico de leituras (opcional)
    await query(
      `DELETE FROM leitura
       WHERE checkpointId IN (
         SELECT checkpointId FROM pontoVerificacao
         WHERE eventoId = @eventoId
           AND LOWER(COALESCE(proposito, 'game')) = 'game'
       )`,
      { eventoId }
    );
    console.log(`   ✓ Histórico de leituras deletado`);

    // 3b. Resetar somente a partida mais recente não encerrada. Partidas
    // anteriores são histórico e não podem ser reabertas pelo reset.
    const latestMonsterGame = await queryOne(`
      SELECT TOP 1 id
      FROM monsterCacaPartida
      WHERE LOWER(eventoId) = LOWER(@eventoId)
        AND status <> 'finished'
      ORDER BY iniciadoEm DESC`, { eventoId });
    if (latestMonsterGame?.id) {
      await query(
        `DELETE FROM monsterCacaLeitura WHERE partidaId = @partidaId`,
        { partidaId: latestMonsterGame.id }
      );
      await query(
        `UPDATE monsterCacaEstadoTime SET
           vida = vidaMaxima,
           status = 'active',
           derrotadoEm = NULL,
           vitoriaEm = NULL,
           versao = versao + 1
         WHERE partidaId = @partidaId`,
        { partidaId: latestMonsterGame.id }
      );
      await query(
        `UPDATE monsterCacaPartida SET
           vida = vidaMaxima,
           status = 'active',
           timeVencedorId = NULL,
           finalizadoEm = NULL,
           versao = versao + 1
         WHERE id = @partidaId`,
        { partidaId: latestMonsterGame.id }
      );
      console.log(`   ✓ Monstros por equipe resetados na partida atual`);
    } else {
      console.log(`   ✓ Nenhuma partida de monstro atual para resetar`);
    }

    // 4. Limpar histórico de pontuações (opcional)
    await query(
      `DELETE FROM pontuacao WHERE eventoId = @eventoId`,
      { eventoId }
    );
    console.log(`   ✓ Histórico de pontuações deletado`);
    
    // 5. Resetar territories
    await query(
      `UPDATE pontoVerificacao SET 
        territorioTravadoAte = NULL,
        territorioCooldownAte = NULL,
        territorioDonoTimeId = NULL
       WHERE eventoId = @eventoId
         AND LOWER(COALESCE(proposito, 'game')) = 'game'`,
      { eventoId }
    );
    console.log(`   ✓ Territories resetados`);
    
    console.log(`✅ Pontos do evento ${eventoId} foram resetados com sucesso!\n`);
    
    res.json({ 
      ok: true, 
      message: 'Pontos resetados com sucesso!',
      summary: {
        'Scores das crianças': 'Zerados ✓',
        'Pontos dos times': 'Zerados ✓',
        'Histórico de leituras': 'Deletado ✓',
        'Histórico de pontuações': 'Deletado ✓',
        'Territories': 'Resetados ✓'
      }
    });
  } catch (err) {
    console.error('❌ Erro ao resetar pontos:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// DEBUG: Get current checkpoint mode
let currentMode = 'idle';
let currentGameType = 'none';
let currentSessionId = null;
let currentSessionGameType = null;

// Permite que o processamento NFC encerre o estado global quando a última etapa termina.
global.finishTreasureGameState = (eventoId, finishedAt = new Date().toISOString()) => {
  if (gameStatus.eventoId
    && String(gameStatus.eventoId).trim().toLowerCase() !== String(eventoId).trim().toLowerCase()) return;

  gameStatus = {
    isRunning: false,
    gameId: null,
    gameName: null,
    gameType: 'none',
    eventoId: null,
    startedAt: null,
  };
  currentGameType = 'none';
  currentMode = 'idle';
  query(
    `UPDATE evento SET brincadeiraAtivaId = NULL, tipoJogoAtivo = 'none'
     WHERE LOWER("eventoId") = LOWER(@eventoId)`,
    { eventoId }
  ).catch((error) => {
    console.error('❌ Erro ao limpar jogo ativo do evento após conclusão do tesouro:', error.message);
  });
  persistEventMode(eventoId, 'idle', 'none', { stoppedAt: finishedAt }).catch((error) => {
    console.error('❌ Erro ao persistir encerramento do evento:', error.message);
  });

  const payload = { eventoId, stoppedAt: finishedAt, automatic: true };
  global.broadcastToEvent(eventoId, { type: 'GAME_STOPPED', payload });
  global.broadcastToEvent(eventoId, {
    type: 'CHECKPOINT_MODE_CHANGED',
    payload: { mode: 'idle', gameType: 'none', eventoId, timestamp: finishedAt },
  });
};

global.finishMonsterGameState = (eventoId, finishedAt = new Date().toISOString()) => {
  const isGlobalEvent = !gameStatus.eventoId
    || String(gameStatus.eventoId).trim().toLowerCase() === String(eventoId).trim().toLowerCase();

  // O estado em memória é legado e global; nunca limpe o estado de outro
  // evento quando dois buffets/eventos estiverem operando no mesmo processo.
  if (isGlobalEvent) {
    gameStatus = {
      isRunning: false,
      gameId: null,
      gameName: null,
      gameType: 'none',
      eventoId: null,
      startedAt: null,
    };
    currentGameType = 'none';
    currentMode = 'idle';
  }
  query(
    `UPDATE evento SET brincadeiraAtivaId = NULL, tipoJogoAtivo = 'none'
     WHERE LOWER("eventoId") = LOWER(@eventoId)`,
    { eventoId }
  ).catch((error) => {
    console.error('❌ Erro ao limpar jogo ativo do evento após derrota do monstro:', error.message);
  });
  persistEventMode(eventoId, 'idle', 'none', { stoppedAt: finishedAt }).catch((error) => {
    console.error('❌ Erro ao persistir encerramento do Caça ao Monstro:', error.message);
  });

  const payload = { eventoId, stoppedAt: finishedAt, automatic: true };
  global.broadcastToEvent(eventoId, { type: 'GAME_STOPPED', payload });
  global.broadcastToEvent(eventoId, {
    type: 'CHECKPOINT_MODE_CHANGED',
    payload: { mode: 'idle', gameType: 'none', eventoId, timestamp: finishedAt },
  });
};

app.get('/api/debug/checkpoint-mode', async (req, res) => {
  try {
    const checkpointId = req.query.checkpointId;
    if (checkpointId) {
      const checkpoint = await queryOne(
        'SELECT eventoId FROM pontoVerificacao WHERE checkpointId = @checkpointId',
        { checkpointId }
      );
      // Teste de LED/som pedido pelo admin (utils/comandosCheckpoint.js): a placa executa e o servidor o esquece.
      const comando = comandosCheckpoint.retirar(checkpointId);
      if (checkpoint?.eventoId) {
        const eventState = await getGameState(checkpoint.eventoId);
        if (eventState) {
          return res.json({
            mode: eventState.modo,
            gameType: eventState.tipoJogo,
            eventoId: eventState.eventoId,
            updatedAt: eventState.atualizadoEm,
            ...(comando ? { comando } : {}),
          });
        }
      }
      if (comando) return res.json({ mode: currentMode, gameType: currentGameType, comando });
    }

    res.json({ mode: currentMode, gameType: currentGameType });
  } catch (err) {
    console.error('❌ Erro ao consultar modo do checkpoint:', err);
    res.status(500).json({ error: 'Não foi possível consultar o modo do checkpoint' });
  }
});

// DEBUG: Set checkpoint mode
app.post('/api/debug/checkpoint-mode', verifyToken, requireRole('admin', 'game_master', 'master', 'reception'), async (req, res) => {
  const { mode, eventoId } = req.body;
  const validModes = ['idle', 'checkin', 'bracelets', 'participants', 'game'];
  
  if (!validModes.includes(mode)) {
    return res.status(400).json({ error: `Mode deve ser um de: ${validModes.join(', ')}` });
  }

  if (eventoId) {
    const evento = await queryOne(
      'SELECT eventoId, empresaId FROM "evento" WHERE LOWER("eventoId") = LOWER(@eventoId)',
      { eventoId }
    );
    if (!evento) return res.status(404).json({ error: 'Evento não encontrado' });
    if (!isMaster(req) && String(evento.empresaId).toLowerCase() !== String(req.user.empresaId).toLowerCase()) {
      return res.status(403).json({ error: 'Acesso negado: evento não pertence à sua empresa' });
    }
  }
  
  currentMode = mode;
  if (mode !== 'game') currentGameType = 'none';
  if (eventoId) {
    await persistEventMode(eventoId, currentMode, currentGameType);
  }
  console.log(`🎯 Modo do checkpoint alterado para: ${mode} ${eventoId ? `(evento: ${eventoId})` : '(global)'}`);
  
  // ✨ NOVO: Broadcast apenas para o evento se especificado, senão global
  const broadcastData = {
    type: 'CHECKPOINT_MODE_CHANGED',
    payload: { mode, timestamp: new Date().toISOString(), eventoId }
  };
  
  if (eventoId) {
    global.broadcastToEvent(eventoId, broadcastData);
  } else {
    global.broadcast(broadcastData);
  }
  
  res.json({ ok: true, mode: currentMode });
});

// DEBUG: Fix bracelet statuses (converter "desvinculada" para "disponivel")
app.post('/api/debug/fix-bracelet-status', verifyToken, requireRole('master'), async (req, res) => {
  try {
    console.log(`🔧 Corrigindo status de pulseiras...`);
    
    // Atualizar todas as pulseiras com status inválido para "disponível"
    const result = await query(
      `UPDATE pulseira 
       SET status = 'disponivel' 
       WHERE status NOT IN ('disponivel', 'em_uso', 'perdida', 'bloqueada')`
    );
    
    console.log(`✅ Pulseiras corrigidas`);
    res.json({ ok: true, message: 'Status de pulseiras corrigidos' });
  } catch (err) {
    console.error('❌ Erro ao corrigir status:', err);
    res.status(500).json({ error: err.message });
  }
});

// DEBUG: List all bracelet statuses
app.get('/api/debug/bracelet-statuses', verifyToken, requireRole('admin', 'reception', 'game_master', 'master'), async (req, res) => {
  try {
    const result = await allQuery(`
      SELECT DISTINCT status, COUNT(*) as total 
      FROM pulseira 
      GROUP BY status
    `);
    
    console.log(`📊 Statuses de pulseiras:`, result);
    res.json(result);
  } catch (err) {
    console.error('❌ Erro ao listar statuses:', err);
    res.status(500).json({ error: err.message });
  }
});

// DEBUG: Reset ALL bracelet statuses to "disponível"
app.post('/api/debug/reset-all-bracelets', verifyToken, requireRole('master'), async (req, res) => {
  try {
    console.log(`🔄 Resetando todas as pulseiras para 'disponível'...`);
    
    // 1. Limpar vinculação de crianças com pulseiras
    await query(`UPDATE pulseira SET status = 'disponivel', criancaId = NULL`);
    
    console.log(`✅ Todas as pulseiras resetadas`);
    res.json({ ok: true, message: 'Todas as pulseiras resetadas para disponível' });
  } catch (err) {
    console.error('❌ Erro ao resetar:', err);
    res.status(500).json({ error: err.message });
  }
});

// ✨ NOVO: Deletar pontoVerificacao sem empresaId
app.post('/api/debug/delete-pontoVerificacao-without-empresa', verifyToken, requireRole('master'), async (req, res) => {
  try {
    console.log(`🗑️  Deletando checkpoints sem empresaId...`);
    
    // 1. Listar pontoVerificacao sem empresaId
    const orphanedCheckpoints = await allQuery(`
      SELECT checkpointId, nome, eventoId, empresaId
      FROM pontoVerificacao
      WHERE empresaId IS NULL
      ORDER BY nome
    `);
    
    console.log(`   Encontrados ${orphanedCheckpoints.length} checkpoints sem empresaId:`);
    orphanedCheckpoints.forEach(cp => {
      console.log(`   - ${cp.nome} (id: ${cp.checkpointId}, eventoId: ${cp.eventoId})`);
    });
    
    if (orphanedCheckpoints.length === 0) {
      return res.json({ 
        ok: true, 
        message: 'Nenhum checkpoint sem empresaId encontrado',
        deleted: 0,
        pontoVerificacao: []
      });
    }
    
    // 2. Deletar leituras associadas
    console.log(`   • Deletando leituras dos checkpoints...`);
    await query(`
      DELETE FROM leitura 
      WHERE checkpointId IN (
        SELECT checkpointId FROM pontoVerificacao WHERE empresaId IS NULL
      )
    `);
    console.log(`   ✓ Leituras deletadas`);
    
    // 3. Deletar pontuações associadas
    console.log(`   • Deletando pontuações dos checkpoints...`);
    await query(`
      DELETE FROM pontuacao 
      WHERE checkpointId IN (
        SELECT checkpointId FROM pontoVerificacao WHERE empresaId IS NULL
      )
    `);
    console.log(`   ✓ Pontuações deletadas`);
    
    // 4. Deletar os pontoVerificacao
    console.log(`   • Deletando checkpoints...`);
    const result = await query(`
      DELETE FROM pontoVerificacao 
      WHERE empresaId IS NULL
    `);
    console.log(`   ✓ Checkpoints deletados`);
    
    console.log(`✅ ${orphanedCheckpoints.length} checkpoints foram deletados com sucesso!\n`);
    
    res.json({ 
      ok: true, 
      message: `${orphanedCheckpoints.length} checkpoints sem empresaId foram deletados com sucesso!`,
      deleted: orphanedCheckpoints.length,
      pontoVerificacao: orphanedCheckpoints.map(cp => ({
        id: cp.checkpointId,
        name: cp.nome,
        eventoId: cp.eventoId,
        status: 'DELETADO ✓'
      }))
    });
    
  } catch (err) {
    console.error('❌ Erro ao deletar checkpoints:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ✨ NOVO: Listar pontoVerificacao sem empresaId
app.get('/api/debug/list-pontoVerificacao-without-empresa', verifyToken, requireRole('master'), async (req, res) => {
  try {
    console.log(`📋 Listando checkpoints sem empresaId...`);
    
    const orphanedCheckpoints = await allQuery(`
      SELECT checkpointId, nome, eventoId, empresaId, status, criadoEm
      FROM pontoVerificacao
      WHERE empresaId IS NULL
      ORDER BY nome
    `);
    
    console.log(`   Encontrados ${orphanedCheckpoints.length} checkpoints`);
    
    res.json({ 
      total: orphanedCheckpoints.length,
      pontoVerificacao: orphanedCheckpoints
    });
    
  } catch (err) {
    console.error('❌ Erro ao listar checkpoints:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ✨ NOVO: Limpar todas as crianças, pulseiras e resetar pontoVerificacao
app.post('/api/debug/clear-all-children', verifyToken, requireRole('master'), async (req, res) => {
  try {
    console.log(`🗑️  Iniciando limpeza de crianças, pulseiras e checkpoints...`);
    
    // 1. Desassociar todas as pulseiras das crianças
    console.log(`   • Resetando pulseiras...`);
    await query(`UPDATE pulseira SET status = 'disponivel', criancaId = NULL`);
    
    // 2. Deletar todas as crianças
    console.log(`   • Deletando crianças...`);
    await query(`DELETE FROM crianca`);
    
    // 3. Resetar times (zerar pontos)
    console.log(`   • Resetando times...`);
    await query(`UPDATE "time" SET pontos = 0`);
    
    // 4. Resetar pontoVerificacao (limpar territories, lock, cooldown, scores)
    console.log(`   • Resetando checkpoints...`);
    await query(`
      UPDATE pontoVerificacao SET 
        territorioDonoTimeId = NULL,
        territorioTravadoAte = NULL,
        territorioCooldownAte = NULL,
        status = 'offline'
    `);
    
    console.log(`✅ Limpeza concluída com sucesso!`);
    res.json({ 
      ok: true, 
      message: 'Crianças, pulseiras e checkpoints limpas com sucesso',
      summary: {
        'Crianças': 'Todas deletadas ✓',
        'Pulseiras': 'Todas resetadas para disponível ✓',
        'Times': 'Pontos zerados ✓',
        'Checkpoints': 'Territories e locks resetados ✓'
      }
    });
  } catch (err) {
    console.error('❌ Erro ao limpar:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// DEBUG: Assign all bracelets to children (status = 'em_uso')
app.post('/api/debug/assign-all-bracelets', verifyToken, requireRole('master'), async (req, res) => {
  try {
    console.log(`🔗 Vinculando todas as pulseiras com crianças...`);
    
    // Get all pulseiras and crianças ordered
    const pulseiras = await allQuery(`SELECT codigo = ROW_NUMBER() OVER (ORDER BY codigo), codigo FROM pulseira ORDER BY codigo`);
    const criancas = await allQuery(`SELECT criancaId, nome, codigoPulseira FROM crianca ORDER BY criancaId`);
    
    if (pulseiras.length === 0 || criancas.length === 0) {
      return res.status(400).json({ error: 'Pulseiras ou crianças não encontradas' });
    }
    
    // Simple approach: update pulseiras with em_uso status
    await query(`
      UPDATE pulseira 
      SET status = 'em_uso'
      WHERE codigo IN (
        SELECT TOP ${Math.min(pulseiras.length, criancas.length)} codigo 
        FROM pulseira 
        ORDER BY codigo
      )
    `);
    
    // Update criancas with codigoPulseira
    let idx = 0;
    for (const crianca of criancas) {
      if (idx < pulseiras.length) {
        const pulseira = pulseiras[idx];
        await query(
          `UPDATE crianca SET codigoPulseira = @codigo WHERE "eventoId" = @id`,
          { codigo: pulseira.codigo, id: crianca.criancaId }
        );
        idx++;
      }
    }
    
    console.log(`✅ ${idx} pulseiras vinculadas`);
    res.json({ ok: true, message: `${idx} pulseiras vinculadas com sucesso`, total: idx });
  } catch (err) {
    console.error('❌ Erro ao vincular:', err);
    res.status(500).json({ error: err.message });
  }
});

// ==================== ROTAS ====================
// Autenticação
app.use('/api/auth', authRoutes);

// Autoatendimento do totem
app.use('/api/kiosk', kioskRoutes);

// Consulta de pontuação do totem infantil
app.use('/api/score-kiosk', scoreKioskRoutes);

// Evento operacional selecionado pela recepção
app.use('/api/event-control', eventControlRoutes);

// Clientes
app.use('/api/clientes', clientRoutes);

// Eventos
app.use('/api/eventos', eventRoutes);
app.use('/api/company-map', companyMapRoutes);
app.use('/api/debug', gameSelectionRoutes);   // "Sem jogos": tira a seleção do jogo
app.use('/api/telao', telaoRoutes);   // link do telão (admin)
app.use('/api/uhf', uhfRoutes);   // leitores UHF (UR4) e mapa de calor

// Brincadeiras
app.use('/api/brincadeiras', brincadeirasRoutes);

// Times
app.use('/api/times', timesRoutes);

// Crianças
app.use('/api/criancas', criancasRoutes);

// Pulseiras
app.use('/api/pulseiras/recebimento', pulseirasRecebimentoRoutes);   // antes das rotas /:codigo de pulseiras
app.use('/api/pulseiras', pulseiraRoutes);

// Checkpoints
app.use('/api/pontoVerificacao/recebimento', checkpointsRecebimentoRoutes);   // antes das rotas /:id de checkpoints
app.use('/api/pontoVerificacao', checkpointsRoutes);

// Leituras
app.use('/api/leituras', leiturasRoutes);

// Analytics
app.use('/api/analytics', analyticsRoutes);
app.use('/api/reports', reportsRoutes);

// Checkpoints cadastrados pelo super admin e transferidos aos buffets (antes de /api/master para não ser engolida por ele)
app.use('/api/master/checkpoints', checkpointsMasterRoutes);
app.use('/api/master/pulseiras', pulseirasMasterRoutes);

// Master Dashboard
app.use('/api/master', masterRoutes);

// Settings
app.use('/api/configuracoes', settingsRoutes);

// Dados do próprio buffet (CNPJ)
app.use('/api/empresa', empresaRoutes);

// Ranking
app.use('/api/ranking', rankingRoutes);

// Logs
app.use('/api/logs', logsRoutes);

// Logins (Gerenciamento de Usuários)
app.use('/api/acessos', loginsRoutes);

// Caça ao Tesouro
app.use('/api/treasure', treasureRoutes);

// Caça ao Monstro
app.use('/api/monster', monsterRoutes);

app.use('/api/bomba', bombaRoutes);
app.use('/api/refem', refemRoutes);
app.use('/api/zonaDominio', zonaDominioRoutes);

// Zone Conquest
app.use('/api/zone-conquest', zoneConquestRoutes);

// QR Code
app.use('/api/qrcode', qrcodeRoutes);

// Vinculação Familiar (pais <-> crianças via QR Code)
app.use('/api/family', familyLinkingRoutes);

// Recursos do dashboard master
app.use('/api/planos', planosRoutes);
app.use('/api/monitoring', monitoringRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/parallel-games', parallelGamesRoutes);
app.use('/api/familias', familiasRoutes);
app.use('/api/sincronizacao', sincronizacaoRoutes);

// Imagem dos avatares montados pela criança (pulyn1-...). Vem antes dos arquivos estáticos: o que não for avatar
// montado segue adiante e os adventurer-*.svg prontos continuam saindo de public/avatars.
app.use('/avatars', avataresRoutes);

// Servir arquivos estáticos
app.use(express.static(path.join(__dirname, 'public')));

// Em uma instalação LAN, o próprio backend pode servir o build do frontend.
// Se o dist não existir, o servidor continua funcionando somente como API.
const frontendDistPath = path.resolve(__dirname, '../../front-pulyn/dist');
const frontendIndexPath = path.join(frontendDistPath, 'index.html');
if (fs.existsSync(frontendIndexPath)) {
  app.use(express.static(frontendDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    return res.sendFile(frontendIndexPath, (error) => {
      if (error) next(error);
    });
  });
}

// 404 Handler
app.use((req, res) => {
  res.status(404).json({ error: 'Rota não encontrada' });
});

// Error Handler
app.use((err, req, res, next) => {
  console.error('❌ Erro não tratado:', err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});

// Iniciar servidor
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

async function startServer() {
  try {
    // O schema familiar precisa existir antes de aceitar requisições.
    // Caso contrário, /api/familias/pending pode retornar 500 durante o deploy.
    await ensureFamilySchema();
    await ensureGameStateSchema();
    await ensureEventControlSchema();
    await ensureEventLifecycleSchema();
    await ensureEmpresaCnpjSchema();
    await ensureSettingsPerCompanySchema();
    await ensureLoginPapeisSchema();
    await ensureSessaoContaSchema();
    await ensureCodigoEmailSchema();
    await ensureCadastroFamiliaSchema();
    await ensureClienteUnidadeSchema();
    await ensureCacaTesouroSchema();
    await ensureBraceletHistorySchema();
    await ensurePerfilCriancaSchema();
    await ensureBombaSchema();
    await ensureRefemSchema();
    await ensureCodigoBuffetSchema();
    await ensureCheckpointTransferSchema();
    await ensureCheckpointIdNumericoSchema();   // a chave do checkpoint passa a ser o id numérico (migra uma vez)
    await ensurePulseiraPorEmpresaSchema();
    await ensureUhfSchema();
    refemJogo.iniciarRelogio();   // fim do tempo do round (Resgate do Refém)
    zonaDominioJogo.iniciarRelogio();   // encerra o jogo quando uma equipe vence (Zona - Domínio total)
    bombaJogo.iniciarRelogio();   // explosão da bomba e fim do tempo do round (Conquistar e Destruir)
    await ensureParallelGamesSchema();
    await ensureCheckpointPurposeSchema();
    await ensureCheckpointMapPositionSchema();
    await ensureMonsterHuntSchema();
    await ensureGameWinnerBonusesSchema();
    await ensureEventCheckpointHistorySchema();
    await ensurePulseiraTransferenciaSchema();
    await ensureAvatarSchema();
    await ensureCompanyMapSchema();
    await migrateExistingEventMapDataToCompanies();
    await ensureZoneConquestSchema();
    await ensureGameSessionsSchema();
    await addSessionIdToLeituras();
    await ensureZoneConquestIndividualSchema();
    await addTerritoryOwnerCriancaIdColumn();
    await addColorToParticipantStates();
    // Cada cliente recebe os jogos do plano dele (só cria o que falta)
    try {
      const criados = await garantirJogosDeTodasAsEmpresas();
      if (criados) console.log(`🎮 ${criados} jogo(s) do plano entregue(s) aos clientes`);
      const padronizados = await padronizarJogos();
      if (padronizados) console.log(`🎮 ${padronizados} jogo(s) com nome, descrição e regras padronizados`);
    } catch (err) {
      console.warn(`⚠️ Não foi possível entregar os jogos do plano: ${err.message}`);
    }
    // Início e encerramento automáticos dos eventos (autoInicio/autoFim): varredura a cada 15 s
    eventLifecycleInterval = startLifecycleScheduler({ stopGame: stopGameForEvento });
    // Checkpoint que fica online/offline pelo tempo também avisa as telas
    iniciarVigiaDeCheckpoints({ allQuery, statusEfetivo: statusEfetivoDoCheckpoint, avisar: global.avisarDados });
    console.log('✅ Schema de famílias, estado do jogo, mapa dos checkpoints, planta dos eventos, finalidade dos checkpoints, Caça ao Monstro, Zonas do Mapa, Zone Conquest (TEAM/INDIVIDUAL), Leituras, Territory Owner e Color verificados antes de iniciar o servidor.\n');
  } catch (err) {
    console.error('❌ Não foi possível preparar o schema de famílias. Servidor não iniciado:', err);
    clearInterval(interval);
    // clearInterval(offlineCheckInterval); // Desabilitado temporariamente
    process.exit(1);
  }

  server.listen(PORT, HOST, async () => {
  // Sincronização com a nuvem (só liga com SYNC_ENABLED=1 e SYNC_NUVEM_URL no .env).
  const sincronizador = obterSincronizador();
  if (sincronizador) sincronizador.iniciar();
  console.log(`
  ╔═══════════════════════════════════════╗
  ║   🚀 API Pulyn iniciada              ║
  ║   📍 Host: ${HOST}                    ║
  ║   📍 Porta: ${PORT}                   ║
  ║   🌐 http://localhost:${PORT}         ║
  ║   🖥️  LAN: http://IP_DO_SERVIDOR:${PORT} ║
  ║   📦 Frontend local: ${fs.existsSync(frontendIndexPath) ? 'ativo' : 'não encontrado'} ║
  ║   📚 Rotas configuradas:             ║
  ║      ✓ /api/auth                     ║
  ║      ✓ /api/clientes                 ║
  ║      ✓ /api/eventos                  ║
  ║      ✓ /api/brincadeiras             ║
  ║      ✓ /api/times                    ║
  ║      ✓ /api/criancas                 ║
  ║      ✓ /api/pulseiras                ║
  ║      ✓ /api/checkpoints              ║
  ║      ✓ /api/leituras                 ║
  ║      ✓ /api/analytics                ║
  ║      ✓ /api/master                   ║
  ║      ✓ /api/configuracoes                 ║
  ║      ✓ /api/ranking                  ║
  ║      ✓ /api/logs                     ║
  ║      ✓ /api/zone-conquest            ║
  ╚═══════════════════════════════════════╝
  `);
  
  if (DB_DRIVER !== 'postgres' && DB_DRIVER !== 'postgresql') {
    // ✨ Executar migrações legadas do SQL Server somente no driver SQL Server
    // Migrações PostgreSQL serão versionadas separadamente, sem T-SQL no startup.
    console.log('🔧 Verificando e executando migrações legadas do SQL Server...\n');

    // ✨ Executar migração 017 automaticamente no startup
  try {
    console.log('🔧 Verificando e executando migração 017...\n');
    
    // 1. TABELA pontuacoes
    try {
      await query('ALTER TABLE pontuacao DROP CONSTRAINT FK__pontuacoe__brinc__0E6E26BF');
    } catch (e) {}
    
    await query('ALTER TABLE pontuacao ALTER COLUMN brincadeiraId UNIQUEIDENTIFIER NULL');
    
    try {
      await query(`
        ALTER TABLE pontuacao
        ADD CONSTRAINT FK__pontuacoes_brincadeiras_nullable
        FOREIGN KEY (brincadeiraId) 
        REFERENCES brincadeira(id) 
        ON DELETE SET NULL
      `);
    } catch (e) {}
    
    // 2. TABELA leituras
    try {
      await query('ALTER TABLE leitura DROP CONSTRAINT FK__leituras__brinca__08B54D69');
    } catch (e) {}
    
    await query('ALTER TABLE leitura ALTER COLUMN brincadeiraId UNIQUEIDENTIFIER NULL');
    
    try {
      await query(`
        ALTER TABLE leitura
        ADD CONSTRAINT FK__leituras_brincadeiras_nullable
        FOREIGN KEY (brincadeiraId) 
        REFERENCES brincadeira(id) 
        ON DELETE SET NULL
      `);
    } catch (e) {}
    
    console.log('✅ Migração 017 concluída!\n');
  } catch (err) {
    console.error('⚠️  Erro na migração 017:', err.message, '\n');
  }

  // ✨ NOVO: Executar migração 018 automaticamente no startup
  try {
    console.log('🔧 Verificando e executando migração 018...\n');
    
    // Verificar se coluna já existe
    const checkColumn = await queryOne(`
      SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_NAME = 'pontoVerificacao' AND COLUMN_NAME = 'last_seen'
    `);
    
    if (!checkColumn) {
      console.log('  • Adicionando coluna last_seen em checkpoints...');
      await query(`
        ALTER TABLE pontoVerificacao
        ADD ultimoVisto DATETIME NULL DEFAULT GETDATE()
      `);
      console.log('✅ Coluna last_seen adicionada!\n');
    } else {
      console.log('⚠️  Coluna last_seen já existe!\n');
    }
  } catch (err) {
    console.error('⚠️  Erro na migração 018:', err.message, '\n');
  }

  // Migração 019: estado persistente do Caça ao Tesouro
  try {
    await query(`
      IF OBJECT_ID('dbo.cacaTesourPartidas', 'U') IS NULL
      BEGIN
        CREATE TABLE cacaTesourPartidas (
          id NVARCHAR(36) NOT NULL PRIMARY KEY,
          eventoId NVARCHAR(36) NOT NULL,
          brincadeiraId NVARCHAR(36) NOT NULL,
          status NVARCHAR(20) NOT NULL,
          numeroRonda INT NOT NULL,
          timeInicialId NVARCHAR(36) NULL,
          timeVezId NVARCHAR(36) NULL,
          vezDisponvelEm DATETIME2 NULL,
          checkpointAlvoId NVARCHAR(36) NULL,
          checkpointsCompletadosIds NVARCHAR(MAX) NULL,
          iniciadoEm DATETIME2 NOT NULL,
          rondaIniciadaEm DATETIME2 NOT NULL,
          finalizadoEm DATETIME2 NULL
        )
      END
    `);

    await query(`
      IF OBJECT_ID('dbo.cacaTesourScans', 'U') IS NULL
      BEGIN
        CREATE TABLE cacaTesourScans (
          id NVARCHAR(36) NOT NULL PRIMARY KEY,
          partidaId NVARCHAR(36) NOT NULL,
          eventoId NVARCHAR(36) NOT NULL,
          brincadeiraId NVARCHAR(36) NOT NULL,
          numeroRonda INT NOT NULL,
          checkpointId NVARCHAR(36) NOT NULL,
          criancaId NVARCHAR(36) NOT NULL,
          timeId NVARCHAR(36) NOT NULL,
          uid NVARCHAR(100) NOT NULL,
          scanned_at DATETIME2 NOT NULL,
          CONSTRAINT UQ_caca_tesouro_scan_crianca UNIQUE (partidaId, numeroRonda, criancaId)
        )
      END
    `);
    console.log('✅ Migração 019 do Caça ao Tesouro concluída!\n');
  } catch (err) {
    console.error('⚠️ Erro na migração 019 do Caça ao Tesouro:', err.message, '\n');
  }

  // Migração 020: equipe sorteada para iniciar o Caça ao Tesouro
  try {
    const startingTeamColumn = await queryOne(`
      SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME = 'cacaTesourPartidas'
        AND COLUMN_NAME = 'timeInicialId'
    `);

    if (!startingTeamColumn) {
      await query(`
        ALTER TABLE cacaTesourPartida
        ADD timeInicialId NVARCHAR(36) NULL
      `);
      console.log('✅ Coluna timeInicialId adicionada na migração 020!\n');
    } else {
      console.log('⚠️ Coluna timeInicialId já existe!\n');
    }
  } catch (err) {
    console.error('⚠️ Erro na migração 020 do Caça ao Tesouro:', err.message, '\n');
  }

  // Migração 021: turnos alternados e intervalo entre equipes
  try {
    const turnTeamColumn = await queryOne(`
      SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME = 'cacaTesourPartidas'
        AND COLUMN_NAME = 'timeVezId'
    `);
    const turnAvailableColumn = await queryOne(`
      SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME = 'cacaTesourPartidas'
        AND COLUMN_NAME = 'vezDisponvelEm'
    `);

    if (!turnTeamColumn) {
      await query(`
        ALTER TABLE cacaTesourPartida
        ADD timeVezId NVARCHAR(36) NULL
      `);
    }
    if (!turnAvailableColumn) {
      await query(`
        ALTER TABLE cacaTesourPartida
        ADD vezDisponvelEm DATETIME2 NULL
      `);
    }

    console.log('✅ Migração 021 de turnos do Caça ao Tesouro concluída!\n');
  } catch (err) {
    console.error('⚠️ Erro na migração 021 do Caça ao Tesouro:', err.message, '\n');
  }

  // Migração 022: cronômetros individuais das equipes
  try {
    await query(`
      IF OBJECT_ID('dbo.cacaTesourTempos', 'U') IS NULL
      BEGIN
        CREATE TABLE cacaTesourTempos (
          id NVARCHAR(36) NOT NULL PRIMARY KEY,
          partidaId NVARCHAR(36) NOT NULL,
          eventoId NVARCHAR(36) NOT NULL,
          timeId NVARCHAR(36) NOT NULL,
          iniciadoEm DATETIME2 NULL,
          concluidoEm DATETIME2 NULL,
          msDecorridos BIGINT NULL,
          CONSTRAINT UQ_caca_tesouro_tempo_equipe UNIQUE (partidaId, timeId)
        )
      END
    `);
    console.log('✅ Migração 022 dos cronômetros do Caça ao Tesouro concluída!\n');
  } catch (err) {
    console.error('⚠️ Erro na migração 022 do Caça ao Tesouro:', err.message, '\n');
  }

  } else {
    console.log('ℹ️ Migrações T-SQL do SQL Server ignoradas: DB_DRIVER=postgres.\n');
  }

  });
}

startServer().catch((err) => {
  console.error('❌ Falha fatal ao iniciar a API:', err);
  process.exit(1);
});

// O Render (e qualquer plataforma com deploy contínuo) manda SIGTERM no
// processo antigo antes de subir o novo. Sem isso, o pool de conexões com o
// Postgres/Supabase fica aberto até o processo morrer à força, e os dois
// processos (antigo + novo) disputam o mesmo limite de conexões do pooler
// em modo session — é isso que causa o "max clients reached in session mode".
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n🛑 Recebido ${signal}, encerrando servidor com segurança...`);

  clearInterval(interval);
  clearInterval(staleTeamCheckpointsInterval);
  clearInterval(eventLifecycleInterval);
  clearInterval(braceletReleaseInterval);
  wss.clients.forEach((cliente) => cliente.close(1001, 'Servidor reiniciando'));
  tempoRealDireto.fechar();

  server.close(() => {
    console.log('✅ Servidor HTTP encerrado');
  });

  try {
    await pararSincronizacao();
    await closeDB();
    console.log('✅ Conexões com o banco de dados encerradas');
  } catch (err) {
    console.error('❌ Erro ao encerrar conexões com o banco de dados:', err.message);
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = { app, server, wss };
