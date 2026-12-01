# A organização central do Supabase — criar, provar o token, transferir e desfazer

> Escrito em 27/11/2026 (A23 do plano da org central), a partir da seção 6 do plano
> `PLANO-NOVA-LOJA-ORG-CENTRAL-26-11` e conferido no código de
> [`scripts/frota/org-central.json`](../../scripts/frota/org-central.json),
> [`scripts/frota/medir-token-da-org.cjs`](../../scripts/frota/medir-token-da-org.cjs) e
> [`scripts/frota/copiar-banco.mjs`](../../scripts/frota/copiar-banco.mjs) nesta data.
> **Nenhuma destas receitas foi executada ainda.** A abertura de loja nova está em
> [ligar-loja-nova.md](ligar-loja-nova.md).

## O que é, em uma frase

A partir de 01/12/2026, a IKCOUS é dona de todos os bancos das lojas, numa organização paga só do
Supabase, a **"IKCOUS Lojas"**. A IKCOUS e a Savy mudam para ela por **transferência de projeto**,
que mantém os dados, o endereço e as chaves da loja.

## O que a transferência faz e não faz (documentação do Supabase)

- **Mantém** os dados, o endereço do projeto e as chaves de API. A loja não muda de endereço.
- **Exige** que o dono seja **Owner** da organização de origem, e que nada bloqueie a troca
  (conexão com GitHub, fatura atrasada).
- **Não tem "desfazer".** Para voltar, transfere-se de novo, para a organização antiga.
- O banco só reinicia se o tamanho da máquina mudar. Do Free para o Pro ele continua do mesmo
  tamanho, então **não deve haver queda**.
- **Tokens limitados à organização de origem param de valer para aquele projeto.** Tokens antigos
  de acesso total continuam valendo se o dono for membro da organização de destino.
- **Os dois projetos de hoje se chamam "BielWeed's Project".** Na transferência, o projeto se
  identifica pelo **ref no endereço da página**, nunca pelo nome:
  - IKCOUS: `cafkrminfnokvgjqtkle` (organização de hoje: `gestaolojinha`);
  - Savy: `gnjsrucsmjkajijrakzr` (organização de hoje: `loja-Savy-cliente-01`).

## As peças no repositório

