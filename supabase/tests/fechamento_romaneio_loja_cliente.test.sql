-- JA vendida, fase 2: Fechamento e romaneio por loja cliente.
--
-- O que o teste protege:
--   * loja ligada exige razao social e CNPJ; dados fora do formato recusam;
--   * a EX nao muda: o Fechamento por loja da EX e identico ao Fechamento EX
--     de sempre, e o Fechamento EX continua com a mesma porta;
--   * Fechamento da JA: so dias desde a venda, valor cobrado so para admin e
--     financeiro, recusa para quem nao le o romaneio da JA e para loja
--     desligada;
--   * lista operacional do Romaneio: so lojas ligadas, sem cliente nem valor;
--   * reposicao do que nao foi aceito: JA ligada no dia gera e baixa; antes da
--     venda e com a JA desligada, nada;
--   * vinculo de avulso: so JA ligada no dia, desde o inicio da cobranca, na
--     mesma unidade do avulso e antes de cobrar a semana;
--   * semana cobrada: o financeiro recebe a cobranca e os dias dela saem do a
--     cobrar; quem so le o relatorio nao recebe a cobranca e ve a conta;
--   * portas fechadas para anon e funcoes internas fechadas para o site.
--
-- Datas fixas de 02/11 a 08/11/2026. O seed tambem manda pao para a JA em
-- datas relativas a "hoje" (planejamento), que caem nessa semana em alguns
-- dias: a conta e lida pela linha do pao deste teste, nunca pela posicao. A JA
-- do seed ja vem ligada; aqui o inicio dela vira 04/11/2026.

begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- Cenario ------------------------------------------------------------------

insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data, is_super_admin)
select ator.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  ator.email, '', now(), now(), now(), '{"provider":"email","providers":["email"]}', '{}', false
from (values
  ('98430000-0000-4000-8000-000000000001'::uuid, 'f2-financeiro@example.com'),
  ('98430000-0000-4000-8000-000000000002'::uuid, 'f2-vendas-ja@example.com'),
  ('98430000-0000-4000-8000-000000000003'::uuid, 'f2-romaneio-ex@example.com'),
  ('98430000-0000-4000-8000-000000000004'::uuid, 'f2-relatorios-ja@example.com'),
  ('98430000-0000-4000-8000-000000000005'::uuid, 'f2-expedicao-ja@example.com'),
  ('98430000-0000-4000-8000-000000000006'::uuid, 'f2-inativo@example.com')
) ator(id, email);
insert into public.app_profiles (user_id, display_name, role, store, active, allowed_routes)
values
  ('98430000-0000-4000-8000-000000000001', 'F2 Financeiro', 'financeiro', 'jc', true, '["/contas-receber","/relatorios"]'),
  ('98430000-0000-4000-8000-000000000002', 'F2 Vendas JA', 'vendas', 'ja', true, '["/romaneio"]'),
  ('98430000-0000-4000-8000-000000000003', 'F2 Romaneio EX', 'vendas', 'ex', true, '["/relatorios","/relatorios/romaneios"]'),
  ('98430000-0000-4000-8000-000000000004', 'F2 Relatorios JA', 'vendas', 'ja', true, '["/relatorios","/relatorios/romaneios"]'),
  ('98430000-0000-4000-8000-000000000005', 'F2 Expedicao JA', 'expedicao', 'ja', true, '["/romaneio"]'),
  ('98430000-0000-4000-8000-000000000006', 'F2 Inativo', 'financeiro', 'jc', false, '["/relatorios"]');
