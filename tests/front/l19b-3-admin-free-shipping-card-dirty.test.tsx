// @vitest-environment jsdom
import { AdminFreeShippingCardView } from "@/views/admin/AdminFreeShippingCardView";
import { StrictMode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const estado = vi.hoisted(() => ({
  style: "completo",
  offline: false,
  loaded: true,
  updateConfig: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { freeShippingCardStyle: estado.style },
    isLoaded: estado.loaded,
    updateConfig: estado.updateConfig,
    refresh: estado.refresh,
    configIndisponivel: false,
  }),
}));

vi.mock("@/hooks/useOnlineStatus", () => ({
  useOnlineStatus: () => estado.offline,
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// @ts-expect-error flag interna do React
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("AdminFreeShippingCardView — limpeza de onSetDirty sem armadilha de identidade", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    estado.style = "completo";
    estado.offline = false;
    estado.loaded = true;
    estado.updateConfig.mockReset().mockResolvedValue(true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function montar(active: boolean, onSetDirty: (dirty: boolean) => void) {
    act(() =>
      root.render(
        <AdminFreeShippingCardView active={active} onSetDirty={onSetDirty} />,
      ),
    );
  }

  function radio(style: string) {
    return container.querySelector<HTMLInputElement>(
      `input[value="${style}"]`,
    )!;
  }

  it("trocar identidade de onSetDirty enquanto suja não dispara onSetDirty(false)", () => {
    const dirty1 = vi.fn();
    const dirty2 = vi.fn();
    montar(true, dirty1);
    act(() => radio("compacto").click());
    expect(dirty1).toHaveBeenLastCalledWith(true);

    dirty1.mockClear();
    montar(true, dirty2);

    expect(dirty1).not.toHaveBeenCalled();
    expect(dirty2).not.toHaveBeenCalled();
  });

  it("quando active vira false com edição pendente, limpa com onSetDirty(false) (e montar inativo não chama nem no unmount)", () => {
    const dirtyInativo = vi.fn();
    montar(false, dirtyInativo);
    expect(dirtyInativo).not.toHaveBeenCalled();

    act(() => root.unmount());
    expect(dirtyInativo).not.toHaveBeenCalled();
    root = createRoot(container);

    const dirty = vi.fn();
    montar(true, dirty);
    act(() => radio("compacto").click());
    expect(dirty).toHaveBeenLastCalledWith(true);

    dirty.mockClear();
    montar(false, dirty);

    expect(dirty).toHaveBeenCalledTimes(1);
    expect(dirty).toHaveBeenCalledWith(false);
  });

  it("sob StrictMode com active=false não dispara onSetDirty no ciclo simulado nem no unmount", () => {
    const dirtyStrictInativo = vi.fn();
    act(() =>
      root.render(
        <StrictMode>
          <AdminFreeShippingCardView
            active={false}
            onSetDirty={dirtyStrictInativo}
          />
        </StrictMode>,
      ),
    );
    expect(dirtyStrictInativo).not.toHaveBeenCalled();

    act(() => root.unmount());
    expect(dirtyStrictInativo).not.toHaveBeenCalled();
  });

  it("ao desmontar após troca de identidade de onSetDirty, chama a última callback com false", () => {
    const dirty1 = vi.fn();
    const dirty2 = vi.fn();
    montar(true, dirty1);
    act(() => radio("compacto").click());
    expect(dirty1).toHaveBeenLastCalledWith(true);

    dirty1.mockClear();
    montar(true, dirty2);
    expect(dirty1).not.toHaveBeenCalled();
    expect(dirty2).not.toHaveBeenCalled();

    act(() => root.unmount());

    expect(dirty1).not.toHaveBeenCalled();
    expect(dirty2).toHaveBeenCalledTimes(1);
    expect(dirty2).toHaveBeenCalledWith(false);
  });
});
