/**
 * Texto do histórico de cotações de frete para quem não é programadora.
 *
 * A edge `calculate-shipping` grava em `shipping_calculation_logs` o motivo de
 * cada falha. Quase sempre é frase da loja ("Sem credencial cadastrada…"),
 * mas no ramo de falha de API o motivo é o corpo BRUTO que a transportadora
 * devolveu: "Melhor Envio API retornou 422: {…}", JSON ou até uma página HTML
 * de gateway. Isso a lojista não lê. Aqui o corpo bruto vira uma frase; a
 * tela guarda a frase inteira no `title`, sem o corte da tabela.
 *
 * Por que não `mensagemDeErroDoPainel`: ela trocaria por frase genérica
 * também o motivo acionável que a edge escreve em português ("Conecte a
 * transportadora…"). Aqui as frases acionáveis passam sem alteração.
 *
 * Funções puras: sem hook, sem Supabase e sem importar componente.
 */

const NAO_RESPONDEU_DIREITO = "A transportadora não respondeu direito";
const TENTE_DE_NOVO = "Tente de novo mais tarde.";

/** Nome legível de um id de transportadora, ou `null` se não for conhecido. */
export type NomeDoProvedor = (id: string) => string | null | undefined;

// "<id>: " no começo de uma parte — a edge usa `${provedor}: ${texto}` quando
// há mais de uma transportadora ligada.
const PREFIXO_DE_PROVEDOR = /^([a-z][a-z_]*): ([\s\S]*)$/;
const PREFIXO_PARCIAL = /^Cotação parcial: /;
const PREFIXO_FALHA_AO_GRAVAR = "Falha ao gravar a cotação: ";
const FALHA_TECNICA_AO_GRAVAR =
  /\b(?:ON CONFLICT|unique or exclusion constraint|duplicate key|violates)\b|^(?:relation|column|function) .+ does not exist\b/i;

