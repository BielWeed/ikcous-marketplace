// A CHAVE DA COMPRA — idempotência do lado do cliente (laudo caça-bugs
// 31/08, A1). A metade que DECIDE é o servidor (migration 20261038000000:
// `p_idempotency_key` na create_marketplace_order_v23/v24 + índice único);
// este arquivo só garante que a retentativa REPITA a chave em vez de
// inventar outra.
//
// POR QUE A CHAVE PERTENCE À COMPRA, NÃO AO CLIQUE: a trava síncrona do
// checkout (`travaDeEnvio`) já fecha o duplo toque no mesmo tique. O que
// ela não fecha é a retentativa DEPOIS: rede caiu com o pedido já gravado,
// o cliente viu o erro e aperta Finalizar de novo. Sem chave estável, o
// segundo pedido nasce inteiro — estoque e cupom debitados em dobro. Com
// ela, o servidor reconhece a compra e devolve o pedido original.
//
// POR QUE localStorage, COM DONO E VALIDADE (caça 7, 26/10/2026): o recarregar
// da página é uma retentativa real (pedido gravado, resposta perdida, F5) —
// e FECHAR e abrir o app também. No sessionStorage a chave morria junto com o
// app, mas o carrinho seguia no localStorage: o cliente apertava Finalizar de
// novo, a chave girava e nascia o segundo pedido (estoque baixado em dobro). O
// registro agora mora no localStorage, com duas travas que substituem o
// "morre ao fechar": o DONO no nome da chave de armazenamento (a troca de
// conta nunca herda a chave de outra) e a VALIDADE de 30 min gravada no
// registro (a compra de amanhã, num carrinho idêntico, não herda a de hoje).
// O sucesso esquece na hora. No logout só fica o registro vigente da conta
// com impressão opaca: repetir após entrar não pode criar um segundo pedido.
//
// A impressão digital é CANÔNICA (itens ordenados, decimais fixados): a
// ordem em que o cliente pôs os itens no carrinho não é mudança de compra.
//
// O PREÇO COTADO DO FRETE também não é (lote 569, 28/11/2026): a opção de
// frete mora em memória e é cotada de novo quando a página volta (app fechado
// no meio do Finalizar, aba recarregada). A MESMA opção para o MESMO destino
// pode voltar com outro preço; frete e total mudavam juntos, a chave girava e
// o novo Finalizar criava um SEGUNDO pedido pendente. A impressão vê o valor
// dos ITENS (total menos frete, em centavos), a opção e o destino — trocar de
// opção, de destino, de cupom ou de itens continua girando a chave. Se o
// pedido já nasceu, o banco devolve o ORIGINAL (com o frete de então) e a tela
// mostra o total dele, não o da tela.

import { localStorageSeguro } from "./armazenamento-seguro";
import { PRAZO_DA_RETENTATIVA_MS } from "./pedido-sem-resposta";
import { gerarUuidV4 as gerarUuidDaCompra } from "./uuid-v4";

/** Prefixo comum dos registros: `<prefixo><id da conta | convidado>`. */
export const PREFIXO_DA_CHAVE_DO_PEDIDO = "ikcous-chave-do-pedido:";
export const PREFIXO_DO_RECIBO_DA_COMPRA = "ikcous-pedido-concluido:";
const PRAZO_DO_RECIBO_MS = 2 * 60_000;
const DONO_CONVIDADO = "convidado";

function chaveDeArmazenamento(dono: string | null): string {
  return `${PREFIXO_DA_CHAVE_DO_PEDIDO}${dono ?? DONO_CONVIDADO}`;
}

export interface CompraParaImpressao {
  items: ReadonlyArray<{
    product_id: string;
    variant_id?: string | null;
    quantity: number;
  }>;
  totalAmount: number;
  shippingCost: number;
  destinationCep?: string | null;
  shippingOptionId?: string | null;
  couponCode?: string | null;
  addressId?: string | null;
  /** CEP do endereço digitado (convidado) — entra na impressão porque mudar a entrega é mudar a compra. */
  cepDoEndereco?: string | null;
  /**
   * Meio de pagamento (achado chave-do-pedido-25, 15/09/2026): "online" e
   * "cash" gravam pedidos em RPCs diferentes (v24 x v23, com colunas
   * diferentes — expires_at só existe no online). Sem este campo, trocar de
   * meio no mesmo carrinho repetia a impressão e a MESMA chave devolvia o
   * pedido gravado pelo OUTRO meio: cliente pagando na entrega via confetti
   * de um pedido que na verdade ficou "aguardando" pagamento online (e
   * vice-versa, terminando em "pedido não está aguardando pagamento").
   */
  paymentMethod?: string | null;
}

