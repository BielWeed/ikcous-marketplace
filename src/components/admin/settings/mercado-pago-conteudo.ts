/**
 * CONTEÚDO do guia "Mercado Pago" na tela de Ajustes — peça 20 (14/09/2026).
 *
 * Texto separado do componente DE PROPÓSITO: é o pedaço que o dono lê,
 * corrige e aprova no PR, e o único lugar onde o guia e o prompt pronto
 * existem (regra de casa: negócio escrito em dois lugares diverge). Mudar
 * o que o lojista vê = mudar SÓ este arquivo.
 *
 * Fatos medidos na doc pública do Mercado Pago em 14/09/2026 (pesquisa da
 * peça): o lojista precisa de DUAS credenciais da conta dele — Public Key e
 * Access Token de produção, criadas em developers.mercadopago.com com a
 * conta normal dele (sem aprovação de pessoa). O ambiente (produção × teste)
 * NÃO vem do prefixo `APP_USR-` (os dois nascem assim) nem de `live_mode` (o
 * `/users/me` não devolve esse campo): o teste de conexão lê as MARCAS da
 * conta — `tags` com "test_user", e-mail `@testuser.com` ou token `TEST-`
 * (corrigido em 14/10/2026). Com marca de teste a tela avisa; sem marca
 * nenhuma a tela não afirma nada e não avisa.
 * O assistente de IA do app do Mercado Pago existe e se chama "Mago"
 * (antes "Assistente Pessoal") — o NOME varia conforme a versão do app, e
 * o CAMINHO exato dentro do app varia também, então o guia não promete
 * nenhum dos dois: ensina a achar e, se o agente não levar lá, dá o
 * caminho direto pelo site.
 *
 * Fatos verificados na doc OFICIAL em 14/09/2026 (peça 26 — investigação
 * pedida pelo dono depois de questionar o termo "Checkout API"): a
 * integração do app é a Checkout API do Mercado Pago na variante ATUAL
 * (via Orders API — a cobrança do Pix nasce no nosso servidor, POST
 * /v1/orders), com o Payment Brick (componente oficial de interface do MP)
 * embutido na nossa tela; a variante antiga via POST /v1/payments está
 * marcada "legacy" na doc de hoje. A doc usa "Checkout Transparente" para
 * o MESMO produto — por isso o prompt cita os dois nomes. Fontes (acesso
 * 14/09/2026):
 *   https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/overview
 *   https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-integration/pix
 *   https://www.mercadopago.com.br/developers/pt/docs/checkout-bricks/overview
 *
 * Correção da tarefa mp-4 (16/09/2026): o guia parava em "salve e teste" e
 * deixava o lojista achando que o Pix do app estava resolvido — o texto
 * dizia, na prática, que o Pix seguia intocado por estas chaves. Não segue
 * mais: as chaves daqui são as que cobram o cliente, e quem abre a porta é
 * o interruptor "Receber PIX no app" (ações ligar_pix/desligar_pix da edge
 * credenciais-mercado-pago, que acendem `store_config.pagamento_online`).
 * O passo 5 passou a dizer isso com todas as letras, inclusive o atraso de
 * até 1 minuto da vitrine (cache fresco do porteiro, CACHE_FRESCO_MS).
 *
 * Liberação automática (30/09/2026, pedido do dono): o interruptor morreu. As
 * três chaves salvas + o teste de conexão que passou LIGAM o recebimento pelo
 * app (Pix e cartão) sozinhos, e o lojista só PAUSA/RETOMA. O passo 5 e o
 * prompt deixaram de mandar "ligar o PIX" e de dizer "obrigatória para Pix".
 *
 * Cartão pelo app (Fase 3.5, 26/09/2026): as MESMAS chaves cobram cartão
 * de crédito/débito pelo Card Payment Brick (os dados do cartão ficam em
 * campos seguros do Mercado Pago dentro da nossa tela). Quem liga é o bloco
 * "Cartão pelo app" em Formas de pagamento — textos em `CARTAO_PELO_APP`,
 * abaixo.
 */

