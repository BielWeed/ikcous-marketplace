-- 236m-contar-visitante-pendente-72h: SO LEITURA, somente CONTAGENS, uma linha.
-- Nenhum identificador ou valor individual sai para os logs.
-- Mede, ANTES do apply da 20261681000000, quantos pedidos a primeira varredura do cron
-- (expirar_pedidos_vencidos, ramo novo da 1681) alcancaria: o mesmo filtro da selecao
-- de candidatos da 1681 (visitante, fora do pagamento online, pendente, sem pagamento
-- registrado, criado ha mais de 72 h). A elegibilidade travada tambem exige
-- gateway_payment_id nulo; a coluna "alcancaveis" aplica esse filtro.
SELECT
  count(*) FILTER (WHERE o.user_id IS NULL
    AND o.payment_method IS DISTINCT FROM 'online'
    AND o.status = 'pending'
    AND o.payment_status IS NULL
    AND o.created_at < now() - interval '72 hours') AS candidatos_da_selecao,
  count(*) FILTER (WHERE o.user_id IS NULL
    AND o.payment_method IS DISTINCT FROM 'online'
    AND o.status = 'pending'
    AND o.payment_status IS NULL
    AND o.created_at < now() - interval '72 hours'
    AND o.gateway_payment_id IS NULL) AS alcancaveis,
  count(*) FILTER (WHERE o.user_id IS NULL AND o.status = 'pending') AS visitante_pendentes_todos,
  count(*) AS total_de_pedidos
FROM public.marketplace_orders o;
