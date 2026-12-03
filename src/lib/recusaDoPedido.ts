/**
 * Classifica a recusa que o banco deu no último clique do checkout, para a
 * tela poder oferecer A AÇÃO que a mensagem manda executar.
 *
 * POR QUE POR TEXTO, e não por código de erro: as 11 recusas de
 * `create_marketplace_order_v23/v24` usam `RAISE EXCEPTION` sem `USING
 * ERRCODE`, então todas chegam como `P0001`. Dar código próprio a cada uma
 * mexeria na RPC — no caminho do dinheiro — e `mensagemAmigavelErroPedido`
 * trata `P0001` de forma especial, então mudar isso quebraria peça que hoje
 * funciona.
 *
 * A fragilidade de casar por texto está contida pelo teste
 * `recusa-do-pedido-ancora-nas-migrations.test.ts`: se alguém trocar uma
 * mensagem no SQL, ele reprova NOMEANDO qual, em vez de esta função cair
 * calada no caso genérico.
 *
 * A REGRA REAL, corrigida em 28/08/2026 depois de a revisão medir que a
 * versão anterior deste parágrafo prometia mais do que o código cumpre: NÃO
 * é "nada vira `tentar_de_novo`, exceto um caso" — é "TEXTO QUE VEIO DO
 * BANCO (P0001 COM `message`) nunca vira `tentar_de_novo`". Mandar "tente de
 * novo" sobre um pedido que a própria RPC recusou por nome é o que duplica
 * pedido — estoque debitado duas vezes, cupom de uso único consumido duas
 * vezes. Fora dessa frase escrita pelo banco, virar `tentar_de_novo` é o
 * comportamento certo, não uma falha da regra.
 *
 * 🔴 SÃO DUAS EXCEÇÕES à regra acima, não uma — e a segunda cobre mais casos
 * do que a primeira, mas nunca tinha sido escrita aqui:
 *
 * 1. OS QUATRO CÓDIGOS DO POSTGREST que PROVAM que a chamada nem chegou ao
 *    Postgres, porque falham na fase de autenticação/roteamento (doc
 *    oficial, citada em `useOrders.ts`): `PGRST202` (função fora do cache de
 *    schema), `PGRST301` (JWT inválido), `PGRST302` (papel anônimo
 *    desabilitado) e `PGRST303` (JWT vencido, separado do 301 no PostgREST
 *    13+). Mandar "conferir se o pedido apareceu" mandaria
 *    a pessoa procurar um pedido que provadamente não existe — e, no caso do
 *    JWT expirado, para uma tela que nem vai carregar.
 *
 * 2. `FORMATO_SQLSTATE`: QUALQUER `code` de 5 caracteres `[0-9A-Z]` também
 *    devolve `tentar_de_novo` — inclusive `P0001` SEM texto (`message`
 *    ausente ou vazia), porque `"P0001"` bate o mesmo formato. Medido pela
 *    revisão: `{code:"P0001"}` sem `message`, `{code:"12345"}` e
 *    `{code:"ABCDE"}` devolvem todos `tentar_de_novo`. Isto está certo — o
 *    formato prova que o erro veio de dentro do Postgres, e sem texto não há
 *    frase do banco para preservar —, mas não estava escrito: a versão
 *    anterior deste comentário chamava só o item 1 de "A EXCEÇÃO", no
 *    singular, como se fosse a única.
 *
 * 🔴 E ESTA LISTA TEM DE CONCORDAR COM `mensagemAmigavelErroPedido`
 * (`src/hooks/useOrders.ts`), porque as duas aparecem para a MESMA pessoa, na
 * MESMA tela, no MESMO instante — o painel ao lado do toast. O comentário de
 * `CheckoutView.tsx` escreve a invariante em letra: "mesma tradução aqui, para
 * não haver dois textos diferentes para a mesma falha". A primeira versão deste
 * módulo quebrou isso: ela não tinha os três códigos e mandava a pessoa
 * "conferir antes" enquanto o toast, do lado, dizia "tente novamente". Achado
 * pela revisão de contexto limpo em 28/08/2026.
 *
 * A Task 6 fecha a duplicação: `useOrders.ts` passa a IMPORTAR este conjunto em
 * vez de manter a cópia dele. Enquanto as duas cópias existirem, mexer numa sem
 * mexer na outra reabre exatamente este defeito.
 */
