// @vitest-environment jsdom
//
// Lote T38-Front-A (T38-01 — ALTO): falha terminal do envio (`podeTentarDeNovo`,
// `precisaEntrarDeNovo`) mora no estado da máquina (não em estado local do
// FechamentoDaVenda) para sobreviver à ida ao cupom e volta ao fechamento,
// inclusive quando o envio falha enquanto FechamentoDaVenda está desmontado;
// CupomDaVenda exibe banner `role="alert"` quando `estado.erro` está preenchido
// (com destaque extra quando `talvezGravada` é true); `blur` sem edição não
// destrava `23505`/`42501`; `falhaDoEnvio` nunca vai ao `localStorage`.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { rpcMock, invokeMock, fromMock, tentativasRef } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  invokeMock: vi.fn(),
  fromMock: vi.fn(),
  tentativasRef: {
    fila: [] as Array<() => Promise<{ data: unknown; error: unknown }>>,
  },
}));

vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    rpc: rpcMock,
    from: fromMock,
    functions: { invoke: invokeMock },
  },
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({ config: { storeName: "Loja Teste" } }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "lojista-1" }, isAdmin: true }),
}));

import { CupomDaVenda } from "@/components/admin/pdv/CupomDaVenda";
import {
  type EstadoDaVenda,
  type ItemDoCupom,
  estadoInicialDaVenda,
  lerRascunho,
  reducerDaVenda,
  serializarRascunho,
} from "@/hooks/useVendaPresencial";
import { MENSAGEM_DE_REDE_DA_VENDA } from "@/lib/erro-da-venda-presencial";
import { AdminPdvView } from "@/views/admin/AdminPdvView";

const ITEM: ItemDoCupom = {
  chave: "produto-1::",
  productId: "produto-1",
  variantId: null,
  nome: "Camiseta Lisa",
  variacao: null,
  preco: 39.9,
  quantidade: 2,
  estoque: 10,
  imagem: "",
};

const CHAVE_DO_RASCUNHO = "admin_pdv_venda_draft:lojista-1";

function botao(
  raizDom: ParentNode,
  texto: string,
): HTMLButtonElement | undefined {
  return [...raizDom.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(texto),
  ) as HTMLButtonElement | undefined;
}

function botaoPorAria(
  raizDom: ParentNode,
  rotulo: string,
): HTMLButtonElement | undefined {
  return (
    raizDom.querySelector<HTMLButtonElement>(
      `button[aria-label="${rotulo}"]`,
    ) ?? undefined
  );
}

async function avancar(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(0);
  });
}

