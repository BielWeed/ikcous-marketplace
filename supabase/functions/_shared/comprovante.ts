// @ts-nocheck
/**
 * O miolo do comprovante de pedido ao CLIENTE (PEDIDO-070, #106) —
 * compartilhado entre `send-order-confirmation` (chamada HTTP, do
 * navegador) e `webhook-mercadopago` (import direto, sem HTTP).
 *
 * POR QUE ESTE ARQUIVO EXISTE (redesenho, 25/08/2026)
 *   O comprovante de PIX foi consertado três vezes no mesmo lugar: (1) não
 *   saía — faltava a chamada; (2) texto errado no pagamento atrasado —
 *   incompatibilidade de CONTRATO com `send-order-confirmation`; (3) chave
 *   errada — incompatibilidade de contrato de AUTENTICAÇÃO com a mesma
 *   function. As rodadas 2 e 3 são o mesmo defeito com roupa diferente: o
 *   webhook entrava na `send-order-confirmation` pela porta pública,
 *   desenhada para o navegador — e cada volta descobria mais um jeito de
 *   essa porta não servir a um chamador servidor.
 *
 *   A correção não é a quarta tentativa de acertar o contrato da porta: é
 *   não passar por ela. `webhook-mercadopago` importa esta função e chama
 *   direto — mesmo padrão que `_shared/webpush.ts` já usa para a
 *   `notify-new-order` reusar a `send-push` (ver o cabeçalho daquele
 *   arquivo). Some o HTTP, o `verify_jwt`, o header de autenticação forçado
 *   e a dependência do calendário de desligamento das chaves legadas
 *   (INFRA-260, #126) — porque não há mais fronteira nenhuma para
 *   autenticar: é uma chamada de função dentro do mesmo processo, com o
 *   `supabase` que quem chama já tem na mão.
 *
 * POR QUE `send-order-confirmation/index.ts` NÃO PODE SER IMPORTADO DIRETO
 *   Ele chama `serve()` no topo (guardado só contra o runner de teste) —
 *   importar de lá levantaria um segundo servidor HTTP dentro da outra
 *   function. Por isso o miolo saiu para cá, e `send-order-confirmation`
 *   virou um invólucro HTTP fino sobre esta função.
 *
 * A TRAVA CONTRA E-MAIL REPETIDO CONTINUA NO BANCO, SEM MUDAR UMA LINHA
 *   `reivindicar_email_de_confirmacao` é um UPDATE condicional atômico que
 *   devolve `true` só para a PRIMEIRA chamada — chamar esta função direto,
 *   por import, não muda isso: é a MESMA RPC, chamada da mesma forma. Dois
 *   chamadores (navegador e webhook) competindo pelo mesmo pedido continuam
 *   protegidos pela trava do banco, não por acordo entre os dois lados do
 *   código.
 *
 * `deps.enviarEmail`/`deps.resolverRemetente` SÃO INJETÁVEIS, E POR QUÊ
 *   Nem o `send-order-confirmation` original nem o SMTP (`_shared/smtp.ts`)
 *   tinham esse ponto de injeção — a suíte antiga só provava HTML/texto,
 *   nunca o fluxo (reserva → leitura → envio → liberação em falha), porque
 *   provar isso exigiria tocar SMTP de verdade. Como este módulo agora é
 *   testado como MIOLO (não só como HTTP), a injeção existe para o teste
 *   conseguir observar o fluxo inteiro sem rede — mesmo padrão que
 *   `webhook-mercadopago/handler` já usa para `enviarPush`. Os dois
 *   chamadores de produção (`send-order-confirmation` e
 *   `webhook-mercadopago`) chamam sem `deps`, e caem nos defaults reais.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  comTempoLimite,
  resolverRemetente as resolverRemetenteReal,
} from "./email-da-loja.ts";
import { codigoSeguroDoErro } from "./erro-seguro.ts";
import { enviarEmail as enviarEmailReal } from "./smtp.ts";
import {
  escaparHtml,
  formatarBRL,
  montarEndereco,
  numeroDoPedido,
  quemRecebeSeForOutro,
  rotuloDoPagamento,
} from "./pedido.ts";
import { ehRetiradaNaLoja } from "./retirada-na-loja.ts";

/**
 * Orçamento TOTAL do envio SMTP do comprovante (e do aviso de pagamento
 * atrasado, que usa a mesma reserva): conexão, saudação, login e envio juntos.
 * Sem ele valem os tetos do nodemailer (2 min para conectar, 10 min de socket
 * parado) — mais que o limite da função — e a reserva do e-mail, gravada ANTES
 * do envio, só volta no `catch`, que não roda se a plataforma matar a função no
 * meio. Bem abaixo do que o Mercado Pago espera do webhook e do ciclo do cron.
 */
export const ORCAMENTO_DO_ENVIO_MS = 10_000;

/**
 * Teto por consulta ao PostgREST/RPC/Auth dentro do comprovante — alinhado ao
 * `TEMPO_DO_BANCO_MS` (3 s) de `_shared/email-da-loja.ts` e preservando folga
 * para o orçamento externo `TETO_DO_EMAIL_MS = 15_000` em `efeitos-do-pagamento.ts`.
 */
export const TEMPO_LIMITE_BANCO_MS = 3_000;

// O comprovante nao consulta a etapa do pedido. Texto neutro tambem no
// reenvio: nao manda esperar se ja estiver pronto ou tiver sido retirado.
//
// ACENTOS (14/10/2026): o texto que o CLIENTE le tem acento. O comentario
// continua sem acento por convencao do arquivo; a string visivel, nao. O
// e-mail ja usa "×" e "·", entao nao ha problema de codificacao a evitar.
const AVISO_DA_RETIRADA = "Para informações sobre a retirada, consulte seu pedido ou fale com a loja.";

