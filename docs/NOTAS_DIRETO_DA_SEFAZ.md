# Notas direto da SEFAZ

O objetivo é buscar as notas emitidas contra RGF e SF sem depender do notebook,
do e-mail ou de um navegador com o login do dono. A fase 0 consultou a SEFAZ
direto do banco, só para medir as respostas, sem guardar notas nem lançar
parcelas no ERP. A fase 1a, no ar desde 20/11/2026, criou a caixa "Notas
recebidas" em Contas a pagar, onde as notas entram por envio de XML (ver
[Caixa "Notas recebidas"](#caixa-notas-recebidas-fase-1a)). A fase 1b liga o
robô que busca as notas pela Focus NFe e grava na mesma caixa (ver
[Robô de notas pela Focus NFe](#robô-de-notas-pela-focus-nfe-fase-1b)).

As seções sobre certificado, preparação no Windows, prova e emergência, logo
abaixo, descrevem a fase 0. Ela será desligada numa mudança própria, depois da
primeira busca real do robô; até lá, as funções e os segredos dela continuam no
banco, sem uso.

Na fase 0, a conversa sai do banco da Supabase porque a SEFAZ pede uma segunda negociação
de segurança durante a conexão, que o servidor das funções não consegue concluir.
A função `sefaz-prova` chama o banco, abre os documentos recebidos e devolve
somente um resumo técnico.

## Onde fica o certificado

Cada empresa tem um certificado A1 e uma chave privada. A chave representa a
empresa perante o fisco. Ela fica sem senha dentro do Vault, o cofre do banco,
e nunca volta para a função do servidor ou para uma resposta de consulta.
Somente o banco usa a chave para se identificar e assinar o evento de teste.

O banco descobre o CNPJ no próprio certificado e confere seus dígitos. Nenhum
CNPJ real fica escrito no código. As únicas empresas permitidas são `rgf` e
`sf`. Os endereços de consulta são fixos. Não há porta para enviar endereço,
mensagem ou conteúdo livre para assinatura. Nesta fase, o único evento é a
Ciência da Operação, código 210210, com nota fictícia e somente em homologação.

A extensão `http` é o componente do banco que faz a conexão. Ela mora numa
área própria do banco, `sefaz_http`, que só as funções desta frente alcançam.
A chave de serviço chama apenas as três consultas de prova, sem
acesso direto a esse componente ou às funções internas desta frente.

A extensão escreve o valor inteiro das opções em mensagens de diagnóstico,
inclusive a chave privada, tanto ao configurar as opções quanto ao aplicá-las
na requisição. As funções `private.sefaz_http_options`, `private.sefaz_http_call`
e `private.sefaz_transport` fixam `client_min_messages = warning` para impedir
que essas mensagens cheguem a quem chama, mesmo se a sessão pedir `debug2`.
Isso não controla o registro do servidor. Na leitura de produção feita pelo
coordenador em 19/11/2026, `log_min_messages = warning`, `pgaudit.log = none`,
`pgaudit.log_parameter = off` e `auto_explain.log_nested_statements = off`:
o registro está em `warning`, com auditoria desligada. A cada chamada, além da
conferência do coordenador antes e depois da prova, o banco recusa sozinho
com o motivo `registro_inseguro` quando o registro ou a auditoria estão num
nível que gravaria a chave. Essa recusa acontece antes de ler o cofre ou
configurar a conexão segura. A trava exige `log_min_messages` presente e fora
de `debug1` a `debug5`, `pgaudit.log` ausente, vazio ou `none`, e as opções
`pgaudit.log_parameter` e `auto_explain.log_nested_statements` diferentes de `on`.

Se a resposta indicar redirecionamento para outro endereço, a prova falha com
o motivo `redirecionado`, sem devolver o corpo. A biblioteca pode seguir o salto
antes dessa verificação: nesse caso, o certificado pode ser apresentado ao
destino, mas a chave privada não sai do banco e o servidor de destino precisa
ter certificado válido.

O resumo permite códigos de resposta, NSU, contagens, bytes, duração, memória
e dias para o certificado vencer. Não mostra CNPJ, nome, chave de nota, valor,
XML, certificado, chave privada ou senha. As mensagens da SEFAZ são trocadas
por descrições técnicas fixas. O GitHub e os seus registros são públicos.

## Preparação do Rodrigo no Windows

Faça isto depois de o coordenador confirmar a atualização do banco e da função.
Não envie o certificado nem sua senha a ninguém. A conversão é feita no seu
notebook com o OpenSSL que vem com o Git para Windows.

1. Separe o `.pfx` de cada empresa. Se só estiver instalado no Windows, abra
   `certmgr.msc`, entre em **Pessoal**, **Certificados**, selecione o certificado
   da empresa e escolha **Todas as tarefas**, **Exportar**. Marque **Sim,
   exportar a chave privada**, escolha `.pfx`, defina uma senha nova e salve
   numa pasta temporária. Se a exportação da chave estiver bloqueada, use o
   `.pfx` original ou peça à certificadora; não tente contornar a proteção.
2. Abra o PowerShell. Substitua `<pfx>` pelo caminho completo do arquivo,
   mantendo as aspas. Primeiro copie apenas o certificado:

   ```powershell
   & 'C:\Program Files\Git\usr\bin\openssl.exe' pkcs12 -in '<pfx>' -clcerts -nokeys | Set-Clipboard
   ```

   A senha será pedida pelo próprio OpenSSL, sem aparecer no comando. Não
   use opção para escrever a senha no comando. O texto vai direto para a área
   de transferência, sem gerar outro arquivo.
3. No painel da Supabase, abra o projeto do ERP **PanePedidosLojas**, referência
   `gohluceldchoitihrimw`. Entre no **Vault** e escolha **Add new secret**.
   Cole o conteúdo no valor e use o nome exato correspondente:

   | Empresa | Certificado | Chave privada |
   | --- | --- | --- |
   | RGF | `sefaz_rgf_certificado` | `sefaz_rgf_chave` |
   | SF | `sefaz_sf_certificado` | `sefaz_sf_chave` |

4. Volte ao PowerShell e copie a chave sem senha:

   ```powershell
   & 'C:\Program Files\Git\usr\bin\openssl.exe' pkcs12 -in '<pfx>' -nocerts -nodes | Set-Clipboard
   ```

   Informe novamente a senha no pedido do OpenSSL. No Vault, crie o segredo
   da coluna **Chave privada** e cole o conteúdo. `-nodes` significa não
   cifrar a chave de saída; o OpenSSL 3 também chama essa opção de `-noenc`.
   O banco recusa chave que continue cifrada e orienta a refazer a conversão.
5. Repita os passos para a outra empresa. Cada comando substitui o conteúdo
   da área de transferência. As linhas `Bag Attributes`, `subject=` e
   `issuer=` podem acompanhar o texto; o banco lê só o bloco necessário.
6. Se aparecer erro de algoritmo antigo, repita o comando acrescentando
   `-legacy` depois de `pkcs12`. Não cole um resultado vazio no Vault.
   Se o executável em `usr\bin` não iniciar, use o mesmo comando com
   `C:\Program Files\Git\mingw64\bin\openssl.exe`, o outro caminho do Git.
   Confira que o comando terminou sem erro antes de colar.
7. Ao terminar, limpe a área de transferência:

   ```powershell
   Set-Clipboard -Value ' '
   ```

   Se o histórico da área de transferência estiver ativo, abra **Win+V** e
   limpe também as entradas com certificado/chave. Evite sincronizar a área
   de transferência com outros aparelhos durante a operação. Apague o `.pfx`
   temporário se o exportou só para esta tarefa; preserve a cópia original
   protegida usada pela empresa.

Nunca cole certificado, chave ou senha em conversa, e-mail, WhatsApp, GitHub
ou arquivo de texto. O `.pfx` original continua protegido pela senha; somente
os dois textos necessários ficam no Vault.

## Como o coordenador faz a prova

A SEFAZ mantém uma fila por CNPJ, compartilhada por todos os programas que
consultam aquela empresa, como os scripts do notebook, o Dots e eventualmente
o sistema do contador. Antes de qualquer prova de distribuição, o coordenador
confere o uso dessa fila.

Na fase 0, a prova de produção usa só `consNSU`, opção padrão, com um NSU já
conhecido, por exemplo o último da consulta anterior do notebook: ela prova a
resposta 138 sem andar na fila. Uma hora sem consultas não garante que outro
programa continue parado; se a prova avançar a fila, ele pode voltar com o
número antigo e receber 656. Por isso `distNSU` em produção só vale para um
CNPJ sem nenhum outro consumidor ativo, o que só acontece quando a fase 1
aposentar os scripts do notebook. O coordenador confere isso antes do disparo.
Nunca dispare logo depois de uma resposta 137 ou 656.

Antes de cada prova, o coordenador lê em produção, só leitura, que
`log_min_messages` continua em `warning` ou acima e que `pgaudit.log` continua
em `none`; se não estiver, a prova não roda. Depois da prova, ele procura no
registro do banco por `pgsql-http`: o resultado precisa ser zero linhas. Se
aparecer qualquer linha, apague os quatro segredos do Vault e siga
**Emergência e renovação**.

Ao fim da fila, resposta 137, NSU final igual ao máximo ou bloqueio 656,
aguarde pelo menos uma hora antes de consultar novamente a distribuição da
mesma empresa. Repetir cedo pode renovar o bloqueio por mais uma hora. Se a
chamada falhar sem resposta, não suponha que ela deixou de chegar à SEFAZ.

Depois dessas conferências e de conferir as Actions de banco e funções, o
coordenador abre **Actions**, **Prova SEFAZ (fase 0)**, **Run workflow**, usando
a branch `main`. Escolhe as empresas, o modo e o NSU com exatamente 15 dígitos,
o NSU do ADN e se quer ligar o teste de evento em homologação. Não existe opção
de evento real. Há uma única consulta por empresa, sem percorrer lotes e sem
repetição automática. O ADN usa de 1 a 15 dígitos, sem informar outro
contribuinte, pois o certificado identifica o titular.

A Action cria uma senha aleatória para aquela execução, oculta a senha nos
registros, liga a função e a chama. Apenas se receber **503, desligada**, tenta
novamente a cada 10 segundos, até seis tentativas no total, pois essa resposta
acontece antes de qualquer consulta fiscal. Qualquer outro código ou falha de
conexão encerra as tentativas. O último passo apaga a senha mesmo
quando há erro. Sem senha configurada, a função responde **503, desligada**.
Senha errada responde 401; método diferente de POST, 405; entrada inválida, 400.
O retorno 200 contém o resultado de cada prova, que pode ser `ok`, `falhou`
ou `sem_certificado`. Falta de certificado em uma empresa não impede a outra.

O resumo fica no registro e no resumo do job. Código 138 mostra documentos
localizados; 137 indica fila vazia; 656 indica bloqueio. A Action só fica verde
com 138 nas distribuições, ADN lido e, quando solicitado, evento aceito na
verificação de certificado/assinatura. Uma resposta de negócio desconhecida
não conta como prova da assinatura. O ADN lista só nomes de campos conhecidos;
campos novos são contados como omitidos, sem expor seu conteúdo.
Documentos que não abrem como gzip ou XML são contados como `ilegivel`, sem
perder os códigos de resposta, NSUs ou os demais documentos. A contagem de bytes
inclui somente documentos abertos. Se a medição de memória estiver indisponível,
seus campos ficam ausentes e o restante da prova é preservado.

Se o motivo for `falha_transporte`, o campo `erro` indica o tipo da falha:

- `dns`: não conseguiu localizar o endereço do serviço.
- `tempo_esgotado`: o serviço não respondeu dentro do prazo.
- `conexao_recusada`: não conseguiu abrir a conexão com o serviço.
- `certificado_local`: não conseguiu usar o certificado ou a chave da empresa.
- `certificado_servidor`: não conseguiu validar o certificado do serviço.
- `renegociacao`: falhou a segunda negociação de segurança da conexão.
- `conexao_encerrada`: a conexão caiu durante a troca de dados.
- `handshake_tls`: falhou a negociação inicial de segurança.
- `opcao_curl`: uma opção da biblioteca de conexão não foi aceita.
- `cancelado`: a requisição foi cancelada.
- `permissao`: uma permissão impediu a chamada.
- `outro`: a falha não corresponde aos tipos conhecidos.

O banco mostra a mensagem da falha de conexão só mascarada, no campo `erro_texto`,
sem nada parecido com chave, certificado ou número longo, em até 200 caracteres,
porque o resumo da prova fica no log público do GitHub. O campo `codigo`, quando
presente, contém o código de cinco caracteres do erro do banco.

O tempo do banco inclui leitura do cofre, assinatura e conexão. Cada RPC usa
o PostgREST, que tem limite de oito segundos; a conexão tem limite de 1,5 segundo
e a libcurl, 4,5 segundos para a resposta. A função mede também descompactação
e memória. Esses limites precisam ser confirmados na prova real, especialmente
para a assinatura. Não há teste de conexão com o fisco no pgTAP.

## Emergência e renovação

Para desligar a prova imediatamente, o coordenador apaga `SEFAZ_PROVA_TOKEN`
nos segredos das Edge Functions. Se o último passo da Action falhar, faça essa
remoção pelo painel e confira o retorno 503. Cancelar à força uma Action ou
uma indisponibilidade do GitHub pode impedir a limpeza automática.

Para impedir também as consultas pelo banco, Rodrigo apaga os quatro segredos
do Vault. Se houver suspeita de vazamento da chave, revogue o certificado
na certificadora; apagar a cópia local não invalida uma chave copiada.

O certificado da SF vence em **10/12/2026**. A fase 0 não será renovada: o
certificado novo vai só para a Focus (passo 2 da seção do robô). Depois da
primeira busca real do robô, uma mudança própria desliga a fase 0 e apaga os
quatro segredos dela do Vault.

Para remover a implementação, o coordenador prepara uma migration nova que
remove estas funções e, depois de conferir dependências, a extensão `http`.
Não se edita uma migration já aplicada nem se altera o banco manualmente.

## Caixa "Notas recebidas" (fase 1a)

Antes do robô, as notas de compra entram por uma caixa dentro de **Contas a
pagar**, sem menu novo. Quem tem a permissão de importar XML vê a caixa; os
outros perfis não a veem, e o banco recusa sozinho qualquer tentativa por
fora da tela.

Como usar:

1. Em Contas a pagar, toque em **Enviar XML das notas** e escolha todos os
   arquivos de uma vez, por exemplo os da pasta "A importar" do Drive.
2. O ERP manda um arquivo por vez ao banco e, no fim, mostra um resumo por
   arquivo: o que entrou, o que já estava na caixa e o que foi recusado, com
   o motivo. Um arquivo recusado não impede os outros. Enquanto o envio não
   termina, as outras entradas da página ficam travadas.
3. Em cada nota que entrou, toque em **Conferir**. Abre a importação de
   sempre, com aquele XML. Dali em diante nada muda: salvar pela metade,
   confirmar, conta a pagar e custo. Nada vira conta a pagar sem a
   confirmação de uma pessoa.

O banco lê cada XML sozinho e só aceita NF-e de compra modelo 55, de
produção, com o protocolo de autorização da SEFAZ, com itens completos e com
a chave de acesso conferida contra os dados da nota. Na NF-e avulsa, emitida
pelo fisco em nome do vendedor, a chave traz o CNPJ do órgão, e o ERP guarda
o vendedor como emitente. O destinatário precisa ser uma empresa do grupo:
RGF, SF, PAES & ART ou a antiga final 64. Recusas e o que fazer:

| Motivo na tela | O que fazer |
| --- | --- |
| Destinatário que não é do grupo | Nota de outra empresa, por exemplo um cliente PJ. Não lançar. |
| Sem a autorização da SEFAZ | Pedir ao fornecedor o XML autorizado, com o protocolo. |
| Sem pagamento (bonificação, brinde ou remessa) | Não gera conta a pagar. Se for compra, confirmar com o fornecedor. |
| Nota de teste (homologação) | Não vale como compra. |
| Modelo diferente de 55 | Cupom (65) ou outro documento: fica fora. |
| Evento da nota | É cancelamento, carta de correção ou ciência, não a nota. |
| Nota de serviço (NFS-e) | Entra numa fase futura. |
| Chave que não confere ou itens incompletos | Arquivo alterado ou corrompido: pedir de novo ao fornecedor. |

Cada chave entra uma vez só. O XML original fica guardado no banco e não
pode ser apagado nem trocado. O estado de cada nota sai das compras e dos
rascunhos, nunca de um clique:

- **Esperando conferência**: ainda ninguém tocou em Conferir.
- **Conferência começada**: existe importação salva pela metade.
- **Lançada**: a conta a pagar nasceu depois de a nota chegar à caixa.
- **Já estava no ERP**: a conta já existia antes, pela importação antiga.
- **Conta cancelada no ERP**: a conta desta chave foi cancelada.
- **Esperando o XML**: só o resumo da nota chegou, pelo robô da fase 1b. A
  linha diz por que o XML ainda não veio e quando enviar à mão.
- **Ilegível**: o documento recebido não abre.

Limites desta fase: nota cancelada pelo fornecedor depois de autorizada
continua "Esperando conferência" até existir o descarte registrado (fase 2).
O robô grava na mesma caixa, com origem `sefaz`; ao completar um resumo com o
XML, o banco confere destinatário, emitente e valor e não sobrescreve o que já
estava guardado.

## Robô de notas pela Focus NFe (fase 1b)

Desde a fase 1b a busca das notas é feita pela Focus NFe, um serviço pago
(plano Start, R$ 119,90 por mês, até 3 CNPJs e 100 documentos por CNPJ por
mês). A Focus guarda o certificado das empresas e conversa com a SEFAZ. O ERP
conversa só com a Focus, por uma conexão comum de internet, sem certificado do
nosso lado.

Cada empresa tem um token na Focus, uma espécie de senha de acesso a ela. Com o
token dá para ler as notas recebidas da empresa e registrar manifestações em
nome dela, como a ciência que o robô usa. Se a emissão de notas não estiver
ligada na Focus, o token não emite nota. Trate o token como senha.

### O que o Rodrigo faz, uma vez

A equipe não cria contas nem digita senhas. Estes passos são seus:

1. **Criar a conta na Focus NFe** (focusnfe.com.br), no plano Start. O cartão
   e o aceite dos termos são seus. Há 30 dias de teste.
2. **Renovar o certificado da SF antes de cadastrá-la.** Ele vence em
   10/12/2026. Cadastrar o certificado velho obrigaria a trocar tudo de novo
   em poucos dias.
3. **Cadastrar a RGF e a SF no painel da Focus** (Empresas, Adicionar
   empresa), uma de cada vez:
   - envie o arquivo do certificado A1 (`.pfx`) e digite a senha dele. Só você
     digita a senha;
   - ligue o recebimento de NF-e (manifestação do destinatário) no ambiente de
     produção. Não ligue a emissão de notas: o robô só recebe;
   - data de início do recebimento: **01/11/2026**. A Focus não deixa mudar essa
     data depois, e notas emitidas antes dela não chegam (nem são cobradas);
   - se a opção de NF-e recebidas ou de manifestação não aparecer, pare e
     avise a equipe.
4. **Perguntar ao contador, antes de guardar os tokens,** como ele baixa as
   notas da RGF e da SF: pelo site da SEFAZ, nota a nota, ou por um programa
   que puxa todas sozinho. Se for um programa automático, não siga para o passo
   6 ainda: avise a equipe. Os dois passariam a consultar a mesma fila da SEFAZ,
   que bloqueia por um tempo quem consulta demais, e a equipe combina com o
   contador como os dois convivem antes de o robô ser ligado.
5. **Copiar o token de produção de cada empresa** no painel da Focus, na
   página da empresa. Não mande o token por conversa, e-mail, WhatsApp ou
   arquivo, nem para a IA. O token de homologação não é usado.
6. **Guardar os dois tokens na Supabase**, no projeto do ERP: Edge Functions,
   Secrets (endereço direto:
   `https://supabase.com/dashboard/project/gohluceldchoitihrimw/functions/secrets`).
   Em "Add new secret", crie dois segredos, colando o valor direto do painel da
   Focus:
   - nome `FOCUS_NFE_TOKEN_RGF`, valor: o token de produção da RGF;
   - nome `FOCUS_NFE_TOKEN_SF`, valor: o token de produção da SF.

   Os nomes precisam ser exatamente esses, em maiúsculas.
7. **Avisar a equipe** com a frase "tokens guardados". Em até 2 horas o robô faz
   a primeira busca, e a equipe confere as notas na caixa e o registro do robô.

### Como o robô trabalha

- A cada 2 horas (por volta de 1h17, 3h17 e assim por diante, até 23h17,
  horário de Brasília) o robô pergunta à Focus o que chegou desde a última vez.
- Nota nova autorizada entra na caixa "Notas recebidas" com a marca **Veio da
  SEFAZ** e o estado **Esperando o XML**: por enquanto o ERP só conhece o
  resumo (fornecedor, valor e data).
- O robô registra a **ciência da operação** pela Focus. A SEFAZ só libera o
  XML completo depois dela. A ciência só diz "recebi o aviso desta nota": não
  confirma a compra e não impede recusar a nota depois.
- A SEFAZ só aceita a ciência até 10 dias depois da autorização da nota. Na
  primeira busca, as notas mais antigas que isso (as do começo de novembro, por
  exemplo) ficam em **Esperando o XML** com o motivo da recusa: envie o XML à
  mão pela caixa, como na fase 1a. Se o contador já tiver dado ciência numa
  delas, a Focus pode trazer o XML sozinha.
- Quando a Focus tiver o XML, em geral na rodada seguinte, o robô baixa o
  arquivo e a nota passa a **Esperando conferência**, com o botão Conferir.
  Daí em diante, tudo como na caixa da fase 1a.
- Nota que já está lançada no ERP ou cujo XML já foi enviado à mão não é
  mexida. Nota cancelada ou denegada pelo fornecedor não entra na caixa; se ela
  já estava esperando o XML, a linha mostra o aviso.
- Se a SEFAZ recusar a ciência ou o XML não vier depois de várias tentativas, a
  linha diz o motivo e pede o envio do XML à mão.
- Nada vira conta a pagar sozinho: o Conferir continua sendo de uma pessoa.

### Avisos no e-mail das 8h

O e-mail diário ganha o bloco "notas da SEFAZ", com três linhas:

- **Busca de notas da SEFAZ**: atrasada quando uma empresa passou mais de 6
  horas sem uma busca boa ou quando nenhuma rodada do robô terminou nas
  últimas 6 horas. Antes dos tokens serem guardados, enquanto as rodadas
  terminam, aparece como "ainda não ligada", sem disparar o aviso. Se as
  rodadas param de terminar, o aviso aparece mesmo sem tokens: o defeito é do
  próprio robô.
- **Falha na busca de notas**: a Focus recusou o token (troque o token, passo 6)
  ou a busca falhou em duas rodadas seguidas.
- **Notas recebidas para conferir**: notas esperando conferência ou sem XML há
  2 dias úteis ou mais. Nota cancelada ou denegada pelo fornecedor não entra
  nessa conta.

### Emergência, troca e custo

- **Parar o robô:** apague os dois segredos `FOCUS_NFE_TOKEN_RGF` e
  `FOCUS_NFE_TOKEN_SF` na Supabase e avise a equipe. Se uma rodada estiver em
  andamento, ela ainda pode consultar a Focus por no máximo uns 2 minutos; a
  partir da próxima rodada (elas acontecem de duas em duas horas) o robô não
  deve consultar mais a Focus. A equipe confirma a parada no registro do robô:
  essa próxima rodada precisa aparecer como "sem token" nas duas empresas. A caixa manual continua
  funcionando e o e-mail das 8h passa a dizer "ainda não ligada".
- **Token vazado ou trocado:** gere outro token no painel da Focus e troque o
  valor do segredo com o mesmo nome. Não crie segredo com outro nome.
- **Certificado vencendo:** a renovação é feita no painel da Focus, na empresa.
- **Custo:** cada nota recebida conta como um documento. O volume das duas
  empresas, cerca de 50 notas de compra por mês somadas, cabe na franquia de
  100 por CNPJ.

Por trás, sem efeito na tela: a função do servidor `notas-focus` é chamada pelo
agendador do banco com um segredo próprio do cofre do banco
(`notas_focus_cron_secret`); o banco guarda o ponto da fila de cada empresa, o
resultado de cada rodada e o estado de cada nota. O token fica só nos segredos
da função: nunca vai ao banco, a registro, a teste ou ao repositório. Cada
rodada só começa consultas à Focus nos primeiros 75 segundos, divididos entre
as empresas para uma não deixar a outra sem busca, e termina em no máximo uns 2
minutos.

## Pacote do mês para a contadora (XML do mês)

No Contas a pagar, dentro de **Notas recebidas**, a seção **Pacote do mês para a
contadora** permite baixar um ZIP por empresa e mês. Quem já tem a permissão
de importar XML na JC, e os administradores, pode baixar todas as empresas do
grupo. Os demais perfis não acessam nem a seção nem as funções do banco.

1. Escolha o **mês de emissão no horário de Brasília**. O padrão é o mês
   anterior; mês futuro não é aceito. Uma nota emitida em 30/11 às 23h30 fica
   em novembro, mesmo sendo 01/12 no relógio UTC do servidor.
2. Confira a quantidade de notas com e sem XML por empresa, as canceladas,
   denegadas, sem pagamento e o aviso de cobertura do robô.
3. Toque em **Baixar pacote da RGF** (ou da outra empresa). Aguarde a
   conferência dos arquivos e envie o ZIP baixado à contadora pelo canal
   habitual. O ERP registra **pacote gerado**; ele não sabe se você o enviou.

O ZIP se chama `XML-RGF-55800425000177-2026-11-1.zip`, por exemplo. O último
número identifica a geração. Cada nota com XML guardado tem seu arquivo
`<chave>-nfe.xml`; canceladas pela SEFAZ ficam na pasta `canceladas/`.
Cancelamento de conta a pagar no ERP não altera a situação fiscal. Denegadas
aparecem só na lista, sem XML autorizado. XML de eventos, como cancelamento e
carta de correção, não faz parte deste pacote.

O arquivo `lista-notas-RGF-2026-11.csv` lista **todas as notas conhecidas do
mês**, com ou sem XML. Abre no Excel com acentos, colunas separadas por `;`,
valores com vírgula decimal, emissão com data e hora de Brasília, chave em
grupos de quatro dígitos e CNPJ com pontuação. Traz emitente, número e série,
valor, situação fiscal, pagamento, presença do XML e motivo de faltar,
origem, entrada no ERP, mudança desde a geração anterior, tamanho do XML,
SHA-256 e aviso. Textos são protegidos contra interpretação como fórmula.
A emissão guardada no ERP define o mês; se divergir da emissão dentro do XML,
a lista avisa. Notas sem data de emissão ficam fora de todos os meses e
aparecem como aviso no resumo.

O pacote é montado na hora, sem congelar o mês. Cada geração registra empresa,
mês, autor, horário, instante de corte e, por chave, situação fiscal, versão,
presença, tamanho e SHA-256 do XML. Na comparação com a geração anterior:

- **nova**: a nota ainda não estava naquela geração;
- **XML acrescentado**: antes estava sem arquivo e agora o XML chegou;
- **situação mudou**: a situação fiscal mudou (por exemplo, cancelada depois).
  A versão da Focus fica no histórico, mas muda a cada evento da nota (ciência,
  XML liberado) e por isso não marca mudança sozinha;
- **XML retirado**: a geração anterior levou o XML e esta não leva (por exemplo,
  a nota passou a constar como denegada);
- **XML diferente**: o arquivo guardado não confere com o da geração anterior
  (não deve acontecer, porque o XML guardado não pode ser trocado). Uma nota pode
  ter mais de uma marca, separadas por ponto e vírgula;
- campo vazio: a nota continua igual.

O resumo também avisa quando um mês anterior já gerado mudou. Gere o pacote
inteiro novamente e envie à contadora; a lista identifica as diferenças.
O navegador confere o SHA-256 e o tamanho de cada XML com os valores do banco
antes de montar o ZIP, preservando os bytes UTF-8 do texto guardado. Se houver
divergência, nenhum arquivo é baixado. Falha depois do registro da geração
permite tentar de novo, com outro número de geração.

NF-e em que **todos** os meios de pagamento são 90 ficam guardadas como
**Sem pagamento: não gera conta a pagar**, pelo robô ou pelo envio à mão.
Entram no pacote, aparecem nas concluídas e não oferecem Conferir, não criam
compra e não contam no alarme. Uma recusa ainda sem arquivo continua pendente.
Notas com pagamento misto, 90 e outro meio, continuam no fluxo de contas a pagar.
A correção recupera apenas recusas antigas de sem pagamento que ainda estejam
autorizadas, completas na Focus e sem XML nem compra no ERP: o robô pode
baixá-las novamente na rodada seguinte.

Limites por geração: **500 notas e 20 MB de XML**. Acima disso, o servidor
recusa o pacote inteiro e não registra geração. O ZIP usa formato clássico,
sem compressão e sem biblioteca adicional; o navegador recusa mais de 65.535
arquivos ou 4 GB. Não há envio automático, coleta de eventos nem garantia de
guarda fora do banco. A conservação a longo prazo depende dos backups e da
retenção do banco; o ZIP baixado é uma cópia adicional.

Limite conhecido da comparação: se uma nota sai do mês depois de gerada (por
exemplo, o robô perde a data de emissão dela), o resumo conta a mudança, mas a
lista da geração seguinte só traz as chaves atuais e não aponta qual saiu. Se
era a única nota da empresa no mês, a empresa some do resumo daquele mês.

O aviso de busca automática não confirmada usa as empresas cadastradas e o último resultado
registrado da busca. Sem resultado ou com `sem_token`, não há cobertura
automática confirmada. Ele não consulta tokens e pode levar até a próxima
rodada para refletir uma troca de configuração. XML já guardado continua no
pacote mesmo se o robô for desligado depois.

Na leitura de produção de 08/12/2026, dez notas da RGF de novembro estavam
sem XML porque a SEFAZ não liberou a ciência no prazo. O pacote não recupera
esses arquivos: elas aparecem na lista com o motivo, até que um XML seja
obtido do fornecedor e enviado à mão. Nenhum documento fiscal real integra
os testes ou o seed desta funcionalidade.
