// Seção "cupom" do caixa (tarefa C3.2, plano §5.3). É a camada DE BASE da
// tela — sempre visível enquanto a etapa não é "recibo" — e também é quem
// desenha a folha de "qual combinação?" (etapa "escolha_de_variacao"),
// porque a máquina de C3.1 trata a folha como um dado do CUPOM
// (`estado.escolhaDeVariacao`), não como uma seção separada.
//
// REGRA DE OURO (contexto da tarefa): este arquivo NÃO chama Supabase. Quem
// resolve um código de barras é a VIEW (`AdminPdvView`). A busca manual fica
// no painel de `BuscaDeProduto`; ambos usam as mesmas guardas da máquina
// (useVendaPresencial.ts).

import { AcaoDaBarra } from "@/components/layouts/AcaoDaBarra";
import { Button } from "@/components/ui/button";
import { ImagemComFallback } from "@/components/ui/custom/ImagemComFallback";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import type {
  AcaoDaVenda,
  EstadoDaVenda,
  ItemDoCupom,
} from "@/hooks/useVendaPresencial";
import { useVoltarFechaAFolha } from "@/hooks/useVoltarFechaAFolha";
import { guardarCodigoParaCadastro } from "@/lib/codigo-para-cadastro";
import {
  MENSAGEM_DE_REDE_DA_VENDA,
  ORIENTACAO_PARA_CONFERIR_VENDA_NO_BALCAO,
} from "@/lib/erro-da-venda-presencial";
import {
  type FeedbackDoLeitor,
  criarFeedbackDoLeitor,
} from "@/lib/feedback-do-leitor";
import { pluralizar } from "@/lib/pluralizar";
import type { View } from "@/types";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  LockKeyhole,
  Minus,
  PackagePlus,
  PackageX,
  Plus,
  ShoppingCart,
  Trash2,
  UserRound,
  XCircle,
} from "lucide-react";
import {
  type PointerEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from "react";
import "./pdv.css";

const AVISO_DE_RECUPERACAO_DO_RECIBO =
  "Se a venda já foi registrada e não foi anulada, reenviar o mesmo cupom sem limpar a tela pode recuperar o recibo.";

export interface PropsDoCupomDaVenda {
  readonly estado: EstadoDaVenda;
  readonly despachar: (acao: AcaoDaVenda) => void;
  readonly subtotal: number;
  readonly onNavigate: (view: View) => void;
  /** `useVendaPresencial().limparCupom`: volta o caixa ao zero (itens,
   * desconto, cliente, forma de pagamento e rascunho). Ausente = sem o botão
   * "Limpar a tela da venda" (testes que montam só a lista). */
  readonly limparCupom?: () => void;
  /** Há consulta de código de barras no ar (a view conta). A resposta de um
   * bipe só entra enquanto a etapa é "cupom": sair daqui (Fechar venda ou
   * Cliente) antes dela chegar descartaria a peça que o leitor já apitou. */
  readonly consultandoCodigo?: boolean;
  /** Injeção de teste — padrão `criarFeedbackDoLeitor()`. `null` desliga
   * bip/vibração (mesmo padrão de `useLeitorDeCodigo`, opções). */
  readonly feedback?: FeedbackDoLeitor | null;
  /** Injeção de teste do relógio — padrão `Date.now`. */
  readonly agora?: () => number;
  /** Abre a busca antes de devolver o foco ao sair de uma camada com Esc. */
  readonly aoRetomarBusca?: () => void;
}

function ehPonteiroGrosso(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}

/** Cupom esvaziou pelo "Remover": no ponteiro fino (mouse/teclado), o foco vai
 * a quem põe produto na venda no modo aberto (busca, código digitado ou aba).
 * No toque/ponteiro grosso, evita focar campo de texto (que abriria o teclado
 * do celular sozinho) e ancora na aba ativa ou na própria seção do cupom para
 * não deixar o foco cair em `<body>`. */
function focarEntradaDeProduto(
  evitarCampoDeTexto: boolean,
  fallback: HTMLElement | null,
): void {
  if (!evitarCampoDeTexto) {
    for (const id of ["busca-manual-de-produto", "codigo-de-barras-manual"]) {
      const campo = document.getElementById(id);
      if (campo && !campo.closest("[hidden]")) {
        campo.focus();
        return;
      }
    }
  }
  const abaAtiva = document.querySelector<HTMLElement>(
    '[role="tab"][aria-selected="true"]',
  );
  if (abaAtiva) {
    abaAtiva.focus({ preventScroll: true });
    return;
  }
  fallback?.focus({ preventScroll: true });
}

/** Rola SOMENTE a lista de itens (`<ul>`) até o item recém-adicionado ficar
 * inteiro à vista — sem `scrollIntoView` (que rola a página/ancestrais) e sem
 * roubar o foco. */
function rolarListaAteDestacado(lista: HTMLUListElement): void {
  const alvo = lista.querySelector<HTMLElement>('[data-destacado="true"]');
  if (!alvo) return;
  const alturaVisivel = lista.clientHeight;
  if (alturaVisivel <= 0) return;

  const retLista = lista.getBoundingClientRect();
  const retAlvo = alvo.getBoundingClientRect();
  const usaRetangulo = retLista.height > 0 && retAlvo.height > 0;
  const topo = usaRetangulo
    ? retAlvo.top - retLista.top - lista.clientTop + lista.scrollTop
    : alvo.offsetTop;
  const alturaAlvo = usaRetangulo ? retAlvo.height : alvo.offsetHeight;
  if (alturaAlvo <= 0) return;

  const fundo = topo + alturaAlvo;
  const visivelInicio = lista.scrollTop;
  const visivelFim = visivelInicio + alturaVisivel;

  if (topo < visivelInicio) {
    lista.scrollTop = Math.max(0, topo);
  } else if (fundo > visivelFim) {
    lista.scrollTop = Math.max(0, Math.min(topo, fundo - alturaVisivel));
  }
}

function reais(valor: number): string {
  return valor.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function CupomDaVenda({
  estado,
  despachar,
  subtotal,
  onNavigate,
  limparCupom,
  consultandoCodigo = false,
  feedback: feedbackProp,
  agora = () => Date.now(),
  aoRetomarBusca,
}: PropsDoCupomDaVenda): ReactElement {
  // O AudioContext NASCE PREGUIÇOSO dentro de `criarFeedbackDoLeitor` — não
  // tem custo criar a instância aqui mesmo sem gesto do usuário ainda.
  // Injeção de teste no molde de `useLeitorDeCodigo`: `feedback === null`
  // desliga de propósito; `undefined` cai no padrão de verdade.
  const [feedback] = useState<FeedbackDoLeitor | null>(() =>
    feedbackProp === null ? null : (feedbackProp ?? criarFeedbackDoLeitor()),
  );
  useEffect(() => {
    return () => {
      feedback?.encerrar();
    };
  }, [feedback]);

  // O leitor (C2) não conhece produto, preço nem estoque — os TRÊS avisos
  // que ele não sabe dar ("não cadastrado", "inativo", "esgotado") são desta
  // tela (divergências da tarefa). `estado.aviso` é um objeto NOVO a cada
  // vez que o reducer acende um aviso (mesmo tipo repetido inclui), então a
  // lista de dependências `[estado.aviso]` dispara de novo mesmo para dois
  // avisos iguais em seguida.
  useEffect(() => {
    if (!estado.aviso) return;
    if (
      estado.aviso.tipo === "nao_cadastrado" ||
      estado.aviso.tipo === "inativo" ||
      estado.aviso.tipo === "esgotado"
    ) {
      feedback?.recusar();
    }
  }, [estado.aviso, feedback]);

  const escolha = estado.escolhaDeVariacao;
  const cancelarVariacaoRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (escolha) cancelarVariacaoRef.current?.focus();
  }, [escolha]);
  // O número do aviso "não cadastrado", para o toque em "Cadastrar produto"
  // levá-lo ao cadastro (o TS não mantém o estreitamento de `estado.aviso`
  // dentro do onClick).
  const codigoNaoCadastrado =
    estado.aviso?.tipo === "nao_cadastrado" ? estado.aviso.codigo : "";

  // "Limpar a tela da venda": só há o que limpar quando o cupom guarda ALGUMA coisa
  // da venda (item, desconto, cliente ou forma de pagamento — os dois últimos
  // sobreviviam à desistência e iam para a venda seguinte).
  const temVendaParaCancelar =
    estado.itens.length > 0 ||
    estado.desconto > 0 ||
    estado.cliente.tipo !== "sem_cliente" ||
    estado.pagamento !== null;
  const [confirmandoCancelamento, setConfirmandoCancelamento] = useState(false);
  // O cupom esvaziou por outro caminho (tirou o último item, por exemplo)
  // com a pergunta aberta: ela some junto — senão voltaria sozinha na venda
  // seguinte, perguntando por uma venda que não existe mais.
  // O mesmo vale se a venda começa a ser GRAVADA com a pergunta aberta
  // (foi a "Fechar venda" e "Registrar venda"): o "Sim" zeraria a tela com a
  // venda no ar.
  if (confirmandoCancelamento && (!temVendaParaCancelar || estado.enviando)) {
    setConfirmandoCancelamento(false);
  }
  // O foco cai no "Voltar": o gesto automático de quem toca duas vezes por
  // reflexo não pode apagar a venda — a ação padrão é a segura.
  const voltarDoCancelamentoRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmandoCancelamento) voltarDoCancelamentoRef.current?.focus();
  }, [confirmandoCancelamento]);

  const devolverFocoDaBuscaRef = useRef(false);
  useEffect(() => {
    if (!devolverFocoDaBuscaRef.current) return;
    devolverFocoDaBuscaRef.current = false;
    if (aoRetomarBusca) aoRetomarBusca();
    else document.getElementById("busca-manual-de-produto")?.focus();
  }, [escolha, confirmandoCancelamento, aoRetomarBusca]);

  const perguntaLimparAberta =
    Boolean(limparCupom) &&
    temVendaParaCancelar &&
    confirmandoCancelamento &&
    !estado.enviando;
  useVoltarFechaAFolha(
    perguntaLimparAberta,
    () => {
      if (estado.etapa === "cupom") devolverFocoDaBuscaRef.current = true;
      setConfirmandoCancelamento(false);
    },
    true,
  );

  // Leitor de tela: o +/− só mudava um número na linha, sem fala, e o
  // "Remover" (quantidade 1) sumia levando o foco junto. O toque guarda o que
  // mudou; quando o cupom novo chega, a região falada (fixa, no fim da seção
  // "Itens da venda") diz o resultado e, se o item saiu, o foco vai ao item
  // seguinte (ou ao de cima, ou à entrada de produto quando o cupom esvazia).
  // Compara com a quantidade de ANTES: toque recusado não fala nada.
  // `vez` conta as falas e é a `key` do nó falado: frase igual à anterior
  // (2 → 3 pelo bipe → 2 pelo "−") não mudaria o DOM e o leitor calaria;
  // trocar o nó DENTRO da região viva, que fica fixa, é anunciado de novo.
  const [anuncio, setAnuncio] = useState({ texto: "", vez: 0 });
  function anunciar(texto: string) {
    setAnuncio((atual) => ({ texto, vez: atual.vez + 1 }));
  }
  const cupomRef = useRef<HTMLElement>(null);
  const listaRef = useRef<HTMLUListElement>(null);
  const ultimoPonteiroToqueRef = useRef(false);
  const ultimaEntradaRoladaRef = useRef<EstadoDaVenda["ultimaEntrada"]>(null);
  useEffect(() => {
    if (estado.etapa !== "cupom") return;
    if (!estado.ultimaEntrada) {
      ultimaEntradaRoladaRef.current = null;
      return;
    }
    if (ultimaEntradaRoladaRef.current === estado.ultimaEntrada) return;
    ultimaEntradaRoladaRef.current = estado.ultimaEntrada;
    const lista = listaRef.current;
    if (lista) rolarListaAteDestacado(lista);
  }, [estado.etapa, estado.ultimaEntrada]);

  const mudancaDeQuantidadeRef = useRef<{
    readonly chave: string;
    readonly nome: string;
    readonly quantidadeAntes: number;
    readonly posicao: number;
    readonly evitarCampoDeTexto: boolean;
  } | null>(null);
  useEffect(() => {
    const mudanca = mudancaDeQuantidadeRef.current;
    if (!mudanca) return;
    mudancaDeQuantidadeRef.current = null;
    const item = estado.itens.find((i) => i.chave === mudanca.chave);
    if (item) {
      if (item.quantidade === mudanca.quantidadeAntes) return;
      anunciar(
        `${item.nome}: ${pluralizar(item.quantidade, "unidade", "unidades")}, R$ ${reais(item.preco * item.quantidade)}`,
      );
      return;
    }
    anunciar(`${mudanca.nome} removido da venda`);
    const linhas = listaRef.current?.children;
    const vizinho =
      linhas && linhas.length > 0
        ? linhas.item(Math.min(mudanca.posicao, linhas.length - 1))
        : null;
    if (vizinho instanceof HTMLElement) vizinho.focus();
    else focarEntradaDeProduto(mudanca.evitarCampoDeTexto, cupomRef.current);
  }, [estado.itens]);

  function registrarPonteiro(evento: PointerEvent<HTMLButtonElement>): void {
    ultimoPonteiroToqueRef.current = evento.pointerType === "touch";
  }

  function limparPonteiroToque(): void {
    ultimoPonteiroToqueRef.current = false;
  }

  function mudarQuantidade(
    item: ItemDoCupom,
    posicao: number,
    acao: AcaoDaVenda,
  ) {
    const porToque = ultimoPonteiroToqueRef.current;
    ultimoPonteiroToqueRef.current = false;
    mudancaDeQuantidadeRef.current = {
      chave: item.chave,
      nome: item.nome,
      quantidadeAntes: item.quantidade,
      posicao,
      evitarCampoDeTexto: porToque || ehPonteiroGrosso(),
    };
    despachar(acao);
  }

  function aoTeclarNaCamada(evento: React.KeyboardEvent<HTMLElement>): void {
    if (evento.key !== "Escape") return;
    evento.stopPropagation();
    devolverFocoDaBuscaRef.current = true;
    if (confirmandoCancelamento) setConfirmandoCancelamento(false);
    else if (escolha) despachar({ tipo: "variacao_cancelada" });
  }

  // Só abaixo de 1280 px a lista ocupa a tela toda; no computador o resumo e
  // a barra de fechar continuam à vista.
  const telaDesktop = useMediaQuery("(min-width: 1280px)");
  const ocultarNaEtapaCliente = estado.etapa === "cliente" && !telaDesktop;
  const talvezTenhaEntrado =
    estado.talvezGravada || estado.erro === MENSAGEM_DE_REDE_DA_VENDA;

  return (
    <div className="pdv-flow" data-etapa={estado.etapa}>
      {limparCupom &&
        temVendaParaCancelar &&
        !confirmandoCancelamento &&
        !ocultarNaEtapaCliente && (
          <Button
            type="button"
            variant="outline"
            disabled={estado.enviando}
            className="pdv-secondary pdv-cancel"
            onClick={() => setConfirmandoCancelamento(true)}
          >
            <XCircle aria-hidden="true" className="pdv-red size-5" />
            Limpar<span className="sr-only"> a tela da venda</span>
          </Button>
        )}
      {escolha && (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc vem dos botões da camada, como em AnularVendaDoBalcao.
        <section
          className="pdv-variation-layer"
          aria-label="Escolher variação"
          onKeyDown={aoTeclarNaCamada}
        >
          <div className="pdv-variation-heading">
            <h3 className="pdv-heading">
              <PackagePlus aria-hidden="true" className="pdv-icon pdv-pink" />
              Escolher variação
            </h3>
            <Button
              type="button"
              variant="outline"
              className="pdv-secondary pdv-variation-cancel"
              ref={cancelarVariacaoRef}
              onClick={() => despachar({ tipo: "variacao_cancelada" })}
            >
              Cancelar
            </Button>
          </div>
          <div className="pdv-card pdv-stack pdv-variation-options">
            <p className="font-bold">
              Qual combinação de "{escolha.produtoNome}"?
            </p>
            {escolha.opcoes.map((opcao) => (
              <button
                key={opcao.variant_id}
                type="button"
                disabled={opcao.estoque <= 0}
                onClick={() =>
                  despachar({ tipo: "variacao_escolhida", opcao, em: agora() })
                }
                className="pdv-result"
              >
                <span>
                  <strong>
                    {opcao.nome} {opcao.valor}
                  </strong>
                  <span className="pdv-muted">
                    {opcao.estoque <= 0
                      ? "Esgotado"
                      : `R$ ${reais(opcao.preco)} · ${opcao.estoque} em estoque`}
                  </span>
                </span>
                <Plus aria-hidden="true" className="pdv-icon pdv-teal" />
              </button>
            ))}
          </div>
        </section>
      )}

      {estado.aviso?.tipo === "nao_cadastrado" && (
        <div role="alert" className="pdv-notice">
          <p className="pdv-heading">
            <AlertTriangle aria-hidden="true" className="pdv-icon pdv-orange" />
            Código não encontrado
          </p>
          <p className="pdv-muted">
            Código {estado.aviso.codigo} não está cadastrado. Confira o código
            ou cadastre o produto.
          </p>
          <p className="pdv-muted">
            O cadastro abre com esse código já preenchido — é só completar o
            resto.
          </p>
          <Button
            type="button"
            variant="outline"
            className="pdv-secondary"
            onClick={() => {
              // Quem abre o cadastro (produto novo) o põe no campo "Código de
              // barras" — ver `@/lib/codigo-para-cadastro`.
              guardarCodigoParaCadastro(codigoNaoCadastrado, agora());
              onNavigate("admin-product-form");
            }}
          >
            <PackagePlus aria-hidden="true" className="pdv-cyan size-5" />
            Cadastrar produto
          </Button>
          <Button
            type="button"
            variant="outline"
            className="pdv-secondary"
            onClick={() => despachar({ tipo: "aviso_limpo" })}
          >
            Fechar
          </Button>
        </div>
      )}
      {estado.aviso?.tipo === "inativo" && (
        <div role="alert" className="pdv-notice">
          <p className="pdv-heading">
            <AlertTriangle aria-hidden="true" className="pdv-icon pdv-muted" />
            Produto inativo
          </p>
          <p className="pdv-muted">
            "{estado.aviso.nome}" está inativo no catálogo. Não foi adicionado à
            venda.
          </p>
          <Button
            type="button"
            variant="outline"
            className="pdv-secondary"
            onClick={() => despachar({ tipo: "aviso_limpo" })}
          >
            Fechar
          </Button>
        </div>
      )}
      {estado.aviso?.tipo === "esgotado" && (
        <div role="alert" className="pdv-notice">
          <p className="pdv-heading">
            <PackageX aria-hidden="true" className="pdv-icon pdv-red" />
            {estado.aviso.estoque ? "Estoque no limite" : "Produto esgotado"}
          </p>
          <p className="pdv-muted">
            {estado.aviso.estoque
              ? `"${estado.aviso.nome}": só há ${estado.aviso.estoque} em estoque, e ${estado.aviso.naVenda ?? 0} já ${estado.aviso.naVenda === 1 ? "está" : "estão"} nesta venda. Nenhuma unidade adicionada.`
              : `"${estado.aviso.nome}" está esgotado. Nenhuma unidade adicionada.`}
          </p>
          <Button
            type="button"
            variant="outline"
            className="pdv-secondary"
            onClick={() => despachar({ tipo: "aviso_limpo" })}
          >
            Fechar
          </Button>
        </div>
      )}
      {estado.aviso?.tipo === "ignorado_repetido" && (
        <div role="status" className="pdv-notice">
          <p className="pdv-heading">
            <AlertTriangle aria-hidden="true" className="pdv-icon pdv-orange" />
            Leitura repetida
          </p>
          <p className="pdv-muted">
            Já bipei o código {estado.aviso.codigo} há pouco — bipe de novo se
            for mesmo outra unidade.
          </p>
          <Button
            type="button"
            variant="outline"
            className="pdv-secondary"
            onClick={() => despachar({ tipo: "aviso_limpo" })}
          >
            Fechar
          </Button>
        </div>
      )}

      {estado.etapa !== "fechamento" && !ocultarNaEtapaCliente && (
        <section
          ref={cupomRef}
          tabIndex={-1}
          className="pdv-cupom pdv-stack"
          aria-label="Itens da venda"
          data-resumo={estado.etapa === "cliente"}
        >
          <div className="pdv-heading">
            <ShoppingCart aria-hidden="true" className="size-5" />
            <h3 className="flex-1">Venda atual</h3>
            <span className="pdv-muted">
              {estado.itens.length}{" "}
              {estado.itens.length === 1 ? "item" : "itens"}
            </span>
            {estado.etapa === "cliente" && (
              <strong className="text-sm">R$ {reais(subtotal)}</strong>
            )}
          </div>
          {estado.etapa === "cliente" &&
            estado.cliente.tipo !== "sem_cliente" && (
              <p className="pdv-muted">Cliente: {estado.cliente.nome}</p>
            )}
          {estado.etapa === "cupom" && estado.erro && (
            <div
              role="alert"
              className={`pdv-notice${talvezTenhaEntrado ? " pdv-notice-red" : ""}`}
            >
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
                {estado.falhaDoEnvio?.precisaEntrarDeNovo &&
                  " Saia e entre de novo na conta."}
              </p>
            </div>
          )}
          {estado.itens.length === 0 ? (
            <div className="pdv-card pdv-stack pdv-empty">
              <p className="pdv-heading">Bipe o primeiro produto</p>
              <p className="pdv-muted">
                Os itens aparecem aqui, com quantidade e total.
              </p>
              <span className="sr-only">Nenhum item na venda ainda.</span>
            </div>
          ) : (
            <ul ref={listaRef}>
              {estado.itens.map((item, posicao) => {
                const destacado = estado.ultimaEntrada?.chave === item.chave;
                return (
                  <li
                    key={item.chave}
                    tabIndex={-1}
                    data-destacado={destacado ? "true" : "false"}
                    className="pdv-item lg:shrink-0"
                  >
                    {item.imagem ? (
                      <ImagemComFallback
                        src={item.imagem}
                        alt=""
                        className="pdv-item-image"
                        fallback={
                          <div className="pdv-item-image flex items-center justify-center bg-admin-raised">
                            <PackagePlus
                              aria-hidden="true"
                              className="pdv-purple size-5"
                            />
                          </div>
                        }
                      />
                    ) : (
                      <div className="pdv-item-image flex items-center justify-center bg-admin-raised">
                        <PackagePlus
                          aria-hidden="true"
                          className="pdv-purple size-5"
                        />
                      </div>
                    )}
                    <div className="pdv-item-info">
                      <strong>
                        <span className="pdv-resumo-qtd">
                          {item.quantidade} ×{" "}
                        </span>
                        {item.nome}
                      </strong>
                      {item.variacao && (
                        <span className="pdv-muted">{item.variacao} · </span>
                      )}
                      {destacado && (
                        <span className="pdv-added">
                          <Check aria-hidden="true" className="inline size-3" />{" "}
                          Adicionado
                        </span>
                      )}
                      <span className="pdv-muted pdv-unit-price">
                        R$ {reais(item.preco)} / un.
                      </span>
                    </div>
                    <div className="pdv-item-controls">
                      <div className="pdv-quantity">
                        <button
                          type="button"
                          aria-label={
                            item.quantidade === 1
                              ? `Remover ${item.nome} da venda`
                              : `Diminuir quantidade de ${item.nome}`
                          }
                          disabled={estado.enviando}
                          onPointerDown={registrarPonteiro}
                          onKeyDown={limparPonteiroToque}
                          onClick={() =>
                            mudarQuantidade(
                              item,
                              posicao,
                              item.quantidade === 1
                                ? { tipo: "item_removido", chave: item.chave }
                                : {
                                    tipo: "quantidade_alterada",
                                    chave: item.chave,
                                    delta: -1,
                                  },
                            )
                          }
                          className={`pdv-touch ${item.quantidade === 1 ? "pdv-red" : ""}`}
                        >
                          {item.quantidade === 1 ? (
                            <Trash2 aria-hidden="true" className="size-4" />
                          ) : (
                            <Minus aria-hidden="true" className="size-4" />
                          )}
                        </button>
                        <span>{item.quantidade}</span>
                        <button
                          type="button"
                          aria-label={`Aumentar quantidade de ${item.nome}`}
                          disabled={
                            estado.enviando || item.quantidade >= item.estoque
                          }
                          onClick={() =>
                            mudarQuantidade(item, posicao, {
                              tipo: "quantidade_alterada",
                              chave: item.chave,
                              delta: 1,
                            })
                          }
                          className="pdv-touch pdv-teal"
                        >
                          <Plus aria-hidden="true" className="size-4" />
                        </button>
                      </div>
                      <span className="pdv-line-total">
                        R$ {reais(item.preco * item.quantidade)}
                      </span>
                      {item.quantidade > item.estoque ? (
                        <p
                          className="pdv-red pdv-stock-limit w-full"
                          role="alert"
                        >
                          Disponíveis: {item.estoque}. Ajuste a quantidade desta
                          peça.
                        </p>
                      ) : item.quantidade === item.estoque ? (
                        <p className="pdv-muted pdv-stock-limit w-full">
                          Limite do estoque · {item.estoque} un.
                        </p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {/* Fala do +/− e do "Remover" (ver `mudarQuantidade`). Fica DENTRO
              da seção, não solta na grade do balcão em tela larga. */}
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            <span key={anuncio.vez}>{anuncio.texto}</span>
          </p>
        </section>
      )}

      {limparCupom && temVendaParaCancelar && confirmandoCancelamento && (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Esc vem dos botões da confirmação.
        <div
          role="group"
          aria-label="Limpar a tela da venda"
          className="pdv-notice"
          onKeyDown={aoTeclarNaCamada}
        >
          <p className="pdv-heading">
            <XCircle aria-hidden="true" className="pdv-icon pdv-red" />
            Limpar venda
          </p>
          <p className="text-xl font-bold">Limpar a tela da venda?</p>
          <p className="pdv-muted">
            Os itens e o cliente escolhido serão limpos, e o caixa volta ao
            começo.{" "}
            {estado.erro || estado.talvezGravada
              ? `Isso não anula uma venda já registrada. ${ORIENTACAO_PARA_CONFERIR_VENDA_NO_BALCAO}`
              : "Nada é registrado."}
          </p>
          <div className="pdv-annul-actions">
            <Button
              ref={voltarDoCancelamentoRef}
              type="button"
              variant="outline"
              className="pdv-secondary"
              onClick={() => setConfirmandoCancelamento(false)}
            >
              Voltar
            </Button>
            <Button
              type="button"
              disabled={estado.enviando}
              className="pdv-danger"
              onClick={() => {
                setConfirmandoCancelamento(false);
                limparCupom();
              }}
            >
              Limpar esta venda da tela
            </Button>
          </div>
        </div>
      )}
      <AcaoDaBarra
        ativa={estado.etapa !== "fechamento" && !ocultarNaEtapaCliente}
        aria-label="Fechamento da venda"
      >
        <div className="pdv-footer" data-etapa={estado.etapa}>
          <Button
            type="button"
            variant="outline"
            className="pdv-secondary pdv-client-chip"
            disabled={consultandoCodigo}
            onClick={() =>
              despachar({ tipo: "etapa_pedida", etapa: "cliente" })
            }
          >
            <UserRound aria-hidden="true" className="size-4" />
            {estado.cliente.tipo === "sem_cliente" ? (
              <>
                Cliente <span className="sr-only">(opcional)</span>
                <span aria-hidden="true">· opcional</span>
              </>
            ) : (
              `Cliente: ${estado.cliente.nome}`
            )}
            <ChevronRight aria-hidden="true" className="ml-auto size-4" />
          </Button>
          <div className="pdv-total">
            <span className="pdv-muted">Subtotal</span>
            <strong>R$ {reais(subtotal)}</strong>
          </div>
          <Button
            type="button"
            className="pdv-primary pdv-sale-action bg-green-600 text-white"
            disabled={estado.itens.length === 0 || consultandoCodigo}
            onClick={() =>
              despachar({ tipo: "etapa_pedida", etapa: "fechamento" })
            }
          >
            {estado.itens.length === 0 || consultandoCodigo ? (
              <LockKeyhole aria-hidden="true" className="size-5" />
            ) : (
              <ChevronRight aria-hidden="true" className="size-5" />
            )}
            {/* Cupom vazio: o motivo de sempre (texto abaixo). Com peça e
                consulta no ar: "Consultando…" até a última resposta chegar. */}
            {consultandoCodigo && estado.itens.length > 0
              ? "Consultando…"
              : "Fechar venda"}
            <span className="sr-only">
              {estado.itens.length > 0 &&
                !consultandoCodigo &&
                ` · R$ ${reais(subtotal)}`}
            </span>
          </Button>
          {estado.itens.length === 0 && (
            <p className="sr-only">
              Indisponível: adicione pelo menos um item.
            </p>
          )}
        </div>
      </AcaoDaBarra>
    </div>
  );
}
