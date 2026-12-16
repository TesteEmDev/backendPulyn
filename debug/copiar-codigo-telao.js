// debug/copiar-codigo-telao.js - copia o código do telão da NUVEM para o banco LOCAL (a empresa desta instalação).
//
// Por quê: a coluna empresa.codigoTelao passa a ser criada no banco local na partida do servidor, mas nasce vazia. Se o
// admin pedisse o link do telão ali, o servidor local geraria um código NOVO e o enviaria para a nuvem, e o link que o
// buffet já usa deixaria de funcionar. Este script traz o código que a nuvem já tem. Nada é alterado na nuvem e a
// gravação local não entra na fila de envio.
//
// Sem confirmação, só mostra o que faria. Para aplicar: APLICAR=YES.
// Variáveis: DATABASE_URL, SYNC_NUVEM_URL, SYNC_EMPRESA_ID (do .env), APLICAR=YES.
// Rode DEPOIS de atualizar o servidor (a coluna é criada quando ele inicia).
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
    await nuvem.query('SET default_transaction_read_only = on');
    const coluna = await local.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'empresa' AND column_name = 'codigoTelao'`);
    if (!coluna.rows.length) throw new Error('O banco local ainda não tem a coluna empresa.codigoTelao. Atualize o servidor (Atualizar Pulyn) e rode de novo.');

    const daNuvem = (await nuvem.query('SELECT "codigoTelao" FROM "empresa" WHERE "empresaId" = $1', [empresaId])).rows[0];
    const doLocal = (await local.query('SELECT "codigoTelao" FROM "empresa" WHERE "empresaId" = $1', [empresaId])).rows[0];
    if (!daNuvem || !doLocal) throw new Error('A empresa não foi encontrada num dos bancos.');
    console.log(`Código na nuvem: ${daNuvem.codigoTelao ? 'existe' : 'vazio'}; no local: ${doLocal.codigoTelao ? 'existe' : 'vazio'}.`);
    if (!daNuvem.codigoTelao) return console.log('A nuvem não tem código: nada a copiar.');
    if (doLocal.codigoTelao === daNuvem.codigoTelao) return console.log('Já são iguais: nada a fazer.');
    if (doLocal.codigoTelao) return console.log('O local já tem um código DIFERENTE do da nuvem: não mexo. Decida qual vale antes de acertar.');
    if (!aplicar) return console.log('\nNada foi feito. Para aplicar, defina APLICAR=YES no mesmo comando.');

    await local.query('BEGIN');
    try {
      await local.query("SELECT set_config('pulyn.sync_ignorar', 'on', true)"); // não volta para a fila de envio
      const r = await local.query('UPDATE "empresa" SET "codigoTelao" = $1 WHERE "empresaId" = $2 AND "codigoTelao" IS NULL', [daNuvem.codigoTelao, empresaId]);
      await local.query('COMMIT');
      console.log(`\n${r.rowCount} linha(s) acertadas: o código da nuvem foi copiado para o local.`);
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
