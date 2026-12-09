-- Dados inteiramente fictícios; o seed pode estar presente. Nenhuma contagem depende de caixa vazia.
begin;
create extension if not exists pgtap with schema extensions;
select plan(215);
do $$ begin
  perform set_config('test.robo_secret', (select decrypted_secret from vault.decrypted_secrets where name='notas_focus_cron_secret'), true);
end; $$;
create temp table robo_fixture(n integer primary key, chave text, xml_text text);
insert into robo_fixture(n, chave)
select n, primeiros || case when soma % 11 < 2 then 0 else 11 - soma % 11 end::text
from generate_series(1, 28) n
cross join lateral (select '4326119500000000019955001' || lpad((830000+n)::text,9,'0') || '198300001' as primeiros) b
cross join lateral (select sum(substring(b.primeiros from i for 1)::integer * (2 + (43-i) % 8))::integer as soma from generate_series(1,43) i) d;
update robo_fixture set xml_text = '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe' || chave || '">' ||
  '<ide><cUF>43</cUF><mod>55</mod><serie>1</serie><nNF>' || (830000+n) || '</nNF><tpEmis>1</tpEmis><cNF>98300001</cNF><cDV>' || right(chave,1) || '</cDV><tpAmb>1</tpAmb><dhEmi>2026-11-25T10:00:00-03:00</dhEmi></ide>' ||
  '<emit><CNPJ>95000000000199</CNPJ><xNome>[TESTE] Robô fiscal</xNome></emit><dest><CNPJ>55800425000177</CNPJ></dest>' ||
  '<det nItem="1"><prod><cProd>TESTE</cProd><xProd>[TESTE] Item</xProd></prod></det><total><ICMSTot><vNF>10.00</vNF></ICMSTot></total></infNFe></NFe>' ||
  '<protNFe><infProt><chNFe>' || chave || '</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>';
-- Na avulsa, a chave identifica o órgão e o emitente do XML é o vendedor.
update robo_fixture set xml_text = replace(replace(xml_text,
  '</ide>', '<procEmi>1</procEmi></ide>'),
  '<emit><CNPJ>95000000000199</CNPJ>',
  '<avulsa><CNPJ>95000000000199</CNPJ></avulsa><emit><CNPJ>95000000000270</CNPJ>')
where n=21;
create function pg_temp.robo_doc(p_n integer, p_versao bigint) returns jsonb language sql as $$
  select jsonb_build_object('chave', chave, 'cnpj_destinatario','55800425000177', 'nome_emitente','[TESTE] Robô fiscal',
    'valor_total','10.00','data_emissao','2026-11-25T10:00:00-03:00','situacao','autorizada',
    'manifestacao',null,'nfe_completa',false,'versao',p_versao) from robo_fixture where n=p_n;
$$;
grant select on robo_fixture to service_role, authenticated;
insert into auth.users(id, instance_id, aud, role, email, created_at, updated_at) values
  ('98200000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','robo-financeiro@example.com',now(),now()),
  ('98200000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','robo-catalogo@example.com',now(),now());
insert into public.app_profiles(user_id,display_name,role,store,active,allowed_routes) values
  ('98200000-0000-4000-8000-000000000001','[TESTE] Robô financeiro','financeiro','jc',true,'[]'),
  ('98200000-0000-4000-8000-000000000002','[TESTE] Robô catálogo','financeiro','jc',true,'[]');
insert into public.app_user_permissions(user_id,permission_key,scope) values
  ('98200000-0000-4000-8000-000000000001','contas_pagar.importar_xml','jc'),
  ('98200000-0000-4000-8000-000000000001','contas_pagar.acessar','jc'),
  ('98200000-0000-4000-8000-000000000002','contas_pagar.acessar','jc');


select ok((select relrowsecurity from pg_class where oid='private.nfe_robo_empresas'::regclass), 'private.nfe_robo_empresas tem RLS');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('anon','private.nfe_robo_empresas',p)), 'private.nfe_robo_empresas sem acesso direto de anon');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('authenticated','private.nfe_robo_empresas',p)), 'private.nfe_robo_empresas sem acesso direto de authenticated');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('service_role','private.nfe_robo_empresas',p)), 'private.nfe_robo_empresas sem acesso direto de service_role');

select ok((select relrowsecurity from pg_class where oid='private.nfe_robo_execucoes'::regclass), 'private.nfe_robo_execucoes tem RLS');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('anon','private.nfe_robo_execucoes',p)), 'private.nfe_robo_execucoes sem acesso direto de anon');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('authenticated','private.nfe_robo_execucoes',p)), 'private.nfe_robo_execucoes sem acesso direto de authenticated');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('service_role','private.nfe_robo_execucoes',p)), 'private.nfe_robo_execucoes sem acesso direto de service_role');

select ok((select relrowsecurity from pg_class where oid='private.nfe_robo_resultados'::regclass), 'private.nfe_robo_resultados tem RLS');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('anon','private.nfe_robo_resultados',p)), 'private.nfe_robo_resultados sem acesso direto de anon');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('authenticated','private.nfe_robo_resultados',p)), 'private.nfe_robo_resultados sem acesso direto de authenticated');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('service_role','private.nfe_robo_resultados',p)), 'private.nfe_robo_resultados sem acesso direto de service_role');

select ok((select relrowsecurity from pg_class where oid='private.nfe_robo_notas'::regclass), 'private.nfe_robo_notas tem RLS');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('anon','private.nfe_robo_notas',p)), 'private.nfe_robo_notas sem acesso direto de anon');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('authenticated','private.nfe_robo_notas',p)), 'private.nfe_robo_notas sem acesso direto de authenticated');

select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p where has_table_privilege('service_role','private.nfe_robo_notas',p)), 'private.nfe_robo_notas sem acesso direto de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='public.notas_focus_iniciar(text)'::regprocedure), 'public.notas_focus_iniciar(text) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.notas_focus_iniciar(text)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'public.notas_focus_iniciar(text) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','public.notas_focus_iniciar(text)','EXECUTE'), 'public.notas_focus_iniciar(text) privilégio de anon');

select ok(not has_function_privilege('authenticated','public.notas_focus_iniciar(text)','EXECUTE'), 'public.notas_focus_iniciar(text) privilégio de authenticated');

