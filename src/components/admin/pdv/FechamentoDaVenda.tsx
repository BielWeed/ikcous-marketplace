// Seção "fechamento" do caixa (tarefa C3.2, plano §5.3, decisões D3 e D4).
// Forma de pagamento, desconto EM REAIS com motivo obrigatório, o resumo da
// conta e o botão "Registrar venda".
//
// Este arquivo NÃO chama Supabase: `aoRegistrarVenda` é injetada pela VIEW.
// Em C3.2 ela era um DUBLÊ que sempre recusava; C3.4 trocou a implementação
// em `AdminPdvView` para a chamada de verdade de `registrar_venda_presencial`,
// sem mexer nesta seção — só o CATCH abaixo, que agora traduz o erro.
//
// `vendaPodeSerRegistrada`/`subtotalDaVenda`/`totalDaVenda` vêm de
// `useVendaPresencial` (C3.1) — a MESMA conta que o hook usa, para não haver
// duas contas divergentes (regra da própria tarefa C3.1).
//
// PASSO "Conferi o pagamento no app do banco" (decisão do dono, 08/10/2026,
// defeito D1 da investigação do balcão): PIX combinado e cartão na maquininha
// gravavam a venda como PAGA no clique, sem ninguém olhar se o dinheiro tinha
// entrado. Agora o botão só habilita depois da caixinha. É trava de TELA, não
// fato da venda: mora em estado local, não vai ao rascunho nem ao servidor.

