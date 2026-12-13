# Estado de vida da loja — pôr para dormir, acordar e encerrar (plano L8, Lote 4)

Cada loja da caderneta da frota (`public.frota_lojas`, no banco onde a caderneta de produção mora,
`IKCOUS_FROTA_URL`) tem um estado:

| Estado | O que a cliente da loja vê | Quem decide |
|---|---|---|
| `ativa` | a loja normal | — |
| `adormecida` | página "<Nome da loja> está fechada no momento." (HTTP 503) | a regra de cobrança (assinatura vencida e não paga) |
| `encerrada` | página "<Nome da loja> não está mais no ar." (HTTP 410) | **só com ordem ESCRITA do dono** |

As páginas de loja fechada são do porteiro do Lote 2 do L8. Antes dele estar no ar, loja fora de
`ativa` responde como endereço desconhecido (a `resolver_loja` antiga a ignora).

**IKCOUS (`cafkrminfnokvgjqtkle`) e Savy (`gnjsrucsmjkajijrakzr`) nunca dormem**
(`scripts/frota/politica.json` → `lojasQueNuncaDormem`): o comando recusa e o banco recusa, até
pela porta.

## Como funciona (e por que o comando só IMPRIME)

- A caderneta de produção mora num banco que só a sessão alcança, pelo MCP do Supabase; nenhum
  workflow escreve lá.
- O comando `scripts/frota/estado-da-loja.mjs` confere tudo o que dá para conferir daqui e imprime
  **uma** instrução `select * from public.frota_mudar_estado(...)`. Quem a roda é a sessão, pelo MCP,
  no banco da caderneta.
- No banco (migration `20261470000000`), a porta `frota_mudar_estado` confere de novo: estado atual,
  release, confirmação, validade. Um gatilho recusa qualquer `UPDATE` direto do estado. Cada mudança
  grava uma linha em `public.frota_estado_historico` (quem, quando, de, para, release, motivo).
- **Quem fez vai no motivo.** A coluna `quem` do histórico é o usuário do banco que rodou a instrução,
  e pelo MCP ele é sempre `postgres`: ela não diz quem decidiu. Por isso o comando só aceita motivo
  que começa com o autor, no formato `por <nome>: <motivo>` (ex.: `por Gabriel: assinatura vencida em
  20/11`). Sem isso ele sai com `2` e não imprime nada.
- **Só sai do ar a loja que consegue voltar.** O `--acordar` precisa do canal de backend da loja em
  `scripts/frota/canais-de-backend.json` (é por ele que confere e conserta o banco dela). Sem canal, o
  comando recusa as três ações com a mesma mensagem, para nunca deixar fora do ar uma loja que
  pagou e não consegue acordar. Loja só de front (`politica.json` → `lojasSemBackendGerenciado`)
  não precisa de canal.
- A instrução impressa vale **30 minutos**. Passou disso, gere outra.
- Saída do comando: `0` = instrução impressa; `1` = recusado ou loja não pronta; `2` = uso errado.
  No `--depois-de-mudar` (a reserva da caderneta, seção abaixo): `0` = reserva em dia ou desligada; `1` =
  reserva **não** regravada; `2` = uso errado.

## Antes da primeira vez

A migration `20261470000000_a_loja_muda_de_estado_so_pela_porta.sql` tem de estar no banco da
caderneta (e em cada banco do canal). Pelo MCP, no banco da caderneta: consulta
`183b-antes-a-loja-muda-de-estado-so-pela-porta-ausente` (todas as linhas `ok = true`), a migration,
e depois `183a-conferir-a-loja-muda-de-estado-so-pela-porta-aplicado` (9 linhas, todas `ok = true`).

## Ver o estado de todas as lojas (só leitura)

```powershell
node scripts/frota/estado-da-loja.mjs --ver
```

Para uma loja só:

```powershell
node scripts/frota/estado-da-loja.mjs --ver --loja "<id da loja>"
```

Rode o `select` impresso pelo MCP. Ele devolve as lojas (sem URL nem chave do banco delas) e as 20
últimas mudanças. Anote o `estado_sha` da loja: é a `--base` para acordá-la. Ele é a release em
que a loja **saiu do ar** e não muda entre `adormecida` e `encerrada` (adormecida na release A e
encerrada depois na B continua com `estado_sha` = A). Só muda quando a loja sai de `ativa` ou volta
a ela. A linha do histórico guarda sempre a release do momento de cada mudança.

## A release que está no ar

Todo comando que muda o estado exige `--sha` = a release que a produção serve agora. Para ver:

```powershell
(Invoke-WebRequest -UseBasicParsing "https://ickous-marketplace.vercel.app/version.json").Content
```

O valor é o `codeSha`. Se você passar outro, o comando recusa e diz qual é o certo.

## Regra decidida para mensalidade atrasada (26/11/2026) — AINDA NÃO IMPLEMENTADA