select ok(has_function_privilege('service_role','public.notas_focus_iniciar(text)','EXECUTE'), 'public.notas_focus_iniciar(text) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='public.notas_focus_registrar_pagina(text,uuid,text,jsonb)'::regprocedure), 'public.notas_focus_registrar_pagina(text,uuid,text,jsonb) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.notas_focus_registrar_pagina(text,uuid,text,jsonb)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'public.notas_focus_registrar_pagina(text,uuid,text,jsonb) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','public.notas_focus_registrar_pagina(text,uuid,text,jsonb)','EXECUTE'), 'public.notas_focus_registrar_pagina(text,uuid,text,jsonb) privilégio de anon');

select ok(not has_function_privilege('authenticated','public.notas_focus_registrar_pagina(text,uuid,text,jsonb)','EXECUTE'), 'public.notas_focus_registrar_pagina(text,uuid,text,jsonb) privilégio de authenticated');

select ok(has_function_privilege('service_role','public.notas_focus_registrar_pagina(text,uuid,text,jsonb)','EXECUTE'), 'public.notas_focus_registrar_pagina(text,uuid,text,jsonb) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='public.notas_focus_pendencias(text,uuid,text,integer)'::regprocedure), 'public.notas_focus_pendencias(text,uuid,text,integer) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.notas_focus_pendencias(text,uuid,text,integer)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'public.notas_focus_pendencias(text,uuid,text,integer) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','public.notas_focus_pendencias(text,uuid,text,integer)','EXECUTE'), 'public.notas_focus_pendencias(text,uuid,text,integer) privilégio de anon');

select ok(not has_function_privilege('authenticated','public.notas_focus_pendencias(text,uuid,text,integer)','EXECUTE'), 'public.notas_focus_pendencias(text,uuid,text,integer) privilégio de authenticated');

select ok(has_function_privilege('service_role','public.notas_focus_pendencias(text,uuid,text,integer)','EXECUTE'), 'public.notas_focus_pendencias(text,uuid,text,integer) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='public.notas_focus_registrar_ciencia(text,uuid,text,text,text)'::regprocedure), 'public.notas_focus_registrar_ciencia(text,uuid,text,text,text) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.notas_focus_registrar_ciencia(text,uuid,text,text,text)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'public.notas_focus_registrar_ciencia(text,uuid,text,text,text) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','public.notas_focus_registrar_ciencia(text,uuid,text,text,text)','EXECUTE'), 'public.notas_focus_registrar_ciencia(text,uuid,text,text,text) privilégio de anon');

select ok(not has_function_privilege('authenticated','public.notas_focus_registrar_ciencia(text,uuid,text,text,text)','EXECUTE'), 'public.notas_focus_registrar_ciencia(text,uuid,text,text,text) privilégio de authenticated');

select ok(has_function_privilege('service_role','public.notas_focus_registrar_ciencia(text,uuid,text,text,text)','EXECUTE'), 'public.notas_focus_registrar_ciencia(text,uuid,text,text,text) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='public.notas_focus_gravar_xml(text,uuid,text,text)'::regprocedure), 'public.notas_focus_gravar_xml(text,uuid,text,text) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.notas_focus_gravar_xml(text,uuid,text,text)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'public.notas_focus_gravar_xml(text,uuid,text,text) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','public.notas_focus_gravar_xml(text,uuid,text,text)','EXECUTE'), 'public.notas_focus_gravar_xml(text,uuid,text,text) privilégio de anon');

select ok(not has_function_privilege('authenticated','public.notas_focus_gravar_xml(text,uuid,text,text)','EXECUTE'), 'public.notas_focus_gravar_xml(text,uuid,text,text) privilégio de authenticated');

select ok(has_function_privilege('service_role','public.notas_focus_gravar_xml(text,uuid,text,text)','EXECUTE'), 'public.notas_focus_gravar_xml(text,uuid,text,text) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='public.notas_focus_registrar_falha_xml(text,uuid,text,text)'::regprocedure), 'public.notas_focus_registrar_falha_xml(text,uuid,text,text) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.notas_focus_registrar_falha_xml(text,uuid,text,text)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'public.notas_focus_registrar_falha_xml(text,uuid,text,text) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','public.notas_focus_registrar_falha_xml(text,uuid,text,text)','EXECUTE'), 'public.notas_focus_registrar_falha_xml(text,uuid,text,text) privilégio de anon');

select ok(not has_function_privilege('authenticated','public.notas_focus_registrar_falha_xml(text,uuid,text,text)','EXECUTE'), 'public.notas_focus_registrar_falha_xml(text,uuid,text,text) privilégio de authenticated');

