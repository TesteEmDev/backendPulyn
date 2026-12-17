// utils/statusCheckpoint.js - Um checkpoint está LIGADO se avisou que está vivo há pouco tempo
//
// O banco guarda status = 'online' quando a placa manda o heartbeat (a cada 60 s) ou uma leitura, mas nada o volta
// para 'offline' quando ela é desligada. Por isso a lista de checkpoints calcula o status na hora de responder:
// online só se o registro diz online E a placa foi vista dentro da janela abaixo.
const ONLINE_ATE_MS = 3 * 60 * 1000; // o heartbeat chega a cada 60 s: tolera duas falhas seguidas

function statusEfetivo(status, ultimoVisto, agora = Date.now()) {
  if (String(status || '').trim().toLowerCase() !== 'online') return 'offline';
  const visto = ultimoVisto ? new Date(ultimoVisto).getTime() : NaN;
  return Number.isFinite(visto) && agora - visto <= ONLINE_ATE_MS ? 'online' : 'offline';
}

// Grava 'offline' no banco para quem está 'online' mas não dá sinal dentro da mesma janela. As telas já calculam o status
// na hora (statusEfetivo), mas o requisito para iniciar jogo, o alvo do Caça ao Tesouro e a Zona leem o status do banco:
// sem isto, uma placa desligada há dias continuava contando como ligada. Quando ela volta, o heartbeat a marca online.
// Devolve quantos checkpoints mudaram.
async function marcarSemSinalComoOffline(query, agora = Date.now()) {
  const resultado = await query(
    `UPDATE pontoVerificacao SET status = 'offline'
     WHERE LOWER(COALESCE(status, '')) = 'online'
       AND (ultimoVisto IS NULL OR ultimoVisto < @limite)`,
    { limite: new Date(agora - ONLINE_ATE_MS) }
  );
  return Number(resultado?.rowsAffected?.[0] || 0);
}

// Quantos checkpoints cada empresa (buffet) tem e quantos estão ligados agora. `linhas`: { empresaId, status, ultimoVisto }.
// Devolve um Map empresaId (minúsculo) -> { total, online }. O "ligado" segue a mesma regra das telas (statusEfetivo).
function contarPorEmpresa(linhas, agora = Date.now()) {
  const porEmpresa = new Map();
  for (const linha of linhas || []) {
    const id = String(linha.empresaId || '').trim().toLowerCase();
    if (!id) continue;
    const atual = porEmpresa.get(id) || { total: 0, online: 0 };
    atual.total += 1;
    if (statusEfetivo(linha.status, linha.ultimoVisto, agora) === 'online') atual.online += 1;
    porEmpresa.set(id, atual);
  }
  return porEmpresa;
}

module.exports = { ONLINE_ATE_MS, statusEfetivo, marcarSemSinalComoOffline, contarPorEmpresa };
