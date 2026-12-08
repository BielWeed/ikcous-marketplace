# Loja parou de receber pelo app — o que fazer, quem faz, e o que NÃO fazer

Escrito em 02/12/2026 a partir da caça "a chave do Mercado Pago de uma loja deixa de valer" e da
decisão do sócio do mesmo dia. Cada fato abaixo foi **reconferido em 02/12/2026 contra o topo da
base** `claude/app-major-upgrade-wmc8x2`, já com a checagem da chave (#2358, `2d5f00aa2`) e com a
correção do teste de conexão em dia de instabilidade (#2360, `4ccbecf8a`) dentro. O fim do arquivo
lista onde (arquivo e linha). **Nada aqui foi rodado em loja de verdade e nenhuma conta do Mercado
Pago foi consultada.**

**O que o código da base faz não é o que está no ar em cada loja.** A publicação das funções nas
lojas é um passo separado (`publicar-functions.yml`, `AGENTS.md:420`) e estava em curso por outro
agente quando isto foi escrito. O `version.json` da loja diz **só a versão do site**, não a das
funções. Antes de dizer a alguém "a checagem avisa a lojista", confira a função na loja em questão:

- **Pela linha `functions: N em dia` do resumo do ensaio da frota** (quem a imprime é
  `scripts/frota/publicar-release.mjs:4003`). Ela só comprova `reconciliar-pagamentos` se `N` for
  igual ao total que o ensaio espera, se a função estiver nesse total, se não houver o erro
  `functions não listadas` **e** se o commit do ensaio já contiver `2d5f00aa2` (#2358) e
  `4ccbecf8a` (#2360) (condições em `docs/runbooks/publicar-pix-anulado-devolve-cupom.md:57-60`).
- **Ou pela tabela de funções do Supabase** (colunas ID, NAME, SLUG, STATUS, VERSION, `UPDATED_AT (UTC)`):
  ela traz só versão e data, **não o código**. A função aparecer na lista não diz nada sobre a
  #2358 (`reconciliar-pagamentos` existe há meses). `UPDATED_AT (UTC)` de
  `reconciliar-pagamentos` **anterior** a `2026-12-02 04:44` = a #2358 (`2d5f00aa2`) **não** está
  lá; **posterior** é só indício, porque data não é prova (`publicar-pix-anulado-devolve-cupom.md:52`).
  A #2360 (`4ccbecf8a`) entrou em `2026-12-02 05:02`. **A coluna é em UTC, não em horário de
  Brasília:** esses dois horários valem 01:44:13 e 02:02:58 em -03:00 (`git log -1 --format=%cI`
  dos dois commits), e a hora em -03:00 é só a conversão; não compare a tabela com ela. No terminal, a tabela
  sai de `supabase functions list --project-ref <ref da loja>`, com o login do dono: o agente **não pede nem recebe** o token. Sem token, a mesma tabela está no
  resumo do run "Publicar edge functions (Supabase)" do GitHub Actions, nas seções "No ar ANTES em
  <ref>" e "Publicado em <ref>" (`.github/workflows/publicar-functions.yml:239-258` e `:323-335`).

Os logs do passo 3.2 ajudam só num sentido: se
aparece uma linha da checagem, a função **está** no ar; se **não** aparece, isso **não prova** que
ela não está, porque a checagem só escreve log quando a chave é recusada ou quando há "não sei" ou
falha (`supabase/functions/_shared/checagem-da-chave-mp.ts:109-126` e `:260-278`), e loja saudável
não gera linha. `> ⚠ NÃO VERIFICADO no ar`.

Marcas deste roteiro:

- `> ⚠ NÃO VERIFICADO` = o texto vem da leitura do código ou de documentação, mas só se prova na
  loja ou na conta real do Mercado Pago.

**Para quem é:** o dono (que atende a lojista pelo WhatsApp) e o agente (que só lê). Escrito em
português simples; termo técnico vem explicado na primeira vez.

## Em uma tela

Cada loja IKCOUS recebe Pix e cartão pela conta do Mercado Pago **da própria lojista**. Ela cola,
em Ajustes, o "Access Token" (a chave secreta de produção que o painel do Mercado Pago entrega) e
o app guarda essa chave cifrada, no banco da loja. Não há renovação automática nem data de validade
guardada, e **não vi prazo de validade na documentação do Mercado Pago** para essa chave. O que o
código sabe é só que ela pode deixar de valer: o aviso do teste diz "o Access Token está errado,
expirou ou veio incompleto" (`> ⚠ NÃO VERIFICADO` o que de fato a faz morrer: revogar, renovar no
painel ou problema na conta).

Quando a chave deixa de valer, o Mercado Pago recusa toda cobrança nova. Resultado:

| Quem | O que acontece |
|---|---|
| Cliente que tenta pagar | Vê "O pagamento pelo app está indisponível nesta loja agora. Fale com a loja para concluir o pedido." Nada é cobrado. |
| Lojista | O painel dela **continua verde** ("Conectado!", com a data do último teste que ela mesma fez) **só por 7 dias**: o verde não é refeito sozinho, e passados 7 dias a caixa vira cinza, com ícone de relógio e o texto "Testado em DD/MM; toque em Testar conexão para conferir de novo" (`MercadoPagoSection.tsx:220`, `:836-841`, `:1000`). **Na loja cuja função publicada já tem a checagem da chave (#2358)**, depois de 3 rodadas seguidas recusadas (cerca de 30 min) os administradores recebem o push "Pagamento pelo app parado", no máximo 1 push entregue por dia (se não chegar a nenhum aparelho, tenta de novo a cada rodada; salvo se a gravação da confirmação falhar: aí a reserva vence em 2 min e a próxima rodada pode repetir, `aviso-ao-lojista.ts:139`). **Onde a checagem não está no ar, ninguém avisa.** `> ⚠ NÃO VERIFICADO no ar`. |
| Dono | O vigia da gestão é de **outro repositório** e não foi verificado aqui. Pelo código desta base, a etapa "pagamentos" da conferência fica com falha a cada rodada recusada, que é o sinal que o vigia lê (passo 3.4). `> ⚠ NÃO VERIFICADO aqui (outro repositório)`. |
| Venda | Perdida até alguém agir. Com a checagem no ar: cerca de 30 min até o push à lojista, mais o tempo dela. Sem a checagem: por tempo indefinido, até alguém reclamar. |

**Regra de ouro:** nada se resolve sem a lojista. Só ela, no painel do Mercado Pago dela, gera a
chave nova. Quem atende é o dono, pelo WhatsApp; o agente só lê.

## 1. Sintoma

Qualquer um destes sinais, na loja que reclama:

- A lojista ou a cliente diz "o cliente não consegue pagar pelo app", "o Pix não sai", "dá erro no
  final da compra".
- A cliente conta que viu "O pagamento pelo app está indisponível nesta loja agora".
- A lojista recebeu o push "Pagamento pelo app parado" (só onde a checagem está no ar).
- Os pedidos da loja pararam de chegar como pagos, e ficam em "aguardando" até expirar.
- O painel de Ajustes > Mercado Pago mostra caixa verde "Conectado!" **mas** a cliente não paga.
  Isso **não** prova que está tudo certo: o verde é a lembrança do último teste manual, não uma
  checagem de agora. Esse verde só dura 7 dias (`VALIDADE_DO_TESTE_MS`,
  `MercadoPagoSection.tsx:220`): depois disso a caixa fica cinza, com ícone de relógio e "Testado em
  DD/MM; toque em Testar conexão para conferir de novo" (`:836-841`, `:1000`); o "Último teste" sai
  no fuso de São Paulo. **Pista:** "está cinza mas a lojista não mexeu em nada" = o cinza só diz
  que o teste é antigo (passou de 7 dias); não diz se a chave ainda vale: toque em Testar conexão.

O que a cliente vê, em detalhe (pelo código):

- **Cartão:** a tela do cartão encerra, sem "Tentar de novo"; a vaga da cobrança no pedido é solta
  (o estoque segue reservado até cancelar ou vencer).
- **Pix:** aparece o aviso e o botão "Tentar de novo", que bate na mesma recusa. O Pix nem chegou a
  ser criado no Mercado Pago, então nada é cobrado.
- O pedido fica pendente com o estoque reservado por 30 minutos. A cliente logada pode cancelar pelo
  botão "Cancelar pedido e voltar ao carrinho" (quando o pedido nasceu naquela tela e há itens para
  devolver ao carrinho; senão o botão se chama só "Cancelar pedido"). Quem não está logada não
  vê o botão. **Se a cliente não cancelar**, passados os 30 minutos o sistema expira o pedido e
  devolve o estoque. (Se ela tentar de novo e o Pix sair, o prazo passa a ser o do novo QR, desde
  que o prazo dele esteja dentro da janela de 35 min descrita em "De onde vem cada fato".)

Para confirmar que é **chave recusada** e não outro defeito, veja o passo 3 (logs). Se a mensagem
da cliente for outra (por exemplo, "O Mercado Pago não deixa a mesma conta pagar e receber"), é
outra história: quem testou foi a própria lojista pagando com o e-mail da conta que recebe. Isso
não é chave morta.

## 2. Quem faz o quê

### O dono (atende a lojista pelo WhatsApp)

**Quem troca a chave:** onde a loja tem **dono cadastrado**, só o dono troca a chave no app. Uma
administradora nomeada consegue testar, pausar e retomar, mas não trocar a chave (segurança: se
nomeada trocasse, desviaria as vendas para a conta dela). Se a pessoa do outro lado for
administradora e não a dona, peça que a dona faça a troca. Duas pontas soltas do código:

- **Loja sem dono cadastrado:** qualquer administradora consegue trocar a chave, porque a regra só
  vale depois que o dono é cadastrado. Para cadastrar, veja
  [definir o dono da loja](definir-o-dono-da-loja.md).
- **Se o app não consegue ler quem é o dono** (erro de banco, ou a migration do dono ainda não está
  naquela loja), ele **recusa todo mundo** com erro 503 ao salvar chave. Não é a chave: é a
  conferência do dono. Se a causa for a **migration ausente**, o roteiro
  [definir o dono da loja](definir-o-dono-da-loja.md) (ordem das migrations) resolve. Se for outro
  erro de banco, esse roteiro não trata: é problema de banco da loja, não da lojista, e fica com
  quem cuida do banco.

**Antes de pedir o teste:** se **mais de uma loja** reclamou na mesma hora, **vá antes ao passo 7**
(status do Mercado Pago). Desde a correção #2360, "o Mercado Pago não respondeu" **não desliga** mais
o pagamento pelo app (só chave recusada de verdade desliga; passo 4), mas só vale onde a função
publicada já tem a #2360 (`> ⚠ NÃO VERIFICADO no ar`), e em dia de instabilidade o teste da
lojista também não vai dar resposta útil.

**Onde fica o botão.** "Testar conexão" **não** está solto na primeira tela de Ajustes. O caminho
completo é: **Ajustes > Pagamentos > Mercado Pago > "Avançado: chaves do Mercado Pago" > "Suas
chaves" > Testar conexão.** Essa parte "Avançado" fica **fechada**, e só abre sozinha quando falta
alguma coisa (chave, teste), quando há chave digitada e ainda não salva, e no estado "Tudo
preenchido"; no resto dos casos a lojista precisa tocar em "Avançado" e depois em "Suas chaves". O
botão fica **bloqueado** (cinza) enquanto a tela carrega, está testando ou alternando Pausar/Retomar,
sem internet, com chave digitada e ainda não salva, ou sem chave salva.

Mensagem curta, sem jargão (pode copiar e colar):

> Oi! Os clientes da sua loja estão tendo problema para pagar pelo app. Pode fazer um teste
> rápido? Abra o app > Ajustes > Pagamentos > Mercado Pago, toque em **Avançado: chaves do Mercado
> Pago**, depois em **Suas chaves** e toque em **Testar conexão**. Me conta o que apareceu na
> caixa: se ficou verde ("Conectado!") ou vermelha.

Se vier **vermelha** ("O Mercado Pago recusou a chave..."):

> Obrigado! A chave do Mercado Pago da sua loja deixou de valer. Para resolver: 1) entre no painel
> do Mercado Pago com a sua conta e gere uma chave nova de produção (Access Token); 2) abra o app >
> Ajustes > Pagamentos > Mercado Pago > Avançado > Suas chaves, cole a chave no campo "Chave
> secreta (Access Token)" e toque em Salvar chaves;
> 3) depois toque em **Testar conexão**. Se ficar verde, está resolvido. **Não me mande a chave
> por aqui:** ela é só sua e só você cola no app.

Se vier **a mensagem "Não conseguimos falar com o Mercado Pago agora. Seu pagamento ficou como
estava. Tente de novo em alguns minutos."**: não é chave recusada. O teste não gravou nada e não
mexeu no pagamento. Peça que tente de novo em alguns minutos e, se se repetir, siga o passo 7.

Se vier **verde** e a cliente continua sem pagar: não é a chave. Siga para o passo 3 e a escalada
(passo 7).

Se a lojista disser que **não consegue gerar a chave** (conta bloqueada, suspensa, sem acesso):
a conta é dela; ela precisa resolver com o suporte do Mercado Pago. O próprio push "Pagamento pelo
app parado" já diz que a conta pode estar bloqueada. `> ⚠ NÃO VERIFICADO` como o Mercado Pago
responde quando a conta é suspensa.

### O agente (Claude): só LÊ

- Faz o diagnóstico do passo 3, **somente leitura**, e entrega ao dono um resumo curto.
- **Nunca** pede, recebe ou guarda a chave da lojista por conversa, e-mail ou arquivo. Se ela
  mandar a chave sem ser pedida, não use: avise o dono, diga à lojista que a chave vazou para o
  chat e que o certo é gerar outra no painel do Mercado Pago (a antiga passa a não valer).
- **Nunca** mexe na credencial da lojista: não cola, não troca, não roda `salvar` por ela, não
  edita `app_settings` à mão (inclusive a linha `mp_chave_recusada_seguidas`, que é o contador da
  checagem).
- Conferir em quem vai dar a ordem: o dono. O agente não escreve para a lojista.

## 3. Diagnóstico por leitura (o agente pode fazer, sem segredo)

Tudo abaixo é leitura. Nada pede chave, nada mostra dado de cliente.

**3.1 Saúde da loja** (`saude_da_loja`, a leitura pública da conferência de pagamentos). Como
chamar: `POST <URL da loja>/rest/v1/rpc/saude_da_loja`, corpo `{}`, com o cabeçalho `apikey` = a
chave **pública** da loja (não é segredo; é a mesma que a vitrine usa). O roteiro de produção
descreve a mesma chamada (`producao-unica-fonte.md:2177`). A função devolve só: quando foi a última
rodada, quando foi a última sem falha, se está "degradada" e há quantas rodadas seguidas. A
conferência roda a cada 10 minutos. Como ler:

| O que aparece | O que significa |
|---|---|
| Tudo nulo | A conferência nunca registrou nada nesta loja. |
| "Última rodada" velha (mais de 60 minutos) | A conferência parou (outra causa, não é a chave). |
| `degradado = true` e rodadas seguidas subindo | Alguma etapa está falhando. **Pode** ser chave recusada, **mas** a leitura pública **não diz qual etapa** (de propósito). |
| `degradado = false` | **Não prova** que a chave está boa. A checagem roda mesmo com a fila de conferência vazia, mas só roda se sobrarem 17 s no orçamento da rodada, só pergunta a chave **da lojista** (a chave da plataforma não é perguntada e não marca nada; loja sem chave ou com chave ilegível também não é perguntada, mas em regra essa já fica `degradado = true` pelo motivo "Credencial indisponível", abaixo; a única exceção é a loja sem chave que não vende online, ver a regra exata logo depois da lista de motivos) e "não sei" (tempo esgotado, 429, 5xx, rede) **não marca nada**. Além disso só vale onde a função publicada tem a #2358. |

A etapa "pagamentos" fica com falha por qualquer um destes motivos (o texto entre aspas é o que
vai para a tabela e para os logs):

- **a fila não pôde ser lida:** "Erro ao buscar candidatos." (`erroDaFilaDePagamentos`);
- **a chave da loja não existe ou não decifra:** "Credencial do Mercado Pago indisponível."
  (`erroDeCredencial`; ao consultar cada pedido sem chave, a consulta é pulada e conta como falha;
  **exceção** logo abaixo da lista);
- **o Mercado Pago recusou a chave:** "O Mercado Pago recusou a chave da loja." (`TEXTO_DA_ETAPA`),
  só depois de 401/403 **duas vezes seguidas** na mesma rodada;
- **todas as consultas ao Mercado Pago falharam** (com pedido na fila);
- **qualquer consulta da fila falhou** (basta uma: `resumirEtapa` marca `ok: falhas === 0`), ou
- **deu erro ao processar um pedido** (a exceção entra na mesma contagem de falhas).

**Exceção à falta de chave (#2391, `reconciliar-pagamentos/index.ts:2152-2182`, variável
`faltaDeChaveQueNaoSeAplica`; as condições `pagamento_online` e contestações estão em `:2164-2182`):** loja sem chave **não** fica sempre `degradado = true`. A falta de chave
deixa de contar como falha (nas etapas "pagamentos", "estornos" e "contestacoes") só quando **tudo**
isto vale ao mesmo tempo:

- não há nenhuma chave, nem da lojista nem da plataforma: o motivo é `ambiente_sem_token`, e **não**
  "chave que não decifra" (loja com chave ilegível continua `degradado = true`);
- a fila de pagamentos veio sem erro e vazia (nenhum pedido verificado nem adiado por tempo);
- a fila de estornos veio sem erro e vazia (nenhum estorno visto nem adiado por tempo);
- a ficha da loja LÊ `pagamento_online = false` (ausente, ilegível, não booleana, leitura que lança ou
  estoura o prazo: o alarme segue);
- a contagem de contestações presas (`order_refunds` com `solicitado_por = 'sistema'` e
  `status = 'em_processamento'`) é exatamente 0 (erro, prazo ou resposta ilegível: o alarme segue).

Se **qualquer** uma falhar, vale o texto de sempre: "Credencial do Mercado Pago indisponível."
(o texto nasce em `:1536`; `:2188` é onde a exceção o tira ou o deixa valer). Isso só tira a falta de chave; se outra etapa (por exemplo "cancelamentos") falhar,
`degradado` continua `true` (`:2201`). Pedido esperando pagamento sem chave segue contando como falha
de verdade.

Qual etapa falhou só está na tabela, para o dono do banco, ou nos logs da função
`reconciliar-pagamentos` (procure as frases do passo 3.2).

**3.2 Logs.** Duas funções deixam rastro. Procure no painel do Supabase **da loja** > Edge Functions
> a função > Logs (ou pela ferramenta de leitura de logs, se o agente tiver):

Na função `criar-pagamento` (a que cria a cobrança), a frase fixa de quando o Mercado Pago recusa a
chave no momento de cobrar:

```
criar-pagamento: Mercado Pago recusou a credencial da loja (status: 401, origem: lojista)
```

Na função `reconciliar-pagamentos` (a conferência), **só onde a checagem da #2358 está no ar** (e só
quando a chave é recusada ou há "não sei": loja saudável não gera linha, então **não achar a linha
não prova que a checagem esteja fora do ar**; achá-la prova que está):

