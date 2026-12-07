-- Parte de 20260804181836_corrigir_avulso_romaneio_ex.sql (definicao vigente).
-- Permite vincular apos conferencia, antes da cobranca, com as mesmas travas
-- semanais da confirmacao, preco historico valido e status na trilha.

create or replace function public.correct_romaneio_extra_item(
  p_item_id uuid,
  p_product_source text,
  p_product_id text
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_item record;
  v_record_date date;
  v_starts_on date;
  v_new_name text;
  v_new_price numeric;
  v_price_on_date numeric;
  v_price_count integer;
  v_expected_unit text;
  v_user_name text;
begin
  if p_item_id is null or nullif(btrim(p_product_id), '') is null then
    raise exception using errcode = '22023', message = 'Informe o item e o produto cadastrado.';
  end if;

  if lower(btrim(coalesce(p_product_source, ''))) not in ('bread', 'product') then
    raise exception using errcode = '22023', message = 'Produto de destino invalido.';
  end if;

  -- Leitura sem trava de linha: a ordem e a mesma da confirmacao semanal.
  select romaneio.record_date into v_record_date
  from public.romaneio_items item
  join public.romaneios romaneio on romaneio.id = item.romaneio_id
  where item.id = p_item_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Item do romaneio nao encontrado.';
  end if;

  perform private.buck_travar_semanas(v_record_date, v_record_date);
  perform pg_advisory_xact_lock(hashtextextended('cobranca-buck-semana:' || date_trunc('week', v_record_date)::date::text, 0));

  select
    item.id,
    item.romaneio_id,
    item.product_id,
    item.product_source,
    item.product_name,
    item.unit_price,
    romaneio.destination_id,
    destination.code as destination_code,
    romaneio.record_date,
    romaneio.status
    into v_item
  from public.romaneio_items item
  join public.romaneios romaneio on romaneio.id = item.romaneio_id
  join public.destinations destination on destination.id = romaneio.destination_id
  where item.id = p_item_id
  for update of item, romaneio;

  if not found then
    raise exception using errcode = 'P0002', message = 'Item do romaneio nao encontrado.';
  end if;

  if lower(v_item.destination_code) <> 'ex' then
    raise exception using errcode = '42501', message = 'Esta correcao so vale para Romaneios EX.';
  end if;

  if not private.current_user_has_permission('romaneio.administrar', v_item.destination_code) then
    raise exception using errcode = '42501', message = 'Sem permissao para corrigir este item.';
  end if;

  if v_item.record_date is distinct from v_record_date then
    raise exception using errcode = '22023', message = 'A data do romaneio mudou. Atualize a tela e tente vincular novamente.';
  end if;

  if v_item.status = 'separado' then
    raise exception using errcode = '22023', message = 'Confirme a saída do romaneio antes de vincular o item avulso.';
  end if;

  select loja.starts_on into v_starts_on
  from public.lojas_cliente loja
  where loja.id = 'ex';

  if v_item.record_date < v_starts_on then
    raise exception using errcode = '22023',
      message = 'Semanas anteriores a ' || to_char(v_starts_on, 'DD/MM/YYYY')
        || ' já foram lançadas no livro-caixa e não entram aqui.';
  end if;

  if exists (
    select 1 from public.receivables cobranca
    where cobranca.origin = 'romaneio_ex'
      and cobranca.status <> 'cancelada'
      and daterange(cobranca.period_start, cobranca.period_end, '[]') @> v_item.record_date
  ) or exists (
    select 1
    from public.receivable_romaneio_lines linha
    join public.receivables cobranca on cobranca.id = linha.receivable_id
    where cobranca.status <> 'cancelada'
      and linha.itens @> jsonb_build_array(jsonb_build_object('romaneio_item_id', v_item.id))
  ) then
    raise exception using errcode = '22023',
      message = 'A semana deste romaneio já foi cobrada da Buck. O vínculo só vale antes de cobrar a semana.';
  end if;

  if v_item.product_source <> 'extra' then
    raise exception using errcode = '22023', message = 'Somente itens avulsos podem ser vinculados.';
  end if;

  select profile.display_name
    into v_user_name
  from public.app_profiles profile
  where profile.user_id = (select auth.uid())
    and profile.active;

  if v_user_name is null then
    raise exception using errcode = '42501', message = 'Perfil inativo.';
  end if;

  if lower(btrim(p_product_source)) = 'product' then
    select product.name
      into v_new_name
    from public.products product
    where product.id::text = btrim(p_product_id)
      and product.active;
  else
    select bread.name
      into v_new_name
    from public.breads bread
    where bread.id::text = btrim(p_product_id)
      and bread.active
      and not bread.is_pj;
  end if;

  if v_new_name is null then
    raise exception using errcode = '22023', message = 'Produto cadastrado ativo nao encontrado.';
  end if;

  v_expected_unit := case
    when lower(v_item.product_name) ~ '\(\s*kg\s*\)' then 'kg'
    else 'un'
  end;

  select count(*)::integer, max(price_item.unit_price)
    into v_price_count, v_new_price
  from public.price_tier_items price_item
  join public.price_tiers tier on tier.id = price_item.tier_id
  where lower(btrim(tier.name)) = 'buck'
    and tier.active
    and price_item.active
    and price_item.product_source = lower(btrim(p_product_source))
    and price_item.product_id = btrim(p_product_id)
    and price_item.pricing_unit = v_expected_unit
    and price_item.unit_price > 0;

  if v_price_count <> 1 then
    raise exception using errcode = '22023', message = 'O produto precisa ter exatamente um preco Buck ativo na unidade correta.';
  end if;

  -- O preco do dia da entrega e o mesmo que a cobranca vai achar depois do
  -- vinculo: mesma identidade (com o vinculo legado entre pao e produto),
  -- qualquer linha que ja foi da Buck, a unidade que a conta deduz do nome
  -- cadastrado e a mesma ordem de escolha. Criterio de
  -- private.calcular_cobranca_loja_cliente_detalhada (20261204192200).
  select preco.unit_price
    into v_price_on_date
  from (
    select lower(btrim(p_product_source)) as fonte, btrim(p_product_id) as pid, 0 as prioridade
    union all
    select 'bread', produto.legacy_bread_id, 1
    from public.products produto
    where lower(btrim(p_product_source)) = 'product'
      and produto.id::text = btrim(p_product_id)
      and produto.legacy_bread_id is not null
    union all
    select 'product', produto.id::text, 1
    from public.products produto
    where lower(btrim(p_product_source)) = 'bread'
      and produto.legacy_bread_id = btrim(p_product_id)
  ) ident
  join (
    select distinct historico.price_tier_item_id, historico.product_source, historico.product_id
    from public.buck_price_history historico
  ) linha on linha.product_source = ident.fonte and linha.product_id = ident.pid
  cross join lateral private.buck_preco_na_data(linha.price_tier_item_id, v_item.record_date) preco
  where preco.unit_price is not null
    and preco.pricing_unit = private.romaneio_unidade_cobranca(v_new_name)
  order by ident.prioridade, (preco.unit_price > 0) desc, linha.price_tier_item_id
  limit 1;

  if coalesce(v_price_on_date, 0) <= 0 then
    raise exception using errcode = '22023',
      message = 'O produto não tinha preço na Tabela Buck em ' || to_char(v_item.record_date, 'DD/MM/YYYY')
        || '. Acerte a data do preço em “Trocar preço” antes de vincular.';
  end if;

  insert into public.romaneio_item_corrections (
    item_id,
    romaneio_id,
    old_product_id,
    old_product_source,
    old_product_name,
    old_unit_price,
    new_product_id,
    new_product_source,
    new_product_name,
    new_unit_price,
    corrected_by,
    corrected_by_name,
    reason
  ) values (
    v_item.id,
    v_item.romaneio_id,
    v_item.product_id,
    v_item.product_source,
    v_item.product_name,
    v_item.unit_price,
    btrim(p_product_id),
    lower(btrim(p_product_source)),
    v_new_name,
    v_new_price,
    (select auth.uid()),
    v_user_name,
    'Vinculo explicito de item avulso ao produto cadastrado antes da cobranca. Status do romaneio: ' || v_item.status || '.'
  );

  update public.romaneio_items
  set
    product_id = btrim(p_product_id),
    product_source = lower(btrim(p_product_source)),
    product_name = v_new_name,
    unit_price = v_new_price
  where id = v_item.id;

  return jsonb_build_object(
    'item_id', v_item.id,
    'product_id', btrim(p_product_id),
    'product_source', lower(btrim(p_product_source)),
    'product_name', v_new_name,
    'unit_price', v_new_price,
    'pricing_unit', v_expected_unit,
    'romaneio_status', v_item.status
  );
end;
$$;

revoke all on function public.correct_romaneio_extra_item(uuid, text, text) from public, anon;
grant execute on function public.correct_romaneio_extra_item(uuid, text, text) to authenticated, service_role;