export type PassoDoGuia = {
  readonly titulo: string;
  readonly descricao: string;
};

/** Como o campo da senha dos avisos se chama no site do Mercado Pago. */
export const SENHA_DOS_AVISOS_LA = "Assinatura secreta";

/** Os 5 passos do guia, na ordem em que o lojista vive eles. */
export const PASSOS_DO_GUIA: readonly PassoDoGuia[] = [
  {
    titulo: "Abra o app do Mercado Pago",
    descricao:
      "No seu celular, entre no aplicativo do Mercado Pago com a sua conta.",
  },
  {
    titulo: "Encontre o agente de IA do app",
    descricao:
      'Procure o assistente de inteligência artificial do Mercado Pago — pode aparecer como "Mago" ou "Assistente Pessoal", dependendo da versão do app. Costuma ficar na tela inicial ou no menu; se não achar, atualize o app ou use a busca do próprio app por "assistente".',
  },
  {
    titulo: "Copie o pedido pronto e cole no agente",
    descricao:
      'Toque no botão "Copiar prompt" aqui embaixo, cole o texto no agente do Mercado Pago e envie. Ele vai te guiar até as chaves da sua conta.',
  },
  {
    titulo: "Siga a orientação do agente",
    descricao:
      'As chaves ficam no painel de desenvolvedores do Mercado Pago (developers.mercadopago.com), com a MESMA conta do seu app. Se o agente não conseguir te levar até lá, o caminho direto é: entrar no site com a sua conta, abrir "Suas integrações", criar a aplicação da sua loja e abrir "Credenciais de produção". Nessa tela, toque em "Ativar credenciais de produção" — aceite os termos e conclua o reCAPTCHA; sem esse passo, as chaves não recebem dinheiro de verdade.',
  },
  {
    titulo: "Volte aqui: cole as três chaves e salve",
    descricao:
      'Copie a chave pública (Public Key) e a chave secreta (Access Token) de produção. Na mesma aplicação do Mercado Pago, ligue o aviso automático de pagamento de produção (lá se chama "Webhooks") com o endereço de notificações da sua loja e copie a senha dos avisos (lá aparece como "' +
      SENHA_DOS_AVISOS_LA +
      '") para o campo "Senha dos avisos (Chave de notificações)". Ao salvar as três chaves, o app testa a conexão sozinho e, se der certo, libera o Pix pelo app automaticamente — não existe botão de ligar. O cartão pelo app se liga ou desliga em Formas de pagamento. Esse teste confirma a chave secreta, não a senha dos avisos: sem a senha dos avisos da sua loja, o pagamento pelo app não é liberado, e a chave global do app não substitui a sua. Se quiser parar de receber por um tempo, use "Pausar" nesta tela; "Retomar" volta ao normal. A vitrine reflete a mudança em até 1 minuto. O teste de conexão não confere se a sua conta do Mercado Pago tem uma CHAVE PIX cadastrada: sem ela, o Mercado Pago não gera o Pix para o cliente. O passo a passo para conferir está logo abaixo do botão "Testar conexão".',
  },
];