select ok(has_function_privilege('service_role','public.notas_focus_registrar_falha_xml(text,uuid,text,text)','EXECUTE'), 'public.notas_focus_registrar_falha_xml(text,uuid,text,text) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='public.notas_focus_finalizar(text,uuid,jsonb)'::regprocedure), 'public.notas_focus_finalizar(text,uuid,jsonb) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='public.notas_focus_finalizar(text,uuid,jsonb)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'public.notas_focus_finalizar(text,uuid,jsonb) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','public.notas_focus_finalizar(text,uuid,jsonb)','EXECUTE'), 'public.notas_focus_finalizar(text,uuid,jsonb) privilégio de anon');

select ok(not has_function_privilege('authenticated','public.notas_focus_finalizar(text,uuid,jsonb)','EXECUTE'), 'public.notas_focus_finalizar(text,uuid,jsonb) privilégio de authenticated');

select ok(has_function_privilege('service_role','public.notas_focus_finalizar(text,uuid,jsonb)','EXECUTE'), 'public.notas_focus_finalizar(text,uuid,jsonb) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='private.notas_focus_segredo_valido(text)'::regprocedure), 'private.notas_focus_segredo_valido(text) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='private.notas_focus_segredo_valido(text)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'private.notas_focus_segredo_valido(text) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','private.notas_focus_segredo_valido(text)','EXECUTE'), 'private.notas_focus_segredo_valido(text) privilégio de anon');

select ok(not has_function_privilege('authenticated','private.notas_focus_segredo_valido(text)','EXECUTE'), 'private.notas_focus_segredo_valido(text) privilégio de authenticated');

select ok(not has_function_privilege('service_role','private.notas_focus_segredo_valido(text)','EXECUTE'), 'private.notas_focus_segredo_valido(text) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='private.nfe_robo_chave_ok(text)'::regprocedure), 'private.nfe_robo_chave_ok(text) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='private.nfe_robo_chave_ok(text)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'private.nfe_robo_chave_ok(text) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','private.nfe_robo_chave_ok(text)','EXECUTE'), 'private.nfe_robo_chave_ok(text) privilégio de anon');

select ok(not has_function_privilege('authenticated','private.nfe_robo_chave_ok(text)','EXECUTE'), 'private.nfe_robo_chave_ok(text) privilégio de authenticated');

select ok(not has_function_privilege('service_role','private.nfe_robo_chave_ok(text)','EXECUTE'), 'private.nfe_robo_chave_ok(text) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='private.nfe_robo_exigir_rodada(uuid)'::regprocedure), 'private.nfe_robo_exigir_rodada(uuid) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='private.nfe_robo_exigir_rodada(uuid)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'private.nfe_robo_exigir_rodada(uuid) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','private.nfe_robo_exigir_rodada(uuid)','EXECUTE'), 'private.nfe_robo_exigir_rodada(uuid) privilégio de anon');

select ok(not has_function_privilege('authenticated','private.nfe_robo_exigir_rodada(uuid)','EXECUTE'), 'private.nfe_robo_exigir_rodada(uuid) privilégio de authenticated');

select ok(not has_function_privilege('service_role','private.nfe_robo_exigir_rodada(uuid)','EXECUTE'), 'private.nfe_robo_exigir_rodada(uuid) privilégio de service_role');

select ok((select prosecdef and proconfig @> array['search_path=""'] and pg_get_userbyid(proowner)='postgres' from pg_proc where oid='private.alarme_notas_recebidas(timestamp with time zone)'::regprocedure), 'private.alarme_notas_recebidas(timestamp with time zone) execução protegida');

select ok(not exists (select 1 from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid='private.alarme_notas_recebidas(timestamp with time zone)'::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'), 'private.alarme_notas_recebidas(timestamp with time zone) PUBLIC bloqueado');

select ok(not has_function_privilege('anon','private.alarme_notas_recebidas(timestamp with time zone)','EXECUTE'), 'private.alarme_notas_recebidas(timestamp with time zone) privilégio de anon');

select ok(not has_function_privilege('authenticated','private.alarme_notas_recebidas(timestamp with time zone)','EXECUTE'), 'private.alarme_notas_recebidas(timestamp with time zone) privilégio de authenticated');

select ok(not has_function_privilege('service_role','private.alarme_notas_recebidas(timestamp with time zone)','EXECUTE'), 'private.alarme_notas_recebidas(timestamp with time zone) privilégio de service_role');

select ok((select schedule='17 */2 * * *' and command like '%https://gohluceldchoitihrimw.supabase.co/functions/v1/notas-focus%' and command like '%vault.decrypted_secrets%' and command not like '%' || current_setting('test.robo_secret') || '%' from cron.job where jobname='notas-focus'), 'cron consulta o cofre, sem segredo escrito');

select ok((select bool_and(private.nfe_robo_chave_ok(chave)) from robo_fixture), 'dígitos das chaves calculados no próprio teste');

select ok(not private.nfe_robo_chave_ok(null) and not private.nfe_robo_chave_ok('1'), 'chaves nula e curta são inválidas');

set local role service_role;

select throws_ok('select public.notas_focus_iniciar(''segredo-ficticio-errado'')', '42501', 'Chamada não autorizada.', 'iniciar recusa segredo ''segredo-ficticio-errado''');

select throws_ok('select public.notas_focus_iniciar(null)', '42501', 'Chamada não autorizada.', 'iniciar recusa segredo null');

select throws_ok('select public.notas_focus_registrar_pagina(''segredo-ficticio-errado'', ''00000000-0000-4000-8000-000000000001''::uuid, ''55800425000177'', ''[]''::jsonb)', '42501', 'Chamada não autorizada.', 'registrar_pagina recusa segredo ''segredo-ficticio-errado''');

select throws_ok('select public.notas_focus_registrar_pagina(null, ''00000000-0000-4000-8000-000000000001''::uuid, ''55800425000177'', ''[]''::jsonb)', '42501', 'Chamada não autorizada.', 'registrar_pagina recusa segredo null');

select throws_ok('select public.notas_focus_pendencias(''segredo-ficticio-errado'', ''00000000-0000-4000-8000-000000000001''::uuid, ''55800425000177'', 60)', '42501', 'Chamada não autorizada.', 'pendencias recusa segredo ''segredo-ficticio-errado''');

select throws_ok('select public.notas_focus_pendencias(null, ''00000000-0000-4000-8000-000000000001''::uuid, ''55800425000177'', 60)', '42501', 'Chamada não autorizada.', 'pendencias recusa segredo null');

select throws_ok('select public.notas_focus_registrar_ciencia(''segredo-ficticio-errado'', ''00000000-0000-4000-8000-000000000001''::uuid, (select chave from robo_fixture where n=1), ''registrada'', null)', '42501', 'Chamada não autorizada.', 'registrar_ciencia recusa segredo ''segredo-ficticio-errado''');

select throws_ok('select public.notas_focus_registrar_ciencia(null, ''00000000-0000-4000-8000-000000000001''::uuid, (select chave from robo_fixture where n=1), ''registrada'', null)', '42501', 'Chamada não autorizada.', 'registrar_ciencia recusa segredo null');

select throws_ok('select public.notas_focus_gravar_xml(''segredo-ficticio-errado'', ''00000000-0000-4000-8000-000000000001''::uuid, (select chave from robo_fixture where n=1), ''<nfeProc/>'')', '42501', 'Chamada não autorizada.', 'gravar_xml recusa segredo ''segredo-ficticio-errado''');

select throws_ok('select public.notas_focus_gravar_xml(null, ''00000000-0000-4000-8000-000000000001''::uuid, (select chave from robo_fixture where n=1), ''<nfeProc/>'')', '42501', 'Chamada não autorizada.', 'gravar_xml recusa segredo null');

select throws_ok('select public.notas_focus_registrar_falha_xml(''segredo-ficticio-errado'', ''00000000-0000-4000-8000-000000000001''::uuid, (select chave from robo_fixture where n=1), null)', '42501', 'Chamada não autorizada.', 'registrar_falha_xml recusa segredo ''segredo-ficticio-errado''');

select throws_ok('select public.notas_focus_registrar_falha_xml(null, ''00000000-0000-4000-8000-000000000001''::uuid, (select chave from robo_fixture where n=1), null)', '42501', 'Chamada não autorizada.', 'registrar_falha_xml recusa segredo null');

select throws_ok('select public.notas_focus_finalizar(''segredo-ficticio-errado'', ''00000000-0000-4000-8000-000000000001''::uuid, ''[]''::jsonb)', '42501', 'Chamada não autorizada.', 'finalizar recusa segredo ''segredo-ficticio-errado''');

select throws_ok('select public.notas_focus_finalizar(null, ''00000000-0000-4000-8000-000000000001''::uuid, ''[]''::jsonb)', '42501', 'Chamada não autorizada.', 'finalizar recusa segredo null');

reset role;

select is((select count(*)::integer from private.nfe_robo_execucoes), 0, 'segredo inválido não abre rodada (seed não cria execuções)');

set local role service_role;
create temp table robo_abertura as select public.notas_focus_iniciar(current_setting('test.robo_secret')) as valor;
do $$ begin perform set_config('test.robo_exec', (select valor->>'execucao' from robo_abertura), true); end; $$;

select is((select valor->>'resultado' from robo_abertura), 'iniciada', 'primeira chamada inicia');

select is((select jsonb_array_length(valor->'empresas') from robo_abertura), 2, 'duas empresas na abertura');

select is((select valor#>>'{empresas,0,apelido}' from robo_abertura), 'rgf', 'RGF é a primeira empresa');

select is(public.notas_focus_iniciar(current_setting('test.robo_secret'))->>'resultado', 'ocupado', 'segunda chamada recebe ocupado');

reset role;
update private.nfe_robo_execucoes set expira_em=clock_timestamp()-interval '1 second' where id=current_setting('test.robo_exec')::uuid;
do $$ begin perform set_config('test.robo_antiga', current_setting('test.robo_exec'), true); end; $$;
set local role service_role;
do $$ begin perform set_config('test.robo_exec', (public.notas_focus_iniciar(current_setting('test.robo_secret')))->>'execucao', true); end; $$;
reset role;

select is((select situacao from private.nfe_robo_execucoes where id=current_setting('test.robo_antiga')::uuid), 'interrompida', 'rodada vencida é interrompida');

set local role service_role;

select throws_ok('select public.notas_focus_pendencias(current_setting(''test.robo_secret''), current_setting(''test.robo_antiga'')::uuid, ''55800425000177'', 60)', 'P0001', 'A rodada do robô já foi encerrada.', 'rodada encerrada recusa trabalho');

select throws_ok('select public.notas_focus_registrar_pagina(current_setting(''test.robo_secret''), current_setting(''test.robo_exec'')::uuid, ''55800425000177'', ''{}''::jsonb)', 'P0001', 'A página precisa ser uma lista.', 'página exige array');

select throws_ok('select public.notas_focus_registrar_pagina(current_setting(''test.robo_secret''), current_setting(''test.robo_exec'')::uuid, ''55800425000177'', (select jsonb_agg(''{}''::jsonb) from generate_series(1,101)))', 'P0001', 'A página passa de 100 notas.', 'limite de 100 documentos');

select is((public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(1, 1) || '{}'::jsonb))))->>'novas', '1', 'nota nova registrada');

select is((public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(1, 1) || '{}'::jsonb))))->>'novas', '0', 'repetir página não duplica');

reset role;

select is((select count(*)::integer from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=1)), 1, 'uma nota no controle');

select ok((select source='sefaz' and document_state='somente_resumo' and received_by is null and nfe_series='1' and nfe_number='830001' from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=1)), 'resumo com origem e trechos da chave corretos');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"98200000-0000-4000-8000-000000000001","role":"authenticated"}',true);

