// Maquete 3D do buffet: posição de cada checkpoint sobre a imagem, em porcentagem (0 a 100) da largura e da altura.
// Porcentagem (e não pixels) para a posição valer em qualquer tamanho de tela, do celular ao telão.

const LIMITE_IMAGEM = 9 * 1024 * 1024;

// Devolve a porcentagem com 2 casas dentro de 0-100, ou null quando o valor não é um número (limpa a posição).
function normalizarPosicao3d(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return null;
  return Math.round(Math.min(100, Math.max(0, numero)) * 100) / 100;
}

// Confere a imagem enviada. Devolve a mensagem de erro, ou null quando está tudo certo.
function validarImagemMapa3d(dataUrl) {
  if (typeof dataUrl !== 'string' || !/^data:image\/(png|jpe?g|webp);base64,/i.test(dataUrl)) {
    return 'A maquete 3D deve ser enviada como imagem PNG, JPG ou WEBP';
  }
  if (dataUrl.length > LIMITE_IMAGEM) {
    return 'A maquete 3D é muito grande. Reduza o tamanho da imagem e tente novamente.';
  }
  return null;
}

module.exports = { normalizarPosicao3d, validarImagemMapa3d, LIMITE_IMAGEM };
