# Medição prévia: o pedido de conta sem aceite vai vencer em 7 dias

Antes de aplicar a migration `20261703000000` (o pedido "pagar na entrega/retirada" de quem TEM CONTA que a loja não aceitou nem marcou
pagamento passa a ser cancelado sozinho depois de 7 dias; o visitante segue em 72 h), meça em CADA loja com venda real o que essa regra faria.

## A regra de PARADA (uma frase)

**Se `entregues_apos_mais_de_7_dias_em_novo` for MAIOR QUE ZERO na Savy, PARE e volte ao sócio**: a regra teria cancelado venda que a lojista
fechou e entregou. A saída é a opção C (só aviso e lista, sem cancelar), e isso é decisão do sócio, não de quem aplica.

## A ficha: `256m-medir-o-pedido-de-conta-sem-aceite-antes-dos-7-dias`

- Arquivo: `scripts/publicacao/consultas/256m-medir-o-pedido-de-conta-sem-aceite-antes-dos-7-dias.sql`.
- **Só leitura, um `SELECT`, uma linha, sem dado pessoal**: contagens, datas (sem hora) e percentis em dias. Nenhum id de pedido, nome, e-mail, telefone,
  nota ou valor. Lê só `marketplace_orders` e `marketplace_order_history`.
- **Rol aberto, nunca portão**: não tem coluna `ok`, não está em `ROL_FECHADO_POR_CONSULTA` nem em `CONSULTAS_DE_ROL_FECHADO`. Quem lê o resultado decide
  pela regra de PARADA acima. O apply NÃO a consulta sozinho (ver "O que está e o que NÃO está travado").

O que cada grupo de colunas responde:

| Pergunta | Colunas |
|---|---|
| Quantos pedidos de conta "na entrega/retirada" estão em Novo, sem aceite, hoje? E há mais de 3, 6 e 7 dias? | `pendentes_de_conta_hoje`, `parados_ha_mais_de_3_dias`, `..._6_dias`, `..._7_dias` |
| De quando são (mín e máx de data) e qual a idade (p50, p90, máxima, em dias)? | `parado_mais_antigo_criado_em`, `parados_mais_de_7_dias_primeiro/ultimo_criado_em`, `parados_idade_p50/p90/maxima_dias` |
| Quantos o corte de 2026-12-03 18:00 UTC deixa em paz (criados antes)? | `parados_criados_antes_do_corte` |
| Quantos pedidos de conta a loja ACEITOU depois de mais de 3, 6 e 7 dias em Novo? | `aceitos_apos_mais_de_3/6/7_dias_em_novo`, `aceitos_de_conta_no_total` |
| **Quantos foram ENTREGUES depois de mais de 7 dias em Novo (a coluna da PARADA)?** | `entregues_apos_mais_de_7_dias_em_novo` (+ `..._sem_pagamento_marcado_hoje`, datas, `entregues_espera_p50/p90/maxima_dias`) |
| O que não dá para medir | `aceitos_sem_historico` (pedido antigo sem linha em `marketplace_order_history`) |

Aproximações rotuladas (também no cabeçalho da ficha): a "espera" é a primeira mudança de `pending` para algo que não é cancelamento menos `created_at`;
o histórico não guarda `payment_status`, então a coluna `..._sem_pagamento_marcado_hoje` usa o de hoje. A coluna da PARADA é a mais larga de propósito
(erra para o lado de parar). `rls_visivel_*` = `true` significa que a segurança por linha pode esconder linhas e o resultado NÃO vale.

## Como rodar (o caminho que já existe, só leitura)

1. Workflow `conferir-banco-da-loja` (`.github/workflows/conferir-banco-da-loja.yml:72`, `workflow_dispatch`): `consulta` =
   `256m-medir-o-pedido-de-conta-sem-aceite-antes-dos-7-dias` (menu, linha 529), `projeto` = `savy` (linha 531; repita com `ikcous-publicada`),
   `expected_sha` = o SHA completo do commit do run (obrigatório em loja assinante, linha 543).
2. O passo "Roda a consulta (só leitura)" (linhas 642-653) chama `node scripts/publicacao/conferir-banco.cjs` com `PROJETO` e `CONSULTA`; só o segredo da própria loja
   chega ao passo (linha 649, `SUPABASE_ACCESS_TOKEN_SAVY`).
3. `rodarConsulta` (`scripts/publicacao/conferir-banco.cjs:677`) exige exatamente 1 statement (`contarStatements`, linha 478) e manda a consulta ao endpoint
   `database/query/read-only` (`chamarLeitura`, linha 647), que roda como `supabase_read_only_user`: o banco recusa qualquer escrita.
4. O resultado sai como tabela no log e em `$GITHUB_STEP_SUMMARY` (linha 696). Nunca cole essa linha com dado de cliente em lugar público; esta já não traz.

