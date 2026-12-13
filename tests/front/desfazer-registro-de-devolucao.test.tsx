// @vitest-environment jsdom
//
// "Registrei errado" (migration 20261718000000): a loja desfaz o registro de uma
// devolução que ELA abriu e em que nada foi feito. Antes só havia "Reprovar", e
// a cliente lia que o produto dela não foi aceito na inspeção.
import { act, useEffect } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type FichaDaDevolucao,
  useDevolucaoAdmin,
} from "@/hooks/useDevolucoesAdmin";
import {
  instrucaoParaOCliente,
  lerDevolucaoDetalhe,
  marcarDesfeitasPelaLoja,
} from "@/lib/devolucao";
import type { DevolucaoDetalhe, ResumoDevolucao } from "@/types/devolucao";

const { rpc, toast } = vi.hoisted(() => ({
  rpc: vi.fn(),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc,
    functions: { invoke: vi.fn() },
    storage: { from: () => ({ createSignedUrl: vi.fn() }) },
  },
}));

vi.mock("sonner", () => ({ toast }));

const ID = "00000000-0000-4000-8000-00000000000a";

const evento = (
  id: number,
  de: string | null,
  para: string,
  ator: "cliente" | "loja",
) => ({
  id,
  de_status: de,
  para_status: para,
  ator,
  nota: null,
  created_at: "2026-12-13T12:00:00Z",
});

const EVENTOS_DO_REGISTRO = [
  evento(1, null, "solicitada", "loja"),
  evento(2, "solicitada", "aprovada", "loja"),
  evento(3, "aprovada", "recebida", "loja"),
];

const RECEBIDA = {
  id: ID,
  protocolo: "DV261213-AAAA",
  order_id: "pedido-a",
  origem: "loja",
  tipo: "troca",
  motivo: "tamanho_pequeno",
  detalhe: null,
  resolucao_desejada: "troca",
  resolucao_final: null,
  modalidade: "local",
  metodo_retorno: "entrega_na_loja",
  status: "recebida",
  valor_itens: 100,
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
  entregue_em: "2026-12-10T10:00:00Z",
  prazo_ate: "2026-12-20",
  politica: null,
  created_at: "2026-12-13T10:00:00Z",
  aprovada_em: "2026-12-13T10:00:00Z",
  postada_em: null,
  recebida_em: "2026-12-13T10:00:00Z",
  concluida_em: null,
  encerrada_em: null,
  itens: [],
  eventos: EVENTOS_DO_REGISTRO,
  pedido: null,
};

const DESFEITA = {
  ...RECEBIDA,
  status: "cancelada",
  encerrada_em: "2026-12-13T11:00:00Z",
  eventos: [...EVENTOS_DO_REGISTRO, evento(4, "recebida", "cancelada", "loja")],
};

const CANCELADA_PELA_CLIENTE = {
  ...RECEBIDA,
  origem: "cliente",
  status: "cancelada",
  eventos: [
    evento(1, null, "solicitada", "cliente"),
    evento(2, "solicitada", "cancelada", "cliente"),
  ],
};

const detalhe = (linha: unknown): DevolucaoDetalhe => {
  const lido = lerDevolucaoDetalhe(linha);
  if (!lido) throw new Error("fixture inválida");
  return lido;
};

const resumo = (over: Partial<ResumoDevolucao> = {}): ResumoDevolucao => ({
  id: "r-1",
  protocolo: "DV261201-BBBB",
  status: "cancelada",
  tipo: "troca",
  resolucao_desejada: "troca",
  metodo_retorno: "entrega_na_loja",
  valor_itens: 50,
  created_at: "2026-12-01T10:00:00Z",
  ...over,
});

let raiz: Root;
let hospedeiro: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  rpc.mockReset();
  rpc.mockResolvedValue({ data: null, error: null });
  hospedeiro = document.createElement("div");
  document.body.appendChild(hospedeiro);
  raiz = createRoot(hospedeiro);
});

afterEach(() => {
  act(() => raiz.unmount());
  hospedeiro.remove();
  vi.unstubAllGlobals();
});

const consultar = (ids: string[]) =>
  rpc("devolucoes_desfeitas_pela_loja", { p_ids: ids });

const texto = () => (hospedeiro.textContent ?? "").replace(/\s+/g, " ");

const botao = (rotulo: string) =>
  Array.from(hospedeiro.querySelectorAll("button")).find(
    (b) => (b.textContent ?? "").replace(/\s+/g, " ").trim() === rotulo,
  );

