# Loja parou de receber pelo app — o que fazer, quem faz, e o que NÃO fazer

Escrito em 02/12/2026 a partir da caça "a chave do Mercado Pago de uma loja deixa de valer" e da
decisão do sócio do mesmo dia. Cada fato abaixo foi lido no código da base
`claude/app-major-upgrade-wmc8x2`; o fim do arquivo lista onde (arquivo e linha). **Nada aqui foi
rodado em loja de verdade e nenhuma conta do Mercado Pago foi consultada.**

Marcas deste roteiro:

- `> ⚠ NÃO VERIFICADO` = o texto vem da leitura do código ou de documentação, mas só se prova na
  loja ou na conta real do Mercado Pago.
- `> ⚠ AINDA NÃO EXISTE` = peça decidida, mas que ainda não foi escrita.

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
| Lojista | **Ninguém avisa.** O painel dela continua mostrando "Conectado!" em verde, com a data do último teste que ela mesma fez. |
| Dono | **Ninguém avisa.** Hoje o vigia da gestão não testa a chave. |
| Venda | Fica perdida em silêncio, por tempo indefinido, até alguém reclamar. |

**Regra de ouro:** nada se resolve sem a lojista. Só ela, no painel do Mercado Pago dela, gera a
chave nova. Quem atende é o dono, pelo WhatsApp; o agente só lê.

## 1. Sintoma

Qualquer um destes sinais, na loja que reclama:

- A lojista ou a cliente diz "o cliente não consegue pagar pelo app", "o Pix não sai", "dá erro no
  final da compra".
- A cliente conta que viu "O pagamento pelo app está indisponível nesta loja agora".
- Os pedidos da loja pararam de chegar como pagos, e ficam em "aguardando" até expirar.
- O painel de Ajustes > Mercado Pago mostra caixa verde "Conectado!" **mas** a cliente não paga.
  Isso **não** prova que está tudo certo: o verde é a lembrança do último teste manual, não uma
  checagem de agora.

O que a cliente vê, em detalhe (pelo código):

- **Cartão:** a tela do cartão encerra, sem "Tentar de novo"; a vaga da cobrança no pedido é solta
  (o estoque segue reservado até cancelar ou vencer).
- **Pix:** aparece o aviso e o botão "Tentar de novo", que bate na mesma recusa. O Pix nem chegou a
  ser criado no Mercado Pago, então nada é cobrado.
- O pedido fica pendente com o estoque reservado por 30 minutos. A cliente logada pode cancelar pelo
  botão "Cancelar pedido e voltar ao carrinho" (quando o pedido nasceu naquela tela e há itens para
  devolver ao carrinho; senão o botão se chama só "Cancelar pedido"). Quem não está logada não
  vê o botão. **Se a cliente não cancelar**, passados os 30 minutos o sistema expira o pedido e
  devolve o estoque. (Se ela tentar de novo e o Pix sair, o prazo passa a ser o do novo QR, desde que o prazo dele esteja dentro da janela de 35 min descrita em "De onde vem cada fato".)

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
  conferência do dono. Isso também se resolve pelo mesmo roteiro e, se persistir, é problema de
  banco da loja, não da lojista.

**Antes de pedir o teste (passo "Testar conexão"):** se **mais de uma loja** reclamou na mesma hora,
**vá antes ao passo 7** (status do Mercado Pago). O teste falho desliga o pagamento pelo app, e em
dia de instabilidade do Mercado Pago ele desligaria lojas boas.
`> ⚠ NÃO VERIFICADO em loja real`. **Quando a correção
`claude/mp-testar-conexao-instabilidade` estiver no ar, esta nota pode sair:** depois dela, "o
Mercado Pago não respondeu" (resposta "não sei") deixa de desligar o pagamento, e só a chave
recusada de verdade desliga. Hoje, até onde conferi, ela **não** está na base.

**Onde fica o botão.** "Testar conexão" **não** está solto na primeira tela de Ajustes. O caminho
completo é: **Ajustes > Pagamentos > Mercado Pago > "Avançado: chaves do Mercado Pago" > "Suas
chaves" > Testar conexão.** Essa parte "Avançado" fica **fechada**, e só abre sozinha quando falta
alguma coisa (chave, teste), quando há chave digitada e ainda não salva, e no estado "Tudo
preenchido"; no resto dos casos a lojista precisa tocar em "Avançado" e depois em "Suas chaves". O
botão fica **bloqueado** se houver chave digitada e ainda não salva.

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

