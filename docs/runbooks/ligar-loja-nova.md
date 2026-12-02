# Ligar uma loja nova de assinante — a receita (nova-loja, org central)

> Reescrito em 02/12/2026 para a **ordem nova**: a loja nasce **em preparo** (adormecida na caderneta
> da frota) e só entra no portão das versões depois de pronta. O modelo por baixo é o de 26/11/2026:
> **a IKCOUS é dona de todos os bancos**, numa organização paga só do Supabase ("IKCOUS Lojas"), e
> **a lojista nunca tem conta técnica**.
>
> **De onde vem cada afirmação.** O código foi lido na branch `claude/frota-nova-loja-endereco`
> (commit `526342f1b`): [`scripts/frota/nova-loja.mjs`](../../scripts/frota/nova-loja.mjs),
> [`scripts/frota/cadastro-da-loja.mjs`](../../scripts/frota/cadastro-da-loja.mjs),
> [`scripts/frota/estado-da-loja.mjs`](../../scripts/frota/estado-da-loja.mjs) e
> [`scripts/frota/org-central.json`](../../scripts/frota/org-central.json). Cada `arquivo:linha`
> abaixo é desse commit (se o arquivo mudar, a linha anda, mas o nome da função continua valendo).
> O passo `endereco` (passo 9) descrito aqui é o de `526342f1b`: nele, **só a reserva que a própria
> execução acabou de fazer** é desfeita sozinha; endereço que já estava no projeto nunca é tirado
> pelo comando.
> `DECISAO:` e `CACA:` apontam para dois documentos do sócio que moram **fora do repositório**, na
> pasta `equipe/escala-de-assinantes` do PC do dono: `DECISAO-ENTRADA-DE-LOJA-02-12.md` (a loja
> nasce em preparo) e `CACA-ENTRAR-100-LOJAS-02-12.md` (limites e ordem de entrada em ondas).
>
> **Este roteiro ainda não foi ensaiado de ponta a ponta e nenhuma loja real entrou por ele.** O que
> está e o que não está provado fica em [O que não está provado](#o-que-não-está-provado). Os passos
> que ainda não estão no comando aparecem marcados como **ainda não existe** ou **aguardando**.
>
> A organização paga (desde 01/12/2026 a antiga `gestaolojinha`, renomeada "IKCOUS Lojas", com a
> IKCOUS já dentro), o token dos workflows e a transferência da Savy para ela estão em
> [org-central-supabase.md](org-central-supabase.md). Como uma loja dorme, acorda ou é encerrada, em
> geral, está em [estado-de-vida-da-loja.md](estado-de-vida-da-loja.md).

## Para quem é cada parte

| Quem lê | O que interessa |
|---|---|
| **O dono (Gabriel)** | [Parte 0](#parte-0--antes-da-primeira-loja-uma-vez-só) (uma vez só) e os passos marcados "**no terminal do dono**" |
| **A lojista** | Só a [Parte 1](#parte-1--a-tela-da-lojista): ela se cadastra na loja e liga o Gmail e o Mercado Pago. Pode copiar o texto e mandar para ela |
| **O agente** | Tudo, principalmente a [Parte 2](#parte-2--os-passos-do-agente-comando-por-comando) |

## Como a coisa funciona, em uma frase

Toda loja nova nasce **dentro da organização "IKCOUS Lojas"** do Supabase (o serviço onde fica o
banco de dados da loja), que é da IKCOUS. O dono autoriza o comando **uma vez só**, para a
organização inteira, e todo passo de toda loja usa essa autorização. A lojista não cria conta em
lugar nenhum além da própria loja.

## Resumo, em poucas linhas

1. A loja nova **nasce "em preparo"**: fica adormecida na caderneta da frota, e o portão das versões
   foi escrito para tratá-la como fora do ar por decisão, sem cobrá-la pronta (o desenho é para que
   as outras lojas não fiquem travadas enquanto ela é montada; **isso ainda não foi provado numa loja
   real**, ver o item 4 de [O que não está provado](#o-que-não-está-provado)).
2. Primeiro vem tudo o que o portão **não enxerga**: olhar se o endereço está livre, criar o projeto,
   o banco, a ficha, o domínio, os segredos e o login (passos 1 a 7).
3. Depois a **caderneta** (a loja entra em preparo), **só então** o endereço na Vercel, e depois o PR
   do cadastro e as functions (passos 8 a 11). Essa ordem é a razão de ser deste roteiro.
4. **Só no fim** a loja é acordada: o comando confere se ela está pronta, a instrução é rodada pelo
   MCP e uma segunda conferência confirma (passo 12). A partir daí toda versão nova a confere.
5. A dona entra, liga o Gmail e o Mercado Pago **depois** disso (passos 15 a 18).
6. **Nada disso foi feito numa loja real ainda.** Veja [O que não está provado](#o-que-não-está-provado).

## O caminho inteiro, em ordem — e por que nesta ordem

A ordem de código está em `nova-loja.mjs:151-155` (comentário) e `nova-loja.mjs:260-281` (a lista
`PASSOS`); a razão de cada posição vem de `DECISAO:53-75`. **A regra que explica quase tudo:** o
portão (a conferência que roda antes de cada versão nova ir para o ar) olha todo endereço que existe
na Vercel e toda loja cadastrada, e exige que cada uma esteja pronta (`DECISAO:18-22`). Então cada
passo que o portão "enxerga" só pode acontecer **depois** de a loja já estar na caderneta como
adormecida: o portão trata a loja adormecida como fora do ar por decisão, sem cobrá-la pronta
(`publicar-release.mjs:26-30`, `DECISAO:37-42`). Isso é o que o código diz; **nunca rodou com uma
loja nova real**.

| # | Quem | O quê | Por que nesta posição | Situação em 02/12/2026 |
|---|---|---|---|---|
| 0a | Dono | A organização "IKCOUS Lojas" no plano Pro | — | **feito em 01/12**: é a antiga `gestaolojinha` renomeada, com a IKCOUS já dentro ([6.1](org-central-supabase.md#61--0112-a-organização-paga-e-o-pro)) |
| 0b | Agente | Gravar o slug da organização em `scripts/frota/org-central.json` (B2) | — | **feito em 01/12** (`vtwznprwuptaquiysenb`, `org-central.json`) |
| 0c | Dono | O OAuth App de produção (a "chave de entrada" da IKCOUS no Supabase) | — | **próximo** (passo 8 do plano): com **escrita**, uma vez só |
| 0d | Dono | `autorizar`: a autorização da organização inteira | — | comando pronto; roda junto com o 0c (passo 8 do plano) |
| 0e | Dono e agente | O segredo dos workflows e a prova de que ele só enxerga a organização | — | **próximo** (passo 9 do plano): o token por organização é do dono; workflow pronto (`medir-token-da-org.yml`) |
| 1 | Agente | `endereco-livre`: olhar se `<slug>.vercel.app` está livre. **Só olha, não reserva** | Vem antes de criar o projeto pago (cada projeto custa, `CACA:41`). Não se "pega e devolve" o nome: nome devolvido volta para a fila pública (`DECISAO:55-56`, `nova-loja.mjs:1277-1279`) | comando pronto |
| 2 | Agente | `criar-projeto`: cria o projeto da loja na organização central | — | comando pronto |
| 3 | Agente | `banco`: instala o banco inteiro | — | comando pronto |
| 4 | Agente | `ficha`: confere a ficha da loja e imprime o comando do cadastro | — | comando pronto |
| 5 | Agente | `dominio`: grava o domínio da loja na ficha | — | comando pronto |
| 6 | Agente | `segredos`: os segredos da loja | — | comando pronto |
| 7 | Agente | `login`: endereços do login e gancho de e-mail desligado | Os passos 2 a 7 o portão **não enxerga** (`DECISAO:57-58`) | comando pronto |
| 8 | Agente (sessão, pelo MCP) | **Caderneta:** roda o SQL do `cadastro-da-loja.mjs`; a loja nasce **adormecida** ("em preparo") | Tem de vir **antes** de qualquer endereço na Vercel: assim, quando o endereço existir, o portão já vê uma loja fora do ar por decisão, que ele foi escrito para não cobrar pronta (`publicar-release.mjs:26-30`, `DECISAO:59-63`; **nunca rodado numa loja real**) | SQL pronto, só impresso (`cadastro-da-loja.mjs:25-37`); depende de o MCP conseguir escrever na caderneta (não provado) |
| 9 | Agente | `endereco`: reserva `<slug>.vercel.app` **só se** a caderneta já mostra a loja adormecida, e confere o porteiro | Antes do passo 8 o endereço no projeto, sem a loja na caderneta, trava a frota (`nova-loja.mjs:1247-1249`) | comando pronto; **não verificado em loja real** |
| 10 | Agente | **PR do cadastro:** `cadastro-da-loja.mjs --aplicar` (uma loja ou `--lote`) e o PR, que a sessão junta com CI verde no SHA do topo e revisão Opus (nenhum script junta) | **Depois** do `endereco`: antes dele, o `endereco` recusa (ver [passo 10](#passo-10--cadastro--o-pr-que-põe-a-loja-nos-arquivos)). A loja passa a ser obrigatória no portão, mas já adormecida: pelo desenho, não deve travar (`DECISAO:64-66`; ainda não provado numa loja real) | gerador pronto; o passo `cadastro` do `nova-loja` continua **NÃO de propósito** (`nova-loja.mjs:288-289`) |
| 11 | Agente | `functions`: publica as functions da loja | Exige o canal da loja no cadastro, então vem depois do PR juntado (`functions-da-loja.mjs:239,272`) | comando pronto |
| 12 | Agente | **Acordar:** `estado-da-loja.mjs --acordar`, a instrução pelo MCP e `--depois-de-acordar` | Só aqui a loja passa a ser conferida em toda versão (`DECISAO:68-70`) | comandos prontos; **nunca rodados numa loja real** |
| 13 | Agente | `marca` | O lugar dela na fila **não está decidido no código** (`nova-loja.mjs:151-155` não a cita; a lista `PASSOS` a põe depois de `functions`, `:273-274`) | **aguardando** (A13) |
| 14 | Agente | `chave-do-plano` | idem (`nova-loja.mjs:275`) | **aguardando** (A14) |
| 15 | Dono e lojista | `criar-dona`: o dono cria a conta da dona, já confirmada, com **senha provisória** que manda pelo WhatsApp; a lojista entra e troca a senha (**Parte A**) | Depois do acordar: "a lojista se cadastra... a loja já está no portão" (`DECISAO:71-72`) | comando pronto; ⚠ NÃO VERIFICADO EM LOJA REAL (ensaio B6/M1) |
| 16 | Dono | `primeira-admin`: ela vira administradora | — | comando pronto |
| 17 | Agente | `definir-dono`: a administradora única vira a dona | — | comando pronto |
| 18 | Lojista | **Parte B**: liga o Gmail e o Mercado Pago no painel | — | — |
| 19 | Agente | Ligar o gancho de e-mail e subir o limite de e-mails | Só depois do Gmail da lojista | depende do 10 |
| 20 | Agente | `conferir`: a loja está pronta para vender? | — | comando pronto (só lê) |

**Hoje (02/12/2026) nenhuma loja real foi aberta por este caminho** (`DECISAO:217-219`,
`CACA:15`). A organização central existe e o slug está gravado, mas faltam o OAuth com escrita e o
token por organização (0c a 0e; o token é do dono). Os passos `marca` e `chave-do-plano` (13 e 14)
respondem NÃO de propósito, sem tocar a rede (`nova-loja.mjs:287-294`), e o passo `cadastro` do
comando também (o que se faz no passo 10 é pelo `cadastro-da-loja.mjs`, não pelo `nova-loja`).

## A loja "em preparo": o que é e como acorda

**O estado.** "Em preparo" **não é um estado novo**: é o estado `adormecida` da caderneta
(`public.frota_lojas`), o mesmo que a loja que parou de pagar usa, mas com o motivo
`por cadastro-da-loja: loja nova em preparo` (`cadastro-da-loja.mjs:151`). A decisão de 02/12/2026
foi gravar o estado **na própria linha da caderneta** (o banco), e não num arquivo do código
(`DECISAO:10-14`).

**Por que isso deveria proteger as outras lojas.** O portão trata a loja adormecida como fora do ar
por decisão: ela conta como "vista" e ele **não a cobra pronta** (`publicar-release.mjs:26-30`,
`DECISAO:37-42`). Pelo desenho, se a montagem parar no meio (o CI demora, a lojista some por três
dias), a frota continua sendo atualizada e a loja só espera parada: o custo de esquecer uma loja em
preparo seria "essa loja não vende", e não "todas travam" (`DECISAO:73-76`). **Isto é leitura de
código que nunca rodou com uma loja nova de verdade** (item 4 de
[O que não está provado](#o-que-não-está-provado)): enquanto não for visto funcionando, não prometa
a ninguém que uma loja em preparo parada não atrapalha as outras.

**Como nasce adormecida, se o banco recusa quem já nasce adormecida.** O SQL é **uma transação só**:
`BEGIN`, o `INSERT` (como ativa), a porta `frota_mudar_estado` de ativa para adormecida, `COMMIT`.
Ninguém de fora enxerga o meio do caminho (`cadastro-da-loja.mjs:1321-1325`, `1348-1351`;
`DECISAO:48-52`).

**A única saída de "em preparo" é acordar**, pelo comando
`node scripts/frota/estado-da-loja.mjs --acordar ...`. Ele confere a prontidão da loja contra a
release que está no ar e **só então** imprime a instrução que a deixa ativa; nunca a executa
(`estado-da-loja.mjs:6-10`, `:27-30`). Nenhum comando de cadastro ativa uma loja
(`cadastro-da-loja.mjs:1387`). Depois de rodar a instrução, o `--depois-de-acordar` é **obrigatório**
(`estado-da-loja.mjs:32-37`). O passo a passo está no [passo 12](#passo-12--acordar-a-loja).

**Como saber em que estado a loja está.** Pelo SELECT de conferência do
[passo 8](#passo-8--a-caderneta-a-loja-nasce-em-preparo) ou por
`node scripts/frota/estado-da-loja.mjs --ver --loja <slug>`, que imprime um SELECT de leitura e
mostra também as últimas mudanças, com o motivo (`estado-da-loja.mjs:233-243`). O item `portão` do
`conferir` mostra **em preparo** ou **no portão** (`nova-loja.mjs:4339-4349`).

**Cuidado: "adormecida" também quer dizer "parou de pagar".** Quem vê uma loja adormecida numa lista
não pode concluir que ela é devedora: o que separa os dois casos é o **motivo** no histórico
(`DECISAO:90-93`, `:99-104`). Se o app de gestão lê esse estado para cobrar ou avisar **não foi
verificado** (`DECISAO:208-209`): enquanto isso não for conferido, não trate loja com o motivo
"loja nova em preparo" como inadimplente.

## Quem faz o quê

| Quem | O que é dele | Nunca |
|---|---|---|
| **O dono (Gabriel)** | A credencial e a tela dele: o client secret do OAuth App, o código do `autorizar` e o token dos workflows ([Parte 0](#parte-0--antes-da-primeira-loja-uma-vez-só)); digitar o e-mail da dona no `criar-dona` e da administradora no `primeira-admin`; mandar a senha provisória à lojista pelo WhatsApp, em conversa direta com ela. **O dinheiro e o que é irreversível:** a fatura do Supabase (cada projeto novo custa cerca de US$ 10 por mês e fatura vencida pausa os projetos, `CACA:41-42`), o cartão com limite folgado (`CACA:21`), o "sim" para os gastos, o `HTTP 402` de fatura atrasada (`nova-loja.mjs:1821-1824`), e a decisão de apagar ou pausar um projeto (o comando não apaga nem recria projeto sozinho, `nova-loja.mjs:1631`) | Mandar segredo, senha, código ou **dado de cartão** em conversa com o Claude, nem print do terminal (regras abaixo) |
| **O Claude (quem conduz)** | Todo o resto: o ensaio e o `--aplicar` de cada passo, o checkout certo, o SELECT e o SQL da caderneta pelo MCP, o `--sha`, o PR do cadastro (**nenhum script junta o PR**: quem junta é a sessão, com CI verde no SHA do topo e revisão Opus, `DECISAO:125-128`), o `--acordar`, o `conferir` | Pedir credencial, cartão ou senha; criar projeto a partir de um evento de fora (isso é dinheiro e é porta de abuso, `DECISAO:122-124`) |
| **A lojista** | Parte A e Parte B (entrar com a senha provisória, trocar a senha, ligar o Gmail e o Mercado Pago no painel) | Criar conta em serviço técnico (ela não precisa) |

**Não há atalho:** nenhum caminho põe a loja em "ativa" sem passar pela conferência da prontidão
(`DECISAO:119-121`).

## Quantas lojas por vez

- **Uma loja por vez.** A autorização da organização é uma só: dois comandos de lojas diferentes ao
  mesmo tempo se travam (ver [armadilha](#ctrl-c-no-meio-de-uma-espera-deixa-uma-trava-órfã) e
  `CACA:71`). O tempo de máquina por loja é **estimado** em 15 a 30 minutos; **não foi medido**
  (`CACA:71`, `:162`).
- **O cadastro em lote** junta até 50 lojas num diff e num PR só, porque um PR por loja custa cerca
  de 74 minutos de CI cada (`cadastro-da-loja.mjs:93-99`, `CACA:57`). O SQL da caderneta, esse, é
  **uma transação por loja** (`cadastro-da-loja.mjs:114-116`).
- **Recomendação do sócio: ondas de 10 a 20 lojas por dia**, não 100 de uma vez (`CACA:24`,
  `:101-106`). É recomendação, **não decisão**: o dono ainda não respondeu se as lojas entram em
  ondas (`CACA:144`). O motivo: o suporte às lojistas, o ritmo de domínios da Vercel, e uma falha
  sistemática aparecer na primeira onda e não nas cem.
- **Login com Google:** o Google aceita no máximo 10 domínios por projeto Google e o código tem 4
  projetos fixos. **Se** o Google contar o domínio de cada loja, trava na loja 40; se contar só o
  segundo nível (`supabase.co`, `vercel.app`), não trava; **como o Google conta não foi testado**
  (`CACA:60`, `:175`). A recomendação é abrir as lojas novas só com e-mail e senha e ligar o Google
  depois, em ondas (`CACA:20`, `:108-112`); também aguarda a decisão do dono (`CACA:145`).

## Regras que valem em todos os passos

- **Segredo nunca vai para o chat.** O client secret do OAuth App, o código da autorização, o
  token dos workflows e o e-mail da lojista se digitam **só no terminal do dono**, quando o
  comando pede. Nenhum comando aceita esses valores como argumento, porque a linha de comando fica
  no histórico do PowerShell. Neste documento, todo valor que é segredo aparece como `<cole-aqui>`.
- **Nunca mande print do terminal.** O que você cola **fica visível na tela** (o comando não
  esconde). Se precisar mostrar um erro, copie só a linha da mensagem.
- **Sem `--aplicar`, nada acontece de verdade.** O comando só lê e diz o que faria. Esse é o
  **ensaio**. Rode sempre o ensaio antes, e depois o mesmo comando com `--aplicar`.
- **No ENSAIO, o veredito não é SIM.** Sem `--aplicar`, INCERTO ou NÃO é o esperado. O que vale
  no ensaio é a frase que começa com `ENSAIO`: ela diz o que o comando faria.
- **Todo passo termina com SIM, NÃO ou INCERTO.**
  - **SIM**: deu certo e foi conferido. Siga para o próximo passo.
  - **NÃO**: não fez, ou recusou de propósito. A mensagem diz o motivo. Não insista sem ler.
  - **INCERTO**: o comando não conseguiu confirmar o que aconteceu (internet, demora, resposta
    estranha). **INCERTO nunca é SIM.** Na maioria dos passos se resolve rodando o mesmo comando de
    novo, porque eles retomam de onde pararam. **A exceção é o `endereco` (passo 9):** repetir só
    **confere** pelo porteiro e nunca desfaz uma reserva de rodada anterior; leia o passo 9 antes de
    repetir.
- **O número que o comando devolve** fica em `$LASTEXITCODE`: `0` = SIM, `1` = NÃO,
  `2` = INCERTO.
- **Troque os marcadores pelo valor, sem os sinais `<` e `>`.** Onde está `<slug>`, escreva por
  exemplo `minhaloja`. No PowerShell 5.1, colar o marcador como está (`<slug>`) dá erro, porque
  `<` é um símbolo do próprio PowerShell.
- **PowerShell 5.1**: nada de `&&`. Um comando por vez.
- **O apelido da loja (`<slug>`)** usa minúsculas, dígitos e hífen. Começa com letra, tem **até 24
  caracteres** e **não termina em hífen**. Também não pode ser `org-ikcous-lojas` (a chave da
  autorização da organização) nem `lojas` (o segredo da loja seria o da organização): o comando
  recusa os dois. Escolha uma vez e não troque: é a chave do estado e do cadastro.
- **IKCOUS e Savy nunca passam por estes passos.** Elas já vendem. O comando recusa os passos da
  dona nelas, e o `criar-projeto` nunca adota o projeto delas nem o de qualquer loja do
  `lojas.json`.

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
   exatamente no topo, mas **quem confere isso antes é o agente**, antes de você rodar qualquer passo.

### Onde o comando guarda as coisas (no PC do dono, fora do repositório)

| Pasta | O que tem | Segredo? |
|---|---|---|
| `$env:LOCALAPPDATA\ikcous\frota\nova-loja\<slug>.json` | o andamento de cada loja: qual passo deu SIM, o ref do projeto | não |
| `$env:LOCALAPPDATA\ikcous\frota\nova-loja\org-ikcous-lojas.json` | o andamento da autorização da organização | não |
| `$env:LOCALAPPDATA\ikcous\frota\acesso\org-ikcous-lojas.dpapi` | o client secret e a autorização da organização, cifrados pelo Windows | **sim** |
| `$env:LOCALAPPDATA\ikcous\frota\banco\<slug>.dpapi` | a senha do banco de cada loja, cifrada pelo Windows | **sim** |

Os arquivos `.dpapi` só abrem com a mesma conta do Windows, neste PC. Não copie, não mande, não
abra. O backup deles é o `scripts/frota/backup-do-cofre.mjs`.

---

## Parte 0 — Antes da primeira loja (uma vez só)

### A organização central

A organização "IKCOUS Lojas", no plano Pro, e o slug dela em
[`scripts/frota/org-central.json`](../../scripts/frota/org-central.json). **Feito em 01/12/2026:**
ela é a antiga `gestaolojinha` renomeada (slug `vtwznprwuptaquiysenb`), com a IKCOUS já dentro.
Detalhes: [org-central-supabase.md, 6.1](org-central-supabase.md#61--0112-a-organização-paga-e-o-pro).
Enquanto o `slug` estiver `null` nesse arquivo, o `criar-projeto` responde NÃO (`org central ainda
não criada`) sem tocar a rede.

### O OAuth App de produção (o dono faz)

**O que é:** o "cadastro" da IKCOUS dentro do Supabase. É ele que mostra a tela "Authorize IKCOUS"
quando o dono autoriza a organização. Cria-se **uma vez**.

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
     `<cole-aqui>` e tecle Enter. Depois aparece um link e o texto "Para o DONO, no navegador
     dele".
2. Abra o link no Chrome. Vai aparecer "Authorize IKCOUS", com uma lista de organizações.
   **Marque só "IKCOUS Lojas"** (a tela pode abrir com outra marcada) e clique em **Authorize**.
   - **O que aparece:** uma página com um código e o botão **Copiar**.
3. Copie o código e, no PowerShell:

   ```powershell
   node scripts/frota/nova-loja.mjs autorizar --receber --aplicar
   ```

   - **O que aparece:** `Cole o código da autorização da org (ou o endereço inteiro) e tecle
     Enter:`. Cole e tecle Enter.

- **SIM:** `autorização da org recebida`.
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

### O segredo dos workflows

O token que os workflows do GitHub usam (`SUPABASE_ACCESS_TOKEN_LOJAS`) e a prova de que ele só
enxerga a organização central: receita em
[org-central-supabase.md](org-central-supabase.md#o-token-dos-workflows-e-a-prova-do-escopo).
Nenhuma loja da organização entra no cadastro antes do `medir-token-da-org.yml` dar verde.

---

## Parte 1 — A tela da lojista

> Esta parte pode ser copiada e mandada para a lojista do jeito que está.

### Antes de tudo: de quem é a loja

1. **Você não precisa criar conta em nenhum serviço técnico.** A loja inteira é montada pela
   IKCOUS.
2. **A dona se cadastra na loja com o e-mail de quem é DONA do negócio**, a pessoa que recebe o
   dinheiro das vendas. Essa conta vira a dona da loja: só ela troca a conta do Mercado Pago e o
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
diria. Todo passo do `nova-loja.mjs` leva `--loja <slug>`. Os passos 8, 10 e 12 usam os outros dois
comandos (`cadastro-da-loja.mjs` e `estado-da-loja.mjs`), cada um com as opções dele.

### Passo 1 — `endereco-livre`

**O que faz:** só **olha** se `<slug>.vercel.app` está livre, **antes** de criar o projeto do banco.
Lê o cadastro (`lojas.json`, `politica.json` e os canais) e faz **uma** leitura (GET) do nosso projeto
da Vercel. **Não reserva nada**: um nome reservado e devolvido volta para a fila pública, por isso
não se "pega e devolve" (`nova-loja.mjs:1277-1279`). O comando precisa da CLI `vercel` no PATH deste
PC (`nova-loja.mjs:1553`).

```powershell
node scripts/frota/nova-loja.mjs endereco-livre --loja <slug> --aplicar
```

- **SIM:** `o endereço <slug>.vercel.app está livre no cadastro e no nosso projeto da Vercel; nada foi
  reservado`.
- **NÃO:** o endereço já está no projeto da Vercel (`nova-loja.mjs:1313-1323`), ou já é de outra
  loja, ou a loja está aposentada no `lojas.json` (`nova-loja.mjs:996-1045`): escolha outro `<slug>`.
- **INCERTO:** a leitura da Vercel falhou. Repetir é seguro, porque só lê (`nova-loja.mjs:1299`).
- **O limite desta leitura:** um nome que é de **outra conta** da Vercel não aparece aqui, porque a
  leitura só enxerga o nosso projeto. Ele só aparece quando a reserva é pedida, no
  [passo 9](#passo-9--endereco-reservar-o-endereço-na-vercel), que então responde NÃO
  ("escolha outro nome") (`nova-loja.mjs:1280-1283`, `:1518-1524`). Por isso a escolha do `<slug>` não está
  garantida até o passo 9, depois de o projeto, o banco e a caderneta já existirem.
- **O passo 5 (`dominio`)** grava esse mesmo endereço na ficha da loja.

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

- **SIM:** `projeto <ref> pronto (ACTIVE_HEALTHY) em sa-east-1`.
- **NÃO:**
  - `org central ainda não criada`: o slug de `org-central.json` ainda é `null` (Parte 0).
  - `a autorização tem de cobrir exatamente a organização ...`: rode o `autorizar` de novo,
    marcando só "IKCOUS Lojas".
  - `o projeto <ref> é de uma loja que já vende`, `é da loja ... do lojas.json` ou `é um canal de
    outra loja`: o nome `ikcous-<slug>` já é de outra loja. Escolha outro `<slug>`.
  - `HTTP 402`: fatura atrasada na organização central. O dono confere Billing no painel.
  - `INIT_FAILED`, `REMOVED` e outros estados sem volta: o comando **não** apaga nem recria
    sozinho. É decisão do dono.
  - `há N projetos chamados ikcous-<slug>`: pare e leve ao dono. O comando não escolhe.
- **INCERTO:**
  - `não ficou ACTIVE_HEALTHY em 5 min`: espere uns minutos e rode o mesmo comando. A retomada só
    confere o status, **não cria outro projeto**.
  - `O projeto PODE ter sido criado`: rode de novo. A retomada procura pelo nome antes de criar, e
    a senha no cofre é a mesma.

### Passo 3 — `banco`

**O que faz:** instala o banco inteiro, uma migration por pedido. Cada migration vai junto com o
seu registro no ledger (a lista do que já foi aplicado), na mesma transação: ou os dois entram, ou
nenhum. Só diz SIM depois de reler o banco e conferir que a fila **inteira** está no ledger e a
instalação está marcada como concluída.

```powershell
node scripts/frota/nova-loja.mjs banco --loja <slug> --aplicar
```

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

### Passo 4 — `ficha`

**O que faz:** só leitura. Confere que a ficha da loja (`public.store_config`, linha `id = 1`)
existe e foi criada pela migration certa, e **gera, sem gravar,** o texto da entrada de
`scripts/frota/lojas.json` e **aponta o comando do cadastro** (`cadastro-da-loja.mjs`, passo 8), com
`--projeto`, `--nome` e a chave pública já preenchidos. A entrada já sai com o segredo **da
organização** (`SUPABASE_ACCESS_TOKEN_LOJAS`, o de `org-central.json`), nunca um segredo por loja.
**Ele não imprime mais o `INSERT` da caderneta, de propósito:** sozinho esse `INSERT` deixaria a loja
ativa e o portão travaria a atualização de todas as lojas (`nova-loja.mjs:2091-2096`, `:2216`).

```powershell
node scripts/frota/nova-loja.mjs ficha --loja <slug> --aplicar
```

Use `--nome "<Apelido>"` se o apelido da loja não for o próprio `<slug>`.

- **SIM:** a saída traz o comando do `cadastro-da-loja.mjs` e a entrada de `lojas.json`. **Guarde o
  comando** para o passo 8 (nada foi gravado em lugar nenhum).
- **INCERTO:** `não achei UMA chave publishable ...`: o comando do cadastro não foi gerado. Rode o
  passo de novo (`nova-loja.mjs:2204`).
- **NÃO:** `a ficha (public.store_config id = 1) não existe`: a migration `20261540000000` não
  rodou nesse banco. Pare. Não crie a linha à mão.

### Passo 5 — `dominio`

**O que faz:** grava `<slug>.vercel.app` na ficha (`store_config.dominio_publico`). Sem ele, a
vitrine responde "Esta loja está em manutenção". Só grava se o domínio estiver **vazio** (nunca
sobrescreve) e relê depois.

```powershell
node scripts/frota/nova-loja.mjs dominio --loja <slug> --aplicar
```

- **SIM:** `a ficha agora declara o domínio <slug>.vercel.app`, ou `a ficha já declara o domínio`
  (nada foi gravado).
- **NÃO:** `a ficha já declara OUTRO domínio`: ele **não** sobrescreve. Leve ao programador.
  `SQLSTATE 42501`: a trava do banco não deixou. **Não** grave pelo SQL Editor.
- **INCERTO:** rode o mesmo comando de novo: ele lê antes e não escreve duas vezes.

### Passo 6 — `segredos`

**O que faz:** grava os segredos da loja (a chave que cifra as credenciais do Mercado Pago e do
Gmail, o segredo da reconciliação de pagamentos nas functions e no Vault, e o par de chaves das
notificações), pelo `scripts/frota/segredos-da-loja.mjs`, com a autorização da organização. Nunca
substitui o que já existe e nunca imprime valor.

```powershell
node scripts/frota/nova-loja.mjs segredos --loja <slug> --aplicar
```

- **NÃO:** `rode banco --aplicar até dar SIM antes dos segredos`: falta o passo 3.
- **INCERTO:** rode `conferir --aplicar` (só lê) e depois `segredos --aplicar` de novo: ele grava
  só o que falta.

### Passo 7 — `login`

**O que faz:** acerta os endereços do login (`site_url` e a lista de endereços de volta, no
domínio `<slug>.vercel.app`) e prepara o gancho de e-mail **desligado**, com o segredo gravado nas
duas pontas. Ligado antes do Gmail, todo e-mail de login falharia.

```powershell
node scripts/frota/nova-loja.mjs login --loja <slug> --aplicar
```

- **INCERTO:** rode `conferir --aplicar` (só lê) e veja o item login antes de repetir.

### Passo 8 — A caderneta: a loja nasce em preparo

**Quem roda:** o Claude, pelo MCP do Supabase da sessão. O `cadastro-da-loja.mjs` só **imprime** o
SQL, nunca o executa (`cadastro-da-loja.mjs:25-27`): a caderneta de produção mora num banco que só o
MCP da sessão alcança para escrever (`estado-da-loja.mjs:6-9`; para onde a caderneta vai, ver
[caderneta-muda-de-banco.md](caderneta-muda-de-banco.md)). **Se o MCP não conseguir escrever nela,
nenhuma loja entra** (`DECISAO:210-213`).

**1. Imprimir o SQL.** Sem `--aplicar` o comando não grava nenhum byte; só mostra o diff dos arquivos
e o SQL (`cadastro-da-loja.mjs:49-50`):

```powershell
node scripts/frota/cadastro-da-loja.mjs --loja <slug> --projeto <ref> --nome "<Apelido>" --chave-publica <chave pública da loja> --sha <40 letras e números da release no ar>
```

- O comando já vem pronto, com `--projeto`, `--nome` e a chave pública preenchidos, na saída do
  passo 4 (`ficha`, `nova-loja.mjs:2217`). Quem põe o `--sha` é o Claude.
- **`--sha`** é a release que a produção serve **agora** (o `codeSha` do `version.json`), 40 letras e
  números minúsculos. Ele vira a base para acordar a loja depois
  (`cadastro-da-loja.mjs:45-47`).
- Sem `--sha` ou sem `--chave-publica` o comando imprime `PENDENTE` e **nenhum SQL**: nunca sai só o
  `INSERT`, que deixaria a loja ativa (`cadastro-da-loja.mjs:1358-1373`).
- **Não use o SQL de nenhum outro lugar.** O passo `ficha` não imprime mais o `INSERT` de propósito:
  sozinho ele deixaria a loja ativa (`nova-loja.mjs:2091-2096`, `:2216`).

**2. Rodar o SQL pelo MCP, o script inteiro numa chamada só**, do `BEGIN` ao `COMMIT`. São quatro
instruções: o `BEGIN`, o `INSERT` da loja (como ativa, porque o gatilho do banco recusa quem nasce
adormecida), a porta `frota_mudar_estado` de ativa para adormecida com o motivo
`loja nova em preparo`, e o `COMMIT` (`cadastro-da-loja.mjs:1348-1351`). Na mesma transação, ninguém de fora vê a loja ativa
(`DECISAO:48-52`).

- **Erro `23505`** (chave repetida): a loja, o ref ou o domínio **já existem** na caderneta. Nada foi
  gravado e a linha que já estava lá **não mudou** (o `INSERT` não tem `ON CONFLICT` de propósito).
  **Pare** e confira com o SELECT abaixo (`cadastro-da-loja.mjs:1382`). Qualquer outro erro também
  desfaz tudo.

**3. Conferir, só leitura, sem nenhum segredo.** Este SELECT só **lê** quatro colunas e não pede a
URL nem a chave do banco da loja:

```sql
select id, project_ref, estado, estado_sha from public.frota_lojas where id = '<slug>';
```

- **Esperado:** **uma** linha, com `estado` = `adormecida`, `project_ref` = o ref da loja e
  `estado_sha` = o `--sha` do item 1 acima. Outro `estado`, outro `project_ref` ou mais de uma linha:
  **pare**.
- O SELECT de conferência que o próprio `cadastro-da-loja.mjs` imprime lê mais colunas (nome,
  domínio, URL), e também serve (`cadastro-da-loja.mjs:1352`). Outra opção é
  `node scripts/frota/estado-da-loja.mjs --ver --loja <slug>`, que imprime um SELECT de leitura que
  **nunca** traz a URL nem a chave do banco da loja e mostra o histórico com o motivo
  (`estado-da-loja.mjs:21`, `:233-243`).
- **O que fica deste SELECT:** o `estado` e o `project_ref` que ele mostrou. Eles são o **atestado**
  do passo 9 (`--caderneta adormecida:<project_ref>`), e o `estado_sha` é o `--base` do
  [passo 12](#passo-12--acordar-a-loja).

**Se o resultado for INCERTO** (a resposta do MCP se perdeu, caiu a rede): **não rode o script de
novo às cegas.** Rode o SELECT. Uma linha `adormecida` com o ref certo = deu certo, siga. **Nenhuma
linha** = a transação não chegou ao fim e foi desfeita, então pode rodar o script de novo
(`DECISAO:51-52`). Erro `23505` na repetição = pare.

### Passo 9 — `endereco`: reservar o endereço na Vercel

**Por que só agora.** O endereço `<slug>.vercel.app` no projeto da Vercel, **sem** a loja na caderneta,
trava a frota (`nova-loja.mjs:1247-1249`). Reservado depois do passo 8, o porteiro (a peça que decide
qual loja mostrar por cada endereço) responde "loja fechada" (503, adormecida) e o portão vê uma loja
fora do ar por decisão, que ele foi escrito para não cobrar pronta (`publicar-release.mjs:26-30`,
`DECISAO:59-63`). **Isso é o desenho, ainda não provado numa loja real** (item 4 de
[O que não está provado](#o-que-não-está-provado)).

**O que faz, nesta ordem** (`nova-loja.mjs:1337-1540`):

1. Exige `criar-projeto` com SIM e a loja **adormecida** na caderneta, com o **mesmo ref** do estado
   local. Fora da caderneta, com outro ref, ou **ativa**: NÃO, nada reservado
   (`nova-loja.mjs:1164-1195`, `:1359-1368`).
2. Lê o projeto da Vercel e, se o endereço não está lá, **grava o pedido no estado local antes de
   reservar**, reserva pela CLI `vercel` e **relê** (`nova-loja.mjs:1455-1481`).
3. Confere **pelo endereço de verdade** que o porteiro responde 503 "adormecida" **com o ref desta
   loja** (`nova-loja.mjs:1197-1227`, `:1386-1414`).
4. Se o porteiro responder qualquer outra coisa, o que o comando faz **depende de quem abriu o
   endereço**:
   - **Reserva feita por esta execução** (o pedido de reserva desta rodada voltou aceito pela
     Vercel, ou seja, o endereço não existia antes): o comando **desfaz sozinho** (apaga o endereço do
     projeto) e só diz "desfeito" se a releitura provar que ele saiu (`nova-loja.mjs:1247-1274`,
     `:1388-1392`). Isso fecha a janela de alguns segundos em que o endereço existiria sem a
     caderneta o cobrir (`DECISAO:95-97`, `:107-109`).
   - **Endereço que já estava no projeto antes desta rodada** (retomada: você repetiu o `endereco`):
     o comando **nunca apaga o endereço**, porque ele pode ser de uma loja que já acordou, e tirá-lo a
     tiraria do ar. Também **não grava nada no estado** (`nova-loja.mjs:1393-1406`). Se o porteiro
     serve a página da loja (resposta 200), o resultado é **NÃO**: "esta loja já está ativa; este
     comando não mexe em loja ativa". Sem resposta legível, com amostras que discordam ou com outra
     resposta, é **INCERTO**: "Nada foi tirado da Vercel". O que fazer em cada um está nas listas
     abaixo.
5. **Só há SIM com o porteiro dizendo "adormecida com o ref desta loja"** (`nova-loja.mjs:159-167`).

```powershell
node scripts/frota/nova-loja.mjs endereco --loja <slug> --caderneta adormecida:<ref> --aplicar
```

**O atestado `--caderneta <estado>:<ref>`.** O comando real **não lê a caderneta**: ela só se lê pelo
MCP da sessão e o comando não tem acesso a ela. Quem roda copia do SELECT do passo 8 o `estado` e o
`project_ref` que ele mostrou e os repete aqui, no formato `adormecida:<project_ref>` (o estado é
`adormecida`, `ativa` ou `encerrada`; o ref tem 20 letras minúsculas)
(`nova-loja.mjs:1122-1123`, `:1126-1142`). O `--caderneta` só existe nos passos `endereco` e `conferir`
(`nova-loja.mjs:4898-4907`). Sem ele, o `endereco` responde INCERTO com a instrução de rodar o
SELECT e repetir (`nova-loja.mjs:1139`, `:1169-1175`). **O atestado não é a prova final:** quem fecha
o SIM é o porteiro, depois da reserva (`nova-loja.mjs:1133`). Um atestado errado (por exemplo
`adormecida` quando a loja está ativa) não deixa o SIM passar sem a conferência do porteiro, mas
não o digite de memória: copie do SELECT.

- **Sem `--aplicar`:** é o ensaio. Diz o que faria e não lê nem reserva nada (`nova-loja.mjs:4526-4537`).
- **SIM:** `o endereço <host> está reservado no projeto da Vercel (conferido por releitura). O
  porteiro respondeu 503 adormecida com o ref <ref>` (`nova-loja.mjs:1410`, `:1510`). Também dá SIM
  se esta loja já tinha reservado antes (o estado local tem o pedido e a reserva aceita desta máquina,
  e a Vercel já verificou o endereço), **sempre depois de o porteiro confirmar**
  (`nova-loja.mjs:1425-1453`).
- **NÃO:**
  - `a loja <slug> não está na caderneta`, `a caderneta mostra a loja ... com o ref ...`, ou
    `a caderneta mostra a loja <slug> ativa`: o passo 8 não foi feito direito (`nova-loja.mjs:1169-1193`).
  - `rode criar-projeto --aplicar até dar SIM antes`: falta o passo 2 (`nova-loja.mjs:1359-1365`).
  - **`Esta loja já está ativa (o porteiro serve a página dela): este comando não mexe em loja ativa
    e NÃO tirou o endereço <host> do projeto`** (`nova-loja.mjs:1396-1400`): a loja já acordou.
    **Pare. Não repita o `endereco` e não tire o endereço do projeto** (tirá-lo tira a loja do ar).
    Nada foi gravado no estado.
  - `o endereço ... é de outro projeto ou de outra conta da Vercel`: nada ficou no projeto, e a
    mensagem manda escolher outro nome (`nova-loja.mjs:1518-1524`). **Cuidado:** o `<slug>` é a chave do
    projeto, do estado e da caderneta (ver as [regras](#regras-que-valem-em-todos-os-passos)), então
    outro nome é, na prática, **uma loja nova desde o passo 1**; o projeto e a linha "em preparo" do
    nome antigo ficam parados, e o que fazer com eles (o projeto custa por mês) é decisão do dono.
  - `A reserva de <host> foi DESFEITA`: só acontece com a reserva que **esta execução** acabou de
    fazer. O porteiro não respondeu "adormecida" com o ref da loja; a mensagem diz o que veio no
    lugar. Confira a caderneta e repita (`nova-loja.mjs:1257-1266`).
  - **Recusa de cadastro** (`já existe no lojas.json`, `já é de outra loja`, `aposentada`):
    veja logo abaixo.
- **INCERTO:**
  - `não consegui ler a caderneta`: repita com o `--caderneta` certo (`nova-loja.mjs:1169-1175`).
  - **`O endereço <host> já estava no projeto antes desta rodada, então este comando NÃO o desfaz
    ... Nada foi tirado da Vercel`** (`nova-loja.mjs:1402-1405`): o porteiro não confirmou "adormecida"
    com o ref da loja, mas o endereço não foi aberto por esta execução (pode ser de uma loja que já
    está no ar). O comando não grava estado e não tira nada. Faça, nesta ordem: (1) veja o estado da
    loja na caderneta: `node scripts/frota/estado-da-loja.mjs --ver --loja <slug>` imprime um
    SELECT, e o Claude o roda pelo MCP (só lê); (2) olhe o painel da Vercel; (3) **só tire o
    endereço do projeto** (**Vercel > o projeto da loja > Settings > Domains**) **se a loja ainda
    está em preparo**. Loja ativa: **nunca** tire o endereço.
  - `Tentei desfazer a reserva e NÃO consegui provar que <host> saiu do projeto`: só acontece com a
    reserva desta execução. Com o endereço lá e a loja fora do portão, uma versão que rodar pode
    travar a frota. **Tire o endereço do projeto em Settings > Domains** (Vercel) e repita o passo
    (`nova-loja.mjs:1268-1273`). Aqui a loja é a que acabou de nascer em preparo e esta execução
    abriu o endereço; por isso tirar e repetir é o caminho.
  - A Vercel ainda não verificou o endereço (`verified false`), a resposta da reserva não veio aceita,
    ou o estado local não tem o pedido da reserva desta loja: o texto da mensagem diz o que conferir
    (`nova-loja.mjs:949-950`, `:1426-1449`, `:1491-1508`, `:1533-1539`). **Não tire o endereço sem
    antes ver que a loja ainda está em preparo** (`estado-da-loja.mjs --ver --loja <slug>`).
  - **Repetir o `endereco` só confere; não desfaz nada.** Ele lê antes, e o endereço que **esta loja**
    já reservou só é conferido pelo porteiro: SIM sem reservar de novo se ele confirmar; se não
    confirmar, é NÃO ou INCERTO como acima, e a reserva de uma rodada anterior **continua lá**
    (`nova-loja.mjs:942-943`, `:1393-1406`). **Não repita o `endereco` depois do passo 12** (loja
    ativa): o comando não mexe em loja ativa.

**Por que o `cadastro-da-loja.mjs --aplicar` NÃO pode vir antes do `endereco`.** O `--aplicar` grava a
loja em `scripts/frota/lojas.json` (e depois nos workflows, nos canais e em `politica.json`)
(`cadastro-da-loja.mjs:49-52`). O `endereco` lê esses arquivos **antes de tudo** e trata o endereço
de uma loja que já consta ali como "dela": só aceita se for a **retomada desta mesma loja**, isto é,
se o estado local já tem o pedido de reserva desta máquina e o ref do projeto igual ao do
`lojas.json` (`nova-loja.mjs:985-995`, `:1025-1033`). Na primeira vez **não há** esse pedido, então
ele **recusa** com `a loja <slug> já existe no lojas.json e o estado local não prova que é esta mesma
loja ... Escolha outro nome` e não envia nada à Vercel (`nova-loja.mjs:1030`). A regra existe para
nunca reaproveitar o endereço de uma loja apagada (`nova-loja.mjs:985`, decisão C3). Resumo: **a ordem
é `endereco` com SIM, e só depois o `--aplicar` do cadastro**. Rodar o `cadastro-da-loja.mjs` **sem**
`--aplicar` é seguro a qualquer hora (só imprime). Se o `--aplicar` já foi feito cedo demais e nada
foi commitado, descarte as mudanças locais desses arquivos e repita o `endereco`; se já foi
commitado, o jeito é reverter o commit (`cadastro-da-loja.mjs:117`). Se o `endereco` já tinha dado
SIM antes do cadastro, repeti-lo depois (enquanto a loja ainda está em preparo, isto é, antes do
passo 12) continua aceito, porque o pedido dele já está no estado local (`nova-loja.mjs:1025-1032`);
ele só confere o porteiro, como no passo 9.

### Passo 10 — `cadastro` — o PR que põe a loja nos arquivos

**O que é.** `cadastro-da-loja.mjs --aplicar` grava, nesta ordem, `scripts/frota/lojas.json`, os blocos
dos workflows (pelo gerador, nunca à mão), `scripts/frota/canais-de-backend.json` e
`scripts/frota/politica.json` (`cadastro-da-loja.mjs:49-52`). Depois disso vira um PR. A loja passa a
ser **obrigatória** no portão, mas já está adormecida na caderneta (passo 8), então, pelo desenho,
conta como fora do ar por decisão e **não deve travar** a atualização das outras (`DECISAO:64-66`,
`publicar-release.mjs:26-30`; nunca provado numa loja real, item 4 de
[O que não está provado](#o-que-não-está-provado)).

**Quando.** **Só depois de o `endereco` (passo 9) dar SIM.** Antes dele, o `endereco` recusa: ver
[por que](#passo-9--endereco-reservar-o-endereço-na-vercel) no fim do passo 9. O passo `cadastro` do
próprio `nova-loja.mjs` continua respondendo NÃO de propósito, sem tocar a rede
(`nova-loja.mjs:288-289`): quem cadastra é o `cadastro-da-loja.mjs`.

```powershell
node scripts/frota/cadastro-da-loja.mjs --loja <slug> --projeto <ref> --nome "<Apelido>" --chave-publica <chave pública da loja> --sha <40 letras e números da release no ar> --aplicar
```

(O mesmo comando do passo 8, mais `--aplicar`. Sem `--aplicar` ele só mostra o diff e não grava nada.)

- **O endereço de reserva já é automático.** O gerador escreve, junto com o resto do cadastro, o
  `enderecoDeReserva` do canal da loja nova e o mesmo endereço na lista `enderecosDeReserva` de
  `scripts/frota/politica.json`. O endereço é sempre `<slug>.vercel.app` (o mesmo que o passo 9
  reserva), mesmo que a loja tenha outro `--dominio` público (`cadastro-da-loja.mjs:19-24`). Sem isso
  o PR do cadastro saía **vermelho** no check "Testes (Deno — edge + unit)"
  (`tests/frota_reserva_test.ts`, `cadastro-da-loja.mjs:18-21`): **não edite mais à mão**. Rodar de novo não duplica nada, e o
  comando recusa (sem gravar) um endereço que já é de outra loja
  (`cadastro-da-loja.mjs:64-65`, `:73-74`).
- **Nenhum script junta o PR:** quem junta é a sessão, com CI verde no SHA do topo e revisão Opus.
  O PR mexe nos workflows que carregam a chave de todos os bancos, e por isso nenhum script junta o
  próprio PR (`DECISAO:125-128`).
- **Depois de juntado**, o passo 11 (`functions`) só roda com o checkout **exatamente** no topo da
  branch da release, que agora inclui o cadastro (`functions-da-loja.mjs:21-24`).
- **Não cadastre à mão** pelo roteiro de [producao-unica-fonte.md](producao-unica-fonte.md): ele manda
  gravar um segredo por loja no GitHub, e no modelo central o segredo é um só, o da organização.
- **A caderneta não é feita aqui.** Ela é o passo 8, que vem **antes**. Este comando nunca ativa uma
  loja (`cadastro-da-loja.mjs:1387`).
- **O SQL que repete uma loja que já existe** estoura `23505` e **nada muda**: a loja que já estava
  no ar não é posta para dormir (`cadastro-da-loja.mjs:1382`). Nesse caso pare e confira com o SELECT
  do passo 8.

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

### Passo 11 — `functions`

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

**Espera o passo 10 juntado:** o canal da loja tem de estar em `lojas.json` e em
`scripts/frota/canais-de-backend.json`, e é o cadastro (passo 10) que põe a loja lá; sem ele o comando
recusa (`functions-da-loja.mjs:239`, `:272`). E o checkout tem de estar no topo da branch da release
**depois** do PR juntado (`functions-da-loja.mjs:21-24`).

### Passo 12 — Acordar a loja

**O que é.** O único jeito de a loja sair de "em preparo" e passar a ser conferida em toda versão
nova. São dois comandos de `estado-da-loja.mjs`, com a instrução de banco **no meio**, rodada pelo
Claude pelo MCP (`estado-da-loja.mjs:6-10`, `:14-16`, `:27-37`). Roteiro geral do estado da loja:
[estado-de-vida-da-loja.md](estado-de-vida-da-loja.md).

**Quando.** Com o passo 11 (`functions`) em SIM e o PR do passo 10 já juntado. O `--acordar` recusa
a loja **sem canal de backend** em `scripts/frota/canais-de-backend.json`, que é o que o cadastro
põe lá (`estado-da-loja.mjs:308`, `:450-457`).

**1. Acordar: o comando só confere e IMPRIME.**

```powershell
node scripts/frota/estado-da-loja.mjs --acordar --loja <slug> --ref <ref> --base <estado_sha do SELECT do passo 8> --sha <release no ar agora> --motivo "por <seu nome>: loja nova pronta, entra no portao"
```

- **`--sha`** tem de ser a release que a produção serve **agora**; outra coisa é recusada
  (`estado-da-loja.mjs:343-346`).
- **`--base`** é a release em que a loja dormiu, isto é, o `estado_sha` que o SELECT do passo 8
  mostrou (`estado-da-loja.mjs:27-28`).
- **`--motivo`** começa com quem fez: `por <nome>: <texto>`. O banco grava `quem = postgres` pelo MCP,
  então só o motivo diz quem decidiu (`estado-da-loja.mjs:22-23`).
- **O que confere antes de imprimir:** a prontidão **daquela** loja contra a release atual, com a
  mesma régua do portão (banco, migrations, functions). Se faltar migration, prova de objetos ou
  function, **não imprime a instrução** e mostra os comandos de conserto só dessa loja
  (`estado-da-loja.mjs:27-28`, `:525-526`). Pronta, imprime **uma** instrução
  (`frota_mudar_estado`, de adormecida para ativa) que vale **30 minutos**
  (`estado-da-loja.mjs:30`, `:374`).
- **Function que falta e que a release não mudou não impede o acordar:** a instrução sai e o comando
  de publicar vai num AVISO (`estado-da-loja.mjs:29`, `:517`). Por isso o item `functions` do
  `conferir` continua sendo exigido.
- **Saída:** `0` = instrução impressa; `1` = recusado ou loja não pronta; `2` = uso errado
  (`estado-da-loja.mjs:36-37`).

**2. O Claude roda a instrução impressa, pelo MCP**, na caderneta. A partir daqui a loja é **ativa**.
Esperar cerca de 1 minuto e abrir o endereço da loja, como em
[estado-de-vida-da-loja.md](estado-de-vida-da-loja.md) (`estado-da-loja.mjs:374-375`).

**3. `--depois-de-acordar` é OBRIGATÓRIO logo depois.** O banco não sabe qual release está no ar
(`p_sha` é só gravado), então uma instrução impressa para a release A e rodada depois que a frota
publicou a B acordaria a loja com o banco pronto só para a A (`estado-da-loja.mjs:32-35`). O comando
vem pronto no fim da saída do `--acordar` (`estado-da-loja.mjs:371`):

```powershell
node scripts/frota/estado-da-loja.mjs --depois-de-acordar --loja <slug> --ref <ref> --sha <o --sha da instrução> --base <a --base da instrução>
```

- **Saída `0` = OK:** a loja está pronta para o que está no ar (`estado-da-loja.mjs:36`, `:409`,
  `:424`).
- **Saída `1` = CRÍTICO ou falha de leitura:** a loja está no ar com o banco atrasado, ou não deu
  para ler a release. **Não é SIM.** Faça o conserto que a saída mostra e rode de novo até sair OK;
  se não resolver logo, ponha a loja para dormir de novo com o `--adormecer` que a própria mensagem
  traz (`estado-da-loja.mjs:393`).
- **Este comando não deixa registro** que o `conferir` leia (ver o [passo 20](#passo-20--conferir)).

### Passos 13 e 14 — `marca` e `chave-do-plano` — aguardando

O comando responde NÃO de propósito, sem tocar a rede. A `marca` (A13) vai ler a chave de serviço
da loja pela autorização da organização, só na memória; a `chave-do-plano` (A14) vai imprimir o
`gh workflow run instalar-chave-da-loja.yml` quando a loja estiver no `lojas.json` da branch base.
Onde eles entram na fila, antes ou depois do acordar, o código não decide (`nova-loja.mjs:151-155` não os
cita). Sem a marca, a vitrine mostra "Esta loja está em manutenção" e a lojista não consegue entrar com a
senha provisória (Parte A).

### Passo 15 — `criar-dona` (no terminal do dono)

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
  juntas). Depois, o texto pronto: `Sua loja está pronta. Entre com o e-mail <e-mail> e a senha
  provisória <senha> e troque em Perfil > Segurança e conta > aba Segurança > Nova senha >
  Atualizar Senha.` Copie e mande pelo WhatsApp **por
  conversa direta com a lojista**. A senha não é gravada em lugar nenhum e não aparece de novo.
- **Ordem: só mande a mensagem "Sua loja está pronta" DEPOIS de a marca da loja estar resolvida**
  (passo 13; sem ela o porteiro mostra "Esta loja está em manutenção"). O `criar-dona` **não
  confere a marca**: hoje só esta ordem segura isso. Pode criar a conta antes, mas guarde o texto
  para depois.
- **SIM:** siga para `primeira-admin` (passo 16). A conta já está confirmada.
- **NÃO, "já existe conta":** nada foi alterado. Se é a conta da dona, siga para `primeira-admin`; se
  a senha provisória se perdeu antes de ser mandada, apague a conta em **Authentication > Users** no
  painel do Supabase da loja (organização IKCOUS Lojas) e rode `criar-dona` de novo.
- **INCERTO:** o comando diz se a conta pode ter sido criada **sem** senha mostrada. Apague a conta no
  mesmo lugar e rode de novo.

### Passo 16 — `primeira-admin` (no terminal do dono)

Vem **depois** do `criar-dona` (a conta da dona já está confirmada).

**O que faz:** transforma a conta dela na **primeira** administradora. Só age se existe exatamente
1 conta com esse e-mail, o e-mail está confirmado e a loja tem 0 administradoras. Tudo numa
transação só. Se a mesma pessoa já é a administradora única, diz SIM sem gravar.

```powershell
node scripts/frota/nova-loja.mjs primeira-admin --loja <slug> --aplicar
```

- **O que aparece:** `Digite o e-mail da administradora (o mesmo com que ela se cadastrou NA LOJA)
  e tecle Enter:`. Digite o e-mail e tecle Enter. O e-mail vai só ao banco da loja: nunca ao
  estado, à saída nem à mensagem.
- **SIM:** diga à lojista para **sair e entrar de novo**.
- **NÃO:** `nenhuma conta com esse e-mail`, `ainda não confirmou o e-mail`, `a loja já tem outra
  administradora`: a mensagem diz qual. Nos dois primeiros, peça à lojista e rode de novo; no
  terceiro, pare e leve ao dono.

### Passo 17 — `definir-dono`

**A regra, decidida pelo sócio:** a **única** administradora da loja vira a dona, lida do banco,
**sem pedir e-mail**. Com um dono diferente já cadastrado, ou com 0 ou 2 ou mais administradoras,
o passo dá **NÃO** e não escolhe ninguém. Só roda em loja aberta pelo `nova-loja.mjs`, nunca na
IKCOUS nem na Savy.

```powershell
node scripts/frota/nova-loja.mjs definir-dono --loja <slug> --aplicar
```

### Passo 18 — Parte B, da lojista

A lojista liga o Gmail e o Mercado Pago no painel, como na [Parte B](#parte-b--no-painel-quando-a-ikcous-avisar-que-você-já-é-a-administradora).
Só começa depois de ela ser administradora e de ter saído da loja e entrado de novo (passo 16). O que
o Mercado Pago está ou não está ligado o `conferir` **não lê** (passo 20).

### Passo 19 — Ligar o gancho de e-mail e subir o limite — depende do cadastro

(É o "passo 16 do roteiro" que o `conferir` cita, `nova-loja.mjs:4175` e `:4181`: a numeração mudou com a ordem nova.)

**Depois que a lojista ligou o Gmail** (Parte B), o gancho de e-mail tem de ser ligado pelo
workflow `ativar-email-do-login.yml`, e depois o `login --aplicar` roda de novo (o limite de 30
e-mails por hora só é gravado com remetente próprio). O workflow só aceita lojas do `lojas.json`;
com a loja cadastrada no segredo da organização (passo 10), o gerador
`scripts/frota/lojas-nos-workflows.cjs` entrega a ela o segredo da organização. **Isso ainda não
foi medido numa loja real** (B6).

### Passo 20 — `conferir`

Só leitura: a lista do que torna a loja pronta para vender, item por item. Sem `--aplicar` ele é só o
ensaio e não lê nada (`nova-loja.mjs:4466`, `:4651`).

```powershell
node scripts/frota/nova-loja.mjs conferir --loja <slug> --caderneta <estado>:<ref> --aplicar
```

O `--caderneta <estado>:<ref>` é o mesmo atestado do passo 9, copiado do SELECT do passo 8 (ou de um
SELECT novo, se o estado mudou depois do acordar). Sem ele o item `portão` fica INCERTO, porque o
comando real não lê a caderneta (`nova-loja.mjs:4324-4328`, `:1126-1142`).

- Cada linha começa com `[SIM]`, `[NÃO]`, `[INCERTO]` ou `[ATENÇÃO]`. **`[ATENÇÃO]`** é o que
  depende da lojista (ou o que o comando não consegue ler sozinho): não é defeito da instalação,
  mas a loja **não** está pronta para vender enquanto ele existir.
- **`e-mail de confirmação`:** SIM só com o gancho de e-mail ligado **e** o Gmail da loja
  cadastrado. ATENÇÃO enquanto a lojista não cadastra o Gmail (Parte B). NÃO se o gancho está
  ligado sem o Gmail (todo e-mail falha) ou se o Gmail existe e o gancho continua desligado
  (passo 19).
- **`mercado pago`:** sempre ATENÇÃO, "a conferir pela lojista no painel": o comando não lê se o
  Mercado Pago está ligado (`nova-loja.mjs:4192-4198`). Confira com a lojista antes de dizer que a
  loja vende.
- **`banco`** com a instalação concluída e migrations novas faltando diz qual é o caminho: `banco
  --aplicar` (loja ainda fora do cadastro) ou o `aplicar-migrations.yml` (loja do cadastro).
- **`functions`** só dá SIM com o código no ar igual ao do commit; INCERTO se o download do código
  falhou, e aí o item já diz a causa provável e o que fazer (o mesmo roteiro do passo 11).
- **`portão`** mostra o estado real da loja na caderneta: **em preparo** (adormecida, ainda fora do
  portão: **NÃO**) ou **no portão** (ativa: **SIM**) (`nova-loja.mjs:4339-4349`).
- **`depois-de-acordar`** só pode dar SIM com a loja **ativa** e o `--depois-de-acordar` do passo 12
  registrado como SIM. Com a loja em preparo, dá NÃO. **Com a loja ativa, na linha de comando real,
  dá sempre INCERTO:** esse comando só sai com código 0 e não deixa registro que o `conferir` leia, e
  a linha de comando real não liga o leitor do registro (`nova-loja.mjs:4310-4313`, `:4368-4376`, `:4389-4395`; o
  que a linha de comando liga está em `:4950-4954`). O que fazer com esse INCERTO: **confira que o
  `--depois-de-acordar` do passo 12 saiu OK (código 0)**. Ele **não substitui** o item `functions`:
  "pronta" exige os dois (`nova-loja.mjs:4310-4317`, `:4357`).

#### "Pronta para vender" — só com todos os itens SIM

A frase `a loja está pronta para vender` só aparece quando **todos** os itens deram SIM; qualquer
item fora de SIM, `[ATENÇÃO]` inclusive, e a frase vira "ainda não está pronta" com a lista do que
falta (`nova-loja.mjs:4439-4462`). **Hoje o comando real não consegue dizer essa frase sozinho**, por
três motivos, todos no código:

1. `cadastro`, `marca` e `chave-do-plano` entram no `conferir` como **NÃO fixo** enquanto esses passos
   estiverem "aguardando" (`nova-loja.mjs:4416-4422`, `:287-294`);
2. o `mercado pago` é **sempre** ATENÇÃO (`nova-loja.mjs:4192-4198`);
3. o `depois-de-acordar` é **INCERTO** na linha de comando real (acima).

Então **"pronta para vender" só se afirma depois de conferir à mão** cada um desses itens (o
`--depois-de-acordar` com saída 0, o Mercado Pago e o Gmail com a lojista) **e** todos os outros itens
do `conferir` em SIM. Um item em INCERTO ou ATENÇÃO nunca é SIM.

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

**O comando, no terminal do dono.** Primeiro o ensaio:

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
   troca é possível. Se não for, ele para aqui com `NÃO` e o motivo.
2. **Confirmação 1 de 2: o nome da loja**, igual ao que está no `--loja`.
3. **Confirmação 2 de 2: as 2 primeiras letras do e-mail da dona de HOJE.** O comando confere essas
   letras no banco sem ler o e-mail dela.

Se o nome ou as letras estiverem errados, o comando diz `NÃO` e **não escreve nada**.

**Deu certo se** a última linha for `[trocar-dono] SIM:` seguida de "agora é a dona da loja". O
e-mail aparece cortado (2 letras, `•••` e o domínio). A dona antiga continua administradora até a
nova tirar o cargo dela.

**Se aparecer diferente:**

- **`NÃO` com uma frase de motivo:** nada foi trocado. A frase diz o que falta.
- **`INCERTO`:** não repita no escuro. Rode `conferir --aplicar` (só lê) e leve o resultado ao
  programador. Repetir o `trocar-dono` é seguro: se a nova já for a dona, ele diz `SIM` sem gravar.

---

## Parte 3 — Armadilhas

### A confirmação do e-mail da lojista não chega (lacuna)

Enquanto o gancho de e-mail está desligado, quem manda o e-mail de login é o serviço padrão do
Supabase, que só entrega para **os membros da organização dona do projeto**, 2 por hora. No modelo
central a organização é da IKCOUS: **nenhum e-mail de confirmação chega à lojista nem aos clientes
dela**. **Para a dona isso está resolvido pelo [`criar-dona`](#passo-15--criar-dona-no-terminal-do-dono):**
a conta nasce confirmada, com senha provisória. Para os **clientes** da loja a lacuna continua até
o gancho de e-mail ser ligado (passo 19, depois que a lojista liga o Gmail).

### Ctrl-C no meio de uma espera deixa uma trava órfã

`criar-projeto` espera até 5 minutos e `banco` faz centenas de pedidos. Se você interromper com
Ctrl-C, pode sobrar um arquivo `.trava`, e o próximo comando recusa. **A mensagem do script diz o
caminho exato do arquivo.** Antes de apagar, confira que nenhum comando da loja está rodando (nenhuma
outra janela com `node scripts/frota/...`). Depois:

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

Regra geral: **um passo só se desfaz até onde o comando diz.** Onde a tabela diz "sem comando de
desfazer", nada se apaga à mão sem o dono saber.

| Passo | Como desfazer |
|---|---|
| `autorizar` | Revogar no painel do Supabase: organização "IKCOUS Lojas" > Organization settings > OAuth Apps > Authorized apps > Revoke (confira o nome na tela). Depois disso, todo passo de toda loja para até um `autorizar` novo. |
| `endereco-livre` (1) | Não tem o que desfazer: só olha, não reserva nada. |
| `criar-projeto` (2) | O comando **não apaga nem recria projeto sozinho** (`nova-loja.mjs:1631`; o único pedido `DELETE` dele à API é o do endereço na Vercel, `:1095`). Apagar ou pausar é no painel da organização central, e é decisão do dono (cada projeto custa por hora). |
| `banco` (3) | **Não tem desfazer.** Numa loja sem venda, o caminho é apagar o projeto e começar de novo (decisão do dono). |
| `ficha` (4) | Não tem o que desfazer: só lê e imprime. |
| `dominio` (5) | **Sem comando de desfazer.** Ele só grava num domínio vazio. Domínio errado: leve ao programador. |
| `segredos` (6) | Sem comando de desfazer. O script nunca substitui; segredo de mais se apaga no painel do projeto (Edge Functions > Secrets), que agora é da IKCOUS. |
| `login` (7) | Sem comando de desfazer. O gancho nasce desligado, então nada deixa de funcionar. |
| **Caderneta** (8) | **Sem comando de desfazer.** A linha só muda pela porta `frota_mudar_estado` (um gatilho do banco recusa `UPDATE` direto, `estado-de-vida-da-loja.md`), e este roteiro não ensina a apagá-la. Linha com dado errado (ref, domínio): pare e leve ao dono. **Antes do passo 10 não há como pôr a loja para dormir nem encerrá-la:** `--adormecer` e `--encerrar` (assim como o `--acordar`) recusam a loja que ainda não tem canal de backend em `scripts/frota/canais-de-backend.json`, e é o cadastro do passo 10 que põe o canal lá (`estado-da-loja.mjs:23-24`, `:307-312`, `:450-453`). Então, antes do passo 10, a loja em preparo só **espera** ou **segue** até o passo 10; pelo desenho, uma loja em preparo parada não deve atrapalhar as outras (`DECISAO:73-76`), mas isso ainda não foi provado numa loja real. **Depois do passo 10**, o caminho que existe para tirar a loja de vez é `estado-da-loja.mjs --encerrar`, **só com a ordem escrita do dono** (`estado-da-loja.mjs:16`, `:319-326`). |
| **`endereco`** (9) | **Sozinho, e só para a reserva que esta execução acabou de fazer** (o pedido dela voltou aceito) e o porteiro não respondeu "adormecida" com o ref da loja: o comando apaga o endereço do projeto e só diz "desfeito" se a releitura provar (`nova-loja.mjs:1247-1274`, `:1388-1392`). **Endereço que já estava no projeto (retomada) o comando nunca apaga**, e **numa loja ativa nunca se tira o endereço** (tirá-lo tira a loja do ar; o comando responde NÃO "não mexe em loja ativa", `nova-loja.mjs:1396-1400`). **À mão** (**Vercel > o projeto da loja > Settings > Domains**, remover `<slug>.vercel.app`): só quando o resultado foi um INCERTO que pede isso **e a loja ainda está em preparo** (confira com `estado-da-loja.mjs --ver --loja <slug>`); a mensagem "não consegui provar que saiu" é a que manda tirar e repetir (`nova-loja.mjs:1268-1273`). Depois de tirar, repita o `endereco`: se o endereço não está mais no projeto, ele reserva de novo. **Antes de tirar, a loja tem de continuar adormecida na caderneta** (o endereço sem a caderneta é o que trava a frota). |
| **`cadastro`** (PR, 10) | O cadastro é só texto no repositório: **reverta o commit do PR** (`git revert`), como diz `cadastro-da-loja.mjs:117`. Isto não desfaz o que já foi feito fora do repositório (projeto, domínio, linha da caderneta). |
| `functions` (11) | Sem comando de desfazer. Numa loja sem venda, uma function errada se corrige publicando de novo: rodar `functions --aplicar` republica toda function cujo código no ar difere do commit. |
| **Acordar** (12) | **Pôr a loja para dormir de novo:** `node scripts/frota/estado-da-loja.mjs --adormecer --loja <slug> --ref <ref> --sha <release no ar agora> --motivo "por <nome>: <texto>"` e o Claude roda a instrução impressa pelo MCP (`estado-da-loja.mjs:14`, `:393`). Ela volta a ser "em preparo", fora do portão. |
| `criar-dona` (15) | **Sem comando de desfazer.** Conta com e-mail errado, numa loja sem venda: apague o usuário em Authentication > Users no painel do Supabase da loja e rode de novo. A senha provisória não se recupera: se perdeu, é apagar a conta e criar outra. |
| `primeira-admin` (16) | **Não tem desfazer pelo script.** Se a pessoa errada virou administradora, pare e leve ao dono. |
| `definir-dono` (17) | Dona errada numa loja nova: o conserto é o `trocar-dono`, seguindo o procedimento de [Trocar a dona](#trocar-a-dona--trocar-dono-raro-só-com-o-pedido-escrito). |
| `trocar-dono` | **Sem comando de desfazer.** Voltar à dona antiga é outra troca, com o mesmo procedimento. |

### Se o resultado for INCERTO

**INCERTO nunca é SIM.** O que fazer em cada passo novo (o resto está em cada passo):

- **`endereco-livre`:** repita. Só lê.
- **Caderneta (passo 8):** não rode o script de novo às cegas. Rode o SELECT do passo 8: uma linha
  `adormecida` com o ref certo = deu certo; nenhuma linha = a transação foi desfeita e pode rodar de
  novo; `23505` = pare.
- **`endereco` (passo 9):** repetir com o `--caderneta` certo **só confere** pelo porteiro e nunca
  desfaz nada. **Tirar o endereço em Settings > Domains e repetir** só no INCERTO "não consegui provar
  que saiu" (reserva desta execução). Nas respostas novas da retomada:
  - **NÃO "esta loja já está ativa; este comando não mexe em loja ativa":** pare, **não repita o
    `endereco` e não tire o endereço** (`nova-loja.mjs:1396-1400`).
  - **INCERTO "já estava no projeto antes desta rodada ... Nada foi tirado da Vercel":** rode
    `node scripts/frota/estado-da-loja.mjs --ver --loja <slug>` (o Claude roda o SELECT pelo MCP),
    olhe o painel da Vercel e **tire o endereço à mão só se a loja ainda está em preparo**
    (`nova-loja.mjs:1402-1405`).
  - Nunca deixe o endereço no projeto com a loja fora da caderneta.
- **Acordar (passo 12):** se a resposta do MCP se perdeu depois de rodar a instrução, rode o SELECT
  antes de repetir (o `estado` mostra se a loja já é `ativa`) e depois o `--depois-de-acordar`.
  Esse comando de verificação, quando sai `1`, **não é INCERTO: é CRÍTICO** (a loja está no ar com o
  banco atrasado) e pede conserto ou pôr a loja para dormir de novo (`estado-da-loja.mjs:393`).
- **`conferir` (passo 20):** o `depois-de-acordar` INCERTO é esperado na linha de comando real; veja o
  [passo 20](#passo-20--conferir).

## O que não está provado

Nada abaixo foi verificado em loja real. Cada item diz de onde vem o aviso e o que o resolve.

1. **Nenhuma loja real entrou por este caminho, e o roteiro inteiro nunca foi ensaiado de ponta a
   ponta** (B6). Hoje faltam o OAuth com escrita e o token por organização, que são do dono (0c a
   0e) (`DECISAO:217-219`, `CACA:15`). Consequência: o `--acordar` e o `--depois-de-acordar`, o
   `endereco` e o `conferir` **nunca rodaram numa loja de verdade**.
2. **Os passos novos foram escritos e testados com dublês.** A CLI da Vercel e a leitura da
   caderneta entram no teste como substitutos; só a linha de comando real liga a Vercel e o
   porteiro de verdade (`nova-loja.mjs:1126-1130`, `:4705-4709`, `:4950-4954`). O código de erro que
   a Vercel devolve para um endereço de outra conta está escrito à espera do **ensaio M2**
   (`nova-loja.mjs:933-937`); se vier outro código, o `endereco` responde um NÃO comum, não o
   "escolha outro nome".
3. **O SQL "nasce em preparo" tem prova num Postgres de teste, não no banco real.** Existe a prova
   viva `tests/banco/o-cadastro-da-loja-nasce-em-preparo-viva.cjs` (o SQL vem do próprio gerador, e
   roda como o MCP o roda), ligada ao CI em `.github/workflows/rpc-ci.yml:2084`. O próprio
   `tests/banco/LEIA-ME.md:129` diz que ela **não prova o banco onde a caderneta de produção mora**.
   Eu **não rodei** esse teste nem vi o resultado no CI.
4. **Que o portão não trava uma loja adormecida, com canal ou sem ele**, é leitura de código do
   sócio, nunca rodada (`DECISAO:206-208`). O próprio código do portão diz que a loja adormecida
   conta como fora do ar por decisão e não bloqueia (`publicar-release.mjs:26-30`), mas nenhum teste
   com loja nova real mostrou isso. Por isso este roteiro não afirma que "nenhuma outra loja é
   travada": diz que, pelo desenho, não deveria.
5. **Que o app de gestão (Cloudflare, fora deste repositório) não cobra nem avisa por causa de
   `estado = adormecida`** não foi verificado (`DECISAO:208-209`). Até conferir, o motivo "loja nova
   em preparo" é o que separa a loja nova da loja que parou de pagar.
6. **Se a sessão consegue escrever na caderneta pelo MCP.** Uma nota de 01/12 diz que o `execute_sql`
   foi negado num contexto, e a caderneta está de mudança para fora do banco antigo. Se não der para
   escrever, **nenhuma loja entra**, nem hoje: é dependência, não defeito desta ordem
   (`DECISAO:210-213`).
7. **Como o job novo da frota trata uma loja adormecida com canal** (a loja não deve contar como "de
   fora"): descrito, mas em branch e não juntado (`DECISAO:214-216`).
8. **O tempo real.** O tempo de nascimento do projeto, da instalação do banco e o total por loja
   (estimado em 15 a 30 minutos) **nunca foram medidos** (`CACA:71`, `:162`, `:171`). Quanto tempo o
   endereço novo leva até o porteiro responder também não: se ele responder tarde demais **na
   primeira rodada** (a que reservou), o `endereco` desfaz a reserva por desenho e o passo se repete;
   **na retomada** (o endereço já estava no projeto) o resultado é INCERTO, sem desfazer nada, e a
   conferência é à mão (passo 9).
9. **Limites de plataforma ainda sem teste:** o número de projetos por organização do Supabase (a
   documentação não publica), o ritmo de domínios da Vercel (duas páginas oficiais discordam, 100 por
   minuto ou 100 por hora) e o limite de domínios do Google (`CACA:36`, `:47`, `:60`, `:172`).
10. **O `depois-de-acordar` do `conferir` fica INCERTO** na linha de comando real, e `cadastro`,
    `marca` e `chave-do-plano` ficam NÃO: o comando de conferência não afirma "pronta para vender"
    sozinho (passo 20).
11. **O resto do que já constava:** a organização central existe, mas o `criar-projeto` ainda depende
    da autorização com escrita (passo 8 do plano); `marca` e `chave-do-plano` (A13 e A14) respondem NÃO
    de propósito e o gancho de e-mail depende do cadastro; a confirmação do e-mail não chega pelo
    serviço padrão do Supabase no modelo central (para a dona, o `criar-dona` resolve; para os
    clientes, só com o gancho ligado, [armadilha](#a-confirmação-do-e-mail-da-lojista-não-chega-lacuna));
    o escopo do segredo dos workflows só vale depois que o `medir-token-da-org.yml` der verde, e se
    ele disser "o segredo é amplo demais", nenhuma loja entra no cadastro.
