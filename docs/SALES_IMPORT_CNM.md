# SALES_IMPORT_CNM.md — Vendas do balcão, independente do PDV

**Natureza:** especificação da funcionalidade. O nome histórico do arquivo foi
mantido para não quebrar referências. Para saber o que já existe e o que ainda
falta, consulte [CURRENT_STATE.md](CURRENT_STATE.md).

O produto e o banco não dependem do Controle Na Mão: o CNM é somente o primeiro
adaptador. Cada PDV converte seu XLS ou CSV para o formato comum do ERP; trocar o
sistema de venda não troca as tabelas, o histórico nem os relatórios.

## Problema

O ERP ainda não tem integração com o PDV Controle Na Mão. Para calcular CMV, precisamos trazer vendas diárias para dentro do ERP com o máximo de automação possível sem depender, no primeiro momento, de API do PDV.

## Estratégia em fases

### Fase 1 — Núcleo seguro e upload manual padronizado

- Exportar CSV/Excel do CNM.
- Subir no ERP em `/relatorios/vendas-balcao`.
- A data e a loja vêm do nome padronizado, sem digitação.
- Mostrar prévia e bloquear divergência entre itens e total do relatório.
- Confirmar importação.
- Guardar o original em área privada e preservar versões substituídas.
- Distinguir dia faltante, loja fechada e zero venda.

Nomenclatura sugerida:

```text
CNM_JC_YYYY-MM-DD.xls
CNM_YYYY-MM-DD_JC.xls
```

### Fase 2 — Mapeamento e curva ABC

- Mapear manualmente por origem + loja + chave externa.
- Estados: vinculado, não mapear e pendente; sem inferir por nome e sem criar
  produto automaticamente.
- O vínculo escolhe o produto existente e a forma de venda (`un` ou `kg`).
  Uma correção exige motivo, fica auditada e reorganiza o histórico analítico
  sem alterar a linha original importada.
- Curva ABC pela receita líquida: A até 80%, B até 95%, C restante.
- Nomes diferentes ligados ao mesmo produto são somados; pendentes e itens
  marcados para não mapear continuam nos totais pelo nome do PDV.
- Mostrar quantidade como apoio e preço médio praticado; a unidade só fica
  conhecida depois do mapeamento.
- Abrir nos últimos 30 dias e mostrar buracos de cobertura sem tratá-los como
  venda zero. Domingo não é dia esperado da JC; abertura excepcional aparece
  normalmente quando houver arquivo.

### Fase 3 — E-mail ou pasta monitorada

- CNM exporta ou usuário salva arquivo em pasta padrão.
- Automação com n8n/Make/script local pega o arquivo.
- Arquivo vai para Supabase Storage.
- ERP cria importação pendente para revisão.

### Fase 4 — RPA

- Robô local abre CNM, exporta relatório e salva o arquivo.
- Usar apenas se o CNM não oferecer API/export agendado confiável.

#### Coletor local validado para JC

O fluxo gravado em 11/07/2026 confirmou:

- relatório `Vendas` exibido por `Produto`;
- local `Pane Salute` corresponde a `jc`;
- o botão XLS só habilita depois de selecionar o local e aplicar os filtros;
- o arquivo gerado é um `.xls` real e pode ser validado pelo leitor do ERP.

O coletor usa um perfil de Chrome dedicado em `storage/cnm/profile/`, ignorado
pelo Git. Usuário, senha, cookies e estado autenticado nunca entram no código.

Primeiro uso ou renovação da sessão:

```bash
npm run cnm:login
```

Na janela aberta, faça o login autorizado no CNM e pressione Enter no terminal
quando a tela inicial estiver disponível.

Download de uma data:

```bash
npm run cnm:download -- --date 2026-07-10
```

Para acompanhar visualmente ou investigar mudança de layout:

```bash
npm run cnm:download -- --date 2026-07-10 --headed
```

O resultado fica em:

```text
storage/cnm/downloads/CNM_2026-07-10_JC.xls
```

Ao repetir a mesma data, o coletor compara SHA-256. Arquivo idêntico é mantido
sem duplicação. Um arquivo diferente é preservado como `CONFLITO` e não
sobrescreve o anterior; `--replace` deve ser usado somente após revisão humana.
Se o CNM informar que outra exportação ainda está em processamento, o coletor
aguarda o intervalo exigido pelo site e tenta novamente uma vez.

