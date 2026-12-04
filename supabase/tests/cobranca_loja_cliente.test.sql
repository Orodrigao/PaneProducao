-- Banco descartavel com seed. Cenarios proprios, devolvidos pelo rollback.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin)
select ator.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  ator.email, '', now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}', false
from (values
  ('98420000-0000-4000-8000-000000000001'::uuid, 'loja-financeiro@example.com'),
  ('98420000-0000-4000-8000-000000000002'::uuid, 'loja-vendas@example.com'),
  ('98420000-0000-4000-8000-000000000008'::uuid, 'loja-admin@example.com')
) ator(id, email);
insert into public.app_profiles (user_id, display_name, role, store, active, allowed_routes)
values
  ('98420000-0000-4000-8000-000000000001', 'Financeiro loja cliente', 'financeiro', 'jc', true, '["/contas-receber","/financeiro","/tabelas-preco"]'),
  ('98420000-0000-4000-8000-000000000002', 'Vendas loja cliente', 'vendas', 'ja', true, '["/romaneio"]'),
  ('98420000-0000-4000-8000-000000000008', 'Admin loja cliente', 'admin', null, true, '["*"]');
insert into public.app_user_permissions (user_id, permission_key, scope)
select '98420000-0000-4000-8000-000000000001', permissao, '*'
from unnest(array['contas_receber.acessar','contas_receber.lancar','contas_receber.baixar',
  'contas_receber.cancelar','financeiro.acessar','financeiro.lancar','financeiro.estornar']) permissao;

insert into public.customers (id, name, payment_term_days, active)
values ('98420000-0000-4000-8000-000000000003', '[TESTE] Cliente JA pgTAP', 7, true);
-- Destino proprio evita que janelas moveis do seed se cruzem com esta prova.
-- O navegador cobre o destino JA real do cadastro ficticio; aqui provamos
-- tambem que o motor aceita o destino cadastrado, sem fixar JA no codigo.
insert into public.destinations(id,name,code,type,requires_conferencia,active)
values ('98420000-0000-4000-8000-000000000006','[TESTE] JA pgTAP','JA-TESTE','loja',false,true);
update public.lojas_cliente set customer_id = '98420000-0000-4000-8000-000000000003',
  destination_code='JA-TESTE', starts_on = '2026-11-04', enabled = true where id = 'ja';
insert into public.breads (id, name, days, active, unit, is_special, is_shelf)
values ('teste-cliente-pgtap', '[TESTE] Pao Cliente pgTAP', '{0,1,2,3,4,5,6}', true, 'un', false, false),
  ('teste-cliente-kg-pgtap', '[TESTE] Ciabatta Cliente pgTAP', '{0,1,2,3,4,5,6}', true, 'kg', false, false);
insert into public.price_tier_items (id, tier_id, product_id, product_source, product_name, unit_price, pricing_unit, pack_size, active)
values ('98420000-0000-4000-8000-000000000004', private.buck_tier_id(), 'teste-cliente-pgtap',
  'bread', '[TESTE] Pao Cliente pgTAP', 2.5, 'un', 1, true),
  ('98420000-0000-4000-8000-000000000007', private.buck_tier_id(), 'teste-cliente-kg-pgtap',
  'bread', '[TESTE] Ciabatta Cliente pgTAP', 38, 'kg', 1, true);
insert into public.finance_accounts (id, key, label, kind, store, active)
values ('98420000-0000-4000-8000-000000000005', 'teste-loja-cliente-banco', '[TESTE] Banco cliente', 'banco', null, true);

