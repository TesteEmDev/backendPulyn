// routes/pulseirasMaster.js - pulseiras do estoque do master e o envio delas aos buffets
// Montada em /api/master/pulseiras. Só o master acessa. Regras: utils/pulseiraTransferencia.js
const express = require('express');
const router = express.Router();
const { query, allQuery, queryOne, withTransaction } = require('../database');
const { verifyToken, requireRole } = require('../utils/middleware');
const { STATUS, lerCodigos, listaDeParametros, registrarMovimento } = require('../utils/pulseiraTransferencia');

router.use(verifyToken, requireRole('master'));

const nomeDoMaster = (req) => req.user?.email || 'master';

// Estoque do master: o que está com ele e o que já enviou a um buffet e espera o aceite
router.get('/', async (req, res) => {
  try {
    const linhas = await allQuery(
      `SELECT p.codigo, p.statusTransferencia, p.empresaDestinoId, d.nome AS empresaDestinoNome, p.enviadoEm, p.criadoEm
       FROM pulseira p
       LEFT JOIN empresa d ON d.empresaId = p.empresaDestinoId
       WHERE p.empresaId = @master AND p.statusTransferencia IN (@estoque, @pendente)
       ORDER BY p.criadoEm DESC, p.codigo`,
      { master: req.user.empresaId, estoque: STATUS.ESTOQUE, pendente: STATUS.PENDENTE }
    );
    res.json(linhas);
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro ao listar:', err);
    res.status(500).json({ error: err.message });
  }
});

// Põe pulseiras no estoque (lidas no leitor ou digitadas). Aceita { codigos: [...] } ou { codigos: "a b c" }.
router.post('/', async (req, res) => {
  try {
    const lidos = lerCodigos(req.body?.codigos);
    if (lidos.erro) return res.status(400).json({ error: lidos.erro });
    if (lidos.codigos.length === 0) return res.status(400).json({ error: 'Informe ao menos uma pulseira' });

    const master = req.user.empresaId;
    const adicionadas = [];
    const jaNoEstoque = [];
    await withTransaction(async (tx) => {
      for (const codigo of lidos.codigos) {
        const existente = await tx.queryOne('SELECT codigo FROM pulseira WHERE empresaId = @master AND codigo = @codigo', { master, codigo });
        if (existente) { jaNoEstoque.push(codigo); continue; }
        await tx.query(
          `INSERT INTO pulseira (codigo, status, empresaId, statusTransferencia, criadoEm)
           VALUES (@codigo, 'disponivel', @master, @estoque, now())`,
          { codigo, master, estoque: STATUS.ESTOQUE }
        );
        await registrarMovimento(tx, { codigo, tipo: 'cadastrada', empresaOrigemId: master, porNome: nomeDoMaster(req) });
        adicionadas.push(codigo);
      }
    });

    // Aviso: o mesmo código já existe em algum buffet (o aceite avisa se for o do buffet de destino)
    let jaComBuffet = [];
    if (adicionadas.length > 0) {
      const { marcadores, params } = listaDeParametros(adicionadas);
      jaComBuffet = (await allQuery(
        `SELECT DISTINCT codigo FROM pulseira WHERE empresaId <> @master AND codigo IN (${marcadores})`,
        { master, ...params }
      )).map((linha) => linha.codigo);
    }

    res.status(201).json({ adicionadas, jaNoEstoque, invalidos: lidos.invalidos, jaComBuffet });
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro ao cadastrar:', err);
    res.status(500).json({ error: err.message });
  }
});