```
checagem-da-chave-mp: users/me recusou a chave 401        (ou 403)
reconciliar-pagamentos: o Mercado Pago recusou a chave da loja (rodada seguida 2 de 3)
```

A primeira é a pergunta ao Mercado Pago (`GET /users/me`); aparece até duas vezes por rodada
recusada, porque a recusa precisa se repetir. A segunda diz em que rodada seguida está (1, 2, 3...).
Outras duas linhas ajudam a entender por que o aviso não saiu:
`reconciliar-pagamentos: prazo da checagem da chave esgotado` e
`...não consegui ler/gravar o contador; nenhum aviso nesta rodada (não fatal)`. E as de "não sei":
`checagem-da-chave-mp: users/me sem resposta (rede/timeout) — não sei` (e as de status fora de
2xx/401/403).

- `status: 401` ou `403` + `origem: lojista` = a chave **da lojista** foi recusada. É o diagnóstico.
- Essas linhas só trazem status, origem e o número da rodada: sem conta, sem token, sem dado de
  cliente. É seguro colar.
- Repetida em vários minutos = problema constante, não um engasgo.
- Se houver **outro** texto de recusa (por exemplo o do e-mail igual ao da conta), não é chave.
- **Não copie** para o relatório o corpo das respostas do Mercado Pago nem e-mail de cliente. Se
  precisar citar, escreva só "N recusas 401 entre tal hora e tal hora".

