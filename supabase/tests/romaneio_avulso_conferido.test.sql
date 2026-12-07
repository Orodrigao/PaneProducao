-- A vinculacao de um avulso a um produto cadastrado precisa ser explicita,
-- protegida pela permissao administrativa da EX e deixar trilha antes da
-- linha virar cobranca.

begin;
create extension if not exists pgtap with schema extensions;

select no_plan();

insert into auth.users (
  id,
  instance_id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  created_at,
  updated_at,
  raw_app_meta_data,
  raw_user_meta_data,
  is_super_admin
) values
  (
    '94000000-0000-4000-8000-000000000001',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'romaneio-correction-admin@example.com',
    '$2a$10$7EqJtq98hPqEX7fNZaFWoOhiECGBjbvfeY/eAPU59rtoPeDPZhvtW',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    false
  ),
  (
    '94000000-0000-4000-8000-000000000002',
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'romaneio-correction-viewer@example.com',
    '$2a$10$7EqJtq98hPqEX7fNZaFWoOhiECGBjbvfeY/eAPU59rtoPeDPZhvtW',
    now(),
    now(),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    false
  );

insert into public.app_profiles (user_id, display_name, role, store, active, allowed_routes)
values
  (
    '94000000-0000-4000-8000-000000000001',
    'Admin Correcao EX',
    'admin',
    null,
    true,
    '["/relatorios", "/relatorios/romaneios"]'::jsonb
  ),
  (
    '94000000-0000-4000-8000-000000000002',
    'Visualizacao EX',
    'expedicao',
    'ex',
    true,
    '["/relatorios", "/relatorios/romaneios"]'::jsonb
  );

insert into public.app_user_permissions (user_id, permission_key, scope, granted_by)
values
  ('94000000-0000-4000-8000-000000000001', 'romaneio.administrar', '*', null),
  ('94000000-0000-4000-8000-000000000002', 'romaneio.visualizar', 'ex', null);

-- Espaco proprio, semanas relativas e transacao com rollback. A semana ativa
-- fica separada das liberadas e da unica cobranca fixa do seed (17/08/2026).
create temp table avulso_datas as
select greatest(date_trunc('week', private.data_na_padaria())::date - 14,
                starts_on + 42) as dia, starts_on
from public.lojas_cliente where id = 'ex';
grant select on avulso_datas to authenticated;

insert into public.products (id, name, category, active, unit, kind, is_pj)
select md5('avulso-produto-' || n)::uuid, '[TESTE] Avulso cadastrado ' || n,
       'PAES', true, 'un', 'final', false
from generate_series(1, 5) n;
-- Produto 5: a linha antiga (12) saiu da tabela hoje e a atual (13) so vale
-- depois do romaneio. A cobranca acha o preco do dia na linha antiga pela
-- identidade do produto; o vinculo precisa aceitar pelo mesmo criterio.
insert into public.price_tier_items
  (id, tier_id, product_id, product_source, product_name, unit_price, pricing_unit, active)
values (md5('avulso-preco-5-antiga')::uuid, private.buck_tier_id(),
        md5('avulso-produto-5')::uuid::text, 'product', '[TESTE] Avulso cadastrado 5',
        12, 'un', true);
-- O gatilho junta gravacoes da mesma pessoa em ate 10 minutos numa edicao so;
-- envelhecido, o cadastro antigo vira outra edicao e a exclusao vale de hoje.
update public.buck_price_history set created_at = created_at - interval '11 minutes'
where price_tier_item_id = md5('avulso-preco-5-antiga')::uuid;
delete from public.price_tier_items where id = md5('avulso-preco-5-antiga')::uuid;
insert into public.price_tier_items
  (id, tier_id, product_id, product_source, product_name, unit_price, pricing_unit, active)
select md5('avulso-preco-' || n)::uuid, private.buck_tier_id(),
       md5('avulso-produto-' || n)::uuid::text, 'product', '[TESTE] Avulso cadastrado ' || n,
       13, 'un', true
