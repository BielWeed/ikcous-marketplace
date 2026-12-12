// @vitest-environment jsdom
import { AdminUserDetailView } from "@/views/admin/AdminUserDetailView";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpcFalso, fromFalso, toastError } = vi.hoisted(() => ({
  rpcFalso: vi.fn(),
  fromFalso: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isAdmin: true,
    user: { id: "00000000-0000-4000-8000-000000000000" },
  }),
}));
vi.mock("@/hooks/useOnlineStatus", () => ({ useOnlineStatus: () => false }));
vi.mock("@/lib/supabase", () => ({
  supabase: { rpc: rpcFalso, from: fromFalso },
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: toastError, info: vi.fn() },
}));

const CLIENTE_VALIDO = "00000000-0000-4000-8000-000000000001";

let tela: HTMLDivElement;
let raiz: Root;
const onBack = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  rpcFalso.mockResolvedValue({
    data: {
      profile: {
        id: CLIENTE_VALIDO,
        full_name: "Ana Clara",
        avatar_url: null,
        whatsapp: "34999990000",
        email: "ana@exemplo.com",
        role: "customer",
        created_at: "2026-02-01T12:00:00Z",
      },
      orders: [],
      cart_items: [],
      addresses: [],
    },
    error: null,
  });
  fromFalso.mockImplementation(() => {
    const vazio = { data: [], error: null };
    const cadeia: Record<string, unknown> = {
      select: () => cadeia,
      in: () => Promise.resolve(vazio),
      eq: () => cadeia,
      order: () => Promise.resolve(vazio),
      delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
    };
    return cadeia;
  });
  tela = document.createElement("div");
  document.body.appendChild(tela);
  raiz = createRoot(tela);
});

afterEach(() => {
  act(() => raiz.unmount());
  tela.remove();
  vi.unstubAllGlobals();
});

async function abrir(userId: string) {
  await act(async () => {
    raiz.render(
      <AdminUserDetailView
        userId={userId}
        onBack={onBack}
        onNavigate={vi.fn()}
      />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

describe("AdminUserDetailView — id ausente ou malformado", () => {
  it.each(["", "abc", "12345"])(
    "mostra Cliente não encontrado para userId=%j sem chamar RPC, voz nem toast",
    async (idInvalido) => {
      await abrir(idInvalido);

      expect(tela.textContent).toContain("Cliente não encontrado");
      expect(tela.textContent).not.toContain(
        "Não foi possível carregar os dados deste cliente",
      );
      expect(tela.textContent).not.toContain("Tentar novamente");
      expect(rpcFalso).not.toHaveBeenCalled();
      expect(fromFalso).not.toHaveBeenCalled();
      expect(toastError).not.toHaveBeenCalled();

      const voltar = [...tela.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === "Voltar",
      );
      expect(voltar).toBeDefined();
      await act(async () => voltar?.click());
      expect(onBack).toHaveBeenCalledTimes(1);
    },
  );

  it("limpa a ficha anterior quando o userId muda de UUID válido para id malformado", async () => {
    await abrir(CLIENTE_VALIDO);
    expect(tela.textContent).toContain("Ana Clara");
    expect(rpcFalso).toHaveBeenCalledTimes(1);

    await abrir("abc");
    expect(tela.textContent).toContain("Cliente não encontrado");
    expect(tela.textContent).not.toContain("Ana Clara");
    expect(rpcFalso).toHaveBeenCalledTimes(1);
    expect(toastError).not.toHaveBeenCalled();
  });
});