Variáveis opcionais, sempre locais:

| Variável | Uso |
|---|---|
| `CNM_PROFILE_DIR` | Caminho do perfil autenticado dedicado |
| `CNM_DOWNLOAD_DIR` | Pasta dos relatórios brutos |
| `CNM_TIMEOUT_MS` | Limite de espera do CNM; padrão 60000 ms |
| `CNM_CHROME_PATH` | Executável do Chrome quando fora do local padrão |

Falhas salvam uma captura local em `storage/cnm/downloads/errors/`. Essa pasta
pode conter dados operacionais e não deve ser compartilhada nem versionada.

#### Robô no GitHub com usuário e senha (substitui a rotina do notebook)

Decisão de 2026-12-02: o download diário sai do Chrome do notebook, que falhava
com sessão expirada ou notebook desligado, e passa para o GitHub Actions, com
login por usuário e senha a cada execução. Só a JC: EX tem gestão própria e JA
está sendo vendida, e o faturamento delas não entra no da Pane.

- Fase 0 (prova, sem gravar nada): `.github/workflows/cnm-prova.yml` roda
  `scripts/cnm-prova.ts`, que entra no CNM, baixa um dia da JC e confere o XLS
  pelo leitor do ERP. Roda só pelo botão do GitHub e só com a versão
  integrada na `main`: código de branch nunca recebe a senha do CNM, e a
  senha só chega a dois passos: a conferência dos segredos, antes de baixar
  qualquer código, e o que roda o robô; a instalação de pacotes não a
  enxerga. Os segredos `CNM_USER` e
  `CNM_PASS` ficam no ambiente `cnm` do GitHub (Settings → Environments),
  restrito à branch `main`; sem eles, a prova é pulada com aviso. A trava do
  ambiente é o que impede um arquivo alterado numa branch de ler a senha.
  Crie e restrinja o ambiente antes de cadastrar os segredos: se o primeiro
  uso o criar sozinho, ele nasce sem trava.
- Fases seguintes: importação direta pelo mesmo `confirm_sales_import` da
  tela, com um usuário "robô CNM" que só importa vendas da JC; busca dos dias
  faltantes nos últimos 35 dias, sem domingo; agendamento às 6h de Brasília
  e e-mail quando o login falhar ou um dia não importar. Arquivo diferente
  para um dia já importado nunca é substituído pelo robô: vira aviso.

Comportamento do login (`src/integrations/cnm/login.ts`):

- campos `#emailLogin` e `#senhaLogin`; o Enter não envia, o robô clica em
  "Entrar" e lê a resposta de `Usuario/login` (`tipo: "danger"` é recusa,
  reportada com texto fixo, sem repetir o que o servidor escreveu);
- o aviso "Usuário já autenticado... clicando em USAR AQUI a outra conexão
  será finalizada" aparece em **todo** login do CNM, mesmo sem ninguém mais
  conectado (teste do Rodrigo em 2026-12-09). Não é sinal de conflito: faz
  parte do fluxo normal. Pelo JavaScript público da tela de login, o CNM
  compara o número de aparelho guardado no navegador (`sessao_usuario_cnm`)
  com o da última sessão do usuário, e a própria tela de login limpa o
  armazenamento do navegador quando abre e sorteia um número novo; depois de
  "Sair", a sessão fica vazia e o aviso também aparece. Por isso o número fixo
  que o robô grava (`CNM_DISPOSITIVO`, padrão no código) não chega ao
  servidor;
- com a marcação de usuário exclusivo `CNM_USUARIO_EXCLUSIVO=sim`, definida
  só no passo do robô em `.github/workflows/cnm-prova.yml`, o robô clica em
  "Usar Aqui" (no máximo uma vez por execução) e segue o login, venha o aviso
  pela tela, atrasado depois da troca de rota ou pela resposta do servidor.
  Como o usuário do robô no CNM é exclusivo dele, isso só derruba outra
  sessão do próprio robô. Sem a marcação, o robô cancela o aviso e falha com
  `usuario_em_uso`: proteção para quem um dia apontar o robô para um login
  compartilhado por pessoas. Nunca marque um login compartilhado;
