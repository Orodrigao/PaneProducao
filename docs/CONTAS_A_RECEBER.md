# CONTAS_A_RECEBER.md — Plano do módulo

**Natureza:** plano de funcionalidade nova, dividido em fases.
**Status (2026-10-30):** fases 0 a 4D e as fases 1 a 3 da Tabela Buck (6A) no
ar; a fase 5 (extrato por cliente e atrasados por faixa) e a faxina de tabelas da
fase 6 seguem sem data. Descoberta concluída em 2026-08-07.
Revisado em 2026-08-10 contra o checklist padrão de contas a receber; quatro
lacunas incorporadas por decisão do Rodrigo (decisão 9).
Fase 0 concluída em 2026-08-11 (seed no PR #202, smoke no PR #208).
Fase 1 concluída em 2026-08-10 (PR #206). A dependência da fase 2 sobre o
molde corrigido de contas a pagar foi satisfeita pelo PR #209.

**Revisão de 2026-08-13 — a fase 2 foi reescrita.** Entre 12 e 13 de agosto o
módulo Financeiro foi ao ar (livro-caixa, contas a pagar alimentando o livro,
recorrências, transferências e cartão de crédito). A fase 2 tinha sido
planejada antes disso e não previa o livro. As mudanças estão na decisão 10 e
na própria fase 2; o restante do plano segue valendo.
**Nível de risco:** ALTO — dinheiro, permissões, RLS e migration.
Aprovação é **fase a fase**, nunca do plano inteiro de uma vez.

Para o estado real do sistema consulte [CURRENT_STATE.md](CURRENT_STATE.md).
Código, migrations e testes vencem este documento em caso de divergência.

## Condições da nova jornada PJ (08/09/2026)

Recorte autorizado por Rodrigo após a aprovação da PR #339: corrigir vencimento
com justificativa e dividir uma cobrança inteira, sem pagamentos, em parcelas.
A ficha PJ concentra essas ações; Contas a Receber direciona os pedidos inscritos
para ela. Os pedidos da rotina anterior mantêm seu contrato existente.

Mudar apenas datas conserva a liberação vigente e os pagamentos. Se uma correção
na quantidade já bloqueou a saída, mudar a data não a libera. Parcelas usam a
entrega/coleta combinada como início e o vencimento acordado como limite; os
centavos restantes ficam na primeira. Cada parcela pode ter seu vencimento
corrigido, respeitando o vencimento original e até um ano do faturamento.
Uma nova revisão de quantidades preserva o número de parcelas e as datas
originais/efetivas. Pagamentos ativos impedem substituir as cobranças.

Expedição não recebe valores nem histórico dos acordos. Elis e o substituto
explicitamente autorizado precisam das permissões financeiras correspondentes.
Não há inscrição de pedidos reais nem concessão automática nesta entrega.
Devolução por Pix e crédito manual são a entrega seguinte, sem carteira de saldo.
## Problema

A mesma informação de cobrança é lançada em três lugares e a verdade não mora
em nenhum:

- **Bling** — cliente que pede nota: a Elis emite NF e boleto juntos por lá, e
  a cobrança fica registrada lá;
- **Pane ERP** — cliente que compra sem nota: ela lança aqui;
- **pagamento** — deveria ir para o CNM, mas ela registra no ERP e no Bling,
  porque o boleto sai do Bling.

O sintoma que provocou a decisão: ao montar o DRE, Rodrigo teve que buscar
faturamento em lugares separados e entregar a informação em partes.

**A dor é trabalho dobrado e informação espalhada, não inadimplência.**

## Decisão de arquitetura (Rodrigo, 2026-08-07)

- **CNM** passa a emitir somente nota fiscal;
- **boleto** é emitido pelo site do banco, fora de qualquer sistema;
- **Pane ERP** é o dono da verdade: quem deve, quanto, quando vence, se pagou;
- **Bling sai de cena.**

Consequência que reduz o projeto pela metade: **o ERP não emite nota nem
boleto.** Ele registra que existem e se foram pagos. Nenhum risco fiscal entra
neste módulo.

## Decisões de negócio já tomadas

Não reabrir sem evidência nova.

1. **Uma cobrança por pedido PJ.** Não há fatura consolidada para clientes PJ.
2. **Loja cliente junta as entregas da semana em uma conta só.** Essa conta
   nasce do romaneio, não de pedido PJ. A EX/Buck inaugurou o fluxo; a ampliação
   para JA está na seção "Loja cliente, fase 1" abaixo, com ativação separada.
3. **Vencimento sai de prazo fixo cadastrado em cada cliente.** Não há campo de
   vencimento no momento da cobrança; a exceção existe por uma ação separada de
   *corrigir vencimento*, com permissão própria e registro de quem mudou.
4. **Lançamento avulso sempre aponta para cliente cadastrado.** Sem nome livre —
   é o que faz o extrato por cliente fechar.
5. **O avulso é construído antes da geração automática.** A tela nasce
   funcionando sozinha; o Bling pode ser desligado ao fim da fase 2.
6. **A dívida aberta hoje entra pelo lançamento avulso**, digitada pela Elis.
   Não haverá importação de arquivo do Bling.
7. **Quem opera é a Elis, perfil `financeiro`**, no celular. Volume observado:
   cerca de 30 cobranças por mês, R$ 8 mil a R$ 19 mil.
8. **A cobrança de pedido PJ nasce do envio confirmado pela Expedição**, não de
   data de entrega no calendário. Decidido em 2026-08-07; substitui a decisão
   anterior de que o financeiro geraria a cobrança com um clique.
   - **Quem cria é o sistema, não a pessoa.** A ação protegida que registra o
     envio gera a cobrança dentro dela; a Expedição não recebe nenhuma
     permissão financeira e continua sem ver valores.
   - **Rede de proteção obrigatória:** lista de pedidos com entrega vencida e
     sem envio confirmado. É o que impede um esquecimento da Expedição virar
     faturamento perdido.
9. **A baixa registra o fato, não o clique (Rodrigo, 2026-08-10).** Quatro
   lacunas encontradas na revisão contra o checklist padrão do domínio, todas
   aprovadas:
   - a baixa pergunta a **data em que o dinheiro entrou** e o **valor
     recebido**, com padrão "hoje, valor da cobrança" para não atrasar o dia
     a dia;
   - a baixa registra a **forma de recebimento** (Pix, transferência, boleto,
     dinheiro);
   - existe **estorno de baixa errada**, com permissão própria, motivo
     obrigatório e registro de quem desfez;
   - toda cobrança **mostra a origem** que a gerou (pedido, romaneio ou
     avulso), com os itens.
   As lacunas eram as mesmas do contas a pagar, corrigidas lá em paralelo
   pelo Sol; a regra geral virou o roteiro de benchmark do PR #207.
10. **A cobrança recebida entra no livro-caixa (Rodrigo, 2026-08-13).** O
    módulo Financeiro subiu depois que este plano foi escrito, e o livro-caixa
    já nasceu com as categorias de receita `clientes_pj` e `buck_ex` vazias,
    esperando por este módulo. Quatro consequências, todas aprovadas:
    - **a baixa da cobrança escreve no livro na mesma transação** — ou o
      cliente é marcado como pago e o dinheiro entra no caixa, ou nenhuma das
      duas coisas acontece. É como a baixa de contas a pagar já funciona;
    - **a baixa pergunta em qual conta o dinheiro caiu**, e não só a forma
      (Pix, boleto, dinheiro). Sem a conta, o saldo por banco não fecha.
      Diferente do contas a pagar, onde a conta pertence à compra, aqui ela
      pertence à baixa: o mesmo cliente paga por Pix num mês e por boleto de
      outro banco no seguinte;
    - **a receita pesa no mês do faturamento, não no mês em que o dinheiro
      entrou.** Espelha a regra da despesa (decisão 6 de
      [FINANCEIRO.md](FINANCEIRO.md)): se o pão saiu em julho, a farinha dele
      já foi lançada como despesa em julho — a venda tem que contar em julho
      também, senão os dois meses mentem em direções opostas. As três datas
      ficam gravadas: faturamento manda no resultado, vencimento manda na
      lista de atrasados, recebimento manda no saldo da conta. Custo aceito:
      um mês já fechado pode mudar se uma cobrança antiga for lançada com
      atraso — o livro registra a correção como linha nova, nunca apagando a
      anterior;
    - **a tela é própria, `/contas-receber`**, espelhando `/contas-pagar`, e
      não uma aba de `/financeiro`. O `/financeiro` continua sendo o livro e o
      resultado; pagar e receber são as duas telas do dia a dia da Elis, com
      permissões separadas.

11. **Dois caminhos para a mesma cobrança (Rodrigo, 2026-08-13).** A decisão 8
    dizia que a cobrança nasce do envio confirmado pela Expedição. A medição em
    produção antes de implementar a fase 3 mostrou que isso não se sustenta:
    **116 pedidos PJ desde junho de 2026, 1 com envio confirmado** — 27 em
    junho (nenhum), 44 em julho (um) e 45 em agosto até o dia 13 (nenhum),
    somando R$ 47 mil. Construir só o caminho automático faria a cobrança
    deixar de nascer para quase todos os pedidos.
    - a cobrança continua nascendo **por dentro** da ação que confirma o
      envio, sem nenhuma permissão financeira para a Expedição;
    - **e** o financeiro passa a ter a lista de *entregues e ainda não
      cobrados*, marcando vários e gerando de uma vez;
    - os dois caminhos chamam a mesma função no banco, então valor,
      vencimento e travas não podem divergir;
    - **cliente sem prazo cadastrado não trava o envio.** A confirmação
      acontece, a cobrança não nasce, e o pedido fica na lista até alguém
      cadastrar o prazo. Travar a operação por causa de um campo do financeiro
      é acoplamento que quebra a padaria.
    Se o hábito da Expedição melhorar, o caminho automático assume sozinho e a
    lista esvazia — sem mudar nada no código.

12. **A cobrança aceita recebimento em pedaços (Rodrigo, 2026-08-14).** A Buck
    paga um pouco em Pix e um pouco em dinheiro, em dias diferentes. O modelo
    das fases 2 a 4 guardava um recebimento só e obrigava a Elis a registrar
    uma mentira: o valor cheio antes de ter entrado, ou nada.
    - vale para **qualquer cobrança**, não só a da Buck;
    - a cobrança ganha a situação **parcial**, e quanto entrou é sempre a soma
      dos pedaços ativos — nunca um campo que alguém escreve;
    - **cada pedaço vira um lançamento próprio no livro**, na conta e na data
      dele. A chave de origem aponta para o pedaço, não para a cobrança: o
      livro tem índice de um lançamento ativo por origem, e sem isso a segunda
      parcela não entraria no caixa;
    - o **estorno é de um pedaço**; cancelar exige que nada tenha entrado;
    - valor menor que o cobrado **deixou de significar desconto**: agora é
      recebimento parcial. O "restinho que nunca vem" segue sem solução, por
      decisão consciente — ver Fora do escopo.
    Feito enquanto produção tinha zero cobranças: nenhum dado a migrar.

13. **Dividir a fatura é decisão da cobrança, não do cliente (Rodrigo,
    2026-08-14).** Ha clientes que dividem quando a fatura sai alta e pagam de
    uma vez quando sai pequena. A primeira tentativa prendeu o parcelamento ao
    cadastro — plano fixo de 7/14/21 — e Rodrigo corrigiu no teste do preview:
    aquele mesmo cliente, num pedido pequeno, paga inteiro.
    - o cadastro mantém **um prazo básico**, como sempre teve;
    - o prazo básico é o **teto**: dividir em N distribui os vencimentos até
      ele. Cliente de 21 dias em 3 vezes vence em 7, 14 e 21;
    - o lançamento avulso escolhe à vista, 2x ou 3x;
    - a cobrança que **nasce sozinha** (envio confirmado, romaneio da Buck)
      nasce **inteira** — não há ninguém na tela para decidir. Para ela existe
      a ação de dividir depois, que reaproveita a cobrança original como
      parcela 1 e preserva o vínculo com o pedido que a gerou;
    - dividir exige cobrança em aberto, sem dinheiro dentro, e que não seja já
      uma parcela.

14. **A semana da Buck nasce para conferência (Rodrigo, 2026-09-13).** A fase 4
    entregou o botão "Gerar conta a receber" no Fechamento EX, e ele nunca foi
    usado: medido em produção em 13/09, 94 romaneios da EX desde 14/08 e zero
    cobranças `romaneio_ex`. A Elis imprime o fechamento, **ajusta o valor à
    mão** (pão que saiu sem romaneio, preço combinado fora da Tabela BUCK,
    acerto de saldo) e lança os recebimentos direto no livro-caixa. O cobrado
    ficou acima da conta do ERP em todas as semanas de agosto, e duas semanas de
    agosto caíram no resultado de setembro.
    - a cobrança **não nasce pronta**: cada semana fechada, de segunda a
      domingo, aparece sozinha no Contas a receber; a Elis soma os ajustes, cada
      um com motivo, e confirma. Cobrança sem conferência sairia errada quase
      toda semana;
    - a lista começa na semana de **31/08/2026**. As anteriores já estão no
      livro e não entram, para a receita não contar duas vezes;
    - romaneio sem conferência **não bloqueia**: boa parte dos romaneios da EX
      nunca é conferida, e a semana nunca apareceria. A tela avisa quantos são;
    - resto de semana anterior **não é ajuste**: continua em aberto na cobrança
      antiga, pelo recebimento em pedaços;
    - a cobrança guarda a **foto** das linhas dos romaneios e dos ajustes;
    - a receita da Buck **só entra no livro vinda do Contas a receber**. A
      trava fica na tabela do livro, e o estorno de lançamento antigo continua
      possível;
    - cobrança da Buck **não é dividida em parcelas**: a trava de período
      sobreposto recusaria a segunda parcela, e a Buck paga em pedaços.

15. **O que passa do saldo é juros, não venda (Rodrigo, 2026-09-14).** Até
    aqui, receber mais do que faltava lançava o valor cheio na categoria da
    cobrança. Leitura em produção em 14/09: 5 cobranças de pedido PJ recebidas
    de 1 a 4 dias depois do vencimento, com R$ 2,55 a R$ 23,07 a mais, cerca
    de R$ 57 somados dentro de Clientes PJ. Era juros de boleto atrasado.
    - a Elis continua digitando **o que entrou no banco**, sem campo novo;
    - o pedaço guarda duas partes: o que **abate a cobrança**, com teto no que
      faltava, e o que **passou**, como juros. O dinheiro é a soma das duas;
    - no livro, a venda segue na categoria da cobrança e no **mês do
      faturamento**; os juros vão para **Juros e multa recebidos**, no **mês do
      recebimento**. É a mesma escolha das compras (juros de boleto pago em
      Financeiras, PR #244): juro é consequência do atraso, não da venda;
    - recebido **até o vencimento**, valor a mais não é juros de boleto e quase
      sempre é digitação. A tela e o banco **avisam e pedem justificativa, mas
      não impedem**; o motivo fica no pedaço e na linha de juros do livro;
    - **quando parte da sobra não é juros:** a nova conferência de um pedido
      PJ pode deixar na mão do cliente um boleto maior que a cobrança atual,
      seja porque a liberação **reduziu a cobrança depois de pagamento**, seja
      porque **cancelou a emissão anterior e emitiu outra menor**. A diferença
      entre o maior valor já cobrado do pedido e o que está em aberto hoje,
      contando todas as parcelas, continua sendo valor do pedido, como antes, e
      só o que passar dela vira juros. A tela pergunta ao banco essa divisão
      antes do clique. Depois da saída física, a ficha PJ não oferece
      tratamento para essa diferença, como já acontecia antes desta decisão;
    - o estorno segue desfazendo o pedaço inteiro, juros incluídos. Pedaço
      anterior **não é estornado** enquanto um posterior carregar juros
      calculados sobre ele: a tela diz qual estornar primeiro;
    - a Buck continua **recusando** valor acima do saldo (decisão 14);
    - os 5 recebimentos antigos **ficam como estão**: corrigir exigiria
      escrever em produção, e o valor não justifica.

## Três origens, um único destino

| Origem | O que já existe hoje | O que falta |
| --- | --- | --- |
| Pedido PJ | pedido, preço travado na linha, envio confirmado pela Expedição | virar cobrança com vencimento e baixa |
| EX/Buck | agrupamento por período, preços da tabela BUCK, documento de cobrança impresso, travas de preço/unidade/quantidade | virar cobrança com vencimento e baixa |
| Avulso | nada | tudo |

As três desembocam na mesma lista de quem deve, quanto e quando.

## Fora do escopo

Registrado para o plano não inchar:

- emitir nota fiscal;
- emitir ou registrar boleto;
- integração automática com banco, Bling ou CNM;
- fatura mensal consolidada para clientes PJ;
- cálculo automático de juros, multa ou correção por atraso. O ERP não calcula
  quanto o cliente deveria pagar: o que entrou acima do saldo é separado como
  juros recebidos (decisão 15), e o que entrou abaixo é recebimento parcial
  (decisão 12);
- cobrança automática por WhatsApp ou e-mail;
- ~~pagamento parcial de uma cobrança~~ — **entrou em 2026-08-14** (decisão
  12), quando Rodrigo informou que a Buck paga em pedaços. O que era exclusão
  virou funcionalidade;
- renegociação de dívida;
- contas a receber do varejo das lojas — isso é caixa, não fiado.

## Bloqueio a resolver antes da fase 2

`CURRENT_STATE.md` registra que funcionalidade nova com dado financeiro deve
esperar a conclusão do hardening Auth/RLS. Contas a pagar entrou em agosto de
2026 mesmo assim.

**Ou a regra foi superada na prática e o documento está desatualizado, ou
contas a receber também deveria esperar.** Rodrigo decide antes da fase 2 —
que é a primeira a criar tabela financeira — e a decisão é registrada em
`CURRENT_STATE.md` na mesma tarefa. As fases 0 e 1 não criam dado financeiro e
não dependem dessa decisão.

### Gate técnico da fase 2

Revisado por Claude e por Sol (Codex) em 2026-08-07, de forma independente.
Os dois concordam que **esperar o hardening inteiro não é necessário** e que
as fases 0 e 1 podem seguir. Também concordam que a fase 2 exige um gate
próprio — e que "o padrão do contas a pagar parece correto" **não** serve como
gate, porque a revisão do Sol encontrou um defeito nesse próprio padrão (ver
achado 8 abaixo).

Atualização de 2026-08-13: o módulo Financeiro cumpriu este mesmo gate nas
fases que já foram ao ar, e o molde do livro-caixa
(`20260812115945_financeiro_livro_caixa.sql`) satisfaz sozinho os itens 2 a 7.
Copiar esse molde — e não mais o contas a pagar de agosto — é o caminho mais
curto e mais seguro para a fase 2.

A fase 2 só começa depois de:

1. proteção contra senha vazada ligada no Auth — **satisfeito**, confirmado em
   auditoria live somente leitura de 2026-08-11 (ver `CURRENT_STATE.md`);
2. `REVOKE` explícito de `INSERT`, `UPDATE` e `DELETE` para `anon` e
   `authenticated` nas tabelas novas;
3. `ENABLE` e `FORCE ROW LEVEL SECURITY` desde a criação;
4. grants explícitos apenas para a leitura necessária e para a execução das
   funções exatas, por assinatura;
5. `SECURITY DEFINER` com `search_path = ''`, dono controlado e sem acesso
   público;
6. valor, vencimento, autoria e status calculados e validados no banco, nunca
   aceitos prontos do navegador;
7. **criação, baixa e estorno em funções separadas, com `lancar`, `baixar` e
   `estornar` realmente independentes** — o defeito do achado 8 não se
   repete aqui;
8. chave idempotente com proteção contra chamadas concorrentes: repetir devolve
   a mesma cobrança em vez de erro de unicidade;
9. policies próprias em cada tabela filha, sem depender da visibilidade da
   tabela-pai;
10. teste direto por REST e RPC, não apenas pela tela (o GraphQL está
    desligado no banco desde 2026-10-24);
11. matriz no Preview com usuário sem permissão, financeiro autorizado, outra
    loja e administrador, afirmando que escrita direta na tabela falha.

Não é necessário limpar as 24 funções antigas antes. É necessário provar que
nenhuma função reutilizada pelo módulo novo abre caminho de leitura ou escrita
fora do escopo.

## Achados da auditoria que o plano precisa tratar

Levantados na descoberta, com evidência nos dados de produção:

1. **Relatório de Vendas PJ inflava o faturamento** em ~R$ 30 mil entre junho e
   julho de 2026, por multiplicar o tamanho do pacote duas vezes. Corrigido no
   PR #198, pré-requisito de todo o resto: cobrança gerada sobre conta errada
   cobra o cliente errado.
2. **Cliente duplicado com o mesmo CNPJ** — `NDCG - NIX` e
   `NDCG RESTAURANTE LTDA - Nix`, ambos `54.338.407/0001-52`, um com 3 pedidos e
   outro com nenhum. Vira dois extratos para o mesmo pagador.
3. **Seis clientes sem CNPJ cadastrado.**
4. **Editar um pedido PJ apaga e recria as linhas** (`delete` seguido de
   `insert` em `src/app/pedidos-pj/page.tsx`). Qualquer cobrança apontando para
   elas quebra. Tem que mudar antes da fase 3.
5. **O Banco Preview não tem cliente, tabela de preço nem pedido PJ**, e nenhum
   dos testes de navegador cobre Pedidos PJ. Hoje é impossível testar cobrança
   antes de ir ao ar.
6. **22 tabelas de preço ativas para 32 clientes**, 18 delas atendendo um único
   cliente, com cópias e nomes repetidos. Sem histórico de preço nem vigência.
   Não bloqueia o módulo; tratado na fase 6.
7. **Entrega não existe como fato registrado.** O rótulo *entregue* na lista de
   Pedidos PJ é deduzido de a data de entrega já ter passado, e o relatório de
   Vendas PJ soma pela data em que a entrega estava agendada. Nenhum dos dois
   olha para algo que aconteceu. O único fato registrado é a Expedição marcar
   *Enviado* — e ela marcou **1 pedido em 93** desde julho de 2026.
   Daí a decisão 8 e a rede de proteção que ela exige: se o hábito da Expedição
   não mudar, a cobrança para de nascer. Esse é o principal risco operacional
   do módulo, e ele não é técnico.
8. **Corrigido na tarefa própria de Contas a Pagar (PR #423, 2026-09-19):**
   `create_manual_payable` aceitava `p_paid = true`, marcava a conta como
   quitada e não alimentava o livro-caixa. A porta antiga passa a aceitar
   somente conta em aberto. Conta já paga precisa usar a operação completa,
   que exige `contas_pagar.lancar` e `contas_pagar.baixar`, classifica e
   registra a baixa no livro. O teste de banco prova os dois perfis, a ausência
   de gravação pelas tentativas recusadas e o lançamento financeiro pelo
   caminho correto. O achado permanece aqui como exemplo de que "a função
   valida permissão" não equivale a "as responsabilidades estão separadas".
9. **`request_id` protege contra repetição, mas não contra simultaneidade** —
   também achado do Sol. Duas chamadas ao mesmo tempo produzem erro de
   unicidade em vez de devolver o mesmo registro. O módulo novo trata isso no
   item 8 do gate técnico.

---

# Fases

Cada fase cabe em uma conversa e termina testável no navegador.

## Fase 0 — Dados de teste de Pedidos PJ no Banco Preview

**Concluída em 2026-08-11.** Seed pelo PR #202; smoke de navegador pelo
PR #208. O smoke rendeu dois consertos no cenário de teste: o financeiro
fictício estava sem as rotas (/pedidos-pj, /relatorios) e sem a permissão
`pedidos_pj.acessar` — o tripé rota/permissão/RLS valia só em uma perna.

**Objetivo:** poder testar cobrança no preview antes de qualquer coisa ir ao ar.

**Escopo — entra:**

- semear em `supabase/seed.sql`: clientes fictícios com prazo de pagamento,
  uma tabela de preço, e pedidos PJ cobrindo pedido em aberto, pedido enviado,
  pedido cancelado e pelo menos um item com pacote maior que 1;
- um teste de navegador cobrindo Pedidos PJ com o perfil financeiro.

**Não entra:** mudança de schema, de tela ou de permissão.

**Depende de:** nada. Pode começar imediatamente.

**Arquivos prováveis:** `supabase/seed.sql`, `test/browser/auth.smoke.spec.ts`.

**Riscos:** seed que grava e não limpa quebra a repetição do CI — foi
exatamente o problema corrigido no PR #199 do Codex. O teste novo é **somente
de leitura**.

**Critérios de aceite:**

- o preview mostra pedidos PJ e o relatório de Vendas PJ mostra total diferente
  de zero;
- o teste de navegador passa **duas vezes seguidas sem reconstruir o banco**;
- `Banco Preview` e `CI Banco` verdes.

**Testes:** financeiro JC abre `/pedidos-pj` e vê a lista; abre
`/relatorios/pj` e o total bate com a soma dos pedidos semeados.

**Recuperação:** seed é reaplicado a cada reconstrução do Preview; reverter o
arquivo devolve o estado anterior. Não toca produção.

## Fase 1 — Prazo de pagamento e higiene do cadastro de clientes

**Objetivo:** o cliente passa a carregar o prazo que ele paga, e o mesmo CNPJ
deixa de virar dois clientes.

**Escopo — entra:**

- coluna de prazo de pagamento em dias em `customers`, com padrão e limite;
- unicidade de CNPJ ignorando pontuação, com recado claro na tela;
- unificação do cliente NDCG duplicado, preservando os pedidos existentes;
- campo de prazo na tela de Clientes.

**Não entra:** limite de crédito, bloqueio por inadimplência, endereço de
cobrança, e-mail de cobrança. Entram só se a operação pedir.

**Depende de:** fase 0, para poder testar no preview.

**Arquivos e tabelas prováveis:** migration nova em `supabase/migrations/`,
`src/app/clientes/page.tsx`, `public.customers`.

**Riscos:** o índice de unicidade falha se existir duplicata no banco — a
migration precisa **unificar antes de criar o índice**, na mesma transação, e
os pedidos do cliente removido precisam ser reapontados. Migration é só ida:
erro aqui se corrige com migration nova.

**Critérios de aceite:**

- o cadastro mostra e salva o prazo de pagamento;
- tentar salvar um CNPJ já usado mostra recado claro e não grava;
- NDCG passa a ser um cliente só, com os 3 pedidos preservados e visíveis;
- clientes sem CNPJ continuam funcionando (o campo segue opcional).

**Testes:** admin e financeiro criam e editam cliente; perfil sem acesso a
`/clientes` continua bloqueado. `CI Banco` e `Banco Preview` verdes.

**Recuperação:** migration nova. A unificação do NDCG precisa registrar no
próprio arquivo qual id foi preservado e qual foi absorvido.

## Fase 2 — A tela de Contas a receber e o lançamento avulso

**Reescrita em 2026-08-13** para nascer ligada ao livro-caixa (decisão 10).
**Concluída em 2026-08-13 (PR #232),** testada por Rodrigo no preview. O teste
dele encontrou dois defeitos que os automáticos não pegaram: a origem nova sem
nome na tela do Financeiro e a baixa sem evidência visível quando a receita cai
em mês anterior — ver `lessons.md`.

**Objetivo:** existir um único lugar que responde quem deve, quanto e quando —
e o Bling poder ser desligado. Ao dar baixa, o dinheiro aparece no caixa sem
ninguém digitar de novo.

**Escopo — entra:**

- tabelas de cobrança e de eventos, copiando o molde do **livro-caixa**
  (`20260812115945_financeiro_livro_caixa.sql`), não o do contas a pagar de
  agosto: portas fechadas por padrão e abertas uma a uma, permissão conferida
  por função auxiliar em `private`, registro imutável (corrigir é estornar e
  relançar, nunca alterar) e trava contra toque duplo por `request_id`;
- **três datas gravadas na cobrança**: faturamento (manda no resultado do
  mês), vencimento (manda na lista de atrasados) e recebimento (manda no saldo
  da conta);
- permissões granulares próprias: `contas_receber.acessar`, `.lancar`,
  `.baixar`, `.estornar`, `.cancelar` e `.corrigir_vencimento`;
- ações protegidas no banco (`SECURITY DEFINER`, `search_path = ''`, grants
  explícitos por assinatura), com escrita **somente por elas** — nunca direto
  na tabela;
- RLS forçada em todas as tabelas novas desde a criação, com policy de leitura
  por permissão;
- **a baixa escreve no livro-caixa na mesma transação**, na categoria
  `clientes_pj` (ou `buck_ex`, conforme a origem), com competência no mês do
  faturamento e `source = 'contas_receber'` apontando para a cobrança;
- **o estorno da baixa estorna o lançamento do livro junto**, pelo mesmo
  caminho — sem isso a baixa errada sai da cobrança e fica no caixa para
  sempre;
- tela `/contas-receber`: lista de quem deve, com atrasados e a vencer em
  destaque; lançamento avulso; baixa com data do recebimento, valor recebido,
  forma de recebimento **e conta que recebeu** (padrão: hoje, valor da
  cobrança); estorno de baixa com motivo; cancelamento com motivo; correção de
  vencimento; cada cobrança mostra a origem que a gerou (decisão 9);
- rota derivada da permissão granular, como já é feito em `/pedidos-pj`, **e o
  link no menu** — sem ele a tela existe e ninguém chega (lição
  `tela-nova-precisa-do-menu`).

**Não entra:** geração automática a partir de pedido ou romaneio (fases 3 e 4),
extrato por cliente (fase 5), pagamento parcial.

**Depende de:** fase 1 (o vencimento vem do prazo do cliente) e do módulo
Financeiro no ar — satisfeito. A dependência antiga do molde corrigido do
contas a pagar deixou de existir: o molde agora é o do livro-caixa.

**Arquivos e tabelas prováveis:** migration nova; `src/app/contas-receber/`;
`src/lib/receivables.ts` e testes; `src/lib/auth.ts` para a rota;
`src/components/Nav.tsx` para o menu; testes pgTAP em `supabase/tests/`.

**Riscos:**

- **dar baixa não pode exigir duas permissões.** A Elis terá
  `contas_receber.baixar`; se a função também exigisse `financeiro.lancar`,
  ela travaria na hora de usar. O contas a pagar já resolveu assim: a baixa
  confere só a permissão dela e escreve no livro por dentro
  (`record_payable_installment_payment`);
- os quatro planos de acesso (`DEFAULT_ROUTES_BY_ROLE`, `allowed_routes`,
  `app_user_permissions` e o menu do `Nav`) precisam concordar, senão a Elis
  fica com o checkbox marcado e sem conseguir abrir a tela;
- valor é dinheiro: validar no banco, não só na tela — a lição
  `validar-tambem-na-saida` nasceu de um erro de R$ 190 mil;
- lançar duas vezes a mesma cobrança. Toda ação de criação carrega
  identificador próprio e repetir devolve a mesma cobrança, sem duplicar;
- **redefinir função compartilhada do Financeiro** (por exemplo
  `reverse_finance_entry`) apaga em silêncio melhoria recente de outro agente
  — lição `funcao-de-banco-redefinida-perde-melhoria-recente`. Se a fase
  precisar tocar uma função existente, partir da definição mais recente e
  provar por diff que a única diferença é a pretendida.

**Critérios de aceite:**

- a Elis lança uma cobrança avulsa escolhendo cliente, valor, descrição e data
  de faturamento; o vencimento aparece calculado do prazo do cliente;
- a lista mostra o que está atrasado e o que vence nos próximos dias;
- a baixa registra quem deu, a data em que o dinheiro entrou, o valor
  recebido, a forma e a conta — com os padrões preenchidos, dá para baixar em
  dois toques;
- **dar baixa faz o valor aparecer no livro-caixa**, em Clientes PJ, no mês do
  faturamento, com a mesma quantia;
- estornar uma baixa exige motivo, devolve a cobrança para aberta, **tira o
  valor do livro** e registra quem desfez;
- o cancelamento exige motivo;
- cobrança já recebida não pode ser cancelada sem estorno antes;
- repetir a ação (toque duplo, recarregar) não duplica nem corrompe;
- **um perfil sem a permissão é bloqueado pelo banco**, não apenas pela tela.

**Testes — matriz obrigatória:** financeiro JC (deve conseguir lançar, baixar e
cancelar) **e** vendas JA (deve ser bloqueado na tela e no banco). Um teste de
banco que percorre o ciclo inteiro — lançar, baixar, conferir o livro,
estornar, conferir que o livro voltou, tentar estornar de novo. Estados de
carregando, vazio, erro, sucesso e repetição. `CI Banco` e `Banco Preview`
verdes.

**Recuperação:** correção de banco é migration nova. A tela pode ser revertida
sozinha sem perder cobrança já lançada; o que não pode ser revertido sozinho é
a ponte com o livro — lançamento gerado lá se corrige por estorno, nunca por
apagamento.

## Fase 3 — Pedido PJ entregue vira cobrança

**Concluída em 2026-08-14 (PR #233),** testada por Rodrigo no preview, com a
decisão 11 substituindo o gatilho único da decisão 8. O teste dele expôs dois
defeitos que os automáticos não pegavam: o cenário do Preview semeado com
"hoje", que vencia à meia-noite, e — a partir de uma pergunta dele sobre
horário — o uso da data do servidor (UTC) em vez da data da padaria, que
jogaria a receita de um envio noturno do dia 31 para o mês seguinte. Ver
`lessons.md`.


**Objetivo:** acabar com a digitação repetida do que já está no sistema.

**Escopo — entra:**

- corrigir a edição de pedido PJ para **não apagar e recriar** as linhas;
- a cobrança passa a ser criada **dentro da ação protegida que confirma o
  envio**, com o valor calculado pela mesma conta da tela do pedido e validado
  no banco;
- uma cobrança por pedido: confirmar o envio de novo devolve a mesma cobrança,
  nunca uma segunda;
- **a data de faturamento da cobrança é a data do envio confirmado** — é ela
  que decide em que mês essa venda pesa no resultado (decisão 10);
- **lista de pedidos com entrega vencida e sem envio confirmado** — a rede de
  proteção contra o esquecimento da Expedição.

**Não entra:** dar qualquer permissão financeira à Expedição. Ela continua sem
ver preço, total ou cobrança; quem cria o registro é a ação do banco, não a
pessoa.

**Risco principal desta fase, e ele é operacional:** desde julho de 2026 a
Expedição marcou *Enviado* em 1 pedido de 93. Se o hábito não mudar, a cobrança
deixa de nascer e o faturamento some. A lista de entregas vencidas sem envio
confirmado é o que torna esse esquecimento visível todo dia — sem ela, esta
fase troca um problema de digitação por um problema de receita.

**Depende de:** fase 2 e do PR #198 já incorporado.

**Arquivos prováveis:** `src/app/pedidos-pj/page.tsx`, `src/lib/receivables.ts`,
`src/app/contas-receber/`, migration nova.

**Riscos:** pedido cancelado depois de virar cobrança; pedido editado depois de
cobrado. Ambos precisam de bloqueio explícito no banco.

**Critérios de aceite:**

- editar um pedido preserva as linhas e a cobrança ligada a ele;
- abrir a cobrança mostra o pedido que a gerou, com os itens (decisão 9);
- pedido enviado aparece na lista de pendentes de cobrança e sai de lá quando
  vira cobrança;
- o valor da cobrança bate **exatamente** com o total mostrado na tela do
  pedido;
- gerar duas vezes não cria duas cobranças;
- pedido cancelado não pode virar cobrança; pedido já cobrado não pode ser
  cancelado sem antes cancelar a cobrança.

**Testes:** financeiro JC gera; expedição JC não vê a ação; um pedido com
pacote maior que 1 confere o valor.

## Fase 4 — Conta da semana da EX/Buck

**Concluída em 2026-08-14 (PR #234),** testada por Rodrigo no preview. Duas
decisões tomadas na execução: a Buck passou a ter prazo de 15 dias (o cadastro
estava sem prazo e sem ele o sistema recusa cobrar) e o período é escolhido
livremente, com sobreposição barrada por trava de banco.

**Prazo atual, leitura de produção de 04/12/2026 informada no briefing:**
o cadastro da Buck tem **7 dias**. Os 15 dias acima descrevem a implantação,
não uma regra fixa. A cobrança sempre usa o prazo cadastrado no cliente.

O teste dele expôs que o Banco Preview grava o código das lojas em minúsculas
e produção em maiúsculas — a tela nunca teria encontrado a EX no ambiente de
teste — e que o perfil financeiro fictício não tinha permissão de ver
romaneios, embora a Elis a tenha em produção. Ao corrigir, apareceu também uma
fragilidade real: a conta escolhia uma loja EX com `limit 1` e ignoraria em
silêncio os romaneios de um segundo cadastro. Ver `lessons.md`.

**Dívida assumida:** a conta da Buck existe em `src/lib/romaneioBilling.ts` e
em `private.calcular_cobranca_buck`. São a mesma regra em duas linguagens e
precisam mudar juntas; a comparação de totais na geração é o alarme que dispara
se um lado mudar sozinho. **Atualização (Fase 6A, 16/10/2026):** o Fechamento
EX passou a ler a conta do banco; a versão do navegador sobrou só como reserva
enquanto a função nova não chega ao banco no deploy. **Desde a fase 3 da Tabela
Buck (23/10/2026)** a reserva saiu: a conta da Buck existe só no banco.


**Objetivo:** a cobrança semanal da Buck deixar de sumir na impressora.

**Escopo — entra:**

- ação na tela de Romaneios que transforma o período faturado em cobrança;
- **o valor é recalculado no banco**, a partir dos itens do romaneio e da tabela
  BUCK — o total vindo do navegador é apenas conferido, nunca aceito;
- as travas atuais (produto sem preço, unidade incompatível, quantidade
  suspeita) bloqueiam a geração, como já bloqueiam a impressão;
- um período já cobrado não pode ser cobrado de novo;
- **a data de faturamento é o último dia do período faturado**, e a receita cai
  em `buck_ex` no livro (decisão 10). Semana que atravessa a virada do mês pesa
  no mês em que o período fecha.

**Não entra:** mudar o documento impresso, o cálculo existente ou o fluxo do
romaneio.

**Depende de:** fase 2.

**Arquivos prováveis:** `src/app/relatorios/romaneios/page.tsx`,
`src/lib/romaneioBilling.ts`, migration nova.

**Riscos:** este é o fluxo do episódio dos R$ 190 mil. Recalcular no banco é
requisito, não preferência. Período sobreposto cobrado duas vezes é o segundo
risco e precisa de bloqueio no banco.

**Critérios de aceite:**

- gerar a cobrança da semana cria uma conta da Buck com o mesmo valor do
  documento impresso;
- abrir a cobrança mostra o período e os romaneios que a geraram (decisão 9);
- item sem preço ou com unidade incompatível impede a geração e diz o porquê;
- repetir a geração do mesmo período devolve a mesma cobrança.

**Testes:** financeiro JC gera; romaneio EX não vê a ação. Um período com item
sem preço tem que ser recusado.

## Fase 4B — Recebimento em pedaços

**Concluída em 2026-08-14 (PR #236),** testada por Rodrigo no preview. Nasceu
da decisão 12, fora do plano original: a informação de que a Buck paga
parcelado só apareceu quando a fase 4 ficou pronta.

**Escopo — entrou:** tabela `receivable_receipts`; situação `parcial`; um
lançamento no livro por pedaço; estorno por pedaço; cancelamento bloqueado com
dinheiro dentro; correção de vencimento liberada para cobrança parcial.

**Fica em aberto:** encerrar com desconto a cobrança que ficou faltando um
restinho. Aguarda acontecer na operação antes de ser construído.

## Fase 4C — Fatura dividida em parcelas

**Concluída em 2026-08-14 (PR #237),** testada por Rodrigo no preview. Nasceu
da decisão 13, fora do plano original.

**Escopo — entrou:** escolha de 1x/2x/3x no lançamento avulso; `split_receivable`
para dividir cobrança já existente; `installment_number`/`installment_count` na
cobrança; a trava de origem passou a considerar a parcela.

**O que o teste do Rodrigo mudou no meio do caminho:** a primeira versão
prendia o parcelamento ao cadastro do cliente. A migration foi **reescrita**, e
não corrigida por cima, porque a PR ainda não tinha sido integrada — ela só
existiu no Banco Preview, reconstruído do zero a cada envio.

## Fase 4D: semana da Buck a conferir

Nasceu da decisão 14, depois que a medição mostrou que o botão da fase 4 nunca
foi usado. Plano revisado de forma adversarial pelo Sol antes da aprovação; as
lacunas incorporadas estão na PR.

**Escopo, entra:**

- lista `public.list_buck_weeks_to_bill` com as semanas fechadas desde
  31/08/2026 ainda sem cobrança: valor dos romaneios, romaneios sem
  conferência, bloqueios e aviso de lançamento direto da Buck no livro;
- confirmação `public.create_buck_weekly_receivable` com ajustes
  (`receivable_adjustments`: pão sem romaneio com produto, quantidade e preço;
  preço combinado; acerto), no máximo 20 por semana e até R$ 5.000,00 cada;
- foto das linhas em `receivable_romaneio_lines`, com os itens de romaneio de
  origem e a quantidade usada (aceita ou enviada);
- uma regra só de soma: `private.calcular_cobranca_buck` passou a ler de
  `private.calcular_cobranca_buck_detalhada`;
- trava `finance_entries_guard_receita_buck` na tabela do livro;
- `split_receivable` recusa a origem `romaneio_ex`;
- a confirmação exige a impressão digital da composição que a tela mostrou:
  romaneio alterado depois de a tela abrir, mesmo sem mudar o total, pede nova
  conferência;
- recebimento de cobrança da Buck acima do saldo em aberto é recusado (o que
  passar pertence a outra semana). Clientes PJ seguem como antes;
- painel "Semanas da Buck a cobrar" em `/contas-receber`; a lista de cobranças
  mostra romaneios e ajustes da cobrança da Buck; o botão do Fechamento EX
  saiu; os formulários do Financeiro deixaram de oferecer a categoria da Buck.

**Não entra:** documento impresso da cobrança com os ajustes; aviso de romaneio
alterado depois de cobrado; desligar no banco a função antiga
`create_receivable_from_romaneio` (fica para uma PR própria, depois que o site
novo estiver no ar); corrigir os lançamentos diretos de agosto e setembro.

**Riscos:** receita em dobro entre a decisão e a trava entrar no ar, coberto
pelo aviso na lista; cliente e tabela da Buck continuam localizados pelo nome.

## Fase 5 — Extrato por cliente e lista de atrasados

**Objetivo:** responder em uma tela o que faltou no dia do DRE.

**Escopo — entra:**

- extrato por cliente: tudo que ele deve, deveu e pagou, com período;
- lista de atrasados por faixa de atraso;
- total a receber por período;
- exportação em CSV;
- campo de número da nota fiscal na cobrança, preenchido quando houver.

**Não entra:** gráfico, previsão de recebimento, régua de cobrança.

**Depende de:** fases 2, 3 e 4 — o extrato só é confiável quando as três
origens já alimentam a lista.

**Critérios de aceite:** abrir um cliente e ver o faturamento inteiro dele sem
consultar nenhum outro sistema.

## Fase 6 — Preço: histórico, vigência e faxina nas tabelas

**Objetivo:** poder responder quanto se cobrava de um cliente em uma data
passada, e parar de criar tabela nova a cada cliente.

**Escopo — entra:** histórico de alteração de preço; data de vigência;
arquivamento das tabelas duplicadas e das cópias.

**Depende de:** nada do módulo. Pode ser adiada sem prejuízo.

**Observação:** os pedidos PJ já gravam o preço praticado na própria linha,
então cobrança antiga deles não é afetada por mudança de tabela. A **Tabela
Buck era a exceção**: o romaneio não guarda preço, e a conta da EX era refeita
com o preço de hoje (ver Fase 6A).

## Fase 6A — Tabela Buck com data de validade

Nasceu de um caso real (15/10/2026): o Italiano subiu de 4,50 para 5,89 e o
Pão de Azeitonas de 9,50 para 12,32 em 09/10, o Italiano de Queijo e Orégano de
7,50 para 11,00 em 01/10, e o Fechamento EX de setembro mudou de valor. As
semanas de 21/09 e 28/09, confirmadas depois das trocas, saíram com o preço
novo (R$ 80,50 e R$ 257,44 a mais, pelo combinado de que o preço vale do dia da
troca). O acerto dessas duas semanas é decisão do Rodrigo, por ajuste manual.

Decisões do Rodrigo (15/10/2026): o preço novo vale a partir de uma data
escolhida por quem troca, já preenchida com hoje; sem data futura nesta versão;
a carga inicial usa o dia da troca no sistema; cobrança confirmada não muda.

**Fase 1 (migration `20261016131454_historico_preco_buck`):**

- `buck_price_history`, só de acréscimo: o preço de uma linha numa data é o
  registro mais recente com validade até aquela data. Leitura só para admin e
  financeiro;
- gatilho em `price_tier_items`: troca de um preço positivo por outro vale de
  hoje; primeiro preço (cadastro, 0 → X, reativação) preenche o período em que
  a linha ficou sem preço, para destravar semana parada; troca de unidade
  corrige o período vigente; remoção e exclusão tiram o preço de hoje em
  diante; mudar produto ou tabela de uma linha da Buck é recusado;
- a conta (`private.calcular_cobranca_buck_detalhada`) usa o preço do dia de
  cada romaneio e mostra uma linha por preço; a impressão digital da semana
  ordena também pelo preço;
- o Fechamento EX lê a mesma conta pelo `public.list_romaneio_ex_billing`
  (exige ler a Tabela Buck e os romaneios da EX). A conta em
  `src/lib/romaneioBilling.ts` ficou só como reserva para a janela do deploy
  (saiu na fase 3).

Plano das fases 2 e 3 revisto em 19/10/2026, depois de revisão independente:
a trava que estava na fase 3 subiu para a fase 2, para não existirem dois
caminhos de troca de preço ao mesmo tempo. Decisões do Rodrigo (19/10/2026):
fases 2 e 3 autorizadas até o ar; quem não tem acesso ao Contas a receber
(como a vendas da EX) continua vendo o Fechamento EX pelo preço do dia, sem o
valor cobrado.

**Fase 2 (migration `20261019122339_tabela_buck_troca_com_data`):**

- `public.trocar_preco_buck` é a única porta para mudar preço ou unidade de
  uma linha da Buck: admin e financeiro, valor positivo com até duas casas e
  até R$ 10.000,00, unidade, motivo (reajuste combinado, correção de
  digitação ou outro com texto) e "vale a partir de", nunca no futuro;
- a data mínima é por pão: dia seguinte à última cobrança confirmada que tem
  este pão (na foto ou com romaneio dele no período, porque a função antiga
  `create_receivable_from_romaneio` ainda cria cobrança sem foto); antes da
  primeira linha deste pão na Buck; e nunca antes de 07/09/2026, porque até
  ali a Buck foi acertada fora do Contas a receber.
  Por pão porque a lista do Contas a receber confirma semanas fora de ordem:
  uma semana parada por pão sem preço destrava mesmo com semana mais nova
  cobrada. Diferença de semana cobrada vai como acerto na próxima cobrança;
- a troca pega as mesmas travas de semana da confirmação semanal, da semana
  da data até hoje, e trava a linha antes de conferir. A função antiga
  `create_receivable_from_romaneio` pega as mesmas travas para o período antes
  de calcular (migration `20261020151500`): uma troca ao mesmo tempo ou termina
  antes e a cobrança já usa o preço novo, ou espera e passa a ver a cobrança na
  data mínima. As travas seguem uma ordem só (semanas em ordem crescente, depois
  a linha), em `private.buck_travar_semanas`;
- a troca exige a versão do preço que a prévia devolveu (o último registro do
  histórico do pão). Se outra pessoa trocou o preço depois da prévia, o banco
  recusa (código `PZ002`), nada é gravado e a tela recalcula a prévia e pede
  de novo a confirmação de variação, agora contra o preço novo;
- a troca é recusada quando o mesmo pão tem outra linha com preço na mesma
  unidade (duas opções de venda, ou pão legado e produto): o romaneio não diz
  a opção de venda, então a conta não separa as duas e usa uma pela ordem do
  id. Em produção, em 19/10/2026, o Brioche tinha duas linhas "un"
  (Hambúrguer a 1,37 e Forma a 8,50); as cobranças usaram 1,37 e a Forma
  nunca apareceu num romaneio da EX. Trocar o preço do Brioche exige antes
  remover da Tabela Buck a linha que a Buck não compra;
- `public.previa_troca_preco_buck` mostra antes de gravar a data mínima, o
  preço em vigor, as trocas que deixam de valer e, só deste pão, a
  quantidade e o valor antes e depois em cada semana em que ele saiu, com o
  aviso quando a conta dele fica com problema. A conta é a de verdade (a troca
  é aplicada e desfeita). Com preço e data, a prévia pega as mesmas travas da
  troca antes de ler, então o antes, o depois e a versão saem do mesmo estado.
  O resto da conta (romaneio conferido ou enviado, destino, ponte pão e
  produto, outra linha do mesmo pão) não passa por essas travas: a prévia tira
  um retrato de tudo o que a conta do pão lê antes de escolher as semanas e de
  novo no fim e, se mudou, refaz (até três vezes, depois pede para conferir de
  novo);
- trava no banco: gravação vinda da API que deixe linha da Buck com preço
  positivo diferente do que estava é recusada, assim como renomear, desativar
  ou trocar qual tabela é a Buck. Inclusão pela API na Buck entra sempre sem
  preço (inclusive a cópia de produto). Remover da tabela, zerar e mudar pacote
  seguem livres; remover uma de duas linhas duplicadas pode mudar o preço
  cobrado a partir de hoje, e a tela avisa. Uma linha da Buck não muda de
  identificador (nenhum papel) e, pela API, não nasce com o identificador de
  uma linha que já teve histórico: o histórico e a conta acham o preço pelo id
  da linha, e dois históricos no mesmo id concorreriam na conta. Migration grava direto como antes:
  correção futura de preço por migration deve gravar o registro do histórico
  com a data certa;
- na tela, a Tabela Buck mostra o preço com "desde dd/mm", o botão "Trocar
  preço" e o histórico de cada pão; nome, exclusão e "Ativa" ficam travados.
  O "desde" vem de `public.buck_precos_em_vigor` (último registro de cada
  linha) e o histórico de um pão é lido inteiro, em páginas, quando a pessoa
  abre: a API corta cada leitura em 1.000 linhas sem avisar.

**Fase 3 (migration `20261023173000_fechamento_ex_mostra_cobrado`):**

- o Fechamento EX lê `public.list_romaneio_ex_fechamento`, só de leitura, com
  a mesma permissão do `list_romaneio_ex_billing` (que continua como estava);
- para quem tem acesso ao Contas a receber, cobrança da Buck não cancelada
  aparece em "Já cobrado" com o que foi cobrado (rótulo "Cobrado", não
  "pago"): a foto das linhas e os ajustes da confirmação. Aparece inteira no
  período que contém o último dia dela (o domingo, na semana de segunda a
  domingo); em período que não o contém, a tela diz onde ela aparece. Cobrança
  feita pela função antiga, sem foto, aparece só pelo valor;
- os dias de uma cobrança nunca aparecem em "A cobrar", em período nenhum. "A
  cobrar" é a conta de sempre nos dias sem cobrança, pelo preço do dia; o
  total impresso "a cobrar" não inclui semana cobrada;
- o que mudou nos romaneios depois da cobrança aparece a parte, na semana dela,
  fora do valor cobrado: comparação item a item da foto com a conta de hoje.
  Romaneio lançado depois, ou quantidade que subiu, é "entregue depois, não
  cobrado"; item que saiu ou conferência que reduziu é "saiu do romaneio depois
  de cobrado". Troca de preço sozinha não entra (o cobrado é o da foto). A
  diferença, se for o caso, vai como acerto na próxima cobrança;
- quem não tem acesso ao Contas a receber (como a vendas da EX) vê o período
  inteiro pelo preço do dia, como antes, sem cobrança nenhuma;
- saiu a conta de reserva do navegador (`calculateRomaneioBilling`). Na janela
  do deploy, site novo com banco antigo mostra "O sistema está sendo
  atualizado", sem número e sem impressão.

---

## Ordem recomendada

`0 → 1 → 2` entrega o essencial: ao fim da fase 2 o Bling pode ser desligado e
a informação passa a viver em um lugar só. `3` e `4` tiram trabalho manual.
`5` entrega a visão que motivou o projeto. `6` pode esperar.

## Coordenação com o outro agente

O Sol (Codex) trabalhou em contas a pagar até o PR #197, incorporado em
2026-08-07. Áreas financeiras devem ser conferidas antes de cada fase: duas
frentes no mesmo fluxo são proibidas, sobreposição de área e não só de arquivo.

Atualização de 2026-08-13: o módulo Financeiro avançou muito entre 12 e 13 de
agosto (PRs #222 a #229) e **encosta neste plano**. A fase 2 daqui vai tocar
`finance_entries` e as funções do livro; a fase 4 do
[FINANCEIRO.md](FINANCEIRO.md) (o DRE) lê as cobranças daqui. Antes de começar
a fase 2, confirmar com Rodrigo que ninguém está mexendo no Financeiro ao
mesmo tempo — e lembrar que PR com migration segura a fila do Banco Preview
(lição `preview-compartilhado-nao-aceita-fila-paralela`).

## Loja cliente, fase 1

Decisão de Rodrigo em 04/12/2026: JA vendida usa a mesma cobrança semanal da
Buck. Esta fase prepara o fluxo. **JA permanece desligada em produção, sem
cliente e sem data de início.** Ligar exige outra fase, data do dono e migration
própria. As fases 1 a 4 foram autorizadas até produção pelo "Aprovo" da conversa
"JA vendida vira cliente"; isso não autoriza ativar JA. Integração e publicação
ficam com o coordenador após as provas obrigatórias.

O Financeiro confere cada semana encerrada em Contas a receber, identifica a
loja, vê os produtos pelo preço de cada dia e soma ajustes com motivo. O banco
soma de novo, confere a composição e guarda as linhas e os ajustes. Faturamento
no domingo, vencimento pelo prazo do cliente, receita da produção JC no mês em
que a semana fecha. Não há cálculo financeiro no navegador.

Decisões desta fase:

1. Uma única Tabela BUCK e um histórico de preços para EX e JA. Não nasce
   outra tabela nem outro cálculo de cobrança.
2. O cadastro `lojas_cliente` liga código de destino, cliente, categoria,
   origem, início e estado ligado/desligado. O código normalizado inclui todos
   os destinos ativos com esse código, preservando a conta histórica da EX sem
   escolher um cadastro duplicado ao acaso.
3. EX conserva `romaneio_ex`, `buck_ex` e início em 31/08/2026. JA usa
   `romaneio_ja` e a receita "Loja JA (cliente)", chave `loja_ja_cliente`.
   Cobranças antigas não são reescritas. Sobreposição é proibida por origem;
   lojas diferentes cobram a mesma semana e cancelar libera somente a própria.
4. A primeira semana vai do início cadastrado ao domingo seguinte; as demais
   vão de segunda a domingo. Vale `record_date`. Entregas anteriores ao início
   ficam fora. A consulta histórica antiga da EX continua incluindo períodos
   antigos, pois o Fechamento EX já a utiliza.
5. Falta de preço, unidade incompatível e peso acima de 10 kg bloqueiam no
   banco. Sem conferência, cobra a quantidade enviada e avisa; havendo
   quantidade aceita, usa a aceita.
6. Loja participa da identidade da requisição repetida e da impressão digital
   da composição. Repetir devolve a mesma cobrança; reutilizar a requisição
   para outra loja, período ou ajustes é recusado.
7. As funções antigas da Buck são mantidas para EX, inclusive rótulos,
   impressão digital e repetição de pedidos antigos. O novo site tenta as
   funções por loja; se a migration ainda não chegou e elas não existem, usa
   lista, prévia e confirmação antigas da EX. Outros erros mostram o motivo
   do banco. Isso cobre a publicação independente do site e da migration.
8. A data mínima para trocar preço considera a última cobrança não cancelada
   de qualquer loja que contenha o produto, pela foto ou por romaneio no
   período. Desligar a loja não remove a proteção. Prévia, troca e confirmação
   usam as mesmas travas de semana, pela segunda-feira, inclusive na primeira
   semana parcial.
9. JA também não parcela nem recebe acima do saldo. Sua categoria sai dos
   formulários do Financeiro e recusa lançamento direto no livro. Estornos
   de lançamentos antigos continuam possíveis.
10. Cadastro com RLS ligada e forçada, leitura por admin/financeiro com acesso
    ao Contas a receber e nenhuma escrita pela API. As portas novas exigem
    admin/financeiro e a permissão granular correspondente. Vendas de qualquer
    loja é recusado, mesmo com concessão granular indevida.

O seed liga JA com comprador fictício, prazo de 7 dias e início numa quarta de
semana encerrada. Há entregas anteriores ao início, quantidade aceita e enviada.
O pão do histórico fictício de planejamento também recebe preço na Tabela BUCK
para não bloquear essas semanas. A fixture antiga Buck mantém 15 dias para
preservar as provas históricas existentes; seu cadastro real tem 7 dias conforme
a leitura de produção de 04/12/2026 informada no briefing.

Fora desta fase: Fechamento EX/JA e romaneio (fase 2), pedido do comprador
(fase 3), caixa JA, sobras, alarmes e CMV (fase 4), ativação da JA (fase 5).
Nenhuma função pública de Fechamento EX, relatório de romaneio ou CMV muda.

Provas necessárias: testes antigos da Buck intactos; pgTAP novo de semana
parcial, independência por loja, repetição, cancelamento, foto/ajustes, receita
no livro e permitidos/bloqueados; casos F/G no teste concorrente para as duas
ordens entre troca e confirmação; navegador com Financeiro e Vendas,
persistência/releitura e compatibilidade do deploy. Banco e navegador dependem
do CI remoto e do preview da PR. Antes da integração: revisão independente,
CI Banco, Banco por PR, Usuarios do Banco por PR, navegador e demais checks
aplicáveis verdes, depois Verify/Check.

Recuperação: migration nova restaurando as definições anteriores se houver
regressão na EX, nunca editar migration aplicada. JA desligada limita os efeitos
em produção ao fluxo da Buck, que exige prova de regressão.

## Loja cliente, fase 2

Fechamento e Romaneio por loja cliente (migration
`*_fechamento_romaneio_loja_cliente`). Mesma autorização da fase 1: até
produção, **com a JA desligada**. Com a JA desligada, o Fechamento da EX (conta,
quem lê e quem vê o cobrado) fica idêntico. Na EX mudam só três correções do
Romaneio e do vínculo, descritas nas decisões 5 e 8: a reposição da Ciabatta vai
para a opção em kg (antes travava o salvar), o aviso da reposição de pão fora da
lista de ativos e a trava de unidade do vínculo de avulso.

Decisões desta fase:

1. O cadastro `lojas_cliente` ganha o destinatário impresso (`razao_social`,
   `cnpj`, `cidade`) e `cliente_desde`, o primeiro dia em que os romaneios
   contam como venda no Fechamento (nulo = início da cobrança). Loja ligada
   exige razão social e CNPJ. A EX recebe os dados que o site imprimia fixos
   e `cliente_desde` 01/01/2026: vendia à Buck antes da cobrança semanal, sem
   corte nos dados que já existem.
2. Uma loja é cliente num dia quando está ligada e o dia é igual ou posterior
   a `cliente_desde` (ou ao início). Antes da data da venda a JA era loja
   própria: o romaneio daquele dia segue as regras de loja própria.
3. Fechamento por loja em `/relatorios/romaneios`: a escolha de loja aparece
   quando a pessoa lê mais de uma. A EX continua na função de sempre
   (`list_romaneio_ex_fechamento`, mesmo corpo, agora embrulho da função por
   loja): mesma regra de quem vê o valor cobrado e nenhum corte de data. As
   outras lojas usam `list_loja_cliente_fechamento`, que corta os dias antes
   da venda, recusa loja desligada e só mostra o cobrado a admin e
   financeiro com o Contas a receber.
4. Quem lê o Fechamento de uma loja: a mesma regra da EX, com o código da
   loja. Admin e financeiro, ou quem tem Relatórios e ver Romaneio daquela
   loja, desde que veja o romaneio do destino. Em produção (leitura de
   07/12/2026), além da Elis, um perfil de vendas com Relatórios e Romaneio de
   todas as lojas lê o da EX hoje e passa a ler o da JA quando ela for ligada.
   Rever na fase 5, junto com a leitura dos preços: a Tabela BUCK só se abre
   para admin, financeiro ou quem tem Relatórios e ver Romaneio da EX. Quem
   lê só o Fechamento da JA vê o aviso de tabela não liberada: não vê os
   preços da tabela nem a lista de produtos para vincular avulso, mas continua
   vendo a conta do Fechamento (preço do dia e total de cada linha). Nenhum
   perfil de produção está nesse caso hoje.
5. Romaneio: Ciabatta só em kg, reposição do que não foi aceito (criada na
   conferência e baixada na saída seguinte do mesmo dia) e destinatário
   impresso valem para a EX, pelo código como sempre, e para loja cliente
   ligada no dia do romaneio. A tela lê `list_lojas_cliente_romaneio`, lista
   operacional sem cliente, categoria, prazo ou valor. Sem a função (janela do
   deploy), só a EX, como antes. A reposição da Ciabatta entra na opção em kg
   da tela: antes ela ia para uma linha que a tela não mostra e o salvar
   travava (em produção, duas reposições de Ciabatta da EX, em 28/07 e
   02/10/2026, foram canceladas). A correção vale para a EX também. Reposição
   de pão que saiu da lista de pães ativos não entra no romaneio e a tela avisa
   qual é e quanto, sem travar o fechamento.
6. Semana bloqueada no Contas a receber abre o Fechamento daquela loja já na
   semana (`?loja=&de=&ate=`), em vez do Romaneio.
7. Seed: a JA fictícia ganha destinatário fictício; o histórico de preço dos
   itens fictícios recomeça a cada seed. O teste concorrente da troca de preço
   apaga, antes de tudo, cobrança JA de rodada interrompida.
8. Vincular avulso ao produto cadastrado (`correct_romaneio_extra_item`) vale
   para loja cliente ligada no dia do romaneio, com a origem da cobrança da
   loja, a Tabela BUCK e as mesmas travas da semana. Como na EX, o vínculo só
   vale a partir do início da cobrança semanal da loja (`starts_on`): se a data
   da venda vier antes, os dias entre as duas aparecem no Fechamento, mas o
   sistema não os cobra e o avulso deles não recebe vínculo (a mensagem diz
   isso). Decidir na fase 5 se a JA terá esse intervalo. Para EX e JA, o
   produto escolhido precisa ser cobrado na mesma unidade que o avulso (kg ou
   un, pela regra do nome que a conta usa): o vínculo troca o nome sem converter
   a quantidade. O vínculo não cria reposição: o avulso conferido com falta
   fica sem reposição automática mesmo se for vinculado no mesmo dia, antes da
   próxima viagem (como na EX desde a PR 557). No Fechamento, a EX abre
   primeiro. Se a lista de lojas falhar, o Atualizar tenta de novo.

Fora desta fase: pedido do comprador (fase 3); caixa, sobras, alarmes e CMV
(fase 4); ligar a JA, com cliente, data, razão social e CNPJ reais e a
permissão do Contas a receber (fase 5). Nenhuma concessão de permissão ou rota
muda nesta fase.

Provas: pgTAP `fechamento_romaneio_loja_cliente` (cadastro, portas, paridade da
EX e de quem a lê, corte na venda, permitidos e bloqueados, loja desligada,
reposição e vínculo de avulso da JA ligada, antes da venda, desligada e com a
semana cobrada) e os testes antigos da EX sem mudança de asserção; Vitest das
regras novas, inclusive a reposição da Ciabatta na opção em kg e o aviso de
reposição fora do rascunho; navegador no
preview da PR (Fechamento JA e EX, impressão, bloqueados, Atualizar depois de
falha da lista de lojas e Ciabatta em kg no Romaneio da JA). O destinatário
impresso no Romaneio fica no Vitest das regras (`lojaClienteNoDia` e
`destinatarioDoCadastro`), sem roteiro de navegador.

Recuperação: reverter a PR do site e, se o banco também precisar voltar,
migration nova restaurando as definições anteriores. Só a migration não basta:
a tela nova do Fechamento lê `list_lojas_cliente_romaneio` antes de abrir a EX
e, se ela falhar por outro motivo que não a falta da função, a EX não abre (o
Atualizar repete a leitura). Com a JA desligada, o efeito em produção se limita
ao Fechamento EX, à reposição da EX e ao vínculo de avulso da EX, cobertos
pelos testes antigos.