Se vier **verde** e a cliente continua sem pagar: não é a chave. Siga para o passo 3 e a escalada
(passo 7).

Se a lojista disser que **não consegue gerar a chave** (conta bloqueada, suspensa, sem acesso):
a conta é dela; ela precisa resolver com o suporte do Mercado Pago. `> ⚠ NÃO VERIFICADO` como o
Mercado Pago responde quando a conta é suspensa.

### O agente (Claude): só LÊ

- Faz o diagnóstico do passo 3, **somente leitura**, e entrega ao dono um resumo curto.
- **Nunca** pede, recebe ou guarda a chave da lojista por conversa, e-mail ou arquivo. Se ela
  mandar a chave sem ser pedida, não use: avise o dono, diga à lojista que a chave vazou para o
  chat e que o certo é gerar outra no painel do Mercado Pago (a antiga passa a não valer).
- **Nunca** mexe na credencial da lojista: não cola, não troca, não roda `salvar` por ela, não
  edita `app_settings` à mão.
- Conferir em quem vai dar a ordem: o dono. O agente não escreve para a lojista.

## 3. Diagnóstico por leitura (o agente pode fazer, sem segredo)

Tudo abaixo é leitura. Nada pede chave, nada mostra dado de cliente.

**3.1 Saúde da loja** (`saude_da_loja`, a leitura pública da conferência de pagamentos). A função
devolve só: quando foi a última rodada, quando foi a última sem falha, se está "degradada" e há
quantas rodadas seguidas. A conferência roda a cada 10 minutos. Como ler:

| O que aparece | O que significa |
|---|---|
| Tudo nulo | A conferência nunca registrou nada nesta loja. |
| "Última rodada" velha (mais de 60 minutos) | A conferência parou (outra causa, não é a chave). |
| `degradado = true` e rodadas seguidas subindo | Alguma etapa está falhando. **Pode** ser chave morta, **mas** a leitura pública **não diz qual etapa** (de propósito). |
| `degradado = false` | **Não prova** que a chave está boa: com a fila de conferência vazia, a chave morta passa em branco. |

A etapa "pagamentos" fica com falha quando a loja não tem credencial legível, ou quando há pedido na
fila e **todas** as consultas ao Mercado Pago falham, ou ainda **qualquer** consulta da fila falha
(basta uma falha para a etapa ficar com falha). Qual etapa falhou só está na tabela, para o
dono do banco, ou nos logs da função `reconciliar-pagamentos` (procure
`sem credencial do Mercado Pago`).

**3.2 Logs da função `criar-pagamento`** (a que cria a cobrança). Procure a frase fixa que a função
escreve quando o Mercado Pago recusa a chave:

```
criar-pagamento: Mercado Pago recusou a credencial da loja (status: 401, origem: lojista)
```

- `status: 401` ou `403` + `origem: lojista` = a chave **da lojista** foi recusada. É o diagnóstico.
- Essa linha só traz o status e a origem: sem conta, sem token, sem dado de cliente. É seguro colar.
- Onde procurar: no painel do Supabase **da loja** > Edge Functions > `criar-pagamento` > Logs,
  filtrando por `recusou a credencial` (ou pela ferramenta de leitura de logs, se o agente tiver).
  Repetida em vários minutos = problema constante, não um engasgo.
- Se houver **outro** texto de recusa (por exemplo o do e-mail igual ao da conta), não é chave.
- **Não copie** para o relatório o corpo das respostas do Mercado Pago nem e-mail de cliente. Se
  precisar citar, escreva só "N recusas 401 entre tal hora e tal hora".

**3.3 Webhook** (o aviso que o Mercado Pago manda quando um pagamento muda). Com a chave morta,
mas a assinatura certa, o webhook responde erro 500 ao consultar o pagamento no Mercado Pago, e o
Mercado Pago fica reenviando. Em `webhook-mercadopago`, 500 repetido em loja com chave cadastrada
reforça o diagnóstico. 401 no webhook em loja COM chave é outro defeito: a "chave de notificações"
(assinatura) do painel do Mercado Pago não bate com a de Ajustes
([release de correções de pagamentos](release-correcoes-pagamentos-2026-09.md), passo 5).

**3.4 Vigia da gestão** (app de gestão do dono, "Hoje"): pergunta `saude_da_loja` de hora em hora
a cada loja e acende `pix_parado` (última rodada com 60 min ou mais) e `pix_degradado` (3 rodadas
seguidas com falha). O código do vigia mora no repositório da gestão, não neste; esta linha vem do
relatório da caça. `> ⚠ NÃO VERIFICADO aqui`. Ele **não testa a chave**: só acende por acaso, quando
a fila tem pedido e as consultas falham. Verde no vigia **não** é prova de chave boa.

