// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { updateConfig, toast } = vi.hoisted(() => ({
  updateConfig: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: { id: "admin-a" },
    session: { user: { id: "admin-a" } },
    isAdmin: true,
    adminStatus: "admin",
  }),
}));

vi.mock("@/lib/env-valores", () => ({
  lerSupabaseUrl: () => "https://abcdefghijklmnopqrst.supabase.co",
  lerChaveSupabase: () => "sb_publishable_synthetic",
}));

vi.mock("@/contexts/StoreContext", () => ({
  useStore: () => ({
    config: { businessHours: "Seg-Sáb: 9h às 18h" },
    isLoaded: true,
    updateConfig,
  }),
}));

vi.mock("sonner", () => ({ toast }));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("BusinessHoursSection — duplo clique e botão standalone com horário inválido", () => {
  let raiz: Root;
  let hospedeiro: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    hospedeiro = document.createElement("div");
    document.body.appendChild(hospedeiro);
    raiz = createRoot(hospedeiro);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    hospedeiro.remove();
    vi.restoreAllMocks();
  });

  function digitarHorario(valor: string) {
    const campo = hospedeiro.querySelector(
      "#store-business-hours",
    ) as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  }

  const botaoSalvarHorario = () =>
    [...hospedeiro.querySelectorAll("button")].find((b) =>
      /Salvar horário|Salvando…/.test(b.textContent?.trim() ?? ""),
    ) as HTMLButtonElement;

  it("duplo clique síncrono no botão standalone dispara 1 única chamada a updateConfig", async () => {
    const pendente = deferred<boolean>();
    updateConfig.mockReturnValue(pendente.promise);

    const { BusinessHoursSection } = await import(
      "@/components/admin/settings/BusinessHoursSection"
    );
    await act(async () => {
      raiz.render(
        <BusinessHoursSection active={true} onDirtyChange={vi.fn()} />,
      );
    });

    await act(async () => {
      digitarHorario("Ter a Sáb, 10h às 19h");
    });

    const botao = botaoSalvarHorario();
    expect(botao.disabled).toBe(false);

    await act(async () => {
      botao.click();
      botao.click();
    });

    expect(updateConfig).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendente.resolve(true);
      await Promise.resolve();
    });
  });

  it("botão standalone fica disabled quando o horário digitado é inválido", async () => {
    const { BusinessHoursSection } = await import(
      "@/components/admin/settings/BusinessHoursSection"
    );
    await act(async () => {
      raiz.render(
        <BusinessHoursSection active={true} onDirtyChange={vi.fn()} />,
      );
    });

    await act(async () => {
      digitarHorario("25:00");
    });

    const botao = botaoSalvarHorario();
    expect(botao.disabled).toBe(true);
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it("duplo chamado síncrono via onRegistrarSalvamento dispara 1 única chamada a updateConfig", async () => {
    const pendente = deferred<boolean>();
    updateConfig.mockReturnValue(pendente.promise);

    let editorRegistrado: {
      alterado: boolean;
      salvar: () => Promise<boolean>;
    } | null = null;

    const { BusinessHoursSection } = await import(
      "@/components/admin/settings/BusinessHoursSection"
    );
    await act(async () => {
      raiz.render(
        <BusinessHoursSection
          active={true}
          onDirtyChange={vi.fn()}
          onRegistrarSalvamento={(ed) => {
            editorRegistrado = ed;
          }}
        />,
      );
    });

    await act(async () => {
      digitarHorario("Seg a Sex, 8h às 17h");
    });

    expect(editorRegistrado).not.toBeNull();
    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    await act(async () => {
      p1 = editorRegistrado!.salvar();
      p2 = editorRegistrado!.salvar();
    });

    expect(updateConfig).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendente.resolve(true);
      await Promise.resolve();
    });
    expect(await Promise.all([p1, p2])).toEqual([true, false]);
  });
});
