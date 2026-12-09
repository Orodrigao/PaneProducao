-- XML do mês: devolve ao robô as recusas antigas de "sem pagamento".
-- Fica separada da migration 20261208140000 de propósito: aquela segura a caixa
-- de notas (alter table) até o fim, e esta correção espera linhas do robô. Juntas,
-- uma rodada do robô no meio do deploy poderia travar as duas (deadlock).
-- A função é idempotente: rodar de novo não muda nada.
begin;
select private.nfe_pacote_reabrir_sem_pagamento();
commit;
