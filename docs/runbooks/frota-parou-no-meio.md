# A frota parou no meio — o que fazer quando o resumo diz "ATENÇÃO — precisa de você"

Escrito em 02/12/2026 (LOTE Q, tarefa Q5), para o Gabriel e para o Claude que conduz a frota. O texto
vem da leitura do código no topo da Q4 (`0eaacee44`); cada afirmação traz `arquivo:linha`. Quando o
código não prova uma coisa, ela está na seção [O que NÃO está provado](#o-que-não-está-provado).

> ⚠ NÃO VERIFICADO EM FROTA REAL. A frota real nunca rodou o caminho da quarentena nem o do alerta.
> O que está aqui sai do código e dos testes dele, não de uma publicação de verdade.

Este roteiro complementa o [roteiro da publicação](producao-unica-fonte.md) (passos 1 a 4, códigos de
saída 0 a 5, `--resolver`, `resolucoes`, tag `frota-parar-…`). Onde os dois falam da mesma coisa, o da
publicação manda.

## Em uma tela

- **A frota** é o conjunto de lojas que recebe cada versão nova do app. Uma publicação leva a versão a
  todas, uma por vez (algumas ao mesmo tempo).
- **Se uma loja não termina, a frota para ou deixa ela de lado.** O job (a tarefa que o GitHub roda)
  fica **vermelho de propósito**: o e-mail de "run vermelho" do GitHub é o único aviso que existe
  (`scripts/frota/orquestrador/alerta-ao-dono.mjs:6-10`; este módulo não manda mensagem nenhuma).
- **O app novo NÃO é promovido** enquanto houver loja sem a versão: a promoção só acontece quando
  todas as lojas terminam bem (`alerta-ao-dono.mjs:113`).
- **Nada se perde.** Rodar de novo continua de onde parou; o que já terminou não é refeito
  (`scripts/frota/orquestrar-release.mjs:84`, `scripts/frota/orquestrador/frota.mjs:61-63`).

## 1. O que é o bloco "ATENÇÃO — precisa de você"

É o primeiro bloco do resumo do job (aba **Summary** do run no GitHub)
(`scripts/frota/frota-no-job.mjs:1878-1887`). O que o dono lê no job é a aba Summary: o `resumo.md` do job
fica na pasta do runner e não vai no artefato: a lista do artefato é `diario.json`, `livro.json`,
`logs/` e o manifesto (`frota.yml:56-59`); `frota-no-job.mjs:2329-2330` só mostra onde o `resumo.md` é
gravado. No caminho antigo o
bloco abre o `resumo.md` da pasta de `--saida` (`scripts/frota/orquestrador/resumo.mjs`), e o desfecho
local do job é o `frota-job.md` (`producao-unica-fonte.md:202-204`).
Ele diz, nesta ordem (`alerta-ao-dono.mjs:110-169`):

1. **O app novo NÃO foi promovido** e por que o job está vermelho.
2. **O que parou:** quantas lojas e quais (até 10 na lista, depois "… e mais N", linhas 118-125).
3. **Por quê:** uma frase por causa (seção 2 abaixo).
4. **O que já foi feito:** quantas lojas já terminaram, quantas nem abriram (linhas 133-156).
5. **O que fazer agora:** abrir a parte de cada loja que parou (ela traz o conserto), seguir este
   roteiro e rodar de novo a linha que o bloco mostra (linhas 158-167).

**Quando o bloco aparece.** Só quando a quarentena está ligada (seção 5) e (a) o disjuntor geral
fechou a janela ou (b) sobrou loja em quarentena (`alerta-ao-dono.mjs:87-89`). Com a quarentena
**desligada** (hoje) o bloco **não aparece**: o código nem entrega a ele os dados
(`frota.mjs:857-858`). Nesse caso a frota continua parando na primeira loja que falha, como sempre, e
o resumo traz a seção "Lojas que PARARAM" com o conserto de cada uma (`frota-no-job.mjs:1924-1950`) e
a saída 1 (ou 3, se houver disparo sem desfecho pendente no diário (`INCERTO`, `LIMITE`, `RAMO_ANDOU` ou `RESOLVER_A_MAO`): `orquestrar-release.mjs:334`). Quem lê um job vermelho sem o
bloco segue as seções 3 e 4 do mesmo jeito.

O job também fica vermelho (saída 1, ou 3 nas mesmas condições) sem o bloco quando a janela de 270 minutos fecha antes de abrir
todas as lojas: as não abertas ficam `NAO_ABERTA` e o resumo diz "A janela de lojas novas FECHOU"
(`frota-no-job.mjs:148-150`, `1902-1906`).

## 2. Por que a frota parou — as causas, o que fazer, o que não fazer

O "Por quê" do bloco é uma destas frases (`alerta-ao-dono.mjs:34-47, 62-76`). Quem decide é o
**disjuntor geral** (`scripts/frota/orquestrador/disjuntor-geral.mjs`), que a cada loja que para
olha todas as paradas até ali e responde "a frota segue" ou "a janela fecha"
(`frota.mjs:794-831`). Resposta que não se entende, ou erro dele, **fecha** a janela (`frota.mjs:822-829`).

Regra geral para todas as causas: **não cancele o run** do GitHub e **não rode a frota de novo sem
entender a causa**. Cancelar no meio de um apply deixa o banco em estado incerto
(`producao-unica-fonte.md:265-266`). Para parar de verdade, use a tag `frota-parar-…`
(`producao-unica-fonte.md:265-284`).

### 2.1 Mesmo erro em 2 ou mais lojas (`MESMO_ERRO`)

- **O que aconteceu.** O mesmo código de parada, na mesma etapa, apareceu em 2 lojas ou mais
  (`disjuntor-geral.mjs:264-277`). Isso é sinal de problema geral (da versão ou do ambiente), não de
  azar de uma loja. Abre mesmo com poucas lojas paradas.
- **Quem age.** O Claude que conduz investiga **a causa comum** (o que as lojas têm igual: a
  migration, a function, o GitHub). O Gabriel só é avisado e decide se a publicação espera.
- **Não faça.** Não resolva as lojas uma a uma com `rodou` só para destravar; não rode de novo
  esperando que dê certo na segunda.

### 2.2 Mais lojas paradas que o limite (`TETO`)

- **O que aconteceu.** As lojas paradas por causa **delas mesmas** passaram do teto: o maior entre
  `tetoDeLojas` e `tetoPercentual` % das lojas do job (`disjuntor-geral.mjs:279-292`). Hoje: 3 lojas
  ou 5 %, o que for maior (`scripts/frota/politica.json:42`). Exemplo do próprio código: 3 em 20 lojas
  ainda segue, 4 fecha (`disjuntor-geral.mjs:31-32`). Adormecidas e lojas de teste não entram na conta
  (`disjuntor-geral.mjs:31-34`).
- **Quem age.** O Claude trata a causa de cada loja (seção 3). Muitas lojas ruins ao mesmo tempo
  costuma ter uma raiz só: procure primeiro o que elas têm em comum.
- **Não faça.** Não suba o teto no `politica.json` para "passar": o teto é a trava que diz que o
  problema deixou de ser de uma loja só.

### 2.3 Parou uma loja protegida (`PROTEGIDA`)

- **O que aconteceu.** Parou o canário, a IKCOUS ou a Savy (`disjuntor-geral.mjs:255-262`; as duas
  últimas vêm de `politica.json › lojasQueNuncaDormem`, linhas 8-11). Qualquer falha nelas fecha a frota.
- **Quem age.** O Claude, com o Gabriel avisado. O canário e a IKCOUS são a loja de desenvolvimento:
  o conserto passa pelo passo 3 do roteiro da publicação.
- **Não faça.** Não tente "deixar de lado" essas lojas: a quarentena nunca vale para elas (seção 7).

### 2.4 Falha que atinge a frota inteira (`SISTEMICO`)

- **O que aconteceu.** O motivo da parada é de um tipo que não é de uma loja só: por exemplo o limite
  de disparos do GitHub (`LIMITE`), a recusa do disparo, o topo da base que andou (`RAMO_ANDOU`), a
  trava de texto do SQL (`TRAVA_DE_TEXTO`), apply repetido (`REAPLICAR`) ou o portão que parou
  (`PORTAO_PAROU`) (lista fechada em `disjuntor-geral.mjs:64-73`; frase em `alerta-ao-dono.mjs:39-40`).
  **Uma loja basta** para abrir.
- **Quem age.** O Claude. O conserto de cada loja está no bloco **"Conserto"** do resumo
  (`frota-no-job.mjs:1939-1947`). Só o `RAMO_ANDOU` tem trecho próprio no roteiro da publicação:
  ninguém junta PR nem empurra commit na base (`producao-unica-fonte.md:295-301`). `LIMITE`,
  `TRAVA_DE_TEXTO`, `REAPLICAR`, `PORTAO_PAROU` e `DISPARO_RECUSADO` não aparecem naquele roteiro
  (conferido por busca).
- **Não faça.** Não rode de novo em loop.
  - `RAMO_ANDOU`: um run nasceu em outro commit (`disparar.mjs:312-318`), então ele é `INCERTO`
    (`loja.mjs:513-516`), pede um humano (`diario.mjs:131-136`) e a saída é 3
    (`orquestrar-release.mjs:334`). **Confira esse run no Actions** (seção 2.5 e saída 3). O `sha`
    antigo deixou de ser o topo e o `frota.yml` o recusa (`frota.yml:165`; o caminho antigo também
    recusa, com saída 2, `producao-unica-fonte.md:89-91`). A saída é **versão nova no topo novo**,
    como na seção 6 (`producao-unica-fonte.md:245`). **Não rode de novo com o mesmo `sha`.**
  - `LIMITE`: o disparo que bateu no limite fica no diário como `LIMITE` e **pede um humano**
    (`diario.mjs:94, 127-133`). Na rodada seguinte a loja para com `RESOLVER_A_MAO`
    (`loja.mjs:34, 367-374`) até alguém resolver o disparo. Então: **espere a cota do GitHub
    voltar e rode de novo levando a resolução do disparo em `resolucoes` (campo só do dono, entrada do
    próprio disparo que roda de novo, `frota.yml:109-113`; `frota-no-job.mjs:1836`).**
    O `como` é `nao-rodou`, porque no `LIMITE` nada foi criado (`disparar.mjs:29`). Se o disparo era
    um apply de migration, o `nao-rodou` só é aceito com a prova (ficha "a" negativa e ledger sem os
    arquivos, `diario.mjs:653-700`; `producao-unica-fonte.md:126-133`).

### 2.5 Tipo de falha que o sistema não conhece (`DESCONHECIDO`)

- **O que aconteceu.** O código de parada não está na lista de "só dessa loja" nem na dos "da frota
  toda" (`disjuntor-geral.mjs:248-253`). Por segurança vale como problema geral. A regra é de
  propósito: classificar um código como "só da loja" é decisão explícita, nunca o padrão
  (`disjuntor-geral.mjs:46-48`). Entram aqui, por exemplo, `DISPARO_INCERTO`, `RUN_INCERTO`,
  `RUN_ALHEIO`, `SEM_PROGRESSO` e `FROTA_PAROU` (`disjuntor-geral.mjs:40-48`).
- **Quem age.** O Claude lê o código no detalhe técnico do bloco e na parte da loja e decide o que é.
  Se o código mostrar sempre o mesmo problema local, a lista `LOCAIS` do disjuntor é que muda, com
  revisão (não por improviso na hora).
- **Não faça.** Não resolva como se fosse conhecido. `DISPARO_INCERTO`/`RUN_INCERTO` podem significar
  que um run nasceu: **confira o Actions antes de rodar de novo** (saída 3, `producao-unica-fonte.md:250-257`).

### 2.6 A proteção automática não conseguiu decidir

- **O que aconteceu.** O disjuntor recebeu dado torto (lista de lojas inválida, canário ausente, a
  mesma loja duas vezes…), respondeu algo que não se entende ou lançou erro. A frase do bloco é "a
  proteção automática não conseguiu decidir com segurança… a frota parou"
  (`alerta-ao-dono.mjs:44-45, 75`; casos: `disjuntor-geral.mjs:186-239`, `frota.mjs:372-391, 822-829`).
- **Quem age.** O Claude. Isto é defeito do **programa da frota**, não de uma loja: o resumo mostra o
  "Detalhe técnico" (`alerta-ao-dono.mjs:127-131`).
- **Não faça.** Não religue nem desligue a quarentena para contornar. Registre o detalhe técnico e
  trate como bug da frota antes de seguir.

### 2.7 Sem disjuntor aberto, só lojas em quarentena

Se o bloco diz "o problema é só dela" ou "só de cada uma delas", o disjuntor **não** abriu: a frota
seguiu com as outras e deixou essas lojas de lado (`alerta-ao-dono.mjs:62-66`). É o caso da seção 6.

**Estado `ERRO` (exceção ao rodar uma loja).** Quando a loja lança um erro, o estado dela é `ERRO`, e
ela fecha a janela direto, sem passar pelo disjuntor geral (`frota.mjs:696-703, 794-796, 840-842`). Pela leitura do código, nesse
caminho o `disjuntorGeral` fica `null`, e o bloco ATENÇÃO pode dizer **"A frota não parou"** sem listar
essa loja (ou nem aparecer) (`alerta-ao-dono.mjs:87-89, 152-155`). **Se o alerta disser que a frota não
parou mas o job está vermelho com estado `ERRO`, confie no Summary "Lojas que PARARAM" e não no
alerta.**

> REVISAR quando a correção do Q4 subir: o defeito está em correção em outra branch
> (`claude/lote-q-alerta-ao-dono`). Depois dela, confira esta seção e apague este aviso se o alerta já
> listar a loja em `ERRO`. Até lá, o conselho acima vale com ou sem a correção.

## 3. Ver quais lojas pararam e o conserto de cada uma

1. **No GitHub:** repositório, aba **Actions**, workflow **Frota das lojas**, o run vermelho, aba
   **Summary**. O bloco ATENÇÃO lista as lojas (ref de 20 letras e nome). Mais abaixo vêm, nesta
   ordem, **"Alertas"** (quando há), **"Lojas que PARARAM"** e, quando há, **"Fora do ensaio"** e
   **"Não abertas"** (`frota-no-job.mjs:1907-1967`).
2. **Em cada loja parada** o resumo traz: o estado e o motivo, a **Versão** em que ela ficou
   (`RELEASE` = já na nova, `PARCIAL` = recebeu parte, `ANTERIOR` = nada dela foi gravado,
   `frota.mjs:75-82`), o detalhe, a linha **"Em quarentena: a frota seguiu sem esta loja"** quando
   é o caso (`frota-no-job.mjs:1933-1934`) e o **Conserto** num bloco de código
   (`frota-no-job.mjs:1939-1947`).
3. **O conserto é só texto: nada foi executado** (`frota.mjs:300-307`). Ele traz o motivo, o
   disparo que o passo pede, o caminho de volta das functions quando há, e as linhas para **destravar**
   (`frota.mjs:308-344`). Leia o motivo, entenda a causa, e só então use o comando.
   **Cuidado:** o Conserto pode trazer um `gh workflow run` de apply de migration ou de backfill do
   ledger (`frota.mjs:316-324`), que **gravam no banco de uma loja real**. O backfill do ledger **é
   com o dono** (`producao-unica-fonte.md:132-133`). E um apply manual no meio do job, por cima dele,
   **desmancha a conta do job**: um apply de fora vence a prova (`producao-unica-fonte.md:289-294`).
   Não cole um desses comandos sem entender a parada e sem o dono saber.
4. **Resolver o que o diário trava.** `RESOLVER_A_MAO` e `FALHA_ANTERIOR` só se destravam depois de
   conferir o run no Actions e anotar como foi; rodar de novo sem isso repete a parada
   (`loja.mjs:34-39`; `producao-unica-fonte.md:115-133`). No job, a anotação vai no campo
   `resolucoes`, que é **entrada do próximo disparo** (o que roda de novo), não um passo à parte antes
   dele (`frota.yml:109-113`), e **esse campo é só do dono**, nunca de agente
   (`producao-unica-fonte.md:216-228`; `frota-no-job.mjs:1836-1837`). O Claude prepara a linha e
   guia; quem dispara é o Gabriel. Apply de migration só se resolve com prova
   (`producao-unica-fonte.md:126-133`).
5. **Os códigos de saída** do job são os do roteiro da publicação: 1 parou, 2 entrada recusada, 3
   incerto (confira o Actions antes de tudo), 4 pausa do login, 5 suspeita de vazamento
   (`orquestrar-release.mjs:180-187`; `producao-unica-fonte.md:234-264`). **Saída 5: pare tudo e
   avise o dono antes de qualquer outra coisa.**

## 4. Como rodar de novo (continua de onde parou) e quando

- **A linha vem pronta** no bloco ATENÇÃO e no fim do resumo ("Rodar de novo"): é um
  `gh workflow run frota.yml … -f sha=… -f sha_anterior=… -f canario_prova=… -f em_voo=…`
  (`frota-no-job.mjs:2018-2025, 2274`). Cole como veio. Se o login já foi conferido, junte
  `-f login_conferido=sim` (`frota.yml:79, 101-108`; `producao-unica-fonte.md:259-260`).
- **Caminho antigo** (IKCOUS, Savy e lojas fora da org): a retomada é o comando
  `node scripts/frota/orquestrar-release.mjs --sha … --deployment … --saida …`, com os mesmos
  argumentos (`orquestrar-release.mjs:564-578`; `producao-unica-fonte.md:113-114`). Nesse caminho o
  destravar é o `--resolver` (`producao-unica-fonte.md:115-133`).
- **AVISO: não clique em "Re-run" no GitHub.** São dois casos diferentes:
  - **(a) Clicar em Re-run** é recusado na hora, no primeiro passo do `frota.yml` ("so a primeira
    tentativa roda; re-run e recusado sempre, dispare de novo", `frota.yml:161`;
    `producao-unica-fonte.md:302-303`). O conserto é **disparar de novo**, com o comando de retomada.
  - **(b) `RERUN_SEM_ARTEFATO`** é outra recusa, de um disparo **seguinte** da mesma versão. Só sai
    se existe um run da versão com `run_attempt` maior que 1 e **sem** artefato `-t1` válido
    (`scripts/frota/orquestrador/job/restauracao.mjs:265-285`, regra 6 no cabeçalho, linhas 76-93).
    Só nesse caso a saída é **um commit novo na base** (`producao-unica-fonte.md:242-246`). O próprio
    cabeçalho diz que a premissa de o GitHub manter o `-t1` depois de um re-run **não foi verificada**.
- **O mesmo `sha`.** O novo run restaura o diário e o livro do run anterior **da mesma versão**
  (artefato com retenção de 7 dias, `.github/workflows/frota.yml:60-63`). Por isso run em voo é
  esperado e apply nunca se repete (`loja.mjs:68-70`). Se o artefato venceu ou não subiu, o job
  começa sem esse diário (`producao-unica-fonte.md:302-318`).
- **Quando.** Só **depois** de: (1) entender a causa; (2) consertar; (3) preparar a resolução do diário das
  lojas que o pedem (seção 3, item 4: no job, `resolucoes` entra no próprio disparo de retomada; no
  caminho antigo, `--resolver` antes); (4) conferir que não há outro `frota.yml` em andamento ou na fila
  (ele recusa com `OUTRO_FROTA_ATIVO`, `producao-unica-fonte.md:243, 247-249, 289-294`). A trava
  mútua também recusa um `aplicar-migrations.yml` enquanto há `frota.yml` ativo ou na fila
  (`producao-unica-fonte.md:289-294`); (5) manter o **topo da base
  parado** desde o disparo até a promoção (`producao-unica-fonte.md:295-301`).
- **Depois de PRONTA.** Saída 0 do job **não promove nada** (`producao-unica-fonte.md:99, 235-237`).
  O app novo só sobe no passo 4, `publicar-release.mjs … --promover`, que **repete todo o portão**
  antes de chamar o `vercel promote` (`producao-unica-fonte.md:2211-2225`). Esse portão bloqueia
  enquanto alguma loja não tiver a migration, o objeto e as functions da versão
  (`producao-unica-fonte.md:61-70`). **O front só sobe quando TODAS as lojas terminam.**

## 5. Quarentena ligada ou desligada

A quarentena é a válvula que deixa uma loja ruim de lado sem segurar as outras.

- **Como conferir.** Abra `scripts/frota/politica.json` e leia a chave `quarentena` (linha 42). Hoje:
  `{ "ativa": false, "tetoDeLojas": 3, "tetoPercentual": 5 }`.
- **`ativa: false` (hoje) = DESLIGADA.** A primeira loja que não fica pronta fecha a janela inteira.
  Não há bloco ATENÇÃO nem `quarentena` no resultado (`frota.mjs:857-858`).
- **`ativa: true` = LIGADA.** Loja que para por causa **dela** e cabe no teto fica de lado, e a frota
  segue. A cada parada o disjuntor decide de novo (`frota.mjs:31-47`).
- **Chave ausente, torta ou com número fora da faixa vale DESLIGADA**, com um aviso
  (`scripts/frota/conferir-frota.mjs:207-247`). No job, o `politica.json` vem do checkout da versão
  (`frota.yml:180`; `frota-no-job.mjs:1253`). No caminho antigo, `lerPolitica` lê o arquivo que está ao
  lado do script (`conferir-frota.mjs:259`; `publicar-release.mjs:4642`).
- **Vale nos dois caminhos:** no job do `frota.yml` e no caminho antigo (IKCOUS, Savy e lojas fora da
  org) do `orquestrar-release.mjs` (`orquestrar-release.mjs:677, 805`).
- **Ligar ou desligar é decisão de produto** (do sócio e do dono) e é uma mudança no `politica.json`,
  portanto um commit na base. Não é uma forma de consertar uma frota que já parou (seção 6).

## 6. A loja que ficou em quarentena

- **O estado dela.** Continua `PARADA`, com o motivo, e entra na lista `quarentena` do resultado
  (`frota.mjs:794-831`). O resultado da frota é `FROTA_DIVIDIDA` e a saída é 1 (ou 3, se houver
  disparo sem desfecho pendente no diário (`INCERTO`, `LIMITE`, `RAMO_ANDOU` ou `RESOLVER_A_MAO`), `orquestrar-release.mjs:334`): **frota com loja em quarentena nunca sai
  verde** (`frota.mjs:850-860`; `orquestrar-release.mjs:343-347`).
- **Em que versão ela está.** `ANTERIOR` (nada dela foi gravado) ou `PARCIAL` (já recebeu parte: um
  apply ou uma function publicada), conforme a linha "Versão" dela no resumo
  (`frota.mjs:75-82, 536-545`). O bloco diz "ficou de lado, na versão em que estava"
  (`alerta-ao-dono.mjs:152-155`); numa loja `PARCIAL` essa frase não basta: leia a linha "Versão". O app
  novo ainda não foi promovido (seção 4), então a clientela não vê o app novo.
- **O que fazer.** Consertar a causa dela (seção 3), **resolver o disparo dela no diário** (seção 3,
  item 4; seção 4, "Quando", item 3: no job, `resolucoes` vai como entrada do disparo que roda de
  novo) e rodar a frota de novo (seção 4): ela volta a ser
  tentada no disparo seguinte. **Sem resolver, não volta**: `FALHA_ANTERIOR` vem de um disparo que
  `FALHOU` ou foi `RECUSADO` e a loja para de novo (`diario.mjs:96-97, 127-133`; `loja.mjs:376-387`).
  Qual `como` usar (`diario.mjs:99-109, 653-700`):
  - `falhou-corrigido`: a loja falhou e a causa já foi consertada (é o caso do `FALHA_ANTERIOR`
    depois do conserto); a frota refaz o passo;
  - `nao-rodou`: o disparo nunca rodou de verdade (por exemplo `LIMITE`, ou o Actions não mostra
    run); o passo pode sair de novo;
  - `rodou`: **só** quando o Actions mostra que rodou de verdade; conta como feito. Não use só para
    destravar (seção 2.1). Apply de migration só se resolve com prova, e o backfill do ledger não se
    resolve por esse comando (`diario.mjs:668-676`).
- **Limite de rodadas.** O código não tem limite de rodadas nem de tentativas: não existe contador de
  "2 rodadas" em `frota.mjs`, `loja.mjs`, `disjuntor-geral.mjs`, `frota-no-job.mjs` nem
  `orquestrar-release.mjs` (conferido por busca). O que limita é o próprio disjuntor (seção 2) e,
  antes dele, a **ressalva abaixo**.
- **Não faça.** Não tire a loja de quarentena "na mão": não encontrei no código nenhum comando para isso.
  Ela sai da quarentena terminando PRONTA em um disparo seguinte.

### Ressalva conhecida (anotada pelo revisor da Q3): a segunda rodada pode fechar sozinha

> ⚠ A metade do disjuntor foi simulada (02/12/2026): com a quarentena ligada, 1 parada `FALHA_ANTERIOR`
> sem etapa segue (`aberto:false`) e 2 abrem com `MESMO_ERRO`, texto "o mesmo erro (FALHA_ANTERIOR, sem
> etapa) em 2 lojas". A volta pela frota inteira (diário restaurado, duas lojas reais) **não foi rodada**.
> Ainda não foi corrigido: o comportamento vem da Q3 (commit `cf650527d`, do próprio lote Q), e o
> conserto é uma correção futura (ainda não escrita) do disjuntor.