**3.3 Webhook** (o aviso que o Mercado Pago manda quando um pagamento muda). Com a chave morta,
mas a assinatura certa, o webhook responde erro 500 ao consultar o pagamento no Mercado Pago, e o
Mercado Pago fica reenviando. Em `webhook-mercadopago`, 500 repetido em loja com chave cadastrada
reforça o diagnóstico. 401 no webhook em loja COM chave é outro defeito: a "chave de notificações"
(assinatura) do painel do Mercado Pago não bate com a de Ajustes
([release de correções de pagamentos](release-correcoes-pagamentos-2026-09.md), item 5 do §4, linha
70 daquele arquivo).

**3.4 Vigia da gestão** (app de gestão do dono, "Hoje"): o código mora no repositório da gestão,
não neste, e o que está aqui vem do relatório da caça (acende `pix_parado` com a última rodada de 60
min ou mais e `pix_degradado` com 3 rodadas seguidas com falha; a frequência com que ele pergunta
aparece como "de hora em hora" no relatório e como "de 10 em 10 minutos" em
`producao-unica-fonte.md:2183`). `> ⚠ NÃO VERIFICADO aqui (outro repositório)`. **O que mudou com a
#2358:** a chave recusada passa a derrubar a etapa "pagamentos" (e, portanto, a deixar a loja
"degradada") mesmo com a fila vazia; antes só acendia por acaso, com pedido na fila e todas as
consultas falhando. **O que continua valendo:** vigia verde **não** prova chave boa, pelos mesmos
motivos da tabela do passo 3.1, e isso só vale onde a #2358 está publicada.