// Envia pulseiras do estoque a um buffet; elas ficam pendentes até o admin dele aceitar.
router.post('/enviar', async (req, res) => {
  try {
    const lidos = lerCodigos(req.body?.codigos);
    if (lidos.erro) return res.status(400).json({ error: lidos.erro });
    if (lidos.codigos.length === 0) return res.status(400).json({ error: 'Escolha ao menos uma pulseira' });

    const destino = String(req.body?.empresaId || '').trim();
    if (!destino) return res.status(400).json({ error: 'Informe o buffet (empresaId) de destino' });
    if (destino === req.user.empresaId) return res.status(400).json({ error: 'Escolha um buffet, não o master' });
    const empresa = await queryOne(
      `SELECT empresaId, nome FROM empresa WHERE empresaId = @destino AND LOWER(COALESCE(plano, '')) <> 'family'`,
      { destino }
    );
    if (!empresa) return res.status(404).json({ error: 'Buffet de destino não encontrado' });

    const master = req.user.empresaId;
    const { marcadores, params } = listaDeParametros(lidos.codigos);
    const enviadas = await withTransaction(async (tx) => {
      // A condição no WHERE evita enviar duas vezes se dois pedidos chegarem juntos
      const r = await tx.query(
        `UPDATE pulseira SET statusTransferencia = @pendente, empresaDestinoId = @destino, enviadoEm = now()
         WHERE empresaId = @master AND statusTransferencia = @estoque AND codigo IN (${marcadores})
         RETURNING codigo`,
        { master, destino, pendente: STATUS.PENDENTE, estoque: STATUS.ESTOQUE, ...params }
      );
      const codigos = (r.recordset || []).map((linha) => linha.codigo);
      for (const codigo of codigos) {
        await registrarMovimento(tx, { codigo, tipo: 'enviada', empresaOrigemId: master, empresaDestinoId: destino, porNome: nomeDoMaster(req) });
      }
      return codigos;
    });

    const ignoradas = lidos.codigos.filter((codigo) => !enviadas.includes(codigo));
    // O buffet de destino vê as pulseiras novas esperando o aceite
    if (enviadas.length > 0 && typeof global.avisarDados === 'function') global.avisarDados(['pulseiras'], [destino]);
    console.log(`📤 [MASTER-PULSEIRAS] ${enviadas.length} pulseira(s) enviada(s) para "${empresa.nome}"`);
    res.json({ enviadas, ignoradas, empresaNome: empresa.nome });
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro ao enviar:', err);
    res.status(500).json({ error: err.message });
  }
});

// Cancela o envio de pulseiras que o buffet ainda não aceitou: voltam ao estoque.
router.post('/cancelar-envio', async (req, res) => {
  try {
    const lidos = lerCodigos(req.body?.codigos);
    if (lidos.erro || lidos.codigos.length === 0) return res.status(400).json({ error: lidos.erro || 'Escolha ao menos uma pulseira' });
    const { marcadores, params } = listaDeParametros(lidos.codigos);
    const destinos = (await allQuery(
      `SELECT DISTINCT empresaDestinoId FROM pulseira WHERE empresaId = @master AND statusTransferencia = @pendente AND codigo IN (${marcadores})`,
      { master: req.user.empresaId, pendente: STATUS.PENDENTE, ...params }
    )).map((linha) => linha.empresaDestinoId).filter(Boolean);
    const r = await query(
      `UPDATE pulseira SET statusTransferencia = @estoque, empresaDestinoId = NULL, enviadoEm = NULL
       WHERE empresaId = @master AND statusTransferencia = @pendente AND codigo IN (${marcadores})
       RETURNING codigo`,
      { master: req.user.empresaId, estoque: STATUS.ESTOQUE, pendente: STATUS.PENDENTE, ...params }
    );
    if (destinos.length > 0 && typeof global.avisarDados === 'function') global.avisarDados(['pulseiras'], destinos);
    res.json({ canceladas: (r.recordset || []).map((linha) => linha.codigo) });
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro ao cancelar envio:', err);
    res.status(500).json({ error: err.message });
  }
});

// Tira do estoque pulseiras que ainda não foram enviadas (ex.: lida por engano).
router.post('/remover', async (req, res) => {
  try {
    const lidos = lerCodigos(req.body?.codigos);
    if (lidos.erro || lidos.codigos.length === 0) return res.status(400).json({ error: lidos.erro || 'Escolha ao menos uma pulseira' });
    const { marcadores, params } = listaDeParametros(lidos.codigos);
    const r = await query(
      `DELETE FROM pulseira WHERE empresaId = @master AND statusTransferencia = @estoque AND codigo IN (${marcadores}) RETURNING codigo`,
      { master: req.user.empresaId, estoque: STATUS.ESTOQUE, ...params }
    );
    res.json({ removidas: (r.recordset || []).map((linha) => linha.codigo) });
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro ao remover:', err);
    res.status(500).json({ error: err.message });
  }
});

