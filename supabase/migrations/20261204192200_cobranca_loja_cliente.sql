-- Cobranca por loja cliente, fase 1. JA permanece DESLIGADA em producao.
-- Partida: soma 20261016135709; lista/confirmacao/split/guard 20260914030000;
-- excesso/recibo 20260914085248; remendo request_id 20260919235223;
-- protecao de preco/previa 20261019160524 e 20261020151500.
-- Nao redefine as funcoes de Fechamento EX, romaneio ou CMV.
begin;

-- Concessao granular continua necessaria. Vendas nao opera dinheiro, mesmo
-- se receber uma concessao por engano. A funcao antiga mantem seu contrato.
create function private.current_user_can_loja_cliente(p_permission text)
returns boolean language sql stable security definer set search_path = '' as $fn$
  select private.current_user_can_receivables(p_permission) and exists (
    select 1 from public.app_profiles profile
    where profile.user_id = (select auth.uid()) and profile.active
      and profile.role in ('admin', 'financeiro')
  );
$fn$;
revoke all on function private.current_user_can_loja_cliente(text) from public, anon, authenticated, service_role;
grant execute on function private.current_user_can_loja_cliente(text) to authenticated;

insert into public.finance_categories (key, label, dre_tier, dre_group, nature, team, sort_order)
select 'loja_ja_cliente', 'Loja JA (cliente)', dre_tier, dre_group, nature, team, sort_order + 1
from public.finance_categories where key = 'buck_ex';

-- Codigo de destino em vez de escolher um UUID: preserva TODOS os destinos
-- EX ativos na conta historica, inclusive eventual cadastro legado duplicado.
create table public.lojas_cliente (
  id text primary key check (id ~ '^[a-z][a-z0-9_]*$'),
  destination_code text not null unique check (destination_code = upper(destination_code)),
  name text not null check (length(trim(name)) > 0),
  customer_id uuid references public.customers(id),
  finance_category_id uuid not null unique references public.finance_categories(id),
  origin text not null unique check (origin in ('romaneio_ex', 'romaneio_ja')),
  starts_on date,
  enabled boolean not null default false,
  check (not enabled or (starts_on is not null and customer_id is not null))
);
alter table public.lojas_cliente enable row level security;
alter table public.lojas_cliente force row level security;
revoke all on public.lojas_cliente from public, anon, authenticated, service_role;
grant select on public.lojas_cliente to authenticated;
create policy lojas_cliente_leitura on public.lojas_cliente for select to authenticated
using (private.current_user_can_loja_cliente('contas_receber.acessar'));

-- Em banco vazio o seed liga a EX depois de criar o cliente ficticio.
insert into public.lojas_cliente (id, destination_code, name, customer_id, finance_category_id, origin, starts_on, enabled)
select 'ex', 'EX', 'Buck (EX)', customer.id, category.id, 'romaneio_ex', date '2026-08-31', customer.id is not null
from public.finance_categories category
left join lateral (
  select c.id from public.customers c where lower(trim(c.name)) = 'buck' and c.active
  order by c.created_at nulls last, c.id limit 1
) customer on true
where category.key = 'buck_ex';
insert into public.lojas_cliente (id, destination_code, name, finance_category_id, origin)
select 'ja', 'JA', 'Loja JA (cliente)', id, 'romaneio_ja'
from public.finance_categories where key = 'loja_ja_cliente';

alter table public.receivables drop constraint receivables_origin_check;
alter table public.receivables add constraint receivables_origin_check
  check (origin in ('avulso', 'pedido_pj', 'romaneio_ex', 'romaneio_ja'));
alter table public.receivables drop constraint receivables_periodo_coerente;
alter table public.receivables add constraint receivables_periodo_coerente check (
  (period_start is null) = (period_end is null)
  and (period_start is null or period_end >= period_start)
  and (origin in ('romaneio_ex', 'romaneio_ja')) = (period_start is not null)
);
alter table public.receivables drop constraint receivables_periodo_sem_sobreposicao;
alter table public.receivables add constraint receivables_periodo_sem_sobreposicao
  exclude using gist (origin with =, daterange(period_start, period_end, '[]') with &&)
  where (origin in ('romaneio_ex', 'romaneio_ja') and status <> 'cancelada' and period_start is not null);
comment on column public.receivables.period_start is 'Primeiro dia faturado de uma loja cliente. A primeira semana pode ser parcial.';

create or replace function private.calcular_cobranca_loja_cliente_detalhada(p_destination_code text, p_de date, p_ate date)
returns table (
  product_source text,
  product_id text,
  produto text,
  unidade text,
  quantidade numeric,
  preco_unitario numeric,
  total numeric,
  problemas text[],
  itens jsonb
)
language sql
stable
security definer
set search_path = ''
as $fn$
  with destino as (
    select d.id from public.destinations d where upper(d.code) = p_destination_code and d.active
  ),
  itens as (
    select item.id,
           item.romaneio_id,
           romaneio.record_date,
           romaneio.status as romaneio_status,
           item.product_id,
           item.product_source,
           item.product_name,
           item.qty_sent,
           item.qty_accepted,
           private.romaneio_unidade_cobranca(item.product_name) as unidade,
           private.romaneio_unidade_explicita(item.product_name) as unidade_no_nome,
           greatest(coalesce(item.qty_sent, 0), 0) as enviado,
           greatest(coalesce(item.qty_accepted, item.qty_sent, 0), 0) as cobrado
    from public.romaneio_items item
    join public.romaneios romaneio on romaneio.id = item.romaneio_id
    where romaneio.destination_id in (select id from destino)
      and romaneio.status <> 'separado'
      and romaneio.record_date between p_de and p_ate
  ),
  identidades as (
    select item.id as item_id, item.product_source as fonte, item.product_id as pid, 0 as prioridade
    from itens item
    union all
    select item.id, 'bread', produto.legacy_bread_id, 1
    from itens item
    join public.products produto on produto.id::text = item.product_id
    where item.product_source = 'product' and produto.legacy_bread_id is not null
    union all
    select item.id, 'product', produto.id::text, 1
    from itens item
    join public.products produto on produto.legacy_bread_id = item.product_id
    where item.product_source = 'bread'
  ),
  -- Toda linha que ja foi da Buck: o gatilho so grava linha da Buck.
  linhas_buck as (
    select distinct historico.price_tier_item_id, historico.product_source, historico.product_id
    from public.buck_price_history historico
  ),
  precos_na_data as (
    select ident.item_id,
           ident.prioridade,
           linha.price_tier_item_id,
           trim_scale(preco.unit_price) as unit_price,
           preco.pricing_unit
    from identidades ident
    join itens item on item.id = ident.item_id
    join linhas_buck linha
      on linha.product_source = ident.fonte and linha.product_id = ident.pid
    cross join lateral private.buck_preco_na_data(linha.price_tier_item_id, item.record_date) preco
    where preco.unit_price is not null
  ),
  item_com_preco as (
    select item.*,
           (select p.unit_price
              from precos_na_data p
             where p.item_id = item.id
               and p.pricing_unit = item.unidade
             order by p.prioridade, (p.unit_price > 0) desc, p.price_tier_item_id
             limit 1) as preco,
           exists (select 1
                     from precos_na_data p
                    where p.item_id = item.id
                      and p.pricing_unit in ('un', 'kg')
                      and p.pricing_unit <> item.unidade
                      and p.unit_price > 0) as tem_preco_em_outra_unidade
    from itens item
  ),
  agrupado as (
    select item.product_source,
           item.product_id,
           max(item.product_name) as produto,
           item.unidade,
           item.preco as preco_unitario,
           min(item.record_date) as primeiro_dia,
           sum(item.cobrado) as quantidade,
           bool_or(item.preco is null or item.preco <= 0) as sem_preco,
           bool_or(item.tem_preco_em_outra_unidade and (item.preco is null or item.preco <= 0)) as unidade_errada_preco,
           bool_or(item.unidade_no_nome is not null and item.unidade_no_nome <> item.unidade) as unidade_errada_nome,
           bool_or(item.unidade = 'kg' and (item.enviado > 10 or item.cobrado > 10)) as peso_suspeito,
           jsonb_agg(jsonb_build_object(
             'romaneio_id', item.romaneio_id,
             'romaneio_item_id', item.id,
             'record_date', item.record_date,
             'romaneio_status', item.romaneio_status,
             'qty_sent', item.qty_sent,
             'qty_accepted', item.qty_accepted,
             'quantidade_usada', item.cobrado,
             'origem_quantidade', case when item.qty_accepted is null then 'enviado' else 'aceito' end
           ) order by item.record_date, item.id) as itens
    from item_com_preco item
    group by item.product_source, item.product_id, item.product_name, item.unidade, item.preco
  )
  select g.product_source,
         g.product_id,
         g.produto,
         g.unidade,
         g.quantidade,
         case when g.sem_preco then null else g.preco_unitario end,
         case when g.sem_preco or g.unidade_errada_preco or g.unidade_errada_nome or g.peso_suspeito
              then null
              else round(g.quantidade * g.preco_unitario, 2) end,
         array_remove(array[
           case when g.sem_preco and not g.unidade_errada_preco then 'missing_price' end,
           case when g.unidade_errada_nome or g.unidade_errada_preco then 'unit_mismatch' end,
           case when g.peso_suspeito then 'suspicious_quantity' end
         ], null),
         g.itens
  from agrupado g
  order by g.produto, g.unidade, g.primeiro_dia, g.preco_unitario nulls first;