**O que acontece.** Duas lojas que ficaram de lado na rodada 1 voltam na rodada 2 ainda com o disparo
falho no diário. Antes de ler o banco, a loja confere o diário e, ao achar um disparo que falhou e
**ainda não foi resolvido**, para com `FALHA_ANTERIOR` (ou `RESOLVER_A_MAO`, se há disparo sem
desfecho) (`loja.mjs:367-387`). Essa parada nasce **sem etapa** (`loja.mjs:296-305`, `passo: null`).
Duas lojas com o **mesmo código e sem etapa** valem como "mesmo erro" para o disjuntor
(`disjuntor-geral.mjs:35-39, 264-277`), e ele **abre sozinho**, mesmo que as causas de origem fossem
diferentes e o conserto de cada uma já estivesse feito.

**Como reconhecer.** No bloco ATENÇÃO da rodada 2:

- o "Por quê" é "o mesmo erro apareceu em 2 ou mais lojas";
- o "Detalhe técnico" diz algo como `o mesmo erro (FALHA_ANTERIOR, sem etapa) em 2 lojas`;
- a parte de cada loja diz "o disparo … terminou … nesta execução: falha não repete sozinha"
  (`loja.mjs:385`), e as duas lojas são as que ficaram em quarentena na rodada anterior.

