/** Limita apenas a espera da tela; a requisição pode concluir no servidor depois. */
export async function aguardarComPrazo<T>(
  requisicao: Promise<T>,
  prazoMs: number,
  erroAoEsgotar: () => Error,
): Promise<T> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      requisicao,
      new Promise<never>((_, reject) => {
        temporizador = setTimeout(() => reject(erroAoEsgotar()), prazoMs);
      }),
    ]);
  } finally {
    if (temporizador !== undefined) clearTimeout(temporizador);
  }
}

// PRAZOS DAS CONSULTAS DO CHECKOUT (14/10/2026). Rede "pendurada" conecta e
// não responde: sem prazo a tela girava para sempre, sem erro e sem botão.
// Vizinhos já existentes: busca de CEP 8 s, PIX 20 s, pedido 30 s, revisão do
// frete no envio 12 s.
//
// - 12 s: consulta barata (revisão da configuração do frete, validar e listar
//   cupons) — o mesmo prazo da revisão que o checkout já faz no envio.
// - 15 s: cotação do frete. A edge dá até 10 s a CADA transportadora
//   (`TEMPO_LIMITE_DO_PROVEDOR_MS`, em paralelo); 12 s cortaria uma cotação
//   que só está lenta e que o servidor ainda ia entregar.
export const PRAZO_DA_CONSULTA_DO_CHECKOUT_MS = 12_000;
export const PRAZO_DA_COTACAO_DO_FRETE_MS = 15_000;

// LER O CORPO DE UM ERRO HTTP DA EDGE (12/11/2026): os cabeçalhos do erro podem
// chegar e o corpo ficar pendurado na rede; o `catch` da cotação aguarda o
// código lá dentro e, sem prazo, o frete ficava em "cotando" para sempre. 5 s:
// o corpo de um erro é um JSON de poucas linhas, já em trânsito. Estourou =
// código desconhecido (a frase genérica que já existe para erro sem código).
export const PRAZO_DE_LER_O_CORPO_DO_ERRO_MS = 5_000;

// PRAZO DAS AÇÕES DO LOJISTA QUE GRAVAM NO PEDIDO (07/11/2026): marcar
// pagamento recebido (e desfazer), "O produto voltou", código de rastreio,
// anotação interna e "Já estornei". Uma gravação de uma RPC/linha, sem
// terceiros: 20 s. Só encerra a ESPERA DA TELA — o servidor pode ter gravado —,
// por isso a frase NÃO diz que falhou: diz que não houve resposta e manda
// conferir o pedido antes de tentar de novo (repetir o toque é seguro: as RPCs
// de dinheiro são idempotentes no banco).
export const PRAZO_DAS_ACOES_DO_PEDIDO_MS = 20_000;
export const MENSAGEM_ACAO_DO_PEDIDO_SEM_RESPOSTA =
  "Sem resposta da rede. Confira o pedido antes de tentar de novo.";

// PRAZO DO "REENVIAR COMPROVANTE" NA FICHA DO PEDIDO DA CLIENTE (08/11/2026).
// Rede "pendurada" conecta e não responde: o botão ficava em "Reenviando…",
// desabilitado e girando, sem aviso, até a cliente sair da tela. 20 s: o mesmo
// do envio do código por e-mail (a edge gasta até 10 s de SMTP, mais as
// leituras do banco). Só encerra a ESPERA DA TELA: o e-mail pode ter saído (e
// gasto a vaga única de e-mail do pedido). Por isso a frase NÃO diz que falhou
// nem que deu certo: diz que não dá para saber e manda conferir a caixa de
// entrada e o spam antes de repetir. A resposta tardia é descartada: depois
// deste aviso a tela nunca mais diz "reenviado".
export const PRAZO_DO_REENVIO_DO_COMPROVANTE_MS = 20_000;
export const MENSAGEM_REENVIO_DO_COMPROVANTE_SEM_RESPOSTA =
  "Sem resposta da rede. Não dá para saber se o comprovante foi enviado. Confira sua caixa de entrada e o spam antes de tentar de novo.";