/**
 * O PROMPT PRONTO que o lojista cola no agente de IA do app do Mercado
 * Pago. Pedidos do dono (14/09): pronto para copiar, português de gente,
 * sem prometer o que o agente do MP não faz (ele ORIENTA; quem cria as
 * credenciais é o lojista no painel dele). Diz que as chaves são secretas —
 * o lojista não deve colá-las no chat nem enviá-las a ninguém.
 *
 * Melhoria pedida pelo dono (14/09 à noite): o lojista é LEIGO — o prompt
 * agora diz a tecnologia exata da nossa integração (Checkout API, Pix criado
 * pela API do Mercado Pago dentro do app, sem site externo), pede guia
 * INTERATIVO de UM passo por vez com confirmação, onde tocar exatamente,
 * explicação de palavras difíceis, produção × teste, e reforça a segurança
 * das chaves.
 *
 * Correção da peça 26 (14/09, investigação com a doc oficial — o dono
 * questionou o termo): "Checkout API" estava CERTO e continua no prompt,
 * com a descrição reescrita para bater com a doc de HOJE — o mesmo produto
 * que a doc também chama de "Checkout Transparente", na variante via Orders
 * API (a cobrança do Pix nasce no nosso servidor), com o componente oficial
 * de pagamento (Payment Brick) embutido na nossa tela. Os endpoints ficam no
 * código, não no prompt — provas no relatório o-que-nosso-app-usa.md na mesa.
 *
 * A política atual do Pix exige a CHAVE DE NOTIFICAÇÕES da própria loja.
 * Um teste antigo sem ela não prova que o fluxo atual confirma pagamentos.
 * O prompt guia o lojista até Webhooks e explica que o teste do Access Token
 * não valida a assinatura.
 *
 * Peça 28 (17/09/2026, depois do teste real do dono): o prompt virou um
 * roteiro em blocos (quem fala, o que o app usa, o que precisa sair da
 * conversa, como guiar, a assinatura no final das chaves, segurança) e passou a
 * ser MONTADO com o endereço de notificações desta loja — ver
 * `montarPromptParaAgenteMp` e `urlDeNotificacoesDoWebhook` abaixo.
 */
/**
 * Endereço que o Mercado Pago precisa conhecer para gerar a "Assinatura
 * secreta" das notificações: é a edge `webhook-mercadopago` do projeto da
 * loja. A criar-pagamento NÃO manda este endereço no pedido: a Orders API não
 * aceita `notification_url` por order (o teste "NÃO leva notification_url" em
 * criar-pagamento/index_test.ts trava isso), então ele só chega ao MP quando a
 * lojista o cadastra em Webhooks, no painel do MP. Função pura: recebe a URL
 * base do Supabase (a ficha da loja ou o ambiente de build, ver
 * `lerSupabaseUrl`) e devolve null quando ela não existe ou não parece uma
 * origem — o prompt então pede o endereço ao lojista em vez de inventar um.
 */
export function urlDeNotificacoesDoWebhook(
  supabaseUrl: string | null | undefined,
): string | null {
  const base = (supabaseUrl ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+$/.test(base)) return null;
  return `${base}/functions/v1/webhook-mercadopago`;
}

export type OpcoesDoPromptParaAgenteMp = {
  /** Endereço de notificações desta loja, ou null quando desconhecido. */
  readonly urlDeNotificacoes: string | null;
};

/**
 * Monta o PROMPT PRONTO que o lojista cola no agente de IA do app do Mercado
 * Pago. Peça 28 (17/09/2026, pedido do dono depois do teste real): o prompt
 * anterior descrevia a integração, mas não dizia ao agente QUEM está falando
 * (um lojista leigo, não um programador), o que exatamente tem de sair da
 * conversa, como tirar dúvidas no meio, nem como tratar a chave de
 * notificações. Agora é um roteiro em blocos: quem fala, o que o app usa, o
 * que precisa sair, como guiar, a assinatura obrigatória no final (com o endereço
 * real de notificações desta loja, quando conhecido) e a segurança.
 *
 * Texto corrido em blocos, e não JSON, de propósito: o agente do Mercado Pago
 * é um assistente de conversa e lê português melhor do que chaves de objeto;
 * e o lojista LÊ o prompt antes de copiar — JSON o assustaria.
 */
