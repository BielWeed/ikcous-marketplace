# Restaurar ou mover uma loja que JÁ VENDE — voltar o banco no tempo, ou levar a loja para um projeto Supabase novo

> Escrito em 02/12/2026, a partir de uma caça que achou que **este roteiro não existia**: as
> ferramentas da casa (`nova-loja`, `segredos-da-loja`, `banco`) foram feitas para loja **nova, sem
> venda**. Aqui o caso é o contrário: a loja já tem pedido, cliente, pagamento e fotos, e o dinheiro já
> entrou no Mercado Pago.
>
> **Nada aqui foi rodado em loja real.** Cada frase vem de leitura de código do repositório (marcada
> com `arquivo:linha`), de leitura da documentação oficial do Supabase (consultada em 02/12/2026) ou
> de leitura dos documentos do app de gestão. **Nenhum nome de botão foi visto em tela real.**
> Se a tela aparecer diferente do que está escrito, pare e mande um print: o defeito é do roteiro, não
> seu.

## Em uma tela

**O resultado que você quer:** a loja volta a vender, **nenhum cliente que pagou fica sem pedido**, e
a lojista não perde nada que não precise perder.

**O que você precisa saber antes de qualquer clique:**

1. Restaurar **apaga tudo o que entrou depois do ponto escolhido**: pedidos, cadastros de clientes,
   mudanças de estoque, preços novos. **Mas o dinheiro do cliente não volta no tempo.** Quem pagou
   no Mercado Pago depois do backup continua tendo pago, e o pedido dele pode ter sumido.
2. Existem **três caminhos diferentes**, e eles pedem coisas muito diferentes. Escolha o seu na tabela
   abaixo antes de começar.
3. Mudar a loja para um **projeto novo** leva só o **banco de dados**. As fotos, as functions (os
   programas do servidor), os segredos e as chaves **ficam para trás**, e a loja **para de cobrar**
   até a lojista digitar de novo as chaves do Mercado Pago. Isso é o lado seguro: não é defeito.