select is((select inbox_status from public.list_nfe_inbox() where inbox_nfe_key=(select chave from robo_fixture where n=1)), 'aguardando_xml', 'usuário permitido vê espera por XML');

select ok((select inbox_detail like 'O robô busca o XML na SEFAZ a cada 2 horas.%' from public.list_nfe_inbox() where inbox_nfe_key=(select chave from robo_fixture where n=1)), 'detalhe da busca automática');

reset role; set local role service_role;

select is((public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(1, 0) || '{"nome_emitente":"[TESTE] Velho"}'::jsonb))))->>'atualizadas', '0', 'versão menor não atualiza');

reset role;

select is((select emitente_nome from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=1)), '[TESTE] Robô fiscal', 'versão anterior não sobrescreve dados');

set local role service_role;

select is((public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(2, 2) || '{"situacao":"cancelada"}'::jsonb))))->>'na_caixa', '0', 'cancelada não entra na caixa');

select is((public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(3, 99) || '{"cnpj_destinatario":"58286372000106"}'::jsonb), (pg_temp.robo_doc(4, 100) || jsonb_build_object('chave',left((select chave from robo_fixture where n=4),43) || ((right((select chave from robo_fixture where n=4),1)::integer+1)%10)::text)), (pg_temp.robo_doc(5, 101) || '{"versao":null}'::jsonb))))->>'ignoradas', '3', 'outro destinatário, DV ruim e versão ausente ignorados');

reset role;

select is((select ultima_versao::integer from private.nfe_robo_empresas where apelido='rgf'), 100, 'cursor inclui versão de documento ignorado');

select is((select count(*)::integer from private.nfe_robo_notas where chave in ((select chave from robo_fixture where n=3),(select chave from robo_fixture where n=4),(select chave from robo_fixture where n=5))), 0, 'inválidas não gravam controle');

set local role service_role;

select is((public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(6, 102) || '{"valor_total":"ilegível","data_emissao":"ontem"}'::jsonb))))->>'ignoradas', '1', 'valor e emissão ruins não derrubam a página');

reset role;

select is((select count(*)::integer from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=6)), 1, 'resumo ilegível ainda tem controle');

select is((select count(*)::integer from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=6)), 0, 'resumo ilegível não entra na caixa');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"98200000-0000-4000-8000-000000000001","role":"authenticated"}',true);

select is((select public.receive_nfe_inbox_xml(xml_text)->>'resultado' from robo_fixture where n=7), 'entrou', 'XML manual entra pela RPC existente');

reset role; set local role service_role;

select is((public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(7, 103) || '{}'::jsonb))))->>'na_caixa', '0', 'robô não duplica XML manual');

reset role;

select ok((select source='xml_manual' and xml_content=(select xml_text from robo_fixture where n=7) from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=7)), 'XML manual original preservado');

set local role service_role;