// A visitante (sem conta) fora do pagamento online tem o pedido CANCELADO pelo
// banco em 72 h se a loja nao o aceitar (`expirar_pedidos_vencidos`, migration
// 20261681000000). A frase e' a MESMA da tela "Pedido recebido!"
// (`src/lib/aviso-de-aceite-da-visitante.ts`; `comprovante_test.ts` as compara).
// So diz o que o banco faz: nao promete devolucao (nada foi cobrado) nem aviso.
const AVISO_DE_ACEITE_DA_VISITANTE =
  "A loja tem até 3 dias para aceitar o pedido; sem aceite, ele é cancelado.";

// Quem TEM conta, nas mesmas condicoes, sem cobranca vinculada e criado a partir
// do inicio da regra, vence em 7 dias (migration 20261703000000). A data repete a
// de `aviso-visitante-vence.ts`, que ja importa deste arquivo (importar de volta
// faria um ciclo); `comprovante_test.ts` prende as duas e a frase.
const AVISO_DE_ACEITE_DA_CONTA =
  "A loja tem até 7 dias para aceitar o pedido; sem aceite, ele é cancelado.";
const INICIO_DA_REGRA_DE_CONTA_MS = Date.parse("2026-12-03T18:00:00.000Z");

// Sinal de menos TIPOGRAFICO (U+2212), nao hifen: some do olho quando o
// cliente de e-mail quebra a linha, e o hifen colado em "R$" parece traco de
// separacao. Escrito por escape para o fonte nao carregar o caractere cru.
const SINAL_DE_MENOS = "−";

/** Mascara para log. O endereco de quem compra nunca vai inteiro para o log. */
export function mascarar(email: string): string {
  const partes = String(email ?? "").split("@");
  if (partes.length !== 2) return "***";
  const [nome, dominio] = partes;
  const mascarado =
    nome.length > 2 ? `${nome[0]}***${nome[nome.length - 1]}` : "***";
  return `${mascarado}@${dominio}`;
}

/**
 * Onde mora o e-mail de quem comprou.
 *
 * Convidado guarda em `customer_data.email`; quem tem conta pode ter so' o
 * e-mail do cadastro. A ordem e essa porque o `customer_data` e o que a pessoa
 * digitou NAQUELE pedido — se ela informou outro endereco no checkout, o
 * comprovante daquele pedido vai para onde ela pediu.
 */
export function emailDoCliente(
  pedido: Record<string, unknown>,
  emailDaConta?: string | null,
): string {
  const doPedido = String(
    (pedido?.customer_data as Record<string, unknown> | null)?.email ?? "",
  ).trim();
  if (doPedido) return doPedido;
  return String(emailDaConta ?? "").trim();
}