insert into public.app_user_permissions (user_id, permission_key, scope)
values
  -- Como a Elis em producao: Contas a receber e Romaneio de todas as lojas.
  ('98430000-0000-4000-8000-000000000001', 'contas_receber.acessar', '*'),
  ('98430000-0000-4000-8000-000000000001', 'relatorios.acessar', '*'),
  ('98430000-0000-4000-8000-000000000001', 'romaneio.visualizar', '*'),
  ('98430000-0000-4000-8000-000000000002', 'romaneio.visualizar', 'ja'),
  ('98430000-0000-4000-8000-000000000003', 'relatorios.acessar', '*'),
  ('98430000-0000-4000-8000-000000000003', 'romaneio.visualizar', 'ex'),
  ('98430000-0000-4000-8000-000000000004', 'relatorios.acessar', '*'),
  ('98430000-0000-4000-8000-000000000004', 'romaneio.visualizar', 'ja'),
  ('98430000-0000-4000-8000-000000000005', 'romaneio.visualizar', 'ja'),
  ('98430000-0000-4000-8000-000000000005', 'romaneio.conferir_recebimento', 'ja'),
  ('98430000-0000-4000-8000-000000000005', 'romaneio.confirmar_saida', 'ja'),
  ('98430000-0000-4000-8000-000000000006', 'contas_receber.acessar', '*'),
  ('98430000-0000-4000-8000-000000000006', 'romaneio.visualizar', '*');

update public.lojas_cliente set starts_on = date '2026-11-04', cliente_desde = null, enabled = true where id = 'ja';

insert into public.breads (id, name, days, active, unit, is_special, is_shelf)
values ('teste-f2-pao', '[TESTE] Pao Fase 2', '{0,1,2,3,4,5,6}', true, 'un', false, false);
insert into public.price_tier_items (id, tier_id, product_id, product_source, product_name, unit_price, pricing_unit, pack_size, active)
values ('98430000-0000-4000-8000-000000000009', private.buck_tier_id(), 'teste-f2-pao',
  'bread', '[TESTE] Pao Fase 2', 2, 'un', 1, true);

-- Terca 03/11, antes da venda: 10 enviados que nao entram. Quinta 05/11: 6
-- enviados e 5 aceitos.
insert into public.romaneios (id, destination_id, record_date, trip_number, status, created_by)
select fixture.id, destino.id, fixture.dia, fixture.viagem, fixture.status, '[TESTE] pgTAP fase 2'
from (values
  ('98430000-0000-4000-8000-000000000011'::uuid, date '2026-11-03', 71, 'enviado'),
  ('98430000-0000-4000-8000-000000000012'::uuid, date '2026-11-05', 71, 'com_divergencia')
) fixture(id, dia, viagem, status)
cross join lateral (select d.id from public.destinations d where upper(d.code) = 'JA' and d.active limit 1) destino;
insert into public.romaneio_items (id, romaneio_id, product_id, product_source, product_name, qty_sent, qty_accepted)
values
  ('98430000-0000-4000-8000-000000000021', '98430000-0000-4000-8000-000000000011', 'teste-f2-pao', 'bread', '[TESTE] Pao Fase 2', 10, null),
  ('98430000-0000-4000-8000-000000000022', '98430000-0000-4000-8000-000000000012', 'teste-f2-pao', 'bread', '[TESTE] Pao Fase 2', 6, 5);

-- 1. Cadastro ----------------------------------------------------------------

select ok((select razao_social is not null and cnpj is not null and cliente_desde = date '2026-01-01'
             from public.lojas_cliente where id = 'ex'),
  'a EX tem destinatario e e cliente desde janeiro, sem corte nos dados existentes');
select throws_ok($$update public.lojas_cliente set razao_social = null where id = 'ja'$$,
  '23514', null, 'loja ligada sem razao social recusa');
select throws_ok($$update public.lojas_cliente set cnpj = '11111111000111' where id = 'ja'$$,
  '23514', null, 'CNPJ sem pontuacao recusa');
select throws_ok($$update public.lojas_cliente set cliente_desde = date '2026-11-05' where id = 'ja'$$,
  '23514', null, 'cliente desde depois do inicio da cobranca recusa');
select ok(private.loja_cliente_no_dia('ja', date '2026-11-04') and not private.loja_cliente_no_dia('JA', date '2026-11-03'),
  'a JA e cliente a partir do dia da venda');
select ok(private.loja_cliente_no_dia('EX', date '2026-01-01') and not private.loja_cliente_no_dia('JC', date '2026-11-05'),
  'EX desde janeiro; JC nunca');

-- 2. Portas ------------------------------------------------------------------