export type AcaoDeRecusa =
  | "reconferir_carrinho"
  | "recotar_frete"
  | "ajustar_estoque"
  | "remover_item"
  | "escolher_variacao"
  | "trocar_endereco"
  | "trocar_entrega"
  | "trocar_pagamento"
  | "remover_cupom"
  | "entrar_na_conta"
  | "tentar_de_novo"
  | "conferir_antes"
  // A loja não aceita pedido novo AGORA (manutenção ou vendas pausadas, gatilho
  // da migration 20261600000000): nenhum pedido nasceu e não há nada a trocar
  // nem a conferir. A saída é fechar o aviso; o carrinho fica e a pessoa tenta
  // depois.
  | "aguardar_a_loja"
  // Só a tela decide (`decidirSaidaDoCheckout`, quem compra SEM CONTA): é o
  // `conferir_antes` de quem não tem onde conferir. Reenvia a MESMA compra que
  // ficou sem resposta (mesma chave de idempotência, payload congelado) — o
  // banco devolve o pedido que já nasceu em vez de criar outro. NUNCA sai de
  // `classificarRecusaDoPedido`: a regra do cabeçalho deste arquivo continua
  // valendo para o texto que veio do banco.
  | "reenviar_mesma_compra";

export interface RecusaDoPedido {
  acao: AcaoDeRecusa;
  /** Preenchido quando a mensagem não deve afirmar que a criação falhou. */
  resultado?: "incerto" | "criado";
  /** A frase que a pessoa lê, normalmente vinda do banco. */
  mensagem: string;
  /** Nome do produto, quando a mensagem o nomeia. */
  produto?: string;
  /** Quantidade ainda disponível, quando a mensagem a informa. */
  disponivel?: number;
}

const FORMATO_SQLSTATE = /^[0-9A-Z]{5}$/;

/** O PostgREST recusou o token antes de executar a consulta. */
export function ehRecusaDeTokenDoPostgrest(codigo: unknown): boolean {
  return codigo === "PGRST301" || codigo === "PGRST303";
}

export const CODIGO_SESSAO_DO_PEDIDO_AUSENTE = "SESSAO_DO_PEDIDO_AUSENTE";

/**
 * O teto de unidades do pedido de VISITANTE (migration 20261394000000, nas duas
 * RPCs) e a frase que o banco escreve ao recusá-lo. O checkout usa as DUAS para
 * avisar ANTES do envio com o mesmo texto que a recusa traria. A regra de
 * `REGRAS` abaixo casa exatamente esta frase — `checkout-convidado-passa-de-10-
 * unidades-avisa-antes.test.tsx` prende as duas juntas.
 */
export const LIMITE_DE_UNIDADES_DO_VISITANTE = 10;
export const FRASE_TETO_DE_UNIDADES_DO_VISITANTE = `Sem entrar na conta, o pedido aceita até ${LIMITE_DE_UNIDADES_DO_VISITANTE} unidades. Entre na conta para comprar mais.`;

/**
 * O pedido passou do máximo que o banco guarda (`marketplace_orders.total` é
 * `numeric(10,2)`: até R$ 99.999.999,99). O INSERT estoura com o SQLSTATE
 * `22003` (numeric_value_out_of_range) e o PostgREST o repassa como `code`.
 *
 * É erro DENTRO do Postgres, então a transação da RPC inteira reverteu: o
 * pedido provadamente não nasceu (nada de conferir "pedido fantasma"), e o
 * total é o mesmo a cada tentativa — "tente novamente em instantes" nunca
 * funcionaria. A saída é reduzir o pedido, e é no carrinho que se faz.
 *
 * `mensagemAmigavelErroPedido` (`useOrders.ts`) usa ESTA mesma constante: painel
 * e toast aparecem juntos e não podem falar coisas diferentes
 * (`recusa-e-toast-nao-divergem.test.ts`).
 */
export const CODIGO_PEDIDO_PASSA_DO_MAXIMO = "22003";
export const FRASE_PEDIDO_PASSA_DO_MAXIMO =
  "O valor deste pedido passa do máximo aceito. Reduza a quantidade ou divida em mais de um pedido.";

