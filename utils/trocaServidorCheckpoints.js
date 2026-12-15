// utils/trocaServidorCheckpoints.js - troca em massa do endereço do servidor que os checkpoints usam
//
// O master escolhe os checkpoints e o novo endereço (ex.: https://192.168.0.60). A placa não aceita conexão do servidor,
// então o pedido espera aqui até ela mandar o próximo heartbeat (a cada 60 s); a resposta do heartbeat leva `novoServidor`.
// A placa TESTA o endereço novo (heartbeat nele com o mesmo ID); só se der certo ela salva e reinicia, senão fica no
// endereço atual e avisa o motivo (`trocaErro`). O heartbeat traz sempre o endereço em uso (`servidor`): é assim que
// sabemos que a troca valeu. Placas com firmware antigo não mandam isso e ficam "aguardando" até o pedido vencer.
//
// A fila é em memória, por servidor (a placa conversa com o servidor que ela usa hoje: o da nuvem ou o local). Reiniciar
// o serviço apaga os pedidos que ainda não foram entregues; o pedido vence em 24 h.
const VALIDADE_MS = 24 * 60 * 60 * 1000;

const pedidos = new Map(); // checkpointId (minúsculo) -> { servidor, pedidoEm, estado, detalhe, atualizadoEm }

const chave = (checkpointId) => String(checkpointId).trim().toLowerCase();

// Só https://, sem espaço/aspas, sem "/" no final: as mesmas regras que o firmware aplica (config_remota.h).
function normalizarServidor(valor) {
  let s = String(valor ?? '').trim();
  while (s.endsWith('/')) s = s.slice(0, -1);
  if (s.length < 12 || s.length > 120) return null;
  if (!s.startsWith('https://')) return null;
  if (/[\s"'\\<>]/.test(s)) return null;
  return s;
}

const igual = (a, b) => String(a ?? '').trim().replace(/\/+$/, '').toLowerCase() === String(b ?? '').trim().replace(/\/+$/, '').toLowerCase();

function vencido(pedido, agora) {
  return agora - pedido.pedidoEm > VALIDADE_MS;
}

function agendar(checkpointIds, servidor, agora = Date.now()) {
  for (const id of checkpointIds) {
    pedidos.set(chave(id), { servidor, pedidoEm: agora, estado: 'aguardando', detalhe: null, atualizadoEm: agora });
  }
}

function cancelar(checkpointIds) {
  let tirados = 0;
  for (const id of checkpointIds) if (pedidos.delete(chave(id))) tirados += 1;
  return tirados;
}

// Chamado no heartbeat. `corpo` = { servidor, trocaErro } enviado pela placa. Devolve o endereço novo que a placa deve
// testar e adotar, ou null se não há (mais) o que fazer.
function aoReceberHeartbeat(checkpointId, corpo = {}, agora = Date.now()) {
  const id = chave(checkpointId);
  const pedido = pedidos.get(id);
  if (!pedido) return null;
  if (vencido(pedido, agora)) { pedidos.delete(id); return null; }

  if (corpo.servidor && igual(corpo.servidor, pedido.servidor)) {
    if (pedido.estado !== 'trocado') Object.assign(pedido, { estado: 'trocado', detalhe: null, atualizadoEm: agora });
    return null;
  }
  // Já falhou (ou já trocou): não insiste a cada minuto; o master pede de novo se quiser
  if (pedido.estado === 'falhou' || pedido.estado === 'trocado') return null;

  const erro = String(corpo.trocaErro || '').trim().slice(0, 160);
  if (erro) {
    Object.assign(pedido, { estado: 'falhou', detalhe: erro, atualizadoEm: agora });
    return null;
  }
  return pedido.servidor;
}

// Situação dos pedidos, para a tela do master
function listar(agora = Date.now()) {
  const lista = [];
  for (const [id, pedido] of pedidos) {
    if (vencido(pedido, agora)) { pedidos.delete(id); continue; }
    lista.push({ checkpointId: id, servidor: pedido.servidor, estado: pedido.estado, detalhe: pedido.detalhe, pedidoEm: new Date(pedido.pedidoEm).toISOString(), atualizadoEm: new Date(pedido.atualizadoEm).toISOString() });
  }
  return lista;
}

module.exports = { VALIDADE_MS, normalizarServidor, agendar, cancelar, aoReceberHeartbeat, listar };
