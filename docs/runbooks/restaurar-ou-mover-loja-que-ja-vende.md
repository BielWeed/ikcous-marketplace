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
- **Você ainda não sabe quais pedidos foram pagos desde o backup.** Primeiro faça a
  [lista dos pagamentos do período](#a-lista-dos-pagamentos-do-período--a-peça-mais-importante), depois
  restaure.
- **É sexta-feira ou semana de promoção.** A casa já escolhe hora calma e nunca sexta para mexer em
  banco de loja ([a caderneta muda de banco](caderneta-muda-de-banco.md)), e a conferência dos
  pagamentos precisa de um dia de calma.

## O que NUNCA fazer

1. **Nunca `supabase db push`.** O histórico de migrations deste repositório e o do banco divergiram
   (`AGENTS.md:255`). Migration se aplica pelo portão da casa, uma por vez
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
- Esse aviso só nasce quando chega uma notificação **nova** do Mercado Pago. Pagamento aprovado
  **antes** da restauração e cuja notificação já foi entregue e respondida **não gera aviso nenhum**.
- A conferência automática de 10 em 10 minutos **só olha pedidos que existem no banco**
  (`supabase/functions/reconciliar-pagamentos/index.ts:866`, que chama `pagamentos_a_reconciliar()`,
  hoje definida em `supabase/migrations/20261349000000_o_pedido_entregue_antes_da_confirmacao_entra_na_reconciliacao.sql:99-141`).
  Mesmo para pedido que existe, ela só alcança pedidos cujo vencimento foi há no máximo 24 horas (PIX)
  ou 14 dias (cartão): um PIX cujo pedido venceu há mais de um dia **não é achado** por ela.
- **Não há, no código, nenhuma consulta de pagamentos por período.** A única busca no Mercado Pago é
  por pedido (`external_reference`, `supabase/functions/_shared/mercadopago.ts:183-184`).

**Conclusão:** depois de restaurar, **o passo de conferir o painel do Mercado Pago é obrigatório e
manual.** Ele está em [A lista dos pagamentos do período](#a-lista-dos-pagamentos-do-período--a-peça-mais-importante).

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

**Conclusão:** num projeto **novo**, a lojista **tem de digitar de novo** a chave do Mercado Pago e a
senha de app do Gmail. **Não existe atalho.** No mesmo projeto (Caminho 1), o secret continua e o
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

## A lista dos pagamentos do período — a peça mais importante

**Para que serve:** descobrir quem **pagou no Mercado Pago** entre a hora do backup e a hora da
restauração, e **não tem pedido** no banco restaurado.

**Duas horas a anotar, antes de começar:**

- **T0** = a hora do backup (ou do ponto escolhido) que você vai usar.
- **T1** = a hora em que a restauração terminar e a loja voltar.

A "lacuna" é tudo que aconteceu entre T0 e T1. **O ideal é ainda ter o banco de agora** (a cópia do
Passo 3 do Caminho 1, ou o projeto antigo do Caminho 2): é ele que tem a lista dos pedidos da lacuna.

### Parte 1 — o que VOCÊ faz (no painel do Mercado Pago, no Chrome)

1. **Abra o painel do Mercado Pago da lojista**, na conta da loja (quem entra é a lojista ou você,
   com a senha dela, na sua tela; nunca na conversa).
   - Vai aparecer: o painel da conta. *(Nome exato das telas **não visto**: o Mercado Pago muda isso
     com frequência.)*
2. **Procure a lista de pagamentos recebidos** (algo como "Atividade" ou "Cobranças/Pagamentos").
3. **Filtre pela data**, de **T0** até **T1** (acrescente uma folga de 1 hora para cada lado), e
   deixe só os **aprovados**.
4. **Para cada pagamento aprovado**, anote: **data e hora, valor, e a "referência externa"** (o
   identificador do pedido, se a tela mostrar).
   - Vai aparecer: uma lista. A referência externa é o **código longo do pedido** (o `external_reference`
     que o app manda ao Mercado Pago: `supabase/functions/_shared/mercadopago.ts:184`).
   - O **número que a lojista vê no painel** (por exemplo `#A1B2C3`) é o **fim** desse código: `#` mais
     os **6 últimos caracteres** do código do pedido, em maiúsculas
     (`supabase/functions/_shared/pedido.ts:26-27` e `src/lib/numero-do-pedido.ts:13`).
5. **Compare com os pedidos da loja:** no painel da loja, abra **Pedidos** e procure cada número.
   - **Deu certo se:** todo pagamento aprovado da lista tem um pedido **pago** na loja.
   - **Pagamento aprovado sem pedido** = problema. Anote e vá para a [Parte 2](#parte-2--o-que-o-programador-faz-sql-só-leitura).
6. **Anote também** os pedidos que **existem** na loja, mas estão como "aguardando pagamento", e o
   Mercado Pago diz **aprovado**. A conferência automática só alcança 24 horas atrás (PIX): lacuna maior
   que isso **não se resolve sozinha**.

**Se aparecer diferente:**

| O que apareceu | O que fazer |
|---|---|
| A lista do Mercado Pago não mostra a "referência externa" | Compare pelo **valor e pelo horário** e pelo e-mail/nome do pagador, com o programador. Não chute: pagamento de mesmo valor é comum. |
| Aparecem pagamentos de **outra** loja ou de teste | Pare: a conta do Mercado Pago pode ser a errada. Mande um print. |
| Há muitos pagamentos (mais de umas dezenas) | Não faça sozinho: peça ao programador a consulta pela API, só de leitura. |
| Um pagamento aprovado **não tem pedido** | Não crie pedido à mão e **não devolva o dinheiro** sem decidir: o dono decide se devolve ou refaz o pedido com o cliente (D18). |

### Parte 2 — o que o PROGRAMADOR faz (SQL, só leitura)

**PEÇA AO PROGRAMADOR:** "lista dos pedidos criados e dos pagamentos confirmados entre T0 e T1, **no
banco de agora** (a cópia ou o projeto antigo), para comparar com o banco restaurado". Ele roda uma
consulta de **leitura** no **SQL Editor** do Supabase do banco que **ainda tem a lacuna**, sobre a tabela
`marketplace_orders` (campos `id`, `created_at`, `payment_status`, `paid_at`, `gateway_payment_id`,
`total`), e devolve **só** o número do pedido, o valor e o estado. **Dado de cliente** (nome, e-mail,
endereço) **não** vai para a conversa.

Depois ele cruza com a sua lista do Mercado Pago e entrega três grupos:

1. **Pago no Mercado Pago, existe no banco restaurado:** nada a fazer.
2. **Pago no Mercado Pago, o pedido existe no banco restaurado mas está "aguardando":** o programador
   confere se a conferência automática (a cada 10 min) ainda alcança; se não, é caso para ele
   confirmar o pagamento **pela função de confirmação da casa**, nunca editando a linha.
3. **Pago no Mercado Pago, o pedido NÃO existe:** vai para o dono decidir (devolver ou refazer).

**Registro:** guarde a lista final **fora do repositório** (ela tem valor e horário de cliente real).

## A ordem inteira, de uma vez

A ordem de cima para baixo. **Cada passo só começa quando o anterior deu certo.** Os caminhos 1 e 2
usam partes diferentes dela:

| # | O quê | Caminho 1 | Caminho 2 |
|---|---|---|---|
| 0 | Anotar T0, fechar a loja (manutenção), cópia do banco de agora | sim | sim |
| 1 | **Banco**: restaurar | sim (no mesmo projeto) | sim (para projeto novo) |
| 2 | **Migrations**: o que o ledger diz que falta | sim | sim |
| 3 | **Secrets e a chave de cifra** das functions | já estão | **refazer** |
| 4 | **Functions**: publicar | já estão | **refazer** |
| 5 | **Auth** (endereços de login, e-mail) | já estão | **refazer** |
| 6 | **Storage**: as fotos | **reenviar o que faltar** | **reenviar tudo** |
| 7 | **Vault e a reconciliação** | confira | **refazer a URL e a senha** |
| 8 | **VAPID** (notificações no celular) | já estão | **refazer** |
| 9 | **Recadastro das chaves do Mercado Pago** (e do Gmail) + endereço de avisos | só se faltar | **obrigatório** |
| 10 | **Endereço da loja** (porteiro, frota, gestão, Vercel) | não muda | **obrigatório** |
| 11 | **Conferir os pagamentos do período** | obrigatório | obrigatório |
| 12 | **Reabrir a loja** | sim | sim |

## Preparação — igual para os dois caminhos

### Passo 0.1 — Anote as horas e avise a lojista

1. Escreva num papel: **T0** (hora do backup que vai usar) e a hora em que você começou.
2. **Avise a lojista** (por fora, WhatsApp): "vamos fechar a loja por algumas horas; pedidos feitos
   depois de [T0] podem precisar ser refeitos com você".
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
  **de novo logo depois do Passo 1 do Caminho 1**.
- **Se aparecer diferente:** a loja continua vendendo depois de ligar a manutenção (a migration
  `20261600000000` não está no banco). Pare e fale com o programador: ele decide se fecha o endereço
  de outra forma.

### Passo 0.3 — Faça uma cópia do banco de agora

Mesmo com o banco quebrado, **uma cópia do que existe hoje** é a única forma de descobrir quem pagou na
lacuna. Duas formas:

- **Pelo PC do dono:** `node scripts/frota/copiar-banco.mjs --loja <nome no lojas.json> --aplicar`
  (precisa do Docker Desktop ligado e do CLI do Supabase logado; passo a passo em
  [A organização central](org-central-supabase.md#a-cópia-do-banco-no-pc-copiar-banco)). Os arquivos
  vão para `%LOCALAPPDATA%\ikcous\copias\` e **têm dado de cliente**: não saem do PC.
- **No Caminho 1, a alternativa oficial:** restaurar **primeiro para um projeto novo** (a documentação
  do Supabase recomenda isto para guardar o estado atual). Custa um projeto a mais, por pouco tempo
  (decisão de dinheiro: é do dono).

- **Deu certo se:** o comando diz `SIM: cópia do banco de ... gravada:` e mostra dois arquivos com
  tamanho. **Se disser `NÃO`:** a tabela dessa seção do `org-central-supabase.md` explica cada
  mensagem. **Não siga** sem a cópia.

---

## Caminho 1 — voltar o banco no tempo, no mesmo projeto

**O que faz:** troca o banco da loja pelo estado de um backup (ou de uma hora exata, se o PITR estiver
ligado). O projeto **fica inacessível** durante a operação (`Backups`, documentação do Supabase).
**As functions, os secrets, o endereço e as chaves não mudam.**

**Antes de começar, confira:**

- Os [Passos 0.1 a 0.3](#preparação--igual-para-os-dois-caminhos).
- O **plano** do projeto: pela documentação do Supabase, o backup diário pelo painel é do plano Pro ou
  acima (7 dias no Pro). **A documentação não descreve restauração pelo painel no plano grátis.** Para
  escolher uma **hora exata**, só com o PITR ligado (e ligar o PITR **para** os backups diários).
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

### Passo 1.3 — Confirmar e esperar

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

### Passo 1.5 — Migrations (programador)

O ledger voltou ao ponto do backup. **PEÇA AO PROGRAMADOR:**

1. Rodar a conferência de leitura (`conferir-banco-da-loja.yml`, só leitura) para listar o que **falta**.
2. Aplicar as que faltam **uma por vez, pelo portão da casa** (`aplicar-migrations.yml`, com a revisão do
   risco certo), **nunca** com `supabase db push` e **nunca** colando SQL.
3. **Provar** a função da válvula de nível (item F acima), com a consulta do Passo 0 de
   [a válvula de nível e o app instalado](valvula-de-nivel-e-o-app-instalado.md).

- **Deu certo se:** a conferência diz que todas estão no ledger e a função `nivel_do_banco()` existe.
- **Atenção:** se alguma migration que faltava **mexe em dado existente**, pare: isso é decisão do dono.

### Passo 1.6 — Secrets, functions e Auth (programador, só conferir)

No Caminho 1 o projeto é o mesmo. **PEÇA AO PROGRAMADOR** para **só conferir**: a lista dos **nomes** dos
secrets (nunca os valores), as functions publicadas e a versão do front no ar (`version.json`).
- **Se a restauração for de um backup anterior ao cadastro do Mercado Pago ou do Gmail:** o banco
  restaurado **não tem** a chave. Vá ao [Passo 9](#passo-9--recadastrar-as-chaves-do-mercado-pago-e-do-gmail).

### Passo 1.7 — Fotos (Storage)

A restauração **não restaura arquivos** (Supabase). O que foi **enviado depois** do backup continua lá;
o que foi **apagado depois** do backup **não volta**. Os registros (a lista de arquivos) voltam ao
ponto do backup e podem apontar para arquivos que já não existem, ou ignorar arquivos que existem.
**PEÇA AO PROGRAMADOR:** comparar os registros com os arquivos reais dos três buckets que o app usa
(`products`, `banners` e `devolucoes`, o último **privado**, `supabase/migrations/20261175000000_a_devolucao_nasce_no_pedido.sql:121`).
**Fotos privadas (`devolucoes`) não têm cópia no cofre do PC.**

### Passo 1.8 — Vault e reconciliação

Como o projeto é o mesmo e o Vault voltou junto, a URL e a senha **são as do projeto certo**. **PEÇA AO
PROGRAMADOR:** provar que a conferência está rodando (a saúde da loja diz que a reconciliação rodou nos
últimos 15 minutos).

### Depois do Passo 1.8

Seguem os passos 11 e 12, em comum com o Caminho 2: [conferir os pagamentos do período](#a-lista-dos-pagamentos-do-período--a-peça-mais-importante)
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
   qualquer outra coisa.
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

### Passo 2.3 — Migrations

Igual ao [Passo 1.5](#passo-15--migrations-programador), **no projeto novo**. O instalador `banco` **não** se
usa: ele recusa banco já instalado.

### Passo 2.4 — Secrets e a chave de cifra (programador)

**PEÇA AO PROGRAMADOR:** gravar os secrets das functions no projeto novo **com a autorização da
organização** (o `segredos-da-loja.mjs`: primeiro em modo **plano**, sem `--aplicar`, para ler o que ele faria; só depois, se o plano estiver certo, com `--aplicar`):

- Ele **cria uma chave de cifra nova** (`MP_CHAVES_ENCRYPTION_KEY`), porque a antiga não sai do projeto
  velho. **Isso é o esperado.** Depois dessa gravação, as chaves do Mercado Pago e do Gmail que vieram no
  banco **não abrem mais** (item B). A loja fica **sem cobrar** até o Passo 9.
- **Não rode o `segredos-da-loja` para o Vault/VAPID antes de ler os Passos 2.8 e 2.9**: ele recusa com
  "estado incoerente" quando o banco veio com um dos lados e o projeto não.
- **Deu certo se:** o relatório lista os nomes como criados e a conferência final acha os nomes.

### Passo 2.5 — Functions

**PEÇA AO PROGRAMADOR:** publicar as functions da loja no projeto novo (o passo `functions` do
[ligar loja nova](ligar-loja-nova.md) e [edge functions por loja](producao-unica-fonte.md)), **com a
flag de autenticação certa de cada uma**: uma function publicada com a configuração errada derrubou o
código de login por e-mail antes.
- **Deu certo se:** a lista das functions do projeto novo é igual à do antigo.

### Passo 2.6 — Auth (endereços de login, e-mail, gancho)

Os **ajustes do Auth não são copiados** (documentação). **PEÇA AO PROGRAMADOR:** repetir o passo `login` do
[ligar loja nova](ligar-loja-nova.md) (endereços de login e gancho de e-mail, **conferindo os valores
atuais no projeto antigo antes**) e medir como em
[E-mail do login por loja](producao-unica-fonte.md).
- **Deu certo se:** o login por e-mail e o login normal funcionam num aparelho de teste, **sem** usar a
  conta de um cliente real.

### Passo 2.7 — Fotos (Storage)

**Os arquivos não vêm.** **PEÇA AO PROGRAMADOR:**

1. Listar os arquivos dos três buckets (`products`, `banners`, `devolucoes`) **no projeto antigo**.
2. **Fotos públicas:** copiar para o projeto novo **mantendo o mesmo caminho e o mesmo bucket** (a
   documentação do Supabase aponta o CLI ou o script que ela traz).
3. **Fotos privadas (`devolucoes`):** só se o projeto antigo ainda existir. O cofre do PC **não** as
   copia.
4. Conferir uma foto de produto no endereço público do projeto novo.
- **Deu certo se:** a contagem de arquivos bate e um produto aparece **com a foto** (o administrador consegue ver a loja em manutenção).
- **Se faltar:** a loja abre com "foto quebrada" no produto, não com erro de venda. **Não reabra** sem
  isso se a loja depende de foto.

### Passo 2.8 — Vault e a reconciliação (programador)

Por causa da documentação ("Restore to a new project" leva a chave-raiz), **o Vault vem legível**, com
a `reconciliacao_url` do **projeto antigo**. **PEÇA AO PROGRAMADOR:**

1. **Conferir** o nome (não o valor) dos itens do Vault.
2. **Trocar no Vault do projeto novo**: a `reconciliacao_url` para a function `reconciliar-pagamentos`
   **do projeto novo**, e a `reconciliacao_secret` para um valor **novo**, **o mesmo** do secret
   `RECONCILIACAO_SECRET` das functions do projeto novo. **O script de segredos não faz isto** (item E);
   o programador usa o caminho que ele já descreve ("apagar o que existe e rodar de novo"), sabendo
   que isso **muda a senha** da chamada.
3. **Provar** (≈15 min depois) que a reconciliação **rodou** pelo projeto novo (a saúde da loja diz).
- **Se for cópia manual (sem a chave-raiz):** o Vault vem **ilegível**. O programador **recria** os
  segredos do Vault do zero (a `reconciliacao_*` e o `otp_trigger_secret`, se a loja ainda o usa) e não
  promete que dado cifrado antigo abra.
- **Deu certo se:** a saúde da loja diz que a reconciliação rodou **e** o projeto **antigo** deixou de
  receber a chamada.

### Passo 2.9 — VAPID (notificações no celular)

**PEÇA AO PROGRAMADOR:** repetir o passo de chaves VAPID de
[produção — fonte única](producao-unica-fonte.md): a pública que veio no banco (`store_config`) **não tem a
privada** (item D). O caminho possível é **gerar um par novo** e gravar a pública nova na coluna
(**decisão humana**, escrita no `segredos-da-loja.mjs:432-435`). **Efeito:** os clientes têm de ligar
as notificações de novo. **Avise a lojista.** Se não houver urgência, **deixe para depois** da loja
vender: a falta de push não impede venda.

### Passo 2.10 — Os passos 9 e 10 (as chaves do Mercado Pago e o endereço)

Os dois estão logo abaixo, como seções próprias. **No Caminho 2, os dois são obrigatórios.**

---

## Passo 9 — Recadastrar as chaves do Mercado Pago e do Gmail

Quem faz: **a lojista**, com a sua ajuda, **na tela dela**. **Nunca** você nem o programador digitam as
chaves.

1. **A lojista entra no painel da loja** (já no projeto novo) e vai em: **Ajustes** → **Pagamentos** →
   **Mercado Pago** → **Avançado: chaves do Mercado Pago** → **Suas chaves** (caminho do roteiro
   [ligar loja nova](ligar-loja-nova.md), Parte B; não visto em loja real depois da restauração).
   - Vai aparecer: a tela das chaves. Se a restauração trouxe a chave antiga, a tela pode dizer que
     está "configurada" **mas o teste vai falhar** (`token_ilegivel`).
2. Ela cola a chave nova (copiada da conta dela no Mercado Pago), clica **Salvar** e **Testar conexão**.
   - **Deu certo se:** o teste diz que a conexão está certa.
3. **O endereço de avisos (webhook):** no **painel do Mercado Pago**, em Webhooks, a lojista troca o
   endereço pelo que a **tela das chaves mostra** (o do projeto novo) e confere a "assinatura secreta"
   que o Mercado Pago gera (item G).
   - **Deu certo se:** o aviso do Mercado Pago **chega ao projeto novo**: o programador olha os
     registros da function `webhook-mercadopago` (só leitura). **Não faça pedido de teste numa loja de
     cliente real.** Se o painel do Mercado Pago tiver um botão de simular notificação, use-o (não visto);
     senão, o **primeiro pagamento real** é acompanhado pelo programador nos registros.
4. **O Gmail:** **Ajustes** → **Minha loja** → **E-mail da loja**: Gmail só da loja, senha de app,
   **Salvar** e **Enviar e-mail de teste**.
   - **Deu certo se:** o e-mail de teste aparece em **Enviados** do Gmail.

**Se aparecer diferente:**

| O que apareceu | O que fazer |
|---|---|
| "Esta loja ainda não está preparada" / "este recurso ainda não está disponível" | É do nosso lado (a function `credenciais-mercado-pago` ou a chave de cifra não está no projeto). Mande um print ao programador. |
| O teste diz que a conexão falhou, mas a chave está certa | A chave de cifra **do projeto novo** pode estar errada ou ausente. Programador: só confere se o **nome** do secret existe. |
| O Mercado Pago recusa a chave | A chave é da conta errada ou venceu. Pare e confira a conta. |

---

## Passo 10 — O endereço da loja (só no Caminho 2)

Até aqui, **os clientes continuam sendo atendidos pelo projeto antigo** (ou por nenhum, se a manutenção
estiver ligada). A virada é trocar **onde o endereço da loja aponta**. **PEÇA AO PROGRAMADOR**, em
ordem, e **uma peça por vez**:

1. **Caderneta do porteiro** (`public.frota_lojas`: `project_ref`, `supabase_url`, `publishable_key`):
   pelo caminho que a casa já usa (o roteiro [a caderneta muda de banco](caderneta-muda-de-banco.md) mostra
   o procedimento seguro: copiar, **conferir**, trocar). **Nunca** editar à mão sem a prova.
2. **Cadastro da frota** deste repositório: `scripts/frota/lojas.json`, `canais-de-backend.json` e os
   workflows gerados (`node scripts/frota/lojas-nos-workflows.cjs --escrever`), por **PR**, com revisão
   (`scripts/frota/lojas.json:2` explica o que é gerado).
3. **Segredo do token de gestão** da loja (o NOME em `segredoDoToken`): o token da conta/organização
   onde o projeto novo mora.
4. **Vercel:** medir se o JavaScript publicado da loja ainda carrega o endereço do projeto antigo
   (como no passo 1.4 do roteiro da caderneta). Se carregar, trocar `VITE_SUPABASE_URL` e a chave
   pública **numa publicação separada, medida**, pelo portão de sempre
   (`node scripts/frota/publicar-release.mjs …`), como no passo 2.10 do mesmo roteiro.
5. **App de gestão (Cloudflare, D1):** na tela **Lojas**, **trocar o endereço** da loja pelo do projeto
   novo e a **chave pública** do projeto novo. Isto **gera uma chave de envio nova**, volta ao envio
   simulado e a loja fica "aguardando sua aprovação" (item H). O programador **instala o hash novo** no
   banco da loja (`instalar-chave-da-loja.yml`, com `substituir` e `expected_sha`).
   *(O nome exato dos botões não foi visto; só se leu o repositório do app de gestão, **sem alterá-lo**.)*
6. **Medir** (ver abaixo).

**Deu certo se:**

- `node scripts/frota/conferir-frota.mjs --sha <sha completo> --vercel` mostra a loja com a caderneta
  respondendo (`hit`);
- o endereço da loja abre e a vitrine mostra os produtos **do projeto novo**;
- o app de gestão mostra a loja com `hashInstalado` verdadeiro e o envio simulado ok.

**Se aparecer diferente:** a vitrine abre com os **dados do projeto antigo**. Pare: o porteiro está
lendo uma caderneta antiga (guardada por até 1 hora em instâncias já quentes). **Não** reabra a loja
nem refaça a cópia: espere o prazo e meça de novo.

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

**Desfazer:** a mesma tela, transferindo de volta.

---

## Reabrir a loja

**Só reabra quando TODAS as caixas abaixo estiverem marcadas.** Cada uma tem **prova**, não
"parece":

- [ ] **Banco:** a loja abre e mostra os produtos certos.
- [ ] **Migrations:** o ledger do banco está igual ao do repositório (o programador mostra a
      conferência de leitura).
- [ ] **Função `nivel_do_banco()`:** existe (consulta do Passo 0 da válvula; item F).
- [ ] **Cobrança:** o teste de conexão do Mercado Pago está verde **e** o endereço de avisos aponta
      para o projeto certo (Passo 9).
- [ ] **Pagamentos do período:** a [lista](#a-lista-dos-pagamentos-do-período--a-peça-mais-importante) foi
      feita e **o dono decidiu** o que fazer com cada "pagou e não tem pedido".
- [ ] **Reconciliação:** a saúde da loja diz que rodou nos últimos 15 minutos (item E).
- [ ] **Fotos:** a vitrine mostra as fotos.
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
| O projeto novo aparece, mas **sem nenhuma function** | **Esperado** | Siga o Passo 2.5. |
| A loja **abre, mas o pagamento não cobra** ("não consegui cobrar") | Esperado no Caminho 2: a chave de cifra é nova (item B) | Passo 9. |
| A loja **vende, mas o PIX nunca vira "pago"** | A reconciliação aponta para o projeto antigo, ou o aviso do Mercado Pago vai para o antigo (itens E e G) | **Feche a loja** (manutenção) e chame o programador. Os pagamentos desse tempo entram na lista dos pagamentos do período. |
| O aviso **"Pagamento aprovado sem pedido"** apareceu no celular da lojista | O Mercado Pago avisou um pagamento aprovado e o pedido não está no banco (item A) | Não crie pedido nem devolva dinheiro. Anote o número que o aviso mostra (`#XXXXXX`) e vá à lista dos pagamentos do período. |
| A válvula de nível "liga", mas a loja **não fecha** nunca | A função `nivel_do_banco()` não existe (item F) | Parte do Passo 1.5 (programador). |
| Os clientes **param de receber notificação** | O par VAPID foi trocado (item D) | Esperado: peça aos clientes que reabram o app e liguem as notificações. |
| O **login por e-mail** não envia código | O Gmail da loja não abre com a chave nova, e a loja não tem `SMTP_USER` nos secrets (item C) | Recadastre o Gmail (Passo 9, item 4). |
| A vitrine mostra produtos **sem foto** | Os arquivos do Storage não vieram | Passo 1.7 ou 2.7. |

## Como desfazer

| O que foi feito | Como desfazer |
|---|---|
| **Caminho 1** (restaurou o mesmo projeto) | **Não tem "desfazer" direto**: o banco de antes foi substituído. O que existe: a **cópia do Passo 0.3** (o programador pode devolver linhas dela, uma tabela por vez, com decisão do dono) ou, se foi feito, o projeto novo do Passo 0.3. Por isso o Passo 0.3 é obrigatório. |
| **Caminho 2** (projeto novo) | **O projeto antigo está intacto.** Voltar = repetir o Passo 10 ao contrário: caderneta, cadastro da frota, token, Vercel e app de gestão **apontando para o ref antigo**. Pedidos feitos no projeto novo **depois da virada** têm de ser levados de volta, **à mão, pelo programador, com a sua decisão**. O projeto novo **não se apaga** sem a sua decisão. |
| **Caminho 3** (transferência) | Transferir de volta pela mesma tela. Dados, endereço e chaves não mudam em nenhum sentido ([org-central 6.3](org-central-supabase.md#63--transferir-a-savy-de-madrugada-tarefa-19-do-plano)). |
| **Manutenção ligada** | `UPDATE public.store_config SET manutencao = false WHERE id = 1` (programador, no SQL Editor). |
| **Chaves do Mercado Pago recadastradas** | A lojista cadastra de novo. A chave de cifra **antiga** só existe no projeto velho: **não há como a recuperar**. |
| **Par VAPID novo** | Não volta ao anterior. Os clientes reinscrevem. |

---

## O que veio de leitura e NÃO de tela real

**Nada deste texto foi rodado em loja real nem em projeto Supabase real.**

- **Leitura de código do repositório:** os itens A a H (cada um com `arquivo:linha`).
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
