-- Dados deliberadamente ficticios para ambientes locais e Preview.
-- A fixture Buck conserva o prazo ficticio de 15 dias exigido pelas provas
-- historicas. Producao usa o prazo do cadastro (7 dias na leitura de 04/12).
-- Nunca executar com `--include-seed` em producao.
-- Contas com senha sao criadas pelo Supabase Auth na etapa de infraestrutura;
-- este seed apenas liga perfis/permissoes quando os e-mails ja existem.

-- Banco de teste nunca chama a producao pelo agendador. Migrations agendam no
-- pg_cron chamadas com o endereco de producao fixo (o relatorio diario de
-- contas a pagar, a cada 15 minutos); em Preview, banco por PR e CI essas
-- chamadas chegavam a producao com o segredo do cofre local e voltavam 401.
-- O job continua existindo, desligado, para o teste de banco conferir o
-- agendamento que producao usa. Producao nunca roda este seed.
do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select job.jobid
    from cron.job job
    where job.active
      and job.command like '%gohluceldchoitihrimw.supabase.co%'
  loop
    perform cron.alter_job(job_id := v_job_id, active := false);
  end loop;
end;
$$;

-- Producao grava o codigo do destino em MAIUSCULAS ('JC', 'JA', 'EX'). O seed
-- precisa reproduzir isso: quem compara o codigo sem normalizar passava em
-- producao e falhava no Preview. Atencao: `code` e o codigo do destino, e nao
-- se confunde com `app_user_permissions.scope`, `app_profiles.store` nem
-- `bread_movements.location` -- esses o banco guarda em minusculas de verdade.
-- O update abaixo deixa o seed idempotente num banco que ainda tenha a grafia
-- antiga; em banco novo nao faz nada.
update public.destinations set code = upper(code) where code <> upper(code);

insert into public.destinations (id, name, code, type, requires_conferencia, active)
values
  ('20000000-0000-4000-8000-000000000001', '[TESTE] Julio de Castilhos', 'JC', 'loja', false, true),
  ('20000000-0000-4000-8000-000000000002', '[TESTE] Jardim America', 'JA', 'loja', false, true),
  ('20000000-0000-4000-8000-000000000003', '[TESTE] Exposicao', 'EX', 'loja', true, true)
on conflict (code) do update set
  name = excluded.name,
  type = excluded.type,
  requires_conferencia = excluded.requires_conferencia,
  active = excluded.active;