// PRAZOS DE ABRIR E SALVAR UM PRODUTO NO PAINEL (08/11/2026). Rede "pendurada"
// conecta e não responde: o botão ficava em "Salvando…" para sempre e o produto
// abria num esqueleto cinza sem saída. Como nas ações do pedido, o prazo só
// encerra a ESPERA DA TELA: o servidor pode ter gravado.
//
// - 20 s: a gravação principal (um INSERT/UPDATE ou a RPC da grade). Sem
//   resposta, a frase NÃO diz que falhou nem que deu certo: manda conferir a
//   lista antes de repetir (produto novo repetido = produto duplicado na loja).
// - 15 s: abrir um produto (duas consultas em sequência, sob UM prazo só).
// - 10 s: conferir SKU de variação antes de gravar. Sem veredito o cadastro
//   segue (já era assim: a colisão real vira o 23505 traduzido).
// - 5 s: o que sobra DEPOIS de a gravação ter dado certo (reler o catálogo,
//   copiar a foto removida para o backup). Não pode segurar o botão: passou
//   disso, a tela diz "Salvo" e o resto termina em segundo plano.
export const PRAZO_DE_GRAVAR_O_PRODUTO_MS = 20_000;
export const PRAZO_DE_LER_O_PRODUTO_MS = 15_000;
export const PRAZO_DE_CONFERIR_O_SKU_MS = 10_000;
export const PRAZO_DO_QUE_SOBRA_APOS_GRAVAR_O_PRODUTO_MS = 5_000;
export const MENSAGEM_PRODUTO_NOVO_SEM_RESPOSTA =
  "Sem resposta da rede. Não dá para saber se o produto foi salvo. Confira a lista de Produtos antes de publicar de novo, para não criar o produto duas vezes.";
// A grade sem resposta DEPOIS de o produto já ter voltado criado: o produto
// existe (isso se sabe), o que não se sabe é se as variações entraram.
export const MENSAGEM_PRODUTO_NOVO_GRADE_SEM_RESPOSTA =
  "O produto foi criado e está desligado. A rede não respondeu ao salvar as variações e não dá para saber se elas entraram. Abra o produto e confira as variações antes de cadastrá-las de novo ou de restaurar o rascunho, para não repetir as que já entraram.";
export const MENSAGEM_PRODUTO_EDICAO_SEM_RESPOSTA =
  "Sem resposta da rede. Não dá para saber se as alterações foram salvas. Confira o produto na lista de Produtos antes de salvar de novo.";
// EXCLUIR PRODUTO (11/11/2026): o UPDATE do soft-delete sob o mesmo prazo de
// gravar. Estourou: a rede não respondeu e o servidor pode ter excluído — a
// frase não diz que falhou. Repetir é seguro (o mesmo UPDATE de `deleted_at`).
export const MENSAGEM_PRODUTO_EXCLUSAO_SEM_RESPOSTA =
  "Sem resposta da rede. Não dá para saber se o produto foi excluído. Confira a lista de Produtos antes de tentar de novo.";
export const MENSAGEM_PRODUTO_LEITURA_SEM_RESPOSTA =
  "A conexão está lenta e o produto não carregou. Confira a conexão e tente de novo.";

// DUPLICAR PRODUTO (08/11/2026): a cópia de cada foto no armazenamento tinha
// prazo nenhum e prendia o diálogo em "Duplicando…" com rede que conecta e não
// responde. 15 s por foto (as cópias saem em paralelo; é uma cópia dentro do
// servidor, sem subir arquivo). Estourou: o diálogo se solta e a frase diz a verdade
// desta etapa — a cópia das fotos vem ANTES de gravar o produto, então nenhum produto
// foi criado ainda e repetir é seguro. (A etapa de gravar a cópia tem o aviso do hook.)
export const PRAZO_DE_COPIAR_A_FOTO_PARA_DUPLICAR_MS = 15_000;
export const MENSAGEM_PRODUTO_DUPLICAR_SEM_RESPOSTA =
  "Sem resposta da rede ao copiar as fotos. O produto ainda não foi duplicado: tente de novo em instantes.";

// PRAZO DAS CONSULTAS DO PAINEL (Início e CRM): rede que conecta e não responde
// deixava o "carregando" ligado para sempre, o botão Sincronizar preso e a volta
// ao app sem reler. 20 s, o mesmo do Início (`usePainelInicio`). Estourou = falha
// com "Tentar de novo"; só encerra a ESPERA da tela, a consulta não grava nada.
export const PRAZO_DA_CONSULTA_DO_PAINEL_MS = 20_000;

/** Avisa sobre a demora sem encerrar a consulta. O retorno cancela só o aviso. */
export function programarAvisoDeConsultaDoPainel(
  avisar: () => void,
): () => void {
  let temporizador: ReturnType<typeof setTimeout> | undefined = setTimeout(
    () => {
      temporizador = undefined;
      avisar();
    },
    PRAZO_DA_CONSULTA_DO_PAINEL_MS,
  );
  return () => {
    if (temporizador !== undefined) clearTimeout(temporizador);
    temporizador = undefined;
  };
}

// PRAZO DA GRAVAÇÃO DO CARRINHO NO SERVIDOR (12/11/2026): a RPC que sincroniza
// o carrinho (uma por vez) numa rede que conecta e não responde deixava a trava
// de "gravação em andamento" ligada para sempre — a tela mostrava a quantidade
// nova e nenhum envio acontecia até recarregar o app. 20 s, como as outras
// gravações de uma RPC. Estourou = falha recuperável (mesmo reenvio de sempre,
// com o carrinho de AGORA); a resposta tardia da gravação abandonada é ignorada.
export const PRAZO_DE_GRAVAR_O_CARRINHO_MS = 20_000;