insert into public.romaneios (id, destination_id, record_date, trip_number, status, created_by)
select fixture.id, destino.id, fixture.dia, 82, fixture.status, '[TESTE] pgTAP loja cliente'
from (values
  ('98420000-0000-4000-8000-000000000011'::uuid, 'JA-TESTE', date '2026-11-03', 'enviado'),
  ('98420000-0000-4000-8000-000000000012'::uuid, 'JA-TESTE', date '2026-11-05', 'enviado'),
  ('98420000-0000-4000-8000-000000000013'::uuid, 'EX', date '2026-11-05', 'enviado'),
  ('98420000-0000-4000-8000-000000000014'::uuid, 'JA-TESTE', date '2026-11-06', 'separado'),
  ('98420000-0000-4000-8000-000000000015'::uuid, 'JA-TESTE', date '2026-11-09', 'enviado')
) fixture(id, codigo, dia, status)
join public.destinations destino on upper(destino.code) = fixture.codigo;
insert into public.romaneio_items (id, romaneio_id, product_id, product_source, product_name, qty_sent, qty_accepted)
select fixture.id, fixture.romaneio, 'teste-cliente-pgtap', 'bread', '[TESTE] Pao Cliente pgTAP', fixture.enviado, fixture.aceito
from (values
  ('98420000-0000-4000-8000-000000000021'::uuid, '98420000-0000-4000-8000-000000000011'::uuid, 100, null::numeric),
  ('98420000-0000-4000-8000-000000000022'::uuid, '98420000-0000-4000-8000-000000000012'::uuid, 5, 4),
  ('98420000-0000-4000-8000-000000000023'::uuid, '98420000-0000-4000-8000-000000000013'::uuid, 4, null),
  ('98420000-0000-4000-8000-000000000024'::uuid, '98420000-0000-4000-8000-000000000014'::uuid, 100, null),
  ('98420000-0000-4000-8000-000000000025'::uuid, '98420000-0000-4000-8000-000000000015'::uuid, 6, null)
) fixture(id, romaneio, enviado, aceito);

create function pg_temp.cobrar(p_loja text, p_request uuid, p_de date, p_ajustes jsonb default '[]')
returns uuid language plpgsql as $$
declare v_semana record;
begin
  select * into strict v_semana from public.list_loja_cliente_weeks_to_bill()
  where loja_cliente_id = p_loja and period_start = p_de;
  return public.create_loja_cliente_weekly_receivable(p_loja, p_request, p_de,
    v_semana.period_end, v_semana.amount, v_semana.composicao, p_ajustes);
end;
$$;

select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.lojas_cliente'::regclass),
  'cadastro com RLS ligada e forcada');
select ok(not has_table_privilege('anon', 'public.lojas_cliente', 'select')
  and has_table_privilege('authenticated', 'public.lojas_cliente', 'select')
  and not has_table_privilege('authenticated', 'public.lojas_cliente', 'insert')
  and not has_table_privilege('authenticated', 'public.lojas_cliente', 'update')
  and not has_table_privilege('authenticated', 'public.lojas_cliente', 'delete')
  and not has_table_privilege('service_role', 'public.lojas_cliente', 'update'),
  'cadastro nao tem escrita pela API, inclusive service role');