// Apaga de vez pulseiras que já são de um buffet (ex.: cadastrada errada, ou código que não existe mais).
// Corpo: { itens: [{ empresaId, codigo }] }. A chave da pulseira é buffet + código, então o buffet vem junto.
// Pulseira em uso (ligada a uma criança) não é apagada: antes é preciso soltar a criança. O front pede a confirmação.
router.post('/excluir', async (req, res) => {
  try {
    const master = req.user.empresaId;
    const itens = Array.isArray(req.body?.itens) ? req.body.itens : [];
    if (itens.length === 0) return res.status(400).json({ error: 'Escolha ao menos uma pulseira' });
    if (itens.length > 1000) return res.status(400).json({ error: 'Máximo de 1000 pulseiras por vez' });

    const apagadas = [];
    const emUso = [];
    const naoEncontradas = [];
    const buffetsAfetados = new Set();
    await withTransaction(async (tx) => {
      for (const item of itens) {
        const empresaId = String(item?.empresaId || '').trim();
        const lidos = lerCodigos([item?.codigo]);
        const codigo = lidos.codigos?.[0];
        if (!empresaId || !codigo) { naoEncontradas.push(String(item?.codigo || '')); continue; }
        // Só o que já é do buffet: o estoque do master e os envios pendentes têm as suas próprias telas
        if (empresaId === master) { naoEncontradas.push(codigo); continue; }
        const pulseira = await tx.queryOne(
          'SELECT codigo, status, criancaId FROM pulseira WHERE empresaId = @empresaId AND codigo = @codigo AND statusTransferencia = @aceito',
          { empresaId, codigo, aceito: STATUS.ACEITO }
        );
        if (!pulseira) { naoEncontradas.push(codigo); continue; }
        if (pulseira.status === 'em_uso' || pulseira.criancaId) { emUso.push(codigo); continue; }
        await tx.query('DELETE FROM pulseira WHERE empresaId = @empresaId AND codigo = @codigo', { empresaId, codigo });
        apagadas.push(codigo);
        buffetsAfetados.add(empresaId);
      }
    });

    if (apagadas.length > 0) {
      console.log(`🗑️ [MASTER-PULSEIRAS] ${nomeDoMaster(req)} apagou ${apagadas.length} pulseira(s): ${apagadas.join(', ')}`);
      if (typeof global.avisarDados === 'function') global.avisarDados(['pulseiras'], [...buffetsAfetados]);
    }
    res.json({ apagadas, emUso, naoEncontradas });
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro ao apagar:', err);
    res.status(500).json({ error: err.message });
  }
});

// Totais de envios por buffet (a partir do histórico) e o que está com cada um agora
router.get('/resumo', async (req, res) => {
  try {
    const master = req.user.empresaId;
    const buffets = await allQuery(
      `SELECT e.empresaId, e.nome,
              COUNT(*) FILTER (WHERE m.tipo = 'enviada') AS enviadas,
              COUNT(*) FILTER (WHERE m.tipo = 'aceita') AS aceitas,
              COUNT(*) FILTER (WHERE m.tipo = 'recusada') AS recusadas,
              COUNT(*) FILTER (WHERE m.tipo = 'devolvida') AS devolvidas,
              (SELECT COUNT(*) FROM pulseira p WHERE p.empresaDestinoId = e.empresaId AND p.statusTransferencia = @pendente) AS pendentes,
              (SELECT COUNT(*) FROM pulseira p WHERE p.empresaId = e.empresaId AND p.recebidoDoMasterEm IS NOT NULL) AS "emPosse"
       FROM pulseiraMovimento m
       JOIN empresa e ON e.empresaId = CASE WHEN m.tipo = 'devolvida' THEN m.empresaOrigemId ELSE m.empresaDestinoId END
       WHERE m.tipo <> 'cadastrada'
       GROUP BY e.empresaId, e.nome
       ORDER BY e.nome`,
      { pendente: STATUS.PENDENTE }
    );
    const estoque = await queryOne(
      `SELECT COUNT(*) FILTER (WHERE statusTransferencia = @estoque) AS estoque,
              COUNT(*) FILTER (WHERE statusTransferencia = @pendente) AS pendentes
       FROM pulseira WHERE empresaId = @master`,
      { master, estoque: STATUS.ESTOQUE, pendente: STATUS.PENDENTE }
    );
    const numeros = (linha) => Object.fromEntries(Object.entries(linha).map(([chave, valor]) => [chave, typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : valor]));
    res.json({
      estoque: Number(estoque?.estoque || 0),
      pendentes: Number(estoque?.pendentes || 0),
      buffets: buffets.map(numeros),
    });
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro no resumo:', err);
    res.status(500).json({ error: err.message });
  }
});

