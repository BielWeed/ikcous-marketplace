# A frota parou no meio — nove situações e o que fazer

Escrito em 01/12/2026 para o dono (quem não programa); a Situação 8 foi acrescentada em 02/12/2026
(lida na base no commit `ef3b2bdc7`, ver o fim do arquivo). **A release quebrou o checkout e você
quer desfazer? Vá direto à [Situação 8](#situação-8--a-release-quebrou-o-checkout-desfazer-site-funções-e-banco).**
Cada fato das Situações 1 a 7 foi lido no código da base
`claude/app-major-upgrade-wmc8x2` no commit `c5a1623c9` (a base andou depois, até `b3e60013e`; o que
mudou nos arquivos citados foi só a leitura de 8 lojas em `publicar-release.mjs` e o roteiro de
manutenção, já ajustados abaixo); o fim do arquivo lista onde (arquivo e linha), para quem for conferir.
A parte de **parar a frota** (avisos do começo, Situação 1, Situação 4 e Situação 8, passo 1) foi relida em
02/12/2026 na base no commit `0c1ad33c4`, já com o job `frota.yml` e a trava mútua na base.
Nada aqui foi rodado em loja de verdade. As cinco primeiras situações são as grandes; a 6 e a 7 são
curtas; a 8 é o roteiro de incêndio (desfazer uma release inteira).

**Quem roda os comandos:** você, no PowerShell, de uma cópia limpa do repositório, com `gh`
(GitHub), `supabase` e `vercel` já logados, como no passo 3 de
[produção única fonte](producao-unica-fonte.md).

**As marcas deste roteiro**

- `> ⚠ NÃO VERIFICADO EM LOJA REAL` = o texto vem da leitura do código; só se prova rodando.
- `(estimativa)` = número que eu calculei ou que veio de uma medição antiga; não é medida de hoje.
- `(aritmética, não medido)` = conta de multiplicar feita sobre um tempo medido de **um** disparo;
  ninguém cronometrou a tarefa inteira (Situação 8).

**O que existe hoje na base:** o cadastro (`scripts/frota/lojas.json`) tem duas lojas assinantes, a
IKCOUS (a "canário") e a Savy. O roteiro foi escrito para a frota crescer (centenas de lojas), mas
tudo o que ele manda fazer funciona igual com duas.

**Duas esteiras, e a primeira coisa a saber é qual delas está andando** (isto muda como se para a frota):

1. **No seu PC:** o comando `orquestrar-release.mjs` leva o banco e as functions ao canário (a IKCOUS),
   à Savy e às lojas de fora da organização central. É aqui que `Ctrl+C` na janela do PowerShell para.
2. **Dentro do GitHub:** quando a esteira 1 termina PRONTA, o mesmo comando dispara **um** job chamado
   `frota.yml` ("Frota das lojas"), que leva as lojas **da organização central** (as assinantes além da
   IKCOUS e da Savy; `loja` e `sandbox` ficam de fora). Enquanto o job anda, o PC só **espera**.
   `Ctrl+C` na janela **não para o job**: ele continua publicando lá. Para ele se usa uma **tag**
   (uma etiqueta no repositório) chamada `frota-parar-<12 primeiros caracteres do sha>`: Situação 8,
   passo 1.

Hoje (conferido no cadastro `scripts/frota/lojas.json`, commit `0c1ad33c4`) nenhuma loja usa o segredo
da organização central, então **o job ainda não leva nenhuma loja**: hoje tudo anda pela esteira 1 e
`Ctrl+C` basta. O job entra em ação quando a primeira loja assinante da organização for cadastrada.
A "trava mútua" também já está na base: com um `frota.yml` em andamento ou na fila, o disparo à mão de
`aplicar-migrations.yml`, `publicar-functions.yml` e `conferir-banco-da-loja.yml` (conforme o
cabeçalho de `trava-mutua.mjs`) numa loja da organização central **recusa começar**. Ela só vale para essas lojas: IKCOUS, Savy,
`loja` e `sandbox` ficam fora dela. Não li o programa do job inteiro (`frota-no-job.mjs`); o que está
escrito sobre ele vem do workflow, da janela (`janela.mjs`) e do orquestrador.

---

## Regra do topo

**A IKCOUS e a Savy nunca entram em manutenção.** Se uma delas estiver atrasada, ela **trava** a
publicação: o banco dela se atualiza antes (passo 3 de produção única fonte), nunca se esconde a
loja para publicar. Atenção ao que é regra e ao que é trava: "nunca em manutenção" é regra do
roteiro de manutenção (PR #2353, já na base). O que o código garante hoje, em
`scripts/frota/politica.json` (`lojasQueNuncaDormem`), é só que as duas não podem estar adormecidas
nem encerradas (a conferência reprova e o portão bloqueia). Nenhuma trava impede ligar manutenção
nelas: quem segura isso é você.

## Cinco regras que valem em todas as situações

1. **Parar é seguro.** O orquestrador (o comando que leva a release às lojas) **nunca promove**: o
   site novo só vai ao ar no passo 4, à mão. Frota parada no meio = site ainda na versão velha em
   todos os endereços; o que ficou diferente é o banco e as functions de algumas lojas.
2. **Nunca `vercel promote` nem `vercel alias set` à mão.** O comando `--promover` do portão faz
   conferências de identidade e isolamento das lojas que o `vercel promote` cru pula.
3. **Nunca reaplique migration à mão**, nem com `permitir_reaplicar`. Essa chave é a única que solta
   a guarda do livro de registro; o orquestrador nunca a manda.
4. **Congele a base durante uma frota** (regra nova, Situação 2): nenhum merge no ramo
   `claude/app-major-upgrade-wmc8x2` enquanto a frota roda.
5. **Na dúvida, pare e chame o programador** (a sessão do Claude Code). Leve: o `resumo.md`, o
   `diario.json` (os dois não guardam chave nem senha: o código varre antes de gravar), a mensagem
   exata que apareceu e o que você já rodou. Nunca mande senha, token ou chave.

## Dicionário rápido (as palavras que mais aparecem)

| Palavra | O que é |
|---|---|
| **Frota** | O conjunto de todas as lojas. O site é um só para todas; o banco e as functions são um por loja. |
| **Release** | Uma versão nova do sistema, identificada pelo **SHA** (as 40 letras e números que identificam um commit). |
| **Base** | O ramo `claude/app-major-upgrade-wmc8x2`: de onde sai cada release. "Topo da base" = o commit mais novo dele. |
| **Candidato** | O site novo já construído, mas parado (`dpl_...`), sem nenhum endereço apontando para ele. |
| **Ensaio / portão** | `publicar-release.mjs` sem `--promover`: só **lê** e diz se dá para publicar. Bloqueia se alguma loja ativa estiver sem a release. |
| **Orquestrador** | `orquestrar-release.mjs`: leva o banco e as functions da release às lojas, uma por uma. |
| **Canário** | A primeira loja a receber (a IKCOUS). Só depois dela as outras andam. |
| **Migration** | Uma mudança no banco de uma loja. **Apply** = aplicar essa mudança. |
| **Ledger** (livro de registro) | A lista, dentro do banco de cada loja, das migrations que ela já aplicou. É a verdade sobre "o que essa loja já tem". |
| **Ficha "a"** | Uma conferência só de leitura que prova se a mudança de um lote de migrations já está no banco da loja. |
| **Run** | Uma execução de um workflow no GitHub Actions (a esteira do GitHub). |
| **Diário** | O arquivo `diario.json` da pasta de saída: o caderno do orquestrador (o que disparou, o que terminou). |
| **Pasta de saída** | A pasta `--saida`, por exemplo `$env:USERPROFILE\frota\<sha40>`. Fica **fora** do repositório. Nela: `diario.json`, `trava.json`, `resumo.md`, `resumo.json` e um `loja-<ref>.md` por loja. |

---

## Situação 1 — A frota parou com parte das lojas na versão nova

### O que aconteceu

O orquestrador deixou o banco e as functions de algumas lojas na release e de outras não. O site
continua na versão velha em todas (regra 1). Quatro jeitos comuns de chegar aqui:

| Causa | Como aparece | O que significa |
|---|---|---|
| **Cota do GitHub** (ele só aceita criar um número limitado de runs por minuto e por hora; o orquestrador se limita a 30 por minuto e 400 por hora) | motivo `LIMITE` | O GitHub recusou criar o run. Nada foi criado, mas o orquestrador **nunca repete sozinho** um apply, então ele para a loja e pede que você confirme. |
| **Janela de tempo** (cada etapa tem um prazo de espera: conferir 15 min, aplicar 30 min, function 25 min) | motivo `PRAZO` | O run ainda podia estar rodando, ou terminou depois do prazo. Um apply pode ter gravado. |
| **Falha local** (PC desligou, `Ctrl+C`, internet caiu) | Resumo velho ou ausente; `trava.json` na pasta | O orquestrador morreu no meio. O diário diz o que ficou em voo. |
| **Cancelamento do run** (alguém cancelou no GitHub, ou o GitHub derrubou a máquina) | motivo `RUN_FALHOU`, e na vez seguinte `FALHA_ANTERIOR` | O run terminou sem sucesso (conclusão `cancelled`). Um apply cancelado pode ter gravado ou não. |

Quando uma loja não termina, o orquestrador **fecha a janela**: nenhuma loja nova começa, e as que
estavam no meio terminam o passo em curso e param antes do próximo disparo.

**Como parar de propósito depende de qual esteira está andando** (veja "Duas esteiras" no começo):

- **Lojas que andam pelo seu PC (IKCOUS, Savy, lojas fora da organização central):** `Ctrl+C` na
  janela do PowerShell. O `orquestrar-release.mjs` **não tem tratamento de `Ctrl+C`**: o comando morre
  na hora. **Não cancele o run no GitHub**: o run já disparado continua lá, e a retomada o espera. Um
  disparo que estava saindo sem resposta vira `RESOLVER_A_MAO` na retomada (passo 4).
- **Lojas da organização central, que andam pelo job `frota.yml` dentro do GitHub:** `Ctrl+C` **não
  para nada**: só derruba quem espera no seu PC, e o job segue publicando. Nunca se cancela o run (cancelar
  no meio de um apply deixa o banco em estado incerto). Para parar se usa a tag
  `frota-parar-<12 primeiros caracteres do sha>`, passo a passo na
  [Situação 8, passo 1](#passo-1--a-frota-ainda-está-rodando-então-pare). Se você já apertou `Ctrl+C`
  e existe loja da organização, vá lá do mesmo jeito: o job pode ainda estar andando.

### Passo 1 — Não rode nada de novo ainda. Abra o resumo

```powershell
Get-Content -Encoding UTF8 "$env:USERPROFILE\frota\<sha40>\resumo.md"
```

- **Vai aparecer:** "Release na frota — resumo", uma linha `Estado: ...`, uma linha `Versões: RELEASE n · PARCIAL n · ANTERIOR n`, e uma tabela com uma linha por loja.
- **Como ler as versões:** `RELEASE` = loja pronta nesta release. `PARCIAL` = esta release já gravou parte (apply ou function) na loja: ela está **entre** as duas versões, e é a que mais merece atenção. `ANTERIOR` = nada desta release foi gravado nela.
- **Como ler o estado da frota:** `PRONTA` (acabou), `FROTA_DIVIDIDA` (o caso desta situação), `CANARIO_PAROU` (a IKCOUS parou, nenhuma outra começou), `PAUSA_POS_CANARIO` (pausou de propósito para você conferir o login: siga a "Conferência pós-publicação de OTP/login" do passo 4 de [produção única fonte](producao-unica-fonte.md)), `ENSAIO_VERMELHO` ou `INVENTARIO_INVALIDO` (nem começou).
- **E as lojas da organização central (as do job)?** O `resumo.md` só cobre a esteira do PC e avisa que as da organização não estão nele. O desfecho delas fica em `frota-job.md`, na mesma pasta de saída, e na página **Summary** do run "Frota das lojas" no GitHub (aba Actions). Lá os grupos são outros, cinco: **paradas** (pararam no meio de um passo), **fora do ensaio**, **NAO_ABERTA** (nem chegaram a abrir; ficam como estavam), **fora do ar/recusadas** e **PRONTA** (já têm a release). As palavras RELEASE, PARCIAL e ANTERIOR são só do `resumo.md` do PC.
- **Deu certo se:** você sabe qual loja parou e por quê (seção "A loja que parou" e a coluna `motivo`).
- **Se aparecer diferente:** o arquivo não existe ou é de uma execução antiga. O resumo só é escrito **no fim** de uma execução; se o PC caiu no meio, ele não existe ou é da vez anterior. Siga para o passo 2: o que vale é o estado real, não a foto.

Também existe o código de saída do comando: **0** tudo pronto; **1** parou (abra o `resumo.md`); **2** argumento errado ou pré-checagem, nada foi disparado; **3** incerto: um run pode ter nascido sem resposta, confira o Actions antes de rodar de novo; **4** pausou depois do canário.

### Passo 2 — Veja o estado real das lojas (em minutos, sem gastar nada)

```powershell
node scripts/frota/publicar-release.mjs --sha <sha40> --deployment <dpl_...>
```

(O `dpl_...` é o do candidato, anotado no passo 1 de produção única fonte. Se você o perdeu, ele
está na linha "Rodar de novo" do `resumo.md`.)

Esse é o **ensaio**: só lê (o ledger de cada loja, as functions no ar, as fichas). Não dispara run, não aplica, não promove.

- **Vai aparecer:** um relatório; a seção **"3. Prontidão das lojas assinantes"** tem um bloco por loja com `migrations da release: N; faltam no ledger: ...` e `functions: X em dia, Y não prontas`. Enquanto lê, o ensaio imprime uma linha de progresso por loja no canal de erro (`prontidão 3/60 <ref> ok em 12.4s`; `BLOQUEIO` no lugar de `ok` quando a loja está atrasada), para você ver que ele não travou. No fim, ou "4. PRONTO — nenhum alvo bloqueia" ou "4. BLOQUEADO — o front NÃO foi promovido" com a lista do que falta, loja por loja.
- **Como ler:** `faltam no ledger: nenhuma` e functions em dia = loja pronta. Versões listadas, ou function "não pronta" = loja atrasada. Loja adormecida ou encerrada de propósito não conta (ela recebe tudo quando acordar). Uma ficha "a" com mais de 6 horas conta como vencida: a loja aparece pedindo `CONFERIR`, e a frota a tira de novo (só leitura).
- **Deu certo se:** você tem a lista das lojas atrasadas e das prontas, e sabe se a IKCOUS e a Savy estão entre as prontas.
- **Se aparecer diferente:** `NÃO LIDO` no ledger de uma loja = a leitura falhou, e ela **não** está provada nem em dia nem atrasada; resolva a leitura (login do `supabase`, internet) antes de seguir. Erro dizendo que o candidato não serve a release = o `--deployment` é de outro commit (veja a Situação 2).

Para ver só o **site** (qual versão cada endereço serve), em separado:

```powershell
node scripts/frota/conferir-frota.mjs --sha <sha40> --vercel
```

Com a frota dividida e nada promovido, todos os endereços aparecem como `ENDERECO_ANTIGO`: é o esperado. Essa conferência **não vê o banco**; quem vê é o ensaio acima.

**Quanto custa e demora (estimativa):**

| Ação | Tempo | Custo |
|---|---|---|
| Ler o resumo | segundos | zero |
| Ensaio | alguns minutos para as 2 lojas de hoje (estimativa). A leitura anda 8 lojas por vez (era 4 até 01/12/2026), então cresce com o número de lojas. **Não medi para 150–300 lojas.** | zero em minutos de GitHub Actions: só lê |
| Retomar a frota (passo 5) | Medido em 29/11/2026 (release 1.5.254, comentário de `esperar.mjs:50-54`): conferir ~15 a 25 s, aplicar ~40 s, publicar uma function ~40 a 80 s por run. O número "cerca de 45 a 60 s por disparo" (com fila e espera) vem de um comentário de `frota.mjs:32-38` que cita uma medição cujo arquivo não está no repositório: trate-o como estimativa. Teto de 30 disparos por minuto e 400 por hora para a frota inteira. | Cada run gasta minutos de Actions. O GitHub arredonda por job para cima, então conte pelo menos 1 minuto por run (estimativa; regra do GitHub, não medida aqui). O repositório é privado e o saldo não foi conferido. Loja pronta há pouco gasta zero runs; a ficha "a" tem validade de 6 horas, e uma mais velha é tirada de novo (um conferir, só leitura). Cada lote de migrations que falta numa loja custa pelo menos 4 disparos: ficha "a", ficha "b", apply e ficha "a" de novo. |

### Passo 3 — Entenda o motivo da loja que parou

Procure o `motivo` da loja no resumo (ou no `loja-<ref>.md` dela) e siga a linha. Todos os comandos
que o resumo imprime são **só texto**: nada foi executado.

| Motivo | Em palavras simples | O que fazer |
|---|---|---|
| `RESOLVER_A_MAO` | O diário tem um disparo dessa loja sem desfecho provado (caiu sem resposta, deu incerto, passou do limite). Um run **pode** ter nascido. | Passo 4 (destravar). Rodar de novo sem destravar só repete a parada. |
| `FALHA_ANTERIOR` | Um run dessa loja falhou ou foi recusado nesta execução; falha não repete sozinha. | Ver o erro no Actions, consertar a causa, passo 4. |
| `RUN_FALHOU`, `PRAZO`, `RUN_INCERTO` | O run terminou mal, estourou o prazo ou o GitHub ficou fora do ar. | Abrir o run no Actions (o link vai no resumo); passo 4. |
| `LIMITE`, `DISPARO_INCERTO`, `DISPARO_RECUSADO` | O disparo não deu certo na saída (cota, GitHub fora, pedido recusado). | Esperar o tempo que o detalhe diz; conferir o Actions; passo 4. |
| `RAMO_ANDOU` | O run nasceu em outro commit que o prometido. | **Pare.** Veja a Situação 2 (a base mexeu). |
| `RUN_ALHEIO` | A ficha ou o run lido não é o que o orquestrador disparou. Pode ser a base que andou, **ou alguém ter disparado o mesmo workflow à mão ao mesmo tempo** (outro run com o mesmo título). | **Pare.** Olhe no Actions quem disparou o run estranho; se foi a base, Situação 2. Chame ajuda. |
| `PORTAO_PAROU` | O portão não dá comando seguro (prova contrária, "diagnóstico com o dono", topo diferente). | **Chame ajuda.** Não force. |
| `BACKFILL_MANUAL` | O próximo passo seria gravar só o registro no ledger, e isso não se faz pela frota. | **Chame ajuda** (Situação 5). |
| `REAPLICAR` | O portão pede aplicar de novo algo que o diário diz que já saiu. | **Chame ajuda** (Situação 5). |
| `APPLY_MANUAL`, `TRAVA_DE_TEXTO` | O lote não é do tipo que se aplica sozinho, ou a trava de texto não liberou o SQL. | **Chame ajuda.** O lote se aplica à mão, com revisão. |
| `BANCO_NAO_PRONTO`, `LEITURA_FALHOU`, `SEM_PROGRESSO` | A leitura do banco falhou ou a corrente não anda. | Chame ajuda, levando o `resumo.md`. |
| Qualquer outro motivo, **inclusive os da etapa de functions**: `FORA_DO_CANAL`, `TOPO_DIFERENTE`, `NAO_PUBLICADA`, `VERIFY_JWT`, `CODIGO_DIFERENTE`, `FUNCTION_MUDOU_DEPOIS_DA_PUBLICACAO`, `BOOT`, `GATEWAY`, `SEGREDO_AUSENTE`, `DIARIO_RECUSOU`, `LOJA_DE_TESTE` | Uma function não está no ar como a release, ou não passou na prova de que subiu (Situação 7). | **Chame ajuda.** O resumo traz um "comando de volta" da function: **não o cole sem o programador.** |
| `FROTA_PAROU` | Essa loja **não** parou por defeito: outra loja parou antes e a janela fechou. | Nada a consertar nela. Conserte a loja que parou e rode de novo. |

### Passo 4 — Destrave o disparo (só se o resumo pedir)

O resumo traz a linha exata, com o id do disparo (`<ref>#<n>`). Confira o run no GitHub Actions e
diga como foi:

```powershell
node scripts/frota/orquestrar-release.mjs --resolver <ref>#<n> --como-foi <rodou|nao-rodou|falhou-corrigido> --motivo "<o que você conferiu no Actions>" --sha <sha40> --saida "$env:USERPROFILE\frota\<sha40>"
```

- `rodou` = o run fez o que devia; conta como feito. `nao-rodou` = nada aconteceu; o passo pode sair de novo. `falhou-corrigido` = falhou, a causa foi consertada; refaz.
- **O comando só anota no diário** (quando, quem, e o motivo que você escreveu). Não dispara nada.
- **Apply de migration só se destrava com prova.** O comando lê agora a ficha "a" do lote e o ledger da loja: `rodou` exige a ficha **positiva**; `nao-rodou` e `falhou-corrigido` exigem a ficha **negativa** **e** o ledger sem nenhum arquivo daquele apply; nos dois casos a ficha tem de ser de um run criado **depois** do disparo. Sem isso o comando recusa (código 2) e imprime o `gh workflow run conferir-banco-da-loja.yml ...` que tira a ficha fresca (só leitura): rode, espere terminar verde (`gh run watch <id>`) e tente de novo.
- **Publicação de function** não aceita `rodou` (a function ficaria sem a prova de que subiu): use `nao-rodou` ou `falhou-corrigido`; a frota republica e prova.
- **Gravação do ledger (backfill)** não se destrava por aqui: é com o dono, com ajuda.
- **Deu certo se:** o comando termina com "Resolvido: ... Nada foi disparado."
- **Se aparecer diferente:** "o diário recusou" = a prova não bastou. Não insista com outro `--como-foi`: chame ajuda.

### Passo 5 — Retome (o mesmo comando de antes)

Use a linha "Rodar de novo" do `resumo.md`, que já vem com os mesmos argumentos (e com
`--depois-do-canario` quando a release mexe no login e você já conferiu a IKCOUS):

```powershell
node scripts/frota/orquestrar-release.mjs --sha <sha40> --deployment <dpl_...> --em-voo 10 --saida "$env:USERPROFILE\frota\<sha40>"
```

- **O que ele confere antes de disparar qualquer coisa:** `gh` e `supabase` logados; o topo da base é o `<sha40>` (se não for, Situação 2); a trava do diário. Faltou algo: sai com código 2 e **nada foi disparado**.
- **A trava do diário (`trava.json`):** se o PC caiu, a trava de um processo que já não existe é retomada com aviso. Se o processo ainda existe, ou é de outra máquina, ou o arquivo está ilegível, o comando recusa. Só apague o `trava.json` à mão depois de conferir que nenhum orquestrador está rodando.
- **Por que dá para retomar sem repetir apply (três camadas):** (1) o **diário** não deixa disparar de novo o que está pendente, e o orquestrador não repete um apply já registrado (`REAPLICAR`); (2) o **portão** lê o ledger vivo de cada loja e só pede o que falta; (3) o **workflow** de apply recusa qualquer versão que já esteja no ledger da loja ("RECUSADO: versão já aplicada nesta loja"). A cota também se lembra: o ritmo conta os disparos da última hora que estão no diário, então rodar de novo logo depois de gastar a cota espera sozinho.
- **Vai aparecer:** o ensaio de novo (ele roda uma vez, sem promover), a IKCOUS primeiro e sozinha (se já está pronta, o orquestrador só confere e segue) e depois as outras lojas, até 10 por vez (`--em-voo`, de 1 a 10).
- **Deu certo se:** termina com `Frota: PRONTA (código 0)`.
- **Se aparecer diferente:** parou de novo. Volte ao passo 1: o resumo novo substitui o antigo.

### Passo 6 — Feche

Rode o ensaio do passo 2 de novo. Com "4. PRONTO — nenhum alvo bloqueia", siga para o passo 4 de
produção única fonte (promover o site). **O portão não deixa promover enquanto alguma loja ativa
estiver sem a release**; é esse bloqueio que protege você de um site novo sobre um banco velho.

> ⚠ NÃO VERIFICADO EM LOJA REAL: a retomada com uma frota de centenas de lojas. O desenho (diário,
> portão, ledger) foi lido e testado em dublês, mas só existem duas lojas assinantes no cadastro.

### Quando chamar ajuda

- Motivo `PORTAO_PAROU`, `BACKFILL_MANUAL`, `REAPLICAR`, `APPLY_MANUAL`, `TRAVA_DE_TEXTO`, `RAMO_ANDOU`, `RUN_ALHEIO` ou qualquer um da etapa de functions.
- O passo 4 recusou depois de você tirar a ficha fresca.
- Código **3** com um **apply** pendente numa loja: o apply pode ter rodado.
- A **IKCOUS ou a Savy** parou.
- Várias lojas com ledger `NÃO LIDO` no ensaio.

### Como desfazer

- **O orquestrador não promove**, então não há nada a desfazer no site.
- O que já foi aplicado nas lojas **fica**: as migrations que a frota aplica sozinha só passam pela trava de texto se forem aditivas (criar, nunca apagar). Se for preciso voltar um lote, é a Situação 4.
- Uma anotação do passo 4 não se apaga; se foi errada, o certo é chamar ajuda, não editar o `diario.json`.
- Trava velha: apagar o `trava.json` (só depois de conferir que nenhum orquestrador roda).

---

## Situação 2 — A base mexeu durante a frota

### O que aconteceu

Alguém juntou um PR na base (ou fez push nela) enquanto a frota rodava, ou entre uma parada e a
retomada. O topo da base deixou de ser o `<sha40>` da release.

**Por que isso quebra a frota:** os workflows (apply, conferir, publicar function) rodam o **topo do
ramo**, e cada disparo leva `expected_sha` = o SHA que a release prometeu. Os workflows recusam
começar se `expected_sha` não for igual ao commit do run.

- **Se mexeu antes de você começar ou de retomar:** o comando para na pré-checagem, código 2: `o topo de <ramo> é <novo>, não a release <sha40> — os workflows rodariam outro commit. Nada foi disparado.`
- **Se mexeu com a frota rodando:** o run nasce no commit novo. O orquestrador percebe (o run não é do `expected_sha`), marca o disparo como **incerto** com o motivo `RAMO_ANDOU` e a loja para; a frota fica `FROTA_DIVIDIDA`. No Actions, esse run aparece vermelho **no primeiro passo** ("Loja cliente ... exige expected_sha completo e igual ao GITHUB_SHA do run"), antes de qualquer pedido ao banco. Ou seja, **esse run não aplicou nada**.

### A regra nova: CONGELAR a base durante uma frota

**Nenhum merge na base, de ninguém, desde o primeiro comando da frota até a frota ficar `PRONTA`.**
Recomendado: manter até o passo 4 (promover o site) terminar e a conferência passar, para a
release ser um SHA só do começo ao fim.

- Isso vale para PR de qualquer pessoa **e para PR juntado por automação**.
- Antes de começar, avise quem mexe no repositório. Ao terminar, avise que liberou.
- Pegue o SHA do topo na hora de começar e anote:

  ```powershell
  git ls-remote origin refs/heads/claude/app-major-upgrade-wmc8x2
  ```

  - **Vai aparecer:** uma linha com 40 letras e números, um espaço e `refs/heads/claude/app-major-upgrade-wmc8x2`.
  - **Deu certo se:** os 40 caracteres são iguais ao `<sha40>` da release.

> ⚠ AINDA NÃO EXISTE TRAVA TÉCNICA para impedir o merge. O congelamento é combinado, não imposto: o
> cabeçalho do `lefthook.yml` diz que o repositório não tinha trava do lado do servidor (não confirmei se
> isso mudou). O que existe é do lado do job `frota.yml`: ele **recusa começar** se o `sha` não for o topo
> da base e, andando, **fecha a janela** (nenhuma loja nova abre, motivo `RAMO_ANDOU`) se o topo mudar no
> meio, com a leitura do topo feita no máximo uma vez por minuto (`janela.mjs`). Isso para a frota; não
> impede que alguém junte um PR.

### Como continuar depois que a base mexeu

O commit novo é, na prática, **uma release nova**: o site candidato, o ensaio e o orquestrador
conferem que o candidato serve exatamente o SHA da release.

1. **Pare e anote os dois SHAs** (o da release velha e o topo de agora, pelo `git ls-remote` acima).
2. **Veja o que mudou:**

   ```powershell
   git fetch origin
   git diff --stat <sha-velho> <sha-novo>
   ```

   - **Deu certo se:** você (ou o programador) sabe se o commit novo toca `supabase/migrations`, `supabase/functions` ou `scripts/frota`. Mexeu em algum? Chame ajuda antes de seguir: a release nova pode exigir lotes ou functions diferentes.
3. **Confirme que nenhum run está no ar** (um run de apply em andamento no meio da troca é o pior caso):

   ```powershell
   gh run list --repo BielWeed/ikcous-marketplace --status in_progress
   gh run list --repo BielWeed/ikcous-marketplace --status queued
   ```

   - **Deu certo se:** nenhuma linha dos workflows "Aplicar migrations", "Conferir banco da loja" ou "Publicar edge functions". Se houver, espere terminar (`gh run watch <id>`).
4. **Construa o candidato novo** (passo 1 de produção única fonte). A Vercel sobe **os arquivos da pasta onde você está**; os `--build-env` abaixo são só um rótulo, e o portão só confere o rótulo (`publicar-release.mjs:1595`). Então a pasta tem de ser exatamente o `<sha-novo>`:

   ```powershell
   git switch --detach <sha-novo>
   git status
   ```

   - **Deu certo se:** o `git status` diz "nothing to commit, working tree clean". Qualquer arquivo alterado ou novo = pare e chame ajuda (a Vercel subiria arquivo que não é do commit).

   Com a pasta limpa, na raiz que tem o `.vercel/project.json`:

   ```powershell
   vercel --prod --skip-domain --yes --scope gabriels-projects-5a19f6ee --build-env IKCOUS_CODE_SHA=<sha-novo> --build-env VERCEL_GIT_COMMIT_SHA=<sha-novo>
   ```

   - **Vai aparecer:** o `dpl_...` do deployment criado. Anote-o. O candidato velho **não serve**: o ensaio recusa ("candidato serve codeSha X, release é Y").
5. **Rode a frota com o SHA novo, o candidato novo e uma pasta de saída nova:**

   ```powershell
   node scripts/frota/orquestrar-release.mjs --sha <sha-novo> --deployment <dpl_novo> --saida "$env:USERPROFILE\frota\<sha-novo>"
   ```

   - A pasta **tem de ser outra**: o diário é de **uma** release, e se o `--sha` for diferente do que está na pasta o comando recusa (`OUTRA_RELEASE`: "use outra pasta de saída").
   - **Vai aparecer / Deu certo se / Se aparecer diferente:** o mesmo da Situação 1, passo 5.

### O que se perde e o que não se perde

| | Perde? |
|---|---|
| A memória do diário velho: qual disparo ficou incerto, qual falhou, o que foi resolvido pelo `--resolver` | **Perde.** O diário novo começa vazio. Um run que ficou incerto lá não é mais lembrado aqui (por isso o passo 3 acima). |
| A conta de cota da última hora | **Perde** (o diário novo não tem os disparos antigos). Se a cota estava no limite, o GitHub recusará e a loja parará em `LIMITE`. |
| O `resumo.md` velho | Fica na pasta velha; o novo nasce na pasta nova. |
| **O banco das lojas** | **Não perde.** O ledger vivo de cada loja continua sendo a verdade: o portão só pede o que falta e o workflow recusa o que já está registrado. |
| Uma loja que já está pronta | Não perde: o portão a lê pronta e não dispara nada nela. |

> ⚠ NÃO VERIFICADO EM LOJA REAL: que a ficha "a" tirada para o SHA velho valha para o novo. O
> portão aceita a ficha de um commit com as **mesmas** migrations e consultas do SHA da release;
> se o commit novo mexer nelas, as fichas são tiradas de novo, e isso gasta runs.

### Quando chamar ajuda

- O `git diff` do passo 2 toca migrations ou functions.
- Há run em andamento que você não reconhece.
- Uma loja ficou `PARCIAL` e o disparo dela terminou **incerto** no diário velho (não foi para o novo).
- A frota nova para em `REAPLICAR` ou `PORTAO_PAROU` numa loja que a velha tinha tocado.

### Como desfazer

Nada foi promovido. **Guarde** a pasta de saída velha (não a apague): ela é o único registro do que
a frota velha disparou. **Não tente "desmanchar" o commit novo da base para a frota velha continuar**:
reescrever a base compartilhada é pior que começar uma release nova.

---

## Situação 3 — Correção urgente com uma loja atrasada

### O que aconteceu

Há um erro de **dinheiro ou de segurança** no site (preço errado cobrado, cobrança duplicada, brecha
de acesso). A correção precisa ir ao ar, mas uma ou mais lojas ainda estão sem as migrations que o
site novo exige. O site é um só: promovê-lo leva **todas** as lojas de uma vez, e a atrasada ficaria
com site novo sobre banco velho.

### A resposta curta, com franqueza

1. **O caminho preferido é atualizar o banco das atrasadas** (Situação 1) e promover pelo portão. É
   o caminho que o código conhece e que o portão libera.
2. **O roteiro de manutenção** serve para segurar a **venda** das lojas atrasadas enquanto o banco
   delas atualiza: [modo manutenção da loja](modo-manutencao-da-loja.md), seção "Correção urgente
   com loja atrasada (passo a passo)".

> Essa seção já está na base (PR #2353 juntado). Antes de seguir, leia no começo do arquivo a
> condição que muda tudo: sem a trava no banco da loja, a manutenção só esconde a vitrine, e quem
> está com o app aberto continua comprando.

3. **O portão ainda não conhece manutenção.** Nem o `publicar-release.mjs` nem o `conferir-frota.mjs`
   leem `store_config.manutencao`, e não existe a opção `--urgente`. Hoje, **qualquer loja ativa**
   sem a release bloqueia o `--promover` (código 1), esteja ou não em manutenção. Isto é, **com a
   regra de hoje o `--promover` não sai com loja atrasada**, mesmo com ela em manutenção. O roteiro
   de manutenção chega ao mesmo ponto: se o ensaio bloquear só por lojas que você pôs em manutenção, **pare e
   leve ao sócio** (a decisão é mudar o portão, com revisão, ou outro caminho por escrito). Não é
   decisão para tomar no meio da emergência, sozinho.
4. **NUNCA `vercel promote` à mão.** Ele leva todos os endereços e **pula as conferências de
   identidade e isolamento** das lojas. Tampouco `vercel alias set` por endereço: foi o que criou a
   divergência de 05/10/2026.

### Passos

**Passo 1 — Saber quais lojas estão atrasadas.** O ensaio da Situação 1, passo 2. A IKCOUS e a Savy
atrasadas? Pare por aqui e atualize o banco delas: elas **nunca** entram em manutenção.

**Passo 2 — Tentar atualizar o banco das atrasadas pelo orquestrador** (Situação 1, passo 5). Em
geral é mais rápido que montar a manutenção loja por loja (estimativa: cerca de 45 a 60 s por
disparo, medido em 29/11/2026, e pelo menos 4 disparos por lote que falta na loja).

**Passo 3 — Só se não der** (loja que a frota não atualiza sozinha: `APPLY_MANUAL`, `TRAVA_DE_TEXTO`,
`BACKFILL_MANUAL`): leve ao programador **antes**. A manutenção segura a venda, mas o portão
continuará bloqueando o `--promover` até a loja ter a release.

- **Vai aparecer / Deu certo se:** o ensaio sem bloqueio, "4. PRONTO", e então o passo 4 de produção única fonte.
- **Se aparecer diferente:** bloqueio só por lojas atrasadas que você não consegue atualizar: **pare**. Chame ajuda e leve o relatório do ensaio.

### Quando chamar ajuda

Sempre que a correção for urgente **e** houver loja atrasada que a frota não atualiza. A decisão de
mexer no portão é do sócio, com revisão.

### Como desfazer

- Site novo com problema: `vercel rollback` (Situação 4, camada do site).
- Manutenção ligada em alguma loja: desligue (passo 7 do roteiro de manutenção). Nenhuma ferramenta
  da casa avisa de manutenção esquecida; a sua lista (loja, endereço e hora) é o único aviso.

---

## Situação 4 — Voltar uma release de todas as lojas (rollback em lote)

> **AVISO — leia antes de qualquer comando desta situação.** O comando da camada "Banco" mexe no
> banco de uma loja de verdade, e o `vercel rollback` do site afeta **todas as lojas ao mesmo
> tempo**. Rollback de banco é com o programador (veja "Quando chamar ajuda" no fim da situação);
> não rode nenhum dos dois sozinho na primeira vez.
>
> **Quebrou o checkout e você ainda não sabe qual das três camadas quebrou, nem se vale desfazer?**
> Comece pela [Situação 8](#situação-8--a-release-quebrou-o-checkout-desfazer-site-funções-e-banco):
> ela ensina a achar a camada, dá a ordem e usa os comandos desta situação.

### O que aconteceu

Você decidiu **desfazer** uma release que já foi para o banco ou para as functions das lojas.

### A verdade sobre o "lote"

**Não existe um comando que volte a frota inteira.** O rollback do banco é **um disparo por loja e
por arquivo**, do mais novo para o mais antigo. Só o site volta de uma vez, e por um comando próprio.
São **três camadas**, e cada uma se volta separada:

| Camada | Como volta | Em lote? |
|---|---|---|
| **Site** | `vercel rollback <produção anterior> --yes --scope gabriels-projects-5a19f6ee`. Use o `producaoAnterior` válido do **primeiro** JSON salvo com `--json` no passo 4. | **Sim**, todos os endereços de uma vez. |
| **Functions** | Reverter a mudança num commit **novo** da base e publicar esse SHA pelo workflow normal. | **Não**: loja por loja. E o commit novo mexe na base (Situação 2). |
| **Banco** | Disparar o `rollback-manual-<versão>_<nome>.sql` pelo `aplicar-migrations.yml`. | **Não**: um disparo por loja e por arquivo. |

Depois de um `vercel rollback`, a atribuição automática de domínios fica desligada até o próximo
`vercel promote`. O rollback do site **não traz o banco de volta**. Voltar o site para antes da 1.5.255
com o banco já na `20261683000000` **trava a conclusão de troca** (detalhe e saída: Situação 8, passo 4).

### Passos — site (afeta TODAS as lojas de uma vez)

**Passo 1 — Ache o ponto de volta.** É o `producaoAnterior` do **primeiro** arquivo salvo com
`--json` quando você promoveu (passo 4 de produção única fonte). Se o arquivo não existe ou o id é
nulo, use o id que estava no ar antes da primeira promoção e que você anotou. **Sem um id válido, não
repita nada**: o id do último relatório pode ser o próprio candidato.

**Passo 2 — Volte o site:**

```powershell
vercel rollback <producaoAnterior> --yes --scope gabriels-projects-5a19f6ee
```

- **Vai aparecer:** a Vercel confirmando no terminal que a produção voltou para esse deployment (o texto exato não conferi).
- **Deu certo se:** o comando termina sem erro e o passo 3 passa.
- **Se aparecer diferente:** erro = nada mudou; não tente outro caminho (nunca `vercel alias set`). Chame ajuda.

**Passo 3 — Confira todas as lojas:**

```powershell
node scripts/frota/conferir-frota.mjs --sha <sha da versão anterior> --vercel
```

(O `<sha da versão anterior>` é o SHA completo (40 caracteres) da release que estava no ar antes. O
`--json` **não** o guarda: ele traz só `producaoAnterior`, que é o id do deployment da Vercel
(`dpl_...`), usado no passo 2. Para achar o SHA: (a) olhe o nome da pasta
`$env:USERPROFILE\frota\<sha40>` da release anterior, se ela rodou pelo orquestrador (é a pasta
de saída dele); ou (b) peça ao programador o commit "release x.y.z" anterior no `git log` da base.
Sem um SHA em que você confie, não rode este passo.)

- **Vai aparecer:** um relatório com uma linha por endereço.
- **Deu certo se:** todos `OK` (todos servem a versão anterior) e o comando sai com 0.
- **Se aparecer diferente:** `ENDERECO_ANTIGO` ou outro achado = o site não voltou em algum endereço; chame ajuda. O site velho sobre um banco já novo é o caso normal de "banco antes do site", mas não conferi migration a migration.

> ⚠ NÃO VERIFICADO EM LOJA REAL: o `vercel rollback` e a conferência depois dele.

### Passos — banco

**Passo 1 — Decida se o banco precisa mesmo voltar.** Reflita antes: uma migration que a frota
aplica sozinha só passou pela trava de texto por ser **aditiva** (criar, nunca apagar). Em geral, se
o problema está no **site**, voltar só o site resolve e não mexe em dado nenhum. Voltar o banco só
vale quando a **própria migration** é o problema. A decisão é sua, caso a caso.

**Passo 2 — Ache o arquivo de rollback e o jeito de desfazer daquela release.** Cada migration tem o
seu "desfazer" escrito na seção da release dela em produção única fonte:

```powershell
Select-String -Path docs\runbooks\producao-unica-fonte.md -Pattern "rollback-manual-<versão da migration>"
```

- **Vai aparecer:** a(s) linha(s) do runbook com o nome do arquivo e as condições (ordem, dado que se perde).
- **Se aparecer diferente:** nenhuma linha = não há "desfazer" documentado. **Pare e chame ajuda.**

**Passo 3 — Dispare, por loja, do arquivo mais novo para o mais antigo:**

```powershell
gh workflow run aplicar-migrations.yml --repo BielWeed/ikcous-marketplace --ref claude/app-major-upgrade-wmc8x2 -f projeto=<nome da loja no lojas.json> -f expected_sha=<sha40 do topo da base> -f migracoes=rollback-manual-<versão>_<nome>.sql
```

- `projeto` é o nome da loja no menu do workflow, igual a `scripts/frota/lojas.json`: hoje `ikcous-publicada` (a IKCOUS) e `savy`. O menu ainda tem `loja` e `sandbox`: são alvos **legados**; `loja` vai para o **mesmo banco da IKCOUS** e dispensa `expected_sha`. Não use nenhum dos dois.
- `expected_sha` é o topo da base **agora**, igual ao commit do run, e o arquivo de rollback precisa existir nesse commit. Por isso a base não pode mexer no meio (Situação 2).
- **Um arquivo por disparo** (migration e rollback não se misturam na mesma lista).
- **Vai aparecer:** o run entra na fila; acompanhe com `gh run list --repo BielWeed/ikcous-marketplace --workflow aplicar-migrations.yml --limit 5` e `gh run watch <id>`.
- **Deu certo se:** o run termina **verde**. O rollback apaga a linha dessa versão no ledger da loja na mesma transação.
- **Se aparecer diferente:** run vermelho = nada foi desfeito; leia a mensagem e chame ajuda. **Não repita** o disparo antes de ler o erro.

Tempo (estimativa): cerca de 40 s por arquivo e loja (medido para o apply em 29/11/2026), em fila
**por banco**: bancos diferentes andam em paralelo, o mesmo banco espera a vez. À mão, o que pesa é
a digitação por loja.

**Passo 4 — Depois de cada loja, confira.** Rode o ensaio (Situação 1, passo 2). A loja com a
migration desfeita aparece como **atrasada** de novo ("faltam no ledger: <versão>"). Isso é o
esperado.

**Cuidado — o efeito completo.** O arquivo da migration desfeita **continua na base**. Com o ledger
sem a linha, a loja que a perdeu volta a parecer atrasada: ela **bloqueia o `--promover` de qualquer
release seguinte**, e a frota (o orquestrador) tentará **reaplicá-la**. Enquanto você não decidir,
**nenhuma release sai**. As saídas são decisão sua, com o programador: (1) reaplicar a migration, ou
(2) tirá-la da release por commit novo na base, ou pela lista `migrationsForaDaRelease` de
`scripts/frota/politica.json`. Não rode o orquestrador para essa release de novo antes de decidir.

> ⚠ NÃO VERIFICADO EM LOJA REAL: esse comportamento do orquestrador depois de um rollback de banco.

### Rollback comum × rollback destrutivo

- **Comum** (`rollback-manual-<versão>_<nome>.sql`): devolve o corpo antigo das funções e tira o que a
  migration criou. Roda pelo workflow acima. **Alguns rollbacks comuns também apagam tabela ou
  coluna** (por minha contagem, mais de 40 dos 288 arquivos têm `DROP TABLE`, `DROP COLUMN` ou
  `DELETE` fora de comentário; por exemplo `rollback-manual-20261177000000_o_financeiro_da_loja_nasce.sql`
  e `rollback-manual-20261141000000_caderneta_da_frota.sql`). Pelo workflow, o apply de cada arquivo
  recusa `DROP TABLE` ou `DROP COLUMN` de objeto que já existia (`scripts/publicacao/impressao-digital.sql`,
  cabeçalho): o run **fica vermelho e não grava nada**. **Run vermelho com "tabela sumiu" = pare e
  chame o programador; não force por outro caminho.**
- **Destrutivo** (`rollback-manual-destrutivo-<versão>_<nome>.sql`): **APAGA** a tabela ou a coluna e o
  dado que está nela, e **isso não se refaz**. Regras:
  - só **depois** do comum;
  - só com ordem sua, **por escrito**, e **depois de guardar uma cópia** do que será apagado;
  - **o workflow não roda esse arquivo**: o `aplicar-migrations.yml` só aceita o nome
    `rollback-manual-<14 dígitos>_...`, e o arquivo destrutivo exige uma confirmação na sessão do
    banco que o workflow não tem como pôr. A frase da confirmação **muda de arquivo para arquivo**:
    leia o cabeçalho dele. A `20261600000000` pede `SET LOCAL app.confirmo_apagar_pausa_de_vendas =
    'APAGAR'` (vale só até o fim da transação); a `20261242000000` pede um `SET
    app.confirmo_apagar_o_custo_do_dia = 'APAGAR'` **de sessão** (fica valendo até a sessão fechar:
    feche-a logo depois). Quem roda é o programador, num `psql`, com você presente, e só com a sua
    decisão.

### Armadilhas conhecidas

- **Versão de 13 dígitos** (por exemplo `rollback-manual-2026110000000_o_estorno_nasce_no_ledger.sql`): o workflow só
  aceita 14. **Não renomeie** o arquivo nem dispare: pare e peça aprovação para um procedimento manual.
- **Faixa histórica** `20261160` a `20261166` na IKCOUS e na Savy: o workflow recusa reaplicar **e**
  desfazer.
- **Ordem:** do mais novo para o mais antigo. Algumas releases têm uma ordem própria escrita na seção
  delas (um rollback recusa começar se o mais novo não foi antes).

### Quem decide

**Você**, caso a caso: se o banco volta, em quais lojas e se algum dado pode ser apagado. Nada disso
é automático.

### Quando chamar ajuda

Em **todo rollback de banco que você nunca fez antes** (a primeira vez, faça junto com o programador).
E sempre que: não houver "desfazer" documentado, o run ficar vermelho, o caso for o destrutivo, ou a
loja for a IKCOUS ou a Savy.

### Como desfazer o rollback

Aplicar a migration de novo, pelo caminho normal (com a linha fora do ledger, a guarda do workflow
não recusa). Não use `permitir_reaplicar`.

> ⚠ NÃO VERIFICADO EM LOJA REAL: desfazer um rollback de banco.

Trava mútua (já na base): durante uma frota do `frota.yml`, o `gh workflow run` à mão numa loja da
organização central **recusa começar** (`trava-mutua.mjs`, chamada em `aplicar-migrations.yml`,
`publicar-functions.yml` e `conferir-banco-da-loja.yml`). Ela **só vale para lojas da organização
central**: IKCOUS, Savy, `loja` e `sandbox` ficam fora dela. Para essas quatro, nada impede o disparo à
mão enquanto o orquestrador do PC roda; só a fila por banco espera a vez. Não dispare rollback com uma
frota rodando: pare a frota antes (Situação 8, passo 1).

---

## Situação 5 — Restauraram o banco de uma loja de um backup

### O que aconteceu

O banco de uma loja voltou para o estado de um backup, por defeito, perda de dado ou decisão. Duas
coisas diferentes têm o mesmo botão no painel, e **só a segunda é esta situação**:

| | O que é |
|---|---|
| **"Restore project"** (projeto pausado) | Traz de volta um projeto que o Supabase pausou, **com os dados como estavam**. Não é backup. Veja [estado de vida da loja](estado-de-vida-da-loja.md). |
| **Restauração de um backup** | O banco volta para o estado de um dia **passado**. **Tudo o que entrou depois some.** |

### O que se sabe sobre o backup (para decidir antes de restaurar)

- O backup é **diário**, com retenção de **7 dias**, e **sem ponto de restauração em qualquer
  instante** (PITR). Medido na IKCOUS em 05/08/2026 (`docs/onboarding/03-SETUP-AMBIENTE.md`, seção 9);
  a loja nova pode ser diferente. Confira a de agora:

  ```powershell
  supabase backups list --project-ref <ref da loja>
  ```

  - **Vai aparecer:** a lista dos backups, com data e hora.
  - **Se aparecer diferente:** erro de login ou sem lista = a loja pode não ter backup; **pare**.
- **Tudo o que a loja gravou depois da hora do backup some:** pedidos, cadastros de clientes,
  alterações do painel. O dinheiro que o Mercado Pago cobrou depois dessa hora **não** some de lá:
  fica um pagamento sem pedido. Isso é um assunto próprio (reconciliar), com o programador.
- Os **arquivos** do Storage (fotos) **não** estão no backup do banco, segundo a documentação do
  Supabase: só os registros que apontam para eles. As **functions** e os **segredos** também não são
  parte do banco, então a restauração não deve mexer neles (isto último eu não conferi na doc de
  backup do Supabase). Se ficarem diferentes da release, o ensaio mostra e a frota republica.
- **Restaurar sobrescreve o banco de agora; não há como desfazer.** Antes, se der, tire uma cópia
  (esquema e dados), no PC, fora do repositório (tem dado de cliente):

  ```powershell
  node scripts/frota/copiar-banco.mjs --loja <nome no lojas.json>
  node scripts/frota/copiar-banco.mjs --loja <nome no lojas.json> --aplicar
  ```

  - O primeiro é só ensaio (não roda nada, diz o que faria). O segundo grava a cópia em
    `%LOCALAPPDATA%\ikcous\copias\`. Exige o Docker Desktop ligado. A receita completa está em
    [org-central-supabase.md](org-central-supabase.md), na seção "A cópia do banco no PC (`copiar-banco`)".

> ⚠ NÃO VERIFICADO EM LOJA REAL: o que acontece com os pagamentos feitos depois do backup (é a
> consequência lógica de o pedido sumir; ninguém rodou isso numa loja).
>
> ⚠ NÃO VERIFICADO EM LOJA REAL: nenhum script deste repositório restaura backup (o `supabase backups
> restore` do CLI só trabalha com PITR, que as lojas não têm). A restauração é feita no painel do
> Supabase da loja (a tela de Database e Backups); os nomes das telas mudam. Se não achar, pare e
> chame o programador (com um print **sem chaves**).

### Passos depois da restauração

**Passo 1 — Anote a hora do backup restaurado e o nome da loja. Não rode a frota ainda.**

**Passo 2 — Veja o que a loja tem agora (só leitura):**

```powershell
node scripts/frota/publicar-release.mjs --sha <sha40> --deployment <dpl_...>
```

- **Vai aparecer:** no bloco da loja, `faltam no ledger: <versões>`, e a lista de lotes com a decisão do portão.
- **Por quê:** o ledger fica **dentro do banco da loja**, e o apply registra a versão **na mesma
  transação** da migration. Por isso, na restauração, **o ledger e os objetos voltam juntos**: a
  loja não "esquece" só uma das metades.
- **Deu certo se:** as migrations que entraram depois do backup aparecem como faltando, na ordem, e
  cada lote mostra a decisão `CONFERIR` (tirar a ficha) ou `APLICAR`.
- **Cuidado:** "faltam no ledger: nenhuma" **não** prova que a loja está inteira. As migrations de
  `migrationsForaDaRelease` não entram nessa conta (veja o aviso no passo 3).

**Passo 3 — A frota recompõe, em ordem, o que a release exige.** Sem diário velho na pasta, o
orquestrador trata a loja como uma loja atrasada comum: para cada lote faltando, **ficha "a"
negativa** (confirma que os objetos não estão lá), conferências de antes, **apply**, **ficha "a"
positiva**, um lote por vez. Rode como na Situação 1, passo 5, com uma **pasta de saída nova**.

> **ATENÇÃO — o portão e a frota NÃO reaplicam as migrations de `migrationsForaDaRelease`.** A lista
> está em `scripts/frota/politica.json` (hoje `20261201000000`, `20261400000000`, `20261404000000`
> e `20261407000000`) e o portão as **exclui** das migrations exigidas
> (`exigencia-da-release.mjs:91`, `migrationsDaRelease`; re-exportada em `publicar-release.mjs:159`). A `20261404` e a `20261407` mexem em
> **permissão**: a 404 recorta a leitura da tabela `devolucoes` (tira o `SELECT` da tabela inteira de `authenticated`, para a nota interna da inspeção não chegar à cliente), e a 407
> faz `REVOKE ALL` da tabela de credenciais de frete (`store_shipping_credentials`) para `anon` e
> `authenticated`. **Uma loja restaurada de um backup anterior a elas passa no ensaio com "PRONTO"
> e a permissão antiga (acesso amplo à tabela de credenciais de frete) VOLTA, sem nenhum
> alarme.** Depois de restaurar, o programador confere e reaplica essas migrations **à mão, com
> revisão**, como manda a seção "Fora da release, de propósito" de
> [produção única fonte](producao-unica-fonte.md).

### Os becos (saídas honestas)

| O que aparece | O que significa | Saída |
|---|---|---|
| **`REAPLICAR`**: "o portão pede aplicar ... de novo, mas o disparo ... já aplicou nesta execução: apply nunca se repete — diagnóstico com o dono" | A pasta de saída é a **mesma** da frota de antes da restauração: o diário diz que o apply daquela loja já saiu, e o orquestrador nunca repete um apply que o diário registra. Mas a restauração **apagou** esse apply do banco. | O `--resolver` **não** resolve (o apply do diário terminou com sucesso, e o `--resolver` só destrava o incerto, falhado ou recusado: "não há o que resolver"). A saída que o código oferece é **abrir uma pasta `--saida` nova** (diário novo, sem a memória velha). O que protege é o ledger vivo e o workflow (recusa a versão já registrada). Faça isso **só com o programador**: o diário novo também esquece qualquer outro disparo incerto das **outras** lojas. |
| **`BACKFILL_MANUAL`** | O ledger **não** voltou junto com os objetos (a ficha "a" diz que o objeto existe, mas falta a linha no ledger). O próximo passo seria gravar **só o registro**, e isso a frota não faz. | Com o programador. O backfill só existe em faixas fixas do workflow, para as lojas assinantes (hoje IKCOUS e Savy; `gravar_ledger`, `confirmar=GRAVAR`). Quando o lote não declara backfill, o portão diz "registrar à mão é decisão do dono; nenhum apply". |
| `PORTAO_PAROU` com "contradição — o ledger já registra parte dele" ou "estado parcial" | O backup pegou o **meio** de um lote: parte está no banco, parte não. | **Pare.** Diagnóstico com o programador; nenhum apply. |
| "o lote é histórico e NUNCA se aplica" | O backup é anterior a um lote histórico, que não se reaplica. | O que faltar vira migration nova para a frente, com o dono. |
| `APPLY_MANUAL` ou `TRAVA_DE_TEXTO` | Um dos lotes que faltam não é do tipo que se aplica sozinho. | O lote se aplica à mão, com revisão. Chame ajuda. |

### Quando chamar ajuda

**Quase sempre.** Restaurar backup é decisão que mexe em dado de cliente e em dinheiro. Chame antes
de restaurar e depois, para reconciliar pagamentos e conferir o que sumiu.

### Como desfazer

**Não há como desfazer a restauração.** O que se faz é recuperar para a frente: a frota recompõe as
migrations que a release exige (passo 3); o programador reaplica à mão, com revisão, as de
`migrationsForaDaRelease` (que a frota **não** recompõe) e reconcilia o que se perdeu. Se você tirou a cópia do estado
anterior (`copiar-banco.mjs`), ela é o que sobra.

---

## Situação 6 — O token da loja foi recusado (401 ou 403)

### O que aconteceu

O workflow (apply, conferir ou publicar function) parou logo no começo com uma frase como: **"sem
acesso legítimo à <loja> por SUPABASE_ACCESS_TOKEN_<NOME> — bloqueio concreto"**. É a API de gestão do
Supabase recusando o token daquela loja (HTTP 401 ou 403). O workflow **nunca tenta outro segredo
nem outro alvo** (`scripts/publicacao/aplicar-migrations.cjs:74-76,96-98` e
`scripts/frota/lojas.cjs:263-265`; o `conferir-banco-da-loja.yml` declara a mesma regra num
comentário em `:634-636`; no `publicar-functions.yml` não achei essa frase, então não afirmo que valha lá). No
orquestrador, o run termina vermelho e a loja para em `RUN_FALHOU` (e `FALHA_ANTERIOR` na vez
seguinte).

### Passos

1. **Abra o run no Actions** (o link está no `resumo.md`) e leia a linha do erro.
   - **Deu certo se:** você achou a frase "sem acesso legítimo ... bloqueio concreto" e o nome do segredo.
   - **Se aparecer diferente:** outro erro = não é esta situação; volte ao passo 3 da Situação 1.
2. **Não tente outro segredo, outro alvo nem repetir o run.** Nada foi gravado: o run para na
   primeira chamada ao banco, antes de qualquer SQL. Se o run já tinha começado a aplicar quando o erro
   apareceu, trate como apply incerto (Situação 1, passo 4).
3. **Chame o programador.** Token vencido, revogado ou sem o escopo certo é problema de credencial, e
   **credencial é sua**: quem cria ou renova o segredo no GitHub é você, na tela do GitHub. **Nunca
   cole token em conversa.** Onde ler: [org-central-supabase.md](org-central-supabase.md) (receita "O
   token dos workflows e a prova do escopo", para lojas da organização central) e
   [rotacao-credenciais-supabase.md](rotacao-credenciais-supabase.md). Este último é sobre a **senha
   do banco e a chave `service_role`**, não sobre o token de gestão: não achei um procedimento escrito
   só para renovar o `SUPABASE_ACCESS_TOKEN_<NOME>` de uma loja assinante.
4. **Com o token renovado**, destrave o disparo (Situação 1, passo 4, com `falhou-corrigido`) e
   retome (passo 5).

### Quando chamar ajuda e como desfazer

Sempre que aparecer. Não há o que desfazer (nada foi gravado).

> ⚠ NÃO VERIFICADO EM LOJA REAL: nenhum token foi recusado de verdade; o texto vem do workflow.

---

## Situação 7 — Uma function não subiu (BOOT, GATEWAY, SEGREDO_AUSENTE)

### O que aconteceu

Depois do banco, o orquestrador publica as **functions** (o código do servidor de cada loja) e faz
uma chamada inofensiva para provar que subiram. Se a prova falha, a loja **para** com o motivo e um
"comando de volta":

| Motivo | Em palavras simples |
|---|---|
| `BOOT` | A function respondeu erro de servidor (5xx, `BOOT_ERROR`): ela não conseguiu nem ligar. |
| `GATEWAY` | A resposta é a do portão da Supabase (404, ou 401 sem chave), não a da function. |
| `SEGREDO_AUSENTE` | A function ligou, mas falta um segredo no ambiente da loja (a `auth-send-email` sem `SEND_EMAIL_HOOK_SECRET`, a `reconciliar-pagamentos`). |
| `TIMEOUT` | A function não respondeu no prazo (conta como falha, como o `BOOT`). |
| `VERIFY_JWT` | A function está no ar com a regra de login (`verify_jwt`) diferente da que o `config.toml` da release manda. |
| `CODIGO_DIFERENTE` | O código no ar não é o da release. |
| `LOGS_NAO_LIDOS` | Os logs não se leram: sem eles não há prova (a loja para). |
| `CHAMADA_FALHOU`, `RESPOSTA_ESTRANHA`, `SEGREDOS_NAO_LIDOS` | A rede falhou, a resposta veio num formato que não se reconhece (página HTML, texto, JSON quebrado) ou a lista de segredos não se leu: **incerto** (código de saída 3), não diz se subiu. |

**O ponto que muda o que fazer:** em todos esses motivos o disparo que **publicou** a function já
terminou com **sucesso**; o que falhou foi a **prova** (ou a conferência) depois dele. Por isso o
diário não tem nenhum disparo pendente para destravar.

### Passos

1. **Leia o `loja-<ref>.md` da loja.** Ele traz o motivo e o "comando de volta" (republicar a
   function a partir do SHA anterior). O comando é só texto: nada foi executado.
2. **Não cole o "comando de volta" sem o programador.** Ele troca o código da function **no ar numa
   loja de verdade** pelo da versão anterior.
3. **Chame o programador**, levando o `resumo.md` e o `loja-<ref>.md`.
   - `SEGREDO_AUSENTE`: quem cria o segredo é você, na tela do Supabase ou com o programador. Nunca
     cole o valor em conversa.
   - **A `auth-send-email`:** mesmo com o nome do segredo presente, **o valor pode estar errado**: depois
     de uma release que a publica, confira o login com código por e-mail na loja (os logs da function
     não são lidos pela prova; veja "Pendências" no passo 3 de [produção única fonte](producao-unica-fonte.md)).
4. **Não use o `--resolver` (o destravar da Situação 1, passo 4) aqui.** Como o disparo de
   publicação terminou com sucesso, o comando recusa com "não há o que resolver". E a frota **não
   republica** uma function cuja publicação já está como sucesso: ela só **prova de novo**. A frase "a
   frota republica e prova" vale apenas para disparo que **falhou** ou ficou **incerto** (Situação 1,
   passo 4). O que fazer depende do motivo:
   - **`SEGREDO_AUSENTE`:** com o segredo criado (passo 3), rode a frota de novo, com a linha "Rodar de
     novo" do `resumo.md` (Situação 1, passo 5). Ela só prova de novo; não publica nada.
   - **`CHAMADA_FALHOU`, `RESPOSTA_ESTRANHA`, `SEGREDOS_NAO_LIDOS`, `LOGS_NAO_LIDOS`:** a prova não
     conseguiu dizer se a function subiu. Rodar a frota de novo é seguro (só prova de novo). Se o
     mesmo motivo voltar, é com o programador.
   - **`TIMEOUT`:** a tabela acima o trata como **falha**, como o `BOOT` (a function não respondeu no
     prazo), não como incerto. Mas rodar a frota de novo é inofensivo (só prova de novo, com uma
     chamada que não mexe em nada) e ajuda a separar um atraso passageiro de um defeito. Se o
     `TIMEOUT` voltar, trate como o `BOOT`, na linha de baixo.
   - **`BOOT`, `GATEWAY`, `VERIFY_JWT`, `CODIGO_DIFERENTE`:** o código que está no ar na loja está
     ruim. Rodar a frota de novo **não conserta** (ela só prova de novo e para no mesmo motivo). Voltar
     a function ou publicar uma correção é **decisão do programador**, e há dois caminhos:
     - **Commit novo na base, que vira uma release nova (Situação 2).** É o caminho que fecha: a frota
       nova publica e prova a function e chega a `PRONTA`. O rollback de functions da Situação 4 é
       esse mesmo caminho.
     - **O "comando de volta" do resumo (publicar a function à mão, a partir do SHA anterior).** Ele
       **não fecha** a frota: ao rodar de novo na mesma pasta de saída, a frota nota que a function
       mudou no ar depois de a frota a publicar e **para** em `FUNCTION_MUDOU_DEPOIS_DA_PUBLICACAO`
       ("alguém publicou por cima: a frota não republica sozinha"). Serve para estancar o problema na
       loja, mas a loja não chega a `PRONTA` com a function voltada: depois dele, quem fecha é o commit
       novo da linha de cima.
   - **Vai aparecer:** na rodada nova, a loja volta a ser provada (a function com publicação já
     feita não é publicada de novo) e segue para as seguintes.
   - **Deu certo se:** a frota termina com `Frota: PRONTA (código 0)` e a loja aparece como `RELEASE`
     no `resumo.md`.
   - **Se aparecer diferente:** parou de novo no mesmo motivo = a causa não foi consertada; **não**
     repita: chame o programador. Parou num motivo novo = volte ao passo 1.

### Quando chamar ajuda e como desfazer

Sempre. Para voltar a function de uma loja, o caminho escrito é o rollback de functions da Situação 4
(commit novo na base e publicação pelo workflow normal); o "comando de volta" do resumo é a mesma ideia
e só roda com o programador.

> ⚠ NÃO VERIFICADO EM LOJA REAL: nenhuma prova de boot falhou de verdade; o texto vem de
> `orquestrador/prova-de-boot.mjs` e do cabeçalho de `orquestrador/loja.mjs`.

---

## Situação 8 — A release quebrou o checkout (desfazer site, funções e banco)

Escrita em 02/12/2026. Cenário: a release subiu na sexta à tarde, e às 18h20 uma lojista liga: "o
Pix não gera". Há 150 lojas. Você quer **desfazer**. O que esta situação dá e o que não dá:

| Dá | Não dá |
|---|---|
| Três perguntas para achar **qual camada** quebrou (site, funções ou banco) | Tempo medido: nenhum passo foi cronometrado numa loja de verdade |
| Uma regra para decidir "desfazer" ou "consertar para a frente" | Um botão que volte tudo: **só o site volta de uma vez** |
| A ordem que proponho: **site, depois funções, depois banco** (site antes do banco está escrito em quatro lotes; o resto é inferência; uma exceção escrita, no lote `20261209`/`20261210`) | Comando próprio de volta das funções (onde mora o pagamento) ou do banco: não existe; a volta das funções é uma release nova |
| O caminho exato para voltar o site, com cliques | Garantia de que a cliente parada no carrinho receba a versão boa sozinha |
| Como parar a frota no meio | |

> ⚠ NÃO VERIFICADO EM LOJA REAL: nada desta situação foi rodado em loja de verdade. O texto vem da
> leitura do código da base (commit `ef3b2bdc7`) e da documentação da Vercel (páginas de 07/07/2026 e
> de 17/03/2026). O que eu não consegui conferir vem marcado onde aparece.

### O que aconteceu

Uma release sobe em **três camadas, nesta ordem**: o banco de cada loja, depois as functions (o código
do servidor, onde moram o pagamento e o aviso do Mercado Pago), e por último o site
(`producao-unica-fonte.md`, passo 3 antes do passo 4, e a frase "banco → functions → front" na linha 233;
o orquestrador só faz o banco e as functions: `orquestrar-release.mjs:3-4`). O checkout cria o
pagamento chamando a function `criar-pagamento` (`src/hooks/useOrders.ts:5996-6004`).

**Por isso, quando o checkout quebra, o culpado mais provável é a function, não o site**: ela subiu
horas **antes** do site. (É regra de bolso, não medida: o passo 2 abaixo é que decide.) Voltar só o
site, nesse caso, não conserta nada. E as três camadas voltam de jeitos diferentes:

| Camada | Volta como | Em lote? | Rápido? |
|---|---|---|---|
| **Site** (o que a cliente vê) | Um comando ou 5 cliques no painel da Vercel | **Sim**: um projeto só serve as 150 lojas (`producao-unica-fonte.md:22-26`) | Sim: a Vercel diz que o rollback "usually finishes within seconds" (doc de 07/07/2026; não medido aqui) |
| **Functions** | Um commit novo de reversão na base, publicado loja a loja | Só pelo orquestrador, tratando a reversão como release nova (não ensaiado); à mão, não | **Não**: é uma release inteira (passo 5) |
| **Banco** | Um disparo por loja e por arquivo `rollback-manual-*.sql` | **Não** | **Não**: à mão (passo 6) |

### A ordem que proponho: site, depois funções, depois banco

É a ordem da subida **ao contrário**: o que subiu por último sai primeiro. Ela não está escrita como regra
geral no roteiro; o que está escrito é a parte do site antes do banco, lote a lote (abaixo).

- **Site antes do banco** está escrito em quatro lotes do roteiro: em três deles o "Desfazer" manda retirar
  o front novo antes de (ou e) executar o rollback-manual (`producao-unica-fonte.md:2695`, `:2711` e `:2788`),
  e no lote 41 está em `:1803-1808` ("o front vai PRIMEIRO"). Não há regra geral escrita; tratar isso como
  regra geral é inferência minha. Um motivo concreto é a válvula de nível (veja a nota no fim):
  banco desfeito debaixo de um site novo pode fazer a loja responder "em atualização".
- **Funções antes do banco:** esta parte é **inferência minha**, não está escrita em outro roteiro. As
  functions novas foram publicadas **depois** do banco novo (`producao-unica-fonte.md:211`) e podem
  contar com ele; tirar o banco primeiro as deixaria sem chão.
- **Exceção, escrita no próprio roteiro:** no lote `20261209`/`20261210` as functions `criar-pagamento` e
  `webhook-mercadopago` sobem **antes** do banco ("NAO aplique o banco antes de comprovar `criar-pagamento` e
  `webhook-mercadopago` no ar em cada loja", `producao-unica-fonte.md:211-214`). **Ao desfazer esse lote a
  ordem é outra**, e este texto não diz qual: chame o programador antes de mexer.
- Antes de qualquer dos três, **pare a frota se ela ainda está rodando** (passo 1).

### Passo 1 — A frota ainda está rodando? Então pare

Enquanto a frota anda, ela leva a release (e a function quebrada) a mais lojas. Parar é seguro: o
orquestrador nunca promove o site (regra 1 e `orquestrar-release.mjs:16-18`).

**O jeito de parar depende de onde a frota está rodando**, e quem decide é a Pergunta 1 abaixo.
Não pule direto para o `Ctrl+C`: para as lojas da organização central ele **não para nada** (veja
"Duas esteiras" no começo deste arquivo).

#### Pergunta 1 — Tem um "Frota das lojas" andando no GitHub?

O GitHub chama de "em andamento" mais do que `in_progress` e `queued`: também `waiting`, `pending` e
`requested` (a mesma lista que a trava mútua usa, em `scripts/frota/orquestrador/trava-mutua.mjs`). Por isso
a pergunta **não filtra por estado**: ela lê os 5 runs mais novos e separa, no PowerShell, tudo o que **não**
terminou. Você não digita nem conta nenhum caractere do `sha`: o comando o entrega inteiro.

1. Abra o PowerShell na pasta do repositório e rode os comandos abaixo, **um de cada vez**:

   ```powershell
   $runs = gh run list --repo BielWeed/ikcous-marketplace --workflow frota.yml --limit 5 --json number,status,headSha | ConvertFrom-Json
   ```

   ```powershell
   $LASTEXITCODE
   ```

   ```powershell
   $ativos = @($runs | Where-Object { $_.status -ne "completed" })
   ```

   ```powershell
   "Runs que NAO terminaram: " + $ativos.Count
   ```

   ```powershell
   $ativos | Format-Table number, status, headSha -AutoSize
   ```

2. **Vai aparecer:**
   - o `$LASTEXITCODE` tem de ser **`0`**. Qualquer outro número (ou erro de login do `gh`, ou de rede) = a
     leitura falhou, e uma leitura que falhou também deixa `$ativos` vazio: **não conclua que "não tem
     job"**. Trate como se tivesse e chame o programador antes de qualquer outra coisa;
   - a frase `Runs que NAO terminaram: N`;
   - se N for 1 ou mais, uma tabela com uma linha por run: o número do run, o estado (`in_progress` =
     andando, `queued` = na fila, `waiting`, `pending` ou `requested` = prestes a andar) e o `headSha`, que é
     o `sha` completo (40 caracteres) da versão. Ele cabe na janela do PowerShell: o título do run
     (`frota das lojas na versao <os 40 caracteres do sha>`, do `run-name` do `.github/workflows/frota.yml`)
     tem 66 caracteres e, somado às outras colunas da tabela do `gh`, **pode ser cortado** numa janela
     estreita do PowerShell, por isso a tabela não usa o título.
     Esse `headSha` é o `sha` da versão porque o primeiro passo do job recusa o disparo se o `sha` que você
     informou não for igual ao commit do run (`frota.yml:164`).
3. **Como decidir:**
   - **N é 1 ou mais:** o job está andando ou prestes a andar. **Vá ao Caminho B (a tag)**. Anote o número
     do run.
   - **N é 0 (e o `$LASTEXITCODE` deu `0`):** não há job. Se a janela do PowerShell com
     `orquestrar-release.mjs` ainda está aberta, vá ao Caminho A (`Ctrl+C`). Se ela já fechou, o PC
     desligou ou você já apertou `Ctrl+C`: a esteira do PC já parou, vá ao passo 2.
4. **Se aparecer diferente:** a tabela com `headSha` vazio (campo ausente) ou erro do PowerShell dizendo
   que não dá para chamar um método numa expressão de valor nulo = o `gh` devolveu algo diferente do
   esperado: **pare e chame o programador** com o texto do erro.

#### Caminho A — só a esteira do PC está andando: `Ctrl+C`

Vale para IKCOUS, Savy e lojas de fora da organização central, e **só quando a Pergunta 1 voltou vazia**.

1. Na janela onde ele roda, aperte `Ctrl+C`. **Não cancele nenhum run no GitHub**: o run já disparado
   continua lá, e cancelar no meio de um apply deixa o banco incerto (Situação 1, "O que
   aconteceu").
2. **Vai aparecer:** a janela volta ao prompt (`PS C:\...>`). O orquestrador **não tem tratamento de
   `Ctrl+C`** (não achei `SIGINT` nem `process.on(` em `scripts/frota/`): ele morre na hora e **não escreve o
   `resumo.md`**, que só nasce no fim da execução.
3. **O que fica de trabalho:** até 10 lojas (`--em-voo`) podem ter um disparo "sem desfecho"; na
   retomada viram `RESOLVER_A_MAO` (Situação 1, passo 4). Isso só importa quando você for **retomar** a
   frota; para desfazer, não importa.
4. **Deu certo se:** nenhum run novo de "Publicar edge functions" ou "Aplicar migrations" aparece na
   aba Actions do GitHub depois de alguns minutos. Os que já estavam rodando terminam sozinhos.
   **Atenção: esta prova só vale no Caminho A.** Quem aplica e publica para as lojas da organização
   é o job por dentro, **sem abrir esses runs**; com o job andando, "nenhum run novo" aparece mesmo
   com a frota ainda publicando.
5. **Se aparecer diferente:** a janela já fechou, ou o PC desligou: a esteira do PC já parou; vá ao passo 2.

#### Caminho B — o job `frota.yml` está andando: a tag `frota-parar-<sha12>`

`Ctrl+C` aqui **não ajuda**: só derruba quem espera no seu PC, e o job continua publicando dentro do
GitHub. **Nunca cancele o run** (cancelar no meio de um apply deixa o banco em estado incerto): o jeito de
parar é criar uma tag. O job a procura e, achando, **não abre loja nova** (motivo `SINAL_DE_PARAR`);
as lojas que já estavam em voo terminam o passo em que estão e param antes do próximo.

1. **Monte o nome da tag, sem contar caractere.** Ainda no mesmo PowerShell da Pergunta 1 (as variáveis
   `$ativos` e `$runs` precisam existir; se você fechou a janela, refaça a Pergunta 1), rode:

   ```powershell
   $tags = @($ativos | ForEach-Object { "frota-parar-" + $_.headSha.Substring(0,12) } | Select-Object -Unique)
   ```

   ```powershell
   $tags
   ```

   - **Vai aparecer:** uma linha por versão que não terminou, no formato `frota-parar-` seguido de 12
     letras/números. Exemplo inventado: se o `headSha` é `abcdef0123456789...`, a linha é
     `frota-parar-abcdef012345`. Costuma ser uma linha só; **duas ou mais** = há dois runs (um andando e
     outro na fila, de versões diferentes): crie as duas tags, é o que o comando do passo 2 faz.
   - **Se `$tags` aparecer vazio:** `$ativos` está vazio, ou seja, **nenhum run está sem terminar** e não há
     o que parar por tag: volte à Pergunta 1. (Um erro "não é possível chamar um método em uma expressão
     de valor nulo" = o `headSha` veio vazio: pare e chame o programador.)
2. **Crie a tag e envie ao GitHub**, na pasta do repositório, **um comando por vez**:

   ```powershell
   foreach ($t in $tags) { git tag $t }
   ```

   ```powershell
   foreach ($t in $tags) { git push origin $t }
   ```

   - **Vai aparecer:** o primeiro comando não escreve nada; o segundo escreve algumas linhas por tag e uma
     delas tem `[new tag]` (conferir o texto exato).
   - **O `git push` é o que vale.** O job procura a tag **no GitHub**, não no seu computador
     (`frota-no-job.mjs:1486-1502`, pela API do GitHub): tag que ficou só na sua máquina não para nada.
     Nenhum workflow deste repositório dispara por tag (conferido: não há `tags:` em `.github/workflows/`).
   - **Se aparecer diferente:** `fatal: tag ... already exists` = a tag já existe na sua máquina:
     rode só o segundo comando. Erro de permissão ou de login no `push`: **pare e chame o programador**;
     não tente outro jeito de parar.
3. **Confira, agora, que a tag está no GitHub com o nome certo.** Este é o único teste que você faz **na hora**:
   o job só mostra se viu a tag quando terminar (passo 5), e ele pode levar até 5 horas e meia (o teto do job é
   de 330 minutos). Uma tag com 1 caractere errado **não para nada** e você só descobriria no fim.

   ```powershell
   foreach ($t in $tags) { if (git ls-remote --tags origin $t) { "$t : EXISTE no GitHub" } else { "$t : NAO existe no GitHub" } }
   ```

   - **Deu certo se:** cada linha diz `EXISTE no GitHub`.
   - **Se aparecer `NAO existe`:** o `push` não chegou. Refaça o segundo comando do passo 2; se continuar,
     chame o programador.
   - **Para ver com os seus olhos** (e comparar com o `headSha`):

     ```powershell
     git ls-remote --tags origin "frota-parar-*"
     ```

     Aparece uma linha por tag existente no GitHub, no formato `<sha do commit>  refs/tags/frota-parar-<12
     caracteres>`. Compare só o **nome** (o que vem depois de `refs/tags/`): os 12 caracteres depois de
     `frota-parar-` têm de ser os **12 primeiros** do `headSha` da tabela da Pergunta 1. O número comprido
     da esquerda é do commit marcado (o da sua pasta) e **não tem de bater** com o `headSha`.
4. **Espere o job reagir.** O job só lê a tag **no máximo uma vez por minuto** (`janela.mjs:22` e `:80`).
   Nesse minuto **algumas lojas novas ainda podem abrir**, e as que já estavam em voo (5 por padrão, no máximo
   10: o campo `em_voo` do disparo) terminam o passo em curso (prazos de uma etapa: aplicar até 30 min,
   function até 25 min). Não apague a tag nem cancele o run durante a espera.
   - **Não abra o Summary ainda, e não espere "2 minutos" para ele aparecer:** a página **Summary** só é
     escrita **quando o passo da frota termina** (`frota-no-job.mjs`, perto da linha 2370), e isso leva o tempo
     da loja mais lenta que estava em voo (até uns 30 a 40 min). Antes disso ela está vazia.
   - **O que olhar enquanto isso:** rode de novo os comandos da Pergunta 1. O run some da tabela (`Runs que NAO
     terminaram: 0`) quando o job termina. Para acompanhar de perto, abra o run no GitHub (aba **Actions**,
     workflow **Frota das lojas**, clique no run) e veja o log do passo em andamento. Não verifiquei se o
     log escreve uma frase própria quando o job vê a tag:
     a prova é o Summary do passo 5.
5. **A prova de que parou é o Summary do run, depois que ele termina, não a falta de runs novos.** No GitHub:
   aba **Actions**, workflow **Frota das lojas**, clique no run e abra a página **Summary** do run (nomes de
   tela: conferir). Procure:
   - o título "Frota das lojas — resumo do job" e, na primeira linha, `Estado: ...` e **saída 1 ou 3**
     (a palavra exata do `Estado` não verifiquei). **Saída 1** = a frota parou. **Saída 3** = parou **e** ficou
     algo incerto (uma loja em voo com um passo que o job não soube dizer se gravou ou não, um run ainda
     andando ou ilegível, ou um artefato que não montou): leia a lista de paradas, os **Alertas** e o
     motivo antes de qualquer outro passo, e **não rode nada de novo** nessa loja
     sem o programador (`orquestrar-release.mjs`, `codigoDaFrota`; Situação 1, passo 1, código 3). A frase do
     item seguinte tem de aparecer nos dois casos;
   - a frase **"A janela de lojas novas FECHOU: SINAL_DE_PARAR — a tag ... existe: um humano mandou parar;
     nenhuma loja nova abre"**;
   - uma linha `Lojas: ... parada(s) · ... fora do ensaio · ... NAO_ABERTA · ... fora do ar/recusada(s) · ...
     PRONTA`. **PRONTA** = a loja já tem a release; **NAO_ABERTA** = nem chegou a abrir, ficou como estava;
     **paradas** = parou no meio de um passo (leia o motivo: pode estar entre as duas versões); **fora do
     ensaio** e **fora do ar/recusadas** são lojas que o job não abriu por outro motivo (leia a linha de
     cada uma).
   - O run **terminar vermelho é o esperado** (o job sai com código 1 quando para). Não é defeito.
6. **Deu certo se:** (a) a Pergunta 1 volta com `Runs que NAO terminaram: 0` (o run saiu de "andando" e da
   fila) **e** (b) o Summary traz `SINAL_DE_PARAR`. O Summary também é a sua lista de quais lojas
   chegaram a receber a release: use-a no passo 2 (ele **não** usa as palavras RELEASE, PARCIAL e
   ANTERIOR, que são do `resumo.md` do PC).
7. **Se aparecer diferente:**
   - **O run continua andando depois de uns 40 minutos:** alguma loja em voo está num passo longo.
     **Não cancele.** Chame o programador com o número do run. (Se o passo 3 deu `EXISTE no GitHub` para
     todas as tags, a tag está certa; o que falta é o job terminar o que já abriu.)
   - **O Summary mostra outro motivo no lugar de `SINAL_DE_PARAR`** (por exemplo `RAMO_ANDOU`,
     `LEITURA_DA_TAG_FALHOU`, `ORCAMENTO_DA_API`, `JANELA_DO_JOB`): o job também fechou a janela por
     esse outro motivo, e a frota parou do mesmo jeito. Anote o motivo e siga ao passo 2.
   - **O Summary diz que a frota terminou PRONTA antes de você criar a tag:** a tag não mudou nada;
     a release já estava em todas as lojas da organização. Siga ao passo 2.
   - **Não consegue abrir o Summary:** chame o programador com o número do run. Sem o Summary você
     não sabe quais lojas receberam a release.

Se existirem **os dois** (o job e a janela do PC esperando por ele), faça o Caminho B: é o job que publica.
Deixe a janela do PC em paz: ela só espera e, quando o job terminar, grava o desfecho em `frota-job.md`
(`orquestrar-release.mjs`). Apertar `Ctrl+C` nela é permitido, mas não para nada e deixa um `trava.json`
velho na pasta (Situação 1, passo 5).

Não dispare rollback de banco à mão com a frota rodando (Situação 4, último aviso): pare primeiro.

### Passo 2 — Ache a camada que quebrou (três perguntas)

**Pergunta A — Em quais lojas o defeito aparece?** Abra o `resumo.md` (Situação 1, passo 1). Cada loja
é `RELEASE` (já tem a release), `PARCIAL` (tem parte) ou `ANTERIOR` (nada). Se o defeito aparece **só
nas lojas `RELEASE`/`PARCIAL` e não nas `ANTERIOR`**, a causa está no banco ou nas functions, porque o
site é o mesmo para todas (`producao-unica-fonte.md:22`). Sem `resumo.md` (a frota foi parada com
`Ctrl+C`), use o ensaio da Situação 1, passo 2: ele mostra por loja
`migrations da release: N; faltam no ledger: ...` e `functions: X em dia, Y não prontas`.
Para as lojas da organização central (as do job), o `resumo.md` não as cobre: a lista delas é o
**Summary** do run "Frota das lojas" (PRONTA = já tem a release; NAO_ABERTA = ficou como estava; paradas = no
meio), como no passo 1, Caminho B.

**Pergunta B — O defeito começou antes ou depois de o site novo ir ao ar?** Compare a hora do primeiro
relato com duas horas:

- a hora em que você rodou o `--promover` (a janela do PowerShell, ou o arquivo `--json` do passo 4 de
  produção única fonte);
- a hora em que cada function foi publicada: no GitHub, aba **Actions**, workflow **Publicar edge
  functions (Supabase)**; o título de cada run diz a loja e as functions
  (`publicar-functions.yml:70`) e o roteiro de produção única fonte explica como abrir um run
  (`producao-unica-fonte.md:245-253`).

Se o defeito **começou antes** de o site ir ao ar, o site velho estava no ar e já falhava: **não é o
site**; é function ou banco. Se começou **depois**, pode ser o site, e a pergunta C e o teste do
passo 4 decidem.

**Pergunta C — O que a release mudou?** Com o programador, ou você mesmo:

```powershell
git fetch origin
git diff --stat <sha da release anterior> <sha da release que quebrou>
```

- **Vai aparecer:** a lista dos arquivos que mudaram, por pasta.
- **Como ler:** nada em `supabase/functions` **nem em `supabase/config.toml`** = nenhuma function mudou
  (o `verify_jwt` de cada function vem do `config.toml`, `publicar-functions.yml:18-20`); nada em
  `supabase/migrations` = o banco não mudou; só `src/` = só o site. O mesmo comando é o da Situação 2,
  passo 2. Arquivos de `supabase/functions/_shared` contam como mudança nas functions que os importam
  (`producao-unica-fonte.md:65-67`).
- **Se aparecer diferente:** não sabe qual é o SHA anterior? Veja o passo 3 da Situação 4 (como achá-lo).

**Resumo da triagem:**

| O que você viu | Camada provável |
|---|---|
| Só lojas `RELEASE`/`PARCIAL` quebradas, e o diff mexe em `supabase/functions` | **Function** |
| Defeito começou **antes** de o site subir | **Function ou banco**, nunca o site |
| Só lojas `RELEASE`/`PARCIAL` quebradas, e o diff só mexe em `supabase/migrations` | **Banco** |
| Todas as lojas quebram, começou **depois** de o site subir, e o diff mexe em `src/` | **Site** (confirme no passo 4) |
| Nada disso fecha | Chame o programador **antes** de desfazer qualquer coisa: o ensaio do passo 2 da Situação 1 dá o estado real |

> ⚠ NÃO VERIFICADO: não existe hoje uma ferramenta que diga "o checkout passou a falhar depois de qual
> passo". A triagem acima é por comparação de horas e de arquivos; é raciocínio, não medida.

### Passo 3 — Desfazer ou consertar para a frente?

**A decisão é sua, caso a caso**, com o programador (como na Situação 4, "Quem decide"). A regra abaixo é
a que eu proponho; **ela nunca foi ensaiada num incêndio de verdade**.

| Camada | Regra proposta |
|---|---|
| **Site** | **Desfaça já**, se há chance de o site ser a causa. É a volta barata (segundos, todas as lojas; para avançar de novo, só pelo `--promover`, não verificado). O pior caso é você voltar o site à toa. |
| **Function** | Desfazer e consertar para a frente **usam a mesma estrada**: um commit novo na base e a publicação loja a loja (passo 5). A escolha é só **qual commit escrever**. Se o defeito **não está identificado e provado**, **reverta**: o código antigo já rodou em produção; um conserto novo ainda não. Se o defeito está identificado, a correção é pequena e tem teste, consertar para a frente custa o mesmo caminho e já deixa a release certa. Function de **dinheiro** (pagamento, estorno, aviso do Mercado Pago) quebrada: **na dúvida, reverta**. |
| **Banco** | **Não desfaça por reflexo.** Uma migration que a frota aplica sozinha só passou pela trava de texto por ser **aditiva** (Situação 4, "Passos — banco", passo 1), então em geral o banco novo convive com site e functions antigos. Desfaça só se a **própria migration** é o defeito. Desfazer tem efeito colateral: bloqueia as releases seguintes (Situação 4, "Cuidado — o efeito completo"). |

Enquanto a function quebrada não volta, ela continua no ar em todas as lojas que a receberam: **voltar o
site não a tira de lá**. Sem a function de volta, o Pix continua falhando.

### Passo 4 — Volte o site (todas as lojas de uma vez)

> ⚠ **Voltar só o site trava a conclusão de TROCA, em todas as lojas que já têm o banco novo.** Depois
> que a migration `20261683000000` (troca com a peça entregue) está no banco, o servidor só conclui uma
> troca se o site mandar qual peça foi entregue (`p_entregues`). Voltar o site para uma versão
> **anterior à 1.5.255** (a primeira que manda esse campo: `release 1.5.255`, `git log -S p_entregues`
> em `src/hooks/useDevolucoesAdmin.ts`; o `version.json` mostra a `codeVersion` que está no ar) deixa a
> lojista sem conseguir **concluir** uma troca. Ela vê "Para concluir a troca, diga qual peça foi
> entregue. Se a tela não mostra esse campo, recarregue o app" e **recarregar não resolve**, porque o site
> que volta é o mesmo site velho. **Reembolso, vale-troca e a compra da cliente seguem normais**, e nada
> fica gravado pela metade (a conclusão inteira é recusada). **Para destravar:** promover de novo um site
> a partir da 1.5.255, pelo `--promover` do portão (nunca `vercel promote` à mão), ou, enquanto isso,
> concluir o caso como reembolso ou vale. Se o site que você vai voltar é anterior à 1.5.255, avise as
> lojistas antes. Conferido na leitura da migration (linhas 294-299) e do código do site; **não** foi
> ensaiado numa loja de verdade.

Só quem tem o login da Vercel faz isto: as permissões do projeto negam ao agente (programador) o
`vercel deploy/promote/rollback/alias` (`producao-unica-fonte.md:37-39`). **Se a Vercel pedir login, entre
você mesmo, na sua tela; não mande senha, código ou token a ninguém.**

Duas formas, com o mesmo efeito. Use a do painel se você não tiver o terminal à mão.

**Forma 1 — pelo painel da Vercel (cliques).** Os nomes dos botões são os da documentação da Vercel de
07/07/2026; **não conferi a tela**, que pode estar em inglês.

1. Abra `https://vercel.com/dashboard` e entre na sua conta. Clique no projeto **ickous-marketplace**
   (é o projeto único que serve todas as lojas, `producao-unica-fonte.md:22`).
   - **Vai aparecer:** a página de visão geral do projeto, com um quadro **Production Deployment**.
2. No quadro **Production Deployment**, clique em **Instant Rollback**.
   - **Vai aparecer:** uma janela com o deployment que está em produção agora e os que dá para voltar.
3. Escolha o deployment que estava no ar **antes** da release. Se for o Pro, o botão **Choose another
   deployment** mostra a lista toda; no plano Hobby só aparece **um** (o anterior ao atual).
   - **Como saber qual é:** o da hora logo antes da release. Se você guardou o arquivo `--json` do
     passo 4 de produção única fonte, o `producaoAnterior` dele é o `dpl_...` do ponto de volta
     (Situação 4, "Passos — site", passo 1). **Nunca** escolha pelo "mais novo".
4. Clique em **Continue**.
   - **Vai aparecer:** uma tela de conferência com os **domínios** que vão voltar, um aviso de que as
     variáveis de ambiente não mudam e um lembrete sobre bancos e APIs externos.
   - **Confira:** a lista de domínios tem os endereços das lojas, inclusive os próprios das lojistas. A Vercel
     avisa que domínio personalizado só volta se estava no deployment anterior. **Faltou algum endereço de
     loja? Não confirme: chame ajuda.**
5. Clique em **Confirm Rollback**.
   - **Vai aparecer:** uma mensagem de sucesso, e o quadro de produção mostrando o rollback.

**Forma 2 — pelo terminal** (o comando da Situação 4, "Passos — site"). **Este comando não pede confirmação:
ao apertar Enter, o site de todas as lojas muda na hora.**

```powershell
vercel rollback <producaoAnterior> --yes --scope gabriels-projects-5a19f6ee
```

(`vercel rollback` sem o id volta para um deployment anterior; **prefira com o id**, porque esse "anterior"
pode não ser o bom se houve outra promoção no meio.)

**Como saber que deu certo (nas duas formas):**

1. Abra `https://ickous-marketplace.vercel.app/version.json` no navegador. Ele mostra `codeVersion` e
   `codeSha` (`conferir-frota.mjs:388-402`). **Deu certo se** o `codeSha` é o da release **anterior**.
2. Confira todas as lojas de uma vez, com o SHA completo (40 caracteres) da release anterior:

   ```powershell
   node scripts/frota/conferir-frota.mjs --sha <sha da versão anterior> --vercel
   ```

   **Deu certo se** todos os endereços saem `OK` e o comando termina com 0 (Situação 4, "Passos — site",
   passo 3). Essa conferência lista **todos os aliases do projeto Vercel**, então ela pega domínio de
   lojista que não voltou (`conferir-frota.mjs:17-19`).

**Se aparecer diferente:**

- **Erro dizendo que há um rollback ou promoção em andamento:** a Vercel só faz um por vez no projeto.
  Espere; um pedido parado há mais de 3 minutos deixa de bloquear (doc de 07/07/2026).
- **Só um deployment na lista e ele não é o bom:** plano Hobby. Só se volta um passo. Pare e chame ajuda
  (não consegui conferir o plano da conta). Se houve uma promoção de correção entre a release e o
  problema, o "anterior" é essa correção, não a versão que você quer.
- **O `codeSha` não é o anterior:** o rollback foi para outro deployment. Repita o passo escolhendo o
  certo. **Não** use `vercel alias set` por endereço (Situação 3, item 4).

**Depois do rollback:** a Vercel desliga a atribuição automática de domínios até alguém promover outro
deployment. **Não rode `vercel promote` nem o botão "Manage" do painel para "desfazer o rollback"**: eles pulam
as conferências do portão (regra 2). O caminho certo de voltar a avançar é uma release corrigida, pelo
`--promover` do portão.

> ⚠ NÃO VERIFICADO: que o `--promover` aceite o projeto no estado "depois de um rollback".

> ⚠ NÃO VERIFICADO EM LOJA REAL: o rollback do site, e se o domínio próprio de cada lojista é um
> "domínio do projeto" ou um alias fixo num deployment. O inventário de aliases do projeto é a lista que o
> `--vercel` lê (`producao-unica-fonte.md:59-60`).

**Teste que decide a camada.** Depois do site voltar (e depois do passo 7 para quem estava parada numa tela de
compra), peça à lojista que reclamou para tentar de novo. Se o checkout voltou a funcionar, a causa era o site
e acabou. **Se continua quebrado, a causa é function ou banco**: siga o passo 5. (Não faça pedido de teste numa
loja de verdade só para isto: o pedido fica gravado no banco dela.)

### Passo 5 — Volte as functions (loja a loja; é uma release)

Esta é a parte lenta. **Não existe comando de "voltar as functions de todas as lojas".** O orquestrador não
tem modo de volta: a busca por `rollback` em `scripts/frota/orquestrar-release.mjs` e em
`scripts/frota/orquestrador/` só acha o comentário de parada no canário (`frota.mjs:904` e `:678`). O caminho escrito é este
(`producao-unica-fonte.md:2591-2593`; Situação 7, passo 4):

1. **O programador reverte a mudança num commit NOVO da base** (`git revert`). Não é disparar o workflow
   no SHA antigo: foi escrito assim de propósito (`producao-unica-fonte.md:222-225` e `:264-266`). O
   commit passa por PR e CI como qualquer outro, e mexe na base: **congele-a** enquanto a frota roda
   (Situação 2).
2. **Publique o SHA do commit de reversão** por um destes dois caminhos. Nenhum foi rodado em loja real.
   - **Por loja, à mão** (o workflow normal só dispara à mão, `publicar-functions.yml:13-14` e `:72-73`):

     ```powershell
     gh workflow run publicar-functions.yml --repo BielWeed/ikcous-marketplace --ref claude/app-major-upgrade-wmc8x2 -f projeto=<nome da loja no lojas.json> -f functions=<nome da function, ou cobranca> -f expected_sha=<sha40 do commit de reversão, topo da base>
     ```

     `cobranca` são as cinco functions do Mercado Pago (`publicar-functions.yml:85-87` e
     `scripts/publicacao/publicar-functions-da-loja.sh:73-75`). Nas lojas assinantes,
     `expected_sha` tem de ser o SHA completo e igual ao do run, senão o run para no primeiro passo
     (`scripts/publicacao/publicar-functions-da-loja.sh:68-72`, chamado por
     `publicar-functions.yml:145`). O run publica uma function de cada vez
     (`publicar-functions.yml:229-234` em `loja`/`sandbox`,
     `scripts/publicacao/publicar-functions-da-loja.sh:160-164` nas assinantes via
     `publicar-functions.yml:260` e `publicar-functions.yml:333-338` na IKCOUS publicada); lojas
     diferentes têm filas separadas e podem andar juntas (`publicar-functions.yml:122-124`). **Depois de cada loja**, confira o que
     ficou no ar. Há dois jeitos. (a) O ensaio (Situação 1, passo 2): veja `functions: ... em dia`. **Atenção:** o
     ensaio é `publicar-release.mjs --sha <sha> --deployment <dpl_...>` e só roda com um **candidato** `READY`
     cujo `version.json` traga aquele SHA (`publicar-release.mjs:1568-1595`); para o SHA do commit de reversão esse
     candidato ainda não existe, então **antes** do ensaio é preciso construí-lo (Situação 2, passo 4). (b) Sem
     candidato: abra o resumo do run no GitHub e leia a lista "Lista o que ficou publicado"
     (`publicar-functions.yml:262`, `scripts/publicacao/publicar-functions-da-loja.sh:168-178` via
     `publicar-functions.yml:277-284`; na IKCOUS publicada o passo se chama "Lista o que ficou publicado na
     IKCOUS publicada", `publicar-functions.yml:340`). O disparo à mão **não faz a prova de boot**, que é do orquestrador
     (`producao-unica-fonte.md:128-133`).
   - **Pelo orquestrador**, tratando a reversão como uma release nova: candidato do SHA novo na sua
     máquina, depois `orquestrar-release.mjs --sha <sha do commit de reversão> --deployment <dpl_novo>
     --saida <pasta nova>` (Situação 2, passos 4 e 5). Ele publica as functions que a loja tem no ar diferentes
     do SHA, em todas as lojas, até 10 lojas ao mesmo tempo (`--em-voo`, `orquestrar-release.mjs:21`), e faz a
     prova de boot (`functions.mjs:299-318`). NÃO VERIFICADO: se o ensaio exige a nota de versão
     (`producao-unica-fonte.md:51`) também para um commit que só reverte function.
3. **Deu certo se:** o ensaio (que exige o candidato do SHA de reversão, como acima) sai "4. PRONTO" e, no
   `resumo.md` do orquestrador, as lojas aparecem `RELEASE` (Situação 7, passo 4); no caminho à mão, a lista
   "Lista o que ficou publicado" do run mostra as functions certas. **E** o checkout volta a funcionar numa loja sua.

**Quanto demora (aritmética, não medido; os 100 a 200 min valem só para o caminho manual, em série).** Um run publica **uma function em 40 a 80 s** (medido na 1.5.254,
29/11/2026: `esperar.mjs:50-54`). Para **uma** function em 150 lojas, **em série**: 150 × 40 s = 6.000 s =
**100 min**; 150 × 80 s = 12.000 s = **200 min**. Cada function a mais soma o mesmo por loja. Em paralelo
(lojas diferentes têm filas separadas) seria menos, mas **quantos runs o GitHub deixa andar juntos eu não
verifiquei**. O PR, o CI, a revisão e o candidato **não foram medidos**: eu não dou tempo para eles.

#### A ressalva do ramo `volta-functions/*`

A frota imprime, para cada function que falha na prova de boot, um **"comando de volta"**
(`scripts/frota/orquestrador/functions.mjs:133-162`): ele cria um ramo `volta-functions/<12 primeiros do SHA anterior>`
(`:143`) no SHA anterior e dispara o `publicar-functions.yml` nesse ramo. É só texto, o orquestrador não o
executa.

- **Hoje** o comando existe, mas **contradiz o roteiro**, que diz para **não** disparar o workflow no SHA antigo
  (`producao-unica-fonte.md:222-225` e `:264-266`): o workflow do commit antigo pode recusar uma function que
  foi liberada depois dele. Não o cole sem o programador (Situação 7, passos 2 e 4). Que o GitHub aceite um
  disparo num ramo criado na hora: **NÃO VERIFICADO** (é o desenho do código).
- **O cofre das lojas, no estado da base de hoje** (conferido em 02/12/2026): o `frota.yml` usa o environment
  `cofre-das-lojas` (`.github/workflows/frota.yml:142`) e só roda no ramo base (`:162`). O
  `publicar-functions.yml` da base **não cita nenhum environment** (busca: nenhuma ocorrência) e só oferece as lojas
  `ikcous-publicada`, `savy`, `loja` e `sandbox`. Então, **para essas quatro, o comando de volta não esbarra no
  cofre**; vale só a contradição com o roteiro descrita acima. **Para lojas da organização central o comando de
  volta não se aplica**: a volta das functions é um commit de reversão na base e uma nova rodada do `frota.yml`.
  A exigência do environment no `publicar-functions.yml`, que existia na branch `claude/cofre-das-lojas`, **não
  está na base**; se ela for juntada, o comando de volta deixa de funcionar e este roteiro precisa ser ajustado
  junto (conferir antes de usar o comando). Não verifiquei, no GitHub, se o environment aceita ou recusa um job
  de outro ramo.

### Passo 6 — Banco: só se a própria migration é o defeito, e à mão

Pelo passo 3, em geral o banco **não** volta. Se o defeito é a migration, **não existe volta em lote**: é um
disparo por loja e por arquivo, **do mais novo para o mais antigo**, e **só depois** do site e das functions (a
ordem acima).

```powershell
gh workflow run aplicar-migrations.yml --repo BielWeed/ikcous-marketplace --ref claude/app-major-upgrade-wmc8x2 -f projeto=<nome da loja no lojas.json> -f expected_sha=<sha40 do topo da base> -f migracoes=rollback-manual-<versão>_<nome>.sql
```

- É o comando da Situação 4, "Passos — banco", passo 3, e **todos os avisos dela valem**: um arquivo por
  disparo (uma lista mista é recusada, `scripts/publicacao/aplicar-migrations.cjs:591-594`); só versão de **14 dígitos**
  (`scripts/publicacao/aplicar-migrations.cjs:576-577`); não rode o `rollback-manual-destrutivo-*`; e rollback de banco **nunca na primeira vez sozinho**.
- **O orquestrador não faz isto.** Não há modo de volta nele (o único `rollback` do orquestrador é um comentário
  em `frota.mjs:473`).
- **Sugestão** (não está escrita em outro roteiro): comece pela IKCOUS, que é a loja canário da frota (dicionário),
  confira, e só então siga para as outras.
- **O efeito colateral que fica:** o rollback **apaga a linha da versão no ledger** da loja
  (`aplicar-migrations.yml:35`, `scripts/publicacao/aplicar-migrations.cjs:200-201`). A loja volta a parecer atrasada e **trava as releases seguintes** até você decidir
  (Situação 4, "Cuidado — o efeito completo").

**Quanto demora (aritmética, não medido).** São **N arquivos × 150 lojas** disparos. Com N = 3, são **450
disparos**. Cada apply levou ~40 s (medido para o apply, `esperar.mjs:50-54`; o rollback não foi medido);
em série, 450 × 40 s = 18.000 s = **300 min (5 h)**. Bancos diferentes andam em paralelo, e o mesmo banco
espera a vez (`producao-unica-fonte.md:144-148`). À mão, o que pesa é a **digitação** de 450 comandos. O limite de criação de
runs que o código cita para o GitHub é 500 por hora (`disparar.mjs:52`, comentário): 450 disparos cabem, quase no teto,
se nada mais gastar a cota. O limite de 30 por minuto e 400 por hora é do orquestrador, que aqui não é usado.

### A válvula de nível NÃO é freio de release

Tentação numa emergência: "ligo a válvula de nível e as lojas ficam seguras". **Não funciona assim.**

- **O que ela faz:** o porteiro (o código que atende cada endereço) responde **503 "Loja em atualização,
  volta em instantes"** quando o banco da loja está **atrás** do nível que o site no ar exige
  (`valvula-de-nivel.ts:6-10` e `:103-140`). O nível do banco é o **maior número de migration** do ledger da
  loja (`supabase/migrations/20261694000000_o_banco_diz_o_seu_nivel.sql:17-19`); o exigido pelo site é o número
  da migration mais nova da release (`scripts/frota/nivel-exigido.mjs:5-9`).
- **O que ela não faz:** não segura frota, não segura `--promover`, e **não enxerga function nenhuma**: só compara
  dois números de migration. Um pagamento quebrado por function passa por ela sem ser notado
  (`porteiro.ts:1566-1580`).
- **Não é interruptor vivo.** Ela só vale para as lojas listadas na variável `IKCOUS_VALVULA_DE_NIVEL`; vazia ou
  ausente = desligada, e não existe valor "todas" (`valvula-de-nivel.ts:34-45`; `porteiro.ts:202`, `:1521-1527`).
  A Vercel avisa que um deployment voltado por rollback **não** recebe variáveis alteradas depois (doc de
  07/07/2026), então mudar a variável não é como se para uma release. Se alguma loja está ligada hoje: **NÃO
  VERIFICADO** (não li as variáveis de produção).
- **Onde ela atrapalha:** com a válvula ligada numa loja, se você rodar o `rollback-manual` da migration **mais nova**
  **antes** de voltar o site, a linha sai do ledger, o nível do banco cai abaixo do exigido pelo site novo ainda no ar,
  e a loja responde 503. É mais um motivo para o site antes do banco (inferência minha, além dos quatro lotes). A resposta é guardada 60 s (`porteiro.ts:1363`), então
  o 503 pode durar cerca de um minuto depois de corrigir (pelo comentário do código; não medido); e o service worker
  trata esse 503 como "motivo desconhecido" e preserva a página guardada (`valvula-de-nivel.ts:110-111`).

### Passo 7 — A cliente que ficou parada no carrinho, no checkout ou no login

**Mesmo depois de o site voltar, quem está parado numa tela de compra não recebe a versão boa sozinho.** É regra
do dono (03/09), para não interromper uma compra (`momento-seguro.ts:25-27`):

- As telas `cart`, `checkout`, `address-form`, `order-success`, `auth`, `login` e `admin-login` **bloqueiam**
  a instalação (`momento-seguro.ts:36-44`, `:85-86`). "Os bloqueios vencem sempre" (`:21`); não há exceção
  para versão quebrada nem obrigatória (`useUpdateCheck.ts:220-221`: "nenhuma versão, nem a mínima obrigatória, corta
  pagamento ou venda no meio").
- O app descobre a diferença comparando **"é diferente"**, não "é mais nova" (`useUpdateCheck.ts:176`). Por isso
  um site que **volta** para a versão anterior também é notado. Ele confere a cada **20 minutos** com a tela
  visível e ao voltar para a tela (`:161`, `:187-196`), com um piso de 60 s entre conferências (`:163`, `:172`).
- Instalar exige **ponto de parada** sem bloqueio: a tela mudou, ou o app foi para segundo plano
  (`momento-seguro.ts:96-98`). Segundo plano **não** libera enquanto a tela ainda é de compra.
- Há **outros bloqueios**, além das telas de compra (`momento-seguro.ts:87-92`): pedido pendente do checkout,
  trabalho não salvo do painel e operação sensível em andamento. Qualquer um deles também segura a instalação.

**O que dizer à lojista e à cliente** (frase pronta): "Se o pagamento não abrir, saia do carrinho para a tela
inicial e entre de novo. Se não resolver, feche o aplicativo e abra outra vez." Sair do carrinho para a tela inicial
é um ponto de parada, e a tela inicial não está na lista de telas bloqueadas; então a instalação pode acontecer ali,
**se nenhum outro bloqueio estiver ativo** e se o app já tiver visto a versão nova.

> ⚠ NÃO VERIFICADO EM LOJA REAL: o comportamento num iPhone com o app instalado, e quanto tempo o aparelho leva
> para buscar a versão nova; também não sei se "fechar e abrir" basta, porque a abertura pode servir o app guardado.
> A parte do "sair do carrinho" é só leitura de código.

Um cuidado sobre a **versão mínima obrigatória** (`min_app_version`, que cada loja guarda no próprio banco): a release
e os scripts de frota não a tocam (busca em `scripts/frota/`, `docs/runbooks/` e `.github/`: sem ocorrência; em
`scripts/` o nome só aparece como coluna em consultas de leitura). Quem grava o valor é o `updateConfig` do app
(`src/contexts/StoreContext.tsx:1790-1791`). Mas se alguém a subiu para a
versão ruim, o app voltado fica "mais velho que a mínima" e tenta purgas obrigatórias, no máximo 2 por versão
(`useUpdateCheck.ts:40`, `:361-376`). Quem passa `minAppVersion` a esse `updateConfig` na prática: **NÃO VERIFICADO**.

### Quando chamar ajuda

- Sempre que o passo 2 não fechar a camada.
- Sempre que a decisão for **reverter function** (passo 5): é release, e o commit de reversão é com o programador.
- **Todo rollback de banco** (passo 6), e sempre que a loja for a IKCOUS ou a Savy (Situação 4, "Quando chamar
  ajuda").
- A conferência do passo 4 não dá `OK` em todos os endereços, ou falta algum domínio de lojista na tela de
  confirmação.
- Qualquer `RAMO_ANDOU`, `RUN_ALHEIO` ou run vermelho (Situações 1 e 2).

### Como desfazer o que esta situação fez

- **Site voltado:** avançar de novo é uma release corrigida pelo `--promover` do portão (passo 4, "Depois do rollback").
- **Functions revertidas:** outro commit novo na base (a reversão da reversão, ou a correção) e a mesma publicação.
- **Banco desfeito:** aplicar a migration de novo pelo caminho normal, sem `permitir_reaplicar` (Situação 4, "Como desfazer
  o rollback").
- **Frota parada pelo `Ctrl+C` (esteira do PC):** retomar é a Situação 1 (passos 4 e 5); lembre que o `Ctrl+C` não
  escreveu o `resumo.md`.
- **Frota parada pela tag (job `frota.yml`):** a tag **fica** no GitHub, e enquanto ela existir todo `frota.yml`
  **dessa versão** para na primeira loja. Se for retomar a **mesma** versão, apague a tag antes e rode o comando de
  sempre (Situação 1, passo 5; o job novo restaura o diário do anterior):

  ```powershell
  git push origin --delete frota-parar-<12 primeiros caracteres do sha>
  ```

  Uma reversão ou correção é um commit novo na base, ou seja, um `sha` novo, e a tag leva o `sha` no nome: a tag
  antiga não trava a versão nova. Mesmo assim, apague-a quando não precisar mais (receita em
  [produção única fonte](producao-unica-fonte.md), item "Parar o `frota.yml` sem cancelar").

> ⚠ NÃO VERIFICADO EM LOJA REAL: a proposta de um **ensaio de incêndio** (reverter de propósito uma mudança trivial de uma
> function só na IKCOUS e na Savy, e cronometrar cada passo) ainda não foi feito. Enquanto ele não existir, todo tempo
> desta situação é aritmética sobre o tempo de **um** disparo.

---

## Situação 9 — O resumo abre com "ATENÇÃO — precisa de você" (uma loja ficou de lado, ou a frota parou)

Acrescentada em 02/12/2026 (plano C7, bloco A). Os fatos vêm da leitura do código e dos testes dele
(arquivos no fim); **nada disto rodou numa frota real**.

> ⚠ NÃO VERIFICADO EM LOJA REAL: a quarentena nunca rodou com lojas de verdade. Ela está **DESLIGADA**
> (`scripts/frota/politica.json` › `quarentena.ativa: false`); este texto vale para o dia em que ela
> for ligada, menos o que está marcado "vale sempre".

### O que aconteceu

A frota (o conjunto de lojas que recebe a versão nova) é levada loja a loja. Antes, a **primeira** loja
que não terminava fechava a janela e as outras ficavam sem a versão (`NAO_ABERTA`). Agora há uma
válvula, a **quarentena**: com ela ligada, a loja que parou **por causa dela** fica de lado (estado
`PARADA`, na lista `quarentena` do resultado) e as outras seguem. O resumo passa a abrir com um bloco
**"ATENÇÃO — precisa de você"**: quais lojas pararam, por quê, o que já foi feito, o que fazer, e que o
**app novo NÃO foi promovido**. O job fica vermelho de propósito (saída 1; 3 se há disparo sem
desfecho): frota com loja em quarentena **nunca sai verde**.

- **Interruptor único:** `scripts/frota/politica.json` › `quarentena` (`ativa`, `tetoDeLojas`,
  `tetoPercentual`). Chave ausente, torta ou com número fora da faixa vale **desligada**, com aviso.
  Ligar ou desligar é decisão de produto e um commit novo na base (o `politica.json` é lido do
  checkout da versão): não é passo de rotina no meio de uma frota.
- **Desligada (hoje):** nada muda, com **uma** exceção que **vale sempre**: se mais lojas do que o teto
  **não responderem ao ensaio** (o que o job faz antes de abrir qualquer loja), a frota nem começa
  (`ENSAIO_VERMELHO`: "N lojas não responderam: sinal de problema geral"). O teto é o maior entre 3 lojas
  e 5 % das lojas do job (20 lojas: 3; 100: 5; 300: 15). Loja adormecida por decisão e loja de teste não
  entram na conta.
- **Este job só leva banco e functions. Ele nunca promove o site.** O passo que troca o site
  (`publicar-release.mjs --promover`, passo 4 de produção única fonte) **continua parando com qualquer
  loja que não esteja pronta**: uma loja em quarentena segura o site de todas até ser consertada.
  > ⚠ AINDA NÃO NA BASE: pular a loja no passo que troca o site (bloco B do plano C7).
- **O que nunca entra em quarentena:** o canário, a IKCOUS e a Savy (qualquer falha nelas fecha a janela
  e é incidente que se atende antes de publicar), e nenhuma loja é fechada ou adormecida sozinha.

### Por que a frota parou — o "Por quê" do bloco

Quem decide é o **disjuntor geral** (`scripts/frota/orquestrador/disjuntor-geral.mjs`): a cada loja que
para, olha todas as paradas até ali e responde "a frota segue" ou "a janela fecha". Resposta que não se
entende, ou erro dele, **fecha** a janela.

| Causa (`causa` no resultado) | O que aconteceu | Quem age |
|---|---|---|
| `MESMO_ERRO` | O mesmo código de parada **na mesma etapa** em 2 lojas ou mais. É problema da versão ou do ambiente, não azar de uma loja. Abre mesmo com poucas lojas. | O programador procura o que as lojas têm igual. Não resolva uma a uma só para destravar. |
| `TETO` | Lojas com problema (paradas **mais** as que não responderam ao ensaio) passaram do teto: o maior entre `tetoDeLojas` e `tetoPercentual` % das lojas do job (3 em 20 segue, 4 fecha). | O programador trata cada loja. **Não suba o teto no `politica.json` para "passar".** |
| `PROTEGIDA` | Parou o canário, a IKCOUS ou a Savy. | O programador, com você avisado: passo 3 de produção única fonte. |
| `SISTEMICO` | O motivo é da frota inteira (lista abaixo). **Uma loja basta.** | O programador; o conserto vem no bloco "Conserto" de cada loja. |
| `DESCONHECIDO` | Código de parada que ninguém classificou: vale como da frota inteira. Classificar um código como "só da loja" é decisão explícita, nunca o padrão. | O programador lê o código; se for local, a lista muda com revisão. |
| `ENTRADA_INVALIDA`, `EXCECAO`, `RESPOSTA_TORTA` | A proteção automática recebeu dado torto, lançou erro ou respondeu algo que não se entende. É defeito do **programa da frota**, não de uma loja. | O programador, com o "Detalhe técnico" do bloco. Não religue nem desligue a quarentena para contornar. |
| `NAO_CONSULTADO` | Uma loja terminou com estado que a quarentena não cobre (por exemplo `ERRO`: ela lançou uma exceção) e a janela fechou sem consultar o disjuntor. | O programador; o bloco lista a loja e diz que foi erro inesperado. |

**Motivos de parada que são de UMA loja só** (`LOCAIS`; só estes deixam a frota seguir, e só dentro do
teto): `RUN_FALHOU`, `PRAZO`, `BANCO_NAO_PRONTO`, `LEITURA_FALHOU`, `RESOLVER_A_MAO`, `FALHA_ANTERIOR`,
`APPLY_MANUAL`, `BACKFILL_MANUAL`, `NAO_PUBLICADA`, `CODIGO_DIFERENTE`, `VERIFY_JWT`. O que cada um quer
dizer está na tabela do Passo 3 da Situação 1 e na Situação 7.

**Motivos da frota inteira** (`SISTEMICOS`; uma loja basta para fechar): `ERRO`, `LIMITE`,
`DISPARO_RECUSADO`, `DIARIO_RECUSOU`, `RAMO_ANDOU`, `TRAVA_DE_TEXTO`, `REAPLICAR`, `PORTAO_PAROU` e os cinco
com que a **janela do job** fecha: `JANELA_DO_JOB` (o tempo do job acabou), `SINAL_DE_PARAR` (um humano
criou a tag `frota-parar-…`), `ORCAMENTO_DA_API` (a cota do GitHub), `LEITURA_DO_TOPO_FALHOU` e
`LEITURA_DA_TAG_FALHOU` (o job não conseguiu ler). Um motivo novo da janela deixa um teste vermelho até
ser classificado aqui.

### Passos

1. **Não rode nada de novo ainda.** Abra o resumo (o `resumo.md` do PC ou a aba **Summary** do run do
   `frota.yml`). O bloco ATENÇÃO está no topo; o job fica vermelho de propósito, e é o único aviso que
   existe (o GitHub manda o e-mail de run vermelho; o código não manda mensagem nenhuma).
2. Leia **"O que parou"** (até 10 lojas, depois "… e mais N"; a que fechou a janela vem primeiro) e o
   **"Por quê"**. Se diz "a frota não parou", as outras lojas seguiram e só as listadas ficaram de lado; se diz
   que parou, a frota parou de abrir lojas novas e as não abertas continuam como estavam.
3. **Em cada loja parada** o resumo traz o motivo, a **Versão** em que ficou (`RELEASE`, `PARCIAL` ou
   `ANTERIOR`: veja a Situação 1, passo 1), a linha "Em quarentena: a frota seguiu sem esta loja" e o
   **Conserto**, que é **só texto, nada foi executado**. Numa loja `PARCIAL` o "ficou na versão em que
   estava" não basta: leia a linha "Versão".
4. **Conserte a causa da loja** (Situação 1, passos 3 e 4; functions, Situação 7), **resolva o disparo no
   diário** se o motivo for `RESOLVER_A_MAO` ou `FALHA_ANTERIOR`, e **rode de novo** pela linha "Rodar de
   novo" do resumo (Situação 1, passo 5). **Sem resolver, a loja não volta**: ela para de novo.
5. **Não clique em "Re-run" no GitHub** e não cancele o run: use a tag `frota-parar-…` para parar de
   verdade (roteiro da publicação).

### A retomada: duas lojas paradas na rodada anterior

Na segunda rodada, as lojas que o diário já tinha parado voltam como `FALHA_ANTERIOR` ou
`RESOLVER_A_MAO` **sem etapa própria**. O disjuntor agora lê a etapa do **workflow do disparo que falhou**
(`aplicar-migrations.yml`, `publicar-functions.yml`…):

- duas lojas paradas por workflows **diferentes** não abrem o disjuntor sozinhas (a frota segue);
- do **mesmo** workflow valem como `MESMO_ERRO` e a janela fecha (é padrão, como deve ser);
- sem nenhum workflow legível, o mesmo código em 2 lojas abre (o lado seguro); workflow que não é
  texto abre como `ENTRADA_INVALIDA`.

Se a janela fechou assim, a saída é a mesma de sempre: resolver o diário de cada loja depois de
consertar a causa (passo 4) e rodar de novo.

### Quando chamar ajuda

- Causa `PROTEGIDA`, `ENTRADA_INVALIDA`, `EXCECAO`, `RESPOSTA_TORTA` ou `NAO_CONSULTADO`.
- Frota `ENSAIO_VERMELHO` com "N lojas não responderam": é sinal de problema geral (rede, sondagem ou a
  versão), não de uma loja; não mexa no teto.
- Qualquer coisa de banco ou de functions: Situações 5 e 7. Código de saída 5: pare tudo.

### Como desfazer

- O job não promove, então não há site a desfazer. O que já foi aplicado nas lojas fica.
- Voltar ao comportamento de antes: `quarentena.ativa: false` (uma linha no `politica.json`, um commit).
  O teto de lojas sem resposta ao ensaio **não** desliga: sobe-se `tetoDeLojas` no mesmo arquivo, por
  decisão, nunca para "passar" uma frota que já parou.

---

## Fontes (para quem for conferir este texto)

Linhas da base `c5a1623c9` (linhas de `publicar-release.mjs`, `orquestrar-release.mjs`, `orquestrador/frota.mjs`, `conferir-frota.mjs`, `orquestrador/diario.mjs`, `orquestrador/disparar.mjs` e `orquestrador/resumo.mjs`, mais a situação de `frota.yml` e `trava-mutua.mjs`, conferidas e atualizadas na base `5b6a50786`) (`git show origin/claude/app-major-upgrade-wmc8x2:<caminho>`).

| Fato | Onde |
|---|---|
| O orquestrador nunca promove; pré-checagem de topo = `--sha` (código 2); trava do diário; códigos de saída 0 a 4 (5 = vazamento) | `scripts/frota/orquestrar-release.mjs` (cabeçalho, linhas 7 a 83; pré-checagem 648 a 662) |
| O resumo só é gravado no fim da execução | `scripts/frota/orquestrar-release.mjs:935` |
| `--resolver`: o que prova, o que recusa | `orquestrar-release.mjs:1055` (`provaDoApply`), `:1140` (`resolverDisparo`); `orquestrador/diario.mjs:131`, `:145`, `:673` a `:680` |
| A janela fecha na primeira loja que não fica pronta; `FROTA_DIVIDIDA`; ritmo semeado pelo diário | `orquestrador/frota.mjs:910` a `:1001`, `:126` a `:136`, `:549` a `:554` |
| Motivos de parada de loja; `REAPLICAR`; `BACKFILL_MANUAL`; `FALHA_ANTERIOR`; retomada | `orquestrador/loja.mjs` (cabeçalho 33 a 64; 360 a 380; 613 a 626; 657 a 703) |
| `RAMO_ANDOU` (run nasceu em outro commit que o `expected_sha`); 30 por minuto e 400 por hora; inputs que o orquestrador manda (sem `permitir_reaplicar`); `LIMITE` | `orquestrador/disparar.mjs:315` a `:319`, `:68`, `:99` a `:133`, `:431` a `:450` |
| Prazos (15, 30 e 25 min); run `cancelled` é falha | `orquestrador/esperar.mjs:55` a `:71` |
| Diário de **uma** release (`OUTRA_RELEASE`); trava por PID | `orquestrador/diario.mjs:347` a `:417`, `:456` a `:460` |
| Resumo: versões RELEASE, PARCIAL, ANTERIOR e o que cada uma quer dizer | `orquestrador/resumo.mjs:12` a `:14`, `:53` a `:61`, `:180` a `:295` |
| Portão: o que bloqueia o promote; o candidato precisa servir o SHA da release; leitura de 8 lojas por vez | `scripts/frota/publicar-release.mjs:48` a `:64`, `:1593`, `:3329`, `:4471` a `:4902` |
| Decisão por lote (aplicar só com ausência provada; contradição; lote histórico; backfill) | `scripts/frota/publicar-release.mjs:3134` a `:3266` |
| Workflows: `expected_sha` igual ao commit do run (primeiro passo); fila por banco; recusa de versão já no ledger; nome de rollback aceito; registro do ledger na mesma transação | `.github/workflows/aplicar-migrations.yml:123-139`, `:110-118`, `:32-35`; `scripts/publicacao/aplicar-migrations.cjs:643-652`, `:576-577`, `:198-205`; `conferir-banco-da-loja.yml:577-593`, `:693-709` |
| O portão não lê `store_config.manutencao`; não existe `--urgente` | busca por "manuten" e "urgente" em `scripts/frota/publicar-release.mjs`, `conferir-frota.mjs`, `orquestrar-release.mjs`, `orquestrador/*.mjs` (só aparecem a "manutenção" do porteiro e comentários) |
| Rollback do site, das functions e do banco; versão de 13 dígitos; `vercel alias set` nunca | `docs/runbooks/producao-unica-fonte.md:2576` a `:2595` |
| Rollback destrutivo: só depois do comum, com `SET LOCAL ... = 'APAGAR'`, fora do workflow | `docs/runbooks/producao-unica-fonte.md:1909` a `:1917`; `supabase/migrations/rollback-manual-destrutivo-20261242000000_*.sql` (cabeçalho); `supabase/migrations/rollback-manual-destrutivo-20261600000000_*.sql` |
| Backup diário, 7 dias, sem PITR (medido na IKCOUS em 05/08/2026) | `docs/onboarding/03-SETUP-AMBIENTE.md:618` a `:629` |
| Backup do banco não inclui os arquivos do Storage | documentação do Supabase, "Database Backups" (`supabase.com/docs/guides/platform/backups`) |
| `supabase backups` só tem `list` e `restore` (este só com PITR) | `supabase backups --help` (CLI 2.118.0) |
| Cópia do banco da loja antes de mexer | `scripts/frota/copiar-banco.mjs` (cabeçalho); `docs/runbooks/org-central-supabase.md` |
| Job `frota.yml` (parar por tag, não cancelar o run) e a trava mútua | `.github/workflows/frota.yml` (cabeçalho, `:64-67`); `scripts/frota/orquestrador/trava-mutua.mjs` (cabeçalho, `:1-31`): já na base (ver Situação 8 abaixo) |
| `migrationsForaDaRelease` (404 e 407 mexem em permissão) fora da conta do portão | `scripts/frota/politica.json:20-50`; `scripts/frota/exigencia-da-release.mjs:91` (re-exportada em `scripts/frota/publicar-release.mjs:159`); `supabase/migrations/20261407000000_chaves_de_frete_so_o_servidor.sql`; `docs/runbooks/producao-unica-fonte.md`, seção "Fora da release, de propósito" |
| Rollback comum que apaga tabela ou coluna; o envelope recusa `DROP TABLE` e `DROP COLUMN` de objeto existente | `supabase/migrations/rollback-manual-20261177000000_*.sql:56-60`, `rollback-manual-20261141000000_*.sql:59-60`; `scripts/publicacao/impressao-digital.sql` (cabeçalho) |
| Motivos da etapa de functions e da prova de boot | `scripts/frota/orquestrador/loja.mjs:72-86`; `scripts/frota/orquestrador/prova-de-boot.mjs:24-47` |
| Token recusado (401/403): o workflow para sem tentar outro segredo | `scripts/publicacao/aplicar-migrations.cjs:74-76,96-98`; `scripts/frota/lojas.cjs:263-265` |
| Sem tratamento de `Ctrl+C` no orquestrador | busca por `SIGINT` e `process.on(` em `scripts/frota/orquestrar-release.mjs` e `orquestrador/*.mjs` (nenhuma ocorrência) |
| Roteiro de manutenção corrigido (PR #2353, juntado) | `docs/runbooks/modo-manutencao-da-loja.md` (seção "Correção urgente com loja atrasada (passo a passo)") |

**Situação 8** (linhas da base `ef3b2bdc7`, lidas em 02/12/2026; linhas dos scripts da frota atualizadas na base `5b6a50786`, com o relatório da caça de 02/12/2026 só como pista):

| Fato | Onde |
|---|---|
| Ordem da subida banco → functions → site; um projeto Vercel serve todas as lojas; o agente não roda `vercel rollback` | `docs/runbooks/producao-unica-fonte.md:22-26`, `:37-39`, `:72`, `:211`, `:233`, `:2019` |
| Site antes do banco ao desfazer (quatro lotes; a generalização é inferência); exceção: no lote `20261209`/`20261210` as functions `criar-pagamento` e `webhook-mercadopago` sobem antes do banco | `docs/runbooks/producao-unica-fonte.md:2695`, `:2711`, `:2788`, `:1803-1808`; exceção em `:211-214` |
| O ensaio exige candidato `READY` que sirva o SHA; o resumo do run lista o que ficou publicado; até 10 lojas em voo | `scripts/frota/publicar-release.mjs:72`, `:1568-1595`; `.github/workflows/publicar-functions.yml:262`, `:277`, `:340`; `scripts/publicacao/publicar-functions-da-loja.sh:168-178`; `scripts/frota/orquestrar-release.mjs:21` |
| O orquestrador leva só banco e functions e nunca promove; sem `SIGINT`/`process.on(` em `scripts/frota/` | `scripts/frota/orquestrar-release.mjs:3-4`, `:16-18`; busca em `scripts/frota/` sem ocorrência |
| O checkout cria o pagamento pela function `criar-pagamento` | `src/hooks/useOrders.ts:5996-6004` |
| `version.json` traz `codeVersion` e `codeSha`; o inventário do `--vercel` é a lista de aliases do projeto | `scripts/frota/conferir-frota.mjs:17-19`, `:388-402` |
| Volta do site: painel (Production Deployment, Instant Rollback, Continue, Confirm Rollback), Hobby só volta um passo, alias personalizado, um rollback por vez (3 min), depois do rollback a atribuição automática de domínios fica desligada | `https://vercel.com/docs/instant-rollback` (página de 07/07/2026) e `https://vercel.com/docs/cli/rollback` (17/03/2026), lidas em 02/12/2026 |
| Volta das functions: commit novo na base, não o workflow no SHA antigo; o "comando de volta" cria `volta-functions/<sha12>` | `producao-unica-fonte.md:222-225`, `:264-266`, `:2591-2593`; `scripts/frota/orquestrador/functions.mjs:133-162` (ramo na `:143`) |
| Workflow de functions: só `workflow_dispatch`; `expected_sha` igual ao do run; fila por loja; deploy de uma function por vez; `cobranca` | `.github/workflows/publicar-functions.yml:80`, `:85-87`, `:122-124`, `:145`, `:229-234`, `:260`, `:333-338`; `scripts/publicacao/publicar-functions-da-loja.sh:68-75`, `:160-164` |
| Cofre das lojas: o `frota.yml` usa o environment `cofre-das-lojas` e só roda no ramo base; o `publicar-functions.yml` da base não cita environment e só oferece `ikcous-publicada`, `savy`, `loja`, `sandbox`; a exigência do environment no `publicar-functions.yml` existia na branch `claude/cofre-das-lojas` e não está na base | `.github/workflows/frota.yml:142`, `:162`; busca de `environment` em `.github/workflows/publicar-functions.yml` e `aplicar-migrations.yml`: nenhuma ocorrência; `.github/workflows/publicar-functions.yml:104-109` (lista de lojas) |
| Parar o job: a tag `frota-parar-<12 primeiros do sha>` é lida **no GitHub** (lista de tags pela API), no máximo uma vez a cada 60 s; achada, fecha a janela com o motivo `SINAL_DE_PARAR` (nenhuma loja nova abre, as em voo param antes do próximo passo); o topo da base que muda fecha a janela com `RAMO_ANDOU`; `em_voo` padrão 5, de 1 a 10; run do job não se cancela | `scripts/frota/orquestrador/job/janela.mjs:11-14`, `:22`, `:80`, `:114-118`, `:296-304`; `scripts/frota/frota-no-job.mjs:1483-1502`; `.github/workflows/frota.yml:64-67`, `:113-128`; `docs/runbooks/producao-unica-fonte.md:284-306` |
| O job aplica e publica **por dentro**, sem abrir runs de `aplicar-migrations.yml` nem `publicar-functions.yml`; por isso "nenhum run novo" não prova que parou | `scripts/frota/orquestrador/transporte-local.mjs:1-13`; `scripts/frota/orquestrador/evidencia-combinada.mjs:1-12` |
| O resumo do job (Summary do run e `resumo.md` do job) agrupa as lojas em paradas, fora do ensaio, NAO_ABERTA, fora do ar e PRONTA; RELEASE, PARCIAL e ANTERIOR são do `resumo.md` do orquestrador do PC | `scripts/frota/frota-no-job.mjs:1821-1827`, `:1870-1895`; `scripts/frota/orquestrador/resumo.mjs:13`, `:36`, `:197` |
| Quem vai pelo job: o canário, a IKCOUS, a Savy e as lojas de teste nunca; o `resumo.md` do PC não cobre as da organização (o desfecho delas é `frota-job.md`); hoje nenhuma loja do cadastro usa o segredo da organização central (as quatro entradas de `lojas.json`: `loja`, `sandbox`, `ikcous-publicada`, `savy`) | `scripts/frota/orquestrar-release.mjs:401-453`, `:683-707`; `scripts/frota/orquestrador/transporte-local.mjs:185-191`; `scripts/frota/lojas.json`; `scripts/frota/org-central.json` |
| Trava mútua (já na base): `aplicar-migrations.yml`, `publicar-functions.yml` e `conferir-banco-da-loja.yml` recusam começar com `frota.yml` em andamento ou na fila, só em loja da organização central | `scripts/frota/orquestrador/trava-mutua.mjs:1-31`; `.github/workflows/aplicar-migrations.yml:166-170`; `.github/workflows/publicar-functions.yml:154-158`; `.github/workflows/conferir-banco-da-loja.yml:616-620`, `:728-732` |
| Banco: nome `rollback-manual-<14 dígitos>_...`, lista mista recusada, o rollback apaga a linha do ledger; o orquestrador só tem um comentário sobre voltar | `.github/workflows/aplicar-migrations.yml:35`; `scripts/publicacao/aplicar-migrations.cjs:200-201`, `:576-577`, `:591-594`; `scripts/frota/orquestrador/frota.mjs:904` (e `:678`) |
| Tempos medidos de um disparo (aplicar ~40 s, function ~40 a 80 s); limite de 30/min e 400/h do orquestrador; 80/min e 500/h do GitHub (comentário) | `scripts/frota/orquestrador/esperar.mjs:50-54`; `scripts/frota/orquestrador/disparar.mjs:52`, `:68-69` |
| Válvula de nível: desligada por padrão, interruptor por loja em `IKCOUS_VALVULA_DE_NIVEL`, 503 "Loja em atualização", nível do banco = maior versão do ledger, nível exigido = migration mais nova da release | `src/hospedagem/valvula-de-nivel.ts:1-10`, `:34-45`, `:103-140`; `src/hospedagem/porteiro.ts:202`, `:1363`, `:1521-1527`, `:1566-1580`; `supabase/migrations/20261694000000_o_banco_diz_o_seu_nivel.sql:17-19`, `:124-128`; `scripts/frota/nivel-exigido.mjs:4-9` |
| Cliente em tela de compra: telas que bloqueiam, "bloqueios vencem sempre", checagem a cada 20 min, `!==` | `src/lib/atualizacao/momento-seguro.ts:21`, `:25-27`, `:36-44`, `:85-86`, `:87-92` (outros bloqueios), `:96-98`; `src/hooks/useUpdateCheck.ts:161-163`, `:172`, `:176`, `:187-196`, `:220-221` |
| `min_app_version` e a trava de 2 purgas; quem grava o valor | `src/hooks/useUpdateCheck.ts:40`, `:361-376`; `src/contexts/StoreContext.tsx:1790-1791`; busca em `scripts/frota/`, `docs/runbooks/`, `.github/` sem ocorrência (em `scripts/` só como coluna em consulta de leitura: `db-prove-vitrine-home-sections.cjs:118`, `publicacao/consultas/40a-...:178,182,183`, `40b-...:134`) |

**Situação 9** (código da base mais o plano C7 bloco A, lido em 02/12/2026; sem número de linha de propósito, porque o código anda):
`scripts/frota/orquestrador/disjuntor-geral.mjs` (`SISTEMICOS`, `LOCAIS`, `CAUSAS`, `tetoDeParadas`) ·
`scripts/frota/orquestrador/frota.mjs` (`seguePelaQuarentena`, `avaliarEnsaio`, `paradaParaODisjuntor`) ·
`scripts/frota/orquestrador/alerta-ao-dono.mjs` · `scripts/frota/orquestrador/resumo.mjs` ·
`scripts/frota/frota-no-job.mjs` · `scripts/frota/orquestrar-release.mjs` (`codigoDaFrota`) ·
`scripts/frota/conferir-frota.mjs` (`normalizarQuarentena`) · `scripts/frota/politica.json` ·
`scripts/frota/orquestrador/job/janela.mjs` · `scripts/frota/orquestrador/job/ensaio-do-job.mjs`.

**O que NÃO foi verificado em loja de verdade (e portanto está marcado acima):** a retomada com
muitas lojas; a restauração de backup numa loja real e o que a frota faz depois; o rollback em
lote; a ficha "a" do SHA velho valendo para o novo; o `vercel rollback` e a conferência depois dele; os números de tempo e custo marcados como
estimativa.

**Situação 8, também não verificado em loja de verdade:** os cliques do painel da Vercel (nomes da documentação, não da
tela); o plano da conta Vercel (Hobby ou Pro); se o domínio próprio de cada lojista volta com o rollback; se o `--promover`
aceita o projeto depois de um rollback; que o GitHub aceite o disparo num ramo `volta-functions/*` criado na hora; se o
ensaio exige nota de versão para um commit que só reverte function; quantos runs o GitHub deixa andar juntos; se alguma
loja está com a válvula de nível ligada em produção; o comportamento do app instalado num iPhone; quem escreve
`min_app_version` na prática; qualquer tempo de 150 lojas (só aritmética sobre um disparo).

**Parar o job (Situação 1, Situação 8 passo 1 e avisos do começo), também não verificado:** ninguém criou a tag de
parar num `frota.yml` de verdade para ver o Summary dizer `SINAL_DE_PARAR` (o texto vem da leitura do código); o
que o job realmente leia a tag montada por `$tags` (o `headSha` do run é o `sha` que o job usa porque o primeiro passo exige `sha` igual ao `GITHUB_SHA`, `frota.yml:164`; só se prova com um run de verdade); a leitura `gh run list --json number,status,headSha` foi rodada em 02/12/2026 (gh 2.89.0, PowerShell 5.1) e voltou sem nenhum run, com código 0, então a tabela com um run de verdade também não foi vista (a montagem das tags foi testada com dados inventados); os nomes das telas do GitHub (aba Actions, página
Summary); quantas lojas novas chegam a abrir no minuto de atraso da leitura da tag; e o programa do job
(`frota-no-job.mjs`), que **não li inteiro** (li o cabeçalho, o resumo em Markdown, a leitura da tag e o workflow).
