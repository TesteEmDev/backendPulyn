const test = require('node:test');
const assert = require('node:assert/strict');
const { configDoTempoRealDireto, origemPermitida, iniciarTempoRealDireto } = require('../utils/tempoRealDireto');

test('a porta direta só liga com porta e certificado no .env', () => {
  assert.equal(configDoTempoRealDireto({}), null);
  assert.equal(configDoTempoRealDireto({ TEMPO_REAL_PORTA: '0', TEMPO_REAL_PFX: 'c.pfx' }), null);
  assert.equal(configDoTempoRealDireto({ TEMPO_REAL_PORTA: '8443', TEMPO_REAL_PFX: '' }), null);
  assert.equal(configDoTempoRealDireto({ TEMPO_REAL_PORTA: 'abc', TEMPO_REAL_PFX: 'c.pfx' }), null);
  assert.equal(configDoTempoRealDireto({ TEMPO_REAL_PORTA: '70000', TEMPO_REAL_PFX: 'c.pfx' }), null);
  assert.deepEqual(
    configDoTempoRealDireto({ TEMPO_REAL_PORTA: ' 8443 ', TEMPO_REAL_PFX: 'C:\\Pulyn\\certs\\tempo-real.pfx', TEMPO_REAL_PFX_SENHA: 's' }),
    { porta: 8443, pfx: 'C:\\Pulyn\\certs\\tempo-real.pfx', senha: 's' },
  );
});

test('só aceita conexão aberta por uma página https do mesmo endereço', () => {
  assert.equal(origemPermitida('https://192.168.0.50', '192.168.0.50:8443'), true);
  assert.equal(origemPermitida('https://Pulyn.Local', 'pulyn.local:8443'), true);
  assert.equal(origemPermitida('https://192.168.0.51', '192.168.0.50:8443'), false, 'outro servidor');
  assert.equal(origemPermitida('http://192.168.0.50', '192.168.0.50:8443'), false, 'página sem https');
  assert.equal(origemPermitida('https://site-qualquer.com', '192.168.0.50:8443'), false);
  assert.equal(origemPermitida(undefined, '192.168.0.50:8443'), false, 'sem Origin (fora do navegador)');
  assert.equal(origemPermitida('null', '192.168.0.50:8443'), false);
});

test('certificado ilegível não derruba o backend: só deixa a porta direta desligada', () => {
  const erros = [];
  const estado = iniciarTempoRealDireto({
    wss: {},
    config: { porta: 8443, pfx: 'C:\\nao-existe\\tempo-real.pfx', senha: '' },
    log: { error: (m) => erros.push(m), log: () => {} },
  });
  assert.equal(estado.ativo, false);
  assert.equal(erros.length, 1);
  assert.match(erros[0], /seguem pelo IIS/);
  estado.fechar();
});

test('sem configuração não faz nada', () => {
  const estado = iniciarTempoRealDireto({ wss: {}, config: null });
  assert.equal(estado.ativo, false);
  assert.equal(estado.porta, null);
});