- antes de clicar, o robô confere que a caixa de limite de usuários não está
  aberta e arma a espera pela verificação que o CNM faz no servidor
  (`Usuario/verificaUsuarioLogado`); depois do clique, só lê a tela quando
  essa resposta chega. Sem resposta em 10 segundos, o robô para, porque não
  sabe se o CNM ainda vai abrir a caixa de limite;
- o robô só clica em "Usar Aqui" depois que a caixa de aviso fica pronta
  (classe `visible` do SweetAlert, cerca de meio segundo depois de abrir).
  Clique antes disso fecha a caixa sem rodar a ação do botão, e o CNM nem
  pede a verificação: foi o que parou a prova de 09/12/2026 na `main`
  (`usar_aqui_falhou` com o clique marcado);
- o login só conta como feito se, depois de uma pausa de 3 segundos, a
  leitura da tela inteira (caixa de limite, aviso de usuário, aviso de erro
  e tela de login) continuar dizendo que entrou. Leitura que falha não
  confirma a entrada;
- depois do "Usar Aqui", aviso que volta, botão que não aparece, aviso de
  erro, tela que não pôde ser conferida antes do clique, verificação sem
  resposta ou entrada não confirmada viram `usar_aqui_falhou`, com texto fixo;
- se o CNM abrir a caixa de limite de usuários conectados da empresa
  (`#desconectarUsuariosTitle`), que oferece desconectar outras pessoas, o
  robô não mexe nela e falha com `limite_usuarios`, com ou sem a marcação,
  antes do clique ou depois dele;
- ao terminar, com ou sem sucesso, o robô clica em "Sair" do menu do usuário
  (`mactrl.logout()`), em até 15 segundos e só se ainda couber no prazo
  geral, sem mudar o resultado da prova. O resumo público mostra
  `usarAquiClicado` e `sairClicado` (este, verdadeiro quando o CNM mandou o
  pedido de saída ao servidor). O coletor local (`npm run cnm:download`) não
  usa este login;
- o repositório é público: a saída da prova mostra só etapas e contagens,
  sem valores, produtos, arquivo baixado ou captura de tela. Mensagem de erro
  só aparece quando foi escrita pelo robô (`publicCnmFailure`); erro do leitor
  de planilha, que cita produto e faturamento, mostra só o código. Bibliotecas
  que escrevem no console por conta própria (o leitor de planilha repete
  trechos de arquivo inesperado) ficam mudas durante a prova
  (`guardCnmPublicOutput`): o log recebe só o resumo, com a contagem dessas
  escritas em `escritasOcultas`. Erro solto fora do fluxo vira
  `erro_inesperado`, sem texto, e o prazo geral de 8 minutos encerra o
  processo mesmo com o navegador travado;
- se a página recarrega enquanto o robô lê o resultado do login, ele lê de
  novo na página nova até o prazo, em vez de dar o login por recusado, e
  registra o sinal `login_recarregou`. Página fechada para na hora. É a causa
  mais provável da prova de 09/12/2026 que parou em 5 segundos com
  `login_recusado`.

Montagem do relatório (`src/integrations/cnm/salesReportFilters.ts`), desde
09/12/2026:

- o robô usa a tela como a pessoa: período, painel "Filtros", "Exibir por:
  Produto" e só o local "Pane Salute" nas listas visíveis (Chosen), e o
  "Aplicar filtros" do painel. Antes ele forçava as listas escondidas sem
  abrir "Filtros";
- ao abrir, a tela já carrega o relatório do dia de todas as lojas e trava
  "Aplicar filtros" (classe `a-disabled`) até essa carga terminar. O CNM
  destrava num relógio fora do Angular, e a tela só redesenha no próximo
  clique de quem usa; se essa primeira carga falha, o botão nunca destrava.
  Numa cópia local da tela, montada com o código público do CNM e respostas
  falsas, o robô antigo passava com a primeira carga rápida e travava com ela
  lenta ou com erro: é a causa mais provável da parada `relatorio_indisponivel`
  de 09/12/2026, num passo de 46 segundos. Agora o robô fecha e reabre o
  painel até 5 vezes para a tela redesenhar e, se o botão continua travado, o
  aciona pelo próprio elemento e registra o sinal `aplicar_por_script`;
