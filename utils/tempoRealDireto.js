// utils/tempoRealDireto.js - porta própria do tempo real (wss direto no Node, sem passar pelo IIS).
//
// No Windows 10/11 o IIS atende só 10 pedidos ao mesmo tempo, e cada conexão em tempo real ocupa um lugar enquanto a
// aba fica aberta. Com esta porta, as telas conectam o tempo real direto no backend e o IIS fica livre para a página,
// a API e os checkpoints (pedidos curtos). Se esta porta falhar (bloqueada, certificado não confiável no aparelho),
// o site volta sozinho para o caminho pelo IIS (services/tempoReal.ts no frontend).
//
// Liga com o .env (o 04-publicar.ps1 preenche):
//   TEMPO_REAL_PORTA      porta (ex.: 8443). Vazio ou 0 = desligado (como antes: só pelo IIS)
//   TEMPO_REAL_PFX        certificado do site com a chave (cópia exportada do certificado do IIS)
//   TEMPO_REAL_PFX_SENHA  senha do arquivo
// Por segurança esta porta só aceita a conexão única das telas (?scope=multi), vinda de uma página do mesmo endereço,
// com o mesmo token de sempre; qualquer outro pedido é recusado (a API continua só pelo IIS).

const fs = require('fs');
const https = require('https');

const LIMITE_POR_ENDERECO = 30;          // conexões abertas ao mesmo tempo vindas do mesmo aparelho
const RECARREGAR_CERTIFICADO_MS = 60_000;
const AVISO_REPETIDO_MS = 60_000;        // o mesmo aviso do mesmo aparelho só volta ao log depois de 1 minuto

function configDoTempoRealDireto(env = process.env) {
  const porta = Number(String(env.TEMPO_REAL_PORTA || '').trim());
  const pfx = String(env.TEMPO_REAL_PFX || '').trim();
  if (!Number.isInteger(porta) || porta <= 0 || porta > 65535 || !pfx) return null;
  return { porta, pfx, senha: String(env.TEMPO_REAL_PFX_SENHA || '') };
}

// A página que abriu a conexão é do mesmo endereço do servidor? (https://192.168.0.50 conectando em 192.168.0.50:8443)
function origemPermitida(origem, host) {
  try {
    const daPagina = new URL(String(origem || ''));
    const doServidor = new URL(`https://${String(host || '')}`);
    return daPagina.protocol === 'https:' && Boolean(daPagina.hostname)
      && daPagina.hostname.toLowerCase() === doServidor.hostname.toLowerCase();
  } catch {
    return false;
  }
}

