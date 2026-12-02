-- 251a-conferir-o-comprovante-aguenta-o-dia-forte-aplicado: DEPOIS da 20261700000000 (reivindicar_email_de_confirmacao md5 12bfa64191112bb162471e4f00a980aa,
-- reivindicar_comprovante_da_visitante md5 beaa9cec97f28ca863f00d6618230755, e as duas funcoes novas: teto_diario_do_comprovante_na_loja md5
-- 85ad76f507aaa5f10fa1a2a94ddbc6a5 e o_teto_do_comprovante_da_loja_foi_atingido md5 11e463e72b5b2a314a2d301edab7a0ca).
-- SO LEITURA, so catalogo; rol fechado de 9 linhas (o mesmo da 251b). Nao le pedido nem contador e nao chama nenhuma funcao. Comportamento (o 41o comprovante do dia
-- passa e o 151o e recusado nas duas portas, o pedido pago continua furando, o teto de 10 do destinatario nao muda, a pergunta "o teto da loja foi o motivo?" concorda
-- com a reserva, mutantes, rollback byte a byte, corrida de duas conexoes) provado por tests/banco/o-comprovante-aguenta-o-dia-forte-viva.cjs no CI.
WITH alvo(nome, assinatura, argumentos, retorno, definer, volatil) AS (
  VALUES
    ('reivindicar_email_de_confirmacao', 'public.reivindicar_email_de_confirmacao(uuid)', 'p_order_id uuid', 'boolean', true, 'v'),
    ('reivindicar_comprovante_da_visitante', 'public.reivindicar_comprovante_da_visitante(uuid)', 'p_order_id uuid', 'boolean', true, 'v'),
    ('teto_diario_do_comprovante_na_loja', 'public.teto_diario_do_comprovante_na_loja()', '', 'integer', false, 's'),
    ('o_teto_do_comprovante_da_loja_foi_atingido', 'public.o_teto_do_comprovante_da_loja_foi_atingido()', '', 'boolean', true, 's')
), fn AS (
  SELECT t.nome,
    (SELECT count(*) FROM pg_proc q WHERE q.pronamespace = 'public'::regnamespace AND q.proname = t.nome) AS n,
    md5(replace(p.prosrc, chr(13), '')) AS h,
    COALESCE(p.prokind = 'f' AND p.prosecdef = t.definer AND p.proconfig = ARRAY['search_path=public']::text[]
     AND l.lanname = 'plpgsql' AND p.provolatile = t.volatil AND NOT p.proisstrict AND NOT p.proretset
     AND pg_get_function_arguments(p.oid) = t.argumentos AND pg_get_function_result(p.oid) = t.retorno, false) AS atributos,
    COALESCE(has_function_privilege('service_role', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
     AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
     AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
                     WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE'), false) AS acl
  FROM alvo t
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(t.assinatura)
  LEFT JOIN pg_language l ON l.oid = p.prolang
), apoio AS (
  SELECT COALESCE(to_regclass('public.email_da_loja_contadores') IS NOT NULL
    AND (SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = to_regprocedure('public.reservar_vaga_de_email(text,integer)'))
        = '373815e668edf9480d2dce94fb59d467', false) AS certo
), itens(item, esperado, vivo) AS (
  SELECT 'controle: funcoes de public visiveis a este papel', 'sim',
    CASE WHEN (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) > 0 THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'reivindicar_email_de_confirmacao: corpo exato (md5)', '12bfa64191112bb162471e4f00a980aa',
    COALESCE((SELECT h FROM fn WHERE nome = 'reivindicar_email_de_confirmacao'), 'AUSENTE')
  UNION ALL
  SELECT 'reivindicar_comprovante_da_visitante: corpo exato (md5)', 'beaa9cec97f28ca863f00d6618230755',
    COALESCE((SELECT h FROM fn WHERE nome = 'reivindicar_comprovante_da_visitante'), 'AUSENTE')
  UNION ALL
  SELECT 'as duas reservas: uma so cada, assinatura, atributos (plpgsql, SECURITY DEFINER, VOLATILE, search_path=public) e EXECUTE so do service_role', 'sim',
    CASE WHEN (SELECT bool_and(n = 1 AND atributos AND acl) FROM fn WHERE nome IN ('reivindicar_email_de_confirmacao', 'reivindicar_comprovante_da_visitante')) THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'teto_diario_do_comprovante_na_loja: corpo exato (md5)', '85ad76f507aaa5f10fa1a2a94ddbc6a5',
    COALESCE((SELECT h FROM fn WHERE nome = 'teto_diario_do_comprovante_na_loja'), 'AUSENTE')
  UNION ALL
  SELECT 'teto_diario_do_comprovante_na_loja: uma so, atributos (plpgsql, STABLE, search_path=public, integer, sem argumento) e EXECUTE so do service_role', 'sim',
    CASE WHEN (SELECT n = 1 AND atributos AND acl FROM fn WHERE nome = 'teto_diario_do_comprovante_na_loja') THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'o_teto_do_comprovante_da_loja_foi_atingido: corpo exato (md5)', '11e463e72b5b2a314a2d301edab7a0ca',
    COALESCE((SELECT h FROM fn WHERE nome = 'o_teto_do_comprovante_da_loja_foi_atingido'), 'AUSENTE')
  UNION ALL
  SELECT 'o_teto_do_comprovante_da_loja_foi_atingido: uma so, atributos (plpgsql, SECURITY DEFINER, STABLE, search_path=public, boolean, sem argumento) e EXECUTE so do service_role', 'sim',
    CASE WHEN (SELECT n = 1 AND atributos AND acl FROM fn WHERE nome = 'o_teto_do_comprovante_da_loja_foi_atingido') THEN 'sim' ELSE 'nao' END
  UNION ALL
  SELECT 'a tabela dos contadores e reservar_vaga_de_email, como a 20261217000000 deixou', 'sim',
    CASE WHEN (SELECT certo FROM apoio) THEN 'sim' ELSE 'nao' END
)
SELECT item, esperado, vivo, vivo = esperado AS ok FROM itens ORDER BY ok, item;