/**
 * Os quatro que provam que a chamada nem chegou ao Postgres. Tem de ser o MESMO
 * conjunto de `mensagemAmigavelErroPedido` — ver o cabeçalho deste arquivo.
 */
const CODIGOS_POSTGREST_REVERTIDO_COMPROVADO = new Set([
  "PGRST202",
  "PGRST302",
]);

/**
 * Ordem IMPORTA: o padrão de estoque COM número precisa ser testado antes do
 * padrão sem número, senão o sem-número casa primeiro e a quantidade se perde.
 *
 * 🔴 `[\s\S]` e não `.` no nome do produto: `.` NÃO casa quebra de linha, e o
 * nome é digitado pelo lojista. Medido pela revisão de 28/08/2026 — um produto
 * chamado "Caneca\nAzul" caía no caso genérico e a pessoa PERDIA o botão. E `*`
 * em vez de `+` porque nome vazio também é possível: com `+`, um produto sem
 * nome tirava a ação junto.
 */
const REGRAS: ReadonlyArray<{
  padrao: RegExp;
  acao: AcaoDeRecusa;
  /** Troca a frase do banco quando ela não pode chegar crua à cliente. */
  reescrever?: (casou: RegExpExecArray) => string;
}> = [
  {
    padrao:
      /^Estoque insuficiente para o produto ([\s\S]*) \(Disponível: (\d+), Solicitado: \d+\)$/,
    acao: "ajustar_estoque",
  },
  {
    padrao: /^Estoque insuficiente para o produto ([\s\S]*)$/,
    acao: "ajustar_estoque",
  },
  { padrao: /^Produto ([\s\S]*) não disponível\.$/, acao: "remover_item" },
  {
    padrao: /^Escolha uma variação para o produto ([\s\S]*)\.$/,
    acao: "escolher_variacao",
  },
  // Item 16 do laudo de 29/08: a recusa final do cupom diz o MOTIVO real
  // (migration 20261025000000 — RAISE específico por causa nas v23 e v24).
  // Todas levam à mesma ação: remover o cupom. `[\s\S]` e não `.` pelo
  // mesmo motivo das regras de produto: o código é digitado pelo lojista.
  // A frase antiga fica por último para a corrida residual (cupom mudou
  // entre as duas consultas no banco) e para banco ainda sem a migration.
  {
    padrao: /^O cupom ([\s\S]+) não existe\. Confira o código\.$/,
    acao: "remover_cupom",
  },
  {
    padrao: /^O cupom ([\s\S]+) está desativado pela loja\.$/,
    acao: "remover_cupom",
  },
  // A DATA do banco não chega à cliente: a RPC formata `valid_until` com
  // `to_char` na sessão em UTC, e a validade é o fim do dia em Brasília — o
  // cupom que "vale até 25/11" chegava como "expirou em 26/11/2026 02:59",
  // dia errado e hora que ainda nem chegou. Dizer só que venceu, em vez de
  // converter de UTC para Brasília, porque converter supõe o fuso da sessão
  // do banco: se ele um dia mudar, a conversão vira o erro ao contrário.
  {
    padrao: /^O cupom ([\s\S]+) expirou em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\.$/,
    acao: "remover_cupom",
    reescrever: (casou) => `O cupom ${casou[1]} venceu.`,
  },
  {
    padrao: /^O cupom ([\s\S]+) já atingiu o limite de usos\.$/,
    acao: "remover_cupom",
  },
  {
    padrao: /^O cupom ([\s\S]+) exige uma compra mínima de R\$ \d+,\d{2}\.$/,
    acao: "remover_cupom",
  },
  { padrao: /^Cupom .+ inválido ou expirado\.$/, acao: "remover_cupom" },
  // CUPONS DESLIGADOS (issue #645, 08/10/2026 — migration 20261203000000): a
  // lojista desligou a chave `enable_coupons` ENTRE a tela e o clique (aba
  // velha). O gatilho de marketplace_orders recusa o INSERT com cupom, e
  // NENHUM pedido nasceu. Sem esta regra a frase caía em `conferir_antes`
  // ("Ver meus pedidos") e travava o botão de finalizar sobre um pedido que
  // provadamente não existe. Sem código do cupom na frase (a chave vale para
  // a loja toda), por isso o padrão é exato.
  {
    padrao: /^Os cupons estão desativados nesta loja\.$/,
    acao: "remover_cupom",
  },
  { padrao: /^A cotação de frete expirou\./, acao: "recotar_frete" },
  {
    padrao: /^Entrega local não disponível para o CEP informado\.$/,
    acao: "trocar_entrega",
  },
  // A LOJA NOVA SÓ ENTREGA NA CIDADE DEPOIS DE CONFIRMAR (28/11/2026 — migration
  // 20261655000000): o gatilho BEFORE INSERT `tr_a_loja_so_entrega_o_confirmado`
  // recusa o pedido NOVO com a entrega na cidade enquanto a lojista não confirma
  // (DETAIL `entrega_local_nao_confirmada`). O RAISE vem antes de o pedido nascer.
  // A saída é a mesma da entrega fora da faixa: escolher OUTRA entrega.
  {
    padrao:
      /^Esta loja ainda está se preparando para entregar\. Escolha outra entrega ou fale com a loja\.$/,
    acao: "trocar_entrega",
  },
  // FRETE V2 (revisão A8, 03/09): as três recusas NOVAS do portão de entrega
  // da RPC emendada (20261081000000 — "pedido sem entrega falha fechado").
  // Sem regra, caíam em `conferir_antes` com o texto cru e a pessoa perdia o
  // botão que a devolve ao carrinho no último clique. A ação segue o VERBO
  // que o banco escreveu: "escolha (uma) entrega" -> trocar_entrega;
  // "calcule o frete" -> recotar_frete. Mesmo padrão das regras acima
  // (recusa de cotação expirada, entrega local fora da faixa).
  {
    padrao: /^Escolha uma opção de entrega antes de finalizar o pedido\.$/,
    acao: "trocar_entrega",
  },
  {
    padrao:
      /^Opção de entrega inválida\. Volte ao carrinho e escolha uma entrega válida\.$/,
    acao: "trocar_entrega",
  },
  {
    padrao:
      /^Opção de entrega não reconhecida\. Volte ao carrinho, calcule o frete e finalize de novo\.$/,
    acao: "recotar_frete",
  },
  // A PORTA DA ENTREGA (revisão de 12/09/2026, item 3c): seis recusas do
  // portão de convidado/cobertura local/idempotência (20261038000000 e
  // 20261039000000 em diante) caíam em `conferir_antes`, cujo destino é
  // "Ver meus pedidos" — mas em NENHUM dos seis casos existe pedido para
  // ver: a RPC falha ANTES do INSERT. Duas são garantidas na primeira
  // semana de uma loja nova: `origin_cep` vazio (abaixo) é o estado PADRÃO
  // de uma loja recém-entregue, e a cobertura local pega todo cliente de
  // fora da área.
  //
  // As duas do gate EXCLUSIVO do convidado (roda só quando `v_user_id IS
  // NULL`) têm a mesma saída: entrar na conta. Sem conta, o gate roda
  // sempre; com conta, ele nem executa — a loja passa a valer pela
  // cobertura NACIONAL (o padrão de fábrica), a não ser que ela também
  // tenha marcado cobertura local, caso em que nem logar resolve e "entrar
  // na conta" continua sendo a menos errada das ações existentes (nenhuma
  // resolve "a loja esqueceu de configurar a própria entrega").
  {
    padrao: /^A loja ainda está configurando a entrega\. Fale com a loja\.$/,
    acao: "entrar_na_conta",
  },
  {
    padrao:
      /^Compra sem conta é só com entrega na cidade da loja\. Entre na sua conta para receber em outro endereço\.$/,
    acao: "entrar_na_conta",
  },
  // O FREIO DO PEDIDO DE VISITANTE NA ENTREGA (27/10/2026 — migration
  // 20261394000000, nas duas RPCs): quem compra SEM CONTA e não paga pelo app
  // leva no máximo 10 unidades por pedido, e a loja recusa o visitante quando
  // já tem 10 pedidos de visitante esperando. Nos dois casos o pedido
  // provadamente não nasceu (a RPC recusa antes de reservar qualquer coisa) e
  // a saída é a mesma do gate do convidado acima: entrar na conta, onde não há
  // esse teto. A frase vem do banco e já é a que a pessoa lê.
  {
    padrao:
      /^Sem entrar na conta, o pedido aceita até 10 unidades\. Entre na conta para comprar mais\.$/,
    acao: "entrar_na_conta",
  },
  {
    padrao:
      /^Estamos com muitos pedidos aguardando agora\. Entre na conta para finalizar o seu\.$/,
    acao: "entrar_na_conta",
  },
  // Fora do gate do convidado: roda para QUALQUER pessoa (com ou sem
  // conta) quando a loja tem cobertura local. Quem chega até aqui logado
  // tem endereço cadastrado fora da faixa — a saída é trocar o endereço de
  // entrega. Convidado com CEP fora da faixa já teria sido barrado pelo
  // gate acima, antes de a RPC alcançar esta guarda.
  {
    padrao:
      /^Esta loja só faz entrega na cidade dela\. Confira o CEP de entrega\.$/,
    acao: "trocar_endereco",
  },
  {
    padrao: /^Informe o CEP de entrega\.$/,
    acao: "trocar_endereco",
  },
  // A CHAVE DE IDEMPOTÊNCIA (20261038000000): a corrida perdeu E a chave
  // não tem dono legítimo — o pedido DESTA tentativa provadamente não
  // nasceu (a RPC só chega aqui depois de procurar o pedido da chave e não
  // achar). "Atualize a página", na prática, é reconferir o carrinho: a
  // chave nasce do CONTEÚDO da compra (chave-do-pedido.ts), não do
  // relógio — um F5 sozinho manda a MESMA chave de novo e recusa de novo.
  // Mudar algo no carrinho (a própria reconferência) é o que gira uma
  // chave nova.
  {
    padrao:
      /^Não foi possível criar o pedido\. Atualize a página e tente de novo\.$/,
    acao: "reconferir_carrinho",
  },
  // A RECONCILIAÇÃO DE CEP (item E do laudo de 31/08): a cotação vale para
  // o CEP que ela cotou, nunca para outro CEP de entrega. O banco já manda
  // "volte ao carrinho, calcule o frete" — mesmo verbo das regras do Frete
  // V2 acima.
  {
    padrao:
      /^O frete foi cotado para outro CEP\. Volte ao carrinho, calcule o frete para o CEP de entrega e finalize de novo\.$/,
    acao: "recotar_frete",
  },
  // A MODALIDADE DO FRETE × MEIO DE PAGAMENTO (regra do dono, 21/09/2026 —
  // migration 20261168000000): a mesma frase nas DUAS RPCs (v23 recusa
  // transportadora sempre; v24 recusa pix/card/cash com transportadora).
  // O texto NÃO manda cliente de outra cidade "escolher entrega local"
  // (impossível para ele): manda pagar o PIX no app. Com o front desta
  // frente, a recusa só chega por estado stale ou payload forjado; sem a
  // regra, caía em `conferir_antes` cujo destino é "Ver meus pedidos" —
  // mas NENHUM pedido nasceu (a RPC falha antes do INSERT). A ação
  // `trocar_entrega` devolve ao carrinho, onde refazer a escolha de frete
  // re-aciona a auto-seleção do PIX no app.
  {
    padrao:
      /^Envio por transportadora exige pagamento antecipado\. Pague com PIX no app para finalizar este envio\.$/,
    acao: "trocar_entrega",
  },
  // FORMAS DE PAGAMENTO POR LOJA (25/09/2026 — migration 20261174000000): a
  // loja pode desligar uma forma "na entrega" (ou o PIX pelo app) ENTRE a
  // tela filtrar as opções e o clique chegar ao banco. A RPC recusa com o
  // TEXTO puro (sem prefixo de código, ao contrário de
  // FRETE_COTACAO_DESATUALIZADA — que tem tratamento PRÓPRIO em
  // CheckoutView.tsx, fora daqui).
  //
  // 🔴 CORRIGIDO DUAS VEZES. A revisão Opus do commit 085282c3 (anotação 1)
  // trocou `trocar_entrega` (volta ao CARRINHO, botão "Ver outras formas de
  // entrega" — que nem fala de pagamento) por `tentar_de_novo`. O RE-review
  // do commit 3c90059d BLOQUEOU essa segunda versão: P0001 COM `message` é
  // texto que a RPC escreveu por nome — a regra do cabeçalho deste arquivo
  // proíbe isso virar `tentar_de_novo` sem ser uma das DUAS exceções já
  // documentadas lá (nenhuma cobre este caso), e o portão
  // `recusa-e-toast-nao-divergem.test.ts` existe exatamente para pegar essa
  // terceira exceção informal — só não pegou na hora porque a frase estava
  // ausente do corpus dele, e um `it.each` só cobra o que está na lista.
  //
  // A ação certa é `trocar_pagamento`: um destino PRÓPRIO, não um dos dois
  // já existentes. Ele mapeia para o MESMO `so_fechar` de `tentar_de_novo`
  // em CheckoutView.tsx (fecha o painel, mantém a pessoa no checkout, onde
  // `refresh({ onlyConfig: true })` já recarregou a config e o efeito de
  // fallback `primeiraFormaDePagamentoDisponivel` já trocou o método
  // sozinho) — então o COMPORTAMENTO na tela não muda nada. O que muda é
  // que o código para de FINGIR, para o resto da base e para este próprio
  // arquivo, que o banco não escreveu um texto nomeado: o rótulo do botão
  // (`ROTULO_DA_ACAO`, `SaidaDaRecusa.tsx`) fica "Escolher outra forma de
  // pagamento", não "Tentar de novo" — e a regra do cabeçalho continua
  // fechada sem precisar de uma terceira exceção não escrita.
  {
    padrao:
      /^Esta forma de pagamento não está disponível nesta loja\. Escolha outra\.$/,
    acao: "trocar_pagamento",
  },
  // A COMPRA QUE DÁ R$ 0,00 NÃO SE PAGA PELO APP (14/10/2026 — migration
  // 20261236000000, só a `create_marketplace_order_v24`): um cupom que zera a
  // compra (com frete zero) deixava o pedido nascer "aguardando" pelo app, mas
  // `criar-pagamento` não cobra R$ 0,00 — beco sem saída que segurava estoque e
  // a vaga do cupom por 30 minutos. A RPC agora recusa ANTES de reservar nada
  // (o identificador estável `pedido_sem_valor_a_pagar_pelo_app` vai no DETAIL;
  // o `message` é a frase em português, sem prefixo, como as demais recusas).
  // A saída é a MESMA de "forma de pagamento desligada": o pedido provadamente
  // não nasceu e a pessoa precisa escolher OUTRA forma (a retirada/entrega, que
  // aceita total zero), nunca "tentar de novo" o mesmo pagamento pelo app.
  {
    padrao:
      /^Este pedido não tem valor a pagar pelo app\. Escolha pagar na retirada ou na entrega, ou fale com a loja\.$/,
    acao: "trocar_pagamento",
  },
  // A V23 RECUSA O PAGAMENTO PELO APP (27/10/2026 — migration 20261394200000, só a
  // `create_marketplace_order_v23`): a porta do "pagar na entrega" não cria pedido 'online'
  // (nasceria impagável). O checkout manda 'online' só para a v24, então no app esta recusa
  // NUNCA deve aparecer — é rede de segurança (aba velha, chamada forjada). O pedido
  // provadamente não nasceu (a RPC recusa antes de reservar qualquer coisa) e o que a pessoa
  // precisa é escolher OUTRA forma de pagamento: mesma saída da forma desligada e do total zero.
  {
    padrao:
      /^O pagamento pelo app é feito em outra etapa\. Para este pedido, escolha pagar na retirada ou na entrega\.$/,
    acao: "trocar_pagamento",
  },
  // A PAUSA DE VENDAS (26/11/2026 — migration 20261600000000): o gatilho BEFORE
  // INSERT `a_loja_aceita_pedido_novo` em marketplace_orders recusa o pedido NOVO
  // da vitrine com a loja em manutenção ou com as vendas pausadas pela
  // assinatura. O RAISE vem ANTES de o INSERT acontecer: nenhum pedido nasceu.
  // Sem regra, as duas frases caíam em `conferir_antes` — "Ver meus pedidos"
  // sobre um pedido que não existe e o Finalizar travado à espera de uma
  // conferência sem objeto (o mesmo beco das regras de entrega acima).
  // `tentar_de_novo` não serve (a regra do cabeçalho: texto do banco nunca vira
  // "tente de novo"), nem `trocar_pagamento`/`trocar_entrega` (nada a trocar).
  // `aguardar_a_loja` só fecha o painel: o carrinho continua e o Finalizar fica
  // livre para quando a loja voltar a vender.
  {
    padrao: /^A loja está em manutenção\. Tente de novo mais tarde\.$/,
    acao: "aguardar_a_loja",
  },
  {
    padrao: /^Esta loja não está aceitando pedidos agora\.$/,
    acao: "aguardar_a_loja",
  },
  // O LIMITE DE PEDIDOS PELO APP SEM PAGAR (migration 20261704000000): a conta com 3 pedidos pelo app que terminaram sem pagamento nas
  // últimas 24 h tem o próximo RECUSADO pelo gatilho BEFORE INSERT (o número, as horas e a data de liberação mudam: `\d+`; o `%` é o molde do SQL que o teste de âncora entrega). Nenhum
  // pedido nasceu e nada ficou reservado. A frase inteira (com a hora de liberação) é a que a pessoa lê; a saída é pagar de outro jeito.
  {
    padrao:
      /^Você já fez (?:\d+|%) pedidos pelo app nas últimas (?:\d+|%) horas que não chegaram a ser pagos,/,
    acao: "trocar_pagamento",
  },
  {
    padrao: /^Endereço inválido ou não pertence ao usuário\.$/,
    acao: "trocar_endereco",
  },
  {
    padrao: /^Quantidade inválida para um dos itens\.$/,
    acao: "reconferir_carrinho",
  },
  { padrao: /^Os valores do pedido mudaram\./, acao: "reconferir_carrinho" },
];