## O que está e o que NÃO está travado (para ninguém supor o contrário)

- O pré-voo da migration tem dois blocos: `B1_BASELINE_DIVERGENT` confere apenas catálogo (corpos de função, atributos, dono e ACL); já o bloco `B3`
  (`DO $guarda_20261703000000$` → `B3_PEDIDO_DE_CONTA_VENCERIA_NA_1A_VARREDURA`) **lê `marketplace_orders` (só contagem)** quando vai trocar o corpo e
  recusa o apply se já existir pedido de conta criado a partir do corte, sem aceite, sem pagamento marcado nem cobrança na vaga, com mais de 7 dias
  (impede cancelamento de surpresa na primeira varredura caso o apply atrase após `2026-12-10 18:00 UTC`).
- O pré-voo da migration **NÃO lê o histórico de pedidos já entregues** (`entregues_apos_mais_de_7_dias_em_novo`), então o apply NÃO se recusa sozinho
  quando a regra de PARADA de produto dispara. Quem trava essa decisão é esta medição (`256m`) lida por uma pessoa antes do apply.
- Se o sócio quiser que o apply se recuse sozinho na regra de PARADA, o menor caminho é um passo `DO` adicional de pré-voo na migration (ou uma ficha de
  pré-voo) que levanta exceção quando `entregues_apos_mais_de_7_dias_em_novo > 0`. Isso é decisão de arquitetura (o apply passaria a depender do histórico
  de vendas da loja e pararia também lojas de teste), por isso NÃO foi feito.
- A regra só vale para pedido de conta **criado a partir de 2026-12-03 18:00 UTC**: o pedido anterior nunca é cancelado por ela (continua parado e prendendo
  estoque até a lojista agir). Se o apply passar de `2026-12-10 18:00 UTC` e existir pedido de conta pós-corte já com mais de 7 dias, o bloco `B3` recusa o
  apply antes de escrever. Caso a data de corte precise ser alterada antes de aplicar (mudar a constante no corpo altera o `md5(prosrc)` das duas funções),
  atualize **todos** os pontos abaixo juntos:
  1. `supabase/migrations/20261703000000_o_pedido_de_conta_sem_aceite_vence_em_7_dias.sql` — data na guarda `B3` (`DO $guarda_20261703000000$`), constante
     `v_inicio_da_regra_de_7_dias_para_conta` nas duas funções (`pedido__mudar_status_com_etapa` e `expirar_pedidos_vencidos`), hashes MD5 novos nos blocos
     `B1`, `B3` e `B2`, constante esperada em `v_constantes` de `B2` e cabeçalho.
  2. `supabase/migrations/rollback-manual-20261703000000_o_pedido_de_conta_sem_aceite_vence_em_7_dias.sql` — hashes MD5 novos das duas funções no pré-voo.
  3. `supabase/functions/_shared/aviso-visitante-vence.ts` — constante `INICIO_DA_REGRA_DE_CONTA_ISO`.
  4. `scripts/db-apply.cjs` — marcadores da `20261703000000` com `v_inicio_da_regra_de_7_dias_para_conta` nas duas funções.
  5. `scripts/publicacao/consultas/256m-medir-o-pedido-de-conta-sem-aceite-antes-dos-7-dias.sql` — literal do corte em `parados_criados_antes_do_corte`.
  6. `scripts/publicacao/consultas/256a-conferir-o-pedido-de-conta-sem-aceite-vence-em-7-dias-aplicado.sql` e as fichas sucessoras que pinam os hashes MD5
     (`103a`, `158a`, `159a` e `234a`).
  7. `scripts/frota/canais-de-backend.json` — comentário da `20261703000000` (data e hashes MD5).
  8. Testes e documentação que fixam a data ou os hashes: `supabase/functions/_shared/aviso-visitante-vence_test.ts`,
     `tests/banco/o-pedido-de-conta-sem-aceite-vence-em-7-dias-viva.cjs`, `tests/banco/o-pedido-de-conta-sem-aceite-vence-em-7-dias-posterior.cjs`,
     `tests/ci_conferir_banco_test.ts`, `tests/migration_o_pix_pago_no_ultimo_minuto_nao_perde_o_pedido_test.ts`, `tests/banco/LEIA-ME.md` e este runbook
     (`scripts/publicacao/verificar-pagamentos-ikcous.cjs` e `supabase/functions/_shared/aviso-visitante-vence_paridade_test.ts` leem a migration dinamicamente).

## Depois do apply

Repita a ficha uma semana depois: `pendentes_de_conta_hoje` deve parar de crescer. Os cancelados pela regra têm a nota `visitante_sem_confirmacao_72h`
(a mesma do visitante; a diferença é `user_id` preenchido).
