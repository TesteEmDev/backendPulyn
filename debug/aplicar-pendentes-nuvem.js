// debug/aplicar-pendentes-nuvem.js - aplica na NUVEM (SYNC_NUVEM_URL) o gatilho novo da fila, que avisa o buffet de
// destino das pulseiras enviadas pelo master e ainda não aceitas, e avisa AGORA o destino das que já estão pendentes.
//
// Sem confirmação, só mostra o que faria. Para aplicar de verdade:
//   1. faz um backup da nuvem (pg_dump, formato custom) em PULYN_BACKUPS (padrão: ./backups-nuvem);
//   2. se o backup falhar ou sair vazio, para sem aplicar nada;
//   3. numa única transação (se algo falhar, nada muda): aplica o migrations/018-sincronizacao-fila.sql e coloca na fila de
//      cada buffet de destino as pulseiras que já estão pendentes para ele (as enviadas antes desta correção);
//   4. confere se a função nova está instalada.
//
// Variáveis: SYNC_NUVEM_URL (obrigatória), APLICAR_NUVEM=YES (para aplicar), PG_DUMP (caminho do pg_dump, se não
// estiver no PATH), PULYN_BACKUPS (pasta do backup).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const pg = require('pg');

const url = process.env.SYNC_NUVEM_URL;
if (!url) throw new Error('Defina SYNC_NUVEM_URL (o endereço da nuvem) no ambiente do comando.');
const aplicar = process.env.APLICAR_NUVEM === 'YES';
const pastaBackup = process.env.PULYN_BACKUPS || path.join(process.cwd(), 'backups-nuvem');
const pgDump = process.env.PG_DUMP || 'pg_dump';
const sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '018-sincronizacao-fila.sql'), 'utf8');

const PENDENTES = `
  SELECT p."empresaId", p.codigo, p."empresaDestinoId"
  FROM pulseira p
  WHERE p."statusTransferencia" = 'pendente' AND p."empresaDestinoId" IS NOT NULL AND p."empresaDestinoId" <> p."empresaId"`;

const alvo = (() => { const u = new URL(url); return `${u.hostname}:${u.port || 5432}${u.pathname}`; })();

function fazerBackup() {
  fs.mkdirSync(pastaBackup, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const arquivo = path.join(pastaBackup, `nuvem-antes-pendentes-${stamp}.dump`);
  execFileSync(pgDump, ['--format=custom', '--no-owner', '--no-acl', '--dbname=' + url, '--file=' + arquivo], {
    stdio: 'inherit',
    env: { ...process.env },
  });
  const tamanho = fs.statSync(arquivo).size;
  if (tamanho < 1024) throw new Error(`Backup saiu vazio (${tamanho} bytes): nada foi aplicado.`);
  return { arquivo, tamanho };
}

async function main() {
  console.log(`Alvo: ${alvo}`);
  const ssl = String(process.env.SYNC_NUVEM_SSL || 'true').toLowerCase() !== 'false';
  const cliente = new pg.Client({ connectionString: url, ssl: ssl ? { rejectUnauthorized: false } : false, connectionTimeoutMillis: 15000 });
  await cliente.connect();
  try {
    const pendentes = await cliente.query(`${PENDENTES} ORDER BY 3, 2`);
    console.log(`Pulseiras pendentes que serão avisadas ao buffet de destino: ${pendentes.rows.length}`);
    if (!aplicar) {
      console.log('\nNada foi feito. Para aplicar de verdade, defina APLICAR_NUVEM=YES no mesmo comando.');
      return;
    }

    const backup = fazerBackup();
    console.log(`\nBackup gravado: ${backup.arquivo} (${(backup.tamanho / 1024 / 1024).toFixed(2)} MB)`);

    try {
      await cliente.query('BEGIN');
      await cliente.query(sql);
      const fila = await cliente.query(
        `INSERT INTO "sincronizacaoFila" ("tabela", "operacao", "chave", "empresaId")
         SELECT 'pulseira', 'U', jsonb_build_object('empresaId', q."empresaId", 'codigo', q.codigo), q."empresaDestinoId"
         FROM (${PENDENTES}) q`
      );
      await cliente.query('COMMIT');
      console.log(`018 aplicado; ${fila.rowCount} aviso(s) colocados na fila dos buffets de destino.`);
    } catch (erro) {
      try { await cliente.query('ROLLBACK'); } catch { /* conexão já caiu */ }
      throw erro;
    }

    const funcao = await cliente.query(`SELECT pg_get_functiondef(p.oid) AS definicao FROM pg_proc p WHERE p.proname = 'sincronizacaoRegistrar'`);
    if (!funcao.rows[0] || !funcao.rows[0].definicao.includes('empresaDestinoId')) {
      throw new Error('Conferência falhou: a função do gatilho não é a versão nova.');
    }
    console.log('Conferido: função nova instalada.');
  } finally {
    await cliente.end();
  }
}

main().catch((erro) => {
  console.error('❌', erro.message);
  process.exitCode = 1;
});