// Responde a recusa e só fecha depois que ela saiu (fechar na hora vira "conexão derrubada" no aparelho)
function recusar(socket, codigo, texto) {
  if (!socket.writable) {
    socket.destroy();
    return;
  }
  socket.once('finish', () => socket.destroy());
  socket.end(`HTTP/1.1 ${codigo} ${texto}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

// Abre a porta direta e entrega as conexões aceitas ao mesmo servidor de WebSocket do IIS (wss). Nunca derruba o
// backend: se a porta estiver ocupada ou o certificado com problema, avisa no log e segue só pelo IIS.
function iniciarTempoRealDireto({ wss, config = configDoTempoRealDireto(), log = console }) {
  const estado = { ativo: false, porta: config?.porta || null, servidor: null, fechar: () => {} };
  if (!config) return estado;

  let lerCertificado;
  try {
    lerCertificado = () => ({ pfx: fs.readFileSync(config.pfx), passphrase: config.senha });
    const certificado = lerCertificado();
    estado.servidor = https.createServer(certificado, (req, res) => {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Pulyn: esta porta só aceita a conexão em tempo real das telas.');
    });
  } catch (erro) {
    log.error(`⚠️ [TEMPO REAL] Porta direta ${config.porta} desligada: não consegui ler o certificado (${erro.message}). As telas seguem pelo IIS.`);
    return estado;
  }

  const porEndereco = new Map();
  const avisados = new Map();
  // Diz no log por que um aparelho não conseguiu a porta direta (ele vai pelo IIS), sem repetir a cada tentativa
  const avisar = (endereco, motivo) => {
    const chave = `${endereco}|${motivo}`;
    const agora = Date.now();
    if (agora - (avisados.get(chave) || 0) < AVISO_REPETIDO_MS) return;
    avisados.set(chave, agora);
    if (avisados.size > 500) avisados.clear();
    log.log(`⚠️ [TEMPO REAL] Porta direta recusada para ${endereco}: ${motivo}`);
  };
  const servidor = estado.servidor;
  servidor.on('upgrade', (req, socket, head) => {
    const endereco = req.socket.remoteAddress || '?';
    let url;
    try {
      url = new URL(req.url, 'https://pulyn');
    } catch {
      avisar(endereco, 'endereço inválido');
      recusar(socket, 400, 'Bad Request');
      return;
    }
    if (url.pathname !== '/' || url.searchParams.get('scope') !== 'multi') {
      avisar(endereco, `pedido que não é a conexão das telas (${url.pathname})`);
      recusar(socket, 400, 'Bad Request');
      return;
    }
    if (!origemPermitida(req.headers.origin, req.headers.host)) {
      avisar(endereco, `página de outro endereço (origem ${req.headers.origin || 'nenhuma'}, servidor ${req.headers.host || '?'})`);
      recusar(socket, 403, 'Forbidden');
      return;
    }
    const abertas = porEndereco.get(endereco) || 0;
    if (abertas >= LIMITE_POR_ENDERECO) {
      avisar(endereco, `mais de ${LIMITE_POR_ENDERECO} conexões abertas`);
      recusar(socket, 429, 'Too Many Requests');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      porEndereco.set(endereco, (porEndereco.get(endereco) || 0) + 1);
      ws.once('close', () => {
        const restantes = (porEndereco.get(endereco) || 1) - 1;
        if (restantes > 0) porEndereco.set(endereco, restantes); else porEndereco.delete(endereco);
      });
      req.viaDireta = true;
      wss.emit('connection', ws, req);
    });
  });
  // Aparelho que não confia no certificado (CA do Pulyn não instalada): ele volta sozinho pelo IIS
  servidor.on('tlsClientError', (erro, socket) => {
    avisar(socket?.remoteAddress || '?', `o aparelho recusou o certificado (${erro.code || erro.message})`);
  });
  servidor.on('clientError', (_erro, socket) => socket.destroy());
  servidor.on('error', (erro) => {
    estado.ativo = false;
    log.error(`⚠️ [TEMPO REAL] Porta direta ${config.porta} desligada (${erro.code || erro.message}). As telas seguem pelo IIS.`);
  });
  servidor.listen(config.porta, '0.0.0.0', () => {
    estado.ativo = true;
    log.log(`⚡ [TEMPO REAL] Porta direta ${config.porta} ligada (as telas conectam sem passar pelo IIS).`);
  });

  // Certificado renovado (03-certificado.ps1 / trocar-rede.ps1 + 04-publicar.ps1): passa a usar o novo sem reiniciar.
  const aoMudarCertificado = (atual, anterior) => {
    if (atual.mtimeMs === anterior.mtimeMs) return;
    try {
      servidor.setSecureContext(lerCertificado());
      log.log('🔐 [TEMPO REAL] Certificado da porta direta recarregado.');
    } catch (erro) {
      log.error(`⚠️ [TEMPO REAL] Não consegui recarregar o certificado: ${erro.message}`);
    }
  };
  fs.watchFile(config.pfx, { interval: RECARREGAR_CERTIFICADO_MS }, aoMudarCertificado);

  estado.fechar = () => {
    fs.unwatchFile(config.pfx, aoMudarCertificado);
    estado.ativo = false;
    servidor.close();
  };
  return estado;
}

module.exports = { configDoTempoRealDireto, origemPermitida, iniciarTempoRealDireto, LIMITE_POR_ENDERECO };