$fn$;


create or replace function private.calcular_cobranca_buck_detalhada(p_de date, p_ate date)
returns table (
  product_source text,
  product_id text,
  produto text,
  unidade text,
  quantidade numeric,
  preco_unitario numeric,
  total numeric,
  problemas text[],
  itens jsonb
)
language sql stable security definer set search_path = '' as $fn$
  select * from private.calcular_cobranca_loja_cliente_detalhada('EX', p_de, p_ate);
$fn$;
create function private.loja_cliente_hash_composicao(p_loja_cliente_id text, p_detalhe jsonb)
returns text language sql immutable set search_path = '' as $fn$
  select md5(jsonb_build_object('loja_cliente', p_loja_cliente_id,
    'composicao', private.buck_hash_composicao(p_detalhe))::text);
$fn$;

create or replace function private.list_loja_cliente_weeks_to_bill(p_loja_cliente_id text)
returns table (
  period_start date,
  period_end date,
  romaneios integer,
  romaneios_sem_conferencia integer,
  linhas integer,
  amount numeric,
  problemas text[],
  lancamentos_diretos integer,
  composicao text
)
language sql
stable
security definer
set search_path = ''
as $$
  with loja as (select * from public.lojas_cliente where id = p_loja_cliente_id and enabled), semanas as (
    select greatest(serie::date, loja.starts_on) as de, (serie::date + 6) as ate
    from loja cross join lateral generate_series(
      date_trunc('week', loja.starts_on)::timestamp,
      (private.data_na_padaria() - 7)::timestamp,
      interval '7 day'
    ) serie
  ),
  romaneios_da_semana as (
    select semana.de,
           semana.ate,
           count(*)::int as romaneios,
           count(*) filter (where romaneio.status = 'enviado')::int as sem_conferencia
    from semanas semana
    join public.romaneios romaneio
      on romaneio.record_date between semana.de and semana.ate
     and romaneio.status <> 'separado'
    join public.destinations destino
      on destino.id = romaneio.destination_id
     and upper(destino.code) = (select destination_code from loja)
     and destino.active
    group by semana.de, semana.ate
  )
  select semana.de,
         semana.ate,
         semana.romaneios,
         semana.sem_conferencia,
         conta.linhas,
         conta.total,
         conta.problemas,
         diretos.quantidade,
         conta.composicao
  from romaneios_da_semana semana
  cross join lateral (
    select coalesce(jsonb_agg(to_jsonb(detalhe)), '[]'::jsonb) as detalhe
    from private.calcular_cobranca_loja_cliente_detalhada((select destination_code from loja), semana.de, semana.ate) detalhe
  ) retrato
  cross join lateral (
    select jsonb_array_length(retrato.detalhe) as linhas,
           coalesce(
             (select sum((linha.value ->> 'total')::numeric)
                from jsonb_array_elements(retrato.detalhe) linha),
             0
           )::numeric(12,2) as total,
           coalesce(
             (select array_agg(distinct problema.value order by problema.value)
                from jsonb_array_elements(retrato.detalhe) linha,
                     jsonb_array_elements_text(linha.value -> 'problemas') problema),
             array[]::text[]
           ) as problemas,
           private.loja_cliente_hash_composicao(p_loja_cliente_id, retrato.detalhe) as composicao
  ) conta
  cross join lateral (
    select count(*)::int as quantidade
    from public.finance_entries entrada
    join public.finance_categories categoria
      on categoria.id = entrada.category_id and categoria.id = (select finance_category_id from loja)
    where entrada.entry_type = 'lancamento'
      and entrada.source <> 'contas_receber'
      and entrada.reversed_at is null
      and entrada.created_at >= timestamptz '2026-09-10 00:00:00-03'
  ) diretos
  where private.current_user_can_receivables('contas_receber.acessar')
    and not exists (
      select 1 from public.receivables cobranca
      where cobranca.origin = (select origin from loja)
        and cobranca.status <> 'cancelada'
        and daterange(cobranca.period_start, cobranca.period_end, '[]')
            && daterange(semana.de, semana.ate, '[]')
    )
  order by semana.de;
$$;