**3.5 O que o agente conclui, e como diz:** "a loja X tem N recusas 401 da chave no
`criar-pagamento` e/ou rodadas 'recusou a chave' na conferência desde tal hora" (diagnóstico
forte), ou "não achei recusa nos logs; a leitura não prova que a chave está boa, nem que a checagem esteja no ar" (diagnóstico
fraco). Nunca "a chave está boa" ou "a chave está morta" sem o log.

## 4. O que NÃO fazer

- **Não trocar a chave por ela.** Só a dona, no app dela, cola a chave nova. Nenhum atalho pelo
  banco: a troca passa por regras de segurança (dona da loja, teste na hora, conferência de conta).
- **Não aceitar chave em chat, e-mail, foto ou áudio.** Se vier, apague do histórico que for
  possível e peça que a lojista gere outra no Mercado Pago (a que vazou deixa de valer).
- **Não estornar sem ver o pedido.** Devolver dinheiro sem abrir o pedido e conferir a cobrança é
  perda: cliente que "não conseguiu pagar" não pagou nada, e não há o que devolver. Estorno é do
  admin da loja, com o pedido na tela. Com a chave morta o estorno também pode falhar
  (`> ⚠ NÃO VERIFICADO` o texto exato do erro).
- **Não orientar a lojista a gerar chave de OUTRA conta** só porque é mais fácil. Com pedido em
  aberto na janela de conferência, o app recusa várias trocas (regras no passo 5). E pagamento já
  feito na conta antiga não será achado pela conta nova.
- **Não pausar o pagamento por ela** sem combinar: ver a nota de pausa abaixo.
- **Não prometer prazo.** O app não sabe quando a chave morreu.
- **Não orientar troca de chave em massa** quando o problema for do Mercado Pago (passo 7).

### Sobre a pausa do pagamento: o sistema não pausa sozinho por chave morta

Decisão do sócio (02/12/2026): **o app não pausa o pagamento sozinho quando o Mercado Pago recusa
a chave.** A checagem da #2358 só AVISA (e marca a etapa da conferência); quem pausa é o botão
**Testar conexão** da lojista, e isso já existe no código (cabeçalho de
`credenciais-mercado-pago/index.ts`, linhas 49 a 87):

- O teste chama o Mercado Pago com a chave salva. **Se o Mercado Pago RECUSA a chave** (401/403 duas
  vezes seguidas, com cerca de 3 s entre elas), o sistema **desliga o pagamento pelo app** (Pix e
  cartão) e mostra "Desliguei o pagamento pelo app...". Para a cliente, o pagamento pelo app deixa
  de ser oferecido (o que sobra são as outras formas ligadas na loja, como pagar na entrega;
  `> ⚠ NÃO VERIFICADO` na tela do checkout).
