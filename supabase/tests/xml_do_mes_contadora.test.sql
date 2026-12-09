-- Só documentos inventados. Usa a matriz de contas fictícias provisionada pelo CI Banco.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
create temp table atores as select id, case email
  when 'rodrigao+teste-financeiro-jc@gmail.com' then 'financeiro'
  when 'rodrigao+teste@gmail.com' then 'admin'
  when 'rodrigao+teste-financeiro-catalogo-jc@gmail.com' then 'catalogo'
  when 'rodrigao+teste-vendas-ja@gmail.com' then 'vendas' end as perfil
from auth.users where email in ('rodrigao+teste-financeiro-jc@gmail.com','rodrigao+teste@gmail.com',
  'rodrigao+teste-financeiro-catalogo-jc@gmail.com','rodrigao+teste-vendas-ja@gmail.com');
grant select on atores to authenticated;
select is((select count(*)::integer from atores), 4, 'matriz real do seed: financeiro JC, admin, catálogo JC e vendas JA');

-- Segredo estritamente fictício e só nesta transação, sem ler o cofre.
create or replace function private.notas_focus_segredo_valido(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$ select p_secret = 'xmlmes-ficticio'; $$;
create temp table fixture(n integer primary key, chave text, xml_text text);
insert into fixture(n, chave)
select n, primeiros || case when soma % 11 < 2 then 0 else 11 - soma % 11 end::text
from generate_series(1, 30) n
cross join lateral (select '4326119500000000019955001' || lpad((850000+n)::text,9,'0') || '198500001' as primeiros) b
cross join lateral (select sum(substring(b.primeiros from i for 1)::integer * (2 + (43-i) % 8))::integer as soma from generate_series(1,43) i) d;
update fixture set xml_text = '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe' || chave || '">' ||
  '<ide><cUF>43</cUF><mod>55</mod><serie>1</serie><nNF>' || (850000+n) || '</nNF><tpEmis>1</tpEmis><cNF>98500001</cNF><cDV>' || right(chave,1) ||
  '</cDV><tpAmb>1</tpAmb><dhEmi>2001-11-10T10:00:00-03:00</dhEmi></ide><emit><CNPJ>95000000000199</CNPJ><xNome>[TESTE] XML mensal ' || n ||
  '</xNome></emit><dest><CNPJ>55800425000177</CNPJ></dest><det nItem="1"><prod><cProd>TESTE</cProd><xProd>[TESTE] Item</xProd></prod></det>' ||
  '<total><ICMSTot><vNF>10.00</vNF></ICMSTot></total><pag><detPag><tPag>' || case when n in (1,2,3) then '90' else '15' end ||
  '</tPag></detPag></pag></infNFe></NFe><protNFe><infProt><chNFe>' || chave || '</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>';
update fixture set xml_text = replace(xml_text, '</pag>', '<detPag><tPag>90</tPag></detPag></pag>') where n=4;
update fixture set xml_text = replace(xml_text, '55800425000177', '58286372000106') where n=8;
update fixture set xml_text = replace(xml_text, '2001-11-10T10:00:00-03:00',
  case when n=9 then '2026-11-30T23:30:00-03:00' else '2026-12-01T00:10:00-03:00' end) where n in (9,10);
grant select on fixture to authenticated, service_role;
select ok((select bool_and(private.nfe_robo_chave_ok(chave)) from fixture), 'chaves fictícias têm dígito válido');

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub',(select id from atores where perfil='financeiro'),'role','authenticated')::text,true);
select is((select public.receive_nfe_inbox_xml(xml_text)->>'resultado' from fixture where n=1), 'entrou', 'envio à mão guarda sem pagamento');
select ok((select payment_kind='sem_pagamento' and document_state='xml_completo' and xml_content=(select xml_text from fixture where n=1)
  from public.payable_nfe_inbox where nfe_key=(select chave from fixture where n=1)), 'sem pagamento guarda exatamente o XML e a marca');
select is((select inbox_status from public.list_nfe_inbox(1000) where inbox_nfe_key=(select chave from fixture where n=1)),
  'sem_pagamento', 'sem pagamento aparece concluída, sem status de conferência');
select is((select inbox_detail from public.list_nfe_inbox(1000) where inbox_nfe_key=(select chave from fixture where n=1)),
  'Sem pagamento: não gera conta a pagar.', 'detalhe de sem pagamento é claro');
select is((select public.receive_nfe_inbox_xml(xml_text)->>'resultado' from fixture where n=4), 'entrou', 'pagamento misto 90 e 15 é aceito');
select is((select payment_kind from public.payable_nfe_inbox where nfe_key=(select chave from fixture where n=4)), 'a_pagar', 'misto continua a pagar');
select is((select x.r->>'resultado' || ' | ' || (x.r->>'mensagem') from fixture f
  cross join lateral (select public.receive_nfe_inbox_xml(replace(f.xml_text,'<tPag>15</tPag>','<tPag>90</tPag>')) as r) x where f.n=4),
  'ja_existia | Esta nota já estava na caixa. O XML original foi preservado.', 'repetido só com pagamento 90 mantém a mensagem de repetido');
select is((select payment_kind from public.payable_nfe_inbox where nfe_key=(select chave from fixture where n=4)), 'a_pagar', 'repetido não troca a marca guardada');
select is((select public.receive_nfe_inbox_xml(replace(xml_text,'55800425000177','95000000000270'))->>'motivo' from fixture where n=14),
  'destinatario_fora', 'outro destinatário continua recusado');
select is((select public.receive_nfe_inbox_xml(replace(xml_text,'<cStat>100</cStat>','<cStat>110</cStat>'))->>'motivo' from fixture where n=14),
  'nao_autorizada', 'sem autorização continua recusado');
select is((select public.receive_nfe_inbox_xml(regexp_replace(xml_text,'<protNFe>.*</protNFe>',''))->>'motivo' from fixture where n=14),
  'sem_protocolo', 'sem protocolo continua recusado');
select is((select public.receive_nfe_inbox_xml(replace(xml_text,'<cDV>'||right(chave,1)||'</cDV>','<cDV>99</cDV>'))->>'motivo' from fixture where n=14),
  'chave_incoerente', 'chave incoerente continua recusada');
reset role;

insert into private.nfe_robo_execucoes(id,expira_em,situacao)
values ('98550000-0000-4000-8000-000000000001',clock_timestamp()+interval '1 hour','rodando');
insert into private.nfe_robo_notas(chave,cnpj,versao,situacao,nfe_completa,emitente_nome,emitida_em,valor_total,ciencia_estado,xml_estado)
select chave,'55800425000177',1,'autorizada',true,'[TESTE] XML mensal '||n,'2001-11-10T10:00:00-03',10,'nao_precisa','pendente'
from fixture where n in (2,3,5,6,7,11,12);
insert into public.payable_nfe_inbox(nfe_key,recipient_cnpj,emitter_cnpj,nfe_number,nfe_series,emitter_name,issued_at,total_value,source,document_state,received_at)
select chave,'55800425000177','95000000000199',(850000+n)::text,'1','[TESTE] XML mensal '||n,'2001-11-10T10:00:00-03',10,'sefaz','somente_resumo','2001-11-10T10:00:00-03'
from fixture where n in (3,5,6,12);
set local role service_role;
select is((select public.notas_focus_gravar_xml('xmlmes-ficticio','98550000-0000-4000-8000-000000000001',chave,xml_text)->>'resultado'
  from fixture where n=2), 'gravou', 'robô guarda sem pagamento com retorno compatível');
select is((select public.notas_focus_gravar_xml('xmlmes-ficticio','98550000-0000-4000-8000-000000000001',chave,xml_text)->>'resultado'
  from fixture where n=3), 'completou', 'robô completa resumo de nota sem pagamento');
select is((select public.notas_focus_gravar_xml('xmlmes-ficticio','98550000-0000-4000-8000-000000000001',chave,(select xml_text from fixture where n=4))->>'motivo'
  from fixture where n=5), 'chave_diferente', 'robô recusa XML de outra chave');
select is((select public.notas_focus_gravar_xml('xmlmes-ficticio','98550000-0000-4000-8000-000000000001',chave,replace(xml_text,'55800425000177','58286372000106'))->>'motivo'
  from fixture where n=5), 'destinatario_diferente', 'robô recusa XML de outra empresa do grupo');
reset role;
select ok((select count(*)=2 and bool_and(i.payment_kind='sem_pagamento' and i.document_state='xml_completo' and i.xml_content=f.xml_text)
  from fixture f join public.payable_nfe_inbox i on i.nfe_key=f.chave where f.n in (2,3)), 'XML do robô preservado nas duas formas de entrada');
select is((select count(*)::integer from public.payable_purchases where nfe_key in (select chave from fixture where n in (1,2,3))),0,'guardar sem pagamento nunca lança compra');

-- Faltas no ano 2001 isolam o alarme das fixtures móveis e das de novembro de 2026.
-- Só as duas notas completas sem pagamento chegaram até esse instante; a mista chegou hoje.
select is((select faltas from private.alarme_notas_recebidas('2001-11-15T08:00:00-03') where rotina='notas_conferencia'),
  3, 'somente os três resumos a pagar (5,6,12) são pendências, sem pagamento 3 fica fora');
select ok((select detalhe like '%0 esperando conferência e 3 sem XML%' from private.alarme_notas_recebidas('2001-11-15T08:00:00-03') where rotina='notas_conferencia'),
  'recusa sem arquivo continua no alarme, XML completo sem pagamento não conta');

-- Asserção com dente: restaura o defeito do alarme só nesta transação, mede a
-- mesma saída de negócio e restaura a definição. O mutante precisa ser detectado.
create temp table definicoes(nome text primary key, corpo text);
insert into definicoes values ('alarme',pg_get_functiondef('private.alarme_notas_recebidas(timestamptz)'::regprocedure));
do $$ declare original text; mutante text; begin
  select corpo into original from definicoes where nome='alarme';
  mutante := replace(original, 'and i.payment_kind <> ''sem_pagamento''', '');
  if mutante=original then raise exception 'O mutante do alarme não foi aplicado.'; end if;
  execute mutante;
end; $$;
select isnt((select faltas from private.alarme_notas_recebidas('2001-11-15T08:00:00-03') where rotina='notas_conferencia'),
  3, 'dente: recolocar sem pagamento no alarme quebra a expectativa de três faltas');
do $$ begin execute (select corpo from definicoes where nome='alarme'); end; $$;
select is((select faltas from private.alarme_notas_recebidas('2001-11-15T08:00:00-03') where rotina='notas_conferencia'),
  3, 'restaurar a função retira novamente a nota sem pagamento do alarme');

-- A recusa original também precisa quebrar a prova de guarda pela porta real.
insert into definicoes values ('leitor',pg_get_functiondef('private.nfe_inbox_ler_xml(text)'::regprocedure));
do $$ declare original text; mutante text; begin
  select corpo into original from definicoes where nome='leitor';
  mutante := replace(original, 'pagamento := ''sem_pagamento'';', 'motivo := ''sem_pagamento'';');
  if mutante=original then raise exception 'O mutante de guarda não foi aplicado.'; end if;
  execute mutante;
end; $$;
select isnt((select public.receive_nfe_inbox_xml(replace(xml_text,'<tPag>15</tPag>','<tPag>90</tPag>'))->>'resultado' from fixture where n=15),
  'entrou','dente: restaurar a recusa antiga quebra a prova de guarda');
select is((select count(*)::integer from public.payable_nfe_inbox where nfe_key=(select chave from fixture where n=15)),0,
  'mutante não guarda o XML, como no defeito original');
do $$ begin execute (select corpo from definicoes where nome='leitor'); end; $$;
select is((select public.receive_nfe_inbox_xml(replace(xml_text,'<tPag>15</tPag>','<tPag>90</tPag>'))->>'resultado' from fixture where n=15),
  'entrou','restaurar o leitor passa a prova de guarda');
select throws_ok(format('update public.payable_nfe_inbox set payment_kind=''a_pagar'' where nfe_key=%L',(select chave from fixture where n=1)),
  'P0001','O XML original da nota fica guardado e não pode ser apagado nem trocado.','marca não troca depois do XML');
select throws_ok(format('update public.payable_nfe_inbox set xml_content=''<NFe/>'' where nfe_key=%L',(select chave from fixture where n=1)),
  'P0001','O XML original da nota fica guardado e não pode ser apagado nem trocado.','XML não troca');
select throws_ok(format('update public.payable_nfe_inbox set xml_content=null where nfe_key=%L',(select chave from fixture where n=1)),
  'P0001','O XML original da nota fica guardado e não pode ser apagado nem trocado.','XML não é apagado por update');
select throws_ok(format('delete from public.payable_nfe_inbox where nfe_key=%L',(select chave from fixture where n=1)),
  'P0001','O XML original da nota fica guardado e não pode ser apagado nem trocado.','nota não é apagada');
select throws_ok(format('update public.payable_nfe_inbox set payment_kind=''sem_pagamento'' where nfe_key=%L',(select chave from fixture where n=5)),
  'P0001','O XML original da nota fica guardado e não pode ser apagado nem trocado.','marca não pode ser colocada sem anexar XML');

-- Correção de dado: dois alvos e cinco vizinhos que precisam ficar intocados.
insert into private.nfe_robo_notas(chave,cnpj,versao,situacao,nfe_completa,ciencia_estado,xml_estado,xml_motivo,xml_mensagem,xml_tentativas,xml_proxima_em)
select chave,'55800425000177',1,case when n=25 then 'cancelada' else 'autorizada' end,n<>23,
  'nao_precisa','recusado',case when n=24 then 'chave_diferente' else 'sem_pagamento' end,'[TESTE] recusa',8,now()+interval '1 day'
from fixture where n between 20 and 26;
insert into public.payable_purchases(request_id,store,purchase_date,origin,document_type,payment_method,status,total_value,created_by,nfe_key,nfe_number,nfe_issued_at)
select gen_random_uuid(),'jc','2001-11-10','xml','nfe','boleto','aberta',10,(select id from atores where perfil='financeiro'),chave,(850000+n)::text,'2001-11-10'
from fixture where n=21;
insert into public.payable_nfe_inbox(nfe_key,recipient_cnpj,emitter_cnpj,nfe_number,nfe_series,emitter_name,issued_at,total_value,source,document_state,xml_content)
select chave,'55800425000177','95000000000199',(850000+n)::text,'1','[TESTE] Correção de dado','2001-11-10T10:00-03',10,'sefaz',
  case when n=22 then 'xml_completo' else 'somente_resumo' end,case when n=22 then xml_text end
from fixture where n in (22,26);
create temp table antes_correcao as select r.* from private.nfe_robo_notas r where chave in (select chave from fixture where n between 20 and 26);
insert into definicoes values ('correcao',pg_get_functiondef('private.nfe_pacote_reabrir_sem_pagamento()'::regprocedure));
do $$ declare original text; mutante text; begin
  select corpo into original from definicoes where nome='correcao';
  mutante := replace(original, 'and r.nfe_completa', '');
  if mutante=original then raise exception 'O mutante da correção não foi aplicado.'; end if;
  execute mutante;
end; $$;
select isnt(private.nfe_pacote_reabrir_sem_pagamento(),2,'dente: remover o filtro de nota completa quebra a contagem dos dois alvos');
select ok((select r.xml_estado <> a.xml_estado from private.nfe_robo_notas r join antes_correcao a using(chave)
  where r.chave=(select chave from fixture where n=23)), 'dente: mutante altera a nota incompleta que deveria preservar');
-- Repõe apenas as linhas e os campos da própria simulação, sem tocar no seed.
update private.nfe_robo_notas r set xml_estado=a.xml_estado,xml_motivo=a.xml_motivo,xml_mensagem=a.xml_mensagem,
  xml_tentativas=a.xml_tentativas,xml_proxima_em=a.xml_proxima_em,atualizada_em=a.atualizada_em from antes_correcao a where r.chave=a.chave;
do $$ begin execute (select corpo from definicoes where nome='correcao'); end; $$;
select is(private.nfe_pacote_reabrir_sem_pagamento(),2,'corrige exatamente os dois alvos (com e sem resumo)');
select ok((select count(*)=2 and bool_and(r.xml_estado='pendente' and r.xml_motivo is null and r.xml_mensagem is null and r.xml_proxima_em is null and r.xml_tentativas=0)
  from private.nfe_robo_notas r where chave in (select chave from fixture where n in (20,26))), 'alvos prontos para baixar de novo');
select ok(not exists (select 1 from antes_correcao a join private.nfe_robo_notas r using(chave)
  where a.chave in (select chave from fixture where n between 21 and 25) and to_jsonb(a) is distinct from to_jsonb(r)),
  'compra, XML, incompleta, outro motivo e cancelada não mudam em nenhum campo');
select is(private.nfe_pacote_reabrir_sem_pagamento(),0,'segunda execução é idempotente');
set local role service_role;
select ok((public.notas_focus_pendencias('xmlmes-ficticio','98550000-0000-4000-8000-000000000001','55800425000177',100)) @>
  (select jsonb_agg(jsonb_build_object('chave',chave,'acao','xml')) from fixture where n in (20,26)), 'alvos reaparecem nas pendências reais do robô');
reset role;

-- Casos de calendário, separação, ausência de data, denegada e emissão divergente.
update private.nfe_robo_notas set situacao='denegada' where chave=(select chave from fixture where n=7);
update private.nfe_robo_notas set emitida_em=null where chave=(select chave from fixture where n=11);
update public.payable_nfe_inbox set issued_at='2001-11-11T10:00:00-03' where nfe_key=(select chave from fixture where n=12);
set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub',(select id from atores where perfil='financeiro'),'role','authenticated')::text,true);
select public.receive_nfe_inbox_xml(xml_text) from fixture where n in (6,8,9,10,12);
reset role;
select is((select mes from private.nfe_pacote_notas where chave=(select chave from fixture where n=9)),date '2026-11-01','23h30 em Brasília é novembro mesmo sendo dezembro UTC');
select is((select mes from private.nfe_pacote_notas where chave=(select chave from fixture where n=10)),date '2026-12-01','00h10 em Brasília é dezembro');
select ok((select mes is null from private.nfe_pacote_notas where chave=(select chave from fixture where n=11)),'sem data não pertence a mês');
select is((select aviso from private.nfe_pacote_notas where chave=(select chave from fixture where n=12)),
  'Emissão do XML diverge da emissão guardada no ERP.','aviso de emissão divergente');
set local role authenticated;
create temp table pacotes(n integer, valor jsonb);
insert into pacotes values(1,public.nfe_pacote_mes_gerar('55800425000177','2001-11-01'));
select ok((select bool_and(nj->>'mudanca'='nova') from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=1),'primeira geração marca todas como nova');
select ok(not exists (select 1 from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=1 and nj->>'chave'=(select chave from fixture where n=8)), 'RGF não inclui nota da SF');
select is((select count(*)::integer from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=1 and nj->>'chave'=(select chave from fixture where n=3)),1,'caixa e robô não repetem chave');
select ok((select (nj->>'xml') is null and nj->>'situacao'='denegada' and nj->>'motivo'='Nota denegada: sem XML autorizado.'
  from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=1 and nj->>'chave'=(select chave from fixture where n=7)), 'denegada só na lista');
select ok((select (nj->>'xml') is not null and nj->>'pagamento'='sem_pagamento'
  from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=1 and nj->>'chave'=(select chave from fixture where n=1)), 'sem pagamento vai no pacote com XML');
select is((select count(*)::integer from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=1 and nj->>'chave'=(select chave from fixture where n=11)),0,'sem data fica fora do pacote');
select ok((public.nfe_pacote_mes_resumo('2001-11-01')#>>'{avisos,sem_data}')::integer>=1,'resumo avisa notas sem emissão');
select ok((select bool_and(e->>'sigla' in ('RGF','SF')) from jsonb_array_elements(public.nfe_pacote_mes_resumo('2001-11-01')->'empresas') e),'resumo traz apenas empresas com nota no mês');
select public.receive_nfe_inbox_xml(xml_text) from fixture where n in (5,13);
reset role;
update private.nfe_robo_notas set situacao='cancelada',versao=2 where chave=(select chave from fixture where n=6);
set local role authenticated;
select ok((select (e->>'mudaram')::integer>=3 from jsonb_array_elements(public.nfe_pacote_mes_resumo('2001-11-01')->'empresas') e where e->>'sigla'='RGF'),'resumo detecta acréscimo de XML, nova e cancelada');
select ok(jsonb_array_length(public.nfe_pacote_mes_resumo('2001-12-01')#>'{avisos,meses_alterados}')>=1,'avisa mudança em mês anterior já gerado');
insert into pacotes values(2,public.nfe_pacote_mes_gerar('55800425000177','2001-11-01'));
select is((select valor->>'geracao' from pacotes where n=2),'2','geração seguinte tem outro número');
select is((select nj->>'mudanca' from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=2 and nj->>'chave'=(select chave from fixture where n=5)),
  'XML acrescentado','marca XML acrescentado');
select is((select nj->>'mudanca' from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=2 and nj->>'chave'=(select chave from fixture where n=6)),
  'situação mudou','marca situação fiscal alterada');
select is((select nj->>'mudanca' from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=2 and nj->>'chave'=(select chave from fixture where n=13)),
  'nova','marca nota nova');
select is((select nj->>'mudanca' from pacotes p,jsonb_array_elements(p.valor->'notas') nj where p.n=2 and nj->>'chave'=(select chave from fixture where n=1)),
  '','nota igual fica sem marca');
select ok((select (e->>'mudaram')::integer=0 and jsonb_array_length(e->'geracoes')=2
  from jsonb_array_elements(public.nfe_pacote_mes_resumo('2001-11-01')->'empresas') e where e->>'sigla'='RGF'),'resumo atualizado, com duas gerações');
-- A versão da Focus muda a cada evento da nota sem mudar a situação fiscal: não marca nada.
reset role;
update private.nfe_robo_notas set versao=versao+7 where chave=(select chave from fixture where n=2);
set local role authenticated;
select ok((select (e->>'mudaram')::integer=0
  from jsonb_array_elements(public.nfe_pacote_mes_resumo('2001-11-01')->'empresas') e where e->>'sigla'='RGF'),
  'versão nova da Focus sem mudança fiscal não marca a nota para a contadora');
reset role;
select is(private.nfe_pacote_mudanca(false,null,true,null,'autorizada',null,'a'),'nova','marca: chave nova');
select is(private.nfe_pacote_mudanca(true,false,true,'autorizada','autorizada',null,'a'),'XML acrescentado','marca: XML chegou');
select is(private.nfe_pacote_mudanca(true,true,true,'autorizada','cancelada','a','a'),'situação mudou','marca: situação fiscal');
select is(private.nfe_pacote_mudanca(true,true,false,'autorizada','autorizada','a',null),'XML retirado','marca: XML deixou de ir no pacote');
select is(private.nfe_pacote_mudanca(true,true,true,'autorizada','autorizada','a','b'),'XML diferente','marca: arquivo diferente');
select is(private.nfe_pacote_mudanca(true,true,true,'autorizada','autorizada','a','a'),'','marca: nota igual');
set local role authenticated;
insert into pacotes values(3,public.nfe_pacote_mes_gerar('58286372000106','2001-11-01'));
select is((select jsonb_array_length(valor->'notas') from pacotes where n=3),1,'pacote SF só tem a própria nota');
select throws_ok($q$select public.nfe_pacote_mes_gerar('95000000000270','2001-11-01')$q$,'P0001','Empresa fora do grupo. Confira o CNPJ.','CNPJ fora do grupo é recusado');
select throws_ok($q$select public.nfe_pacote_mes_resumo('2001-11-02')$q$,'P0001','Informe o primeiro dia de um mês válido.','dia inválido é recusado');
select throws_ok(format('select public.nfe_pacote_mes_resumo(%L::date)',(date_trunc('month',now() at time zone 'America/Sao_Paulo')+interval '1 month')::date),
  'P0001','Não é possível gerar pacote de mês futuro.','resumo recusa futuro');
select throws_ok(format('select public.nfe_pacote_mes_gerar(''55800425000177'',%L::date)',(date_trunc('month',now() at time zone 'America/Sao_Paulo')+interval '1 month')::date),
  'P0001','Não é possível gerar pacote de mês futuro.','geração recusa futuro');
reset role;
select ok((select bool_and(nj->>'sha256'=encode(extensions.digest(convert_to(i.xml_content,'UTF8'),'sha256'),'hex') and
  (nj->>'tamanho')::integer=octet_length(convert_to(i.xml_content,'UTF8')))
  from pacotes p cross join lateral jsonb_array_elements(p.valor->'notas') nj join public.payable_nfe_inbox i on i.nfe_key=nj->>'chave'
  where p.n=2 and nj->>'xml' is not null),'SHA e tamanho medidos nos mesmos bytes UTF-8 guardados');
select ok((select total=jsonb_array_length(p.valor->'notas') and com_xml=(select count(*) from jsonb_array_elements(p.valor->'notas') nj where nj->>'xml' is not null)
  and corte_em=(p.valor->>'corte_em')::timestamptz and gerado_por=(select id from atores where perfil='financeiro')
  from private.nfe_pacote_geracoes g join pacotes p on p.n=2 where g.cnpj='55800425000177' and g.mes='2001-11-01' and g.numero=2), 'geração registra totais, autor e corte');
select is((select count(*)::integer from private.nfe_pacote_itens i join private.nfe_pacote_geracoes g on g.id=i.geracao_id
  where g.cnpj='55800425000177' and g.mes='2001-11-01' and g.numero=2),
  (select jsonb_array_length(valor->'notas') from pacotes where n=2),'histórico guarda um item por chave');
select throws_ok($q$select private.nfe_pacote_gerar('55800425000177','2001-11-01',1,20971520)$q$,'P0001',
  'O mês excede o limite de 500 notas. Nenhuma geração foi registrada.','limite de quantidade recusa inteiro');
select throws_ok($q$select private.nfe_pacote_gerar('55800425000177','2001-11-01',500,1)$q$,'P0001',
  'O mês excede o limite de 20 MB de XML. Nenhuma geração foi registrada.','limite de bytes recusa inteiro');
select is((select count(*)::integer from private.nfe_pacote_geracoes where cnpj='55800425000177' and mes='2001-11-01'),2,'limites não gravam geração');

set local role authenticated;
select set_config('request.jwt.claims', jsonb_build_object('sub',(select id from atores where perfil='admin'),'role','authenticated')::text,true);
select lives_ok($q$select public.nfe_pacote_mes_resumo('2001-11-01')$q$,'admin consegue resumo');
select lives_ok($q$select public.nfe_pacote_mes_gerar('55800425000177','2001-11-01')$q$,'admin consegue gerar');
select set_config('request.jwt.claims', jsonb_build_object('sub',(select id from atores where perfil='catalogo'),'role','authenticated')::text,true);
select throws_ok($q$select public.nfe_pacote_mes_resumo('2001-11-01')$q$,'42501','Sem permissão para baixar XML do mês.','catálogo JC sem importar XML não lê resumo');
select throws_ok($q$select public.nfe_pacote_mes_gerar('55800425000177','2001-11-01')$q$,'42501','Sem permissão para baixar XML do mês.','catálogo JC sem importar XML não gera');
select set_config('request.jwt.claims', jsonb_build_object('sub',(select id from atores where perfil='vendas'),'role','authenticated')::text,true);
select throws_ok($q$select public.nfe_pacote_mes_resumo('2001-11-01')$q$,'42501','Sem permissão para baixar XML do mês.','vendas JA não lê resumo');
select throws_ok($q$select public.nfe_pacote_mes_gerar('55800425000177','2001-11-01')$q$,'42501','Sem permissão para baixar XML do mês.','vendas JA não gera');
reset role;
select ok(not has_function_privilege('anon',f,'execute') and has_function_privilege('authenticated',f,'execute')
  and not has_function_privilege('service_role',f,'execute'),f||' só authenticated')
from unnest(array['public.nfe_pacote_mes_resumo(date)','public.nfe_pacote_mes_gerar(text,date)']) f;
select ok(not exists (select 1 from pg_proc p,lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid=f::regprocedure and a.grantee=0 and a.privilege_type='EXECUTE'),f||' sem PUBLIC')
from unnest(array['public.nfe_pacote_mes_resumo(date)','public.nfe_pacote_mes_gerar(text,date)']) f;
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] and pg_get_userbyid(p.proowner)='postgres'
  from pg_proc p where p.oid=f::regprocedure),f||' security definer, caminho vazio e dono explícito')
from unnest(array['public.nfe_pacote_mes_resumo(date)','public.nfe_pacote_mes_gerar(text,date)']) f;
select ok((select relrowsecurity from pg_class where oid=t::regclass),t||' tem RLS')
from unnest(array['private.nfe_pacote_geracoes','private.nfe_pacote_itens']) t;
select ok(not exists (select 1 from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
  where has_table_privilege(r,t,p)),t||' bloqueada para '||r)
from unnest(array['private.nfe_pacote_geracoes','private.nfe_pacote_itens','private.nfe_pacote_notas']) t
cross join unnest(array['anon','authenticated']) r;
select * from finish();
rollback;
