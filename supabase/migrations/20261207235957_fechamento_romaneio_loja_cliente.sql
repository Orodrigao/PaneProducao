-- JA vendida, fase 2: Fechamento e romaneio por loja cliente. JA continua
-- DESLIGADA em producao: nenhuma linha ligada nova, nenhuma concessao nova.
-- Partida: lojas_cliente 20261204192200; Fechamento EX 20261023173000;
-- conferencia do romaneio 20260728193018; saida 20260815164241. As tres
-- conferidas em producao em 07/12/2026 (md5 do corpo igual ao destas).
-- A EX fica identica: o Fechamento EX vira embrulho do Fechamento por loja,
-- com a mesma permissao e o mesmo corpo; a reposicao continua valendo para a
-- EX pelo codigo, como sempre.
begin;

-- 1. Destinatario impresso e inicio da loja como cliente --------------------
alter table public.lojas_cliente
  add column razao_social text check (razao_social is null or length(btrim(razao_social)) between 3 and 150),
  add column cnpj text check (cnpj is null or cnpj ~ '^[0-9]{2}\.[0-9]{3}\.[0-9]{3}/[0-9]{4}-[0-9]{2}$'),
  add column cidade text check (cidade is null or length(btrim(cidade)) between 2 and 80),
  add column cliente_desde date;
comment on column public.lojas_cliente.razao_social is 'Destinatario impresso no romaneio e no Fechamento da loja cliente.';
comment on column public.lojas_cliente.cnpj is 'CNPJ do destinatario, formatado (00.000.000/0000-00).';
comment on column public.lojas_cliente.cliente_desde is
  'Primeiro dia em que os romaneios da loja contam como venda no Fechamento. Nulo = starts_on. A EX vendia a Buck antes da cobranca semanal (31/08).';

-- Os mesmos dados que o site imprimia fixos para a EX.
update public.lojas_cliente
set razao_social = 'Buck Comércio de Alimentos LTDA - ME',
    cnpj = '28.994.014/0001-97',
    cidade = 'Caxias do Sul, RS',
    cliente_desde = date '2026-01-01'
where id = 'ex';

alter table public.lojas_cliente
  add constraint lojas_cliente_ligada_com_destinatario
    check (not enabled or (razao_social is not null and cnpj is not null)),
  add constraint lojas_cliente_cliente_desde_antes_do_inicio
    check (cliente_desde is null or starts_on is null or cliente_desde <= starts_on);

