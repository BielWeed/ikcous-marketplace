// Seção "recibo" do caixa (tarefa C3.2, plano §5.3). Recibo DE TELA — não
// confundir com `OrderReceipt` (src/components/admin/orders/OrderReceipt.tsx),
// que é `print:block` e só aparece no PAPEL (divergência registrada na
// tarefa: ele espera um `Order` completo, com endereço, que a venda de
// balcão não tem — os campos vazios simplesmente não imprimem nada).
//
// Este arquivo NÃO chama Supabase.

import { OrderReceipt } from "@/components/admin/orders/OrderReceipt";
import { AnularVendaDoBalcao } from "@/components/admin/pdv/AnularVendaDoBalcao";
import { IconeWhatsapp } from "@/components/icons/IconeWhatsapp";
import { Button } from "@/components/ui/button";
import type { ResultadoDaAnulacao } from "@/hooks/useAnularVendaDoBalcao";
import type {
  AcaoDaVenda,
  ClienteDaVenda,
  PecaDaDiferenca,
  ReciboDaVendaRegistrada,
} from "@/hooks/useVendaPresencial";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { abrirWhatsapp } from "@/lib/abrir-whatsapp";
import { falhaDaAnulacaoPodeTerAnulado } from "@/lib/anulacao-do-balcao";
import {
  ROTULO_SEM_VALOR_A_PAGAR,
  pedidoSemValorAPagar,
} from "@/lib/forma-de-pagamento";
import { pluralizar } from "@/lib/pluralizar";
import { telefoneDaLojaParaExibicao } from "@/lib/telefone-br";
import { gerarUuidV4 } from "@/lib/uuid-v4";
import { linkWhatsappDoClienteDoBalcao } from "@/lib/whatsapp-do-cliente";
import type { Order } from "@/types";
import {
  AlertTriangle,
  Ban,
  Banknote,
  CheckCircle2,
  CreditCard,
  Plus,
  Printer,
  QrCode,
  RefreshCcw,
  UserRound,
} from "lucide-react";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import "./pdv.css";

export interface PropsDoReciboDaVenda {
  readonly recibo: ReciboDaVendaRegistrada;
  readonly despachar: (acao: AcaoDaVenda) => void;
  /** `useVendaPresencial().limparCupom` — gira a chave de idempotência E
   * apaga o rascunho (o reducer sozinho não faz nenhuma das duas). */
  readonly limparCupom: () => void;
  readonly storeName?: string;
  /** Anula ESTA venda (a tela de cima amarra o `orderId`). Ausente = sem o
   * botão de anular (testes e telas que não oferecem a anulação). */
  readonly aoAnular?: (motivo: string) => Promise<ResultadoDaAnulacao>;
}

