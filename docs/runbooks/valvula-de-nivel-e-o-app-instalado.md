# A válvula de nível e o app instalado — o que ela protege e o que NÃO protege

Lote Q, tarefa Q9 (02/12/2026). Nasceu da ressalva R1 da revisão do PR #2362 (a válvula de nível no
porteiro). Este texto é **caracterização**: descreve o que o código faz HOJE, preso por teste. Nada do
service worker nem do porteiro foi mudado para escrevê-lo.

Marcas usadas aqui:

- `Teste: ...` = existe teste que reprova se a frase for falsa. Todos estão em
  `tests/front/sw-valvula-de-nivel-o-app-instalado-continua-servindo-o-guardado.test.ts` (chamado
  "o teste Q9" abaixo), salvo quando outro arquivo vem nomeado.
- `NÃO VERIFICADO` = a frase vem da leitura do código ou de documentação, e **nenhum teste a prova**.
  O harness do service worker usa um Cache Storage falso (um `Map`) e um `Response` do Node; ele não
  é um Chrome nem um Safari. Nada aqui foi rodado em loja real nem em PWA instalado de verdade.

## Em uma tela

A válvula fecha **a porta de entrada**: o documento HTML, a ficha (`/identidade.json`) e o manifesto
que o porteiro serve, e nada que o matcher exclui (ver seção 3). Quem já tem a loja guardada no
aparelho entra por outra porta, a do cache do service worker, que a válvula não enxerga.

| Quem | O que acontece com a válvula FECHADA (banco abaixo do exigido) |
|---|---|
| Visitante sem nada guardado (1ª visita, aba anônima) | Recebe o 503 "Loja em atualização, volta em instantes." |
| App instalado, rota **nunca** visitada | Recebe o mesmo 503. O app guardado **não** abre no lugar, com 2 exceções (NÃO VERIFICADO, seção 2): rede que passa de 5 s, e rota "nova" por causa da query da URL. |
| App instalado, rota **já visitada** (inclusive recarregar) | **Abre a página guardada, como se nada tivesse acontecido.** O 503 é descartado. É a ressalva R1. "Visitada" é a URL exata, com query. |
| Arquivos do app (`/assets/*.js`, `sw.js`, `version.json`) | **Não passam pelo porteiro.** A válvula nunca os vê. |
| Chamadas ao banco (`/rest/v1/...`, `rpc/...`) | **Não passam pelo porteiro nem pelo service worker.** A válvula não as segura. |
| App instalado cujo service worker **atualiza** com a válvula fechada | O cache da versão anterior é **apagado** e a abertura seguinte recebe o 503 (proteção "por acidente", ver seção própria). |

Consequência para quem opera: a válvula **não é** uma trava de pedido. Cliente com o app já aberto ou
já visitado continua usando o que está guardado e continua falando com o banco. Para travar pedido de
quem já está dentro, o que existe é o modo manutenção da loja, que recusa no banco **só se a
migration `20261600000000` estiver no banco daquela loja** (sem ela, a manutenção só esconde a
vitrine de quem abre ou recarrega: [modo-manutencao-da-loja.md](modo-manutencao-da-loja.md), linhas
12-15 e 24-26).

## O que o 503 da válvula é, exatamente

`respostaEmAtualizacao` (`src/hospedagem/valvula-de-nivel.ts:113-135`): status 503,
`cache-control: no-store`, `retry-after: 30`, `x-ikcous-porteiro: em-atualizacao`, HTML com
`<meta http-equiv="refresh" content="30">` (a tela recarrega sozinha a cada 30 s).

- Teste: "o 503 que o porteiro manda com a válvula fechada" (status, os três cabeçalhos, o refresh e a
  frase, vindos do `atenderPorteiro` real, sem leitura do banco).
- O mesmo 503 sai para o documento, para `/identidade.json` e para `/manifest.webmanifest` (o porteiro
  decide antes de olhar o caminho: `src/hospedagem/porteiro.ts:1978-1987` e `:2208-2209`).
  Teste: "vale para o documento, para /identidade.json e para o manifesto".
- Quem decide que a loja fecha é `src/hospedagem/porteiro.ts:1519-1579`: só com a válvula ligada para o
  ref da loja, leitura **limpa** do nível e banco **menor** que o exigido. Qualquer falha de leitura
  serve a loja como hoje. Provado em `tests/front/valvula-de-nivel-no-fluxo.test.ts` (não repetido no
  teste Q9).

