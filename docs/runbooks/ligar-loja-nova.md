# Ligar uma loja nova de assinante — a receita (nova-loja, org central)

> Reescrito em 27/11/2026 (A23 do plano da org central) para o modelo decidido em 26/11/2026: **a
> IKCOUS é dona de todos os bancos**, numa organização paga só do Supabase ("IKCOUS Lojas"), e **a
> lojista nunca tem conta técnica**.
>
> **Reconferido em 01/12/2026, passo a passo, contra o código da release 1.5.260** (topo
> `bdf20dc74` da branch `claude/app-major-upgrade-wmc8x2`): lidos por inteiro
> [`scripts/frota/nova-loja.mjs`](../../scripts/frota/nova-loja.mjs) e os scripts que ele chama
> (`acesso-oauth`, `functions-da-loja`, `segredos-da-loja`, `login-da-loja-nova`,
> `primeira-admin`), mais [`org-central.json`](../../scripts/frota/org-central.json) e
> [`politica.json`](../../scripts/frota/politica.json). Os ensaios (o comando sem `--aplicar`)
> foram rodados de verdade e as frases de ensaio abaixo são as que o comando imprime.
>
> **Em 02/12/2026 entraram, e foram conferidas contra o código da branch
> `claude/frota-um-disparo-7`** (`nova-loja.mjs`, `criar-dona.mjs`, `cadastro-da-loja.mjs`): a loja
> nasce **em preparo** na caderneta; o endereço só é reservado **depois** dela (`endereco-livre`
> antes, `endereco` depois); a conta da dona nasce **já confirmada** com senha provisória
> (`criar-dona`); e o `conferir` mostra `portão` (em preparo ou no portão) e `depois-de-acordar`.
> A ordem dos passos está na seção [O caminho inteiro](#o-caminho-inteiro-em-ordem).
>
> O que **só dá para provar rodando** contra o Supabase, a Vercel ou o GitHub de verdade está
> marcado com `> ⚠ NÃO VERIFICADO EM LOJA REAL`. Os passos que ainda não estão no comando aparecem
> como **ainda não existe** ou **aguardando**. **Este roteiro ainda não foi ensaiado de ponta a
> ponta** (B6 do plano; o ensaio T13 é o que vai fazer isso).
>
> A organização paga (desde 01/12/2026 a antiga `gestaolojinha`, renomeada "IKCOUS Lojas", com a
> IKCOUS já dentro), o token dos workflows e a transferência da Savy para ela estão em
> [org-central-supabase.md](org-central-supabase.md).

## Quem faz o quê

Todo comando com `--aplicar` roda **no PC do dono, na conta do Windows dele**: é só ali que o cofre
(`.dpapi`) abre. O "agente" digita o comando nessa mesma janela; o que é segredo ou decisão do dono
ele nunca vê nem digita.

| # | Passo | O script faz | Só o dono faz |
|---|---|---|---|
| 0c | OAuth App de produção | nada | Cria o app no painel do Supabase e guarda o Client Secret |
| 0d | `autorizar` (2 rodadas) | Guarda a autorização da organização no cofre | Digita o Client Secret, abre o link no Chrome, marca só "IKCOUS Lojas", copia o código e o digita |
| 0e | Token por organização + prova | O workflow `medir-token-da-org.yml` mede o escopo | Gera o token só da organização e grava com `gh secret set` |
| 1 | `endereco-livre` (e, depois da caderneta, `endereco`) | Olha se `<slug>.vercel.app` está livre; mais tarde, reserva o endereço na Vercel | Ter a CLI `vercel` instalada e logada |
| 2 a 6 | `criar-projeto`, `banco`, `ficha`, `dominio`, `segredos` | Tudo | Nada (só acompanhar) |
| 7 | `cadastro` | **Responde NÃO de propósito** | — |
| 8, 9 | `functions`, `login` | Tudo | Nada |
| 10, 11 | `marca`, `chave-do-plano` | **Respondem NÃO de propósito** | — |
| 12 | `criar-dona` | Cria a conta da dona, já confirmada, com senha provisória | Digita o e-mail da dona duas vezes e manda as duas mensagens (a segunda é só a senha) pelo WhatsApp; a lojista entra e troca a senha |
| 13 | `primeira-admin` | Promove a conta | Digita o e-mail da lojista no terminal |
| 14 | `definir-dono` | Grava a dona | Nada |
| 15 | Gmail e Mercado Pago no painel | — | (a lojista) |
| 16 | Ligar o gancho de e-mail | O `ligar-email` liga, neste PC, com a autorização do 0d | Nada (só acompanhar) |
| 17 | `conferir` | Só lê | Nada |
| — | `trocar-dono` (raro) | Troca a dona | Digita as 3 confirmações |

## Antes de começar — o que o dono precisa ter pronto

Nada disso o script faz por você. Os itens 1 a 3 são os passos **0c, 0d e 0e** da tabela
[O caminho inteiro](#o-caminho-inteiro-em-ordem).

1. **0c — OAuth App de produção, com escrita.** O app "IKCOUS" no painel do Supabase, com os
   escopos da [Parte 0](#o-oauth-app-de-produção-o-dono-faz). O Client ID vai para o agente; o
   **Client Secret fica só no seu gerenciador de senhas**. O app da prova de 26/11 era só de
   leitura e **não serve**.
2. **0d — `autorizar`, as duas rodadas** ([receita](#autorizar--a-autorização-da-organização-no-terminal-do-dono)).
   Resultado: a chave `org-ikcous-lojas` no cofre do seu PC. Sem ela, **todo** passo de loja
   responde NÃO.
3. **0e — o token por organização:** o segredo `SUPABASE_ACCESS_TOKEN_LOJAS` no GitHub, gerado em
   Account > Access Tokens **só para a organização "IKCOUS Lojas"** e gravado como segredo do
   repositório, e o workflow `medir-token-da-org.yml` **verde**
   ([receita](org-central-supabase.md#o-token-dos-workflows-e-a-prova-do-escopo)). Feito em
   08/12/2026; vence por volta de 08/03/2027. O `nova-loja` não
   usa esse token (ele usa a autorização do 0d): o token é dos workflows do GitHub, ou seja, do
   cadastro da loja (passo 7) e da release. O passo 16 também não usa esse token.
4. **A CLI `vercel` logada** (para o `endereco-livre`, passo 1, e para o `endereco`): instalada global pelo npm (no Windows, o
   `vercel.cmd` com `node_modules\vercel\dist\vc.js` ao lado, no PATH; `npx` não serve) e logada
   numa conta com acesso ao time `gabriels-projects-5a19f6ee`.

   > ⚠ NÃO VERIFICADO EM LOJA REAL: o que a CLI imprime quando está deslogada, ou quando o
   > endereço é de outra conta, sai do ensaio M2 do plano. Se o `endereco-livre` ou o `endereco` der INCERTO com "a
   > leitura do domínio falhou sem um código legível", rode `vercel whoami` na mesma janela: tem
   > de mostrar o seu usuário.
5. **A CLI `supabase` e a `gh`** instaladas e logadas: a `supabase` é o plano B do download do
   código das functions (passo 8) e a `gh` dispara os workflows (o 0e e a chave do plano).
6. **Um checkout limpo e no topo da release** (veja [Abrir o terminal](#abrir-o-terminal-no-lugar-certo)).
7. **A fatura da organização central em dia** (senão o `criar-projeto` para com HTTP 402).

## Limitação conhecida

**A confirmação de e-mail pode não chegar enquanto o login da loja não tiver um remetente de
e-mail.** **Para a dona da loja isso está resolvido desde 02/12/2026 pelo
[`criar-dona`](#passo-12--criar-dona-no-terminal-do-dono):** a conta nasce já confirmada, com senha
provisória, e a lojista não se cadastra nem confirma e-mail (Parte A). Para os **clientes** da loja
a lacuna continua até o gancho de e-mail ser ligado (passo 16, depois que a lojista liga o Gmail).
O que o código mostra:

1. O passo `login` deixa o **gancho de envio de e-mail desligado** de propósito (ligado sem o Gmail
   da loja, todo e-mail de login falharia) e **não mexe em SMTP** (`login-da-loja-nova.mjs`,
   cabeçalho: "Nunca ... mexe em SMTP nem em mailer").
2. Nenhum passo do `nova-loja` grava `SMTP_USER` nem `SMTP_PASSWORD` na loja: o `segredos` grava só
   a chave de cifra, o segredo da reconciliação e as chaves VAPID. Por isso a function
   `auth-send-email`, se ligada sem o Gmail, responde erro 500 (`sem_remetente`).
3. O Gmail da loja só se cadastra **no painel** (Parte B), por uma **administradora**, e a
   administradora só existe depois do `primeira-admin`, que **exige o e-mail confirmado**. Sem o
   `criar-dona` era um círculo: confirmar o e-mail pede o remetente, e o remetente pede a
   administradora. A conta que o `criar-dona` cria já nasce confirmada, e isso quebra o círculo para
   a dona.
4. Com o gancho desligado, quem manda o e-mail de confirmação é o serviço padrão do Supabase, que
   pela documentação dele só entrega para **os membros da organização dona do projeto** (2 por
   hora). A organização é da IKCOUS e a lojista não é membro.

   > ⚠ NÃO VERIFICADO EM LOJA REAL: o comportamento do serviço padrão vem da documentação do
   > Supabase; ninguém mediu isso numa loja nova da organização central.

**O que fazer hoje:** para a dona, rode o `criar-dona` (passo 12) e ignore o e-mail de confirmação.
Para os clientes da loja, nada neste roteiro contorna a lacuna, e ele **não promete solução**: ela
só fecha com o gancho de e-mail ligado (passo 16). **Não** marque e-mail como confirmado à mão no
banco nem pelo SQL Editor. O `conferir` mostra o item `e-mail de confirmação` como `[ATENÇÃO]`
enquanto o Gmail não está cadastrado.

## Para quem é cada parte

| Quem lê | O que interessa |
|---|---|
| **O dono (Gabriel)** | [Parte 0](#parte-0--antes-da-primeira-loja-uma-vez-só) (uma vez só) e os passos marcados "**no terminal do dono**" |
| **A lojista** | Só a [Parte 1](#parte-1--a-tela-da-lojista): ela entra na loja com a senha provisória e liga o Gmail e o Mercado Pago. Pode copiar o texto e mandar para ela |
| **O agente** | Tudo, principalmente a [Parte 2](#parte-2--os-passos-do-agente-comando-por-comando) |

## Como a coisa funciona, em uma frase

Toda loja nova nasce **dentro da organização "IKCOUS Lojas"** do Supabase (o serviço onde fica o
banco de dados da loja), que é da IKCOUS. O dono autoriza o comando **uma vez só**, para a
organização inteira, e todo passo de toda loja usa essa autorização. A lojista não cria conta em
lugar nenhum além da própria loja.

## O caminho inteiro, em ordem

| # | Quem | O quê | Situação em 01/12/2026 |
|---|---|---|---|
| 0a | Dono | A organização "IKCOUS Lojas" no plano Pro | **feito em 01/12**: é a antiga `gestaolojinha` renomeada, com a IKCOUS já dentro ([6.1](org-central-supabase.md#61--0112-a-organização-paga-e-o-pro)) |
| 0b | Agente | Gravar o slug da organização em `scripts/frota/org-central.json` (B2) | **feito em 01/12** (`vtwznprwuptaquiysenb`) |
| 0c | Dono | O OAuth App de produção (a "chave de entrada" da IKCOUS no Supabase) | **próximo** (passo 8 do plano): com **escrita**, uma vez só |
| 0d | Dono | `autorizar`: a autorização da organização inteira | comando pronto; roda junto com o 0c (passo 8 do plano) |
| 0e | Dono e agente | O segredo dos workflows (`SUPABASE_ACCESS_TOKEN_LOJAS`) e a prova de que ele só enxerga a organização | **feito** em 08/12/2026 (`medir-token-da-org.yml` verde); a escrita do token se prova no ensaio |
| 1 | Agente | `endereco-livre`: olhar se `<slug>.vercel.app` está livre, **antes** do projeto (só olha, não reserva nada); a reserva é o passo `endereco`, que vem **depois** do `login` e da caderneta (ver abaixo) | **comando pronto**; precisa da CLI `vercel` logada |
| 2 | Agente | `criar-projeto`: cria o projeto da loja na organização central | comando pronto |
| 3 | Agente | `banco`: instala o banco inteiro | comando pronto |
| 4 | Agente | `ficha`: confere a ficha da loja e gera a entrada do `lojas.json` e o comando do cadastro (a loja nasce em preparo) | comando pronto |
| 5 | Agente | `dominio`: grava o domínio da loja na ficha | comando pronto |
| 6 | Agente | `segredos`: os segredos da loja | comando pronto |
| 9 | Agente | `login`: endereços do login e gancho de e-mail desligado | comando pronto |
| 10 | Dono e agente | `marca` | o passo do comando **responde NÃO de propósito**: faz-se pelo script avulso `marca-da-base.mjs` ([a marca](#a-marca-passo-8)) |
| 7 (1º) | Agente | A caderneta da frota: o SQL do `cadastro-da-loja.mjs`, rodado pelo MCP da sessão, faz a loja **nascer em preparo** (adormecida, fora do portão) | script avulso pronto; só imprime o SQL, e a caderneta só o MCP alcança (veja o passo 7) |
| 1 (reserva) | Agente | `endereco`: reserva `<slug>.vercel.app` na Vercel, **só** com a loja adormecida na caderneta | comando pronto; precisa da CLI `vercel` logada |
| 7 (2º) | Agente | O PR do cadastro: o `cadastro-da-loja.mjs --aplicar` grava a loja na frota (`lojas.json`, canais, reserva da política, workflows), com revisão Opus | **aguardando**: o passo `cadastro` do comando responde NÃO de propósito (veja o passo 7); o endereço de reserva (A10) já sai automático |
| 8 | Agente | `functions`: publica as functions da loja | no comando, mas **depende do 7** |
| — | Agente | `estado-da-loja --acordar`: confere a prontidão da loja contra a release no ar e a tira de "em preparo" | comando pronto (veja o passo 7, seção "Como a loja nasce na caderneta") |
| 11 | Agente | `chave-do-plano` | **aguardando**: responde NÃO de propósito |
| 12 | Dono e lojista | `criar-dona`: o dono cria a conta da dona, já confirmada, com **senha provisória** que manda pelo WhatsApp; a lojista entra e troca a senha (**Parte A**) | comando pronto; ⚠ NÃO VERIFICADO EM LOJA REAL (ensaio B6/M1); ver a [Limitação conhecida](#limitação-conhecida) |
| 13 | Dono | `primeira-admin`: ela vira administradora | comando pronto |
| 14 | Agente | `definir-dono`: a administradora única vira a dona | comando pronto |
| 15 | Lojista | **Parte B**: liga o Gmail e o Mercado Pago no painel | — |
| 16 | Agente | `ligar-email`: liga o gancho de e-mail e sobe o limite de e-mails | comando pronto; depende do 8 e da Parte B |
| 17 | Agente | `conferir`: a loja está pronta para vender? | comando pronto (só lê), mas **hoje nunca diz "pronta"** (veja o passo 17) |
| 18 | Dono | Ligar a loja nova no app de gestão ("Lojas"): hoje é **manual** | **sem comando e sem alarme**: se for esquecido, nada acusa (veja o passo 18) |
| 19 | Dono | Ligar a pausa de vendas | **AGUARDA OK DO DONO**; sem comando (veja o passo 19) |

**A ordem de 02/12/2026 (a loja nasce "em preparo"):** `endereco-livre` → `criar-projeto` → `banco` →
`ficha` → `dominio` → `segredos` → `login` → `marca` (à mão, desde 08/12) → caderneta (`cadastro-da-loja.mjs`: a loja nasce
adormecida) → `endereco` (reserva o endereço, **só** com a loja adormecida na caderneta, e desfaz a
reserva se o porteiro não responder "adormecida" com o ref da loja) → PR do cadastro → `functions`
→ `estado-da-loja --acordar`. **A tabela acima já está nesta ordem.** O número da primeira coluna
é o do título do passo na [Parte 2](#parte-2--os-passos-do-agente-comando-por-comando), e não a
posição na fila: por isso o `login` (9) vem antes do `cadastro` (7) e do `functions` (8). A ordem
de 02/12 só vai até o `estado-da-loja --acordar`; de `chave-do-plano` (11) em diante a fila é a de antes.
A fila com os passos feitos à mão está em [Entrega da loja nº 1](#entrega-da-loja-nº-1-caminho-manual).

**Hoje (01/12/2026) nenhuma loja real se abre por este caminho.** A organização central já existe
e o slug está gravado, mas faltam o OAuth com escrita e o token por organização (0c a 0e; o token é
do dono). Do jeito que está, o comando anda de `endereco-livre` até `login` numa loja de ensaio (e o
`endereco`, a reserva, só depois de a loja existir adormecida na caderneta), e para no `cadastro`:
`cadastro`, `marca` e `chave-do-plano` respondem NÃO de propósito, o `functions` depende do
cadastro, e sem a `marca` a lojista não consegue entrar com a senha provisória (Parte A). Os passos
12, 13 e 14 existem e funcionam no código, mas só têm o que fazer depois do `banco` (o `criar-dona`
cria a conta; o `primeira-admin` e o `definir-dono` vêm depois dela).

## Entrega da loja nº 1 (caminho manual)

Os passos `cadastro`, `marca` e `chave-do-plano` do `nova-loja` respondem NÃO de propósito. Esta é a
fila inteira com os três feitos à mão. Conferida contra o código em 08/12/2026.

> ⚠ NÃO VERIFICADO EM LOJA REAL: esta fila nunca foi ensaiada de ponta a ponta.

**Antes de começar:** os itens de [Antes de começar](#antes-de-começar--o-que-o-dono-precisa-ter-pronto),
inclusive o 0e: sem o segredo `SUPABASE_ACCESS_TOKEN_LOJAS` no repositório não junte o PR do
cadastro (o workflow da chave do plano e a release dependem dele). Da lojista:
nome da loja, 3 cores, cidade e UF (opcionais) e o logo (PNG, JPEG ou SVG até 20 MB; sem logo, sai
um símbolo neutro).

### A fila

Os comandos do `nova-loja` são os da [Parte 2](#parte-2--os-passos-do-agente-comando-por-comando).
Só siga com o passo anterior em SIM.

| # | Quem | O quê |
|---|---|---|
| 1 | Agente | `endereco-livre` |
| 2 | Agente | `criar-projeto` |
| 3 | Agente | `banco` |
| 4 | Agente | `ficha`: guarde o `ref`, a chave pública `sb_publishable_...` e o comando do cadastro |
| 5 | Agente | `dominio` |
| 6 | Agente | `segredos` |
| 7 | Agente | `login` |
| 8 | Dono, com o agente | **[A marca](#a-marca-passo-8)** |
| 9 | Agente | O SQL da caderneta (`cadastro-da-loja.mjs` **sem** `--aplicar`, com `--sha`), pelo MCP: a loja nasce em preparo |
| 10 | Agente | `endereco` (com `--caderneta adormecida:<ref>`) |
| 11 | Agente | O PR do cadastro (`cadastro-da-loja.mjs ... --aplicar`), com revisão Opus; juntar e **refazer o checkout** no novo topo |
| 12 | Agente | `functions` |
| 13 | Agente | **[Acordar a loja](#acordar-a-loja-passo-13)** |
| 14 | Dono ou agente | **[Provar a marca no endereço](#provar-a-marca-no-endereço-passo-14)** |
| 15 | Dono e agente | **[A chave do plano](#a-chave-do-plano-passo-15)** |
| 16 | Dono | `criar-dona`; só agora mande a mensagem com a senha |
| 17 | Lojista | Parte A: entra e troca a senha; responde "troquei" |
| 18 | Dono | `primeira-admin` |
| 19 | Agente | `definir-dono` |
| 20 | Lojista | Parte B: Gmail e Mercado Pago |
| 21 | Agente | [`ligar-email`: ligar o gancho de e-mail](#passo-16--ligar-o-gancho-de-e-mail-e-subir-o-limite--ligar-email) |
| 22 | Agente e dono | **[Conferir à mão](#conferência-à-mão-passo-22)** |
| 23 | Dono | [Ligar a pausa de vendas](#passo-19--ligar-a-pausa-de-vendas--aguarda-ok-do-dono): **AGUARDA OK DO DONO** |

### A marca (passo 8)

Vem depois do `dominio` (o comando da gravação compara o endereço com o que está na ficha) e antes
de acordar a loja. É a receita **6A** de
[producao-unica-fonte.md](producao-unica-fonte.md), com o pacote gerado aqui.

**Atenção:** este comando só faz a **primeira** gravação. Depois dela, ele não sobrescreve nem
desfaz; a troca é pelo painel (Ajustes > Minha loja), já com a lojista administradora. Por isso olhe
as imagens antes de gravar. A exceção é a base em branco ainda não entregue, que aceita `--trocar`
([pedido de loja nova](pedido-de-loja-nova.md#2a-a-marca)).

Tudo na **mesma janela** do Windows PowerShell 5.1, na raiz do repositório, do início ao fim, no
PC do dono (é onde o cofre abre). Ninguém digita chave secreta.

**1. Gerar o pacote** (não usa chave nem internet). As cores vão entre aspas: sem elas, o PowerShell
trata o `#` como comentário. Sem cidade, tire `--cidade` e `--uf`. Com logo, acrescente
`--logo "<caminho do arquivo>"`. A pasta fica fora do repositório (ele é público).

```powershell
$loja = '<slug>'
$ref = '<ref>'
$kit = Join-Path $env:LOCALAPPDATA "ikcous\kits\$loja"
node scripts/frota/kit-da-marca.mjs --dir "$kit" --loja $loja --nome "<nome da loja>" --primaria "#RRGGBB" --secundaria "#RRGGBB" --destaque "#RRGGBB" --cidade "<cidade>" --uf <UF>
$LASTEXITCODE
```

- **Deu certo:** `pacote gerado (...)` e, na última linha, `0`.
- **Se aparecer** `kit nao gerado: ...`: a frase diz o motivo (cor, nome, UF ou o arquivo do logo).
  A cor primária não pode ser `#000000`.

**2. Olhar as imagens** (abrem o logo e a imagem que aparece ao mandar o link no WhatsApp):

```powershell
$mapa = Get-Content "$kit\$loja\branding-assets.json" -Raw | ConvertFrom-Json
Invoke-Item "$kit\objetos\$($mapa.header.sha256)\logo.png"
Invoke-Item "$kit\objetos\$($mapa.og.sha256)\og-1200x630.png"
```

Se não gostar, rode o item 1 de novo com outras cores ou outro logo.

**3. Ensaiar** (não lê a chave secreta e não grava nada). Não há chave para copiar nem colar: o
comando usa a autorização do 0d, que está no cofre deste PC.

```powershell
node scripts/frota/marca-da-base.mjs --loja $loja --ref $ref --kit "$kit"
$LASTEXITCODE
```

- **Deu certo:** `Loja <slug> (<slug>.vercel.app), projeto <ref>: em branco.`, depois `SIM: ensaio:
  nada foi gravado ...` e, na última linha, `0`.
- **NÃO** `a loja já tem ... conta(s) de usuário ...`: não é loja em branco. Pare; a marca de loja em
  uso se troca no painel (Ajustes > Minha loja).
- **NÃO** `a ficha deste projeto não tem o domínio ...`: confira o `$loja`, o `$ref` e se o
  `dominio` (passo 5) saiu com SIM.
- **INCERTO** `não deu para provar que a loja está em branco ...`, ou outra frase: não grave, leve ao
  programador.

> ⚠ NÃO VERIFICADO EM LOJA REAL: este comando (a leitura das contas, a chave secreta no formato
> `sb_secret_...` e a gravação) ainda não rodou contra um projeto de verdade.

**4. Gravar:**

```powershell
node scripts/frota/marca-da-base.mjs --loja $loja --ref $ref --kit "$kit" --aplicar
$LASTEXITCODE
```

**Deu certo:** `SIM: a marca está na loja <slug>.`, `0` e `"prova": "ok"` no
`$kit\relatorio-marca.json`. A chave secreta fica só na memória do comando: não vai para a tela, para
arquivo, para variável da janela nem para o chat.

- **NÃO:** a marca não foi gravada no banco; o motivo está na tela. Com `relatorio-marca.json` já na
  pasta, o comando para antes de começar: leia o arquivo e, para conferir de novo, renomeie-o.
- **INCERTO:** a marca **pode** ter sido gravada. Repetir não sobrescreve nada: se já gravou, a tela
  mostra o plano `nada` e o relatório sai com `"prova": "nao-rodou"`; aí quem prova são as três
  conferências do passo 14.

**Base em branco (entrega pelo celular):** a mesma receita, com o pacote gerado **sem** `--logo`
(sai o símbolo neutro), o nome provisório e cores neutras: `--nome "Sua loja" --primaria
"#18181B" --secundaria "#FFFFFF" --destaque "#A1A1AA"`. O nome tem de ser esse: é por ele que o
`--trocar` sabe que a base não é de ninguém. Tem de ser antes de existir qualquer conta na loja.

### Acordar a loja (passo 13)

`--base` é o `--sha` usado no cadastro (passo 9); `--sha` é a release que a produção serve **agora**.

```powershell
node scripts/frota/estado-da-loja.mjs --acordar --loja <slug> --ref <ref> --base <sha do cadastro> --sha <sha no ar> --motivo "por Gabriel: entrega da loja nova"
```

O comando só **imprime** o SQL: rode-o pelo MCP. Depois rode o `--depois-de-acordar` e, passados
mais de 60 segundos, o `--depois-de-mudar` (o comando imprime os dois, já preenchidos). O
`--acordar` **não confere a marca**: quem garante é o passo 8.

### Provar a marca no endereço (passo 14)

Só dá para provar agora: enquanto a loja está em preparo o endereço responde que ela está fechada.
Numa janela anônima:

1. `https://<slug>.vercel.app`: a vitrine abre com o nome e as cores certas; a tela de **Cadastro**
   também. Nada de "Esta loja está em manutenção".
2. `/identidade.json`: o nome em `identidade.identity.storeName` e o `ref` em
   `identidade.identity.projectRef`.
3. `/manifest.webmanifest`: devolve JSON, e os três ícones da marca abrem. O quarto (96x96,
   `monochrome`) pode ser o neutro.

Se algo falhar, **não** mande a mensagem da senha.

### A chave do plano (passo 15)

Vem depois do PR do cadastro: o workflow só aceita loja que está no `lojas.json`.

1. No app de gestão (outro repositório), área "Lojas", ligue a loja nova. Ele gera a chave e mostra
   só o **hash** (64 letras e números). Cole **só o hash**, nunca a chave.

   > ⚠ NÃO VERIFICADO: os nomes dos botões do app de gestão.

2. Dispare:

   ```powershell
   git fetch origin claude/app-major-upgrade-wmc8x2
   $topo = (git ls-remote origin refs/heads/claude/app-major-upgrade-wmc8x2).Split()[0]
   gh workflow run instalar-chave-da-loja.yml --repo BielWeed/ikcous-marketplace --ref claude/app-major-upgrade-wmc8x2 -f projeto=<slug> -f hash=<64 letras e numeros> -f "expected_sha=$topo"
   ```

3. **Deu certo:** a execução fica verde e termina com `VEREDITO-INSTALAR-CHAVE projeto=<slug> ...
   definida=true substituiu=false`. `ja existe chave nesta loja`: nada mudou (ver
   [assinatura-da-loja.md](assinatura-da-loja.md#como-o-hash-da-chave-entra-no-banco-de-cada-loja)).
4. O primeiro envio do app de gestão é simulado: confira a prévia e aprove ("Está certo, ativar
   envio").

> A frase de pendência do `nova-loja` ("não alcança loja só-OAuth") é antiga: com a loja cadastrada
> no segredo da organização, os workflows passam esse segredo a ela.

### Conferência à mão (passo 22)

```powershell
node scripts/frota/nova-loja.mjs conferir --loja <slug> --caderneta ativa:<ref> --aplicar
```

**O veredito final sai NÃO, e é esperado.** O que tem de aparecer:

- `[SIM]` em `projeto`, `banco`, `ficha`, `dominio`, `segredos`, `reconciliação`, `functions`,
  `login`, `e-mail de confirmação`, `admin`, `definir-dono` e `portão`;
- `[ATENÇÃO]` em `mercado pago` (sempre);
- `[INCERTO]` em `depois-de-acordar` (o `--depois-de-acordar` tem de ter saído com 0);
- `[NÃO]` em `cadastro`, `marca` e `chave-do-plano` (sempre). Estes três se conferem assim:

| Item | Como conferir | Certo quando |
|---|---|---|
| `cadastro` | os dois comandos abaixo | os dois mostram pelo menos uma linha |
| `marca` | o `relatorio-marca.json` do passo 8 e as três provas do passo 14 | `"prova": "ok"` e as três passam |
| `chave-do-plano` | a execução do workflow e o app de gestão | `definida=true` e a prévia aprovada |

```powershell
git fetch origin claude/app-major-upgrade-wmc8x2
git show origin/claude/app-major-upgrade-wmc8x2:scripts/frota/lojas.json | Select-String '<ref>'
git show origin/claude/app-major-upgrade-wmc8x2:scripts/frota/canais-de-backend.json | Select-String '<ref>'
```

E, com a lojista: a senha trocada, o e-mail de teste em **Enviados** e o **Testar conexão** do
Mercado Pago dizendo que está certo.

## Regras que valem em todos os passos

- **Segredo nunca vai para o chat.** O client secret do OAuth App, o código da autorização, o
  token dos workflows e o e-mail da lojista se digitam **só no terminal do dono**, quando o
  comando pede. Nenhum comando aceita esses valores como argumento, porque a linha de comando fica
  no histórico do PowerShell (se você tentar, ele recusa: `opção desconhecida ... valor não
  impresso` ou `argumento a mais (não impresso)`). Neste documento, todo valor que é segredo
  aparece como `<cole-aqui>`.
- **Nunca mande print do terminal.** O que você cola **fica visível na tela** (o comando não
  esconde). Se precisar mostrar um erro, copie só a linha da mensagem.
- **Sem `--aplicar`, nada acontece de verdade.** O comando só lê o estado local e diz o que
  faria. Esse é o **ensaio**. Rode sempre o ensaio antes, e depois o mesmo comando com
  `--aplicar`. Isso vale **até para o `conferir`**: sem `--aplicar` ele não lê a loja, só lista o
  que leria.
- **No ENSAIO, o veredito não é SIM.** Sem `--aplicar`, INCERTO ou NÃO é o esperado. O que vale
  no ensaio é a frase que começa com `ENSAIO (nada gravado nem enviado; rode com --aplicar):`: ela
  diz o que o comando faria.
- **Todo passo termina com SIM, NÃO ou INCERTO**, numa linha no formato `[passo] VEREDITO:
  mensagem`. **A última linha é a que vale.**
  - **SIM**: deu certo e foi conferido. Siga para o próximo passo.
  - **NÃO**: não fez, ou recusou de propósito. A mensagem diz o motivo. Não insista sem ler.
  - **INCERTO**: o comando não conseguiu confirmar o que aconteceu (internet, demora, resposta
    estranha). **INCERTO nunca é SIM.** Quase sempre se resolve rodando o mesmo comando de novo,
    porque os passos retomam de onde pararam.
- **O número que o comando devolve** fica em `$LASTEXITCODE`: `0` = SIM, `1` = NÃO,
  `2` = INCERTO. Se você errar um argumento, ele mostra a linha `Uso:` e sai com `1`, sem fazer
  nada.
- **Troque os marcadores pelo valor, sem os sinais `<` e `>`.** Onde está `<slug>`, escreva por
  exemplo `minhaloja`. No PowerShell 5.1, colar o marcador como está (`<slug>`) dá erro, porque
  `<` é um símbolo do próprio PowerShell.
- **PowerShell 5.1**: nada de `&&`. Um comando por vez.
- **O apelido da loja (`<slug>`)** usa minúsculas, dígitos e hífen. Começa com letra, tem **até 24
  caracteres** e **não termina em hífen**. Também não pode ser `org-ikcous-lojas` (a chave da
  autorização da organização) nem `lojas` (o segredo da loja seria o da organização): o comando
  recusa os dois. Escolha uma vez e não troque: é a chave do estado e do cadastro.
- **Uma loja por vez, e um comando por vez.** O mesmo comando duas vezes na mesma loja responde
  `Outro comando da loja <slug> está rodando (trava ...)`. E, como a autorização da organização é
  uma só, **dois comandos de lojas diferentes ao mesmo tempo** também se atrapalham: o segundo
  responde NÃO (veja [Ctrl-C](#ctrl-c-no-meio-de-uma-espera-deixa-uma-trava-órfã)).
- **Não use `--org`.** O comando já usa a organização central de `org-central.json`.
- **Os comandos antigos `abrir` e `receber`** (a autorização por loja, do modelo antigo) ainda
  existem, mas respondem NÃO e mandam usar o `autorizar`. Não são mais usados.
- **IKCOUS e Savy nunca passam por estes passos.** Elas já vendem. O comando recusa os passos da
  dona nelas, e o `criar-projeto` nunca adota o projeto delas nem o de qualquer loja do
  `lojas.json`.
- **Sem a autorização da organização, tudo para.** Qualquer passo que fala com o Supabase, sem o
  `autorizar` feito, responde NÃO com `Acesso: a loja org-ikcous-lojas não tem refresh no cofre
  (rode abrir/receber)`. **A frase está velha**: o que falta é o `autorizar` (Parte 0).

### O que cada passo confere sozinho antes de mexer

O comando **obriga** só a ordem desta tabela. O resto da ordem do roteiro (por exemplo, o
`endereco-livre` primeiro) é recomendação: nada impede de rodar fora dela, e fora dela dá prejuízo.
**Exceção, desde 02/12/2026: a última etapa, o `estado-da-loja --acordar`, não é recomendação.** Numa
loja que o `nova-loja` montou neste PC, ela **recusa** enquanto `banco`, `segredos` e `login` não
estiverem SIM (o veredito de cada um no andamento local; veja a linha do `estado-da-loja --acordar` na tabela).

| Passo | Só roda se... |
|---|---|
| `endereco-livre` | O `politica.json` tem o projeto da Vercel, a CLI `vercel` responde, e o nome não é de outra loja nem de loja aposentada (não exige nada do estado) |
| `endereco` | O mesmo do `endereco-livre`, **e** `criar-projeto` deu SIM, **e** a caderneta mostra a loja **adormecida** com o `ref` desse projeto (pelo MCP, repetido com `--caderneta`) |
| `criar-projeto` | A autorização da organização existe e cobre **só** a organização central |
| `banco` | `criar-projeto` deu SIM **e** o checkout está no topo da release |
| `ficha`, `segredos`, `primeira-admin` | `banco` deu SIM (e `criar-projeto`) |
| `dominio` | `ficha` deu SIM |
| `functions` | `criar-projeto` deu SIM, o checkout está no topo da release, e a loja já está no `lojas.json` e no `canais-de-backend.json` **do commit** |
| `login` | `criar-projeto` deu SIM |
| `ligar-email` | `criar-projeto` deu SIM; o resto ele lê na loja antes de gravar (function, gancho preparado e Gmail), e a loja **não** é IKCOUS, Savy nem alvo legado |
| `criar-dona`, `definir-dono`, `trocar-dono` | `criar-projeto` deu SIM e `banco` deu SIM **no andamento deste PC** (ou, se esse andamento sumiu e a loja já está no `lojas.json` com o **mesmo** projeto, o próprio banco prova a instalação: ver "E se o andamento sumir", abaixo), e a loja **não** é IKCOUS, Savy nem alvo legado |
| `estado-da-loja --acordar` (não é passo do `nova-loja`) | O que o próprio comando já conferia (migrations, objetos e functions contra a release no ar) **e**, se este PC tem o andamento local da loja (`%LOCALAPPDATA%\ikcous\frota\nova-loja\<slug>.json`), `banco`, `segredos` e `login` com **SIM** nele. Sem o arquivo da loja (as lojas antigas: IKCOUS, Savy e as de teste), nada muda. Arquivo ilegível ou torto também recusa. Veja a recusa e a saída logo abaixo da tabela |
| `conferir` | nada (lê o que houver; sem projeto, tudo vira NÃO) |

**A recusa do `--acordar` (02/12/2026, achado 3 da caça "loja nova pagou e ficou sem loja").** Antes
desta regra, uma loja nova podia ser acordada sem os `segredos` (sem a chave que guarda as credenciais
do Mercado Pago e sem a reconciliação: a lojista via "indisponível" ao salvar as chaves, e um Pix com
aviso perdido nunca virava pedido pago) e sem o `login`. Agora o `estado-da-loja --acordar` recusa,
**sem ler a rede**, com uma linha por passo pendente (`- segredos: NÃO`, `- login: ainda não rodou`...)
e o comando para rodar e para conferir (`node scripts/frota/nova-loja.mjs conferir --loja <slug>
--aplicar`). Só `banco`, `segredos` e `login` contam; os outros passos (`functions`, `marca`,
`criar-dona`...) continuam vindo depois, como antes.

- **"Tem andamento local" quer dizer só uma coisa:** o arquivo `<slug>.json` existe na pasta do
  `nova-loja` **deste PC**. Sem o arquivo (ou sem a pasta, ou com um nome que o `nova-loja` nunca
  cria) a loja é tratada como antiga e o `--acordar` sai como sempre.
- **Arquivo que existe e não abre** (JSON quebrado, campo fora da lista, loja de outro nome) **recusa**:
  nunca vale como "sem andamento". Arrume o arquivo que a mensagem cita.
- **O andamento é por PC.** Se a loja foi montada em **outro PC** (por exemplo, o roteiro da dona sem
  PC) e o `--acordar` roda neste, ou se o arquivo daqui está atrasado em relação ao que foi feito
  lá, a recusa não pode travar para sempre. A saída: confira a loja onde ela foi montada
  (`nova-loja conferir --loja <slug> --aplicar`) e repita o `--acordar` com
  `--sem-conferir-passos "<por que>"`. O porquê é obrigatório (3 a 200 caracteres) e **é gravado no
  motivo da instrução**, que vai para o histórico da caderneta (`frota_estado_historico`); por isso o
  `--motivo` e o porquê juntos têm de caber em 200 caracteres. Essa saída pula **só** esta
  conferência dos três passos; banco atrasado, prova de objetos e functions continuam barrando.
- **Limite que continua:** se a loja nova foi montada em outro PC e **este** PC nunca teve o arquivo
  dela, não há como saber daqui que ela é nova, e o `--acordar` segue como nas lojas antigas. Por
  isso o `conferir` (que lê o banco e as functions de verdade) continua sendo o passo de verdade
  antes de acordar: rode-o no PC que montou a loja.

### Abrir o terminal no lugar certo

1. No Windows, abra o menu Iniciar, digite **Windows PowerShell** e clique nele. É o PowerShell
   azul, versão 5.1.
   - **O que aparece:** uma janela com uma linha que termina em `>`.
2. Vá até a pasta do repositório. Deixe o caminho entre aspas duplas:

   ```powershell
   Set-Location "<pasta do repositório ikcous-marketplace no seu PC>"
   ```

   - **Como saber que deu certo:** `Test-Path scripts/frota/nova-loja.mjs` responde `True`.
   - **Se responder `False`:** a pasta está errada. Pare e me chame.
3. **O checkout tem de ser o da release aprovada** (o topo da branch
   `claude/app-major-upgrade-wmc8x2` no GitHub). O passo `banco` instala as migrations **desse
   commit**, e o `functions` publica o código desse commit: versão errada = loja montada com código
   errado. Os dois **recusam sozinhos** (NÃO, sem mandar nada ao Supabase) se o checkout não estiver
   exatamente no topo, mas **quem confere isso antes é o agente**, antes de você rodar qualquer
   passo:

   ```powershell
   git fetch origin claude/app-major-upgrade-wmc8x2
   git rev-parse HEAD
   git ls-remote origin refs/heads/claude/app-major-upgrade-wmc8x2
   ```

   - **Como saber que deu certo:** o número de 40 letras e dígitos do `rev-parse` é **igual** ao
     que o `ls-remote` mostra no começo da linha.
   - **Se for diferente:** a release andou ou o checkout está em outra branch. Faça checkout do
     SHA do `ls-remote` e confira de novo. O comando compara com o GitHub **na hora em que roda**
     (é o mesmo `ls-remote`): se a release andar no meio do roteiro, ele recusa.
   - **Atenção:** quando o cadastro da loja entrar na release (passo 7), o topo muda. Refaça o
     checkout antes do `functions`.

### Onde o comando guarda as coisas (no PC do dono, fora do repositório)

| Pasta | O que tem | Segredo? |
|---|---|---|
| `$env:LOCALAPPDATA\ikcous\frota\nova-loja\<slug>.json` | o andamento de cada loja: qual passo deu SIM, o ref do projeto. **Só existe neste PC e nenhum backup o leva** (o `backup-do-cofre.mjs` guarda só os dois cofres cifrados) | não |
| `$env:LOCALAPPDATA\ikcous\frota\nova-loja\org-ikcous-lojas.json` | o andamento da autorização da organização | não |
| `$env:LOCALAPPDATA\ikcous\frota\acesso\org-ikcous-lojas.dpapi` | o client secret e a autorização da organização, cifrados pelo Windows | **sim** |
| `$env:LOCALAPPDATA\ikcous\frota\banco\<slug>.dpapi` | a senha do banco de cada loja, cifrada pelo Windows | **sim** |

Os arquivos `.dpapi` só abrem com a mesma conta do Windows, neste PC. Não copie, não mande, não
abra. O backup deles é o `scripts/frota/backup-do-cofre.mjs`.

**E se o andamento sumir** (PC trocado ou formatado): o `<slug>.json` não tem backup, mas não é
preciso refazer a loja. Refazer só a linha do andamento é o `criar-projeto`, mas **não o rode direto
com `--aplicar`**: ele só reencontra o projeto se ele ainda se chama `ikcous-<slug>` na organização
central; se o nome não bater (por exemplo, o projeto foi renomeado no painel do Supabase), ele
**cria um projeto novo, que é cobrado por hora**, e o projeto antigo fica esquecido. Faça nesta ordem:
1. Rode primeiro o ensaio, sem `--aplicar` (não vai à rede, não grava nada):
   `node scripts/frota/nova-loja.mjs criar-projeto --loja <slug>`. Num PC sem andamento a frase diz
   que o comando "procuraria o projeto `ikcous-<slug>` pelo nome e, se não houver, criaria". **O
   ensaio não olha o Supabase**: ele não diz se o projeto existe, só qual nome procuraria. Quem
   confere é você, no passo 2.
2. No painel da organização central, ache o projeto com **exatamente** esse nome e confira que o
   código dele (o `ref`, que aparece no endereço da página do projeto) é o `ref` que o
   `scripts/frota/lojas.json` registra para a loja.
3. Só se o nome existir e o `ref` for o do `lojas.json`, rode com `--aplicar`. Ele acha o projeto
   pelo nome e refaz só a linha do andamento.
4. Se não achar um projeto com esse nome, ou o `ref` for outro: **pare, não rode `--aplicar`**. Rodar
   criaria um segundo projeto pago. O que se faz é devolver ao projeto existente o nome
   `ikcous-<slug>` no painel (decisão do dono) e repetir o roteiro.

Para `criar-dona`, `definir-dono` e `trocar-dono`, se a loja
**já está no `lojas.json` com o mesmo projeto**, o comando lê o banco dela, só leitura, e aceita a
instalação concluída (marca de instalação concluída e registro de migrations com versões) no lugar
do `banco` SIM do andamento. Ele recusa, dizendo o motivo, quando o projeto do andamento não é o
que o `lojas.json` registra para a loja, quando a loja não está no `lojas.json`, quando o banco não
responde ou quando a instalação não está concluída: na dúvida, nunca assume que está tudo certo.
Atenção: essa prova vale **só** para esses três comandos; os outros passos que pedem `banco` SIM
(`ficha`, `segredos`, `primeira-admin`) continuam pedindo o andamento deste PC.

---

## Parte 0 — Antes da primeira loja (uma vez só)

### A organização central

A organização "IKCOUS Lojas", no plano Pro, e o slug dela em
[`scripts/frota/org-central.json`](../../scripts/frota/org-central.json). **Feito em 01/12/2026:**
ela é a antiga `gestaolojinha` renomeada (slug `vtwznprwuptaquiysenb`), com a IKCOUS já dentro.
Detalhes: [org-central-supabase.md, 6.1](org-central-supabase.md#61--0112-a-organização-paga-e-o-pro).
Se um dia o `slug` voltar a ser `null` nesse arquivo, o `criar-projeto` responde NÃO (`org central
ainda não criada`) sem tocar a rede.

### O OAuth App de produção (o dono faz)

**O que é:** o "cadastro" da IKCOUS dentro do Supabase. É ele que mostra a tela "Authorize IKCOUS"
quando o dono autoriza a organização. Cria-se **uma vez**.

> ⚠ NÃO VERIFICADO EM LOJA REAL: os nomes das telas e botões do painel do Supabase abaixo (e o nome
> da organização "ikcous - BDfree", que só aparece neste roteiro) não saem de nenhum código deste
> repositório. O que o código confere é só isto: o `autorizar` aceita como volta um endereço
> `https://` ou `http://localhost`, e as rotas que o comando usa (organizações, projetos, banco,
> secrets, chaves, functions e Auth) cabem nos escopos da tabela.

1. No seu Chrome, abra `https://supabase.com` e entre na conta da IKCOUS.
   - **O que aparece:** a lista das suas organizações.
2. Clique na organização **"ikcous - BDfree"**.
3. No menu da esquerda, clique em **Organization settings** e depois em **OAuth Apps**.
   - **O que aparece:** a lista de OAuth Apps, com o botão **Publish OAuth app**. Pode já ter o
     app da prova de 26/11 ("IKCOUS Provisionador (prova)"). **Não mexa nele.**
4. Clique em **Publish OAuth app** e preencha:
   - **Nome:** `IKCOUS`
   - **Redirect URLs (endereços de volta)**, os dois:
     - `https://<endereço do app de gestão>/autorizado`
     - `http://localhost:8787/callback`
   - **Escopos:**

     | Categoria | Marcar |
     |---|---|
     | Projects | Read e Write |
     | Database | Read e Write |
     | Edge Functions | Read e Write |
     | Secrets | Read e Write |
     | Auth | Read e Write |
     | Organizations | só Read |
     | Domains, Environment, Rest, Storage | **nada** |

   O passo `marca` (A13) lê a chave de serviço da loja; se esse escopo não bastar, o ensaio M1 do
   plano diz qual falta, e esta tabela muda antes da primeira loja.
5. Clique em **Publish**.
   - **O que aparece:** o **Client ID** e o **Client Secret** do app.
6. **O Client ID** não é segredo: pode me mandar no chat.
7. **O Client Secret é segredo.** Não mande no chat, nem em print. Guarde no seu gerenciador de
   senhas. Ele vai ser **digitado por você no terminal**, no `autorizar`.

**Como saber que deu certo:** o app "IKCOUS" aparece na lista, com os escopos acima.

**Se aparecer diferente:** se o Supabase mudou o nome de algum botão ou categoria, pare e me
mande um print **da tela sem o Client Secret**.

> ⚠ NÃO VERIFICADO EM LOJA REAL: a página `/autorizado` do app de gestão (a que mostra o código
> com o botão Copiar) não está neste repositório. Se ela não abrir, use o endereço
> `http://localhost:8787/callback` como `--redirect`: o navegador vai dar erro de página, mas o
> endereço inteiro da barra tem o código, e o comando aceita colar **o endereço inteiro**.

**Cuidado:** não gere um Client Secret novo sem falar comigo. O cofre guarda o secret da época da
autorização, e a renovação usa esse valor. Um secret novo corta o acesso a todas as lojas até o
`autorizar` ser feito de novo.

### `autorizar` — a autorização da organização (no terminal do dono)

**O que faz:** em duas rodadas, guarda no cofre do PC **uma** autorização, a da organização
"IKCOUS Lojas", sob a chave `org-ikcous-lojas`. Todo passo de toda loja usa essa autorização: cada
rodada renova o acesso uma vez e ele só existe na memória. `autorizar` não leva `--loja`.

1. Abra o pedido:

   ```powershell
   node scripts/frota/nova-loja.mjs autorizar --client-id <client id do OAuth App> --redirect "https://<endereço do app de gestão>/autorizado" --aplicar
   ```

   - **O que aparece:** `Cole o client_secret do OAuth App da IKCOUS e tecle Enter:`. Cole
     `<cole-aqui>` e tecle Enter. Depois aparece um link, o texto "Para o DONO, no navegador
     dele" com 3 passos, e a linha `[autorizar] SIM: autorização pendente da org guardada no cofre
     sob org-ikcous-lojas; o link está acima.`
2. Abra o link no Chrome. Vai aparecer "Authorize IKCOUS", com uma lista de organizações.
   **Marque só "IKCOUS Lojas"** (a tela pode abrir com outra marcada) e clique em **Authorize**.
   - **O que aparece:** uma página com um código e o botão **Copiar**.
3. Copie o código e, no PowerShell:

   ```powershell
   node scripts/frota/nova-loja.mjs autorizar --receber --aplicar
   ```

   - **O que aparece:** `Cole o código da autorização da org (ou o endereço inteiro) e tecle
     Enter:`. Cole e tecle Enter.

- **SIM:** `autorização da org recebida; o refresh está no cofre DPAPI sob org-ikcous-lojas (o
  acesso desta rodada vale até ... e nunca é gravado)`.
- **NÃO:**
  - `autorizar precisa de --client-id e --redirect`: faltou um dos dois.
  - `a org central não tem autorização aberta`: falta a rodada 1.
  - `autorizar é da org central inteira: não leva --loja`: tire o `--loja`.
  - Código recusado: venceu, foi usado duas vezes ou veio de um link antigo. Rode a rodada 1 de
    novo.
- **INCERTO:** não cole o mesmo código de novo (ele é de uso único). Rode a rodada 1 de novo.
- **Autorizou a organização errada?** O `criar-projeto` percebe: ele para com `a autorização tem de
  cobrir exatamente a organização ...` e nada é criado. Rode o `autorizar` de novo marcando só
  "IKCOUS Lojas".

> ⚠ NÃO VERIFICADO EM LOJA REAL: nenhuma rodada de `autorizar` foi feita com o OAuth App de
> produção e escrita. O que o ensaio mostra (e foi rodado) é só: `autorizar` sem `--aplicar` →
> `INCERTO: ENSAIO ... leria o client_secret pela entrada ...`; `autorizar --receber` sem rodada 1
> → `NÃO: ENSAIO ... a org central não tem autorização aberta`.

### O segredo dos workflows

O token que os workflows do GitHub usam (`SUPABASE_ACCESS_TOKEN_LOJAS`) e a prova de que ele só
enxerga a organização central: receita em
[org-central-supabase.md](org-central-supabase.md#o-token-dos-workflows-e-a-prova-do-escopo).
Nenhuma loja da organização entra no cadastro antes do `medir-token-da-org.yml` dar verde. O token
é gerado **só para a organização "IKCOUS Lojas"** (nunca um token pessoal da conta inteira), com as
permissões mínimas da receita. Está gravado desde 08/12/2026.

---

## Parte 1 — A tela da lojista

> Esta parte pode ser copiada e mandada para a lojista do jeito que está.
>
> **Dono: só mande a Parte A depois do [`criar-dona`](#passo-12--criar-dona-no-terminal-do-dono)**
> (a lojista não se cadastra: ela recebe o e-mail e a senha provisória pelo WhatsApp). Sobre o
> e-mail de confirmação, leia a [Limitação conhecida](#limitação-conhecida).

### Antes de tudo: de quem é a loja

1. **Você não precisa criar conta em nenhum serviço técnico.** A loja inteira é montada pela
   IKCOUS.
2. **A conta da dona é criada pela IKCOUS com o e-mail de quem é DONA do negócio**, a pessoa que
   recebe o dinheiro das vendas. Essa conta vira a dona da loja: só ela troca a conta do Mercado Pago e o
   Gmail da loja, e só ela dá ou tira o cargo de administrador.
3. **Funcionário que vira administrador** cuida de pedidos e produtos, mas **não** muda para onde
   vai o dinheiro.
4. **Trocar de dona** (venda da loja ou erro no cadastro) é um pedido **por escrito** à IKCOUS,
   **nunca** pelo painel. Quem pede é a **assinante do contrato**: a pessoa que contratou e paga a
   loja. A IKCOUS confirma o pedido pelo contato que **já estava cadastrado** antes dele.

### Parte A — entrar na loja com a senha provisória (quando a IKCOUS mandar a mensagem)

> ⚠ NÃO VERIFICADO EM LOJA REAL (ensaio B6/M1)

Você **não se cadastra e não confirma e-mail**: a IKCOUS já criou a sua conta e manda, pelo
WhatsApp, o seu e-mail e uma **senha provisória**.

1. Abra o endereço da sua loja, que a IKCOUS vai mandar.
2. Entre com **o e-mail e a senha provisória** da mensagem. Copie e cole a senha, sem espaço no
   começo nem no fim.
3. **Troque a senha agora:** **Perfil** (aba de baixo) > **Segurança e conta** > aba **Segurança**
   > **Nova senha** > **Atualizar Senha**. Escolha uma só sua.
4. Avise a IKCOUS: "troquei".

### Parte B — no painel (quando a IKCOUS avisar que você já é a administradora)

1. **Saia da loja e entre de novo.** Sem isso, o painel não aparece.
2. **Gmail da loja:** Painel > **Ajustes** > **Minha loja** > **E-mail da loja**. Siga o passo a
   passo da própria tela: um Gmail só da loja, verificação em duas etapas, senha de app, colar,
   **Salvar** e **Enviar e-mail de teste**. O e-mail de teste aparece em **Enviados**.
3. **Mercado Pago:** Painel > **Ajustes** > **Pagamentos** > **Mercado Pago** > **Avançado: chaves
   do Mercado Pago** > **Suas chaves**. Siga o guia da tela, **Salvar** e **Testar conexão**.
4. Avise a IKCOUS que terminou.

**Como saber que deu certo:** o e-mail de teste aparece em Enviados, e o teste do Mercado Pago diz
que a conexão está certa.

**Se aparecer diferente:** a frase "esta loja ainda não está preparada" ou "este recurso ainda não
está disponível" é do nosso lado, não do seu. Mande um print para a IKCOUS.

---

## Parte 2 — Os passos do agente, comando por comando

Tudo na pasta do repositório, numa janela de Windows PowerShell 5.1 aberta como em
[Abrir o terminal no lugar certo](#abrir-o-terminal-no-lugar-certo), no checkout da release
aprovada. Antes de cada passo, rode o ensaio (o mesmo comando sem `--aplicar`) e leia o que ele
diria. Todo passo leva `--loja <slug>`.

### Passo 1 — `endereco-livre` (e, mais tarde, `endereco`)

São dois comandos para o mesmo endereço, `<slug>.vercel.app`, em **momentos diferentes** (a ordem
está na [tabela do caminho inteiro](#o-caminho-inteiro-em-ordem)):

1. **`endereco-livre` (agora, antes de criar o projeto):** só **olha** se o endereço está livre
   (no cadastro e no nosso projeto da Vercel); **não reserva nada**. O projeto do banco custa por
   hora, e um nome que já é nosso tem de ser descoberto antes. Nome de **outra** conta da Vercel só
   aparece quando a reserva é pedida (passo 2 abaixo). O passo `dominio` (5) grava esse mesmo
   endereço na ficha da loja.
2. **`endereco` (depois do `login` e da caderneta):** a **reserva** de verdade, só com a loja já
   existindo **adormecida** na caderneta (ver [Como a loja nasce na
   caderneta](#como-a-loja-nasce-na-caderneta-em-preparo-nunca-ativa-decisão-de-02122026)).

#### `endereco-livre`

```powershell
node scripts/frota/nova-loja.mjs endereco-livre --loja <slug> --aplicar
```

- **O ensaio mostra:** `INCERTO: ENSAIO ... só leria pela CLI da Vercel (escopo
  gabriels-projects-5a19f6ee) se <slug>.vercel.app já está no projeto prj_...: nada é reservado.
  Já no projeto = NÃO (ocupado); fora dele = SIM.`
- **SIM:** `o endereço <slug>.vercel.app está livre no cadastro e no nosso projeto da Vercel; nada
  foi reservado.`
- **NÃO:** `o endereço ... está ocupado: já está no projeto da Vercel`, ou o endereço já é de outra
  loja no cadastro (`lojas.json`, `politica.json` ou `canais-de-backend.json`), ou a loja está
  aposentada: **escolha outro `<slug>`**. Também `esta rodada não tem a CLI da Vercel` e
  `politica.json não tem projetoVercel`: problema de instalação, nada foi feito. Pare e me chame.
- **INCERTO:** a leitura do projeto na Vercel falhou (a mensagem diz qual); nada foi reservado.
  Repetir é seguro: só lê.

#### `endereco` (a reserva, depois da caderneta)

**O que faz:** reserva `<slug>.vercel.app` no projeto da IKCOUS na Vercel (o de
`scripts/frota/politica.json`) pela CLI `vercel`, e só então confere que o endereço serve a loja em
preparo. Em tempos: **(a)** confere que a loja existe na caderneta, **adormecida** e com o `ref` do
projeto desta loja (senão NÃO, nada reservado); **(b)** lê se o endereço já está no projeto; se
não estiver, **grava o pedido no estado local** e reserva; **(c)** lê de novo para conferir;
**(d)** confere que o porteiro responde 503 "adormecida" com o `ref` desta loja e, se vier outra
resposta, **desfaz a reserva** (só a que esta rodada abriu).

A caderneta só o MCP da sessão lê: o comando real não a alcança. Rode o `estado-da-loja.mjs --ver
--loja <slug>` pelo MCP (ou o SELECT de conferência que o `cadastro-da-loja.mjs` imprime) e repita
com `--caderneta <estado>:<ref>`, o que ele mostrou. **Atenção:** rode o `cadastro-da-loja.mjs`
**sem** `--aplicar` até o `endereco` dar SIM (sem `--aplicar` só imprime o SQL); com `--aplicar` a
loja entra no `lojas.json` e o `endereco` recusa, porque o estado local ainda não prova que o
endereço é desta loja.

```powershell
node scripts/frota/nova-loja.mjs endereco --loja <slug> --caderneta adormecida:<ref> --aplicar
```

- **O ensaio mostra:** `INCERTO: ENSAIO ... leria a caderneta (a loja tem de estar ADORMECIDA lá,
  com o ref <ref>; nada é reservado sem isso) e só então leria pela CLI da Vercel ...; se não
  estiver, registraria o pedido no estado, reservaria o endereço e releria; depois confere que o
  porteiro responde 503 adormecida com o ref da loja, e DESFAZ a reserva se vier outra resposta.`
- **SIM:** `o endereço <slug>.vercel.app está reservado no projeto da Vercel (conferido por
  releitura). O porteiro respondeu 503 adormecida com o ref <ref> (a loja está em preparo, fora do
  portão).` Ou `... já está reservado no projeto da Vercel para esta loja; nada foi reservado de
  novo.` (rodou de novo).
- **NÃO:**
  - `rode criar-projeto --aplicar até dar SIM antes`, `a loja <slug> não está na caderneta
    (frota_lojas)`, `... com o ref X, e o estado local tem o ref Y: não é a mesma loja` ou `a
    caderneta mostra a loja <slug> ativa, e a loja nova tem de estar ADORMECIDA`: a caderneta ainda
    não está como a ordem exige. Nada foi reservado. Rode o SQL do `cadastro-da-loja.mjs` (pelo MCP)
    e repita.
  - `a loja <slug> está aposentada no lojas.json` ou `já existe no lojas.json e o estado local não
    prova que é esta mesma loja` ou `o endereço ... já é de outra loja (politica.json ou
    canais-de-backend.json)`: o nome é de outra loja. **Escolha outro `<slug>`** e comece de novo
    pelo `endereco-livre`. Nada foi enviado à Vercel.
  - `o endereço ... é de outro projeto ou de outra conta da Vercel (domain_already_in_use)`: idem,
    escolha outro nome. Nada ficou no projeto.
  - `a Vercel recusou reservar ... (HTTP 409)`: é o que a CLI 53 mostra no lugar do código quando
    o endereço é de outro projeto ou conta (ou o nome não é permitido, ou o projeto está em
    transferência). Escolha outro nome. Nada ficou no projeto.
  - `a Vercel recusou reservar ... (<código>)` ou `(HTTP <número>)`: a releitura confirma que nada
    ficou. Leve o código ou o número ao programador.
  - `o porteiro NÃO respondeu "loja adormecida" (503) com o ref desta loja ...` seguido de `A
    reserva de <slug>.vercel.app foi DESFEITA (a releitura confirma que o endereço saiu do
    projeto)`: o porteiro não confirmou a loja em preparo, e a reserva desta rodada foi tirada.
    Confira a caderneta e repita. Com `Esta loja já está ativa (o porteiro serve a página dela)`:
    não repita o `endereco` numa loja que já acordou.
  - `scripts/frota/politica.json não tem projetoVercel ...` ou `esta rodada não tem a CLI da
    Vercel`: problema de instalação, nada foi feito. Pare e me chame.
- **INCERTO:**
  - `... mas a Vercel ainda não o verificou (verified false)`: o endereço está no projeto, mas
    ainda não serve. Rode o mesmo comando de novo daqui a pouco.
  - `o endereço ... já está no projeto da Vercel, mas o estado local não tem o pedido de reserva
    desta loja`, ou `... esta máquina pediu a reserva dele, mas a reserva dela nunca voltou
    aceita`: **o comando não reaproveita endereço que não prova ser desta loja** (pode ser de loja
    apagada, ou de outra máquina que pediu junto). A mensagem diz o caminho: no painel da Vercel, o
    registro **Activity** do time mostra quem adicionou o endereço e quando. Se foi você, nesta
    loja, tire o endereço do projeto em **Settings > Domains** e rode o comando de novo (ele
    reserva de novo e confirma). Se não foi, escolha outro nome.
  - `... NÃO consegui provar que <slug>.vercel.app saiu do projeto`: o porteiro discordou, o
    comando tentou desfazer e não provou. Tire o endereço do projeto em **Settings > Domains**
    (com ele lá e a loja fora do portão, uma versão que rodar pode travar a frota) e repita.
  - `o porteiro NÃO respondeu ...` num endereço que **já estava** no projeto antes desta rodada:
    o comando **não o desfaz** (pode ser de loja que já acordou). Confira o estado da loja na
    caderneta e o painel da Vercel; só tire o endereço do projeto se a loja ainda estiver em preparo.
  - Qualquer outro INCERTO (`a CLI da Vercel não respondeu`, `a leitura do domínio falhou sem um
    código legível`, `a resposta da reserva ... não diz o que houve`, `não consegui ler a
    caderneta`): rode o mesmo comando de novo. É seguro: ele lê antes.

> ⚠ NÃO VERIFICADO EM LOJA REAL: nenhuma reserva foi feita na Vercel de verdade. Na CLI 53.4.0 só
> foi medida a leitura de um endereço que não está no projeto; os textos de recusa saem do código da
> CLI. Faltam medir: o que a CLI imprime num endereço de outra conta (ensaio M2 do plano), se
> a Vercel marca `<slug>.vercel.app` como verificado na hora (senão o primeiro resultado é
> INCERTO `verified false`) e o que o porteiro responde num endereço recém-reservado.

### Passo 2 — `criar-projeto`

**O que faz:**
1. Lê a organização central de `scripts/frota/org-central.json` (não precisa de `--org`).
2. Confere que a autorização cobre **exatamente** essa organização.
3. Procura um projeto chamado `ikcous-<slug>` (um pedido anterior pode ter criado e perdido a
   resposta). **Recusa** o projeto achado se o ref dele for da IKCOUS, da Savy, de qualquer loja do
   `lojas.json` ou de um canal de outra loja.
4. Se não achar, cria o projeto em `sa-east-1` (São Paulo). A senha do banco é gerada forte e
   guardada **só** no cofre, antes do pedido.
5. Espera o projeto ficar `ACTIVE_HEALTHY`, consultando de 10 em 10 segundos por até 5 minutos.

```powershell
node scripts/frota/nova-loja.mjs criar-projeto --loja <slug> --aplicar
```

- **O ensaio mostra:** `INCERTO: ENSAIO ... conferiria que a autorização cobre só a organização
  vtwznprwuptaquiysenb, procuraria o projeto ikcous-<slug> pelo nome e, se não houver, criaria em
  sa-east-1 ...`
- **SIM:** `projeto <ref> pronto (ACTIVE_HEALTHY) em sa-east-1`.
- **NÃO:**
  - `Acesso: a loja org-ikcous-lojas não tem refresh no cofre (rode abrir/receber)`: falta o
    `autorizar` (Parte 0). A frase manda rodar o comando antigo; o certo é o `autorizar`.
  - `a autorização tem de cobrir exatamente a organização ...`: rode o `autorizar` de novo,
    marcando só "IKCOUS Lojas".
  - `o projeto <ref> é de uma loja que já vende`, `é da loja ... do lojas.json` ou `é um canal de
    outra loja`: o nome `ikcous-<slug>` já é de outra loja. Escolha outro `<slug>`.
  - `o projeto <ref> não é da organização ...`: o projeto achado está em outra organização. Pare e
    leve ao dono.
  - `HTTP 402`: fatura atrasada na organização central. O dono confere Billing no painel.
  - `o Supabase recusou criar o projeto por causa do limite de projetos do plano`: a organização
    central deixou de ser Pro, ou a fatura dela está atrasada. Quem resolve é o dono, no painel da
    organização central (Billing); a lojista não tem conta no Supabase e não faz nada. Nenhum projeto
    foi criado. (Até 02/12/2026 esta mensagem falava de "2 projetos grátis ATIVOS" na conta da
    lojista: era o modelo antigo.)
  - `INIT_FAILED`, `REMOVED` e outros estados sem volta: o comando **não** apaga nem recria
    sozinho. É decisão do dono.
  - `há N projetos chamados ikcous-<slug>`: pare e leve ao dono. O comando não escolhe.
  - `org central ainda não criada`: o `slug` de `org-central.json` está `null` (hoje já está
    preenchido; só aparece se alguém o desfez).
- **INCERTO:**
  - `não ficou ACTIVE_HEALTHY em 5 min`: espere uns minutos e rode o mesmo comando. A retomada só
    confere o status, **não cria outro projeto**.
  - `O projeto PODE ter sido criado`: rode de novo. A retomada procura pelo nome antes de criar, e
    a senha no cofre é a mesma.

> ⚠ NÃO VERIFICADO EM LOJA REAL: nenhum projeto foi criado na organização "IKCOUS Lojas" por este
> comando. O tempo real até `ACTIVE_HEALTHY` e a resposta do Supabase à criação (campo `status`,
> limites do plano Pro) saem do primeiro uso.

### Passo 3 — `banco`

**O que faz:** instala o banco inteiro, uma migration por pedido. Cada migration vai junto com o
seu registro no ledger (a lista do que já foi aplicado), na mesma transação: ou os dois entram, ou
nenhum. Só diz SIM depois de reler o banco e conferir que a fila **inteira** está no ledger e a
instalação está marcada como concluída. Lê as migrations **do commit aprovado**, não da pasta.

```powershell
node scripts/frota/nova-loja.mjs banco --loja <slug> --aplicar
```

- **O ensaio mostra:** `INCERTO: ENSAIO ... a fila desta pasta tem N migrations; com --aplicar, só
  com o HEAD no topo do ramo da release ...` (sem `criar-projeto` SIM, ele diz `NÃO: ... rode
  criar-projeto até dar SIM antes`).
- **SIM:** `Conferido: as N migrations da fila estão no ledger e a instalação está marcada como
  concluída.`
- **NÃO:**
  - `rode criar-projeto --aplicar até dar SIM antes de banco`: falta o passo 2.
  - `RECUSADO: o HEAD local (...) não é o topo de origin/<branch> (...)`: o checkout não é o da
    release aprovada (outra branch, ou a release andou). Nada foi enviado ao banco e o estado não
    mudou. Faça checkout do SHA que a mensagem mostra e rode de novo. O `banco` lê as migrations
    **do commit**, não da pasta: um arquivo solto ou editado na pasta nunca vai para a loja.
  - `não consegui ler as migrations do commit aprovado ... pelo git`: o `git` não respondeu nesta
    pasta. Nada foi enviado. Rode `git status` na mesma janela; se der erro, pare e me chame.
  - `FALHOU em <arquivo> (código ...)`: o banco recusou aquela migration, e nada dela ficou
    gravado. Leve o arquivo e o código ao programador antes de rodar de novo.
  - `RECUSADO: ... loja já instalada` numa loja que **não** foi este comando que instalou (sem a
    marca de instalação): esse instalador não mexe em loja que já existe. Pare.
  - A mesma recusa numa loja que **já está no cadastro da frota** (`lojas.json`): as migrations
    novas dela vão pelo `aplicar-migrations.yml` (portão da release), nunca por aqui. Se o `banco`
    já tinha dado SIM, a mensagem termina com `O SIM do banco desta loja foi mantido`: os passos
    seguintes continuam liberados e nada foi gravado.
  - `o ledger registra ..., que não existe no repositório deste checkout`: o checkout está velho.
    Atualize o checkout e rode de novo. Se o `banco` já tinha dado SIM, ele continua SIM.
- **Rodou de novo depois de uma release nova?** Se esta loja foi instalada por este comando e
  ainda não está no cadastro da frota, o `banco --aplicar` aplica **só as migrations novas do
  fim** (cada uma com o registro no ledger, na mesma transação) e termina SIM. Não precisa fazer
  nada diferente.
- **INCERTO:** `ESTADO DESCONHECIDO ... a resposta não veio`: **rode o mesmo comando de novo**. Ele
  relê o ledger e continua do ponto certo. Erro 429: ver
  [as armadilhas](#a-instalação-do-banco-bate-no-limite-de-pedidos-por-minuto).

> ⚠ NÃO VERIFICADO EM LOJA REAL: o tempo total da instalação num banco vazio da organização
> central, e se o limite de pedidos por minuto aparece, só saem do primeiro uso.

### Passo 4 — `ficha`

**O que faz:** só leitura. Confere que a ficha da loja (`public.store_config`, linha `id = 1`)
existe e foi criada pela migration certa, e **gera, sem executar,** o texto do cadastro: a entrada de
`scripts/frota/lojas.json` e o **comando** do `cadastro-da-loja.mjs` (que é quem imprime o SQL da
caderneta da frota, `frota_lojas`, com a loja nascendo **em preparo**). A entrada já sai com o
segredo **da organização** (`SUPABASE_ACCESS_TOKEN_LOJAS`, o de `org-central.json`), nunca um
segredo por loja. **O `ficha` não imprime o `INSERT` da caderneta de propósito:** sozinho ele
deixaria a loja ativa (ver [Como a loja nasce na
caderneta](#como-a-loja-nasce-na-caderneta-em-preparo-nunca-ativa-decisão-de-02122026)). Precisa do
`banco` com SIM.

```powershell
node scripts/frota/nova-loja.mjs ficha --loja <slug> --aplicar
```

Use `--nome "<Apelido>"` se o apelido da loja não for o próprio `<slug>` (até 30 caracteres,
começando por letra).

- **SIM:** a saída traz a linha `node scripts/frota/cadastro-da-loja.mjs --loja <slug> --projeto
  <ref> --nome "<apelido>" --chave-publica sb_publishable_... --sha <sha da release no ar>` e a
  entrada de `lojas.json` (`NÃO GRAVADA`). **Guarde as duas** para o passo 7; o `--sha` é você quem
  completa, com a release que a produção serve agora.
- **NÃO:** `a ficha (public.store_config id = 1) não existe`: a migration `20261540000000` não
  rodou nesse banco. Pare. Não crie a linha à mão. Também `rode banco --aplicar até dar SIM antes
  da ficha`.
- **INCERTO:** `a ficha id = 1 existe, mas sem a marca da migration 20261540000000`, ou `não achei
  UMA chave publishable (sb_publishable_...)`: o comando do cadastro e a entrada não são gerados.
  Pare e leve ao programador.

### Passo 5 — `dominio`

**O que faz:** grava `<slug>.vercel.app` na ficha (`store_config.dominio_publico`). Sem ele, a
vitrine responde "Esta loja está em manutenção". Só grava se o domínio estiver **vazio** (nunca
sobrescreve) e relê depois. Precisa da `ficha` com SIM.

```powershell
node scripts/frota/nova-loja.mjs dominio --loja <slug> --aplicar
```

- **SIM:** `a ficha agora declara o domínio <slug>.vercel.app`, ou `a ficha já declara o domínio`
  (nada foi gravado).
- **NÃO:** `rode ficha --aplicar até dar SIM antes do dominio`. `a ficha já declara OUTRO
  domínio`: ele **não** sobrescreve. Leve ao programador. `SQLSTATE 42501`: a trava do banco não
  deixou. **Não** grave pelo SQL Editor.
- **INCERTO:** rode o mesmo comando de novo: ele lê antes e não escreve duas vezes.

### Passo 6 — `segredos`

**O que faz:** grava os segredos da loja (a chave que cifra as credenciais do Mercado Pago e do
Gmail, o segredo da reconciliação de pagamentos nas functions e no Vault, e o par de chaves das
notificações), pelo `scripts/frota/segredos-da-loja.mjs`, com a autorização da organização. Nunca
substitui o que já existe e nunca imprime valor. **Não** cria as chaves do Mercado Pago: elas ficam
vazias até a lojista ligar o Mercado Pago no painel (Parte B). Precisa do `banco` com SIM.

```powershell
node scripts/frota/nova-loja.mjs segredos --loja <slug> --aplicar
```

- **SIM:** a última linha traz `conferência: todos os nomes existem (functions, Vault e
  store_config).`
- **NÃO:**
  - `rode banco --aplicar até dar SIM antes dos segredos`: falta o passo 3.
  - `conferência: falta ...`: algum nome não existe depois de gravar. Leia as linhas acima dela.
  - `ATENÇÃO: os secrets ... foram gravados nesta rodada e a parte do banco não`: o script **não
    completa nem substitui**. Numa loja nova (sem venda), o conserto é decisão humana: apagar
    esses secrets no painel do projeto (Edge Functions > Secrets) e rodar de novo.
- **INCERTO:** rode `conferir --aplicar` (só lê) e depois `segredos --aplicar` de novo: ele grava
  só o que falta.

### Passo 7 — `cadastro` — aguardando

O comando responde NÃO de propósito, sem tocar a rede, com a frase: `o passo cadastro ainda não está
ligado neste comando: faça pelo scripts/frota/cadastro-da-loja.mjs, na ordem do roteiro
(docs/runbooks/ligar-loja-nova.md, passo 7): primeiro o SQL da caderneta, com a loja nascendo EM
PREPARO (nunca ativa); depois o endereco; e só então o script com --aplicar, num PR com revisão.
Nada foi feito.`

O que o código mostra do que falta:
- **A9 (o segredo da organização no cadastro): já está feito.** O `ficha` e o
  `cadastro-da-loja.mjs` já dão à loja nova o segredo da organização (`SUPABASE_ACCESS_TOKEN_LOJAS`).
- **A10 (o endereço de reserva no canal): já é automático.** O gerador
  `scripts/frota/cadastro-da-loja.mjs` escreve, junto com o resto do cadastro, o `enderecoDeReserva`
  do canal da loja nova e o mesmo endereço na lista `enderecosDeReserva` de
  `scripts/frota/politica.json`. O endereço é sempre `<slug>.vercel.app` (o mesmo que o `endereco`
  reserva), mesmo que a loja tenha outro `--dominio` público. Antes disso o PR do cadastro saía
  **vermelho** no check "Testes (Deno — edge + unit)" (`tests/frota_reserva_test.ts`) até alguém
  editar os dois arquivos à mão: **não edite mais**. Rodar de novo não duplica nada, e o gerador
  recusa (sem gravar) um endereço que já é de outra loja.
- **A12 (ligar o passo no comando): ainda não.** O comando guarda o nome `cadastro` e recusa.

Existe um script avulso, `scripts/frota/cadastro-da-loja.mjs`, que grava a entrada no `lojas.json`,
nos workflows, no `canais-de-backend.json` e na `politica.json`, e **imprime** o SQL da caderneta.
**Na ordem de 02/12/2026 é por ele que o cadastro se faz**, nesta sequência: **(1)** o SQL da
caderneta, pelo MCP, com a loja nascendo em preparo (seção abaixo); **(2)** o `endereco`; **(3)**
só então o script com `--aplicar`, num PR com revisão Opus. **Nunca** grave o cadastro (`--aplicar`)
com a loja **ativa** na caderneta: uma loja ativa que ainda não está pronta trava a publicação das
outras lojas. O passo `cadastro` do `nova-loja` não foi ligado e continua respondendo NÃO, com a
frase acima (que já descreve esta ordem de 02/12: a loja nasce em preparo, fora do portão).
**Não cadastre à mão** pelo roteiro de [producao-unica-fonte.md](producao-unica-fonte.md): ele manda
gravar um segredo por loja no GitHub, e no modelo central o segredo é um só, o da organização.

#### Como a loja nasce na caderneta: EM PREPARO, nunca ativa (decisão de 02/12/2026)

O SQL da caderneta que o `cadastro-da-loja.mjs` imprime faz a loja **nascer adormecida**, com o
motivo "loja nova em preparo". É uma transação só: `BEGIN`, o `INSERT` (como ativa, porque o
banco recusa loja que já nasce adormecida), a porta `frota_mudar_estado` de ativa para adormecida, e
`COMMIT`. Rode **o script inteiro numa chamada**, do `BEGIN` ao `COMMIT`. Adormecida, a loja conta
como vista pelo portão de publicação e **não trava a atualização das outras lojas** enquanto o
banco, as functions e a lojista não ficam prontos.

- **Precisa do `--sha`:** a release que a produção serve agora (`codeSha` do `version.json`), 40
  letras e números minúsculos. Ela vira a base para acordar a loja. Sem `--sha` (ou sem
  `--chave-publica`) o comando imprime "PENDENTE" e **nenhum SQL**: nunca sai só o `INSERT`, que
  deixaria a loja ativa. No lote, um `--sha` só vale para todas.
- **Repetir não faz mal:** o `INSERT` não tem `ON CONFLICT` de propósito. Rodar o script de uma loja
  que já existe dá o erro `23505` e **nada muda** (a loja que já estava no ar não é posta para
  dormir). Nesse caso pare e confira com a consulta que o comando imprime.
- **A única saída de "em preparo" é `estado-da-loja.mjs --acordar`**, que confere a prontidão da loja
  contra a release no ar. Este comando nunca ativa uma loja.
- **O passo 4 (`ficha`) não imprime o SQL da caderneta:** ele só aponta para este comando. Um
  `INSERT` solto deixaria a loja ativa e travaria o portão até ela ficar pronta. O único SQL que se
  roda é o do `cadastro-da-loja.mjs`, inteiro.

#### Cadastrar várias lojas num PR só

> **NÃO VERIFICADO EM LOJA REAL.** Testado só em cópia da árvore, com lojas inventadas
> (`tests/frota_cadastro_em_lote_test.ts`). Um PR por loja custa ~100 min de CI cada e conflita nos
> mesmos arquivos; com dezenas de lojas entrando, o lote junta tudo num diff só.

1. **Monte o arquivo** (fora do repositório, por exemplo em `$env:TEMP\lote.json`): uma lista de
   até **50** lojas, uma por objeto, com os mesmos dados do comando de uma loja só. `dominio`,
   `chavePublica` e `ensaio` são opcionais; **nunca** ponha token, senha nem chave secreta (o comando recusa).

   ```json
   [
     { "loja": "loja-da-ana", "projeto": "<ref de 20 letras>", "nome": "Loja da Ana" },
     { "loja": "loja-da-bia", "projeto": "<ref de 20 letras>", "nome": "Loja da Bia",
       "dominio": "https://bia.exemplo.com.br", "chavePublica": "sb_publishable_..." }
   ]
   ```

2. **Ensaio primeiro** (não grava nada; mostra o diff dos arquivos e o SQL da caderneta de TODAS):

   ```powershell
   node scripts/frota/cadastro-da-loja.mjs --lote "$env:TEMP\lote.json" --sha <40 letras e números da release no ar>
   ```

3. **Leia e só então grave**, com o mesmo comando mais `--aplicar`. Os arquivos são gravados uma vez
   cada, na mesma ordem do comando de uma loja só, e o resultado é igual ao de rodar uma loja de
   cada vez. Rodar o mesmo lote de novo não muda nada; se parar no meio, rodar de novo **o mesmo
   arquivo de lote** completa. Não complete loja a loja: com o lote parado no meio, o modo de uma
   loja só recusa por "fora de sincronia".
4. **Um PR só** (revisão Opus, como no comando de uma loja só). O SQL da caderneta de cada loja
   continua sendo rodado pela sessão, depois: **um script por loja** (cada um com o seu
   `BEGIN`/`COMMIT`; N lojas = N transações), todas nascem em preparo, e uma que já existe falha
   sozinha com `23505` sem desfazer as outras.

**Recusa total.** Se **uma** entrada estiver errada (formato, slug ou ref repetido, domínio
repetido, ref do banco da IKCOUS ou da Savy, loja já cadastrada com outros dados, workflows fora de
sincronia, campo desconhecido ou com cara de segredo), o comando recusa o lote **inteiro**, grava
**nada** e lista **todos** os motivos, por entrada. Conserte o arquivo e rode de novo; as lojas boas
não entram sozinhas. Arquivo vazio, com mais de 50 lojas ou que não é uma lista dá "uso errado" (sai
com 2). Loja já cadastrada igualzinha é só pulada.

**Como desfazer:** o cadastro é só texto no repositório; reverta o commit do PR (`git revert`).
Isto não desfaz o que já foi feito fora do repositório (projeto no Supabase, domínio, linha da
caderneta).

### Passo 8 — `functions`

**O que faz:** publica uma por uma as functions do canal da loja, cada uma com o `verify_jwt` do
`supabase/config.toml`, e confere cada uma antes da próxima. Só pula a que já está no ar com o
`verify_jwt` certo **e o mesmo código** do commit (comparado do mesmo jeito que o portão da
release compara: baixa o código no ar pelo CLI do Supabase). A que tem código diferente (uma
release nova mudou) é publicada de novo, e só conta quando a versão no ar sobe. O download tenta
primeiro com a autorização da organização (a mesma do resto do comando) e, se ela não servir, com
o login do CLI `supabase` deste PC. Se os dois falharem, a function é publicada de novo do mesmo
jeito, e a saída diz a causa provável e o que fazer (`supabase --version` tem de responder;
`supabase projects list` tem de mostrar o projeto; se não mostrar, `supabase login` com uma conta
da organização — quem digita é o dono, na tela dele). Só publica com o checkout **exatamente** no
topo da branch da release.

```powershell
node scripts/frota/nova-loja.mjs functions --loja <slug> --aplicar
```

**Na prática espera o passo 7:** a loja tem de estar em `scripts/frota/lojas.json` e o canal dela
em `scripts/frota/canais-de-backend.json` **no commit aprovado** (o topo da branch da release no
GitHub). O comando lê esses dois arquivos **do commit**, não da pasta: cadastro só na sua pasta não
vale, e o cadastro só aparece lá depois de entrar na release (e aí o topo muda: refaça o checkout).
Sem isso, ele responde `[functions] NÃO: fontes recusadas, nada publicado (RECUSADO: ...)`, e o
motivo entre parênteses é `a loja <slug> não está em scripts/frota/lojas.json` ou `<ref> não tem
canal em scripts/frota/canais-de-backend.json (o cadastro da loja vem antes)`. Nada é enviado ao
Supabase.

- **SIM:** `[functions] SIM: ...`, com todas as functions no ar, ACTIVE e com o `verify_jwt`
  certo (a saída lista uma por uma antes).
- **NÃO:** as `RECUSADO` acima, ou `RECUSADO: o HEAD local ... não é o topo de origin/...`
  (checkout errado).
- **INCERTO:** uma publicação pode ter acontecido sem confirmação: rode `conferir --aplicar` (só
  lê) antes de repetir. Repetir é seguro: as que já estão certas são puladas.

> ⚠ NÃO VERIFICADO EM LOJA REAL: nenhuma function foi publicada numa loja da organização central
> por este comando, e o download do código no ar com a autorização da organização (e não só com o
> login do CLI) ainda não foi medido.

### Passo 9 — `login`

**O que faz:** acerta os endereços do login (`site_url` e a lista de endereços de volta, no
domínio `<slug>.vercel.app`) e prepara o gancho de e-mail **desligado**, com o segredo
`SEND_EMAIL_HOOK_SECRET` gravado nas duas pontas (nas functions e no Auth). Ligado antes do Gmail,
todo e-mail de login falharia. **Não** mexe em SMTP e **não** liga o login com o Google. Precisa do
`criar-projeto` com SIM. É onde nasce a [Limitação conhecida](#limitação-conhecida).

```powershell
node scripts/frota/nova-loja.mjs login --loja <slug> --aplicar
```

- **SIM:** `o login da loja nova está configurado`. Rodar de novo com o gancho já pronto dá SIM sem
  mexer.
- **NÃO:** `FALTA ...` (a linha diz o que falta). Gancho já ligado, ou segredo ou endereço de gancho
  já existente sem as duas pontas, é "meia configuração": o comando **não grava nada** e deixa a
  decisão para uma pessoa. Leve ao programador.
- **INCERTO:** rode `conferir --aplicar` (só lê) e veja o item login antes de repetir.

### Passos 10 e 11 — `marca` e `chave-do-plano` — aguardando

O comando responde NÃO de propósito, sem tocar a rede.
- `marca` (A13): `pendente: a marca (scripts/identidade-bootstrap.mjs) exige a chave de serviço da
  loja, que a IKCOUS não tem numa loja só-OAuth; e a loja só entra na frota depois do cadastro ...`
- `chave-do-plano` (A14): `pendente: a chave do plano vai pelo instalar-chave-da-loja.yml, que só
  usa o segredo fixo do repositório e não alcança loja só-OAuth; aguarda a decisão da release para
  loja OAuth ...`

A marca já não pede a chave colada à mão: é o script avulso `marca-da-base.mjs`
([a marca](#a-marca-passo-8)), e a frase de pendência acima é anterior a ele.

Sem a marca, a vitrine mostra "Esta loja está em manutenção" e a lojista não consegue entrar com a
senha provisória (Parte A). **O caminho à mão dos dois** está em
[Entrega da loja nº 1](#entrega-da-loja-nº-1-caminho-manual).

### Passo 12 — `criar-dona` (no terminal do dono)

> ⚠ NÃO VERIFICADO EM LOJA REAL (ensaio B6/M1): o ensaio M1 mede se a autorização da organização
> consegue ler a chave de serviço da loja (escopo `secrets:read`). Sem isso o comando responde NÃO
> antes de criar qualquer coisa.

**O que faz:** cria a conta da dona **já confirmada**, com uma **senha provisória** forte, porque o
e-mail de confirmação não chega a ela. O e-mail dela é digitado **duas vezes** (diferente = NÃO).
Se já existe conta com esse e-mail na loja, **para sem alterar nada** (nem senha, nem confirmação).

```powershell
node scripts/frota/nova-loja.mjs criar-dona --loja <slug> --aplicar
```

- **Rode direto no terminal**, sem `|`, `>` nem `2>`: a senha aparece **uma vez só, na tela**, e se a
  saída está redirecionada o comando recusa antes de criar.
- **O que aparece:** duas perguntas de e-mail (digite uma linha de cada vez; não cole as duas
  juntas). Depois, **duas mensagens prontas**. A primeira: `Sua loja foi criada.` /
  `Endereço da loja: https://<slug>.vercel.app` / `E-mail: <e-mail>` / `A senha provisória vai na
  próxima mensagem. Entre com ela e troque em Perfil > Segurança e conta > aba Segurança > Nova
  senha > Atualizar Senha. Depois a IKCOUS avisa quando o painel da loja estiver liberado para
  você.` A segunda é **só a senha**, para a lojista copiar sem erro. O texto não diz "pronta" de propósito, e também não promete painel ao entrar: até o passo
  `primeira-admin` ela é cliente comum e não vê painel nenhum (a faixa "Sua loja ainda não aceita
  pedidos" só existe na tela de administradora). Copie e mande pelo WhatsApp, uma de cada vez,
  **por conversa direta com a lojista**. A senha não é gravada em lugar nenhum e não aparece de novo.
- **Ordem: só mande a mensagem "Sua loja foi criada" DEPOIS de a marca da loja estar resolvida**
  (passo 10; sem ela o porteiro mostra "Esta loja está em manutenção"). O `criar-dona` **não
  confere a marca**: hoje só esta ordem segura isso. Pode criar a conta antes, mas guarde o texto
  para depois.
- **Loja vinda de uma base em branco, entregue à mão: tire da manutenção antes de mandar a
  mensagem.** A base nasce com `store_config.manutencao = true` e, nesse estado, só a entrada de
  administrador abre: a lojista não chega à tela de trocar a senha, porque até o `primeira-admin`
  ela é cliente comum.
- **SIM:** a conta já está confirmada. **Antes** de `primeira-admin`, faça a conferência da troca de
  senha (começo do passo 13).
- **NÃO, "já existe conta":** nada foi alterado. Se é a conta da dona, faça a conferência da troca de senha e siga para
  `primeira-admin`; se a senha provisória se perdeu antes de ser mandada, apague a conta em
  **Authentication > Users** no painel do Supabase da loja (organização IKCOUS Lojas) e rode
  `criar-dona` de novo.
- **INCERTO:** o comando diz se a conta pode ter sido criada **sem** senha mostrada. Apague a conta no
  mesmo lugar e rode de novo.

### Passo 13 — `primeira-admin` (no terminal do dono)

Vem **depois** do `criar-dona` (a conta da dona já está confirmada). Precisa do `banco` com SIM.

**Antes de rodar: confira que a lojista trocou a senha provisória.** A senha provisória passou pelo
WhatsApp; quem vira administradora tem de ter uma senha só dela. Receita:

1. No WhatsApp, pergunte à lojista: "Você entrou na loja e trocou a senha provisória por uma só sua?
   (Perfil > Segurança e conta > aba Segurança > Nova senha > Atualizar Senha)".
2. Espere ela responder, com as palavras dela, que trocou. Só o aviso "entrei" **não** basta: entrar
   com a senha provisória não é trocar.
3. Se ela não trocou ou não sabe: **não rode** `primeira-admin`. Mande de novo os passos da Parte A
   e espere a resposta.
4. Só com o "troquei" dela, rode o comando abaixo.

> ⚠ **Pendência conhecida: hoje isso depende da palavra da lojista; ninguém confere.** A conta é
> criada pelo `criar-dona` sem nenhuma marca de senha provisória, e nem o app nem um comando sabem
> se a senha ainda é a mandada pelo WhatsApp. Este runbook não descreve nenhuma tela nem comando que
> prove a troca, então nenhum é indicado aqui.

**O que faz:** transforma a conta dela na **primeira** administradora. Só age se existe exatamente
1 conta com esse e-mail, o e-mail está confirmado e a loja tem 0 administradoras. Tudo numa
transação só. Se a mesma pessoa já é a administradora única, diz SIM sem gravar.

```powershell
node scripts/frota/nova-loja.mjs primeira-admin --loja <slug> --aplicar
```

- **O que aparece:** `Digite o e-mail da administradora (o mesmo com que ela se cadastrou NA LOJA)
  e tecle Enter:`. Com o `criar-dona`, é o e-mail que você digitou lá (a frase do comando ainda
  fala em "cadastrou"). Digite o e-mail e tecle Enter. O e-mail vai só ao
  banco da loja: nunca ao estado, à saída nem à mensagem.
- **SIM:** `ela agora é a administradora da loja ...`. Diga à lojista para **sair e entrar de
  novo**.
- **NÃO:** a mensagem diz qual:
  - `nenhuma conta com esse e-mail nesta loja`: o e-mail digitado não é o do `criar-dona`; confira
    com a lojista e rode de novo.
  - `ela ainda não confirmou o e-mail` (a frase manda a lojista abrir "o link de confirmação"):
    não deveria acontecer com conta criada pelo `criar-dona` (ela nasce confirmada); se aparecer,
    pare e avise o programador, e **não** mande a lojista procurar um link que não existe.
  - `a loja já tem outra administradora`: pare e leve ao dono.
  - `mais de uma conta com esse e-mail`, `conta sem perfil` ou `cargo inesperado`: pare e avise o
    programador.

### Passo 14 — `definir-dono`

**A regra, decidida pelo sócio:** a **única** administradora da loja vira a dona, lida do banco,
**sem pedir e-mail**. Com um dono diferente já cadastrado, ou com 0 ou 2 ou mais administradoras,
o passo dá **NÃO** e não escolhe ninguém. Também dá NÃO se o e-mail dela não está confirmado ou se
a conta está banida ou apagada no Auth. Só roda em loja aberta pelo `nova-loja.mjs` (com
`criar-projeto` e `banco` SIM), nunca na IKCOUS nem na Savy.

```powershell
node scripts/frota/nova-loja.mjs definir-dono --loja <slug> --aplicar
```

- **SIM:** `a administradora única agora é a dona da loja ...` (ou `já era a dona; nada foi
  gravado`). Quem estava com o painel aberto recarrega a página (F5).
- **NÃO:** `a loja não tem administradora: rode primeira-admin --aplicar antes`, `a loja tem 2 ou
  mais administradoras ...`, `a administradora ainda não confirmou o e-mail ...`. A mensagem diz o
  que fazer.

### Passo 16 — Ligar o gancho de e-mail e subir o limite — `ligar-email`

**Depois que a lojista ligou o Gmail** (Parte B), o gancho de e-mail se liga **neste PC**, com a
autorização da organização (a do `autorizar`). Primeiro o ensaio (não vai à rede), depois de
verdade:

```powershell
node scripts/frota/nova-loja.mjs ligar-email --loja <slug>
node scripts/frota/nova-loja.mjs ligar-email --loja <slug> --aplicar
```

- **O que ele confere antes** (as mesmas conferências do workflow): a `auth-send-email` no ar
  `ACTIVE` e com `verify_jwt = false` (passo 8), o gancho preparado para este projeto, com o segredo
  nas duas pontas (passo 9), e o Gmail da loja cadastrado no painel (Parte B). Faltando qualquer uma,
  responde **NÃO**, nada muda, e a linha `FALTA` diz qual é.
- **O que ele grava:** liga o gancho e sobe o limite para 30 e-mails por hora (um limite maior nunca
  é baixado). Não precisa rodar o `login` de novo.
- **SIM** só depois de reler: gancho ligado, endereço do gancho continuando o desta loja e o resto da
  configuração do login igual. **INCERTO:** rode o mesmo comando de novo (ele relê antes e só grava o
  que falta).
- Depois, `conferir --aplicar`: o item `e-mail de confirmação` tem de estar `[SIM]`.
- Ele **recusa a IKCOUS e a Savy**: nelas o gancho é do workflow.

**Para desfazer** (não há subcomando que desligue): no painel do Supabase, no projeto
`ikcous-<slug>`, em Authentication > Hooks, desligue o gancho "Send Email".

**Alternativa, só para quem tem um token com escrita em Auth config e Project settings:** o workflow
`ativar-email-do-login.yml`. O `SUPABASE_ACCESS_TOKEN_LOJAS` **não tem e não vai ter** essa escrita:
Project settings com escrita permite apagar e pausar qualquer loja da organização. Com um token que
tenha, meça com `acao=medir` e depois ligue com `acao=ativar` (o SHA é o do topo da branch da
release), rode `login --aplicar` de novo (o limite de 30) e, para desfazer, `acao=desativar`:

```powershell
gh workflow run ativar-email-do-login.yml --repo BielWeed/ikcous-marketplace --ref claude/app-major-upgrade-wmc8x2 -f projeto=<slug> -f acao=medir -f expected_sha=<SHA completo do topo>
```

> ⚠ NÃO VERIFICADO EM LOJA REAL: nada disto foi medido numa loja da organização central (B6): nem se
> a autorização da organização consegue ligar o gancho, nem o nome das telas do painel, nem o prazo
> de 5 segundos do gancho com partida fria. Que o e-mail **chega** só se prova com um cadastro de
> teste.

### Passo 17 — `conferir`

Só leitura: a lista do que torna a loja pronta para vender, item por item. **Precisa do
`--aplicar`**: sem ele, só lista o que leria.

```powershell
node scripts/frota/nova-loja.mjs conferir --loja <slug> --aplicar
```

- **Os itens, nesta ordem:** `projeto`, `banco`, `ficha`, `dominio`, `segredos`, `reconciliação`,
  `functions`, `login`, `e-mail de confirmação`, `mercado pago`, `admin`, `definir-dono`, os dois
  do estado da loja na caderneta (`portão` e `depois-de-acordar`, ver o último item desta lista) e,
  no fim, os três pendentes `cadastro`, `marca` e `chave-do-plano`.
- Cada linha começa com `[SIM]`, `[NÃO]`, `[INCERTO]` ou `[ATENÇÃO]`. **`[ATENÇÃO]`** é o que
  depende da lojista (ou o que o comando não consegue ler sozinho): não é defeito da instalação,
  mas a loja **não** está pronta para vender enquanto ele existir.
- **`cadastro`, `marca` e `chave-do-plano` aparecem sempre como `[NÃO]`** (`pendente: passo ...
  ainda não ligado`), porque os passos 7, 10 e 11 ainda não existem. **Por isso, hoje, o veredito
  final do `conferir` é NÃO (código 1), mesmo com todo o resto SIM, e a frase `a loja está pronta
  para vender` não aparece.** Isso é esperado enquanto esses três passos estiverem aguardando.
- **`reconciliação`:** SIM só quando o cron (que roda de 10 em 10 minutos) já rodou e sem falha.
  Logo depois dos `segredos` e do `functions`, `NÃO ... ainda não rodou` é normal: rode de novo
  daqui a 10 minutos.
- **`e-mail de confirmação`:** SIM só com o gancho de e-mail ligado **e** o Gmail da loja
  cadastrado. ATENÇÃO enquanto a lojista não cadastra o Gmail (Parte B). NÃO se o gancho está
  ligado sem o Gmail (todo e-mail falha) ou se o Gmail existe e o gancho continua desligado
  (passo 16).
- **`mercado pago`:** sempre ATENÇÃO, "a conferir pela lojista no painel": o comando não lê se o
  Mercado Pago está ligado. Confira com a lojista antes de dizer que a loja vende.
- **`banco`** com a instalação concluída e migrations novas faltando diz qual é o caminho: `banco
  --aplicar` (loja ainda fora do cadastro) ou o `aplicar-migrations.yml` (loja do cadastro).
- **`functions`** só dá SIM com o código no ar igual ao do commit; INCERTO se o download do código
  falhou, e aí o item já diz a causa provável e o que fazer (o mesmo roteiro do passo 8).
- A frase `a loja está pronta para vender` só aparece com **todos** os itens SIM.
- **`portão`** mostra o estado real da loja na caderneta: **em preparo** (adormecida, ainda fora do
  portão: NÃO) ou **no portão** (ativa: SIM). **`depois-de-acordar`** só dá SIM com a loja ativa e o
  `estado-da-loja.mjs --depois-de-acordar` registrado como SIM; esse comando só sai com código 0 e não
  deixa registro que o `conferir` leia, então hoje fica INCERTO: confira que ele saiu OK. Ele não
  substitui o item `functions`: "pronta" exige os dois. Sem o leitor da caderneta (a linha de comando
  real), o `portão` fica INCERTO; `--caderneta <estado>:<ref>` mostra o que o SELECT mostrou.

### Passo 18 — ligar a loja nova no app de gestão (manual, no fim)

Depois que a loja está pronta, o dono liga a loja nova no **app de gestão**: na área "Lojas" (o
roteiro de [assinatura-da-loja.md](assinatura-da-loja.md) cita essa mesma área para gerar a chave
da loja), a opção de ligar uma loja nova. **Hoje isso é manual: não há comando neste roteiro que
faça isso, e o `conferir` não olha.**

**Se for esquecido, ninguém acusa:** a loja fica sem o vigia da gestão e sem o cartão de assinatura.
O app de gestão é de **outro repositório**, e o que está escrito acima sobre o esquecimento não foi
verificado aqui.

> ⚠ NÃO VERIFICADO: o nome exato do botão não está escrito em lugar nenhum deste repositório (o
> pedido interno falava em "Lojas > Ligar nova loja"). Só a área "Lojas" está citada, em
> `assinatura-da-loja.md`. Confira o nome na tela do app de gestão antes de mandar alguém clicar.

### Passo 19 — ligar a pausa de vendas — AGUARDA OK DO DONO

**Não ligue sem o OK do dono.** Ligar é mudar dado no banco da loja em produção e passa a recusar
pedido de cliente. Nenhum comando nem ferramenta deste repositório faz isso, e a loja nasce com a
pausa **desligada**: sem este passo, a loja suspensa ou cancelada continua vendendo.

- **A peça:** `pausa_de_vendas.vale_pela_assinatura = true`, na linha `id = 1` do banco da loja. A
  tabela vem da `20261600000000` e nasce vazia; só o dono do banco grava. Quem faz a loja
  `cancelada` parar de receber pedido novo é a migration
  [`20261661000000`](../../supabase/migrations/20261661000000_a_loja_que_saiu_pausa_o_pedido_novo.sql).
- **Antes:** a chave do plano instalada (passo 15 da fila manual): sem ela a pausa não vale.
- **Conferência da peça:**
  [`217a`](../../scripts/publicacao/consultas/217a-conferir-a-loja-que-saiu-pausa-o-pedido-novo-aplicado.sql),
  as 5 linhas com `ok = true`. Ela lê só o catálogo: prova que a peça está no banco, **não** que a
  pausa está ligada.
- **Ligada ou não** (só leitura, no banco da loja):
  `select vale_pela_assinatura from public.pausa_de_vendas where id = 1;`. Nenhuma linha ou
  `false`: desligada.
- **Nunca** na IKCOUS nem na Savy.
- O que a pausa recusa e como a loja volta a vender:
  [estado de vida da loja](estado-de-vida-da-loja.md#loja-que-saiu-o-contrato-terminou-sem-continuar-28112026).

### Trocar a dona — `trocar-dono` (raro; só com o pedido escrito)

**Quando:** a loja foi vendida, a dona cadastrada saiu do negócio, ou o cadastro saiu com a pessoa
errada. A troca muda para quem vai o dinheiro: as chaves do Mercado Pago e do Gmail passam a ser da
nova dona. Por isso ela **nunca** sai de uma mensagem solta.

**Antes do comando, o procedimento (decisão do sócio, 26/11/2026):**

1. **Quem pode pedir é a assinante do contrato:** a pessoa cadastrada na gestão, a que paga a
   loja. Não é "quem tem o e-mail de administradora". Quando não é a mesma pessoa (a funcionária
   que saiu, a loja vendida), vale a assinante.
2. **O pedido é por escrito** e diz qual é a loja e o e-mail com que a nova dona entra **na loja**.
3. **A confirmação vai sempre por um contato que já estava cadastrado antes do pedido:** o
   WhatsApp da gestão ou o e-mail da administradora. **Nunca** por um telefone ou e-mail que veio
   no próprio pedido.
4. **Se a dona de hoje (a cadastrada na loja) não for a assinante,** avise a dona de hoje pelo
   contato cadastrado. Ela tem **48 horas** para contestar. Se ela contestar, pare e leve ao dono.
5. **A nova dona já tem de ser administradora da loja**, com o e-mail confirmado. Quem dá o cargo
   é a dona de hoje, no painel. Se a dona de hoje não der, pare e leve ao dono.
6. **Guarde o pedido escrito e a confirmação.** O banco não registra a troca em lugar nenhum: o
   `cargo_log` só registra mudança de cargo feita pelo painel.

**O comando, no terminal do dono.** Precisa de `criar-projeto` e `banco` com SIM no andamento do PC
(ou da prova do banco descrita em "E se o andamento sumir", no começo deste roteiro), e nunca roda na IKCOUS nem
na Savy. Primeiro o ensaio:

```powershell
node scripts/frota/nova-loja.mjs trocar-dono --loja <slug>
```

- **Vai aparecer:** uma linha `[trocar-dono] INCERTO: ENSAIO ...` dizendo o que faria. Nada é
  pedido nem gravado.

Depois, de verdade:

```powershell
node scripts/frota/nova-loja.mjs trocar-dono --loja <slug> --aplicar
```

Ele pede três coisas, uma de cada vez. Em cada uma, digite e tecle Enter:

1. **O e-mail da NOVA dona**, o mesmo com que ela entra na loja. O comando confere no banco que a
   troca é possível. Se não for, ele para aqui com `NÃO` e o motivo (inclusive se a conta nova
   estiver banida ou apagada no Auth).
2. **Confirmação 1 de 2: o nome da loja**, igual ao que está no `--loja`.
3. **Confirmação 2 de 2: as 2 primeiras letras do e-mail da dona de HOJE.** O comando confere essas
   letras no banco sem ler o e-mail dela.

Se o nome ou as letras estiverem errados, o comando diz `NÃO` e **não escreve nada**.

**Deu certo se** a última linha for `[trocar-dono] SIM:` seguida de "agora é a dona da loja". O
e-mail aparece cortado (2 letras, `•••` e o domínio). A dona antiga continua administradora até a
nova tirar o cargo dela. Quem estava com o painel aberto recarrega a página (F5).

**Se aparecer diferente:**

- **`NÃO` com uma frase de motivo:** nada foi trocado. A frase diz o que falta.
- **`INCERTO`:** não repita no escuro. Rode `conferir --aplicar` (só lê) e leve o resultado ao
  programador. Repetir o `trocar-dono` é seguro: se a nova já for a dona, ele diz `SIM` sem gravar.

---

## Parte 3 — Armadilhas

### A confirmação do e-mail da lojista não chega

Está descrita, com o que fazer, na seção [Limitação conhecida](#limitação-conhecida), no começo
deste roteiro. **Para a dona ela está resolvida pelo
[`criar-dona`](#passo-12--criar-dona-no-terminal-do-dono):** a conta nasce confirmada, com senha
provisória. Para os **clientes** da loja a lacuna continua até o gancho de e-mail ser ligado (passo
16, depois que a lojista liga o Gmail).

### Ctrl-C no meio de uma espera deixa uma trava órfã

`criar-projeto` espera até 5 minutos e `banco` faz centenas de pedidos. Se você interromper com
Ctrl-C, pode sobrar um arquivo `.trava`, e o próximo comando recusa. **A mensagem do script diz o
caminho exato do arquivo.** Há dois tipos: o da loja (`...\nova-loja\<slug>.trava`) e o do cofre
da organização (`...\acesso\org-ikcous-lojas.trava`). Antes de apagar, confira que nenhum comando
da loja está rodando (nenhuma outra janela com `node scripts/frota/...`). Depois:

```powershell
Remove-Item "<caminho que a mensagem mostrou>"
```

E rode o mesmo comando de novo: ele retoma de onde parou. A autorização da organização é uma só:
**dois comandos de lojas diferentes ao mesmo tempo** também se travam (o segundo responde NÃO sem
fazer nada). Rode uma loja por vez.

### A instalação do banco bate no limite de pedidos por minuto

O `banco` faz centenas de pedidos, e o Supabase aceita cerca de **120 por minuto**. Quando passa,
ele responde 429, e o comando trata como INCERTO. **Espere um minuto e rode o mesmo comando de
novo:** ele relê o ledger e retoma de onde parou.

### Projeto novo leva até uns 5 minutos para ficar pronto

Se o `criar-projeto` der INCERTO por tempo, espere e rode de novo: ele não cria outro projeto.

### O código do `autorizar` é de uso único

Colou o código e deu INCERTO? Não cole o mesmo código de novo. Rode a rodada 1 do `autorizar`.

---

## Parte 4 — Como desfazer

| Passo | Como desfazer |
|---|---|
| `autorizar` | Revogar no painel do Supabase: organização "IKCOUS Lojas" > Organization settings > OAuth Apps > Authorized apps > Revoke (confira o nome na tela). Depois disso, todo passo de toda loja para até um `autorizar` novo. |
| `endereco-livre` | Não tem o que desfazer: só lê. |
| `endereco` | **Sem comando de desfazer à mão.** O próprio comando só desfaz a reserva que **ele mesmo** abriu nesta rodada, e só quando o porteiro não confirma a loja em preparo. De resto: tirar o endereço do projeto no painel da Vercel (Settings > Domains), **só** com a loja ainda em preparo ou inexistente (numa loja que já acordou, tirar o endereço a tira do ar). O endereço de loja apagada **nunca** é reaproveitado. |
| `criar-projeto` | O comando **nunca apaga projeto**. Apagar ou pausar é no painel da organização central, e é decisão do dono (cada projeto custa por hora). |
| `banco` | **Não tem desfazer.** Numa loja sem venda, o caminho é apagar o projeto e começar de novo (decisão do dono). |
| `ficha` | Não tem o que desfazer: só lê e imprime. |
| `dominio` | **Sem comando de desfazer.** Ele só grava num domínio vazio. Domínio errado: leve ao programador. |
| `segredos` | Sem comando de desfazer. O script nunca substitui; segredo de mais se apaga no painel do projeto (Edge Functions > Secrets), que agora é da IKCOUS. |
| `functions` | Sem comando de desfazer. Numa loja sem venda, uma function errada se corrige publicando de novo: rodar `functions --aplicar` republica toda function cujo código no ar difere do commit. |
| `login` | Sem comando de desfazer. O gancho nasce desligado, então nada deixa de funcionar. |
| `criar-dona` | **Sem comando de desfazer.** Conta com e-mail errado, numa loja sem venda: apague o usuário em Authentication > Users no painel do Supabase da loja e rode de novo. A senha provisória não se recupera: se perdeu, é apagar a conta e criar outra. |
| Gancho de e-mail (passo 16, `ligar-email`) | **Sem comando de desfazer.** No painel do Supabase do projeto, Authentication > Hooks, desligar o gancho "Send Email". Com um token que tenha a escrita, o workflow `ativar-email-do-login.yml` com `acao=desativar`. |
| `primeira-admin` | **Não tem desfazer pelo script.** Se a pessoa errada virou administradora, pare e leve ao dono. |
| `definir-dono` | Dona errada numa loja nova: o conserto é o `trocar-dono`, seguindo o procedimento de [Trocar a dona](#trocar-a-dona--trocar-dono-raro-só-com-o-pedido-escrito). |
| `trocar-dono` | **Sem comando de desfazer.** Voltar à dona antiga é outra troca, com o mesmo procedimento. |

## Lacunas conhecidas (atualizado em 01/12/2026)

- **A organização central existe desde 01/12/2026** e o slug está gravado, mas o `criar-projeto`
  ainda depende da autorização com escrita (passo 8 do plano) e o token por organização (passo 9)
  não existe.
- **`cadastro`, `marca` e `chave-do-plano` (A12 a A14) respondem NÃO** de propósito. O endereço de
  reserva no cadastro (A10) já sai automático pelo `cadastro-da-loja.mjs`, e o `endereco` (A11) já
  existe, mas só reserva depois de a loja existir adormecida na caderneta. `functions` e o gancho
  de e-mail dependem do cadastro.
- **A confirmação do e-mail** não chega pelo serviço padrão do Supabase no modelo central: para a
  dona, o `criar-dona` resolve; para os clientes, só com o gancho ligado
  ([Limitação conhecida](#limitação-conhecida)).
- **O `conferir` hoje nunca diz "pronta para vender"**, porque os três passos pendentes entram
  nele como NÃO.
- **O escopo do segredo dos workflows** só vale depois que o `medir-token-da-org.yml` der verde;
  se ele disser "o segredo é amplo demais", nenhuma loja entra no cadastro.
- **Ninguém confere que a lojista trocou a senha provisória** antes do `primeira-admin` (passo 13):
  vale a palavra dela. O app não tem marca de senha provisória.
- **O roteiro inteiro ainda não foi ensaiado** (B6): tudo o que está marcado `NÃO VERIFICADO EM
  LOJA REAL` acima é o que o ensaio T13 vai medir.