select ok((public.notas_focus_pendencias(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', 100)) @> jsonb_build_array(jsonb_build_object('chave',(select chave from robo_fixture where n=1),'acao','ciencia')), 'nota nova pede ciência');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=1), 'registrada', 'Recusa fictícia de ensaio'))->>'resultado', 'registrada', 'ciência registrada');

select ok(not (public.notas_focus_pendencias(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', 100)) @> jsonb_build_array(jsonb_build_object('chave',(select chave from robo_fixture where n=1),'acao','ciencia')), 'ciência resolvida some');

select is((public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(1, 104) || '{"nfe_completa":true,"manifestacao":"ciencia"}'::jsonb))))->>'atualizadas', '1', 'Focus informa XML completo em versão nova');

select ok((public.notas_focus_pendencias(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', 100)) @> jsonb_build_array(jsonb_build_object('chave',(select chave from robo_fixture where n=1),'acao','xml')), 'XML completo passa a pendência XML');

select ok(not (public.notas_focus_pendencias(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', 100)) @> jsonb_build_array(jsonb_build_object('chave',(select chave from robo_fixture where n=7),'acao','ciencia')), 'XML manual não reaparece');

select is((public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(8, 105) || '{}'::jsonb), (pg_temp.robo_doc(9, 106) || '{}'::jsonb), (pg_temp.robo_doc(10, 107) || '{}'::jsonb), (pg_temp.robo_doc(11, 108) || '{"nome_emitente":null,"nfe_completa":true}'::jsonb), (pg_temp.robo_doc(12, 109) || '{}'::jsonb), (pg_temp.robo_doc(13, 110) || '{}'::jsonb))))->>'novas', '6', 'notas adicionais de ensaio entram no controle');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=10), 'ja_registrada', 'Recusa fictícia de ensaio'))->>'resultado', 'registrada', 'duplicidade de ciência vale como registrada');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=9), 'falha_temporaria', 'Recusa fictícia de ensaio'))->>'resultado', 'pendente', 'primeira falha fica pendente');

select ok(not (public.notas_focus_pendencias(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', 100)) @> jsonb_build_array(jsonb_build_object('chave',(select chave from robo_fixture where n=9),'acao','ciencia')), 'espera futura remove a nota da fila');

reset role;

select ok((select ciencia_tentativas=1 and ciencia_proxima_em>clock_timestamp()+interval '119 minutes' from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=9)), 'primeira espera é duas horas');

update private.nfe_robo_notas set ciencia_proxima_em=clock_timestamp()-interval '1 minute' where chave=(select chave from robo_fixture where n=9);
set local role service_role;

select ok((public.notas_focus_pendencias(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', 100)) @> jsonb_build_array(jsonb_build_object('chave',(select chave from robo_fixture where n=9),'acao','ciencia')), 'fila volta após vencer a espera');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=9), 'falha_temporaria', 'Recusa fictícia de ensaio'))->>'resultado', 'pendente', 'falha de ciência 2');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=9), 'falha_temporaria', 'Recusa fictícia de ensaio'))->>'resultado', 'pendente', 'falha de ciência 3');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=9), 'falha_temporaria', 'Recusa fictícia de ensaio'))->>'resultado', 'pendente', 'falha de ciência 4');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=9), 'falha_temporaria', 'Recusa fictícia de ensaio'))->>'resultado', 'pendente', 'falha de ciência 5');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=9), 'falha_temporaria', 'Recusa fictícia de ensaio'))->>'resultado', 'pendente', 'falha de ciência 6');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=9), 'falha_temporaria', 'Recusa fictícia de ensaio'))->>'resultado', 'pendente', 'falha de ciência 7');

select is((public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=9), 'falha_temporaria', 'Recusa fictícia de ensaio'))->>'resultado', 'desistiu', 'falha de ciência 8');

reset role; set local role authenticated;
select set_config('request.jwt.claims','{"sub":"98200000-0000-4000-8000-000000000001","role":"authenticated"}',true);

select ok((select inbox_detail like 'A SEFAZ não liberou%Recusa fictícia de ensaio%Envie o arquivo à mão.' from public.list_nfe_inbox() where inbox_nfe_key=(select chave from robo_fixture where n=9)), 'oitava falha orienta envio manual');

reset role; set local role service_role;

select is((public.notas_focus_gravar_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=1), (select xml_text from robo_fixture where n=1)))->>'resultado', 'completou', 'XML válido completa resumo');

select is((public.notas_focus_gravar_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=1), (select xml_text from robo_fixture where n=1)))->>'resultado', 'ja_tinha', 'repetição do XML preserva o original');

-- O retorno continua sendo sucesso para o robô, inclusive sem conta a pagar.
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(28,1) || '{"nfe_completa":true}'::jsonb));
select is((public.notas_focus_gravar_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  (select chave from robo_fixture where n=28), (select replace(xml_text,'</infNFe>',
    '<pag><detPag><tPag>90</tPag></detPag></pag></infNFe>') from robo_fixture where n=28)))->>'resultado',
  'completou', 'sem pagamento completa resumo e conta como sucesso no robô');

reset role;

select ok((select payment_kind='sem_pagamento' and document_state='xml_completo' and xml_content is not null
  from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=28)), 'robô guarda o XML sem pagamento');
select is((select xml_estado from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=28)),
  'gravado', 'sem pagamento não permanece recusado no controle do robô');

select ok((select source='sefaz' and document_state='xml_completo' and xml_content=(select xml_text from robo_fixture where n=1) from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=1)), 'XML na caixa mantém origem SEFAZ');

set local role service_role;

select is((public.notas_focus_gravar_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=8), (select xml_text from robo_fixture where n=2)))->>'motivo', 'chave_diferente', 'XML de outra chave é recusado');

select is((public.notas_focus_gravar_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=8), (select replace(xml_text,'<tpAmb>1</tpAmb>','<tpAmb>2</tpAmb>') from robo_fixture where n=8)))->>'motivo', 'homologacao', 'XML de homologação é recusado');

select is((public.notas_focus_gravar_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=8), (select replace(xml_text,'<vNF>10.00</vNF>','<vNF>11.00</vNF>') from robo_fixture where n=8)))->>'motivo', 'diverge_do_resumo', 'valor divergente é recusado');

reset role;

select ok((select document_state='somente_resumo' and total_value=10 and xml_content is null from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=8)), 'recusa não altera a caixa');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"98200000-0000-4000-8000-000000000001","role":"authenticated"}',true);

