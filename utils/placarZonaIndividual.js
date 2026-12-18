// utils/placarZonaIndividual.js - monta a lista de participantes da Zona individual que o telão mostra.
//
// As linhas vêm do banco como estão: `pontosTotais` é numeric(10,2), que o driver entrega como TEXTO ("0.00"), e `ranking`
// fica vazio (ninguém o recalcula). Aqui os pontos viram número, a lista é ordenada e a posição é calculada na hora.
const numero = (valor) => {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
};

// Mais pontos primeiro; empate: mais checkpoints lidos; depois ordem alfabética. Empatados em pontos dividem a posição
// (1, 2, 2, 4).
function montarParticipantes(linhas = [], corDeReserva = () => null) {
  const lista = (linhas || []).map((linha) => ({
    criancaId: linha.criancaId,
    name: linha.nome ?? linha.name ?? '',
    totalPoints: numero(linha.pontosTotais),
    checkpointsRead: numero(linha.checkpointsLidos),
    color: linha.cor || linha.color || corDeReserva(linha.criancaId),
    status: linha.status,
  }));
  lista.sort((a, b) => b.totalPoints - a.totalPoints
    || b.checkpointsRead - a.checkpointsRead
    || String(a.name).localeCompare(String(b.name), 'pt-BR'));
  let posicao = 0;
  return lista.map((p, i) => {
    if (i === 0 || p.totalPoints !== lista[i - 1].totalPoints) posicao = i + 1;
    return { ...p, ranking: posicao };
  });
}

module.exports = { numero, montarParticipantes };