**O que fazer.** Não é um problema novo: é o diário antigo. A saída que o código **permite** é
**destravar o diário** de cada uma dessas lojas, depois de consertar a causa: com o disparo resolvido
(no job, `resolucoes` como entrada do próximo disparo) a loja deixa de parar na conferência do diário e segue o caminho normal
(`loja.mjs:376-381`, `!d.resolucao`). Se falhar de novo, a parada já traz a etapa certa e o disjuntor
avalia de verdade. Sem resolver, o `FALHA_ANTERIOR` repete e fecha de novo.

**Desligar a quarentena para a rodada 2 não é um passo de rotina.** O `politica.json` é lido do
checkout da versão, então mudar a chave é **um commit novo na base**, que muda o `sha`. Isso é uma
**versão nova inteira**: novo candidato na Vercel (passo 1), novo `sha` e novo `canario_prova`
(`producao-unica-fonte.md:41-47, 210-215`), porque o run exige que o `sha` seja o topo da base e o
artefato do diário é por `sha` (`producao-unica-fonte.md:245-246, 295-299`; `frota.yml:60-63`). A
frota **recomeça sem esse diário** (cada loja é relida do banco: o que já está pronto sai como
pronto, mas o histórico de disparos se perde). Não foi testado. Decisão do condutor com o dono,
nunca por conta própria.