select ok((select inbox_detail like 'O XML que veio da SEFAZ não passou na conferência:%' from public.list_nfe_inbox() where inbox_nfe_key=(select chave from robo_fixture where n=8)), 'recusa explica a falha na caixa');

select is((select public.receive_nfe_inbox_xml(xml_text)->>'resultado' from robo_fixture where n=13), 'completou', 'envio manual resolve nota do robô');

reset role;
insert into public.payable_purchases(request_id,store,purchase_date,origin,document_type,payment_method,status,total_value,created_by,nfe_key,nfe_number,nfe_issued_at)
select gen_random_uuid(),'jc','2026-11-25','xml','nfe','boleto','aberta',10,'98200000-0000-4000-8000-000000000001',chave,'830012','2026-11-25' from robo_fixture where n=12;
set local role service_role;

select ok(not exists (select 1 from jsonb_array_elements(public.notas_focus_pendencias(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', 100)) p where p->>'chave' in ((select chave from robo_fixture where n=12),(select chave from robo_fixture where n=13))), 'compra lançada e XML manual não voltam à fila');

select is((public.notas_focus_gravar_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=11), (select xml_text from robo_fixture where n=11)))->>'resultado', 'gravou', 'sem resumo legível o XML entra direto');

reset role;

select is((select count(*)::integer from public.payable_purchases where nfe_key in (select chave from robo_fixture)), 1, 'somente a compra criada pelo teste existe; robô não lança');

select throws_ok('update public.payable_nfe_inbox set xml_content=''<trocado/>'' where nfe_key=(select chave from robo_fixture where n=1)', 'P0001', 'O XML original da nota fica guardado e não pode ser apagado nem trocado.', 'guarda continua impedindo trocar XML');

set local role service_role;
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '55800425000177', jsonb_build_array((pg_temp.robo_doc(14, 111) || '{"nfe_completa":true}'::jsonb)));

select is((public.notas_focus_registrar_falha_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=14), repeat('x',400)))->>'resultado', 'pendente', 'falha de XML 1');

select is((public.notas_focus_registrar_falha_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=14), repeat('x',400)))->>'resultado', 'pendente', 'falha de XML 2');

select is((public.notas_focus_registrar_falha_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=14), repeat('x',400)))->>'resultado', 'pendente', 'falha de XML 3');

select is((public.notas_focus_registrar_falha_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=14), repeat('x',400)))->>'resultado', 'pendente', 'falha de XML 4');

select is((public.notas_focus_registrar_falha_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=14), repeat('x',400)))->>'resultado', 'pendente', 'falha de XML 5');

select is((public.notas_focus_registrar_falha_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=14), repeat('x',400)))->>'resultado', 'pendente', 'falha de XML 6');

select is((public.notas_focus_registrar_falha_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=14), repeat('x',400)))->>'resultado', 'pendente', 'falha de XML 7');

select is((public.notas_focus_registrar_falha_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, (select chave from robo_fixture where n=14), repeat('x',400)))->>'resultado', 'desistiu', 'falha de XML 8');

reset role;

select ok((select xml_tentativas=8 and xml_proxima_em is null and length(xml_mensagem)=300 from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=14)), 'XML desiste na oitava tentativa e limita mensagem');

set local role service_role;

select is((public.notas_focus_finalizar(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '[{"cnpj":"55800425000177","resultado":"ok"},{"cnpj":"58286372000106","resultado":"sem_token"}]'::jsonb))->>'resultado', 'concluida', 'fecha a rodada');

select is((public.notas_focus_finalizar(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid, '[{"cnpj":"55800425000177","resultado":"ok"},{"cnpj":"58286372000106","resultado":"sem_token"}]'::jsonb))->>'resultado', 'concluida', 'fechar duas vezes é seguro');

select throws_ok('select public.notas_focus_pendencias(current_setting(''test.robo_secret''), current_setting(''test.robo_exec'')::uuid, ''55800425000177'', 100)', 'P0001', 'A rodada do robô já foi encerrada.', 'fechamento bloqueia novas pendências');

reset role;

select is((select count(*)::integer from private.nfe_robo_resultados where execucao_id=current_setting('test.robo_exec')::uuid), 2, 'exatamente um resultado por empresa');