## O que o service worker faz com o 503, caso a caso

O service worker (`src/sw/sw.ts`) **não conhece** `em-atualizacao`. Ele só tem duas listas de motivos
do porteiro: as recusas **duradouras**, que apagam a página guardada (`sw.ts:563-568`:
`sem-loja`, `discorda`, `adormecida`, `encerrada`), e as falhas **passageiras**, que deixam a rota
nunca visitada abrir o app guardado (`sw.ts:596-599`: `banco-indisponivel`, `html-indisponivel`).
`em-atualizacao` não está em nenhuma, então cai no caminho "motivo desconhecido": a resposta passa como
veio e nada é apagado. O comentário em `src/hospedagem/porteiro.ts:590-595` registra que isso foi
decisão do sócio (02/12/2026: não mexer no SW).

### 1. Rota já visitada (inclui recarregar)

A navegação é **cache primeiro** (`sw.ts:918-981`): devolve a página guardada na hora; a rede só
revalida em segundo plano. O 503 chega nessa revalidação e **não faz nada**: não é "loja fora do ar"
(`sw.ts:932`), não é recusa duradoura (`sw.ts:939`), não é 200 (`sw.ts:948`). A página guardada fica
onde estava e nenhuma aba é avisada.

- Teste: "o SW abre a página GUARDADA (200), não o 503, e não a apaga nem avisa as abas". "Não
  avisa as abas" é provado por `postMessage` da aba nunca chamado; "não apaga" por a página seguir
  no cache e nenhuma gravação ter ocorrido. O teste da mesma resposta montada sozinha (sem o
  porteiro) repete o `postMessage` nunca chamado e a página guardada intacta.
- Teste: "recarregar (F5, e até cache: reload) repete: continua a página guardada" (3 aberturas
  seguidas, 3 vezes a guardada).
- Controle (o teste enxerga a diferença): "CONTROLE: com uma recusa DURADOURA do porteiro (sem-loja) a
  mesma montagem APAGA a página".
- Detalhe que importa: o service worker serve a página guardada **sem consultar nada sobre o banco**
  (o teste prova isso). Ele guarda o que veio com 200 e serve; não sabe com qual nível de banco a
  página foi feita. Que essa página guardada seja de uma versão **nova** do front é inferência pela
  leitura (acontece se o app atualizou antes de a válvula fechar); o teste não prova qual versão o
  cache tem, só que ele vence o 503.

### 2. Rota nunca visitada (navegação nova)

Sem página exata guardada, o service worker vai à rede (`sw.ts:983-1035`). O 503 volta com status
503, é devolvido **como veio** (`sw.ts:1034`) e **não é guardado** (só 200 é gravado:
`sw.ts:999-1003`). Mesmo com o app guardado (`/` com a ficha da loja) no aparelho, ele **não** abre:
só as falhas passageiras abrem (`sw.ts:1026`).

Duas exceções a "o app guardado não abre", **NÃO VERIFICADAS** (lidas no código; o teste Q9 não as
cobre):

- **Rede lenta:** se a rede passa de 5000 ms sem responder e há página guardada útil, o SW abre o
  guardado (`sw.ts:122` e `:748-768`, usado em `:1036`). Com a válvula fechada a rede costuma
  responder rápido (o 503 é barato), então isso só aparece com rede ruim de verdade.
- **"Visitada" é a URL exata, com query.** O app instalado abre por `/?source=pwa`
  (`start_url` em `src/config/manifestoBase.ts:34`). Se a cliente só visitou `/`, a primeira abertura
  pelo ícone conta como rota nova (cai no caso acima). Depois de abrir uma vez com 200, essa URL
  fica guardada e passa a ser "visitada".

- Teste: "primeira visita, cache vazio: a cliente recebe o 503 do porteiro como veio, e nada é
  guardado".
- Teste: "rota nova COM o app guardado (/ com ficha): o 503 também passa como veio — o app guardado NÃO
  abre".