## 7. Loja protegida (IKCOUS, Savy, canário) nunca vai para quarentena

- Qualquer parada do canário, da IKCOUS ou da Savy **fecha a janela** (`disjuntor-geral.mjs:255-262`;
  `frota.mjs:41`).
- O canário nem chega a essa decisão: ele roda sozinho e, se parar, a frota não segue
  (`CANARIO_PAROU`, `frota.mjs:17-24, 748-752`).
- No job, o canário, a IKCOUS, a Savy e as lojas de teste **nunca estão na lista de lojas**
  (`frota-no-job.mjs:118-119`): elas vão pelo caminho antigo, onde o `PROTEGIDA` vale.
- Almeida, Brand Meliz e Space são lojas de teste: não entram em nada automático
  (`frota.mjs:714-728`).

## O que NÃO está provado

- **A frota real nunca rodou o caminho da quarentena nem o do alerta.** Tudo aqui vem do código e dos
  testes dele (`tests/frota_alerta_ao_dono_test.ts`, `tests/frota_no_job_parte3_test.ts`). A
  quarentena está desligada em produção (`politica.json:42`).
- **O e-mail.** O código diz que o aviso é o e-mail de run vermelho do GitHub
  (`alerta-ao-dono.mjs:6-10`). Não foi conferido que a conta do dono recebe esses e-mails.