select is((select estado from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_busca'), 'informativo', 'sem resultado histórico busca ainda não ligada');
select is((select detalhe from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_busca'),
  'Busca automática de notas ainda não ligada: falta guardar o token da Focus.', 'sem rodada até a referência mantém texto de busca ainda não ligada');

insert into private.nfe_robo_execucoes(id,iniciada_em,expira_em,finalizada_em,situacao) values
  ('98200000-0000-4000-8000-000000000012','2001-01-08T07:00-03','2001-01-08T07:05-03','2001-01-08T07:01-03','concluida');
insert into private.nfe_robo_resultados(execucao_id,cnpj,resultado,registrado_em) values
  ('98200000-0000-4000-8000-000000000012','55800425000177','sem_token','2001-01-08T07:01-03'),
  ('98200000-0000-4000-8000-000000000012','58286372000106','sem_token','2001-01-08T07:01-03');
select is((select estado from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_busca'),
  'atrasada', 'rodada antiga sem token não esconde busca parada');
select is((select detalhe from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_busca'),
  'Busca de notas parada: nenhuma rodada concluída nas últimas 6 horas.', 'busca parada tem prioridade sobre sem token');
-- Iniciar ou interromper recentemente não equivale a concluir a busca.
insert into private.nfe_robo_execucoes(id,iniciada_em,expira_em,finalizada_em,situacao) values
  ('98200000-0000-4000-8000-000000000013','2001-01-09T07:00-03','2001-01-09T07:05-03','2001-01-09T07:05-03','interrompida');
select is((select estado from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_busca'),
  'atrasada', 'rodada interrompida recente não elimina alerta de busca parada');
-- As rodadas auxiliares saem para os cenários seguintes partirem só da rodada 010.
delete from private.nfe_robo_resultados where execucao_id='98200000-0000-4000-8000-000000000012';
delete from private.nfe_robo_execucoes where id in ('98200000-0000-4000-8000-000000000012','98200000-0000-4000-8000-000000000013');

insert into private.nfe_robo_execucoes(id,iniciada_em,expira_em,finalizada_em,situacao) values
  ('98200000-0000-4000-8000-000000000010','2001-01-09T07:00-03','2001-01-09T07:05-03','2001-01-09T07:01-03','concluida');
insert into private.nfe_robo_resultados(execucao_id,cnpj,resultado,registrado_em) values
  ('98200000-0000-4000-8000-000000000010','55800425000177','ok','2001-01-09T07:01-03'),
  ('98200000-0000-4000-8000-000000000010','58286372000106','ok','2001-01-09T07:01-03');

select is((select estado from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_busca'), 'em_dia', 'ok recente deixa busca em dia');

update private.nfe_robo_resultados set registrado_em='2001-01-08T07:01-03' where execucao_id='98200000-0000-4000-8000-000000000010';

select is((select estado from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_busca'), 'atrasada', 'último ok além de seis horas atrasa');

update private.nfe_robo_resultados set resultado='token_recusado',registrado_em='2001-01-09T07:01-03' where execucao_id='98200000-0000-4000-8000-000000000010' and cnpj='55800425000177';

select is((select estado from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_falha'), 'atrasada', 'um token recusado já avisa');

update private.nfe_robo_resultados set resultado='focus_fora' where execucao_id='98200000-0000-4000-8000-000000000010' and cnpj='55800425000177';

select is((select estado from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_falha'), 'em_dia', 'uma indisponibilidade isolada não alarma');

insert into private.nfe_robo_execucoes(id,iniciada_em,expira_em,finalizada_em,situacao) values
  ('98200000-0000-4000-8000-000000000011','2001-01-09T05:00-03','2001-01-09T05:05-03','2001-01-09T05:01-03','concluida');
insert into private.nfe_robo_resultados(execucao_id,cnpj,resultado,registrado_em) values
  ('98200000-0000-4000-8000-000000000011','55800425000177','focus_fora','2001-01-09T05:01-03');

select is((select estado from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_falha'), 'atrasada', 'duas falhas seguidas avisam');

insert into public.payable_nfe_inbox(nfe_key,recipient_cnpj,emitter_cnpj,nfe_number,nfe_series,emitter_name,issued_at,total_value,source,document_state,received_at)
select chave,'55800425000177','95000000000199','830015','1','[TESTE] Resumo histórico','2001-01-04T10:00-03',10,'sefaz','somente_resumo','2001-01-04T10:00-03' from robo_fixture where n=15;
insert into private.nfe_robo_notas(chave,cnpj,versao,situacao,nfe_completa,ciencia_estado,xml_estado)
select chave,'55800425000177',1,'autorizada',false,'pendente','aguardando' from robo_fixture where n=15;

select is((select estado from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_conferencia'), 'atrasada', 'dois dias úteis inteiros de espera atrasam');

select is((select faltas from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_conferencia'), 1, 'só a nota histórica é atrasada no instante');

select is((select datas_faltando from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_conferencia'), array['2001-01-04'::date], 'datas distintas das notas atrasadas');

select ok((select detalhe like '%1 sem XML há 2 dias úteis ou mais%' from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_conferencia'), 'aviso conta a espera e explica idade');

update private.nfe_robo_notas set situacao='cancelada' where chave=(select chave from robo_fixture where n=15);
select is((select faltas from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_conferencia'),
  0, 'resumo cancelado não conta como XML atrasado');
select ok(exists (select 1 from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=15)
  and document_state='somente_resumo'), 'resumo cancelado permanece na caixa');
update private.nfe_robo_notas set situacao='denegada' where chave=(select chave from robo_fixture where n=15);
select is((select faltas from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_conferencia'),
  0, 'resumo denegado não conta como XML atrasado');
update private.nfe_robo_notas set situacao='autorizada' where chave=(select chave from robo_fixture where n=15);
select is((select faltas from private.alarme_notas_recebidas('2001-01-09T08:00:00-03:00') where rotina='notas_conferencia'),
  1, 'resumo autorizado continua contando como XML atrasado');

select is(jsonb_array_length(private.alarme_rotina_coletar('2001-01-09T08:00-03')), 3, 'coleta contém três blocos');

select ok((private.alarme_rotina_coletar('2001-01-09T08:00-03')#>>'{2,verificado}')::boolean and jsonb_array_length(private.alarme_rotina_coletar('2001-01-09T08:00-03')#>'{2,linhas}')=3, 'terceiro bloco notas verificado com três linhas');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"98200000-0000-4000-8000-000000000002","role":"authenticated"}',true);

select is((select count(*)::integer from public.payable_nfe_inbox where nfe_key in (select chave from robo_fixture)), 0, 'perfil só de catálogo não lê notas do robô');

select throws_ok('select public.list_nfe_inbox()', '42501', 'Sem permissão para receber notas.', 'perfil bloqueado não executa listagem');


-- Prioridade dos avisos na caixa e rejeição definitiva da ciência.
reset role;
set local role service_role;
do $$ begin perform set_config('test.robo_exec', (public.notas_focus_iniciar(current_setting('test.robo_secret')))->>'execucao', true); end; $$;
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(8,200) || '{"situacao":"cancelada"}'::jsonb));
reset role;
select is((select ciencia_estado from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=8)), 'nao_precisa', 'cancelamento retira ciência pendente');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"98200000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select inbox_detail from public.list_nfe_inbox() where inbox_nfe_key=(select chave from robo_fixture where n=8)),
  'A SEFAZ informa que esta nota foi cancelada pelo fornecedor.', 'cancelamento prevalece sobre recusa de XML no detalhe');
select ok(exists (select 1 from public.list_nfe_inbox() where inbox_nfe_key=(select chave from robo_fixture where n=1)
  and inbox_detail is null), 'XML já completo permanece listado sem detalhe de espera');
reset role;
set local role service_role;
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(8,201) || '{"situacao":"denegada"}'::jsonb, pg_temp.robo_doc(3,202)));
select is(public.notas_focus_registrar_ciencia(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  (select chave from robo_fixture where n=3),'recusada',repeat('Recusa fictícia ',50))->>'resultado', 'desistiu', 'recusa definitiva não agenda outra ciência');
reset role;
select ok((select length(ciencia_mensagem)=300 and ciencia_proxima_em is null from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=3)), 'ciência recusada limita mensagem e não agenda tentativa');
set local role authenticated;
select is((select inbox_detail from public.list_nfe_inbox() where inbox_nfe_key=(select chave from robo_fixture where n=8)),
  'A SEFAZ informa que esta nota foi denegada pelo fornecedor.', 'denegação explica a espera');
reset role;
set local role service_role;
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(
    pg_temp.robo_doc(17,300) || '{"documento_emitente":"95000000000270"}'::jsonb,
    pg_temp.robo_doc(18,301) || '{"documento_emitente":"95000000001"}'::jsonb,
    pg_temp.robo_doc(19,302) || '{"documento_emitente":"950000000001"}'::jsonb,
    pg_temp.robo_doc(20,303) || '{"documento_emitente":95000000000270}'::jsonb,
    pg_temp.robo_doc(21,304) || '{"nfe_completa":true}'::jsonb));
reset role;
select is((select emitter_cnpj from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=17)),
  '95000000000270', 'resumo usa CNPJ do emitente mesmo diferente da chave');
select is((select emitter_cnpj from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=18)),
  '00095000000001', 'resumo usa CPF do emitente com três zeros à esquerda');
select is((select emitter_cnpj from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=19)),
  '95000000000199', 'documento de 12 dígitos usa emitente da chave');
select is((select emitter_cnpj from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=20)),
  '95000000000199', 'documento que não é texto usa emitente da chave');
select is((select emitter_cnpj from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=21)),
  '95000000000199', 'resumo avulso sem documento emitente começa com o CNPJ da chave');
select ok(not exists (select 1 from pg_attribute where attrelid='private.nfe_robo_notas'::regclass
  and attname='documento_emitente' and not attisdropped), 'documento do emitente não é guardado no controle privado');
set local role service_role;
select is((public.notas_focus_gravar_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  (select chave from robo_fixture where n=21), (select replace(xml_text,'<vNF>10.00</vNF>','<vNF>11.00</vNF>') from robo_fixture where n=21)))->>'motivo',
  'diverge_do_resumo', 'avulsa com emitente da chave ainda recusa divergência de valor');
select is((public.notas_focus_gravar_xml(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  (select chave from robo_fixture where n=21), (select xml_text from robo_fixture where n=21)))->>'resultado',
  'completou', 'XML avulso corrige resumo sem documento emitente e com chave do órgão');
reset role;
select ok((select emitter_cnpj='95000000000270' and document_state='xml_completo'
  and source='sefaz' and xml_content=(select xml_text from robo_fixture where n=21)
  from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=21)),
  'avulsa guarda XML original e CNPJ do vendedor na caixa');
set local role service_role;

-- Destinatário omitido, nulo e vazio herdam a empresa consultada sem perder o controle.
select is(public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(22,305) - 'cnpj_destinatario',
    pg_temp.robo_doc(23,306) || '{"cnpj_destinatario":null}'::jsonb,
    pg_temp.robo_doc(24,307) || '{"cnpj_destinatario":""}'::jsonb))->>'novas',
  '3', 'destinatário ausente não perde notas da consulta por CNPJ');
reset role;
select is((select count(*)::integer from private.nfe_robo_notas where chave in (select chave from robo_fixture where n between 22 and 24)
  and cnpj='55800425000177'), 3, 'sem destinatário entra no controle da empresa consultada');
select is((select count(*)::integer from public.payable_nfe_inbox where nfe_key in (select chave from robo_fixture where n between 22 and 24)
  and recipient_cnpj='55800425000177'), 3, 'sem destinatário entra também na caixa');

set local role service_role;
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(25,1) || '{"situacao":"desconhecida"}'::jsonb));
reset role;
select is((select ciencia_estado from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=25)),
  'nao_precisa', 'situação desconhecida ainda não pede ciência');
set local role service_role;
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(25,2)));
select ok(public.notas_focus_pendencias(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177',100) @> jsonb_build_array(jsonb_build_object('chave',(select chave from robo_fixture where n=25),'acao','ciencia')),
  'versão autorizada reavalia ciência que não era necessária');

select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(26,20) || '{"situacao":"cancelada"}'::jsonb));
select is(public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(26,19)))->>'na_caixa', '0', 'versão autorizada antiga não cria resumo após cancelamento');
select is(public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(26,20)))->>'na_caixa', '0', 'mesma versão chegando autorizada não cria resumo após cancelamento');
reset role;
select ok(exists (select 1 from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=26) and versao=20 and situacao='cancelada')
  and not exists (select 1 from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=26)),
  'versão efetiva cancelada permanece no controle e fora da caixa');