- Controle: "CONTROLE: a falha PASSAGEIRA banco-indisponivel, na mesma montagem, ABRE o app guardado".
- Voltar sozinho: a tela de atualização recarrega a cada 30 s; enquanto fechada, repete o 503 e nunca
  grava nada; quando o porteiro volta a dar 200, ele é guardado. Teste: "recarregar a tela de
  atualização (meta refresh, 30 s) repete o 503 e nunca grava nada".
- Quando a válvula abre e a rota estava guardada, a revalidação troca a página velha pela nova na
  visita seguinte. Teste: "quando a válvula abre (o porteiro volta a dar 200), a revalidação troca a
  página guardada pela nova".

### 3. Arquivos do app (`/assets/*`)

O porteiro **nem recebe** esses pedidos: `config.matcher` (`middleware.ts:82-88`) deixa de fora
`assets/`, `sw.js`, `version.json`, `index.html`, `registerSW.js`, `workbox-*.js`, os ícones e as
demais pastas públicas. Teste: "vale para o documento, ... asset e arquivos de raiz do build NEM
CHEGAM ao porteiro (matcher)"; regra do matcher em `tests/front/porteiro-matcher.test.ts` e
`tests/front/porteiro-middleware-matcher.test.ts`.

No service worker, asset é cache primeiro com revalidação (`sw.ts:1109-1173`): devolve o guardado e
regrava com o que o servidor tem agora, **sem olhar o banco**.

- Teste: "asset JÁ guardado: o SW devolve a cópia guardada na hora".
- Teste: "asset: o SW NÃO consulta a válvula ... uma versão nova do arquivo entra no cache sem olhar o
  banco".
- Teste: "asset NÃO guardado e com 503 na rede: o 503 passa como veio e não é guardado".

### 4. Chamadas ao banco (`/rest/v1`)

O service worker **não intercepta** pedido a `*.supabase.co` que não seja foto pública do Storage
(`sw.ts:1062-1064`) nem qualquer pedido de outra origem (`sw.ts:1107`): sem `respondWith`, sem leitura
nem gravação de cache, o navegador busca sozinho.

- Teste: "https://...supabase.co/rest/v1/rpc/nivel_do_banco ... não intercepta" (e
  `rest/v1/produtos`, e `rpc/criar_pedido`).
- Teste: "banco em domínio PRÓPRIO (outra origem que não *.supabase.co): também fica de fora".

Isso é bom (resposta de banco nunca é guardada) e é o motivo de a válvula não proteger o pedido: o
front fala com o banco por fora do porteiro. NÃO VERIFICADO: que, em produção, nenhum pedido ao banco
passa pelo endereço da loja (a leitura do código diz que não; não foi medido tráfego real).

### 5. Atualizar o próprio service worker com a válvula fechada

- O navegador busca `/sw.js` e o app sonda `/version.json` direto no servidor estático: os dois estão
  **fora** do matcher, então a válvula **não impede** o app instalado de descobrir e baixar a versão
  nova. Teste: "sw.js e version.json não passam pelo porteiro (matcher)".
- O arquivo do service worker só **chama** `skipWaiting` ao receber a mensagem `SKIP_WAITING`
  (`sw.ts:1195-1198`; é a única chamada do arquivo). Teste: "o arquivo do SW só CHAMA skipWaiting ao
  receber a mensagem SKIP_WAITING". Isso **não** quer dizer que o worker novo só ativa por mensagem:
  o navegador também ativa o worker em espera quando nenhuma janela do app antigo está aberta
  (NÃO VERIFICADO aqui). Quem manda a mensagem, pela leitura: `src/lib/recuperacao-chunk.ts:356`,
  `src/pwa-sentinel.ts` (via `assumirServiceWorkerNovoERecarregar`) e, citados em comentário,
  `src/lib/atualizacao/exclusao-de-instalacao.ts` e `src/lib/recarga-de-aba-que-falhou.ts`. O aviso de
  atualização usa `updateServiceWorker` em `src/hooks/useUpdateCheck.ts` (esse arquivo nem contém a
  string `SKIP_WAITING`). NÃO VERIFICADO: o que cada um faz na prática. Pela leitura, nenhum deles lê a
  válvula.
