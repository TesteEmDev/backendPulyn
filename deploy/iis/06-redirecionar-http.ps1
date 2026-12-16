# 06-redirecionar-http.ps1 - faz quem digita http://endereco (sem o "s") cair no site em HTTPS (rode como Administrador).
# Por que: o site so atende em HTTPS (porta 443). No celular, digitar o endereco sem "https://" ia para a porta 80, que
# estava fechada, e o navegador mostrava "conexao recusada". Agora o IIS atende a porta 80 so para redirecionar para o
# mesmo endereco em HTTPS (regra "HTTP para HTTPS" no web.config). Nao muda a porta 8080 do leitor UHF.
#   .\06-redirecionar-http.ps1
. "$PSScriptRoot\config.ps1"
Exigir-Admin
Import-Module WebAdministration

Escrever-Passo ('Porta HTTP ' + $PortaHttp + ' redirecionando para HTTPS')
if (-not (Get-Website -Name $NomeSite -ErrorAction SilentlyContinue)) { throw ('Site "' + $NomeSite + '" nao encontrado. Rode 04-publicar.ps1 antes.') }
# Outro site do IIS com o cadastro da porta 80: se ele esta RODANDO, a porta e dele e nao mexemos. Se esta PARADO (como o
# "suporte" de instalacoes antigas), a porta esta livre: seguimos e avisamos, porque iniciar esse site depois conflita.
$comPorta = Get-Website | Where-Object { $_.Name -ne $NomeSite } | ForEach-Object {
    $s = $_; $s.bindings.Collection | Where-Object { $_.bindingInformation -match (':' + $PortaHttp + ':') } | ForEach-Object { [pscustomobject]@{ Nome = $s.Name; Estado = $s.State } }
}
$ocupada = @($comPorta | Where-Object { $_.Estado -eq 'Started' } | ForEach-Object { $_.Nome })
if ($ocupada) { throw ('A porta ' + $PortaHttp + ' ja e usada pelo site IIS "' + ($ocupada -join ', ') + '" (rodando). Nao mexemos em sites alheios.') }
foreach ($p in @($comPorta | Where-Object { $_.Estado -ne 'Started' })) {
    Escrever-Aviso ('o site IIS "' + $p.Nome + '" esta PARADO e tem o cadastro da porta ' + $PortaHttp + '. Se ele for iniciado, vai conflitar com o redirecionamento.')
}

# Guarda o web.config atual antes de trocar
$wc = Join-Path $Site 'web.config'
if (Test-Path $wc) { Copy-Item $wc ($wc + '.antes-redirecionar-http') -Force }
$novo = (Get-Content (Join-Path $PSScriptRoot 'web.config') -Raw -Encoding UTF8).Replace('127.0.0.1:3100', '127.0.0.1:' + $PortaBackend)
Gravar-TextoUtf8 $wc $novo
Escrever-Ok 'web.config publicado (com a regra HTTP para HTTPS)'

if (-not (Get-WebBinding -Name $NomeSite -Protocol http -Port $PortaHttp -ErrorAction SilentlyContinue)) {
    New-WebBinding -Name $NomeSite -Protocol http -Port $PortaHttp | Out-Null
    Escrever-Ok ('binding HTTP ' + $PortaHttp + ' criado')
} else { Escrever-Ok ('binding HTTP ' + $PortaHttp + ' ja existia') }

if (-not (Get-NetFirewallRule -DisplayName 'Pulyn HTTP redirecionar' -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName 'Pulyn HTTP redirecionar' -Direction Inbound -Protocol TCP -LocalPort $PortaHttp -Action Allow -Profile Any -RemoteAddress LocalSubnet | Out-Null
    Escrever-Ok ('porta ' + $PortaHttp + ' liberada para a sub-rede local')
}
if ((Get-Website -Name $NomeSite).State -ne 'Started') { Start-Website -Name $NomeSite }

Escrever-Passo 'Teste'
$ip = Obter-IpLan
$resp = & curl.exe -s -o NUL --max-time 8 -w '%{http_code} %{redirect_url}' ('http://' + $ip + ':' + $PortaHttp + '/api/teste?x=1')
Escrever-Ok ('http://' + $ip + '/api/teste?x=1 -> ' + $resp + ' (esperado: 302 e o mesmo caminho em https://)')
$https = & curl.exe -s -k -o NUL --max-time 8 -w '%{http_code}' ('https://' + $ip + '/')
Escrever-Ok ('https://' + $ip + '/ -> HTTP ' + $https + ' (esperado 200: o site continua normal)')
Write-Host ''
Write-Host ('Pronto: http://' + $ip + ' agora leva para https://' + $ip) -ForegroundColor Green
