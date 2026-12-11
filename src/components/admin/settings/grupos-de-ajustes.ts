import { NOMES_DO_PAINEL, type TelaDoPainel } from "@/config/nomes-do-painel";
import type { FormaDePagamentoNaEntrega } from "@/lib/formas-de-pagamento-na-entrega";
import {
  type ChaveDosSeisPassos,
  type ConfigDosSeisPassos,
  type EstadoDoItem,
  alcanceSemNumeros,
  cepCompleto,
  entradaDosSeisPassos,
  entregaComAlcanceCurto,
  estadoDaEntrega,
  seisPassosDaLojaPronta,
} from "@/lib/loja-pronta";
import { type ConfigDaEntrega, statusDaEntrega } from "@/lib/status-da-entrega";

// Os seis grupos da tela de Ajustes (painel simples, spec 2026-10-09 §3),
// declarados UMA vez. A tela (AdminSettingsView) desenha os grupos e a ajuda
// da mesma tela lista os mesmos grupos lendo ESTA constante: se um grupo
// entrar, sair ou mudar de nome, tela e ajuda mudam juntas (era o texto
// "três grupos" escrito à mão que apodrecia).
//
// As portas de dentro dos grupos são as de PORTAS_DO_PAINEL.ajustes, com o
// nome de NOMES_DO_PAINEL; o teste confere que nenhuma se perde nem repete.
// Os acordeões (E-mail da loja, Formas de pagamento, Mercado Pago, Trocas e
// devoluções, Minha loja está no ar?) não são portas: continuam sendo montados pela tela dentro
// do grupo de cada um. As Transportadoras e as Consultas de frete saíram de
// Ajustes em 09/10/2026 (H5): moram na tela de Frete, atrás da porta.

export type ChaveDoGrupoDeAjustes =
  | "minha-loja"
  | "aparencia"
  | "entrega"
  | "pagamentos"
  | "devolucao"
  | "ferramentas";

export interface PortaDoGrupoDeAjustes {
  readonly tela: TelaDoPainel;
  /** Linha curta sob o nome da porta, no cartão. */
  readonly descricao: string;
}

export interface GrupoDeAjustes {
  readonly chave: ChaveDoGrupoDeAjustes;
  readonly titulo: string;
  /** O que o grupo traz, em uma ou duas frases — texto da ajuda. */
  readonly ajuda: string;
  /** Cartões-porta que abrem outra tela do painel (vazio = só acordeões). */
  readonly portas: readonly PortaDoGrupoDeAjustes[];
}

export const GRUPOS_DE_AJUSTES: readonly GrupoDeAjustes[] = [
  {
    chave: "minha-loja",
    titulo: NOMES_DO_PAINEL["admin-about-store"],
    ajuda:
      "Nome, logo, endereço, horário de atendimento e a descrição da loja — tudo editado numa única tela. Aqui também fica o E-mail da loja: o Gmail que envia os e-mails do pedido, com o passo a passo para cadastrá-lo. E os Pedidos de privacidade dos clientes: exclusão de conta e correção de e-mail pedidas pelo app, que a loja atende e marca aqui.",
    portas: [
      {
        tela: "admin-about-store",
        descricao: "Marca, endereço, horário e descrição",
      },
    ],
  },
  {
    chave: "aparencia",
    titulo: "Aparência do app",
    ajuda:
      "Os Banners (artes, links e agendamentos), as Vitrines (títulos, ordem e ativação), a Cor do app (a cor da sua marca nos botões, na barra do celular e na tela de abertura) e o Card de frete grátis (completo ou compacto na página inicial) que a cliente vê no app.",
    portas: [
      { tela: "admin-banners", descricao: "Artes, links e agendamentos" },
      { tela: "admin-carousels", descricao: "Títulos, ordem e ativação" },
      { tela: "admin-app-color", descricao: "A cor da sua marca no app" },
      {
        tela: "admin-free-shipping-card",
        descricao: "Aviso completo ou compacto na Home",
      },
    ],
  },
  {
    chave: "entrega",
    titulo: NOMES_DO_PAINEL["admin-shipping"],
    ajuda:
      "A tela de Entrega e frete: frete na cidade, para todo o Brasil, retirada na loja e as transportadoras (a chave de acesso, o teste e quem está ligado), com o histórico das consultas de frete.",
    portas: [
      {
        tela: "admin-shipping",
        descricao: "Frete local, nacional e retirada na loja",
      },
    ],
  },
  {
    chave: "pagamentos",
    titulo: "Pagamentos",
    ajuda:
      "No topo, os sinais de Pagamento online (PIX) e de Cartão pelo app (funcionando, chave ausente ou desligado); depois, Formas de pagamento (o que a loja aceita na entrega ou retirada e o Cartão pelo app) e Mercado Pago: pausar ou retomar o recebimento pelo app e, em Configurar Mercado Pago, as chaves e o teste de conexão.",
    portas: [],
  },
  {
    chave: "devolucao",
    titulo: "Regras de troca e devolução",
    ajuda:
      "Prazos, formas de devolver e o texto da política que a cliente lê antes de comprar.",
    portas: [],
  },
  {
    chave: "ferramentas",
    titulo: "Ferramentas",
    ajuda:
      "A Conexão (online ou offline) da loja neste aparelho e Minha loja está no ar? — o teste da conexão deste aparelho com a loja, com um atalho para o PIX em Pagamentos.",
    portas: [],
  },
];

