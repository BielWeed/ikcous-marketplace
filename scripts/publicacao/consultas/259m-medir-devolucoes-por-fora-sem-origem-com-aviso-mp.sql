-- 259m — MEDICAO, so leitura, das devolucoes por fora sem origem gravada + aviso/estorno do Mercado Pago.
-- Decisao do socio e do dono ao fechar #2134 e concluir #2187: contar (so leitura) quantos registros
-- antigos sem origem + aviso MP existem na Savy e na IKCOUS antes de dar o assunto por fechado.
-- Molde da 41m/42m/45m/196m: UM SELECT de ROL ABERTO (tipo | objeto | detalhe), sem coluna `ok`;
-- nunca e prova do portao da release. Rodar em `ikcous-publicada` e `savy` via conferir-banco-da-loja.yml.
--
-- NENHUM DADO PESSOAL NEM VALOR: apenas contagens agregadas. Nenhum id de pedido, devolucao ou refund,
-- nenhum nome, e-mail, CPF, motivo, observacao, texto livre nem valor em reais sai no log publico.
--
-- Saida: tipo | objeto | detalhe (chave=valor separados por `|`). Blocos:
--   controle                 quem leu (superusuario, bypassrls), se a RLS vale nas 4 tabelas e se
--                            as colunas/tabela da migration 20261675000000 estao presentes.
--   devolucoes_por_fora      devolucoes com `reembolso_manual = true`, separando sem/com `origem_saida`,
--                            concluidas vs nao concluidas, com aviso em `devolucao_conferencia_mp` e com
--                            estorno do MP (`order_refunds`) no mesmo pedido (inclusive apos a conclusao).
--   conferencia_mp           linhas de `devolucao_conferencia_mp` por tipo de aviso (`mp_nao_conferido` e
--                            `possivel_pagamento_em_dobro`), sem/com origem e com refund `sistema` no pedido.
--   estornos_manuais_pedido  pedidos com `payment_status = 'estornado'` e carimbo manual, sem/com
--                            `estorno_manual_origem_saida`, e com refund/devolucao por fora no pedido.
WITH dev AS (
  SELECT
    d.reembolso_manual,
    d.origem_saida,
    cm.aviso AS aviso_mp,
    d.status = 'concluida' AS concluida,
    d.resolucao_final = 'reembolso' AS resolucao_reembolso,
    d.refund_id IS NULL AS sem_refund,
    d.refund_id IS NOT NULL AS tem_refund_vinculado,
    d.origem_saida IS NULL AS sem_origem,
    cm.aviso IS NOT NULL AS tem_aviso_mp,
    EXISTS(
      SELECT 1
      FROM public.order_refunds AS rf
      WHERE rf.order_id = d.order_id
    ) AS tem_qualquer_refund,
    EXISTS(
      SELECT 1
      FROM public.order_refunds AS rf
      WHERE
        rf.order_id = d.order_id
        AND rf.solicitado_por = 'sistema'
        AND rf.status = 'concluido'
        AND rf.mp_chargeback_id IS NULL
    ) AS tem_refund_sistema,
    EXISTS(
      SELECT 1
      FROM public.order_refunds AS rf
      WHERE
        rf.order_id = d.order_id
        AND rf.solicitado_por = 'sistema'
        AND rf.status = 'concluido'
        AND rf.mp_chargeback_id IS NULL
        AND rf.created_at >= COALESCE(d.concluida_em, d.updated_at)
    ) AS tem_refund_sistema_apos
  FROM public.devolucoes AS d
  LEFT JOIN public.devolucao_conferencia_mp AS cm
    ON d.id = cm.devolucao_id
  WHERE
    d.reembolso_manual
    OR d.origem_saida IS NOT NULL
    OR cm.devolucao_id IS NOT NULL
),

conf AS (
  SELECT
    cm.aviso,
    d.origem_saida IS NULL AS sem_origem,
    EXISTS(
      SELECT 1
      FROM public.order_refunds AS rf
      WHERE
        rf.order_id = d.order_id
        AND rf.solicitado_por = 'sistema'
        AND rf.status = 'concluido'
        AND rf.mp_chargeback_id IS NULL
    ) AS tem_refund_sistema
  FROM public.devolucao_conferencia_mp AS cm
  INNER JOIN public.devolucoes AS d
    ON cm.devolucao_id = d.id
),