**3.5 O que o agente conclui, e como diz:** "a loja X tem N recusas 401 da chave no `criar-pagamento`
desde tal hora" (diagnóstico forte), ou "não achei recusa nos logs; a leitura não prova que a chave
está boa" (diagnóstico fraco). Nunca "a chave está boa" ou "a chave está morta" sem o log.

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
a chave.** Quem pausa é o botão **Testar conexão** da lojista, e isso já existe hoje no código
(cabeçalho de `credenciais-mercado-pago/index.ts`, linhas 49 a 84):

- O teste chama o Mercado Pago com a chave salva. **Se o teste falha, o sistema desliga o pagamento
  pelo app** (Pix e cartão) e mostra "Desliguei o pagamento pelo app...". Para a cliente, o pagamento
  pelo app deixa de ser oferecido (o que sobra são as outras formas ligadas na loja, como pagar na
  entrega; `> ⚠ NÃO VERIFICADO` na tela do checkout).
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
- **Cuidado com falha do próprio Mercado Pago:** na base de hoje, `testar` trata "o Mercado Pago
  não respondeu" igual a "recusou": também desliga. Em dia de instabilidade do Mercado Pago, não
  peça teste em massa (passo 7). `> ⚠ NÃO VERIFICADO em loja real`. **Quando a correção
  `claude/mp-testar-conexao-instabilidade` subir, esta linha pode sair** (depois dela, só chave
  recusada de verdade desliga). Até a data deste texto ela não estava na base.

Consequência prática: **pedir o teste à lojista (passo 2) já é, ao mesmo tempo, a pausa e o
diagnóstico.** Depois da chave nova, o teste verde religa.

## 5. Dinheiro: quem já pagou antes de a chave morrer

Venda perdida em silêncio é o dano grande. Dinheiro parado é pequeno, mas **o app não conserta
sozinho o pedido do Pix**: a conferência só ACHA o pagamento e MARCA o pedido; quem decide o que
fazer com ele é o **admin da loja**.

- Um Pix ou cartão **já criado e pago** antes de a chave morrer fica sem confirmação no app (o
  aviso do Mercado Pago leva erro e a conferência também). O dinheiro entra **na conta do Mercado
  Pago da lojista**; o que falta é o pedido do app ficar "pago".
- A **conferência** (`reconciliar-pagamentos`, a cada 10 minutos) volta a olhar esses pagamentos
  **depois que a chave nova estiver salva** (a conferência só exige a chave salva e legível, não o
  teste verde; `supabase/functions/_shared/credenciais-mp.ts:257-326`), dentro de uma janela contada **do vencimento
  do pedido**: **24 horas** para todo mundo (Pix inclusive) e **14 dias** para o cartão
  possivelmente vivo. No máximo 100 pedidos por rodada, os mais vivos primeiro.

O que acontece com cada um, pelo código (`> ⚠ NÃO VERIFICADO em loja real`):

