// @vitest-environment jsdom
//
// Lote D1 (risco alto — dinheiro/estorno em Devoluções no painel):
// 1. `useDevolucaoAdmin.concluir` mantém `emVoo === "concluir"` ponta-a-ponta
//    (RPC -> 1ª releitura -> edge `estornar-pagamento` -> 2ª releitura),
//    impedindo ações concorrentes enquanto o estorno ainda corre.
// 2. Desmontar durante `concluir` ou `estornar-pagamento` NÃO cancela a edge,
//    o toast, `aoMudar` nem o sino, mas descarta `relerFicha()` e `setEmVoo`.
// 3. Trocar `id` em voo libera a ficha nova, e o término tardio da ficha antiga
//    (concluir, recusa com `explicarRecusa`, etiqueta reversa) não destrava,
//    não relê nem suja `avisoDaEtiqueta`/`ultimaLidaRef` da ficha nova.
// 4. `useDevolucoesAdmin`: quando `ativo` vira `false`, solta `carregando`,
//    invalida leitura em voo e ignora `recarregar`/`carregarMais`; a paginação
//    lê `lidasRef.current` e grava `offset + lista.itens.length`.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TEXTO_CONCLUIDA_EM_OUTRO_APARELHO,
  useDevolucaoAdmin,
  useDevolucoesAdmin,
} from "@/hooks/useDevolucoesAdmin";

const { rpc, invoke, createSignedUrl, toast } = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  createSignedUrl: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke },
    storage: { from: () => ({ createSignedUrl }) },
  },
}));
vi.mock("sonner", () => ({ toast }));

type Resposta = { data: unknown; error: unknown };

function pendente() {
  let resolver!: (resposta: Resposta) => void;
  let rejeitar!: (erro: Error) => void;
  const promessa = new Promise<Resposta>((resolve, reject) => {
    resolver = resolve;
    rejeitar = reject;
  });
  return { promessa, resolver, rejeitar };
}

function detalheDe(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    protocolo: `DV-${id}`,
    order_id: `pedido-${id}`,
    tipo: "arrependimento",
    motivo: "tamanho_pequeno",
    detalhe: null,
    resolucao_desejada: "reembolso",
    resolucao_final: null,
    modalidade: "nacional",
    metodo_retorno: "etiqueta_reversa",
    status: "recebida",
    valor_itens: 120,
    valor_frete_ida: 0,
    valor_reembolso: null,
    refund_id: null,
    reembolso_manual: false,
    fotos: [],
    codigo_rastreio: null,
    codigo_postagem: null,
    me_reverse_id: null,
    etiqueta_url: null,
    coleta_em: null,
    mensagem_loja: null,
    observacao_inspecao: null,
    entregue_em: "2026-10-15T10:00:00Z",
    prazo_ate: "2026-10-22",
    politica: null,
    created_at: "2026-10-16T10:00:00Z",
    aprovada_em: "2026-10-16T11:00:00Z",
    postada_em: null,
    recebida_em: "2026-10-16T12:00:00Z",
    concluida_em: null,
    encerrada_em: null,
    itens: [],
    eventos: [],
    pedido: null,
    ...extra,
  };
}

function linhaDaLista(id: string) {
  return {
    id,
    protocolo: `DV-${id}`,
    order_id: `pedido-${id}`,
    cliente_nome: "Maria Teste",
    cliente_whatsapp: "34999999999",
    tipo: "arrependimento",
    motivo: "tamanho_pequeno",
    status: "recebida",
    resolucao_desejada: "reembolso",
    metodo_retorno: "envio_proprio",
    modalidade: "nacional",
    valor_itens: 120,
    prazo_ate: "2026-10-22",
    created_at: "2026-10-16T10:00:00Z",
  };
}

