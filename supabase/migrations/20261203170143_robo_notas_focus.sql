-- O robô consulta as notas da RGF e da SF pela Focus a cada duas horas.
-- Resumos e XML chegam à mesma caixa; só a conferência humana pode lançar compras.
-- Tokens da Focus ficam exclusivamente na função, nunca nestas tabelas.
begin;

create table private.nfe_robo_empresas (
  cnpj text primary key references private.nfe_group_companies(cnpj),
  apelido text not null unique check (apelido in ('rgf', 'sf')),
  ultima_versao bigint not null default 0 check (ultima_versao >= 0),
  atualizado_em timestamptz not null default clock_timestamp()
);
insert into private.nfe_robo_empresas(cnpj, apelido) values
  ('55800425000177', 'rgf'), ('58286372000106', 'sf');
create table private.nfe_robo_execucoes (
  id uuid primary key default gen_random_uuid(),
  iniciada_em timestamptz not null default clock_timestamp(),
  expira_em timestamptz not null,
  finalizada_em timestamptz,
  situacao text not null check (situacao in ('rodando', 'concluida', 'interrompida'))
);
create unique index nfe_robo_uma_rodada on private.nfe_robo_execucoes(situacao) where situacao = 'rodando';
create table private.nfe_robo_resultados (
  execucao_id uuid not null references private.nfe_robo_execucoes(id),
  cnpj text not null references private.nfe_robo_empresas(cnpj),
  resultado text not null check (resultado in ('ok', 'sem_token', 'token_recusado', 'limite', 'focus_fora', 'erro')),
  mensagem text check (length(mensagem) <= 300),
  registrado_em timestamptz not null default clock_timestamp(),
  primary key (execucao_id, cnpj)
);
create index nfe_robo_resultados_empresa on private.nfe_robo_resultados(cnpj, registrado_em desc);
create table private.nfe_robo_notas (
  chave text primary key check (chave ~ '^[0-9]{44}$'),
  cnpj text not null references private.nfe_robo_empresas(cnpj),
  versao bigint not null check (versao >= 0),
  situacao text not null check (situacao in ('autorizada', 'cancelada', 'denegada', 'desconhecida')),
  manifestacao text check (manifestacao in ('ciencia', 'confirmacao', 'desconhecimento', 'nao_realizada')),
  nfe_completa boolean not null,
  emitente_nome text,
  emitida_em timestamptz,
  valor_total numeric(12,2),
  ciencia_estado text not null check (ciencia_estado in ('pendente', 'registrada', 'nao_precisa', 'desistiu')),
  ciencia_tentativas integer not null default 0,
  ciencia_proxima_em timestamptz,
  ciencia_mensagem text check (length(ciencia_mensagem) <= 300),
  xml_estado text not null check (xml_estado in ('aguardando', 'pendente', 'gravado', 'recusado', 'desistiu')),
  xml_tentativas integer not null default 0,
  xml_proxima_em timestamptz,
  xml_motivo text,
  xml_mensagem text check (length(xml_mensagem) <= 300),
  vista_em timestamptz not null default clock_timestamp(),
  atualizada_em timestamptz not null default clock_timestamp()
);
create index nfe_robo_notas_empresa on private.nfe_robo_notas(cnpj, emitida_em, chave);

alter table private.nfe_robo_empresas enable row level security;
alter table private.nfe_robo_execucoes enable row level security;
alter table private.nfe_robo_resultados enable row level security;
alter table private.nfe_robo_notas enable row level security;
revoke all on table private.nfe_robo_empresas, private.nfe_robo_execucoes,
  private.nfe_robo_resultados, private.nfe_robo_notas from public, anon, authenticated, service_role;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'notas_focus_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'),
      'notas_focus_cron_secret', 'Autoriza exclusivamente o cron do robô de notas pela Focus.');
  end if;
