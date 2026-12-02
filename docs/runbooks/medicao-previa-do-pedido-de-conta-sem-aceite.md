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
  pela regra de PARADA acima. O apply NÃO a consulta sozinho (ver "O que NÃO está travado").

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

## O que NÃO está travado (para ninguém supor o contrário)

- O pré-voo da própria migration (`B1_BASELINE_DIVERGENT`) só confere corpos de função, atributos, dono e ACL. **Não lê pedido**, então o apply NÃO se recusa
  sozinho quando a regra de PARADA dispara. Quem trava é esta medição lida por uma pessoa antes do apply.
- Se o sócio quiser que o apply se recuse sozinho, o menor caminho é um passo `DO` de pré-voo na migration (ou uma ficha de pré-voo) que levanta exceção
  quando `entregues_apos_mais_de_7_dias_em_novo > 0`. Isso é decisão de arquitetura (o apply passaria a depender de dado da loja e pararia também as lojas de
  teste), por isso NÃO foi feito.
- A regra só vale para pedido de conta **criado depois de 2026-12-03 18:00 UTC**: o pedido anterior nunca é cancelado por ela (continua parado e prendendo
  estoque até a lojista agir). Se o apply passar muito dessa data, o pedido de conta criado entre o corte e o apply, já com mais de 7 dias, vence na primeira
  varredura depois do apply: troque a data (as duas funções da migration e `INICIO_DA_REGRA_DE_CONTA_ISO` da edge) antes de aplicar.

## Depois do apply

Repita a ficha uma semana depois: `pendentes_de_conta_hoje` deve parar de crescer. Os cancelados pela regra têm a nota `visitante_sem_confirmacao_72h`
(a mesma do visitante; a diferença é `user_id` preenchido).
