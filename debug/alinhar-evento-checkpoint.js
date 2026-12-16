// debug/alinhar-evento-checkpoint.js - acerta no banco LOCAL o id das linhas de eventoCheckpoint que a nuvem também tem.
//
// Por quê: o evento foi encerrado na nuvem e no servidor do buffet ao mesmo tempo, e cada lado gravou a linha de cada
// checkpoint com um id aleatório diferente. O par (evento, checkpoint) é único, então a sincronização falha com
// "uq_evento_checkpoint" nos dois sentidos. Daqui para frente o id sai do par (utils/checkpointsDoEvento.js); este
// script junta o que já está duplicado, trocando o id local pelo id que a nuvem tem. Nada é apagado e a nuvem não é alterada.
//
// Sem confirmação, só mostra o plano. Para aplicar: APLICAR=YES (uma transação só no banco local; se algo falhar, nada muda).
// Variáveis: DATABASE_URL, SYNC_NUVEM_URL, SYNC_EMPRESA_ID (do .env), APLICAR=YES.
const pg = require('pg');

const urlLocal = process.env.DATABASE_URL;
const urlNuvem = process.env.SYNC_NUVEM_URL;
const empresaId = process.env.SYNC_EMPRESA_ID;
if (!urlLocal || !urlNuvem || !empresaId) throw new Error('Defina DATABASE_URL, SYNC_NUVEM_URL e SYNC_EMPRESA_ID (o .env do backend).');
const aplicar = process.env.APLICAR === 'YES';
const sslLocal = String(process.env.DB_SSL || 'true').toLowerCase() !== 'false';
const sslNuvem = String(process.env.SYNC_NUVEM_SSL || 'true').toLowerCase() !== 'false';

async function main() {
  const local = new pg.Client({ connectionString: urlLocal, ssl: sslLocal ? { rejectUnauthorized: false } : false });
  const nuvem = new pg.Client({ connectionString: urlNuvem, ssl: sslNuvem ? { rejectUnauthorized: false } : false });
  await local.connect();
  await nuvem.connect();
  try {
    await nuvem.query('SET default_transaction_read_only = on'); // na nuvem só se lê
    const sel = 'SELECT "id", "eventoId", "checkpointId" FROM "eventoCheckpoint" WHERE "empresaId" = $1';
    const doLocal = (await local.query(sel, [empresaId])).rows;
    const daNuvem = new Map((await nuvem.query(sel, [empresaId])).rows.map((l) => [`${l.eventoId}|${l.checkpointId}`, l.id]));
    const trocar = doLocal
      .map((l) => ({ de: l.id, para: daNuvem.get(`${l.eventoId}|${l.checkpointId}`), eventoId: l.eventoId, checkpointId: l.checkpointId }))
      .filter((l) => l.para && l.para !== l.de);

    console.log(`Linhas de eventoCheckpoint no local: ${doLocal.length}; na nuvem: ${daNuvem.size}.`);
    console.log(`Linhas do local com o mesmo (evento, checkpoint) da nuvem mas id diferente: ${trocar.length}`);
    trocar.slice(0, 30).forEach((l) => console.log(`  evento ${l.eventoId.slice(0, 8)} checkpoint ${l.checkpointId}: ${l.de.slice(0, 8)} -> ${l.para.slice(0, 8)}`));
    if (!trocar.length) return console.log('Nada a acertar.');
    if (!aplicar) return console.log('\nNada foi feito. Para aplicar, defina APLICAR=YES no mesmo comando.');

    await local.query('BEGIN');
    try {
      let feitas = 0;
      for (const l of trocar) {
        const r = await local.query('UPDATE "eventoCheckpoint" SET "id" = $1 WHERE "id" = $2 AND "eventoId" = $3 AND "checkpointId" = $4', [l.para, l.de, l.eventoId, l.checkpointId]);
        feitas += r.rowCount;
      }
      await local.query('COMMIT');
      console.log(`\n${feitas} linha(s) acertadas. A sincronização envia o que ficou na fila no próximo ciclo (até alguns minutos, pelo atraso das tentativas).`);
    } catch (erro) {
      try { await local.query('ROLLBACK'); } catch { /* conexão já caiu */ }
      throw erro;
    }
  } finally {
    await local.end();
    await nuvem.end();
  }
}

main().catch((erro) => {
  console.error('❌', erro.message);
  process.exitCode = 1;
});
