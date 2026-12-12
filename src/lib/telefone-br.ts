/**
 * Telefone brasileiro só com dígitos, sem o código do país.
 *
 * WhatsApp colado como "+55 34 99999-1234" tem 13 dígitos; as máscaras liam
 * o "55" como DDD e cortavam os últimos. Aqui: fica só com dígitos e, se
 * sobrarem 12 ou 13 começando por 55, tira o 55. Com 10 ou 11 dígitos o "55"
 * é DDD de verdade (Rio Grande do Sul) e fica. Número estrangeiro (12+
 * dígitos sem 55 na frente) passa como está.
 *
 * O "+55" explícito identifica o país mesmo num número ainda incompleto.
 * `colagem: false` preserva o 55 sem "+". Quem tem DDD 55 e digita um
 * 12º dígito por engano não pode ter o número trocado: na digitação sem "+"
 * o excedente é cortado pela máscara, nunca reinterpretado como país.
 *
 * ZERO NA FRENTE: DDD brasileiro nunca começa com 0. O "0" inicial é o
 * prefixo de tronco ("034 99999-1234") e é descartado na colagem e na
 * digitação — sem isso a máscara lia "03" como DDD e o número virava outro.
 * Só na colagem, "0" + 2 dígitos de operadora + DDD + número ("014 34
 * 99999-1234", sobram 12 ou 13 dígitos) também perde a operadora. "00" é
 * discagem internacional: só os zeros saem ("0055 34…" cai no 55 do país).
 * O mesmo vale para o "0" de tronco escrito DEPOIS do código do país
 * ("+55 (011) 99999-8888", "+55 034 …", "0055 011 …"): sai o 55 e sai o 0,
 * para o campo nunca exibir "(01) 19999-98888" nem salvar 12 dígitos.
 */
export function limparTelefoneBrasileiro(
  valor: string | null | undefined,
  opcoes: { colagem?: boolean } = {},
): string {
  const colagem = opcoes.colagem ?? true;
  const texto = (valor || "").trim();
  let digitos = texto.replace(/\D/g, "");
  if (digitos.startsWith("0")) {
    const comOperadora = !digitos.startsWith("00");
    digitos = digitos.replace(/^0+/, "");
    if (
      colagem &&
      comOperadora &&
      (digitos.length === 12 || digitos.length === 13) &&
      !digitos.startsWith("55")
    ) {
      digitos = digitos.slice(2);
    }
  }
  const paisExplicito = texto.startsWith("+55");
  const paisNaColagem =
    colagem &&
    (digitos.length === 12 ||
      digitos.length === 13 ||
      (digitos.length === 14 && digitos[2] === "0" && digitos[3] !== "0"));
  if (digitos.startsWith("55") && (paisExplicito || paisNaColagem)) {
    return digitos.slice(2).replace(/^0+/, "");
  }
  return digitos;
}

/**
 * O campo recebeu uma COLAGEM (ou preenchimento automático)? Sim quando o
 * texto começa com "+" ou quando ganhou 2+ dígitos de uma vez em relação ao
 * valor anterior. Digitação tecla a tecla ganha 1; apagar ganha menos que 0.
 */
export function ehColagemDeTelefone(novo: string, anterior: string): boolean {
  if ((novo || "").trim().startsWith("+")) return true;
  const ganho =
    (novo || "").replace(/\D/g, "").length -
    (anterior || "").replace(/\D/g, "").length;
  return ganho >= 2;
}

/**
 * Dígitos do campo depois de uma alteração. `anterior` ausente (valor que
 * veio de fora, como o WhatsApp do perfil) conta como colagem.
 */
export function digitosDoTelefoneDoCampo(
  novo: string,
  anterior?: string,
): string {
  const colagem =
    anterior === undefined ? true : ehColagemDeTelefone(novo, anterior);
  return limparTelefoneBrasileiro(novo, { colagem });
}