select ok(not has_function_privilege('anon', 'public.list_lojas_cliente_romaneio()', 'execute')
  and not has_function_privilege('anon', 'public.list_loja_cliente_fechamento(text,date,date)', 'execute')
  and has_function_privilege('authenticated', 'public.list_lojas_cliente_romaneio()', 'execute')
  and has_function_privilege('authenticated', 'public.list_loja_cliente_fechamento(text,date,date)', 'execute'),
  'anon fora; o site chama e a funcao decide quem le');
select ok(not has_function_privilege('authenticated', 'private.fechamento_loja_cliente(text,text,date,date,boolean)', 'execute')
  and not has_function_privilege('authenticated', 'private.loja_cliente_no_dia(text,date)', 'execute')
  and not has_function_privilege('authenticated', 'private.pode_ler_fechamento_loja_cliente(text)', 'execute'),
  'funcoes internas fechadas para o site');
select is(
  (select string_agg(parametro.parameter_name, ',' order by parametro.ordinal_position)
     from information_schema.parameters parametro
     join information_schema.routines rotina on rotina.specific_name = parametro.specific_name
    where rotina.routine_schema = 'public' and rotina.routine_name = 'list_lojas_cliente_romaneio'
      and parametro.parameter_mode = 'OUT'),
  'loja_cliente_id,destination_code,nome,cliente_desde,razao_social,cnpj,cidade,le_fechamento',
  'lista operacional sem cliente, categoria, prazo ou valor');
select is(
  (select jsonb_agg(jsonb_build_object('definer', proc.prosecdef, 'volatilidade', proc.provolatile::text, 'config', to_jsonb(proc.proconfig)))
     from pg_proc proc
    where proc.oid in ('public.list_lojas_cliente_romaneio()'::regprocedure,
                       'public.list_loja_cliente_fechamento(text,date,date)'::regprocedure)),
  '[{"definer": true, "volatilidade": "s", "config": ["search_path=\"\""]},
    {"definer": true, "volatilidade": "s", "config": ["search_path=\"\""]}]'::jsonb,
  'funcoes de leitura, com dono e caminho de busca vazio');

-- Quem le o Fechamento EX hoje continua vendo a EX na lista nova: a tela so
-- oferece as lojas com le_fechamento. Confere conta a conta do banco de teste
-- (seed e cenario), cada uma numa consulta propria.
create function pg_temp.contas_com_ex_diferente() returns text
language plpgsql as $fn$
declare
  conta record;
  diferentes text := '';
begin
  for conta in select perfil.user_id from public.app_profiles perfil order by perfil.user_id loop
    perform set_config('request.jwt.claim.sub', conta.user_id::text, true);
    if private.pode_ler_fechamento_loja_cliente('EX') is distinct from private.pode_ler_fechamento_ex() then
      diferentes := diferentes || conta.user_id::text || ' ';
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
  return diferentes;
end;
$fn$;
select ok((select count(*) from public.app_profiles) >= 6, 'ha contas para comparar');
select is(pg_temp.contas_com_ex_diferente(), '', 'quem le o Fechamento EX e o mesmo que ve a EX na lista nova');

-- 3. Fechamento --------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000001', true);

select is(
  public.list_loja_cliente_fechamento('ex', private.data_na_padaria() - 90, private.data_na_padaria()) - 'cliente_desde',
  public.list_romaneio_ex_fechamento(private.data_na_padaria() - 90, private.data_na_padaria()),
  'EX pelo Fechamento por loja = Fechamento EX de sempre');
select is(
  (select (linha->>'total')::numeric
     from jsonb_array_elements(public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'a_cobrar') linha
    where linha->>'product_source' = 'bread' and linha->>'product_id' = 'teste-f2-pao'),
  10.00::numeric, 'Fechamento JA cobra 5 aceitos a 2 reais e ignora o dia antes da venda');
select is(
  (select jsonb_agg(item->>'romaneio_item_id' order by item->>'record_date')
     from jsonb_array_elements(public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'a_cobrar') linha
     cross join lateral jsonb_array_elements(linha->'itens') item
    where linha->>'product_source' = 'bread' and linha->>'product_id' = 'teste-f2-pao'),
  '["98430000-0000-4000-8000-000000000022"]'::jsonb, 'so a quinta 05/11 entra; a terca 03/11, antes da venda, fica fora');