function digitarInput(id: string, valor: string): void {
  const el = document.getElementById(id) as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(el, valor);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("T38-01 — falha terminal sobrevive à troca de etapa e CupomDaVenda mostra erro", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    tentativasRef.fila = [];
    rpcMock.mockReset();
    rpcMock.mockImplementation(async (nome: string) => {
      if (nome === "registrar_venda_presencial") {
        const proxima = tentativasRef.fila.shift();
        if (!proxima) throw new Error("sem resposta configurada");
        return proxima();
      }
      throw new Error(`RPC inesperada: ${nome}`);
    });
    invokeMock.mockReset();
    invokeMock.mockResolvedValue({ data: { ok: true }, error: null });
    fromMock.mockReset();

    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function abrirNoFechamento(
    extra: Partial<EstadoDaVenda> = {},
  ): Promise<void> {
    localStorage.setItem(
      CHAVE_DO_RASCUNHO,
      serializarRascunho({
        ...estadoInicialDaVenda(() => "chave-t38-01"),
        etapa: "fechamento",
        itens: [ITEM],
        pagamento: "cash",
        ...extra,
      }),
    );
    await act(async () => {
      raiz.render(<AdminPdvView onNavigate={vi.fn()} />);
    });
    await avancar();
  }

  it("falha 23505 -> voltar ao cupom mostra banner role=alert -> voltar ao fechamento mantém Registrar travado e 'Começar uma venda nova'", async () => {
    tentativasRef.fila = [
      () =>
        Promise.resolve({
          data: null,
          error: { code: "23505", message: "duplicate key" },
        }),
    ];
    await abrirNoFechamento();

    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeDefined();

    // Volta ao cupom (desmonta FechamentoDaVenda).
    await act(async () => {
      botaoPorAria(hospedeiro, "Voltar à venda")!.click();
    });
    await avancar();

    const alertaCupom = hospedeiro.querySelector('.pdv-cupom [role="alert"]');
    expect(alertaCupom).not.toBeNull();
    expect(alertaCupom!.textContent).toContain(
      "Não foi possível registrar a venda",
    );
    expect(alertaCupom!.textContent).toContain(
      "Esta venda não foi registrada. Toque em Começar uma venda nova e registre de novo.",
    );

    // Volta ao fechamento (remonta FechamentoDaVenda): continua travado!
    await act(async () => {
      botao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeDefined();
  });

  it("sessão vencida (PGRST301) -> voltar ao cupom e voltar ao fechamento mantém 'Saia e entre de novo na conta.' e trava", async () => {
    tentativasRef.fila = [
      () =>
        Promise.resolve({
          data: null,
          error: { code: "PGRST301", message: "JWT expired" },
        }),
    ];
    await abrirNoFechamento();

    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();

    // Volta ao cupom
    await act(async () => {
      botaoPorAria(hospedeiro, "Voltar à venda")!.click();
    });
    await avancar();

    const alertaCupom = hospedeiro.querySelector('.pdv-cupom [role="alert"]');
    expect(alertaCupom).not.toBeNull();
    expect(alertaCupom!.textContent).toContain("Sua sessão expirou.");
    expect(alertaCupom!.textContent).toContain(
      "Saia e entre de novo na conta.",
    );

    // Volta ao fechamento
    await act(async () => {
      botao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeDefined();
    expect(
      hospedeiro.querySelector('.pdv-checkout-body [role="alert"]')
        ?.textContent,
    ).toContain("Saia e entre de novo na conta.");
  });

  it("enquanto enviando=true, Voltar à venda fica travado; ao falhar com 42501, voltar ao cupom exibe alerta e retornar ao fechamento mantém trava e aviso", async () => {
    let responder!: (r: { data: unknown; error: unknown }) => void;
    tentativasRef.fila = [
      () =>
        new Promise((resolve) => {
          responder = resolve;
        }),
    ];
    await abrirNoFechamento();

    // Inicia envio: "Voltar à venda" fica desabilitado até o servidor responder.
    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(botaoPorAria(hospedeiro, "Voltar à venda")!.disabled).toBe(true);

    // A resposta 42501 chega: destrava "Voltar à venda" e mantém a falha terminal.
    await act(async () => {
      responder({
        data: null,
        error: { code: "42501", message: "Acesso negado" },
      });
    });
    await avancar();

    expect(botaoPorAria(hospedeiro, "Voltar à venda")!.disabled).toBe(false);
    await act(async () => {
      botaoPorAria(hospedeiro, "Voltar à venda")!.click();
    });
    await avancar();

    const alertaCupom = hospedeiro.querySelector('.pdv-cupom [role="alert"]');
    expect(alertaCupom).not.toBeNull();
    expect(alertaCupom!.textContent).toContain("Acesso negado");
    expect(alertaCupom!.textContent).toContain(
      "Saia e entre de novo na conta.",
    );

    // Volta ao fechamento: continua travado com "Começar uma venda nova" e aviso de conta.
    await act(async () => {
      botao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeDefined();
    expect(
      hospedeiro.querySelector('.pdv-checkout-body [role="alert"]')
        ?.textContent,
    ).toContain("Saia e entre de novo na conta.");

    // E na máquina, se a resposta 42501 chegar na etapa "cupom", falhaDoEnvio
    // e o aviso continuam preservados e exibidos no CupomDaVenda.
    const noCupomEnviando = reducerDaVenda(
      {
        ...estadoInicialDaVenda(() => "chave-42501-cupom"),
        etapa: "cupom",
        itens: [ITEM],
        pagamento: "cash",
        enviando: true,
      },
      {
        tipo: "envio_falhou",
        mensagem: "Acesso negado",
        efeito: "mantem",
        podeTentarDeNovo: false,
        precisaEntrarDeNovo: true,
      },
    );
    expect(noCupomEnviando.falhaDoEnvio).toEqual({
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: true,
    });
  });

  it("CupomDaVenda destaca alerta quando talvezGravada === true (dúvida da rede)", async () => {
    const estadoComDuvida: EstadoDaVenda = {
      ...estadoInicialDaVenda(() => "chave-duvida"),
      etapa: "cupom",
      itens: [ITEM],
      erro: MENSAGEM_DE_REDE_DA_VENDA,
      talvezGravada: true,
    };

    await act(async () => {
      raiz.render(
        <CupomDaVenda
          estado={estadoComDuvida}
          despachar={vi.fn()}
          subtotal={79.8}
          onNavigate={vi.fn()}
          feedback={null}
        />,
      );
    });

    const alerta = hospedeiro.querySelector('[role="alert"]');
    expect(alerta).not.toBeNull();
    expect(alerta!.className).toContain("pdv-notice-red");
    expect(alerta!.textContent).toContain(
      "Não sabemos se a venda foi registrada",
    );
    expect(alerta!.textContent).toContain(MENSAGEM_DE_REDE_DA_VENDA);
    expect(alerta!.textContent).toContain(
      "Se a venda já foi registrada e não foi anulada, reenviar o mesmo cupom sem limpar a tela pode recuperar o recibo.",
    );
  });

  it("blur sem editar desconto/motivo (inclusive 0.1 + 0.2) e clique no mesmo pagamento NÃO destravam 23505; mudar de verdade destrava", async () => {
    tentativasRef.fila = [
      () =>
        Promise.resolve({
          data: null,
          error: { code: "23505", message: "duplicate key" },
        }),
    ];
    await abrirNoFechamento({
      pagamento: "cash",
      desconto: 0.1 + 0.2,
      motivoDoDesconto: "Fidelidade",
    });

    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeDefined();

    // Focus + blur sem editar desconto nem motivo, e clicar novamente em "Dinheiro".
    const campoDesconto = document.getElementById(
      "desconto-da-venda",
    ) as HTMLInputElement;
    const campoMotivo = document.getElementById(
      "motivo-do-desconto",
    ) as HTMLInputElement;
    await act(async () => {
      campoDesconto.focus();
      campoDesconto.blur();
      campoMotivo.focus();
      campoMotivo.blur();
      botao(hospedeiro, "Dinheiro")!.click();
    });
    await avancar();

    // Continua travado!
    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeDefined();

    // Agora edita o motivo de verdade -> destrava!
    await act(async () => {
      digitarInput("motivo-do-desconto", "Mostruário");
    });
    await avancar(0);

    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(false);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeUndefined();
  });

  it("rascunho em localStorage nunca persiste falhaDoEnvio e sempre reidrata como null", () => {
    const base = estadoInicialDaVenda(() => "chave-rascunho");
    const aposFalha = reducerDaVenda(
      { ...base, itens: [ITEM], pagamento: "cash" },
      {
        tipo: "envio_falhou",
        mensagem: "Sessão vencida",
        efeito: "mantem",
        podeTentarDeNovo: false,
        precisaEntrarDeNovo: true,
      },
    );

    expect(aposFalha.falhaDoEnvio).toEqual({
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: true,
    });

    const serializado = serializarRascunho(aposFalha, Date.now());
    const json = JSON.parse(serializado) as Record<string, unknown>;
    expect("falhaDoEnvio" in json).toBe(false);

    const lido = lerRascunho(serializado, Date.now());
    expect(lido).not.toBeNull();
    expect(lido!.falhaDoEnvio).toBeNull();

    // Mesmo um rascunho adulterado no disco com falhaDoEnvio é reidratado como null.
    const adulterado = JSON.stringify({
      ...json,
      falhaDoEnvio: { podeTentarDeNovo: false, precisaEntrarDeNovo: true },
    });
    expect(lerRascunho(adulterado, Date.now())?.falhaDoEnvio).toBeNull();
  });

  it("envio_falhou sem campos opcionais usa defaults (podeTentarDeNovo: true, precisaEntrarDeNovo: false) e transições de saída limpam falhaDoEnvio", () => {
    const base: EstadoDaVenda = {
      ...estadoInicialDaVenda(() => "chave-defaults"),
      itens: [ITEM],
      pagamento: "cash",
    };

    const comDefaults = reducerDaVenda(base, {
      tipo: "envio_falhou",
      mensagem: "Falha genérica",
      efeito: "mantem",
    });
    expect(comDefaults.falhaDoEnvio).toEqual({
      podeTentarDeNovo: true,
      precisaEntrarDeNovo: false,
    });

    const terminal = reducerDaVenda(base, {
      tipo: "envio_falhou",
      mensagem: "Chave usada",
      efeito: "mantem",
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: true,
    });
    expect(
      reducerDaVenda(terminal, { tipo: "envio_iniciado" }).falhaDoEnvio,
    ).toBeNull();
    expect(
      reducerDaVenda(terminal, { tipo: "cupom_limpo", novaChave: "chave-2" })
        .falhaDoEnvio,
    ).toBeNull();
    expect(
      reducerDaVenda(terminal, {
        tipo: "venda_registrada",
        recibo: {
          orderId: "ped-1",
          numero: "PED001",
          criadoEm: "2026-12-03T12:00:00.000Z",
          total: 79.8,
          subtotal: 79.8,
          desconto: 0,
          pagamento: "cash",
          cliente: { tipo: "sem_cliente" },
          itens: [ITEM],
          jaExistia: false,
        },
      }).falhaDoEnvio,
    ).toBeNull();

    const comReciboDivergenteAnulado: EstadoDaVenda = {
      ...terminal,
      etapa: "recibo",
      recibo: {
        orderId: "ped-2",
        numero: "PED002",
        criadoEm: "2026-12-03T12:00:00.000Z",
        total: 39.9,
        subtotal: 39.9,
        desconto: 0,
        pagamento: "cash",
        cliente: { tipo: "sem_cliente" },
        itens: [{ ...ITEM, quantidade: 1 }],
        jaExistia: true,
        anulada: true,
        divergenciaComATela: {
          totalDaTela: 79.8,
          unidadesDaTela: 2,
          pagamentoDaTela: "cash",
        },
      },
    };
    expect(
      reducerDaVenda(comReciboDivergenteAnulado, {
        tipo: "cupom_refeito_com_a_tela",
        novaChave: "chave-3",
      }).falhaDoEnvio,
    ).toBeNull();

    const comReciboDivergenteAtivo: EstadoDaVenda = {
      ...comReciboDivergenteAnulado,
      recibo: {
        ...comReciboDivergenteAnulado.recibo!,
        anulada: false,
      },
    };
    expect(
      reducerDaVenda(comReciboDivergenteAtivo, {
        tipo: "diferenca_vendida_em_cupom_novo",
        novaChave: "chave-4",
      }).falhaDoEnvio,
    ).toBeNull();
  });

  it("cenário 1 (sem estado zumbi): após falha 23505, alterar quantidade ou remover/adicionar item limpa falhaDoEnvio (e no-op preserva)", async () => {
    // 1a) Fluxo real na tela: 23505 -> voltar ao cupom -> diminuir quantidade -> voltar ao fechamento.
    tentativasRef.fila = [
      () =>
        Promise.resolve({
          data: null,
          error: { code: "23505", message: "duplicate key" },
        }),
    ];
    await abrirNoFechamento();

    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeDefined();

    await act(async () => {
      botaoPorAria(hospedeiro, "Voltar à venda")!.click();
    });
    await avancar();
    await act(async () => {
      botaoPorAria(hospedeiro, "Diminuir quantidade de Camiseta Lisa")!.click();
    });
    await avancar();
    await act(async () => {
      botao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    // Sem erro na tela: não pode ficar botão travado nem "Começar uma venda nova" órfão.
    expect(
      hospedeiro.querySelector('.pdv-checkout-body [role="alert"]'),
    ).toBeNull();
    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(false);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeUndefined();

    // 1b) Reducer: remoção, adição real e controles de no-op.
    const terminal = reducerDaVenda(
      {
        ...estadoInicialDaVenda(() => "chave-c1"),
        itens: [ITEM],
        pagamento: "cash",
      },
      {
        tipo: "envio_falhou",
        mensagem: "Esta venda não foi registrada.",
        efeito: "mantem",
        podeTentarDeNovo: false,
        precisaEntrarDeNovo: false,
      },
    );

    // Remover chave inexistente (no-op) preserva falhaDoEnvio e erro.
    const aposNoOpRemocao = reducerDaVenda(terminal, {
      tipo: "item_removido",
      chave: "inexistente::",
    });
    expect(aposNoOpRemocao.falhaDoEnvio).toEqual(terminal.falhaDoEnvio);
    expect(aposNoOpRemocao.erro).toBe(terminal.erro);

    // Remover item existente limpa falhaDoEnvio e erro.
    const aposRemover = reducerDaVenda(terminal, {
      tipo: "item_removido",
      chave: ITEM.chave,
    });
    expect(aposRemover.falhaDoEnvio).toBeNull();
    expect(aposRemover.erro).toBeNull();

    // -1 na última unidade limpa falhaDoEnvio e erro.
    const comUm = { ...terminal, itens: [{ ...ITEM, quantidade: 1 }] };
    const aposZerar = reducerDaVenda(comUm, {
      tipo: "quantidade_alterada",
      chave: ITEM.chave,
      delta: -1,
    });
    expect(aposZerar.itens).toHaveLength(0);
    expect(aposZerar.falhaDoEnvio).toBeNull();
    expect(aposZerar.erro).toBeNull();

    // Adicionar item que estoura estoque (aviso, não entrou) preserva falhaDoEnvio.
    const noTeto = { ...terminal, itens: [{ ...ITEM, quantidade: 10 }] };
    const aposEstourar = reducerDaVenda(noTeto, {
      tipo: "item_adicionado_manualmente",
      item: { ...ITEM, quantidade: 1, estoque: 10 },
      em: 1000,
    });
    expect(aposEstourar.aviso?.tipo).toBe("esgotado");
    expect(aposEstourar.falhaDoEnvio).toEqual(terminal.falhaDoEnvio);

    // Adicionar item válido (entrarItemNoCupom) limpa falhaDoEnvio e erro antigo.
    const aposEntrar = reducerDaVenda(terminal, {
      tipo: "item_adicionado_manualmente",
      item: {
        ...ITEM,
        chave: "produto-2::",
        productId: "produto-2",
        nome: "Boné",
        quantidade: 1,
      },
      em: 1000,
    });
    expect(aposEntrar.itens).toHaveLength(2);
    expect(aposEntrar.falhaDoEnvio).toBeNull();
    expect(aposEntrar.erro).toBeNull();
  });

  it("cenário 2 (sem contradição em talvezGravada): rede + PGRST301 + quantidade_alterada limpa falhaDoEnvio e mantém só aviso de rede", async () => {
    tentativasRef.fila = [
      () => Promise.reject(new TypeError("Failed to fetch")),
      () =>
        Promise.resolve({
          data: null,
          error: { code: "PGRST301", message: "JWT expired" },
        }),
    ];
    await abrirNoFechamento();

    // Tentativa 1: perde a rede -> talvezGravada = true.
    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    // Tentativa 2: PGRST301 -> falhaDoEnvio = { podeTentarDeNovo: false, precisaEntrarDeNovo: true }.
    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
    expect(
      hospedeiro.querySelector('.pdv-checkout-body [role="alert"]')
        ?.textContent,
    ).toContain("Saia e entre de novo na conta.");

    // Volta ao cupom e reduz quantidade: erro vira frase de rede, falhaDoEnvio é limpa.
    await act(async () => {
      botaoPorAria(hospedeiro, "Voltar à venda")!.click();
    });
    await avancar();
    await act(async () => {
      botaoPorAria(hospedeiro, "Diminuir quantidade de Camiseta Lisa")!.click();
    });
    await avancar();

    const alertaCupom = hospedeiro.querySelector('.pdv-cupom [role="alert"]');
    expect(alertaCupom).not.toBeNull();
    expect(alertaCupom!.textContent).toContain(
      "Não sabemos se a venda foi registrada",
    );
    expect(alertaCupom!.textContent).toContain(MENSAGEM_DE_REDE_DA_VENDA);
    expect(alertaCupom!.textContent).not.toContain(
      "Saia e entre de novo na conta.",
    );

    // Volta ao fechamento: aviso de rede coerente, sem frase de sessão nem botão travado.
    await act(async () => {
      botao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    const alertaFechamento = hospedeiro.querySelector(
      '.pdv-checkout-body [role="alert"]',
    );
    expect(alertaFechamento).not.toBeNull();
    expect(alertaFechamento!.textContent).toContain(MENSAGEM_DE_REDE_DA_VENDA);
    expect(alertaFechamento!.textContent).not.toContain(
      "Saia e entre de novo na conta.",
    );
    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(false);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeUndefined();
  });

  it("cenário 3 (cliente_definido após 22023): mesmo cliente mantém trava; trocar ou remover cliente limpa falhaDoEnvio e destrava", async () => {
    const clienteCadastrado = {
      tipo: "cadastrado" as const,
      userId: "user-1",
      nome: "Maria",
      whatsapp: "11999990000",
    };

    // 3a) Reducer: mesmo cliente (no-op) mantém trava; trocar/remover limpa falhaDoEnvio (e preserva dúvida de rede se aberta).
    const apos22023 = reducerDaVenda(
      {
        ...estadoInicialDaVenda(() => "chave-c3"),
        itens: [ITEM],
        pagamento: "cash",
        cliente: clienteCadastrado,
      },
      {
        tipo: "envio_falhou",
        mensagem: "Cliente não encontrado.",
        efeito: "fecha",
        podeTentarDeNovo: false,
        precisaEntrarDeNovo: false,
      },
    );

    const mesmoCliente = reducerDaVenda(apos22023, {
      tipo: "cliente_definido",
      cliente: { ...clienteCadastrado },
    });
    expect(mesmoCliente.falhaDoEnvio).toEqual({
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: false,
    });
    expect(mesmoCliente.erro).toBe("Cliente não encontrado.");

    const clienteTrocado = reducerDaVenda(apos22023, {
      tipo: "cliente_definido",
      cliente: {
        tipo: "avulso",
        nome: "Ana",
        whatsapp: "11988887777",
      },
    });
    expect(clienteTrocado.falhaDoEnvio).toBeNull();
    expect(clienteTrocado.erro).toBeNull();

    const clienteRemovido = reducerDaVenda(apos22023, {
      tipo: "cliente_definido",
      cliente: { tipo: "sem_cliente" },
    });
    expect(clienteRemovido.falhaDoEnvio).toBeNull();
    expect(clienteRemovido.erro).toBeNull();

    // Com dúvida de rede aberta, trocar cliente limpa falhaDoEnvio mas mantém a frase de rede.
    const comDuvida = { ...apos22023, talvezGravada: true };
    const trocadoComDuvida = reducerDaVenda(comDuvida, {
      tipo: "cliente_definido",
      cliente: { tipo: "sem_cliente" },
    });
    expect(trocadoComDuvida.falhaDoEnvio).toBeNull();
    expect(trocadoComDuvida.erro).toBe(MENSAGEM_DE_REDE_DA_VENDA);

    // 3b) Fluxo real na tela: 22023 "Cliente não encontrado." -> voltar ao cupom -> Cliente -> Sem cliente -> Fechar venda destravado.
    tentativasRef.fila = [
      () =>
        Promise.resolve({
          data: null,
          error: { code: "22023", message: "Cliente não encontrado." },
        }),
    ];
    await abrirNoFechamento({ cliente: clienteCadastrado });

    await act(async () => {
      botao(hospedeiro, "Registrar venda")!.click();
    });
    await avancar();
    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(true);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeDefined();

    await act(async () => {
      botaoPorAria(hospedeiro, "Voltar à venda")!.click();
    });
    await avancar();
    await act(async () => {
      botao(hospedeiro, "Cliente: Maria")!.click();
    });
    await avancar();
    // Venda com cliente: o botão diz "Tirar cliente" e vale com um toque.
    await act(async () => {
      botao(hospedeiro, "Tirar cliente")!.click();
    });
    await avancar();
    await act(async () => {
      botao(hospedeiro, "Fechar venda")!.click();
    });
    await avancar();

    expect(botao(hospedeiro, "Registrar venda")!.disabled).toBe(false);
    expect(botao(hospedeiro, "Começar uma venda nova")).toBeUndefined();
  });
});