insert into public.products (
  id, name, category, active, sort_order, unit, kind,
  is_fabricacao_propria, production_days, production_area
)
values
  ('10000000-0000-4000-8000-000000000001', '[TESTE] Bruschetta Brie', 'Bruschettas', true, 10, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000002', '[TESTE] Bruschetta de Alcachofra', 'Bruschettas', true, 20, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000003', '[TESTE] Bruschetta Gorgonzola', 'Bruschettas', true, 30, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000004', '[TESTE] Bruschetta Parma', 'Bruschettas', true, 40, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000005', '[TESTE] Pastinha de Azeitona', 'Pastas & Pesto', true, 50, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000006', '[TESTE] Pastinha de Frango', 'Pastas & Pesto', true, 60, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000007', '[TESTE] Pastinha de Manjericão', 'Pastas & Pesto', true, 70, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000008', '[TESTE] Pastinha de Tomate-Seco', 'Pastas & Pesto', true, 80, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000009', '[TESTE] Pesto Rosso', 'Pastas & Pesto', true, 90, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000010', '[TESTE] Pesto Verde', 'Pastas & Pesto', true, 100, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000011', '[TESTE] Pizza Redonda de Calabresa', 'Pizza Redonda', true, 110, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000012', '[TESTE] Pizza Redonda de Portuguesa', 'Pizza Redonda', true, 120, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000013', '[TESTE] Pizza Redonda de Queijo e Cebola', 'Pizza Redonda', true, 130, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000014', '[TESTE] Pizza Redonda Margherita', 'Pizza Redonda', true, 140, 'un', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000015', '[TESTE] Pizza Romana de Calabresa', 'Pizza Romana', true, 150, 'kg', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000016', '[TESTE] Pizza Romana de Carne e Azeitona', 'Pizza Romana', true, 160, 'kg', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000017', '[TESTE] Pizza Romana de Carne e Cebola Caramelizada', 'Pizza Romana', true, 170, 'kg', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000018', '[TESTE] Pizza Romana de Carne e Coalho', 'Pizza Romana', true, 180, 'kg', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000019', '[TESTE] Pizza Romana de Gorgonzola', 'Pizza Romana', true, 190, 'kg', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha'),
  ('10000000-0000-4000-8000-000000000020', '[TESTE] Pizza Romana de Parma', 'Pizza Romana', true, 200, 'kg', 'final', true, '{0,1,2,3,4,5,6}', 'cozinha')
on conflict (id) do update set
  name = excluded.name,
  category = excluded.category,
  active = excluded.active,
  sort_order = excluded.sort_order,
  unit = excluded.unit,
  kind = excluded.kind,
  is_fabricacao_propria = excluded.is_fabricacao_propria,
  production_days = excluded.production_days,
  production_area = excluded.production_area;

-- Catálogo fictício da Cozinha já nasce com o processo real. Bruschettas e
-- pizzas são montagem; pastinhas e pestos são preparo. Todos podem nascer de
-- uma necessidade planejada ou da rotina livre da vitrine.
update public.products
set production_process = case
      when category in ('Bruschettas', 'Pizza Redonda', 'Pizza Romana') then 'montagem'
      else 'preparo'
    end,
    production_area = 'cozinha',
    allows_planned_production = true,
    allows_unplanned_production = true
where id::text like '10000000-0000-4000-8000-0000000000%'
  and id between '10000000-0000-4000-8000-000000000001'::uuid
             and '10000000-0000-4000-8000-000000000020'::uuid;

insert into public.products (
  id, name, category, active, sort_order, unit, kind,
  is_fabricacao_propria, production_days, production_area
)
values
  ('10000000-0000-4000-8000-000000000021', '[TESTE] Manjericão', 'Insumos', true, 210, 'kg', 'insumo', false, '{0,1,2,3,4,5,6}', 'outros'),
  ('10000000-0000-4000-8000-000000000022', '[TESTE] Tomate cereja', 'Insumos', true, 220, 'kg', 'insumo', false, '{0,1,2,3,4,5,6}', 'outros')
on conflict (id) do update set
  name = excluded.name,
  category = excluded.category,
  active = excluded.active,
  sort_order = excluded.sort_order,
  unit = excluded.unit,
  kind = excluded.kind,
  is_fabricacao_propria = excluded.is_fabricacao_propria,
  production_days = excluded.production_days,
  production_area = excluded.production_area;

insert into public.suppliers (id, name, active)
values ('40000000-0000-4000-8000-000000000001', '[TESTE] Fornecedor CEASA JC', true)
on conflict (id) do update set name = excluded.name, active = excluded.active;

insert into public.breads (id, name, days, active, unit, is_special, is_shelf)
values
  ('teste-baguete', '[TESTE] Baguete', '{0,1,2,3,4,5,6}', true, 'un', false, false),
  ('teste-ciabatta', '[TESTE] Ciabatta', '{0,1,2,3,4,5,6}', true, 'un', false, false),
  -- Exclusivos do cenario PJ: nao entram na composicao de planejamento nem no
  -- cenario de sobras, para nao alterar as quantidades ja conferidas por outros
  -- testes.
  ('teste-brioche-pj', '[TESTE] Brioche PJ', '{0,1,2,3,4,5,6}', true, 'un', false, false),
  ('teste-focaccia-pj', '[TESTE] Focaccia PJ', '{0,1,2,3,4,5,6}', true, 'kg', false, false),
  ('teste-produto-congelado', '[TESTE] Produto Congelado', '{0,1,2,3,4,5,6}', true, 'un', false, false)
on conflict (id) do update set
  name = excluded.name,
  days = excluded.days,
  active = excluded.active,
  unit = excluded.unit,
  is_special = excluded.is_special,
  is_shelf = excluded.is_shelf;

-- Cenario visivel no Preview para provar a transicao: o congelado nasce pelo
-- catalogo unificado e chega ao planejamento pelo vinculo explicito, sem um
-- segundo frozen_product legado para o mesmo pao.
-- Como em producao, o produto ligado a um pao das lojas fica marcado Lojas
-- (vende para as lojas e tambem para PJ).
insert into public.products (
  id, name, category, active, sort_order, unit, kind,
  is_fabricacao_propria, production_days, production_area, is_pj,
  legacy_bread_id, is_loja
)
values (
  '10000000-0000-4000-8000-000000000023',
  '[TESTE] Produto Congelado',
  'Paes',
  true,
  230,
  'un',
  'final',
  true,
  '{0,1,2,3,4,5,6}',
  'padaria',
  true,
  'teste-produto-congelado',
  true
)
on conflict (id) do update set
  name = excluded.name,
  category = excluded.category,
  active = excluded.active,
  sort_order = excluded.sort_order,
  unit = excluded.unit,
  kind = excluded.kind,
  is_fabricacao_propria = excluded.is_fabricacao_propria,
  production_days = excluded.production_days,
  production_area = excluded.production_area,
  is_pj = excluded.is_pj,
  legacy_bread_id = excluded.legacy_bread_id,
  is_loja = excluded.is_loja;

-- Cenario comercial PJ: tabela de preco, clientes e pedidos.
--
-- As datas sao afastadas do dia da reconstrucao de proposito. Um cenario
-- semeado com "hoje" vence a meia-noite: os pedidos em aberto saem da fila da
-- Expedicao (que so mostra entrega ainda nao vencida) e o teste do dia
-- seguinte encontra a tela vazia. Entrega +1 sobrevive ao virar do dia e ao
-- fuso entre o banco (UTC) e a padaria (America/Sao_Paulo).
-- Sem isso o Preview nao permite criar nem conferir Pedido PJ, e o relatorio de
-- Vendas PJ fica sempre zerado.

insert into public.price_tiers (id, name, description, active)
values ('50000000-0000-4000-8000-000000000001', '[TESTE] Tabela PJ', 'Precos ficticios para validar Pedidos PJ e o relatorio de Vendas PJ.', true)
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  active = excluded.active;

insert into public.price_tier_items (
  id, tier_id, product_id, product_source, product_name,
  unit_price, pricing_unit, pack_size, active
)
values
  -- Pacote de 12, como o brioche real da padaria. O que o cenario reproduz e
  -- o caso de pacote maior que 1, que ja inflou o relatorio de Vendas PJ.
  ('51000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ', 1.60, 'un', 12, true),
  -- Preco por quilo: o outro caminho da conta, que nunca usou pacote.
  ('51000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001',
   'teste-focaccia-pj', 'bread', '[TESTE] Focaccia PJ', 89.00, 'kg', 1, true),
  ('51000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000001',
   'teste-baguete', 'bread', '[TESTE] Baguete', 2.97, 'un', 1, true),
  -- Produto montado pela Cozinha e vendido por peso.
  ('51000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000001',
   '10000000-0000-4000-8000-000000000015', 'product',
   '[TESTE] Pizza Romana de Calabresa', 70.00, 'kg', 1, true)
on conflict (id) do update set
  tier_id = excluded.tier_id,
  product_id = excluded.product_id,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  unit_price = excluded.unit_price,
  pricing_unit = excluded.pricing_unit,
  pack_size = excluded.pack_size,
  active = excluded.active;

-- O terceiro cliente nasce sem prazo de propósito: e o cenario que prova que a
-- tela avisa "sem prazo definido" e que o contas a receber nao inventa
-- vencimento para quem ainda nao combinou prazo.
insert into public.customers (
  id, name, doc, contact, default_tier_id, discount_pct, delivery_hours,
  payment_term_days, active, notes
)
values
  ('60000000-0000-4000-8000-000000000001', '[TESTE] Bistro Cliente PJ', '00.000.000/0001-91',
   'contato-teste@exemplo.invalid', '50000000-0000-4000-8000-000000000001', 0, 48,
   28, true, 'Cliente ficticio para validar Pedidos PJ.'),
  ('60000000-0000-4000-8000-000000000002', '[TESTE] Cafe Cliente PJ', '00.000.000/0002-72',
   'contato-teste2@exemplo.invalid', '50000000-0000-4000-8000-000000000001', 10, 24,
   0, true, 'Cliente ficticio com desconto base de 10% e pagamento a vista.'),
  -- Prazo de 21 dias para o cenario de dividir a fatura: 3x vence em 7, 14 e 21.
  -- Sem ele, todo cliente do Preview ou paga a vista ou tem prazo que nao
  -- ilustra a divisao.
  ('60000000-0000-4000-8000-000000000004', '[TESTE] Restaurante Parcela', '00.000.000/0004-34',
   'contato-teste4@exemplo.invalid', '50000000-0000-4000-8000-000000000001', 0, 48,
   21, true, 'Cliente ficticio de prazo 21 dias, para testar a fatura dividida em 2x e 3x.'),
  ('60000000-0000-4000-8000-000000000003', '[TESTE] Padaria Sem Prazo', '00.000.000/0003-53',
   'contato-teste3@exemplo.invalid', '50000000-0000-4000-8000-000000000001', 0, 48,
   null, true, 'Cliente ficticio sem prazo combinado, para validar o aviso na tela.'),
  -- Cliente exclusivo do cenario de conferencia da quantidade enviada. Cada
  -- cenario com o seu cliente: reaproveitar um cliente que ja aparece em
  -- assercao por nome faz o smoke do navegador achar dois pedidos onde
  -- esperava um.
  ('60000000-0000-4000-8000-000000000005', '[TESTE] Deli Conferencia PJ', '00.000.000/0005-15',
   'contato-teste5@exemplo.invalid', '50000000-0000-4000-8000-000000000001', 0, 48,
   15, true, 'Cliente ficticio do cenario de conferencia da quantidade enviada.')
on conflict (id) do update set
  name = excluded.name,
  doc = excluded.doc,
  contact = excluded.contact,
  default_tier_id = excluded.default_tier_id,
  discount_pct = excluded.discount_pct,
  delivery_hours = excluded.delivery_hours,
  payment_term_days = excluded.payment_term_days,
  active = excluded.active,
  notes = excluded.notes;

-- Pedidos PJ ficticios. `quantity` ja e a quantidade final vendida
-- (pacotes x pack_size); o valor da linha e sempre unit_price x quantity.
--
-- Os gatilhos `guard_pj_dispatch_write` e `guard_dispatched_pj_order_changes`
-- reservam a confirmacao de envio para a acao protegida do banco. O seed usa a
-- mesma chave que essa acao usa, e so para semear o pedido ja enviado; a chave
-- e fechada logo abaixo. Sem isso o cenario nao consegue representar um pedido
-- no Historico, e reaplicar o seed falharia ao tocar essa linha.
select set_config('pane.pj_dispatch_rpc', 'on', false);
-- Mesma ideia para a conferencia da quantidade enviada: o gatilho
-- `guard_dispatched_quantity` reserva essas colunas a acao protegida, e o seed
-- precisa semear o cenario de conferencia parcial. A chave fecha logo abaixo.
select set_config('pane.pj_check_rpc', 'on', false);

-- Quem testa o preview pode ter programado qualquer uma dessas linhas para o
-- forno. A trava `guard_scheduled_pj_order_changes` proibe alterar pedido PJ ja
-- programado, e o upsert abaixo reescreve as datas sempre que o dia vira: sem
-- limpar a programacao ficticia antes, reaplicar o seed no dia seguinte para
-- com "Pedido que ja entrou na producao nao pode mais ser alterado" e o banco
-- da PR fica sem contas e sem cenario. Apagar a programacao devolve o pedido ao
-- estado nao programado, que e o ponto de partida do teste, e libera a reserva
-- de congelado, que e somada a partir destas linhas.
-- Isto NAO e um reset financeiro: producao ja confirmada continua registrada em
-- production_actuals e bread_movements, que sao agregados por pao e data e nao
-- tem vinculo com a linha apagada. E o pedido que ja virou cobranca continua
-- barrado por `guard_billed_pj_order_changes`, que e outra porta e pede outra
-- limpeza.
-- O intervalo `30000000-0000-4000-8000-` e o espaco de identificadores dos
-- pedidos deste arquivo; pedido real nasce com identificador sorteado e nunca
-- cai aqui.
delete from public.pj_production_schedules
where order_id::text like '30000000-0000-4000-8000-%';

-- Segunda porta da mesma virada. Confirmar o envio de um pedido PJ gera
-- cobranca, e `guard_billed_pj_order_changes` proibe alterar pedido cobrado,
-- inclusive a data de entrega que o upsert abaixo reescreve a cada dia novo.
-- Cancelar e o caminho que a propria mensagem do erro manda seguir, e e mais
-- seguro do que apagar: nenhuma linha financeira desaparece e uma baixa ja
-- registrada continua no historico ficticio. O indice
-- `receivables_origem_viva_idx` so conta cobranca nao cancelada, entao o teste
-- pode confirmar o envio de novo no dia seguinte.
-- O intervalo `70000000-0000-4000-8000-` e o espaco dos grupos de pedido deste
-- arquivo; grupo real nasce com identificador sorteado e nunca cai aqui.
update public.receivables
set status = 'cancelada',
    cancelled_at = now(),
    cancel_reason = '[TESTE] cobranca ficticia cancelada pelo seed para reaplicar o cenario'
where origin = 'pedido_pj'
  and status <> 'cancelada'
  and origin_ref::text like '70000000-0000-4000-8000-%'
  -- Cobranca que ja recebeu dinheiro NAO e cancelada aqui. A funcao oficial de
  -- cancelamento recusa exatamente esse caso e manda estornar antes, e um seed
  -- nao pode inventar um estado que o proprio sistema proibe. Nesse cenario o
  -- seed para com a mensagem da trava, que e ruidoso mas honesto; estornar
  -- recibo e lancamento e desenho proprio, fora desta correcao.
  and private.receivable_recebido(id) = 0;

insert into public.orders (
  id, store, order_type, order_group_id, customer_id, pj_client,
  bread_id, product_source, product_name,
  quantity, unit_price, pack_size, pricing_unit,
  order_date, delivery_date, production_date, pj_delivery_date,
  obs, needs_production,
  dispatched_at, dispatched_by, dispatched_by_name,
  cancelled_at, cancelled_by, cancel_reason,
  dispatched_quantity, dispatched_quantity_reason,
  dispatched_quantity_at, dispatched_quantity_by_name
)
values
  -- Em aberto: 21 pacotes de 12 = 252 un x R$ 1,60 = R$ 403,20.
  ('30000000-0000-4000-8000-000000000101', 'pj', 'pj',
   '70000000-0000-4000-8000-000000000001',
   '60000000-0000-4000-8000-000000000001', '[TESTE] Bistro Cliente PJ',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ',
   252, 1.60, 12, 'un',
   (now() at time zone 'America/Sao_Paulo')::date,
   (now() at time zone 'America/Sao_Paulo')::date + 2,
   null,
   (now() at time zone 'America/Sao_Paulo')::date + 2,
   '[TESTE] pedido com pacote de 12 para conferir o valor do relatorio', false,
   null, null, null, null, null, null,
   null, null, null, null),
  -- Em aberto por quilo: 4,5 kg x R$ 89,00 = R$ 400,50.
  ('30000000-0000-4000-8000-000000000102', 'pj', 'pj',
   '70000000-0000-4000-8000-000000000002',
   '60000000-0000-4000-8000-000000000002', '[TESTE] Cafe Cliente PJ',
   'teste-focaccia-pj', 'bread', '[TESTE] Focaccia PJ',
   4.5, 89.00, 1, 'kg',
   (now() at time zone 'America/Sao_Paulo')::date,
   (now() at time zone 'America/Sao_Paulo')::date + 2,
   null,
   (now() at time zone 'America/Sao_Paulo')::date + 2,
   '[TESTE] pedido por quilo, sem pacote', false,
   null, null, null, null, null, null,
   null, null, null, null),
  -- Enviado: sai da fila e vai para o Historico. 4 pacotes de 12 = 48 un = R$ 76,80.
  ('30000000-0000-4000-8000-000000000103', 'pj', 'pj',
   '70000000-0000-4000-8000-000000000003',
   '60000000-0000-4000-8000-000000000001', '[TESTE] Bistro Cliente PJ',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ',
   48, 1.60, 12, 'un',
   (now() at time zone 'America/Sao_Paulo')::date - 2,
   (now() at time zone 'America/Sao_Paulo')::date - 1,
   (now() at time zone 'America/Sao_Paulo')::date - 2,
   (now() at time zone 'America/Sao_Paulo')::date - 1,
   '[TESTE] pedido ja enviado pela Expedicao', false,
   now() - interval '2 hours', null, '[TESTE] Expedicao JC',
   null, null, null,
   -- Enviado ANTES da conferencia existir: fica com o campo vazio de
   -- proposito, porque a fase 1 nao retroage (decisao 8 do plano).
   null, null, null, null),
  -- Entregue ontem, de cliente SEM prazo cadastrado: aparece na lista de a
  -- faturar bloqueado, porque nao ha vencimento que se possa calcular. E o
  -- caso que faz dinheiro deixar de ser cobrado em silencio.
  ('30000000-0000-4000-8000-000000000105', 'pj', 'pj',
   '70000000-0000-4000-8000-000000000005',
   '60000000-0000-4000-8000-000000000003', '[TESTE] Padaria Sem Prazo',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ',
   60, 1.60, 12, 'un',
   (now() at time zone 'America/Sao_Paulo')::date - 2,
   (now() at time zone 'America/Sao_Paulo')::date - 1,
   null,
   (now() at time zone 'America/Sao_Paulo')::date - 1,
   '[TESTE] entregue, mas o cliente nao tem prazo combinado', false,
   null, null, null, null, null, null,
   null, null, null, null),
  -- Cancelado: nao entra em nenhuma soma.
  ('30000000-0000-4000-8000-000000000104', 'pj', 'pj',
   '70000000-0000-4000-8000-000000000004',
   '60000000-0000-4000-8000-000000000002', '[TESTE] Cafe Cliente PJ',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ',
   24, 1.60, 12, 'un',
   (now() at time zone 'America/Sao_Paulo')::date,
   (now() at time zone 'America/Sao_Paulo')::date,
   (now() at time zone 'America/Sao_Paulo')::date,
   (now() at time zone 'America/Sao_Paulo')::date,
   '[TESTE] pedido cancelado, fora de qualquer soma', false,
   null, null, null,
   now() - interval '1 hour', '[TESTE] Financeiro JC',
   'Cenario de teste do cancelamento',
   null, null, null, null),
  -- CONFERENCIA PARCIAL, em duas linhas: a primeira ja conferida com o peso
  -- real, a segunda ainda nao. E o cenario que mostra o bloqueio do "Marcar
  -- como enviado" com o motivo escrito na tela.
  -- Entrega em hoje+2: dado preso ao dia exato so funciona no minuto em que
  -- foi criado (licao `seed-com-hoje-vence-a-meia-noite`).
  ('30000000-0000-4000-8000-000000000106', 'pj', 'pj',
   '70000000-0000-4000-8000-000000000006',
   '60000000-0000-4000-8000-000000000005', '[TESTE] Deli Conferencia PJ',
   'teste-focaccia-pj', 'bread', '[TESTE] Focaccia PJ',
   3, 89.00, 1, 'kg',
   (now() at time zone 'America/Sao_Paulo')::date,
   (now() at time zone 'America/Sao_Paulo')::date + 3,
   null,
   (now() at time zone 'America/Sao_Paulo')::date + 3,
   '[TESTE] conferencia pela metade: esta linha ja foi conferida', false,
   null, null, null, null, null, null,
   3.067, null, now() - interval '30 minutes', '[TESTE] Expedicao JC'),
  ('30000000-0000-4000-8000-000000000107', 'pj', 'pj',
   '70000000-0000-4000-8000-000000000006',
   '60000000-0000-4000-8000-000000000005', '[TESTE] Deli Conferencia PJ',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ',
   48, 1.60, 12, 'un',
   (now() at time zone 'America/Sao_Paulo')::date,
   (now() at time zone 'America/Sao_Paulo')::date + 3,
   null,
   (now() at time zone 'America/Sao_Paulo')::date + 3,
   '[TESTE] esta linha ainda NAO foi conferida, e e ela que segura o envio', false,
   null, null, null, null, null, null,
   null, null, null, null),
  -- Montagem da Cozinha: Geolar programa e a Cozinha enxerga no painel sem
  -- que este item apareça no Forno.
  ('30000000-0000-4000-8000-000000000108', 'pj', 'pj',
   '70000000-0000-4000-8000-000000000008',
   '60000000-0000-4000-8000-000000000001', '[TESTE] Bistro Cliente PJ',
   '10000000-0000-4000-8000-000000000015', 'product',
   '[TESTE] Pizza Romana de Calabresa',
   4.125, 70.00, 1, 'kg',
   (now() at time zone 'America/Sao_Paulo')::date,
   (now() at time zone 'America/Sao_Paulo')::date + 2,
   null,
   (now() at time zone 'America/Sao_Paulo')::date + 2,
   '[TESTE] pedido planejado para a Cozinha, sem passagem pelo Forno', false,
   null, null, null, null, null, null,
   null, null, null, null)
on conflict (id) do update set
  store = excluded.store,
  order_type = excluded.order_type,
  order_group_id = excluded.order_group_id,
  customer_id = excluded.customer_id,
  pj_client = excluded.pj_client,
  bread_id = excluded.bread_id,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  quantity = excluded.quantity,
  unit_price = excluded.unit_price,
  pack_size = excluded.pack_size,
  pricing_unit = excluded.pricing_unit,
  order_date = excluded.order_date,
  delivery_date = excluded.delivery_date,
  production_date = excluded.production_date,
  pj_delivery_date = excluded.pj_delivery_date,
  obs = excluded.obs,
  needs_production = excluded.needs_production,
  dispatched_at = excluded.dispatched_at,
  dispatched_by = excluded.dispatched_by,
  dispatched_by_name = excluded.dispatched_by_name,
  cancelled_at = excluded.cancelled_at,
  cancelled_by = excluded.cancelled_by,
  cancel_reason = excluded.cancel_reason,
  dispatched_quantity = excluded.dispatched_quantity,
  dispatched_quantity_reason = excluded.dispatched_quantity_reason,
  dispatched_quantity_at = excluded.dispatched_quantity_at,
  dispatched_quantity_by_name = excluded.dispatched_quantity_by_name;

-- Fecha a chave: a partir daqui a confirmacao de envio volta a exigir a acao
-- protegida, inclusive para o restante deste seed.
select set_config('pane.pj_dispatch_rpc', '', false);
select set_config('pane.pj_check_rpc', '', false);

-- Terceira porta da mesma virada, e a unica que nao passa por gatilho.
-- `orders_store_bread_id_order_date_key` e unica em (store, bread_id,
-- order_date) fora da PJ, e o par ficticio da JC cai bem nela: o pedido
-- ...0004 nasce sempre alguns dias a frente e o ...0005 nasce sempre hoje.
-- No dia seguinte, o ...0004 de ontem esta ocupando exatamente a data que o
-- ...0005 vai pedir, e o upsert abaixo morre com chave duplicada antes de
-- chegar no ...0004 para tira-lo dali. Apagar o ...0004 antes libera a data; a
-- linha e recriada logo abaixo, com a data recalculada para hoje.
delete from public.orders
where id = '30000000-0000-4000-8000-000000000004';

insert into public.orders (
  id, store, bread_id, quantity, order_date, obs,
  order_type, product_source, product_name, needs_production
)
values
  ('30000000-0000-4000-8000-000000000001', 'ja', 'teste-baguete', 20, (now() at time zone 'America/Sao_Paulo')::date, '[TESTE] pedido para validar envio completo', 'producao', 'bread', '[TESTE] Baguete', true),
  ('30000000-0000-4000-8000-000000000002', 'ja', 'teste-ciabatta', 12, (now() at time zone 'America/Sao_Paulo')::date, '[TESTE] pedido para validar envio parcial', 'producao', 'bread', '[TESTE] Ciabatta', true),
  ('30000000-0000-4000-8000-000000000003', 'ex', 'teste-baguete', 8, (now() at time zone 'America/Sao_Paulo')::date, '[TESTE] pedido para validar conferencia', 'producao', 'bread', '[TESTE] Baguete', true),
  ('30000000-0000-4000-8000-000000000005', 'jc', 'teste-baguete', 3, (now() at time zone 'America/Sao_Paulo')::date, '[TESTE] pedido novo ao lado de uma composicao somente reaproveitada', 'producao', 'bread', '[TESTE] Baguete', true)
on conflict (id) do update set
  store = excluded.store,
  bread_id = excluded.bread_id,
  quantity = excluded.quantity,
  order_date = excluded.order_date,
  obs = excluded.obs,
  order_type = excluded.order_type,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  needs_production = excluded.needs_production,
  cancelled_at = null,
  cancelled_by = null,
  cancel_reason = null;

with test_schedule as (
  select (
    (now() at time zone 'America/Sao_Paulo')::date
    + case extract(dow from (now() at time zone 'America/Sao_Paulo')::date)
        when 0 then 1
        when 1 then 1
        when 2 then 1
        when 3 then 1
        when 4 then 1
        when 5 then 1
        when 6 then 2
      end::integer
  ) as production_date
)
insert into public.orders (
  id, store, bread_id, quantity, order_date, obs,
  order_type, product_source, product_name, needs_production
)
select
  '30000000-0000-4000-8000-000000000004',
  'jc',
  'teste-baguete',
  3,
  production_date,
  '[TESTE] pedido total 10 = 5 congelados + 2 sobras + 3 novos',
  'producao',
  'bread',
  '[TESTE] Baguete',
  true
from test_schedule
on conflict (id) do update set
  store = excluded.store,
  bread_id = excluded.bread_id,
  quantity = excluded.quantity,
  order_date = excluded.order_date,
  obs = excluded.obs,
  order_type = excluded.order_type,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  needs_production = excluded.needs_production,
  cancelled_at = null,
  cancelled_by = null,
  cancel_reason = null;

with test_profiles(email, display_name, role, store, allowed_routes) as (
  values
    ('rodrigao+teste@gmail.com', 'Rodrigo Teste', 'admin', null, '["/", "*", "/produtos"]'::jsonb),
    ('rodrigao+teste-vendas-ja@gmail.com', 'Vendas JA Teste', 'vendas', 'ja', '["/romaneio", "/fechamento-caixa", "/sobras", "/encomendas", "/estoque-congelado"]'::jsonb),
    -- /estoque espelha o cracha real da expedicao (leitura de producao em
    -- 28/09): e por ali que ela chega na Contagem semanal.
    ('rodrigao+teste-expedicao-jc@gmail.com', 'Expedicao JC Teste', 'expedicao', 'jc', '["/", "/romaneio", "/sobras", "/pedidos-pj", "/estoque"]'::jsonb),
    ('rodrigao+teste-romaneio-ex@gmail.com', 'Romaneio EX Teste', 'expedicao', 'ex', '["/romaneio"]'::jsonb),
    ('rodrigao+teste-cozinha-jc@gmail.com', 'Cozinha JC Teste', 'producao', 'jc', '["/producao-cozinha", "/forno"]'::jsonb),
    ('rodrigao+teste-geolar-jc@gmail.com', 'Geolar JC Teste', 'producao', 'jc', '["/", "/sobras"]'::jsonb),
    -- O financeiro carrega as rotas comerciais do cenario PJ: sem
    -- /pedidos-pj e /relatorios o app redireciona antes de mostrar a lista
    -- (o tripe rota-permissao-RLS precisa concordar nos tres).
    --
    -- /clientes e /tabelas-preco entraram em 07/09 porque a conta ficticia
    -- precisa espelhar a real: lido em producao, a Elis tem as duas na lista
    -- dela. Sem elas o atalho de "cadastrar o prazo" e o de "abrir tabelas de
    -- preco", que o Contas a receber oferece quando o pedido esta bloqueado,
    -- caem na tela inicial no preview e nao no de producao, e o teste do
    -- Rodrigo acusa um defeito que so existe no banco de teste.
    ('rodrigao+teste-financeiro-jc@gmail.com', 'Financeiro JC Teste', 'financeiro', 'jc', '["/", "/clientes", "/contas-pagar", "/contas-receber", "/financeiro", "/fornecedores", "/pedidos-pj", "/relatorios", "/relatorios/vendas-balcao", "/tabelas-preco"]'::jsonb),
    -- Espelha o que a Elis tem em producao para os Vinculos de NF-e (leitura
    -- de 01/10/2026): Catalogo, Fornecedores e Contas a pagar da JC. O
    -- Financeiro JC acima fica sem /produtos de proposito, como o financeiro
    -- barrado da mesma tela.
    ('rodrigao+teste-financeiro-catalogo-jc@gmail.com', 'Financeiro Catalogo JC Teste', 'financeiro', 'jc', '["/", "/contas-pagar", "/fornecedores", "/produtos"]'::jsonb)
)
insert into public.app_profiles (user_id, display_name, role, store, active, allowed_routes)
select user_account.id, profile.display_name, profile.role, profile.store, true, profile.allowed_routes
from test_profiles profile
join auth.users user_account on lower(user_account.email) = profile.email
on conflict (user_id) do update set
  display_name = excluded.display_name,
  role = excluded.role,
  store = excluded.store,
  active = excluded.active,
  allowed_routes = excluded.allowed_routes;

delete from public.app_user_permissions assignment
where assignment.user_id in (
  select user_account.id
  from auth.users user_account
  where lower(user_account.email) in (
    'rodrigao+teste@gmail.com',
    'rodrigao+teste-vendas-ja@gmail.com',
    'rodrigao+teste-expedicao-jc@gmail.com',
    'rodrigao+teste-romaneio-ex@gmail.com',
    'rodrigao+teste-cozinha-jc@gmail.com',
    'rodrigao+teste-geolar-jc@gmail.com',
    'rodrigao+teste-financeiro-jc@gmail.com',
    'rodrigao+teste-financeiro-catalogo-jc@gmail.com'
  )
);

with requested_permissions(email, permission_key, scope) as (
  values
    ('rodrigao+teste-vendas-ja@gmail.com', 'caixa.acessar', '*'),
    ('rodrigao+teste-vendas-ja@gmail.com', 'sobras.acessar', '*'),
    ('rodrigao+teste-vendas-ja@gmail.com', 'encomendas.acessar', '*'),
    ('rodrigao+teste-vendas-ja@gmail.com', 'congelado.acessar', '*'),
    ('rodrigao+teste-vendas-ja@gmail.com', 'romaneio.acessar', '*'),
    ('rodrigao+teste-vendas-ja@gmail.com', 'romaneio.visualizar', '*'),
    ('rodrigao+teste-vendas-ja@gmail.com', 'romaneio.confirmar_saida', '*'),
    ('rodrigao+teste-expedicao-jc@gmail.com', 'romaneio.acessar', '*'),
    ('rodrigao+teste-expedicao-jc@gmail.com', 'romaneio.visualizar', '*'),
    ('rodrigao+teste-expedicao-jc@gmail.com', 'romaneio.criar', '*'),
    ('rodrigao+teste-expedicao-jc@gmail.com', 'romaneio.confirmar_saida', '*'),
    ('rodrigao+teste-expedicao-jc@gmail.com', 'sobras.dar_destino', 'jc'),
    ('rodrigao+teste-expedicao-jc@gmail.com', 'sobras.registrar', 'jc'),
    ('rodrigao+teste-expedicao-jc@gmail.com', 'pedidos_pj.acessar', 'jc'),
    ('rodrigao+teste-expedicao-jc@gmail.com', 'pedidos_pj.confirmar_envio', 'jc'),
    -- Contagem semanal: em producao o cracha da expedicao tem esta permissao
    -- com escopo '*' (leitura de 28/09). Sem ela o preview nao prova quem conta,
    -- fecha e reabre ate domingo; o financeiro JC fica como perfil bloqueado.
    ('rodrigao+teste-expedicao-jc@gmail.com', 'estoque.contar_semanal', '*'),
    ('rodrigao+teste-romaneio-ex@gmail.com', 'romaneio.acessar', 'ex'),
    ('rodrigao+teste-romaneio-ex@gmail.com', 'romaneio.visualizar', 'ex'),
    ('rodrigao+teste-romaneio-ex@gmail.com', 'romaneio.conferir_recebimento', 'ex'),
    ('rodrigao+teste-cozinha-jc@gmail.com', 'producao_cozinha.lancar', 'jc'),
    ('rodrigao+teste-cozinha-jc@gmail.com', 'forno.acessar', 'jc'),
    ('rodrigao+teste-geolar-jc@gmail.com', 'producao.acessar', '*'),
    ('rodrigao+teste-geolar-jc@gmail.com', 'producao_pj.programar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_pagar.acessar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_pagar.lancar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_pagar.importar_xml', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_pagar.baixar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_pagar.cancelar', 'jc'),
    -- Sem esta permissao o login filtra /pedidos-pj de volta para fora das
    -- rotas (resolveAllowedRoutes) e o financeiro nao ve a tela.
    ('rodrigao+teste-financeiro-jc@gmail.com', 'pedidos_pj.acessar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'pedidos_pj.liberar', 'jc'),
    -- Livro-caixa: escopo global porque o livro cobre a empresa inteira,
    -- inclusive os lancamentos 'geral' (que nao pertencem a uma loja so).
    ('rodrigao+teste-financeiro-jc@gmail.com', 'financeiro.acessar', '*'),
    -- A conta fictícia nasce depois da concessão feita pela migration.
    ('rodrigao+teste-financeiro-jc@gmail.com', 'financeiro.taxas', '*'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'financeiro.lancar', '*'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'financeiro.estornar', '*'),
    -- Contas a receber: mesmo escopo do contas a pagar, porque a operacao PJ
    -- e da JC. Sem estas seis a tela existe e a Elis nao entra.
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_receber.acessar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_receber.lancar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_receber.baixar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_receber.estornar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_receber.cancelar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'contas_receber.corrigir_vencimento', 'jc'),
    -- Corrigir a quantidade enviada depois do envio (fase 2 do peso real). Em
    -- producao a migration concede a todo perfil financeiro ativo; aqui a conta
    -- ficticia nasce depois das migrations, entao a concessao precisa estar no
    -- seed tambem, senao o teste do Rodrigo esbarra no botao que nao funciona.
    ('rodrigao+teste-financeiro-jc@gmail.com', 'pedidos_pj.corrigir_quantidade', 'jc'),
    -- Sem estas duas o financeiro nao enxerga a loja EX nem os romaneios dela,
    -- e a tela de Relatorios > Romaneios abre vazia: a RLS de destinations e
    -- romaneios exige permissao de romaneio com escopo da loja. Em producao a
    -- Elis ja tem as duas com escopo global.
    ('rodrigao+teste-financeiro-jc@gmail.com', 'romaneio.acessar', '*'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'romaneio.visualizar', '*'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'vendas_balcao.visualizar', 'jc'),
    ('rodrigao+teste-financeiro-jc@gmail.com', 'vendas_balcao.importar', 'jc'),
    ('rodrigao+teste-financeiro-catalogo-jc@gmail.com', 'contas_pagar.acessar', 'jc')
), resolved_permissions as (
  select user_account.id as user_id, requested.permission_key, requested.scope
  from requested_permissions requested
  join auth.users user_account on lower(user_account.email) = requested.email
  join public.app_permissions permission on permission.key = requested.permission_key
), admin_permissions as (
  select user_account.id as user_id, permission.key as permission_key, '*'::text as scope
  from auth.users user_account
  cross join public.app_permissions permission
  where lower(user_account.email) = 'rodrigao+teste@gmail.com'
)
insert into public.app_user_permissions (user_id, permission_key, scope, granted_by)
select user_id, permission_key, scope, null::uuid from resolved_permissions
union all
select user_id, permission_key, scope, null::uuid from admin_permissions
on conflict (user_id, permission_key, scope) do nothing;

-- Curva ABC fictícia para conferir a fase 2 no Preview. A própria faixa é
-- limpa antes de ser recriada porque as datas acompanham o dia da padaria.
delete from public.sales_product_mapping_events
where external_product_key like 'TESTE-ABC-%';
delete from public.sales_product_mappings
where external_product_key like 'TESTE-ABC-%';
delete from public.sales_import_events
where import_id in (
  '98200000-0000-4000-8000-000000000201',
  '98200000-0000-4000-8000-000000000202'
);
delete from public.sales_import_items
where import_id in (
  '98200000-0000-4000-8000-000000000201',
  '98200000-0000-4000-8000-000000000202'
);
delete from public.sales_imports
where id in (
  '98200000-0000-4000-8000-000000000201',
  '98200000-0000-4000-8000-000000000202'
);

with actor as (
  select id from auth.users where lower(email) = 'rodrigao+teste-financeiro-jc@gmail.com'
), fixture_days as (
  select private.data_na_padaria() - 2 as first_day,
    private.data_na_padaria() - 1 as second_day
)
insert into public.sales_imports (
  id, source_system, store, report_type, sale_date, file_name, file_hash,
  storage_path, parser_version, status, row_count, total_quantity, total_net, confirmed_by
)
select values_to_insert.*
from actor cross join fixture_days
cross join lateral (values
  ('98200000-0000-4000-8000-000000000201'::uuid,'cnm','jc','sales_by_product',first_day,
    'CNM_JC_'||first_day||'.xls',repeat('8',64),'cnm/jc/'||first_day||'/'||repeat('8',64)||'.xls',
    'fixture-abc','confirmed',3,10::numeric,100::numeric,actor.id),
  ('98200000-0000-4000-8000-000000000202'::uuid,'cnm','jc','sales_by_product',second_day,
    'CNM_JC_'||second_day||'.xls',repeat('9',64),'cnm/jc/'||second_day||'/'||repeat('9',64)||'.xls',
    'fixture-abc','confirmed',3,6::numeric,50::numeric,actor.id)
) values_to_insert(
  id, source_system, store, report_type, sale_date, file_name, file_hash,
  storage_path, parser_version, status, row_count, total_quantity, total_net, confirmed_by
);

insert into public.sales_import_items (
  id, import_id, line_number, external_product_key, raw_product_name, raw_category,
  quantity, source_cmv, take_away, net_total, raw_row
)
select * from (values
  ('98200000-0000-4000-8000-000000000301'::uuid,'98200000-0000-4000-8000-000000000201'::uuid,1,'TESTE-ABC-BRUSCHETTA','[TESTE ABC] Bruschetta do PDV','Lanches',5::numeric,null::numeric,false,70::numeric,'["Bruschetta"]'::jsonb),
  ('98200000-0000-4000-8000-000000000302'::uuid,'98200000-0000-4000-8000-000000000201'::uuid,2,'TESTE-ABC-CAFE','[TESTE ABC] Café do PDV','Bebidas',3::numeric,null::numeric,false,20::numeric,'["Cafe"]'::jsonb),
  ('98200000-0000-4000-8000-000000000303'::uuid,'98200000-0000-4000-8000-000000000201'::uuid,3,'TESTE-ABC-TAXA','[TESTE ABC] Taxa do PDV','Outros',2::numeric,null::numeric,false,10::numeric,'["Taxa"]'::jsonb),
  ('98200000-0000-4000-8000-000000000304'::uuid,'98200000-0000-4000-8000-000000000202'::uuid,1,'TESTE-ABC-BRUSCHETTA','[TESTE ABC] Bruschetta do PDV','Lanches',3::numeric,null::numeric,false,42::numeric,'["Bruschetta"]'::jsonb),
  ('98200000-0000-4000-8000-000000000305'::uuid,'98200000-0000-4000-8000-000000000202'::uuid,2,'TESTE-ABC-CAFE','[TESTE ABC] Café do PDV','Bebidas',2::numeric,null::numeric,false,5::numeric,'["Cafe"]'::jsonb),
  ('98200000-0000-4000-8000-000000000306'::uuid,'98200000-0000-4000-8000-000000000202'::uuid,3,'TESTE-ABC-TAXA','[TESTE ABC] Taxa do PDV','Outros',1::numeric,null::numeric,false,3::numeric,'["Taxa"]'::jsonb)
) fixture(id, import_id, line_number, external_product_key, raw_product_name, raw_category, quantity, source_cmv, take_away, net_total, raw_row)
where exists (select 1 from public.sales_imports import where import.id = fixture.import_id);

with actor as (
  select id from auth.users where lower(email) = 'rodrigao+teste-financeiro-jc@gmail.com'
)
insert into public.sales_product_mappings (
  id, source_system, store, external_product_key, decision, product_id, sale_unit,
  decided_by, updated_by
)
select '98200000-0000-4000-8000-000000000401'::uuid,'cnm','jc','TESTE-ABC-BRUSCHETTA',
  'mapped','10000000-0000-4000-8000-000000000001'::uuid,'un',actor.id,actor.id
from actor
union all
select '98200000-0000-4000-8000-000000000402'::uuid,'cnm','jc','TESTE-ABC-TAXA',
  'ignored',null::uuid,null,actor.id,actor.id
from actor;

-- NF-e fictícia somente para conferir a visualização dos itens no Contas a pagar.
insert into public.payable_purchases (
  id, request_id, store, supplier_id, purchase_date, origin, document_type,
  payment_method, status, total_value, notes, nfe_key, nfe_number, nfe_series,
  nfe_issued_at, classification_status, created_by
)
select
  '80000000-0000-4000-8000-000000000001',
  '80000000-0000-4000-8000-000000000002',
  'jc',
  '40000000-0000-4000-8000-000000000001',
  (now() at time zone 'America/Sao_Paulo')::date,
  'xml', 'nfe', 'boleto', 'aberta', 89.90,
  '[TESTE] NF-e para visualizar itens importados.',
  '35260812345678000195550010009990011009990011', '999001', '1',
  (now() at time zone 'America/Sao_Paulo')::date, 'completa',
  user_account.id
from auth.users user_account
where lower(user_account.email) = 'rodrigao+teste-financeiro-jc@gmail.com'
on conflict (id) do update set
  purchase_date = excluded.purchase_date,
  total_value = excluded.total_value,
  notes = excluded.notes,
  nfe_issued_at = excluded.nfe_issued_at,
  classification_status = excluded.classification_status,
  created_by = excluded.created_by;

with fixture_items (
  id, purchase_id, item_name, unit, quantity, unit_price, source_line_number,
  source_product_code, source_description, source_unit, source_quantity,
  conversion_basis, conversion_factor, usable_quantity, normalized_unit_cost,
  mapping_status
) as (
  values
    ('81000000-0000-4000-8000-000000000001'::uuid, '80000000-0000-4000-8000-000000000001'::uuid, '[TESTE] Farinha de trigo', 'kg', 2, 14.95, 1,
     'TESTE-FAR-01', '[TESTE] Farinha de trigo', 'kg', 2, 'simple', 1, 2, 14.95, 'mapeado'),
    ('81000000-0000-4000-8000-000000000002'::uuid, '80000000-0000-4000-8000-000000000001'::uuid, '[TESTE] Manteiga sem sal', 'un', 3, 20, 2,
     'TESTE-MAN-02', '[TESTE] Manteiga sem sal', 'un', 3, 'simple', 1, 3, 20, 'mapeado')
)
insert into public.payable_purchase_items (
  id, purchase_id, item_name, unit, quantity, unit_price, source_line_number,
  source_product_code, source_description, source_unit, source_quantity,
  conversion_basis, conversion_factor, usable_quantity, normalized_unit_cost,
  mapping_status
)
select fixture.*
from fixture_items fixture
where exists (
  select 1 from public.payable_purchases purchase
  where purchase.id = fixture.purchase_id
)
on conflict (id) do update set
  item_name = excluded.item_name,
  unit = excluded.unit,
  quantity = excluded.quantity,
  unit_price = excluded.unit_price,
  source_line_number = excluded.source_line_number,
  source_product_code = excluded.source_product_code,
  source_description = excluded.source_description,
  source_unit = excluded.source_unit,
  source_quantity = excluded.source_quantity,
  conversion_basis = excluded.conversion_basis,
  conversion_factor = excluded.conversion_factor,
  usable_quantity = excluded.usable_quantity,
  normalized_unit_cost = excluded.normalized_unit_cost,
  mapping_status = excluded.mapping_status;

with fixture_installments (id, purchase_id, installment_number, due_date, amount) as (
  values
    ('82000000-0000-4000-8000-000000000001'::uuid, '80000000-0000-4000-8000-000000000001'::uuid, 1, (now() at time zone 'America/Sao_Paulo')::date + 7, 44.95),
    ('82000000-0000-4000-8000-000000000002'::uuid, '80000000-0000-4000-8000-000000000001'::uuid, 2, (now() at time zone 'America/Sao_Paulo')::date + 14, 44.95)
)
insert into public.payable_installments (id, purchase_id, installment_number, due_date, amount)
select fixture.*
from fixture_installments fixture
where exists (
  select 1 from public.payable_purchases purchase
  where purchase.id = fixture.purchase_id
)
on conflict (id) do update set
  due_date = excluded.due_date,
  amount = excluded.amount;

-- Fornecedor travado de propósito: boleto vencido há 3 dias, para o semáforo
-- de fornecedores ter um vermelho testável no Preview (datas afastadas do
-- dia, nunca em "hoje" — ver lessons.md 2026-08-14).
insert into public.suppliers (id, name, active)
values ('40000000-0000-4000-8000-000000000002', '[TESTE] Moinho Atrasado JC', true)
on conflict (id) do update set name = excluded.name, active = excluded.active;

insert into public.payable_purchases (
  id, request_id, store, supplier_id, purchase_date, origin, document_type,
  payment_method, status, total_value, notes, classification_status, created_by
)
select
  '80000000-0000-4000-8000-000000000003',
  '80000000-0000-4000-8000-000000000004',
  'jc',
  '40000000-0000-4000-8000-000000000002',
  (now() at time zone 'America/Sao_Paulo')::date - 10,
  'manual', 'sem_nota', 'boleto', 'aberta', 120.00,
  '[TESTE] Compra com boleto vencido para o semáforo de fornecedores.',
  'completa',
  user_account.id
from auth.users user_account
where lower(user_account.email) = 'rodrigao+teste-financeiro-jc@gmail.com'
on conflict (id) do update set
  purchase_date = excluded.purchase_date,
  total_value = excluded.total_value,
  notes = excluded.notes,
  status = excluded.status,
  classification_status = excluded.classification_status,
  created_by = excluded.created_by;

insert into public.payable_purchase_items (
  id, purchase_id, item_name, unit, quantity, unit_price, source_line_number, mapping_status
)
select
  '81000000-0000-4000-8000-000000000003'::uuid,
  '80000000-0000-4000-8000-000000000003'::uuid,
  '[TESTE] Farinha especial', 'un', 1, 120.00, 1, 'mapeado'
where exists (
  select 1 from public.payable_purchases purchase
  where purchase.id = '80000000-0000-4000-8000-000000000003'
)
on conflict (id) do update set
  item_name = excluded.item_name,
  unit = excluded.unit,
  quantity = excluded.quantity,
  unit_price = excluded.unit_price,
  mapping_status = excluded.mapping_status;

insert into public.payable_installments (id, purchase_id, installment_number, due_date, amount)
select
  '82000000-0000-4000-8000-000000000003'::uuid,
  '80000000-0000-4000-8000-000000000003'::uuid,
  1,
  (now() at time zone 'America/Sao_Paulo')::date - 3,
  120.00
where exists (
  select 1 from public.payable_purchases purchase
  where purchase.id = '80000000-0000-4000-8000-000000000003'
)
on conflict (id) do update set
  due_date = excluded.due_date,
  current_due_date = null,
  amount = excluded.amount,
  status = 'pendente',
  paid_date = null,
  paid_amount = null,
  paid_method = null,
  paid_at = null,
  paid_by = null;

-- Cadastro duplicado do fornecedor acima, sem compra nenhuma: e o caso real da
-- Bersaglio na JC, onde o nome curto digitado a mao convivia com o nome
-- completo criado pela NF-e, e a divida ficava so no segundo. Serve para o
-- semaforo ter um amarelo testavel ("sem compra registrada"), que nunca pode
-- ser lido como liberado.
insert into public.suppliers (id, name, active)
values ('40000000-0000-4000-8000-000000000003', '[TESTE] Moinho', true)
on conflict (id) do update set name = excluded.name, active = excluded.active;

insert into public.frozen_products (
  id, product_id, product_source, product_name, unit,
  min_stock, active, store, visible_stores
)
values (
  '50000000-0000-4000-8000-000000000001',
  'teste-baguete',
  'bread',
  '[TESTE] Baguete',
  'un',
  0,
  true,
  'jc',
  array['jc']::text[]
)
on conflict (id) do update set
  product_id = excluded.product_id,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  unit = excluded.unit,
  min_stock = excluded.min_stock,
  active = excluded.active,
  store = excluded.store,
  visible_stores = excluded.visible_stores;

insert into public.frozen_stock (id, frozen_product_id, location, quantity, updated_at)
values (
  '51000000-0000-4000-8000-000000000001',
  '50000000-0000-4000-8000-000000000001',
  'jc-freezer',
  5,
  now()
)
on conflict (id) do update set
  frozen_product_id = excluded.frozen_product_id,
  location = excluded.location,
  quantity = excluded.quantity,
  updated_at = excluded.updated_at;

-- Saldo ficticio para Geolar testar o uso manual de congelado em um pedido PJ.
insert into public.frozen_products (
  id, product_id, product_source, product_name, unit,
  min_stock, active, store, visible_stores
)
values (
  '50000000-0000-4000-8000-000000000003',
  'teste-brioche-pj',
  'bread',
  '[TESTE] Brioche PJ',
  'un',
  0,
  true,
  'jc',
  array['jc']::text[]
)
on conflict (id) do update set
  product_id = excluded.product_id,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  unit = excluded.unit,
  min_stock = excluded.min_stock,
  active = excluded.active,
  store = excluded.store,
  visible_stores = excluded.visible_stores;

insert into public.frozen_stock (id, frozen_product_id, location, quantity, updated_at)
values (
  '51000000-0000-4000-8000-000000000003',
  '50000000-0000-4000-8000-000000000003',
  'jc-freezer',
  30,
  now()
)
on conflict (id) do update set
  frozen_product_id = excluded.frozen_product_id,
  location = excluded.location,
  quantity = excluded.quantity,
  updated_at = excluded.updated_at;

insert into public.frozen_products (
  id, product_id, product_source, product_name, unit,
  min_stock, active, store, visible_stores
)
values (
  '50000000-0000-4000-8000-000000000004',
  '10000000-0000-4000-8000-000000000023',
  'product',
  '[TESTE] Produto Congelado',
  'un',
  0,
  true,
  'jc',
  array['jc']::text[]
)
on conflict (id) do update set
  product_id = excluded.product_id,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  unit = excluded.unit,
  min_stock = excluded.min_stock,
  active = excluded.active,
  store = excluded.store,
  visible_stores = excluded.visible_stores;

insert into public.frozen_stock (id, frozen_product_id, location, quantity, updated_at)
values (
  '51000000-0000-4000-8000-000000000004',
  '50000000-0000-4000-8000-000000000004',
  'jc-freezer',
  6,
  now()
)
on conflict (id) do update set
  frozen_product_id = excluded.frozen_product_id,
  location = excluded.location,
  quantity = excluded.quantity,
  updated_at = excluded.updated_at;

insert into public.frozen_products (
  id, product_id, product_source, product_name, unit,
  min_stock, active, store, visible_stores
)
values (
  '50000000-0000-4000-8000-000000000002',
  'teste-ciabatta',
  'bread',
  '[TESTE] Ciabatta',
  'un',
  0,
  true,
  'jc',
  array['jc']::text[]
)
on conflict (id) do update set
  product_id = excluded.product_id,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  unit = excluded.unit,
  min_stock = excluded.min_stock,
  active = excluded.active,
  store = excluded.store,
  visible_stores = excluded.visible_stores;

insert into public.frozen_stock (id, frozen_product_id, location, quantity, updated_at)
values (
  '51000000-0000-4000-8000-000000000002',
  '50000000-0000-4000-8000-000000000002',
  'jc-freezer',
  8,
  now()
)
on conflict (id) do update set
  frozen_product_id = excluded.frozen_product_id,
  location = excluded.location,
  quantity = excluded.quantity,
  updated_at = excluded.updated_at;

insert into public.frozen_movements (
  id, frozen_product_id, location, movement_type, quantity,
  previous_quantity, responsible, obs
)
values (
  '52000000-0000-4000-8000-000000000002',
  '50000000-0000-4000-8000-000000000002',
  'jc-freezer',
  'entrada',
  8,
  0,
  'Rodrigo Teste',
  '[TESTE] oito ciabattas congeladas para a composicao do dia'
)
on conflict (id) do update set
  frozen_product_id = excluded.frozen_product_id,
  location = excluded.location,
  movement_type = excluded.movement_type,
  quantity = excluded.quantity,
  previous_quantity = excluded.previous_quantity,
  responsible = excluded.responsible,
  obs = excluded.obs;

insert into public.frozen_movements (
  id, frozen_product_id, location, movement_type, quantity,
  previous_quantity, responsible, obs
)
values (
  '52000000-0000-4000-8000-000000000001',
  '50000000-0000-4000-8000-000000000001',
  'jc-freezer',
  'entrada',
  5,
  0,
  'Rodrigo Teste',
  '[TESTE] saldo congelado reservado para o planejamento da Geolar'
)
on conflict (id) do update set
  frozen_product_id = excluded.frozen_product_id,
  location = excluded.location,
  movement_type = excluded.movement_type,
  quantity = excluded.quantity,
  previous_quantity = excluded.previous_quantity,
  responsible = excluded.responsible,
  obs = excluded.obs;

with test_schedule as (
  select (
    (now() at time zone 'America/Sao_Paulo')::date
    + case extract(dow from (now() at time zone 'America/Sao_Paulo')::date)
        when 0 then 1
        when 1 then 1
        when 2 then 1
        when 3 then 1
        when 4 then 1
        when 5 then 1
        when 6 then 2
      end::integer
  ) as production_date
)
insert into public.sobras (
  id, record_date, responsible, product_id, quantity, obs,
  product_source, store, lot_code, pending_quantity, status,
  physical_location, reconciliation_status, updated_at
)
select
  '53000000-0000-4000-8000-000000000001',
  production_date - 1,
  'Geolar JC Teste',
  'teste-baguete',
  2,
  '[TESTE] sobra reservada para reaproveitamento na produção seguinte',
  'bread',
  'jc',
  'L' || to_char(production_date - 1, 'MMDD'),
  2,
  'pending',
  'padaria_cozinha',
  'awaiting_oven',
  now()
from test_schedule
on conflict (id) do update set
  record_date = excluded.record_date,
  responsible = excluded.responsible,
  product_id = excluded.product_id,
  quantity = excluded.quantity,
  obs = excluded.obs,
  product_source = excluded.product_source,
  store = excluded.store,
  lot_code = excluded.lot_code,
  pending_quantity = excluded.pending_quantity,
  status = excluded.status,
  physical_location = excluded.physical_location,
  reconciliation_status = excluded.reconciliation_status,
  updated_at = excluded.updated_at;

insert into public.sobras (
  id, record_date, responsible, product_id, quantity, obs,
  product_source, store, lot_code, pending_quantity, status,
  physical_location, reconciliation_status, updated_at
)
values (
  '53000000-0000-4000-8000-000000000002',
  (now() at time zone 'America/Sao_Paulo')::date - 1,
  'Geolar JC Teste',
  'teste-ciabatta',
  2,
  '[TESTE] duas ciabattas de sobra para a composicao do dia',
  'bread',
  'jc',
  'L' || to_char((now() at time zone 'America/Sao_Paulo')::date - 1, 'MMDD'),
  2,
  'pending',
  'padaria_cozinha',
  'awaiting_oven',
  now()
)
on conflict (id) do update set
  record_date = excluded.record_date,
  responsible = excluded.responsible,
  product_id = excluded.product_id,
  quantity = excluded.quantity,
  obs = excluded.obs,
  product_source = excluded.product_source,
  store = excluded.store,
  lot_code = excluded.lot_code,
  pending_quantity = excluded.pending_quantity,
  status = excluded.status,
  physical_location = excluded.physical_location,
  reconciliation_status = excluded.reconciliation_status,
  updated_at = excluded.updated_at;

with test_schedule as (
  select (
    (now() at time zone 'America/Sao_Paulo')::date
    + case extract(dow from (now() at time zone 'America/Sao_Paulo')::date)
        when 0 then 1
        when 1 then 1
        when 2 then 1
        when 3 then 1
        when 4 then 1
        when 5 then 1
        when 6 then 2
      end::integer
  ) as production_date
), test_admin as (
  select id
  from auth.users
  where lower(email) = 'rodrigao+teste@gmail.com'
)
insert into public.production_plans (
  id, production_date, status, created_by, created_by_name, updated_at
)
select
  '54000000-0000-4000-8000-000000000001',
  production_date,
  'aguardando_geolar',
  test_admin.id,
  'Rodrigo Teste',
  now()
from test_schedule
cross join test_admin
on conflict (id) do update set
  production_date = excluded.production_date,
  status = excluded.status,
  created_by = excluded.created_by,
  created_by_name = excluded.created_by_name,
  updated_at = excluded.updated_at;

insert into public.production_plan_items (
  id, plan_id, store, bread_id, planned_quantity, frozen_quantity,
  leftover_proposed_quantity, leftover_confirmed_quantity, is_extra,
  order_created_at, order_created_by_name, updated_at
)
select
  '55000000-0000-4000-8000-000000000001',
  plan.id,
  'jc',
  'teste-baguete',
  10,
  5,
  2,
  null,
  false,
  now(),
  'Rodrigo Teste',
  now()
from public.production_plans plan
where plan.id = '54000000-0000-4000-8000-000000000001'
on conflict (plan_id, store, bread_id) do update set
  planned_quantity = excluded.planned_quantity,
  frozen_quantity = excluded.frozen_quantity,
  leftover_proposed_quantity = excluded.leftover_proposed_quantity,
  leftover_confirmed_quantity = excluded.leftover_confirmed_quantity,
  is_extra = excluded.is_extra,
  order_created_at = excluded.order_created_at,
  order_created_by_name = excluded.order_created_by_name,
  updated_at = excluded.updated_at;

insert into public.production_plans (
  id, production_date, status, created_by, created_by_name, updated_at
)
values (
  '54000000-0000-4000-8000-000000000002',
  (now() at time zone 'America/Sao_Paulo')::date,
  'aguardando_geolar',
  '94000000-0000-4000-8000-000000000001',
  'Rodrigo Teste',
  now()
)
on conflict (id) do update set
  production_date = excluded.production_date,
  status = excluded.status,
  created_by = excluded.created_by,
  created_by_name = excluded.created_by_name,
  updated_at = excluded.updated_at;

insert into public.production_plan_items (
  id, plan_id, store, bread_id, planned_quantity, frozen_quantity,
  leftover_proposed_quantity, leftover_confirmed_quantity, is_extra,
  order_created_at, order_created_by_name, updated_at
)
select
  '55000000-0000-4000-8000-000000000002',
  plan.id,
  'jc',
  'teste-ciabatta',
  10,
  8,
  2,
  2,
  false,
  null,
  null,
  now()
from public.production_plans plan
where plan.production_date = (now() at time zone 'America/Sao_Paulo')::date
on conflict (plan_id, store, bread_id) do update set
  planned_quantity = excluded.planned_quantity,
  frozen_quantity = excluded.frozen_quantity,
  leftover_proposed_quantity = excluded.leftover_proposed_quantity,
  leftover_confirmed_quantity = excluded.leftover_confirmed_quantity,
  is_extra = excluded.is_extra,
  order_created_at = excluded.order_created_at,
  order_created_by_name = excluded.order_created_by_name,
  updated_at = excluded.updated_at;

with test_schedule as (
  select (
    (now() at time zone 'America/Sao_Paulo')::date
    + case extract(dow from (now() at time zone 'America/Sao_Paulo')::date)
        when 0 then 1
        when 1 then 1
        when 2 then 1
        when 3 then 1
        when 4 then 1
        when 5 then 1
        when 6 then 2
      end::integer
  ) as production_date
), test_admin as (
  select id
  from auth.users
  where lower(email) = 'rodrigao+teste@gmail.com'
)
insert into public.bread_reuse_plans (
  id, target_production_date, store, bread_id, proposed_quantity,
  confirmed_quantity, status, proposed_by, proposed_by_name, updated_at
)
select
  '56000000-0000-4000-8000-000000000001',
  production_date,
  'jc',
  'teste-baguete',
  2,
  null,
  'proposed',
  test_admin.id,
  'Rodrigo Teste',
  now()
from test_schedule
cross join test_admin
-- Quarta porta da mesma virada. Esta linha tem id fixo e data movel, e o
-- conflito era tratado so pela chave (data, loja, pao). Quando o dia vira, o
-- trio novo nao conflita com nada, o Postgres tenta INSERIR de novo o mesmo id
-- e morre na chave primaria. Conflitar pelo id, como todo o resto deste
-- arquivo, e o que corresponde ao que a linha realmente reaproveita.
-- Apagar e recriar nao serve aqui: bread_leftover_events referencia o plano com
-- "on delete restrict", entao uma sobra ja destinada no preview travaria.
-- A linha volta inteira ao estado proposto. Sem zerar os campos de
-- confirmacao, ela ficaria dizendo "proposto" e ao mesmo tempo guardando quem
-- confirmou e quando, que e um estado que a tela nao sabe mostrar e que este
-- arquivo nao deve inventar.
on conflict (id) do update set
  target_production_date = excluded.target_production_date,
  store = excluded.store,
  bread_id = excluded.bread_id,
  confirmed_by = null,
  confirmed_by_name = null,
  confirmed_at = null,
  proposed_at = now(),
  proposed_quantity = excluded.proposed_quantity,
  confirmed_quantity = excluded.confirmed_quantity,
  status = excluded.status,
  proposed_by = excluded.proposed_by,
  proposed_by_name = excluded.proposed_by_name,
  updated_at = excluded.updated_at;

insert into public.romaneios (
  id, record_date, destination_id, trip_number, status, created_by, obs, sent_by, sent_at
)
values
  (
    '40000000-0000-4000-8000-000000000002',
    (now() at time zone 'America/Sao_Paulo')::date,
    '20000000-0000-4000-8000-000000000003',
    2,
    'com_divergencia',
    'Rodrigo Teste',
    '[TESTE] viagem EX com reposicao pendente',
    'Expedicao JC Teste',
    (now() at time zone 'America/Sao_Paulo') - interval '20 minutes'
  ),
  (
    '40000000-0000-4000-8000-000000000004',
    (now() at time zone 'America/Sao_Paulo')::date,
    '20000000-0000-4000-8000-000000000003',
    4,
    'separado',
    'Rodrigo Teste',
    '[TESTE] viagem EX visivel para a entregadora',
    null,
    null
  ),
  (
    '40000000-0000-4000-8000-000000000005',
    (now() at time zone 'America/Sao_Paulo')::date,
    '20000000-0000-4000-8000-000000000003',
    5,
    'enviado',
    'Rodrigo Teste',
    '[TESTE] viagem EX pendente de conferencia',
    'Expedicao JC Teste',
    (now() at time zone 'America/Sao_Paulo') - interval '10 minutes'
  )
on conflict (id) do update set
  record_date = excluded.record_date,
  destination_id = excluded.destination_id,
  trip_number = excluded.trip_number,
  status = excluded.status,
  created_by = excluded.created_by,
  obs = excluded.obs,
  sent_by = excluded.sent_by,
  sent_at = excluded.sent_at,
  confirmed_by = null,
  confirmed_at = null;

insert into public.romaneio_items (
  id,
  romaneio_id,
  product_id,
  product_source,
  product_name,
  qty_sent,
  qty_received,
  qty_accepted,
  unit_price,
  divergence_reason,
  item_status
)
values
  (
    '41000000-0000-4000-8000-000000000002',
    '40000000-0000-4000-8000-000000000002',
    'teste-baguete',
    'bread',
    '[TESTE] Baguete',
    10,
    8,
    8,
    1,
    '[TESTE] faltou na contagem fisica',
    'divergencia'
  ),
  (
    '41000000-0000-4000-8000-000000000005',
    '40000000-0000-4000-8000-000000000005',
    'teste-baguete',
    'bread',
    '[TESTE] Baguete',
    8,
    null,
    null,
    1,
    null,
    'pendente'
  )
on conflict (id) do update set
  romaneio_id = excluded.romaneio_id,
  product_id = excluded.product_id,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  qty_sent = excluded.qty_sent,
  qty_received = excluded.qty_received,
  qty_accepted = excluded.qty_accepted,
  unit_price = excluded.unit_price,
  divergence_reason = excluded.divergence_reason,
  item_status = excluded.item_status;

insert into public.romaneio_replacement_pending (
  id,
  destination_id,
  source_romaneio_id,
  source_item_id,
  product_id,
  product_source,
  product_name,
  pending_quantity,
  status,
  created_by
)
values (
  '42000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000003',
  '40000000-0000-4000-8000-000000000002',
  '41000000-0000-4000-8000-000000000002',
  'teste-baguete',
  'bread',
  '[TESTE] Baguete',
  2,
  'aberta',
  'Rodrigo Teste'
)
on conflict (source_item_id) do update set
  pending_quantity = excluded.pending_quantity,
  status = excluded.status,
  updated_at = now();

-- Cobrancas ficticias do Contas a receber: uma atrasada e uma a vencer, para a
-- tela nascer com os dois estados visiveis. As datas sao relativas ao dia da
-- reconstrucao para o cenario nao envelhecer (licao rerun-navegador-exige-seed-do-dia).
--
-- Nao ha cobranca ja recebida de proposito: baixar uma delas e o teste que o
-- Rodrigo executa no preview, e e ele que prova a ponte com o livro-caixa.
with hoje as (
  select (now() at time zone 'America/Sao_Paulo')::date as dia
), categoria as (
  select id from public.finance_categories where key = 'clientes_pj'
), autor as (
  select id from auth.users where lower(email) = 'rodrigao+teste-financeiro-jc@gmail.com'
), fixture (id, request_id, customer_id, dias_atras, valor, descricao) as (
  values
    ('90000000-0000-4000-8000-000000000001'::uuid, '90000000-0000-4000-8000-0000000000a1'::uuid,
     '60000000-0000-4000-8000-000000000001'::uuid, 40, 1240.00, '[TESTE] Paes da semana - cobranca atrasada'),
    ('90000000-0000-4000-8000-000000000002'::uuid, '90000000-0000-4000-8000-0000000000a2'::uuid,
     '60000000-0000-4000-8000-000000000001'::uuid, 5, 860.50, '[TESTE] Paes da semana - cobranca a vencer')
)
insert into public.receivables (
  id, request_id, customer_id, origin, finance_category_id, description,
  invoice_date, original_due_date, due_date, amount, status, created_by
)
select
  fixture.id, fixture.request_id, fixture.customer_id, 'avulso', categoria.id, fixture.descricao,
  hoje.dia - fixture.dias_atras,
  hoje.dia - fixture.dias_atras + customer.payment_term_days,
  hoje.dia - fixture.dias_atras + customer.payment_term_days,
  fixture.valor, 'aberta', autor.id
from fixture
cross join hoje
cross join categoria
cross join autor
join public.customers customer on customer.id = fixture.customer_id
on conflict (id) do update set
  invoice_date = excluded.invoice_date,
  original_due_date = excluded.original_due_date,
  due_date = excluded.due_date,
  amount = excluded.amount,
  description = excluded.description,
  status = 'aberta',
  -- O recebimento deixou de morar na cobranca: agora sao os pedacos em
  -- receivable_receipts, apagados logo abaixo.
  cancel_reason = null,
  cancelled_by = null,
  cancelled_at = null;

delete from public.receivable_events
where receivable_id in (
  '90000000-0000-4000-8000-000000000001',
  '90000000-0000-4000-8000-000000000002'
);

-- Cobranca semeada volta ao estado inicial: sem nenhum pedaco recebido.
delete from public.receivable_receipts
where receivable_id in (
  '90000000-0000-4000-8000-000000000001',
  '90000000-0000-4000-8000-000000000002'
);

insert into public.receivable_events (receivable_id, event_type, details, created_by)
select cobranca.id, 'lancada',
       jsonb_build_object('amount', cobranca.amount, 'due_date', cobranca.due_date, 'origin', 'avulso'),
       cobranca.created_by
from public.receivables cobranca
where cobranca.id in (
  '90000000-0000-4000-8000-000000000001',
  '90000000-0000-4000-8000-000000000002'
);

-- Cenario da Buck (EX) para a fase 4 do Contas a receber.
--
-- Sem cliente, tabela de preco e romaneios da EX, a tela de Romaneios abre
-- vazia e nao ha o que cobrar. As datas ficam afastadas do dia da
-- reconstrucao pelo mesmo motivo do cenario PJ (licao
-- seed-com-hoje-vence-a-meia-noite).
insert into public.customers (id, name, doc, payment_term_days, active, notes)
values ('60000000-0000-4000-8000-000000000009', 'Buck', null, 15, true,
        'Cliente ficticio da EX para validar a conta semanal.')
on conflict (id) do update set
  name = excluded.name,
  payment_term_days = excluded.payment_term_days,
  active = excluded.active,
  notes = excluded.notes;

insert into public.breads (id, name, days, active, unit, is_special, is_shelf)
values ('teste-ciabatta-buck', '[TESTE] Ciabatta Buck', '{0,1,2,3,4,5,6}', true, 'kg', false, false)
on conflict (id) do update set name = excluded.name, active = excluded.active, unit = excluded.unit;

insert into public.price_tiers (id, name, description, active)
values ('50000000-0000-4000-8000-000000000002', 'BUCK',
        'Precos ficticios da EX para validar a conta semanal da Buck.', true)
on conflict (id) do update set
  name = excluded.name, description = excluded.description, active = excluded.active;

insert into public.price_tier_items (
  id, tier_id, product_id, product_source, product_name, unit_price, pricing_unit, pack_size, active
) values
  -- Por unidade: 150 un x 1,20 = 180,00.
  ('51000000-0000-4000-8000-000000000011', '50000000-0000-4000-8000-000000000002',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ', 1.20, 'un', 1, true),
  -- Por quilo, porque o nome tem ciabatta: 3,5 kg x 38,00 = 133,00.
  ('51000000-0000-4000-8000-000000000012', '50000000-0000-4000-8000-000000000002',
   'teste-ciabatta-buck', 'bread', '[TESTE] Ciabatta Buck', 38.00, 'kg', 1, true),
  -- A Baguete tambem viaja para a EX nos romaneios de outros cenarios. Sem
  -- preco aqui, ela bloquearia a geracao e o caminho feliz nunca apareceria.
  ('51000000-0000-4000-8000-000000000013', '50000000-0000-4000-8000-000000000002',
   'teste-baguete', 'bread', '[TESTE] Baguete', 2.50, 'un', 1, true)
on conflict (id) do update set
  tier_id = excluded.tier_id,
  product_id = excluded.product_id,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  unit_price = excluded.unit_price,
  pricing_unit = excluded.pricing_unit,
  active = excluded.active;

insert into public.romaneios (id, destination_id, record_date, trip_number, status, created_by)
select '72000000-0000-4000-8000-000000000001', d.id,
       (now() at time zone 'America/Sao_Paulo')::date - 5, 1, 'enviado', 'Expedicao JC Teste'
from public.destinations d where upper(d.code) = 'EX'
on conflict (id) do update set
  record_date = excluded.record_date, status = excluded.status;

insert into public.romaneios (id, destination_id, record_date, trip_number, status, created_by)
select '72000000-0000-4000-8000-000000000002', d.id,
       (now() at time zone 'America/Sao_Paulo')::date - 3, 1, 'enviado', 'Expedicao JC Teste'
from public.destinations d where upper(d.code) = 'EX'
on conflict (id) do update set
  record_date = excluded.record_date, status = excluded.status;

-- Total do cenario: 180,00 + 133,00 = 313,00.
insert into public.romaneio_items (
  id, romaneio_id, product_id, product_source, product_name, qty_sent, qty_accepted
) values
  ('73000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000001',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ', 100, null),
  ('73000000-0000-4000-8000-000000000002', '72000000-0000-4000-8000-000000000002',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ', 60, 50),
  ('73000000-0000-4000-8000-000000000003', '72000000-0000-4000-8000-000000000001',
   'teste-ciabatta-buck', 'bread', '[TESTE] Ciabatta Buck', 3.5, null)
on conflict (id) do update set
  qty_sent = excluded.qty_sent,
  qty_accepted = excluded.qty_accepted,
  product_name = excluded.product_name;

-- ---------------------------------------------------------------------------
-- Cenario de historico para a media de saida no planejamento de producao.
--
-- O card de cada pao mostra quanto saiu de JC e JA no MESMO dia da semana da
-- data planejada, usando ate 8 ocorrencias validas em 12 semanas. Sem um
-- historico assim, o Banco Preview so consegue exibir "sem historico
-- suficiente" e o teste humano nao prova numero nenhum.
--
-- O pao abaixo existe so para isso e nao entra em nenhum outro cenario: as
-- datas ficam semanas atras, longe do "hoje menos 3/5" usado pelos demais.
--
-- Numeros escolhidos para que o teste tenha o que conferir:
--   JC envia 20 e sobram 4  -> saiu 16 em todas as semanas
--   JA envia 10 e sobram 2  -> saiu 8, MENOS na 3a e na 7a semana, em que a
--                              JA nao registra fechamento (dia descartado)
-- Esperado na tela: JC 16, JA 8, total 24, com a contagem de dias validos
-- diferente entre as duas lojas.
-- ---------------------------------------------------------------------------

insert into public.breads (id, name, days, active, unit, is_special, is_shelf)
values ('teste-historico', '[TESTE] Pao com Historico', '{0,1,2,3,4,5,6}', true, 'un', false, false)
on conflict (id) do update set
  name = excluded.name, active = excluded.active, unit = excluded.unit, days = excluded.days;

-- Os identificadores abaixo pertencem exclusivamente ao historico ficticio.
-- Como as datas avancam a cada dia, atualizar por id faria a linha de ontem
-- tentar ocupar uma data ainda usada pela fixture seguinte. Remover primeiro
-- evita a colisao sem tocar em romaneios ou sobras da operacao.
delete from public.romaneio_items
where id::text like '7ec00000-%'
   or id::text like '7ea00000-%';

delete from public.romaneios
where id::text like '7fc00000-%'
   or id::text like '7fa00000-%';

delete from public.sobras
where id::text like '7dc00000-%'
   or id::text like '7da00000-%';

with semanas as (
  select generate_series(1, 12) as n
), alvos as (
  -- Cobre o dia de hoje e o de amanha: o planejamento costuma ser montado
  -- para o dia seguinte, mas o teste pode abrir qualquer um dos dois.
  select n, offset_dia,
         ((now() at time zone 'America/Sao_Paulo')::date + offset_dia - (n * 7)) as record_date
  from semanas cross join (values (0), (1)) as dias(offset_dia)
), destinos as (
  select id, lower(code) as loja from public.destinations where lower(code) in ('jc', 'ja')
), planejado as (
  select a.n, a.offset_dia, a.record_date, d.id as destination_id, d.loja,
         -- uuid so aceita 0-9 e a-f: n vai ate 12 e offset ate 1, ambos em hex.
         ('7f' || case when d.loja = 'jc' then 'c' else 'a' end
            || '00000-0000-4000-8000-0000000000'
            || lpad(to_hex(a.n * 2 + a.offset_dia), 2, '0'))::uuid as romaneio_id,
         case when d.loja = 'jc' then 20 else 10 end as qty_sent,
         case when d.loja = 'jc' then 4 else 2 end as qty_leftover,
         -- A JA nao registra fechamento na 3a e na 7a semana: e o buraco que
         -- o card precisa mostrar como dia descartado, e nao como sobra zero.
         (d.loja = 'jc' or a.n not in (3, 7)) as registra_fechamento
  from alvos a cross join destinos d
)
insert into public.romaneios (id, destination_id, record_date, trip_number, status, created_by)
select romaneio_id, destination_id, record_date, 1, 'enviado', 'Expedicao JC Teste'
from planejado
on conflict (id) do update set
  destination_id = excluded.destination_id,
  record_date = excluded.record_date,
  status = excluded.status;

with semanas as (
  select generate_series(1, 12) as n
), alvos as (
  select n, offset_dia,
         ((now() at time zone 'America/Sao_Paulo')::date + offset_dia - (n * 7)) as record_date
  from semanas cross join (values (0), (1)) as dias(offset_dia)
), destinos as (
  select id, lower(code) as loja from public.destinations where lower(code) in ('jc', 'ja')
), planejado as (
  select a.n, a.offset_dia, a.record_date, d.loja,
         ('7f' || case when d.loja = 'jc' then 'c' else 'a' end
            || '00000-0000-4000-8000-0000000000'
            || lpad(to_hex(a.n * 2 + a.offset_dia), 2, '0'))::uuid as romaneio_id,
         ('7e' || case when d.loja = 'jc' then 'c' else 'a' end
            || '00000-0000-4000-8000-0000000000'
            || lpad(to_hex(a.n * 2 + a.offset_dia), 2, '0'))::uuid as item_id,
         case when d.loja = 'jc' then 20 else 10 end as qty_sent
  from alvos a cross join destinos d
)
insert into public.romaneio_items (
  id, romaneio_id, product_id, product_source, product_name, qty_sent, qty_accepted
)
select item_id, romaneio_id, 'teste-historico', 'bread', '[TESTE] Pao com Historico', qty_sent, null
from planejado
on conflict (id) do update set
  qty_sent = excluded.qty_sent,
  product_name = excluded.product_name;

with semanas as (
  select generate_series(1, 12) as n
), alvos as (
  select n, offset_dia,
         ((now() at time zone 'America/Sao_Paulo')::date + offset_dia - (n * 7)) as record_date
  from semanas cross join (values (0), (1)) as dias(offset_dia)
), lojas as (
  select unnest(array['jc', 'ja']) as loja
), planejado as (
  select a.n, a.offset_dia, a.record_date, l.loja,
         ('7d' || case when l.loja = 'jc' then 'c' else 'a' end
            || '00000-0000-4000-8000-0000000000'
            || lpad(to_hex(a.n * 2 + a.offset_dia), 2, '0'))::uuid as sobra_id,
         case when l.loja = 'jc' then 4 else 2 end as quantidade
  from alvos a cross join lojas l
  where l.loja = 'jc' or a.n not in (3, 7)
)
insert into public.sobras (
  id, record_date, responsible, product_id, quantity, obs,
  product_source, store, lot_code, pending_quantity, status,
  physical_location, reconciliation_status, updated_at
)
select
  sobra_id, record_date, 'Fechamento Teste', 'teste-historico', quantidade,
  '[TESTE] fechamento historico para a media de saida no planejamento',
  'bread', loja, 'L' || to_char(record_date, 'MMDD'), 0, 'resolved',
  'balcao_fechamento', 'not_required', now()
from planejado
on conflict (id) do update set
  record_date = excluded.record_date,
  quantity = excluded.quantity,
  store = excluded.store,
  lot_code = excluded.lot_code,
  pending_quantity = excluded.pending_quantity,
  status = excluded.status,
  reconciliation_status = excluded.reconciliation_status,
  updated_at = excluded.updated_at;

-- Piloto da jornada PJ, somente dados fictícios. Não converter pedidos legados.
-- INSERT sem UPDATE preserva os testes manuais ao repetir o seed de usuários.
insert into public.customers(id,name,doc,payment_term_days,active)
values ('96000000-0000-4000-8000-000000000001','[TESTE] Piloto PJ - prazo 7 dias','00.000.000/0096-00',7,true)
on conflict (id) do nothing;
insert into public.orders(id,store,order_type,order_group_id,bread_id,product_source,product_name,
  quantity,unit_price,pack_size,pricing_unit,customer_id,pj_client,order_date,delivery_date,pj_delivery_date,needs_production,obs)
select ('96000000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid,
  'pj','pj',('96000000-0000-4000-8000-0000000002'||lpad(n::text,2,'0'))::uuid,
  'teste-baguete','bread','[TESTE] Piloto PJ '||n||' - brioches',40,5,1,'un',
  '96000000-0000-4000-8000-000000000001','[TESTE] Piloto PJ - prazo 7 dias',
  private.data_na_padaria(),private.data_na_padaria()+2,private.data_na_padaria()+2,false,
  '[TESTE] Fase 2: conferir, revisar NF/cobrança e registrar saída separadamente.'
from generate_series(1,4) n
where not exists (select 1 from public.orders o
  where o.id=('96000000-0000-4000-8000-0000000001'||lpad(n::text,2,'0'))::uuid)
on conflict (id) do nothing;
insert into private.pj_flow(order_group_id)
select ('96000000-0000-4000-8000-0000000002'||lpad(n::text,2,'0'))::uuid
from generate_series(1,4) n on conflict do nothing;

-- Consumo semanal de insumos (fase 3A), somente dados ficticios.
-- Duas contagens JA FECHADAS nas duas semanas anteriores a atual (passado,
-- para o periodo aparecer pronto) e notas entre os dois sabados. A semana
-- atual fica livre para testar a abertura da contagem pela tela.
-- Esperado na tela /estoque/consumo (admin ou financeiro JC):
--   Farinha 120 + 200 - 150 = 170 kg, ok
--   Mussarela 20 + 25 - 12 = 33 kg, ok
--   Manteiga: incompleta (nota sem quantidade utilizavel)
--   Azeitona 2 + 0 - 6 = -4 kg, conferir
--   Total parcial: uma linha de nota sem classificacao (R$ 40)
insert into public.products(id,name,category,active,unit,kind,cost_price) values
  ('96200000-0000-4000-8000-000000000011','[TESTE] Farinha contagem','INSUMOS',true,'kg','insumo',3.00),
  ('96200000-0000-4000-8000-000000000012','[TESTE] Mussarela contagem','INSUMOS',true,'kg','insumo',38.00),
  ('96200000-0000-4000-8000-000000000013','[TESTE] Manteiga contagem','INSUMOS',true,'kg','insumo',40.00),
  ('96200000-0000-4000-8000-000000000014','[TESTE] Azeitona contagem','INSUMOS',true,'kg','insumo',25.00)
on conflict (id) do update set
  name = excluded.name, category = excluded.category, active = excluded.active,
  unit = excluded.unit, kind = excluded.kind, cost_price = excluded.cost_price;

-- Os insumos NAO ficam marcados para contagem: as contagens abaixo ja trazem
-- a lista fotografada, e marcar aqui mudaria a lista esperada pelo teste da
-- fase 2 (contagem_semanal_estoque.test.sql).

-- O seed roda de novo sobre banco que persiste: apaga o proprio espaco
-- (contagens e notas de identidade fixa) antes de recriar nas semanas certas.
delete from public.inventory_weekly_counts
where id in ('96200000-0000-4000-8000-0000000000a1','96200000-0000-4000-8000-0000000000a2');
delete from public.payable_purchases
where id in ('96200000-0000-4000-8000-0000000000b1','96200000-0000-4000-8000-0000000000b2',
             '96200000-0000-4000-8000-0000000000b3');

with semana as (
  select date_trunc('week', private.data_na_padaria())::date as atual
), fixture(id, semanas_atras) as (
  values ('96200000-0000-4000-8000-0000000000a1'::uuid, 14),
         ('96200000-0000-4000-8000-0000000000a2'::uuid, 7)
)
insert into public.inventory_weekly_counts(id,store,week_start,status,opened_by,opened_by_name,closed_at,closed_by,closed_by_name)
select fixture.id, 'jc', semana.atual - fixture.semanas_atras, 'fechada',
       user_account.id, 'Expedicao JC Teste',
       ((semana.atual - fixture.semanas_atras + 5)::timestamp + time '12:00') at time zone 'America/Sao_Paulo',
       user_account.id, 'Expedicao JC Teste'
from fixture
cross join semana
join auth.users user_account on lower(user_account.email) = 'rodrigao+teste-expedicao-jc@gmail.com'
on conflict (store, week_start) do nothing;

with fixture(count_id, product_id, quantity) as (
  values
    ('96200000-0000-4000-8000-0000000000a1'::uuid,'96200000-0000-4000-8000-000000000011'::uuid,120::numeric),
    ('96200000-0000-4000-8000-0000000000a1','96200000-0000-4000-8000-000000000012',20),
    ('96200000-0000-4000-8000-0000000000a1','96200000-0000-4000-8000-000000000013',10),
    ('96200000-0000-4000-8000-0000000000a1','96200000-0000-4000-8000-000000000014',2),
    ('96200000-0000-4000-8000-0000000000a2','96200000-0000-4000-8000-000000000011',150),
    ('96200000-0000-4000-8000-0000000000a2','96200000-0000-4000-8000-000000000012',12),
    ('96200000-0000-4000-8000-0000000000a2','96200000-0000-4000-8000-000000000013',8),
    ('96200000-0000-4000-8000-0000000000a2','96200000-0000-4000-8000-000000000014',6)
)
insert into public.inventory_weekly_count_items(count_id,product_id,quantity,unit)
select fixture.count_id, fixture.product_id, fixture.quantity, 'kg'
from fixture
where exists (select 1 from public.inventory_weekly_counts count_row where count_row.id = fixture.count_id);

-- b1: nota antiga (antes do primeiro sabado) so para o custo de referencia.
-- b2: compra a mao dentro do periodo, na quarta-feira entre os dois sabados.
-- b3: NF-e ficticia no mesmo dia, pendente de conferencia (manteiga sem
--     conversao e um item sem insumo), corrigivel pela tela do Contas a pagar.
with semana as (
  select date_trunc('week', private.data_na_padaria())::date as atual
), fixture(id, request_id, dias, total) as (
  values ('96200000-0000-4000-8000-0000000000b1'::uuid,'96200000-0000-4000-8000-0000000000c1'::uuid,-18,300::numeric),
         ('96200000-0000-4000-8000-0000000000b2','96200000-0000-4000-8000-0000000000c2',-5,1600)
)
insert into public.payable_purchases (
  id, request_id, store, supplier_id, purchase_date, origin, document_type,
  payment_method, status, total_value, notes, classification_status, created_by, created_at
)
select fixture.id, fixture.request_id, 'jc', '40000000-0000-4000-8000-000000000001',
       semana.atual + fixture.dias, 'manual', 'sem_nota', 'boleto', 'aberta', fixture.total,
       '[TESTE] Nota para o consumo semanal de insumos.', 'completa', user_account.id,
       ((semana.atual + fixture.dias)::timestamp + time '10:00') at time zone 'America/Sao_Paulo'
from fixture
cross join semana
join auth.users user_account on lower(user_account.email) = 'rodrigao+teste-financeiro-jc@gmail.com'
where exists (select 1 from public.suppliers supplier where supplier.id = '40000000-0000-4000-8000-000000000001');

insert into public.payable_purchases (
  id, request_id, store, supplier_id, purchase_date, origin, document_type,
  payment_method, status, total_value, notes, nfe_key, nfe_number, nfe_series,
  nfe_issued_at, classification_status, created_by, created_at
)
select '96200000-0000-4000-8000-0000000000b3', '96200000-0000-4000-8000-0000000000c3', 'jc',
       '40000000-0000-4000-8000-000000000001',
       date_trunc('week', private.data_na_padaria())::date - 5, 'xml', 'nfe', 'boleto', 'aberta', 240,
       '[TESTE] NF-e pendente para o consumo semanal de insumos.',
       '35260912345678000195550010009620011009620011', '962001', '1',
       date_trunc('week', private.data_na_padaria())::date - 5, 'pendente', user_account.id,
       ((date_trunc('week', private.data_na_padaria())::date - 5)::timestamp + time '11:00') at time zone 'America/Sao_Paulo'
from auth.users user_account
where lower(user_account.email) = 'rodrigao+teste-financeiro-jc@gmail.com'
  and exists (select 1 from public.suppliers supplier where supplier.id = '40000000-0000-4000-8000-000000000001');

with fixture(purchase_id, product_id, item_name, unit, quantity, unit_price, usable_quantity, normalized_unit_cost, mapping_status) as (
  values
    ('96200000-0000-4000-8000-0000000000b1'::uuid,'96200000-0000-4000-8000-000000000011'::uuid,'[TESTE] Farinha 25kg','sc',4::numeric,75::numeric,100::numeric,3.00::numeric,'mapeado'),
    ('96200000-0000-4000-8000-0000000000b2','96200000-0000-4000-8000-000000000011','[TESTE] Farinha 25kg','sc',8,87.5,200,3.50,'mapeado'),
    ('96200000-0000-4000-8000-0000000000b2','96200000-0000-4000-8000-000000000012','[TESTE] Mussarela forma','kg',25,36,25,36.00,'mapeado'),
    ('96200000-0000-4000-8000-0000000000b3','96200000-0000-4000-8000-000000000013','[TESTE] Manteiga caixa','cx',1,200,null,null,'mapeado'),
    ('96200000-0000-4000-8000-0000000000b3',null,'[TESTE] Item sem classificacao','un',1,40,null,null,'pendente')
)
insert into public.payable_purchase_items(purchase_id,product_id,item_name,unit,quantity,unit_price,usable_quantity,normalized_unit_cost,mapping_status)
select fixture.*
from fixture
where exists (select 1 from public.payable_purchases purchase where purchase.id = fixture.purchase_id);

-- Vinculos de NF-e, fase 3: duas memorias ficticias da Manteiga contagem, uma
-- para o Administrador desligar e religar e outra para o Financeiro Catalogo
-- corrigir o fator no navegador. O roteiro deixa as duas ligadas ao terminar;
-- aqui o seed apaga o historico delas e volta ao estado conhecido.
delete from public.payable_product_mapping_corrections
where mapping_id in ('96500000-0000-4000-8000-000000000101', '96500000-0000-4000-8000-000000000102');

with fixture(id, code, description) as (
  values
    ('96500000-0000-4000-8000-000000000101'::uuid, 'TESTE-MANT-ADM', '[TESTE] Manteiga caixa memoria admin'),
    ('96500000-0000-4000-8000-000000000102'::uuid, 'TESTE-MANT-FIN', '[TESTE] Manteiga caixa memoria financeiro')
)
insert into public.payable_product_mappings (
  id, supplier_id, supplier_product_code, supplier_ean, supplier_description, purchase_unit,
  base_product_id, base_unit, conversion_basis, conversion_factor, factor_confirmed, active,
  last_confirmed_by
)
select fixture.id, '40000000-0000-4000-8000-000000000001', fixture.code, null, fixture.description, 'CX',
       '96200000-0000-4000-8000-000000000013', 'kg', 'package', 10, true, true, user_account.id
from fixture
-- Autor: a mesma conta das notas ficticias acima. A prova de repeticao do
-- seed (scripts/verify-preview-seed-repeatability.mjs) apaga a conta de
-- administrador ao terminar, e a memoria nao pode prender esse apagamento.
join auth.users user_account on lower(user_account.email) = 'rodrigao+teste-financeiro-jc@gmail.com'
where exists (select 1 from public.suppliers supplier where supplier.id = '40000000-0000-4000-8000-000000000001')
on conflict (id) do update set
  supplier_id = excluded.supplier_id, supplier_product_code = excluded.supplier_product_code,
  supplier_ean = excluded.supplier_ean, supplier_description = excluded.supplier_description,
  purchase_unit = excluded.purchase_unit, base_product_id = excluded.base_product_id,
  base_unit = excluded.base_unit, conversion_basis = excluded.conversion_basis,
  conversion_factor = excluded.conversion_factor, factor_confirmed = excluded.factor_confirmed,
  active = excluded.active, last_confirmed_by = excluded.last_confirmed_by,
  last_confirmed_at = now(), updated_at = now();

-- Vinculos de NF-e, fase 4: nota ficticia com um item gravado no produto errado
-- (maionese em balde ligada a "nota errada" com fator 7), para o Financeiro
-- Catalogo corrigir para "nota certa" e desfazer no navegador. O roteiro
-- termina desfazendo; aqui o seed apaga o historico desses produtos (o
-- desfazer antes da correcao que ele aponta) e volta itens e custos ao estado
-- conhecido.
delete from public.payable_purchase_item_corrections
where undoes_correction_id is not null
  and product_ids && array['96600000-0000-4000-8000-000000000011', '96600000-0000-4000-8000-000000000012']::uuid[];
delete from public.payable_purchase_item_corrections
where product_ids && array['96600000-0000-4000-8000-000000000011', '96600000-0000-4000-8000-000000000012']::uuid[];
delete from public.payable_purchases where id = '96600000-0000-4000-8000-0000000000b1';

insert into public.products(id, name, category, active, unit, kind, cost_price, is_fabricacao_propria) values
  ('96600000-0000-4000-8000-000000000011', '[TESTE] Vinculo nota errada', 'Insumos', true, 'kg', 'insumo', 5.43, false),
  ('96600000-0000-4000-8000-000000000012', '[TESTE] Vinculo nota certa', 'Insumos', true, 'kg', 'insumo', 10.00, false)
on conflict (id) do update set
  name = excluded.name, category = excluded.category, active = excluded.active,
  unit = excluded.unit, kind = excluded.kind, cost_price = excluded.cost_price,
  is_fabricacao_propria = excluded.is_fabricacao_propria;

insert into public.payable_purchases (
  id, request_id, store, supplier_id, purchase_date, origin, document_type,
  payment_method, status, total_value, notes, nfe_key, nfe_number, nfe_series,
  nfe_issued_at, classification_status, created_by
)
select '96600000-0000-4000-8000-0000000000b1', '96600000-0000-4000-8000-0000000000c1', 'jc',
       '40000000-0000-4000-8000-000000000001',
       private.data_na_padaria() - 20, 'xml', 'nfe', 'boleto', 'aberta', 152,
       '[TESTE] NF-e com item no produto errado, para a correcao de notas.',
       '35260912345678000195550010009660011009660011', '966001', '1',
       private.data_na_padaria() - 20, 'completa', user_account.id
from auth.users user_account
where lower(user_account.email) = 'rodrigao+teste-financeiro-jc@gmail.com'
  and exists (select 1 from public.suppliers supplier where supplier.id = '40000000-0000-4000-8000-000000000001');

insert into public.payable_purchase_items (
  id, purchase_id, product_id, item_name, unit, quantity, unit_price, source_line_number,
  source_product_code, source_description, source_unit, source_quantity, conversion_basis,
  conversion_factor, usable_quantity, normalized_unit_cost, category_snapshot, mapping_status, cost_applied
)
select '96600000-0000-4000-8000-0000000000d1', '96600000-0000-4000-8000-0000000000b1',
       '96600000-0000-4000-8000-000000000011', '[TESTE] Vinculo nota errada', 'kg', 4, 38, 1,
       'TESTE-MAI-BALDE', '[TESTE] Maionese balde 3kg', 'UN', 4, 'simple',
       7, 28, 5.428571, 'Insumos', 'mapeado', true
where exists (select 1 from public.payable_purchases purchase where purchase.id = '96600000-0000-4000-8000-0000000000b1');

-- Vinculos de NF-e, fase 5: (1) margarina lancada como uso ou despesa numa
-- conta PAGA, com rateio em CMV, lancamentos no livro e memoria de uso ou
-- despesa ligada, para o Financeiro Catalogo tirar de uso ou despesa e desfazer;
-- (2) pano ligado a um produto, para marcar como uso ou despesa e desfazer. Os
-- roteiros terminam desfazendo; aqui o seed apaga o historico desses produtos
-- e desses itens (a troca entre uso ou despesa e revenda sem cadastro nao tem
-- produto) e volta itens, custos, livro e memoria ao estado conhecido. Datas
-- fixas em marco de 2025, longe dos meses que os indicadores de preco conferem.
-- Como todo item classificado em producao, os itens tem a data da decisao, e a
-- memoria da margarina nasce junto com ela (a importacao grava as duas na mesma
-- transacao): sem isso a correcao nao sabe se a memoria e mais nova que a nota.
delete from public.payable_purchase_item_corrections
where undoes_correction_id is not null
  and (product_ids && array['96700000-0000-4000-8000-000000000011', '96700000-0000-4000-8000-000000000012']::uuid[]
       or item_ids && array['96700000-0000-4000-8000-0000000000d1', '96700000-0000-4000-8000-0000000000d2']::uuid[]);
delete from public.payable_purchase_item_corrections
where product_ids && array['96700000-0000-4000-8000-000000000011', '96700000-0000-4000-8000-000000000012']::uuid[]
   or item_ids && array['96700000-0000-4000-8000-0000000000d1', '96700000-0000-4000-8000-0000000000d2']::uuid[];
delete from public.finance_entries
where source = 'contas_pagar' and source_ref = '96700000-0000-4000-8000-0000000000e1';
delete from public.payable_purchases
where id in ('96700000-0000-4000-8000-0000000000b1', '96700000-0000-4000-8000-0000000000b2');
delete from public.payable_non_catalog_mappings where id = '96700000-0000-4000-8000-0000000000f1';

insert into public.products(id, name, category, active, unit, kind, cost_price, is_fabricacao_propria) values
  ('96700000-0000-4000-8000-000000000011', '[TESTE] Vinculo uso destino', 'Insumos', true, 'kg', 'insumo', 8.00, false),
  ('96700000-0000-4000-8000-000000000012', '[TESTE] Vinculo uso pano', 'Higiene e limpeza', true, 'un', 'insumo', 95.00, false)
on conflict (id) do update set
  name = excluded.name, category = excluded.category, active = excluded.active,
  unit = excluded.unit, kind = excluded.kind, cost_price = excluded.cost_price,
  is_fabricacao_propria = excluded.is_fabricacao_propria;

insert into public.payable_purchases (
  id, request_id, store, supplier_id, purchase_date, origin, document_type,
  payment_method, status, total_value, notes, nfe_key, nfe_number, nfe_series,
  nfe_issued_at, classification_status, created_by
)
select fixture.id, fixture.request_id, 'jc', '40000000-0000-4000-8000-000000000001',
       fixture.issued, 'xml', 'nfe', 'boleto', fixture.status, fixture.total,
       fixture.notes, fixture.nfe_key, fixture.nfe_number, '1', fixture.issued, 'completa', user_account.id
from (values
  ('96700000-0000-4000-8000-0000000000b1'::uuid, '96700000-0000-4000-8000-0000000000c1'::uuid, date '2025-03-10', 'paga', 270::numeric,
   '[TESTE] NF-e paga com margarina lancada como uso ou despesa.', '35260912345678000195550010009670011009670011', '967001'),
  ('96700000-0000-4000-8000-0000000000b2'::uuid, '96700000-0000-4000-8000-0000000000c2'::uuid, date '2025-03-12', 'aberta', 95::numeric,
   '[TESTE] NF-e com pano ligado a produto, para virar uso ou despesa.', '35260912345678000195550010009670021009670021', '967002')
) as fixture(id, request_id, issued, status, total, notes, nfe_key, nfe_number)
join auth.users user_account on lower(user_account.email) = 'rodrigao+teste-financeiro-jc@gmail.com'
where exists (select 1 from public.suppliers supplier where supplier.id = '40000000-0000-4000-8000-000000000001');

insert into public.payable_purchase_items (
  id, purchase_id, product_id, item_name, unit, quantity, unit_price, source_line_number,
  source_product_code, source_description, source_unit, source_quantity, conversion_basis,
  conversion_factor, usable_quantity, normalized_unit_cost, category_snapshot, mapping_status, cost_applied,
  mapping_confirmed_at
)
select fixture.*
from (values
  ('96700000-0000-4000-8000-0000000000d1'::uuid, '96700000-0000-4000-8000-0000000000b1'::uuid, null::uuid,
   '[TESTE] Margarina caixa uso', 'CX', 1::numeric, 270::numeric, 1, 'TESTE-MARG-USO', '[TESTE] Margarina caixa uso',
   'CX', 1::numeric, null::text, null::numeric, null::numeric, null::numeric, null::text, 'nao_aplicavel', null::boolean,
   timestamptz '2025-03-10 12:00:00+00'),
  ('96700000-0000-4000-8000-0000000000d2'::uuid, '96700000-0000-4000-8000-0000000000b2'::uuid, '96700000-0000-4000-8000-000000000012'::uuid,
   '[TESTE] Vinculo uso pano', 'un', 1::numeric, 95::numeric, 1, 'TESTE-PANO-USO', '[TESTE] Pano multiuso rolao',
   'UN', 1::numeric, 'simple', 1::numeric, 1::numeric, 95::numeric, 'Higiene e limpeza', 'mapeado', true,
   timestamptz '2025-03-12 12:00:00+00')
) as fixture
where exists (select 1 from public.payable_purchases purchase where purchase.id = fixture.column2);

-- Parcela paga com R$ 5 de juros, rateio em CMV e lancamentos gerados pela
-- funcao oficial da baixa (principal em CMV e juros em Financeiras).
insert into public.payable_installments (id, purchase_id, installment_number, due_date, amount, status, paid_date, paid_amount, paid_method)
select '96700000-0000-4000-8000-0000000000e1', '96700000-0000-4000-8000-0000000000b1', 1,
       date '2025-03-20', 270, 'paga', date '2025-03-22', 275, 'boleto'
where exists (select 1 from public.payable_purchases purchase where purchase.id = '96700000-0000-4000-8000-0000000000b1');
insert into public.payable_purchase_categories (purchase_id, category_id, amount)
select '96700000-0000-4000-8000-0000000000b1', category.id, 270
from public.finance_categories category
where category.key = 'cmv_materia_prima'
  and exists (select 1 from public.payable_purchases purchase where purchase.id = '96700000-0000-4000-8000-0000000000b1');
select private.sync_payable_finance_entries('96700000-0000-4000-8000-0000000000e1', user_account.id, null)
from auth.users user_account
where lower(user_account.email) = 'rodrigao+teste-financeiro-jc@gmail.com'
  and exists (select 1 from public.payable_installments installment where installment.id = '96700000-0000-4000-8000-0000000000e1');

-- Memoria de uso ou despesa ligada para a margarina, gravada junto com a nota:
-- a correcao a desliga (ou troca o tipo) e o desfazer a volta.
insert into public.payable_non_catalog_mappings (
  id, supplier_id, supplier_product_code, supplier_ean, supplier_description, purchase_unit, active, last_confirmed_by,
  last_confirmed_at, updated_at
)
select '96700000-0000-4000-8000-0000000000f1', '40000000-0000-4000-8000-000000000001', 'TESTE-MARG-USO', null,
       '[TESTE] Margarina caixa uso', 'CX', true, user_account.id,
       timestamptz '2025-03-10 12:00:00+00', timestamptz '2025-03-10 12:00:00+00'
from auth.users user_account
where lower(user_account.email) = 'rodrigao+teste-financeiro-jc@gmail.com'
  and exists (select 1 from public.suppliers supplier where supplier.id = '40000000-0000-4000-8000-000000000001');

-- Indicadores da formação de preço: setembro fictício provisório e outubro
-- fictício completo. As datas fixas permitem conferir os dois estados com
-- private.pricing_financial_indicators_report('2026-11-01') durante o ensaio.

insert into public.finance_accounts (id, key, label, kind, active)
values ('96400000-0000-4000-8000-0000000000a1', 'pricing_indicators_seed', '[TESTE] Indicadores de preço', 'banco', true)
on conflict (id) do nothing;

insert into public.breads (id, name, days, active, unit, is_special, is_shelf, avg_unit_weight_kg)
values
  ('pricing-indicators-weighted', '[TESTE] Indicadores pão pesado', '{0,1,2,3,4,5,6}', true, 'un', false, false, 0.5),
  ('pricing-indicators-no-weight', '[TESTE] Indicadores pão sem peso', '{0,1,2,3,4,5,6}', true, 'un', false, false, null)
on conflict (id) do update set avg_unit_weight_kg = excluded.avg_unit_weight_kg;

-- Desde a formação de preço 0c o peso vem da ficha técnica do produto ligado
-- ao pão, e o peso médio acima não é mais lido. A ficha tem 600 g de massa
-- crua e 500 g assado por unidade, de propósito diferente dos 500 g do
-- cadastro de pães: no Preview, setembro mostra 37,2 kg (62 × 0,6) e não 31 kg.
-- O pão sem peso não tem produto ligado e segue fora da cobertura.
insert into public.products (id, name, category, active, unit, kind, is_fabricacao_propria, legacy_bread_id)
values ('96400000-0000-4000-8000-0000000007a1', '[TESTE] Indicadores pão pesado', 'Paes', true, 'un', 'final', true, 'pricing-indicators-weighted')
on conflict (id) do update set
  name = excluded.name,
  active = excluded.active,
  unit = excluded.unit,
  legacy_bread_id = excluded.legacy_bread_id;

insert into public.product_recipe_yields (product_id, product_variant_id, basis, dough_weight_kg, finished_weight_kg, yield_units)
values ('96400000-0000-4000-8000-0000000007a1', null, 'dough', 1.2, 1.0, 2)
on conflict (product_id) where product_variant_id is null do update set
  basis = excluded.basis,
  dough_weight_kg = excluded.dough_weight_kg,
  finished_weight_kg = excluded.finished_weight_kg,
  yield_units = excluded.yield_units;

insert into public.finance_entries (
  id, request_id, entry_type, category_id, account_id, store, competence_month,
  due_date, planned_amount, paid_date, amount, payment_method, description,
  source, created_by
)
select fixture.id, fixture.request_id, 'lancamento', category.id,
  '96400000-0000-4000-8000-0000000000a1', fixture.store, fixture.month_start,
  fixture.month_start, fixture.amount, fixture.month_start, fixture.amount,
  'outro', fixture.description, 'avulso', actor.user_id
from (values
  ('96400000-0000-4000-8000-000000000101'::uuid, '96400000-0000-4000-8000-000000000201'::uuid, date '2026-09-01', 'jc', 'clientes_pj', 2000::numeric, '[TESTE] Receita PJ setembro'),
  ('96400000-0000-4000-8000-000000000103'::uuid, '96400000-0000-4000-8000-000000000203'::uuid, date '2026-09-01', 'geral', 'ocupacao', 1000::numeric, '[TESTE] Ocupação setembro'),
  ('96400000-0000-4000-8000-000000000104'::uuid, '96400000-0000-4000-8000-000000000204'::uuid, date '2026-09-01', 'jc', 'mao_obra_balcao_jc', 200::numeric, '[TESTE] Balcão setembro'),
  ('96400000-0000-4000-8000-000000000105'::uuid, '96400000-0000-4000-8000-000000000205'::uuid, date '2026-09-01', 'geral', 'mao_obra_encargos', 100::numeric, '[TESTE] Encargos sem equipe setembro'),
  ('96400000-0000-4000-8000-000000000106'::uuid, '96400000-0000-4000-8000-000000000206'::uuid, date '2026-09-01', 'geral', 'mao_obra_diarias', 60::numeric, '[TESTE] Diárias sem equipe setembro'),
  ('96400000-0000-4000-8000-000000000107'::uuid, '96400000-0000-4000-8000-000000000207'::uuid, date '2026-09-01', 'geral', 'mao_obra_producao', 116.25::numeric, '[TESTE] Produção setembro'),
  ('96400000-0000-4000-8000-000000000108'::uuid, '96400000-0000-4000-8000-000000000208'::uuid, date '2026-09-01', 'geral', 'cmv_materia_prima', 999::numeric, '[TESTE] CMV excluído setembro'),
  ('96400000-0000-4000-8000-000000000109'::uuid, '96400000-0000-4000-8000-000000000209'::uuid, date '2026-09-01', 'geral', 'impostos', 888::numeric, '[TESTE] Imposto excluído setembro'),
  ('96400000-0000-4000-8000-00000000010a'::uuid, '96400000-0000-4000-8000-00000000020a'::uuid, date '2026-09-01', 'geral', 'taxas_cartao_apps', 777::numeric, '[TESTE] Taxa excluída setembro'),
  ('96400000-0000-4000-8000-00000000010b'::uuid, '96400000-0000-4000-8000-00000000020b'::uuid, date '2026-09-01', 'geral', 'emprestimos', 666::numeric, '[TESTE] Abaixo da linha excluído setembro'),
  ('96400000-0000-4000-8000-00000000010c'::uuid, '96400000-0000-4000-8000-00000000020c'::uuid, date '2026-09-01', 'geral', 'servicos_terceiros', 500::numeric, '[TESTE] Estorno excluído setembro'),
  ('96400000-0000-4000-8000-000000000111'::uuid, '96400000-0000-4000-8000-000000000211'::uuid, date '2026-10-01', 'jc', 'clientes_pj', 1000::numeric, '[TESTE] Receita PJ outubro'),
  ('96400000-0000-4000-8000-000000000113'::uuid, '96400000-0000-4000-8000-000000000213'::uuid, date '2026-10-01', 'geral', 'ocupacao', 2000::numeric, '[TESTE] Ocupação outubro'),
  ('96400000-0000-4000-8000-000000000114'::uuid, '96400000-0000-4000-8000-000000000214'::uuid, date '2026-10-01', 'jc', 'mao_obra_balcao_jc', 400::numeric, '[TESTE] Balcão outubro'),
  ('96400000-0000-4000-8000-000000000115'::uuid, '96400000-0000-4000-8000-000000000215'::uuid, date '2026-10-01', 'geral', 'mao_obra_producao', 178.125::numeric, '[TESTE] Produção outubro')
) fixture(id, request_id, month_start, store, category_key, amount, description)
join public.finance_categories category on category.key = fixture.category_key
cross join lateral (
  select profile.user_id
  from public.app_profiles profile
  where profile.role = 'financeiro' and profile.active
  order by profile.user_id
  limit 1
) actor
on conflict (id) do update set amount = excluded.amount, planned_amount = excluded.planned_amount;

-- A receita da Buck nasce no recebimento de uma cobrança; não se lança
-- diretamente no livro-caixa. O fluxo oficial provisiona a conta de Financeiro.
insert into public.receivables (
  id, request_id, customer_id, origin, finance_category_id, description,
  invoice_date, original_due_date, due_date, amount, created_by, period_start, period_end
)
select fixture.id, fixture.request_id, customer.id, 'romaneio_ex', category.id, fixture.description,
  fixture.invoice_date, fixture.due_date, fixture.due_date, fixture.amount,
  actor.user_id, fixture.period_start, fixture.period_end
from (values
  ('96400000-0000-4000-8000-000000000301'::uuid, '96400000-0000-4000-8000-000000000401'::uuid, date '2026-09-06', date '2026-09-21', date '2026-08-31', date '2026-09-06', 1000::numeric, '[TESTE] Buck setembro'),
  ('96400000-0000-4000-8000-000000000302'::uuid, '96400000-0000-4000-8000-000000000402'::uuid, date '2026-10-04', date '2026-10-19', date '2026-09-28', date '2026-10-04', 2000::numeric, '[TESTE] Buck outubro')
) fixture(id, request_id, invoice_date, due_date, period_start, period_end, amount, description)
join public.customers customer on customer.id = '60000000-0000-4000-8000-000000000009'
join public.finance_categories category on category.key = 'buck_ex'
cross join lateral (
  select profile.user_id
  from public.app_profiles profile
  where profile.role = 'financeiro' and profile.active
  order by profile.user_id
  limit 1
) actor
on conflict (id) do nothing;

insert into public.receivable_receipts (
  id, request_id, receivable_id, received_date, amount, method, account_id, created_by
)
select fixture.id, fixture.request_id, fixture.receivable_id, fixture.received_date,
  fixture.amount, 'outro', account.id, actor.user_id
from (values
  ('96400000-0000-4000-8000-000000000501'::uuid, '96400000-0000-4000-8000-000000000601'::uuid, '96400000-0000-4000-8000-000000000301'::uuid, date '2026-09-06', 1000::numeric),
  ('96400000-0000-4000-8000-000000000502'::uuid, '96400000-0000-4000-8000-000000000602'::uuid, '96400000-0000-4000-8000-000000000302'::uuid, date '2026-10-04', 2000::numeric)
) fixture(id, request_id, receivable_id, received_date, amount)
join public.finance_accounts account on account.id = '96400000-0000-4000-8000-0000000000a1'
cross join lateral (
  select profile.user_id
  from public.app_profiles profile
  where profile.role = 'financeiro' and profile.active
  order by profile.user_id
  limit 1
) actor
on conflict (id) do nothing;

select private.lancar_recibo_no_livro(receipt.id, receipt.created_by)
from public.receivable_receipts receipt
where receipt.id in (
  '96400000-0000-4000-8000-000000000501',
  '96400000-0000-4000-8000-000000000502'
);

select private.atualizar_situacao_receivable(receivable.id)
from public.receivables receivable
where receivable.id in (
  '96400000-0000-4000-8000-000000000301',
  '96400000-0000-4000-8000-000000000302'
);

update public.finance_entries
set reversed_at = now(),
    reversed_by = (select profile.user_id from public.app_profiles profile where profile.role = 'financeiro' and profile.active order by profile.user_id limit 1),
    reversal_reason = '[TESTE] Lançamento estornado'
where id = '96400000-0000-4000-8000-00000000010c';

-- Semana da Buck já cobrada, para o Fechamento EX mostrar o que foi cobrado
-- (Tabela Buck, fase 3). Semana fixa de 17/08 a 23/08/2026, longe das datas
-- relativas a "hoje" e das semanas que os testes de banco cobram.
--
-- A cobrança guarda a foto de dois romaneios e dois ajustes:
--   18/08: 80 [TESTE] Brioche PJ a 1,20 e 2 kg de [TESTE] Ciabatta Buck a 38,00
--   20/08: 40 [TESTE] Brioche PJ, cobrados pelo enviado (sem conferência)
--   ajustes: 4 [TESTE] Baguete sem romaneio (+10,00) e desconto (-5,00)
--   cobrado: 144,00 + 76,00 + 10,00 - 5,00 = 225,00, já recebido.
-- Depois da cobrança a EX conferiu 36 dos 40 brioches de 20/08 e saiu um
-- romaneio de 22/08 com 10 [TESTE] Baguete: o Fechamento EX mostra -4 brioches
-- (cobrado a mais, -4,80) e +10 baguetes (entregue depois, não cobrado, 25,00).
insert into public.romaneios (id, destination_id, record_date, trip_number, status, created_by)
select fixture.id, d.id, fixture.record_date, 1, fixture.status, 'Expedicao JC Teste'
from (values
  ('96800000-0000-4000-8000-000000000001'::uuid, date '2026-08-18', 'conferido'),
  ('96800000-0000-4000-8000-000000000002'::uuid, date '2026-08-20', 'conferido'),
  ('96800000-0000-4000-8000-000000000003'::uuid, date '2026-08-22', 'enviado')
) fixture(id, record_date, status)
cross join lateral (
  select destination.id from public.destinations destination
  where upper(destination.code) = 'EX' and destination.active
  order by destination.id limit 1
) d
on conflict (id) do update set
  destination_id = excluded.destination_id,
  record_date = excluded.record_date,
  trip_number = excluded.trip_number,
  status = excluded.status;

insert into public.romaneio_items (
  id, romaneio_id, product_id, product_source, product_name, qty_sent, qty_accepted
) values
  ('96800000-0000-4000-8000-000000000011', '96800000-0000-4000-8000-000000000001',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ', 80, 80),
  ('96800000-0000-4000-8000-000000000012', '96800000-0000-4000-8000-000000000001',
   'teste-ciabatta-buck', 'bread', '[TESTE] Ciabatta Buck', 2, 2),
  ('96800000-0000-4000-8000-000000000013', '96800000-0000-4000-8000-000000000002',
   'teste-brioche-pj', 'bread', '[TESTE] Brioche PJ', 40, 36),
  ('96800000-0000-4000-8000-000000000014', '96800000-0000-4000-8000-000000000003',
   'teste-baguete', 'bread', '[TESTE] Baguete', 10, null)
on conflict (id) do update set
  romaneio_id = excluded.romaneio_id,
  product_id = excluded.product_id,
  product_source = excluded.product_source,
  product_name = excluded.product_name,
  qty_sent = excluded.qty_sent,
  qty_accepted = excluded.qty_accepted;

insert into public.receivables (
  id, request_id, customer_id, origin, finance_category_id, description,
  invoice_date, original_due_date, due_date, amount, created_by, period_start, period_end
)
select '96800000-0000-4000-8000-000000000021', '96800000-0000-4000-8000-000000000022',
  customer.id, 'romaneio_ex', category.id, 'Buck · semana de 17/08 a 23/08/2026',
  date '2026-08-23', date '2026-09-07', date '2026-09-07', 225.00, actor.user_id,
  date '2026-08-17', date '2026-08-23'
from public.customers customer
join public.finance_categories category on category.key = 'buck_ex'
cross join lateral (
  select profile.user_id
  from public.app_profiles profile
  where profile.role = 'financeiro' and profile.active
  order by profile.user_id
  limit 1
) actor
where customer.id = '60000000-0000-4000-8000-000000000009'
on conflict (id) do nothing;

insert into public.receivable_romaneio_lines (
  id, receivable_id, product_source, product_id, product_name, unidade,
  quantidade, preco_unitario, total, itens
)
select fixture.id, receivable.id, fixture.product_source, fixture.product_id, fixture.product_name,
  fixture.unidade, fixture.quantidade, fixture.preco_unitario, fixture.total, fixture.itens
from (values
  ('96800000-0000-4000-8000-000000000031'::uuid, 'bread', 'teste-brioche-pj', '[TESTE] Brioche PJ', 'un',
   120::numeric, 1.20::numeric, 144.00::numeric,
   '[{"romaneio_id": "96800000-0000-4000-8000-000000000001", "romaneio_item_id": "96800000-0000-4000-8000-000000000011", "record_date": "2026-08-18", "romaneio_status": "conferido", "qty_sent": 80, "qty_accepted": 80, "quantidade_usada": 80, "origem_quantidade": "aceito"},
     {"romaneio_id": "96800000-0000-4000-8000-000000000002", "romaneio_item_id": "96800000-0000-4000-8000-000000000013", "record_date": "2026-08-20", "romaneio_status": "enviado", "qty_sent": 40, "qty_accepted": null, "quantidade_usada": 40, "origem_quantidade": "enviado"}]'::jsonb),
  ('96800000-0000-4000-8000-000000000032'::uuid, 'bread', 'teste-ciabatta-buck', '[TESTE] Ciabatta Buck', 'kg',
   2::numeric, 38.00::numeric, 76.00::numeric,
   '[{"romaneio_id": "96800000-0000-4000-8000-000000000001", "romaneio_item_id": "96800000-0000-4000-8000-000000000012", "record_date": "2026-08-18", "romaneio_status": "conferido", "qty_sent": 2, "qty_accepted": 2, "quantidade_usada": 2, "origem_quantidade": "aceito"}]'::jsonb)
) fixture(id, product_source, product_id, product_name, unidade, quantidade, preco_unitario, total, itens)
join public.receivables receivable on receivable.id = '96800000-0000-4000-8000-000000000021'
on conflict (id) do nothing;

insert into public.receivable_adjustments (
  id, receivable_id, position, kind, description, product_name, quantity, unit, unit_price, amount, created_by
)
select fixture.id, receivable.id, fixture.position, fixture.kind, fixture.description,
  fixture.product_name, fixture.quantity, fixture.unit, fixture.unit_price, fixture.amount, receivable.created_by
from (values
  ('96800000-0000-4000-8000-000000000041'::uuid, 1::smallint, 'produto_sem_romaneio', 'Saiu no carro sem romaneio',
   '[TESTE] Baguete', 4::numeric, 'un', 2.50::numeric, 10.00::numeric),
  ('96800000-0000-4000-8000-000000000042'::uuid, 2::smallint, 'acerto', 'Desconto combinado com a Buck',
   null, null::numeric, null, null::numeric, -5.00::numeric)
) fixture(id, position, kind, description, product_name, quantity, unit, unit_price, amount)
join public.receivables receivable on receivable.id = '96800000-0000-4000-8000-000000000021'
on conflict (id) do nothing;

insert into public.receivable_receipts (
  id, request_id, receivable_id, received_date, amount, method, account_id, created_by
)
select '96800000-0000-4000-8000-000000000051', '96800000-0000-4000-8000-000000000052',
  receivable.id, date '2026-08-28', 225.00, 'outro', account.id, receivable.created_by
from public.receivables receivable
join public.finance_accounts account on account.id = '96400000-0000-4000-8000-0000000000a1'
where receivable.id = '96800000-0000-4000-8000-000000000021'
on conflict (id) do nothing;

select private.lancar_recibo_no_livro(receipt.id, receipt.created_by)
from public.receivable_receipts receipt
where receipt.id = '96800000-0000-4000-8000-000000000051';

select private.atualizar_situacao_receivable(receivable.id)
from public.receivables receivable
where receivable.id = '96800000-0000-4000-8000-000000000021';

insert into public.cash_closings (
  closing_date, weekday_label, store, sales_amount, ifood_sales_amount,
  total_amount, created_by, created_by_name
)
select day_date::date, to_char(day_date, 'FMDay'), store,
  case when store = 'jc' and day_date::date = date '2026-09-01' then 10000 else 0 end,
  case when store = 'jc' and day_date::date = date '2026-09-01' then 600 else 0 end,
  case when store = 'jc' and day_date::date = date '2026-09-01' then 10000 else 0 end,
  'indicadores-preco-seed', '[TESTE] Indicadores admin'
from generate_series(date '2026-09-01', date '2026-09-30', interval '1 day') day(day_date)
cross join (values ('jc'::text), ('ja'::text)) stores(store)
where (store <> 'jc' or extract(dow from day_date) <> 0)
  and not (store = 'ja' and day_date::date = date '2026-09-15')
on conflict (store, closing_date) do nothing;

insert into public.cash_closings (
  closing_date, weekday_label, store, sales_amount, ifood_sales_amount,
  total_amount, created_by, created_by_name
)
select day_date::date, to_char(day_date, 'FMDay'), store,
  case when store = 'jc' and day_date::date = date '2026-10-01' then 20000 else 0 end,
  case when store = 'jc' and day_date::date = date '2026-10-01' then 1000 else 0 end,
  case when store = 'jc' and day_date::date = date '2026-10-01' then 20000 else 0 end,
  'indicadores-preco-seed', '[TESTE] Indicadores admin'
from generate_series(date '2026-10-01', date '2026-10-31', interval '1 day') day(day_date)
cross join (values ('jc'::text), ('ja'::text)) stores(store)
where store <> 'jc' or extract(dow from day_date) <> 0
on conflict (store, closing_date) do nothing;

insert into public.production_actuals (
  record_date, bread_id, product_source, product_id, product_variant_id,
  product_name, production_unit, lot_code, quantity_baked, quantity_loss,
  loss_reason, recorded_by
)
values
  (date '2026-09-01', 'pricing-indicators-weighted', 'bread', 'pricing-indicators-weighted', null, '[TESTE] Indicadores pão pesado', 'un', 'L0901', 62, 0, null, '[TESTE]'),
  (date '2026-09-01', 'pricing-indicators-no-weight', 'bread', 'pricing-indicators-no-weight', null, '[TESTE] Indicadores pão sem peso', 'un', 'L0901', 38, 0, null, '[TESTE]'),
  (date '2026-10-01', 'pricing-indicators-weighted', 'bread', 'pricing-indicators-weighted', null, '[TESTE] Indicadores pão pesado', 'un', 'L1001', 95, 0, null, '[TESTE]'),
  (date '2026-10-01', 'pricing-indicators-no-weight', 'bread', 'pricing-indicators-no-weight', null, '[TESTE] Indicadores pão sem peso', 'un', 'L1001', 5, 0, null, '[TESTE]')
on conflict (product_source, product_id, record_date, product_variant_id) do update
set quantity_baked = excluded.quantity_baked,
    production_unit = excluded.production_unit;

-- Fechamento fictício anterior à troca, para prova do formato antigo no preview.
insert into public.cash_closings(store,closing_date,weekday_label,banri_amount,stone_amount,closing_cash_amount,cash_amount,sales_amount,total_amount,created_by,created_by_name)
values('jc','2026-08-20','quinta',150,50,100,100,300,300,'fechamento-antigo-seed','[TESTE] Fechamento antigo')
on conflict(store,closing_date) do nothing;

-- Pacote mensal fictício. Mês fixo, emissor inventado e chaves exclusivas desta prova.
-- Reaplicar não troca XML nem apaga gerações feitas pelo roteiro.
do $$
declare n integer; primeiros text; chave text; soma integer; i integer; dv integer;
  emissao text; destinatario text; pagamento text; conteudo text;
begin
  for n in 1..8 loop
    primeiros := '4326119500000000019955001' || lpad((840000+n)::text, 9, '0') || '198400001';
    -- A chave da nota do dia 1/12 também identifica dezembro.
    if n = 7 then primeiros := overlay(primeiros placing '12' from 5 for 2); end if;
    soma := 0;
    for i in 1..43 loop soma := soma + substring(primeiros from i for 1)::integer * (2 + (43-i) % 8); end loop;
    dv := case when soma % 11 < 2 then 0 else 11 - soma % 11 end;
    chave := primeiros || dv;
    emissao := case when n = 6 then '2026-11-30T23:30:00-03:00' when n = 7 then '2026-12-01T00:10:00-03:00'
      else '2026-11-10T10:00:00-03:00' end;
    destinatario := case when n = 8 then '58286372000106' else '55800425000177' end;
    pagamento := case when n = 3 then '90' else '15' end;
    conteudo := '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe' || chave || '">' ||
      '<ide><cUF>43</cUF><mod>55</mod><serie>1</serie><nNF>' || (840000+n) || '</nNF><tpEmis>1</tpEmis><cNF>98400001</cNF><cDV>' || dv ||
      '</cDV><tpAmb>1</tpAmb><dhEmi>' || emissao || '</dhEmi></ide><emit><CNPJ>95000000000199</CNPJ><xNome>[TESTE] Pacote mensal ' || n ||
      '</xNome></emit><dest><CNPJ>' || destinatario || '</CNPJ></dest><det nItem="1"><prod><cProd>TESTE</cProd><xProd>[TESTE] Item fictício</xProd></prod></det>' ||
      '<total><ICMSTot><vNF>10.00</vNF></ICMSTot></total><pag><detPag><tPag>' || pagamento || '</tPag><vPag>10.00</vPag></detPag></pag>' ||
      '</infNFe></NFe><protNFe><infProt><chNFe>' || chave || '</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>';
    if not (private.nfe_inbox_ler_xml(conteudo)->>'ok')::boolean then raise exception 'XML fictício do pacote mensal inválido.'; end if;
    insert into public.payable_nfe_inbox(nfe_key, recipient_cnpj, emitter_cnpj, nfe_number, nfe_series,
      emitter_name, issued_at, total_value, source, document_state, xml_content, payment_kind, received_at)
    values (chave, destinatario, '95000000000199', (840000+n)::text, '1', '[TESTE] Pacote mensal ' || n,
      emissao::timestamptz, 10, case when n in (1,4,5) then 'sefaz' else 'xml_manual' end,
      case when n = 5 then 'somente_resumo' else 'xml_completo' end, case when n = 5 then null else conteudo end,
      case when n = 3 then 'sem_pagamento' else 'a_pagar' end, '2026-12-02T10:00:00-03:00')
    on conflict do nothing;
    if n in (1,4,5) then
      insert into private.nfe_robo_notas(chave, cnpj, versao, situacao, nfe_completa, emitente_nome, emitida_em,
        valor_total, ciencia_estado, xml_estado, vista_em)
      values (chave, destinatario, 840000+n, case when n = 4 then 'cancelada' else 'autorizada' end,
        n <> 5, '[TESTE] Pacote mensal ' || n, emissao::timestamptz, 10, 'nao_precisa',
        case when n = 5 then 'aguardando' else 'gravado' end, '2026-12-02T10:00:00-03:00') on conflict do nothing;
    end if;
  end loop;
end;
$$;

-- Duas notas fictícias do robô, só para a caixa do preview. Reaplicar preserva o original.
insert into public.payable_nfe_inbox(nfe_key, recipient_cnpj, emitter_cnpj, nfe_number, nfe_series,
  emitter_name, issued_at, total_value, source, document_state)
values
  ('43261195000000000199550010008200011982000013', '55800425000177', '95000000000199', '820001', '1', '[TESTE] Robô aguardando XML', '2026-11-25T10:00:00-03:00', 10, 'sefaz', 'somente_resumo'),
  ('43261195000000000199550010008200021982000010', '55800425000177', '95000000000199', '820002', '1', '[TESTE] Robô ciência recusada', '2026-11-25T10:00:00-03:00', 20, 'sefaz', 'somente_resumo')
on conflict do nothing;
insert into private.nfe_robo_notas(chave, cnpj, versao, situacao, manifestacao, nfe_completa,
  emitente_nome, emitida_em, valor_total, ciencia_estado, ciencia_mensagem, xml_estado)
values
  ('43261195000000000199550010008200011982000013', '55800425000177', 1, 'autorizada', 'ciencia', false,
    '[TESTE] Robô aguardando XML', '2026-11-25T10:00:00-03:00', 10, 'registrada', null, 'aguardando'),
  ('43261195000000000199550010008200021982000010', '55800425000177', 2, 'autorizada', null, false,
    '[TESTE] Robô ciência recusada', '2026-11-25T10:00:00-03:00', 20, 'desistiu', 'Recusa fictícia para o preview', 'aguardando')
on conflict do nothing;


-- Loja cliente JA: ligada SOMENTE no seed ficticio, nunca pela migration.
-- Limpa o proprio espaco, inclusive cobrancas criadas pelo roteiro do preview.
delete from public.finance_entries where source = 'contas_receber' and source_ref in (
  select id from public.receivable_receipts where receivable_id in (
    select id from public.receivables where customer_id = '98410000-0000-4000-8000-000000000001'));
delete from public.receivable_receipts where receivable_id in (
  select id from public.receivables where customer_id = '98410000-0000-4000-8000-000000000001');
-- Linhas e ajustes seguram a cobranca (on delete restrict): saem antes dela.
delete from public.receivable_romaneio_lines where receivable_id in (
  select id from public.receivables where customer_id = '98410000-0000-4000-8000-000000000001');
delete from public.receivable_adjustments where receivable_id in (
  select id from public.receivables where customer_id = '98410000-0000-4000-8000-000000000001');
delete from public.receivables where customer_id = '98410000-0000-4000-8000-000000000001';
delete from public.romaneio_items where romaneio_id::text like '98410000-%';
delete from public.romaneios where id::text like '98410000-%';

insert into public.customers (id, name, contact, payment_term_days, default_tier_id, active)
-- Sem tabela padrao, como o cliente Buck do seed: a cobranca le a Tabela BUCK
-- direto, e os testes antigos da Buck apagam e recriam essa tabela.
values ('98410000-0000-4000-8000-000000000001', '[TESTE] Comprador JA', 'ja@exemplo.invalid',
  7, null, true)
on conflict (id) do update set name = excluded.name, contact = excluded.contact,
  payment_term_days = excluded.payment_term_days, default_tier_id = excluded.default_tier_id, active = true;
-- Loja ligada precisa de destinatario: o da EX copia a migration (o mesmo de
-- producao); o da JA e ficticio.
insert into public.lojas_cliente (id, destination_code, name, customer_id, finance_category_id, origin, starts_on, enabled,
  razao_social, cnpj, cidade, cliente_desde)
select 'ex', 'EX', 'Buck (EX)', customer.id, category.id, 'romaneio_ex', date '2026-08-31', true,
  'Buck Comércio de Alimentos LTDA - ME', '28.994.014/0001-97', 'Caxias do Sul, RS', date '2026-01-01'
from public.customers customer cross join public.finance_categories category
where customer.id = '60000000-0000-4000-8000-000000000009' and category.key = 'buck_ex'
on conflict (id) do update set customer_id = excluded.customer_id, starts_on = excluded.starts_on, enabled = true,
  razao_social = excluded.razao_social, cnpj = excluded.cnpj, cidade = excluded.cidade,
  cliente_desde = excluded.cliente_desde;
update public.lojas_cliente set customer_id = '98410000-0000-4000-8000-000000000001',
  starts_on = date_trunc('week', private.data_na_padaria())::date - 21 + 2, enabled = true,
  razao_social = '[TESTE] Comprador JA Ltda', cnpj = '11.111.111/0001-11', cidade = '[TESTE] Porto Alegre, RS',
  cliente_desde = null
where id = 'ja';

insert into public.breads (id, name, days, active, unit, is_special, is_shelf)
values ('teste-loja-cliente', '[TESTE] Pao Loja Cliente', '{0,1,2,3,4,5,6}', true, 'un', false, false)
on conflict (id) do update set name = excluded.name, active = true;
-- Troca de preco com data feita a mao num roteiro anterior ficaria no historico
-- e mudaria a conta: o historico dos itens ficticios recomeca a cada seed.
delete from public.buck_price_history where price_tier_item_id in (
  '98410000-0000-4000-8000-000000000002', '98410000-0000-4000-8000-000000000003');
insert into public.price_tier_items (id, tier_id, product_id, product_source, product_name, unit_price, pricing_unit, pack_size, active)
values ('98410000-0000-4000-8000-000000000002', private.buck_tier_id(), 'teste-loja-cliente',
  'bread', '[TESTE] Pao Loja Cliente', 5, 'un', 1, true),
  -- JA ja recebe este pao no cenario de planejamento. Precisa de preco para
  -- esse historico ficticio nao bloquear todas as semanas da nova loja.
  ('98410000-0000-4000-8000-000000000003', private.buck_tier_id(), 'teste-historico',
  'bread', '[TESTE] Pao com Historico', 1, 'un', 1, true)
on conflict (id) do update set unit_price = excluded.unit_price, pricing_unit = excluded.pricing_unit, active = true;

-- Terca anterior ao inicio: 50 un que NAO entram. Quinta: 4 aceitos de 5.
-- Segunda seguinte: 6 enviados sem conferencia. As duas semanas ja fecharam.
insert into public.romaneios (id, destination_id, record_date, trip_number, status, created_by)
select fixture.id, destino.id, loja.starts_on + fixture.deslocamento, 81, 'enviado', '[TESTE] Loja cliente'
from (values
  ('98410000-0000-4000-8000-000000000011'::uuid, -1),
  ('98410000-0000-4000-8000-000000000012'::uuid, 1),
  ('98410000-0000-4000-8000-000000000013'::uuid, 5)
) fixture(id, deslocamento)
cross join public.lojas_cliente loja join public.destinations destino on destino.code = loja.destination_code
where loja.id = 'ja';
insert into public.romaneio_items (id, romaneio_id, product_id, product_source, product_name, qty_sent, qty_accepted)
values
  ('98410000-0000-4000-8000-000000000021', '98410000-0000-4000-8000-000000000011', 'teste-loja-cliente', 'bread', '[TESTE] Pao Loja Cliente', 50, null),
  ('98410000-0000-4000-8000-000000000022', '98410000-0000-4000-8000-000000000012', 'teste-loja-cliente', 'bread', '[TESTE] Pao Loja Cliente', 5, 4),
  ('98410000-0000-4000-8000-000000000023', '98410000-0000-4000-8000-000000000013', 'teste-loja-cliente', 'bread', '[TESTE] Pao Loja Cliente', 6, null);
