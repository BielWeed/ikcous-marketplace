// Seção "cliente" do caixa (tarefa C3.2, plano §5.3, decisão D2). Ao abrir,
// mostra a lista de clientes cadastrados direto (mais novos primeiro, até 50)
// com busca no topo e dois atalhos em linha ("Cliente avulso" e "Sem cliente"
// / "Tirar cliente" em um toque). Venda já com cliente avulso abre no
// formulário preenchido. NÃO existe "criar conta para o cliente" aqui — D2 é
// explícita: isso é convite, tarefa de C6.
//
// Este arquivo NÃO chama Supabase: `buscarClientes` é injetada pela VIEW.

import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";
import { Button } from "@/components/ui/button";
import type {
  AcaoDaVenda,
  ClienteDaVenda as ClienteDaVendaEstado,
} from "@/hooks/useVendaPresencial";
import { normalizarTextoDeBuscaDoPainel } from "@/lib/texto-de-busca-do-painel";
import { linkWhatsappDoClienteDoBalcao } from "@/lib/whatsapp-do-cliente";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Search,
  UserCheck,
  UserRoundPlus,
  UserRoundX,
} from "lucide-react";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import "./pdv.css";

/** Uma linha de `buscar_clientes_do_balcao` (migration 20261530000000) — os
 * quatro campos que ela devolve. O telefone vem na chave `phone`
 * (`COALESCE(p.whatsapp, u.phone)`, a mesma da lista de Clientes), nunca
 * `whatsapp`. */
export interface LinhaDeClienteEncontrado {
  readonly id: string;
  readonly full_name: string | null;
  readonly phone: string | null;
  readonly email: string | null;
}

/** A página que a busca devolve. `total` é quantas contas o termo acha no
 * banco inteiro (`total_count` da RPC), não só nas linhas desta página — é o
 * que deixa a tela dizer "Mostrando 50 de 143" em vez de parecer que só existem 50. */
export interface PaginaDeClientesEncontrados {
  readonly clientes: readonly LinhaDeClienteEncontrado[];
  readonly total: number;
}

export interface PropsDoClienteDaVenda {
  readonly cliente: ClienteDaVendaEstado;
  readonly despachar: (acao: AcaoDaVenda) => void;
  readonly buscarClientes: (
    termo: string,
  ) => Promise<PaginaDeClientesEncontrados>;
}

type ModoDeEscolha = "lista" | "avulso";

function modoInicial(cliente: ClienteDaVendaEstado): ModoDeEscolha {
  return cliente.tipo === "avulso" ? "avulso" : "lista";
}

