# A frota parou no meio — sete situações e o que fazer

Escrito em 01/12/2026 para o dono (quem não programa). Cada fato abaixo foi lido no código da base
`claude/app-major-upgrade-wmc8x2` no commit `c5a1623c9` (a base andou depois, até `b3e60013e`; o que
mudou nos arquivos citados foi só a leitura de 8 lojas em `publicar-release.mjs` e o roteiro de
manutenção, já ajustados abaixo); o fim do arquivo lista onde (arquivo e linha), para quem for conferir.
Nada aqui foi rodado em loja de verdade. As cinco primeiras situações são as grandes; a 6 e a 7 são
curtas.

**Quem roda os comandos:** você, no PowerShell, de uma cópia limpa do repositório, com `gh`
(GitHub), `supabase` e `vercel` já logados, como no passo 3 de
[produção única fonte](producao-unica-fonte.md).

**As marcas deste roteiro**

- `> ⚠ NÃO VERIFICADO EM LOJA REAL` = o texto vem da leitura do código; só se prova rodando.
- `> ⚠ AINDA NÃO NA BASE` = depende de uma peça que existe em outro ramo e ainda não foi juntada.
- `(estimativa)` = número que eu calculei ou que veio de uma medição antiga; não é medida de hoje.

**O que existe hoje na base:** o cadastro (`scripts/frota/lojas.json`) tem duas lojas assinantes, a
IKCOUS (a "canário") e a Savy. O roteiro foi escrito para a frota crescer (centenas de lojas), mas
tudo o que ele manda fazer funciona igual com duas.

> ⚠ AINDA NÃO NA BASE: o job `frota.yml` (a frota rodando dentro do GitHub, em vez do seu PC) e a
> "trava mútua" (workflow disparado à mão recusa começar enquanto a frota roda; vale só para lojas da
> organização central: IKCOUS, Savy, `loja` e `sandbox` ficam fora dela) estão nos ramos
> `claude/frota-t6v-4` e `claude/frota-antes-de-crescer`. Este roteiro descreve **o que existe na
> base**: a frota rodando no seu PC, pelo `orquestrar-release.mjs`. Onde o job mudaria a resposta,
> há um aviso com esta marca.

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

> ⚠ AINDA NÃO NA BASE: com o job `frota.yml`, a frota roda dentro do GitHub e **não se cancela o
> run** (cancelar no meio de um apply deixa o banco em estado incerto). Para parar, cria-se a tag
> `frota-parar-<12 primeiros caracteres do sha>`, que o job lê a cada loja.
>
> Na base de hoje não há essa tag, e o `orquestrar-release.mjs` **não tem tratamento de `Ctrl+C`**:
> o comando morre na hora. Parar de propósito é `Ctrl+C` na janela do PowerShell, mas **não cancele
> o run no GitHub**: o run já disparado continua lá, e a retomada o espera. Um disparo que estava
> saindo sem resposta vira `RESOLVER_A_MAO` na retomada (passo 4).

### Passo 1 — Não rode nada de novo ainda. Abra o resumo

```powershell
Get-Content -Encoding UTF8 "$env:USERPROFILE\frota\<sha40>\resumo.md"
```

- **Vai aparecer:** "Release na frota — resumo", uma linha `Estado: ...`, uma linha `Versões: RELEASE n · PARCIAL n · ANTERIOR n`, e uma tabela com uma linha por loja.
- **Como ler as versões:** `RELEASE` = loja pronta nesta release. `PARCIAL` = esta release já gravou parte (apply ou function) na loja: ela está **entre** as duas versões, e é a que mais merece atenção. `ANTERIOR` = nada desta release foi gravado nela.
- **Como ler o estado da frota:** `PRONTA` (acabou), `FROTA_DIVIDIDA` (o caso desta situação), `CANARIO_PAROU` (a IKCOUS parou, nenhuma outra começou), `PAUSA_POS_CANARIO` (pausou de propósito para você conferir o login: siga a "Conferência pós-publicação de OTP/login" do passo 4 de [produção única fonte](producao-unica-fonte.md)), `ENSAIO_VERMELHO` ou `INVENTARIO_INVALIDO` (nem começou).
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