select is(
  (select count(*)::int
     from jsonb_array_elements(public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'a_cobrar') linha
    where linha->>'product_source' = 'bread' and linha->>'product_id' = 'teste-f2-pao'),
  1, 'uma linha so do pao deste teste: o da quinta');
select is(
  public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->>'cliente_desde',
  '2026-11-04', 'o Fechamento informa desde quando a loja e cliente');
select is(
  (public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->>'mostra_cobrado')::boolean,
  true, 'financeiro ve o cobrado');
select is(
  public.list_loja_cliente_fechamento('ja', '2026-10-01', '2026-11-03')->'a_cobrar',
  '[]'::jsonb, 'periodo todo antes da venda volta vazio, sem erro');
select throws_ok($$select public.list_loja_cliente_fechamento('jc', '2026-11-02', '2026-11-08')$$,
  'P0002', 'Loja cliente não encontrada.', 'loja fora do cadastro');
select throws_ok($$select public.list_loja_cliente_fechamento('ja', '2026-11-08', '2026-11-02')$$,
  '22023', 'Informe um período válido.', 'periodo invertido');
select is(
  (select jsonb_agg(jsonb_build_object('loja', loja_cliente_id, 'le', le_fechamento) order by loja_cliente_id)
     from public.list_lojas_cliente_romaneio()),
  '[{"le": true, "loja": "ex"}, {"le": true, "loja": "ja"}]'::jsonb,
  'financeiro: as duas lojas ligadas, com o Fechamento das duas');

-- Venda antes do inicio da cobranca: o corte segue cliente_desde, nao starts_on.
reset role;
update public.lojas_cliente set cliente_desde = date '2026-11-03' where id = 'ja';
set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000001', true);
select is(
  (select (linha->>'total')::numeric
     from jsonb_array_elements(public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'a_cobrar') linha
    where linha->>'product_source' = 'bread' and linha->>'product_id' = 'teste-f2-pao'),
  30.00::numeric, 'cliente desde 03/11: a terca entra (10 enviados) junto com a quinta (5 aceitos)');
select is(
  (select jsonb_agg(item->>'romaneio_item_id' order by item->>'record_date')
     from jsonb_array_elements(public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'a_cobrar') linha
     cross join lateral jsonb_array_elements(linha->'itens') item
    where linha->>'product_source' = 'bread' and linha->>'product_id' = 'teste-f2-pao'),
  '["98430000-0000-4000-8000-000000000021","98430000-0000-4000-8000-000000000022"]'::jsonb, 'cliente desde 03/11: os itens da terca e da quinta');
select is(
  public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->>'cliente_desde',
  '2026-11-03', 'o Fechamento informa a data da venda');
select is(
  (select cliente_desde from public.list_lojas_cliente_romaneio() where loja_cliente_id = 'ja'),
  date '2026-11-03', 'a lista do Romaneio usa a data da venda');
reset role;
select ok(private.loja_cliente_no_dia('JA', date '2026-11-03') and not private.loja_cliente_no_dia('JA', date '2026-11-02'),
  'cliente no dia da venda, nao na vespera');
update public.lojas_cliente set cliente_desde = null where id = 'ja';
set local role authenticated;

-- Relatorios e Romaneio da JA: le, como na EX, sem o valor cobrado.
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000004', true);
select is(
  (public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->>'mostra_cobrado')::boolean,
  false, 'quem le o Romaneio JA nos relatorios nao ve o cobrado');
select is(
  (select (linha->>'total')::numeric
     from jsonb_array_elements(public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'a_cobrar') linha
    where linha->>'product_source' = 'bread' and linha->>'product_id' = 'teste-f2-pao'),
  10.00::numeric, 'e ve a mesma conta do periodo');

select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000002', true);
select throws_ok($$select public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')$$,
  '42501', 'Sem permissão para ver o Fechamento desta loja.', 'vendas JA sem Relatorios e barrado');
select is(
  (select jsonb_agg(jsonb_build_object('loja', loja_cliente_id, 'le', le_fechamento) order by loja_cliente_id)
     from public.list_lojas_cliente_romaneio()),
  '[{"le": false, "loja": "ex"}, {"le": false, "loja": "ja"}]'::jsonb,
  'vendas JA ve a lista operacional sem o Fechamento');