export function montarPromptParaAgenteMp({
  urlDeNotificacoes,
}: OpcoesDoPromptParaAgenteMp): string {
  const trechoDaUrl = urlDeNotificacoes
    ? `colar exatamente este endereço no campo da URL de produção: ${urlDeNotificacoes}`
    : "colar no campo da URL de produção o endereço de notificações do meu aplicativo (eu te passo quando você pedir; ele fica com quem cuida do meu app)";

  return `QUEM ESTÁ FALANDO COM VOCÊ
Sou o dono de uma loja e NÃO sou programador. A minha loja vende dentro do MEU PRÓPRIO aplicativo (o app da minha marca), que já está pronto e funcionando. Eu só preciso pegar as credenciais da MINHA conta do Mercado Pago e colar dentro desse aplicativo, na tela de Ajustes dele. Ninguém precisa programar nada nesta conversa.

O QUE O MEU APLICATIVO USA (só para você entender o cenário)
O app usa a integração oficial CHECKOUT API do Mercado Pago (a documentação também chama de Checkout Transparente): o cliente paga por Pix (e, se eu ligar, com cartão de crédito ou débito) sem sair do aplicativo, e a cobrança é criada pelo meu sistema falando direto com o Mercado Pago. NÃO é maquininha, NÃO é link de pagamento, NÃO é Checkout Pro e NÃO é site externo.

O QUE EU PRECISO TER EM MÃOS NO FIM DESTA CONVERSA
1) A PUBLIC KEY de PRODUÇÃO.
2) O ACCESS TOKEN de PRODUÇÃO.
As duas da MESMA conta que eu uso no app do Mercado Pago do meu celular, e as duas de PRODUÇÃO (as que recebem dinheiro de verdade). As credenciais de TESTE não me servem agora.
3) A CHAVE DE NOTIFICAÇÕES da MINHA aplicação (no painel aparece como "Assinatura secreta", na área de Webhooks). Ela é obrigatória para receber pelo app (Pix e cartão): sem a assinatura da minha loja, o Pix não pode ser cobrado. A chave global do aplicativo não substitui a minha.

COMO EU QUERO QUE VOCÊ ME GUIE
- UM passo por vez, bem curto, dizendo exatamente ONDE eu toco: o nome do menu, do ícone ou do botão, do jeito que aparece na tela. Espere eu dizer que consegui antes de passar ao próximo.
- Português simples. Se precisar usar uma palavra técnica, explique em uma frase o que ela significa (por exemplo: o que é uma credencial, e qual é a diferença entre produção e teste).
- Se eu fizer uma pergunta no meio, responda e depois volte para o passo em que paramos.
- Se algo não aparecer no app do celular, me leve pelo site: entrar em developers.mercadopago.com com a minha conta, abrir "Suas integrações", criar a aplicação da minha loja (se ainda não existir) e abrir "Credenciais de produção".
- Se aparecer o botão "Ativar credenciais de produção", me ajude a concluir esse passo (aceitar os termos e o reCAPTCHA). Sem isso as chaves não recebem dinheiro de verdade.
- Quando eu chegar nas credenciais, me mostre o botão de copiar de cada uma: primeiro a Public Key, depois o Access Token. Depois me guie para configurar a assinatura de Webhooks. Me lembre de colar as três no aplicativo da minha loja, em Ajustes, Pagamentos, Mercado Pago, em "Configurar Mercado Pago", e depois tocar em "Salvar chaves": o aplicativo testa a conexão sozinho e libera o Pix pelo app quando as três chaves estiverem salvas (o cartão pelo app se liga em Formas de pagamento). Testar conexão não valida a assinatura do webhook.
- Me lembre de conferir se a minha conta do Mercado Pago tem uma CHAVE PIX cadastrada (na área do Pix do app). Sem ela, o Mercado Pago não gera o Pix para os meus clientes, e o teste de conexão do aplicativo não confere isso.

NO FINAL: CONFIGURE A CHAVE DE NOTIFICAÇÕES ANTES DE RECEBER PELO APP
Depois que eu tiver a Public Key e o Access Token, explique em uma frase para que serve a assinatura: ela permite ao meu aplicativo conferir que o aviso de "pagamento aprovado" veio mesmo do Mercado Pago. Leve-me até ela, um passo por vez: na mesma aplicação do painel, abrir "Webhooks" (ou "Notificações"), escolher "Configurar notificações", modo "Produção", ${trechoDaUrl}, marcar os eventos de pagamento ("Pagamentos" e, se aparecer, "Pedidos" ou "Orders"), salvar e copiar a "Assinatura secreta". Eu vou colar essa assinatura no aplicativo da minha loja, no campo "Senha dos avisos (Chave de notificações)". Sem ela, não me diga que o recebimento pelo app está liberado. Um aviso assinado e a atualização do pedido ainda precisam ser validados.

SEGURANÇA
Essas chaves são SECRETAS. Eu só vou usá-las no painel do Mercado Pago e dentro do aplicativo da minha loja. Não vou enviá-las para ninguém, nem colar em outro site, nem colar aqui nesta conversa. Se eu tentar colar uma chave aqui, me avise para não fazer isso.`;
}

