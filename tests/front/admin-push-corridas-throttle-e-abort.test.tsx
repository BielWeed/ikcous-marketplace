// @vitest-environment jsdom
import { TAMANHO_DA_PAGINA } from "@/lib/ler-em-paginas";
import { PRAZO_DA_CONSULTA_DO_PAINEL_MS } from "@/lib/prazo-da-requisicao";
import type { ReactNode } from "react";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { confirmarEnvioSePerguntar } from "./confirma-envio-para-todos";

type RespostaTabela<T = unknown> = { data: T | null; error: unknown };
type RespostaContagem = { data: number | null; error: unknown };
type EntradaFila<T> = {
  resolver: (r: T) => void;
  rejeitar: (err: unknown) => void;
};

const estado = vi.hoisted(() => ({
  historicoFila: null as Array<
    EntradaFila<RespostaTabela<Record<string, unknown>[]>>
  > | null,
  segmentoFila: new Map<string, Array<EntradaFila<RespostaContagem>>>(),
  aparelhosFila: null as Array<EntradaFila<RespostaContagem>> | null,
  alcanceFila: null as Array<EntradaFila<RespostaContagem>> | null,
  produtosModo: "imediato" as "imediato" | "pendurado",
  produtosChamadas: [] as Array<{
    de: number;
    ate: number;
    signal?: AbortSignal;
    resolver: (r: RespostaTabela<Array<{ id: string; nome: string }>>) => void;
    rejeitar: (err: unknown) => void;
  }>,
  targetsFila: null as Array<
    (r: RespostaTabela<Record<string, unknown>[]>) => void
  > | null,
  contagensChamadas: new Map<string, number>(),
  aparelhosPadrao: 5,
  invokeSendPush: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "admin-1" } }),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { realTimeSalesAlerts: false, enableCoupons: true },
    isLoaded: true,
    updateConfig: vi.fn(),
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/hooks/usePushNotifications", () => ({
  usePushNotifications: () => ({ isSupported: false, subscribe: vi.fn() }),
}));
vi.mock("@/hooks/useVOR", () => ({
  useVOR: () => ({ recordAction: vi.fn() }),
}));
vi.mock("@/hooks/usePainelInicio", () => ({
  useSituacaoDasVendas: () => null,
}));
vi.mock("@/hooks/useDiaDeSaoPaulo", () => ({
  useDiaDeSaoPaulo: () => "2026-12-03",
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    name,
    disabled,
    children,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    name?: string;
    disabled?: boolean;
    children: ReactNode;
  }) => (
    <select
      name={name}
      value={value}
      disabled={disabled}
      onChange={(e) => onValueChange(e.target.value)}
    >
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => (
    <option value={value}>{children}</option>
  ),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => {
      if (tabela === "vw_produtos_public") {
        const consulta = {
          eq: () => consulta,
          order: () => consulta,
          range: (de: number, ate: number) => {
            if (estado.produtosModo === "imediato") {
              const p = Promise.resolve({ data: [], error: null });
              return Object.assign(p, {
                abortSignal: () => p,
              });
            }
            const entrada: (typeof estado.produtosChamadas)[number] = {
              de,
              ate,
              signal: undefined,
              resolver: () => {},
              rejeitar: () => {},
            };
            const p = new Promise<
              RespostaTabela<Array<{ id: string; nome: string }>>
            >((resolve, reject) => {
              entrada.resolver = resolve;
              entrada.rejeitar = reject;
              estado.produtosChamadas.push(entrada);
            });
            return Object.assign(p, {
              abortSignal: (sig: AbortSignal) => {
                entrada.signal = sig;
                return p;
              },
            });
          },
        };
        return { select: () => consulta };
      }

      if (tabela === "push_notifications_log") {
        return {
          select: () => ({
            not: () => ({
              order: () => ({
                limit: () => {
                  if (estado.historicoFila) {
                    return new Promise<
                      RespostaTabela<Record<string, unknown>[]>
                    >((resolve, reject) => {
                      estado.historicoFila!.push({
                        resolver: resolve,
                        rejeitar: reject,
                      });
                    });
                  }
                  return Promise.resolve({ data: [], error: null });
                },
              }),
            }),
          }),
          insert: () => ({
            select: () => ({
              single: () =>
                Promise.resolve({ data: { id: "log-1" }, error: null }),
            }),
          }),
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }

      if (tabela === "profiles") {
        return {
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({ data: { full_name: "Maria" }, error: null }),
            }),
          }),
        };
      }

      if (tabela === "notificacoes") {
        return { insert: () => Promise.resolve({ error: null }) };
      }

      return {
        select: () => ({
          order: () => ({
            limit: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      };
    },
    rpc: (nome: string, args?: { p_segment?: string }) => {
      if (nome === "get_segmented_push_count") {
        const seg = args?.p_segment ?? "all";
        estado.contagensChamadas.set(
          seg,
          (estado.contagensChamadas.get(seg) ?? 0) + 1,
        );
        if (seg === "all") {
          if (estado.aparelhosFila) {
            return new Promise<RespostaContagem>((resolve, reject) => {
              estado.aparelhosFila!.push({
                resolver: resolve,
                rejeitar: reject,
              });
            });
          }
          return Promise.resolve({ data: estado.aparelhosPadrao, error: null });
        }
        const filaSegmento = estado.segmentoFila.get(seg);
        if (filaSegmento) {
          return new Promise<RespostaContagem>((resolve, reject) => {
            filaSegmento.push({ resolver: resolve, rejeitar: reject });
          });
        }
        if (
          estado.alcanceFila &&
          seg !== "vip" &&
          seg !== "inactive" &&
          seg !== "new"
        ) {
          return new Promise<RespostaContagem>((resolve, reject) => {
            estado.alcanceFila!.push({ resolver: resolve, rejeitar: reject });
          });
        }
        return Promise.resolve({ data: 2, error: null });
      }

      if (nome === "get_segmented_push_targets") {
        const consulta = {
          order: () => consulta,
          range: () => {
            if (estado.targetsFila) {
              return new Promise<RespostaTabela<Record<string, unknown>[]>>(
                (resolve) => {
                  estado.targetsFila!.push(resolve);
                },
              );
            }
            return Promise.resolve({
              data: [
                {
                  user_id: "u1",
                  endpoint: "https://push.example/1",
                  p256dh: "p1",
                  auth: "a1",
                },
              ],
              error: null,
            });
          },
        };
        return consulta;
      }

      return Promise.resolve({
        data: null,
        error: new Error("rpc desconhecida"),
      });
    },
    functions: { invoke: estado.invokeSendPush },
  },
}));