from generate_series(1, 5) n;
-- Mesma linha: hoje 13, historico valido 11. A vinculacao guarda 13.
update public.buck_price_history set unit_price = 11
where price_tier_item_id = md5('avulso-preco-1')::uuid;
-- Produto 2 so ganhou preco depois do romaneio. Produtos 3 e 4 tinham,
-- respectivamente, unidade errada e preco zero no dia (apesar do 13/un hoje).
update public.buck_price_history set valid_from = (select dia + 1 from avulso_datas)
where price_tier_item_id = md5('avulso-preco-2')::uuid;
update public.buck_price_history set pricing_unit = 'kg'
where price_tier_item_id = md5('avulso-preco-3')::uuid;
update public.buck_price_history set unit_price = 0
where price_tier_item_id = md5('avulso-preco-4')::uuid;
update public.buck_price_history set valid_from = (select dia + 1 from avulso_datas)
where price_tier_item_id = md5('avulso-preco-5')::uuid;
select is((select count(*)::int from public.buck_price_history
           where price_tier_item_id = md5('avulso-preco-5-antiga')::uuid
             and event = 'exclusao' and valid_from > (select dia from avulso_datas)),
          1, 'fixture: a linha antiga do produto 5 so saiu depois do dia do romaneio');

create temp table avulso_casos as
select caso.n, md5('avulso-romaneio-' || caso.n)::uuid as romaneio_id,
       md5('avulso-item-' || caso.n)::uuid as item_id, caso.status,
       case when caso.n = 5 then datas.dia - 7
            when caso.n = 7 then datas.starts_on - 1
            else datas.dia end as dia,
       md5('avulso-produto-' || caso.produto)::uuid::text as produto,
       caso.recusa
from (values
  (1, 'conferido', 1, null::text),
  (2, 'aprovado', 1, null),
  (3, 'com_divergencia', 1, null),
  (4, 'separado', 1, 'separado'),
  (5, 'enviado', 1, 'cobrado'),
  (6, 'conferido', 1, null),
  (7, 'enviado', 1, 'legado'),
  (8, 'enviado', 2, 'historico'),
  (9, 'enviado', 1, 'cobrado'),
  (10, 'conferido', 1, null),
  (11, 'enviado', 3, 'historico'),
  (12, 'enviado', 4, 'historico'),
  (13, 'conferido', 5, null)
) caso(n, status, produto, recusa) cross join avulso_datas datas;
grant select on avulso_casos to authenticated;

insert into public.romaneios
  (id, record_date, destination_id, trip_number, status, created_by, sent_by, sent_at)
select romaneio_id, dia, '20000000-0000-4000-8000-000000000003', 950 + n,
       status, '[TESTE] Avulso', '[TESTE] Avulso', now()
from avulso_casos;
insert into public.romaneio_items
  (id, romaneio_id, product_id, product_source, product_name,
   qty_sent, qty_received, qty_accepted, unit_price, item_status)
select item_id, romaneio_id, 'extra_teste_' || n, 'extra', '[TESTE] Digitado ' || n,
       6, 5, 5, 0, 'pendente'
from avulso_casos;
create temp table avulso_antes as
select item.id, to_jsonb(item) as item, to_jsonb(romaneio) as romaneio
from public.romaneio_items item
join avulso_casos caso on caso.item_id = item.id
join public.romaneios romaneio on romaneio.id = item.romaneio_id;
grant select on avulso_antes to authenticated;

-- 1: periodo ativo bloqueia. 2: mesma semana cancelada libera.
-- 3 e 4: foto contem o item fora do periodo atual (defesa independente).
insert into public.receivables
  (id, request_id, customer_id, origin, finance_category_id, description,
   invoice_date, original_due_date, due_date, amount, created_by, period_start, period_end, status,
   cancelled_at, cancelled_by, cancel_reason)