// PRAZO DE "VOCÊ TAMBÉM PODE GOSTAR" NA PÁGINA DO PRODUTO (12/11/2026): rede que
// conecta e não responde deixava a seção em esqueletos cinza para sempre. São duas
// consultas em sequência (a função das recomendações e as variações das peças),
// sob UM prazo só: 15 s, o mesmo de abrir um produto. Estourou = cai no caminho
// de falha que já existe (a seção some, ou fica a cópia guardada); só encerra a
// ESPERA da tela, a consulta não grava nada.
export const PRAZO_DAS_RECOMENDACOES_DO_PRODUTO_MS = 15_000;

// PRAZO DA CONSULTA DOS BANNERS DA HOME (13/11/2026): rede que conecta e não
// responde deixava `isLoaded` falso e a faixa de banners em esqueleto para
// sempre, sem aviso. É uma leitura só, no mesmo boot da configuração da loja:
// 20 s, o mesmo de `PRAZO_DA_LEITURA_DA_CONFIG_MS`. Estourou = o mesmo caminho
// da falha comum (a home segue sem a faixa e a próxima tentativa pede de novo);
// só encerra a ESPERA da tela, a consulta não grava nada, e a resposta tardia
// é descartada.
export const PRAZO_DA_CONSULTA_DOS_BANNERS_MS = 20_000;

// PRAZO DE CADA CONSULTA DA RODADA DE SINCRONIZAÇÃO (13/11/2026): o `catchUp` do
// motor de tempo real pede configuração, categorias, banners e o resumo dos
// produtos juntos. Rede que conecta e não responde deixava UMA delas sem
// resposta, a rodada parada e a trava de "rodada em andamento" ligada: a volta
// da conexão caía na trava e o preço antigo ficava na vitrine. 20 s por
// consulta (o mesmo da leitura da configuração). Estourou = só aquela consulta
// falha, as outras seguem e a próxima rodada tenta de novo; só encerra a ESPERA
// (a consulta não grava nada) e a resposta tardia é descartada.
export const PRAZO_DA_CONSULTA_DA_SINCRONIZACAO_MS = 20_000;

// PRAZOS DA ETIQUETA DE ENVIO NA FICHA DO PEDIDO (13/11/2026). Rede "pendurada"
// conecta e não responde: "Confirmar e gerar" e "Cancelar" ficavam apagados em
// "Gerando…" para sempre (a trava é por pedido e sobrevive a sair e voltar) e
// "Atualizar rastreio" ficava desativado. Só encerram a ESPERA DA TELA.
//
// - 30 s: COMPRAR a etiqueta. É a edge com o provedor externo por trás (Melhor
//   Envio, até seis chamadas encadeadas) e gasta SALDO real: o maior prazo que o
//   projeto já pratica para uma operação de gravação externa, o mesmo da edge de
//   devolução (`PRAZO_DA_EDGE_MS`) e do cancelamento. Estourou, a etiqueta PODE
//   ter sido comprada: a tela não diz que deu certo nem que falhou, relê o
//   pedido e deixa tentar de novo — o servidor reivindica o pedido e a 2ª
//   chamada devolve `already: true`, então não há compra dupla.
// - 15 s: consultar o rastreio (leitura no provedor; a edge só grava o código).
//   Estourou: solta o botão e diz que não deu para consultar.
export const PRAZO_DA_COMPRA_DA_ETIQUETA_MS = 30_000;
export const PRAZO_DA_CONSULTA_DO_RASTREIO_MS = 15_000;
export const MENSAGEM_COMPRA_DA_ETIQUETA_SEM_RESPOSTA =
  "Sem resposta da rede. Não dá para saber se a etiqueta foi gerada. Confira o pedido e a sua conta do Melhor Envio (Meus envios) antes de tentar de novo.";

// PRAZO DE LER O TAMANHO E A COR DOS ITENS NA FICHA DO PEDIDO (13/11/2026): a
// ficha lê o código e o rótulo das variações (duas consultas em sequência, sob
// UM prazo só) e o botão Imprimir espera essa leitura. Rede "pendurada"
// conecta e não responde: o botão ficava desligado em "Carregando o tamanho e
// a cor…" para sempre, sem aviso e sem "Tentar de novo". 15 s, o mesmo de abrir
// um produto. Estourou = a falha comum da leitura (aviso na ficha, Imprimir
// desligado com o motivo e "Tentar de novo"); só encerra a ESPERA da tela, a
// consulta não grava nada, e a resposta tardia é descartada.
export const PRAZO_DA_LEITURA_DO_TAMANHO_E_COR_MS = 15_000;