ped_est AS (
  SELECT
    o.estorno_manual_origem_saida,
    o.estorno_manual_registrado_em IS NOT NULL AS tem_carimbo,
    o.estorno_manual_origem_saida IS NULL AS sem_origem,
    EXISTS(
      SELECT 1
      FROM public.order_refunds AS rf
      WHERE
        rf.order_id = o.id
        AND rf.status = 'concluido'
    ) AS tem_refund_concluido,
    EXISTS(
      SELECT 1
      FROM public.order_refunds AS rf
      WHERE
        rf.order_id = o.id
        AND rf.solicitado_por = 'sistema'
        AND rf.status = 'concluido'
        AND rf.mp_chargeback_id IS NULL
    ) AS tem_refund_sistema,
    EXISTS(
      SELECT 1
      FROM public.devolucoes AS dv
      WHERE
        dv.order_id = o.id
        AND dv.reembolso_manual
    ) AS tem_devolucao_manual
  FROM public.marketplace_orders AS o
  WHERE
    o.payment_status = 'estornado'
    OR o.estorno_manual_origem_saida IS NOT NULL
),

r (ordem, tipo, objeto, detalhe) AS (
  SELECT
    0,
    'controle',
    'quem leu',
    'usuario=' || current_user
    || '|superusuario=' || COALESCE((
      SELECT rolsuper::text
      FROM pg_roles
      WHERE rolname = current_user
    ), '?')
    || '|bypassrls=' || COALESCE((
      SELECT rolbypassrls::text
      FROM pg_roles
      WHERE rolname = current_user
    ), '?')
    || '|rls_vale_devolucoes=' || COALESCE(row_security_active('public.devolucoes')::text, '?')
    || '|rls_vale_conferencia_mp=' || COALESCE(row_security_active('public.devolucao_conferencia_mp')::text, '?')
    || '|rls_vale_order_refunds=' || COALESCE(row_security_active('public.order_refunds')::text, '?')
    || '|rls_vale_marketplace_orders=' || COALESCE(row_security_active('public.marketplace_orders')::text, '?')
  UNION ALL
  SELECT
    1,
    'controle',
    'schema_20261675',
    'devolucoes_origem_saida=' || CASE
      WHEN EXISTS(
        SELECT 1
        FROM pg_attribute AS a
        WHERE
          a.attrelid = to_regclass('public.devolucoes')
          AND a.attname = 'origem_saida'
          AND a.attnum > 0
          AND NOT a.attisdropped
      ) THEN 'presente'
      ELSE 'ausente'
    END
    || '|orders_estorno_origem=' || CASE
      WHEN EXISTS(
        SELECT 1
        FROM pg_attribute AS a
        WHERE
          a.attrelid = to_regclass('public.marketplace_orders')
          AND a.attname = 'estorno_manual_origem_saida'
          AND a.attnum > 0
          AND NOT a.attisdropped
      ) THEN 'presente'
      ELSE 'ausente'
    END
    || '|tabela_conferencia_mp=' || CASE
      WHEN to_regclass('public.devolucao_conferencia_mp') IS NOT NULL THEN 'presente'
      ELSE 'ausente'
    END
  UNION ALL
  SELECT
    10,
    'devolucoes_por_fora',
    'resumo_geral',
    'qtd_reembolso_manual=' || count(*) FILTER (WHERE reembolso_manual)::text
    || '|concluidas_reembolso_manual=' || count(*) FILTER (WHERE reembolso_manual AND concluida)::text
    || '|concluidas_sem_origem=' || count(*) FILTER (WHERE reembolso_manual AND concluida AND sem_origem)::text
    || '|nao_concluidas_sem_origem=' || count(*) FILTER (WHERE reembolso_manual AND NOT concluida AND sem_origem)::text
    || '|com_origem_gravada=' || count(*) FILTER (WHERE reembolso_manual AND NOT sem_origem)::text
    || '|origem_mp_painel_vinculadas=' || count(*) FILTER (WHERE origem_saida = 'mp_painel' AND tem_refund_vinculado)::text
  FROM dev
  UNION ALL
  SELECT
    11,
    'devolucoes_por_fora',
    'sem_origem_e_mp',
    'sem_origem_qtd=' || count(*) FILTER (WHERE reembolso_manual AND sem_origem)::text
    || '|concluidas_reembolso_sem_refund=' || count(*) FILTER (
      WHERE reembolso_manual AND sem_origem AND concluida AND resolucao_reembolso AND sem_refund
    )::text
    || '|com_aviso_conferencia_mp=' || count(*) FILTER (WHERE reembolso_manual AND sem_origem AND tem_aviso_mp)::text
    || '|aviso_possivel_dobro=' || count(*) FILTER (
      WHERE reembolso_manual AND sem_origem AND aviso_mp = 'possivel_pagamento_em_dobro'
    )::text
    || '|aviso_mp_nao_conferido=' || count(*) FILTER (
      WHERE reembolso_manual AND sem_origem AND aviso_mp = 'mp_nao_conferido'
    )::text
    || '|com_qualquer_order_refund_no_pedido=' || count(*) FILTER (
      WHERE reembolso_manual AND sem_origem AND tem_qualquer_refund
    )::text
    || '|com_refund_sistema_concluido_no_pedido=' || count(*) FILTER (
      WHERE reembolso_manual AND sem_origem AND tem_refund_sistema
    )::text
    || '|com_refund_sistema_apos_conclusao=' || count(*) FILTER (
      WHERE reembolso_manual AND sem_origem AND tem_refund_sistema_apos
    )::text
    || '|concluida_com_aviso_ou_refund_sistema=' || count(*) FILTER (
      WHERE reembolso_manual AND sem_origem AND concluida AND (tem_aviso_mp OR tem_refund_sistema)
    )::text
  FROM dev
  UNION ALL
  SELECT
    12,
    'devolucoes_por_fora',
    'por_origem_gravada',
    'gaveta=' || count(*) FILTER (WHERE origem_saida = 'gaveta')::text
    || '|banco_pix=' || count(*) FILTER (WHERE origem_saida = 'banco_pix')::text
    || '|maquininha=' || count(*) FILTER (WHERE origem_saida = 'maquininha')::text
    || '|mp_painel=' || count(*) FILTER (WHERE origem_saida = 'mp_painel')::text
    || '|nula=' || count(*) FILTER (WHERE sem_origem)::text
  FROM dev
  UNION ALL
  SELECT
    20,
    'conferencia_mp',
    'avisos_na_tabela',
    'qtd_avisos=' || count(*)::text
    || '|mp_nao_conferido=' || count(*) FILTER (WHERE aviso = 'mp_nao_conferido')::text
    || '|possivel_pagamento_em_dobro=' || count(*) FILTER (WHERE aviso = 'possivel_pagamento_em_dobro')::text
    || '|em_devolucao_sem_origem=' || count(*) FILTER (WHERE sem_origem)::text
    || '|em_devolucao_com_origem=' || count(*) FILTER (WHERE NOT sem_origem)::text
    || '|com_refund_sistema_concluido_no_pedido=' || count(*) FILTER (WHERE tem_refund_sistema)::text
  FROM conf
  UNION ALL
  SELECT
    30,
    'estornos_manuais_pedido',
    'marketplace_orders',
    'estornados_com_carimbo=' || count(*) FILTER (WHERE tem_carimbo)::text
    || '|sem_origem_gravada=' || count(*) FILTER (WHERE tem_carimbo AND sem_origem)::text
    || '|com_origem_gravada=' || count(*) FILTER (WHERE NOT sem_origem)::text
    || '|sem_origem_com_refund_concluido=' || count(*) FILTER (WHERE tem_carimbo AND sem_origem AND tem_refund_concluido)::text
    || '|sem_origem_com_refund_sistema_concluido=' || count(*) FILTER (WHERE tem_carimbo AND sem_origem AND tem_refund_sistema)::text
    || '|sem_origem_com_devolucao_por_fora=' || count(*) FILTER (WHERE tem_carimbo AND sem_origem AND tem_devolucao_manual)::text
  FROM ped_est
)

SELECT
  tipo,
  objeto,
  detalhe
FROM r
ORDER BY ordem, objeto COLLATE "C";