set local role service_role;
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(27,2) || '{"nome_emitente":null}'::jsonb));
select is(public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(27,2)))->>'na_caixa', '1', 'repetição da versão atual pode preencher resumo ausente');

-- Versão nova corrige emitente somente em resumo do robô; repetição ou versão antiga não corrige.
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(19,308) || '{"documento_emitente":"95000000000270"}'::jsonb));
reset role;
select is((select emitter_cnpj from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=19)),
  '95000000000270', 'versão nova corrige emitente do resumo sem XML');
set local role service_role;
select public.notas_focus_registrar_pagina(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '55800425000177', jsonb_build_array(pg_temp.robo_doc(19,308) || '{"documento_emitente":"95000000000350"}'::jsonb,
    pg_temp.robo_doc(19,307) || '{"documento_emitente":"95000000000350"}'::jsonb,
    pg_temp.robo_doc(1,309) || '{"documento_emitente":"95000000000270"}'::jsonb));
reset role;
select is((select emitter_cnpj from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=19)),
  '95000000000270', 'emitente de versão repetida ou antiga não altera resumo');
select ok((select emitter_cnpj='95000000000199' and xml_content=(select xml_text from robo_fixture where n=1)
  from public.payable_nfe_inbox where nfe_key=(select chave from robo_fixture where n=1)), 'versão nova não muda emitente nem XML da linha completa');
select is((select ciencia_estado from private.nfe_robo_notas where chave=(select chave from robo_fixture where n=1)),
  'registrada', 'versão nova autorizada não reabre ciência registrada');

set local role service_role;
select public.notas_focus_finalizar(current_setting('test.robo_secret'), current_setting('test.robo_exec')::uuid,
  '[{"cnpj":"55800425000177","resultado":"inventado"}]'::jsonb);
reset role;
select ok((select bool_and(resultado='erro') and count(*)=2 from private.nfe_robo_resultados where execucao_id=current_setting('test.robo_exec')::uuid), 'resultado inválido ou ausente vira erro, uma linha por empresa');

reset role;
select * from finish();
rollback;