select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000003', true);
select throws_ok($$select public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')$$,
  '42501', 'Sem permissão para ver o Fechamento desta loja.', 'Romaneio EX e barrado na JA');
select lives_ok($$select public.list_romaneio_ex_fechamento('2026-11-02', '2026-11-08')$$,
  'e continua lendo o Fechamento EX');

select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000006', true);
select is((select count(*)::int from public.list_lojas_cliente_romaneio()), 0, 'perfil inativo nao ve loja nenhuma');
select throws_ok($$select public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')$$,
  '42501', 'Sem permissão para ver o Fechamento desta loja.', 'perfil inativo e barrado');

-- Loja desligada: fora da lista e do Fechamento, mesmo para o financeiro.
reset role;
update public.lojas_cliente set enabled = false where id = 'ja';
set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000001', true);
select throws_ok($$select public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')$$,
  '22023', 'Esta loja ainda não é cliente no sistema.', 'loja desligada recusa');
select is((select array_agg(loja_cliente_id) from public.list_lojas_cliente_romaneio()), array['ex'],
  'loja desligada sai da lista do Romaneio');
reset role;
select ok(not private.loja_cliente_no_dia('JA', date '2026-11-05'), 'desligada, a JA nao e cliente em dia nenhum');

-- 4. Reposicao ----------------------------------------------------------------

-- Quinta 05/11: viagem 72 com 8 enviados (6 aceitos) e viagem 73 separada com
-- 2. Terca 03/11, antes da venda: 4 enviados, 3 aceitos. Sexta 06/11 com a JA
-- desligada: 4 enviados, 3 aceitos.
insert into public.romaneios (id, destination_id, record_date, trip_number, status, created_by)
select fixture.id, destino.id, fixture.dia, fixture.viagem, fixture.status, '[TESTE] pgTAP fase 2'
from (values
  ('98430000-0000-4000-8000-000000000013'::uuid, date '2026-11-05', 72, 'enviado'),
  ('98430000-0000-4000-8000-000000000014'::uuid, date '2026-11-05', 73, 'separado'),
  ('98430000-0000-4000-8000-000000000015'::uuid, date '2026-11-03', 72, 'enviado'),
  ('98430000-0000-4000-8000-000000000016'::uuid, date '2026-11-06', 72, 'enviado')
) fixture(id, dia, viagem, status)
cross join lateral (select d.id from public.destinations d where upper(d.code) = 'JA' and d.active limit 1) destino;
insert into public.romaneio_items (id, romaneio_id, product_id, product_source, product_name, qty_sent, item_status)
values
  ('98430000-0000-4000-8000-000000000023', '98430000-0000-4000-8000-000000000013', 'teste-f2-pao', 'bread', '[TESTE] Pao Fase 2', 8, 'pendente'),
  ('98430000-0000-4000-8000-000000000024', '98430000-0000-4000-8000-000000000014', 'teste-f2-pao', 'bread', '[TESTE] Pao Fase 2', 2, 'pendente'),
  ('98430000-0000-4000-8000-000000000025', '98430000-0000-4000-8000-000000000015', 'teste-f2-pao', 'bread', '[TESTE] Pao Fase 2', 4, 'pendente'),
  ('98430000-0000-4000-8000-000000000026', '98430000-0000-4000-8000-000000000016', 'teste-f2-pao', 'bread', '[TESTE] Pao Fase 2', 4, 'pendente');

set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000005', true);
select is(public.confirm_romaneio_receipt('98430000-0000-4000-8000-000000000016',
  '[{"id":"98430000-0000-4000-8000-000000000026","qty_received":4,"qty_accepted":3,"divergence_reason":"amassado","obs":""}]'::jsonb),
  'com_divergencia', 'conferencia da JA desligada fecha com divergencia');
reset role;
select is((select count(*)::int from public.romaneio_replacement_pending where source_item_id = '98430000-0000-4000-8000-000000000026'),
  0, 'JA desligada: sem reposicao');