- Quando ele ativa com o porteiro respondendo 503 em `/`: o `install` não guarda `/` (`sw.ts:385`:
  só guarda resposta ok), mas o `activate` **apaga os caches da versão anterior com o cache novo
  completo** (`sw.ts:482-515`; o comentário em `sw.ts:497-502` diz que a versão nova vale mesmo sem a
  página inicial). Com o cache novo **incompleto**, o `activate` mantém os antigos (`sw.ts:487-494`).
  O teste usa manifesto de precache vazio (`__WB_MANIFEST: []`), então só cobre o caso "completo". As
  gavetas de fotos e da ficha da loja ficam. A abertura seguinte de uma rota que a cliente já tinha
  visitado não acha mais página guardada e recebe o 503.
  Teste: "install + activate com o `/` em 503 `em-atualizacao`: nada novo é guardado em `/`, mas o
  cache da versão ANTERIOR ... É APAGADO".
- Leitura em uma frase: **atualizar o app com a válvula fechada protege (por acidente); ficar na
  versão que já estava guardada não protege.** O risco da R1 é o app instalado que já está na versão
  nova (atualizou **antes** de a válvula fechar) e usa o cache que tem.

### 6. Ainda NÃO VERIFICADO

- Recarga forçada (Ctrl+Shift+R) e "limpar dados do site": a expectativa é que a recarga forçada
  pule o service worker e a cliente veja o 503, mas isso é comportamento do navegador, não do código
  deste repositório. Nenhum teste cobre.