| Peça | Para que serve |
|---|---|
| [`scripts/frota/org-central.json`](../../scripts/frota/org-central.json) | O slug da organização central (`null` até ela existir), o nome dela, a chave do cofre (`org-ikcous-lojas`) e o NOME do segredo dos workflows (`SUPABASE_ACCESS_TOKEN_LOJAS`) |
| `node scripts/frota/nova-loja.mjs autorizar` | A autorização OAuth da organização, uma vez só, no PC do dono ([ligar-loja-nova.md](ligar-loja-nova.md#autorizar--a-autorização-da-organização-no-terminal-do-dono)) |
| `.github/workflows/medir-token-da-org.yml` | A prova de que o segredo dos workflows enxerga **só** a organização central |
| `node scripts/frota/copiar-banco.mjs` | A cópia do banco de uma loja no PC, antes da transferência |

---

## 6.1 — 01/12: criar a organização e assinar o Pro

1. **No Chrome, abra `supabase.com/dashboard`.**
   - Vai aparecer: a lista de projetos, com o nome da organização no canto de cima à esquerda.
2. **Clique no nome da organização (canto de cima à esquerda) e depois em "New organization".**
   - Vai aparecer: um formulário com Name, Type e Plan.
3. **Preencha:**
   - Name: `IKCOUS Lojas`;
   - Type: `Company`;
   - Plan: `Pro`.

   Clique em "Create organization".
   - Vai aparecer: a tela de pagamento. **O cartão é você quem digita.**
   - **Deu certo se:** a organização "IKCOUS Lojas" aparece com a etiqueta "Pro", sem nenhum
     projeto.
   - **Se aparecer diferente:** se o plano Pro não aparecer no formulário, crie como Free e vá em
     Billing → "Upgrade to Pro". Se ele pedir algo além do cartão, **pare e me mande um print**.
4. **Vercel Pro.** Abra `vercel.com` → o time `gabriels-projects` → Settings → Billing →
   "Upgrade to Pro".
   - **Deu certo se:** o time mostra "Pro" e o projeto `ickous-marketplace` continua na lista.
   - **Se aparecer diferente:** se a tela mandar **criar um time novo** ou mover o projeto,
     **pare**. Mover o projeto troca o id dele, e isso quebra o inventário da frota.
5. **O slug da organização (eu).** Leio o slug da "IKCOUS Lojas" pelo login do CLI do Supabase
   (`supabase orgs list`, só leitura) e gravo em `scripts/frota/org-central.json`, num PR (B2 do
   plano). Até esse PR entrar, o `criar-projeto` e o `medir-token-da-org.yml` respondem que a
   organização ainda não existe.
6. **A autorização (você, uma vez).** É o `autorizar` do
   [ligar-loja-nova.md](ligar-loja-nova.md#autorizar--a-autorização-da-organização-no-terminal-do-dono):
   duas rodadas no PowerShell e, no meio, marcar **só "IKCOUS Lojas"** na tela "Authorize IKCOUS".
   - **Deu certo se:** a segunda rodada diz `SIM` (`autorização da org recebida`).
   - **Se aparecer diferente:** se um passo de loja depois disser "a autorização tem de cobrir
     exatamente a organização", rode o `autorizar` de novo e escolha a organização certa.
7. **O token dos workflows** — a próxima seção.

## O token dos workflows e a prova do escopo

**Por que tem prova:** um token **pessoal** do Supabase (Account → Access Tokens, sem escolher
organização) alcança a **conta inteira** do dono: a IKCOUS, a Savy e qualquer outro projeto.
Guardado como o segredo da organização, ele daria a todo workflow de toda loja nova o alcance dos
bancos da IKCOUS e da Savy. O segredo só pode ficar se o `medir-token-da-org.yml` **provar** que
ele enxerga uma organização só, a central.

**Que token é esse:** o mais provável é um token com escopo de organização (o Supabase chama de
"scoped personal access token", e ele começa com `sbp_fc`) ou o token do OAuth App. **Qual dos
dois, com quais permissões e com qual validade sai do ensaio M3 do plano, ainda não feito.** Até o
M3, pare antes do passo 1 abaixo e me chame: eu escrevo aqui as permissões certas.

1. **No Chrome:** avatar (canto de cima à direita) → Account → Access Tokens → "Generate new
   token".
   - Escolha o acesso por organização: **só "IKCOUS Lojas"**.
   - Permissões: as que eu deixar escritas aqui depois do M3.
   - Validade: a mais longa oferecida.
   - Copie o token.
2. **No PowerShell, na pasta do repositório:**

   ```powershell
   gh secret set SUPABASE_ACCESS_TOKEN_LOJAS --env cofre-das-lojas
   ```

   - O `--env cofre-das-lojas` grava o segredo **dentro do cofre** (seção
     **Cofre das lojas**, logo abaixo), e não no repositório.
   - Vai aparecer: "Paste your secret". Cole e tecle Enter.
   - **Deu certo se:** aparecer `✓ Set Actions secret`.
   - **Feche a aba do token sem salvar o valor em lugar nenhum.**
3. **A prova (eu).** Rodo o workflow, só leitura:

   ```powershell
   gh workflow run medir-token-da-org.yml --repo BielWeed/ikcous-marketplace --ref <ramo> -f expected_sha=<SHA completo do topo do ramo>
   ```

   Com o cofre ligado, `<ramo>` só pode ser a base (`claude/app-major-upgrade-wmc8x2`): de
   qualquer outro ramo o GitHub recusa o job antes de ele começar.

   Ele faz duas leituras (`GET /v1/organizations` e `GET /v1/projects`) e:
   - fica **verde** (`PROVADO`) só se o token enxerga **exatamente uma** organização, com o slug
     de `org-central.json`, e todo projeto que ele enxerga é dela;
   - fica **vermelho** com **"o segredo é amplo demais"** se enxerga qualquer organização ou
     projeto a mais (o log diz quantos, e o nome das lojas do cadastro que apareceram, nunca o
     nome nem o ref de organização ou projeto alheio);
   - fica **vermelho** em 401/403 (o segredo não vale ou não tem permissão de leitura), sem o
     slug em `org-central.json`, ou se uma loja do cadastro que usa o segredo da organização não
     aparece.

   **O esperado logo depois de gravar (B3):** verde, com a organização central e **0 projetos**.
   **O esperado depois de transferir a IKCOUS (B5):** verde, com a IKCOUS visível (`ikcous-publicada:
   sim`). Isso prova que o token enxerga um projeto que chegou depois dele. **Se não enxergar,
   nenhuma loja nova abre até trocar o token.**

**Se der "o segredo é amplo demais":** o token gravado alcança mais do que a organização. Nenhuma
loja entra no cadastro com ele. Gere outro token com acesso só à "IKCOUS Lojas", grave por cima
com o mesmo `gh secret set` e rode a prova de novo. Depois, **revogue o token largo** em Account →
Access Tokens (o botão de apagar ao lado dele).

---

## Cofre das lojas — o segredo do Supabase só na base

> Decidido em 01/12/2026. O código que usa o cofre está na branch `claude/cofre-das-lojas`, parada
> de propósito: ela **só pode ser juntada depois** dos passos 1 a 3 abaixo.

**O problema.** Hoje os tokens de conta do Supabase (os segredos `SUPABASE_ACCESS_TOKEN*`) ficam no
nível do **repositório**. Qualquer workflow de qualquer branch alcança segredo de repositório,
inclusive o de um PR, cujo arquivo de workflow vem da própria branch. Quem conseguir empurrar uma
branch consegue escrever um workflow que lê o token, e o token abre o banco inteiro das lojas.

**A correção.** Um **environment** do GitHub (um "cofre" com regra própria) chamado
`cofre-das-lojas`, que só aceita a branch base `claude/app-major-upgrade-wmc8x2`. Os tokens passam
a morar dentro dele. Todo job que usa o token declara o cofre (`environment: { name:
cofre-das-lojas, deployment: false }`; o `deployment: false` só evita encher a lista de
"deployments" do repositório). Um job de outra branch que pedir o cofre é **recusado** pelo GitHub
antes de começar. O job `Código x banco (objetos usados)` do `ci.yml` passa a rodar só no push para
a base. Nos PRs ele aparece como pulado ("skipped"). Ele não é um dos checks exigidos para juntar.

**A trava de ordem.** Se a branch fosse juntada antes de o cofre existir, o GitHub criaria
`cofre-das-lojas` sozinho, **vazio e sem regra de branch**, e tudo seguiria lendo os segredos do
repositório sem ninguém perceber. Por isso o primeiro passo de cada job confere a variável
`COFRE_DAS_LOJAS`, que só existe dentro do cofre (passo 2). Sem ela valendo `1`, o job para antes de
tudo com `cofre-das-lojas sem configuração`. No push para a base, o job `Código x banco (objetos
usados)` fica **vermelho** nesse caso. É de propósito: é o sinal visível de que falta configurar o
cofre, e ele não trava nenhum merge.

**A variável só pode morar no cofre.** A trava acima tem um furo: o GitHub junta, para cada job, as
variáveis da organização, do repositório e (só nos jobs que pedem o cofre) as do cofre. Se a
`COFRE_DAS_LOJAS` fosse criada no nível do **repositório** por engano, um cofre criado sozinho e
vazio herdaria o `1` e a trava passaria sem proteger nada. Por isso o `ci.yml` tem o job `Cofre:
variável só no environment`, que roda em todo PR e em todo push, **sem** pedir o cofre, sem ler
segredo e sem baixar o código. Ali a variável só pode vir do repositório ou da organização, e tem de
estar vazia. Se não estiver, o job fica **vermelho** com `COFRE_DAS_LOJAS está no repositório (ou na
organização); ela só pode existir no environment cofre-das-lojas`. Ele não é um dos checks exigidos
para juntar: não trava o merge, só acende o aviso em todo PR até a variável sair de lá.

- **O que você vê se errar:** em qualquer PR, na lista de checks, `CI / Cofre: variável só no
  environment` com um X vermelho; clicando nele, a linha de erro acima.
- **Como consertar:** Settings → Secrets and variables → Actions → aba **Variables** → em
  "Repository variables" (e, se houver organização, em "Organization variables"), lixeira ao lado
  de `COFRE_DAS_LOJAS`. A do cofre (Settings → Environments → `cofre-das-lojas` → "Environment
  variables") **fica**. No próximo PR ou push o job volta a ficar verde.

**Os segredos de conta Supabase que estão no repositório hoje:**

| Nome | O que ele alcança hoje |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | Os alvos legado `loja` e `sandbox` **e também o banco antigo `dekxabvqdsuukijblazl`, pelo job `verificar-ikcous-original`** (`conferir-banco-da-loja.yml`). O token novo dele enxerga **só** o dekxab (o guia do dono manda escolher "projetos selecionados" de uma organização só); um alvo legado que dependa de outro projeto deixa de funcionar com ele, e isso é medido antes de apagar (passo 5, medição 7) |
| `SUPABASE_ACCESS_TOKEN_IKCOUS` | A IKCOUS (`ikcous-publicada`, projeto `cafkrminfnokvgjqtkle`). Token novo com escopo **só** neste projeto |
| `SUPABASE_ACCESS_TOKEN_SAVY` | A Savy (projeto `gnjsrucsmjkajijrakzr`). Token novo com escopo **só** neste projeto |
| `SUPABASE_ACCESS_TOKEN_LOJAS` | A organização "IKCOUS Lojas", com "todos os projetos" dela. **Só se ele já existir**; se ainda não existe, ele nasce direto no cofre (passo 2 da seção anterior). **Alcança também o banco da IKCOUS quando ela estiver dentro da organização "IKCOUS Lojas"** (e o da Savy, quando for para lá): "todos os projetos" inclui os dois. A proteção contra a frota mexer na IKCOUS e na Savy **não é o token**: é o código (`REFS_NUNCA_TOCADAS` e a recusa pelo cadastro, hoje nas branches da frota, não nesta) mais a prova feita na IKCOUS num disparo real (ver "A ordem decidida", em 6.2) |
| `SUPABASE_ACCESS_TOKEN_CONTA2` | **Nenhum workflow usa.** Não vai para o cofre: sai do repositório no passo 5, e o token dele é revogado no Supabase no passo 6 |

**Toda loja que muda de organização ganha token novo.** Um token do Supabase não se edita depois de
criado (apaga-se e cria-se outro), e o escopo dele está preso à organização em que foi criado. Quando
a IKCOUS e depois a Savy forem para a "IKCOUS Lojas" (6.2 e 6.3), o token de cada uma é refeito:
uns 5 minutos, pelo mesmo guia do dono.

**Fora deste lote:** `VERCEL_TOKEN`, `DATABASE_URL`, `LOJAS_ADMIN_SENHA`, `CLAUDE_CODE_OAUTH_TOKEN`
e `GOOGLE_OAUTH_SECRET_TURMA_1` continuam no nível do repositório. Eles vão para o mesmo cofre num
segundo lote, separado deste.

O GitHub **não mostra** o valor de um segredo já gravado. Por isso não dá para "mover" o segredo:
para cada nome que vai para o cofre, gere um **token novo** no Supabase (avatar → Account → Access Tokens → "Generate
new token"), na mesma conta que tem o projeto da tabela, e grave o token novo no cofre. Os
antigos se revogam no passo 6.

### 1. Criar o cofre (você, no Chrome)

1. **Abra `github.com/BielWeed/ikcous-marketplace` → aba "Settings" (a última, com a
   engrenagem) → no menu da esquerda, "Environments".**
   - Vai aparecer: a lista de environments (pode estar vazia) e o botão "New environment".
   - **Se `cofre-das-lojas` já estiver na lista** (o GitHub cria sozinho quando um workflow pede
     um environment que não existe): clique nele em vez de criar outro. Siga do item 3 em diante e
     confira tudo: a regra de branch do item 4 e, no passo 2, a variável e os segredos. Um cofre
     criado sozinho nasce sem regra, sem variável e sem segredo.
2. **Clique em "New environment", digite `cofre-das-lojas` e clique em "Configure environment".**
   - Vai aparecer: a página do environment, com "Deployment protection rules", "Deployment
     branches and tags" e "Environment secrets".
3. **NÃO marque "Required reviewers" e NÃO ligue nenhuma regra de app ("custom protection
   rule").** Os jobs usam `deployment: false`, e o GitHub derruba na hora um job com
   `deployment: false` num environment com regra de app.
4. **Em "Deployment branches and tags", troque "No restriction" por "Selected branches and
   tags". Clique em "Add deployment branch or tag rule".** Na janela: "Ref type" = **Branch**;
   em "Name pattern" digite exatamente `claude/app-major-upgrade-wmc8x2`. Clique em "Add rule".
   - **Deu certo se:** aparece uma linha só, `claude/app-major-upgrade-wmc8x2`, e nenhuma outra.
   - **Se aparecer diferente:** se a opção "Selected branches and tags" não existir, **pare e me
     mande um print**. Sem ela o cofre não protege nada.

### 2. Gravar a variável e os segredos no cofre (você)

1. **A variável da trava.** Na mesma página, em "Environment variables" → "Add environment
   variable": em "Name" digite `COFRE_DAS_LOJAS`, em "Value" digite `1` → "Add variable".
   - **Deu certo se:** "Environment variables" mostra `COFRE_DAS_LOJAS` com o valor `1`.
   - **Nunca** crie essa variável em "Secrets and variables → Actions → Variables" (o nível do
     repositório). Lá ela vale para qualquer job, e a trava deixaria passar um cofre vazio. Se
     isso acontecer, o check `Cofre: variável só no environment` fica vermelho em todo PR (ver "A
     variável só pode morar no cofre", acima).
2. **Os segredos.** Em "Environment secrets" → "Add environment secret": em "Name" o nome exato
   da tabela acima (menos o `SUPABASE_ACCESS_TOKEN_CONTA2`), em "Value" o token novo → "Add
   secret". Repita para cada nome.

- **Deu certo se:** a lista "Environment secrets" mostra os nomes (só os nomes; o valor nunca
  aparece).
- **Feche a aba de cada token sem salvar o valor em lugar nenhum.**
- **Não apague ainda** os segredos com o mesmo nome em "Secrets and variables → Actions →
  Repository secrets". Isso é o passo 5.

### 3. Avisar (você)

Diga "cofre criado". Eu não leio valor nenhum; só sigo para o passo 4.

### 4. Juntar a branch e provar (eu)

1. **Juntar** `claude/cofre-das-lojas` com o CI verde e a revisão aprovada. Do merge em diante, os
   jobs leem o segredo do cofre. O GitHub dá preferência ao segredo do environment quando existe um
   de mesmo nome no repositório.
2. **Provar que a base funciona:** disparar da base um workflow só de leitura (por exemplo
   `medir-auth-da-loja.yml` ou `objetos-da-frota.yml`, com `expected_sha` do topo). Ele tem de
   passar como antes, e o primeiro passo ("Confere o cofre das lojas") tem de ficar verde. Se ele
   ficar vermelho com `cofre-das-lojas sem configuração`, falta a variável do passo 2.1.
3. **Provar que outra branch é recusada**, com uma branch de teste criada a partir da base:
   - **Disparo manual:** disparar o mesmo workflow com `--ref <branch de teste>`. O certo é o job
     **nem começar**, com o aviso do GitHub de que a branch não tem permissão para o environment
     `cofre-das-lojas`.
   - **PR:** abrir um PR de teste dessa branch para a base. No `ci.yml`, o job `Código x banco
     (objetos usados)` tem de aparecer como **pulado** ("skipped"), e os checks exigidos seguem
     normais.
   - **Job de PR que pedisse o cofre:** na mesma branch, um workflow descartável com
     `on: pull_request` e um único job com `environment: { name: cofre-das-lojas, deployment:
     false }`, cujo único passo é `echo ok` (sem ler segredo nenhum). No PR, o GitHub roda esse
     job com o ref `refs/pull/<número>/merge`, que não bate com a regra de branch. O certo é o job
     ser **recusado antes do primeiro passo**, com o aviso de que esse ref não tem permissão para o
     environment.
   - Depois: fechar o PR sem juntar e apagar a branch de teste (o workflow descartável vai junto).
4. **Provar cada token do cofre, um por um, ANTES de apagar qualquer segredo do repositório.**
   Enquanto o segredo antigo de mesmo nome existe no repositório, o GitHub dá preferência ao do
   cofre **quando ele existe**: um token que o dono esqueceu de gravar no cofre (ou gravou com o
   nome errado) seria **coberto em silêncio** pelo antigo, e a prova da base (4.2) ficaria verde
   sem provar nada sobre ele. Por isso a prova é uma por token, sempre da base, só leitura, cada
   uma com o `expected_sha` do topo:
   - `SUPABASE_ACCESS_TOKEN_IKCOUS`: `medir-auth-da-loja.yml` com `-f projeto=ikcous-publicada`;
   - `SUPABASE_ACCESS_TOKEN_SAVY`: `medir-auth-da-loja.yml` com `-f projeto=savy`;
   - `SUPABASE_ACCESS_TOKEN` (antigo): `conferir-banco-da-loja.yml` com `-f projeto=sandbox`, **só se
     o projeto `sandbox` ainda existir**; e o job `verificar-ikcous-original` (banco `dekxab…`,
     só leitura) do mesmo arquivo, que também lê esse segredo;
   - `SUPABASE_ACCESS_TOKEN_LOJAS`: `medir-token-da-org.yml` (a prova de escopo da seção "O token
     dos workflows").

   **Deu certo se:** cada um dos disparos fica verde. Um 401 ou 403 num deles quer dizer que o token
   daquele nome não está no cofre, ou não vale: **não apague o antigo**, volte ao guia do dono para
   gravar o token certo, e repita a prova daquele nome.

### 5. Apagar os segredos do repositório (você, depois da prova)

**Antes de qualquer lixeira, eu faço as medições abaixo e te devolvo a lista.** Nenhuma pede ver o
valor de um token; onde há conferência de valor, o runner imprime só `sim` ou `não`.

1. **A organização de cada projeto:** `dekxabvqdsuukijblazl`, o `sandbox`, a IKCOUS
   `cafkrminfnokvgjqtkle` e a Savy `gnjsrucsmjkajijrakzr` (`GET /v1/projects`, só leitura). É a
   medição que define em que organização cada token do guia foi criado.
2. **Nenhum dos 4 tokens é de acesso total.** O runner confere se o valor começa com `sbp_fc` (o
   escopado) e imprime só `sim` ou `não`, **nunca o valor**. Um `não` em qualquer um bloqueia o
   passo 5.
3. **Prova negativa por token contra a Savy:** com cada um dos tokens que **não** é o da Savy, a
   leitura do projeto `gnjsru…` tem de dar 401, 403 ou "não encontrado" (um token de escopo só da
   IKCOUS, ou só do dekxab, não pode enxergá-la). O da Savy tem de enxergar só ela.
4. **O `_LOJAS` enxerga projeto criado depois dele:** a medição B5 da seção "O token dos workflows"
   (a IKCOUS entra na organização e aparece, `ikcous-publicada: sim`).
5. **A base lê do cofre:** a prova do item 4.2.
6. **Outro ramo é barrado:** a prova do item 4.3.
7. **Quais caminhos antigos rodaram nos últimos 30 dias:** as execuções com o alvo `loja` ou
   `sandbox` (e o job `verificar-ikcous-original`) em `aplicar-migrations.yml`,
   `conferir-banco-da-loja.yml` e `publicar-functions.yml`
   (`gh run list --workflow <arquivo> --created ">=<data de 30 dias atrás>"`, só leitura). O token
   novo do `SUPABASE_ACCESS_TOKEN` só enxerga o dekxab: o que rodou com `loja` ou `sandbox` e depende de outro projeto
   precisa de decisão antes de o segredo velho sair.

**Enquanto os segredos de mesmo nome existirem no nível do repositório, o cofre não protege nada:**
um workflow de outra branch que não pede o cofre continua lendo o segredo do repositório. Depois
que o passo 4 (inclusive 4.4) e as sete medições acima deram certo: Settings → Secrets and variables
→ Actions → **Repository secrets** → lixeira ao lado de cada `SUPABASE_ACCESS_TOKEN*`.

- **Deu certo se:** nenhum `SUPABASE_ACCESS_TOKEN*` sobra em "Repository secrets", e eles continuam
  em "Environment secrets" do `cofre-das-lojas`.
- Eu rodo de novo a prova da base (passo 4.2). Ela tem de continuar verde.

**Depois do passo 5 (eu, commit próprio):** o job `Cofre: variável só no environment` ganha um
segundo passo, que confere que nenhum `SUPABASE_ACCESS_TOKEN*` voltou ao nível do repositório. Num
job sem cofre, `secrets.X` só pode vir do repositório (ou da organização), então tem de chegar vazio:

```yaml
      - name: O segredo do Supabase não pode existir fora do cofre
        env:
          T: ${{ (secrets.SUPABASE_ACCESS_TOKEN != '' || secrets.SUPABASE_ACCESS_TOKEN_IKCOUS != '' || secrets.SUPABASE_ACCESS_TOKEN_SAVY != '' || secrets.SUPABASE_ACCESS_TOKEN_LOJAS != '' || secrets.SUPABASE_ACCESS_TOKEN_CONTA2 != '') && 'sim' || '' }}
        run: |
          if [ -n "$T" ]; then echo "::error::há SUPABASE_ACCESS_TOKEN* no repositório; ele só pode existir no environment cofre-das-lojas"; exit 1; fi
```

A expressão só devolve `sim` ou vazio: o valor do token nunca chega ao runner, nem quando ele voltou
ao repositório por engano (o vigia não carrega o que vigia — revisão Opus de 01/12/2026).

**Não entra antes do passo 5**, e por isso não está neste lote: enquanto os segredos ainda estão
no repositório, esse passo ficaria vermelho em todo PR. Depois do passo 5 a expressão dá vazio e o
passo só vigia. Entra num commit separado, junto com a mudança do teste `tests/ci_cofre_das_lojas_test.ts`
(hoje ele reprova esse job se citar `secrets.`), e a lista de nomes acompanha a tabela acima.

### 6. Revogar os tokens antigos (você)

No Supabase, avatar → Account → Access Tokens: apague os tokens que estavam no repositório.
Apague só os antigos, nunca os novos do passo 2. Os nomes que você deu a eles na criação ajudam a
saber qual é qual.

### Desfazer o cofre

Reverter a branch `claude/cofre-das-lojas`, com os jobs de volta a ler o segredo do repositório, e
gravar de novo os tokens em "Repository secrets". Na ordem: primeiro os segredos, depois o revert.
O contrário deixa os workflows sem token por um tempo: eles param sem tocar no banco (falham fechado).
A variável `COFRE_DAS_LOJAS` e o environment podem ficar; sem o código, ninguém os lê.

---

## 6.2 — Transferir a IKCOUS

**A ordem decidida (sócio, 01/12/2026):** a **IKCOUS entra primeiro na organização e serve de
teste**. A Savy só muda de organização depois (6.3), de madrugada, com a cópia do banco feita no PC
e com a IKCOUS estável há 24 horas ou mais. **Toda loja que muda de organização ganha token novo**
(o do guia do dono, criado na organização nova).

**Por que a IKCOUS primeiro, e o que ela tem de provar:** o `SUPABASE_ACCESS_TOKEN_LOJAS` enxerga
"todos os projetos" da "IKCOUS Lojas", então, depois da transferência, ele **enxerga o banco da
IKCOUS**. O que impede a frota de mexer nele é o código, não o token. A prova é um disparo real da
frota depois da transferência: o log do job **tem de mostrar a IKCOUS RECUSADA pelo cadastro, mesmo
visível ao token** (hoje, nas branches da frota, a linha `RECUSADAS_DO_CADASTRO` do
`frota-no-job.mjs`). Se a IKCOUS aparecer como loja **processada** em vez de recusada, **pare**: a
Savy não se transfere, e nenhum disparo da frota roda até o conserto.

**Antes (eu, só leitura), e guardo as respostas:**

- `supabase projects list`: organização, ref, região e status;
- a lista de functions;
- o registro de migrations aplicadas;
- o `version.json` de `ickous-marketplace.vercel.app`;
- a lista das tarefas agendadas do banco (`cron.job`);
- **a cópia do banco no PC**, com o [`copiar-banco`](#a-cópia-do-banco-no-pc-copiar-banco).

**Antes (você):** no Chrome, organização `gestaolojinha` → Settings → Team. A sua linha tem de
dizer **Owner**. Se não disser, pare.

1. **Abra `supabase.com/dashboard/project/cafkrminfnokvgjqtkle/settings/general`.**
   - O projeto se chama "BielWeed's Project", igual ao da Savy: confira o `cafkrm…` no endereço.
   - Vai aparecer: as configurações gerais e, no fim da página, "Transfer project".
2. **Clique em "Transfer project" e escolha "IKCOUS Lojas".**
   - Vai aparecer: uma lista de conferências.
   - **Só siga se todas estiverem verdes.** Se uma falhar ("GitHub connection", "Vercel",
     fatura), me mande o print. O botão fica cinza até tudo passar.
3. **Clique em "Transfer Project".**
   - **Deu certo se:** o projeto passa a aparecer dentro de "IKCOUS Lojas".

**Depois (eu):**

- `GET /v1/projects/cafkrminfnokvgjqtkle`: a organização é a central, e o status é
  `ACTIVE_HEALTHY`;
- o site abre e o `version.json` está igual ao de antes;
- functions, migrations e tarefas agendadas iguais à fotografia de antes;
- o `conferir-banco-da-loja.yml` só leitura em `ikcous-publicada`, com o segredo de hoje
  (`SUPABASE_ACCESS_TOKEN_IKCOUS`). Se der 401 ou 403, o token era limitado à organização antiga,
  e você gera um novo pela receita de [rotacao-credenciais-supabase.md](rotacao-credenciais-supabase.md).
  Com a regra de hoje, **isso é esperado, não exceção**: toda loja que muda de organização ganha
  token novo (criado já na organização nova, pelo guia do dono), e o antigo se revoga depois;
- o disparo real da frota com o `_LOJAS`, com a IKCOUS **RECUSADA pelo cadastro** no log (ver "A
  ordem decidida", acima);
- a prova do token de novo (B5), na seção [O token dos workflows](#o-token-dos-workflows-e-a-prova-do-escopo).

**Desfazer:** a mesma tela, "Transfer project" → `gestaolojinha`. A organização antiga fica,
**não apague**. Os dados e as chaves não mudam em nenhum dos dois sentidos.

## 6.3 — Transferir a Savy (de madrugada)

É igual à 6.2, com três diferenças:

- a organização de origem é `loja-Savy-cliente-01`, e a conferência de **Owner** é nela;
- a cópia do banco no PC (`copiar-banco --loja savy`) é **obrigatória** antes;
- vai num horário sem venda (madrugada), e só com a IKCOUS estável há 24 horas ou mais depois da
  transferência dela **e com a prova da 6.2 feita** (a IKCOUS recusada pelo cadastro no log da
  frota). A Savy não é o teste: ela só se move depois que a IKCOUS provou;
- depois de transferida, a Savy ganha **token novo** (o `SUPABASE_ACCESS_TOKEN_SAVY` é refeito na
  organização nova, uns 5 minutos, pelo guia do dono). O `_LOJAS` passa a enxergá-la também, e a
  proteção dela é a mesma da IKCOUS: o código recusa pelo cadastro, não o token.

A página é `supabase.com/dashboard/project/gnjsrucsmjkajijrakzr/settings/general` (confira o
`gnjsru…` no endereço).

**Depois:** além das conferências da 6.2, eu confiro só por leitura o último pedido pago e o
`conferir-banco-da-loja.yml` em `savy`, com `SUPABASE_ACCESS_TOKEN_SAVY`.

**Desfazer:** transferir de volta para `loja-Savy-cliente-01`, que fica vazia e **não se apaga**.

---

## A cópia do banco no PC (`copiar-banco`)

**O que faz:** guarda no PC do dono o esquema e os dados do banco de uma loja, pelo
`supabase db dump` do CLI, com o **login do CLI do dono** (sem a senha do banco). É o que sobra se
a transferência der errado.

**Antes:**

- o **Docker Desktop ligado** (o `db dump` roda o `pg_dump` num contêiner);
- o CLI do Supabase logado com a conta do dono (`supabase login`, uma vez);
- a pasta do repositório aberta no PowerShell, como em
  [ligar-loja-nova.md](ligar-loja-nova.md#abrir-o-terminal-no-lugar-certo).

Primeiro o ensaio (nada roda, nada se cria):

```powershell
node scripts/frota/copiar-banco.mjs --loja ikcous-publicada
```

- **Vai aparecer:** `ENSAIO (nada rodou): copiaria o banco de ikcous-publicada (ref ...)`, os dois
  comandos que ele rodaria e os dois arquivos que ele criaria.

Depois, de verdade:

```powershell
node scripts/frota/copiar-banco.mjs --loja ikcous-publicada --aplicar
```

(Na Savy, `--loja savy`.) Pode demorar alguns minutos.

- **Deu certo se** aparecer `SIM: cópia do banco de ... gravada:` e os dois arquivos, cada um com o
  tamanho em bytes, em `$env:LOCALAPPDATA\ikcous\copias\`:
  - `<loja>-<ref>-<data e hora>-esquema.sql` (as tabelas, funções e regras);
  - `<loja>-<ref>-<data e hora>-dados.sql` (as linhas).
- **Se aparecer `NÃO`:**
  - `saiu com código N`: o Docker Desktop está ligado? O CLI está logado com a conta do dono? O
    projeto está ativo? A fala do CLI **não é mostrada de propósito** (ela pode ter o endereço de
    conexão do banco). Confira os três e rode de novo: nenhum arquivo pela metade fica na pasta.
  - `o supabase não rodou`: o CLI do Supabase não está instalado ou não está no PATH.
  - `loja fora do cadastro`: use o NOME da loja do `scripts/frota/lojas.json` (`ikcous-publicada`,
    `savy`), nunca o ref.
  - `a pasta das cópias não pode ficar dentro ...`: a variável `LOCALAPPDATA` aponta para dentro de
    um repositório git. Pare e me chame.
  - `já existe ...`: espere um segundo e rode de novo (o nome leva a hora).

**Cuidado com o arquivo:** ele tem **dado de cliente** (nomes, e-mails, endereços, pedidos). Não
mande a ninguém, não ponha no repositório, não suba para nuvem pública. Para guardar fora do PC,
use um pendrive ou o Drive pessoal do dono.

**O que ele deixa no banco da loja:** como todo comando do CLI sem a senha do banco, ele cria
sozinho um papel temporário chamado `cli_login_postgres` no banco da loja. Isso é do próprio
Supabase e não muda dado nenhum.

**Os papéis do banco** (`--role-only`) não entram na cópia: ela tem o esquema e os dados.

---

## Desfazer — tudo num lugar só

| O que foi feito | Como desfazer |
|---|---|
| Criar a organização "IKCOUS Lojas" | Enquanto ela estiver vazia: Billing → voltar ao Free, e depois apagar a organização (decisão do dono; para de cobrar). Com projeto dentro, primeiro transferir os projetos de volta. |
| Vercel Pro | Billing do time → voltar ao Hobby (decisão do dono). O projeto não muda de id. |
| Slug em `org-central.json` (B2) | Um PR que volta o `slug` para `null`. Todo `criar-projeto` volta a responder NÃO. |
| `autorizar` | Revogar no painel: "IKCOUS Lojas" → Organization settings → OAuth Apps → Authorized apps → Revoke (confira o nome na tela). Todo passo de loja para até um `autorizar` novo. |
| `SUPABASE_ACCESS_TOKEN_LOJAS` | Revogar o token em Account → Access Tokens. O segredo do GitHub fica com um valor que não vale mais, e os workflows das lojas da organização param com 401 (falha fechada). Para trocar, grave um token novo por cima com `gh secret set SUPABASE_ACCESS_TOKEN_LOJAS --env cofre-das-lojas` e rode a prova de novo. |
| Transferir a IKCOUS | Transferir de volta para `gestaolojinha` (a mesma tela). Dados, endereço e chaves não mudam. |
| Transferir a Savy | Transferir de volta para `loja-Savy-cliente-01`. Dados, endereço e chaves não mudam. |
| A cópia do banco no PC | Os arquivos em `$env:LOCALAPPDATA\ikcous\copias\` ficam até o dono decidir apagar (dado de cliente; não apagar antes de a transferência estar confirmada). |