- **Se o Mercado Pago apenas NÃO RESPONDE** (tempo esgotado, rede, 429, 5xx, resposta torta), desde
  a #2360 **nada é gravado e nada é desligado**: a tela mostra "Não conseguimos falar com o Mercado
  Pago agora. Seu pagamento ficou como estava. Tente de novo em alguns minutos." (erro 503). O mesmo
  vale para **Salvar chaves** quando o token salvo é o mesmo e o Mercado Pago não responde ("...então
  não salvei as alterações"). Chave **nova** que não se provou continua sem ligar o pagamento.
  Só vale onde a função publicada tem a #2360. `> ⚠ NÃO VERIFICADO no ar`.
- **Se o teste passa** (chave nova salva e testada), o sistema **religa sozinho**: tudo preenchido +
  teste passou + lojista não pausou = liga.
- **A pausa manual da lojista vence.** Se ela apertou "Pausar" em Ajustes, salvar chave ou testar
  **não religam**: ela precisa tocar "Retomar". (Se, depois de colar chave nova e o teste ficar
  verde, o pagamento não voltar, confira se não está em "Pausado por você".)
- **Limite:** se a loja não tem **nenhuma** outra forma de pagamento ligada (pagar na entrega, por
  exemplo), o sistema **não consegue** desligar o pagamento pelo app: a loja ficaria sem forma de
  pagar. O teste fica gravado e a tela avisa "...não consegui desligar o pagamento pelo app: a loja
  ficaria sem nenhuma forma de pagamento". Nesse caso a cliente continua vendo o erro até a chave
  ser trocada.

Consequência prática: **pedir o teste à lojista (passo 2) já é, ao mesmo tempo, a pausa e o
diagnóstico, quando o Mercado Pago responde.** Depois da chave nova, o teste verde religa.

## 5. Dinheiro: quem já pagou antes de a chave morrer

Venda perdida é o dano grande. Dinheiro parado é pequeno, mas **o app não conserta sozinho o pedido
do Pix**: a conferência só ACHA o pagamento e MARCA o pedido; quem decide o que fazer com ele é o
**admin da loja**.

- Um Pix ou cartão **já criado e pago** antes de a chave morrer fica sem confirmação no app (o
  aviso do Mercado Pago leva erro e a conferência também). O dinheiro entra **na conta do Mercado
  Pago da lojista**; o que falta é o pedido do app ficar "pago".
- A **conferência** (`reconciliar-pagamentos`, a cada 10 minutos) volta a olhar esses pagamentos
  **depois que a chave nova estiver salva** (a conferência só exige a chave salva e legível, não o
  teste verde; `supabase/functions/_shared/credenciais-mp.ts:257-326`), dentro de uma janela contada
  **do vencimento do pedido**: **24 horas** para todo mundo (Pix inclusive) e **14 dias** para o
  cartão possivelmente vivo. No máximo 100 pedidos por rodada, os mais vivos primeiro.

O que acontece com cada um, pelo código (`> ⚠ NÃO VERIFICADO em loja real`):

| Caso | Resultado no app | Quem age |
|---|---|---|
| **Pix** pago, chave consertada **até uns 30 min** de quando o Pix é gerado (o QR vale 30 min e o pedido ganha o mesmo prazo: é o vencimento, `expires_at`; **salvo se o Mercado Pago devolver uma validade fora do normal: aí vale o prazo do pedido, 30 min da criação, e as contas encolhem**, ver a ressalva em "De onde vem cada fato") | Sai "pago" sozinho: a conferência roda a cada 10 min e olha o pedido ainda aberto. Salvar a chave **não força** uma rodada: pode levar até 10 min. | Ninguém. |
| **Pix** pago, chave consertada **entre 30 e 45 min** de quando o Pix foi gerado (do vencimento até 15 min depois dele) | **Pode ir para qualquer lado.** A varredura que cancela pedido vencido roda a cada 5 min e, para o Pix que já tem cobrança criada, espera 10 min depois do vencimento: cancela entre 40 e 45 min de quando o Pix foi gerado. Quem chegar primeiro (a conferência ou a varredura) decide: "pago", ou o caso da linha de baixo. | Conferir o pedido na tela. |
| **Pix** pago, chave consertada **depois** de uns 45 min de quando o Pix foi gerado (mais de 15 min depois do vencimento) | O pedido já foi **cancelado pelo vencimento** e o **estoque já voltou** para a prateleira. A conferência só grava `pago_apos_expirar` e o `paid_at`, que é a hora em que **o app registrou** o pagamento, não a hora em que o cliente pagou no Mercado Pago. **Não reabre o pedido e não mexe no estoque.** A lojista recebe o aviso "Pagamento fora do fluxo · estoque já devolvido". **A cliente pode receber um e-mail de aviso de pagamento atrasado**, que diz que o pedido já estava cancelado e que "a loja vai entrar em contato" para resolver ("reenvio, se ainda houver estoque, ou devolução do valor pago", como diz o próprio e-mail; `efeitos-do-pagamento.ts:367`): o dono não deve ser surpreendido se ela escrever por causa dele. O e-mail é **condicional**: não sai se a loja não tem o envio de e-mail (SMTP) configurado, nem se o pedido e a conta da cliente não têm e-mail (`efeitos-do-pagamento.ts:401-405` e `:417-434`); se não saiu na confirmação, a conferência só tenta de novo em **três janelas** depois do pagamento (10 a 20 min, 60 a 70 min e 360 a 370 min; `reconciliar-pagamentos/index.ts:548`). O aviso que o próprio Mercado Pago reenvia (webhook repetido) também pode disparar o reenvio, sem janela, enquanto o e-mail ainda não saiu (`efeitos-do-pagamento.ts:606-672`, `reenviarEmailPendenteDoPagamento`). | **O admin da loja**: entregar (se ainda tem a mercadoria) ou estornar. A mercadoria pode já ter sido vendida a outro. |
| **Cartão** pago, chave consertada em até **24 h** do vencimento | O cartão possivelmente vivo **não expira** nesse tempo: o pedido continua aberto e vira "pago" normalmente. | Ninguém. |
| **Cartão** pago, chave consertada entre **24 h e 14 dias** | O pedido já expirou; vira `pago_apos_expirar`, igual ao Pix acima. | O admin da loja. |
| Qualquer um, **passou da janela** | O app não olha mais; o pedido não vira pago. O dinheiro está na conta da lojista. | O dono confere o pagamento no Mercado Pago com a lojista, e o admin trata o pedido. Não há roteiro nesta pasta para isso. |

Em duas linhas, para o dono: **consertou a chave rápido (Pix: até uns 30 minutos de quando o Pix é
gerado, salvo validade fora do normal devolvida pelo Mercado Pago: aí vale o prazo do pedido, 30
minutos da criação, e as contas encolhem; cartão: até 24 horas), o pedido sai pago sozinho. Entre
30 e 45 minutos de quando o Pix foi gerado pode ir para qualquer lado; depois disso o app só AVISA
a lojista, e uma pessoa decide entregar ou devolver o dinheiro.**

A folga de 10 minutos do Pix foi pensada para o aviso **atrasado do Mercado Pago com a chave
funcionando** e para uma passada da conferência (comentário da migration
`20261681000000_visitante_sem_confirmacao_vence.sql:544-558`). Ela **não** é margem para consertar a
chave às pressas.

Outros pontos:

- **Chave nova tem de ser da MESMA conta**, senão a conferência não acha a cobrança feita na conta
  antiga (ela pergunta ao Mercado Pago com a chave em vigor).
- **A regra do app para trocar de conta com pagamento em aberto** é mais fina do que "recusa":
  a "fila" que trava a troca é a mesma da conferência (`pagamentos_a_reconciliar()`), e **inclui
  pedido cancelado ou expirado ainda dentro da janela**, não só o "aguardando".
  - O app **recusa** quando não consegue provar que a chave nova é da mesma conta ("incerta":
    o teste da chave nova falhou ou não trouxe a conta). Essa checagem vem **antes** de olhar a
    chave antiga, então **vale mesmo com a chave antiga morta**.
  - O app **recusa** quando a chave nova é de outro **ambiente** (teste contra produção, ou o
    contrário), se a chave antiga ainda responde e é da mesma conta.
  - O app **recusa** quando a chave nova é de **outra conta** e a antiga ainda responde.
  - **Libera**, claro, a troca para a **mesma conta no mesmo ambiente**.
  - **Libera também** com a chave antiga **morta de verdade** (o Mercado Pago a recusou com 401/403,
    numa pergunta só, sem repetir) e a chave nova **identificada** (conta conhecida), ou com a antiga
    ilegível no cofre. **Nos dois casos a chave nova precisa ter sido identificada**: a recusa
    "incerta" vem antes (`supabase/functions/credenciais-mercado-pago/index.ts:884-885`, antes de
    `:886` e do teste da chave antiga em `:893-905`).
  - Se o Mercado Pago **não responde** ao testar a chave antiga (rede, 5xx), recusa: falha nunca
    libera.
- **Inconsistência do código (não corrigida aqui):** o texto de erro do app diz que o Pix é
  conferido em "cerca de 1 hora". A conferência olha 24 horas depois do vencimento. O número que
  vale é o da migration (24 h); a frase do app está desatualizada.
- Se a lojista precisar mesmo de **outra conta**, avise que Pix pagos na conta antiga antes da
  troca não serão achados pelo app.

## 6. Como saber que voltou

1. A lojista toca **Testar conexão** e a caixa fica **verde** ("Conectado! Conta ..."), com a data de
   agora em "Último teste".
2. O pagamento pelo app **está ligado**: em "Receber pelo app (Pix e cartão)" aparece o botão
   **Pausar**, e **não** aparece "Pausado por você" nem "Falta para receber pelo app". Se estiver
   pausado, ela toca em Retomar.
3. O **primeiro pedido pago pelo app** depois do conserto chega como pago. Esse é o fecho: até lá,
   "voltou" é teste verde, não venda provada.
4. Onde a checagem da #2358 está no ar: as linhas "recusou a chave" **somem** dos logs da conferência
   e o contador recomeça. Na primeira pergunta válida o contador é apagado. O sinal é fraco por si
   só (ver "não sei" no passo 3.1).

Não há, nos roteiros da casa, um "Pix de teste de R$ 1" previsto para este caso, então **não o
peça**. Se ela quiser testar a loja de ponta a ponta, o Mercado Pago não deixa a mesma conta pagar
e receber: precisa entrar com outro e-mail e pagar com outra conta.

Acompanhar depois: o agente lê os logs de `criar-pagamento` por mais algumas horas; some a linha
`recusou a credencial`, e aparecem pedidos pagos.

## 7. Escalada: quando o problema é geral

Sinais de que **não é a chave de uma loja só**:

- Várias lojas com o mesmo defeito ao mesmo tempo (várias reclamações no mesmo dia, vários
  `recusou a credencial` ou "recusou a chave" em lojas diferentes na mesma janela de tempo).
- As lojistas dizem que a chave "está certa" e o teste dá "Não conseguimos falar com o Mercado Pago
  agora..." (sinal de falha do lado do Mercado Pago, não de chave) ou "O Mercado Pago não respondeu
  como esperado agora".

O que fazer:

1. **Conferir o status do Mercado Pago** (página pública de status do Mercado Pago e
   comunicados) antes de qualquer outra coisa. `> ⚠ NÃO VERIFICADO` o endereço da página: não
   há link oficial guardado neste repositório.
2. **Não orientar troca de chave em massa.** Gerar chave nova revoga a antiga
   (`> ⚠ NÃO VERIFICADO` se revoga na hora) e tira a loja do ar sem necessidade, se o problema era
   o Mercado Pago.
3. **Evite pedir "Testar conexão" em massa durante a instabilidade**, mesmo que a #2360 impeça o
   desligamento por "não sei": o teste não dá resposta útil enquanto o Mercado Pago não responde, e
   onde a #2360 **não** está publicada (`> ⚠ NÃO VERIFICADO no ar`) o "não respondeu" desliga o
   pagamento de loja boa.
4. Avisar o dono com a lista de lojas afetadas e o horário da primeira recusa vista. Ele decide o
   comunicado para as lojistas. Com muitas lojas recusadas, o aviso ao dono pelo vigia é agrupado
   por janela de 30 minutos (relatório da caça; `> ⚠ NÃO VERIFICADO aqui`).
5. Quando o Mercado Pago normalizar, as lojas que só sofreram a falha voltam sozinhas: a checagem
   recomeça o contador na primeira pergunta válida, e uma resposta "não sei" **nunca** marca nem
   zera nada. Onde um teste durante a queda desligou o pagamento (função sem a #2360), volta com
   **um** "Testar conexão" verde (a pausa manual, se houver, vence).

## A checagem automática da chave (#2358): o que ela muda e o que NÃO prova

**Decidida pelo sócio em 02/12/2026 e já escrita na base** (`2d5f00aa2`). Só vale na loja em que a
função publicada já a tem; `> ⚠ NÃO VERIFICADO no ar` (a publicação está em curso por outro
agente). Para conferir numa loja: o `version.json` diz só a versão do **site**, não serve. Use a
linha `functions: N em dia` do ensaio da frota, com as condições listadas no começo deste arquivo,
ou a data da tabela de funções do Supabase, que é em UTC (só indício; também explicada lá). As linhas do passo 3.2 nos logs de `reconciliar-pagamentos` só provam num sentido: se
aparecem, a função está no ar; se não aparecem, nada se conclui (loja saudável não gera linha).

O que ela faz, pelo código:

- A cada rodada da conferência (a cada 10 minutos), **depois de todas as filas e antes de gravar a
  saúde**, pergunta ao Mercado Pago (`GET /users/me`, só leitura) se a chave **da lojista** ainda
  vale. Roda com a fila vazia também.
- **"Recusada" só com 401/403 duas vezes seguidas na mesma rodada** (pausa de 3 s entre as duas).
  Tempo esgotado, 429, 5xx, rede ou resposta torta = "não sei": não marca nada e não zera nada.
- A etapa "pagamentos" da rodada ganha a falha "O Mercado Pago recusou a chave da loja."; o
  contador (`mp_chave_recusada_seguidas`, em `app_settings`) soma 1 por rodada recusada. A
  sequência só continua se a rodada recusada anterior foi há no máximo 35 minutos.
- **Depois de 3 rodadas seguidas (cerca de 30 minutos)**, o push é enviado aos administradores
  **"Pagamento pelo app parado"** ("O Mercado Pago recusou a chave da sua loja; seus clientes não
  conseguem pagar pelo app. Toque em Testar conexão e depois cole a chave nova. Se o Mercado Pago
  continuar recusando, fale com o suporte dele: a conta pode estar bloqueada."), **no máximo 1 push
  entregue por dia** (reserva `mp-chave-recusada:AAAA-MM-DD`, dia de Brasília). **Se o push não
  chegar a nenhum aparelho** (nenhum admin inscrito, ou todos falharam), a reserva é liberada e a
  próxima rodada tenta de novo (`supabase/functions/_shared/aviso-ao-lojista.ts:62` e `:134`).
  **Salvo se a gravação da confirmação falhar** (o push chegou, mas `confirmar_aviso_ao_lojista`
  deu erro): o código registra "a reserva expira sozinha em 2 minutos" (`aviso-ao-lojista.ts:134-141`;
  migration `20261191000000_aviso_de_cobranca_duplicada_sai_uma_vez.sql:230-236`), a rodada
  seguinte (10 min depois) reserva de novo e pode mandar um 2º push no mesmo dia. Se o
  contador não puder ser lido ou gravado, nenhum aviso sai.
- **Não pausa** o pagamento por conta própria.
- Só pergunta a chave da lojista (origem "lojista"). A chave da plataforma não é perguntada e não
  marca nada (`checagem-da-chave-mp.ts:242`). Loja sem chave ou com chave ilegível também não é
  perguntada (`:237-240`), mas em regra **já fica degradada** por outro caminho: sem token, a rodada
  põe "Credencial do Mercado Pago indisponível." na etapa "pagamentos"
  (`reconciliar-pagamentos/index.ts:1536` e `:2193`). **Exceção (#2391,
  `reconciliar-pagamentos/index.ts:2152-2182`):** com `ambiente_sem_token`, `pagamento_online = false`,
  as filas de pagamentos e de estornos vazias e nenhuma contestação presa, a falta de chave não marca
  falha e `degradado` fica `false` (regra completa no passo 3.1, logo depois da lista de motivos).
- Só roda se sobrarem **17 segundos** do orçamento da rodada (perguntas 12 s + aviso 5 s); senão a
  rodada fica como era, sem checagem.
- O **painel da lojista não é refeito**: nada refaz o "Último teste" sozinho. Ele fica verde por 7
  dias; depois a caixa vira cinza (relógio, "Testado em DD/MM; toque em Testar conexão para conferir
  de novo"), só por exibição, sem consultar o Mercado Pago (`MercadoPagoSection.tsx:220`, `:836-841`).

O que muda neste roteiro:

- O **sintoma** passa a poder chegar antes da reclamação da cliente (o push à lojista), onde a
  checagem está no ar.
- O passo 3 ganha dois logs fortes e um motivo a mais para a etapa "pagamentos" falhar.
- O **dono** passa a atender a partir do aviso quando ele existir; o roteiro de mensagem do passo 2
  continua igual.
- **Continua valendo:** o agente **nunca** toca na chave nem no contador; a pausa vem do "Testar
  conexão" da lojista, e a pausa manual dela vence.
- **Continua sem provar** chave boa: ver "não sei" no passo 3.1.

## De onde vem cada fato (arquivo:linha)

Todos na base `claude/app-major-upgrade-wmc8x2` (topo reconferido em 02/12/2026, com #2358 e #2360),
caminhos a partir da raiz do repositório.

- A lojista cola a chave de produção; cifrada, sem validade: `supabase/functions/_shared/credenciais-mp.ts:56-86`
  e `:257-326`.
- Mensagem da cliente e resposta 503: `supabase/functions/criar-pagamento/index.ts:286` (frase),
  `:2975-2980` (log e resposta), `:3104` (Pix), `:3615-3620` (cartão).
- Pix recuperável com "Tentar de novo": `src/components/checkout/PagamentoOnline.tsx:377-387`.
- Botão "Cancelar pedido e voltar ao carrinho" / "Cancelar pedido": `src/views/customer/CheckoutView.tsx:7250-7251`.
- Pausa só pelo teste; pausa manual vence; "não respondeu" não desliga; só o dono troca a chave:
  `supabase/functions/credenciais-mercado-pago/index.ts:49-87` e `:94-100`.
- Teste de conexão e frase de recusa: mesmo arquivo `:578` e `:633` (a função e a mensagem);
  a régua de 401/403 duas vezes e o orçamento de 14 s: `:684` e `:748-775`; o `testar`: `:1735`;
  mensagens do "não sei": `:701-702` (teste) e `:724-725` (salvar).
- Conferência do dono ao salvar: mesmo arquivo `:1273-1292`.
- Troca de conta com pagamento em aberto e suas exceções: mesmo arquivo `:839-935`.
- Painel verde com último teste: `src/components/admin/settings/MercadoPagoSection.tsx:945-990`.
- O pedido nasce com 30 min de reserva; ao gerar o Pix, `expires_at` é realinhado para o vencimento
  real do QR (geração + 30 min; `supabase/functions/criar-pagamento/index.ts:391-398` e
  `:3179-3190`, `expiracaoRealinhavel`, `:426-444`). **Ressalva:** o código só realinha se a
  validade que o Mercado Pago devolve estiver no futuro e a no máximo 35 min **do momento em que o
  Pix é gerado** (30 min do QR + 5 de margem de rede, `:217` e `:443`); ausente, inválida, passada
  ou mais longe, ele só registra um aviso e **mantém o prazo do pedido (criação + 30 min)**.
  Exemplo: pedido criado em t=0, Pix gerado em t=20, o Mercado Pago devolve 24 h: o pedido vence em
  t=30 e a varredura cancela entre t=40 e t=45. Um Pix pago depois de t=45 cai em
  `pago_apos_expirar`. `> ⚠ NÃO VERIFICADO`: o código não sabe até quando o QR ainda paga no
  Mercado Pago nesse caso. Depois do vencimento o estoque volta; exceções: o Pix com cobrança na
  vaga ganha mais 10 min de folga (`:559`) e o cartão possivelmente vivo, até 24 h. Versão vigente
  de `expirar_pedidos_vencidos` (o laço dos pedidos vencidos, `:519-578`; o cabeçalho da função é
  `:493-518` e ela termina em `:617`):
  `supabase/migrations/20261681000000_visitante_sem_confirmacao_vence.sql` (herdada da
  `20261393000000`; a regra do cartão vem da `20261186000000`).
- E-mail de aviso de pagamento atrasado à cliente (e-mail do pedido, ou o da conta):
  `supabase/functions/reconciliar-pagamentos/index.ts:613-653` e
  `supabase/functions/_shared/efeitos-do-pagamento.ts:401-434` (condições), `:435-465` (reserva e envio) e `:355-367` (texto).
- Pix pago depois da expiração só vira `pago_apos_expirar` e `paid_at` (`now()`, a hora do registro
  no app), sem reabrir o pedido nem mexer no estoque ("só marcar e chamar uma pessoa"):
  `supabase/migrations/20261195000000_recusado_e_recebido_recusam_nulo.sql:233-248` (o `paid_at` em
  `:245`; e `:250-300` para o pedido cancelado pelo app e pago depois).
- Aviso à lojista "Pagamento fora do fluxo · estoque já devolvido":
  `supabase/functions/_shared/efeitos-do-pagamento.ts:138-153`.
- Dono da loja (sem dono cadastrado qualquer admin troca; tabela ilegível recusa com 503):
  `supabase/functions/_shared/dono-da-loja.ts` (cabeçalho) e
  `supabase/functions/credenciais-mercado-pago/index.ts:94-100` e `:1273-1292`.
- Onde fica o botão "Testar conexão" e quando ele fica bloqueado:
  `src/components/admin/settings/MercadoPagoSection.tsx:88`, `:907` e `:916-922`
  (`testeBloqueado`: testando, carregando, sem internet, alternando Pausar/Retomar, chave digitada
  e não salva, ou sem chave salva), `:1029` (a seção "Avançado") e `:1092-1248` (a camada "Suas
  chaves").
- Janela de conferência (24 h depois do vencimento; 14 dias no cartão; 100 por rodada):
  `supabase/migrations/20261349000000_o_pedido_entregue_antes_da_confirmacao_entra_na_reconciliacao.sql:99-140`
  (a versão mais recente de `pagamentos_a_reconciliar`, que mantém os prazos da
  `20261190000000_a_reconciliacao_alcanca_o_cartao_tardio.sql`).
- Conferência a cada 10 minutos: `supabase/migrations/20260808000100_reconciliacao.sql:89-94`.
- Etapa "pagamentos" com falha: `supabase/functions/reconciliar-pagamentos/index.ts:1557` (fila não
  lida, "Erro ao buscar candidatos."), `:1545` e `:2220` (credencial indisponível), `:2221` (chave
  recusada, `TEXTO_DA_ETAPA`), `:2222` (todas as consultas falharam) e a soma `falhas++` em `:937`
  (consulta pulada sem chave), `:1043` e `:1075` (consulta que falha) e `:1454` (exceção ao
  processar um pedido); `resumirEtapa` marca `ok: falhas === 0` em `:817-820`; o conjunto das
  etapas em `:2217-2227`.
- A checagem da chave na rodada: `supabase/functions/reconciliar-pagamentos/index.ts:2120-2142`
  (começa só com o orçamento mínimo `ORCAMENTO_DA_CHECAGEM_MS`, `:2122`); a regra completa (401/403 duas vezes, 3 rodadas, 35
  minutos, um aviso por dia, textos e logs): `supabase/functions/_shared/checagem-da-chave-mp.ts`
  (`RODADAS_ATE_AVISAR` em `:62`, o texto do push em `:81`, `TEXTO_DA_ETAPA` em `:89`, as perguntas e
  seus logs a partir de `:94`, a rodada completa a partir de `:224`).
- Leitura pública da saúde (sem dizer a etapa):
  `supabase/migrations/20261500000000_a_loja_registra_a_saude_da_reconciliacao.sql:174-201`.
- Vigia da gestão (`vigia.mjs`): vem do relatório da caça de 02/12/2026; não está neste
  repositório. `> ⚠ NÃO VERIFICADO aqui (outro repositório)`.

## O que ficou "não verificado"

- Se as funções com a checagem da chave (#2358) e com o teste sem desligar por "não sei" (#2360)
  **estão publicadas em cada loja**: a publicação estava em curso por outro agente. O
  `version.json` não serve (é só do site). Conferir a linha `functions: N em dia` do ensaio da frota,
  com as condições do começo deste arquivo, ou a data da tabela de funções, em UTC (indício, não prova); o
  log só prova a #2358 quando aparece linha da checagem (a falta de linha não prova nada). Para a
  #2360 não há linha de log combinada neste roteiro: só a linha do ensaio, com as condições acima,
  ou a data da lista (indício).
- Como o Mercado Pago responde com conta suspensa ou bloqueada, e se a chave de produção copiada do
  painel expira sozinha (a documentação que li não declara prazo).
- Se gerar chave nova no painel revoga a antiga na hora.
- O texto exato do erro de estorno quando a chave está morta.
- O código do vigia da gestão (o que acende com a etapa "pagamentos" em falha, e com que
  frequência) e o endereço da página de status do Mercado Pago.
- Todo o passo a passo de pedido pago fora da janela de 24 h / 14 dias.
- O que acontece de fato na tela quando o admin escolhe entregar ou estornar um pedido
  `pago_apos_expirar` (só li o que o banco e o aviso gravam).
- Se o push "Pagamento pelo app parado" chega de verdade aos aparelhos das administradoras (só li
  que ele é enviado pelo mesmo mecanismo dos outros avisos).
- Nada foi rodado em loja real; nenhum banco nem rede foi consultado.