// Códigos de Área (DDD) em uso no Brasil, conforme a Anatel.
const DDDS_BRASILEIROS = new Set(
  (
    "11 12 13 14 15 16 17 18 19 " +
    "21 22 24 27 28 " +
    "31 32 33 34 35 37 38 " +
    "41 42 43 44 45 46 47 48 49 " +
    "51 53 54 55 " +
    "61 62 63 64 65 66 67 68 69 " +
    "71 73 74 75 77 79 " +
    "81 82 83 84 85 86 87 88 89 " +
    "91 92 93 94 95 96 97 98 99"
  ).split(" "),
);

/** Recebe os dígitos nacionais, já sem código do país. */
export function dddBrasileiroValido(digitosNacionais: string): boolean {
  return DDDS_BRASILEIROS.has(digitosNacionais.slice(0, 2));
}

/** Dígitos de um celular completo (DDD + 9 + 8). */
const DIGITOS_DO_CELULAR = 11;
/** Teto de dígitos que o campo guarda quando passa do celular (excedente visível). */
const MAX_DIGITOS_COM_EXCEDENTE = 15;

/**
 * O que fazer com dígitos além do 11º. NUNCA cortar em silêncio: "1198765432199"
 * colado virava "(11) 98765-4321", um celular válido, e a cliente não via que o
 * número mudou. O excedente fica na tela, `celularBrasileiroCompleto` reprova e
 * a mensagem de erro que já existe aparece. Única exceção: a tecla extra
 * digitada NO FIM de um número já completo é ignorada, porque o número na tela
 * continua exatamente o de antes (quem tem DDD 55 e erra um dígito não perde
 * nada). Colagem enorme é limitada a 15 dígitos, o que continua reprovando.
 */
export function digitosComExcedenteVisivel(
  digitos: string,
  anterior: string | undefined,
): string {
  if (digitos.length <= DIGITOS_DO_CELULAR) return digitos;
  const antes = (anterior ?? "").replace(/\D/g, "");
  if (
    antes.length === DIGITOS_DO_CELULAR &&
    digitos.length === DIGITOS_DO_CELULAR + 1 &&
    digitos.startsWith(antes)
  ) {
    return antes;
  }
  return digitos.slice(0, MAX_DIGITOS_COM_EXCEDENTE);
}

/**
 * Máscara do WhatsApp do checkout e da busca de pedido: "(DD) NNNNN-NNNN".
 * Dígitos além do 11º ficam depois do hífen (ver `digitosComExcedenteVisivel`),
 * para a validação reprovar em vez de a máscara trocar o número.
 */
export function mascaraWhatsappBr(novo: string, anterior?: string): string {
  if (/^\+5{0,2}$/.test(novo.trim())) return novo.trim();
  const numbers = digitosComExcedenteVisivel(
    digitosDoTelefoneDoCampo(novo, anterior),
    anterior,
  );
  if (numbers.length <= 2) return numbers;
  if (numbers.length <= 7)
    return `(${numbers.slice(0, 2)}) ${numbers.slice(2)}`;
  return `(${numbers.slice(0, 2)}) ${numbers.slice(2, 7)}-${numbers.slice(7)}`;
}

/**
 * O WhatsApp do checkout é um CELULAR COMPLETO: DDD + 9 + 8 dígitos (11).
 * Conta DÍGITOS, nunca caracteres do texto formatado — com 10 dígitos a
 * máscara já chega a 14 caracteres ("(34) 98887-777"), e a régua antiga
 * (`length >= 14`) liberava o Finalizar com um número que não existe.
 * Aceita o texto da máscara, o número cru e o colado com +55.
 */
export function celularBrasileiroCompleto(
  valor: string | null | undefined,
): boolean {
  const digitos = limparTelefoneBrasileiro(valor);
  return (
    digitos.length === DIGITOS_DO_CELULAR &&
    digitos[2] === "9" &&
    dddBrasileiroValido(digitos)
  );
}