import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";
import { RascunhosBufferizados } from "@/components/admin/rascunhos-bufferizados";
import { AcaoDaBarra } from "@/components/layouts/AcaoDaBarra";
import { Button } from "@/components/ui/button";
import { useConfirmarAcao } from "@/hooks/useConfirmarAcao";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import {
  type AcaoDaVenda,
  type EstadoDaVenda,
  type FormaDePagamentoDoBalcao,
  subtotalDaVenda,
  totalDaVenda,
  vendaPodeSerRegistrada,
} from "@/hooks/useVendaPresencial";
import {
  MENSAGEM_DE_REDE_DA_VENDA,
  ORIENTACAO_PARA_CONFERIR_VENDA_NO_BALCAO,
  efeitoDaFalhaNaDuvida,
  mensagemDaFalhaDaVenda,
} from "@/lib/erro-da-venda-presencial";
import {
  calcularTroco,
  centavosDoTextoEmReais,
  sugerirNotas,
} from "@/lib/troco-do-balcao";
import type { SituacaoDoCaixa } from "@/types/financeiro";
import {
  AlertTriangle,
  Banknote,
  Check,
  ChevronLeft,
  CreditCard,
  LockKeyhole,
  QrCode,
  ShoppingCart,
  Wallet,
  WifiOff,
} from "lucide-react";
import {
  type MouseEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { AvisoDeCaixaFechado } from "./AvisoDeCaixaFechado";
import "./pdv.css";

/** Toques em "Registrar venda" ignorados logo depois de a tela abrir. */
const TOQUE_DE_REGISTRAR_IGNORADO_MS = 600;

const AVISO_DE_RECUPERACAO_DO_RECIBO =
  "Se a venda já foi registrada e não foi anulada, reenviar o mesmo cupom sem limpar a tela pode recuperar o recibo.";

export interface PropsDoFechamentoDaVenda {
  readonly estado: EstadoDaVenda;
  readonly despachar: (acao: AcaoDaVenda) => void;
  readonly aoRegistrarVenda: () => Promise<void>;
  /** `useVendaPresencial().limparCupom` — gira a chave de idempotência E
   * apaga o rascunho. É o botão "Começar uma venda nova" abaixo (achado
   * "ANTES DE CRESCER" da revisão): quando `podeTentarDeNovo` é `false`
   * (chave já queimada em 23505, ou 42501), reenviar a MESMA chave só repete
   * a mesma recusa — a única saída é uma venda nova, com chave nova. */
  readonly limparCupom: () => void;
  /** Lê AGORA se o caixa está aberto (aviso de caixa fechado no Dinheiro).
   * Sem ela, não há aviso. Injetada pela VIEW: esta seção não chama Supabase. */
  readonly consultarCaixa?: () => Promise<SituacaoDoCaixa>;
  /** O botão "Abrir caixa" do aviso. */
  readonly aoAbrirCaixa?: () => void;
}

function reais(valor: number): string {
  return valor.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

const FORMAS_DE_PAGAMENTO: readonly {
  readonly valor: FormaDePagamentoDoBalcao;
  readonly rotulo: string;
  readonly Icone: typeof Banknote;
}[] = [
  { valor: "cash", rotulo: "Dinheiro", Icone: Banknote },
  { valor: "pix", rotulo: "PIX na hora", Icone: QrCode },
  { valor: "card", rotulo: "Cartão na maquininha", Icone: CreditCard },
];

// Só as formas em que o dinheiro NÃO passa pela mão da loja precisam da
// conferência: o dinheiro vivo se confere ao contar a nota.
const FORMAS_QUE_PEDEM_CONFERENCIA: readonly FormaDePagamentoDoBalcao[] = [
  "pix",
  "card",
];

const ROTULO_DA_CONFERENCIA = "Conferi o pagamento no app do banco";

const validarDesconto = (valor: string): string | null =>
  Number.isFinite(Number(valor)) ? null : "Valor inválido. Ex.: 10,50";

export function FechamentoDaVenda({
  estado,
  despachar,
  aoRegistrarVenda,
  limparCupom,
  consultarCaixa,
  aoAbrirCaixa,
}: PropsDoFechamentoDaVenda): ReactElement {
  // ⚠️ ARMADILHA DE NOME medida na tarefa: `useOnlineStatus` devolve `true`
  // quando está OFFLINE (`return isOffline`) — a variável se chama
  // `isOffline`, nunca "isOnline", para não ler o `if` ao contrário.
  const isOffline = useOnlineStatus();

  const descontoInicial = estado.desconto > 0 ? estado.desconto.toFixed(2) : "";
  const [descontoStr, setDescontoStr] = useState(descontoInicial);
  const [motivoStr, setMotivoStr] = useState(estado.motivoDoDesconto);
  // Refs sincronizadas com os últimos valores entregues por `onFlush`: quando
  // desconto e motivo entregam no mesmo ciclo (antes do próximo render), um
  // flush nunca lê o valor velho da closure e sobrescreve o outro campo.
  const descontoStrRef = useRef(descontoInicial);
  const motivoStrRef = useRef(estado.motivoDoDesconto);

  // Rascunhos bufferizados dos campos de desconto/motivo: mesmo com `delay={0}`
  // o `LocalBufferedInput` agenda `setTimeout(..., 0)` — travar o botão e a
  // guarda síncrona enquanto houver campo pendente impede enviar a venda com o
  // valor anterior antes de o desconto entrar no estado (ex.: iOS sem `blur`).
  const camposPendentesRef = useRef(new Set<string>());
  const [temRascunhoPendente, setTemRascunhoPendente] = useState(false);
  const informarRascunho = useCallback((campo: string, pendente: boolean) => {
    const campos = camposPendentesRef.current;
    const havia = campos.size > 0;
    if (pendente) campos.add(campo);
    else campos.delete(campo);
    const agora = campos.size > 0;
    if (havia !== agora) setTemRascunhoPendente(agora);
  }, []);

  // A última falha do envio mora no estado da máquina (`estado.falhaDoEnvio`)
  // para sobreviver a "Voltar à venda" e voltar ao fechamento (T38-01).
  const falhaDoEnvio = estado.falhaDoEnvio;

  const subtotal = subtotalDaVenda(estado.itens);
  const total = totalDaVenda(estado);
  const validacao = vendaPodeSerRegistrada(estado);

  // A conferência vale para UMA forma e UM total (o que foi conferido no app
  // foi aquele valor, por aquela forma). Guarda o par, e só conta como
  // marcada enquanto os dois ainda forem os da hora da marcação — assim
  // nunca existe um render em que a marca velha destrava o botão. O efeito
  // abaixo apaga o par ao mudar, para que VOLTAR à forma (ou ao total)
  // anterior não ressuscite a marca.
  const [conferido, setConferido] = useState<{
    readonly pagamento: FormaDePagamentoDoBalcao;
    readonly total: number;
  } | null>(null);
  useEffect(() => {
    setConferido(null);
  }, [estado.pagamento, total]);
  // Venda que fecha em R$ 0,00 (desconto integral) não tem pagamento a
  // conferir: nada vai entrar no banco nem na maquininha. Em centavos, como a
  // régua do resto da tela: R$ 0,004 é zero, R$ 0,01 não.
  const temValorAPagar = Math.round(total * 100) > 0;
  const pedeConferencia =
    estado.pagamento !== null &&
    FORMAS_QUE_PEDEM_CONFERENCIA.includes(estado.pagamento) &&
    temValorAPagar;
  const conferiu =
    conferido !== null &&
    conferido.pagamento === estado.pagamento &&
    conferido.total === total;
  // Com uma falha que NÃO convida a tentar de novo (23505: chave já
  // queimada; 42501: sem permissão), reenviar o MESMO clique só repete a
  // mesma recusa — o botão fica desabilitado e a saída passa a ser corrigir
  // na venda, "Começar uma venda nova" (chave nova) ou entrar de novo na conta.
  const podeTentarDeNovo = falhaDoEnvio?.podeTentarDeNovo ?? true;
  const corrigirNaVenda =
    !podeTentarDeNovo && Boolean(estado.erro?.includes("Volte à venda"));
  const faltaConferir = pedeConferencia && !conferiu;

  // TROCO NA TELA (decisão do sócio, 12/11/2026): com Dinheiro, a lojista pode
  // digitar quanto a cliente deu e ver o troco. É só conta na tela: o texto
  // fica em estado local, NADA daqui vai ao rascunho nem ao servidor, e o
  // botão Registrar não olha para ele. O troco NÃO é guardado: sai do total
  // vivo a cada render, então mexer no desconto o refaz sozinho.
  const [recebidoTexto, setRecebidoTexto] = useState("");
  // Tocar num valor sugerido troca o texto por fora do campo; o campo só relê
  // a prop quando não está em foco, então a versão na `key` o refaz do zero.
  const [versaoDoCampoRecebido, setVersaoDoCampoRecebido] = useState(0);
  const totalEmCentavos = Math.round(total * 100);
  const mostraTroco = estado.pagamento === "cash" && temValorAPagar;
  const troco = calcularTroco(
    totalEmCentavos,
    centavosDoTextoEmReais(recebidoTexto),
  );
  const faltaReceber = mostraTroco && troco?.tipo === "faltam";

  // CAIXA FECHADO NO DINHEIRO (decisão do sócio, 27/11/2026): a consulta roda
  // a cada escolha de Dinheiro, nunca só na montagem — outro aparelho pode ter
  // aberto o caixa nesse meio-tempo. Só `fechado` acende o aviso: `aberto`,
  // `nunca_aberto` (loja que não usa caixa) e falha ficam calados, porque o
  // aviso não bloqueia nada e um aviso falso é pior que nenhum. Resposta de uma
  // escolha antiga (trocou para Pix antes de chegar) é descartada.
  const [caixaFechado, setCaixaFechado] = useState(false);
  const [conferindoCaixa, setConferindoCaixa] = useState(false);
  const [caixaFechouAoRegistrar, setCaixaFechouAoRegistrar] = useState(false);
  const geracaoDaConsultaCaixaRef = useRef(0);
  const avisoDoCaixaRef = useRef<HTMLDivElement>(null);
  const montadoRef = useRef(true);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (estado.pagamento !== "cash" || !consultarCaixa) return;
    let valendo = true;
    const rodada = ++geracaoDaConsultaCaixaRef.current;
    consultarCaixa().then(
      (situacao) => {
        if (valendo && rodada === geracaoDaConsultaCaixaRef.current) {
          setCaixaFechado(situacao === "fechado");
        }
      },
      () => {},
    );
    return () => {
      valendo = false;
      geracaoDaConsultaCaixaRef.current += 1;
      setCaixaFechado(false);
      setCaixaFechouAoRegistrar(false);
    };
  }, [estado.pagamento, consultarCaixa]);
  const mostraCaixaFechado =
    caixaFechado && estado.pagamento === "cash" && aoAbrirCaixa !== undefined;
  useEffect(() => {
    if (caixaFechouAoRegistrar && mostraCaixaFechado) {
      avisoDoCaixaRef.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [caixaFechouAoRegistrar, mostraCaixaFechado]);
  const ocupado = estado.enviando || conferindoCaixa;
  // "10,555" ou "10,5," chegam do campo como "NaN": o desconto cai para zero
  // e o texto segue na tela como se valesse. Não registra até corrigir.
  const descontoIlegivel = !Number.isFinite(Number(descontoStr));
  const desabilitado =
    descontoIlegivel ||
    !validacao.ok ||
    ocupado ||
    isOffline ||
    !podeTentarDeNovo ||
    faltaConferir ||
    temRascunhoPendente;

  function atualizarDesconto(descontoTexto: string, motivo: string): void {
    const valor = descontoTexto.trim() === "" ? 0 : Number(descontoTexto);
    despachar({
      tipo: "desconto_alterado",
      valor: Number.isFinite(valor) ? valor : 0,
      motivo,
    });
  }

  // "Começar uma venda nova" só aparece depois de uma falha que repetir não
  // resolve, e `limparCupom` apaga itens, cliente, pagamento, desconto e o
  // rascunho salvo, sem desfazer. Um toque acidental perdia a venda inteira:
  // pergunta antes, dizendo o que se perde. Voltar é o padrão.
  const { confirmar, dialogo } = useConfirmarAcao({ antesDaGuarda: true });
  async function aoClicarComecarVendaNova(): Promise<void> {
    const confirmado = await confirmar({
      titulo: "Apagar a venda em andamento?",
      texto: `Isso apaga a venda em andamento: ${estado.itens.length} ${estado.itens.length === 1 ? "item" : "itens"}, R$ ${reais(total)}.${estado.talvezGravada ? ` Ela pode já ter sido registrada. ${ORIENTACAO_PARA_CONFERIR_VENDA_NO_BALCAO}` : ""} Apagar e começar outra?`,
      verbo: "Apagar e começar outra",
      voltar: "Cancelar",
    });
    if (confirmado) limparCupom();
  }

  // Trava síncrona contra duplo toque no mesmo tick (antes de o React
  // re-renderizar `estado.enviando = true` e desabilitar o botão). Só liga
  // depois de `if (desabilitado)` para nenhum early return de validação deixar
  // a ref presa.
  const registrandoRef = useRef(false);

  // "Registrar venda" nasce no lugar do "Fechar venda": o segundo toque de um
  // toque duplo caía nele e, com Dinheiro já escolhido, gravava a venda sem
  // conferência. Só vale para toque/clique de ponteiro (`detail` de 1 para
  // cima); Enter e Espaço chegam com 0.
  const abertaEmRef = useRef(0);
  useLayoutEffect(() => {
    abertaEmRef.current = performance.now();
  }, []);

  async function aoClicarRegistrar(
    evento?: MouseEvent<HTMLButtonElement>,
  ): Promise<void> {
    if (
      ((evento?.detail ?? 0) > 0 &&
        performance.now() - abertaEmRef.current <
          TOQUE_DE_REGISTRAR_IGNORADO_MS) ||
      desabilitado ||
      camposPendentesRef.current.size > 0 ||
      registrandoRef.current
    ) {
      return;
    }
    registrandoRef.current = true;
    try {
      if (
        estado.pagamento === "cash" &&
        consultarCaixa &&
        aoAbrirCaixa !== undefined &&
        !caixaFechado
      ) {
        const rodada = ++geracaoDaConsultaCaixaRef.current;
        setConferindoCaixa(true);
        let situacao: SituacaoDoCaixa | null = null;
        try {
          situacao = await consultarCaixa();
        } catch {
          // Sem internet ou falha na consulta: mantém o comportamento atual
          // e não trava o registro da venda.
        } finally {
          if (montadoRef.current) setConferindoCaixa(false);
        }
        if (
          !montadoRef.current ||
          rodada !== geracaoDaConsultaCaixaRef.current
        ) {
          return;
        }
        if (situacao === "fechado") {
          setCaixaFechado(true);
          setCaixaFechouAoRegistrar(true);
          return;
        }
      }
      setCaixaFechouAoRegistrar(false);
      // Depois de um `await` o React juntaria "enviando" com o recibo: o aviso
      // de sair da tela tem de valer antes de o pedido sair.
      flushSync(() => despachar({ tipo: "envio_iniciado" }));
      await aoRegistrarVenda();
    } catch (erro) {
      // Rede caindo, 22023/23505/42501/PGRST202 do servidor — D3 é
      // explícita: RECUSAR, nunca enfileirar. O cupom (e o rascunho) ficam
      // intactos: só o `enviando`/`erro` mudam. `mensagemDaFalhaDaVenda`
      // (C3.4) é o ÚNICO lugar que traduz `erro` para português — nunca
      // `erro.message` cru aqui, que vazaria `DOMException`/stack na tela.
      //
      // A DÚVIDA de uma resposta perdida antes (`estado.talvezGravada`) não cai
      // por falha passageira: `efeito` diz à máquina o que esta falha prova.
      const falha = mensagemDaFalhaDaVenda(erro, estado.talvezGravada);
      despachar({
        tipo: "envio_falhou",
        mensagem: falha.mensagem,
        efeito: efeitoDaFalhaNaDuvida(erro),
        podeTentarDeNovo: falha.podeTentarDeNovo,
        precisaEntrarDeNovo: falha.precisaEntrarDeNovo,
      });
    } finally {
      registrandoRef.current = false;
    }
  }

  // Falha de rede ou prazo estourado (erro sem código): a resposta pode ter
  // se perdido DEPOIS de o banco gravar. A mesma chave de idempotência faz a
  // nova tentativa devolver o recibo da venda que já entrou, então a frase
  // não pode afirmar que ela não foi registrada. A dúvida é pegajosa: uma falha
  // passageira DEPOIS da resposta perdida não a apaga (`estado.talvezGravada`).
  const talvezTenhaEntrado =
    estado.talvezGravada || estado.erro === MENSAGEM_DE_REDE_DA_VENDA;

  const corpoRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A falha nasce no início do corpo; não role a página nem a barra de ações.
    if (estado.erro && corpoRef.current) corpoRef.current.scrollTop = 0;
  }, [estado.erro]);

  return (
    <RascunhosBufferizados.Provider value={informarRascunho}>
      <section
        className="pdv-layer pdv-checkout"
        aria-label="Cobrança da venda"
      >
        <div
          ref={corpoRef}
          className="pdv-checkout-body xl:!grid xl:!grid-cols-2 xl:content-start xl:items-start xl:!gap-6 xl:[&>*]:col-span-2 xl:[&>*]:min-w-0 xl:[&>.pdv-discount]:col-span-1 xl:[&>.pdv-discount]:!grid-cols-1 xl:[&>.pdv-payments]:col-span-1"
        >
          {estado.erro && (
            <div role="alert" className="pdv-notice">
              <p className="pdv-heading">
                <AlertTriangle
                  aria-hidden="true"
                  className="pdv-icon pdv-red"
                />
                {talvezTenhaEntrado
                  ? "Não sabemos se a venda foi registrada"
                  : "Não foi possível registrar a venda"}
              </p>
              <p className="pdv-muted">
                {estado.erro}
                {talvezTenhaEntrado && ` ${AVISO_DE_RECUPERACAO_DO_RECIBO}`}
                {falhaDoEnvio?.precisaEntrarDeNovo &&
                  " Saia e entre de novo na conta."}
              </p>
            </div>
          )}
          {falhaDoEnvio && !falhaDoEnvio.podeTentarDeNovo && (
            <div className="pdv-stack">
              {corrigirNaVenda && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    despachar({ tipo: "etapa_pedida", etapa: "cupom" })
                  }
                  className="pdv-secondary"
                >
                  <ChevronLeft aria-hidden="true" className="pdv-blue size-5" />
                  Voltar à venda para corrigir
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                onClick={aoClicarComecarVendaNova}
                className="pdv-secondary"
              >
                <ShoppingCart
                  aria-hidden="true"
                  className="pdv-purple size-5"
                />
                Começar uma venda nova
              </Button>
            </div>
          )}
          {dialogo}
          {isOffline && (
            <div role="alert" className="pdv-notice">
              <p className="pdv-heading">
                <WifiOff aria-hidden="true" className="pdv-icon pdv-red" />
                Sem internet
              </p>
              <p className="pdv-muted">
                Sem internet agora. Mantenha esta tela aberta e registre a venda
                quando a conexão voltar. Se você já tinha tocado em Registrar, a
                venda pode ter entrado. {AVISO_DE_RECUPERACAO_DO_RECIBO}
              </p>
            </div>
          )}

          <div className="pdv-layer-heading">
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="outline"
                className="pdv-secondary size-11 shrink-0"
                aria-label="Voltar à venda"
                onClick={() =>
                  despachar({ tipo: "etapa_pedida", etapa: "cupom" })
                }
              >
                <ChevronLeft aria-hidden="true" className="pdv-blue size-5" />
                <span className="sr-only">Voltar à venda</span>
              </Button>
              <div>
                <h2>Fechar venda</h2>
                <p className="pdv-muted">Cobrança</p>
              </div>
            </div>
          </div>

          <section
            className="pdv-cupom pdv-stack"
            aria-label="Itens da venda"
            data-resumo="true"
          >
            <div className="pdv-heading">
              <ShoppingCart aria-hidden="true" className="size-5" />
              <h3 className="flex-1">Venda atual</h3>
              <span className="pdv-muted">
                {estado.itens.length}{" "}
                {estado.itens.length === 1 ? "item" : "itens"}
              </span>
              <strong className="text-sm">R$ {reais(subtotal)}</strong>
            </div>
            <p className="pdv-summary-names">
              <span>
                {estado.itens
                  .slice(0, 2)
                  .map((item) => item.nome)
                  .join(", ")}
              </span>
              {estado.itens.length > 2 && (
                <span
                  role="img"
                  aria-label={`Mais ${estado.itens.length - 2} ${estado.itens.length === 3 ? "produto" : "produtos"} na venda`}
                >
                  +{estado.itens.length - 2}
                </span>
              )}
            </p>
            {estado.cliente.tipo !== "sem_cliente" && (
              <p className="pdv-muted">Cliente: {estado.cliente.nome}</p>
            )}
          </section>

          <div className="pdv-discount">
            <div className="pdv-card">
              <label htmlFor="desconto-da-venda" className="pdv-muted">
                Desconto (R$)
              </label>
              <LocalBufferedInput
                id="desconto-da-venda"
                disabled={ocupado}
                value={descontoStr}
                mask="currency"
                decimalNaDigitacao
                validate={validarDesconto}
                delay={0}
                placeholder="0,00"
                onFlush={(valor) => {
                  descontoStrRef.current = valor;
                  setDescontoStr(valor);
                  atualizarDesconto(valor, motivoStrRef.current);
                }}
                className="pdv-field"
              />
              <p className="pdv-muted mt-2">Até R$ {reais(subtotal)}</p>
            </div>
            {estado.desconto > 0 && (
              <div className="pdv-card">
                <label htmlFor="motivo-do-desconto" className="pdv-muted">
                  Motivo
                  <span className="pdv-detail"> do desconto (obrigatório)</span>
                </label>
                <LocalBufferedInput
                  id="motivo-do-desconto"
                  maxLength={2000}
                  disabled={ocupado}
                  value={motivoStr}
                  delay={0}
                  onFlush={(valor) => {
                    motivoStrRef.current = valor;
                    setMotivoStr(valor);
                    atualizarDesconto(descontoStrRef.current, valor);
                  }}
                  placeholder="Ex.: cliente fidelidade, mostruário"
                  className="pdv-field"
                />
                <p className="pdv-muted mt-2 flex items-center gap-1">
                  <LockKeyhole aria-hidden="true" className="pdv-pink size-4" />
                  Privado · {motivoStr.length}/2.000
                </p>
              </div>
            )}
          </div>

          <div className="pdv-stack pdv-payments">
            <h3 className="pdv-heading">
              <Wallet aria-hidden="true" className="pdv-icon pdv-teal" />
              Forma de pagamento
            </h3>
            <div className="pdv-payment-grid">
              {FORMAS_DE_PAGAMENTO.map(({ valor, rotulo, Icone }) => (
                <button
                  key={valor}
                  type="button"
                  disabled={ocupado}
                  aria-pressed={estado.pagamento === valor}
                  onClick={() =>
                    despachar({ tipo: "pagamento_escolhido", pagamento: valor })
                  }
                  className="pdv-payment"
                >
                  <Icone aria-hidden="true" className="pdv-icon" />
                  <span>
                    <strong>{rotulo}</strong>
                    <small className="pdv-muted">
                      {valor === "cash"
                        ? "Recebido na mão"
                        : valor === "pix"
                          ? "Cliente paga pelo celular"
                          : "Passe na maquininha"}
                    </small>
                  </span>
                  <span className="pdv-payment-radio" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>

          {mostraCaixaFechado && (
            <div ref={avisoDoCaixaRef}>
              <AvisoDeCaixaFechado
                aoAbrirCaixa={aoAbrirCaixa}
                desabilitado={ocupado}
              />
            </div>
          )}

          {mostraTroco && (
            <div className="pdv-card pdv-change">
              <div className="pdv-change-row">
                <label htmlFor="dinheiro-recebido" className="pdv-muted">
                  Quanto a cliente deu?
                </label>
                <RascunhosBufferizados.Provider value={null}>
                  <LocalBufferedInput
                    key={versaoDoCampoRecebido}
                    id="dinheiro-recebido"
                    disabled={ocupado}
                    value={recebidoTexto}
                    mask="currency"
                    decimalNaDigitacao
                    zeroVazio
                    delay={0}
                    placeholder="0,00"
                    aria-describedby="troco-da-venda"
                    onFlush={setRecebidoTexto}
                    className="pdv-field"
                  />
                </RascunhosBufferizados.Provider>
              </div>
              <div className="pdv-change-notes">
                {sugerirNotas(totalEmCentavos).map((centavos) => {
                  const nota = (centavos / 100).toLocaleString("pt-BR");
                  return (
                    <Button
                      key={centavos}
                      type="button"
                      variant="outline"
                      disabled={ocupado}
                      aria-label={`A cliente deu R$ ${nota}`}
                      onClick={() => {
                        setRecebidoTexto((centavos / 100).toFixed(2));
                        setVersaoDoCampoRecebido((v) => v + 1);
                      }}
                      className="pdv-secondary"
                    >
                      R$ {nota}
                    </Button>
                  );
                })}
              </div>
              <p
                id="troco-da-venda"
                role="status"
                aria-live="polite"
                className={`pdv-change-result${troco?.tipo === "faltam" ? " pdv-red" : ""}`}
              >
                {troco &&
                  `${troco.tipo === "faltam" ? "Faltam" : "Troco:"} R$ ${reais(troco.centavos / 100)}`}
              </p>
            </div>
          )}

          {pedeConferencia && estado.pagamento !== null && (
            <div className="pdv-stack pdv-conference">
              <div className="pdv-check">
                <input
                  id="conferi-o-pagamento"
                  type="checkbox"
                  disabled={ocupado}
                  checked={conferiu}
                  aria-describedby="conferi-o-pagamento-ajuda"
                  onChange={(e) =>
                    setConferido(
                      e.target.checked && estado.pagamento !== null
                        ? { pagamento: estado.pagamento, total }
                        : null,
                    )
                  }
                />
                <div className="pdv-conference-copy">
                  <label htmlFor="conferi-o-pagamento">
                    {ROTULO_DA_CONFERENCIA}
                  </label>
                  <p id="conferi-o-pagamento-ajuda" className="pdv-muted">
                    <span className="pdv-detail">
                      {estado.pagamento === "pix"
                        ? "Abra o app do banco e veja o PIX de R$ "
                        : "Abra o app do banco ou da maquininha e veja o pagamento de R$ "}
                      {reais(total)} entrar antes de registrar.
                    </span>
                    <span className="pdv-compact-help" aria-hidden="true">
                      Veja R$ {reais(total)} entrar antes de registrar.
                    </span>
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
        <AcaoDaBarra aria-label="Registrar a venda" fixaEmTelaBaixa>
          <div className="pdv-footer">
            <div className="pdv-checkout-status" role="status">
              {!isOffline && !validacao.ok && (
                <p className="pdv-muted flex items-center gap-2">
                  <AlertTriangle
                    aria-hidden="true"
                    className="pdv-orange size-4 shrink-0"
                  />
                  {validacao.motivo}
                </p>
              )}
              {!isOffline && validacao.ok && faltaConferir && (
                <p className="pdv-muted flex items-center gap-2">
                  <AlertTriangle
                    aria-hidden="true"
                    className="pdv-orange size-4 shrink-0"
                  />
                  <span className="pdv-detail">
                    Marque &quot;{ROTULO_DA_CONFERENCIA}&quot; para registrar.
                  </span>
                  <span className="pdv-compact-help" aria-hidden="true">
                    Confira o pagamento antes de registrar.
                  </span>
                </p>
              )}
              {!isOffline &&
                validacao.ok &&
                !faltaConferir &&
                !ocupado &&
                !podeTentarDeNovo && (
                  <p className="pdv-muted flex items-center gap-2">
                    <AlertTriangle
                      aria-hidden="true"
                      className="pdv-orange size-4 shrink-0"
                    />
                    {falhaDoEnvio?.precisaEntrarDeNovo
                      ? "Saia e entre de novo na conta para registrar."
                      : corrigirNaVenda
                        ? "Volte à venda para corrigir o aviso acima."
                        : "Não dá para registrar esta tentativa de novo. Veja o aviso acima."}
                  </p>
                )}
              {!desabilitado && !faltaReceber && caixaFechouAoRegistrar && (
                <p className="pdv-muted flex items-center gap-2">
                  <AlertTriangle
                    aria-hidden="true"
                    className="pdv-orange size-4 shrink-0"
                  />
                  O caixa fechou em outro aparelho. Veja o aviso acima ou toque
                  em Registrar venda de novo para registrar mesmo assim.
                </p>
              )}
              {!desabilitado && !faltaReceber && !caixaFechouAoRegistrar && (
                <p className="pdv-green flex items-center gap-2">
                  <Check aria-hidden="true" className="size-4 shrink-0" />
                  {pedeConferencia
                    ? "Pagamento conferido. Tudo pronto para registrar."
                    : "Tudo pronto para registrar."}
                </p>
              )}
            </div>
            <div className="pdv-total pdv-muted pdv-checkout-breakdown">
              <span>Subtotal</span>
              <span>R$ {reais(subtotal)}</span>
            </div>
            {estado.desconto > 0 && (
              <div className="pdv-total pdv-muted pdv-checkout-breakdown">
                <span>Desconto</span>
                <span>- R$ {reais(estado.desconto)}</span>
              </div>
            )}
            <div className="pdv-total">
              <span className="pdv-muted">
                {estado.desconto > 0 ? "Total com desconto" : "Total"}
              </span>
              <strong>R$ {reais(total)}</strong>
            </div>
            <Button
              type="button"
              disabled={desabilitado}
              onClick={aoClicarRegistrar}
              className="pdv-primary pdv-sale-action bg-green-600 text-white"
            >
              {desabilitado ? (
                <LockKeyhole aria-hidden="true" className="size-5" />
              ) : (
                <Check aria-hidden="true" className="size-5" />
              )}
              {conferindoCaixa
                ? "Conferindo caixa…"
                : estado.enviando
                  ? "Registrando…"
                  : "Registrar venda"}
            </Button>
            {isOffline && (
              <p className="pdv-muted">
                Indisponível enquanto estiver sem internet.
              </p>
            )}
          </div>
        </AcaoDaBarra>
      </section>
    </RascunhosBufferizados.Provider>
  );
}