async function clicar(el: HTMLElement | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    el?.click();
    await Promise.resolve();
  });
}

describe("o que a cliente lê num registro desfeito", () => {
  it("a orientação sai do ator do cancelamento, nunca 'Você cancelou'", () => {
    const frase = instrucaoParaOCliente(detalhe(DESFEITA), {});
    expect(frase).toContain("A loja desfez este registro");
    expect(frase).not.toMatch(/Você cancelou|inspeção|aceito/);
  });

  it("controle: o cancelamento feito pela própria cliente segue igual", () => {
    expect(instrucaoParaOCliente(detalhe(CANCELADA_PELA_CLIENTE), {})).toBe(
      "Você cancelou esta devolução.",
    );
  });

  it("o cartão diz que a loja desfez, sem linha do tempo nem valores", async () => {
    const { DevolucaoDoPedidoCard } = await import(
      "@/components/devolucao/DevolucaoDoPedidoCard"
    );
    await act(async () => {
      raiz.render(
        <DevolucaoDoPedidoCard
          atual={detalhe(DESFEITA)}
          anteriores={[resumo({ desfeita_pela_loja: true })]}
          enderecoDaLoja={null}
          horarioDaLoja={null}
          onCancelar={vi.fn()}
          onInformarEnvio={vi.fn()}
        />,
      );
      await Promise.resolve();
    });
    expect(texto()).toContain("Registro desfeito pela loja");
    expect(texto()).toContain("DV261213-AAAA");
    expect(texto()).toContain("Desfeita pela loja");
    expect(texto()).not.toMatch(/Você cancelou|cancelada|inspeção|aceito/i);
    expect(hospedeiro.querySelector('[aria-label="Andamento"]')).toBeNull();
    expect(botao("Cancelar devolução")).toBeUndefined();
  });
});