- a prova de 09/12/2026 às 16h17 parou em `abrir_filtros` depois de 79
  segundos: o robô preencheu o período (preencher não exige o ponto livre) e
  o clique em "Filtros" esperou o prazo inteiro. O robô entra pela tela
  inicial do CNM e chega ao relatório só trocando o endereço depois do `#!`,
  sem recarregar a página. Quando o administrador não tem o telefone
  verificado, a tela inicial abre a janela fixa "dados de contato"
  (`modal-dados-contato-wrapper`, que não fecha pelo fundo nem pelo Esc), e
  ela continua por cima do relatório. Na cópia local da tela, com essa janela
  aberta na chegada, o robô antigo repetiu a parada exata da produção: é a
  causa mais provável, ainda não vista na tela real. Agora o robô recarrega o
  relatório depois de chegar (passo `recarregar_relatorio`), o que começa a
  tela do zero, sem a tela inicial. Recarga que cai no login para com
  `sessao_expirada`; relatório que não volta, com `relatorio_indisponivel`. O
  robô nunca confirma nem fecha janela que não conhece;
- quando um clique no relatório falha, a parada traz em `clique` um retrato
  da tela de vocabulário fixo, sem texto da tela: `telaRelatorio` (endereço e
  painel do relatório presentes), `botao` (`ausente`, `oculto` ou `visivel`),
  `noCentro` (o que ocupa o ponto do clique: `proprio_botao`,
  `janela_dados_contato`, `aviso_sweetalert`, `janela_modal`, `fundo_modal`,
  `fora_da_tela`, `nada` ou `outro`), `camadas` (janelas, avisos e fundos
  visíveis) e `painelLargura`. Botão visível com clique recusado para com
  `clique_recusado`; botão que não aparece e painel que não abre depois do
  clique param com `relatorio_indisponivel`, em mensagens diferentes. Se a
  página não deixa ler a tela, a parada sai sem `clique` e a mensagem não
  aponta causa. O retrato olha o mesmo botão que recebeu o clique. O
  resumo da prova traz ainda as camadas vistas ao chegar ao relatório e logo
  depois da recarga (`camadas.chegada` e `camadas.recarga`);
- o pedido que o CNM manda ao servidor é conferido duas vezes, no relatório
  (`RelatorioVenda/listarRelatorio`) e no XLS (`RelatorioVenda/gerarExcel`):
  só serve agrupamento por produto (`P`), o dia pedido nas duas datas e
  exatamente um local, "Pane Salute". Lista de locais vazia, no CNM, quer
  dizer todas as lojas. Fora disso, o robô para com `filtro_divergente` antes
  de guardar o arquivo;
- cada parada traz o subpasso em `passo`, de vocabulário fixo, inclusive o
  prazo geral de 8 minutos e o erro fora do fluxo durante o relatório e o XLS:
  `abrir_login`, `enviar_login`, `resposta_login`, `usar_aqui`,
  `confirmar_entrada`, `tela_relatorio`, `recarregar_relatorio`, `periodo`,
  `abrir_filtros`,
  `exibir_por`, `local`, `aplicar`, `filtro_enviado`, `resposta_relatorio`,
  `botao_xls` e `gerar_xls`. O resumo da prova lista em `sinais` os desvios
  que o robô contornou (`login_recarregou`, `aplicar_por_script`), gravados no
  momento em que acontecem, para aparecerem mesmo se um passo seguinte falhar;
- o coletor local (`npm run cnm:download`) usa a mesma montagem do relatório.

### Fase 5 — API direta

- Só implementar se CNM oferecer API/documentação/credenciais oficiais.

Os dois nomes acima são aceitos porque a automação diária usa o primeiro e o
coletor local histórico usa o segundo. Ambos carregam a mesma data e loja, sem
digitação humana.

## Modelo conceitual

O schema real está nas migrations. Este bloco descreve somente os campos de
negócio e não deve ser usado como fonte literal para nomes de tabela ou coluna.