select md5('avulso-cobranca-' || n)::uuid, md5('avulso-request-' || n)::uuid,
       loja.customer_id, 'romaneio_ex', categoria.id, '[TESTE] Avulso ' || n,
       datas.dia, datas.dia + 7, datas.dia + 7, 10,
       '94000000-0000-4000-8000-000000000001',
       datas.dia - deslocamento, datas.dia - deslocamento + 6, status,
       case when status = 'cancelada' then now() end,
       case when status = 'cancelada' then '94000000-0000-4000-8000-000000000001'::uuid end,
       case when status = 'cancelada' then '[TESTE] Cancelamento da fixture' end
from (values (1, 7, 'aberta'), (2, 0, 'cancelada'),
             (3, 21, 'aberta'), (4, 28, 'cancelada')) c(n, deslocamento, status)
cross join avulso_datas datas
join public.lojas_cliente loja on loja.id = 'ex'
join public.finance_categories categoria on categoria.key = 'buck_ex';
insert into public.receivable_romaneio_lines
  (receivable_id, product_source, product_id, product_name, unidade,
   quantidade, preco_unitario, total, itens)
select md5('avulso-cobranca-' || c.cobranca)::uuid, 'product', caso.produto,
       '[TESTE] Foto avulso', 'un', 1, 10, 10,
       jsonb_build_array(jsonb_build_object('romaneio_item_id', caso.item_id))
from (values (3, 9), (4, 10)) c(cobranca, caso)
join avulso_casos caso on caso.n = c.caso;

set local role authenticated;
select set_config('request.jwt.claim.sub', '94000000-0000-4000-8000-000000000001', true);

select is(public.correct_romaneio_extra_item(item_id, 'product', produto)->>'romaneio_status',
          status, 'vincula e devolve status ' || status || ', caso ' || n)
from avulso_casos where recusa is null order by n;
select is((select count(*)::int from public.romaneio_item_corrections trilha
           where trilha.item_id = caso.item_id
             and trilha.reason like '%Status do romaneio: ' || caso.status || '.%'),
          1, 'auditoria contem status original, caso ' || n)
from avulso_casos caso where recusa is null order by n;
select is(item.unit_price, 13::numeric, 'grava preco de hoje, caso ' || caso.n)
from avulso_casos caso join public.romaneio_items item on item.id = caso.item_id
where caso.recusa is null order by caso.n;
select is(item.product_id, caso.produto, 'vincula identidade cadastrada, caso ' || caso.n)
from avulso_casos caso join public.romaneio_items item on item.id = caso.item_id
where caso.recusa is null order by caso.n;
select is(to_jsonb(item) - array['product_id','product_source','product_name','unit_price'],
          antes.item - array['product_id','product_source','product_name','unit_price'],
          'preserva quantidades, conferencia e demais campos do item, caso ' || caso.n)
from avulso_casos caso join public.romaneio_items item on item.id = caso.item_id
join avulso_antes antes on antes.id = item.id where caso.recusa is null order by caso.n;

select throws_ok(format('select public.correct_romaneio_extra_item(%L::uuid, %L, %L)',
                        caso.item_id, 'product', caso.produto),
  '22023',
  case caso.recusa
    when 'separado' then 'Confirme a saída do romaneio antes de vincular o item avulso.'
    when 'cobrado' then 'A semana deste romaneio já foi cobrada da Buck. O vínculo só vale antes de cobrar a semana.'
    when 'legado' then 'Semanas anteriores a ' || to_char(datas.starts_on, 'DD/MM/YYYY')
                      || ' já foram lançadas no livro-caixa e não entram aqui.'
    when 'historico' then 'O produto não tinha preço na Tabela Buck em ' || to_char(caso.dia, 'DD/MM/YYYY')
                      || '. Acerte a data do preço em “Trocar preço” antes de vincular.'
  end, 'recusa ' || caso.recusa || ', caso ' || caso.n)
from avulso_casos caso cross join avulso_datas datas where caso.recusa is not null order by caso.n;
select is(to_jsonb(item), antes.item, 'recusa preserva item inteiro, caso ' || caso.n)
from avulso_casos caso join public.romaneio_items item on item.id = caso.item_id
join avulso_antes antes on antes.id = item.id where caso.recusa is not null order by caso.n;
select is((select count(*)::int from public.romaneio_item_corrections trilha where trilha.item_id = caso.item_id),
          0, 'recusa nao grava trilha, caso ' || n)