/**
 * A versão do prompt sem o endereço desta loja — o que a tela mostra e copia
 * quando a URL do Supabase não é conhecida, e a referência dos testes de
 * conteúdo. A tela prefere `montarPromptParaAgenteMp` com o endereço real.
 */
export const PROMPT_PARA_AGENTE_MP = montarPromptParaAgenteMp({
  urlDeNotificacoes: null,
});

/**
 * Conferir a CHAVE PIX da conta (02/12/2026). A doc oficial do Mercado Pago
 * (central de ajuda 36543, lida em 02/12/2026) exige uma chave Pix cadastrada
 * na conta que criou a integração para cobrar com Pix; sem ela o Pix nem é
 * gerado (o erro "Collector user without key enabled for QR render"). Não
 * existe chamada de leitura que prove essa chave, então o "Testar conexão" NÃO
 * a confere — e este bloco, ao lado dele, diz isso e ensina onde olhar. O
 * caminho é o da página oficial: no app, "Pix" na parte de baixo da tela
 * inicial, "Chave Pix", "Cadastrar chave Pix"; no site, "Pix" no menu lateral.
 * Só texto: nenhuma chamada nova e nenhum botão (o teste segue como era).
 */
export const CONFERIR_CHAVE_PIX = {
  titulo: "Confira a chave Pix da sua conta do Mercado Pago",
  aviso:
    "O teste acima confirma as suas chaves, mas não confere se a sua conta do Mercado Pago tem uma chave Pix. Sem ela, o Mercado Pago não gera o Pix e o cliente não consegue pagar por Pix na sua loja.",
  passos: [
    "Abra o aplicativo do Mercado Pago no celular, com a mesma conta das chaves acima.",
    'Na tela inicial, toque em "Pix" (fica na parte de baixo da tela).',
    'Toque em "Chave Pix" e depois em "Cadastrar chave Pix". Siga as telas até a chave ficar cadastrada.',
    'Pelo site, o caminho é parecido: entre na sua conta do Mercado Pago e abra "Pix" no menu lateral.',
  ],
  seJaTem:
    "Se você já tem uma chave Pix cadastrada nessa conta, não precisa fazer nada.",
} as const;

/**
 * Aviso de chave de conta de TESTE (14/10/2026). É o MESMO texto que a edge
 * `credenciais-mercado-pago` manda em `aviso` quando a conta é de teste e a loja
 * não declarou modo de teste — repetido aqui para o resumo do topo da seção
 * continuar avisando depois que a tela é reaberta (o `aviso` da edge só chega na
 * resposta do salvar/testar). Há um teste que confere os dois lados.
 */
export const AVISO_CHAVES_DE_TESTE =
  'Essas chaves são de TESTE. Para vender de verdade, troque pelas chaves de PRODUÇÃO (aba "Credenciais de produção" no painel do Mercado Pago). O PIX fica desligado até lá.';

/**
 * O mesmo aviso SEM a última frase: para a tela que lê uma loja em que o PIX
 * ainda aparece LIGADO (a loja só desliga quando alguém testa ou salva de
 * novo) — dizer "fica desligado" ali seria mentira. É igual à edge.
 */