// ── O subtítulo de status de cada grupo (painel simples, E5) ────────────────
//
// O cartão "Como está sua loja" (4 indicadores) saiu de Ajustes: o estado
// agora mora numa linha sob o título do grupo, calculada pela MESMA função dos
// seis passos do Início (`loja-pronta.ts`) — "Falta: WhatsApp", "Na entrega +
// PIX". Regra escrita em dois lugares diverge (lição #53), então aqui só se
// ESCOLHE qual passo fala por qual grupo e como o texto se escreve.
//
//   minha-loja  → marca + endereço + WhatsApp: "Falta: …" ou "Tudo preenchido"
//   entrega     → o passo "entrega": "Falta: CEP da loja", "Falta: confirmar até onde você entrega" ou o resumo da cidade e do país
//   pagamentos  → o passo "recebe": o que está ativo, ou "Falta: Como você recebe"
//   aparencia, devolucao, ferramentas → sem passo próprio: sem subtítulo
//
// Passo `carregando` não chuta: o grupo fica SEM subtítulo. Na entrega isso
// vale enquanto a leitura das transportadoras não chegou — e, se ela falhar,
// continua sem subtítulo até a próxima vez que a aba Ajustes ficar ativa (a
// tela relê a cada volta).

/** Os três níveis do PIX pelo app em Ajustes (o mesmo do termômetro). */
export type NivelDoPixEmAjustes = "ok" | "alerta" | "off";

export interface EntradaDosSubtitulos {
  /** A config da loja já carregada (a tela só desenha os grupos com ela). */
  readonly config: ConfigDosSeisPassos & ConfigDaEntrega;
  /** `formasPagamentoNaEntregaValidas(config.formasPagamentoEntrega)`. */
  readonly formasNaEntrega: readonly FormaDePagamentoNaEntrega[];
  /** PIX pelo app: funcionando, ligado sem chave, ou desligado. */
  readonly nivelDoPix: NivelDoPixEmAjustes;
  /**
   * Nomes das transportadoras com cotação REAL ligada (chave salva e, quando
   * o provedor exige, e-mail de contato válido) — o que Ajustes lê de
   * `ler_configuracao_frete` (a mesma leitura da tela de Frete), de novo a
   * cada vez que a aba fica ativa. `null` = a leitura ainda não chegou (ou
   * falhou): com cobertura nacional a entrega fica SEM subtítulo (nada de
   * "a confirmar"), até a próxima leitura.
   */
  readonly nomesLigados: readonly string[] | null;
  /**
   * Cartão pelo app (crédito ou débito) ligado, lido pela MESMA leitura do
   * bloco "Cartão pelo app". `null`/ausente = a leitura ainda não chegou (ou
   * falhou): o resumo não chuta e fica sem a palavra "cartão".
   */
  readonly cartaoLigado?: boolean | null;
}

interface EntregaEmAjustes {
  readonly estado: EstadoDoItem;
  /** "Falta: CEP da loja", quando `pendente`; o resumo curto, quando `feito`. */
  readonly texto: string;
}

// O fato "entrega" dos seis passos vem de `estadoDaEntrega` (loja-pronta.ts),
// a MESMA regra do cartão do Início: pronta = CEP completo da loja E alcance
// que cobre a cidade (o aviso da tela de Frete). O texto do
// subtítulo, esse sim, usa o que Ajustes TEM em mãos (nenhuma chamada nova):
// `statusDaEntrega` diz a cidade e o país. Sem transportadora o passo continua
// feito (a entrega na cidade já funciona) e o texto avisa "Sem transportadora".
function entregaEmAjustes(
  config: ConfigDaEntrega & Pick<ConfigDosSeisPassos, "localCepRange">,
  nomesLigados: readonly string[] | null,
): EntregaEmAjustes {
  const estado = estadoDaEntrega(config, false);
  if (estado === "pendente") {
    // Há CEP, mas o alcance é curto: falta ampliar, não cadastrar o CEP.
    // Em "Só retiro" não há alcance: com CEP, o que falta é o endereço.
    return {
      estado,
      texto:
        config.localDeliveryEnabled === false && config.originCep
          ? "Falta: endereço da loja"
          : entregaComAlcanceCurto(config)
            ? "Falta: confirmar até onde você entrega"
            : cepCompleto(config.originCep) &&
                alcanceSemNumeros(config.localCepRange)
              ? "Falta: corrigir a faixa de CEP"
              : "Falta: CEP da loja",
    };
  }
  const soNaCidade = (config.shippingCoverage || "national") === "local";
  if (nomesLigados === null && !soNaCidade) {
    return { estado, texto: "" };
  }
  const [local, nacional] = statusDaEntrega({
    config,
    credsErro: nomesLigados === null,
    nomesLigados: nomesLigados ?? [],
  });
  return { estado, texto: `${local.valor} · ${nacional.valor}` };
}