from avulso_casos caso where recusa is not null order by n;
select is(to_jsonb(romaneio), antes.romaneio, 'romaneio inteiro inalterado, caso ' || caso.n)
from avulso_casos caso join public.romaneios romaneio on romaneio.id = caso.romaneio_id
join avulso_antes antes on antes.id = caso.item_id order by caso.n;

-- Repete apos a conferencia e com outra sessao: as guardas antigas continuam.
select throws_ok(format('select public.correct_romaneio_extra_item(%L::uuid, %L, %L)',
                        item_id, 'product', produto), '22023',
                 'Somente itens avulsos podem ser vinculados.', 'nao revincula item cadastrado')
from avulso_casos where n = 1;
reset role;
select is((select linha.preco_unitario
           from private.calcular_cobranca_loja_cliente_detalhada('EX', caso.dia, caso.dia) linha
           where linha.itens @> jsonb_build_array(jsonb_build_object('romaneio_item_id', caso.item_id))),
          12::numeric, 'a cobranca acha o preco do dia na linha antiga, como o vinculo')
from avulso_casos caso where caso.n = 13;
update public.romaneios set status = 'conferido'
where id = (select romaneio_id from avulso_casos where n = 8);
set local role authenticated;
select set_config('request.jwt.claim.sub', '94000000-0000-4000-8000-000000000002', true);
select throws_ok(format('select public.correct_romaneio_extra_item(%L::uuid, %L, %L)',
                        item_id, 'product', produto), '42501',
                 'Sem permissao para corrigir este item.', 'leitor nao vincula avulso conferido')
from avulso_casos where n = 8;
reset role;
select is((select count(*)::int from public.romaneio_item_corrections trilha
           join avulso_casos caso on caso.item_id = trilha.item_id where caso.n = 8),
          0, 'tentativa sem permissao nao grava trilha');
select is((select to_jsonb(item) from public.romaneio_items item join avulso_casos caso on caso.item_id = item.id where caso.n = 8),
          (select antes.item from avulso_antes antes join avulso_casos caso on caso.item_id = antes.id where caso.n = 8),
          'tentativa sem permissao nao altera item');
select is((select romaneio.status from public.romaneios romaneio
           join avulso_casos caso on caso.romaneio_id = romaneio.id where caso.n = 8),
          'conferido', 'tentativa sem permissao preserva conferencia');

-- Cancela exatamente a cobranca que bloqueou o caso 5 e repete o mesmo pedido.
update public.receivables set status = 'cancelada', cancelled_at = now(),
  cancelled_by = '94000000-0000-4000-8000-000000000001', cancel_reason = '[TESTE] Cancelar e tentar de novo'
where id = md5('avulso-cobranca-1')::uuid;
set local role authenticated;
select set_config('request.jwt.claim.sub', '94000000-0000-4000-8000-000000000001', true);
select is(public.correct_romaneio_extra_item(item_id, 'product', produto)->>'product_id',
          produto, 'a mesma semana libera o mesmo item depois do cancelamento')
from avulso_casos where n = 5;
select is((select count(*)::int from public.romaneio_item_corrections trilha
           where trilha.item_id = caso.item_id and trilha.reason like '%Status do romaneio: enviado.%'),
          1, 'cancelar e vincular grava uma unica trilha com status enviado')
from avulso_casos caso where n = 5;
select is(to_jsonb(romaneio), antes.romaneio, 'cancelar e vincular preserva o romaneio')
from avulso_casos caso join public.romaneios romaneio on romaneio.id = caso.romaneio_id
join avulso_antes antes on antes.id = caso.item_id where caso.n = 5;
reset role;
select ok(not has_function_privilege('anon', 'public.correct_romaneio_extra_item(uuid,text,text)', 'execute'),
          'anon sem execute');
select ok(has_function_privilege('service_role', 'public.correct_romaneio_extra_item(uuid,text,text)', 'execute'),
          'service_role com execute');
select * from finish();
rollback;