-- 2. Loja cliente num dia ---------------------------------------------------
-- Ligada e ja cliente naquele dia. Desligada (a JA hoje) = falso sempre.
create function private.loja_cliente_no_dia(p_destination_code text, p_dia date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select exists (
    select 1
    from public.lojas_cliente loja
    where loja.destination_code = upper(btrim(p_destination_code))
      and loja.enabled
      and coalesce(loja.cliente_desde, loja.starts_on) <= p_dia
  );
$fn$;
revoke all on function private.loja_cliente_no_dia(text, date) from public, anon, authenticated, service_role;

-- 3. Quem le o Fechamento de uma loja cliente ------------------------------
-- A mesma regra de private.pode_ler_fechamento_ex, com o codigo da loja.
create function private.pode_ler_fechamento_loja_cliente(p_destination_code text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $fn$
  select (
    exists (
      select 1
      from public.app_profiles profile
      where profile.user_id = (select auth.uid())
        and profile.active
        and profile.role = any (array['admin'::text, 'financeiro'::text])
    )
    or (
      private.current_user_has_permission('relatorios.acessar')
      and private.current_user_has_permission('romaneio.visualizar', lower(p_destination_code))
    )
  )
  and exists (
    select 1
    from public.destinations destino
    where upper(destino.code) = upper(btrim(p_destination_code))
      and destino.active
      and (
        private.current_user_has_permission('romaneio.visualizar', destino.code)
        or private.current_user_has_permission('romaneio.administrar', destino.code)
      )
  );
$fn$;
revoke all on function private.pode_ler_fechamento_loja_cliente(text) from public, anon, authenticated, service_role;

-- 4. Lista operacional das lojas cliente ligadas ---------------------------
-- O Romaneio precisa saber quais destinos seguem as regras de cliente e quem
-- imprimir como destinatario. Sem cliente, categoria, prazo ou valor
-- (licao leitura-operacional-sem-preco).
create function public.list_lojas_cliente_romaneio()
returns table (
  loja_cliente_id text,
  destination_code text,
  nome text,
  cliente_desde date,
  razao_social text,
  cnpj text,
  cidade text,
  le_fechamento boolean
)
language sql
stable
security definer
set search_path = ''
as $fn$
  select loja.id,
         loja.destination_code,
         loja.name,
         coalesce(loja.cliente_desde, loja.starts_on),
         loja.razao_social,
         loja.cnpj,
         loja.cidade,
         private.pode_ler_fechamento_loja_cliente(loja.destination_code)
  from public.lojas_cliente loja
  where loja.enabled
    and exists (
      select 1 from public.app_profiles profile
      where profile.user_id = (select auth.uid()) and profile.active
    )
  order by loja.destination_code;
$fn$;
revoke all on function public.list_lojas_cliente_romaneio() from public, anon, authenticated, service_role;
grant execute on function public.list_lojas_cliente_romaneio() to authenticated;

-- 5. Fechamento por loja cliente -------------------------------------------
-- Corpo de public.list_romaneio_ex_fechamento (20261023173000) copiado sem
-- mudanca, com o codigo do destino, a origem da cobranca e "mostra o cobrado"
-- vindos de quem chama. Sem permissao propria: so os embrulhos abaixo chamam.
create function private.fechamento_loja_cliente(
  p_destination_code text,
  p_origin text,
  p_de date,
  p_ate date,
  p_mostra_cobrado boolean
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_cobertas daterange[] := array[]::daterange[];
  v_a_cobrar jsonb;
  v_cobrancas jsonb;
  v_fora jsonb;
begin
  if p_mostra_cobrado then
    select coalesce(array_agg(daterange(cobranca.period_start, cobranca.period_end, '[]')),
                    array[]::daterange[])
      into v_cobertas
    from public.receivables cobranca
    where cobranca.origin = p_origin
      and cobranca.status <> 'cancelada'
      and cobranca.period_start <= cobranca.period_end
      and cobranca.period_start <= p_ate
      and cobranca.period_end >= p_de;
  end if;

  -- A cobrar ---------------------------------------------------------------
  with dias as (
    select serie.dia::date as dia
    from generate_series(p_de::timestamp, p_ate::timestamp, interval '1 day') serie(dia)
    where not exists (
      select 1 from unnest(v_cobertas) coberta(periodo)
      where serie.dia::date <@ coberta.periodo
    )
  ),
  trechos as (
    select min(ilha.dia) as de, max(ilha.dia) as ate
    from (
      select dias.dia, dias.dia - (row_number() over (order by dias.dia))::int as grupo
      from dias
    ) ilha
    group by ilha.grupo
  ),
  linhas as (
    select conta.product_source, conta.product_id, conta.produto, conta.unidade,
           conta.quantidade, conta.preco_unitario, conta.total, conta.problemas, conta.itens
    from trechos
    cross join lateral private.calcular_cobranca_loja_cliente_detalhada(p_destination_code, trechos.de, trechos.ate) conta
  ),
  -- O total da linha reunida e a quantidade reunida vezes o preco, com um
  -- arredondamento so (somar totais ja arredondados erraria o centavo).
  somas as (
    select linha.product_source, linha.product_id, linha.produto, linha.unidade, linha.preco_unitario,
           sum(linha.quantidade) as quantidade,
           case when bool_or(linha.total is null) or linha.preco_unitario is null then null
                else round(sum(linha.quantidade) * linha.preco_unitario, 2) end as total
    from linhas linha
    group by linha.product_source, linha.product_id, linha.produto, linha.unidade, linha.preco_unitario
  ),
  itens as (
    select linha.product_source, linha.product_id, linha.produto, linha.unidade, linha.preco_unitario,
           jsonb_agg(item.value order by item.value ->> 'record_date', item.value ->> 'romaneio_item_id') as itens
    from linhas linha
    cross join lateral jsonb_array_elements(linha.itens) item
    group by linha.product_source, linha.product_id, linha.produto, linha.unidade, linha.preco_unitario
  ),
  problemas as (
    select problema.product_source, problema.product_id, problema.produto, problema.unidade,
           problema.preco_unitario,
           array_agg(problema.valor order by private.fechamento_ex_ordem_problema(problema.valor)) as problemas
    from (
      select distinct linha.product_source, linha.product_id, linha.produto, linha.unidade,
             linha.preco_unitario, valor
      from linhas linha
      cross join lateral unnest(linha.problemas) as lista(valor)
    ) problema
    group by problema.product_source, problema.product_id, problema.produto, problema.unidade,
             problema.preco_unitario
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_source', soma.product_source,
           'product_id', soma.product_id,
           'produto', soma.produto,
           'unidade', soma.unidade,
           'quantidade', soma.quantidade,
           'preco_unitario', soma.preco_unitario,
           'total', soma.total,
           'problemas', to_jsonb(coalesce(problema.problemas, array[]::text[])),
           'itens', item.itens
         ) order by soma.produto, soma.unidade, (item.itens -> 0 ->> 'record_date'),
                    soma.preco_unitario nulls first), '[]'::jsonb)
    into v_a_cobrar
  from somas soma
  join itens item
    on item.product_source = soma.product_source
   and item.product_id = soma.product_id
   and item.produto = soma.produto
   and item.unidade = soma.unidade
   and item.preco_unitario is not distinct from soma.preco_unitario
  left join problemas problema
    on problema.product_source = soma.product_source
   and problema.product_id = soma.product_id
   and problema.produto = soma.produto
   and problema.unidade = soma.unidade
   and problema.preco_unitario is not distinct from soma.preco_unitario;

  -- Cobrancas que terminam dentro do periodo, inteiras ----------------------
  select coalesce(jsonb_agg(jsonb_build_object(
           'receivable_id', cobranca.id,
           'period_start', cobranca.period_start,
           'period_end', cobranca.period_end,
           'amount', cobranca.amount,
           'com_foto', foto.com_foto,
           'linhas', foto.linhas,
           'ajustes', ajuste.lista,
           'depois', depois.lista
         ) order by cobranca.period_start), '[]'::jsonb)
    into v_cobrancas
  from public.receivables cobranca
  cross join lateral (
    select count(*) > 0 as com_foto,
           coalesce(jsonb_agg(jsonb_build_object(
             'product_source', linha.product_source,
             'product_id', linha.product_id,
             'produto', linha.product_name,
             'unidade', linha.unidade,
             'quantidade', linha.quantidade,
             'preco_unitario', linha.preco_unitario,
             'total', linha.total,
             'problemas', '[]'::jsonb,
             'itens', linha.itens
           ) order by linha.product_name, linha.unidade, (linha.itens -> 0 ->> 'record_date'),
                      linha.preco_unitario), '[]'::jsonb) as linhas
    from public.receivable_romaneio_lines linha
    where linha.receivable_id = cobranca.id
  ) foto
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
             'position', registro.position,
             'kind', registro.kind,
             'description', registro.description,
             'product_name', registro.product_name,
             'quantity', registro.quantity,
             'unit', registro.unit,
             'unit_price', registro.unit_price,
             'amount', registro.amount
           ) order by registro.position), '[]'::jsonb) as lista
    from public.receivable_adjustments registro
    where registro.receivable_id = cobranca.id
  ) ajuste
  cross join lateral (
    with na_foto as (
      select linha.product_source, linha.product_id, linha.product_name as produto, linha.unidade,
             linha.preco_unitario as preco, '[]'::jsonb as problemas,
             item.value ->> 'romaneio_item_id' as item_id,
             item.value ->> 'romaneio_id' as romaneio_id,
             (item.value ->> 'record_date')::date as record_date,
             (item.value ->> 'quantidade_usada')::numeric as quantidade
      from public.receivable_romaneio_lines linha
      cross join lateral jsonb_array_elements(linha.itens) item
      where linha.receivable_id = cobranca.id
    ),
    hoje as (
      select conta.product_source, conta.product_id, conta.produto, conta.unidade,
             conta.preco_unitario as preco, to_jsonb(conta.problemas) as problemas,
             item.value ->> 'romaneio_item_id' as item_id,
             item.value ->> 'romaneio_id' as romaneio_id,
             (item.value ->> 'record_date')::date as record_date,
             (item.value ->> 'quantidade_usada')::numeric as quantidade
      from private.calcular_cobranca_loja_cliente_detalhada(p_destination_code, cobranca.period_start, cobranca.period_end) conta
      cross join lateral jsonb_array_elements(conta.itens) item
      where foto.com_foto
    ),
    -- O preco nao entra na comparacao: o cobrado e o da foto, e preco de
    -- semana cobrada so muda por migration (a troca com data nao alcanca).
    iguais as (
      select na_foto.item_id
      from na_foto
      join hoje
        on hoje.item_id = na_foto.item_id
       and hoje.product_source = na_foto.product_source
       and hoje.product_id = na_foto.product_id
       and hoje.unidade = na_foto.unidade
       and hoje.quantidade = na_foto.quantidade
    ),
    movimentos as (
      select na_foto.product_source, na_foto.product_id, na_foto.produto, na_foto.unidade,
             na_foto.preco, na_foto.problemas, na_foto.item_id, na_foto.romaneio_id,
             na_foto.record_date, na_foto.quantidade as antes, null::numeric as agora,
             false as de_hoje
      from na_foto
      where not exists (select 1 from iguais where iguais.item_id = na_foto.item_id)
      union all
      select hoje.product_source, hoje.product_id, hoje.produto, hoje.unidade,
             hoje.preco, hoje.problemas, hoje.item_id, hoje.romaneio_id,
             hoje.record_date, null::numeric, hoje.quantidade,
             true
      from hoje
      where not exists (select 1 from iguais where iguais.item_id = hoje.item_id)
    ),
    -- Um item que so mudou de quantidade vira uma linha so: antes e agora.
    por_item as (
      select movimento.product_source, movimento.product_id, movimento.unidade, movimento.preco,
             movimento.item_id,
             (array_agg(movimento.romaneio_id order by movimento.de_hoje desc))[1] as romaneio_id,
             (array_agg(movimento.record_date order by movimento.de_hoje desc))[1] as record_date,
             (array_agg(movimento.produto order by movimento.de_hoje desc))[1] as produto,
             (array_agg(movimento.problemas order by movimento.de_hoje desc))[1] as problemas,
             bool_or(movimento.de_hoje) as existe_hoje,
             sum(movimento.antes) as antes,
             sum(movimento.agora) as agora,
             coalesce(sum(movimento.agora), 0) - coalesce(sum(movimento.antes), 0) as diferenca
      from movimentos movimento
      group by movimento.product_source, movimento.product_id, movimento.unidade, movimento.preco,
               movimento.item_id
    ),
    problemas_do_produto as (
      select problema.product_source, problema.product_id, problema.unidade, problema.preco,
             array_agg(problema.valor order by private.fechamento_ex_ordem_problema(problema.valor)) as problemas
      from (
        select distinct item.product_source, item.product_id, item.unidade, item.preco, valor
        from por_item item
        cross join lateral jsonb_array_elements_text(item.problemas) as lista(valor)
      ) problema
      group by problema.product_source, problema.product_id, problema.unidade, problema.preco
    ),
    por_produto as (
      select item.product_source, item.product_id, item.unidade, item.preco,
             (array_agg(item.produto order by item.existe_hoje desc, item.record_date desc))[1] as produto,
             sum(item.diferenca) as quantidade,
             jsonb_agg(jsonb_build_object(
               'romaneio_id', item.romaneio_id,
               'romaneio_item_id', item.item_id,
               'record_date', item.record_date,
               'antes', item.antes,
               'agora', item.agora
             ) order by item.record_date, item.item_id) as itens
      from por_item item
      group by item.product_source, item.product_id, item.unidade, item.preco
      having sum(item.diferenca) <> 0
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'product_source', produto.product_source,
             'product_id', produto.product_id,
             'produto', produto.produto,
             'unidade', produto.unidade,
             'quantidade', produto.quantidade,
             'preco_unitario', produto.preco,
             'total', case when produto.preco is null or problema.problemas is not null then null
                           else round(produto.quantidade * produto.preco, 2) end,
             'problemas', to_jsonb(coalesce(problema.problemas, array[]::text[])),
             'itens', produto.itens
           ) order by produto.produto, produto.unidade, produto.preco nulls first), '[]'::jsonb) as lista
    from por_produto produto
    left join problemas_do_produto problema
      on problema.product_source = produto.product_source
     and problema.product_id = produto.product_id
     and problema.unidade = produto.unidade
     and problema.preco is not distinct from produto.preco
  ) depois
  where p_mostra_cobrado
    and cobranca.origin = p_origin
    and cobranca.status <> 'cancelada'
    and cobranca.period_start <= cobranca.period_end
    and cobranca.period_end between p_de and p_ate;

  -- Cobrancas que comecam no periodo e terminam depois dele: os dias delas
  -- nao estao "a cobrar", e a tela diz em que periodo elas aparecem.
  select coalesce(jsonb_agg(jsonb_build_object(
           'period_start', cobranca.period_start,
           'period_end', cobranca.period_end
         ) order by cobranca.period_start), '[]'::jsonb)
    into v_fora
  from public.receivables cobranca
  where p_mostra_cobrado
    and cobranca.origin = p_origin
    and cobranca.status <> 'cancelada'
    and cobranca.period_start <= cobranca.period_end
    and cobranca.period_start <= p_ate
    and cobranca.period_end > p_ate;

  return jsonb_build_object(
    'mostra_cobrado', p_mostra_cobrado,
    'a_cobrar', v_a_cobrar,
    'cobrancas', v_cobrancas,
    'fora_do_periodo', v_fora
  );