describe("leitura das listas", () => {
  it("o detalhe diz quem abriu; banco sem a coluna vale como cliente", () => {
    expect(detalhe(RECEBIDA).origem).toBe("loja");
    expect(detalhe({ ...RECEBIDA, origem: undefined }).origem).toBe("cliente");
  });

  it("sem linha cancelada não pergunta nada ao banco", async () => {
    const linhas = [resumo({ status: "recebida" })];
    expect(await marcarDesfeitasPelaLoja(linhas, consultar)).toEqual(linhas);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("marca só as canceladas que a loja desfez", async () => {
    rpc.mockResolvedValue({ data: ["r-1"], error: null });
    const lidas = await marcarDesfeitasPelaLoja(
      [
        resumo(),
        resumo({ id: "r-2" }),
        resumo({ id: "r-3", status: "concluida" }),
      ],
      consultar,
    );
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("devolucoes_desfeitas_pela_loja", {
      p_ids: ["r-1", "r-2"],
    });
    expect(lidas.map((l) => l.desfeita_pela_loja === true)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it.each([
    [
      "banco sem a função",
      () => Promise.resolve({ data: null, error: { code: "PGRST202" } }),
    ],
    ["rede caída", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["resposta torta", () => Promise.resolve({ data: {}, error: null })],
  ])("%s não derruba a lista", async (_nome, resposta) => {
    rpc.mockImplementation(resposta);
    const linhas = [resumo()];
    expect(await marcarDesfeitasPelaLoja(linhas, consultar)).toEqual(linhas);
  });
});

function fichaFalsa(
  d: DevolucaoDetalhe,
  desfazerRegistro = vi.fn().mockResolvedValue(true),
): FichaDaDevolucao {
  return {
    detalhe: d,
    fotos: new Map(),
    carregando: false,
    erro: false,
    naoEncontrada: false,
    emVoo: null,
    recarregar: vi.fn(),
    aprovar: vi.fn(),
    recusar: vi.fn(),
    marcarEmTransito: vi.fn(),
    marcarRecebida: vi.fn(),
    gerarEtiquetaReversa: vi.fn(),
    avisoDaEtiqueta: null,
    liberarVinculoReverso: vi.fn(),
    concluir: vi.fn(),
    registrarReembolsoPorFora: vi.fn(),
    reprovar: vi.fn(),
    desfazerRegistro,
  };
}

async function abrirAcoes(ficha: FichaDaDevolucao) {
  const { AcoesDaDevolucao } = await import(
    "@/components/admin/devolucoes/AcoesDaDevolucao"
  );
  await act(async () => {
    raiz.render(
      <AcoesDaDevolucao
        ficha={ficha}
        detalhe={ficha.detalhe as DevolucaoDetalhe}
        onSujoMudou={vi.fn()}
      />,
    );
    await Promise.resolve();
  });
}

const confirmacao = () =>
  hospedeiro.querySelector('[data-testid="confirmar-desfazer-registro"]');

describe("botão 'Registrei errado' no painel", () => {
  it("pede confirmação, avisa do prazo e só grava no Confirmar", async () => {
    const desfazer = vi.fn().mockResolvedValue(true);
    await abrirAcoes(fichaFalsa(detalhe(RECEBIDA), desfazer));
    await clicar(botao("Registrei errado"));
    expect(confirmacao()?.textContent).toMatch(/prazo.*data de hoje/);
    expect(desfazer).not.toHaveBeenCalled();
    await clicar(botao("Desfazer registro"));
    expect(desfazer).toHaveBeenCalledTimes(1);
  });

  it("Cancelar fecha a confirmação sem gravar", async () => {
    const desfazer = vi.fn().mockResolvedValue(true);
    await abrirAcoes(fichaFalsa(detalhe(RECEBIDA), desfazer));
    await clicar(botao("Registrei errado"));
    await clicar(botao("Cancelar"));
    expect(confirmacao()).toBeNull();
    expect(desfazer).not.toHaveBeenCalled();
  });

  it.each([
    ["aberta pela cliente", { ...RECEBIDA, origem: "cliente" }],
    ["já concluída", { ...RECEBIDA, status: "concluida" }],
    ["já desfeita", DESFEITA],
  ])("não aparece em devolução %s", async (_nome, linha) => {
    await abrirAcoes(fichaFalsa(detalhe(linha)));
    expect(botao("Registrei errado")).toBeUndefined();
  });
});

describe("useDevolucaoAdmin.desfazerRegistro", () => {
  let leitura: FichaDaDevolucao;
  function Sonda() {
    const lida = useDevolucaoAdmin(ID);
    useEffect(() => {
      leitura = lida;
    });
    return null;
  }

  async function montar(resposta: { data: unknown; error: unknown }) {
    rpc.mockImplementation((nome: string) =>
      Promise.resolve(
        nome === "admin_devolucao_desfazer_registro"
          ? resposta
          : { data: RECEBIDA, error: null },
      ),
    );
    await act(async () => raiz.render(<Sonda />));
    let ok = false;
    await act(async () => {
      ok = await leitura.desfazerRegistro();
    });
    return ok;
  }

  const leiturasDaFicha = () =>
    rpc.mock.calls.filter(([nome]) => nome === "devolucao_detalhe").length;

  it("chama a porta do banco com a devolução aberta e relê a ficha", async () => {
    const ok = await montar({
      data: { id: ID, status: "cancelada", ja_desfeita: false },
      error: null,
    });
    expect(ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("admin_devolucao_desfazer_registro", {
      p_id: ID,
    });
    expect(toast.success).toHaveBeenCalledWith(
      "Registro desfeito. Pode registrar de novo na ficha do pedido.",
    );
    expect(leiturasDaFicha()).toBe(2);
  });

  it("segundo toque (outro aparelho) diz que já estava desfeito", async () => {
    const ok = await montar({
      data: { id: ID, status: "cancelada", ja_desfeita: true },
      error: null,
    });
    expect(ok).toBe(true);
    expect(toast.info).toHaveBeenCalledWith(
      "Esse registro já estava desfeito.",
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("se a conclusão chegou antes, mostra a recusa do banco e relê", async () => {
    const frase =
      "Já foi feita outra coisa nesta devolução depois do registro. Não dá mais para desfazer.";
    const ok = await montar({
      data: null,
      error: { code: "22023", message: frase },
    });
    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledWith(frase);
    expect(leiturasDaFicha()).toBe(2);
  });
});

describe("no painel o desfeito não se confunde com o cancelado", () => {
  it("o selo diz 'Desfeita pela loja'", async () => {
    const { SeloDoStatus } = await import(
      "@/components/admin/devolucoes/SelosDaDevolucao"
    );
    await act(async () =>
      raiz.render(
        <>
          <SeloDoStatus status="cancelada" desfeita />
          <SeloDoStatus status="cancelada" />
        </>,
      ),
    );
    const selos = Array.from(hospedeiro.querySelectorAll("span")).map(
      (s) => s.textContent,
    );
    expect(selos).toEqual(["Desfeita pela loja", "Cancelada"]);
  });
});