// PRAZO DE GRAVAR O CONTATO DO MOTOTÁXI NO FRETE (17/11/2026): a RPC é a
// PRIMEIRA gravação do Salvar do frete; rede "pendurada" deixava o botão em
// "Salvando…" para sempre e as regras seguintes nem saíam. 20 s, como as outras
// gravações de uma RPC. Só encerra a ESPERA da tela: o contato pode ter sido
// gravado. Repetir é seguro (upsert da linha única, mesmos valores).
export const PRAZO_DE_GRAVAR_O_CONTATO_DO_MOTOTAXI_MS = 20_000;
export const MENSAGEM_MOTOTAXI_SEM_RESPOSTA =
  "Sem resposta da rede. O contato do mototáxi pode ter sido salvo; o resto do frete não foi enviado. Tentar de novo é seguro.";

// PRAZOS DAS GRAVAÇÕES DO ENVIO EM "AVISAR CLIENTES" (17/11/2026). Rede
// "pendurada" conecta e não responde: o botão ficava em "Enviando Notificação…"
// para sempre e reenviar depois de recarregar podia duplicar avisos. Só
// encerram a ESPERA DA TELA; o servidor pode ter gravado.
//
// - 20 s: uma linha ou um lote de avisos (registro no histórico, avisos dentro
//   do app, ajuste final do histórico), o prazo das outras gravações de uma linha.
// - 60 s: a chamada da `send-push`. A edge para de abrir lote novo aos 50 s
//   (`ORCAMENTO_DE_TEMPO_MS`) e então responde: 60 s não corta um envio só lento.
export const PRAZO_DA_GRAVACAO_DO_ENVIO_DE_PUSH_MS = 20_000;
export const PRAZO_DA_EDGE_DE_ENVIO_DE_PUSH_MS = 60_000;

/** Frase para quem está na tela: o que aconteceu e o que fazer. */
export const MENSAGEM_CONEXAO_LENTA =
  "A conexão está lenta. Toque em Tentar de novo.";

/** Mesmo molde do `PEDIDO_SEM_RESPOSTA`: erro com `code`, texto em português. */
export const CODIGO_CONSULTA_SEM_RESPOSTA = "CONSULTA_SEM_RESPOSTA";

export function erroDeConsultaSemResposta(
  mensagem: string = MENSAGEM_CONEXAO_LENTA,
): Error {
  return Object.assign(new Error(mensagem), {
    code: CODIGO_CONSULTA_SEM_RESPOSTA,
  });
}

/** Sem rejeição identificada do servidor, a gravação pode ter sido concluída. */
export function ehGravacaoIncerta(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const { code, name } = erro as { code?: unknown; name?: unknown };
  if (name === "BannerIndisponivel") return false;
  return ehConsultaSemResposta(erro) || typeof code !== "string" || code === "";
}

export function ehConsultaSemResposta(erro: unknown): boolean {
  return (
    typeof erro === "object" &&
    erro !== null &&
    (erro as { code?: unknown }).code === CODIGO_CONSULTA_SEM_RESPOSTA
  );
}

// A CONEXÃO CAIU SEM RESPOSTA (27/11/2026): no iPhone, trocar de app no meio
// de uma gravação derruba o fetch na hora ("Load failed") — o servidor pode
// já ter gravado. O supabase-js não lança; devolve `{ error }` (formas
// conferidas em node_modules, 2.117.2):
// - postgrest-js: `{ message: "TypeError: Failed to fetch", code: "" }`
//   (objeto simples no `.catch` do `then`, `PostgrestError` no
//   `toTransportFailure`). O texto de rede é o que separa a queda de um corpo
//   HTTP sem código (502 de gateway): esse o servidor respondeu.
// - functions-js: `FunctionsFetchError` (o fetch da edge rejeitou). Também
//   aparece com a função não publicada (gateway sem CORS); tratar como
//   incerto só pede para conferir antes de repetir.
// Fica de fora de propósito o `ehGravacaoIncerta` (todo erro sem código é
// incerto, inclusive o HTTP com corpo) e o `AbortError` (o app cancelou).
const MENSAGEM_DE_FETCH_QUE_CAIU =
  /^TypeError: (failed to fetch|load failed|networkerror|network request failed)/i;

export function ehConexaoCaiuSemResposta(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null) return false;
  const { code, name, message } = erro as {
    code?: unknown;
    name?: unknown;
    message?: unknown;
  };
  if (name === "FunctionsFetchError") return true;
  return (
    code === "" &&
    typeof message === "string" &&
    MENSAGEM_DE_FETCH_QUE_CAIU.test(message)
  );
}