> ⚠ AINDA NÃO EXISTE TRAVA TÉCNICA para isso. O congelamento é combinado, não imposto: o cabeçalho
> do `lefthook.yml` diz que o repositório não tinha trava do lado do servidor (não confirmei se
> isso mudou). O job `frota.yml` (AINDA NÃO NA BASE) também só **recusa** começar se o SHA não for
> o topo; não impede que alguém junte um PR depois.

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
4. **Construa o candidato novo** (passo 1 de produção única fonte). A Vercel sobe **os arquivos da pasta onde você está**; os `--build-env` abaixo são só um rótulo, e o portão só confere o rótulo (`publicar-release.mjs:1517`). Então a pasta tem de ser exatamente o `<sha-novo>`:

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
`vercel promote`. O rollback do site **não traz o banco de volta**.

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

> ⚠ AINDA NÃO NA BASE: com a trava mútua, durante uma frota do `frota.yml` o `gh workflow run` à
> mão numa loja da organização central **recusa começar**. Essa trava **só vale para lojas da
> organização central**: IKCOUS, Savy, `loja` e `sandbox` ficam fora dela. Na base de hoje nada
> impede o disparo à mão enquanto o orquestrador roda; só a fila por banco espera a vez. Não
> dispare rollback com uma frota rodando.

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
> (`publicar-release.mjs:1997`, `migrationsDaRelease`). A `20261404` e a `20261407` mexem em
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
nem outro alvo** (`aplicar-migrations.yml:213-217`; o `conferir-banco-da-loja.yml` declara a mesma regra num comentário, linha 611; no `publicar-functions.yml` não achei essa frase, então não afirmo que valha lá). No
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

## Fontes (para quem for conferir este texto)

Linhas da base `c5a1623c9` (conferidas de novo na revisão; a base andou até `b3e60013e`: só `publicar-release.mjs` mudou depois delas, e as linhas citadas dele abaixo já são as novas) (`git show origin/claude/app-major-upgrade-wmc8x2:<caminho>`).