/** Texto do erro do campo WhatsApp do checkout quando o celular não está completo. */
export function mensagemDeWhatsappIncompleto(
  valor: string | null | undefined,
): string {
  const digitos = limparTelefoneBrasileiro(valor);
  if (
    digitos.length === DIGITOS_DO_CELULAR &&
    digitos[2] === "9" &&
    !dddBrasileiroValido(digitos)
  ) {
    return "Confira o WhatsApp: DDD inválido";
  }
  return digitos.length === 10
    ? "Confira o WhatsApp: faltou um número (DDD + 9 + 8 dígitos)"
    : "Confira o WhatsApp: precisa de DDD + 9 + 8 dígitos";
}

/**
 * WhatsApp da LOJA para mostrar na tela: "(34) 98888-0016". O número da loja
 * costuma estar guardado com o 55 do país (13 dígitos); sem tirá-lo a máscara
 * não cabe e o número aparecia cru. Fixo (10 dígitos) e celular (11) formatam;
 * qualquer outro formato volta como veio — não inventa nem corta dígito.
 * Só para exibir: o link do WhatsApp continua usando o número gravado.
 */
export function telefoneDaLojaParaExibicao(
  valor: string | null | undefined,
): string {
  const nacional = limparTelefoneBrasileiro(valor);
  if (nacional.length === 11)
    return `(${nacional.slice(0, 2)}) ${nacional.slice(2, 7)}-${nacional.slice(7)}`;
  if (nacional.length === 10)
    return `(${nacional.slice(0, 2)}) ${nacional.slice(2, 6)}-${nacional.slice(6)}`;
  return valor ?? "";
}

/**
 * Máscara do telefone do cadastro. Até 11 dígitos formata; acima disso
 * (número estrangeiro ou excedente da digitação) mantém o texto, cortado em
 * 15 caracteres, como sempre foi — desde que o corte não leve dígito embora.
 * Se levaria ("(11) 98765-4321 99" tem 18 caracteres), o corte deixaria um
 * celular válido no lugar do que foi colado: ficam os dígitos (até 15), e a
 * validação reprova. A tecla extra no fim de um número completo é ignorada
 * (ver `digitosComExcedenteVisivel`).
 */
export function mascaraTelefoneDoCadastro(
  novo: string,
  anterior?: string,
): string {
  if (/^\+5{0,2}$/.test(novo.trim())) return novo.trim();
  const numbers = digitosComExcedenteVisivel(
    digitosDoTelefoneDoCampo(novo, anterior),
    anterior,
  );
  if (numbers.length <= 11) {
    let formatted = numbers;
    if (numbers.length > 2)
      formatted = `(${numbers.slice(0, 2)}) ${numbers.slice(2)}`;
    if (numbers.length > 7)
      formatted = `(${numbers.slice(0, 2)}) ${numbers.slice(2, 7)}-${numbers.slice(7, 11)}`;
    return formatted;
  }
  const corte = novo.slice(0, 15);
  return corte.replace(/\D/g, "").length === novo.replace(/\D/g, "").length
    ? corte
    : numbers;
}

/** Mensagem exibida nos campos da cliente quando o número começa com DDI de outro país. */
export const MENSAGEM_TELEFONE_ESTRANGEIRO =
  "Número de outro país ainda não é aceito. Para o Brasil, use só DDD + número.";

/**
 * Diz se o texto digitado/colado no campo de WhatsApp traz código de outro país:
 * começa com "+" (ignorando espaços iniciais) e não começa com "+55" — mesma
 * lógica do caixa (`linkWhatsappDoClienteDoBalcao`). Os prefixos em digitação
 * ("+" e "+5") ficam de fora para permitir digitar "+55…" tecla a tecla.
 */
export function telefoneEstrangeiroNaEntrada(
  valor: string | null | undefined,
): boolean {
  // Marcas invisiveis de direcao (U+200E/200F/202A-202E/2066-2069) e BOM vem
  // coladas junto do numero copiado de contatos/WhatsApp; sem tira-las o "+51"
  // deixava de ser o comeco do texto e o numero passava para a mascara.
  const texto = (valor ?? "").replace(
    /^[\s\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/,
    "",
  );
  if (!texto.startsWith("+")) return false;
  if (texto.startsWith("+55")) return false;
  if (/^\+5?$/.test(texto.trim())) return false;
  return true;
}
