// migrations/mapa3d.js - Maquete 3D do buffet
//
// A imagem da maquete é do espaço físico do buffet, então mora em `empresa` (como a planta 2D).
// A posição de cada checkpoint sobre a maquete mora em `pontoVerificacao`, em % da imagem (0 a 100).
// As colunas são só de acréscimo (aceitam nulo): o que já existe continua funcionando sem a maquete.
const { query, DB_DRIVER } = require('../database');

async function ensureMapa3dSchema() {
  const isPostgres = DB_DRIVER === 'postgres' || DB_DRIVER === 'postgresql';
  if (!isPostgres) {
    console.warn('⚠️ Migração mapa3d: só implementada para PostgreSQL; adicione dadosMapa3d, nomeMapa3d e tipoMapa3d em empresa e mapa3dX/mapa3dY em pontoVerificacao manualmente.');
    return;
  }

  await query(`
    ALTER TABLE empresa
    ADD COLUMN IF NOT EXISTS dadosMapa3d text,
    ADD COLUMN IF NOT EXISTS nomeMapa3d varchar(255),
    ADD COLUMN IF NOT EXISTS tipoMapa3d varchar(100)
  `);
  await query(`
    ALTER TABLE pontoVerificacao
    ADD COLUMN IF NOT EXISTS mapa3dX double precision,
    ADD COLUMN IF NOT EXISTS mapa3dY double precision
  `);
}

module.exports = { ensureMapa3dSchema };
