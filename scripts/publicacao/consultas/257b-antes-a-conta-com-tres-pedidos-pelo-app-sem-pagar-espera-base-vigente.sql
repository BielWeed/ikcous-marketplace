-- 257b-antes-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-base-vigente: ANTES da 20261704000000 (a funcao do gatilho e o gatilho AUSENTES; as
-- colunas que a regra le e a create_marketplace_order_v24 como o pre-voo espera).
-- SO LEITURA, so catalogo; rol fechado de 6 linhas (o mesmo da 257a). Confere as premissas do pre-voo e nao chama nenhuma funcao. Tudo ok = pode aplicar;
-- qualquer false = PARE (o pre-voo da migration recusaria, ou a migration ja esta no ar e a 257a e que vale).
WITH fn AS (
  SELECT (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = 'a_conta_nao_acumula_pedido_pelo_app_sem_pagar') AS n,
         md5(replace(p.prosrc, chr(13), '')) AS h
    FROM (SELECT 1) x
    LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()')
), gatilho AS (
  SELECT count(*) AS n FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname = 'tr_pedido_pelo_app_sem_pagar_tem_limite'
), colunas AS (
  SELECT (SELECT count(*) FROM (VALUES
            ('user_id', 'uuid'), ('payment_method', 'text'), ('payment_status', 'text'), ('status', 'text'),
            ('created_at', 'timestamp with time zone'), ('expires_at', 'timestamp with time zone'),
            ('paid_at', 'timestamp with time zone'), ('pagamento_recebido_em', 'timestamp with time zone'),
            ('idempotency_key', 'uuid'), ('canal', 'text'),
            ('gateway_payment_id', 'text'), ('metodo_online', 'text')) AS c(nome, tipo)
           WHERE EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.marketplace_orders') AND a.attname = c.nome
                           AND a.attnum > 0 AND NOT a.attisdropped AND format_type(a.atttypid, a.atttypmod) = c.tipo)) = 12
         AND (SELECT count(*) FROM (VALUES ('order_id', 'uuid'), ('new_status', 'text'), ('created_by', 'uuid')) AS c(nome, tipo)
               WHERE EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.marketplace_order_history') AND a.attname = c.nome
                               AND a.attnum > 0 AND NOT a.attisdropped AND format_type(a.atttypid, a.atttypmod) = c.tipo)) = 3 AS certo
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
         CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'a_conta_nao_acumula_pedido_pelo_app_sem_pagar: corpo exato (md5)', 'AUSENTE',
         COALESCE((SELECT h FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'a_conta_nao_acumula_pedido_pelo_app_sem_pagar: uma so, SECURITY DEFINER plpgsql VOLATILE, search_path fixo, retorno trigger e EXECUTE so do dono', 'AUSENTE',
         CASE WHEN (SELECT n FROM fn) = 0 THEN 'AUSENTE' ELSE 'presente' END
  UNION ALL
  SELECT 'tr_pedido_pelo_app_sem_pagar_tem_limite: ligado em marketplace_orders com a definicao exata', 'AUSENTE',
         CASE WHEN (SELECT n FROM gatilho) = 0 THEN 'AUSENTE' ELSE 'presente' END
  UNION ALL
  SELECT 'marketplace_orders e marketplace_order_history: as colunas que a regra le, nos tipos esperados', 'sim',
         CASE WHEN (SELECT certo FROM colunas) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'create_marketplace_order_v24: existe, uma so', 'sim',
         CASE WHEN to_regprocedure('public.create_marketplace_order_v24(jsonb,numeric,numeric,text,uuid,text,text,text,text,jsonb,text,text,uuid)') IS NOT NULL
                AND (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'create_marketplace_order_v24') = 1
              THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
