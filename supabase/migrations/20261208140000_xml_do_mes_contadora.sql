-- XML do mês: guarda fiscal separada da decisão de gerar conta a pagar.
-- Definições preservadas das migrations 20261120131500 e 20261203170143.
begin;
alter table public.payable_nfe_inbox add column payment_kind text not null default 'a_pagar'
  check (payment_kind in ('a_pagar','sem_pagamento')),
  add constraint payable_nfe_inbox_payment_complete check (payment_kind <> 'sem_pagamento' or document_state = 'xml_completo');
create or replace function private.payable_nfe_inbox_guarda() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'O XML original da nota fica guardado e não pode ser apagado nem trocado.';
  end if;
  if new.nfe_key is distinct from old.nfe_key
    or new.recipient_cnpj is distinct from old.recipient_cnpj
    or new.source is distinct from old.source
    or new.received_at is distinct from old.received_at
    or new.received_by is distinct from old.received_by
    or (old.xml_attached_by is not null and new.xml_attached_by is distinct from old.xml_attached_by)
    or (old.xml_attached_at is not null and new.xml_attached_at is distinct from old.xml_attached_at)
    or (new.payment_kind is distinct from old.payment_kind and
      (old.xml_content is not null or new.xml_content is null))
    or (old.xml_content is not null and new.xml_content is distinct from old.xml_content) then
    raise exception 'O XML original da nota fica guardado e não pode ser apagado nem trocado.';
  end if;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create or replace function private.nfe_inbox_ler_xml(p_xml text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  doc xml;
  pagamento text := 'a_pagar';
  nota record;
  chave text;
  motivo text;
  mensagem text;
  protocolo_chave text;
  protocolo_status text;
  emitente text;
  documento_chave text;
  tem_protocolo boolean;
  emissao timestamptz;
  valor numeric(12,2);
  soma integer := 0;
  resto integer;
  digito integer;
  i integer;
begin
  if nullif(trim(p_xml), '') is null then
    motivo := 'arquivo_vazio'; mensagem := 'O arquivo está vazio.';
  elsif length(p_xml) > 2000000 then
    motivo := 'grande_demais'; mensagem := 'O arquivo passa do limite de 2.000.000 de caracteres.';
  elsif p_xml ~* '<!(DOCTYPE|ENTITY)' then
    motivo := 'ilegivel'; mensagem := 'Este XML contém uma declaração não permitida.';
  else
    begin
      doc := xmlparse(document ltrim(p_xml, chr(65279) || E' \t\r\n'));
    exception when others then
      motivo := 'ilegivel'; mensagem := 'Não deu para ler este arquivo como XML.';
    end;
  end if;
  if motivo is not null then
    return jsonb_build_object('ok', false, 'motivo', motivo, 'mensagem', mensagem);
  end if;

  -- XMLTABLE usa XPath relativo à primeira infNFe, com ou sem prefixo de namespace.
  -- Colunas text também decodificam entidades XML nos nomes das empresas.
  select * into nota from xmltable('(//*[local-name()="infNFe"])[1]' passing doc columns
    id text path '@Id',
    modelo text path '*[local-name()="ide"]/*[local-name()="mod"]',
    ambiente text path '*[local-name()="ide"]/*[local-name()="tpAmb"]',
    uf text path '*[local-name()="ide"]/*[local-name()="cUF"]',
    processo_emissao text path '*[local-name()="ide"]/*[local-name()="procEmi"]',
    avulsa_cnpj text path '*[local-name()="avulsa"]/*[local-name()="CNPJ"]',
    cnpj text path '*[local-name()="emit"]/*[local-name()="CNPJ"]',
    cpf text path '*[local-name()="emit"]/*[local-name()="CPF"]',
    nome text path '*[local-name()="emit"]/*[local-name()="xNome"]',
    serie text path '*[local-name()="ide"]/*[local-name()="serie"]',
    numero text path '*[local-name()="ide"]/*[local-name()="nNF"]',
    tipo_emissao text path '*[local-name()="ide"]/*[local-name()="tpEmis"]',
    codigo text path '*[local-name()="ide"]/*[local-name()="cNF"]',
    dv text path '*[local-name()="ide"]/*[local-name()="cDV"]',
    destinatario text path '*[local-name()="dest"]/*[local-name()="CNPJ"]',
    nome_destinatario text path '*[local-name()="dest"]/*[local-name()="xNome"]',
    dh_emi text path '*[local-name()="ide"]/*[local-name()="dhEmi"]',
    d_emi text path '*[local-name()="ide"]/*[local-name()="dEmi"]',
    total text path '*[local-name()="total"]/*[local-name()="ICMSTot"]/*[local-name()="vNF"]'
  );
  if not found then
    if cardinality(xpath('//*[local-name()="NFS" or local-name()="NFSe" or local-name()="Nfse" or local-name()="CompNfse" or local-name()="infNFSe" or local-name()="infNFS"]', doc)) > 0 then
      motivo := 'nota_servico'; mensagem := 'É uma nota de serviço (NFS-e). Ela entra numa fase futura, não por esta caixa.';
    elsif cardinality(xpath('//*[local-name()="infEvento"] | /*[local-name()="procEventoNFe" or local-name()="evento" or local-name()="envEvento" or local-name()="retEnvEvento"]', doc)) > 0 then
      motivo := 'evento'; mensagem := 'Este arquivo é um evento da nota (cancelamento, carta de correção ou ciência), não a nota.';
    else
      motivo := 'nao_e_nfe'; mensagem := 'Este arquivo não contém uma NF-e.';
    end if;
  else
    chave := case when left(nota.id, 3) = 'NFe' then substring(nota.id from 4) else nota.id end;
    if chave is null or chave !~ '^[0-9]{44}$' then
      motivo := 'chave_incoerente'; mensagem := 'A chave da nota precisa ter 44 dígitos.';
    elsif nota.modelo is distinct from '55' then
      motivo := 'modelo'; mensagem := 'Modelo ' || coalesce(nota.modelo, 'não informado') || ': só entram NF-e modelo 55; cupom 65 fica fora.';
    elsif nota.ambiente is distinct from '1' then
      motivo := 'homologacao'; mensagem := 'Nota de teste (homologação): não vale como compra.';
    else
      for i in 1..43 loop
        soma := soma + substring(chave from i for 1)::integer * (2 + ((43 - i) % 8));
      end loop;
      resto := soma % 11;
      digito := case when resto in (0, 1) then 0 else 11 - resto end;
      emitente := coalesce(nota.cnpj, '000' || nota.cpf);
      -- Na avulsa a chave identifica o órgão; o emitente guardado continua sendo o vendedor.
      documento_chave := case when nota.processo_emissao in ('1', '2') and nota.avulsa_cnpj is not null
        then nota.avulsa_cnpj else emitente end;
      select x.chave, x.status into protocolo_chave, protocolo_status
      from xmltable('(//*[local-name()="protNFe"]/*[local-name()="infProt"])[1]' passing doc columns
        chave text path '*[local-name()="chNFe"]', status text path '*[local-name()="cStat"]') x;
      tem_protocolo := found;
      if emitente is null or emitente !~ '^[0-9]{14}$'
        or documento_chave is null or documento_chave !~ '^[0-9]{14}$'
        or nota.uf is null or nota.uf !~ '^[0-9]{2}$'
        or nota.serie is null or nota.serie !~ '^[0-9]{1,3}$'
        or nota.numero is null or nota.numero !~ '^[0-9]{1,9}$'
        or nota.tipo_emissao is null or nota.tipo_emissao !~ '^[0-9]$'
        or nota.codigo is null or nota.codigo !~ '^[0-9]{1,8}$'
        or nota.dv is null or nota.dv !~ '^[0-9]$'
        or substring(chave from 1 for 2) <> nota.uf
        or substring(chave from 7 for 14) <> documento_chave
        or substring(chave from 21 for 2) <> nota.modelo
        or substring(chave from 23 for 3) <> lpad(nota.serie, 3, '0')
        or substring(chave from 26 for 9) <> lpad(nota.numero, 9, '0')
        or substring(chave from 35 for 1) <> nota.tipo_emissao
        or substring(chave from 36 for 8) <> lpad(nota.codigo, 8, '0')
        or right(chave, 1) <> nota.dv or right(chave, 1)::integer <> digito
        or (tem_protocolo and protocolo_chave is distinct from chave) then
        motivo := 'chave_incoerente'; mensagem := 'A chave da nota não confere com os dados do XML.';
      elsif not tem_protocolo then
        motivo := 'sem_protocolo'; mensagem := 'O XML não traz a autorização da SEFAZ. Peça ao fornecedor o XML autorizado, com o protocolo.';
      elsif protocolo_status is null or protocolo_status not in ('100', '150') then
        motivo := 'nao_autorizada'; mensagem := 'A nota não está autorizada: código ' || coalesce(protocolo_status, 'não informado') || '.';
      elsif nullif(trim(nota.destinatario), '') is null then
        motivo := 'sem_destinatario'; mensagem := 'A nota não informa o CNPJ do destinatário.';
      elsif not exists (select 1 from private.nfe_group_companies c where c.cnpj = nota.destinatario) then
        motivo := 'destinatario_fora';
        mensagem := 'Destinatário ' || case when nota.destinatario ~ '^[0-9]{14}$' then
          substring(nota.destinatario from 1 for 2) || '.' || substring(nota.destinatario from 3 for 3) || '.' ||
          substring(nota.destinatario from 6 for 3) || '/' || substring(nota.destinatario from 9 for 4) || '-' || right(nota.destinatario, 2)
          else left(nota.destinatario, 20) end || ' (' || left(coalesce(nota.nome_destinatario, 'sem nome'), 80) ||
          '). Só entram notas da RGF, da SF, da PAES & ART e da antiga final 64.';
      else
        begin
          if nota.dh_emi is not null then
            if nota.dh_emi !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' then raise exception 'data'; end if;
            emissao := nota.dh_emi::timestamptz;
          else
            if nota.d_emi is null or nota.d_emi !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'data'; end if;
            emissao := nota.d_emi::date::timestamp at time zone 'America/Sao_Paulo';
          end if;
        exception when others then
          motivo := 'ilegivel'; mensagem := 'A data de emissão da nota não pôde ser lida.';
        end;
        if motivo is null and nullif(trim(nota.nome), '') is null then
          motivo := 'ilegivel'; mensagem := 'O nome do emitente da nota não pôde ser lido.';
        end if;
        if motivo is null then
          begin
            if nota.total is null or nota.total !~ '^[0-9]+([.][0-9]{1,2})?$' then raise exception 'valor'; end if;
            valor := nota.total::numeric;
          exception when others then
            motivo := 'ilegivel'; mensagem := 'O valor total da nota não pôde ser lido.';
          end;
        end if;
        if motivo is null and (
          cardinality(xpath('(//*[local-name()="infNFe"])[1]/*[local-name()="det"]', doc)) = 0
          or cardinality(xpath('(//*[local-name()="infNFe"])[1]/*[local-name()="det"][not(*[local-name()="prod"])]', doc)) > 0
        ) then
          motivo := 'ilegivel'; mensagem := 'A nota não traz os itens completos e não pode ser conferida.';
        end if;
        if motivo is null and (
          select count(*) > 0 and bool_and(coalesce(p.codigo, '') = '90')
          from xmltable('//*[local-name()="detPag"]' passing doc columns
            codigo text path 'normalize-space(*[local-name()="tPag"])') p
        ) then
          pagamento := 'sem_pagamento';
        end if;
        if motivo is null then
          return jsonb_build_object('ok', true, 'chave', chave, 'recipient_cnpj', nota.destinatario,
            'emitter_cnpj', emitente, 'emitter_name', trim(nota.nome),
            'numero', coalesce(nullif(ltrim(nota.numero, '0'), ''), '0'),
            'serie', coalesce(nullif(ltrim(nota.serie, '0'), ''), '0'), 'issued_at', emissao, 'total_value', valor,
            'payment_kind', pagamento);
        end if;
      end if;
    end if;
  end if;
  return jsonb_build_object('ok', false, 'motivo', motivo, 'mensagem', mensagem, 'chave', chave);
exception when others then
  -- XML bem formado ainda pode ter campos repetidos ou conversões impossíveis.
  -- Nunca exponha SQLERRM nem deixe conteúdo ruim interromper o lote.
  return jsonb_build_object('ok', false, 'motivo', 'ilegivel', 'mensagem', 'Não deu para ler os campos desta nota.', 'chave', chave);
end;
$$;

create or replace function public.receive_nfe_inbox_xml(p_xml_content text, p_file_name text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  nota jsonb;
  registro public.payable_nfe_inbox%rowtype;
  resultado text;
  mensagem text;
begin
  if not private.current_user_can_payables('contas_pagar.importar_xml') then
    raise exception using errcode = '42501', message = 'Sem permissão para receber notas.';
  end if;
  nota := private.nfe_inbox_ler_xml(p_xml_content);
  if not (nota->>'ok')::boolean then
    return jsonb_build_object('resultado', 'recusada', 'motivo', nota->>'motivo', 'mensagem', nota->>'mensagem',
      'id', null, 'chave', nota->>'chave', 'numero', null, 'emitente', null, 'ja_no_erp', false);
  end if;
  insert into public.payable_nfe_inbox (nfe_key, recipient_cnpj, emitter_cnpj, nfe_number, nfe_series,
    emitter_name, issued_at, total_value, source, document_state, xml_content, original_file_name, received_by, xml_attached_by, xml_attached_at, payment_kind)
  values (nota->>'chave', nota->>'recipient_cnpj', nota->>'emitter_cnpj', nota->>'numero', nota->>'serie',
    nota->>'emitter_name', (nota->>'issued_at')::timestamptz, (nota->>'total_value')::numeric,
    'xml_manual', 'xml_completo', p_xml_content, left(p_file_name, 255), auth.uid(), auth.uid(), clock_timestamp(), nota->>'payment_kind')
  on conflict (nfe_key) do nothing returning * into registro;
  if found then
    resultado := 'entrou'; mensagem := 'Nota recebida para conferência.';
  else
    -- A trava também serializa dois XML que tentam completar o mesmo resumo.
    select * into registro from public.payable_nfe_inbox where nfe_key = nota->>'chave' for update;
    if registro.xml_content is null then
      if registro.recipient_cnpj is distinct from nota->>'recipient_cnpj'
        or registro.emitter_cnpj is distinct from nota->>'emitter_cnpj'
        or (registro.total_value is not null and registro.total_value is distinct from (nota->>'total_value')::numeric) then
        return jsonb_build_object('resultado', 'recusada', 'motivo', 'diverge_do_resumo',
          'mensagem', 'Este XML não confere com o resumo que a SEFAZ mandou para esta chave (destinatário, emitente ou valor). Nada foi gravado.',
          'id', null, 'chave', nota->>'chave', 'numero', nota->>'numero', 'emitente', nota->>'emitter_name',
          'ja_no_erp', exists (select 1 from public.payable_purchases p where p.nfe_key = nota->>'chave'));
      end if;
      update public.payable_nfe_inbox set xml_content = p_xml_content, document_state = 'xml_completo', payment_kind = nota->>'payment_kind',
        emitter_name = coalesce(registro.emitter_name, nota->>'emitter_name'),
        issued_at = coalesce(registro.issued_at, (nota->>'issued_at')::timestamptz),
        total_value = coalesce(registro.total_value, (nota->>'total_value')::numeric),
        original_file_name = coalesce(registro.original_file_name, left(p_file_name, 255)),
        xml_attached_by = coalesce(registro.xml_attached_by, auth.uid()),
        xml_attached_at = coalesce(registro.xml_attached_at, clock_timestamp())
      where id = registro.id;
      resultado := 'completou'; mensagem := 'XML anexado à nota que já estava na caixa.';
    else
      resultado := 'ja_existia'; mensagem := 'Esta nota já estava na caixa. O XML original foi preservado.';
    end if;
  end if;
  -- Repetido mantém a mensagem de repetido: nada novo foi guardado.
  if resultado <> 'ja_existia' and nota->>'payment_kind' = 'sem_pagamento' then
    mensagem := 'Sem pagamento: não gera conta a pagar. XML guardado para a contadora.';
  end if;
  return jsonb_build_object('resultado', resultado, 'motivo', null, 'mensagem', mensagem,
    'id', registro.id, 'chave', nota->>'chave', 'numero', nota->>'numero', 'emitente', nota->>'emitter_name',
    'ja_no_erp', exists (select 1 from public.payable_purchases p where p.nfe_key = nota->>'chave'));
end;
$$;

create or replace function public.notas_focus_gravar_xml(p_secret text, p_execucao uuid, p_chave text, p_xml text) returns jsonb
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
      emitter_name, issued_at, total_value, source, document_state, xml_content, received_by, xml_attached_at, payment_kind)
    values (p_chave, leitura->>'recipient_cnpj', leitura->>'emitter_cnpj', leitura->>'numero', leitura->>'serie',
      leitura->>'emitter_name', (leitura->>'issued_at')::timestamptz, (leitura->>'total_value')::numeric,
      'sefaz', 'xml_completo', p_xml, null, clock_timestamp(), leitura->>'payment_kind')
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
        update public.payable_nfe_inbox set xml_content = p_xml, document_state = 'xml_completo', payment_kind = leitura->>'payment_kind',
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

create or replace function public.list_nfe_inbox(p_limit integer default 300) returns table (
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
    case when estado.status = 'sem_pagamento' then 'Sem pagamento: não gera conta a pagar.'
      when estado.status = 'aguardando_xml' and r.chave is not null then case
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
    when i.payment_kind = 'sem_pagamento' then 'sem_pagamento'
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

create or replace function private.alarme_notas_recebidas(p_as_of timestamptz default now()) returns table (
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
      and i.payment_kind <> 'sem_pagamento'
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

-- Reabre exclusivamente a recusa antiga cujo arquivo ainda pode ser recuperado.
create function private.nfe_pacote_reabrir_sem_pagamento() returns integer
language plpgsql security definer set search_path = '' as $$
declare alteradas integer;
begin
  update private.nfe_robo_notas r set xml_estado = 'pendente', xml_motivo = null,
    xml_mensagem = null, xml_proxima_em = null, xml_tentativas = 0, atualizada_em = clock_timestamp()
  where r.xml_estado = 'recusado' and r.xml_motivo = 'sem_pagamento'
    and r.situacao = 'autorizada' and r.nfe_completa
    and not exists (select 1 from public.payable_nfe_inbox i where i.nfe_key = r.chave and i.xml_content is not null)
    and not exists (select 1 from public.payable_purchases p where p.nfe_key = r.chave);
  get diagnostics alteradas = row_count;
  return alteradas;
end;
$$;
-- A execução fica na migration seguinte, fora desta transação que segura a caixa.

create table private.nfe_pacote_geracoes (
  id uuid primary key default gen_random_uuid(),
  cnpj text not null references private.nfe_group_companies(cnpj),
  mes date not null check (extract(day from mes) = 1),
  numero integer not null check (numero > 0),
  gerado_por uuid not null references auth.users(id),
  gerado_em timestamptz not null default clock_timestamp(),
  corte_em timestamptz not null,
  total integer not null,
  com_xml integer not null,
  tamanho bigint not null,
  unique (cnpj, mes, numero)
);
create table private.nfe_pacote_itens (
  geracao_id uuid not null references private.nfe_pacote_geracoes(id),
  chave text not null check (chave ~ '^[0-9]{44}$'),
  sha256 text,
  tamanho bigint not null,
  situacao text not null,
  versao bigint not null,
  tem_xml boolean not null,
  primary key (geracao_id, chave)
);
alter table private.nfe_pacote_geracoes enable row level security;
alter table private.nfe_pacote_itens enable row level security;
revoke all on private.nfe_pacote_geracoes, private.nfe_pacote_itens from public, anon, authenticated, service_role;

create function private.nfe_pacote_aviso_xml(p_xml text, p_emissao timestamptz) returns text
language plpgsql immutable security definer set search_path = '' as $$
declare doc xml; data_hora text; data_dia text; emissao timestamptz;
begin
  if p_xml is null then return ''; end if;
  doc := xmlparse(document ltrim(p_xml, chr(65279) || E' \t\r\n'));
  select x.hora, x.dia into data_hora, data_dia
  from xmltable('(//*[local-name()="infNFe"])[1]' passing doc columns
    hora text path '*[local-name()="ide"]/*[local-name()="dhEmi"]',
    dia text path '*[local-name()="ide"]/*[local-name()="dEmi"]') x;
  emissao := case when data_hora is not null then data_hora::timestamptz
    else data_dia::date::timestamp at time zone 'America/Sao_Paulo' end;
  return case when emissao is distinct from p_emissao then 'Emissão do XML diverge da emissão guardada no ERP.' else '' end;
exception when others then return 'Não foi possível conferir a emissão dentro do XML.';
end;
$$;

-- A caixa prevalece por chave, inclusive na emissão. A situação fiscal vem da SEFAZ,
-- nunca do status da compra. Uma denegada só participa da lista.
create view private.nfe_pacote_notas as
with unificadas as (
  select i.nfe_key as chave, i.recipient_cnpj as cnpj, i.emitter_name as emitente,
    i.emitter_cnpj as emitente_cnpj, i.nfe_number as numero, i.nfe_series as serie,
    i.issued_at as emissao, i.total_value as valor,
    coalesce(r.situacao, case when i.document_state = 'xml_completo' then 'autorizada' else 'desconhecida' end) as situacao,
    i.payment_kind as pagamento,
    -- Só documento completo e conferido vai no pacote; ilegível fica só na lista.
    case when r.situacao = 'denegada' or i.document_state <> 'xml_completo' then null else i.xml_content end as xml,
    case when r.situacao = 'denegada' then 'Nota denegada: sem XML autorizado.'
      when i.document_state = 'ilegivel' then 'Documento ilegível.'
      when i.xml_content is null then coalesce(nullif(r.xml_mensagem, ''), nullif(r.ciencia_mensagem, ''),
        case when r.situacao = 'cancelada' then 'Nota cancelada sem XML guardado.'
          when i.document_state = 'ilegivel' then 'Documento ilegível.' else 'XML ainda não disponível no ERP.' end) end as motivo,
    i.source as origem, i.received_at as entrou_em, coalesce(r.versao, 0) as versao,
    private.nfe_pacote_aviso_xml(i.xml_content, i.issued_at) as aviso
  from public.payable_nfe_inbox i left join private.nfe_robo_notas r on r.chave = i.nfe_key
  union all
  select r.chave, r.cnpj, r.emitente_nome, substring(r.chave from 7 for 14),
    coalesce(nullif(ltrim(substring(r.chave from 26 for 9), '0'), ''), '0'),
    coalesce(nullif(ltrim(substring(r.chave from 23 for 3), '0'), ''), '0'),
    r.emitida_em, r.valor_total, r.situacao, 'a_pagar', null,
    case when r.situacao = 'denegada' then 'Nota denegada: sem XML autorizado.' else
      coalesce(nullif(r.xml_mensagem, ''), nullif(r.ciencia_mensagem, ''), 'XML ainda não disponível no ERP.') end,
    'sefaz', r.vista_em, r.versao, ''
  from private.nfe_robo_notas r where not exists (select 1 from public.payable_nfe_inbox i where i.nfe_key = r.chave)
)
select u.*, date_trunc('month', emissao at time zone 'America/Sao_Paulo')::date as mes,
  case when xml is not null then encode(extensions.digest(convert_to(xml, 'UTF8'), 'sha256'), 'hex') end as sha256,
  coalesce(octet_length(convert_to(xml, 'UTF8')), 0) as tamanho, xml is not null as tem_xml
from unificadas u;
revoke all on private.nfe_pacote_notas from public, anon, authenticated, service_role;

create function private.nfe_pacote_validar_mes(p_mes date) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.current_user_can_payables('contas_pagar.importar_xml') then
    raise exception using errcode = '42501', message = 'Sem permissão para baixar XML do mês.';
  end if;
  if p_mes is null or extract(day from p_mes) <> 1 then raise exception 'Informe o primeiro dia de um mês válido.'; end if;
  if p_mes > date_trunc('month', now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'Não é possível gerar pacote de mês futuro.';
  end if;
end;
$$;

-- Uma única definição da comparação atende resumo, avisos e geração.
-- A versão da Focus muda a cada evento da nota (ciência, XML liberado), sem mudar
-- a situação fiscal: ela fica no histórico, mas não marca mudança para a contadora.
create function private.nfe_pacote_mudanca(p_existe boolean, p_tinha_xml boolean, p_tem_xml boolean,
  p_situacao_anterior text, p_situacao text, p_hash_anterior text, p_hash text) returns text
language sql immutable security definer set search_path = '' as $$
  select case when not p_existe then 'nova'
    else concat_ws('; ', case when not p_tinha_xml and p_tem_xml then 'XML acrescentado' end,
      case when p_situacao_anterior is distinct from p_situacao then 'situação mudou' end,
      case when p_tinha_xml and not p_tem_xml then 'XML retirado' end,
      case when p_tinha_xml and p_tem_xml and p_hash_anterior is distinct from p_hash then 'XML diferente' end) end;
$$;

create function private.nfe_pacote_mudaram(p_cnpj text, p_mes date, p_geracao uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from (
    select n.chave from private.nfe_pacote_notas n
    left join private.nfe_pacote_itens i on i.geracao_id = p_geracao and i.chave = n.chave
    where n.cnpj = p_cnpj and n.mes = p_mes and private.nfe_pacote_mudanca(i.chave is not null,
      i.tem_xml, n.tem_xml, i.situacao, n.situacao, i.sha256, n.sha256) <> ''
    union all
    select i.chave from private.nfe_pacote_itens i where i.geracao_id = p_geracao
      and not exists (select 1 from private.nfe_pacote_notas n where n.cnpj = p_cnpj and n.mes = p_mes and n.chave = i.chave)
  ) mudancas;
$$;

create function public.nfe_pacote_mes_resumo(p_mes date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare empresas jsonb; avisos jsonb;
begin
  perform private.nfe_pacote_validar_mes(p_mes);
  select coalesce(jsonb_agg(to_jsonb(e) order by e.sigla), '[]'::jsonb) into empresas from (
    select c.cnpj, coalesce(nullif(c.short_name, ''), c.cnpj) as sigla,
      count(*) as total, count(*) filter (where n.tem_xml) as com_xml,
      count(*) filter (where not n.tem_xml) as sem_xml,
      count(*) filter (where n.situacao = 'cancelada') as canceladas,
      count(*) filter (where n.situacao = 'denegada') as denegadas,
      count(*) filter (where n.pagamento = 'sem_pagamento') as sem_pagamento,
      -- O cadastro lista empresas elegíveis, não contém chave de ativação.
      -- Sem ler segredo, o último resultado informa se havia token configurado.
      (exists (select 1 from private.nfe_robo_empresas r where r.cnpj = c.cnpj) and
        coalesce((select r.resultado <> 'sem_token' from private.nfe_robo_resultados r
          where r.cnpj = c.cnpj order by r.registrado_em desc, r.execucao_id desc limit 1), false)) as robo_ligado,
      coalesce((select jsonb_agg(jsonb_build_object('numero', g.numero, 'gerado_em', g.gerado_em,
        'gerado_por', coalesce(p.display_name, 'Usuário do ERP')) order by g.numero desc)
        from private.nfe_pacote_geracoes g left join public.app_profiles p on p.user_id = g.gerado_por
        where g.cnpj = c.cnpj and g.mes = p_mes), '[]'::jsonb) as geracoes,
      case when ultima.id is null then 0 else private.nfe_pacote_mudaram(c.cnpj, p_mes, ultima.id) end as mudaram
    from private.nfe_pacote_notas n join private.nfe_group_companies c on c.cnpj = n.cnpj
    left join lateral (select g.id from private.nfe_pacote_geracoes g where g.cnpj = c.cnpj and g.mes = p_mes
      order by g.numero desc limit 1) ultima on true
    where n.mes = p_mes group by c.cnpj, c.short_name, ultima.id
  ) e;
  select jsonb_build_object('sem_data', (select count(*) from private.nfe_pacote_notas where emissao is null),
    'meses_alterados', coalesce((select jsonb_agg(to_jsonb(a) order by a.mes, a.sigla) from (
      select g.mes, c.short_name as sigla, g.gerado_em, private.nfe_pacote_mudaram(g.cnpj, g.mes, g.id) as mudaram
      from private.nfe_pacote_geracoes g join private.nfe_group_companies c on c.cnpj = g.cnpj
      where g.mes < p_mes and not exists (select 1 from private.nfe_pacote_geracoes nova
        where nova.cnpj = g.cnpj and nova.mes = g.mes and nova.numero > g.numero)
    ) a where a.mudaram > 0), '[]'::jsonb)) into avisos;
  return jsonb_build_object('empresas', empresas, 'avisos', avisos);
end;
$$;

-- Limites testáveis somente pelo dono do banco, nunca expostos pela Data API.
create function private.nfe_pacote_gerar(p_cnpj text, p_mes date, p_max_notas integer default 500,
  p_max_bytes bigint default 20971520) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare sigla text; anterior uuid; numero integer; geracao uuid; corte timestamptz; gerado timestamptz;
  notas jsonb; total integer; com_xml integer; tamanho bigint;
begin
  perform private.nfe_pacote_validar_mes(p_mes);
  -- Trava a empresa, inclusive quando ainda não há geração. Serializa o número.
  -- "no key update" não segura o robô nem o envio à mão: a chave estrangeira da
  -- caixa pede "key share", que convive com esta trava.
  select coalesce(nullif(c.short_name, ''), c.cnpj) into sigla from private.nfe_group_companies c
    where c.cnpj = p_cnpj for no key update;
  if not found then raise exception 'Empresa fora do grupo. Confira o CNPJ.'; end if;
  if p_max_notas is null or p_max_notas < 1 or p_max_notas > 500 or p_max_bytes is null or p_max_bytes < 1 or p_max_bytes > 20971520 then
    raise exception 'Limites inválidos para o pacote.';
  end if;
  select g.id, g.numero into anterior, numero from private.nfe_pacote_geracoes g
    where g.cnpj = p_cnpj and g.mes = p_mes order by g.numero desc limit 1;
  numero := coalesce(numero, 0) + 1;
  -- Rejeita volumes excessivos antes de agregar XML em memória. A conferência
  -- após a materialização abaixo cobre chegadas concorrentes entre as leituras.
  select count(*)::integer, coalesce(sum(n.tamanho), 0) into total, tamanho
    from private.nfe_pacote_notas n where n.cnpj = p_cnpj and n.mes = p_mes;
  if total > p_max_notas then raise exception 'O mês excede o limite de 500 notas. Nenhuma geração foi registrada.'; end if;
  if tamanho > p_max_bytes then raise exception 'O mês excede o limite de 20 MB de XML. Nenhuma geração foi registrada.'; end if;
  corte := clock_timestamp();
  -- Materializa uma vez: o conteúdo devolvido e o histórico usam os mesmos bytes.
  select coalesce(jsonb_agg((to_jsonb(n) - 'mes' - 'cnpj') || jsonb_build_object('mudanca',
      private.nfe_pacote_mudanca(i.chave is not null, i.tem_xml, n.tem_xml, i.situacao, n.situacao,
        i.sha256, n.sha256)) order by n.chave), '[]'::jsonb),
    count(*)::integer, count(*) filter (where n.tem_xml)::integer, coalesce(sum(n.tamanho), 0)
    into notas, total, com_xml, tamanho
  from private.nfe_pacote_notas n left join private.nfe_pacote_itens i on i.geracao_id = anterior and i.chave = n.chave
  where n.cnpj = p_cnpj and n.mes = p_mes;
  if total > p_max_notas then raise exception 'O mês excede o limite de 500 notas. Nenhuma geração foi registrada.'; end if;
  if tamanho > p_max_bytes then raise exception 'O mês excede o limite de 20 MB de XML. Nenhuma geração foi registrada.'; end if;
  if total = 0 then raise exception 'Nenhuma nota desta empresa com emissão no mês escolhido.'; end if;
  insert into private.nfe_pacote_geracoes(cnpj, mes, numero, gerado_por, corte_em, total, com_xml, tamanho)
    values (p_cnpj, p_mes, numero, auth.uid(), corte, total, com_xml, tamanho)
    returning id, gerado_em into geracao, gerado;
  insert into private.nfe_pacote_itens(geracao_id, chave, sha256, tamanho, situacao, versao, tem_xml)
    select geracao, n.chave, n.sha256, n.tamanho, n.situacao, n.versao, n.tem_xml
    from jsonb_to_recordset(notas) n(chave text, sha256 text, tamanho bigint, situacao text, versao bigint, tem_xml boolean);
  return jsonb_build_object('cnpj', p_cnpj, 'sigla', sigla, 'mes', p_mes, 'geracao', numero,
    'gerado_em', gerado, 'corte_em', corte, 'notas', notas);
end;
$$;
create function public.nfe_pacote_mes_gerar(p_cnpj text, p_mes date) returns jsonb
language sql security definer set search_path = '' as $$
  select private.nfe_pacote_gerar(p_cnpj, p_mes);
$$;

-- Fixa e verifica privilégios efetivos; não depende de defaults do ambiente.
do $$
declare f record; papel text; tabela text; permitido boolean;
begin
  for f in select p.oid::regprocedure as assinatura, n.nspname as esquema, p.proname as nome
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname in ('nfe_pacote_mes_resumo','nfe_pacote_mes_gerar',
      'list_nfe_inbox','receive_nfe_inbox_xml','notas_focus_gravar_xml'))
      or (n.nspname = 'private' and (p.proname like 'nfe_pacote_%' or p.proname in
        ('payable_nfe_inbox_guarda','nfe_inbox_ler_xml','alarme_notas_recebidas')))
  loop
    execute format('alter function %s owner to postgres', f.assinatura);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.assinatura);
    if f.esquema = 'public' then
      execute format('grant execute on function %s to %I', f.assinatura,
        case when f.nome = 'notas_focus_gravar_xml' then 'service_role' else 'authenticated' end);
    end if;
    if exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where p.oid = f.assinatura and a.grantee = 0 and a.privilege_type = 'EXECUTE') then
      raise exception 'PUBLIC não pode executar funções do pacote de XML.';
    end if;
    foreach papel in array array['anon','authenticated','service_role'] loop
      permitido := f.esquema = 'public' and ((f.nome = 'notas_focus_gravar_xml' and papel = 'service_role')
        or (f.nome <> 'notas_focus_gravar_xml' and papel = 'authenticated'));
      if has_function_privilege(papel, f.assinatura, 'EXECUTE') is distinct from permitido then
        raise exception 'Privilégio indevido nas funções do pacote de XML.';
      end if;
    end loop;
  end loop;
  foreach tabela in array array['nfe_pacote_geracoes','nfe_pacote_itens','nfe_pacote_notas'] loop
    execute format('alter %s private.%I owner to postgres', case when tabela = 'nfe_pacote_notas' then 'view' else 'table' end, tabela);
    foreach papel in array array['anon','authenticated','service_role'] loop
      if exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
        where has_table_privilege(papel, 'private.' || tabela, p)) then
        raise exception 'Privilégio indevido nas tabelas do pacote de XML.';
      end if;
    end loop;
  end loop;
end;
$$;
commit;
