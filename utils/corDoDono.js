// utils/corDoDono.js - Cor que o LED da placa mostra quando uma zona é dominada por UMA CRIANÇA (jogo "Zona individual").
//
// A placa só sabe pintar o LED com um hex (#RRGGBB) e só olha `ownerTeam.cor` (acompanhamento do território) ou
// `teamColor` (resposta da leitura). No jogo por equipe o dono é uma equipe e esses campos já vêm preenchidos; no individual
// o dono é uma criança, então o servidor precisa mandar a cor dela nos mesmos campos.
const { queryOne } = require('../database');

const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;
const HSL = /^hsl\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)%\s*,\s*(\d+(?:\.\d+)?)%\s*\)$/i;

function hslParaHex(h, s, l) {
  const sat = Math.min(100, Math.max(0, s)) / 100;
  const lum = Math.min(100, Math.max(0, l)) / 100;
  const matiz = ((h % 360) + 360) % 360;
  const k = (n) => (n + matiz / 30) % 12;
  const a = sat * Math.min(lum, 1 - lum);
  const canal = (n) => Math.round(255 * (lum - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return `#${[canal(0), canal(8), canal(4)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

// Devolve "#RRGGBB" (maiúsculo) ou '' quando o texto não é uma cor que a placa entenda. Aceita hex de 3 ou 6 dígitos, com
// ou sem "#", e o hsl(...) que o sistema usa como cor de reserva da criança.
function corParaHex(cor) {
  const texto = String(cor ?? '').trim();
  if (!texto) return '';
  const hex = HEX.exec(texto);
  if (hex) {
    const digitos = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
    return `#${digitos.toUpperCase()}`;
  }
  const hsl = HSL.exec(texto);
  return hsl ? hslParaHex(Number(hsl[1]), Number(hsl[2]), Number(hsl[3])) : '';
}

// Cor da criança para o LED: a do jogo em andamento (a que ela escolheu no cadastro), senão a do cadastro, senão a da
// equipe dela. Devolve { nome, cor } ou null se a criança não existe; `cor` fica '' se nenhuma serve.
async function resolverCorDaCrianca(criancaId, consulta = queryOne) {
  if (!criancaId) return null;
  const linha = await consulta(
    `SELECT c.nome AS nome, c.cor AS corCrianca, t.cor AS corTime,
            (SELECT ps.cor FROM zonaConquistaEstadoParticipanteIndividual ps
              WHERE ps.criancaId = c.criancaId ORDER BY ps.atualizadoEm DESC LIMIT 1) AS corParticipante
     FROM crianca c LEFT JOIN "time" t ON t.timeId = c.timeId
     WHERE c.criancaId = @id`,
    { id: criancaId }
  );
  if (!linha) return null;
  const cor = [linha.corParticipante, linha.corCrianca, linha.corTime].map(corParaHex).find(Boolean) || '';
  return { nome: linha.nome, cor };
}

module.exports = { corParaHex, resolverCorDaCrianca };
