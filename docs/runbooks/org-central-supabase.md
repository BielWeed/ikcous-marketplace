# A organização central do Supabase — a org paga, provar o token, transferir a Savy e desfazer

> Escrito em 27/11/2026 (A23 do plano da org central), a partir da seção 6 do plano
> `PLANO-NOVA-LOJA-ORG-CENTRAL-26-11` e conferido no código de
> [`scripts/frota/org-central.json`](../../scripts/frota/org-central.json),
> [`scripts/frota/medir-token-da-org.cjs`](../../scripts/frota/medir-token-da-org.cjs) e
> [`scripts/frota/copiar-banco.mjs`](../../scripts/frota/copiar-banco.mjs) nesta data.
> **Atualizado em 01/12/2026** com os fatos medidos nesse dia (plano `PLANO-E1-01-12`, F1 a F3 e
> F11): a organização paga **não é nova**, e a IKCOUS **já está dentro dela**. A abertura de loja
> nova está em [ligar-loja-nova.md](ligar-loja-nova.md).

## O que é, em uma frase

A IKCOUS é dona de todos os bancos das lojas, numa organização paga só do Supabase, a **"IKCOUS
Lojas"**. Ela **não é uma organização nova e vazia**: é a antiga `gestaolojinha`, renomeada para
"IKCOUS Lojas", no **plano Pro desde 01/12/2026** (pago pelo dono). O slug dela é
`vtwznprwuptaquiysenb`. O projeto da loja IKCOUS **já mora nela** e não se transfere. A Savy
continua numa organização grátis própria e muda para a central por **transferência de projeto**
(tarefa 19 do plano, de madrugada), que mantém os dados, o endereço e as chaves da loja.

## Situação em 01/12/2026

| O quê | Situação |
|---|---|
| A organização "IKCOUS Lojas" (antiga `gestaolojinha`), slug `vtwznprwuptaquiysenb` | existe, no plano **Pro** desde 01/12 |
| O projeto da IKCOUS (ref `cafkrm…`, região us-west-2, máquina Nano) | **já está dentro dela**; não precisa de transferência |
| O slug em [`scripts/frota/org-central.json`](../../scripts/frota/org-central.json) | **gravado** (passo 7 do plano) |
| A autorização OAuth com escrita (`autorizar`) | **próximo, do dono** (passo 8 do plano) |
| O token com escopo só na organização (`SUPABASE_ACCESS_TOKEN_LOJAS`) | **próximo, do dono** (passo 9 do plano); o segredo ainda não existe |
| A Savy | numa organização grátis própria; a transferência é a tarefa 19 do plano, de madrugada |

**Sobre a máquina Nano (documentação do Supabase):** mudar a organização para o Pro não reinicia o
banco. Numa organização paga, a Nano custa o mesmo que a Micro, e **mudar o tamanho da máquina tem
queda**: isso fica fora destas receitas, para uma hora calma.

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
  - IKCOUS: `cafkrminfnokvgjqtkle` (organização: "IKCOUS Lojas", a antiga `gestaolojinha`; já é
    a central, **não se transfere**);
  - Savy: `gnjsrucsmjkajijrakzr` (organização de hoje: `loja-Savy-cliente-01`).

## As peças no repositório