const CONCLUSAO_COM_ESTORNO = {
  id: "00000000-0000-4000-8000-00000000000a",
  status: "concluida",
  resolucao: "reembolso",
  valor_reembolso: 120,
  refund_id: "ref-1",
  reembolso_manual: false,
  reestocados: 0,
};

let raiz: Root;
let hospedeiro: HTMLDivElement;
let ficha: ReturnType<typeof useDevolucaoAdmin>;
let lista: ReturnType<typeof useDevolucoesAdmin>;
const aoMudar = vi.fn();
const sino = vi.fn();

function SondaFicha({ id }: { id: string | null }) {
  const lida = useDevolucaoAdmin(id, aoMudar);
  useEffect(() => {
    ficha = lida;
  });
  return null;
}

function SondaLista({ ativo }: { ativo: boolean }) {
  const lida = useDevolucoesAdmin({ status: null, busca: "", ativo });
  useEffect(() => {
    lista = lida;
  });
  return null;
}

async function drenar() {
  await act(async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
  });
}

function contarLeiturasDetalhe(pId?: string): number {
  return rpc.mock.calls.filter(
    ([nome, args]) =>
      nome === "devolucao_detalhe" &&
      (pId === undefined || (args as { p_id?: string })?.p_id === pId),
  ).length;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  rpc.mockReset();
  invoke.mockReset();
  createSignedUrl.mockReset();
  createSignedUrl.mockResolvedValue({ data: { signedUrl: "x" }, error: null });
  window.addEventListener("admin:recontar-avisos", sino);
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  window.removeEventListener("admin:recontar-avisos", sino);
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("useDevolucaoAdmin — trava ponta-a-ponta de concluir + estorno", () => {
  it("mantém emVoo === 'concluir' durante estornar-pagamento e a 2ª releitura, preservando a 1ª releitura antes da edge", async () => {
    const primeiraReleitura = pendente();
    const segundaReleitura = pendente();
    const estorno = pendente();
    let leituras = 0;

    rpc.mockImplementation((nome: string) => {
      if (nome === "devolucao_detalhe") {
        leituras += 1;
        if (leituras === 1) {
          return Promise.resolve({
            data: detalheDe("00000000-0000-4000-8000-00000000000a"),
            error: null,
          });
        }
        if (leituras === 2) return primeiraReleitura.promessa;
        return segundaReleitura.promessa;
      }
      if (nome === "admin_devolucao_concluir") {
        return Promise.resolve({ data: CONCLUSAO_COM_ESTORNO, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });
    invoke.mockReturnValueOnce(estorno.promessa);

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000a" />),
    );
    await drenar();
    expect(ficha.detalhe?.id).toBe("00000000-0000-4000-8000-00000000000a");

    let promessaConclusao!: ReturnType<typeof ficha.concluir>;
    act(() => {
      promessaConclusao = ficha.concluir({
        resolucao: "reembolso",
        itens: [],
        valorReembolso: 120,
        observacao: "",
      });
    });
    await drenar();

    // 1ª releitura roda ANTES de `estornar-pagamento` (exigido pelo bloco de reembolso).
    expect(leituras).toBe(2);
    expect(invoke).not.toHaveBeenCalled();
    expect(ficha.emVoo).toBe("concluir");

    // Resolve a 1ª releitura: a edge é acionada, mas `emVoo` CONTINUA travado!
    await act(async () => {
      primeiraReleitura.resolver({
        data: detalheDe("00000000-0000-4000-8000-00000000000a", {
          status: "concluida",
          resolucao_final: "reembolso",
          refund_id: "ref-1",
        }),
        error: null,
      });
    });
    await drenar();

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("estornar-pagamento", {
      body: { refund_id: "ref-1" },
    });
    expect(ficha.emVoo).toBe("concluir");

    // Enquanto `estornar-pagamento` corre, nenhuma outra ação consegue entrar.
    const chamadasRpcAntes = rpc.mock.calls.length;
    let bloqueadaAprovar = true;
    let bloqueadaEtiqueta = true;
    await act(async () => {
      bloqueadaAprovar = await ficha.aprovar({ mensagem: "", coletaEm: null });
      bloqueadaEtiqueta = await ficha.gerarEtiquetaReversa();
    });
    expect(bloqueadaAprovar).toBe(false);
    expect(bloqueadaEtiqueta).toBe(false);
    expect(rpc.mock.calls.length).toBe(chamadasRpcAntes);
    expect(invoke).toHaveBeenCalledTimes(1);

    // Resolve o estorno: entra na 2ª releitura ainda travado em "concluir".
    await act(async () => {
      estorno.resolver({ data: { status: "concluido" }, error: null });
    });
    await drenar();
    expect(leituras).toBe(3);
    expect(ficha.emVoo).toBe("concluir");

    // Só ao terminar a 2ª releitura a trava solta e `concluir` resolve.
    let resultado: Awaited<typeof promessaConclusao> = null;
    await act(async () => {
      segundaReleitura.resolver({
        data: detalheDe("00000000-0000-4000-8000-00000000000a", {
          status: "concluida",
          resolucao_final: "reembolso",
          refund_id: "ref-1",
        }),
        error: null,
      });
      resultado = await promessaConclusao;
    });
    expect(resultado).toMatchObject({ refund_id: "ref-1" });
    expect(ficha.emVoo).toBeNull();
    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("enviado ao Mercado Pago"),
    );
  });

  it("com estornar-pagamento pendurado, mantém emVoo === 'concluir' até o prazo de 30s e a 2ª releitura", async () => {
    vi.useFakeTimers();
    rpc.mockImplementation((nome: string) => {
      if (nome === "admin_devolucao_concluir") {
        return Promise.resolve({ data: CONCLUSAO_COM_ESTORNO, error: null });
      }
      return Promise.resolve({
        data: detalheDe("00000000-0000-4000-8000-00000000000a", {
          status: "concluida",
          refund_id: "ref-1",
        }),
        error: null,
      });
    });
    invoke.mockReturnValueOnce(pendente().promessa);

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000a" />),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    let terminou = false;
    act(() => {
      void ficha
        .concluir({
          resolucao: "reembolso",
          itens: [],
          valorReembolso: 120,
          observacao: "",
        })
        .then(() => {
          terminou = true;
        });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(29_999);
    });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(terminou).toBe(false);
    expect(ficha.emVoo).toBe("concluir");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(terminou).toBe(true);
    expect(ficha.emVoo).toBeNull();
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringContaining("Mercado Pago não respondeu a tempo"),
      expect.anything(),
    );
  });
});

describe("useDevolucaoAdmin — ciclo de vida (unmount e troca de id)", () => {
  it("desmontar durante a RPC de concluir ainda chama estornar-pagamento, toast, aoMudar e sino, sem reler a ficha", async () => {
    const gravacao = pendente();
    const estorno = pendente();
    rpc.mockImplementation((nome: string) => {
      if (nome === "admin_devolucao_concluir") return gravacao.promessa;
      return Promise.resolve({
        data: detalheDe("00000000-0000-4000-8000-00000000000a"),
        error: null,
      });
    });
    invoke.mockReturnValueOnce(estorno.promessa);

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000a" />),
    );
    await drenar();

    let promessaConclusao!: ReturnType<typeof ficha.concluir>;
    act(() => {
      promessaConclusao = ficha.concluir({
        resolucao: "reembolso",
        itens: [],
        valorReembolso: 120,
        observacao: "",
      });
    });

    // Fecha a ficha enquanto a RPC ainda corre.
    act(() => raiz.unmount());
    const leiturasNoUnmount = contarLeiturasDetalhe();

    await act(async () => {
      gravacao.resolver({ data: CONCLUSAO_COM_ESTORNO, error: null });
    });
    await drenar();

    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(sino).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("estornar-pagamento", {
      body: { refund_id: "ref-1" },
    });
    expect(contarLeiturasDetalhe()).toBe(leiturasNoUnmount);

    await act(async () => {
      estorno.resolver({ data: { status: "concluido" }, error: null });
      await promessaConclusao;
    });

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("enviado ao Mercado Pago"),
    );
    expect(contarLeiturasDetalhe()).toBe(leiturasNoUnmount);
  });

  it("desmontar durante estornar-pagamento mantém o toast e pula a 2ª releitura", async () => {
    const estorno = pendente();
    rpc.mockImplementation((nome: string) => {
      if (nome === "admin_devolucao_concluir") {
        return Promise.resolve({ data: CONCLUSAO_COM_ESTORNO, error: null });
      }
      return Promise.resolve({
        data: detalheDe("00000000-0000-4000-8000-00000000000a", {
          status: "concluida",
          refund_id: "ref-1",
        }),
        error: null,
      });
    });
    invoke.mockReturnValueOnce(estorno.promessa);

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000a" />),
    );
    await drenar();

    let promessaConclusao!: ReturnType<typeof ficha.concluir>;
    act(() => {
      promessaConclusao = ficha.concluir({
        resolucao: "reembolso",
        itens: [],
        valorReembolso: 120,
        observacao: "",
      });
    });
    await drenar();
    expect(invoke).toHaveBeenCalledTimes(1);

    act(() => raiz.unmount());
    const leiturasNoUnmount = contarLeiturasDetalhe();

    await act(async () => {
      estorno.resolver({ data: { status: "falhou" }, error: null });
      await promessaConclusao;
    });

    expect(toast.warning).toHaveBeenCalledWith(
      expect.stringContaining("não conseguiu devolver"),
      expect.anything(),
    );
    expect(contarLeiturasDetalhe()).toBe(leiturasNoUnmount);
  });

  it("trocar id durante concluir+estorno libera a ficha nova e término da antiga não solta trava nem relê a nova", async () => {
    const estornoA = pendente();
    const aprovarB = pendente();
    rpc.mockImplementation((nome: string, args?: { p_id?: string }) => {
      if (nome === "devolucao_detalhe") {
        const pId = args?.p_id ?? "00000000-0000-4000-8000-00000000000a";
        return Promise.resolve({ data: detalheDe(pId), error: null });
      }
      if (nome === "admin_devolucao_concluir") {
        return Promise.resolve({ data: CONCLUSAO_COM_ESTORNO, error: null });
      }
      if (nome === "admin_devolucao_decidir") {
        return aprovarB.promessa;
      }
      return Promise.resolve({ data: null, error: null });
    });
    invoke.mockReturnValueOnce(estornoA.promessa);

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000a" />),
    );
    await drenar();

    let conclusaoA!: ReturnType<typeof ficha.concluir>;
    act(() => {
      conclusaoA = ficha.concluir({
        resolucao: "reembolso",
        itens: [],
        valorReembolso: 120,
        observacao: "",
      });
    });
    await drenar();
    expect(ficha.emVoo).toBe("concluir");

    // Troca para dev-b enquanto o estorno de dev-a ainda corre.
    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000b" />),
    );
    await drenar();
    expect(ficha.detalhe?.id).toBe("00000000-0000-4000-8000-00000000000b");
    expect(ficha.emVoo).toBeNull();

    // Nova ação em dev-b entra normalmente.
    let promessaB!: ReturnType<typeof ficha.aprovar>;
    act(() => {
      promessaB = ficha.aprovar({ mensagem: "ok", coletaEm: null });
    });
    expect(ficha.emVoo).toBe("decidir");

    const leiturasDeBAntes = contarLeiturasDetalhe(
      "00000000-0000-4000-8000-00000000000b",
    );

    // Estorno de dev-a termina: avisa no toast, mas NÃO destrava dev-b nem relê dev-b.
    await act(async () => {
      estornoA.resolver({ data: { status: "concluido" }, error: null });
      await conclusaoA;
    });
    await drenar();

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("enviado ao Mercado Pago"),
    );
    expect(ficha.emVoo).toBe("decidir");
    expect(contarLeiturasDetalhe("00000000-0000-4000-8000-00000000000b")).toBe(
      leiturasDeBAntes,
    );

    // A ação de dev-b segue protegida até ela própria terminar.
    await act(async () => {
      aprovarB.resolver({
        data: {
          id: "00000000-0000-4000-8000-00000000000b",
          status: "aprovada",
        },
        error: null,
      });
      await promessaB;
    });
    expect(ficha.emVoo).toBeNull();
  });

  it("recusa tardia de concluir em dev-a após trocar para dev-b concluída não usa dev-b em explicarRecusa nem relê dev-b", async () => {
    const concluirA = pendente();
    rpc.mockImplementation((nome: string, args?: { p_id?: string }) => {
      if (nome === "devolucao_detalhe") {
        const pId = args?.p_id ?? "00000000-0000-4000-8000-00000000000a";
        return Promise.resolve({
          data:
            pId === "00000000-0000-4000-8000-00000000000b"
              ? detalheDe("00000000-0000-4000-8000-00000000000b", {
                  status: "concluida",
                })
              : detalheDe("00000000-0000-4000-8000-00000000000a", {
                  status: "recebida",
                }),
          error: null,
        });
      }
      if (nome === "admin_devolucao_concluir") return concluirA.promessa;
      return Promise.resolve({ data: null, error: null });
    });

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000a" />),
    );
    await drenar();

    let conclusaoA!: ReturnType<typeof ficha.concluir>;
    act(() => {
      conclusaoA = ficha.concluir({
        resolucao: "troca",
        itens: [],
        valorReembolso: null,
        observacao: "",
      });
    });

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000b" />),
    );
    await drenar();
    expect(ficha.detalhe?.id).toBe("00000000-0000-4000-8000-00000000000b");
    expect(ficha.detalhe?.status).toBe("concluida");

    const leiturasDeBAntes = contarLeiturasDetalhe(
      "00000000-0000-4000-8000-00000000000b",
    );

    await act(async () => {
      concluirA.resolver({
        data: null,
        error: { code: "P0001", message: "Devolução não está recebida." },
      });
      await conclusaoA;
    });

    expect(toast.error).toHaveBeenCalledWith("Devolução não está recebida.");
    expect(toast.info).not.toHaveBeenCalledWith(
      TEXTO_CONCLUIDA_EM_OUTRO_APARELHO,
    );
    expect(contarLeiturasDetalhe("00000000-0000-4000-8000-00000000000b")).toBe(
      leiturasDeBAntes,
    );
  });

  it("gerarEtiquetaReversa de dev-a que responde após trocar para dev-b não grava avisoDaEtiqueta nem destrava dev-b", async () => {
    const etiquetaA = pendente();
    const aprovarB = pendente();
    rpc.mockImplementation((nome: string, args?: { p_id?: string }) => {
      if (nome === "devolucao_detalhe") {
        const pId = args?.p_id ?? "00000000-0000-4000-8000-00000000000a";
        return Promise.resolve({
          data: detalheDe(pId, { status: "aprovada" }),
          error: null,
        });
      }
      if (nome === "admin_devolucao_decidir") return aprovarB.promessa;
      return Promise.resolve({ data: null, error: null });
    });
    invoke.mockReturnValueOnce(etiquetaA.promessa);

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000a" />),
    );
    await drenar();

    let promessaEtiquetaA!: ReturnType<typeof ficha.gerarEtiquetaReversa>;
    act(() => {
      promessaEtiquetaA = ficha.gerarEtiquetaReversa();
    });
    expect(ficha.emVoo).toBe("etiqueta");

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000b" />),
    );
    await drenar();
    expect(ficha.emVoo).toBeNull();
    expect(ficha.avisoDaEtiqueta).toBeNull();

    let promessaB!: ReturnType<typeof ficha.aprovar>;
    act(() => {
      promessaB = ficha.aprovar({ mensagem: "", coletaEm: null });
    });
    expect(ficha.emVoo).toBe("decidir");

    const leiturasDeBAntes = contarLeiturasDetalhe(
      "00000000-0000-4000-8000-00000000000b",
    );

    await act(async () => {
      etiquetaA.resolver({
        data: {
          error:
            "O Melhor Envio recusou o pagamento do envio reverso (erro 422).",
        },
        error: null,
      });
      await promessaEtiquetaA;
    });

    expect(ficha.avisoDaEtiqueta).toBeNull();
    expect(ficha.emVoo).toBe("decidir");
    expect(contarLeiturasDetalhe("00000000-0000-4000-8000-00000000000b")).toBe(
      leiturasDeBAntes,
    );
    expect(toast.error).toHaveBeenCalled();

    await act(async () => {
      aprovarB.resolver({
        data: {
          id: "00000000-0000-4000-8000-00000000000b",
          status: "aprovada",
        },
        error: null,
      });
      await promessaB;
    });
    expect(ficha.emVoo).toBeNull();
  });

  it("gerarEtiquetaReversa desmontado em voo ainda avisa e chama aoMudar, sem reler a ficha", async () => {
    const etiqueta = pendente();
    rpc.mockResolvedValue({
      data: detalheDe("00000000-0000-4000-8000-00000000000a", {
        status: "aprovada",
      }),
      error: null,
    });
    invoke.mockReturnValueOnce(etiqueta.promessa);

    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000a" />),
    );
    await drenar();

    let promessaEtiqueta!: ReturnType<typeof ficha.gerarEtiquetaReversa>;
    act(() => {
      promessaEtiqueta = ficha.gerarEtiquetaReversa();
    });
    act(() => raiz.unmount());
    const leiturasNoUnmount = contarLeiturasDetalhe();

    await act(async () => {
      etiqueta.resolver({
        data: {
          ok: true,
          codigo_postagem: "PX999BR",
          etiqueta_url: "https://example.com/etiqueta.pdf",
          me_reverse_id: "me-rev-1",
        },
        error: null,
      });
      await promessaEtiqueta;
    });

    expect(toast.success).toHaveBeenCalledWith(
      expect.stringContaining("PX999BR"),
    );
    expect(aoMudar).toHaveBeenCalledTimes(1);
    expect(contarLeiturasDetalhe()).toBe(leiturasNoUnmount);
  });

  it("carregar/recarregar após desmontar não dispara devolucao_detalhe", async () => {
    rpc.mockResolvedValue({
      data: detalheDe("00000000-0000-4000-8000-00000000000a"),
      error: null,
    });
    await act(async () =>
      raiz.render(<SondaFicha id="00000000-0000-4000-8000-00000000000a" />),
    );
    await drenar();

    const recarregarPreso = ficha.recarregar;
    act(() => raiz.unmount());
    const leiturasNoUnmount = contarLeiturasDetalhe();

    await act(async () => {
      await recarregarPreso();
    });

    expect(contarLeiturasDetalhe()).toBe(leiturasNoUnmount);
  });
});

