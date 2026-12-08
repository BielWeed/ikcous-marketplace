-- 257m-medir-pedidos-pelo-app-sem-pagar-por-conta-90-dias: MEDICAO ANTES do apply da 20261704000000 (a conta com 3 pedidos pelo app sem pagar espera 24 h).
-- SO LEITURA. So CONTAGENS: nenhuma linha devolve id, e-mail, telefone, nome ou qualquer dado de conta ou de cliente. Rode em CADA loja.
--
-- COMO USAR: workflow "Conferir banco da loja" (.github/workflows/conferir-banco-da-loja.yml), consulta = esta, projeto = a loja; uma loja por vez.
--   REGRA DE SUBIDA (iii): se alguma conta que DEPOIS PAGOU chegou a 3 pedidos sem pagar em 24 h, o limite sobe para 4: troque UMA constante
--   (c_limite := 3 -> 4; o numero da frase acompanha) ANTES de aplicar e refaca os hashes (migration, rollback, ficha 257a e a prova viva).
--   A parada do login anonimo (iv) e medida na 257n (consulta separada: ela le o schema auth, que esta consulta nao precisa tocar).
--
-- O QUE CONTA como "pedido pelo app sem pagar" (a MESMA definicao do gatilho): carimbo da v24 (expires_at preenchido, qualquer meio de pagamento), conta logada, canal fora do balcao, NUNCA pago
-- (sem paid_at e sem pagamento_recebido_em) e terminou: venceu ('expirado', ou 'aguardando' ja passado do expires_at sem cartao vivo em analise antifraude ou verificacao), foi 'recusado', ou a propria
-- cliente cancelou ('aguardando' + cancelled + o historico registra o cancelamento por ela). A janela do pico e a da regra: 24 h que andam.
WITH base AS (
  SELECT o.id, o.user_id, o.created_at, o.paid_at, o.pagamento_recebido_em, o.payment_status, o.status, o.expires_at,
         o.gateway_payment_id, o.metodo_online
    FROM public.marketplace_orders o
   WHERE o.user_id IS NOT NULL AND o.expires_at IS NOT NULL AND o.canal IS DISTINCT FROM 'presencial'
     AND o.created_at > now() - interval '90 days'
), sem_pagar AS (
  SELECT b.user_id, b.created_at
    FROM base b
   WHERE b.paid_at IS NULL AND b.pagamento_recebido_em IS NULL
     AND (b.payment_status IN ('expirado', 'recusado')
          OR (b.payment_status = 'aguardando' AND b.status = 'pending' AND b.expires_at < now()
              AND NOT COALESCE(b.gateway_payment_id LIKE 'verificando:%'
                               OR (b.gateway_payment_id IS NOT NULL AND b.metodo_online IN ('credito', 'debito')),
                               false))
          OR (b.payment_status = 'aguardando' AND b.status = 'cancelled'
              AND EXISTS (SELECT 1 FROM public.marketplace_order_history h
                           WHERE h.order_id = b.id AND h.new_status = 'cancelled' AND h.created_by = b.user_id)))
), janela AS (
  SELECT a.user_id, a.created_at,
         (SELECT count(*) FROM sem_pagar x
           WHERE x.user_id = a.user_id AND x.created_at > a.created_at - interval '24 hours' AND x.created_at <= a.created_at) AS n
    FROM sem_pagar a
), pico AS (
  SELECT user_id, max(n) AS pico, min(created_at) FILTER (WHERE n >= 3) AS quando_chegou_a_3
    FROM janela GROUP BY user_id
), pagou_depois AS (
  SELECT p.user_id
    FROM pico p
   WHERE p.quando_chegou_a_3 IS NOT NULL
     AND EXISTS (SELECT 1 FROM base b
                  WHERE b.user_id = p.user_id AND b.paid_at IS NOT NULL AND b.created_at > p.quando_chegou_a_3)
), itens(ordem, item, valor) AS (
  SELECT 0, 'controle: pedidos pelo app (de conta) nos ultimos 90 dias', (SELECT count(*) FROM base)::text
  UNION ALL
  SELECT 1, 'contas com pelo menos 1 pedido pelo app sem pagar nos ultimos 90 dias', (SELECT count(*) FROM pico)::text
  UNION ALL
  SELECT 2, '(i) maior numero de pedidos pelo app sem pagar que UMA mesma conta teve em 24 h', COALESCE((SELECT max(pico) FROM pico), 0)::text
  UNION ALL
  SELECT 3, '(ii) contas que chegaram a 2 pedidos sem pagar em 24 h (ou mais)', (SELECT count(*) FROM pico WHERE pico >= 2)::text
  UNION ALL
  SELECT 4, '(ii) contas que chegaram a 3 (ou mais): seriam barradas pela regra', (SELECT count(*) FROM pico WHERE pico >= 3)::text
  UNION ALL
  SELECT 5, '(ii) contas que chegaram a 4 (ou mais)', (SELECT count(*) FROM pico WHERE pico >= 4)::text
  UNION ALL
  SELECT 6, '(iii) contas que chegaram a 3 sem pagar e DEPOIS pagaram um pedido pelo app: se > 0, subir o limite para 4',
         CASE WHEN (SELECT count(*) FROM pagou_depois) > 0 THEN 'sim: ' || (SELECT count(*) FROM pagou_depois) ELSE 'nao' END
)
SELECT item, valor FROM itens ORDER BY ordem;