function ehFalhaTecnicaAoGravarCotacao(
  texto: string | null | undefined,
): boolean {
  return (
    !!texto &&
    texto.startsWith(PREFIXO_FALHA_AO_GRAVAR) &&
    FALHA_TECNICA_AO_GRAVAR.test(texto.slice(PREFIXO_FALHA_AO_GRAVAR.length))
  );
}
// "<Nome> API retornou <status>: <corpo>" (provedores.ts).
const API_RETORNOU = /\bAPI retornou (\d{3})\b/;
// Corpo que é JSON ou HTML, não frase.
const CORPO_CRU = /^\s*(?:[{[<])|<\s*\/?\s*(?:html|body|!doctype)\b/i;

// Mesmas três classes que a edge separa em `provedores.ts` (linhas 277-279):
// 401/403 = chave recusada; 422 com `cep_destino` = CEP inválido; o resto =
// transportadora indisponível. Cada uma pede uma ação diferente da lojista,
// então não pode virar a mesma frase.
const FRASE_CHAVE_RECUSADA =
  "A transportadora recusou a chave de acesso. Confira a chave em Transportadoras e toque em Testar.";
const FRASE_CEP_RECUSADO = "A transportadora não aceitou o CEP do cliente.";

// Falhas de rede da edge (`chamarComTempo` e `lerJson`, provedores.ts): o texto
// depois do "tempo esgotado: " / "falha de rede: " é a mensagem do runtime em
// inglês ("The signal has been aborted"), que a lojista não lê.
const TEMPO_ESGOTADO = /^tempo esgotado:/i;
const FALHA_DE_REDE = /^falha de rede:/i;
const NAO_EH_JSON = /resposta não é JSON válido/i;
const FRASE_DEMOROU =
  "A transportadora demorou demais para responder. Tente de novo mais tarde.";
const FRASE_SEM_CONEXAO =
  "Não deu para falar com a transportadora (sem conexão). Tente de novo mais tarde.";

function frase(status: string | null): string {
  return status === null
    ? `${NAO_RESPONDEU_DIREITO}. ${TENTE_DE_NOVO}`
    : `${NAO_RESPONDEU_DIREITO} (erro ${status}). ${TENTE_DE_NOVO}`;
}

// Mensagens acionáveis que calculate-shipping já grava em português.
const MOTIVO_JA_CLARO =
  /^(?:Sem credencial cadastrada para o provedor|Não foi possível ler (?:os produtos|as credenciais|a revisão)|Nenhuma transportadora ligada|Loja sem transportadora conectada|As transportadoras ligadas estão sem chave|Falta o e-mail (?:de contato técnico )?da SuperFrete|o corpo da resposta não pôde ser lido|(?:Melhor Envio|Frenet|SuperFrete)(?:: (?:resposta inesperada|a transportadora recusou a chave de acesso|credencial em modo de testes)| não consultad[oa]:))/;

const CAMINHO_DAS_TRANSPORTADORAS =
  "Ajustes → Entrega e frete → Fora da sua região → Transportadoras";
const CAMINHO_ANTIGO = "Ajustes > Transportadoras";

const LIMITE_DETALHE = 160;

function comDetalhe(frase: string, texto: string): string {
  if (!texto) return frase;
  const detalhe =
    texto.length > LIMITE_DETALHE
      ? `${texto.slice(0, LIMITE_DETALHE)}…`
      : texto;
  return `${frase} (${detalhe})`;
}

function traduzirCorpo(texto: string): string {
  const retornou = API_RETORNOU.exec(texto);
  if (retornou) {
    const status = retornou[1] ?? null;
    if (status === "401" || status === "403") return FRASE_CHAVE_RECUSADA;
    if (status === "429") {
      return `A transportadora recebeu consultas demais. ${TENTE_DE_NOVO}`;
    }
    if (status === "422" && texto.includes("cep_destino")) {
      return FRASE_CEP_RECUSADO;
    }
    return frase(status);
  }
  if (TEMPO_ESGOTADO.test(texto)) return FRASE_DEMOROU;
  if (FALHA_DE_REDE.test(texto)) return FRASE_SEM_CONEXAO;
  if (NAO_EH_JSON.test(texto)) return frase(null);
  if (CORPO_CRU.test(texto)) return frase(null);
  if (texto === "Nenhum método de envio retornado.") {
    return "Nenhuma opção de envio ficou disponível para esta cotação.";
  }
  if (
    /^Token (?:do Melhor Envio|da SuperFrete|da Frenet) ausente$/.test(texto)
  ) {
    return `Falta a chave de acesso. Salve a chave em ${CAMINHO_DAS_TRANSPORTADORAS}.`;
  }
  // O histórico também mostra motivos gravados por versões anteriores da edge.
  if (
    texto ===
    `Falta o e-mail de contato técnico da SuperFrete — preencha em ${CAMINHO_ANTIGO}.`
  ) {
    return `Falta o e-mail da SuperFrete — preencha o campo “E-mail de contato” em ${CAMINHO_DAS_TRANSPORTADORAS}.`;
  }
  if (MOTIVO_JA_CLARO.test(texto)) {
    return texto.replace(CAMINHO_ANTIGO, CAMINHO_DAS_TRANSPORTADORAS);
  }
  return comDetalhe("Não foi possível concluir a cotação.", texto);
}

/**
 * Separa a mensagem das várias transportadoras (a edge junta com " | ").
 * Um pedaço que não começa com "<id>: " continua o anterior: um corpo de API
 * pode conter " | " sem ser outra transportadora.
 */
function partesDaMensagem(texto: string): string[] {
  const partes: string[] = [];
  for (const pedaco of texto.split(" | ")) {
    if (partes.length === 0 || PREFIXO_DE_PROVEDOR.test(pedaco)) {
      partes.push(pedaco);
    } else {
      partes[partes.length - 1] = `${partes[partes.length - 1]} | ${pedaco}`;
    }
  }
  return partes;
}

/**
 * O motivo como a lojista lê. Frase em português passa igual; corpo bruto de
 * API (ou JSON/HTML) vira "A transportadora não respondeu direito (erro N).
 * Tente de novo mais tarde.". Motivo desconhecido mantém um trecho para o
 * suporte. `nomeDe` troca o id do provedor que a edge põe
 * na frente quando há mais de um ligado ("melhor_envio: …" → "Melhor Envio: …").
 */
export function motivoDaCotacao(
  texto: string | null | undefined,
  nomeDe?: NomeDoProvedor,
): string {
  if (!texto) return "";
  if (
    texto.startsWith(
      "Falha ao gravar a cotação: canceling statement due to statement timeout",
    )
  ) {
    return "A cotação foi calculada, mas o banco demorou demais para guardá-la.";
  }
  if (ehFalhaTecnicaAoGravarCotacao(texto)) {
    return "A cotação foi calculada, mas não pôde ser salva. Algumas opções de frete podem não ter aparecido para a cliente.";
  }
  if (texto.startsWith(PREFIXO_FALHA_AO_GRAVAR)) {
    return "A cotação foi calculada, mas não pôde ser salva.";
  }
  if (texto.startsWith("configuracao_mudou_durante_cotacao:")) {
    return "A configuração do frete mudou durante a cotação; nada foi guardado. Tente de novo.";
  }
  const parcial = PREFIXO_PARCIAL.test(texto);
  const resultado = partesDaMensagem(texto.replace(PREFIXO_PARCIAL, ""))
    .map((parte) => {
      const comPrefixo = PREFIXO_DE_PROVEDOR.exec(parte);
      const nome = comPrefixo?.[1] ? nomeDe?.(comPrefixo[1]) : null;
      if (comPrefixo && nome) {
        const corpo = traduzirCorpo(comPrefixo[2] ?? "");
        // A edge às vezes já escreve o nome no corpo ("Melhor Envio: resposta
        // inesperada."): repetir o prefixo daria "Melhor Envio: Melhor Envio: …".
        return corpo.startsWith(nome) ? corpo : `${nome}: ${corpo}`;
      }
      return traduzirCorpo(parte);
    })
    .join(" | ");
  return parcial ? `Cotação parcial — ${resultado}` : resultado;
}

/**
 * Coluna "Transportadora" do histórico. A edge grava o id (`melhor_envio`),
 * uma lista dos ligados ("melhor_envio, frenet") ou o id com " (Cache)" quando
 * a resposta veio da memória. Id que não é de transportadora (`local`, …) não
 * ganha nome inventado: só troca "_" por espaço.
 */
export function nomeDoProvedorNoHistorico(
  provider: string | null | undefined,
  nomeDe: NomeDoProvedor,
): string {
  if (!provider) return "";
  return provider
    .split(/,\s*/)
    .map((item) => {
      const guardada = item.endsWith(" (Cache)");
      const id = guardada ? item.slice(0, -" (Cache)".length) : item;
      const nome = nomeDe(id) ?? id.replace(/_/g, " ");
      return guardada ? `${nome} (resposta guardada)` : nome;
    })
    .join(", ");
}