describe("useDevolucoesAdmin — inativação e paginação via lidasRef", () => {
  it("quando ativo vira false: encerra carregando, descarta resposta pendente e bloqueia recarregar/carregarMais", async () => {
    const primeira = pendente();
    rpc.mockReturnValueOnce(primeira.promessa);

    await act(async () => raiz.render(<SondaLista ativo />));
    expect(lista.carregando).toBe(true);

    // Tela foi para segundo plano ou trocou para outro filtro.
    await act(async () => raiz.render(<SondaLista ativo={false} />));
    expect(lista.carregando).toBe(false);

    // Resposta atrasada da consulta antiga é descartada.
    await act(async () => {
      primeira.resolver({
        data: {
          total: 1,
          contagem: { recebida: 1 },
          itens: [linhaDaLista("dev-atrasada")],
        },
        error: null,
      });
    });
    await drenar();
    expect(lista.itens).toEqual([]);
    expect(lista.total).toBe(0);
    expect(lista.carregando).toBe(false);

    // Chamadas manuais enquanto inativo não disparam nova consulta.
    const chamadasAntes = rpc.mock.calls.length;
    act(() => {
      lista.recarregar();
      lista.carregarMais();
    });
    await drenar();
    expect(rpc.mock.calls.length).toBe(chamadasAntes);
    expect(lista.carregando).toBe(false);
  });

  it("desmontar a lista invalida leitura pendente e ignora recarregar tardio", async () => {
    const pendenteLista = pendente();
    rpc.mockReturnValueOnce(pendenteLista.promessa);

    await act(async () => raiz.render(<SondaLista ativo />));
    const recarregarPreso = lista.recarregar;
    act(() => raiz.unmount());

    const chamadasNoUnmount = rpc.mock.calls.length;
    await act(async () => {
      pendenteLista.resolver({
        data: {
          total: 1,
          contagem: { recebida: 1 },
          itens: [linhaDaLista("dev-pos-unmount")],
        },
        error: null,
      });
      recarregarPreso();
    });
    await drenar();
    expect(rpc.mock.calls.length).toBe(chamadasNoUnmount);
  });

  it("carregarMais e recarregar usam lidasRef.current e atualizam por offset + lista.itens.length", async () => {
    const pagina = (inicio: number, qtd: number) =>
      Array.from({ length: qtd }, (_, i) => linhaDaLista(`d-${inicio + i}`));

    rpc.mockImplementation(
      (_nome: string, args: { p_offset: number; p_limite: number }) => {
        if (args.p_offset === 0 && args.p_limite === 50) {
          return Promise.resolve({
            data: {
              total: 150,
              contagem: { recebida: 150 },
              itens: pagina(1, 50),
            },
            error: null,
          });
        }
        if (args.p_offset === 50) {
          return Promise.resolve({
            data: {
              total: 150,
              contagem: { recebida: 150 },
              itens: pagina(51, 50),
            },
            error: null,
          });
        }
        return Promise.resolve({
          data: {
            total: 150,
            contagem: { recebida: 150 },
            itens: pagina(args.p_offset + 1, Math.min(args.p_limite, 50)),
          },
          error: null,
        });
      },
    );

    await act(async () => raiz.render(<SondaLista ativo />));
    await drenar();
    expect(lista.itens).toHaveLength(50);

    // Guarda referências da 1ª renderização (quando o estado `lidas` ainda era 50).
    const carregarMaisDaRender1 = lista.carregarMais;
    const recarregarDaRender1 = lista.recarregar;

    // Avança para a 2ª página (offset 50 -> lidasRef passa para 100).
    await act(async () => {
      lista.carregarMais();
    });
    await drenar();
    expect(lista.itens).toHaveLength(100);

    // Mesmo chamando os callbacks capturados na renderização 1, devem ler `lidasRef.current === 100`.
    rpc.mockClear();
    await act(async () => {
      carregarMaisDaRender1();
    });
    await drenar();
    expect(rpc).toHaveBeenCalledWith(
      "admin_devolucoes_listar",
      expect.objectContaining({ p_offset: 100, p_limite: 50 }),
    );

    rpc.mockClear();
    await act(async () => {
      recarregarDaRender1();
    });
    await drenar();
    expect(rpc).toHaveBeenCalledWith(
      "admin_devolucoes_listar",
      expect.objectContaining({ p_offset: 0, p_limite: 150 }),
    );
  });
});
