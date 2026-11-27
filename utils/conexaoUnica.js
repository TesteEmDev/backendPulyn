// utils/conexaoUnica.js - uma só conexão em tempo real por aba do navegador ("scope=multi").
//
// Antes cada aba abria 3 a 4 WebSockets (controle do evento, eventos do jogo, canal de dados e o da página). No IIS do
// Windows 10/11 só cabem 10 pedidos ao mesmo tempo, e cada WebSocket ocupa um lugar enquanto a aba fica aberta: com 3 ou
// 4 abas o IIS lotava e o site inteiro parava. Agora a aba abre UMA conexão e diz, no endereço, o que quer receber:
//   ?scope=multi&evento=<id>&evento=<id2>&empresa=1&dados=1
//   evento  : eventos do jogo daquele evento (o mesmo que ?eventoId= nas conexões antigas)
//   empresa : controle do evento da empresa (manda EVENT_SELECTED ao conectar)
//   dados   : canal de dados (avisos "o assunto X mudou"); o kiosk não recebe
// Os avisos da empresa (RECEPTION_BRACELET_READ etc.) e os do master chegam como antes, pela empresa/papel do token.
// As conexões antigas (?eventoId=, ?scope=company, ?scope=dados) continuam funcionando (app da família, abas antigas).

const KIOSK_ROLES = new Set(['kiosk', 'score_kiosk']);
const MAX_EVENTOS = 3;   // uma aba acompanha um evento; o limite só evita endereços absurdos

const normalizar = (valor) => String(valor || '').trim().toLowerCase();

// Lê do endereço o que a aba quer receber.
function lerAssinaturas(url) {
  const vistos = new Set();
  const eventos = [];
  for (const valor of url.searchParams.getAll('evento')) {
    const id = String(valor || '').trim();
    if (!id || vistos.has(normalizar(id))) continue;
    vistos.add(normalizar(id));
    eventos.push(id);
  }
  return {
    eventos: eventos.slice(0, MAX_EVENTOS),
    empresa: url.searchParams.get('empresa') === '1',
    dados: url.searchParams.get('dados') === '1',
  };
}

// Confere o que o usuário pode assinar. autorizarEvento(eventoId) diz se o evento é dele (consulta o banco).
// Devolve { ok: true, eventos: Set, empresa, dados } ou { ok: false, codigo, motivo } para fechar a conexão.
async function prepararConexaoUnica({ assinaturas, usuario, autorizarEvento }) {
  if (!usuario) return { ok: false, codigo: 1008, motivo: 'Token obrigatório para a conexão em tempo real' };
  for (const eventoId of assinaturas.eventos) {
    if (usuario.role === 'master') continue;
    let autorizado = false;
    try {
      autorizado = await autorizarEvento(eventoId);
    } catch (erro) {
      return { ok: false, codigo: 1011, motivo: 'Não foi possível autorizar o evento', erro };
    }
    if (!autorizado) return { ok: false, codigo: 1008, motivo: 'Evento não autorizado para esta empresa' };
  }
  return {
    ok: true,
    eventos: new Set(assinaturas.eventos.map(normalizar)),
    empresa: assinaturas.empresa,
    dados: assinaturas.dados && !KIOSK_ROLES.has(usuario.role),
  };
}

// A conexão recebe as mensagens deste evento? (vale para a conexão única e para as antigas, de um evento só)
function recebeEvento(cliente, eventoId) {
  const alvo = normalizar(eventoId);
  if (!alvo) return false;
  if (cliente.eventos instanceof Set) return cliente.eventos.has(alvo);
  return normalizar(cliente.eventoId) === alvo;
}

module.exports = { lerAssinaturas, prepararConexaoUnica, recebeEvento, KIOSK_ROLES, MAX_EVENTOS };