// @ts-expect-error flag interna do React, sem tipo publico.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

class ObservadorMudo {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const esperar = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

describe("AdminPushView — corridas, throttle ao voltar e abort de produtos", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    estado.historicoFila = null;
    estado.segmentoFila = new Map();
    estado.aparelhosFila = null;
    estado.alcanceFila = null;
    estado.produtosModo = "imediato";
    estado.produtosChamadas = [];
    estado.targetsFila = null;
    estado.contagensChamadas = new Map();
    estado.aparelhosPadrao = 5;
    estado.invokeSendPush.mockResolvedValue({
      data: { enviados: 1, falharam: 0, falhas: [] },
      error: null,
    });

    const armazem = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (c: string) => armazem.get(c) ?? null,
      setItem: (c: string, v: string) => void armazem.set(c, v),
      removeItem: (c: string) => void armazem.delete(c),
    });
    vi.stubGlobal("ResizeObserver", ObservadorMudo);
    vi.stubGlobal("IntersectionObserver", ObservadorMudo);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function abrirTela(props?: {
    onNavigate?: (v: any, id?: string) => void;
    targetUserId?: string;
  }) {
    const { AdminPushView } = await import("@/views/admin/AdminPushView");
    await act(async () => {
      raiz.render(
        <AdminPushView
          onNavigate={props?.onNavigate ?? vi.fn()}
          targetUserId={props?.targetUserId}
        />,
      );
    });
    await act(async () => {
      await esperar(40);
    });
  }

  function digitar(el: HTMLInputElement | HTMLTextAreaElement, valor: string) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, valor);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  async function preencherMensagem() {
    const titulo = hospedeiro.querySelector<HTMLInputElement>("#push-title")!;
    const corpo = hospedeiro.querySelector<HTMLTextAreaElement>("#push-body")!;
    await act(async () => {
      digitar(titulo, "Novidade");
      digitar(corpo, "Confira agora na loja");
    });
  }

  const chipDeSegmento = (rotulo: string) =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes(rotulo),
    ) as HTMLButtonElement | undefined;

  const numeroDoChip = (chip: HTMLButtonElement | undefined) =>
    chip?.querySelector("span.font-mono")?.textContent ?? null;

  const botaoPorTexto = (trecho: string) =>
    Array.from(hospedeiro.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes(trecho),
    ) as HTMLButtonElement | undefined;

  describe("1. corridas em fetchSegmentCounts, fetchHistory e unmount", () => {
    it("fetchSegmentCounts: resposta atrasada (#1=0) apos #2=3 nao sobrescreve os chips", async () => {
      const vipResolvers: Array<EntradaFila<RespostaContagem>> = [];
      const inactiveResolvers: Array<EntradaFila<RespostaContagem>> = [];
      const newResolvers: Array<EntradaFila<RespostaContagem>> = [];
      estado.segmentoFila = new Map([
        ["vip", vipResolvers],
        ["inactive", inactiveResolvers],
        ["new", newResolvers],
      ]);
      await abrirTela();

      await act(async () => {
        inactiveResolvers[0]?.resolver({ data: 0, error: null });
        newResolvers[0]?.resolver({ data: 0, error: null });
        await esperar(20);
      });
      expect(vipResolvers).toHaveLength(1);

      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await esperar(20);
      });
      expect(vipResolvers).toHaveLength(2);

      await act(async () => {
        vipResolvers[1].resolver({ data: 3, error: null });
        inactiveResolvers[1]?.resolver({ data: 1, error: null });
        newResolvers[1]?.resolver({ data: 1, error: null });
        await esperar(20);
      });
      expect(numeroDoChip(chipDeSegmento("Gastaram R$ 150+"))).toBe("3");

      await act(async () => {
        vipResolvers[0].resolver({ data: 0, error: null });
        await esperar(20);
      });

      expect(numeroDoChip(chipDeSegmento("Gastaram R$ 150+"))).toBe("3");
      expect(chipDeSegmento("Gastaram R$ 150+")?.disabled).toBe(false);
    });

    it("fetchHistory: resposta com falha/antiga (#1) apos #2 bem-sucedida nao marca falha nem sobrescreve", async () => {
      const historicoResolvers: Array<
        EntradaFila<RespostaTabela<Record<string, unknown>[]>>
      > = [];
      estado.historicoFila = historicoResolvers;
      await abrirTela();
      expect(historicoResolvers).toHaveLength(1);

      await act(async () => {
        botaoPorTexto("O que já foi ao ar")?.click();
        await esperar(20);
      });
      expect(hospedeiro.textContent).toContain("Carregando o histórico");

      await preencherMensagem();
      await act(async () => {
        botaoPorTexto("Enviar agora para")?.click();
      });
      await confirmarEnvioSePerguntar();
      await act(async () => {
        await esperar(60);
      });
      expect(historicoResolvers).toHaveLength(2);

      await act(async () => {
        historicoResolvers[1].resolver({
          data: [
            {
              id: "h-novo",
              title: "Campanha Nova #2",
              body: "Corpo #2",
              url: "/",
              sent_at: "2026-12-03T10:00:00Z",
              recipient_count: 5,
            },
          ],
          error: null,
        });
        await esperar(20);
      });
      expect(hospedeiro.textContent).toContain("Campanha Nova #2");

      await act(async () => {
        historicoResolvers[0].resolver({
          data: null,
          error: { message: "timeout antigo" },
        });
        await esperar(20);
      });
      expect(hospedeiro.textContent).toContain("Campanha Nova #2");
      expect(hospedeiro.textContent).not.toContain(
        "Não foi possível carregar o histórico",
      );
    });

    it("unmount descarta respostas e rejeicoes em voo de produtos, aparelhos, historico, segmentos e alcance", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      const historicoResolvers: Array<
        EntradaFila<RespostaTabela<Record<string, unknown>[]>>
      > = [];
      const aparelhosResolvers: Array<EntradaFila<RespostaContagem>> = [];
      const vipResolvers: Array<EntradaFila<RespostaContagem>> = [];
      const inactiveResolvers: Array<EntradaFila<RespostaContagem>> = [];
      const newResolvers: Array<EntradaFila<RespostaContagem>> = [];
      const alcanceResolvers: Array<EntradaFila<RespostaContagem>> = [];

      estado.historicoFila = historicoResolvers;
      estado.aparelhosFila = aparelhosResolvers;
      estado.segmentoFila = new Map([
        ["vip", vipResolvers],
        ["inactive", inactiveResolvers],
        ["new", newResolvers],
      ]);
      estado.alcanceFila = alcanceResolvers;
      estado.produtosModo = "pendurado";

      await abrirTela({
        targetUserId: "00000000-0000-4000-8000-000000000002",
      });

      expect(estado.produtosChamadas).toHaveLength(1);
      expect(historicoResolvers).toHaveLength(1);
      expect(aparelhosResolvers).toHaveLength(1);
      expect(vipResolvers).toHaveLength(1);
      expect(inactiveResolvers).toHaveLength(1);
      expect(newResolvers).toHaveLength(1);
      expect(alcanceResolvers).toHaveLength(1);

      const signalProdutos = estado.produtosChamadas[0].signal;
      expect(signalProdutos).toBeDefined();
      expect(signalProdutos!.aborted).toBe(false);

      await act(async () => {
        raiz.unmount();
      });

      expect(signalProdutos!.aborted).toBe(true);

      await act(async () => {
        inactiveResolvers[0].resolver({ data: 0, error: null });
        newResolvers[0].resolver({ data: 0, error: null });
        estado.produtosChamadas[0].rejeitar(
          new Error("erro produtos apos unmount"),
        );
        historicoResolvers[0].rejeitar(
          new Error("erro historico apos unmount"),
        );
        aparelhosResolvers[0].rejeitar(
          new Error("erro aparelhos apos unmount"),
        );
        vipResolvers[0].rejeitar(new Error("erro segmento apos unmount"));
        alcanceResolvers[0].rejeitar(new Error("erro alcance apos unmount"));
        await esperar(30);
      });

      expect(estado.produtosChamadas).toHaveLength(1);
      expect(consoleError).not.toHaveBeenCalled();
    });
  });

  describe("2. throttle de remedirAoVoltar (1500ms)", () => {
    it("1o focus logo apos mount dispara imediatamente", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 11, 3, 12, 0, 0, 0));

      await abrirTela();
      expect(estado.contagensChamadas.get("all")).toBe(1);
      expect(estado.contagensChamadas.get("vip")).toBe(1);

      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await esperar(20);
      });

      expect(estado.contagensChamadas.get("all")).toBe(2);
      expect(estado.contagensChamadas.get("vip")).toBe(2);
    });

    it("visibilitychange (hidden -> visible) + focus dentro de 1500ms dispara apenas 1 rodada e volta a remedir apos >1500ms", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(2026, 11, 3, 12, 0, 0, 0));

      await abrirTela();
      expect(estado.contagensChamadas.get("all")).toBe(1);

      let visibilidade = "hidden";
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => visibilidade,
      });
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await esperar(10);
      });
      expect(estado.contagensChamadas.get("all")).toBe(1);

      visibilidade = "visible";
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await esperar(10);
      });
      expect(estado.contagensChamadas.get("all")).toBe(2);
      expect(estado.contagensChamadas.get("vip")).toBe(2);

      vi.setSystemTime(new Date(2026, 11, 3, 12, 0, 0, 800));
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await esperar(10);
      });
      expect(estado.contagensChamadas.get("all")).toBe(2);
      expect(estado.contagensChamadas.get("vip")).toBe(2);

      vi.setSystemTime(new Date(2026, 11, 3, 12, 0, 1, 600));
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await esperar(10);
      });
      expect(estado.contagensChamadas.get("all")).toBe(3);
      expect(estado.contagensChamadas.get("vip")).toBe(3);
    });
  });

  describe("3. botao 'Mudar para todos os clientes' desabilitado durante loading", () => {
    it("com targetUserId e loading === true fica disabled e nao chama onNavigate", async () => {
      const onNavigate = vi.fn();
      const alvosResolvers: Array<
        (r: RespostaTabela<Record<string, unknown>[]>) => void
      > = [];
      estado.targetsFila = alvosResolvers;
      estado.aparelhosPadrao = 0;

      await abrirTela({
        onNavigate,
        targetUserId: "00000000-0000-4000-8000-000000000001",
      });
      await preencherMensagem();

      const botaoMudar = botaoPorTexto("Mudar para todos os clientes")!;
      expect(botaoMudar).toBeDefined();
      expect(botaoMudar.disabled).toBe(false);

      await act(async () => {
        botaoPorTexto("Enviar agora para")?.click();
      });
      expect(alvosResolvers).toHaveLength(1);

      expect(botaoMudar.disabled).toBe(true);
      await act(async () => {
        botaoMudar.click();
      });
      expect(onNavigate).not.toHaveBeenCalled();

      await act(async () => {
        alvosResolvers[0]({ data: [], error: null });
        await esperar(30);
      });
      expect(botaoMudar.disabled).toBe(false);
    });
  });

  describe("4. loadProducts multipagina com abort e timeout de 20s", () => {
    it("timeout de 20s na pagina 1 aborta signal, nao pede pagina 2, mostra erroProdutos e desliga loadingProducts; Tentar de novo com pagina 1 antiga ainda pendente nao sofre interferencia", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      vi.useFakeTimers({
        toFake: ["Date", "setTimeout", "clearTimeout"],
        shouldAdvanceTime: true,
      });
      estado.produtosModo = "pendurado";

      const { AdminPushView } = await import("@/views/admin/AdminPushView");
      await act(async () => {
        raiz.render(<AdminPushView onNavigate={vi.fn()} />);
      });
      await act(async () => {
        botaoPorTexto("Ao tocar na mensagem")?.click();
      });

      expect(estado.produtosChamadas).toHaveLength(1);
      const chamada1 = estado.produtosChamadas[0];
      expect(chamada1.signal?.aborted).toBe(false);

      const seletorDestino = () =>
        hospedeiro.querySelector<HTMLSelectElement>('select[name="destType"]')!;
      expect(seletorDestino().disabled).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(PRAZO_DA_CONSULTA_DO_PAINEL_MS + 1);
      });

      expect(chamada1.signal?.aborted).toBe(true);
      expect(hospedeiro.textContent).toContain(
        "Não deu para carregar os produtos.",
      );
      expect(seletorDestino().disabled).toBe(false);
      expect(consoleError).toHaveBeenCalledTimes(1);
      consoleError.mockClear();
      const tentarDeNovo = botaoPorTexto("Tentar de novo");
      expect(tentarDeNovo).toBeDefined();
      expect(tentarDeNovo!.disabled).toBe(false);

      // Dispara "Tentar de novo" ANTES de chamada1 resolver/rejeitar
      await act(async () => {
        tentarDeNovo!.click();
      });
      expect(estado.produtosChamadas).toHaveLength(2);
      const chamada2Pag1 = estado.produtosChamadas[1];
      expect(chamada2Pag1.signal?.aborted).toBe(false);
      expect(seletorDestino().disabled).toBe(true);

      // Agora a pagina 1 antiga resolve cheia: nao pede pagina 2 nem desliga loading da rodada #2
      await act(async () => {
        chamada1.resolver({
          data: Array.from({ length: TAMANHO_DA_PAGINA }, (_, i) => ({
            id: `p-velho-${i}`,
            nome: `Produto Velho ${i}`,
          })),
          error: null,
        });
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(estado.produtosChamadas).toHaveLength(2);
      expect(seletorDestino().disabled).toBe(true);
      expect(hospedeiro.textContent).not.toContain(
        "Não deu para carregar os produtos.",
      );

      await act(async () => {
        chamada2Pag1.resolver({
          data: Array.from({ length: TAMANHO_DA_PAGINA }, (_, i) => ({
            id: `p-${i}`,
            nome: `Produto ${i}`,
          })),
          error: null,
        });
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(estado.produtosChamadas).toHaveLength(3);
      const chamada2Pag2 = estado.produtosChamadas[2];
      await act(async () => {
        chamada2Pag2.resolver({
          data: [{ id: "p-final", nome: "Produto Final" }],
          error: null,
        });
        await vi.advanceTimersByTimeAsync(20);
      });

      expect(hospedeiro.textContent).not.toContain(
        "Não deu para carregar os produtos.",
      );
      expect(seletorDestino().disabled).toBe(false);
      expect(consoleError).not.toHaveBeenCalled();
    });

    it("dupla/tripla invocacao concorrente de Tentar de novo aborta rodada anterior, descarta retorno/rejeicao obsoletos e preserva signal da rodada ativa", async () => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});
      estado.produtosModo = "pendurado";

      const { AdminPushView } = await import("@/views/admin/AdminPushView");
      await act(async () => {
        raiz.render(<AdminPushView onNavigate={vi.fn()} />);
      });
      await act(async () => {
        botaoPorTexto("Ao tocar na mensagem")?.click();
      });

      // Falha inicial para exibir "Tentar de novo"
      expect(estado.produtosChamadas).toHaveLength(1);
      await act(async () => {
        estado.produtosChamadas[0].resolver({
          data: null,
          error: { message: "falha inicial" },
        });
        await esperar(20);
      });

      const tentarDeNovo = botaoPorTexto("Tentar de novo")!;
      expect(tentarDeNovo).toBeDefined();
      expect(tentarDeNovo.disabled).toBe(false);

      // Cliques sincronos no mesmo act antes do re-render desabilitar o botao
      await act(async () => {
        tentarDeNovo.click();
        tentarDeNovo.click();
        tentarDeNovo.click();
      });
      expect(estado.produtosChamadas).toHaveLength(4);

      const chamadaA = estado.produtosChamadas[1];
      const chamadaB = estado.produtosChamadas[2];
      const chamadaC = estado.produtosChamadas[3];

      expect(chamadaA.signal?.aborted).toBe(true);
      expect(chamadaB.signal?.aborted).toBe(true);
      expect(chamadaC.signal?.aborted).toBe(false);

      const seletorDestino = () =>
        hospedeiro.querySelector<HTMLSelectElement>('select[name="destType"]')!;
      expect(seletorDestino().disabled).toBe(true);

      // Rodada obsoleta A resolve com erro (prova guard pos-await e finally)
      await act(async () => {
        chamadaA.resolver({
          data: null,
          error: { message: "erro atrasado A" },
        });
        await esperar(20);
      });
      expect(estado.produtosChamadas).toHaveLength(4);
      expect(hospedeiro.textContent).not.toContain(
        "Não deu para carregar os produtos.",
      );
      expect(seletorDestino().disabled).toBe(true);

      // Rodada obsoleta B rejeita (prova guard no catch, sem console.error, sem erroProdutos, sem apagar ref ativa)
      await act(async () => {
        chamadaB.rejeitar(new Error("rejeicao atrasada B"));
        await esperar(20);
      });
      expect(estado.produtosChamadas).toHaveLength(4);
      expect(consoleError).not.toHaveBeenCalled();
      expect(hospedeiro.textContent).not.toContain(
        "Não deu para carregar os produtos.",
      );
      expect(seletorDestino().disabled).toBe(true);

      // Unmount ainda aborta a rodada ativa C (prova que A/B nao limparam produtosAbortRef.current)
      await act(async () => {
        raiz.unmount();
      });
      expect(chamadaC.signal?.aborted).toBe(true);
    });

    it("unmount durante pagina 1 aborta signal e nao pede pagina 2", async () => {
      estado.produtosModo = "pendurado";
      await abrirTela();

      expect(estado.produtosChamadas).toHaveLength(1);
      const chamada1 = estado.produtosChamadas[0];
      expect(chamada1.signal?.aborted).toBe(false);

      await act(async () => {
        raiz.unmount();
      });

      expect(chamada1.signal?.aborted).toBe(true);

      await act(async () => {
        chamada1.resolver({
          data: Array.from({ length: TAMANHO_DA_PAGINA }, (_, i) => ({
            id: `p-${i}`,
            nome: `Produto ${i}`,
          })),
          error: null,
        });
        await esperar(20);
      });

      expect(estado.produtosChamadas).toHaveLength(1);
    });
  });
});
