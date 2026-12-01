# Modo manutenção da loja — o que ele faz e o que NÃO faz

Decisão do sócio em 24/11/2026 (semana da Black Friday), a pedido do dono. Em 26/11/2026 o banco
passou a recusar pedido novo com a loja em manutenção (migration
`20261600000000_a_loja_pausa_o_pedido_novo.sql`). Em 01/12/2026 o sócio decidiu usar essa trava
em correção urgente com loja atrasada: ver
[Correção urgente com loja atrasada](#correção-urgente-com-loja-atrasada-passo-a-passo).

Marca usada neste roteiro: `> ⚠ NÃO VERIFICADO EM LOJA REAL` = o texto vem da leitura do código e
das migrations, mas só se prova rodando na loja. Nada aqui foi rodado em produção.

## Em uma tela

Com `store_config.manutencao = true` **e a migration 20261600000000 no banco daquela loja**:

| Quem | O que acontece |
|---|---|
| Cliente que abre ou recarrega a vitrine | Vê a tela "Loja em manutenção" (com o botão "Tentar de novo"). |
| Cliente que já estava com o app aberto e finaliza a compra | O **banco recusa o pedido**. Aparece "A loja está em manutenção. Tente de novo mais tarde.", e "Seus itens continuam no carrinho.". |
| Pedido que já existia (pagamento, PIX já gerado, entrega, cancelamento, estorno, devolução) | Segue normal. |
| Venda de balcão (PDV da lojista, canal `presencial`) | Segue vendendo. |
| Lojista | O painel continua aberto. O Início **não mostra aviso nenhum** de manutenção: avise-a por fora. |

**A condição que muda tudo:** sem a migration no banco daquela loja, a manutenção volta a ser só o
que era em 24/11: esconde a vitrine de quem abre ou recarrega, e **quem está com o app aberto
continua comprando**. Por isso a seção de correção urgente começa conferindo se a trava existe.

## O que o banco recusa, exatamente

O que recusa é um gatilho (`tr_a_loja_aceita_pedido_novo`) na **tabela** `marketplace_orders`, antes
de gravar a linha. Como ele fica na tabela, vale para toda versão da função que cria pedido (v23,
v24, as antigas ainda presentes e as futuras).

- **Recusa:** pedido novo de canal online (tudo que não é `presencial`), com a frase acima
  (`P0001`). Nenhum pedido nasce.
- **Deixa passar, de propósito:**
  - o balcão (`presencial`);
  - o administrador **de agora** (conta com o papel de admin nas duas fontes do cargo): ele testa a
    loja em manutenção; ex-admin e cliente não;
  - a **retentativa** de uma compra que já virou pedido (mesma chave de compra): o banco devolve o
    pedido que já existe em vez de recusar;
  - **defeito ao ler o motivo**: o pedido segue (vender no erro é a escolha deliberada; parar todas
    as vendas por defeito da própria trava seria pior).
- **A manutenção vence** a pausa de vendas por assinatura: com as duas valendo, a frase é a da
  manutenção.
- Sem a linha `store_config` de id 1, não há manutenção (o banco lê só essa linha).

## O que a cliente vê

- **Abrindo ou recarregando:** "Loja em manutenção", "A loja está temporariamente indisponível…",
  "Se você já pagou, não pague de novo…" e o botão **Tentar de novo**. A tela pergunta sozinha a cada
  45 segundos se a loja voltou e recarrega sozinha (no máximo 3 vezes em 30 minutos).
- **Já com o app aberto:** a vitrine continua na tela até recarregar (a ficha da loja é lida uma
  vez por carregamento). Ao finalizar, o aviso do banco aparece com o botão "Entendi"; o carrinho
  fica.

## O que a lojista vê

O painel abre normalmente: na manutenção, só a entrada do painel e as telas de administração passam;
a vitrine é que vira a tela de manutenção. O cartão "Sua assinatura" do Início fica como sempre
(manutenção não é pausa por assinatura e não gera aviso).

## Quanto demora para valer

- **Banco:** na hora. O gatilho lê `manutencao` a cada pedido novo.
- **Vitrine nova (quem abre agora):** alguns minutos no pior caso. O servidor de entrada (o
  "porteiro") guarda a ficha da loja por 60 segundos e, depois disso, serve a velha **uma vez**
  enquanto busca a nova. A primeira visita depois de um tempo parado ainda pode ver a ficha
  antiga; a seguinte já vê a nova.
- **Ao desligar:** o banco volta a aceitar pedido na hora; as telas de manutenção abertas saem
  sozinhas em até 45 segundos depois de a ficha nova chegar.

## Como ligar e desligar

Só tem **um** caminho, e ele é de uma pessoa com acesso ao Supabase da loja (o dono, hoje):

- **Pelo painel da lojista: não dá.** Não existe botão, e o banco recusa a gravação de quem está
  logado, mesmo administrador (`42501 DOMINIO_PUBLICO_SO_MUDA_PELA_FROTA`). A função
  `upsert_store_config` também ignora o campo. Quem pode gravar é só a conexão direta ao banco
  (como a do SQL Editor, papel `postgres`) ou a `service_role`.
- **Por comando: não existe.** Nenhum script deste repositório grava `manutencao`. O texto antigo
  dizia que "a ferramenta de administração das lojas" liga e desliga; não há como confirmar isso
  daqui, então não conte com ela.
- **Pelo SQL Editor do Supabase da loja:** os passos estão na seção de correção urgente (passos 3
  e 7). É o mesmo editor que o roteiro [definir o dono da loja](definir-o-dono-da-loja.md) usa.

> ⚠ NÃO VERIFICADO EM LOJA REAL: que o SQL Editor passe pela trava de quem grava. Pelo código
> (`dominio_publico_so_muda_pela_frota`) ele passa, porque não traz papel de aplicativo. Se aparecer
> `42501 DOMINIO_PUBLICO_SO_MUDA_PELA_FROTA`, **pare**: não desligue a trava nem force por outro
> caminho; leve ao programador.

## Não confunda com os outros "fora do ar"

A frase "Loja em manutenção" aparece em três situações diferentes:

| O que é | Como reconhecer | Roteiro |
|---|---|---|
| **Manutenção ligada** (este roteiro) | A página abre normal (HTTP 200) e a vitrine troca para a tela de manutenção. `/identidade.json` traz `configuracao.manutencao: true`. | Este. |
| **Porteiro sem ficha** (loja sem domínio cadastrado, banco da loja fora do ar, ficha que não bate) | A página inteira é um 503 de falha fechada, sem vitrine. Não toca `store_config`. | [ligar loja nova](ligar-loja-nova.md) e [produção única fonte](producao-unica-fonte.md) |
| **Estado de vida** (adormecida ou encerrada, na caderneta da frota) | Página "<loja> está fechada no momento." (503) ou "não está mais no ar." (410). Não toca o banco da loja. | [estado de vida da loja](estado-de-vida-da-loja.md) |

## Correção urgente com loja atrasada (passo a passo)

**Quando usar.** Só para correção **de dinheiro ou de segurança** (preço errado cobrado, cobrança
duplicada, brecha de acesso), com o site novo precisando subir e **uma ou mais lojas ainda sem a
migration que ele exige** no banco. O site é um só para todas as lojas; promover o site leva todas
de uma vez, e a loja atrasada ficaria com site novo sobre banco velho. A manutenção segura a
**venda** dessas lojas (não a loja inteira) enquanto o banco delas é atualizado. Para atraso comum
de release, o caminho é o de sempre (banco antes do site, em
[produção única fonte](producao-unica-fonte.md)): não use manutenção.

**Quem fica de fora.** A **IKCOUS** (`cafkrminfnokvgjqtkle`) e a **Savy** (`gnjsrucsmjkajijrakzr`)
**nunca entram na manutenção** por este roteiro. Se uma delas estiver atrasada, ela **trava a
publicação**: atualize o banco dela antes de publicar (passo 3 de produção única fonte). As duas
estão em `scripts/frota/politica.json`, `lojasQueNuncaDormem`. Loja `adormecida` ou `encerrada`
também não entra: ela já está fora do ar e a publicação a pula.

**O que você precisa ter:** acesso ao Supabase de cada loja atrasada; `gh` e `vercel` logados no
PowerShell; o SHA da release (`<sha40>`) e o deployment candidato (`<dpl_...>`, passo 1 de produção
única fonte); e **uma lista em papel ou bloco de notas**: loja, endereço e hora em que ligou a
manutenção. Nenhuma ferramenta da casa avisa de manutenção esquecida (a conferência da frota e o
portão de publicação não leem `manutencao`), então a lista é o único aviso.

### Passo 1 — Saber quais lojas estão atrasadas

"Atrasada" aqui quer dizer **banco sem alguma migration da release**. O ensaio do portão só lê e
mostra isso, loja por loja:

```powershell
node scripts/frota/publicar-release.mjs --sha <sha40> --deployment <dpl_...>
```

- **Vai aparecer:** um relatório; a seção **"3. Prontidão das lojas assinantes"** traz, por loja,
  `migrations da release: N; faltam no ledger: ...` e a linha de `functions`.
- **Atrasada** = `faltam no ledger` com versões listadas (ou function "não pronta"). `nenhuma` =
  em dia.
- **Deu certo se:** você sabe o nome, o ref e o endereço de cada loja atrasada, e nenhuma é a
  IKCOUS nem a Savy. Se for uma delas: pare este roteiro e atualize o banco dela (passo 3 de
  produção única fonte).
- **Se aparecer diferente:** "ledger não lido", "base indefinida" ou erro de login: a leitura
  daquela loja falhou, e ela **não** está provada em dia nem atrasada. Resolva a leitura antes.

Para ver **qual site cada endereço serve** (e conferir no fim):

```powershell
node scripts/frota/conferir-frota.mjs --sha <sha40> --vercel
```

Antes de promover, `ENDERECO_ANTIGO` é o esperado; depois, tudo `OK`. Essa conferência olha o
**site**, não o banco: quem diz o atraso do banco é o ensaio acima.

### Passo 2 — Conferir, ANTES, que a trava existe no banco de cada atrasada

Uma loja nova que travou no meio da instalação pode estar sem a coluna `manutencao`, sem o
gatilho ou sem as funções. Nela, ligar manutenção **só esconde a vitrine**; quem está com o app
aberto segue comprando. **Não ponha em manutenção a loja que falhar esta conferência**; o
caminho dela é atualizar o banco antes de publicar.

Há um segundo motivo: com `manutencao = true` numa loja **sem** a migration, a consulta de ausência
`196b` dá `ok=false` ("nenhuma loja em manutenção") e o portão de publicação **para** o apply
automático dela (`decidirLote`, "estado parcial ou dado a decidir"). Confira antes de ligar.

**2a. Leitura rápida, no SQL Editor da loja** (só lê). Siga as telas 1 e 2 do passo 3 abaixo e
cole:

```sql
SELECT
  EXISTS (SELECT 1 FROM pg_attribute a
           WHERE a.attrelid = to_regclass('public.store_config')
             AND a.attname = 'manutencao' AND a.attnum > 0 AND NOT a.attisdropped) AS coluna_manutencao,
  EXISTS (SELECT 1 FROM pg_trigger t
           WHERE t.tgrelid = to_regclass('public.marketplace_orders')
             AND t.tgname = 'tr_a_loja_aceita_pedido_novo'
             AND NOT t.tgisinternal AND t.tgenabled = 'O') AS gatilho_do_pedido,
  to_regprocedure('public.a_loja_aceita_pedido_novo()') IS NOT NULL AS fechadura,
  to_regprocedure('public.motivo_da_loja_nao_aceitar_pedido()') IS NOT NULL AS motivo,
  EXISTS (SELECT 1 FROM public.store_config WHERE id = 1) AS linha_da_ficha;
```

- **Vai aparecer:** uma linha com 5 colunas `true` ou `false`.
- **Deu certo se:** as cinco são `true`.
- **Se aparecer diferente:** qualquer `false` = a trava **não está inteira** nesta loja. Pare nela.
  (A coluna `coluna_manutencao` em `false` quer dizer que nem a ficha nova a loja serve.)

**2b. Prova forte, pelo GitHub Actions** (só leitura, confere o corpo exato de cada função):

```powershell
gh workflow run conferir-banco-da-loja.yml --repo BielWeed/ikcous-marketplace --ref <ramo-da-release> -f consulta=196a-conferir-a-loja-pausa-o-pedido-novo-aplicado -f projeto=<nome-da-loja-em-lojas.json> -f expected_sha=<sha-completo-do-topo-do-ramo>
```

- `projeto` é o nome da loja em `scripts/frota/lojas.json`; `expected_sha` é obrigatório para loja
  assinante (os 40 caracteres do topo do ramo).
- **Vai aparecer:** um run em Actions ("conferir 196a-... em <loja>"); abra o resumo dele.
- **Deu certo se:** o run termina verde e as **10 linhas** estão `ok=true`. A 196a aceita o
  corpo da `20261661000000` como sucessor, então loja com a 1661 também passa.
- **Se aparecer diferente:** linha `ok=false` ou "não": a trava não está inteira; pare nesta loja.

> ⚠ NÃO VERIFICADO EM LOJA REAL: as duas leituras (2a e 2b). A 196a vem da migration e do canal de
> backend; a 2a foi escrita só com catálogo do Postgres, sem rodar.

### Passo 3 — Ligar a manutenção, uma loja por vez

Faça só nas lojas que passaram no passo 2, e **avise a lojista antes** (o painel dela não mostra
nada).

**Tela 1. Abrir o projeto da loja.** Entre em `supabase.com/dashboard` e clique no projeto **daquela
loja**.
- Vai aparecer: o painel do projeto, com o nome no alto.
- Deu certo se: o nome é o da loja certa (confira o ref no endereço da página).
- Se aparecer diferente (dois projetos parecidos, ou o antigo `ikcous-loja`): pare e avise.

**Tela 2. Abrir o editor de SQL.** No menu da esquerda, **SQL Editor**, depois **New query**.
- Vai aparecer: uma caixa de texto vazia e o botão **Run**. Deixe o papel em `postgres`.
- Se aparecer diferente: pare e avise "Tela 2".

**Tela 3. Ligar.** Cole, clique em **Run**:

```sql
UPDATE public.store_config SET manutencao = true WHERE id = 1 RETURNING id, manutencao;
```

- Vai aparecer: uma tabelinha com uma linha: `1` e `true`.
- Deu certo se: é exatamente isso. **Anote** na lista: loja, endereço e a hora.
- Se aparecer diferente: "No rows returned" = a loja não tem a linha 1 da ficha: **nada foi
  ligado**, pare nela. `42501 DOMINIO_PUBLICO_SO_MUDA_PELA_FROTA` = pare (ver o aviso em "Como
  ligar e desligar").

> ⚠ NÃO VERIFICADO EM LOJA REAL: o `UPDATE` passar no SQL Editor de uma loja de verdade.

### Passo 4 — Conferir que a manutenção pegou

1. **O banco** (a prova que importa, porque é ele que recusa). No mesmo editor, cole e rode:

   ```sql
   SELECT public.motivo_da_loja_nao_aceitar_pedido() AS motivo;
   ```

   - Vai aparecer: `manutencao`.
   - Se aparecer diferente: vazio (`NULL`) = o banco ainda aceita pedido: refaça a tela 3; persistindo,
     **desligue** (passo 7) e leve ao programador. `vendas_pausadas` = a loja também está com a
     pausa por assinatura; a manutenção venceria, então é sinal de que o `UPDATE` não pegou.
2. **A vitrine** (espere 1 minuto): em janela anônima, abra o endereço da loja. Se ainda mostrar
   a vitrine, recarregue **uma vez** (o porteiro serve a ficha velha uma vez enquanto busca a nova).
   - Vai aparecer: "Loja em manutenção".
   - Pelo PowerShell: `(Invoke-RestMethod "https://<endereço>/identidade.json").configuracao.manutencao`
     deve responder `True`.

> ⚠ NÃO VERIFICADO EM LOJA REAL: a chamada direta da função pelo SQL Editor e a leitura de
> `identidade.json` pelo PowerShell.

**Nunca teste criando um pedido de verdade** na loja do cliente.

### Passo 5 — Publicar o site

O passo 4 de [produção única fonte](producao-unica-fonte.md): ensaio de novo e, só se liberar,
`--promover`.

> ⚠ NÃO VERIFICADO EM LOJA REAL, e **PROBLEMA CONHECIDO NO PORTÃO**: `publicar-release.mjs` não
> conhece manutenção (o script não lê `store_config.manutencao` em lugar nenhum). Ele só pula loja
> `adormecida` ou `encerrada`; qualquer outra loja assinante com migration faltando no ledger
> **bloqueia** o ensaio (código 1), com a loja em manutenção ou não. Ou seja: **com a regra de hoje,
> o `--promover` não sai com loja atrasada**, mesmo em manutenção.
>
> Se o ensaio bloquear **só** por lojas que você pôs em manutenção, **pare**. Não faça
> `vercel promote` à mão (ele pula a conferência de identidade e isolamento das lojas). Leve ao
> sócio: ou o portão passa a aceitar loja em manutenção com a trava confirmada (mudança de código
> no portão, com revisão), ou ele decide outro caminho por escrito.

Com o portão liberado:

```powershell
node scripts/frota/publicar-release.mjs --sha <sha40> --deployment <dpl_...> --promover --json <arquivo>
```

- Vai aparecer: o portão, o promote e a conferência da frota depois dele.
- Deu certo se: termina com código 0. Código 3 = conferência incerta (não é falha; repita a
  conferência). Código 1 = falhou: o relatório imprime o `vercel rollback` exato.

### Passo 6 — Atualizar o banco das atrasadas

O passo 3 de [produção única fonte](producao-unica-fonte.md): ou cole, um por vez, os
`gh workflow run` que o ensaio imprime, ou rode a frota de uma vez:

```powershell
node scripts/frota/orquestrar-release.mjs --sha <sha40> --deployment <dpl_...> --saida "$env:USERPROFILE\frota\<sha40>"
```

- Deu certo se: termina em 0 e o ensaio do passo 1, rodado de novo, mostra `faltam no ledger:
  nenhuma` e as functions em dia **em todas as lojas da sua lista**.
- Se aparecer diferente: pare (código 1, 3 ou 4). **Não desligue a manutenção** da loja que
  parou: o resumo (`resumo.md`) diz quem e o conserto. A loja segue segura em manutenção enquanto
  isso.

### Passo 7 — DESLIGAR a manutenção (não pule)

Esquecer este passo deixa a loja sem vender, sem ninguém perceber. **Uma loja por vez**, só depois
do passo 6 verde **naquela loja**. Mesmas telas 1 e 2 do passo 3; na tela 3 cole:

```sql
UPDATE public.store_config SET manutencao = false WHERE id = 1 RETURNING id, manutencao;
```

- Vai aparecer: `1` e `false`.
- Deu certo se: é isso. Risque a loja da sua lista.
- Se aparecer diferente: pare e avise; a loja continua parada.

### Passo 8 — Conferir que desligou, em TODAS as lojas da lista

Para cada loja que você ligou:

1. No SQL Editor dela: `SELECT public.motivo_da_loja_nao_aceitar_pedido() AS motivo;`
   - Deu certo se: vazio (`NULL`): o banco aceita pedido.
   - `manutencao` = ainda ligada: refaça o passo 7. `vendas_pausadas` = não é a manutenção: a
     loja está com a pausa por assinatura, outro assunto.
2. Pela vitrine (espere 1 minuto; recarregue uma vez se ainda mostrar o antigo): `(Invoke-RestMethod "https://<endereço>/identidade.json").configuracao.manutencao`
   deve responder `False`; e em janela anônima a loja abre normal.
3. Rode `node scripts/frota/conferir-frota.mjs --sha <sha40> --vercel`: tudo `OK`. **Atenção:**
   esse comando **não** vê manutenção ligada (a loja responde 200 e passa). Quem garante é o item 1
   para cada loja da lista.
4. **Lista vazia?** Só então o roteiro terminou. Lista com loja sobrando = loja parada.

> ⚠ NÃO VERIFICADO EM LOJA REAL: todo este passo.

### Como desfazer e o que fazer se algo sair do roteiro

- **Voltar a vender numa loja a qualquer momento:** passo 7 nela. O banco aceita pedido na hora.
- **Site novo deu problema:** o `--promover` imprime o `vercel rollback <produção anterior>`. A
  manutenção das lojas **não** muda com o rollback do site: continue pelo passo 7 quando o banco
  delas estiver em dia, ou na hora, se a venda precisar voltar mesmo com o banco atrasado (decisão
  do dono).
- **Loja que não deixa desligar** (`42501`, erro de conexão): pare e avise o programador; não
  tente outro caminho de gravação.
- **Esqueceu a lista:** não há comando que liste lojas em manutenção. Em cada endereço da frota,
  rode o `Invoke-RestMethod` do passo 8, item 2, e olhe `configuracao.manutencao`.

## Fontes (para quem for conferir este texto)

- Trava e frases: `supabase/migrations/20261600000000_a_loja_pausa_o_pedido_novo.sql` (motivo,
  fechadura, gatilho) e `20261661000000_a_loja_que_saiu_pausa_o_pedido_novo.sql` (motivo sucessor).
- Quem pode gravar `manutencao`: `20261150000000_a_loja_declara_a_sua_configuracao_publica.sql` e a
  função `dominio_publico_so_muda_pela_frota` na `20261140000000_a_loja_declara_o_seu_dominio_publico.sql`.
- Tela e volta: `src/components/pwa/MaintenanceView.tsx`, `src/lib/volta-da-manutencao.ts`.
- Frase no app: `src/lib/recusaDoPedido.ts`, `src/components/ui/custom/SaidaDaRecusa.tsx`.
- Ficha e cache do porteiro: `src/hospedagem/porteiro.ts` (`CACHE_FRESCO_MS`).
- Conferência na loja: consultas `196a` e `196b` em `scripts/publicacao/consultas/`.
- Portão e frota: `scripts/frota/publicar-release.mjs`, `scripts/frota/conferir-frota.mjs`,
  `scripts/frota/orquestrar-release.mjs`.