function texto(valor: string | number | null | undefined): string {
  return valor === null || valor === undefined ? "" : String(valor);
}

// Prefixo de versão (achado chave-do-pedido-25, revisão de contexto limpo,
// 15/09/2026): a composição da impressão já mudou uma vez sem que o único
// chamador acompanhasse (o campo `paymentMethod` foi acrescentado aqui e
// ficou sem uso em CheckoutView.tsx por uma tarefa inteira). "v2~" não muda
// NADA de comportamento — é só um marcador para o PRÓXIMO campo: se a
// composição mudar nesta função sem mudar aqui, quem procurar por "v1~"/"v2~"
// no chamador acha o descompasso antes que ele chegue à produção de novo.
// "v3~" (lote 569): total e frete deram lugar ao valor dos itens.
const VERSAO_DA_IMPRESSAO = "v3";

function centavos(valor: number): number {
  return Math.round(valor * 100);
}

export function impressaoDaCompra(compra: CompraParaImpressao): string {
  const itens = [...compra.items]
    .map(
      (i) =>
        `${texto(i.product_id)}:${texto(i.variant_id ?? "")}:${texto(i.quantity)}`,
    )
    .sort()
    .join("|");

  return [
    VERSAO_DA_IMPRESSAO,
    itens,
    String(centavos(compra.totalAmount) - centavos(compra.shippingCost)),
    texto(compra.destinationCep ?? ""),
    texto(compra.shippingOptionId ?? ""),
    texto(compra.couponCode ?? ""),
    texto(compra.addressId ?? ""),
    texto(compra.cepDoEndereco ?? ""),
    texto(compra.paymentMethod ?? ""),
  ].join("~");
}

interface RegistroDaChave {
  impressao: string;
  chave: string;
  /** Epoch ms em que a chave deixa de valer (criação + 30 min, nunca estendida). */
  expiraEm: number;
}