```sql
sales_imports (
  id uuid primary key default gen_random_uuid(),
  store text not null,
  source text not null default 'cnm',
  file_name text not null,
  file_hash text,
  period_start date not null,
  period_end date not null,
  status text not null default 'draft',
  imported_by text,
  imported_at timestamptz default now(),
  confirmed_by text,
  confirmed_at timestamptz,
  raw_summary jsonb
);

sales_items (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references sales_imports(id),
  sale_date date not null,
  sale_time time,
  store text not null,
  channel text,
  product_id text,
  product_source text,
  product_name_raw text not null,
  quantity numeric not null,
  unit_price numeric,
  gross_total numeric,
  discount_total numeric default 0,
  net_total numeric,
  payment_method text,
  raw_row jsonb
);

sales_product_aliases (
  id uuid primary key default gen_random_uuid(),
  source text not null default 'cnm',
  store text,
  raw_name text not null,
  product_id text not null,
  product_source text not null,
  confidence numeric,
  approved_by text,
  approved_at timestamptz default now(),
  unique(source, store, raw_name)
);
```

## Regras críticas

- Não confirmar importação com produto sem vínculo se o item impactar CMV.
- Bloquear duplicidade por loja + data + hash de arquivo.
- Permitir substituir importação, mas com log.
- Guardar linha bruta em JSON para auditoria.
- Nunca usar dados de venda para alterar preço automaticamente.
- A importação também nunca altera estoque ou custo.
- Uma origem + loja + tipo + data possui uma versão ativa. Mesmo hash é
  idempotente; arquivo diferente exige motivo e preserva o anterior.
- O cabeçalho financeiro precisa ser específico; a coluna genérica `Valor` não
  é aceita como total líquido.
- A primeira conferência ocorre no navegador. O banco recalcula totais, valida
  formato, data, duplicidade e permissões, mas não relê o XLS; essa fronteira de
  confiança fica explícita até existir processamento controlado no servidor.
- Se a confirmação falhar depois do envio, o arquivo permanece privado e não
  cria venda. A limpeza de arquivos órfãos fica para um processo posterior que
  use a API oficial do Storage; o banco não apaga diretamente sua tabela interna.

## Baixa de estoque para kits (exceção estreita)

A importação em si nunca altera estoque ou custo. Mas quando um item vendido
é vinculado a um produto `kind='kit'` (PR #406, 2026-09-16), o sistema passa a
debitar automaticamente os componentes físicos do kit (`bread_movements`,
`reference_type='venda_kit'`), rastreável até a venda de origem. Nenhum outro
caminho (encomenda, PJ, romaneio) tem baixa própria.

Essa baixa é **controle operacional do que foi vendido e descartado**, não
insumo do CMV: o custo real continua vindo só do inventário periódico (ver
`lessons.md`). Desde 2026-09-20 (migration `20260920152945`), a baixa também
fica **fixada no momento em que foi gerada**: editar a composição de um kit
por si só (`product_components`) não reescreve mais os movimentos de vendas
já confirmadas. Antes disso, corrigir uma receita reescrevia o histórico de
todas as vendas daquele kit e podia mudar o saldo mostrado em
`/estoque-paes` sem nenhuma venda ou produção nova.

A baixa de uma venda ainda muda de novo quando o **evento da própria venda**
muda: confirmar uma substituição, restaurar uma versão anterior do dia ou
trocar o vínculo produto↔venda continuam regerando a baixa com a composição
vigente naquele momento. Só a edição isolada da receita, sem nenhum desses
eventos, é que deixou de tocar vendas já confirmadas.

## O preço praticado vem daqui (decisão de 2026-09-03)

O ERP não guarda preço de venda de varejo e **não vai passar a guardar**: o
preço tem um dono só, que é o PDV. O que este relatório traz, além da
quantidade, é **por quanto cada item foi vendido**, e é essa a fonte do preço
praticado.

Consequências para esta importação:

- o vínculo entre o item do CNM e o produto do catálogo deixa de ser só uma
  regra de CMV e passa a ser também o que permite calcular **margem por item**,
  inclusive dos produtos de revenda, que hoje não têm preço em lugar nenhum do
  ERP;
- o preço observado é **registro do que aconteceu**, nunca alteração de
  cadastro, o que continua respeitando a regra acima de não mexer em preço
  automaticamente;
- o preço sugerido, que é outra coisa, vive em
  [FORMACAO_DE_PRECO.md](FORMACAO_DE_PRECO.md). Comparar o sugerido com o
  praticado é o que gera o aviso de reajuste.