| Caso | Resultado no app | Quem age |
|---|---|---|
| **Pix** pago, chave consertada **até uns 30 min** de quando o Pix é gerado (o QR vale 30 min e o pedido ganha o mesmo prazo: é o vencimento, `expires_at`; **salvo se o Mercado Pago devolver uma validade fora do normal: aí vale o prazo do pedido, 30 min da criação, e as contas encolhem**, ver a ressalva em "De onde vem cada fato") | Sai "pago" sozinho: a conferência roda a cada 10 min e olha o pedido ainda aberto. Salvar a chave **não força** uma rodada: pode levar até 10 min. | Ninguém. |
| **Pix** pago, chave consertada **entre 30 e 45 min** de quando o Pix foi gerado (do vencimento até 15 min depois dele) | **Pode ir para qualquer lado.** A varredura que cancela pedido vencido roda a cada 5 min e, para o Pix que já tem cobrança criada, espera 10 min depois do vencimento: cancela entre 40 e 45 min de quando o Pix foi gerado. Quem chegar primeiro (a conferência ou a varredura) decide: "pago", ou o caso da linha de baixo. | Conferir o pedido na tela. |
| **Pix** pago, chave consertada **depois** de uns 45 min de quando o Pix foi gerado (mais de 15 min depois do vencimento) | O pedido já foi **cancelado pelo vencimento** e o **estoque já voltou** para a prateleira. A conferência só grava `pago_apos_expirar` e a hora do pagamento. **Não reabre o pedido e não mexe no estoque.** A lojista recebe o aviso "Pagamento fora do fluxo · estoque já devolvido". **A cliente pode receber um e-mail de aviso de pagamento atrasado**, que diz que o pedido já estava cancelado e que "a loja vai entrar em contato" para resolver ("reenvio, se ainda houver estoque, ou devolução do valor pago", como diz o próprio e-mail; `efeitos-do-pagamento.ts:367`): o dono não deve ser surpreendido se ela escrever por causa dele. O e-mail é **condicional**: não sai se a loja não tem o envio de e-mail (SMTP) configurado, nem se o pedido e a conta da cliente não têm e-mail (`efeitos-do-pagamento.ts:401-405` e `:417-434`); se não saiu na confirmação, a conferência só tenta de novo em **três janelas** depois do pagamento (10 a 20 min, 60 a 70 min e 360 a 370 min; `reconciliar-pagamentos/index.ts:538`). O aviso que o próprio Mercado Pago reenvia (webhook repetido) também pode disparar o reenvio, sem janela, enquanto o e-mail ainda não saiu (`efeitos-do-pagamento.ts:606-672`, `reenviarEmailPendenteDoPagamento`). | **O admin da loja**: entregar (se ainda tem a mercadoria) ou estornar. A mercadoria pode já ter sido vendida a outro. |
| **Cartão** pago, chave consertada em até **24 h** do vencimento | O cartão possivelmente vivo **não expira** nesse tempo: o pedido continua aberto e vira "pago" normalmente. | Ninguém. |
| **Cartão** pago, chave consertada entre **24 h e 14 dias** | O pedido já expirou; vira `pago_apos_expirar`, igual ao Pix acima. | O admin da loja. |
| Qualquer um, **passou da janela** | O app não olha mais; o pedido não vira pago. O dinheiro está na conta da lojista. | O dono confere o pagamento no Mercado Pago com a lojista, e o admin trata o pedido. Não há roteiro nesta pasta para isso. |

Em duas linhas, para o dono: **consertou a chave rápido (Pix: até uns 30 minutos de quando o Pix é
gerado, salvo validade fora do normal devolvida pelo Mercado Pago: aí vale o prazo do pedido, 30
minutos da criação, e as contas encolhem; cartão: até 24 horas), o pedido sai pago sozinho. Entre 30 e 45 minutos de quando o Pix foi
gerado pode ir para qualquer lado; depois disso o app só AVISA a lojista, e uma pessoa decide entregar ou devolver
o dinheiro.**

A folga de 10 minutos do Pix serve para o aviso **atrasado do Mercado Pago com a chave
funcionando** (o aviso de um Pix pago no último segundo pode chegar minutos depois). Ela **não** foi
feita para a chave consertada às pressas.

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
  - **Libera também** com a chave antiga **morta de verdade** (o Mercado Pago a recusou com 401/403) e
    a chave nova **identificada** (conta conhecida), ou com a antiga ilegível no cofre. **Nos dois
    casos a chave nova precisa ter sido identificada**: a recusa "incerta" vem antes (`supabase/functions/credenciais-mercado-pago/index.ts:755-756`, antes de `:757` e do teste da
    chave antiga em `:764-774`).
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

Não há, nos roteiros da casa, um "Pix de teste de R$ 1" previsto para este caso, então **não o
peça**. Se ela quiser testar a loja de ponta a ponta, o Mercado Pago não deixa a mesma conta pagar
e receber: precisa entrar com outro e-mail e pagar com outra conta.

Acompanhar depois: o agente lê os logs de `criar-pagamento` por mais algumas horas; some a linha
`recusou a credencial`, e aparecem pedidos pagos.

## 7. Escalada: quando o problema é geral

Sinais de que **não é a chave de uma loja só**:

- Várias lojas com o mesmo defeito ao mesmo tempo (várias reclamações no mesmo dia, vários
  `recusou a credencial` em lojas diferentes na mesma janela de tempo).
- As lojistas dizem que a chave "está certa" e o teste dá "O Mercado Pago não respondeu como
  esperado agora" / "Não consegui falar com o Mercado Pago agora" (sinal de falha do lado do
  Mercado Pago, não de chave).

O que fazer:

1. **Conferir o status do Mercado Pago** (página pública de status do Mercado Pago e
   comunicados) antes de qualquer outra coisa. `> ⚠ NÃO VERIFICADO` o endereço da página: não
   há link oficial guardado neste repositório.
