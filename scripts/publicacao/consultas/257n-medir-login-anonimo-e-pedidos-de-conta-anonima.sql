-- 257n-medir-login-anonimo-e-pedidos-de-conta-anonima: MEDICAO ANTES do apply da 20261704000000 (a conta com 3 pedidos pelo app sem pagar espera 24 h).
-- SO LEITURA. So CONTAGENS: nenhuma linha devolve id, e-mail, telefone ou qualquer dado de conta ou de cliente. Rode em CADA loja.
-- REGRA DE PARADA: se UMA destas contagens for maior que zero, o login anonimo ("entrar sem cadastro") esta em uso: cada visita vira uma "conta" nova,
-- a regra por conta NAO protege o estoque da loja e o apply da 20261704000000 PARA (volta ao socio). Zero nas duas = pode seguir (ligado-mas-nunca-usado
-- nao aparece aqui: o interruptor mora no Auth do projeto, painel do Supabase; confira la tambem).
-- Le auth.users (campo is_anonymous, lido por to_jsonb para a consulta nao quebrar em banco sem a coluna) e marketplace_orders (so contagem).
WITH anonimas AS (
  SELECT u.id FROM auth.users u WHERE (to_jsonb(u) ->> 'is_anonymous')::boolean IS TRUE
), itens(ordem, item, valor) AS (
  SELECT 1, '(iv) contas ANONIMAS (auth.users.is_anonymous) existentes: se > 0, o login anonimo esta em uso e o apply PARA', (SELECT count(*) FROM anonimas)::text
  UNION ALL
  SELECT 2, '(iv) pedidos pelo app (com o carimbo da v24: expires_at) feitos por contas ANONIMAS, em qualquer data: se > 0, o apply PARA',
         (SELECT count(*) FROM public.marketplace_orders o JOIN anonimas a ON a.id = o.user_id WHERE o.expires_at IS NOT NULL)::text
)
SELECT item, valor FROM itens ORDER BY ordem;