export const AVISO_BASE_CHAVES_DE_TESTE =
  'Essas chaves são de TESTE. Para vender de verdade, troque pelas chaves de PRODUÇÃO (aba "Credenciais de produção" no painel do Mercado Pago).';

/**
 * O mesmo aviso, para a loja que DECLAROU o modo de teste (`modo_de_teste:
 * true` na resposta da edge — ex.: a loja de desenvolvimento): chave de teste é
 * o esperado ali, então não se diz que as clientes não conseguem pagar. Igual
 * (menos o ponto final) ao aviso curto da edge; um teste confere os dois lados.
 */
export const AVISO_CHAVE_DE_TESTE_EM_MODO_DE_TESTE =
  "Chave de TESTE: o PIX não vai receber dinheiro de verdade.";

/** Mesmo aviso da edge: o servidor substitui o e-mail do cliente pelo de teste. */
export const AVISO_MODO_DE_TESTE_EM_PRODUCAO =
  "Seu app está em modo de teste: os pagamentos com cartão vão ao Mercado Pago com um e-mail de teste no lugar do e-mail do cliente, o que pode fazer o cartão ser recusado. Peça para desligar o modo de teste (segredo MP_SANDBOX_PAYER_EMAIL) no servidor.";

/** Recado de segurança exibido embaixo do formulário. */
export const RECADO_DE_SEGURANCA =
  "Suas chaves ficam guardadas cifradas no servidor do seu app. Ninguém vê a chave secreta inteira — nem aqui na tela, que mostra só o finalzinho para você reconhecer qual colou.";

/**
 * Textos do bloco "Cartão pelo app" (FormasDePagamentoCard.tsx). Fatos da
 * spec `2026-09-26-cartao-online-design.md`: nasce desligado (decisão 7 — o
 * Brick monta iframes do Mercado Pago que ainda não foram provados em
 * produção; a lojista liga e confere com uma compra pequena), débito é o que o
 * Mercado Pago liberar para a conta (decisão 5 — no Brasil, hoje, em geral
 * só Elo) e os juros do parcelamento são do comprador (decisão 6).
 */
export const CARTAO_PELO_APP = {
  titulo: "Cartão pelo app",
  subtitulo: "Crédito e débito pagos na hora, pelo Mercado Pago",
  // O interruptor liga o cartão para a loja INTEIRA, e com a chave de produção
  // o Mercado Pago recusa cartão de teste: mandar "fazer um pedido de teste com
  // cartão de teste" antes de ligar faria o cartão parecer quebrado.
  // Pagar a si mesma (26/11/2026): a compra de conferência feita com o e-mail
  // da conta que recebe é recusada pelo Mercado Pago (a mesma conta não paga e
  // recebe) — a lojista via o erro e achava que o app não funciona. A frase
  // casa com a que `criar-pagamento` devolve nesse caso.
  testeAntes:
    "Ao ligar, o cartão já aparece para todos os clientes. Para conferir, faça uma compra de valor baixo e devolva o valor depois, no Mercado Pago. Atenção: o Mercado Pago não deixa a mesma conta pagar e receber. O Mercado Pago compara a conta de quem paga, que é ligada ao e-mail: por isso, entre na loja com OUTRO e-mail, que não seja o da sua conta do Mercado Pago. Cartão de teste só funciona com a chave de teste; com a chave de produção ele é recusado.",
  semPix:
    "Deixe o pagamento pelo app liberado antes (seção Mercado Pago: as três chaves salvas e testadas): o cartão usa as mesmas chaves e só aparece para o cliente com o pagamento pelo app ligado.",
  leituraFalhou:
    "Não foi possível ler a configuração do cartão. Recarregue a página para tentar de novo.",
  conferirFalhou:
    "Não foi possível conferir o que está salvo agora. Nada foi alterado. Tente de novo.",
  debito:
    "No débito, o Mercado Pago aceita as bandeiras liberadas para a sua conta (hoje, em geral, só Elo).",
  parcelas:
    "Os juros das parcelas ficam com o cliente, como o Mercado Pago cobra por padrão.",
} as const;