| Peça | Para que serve |
|---|---|
| [`scripts/frota/org-central.json`](../../scripts/frota/org-central.json) | O slug da organização central (`vtwznprwuptaquiysenb` desde 01/12; `null` só se for desfeito, ver [Desfazer](#desfazer--tudo-num-lugar-só)), o nome dela, a chave do cofre (`org-ikcous-lojas`) e o NOME do segredo dos workflows (`SUPABASE_ACCESS_TOKEN_LOJAS`) |
| `node scripts/frota/nova-loja.mjs autorizar` | A autorização OAuth da organização, uma vez só, no PC do dono ([ligar-loja-nova.md](ligar-loja-nova.md#autorizar--a-autorização-da-organização-no-terminal-do-dono)) |
| `.github/workflows/medir-token-da-org.yml` | A prova de que o segredo dos workflows enxerga **só** a organização central |
| `node scripts/frota/copiar-banco.mjs` | A cópia do banco de uma loja no PC, antes da transferência |

---

## 6.1 — 01/12: a organização paga e o Pro

**Não se cria organização nova.** A receita original (criar uma "IKCOUS Lojas" vazia em "New
organization") ficou sem uso: em 01/12/2026 a organização paga é a antiga `gestaolojinha`,
renomeada para "IKCOUS Lojas", e o dono assinou o Pro nela. O projeto da IKCOUS já estava dentro.
O slug não mudou com o nome: continua `vtwznprwuptaquiysenb`.

1. ~~Criar a organização~~ — **feito**, pela renomeação da `gestaolojinha`.
2. ~~Assinar o Pro~~ — **feito** em 01/12/2026, pelo dono.
3. **Conferir (só olhar, se quiser):** no Chrome, `supabase.com/dashboard` → o nome da organização
   no canto de cima à esquerda.
   - **Deu certo se:** aparece "IKCOUS Lojas" com a etiqueta "Pro", e dentro dela o projeto da
     IKCOUS ("BielWeed's Project", com `cafkrm…` no endereço).
   - **Se aparecer diferente:** se a etiqueta não disser "Pro", ou se o projeto da IKCOUS não
     estiver lá, **pare e me mande um print**.
4. **Vercel Pro.** Abra `vercel.com` → o time `gabriels-projects` → Settings → Billing →
   "Upgrade to Pro".
   - **Deu certo se:** o time mostra "Pro" e o projeto `ickous-marketplace` continua na lista.
   - **Se aparecer diferente:** se a tela mandar **criar um time novo** ou mover o projeto,
     **pare**. Mover o projeto troca o id dele, e isso quebra o inventário da frota.
5. **O slug da organização (eu) — feito em 01/12/2026.** O slug `vtwznprwuptaquiysenb` já está
   gravado em `scripts/frota/org-central.json` na base (passo 7 do plano), então o `criar-projeto` e
   o `medir-token-da-org.yml` da base já reconhecem a organização central.
6. **A autorização (você, uma vez) — próximo passo, o 8 do plano.** O OAuth App tem de ter
   **escrita** (o da prova anterior era só leitura). É o `autorizar` do
   [ligar-loja-nova.md](ligar-loja-nova.md#autorizar--a-autorização-da-organização-no-terminal-do-dono):
   duas rodadas no PowerShell e, no meio, marcar **só "IKCOUS Lojas"** na tela "Authorize IKCOUS".
   - **Deu certo se:** a segunda rodada diz `SIM` (`autorização da org recebida`).
   - **Se aparecer diferente:** se um passo de loja depois disser "a autorização tem de cobrir
     exatamente a organização", rode o `autorizar` de novo e escolha a organização certa.
7. **O token dos workflows — próximo passo, o 9 do plano (você).** O segredo
   `SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS` ainda não existe. A receita abaixo cobre a prova e a frota protegida.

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
2. **No PowerShell, na pasta do repositório,** grave o segredo uma vez no ambiente
   `cofre-das-lojas` com o nome `SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS`. O `frota.yml` e o
   `medir-token-da-org.yml` passam o valor aos scripts na variável `SUPABASE_ACCESS_TOKEN_LOJAS`.
   Crie antes o ambiente em Settings → Environments e autorize apenas o ramo
   `claude/app-major-upgrade-wmc8x2`.
   Reserve o nome `SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS` para esse ambiente. Os workflows
   legados por loja continuam lendo `SUPABASE_ACCESS_TOKEN_LOJAS` do repositório.
   Veja o [runbook de produção](producao-unica-fonte.md).

   ```powershell
   gh secret set SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS --env cofre-das-lojas --repo BielWeed/ikcous-marketplace
   ```

   - Vai aparecer: "Paste your secret". Cole e tecle Enter.
   - Confirme que a mensagem `✓ Set Actions secret` cita o ambiente `cofre-das-lojas`.
   - **Feche a aba do token sem salvar o valor em lugar nenhum.**
3. **A prova (eu).** Antes de rodar, confirme que `SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS`
   aparece entre os nomes do ambiente `cofre-das-lojas`. A lista exibe apenas metadados:

   ```powershell
   gh secret list --env cofre-das-lojas --repo BielWeed/ikcous-marketplace
   ```

   Se a entrada estiver ausente, pare. O GitHub pode fornecer um segredo homônimo do repositório
   ou da organização do GitHub se o nome exclusivo for duplicado fora do cofre.
   [Precedência de segredos no GitHub Actions](https://docs.github.com/en/actions/reference/security/secrets#naming-your-secrets).

   Com a entrada confirmada, substitua `SHA_COMPLETO_DO_RAMO` pelo SHA do topo do ramo e rode:

   ```powershell
   gh workflow run medir-token-da-org.yml --repo BielWeed/ikcous-marketplace --ref claude/app-major-upgrade-wmc8x2 -f expected_sha=SHA_COMPLETO_DO_RAMO
   ```

   Ele faz duas leituras (`GET /v1/organizations` e `GET /v1/projects`) e:
   - fica **verde** (`PROVADO`) só se o token enxerga **exatamente uma** organização, com o slug
     de `org-central.json`, e todo projeto que ele enxerga é dela;
   - fica **vermelho** com **"o segredo é amplo demais"** se enxerga qualquer organização ou
     projeto a mais (o log diz quantos, e o nome das lojas do cadastro que apareceram, nunca o
     nome nem o ref de organização ou projeto alheio);
   - fica **vermelho** em 401/403 (o segredo não vale ou não tem permissão de leitura), sem o
     slug em `org-central.json`, ou se uma loja do cadastro que usa o segredo da organização não
     aparece.

   **O esperado logo depois de gravar (B3):** verde, dizendo que enxerga só a organização
   `vtwznprwuptaquiysenb`, com **1 projeto** dela: o da IKCOUS, que já está lá
   (`ikcous-publicada: sim`). Não é mais "0 projetos": a organização não nasceu vazia.
   **O esperado depois que um projeto chegar à organização** (a Savy, na tarefa 19, ou a primeira
   loja nova): verde, com esse projeto também visível. Isso prova que o token enxerga um projeto
   que chegou depois dele. **Se não enxergar, nenhuma loja nova abre até trocar o token.**

**Se der "o segredo é amplo demais":** o token gravado alcança mais do que a organização. Nenhuma
loja entra no cadastro com ele. Gere outro token com acesso só à "IKCOUS Lojas", grave por cima
com o mesmo `gh secret set` e rode a prova de novo. Depois, **revogue o token largo** em Account →
Access Tokens (o botão de apagar ao lado dele).

---

## 6.2 — A IKCOUS: não se transfere

**Nada a fazer.** O projeto da IKCOUS (`cafkrminfnokvgjqtkle`) já mora na "IKCOUS Lojas": a
organização paga é a própria `gestaolojinha` renomeada, então a IKCOUS nunca saiu do lugar. A
receita original de transferência (Owner da `gestaolojinha` → "Transfer project" → "IKCOUS Lojas")
ficou sem uso, e o passo B5 ("depois de transferir a IKCOUS") deixou de existir.

**O que isso muda na prova do token:** o projeto da IKCOUS já aparece na primeira prova, logo depois
de gravar o segredo (ver [O token dos workflows](#o-token-dos-workflows-e-a-prova-do-escopo)).

## 6.3 — Transferir a Savy (de madrugada, tarefa 19 do plano)

A Savy continua numa organização grátis própria (`loja-Savy-cliente-01`). Ela muda para a "IKCOUS
Lojas" na tarefa 19 do plano, **de madrugada** (horário sem venda), e só quando:

- o primeiro uso real do robô de release já passou (tarefa 16 do plano);
- a IKCOUS está estável no Pro há **24 horas ou mais**.

**Antes (eu, só leitura), e guardo as respostas:**

- `supabase projects list`: organização, ref, região e status;
- a lista de functions;
- o registro de migrations aplicadas;
- o `version.json` do site da Savy;
- a lista das tarefas agendadas do banco (`cron.job`);
- **a cópia do banco no PC** (`copiar-banco --loja savy`), **obrigatória**, com o
  [`copiar-banco`](#a-cópia-do-banco-no-pc-copiar-banco).

**Antes (você):** no Chrome, organização `loja-Savy-cliente-01` → Settings → Team. A sua linha tem
de dizer **Owner**. Se não disser, pare.

1. **Abra `supabase.com/dashboard/project/gnjsrucsmjkajijrakzr/settings/general`.**
   - O projeto se chama "BielWeed's Project", igual ao da IKCOUS: confira o `gnjsru…` no endereço.
   - Vai aparecer: as configurações gerais e, no fim da página, "Transfer project".
2. **Clique em "Transfer project" e escolha "IKCOUS Lojas".**
   - Vai aparecer: uma lista de conferências.
   - **Só siga se todas estiverem verdes.** Se uma falhar ("GitHub connection", "Vercel",
     fatura), me mande o print. O botão fica cinza até tudo passar.
3. **Clique em "Transfer Project".**
   - **Deu certo se:** o projeto passa a aparecer dentro de "IKCOUS Lojas", ao lado do da IKCOUS.

**Depois (eu):**

- `GET /v1/projects/gnjsrucsmjkajijrakzr`: a organização é a central, e o status é
  `ACTIVE_HEALTHY`;
- o site abre e o `version.json` está igual ao de antes;
- functions, migrations e tarefas agendadas iguais à fotografia de antes;
- só por leitura, o último pedido pago;
- o `conferir-banco-da-loja.yml` só leitura em `savy`, com o segredo de hoje
  (`SUPABASE_ACCESS_TOKEN_SAVY`). Se der 401 ou 403, o token era limitado à organização antiga,
  e você gera um novo pela receita de [rotacao-credenciais-supabase.md](rotacao-credenciais-supabase.md);
- a prova do token de novo, na seção [O token dos workflows](#o-token-dos-workflows-e-a-prova-do-escopo):
  agora com a Savy visível também.

**Desfazer:** a mesma tela, "Transfer project" → `loja-Savy-cliente-01`. A organização antiga fica
vazia e **não se apaga**. Os dados, o endereço e as chaves não mudam em nenhum dos dois sentidos.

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
node scripts/frota/copiar-banco.mjs --loja savy
```

- **Vai aparecer:** `ENSAIO (nada rodou): copiaria o banco de savy (ref ...)`, os dois
  comandos que ele rodaria e os dois arquivos que ele criaria.

Depois, de verdade:

```powershell
node scripts/frota/copiar-banco.mjs --loja savy --aplicar
```

(Para outra loja, use o nome dela no `lojas.json`.) Pode demorar alguns minutos.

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
| O Pro da "IKCOUS Lojas" (01/12) | Billing → voltar ao Free (decisão do dono; para de cobrar). **Nunca apague a organização:** ela é a antiga `gestaolojinha`, e o projeto da IKCOUS mora nela. O nome "IKCOUS Lojas" pode voltar a ser `gestaolojinha` em Settings; o slug não muda com o nome. |
| Vercel Pro | Billing do time → voltar ao Hobby (decisão do dono). O projeto não muda de id. |
| Slug em `org-central.json` (passo 7 do plano, 01/12) | Um PR que volta o `slug` para `null`. **Vale quando** o slug gravado se mostrar errado, ou quando for preciso parar de abrir loja na organização (por exemplo, a prova do token deu "o segredo é amplo demais" e não há conserto na hora). Efeito: todo `criar-projeto` volta a responder NÃO e o `medir-token-da-org.yml` fica vermelho sem rede. **Não vale** para "tirar a IKCOUS da organização": o arquivo não move projeto nenhum, e a IKCOUS continua lá, publicando com o próprio segredo (`SUPABASE_ACCESS_TOKEN_IKCOUS`). |
| `autorizar` | Revogar no painel: "IKCOUS Lojas" → Organization settings → OAuth Apps → Authorized apps → Revoke (confira o nome na tela). Todo passo de loja para até um `autorizar` novo. |
| `SUPABASE_ACCESS_TOKEN_COFRE_DAS_LOJAS` | Antes de trocar ou revogar o token, confira no [runbook de produção](producao-unica-fonte.md) os workflows legados que ainda leem o segredo do repositório. Eles continuam usando essa origem. Na troca, atualize a entrada de `cofre-das-lojas` e rode a prova de novo. Revogar um token em Account → Access Tokens faz com que os workflows que ainda usam aquele valor falhem com 401. |
| Transferir a Savy | Transferir de volta para `loja-Savy-cliente-01`. Dados, endereço e chaves não mudam. |
| A cópia do banco no PC | Os arquivos em `$env:LOCALAPPDATA\ikcous\copias\` ficam até o dono decidir apagar (dado de cliente; não apagar antes de a transferência estar confirmada). |