function reais(valor: number): string {
  return valor.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function nomeDoCliente(cliente: ClienteDaVenda): string {
  return cliente.tipo === "sem_cliente" ? "Venda no balcão" : cliente.nome;
}

function whatsappDoCliente(cliente: ClienteDaVenda): string | null {
  if (cliente.tipo === "avulso") return cliente.whatsapp;
  if (cliente.tipo === "cadastrado") return cliente.whatsapp;
  return null;
}

function nomeDoItemNoRecibo(nome: string | undefined): string {
  return nome?.trim() ? nome : "Produto";
}

/** Monta um `Order` mínimo só para o `OrderReceipt` imprimir — os campos que
 * a venda de balcão não tem (endereço, bairro…) ficam vazios de propósito:
 * eles simplesmente não aparecem no papel (divergência da tarefa). */
function construirOrderParaImpressao(recibo: ReciboDaVendaRegistrada): Order {
  return {
    id: recibo.orderId,
    customer: {
      // Sem cliente o papel não leva nome (nem "CLIENTE: Venda no balcão").
      name: recibo.cliente.tipo === "sem_cliente" ? "" : recibo.cliente.nome,
      whatsapp: whatsappDoCliente(recibo.cliente) ?? "",
    },
    items: recibo.itens.map((item) => {
      const nome = nomeDoItemNoRecibo(item.nome);
      return {
        productId: item.productId,
        variantId: item.variantId ?? undefined,
        name: item.variacao ? `${nome} - ${item.variacao}` : nome,
        price: item.preco,
        quantity: item.quantidade,
        image: item.imagem,
      };
    }),
    subtotal: recibo.subtotal,
    shipping: 0,
    discount: recibo.desconto,
    total: recibo.total,
    paymentMethod: recibo.pagamento,
    paymentStatus: "recebido_na_entrega",
    pagamentoRecebidoEm: recibo.criadoEm,
    status: "delivered",
    createdAt: recibo.criadoEm,
    updatedAt: recibo.criadoEm,
    cancelledAfterShipping: false,
    canal: "presencial",
  };
}

const ROTULO_DO_PAGAMENTO: Record<
  ReciboDaVendaRegistrada["pagamento"],
  string
> = {
  cash: "Dinheiro",
  pix: "PIX na hora",
  card: "Cartão na maquininha",
};

function resumo(total: number, unidades: number, forma: string): string {
  return `R$ ${reais(total)} · ${unidades} un. · ${forma}`;
}

function pecas(quantidade: number): string {
  return pluralizar(quantidade, "peça", "peças");
}

/** "Camiseta M" ou, com mais de uma, "2 × Camiseta M". */
function descreverPecas(lista: readonly PecaDaDiferenca[]): string {
  return lista
    .map(
      (p) =>
        `${p.quantidade > 1 ? `${p.quantidade} × ` : ""}${p.nome}${
          p.variacao ? ` ${p.variacao}` : ""
        }`,
    )
    .join(", ");
}

function totalDePecas(lista: readonly PecaDaDiferenca[]): number {
  return lista.reduce((n, p) => n + p.quantidade, 0);
}

/** "10:07" — hora da LOJA (Brasília), como o resto do recibo. */
function horaDaLoja(criadoEm: string): string {
  return new Date(criadoEm).toLocaleTimeString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A resposta da lojista à pergunta "as peças da venda gravada saíram da
 * loja?", presa ao recibo em que foi dada. */
type RespostaDasPecas = "sairam" | "nao_sairam";

export function ReciboDaVenda({
  recibo,
  despachar,
  limparCupom,
  storeName,
  aoAnular,
}: PropsDoReciboDaVenda): ReactElement {
  // Depois de anular, este recibo deixa de ser comprovante de compra: nada de
  // mandar "sua compra" por WhatsApp nem de imprimir o papel da venda.
  // Quem sabe se a venda foi anulada é a máquina (`recibo.anulada`), não esta tela.
  const anulada = recibo.anulada === true;
  const [anulacaoLocal, setAnulacaoLocal] = useState<Pick<
    ReciboDaVendaRegistrada,
    "orderId" | "total" | "pagamento"
  > | null>(null);
  const anulacaoDesteRecibo =
    anulacaoLocal?.orderId === recibo.orderId ? anulacaoLocal : null;
  // Uma tentativa de anular ESTA venda falhou sem provar recusa (a resposta se
  // perdeu): ela pode ter passado. PEGAJOSA por venda — uma recusa clara numa
  // tentativa seguinte não prova nada sobre a primeira. Só a anulação
  // confirmada (que vira `anulada`) tira a lojista daqui.
  const [anulacaoIncertaDe, setAnulacaoIncertaDe] = useState<string | null>(
    null,
  );
  const anulacaoTalvezFeita = anulacaoIncertaDe === recibo.orderId;
  const [respostaLocal, setRespostaLocal] = useState<{
    readonly orderId: string;
    readonly resposta: RespostaDasPecas;
  } | null>(null);
  const respostaDasPecas =
    respostaLocal?.orderId === recibo.orderId ? respostaLocal.resposta : null;
  // Leitor de tela: responder (ou voltar à pergunta) tira da tela o botão que
  // tinha o foco. Ele vai para a próxima ação ("não saíram" abre o anular,
  // que já leva o foco ao motivo).
  const sairamRef = useRef<HTMLButtonElement>(null);
  const acaoDepoisDaRespostaRef = useRef<HTMLButtonElement>(null);
  const moverFocoDaResposta = useRef(false);
  useEffect(() => {
    if (!moverFocoDaResposta.current) return;
    moverFocoDaResposta.current = false;
    if (respostaDasPecas === null) sairamRef.current?.focus();
    else if (respostaDasPecas === "sairam")
      acaoDepoisDaRespostaRef.current?.focus();
  }, [respostaDasPecas]);
  const [anularAbertoDe, setAnularAbertoDe] = useState<string | null>(null);
  const anularAberto = anularAbertoDe === recibo.orderId;
  // Guarda a última folha aberta para devolver as entradas do histórico na ordem certa.
  const ultimaFolhaAbertaRef = useRef<"anular" | "nova_venda" | null>(null);
  function definirAnularAberto(aberto: boolean): void {
    if (aberto) ultimaFolhaAbertaRef.current = "anular";
    setAnularAbertoDe(aberto ? recibo.orderId : null);
  }
  function responder(resposta: RespostaDasPecas | null): void {
    moverFocoDaResposta.current = true;
    setRespostaLocal(
      resposta === null ? null : { orderId: recibo.orderId, resposta },
    );
    if (resposta === "nao_sairam") definirAnularAberto(true);
  }
  // "Nova venda" apaga o cupom que estava na tela; depois de uma divergência
  // isso só acontece com a lojista sabendo (a pergunta abaixo).
  const [confirmandoNovaVenda, setConfirmandoNovaVenda] = useState(false);
  const voltarDaNovaVendaRef = useRef<HTMLButtonElement>(null);
  const novaVendaRef = useRef<HTMLButtonElement>(null);
  const devolverFocoNovaVenda = useRef(false);
  useEffect(() => {
    if (confirmandoNovaVenda) {
      voltarDaNovaVendaRef.current?.focus();
    } else if (devolverFocoNovaVenda.current) {
      devolverFocoNovaVenda.current = false;
      novaVendaRef.current?.focus();
    }
  }, [confirmandoNovaVenda]);
  function abrirConfirmacaoNovaVenda(): void {
    ultimaFolhaAbertaRef.current = "nova_venda";
    setConfirmandoNovaVenda(true);
  }
  function fecharConfirmacaoNovaVenda(): void {
    devolverFocoNovaVenda.current = true;
    setConfirmandoNovaVenda(false);
  }
  // Fecha as folhas abertas com `flushSync` antes de sair para devolver o histórico.
  function fecharFolhasAntesDeSair(): void {
    const fecharNovaVenda = () => {
      if (confirmandoNovaVenda) {
        flushSync(() => setConfirmandoNovaVenda(false));
      }
    };
    const fecharAnular = () => {
      if (anularAberto) {
        flushSync(() => setAnularAbertoDe(null));
      }
    };
    if (ultimaFolhaAbertaRef.current === "anular") {
      fecharAnular();
      fecharNovaVenda();
    } else {
      fecharNovaVenda();
      fecharAnular();
    }
  }
  useVoltarFechaAFolha(confirmandoNovaVenda, fecharConfirmacaoNovaVenda, true);
  // Leitor de tela: o "Registrar venda" some junto com a cobrança e o foco
  // cairia no body — calado, a lojista acharia que falhou e registraria de
  // novo. O recibo que aparece leva o foco ao título. Com a pergunta "Nova
  // venda" aberta (o "Voltar" dela existe), o foco fica onde está.
  const tituloRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (voltarDaNovaVendaRef.current) return;
    tituloRef.current?.focus();
  }, [recibo.orderId]);
  const divergencia = recibo.divergenciaComATela;
  // Venda diferente da que estava na tela e ainda não anulada: o total do
  // comprovante não é o que a cliente vai pagar. WhatsApp enviado não se desfaz
  // — nada sai enquanto a divergência estiver de pé.
  const bloqueadoPorDivergencia = Boolean(divergencia) && !anulada;
  // A venda gravada CONTINUA valendo: com a mesma chave, ela pode ser a venda
  // real de outra cliente (o cupom salvo é da lojista, não da aba). Por isso a
  // tela nunca manda anular. Se a venda gravada tem peças que a tela não tem,
  // primeiro pergunta se elas saíram da loja; só "não saíram" leva ao anular.
  const pecasSoNaVendaGravada = divergencia?.aMenosNaTela;
  const perguntaPendente =
    bloqueadoPorDivergencia &&
    Boolean(pecasSoNaVendaGravada) &&
    respostaDasPecas === null;
  // Vender a sobra com uma anulação em voo — ou que talvez tenha passado —
  // perderia as duas coisas: a venda gravada (anulada) e as peças dela (fora do
  // cupom novo). Ex.: tela {Caneca×3}, gravada {Caneca×2}: anulada a de 2 e
  // vendida 1, saem 3 peças com 1 registrada.
  const podeEscolherManter =
    bloqueadoPorDivergencia &&
    !perguntaPendente &&
    respostaDasPecas !== "nao_sairam" &&
    anulacaoDesteRecibo === null &&
    !anulacaoTalvezFeita;
  const pecasAMaisNaTela = divergencia?.aMaisNaTela;
  // Com peças só na venda gravada, o anular espera a resposta "não saíram".
  const mostrarAnular =
    !bloqueadoPorDivergencia ||
    !pecasSoNaVendaGravada ||
    respostaDasPecas === "nao_sairam" ||
    anulacaoTalvezFeita;
  const whatsapp = whatsappDoCliente(recibo.cliente);
  const linkWhatsapp = linkWhatsappDoClienteDoBalcao(whatsapp);
  // A MESMA decisão do papel (`OrderReceipt` -> `rotuloDaFormaDoPedido`): venda
  // de R$ 0,00 não tem forma de pagamento a mostrar nem pagamento conferido.
  const semValorAPagar = pedidoSemValorAPagar({
    total: recibo.total,
    subtotal: recibo.subtotal,
    discount: recibo.desconto,
    shipping: 0,
  });

  function aoEnviarPorWhatsapp(): void {
    if (!linkWhatsapp || bloqueadoPorDivergencia) return;
    const texto = encodeURIComponent(
      `Aqui está o comprovante da sua compra na ${storeName ?? "loja"}! ` +
        `Pedido #${recibo.numero} — Total R$ ${reais(recibo.total)}. Obrigado pela preferência!`,
    );
    abrirWhatsapp(`${linkWhatsapp}?text=${texto}`);
  }

  return (
    <div className="pdv-receipt">
      <div className="pdv-layer-heading">
        <h2 ref={tituloRef} tabIndex={-1}>
          {anulada ? "Venda anulada" : "Venda registrada"}
        </h2>
        <p className="pdv-muted">Recibo</p>
      </div>
      <div className="pdv-card pdv-stack">
        <div className="pdv-heading">
          {anulada ? (
            <Ban aria-hidden="true" className="pdv-icon pdv-red" />
          ) : (
            <CheckCircle2 aria-hidden="true" className="pdv-icon pdv-green" />
          )}
          <div>
            <h3 className="text-lg font-bold">
              {anulada ? "Venda anulada" : "Compra na loja"}
            </h3>
            <p className="pdv-muted">
              Pedido #{recibo.numero} ·{" "}
              {/* Hora da LOJA (Brasília), como o papel (`OrderReceipt`): sem
                  o fuso, o aparelho de fora de SP mostrava outra hora. */}
              {new Date(recibo.criadoEm).toLocaleString("pt-BR", {
                timeZone: "America/Sao_Paulo",
              })}
            </p>
          </div>
        </div>
        {divergencia && !anulada && (
          <div role="alert" className="pdv-notice pdv-notice-red">
            <p className="pdv-heading pdv-red font-bold">
              <AlertTriangle aria-hidden="true" className="pdv-icon" />
              Entrou uma venda diferente da que estava na tela
            </p>
            <p className="font-bold">
              Este cupom já tinha virado a venda #{recibo.numero}, registrada às{" "}
              {horaDaLoja(recibo.criadoEm)}. Ela continua valendo.
            </p>
            <p>
              Entrou:{" "}
              {resumo(
                recibo.total,
                recibo.itens.reduce((n, i) => n + i.quantidade, 0),
                ROTULO_DO_PAGAMENTO[recibo.pagamento],
              )}
            </p>
            <p>
              A tela mostrava:{" "}
              {resumo(
                divergencia.totalDaTela,
                divergencia.unidadesDaTela,
                ROTULO_DO_PAGAMENTO[divergencia.pagamentoDaTela],
              )}
            </p>
            {divergencia.aMaisNaTela && (
              <p>
                No cupom da tela há{" "}
                {pecas(totalDePecas(divergencia.aMaisNaTela))} a mais:{" "}
                {descreverPecas(divergencia.aMaisNaTela)}.
              </p>
            )}
            {divergencia.aMenosNaTela && (
              <p>
                A venda gravada tem{" "}
                {pecas(totalDePecas(divergencia.aMenosNaTela))} a mais do que a
                tela: {descreverPecas(divergencia.aMenosNaTela)}.
              </p>
            )}
          </div>
        )}
        {divergencia && anulada && (
          <p role="status" className="pdv-notice font-bold">
            Venda anulada. Registre a venda certa.
          </p>
        )}
        {recibo.jaExistia && (
          <p role="status" className="pdv-muted flex items-start gap-2">
            <RefreshCcw
              aria-hidden="true"
              className="pdv-orange size-4 shrink-0"
            />
            Esta venda já tinha sido registrada; confira o que saiu no recibo.
          </p>
        )}
        <div className="pdv-heading pdv-divider">
          <UserRound aria-hidden="true" className="pdv-icon pdv-blue" />
          <div>
            <p className="sr-only">Cliente</p>
            <p>
              {nomeDoCliente(recibo.cliente)}
              {recibo.cliente.tipo === "avulso" && " · cliente avulso"}
            </p>
            {whatsapp && (
              <p className="pdv-muted">
                WhatsApp ·{" "}
                {/^[1-9]\d{9,10}$/.test(whatsapp)
                  ? telefoneDaLojaParaExibicao(whatsapp)
                  : whatsapp}
              </p>
            )}
          </div>
        </div>
        <ul className="pdv-receipt-lines pdv-divider">
          {recibo.itens.map((item) => (
            <li key={item.chave} className="pdv-receipt-line">
              <span>
                <span className="block">{nomeDoItemNoRecibo(item.nome)}</span>
                <span className="pdv-muted">
                  {item.variacao ? `${item.variacao} · ` : ""}
                  {item.quantidade} un. × R$ {reais(item.preco)}
                </span>
              </span>
              <span>R$ {reais(item.preco * item.quantidade)}</span>
            </li>
          ))}
        </ul>
        <div className="pdv-stack pdv-divider">
          <div className="pdv-total pdv-muted">
            <span>Subtotal</span>
            <span>R$ {reais(recibo.subtotal)}</span>
          </div>
          {recibo.desconto > 0 && (
            <div className="pdv-total pdv-muted">
              <span>Desconto</span>
              <span>- R$ {reais(recibo.desconto)}</span>
            </div>
          )}
          <div className="pdv-total">
            <span>Total</span>
            <strong>R$ {reais(recibo.total)}</strong>
          </div>
        </div>
        <div className="pdv-heading pdv-divider">
          {recibo.pagamento === "cash" ? (
            <Banknote aria-hidden="true" className="pdv-icon pdv-green" />
          ) : recibo.pagamento === "pix" ? (
            <QrCode aria-hidden="true" className="pdv-icon pdv-teal" />
          ) : (
            <CreditCard aria-hidden="true" className="pdv-icon pdv-purple" />
          )}
          <div>
            <p className="sr-only">Pagamento</p>
            <p>
              {semValorAPagar
                ? ROTULO_SEM_VALOR_A_PAGAR
                : ROTULO_DO_PAGAMENTO[recibo.pagamento]}
            </p>
            {recibo.pagamento !== "cash" && !semValorAPagar && (
              <p className="pdv-muted">Pagamento conferido pelo lojista</p>
            )}
          </div>
        </div>
      </div>

      {!anulada && (
        <div className="pdv-stack">
          <div className="pdv-actions">
            <Button
              type="button"
              variant="outline"
              className="pdv-secondary"
              disabled={!linkWhatsapp || bloqueadoPorDivergencia}
              aria-describedby={
                bloqueadoPorDivergencia
                  ? "recibo-bloqueado-por-divergencia"
                  : !linkWhatsapp
                    ? "whatsapp-recibo-indisponivel"
                    : undefined
              }
              onClick={aoEnviarPorWhatsapp}
            >
              <IconeWhatsapp aria-hidden="true" className="pdv-green size-5" />
              Enviar por WhatsApp
            </Button>
            <Button
              type="button"
              variant="outline"
              className="pdv-secondary"
              disabled={bloqueadoPorDivergencia}
              aria-describedby={
                bloqueadoPorDivergencia
                  ? "recibo-bloqueado-por-divergencia"
                  : undefined
              }
              onClick={() => globalThis.print()}
            >
              <Printer aria-hidden="true" className="pdv-blue size-5" />
              Imprimir
            </Button>
          </div>
          {bloqueadoPorDivergencia && (
            <p
              id="recibo-bloqueado-por-divergencia"
              className="pdv-muted text-center font-bold"
            >
              Escolha abaixo o que fazer antes de enviar ou imprimir.
            </p>
          )}
          {!linkWhatsapp && !bloqueadoPorDivergencia && (
            <p
              id="whatsapp-recibo-indisponivel"
              className="pdv-muted text-center"
            >
              {whatsapp
                ? "Indisponível: WhatsApp do cliente inválido ou incompleto."
                : "Indisponível: cliente sem WhatsApp."}
            </p>
          )}
        </div>
      )}
      {perguntaPendente && pecasSoNaVendaGravada && (
        <div
          role="group"
          aria-label="As peças saíram da loja?"
          className="pdv-notice"
        >
          <p className="font-bold">
            As peças da venda #{recibo.numero} que não estão na tela (
            {descreverPecas(pecasSoNaVendaGravada)}) saíram da loja?
          </p>
          <div className="pdv-annul-actions">
            <Button
              ref={sairamRef}
              type="button"
              variant="outline"
              className="pdv-secondary border-solid"
              onClick={() => responder("sairam")}
            >
              Saíram
            </Button>
            <Button
              type="button"
              variant="outline"
              className="pdv-secondary border-solid"
              onClick={() => responder("nao_sairam")}
            >
              Não saíram, estão aqui
            </Button>
          </div>
        </div>
      )}
      {podeEscolherManter && pecasAMaisNaTela && (
        <Button
          ref={acaoDepoisDaRespostaRef}
          type="button"
          className="pdv-primary"
          onClick={() => {
            fecharFolhasAntesDeSair();
            despachar({
              tipo: "diferenca_vendida_em_cupom_novo",
              novaChave: gerarUuidV4(),
            });
          }}
        >
          {`Manter a venda #${recibo.numero} e vender só o que falta (${pecas(
            totalDePecas(pecasAMaisNaTela),
          )}, R$ ${reais(divergencia?.valorAMaisNaTela ?? 0)} sem desconto)`}
        </Button>
      )}
      {podeEscolherManter &&
        !pecasAMaisNaTela &&
        respostaDasPecas === "sairam" && (
          <Button
            ref={acaoDepoisDaRespostaRef}
            type="button"
            className="pdv-primary"
            onClick={() => {
              fecharFolhasAntesDeSair();
              limparCupom();
            }}
          >
            Começar outra venda
          </Button>
        )}
      {bloqueadoPorDivergencia && anulacaoTalvezFeita && (
        <p role="status" className="pdv-notice font-bold">
          A anulação desta venda pode ter passado. Anule de novo: se ela já
          passou, o app avisa e nada é mexido duas vezes.
        </p>
      )}
      {bloqueadoPorDivergencia &&
        respostaDasPecas !== null &&
        anulacaoDesteRecibo === null &&
        !anulacaoTalvezFeita && (
          <Button
            type="button"
            variant="outline"
            className="pdv-secondary border-solid"
            onClick={() => {
              // Fecha o Anular antes de desmontá-lo para devolver a entrada do Voltar.
              if (anularAberto) flushSync(() => setAnularAbertoDe(null));
              responder(null);
            }}
          >
            Voltar à pergunta
          </Button>
        )}
      {aoAnular && mostrarAnular && (!anulada || anulacaoDesteRecibo) && (
        <AnularVendaDoBalcao
          voltarFechaAPergunta
          key={recibo.orderId}
          aberto={anularAberto}
          aoMudarAberto={definirAnularAberto}
          total={anulacaoDesteRecibo?.total ?? recibo.total}
          forma={anulacaoDesteRecibo?.pagamento ?? recibo.pagamento}
          clienteComConta={recibo.cliente.tipo === "cadastrado"}
          aoAnular={async (motivo) => {
            const { orderId, total, pagamento } = recibo;
            // A consulta pode ver a anulação antes da resposta. Preserve o
            // formulário e os dados desta venda até ele mostrar o resultado.
            setAnulacaoLocal({ orderId, total, pagamento });
            try {
              return await aoAnular(motivo);
            } catch (erro) {
              setAnulacaoLocal((atual) =>
                atual?.orderId === orderId ? null : atual,
              );
              if (falhaDaAnulacaoPodeTerAnulado(erro)) {
                setAnulacaoIncertaDe(orderId);
              }
              throw erro;
            }
          }}
          aoConcluir={(resultado) => {
            despachar({ tipo: "recibo_anulado", orderId: resultado.orderId });
          }}
        />
      )}
      {divergencia && anulada && (
        <div className="pdv-stack">
          <Button
            type="button"
            variant="outline"
            className="pdv-secondary border-solid"
            onClick={() => {
              fecharFolhasAntesDeSair();
              despachar({
                tipo: "cupom_refeito_com_a_tela",
                novaChave: gerarUuidV4(),
              });
            }}
          >
            <RefreshCcw aria-hidden="true" className="pdv-blue size-5" />
            Registrar de novo com os itens da tela
          </Button>
          <p className="pdv-muted text-center">
            Volta ao cupom com{" "}
            {divergencia.unidadesDaTela === 1
              ? "a peça que estava na tela."
              : `as ${pecas(divergencia.unidadesDaTela)} que estavam na tela.`}
          </p>
        </div>
      )}
      {confirmandoNovaVenda ? (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc vem dos botões filhos; o grupo em si não é um controle.
        <div
          role="group"
          aria-label="Nova venda"
          onKeyDown={(evento) => {
            if (evento.key === "Escape") {
              evento.stopPropagation();
              fecharConfirmacaoNovaVenda();
            }
          }}
          className="pdv-notice"
        >
          <p className="text-xl font-bold">
            O cupom que estava na tela
            {divergencia ? ` (${pecas(divergencia.unidadesDaTela)})` : ""} será
            perdido.
          </p>
          <p className="pdv-muted">
            Para registrar esses itens de novo, volte
            {anulada
              ? " e use “Registrar de novo com os itens da tela”."
              : ` e escolha nesta tela o que fazer com a venda #${recibo.numero}.`}
          </p>
          <div className="pdv-annul-actions">
            <Button
              ref={voltarDaNovaVendaRef}
              type="button"
              variant="outline"
              className="pdv-secondary border-solid"
              onClick={fecharConfirmacaoNovaVenda}
            >
              Voltar
            </Button>
            <Button
              type="button"
              className="pdv-danger border-solid"
              onClick={() => {
                // Fecha as folhas abertas antes de desmontar o recibo para devolver o Voltar.
                fecharFolhasAntesDeSair();
                limparCupom();
              }}
            >
              Sim, nova venda
            </Button>
          </div>
        </div>
      ) : (
        <Button
          ref={novaVendaRef}
          type="button"
          className="pdv-primary"
          onClick={() => {
            if (divergencia) {
              abrirConfirmacaoNovaVenda();
              return;
            }
            fecharFolhasAntesDeSair();
            limparCupom();
          }}
        >
          <Plus aria-hidden="true" className="size-5" />
          Nova venda
        </Button>
      )}
      {/* Anulada, ou com divergência ainda por anular: o papel nem existe na
          página — Ctrl+P ou o menu do navegador não podem imprimir um
          comprovante de compra que não vale (mais). */}
      {!anulada && !bloqueadoPorDivergencia && (
        <OrderReceipt
          order={construirOrderParaImpressao(recibo)}
          storeName={storeName}
        />
      )}
    </div>
  );
}