export function ClienteDaVenda({
  cliente,
  despachar,
  buscarClientes,
}: PropsDoClienteDaVenda): ReactElement {
  const [modo, setModo] = useState<ModoDeEscolha>(() => modoInicial(cliente));
  const [termoDeBusca, setTermoDeBusca] = useState("");
  const [termoDaLista, setTermoDaLista] = useState("");
  const [resultados, setResultados] = useState<
    readonly LinhaDeClienteEncontrado[]
  >([]);
  const [totalDaBusca, setTotalDaBusca] = useState(0);
  const [buscando, setBuscando] = useState(false);
  const [erroDeBusca, setErroDeBusca] = useState(false);
  // Só da rodada atual: liga quando a resposta chega, desliga ao buscar de novo.
  const [buscaConcluida, setBuscaConcluida] = useState(false);

  // Cliente avulso é montado de DOIS campos que chegam por flushes
  // separados do `LocalBufferedInput` — o estado local combina os dois
  // antes de despachar `cliente_definido`, senão o segundo flush apagaria o
  // primeiro campo. As refs sincronizadas e `nomeDigitado` acompanham a
  // digitação viva (antes dos 200 ms e sem `blur`, como no iPhone) para o
  // botão habilitar na hora e não perder o WhatsApp ao confirmar rápido.
  const nomeInicial = cliente.tipo === "avulso" ? cliente.nome : "";
  const whatsappInicial = cliente.tipo === "avulso" ? cliente.whatsapp : "";
  const [nomeAvulso, setNomeAvulso] = useState(nomeInicial);
  const [whatsappAvulso, setWhatsappAvulso] = useState(whatsappInicial);
  const [nomeDigitado, setNomeDigitado] = useState(nomeInicial);
  const nomeAvulsoRef = useRef(nomeInicial);
  const whatsappAvulsoRef = useRef(whatsappInicial);

  const rodadaRef = useRef(0);
  // O termo (já aparado) cuja busca está na tela ou a caminho. `null` = nenhuma
  // busca de pé (começo ou busca que falhou).
  const termoBuscadoRef = useRef<string | null>(null);
  const buscarClientesRef = useRef(buscarClientes);
  buscarClientesRef.current = buscarClientes;

  const executarBusca = useCallback(
    async (termoLimpo: string): Promise<void> => {
      termoBuscadoRef.current = termoLimpo;
      const rodada = ++rodadaRef.current;
      setTermoDaLista(termoLimpo);
      setErroDeBusca(false);
      setBuscaConcluida(false);
      setResultados([]);
      setTotalDaBusca(0);
      setBuscando(true);
      try {
        const pagina = await buscarClientesRef.current(termoLimpo);
        if (rodada !== rodadaRef.current) return;
        setResultados(pagina.clientes);
        setTotalDaBusca(pagina.total);
        setBuscaConcluida(true);
      } catch (erro) {
        if (rodada !== rodadaRef.current) return;
        console.error("Erro ao buscar cliente no balcão:", erro);
        termoBuscadoRef.current = null;
        setResultados([]);
        setTotalDaBusca(0);
        setErroDeBusca(true);
      } finally {
        if (rodada === rodadaRef.current) setBuscando(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (modo !== "lista") return;
    // Só a primeira entrada na lista consulta todos os clientes (termo "").
    // Trocar para avulso e voltar, ou remontar em StrictMode, preserva o que
    // já está na tela (ou a caminho) sem duplicar a RPC.
    if (rodadaRef.current !== 0) return;
    void executarBusca("");
  }, [modo, executarBusca]);

  async function aoDigitarBusca(valor: string): Promise<void> {
    const termoLimpo = normalizarTextoDeBuscaDoPainel(valor);
    // O campo entrega o texto de novo quando PERDE O FOCO — e tocar num cliente
    // da lista tira o foco antes do clique. Refazer a busca do termo que já
    // está na tela (inclusive a lista completa, "") limpava a lista no meio do
    // toque e o primeiro toque morria (mesma guarda da busca de produto). Termo
    // que falhou zera o ref e pode ser buscado de novo.
    setTermoDeBusca(valor);
    if (termoLimpo === termoBuscadoRef.current) {
      return;
    }
    await executarBusca(termoLimpo);
  }

  function aoEscolherClienteCadastrado(linha: LinhaDeClienteEncontrado): void {
    despachar({
      tipo: "cliente_definido",
      cliente: {
        tipo: "cadastrado",
        userId: linha.id,
        nome: linha.full_name || "Cliente",
        whatsapp: linha.phone ?? null,
      },
    });
    despachar({ tipo: "etapa_pedida", etapa: "cupom" });
  }

  function aoConfirmarSemCliente(): void {
    despachar({ tipo: "cliente_definido", cliente: { tipo: "sem_cliente" } });
    despachar({ tipo: "etapa_pedida", etapa: "cupom" });
  }

  function atualizarAvulso(nome: string, whatsapp: string): void {
    if (nome.trim() === "") {
      // Nome apagado: o avulso desta venda sai. Só quando o cliente da venda
      // É o avulso — campo vazio de uma aba que ninguém usou não derruba um
      // cliente cadastrado.
      if (cliente.tipo === "avulso") {
        despachar({
          tipo: "cliente_definido",
          cliente: { tipo: "sem_cliente" },
        });
      }
      return;
    }
    despachar({
      tipo: "cliente_definido",
      cliente: { tipo: "avulso", nome: nome.trim(), whatsapp },
    });
  }

  const avisoWhatsappInvalido =
    whatsappAvulso.trim() !== "" &&
    linkWhatsappDoClienteDoBalcao(whatsappAvulso, { jaNacional: true }) ===
      null;
  const faltaNomeAvulso = nomeDigitado.trim() === "";
  const rotuloSemCliente =
    cliente.tipo === "sem_cliente" ? "Sem cliente" : "Tirar cliente";

  return (
    <section
      className="pdv-layer pdv-client-layer"
      aria-label="Identificação da venda"
    >
      <div className="pdv-layer-heading">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="outline"
            className="pdv-secondary size-11 shrink-0"
            onClick={() => despachar({ tipo: "etapa_pedida", etapa: "cupom" })}
          >
            <ChevronLeft aria-hidden="true" className="pdv-blue size-5" />
            <span className="sr-only">Voltar à venda</span>
          </Button>
          <h2>Cliente da venda</h2>
        </div>
      </div>

      {modo === "lista" ? (
        <div className="pdv-client-body">
          <div className="pdv-client-controls">
            <div className="pdv-client-search">
              <label htmlFor="busca-de-cliente-do-balcao" className="sr-only">
                Nome, e-mail ou WhatsApp
              </label>
              <Search
                aria-hidden="true"
                className="pdv-client-search-icon pdv-blue size-4"
              />
              <LocalBufferedInput
                id="busca-de-cliente-do-balcao"
                value={termoDeBusca}
                onFlush={aoDigitarBusca}
                delay={300}
                placeholder="Nome, e-mail ou WhatsApp"
                className="pdv-field pdv-client-search-input"
              />
            </div>

            <div className="pdv-client-actions">
              <Button
                type="button"
                variant="outline"
                className="pdv-secondary pdv-client-action"
                onClick={() => setModo("avulso")}
              >
                <UserRoundPlus
                  aria-hidden="true"
                  className="pdv-purple size-4 shrink-0"
                />
                Cliente avulso
              </Button>
              <Button
                type="button"
                variant="outline"
                className="pdv-secondary pdv-client-action"
                onClick={aoConfirmarSemCliente}
              >
                <UserRoundX
                  aria-hidden="true"
                  className="pdv-blue size-4 shrink-0"
                />
                {rotuloSemCliente}
              </Button>
            </div>
            {cliente.tipo !== "sem_cliente" && (
              <p className="pdv-muted">Nesta venda: {cliente.nome}</p>
            )}
          </div>

          <div className="pdv-client-list">
            {buscando && (
              <p role="status" className="pdv-muted">
                Buscando…
              </p>
            )}
            {erroDeBusca && (
              <div role="alert" className="pdv-notice">
                <p className="pdv-muted">
                  Não foi possível buscar os clientes.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="pdv-secondary"
                  onClick={() =>
                    void executarBusca(
                      normalizarTextoDeBuscaDoPainel(termoDeBusca),
                    )
                  }
                >
                  Tentar de novo
                </Button>
              </div>
            )}
            {buscaConcluida &&
              !buscando &&
              !erroDeBusca &&
              resultados.length === 0 && (
                <p role="status" className="pdv-muted">
                  {termoDaLista === ""
                    ? `Nenhum cliente cadastrado ainda. Use “Cliente avulso” ou “${rotuloSemCliente}”.`
                    : `Nenhum cliente encontrado. Quem só comprou no balcão não tem conta: use “Cliente avulso” ou “${rotuloSemCliente}”.`}
                </p>
              )}
            {resultados.length > 0 && (
              <ul className="pdv-stack">
                {resultados.map((linha) => {
                  const selecionado =
                    cliente.tipo === "cadastrado" &&
                    cliente.userId === linha.id;
                  return (
                    <li key={linha.id}>
                      <button
                        type="button"
                        aria-current={selecionado ? "true" : undefined}
                        onClick={() => aoEscolherClienteCadastrado(linha)}
                        className="pdv-result"
                      >
                        <UserCheck
                          aria-hidden="true"
                          className="pdv-icon pdv-purple"
                        />
                        <span>
                          <strong>{linha.full_name || "Cliente"}</strong>
                          <span className="pdv-muted">
                            {linha.phone || linha.email || ""}
                          </span>
                        </span>
                        {selecionado ? (
                          <Check
                            aria-hidden="true"
                            className="pdv-green size-5"
                          />
                        ) : (
                          <ChevronRight
                            aria-hidden="true"
                            className="pdv-blue size-5"
                          />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {resultados.length > 0 && totalDaBusca > resultados.length && (
              <p role="status" className="pdv-muted">
                Mostrando {resultados.length} de {totalDaBusca}. Busque pelo
                nome completo, e-mail ou WhatsApp.
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="pdv-stack">
          <div className="pdv-client-actions">
            <Button
              type="button"
              variant="outline"
              className="pdv-secondary pdv-client-action"
              onClick={() => {
                setNomeAvulso(nomeAvulsoRef.current);
                setWhatsappAvulso(whatsappAvulsoRef.current);
                setModo("lista");
              }}
            >
              <ChevronLeft
                aria-hidden="true"
                className="pdv-blue size-4 shrink-0"
              />
              Voltar à lista
            </Button>
            <Button
              type="button"
              variant="outline"
              className="pdv-secondary pdv-client-action"
              onClick={aoConfirmarSemCliente}
            >
              <UserRoundX
                aria-hidden="true"
                className="pdv-blue size-4 shrink-0"
              />
              {rotuloSemCliente}
            </Button>
          </div>
          <div className="pdv-card pdv-stack">
            <h3 className="pdv-heading">
              <UserRoundPlus
                aria-hidden="true"
                className="pdv-icon pdv-purple"
              />
              Cliente avulso
            </h3>
            <div className="pdv-stack">
              <label htmlFor="nome-do-cliente-avulso" className="pdv-muted">
                Nome (obrigatório)
              </label>
              <LocalBufferedInput
                id="nome-do-cliente-avulso"
                value={nomeAvulso}
                onValorVivo={(valor) => {
                  nomeAvulsoRef.current = valor;
                  setNomeDigitado(valor);
                }}
                onFlush={(valor) => {
                  nomeAvulsoRef.current = valor;
                  setNomeAvulso(valor);
                  setNomeDigitado(valor);
                  atualizarAvulso(valor, whatsappAvulsoRef.current);
                }}
                delay={200}
                className="pdv-field"
              />
            </div>
            <div className="pdv-stack">
              <label htmlFor="whatsapp-do-cliente-avulso" className="pdv-muted">
                WhatsApp
              </label>
              <LocalBufferedInput
                id="whatsapp-do-cliente-avulso"
                value={whatsappAvulso}
                mask="phone"
                preservarExcessoTelefone
                ignorarTeclaExtraTelefone
                onValorVivo={(valor) => {
                  whatsappAvulsoRef.current = valor;
                }}
                onFlush={(valor) => {
                  whatsappAvulsoRef.current = valor;
                  setWhatsappAvulso(valor);
                  atualizarAvulso(nomeAvulsoRef.current, valor);
                }}
                delay={200}
                className="pdv-field"
                aria-describedby={
                  avisoWhatsappInvalido ? "aviso-whatsapp-avulso" : undefined
                }
                aria-invalid={avisoWhatsappInvalido || undefined}
              />
              <p
                id="aviso-whatsapp-avulso"
                role="status"
                className={
                  avisoWhatsappInvalido
                    ? "pdv-muted flex items-start gap-2"
                    : "sr-only"
                }
              >
                <AlertTriangle
                  aria-hidden="true"
                  className="pdv-orange size-4 shrink-0"
                />
                {avisoWhatsappInvalido &&
                  "Número inválido: não abre conversa no WhatsApp. A venda segue sem gravar esse número."}
              </p>
            </div>
            <div className="pdv-stack">
              <Button
                type="button"
                variant="outline"
                disabled={faltaNomeAvulso}
                aria-describedby={
                  faltaNomeAvulso ? "ajuda-confirmar-cliente-avulso" : undefined
                }
                className="pdv-secondary pdv-confirm"
                onClick={() => {
                  atualizarAvulso(
                    nomeAvulsoRef.current,
                    whatsappAvulsoRef.current,
                  );
                  despachar({ tipo: "etapa_pedida", etapa: "cupom" });
                }}
              >
                Confirmar cliente avulso
              </Button>
              {faltaNomeAvulso && (
                <p id="ajuda-confirmar-cliente-avulso" className="pdv-muted">
                  Informe o nome do cliente para confirmar.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