update public.lojas_cliente set enabled = true where id = 'ja';
set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000005', true);
select is(public.confirm_romaneio_receipt('98430000-0000-4000-8000-000000000015',
  '[{"id":"98430000-0000-4000-8000-000000000025","qty_received":4,"qty_accepted":3,"divergence_reason":"amassado","obs":""}]'::jsonb),
  'com_divergencia', 'conferencia antes da venda fecha com divergencia');
select is(public.confirm_romaneio_receipt('98430000-0000-4000-8000-000000000013',
  '[{"id":"98430000-0000-4000-8000-000000000023","qty_received":8,"qty_accepted":6,"divergence_reason":"amassado","obs":""}]'::jsonb),
  'com_divergencia', 'conferencia da JA cliente fecha com divergencia');
reset role;
select is((select count(*)::int from public.romaneio_replacement_pending where source_item_id = '98430000-0000-4000-8000-000000000025'),
  0, 'romaneio de antes da venda: sem reposicao');
select is((select pending_quantity || ':' || status from public.romaneio_replacement_pending where source_item_id = '98430000-0000-4000-8000-000000000023'),
  '2:aberta', 'JA cliente: reposicao de 2, enviado menos aceito');

set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000005', true);
select lives_ok($$select public.confirm_romaneio_departure('98430000-0000-4000-8000-000000000014')$$,
  'saida seguinte da JA no mesmo dia');
reset role;
select is((select pending_quantity || ':' || status from public.romaneio_replacement_pending where source_item_id = '98430000-0000-4000-8000-000000000023'),
  '0:baixada', 'a saida seguinte baixa a reposicao da JA');

-- 6. Vincular avulso na loja cliente -----------------------------------------

-- Avulsos da JA: quinta 05/11 (depois da venda), terca 03/11 (antes) e sexta
-- 06/11 (semana que vai ser cobrada). Um da JC, que nunca e cliente. Quem
-- vincula: a expedicao da JA, agora tambem administradora dos romaneios dela.
insert into public.app_user_permissions (user_id, permission_key, scope)
values ('98430000-0000-4000-8000-000000000005', 'romaneio.administrar', 'ja'),
       ('98430000-0000-4000-8000-000000000005', 'romaneio.administrar', 'jc');
insert into public.romaneios (id, destination_id, record_date, trip_number, status, created_by)
select fixture.id, destino.id, fixture.dia, 74, 'enviado', '[TESTE] pgTAP fase 2'
from (values
  ('98430000-0000-4000-8000-000000000017'::uuid, date '2026-11-05', 'JA'),
  ('98430000-0000-4000-8000-000000000018'::uuid, date '2026-11-03', 'JA'),
  ('98430000-0000-4000-8000-000000000019'::uuid, date '2026-11-06', 'JA'),
  ('98430000-0000-4000-8000-00000000001a'::uuid, date '2026-11-05', 'JC')
) fixture(id, dia, loja)
cross join lateral (select d.id from public.destinations d where upper(d.code) = fixture.loja and d.active limit 1) destino;
insert into public.romaneio_items (id, romaneio_id, product_id, product_source, product_name, qty_sent)
select ('98430000-0000-4000-8000-00000000002' || sufixo)::uuid, ('98430000-0000-4000-8000-00000000001' || sufixo)::uuid,
       'avulso-f2-' || sufixo, 'extra', '[TESTE] Pao avulso F2', 3
from unnest(array['7', '8', '9', 'a']) sufixo;
select is((select count(*)::int from public.romaneio_items where id::text like '98430000-0000-4000-8000-00000000002_'
             and product_source = 'extra'), 4, 'cenario do avulso montado');

update public.lojas_cliente set enabled = false where id = 'ja';
set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000005', true);
select throws_ok($$select public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000027', 'bread', 'teste-f2-pao')$$,
  '42501', 'Esta correcao so vale para romaneios de loja cliente.', 'JA desligada: sem vinculo de avulso');
reset role;
update public.lojas_cliente set enabled = true where id = 'ja';

set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000005', true);
select throws_ok($$select public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000028', 'bread', 'teste-f2-pao')$$,
  '42501', 'Esta correcao so vale para romaneios de loja cliente.', 'romaneio de antes da venda: sem vinculo');
