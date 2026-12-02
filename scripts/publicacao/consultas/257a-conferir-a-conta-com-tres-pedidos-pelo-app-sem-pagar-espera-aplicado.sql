-- 257a-conferir-a-conta-com-tres-pedidos-pelo-app-sem-pagar-espera-aplicado: DEPOIS da 20261704000000; exige a funcao do gatilho com o corpo desta
-- (md5 b6a47640c4fe4e27ed3231443e948b2e), SECURITY DEFINER, plpgsql, search_path fixo, retorno trigger e EXECUTE so do dono; o gatilho
-- tr_pedido_pelo_app_sem_pagar_tem_limite ligado em marketplace_orders com a definicao exata; e as premissas (as colunas que a regra le e a
-- create_marketplace_order_v24). Antes do apply responde o que esta vivo (AUSENTE), nunca erro.
-- SO LEITURA, so catalogo; rol fechado de 6 linhas (o mesmo da 257b). Nenhum dado de loja, de pedido ou de cliente e lido, nenhuma funcao e chamada.
WITH fn AS (
  SELECT (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = 'a_conta_nao_acumula_pedido_pelo_app_sem_pagar') AS n,
         md5(replace(p.prosrc, chr(13), '')) AS h,
         COALESCE(p.prokind = 'f' AND p.prosecdef AND l.lanname = 'plpgsql' AND p.provolatile = 'v'
           AND p.proconfig = ARRAY['search_path=public, pg_temp']::text[]
           AND pg_get_function_result(p.oid) = 'trigger' AND pg_get_function_arguments(p.oid) = ''
           AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                            WHERE a.privilege_type = 'EXECUTE' AND a.grantee <> p.proowner), false) AS atributos
    FROM (SELECT 1) x
    LEFT JOIN pg_proc p ON p.oid = to_regprocedure('public.a_conta_nao_acumula_pedido_pelo_app_sem_pagar()')
    LEFT JOIN pg_language l ON l.oid = p.prolang
), gatilho AS (
  SELECT count(*) AS n FROM pg_trigger t
   WHERE NOT t.tgisinternal AND t.tgenabled = 'O' AND t.tgname = 'tr_pedido_pelo_app_sem_pagar_tem_limite'
     AND pg_get_triggerdef(t.oid) = 'CREATE TRIGGER tr_pedido_pelo_app_sem_pagar_tem_limite BEFORE INSERT ON public.marketplace_orders FOR EACH ROW WHEN (((new.canal IS DISTINCT FROM ''presencial''::text) AND (new.user_id IS NOT NULL) AND (new.payment_status = ''aguardando''::text) AND (new.expires_at IS NOT NULL))) EXECUTE FUNCTION a_conta_nao_acumula_pedido_pelo_app_sem_pagar()'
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
  SELECT 'a_conta_nao_acumula_pedido_pelo_app_sem_pagar: corpo exato (md5)', 'b6a47640c4fe4e27ed3231443e948b2e',
         COALESCE((SELECT h FROM fn), 'AUSENTE')
  UNION ALL
  SELECT 'a_conta_nao_acumula_pedido_pelo_app_sem_pagar: uma so, SECURITY DEFINER plpgsql VOLATILE, search_path fixo, retorno trigger e EXECUTE so do dono', 'sim',
         CASE WHEN (SELECT n = 0 FROM fn) THEN 'AUSENTE' WHEN (SELECT n = 1 AND atributos FROM fn) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'tr_pedido_pelo_app_sem_pagar_tem_limite: ligado em marketplace_orders com a definicao exata', 'sim',
         CASE WHEN (SELECT n FROM gatilho) = 1 THEN 'sim' ELSE 'AUSENTE' END
  UNION ALL
  SELECT 'marketplace_orders e marketplace_order_history: as colunas que a regra le, nos tipos esperados', 'sim',
         CASE WHEN (SELECT certo FROM colunas) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'create_marketplace_order_v24: existe, uma so', 'sim',
         CASE WHEN to_regprocedure('public.create_marketplace_order_v24(jsonb,numeric,numeric,text,uuid,text,text,text,text,jsonb,text,text,uuid)') IS NOT NULL
                AND (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'create_marketplace_order_v24') = 1
              THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, COALESCE(vivo = esperado, false) AS ok FROM itens ORDER BY ok, item;