end;
$$;
create function private.notas_focus_segredo_valido(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_secret is not null and exists (select 1 from vault.decrypted_secrets s
    where s.name = 'notas_focus_cron_secret' and s.decrypted_secret = p_secret);
$$;
create function private.nfe_robo_chave_ok(p_chave text) returns boolean
language plpgsql immutable security definer set search_path = '' as $$
declare soma integer := 0; resto integer; i integer;
begin
  if p_chave is null or p_chave !~ '^[0-9]{44}$' or substring(p_chave from 21 for 2) <> '55' then return false; end if;
  for i in 1..43 loop
    soma := soma + substring(p_chave from i for 1)::integer * (2 + ((43-i) % 8));
  end loop;
  resto := soma % 11;
  return right(p_chave, 1)::integer = case when resto < 2 then 0 else 11-resto end;
end;
$$;
-- A trava dura até o fim da RPC: finalizar/iniciar não pode encerrar uma escrita em curso.
create function private.nfe_robo_exigir_rodada(p_execucao uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from private.nfe_robo_execucoes e where e.id = p_execucao
    and e.situacao = 'rodando' and e.expira_em > clock_timestamp() for update;
  if not found then raise exception 'A rodada do robô já foi encerrada.'; end if;
end;
$$;

create function public.notas_focus_iniciar(p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare rodada uuid;
begin
  if not private.notas_focus_segredo_valido(p_secret) then
    raise exception using errcode = '42501', message = 'Chamada não autorizada.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('notas-focus-iniciar', 0));
  update private.nfe_robo_execucoes set situacao = 'interrompida', finalizada_em = clock_timestamp()
    where situacao = 'rodando' and expira_em <= clock_timestamp();
  if exists (select 1 from private.nfe_robo_execucoes where situacao = 'rodando') then
    return jsonb_build_object('resultado', 'ocupado');
  end if;
  insert into private.nfe_robo_execucoes(expira_em, situacao)
    values (clock_timestamp() + interval '5 minutes', 'rodando') returning id into rodada;
  return jsonb_build_object('resultado', 'iniciada', 'execucao', rodada, 'empresas',
    (select jsonb_agg(jsonb_build_object('cnpj', cnpj, 'apelido', apelido, 'ultima_versao', ultima_versao)
      order by apelido) from private.nfe_robo_empresas));
end;
$$;

create function public.notas_focus_registrar_pagina(p_secret text, p_execucao uuid, p_cnpj text, p_documentos jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
<<pagina>>
declare
  doc jsonb; chave text; versao bigint; maior bigint := 0; anterior bigint; empresa text;
  situacao text; efetiva text; manifestacao text; completa boolean; nome text; emitente text; emissao timestamptz; valor numeric(12,2);
  novas integer := 0; atualizadas integer := 0; na_caixa integer := 0; ignoradas integer := 0; quantidade integer;
begin
  if not private.notas_focus_segredo_valido(p_secret) then
    raise exception using errcode = '42501', message = 'Chamada não autorizada.';
  end if;
  perform private.nfe_robo_exigir_rodada(p_execucao);
  if not exists (select 1 from private.nfe_robo_empresas where cnpj = p_cnpj) then raise exception 'Empresa não cadastrada no robô.'; end if;
  if p_documentos is null or jsonb_typeof(p_documentos) <> 'array' then raise exception 'A página precisa ser uma lista.'; end if;
  if jsonb_array_length(p_documentos) > 100 then raise exception 'A página passa de 100 notas.'; end if;
  for doc in select value from jsonb_array_elements(p_documentos) loop
    versao := null;
    begin
      if doc->>'versao' ~ '^[0-9]+$' then versao := (doc->>'versao')::bigint; end if;
    exception when numeric_value_out_of_range then versao := null;
    end;
    maior := greatest(maior, coalesce(versao, 0));
    chave := doc->>'chave';
    if jsonb_typeof(doc) <> 'object' or not private.nfe_robo_chave_ok(chave)
      or coalesce(nullif(doc->>'cnpj_destinatario', ''), p_cnpj) <> p_cnpj or versao is null then
      ignoradas := ignoradas + 1; continue;
    end if;
    select n.versao, n.cnpj into anterior, empresa from private.nfe_robo_notas n where n.chave = pagina.chave for update;
    if empresa is not null and empresa <> p_cnpj then ignoradas := ignoradas + 1; continue; end if;
    situacao := case when doc->>'situacao' in ('autorizada','cancelada','denegada') then doc->>'situacao' else 'desconhecida' end;
    manifestacao := case when doc->>'manifestacao' in ('ciencia','confirmacao','desconhecimento','nao_realizada') then doc->>'manifestacao' end;
    completa := coalesce(doc->>'nfe_completa' in ('true','1'), false);
    nome := left(nullif(trim(doc->>'nome_emitente'), ''), 200);
    emissao := null; valor := null;
    begin
      if doc->>'data_emissao' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
        then raise exception 'Data ilegível.'; end if;
      emissao := (doc->>'data_emissao')::timestamptz;
      if not isfinite(emissao) then emissao := null; end if;
    exception when others then emissao := null;
    end;
    begin
      if doc->>'valor_total' !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception 'Valor ilegível.'; end if;
      valor := (doc->>'valor_total')::numeric(12,2);
    exception when others then valor := null;
    end;
    emitente := case
      when jsonb_typeof(doc->'documento_emitente') = 'string' and doc->>'documento_emitente' ~ '^[0-9]{14}$' then doc->>'documento_emitente'
      when jsonb_typeof(doc->'documento_emitente') = 'string' and doc->>'documento_emitente' ~ '^[0-9]{11}$' then '000' || (doc->>'documento_emitente')
      end;
    insert into private.nfe_robo_notas as n(chave, cnpj, versao, situacao, manifestacao, nfe_completa,
      emitente_nome, emitida_em, valor_total, ciencia_estado, xml_estado)
    values (pagina.chave, p_cnpj, pagina.versao, pagina.situacao, pagina.manifestacao, completa, nome, emissao, valor,
      case when pagina.situacao = 'autorizada' and pagina.manifestacao is null and not completa then 'pendente' else 'nao_precisa' end,
      case when completa then 'pendente' else 'aguardando' end)
    on conflict on constraint nfe_robo_notas_pkey do update set versao = excluded.versao, situacao = excluded.situacao,
      manifestacao = excluded.manifestacao, nfe_completa = excluded.nfe_completa,
      emitente_nome = excluded.emitente_nome, emitida_em = excluded.emitida_em, valor_total = excluded.valor_total,
      ciencia_estado = case when n.ciencia_estado = 'pendente' and (excluded.manifestacao is not null or excluded.situacao <> 'autorizada')
        then 'nao_precisa'
        when n.ciencia_estado = 'nao_precisa' and excluded.situacao = 'autorizada'
          and excluded.manifestacao is null and not excluded.nfe_completa then 'pendente'
        else n.ciencia_estado end,
      xml_estado = case when excluded.nfe_completa and n.xml_estado = 'aguardando' then 'pendente' else n.xml_estado end,
      xml_tentativas = case when excluded.nfe_completa and n.xml_estado = 'aguardando' then 0 else n.xml_tentativas end,
      xml_proxima_em = case when excluded.nfe_completa and n.xml_estado = 'aguardando' then null else n.xml_proxima_em end,
      atualizada_em = clock_timestamp()
    where excluded.versao > n.versao;
    get diagnostics quantidade = row_count;
    if quantidade > 0 then
      if anterior is null then novas := novas + 1; else atualizadas := atualizadas + 1; end if;
      if emitente is not null then
        update public.payable_nfe_inbox set emitter_cnpj = emitente
          where nfe_key = pagina.chave and source = 'sefaz' and xml_content is null and document_state = 'somente_resumo';
      end if;
    end if;
    -- Campos de resumo ruins não perdem o controle da chave nem prendem o cursor.
    -- Só a versão guardada decide: repetição da mesma versão com outra situação não cria resumo.
    select n.situacao into efetiva from private.nfe_robo_notas n where n.chave = pagina.chave;
    if efetiva = 'autorizada' and (quantidade > 0 or anterior = versao) then
      if nome is null or emissao is null or valor is null then ignoradas := ignoradas + 1;
      else
        insert into public.payable_nfe_inbox(nfe_key, recipient_cnpj, emitter_cnpj, nfe_number, nfe_series,
          emitter_name, issued_at, total_value, source, document_state, xml_content, received_by)
        values (chave, p_cnpj, coalesce(emitente, substring(chave from 7 for 14)),
          (substring(chave from 26 for 9)::integer)::text, (substring(chave from 23 for 3)::integer)::text,
          nome, emissao, valor, 'sefaz', 'somente_resumo', null, null)
        on conflict (nfe_key) do nothing;
        get diagnostics quantidade = row_count;
        na_caixa := na_caixa + quantidade;
      end if;
    end if;
  end loop;
  update private.nfe_robo_empresas set ultima_versao = greatest(ultima_versao, maior), atualizado_em = clock_timestamp()
    where cnpj = p_cnpj returning ultima_versao into maior;
  return jsonb_build_object('novas', novas, 'atualizadas', atualizadas, 'na_caixa', na_caixa, 'ignoradas', ignoradas, 'ultima_versao', maior);
end;
$$;

create function public.notas_focus_pendencias(p_secret text, p_execucao uuid, p_cnpj text, p_limite integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare pendencias jsonb;
begin
  if not private.notas_focus_segredo_valido(p_secret) then
    raise exception using errcode = '42501', message = 'Chamada não autorizada.';
  end if;
  perform private.nfe_robo_exigir_rodada(p_execucao);
  if not exists (select 1 from private.nfe_robo_empresas where cnpj = p_cnpj) then raise exception 'Empresa não cadastrada no robô.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('chave', q.chave, 'acao', q.acao) order by q.emitida_em, q.chave), '[]'::jsonb)
    into pendencias from (
      select n.chave, n.emitida_em, case when n.nfe_completa then 'xml' else 'ciencia' end as acao
      from private.nfe_robo_notas n
      where n.cnpj = p_cnpj and n.situacao = 'autorizada'
        and not exists (select 1 from public.payable_purchases p where p.nfe_key = n.chave)
        and not exists (select 1 from public.payable_nfe_inbox i where i.nfe_key = n.chave and i.xml_content is not null)
        and ((n.ciencia_estado = 'pendente' and n.manifestacao is null and not n.nfe_completa
          and (n.ciencia_proxima_em is null or n.ciencia_proxima_em <= clock_timestamp()))
        or (n.nfe_completa and n.xml_estado = 'pendente' and (n.xml_proxima_em is null or n.xml_proxima_em <= clock_timestamp())))
      order by n.emitida_em, n.chave limit greatest(1, least(coalesce(p_limite, 60), 100))
    ) q;
  return pendencias;
end;
$$;

create function public.notas_focus_registrar_ciencia(p_secret text, p_execucao uuid, p_chave text, p_resultado text, p_mensagem text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare nota private.nfe_robo_notas%rowtype; tentativas integer;
begin
  if not private.notas_focus_segredo_valido(p_secret) then
    raise exception using errcode = '42501', message = 'Chamada não autorizada.';
  end if;
  perform private.nfe_robo_exigir_rodada(p_execucao);
  if p_resultado is null or p_resultado not in ('registrada','ja_registrada','recusada','falha_temporaria') then raise exception 'Resultado de ciência inválido.'; end if;
  select * into nota from private.nfe_robo_notas where chave = p_chave for update;
  if not found then raise exception 'Nota não encontrada no robô.'; end if;
  -- Repetição tardia não reabre uma ciência já resolvida.
  if nota.ciencia_estado <> 'pendente' and p_resultado in ('recusada','falha_temporaria') then
    return jsonb_build_object('resultado', nota.ciencia_estado);
  end if;
  tentativas := nota.ciencia_tentativas + case when p_resultado = 'falha_temporaria' then 1 else 0 end;
  update private.nfe_robo_notas set
    ciencia_estado = case when p_resultado in ('registrada','ja_registrada') then 'registrada'
      when p_resultado = 'recusada' or tentativas >= 8 then 'desistiu' else 'pendente' end,
    ciencia_tentativas = tentativas,
    ciencia_proxima_em = case when p_resultado = 'falha_temporaria' and tentativas < 8
      then clock_timestamp() + least(power(2, tentativas), 24) * interval '1 hour' end,
    ciencia_mensagem = left(nullif(trim(p_mensagem), ''), 300), atualizada_em = clock_timestamp()
    where chave = p_chave returning * into nota;
  return jsonb_build_object('resultado', nota.ciencia_estado);
end;
$$;

create function public.notas_focus_gravar_xml(p_secret text, p_execucao uuid, p_chave text, p_xml text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  nota private.nfe_robo_notas%rowtype; leitura jsonb; registro public.payable_nfe_inbox%rowtype;
  motivo text; mensagem text; resultado text;
begin
  if not private.notas_focus_segredo_valido(p_secret) then
    raise exception using errcode = '42501', message = 'Chamada não autorizada.';
  end if;
  perform private.nfe_robo_exigir_rodada(p_execucao);
  select * into nota from private.nfe_robo_notas where chave = p_chave for update;
  if not found then raise exception 'Nota não encontrada no robô.'; end if;
  leitura := private.nfe_inbox_ler_xml(p_xml);
  if not (leitura->>'ok')::boolean then motivo := leitura->>'motivo'; mensagem := leitura->>'mensagem';
  elsif (leitura->>'chave') is distinct from p_chave then
    motivo := 'chave_diferente'; mensagem := 'O arquivo pertence a outra nota.';
  elsif (leitura->>'recipient_cnpj') is distinct from nota.cnpj then
    motivo := 'destinatario_diferente'; mensagem := 'O destinatário do arquivo não confere com a empresa da nota.';
  end if;
  if motivo is null then
    insert into public.payable_nfe_inbox(nfe_key, recipient_cnpj, emitter_cnpj, nfe_number, nfe_series,
      emitter_name, issued_at, total_value, source, document_state, xml_content, received_by, xml_attached_at)
    values (p_chave, leitura->>'recipient_cnpj', leitura->>'emitter_cnpj', leitura->>'numero', leitura->>'serie',
      leitura->>'emitter_name', (leitura->>'issued_at')::timestamptz, (leitura->>'total_value')::numeric,
      'sefaz', 'xml_completo', p_xml, null, clock_timestamp())
    on conflict (nfe_key) do nothing returning * into registro;
    if found then resultado := 'gravou';
    else
      select * into registro from public.payable_nfe_inbox where nfe_key = p_chave for update;
      if registro.xml_content is not null then resultado := 'ja_tinha';
      elsif registro.recipient_cnpj is distinct from leitura->>'recipient_cnpj'
        or (registro.emitter_cnpj is distinct from leitura->>'emitter_cnpj'
          and not (registro.source = 'sefaz' and registro.xml_content is null and registro.document_state = 'somente_resumo'
            and registro.emitter_cnpj = substring(p_chave from 7 for 14)))
        or (registro.total_value is not null and registro.total_value is distinct from (leitura->>'total_value')::numeric) then
        motivo := 'diverge_do_resumo'; mensagem := 'Destinatário, emitente ou valor não conferem com o resumo da nota.';
      else
        update public.payable_nfe_inbox set xml_content = p_xml, document_state = 'xml_completo',
          emitter_cnpj = leitura->>'emitter_cnpj',
          emitter_name = coalesce(registro.emitter_name, leitura->>'emitter_name'),
          issued_at = coalesce(registro.issued_at, (leitura->>'issued_at')::timestamptz),
          total_value = coalesce(registro.total_value, (leitura->>'total_value')::numeric),
          xml_attached_at = coalesce(registro.xml_attached_at, clock_timestamp()) where id = registro.id;
        resultado := 'completou';
      end if;
    end if;
  end if;
  update private.nfe_robo_notas set xml_estado = case when motivo is null then 'gravado' else 'recusado' end,
    xml_motivo = motivo, xml_mensagem = left(mensagem, 300), xml_proxima_em = null,
    atualizada_em = clock_timestamp() where chave = p_chave;
  return jsonb_build_object('resultado', coalesce(resultado, 'recusado'), 'motivo', motivo);
end;
$$;

create function public.notas_focus_registrar_falha_xml(p_secret text, p_execucao uuid, p_chave text, p_mensagem text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare nota private.nfe_robo_notas%rowtype; tentativas integer;
begin
  if not private.notas_focus_segredo_valido(p_secret) then
    raise exception using errcode = '42501', message = 'Chamada não autorizada.';
  end if;
  perform private.nfe_robo_exigir_rodada(p_execucao);
  select * into nota from private.nfe_robo_notas where chave = p_chave for update;
  if not found then raise exception 'Nota não encontrada no robô.'; end if;
  if nota.xml_estado <> 'pendente' then return jsonb_build_object('resultado', nota.xml_estado); end if;
  tentativas := nota.xml_tentativas + 1;
  update private.nfe_robo_notas set xml_tentativas = tentativas,
    xml_estado = case when tentativas >= 8 then 'desistiu' else 'pendente' end,
    xml_proxima_em = case when tentativas < 8 then clock_timestamp() + least(power(2, tentativas), 24) * interval '1 hour' end,
    xml_mensagem = left(nullif(trim(p_mensagem), ''), 300), atualizada_em = clock_timestamp() where chave = p_chave;
  return jsonb_build_object('resultado', case when tentativas >= 8 then 'desistiu' else 'pendente' end);
end;
$$;

create function public.notas_focus_finalizar(p_secret text, p_execucao uuid, p_resultados jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare empresa record; item jsonb; rodada private.nfe_robo_execucoes%rowtype;
begin
  if not private.notas_focus_segredo_valido(p_secret) then
    raise exception using errcode = '42501', message = 'Chamada não autorizada.';
  end if;
  -- A única exceção à rodada aberta é repetir o fechamento já concluído.
  select * into rodada from private.nfe_robo_execucoes where id = p_execucao for update;
  if rodada.situacao = 'concluida' then return jsonb_build_object('resultado', 'concluida'); end if;
  if rodada.id is null or rodada.situacao <> 'rodando' or rodada.expira_em <= clock_timestamp() then
    raise exception 'A rodada do robô já foi encerrada.';
  end if;
  if p_resultados is null or jsonb_typeof(p_resultados) <> 'array' then raise exception 'Os resultados precisam ser uma lista.'; end if;
  for empresa in select cnpj from private.nfe_robo_empresas order by apelido loop
    select value into item from jsonb_array_elements(p_resultados) where value->>'cnpj' = empresa.cnpj limit 1;
    insert into private.nfe_robo_resultados(execucao_id, cnpj, resultado, mensagem)
      values (p_execucao, empresa.cnpj, case when item->>'resultado' in ('ok','sem_token','token_recusado','limite','focus_fora','erro')
        then item->>'resultado' else 'erro' end, left(nullif(trim(item->>'mensagem'), ''), 300))
      on conflict (execucao_id, cnpj) do nothing;
  end loop;
  update private.nfe_robo_execucoes set situacao = 'concluida', finalizada_em = clock_timestamp() where id = p_execucao;
  return jsonb_build_object('resultado', 'concluida');
end;
$$;

-- Mantém a autorização e o cálculo de status da caixa.
drop function public.list_nfe_inbox(integer);
create function public.list_nfe_inbox(p_limit integer default 300) returns table (
  inbox_id uuid, inbox_nfe_key text, inbox_recipient_cnpj text, inbox_recipient_label text,
  inbox_emitter_cnpj text, inbox_emitter_name text, inbox_number text, inbox_series text,
  inbox_issued_at timestamptz, inbox_total_value numeric, inbox_source text, inbox_document_state text,
  inbox_has_xml boolean, inbox_original_file_name text, inbox_received_at timestamptz,
  inbox_status text, inbox_draft_id uuid, inbox_purchase_id uuid, inbox_purchase_status text, inbox_detail text
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.current_user_can_payables('contas_pagar.importar_xml') then
    raise exception using errcode = '42501', message = 'Sem permissão para receber notas.';
  end if;
  return query
  select i.id, i.nfe_key, i.recipient_cnpj, c.short_name, i.emitter_cnpj, i.emitter_name,
    i.nfe_number, i.nfe_series, i.issued_at, i.total_value, i.source, i.document_state,
    i.xml_content is not null, i.original_file_name, i.received_at, estado.status,
    d.id, p.id, p.status,
    case when estado.status = 'aguardando_xml' and r.chave is not null then case
      when r.situacao in ('cancelada', 'denegada') then 'A SEFAZ informa que esta nota foi ' ||
        case when r.situacao = 'cancelada' then 'cancelada' else 'denegada' end || ' pelo fornecedor.'
      when r.ciencia_estado = 'desistiu' then 'A SEFAZ não liberou o XML desta nota' ||
        coalesce(': ' || nullif(r.ciencia_mensagem, ''), '') || '. Envie o arquivo à mão.'
      when r.xml_estado = 'recusado' then 'O XML que veio da SEFAZ não passou na conferência: ' ||
        coalesce(nullif(r.xml_mensagem, ''), 'os dados não conferem.') || ' Envie o arquivo à mão.'
      when r.xml_estado = 'desistiu' then 'O XML não chegou depois de várias tentativas. Envie o arquivo à mão.'
      else 'O robô busca o XML na SEFAZ a cada 2 horas. Se tiver o arquivo, pode enviar à mão.' end end
  from public.payable_nfe_inbox i
  join private.nfe_group_companies c on c.cnpj = i.recipient_cnpj
  left join private.nfe_robo_notas r on r.chave = i.nfe_key
  left join public.payable_purchases p on p.nfe_key = i.nfe_key
  left join public.payable_import_drafts d on d.nfe_key = i.nfe_key and d.status = 'pendente'
  cross join lateral (select case
    when p.id is not null and p.status = 'cancelada' then 'conta_cancelada'
    when p.id is not null then case when p.created_at < i.received_at then 'ja_no_erp' else 'lancada' end
    when i.document_state = 'ilegivel' then 'ilegivel'
    when i.document_state = 'somente_resumo' then 'aguardando_xml'
    when d.id is not null then 'conferencia_comecada'
    else 'esperando_conferencia' end as status) estado
  where i.store = 'jc'
  order by (estado.status in ('esperando_conferencia', 'conferencia_comecada', 'aguardando_xml', 'ilegivel')) desc,
    i.issued_at desc nulls last, i.received_at desc
  limit greatest(1, least(coalesce(p_limit, 300), 1000));
end;
$$;

create function private.alarme_notas_recebidas(p_as_of timestamptz default now()) returns table (
  rotina text, loja text, estado text, ultimo_registro date, faltas integer, datas_faltando date[], detalhe text
) language plpgsql stable security definer set search_path = '' as $$
begin
  if p_as_of is null then raise exception 'O instante da conferência precisa ser informado.'; end if;
  return query select linhas.* from (
  with referencia as (select (p_as_of at time zone 'America/Sao_Paulo')::date as hoje),
  rodadas as (
    select exists (select 1 from private.nfe_robo_execucoes x where x.iniciada_em <= p_as_of) as tem_historico,
      exists (select 1 from private.nfe_robo_execucoes x where x.iniciada_em <= p_as_of and x.situacao = 'concluida'
        and x.finalizada_em >= p_as_of - interval '6 hours' and x.finalizada_em <= p_as_of) as concluida_recente
  ),
  historico as (
    select r.*, row_number() over (partition by r.cnpj order by r.registrado_em desc, r.execucao_id desc) as posicao
    from private.nfe_robo_resultados r where r.registrado_em <= p_as_of
  ), empresas as (
    select e.cnpj, upper(e.apelido) as nome, h.resultado,
      (select max(r.registrado_em) from historico r where r.cnpj = e.cnpj and r.resultado = 'ok') as ultimo_ok,
      (select r.resultado from historico r where r.cnpj = e.cnpj and r.posicao = 2) as penultimo
    from private.nfe_robo_empresas e left join historico h on h.cnpj = e.cnpj and h.posicao = 1
  ), busca as (
    select count(*) filter (where e.resultado is not null and e.resultado <> 'sem_token') as configuradas,
      max(e.ultimo_ok) as ultimo_ok,
      string_agg(e.nome || ': último sucesso ' || coalesce(to_char(e.ultimo_ok at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'), 'nunca'), '; ' order by e.nome)
        filter (where e.resultado is not null and e.resultado <> 'sem_token' and
          (e.ultimo_ok is null or e.ultimo_ok < p_as_of - interval '6 hours'
           or not exists (select 1 from private.nfe_robo_execucoes x where x.iniciada_em <= p_as_of and x.iniciada_em >= p_as_of - interval '6 hours'))) as atrasos,
      string_agg(e.nome, ' e ' order by e.nome) filter (where e.resultado = 'sem_token') as sem_token
    from empresas e
  ), falhas as (
    select string_agg(e.nome || ': ' || case e.resultado
      when 'token_recusado' then 'a Focus recusou o token: confira o token guardado'
      when 'focus_fora' then 'a Focus não respondeu'
      when 'limite' then 'limite de consultas da Focus'
      else 'erro inesperado' end, '; ' order by e.nome) as detalhe
    from empresas e where e.resultado = 'token_recusado' or
      (e.resultado in ('limite','focus_fora','erro') and e.penultimo in ('limite','focus_fora','erro'))
  ), pendentes as (
    select i.received_at, (i.received_at at time zone 'America/Sao_Paulo')::date as chegada,
      i.document_state = 'somente_resumo' as sem_xml,
      (select count(*) from generate_series(
          (i.received_at at time zone 'America/Sao_Paulo')::date + 1, r.hoje - 1, interval '1 day') d(dia)
        where extract(isodow from d.dia) < 6 and to_char(d.dia, 'MM-DD') <> all
          (array['01-01','04-21','05-01','09-07','10-12','11-02','11-15','11-20','12-25'])) >= 2 as atrasada
    from public.payable_nfe_inbox i cross join referencia r
    where i.received_at <= p_as_of
      and i.document_state in ('somente_resumo','xml_completo')
      and not (i.document_state = 'somente_resumo' and exists
        (select 1 from private.nfe_robo_notas n where n.chave = i.nfe_key and n.situacao in ('cancelada','denegada')))
      and not exists (select 1 from public.payable_purchases p where p.nfe_key = i.nfe_key)
      and (i.document_state = 'somente_resumo' or not exists
        (select 1 from public.payable_import_drafts d where d.nfe_key = i.nfe_key and d.status = 'pendente'))
  ), resumo as (
    select count(*)::integer as total, count(*) filter (where p.atrasada)::integer as atrasadas,
      count(*) filter (where p.atrasada and not p.sem_xml) as conferir,
      count(*) filter (where p.atrasada and p.sem_xml) as sem_xml,
      count(*) filter (where not p.sem_xml) as conferir_total,
      count(*) filter (where p.sem_xml) as sem_xml_total,
      min(p.chegada) filter (where p.atrasada) as antiga,
      max(p.chegada) as ultima,
      coalesce(array_agg(distinct p.chegada order by p.chegada) filter (where p.atrasada), '{}'::date[]) as datas
    from pendentes p
  )
  select 'notas_busca'::text as rotina, 'geral'::text,
    case when not x.tem_historico then 'informativo' when not x.concluida_recente then 'atrasada'
      when b.configuradas = 0 then 'informativo' when b.atrasos is not null then 'atrasada'
      when b.sem_token is not null then 'informativo' else 'em_dia' end,
    (b.ultimo_ok at time zone 'America/Sao_Paulo')::date, 0, '{}'::date[],
    case when not x.tem_historico then 'Busca automática de notas ainda não ligada: falta guardar o token da Focus.'
      when not x.concluida_recente then 'Busca de notas parada: nenhuma rodada concluída nas últimas 6 horas.'
      when b.configuradas = 0 then 'Busca automática de notas ainda não ligada: falta guardar o token da Focus.'
      when b.atrasos is not null then 'Busca de notas atrasada. ' || b.atrasos || '.'
      when b.sem_token is not null then 'Falta guardar o token da Focus: ' || b.sem_token || '.'
      else 'A busca de notas está em dia.' end from busca b cross join rodadas x
  union all
  select 'notas_falha', 'geral', case when f.detalhe is null then 'em_dia' else 'atrasada' end,
    null::date, 0, '{}'::date[], coalesce(f.detalhe || '.', 'Nenhuma falha na busca de notas.') from falhas f
  union all
  select 'notas_conferencia', 'jc', case when r.atrasadas > 0 then 'atrasada' when r.total > 0 then 'informativo' else 'em_dia' end,
    r.ultima, r.atrasadas, r.datas,
    case when r.atrasadas > 0 then 'Notas recebidas: ' || r.conferir || ' esperando conferência e ' || r.sem_xml ||
      ' sem XML há 2 dias úteis ou mais (a mais antiga chegou em ' || to_char(r.antiga, 'DD/MM') || ').'
      when r.total > 0 then 'Notas recebidas: ' || r.conferir_total || ' esperando conferência e ' || r.sem_xml_total || ' sem XML.'
      else 'Nenhuma nota esperando conferência.' end from resumo r
  ) linhas order by case linhas.rotina when 'notas_busca' then 1 when 'notas_falha' then 2 else 3 end;
end;
$$;

create or replace function private.alarme_rotina_coletar(p_as_of timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_linhas jsonb;
  v_operacao jsonb;
  v_financeiro jsonb;
  v_notas jsonb;
begin
  begin
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(linha) - 'posicao' order by linha.posicao), '[]'::jsonb)
      into v_linhas
    from private.alarme_rotina_parada(p_as_of)
      with ordinality as linha(rotina, loja, estado, ultimo_registro, faltas, datas_faltando, detalhe, posicao);
    v_operacao := private.alarme_rotina_validar_bloco('operacao', v_linhas, 14);
  exception when others then
    v_operacao := pg_catalog.jsonb_build_object('bloco', 'operacao', 'verificado', false,
      'erro', left(sqlerrm, 300));
  end;

  begin
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(linha) - 'posicao' order by linha.posicao), '[]'::jsonb)
      into v_linhas
    from private.alarme_financeiro(p_as_of)
      with ordinality as linha(rotina, loja, estado, ultimo_registro, faltas, datas_faltando, detalhe, posicao);
    v_financeiro := private.alarme_rotina_validar_bloco('financeiro', v_linhas, 4);
  exception when others then
    v_financeiro := pg_catalog.jsonb_build_object('bloco', 'financeiro', 'verificado', false,
      'erro', left(sqlerrm, 300));
  end;

  begin
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(linha) - 'posicao' order by linha.posicao), '[]'::jsonb)
      into v_linhas from private.alarme_notas_recebidas(p_as_of)
      with ordinality as linha(rotina, loja, estado, ultimo_registro, faltas, datas_faltando, detalhe, posicao);
    v_notas := private.alarme_rotina_validar_bloco('notas', v_linhas, 3);
  exception when others then
    v_notas := pg_catalog.jsonb_build_object('bloco', 'notas', 'verificado', false, 'erro', left(sqlerrm, 300));
  end;
  return pg_catalog.jsonb_build_array(v_operacao, v_financeiro, v_notas);
end;
$$;

-- Sem concessões implícitas, inclusive nas auxiliares e na listagem recriada.
alter function public.notas_focus_iniciar(text) owner to postgres;
revoke all on function public.notas_focus_iniciar(text) from public, anon, authenticated, service_role;
grant execute on function public.notas_focus_iniciar(text) to service_role;
alter function public.notas_focus_registrar_pagina(text, uuid, text, jsonb) owner to postgres;
revoke all on function public.notas_focus_registrar_pagina(text, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.notas_focus_registrar_pagina(text, uuid, text, jsonb) to service_role;
alter function public.notas_focus_pendencias(text, uuid, text, integer) owner to postgres;
revoke all on function public.notas_focus_pendencias(text, uuid, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.notas_focus_pendencias(text, uuid, text, integer) to service_role;
alter function public.notas_focus_registrar_ciencia(text, uuid, text, text, text) owner to postgres;
revoke all on function public.notas_focus_registrar_ciencia(text, uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.notas_focus_registrar_ciencia(text, uuid, text, text, text) to service_role;
alter function public.notas_focus_gravar_xml(text, uuid, text, text) owner to postgres;
revoke all on function public.notas_focus_gravar_xml(text, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.notas_focus_gravar_xml(text, uuid, text, text) to service_role;
alter function public.notas_focus_registrar_falha_xml(text, uuid, text, text) owner to postgres;
revoke all on function public.notas_focus_registrar_falha_xml(text, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.notas_focus_registrar_falha_xml(text, uuid, text, text) to service_role;
alter function public.notas_focus_finalizar(text, uuid, jsonb) owner to postgres;
revoke all on function public.notas_focus_finalizar(text, uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.notas_focus_finalizar(text, uuid, jsonb) to service_role;
alter function private.notas_focus_segredo_valido(text) owner to postgres;
revoke all on function private.notas_focus_segredo_valido(text) from public, anon, authenticated, service_role;
alter function private.nfe_robo_chave_ok(text) owner to postgres;
revoke all on function private.nfe_robo_chave_ok(text) from public, anon, authenticated, service_role;
alter function private.nfe_robo_exigir_rodada(uuid) owner to postgres;
revoke all on function private.nfe_robo_exigir_rodada(uuid) from public, anon, authenticated, service_role;
alter function private.alarme_notas_recebidas(timestamptz) owner to postgres;
revoke all on function private.alarme_notas_recebidas(timestamptz) from public, anon, authenticated, service_role;

alter table private.nfe_robo_empresas owner to postgres;
alter table private.nfe_robo_execucoes owner to postgres;
alter table private.nfe_robo_resultados owner to postgres;
alter table private.nfe_robo_notas owner to postgres;
alter function public.list_nfe_inbox(integer) owner to postgres;
alter function private.alarme_rotina_coletar(timestamptz) owner to postgres;
revoke all on function public.list_nfe_inbox(integer) from public, anon, authenticated, service_role;
grant execute on function public.list_nfe_inbox(integer) to authenticated;
revoke all on function private.alarme_rotina_coletar(timestamptz) from public, anon, authenticated, service_role;

do $$
declare f record; papel text; tabela text;
begin
  for f in select p.oid::regprocedure as assinatura, n.nspname as esquema, p.proname as nome
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname in ('notas_focus_iniciar','notas_focus_registrar_pagina',
      'notas_focus_pendencias','notas_focus_registrar_ciencia','notas_focus_gravar_xml',
      'notas_focus_registrar_falha_xml','notas_focus_finalizar','list_nfe_inbox'))
      or (n.nspname = 'private' and p.proname in ('notas_focus_segredo_valido','nfe_robo_chave_ok',
        'nfe_robo_exigir_rodada','alarme_notas_recebidas','alarme_rotina_coletar'))
  loop
    if exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where p.oid = f.assinatura and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      raise exception 'PUBLIC não pode executar funções do robô.';
    end if;
    foreach papel in array array['anon','authenticated','service_role'] loop
      if has_function_privilege(papel, f.assinatura, 'EXECUTE') is distinct from
        (f.esquema = 'public' and ((f.nome = 'list_nfe_inbox' and papel = 'authenticated')
          or (f.nome <> 'list_nfe_inbox' and papel = 'service_role'))) then
        raise exception 'Privilégio indevido nas funções de notas.';
      end if;
    end loop;
  end loop;
  foreach tabela in array array['nfe_robo_empresas','nfe_robo_execucoes','nfe_robo_resultados','nfe_robo_notas'] loop
    foreach papel in array array['anon','authenticated','service_role'] loop
      if exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
        where has_table_privilege(papel, 'private.' || tabela, p)) then raise exception 'Privilégio indevido nas tabelas do robô.'; end if;
    end loop;
  end loop;
end;
$$;

do $$
declare tarefa record;
begin
  for tarefa in select jobid from cron.job where jobname = 'notas-focus' loop perform cron.unschedule(tarefa.jobid); end loop;
end;
$$;
select cron.schedule('notas-focus', '17 */2 * * *', $command$
  select net.http_post(
    url := 'https://gohluceldchoitihrimw.supabase.co/functions/v1/notas-focus',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notas-focus-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'notas_focus_cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 150000);
$command$);
commit;