| Fato | Onde |
|---|---|
| O orquestrador nunca promove; pré-checagem de topo = `--sha` (código 2); trava do diário; códigos de saída 0 a 4 | `scripts/frota/orquestrar-release.mjs` (cabeçalho, linhas 7 a 82; pré-checagem 366 a 380) |
| O resumo só é gravado no fim da execução | `scripts/frota/orquestrar-release.mjs:556` |
| `--resolver`: o que prova, o que recusa | `orquestrar-release.mjs:594` (`provaDoApply`), `:679` (`resolverDisparo`); `orquestrador/diario.mjs:131`, `:145`, `:673` a `:680` |
| A janela fecha na primeira loja que não fica pronta; `FROTA_DIVIDIDA`; ritmo semeado pelo diário | `orquestrador/frota.mjs:479` a `:505`, `:98` a `:108`, `:297` a `:302` |
| Motivos de parada de loja; `REAPLICAR`; `BACKFILL_MANUAL`; `FALHA_ANTERIOR`; retomada | `orquestrador/loja.mjs` (cabeçalho 33 a 64; 360 a 380; 613 a 626; 657 a 703) |
| `RAMO_ANDOU` (run nasceu em outro commit que o `expected_sha`); 30 por minuto e 400 por hora; inputs que o orquestrador manda (sem `permitir_reaplicar`); `LIMITE` | `orquestrador/disparar.mjs:285` a `:289`, `:68`, `:98` a `:117`, `:401` a `:420` |
| Prazos (15, 30 e 25 min); run `cancelled` é falha | `orquestrador/esperar.mjs:55` a `:71` |
| Diário de **uma** release (`OUTRA_RELEASE`); trava por PID | `orquestrador/diario.mjs:347` a `:417`, `:456` a `:460` |
| Resumo: versões RELEASE, PARCIAL, ANTERIOR e o que cada uma quer dizer | `orquestrador/resumo.mjs:12` a `:14`, `:53` a `:60`, `:170` a `:246` |
| Portão: o que bloqueia o promote; o candidato precisa servir o SHA da release; leitura de 8 lojas por vez | `scripts/frota/publicar-release.mjs:48` a `:57`, `:1515`, `:3030`, `:3912` a `:4098` |
| Decisão por lote (aplicar só com ausência provada; contradição; lote histórico; backfill) | `scripts/frota/publicar-release.mjs:2780` a `:2912` |
| Workflows: `expected_sha` igual ao commit do run (primeiro passo); fila por banco; recusa de versão já no ledger; nome de rollback aceito; registro do ledger na mesma transação | `.github/workflows/aplicar-migrations.yml:117` a `:133`, `:104` a `:112`, `:477`, `:548`, `:32` a `:35`; `conferir-banco-da-loja.yml:560` a `:584` |
| O portão não lê `store_config.manutencao`; não existe `--urgente` | busca por "manuten" e "urgente" em `scripts/frota/publicar-release.mjs`, `conferir-frota.mjs`, `orquestrar-release.mjs`, `orquestrador/*.mjs` (só aparecem a "manutenção" do porteiro e comentários) |
| Rollback do site, das functions e do banco; versão de 13 dígitos; `vercel alias set` nunca | `docs/runbooks/producao-unica-fonte.md:2576` a `:2595` |
| Rollback destrutivo: só depois do comum, com `SET LOCAL ... = 'APAGAR'`, fora do workflow | `docs/runbooks/producao-unica-fonte.md:1909` a `:1917`; `supabase/migrations/rollback-manual-destrutivo-20261242000000_*.sql` (cabeçalho); `supabase/migrations/rollback-manual-destrutivo-20261600000000_*.sql` |
| Backup diário, 7 dias, sem PITR (medido na IKCOUS em 05/08/2026) | `docs/onboarding/03-SETUP-AMBIENTE.md:618` a `:629` |
| Backup do banco não inclui os arquivos do Storage | documentação do Supabase, "Database Backups" (`supabase.com/docs/guides/platform/backups`) |
| `supabase backups` só tem `list` e `restore` (este só com PITR) | `supabase backups --help` (CLI 2.118.0) |
| Cópia do banco da loja antes de mexer | `scripts/frota/copiar-banco.mjs` (cabeçalho); `docs/runbooks/org-central-supabase.md` |
| Job `frota.yml` (parar por tag, não cancelar o run) e a trava mútua | `origin/claude/frota-t6v-4:.github/workflows/frota.yml` (cabeçalho); `origin/claude/frota-antes-de-crescer:scripts/frota/orquestrador/trava-mutua.mjs` (cabeçalho): **fora da base** |
| `migrationsForaDaRelease` (404 e 407 mexem em permissão) fora da conta do portão | `scripts/frota/politica.json:20-50`; `scripts/frota/publicar-release.mjs:1997`; `supabase/migrations/20261407000000_chaves_de_frete_so_o_servidor.sql`; `docs/runbooks/producao-unica-fonte.md`, seção "Fora da release, de propósito" |
| Rollback comum que apaga tabela ou coluna; o envelope recusa `DROP TABLE` e `DROP COLUMN` de objeto existente | `supabase/migrations/rollback-manual-20261177000000_*.sql:56-60`, `rollback-manual-20261141000000_*.sql:59-60`; `scripts/publicacao/impressao-digital.sql` (cabeçalho) |
| Motivos da etapa de functions e da prova de boot | `scripts/frota/orquestrador/loja.mjs:72-86`; `scripts/frota/orquestrador/prova-de-boot.mjs:24-47` |
| Token recusado (401/403): o workflow para sem tentar outro segredo | `.github/workflows/aplicar-migrations.yml:213-217`; `scripts/frota/lojas.cjs:244-246` |
| Sem tratamento de `Ctrl+C` no orquestrador | busca por `SIGINT` e `process.on(` em `scripts/frota/orquestrar-release.mjs` e `orquestrador/*.mjs` (nenhuma ocorrência) |
| Roteiro de manutenção corrigido (PR #2353, juntado) | `docs/runbooks/modo-manutencao-da-loja.md` (seção "Correção urgente com loja atrasada (passo a passo)") |

**O que NÃO foi verificado em loja de verdade (e portanto está marcado acima):** a retomada com
muitas lojas; a restauração de backup numa loja real e o que a frota faz depois; o rollback em
lote; a ficha "a" do SHA velho valendo para o novo; o `vercel rollback` e a conferência depois dele; os números de tempo e custo marcados como
estimativa.
