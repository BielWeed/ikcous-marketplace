// @vitest-environment jsdom
import { AvisoDeFreteGratis } from "@/components/ui/custom/FreeShippingBlock";
import { AdminFreeShippingCardView } from "@/views/admin/AdminFreeShippingCardView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const estado = vi.hoisted(() => ({
  style: "completo",
  offline: false,
  loaded: true,
  minimo: 150,
  falhou: false,
  entrega: {} as Record<string, unknown>,
  updateConfig: vi.fn(),
}));
vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: {
      freeShippingCardStyle: estado.style,
      freeShippingMin: estado.minimo,
      ...estado.entrega,
    },
    configIndisponivel: estado.falhou,
    isLoaded: estado.loaded,
    updateConfig: estado.updateConfig,
  }),
}));
vi.mock("@/contexts/CartContext", () => ({ useCartContext: () => ({}) }));
vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => estado.offline,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("escolha do card de frete", () => {
  let root: Root;
  let container: HTMLDivElement;
  const dirty = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    estado.style = "completo";
    estado.offline = false;
    estado.loaded = true;
    estado.minimo = 150;
    estado.falhou = false;
    estado.entrega = {};
    estado.updateConfig.mockReset().mockResolvedValue(true);
    container = document.createElement("div");
    root = createRoot(container);
  });
  afterEach(() => act(() => root.unmount()));
  function montar(active = true) {
    act(() =>
      root.render(
        <AdminFreeShippingCardView active={active} onSetDirty={dirty} />,
      ),
    );
  }
  function radio(style: string) {
    return container.querySelector<HTMLInputElement>(
      `input[value="${style}"]`,
    )!;
  }
  function salvar() {
    return [...container.querySelectorAll("button")].find((x) =>
      x.textContent?.includes("Salvar"),
    )!;
  }
  it("começa no estilo salvo com prévias e sem alteração pendente", () => {
    montar();
    expect(radio("completo").checked).toBe(true);
    expect(container.textContent).toContain("129,90 / 150,00");
    expect(salvar().matches(":disabled")).toBe(true);
    expect(dirty).toHaveBeenLastCalledWith(false);
  });
  it("reserva espaço para a barra de baixo (pb-admin), como as outras telas do painel", () => {
    montar();
    const raiz = container.firstElementChild!;
    expect(raiz.classList.contains("pb-admin")).toBe(true);
    expect(raiz.classList.contains("pb-8")).toBe(false);
  });
  it("escolher não grava; salvar envia somente estilo e confirma o estado salvo", async () => {
    montar();
    act(() => radio("compacto").click());
    expect(dirty).toHaveBeenLastCalledWith(true);
    expect(estado.updateConfig).not.toHaveBeenCalled();
    await act(async () => salvar().click());
    expect(estado.updateConfig).toHaveBeenCalledWith(
      { freeShippingCardStyle: "compacto" },
      { silent: true },
    );
    expect(toast.success).toHaveBeenCalledOnce();
    expect(dirty).toHaveBeenLastCalledWith(false);
    expect(salvar().matches(":disabled")).toBe(true);
  });
  it("offline mantém a prévia mas impede gravar", () => {
    estado.offline = true;
    montar();
    act(() => radio("compacto").click());
    expect(container.textContent).toContain("Sem conexão");
    expect(salvar().matches(":disabled")).toBe(true);
    expect(estado.updateConfig).not.toHaveBeenCalled();
  });
  it.each([false, "throw"])(
    "falha %s conserva a escolha pendente e avisa, sem sucesso",
    async (resultado) => {
      if (resultado === false) estado.updateConfig.mockResolvedValue(false);
      else estado.updateConfig.mockRejectedValue(new Error("rede"));
      montar();
      act(() => radio("compacto").click());
      await act(async () => salvar().click());
      expect(toast.error).toHaveBeenCalledOnce();
      expect(toast.success).not.toHaveBeenCalled();
      expect(dirty).toHaveBeenLastCalledWith(true);
      expect(radio("compacto").checked).toBe(true);
      expect(salvar().disabled).toBe(false);
    },
  );
  it("duplo toque só grava uma vez e não deixa escolher durante a gravação", async () => {
    let resolver!: (ok: boolean) => void;
    estado.updateConfig.mockReturnValue(
      new Promise<boolean>((r) => (resolver = r)),
    );
    montar();
    act(() => radio("compacto").click());
    act(() => {
      salvar().click();
      salvar().click();
    });
    expect(estado.updateConfig).toHaveBeenCalledTimes(1);
    expect(radio("completo").matches(":disabled")).toBe(true);
    await act(async () => resolver(true));
  });
  it("configuração tardia não apaga a escolha local; ao voltar sem edição acompanha a loja", () => {
    montar();
    act(() => radio("compacto").click());
    estado.style = "compacto";
    montar();
    expect(radio("compacto").checked).toBe(true);
    expect(dirty).toHaveBeenLastCalledWith(false);
    estado.style = "completo";
    montar();
    expect(radio("completo").checked).toBe(true);
  });
  it("aguarda carregar e não salva quando a tela está inativa", () => {
    estado.loaded = false;
    montar();
    expect(salvar().matches(":disabled")).toBe(true);
    estado.loaded = true;
    montar(false);
    expect(radio("compacto").matches(":disabled")).toBe(true);
  });
  const AVISO =
    "Sem frete grátis por valor de compra na sua região, o card não aparece na loja. Ligue em Entrega e frete.";
  const selo = () =>
    container.querySelector("[data-ajuste-frete-gratis-em-uso]");
  // 0 é a regra desligada; -1 é "por produto", que também não tem card.
  it.each([0, -1])(
    "sem regra por valor (%s) avisa onde ligar e não diz que o card está em uso",
    (minimo) => {
      estado.minimo = minimo;
      montar();
      expect(container.textContent).toContain(AVISO);
      expect(container.textContent).not.toContain("aparece na página inicial");
      expect(selo()).toBeNull();
    },
  );
  it.each([150, 0.01])(
    "com regra por valor (%s) segue dizendo Em uso, sem aviso",
    (minimo) => {
      estado.minimo = minimo;
      montar();
      expect(container.textContent).not.toContain(AVISO);
      expect(container.textContent).toContain("aparece na página inicial");
      expect(selo()?.textContent).toBe("Em uso");
    },
  );
  it.each(["carregando", "falha"])(
    "sem conhecer a regra da loja (%s) não afirma que ela está desligada",
    (situacao) => {
      estado.minimo = 0;
      estado.loaded = situacao !== "carregando";
      estado.falhou = situacao === "falha";
      montar();
      expect(container.textContent).not.toContain(AVISO);
    },
  );
  const SO_RETIRADA =
    "A loja só faz retirada na cidade, então o card não aparece na loja.";
  const retirada = (transportadoras: string[], nacional?: string) => ({
    localDeliveryEnabled: false,
    enabledShippingMethods: transportadoras,
    nationalShippingStrategy: nacional,
  });
  // O card de verdade é o juiz: a tela só pode dizer "Em uso" se ele aparece.
  function cardNaLoja() {
    const loja = document.createElement("div");
    const raiz = createRoot(loja);
    act(() => raiz.render(<AvisoDeFreteGratis cartTotal={0} />));
    const apareceu = loja.childElementCount > 0;
    act(() => raiz.unmount());
    return apareceu;
  }
  it.each([
    ["sem transportadora", retirada([])],
    ["transportadora com outra regra", retirada(["sedex"], "desligado")],
  ])("só retirada, %s: avisa e não diz Em uso", (_caso, entrega) => {
    estado.entrega = entrega;
    montar();
    expect(cardNaLoja()).toBe(false);
    expect(container.textContent).toContain(SO_RETIRADA);
    expect(container.textContent).not.toContain("Ligue em");
    expect(selo()).toBeNull();
  });
  it("só retirada com transportadora na mesma regra segue Em uso", () => {
    estado.entrega = retirada(["sedex"]);
    montar();
    expect(cardNaLoja()).toBe(true);
    expect(container.textContent).not.toContain(SO_RETIRADA);
    expect(selo()?.textContent).toBe("Em uso");
  });
  it("só retirada sem transportadora e sem valor salvo não manda ligar o que não adianta", () => {
    estado.minimo = 0;
    estado.entrega = retirada([]);
    montar();
    expect(container.textContent).toContain(SO_RETIRADA);
    expect(container.textContent).not.toContain("Ligue em");
  });
  it("só retirada com transportadora e nada ligado manda ligar nos dois lados", () => {
    estado.minimo = 0;
    estado.entrega = retirada(["sedex"], "desligado");
    montar();
    expect(container.textContent).toContain(
      "o mesmo valor na sua região e fora da região",
    );
    expect(container.textContent).not.toContain(AVISO);
  });
  it("grátis por valor só fora da região: o aviso fala da sua região, não de retirada", () => {
    estado.minimo = 0;
    estado.entrega = { nationalShippingStrategy: "acima_de_valor" };
    montar();
    expect(cardNaLoja()).toBe(false);
    expect(container.textContent).toContain(AVISO);
    expect(container.textContent).not.toContain(SO_RETIRADA);
  });
});