4. A ordem dos passos importa. A ordem certa está na seção
   [A ordem inteira, de uma vez](#a-ordem-inteira-de-uma-vez).

## Palavras que aparecem aqui (explicadas uma vez)

- **Projeto Supabase:** o "servidor" da loja. Cada loja tem um, e ele tem um código de 20 letras no
  endereço (o **ref**). Neste texto só aparece o começo do ref, como `cafkrm…` (IKCOUS) e `gnjsru…`
  (Savy).
- **Banco de dados (ou só "banco"):** onde ficam os pedidos, os produtos e os clientes.
- **Restaurar:** trocar o banco de agora por uma cópia de antes. É o que o Supabase chama de
  "restore".
- **Backup:** a cópia do banco que o Supabase guarda sozinho (diária) ou que o PC do dono guarda no
  cofre das lojas.
- **PITR (Point-in-Time Recovery):** um serviço extra do Supabase que deixa escolher a **hora exata**
  para a qual voltar, em vez de só o backup do dia. Só existe se estiver ligado no projeto.
- **Migration:** um "pedaço de instruções" que atualiza a forma do banco. O banco guarda a lista das que
  já recebeu (o **ledger**).
- **Edge Function (ou só "function"):** programa que roda no Supabase (cobrar, receber aviso do
  Mercado Pago, mandar e-mail).
- **Secret (segredo):** um valor guardado no servidor, nunca mostrado (as chaves de cobrança, por
  exemplo).
- **Vault:** o "cofre" dentro do próprio banco, onde ficam alguns segredos que o banco precisa ler.
- **pg_cron:** o "despertador" do banco: tarefas que ele roda sozinho de tempos em tempos (por
  exemplo, a cada 10 minutos conferir pagamentos).
- **Storage:** onde ficam as **fotos** (produtos, banners, fotos de devolução).
- **Webhook:** o aviso que o Mercado Pago manda ao servidor da loja quando um pagamento muda.
- **Porteiro:** a camada que atende o endereço da loja e diz "esta é a loja X, o banco dela é Y".

## Qual caminho é o seu

| # | Você quer… | Caminho | O que muda de endereço | O que apaga |
|---|---|---|---|---|
| 1 | **Desfazer um estrago**: voltar o banco da loja para como estava ontem (ou a uma hora exata) | [Caminho 1 — voltar o banco no tempo, no mesmo projeto](#caminho-1--voltar-o-banco-no-tempo-no-mesmo-projeto) | nada: o projeto é o mesmo, as chaves e as functions continuam | **tudo o que entrou depois do ponto escolhido** |
| 2 | **Mudar a loja de projeto**: o projeto está inutilizável, ou você quer clonar a loja em outro | [Caminho 2 — levar a loja para um projeto Supabase novo](#caminho-2--levar-a-loja-para-um-projeto-supabase-novo) | **tudo**: ref novo, chaves novas, functions e segredos novos | nada no projeto antigo (ele fica como está) |
| 3 | **Só mudar a loja de organização** (por exemplo, o plano da Savy) | [Caminho 3 — mudar de organização (transferência)](#caminho-3--mudar-de-organização-transferência-não-é-restauração) | nada | nada |

**Atenção:** o Caminho 3 **não é restauração**. Não copia banco nenhum. Se o que você quer é só mudar
de organização, **não faça o Caminho 2**: é muito mais trabalho e muito mais risco.

## Quando NÃO restaurar

Restaurar é a ferramenta mais pesada que existe aqui. **Não restaure se:**

- **O estrago é um registro só** (um pedido apagado, um produto com preço errado, um cupom). Existe o
  [livro de registro](desfazer-pelo-livro-de-registro.md), que guarda a versão antiga por 90 dias e
  devolve a linha sem tocar no resto. Peça ao programador.
- **A loja só está "pausada"** (plano grátis do Supabase, sem uso por 7 dias). Isso se resolve
  acordando o projeto, não restaurando: ver [estado de vida da loja](estado-de-vida-da-loja.md) e
  `scripts/frota/acordar-projeto.mjs`.
- **Você quer só testar o roteiro.** Nunca numa loja real. Use um projeto descartável.
- **O problema é uma migration ruim ou uma function ruim.** Há `rollback-manual-<número>.sql` ao
  lado de cada migration e a function se republica. Restaurar apagaria pedidos para consertar uma
  linha de código.
- **Você ainda não fez o rascunho dos pagamentos do período.** São **duas coisas, uma agora e outra
  depois**: **agora (antes de restaurar)** você faz o **rascunho**, isto é, anota o que foi pago **e o que foi
  devolvido ou contestado** no Mercado Pago desde o ponto do backup, enquanto o banco de agora ainda existe; **depois de restaurar
  (e antes de reabrir)** vem a **conferência**, que cruza o rascunho com o banco restaurado e é o passo
  12 da [ordem inteira](#a-ordem-inteira-de-uma-vez). As duas usam a mesma
  [lista dos pagamentos do período](#a-lista-dos-pagamentos-do-período--a-peça-mais-importante); o
  rascunho não substitui a conferência.
- **É sexta-feira ou semana de promoção.** A casa já escolhe hora calma e nunca sexta para mexer em
  banco de loja ([a caderneta muda de banco](caderneta-muda-de-banco.md)), e a conferência dos
  pagamentos precisa de um dia de calma.

## O que NUNCA fazer

1. **Nunca `supabase db push`.** O esquema do banco de uma loja **não se reproduz a partir das
   migrations do repositório** (a base e as históricas colidem num banco zerado: `AGENTS.md:255-257`).
   Migration se aplica pelo portão da casa, uma por vez
   ([produção — fonte única](producao-unica-fonte.md)).
2. **Nunca restaurar por cima de uma loja real sem antes ter uma cópia do banco de agora.** A
   restauração substitui o banco; sem cópia não há como voltar atrás nem como descobrir o que se
   perdeu ([documentação do Supabase](#fontes-consultadas)).
3. **Nunca pausar nem apagar o projeto antigo** até a loja nova estar medida e confirmada. Apagar
   projeto é decisão do dono, depois de dias de loja nova funcionando.
4. **Nunca deixar duas lojas vendendo ao mesmo tempo para o mesmo endereço.** No Caminho 2, o
   projeto antigo e o novo têm os mesmos pedidos (o novo é cópia do antigo) e o mesmo "despertador"
   rodando. Um pedido feito no antigo depois da cópia **some** quando a loja passar a ler o novo.
5. **Nunca colar chave, token ou senha em conversa, print ou arquivo.** Isto inclui o que o Supabase
   mostra nas telas de secrets. Quem digita é você, direto na tela do serviço.
6. **Nunca recriar um pedido à mão no banco** para "arrumar" um pagamento sem pedido, e **nunca
   devolver dinheiro sem decisão do dono.** O próprio código diz que devolver é decisão de produto
   (`supabase/functions/webhook-mercadopago/index.ts:2041-2043`).
7. **Nunca reabrir a loja antes de conferir os pagamentos do período** (seção própria, abaixo).
8. **Nunca rodar o instalador de banco de loja nova** (`nova-loja.mjs banco`) numa loja que já vende:
   ele recusa loja já instalada, e ele não trata dado, venda nem chave.

## O que cada caminho leva e o que deixa para trás

Fonte: documentação oficial do Supabase ("Restore to a new project", "Backups", "Restore Dashboard
backup" e "Changes after a project transfer"), consultada em 02/12/2026 (URLs no
[fim do texto](#fontes-consultadas)).

| Coisa | Caminho 1 (mesmo projeto) | Caminho 2 (projeto novo) | Caminho 3 (transferência) |
|---|---|---|---|
| Tabelas, pedidos, clientes, ledger | voltam ao ponto escolhido | copiados | **não mexe** |
| Contas de login dos clientes (Auth: usuários) | voltam ao ponto escolhido | copiadas | não mexe |
| **Ajustes do Auth** (endereços de login, e-mail, ganchos) | continuam | **não copiados** | não mexe |
| **Fotos (Storage)** | **não voltam**: só os registros; o que foi apagado depois do backup não reaparece | **só os registros; os arquivos não vêm** | não mexe |
| **Edge Functions** | continuam | **não copiadas** | não mexe |
| **Secrets das functions** (inclui a chave de cifra) | continuam | **não copiados** (e o valor nunca sai do projeto antigo) | não mexe |
| **Vault** (segredos dentro do banco) | voltam ao ponto escolhido | vêm **legíveis** (a chave-raiz vem junto) | não mexe |
| **pg_cron** (o despertador) | volta ao ponto escolhido | vem **e começa a rodar na hora** | não mexe |
| Endereço, chaves de API, ref | os mesmos | **todos novos** | os mesmos |
| Fora do ar durante a operação | **sim** (o projeto fica inacessível) | não (o antigo continua no ar) | só se o tamanho da máquina mudar |

**Duas ressalvas da documentação do Supabase:**

- **pg_cron no projeto novo:** a documentação oficial diz que as tarefas "começam a rodar assim que a
  restauração termina" e que **não há como excluí-las nem pausá-las antes**. Um texto de comunidade
  no site do Supabase diz o contrário (que viriam inativas). **Trate como rodando**: é o lado seguro
  para planejar.
- **Restauração manual (cópia lógica, pelo CLI ou por arquivo):** não leva a chave-raiz do Vault, e os
  segredos do Vault ficam **ilegíveis** no projeto novo. O cofre das lojas do PC do dono
  (`COFRE-DAS-LOJAS.md`, no repositório do app de gestão) é desse tipo: ver o passo do Vault no
  Caminho 2.

## O que vem do código e muda o seu plano (lido, não visto em loja real)

Cada item abaixo é uma armadilha que o Supabase **não avisa**, porque ela é do nosso app.

### A. Pagamento aprovado cujo pedido sumiu do banco restaurado

- Quando o Mercado Pago avisa um pagamento aprovado e **não existe pedido** no banco, o servidor
  grava o erro "pagamento APROVADO SEM pedido correspondente", manda **um** aviso ao administrador
  ("Pagamento aprovado sem pedido") e responde 200 ao Mercado Pago. **200 quer dizer "recebi, não
  reenvie"**: ninguém tenta de novo (`supabase/functions/webhook-mercadopago/index.ts:2035-2062`; o
  comentário de 02/12/2026 cita "banco restaurado de um backup" como exatamente este caso).
- **Esse aviso é uma notificação push ao administrador** (`avisarAdminUmaVez`, mesmo arquivo,
  `:2051-2060`) e **depende do par VAPID** (item D). Num projeto novo sem o par refeito, o aviso
  **fica mudo**, justamente no período em que ele é mais provável. Por isso o VAPID **não** é "para
  depois" (Passo 2.10).
- Esse aviso só nasce quando chega uma notificação **nova** do Mercado Pago. Pagamento aprovado
  **antes** da restauração e cuja notificação já foi entregue e respondida **não gera aviso nenhum**.
- A conferência automática de 10 em 10 minutos **só olha pedidos que existem no banco**
  (`supabase/functions/reconciliar-pagamentos/index.ts:866`, que chama `pagamentos_a_reconciliar()`,
  hoje definida em `supabase/migrations/20261349000000_o_pedido_entregue_antes_da_confirmacao_entra_na_reconciliacao.sql:99-141`).
  Mesmo para pedido que existe, ela só alcança pedidos cujo vencimento foi há no máximo 24 horas (PIX)
  ou 14 dias (cartão): um PIX cujo pedido venceu há mais de um dia **não é achado** por ela.
- **Não há, no código, nenhuma consulta de pagamentos por período.** A única busca no Mercado Pago é
  **por pedido**: `buscarOrdersDoPedido` (`supabase/functions/_shared/mercadopago.ts:1699-1830`) procura
  as "orders" de **um** pedido, pelo `external_reference`, dentro de uma janela `begin_date` a
  `end_date`; a criação do PIX grava o mesmo `external_reference` (`:183-184`). Nenhuma varre "todos os
  pagamentos entre T0 e T1".

**O contrário também acontece: dinheiro que SAIU na lacuna.**

- Todo estorno que a loja faz (botão do painel, cancelamento de pedido pago antes do envio) nasce numa
  linha da tabela `order_refunds` e a function `estornar-pagamento` a lê
  (`supabase/functions/estornar-pagamento/index.ts:241-246`), a marca "em processamento" antes de falar
  com o Mercado Pago (`:371-377`) e grava o resultado até ele confirmar (por exemplo `:524-530`); a
  tabela: `supabase/migrations/2026110000000_o_estorno_nasce_no_ledger.sql:53-70`). Estorno feito **fora do app**
  (direto no painel do Mercado Pago) entra pela function `webhook-mercadopago`, na mesma tabela
  (`registrar_estorno_externo_do_mp`: `supabase/functions/webhook-mercadopago/index.ts:841`), e a
  contestação do cartão entra por `registrar_contestacao_no_ledger`
  (`supabase/functions/_shared/contestacao.ts:381`), também no ledger.
- **O banco restaurado não tem a linha de um estorno feito depois do backup**, e o Mercado Pago **não
  reenvia** o aviso: o código só pede reenvio quando dá erro (`supabase/functions/webhook-mercadopago/index.ts:851`),
  e a resposta ao aviso do estorno já foi dada antes da restauração *(inferência da leitura; não visto
  em loja real)*. O dinheiro já voltou ao cliente, mas o pedido restaurado aparece como pago e sem estorno.
- **O pedido também pode ter mudado de estado**: enviado, entregue ou cancelado depois do backup volta
  como estava no backup (por exemplo, "em preparo"). Resultado possível: **estorno em dobro** (a lojista
  devolve de novo a mesma compra) ou **mercadoria enviada de graça** (o pedido já estornado volta como
  "pago, em preparo" e alguém o despacha).
- **A conferência automática (de 10 em 10 minutos) tem duas partes, e nenhuma enxerga o estorno
  perdido.** A dos **pagamentos** só olha pedidos aguardando pagamento (`pagamentos_a_reconciliar()`,
  acima). A segunda processa a **fila de estornos pendentes**: lê `order_refunds` em `solicitado` ou
  `em_processamento`, exceto as linhas `solicitado_por = 'sistema'` (estorno já feito fora do app) e as
  mexidas há menos de 2 minutos, e **tenta concluir sozinha**
  (`supabase/functions/reconciliar-pagamentos/index.ts:1593-1630`). Efeito no **Caminho 1**: um pedido de
  estorno que estava **pendente no backup** e foi **concluído na lacuna** volta como pendente, e a rotina
  **tenta de novo sozinha**, assim que a loja volta. Há **duas proteções**, lidas no código (não vistas
  rodando), e **nenhuma cobre todos os casos**:
  - (1) a chave de idempotência enviada ao Mercado Pago é o próprio `order_refunds.id`
    (`supabase/functions/_shared/estorno.ts:540`), então repetir o pedido com a mesma chave não paga duas
    vezes; **mas essa chave só vale 24 horas no Mercado Pago** (o código não diz de quando contam essas
    24 h; confirme na tela do Mercado Pago antes de depender delas; `_shared/estorno.ts:2007-2009`).
  - (2) a rotina lê da order os reembolsos que o Mercado Pago já fez e não pede o que já saiu
    (`reconciliar-pagamentos/index.ts:1665-1673`; no executor, `_shared/estorno.ts:2144-2180`).
    **Ela só roda para pagamento com número no formato "order"**: o código a põe dentro de
    `if (!idEhClassico(...))`, e `idEhClassico` quer dizer "só dígitos"
    (`supabase/functions/_shared/mercadopago.ts:116-118`). Vale para pagamentos feitos pela Orders API
    (todo PIX e cartão desde 26/09/2026, segundo a coordenação do projeto; **a data eu não verifiquei**).
    **Num pagamento antigo, de número só com dígitos, a proteção (2) não existe.**
  - A conferência que o código faz antes de **reenviar** (`_shared/estorno.ts:1998-2010`, chamada em
    `:2132`) só vale para linha que **já teve envio**: carimbo de POST autorizado, id do Mercado Pago ou
    `tentativas > 1` (`:191-197` e `:215-217`). Uma linha que **nunca tinha sido enviada** no backup **não
    é conferida** antes do primeiro envio.
  - **O cenário que escapa** *(lido, não visto)*: pagamento **antigo** (número só com dígitos), devolução
    **parcial** em `solicitado` no backup (sem carimbo, `tentativas` 0), **concluída na lacuna** e enviada há
    **pelo menos 24 horas** (a chave só vale 24 horas, e o código não diz de quando elas contam: na dúvida,
    trate como vencida). Depois de restaurar, a rotina marca `tentativas = 1`, a linha "nunca teve envio", nada é
    conferido e o pedido de devolução pode sair com uma chave que o Mercado Pago já esqueceu: **devolução em
    dobro**. Alcance estreito, mas é dinheiro.
  - **A autorização antes do envio também não segura esse caso.** A função `autorizar_post_do_estorno`
    (versão vigente: `supabase/migrations/20261241000000_o_reembolso_em_duvida_prende_o_saldo.sql:711-799`)
    calcula o saldo só com o banco restaurado, `total − valor_estornado − outras linhas em voo` (`:772`), e
    **não pergunta ao Mercado Pago**. Como o `valor_estornado` restaurado não conhece a devolução feita na
    lacuna, ela **aprova** (conclusão tirada de ler o SQL; **não rodei**).
  - Por isso o Passo 1.4 manda **cruzar as linhas pendentes do banco restaurado com as saídas do Mercado
    Pago antes de confiar na rotina**. Nada disso repõe um estorno que **nasceu depois do backup**: a
    linha nem existe no banco restaurado, e a rotina não a conhece.

**Conclusão:** depois de restaurar, **o passo de conferir o painel do Mercado Pago é obrigatório e
manual, nos dois sentidos (o que entrou e o que saiu).** Ele está em [A lista dos pagamentos do período](#a-lista-dos-pagamentos-do-período--a-peça-mais-importante).

### B. As chaves do Mercado Pago deixam de abrir (a loja para de cobrar)

- As chaves do Mercado Pago da lojista ficam no banco, **cifradas** com uma chave que mora num
  secret das functions chamado `MP_CHAVES_ENCRYPTION_KEY`
  (`supabase/functions/_shared/credenciais-mp.ts:118-135`). O Gmail da loja usa a **mesma** chave
  (`supabase/functions/_shared/email-da-loja.ts:39-53`).
- Chave de cifra diferente da que cifrou = o servidor responde `token_ilegivel` e **fecha**: não
  cobra (`supabase/functions/_shared/credenciais-mp.ts:285-297`). É o lado seguro de errar.
- O script de segredos, num projeto que não tem o secret, **gera um novo**
  (`scripts/frota/segredos-da-loja.mjs:6-8` e `:381-382`). A chave **antiga** só existe dentro do projeto
  velho: a API do Supabase devolve só uma impressão do valor, e o script a descarta
  (`scripts/frota/segredos-da-loja.mjs:20-23`).
- O backup do cofre do PC **não guarda essa chave**: ele guarda só o acesso de cada loja (autorização
  do Supabase) e a senha do banco (`scripts/frota/backup-do-cofre.mjs:8-14`).

- A **assinatura secreta dos avisos** (o que a tela chama de "Senha dos avisos (Chave de
  notificações)") fica cifrada com a **mesma** chave, em campos próprios. Com ela ilegível, a cobrança
  continua abrindo, mas o webhook responde **erro 500 antes de checar a assinatura** e o pagamento nunca
  é confirmado por ele (`supabase/functions/webhook-mercadopago/index.ts:71-77`;
  `supabase/functions/_shared/credenciais-mp.ts:299-316`). Colar só a chave nova e deixar a senha dos
  avisos "como está" **não conserta**: a tela mantém a salva quando o campo fica vazio
  (`src/components/admin/settings/MercadoPagoSection.tsx:585-592`), e a salva é a ilegível.

**Conclusão:** num projeto **novo**, a lojista **tem de digitar de novo** a chave do Mercado Pago, **a
assinatura secreta dos avisos** e a senha de app do Gmail. **Não existe atalho.** No mesmo projeto (Caminho 1), o secret continua e o
banco restaurado abre normalmente, **desde que o cadastro tenha sido feito antes do backup**.

### C. O aviso de e-mail pode ficar sem remetente

Sem Gmail legível e sem `SMTP_USER`/`SMTP_PASSWORD` nos secrets da loja, o código de login por e-mail
**não é gerado** e o comprovante não reserva o aviso (`docs/runbooks/email-da-loja-no-painel.md:20-30`;
por esse roteiro, a reserva dos secrets de servidor é da IKCOUS). Por isso o recadastro do Gmail também vale para
liberar o login por e-mail dos clientes.

### D. As notificações no celular (push) perdem a "chave de assinatura"

- O par de chaves das notificações (VAPID) tem a parte **pública** no banco (`store_config`) e a
  parte **privada** nos secrets das functions. Restaurando o banco num projeto novo, a pública volta,
  a privada **não**. O script de segredos recusa mexer, chamando de "estado incoerente"
  (`scripts/frota/segredos-da-loja.mjs:411-437`).
- A privada antiga não pode ser lida do projeto velho (item B). Gerar um par **novo** faz as
  inscrições que os clientes já têm deixarem de valer: pelo padrão de notificação do navegador, a
  inscrição é amarrada à chave pública com que nasceu (o app inscreve com a chave da loja:
  `src/hooks/usePushNotifications.ts:784`). **Não verificado em aparelho real.** O cliente precisa abrir
  o app e ligar as notificações de novo.

### E. A conferência de pagamentos do banco aponta para o projeto antigo

- O "despertador" que confere pagamentos de 10 em 10 minutos lê dois valores do **Vault**: a
  `reconciliacao_url` (qual function chamar) e a `reconciliacao_secret` (senha da chamada)
  (`supabase/migrations/20260808000100_reconciliacao.sql:92-107`, URL nas linhas 97-98).
- Com o Vault legível no projeto novo (caminho oficial "Restore to a new project"), a URL **continua
  apontando para o projeto antigo**. Os pedidos do projeto novo **nunca são conferidos**. Como a
  senha copiada é a mesma que a function do projeto antigo conhece, o antigo provavelmente aceita a
  chamada e confere o banco **dele** (inferência da leitura, não vista). Sem erro visível.
- O script de segredos **não conserta** isso: se o Vault já tem o nome, ele recusa
  (`B1_JA_EXISTE`, `scripts/frota/segredos-da-loja.mjs:165-166`); e se o Vault tem a senha mas as
  functions não, ele diz "estado incoerente" e **não grava o par**
  (`scripts/frota/segredos-da-loja.mjs:384-405`; a URL já existente é mantida, `:407`). O conserto é
  decisão do programador, no Vault do projeto novo.
- Efeito prático: **sem a conferência, um PIX cujo aviso se perdeu nunca vira pedido pago.**
- **E o conserto tem um efeito colateral, que é do Caminho 2.** Enquanto a `reconciliacao_url` ainda
  aponta para o projeto **antigo**, o "despertador" do projeto novo só chama a function do antigo (sem
  dano). Depois que o programador aponta a URL para o projeto novo **e** a chave do Mercado Pago nova
  passa a abrir (Passo 11), o projeto novo passa a conferir de verdade. Os pedidos que estão
  "aguardando" **na cópia** mas que o projeto **antigo** já confirmou depois de T0 serão achados pagos
  no Mercado Pago e confirmados também no novo, e os avisos saem de novo: push à lojista e comprovante
  por e-mail à cliente (`supabase/functions/reconciliar-pagamentos/index.ts:30-52`, que usa o mesmo
  módulo de efeitos do webhook). A trava contra e-mail em dobro vale **dentro de um mesmo banco**; na
  cópia, a marca de "e-mail já enviado" desses pedidos está vazia. Efeito: **cliente e lojista podem
  receber aviso duplicado**. Não verificado em loja real. Avise a lojista, e o programador olha a lista
  dos pedidos "aguardando" na cópia **antes** de ligar a chave nova.
- **O aviso duplicado vale TAMBÉM no Caminho 1** (não só no 2). No mesmo projeto a chave do Mercado Pago
  **continua abrindo**, e o "despertador" volta junto com o banco restaurado: a conferência de 10 em 10
  minutos roda **assim que a loja volta**, sem esperar passo nenhum. Um pedido que estava "aguardando" no
  backup, foi pago e avisado **na lacuna** (entre T0 e T1) e voltou "aguardando" será achado pago e
  confirmado de novo, com push à lojista e comprovante por e-mail à cliente de novo: a marca de "e-mail
  já enviado" também voltou **vazia** para esses pedidos. Não verificado em loja real. Aqui **dá para
  segurar** a conferência: o "despertador" mora no banco e volta com ele, mas a function só trabalha se
  receber o segredo `RECONCILIACAO_SECRET`, que mora **fora** do banco (ver o
  [Passo 1.2-A](#passo-12-a--segurar-a-conferência-programador)). Segurada, ela não roda sozinha. **Ao
  contrário do Caminho 2, aqui o programador não compara a lista dos pedidos "aguardando" antes de
  religá-la:** o Passo 1.4 só lista as linhas de `order_refunds` (estornos pendentes). O efeito
  disso é aviso repetido: push à lojista e comprovante por e-mail à cliente. A lojista já foi avisada para esperar: avise a lojista
  **antes** de restaurar (Passo 0.1) que pode chegar aviso repetido de venda que ela já conhece; e o
  programador, depois de religar, lê o registro da function `reconciliar-pagamentos` (só leitura) para
  saber quais pedidos ela confirmou de novo.

### F. Backup anterior a 02/12/2026 deixa a "válvula de nível" cega

- A válvula de nível pergunta ao banco da loja "até que migration você chegou?" pela função
  `public.nivel_do_banco()` (`src/hospedagem/porteiro.ts:1054-1087`; a função nasceu na migration
  `supabase/migrations/20261694000000_o_banco_diz_o_seu_nivel.sql`).
- Um banco restaurado de **antes** dessa migration **não tem a função**. A resposta do banco é um erro
  (a própria migration o chama de PGRST202/404, que o porteiro ignora:
  `supabase/migrations/20261694000000_o_banco_diz_o_seu_nivel.sql:61`); o porteiro lê isso como "não sei"
  (`src/hospedagem/porteiro.ts:1079`) e **serve a loja como se nada
  estivesse errado**: a válvula fica ligada e **não protege nada, sem avisar**
  (`src/hospedagem/porteiro.ts:995-1005`).
- O ledger também volta ao ponto do backup, então ele mostra quais migrations **faltam**. Reaplique as
  que faltam pelo portão da casa e confira a função **antes de reabrir** (ver
  [a válvula de nível e o app instalado](valvula-de-nivel-e-o-app-instalado.md), Passos 0 e 1, que
  mostram a consulta de conferência).

### G. O endereço de avisos do Mercado Pago aponta para o projeto antigo

O endereço de avisos (webhook) que a lojista cadastra no painel do Mercado Pago é montado com o
endereço do projeto: `<endereço do projeto>/functions/v1/webhook-mercadopago`
(`src/components/admin/settings/mercado-pago-conteudo.ts:131-142`). A criação de pagamento **não**
manda esse endereço junto (`supabase/functions/_shared/mercadopago.ts:185-187` só o inclui se alguém o
passar, e não achei quem passe; a mesma observação está no comentário de
`mercado-pago-conteudo.ts:124-130`). Num projeto novo, **o Mercado Pago continua avisando o projeto
antigo** até a lojista trocar o endereço no painel do Mercado Pago.

### H. O app de gestão guarda o ref da loja

O app de gestão (Cloudflare, banco D1) cadastra cada loja com o **endereço do projeto** e a chave
pública (`ARQUITETURA.md:51-52` e `:192`, no repositório do app de gestão, só lido). A chave de envio
do cartão "Sua assinatura" é amarrada a esse endereço. **Trocar o endereço = outra loja**: gera chave
nova, volta ao envio simulado e a loja fica "aguardando sua aprovação" de novo
(`ARQUITETURA.md:55` e `:192`). O hash da chave nova tem de ser instalado no banco da loja pelo fluxo
`instalar-chave-da-loja` deste repositório (`.github/workflows/instalar-chave-da-loja.yml`).

**E o cadastro da frota deste repositório:** o ref também mora em `scripts/frota/lojas.json` (campo
`ref`, descrito em `scripts/frota/lojas.json:2`), em `scripts/frota/canais-de-backend.json` e na
caderneta do porteiro (`public.frota_lojas`: `project_ref`, `supabase_url`, `publishable_key`,
`supabase/migrations/20261141000000_caderneta_da_frota.sql:203-214`).

**O que isso muda na ordem (vale para o Caminho 2):** os workflows que o programador usa no projeto
novo (aplicar migrations, conferir o banco, publicar functions, instalar a chave de envio) **só aceitam
como alvo um nome que seja chave de `lojas` em `scripts/frota/lojas.json`**; nome desconhecido é
recusado ("loja desconhecida") antes de qualquer segredo ser lido (`scripts/frota/lojas.json:2`;
`.github/workflows/aplicar-migrations.yml`, passo "Confere a loja no cadastro"). Logo **o ref novo tem
de entrar no cadastro antes** de qualquer passo que use esses workflows: é o
[Passo 2.3](#passo-23--cadastrar-o-ref-novo-na-frota-antes-de-qualquer-workflow-no-projeto-novo).
E o **endereço da loja** só passa a apontar para o projeto novo na **virada**
([Passo 10](#passo-10--o-endereço-da-loja-a-virada-só-no-caminho-2)), que vem **antes** de a lojista
cadastrar a chave do Mercado Pago ([Passo 11](#passo-11--recadastrar-as-chaves-do-mercado-pago-e-do-gmail)):
a tela de chaves e o endereço de avisos que ela mostra são os do projeto a que a loja está apontando
(`src/components/admin/settings/mercado-pago-conteudo.ts:131-142`, `lerSupabaseUrl`); antes da virada, a
chave iria para o projeto **antigo**, o "Testar conexão" ficaria verde e o projeto novo continuaria com
a chave ilegível.

**E o código do app também guarda o ref da Savy:** `src/lib/imageUrl.ts:39-41` lista os projetos que
transformam foto (`ORIGENS_QUE_TRANSFORMAM`) com o ref da Savy **escrito no código**. Um ref novo não
está nessa lista: mudar isso exige **editar o arquivo e publicar uma release**.

## A lista dos pagamentos do período — a peça mais importante

**Para que serve:** descobrir, entre a hora do backup e a hora da restauração, (1) quem **pagou no
Mercado Pago** e **não tem pedido** no banco restaurado, e (2) quem **teve o dinheiro devolvido ou
contestado** (estorno, contestação) ou **teve o pedido mudado** (enviado, cancelado) e voltou do backup
como se nada tivesse acontecido. O primeiro é dinheiro que **entrou**; o segundo, dinheiro que **saiu**:
os dois têm de ser conferidos.

**Duas horas a anotar, antes de começar:**

- **T0** = a hora do backup (ou do ponto escolhido) que você vai usar.
- **T1** = onde a lacuna termina. **No Caminho 1:** a hora em que a restauração terminar e a loja
  voltar. **No Caminho 2:** é **mais tarde** que a virada: a lacuna vai **até o último PIX do projeto
  ANTIGO que ainda pode ser pago**, isto é, o maior vencimento (`expires_at`) entre os pedidos
  "aguardando" do projeto antigo na hora da virada (o programador lê). O projeto antigo continua vivo,
  com a própria chave do Mercado Pago, e **segue confirmando** os pagamentos desses pedidos até o
  endereço de avisos passar para o novo (Passo 11). Cartão em análise pode pagar bem depois (a
  conferência do código alcança até 14 dias: `supabase/migrations/20261349000000_o_pedido_entregue_antes_da_confirmacao_entra_na_reconciliacao.sql:99-141`):
  o programador acompanha esses à parte, e o projeto antigo **não se apaga** enquanto houver um.
  **Por que isto importa:** um pedido que só existe no projeto antigo (criado depois de T0) e é pago
  depois de o endereço de avisos apontar para o novo chega ao projeto novo como "pagamento aprovado
  **sem pedido**" (item A).

A "lacuna" é tudo que aconteceu entre T0 e T1. **O ideal é ainda ter o banco de agora** (a cópia do
Passo 0.3, ou o projeto antigo do Caminho 2): é ele que tem a lista dos pedidos da lacuna.

**A lista da conferência é feita uma vez, depois de T1 estar definido e antes de reabrir a loja.** O
que se anota antes de restaurar é só rascunho (ver [Quando NÃO restaurar](#quando-não-restaurar)); ele
não vale como conferência.

### Parte 1 — o que VOCÊ faz (no painel do Mercado Pago, no Chrome)

São **duas listas**, do mesmo período: **(A) o dinheiro que ENTROU** (passos 3 a 6) e **(B) o dinheiro que
SAIU** (passo 7). **As duas são obrigatórias.** Só a (A) deixa passar o estorno feito na lacuna (item A),
e o resultado é pagar duas vezes a mesma devolução.

1. **Abra o painel do Mercado Pago da lojista**, na conta da loja (quem entra é a lojista ou você,
   com a senha dela, na sua tela; nunca na conversa).
   - Vai aparecer: o painel da conta. *(Nome exato das telas **não visto**: o Mercado Pago muda isso
     com frequência.)*
2. **Procure a lista de pagamentos recebidos** (algo como "Atividade" ou "Cobranças/Pagamentos").
3. **Filtre pela data**, de **T0** até **T1** (acrescente uma folga de 1 hora para cada lado), e
   deixe só os **aprovados**.
4. **Para cada pagamento aprovado**, anote: **data e hora, valor, e a "referência externa"** (o
   identificador do pedido, se a tela mostrar), e o **status**. **Só isso.** Nome, e-mail, CPF, telefone e
   endereço do pagador **não entram na sua lista**.
   - Vai aparecer: uma lista. A referência externa é o **código longo do pedido** (o `external_reference`
     que o app manda ao Mercado Pago: `supabase/functions/_shared/mercadopago.ts:184`).
   - O **número que a lojista vê no painel** (por exemplo `#A1B2C3`) é o **fim** desse código: `#` mais
     os **6 últimos caracteres** do código do pedido, em maiúsculas
     (`supabase/functions/_shared/pedido.ts:26-27` e `src/lib/numero-do-pedido.ts:13`).
5. **Compare com os pedidos da loja:** no painel da loja, abra **Pedidos** e procure cada número.
   - **Deu certo se:** todo pagamento aprovado da lista tem um pedido **pago** na loja.
   - **Pagamento aprovado sem pedido** = problema. Anote e vá para a [Parte 2](#parte-2--o-que-o-programador-faz-sql-só-leitura).
6. **Anote também** os pedidos que **existem** na loja, mas estão como "aguardando pagamento" **ou
   "expirado"**, e o Mercado Pago diz **aprovado**. A conferência automática só alcança 24 horas atrás
   (PIX): lacuna maior que isso **não se resolve sozinha**.
7. **Agora o que SAIU.** Ainda no painel do Mercado Pago, **tire o filtro "aprovados"** e procure os
   pagamentos **devolvidos ou estornados** (total ou parcial) e as **contestações** (o cliente reclamou ao
   banco ou ao cartão: "chargeback") **com data entre T0 e T1** (mesma folga de 1 hora). Anote, de cada
   um: **data e hora da devolução ou da contestação, valor, a referência externa** (ou o `#XXXXXX`) e o
   **status** que a tela mostrar (devolvido, em contestação, perdida, ganha…).
   - **Por que:** um estorno feito entre T0 e T1 foi gravado no banco de **agora**, e o banco restaurado
     **não tem essa linha** (item A). Sem esta lista, o pedido restaurado parece pago e sem devolução, e a
     lojista pode devolver de novo a mesma compra.
   - Vai aparecer: uma lista, possivelmente vazia. *(Se o painel tem uma tela só para "devoluções" ou
     "contestações", ou se mistura tudo na mesma lista com um filtro de status: **não visto**. Se não achar
     onde, **não suponha que não houve**: mande um print ao programador.)*
   - **Deu certo se:** você tem a lista de saídas do período, **mesmo que ela esteja vazia, com a
     frase escrita ao lado** ("Mercado Pago: nenhuma devolução nem contestação entre T0 e T1").
   - **Não devolva de novo** nada que apareça nesta lista, e não mande o item para ninguém enviar: ele
     vai para o **grupo 4** da Parte 2.
   - **Esta lista tem um segundo uso:** no Caminho 1, o programador a cruza (data, valor, referência;
     **sem nome, e-mail nem CPF**) com os pedidos de devolução que ficaram **pendentes** no banco
     restaurado, para que a rotina automática não os envie de novo
     ([Passo 1.4](#passo-14--religar-a-manutenção-programador)). Por isso a **referência** de cada saída
     importa: sem ela o cruzamento fica só por valor e horário.

**Se aparecer diferente:**

| O que apareceu | O que fazer |
|---|---|
| A lista do Mercado Pago não mostra a "referência externa" | Compare pelo **valor e pelo horário**. Se precisar do nome ou do e-mail do pagador para ter certeza, **quem compara é a lojista ou você, na tela da loja e na do Mercado Pago**. Esse dado **não vai para o programador nem para a conversa**. Não chute: pagamento de mesmo valor é comum. |
| Aparecem pagamentos de **outra** loja ou de teste | Pare: a conta do Mercado Pago pode ser a errada. Mande um print. |
| Há muitos pagamentos (mais de umas dezenas) | Não faça sozinho. **Pendência: este repositório não tem ferramenta para listar pagamentos por período**, e uma consulta pela API do Mercado Pago exigiria a **chave da lojista**, que este roteiro proíbe circular. Quem faz: **a lojista, na tela dela**, exporta a lista do painel do Mercado Pago, se a tela tiver essa opção *(não visto)*, e **antes de entregar ao programador apaga as colunas de nome, e-mail, CPF, telefone e endereço**, deixando **só data, hora, valor, referência e status**. Se a tela não deixa escolher as colunas, ela copia só essas cinco para uma planilha à mão. Sem a exportação, o programador divide o período e confere em blocos pequenos com ela. Qualquer consulta pela API é decisão do dono e roda na sessão da própria lojista. |
| Um pagamento aprovado **não tem pedido** | Não crie pedido à mão e **não devolva o dinheiro** sem decidir: o dono decide se devolve ou refaz o pedido com o cliente (D18). |
| Aparece uma **devolução, estorno ou contestação** no período (passo 7) | Anote e entregue ao programador **sem nenhum dado de cliente** (só data, hora, valor, referência e status). Vai ao **grupo 4** da Parte 2. **Não envie** o pedido e **não devolva de novo**: o dono decide. |

### Parte 2 — o que o PROGRAMADOR faz (SQL, só leitura)

**PEÇA AO PROGRAMADOR:** "no **banco de agora** (a cópia do Passo 0.3 ou o projeto antigo), **só leitura**,
as três listas abaixo, para comparar com o banco restaurado". Ele roda consultas de **leitura** (`SELECT`,
nunca `UPDATE`, `DELETE` nem `INSERT`) no **SQL Editor** do Supabase do banco que **ainda tem a
lacuna**, e devolve **só** o número do pedido, o valor, a data e o estado. **Dado de cliente** (nome,
e-mail, endereço) **não** vai para a conversa. **Este roteiro não traz o SQL pronto, de propósito**
(não foi rodado em banco real); traz **o que listar**, com as tabelas e colunas **lidas nas migrations**
do repositório (`arquivo:linha`). Montar a consulta é do programador.

**Lista 1: o que ENTROU.** Tabela `marketplace_orders` (`id`, `created_at`, `total`:
`supabase/migrations/20260806000000_baseline_do_schema_vivo.sql:3957-3980`; `payment_status`,
`expires_at`, `gateway_payment_id`: `supabase/migrations/20260807000000_reserva_com_expiracao.sql:8-10`;
`paid_at`: `supabase/migrations/20260808000000_confirmar_pagamento.sql:8`). Os pedidos com `created_at`
**ou** `paid_at` entre T0 e T1.

**Lista 2: o que SAIU** (todas com data entre T0 e T1):

- `order_refunds` (`id`, `order_id`, `amount`, `status`, `solicitado_por`, `mp_status`, `created_at`,
  `updated_at`, `concluido_em`: `supabase/migrations/2026110000000_o_estorno_nasce_no_ledger.sql:53-70`).
  Pegar a linha se `created_at`, `updated_at` **ou** `concluido_em` cai entre T0 e T1: a linha pode ter
  **nascido antes de T0** e **concluído depois**.
- Contestação: `order_refunds.mp_chargeback_id`
  (`supabase/migrations/20261192000000_o_ledger_registra_cada_estorno_do_mp_uma_vez.sql:151-152`) e a tabela
  `contestacoes_decisao_final` (`order_id`, `mp_chargeback_id`, `decisao`, `valor_do_caso`, `decidido_em`:
  `supabase/migrations/20261196000000_a_contestacao_decide_sob_a_trava_do_pedido.sql:359-368`), pela
  `decidido_em`.
- Devolução de mercadoria: `devolucoes` (`order_id`, `status`, `valor_reembolso`, `reembolso_manual`,
  `refund_id`, `updated_at`: `supabase/migrations/20261175000000_a_devolucao_nasce_no_pedido.sql:177-222`),
  pela `updated_at`.
- Estorno registrado à mão pela lojista: em `marketplace_orders`, `payment_status = 'estornado'`, o valor
  `valor_estornado` (`supabase/migrations/2026110000000_o_estorno_nasce_no_ledger.sql:158`) e a data
  `estorno_manual_registrado_em`
  (`supabase/migrations/20261176000000_o_cartao_online_nasce.sql:230-231`).
- Frete pago: `order_shipping_events` (`order_id`, `event_type`, `created_at`; `event_type =
  'etiqueta_gerada'` é a compra da etiqueta: `supabase/migrations/20261080000000_a_etiqueta_do_envio_nasce_da_api.sql:62-79`),
  pela `created_at`. *(Opcional: é o mesmo fato da Lista 3, `shipping_label_id`, visto por outra tabela.)*

**Lista 3: o que MUDOU de estado.** Em `marketplace_orders`, os pedidos com `updated_at` depois de T0,
mostrando `status` (os valores possíveis são `pending`, `processing`, `shipping`, `delivered`,
`cancelled` e `new`: `supabase/migrations/20260806000000_baseline_do_schema_vivo.sql:3980`),
`payment_status`, `valor_estornado`, `tracking_code` (código de rastreio) **e `shipping_label_id`** (o
número da etiqueta de frete comprada no Melhor Envio, mesma tabela:
`supabase/migrations/20261080000000_a_etiqueta_do_envio_nasce_da_api.sql:50`).
**Por que `shipping_label_id` entra, e `tracking_code` e `status` não bastam:** a compra da etiqueta grava
`shipping_label_id` no pedido (de vazio para preenchido) e **não muda o `status`**
(`supabase/functions/melhor-envio-etiqueta/index.ts:3044-3048`). O `tracking_code` **pode vir junto**, se o
Melhor Envio já o tiver na geração (`:3304-3337`: a própria geração busca o rastreio e o grava se o
pedido estiver sem nenhum), **ou só depois**, na consulta de rastreio (`:2559-2568`). Por isso a
diferença que sempre existe é o `shipping_label_id`, e só ele garante o aviso. Se a etiqueta foi comprada
na lacuna, o banco restaurado volta com `shipping_label_id` vazio: a lojista gera outra etiqueta e **paga
o frete duas vezes**. **Cuidado com a leitura:** o `shipping_label_id` é gravado **antes** do pagamento
da etiqueta, como trava contra compra dupla; se o Melhor Envio responde com clareza que não pagou, ele
volta a vazio, e se a resposta é incerta ele **fica preenchido** (`:3035-3048`, `:3087-3112` e o
cabeçalho, `:34-46`). Então "preenchido" quer dizer **"pode ter sido paga"**, não "foi paga": a
conferência é no painel do Melhor Envio.
**Não confie só na `updated_at`:** a função que muda o estado do pedido a carimba
(`update_order_status_atomic`, `supabase/migrations/20260806000000_baseline_do_schema_vivo.sql:3466` e
`:3528`), mas **não li todos os caminhos que mexem no pedido** *(não verificado)*. Por isso o programador
faz o cruzamento **por pedido**, abaixo, e não só por data.

**O cruzamento (leitura, sem juntar os bancos).** O banco restaurado é **outro** banco. O programador
roda as mesmas listas nele e **compara lado a lado, pedido por pedido** (o número do pedido é a chave).
Para cada pedido que existe nos dois, compara `status`, `payment_status`, `valor_estornado`,
`tracking_code` e `shipping_label_id` do banco de agora com o do restaurado. **Qualquer diferença** entra no grupo 4, tenha ou
não `updated_at` novo.

Depois ele cruza com a sua lista do Mercado Pago (Parte 1) e entrega **quatro grupos**:

1. **Pago no Mercado Pago, existe no banco restaurado:** nada a fazer.
2. **Pago no Mercado Pago, o pedido existe no banco restaurado mas está "aguardando" ou "expirado":** o
   programador confere se a conferência automática (a cada 10 min) ainda alcança; se não, é caso para ele
   confirmar o pagamento **pela função de confirmação da casa**, nunca editando a linha. **"Expirado" entra
   aqui porque a varredura que expira pedidos roda a cada 5 minutos e não olha se a loja está fechada**
   (`supabase/migrations/20260807000001_agenda_expiracao.sql:10-14`; a função, em
   `supabase/migrations/20261681000000_visitante_sem_confirmacao_vence.sql:493`, não menciona a
   manutenção): um pedido pode expirar **com a loja em manutenção**, e depois ser pago pelo PIX. A
   conferência alcança o "expirado" só por 24 horas depois do vencimento no PIX (14 dias no cartão:
   `supabase/migrations/20261349000000_o_pedido_entregue_antes_da_confirmacao_entra_na_reconciliacao.sql:99-141`).
3. **Pago no Mercado Pago, o pedido NÃO existe:** vai para o dono decidir (devolver ou refazer).
4. **Estornado, contestado ou mudado de estado na lacuna: NÃO ENVIAR, NÃO ESTORNAR DE NOVO, o dono
   decide.** Entra aqui todo pedido que: (a) aparece na lista de saídas do Mercado Pago (Parte 1, passo 7)
   ou na Lista 2; (b) tem linha em `order_refunds` ou em `contestacoes_decisao_final` no banco de agora e
   **não tem a mesma linha** no restaurado; (b2) tem, no banco **restaurado**, linha de `order_refunds` em
   `solicitado` ou `em_processamento` cuja saída **já aparece** no Mercado Pago (Passo 1.4); (c) tem `status`, `payment_status`, `valor_estornado`,
   `tracking_code` ou `shipping_label_id` **diferente** entre o banco de agora e o restaurado (por exemplo, "enviado" ou
   "cancelado" lá e "em preparo" aqui), **menos** quando a única diferença é "estava aguardando e foi
   pago" (isso é o grupo 2). **Pedido com etiqueta comprada na lacuna** (`shipping_label_id` preenchido no banco de agora e vazio no
   restaurado) **também é grupo 4: não gere etiqueta de novo.** O programador e a lojista conferem no
   painel do Melhor Envio se já existe etiqueta para esse pedido e, se a lojista já tiver gerado uma
   segunda, **cancelam a duplicada** *(o cancelamento e o reembolso do frete são regras do Melhor Envio:
   não visto)*. **Se um pedido cai no grupo 4 e em outro grupo, vale o 4:** nada de
   confirmar nem enviar até o dono decidir. Até o dono decidir, o pedido fica **parado**: ninguém o
   despacha e ninguém devolve o valor. **O programador não grava nada por conta própria para "consertar":** nem a linha do
   estorno, nem o estado do pedido. O que for gravado é decisão do dono, **por um caminho da casa**.

**Registro:** guarde a lista final **fora do repositório** (ela tem valor e horário de cliente real).

## A ordem inteira, de uma vez

A ordem de cima para baixo. **Cada passo só começa quando o anterior deu certo.** Os caminhos 1 e 2
usam partes diferentes dela. **No Caminho 2, a virada (10) vem ANTES do cadastro das chaves do Mercado
Pago (11)**, e o cadastro do ref novo na frota (2) vem **antes de qualquer workflow** no projeto novo:

| # | O quê | Caminho 1 | Caminho 2 |
|---|---|---|---|
| 0 | Anotar T0, fechar a loja (manutenção), cópia do banco de agora, **rascunho** dos pagamentos | sim | sim |
| 1 | **Banco**: restaurar | sim (no mesmo projeto), **antes: segurar a conferência (1.2-A); depois: religar (1.5-A)** | sim (para projeto novo) |
| 2 | **Cadastrar o ref novo na frota** (PR): sem isso os workflows recusam o projeto novo | não se aplica | **obrigatório, antes do 3** |
| 3 | **Migrations**: o que o ledger diz que falta | sim | sim |
| 4 | **Secrets e a chave de cifra** das functions | já estão | **refazer** |
| 5 | **Functions**: publicar | já estão | **refazer** |
| 6 | **Auth** (endereços de login, e-mail) | já estão | **refazer** |
| 7 | **Storage**: as fotos (e a prova do `image_url`) | **reenviar o que faltar** | **reenviar tudo** |
| 8 | **Vault e a reconciliação** | confira | **refazer a URL e a senha** |
| 9 | **VAPID** (notificações no celular) | já estão | **refazer** (não é "para depois") |
| 10 | **Endereço da loja = a virada** (porteiro, frota, gestão, Vercel, válvula), **com a manutenção ligada e provada no projeto novo** | não muda | **obrigatório** |
| 11 | **Recadastro das chaves do Mercado Pago** (e do Gmail) + assinatura secreta + endereço de avisos | só se faltar | **obrigatório, só depois do 10** |
| 12 | **Conferir os pagamentos do período**, o que **entrou e o que saiu** (estornos, contestações, pedidos que mudaram: grupo 4) (a conferência; o rascunho do 0 não a substitui) | obrigatório | obrigatório |
| 13 | **Reabrir a loja** | sim | sim |

## Preparação — igual para os dois caminhos

### Passo 0.1 — Anote as horas e avise a lojista

1. Escreva num papel: **T0** (hora do backup que vai usar) e a hora em que você começou.
2. **Avise a lojista** (por fora, WhatsApp): "vamos fechar a loja por algumas horas; pedidos feitos
   depois de [T0] podem precisar ser refeitos com você, e **você pode receber aviso repetido de venda
   que já conhecia** (o item E); **não envie nem devolva dinheiro de pedido nenhum até eu te dizer**".
   - **Deu certo se:** ela respondeu que ciente. *(O painel dela **não mostra** aviso de manutenção:
     `modo-manutencao-da-loja.md`.)*

### Passo 0.2 — Feche a loja (modo manutenção)

**PEÇA AO PROGRAMADOR**, com o roteiro [modo manutenção da loja](modo-manutencao-da-loja.md) (seção
"Como ligar e desligar" e "Correção urgente com loja atrasada"). A manutenção só **recusa pedido novo**
se a migration `20261600000000` estiver no banco daquela loja; sem ela, só esconde a vitrine de quem
abre ou recarrega, e **quem já está com o app aberto continua comprando**.

- **Deu certo se:** o programador mostra que `store_config.manutencao = true` e a vitrine mostra
  "Loja em manutenção".
- **Importante:** a manutenção é **um dado do banco**. **A restauração do Caminho 1 a desfaz** (o banco
  volta ao que era no backup, provavelmente "aberta"). Por isso, o programador liga a manutenção
  **de novo logo depois do Passo 1.3 do Caminho 1** (o passo que restaura; o religar é o
  [Passo 1.4](#passo-14--religar-a-manutenção-programador)).
- **Se aparecer diferente:** a loja continua vendendo depois de ligar a manutenção (a migration
  `20261600000000` não está no banco). Pare e fale com o programador: ele decide se fecha o endereço
  de outra forma.

### Passo 0.3 — Faça uma cópia do banco de agora

Mesmo com o banco quebrado, **uma cópia do que existe hoje** é a única forma de descobrir quem pagou na
lacuna. **PEÇA AO PROGRAMADOR** (é comando de terminal; não é passo do dono). Duas formas:

- **Pelo PC do dono, rodado pelo programador:** o comando `copiar-banco` do repositório
  (`scripts/frota/copiar-banco.mjs`, com `--loja <nome no lojas.json>`; ele só grava com `--aplicar`,
  e o programador roda **primeiro sem ele**, para ler o que faria). Precisa do Docker Desktop ligado e
  do CLI do Supabase logado; o passo a passo e a forma exata do comando estão em
  [A organização central](org-central-supabase.md#a-cópia-do-banco-no-pc-copiar-banco). Os arquivos
  vão para `%LOCALAPPDATA%\ikcous\copias\` e **têm dado de cliente**: não saem do PC.
- **No Caminho 1, a alternativa oficial:** restaurar **primeiro para um projeto novo** (a documentação
  do Supabase recomenda isto para guardar o estado atual). Custa um projeto a mais, por pouco tempo
  (decisão de dinheiro: é do dono).

- **Deu certo se:** o programador mostra que o comando disse `SIM: cópia do banco de ... gravada:` e
  mostrou dois arquivos com tamanho. **Se disser `NÃO`:** a tabela dessa seção do
  `org-central-supabase.md` explica cada mensagem. **Não siga** sem a cópia.

---

## Caminho 1 — voltar o banco no tempo, no mesmo projeto

**O que faz:** troca o banco da loja pelo estado de um backup (ou de uma hora exata, se o PITR estiver
ligado). O projeto **fica inacessível** durante a operação (`Backups`, documentação do Supabase).
**As functions, os secrets, o endereço e as chaves não mudam.**

**Antes de começar, confira:**

- Os [Passos 0.1 a 0.3](#preparação--igual-para-os-dois-caminhos).
- O **plano** do projeto: pela documentação do Supabase, o backup diário pelo painel é do plano Pro ou
  acima (7 dias no Pro). **A documentação não descreve restauração pelo painel no plano grátis.** Para
  escolher uma **hora exata**, só com o PITR ligado. **O PITR não é um complemento dos backups
  diários: é uma alternativa**. Pela mesma documentação, com o PITR ligado o Supabase **deixa de tirar**
  os backups diários (a página "Backups" da documentação diz que rodar os dois é desnecessário, porque o
  PITR já é mais fino). Ligar o PITR é decisão de dinheiro do dono, e **ligá-lo agora não ajuda a voltar a um ponto de
  antes de ele ter sido ligado** *(conferir na documentação do Supabase antes de prometer)*.
  Em 01/12/2026, pelo [org-central-supabase.md](org-central-supabase.md), a IKCOUS está numa organização
  **Pro** e a Savy numa organização **grátis** até a transferência: para a Savy, enquanto for grátis, a
  cópia que existe é a do PC do dono (`copiar-banco` e cofre das lojas).

### Passo 1.1 — Abrir a página dos backups

1. No Chrome, abra o painel do Supabase **do projeto da loja certa** (confira o começo do ref no
   endereço: `cafkrm…` é a IKCOUS, `gnjsru…` é a Savy; **os dois projetos têm o mesmo nome**).
2. No menu da esquerda: **Database** → **Backups**. *(Nome do menu da documentação, não visto.)*
   - Vai aparecer: uma lista de backups diários com data; se tiver PITR, uma aba **Point in Time**.

### Passo 1.2 — Escolher o ponto

- **Backup diário:** escolha o **mais próximo e anterior** ao estrago. Pode perder até um dia de
  dados.
- **PITR:** **Point in Time** → **Start a restore** → escolha data e hora (só vale entre o ponto mais
  antigo e o mais novo que a tela mostra). Pode perder poucos minutos.
- **Anote** o ponto escolhido: é o **T0**.

### Passo 1.2-A — Segurar a conferência (programador)

**Faça isto ANTES de confirmar a restauração (Passo 1.3). Quem faz: só o PROGRAMADOR, no terminal
dele. Nunca o dono. Nunca um valor de segredo em conversa, print ou arquivo.**

**Por que existe:** o "despertador" (`pg_cron`) que chama a conferência mora **dentro do banco**
(`supabase/migrations/20260808000100_reconciliacao.sql:92-108`) e por isso **volta ativo junto com a
restauração**. A conferência inclui a **fila de estornos pendentes** (item A), que pode reenviar uma
devolução já concluída na lacuna. Desligar o despertador **depois** de restaurar **não fecha a janela**:
ele roda na primeira passada, assim que o banco volta. Mas a function **só trabalha se receber o segredo
`RECONCILIACAO_SECRET`**, que mora **fora do banco** (no ambiente das functions) e **não muda** com a
restauração do Caminho 1: **sem o segredo ela responde 503 antes de tocar em qualquer coisa**
(`supabase/functions/reconciliar-pagamentos/index.ts:1487-1491`); com valor diferente do esperado,
responde 401 (`:1493-1497`). É a única function que lê esse segredo (conferi com `git grep` em
`supabase/functions`).

**PEÇA AO PROGRAMADOR:**

1. **Tirar** o `RECONCILIACAO_SECRET` das functions da loja (e **não trocar por outro valor**: com o
   segredo ausente a resposta é 503, e isso se prova sem conhecer valor nenhum). O repositório descreve
   esse segredo como "Supabase → Secrets" (`docs/runbooks/producao-unica-fonte.md:2403-2404`) e manda
   apagá-lo pelo painel **Edge Functions > Secrets** (`scripts/frota/segredos-da-loja.mjs:403`); a
   CLI `supabase secrets` o repositório usa hoje só para **listar nomes** (`supabase secrets list`:
   `scripts/frota/orquestrador/prova-de-boot.mjs:204-264`). **Se `supabase secrets unset` é o jeito certo
   neste projeto, e se ele sobrevive à restauração: não visto.** O programador escolhe o caminho e diz
   qual usou.
2. **Provar que segurou, sem usar segredo:** uma chamada **sem o cabeçalho** do segredo à function
   `reconciliar-pagamentos` deve responder **503** (segredo ausente), não 401. *(Quanto tempo a function
   leva para enxergar a mudança do segredo: **não visto**. Se ainda responder 401, espere e repita; não
   siga para o 1.3 com 401. O repositório publica essa function sem exigir login do Supabase, só com o
   segredo: `supabase/config.toml:94-98`; **a configuração realmente publicada não foi vista**, e se ela
   exigisse login a resposta sem cabeçalho seria outra: nesse caso a prova do 503 não vale.)*
3. **Anotar** (sem valor) que o segredo foi tirado, a hora e **como religar** (Passo 1.5-A).

- **Deu certo se:** a chamada sem cabeçalho responde **503**, e só então o programador diz "pode
  restaurar".
- **Custo:** com a conferência parada, a conferência de PIX também para. É aceitável com a loja fechada
  (Passo 0.2). A function `webhook-mercadopago` é **outra** e não depende desse segredo *(conferi que só a
  `reconciliar-pagamentos` o lê; o efeito na prática: não visto)*.
- **Segure pelo menor tempo possível.** A varredura que expira pedidos **continua rodando a cada 5
  minutos** durante a pausa, e um Pix pago cujo aviso do Mercado Pago se perdeu durante a pausa e que já expirou só é alcançado pela conferência
  por **24 horas** (no PIX). Passando de algumas horas, esses pedidos ficam para o grupo 2 do
  cruzamento da Parte 2 (confirmação à mão, pelo programador).
- **PARA O PROGRAMADOR, se o dono desistir (Passo 1.3):** faça o Passo 1.5-A **já**, repondo o valor do
  Vault atual. Sem isso a conferência fica respondendo 503 a cada 10 minutos e o PIX pago cujo aviso se
  perdeu nunca vira "pago".
- **PARA O PROGRAMADOR, se a restauração falhar:** o painel dizer "falhou" **não prova** que o banco
  continua o de antes: **antes** de religar, descubra **qual** banco está lá, **sem usar a data dos
  pedidos**. Pedido com data depois de T0 aparece **nos dois casos** (e a Lista 3 da Parte 2 não serve para
  isto): a varredura que expira pedidos volta junto com o banco, roda a cada 5 minutos sem depender do
  segredo que o Passo 1.2-A tirou (`supabase/migrations/20260807000001_agenda_expiracao.sql:10-14`) e
  grava `updated_at = now()` no que expira
  (`supabase/migrations/20261681000000_visitante_sem_confirmacao_vence.sql:571-575`); a manutenção do
  Passo 0.2 também some com a restauração, e com a vitrine aberta entram pedidos novos (o
  `webhook-mercadopago`, que não depende desse segredo, segue gravando). Só vale o que **só o banco de antes
  tem**: um pedido que **nasceu depois do backup**. Como conferir (leitura, sem SQL pronto, de propósito):
  1. Na **cópia do Passo 0.3**, em `marketplace_orders`, pegue o pedido de `created_at` **mais recente** e
     **pelo menos 1 hora depois de T0** (a mesma folga da Lista 1). Anote o `id` e o `payment_status`.
     Pedido que nasceu depois do backup não existe num banco restaurado a partir dele.
  2. No banco que está no ar agora, só leitura, procure esse mesmo `id`.
  3. **Vai aparecer, se for o banco de antes:** o pedido existe, com o **mesmo `payment_status`**. Só
     então ele é "o de antes".
  4. **Se aparecer diferente** (o pedido não existe; ou existe com outro `payment_status`), **ou se a cópia
     não tem nenhum pedido assim** (lacuna sem pedido, ou menor que 1 hora), **ou se não der para
     conferir:** na dúvida, **trate como restaurado**: faça o Passo 1.4 **primeiro**, porque religar sem
     ele pode reenviar uma devolução já concluída (devoluções enviadas há **pelo menos 24 horas** podem já
     estar sem a chave anti-duplicação do Mercado Pago, como diz a seção "O que vem do código e muda o seu
     plano"); depois o Passo 1.5 (migrations); só então o Passo 1.5-A, repondo o valor do Vault atual.
  5. **Só com o banco confirmado como o de antes** (item 3) vá direto ao Passo 1.5-A, sem o 1.4 e sem o
     1.5, repondo o valor do Vault atual.
- **Ganho extra:** o mesmo passo resolve o aviso repetido do item E no Caminho 1.
- **Rede de segurança contra o esquecimento:** o item "Reconciliação: rodou nos últimos 15 minutos" da
  lista de [Reabrir a loja](#reabrir-a-loja) trava a reabertura se ninguém religou.

### Passo 1.3 — Confirmar e esperar

0. **Só clique se o programador confirmou o Passo 1.2-A (a chamada deu 503).**
1. Clique para restaurar e **leia a janela de confirmação**. Ela avisa que o estado atual será
   substituído.
2. Confirme. **Vai aparecer:** o projeto fica inacessível. O tempo **depende do tamanho do banco** (a
   documentação não dá um número). Uma notificação aparece quando termina.
- **Deu certo se:** a notificação de restauração concluída aparece e o painel do projeto volta a abrir.
- **Se aparecer diferente:** veja [Se aparecer diferente](#se-aparecer-diferente) (a tabela).
- **Depois:** anote **T1**.

### Passo 1.4 — Religar a manutenção (programador)

O banco voltou ao que era no backup, então a manutenção do Passo 0.2 **foi desfeita**.
**PEÇA AO PROGRAMADOR:** ligar `store_config.manutencao = true` de novo e provar com a vitrine.

**Logo em seguida, no mesmo passo: os estornos pendentes do banco restaurado (programador, só
leitura).** O "despertador" volta junto com o banco, e a fila de estornos pendentes **rodaria na primeira
passada** (de 10 em 10 minutos), sem esperar a loja abrir e sem olhar a manutenção (item A, "dinheiro
que SAIU"). **Como o Passo 1.2-A segurou a conferência, ela está parada: NÃO a religue ainda.** Faça isto
**depois do Passo 1.3**, e **antes de religar a conferência e de reabrir a loja**:

1. O programador lista as linhas de `order_refunds` do banco **restaurado** com `status` `solicitado` ou
   `em_processamento` e `solicitado_por` diferente de `sistema` (a rotina ignora as `sistema`), mostrando
   `id`, `order_id`, `amount`, `created_at`, `tentativas`, `post_autorizado_em` (vazio ou preenchido) e
   `mp_refund_id` (vazio ou preenchido). **Sem nome, e-mail nem CPF.** (Colunas:
   `supabase/migrations/2026110000000_o_estorno_nasce_no_ledger.sql:53-70`;
   `post_autorizado_em` e `criada_sob_autorizacao`:
   `supabase/migrations/20261196000000_a_contestacao_decide_sob_a_trava_do_pedido.sql:342` e `:350`.)
2. Cruza com a **lista de saídas do Mercado Pago** (Parte 1, passo 7): data, valor e referência.
3. **Linha cuja saída já aparece no Mercado Pago = grupo 4.** O dono decide; o programador conclui a
   linha **com ele**, pelo caminho da casa: a função `concluir_estorno` (corpo lido em
   `supabase/migrations/20261689000000_a_devolucao_em_duas_partes_fecha_o_pedido.sql:152-294`; **não
   rodei**), **nunca editando a linha à mão e nunca deixando a rotina reenviar**. **O que ela faz, para
   ninguém se surpreender:**
   - só o servidor a executa (o acesso de `PUBLIC`, `anon` e `authenticated` foi retirado:
     `supabase/migrations/20261270000000_pagamento_adiantado_e_estorno_antes_da_confirmacao.sql:270`);
   - é **idempotente**: numa linha já concluída ela devolve "já concluída" e **não soma de novo**;
   - conclui a linha em **qualquer status que não seja concluído**, inclusive `solicitado`
     (a condição `status <> 'concluido' OR concluido_em IS NULL` do `UPDATE`);
   - **soma o `amount` da LINHA** em `valor_estornado` do pedido, com teto no total (se passaria do
     total, dá erro `estorno_acima_do_total` e desfaz tudo). **Não soma o que o Mercado Pago realmente
     devolveu**: confia no que quem a chama atesta;
   - se o acumulado chega ao total do pedido, o pedido vira `estornado` e, numa reserva que **nunca foi
     paga**, ela **cancela o pedido e devolve o estoque**.
   **Cuidado antes de concluir:** (a) confira que o **valor da saída no Mercado Pago é IGUAL ao `amount`
   da linha**; (b) passe `p_mp_refund_id` com o **número da devolução visto no painel do Mercado Pago**
   (se outra linha já usa o mesmo número, o código espera um erro de unicidade: comentário em
   `supabase/functions/_shared/estorno.ts:699-700`; o índice, **não li**); (c) se o valor for
   **diferente**, **NÃO conclua**: vai para o **dono decidir**.
4. **Sem a trava do Passo 1.2-A não há janela fechada.** Se o programador **esqueceu** o 1.2-A (ou a
   chamada não deu 503), a rotina **pode já ter rodado** antes de a lista ficar pronta: ele lê o registro
   da function `reconciliar-pagamentos` (só leitura) e diz se alguma linha pendente foi reenviada. Esta
   lista **não substitui** o 1.2-A.
- **Deu certo se:** o programador entrega a lista (mesmo vazia, com a frase escrita) e cada linha que já
  saiu no Mercado Pago está no grupo 4, **antes** de religar a conferência e de o dono liberar a
  reabertura.

### Passo 1.5 — Migrations (programador)

O ledger voltou ao ponto do backup. **PEÇA AO PROGRAMADOR:**

1. Rodar a conferência de leitura (`conferir-banco-da-loja.yml`, só leitura) para listar o que **falta**.
2. Aplicar as que faltam **uma por vez, pelo portão da casa** (`aplicar-migrations.yml`, com a revisão do
   risco certo), **nunca** com `supabase db push` e **nunca** colando SQL.
3. **Provar** a função da válvula de nível (item F acima), com a consulta do Passo 0 de
   [a válvula de nível e o app instalado](valvula-de-nivel-e-o-app-instalado.md).

- **Deu certo se:** a conferência diz que todas estão no ledger e a função `nivel_do_banco()` existe.
- **Atenção:** se alguma migration que faltava **mexe em dado existente**, pare: isso é decisão do dono.

### Passo 1.5-A — Religar a conferência automática (programador)

**Só depois** das migrations (Passo 1.5) e **só depois** de o cruzamento do Passo 1.4 estar feito: religar
com a rotina rodando contra um banco com esquema atrasado seria rodar a lógica de dinheiro sobre o que
falta *(inferência: não visto)*, e religar antes do cruzamento reabre a janela do Passo 1.4.

**PEÇA AO PROGRAMADOR:** repor o `RECONCILIACAO_SECRET` das functions com o **MESMO valor que está no
Vault do banco restaurado, em `reconciliacao_secret`**. O valor se lê **no próprio banco**, por quem tem
acesso, e vai **direto ao ambiente das functions**: **nunca** em conversa, print ou arquivo. *(Como a API do
Supabase não devolve o valor de um secret, o valor do Vault é a única fonte: `scripts/frota/segredos-da-loja.mjs:20-23`.)*
- **Deu certo se:** uma chamada **sem o cabeçalho** passa a responder **401** (segredo presente), em vez de
  503; e em até 15 minutos a saúde da loja diz que a reconciliação rodou (Passo 1.8).
- **Se aparecer diferente:** a function responde 503 = o segredo ainda não está lá. Se a conferência
  responder 401 **com o cabeçalho certo do despertador** (o log da function mostra "segredo inválido"), o
  valor do secret **não é igual** ao do Vault: repita com o valor do Vault.
- **Se esquecer de religar:** a lista de [Reabrir a loja](#reabrir-a-loja) trava a reabertura (item
  "Reconciliação").

### Passo 1.6 — Secrets, functions e Auth (programador, só conferir)

No Caminho 1 o projeto é o mesmo. **PEÇA AO PROGRAMADOR** para **só conferir**: a lista dos **nomes** dos
secrets (nunca os valores), as functions publicadas e a versão do front no ar (`version.json`).
- **Se a restauração for de um backup anterior ao cadastro do Mercado Pago ou do Gmail:** o banco
  restaurado **não tem** a chave. Vá ao [Passo 11](#passo-11--recadastrar-as-chaves-do-mercado-pago-e-do-gmail)
  (no Caminho 1 o endereço da loja não muda, então não há virada antes dele).

### Passo 1.7 — Fotos (Storage)

A restauração **não restaura arquivos** (Supabase). O que foi **enviado depois** do backup continua lá;
o que foi **apagado depois** do backup **não volta**. Os registros (a lista de arquivos) voltam ao
ponto do backup e podem apontar para arquivos que já não existem, ou ignorar arquivos que existem.
**PEÇA AO PROGRAMADOR:** comparar os registros com os arquivos reais dos **quatro** buckets que o app
usa: `products`, `banners`, `branding` (a identidade da loja: logo e ícones; **público**, criado em
`supabase/migrations/20261121000000_identidade_e_arquivos_da_loja.sql:323-325` e usado por
`src/lib/publicStoreIdentity.ts` e `src/hooks/useStoreIdentityEditor.ts`) e `devolucoes` (o único
**privado**, `supabase/migrations/20261175000000_a_devolucao_nasce_no_pedido.sql:121`).
**Fotos privadas (`devolucoes`) não têm cópia no cofre do PC.**

### Passo 1.8 — Vault e reconciliação

Como o projeto é o mesmo e o Vault voltou junto, a URL e a senha **são as do projeto certo**. **PEÇA AO
PROGRAMADOR:** provar que a conferência está rodando (a saúde da loja diz que a reconciliação rodou nos
últimos 15 minutos). **Isso só vale depois do Passo 1.5-A**: até religar, ela está parada de propósito.

**E olhar o que ela fez:** como a chave do Mercado Pago continua abrindo, a conferência já pode ter
confirmado de novo pedidos pagos na lacuna e **reenviado push e e-mail** (item E, "vale TAMBÉM no Caminho
1"). O programador lê o registro da function `reconciliar-pagamentos` (só leitura), anota quais pedidos
ela confirmou e entrega a lista junto com a [conferência dos pagamentos do período](#a-lista-dos-pagamentos-do-período--a-peça-mais-importante)
(passo 12). **Pelo que li, aviso repetido não cria pedido repetido** (a conferência confirma um pedido
que já existe; não visto em loja real); a lojista já foi avisada no Passo 0.1.

### Depois do Passo 1.8

Seguem os passos 12 e 13, em comum com o Caminho 2: [conferir os pagamentos do período](#a-lista-dos-pagamentos-do-período--a-peça-mais-importante)
e [reabrir a loja](#reabrir-a-loja).

---

## Caminho 2 — levar a loja para um projeto Supabase novo

**O que faz:** copia o banco para um projeto **novo**, com ref, chaves e endereço novos. **O projeto
antigo continua intacto**, no ar e funcionando. Por isso este caminho dá para **desfazer** (voltar a
loja para o projeto antigo).

**Antes de começar:**

- Os [Passos 0.1 a 0.3](#preparação--igual-para-os-dois-caminhos).
- **Custo:** o projeto novo tem cobrança mensal própria e o "Restore to a new project" exige plano
  pago, com cópias físicas ligadas. **Dinheiro é decisão do dono**: antes de criar, o painel mostra um
  resumo de custo. Se aparecer cobrança que você não esperava, **pare**.
- **A região** do projeto novo é **a mesma** do antigo.
- **Um projeto criado assim não pode ser fonte de nova cópia** (documentação do Supabase). Se precisar
  repetir, repita a partir do projeto antigo.
- **Cuidado:** as tarefas do "despertador" começam a rodar **na hora** no projeto novo (ver item E).
- **A ordem do Caminho 2, em uma linha:** restaurar (2.1) → olhar o que veio (2.2) → **cadastrar o ref
  novo na frota (2.3)** → migrations (2.4) → secrets (2.5) → functions (2.6) → Auth (2.7) → fotos
  (2.8) → Vault e reconciliação (2.9) → VAPID (2.10) → **a virada, com a loja em manutenção (Passo 10)**
  → **só então** as chaves do Mercado Pago (Passo 11) → conferir os pagamentos → reabrir. Até a virada,
  os clientes seguem no projeto antigo; o projeto novo é montado "no escuro".

### Passo 2.1 — Restaurar para um projeto novo

1. No Chrome, painel do Supabase → o projeto **antigo** → **Database** → **Backups** → aba
   **Restore to a New Project**. *(Nome da documentação, não visto.)*
2. Escolha o **ponto** (backup diário ou PITR) e siga as telas. **Vai aparecer:** um resumo de custo
   antes de começar.
3. Se a tela pedir um nome, dê um que **não** seja o do antigo (os projetos da IKCOUS e da Savy têm o
   mesmo nome padrão; confundir um com o outro é o erro mais fácil de cometer). **Anote o começo do ref
   do projeto NOVO.**
4. **Sobre o ponto escolhido:** se o PITR estiver ligado, escolha um ponto **depois** de a loja antiga
   entrar em manutenção (Passo 0.2): o projeto novo já nasce fechado. Com **backup diário**, o projeto
   novo nasce **aberto** e atrasado em até um dia: o programador liga a manutenção nele **antes** de
   qualquer outra coisa. **Em qualquer dos dois casos a manutenção do projeto novo precisa de PROVA, não
   de "parece"** (ela é exigida de novo antes da virada, no Passo 10): o programador mostra, por
   leitura, `store_config.manutencao = true` **no banco do projeto NOVO**, e que a migration
   `20261600000000` está no ledger dele (sem ela, a manutenção só esconde a vitrine e **não recusa
   pedido novo**, Passo 0.2). Se a migration faltar, ela entra no Passo 2.4 e a prova se refaz depois.
   **Se o backup é diário e a manutenção não está ligada, a loja abre na virada com a cobrança fechada**
   (a chave de cifra é nova, item B): o cliente tenta pagar e a cobrança falha.
- **Deu certo se:** o projeto novo aparece na lista da organização e fica **ACTIVE_HEALTHY** (ou "Healthy").
- **Se aparecer diferente:** veja a tabela abaixo.
- **Fonte:** documentação do Supabase, "Restore to a new project".

### Passo 2.2 — Ver o que o projeto novo tem (programador, só leitura)

**PEÇA AO PROGRAMADOR:** com o projeto novo, listar (só **nomes**):

1. as functions publicadas (**esperado: nenhuma**);
2. os secrets (**esperado: só os do próprio Supabase**);
3. as tarefas do `pg_cron` (`cron.job`): **esperado: as mesmas do antigo, rodando**;
4. a lista de nomes do Vault (**esperado: os mesmos nomes; os valores não se mostram**);
5. o ledger de migrations.

**Por que:** é a fotografia do "o que veio e o que ficou para trás" (tabela acima).

### Passo 2.3 — Cadastrar o ref novo na frota (antes de qualquer workflow no projeto novo)

**Por que vem agora:** os workflows que o programador vai usar nos próximos passos (aplicar migrations,
conferir o banco, publicar functions) **só aceitam como alvo um nome que seja chave de `lojas` em
`scripts/frota/lojas.json`**, e recusam ("loja desconhecida") o resto **antes** de ler qualquer segredo
(`scripts/frota/lojas.json:2`; `.github/workflows/aplicar-migrations.yml`, passo "Confere a loja no
cadastro"). O ref novo ainda não está lá. Sem este passo, os Passos 2.4 e 2.6 não têm como rodar.

**PEÇA AO PROGRAMADOR:** abrir um **PR** (pedido de mudança no código, com revisão) que ponha o ref
novo no cadastro da frota, **do jeito que o [ligar loja nova](ligar-loja-nova.md) descreve para o
cadastro** (Passo 7 e "Como a loja nasce na caderneta"): o script `scripts/frota/cadastro-da-loja.mjs`
grava a entrada em `scripts/frota/lojas.json`, regrava os blocos dos workflows pelo gerador
(`scripts/frota/lojas-nos-workflows.cjs`), acrescenta o canal em `scripts/frota/canais-de-backend.json`
e o endereço de reserva em `scripts/frota/politica.json`; o PR leva revisão Opus e o CI barra se algo
ficar fora de sincronia. **Os comandos exatos estão nesse roteiro; este não os repete.**

**Duas coisas que este roteiro NÃO resolve e que são decisão do programador antes de abrir o PR:**

1. **Esse script foi feito para loja NOVA.** Ele **recusa** um nome de loja já cadastrado com outro ref
   e **não altera loja existente** (`scripts/frota/cadastro-da-loja.mjs:66-67`). E o SQL da caderneta que
   ele imprime (um `INSERT`) **não deve ser rodado aqui**: a loja já está na caderneta, o domínio é
   único e o `INSERT` estoura `23505` (`:35`). Como fica a entrada do ref novo no `lojas.json` (um nome
   novo, mantendo o antigo até a loja nova estar medida; ou editar a entrada existente) não está escrito
   em lugar nenhum do repositório: **decisão do programador**, com a revisão.
2. **Conferir antes de juntar o PR** se o portão de publicação (`publicar-release.mjs`) passa a exigir o
   ref novo antes da virada, e se o `segredos-da-loja.mjs` (Passo 2.5) também depende deste cadastro.
   Se algum dos dois depender, o programador diz **antes**, não depois.
3. **O segredo do token de gestão (`segredoDoToken`) tem de ser o certo JÁ AQUI, não só na virada.** Os
   Passos 2.4 (migrations) e 2.6 (functions) usam esse token para falar com o projeto novo: se o NOME em
   `segredoDoToken` na entrada nova for o de **outra** conta ou organização (por exemplo, o da conta
   antiga), os workflows falham com 401/403 **ou, pior, falam com o projeto errado**. Antes de juntar o
   PR, o programador confere que o nome em `segredoDoToken` (`scripts/frota/lojas.json:8`, `:15`, `:21`,
   `:28` mostram os nomes existentes hoje) é o do token **da conta/organização onde o projeto novo mora**
   (o valor nunca se mostra, só o nome). **O Passo 10, item 2, repete esta conferência**; aqui é a
   primeira, e é ela que evita o erro no Passo 2.4.

**Este PR só entrega o ref novo na lista de alvos.** Ele **não muda o endereço da loja**: os clientes
continuam no projeto antigo até a virada (Passo 10).

- **Deu certo se:** o PR está na base, o menu de `aplicar-migrations.yml` e de `conferir-banco-da-loja.yml`
  mostra o nome novo, **e o programador disse qual NOME de `segredoDoToken` a entrada nova usa e que ele
  é o da conta onde o projeto novo mora**.

### Passo 2.4 — Migrations

Depende do [Passo 2.3](#passo-23--cadastrar-o-ref-novo-na-frota-antes-de-qualquer-workflow-no-projeto-novo).
Igual ao [Passo 1.5](#passo-15--migrations-programador), **no projeto novo**, e **só depois** de o ref
novo estar no cadastro da frota. O instalador `banco` **não** se usa: ele recusa banco já instalado.

### Passo 2.5 — Secrets e a chave de cifra (programador)

**PEÇA AO PROGRAMADOR:** gravar os secrets das functions no projeto novo **com a autorização da
organização** (o `segredos-da-loja.mjs`: primeiro em modo **plano**, sem `--aplicar`, para ler o que ele faria; só depois, se o plano estiver certo, com `--aplicar`):

- Ele **cria uma chave de cifra nova** (`MP_CHAVES_ENCRYPTION_KEY`), porque a antiga não sai do projeto
  velho. **Isso é o esperado.** Depois dessa gravação, as chaves do Mercado Pago e do Gmail que vieram no
  banco **não abrem mais** (item B). A loja fica **sem cobrar** até o Passo 11.
- **Não rode o `segredos-da-loja` para o Vault/VAPID antes de ler os Passos 2.9 e 2.10**: ele recusa com
  "estado incoerente" quando o banco veio com um dos lados e o projeto não.
- **Deu certo se:** num banco **restaurado** o relatório mostra **dois grupos de resultado
  diferentes**, e os dois são **o esperado**:
  1. os secrets ainda ausentes (a chave de cifra `MP_CHAVES_ENCRYPTION_KEY` e os demais que o script cria)
     aparecem como **criados** (ou "criaria", se for o plano sem `--aplicar`);
  2. a **reconciliação** (o secret `RECONCILIACAO_SECRET` e o par do Vault) e o **VAPID** aparecem como
     **BLOQUEADO, "estado incoerente"**, porque o banco restaurado já traz o Vault e a chave pública do
     VAPID e o projeto novo não tem os secrets correspondentes
     (`scripts/frota/segredos-da-loja.mjs:403-405` e `:432-438`). O script **não grava** esses grupos.
  Por isso o **veredito final é `NÃO`** (`:715`: sem todos os nomes, é `NÃO`) **mesmo com tudo certo**: **isto
  é esperado aqui**, e **não** é para insistir nem para apagar nada. Os dois bloqueados se resolvem à mão
  nos Passos 2.9 e 2.10. Deu certo se: os nomes que **não** estão bloqueados aparecem criados e a
  conferência final lista como faltando **só** o secret da reconciliação e os dois do VAPID **nas
  functions** (os nomes do Vault e a coluna do VAPID vieram no banco: `:455-463`). *(Lido no script, não
  visto rodando; se o texto for diferente, mande-o ao programador e pare.)*

### Passo 2.6 — Functions

Depende do [Passo 2.3](#passo-23--cadastrar-o-ref-novo-na-frota-antes-de-qualquer-workflow-no-projeto-novo)
(o ref novo precisa estar no cadastro da frota).
**PEÇA AO PROGRAMADOR:** publicar as functions da loja no projeto novo (o passo `functions` do
[ligar loja nova](ligar-loja-nova.md) e [edge functions por loja](producao-unica-fonte.md)), **com a
flag de autenticação certa de cada uma**: uma function publicada com a configuração errada derrubou o
código de login por e-mail antes.
- **Deu certo se:** a lista das functions do projeto novo é igual à do antigo.

### Passo 2.7 — Auth (endereços de login, e-mail, gancho)

Os **ajustes do Auth não são copiados** (documentação). **PEÇA AO PROGRAMADOR:** repetir o passo `login` do
[ligar loja nova](ligar-loja-nova.md) (endereços de login e gancho de e-mail, **conferindo os valores
atuais no projeto antigo antes**) e medir como em
[E-mail do login por loja](producao-unica-fonte.md).
- **Deu certo se:** o login por e-mail e o login normal funcionam num aparelho de teste, **sem** usar a
  conta de um cliente real.

### Passo 2.8 — Fotos (Storage)

**Os arquivos não vêm.** **PEÇA AO PROGRAMADOR:**

1. Listar os arquivos dos **quatro** buckets (`products`, `banners`, `branding` e `devolucoes`) **no
   projeto antigo**. O `branding` (a identidade da loja: logo e ícones) é **público**, como `products` e
   `banners`; `devolucoes` é privado (`supabase/migrations/20261121000000_identidade_e_arquivos_da_loja.sql:323-325`).
2. **Fotos públicas** (`products`, `banners`, `branding`): copiar para o projeto novo **mantendo o mesmo
   caminho e o mesmo bucket** (a documentação do Supabase aponta o CLI ou o script que ela traz).
3. **Fotos privadas (`devolucoes`):** só se o projeto antigo ainda existir. O cofre do PC **não** as
   copia.
4. Conferir uma foto de produto e a logo no endereço público do projeto novo.
5. **Conferir a coluna `image_url` no banco restaurado, ANTES de dar o passo por feito** (programador,
   só leitura). O app grava no banco a **URL pública completa**, com o endereço do projeto dentro
   (`src/hooks/useProducts.ts:157-159` e `:1412-1414`; `src/hooks/useBanners.ts:702-704`, gravada em
   `:731`; a identidade monta a URL do mesmo jeito em `src/hooks/useStoreIdentityEditor.ts:385,397,460`).
   Copiar o **mesmo bucket e o mesmo caminho pode não bastar**: se `image_url` (produtos e variantes,
   banners) ou os campos da identidade em `store_config` (`logo_url`, `branding_assets`) guardam o ref
   **antigo**, a vitrine continua puxando a foto do projeto **antigo**, que "funciona" só enquanto ele
   existir. Se aparecer o ref antigo: **decisão do programador** (este roteiro não traz procedimento
   nem SQL para isso), e **não reabra** a loja antes dela.
6. **Transformação de imagem:** `src/lib/imageUrl.ts:39-41` guarda o ref da **Savy escrito no código**
   (`ORIGENS_QUE_TRANSFORMAM`). Um ref novo **não** está na lista: se a loja movida dependia dessa
   transformação, trocar exige **editar o arquivo e publicar uma release** (pelo que o comentário do
   arquivo descreve, sem a transformação as fotos caem para as cópias reduzidas ou para o original; não
   visto em tela).
- **Deu certo se:** a contagem de arquivos bate, nenhuma `image_url` guarda o ref antigo e um produto
  aparece **com a foto** (o administrador consegue ver a loja em manutenção).
- **Se faltar:** a loja abre com "foto quebrada" no produto, não com erro de venda. **Não reabra** sem
  isso se a loja depende de foto.

### Passo 2.9 — Vault e a reconciliação (programador)

Por causa da documentação ("Restore to a new project" leva a chave-raiz), **o Vault vem legível**, com
a `reconciliacao_url` do **projeto antigo**. **Até este passo**, o "despertador" do projeto novo só
chama a function do antigo: **sem dano**. **PEÇA AO PROGRAMADOR:**

1. **Conferir** o nome (não o valor) dos itens do Vault.
2. **Trocar no Vault do projeto novo**: a `reconciliacao_url` para a function `reconciliar-pagamentos`
   **do projeto novo**, e a `reconciliacao_secret` para um valor **novo**, **o mesmo** do secret
   `RECONCILIACAO_SECRET` das functions do projeto novo. **O script de segredos não faz isto** (item E);
   o programador usa o caminho que ele já descreve ("apagar o que existe e rodar de novo"), sabendo
   que isso **muda a senha** da chamada. **Atenção: "apagar o que existe" tem de incluir também a
   `reconciliacao_url` do Vault**, não só a `reconciliacao_secret` e o secret das functions: o script
   **mantém a URL que já existe** (`scripts/frota/segredos-da-loja.mjs`, o ramo que, se o Vault já
   tem `reconciliacao_url`, a deixa como está, por volta da linha 407). Se a URL antiga ficar, o projeto
   novo continua chamando o antigo e os pedidos do novo **nunca são conferidos**.
3. **Provar** (≈15 min depois) que a reconciliação **rodou** pelo projeto novo (a saúde da loja diz).
4. **Saber o que isto liga:** depois que o Passo 11 deixa a chave do Mercado Pago nova legível, esta
   conferência passa a funcionar **de verdade** no projeto novo e pode **duplicar avisos** de pedidos
   que o antigo já confirmou (item E, último ponto). Avise a lojista e olhe antes os pedidos
   "aguardando" da cópia.
- **Se for cópia manual (sem a chave-raiz):** o Vault vem **ilegível**. O programador **recria** os
  segredos do Vault do zero (a `reconciliacao_*` e o `otp_trigger_secret`, se a loja ainda o usa) e não
  promete que dado cifrado antigo abra.
- **Deu certo se:** a saúde da loja diz que a reconciliação rodou **e** o projeto **antigo** deixou de
  receber a chamada.

### Passo 2.10 — VAPID (notificações no celular)

**PEÇA AO PROGRAMADOR:** repetir o passo de chaves VAPID de
[produção — fonte única](producao-unica-fonte.md): a pública que veio no banco (`store_config`) **não tem a
privada** (item D). O caminho possível é **gerar um par novo** e gravar a pública nova na coluna
(**decisão humana**, escrita no `segredos-da-loja.mjs:432-435`). **Efeito:** os clientes **e a
administradora** têm de ligar as notificações de novo (a inscrição de cada um nasceu com o par antigo,
item D). **Avise a lojista.**

**Não deixe para depois de a loja vender.** O aviso "Pagamento aprovado sem pedido" (item A) é um
**push** à administradora e depende deste par: sem ele, o aviso do pior caso desta operação **fica
mudo**. Faça antes de reabrir. **Se o dono decidir adiar mesmo assim**, o programador **vigia o registro
da function `webhook-mercadopago`** (procurando "pagamento APROVADO SEM pedido correspondente") **até o
VAPID voltar e a administradora reinscrever o aparelho**, e a loja **não reabre sem essa vigília**.

**Quando a administradora religa (ela só consegue DEPOIS da virada):** o painel que ela abre só aponta
para o projeto novo depois do [Passo 10](#passo-10--o-endereço-da-loja-a-virada-só-no-caminho-2). Então
**logo depois do Passo 10, e ANTES do item 3 do Passo 11** (o momento em que os avisos do Mercado Pago
passam a chegar ao projeto novo), peça à administradora: "abra o painel da loja no celular e ligue as
notificações de novo" (o passo está descrito no fim do Passo 10). A ordem importa: se o aviso do Mercado
Pago chegar antes de ela se reinscrever, o aviso "Pagamento aprovado sem pedido" sai **para ninguém**.

### Passo 2.11 — Os passos 10 e 11 (a virada e as chaves do Mercado Pago)

Os dois estão logo abaixo, como seções próprias, **nesta ordem: primeiro a virada (Passo 10, com a loja
em manutenção), depois as chaves do Mercado Pago (Passo 11)**. **No Caminho 2, os dois são
obrigatórios.**

---

## Passo 10 — O endereço da loja: a virada (só no Caminho 2)

Até aqui, **os clientes continuam sendo atendidos pelo projeto antigo**, que segue com a chave do
Mercado Pago dele. A virada é trocar **onde o endereço da loja aponta**. **Ela acontece com a loja em
manutenção, e vem ANTES de a lojista cadastrar a chave do Mercado Pago (Passo 11):** a tela de chaves e
o endereço de avisos que ela mostra são os do projeto a que a loja está apontando
(`src/components/admin/settings/mercado-pago-conteudo.ts:131-142`); cadastrar a chave antes da virada
põe a chave no projeto **antigo**, e o projeto novo fica com a chave ilegível (item B).

**Antes da primeira peça: a PROVA de que a manutenção está ligada no projeto NOVO** (programador, só
leitura): `store_config.manutencao = true` **no banco do projeto novo** e a migration `20261600000000`
no ledger dele (Passo 0.2). **Sem esta prova, não faça a virada.** Com backup diário o projeto novo nasce
**aberto**, e a loja abriria com a cobrança fechada (chave de cifra nova): o cliente tentaria pagar e a
cobrança falharia. Anote a prova (data, hora e o que a leitura mostrou) antes de seguir.

**PEÇA AO PROGRAMADOR**, em ordem, e **uma peça por vez**:

1. **Caderneta do porteiro** (`public.frota_lojas`: `project_ref`, `supabase_url`, `publishable_key`).
   **Este procedimento ainda não existe escrito. É tarefa do programador, não do dono.** O roteiro
   [a caderneta muda de banco](caderneta-muda-de-banco.md) **não é a receita**: ele trata de mover a
   caderneta **inteira** (todas as lojas) de um banco para outro, e não de trocar o endereço de **uma**
   loja dentro dela. O que o repositório de fato tem, e nada além disso: a tabela `public.frota_lojas`
   (`supabase/migrations/20261141000000_caderneta_da_frota.sql:203-214`, com `dominio_publico` **único**);
   o `INSERT` de loja **nova** do `cadastro-da-loja.mjs` (que **não** serve aqui, Passo 2.3); e o gatilho
   `frota_lojas_estado_so_pela_porta`, que dispara também numa mudança de `project_ref`
   (`supabase/migrations/20261470000000_a_loja_muda_de_estado_so_pela_porta.sql:337`). Este roteiro
   **não inventa o SQL**: a forma de trocar a linha é decisão do programador, com revisão (Opus).
   **O que o programador confere ANTES:** (a) lê a linha da loja na caderneta e **anota os valores
   antigos** (`project_ref`, `supabase_url`, `publishable_key`, estado), para poder desfazer; (b) que o
   gatilho e `scripts/frota/politica.json` guardam a IKCOUS e a Savy **por ref**
   (`lojasQueNuncaDormem`; o gatilho tem os dois refs escritos, `:223-225`): com ref novo, essa guarda
   **não cobre o projeto novo** até alguém a atualizar; (c) que a chave pública (`publishable_key`) é a
   do projeto **novo**. **O que confere DEPOIS:** a mesma leitura mostra os valores novos e o ref
   antigo sumiu da linha; `conferir-frota.mjs` (abaixo) mostra `hit`; a vitrine mostra a manutenção do
   projeto novo. **Nunca** editar à mão sem a prova de antes e a de depois.
2. **Cadastro da frota e token de gestão:** confirmar que o PR do
   [Passo 2.3](#passo-23--cadastrar-o-ref-novo-na-frota-antes-de-qualquer-workflow-no-projeto-novo) está
   na base, e **conferir DE NOVO** que o **segredo do token de gestão** da loja (o NOME em
   `segredoDoToken`) é o da conta/organização onde o projeto novo mora. **A primeira conferência é a do
   Passo 2.3, item 3**, porque os Passos 2.4 e 2.6 já usaram esse token; aqui se confirma que nada mudou
   desde então. O que ainda **restar** no cadastro (por exemplo, a
   entrada do ref antigo) **só se mexe depois de dias de loja nova funcionando**, também por PR.
3. **Vercel:** medir se o JavaScript publicado da loja ainda carrega o endereço do projeto antigo
   (como no passo 1.4 do roteiro da caderneta). Se carregar, trocar `VITE_SUPABASE_URL` e a chave
   pública **numa publicação separada, medida**, pelo portão de sempre
   (`node scripts/frota/publicar-release.mjs …`), como no passo 2.10 do mesmo roteiro.
4. **Válvula de nível:** ela é **por ref**. Se a loja usa a válvula, o programador **confere a lista
   `IKCOUS_VALVULA_DE_NIVEL` (variável da Vercel)**: o ref **novo** tem de estar nela, e o antigo
   deixa de valer (`docs/runbooks/valvula-de-nivel-e-o-app-instalado.md`, "Passo 2 — ligar";
   `src/hospedagem/porteiro.ts:998`). Ref que não está na lista **não liga**, **sem avisar**. Este
   roteiro **não dá o valor**: ver o que a lista tem hoje e decidir é do programador (**conferir**).
5. **App de gestão (Cloudflare, D1):** na tela **Lojas**, **trocar o endereço** da loja pelo do projeto
   novo e a **chave pública** do projeto novo. Isto **gera uma chave de envio nova**, volta ao envio
   simulado e a loja fica "aguardando sua aprovação" (item H). O programador **instala o hash novo** no
   banco da loja (`instalar-chave-da-loja.yml`, com `substituir` e `expected_sha`; o ref novo já está no
   cadastro por causa do Passo 2.3).
   *(O nome exato dos botões não foi visto; só se leu o repositório do app de gestão, **sem alterá-lo**.)*
6. **Medir** (ver abaixo).

**Deu certo se:**

- `node scripts/frota/conferir-frota.mjs --sha <sha completo> --vercel` mostra a loja com a caderneta
  respondendo (`hit`);
- o endereço da loja abre e a vitrine mostra a **manutenção** (quem não é administrador vê "Loja em
  manutenção"): **a prova de que a manutenção do projeto novo está no ar**; o administrador vê os
  produtos **do projeto novo**;
- o app de gestão mostra a loja com `hashInstalado` verdadeiro e o envio simulado ok.

**Logo depois da virada, antes do item 3 do Passo 11: a administradora religa as notificações.** Quem
faz: **a administradora, no celular dela** (você a guia; o programador não precisa estar). O par de chaves
das notificações é novo (Passo 2.10 e item D), então a inscrição antiga dela **não vale mais**.

1. Peça a ela: "abra o painel da loja pelo mesmo endereço de sempre, no celular, e ligue as notificações
   de novo". *(O nome exato do botão ou do aviso do navegador: **não visto**; a tela costuma pedir
   permissão para notificar. Se o aparelho já mostra "permitido" e mesmo assim não chega nada, ela precisa
   desligar e ligar de novo nas configurações do navegador para o site da loja.)*
2. O programador confirma, por leitura, que **a inscrição dela existe no projeto novo**: pelo que li, as
   inscrições ficam na tabela `public.push_subscriptions`, que tem `user_id` e `created_at` (e `endpoint`,
   `p256dh` e `auth`, que são o conteúdo da inscrição)
   (`supabase/migrations/20260806000000_baseline_do_schema_vivo.sql:4108-4114`), e
   ele mostra uma linha **nova** (depois da virada) do usuário dela, sem mostrar o conteúdo da inscrição.
- **Deu certo se:** a administradora recebe uma notificação de teste, se a tela do painel tiver essa opção
  *(não visto)*, ou o programador mostra a inscrição nova no banco do projeto novo.
- **Se não der certo:** **pare antes do item 3 do Passo 11** e leve ao dono: ou se resolve agora, ou ele
  decide adiar **com a vigília dos registros** descrita no Passo 2.10 (e a loja não reabre sem ela).

**A loja continua FECHADA.** Ela só reabre depois do Passo 11, da conferência dos pagamentos e da lista
de [Reabrir a loja](#reabrir-a-loja).

**Se aparecer diferente:** a vitrine abre com os **dados do projeto antigo**. Pare: o porteiro está
lendo uma caderneta antiga (guardada por até 1 hora em instâncias já quentes). **Não** reabra a loja
nem refaça a cópia: espere o prazo e meça de novo. **Se a vitrine abrir sem a manutenção** (loja
vendendo): feche a loja no projeto **novo** e chame o programador na hora; a cobrança dela está fechada.

---

## Passo 11 — Recadastrar as chaves do Mercado Pago e do Gmail

**Só depois do Passo 10** (a virada). Quem faz: **a lojista**, com a sua ajuda, **na tela dela**.
**Nunca** você nem o programador digitam as chaves.

1. **A lojista entra no painel da loja** (agora no projeto novo; o painel abre normalmente em
   manutenção, `modo-manutencao-da-loja.md`) e vai em: **Ajustes** → **Pagamentos** →
   **Mercado Pago** → **Avançado: chaves do Mercado Pago** → **Suas chaves** (caminho do roteiro
   [ligar loja nova](ligar-loja-nova.md), Parte B; não visto em loja real depois da restauração).
   - Vai aparecer: a tela das chaves. Se a restauração trouxe a chave antiga, a tela pode dizer que
     está "configurada" **mas o teste vai falhar** (`token_ilegivel`).
   - **Antes de colar qualquer coisa**, confirme que o **endereço de avisos que a tela mostra** começa
     com o ref do projeto **NOVO** (o que você anotou no Passo 2.1). Se mostrar o ref do **antigo**:
     **pare**, a virada não valeu (volte ao Passo 10). A chave iria para o projeto errado.
2. Ela cola a chave nova (copiada da conta dela no Mercado Pago; a tela pede as chaves, a pública e a
   secreta), clica **Salvar** e **Testar conexão**.
   - **Deu certo se:** o teste diz que a conexão está certa. **Isto não prova os avisos**: a própria tela
     diz que o teste não confere o recebimento.
3. **O endereço de avisos (webhook) e a assinatura secreta, NA MESMA ETAPA:** no **painel do Mercado
   Pago**, em Webhooks, a lojista troca o endereço pelo que a **tela das chaves mostra** (o do projeto
   novo) e copia a **"assinatura secreta"** que o Mercado Pago mostra (item G). **De volta à tela das
   chaves**, ela cola essa assinatura no campo **"Senha dos avisos (Chave de notificações)"** e clica
   **Salvar** de novo (a tela salva as duas coisas: `src/components/admin/settings/MercadoPagoSection.tsx:585-592`).
   - **Por que não pode ficar para depois:** a assinatura que veio no banco restaurado está ilegível
     (item B). Campo vazio **mantém a salva**, que é a ilegível, e com ela o webhook responde **erro 500
     antes de checar** e o PIX nunca é confirmado por ele
     (`supabase/functions/webhook-mercadopago/index.ts:71-77`; `supabase/functions/_shared/credenciais-mp.ts:299-316`).
     **Marcar como "conferir":** se o Mercado Pago **gera uma assinatura nova** quando só se troca o
     endereço, ou **mantém a antiga**, não foi visto: cole **a que o painel mostrar naquela hora**.
   - **Deu certo se:** o aviso do Mercado Pago **chega ao projeto novo e passa da assinatura**: o
     programador olha os registros da function `webhook-mercadopago` (só leitura). **Não faça pedido de
     teste numa loja de cliente real.** Se o painel do Mercado Pago tiver um botão de simular
     notificação, use-o (não visto); senão, o **primeiro pagamento real** é acompanhado pelo programador
     nos registros.
   - **Depois desta etapa**, os pagamentos de pedidos que só existem no projeto antigo passam a chegar
     ao novo como "sem pedido" (a lacuna do item A e do T1): **a conferência dos pagamentos vem agora**.
   - **E a conferência de 10 em 10 minutos do projeto novo passa a funcionar de verdade** (Passo 2.9,
     item 4): o programador olha os pedidos "aguardando" da cópia, porque **cliente e lojista podem
     receber aviso duplicado** (item E, último ponto).
4. **O Gmail:** **Ajustes** → **Minha loja** → **E-mail da loja**: Gmail só da loja, senha de app,
   **Salvar** e **Enviar e-mail de teste**.
   - **Deu certo se:** o e-mail de teste aparece em **Enviados** do Gmail.

**Se aparecer diferente:**

| O que apareceu | O que fazer |
|---|---|
| "Esta loja ainda não está preparada" / "este recurso ainda não está disponível" | É do nosso lado (a function `credenciais-mercado-pago` ou a chave de cifra não está no projeto). Mande um print ao programador. |
| O teste diz que a conexão falhou, mas a chave está certa | A chave de cifra **do projeto novo** pode estar errada ou ausente. Programador: só confere se o **nome** do secret existe. |
| O Mercado Pago recusa a chave | A chave é da conta errada ou venceu. Pare e confira a conta. |
| O endereço de avisos que a tela mostra é o do projeto **antigo** | A virada (Passo 10) não aconteceu. **Pare** e não cole nada. |
| O teste está verde, mas os registros mostram o webhook respondendo **500** | A senha dos avisos continua a ilegível: repita o item 3. |

---

## Caminho 3 — mudar de organização (transferência, não é restauração)

**O que faz:** muda **a organização** em que o projeto mora (por exemplo, da organização grátis da Savy
para a organização paga "IKCOUS Lojas"). **O projeto não muda de lugar nem de dados.**

**O que a documentação do Supabase diz que NÃO muda (consultada em 02/12/2026):** os dados, o endereço do
projeto, as chaves de API, a chave de assinatura (JWT), as Edge Functions **e os secrets**, os usuários
e sessões do Auth, as tarefas do `pg_cron`, o Realtime e o Storage (arquivos e pastas). **O que muda:**
tokens do Supabase **limitados à organização antiga** deixam de valer para esse projeto, e apps
autorizados na organização antiga podem precisar ser **autorizados de novo**. A transferência **não tem
"desfazer" de dados** (volta-se transferindo de novo).

**O que exige:** ser **Owner** da organização de origem; ser membro da organização de destino; que nada
bloqueie a troca (conexão com o GitHub, fatura atrasada).

**O passo a passo, tela por tela, está pronto em
[A organização central — 6.3](org-central-supabase.md#63--transferir-a-savy-de-madrugada-tarefa-19-do-plano).**
Não o repita aqui. O essencial:

1. **Antes (programador):** cópia do banco no PC (`copiar-banco`) e fotografia de functions, migrations e
   `cron.job`.
2. **Você:** painel → **Settings** → **General** → **Transfer project** → escolher a organização.
3. **Depois (programador):** a loja abre, `version.json` igual, functions/migrations/tarefas iguais
   à fotografia; gerar de novo o token que fala com esse projeto, se der 401 ou 403
   ([rotação de credenciais](rotacao-credenciais-supabase.md)).

**O que NÃO precisa atualizar:** o app de gestão (D1) **não precisa** mudar nada: o ref e o endereço
são os mesmos. Só vale se o ref mudar (Caminho 2).

**Desfazer:** a mesma tela, transferindo de volta. **Atenção:** pela página de transferência da
documentação do Supabase (consultada em 02/12/2026), **transferir para uma organização grátis REMOVE os
add-ons** do projeto, e transferir de volta **não os restaura**. Para a Savy (hoje numa organização
grátis, indo para a paga), **desfazer** é voltar para a grátis: os add-ons que o projeto tiver ligado
**se perdem** e teriam de ser ligados de novo, com custo (a página não lista quais; o programador
confere no painel). Antes de desfazer, o programador anota os add-ons do projeto.

---

## Reabrir a loja

**Só reabra quando TODAS as caixas abaixo estiverem marcadas.** Cada uma tem **prova**, não
"parece":

- [ ] **Manutenção (Caminho 2):** a prova de que ela está ligada **no projeto novo** foi anotada antes da
      virada (Passo 10) e a vitrine mostrou "Loja em manutenção" depois dela.
- [ ] **Ref novo na frota (Caminho 2):** o PR do Passo 2.3 está na base, e a válvula de nível (Passo 10,
      item 4) foi conferida **para o ref novo**.
- [ ] **Banco:** a loja abre e mostra os produtos certos.
- [ ] **Migrations:** o ledger do banco está igual ao do repositório (o programador mostra a
      conferência de leitura).
- [ ] **Função `nivel_do_banco()`:** existe (consulta do Passo 0 da válvula; item F).
- [ ] **Cobrança:** a chave foi cadastrada **depois da virada** (Passo 11, e a tela mostrava o ref do
      projeto NOVO); o teste de conexão do Mercado Pago está verde, o endereço de avisos aponta para o
      projeto certo **e a assinatura secreta dos avisos foi colada** (o registro da function
      `webhook-mercadopago` mostra o aviso passando, sem erro 500).
- [ ] **Pagamentos do período (o que ENTROU):** a [lista](#a-lista-dos-pagamentos-do-período--a-peça-mais-importante)
      foi feita (Parte 1, passos 3 a 6, e Parte 2) e **o dono decidiu** o que fazer com cada "pagou e não
      tem pedido".
- [ ] **Estornados, contestados ou mudados na lacuna (o que SAIU, grupo 4):** a lista de saídas do
      Mercado Pago (Parte 1, passo 7, **mesmo vazia, com a frase escrita**) e a comparação do programador
      entre o banco de agora e o restaurado (Parte 2) foram feitas, **no Caminho 1 o programador cruzou
      as linhas pendentes de `order_refunds` do banco restaurado com essas saídas** (Passo 1.4), e **o dono
      decidiu** o que fazer com
      cada pedido do grupo 4. Até lá, **nenhum** deles foi enviado nem estornado de novo, e **a lojista
      confirma por escrito** que não despachou nenhum.
- [ ] **Reconciliação:** a saúde da loja diz que rodou nos últimos 15 minutos (item E). **No Caminho 1,
      isso prova que o `RECONCILIACAO_SECRET` foi religado (Passo 1.5-A)**: se o programador esqueceu, é
      este item que trava a reabertura.
- [ ] **Fotos:** a vitrine mostra as fotos, e nenhuma `image_url` guarda o ref antigo (Passo 2.8).
- [ ] **Notificações:** o par VAPID foi refeito e a administradora reinscreveu o aparelho **logo depois da
      virada e antes do item 3 do Passo 11** (Passo 2.10 e fim do Passo 10), ou o programador está
      vigiando o registro até isso acontecer.
- [ ] **E-mail:** o e-mail de teste do Gmail chegou.
- [ ] **A lojista confirmou** que vê os pedidos que ela espera.

Depois: o programador **desliga a manutenção** (`store_config.manutencao = false`, no SQL Editor, como
no roteiro da manutenção). **Nada de pedido de teste em loja de cliente real**: o que prova a cobrança
é o "Testar conexão" verde e o aviso do Mercado Pago chegando nos registros. O primeiro pedido real
depois da reabertura é **acompanhado pelo programador**, até virar "pago".

---

## Se aparecer diferente

| O que apareceu | O que quer dizer | O que fazer |
|---|---|---|
| O painel do Supabase **não tem** a aba **Backups**, ou só mostra "upgrade" | Plano grátis: não há restauração pelo painel | **Pare.** Use a cópia do PC (`copiar-banco`) ou do cofre das lojas. Subir para o Pro é decisão de dinheiro do dono. |
| O botão de restaurar está desabilitado, ou diz que o projeto não tem cópia física | O projeto não tem cópia física ligada: não dá para "Restore to a new project" | **Pare.** Use a restauração manual (cofre do PC). Peça ao programador e leia o item sobre a chave-raiz do Vault: nesse caminho, o Vault vem **ilegível**. |
| O projeto fica "restaurando" por muito mais tempo do que o programador previu | Banco grande | **Espere**, sem clicar de novo e sem pedir outra restauração. A documentação não dá prazo. Se passar de duas horas, mande um print ao programador. |
| O projeto novo aparece, mas **sem nenhuma function** | **Esperado** | Siga o Passo 2.6 (e o 2.3 antes dele). |
| Um workflow recusa o projeto novo ("loja desconhecida") | O ref novo ainda não está no cadastro da frota | Passo 2.3. |
| A loja **abre, mas o pagamento não cobra** ("não consegui cobrar") | Esperado no Caminho 2: a chave de cifra é nova (item B) | Passo 11 (depois da virada, Passo 10). |
| A loja **vende, mas o PIX nunca vira "pago"** | A reconciliação aponta para o projeto antigo, ou o aviso do Mercado Pago vai para o antigo (itens E e G) | **Feche a loja** (manutenção) e chame o programador. Os pagamentos desse tempo entram na lista dos pagamentos do período. |
| O aviso **"Pagamento aprovado sem pedido"** apareceu no celular da lojista | O Mercado Pago avisou um pagamento aprovado e o pedido não está no banco (item A) | Não crie pedido nem devolva dinheiro. Anote o número que o aviso mostra (`#XXXXXX`) e vá à lista dos pagamentos do período. |
| A lojista diz que **já devolveu o dinheiro** (ou que o pedido **já foi enviado ou cancelado**), mas o painel da loja mostra o pedido pago e "em preparo" | O banco voltou ao backup e **perdeu o estorno ou a mudança** feitos na lacuna (item A, "dinheiro que SAIU") | **Não envie e não devolva de novo.** Anote o `#XXXXXX` e leve ao **grupo 4** da Parte 2 dos pagamentos do período: o dono decide. |
| A válvula de nível "liga", mas a loja **não fecha** nunca | A função `nivel_do_banco()` não existe (item F) | Parte do Passo 1.5 (programador). |
| Os clientes **param de receber notificação** | O par VAPID foi trocado (item D) | Esperado: peça aos clientes que reabram o app e liguem as notificações. |
| O **login por e-mail** não envia código | O Gmail da loja não abre com a chave nova, e a loja não tem `SMTP_USER` nos secrets (item C) | Recadastre o Gmail (Passo 11, item 4). |
| A vitrine mostra produtos **sem foto** | Os arquivos do Storage não vieram | Passo 1.7 ou 2.8. |

## Como desfazer

| O que foi feito | Como desfazer |
|---|---|
| **Caminho 1** (restaurou o mesmo projeto) | **Não tem "desfazer" direto**: o banco de antes foi substituído. O que existe: a **cópia do Passo 0.3** (o programador pode devolver linhas dela, uma tabela por vez, com decisão do dono) ou, se foi feito, o projeto novo do Passo 0.3. Por isso o Passo 0.3 é obrigatório. |
| **Caminho 2** (projeto novo) | **O projeto antigo está intacto.** Voltar = repetir o Passo 10 ao contrário: caderneta, token, Vercel, válvula de nível e app de gestão **apontando para o ref antigo** (o cadastro da frota do Passo 2.3 pode ficar: só acrescentou um alvo). Pedidos feitos no projeto novo **depois da virada** têm de ser levados de volta, **à mão, pelo programador, com a sua decisão**. O projeto novo **não se apaga** sem a sua decisão. |
| **Caminho 3** (transferência) | Transferir de volta pela mesma tela. Dados, endereço e chaves não mudam em nenhum sentido ([org-central 6.3](org-central-supabase.md#63--transferir-a-savy-de-madrugada-tarefa-19-do-plano)). |
| **Conferência segurada (Passo 1.2-A)** e o dono desistiu, ou a restauração falhou | Se o dono **desistiu**, o **programador** faz o Passo 1.5-A **já**, repondo o valor do Vault atual. Se a restauração **falhou**, **antes** de religar ele confirma que o banco é o de antes **por um pedido que nasceu depois do backup** (o mais recente da cópia do Passo 0.3, criado pelo menos 1 hora depois de T0: o mesmo `id` e o mesmo `payment_status` têm de estar no banco que está no ar), e **nunca pela data dos pedidos**, porque a varredura que expira pedidos volta com o banco restaurado e carimba datas novas nele também (detalhe no Passo 1.2-A). Se o pedido não está lá, ou a cópia não tem pedido assim, ou não der para confirmar, trata como restaurado: faz o Passo 1.4 **primeiro**, porque religar sem ele pode reenviar uma devolução já concluída (devoluções enviadas há pelo menos 24 horas podem já estar sem a chave anti-duplicação do Mercado Pago), depois o Passo 1.5 (migrations), e só então o 1.5-A. Sem religar a conferência fica respondendo 503 a cada 10 minutos e o PIX pago cujo aviso se perdeu nunca vira "pago". |
| **Manutenção ligada** | `UPDATE public.store_config SET manutencao = false WHERE id = 1` (programador, no SQL Editor). |
| **Chaves do Mercado Pago recadastradas** | A lojista cadastra de novo. A chave de cifra **antiga** só existe no projeto velho: **não há como a recuperar**. |
| **Par VAPID novo** | Não volta ao anterior. Os clientes reinscrevem. |

---

## O que veio de leitura e NÃO de tela real

**Nada deste texto foi rodado em loja real nem em projeto Supabase real.**

- **Leitura de código do repositório:** os itens A a H (cada um com `arquivo:linha`), e as ordens do
  Caminho 2 (o cadastro da frota antes dos workflows, a virada antes das chaves do Mercado Pago).
- **Leitura da documentação oficial do Supabase (02/12/2026):** o que cada caminho leva ou deixa; o
  `pg_cron` que começa a rodar na hora; a chave-raiz do Vault que vem no caminho oficial e **não** vem na
  cópia lógica; o que a transferência mantém.
- **Leitura dos documentos do app de gestão (somente leitura, nada alterado):** `ARQUITETURA.md`
  (linhas 51-55, 189-199 e 354) e `COFRE-DAS-LOJAS.md` (seção "Runbook — restaurar num projeto
  Supabase novo").
- **NÃO visto em tela:** os nomes exatos de menu e botão do Supabase, do Mercado Pago e do app de
  gestão; quanto tempo demora uma restauração; o que o painel do Mercado Pago mostra na lista de
  pagamentos (se tem a "referência externa"); o efeito de trocar o par VAPID em aparelho real; e se o
  `pg_cron` do projeto novo mesmo roda na hora (a documentação diz que sim; um texto de comunidade
  diz o contrário).
- **Também NÃO verificado (a parte "dinheiro que SAIU"):** se o painel do Mercado Pago lista devolvidos e
  contestações com filtro de data; se o Mercado Pago mesmo **não reenvia** o aviso de estorno depois de o
  banco voltar no tempo (inferência do código); se todo caminho que muda um pedido carimba `updated_at`
  (só li a função `update_order_status_atomic`); se a inscrição nova da administradora de fato grava uma
  linha nova em `push_subscriptions` (só li a criação da tabela); e o texto real do relatório do `segredos-da-loja` num banco restaurado (lido no
  código, nunca rodado); se a conferência "só dígitos" do estorno (`idEhClassico`) cobre **todos** os
  pagamentos antigos e desde quando a Orders API vale para todo PIX e cartão (a data de 26/09/2026 é da
  coordenação, não conferi); se `supabase secrets unset`/`set` é o caminho certo neste projeto e se o segredo
  tirado **sobrevive** à restauração (o repositório só documenta o painel e `secrets list`); quanto
  tempo a function leva para enxergar a mudança do `RECONCILIACAO_SECRET`; e o efeito de `concluir_estorno`
  em loja real (li o corpo, não rodei). **Nenhuma consulta SQL foi escrita nem rodada**: este roteiro só diz o que
  listar.
- **Ensaio pendente:** o próprio `COFRE-DAS-LOJAS.md` diz que **a restauração completa num projeto
  novo ainda não foi ensaiada**. Este roteiro também não. **Primeiro ensaio: sempre num projeto
  descartável, com o programador.**

## Fontes consultadas

Todas de documentação pública do Supabase, consultadas em **02/12/2026**:

- Restore to a new project: `supabase.com/docs/guides/platform/clone-project`
- Backups (restauração pelo painel e PITR): `supabase.com/docs/guides/platform/backups`
- Restore Dashboard backup (restauração manual, o que não vem): `supabase.com/docs/guides/platform/migrating-within-supabase/dashboard-restore`
- Backup and Restore using the CLI (a chave-raiz nas restaurações lógicas): `supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore`
- Project transfer: `supabase.com/docs/guides/platform/project-transfer` e
  `supabase.com/docs/guides/platform/project-transfer/what-changes`

Veja também: [A organização central do Supabase](org-central-supabase.md) ·
[A caderneta muda de banco](caderneta-muda-de-banco.md) ·
[Modo manutenção da loja](modo-manutencao-da-loja.md) ·
[A válvula de nível e o app instalado](valvula-de-nivel-e-o-app-instalado.md) ·
[Ligar uma loja nova](ligar-loja-nova.md) ·
[Produção — fonte única](producao-unica-fonte.md) ·
[Rotação de credenciais do Supabase](rotacao-credenciais-supabase.md).