const STATUS_DA_PULSEIRA = ['disponivel', 'em_uso', 'perdida', 'bloqueada'];

// Todas as pulseiras que já são dos buffets (as enviadas por aqui e as que o buffet cadastrou), para o master acompanhar.
// ?empresaId= ?q= (parte do código) ?status= ?limit= ?offset=
router.get('/nos-buffets', async (req, res) => {
  try {
    const params = { master: req.user.empresaId, aceito: STATUS.ACEITO };
    let onde = 'p.empresaId <> @master AND p.statusTransferencia = @aceito';
    if (req.query.empresaId) { onde += ' AND p.empresaId = @empresaId'; params.empresaId = String(req.query.empresaId); }
    if (req.query.status) {
      const status = String(req.query.status);
      if (!STATUS_DA_PULSEIRA.includes(status)) return res.status(400).json({ error: 'Situação inválida' });
      onde += ' AND p.status = @status';
      params.status = status;
    }
    const busca = String(req.query.q || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    if (busca) { onde += ' AND p.codigo LIKE @busca'; params.busca = `%${busca}%`; }

    const limite = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 500);
    const inicio = Math.max(Number.parseInt(req.query.offset, 10) || 0, 0);

    const total = await queryOne(`SELECT COUNT(*) AS total FROM pulseira p WHERE ${onde}`, params);
    const itens = await allQuery(
      `SELECT p.codigo, p.status, p.empresaId, e.nome AS buffetNome, c.nome AS criancaNome, p.criadoEm,
              (p.recebidoDoMasterEm IS NOT NULL) AS "doMaster"
       FROM pulseira p
       JOIN empresa e ON e.empresaId = p.empresaId
       LEFT JOIN crianca c ON c.criancaId = p.criancaId
       WHERE ${onde}
       ORDER BY e.nome, p.codigo
       LIMIT ${limite} OFFSET ${inicio}`,
      params
    );
    res.json({ total: Number(total?.total || 0), itens });
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro ao listar as pulseiras dos buffets:', err);
    res.status(500).json({ error: err.message });
  }
});

// Quantas pulseiras cada buffet tem e em que situação
router.get('/por-buffet', async (req, res) => {
  try {
    const linhas = await allQuery(
      `SELECT e.empresaId, e.nome,
              COUNT(*) AS total,
              COUNT(*) FILTER (WHERE p.status = 'disponivel') AS disponiveis,
              COUNT(*) FILTER (WHERE p.status = 'em_uso') AS "emUso",
              COUNT(*) FILTER (WHERE p.status = 'perdida') AS perdidas,
              COUNT(*) FILTER (WHERE p.status = 'bloqueada') AS bloqueadas,
              COUNT(*) FILTER (WHERE p.recebidoDoMasterEm IS NOT NULL) AS "daPulyn"
       FROM pulseira p
       JOIN empresa e ON e.empresaId = p.empresaId
       WHERE p.empresaId <> @master AND p.statusTransferencia = @aceito
       GROUP BY e.empresaId, e.nome
       ORDER BY e.nome`,
      { master: req.user.empresaId, aceito: STATUS.ACEITO }
    );
    res.json(linhas.map((linha) => Object.fromEntries(
      Object.entries(linha).map(([chave, valor]) => [chave, typeof valor === 'string' && /^\d+$/.test(valor) ? Number(valor) : valor])
    )));
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro ao somar por buffet:', err);
    res.status(500).json({ error: err.message });
  }
});

// Últimos passos (envios, aceites, recusas, devoluções)
router.get('/historico', async (req, res) => {
  try {
    const limite = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 500);
    res.json(await allQuery(
      `SELECT m.codigo, m.tipo, m.criadoEm, m.porNome,
              CASE WHEN m.tipo = 'devolvida' THEN o.nome ELSE d.nome END AS buffetNome
       FROM pulseiraMovimento m
       LEFT JOIN empresa o ON o.empresaId = m.empresaOrigemId
       LEFT JOIN empresa d ON d.empresaId = m.empresaDestinoId
       WHERE m.tipo <> 'cadastrada'
       ORDER BY m.criadoEm DESC
       LIMIT ${limite}`
    ));
  } catch (err) {
    console.error('❌ [MASTER-PULSEIRAS] Erro no histórico:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