select throws_ok($$select public.correct_romaneio_extra_item('98430000-0000-4000-8000-00000000002a', 'bread', 'teste-f2-pao')$$,
  '42501', 'Esta correcao so vale para romaneios de loja cliente.', 'JC nunca e cliente');
select is(public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000027', 'bread', 'teste-f2-pao') ->> 'product_name',
  '[TESTE] Pao Fase 2', 'JA cliente: avulso vinculado ao pao cadastrado');
reset role;
select is((select product_source || ':' || product_id || ':' || unit_price
             from public.romaneio_items where id = '98430000-0000-4000-8000-000000000027'),
  'bread:teste-f2-pao:2', 'o item passa a ser o pao cadastrado, com o preco Buck');
select is((select count(*)::int from public.romaneio_item_corrections
            where item_id = '98430000-0000-4000-8000-000000000027' and old_product_source = 'extra'
              and reason like '%Status do romaneio: enviado.'),
  1, 'o vinculo da JA deixa trilha');

-- Venda antes do inicio da cobranca: a terca 03/11 passa a ser dia de cliente,
-- mas a cobranca semanal comeca na quarta e o sistema nao cobra a terca.
update public.lojas_cliente set cliente_desde = date '2026-11-03' where id = 'ja';
set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000005', true);
select throws_ok($$select public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000028', 'bread', 'teste-f2-pao')$$,
  '22023', 'A cobrança semanal desta loja começa em 04/11/2026. Romaneios de antes disso não são cobrados aqui e não recebem vínculo.',
  'dia de cliente antes do inicio da cobranca: sem vinculo, com a mensagem da loja');
reset role;
update public.lojas_cliente set cliente_desde = null where id = 'ja';

-- Unidade: avulso em kg so vincula a produto cobrado em kg pelo nome. O pao
-- "granel" tem preco Buck em kg, mas o nome dele faz a conta ler unidade.
insert into public.breads (id, name, days, active, unit, is_special, is_shelf)
values ('teste-f2-granel', '[TESTE] Pao F2 granel', '{0,1,2,3,4,5,6}', true, 'kg', false, false),
       ('teste-f2-peso', '[TESTE] Pao F2 (kg)', '{0,1,2,3,4,5,6}', true, 'kg', false, false);
insert into public.price_tier_items (id, tier_id, product_id, product_source, product_name, unit_price, pricing_unit, pack_size, active)
values ('98430000-0000-4000-8000-00000000000a', private.buck_tier_id(), 'teste-f2-granel',
        'bread', '[TESTE] Pao F2 granel', 20, 'kg', 1, true),
       ('98430000-0000-4000-8000-00000000000b', private.buck_tier_id(), 'teste-f2-peso',
        'bread', '[TESTE] Pao F2 (kg)', 20, 'kg', 1, true);
insert into public.romaneio_items (id, romaneio_id, product_id, product_source, product_name, qty_sent)
values ('98430000-0000-4000-8000-000000000041', '98430000-0000-4000-8000-000000000017',
        'avulso-f2-kg-1', 'extra', '[TESTE] Pao avulso F2 (kg)', 1.5),
       ('98430000-0000-4000-8000-000000000042', '98430000-0000-4000-8000-000000000017',
        'avulso-f2-kg-2', 'extra', '[TESTE] Pao avulso F2 (kg)', 1.5),
       ('98430000-0000-4000-8000-000000000043', '98430000-0000-4000-8000-000000000017',
        'avulso-f2-kg-3', 'extra', '[TESTE] Mini croissant avulso F2', 1.2);
set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000005', true);
select throws_ok($$select public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000041', 'bread', 'teste-f2-granel')$$,
  '22023', 'O lançamento está em kg e “[TESTE] Pao F2 granel” é cobrado em un pelo nome do cadastro. Escolha um produto na mesma unidade.',
  'avulso em kg nao vira unidade pelo nome do produto');
select throws_ok($$select public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000027', 'bread', 'teste-f2-peso')$$,
  '22023', 'Somente itens avulsos podem ser vinculados.', 'item ja vinculado nao revincula');
select is(public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000042', 'bread', 'teste-f2-peso') ->> 'pricing_unit',
  'kg', 'avulso em kg vincula a produto cobrado em kg');
