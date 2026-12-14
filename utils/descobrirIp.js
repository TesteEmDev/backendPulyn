// utils/descobrirIp.js - descobre o IP de um aparelho da rede local a partir do MAC.
//
// Como funciona: manda um pacote UDP vazio para cada endereço da rede do servidor. Mesmo que o aparelho ignore o
// pacote, o sistema operacional precisa perguntar "quem tem este IP?" (ARP) e o aparelho responde com o MAC dele. Depois
// é só ler a tabela ARP do servidor e procurar o MAC. Não depende de ping, de mDNS nem de nada instalado na placa.
//
// Só funciona quando o backend roda na MESMA rede dos aparelhos (o servidor local do buffet). Na nuvem a rede é outra e a
// busca não encontra nada: nesse caso `redesDoServidor()` vem vazio e a rota explica isso.
const dgram = require('dgram');
const os = require('os');
const { execFile } = require('child_process');

const ESPERA_ARP_MS = 1500;
// Adaptadores de máquina virtual, WSL, Docker etc. não são a rede dos checkpoints.
const ADAPTADOR_VIRTUAL = /vethernet|wsl|docker|virtualbox|vmware|hyper-v|loopback|tailscale|zerotier|vpn/i;
const IP_PRIVADO = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

// "8C:94:DF:8C:A5:08", "8c-94-df-8c-a5-08" ou "8C94DF8CA508" -> "8C:94:DF:8C:A5:08". null se não for MAC.
function normalizarMac(valor) {
  const hex = String(valor ?? '').replace(/[\s:.-]/g, '').toUpperCase();
  return /^[0-9A-F]{12}$/.test(hex) ? hex.match(/.{2}/g).join(':') : null;
}

// Redes reais do servidor: [{ nome, ip, base }]. `base` são os 3 primeiros números (varre o /24 do servidor; uma máscara
// maior, como /20, não é varrida inteira: seriam milhares de endereços).
function redesDoServidor() {
  const redes = [];
  for (const [nome, lista] of Object.entries(os.networkInterfaces())) {
    if (ADAPTADOR_VIRTUAL.test(nome)) continue;
    for (const a of lista || []) {
      if (a.family !== 'IPv4' || a.internal || !IP_PRIVADO.test(a.address)) continue;
      redes.push({ nome, ip: a.address, base: a.address.split('.').slice(0, 3).join('.') });
    }
  }
  return redes;
}

// Manda um UDP vazio para cada endereço da faixa, só para provocar a pergunta ARP.
function provocarArp(redes) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let acabou = false;
    const terminar = () => { if (!acabou) { acabou = true; try { socket.close(); } catch { /* já fechado */ } resolve(); } };
    socket.on('error', terminar);

    const vazio = Buffer.alloc(1);
    for (const rede of redes) {
      for (let host = 1; host <= 254; host++) {
        const destino = `${rede.base}.${host}`;
        if (destino === rede.ip) continue;
        socket.send(vazio, 9, destino, () => {});
      }
    }
    // Dá tempo de os aparelhos responderem ao ARP antes de ler a tabela
    setTimeout(terminar, ESPERA_ARP_MS);
  });
}

// Lê a tabela ARP do sistema. Windows: "192.168.0.137   8c-94-df-8c-a5-08   dinâmico". Linux/macOS: "(192.168.0.137) at 8c:94:..."
function lerTabelaArp() {
  const [comando, args] = process.platform === 'win32' ? ['arp', ['-a']] : ['arp', ['-an']];
  return new Promise((resolve) => {
    execFile(comando, args, { encoding: 'latin1', timeout: 8000, windowsHide: true }, (erro, saida) => {
      const tabela = new Map();   // MAC -> IP
      if (erro && !saida) return resolve(tabela);
      for (const linha of String(saida).split(/\r?\n/)) {
        const ip = linha.match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
        const mac = linha.match(/\b([0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})\b/i);
        if (!ip || !mac) continue;
        const normalizado = normalizarMac(mac[1]);
        if (!normalizado || normalizado === 'FF:FF:FF:FF:FF:FF' || /^01:00:5E/.test(normalizado)) continue;
        if (!IP_PRIVADO.test(ip[1])) continue;
        tabela.set(normalizado, ip[1]);
      }
      resolve(tabela);
    });
  });
}

// Uma varredura por vez: se duas chegarem juntas, as duas esperam a mesma.
let emAndamento = null;

// Devolve { redes, tabela } onde tabela é um Map MAC -> IP com tudo o que o servidor enxergou na rede.
function varrerRede() {
  if (emAndamento) return emAndamento;
  emAndamento = (async () => {
    const redes = redesDoServidor();
    if (redes.length === 0) return { redes, tabela: new Map() };
    await provocarArp(redes);
    return { redes, tabela: await lerTabelaArp() };
  })().finally(() => { emAndamento = null; });
  return emAndamento;
}

module.exports = { normalizarMac, redesDoServidor, varrerRede, lerTabelaArp };
