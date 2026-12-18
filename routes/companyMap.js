// routes/companyMap.js - Planta baixa e zonas do mapa, por buffet (empresa).
//
// A planta/zonas representam o espaço físico do buffet e não mudam de um
// evento para outro, por isso ficam ligadas à empresa, não ao evento. Só os
// pontoVerificacao (routes/pontoVerificacao.js) continuam por evento, já que cada
// festa pode ligar/posicionar pontoVerificacao diferentes.
const express = require('express');
const router = express.Router();
const { query, queryOne } = require('../database');
const { verifyToken, requireRole, isMaster } = require('../utils/middleware');
const { empresaDaFamilia } = require('../utils/empresaFamilia');
const { validarImagemMapa3d } = require('../utils/mapa3d');

// Família: a planta e as zonas são as do buffet das crianças vinculadas, não a da "empresa" da própria conta.
async function resolveEmpresaId(req) {
  if (isMaster(req) && req.query.empresaId) return String(req.query.empresaId);
  return empresaDaFamilia(req, { eventoId: req.query.eventoId });
}

router.get('/floor-plan', verifyToken, async (req, res) => {
  try {
    const empresaId = await resolveEmpresaId(req);
    const empresa = await queryOne(
      'SELECT empresaId, dadosPlanoPiso, nomePlanoPiso, tipoPlanoPiso FROM empresa WHERE empresaId = @id',
      { id: empresaId }
    );

    if (!empresa) {
      return res.status(404).json({ error: 'Empresa não encontrada' });
    }

    res.json({
      empresaId: empresa.empresaId,
      floorPlan: empresa.dadosPlanoPiso
        ? {
            dataUrl: empresa.dadosPlanoPiso,
            name: empresa.nomePlanoPiso,
            type: empresa.tipoPlanoPiso,
          }
        : null,
    });
  } catch (err) {
    console.error('❌ Erro ao carregar planta do buffet:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/floor-plan', verifyToken, requireRole('admin', 'master'), async (req, res) => {
  try {
    const { dataUrl, nome, type } = req.body || {};
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return res.status(400).json({ error: 'A planta deve ser enviada como uma imagem válida' });
    }
    if (dataUrl.length > 9 * 1024 * 1024) {
      return res.status(413).json({ error: 'A planta é muito grande. Reduza o tamanho da imagem e tente novamente.' });
    }

    const empresaId = await resolveEmpresaId(req);
    await query(
      `UPDATE empresa
       SET dadosPlanoPiso = @dataUrl,
           nomePlanoPiso = @nome,
           tipoPlanoPiso = @type
       WHERE empresaId = @id`,
      {
        dataUrl,
        nome: String(nome || 'planta-do-buffet').slice(0, 255),
        type: String(type || 'image/jpeg').slice(0, 100),
        id: empresaId,
      }
    );

    res.json({ success: true, empresaId });
  } catch (err) {
    console.error('❌ Erro ao salvar planta do buffet:', err);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/floor-plan', verifyToken, requireRole('admin', 'master'), async (req, res) => {
  try {
    const empresaId = await resolveEmpresaId(req);
    await query(
      `UPDATE empresa
       SET dadosPlanoPiso = NULL,
           nomePlanoPiso = NULL,
           tipoPlanoPiso = NULL
       WHERE empresaId = @id`,
      { id: empresaId }
    );
    res.json({ success: true, empresaId });
  } catch (err) {
    console.error('❌ Erro ao remover planta do buffet:', err);
    res.status(500).json({ error: err.message });
  }
});

// Maquete 3D do buffet: imagem única por empresa (a posição de cada checkpoint sobre ela fica em pontoVerificacao.mapa3dX/Y).
router.get('/map-3d', verifyToken, async (req, res) => {
  try {
    const empresaId = await resolveEmpresaId(req);
    const empresa = await queryOne(
      'SELECT empresaId, dadosMapa3d, nomeMapa3d, tipoMapa3d FROM empresa WHERE empresaId = @id',
      { id: empresaId }
    );
    if (!empresa) return res.status(404).json({ error: 'Empresa não encontrada' });

    res.json({
      empresaId: empresa.empresaId,
      mapa3d: empresa.dadosMapa3d
        ? { dataUrl: empresa.dadosMapa3d, name: empresa.nomeMapa3d, type: empresa.tipoMapa3d }
        : null,
    });
  } catch (err) {
    console.error('❌ Erro ao carregar maquete 3D do buffet:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/map-3d', verifyToken, requireRole('admin', 'master'), async (req, res) => {
  try {
    const { dataUrl, nome, type } = req.body || {};
    const erro = validarImagemMapa3d(dataUrl);
    if (erro) return res.status(erro.includes('grande') ? 413 : 400).json({ error: erro });

    const empresaId = await resolveEmpresaId(req);
    await query(
      `UPDATE empresa
       SET dadosMapa3d = @dataUrl,
           nomeMapa3d = @nome,
           tipoMapa3d = @type
       WHERE empresaId = @id`,
      {
        dataUrl,
        nome: String(nome || 'maquete-3d-do-buffet').slice(0, 255),
        type: String(type || 'image/webp').slice(0, 100),
        id: empresaId,
      }
    );
    res.json({ success: true, empresaId });
  } catch (err) {
    console.error('❌ Erro ao salvar maquete 3D do buffet:', err);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/map-3d', verifyToken, requireRole('admin', 'master'), async (req, res) => {
  try {
    const empresaId = await resolveEmpresaId(req);
    await query(
      `UPDATE empresa
       SET dadosMapa3d = NULL,
           nomeMapa3d = NULL,
           tipoMapa3d = NULL
       WHERE empresaId = @id`,
      { id: empresaId }
    );
    res.json({ success: true, empresaId });
  } catch (err) {
    console.error('❌ Erro ao remover maquete 3D do buffet:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/zones', verifyToken, async (req, res) => {
  try {
    const empresaId = await resolveEmpresaId(req);
    const empresa = await queryOne('SELECT dadosZonas FROM empresa WHERE empresaId = @id', { id: empresaId });

    if (!empresa || !empresa.dadosZonas) {
      return res.json([]);
    }

    try {
      res.json(JSON.parse(empresa.dadosZonas));
    } catch (e) {
      console.error('❌ Erro ao parsear zonas do buffet:', e);
      res.json([]);
    }
  } catch (err) {
    console.error('❌ Erro ao carregar zonas do buffet:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/zones', verifyToken, requireRole('admin', 'master'), async (req, res) => {
  try {
    const { zones } = req.body;
    if (!Array.isArray(zones)) {
      return res.status(400).json({ error: 'Zonas deve ser um array' });
    }

    const empresaId = await resolveEmpresaId(req);
    await query('UPDATE empresa SET dadosZonas = @dadosZonas WHERE empresaId = @id', {
      dadosZonas: JSON.stringify(zones),
      id: empresaId,
    });

    res.json({ success: true, zones });
  } catch (err) {
    console.error('❌ Erro ao salvar zonas do buffet:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
