// Ensaio da migração da tag UHF extra (migrations/022-uhf-epc-extra.sql) no banco do .env: roda dentro de uma
// transação e DESFAZ no final. Confere que a coluna e o índice são criados, que a tag extra repetida é recusada e que
// a migração pode rodar duas vezes. Nada fica gravado.
//   node debug/ensaio-epc-extra.js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function main() {
  const ssl = /^(1|true|require)$/i.test(String(process.env.DB_SSL || '')) ? { rejectUnauthorized: false } : undefined;
  const cliente = process.env.DATABASE_URL
    ? new Client({ connectionString: process.env.DATABASE_URL, ssl })
    : new Client({ ssl });   // PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD
  await cliente.connect();
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '022-uhf-epc-extra.sql'), 'utf8')
    .replace(/^\s*(BEGIN|COMMIT);\s*$/gim, '');
  try {
    await cliente.query('BEGIN');
    const antes = await cliente.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'pulseira' AND column_name = 'epcExtra'`);
    console.log(`coluna epcExtra antes: ${antes.rowCount ? 'já existe' : 'não existe'}`);
    await cliente.query(sql);
    await cliente.query(sql);   // idempotente
    const col = await cliente.query(`SELECT data_type, character_maximum_length FROM information_schema.columns WHERE table_name = 'pulseira' AND column_name = 'epcExtra'`);
    const idx = await cliente.query(`SELECT indexdef FROM pg_indexes WHERE tablename = 'pulseira' AND indexname = 'ux_pulseira_empresa_epcextra'`);
    console.log(`coluna depois: ${col.rows[0] ? `${col.rows[0].data_type}(${col.rows[0].character_maximum_length})` : 'NÃO CRIADA'}`);
    console.log(`índice: ${idx.rows[0] ? 'criado (único, só onde epcExtra não é nulo)' : 'NÃO CRIADO'}`);

    const duas = await cliente.query(`SELECT "empresaId", codigo FROM pulseira ORDER BY "empresaId", codigo LIMIT 2`);
    const mesmaEmpresa = duas.rows.length === 2 && duas.rows[0].empresaId === duas.rows[1].empresaId;
    if (mesmaEmpresa) {
      const [a, b] = duas.rows;
      await cliente.query(`UPDATE pulseira SET "epcExtra" = 'E28011700000000000AAAAA0' WHERE "empresaId" = $1 AND codigo = $2`, [a.empresaId, a.codigo]);
      await cliente.query('SAVEPOINT repetida');
      try {
        await cliente.query(`UPDATE pulseira SET "epcExtra" = 'E28011700000000000AAAAA0' WHERE "empresaId" = $1 AND codigo = $2`, [b.empresaId, b.codigo]);
        console.log('tag extra repetida: ACEITA (errado)');
      } catch (err) {
        console.log(`tag extra repetida na mesma empresa: recusada (${err.code})`);
        await cliente.query('ROLLBACK TO SAVEPOINT repetida');
      }
    } else {
      console.log('(sem duas pulseiras na mesma empresa para testar a repetição)');
    }
  } finally {
    await cliente.query('ROLLBACK');
    const depois = await cliente.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'pulseira' AND column_name = 'epcExtra'`);
    console.log(`desfeito: coluna epcExtra agora ${depois.rowCount ? 'existe' : 'não existe'} (igual a antes)`);
    await cliente.end();
  }
}

main().catch((err) => { console.error('ERRO no ensaio:', err.message); process.exit(1); });