create or replace function private.confirmar_semana_loja_cliente(
  p_loja_cliente_id text,
  p_legacy boolean,
  p_request_id uuid,
  p_de date,
  p_ate date,
  p_total_romaneios_conferencia numeric,
  p_composicao_conferencia text,
  p_ajustes jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loja public.lojas_cliente%rowtype;
  v_hash_legado text;
  v_origem_existente text;
  v_user_id uuid := (select auth.uid());
  v_receivable_id uuid;
  v_hash_existente text;
  v_hash text;
  v_ajustes_entrada jsonb := coalesce(p_ajustes, '[]'::jsonb);
  v_ajuste jsonb;
  v_ajustes jsonb := '[]'::jsonb;
  v_posicao integer := 0;
  v_tipo text;
  v_descricao text;
  v_produto text;
  v_quantidade numeric;
  v_unidade text;
  v_preco numeric;
  v_valor numeric;
  v_soma_ajustes numeric(12,2) := 0;
  v_detalhe jsonb;
  v_linhas integer;
  v_problemas text[];
  v_total_romaneios numeric(12,2);
  v_total numeric(12,2);
  v_sem_conferencia integer;
  v_customer record;
  v_category_id uuid;
begin
  perform private.lock_financial_request(p_request_id);
  if p_request_id is null then
    raise exception using errcode = '22023', message = 'Identificador da cobrança obrigatório.';
  end if;

  if not (case when p_legacy then private.current_user_can_receivables('contas_receber.lancar')
    else private.current_user_can_loja_cliente('contas_receber.lancar') end) then
    raise exception using errcode = '42501', message = 'Sem permissão para lançar cobranças.';
  end if;

  if p_de is null or p_ate is null then
    raise exception using errcode = '22023', message = 'Informe a semana da cobrança.';
  end if;

  select * into v_loja from public.lojas_cliente where id = p_loja_cliente_id;
  if not found or (p_legacy and v_loja.origin <> 'romaneio_ex') then
    raise exception using errcode = '22023', message = 'Loja cliente não cadastrada.';
  end if;

  -- Os ajustes sao normalizados antes de tudo: a repeticao do mesmo pedido so
  -- devolve a cobranca existente se o conteudo for o mesmo.
  if jsonb_typeof(v_ajustes_entrada) <> 'array' then
    raise exception using errcode = '22023', message = 'Ajustes em formato inválido.';
  end if;
  if jsonb_array_length(v_ajustes_entrada) > 20 then
    raise exception using errcode = '22023', message = 'No máximo 20 ajustes por semana.';
  end if;

  for v_ajuste in select elemento.value from jsonb_array_elements(v_ajustes_entrada) elemento loop
    v_posicao := v_posicao + 1;
    if jsonb_typeof(v_ajuste) <> 'object' then
      raise exception using errcode = '22023', message = 'Ajuste ' || v_posicao || ' em formato inválido.';
    end if;

    v_tipo := v_ajuste ->> 'kind';
    v_descricao := trim(coalesce(v_ajuste ->> 'description', ''));
    if v_tipo is null or v_tipo not in ('produto_sem_romaneio', 'preco_combinado', 'acerto') then
      raise exception using errcode = '22023', message = 'Ajuste ' || v_posicao || ': tipo inválido.';
    end if;
    if length(v_descricao) < 3 or length(v_descricao) > 200 then
      raise exception using errcode = '22023',
        message = 'Ajuste ' || v_posicao || ': descreva o motivo com 3 a 200 letras.';
    end if;

    if v_tipo = 'produto_sem_romaneio' then
      v_produto := trim(coalesce(v_ajuste ->> 'product_name', ''));
      v_unidade := v_ajuste ->> 'unit';
      begin
        v_quantidade := (v_ajuste ->> 'quantity')::numeric;
        v_preco := (v_ajuste ->> 'unit_price')::numeric;
      exception when others then
        raise exception using errcode = '22023',
          message = 'Ajuste ' || v_posicao || ': quantidade ou preço inválido.';
      end;
      if length(v_produto) < 2 or length(v_produto) > 120 then
        raise exception using errcode = '22023',
          message = 'Ajuste ' || v_posicao || ': informe o produto que saiu sem romaneio.';
      end if;
      if v_quantidade is null or v_quantidade <= 0 or v_quantidade > 10000 then
        raise exception using errcode = '22023',
          message = 'Ajuste ' || v_posicao || ': quantidade precisa ser maior que zero.';
      end if;
      if v_unidade is null or v_unidade not in ('un', 'kg') then
        raise exception using errcode = '22023',
          message = 'Ajuste ' || v_posicao || ': unidade precisa ser un ou kg.';
      end if;
      if v_preco is null or v_preco <= 0 or v_preco > 10000 then
        raise exception using errcode = '22023',
          message = 'Ajuste ' || v_posicao || ': preço precisa ser maior que zero.';
      end if;
      v_valor := round(v_quantidade * v_preco, 2);
      if v_valor <= 0 or v_valor > 5000 then
        raise exception using errcode = '22023',
          message = 'Ajuste ' || v_posicao || ': cada ajuste vai até R$ 5.000,00.';
      end if;
    else
      v_produto := null;
      v_quantidade := null;
      v_unidade := null;
      v_preco := null;
      begin
        v_valor := round((v_ajuste ->> 'amount')::numeric, 2);
      exception when others then
        raise exception using errcode = '22023', message = 'Ajuste ' || v_posicao || ': valor inválido.';
      end;
      if v_valor is null or v_valor = 0 or abs(v_valor) > 5000 then
        raise exception using errcode = '22023',
          message = 'Ajuste ' || v_posicao || ': informe um valor diferente de zero, até R$ 5.000,00 para mais ou para menos.';
      end if;
    end if;

    v_soma_ajustes := v_soma_ajustes + v_valor;
    v_ajustes := v_ajustes || jsonb_build_array(jsonb_build_object(
      'position', v_posicao,
      'kind', v_tipo,
      'description', v_descricao,
      'product_name', v_produto,
      'quantity', v_quantidade,
      'unit', v_unidade,
      'unit_price', v_preco,
      'amount', v_valor
    ));
  end loop;

  v_hash_legado := md5(jsonb_build_object('de', p_de, 'ate', p_ate, 'ajustes', v_ajustes)::text);
  v_hash := md5(jsonb_build_object('loja_cliente', v_loja.id, 'de', p_de, 'ate', p_ate, 'ajustes', v_ajustes)::text);

  -- Trava por pedido: duas chamadas com o mesmo identificador esperam uma pela
  -- outra, e a segunda encontra a cobranca pronta em vez de bater na unicidade
  -- (achado 9 da auditoria do modulo).
  perform pg_advisory_xact_lock(hashtextextended('cobranca-buck-pedido:' || p_request_id::text, 0));

  select existente.id, existente.origin,
         (select evento.details ->> 'payload_hash'
            from public.receivable_events evento
           where evento.receivable_id = existente.id
             and evento.event_type = 'lancada'
           order by evento.created_at
           limit 1)
    into v_receivable_id, v_origem_existente, v_hash_existente
  from public.receivables existente
  where existente.request_id = p_request_id;

  if v_receivable_id is not null then
    if v_origem_existente is distinct from v_loja.origin
       or (v_hash_existente is distinct from v_hash
         and not (p_legacy and v_loja.id = 'ex' and v_hash_existente is not distinct from v_hash_legado)) then
      raise exception using errcode = '22023',
        message = case when p_legacy then 'Este pedido de cobrança já foi usado com outra semana ou outros ajustes. Atualize a tela e confira as cobranças da Buck.' else replace(replace('Este pedido de cobrança já foi usado com outra semana ou outros ajustes. Atualize a tela e confira as cobranças da Buck.', 'da Buck', 'de ' || v_loja.name), 'da EX', 'de ' || v_loja.name) end;
    end if;
    return v_receivable_id;
  end if;

  if not v_loja.enabled then
    raise exception using errcode = '22023', message = 'Loja cliente desligada ou não cadastrada.';
  end if;
  if p_ate <> date_trunc('week', p_de)::date + 6
     or (extract(isodow from p_de) <> 1 and p_de <> v_loja.starts_on) then
    raise exception using errcode = '22023', message = case when p_legacy then 'A cobrança da Buck vai de segunda a domingo.' else replace(replace('A cobrança da Buck vai de segunda a domingo.', 'da Buck', 'de ' || v_loja.name), 'da EX', 'de ' || v_loja.name) end;
  end if;
  if p_de < v_loja.starts_on then
    raise exception using errcode = '22023',
      message = case when p_legacy then 'Semanas anteriores a 31/08/2026 já foram lançadas no livro-caixa e não entram aqui.'
        else 'O período começa antes da data de início desta loja cliente.' end;
  end if;
  if p_ate >= private.data_na_padaria() then
    raise exception using errcode = '22023', message = 'A semana ainda não terminou. Cobre depois do domingo.';
  end if;

  -- Trava por semana: dois identificadores diferentes para a mesma semana nao
  -- geram duas cobrancas nem esbarram na trava de periodo com erro cru.
  perform private.buck_travar_semanas(p_de, p_ate);
  -- Tambem cobre 31/08, antes da janela de troca. JA parcial usa a segunda.
  perform pg_advisory_xact_lock(hashtextextended('cobranca-buck-semana:' || date_trunc('week', p_de)::date::text, 0));

  if exists (
    select 1 from public.receivables cobranca
    where cobranca.origin = v_loja.origin
      and cobranca.status <> 'cancelada'
      and daterange(cobranca.period_start, cobranca.period_end, '[]') && daterange(p_de, p_ate, '[]')
  ) then
    raise exception using errcode = '22023',
      message = case when p_legacy then 'Esta semana já tem cobrança da Buck. Confira a lista de cobranças.' else replace(replace('Esta semana já tem cobrança da Buck. Confira a lista de cobranças.', 'da Buck', 'de ' || v_loja.name), 'da EX', 'de ' || v_loja.name) end;
  end if;

  -- Uma leitura so da conta: linhas gravadas, total e travas saem do mesmo
  -- retrato, sem janela para um romaneio mudar entre uma consulta e outra.
  select coalesce(jsonb_agg(to_jsonb(detalhe) order by detalhe.produto, detalhe.unidade), '[]'::jsonb)
    into v_detalhe
  from private.calcular_cobranca_loja_cliente_detalhada(v_loja.destination_code, p_de, p_ate) detalhe;

  v_linhas := jsonb_array_length(v_detalhe);
  if v_linhas = 0 then
    raise exception using errcode = '22023', message = case when p_legacy then 'Nenhum romaneio da EX nesta semana.' else replace(replace('Nenhum romaneio da EX nesta semana.', 'da Buck', 'de ' || v_loja.name), 'da EX', 'de ' || v_loja.name) end;
  end if;

  select coalesce(array_agg(distinct problema.value), array[]::text[])
    into v_problemas
  from jsonb_array_elements(v_detalhe) linha,
       jsonb_array_elements_text(linha.value -> 'problemas') problema;

  if 'missing_price' = any(v_problemas) then
    raise exception using errcode = '22023',
      message = 'Há produto sem preço na tabela BUCK nesta semana. Cadastre o preço antes de cobrar.';
  end if;
  if 'unit_mismatch' = any(v_problemas) then
    raise exception using errcode = '22023',
      message = 'Há produto com unidade incompatível entre o nome e a tabela BUCK. Corrija antes de cobrar.';
  end if;
  if 'suspicious_quantity' = any(v_problemas) then
    raise exception using errcode = '22023',
      message = 'Há quantidade suspeita por peso nesta semana (acima de 10 kg num romaneio). Confira o lançamento antes de cobrar.';
  end if;

  select coalesce(sum((linha.value ->> 'total')::numeric), 0)
    into v_total_romaneios
  from jsonb_array_elements(v_detalhe) linha;

  if v_total_romaneios <= 0 then
    raise exception using errcode = '22023', message = 'Os romaneios desta semana fecharam em zero. Não há o que cobrar.';
  end if;

  if p_total_romaneios_conferencia is null
     or round(p_total_romaneios_conferencia, 2) <> v_total_romaneios then
    raise exception using errcode = '22023',
      message = 'A tela mostrou ' || coalesce(to_char(round(p_total_romaneios_conferencia, 2), 'FM999999990.00'), 'nenhum valor')
        || ' nos romaneios e o banco calculou ' || to_char(v_total_romaneios, 'FM999999990.00')
        || '. Nada foi cobrado. Atualize a tela e confira a semana.';
  end if;

  -- O CASE fica entre parenteses: sem eles o PL/pgSQL corta a condicao do IF
  -- no primeiro THEN, que e o do CASE.
  if p_composicao_conferencia is null
     or p_composicao_conferencia <> (case when p_legacy then private.buck_hash_composicao(v_detalhe)
       else private.loja_cliente_hash_composicao(v_loja.id, v_detalhe) end) then
    raise exception using errcode = '22023',
      message = 'Os romaneios desta semana mudaram depois que a tela abriu. Nada foi cobrado. Atualize a tela e confira de novo.';
  end if;

  v_total := v_total_romaneios + v_soma_ajustes;
  if v_total <= 0 then
    raise exception using errcode = '22023',
      message = 'Com os ajustes, a cobrança ficaria em zero ou negativa. Confira os valores.';
  end if;
  if v_total > 1000000 then
    raise exception using errcode = '22023', message = 'Valor acima do limite permitido. Confira o que foi digitado.';
  end if;

  select count(distinct item.value ->> 'romaneio_id')::int
    into v_sem_conferencia
  from jsonb_array_elements(v_detalhe) linha,
       jsonb_array_elements(linha.value -> 'itens') item
  where item.value ->> 'romaneio_status' = 'enviado';

  select customer.id, customer.payment_term_days
    into v_customer
  from public.customers customer
  where customer.id = v_loja.customer_id and customer.active
  order by customer.created_at nulls last, customer.id
  limit 1;
  if v_customer.id is null then
    raise exception using errcode = 'P0002', message = case when p_legacy then 'Cliente Buck não encontrado no cadastro.' else 'Cliente de ' || v_loja.name || ' não encontrado no cadastro.' end;
  end if;
  if v_customer.payment_term_days is null then
    raise exception using errcode = '22023',
      message = case when p_legacy then 'A Buck ainda não tem prazo de pagamento cadastrado. Defina o prazo na tela de Clientes antes de cobrar.' else 'O cliente de ' || v_loja.name || ' ainda não tem prazo de pagamento cadastrado. Defina o prazo na tela de Clientes antes de cobrar.' end;
  end if;

  select category.id into v_category_id
  from public.finance_categories category
  where category.id = v_loja.finance_category_id and category.active;
  if v_category_id is null then
    raise exception using errcode = 'P0002', message = case when p_legacy then 'Categoria de receita da Buck não encontrada.' else replace(replace('Categoria de receita da Buck não encontrada.', 'da Buck', 'de ' || v_loja.name), 'da EX', 'de ' || v_loja.name) end;
  end if;

  -- Faturamento no ultimo dia da semana: a receita pesa no mes em que a semana
  -- fecha (decisao 10). A cobranca nasce inteira (decisao 13).
  v_receivable_id := private.emitir_cobrancas(
    p_request_id, v_customer.id, v_loja.origin, null, v_category_id,
    case when p_legacy then 'Buck' else v_loja.name end || ' · semana de ' || to_char(p_de, 'DD/MM') || ' a ' || to_char(p_ate, 'DD/MM/YYYY'),
    p_ate, v_total, v_customer.payment_term_days, 1, v_user_id, p_de, p_ate,
    jsonb_build_object(
      'fluxo', 'semana_a_conferir',
      'loja_cliente_id', v_loja.id,
      'period_start', p_de,
      'period_end', p_ate,
      'linhas', v_linhas,
      'total_romaneios', v_total_romaneios,
      'total_ajustes', v_soma_ajustes,
      'ajustes', jsonb_array_length(v_ajustes),
      'romaneios_sem_conferencia', v_sem_conferencia,
      'payload_hash', v_hash
    )
  );

  insert into public.receivable_romaneio_lines (
    receivable_id, product_source, product_id, product_name, unidade,
    quantidade, preco_unitario, total, itens
  )
  select v_receivable_id,
         linha.value ->> 'product_source',
         linha.value ->> 'product_id',
         linha.value ->> 'produto',
         linha.value ->> 'unidade',
         (linha.value ->> 'quantidade')::numeric,
         (linha.value ->> 'preco_unitario')::numeric,
         (linha.value ->> 'total')::numeric,
         linha.value -> 'itens'
  from jsonb_array_elements(v_detalhe) linha;

  insert into public.receivable_adjustments (
    receivable_id, position, kind, description, product_name, quantity, unit, unit_price, amount, created_by
  )
  select v_receivable_id,
         (ajuste.value ->> 'position')::smallint,
         ajuste.value ->> 'kind',
         ajuste.value ->> 'description',
         ajuste.value ->> 'product_name',
         (ajuste.value ->> 'quantity')::numeric,
         ajuste.value ->> 'unit',
         (ajuste.value ->> 'unit_price')::numeric,
         (ajuste.value ->> 'amount')::numeric,
         v_user_id
  from jsonb_array_elements(v_ajustes) ajuste;

  -- O valor cobrado e a soma do que ficou gravado, conferido aqui mesmo.
  if (select coalesce(sum(linha.total), 0) from public.receivable_romaneio_lines linha
       where linha.receivable_id = v_receivable_id)
     + (select coalesce(sum(ajuste.amount), 0) from public.receivable_adjustments ajuste
         where ajuste.receivable_id = v_receivable_id)
     <> (select cobranca.amount from public.receivables cobranca where cobranca.id = v_receivable_id) then
    raise exception using errcode = 'XX000',
      message = 'A soma das linhas não bate com o valor da cobrança. Nada foi cobrado.';
  end if;

  return v_receivable_id;
exception
  when exclusion_violation then
    raise exception using errcode = '22023',
      message = case when p_legacy then 'Esta semana encosta em outra cobrança da Buck já feita. Confira as cobranças antes de gerar.' else replace(replace('Esta semana encosta em outra cobrança da Buck já feita. Confira as cobranças antes de gerar.', 'da Buck', 'de ' || v_loja.name), 'da EX', 'de ' || v_loja.name) end;
end;
$$;

create or replace function private.guard_receita_buck_no_livro()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if new.entry_type = 'estorno' or new.source = 'contas_receber' then
    return new;
  end if;

  -- Atualizacao que nao mexe em categoria, origem nem tipo (por exemplo, marcar
  -- o original como estornado) nao e lancamento novo de receita.
  if tg_op = 'UPDATE'
     and new.category_id is not distinct from old.category_id
     and new.source is not distinct from old.source
     and new.entry_type is not distinct from old.entry_type then
    return new;
  end if;

  if exists (
    select 1 from public.finance_categories category
    where category.id = new.category_id and category.key in ('buck_ex', 'loja_ja_cliente')
  ) then
    raise exception using errcode = '22023',
      message = case when exists (select 1 from public.finance_categories where id = new.category_id and key = 'buck_ex')
        then 'A receita da Buck entra pelo Contas a receber: registre o recebimento na cobrança da semana, não direto no livro-caixa.'
        else 'A receita da loja cliente entra pelo Contas a receber: registre o recebimento na cobrança da semana, não direto no livro-caixa.' end;
  end if;

  return new;
end;
$fn$;

create or replace function public.split_receivable(
  p_request_id uuid,
  p_receivable_id uuid,
  p_parcelas integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_prazo integer;
  v_base numeric(12,2);
  v_resto numeric(12,2);
  v_valor numeric(12,2);
  v_vencimento date;
  v_descricao_base text;
  v_user_id uuid := (select auth.uid());
  i integer;
begin
  perform private.lock_financial_request(p_request_id);
  if p_request_id is null then
    raise exception using errcode = '22023', message = 'Identificador da divisão obrigatório.';
  end if;

  if not private.current_user_can_receivables('contas_receber.lancar') then
    raise exception using errcode = '42501', message = 'Sem permissão para dividir cobranças.';
  end if;

  if p_parcelas is null or p_parcelas < 2 or p_parcelas > 12 then
    raise exception using errcode = '22023', message = 'Divida em 2 a 12 parcelas.';
  end if;

  select cobranca.* into v_row
  from public.receivables cobranca
  where cobranca.id = p_receivable_id
  for update;
  if v_row.id is null then
    raise exception using errcode = 'P0002', message = 'Cobrança não encontrada.';
  end if;

  if v_row.origin in ('romaneio_ex', 'romaneio_ja') then
    raise exception using errcode = '22023',
      message = case when v_row.origin = 'romaneio_ex'
        then 'A cobrança da Buck não é dividida em parcelas: registre cada pagamento como um recebimento.'
        else 'A cobrança da loja cliente não é dividida em parcelas: registre cada pagamento como um recebimento.' end;
  end if;

  if exists (
    select 1 from public.receivable_events evento
    where evento.receivable_id = p_receivable_id
      and evento.event_type = 'dividida'
      and evento.details ->> 'request_id' = p_request_id::text
  ) then
    return;
  end if;

  if private.receivable_recebido(p_receivable_id) > 0 then
    raise exception using errcode = '22023',
      message = 'Esta cobrança já recebeu dinheiro. Estorne os recebimentos antes de dividir.';
  end if;
  if v_row.installment_count > 1 then
    raise exception using errcode = '22023',
      message = 'Esta cobrança já é uma parcela. Divida a cobrança inteira, não um pedaço dela.';
  end if;
  if v_row.status <> 'aberta' then
    raise exception using errcode = '22023',
      message = 'Só uma cobrança em aberto pode ser dividida.';
  end if;

  v_prazo := v_row.due_date - v_row.invoice_date;
  if v_prazo < p_parcelas then
    raise exception using errcode = '22023',
      message = 'O prazo de ' || v_prazo || ' dia(s) desta cobrança é curto demais para dividir em '
        || p_parcelas || ' vezes.';
  end if;
  if v_row.amount < p_parcelas * 0.01 then
    raise exception using errcode = '22023', message = 'Valor pequeno demais para dividir.';
  end if;

  v_descricao_base := v_row.description;
  v_base := trunc(v_row.amount / p_parcelas, 2);
  v_resto := round(v_row.amount - (v_base * p_parcelas), 2);

  for i in 1 .. p_parcelas loop
    v_valor := v_base + case when i = 1 then v_resto else 0 end;
    v_vencimento := v_row.invoice_date + private.vencimento_da_parcela(v_prazo, i, p_parcelas);

    if i = 1 then
      update public.receivables
      set amount = v_valor,
          due_date = v_vencimento,
          original_due_date = v_vencimento,
          installment_number = 1,
          installment_count = p_parcelas,
          description = v_descricao_base || ' · parcela 1/' || p_parcelas
      where id = p_receivable_id;
    else
      insert into public.receivables (
        request_id, customer_id, origin, origin_ref, finance_category_id, description,
        invoice_date, original_due_date, due_date, amount,
        installment_number, installment_count, period_start, period_end, created_by
      )
      values (
        gen_random_uuid(), v_row.customer_id, v_row.origin, v_row.origin_ref,
        v_row.finance_category_id, v_descricao_base || ' · parcela ' || i || '/' || p_parcelas,
        v_row.invoice_date, v_vencimento, v_vencimento, v_valor,
        i, p_parcelas, v_row.period_start, v_row.period_end, v_user_id
      );
    end if;
  end loop;

  insert into public.receivable_events (receivable_id, event_type, details, created_by)
  values (
    p_receivable_id, 'dividida',
    jsonb_build_object(
      'request_id', p_request_id,
      'parcelas', p_parcelas,
      'valor_original', v_row.amount,
      'vencimento_original', v_row.due_date
    ),
    v_user_id
  );
end;
$$;

create or replace function private.receivable_excess_rule(p_receivable_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cobranca record;
  v_maior_cobrado numeric(12,2);
  v_ativo numeric(12,2);
  v_ja_usado numeric(12,2);
begin
  select cobranca.id, cobranca.origin, cobranca.origin_ref into v_cobranca
  from public.receivables cobranca
  where cobranca.id = p_receivable_id;
  if v_cobranca.id is null then
    return null;
  end if;

  if v_cobranca.origin in ('romaneio_ex', 'romaneio_ja') then
    return jsonb_build_object('modo', 'recusa_buck', 'sobra_do_pedido', 0);
  end if;
  if v_cobranca.origin <> 'pedido_pj' or v_cobranca.origin_ref is null then
    return jsonb_build_object('modo', 'juros', 'sobra_do_pedido', 0);
  end if;

  select greatest(
    coalesce((
      select case when evento.details->>'de' ~ '^[0-9]+(\.[0-9]+)?$'
                  then (evento.details->>'de')::numeric end
      from public.receivable_events evento
      join public.receivables parcela on parcela.id = evento.receivable_id
      where parcela.origin = 'pedido_pj'
        and parcela.origin_ref = v_cobranca.origin_ref
        and evento.event_type = 'valor_corrigido_pj'
      order by evento.created_at, evento.id
      limit 1
    ), 0),
    -- A liberação sem pagamento cancela todas as parcelas no mesmo instante:
    -- somadas por instante, são a emissão inteira que o cliente pode ter.
    coalesce((
      select max(emissao.total)
      from (
        select sum(parcela.amount) as total
        from public.receivables parcela
        where parcela.origin = 'pedido_pj'
          and parcela.origin_ref = v_cobranca.origin_ref
          and parcela.status = 'cancelada'
          -- Versões anteriores da liberação gravavam o mesmo texto com acento.
          and parcela.cancel_reason like 'Substitu_da ap_s nova confer_ncia%'
        group by parcela.cancelled_at
      ) emissao
    ), 0)
  ) into v_maior_cobrado;

  select coalesce(sum(parcela.amount), 0),
         coalesce(sum(greatest(private.receivable_recebido(parcela.id) - parcela.amount, 0)), 0)
    into v_ativo, v_ja_usado
  from public.receivables parcela
  where parcela.origin = 'pedido_pj'
    and parcela.origin_ref = v_cobranca.origin_ref
    and parcela.status <> 'cancelada';

  return jsonb_build_object(
    'modo', 'juros',
    'sobra_do_pedido', greatest(v_maior_cobrado - v_ativo - v_ja_usado, 0)
  );
end;
$$;

create or replace function public.record_receivable_receipt(
  p_request_id uuid,
  p_receivable_id uuid,
  p_received_date date,
  p_amount numeric,
  p_method text,
  p_account_key text,
  p_excess_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_receipt_id uuid;
  v_cobranca record;
  v_account record;
  v_amount numeric(12,2);
  v_recebido numeric(12,2);
  v_falta numeric(12,2);
  v_principal numeric(12,2);
  v_juros numeric(12,2) := 0;
  v_sobra_pedido numeric(12,2);
  v_motivo text := nullif(btrim(coalesce(p_excess_reason, ''), E' \t\r\n'), '');
  v_user_id uuid := (select auth.uid());
begin
  perform private.lock_financial_request(p_request_id);
  if p_request_id is null then
    raise exception using errcode = '22023', message = 'Identificador do recebimento obrigatório.';
  end if;

  if not private.current_user_can_receivables('contas_receber.baixar') then
    raise exception using errcode = '42501', message = 'Sem permissão para registrar recebimentos.';
  end if;

  -- Idempotência: repetir a mesma requisição devolve o mesmo pedaço.
  select recibo.id into v_receipt_id
  from public.receivable_receipts recibo
  where recibo.request_id = p_request_id;
  if v_receipt_id is not null then
    return v_receipt_id;
  end if;

  select cobranca.* into v_cobranca
  from public.receivables cobranca
  where cobranca.id = p_receivable_id
  for update;
  if v_cobranca.id is null then
    raise exception using errcode = 'P0002', message = 'Cobrança não encontrada.';
  end if;
  if v_cobranca.status = 'cancelada' then
    raise exception using errcode = '22023', message = 'Cobrança cancelada não recebe pagamento.';
  end if;

  v_recebido := private.receivable_recebido(p_receivable_id);
  if v_recebido >= v_cobranca.amount then
    raise exception using errcode = '22023',
      message = 'Esta cobrança já está quitada. Estorne um recebimento antes de registrar outro.';
  end if;

  if p_received_date is null then
    raise exception using errcode = '22023', message = 'Informe a data em que o dinheiro entrou.';
  end if;
  if p_received_date > private.data_na_padaria() then
    raise exception using errcode = '22023', message = 'A data do recebimento não pode ser no futuro.';
  end if;
  if p_received_date < v_cobranca.invoice_date then
    raise exception using errcode = '22023', message = 'O recebimento não pode ser anterior ao faturamento.';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception using errcode = '22023', message = 'Informe o valor recebido.';
  end if;
  v_amount := round(p_amount, 2);
  if v_amount > 1000000 then
    raise exception using errcode = '22023', message = 'Valor acima do limite permitido. Confira o que foi digitado.';
  end if;

  v_falta := v_cobranca.amount - v_recebido;

  if v_cobranca.origin in ('romaneio_ex', 'romaneio_ja') and v_amount > v_falta then
    raise exception using errcode = '22023',
      message = case when v_cobranca.origin = 'romaneio_ex' then 'Esta cobrança da Buck tem R$ ' else 'Esta cobrança da loja cliente tem R$ ' end
        || replace(to_char(v_falta, 'FM999999990.00'), '.', ',')
        || ' em aberto. Registre no máximo esse valor; o que passar pertence a outra semana.';
  end if;

  if v_amount > v_falta then
    -- Da sobra, a parte que é diferença da conferência do pedido fica no
    -- pedido, como antes; só o que passar dela vira juros. A regra só é lida
    -- quando existe sobra.
    v_sobra_pedido := coalesce((private.receivable_excess_rule(p_receivable_id)->>'sobra_do_pedido')::numeric, 0);
    v_principal := v_falta + least(v_amount - v_falta, v_sobra_pedido);
    v_juros := v_amount - v_principal;
  else
    v_principal := v_amount;
  end if;

  if v_juros > 0 then
    -- Até o dia do vencimento o banco não cobra juros: valor a mais aqui quase
    -- sempre é digitação. Não impede, mas exige o porquê.
    if p_received_date <= v_cobranca.due_date and v_motivo is null then
      raise exception using errcode = '22023',
        message = 'O pagamento não está atrasado e passou R$ '
          || replace(to_char(v_juros, 'FM999999990.00'), '.', ',')
          || ' do que falta. Confira o valor ou informe a justificativa.';
    end if;
  else
    -- Sem juros não há o que justificar.
    v_motivo := null;
  end if;

  if v_motivo is not null and length(v_motivo) < 3 then
    raise exception using errcode = '22023', message = 'Escreva a justificativa com pelo menos 3 letras.';
  end if;
  if v_motivo is not null and length(v_motivo) > 300 then
    raise exception using errcode = '22023', message = 'A justificativa passou de 300 caracteres. Resuma o motivo.';
  end if;

  if p_method is null or p_method not in ('dinheiro', 'pix', 'transferencia', 'boleto', 'cartao', 'outro') then
    raise exception using errcode = '22023', message = 'Forma de recebimento inválida.';
  end if;

  select account.* into v_account
  from public.finance_accounts account
  where account.key = p_account_key and account.active;
  if v_account.id is null then
    raise exception using errcode = '22023', message = 'Escolha a conta em que o dinheiro entrou.';
  end if;
  if v_account.kind = 'cartao_credito' then
    raise exception using errcode = '22023', message = 'Cartão de crédito é conta de pagamento, não de recebimento.';
  end if;

  -- `created_at` com o relógio real, e não o início da transação: é ele que
  -- ordena os pedaços na trava do estorno, e dois pedaços gravados na mesma
  -- transação empatariam com `now()`.
  insert into public.receivable_receipts (
    request_id, receivable_id, received_date, amount, interest_amount, excess_reason,
    method, account_id, created_by, created_at
  )
  values (
    p_request_id, p_receivable_id, p_received_date, v_principal, v_juros, v_motivo,
    p_method, v_account.id, v_user_id, clock_timestamp()
  )
  returning id into v_receipt_id;

  insert into public.receivable_events (receivable_id, event_type, details, created_by)
  values (
    p_receivable_id, 'baixada',
    jsonb_build_object(
      'request_id', p_request_id,
      'receipt_id', v_receipt_id,
      'received_date', p_received_date,
      'amount', v_principal,
      'interest_amount', v_juros,
      'cash_amount', v_amount,
      'excess_reason', v_motivo,
      'method', p_method,
      'account_key', p_account_key,
      'recebido_antes', v_recebido
    ),
    v_user_id
  );

  -- O livro é alimentado na mesma transação: ou as duas coisas acontecem, ou
  -- nenhuma.
  perform private.lancar_recibo_no_livro(v_receipt_id, v_user_id);
  perform private.atualizar_situacao_receivable(p_receivable_id);

  return v_receipt_id;
end;
$$;

create or replace function private.buck_troca_data_minima(p_item_id uuid)
returns table (data_minima date, motivo text)
language sql
stable
security definer
set search_path = ''
as $fn$
  with linha as (
    select item.product_source, item.product_id
    from public.price_tier_items item
    where item.id = p_item_id
  ),
  identidades as (
    select ident.fonte, ident.pid
    from linha
    cross join lateral private.buck_identidades(linha.product_source, linha.product_id) ident
  ),
  cobrada as (
    select max(cobranca.period_end) as fim
    from public.receivables cobranca
    join public.lojas_cliente loja on loja.origin = cobranca.origin
    where cobranca.status <> 'cancelada'
      and (
        exists (
          select 1
          from public.receivable_romaneio_lines foto
          join identidades ident
            on ident.fonte = foto.product_source and ident.pid = foto.product_id
          where foto.receivable_id = cobranca.id
        )
        or exists (
          select 1
          from public.romaneio_items item
          join public.romaneios romaneio on romaneio.id = item.romaneio_id
          join public.destinations destino on destino.id = romaneio.destination_id
          join identidades ident
            on ident.fonte = item.product_source and ident.pid = item.product_id
          where upper(destino.code) = loja.destination_code
            and romaneio.status <> 'separado'
            and romaneio.record_date between cobranca.period_start and cobranca.period_end
        )
      )
  ),
  inicio_da_linha as (
    select min(historico.valid_from) as inicio
    from public.buck_price_history historico
    where historico.price_tier_item_id = p_item_id
  ),
  candidatos as (
    select private.buck_troca_primeiro_dia() as dia, 'acerto_fora'::text as motivo, 3 as ordem
    union all
    select cobrada.fim + 1, 'semana_cobrada', 1 from cobrada where cobrada.fim is not null
    union all
    select inicio_da_linha.inicio, 'outra_linha', 2 from inicio_da_linha where inicio_da_linha.inicio is not null
  )
  select candidato.dia, candidato.motivo
  from candidatos candidato
  order by candidato.dia desc, candidato.ordem
  limit 1;
$fn$;

create or replace function private.buck_resumo_do_pao(p_item_id uuid, p_segundas date[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  with linha as (
    select item.product_source, item.product_id
    from public.price_tier_items item
    where item.id = p_item_id
  ),
  identidades as (
    select ident.fonte, ident.pid
    from linha
    cross join lateral private.buck_identidades(linha.product_source, linha.product_id) ident
  )
  select coalesce(jsonb_object_agg(semana.de::text, jsonb_build_object(
           'quantidade', semana.quantidade,
           'unidade', semana.unidade,
           'total', semana.total,
           'problema', semana.problema
         )), '{}'::jsonb)
  from (
    select segunda as de,
           coalesce(sum(conta.quantidade), 0) as quantidade,
           max(conta.unidade) as unidade,
           coalesce(sum(conta.total), 0) as total,
           coalesce(bool_or(conta.total is null or cardinality(conta.problemas) > 0), false) as problema
    from unnest(p_segundas) segunda
    left join lateral (
      select detalhe.*
      from public.lojas_cliente loja
      cross join lateral private.calcular_cobranca_loja_cliente_detalhada(loja.destination_code,
        greatest(segunda, loja.starts_on), segunda + 6) detalhe
      where loja.enabled and exists (
        select 1 from identidades ident
        where ident.fonte = detalhe.product_source and ident.pid = detalhe.product_id
      )
    ) conta on true
    group by segunda
  ) semana;
$fn$;

create or replace function private.buck_retrato_da_conta(p_item_id uuid, p_de date, p_ate date)
returns text
language sql
stable
security definer
set search_path = ''
as $fn$
  with linha as (
    select item.product_source, item.product_id
    from public.price_tier_items item
    where item.id = p_item_id
  ),
  identidades as (
    select ident.fonte, ident.pid
    from linha
    cross join lateral private.buck_identidades(linha.product_source, linha.product_id) ident
  )
  select md5(concat_ws('|',
    (select string_agg(loja.id || '/' || loja.xmin::text, ',' order by loja.id) from public.lojas_cliente loja),
    coalesce((select string_agg(ident.fonte || ':' || ident.pid, ',' order by ident.fonte, ident.pid)
                from identidades ident), ''),
    coalesce((select string_agg(produto.id::text || '/' || produto.xmin::text, ',' order by produto.id)
                from public.products produto
               where exists (
                 select 1 from identidades ident
                 where (ident.fonte = 'product' and ident.pid = produto.id::text)
                    or (ident.fonte = 'bread' and ident.pid = produto.legacy_bread_id))), ''),
    coalesce((select string_agg(destino.id::text || '/' || destino.xmin::text, ',' order by destino.id)
                from public.destinations destino
               where exists (select 1 from public.lojas_cliente loja where loja.destination_code = upper(destino.code))), ''),
    coalesce((select string_agg(item.id::text || '/' || item.xmin::text || '/' || romaneio.xmin::text, ',' order by item.id)
                from public.romaneio_items item
                join public.romaneios romaneio on romaneio.id = item.romaneio_id
                join identidades ident
                  on ident.fonte = item.product_source and ident.pid = item.product_id
               where romaneio.record_date between p_de and p_ate), ''),
    coalesce((select count(*)::text || ':' || coalesce(max(historico.seq)::text, '')
                from public.buck_price_history historico
                join identidades ident
                  on ident.fonte = historico.product_source and ident.pid = historico.product_id), '')
  ));
$fn$;

create or replace function public.previa_troca_preco_buck(
  p_item_id uuid,
  p_preco numeric default null,
  p_unidade text default null,
  p_vale_a_partir date default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_buck uuid := private.buck_tier_id();
  v_hoje date := private.data_na_padaria();
  v_linha public.price_tier_items%rowtype;
  v_atual public.buck_price_history%rowtype;
  v_minima date;
  v_motivo_minima text;
  v_unidade text;
  v_problema text;
  v_deixam jsonb := '[]'::jsonb;
  v_segundas date[];
  v_antes jsonb;
  v_depois jsonb;
  v_semanas jsonb := '[]'::jsonb;
  v_resultado jsonb;
  v_retrato text;
  v_estavel boolean := false;
begin
  if not private.pode_trocar_preco_buck() then
    raise exception using errcode = '42501', message = 'Sem permissão para trocar preço da Tabela Buck.';
  end if;

  -- Mesma ordem da troca: semanas, depois a linha. Ate o fim desta previa
  -- nenhuma troca nem confirmacao semanal muda o que ela le.
  if p_preco is not null
     and p_vale_a_partir is not null
     and p_vale_a_partir between private.buck_troca_primeiro_dia() and v_hoje then
    perform private.buck_travar_semanas(p_vale_a_partir, v_hoje);
    select item.* into v_linha from public.price_tier_items item where item.id = p_item_id for update;
  else
    select item.* into v_linha from public.price_tier_items item where item.id = p_item_id;
  end if;
  if not found or v_buck is null or v_linha.tier_id is distinct from v_buck then
    raise exception using errcode = '22023', message = 'Este produto não está na Tabela Buck. Atualize a tela.';
  end if;

  select minima.data_minima, minima.motivo into v_minima, v_motivo_minima
  from private.buck_troca_data_minima(p_item_id) minima;

  select historico.* into v_atual
  from public.buck_price_history historico
  where historico.price_tier_item_id = p_item_id
  order by historico.seq desc
  limit 1;

  v_resultado := jsonb_build_object(
    'hoje', v_hoje,
    'data_minima', v_minima,
    'motivo_data_minima', v_motivo_minima,
    'versao', coalesce(v_atual.seq, 0),
    'vigente', case when v_atual.seq is null then null else jsonb_build_object(
      'unit_price', v_atual.unit_price,
      'pricing_unit', v_atual.pricing_unit,
      'valid_from', v_atual.valid_from
    ) end
  );

  if p_preco is null or p_vale_a_partir is null then
    return v_resultado;
  end if;

  v_unidade := coalesce(p_unidade, v_linha.pricing_unit);
  v_problema := private.buck_troca_problema(p_item_id, p_preco, v_unidade, p_vale_a_partir);
  if v_problema is not null then
    return v_resultado || jsonb_build_object('problema', v_problema);
  end if;

  -- Registros que ainda valem para algum dia e que a troca cobre inteiros.
  select coalesce(jsonb_agg(jsonb_build_object(
           'valid_from', historico.valid_from,
           'unit_price', historico.unit_price,
           'pricing_unit', historico.pricing_unit
         ) order by historico.valid_from, historico.seq), '[]'::jsonb)
    into v_deixam
  from public.buck_price_history historico
  where historico.price_tier_item_id = p_item_id
    and historico.valid_from >= p_vale_a_partir
    and not exists (
      select 1 from public.buck_price_history depois
      where depois.price_tier_item_id = historico.price_tier_item_id
        and depois.seq > historico.seq
        and depois.valid_from <= historico.valid_from
    );

  -- As trocas e cobrancas esperam as travas acima, mas o resto da conta pode
  -- mudar no meio (romaneio conferido ou enviado, destino, ponte pao/produto,
  -- outra linha do mesmo pao). O retrato e tirado antes de escolher as semanas
  -- e de novo no fim: se mudou, a escolha das semanas, o antes e o depois
  -- podem ter visto estados diferentes, e a conta e refeita.
  for v_tentativa in 1..3 loop
    v_retrato := private.buck_retrato_da_conta(
      p_item_id, date_trunc('week', p_vale_a_partir)::date, date_trunc('week', v_hoje)::date + 6);

    -- Semanas em que este pao saiu para a EX entre a data e hoje.
    select coalesce(array_agg(distinct date_trunc('week', romaneio.record_date)::date
                              order by date_trunc('week', romaneio.record_date)::date), array[]::date[])
      into v_segundas
    from public.romaneio_items item
    join public.romaneios romaneio on romaneio.id = item.romaneio_id
    join public.destinations destino on destino.id = romaneio.destination_id
    join private.buck_identidades(v_linha.product_source, v_linha.product_id) ident
      on ident.fonte = item.product_source and ident.pid = item.product_id
    join public.lojas_cliente loja on loja.destination_code = upper(destino.code)
    where loja.enabled and romaneio.record_date >= loja.starts_on
      and destino.active
      and romaneio.status <> 'separado'
      and romaneio.record_date between p_vale_a_partir and v_hoje;

    v_semanas := '[]'::jsonb;
    if cardinality(v_segundas) > 0 then
      -- Efeito pela conta de verdade: aplica, mede e desfaz.
      v_antes := private.buck_resumo_do_pao(p_item_id, v_segundas);
      begin
        perform private.buck_aplicar_troca(p_item_id, p_preco, v_unidade, p_vale_a_partir, 'Prévia da troca');
        v_depois := private.buck_resumo_do_pao(p_item_id, v_segundas);
        raise exception using errcode = 'PZ001', message = 'previa desfeita';
      exception
        when sqlstate 'PZ001' then
          null;
      end;

      select coalesce(jsonb_agg(jsonb_build_object(
               'de', antes.key::date,
               'ate', antes.key::date + 6,
               'quantidade', (v_depois -> antes.key ->> 'quantidade')::numeric,
               'unidade', v_depois -> antes.key ->> 'unidade',
               'antes', (antes.value ->> 'total')::numeric,
               'depois', (v_depois -> antes.key ->> 'total')::numeric,
               'problema_antes', (antes.value ->> 'problema')::boolean,
               'problema_depois', (v_depois -> antes.key ->> 'problema')::boolean
             ) order by antes.key), '[]'::jsonb)
        into v_semanas
      from jsonb_each(v_antes) antes;
    end if;

    v_estavel := v_retrato = private.buck_retrato_da_conta(
      p_item_id, date_trunc('week', p_vale_a_partir)::date, date_trunc('week', v_hoje)::date + 6);
    exit when v_estavel;
  end loop;

  if not v_estavel then
    return v_resultado || jsonb_build_object('problema',
      'Os romaneios deste pão estão mudando agora e a prévia não fechou. Espere um instante e confira de novo.');
  end if;

  return v_resultado || jsonb_build_object(
    'problema', null,
    'deixam_de_valer', v_deixam,
    'semanas', v_semanas
  );
end;
$fn$;

create function public.list_loja_cliente_weeks_to_bill()
returns table (loja_cliente_id text, loja_nome text, destination_code text,
  period_start date, period_end date, romaneios integer, romaneios_sem_conferencia integer,
  linhas integer, amount numeric, problemas text[], lancamentos_diretos integer, composicao text)
language sql stable security definer set search_path = '' as $fn$
  select loja.id, loja.name, loja.destination_code, semana.*
  from public.lojas_cliente loja
  cross join lateral private.list_loja_cliente_weeks_to_bill(loja.id) semana
  where loja.enabled and private.current_user_can_loja_cliente('contas_receber.acessar')
  order by semana.period_start, loja.id;
$fn$;
-- Mantem assinatura, colunas e hash antigos da Buck.
create or replace function public.list_buck_weeks_to_bill()
returns table (
  period_start date,
  period_end date,
  romaneios integer,
  romaneios_sem_conferencia integer,
  linhas integer,
  amount numeric,
  problemas text[],
  lancamentos_diretos integer,
  composicao text
)
language sql stable security definer set search_path = '' as $fn$
  select semana.period_start, semana.period_end, semana.romaneios, semana.romaneios_sem_conferencia,
    semana.linhas, semana.amount, semana.problemas, semana.lancamentos_diretos,
    private.buck_hash_composicao(retrato.detalhe)
  from private.list_loja_cliente_weeks_to_bill('ex') semana
  cross join lateral (
    select coalesce(jsonb_agg(to_jsonb(detalhe)), '[]'::jsonb) detalhe
    from private.calcular_cobranca_buck_detalhada(semana.period_start, semana.period_end) detalhe
  ) retrato;
$fn$;
create function public.preview_loja_cliente_week(p_loja_cliente_id text, p_de date, p_ate date)
returns table (
  product_source text,
  product_id text,
  produto text,
  unidade text,
  quantidade numeric,
  preco_unitario numeric,
  total numeric,
  problemas text[],
  itens jsonb
)
language plpgsql stable security definer set search_path = '' as $fn$
declare v_loja public.lojas_cliente%rowtype;
begin
  if not private.current_user_can_loja_cliente('contas_receber.acessar') then
    raise exception using errcode = '42501', message = 'Sem permissão para ver cobranças.';
  end if;
  select * into v_loja from public.lojas_cliente where id = p_loja_cliente_id and enabled;
  if not found then
    raise exception using errcode = '22023', message = 'Loja cliente desligada ou não cadastrada.';
  end if;
  return query select * from private.calcular_cobranca_loja_cliente_detalhada(
    v_loja.destination_code, greatest(p_de, v_loja.starts_on), p_ate);
end;
$fn$;

create or replace function public.create_loja_cliente_weekly_receivable(p_loja_cliente_id text,
  p_request_id uuid, p_de date, p_ate date, p_total_romaneios_conferencia numeric,
  p_composicao_conferencia text, p_ajustes jsonb default '[]'::jsonb)
returns uuid language plpgsql security definer set search_path = '' as $fn$
begin
  perform private.lock_financial_request(p_request_id);
  return private.confirmar_semana_loja_cliente(p_loja_cliente_id, false,
    p_request_id, p_de, p_ate, p_total_romaneios_conferencia, p_composicao_conferencia, p_ajustes);
end;
$fn$;

create or replace function public.create_buck_weekly_receivable(
  p_request_id uuid, p_de date, p_ate date, p_total_romaneios_conferencia numeric,
  p_composicao_conferencia text, p_ajustes jsonb default '[]'::jsonb)
returns uuid language plpgsql security definer set search_path = '' as $fn$
begin
  perform private.lock_financial_request(p_request_id);
  return private.confirmar_semana_loja_cliente('ex', true,
    p_request_id, p_de, p_ate, p_total_romaneios_conferencia, p_composicao_conferencia, p_ajustes);
end;
$fn$;

revoke all on function private.calcular_cobranca_loja_cliente_detalhada(text, date, date) from public, anon, authenticated, service_role;

revoke all on function private.calcular_cobranca_buck_detalhada(date, date) from public, anon, authenticated, service_role;

revoke all on function private.loja_cliente_hash_composicao(text, jsonb) from public, anon, authenticated, service_role;

revoke all on function private.list_loja_cliente_weeks_to_bill(text) from public, anon, authenticated, service_role;

revoke all on function private.confirmar_semana_loja_cliente(text, boolean, uuid, date, date, numeric, text, jsonb) from public, anon, authenticated, service_role;

revoke all on function private.guard_receita_buck_no_livro() from public, anon, authenticated, service_role;

revoke all on function private.receivable_excess_rule(uuid) from public, anon, authenticated, service_role;

revoke all on function private.buck_troca_data_minima(uuid) from public, anon, authenticated, service_role;

revoke all on function private.buck_resumo_do_pao(uuid, date[]) from public, anon, authenticated, service_role;

revoke all on function private.buck_retrato_da_conta(uuid, date, date) from public, anon, authenticated, service_role;

revoke all on function public.list_loja_cliente_weeks_to_bill() from public, anon, authenticated, service_role;
grant execute on function public.list_loja_cliente_weeks_to_bill() to authenticated;

revoke all on function public.preview_loja_cliente_week(text, date, date) from public, anon, authenticated, service_role;
grant execute on function public.preview_loja_cliente_week(text, date, date) to authenticated;

revoke all on function public.create_loja_cliente_weekly_receivable(text, uuid, date, date, numeric, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.create_loja_cliente_weekly_receivable(text, uuid, date, date, numeric, text, jsonb) to authenticated;

revoke all on function public.list_buck_weeks_to_bill() from public, anon, authenticated, service_role;
grant execute on function public.list_buck_weeks_to_bill() to authenticated;

revoke all on function public.create_buck_weekly_receivable(uuid, date, date, numeric, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.create_buck_weekly_receivable(uuid, date, date, numeric, text, jsonb) to authenticated;

revoke all on function public.split_receivable(uuid, uuid, integer) from public, anon, authenticated, service_role;
grant execute on function public.split_receivable(uuid, uuid, integer) to authenticated;

revoke all on function public.record_receivable_receipt(uuid, uuid, date, numeric, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.record_receivable_receipt(uuid, uuid, date, numeric, text, text, text) to authenticated;

revoke all on function public.previa_troca_preco_buck(uuid, numeric, text, date) from public, anon, authenticated, service_role;
grant execute on function public.previa_troca_preco_buck(uuid, numeric, text, date) to authenticated;

commit;