end;
$fn$;
revoke all on function private.fechamento_loja_cliente(text, text, date, date, boolean) from public, anon, authenticated, service_role;

-- O Fechamento EX de sempre: mesma permissao, mesmas validacoes, mesmo corpo.
create or replace function public.list_romaneio_ex_fechamento(p_de date, p_ate date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
begin
  if not private.pode_ler_fechamento_ex() then
    raise exception using errcode = '42501', message = 'Sem permissão para ver o Fechamento EX.';
  end if;
  if p_de is null or p_ate is null or p_ate < p_de then
    raise exception using errcode = '22023', message = 'Informe um período válido.';
  end if;
  if p_ate - p_de > 1100 then
    raise exception using errcode = '22023', message = 'Escolha um período de até três anos.';
  end if;

  -- O valor cobrado mora no Contas a receber: so quem le o Contas a receber
  -- ve. Para os outros, a conta do periodo inteiro pelo preco do dia.
  return private.fechamento_loja_cliente('EX', 'romaneio_ex', p_de, p_ate,
    private.current_user_can_receivables('contas_receber.acessar'));
end;
$fn$;
revoke all on function public.list_romaneio_ex_fechamento(date, date) from public, anon;
grant execute on function public.list_romaneio_ex_fechamento(date, date) to authenticated;

-- Fechamento de qualquer loja cliente ligada. Dias antes de a loja virar
-- cliente nao entram (a JA era loja propria). O valor cobrado segue a regra
-- da cobranca por loja (admin ou financeiro com o Contas a receber).
create function public.list_loja_cliente_fechamento(p_loja_cliente_id text, p_de date, p_ate date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_loja public.lojas_cliente;
  v_desde date;
  v_de date;
  v_mostra_cobrado boolean;
  v_resultado jsonb;
begin
  select loja.* into v_loja from public.lojas_cliente loja where loja.id = p_loja_cliente_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Loja cliente não encontrada.';
  end if;
  if not private.pode_ler_fechamento_loja_cliente(v_loja.destination_code) then
    raise exception using errcode = '42501', message = 'Sem permissão para ver o Fechamento desta loja.';
  end if;
  if not v_loja.enabled then
    raise exception using errcode = '22023', message = 'Esta loja ainda não é cliente no sistema.';
  end if;
  if p_de is null or p_ate is null or p_ate < p_de then
    raise exception using errcode = '22023', message = 'Informe um período válido.';
  end if;
  if p_ate - p_de > 1100 then
    raise exception using errcode = '22023', message = 'Escolha um período de até três anos.';
  end if;

  v_desde := coalesce(v_loja.cliente_desde, v_loja.starts_on);
  v_de := greatest(p_de, v_desde);
  v_mostra_cobrado := private.current_user_can_loja_cliente('contas_receber.acessar');

  if v_de > p_ate then
    v_resultado := jsonb_build_object(
      'mostra_cobrado', v_mostra_cobrado,
      'a_cobrar', '[]'::jsonb,
      'cobrancas', '[]'::jsonb,
      'fora_do_periodo', '[]'::jsonb
    );
  else
    v_resultado := private.fechamento_loja_cliente(
      v_loja.destination_code, v_loja.origin, v_de, p_ate, v_mostra_cobrado);
  end if;

  return v_resultado || jsonb_build_object('cliente_desde', v_desde);
end;
$fn$;
revoke all on function public.list_loja_cliente_fechamento(text, date, date) from public, anon, authenticated, service_role;
grant execute on function public.list_loja_cliente_fechamento(text, date, date) to authenticated;

-- 6. Reposicao da diferenca para loja cliente ------------------------------
-- Corpo de 20260728193018 com a data do romaneio e a condicao da loja.
create or replace function public.confirm_romaneio_receipt(p_romaneio_id uuid, p_items jsonb)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_destination_code text;
  v_status text;
  v_record_date date;
  v_user_name text;
  v_has_divergence boolean := false;
  v_expected_count integer := 0;
  v_payload_count integer := 0;
  v_distinct_payload_count integer := 0;
  v_invalid_count integer := 0;
  v_item record;
begin
  select destination.code, romaneio.status, romaneio.record_date
    into v_destination_code, v_status, v_record_date
  from public.romaneios romaneio
  join public.destinations destination on destination.id = romaneio.destination_id
  where romaneio.id = p_romaneio_id
  for update of romaneio;

  if not found then
    raise exception using errcode = 'P0002', message = 'Romaneio nao encontrado.';
  end if;

  if not (select private.current_user_has_permission('romaneio.conferir_recebimento', v_destination_code)) then
    raise exception using errcode = '42501', message = 'Sem permissao para conferir este recebimento.';
  end if;

  if v_status <> 'enviado' then
    raise exception using errcode = '22023', message = 'O romaneio ainda nao foi enviado ou ja foi conferido.';
  end if;

  select profile.display_name
    into v_user_name
  from public.app_profiles profile
  where profile.user_id = (select auth.uid())
    and profile.active;

  if v_user_name is null then
    raise exception using errcode = '42501', message = 'Perfil inativo.';
  end if;

  if p_items is null
    or jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = '22023', message = 'A conferencia precisa informar todos os itens do romaneio.';
  end if;

  if jsonb_array_length(p_items) = 0 then
    raise exception using errcode = '22023', message = 'A conferencia precisa informar todos os itens do romaneio.';
  end if;

  select count(*)::integer
    into v_expected_count
  from public.romaneio_items item
  where item.romaneio_id = p_romaneio_id;

  if v_expected_count = 0 then
    raise exception using errcode = '22023', message = 'Romaneio sem itens para conferir.';
  end if;

  with payload as (
    select requested.id
    from jsonb_to_recordset(p_items) requested(
      id uuid,
      qty_received numeric,
      qty_accepted numeric,
      divergence_reason text,
      obs text
    )
  )
  select count(*)::integer, count(distinct id)::integer
    into v_payload_count, v_distinct_payload_count
  from payload;

  with payload as (
    select requested.id
    from jsonb_to_recordset(p_items) requested(
      id uuid,
      qty_received numeric,
      qty_accepted numeric,
      divergence_reason text,
      obs text
    )
  )
  select count(*)::integer
    into v_invalid_count
  from payload
  left join public.romaneio_items item
    on item.id = payload.id
   and item.romaneio_id = p_romaneio_id
  where payload.id is null
     or item.id is null;

  if v_invalid_count > 0 then
    raise exception using errcode = '22023', message = 'Item invalido para este romaneio.';
  end if;

  if v_payload_count <> v_distinct_payload_count then
    raise exception using errcode = '22023', message = 'A conferencia nao pode repetir item do romaneio.';
  end if;

  if v_payload_count <> v_expected_count then
    raise exception using errcode = '22023', message = 'Confira todos os itens antes de fechar o romaneio.';
  end if;

  with payload as (
    select requested.qty_received, requested.qty_accepted
    from jsonb_to_recordset(p_items) requested(
      id uuid,
      qty_received numeric,
      qty_accepted numeric,
      divergence_reason text,
      obs text
    )
  )
  select count(*)::integer
    into v_invalid_count
  from payload
  where qty_received is null
     or qty_accepted is null;

  if v_invalid_count > 0 then
    raise exception using errcode = '22023', message = 'Informe recebido e aceito para todos os itens.';
  end if;

  with payload as (
    select requested.qty_received, requested.qty_accepted
    from jsonb_to_recordset(p_items) requested(
      id uuid,
      qty_received numeric,
      qty_accepted numeric,
      divergence_reason text,
      obs text
    )
  )
  select count(*)::integer
    into v_invalid_count
  from payload
  where qty_received < 0
     or qty_accepted < 0;

  if v_invalid_count > 0 then
    raise exception using errcode = '22023', message = 'Quantidade recebida ou aceita nao pode ser negativa.';
  end if;

  with payload as (
    select requested.qty_received, requested.qty_accepted
    from jsonb_to_recordset(p_items) requested(
      id uuid,
      qty_received numeric,
      qty_accepted numeric,
      divergence_reason text,
      obs text
    )
  )
  select count(*)::integer
    into v_invalid_count
  from payload
  where qty_accepted > qty_received;

  if v_invalid_count > 0 then
    raise exception using errcode = '22023', message = 'Quantidade aceita nao pode ser maior que recebida.';
  end if;

  for v_item in
    select
      requested.id,
      requested.qty_received,
      requested.qty_accepted,
      requested.divergence_reason,
      requested.obs
    from jsonb_to_recordset(p_items) requested(
      id uuid,
      qty_received numeric,
      qty_accepted numeric,
      divergence_reason text,
      obs text
    )
  loop
    update public.romaneio_items item
    set
      qty_received = v_item.qty_received,
      qty_accepted = v_item.qty_accepted,
      divergence_reason = nullif(v_item.divergence_reason, ''),
      obs = nullif(v_item.obs, ''),
      item_status = case
        when v_item.qty_received is distinct from item.qty_sent
          or v_item.qty_accepted is distinct from v_item.qty_received
          then 'divergencia'
        else 'ok'
      end
    where item.id = v_item.id
      and item.romaneio_id = p_romaneio_id;
  end loop;

  -- A EX sempre; outra loja so quando e cliente ligada no dia do romaneio.
  if lower(v_destination_code) = 'ex'
     or private.loja_cliente_no_dia(v_destination_code, v_record_date) then
    insert into public.romaneio_replacement_pending (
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
    select
      romaneio.destination_id,
      romaneio.id,
      item.id,
      item.product_id,
      item.product_source,
      item.product_name,
      item.qty_sent - item.qty_accepted,
      'aberta',
      v_user_name
    from public.romaneios romaneio
    join public.romaneio_items item on item.romaneio_id = romaneio.id
    where romaneio.id = p_romaneio_id
      and item.product_source = 'bread'
      and item.item_status = 'divergencia'
      and item.qty_accepted is not null
      and item.qty_sent - item.qty_accepted > 0
    on conflict (source_item_id) do update set
      pending_quantity = excluded.pending_quantity,
      status = 'aberta',
      updated_at = now();
  end if;

  select exists (
    select 1
    from public.romaneio_items item
    where item.romaneio_id = p_romaneio_id
      and item.item_status = 'divergencia'
  ) into v_has_divergence;

  update public.romaneios
  set
    status = case when v_has_divergence then 'com_divergencia' else 'conferido' end,
    confirmed_by = v_user_name,
    confirmed_at = now()
  where id = p_romaneio_id;

  return case when v_has_divergence then 'com_divergencia' else 'conferido' end;
end;
$$;

revoke all on function public.confirm_romaneio_receipt(uuid, jsonb) from public;
revoke all on function public.confirm_romaneio_receipt(uuid, jsonb) from anon;
grant execute on function public.confirm_romaneio_receipt(uuid, jsonb) to authenticated;
grant execute on function public.confirm_romaneio_receipt(uuid, jsonb) to service_role;

-- Corpo de 20260815164241 com a mesma condicao.
create or replace function public.confirm_romaneio_departure(p_romaneio_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_status text;
  v_destination_code text;
  v_destination_id uuid;
  v_record_date date;
  v_trip_number integer;
  v_user_name text;
  v_movements_exist boolean;
  v_item record;
  v_pending record;
  v_remaining_quantity numeric;
  v_consumed_quantity numeric;
begin
  select
    romaneio.status,
    destination.code,
    romaneio.destination_id,
    romaneio.record_date,
    romaneio.trip_number
  into
    v_status,
    v_destination_code,
    v_destination_id,
    v_record_date,
    v_trip_number
  from public.romaneios romaneio
  join public.destinations destination on destination.id = romaneio.destination_id
  where romaneio.id = p_romaneio_id
  for update of romaneio;

  if not found then
    raise exception using errcode = 'P0002', message = 'Romaneio nao encontrado.';
  end if;

  if not (select private.current_user_has_permission('romaneio.confirmar_saida', v_destination_code)) then
    raise exception using errcode = '42501', message = 'Sem permissao para confirmar esta saida.';
  end if;

  if v_status <> 'separado' then
    raise exception using errcode = '22023', message = 'O romaneio nao esta separado.';
  end if;

  select profile.display_name
    into v_user_name
  from public.app_profiles profile
  where profile.user_id = (select auth.uid())
    and profile.active;

  if v_user_name is null then
    raise exception using errcode = '42501', message = 'Perfil inativo.';
  end if;

  select exists (
    select 1
    from public.bread_movements existing
    where existing.reference_id = p_romaneio_id::text
      and existing.reference_type in ('romaneio', 'romaneio_kit')
  ) into v_movements_exist;

  insert into public.bread_movements (
    movement_type,
    bread_id,
    location,
    quantity,
    reference_id,
    reference_type,
    recorded_by
  )
  select
    'romaneio_envio',
    item.product_id,
    movement.location,
    item.qty_sent * movement.factor,
    p_romaneio_id::text,
    'romaneio',
    v_user_name
  from public.romaneio_items item
  cross join lateral (values
    ('central'::text, -1::numeric),
    (lower(v_destination_code), 1::numeric)
  ) movement(location, factor)
  where item.romaneio_id = p_romaneio_id
    and item.product_source = 'bread'
    and item.qty_sent > 0
    and not v_movements_exist;

  insert into public.bread_movements (
    movement_type,
    bread_id,
    location,
    quantity,
    reference_id,
    reference_type,
    recorded_by
  )
  select
    'romaneio_envio',
    component.component_id,
    movement.location,
    item.qty_sent * component.quantity * movement.factor,
    p_romaneio_id::text,
    'romaneio_kit',
    v_user_name
  from public.romaneio_items item
  join public.products product
    on product.id::text = item.product_id
   and product.kind = 'kit'
  join public.product_components component
    on component.parent_product_id = product.id
   and component.component_source = 'bread'
  cross join lateral (values
    ('central'::text, -1::numeric),
    (lower(v_destination_code), 1::numeric)
  ) movement(location, factor)
  where item.romaneio_id = p_romaneio_id
    and item.product_source <> 'bread'
    and item.qty_sent > 0
    and not v_movements_exist;

  -- A EX sempre; outra loja so quando e cliente ligada no dia do romaneio.
  if lower(v_destination_code) = 'ex'
     or private.loja_cliente_no_dia(v_destination_code, v_record_date) then
    -- Saldos de dias passados nao acompanham uma nova data de romaneio.
    update public.romaneio_replacement_pending pending
    set
      status = 'cancelada',
      updated_at = now()
    from public.romaneios source_romaneio
    where source_romaneio.id = pending.source_romaneio_id
      and pending.destination_id = v_destination_id
      and pending.status = 'aberta'
      and source_romaneio.record_date < v_record_date;

    -- Cada pao que efetivamente sai na proxima viagem baixa, em ordem, as
    -- faltas abertas das viagens anteriores da mesma data.
    for v_item in
      select item.product_id, item.qty_sent
      from public.romaneio_items item
      where item.romaneio_id = p_romaneio_id
        and item.product_source = 'bread'
        and item.qty_sent > 0
    loop
      v_remaining_quantity := v_item.qty_sent;

      for v_pending in
        select pending.id, pending.pending_quantity
        from public.romaneio_replacement_pending pending
        join public.romaneios source_romaneio on source_romaneio.id = pending.source_romaneio_id
        where pending.destination_id = v_destination_id
          and pending.product_id = v_item.product_id
          and pending.product_source = 'bread'
          and pending.status = 'aberta'
          and source_romaneio.record_date = v_record_date
          and source_romaneio.trip_number < v_trip_number
        order by source_romaneio.trip_number, pending.created_at, pending.id
        for update of pending
      loop
        exit when v_remaining_quantity <= 0;

        v_consumed_quantity := least(v_remaining_quantity, v_pending.pending_quantity);

        update public.romaneio_replacement_pending pending
        set
          pending_quantity = pending.pending_quantity - v_consumed_quantity,
          status = case
            when pending.pending_quantity - v_consumed_quantity = 0 then 'baixada'
            else 'aberta'
          end,
          updated_at = now()
        where pending.id = v_pending.id;

        v_remaining_quantity := v_remaining_quantity - v_consumed_quantity;
      end loop;
    end loop;
  end if;

  update public.romaneios
  set
    status = 'enviado',
    sent_by = v_user_name,
    sent_at = now()
  where id = p_romaneio_id;
end;
$$;

revoke all on function public.confirm_romaneio_departure(uuid) from public;
revoke all on function public.confirm_romaneio_departure(uuid) from anon;
grant execute on function public.confirm_romaneio_departure(uuid) to authenticated;
grant execute on function public.confirm_romaneio_departure(uuid) to service_role;

-- 7. Vincular avulso na loja cliente ---------------------------------------
-- Partida: 20261207170356 (definicao vigente, vinculo depois da conferencia).
-- Muda so a loja: a EX como sempre; outra loja cliente ligada, desde a venda,
-- com a origem da cobranca dela. Mesma Tabela BUCK e mesmas travas semanais.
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
  v_loja public.lojas_cliente%rowtype;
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

  -- Loja cliente no dia do romaneio: a EX sempre (como antes); as outras so
  -- ligadas e desde a venda (antes disso a loja era propria).
  select loja.* into v_loja
  from public.lojas_cliente loja
  where upper(loja.destination_code) = upper(v_item.destination_code);

  if not found or not (
    lower(v_item.destination_code) = 'ex'
    or private.loja_cliente_no_dia(v_item.destination_code, v_item.record_date)
  ) then
    raise exception using errcode = '42501', message = 'Esta correcao so vale para romaneios de loja cliente.';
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

  v_starts_on := v_loja.starts_on;

  -- O vinculo e uma correcao antes de cobrar: dias antes do inicio da
  -- cobranca semanal nunca sao cobrados pelo sistema, em loja nenhuma. A EX
  -- guarda a frase de sempre; nas outras a semana nao passou pelo livro-caixa.
  if v_item.record_date < v_starts_on then
    raise exception using errcode = '22023',
      message = case
        when lower(v_item.destination_code) = 'ex' then
          'Semanas anteriores a ' || to_char(v_starts_on, 'DD/MM/YYYY')
            || ' já foram lançadas no livro-caixa e não entram aqui.'
        else
          'A cobrança semanal desta loja começa em ' || to_char(v_starts_on, 'DD/MM/YYYY')
            || '. Romaneios de antes disso não são cobrados aqui e não recebem vínculo.'
      end;
  end if;

  if exists (
    select 1 from public.receivables cobranca
    where cobranca.origin = v_loja.origin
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
      message = 'A semana deste romaneio já foi cobrada'
        || case when lower(v_item.destination_code) = 'ex' then ' da Buck' else '' end
        || '. O vínculo só vale antes de cobrar a semana.';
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

  -- A quantidade do avulso esta na unidade que a conta deduz do nome dele. O
  -- produto escolhido precisa ser cobrado na mesma unidade pelo nome do
  -- cadastro: o vinculo troca o nome sem converter a quantidade, e 3 kg
  -- virariam 3 unidades sem aviso na conta.
  v_expected_unit := private.romaneio_unidade_cobranca(v_item.product_name);

  if private.romaneio_unidade_cobranca(v_new_name) <> v_expected_unit then
    raise exception using errcode = '22023',
      message = 'O lançamento está em ' || v_expected_unit || ' e “' || v_new_name || '” é cobrado em '
        || private.romaneio_unidade_cobranca(v_new_name)
        || ' pelo nome do cadastro. Escolha um produto na mesma unidade.';
  end if;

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

comment on table public.romaneio_replacement_pending is
  'Falta conferida (enviado menos aceito) a repor na proxima viagem do mesmo dia: EX e lojas cliente ligadas.';

commit;