export interface ArmazenamentoSimples {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

export interface ReciboDaCompra {
  readonly impressao: string;
  readonly numero: string;
  readonly chave: string;
  readonly concluidaEm: number;
}

interface OpcoesDaImpressao {
  legada?: string;
  aoReutilizar?: () => void;
}

export interface GerenciadorDeChaveDaCompra {
  /** A chave desta compra: mesma impressão devolve a chave já dada; impressão nova gira outra. */
  chavePara(impressao: string, opcoes?: OpcoesDaImpressao): string;
  prepararEnvio(
    impressao: string,
    reciboConfirmado?: ReciboDaCompra,
    opcoes?: OpcoesDaImpressao,
  ): { chave: string } | { recibo: ReciboDaCompra };
  /** Só para a conta que comprou; falha de leitura não bloqueia a compra. */
  lerCompraConcluida(impressao: string): ReciboDaCompra | null;
  concluir(impressao: string, numero: string, chave: string): void;
  /**
   * Remove a chave vigente. Passando `chave`, só apaga se o registro atual
   * ainda for daquela mesma chave (não apaga tentativa mais nova de outra aba).
   */
  esquecer(chave?: string): void;
}

export interface OpcoesDoGerenciadorDeChave {
  /** Id da conta que compra; `null` (padrão) é o convidado. */
  dono?: string | null;
  /** Relógio injetável, para a validade ser testada sem esperar. */
  agora?: () => number;
}

/**
 * O armazenamento da chave é o localStorage. Com ele recusado pelo navegador
 * (dados do site bloqueados, aparelho cheio) o registro fica na cópia em
 * memória: quem sai do checkout e volta, com a página aberta, repete a mesma
 * chave em vez de criar um segundo pedido. A compra nunca fica presa aqui.
 */
export function armazenamentoDaChaveDoPedido(): ArmazenamentoSimples {
  return localStorageSeguro();
}

/** Na troca direta de conta, não herdar o registro de quem saiu. */
export function esquecerChaveDoPedidoDe(
  dono: string,
  armazenamento: ArmazenamentoSimples = armazenamentoDaChaveDoPedido(),
): void {
  if (!dono) return;
  try {
    armazenamento.removeItem(chaveDeArmazenamento(dono));
  } catch {
    // Sem apagar, o registro vence sozinho em 30 min e tem o dono no nome.
  }
  try {
    armazenamento.removeItem(`${PREFIXO_DO_RECIBO_DA_COMPRA}${dono}`);
  } catch {
    // Mesmo cuidado com o recibo, que vale por apenas dois minutos.
  }
}

// Vencido ou com validade absurda (além do prazo que este código dá) =
// registro que não é nosso: não vale.
function registroVale(registro: RegistroDaChave, hoje: number): boolean {
  return (
    Number.isFinite(registro.expiraEm) &&
    registro.expiraEm > hoje &&
    registro.expiraEm <= hoje + PRAZO_DA_RETENTATIVA_MS
  );
}

/** A impressão antiga pode conter CEP em claro; só a opaca fica após sair. */
export async function ocultarImpressaoDaCompra(
  dono: string,
  impressao: string,
): Promise<string> {
  try {
    const bytes = new TextEncoder().encode(`${dono}:${impressao}`);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return `sha256:${Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("")}`;
  } catch {
    // Sem Web Crypto, a compra e as retentativas seguem como antes; este
    // registro com CEP em claro NÃO pode sobreviver ao logout.
    return impressao;
  }
}

export function chaveDoPedidoPodeFicarAoSair(
  chave: string,
  armazenamento: ArmazenamentoSimples,
): boolean {
  if (chave === chaveDeArmazenamento(null)) return false;
  try {
    const cru = armazenamento.getItem(chave);
    if (!cru) return false;
    const registro = JSON.parse(cru) as RegistroDaChave;
    return (
      typeof registro.impressao === "string" &&
      /^sha256:[0-9a-f]{64}$/.test(registro.impressao) &&
      typeof registro.chave === "string" &&
      registro.chave !== "" &&
      registroVale(registro, Date.now())
    );
  } catch {
    return false;
  }
}

/**
 * Há uma compra em curso desta conta (`null` = convidado)? O registro da chave
 * nasce ANTES do envio do pedido e só some na confirmação ou ao vencer (30
 * min; uma recusa não a apaga), então vigente significa "enviando, sem
 * resposta ainda, ou recusado há pouco". O carrinho não pode mudar por
 * baixo disso: mudar a impressão gira a chave e o novo "Finalizar" criaria um
 * SEGUNDO pedido (caça 12-A #1). Só lê; qualquer falha diz "não".
 */
export function haChaveDoPedidoVigente(
  dono: string | null,
  armazenamento: ArmazenamentoSimples = armazenamentoDaChaveDoPedido(),
): boolean {
  try {
    const cru = armazenamento.getItem(chaveDeArmazenamento(dono));
    return (
      !!cru && registroVale(JSON.parse(cru) as RegistroDaChave, Date.now())
    );
  } catch {
    return false;
  }
}

export function criarGerenciadorDeChave(
  armazenamento: ArmazenamentoSimples,
  gerarChave: () => string = gerarUuidDaCompra,
  opcoes: OpcoesDoGerenciadorDeChave = {},
): GerenciadorDeChaveDaCompra {
  const chaveDoRegistro = chaveDeArmazenamento(opcoes.dono ?? null);
  const chaveDoRecibo = opcoes.dono
    ? `${PREFIXO_DO_RECIBO_DA_COMPRA}${opcoes.dono}`
    : null;
  const agora = opcoes.agora ?? Date.now;
  let registroCorrente: RegistroDaChave | null = null;
  let podeLerArmazenamento = true;

  function aindaVale(registro: RegistroDaChave): boolean {
    return registroVale(registro, agora());
  }

  function lerRegistro(): RegistroDaChave | null {
    if (!podeLerArmazenamento) return null;
    try {
      const cru = armazenamento.getItem(chaveDoRegistro);
      if (!cru) return null;
      const registro = JSON.parse(cru) as RegistroDaChave;
      if (
        typeof registro?.impressao !== "string" ||
        typeof registro?.chave !== "string" ||
        typeof registro?.expiraEm !== "number" ||
        !aindaVale(registro)
      ) {
        return null;
      }
      return registro;
    } catch {
      return null;
    }
  }

  function lerCompraConcluida(impressao: string): ReciboDaCompra | null {
    if (chaveDoRecibo === null) return null;
    try {
      const cru = armazenamento.getItem(chaveDoRecibo);
      if (!cru) return null;
      const recibo = JSON.parse(cru) as ReciboDaCompra;
      const idade = agora() - recibo?.concluidaEm;
      if (
        recibo?.impressao !== impressao ||
        typeof recibo.numero !== "string" ||
        !recibo.numero ||
        typeof recibo.chave !== "string" ||
        !recibo.chave ||
        typeof recibo.concluidaEm !== "number" ||
        !Number.isFinite(idade) ||
        idade < 0 ||
        idade >= PRAZO_DO_RECIBO_MS
      ) {
        return null;
      }
      return recibo;
    } catch {
      return null;
    }
  }

  function esquecer(chaveConcluida?: string): void {
    if (
      chaveConcluida === undefined ||
      registroCorrente?.chave === chaveConcluida
    ) {
      registroCorrente = null;
    }
    try {
      // Uma resposta tardia não pode apagar a próxima tentativa de outra aba.
      const cru =
        chaveConcluida === undefined
          ? null
          : armazenamento.getItem(chaveDoRegistro);
      if (
        chaveConcluida === undefined ||
        (cru && JSON.parse(cru)?.chave === chaveConcluida)
      ) {
        armazenamento.removeItem(chaveDoRegistro);
      }
    } catch {
      // O pedido já nasceu. Não lançar nem reler a chave que ficou para trás.
      podeLerArmazenamento = false;
    }
  }

  function gravar(registro: RegistroDaChave): void {
    try {
      armazenamento.setItem(chaveDoRegistro, JSON.stringify(registro));
      podeLerArmazenamento = true;
    } catch {
      // Sem storage, a instância ainda repete a chave nas retentativas.
    }
  }

  function escolherChave(
    impressao: string,
    registroSalvo?: RegistroDaChave | null,
    chaveConcluida?: string,
    opcoesDaImpressao?: OpcoesDaImpressao,
  ): string {
    // A impressão corrente da instância manda: dentro da mesma página, o
    // que o gerente acabou de decidir não é reaberto com o storage (duas
    // impressões alternando no mesmo storage trocaria de chave no ar). A
    // validade vale aqui também: o app aberto a noite inteira não reaproveita
    // a chave de ontem. A chave já concluída nunca volta a ser usada.
    const casaComACompra = (registro: RegistroDaChave | null) =>
      registro !== null &&
      registro.chave !== chaveConcluida &&
      (registro.impressao === impressao ||
        registro.impressao === opcoesDaImpressao?.legada);
    const registro =
      registroCorrente &&
      aindaVale(registroCorrente) &&
      casaComACompra(registroCorrente)
        ? registroCorrente
        : registroSalvo === undefined
          ? lerRegistro()
          : registroSalvo;

    if (registro && casaComACompra(registro)) {
      opcoesDaImpressao?.aoReutilizar?.();
      if (registro.impressao !== impressao) {
        // Uma aba aberta antes da atualização pode ter enviado o pedido.
        // Conserva a chave e o prazo; troca só a impressão com CEP em claro.
        registroCorrente = { ...registro, impressao };
        gravar(registroCorrente);
      } else {
        registroCorrente = registro;
      }
      return registro.chave;
    }

    const chave = gerarChave();
    registroCorrente = {
      impressao,
      chave,
      expiraEm: agora() + PRAZO_DA_RETENTATIVA_MS,
    };
    gravar(registroCorrente);
    return chave;
  }

  return {
    lerCompraConcluida,

    concluir(impressao: string, numero: string, chave: string): void {
      if (chaveDoRecibo !== null) {
        try {
          // O recibo aparece ANTES de a chave desaparecer: a outra aba que
          // ainda vê o carrinho antigo não deve inventar uma chave em silêncio.
          armazenamento.setItem(
            chaveDoRecibo,
            JSON.stringify({ impressao, numero, chave, concluidaEm: agora() }),
          );
        } catch {
          // A confirmação do servidor vale mesmo sem poder gravar o recibo.
        }
      }
      esquecer(chave);
    },

    chavePara: (impressao, opcoesDaImpressao) =>
      escolherChave(impressao, undefined, undefined, opcoesDaImpressao),

    prepararEnvio(impressao, reciboConfirmado, opcoesDaImpressao) {
      if (chaveDoRecibo === null)
        return {
          chave: escolherChave(
            impressao,
            undefined,
            undefined,
            opcoesDaImpressao,
          ),
        };

      // Ordem importa entre as abas: quem conclui grava o recibo e só então
      // apaga a chave. Leia a chave PRIMEIRO: se ainda não há recibo, a
      // retentativa leva a chave que viu, mesmo que tenha acabado de sumir.
      const registro = lerRegistro();
      const recibo = lerCompraConcluida(impressao);
      const chaveConcluida =
        reciboConfirmado?.impressao === impressao
          ? reciboConfirmado.chave
          : undefined;
      if (recibo && recibo.chave !== chaveConcluida) return { recibo };

      const chave = escolherChave(
        impressao,
        registro,
        chaveConcluida,
        opcoesDaImpressao,
      );
      // A nova chave já está disponível quando as outras abas deixam de
      // ver o recibo. Não apague um recibo diferente recém-gravado.
      if (
        chaveConcluida !== undefined &&
        lerCompraConcluida(impressao)?.chave === chaveConcluida
      ) {
        try {
          armazenamento.removeItem(chaveDoRecibo);
        } catch {
          // Não prender a compra se o navegador não deixar apagar.
        }
      }
      return { chave };
    },

    esquecer: (chave?: string) => esquecer(chave),
  };
}