const PARTE_DE_DESTINATARIO = /^[^\s@<>,;"\\:()[\]]+$/;

/**
 * Aceita apenas UM endereço de destinatário simples (sem lista por vírgula,
 * sem formato `"Nome <a@b>"`, sem aspas/barra invertida, sem caractere de
 * controle e dentro do teto de 254 caracteres do RFC 5321). Evita gastar a
 * reserva única do comprovante ou passar listas/cabeçalhos ao SMTP.
 */
export function ehDestinatarioUnicoValido(email: string): boolean {
  if (typeof email !== "string" || email.length === 0 || email.length > 254) {
    return false;
  }
  for (let i = 0; i < email.length; i++) {
    const codigo = email.charCodeAt(i);
    if (codigo < 32 || codigo === 127) return false;
  }
  const partes = email.split("@");
  if (partes.length !== 2) return false;
  const [local, dominio] = partes;
  if (!PARTE_DE_DESTINATARIO.test(local) || !PARTE_DE_DESTINATARIO.test(dominio)) {
    return false;
  }
  const rotulos = dominio.split(".");
  return rotulos.length >= 2 && rotulos.every((rotulo) => rotulo.length > 0);
}

/**
 * O assunto. Leva o numero do pedido porque e' por ele que a pessoa vai
 * procurar a mensagem depois, na caixa de entrada.
 */
export function assuntoDoEmail(
  idDoPedido: string,
  nomeDaLoja: string,
): string {
  const loja = String(nomeDaLoja ?? "").trim();
  return loja
    ? `Pedido ${numeroDoPedido(idDoPedido)} · ${loja}`
    : `Pedido ${numeroDoPedido(idDoPedido)}`;
}

/**
 * Uma linha por item comprado.
 *
 * `price` e' o preco UNITARIO gravado no pedido, e o que vai na linha e' o
 * total do item. Mostrar o unitario ao lado da quantidade sem multiplicar
 * obrigaria quem le a fazer a conta para conferir o total — e comprovante
 * existe justamente para nao precisar.
 *
 * `variacao` (opcional, ja' montada por `variacoesDosItens`: "Tamanho: M")
 * vai depois do nome — "Vestido Midi Linho – Tamanho: M". O banco grava como
 * `product_name` so' o nome do produto; sem isto, o mesmo vestido em P e em G
 * saia em duas linhas identicas. Ausente ou so' com espacos = nome simples,
 * exatamente como sempre saiu.
 */
export function linhasDosItens(itens: Array<Record<string, unknown>>): string {
  return (itens ?? [])
    .map((item) => {
      const quantidade = Number(item?.quantity ?? 0) || 0;
      const unitario = Number(item?.price ?? 0) || 0;
      const variacao = String(item?.variacao ?? "").trim();
      const nome = escaparHtml(
        variacao
          ? `${item?.product_name ?? "Produto"} – ${variacao}`
          : (item?.product_name ?? "Produto"),
      );
      return `
        <tr>
          <td style="padding: 10px 0; border-bottom: 1px solid #f4f4f5; font-size: 14px; color: #18181b;">
            ${quantidade}× ${nome}
          </td>
          <td style="padding: 10px 0; border-bottom: 1px solid #f4f4f5; font-size: 14px; color: #18181b; text-align: right; white-space: nowrap;">
            ${escaparHtml(formatarBRL(quantidade * unitario))}
          </td>
        </tr>`;
    })
    .join("");
}

/**
 * "Tamanho: M" para cada `variant_id` dos itens — UMA consulta em lote por
 * pedido, na MESMA loja (o `supabase` que quem chama ja' tem: uma loja por
 * projeto Supabase, nenhum filtro de loja a aplicar).
 *
 * NUNCA LANCA E NUNCA BLOQUEIA O ENVIO. A variacao e' um enfeite do
 * comprovante; o comprovante nao pode depender dela. Qualquer falha — erro
 * devolvido pelo banco, excecao, promessa rejeitada, variacao que nao veio na
 * resposta (pedido antigo, linha removida) — devolve mapa vazio ou sem aquele
 * id, e o item cai no nome simples, como saia antes. Sem nenhum `variant_id`
 * nos itens, nem consulta: o caminho do pedido sem variacao nao muda.
 *
 * O formato "<name>: <value>" e' o mesmo do carrinho (`CartItemsList`).
 */
function formatarVariacaoDoComprovante(nomeCru: unknown, valorCru: unknown): string {
  const nome = String(nomeCru ?? "").trim();
  const valor = String(valorCru ?? "").trim();
  // Sem valor não há o que dizer; sem nome, o valor ainda informa.
  return valor && nome ? `${nome}: ${valor}` : valor;
}

function variacaoGuardadaDoItem(item: Record<string, unknown>): string {
  if (item.variacao_nome_na_compra == null) return "";
  return formatarVariacaoDoComprovante(
    item.variacao_nome_na_compra,
    item.variacao_valor_na_compra,
  );
}

export async function variacoesDosItens(
  supabase: ReturnType<typeof createClient>,
  itens: Array<Record<string, unknown>>,
  tempoLimiteMs: number = TEMPO_LIMITE_BANCO_MS,
): Promise<Map<string, string>> {
  const variacoes = new Map<string, string>();
  try {
    const ids = [
      ...new Set(
        (itens ?? [])
          .filter((item) => !variacaoGuardadaDoItem(item))
          .map((item) => String(item?.variant_id ?? "").trim())
          .filter(Boolean),
      ),
    ];
    if (ids.length === 0) return variacoes;

    const { data, error } = await comTempoLimite(
      Promise.resolve(
        supabase
          .from("product_variants")
          .select("id, name, value")
          .in("id", ids),
      ),
      tempoLimiteMs,
    );
    if (error) {
      console.warn(
        "comprovante: busca de variacao falhou, itens saem com o nome simples:",
        codigoSeguroDoErro(error),
      );
      return variacoes;
    }
    for (const linha of Array.isArray(data) ? data : []) {
      const rotulo = formatarVariacaoDoComprovante(linha?.name, linha?.value);
      if (rotulo) variacoes.set(String(linha.id), rotulo);
    }
  } catch (e) {
    console.warn(
      "comprovante: busca de variacao lancou, itens saem com o nome simples:",
      codigoSeguroDoErro(e),
    );
    return new Map();
  }
  return variacoes;
}

/**
 * Uma linha de total. Some inteira quando o valor e' zero ou ausente.
 *
 * `reducao` (so' o desconto): o valor sai como "− R$ 30,00". E' TEXTO de
 * e-mail — o numero gravado no pedido nao muda — e vale o modulo: desconto
 * gravado negativo nao vira "− −".
 *
 * `mostrarZero` (so' o Total): o zero GRAVADO aparece como "R$ 0,00" — a
 * conta do cupom de 100% precisa terminar em algum lugar. Ausente (null/
 * undefined) ou nao numerico continua sumindo.
 */
function linhaDeValor(
  rotulo: string,
  valor: unknown,
  forte = false,
  reducao = false,
  mostrarZero = false,
): string {
  const numero = Number(valor ?? 0);
  if (!Number.isFinite(numero)) return "";
  if (numero === 0 && !(mostrarZero && valor != null && valor !== "")) return "";
  const peso = forte ? "700" : "400";
  const cor = forte ? "#18181b" : "#52525b";
  const texto = reducao
    ? `${SINAL_DE_MENOS} ${formatarBRL(Math.abs(numero))}`
    : formatarBRL(numero);
  return `
    <tr>
      <td style="padding: 4px 0; font-size: ${forte ? "16px" : "13px"}; color: ${cor}; font-weight: ${peso};">${escaparHtml(rotulo)}</td>
      <td style="padding: 4px 0; font-size: ${forte ? "16px" : "13px"}; color: ${cor}; font-weight: ${peso}; text-align: right; white-space: nowrap;">${escaparHtml(texto)}</td>
    </tr>`;
}

/**
 * O corpo do comprovante.
 *
 * `aguardandoPagamento` muda o texto de abertura, e nao so' um selo no rodape:
 * no caminho de PIX pelo site o pedido nasce como RESERVA e o pg_cron cancela
 * em 30 minutos se ninguem pagar. Dizer "pedido confirmado" ali seria o app
 * afirmando o que ele mesmo pode desfazer daqui a meia hora.
 */
export function htmlDoPedido(dados: {
  pedido: Record<string, unknown>;
  itens: Array<Record<string, unknown>>;
  endereco: string;
  nomeDaLoja: string;
  aguardandoPagamento: boolean;
  // De onde a venda veio (D1, lote C4). Opcional: os chamadores de hoje
  // (site) nao passam e o comportamento continua o de sempre. So' importa o
  // valor "presencial" — qualquer outra coisa (undefined incluido) e' o
  // caminho online de sempre.
  canal?: string;
  // RETIRADA NA LOJA (release 1.5.3): presente quando o pedido e de
  // retirada (`store-pickup`). `endereco` e o RETRATO do endereco da loja
  // gravado no pedido (customer_data.pickup_address) — vazio quando o
  // pedido nao o trouxe: o e-mail nao inventa endereco, so orienta consultar
  // o pedido ou a loja. Ausente = entrega de sempre.
  retirada?: { endereco: string } | null;
  // Para quem a ENTREGA vai, quando nao e' a propria cliente (ela digitou "Quem
  // vai receber"). Vazio/ausente = nada a dizer. So' aparece no bloco "Entrega
  // em": quem retira ou compra no balcao nao tem ninguem recebendo em casa.
  quemRecebe?: string;
}): string {
  const {
    pedido,
    itens,
    endereco,
    nomeDaLoja,
    aguardandoPagamento,
    canal,
    retirada,
    quemRecebe,
  } = dados;
  const total = pedido?.total ?? pedido?.total_amount;
  const frete = pedido?.shipping ?? pedido?.shipping_cost;
  // `canal` entra no rotulo: venda de balcao nao e' "na entrega" (D3).
  const rotulo = rotuloDoPagamento(
    pedido?.payment_method,
    pedido?.metodo_online,
    canal,
    // Cupom de 100%: o comprovante diz "Sem valor a pagar", nao "na entrega".
    { total, subtotal: pedido?.subtotal, discount: pedido?.discount, shipping: frete },
  );
  const parcelas = pedido?.parcelas;
  const creditoParcelado = canal !== "presencial" &&
    pedido?.payment_method === "online" && pedido?.metodo_online === "credito" &&
    typeof parcelas === "number" && Number.isInteger(parcelas) && parcelas > 1;
  const formaDePagamento = retirada ? rotulo.replace(" na entrega", " na retirada") : rotulo;
  // Mesmo aviso do app (forma-de-pagamento.ts); o teste mantém os textos iguais.
  const pagamento = creditoParcelado
    ? `${formaDePagamento}. Parcelado em ${parcelas}x no cartão. Juros do parcelamento, se houver, vêm na fatura.`
    : formaDePagamento;
  const loja = String(nomeDaLoja ?? "").trim();

  // O canal presencial VEM PRIMEIRO no if: venda de balcao nunca fica
  // "aguardando confirmacao de pagamento" (contrato de C1.3, o dinheiro ja
  // entrou na hora) — mesmo que `aguardandoPagamento` chegue true por engano,
  // o canal decide antes.
  const abertura =
    canal === "presencial"
      ? "Compra na loja. Obrigado pela preferência! Este e-mail é o resumo do que você levou hoje."
      : aguardandoPagamento
        ? "Recebemos seu pedido e ele está aguardando a confirmação do pagamento. Assim que o pagamento for confirmado, ele entra na fila de separação."
        : "Recebemos seu pedido. Guarde este e-mail: ele é o resumo do que você comprou.";

  // Mesmo filtro do 2o laco de `expirar_pedidos_vencidos`: fora do online, ainda
  // "pending" e sem pagamento marcado; visitante (user_id NULL) ou conta. Estrito
  // de proposito: dado ausente (`undefined`) nao promete cancelamento a ninguem.
  const semAceiteNemPagamento = canal !== "presencial" && !aguardandoPagamento &&
    pedido?.status === "pending" && pedido?.payment_method !== "online" &&
    pedido?.payment_status == null;
  const contaQueVence = typeof pedido?.user_id === "string" &&
    pedido?.gateway_payment_id == null &&
    Date.parse(String(pedido?.created_at)) >= INICIO_DA_REGRA_DE_CONTA_MS;
  const avisoDeAceite = !semAceiteNemPagamento
    ? ""
    : pedido?.user_id === null
    ? AVISO_DE_ACEITE_DA_VISITANTE
    : contaQueVence
    ? AVISO_DE_ACEITE_DA_CONTA
    : "";

  const bloco = (rotulo: string, conteudo: string, recebe = ""): string =>
    conteudo || recebe
      ? `
      <p style="margin: 0 0 4px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #a1a1aa;">${escaparHtml(rotulo)}</p>${
        recebe
          ? `
      <p style="margin: 0 0 ${conteudo ? "4px" : "20px"}; font-size: 14px; font-weight: 600; color: #3f3f46; line-height: 20px;">${escaparHtml(`Recebe: ${recebe}`)}</p>`
          : ""
      }${
        conteudo
          ? `
      <p style="margin: 0 0 20px; font-size: 14px; color: #3f3f46; line-height: 20px;">${escaparHtml(conteudo)}</p>`
          : ""
      }`
      : "";

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; border: 1px solid #e4e4e7; border-radius: 24px; color: #18181b;">
      <p style="margin: 0 0 4px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #a1a1aa;">
        Pedido ${escaparHtml(numeroDoPedido(String(pedido?.id ?? "")))}
      </p>
      ${loja ? `<p style="margin: 0 0 20px; font-size: 18px; font-weight: 800;">${escaparHtml(loja)}</p>` : ""}
      <p style="margin: 0 0 24px; font-size: 14px; line-height: 20px; color: #3f3f46;">
        ${escaparHtml(abertura)}
      </p>${
        avisoDeAceite
          ? `
      <p style="margin: 0 0 24px; font-size: 14px; line-height: 20px; color: #3f3f46;">
        ${escaparHtml(avisoDeAceite)}
      </p>`
          : ""
      }

      <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px;">
        ${linhasDosItens(itens)}
      </table>

      <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px;">
        ${linhaDeValor("Subtotal", pedido?.subtotal)}
        ${linhaDeValor("Entrega", frete)}
        ${linhaDeValor("Desconto", pedido?.discount, false, true)}
        ${linhaDeValor(creditoParcelado ? "Total do pedido" : "Total", total, true, false, true)}
      </table>

      ${bloco("Forma de pagamento", pagamento)}
      ${
        retirada
          ? bloco(
              "Retirada na loja",
              retirada.endereco
                ? `${retirada.endereco}. ${AVISO_DA_RETIRADA}`
                : AVISO_DA_RETIRADA,
            ) +
            (ehApenasCep(endereco)
              ? ""
              : bloco("Endereço do cliente", endereco))
          : bloco(
              "Entrega em",
              endereco,
              canal === "presencial" ? "" : String(quemRecebe ?? "").trim(),
            )
      }

      <p style="margin: 24px 0 0; font-size: 11px; line-height: 16px; color: #a1a1aa;">
        Dúvida sobre este pedido? Responda este e-mail.
      </p>
    </div>
  `;
}

// Na retirada sem endereço cadastrado, `montarEndereco` devolve só o CEP
// (ex.: "38500000" ou "38500-000") vindo de `destination_cep`/`cep`. CEP
// sozinho não é endereço de casa para exibir em "Endereço do cliente".
function ehApenasCep(endereco: string): boolean {
  return /^\d{2}\.?\d{3}-?\d{3}$/.test(String(endereco ?? "").trim());
}

/**
 * O pedido e de retirada na loja? O id gravado pela RPC decide (contrato da
 * 20261169000000, comparacao exata); o endereco e o retrato que a RPC gravou
 * junto — nunca o endereco ATUAL da loja, que pode ter mudado depois.
 */
function retiradaDoPedido(
  customerData: unknown,
): { endereco: string } | null {
  const dados = (customerData ?? {}) as Record<string, unknown>;
  if (!ehRetiradaNaLoja(dados.shipping_option_id)) return null;
  const endereco =
    typeof dados.pickup_address === "string" ? dados.pickup_address.trim() : "";
  return { endereco };
}

// As chaves que fazem de um objeto uma COPIA de endereco que serve: as mesmas
// que `montarEndereco` le. Objeto sem nenhuma delas (`{}`, lixo) nao e' copia.
const CHAVES_DA_COPIA_DO_ENDERECO = [
  "street",
  "number",
  "neighborhood",
  "city",
  "state",
  "cep",
];

/**
 * DE ONDE vem o endereco do e-mail (migration 20261229000000: o endereco da
 * compra fica no pedido). Em ordem:
 *
 *  1. `customer_data.address` quando e' OBJETO com endereco — a COPIA gravada na
 *     hora da compra (e a do convidado). E' o que a cliente comprou: editar ou
 *     apagar o endereco da conta depois nao a muda. Mapper do front, etiqueta e
 *     antifraude ja a preferem.
 *  2. A linha atual de `user_addresses` (`linhaDaConta`) — pedido ANTIGO de quem
 *     tem conta, anterior a copia (a migration nao fez backfill).
 *  3. A raiz de `customer_data` — o formato antigo (`address` texto, `number`,
 *     `destination_cep`...). So entram valores simples: objeto, lista e booleano
 *     NUNCA viram texto (era o "[object Object] · 38500100").
 */
export function fonteDoEnderecoDoComprovante(
  customerData: Record<string, unknown> | null | undefined,
  linhaDaConta: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  const raiz = new Map(Object.entries(customerData ?? {}));
  const copia = raiz.get("address");
  if (copia !== null && typeof copia === "object" && !Array.isArray(copia)) {
    const campos = new Map(Object.entries(copia));
    const serve = CHAVES_DA_COPIA_DO_ENDERECO.some((chave) => {
      const valor = campos.get(chave);
      return (
        (typeof valor === "string" && valor.trim() !== "") ||
        typeof valor === "number"
      );
    });
    if (serve) return copia as Record<string, unknown>;
  }
  if (linhaDaConta) return linhaDaConta;
  const simples = [...raiz].filter(
    ([, valor]) => typeof valor === "string" || typeof valor === "number",
  );
  return simples.length > 0 ? Object.fromEntries(simples) : null;
}

export type DesfechoComprovante =
  | { ok: true }
  | {
      ok: false;
      motivo:
        | "sem_remetente"
        | "envio_falhou"
        | "sem_pedido"
        | "sem_destinatario"
        | "ja_enviado"
        | "teto_diario"
        | "pedido_cancelado"
        | "pagamento_nao_confirmado";
    };

/**
 * Devolve a reserva do envio (`liberar_email_de_confirmacao`). O cliente do
 * Supabase NAO rejeita a promessa em falha: resolve com `{ error }`, e uma
 * reserva que nao volta faz toda chamada seguinte devolver `ja_enviado` sem
 * e-mail nenhum. Por isso o resultado e lido, a falha vai ao log e ha UMA nova
 * tentativa — segura porque a RPC e um UPDATE idempotente (poe NULL). Nunca
 * lanca: quem chama ja esta devolvendo `envio_falhou`.
 */
export async function devolverReserva(
  supabase: ReturnType<typeof createClient>,
  orderId: string,
  // EST-EDGE-DIN-3: o aviso de pagamento atrasado (efeitos-do-pagamento) usa a
  // MESMA reserva e a mesma devolução — só o rótulo do log muda.
  rotulo = "comprovante",
  tempoLimiteMs: number = TEMPO_LIMITE_BANCO_MS,
): Promise<void> {
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    try {
      const { error } = await comTempoLimite(
        Promise.resolve(
          supabase.rpc("liberar_email_de_confirmacao", {
            p_order_id: orderId,
          }),
        ),
        tempoLimiteMs,
      );
      if (!error) return;
      console.error(
        `${rotulo}: liberar reserva falhou (tentativa ${tentativa} de 2):`,
        codigoSeguroDoErro(error),
      );
    } catch (erro) {
      console.error(
        `${rotulo}: liberar reserva falhou (tentativa ${tentativa} de 2):`,
        codigoSeguroDoErro(erro),
      );
    }
  }
}

/**
 * O e-mail da CONTA de quem comprou (`auth.admin.getUserById`, service role).
 * O pedido de quem tem conta nasce sem e-mail dentro dele, então um erro
 * passageiro aqui não pode virar "o pedido não tem e-mail" (era o que acontecia:
 * só `data` era lido). Duas tentativas, como `devolverReserva`; só leitura, então
 * repetir não envia nada duas vezes. Conta que NÃO EXISTE (404 / `user_not_found`)
 * não é falha — é "sem e-mail", como antes. O log leva só o status, nunca o id
 * nem o e-mail.
 *
 * Exportada: o aviso de pagamento atrasado (`efeitos-do-pagamento`) lê a conta
 * do mesmo jeito; só o rótulo do log muda.
 */
export async function lerEmailDaConta(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  rotulo = "comprovante",
  tempoLimiteMs: number = TEMPO_LIMITE_BANCO_MS,
): Promise<{ falhou: true } | { falhou: false; email: string | null }> {
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    try {
      const { data, error } = await comTempoLimite(
        Promise.resolve(supabase.auth.admin.getUserById(userId)),
        tempoLimiteMs,
      );
      if (!error) return { falhou: false, email: data?.user?.email ?? null };
      if (error.status === 404 || error.code === "user_not_found") {
        return { falhou: false, email: null };
      }
      console.error(
        `${rotulo}: leitura da conta falhou (tentativa ${tentativa} de 2):`,
        codigoSeguroDoErro(error),
      );
    } catch (erro) {
      console.error(
        `${rotulo}: leitura da conta falhou (tentativa ${tentativa} de 2):`,
        codigoSeguroDoErro(erro),
      );
    }
  }
  return { falhou: true };
}

/**
 * Manda ao cliente o comprovante de UM pedido. Não valida a FORMA de
 * `orderId` — quem chama já validou (o corpo HTTP em `send-order-
 * confirmation/index.ts`, o `external_reference` autenticado pelo MP em
 * `webhook-mercadopago/index.ts`): duplicar a checagem aqui não muda o
 * resultado, e um `orderId` malformado simplesmente não bate linha nenhuma
 * nas leituras abaixo.
 *
 * `deps` é opcional e defasa para o SMTP real — ver o comentário do topo do
 * arquivo para o porquê de existir.
 */
export async function enviarComprovantePedido(args: {
  supabase: ReturnType<typeof createClient>;
  orderId: string;
  /**
   * Qual reserva usar. Ausente (ou qualquer outro valor) = a de sempre,
   * `reivindicar_email_de_confirmacao`. A porta da VISITANTE da
   * `send-order-confirmation` (lote 579) pede a
   * `reivindicar_comprovante_da_visitante` (migration 20261656000000): os
   * mesmos contadores e tetos, SEM a passagem do pedido pago. Só estes dois
   * nomes existem aqui — ninguém escolhe uma RPC arbitrária pelo nome.
   */
  reivindicacao?: string;
  deps?: {
    enviarEmail?: typeof enviarEmailReal;
    resolverRemetente?: typeof resolverRemetenteReal;
    /** Só o teste encurta; em produção vale `ORCAMENTO_DO_ENVIO_MS`. */
    orcamentoDoEnvioMs?: number;
    /** Só o teste encurta; em produção vale `TEMPO_LIMITE_BANCO_MS`. */
    tempoLimiteBancoMs?: number;
  };
}): Promise<DesfechoComprovante> {
  const { supabase, orderId } = args;
  const enviarEmail = args.deps?.enviarEmail ?? enviarEmailReal;
  const resolverRemetente = args.deps?.resolverRemetente ?? resolverRemetenteReal;
  const tempoLimiteBancoMs = args.deps?.tempoLimiteBancoMs ?? TEMPO_LIMITE_BANCO_MS;

  // Falha fechada ANTES de reservar. Reservar sem poder enviar deixaria o
  // pedido marcado como "ja avisado" para sempre, e o cliente sem comprovante
  // nenhum — sem nem a chance de uma tentativa posterior dar certo.
  const remetente = await resolverRemetente(supabase);
  if (remetente.origem === "nenhum") {
    console.error("comprovante: SMTP nao configurado nesta loja");
    return { ok: false, motivo: "sem_remetente" };
  }

  let pedido: Record<string, unknown> | null = null;
  let erroPedido: unknown = null;
  try {
    const resPedido = await comTempoLimite(
      Promise.resolve(
        supabase
          .from("marketplace_orders")
          .select(
            "id, user_id, customer_name, customer_data, subtotal, shipping, shipping_cost, discount, total, total_amount, payment_method, metodo_online, payment_status, address_id, canal, status, parcelas, gateway_payment_id, created_at",
          )
          .eq("id", orderId)
          .maybeSingle(),
      ),
      tempoLimiteBancoMs,
    );
    pedido = resPedido?.data ?? null;
    erroPedido = resPedido?.error ?? null;
  } catch (erro) {
    erroPedido = erro;
  }

  if (erroPedido) {
    console.error("comprovante: leitura do pedido falhou:", codigoSeguroDoErro(erroPedido));
    return { ok: false, motivo: "envio_falhou" };
  }
  // "sem_pedido" e nao um erro: para quem chama isto e "nao ha o que enviar",
  // nao um caso que mereca retentativa.
  if (!pedido) return { ok: false, motivo: "sem_pedido" };
  if (pedido.status === "cancelled") return { ok: false, motivo: "pedido_cancelado" };

  // A reserva é única para sempre. O online só recebe este comprovante em
  // "pago"; o pago após expirar tem seu próprio aviso nos efeitos do pagamento.
  if (pedido.payment_method === "online" && pedido.payment_status !== "pago") {
    return { ok: false, motivo: "pagamento_nao_confirmado" };
  }

  // O e-mail da conta so' e' consultado quando o pedido nao traz um valido. Uma
  // chamada de admin a menos no caminho do convidado, que e a maioria.
  const emailDoPedido = emailDoCliente(pedido);
  const emailDoPedidoValido = ehDestinatarioUnicoValido(emailDoPedido);
  let emailDaConta: string | null = null;
  if (!emailDoPedidoValido && pedido.user_id) {
    const conta = await lerEmailDaConta(
      supabase,
      String(pedido.user_id),
      "comprovante",
      tempoLimiteBancoMs,
    );
    // Falha de LEITURA não é "sem e-mail": o e-mail existe, só não foi lido. Para
    // ANTES de reservar — a reserva fica livre para o reenvio — e o log não
    // mente dizendo que o pedido não tem e-mail.
    if (conta.falhou) return { ok: false, motivo: "envio_falhou" };
    emailDaConta = conta.email;
  }

  const destinatario = emailDoPedidoValido
    ? emailDoPedido
    : String(emailDaConta ?? "").trim();
  if (!ehDestinatarioUnicoValido(destinatario)) {
    // Pedido sem e-mail valido e caso real: o checkout de convidado nao
    // exige e-mail, e dado corrompido nao pode gastar a reserva unica nem ir
    // cru para o log ou SMTP.
    console.warn(
      `comprovante: ${numeroDoPedido(String(pedido.id))} sem e-mail de cliente`,
    );
    return { ok: false, motivo: "sem_destinatario" };
  }

  // A TRAVA anti-duplicata: UPDATE condicional atomico, so' a PRIMEIRA
  // chamada ganha. Chamar esta funcao direto (por import) nao muda nada
  // aqui — e a MESMA RPC, alcancada da mesma forma. A da visitante (lote 579)
  // e' a mesma trava com o teto valendo tambem para o pedido pago.
  const rpcDaReserva =
    args.reivindicacao === "reivindicar_comprovante_da_visitante"
      ? "reivindicar_comprovante_da_visitante"
      : "reivindicar_email_de_confirmacao";
  let reservou: unknown = null;
  let erroReserva: unknown = null;
  let promessaReserva: Promise<{ data?: unknown; error?: unknown } | null | undefined> | null = null;
  try {
    promessaReserva = Promise.resolve(
      supabase.rpc(rpcDaReserva, { p_order_id: orderId }),
    );
    const resReserva = await comTempoLimite(promessaReserva, tempoLimiteBancoMs);
    reservou = resReserva?.data;
    erroReserva = resReserva?.error ?? null;
  } catch (erro) {
    erroReserva = erro;
    if (promessaReserva && codigoSeguroDoErro(erro) === "tempo_esgotado") {
      // Se a RPC no Postgres comitar tardiamente após o timeout local e tiver
      // reivindicado esta reserva (`data === true` sem erro), devolvemos a
      // reserva para não prender `confirmation_email_sent_at` para sempre sem
      // envio de e-mail. Nunca devolve se `data !== true` ou houver erro: não
      // apaga reserva de outro chamador.
      const limpezaTardia = promessaReserva
        .then((res) => {
          if (!res?.error && res?.data === true) {
            return devolverReserva(supabase, orderId, "comprovante", tempoLimiteBancoMs);
          }
        })
        .catch(() => undefined);
      const edgeRuntime = (
        globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }
      ).EdgeRuntime;
      edgeRuntime?.waitUntil?.(limpezaTardia);
    }
  }
  if (erroReserva) {
    console.error("comprovante: reserva falhou:", codigoSeguroDoErro(erroReserva));
    return { ok: false, motivo: "envio_falhou" };
  }
  if (reservou !== true) {
    // A RPC tambem nega pelo teto diario, sem marcar o pedido como enviado.
    // Rele a marca DEPOIS da reserva: outra chamada pode te-la preenchido.
    try {
      const { data: marca, error: erroMarca } = await comTempoLimite(
        Promise.resolve(
          supabase
            .from("marketplace_orders")
            .select("confirmation_email_sent_at")
            .eq("id", orderId)
            .maybeSingle(),
        ),
        tempoLimiteBancoMs,
      );
      if (erroMarca || !marca) {
        console.error("comprovante: releitura da marca de envio falhou");
        return { ok: false, motivo: "envio_falhou" };
      }
      if (marca.confirmation_email_sent_at) {
        return { ok: false, motivo: "ja_enviado" };
      }
      console.error("comprovante: teto diario de e-mails atingido");
      return { ok: false, motivo: "teto_diario" };
    } catch {
      console.error("comprovante: releitura da marca de envio falhou");
      return { ok: false, motivo: "envio_falhou" };
    }
  }

  let itens: Array<Record<string, unknown>> | null = null;
  let erroItens: unknown = null;
  try {
    const resItens = await comTempoLimite(
      Promise.resolve(
        supabase
          .from("marketplace_order_items")
          .select("product_name, quantity, price, variant_id, variacao_nome_na_compra, variacao_valor_na_compra")
          .eq("order_id", orderId),
      ),
      tempoLimiteBancoMs,
    );
    itens = resItens?.data ?? null;
    erroItens = resItens?.error ?? null;
  } catch (erro) {
    erroItens = erro;
  }

  if (erroItens) {
    // Sem os produtos, o comprovante não está pronto para enviar.
    await devolverReserva(supabase, orderId, "comprovante", tempoLimiteBancoMs);
    console.error("comprovante: leitura dos itens falhou");
    return { ok: false, motivo: "envio_falhou" };
  }

  // Tamanho/cor de cada item (uma consulta em lote; nunca derruba o envio —
  // ver `variacoesDosItens`). Item sem variacao encontrada segue com o nome
  // simples.
  const listaDeItens = itens ?? [];
  const variacoes = await variacoesDosItens(supabase, listaDeItens, tempoLimiteBancoMs);
  const itensComVariacao = listaDeItens.map((item) => {
    const variacao = variacaoGuardadaDoItem(item) ||
      variacoes.get(String(item?.variant_id ?? "").trim());
    return variacao ? { ...item, variacao } : item;
  });

  // Endereco: a COPIA gravada no pedido na hora da compra (`customer_data.
  // address`); so se o pedido nao a tem (pedido antigo, anterior a migration
  // 20261229000000) a linha ATUAL de `user_addresses`; por ultimo o formato
  // antigo da raiz de `customer_data`. Ver `fonteDoEnderecoDoComprovante`.
  const customerData = (pedido.customer_data as Record<string, unknown> | null) ?? null;
  let linhaDaConta: Record<string, unknown> | null = null;
  if (pedido.address_id) {
    let endereco: Record<string, unknown> | null = null;
    let erroEndereco: unknown = null;
    try {
      const resEndereco = await comTempoLimite(
        Promise.resolve(
          supabase
            .from("user_addresses")
            .select("street, number, complement, neighborhood, city, state, cep")
            .eq("id", String(pedido.address_id))
            .maybeSingle(),
        ),
        tempoLimiteBancoMs,
      );
      endereco = resEndereco?.data ?? null;
      erroEndereco = resEndereco?.error ?? null;
    } catch (erro) {
      erroEndereco = erro;
    }
    if (erroEndereco) {
      // A fonte pode ser a raiz (ate so o e-mail), nao necessariamente uma copia.
      // O resolvedor devolve o proprio objeto da copia quando ela serve.
      const fonteSemConta = fonteDoEnderecoDoComprovante(customerData, null);
      if (!fonteSemConta || fonteSemConta !== customerData?.address) {
        await devolverReserva(supabase, orderId, "comprovante", tempoLimiteBancoMs);
        console.error("comprovante: leitura do endereco falhou");
        return { ok: false, motivo: "envio_falhou" };
      }
    }
    linhaDaConta = endereco ?? null;
  }
  const fonteDoEndereco = fonteDoEnderecoDoComprovante(customerData, linhaDaConta);

  let config: Record<string, unknown> | null = null;
  try {
    const resConfig = await comTempoLimite(
      Promise.resolve(
        supabase
          .from("store_config")
          .select("store_name")
          .limit(1)
          .maybeSingle(),
      ),
      tempoLimiteBancoMs,
    );
    config = (resConfig?.data as Record<string, unknown> | null) ?? null;
  } catch {
    console.warn("comprovante: leitura do nome da loja falhou, segue sem nome");
  }

  // A reserva evita duplicatas, mas o pedido pode ter mudado durante o preparo.
  let pedidoAtual: Record<string, unknown> | null = null;
  let erroPedidoAtual: unknown = null;
  try {
    const resAtual = await comTempoLimite(
      Promise.resolve(
        supabase
          .from("marketplace_orders")
          .select("status, payment_status, payment_method")
          .eq("id", orderId)
          .maybeSingle(),
      ),
      tempoLimiteBancoMs,
    );
    pedidoAtual = resAtual?.data ?? null;
    erroPedidoAtual = resAtual?.error ?? null;
  } catch (erro) {
    erroPedidoAtual = erro;
  }
  if (erroPedidoAtual) {
    await devolverReserva(supabase, orderId, "comprovante", tempoLimiteBancoMs);
    console.error("comprovante: releitura do estado do pedido falhou");
    return { ok: false, motivo: "envio_falhou" };
  }
  if (!pedidoAtual) return { ok: false, motivo: "sem_pedido" };
  if (pedidoAtual.status === "cancelled") {
    return { ok: false, motivo: "pedido_cancelado" };
  }
  if (pedidoAtual.payment_method === "online" && pedidoAtual.payment_status !== "pago") {
    return { ok: false, motivo: "pagamento_nao_confirmado" };
  }

  try {
    // Prazo TOTAL contado daqui, depois das leituras do banco: só o SMTP gasta
    // o orçamento. Estourou -> ETIMEDOUT -> o `catch` abaixo devolve a reserva.
    const prazoFinalMs = performance.now() +
      (args.deps?.orcamentoDoEnvioMs ?? ORCAMENTO_DO_ENVIO_MS);
    await enviarEmail({
      para: destinatario,
      assunto: assuntoDoEmail(String(pedido.id), config?.store_name ?? ""),
      html: htmlDoPedido({
        pedido,
        itens: itensComVariacao,
        endereco: montarEndereco(fonteDoEndereco),
        nomeDaLoja: config?.store_name ?? "",
        aguardandoPagamento: false,
        canal: String(pedido.canal ?? "online"),
        retirada: retiradaDoPedido(pedido.customer_data),
        quemRecebe: quemRecebeSeForOutro(pedido.customer_name, customerData),
      }),
    }, remetente, { prazoFinalMs });
  } catch (e) {
    // Devolve a reserva para permitir nova tentativa. No timeout o SMTP pode
    // ter aceitado a mensagem: arriscar duplicata e melhor que deixar sem comprovante.
    await devolverReserva(supabase, orderId, "comprovante", tempoLimiteBancoMs);
    console.error(
      `comprovante: envio falhou para ${mascarar(destinatario)}: ${e?.message}`,
    );
    return { ok: false, motivo: "envio_falhou" };
  }

  console.log(
    `comprovante: ${numeroDoPedido(String(pedido.id))} enviado para ${mascarar(destinatario)}`,
  );
  return { ok: true };
}