A regra fecha a **entrada** e deixa a **saída** aberta. A loja para de aceitar pedido novo, e
quem recusa é o servidor. O painel da lojista continua aberto, para ela entregar, estornar e
pagar. "Dia 0" é o vencimento da mensalidade ou o fim do teste.

| Quando | Cliente final | Lojista |
|---|---|---|
| Teste: dia 0 a 3. Pagante: dia 0 a 10 | Loja normal | Tudo normal e uma faixa "suas vendas pausam em DD/MM" |
| Vendas pausadas | A loja abre, mas recusa pedido novo e mostra o contato da loja | Painel inteiro: entrega, estorno, devolução, o que deve e como pagar |
| Passados 30 dias do **fim da assinatura** (no atraso, do dia 61 em diante; [quadro abaixo](#quando-dá-para-adormecer-30-dias-depois-do-fim-da-assinatura)), com as quatro consultas zeradas | Página "fechada" (`--adormecer`) | Nada pendente |
| Encerrar | "Não está mais no ar" | Só com ordem escrita do dono, depois do dia 60 e nunca antes do prazo de adormecer, com a cópia dos dados oferecida |
| Pagou | Volta a vender no próximo pedido | A faixa some |

- Loja antiga em teste: nunca pausar na sexta, no sábado ou no domingo; a pausa passa
  para a segunda seguinte. Loja que entrou pagando: o dia é o que o app de gestão
  calcula (também pula feriado nacional e véspera), e a loja nunca pausa antes dele.
- Pausar é manual, com um clique numa lista que o sistema monta.
- Reabrir é automático, quando o pagamento é registrado.
- A Savy fica fora da pausa até o dono dizer o contrário.
- **O ramo da pagante vale só para a assinatura que entrou pagando** (decisão "sem teste grátis",
  26/11/2026): a ficha com a marca de quem pagou a 1ª mensalidade no balcão, no app de gestão. Só
  ela recebe o dia da pausa (`pausa_em`, em [assinatura-da-loja.md](assinatura-da-loja.md)) e entra
  nas listas de pausar e de adormecer. **Savy e IKCOUS ficam fora**: nunca recebem o dia e nunca
  entram nessas listas; a mensalidade atrasada delas segue o cartão "Atrasada" de sempre.
- **Enquanto a "pausa de vendas" não existir no servidor**, a loja adormecida continua aceitando
  pedido de quem já estava com ela aberta ou com o app guardado no aparelho, e perde o painel.
  Por isso, hoje, adormecer exige as quatro consultas zeradas, e isso vale também para encerrar.
  Desde o PR #1932, a aba que abre ou recarrega a loja descobre que ela fechou: o Service Worker
  apaga as páginas guardadas e manda as abas recarregarem. A brecha que fica é o **app vivo**: a
  aba já aberta que só navega por dentro do app não pede página nova, então só recebe o aviso
  quando outra abertura bate no porteiro, e só recarrega se tiver o receptor
  (`instalarReceptorDaLojaFechada`, no `main.tsx`). A aba aberta antes da versão com o receptor,
  ou num navegador sem Service Worker, segue vendendo até alguém recarregar; com pagamento ou
  envio de pedido em curso, a recarga fica para o próximo momento seguro (`recarregarSeSeguro`).

## Loja que saiu: o contrato terminou sem continuar (28/11/2026)

Decisão do sócio: a **saída registrada** pelo dono no app de gestão é o que para a vitrine. O app
de gestão lista o contrato que terminou sem continuar a partir do 11º dia depois do fim (a mesma
conta da pausa); o dono toca uma vez e a gestão grava a assinatura como `cancelada` no banco da
loja.

- **O que a loja faz** (migration `20261661000000`, que só redefine
  `motivo_da_loja_nao_aceitar_pedido()`): com a assinatura `cancelada`, a **pausa ligada** nesta
  loja (`pausa_de_vendas.vale_pela_assinatura = true`) e a chave da gestão definida, a vitrine
  recusa o pedido **novo** na hora, com a mesma frase e o mesmo mecanismo da pausa da `suspensa`
  ("Esta loja não está aceitando pedidos agora."). Não há data a esperar: quem conta os dias é a
  gestão, antes de gravar a saída.
- **O que continua igual:** pedidos que já existem (pagamento, entrega, cancelamento, estorno,
  devolução), o balcão e o painel inteiro. O cartão "Sua assinatura" do Início diz "Assinatura
  encerrada": a assinatura terminou, a loja parou de receber pedidos novos e o painel continua
  aberto para entregar os pedidos que faltam. Nada de "Regularize" nem de valor em aberto.
- **Com a pausa desligada, nada muda:** a loja `cancelada` segue vendendo, como antes da
  `20261661000000`. **Hoje a pausa está desligada em todas as lojas** (nasce desligada e nenhuma
  ferramenta liga). Ligar a pausa no banco de cada loja cliente é mudança de dado em produção:
  **decisão do dono**, com a lista das lojas.
- **Manutenção vence**: com `store_config.manutencao` ligada, a frase é a da manutenção.
- **Voltar a vender:** a gestão grava outro status (ex.: `ativa`) e a loja aceita o próximo pedido;
  ou o dono desliga a pausa da loja.
- **Depois:** o painel fica aberto pelo menos 30 dias depois do fim da assinatura
  ([quadro abaixo](#quando-dá-para-adormecer-30-dias-depois-do-fim-da-assinatura)); tirar do ar
  (`--adormecer`) só passado esse prazo e com as quatro consultas de pedido zeradas.
- **Conferência no banco da loja:** `217b-antes-a-loja-que-saiu-pausa-o-pedido-novo-base-vigente`
  antes do apply e `217a-conferir-a-loja-que-saiu-pausa-o-pedido-novo-aplicado` depois (só
  catálogo). Desfazer: `rollback-manual-20261661000000_a_loja_que_saiu_pausa_o_pedido_novo.sql`
  (devolve o motivo da `20261600000000`; a loja cancelada volta a vender), sempre ANTES de
  qualquer rollback da `20261600000000`.

## Quando dá para adormecer: 30 dias depois do fim da assinatura

O termo de assinatura v2 (cláusula "Guarda e exclusão") dá à lojista **30 dias depois do fim da
assinatura** para baixar as planilhas com os dados da loja. Adormecer tira o painel dela, então só
se adormece **depois desses 30 dias**: chamando de F o dia do fim, do 31º dia depois de F em diante.

| Caso | F, o dia do fim da assinatura | Adormecer só a partir de |
|---|---|---|
| Cancelamento comum (pediu para sair) | o último dia do período já pago, em que a loja ainda está no ar; sem mês pago em curso, o dia do pedido | F + 31 dias |
| Contrato de 3, 6 ou 12 meses que acabou e não continuou | o último dia do prazo para pagar e continuar (mais folgado que o dia do fim do contrato, e é a conta do app de gestão) | F + 31 dias |
| Desistência em 7 dias | o dia do pedido: a cobrança para na hora, os 30 dias das planilhas não | F + 31 dias |
| Atraso (mensalidade sem pagamento) | o 30º dia depois do vencimento em aberto mais antigo, quando o termo encerra a assinatura | 61º dia depois do vencimento |

**A lista "adormecer" do app de gestão pode mostrar a loja antes desse dia, e nesse caso não se
roda o comando.** Ela mostra a atrasada já no dia 30 depois do vencimento, a desistência no mesmo
dia do pedido, e a que saiu (no fim do que pagou, ou devendo) sem esperar os 30 dias. A lista não
é a autorização: conte as datas pela ficha da loja e, na dúvida, não adormeça.

Adormecer não é o que para os pedidos. Nesse intervalo quem recusa pedido novo é a pausa de vendas
(`suspensa` ou `cancelada` com a pausa ligada naquela loja). Com a pausa desligada a loja continua
aceitando pedido: leve ao dono.

O teste vencido **sem nenhum pagamento e sem termo v2 aceito** não entra neste quadro: segue a
escada da seção seguinte.

## Quando adormecer uma loja de teste que não pagou

- **Quem avisa e quando.** O app de gestão de assinantes mostra a loja no grupo "Testes vencidos
  sem pagamento", com a frase "pausa os pedidos em DD/MM". O dia da pausa é o fim do teste + 4
  dias; se cair na sexta, no sábado ou no domingo, passa para a segunda. Do dia da pausa até o
  dia 29, a loja aparece na lista "Os pedidos deveriam estar pausados desde DD/MM" (a pausa ainda
  é manual). Só a partir do dia 30 ela vai para a lista de adormecer. Antes do dia 30, não se
  adormece.
- **Quem roda.** Para o teste sem pagamento, do dia 30 em diante, quem opera (a sessão, por ordem
  do dono, ou o dono) roda o `--adormecer` da seção seguinte com `--motivo "por <nome>: teste vencido sem pagamento"`.
- **A pagante atrasada segue a mesma escada (26/11/2026).** Esta seção vale também para a
  assinatura que entrou pagando e não pagou a mensalidade seguinte (Savy e IKCOUS nunca: veja a
  regra acima). O dia 0 é o vencimento mais antigo em aberto. O dia da pausa é o dia 0 + 11 dias
  corridos, empurrado enquanto cair em sexta, sábado, domingo, feriado nacional ou véspera (a conta
  é do app de gestão, e é a mesma do cartão "Mensalidade em aberto" e do WhatsApp). Do dia da pausa
  até o dia 29 ela aparece na lista de pausar; a partir do dia 30, na de adormecer. **Estar nessa
  lista não basta: só se adormece do 61º dia depois do vencimento em diante**
  ([quadro acima](#quando-dá-para-adormecer-30-dias-depois-do-fim-da-assinatura)), com as mesmas
  quatro consultas abaixo. O motivo fica `--motivo "por <nome>: mensalidade vencida em DD/MM sem
  pagamento"`.
- **Antes, conferir que não há pedido em aberto.** O comando não olha os pedidos (ele só fala com
  a caderneta). Pelo MCP, no banco **da loja** (o `--ref` dela, não o da caderneta), rode esta
  consulta, só leitura:

```sql
select status, payment_status, count(*) as pedidos, min(created_at) as mais_antigo
  from public.marketplace_orders
 where status not in ('cancelled', 'delivered')
 group by status, payment_status
 order by status, payment_status;
```

"Em aberto" é o mesmo corte do filtro "Em Aberto" da tela de Pedidos do painel
(`get_admin_orders_paged` com `p_status = 'open'`, migration `20260911000000`): todo pedido que não
está `cancelled` nem `delivered`. Isso pega o pedido pago ainda não entregue ou retirado
(`processing`, `shipping` — a retirada pronta também é `shipping`) e o pedido com pagamento
pendente (`pending` com `payment_status = 'aguardando'`; a reserva vencida vira `cancelled` sozinha
pelo `expirar_pedidos_vencidos`).

Rode também estas três, no mesmo banco. A consulta de cima não vê o que a loja ainda deve à
cliente depois que o pedido fecha, e a loja adormecida tira o painel da lojista:

```sql
-- dinheiro recebido em pedido cancelado que ainda não virou "estornado"
-- (estorno pedido, em andamento, que falhou ou recusado: olha o resultado, não a etapa)
select payment_status, count(*) as pedidos, min(created_at) as mais_antigo
  from public.marketplace_orders
 where status = 'cancelled'
   and payment_status in ('pago', 'pago_apos_expirar', 'recebido_na_entrega')
 group by payment_status
 order by payment_status;
```

```sql
-- devolução que a cliente abriu e ainda não terminou (prazo legal correndo)
select status, count(*) as devolucoes, min(created_at) as mais_antiga
  from public.devolucoes
 where status in ('solicitada', 'aprovada', 'em_transito', 'recebida')
 group by status
 order by status;
```

```sql
-- reembolso de devolução já concluída que ainda não chegou à cliente
-- (o pedido segue "delivered" e "pago"; o refund_id aponta sempre o reembolso que vale agora)
select r.status, count(*) as reembolsos, min(r.created_at) as mais_antigo
  from public.devolucoes d
  join public.order_refunds r on r.id = d.refund_id
 where d.status = 'concluida'
   and r.status <> 'concluido'
 group by r.status
 order by r.status;
```

- **Nenhuma linha nas quatro:** pode adormecer.
- **Alguma linha em qualquer uma:** **não adormeça.** Adie até o pedido fechar (entregue, retirado
  ou cancelado), o dinheiro voltar à cliente e a devolução terminar, e rode as quatro de novo antes
  de tentar outra vez.

## Pôr uma loja para dormir

```powershell
node scripts/frota/estado-da-loja.mjs --adormecer --loja "<id>" --ref "<ref de 20 letras>" --sha "<codeSha>" --motivo "por <seu nome>: assinatura vencida em 20/11 sem pagamento"
```

O motivo começa com `por <seu nome>: ` e aceita letras, números, espaço e `. , : ; ( ) / -`, de 3 a
200 caracteres no total. Rode a instrução
impressa pelo MCP. Ela devolve a loja com `estado = adormecida`. **Depois, o passo da reserva da
caderneta é obrigatório** (seção "Depois de mudar", abaixo).

## Acordar uma loja

```powershell
node scripts/frota/estado-da-loja.mjs --acordar --loja "<id>" --ref "<ref>" --base "<estado_sha do --ver>" --sha "<codeSha>" --motivo "por <seu nome>: pagamento confirmado em 26/11"
```

Antes de imprimir, o comando confere se o banco **daquela loja** está pronto para a release atual,
com a mesma régua do `publicar-release.mjs`: migrations no ledger, prova de objetos fresca de cada
migration nova desde a release em que ela dormiu (`--base`) e functions iguais às da release.

- **Pronta:** imprime a instrução. Rode pelo MCP.
- **Pronta, mas sem uma function que a release não mudou:** a falta não impede o acordar (a mesma
  régua do `publicar-release.mjs`), então a instrução sai. Junto, um `AVISO` (na saída de erro, nunca
  misturado à instrução) traz o comando de publicá-la (`gh workflow run publicar-functions.yml ...`),
  ou uma linha com `#` dizendo por que não há comando (canal que não publica aquela function, topo
  do ramo não lido ou com functions diferentes da release). Nada é executado: rode-o você.
- **Não pronta:** NÃO imprime a instrução. Imprime o motivo e os comandos de conserto **só daquela
  loja** (`gh workflow run ...`), um passo por vez. Rode o primeiro, espere terminar
  (`gh run watch <id>`) e rode o `--acordar` de novo. Repita até sair a instrução.
- **Loja nova com passo do `nova-loja` pendente (desde 02/12/2026):** antes de olhar a rede, se este PC
  tem o andamento local da loja (`%LOCALAPPDATA%\ikcous\frota\nova-loja\<id>.json`), o `--acordar`
  exige `banco`, `segredos` e `login` com SIM nele; senão recusa e diz qual passo falta e o comando
  de conferir (`node scripts/frota/nova-loja.mjs conferir --loja <id> --aplicar`). Sem o arquivo da
  loja (as antigas) nada muda; arquivo ilegível recusa. Montou a loja em outro PC? Confira lá e
  repita com `--sem-conferir-passos "<por que>"` (o porquê entra no motivo gravado no histórico).
  Detalhes em [ligar-loja-nova.md](ligar-loja-nova.md#o-que-cada-passo-confere-sozinho-antes-de-mexer).
- Sem canal de backend em `scripts/frota/canais-de-backend.json`, a loja não acorda: cadastre o
  canal antes.

**Três cuidados, porque a porta do banco não sabe qual release está no ar:**

1. **Não acorde loja com publicação em andamento** (`publicar-release.mjs` rodando). Espere ela
   terminar.
2. **Se a release em produção mudou depois de gerar a instrução, jogue a instrução fora** e gere
   outra com o `--acordar` (ele confere o banco para a release nova).
3. **Depois de rodar a instrução, o passo pós-acordar é obrigatório.** A própria mensagem do
   `--acordar` traz o comando pronto:

```powershell
node scripts/frota/estado-da-loja.mjs --depois-de-acordar --loja "<id>" --ref "<ref>" --sha "<o mesmo --sha da instrução>" --base "<a mesma --base da instrução>"
```

- **Saída `0`:** a produção ainda serve a release da instrução, ou mudou e o banco da loja está
  pronto para a nova. Tudo certo.
- **Saída `1` com `CRÍTICO`:** a loja está no ar com o banco atrasado para a release que está no
  ar. Faça o conserto que ele imprime (um passo por vez) e rode o passo de novo até sair `0`. Se o
  conserto for demorar, ponha a loja para dormir de novo com o `--adormecer` que ele mostra.

Se a publicação pegar uma loja que acordou no meio dela, o relatório do `publicar-release.mjs`
mostra "PRIORIDADE ALTA — loja que acordou durante a publicação" com este mesmo comando. Isso é
só uma rede de segurança (o porteiro pode levar até 60 s para mostrar a loja acordada): o passo
pós-acordar continua obrigatório.

## Encerrar uma loja (só com ordem ESCRITA do dono)

Sem a ordem escrita do dono (mensagem dele dizendo qual loja encerrar), **não rode**. Cite a ordem no
motivo.

**Antes, as mesmas quatro consultas de "Quando adormecer" (pedido em aberto, dinheiro a devolver,
estorno pendente, devolução aberta), no banco da loja.** Nenhuma linha nas quatro: pode encerrar.
Alguma linha: **não encerre**, nem com a ordem do dono — avise o dono do que falta, com os números.
Encerrar tira o painel da lojista de vez; vale ainda mais quando a loja está `ativa` (`--de ativa`),
porque aí ela pode ter vendido até agora. O comando não olha os pedidos.

```powershell
node scripts/frota/estado-da-loja.mjs --encerrar --loja "<id>" --ref "<ref>" --sha "<codeSha>" --motivo "por <seu nome>: ordem escrita do dono em 26/11, encerrar" --confirmar "ENCERRAR <id>"
```

Por padrão encerra uma loja `adormecida`. Para encerrar uma `ativa`, acrescente `--de ativa`.
A frase de `--confirmar` tem de ser exatamente `ENCERRAR ` seguido do id.

## Depois de mudar: a reserva da caderneta (obrigatório em adormecer, encerrar e acordar)

A reserva (cópia pública da caderneta que o porteiro usa se a caderneta cair, ver
[reserva da caderneta](reserva-da-caderneta.md)) leva **só loja ativa** e é montada pelo que está no ar
agora. Se ela não for regravada, a loja que dormiu ou encerrou **continua na reserva e abriria por ela**
se a caderneta caísse, e a que acordou fica fora dela. A mensagem de cada comando acima já traz esta
linha pronta; **espere MAIS de 60 segundos** depois de rodar a instrução no banco (o porteiro guarda a
decisão por até 60 s) e rode:

```powershell
node scripts/frota/estado-da-loja.mjs --depois-de-mudar --loja "<id>" --ref "<ref>" --para "<adormecida, encerrada ou ativa>" --sha "<o mesmo --sha da instrução>"
```

- **Saída `0`:** a reserva está em dia (regravada e conferida, ou já igual), ou a reserva está
  desligada (`globalConfigId` null em `politica.json`: ele diz isso em uma linha e não grava nada).
- **Saída `1` com `ALERTA ALTO`:** a reserva **não** foi regravada. O motivo vem escrito e o comando
  exato para rodar de novo sai na saída padrão. Causas comuns: rodou antes do porteiro refletir (espere e
  rode de novo), falta de login na Vercel (rode `vercel login` na sua janela do PowerShell e repita) ou
  limite de gravações do mês. Enquanto não sair `0`, a loja pode continuar na reserva.
- **A regra é por ENDEREÇO.** O porteiro guarda a decisão por endereço e por instância (até 60 s), então
  uma loja com dois endereços pode ter um já refletido e o outro não. O passo lê o ar com a mesma conferência
  do `publicar-release.mjs` e só grava quando **todos** os endereços da loja já estão no estado de `--para`:
  para `ativa`, a loja tem de estar ativa em todos; para `adormecida` ou `encerrada`, ao menos um endereço tem
  de responder fora do ar **com esse estado** (ausência não é prova) e nenhum pode estar ativo. Um endereço
  ativo e outro fora do ar para o mesmo `project_ref` **não fecha**: ele recusa (saída `1`) com a mesma
  mensagem do `publicar-release` ("está ativa em ... e adormecida em ...").
- **Se persistir depois de esperar** (a mensagem acima, ou duas linhas da caderneta com o mesmo
  `project_ref` e estados diferentes): é defeito de cadastro, que **também trava a publicação**. Rode
  `estado-da-loja.mjs --ver`, conserte `frota_lojas` (uma linha por loja; o estado certo é decisão do
  dono) e rode o passo de novo. Não grave a reserva à mão para contornar. Se a mensagem disser "não é loja
  legível" (um endereço que responde "miss" ou redireciona para fora do esperado), o conserto não é em
  `frota_lojas`: declare o endereço em `enderecosEsperados` de `scripts/frota/politica.json` ou cadastre-o.
- **IKCOUS e Savy:** se uma delas responder adormecida ou encerrada no ar, é incidente, não decisão: o
  passo recusa (saída `1`) e manda acordá-la no cadastro antes de regravar a reserva.
- **Política sem o bloco `reservaDaCaderneta`** é erro de configuração (saída `1`, como o `--gravar`);
  só o `globalConfigId` **null** explícito é "desligada" (saída `0`).
- Pode rodar quantas vezes precisar: reserva igual à da store não grava (o plano grátis tem 100
  gravações por mês). Ele recusa a IKCOUS e a Savy como os outros.

## Reabrir uma loja encerrada

```powershell
node scripts/frota/estado-da-loja.mjs --acordar --loja "<id>" --ref "<ref>" --base "<estado_sha do --ver>" --sha "<codeSha>" --motivo "por <seu nome>: voltou a assinar" --confirmar "REABRIR <id>"
```

Mesma conferência de prontidão do "Acordar".

## Conferir no ar (depois de 60 segundos)

O porteiro guarda a decisão por até 60 s. Espere 1 minuto e confira:

```powershell
curl.exe -sI "https://<domínio da loja>/"
```

| Depois de | Esperado |
|---|---|
| adormecer | `HTTP/1.1 503`, `x-ikcous-porteiro: adormecida`, `x-ikcous-estado: adormecida`, `x-ikcous-ref: <ref>` |
| encerrar | `HTTP/1.1 410`, `x-ikcous-porteiro: encerrada`, `x-ikcous-estado: encerrada`, `x-ikcous-ref: <ref>` |
| acordar ou reabrir | `HTTP/1.1 200`, `x-ikcous-caderneta: hit` |

Se vier diferente depois de 2 minutos, rode o `--ver` e confira o estado gravado.

### O link "Fale com a IKCOUS para reabrir"

A página de loja adormecida ou encerrada diz "É a dona desta loja? Fale com a IKCOUS para reabrir". Essa
frase fala com a **dona** que não pagou (não com a cliente da loja) e só vira link se a variável
`IKCOUS_LINK_ACORDAR` estiver cadastrada no projeto da Vercel (ambiente Production):

- **O valor** é um endereço `https:` completo (por exemplo, o do WhatsApp de suporte da IKCOUS).
  `http:`, `javascript:` e qualquer coisa que não seja um endereço válido são ignorados: a frase sai
  **sem link**, sem erro nenhum. Variável ausente ou vazia dá o mesmo resultado.
- **Quando vale.** Variável da Vercel só vale no **próximo deployment**: mudar o valor não muda a loja
  que já está no ar. Cadastre a variável **antes** de gerar o candidato da release (ou faça um novo deploy).
- **O que a variável não faz.** Não muda a tela "Loja em manutenção" (essa é a que a própria lojista
  liga, e o botão "Falar com a loja" dela usa o WhatsApp cadastrado pela lojista, nada a ver com esta variável).
- **Conferir no ar** (numa loja adormecida de teste, depois dos 60 s acima):

```powershell
curl.exe -s "https://<domínio da loja adormecida>/" | findstr /i href
```

Com a variável certa, aparece um `<a href="https://...">Fale com a IKCOUS para reabrir</a>`. Sem nenhum
`href` com o endereço, a variável não está valendo naquele deployment.

## Banco pausado pelo Supabase

Isto **não** é o estado `adormecida` de cima (que é decisão nossa, na caderneta). Aqui quem desligou foi
o próprio Supabase: no plano grátis, o projeto da loja é **pausado** depois de uma semana sem atividade
no banco, e a loja para de funcionar até alguém restaurá-lo.

- **Como reconhecer.** O app de gestão mostra a loja como `pausada`. No painel do Supabase, o projeto
  aparece pausado, com o botão "Restore project".
- **O comando** (só no PC do dono, que é onde fica o cofre com o acesso da loja):

```powershell
node scripts/frota/acordar-projeto.mjs --loja "<nome da loja no scripts/frota/lojas.json>" --motivo "gestao mostrou pausada em 26/11"
```

  - `--loja` tem de estar em `scripts/frota/lojas.json`, e a loja tem de ter o acesso OAuth no cofre
    deste PC (o que o passo de autorizar a loja grava). Sem isso, o comando para antes de pedir qualquer
    coisa ao Supabase e manda usar o plano B. **Hoje (27/11) isso vale para todas as lojas:** IKCOUS e
    Savy usam segredo do GitHub (que não se lê do PC) e nenhuma loja entrou por OAuth ainda; até a
    primeira loja OAuth, o caminho real é o plano B (o dono clica em "Restore project" no painel).
  - `--motivo` vai para o registro que o comando imprime (3 a 200 caracteres, só letras, números,
    espaço e `. , : ; ( ) / -`).
  - `--esperar-min N` (opcional): quanto tempo ele acompanha o projeto voltar. Padrão 10, máximo 30.
- **O que ele faz.** Lê o status do projeto. Se estiver pausado (`INACTIVE`), pede o restore **uma vez**
  e confere o status a cada 15 segundos até `ACTIVE_HEALTHY`. Se já estiver voltando (`RESTORING` ou
  `COMING_UP`), só espera. Ele nunca pede o restore duas vezes na mesma execução, nem quando o pedido
  fica sem resposta.
- **Saída do comando:**

| Saída | O que quer dizer | O que fazer |
|---|---|---|
| `0` | a loja acordou, ou já estava acordada | nada; em 1 a 2 minutos a gestão deixa de mostrá-la como `pausada` |
| `1` | parou ou recusou: acesso do cofre ausente ou recusado (401/403), status estranho, Supabase recusou o restore (402 = plano ou fatura da lojista) | ler a mensagem; quase sempre é o plano B |
| `2` | uso errado (faltou `--loja` ou `--motivo`, ou `--esperar-min` fora de 1 a 30) | corrigir o comando |
| `3` | o tempo acabou antes de `ACTIVE_HEALTHY` | **não rode de novo na hora**: o restore pode estar em andamento. Confira no painel do Supabase (o link sai na mensagem) |

- **Plano B:** a lojista entra no painel do Supabase dela, abre o projeto da loja e clica em
  **"Restore project"**. Leva alguns minutos.
- **Loja `adormecida` continua acordada no Supabase** (decisão do sócio, 26/11/2026): o vigia mantém o
  banco dela ativo até a loja ser **encerrada**. Só a loja `encerrada` deixa de ser mantida.

## Se a porta recusar

| Mensagem começa com | O que fazer |
|---|---|
| `FROTA_ESTADO_INSTRUCAO_VENCIDA` | passaram 30 min: gere a instrução de novo |
| `FROTA_ESTADO_DIVERGENTE` | a loja não está no estado que o comando supôs: rode o `--ver` e use o comando certo |
| `FROTA_ESTADO_BASE_DIVERGENTE` | a `--base` não é o `estado_sha` da loja: rode o `--ver` e acorde com a base certa |
| `FROTA_ESTADO_LOJA_NAO_ENCONTRADA` | id e ref não batem com a caderneta |
| `FROTA_ESTADO_LOJA_QUE_NUNCA_DORME` | é a IKCOUS ou a Savy: não se faz |
| `FROTA_ESTADO_ENCERRAR_SEM_CONFIRMACAO` / `..._REABRIR_SEM_CONFIRMACAO` | falta a frase exata |
| `FROTA_ESTADO_SO_PELA_PORTA` | alguém tentou `UPDATE` direto: use o comando |

## Desfazer uma mudança errada

Faça a mudança inversa pela porta (adormeceu por engano → `--acordar`; encerrou por engano →
reabrir). O histórico guarda as duas linhas. Nunca apague linha do histórico.

## O banco da caderneta: a vitrine antiga sem escrita anônima

O banco da caderneta é o de `IKCOUS_FROTA_URL`. Até a virada descrita em
[a caderneta muda de banco](caderneta-muda-de-banco.md), é o projeto antigo `dekxabvqdsuukijblazl`; depois
dela, é o banco da IKCOUS (`cafkrminfnokvgjqtkle`), que recebe as migrations pelo canal como qualquer loja, e
todo comando desta página (`estado-da-loja.mjs` incluído) roda lá. Esta seção vale **só para o
`dekxabvqdsuukijblazl`**: depois da virada o script abaixo fica aposentado (o pré-voo dele reconhece "o banco
da caderneta" pela caderneta semeada, e o banco da IKCOUS também passa a tê-la; lá a ACL já é a das lojas e o
REVOKE não muda nada, mas não há motivo para rodá-lo).

O projeto antigo não recebe as
migrations dos canais, e a view `public.vw_produtos_public` dele ficou aberta para escrita com a chave
pública (nas lojas, a 20260821000100 e a 20261090000000 já a fecharam). O conserto é um script à
parte, **não** migration, em `scripts/frota/banco-da-caderneta/`. Pelo MCP, **só** com `execute_sql`
no `dekxabvqdsuukijblazl` (nunca `apply_migration`, que grava uma versão falsa no histórico de
migrations do projeto):

1. **Antes (só leitura):** `scripts/frota/banco-da-caderneta/vitrine-antiga-sem-escrita-anonima-conferir.sql`.
   Esperado: 5 linhas; a da ACL mostra no `vivo` a ACL medida em 26/11 (`anon=arwdDxtm/postgres`).
2. **Aplicar, numa transação só:** `begin;` + o conteúdo de
   `scripts/frota/banco-da-caderneta/vitrine-antiga-sem-escrita-anonima.sql` + `commit;`, na mesma
   chamada. O pré-voo recusa com `B1_BASELINE_DIVERGENT` (e nada é gravado) se o banco não tiver a
   caderneta semeada (`frota_lojas` e `frota_segredo` com linha: é o que separa o dekxab de uma loja,
   que tem as tabelas vazias e a mesma ACL da view) ou se a ACL não for a medida nem a já aplicada; o
   pós-voo recusa com `POSVOO_VITRINE_ANTIGA` se o resultado não for o esperado. Numa loja o aplicar não
   abre nada (o REVOKE ali não muda a ACL, que já é a das lojas).
3. **Depois:** a mesma consulta do passo 1. Esperado: as 5 linhas com `ok = true`.

**Desfazer:** `begin;` + `scripts/frota/banco-da-caderneta/rollback-manual-vitrine-antiga-sem-escrita-anonima.sql`
+ `commit;`, pelo `execute_sql`. Ele devolve a ACL medida, byte a byte, e **reabre o furo**; depois
dele, a consulta do passo 1 volta a mostrar o retrato de antes. Por reabrir o furo, a trava dele é mais
forte que a do aplicar: a caderneta semeada não basta (o plano copia a caderneta para a CAF). Antes de
tudo ele recusa (`B1_BASELINE_DIVERGENT`) banco sem `supabase_migrations.schema_migrations` e banco de
loja: o que registra a `20261090000000` ou a `20261500000000` (o portão de release exige toda versão no
registro de cada loja assinante; o dekxab não recebe migrations de canal) ou tem a tabela
`public.saude_da_reconciliacao`. Só depois confere a caderneta semeada.

## Rollback das migrations (ordem)

1. Parar de usar este comando.
2. `rollback-manual-20261470000000_a_loja_muda_de_estado_so_pela_porta.sql` (comum): tira a porta e o
   gatilho e **preserva** o histórico.
3. Se for preciso tirar também o estado de vida: reverter antes o porteiro do Lote 2 e rodar
   `rollback-manual-20261460000000_a_loja_tem_estado_de_vida.sql` (comum).
4. Destrutivos, **só com o dono**: `rollback-manual-destrutivo-20261470000000_...` (apaga o
   histórico; confirmação `APAGAR`) e, só depois do comum da 20261470, o
   `rollback-manual-destrutivo-20261460000000_...` (tira as colunas; o Postgres recusa enquanto o
   gatilho existir).
5. No banco onde a caderneta de produção mora, os destrutivos e o `rollback-manual-20261141000000` recusam
   com `CADERNETA_SEMEADA` (e não apagam nada) enquanto houver linha na caderneta, mesmo com o `APAGAR`; só
   com o dono e `SET LOCAL ikcous.apagar_caderneta = 'sim';` na mesma transação
   ([a caderneta muda de banco](caderneta-muda-de-banco.md)).

Veja também: [produção — fonte única](producao-unica-fonte.md) ·
[modo manutenção da loja](modo-manutencao-da-loja.md) ·
[rotação de credenciais do Supabase](rotacao-credenciais-supabase.md).