- Navegador real: Cache Storage verdadeiro, PWA instalado no celular, iOS. O harness é um duplo.
- `/identidade.json` e `/manifest.webmanifest` vão direto ao porteiro, sem o service worker
  (`sw.ts:892` e `sw.ts:897`); o teste Q9 prova só o lado do porteiro (503). O lado do service worker
  está em `tests/front/sw-identidade-json-vai-direto-a-rede.test.ts:145` ("com a ficha VELHA
  ('manutenção') guardada, o SW não responde do cache nem busca por conta própria"), não neste. O
  manifesto fica de fora desse arquivo: sua passagem direta à rede é a leitura de `sw.ts:897` mais o
  teste "com rede lenta e manifesto antigo guardado" de `tests/front/sw-fetch.test.ts`.
- O matcher foi provado como regex nativa, não pelo compilador de rotas da Vercel
  (`tests/front/porteiro-matcher.test.ts`, cabeçalho).
- Vários servidores do porteiro ao mesmo tempo: cada instância guarda a decisão por conta própria
  (`src/hospedagem/porteiro.ts:1978`), então a válvula pode fechar e abrir em momentos diferentes
  para visitantes diferentes dentro de uns 60 s.

## Procedimento seguro para LIGAR a válvula em uma loja

Ordem importa e cada passo tem um jeito de saber se deu certo. A válvula nasce **desligada**
(`IKCOUS_VALVULA_DE_NIVEL` vazia ou sem o ref: `valvula-de-nivel.ts:39-44`); sem o ref da loja, nada
muda.

**Passo 0 — a função existe no banco da loja?** A válvula lê `public.nivel_do_banco()`. Essa função
vem da migration `20261694000000_o_banco_diz_o_seu_nivel.sql` (e o rollback dela), que está na base
do repositório desde o PR #2359. Ela foi aplicada em IKCOUS/CAF e Savy em 02/12/2026 (fonte: PR
#2366, não reconferida aqui). **As outras lojas ainda precisam deste passo.** Sem a função, o
porteiro trata a falha como "como hoje" (`porteiro.ts:1001-1005`) e a válvula **fica ligada sem
proteger nada, sem avisar**. Confira primeiro, no painel do Supabase **daquela loja**: menu **SQL
Editor**, cole a consulta e clique em **Run**:

```sql
SELECT to_regprocedure('public.nivel_do_banco()') IS NOT NULL AS tem_a_funcao;
```

Esperado: `true`. Se for `false`, pare: a migration entra antes (ela é aditiva; cada loja pela
rotina de migrations da casa).

**Passo 1 — a conferência R2 (obrigatória, ressalva da revisão do PR #2362).** Pegue o número
exigido pelo código que está no ar: abra `src/hospedagem/nivel-exigido.json` **no commit (SHA) que
está publicado** (o espelho em TypeScript é a constante `NIVEL_EXIGIDO`, `nivel-exigido.ts:13`). No
**SQL Editor do Supabase daquela loja** (mesmo caminho do Passo 0), troque o texto entre `<` e `>`
pelo número e clique em **Run**:

```sql
SELECT public.nivel_do_banco() AS banco,
       public.nivel_do_banco() >= <NIVEL_EXIGIDO do SHA no ar> AS em_dia;
```

- `em_dia = true`: pode ligar. A loja continua abrindo normalmente.
- `em_dia = false`: **não ligue.** Ligar agora fecha a loja na hora para quem não tem nada guardado
  (e deixa aberta para quem tem, ver acima). Aplique as migrations que faltam primeiro.
- `banco` vazio (`NULL`): a válvula lê isso como "não sei" e **não protege**. Não ligue achando que
  está protegido.

Duas leituras que o número não dá (ver o cabeçalho da migration, seção 3): ele é o **maior** número
registrado, não "todos até ali", então `em_dia = true` não prova que nenhuma migration do meio ficou
de fora (essa conferência continua sendo a do `conferir-banco`); e o exigido **sobe a cada
migration que o app novo exige** (`node scripts/frota/nivel-exigido.mjs --escrever`). Ele NÃO é igual
ao nível da função: hoje `nivel-exigido.json:2` e `nivel-exigido.ts:13` valem `20261696000000`
(a função é a `20261694000000`). Uma loja cujo `nivel_do_banco()` ainda é `20261694000000`, com a
válvula ligada, recebe **503 "Loja em atualização"**. Só ligue a válvula depois de conferir `em_dia`
(este Passo 1) em **cada** loja, com o número do SHA que está no ar. NÃO VERIFICADO em banco real: é
leitura do código e do cabeçalho da migration.

**Passo 2 — ligar.** No painel da Vercel: o projeto da loja, depois **Settings**, **Environment
Variables**, escopo **Production**. Acrescente o ref da loja à variável `IKCOUS_VALVULA_DE_NIVEL`
(vários refs separados por vírgula ou espaço). O ref são as 20 letras minúsculas do começo do
endereço do banco da loja: em `https://abcdefghijklmnopqrst.supabase.co` o ref é
`abcdefghijklmnopqrst` (também aparece no painel do Supabase daquela loja, em **Project Settings**,
**General**, "Reference ID"; NÃO VERIFICADO o nome exato do menu na versão atual do painel). Não existe valor
"todas" (`valvula-de-nivel.ts:37`), e ref com maiúscula, prefixo ou sufixo **não liga**
(teste: `tests/front/valvula-de-nivel-no-fluxo.test.ts`, "válvula DESLIGADA", linhas com ref malformado).
Uma loja por vez. Credencial é de quem tem o painel da Vercel; este texto não pede nem guarda
nenhuma.

NÃO VERIFICADO: que a Vercel só aplica a variável a partir de uma publicação **nova** (é o
comportamento documentado da plataforma, não algo que este repositório prova). Conte com
republicar, e então com até ~60 s para o porteiro de cada instância renovar a ficha que já tinha
(`CACHE_FRESCO_MS`, `porteiro.ts:1168`; `:1949-1957`).

**Passo 3 — conferir que pegou, de fora do aparelho da cliente.** Use uma máquina que nunca abriu a
loja (sem service worker), ou `curl.exe`:

```powershell
curl.exe -s -D - -o NUL "https://ENDERECO-DA-LOJA/"
```

- Banco em dia: `HTTP/... 200` e `x-ikcous-porteiro: ok`.
- Banco atrás: `HTTP/... 503`, `x-ikcous-porteiro: em-atualizacao` e `retry-after: 30`.

**Repita o comando 2 ou 3 vezes, com uns 30 s de intervalo.** Cada instância do porteiro guarda a
decisão por conta própria e por até ~60 s (seção 6), então uma resposta só não prova nada: você pode
ter caído numa instância que ainda não renovou.

**Não confira abrindo a loja no seu próprio navegador ou celular que já visitou a loja:** é
exatamente o caso em que a página guardada abre e esconde o 503 (tabela do começo).

**Passo 4 — se a loja fechou e não devia.** Desligue (abaixo) e confira o Passo 1 de novo antes de
religar.

## Como DESLIGAR

1. Tire o ref da loja da variável `IKCOUS_VALVULA_DE_NIVEL` (ou esvazie a variável) e republique.
2. Desligada, o porteiro faz as mesmas chamadas e devolve os mesmos bytes de antes, sem ler o nível
   (`tests/front/valvula-de-nivel-no-fluxo.test.ts`, "válvula DESLIGADA: o mesmo número de chamadas
   e a mesma resposta de hoje").
3. A decisão "em atualização" fica guardada por host por **60 s**
   (`CACHE_EM_ATUALIZACAO_MS`, `porteiro.ts:1192`); depois disso a loja volta.
4. Quem estava vendo a tela de atualização volta sozinho: ela se recarrega a cada 30 s e, ao vir 200,
   o service worker grava a página (testes da seção 2).
5. Confira como no Passo 3: `200` com `x-ikcous-porteiro: ok`.
6. **Antes de desfazer a migration da função** (`rollback-manual-20261694000000...`), desligue a
   válvula: com a função ausente o porteiro trata como "como hoje" e nada quebra, mas a proteção
   some sem aviso (cabeçalho da migration, seção 9).

## Proposta de conserto (NÃO implementada) — a conta dos dois lados

O que está acima é o estado de hoje. Nenhuma das opções abaixo foi feita: o sócio decidiu em
02/12/2026 não mexer no service worker, e isso é decisão de produto, não minha.

**Opção A — o service worker passa a tratar `em-atualizacao` como recusa duradoura** (uma linha na
lista de `sw.ts:563`).

1. Melhora: o app instalado deixa de abrir a página guardada de uma loja cujo banco está atrás; a cliente
   passa a ver "Loja em atualização" na abertura seguinte à primeira revalidação.
2. Pode piorar: a vitrine guardada de **toda** cliente daquela loja é apagada por causa de um atraso
   de banco; sem internet, o app guardado deixa de abrir até a loja voltar. A abertura **de agora**
   ainda vem do cache (`sw.ts:937`, a recusa só vale da próxima). Se a leitura do nível errar para o
   lado "abaixo", a válvula falha fechada para todos de uma vez.
3. Conserto da piora: a página volta a ser guardada sozinha na primeira visita com 200 (provado, seção
   2); a leitura só fecha com leitura limpa (`valvula-de-nivel.ts:71-84`). O custo real é o offline
   durante a janela.
4. Bem maior que não pode ser sacrificado: o que já funciona, que é a loja vender. Troca possível:
   segurar o pedido no banco (modo manutenção, abaixo) em vez de esconder a vitrine.

**Opção B — usar a trava que já existe no banco** para o caso urgente (loja atrasada): ligar a
manutenção da loja, que recusa pedido novo no banco, vale para o app instalado e já tem roteiro em
[modo-manutencao-da-loja.md](modo-manutencao-da-loja.md#correção-urgente-com-loja-atrasada-passo-a-passo).
Depende da migration daquela trava estar no banco da loja. NÃO VERIFICADO em loja real.

Minha leitura (não é decisão): a R1 só pesa quando a válvula **fecha de fato**, e isso acontece
sempre que o banco da loja está abaixo do `NIVEL_EXIGIDO`. Hoje o exigido (`20261696000000`) é
maior que o nível da função (`20261694000000`), então ligar **não é inofensivo** numa loja que
ainda não recebeu as migrations até ele: ligue só depois de conferir `em_dia` (Passo 1). Reavalie a
opção A quando houver loja atrasada de verdade com a válvula ligada.

## Fontes

- `src/sw/sw.ts`: `:563-568`, `:596-599`, `:850-1198` (fetch), `:377-394` (guarda `/` no install),
  `:482-517` (activate).
- `src/hospedagem/valvula-de-nivel.ts`, `src/hospedagem/porteiro.ts` (`:1519-1579`, `:1949-1987`,
  `:2083-2085`, `:2208-2209`), `middleware.ts:82-88`, `src/hospedagem/nivel-exigido.json` e `nivel-exigido.ts:13`,
`src/config/manifestoBase.ts:34`.
- Testes: o teste Q9 (nome no topo), `tests/front/valvula-de-nivel-no-fluxo.test.ts`,
  `tests/front/porteiro-matcher.test.ts`, `tests/front/porteiro-middleware-matcher.test.ts`.
- PR #2362 (a válvula, ressalva R1/R2), PR #2359 (a função `nivel_do_banco`, já na base) e PR #2366
  (aplicação nas lojas e novo `nivel-exigido.json`; em CI quando isto foi escrito).