- **A ressalva da seção 6** (duas lojas voltando como `FALHA_ANTERIOR` sem etapa e abrindo o
  disjuntor) foi **lida no código**, e só a decisão do disjuntor foi simulada (a frota inteira não foi rodada). Se a rodada 2 se comportar diferente, vale o que o
  resumo disser, e o runbook deve ser corrigido.
- **Resolver o diário e depois rodar de novo** faz a loja seguir o caminho normal pelo que o código
  de `loja.mjs` mostra; nenhuma loja real passou por isso com a quarentena ligada.
- **O comportamento de uma troca de `politica.json` no meio de uma versão** (seção 6) não foi
  testado: é leitura do desenho do `frota.yml`.
- **O estado `ERRO` e o alerta** (seção 2.7): o texto vem da leitura do código no topo da Q4. Não foi
  rodado, e o defeito está sendo corrigido em outra branch.
- **Os `como` do `--resolver`/`resolucoes`** (seção 6): vêm de `diario.mjs`; nenhum foi aplicado a um
  diário real de loja.
- **Os textos exatos do bloco** podem mudar com a evolução da Q4; confira o resumo do run antes de
  citar uma frase literal.

## Fontes (topo da Q4, `0eaacee44`)

`scripts/frota/orquestrador/alerta-ao-dono.mjs` · `scripts/frota/orquestrador/disjuntor-geral.mjs` ·
`scripts/frota/orquestrador/frota.mjs` · `scripts/frota/orquestrador/loja.mjs` ·
`scripts/frota/frota-no-job.mjs` · `scripts/frota/orquestrar-release.mjs` ·
`scripts/frota/conferir-frota.mjs` · `scripts/frota/politica.json` · `.github/workflows/frota.yml` ·
[producao-unica-fonte.md](producao-unica-fonte.md).