function textoDoRecebimento(
  formasNaEntrega: readonly FormaDePagamentoNaEntrega[],
  nivelDoPix: NivelDoPixEmAjustes,
  cartaoLigado: boolean,
): string {
  const naEntrega = formasNaEntrega.length > 0 ? "Na entrega" : null;
  // O cartão pelo app usa as MESMAS chaves e só aparece para a cliente com o
  // pagamento pelo app ligado: com PIX desligado ele não conta; sem a chave,
  // ele quebra junto com o PIX.
  if (nivelDoPix === "ok") {
    return [naEntrega, "PIX", cartaoLigado ? "cartão" : null]
      .filter((parte) => parte !== null)
      .join(" + ");
  }
  // Ligado sem a chave pública: o PIX está QUEBRADO, não "ativo" — a mesma
  // verdade do termômetro. (Sem forma na entrega o passo nem chega aqui:
  // ele é pendente.)
  if (nivelDoPix === "alerta") {
    const semChave = cartaoLigado ? "PIX e cartão sem chave" : "PIX sem chave";
    return `${naEntrega ?? ""} · ${semChave}`;
  }
  return naEntrega ?? "";
}

/**
 * O subtítulo de status de cada grupo que tem um. Grupo ausente do mapa =
 * sem subtítulo. Lido com `.get` (índice de variável acorda o
 * object-injection do eslint).
 */
export function subtitulosDosGrupos(
  entrada: EntradaDosSubtitulos,
): ReadonlyMap<ChaveDoGrupoDeAjustes, string> {
  const { config, formasNaEntrega, nivelDoPix, nomesLigados } = entrada;
  const cartaoLigado = entrada.cartaoLigado === true;
  const entrega = entregaEmAjustes(config, nomesLigados);
  const passos = seisPassosDaLojaPronta(
    entradaDosSeisPassos(config, {
      pixOk: nivelDoPix === "ok",
      formasNaEntrega,
      // Os dois passos que Ajustes não lê: produto fica de fora da conta.
      produtos: [],
      produtosCarregando: true,
      configCarregando: false,
      entrega: entrega.estado,
    }),
  );
  const passo = (chave: ChaveDosSeisPassos) =>
    passos.find((p) => p.chave === chave);

  const subtitulos = new Map<ChaveDoGrupoDeAjustes, string>();

  const daLoja = [passo("marca"), passo("endereco"), passo("whatsapp")].filter(
    (p) => p !== undefined,
  );
  const faltam = daLoja.filter((p) => p.estado === "pendente");
  if (faltam.length > 0) {
    subtitulos.set(
      "minha-loja",
      `Falta: ${faltam.map((p) => p.rotulo).join(", ")}`,
    );
  } else if (daLoja.every((p) => p.estado === "feito")) {
    subtitulos.set("minha-loja", "Tudo preenchido");
  }

  const passoEntrega = passo("entrega");
  if (passoEntrega?.estado === "pendente" || passoEntrega?.estado === "feito") {
    // Loja nova que ainda não tocou "Está certo": o servidor não oferece a
    // entrega na cidade, então o resumo bonito ("R$ 10 por entrega") mentiria.
    // Mesmo molde do "Falta: ..." de Pagamentos logo abaixo.
    subtitulos.set(
      "entrega",
      config.entregaConfirmada === false && entrega.estado === "feito"
        ? "Falta: confirmar como você entrega"
        : entrega.texto,
    );
  }

  const recebe = passo("recebe");
  if (recebe?.estado === "pendente") {
    subtitulos.set("pagamentos", `Falta: ${recebe.rotulo}`);
  } else if (recebe?.estado === "feito") {
    subtitulos.set(
      "pagamentos",
      textoDoRecebimento(formasNaEntrega, nivelDoPix, cartaoLigado),
    );
  }

  return subtitulos;
}