2. **Não orientar troca de chave em massa.** Gerar chave nova revoga a antiga
   (`> ⚠ NÃO VERIFICADO` se revoga na hora) e tira a loja do ar sem necessidade, se o problema era
   o Mercado Pago.
3. **Não pedir "Testar conexão" em massa durante a instabilidade:** como o teste falho desliga o
   pagamento pelo app, pedir a muitas lojistas ao mesmo tempo poderia desligar lojas que estavam
   boas (ver nota de pausa no passo 4).
4. Avisar o dono com a lista de lojas afetadas e o horário da primeira recusa vista. Ele decide o
   comunicado para as lojistas.
5. Quando o Mercado Pago normalizar, as lojas que só sofreram a falha voltam sozinhas; as que
   desligaram por teste durante a queda voltam com **um** "Testar conexão" verde (a pausa manual,
   se houver, vence).

## Quando a checagem automática entrar

> ⚠ AINDA NÃO EXISTE. Decisão do sócio em 02/12/2026; escrito aqui só para o dia em que for ao ar.
> **Hoje este roteiro vale como está.** Quando a peça entrar, esta caixa deve ser reescrita com o
> que de fato foi ao ar.

O que a decisão prevê:

- O app passa a **checar a chave a cada 10 minutos** (na mesma conferência de pagamentos) e a tratar
  recusa 401/403 como falha da etapa "pagamentos".
- Depois de **3 rodadas seguidas** recusadas, a **lojista recebe um aviso por push** (no máximo **1
  por dia**), dizendo para colar a chave de novo em Ajustes.
- O **dono** é avisado pelo vigia da gestão (o mesmo `pix_degradado` de hoje, que passa a acender
  por chave morta mesmo com a fila vazia).
- **Continua valendo:** o app **não pausa o pagamento sozinho**; quem pausa é o "Testar conexão" da
  lojista, e a pausa manual dela vence.

O que muda neste roteiro quando entrar:

- O **sintoma** deixa de depender da reclamação da cliente: o aviso chega antes.
- O passo 3 ganha um sinal forte (`pix_degradado` por chave recusada) e o vigia deixa de ser "verde
  não prova nada" para esta causa.
- O dono passa a atender **a partir do aviso**, sem esperar o relato; o roteiro de mensagem do
  passo 2 continua igual.
- A **escalada** (passo 7) ganha um cuidado: muitas lojas com aviso na mesma hora = olhar o Mercado
  Pago antes de qualquer coisa; o push é agrupado por janela de 30 minutos no lado do dono.
- Continua **sem** poder o agente tocar na chave.

## De onde vem cada fato (arquivo:linha)

Todos na base `claude/app-major-upgrade-wmc8x2`, caminhos a partir da raiz do repositório.

- A lojista cola a chave de produção; cifrada, sem validade: `supabase/functions/_shared/credenciais-mp.ts:56-86`
  e `:257-326`.
- Mensagem da cliente e resposta 503: `supabase/functions/criar-pagamento/index.ts:286` (frase),
  `:2975-2980` (log e resposta), `:3104` (Pix), `:3615-3620` (cartão).
- Pix recuperável com "Tentar de novo": `src/components/checkout/PagamentoOnline.tsx:377-387`.
- Botão "Cancelar pedido e voltar ao carrinho" / "Cancelar pedido": `src/views/customer/CheckoutView.tsx:7250-7251`.
- Pausa só pelo teste; pausa manual vence; só o dono troca a chave:
  `supabase/functions/credenciais-mercado-pago/index.ts:49-84` e `:86-95`.