-- Mini croissant sem "(kg)" no nome e kg na conta: o vinculo segue a conta.
select is(public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000043', 'bread', 'teste-f2-peso') ->> 'pricing_unit',
  'kg', 'avulso kg pela regra do nome (mini croissant) vincula em kg');
select throws_ok($$select public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000041', 'bread', 'teste-f2-pao')$$,
  '22023', 'O lançamento está em kg e “[TESTE] Pao Fase 2” é cobrado em un pelo nome do cadastro. Escolha um produto na mesma unidade.',
  'avulso em kg nao vincula a pao vendido por unidade');
reset role;
select is((select product_id || ':' || unit_price || ':' || qty_sent
             from public.romaneio_items where id = '98430000-0000-4000-8000-000000000042'),
  'teste-f2-peso:20:1.5', 'a quantidade fica em kg, com o preco em kg');
select is((select product_source from public.romaneio_items where id = '98430000-0000-4000-8000-000000000041'),
  'extra', 'a recusa da unidade nao muda o item');

-- Semana cobrada da JA (a primeira, parcial, de quarta a domingo).
insert into public.receivables
  (id, request_id, customer_id, origin, finance_category_id, description,
   invoice_date, original_due_date, due_date, amount, created_by, period_start, period_end, status)
select '98430000-0000-4000-8000-000000000031', '98430000-0000-4000-8000-000000000032',
       loja.customer_id, loja.origin, loja.finance_category_id, '[TESTE] Semana JA fase 2',
       date '2026-11-08', date '2026-11-15', date '2026-11-15', 10,
       '98430000-0000-4000-8000-000000000001', date '2026-11-04', date '2026-11-08', 'aberta'
from public.lojas_cliente loja where loja.id = 'ja';
set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000005', true);
select throws_ok($$select public.correct_romaneio_extra_item('98430000-0000-4000-8000-000000000029', 'bread', 'teste-f2-pao')$$,
  '22023', 'A semana deste romaneio já foi cobrada. O vínculo só vale antes de cobrar a semana.',
  'semana da JA ja cobrada: sem vinculo');

-- Com a semana cobrada: o financeiro recebe a cobranca e os dias dela saem do
-- a cobrar; quem so le o relatorio nao recebe cobranca nenhuma e continua
-- vendo a conta pelo preco do dia (quinta: 5 + 6 aceitos, 2 da viagem 73 e 3
-- do avulso vinculado; sexta: 3 aceitos; 19 paes a 2 reais).
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000001', true);
select ok(
  public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'cobrancas'
    @> '[{"receivable_id": "98430000-0000-4000-8000-000000000031"}]'::jsonb,
  'financeiro recebe a semana cobrada da JA');
select is(
  (select count(*)::int
     from jsonb_array_elements(public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'a_cobrar') linha
    where linha->>'product_id' like 'teste-f2-%' or linha->>'product_id' like 'avulso-f2-%'),
  0, 'e os dias cobrados saem do a cobrar do financeiro');
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000004', true);
select is(
  public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'cobrancas',
  '[]'::jsonb, 'quem so le o relatorio nao recebe a cobranca');
select is(
  public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'fora_do_periodo',
  '[]'::jsonb, 'nem o periodo de cobranca de fora');
select is(
  (select sum((linha->>'total')::numeric)
     from jsonb_array_elements(public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')->'a_cobrar') linha
    where linha->>'product_source' = 'bread' and linha->>'product_id' = 'teste-f2-pao'),
  38.00::numeric, 'e ve a conta da semana pelo preco do dia');
reset role;

-- 5. O PostgREST chama funcao de leitura em transacao so de leitura -----------

set transaction read only;
set local role authenticated;
select set_config('request.jwt.claim.sub', '98430000-0000-4000-8000-000000000001', true);
select lives_ok($$select public.list_loja_cliente_fechamento('ja', '2026-11-02', '2026-11-08')$$,
  'Fechamento por loja roda em transacao so de leitura');
select lives_ok($$select * from public.list_lojas_cliente_romaneio()$$,
  'lista operacional roda em transacao so de leitura');

select * from finish();
rollback;