export const classificarRecusaDoPedido = (error: unknown): RecusaDoPedido => {
  const detalhes = (error ?? {}) as { code?: unknown; message?: unknown };
  const codigo = typeof detalhes.code === "string" ? detalhes.code : "";
  const texto = typeof detalhes.message === "string" ? detalhes.message : "";

  if (codigo === "P0001" && texto) {
    if (texto === "Produto não encontrado não disponível.") {
      return {
        acao: "remover_item",
        mensagem:
          "Um item ou uma opção do seu carrinho não está mais disponível. Confira seu carrinho.",
      };
    }
    for (const { padrao, acao, reescrever } of REGRAS) {
      const casou = padrao.exec(texto);
      if (!casou) continue;
      const mensagem = reescrever ? reescrever(casou) : texto;
      const resultado: RecusaDoPedido = { acao, mensagem };
      if (casou[1] !== undefined) resultado.produto = casou[1];
      if (casou[2] !== undefined) resultado.disponivel = Number(casou[2]);
      return resultado;
    }
    // P0001 que ninguém previu: o texto do banco é bom, a ação é que não se sabe.
    return { acao: "conferir_antes", mensagem: texto };
  }

  if (
    ehRecusaDeTokenDoPostgrest(codigo) ||
    codigo === CODIGO_SESSAO_DO_PEDIDO_AUSENTE
  ) {
    return {
      acao: "entrar_na_conta",
      mensagem:
        "Sua sessão venceu. Entre de novo e finalize; nenhum pedido foi criado.",
    };
  }

  // Antes do ramo genérico de SQLSTATE, que o engoliria como "tentar de novo".
  if (codigo === CODIGO_PEDIDO_PASSA_DO_MAXIMO) {
    return {
      acao: "reconferir_carrinho",
      mensagem: FRASE_PEDIDO_PASSA_DO_MAXIMO,
    };
  }

  if (
    CODIGOS_POSTGREST_REVERTIDO_COMPROVADO.has(codigo) ||
    FORMATO_SQLSTATE.test(codigo)
  ) {
    return {
      acao: "tentar_de_novo",
      mensagem:
        "Não foi possível criar seu pedido agora. Tente novamente em instantes.",
    };
  }

  return {
    acao: "conferir_antes",
    resultado: "incerto",
    mensagem:
      "Não conseguimos confirmar se o pedido foi enviado. Verifique se ele já apareceu antes de tentar de novo.",
  };
};