- Teste de conexão e frase de recusa: mesmo arquivo `:573-609` e `:1563`.
- Troca de conta com pagamento em aberto e suas exceções: mesmo arquivo `:697-800`.
- Painel verde com último teste: `src/components/admin/settings/MercadoPagoSection.tsx:944-975`.
- O pedido nasce com 30 min de reserva; ao gerar o Pix, `expires_at` é realinhado para o vencimento
  real do QR (geração + 30 min; `supabase/functions/criar-pagamento/index.ts:391-398` e
  `:3179-3190`, `expiracaoRealinhavel`, `:426-444`). **Ressalva:** o código só realinha se a validade que o
  Mercado Pago devolve estiver no futuro e a no máximo 35 min; ausente, inválida, passada ou mais
  longe, ele só registra um aviso e **mantém o prazo do pedido (criação + 30 min)**. Exemplo: pedido
  criado em t=0, Pix gerado em t=20, o Mercado Pago devolve 24 h: o pedido vence em t=30 e a
  varredura cancela entre t=40 e t=45. Um Pix pago depois de t=45 cai em `pago_apos_expirar`.
  `> ⚠ NÃO VERIFICADO`: o código não sabe até quando o QR ainda paga no Mercado Pago nesse caso.
  Depois do vencimento o estoque volta; exceções: o Pix com cobrança na vaga ganha mais 10 min
  de folga (`:559`) e o cartão possivelmente vivo, até 24 h. Versão vigente de
  `expirar_pedidos_vencidos` (o laço dos pedidos vencidos, `:519-578`; o cabeçalho da função
  é `:493-518` e ela termina em `:617`): `supabase/migrations/20261681000000_visitante_sem_confirmacao_vence.sql` (herdada da
  `20261393000000`; a regra do cartão vem da `20261186000000`).
- E-mail de aviso de pagamento atrasado à cliente (e-mail do pedido, ou o da conta):
  `supabase/functions/reconciliar-pagamentos/index.ts:603-640` e
  `supabase/functions/_shared/efeitos-do-pagamento.ts:401-434` (condições), `:435-465` (reserva e envio) e `:355-367` (texto).
- Pix pago depois da expiração só vira `pago_apos_expirar` e `paid_at`, sem reabrir o pedido nem
  mexer no estoque ("só marcar e chamar uma pessoa"):
  `supabase/migrations/20261195000000_recusado_e_recebido_recusam_nulo.sql:233-248` (e `:250-300`
  para o pedido cancelado pelo app e pago depois).
- Aviso à lojista "Pagamento fora do fluxo · estoque já devolvido":
  `supabase/functions/_shared/efeitos-do-pagamento.ts:138-153`.
- Dono da loja (sem dono cadastrado qualquer admin troca; tabela ilegível recusa com 503):
  `supabase/functions/_shared/dono-da-loja.ts` (cabeçalho) e
  `supabase/functions/credenciais-mercado-pago/index.ts:91-96` e `:1153-1170`.
- Onde fica o botão "Testar conexão": `src/components/admin/settings/MercadoPagoSection.tsx:88`,
  `:908` e `:1031-1093`.
- Janela de conferência (24 h depois do vencimento; 14 dias no cartão; 100 por rodada):
  `supabase/migrations/20261349000000_o_pedido_entregue_antes_da_confirmacao_entra_na_reconciliacao.sql:99-140`
  (a versão mais recente de `pagamentos_a_reconciliar`, que mantém os prazos da
  `20261190000000_a_reconciliacao_alcanca_o_cartao_tardio.sql`).
- Conferência a cada 10 minutos: `supabase/migrations/20260808000100_reconciliacao.sql:89-94`.
- Etapa "pagamentos" com falha por credencial ilegível, ou por qualquer consulta da fila que falhe (cada falha soma em `falhas`, `:918`, `:1024`, `:1056`, `:1435`, e `resumirEtapa` marca `ok: falhas === 0`, `:798-800`):
  `supabase/functions/reconciliar-pagamentos/index.ts:1522` e `:2097-2108`.
- Leitura pública da saúde (sem dizer a etapa):
  `supabase/migrations/20261500000000_a_loja_registra_a_saude_da_reconciliacao.sql:174-201`.
- Vigia da gestão (`vigia.mjs`): vem do relatório da caça de 02/12/2026; não está neste
  repositório. `> ⚠ NÃO VERIFICADO aqui`.

## O que ficou "não verificado"

- Como o Mercado Pago responde com conta suspensa ou bloqueada, e se a chave de produção copiada do
  painel expira sozinha (a documentação que li não declara prazo).
- Se gerar chave nova no painel revoga a antiga na hora.
- O texto exato do erro de estorno quando a chave está morta.
- Se o teste de conexão também desliga o pagamento quando o Mercado Pago apenas não responde
  (pelo código, sim; não rodado).
- O código do vigia da gestão e o endereço da página de status do Mercado Pago.
- Todo o passo a passo de pedido pago fora da janela de 24 h / 14 dias.
- O que acontece de fato na tela quando o admin escolhe entregar ou estornar um pedido
  `pago_apos_expirar` (só li o que o banco e o aviso gravam).
- Se a correção `claude/mp-testar-conexao-instabilidade` já subiu: conferi só que não está na base
  em 02/12/2026.
- Nada foi rodado em loja real; nenhum banco nem rede foi consultado.