select ok(not has_function_privilege('anon', 'public.list_loja_cliente_weeks_to_bill()', 'execute')
  and not has_function_privilege('anon', 'public.create_loja_cliente_weekly_receivable(text,uuid,date,date,numeric,text,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.confirmar_semana_loja_cliente(text,boolean,uuid,date,date,numeric,text,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'private.calcular_cobranca_loja_cliente_detalhada(text,date,date)', 'execute'),
  'somente portas publicas autorizadas');

set local role authenticated;
select set_config('request.jwt.claim.sub', '98420000-0000-4000-8000-000000000001', true);
select is((select count(*)::int from public.lojas_cliente), 2, 'financeiro le as lojas');
select is((select amount from public.list_loja_cliente_weeks_to_bill() where loja_cliente_id = 'ja' and period_start = '2026-11-04'),
  10.00::numeric, 'primeira semana parcial so cobra 4 aceitos de 5, ignora anterior e separado');
select is((select period_end from public.list_loja_cliente_weeks_to_bill() where loja_cliente_id = 'ja' and period_start = '2026-11-04'),
  date '2026-11-08', 'primeira semana acaba no domingo');
select is((select amount from public.list_loja_cliente_weeks_to_bill() where loja_cliente_id = 'ja' and period_start = '2026-11-09'),
  15.00::numeric, 'semana seguinte e segunda a domingo pelo enviado');
select is((select romaneios_sem_conferencia from public.list_loja_cliente_weeks_to_bill() where loja_cliente_id = 'ja' and period_start = '2026-11-04'),
  1, 'sem conferencia avisa, sem bloquear');
select is((select sum(total) from public.preview_loja_cliente_week('ja','2026-11-02','2026-11-08')),
  10.00::numeric, 'previa tambem corta o periodo anterior ao inicio');
select isnt((select composicao from public.list_loja_cliente_weeks_to_bill() where loja_cliente_id = 'ja' and period_start = '2026-11-04'),
  (select composicao from public.list_loja_cliente_weeks_to_bill() where loja_cliente_id = 'ex' and period_start = '2026-11-02'),
  'loja participa da impressao digital mesmo com produto, quantidade e preco iguais');
select is((public.previa_troca_preco_buck('98420000-0000-4000-8000-000000000004',3,'un','2026-11-05')->'semanas'->0->>'antes')::numeric,
  20.00::numeric, 'previa soma o efeito do produto nas duas lojas, 10 reais por loja');
select is((public.previa_troca_preco_buck('98420000-0000-4000-8000-000000000004',3,'un','2026-11-05')->'semanas'->0->>'depois')::numeric,
  24.00::numeric, 'troca comum de 2,50 para 3 afeta as quatro unidades de cada loja');

select throws_ok($$select public.create_loja_cliente_weekly_receivable('ja',gen_random_uuid(),'2026-11-04','2026-11-08',190000,'x')$$,
  '22023', 'A tela mostrou 190000.00 nos romaneios e o banco calculou 10.00. Nada foi cobrado. Atualize a tela e confira a semana.',
  'valor da tela nunca vira dinheiro sem soma do banco');
select throws_ok($$select public.create_loja_cliente_weekly_receivable('ja',gen_random_uuid(),'2026-11-04','2026-11-08',10,'x')$$,
  '22023', 'Os romaneios desta semana mudaram depois que a tela abriu. Nada foi cobrado. Atualize a tela e confira de novo.',
  'composicao divergente recusa');
select throws_ok($$select public.create_loja_cliente_weekly_receivable('ja',gen_random_uuid(),'2026-11-02','2026-11-08',260,'x')$$,
  '22023', 'O período começa antes da data de início desta loja cliente.', 'nao aceita dias antes da venda');
select throws_ok($$select pg_temp.cobrar('ja',gen_random_uuid(),'2026-11-04','[{"kind":"acerto","description":"","amount":1}]')$$,
  '22023', 'Ajuste 1: descreva o motivo com 3 a 200 letras.', 'ajuste exige motivo');

reset role;
update public.romaneio_items set product_id='teste-sem-preco-cliente'
where id='98420000-0000-4000-8000-000000000022';
set local role authenticated;
select throws_ok($$select pg_temp.cobrar('ja',gen_random_uuid(),'2026-11-04')$$,
  '22023','Há produto sem preço na tabela BUCK nesta semana. Cadastre o preço antes de cobrar.',
  'JA sem preco bloqueia no banco');
reset role;
update public.romaneio_items set product_id='teste-cliente-pgtap', product_name='[TESTE] Ciabatta Cliente pgTAP'
where id='98420000-0000-4000-8000-000000000022';
set local role authenticated;
select throws_ok($$select pg_temp.cobrar('ja',gen_random_uuid(),'2026-11-04')$$,
  '22023','Há produto com unidade incompatível entre o nome e a tabela BUCK. Corrija antes de cobrar.',
  'JA com unidade incompativel bloqueia no banco');
reset role;
update public.romaneio_items set product_id='teste-cliente-kg-pgtap', qty_sent=11, qty_accepted=null
where id='98420000-0000-4000-8000-000000000022';
set local role authenticated;
select throws_ok($$select pg_temp.cobrar('ja',gen_random_uuid(),'2026-11-04')$$,
  '22023','Há quantidade suspeita por peso nesta semana (acima de 10 kg num romaneio). Confira o lançamento antes de cobrar.',
  'JA acima de 10 kg bloqueia no banco');
reset role;
update public.romaneio_items set product_id='teste-cliente-pgtap', product_name='[TESTE] Pao Cliente pgTAP', qty_sent=5, qty_accepted=4
where id='98420000-0000-4000-8000-000000000022';
set local role authenticated;

select set_config('teste.ja_hash', (select composicao from public.list_loja_cliente_weeks_to_bill()
  where loja_cliente_id='ja' and period_start='2026-11-04'), true);
select set_config('teste.ja_id', pg_temp.cobrar('ja','98420000-0000-4000-8000-000000000031','2026-11-04',
  '[{"kind":"acerto","description":"Acerto combinado","amount":2}]')::text, true);
select is((select origin || '|' || amount || '|' || invoice_date || '|' || due_date || '|' || installment_count
  from public.receivables where id=current_setting('teste.ja_id')::uuid),
  'romaneio_ja|12.00|2026-11-08|2026-11-15|1', 'origem JA, total com ajuste, competencia domingo, prazo cliente, inteira');
select is((select sum(total) from public.receivable_romaneio_lines where receivable_id=current_setting('teste.ja_id')::uuid),
  10.00::numeric, 'foto guarda somente as linhas que formaram a cobranca');
select is((select amount from public.receivable_adjustments where receivable_id=current_setting('teste.ja_id')::uuid),
  2.00::numeric, 'ajuste persiste com a cobranca');
select is(public.create_loja_cliente_weekly_receivable('ja','98420000-0000-4000-8000-000000000031',
  '2026-11-04','2026-11-08',10,current_setting('teste.ja_hash'),'[{"kind":"acerto","description":"Acerto combinado","amount":2}]')::text,
  current_setting('teste.ja_id'), 'repeticao devolve a mesma cobranca');
select throws_ok($$select public.create_loja_cliente_weekly_receivable('ex','98420000-0000-4000-8000-000000000031',
  '2026-11-04','2026-11-08',10,'x','[{"kind":"acerto","description":"Acerto combinado","amount":2}]')$$,
  '22023', 'Este pedido de cobrança já foi usado com outra semana ou outros ajustes. Atualize a tela e confira as cobranças de Buck (EX).',
  'mesmo request nao atravessa lojas');
select throws_ok($$select public.create_loja_cliente_weekly_receivable('ja',gen_random_uuid(),'2026-11-04','2026-11-08',10,'x')$$,
  '22023', 'Esta semana já tem cobrança de Loja JA (cliente). Confira a lista de cobranças.', 'mesma loja nao cobra duas vezes');
select lives_ok($$select pg_temp.cobrar('ex','98420000-0000-4000-8000-000000000032','2026-11-02')$$,
  'EX cobra a mesma semana sem interferencia com JA');
select is((select count(*)::int from public.receivables where request_id in
  ('98420000-0000-4000-8000-000000000031','98420000-0000-4000-8000-000000000032')), 2,
  'as duas cobrancas persistem');
reset role;
select throws_ok($$insert into public.receivables(request_id,customer_id,origin,finance_category_id,description,
  invoice_date,original_due_date,due_date,amount,period_start,period_end,created_by)
  select gen_random_uuid(),customer_id,origin,finance_category_id,description,
    invoice_date,original_due_date,due_date,amount,period_start,period_end,created_by
  from public.receivables where id=current_setting('teste.ja_id')::uuid$$,
  '23P01',null::text,'exclusao por origem tambem impede duplicata fora da RPC');
select throws_ok($$insert into public.receivables(request_id,customer_id,origin,finance_category_id,description,
  invoice_date,original_due_date,due_date,amount,created_by)
  select gen_random_uuid(),customer_id,origin,finance_category_id,description,
    invoice_date,original_due_date,due_date,amount,created_by
  from public.receivables where id=current_setting('teste.ja_id')::uuid$$,
  '23514',null::text,'origem JA exige periodo tambem fora da RPC');
set local role authenticated;
select throws_ok(format($$select public.split_receivable(gen_random_uuid(),%L,2)$$, current_setting('teste.ja_id')),
  '22023', 'A cobrança da loja cliente não é dividida em parcelas: registre cada pagamento como um recebimento.', 'JA nao parcela');
select is(public.receivable_excess_rule(current_setting('teste.ja_id')::uuid)->>'modo','recusa_buck','JA tem a mesma regra de excesso da Buck');
select throws_ok(format($$select public.record_receivable_receipt(gen_random_uuid(),%L,'2026-11-16',12.01,'pix','teste-loja-cliente-banco')$$,
  current_setting('teste.ja_id')), '22023', 'Esta cobrança da loja cliente tem R$ 12,00 em aberto. Registre no máximo esse valor; o que passar pertence a outra semana.',
  'JA recusa acima do saldo mesmo depois do vencimento');
select throws_ok($$select public.create_finance_entry(gen_random_uuid(),'loja_ja_cliente','teste-loja-cliente-banco','jc',10,'2026-11-09','pix','JA direto')$$,
  '22023', 'A receita da loja cliente entra pelo Contas a receber: registre o recebimento na cobrança da semana, não direto no livro-caixa.',
  'lancamento direto da JA recusado');

-- Cancelar/refazer sem recebimentos. EX cancelada deixa so JA protegendo preco.
select lives_ok(format($$select public.cancel_receivable(gen_random_uuid(),%L,'Refazer conferencia')$$,current_setting('teste.ja_id')),
  'cancelar libera o periodo da propria loja');
select lives_ok($$select public.cancel_receivable(gen_random_uuid(),(select id from public.receivables where request_id='98420000-0000-4000-8000-000000000032'),'Somente JA nesta prova')$$,
  'EX cancelada deixa a prova de protecao exclusivamente na JA');
select set_config('teste.ja_id',pg_temp.cobrar('ja','98420000-0000-4000-8000-000000000033','2026-11-04')::text,true);
select is((public.previa_troca_preco_buck('98420000-0000-4000-8000-000000000004',3,'un','2026-11-05')->>'data_minima')::date,
  date '2026-11-09', 'previa protege semana JA mesmo com EX sem cobranca ativa');
select ok((public.previa_troca_preco_buck('98420000-0000-4000-8000-000000000004',3,'un','2026-11-05')->>'problema')
  like '%já entrou numa cobrança%', 'previa explica a recusa');

reset role;
update public.lojas_cliente set enabled=false where id='ja';
select is((select data_minima from private.buck_troca_data_minima('98420000-0000-4000-8000-000000000004')),
  date '2026-11-09', 'desligar JA nao apaga protecao de preco');
select set_config('teste.versao',private.buck_troca_versao('98420000-0000-4000-8000-000000000004')::text,true);
set local role authenticated;
select throws_ok($$select public.trocar_preco_buck('98420000-0000-4000-8000-000000000004',3,'un','2026-11-05','reajuste_combinado',null,current_setting('teste.versao')::bigint)$$,
  '22023', 'Escolha 09/11/2026 ou depois: antes disso este pão já entrou numa cobrança da Buck confirmada. Diferença de semana cobrada vai como acerto na próxima cobrança.',
  'troca recusa mesmo com JA desligada');
select is((select count(*)::int from public.list_loja_cliente_weeks_to_bill() where loja_cliente_id='ja'),0,
  'JA desligada some do painel');
select throws_ok($$select public.create_loja_cliente_weekly_receivable('ja',gen_random_uuid(),'2026-11-09','2026-11-15',15,'x')$$,
  '22023','Loja cliente desligada ou não cadastrada.','JA desligada nao confirma');
select is(public.create_loja_cliente_weekly_receivable('ja','98420000-0000-4000-8000-000000000033','2026-11-04','2026-11-08',10,'x')::text,
  current_setting('teste.ja_id'),'repeticao ja confirmada continua idempotente apos desligar');
select lives_ok(format($$select public.record_receivable_receipt(gen_random_uuid(),%L,'2026-11-16',4,'pix','teste-loja-cliente-banco')$$,
  current_setting('teste.ja_id')), 'loja desligada ainda recebe saldo antigo em pedacos');
select throws_ok(format($$select public.record_receivable_receipt(gen_random_uuid(),%L,'2026-11-16',6.01,'pix','teste-loja-cliente-banco')$$,
  current_setting('teste.ja_id')), '22023', 'Esta cobrança da loja cliente tem R$ 6,00 em aberto. Registre no máximo esse valor; o que passar pertence a outra semana.',
  'apos recebimento parcial o teto da JA e o saldo, nao o valor original');
reset role;
select is((select entrada.store || '|' || entrada.competence_month || '|' || entrada.amount
  from public.finance_entries entrada join public.finance_categories categoria on categoria.id=entrada.category_id
  where categoria.key='loja_ja_cliente' and entrada.source='contas_receber' and entrada.source_ref in
    (select id from public.receivable_receipts where receivable_id=current_setting('teste.ja_id')::uuid)),
  'jc|2026-11-01|4.00', 'receita da JA cliente pertence a producao JC e ao mes em que a semana fechou');

-- Estorno legado usa a mesma porta real do Financeiro.
alter table public.finance_entries disable trigger finance_entries_guard_receita_buck;
set local role authenticated;
select set_config('teste.legado_id',public.create_finance_entry('98420000-0000-4000-8000-000000000034',
  'loja_ja_cliente','teste-loja-cliente-banco','jc',10,'2026-11-09','pix','[TESTE] Legado JA')::text,true);
reset role;
alter table public.finance_entries enable trigger finance_entries_guard_receita_buck;
set local role authenticated;
select lives_ok($$select public.reverse_finance_entry(gen_random_uuid(),current_setting('teste.legado_id')::uuid,'Estorno legado loja cliente')$$,
  'estorno de lancamento direto antigo segue permitido');

-- Vendas de cada loja, inclusive se receber permissao granular por engano.
reset role;
insert into public.app_user_permissions(user_id, permission_key, scope)
values ('98420000-0000-4000-8000-000000000002','contas_receber.acessar','*'),
  ('98420000-0000-4000-8000-000000000002','contas_receber.lancar','*');
set local role authenticated;
select set_config('request.jwt.claim.sub','98420000-0000-4000-8000-000000000002',true);
select is((select count(*)::int from public.lojas_cliente),0,'vendas JA nao le cadastro');
select is((select count(*)::int from public.list_loja_cliente_weeks_to_bill()),0,'vendas JA nao le semanas nem valores');
select throws_ok($$select public.preview_loja_cliente_week('ja','2026-11-04','2026-11-08')$$,
  '42501','Sem permissão para ver cobranças.','vendas JA nao le previa');
select throws_ok($$select public.create_loja_cliente_weekly_receivable('ja',gen_random_uuid(),'2026-11-09','2026-11-15',15,'x')$$,
  '42501','Sem permissão para lançar cobranças.','vendas JA nao confirma');
reset role;
update public.app_profiles set store='ex' where user_id='98420000-0000-4000-8000-000000000002';
set local role authenticated;
select is((select count(*)::int from public.lojas_cliente),0,'vendas EX nao le cadastro');
select throws_ok($$select public.create_loja_cliente_weekly_receivable('ex',gen_random_uuid(),'2026-11-02','2026-11-08',10,'x')$$,
  '42501','Sem permissão para lançar cobranças.','vendas EX nao confirma');
reset role;
update public.app_profiles set store='jc' where user_id='98420000-0000-4000-8000-000000000002';
set local role authenticated;
select is((select count(*)::int from public.list_loja_cliente_weeks_to_bill()),0,'vendas JC nao le semanas');
select throws_ok($$select public.create_loja_cliente_weekly_receivable('ja',gen_random_uuid(),'2026-11-09','2026-11-15',15,'x')$$,
  '42501','Sem permissão para lançar cobranças.','vendas JC nao confirma');
reset role;
update public.lojas_cliente set enabled=true where id='ja';
set local role authenticated;
select set_config('request.jwt.claim.sub','98420000-0000-4000-8000-000000000008',true);
select is((select count(*)::int from public.lojas_cliente),2,'admin le cadastro sem concessao granular extra');
select lives_ok($$select pg_temp.cobrar('ja','98420000-0000-4000-8000-000000000035','2026-11-09')$$,
  'admin confirma semana JA');
reset role;
select * from finish();
rollback;
