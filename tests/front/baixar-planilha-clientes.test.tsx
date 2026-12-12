// @vitest-environment jsdom
import { BaixarPlanilhaClientes } from "@/components/admin/users/BaixarPlanilhaClientes";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { exportar, sucesso, erro, aviso, auth } = vi.hoisted(() => ({
  exportar: vi.fn(),
  sucesso: vi.fn(),
  erro: vi.fn(),
  aviso: vi.fn(),
  auth: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: auth }));
vi.mock("@/lib/exportar-clientes-planilha", () => ({
  exportarClientesPlanilha: exportar,
}));
vi.mock("sonner", () => ({
  toast: { success: sucesso, error: erro, warning: aviso },
}));

let root: Root;
let host: HTMLDivElement;
const montar = async (offline = false) => {
  await act(async () =>
    root.render(<BaixarPlanilhaClientes offline={offline} />),
  );
};
const botao = () => host.querySelector("button");
const clicar = () => act(async () => botao()?.click());

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  auth.mockReturnValue({
    isAdmin: true,
    user: { id: "conta-teste" },
    contaAindaTemAcessoAdmin: () => true,
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("bloqueia o download offline e esconde o botão de quem não é admin", async () => {
  await montar(true);
  expect(botao()?.disabled).toBe(true);
  await clicar();
  expect(exportar).not.toHaveBeenCalled();
  auth.mockReturnValue({ isAdmin: false, user: { id: "conta-teste" } });
  await montar();
  expect(botao()).toBeNull();
});

it("só gera no clique, mostra progresso e impede um segundo clique", async () => {
  let concluir: (valor: "xlsx") => void = () => {};
  exportar.mockImplementation(
    () =>
      new Promise<"xlsx">((resolve) => {
        concluir = resolve;
      }),
  );
  await montar();
  expect(exportar).not.toHaveBeenCalled();
  expect(botao()?.getAttribute("aria-label")).toBe(
    "Baixar planilha com todos os clientes (sem o filtro da tela)",
  );
  await clicar();
  expect(botao()?.getAttribute("aria-busy")).toBe("true");
  await clicar();
  expect(exportar).toHaveBeenCalledTimes(1);
  await act(async () => concluir("xlsx"));
  expect(botao()?.disabled).toBe(false);
  expect(sucesso).toHaveBeenCalledTimes(1);
  expect(sucesso).toHaveBeenCalledWith(
    "Planilha gerada com todos os clientes (sem o filtro da tela). Confira os downloads do seu aparelho.",
  );
});

it("avisa quando não há clientes e distingue esse caso de erro", async () => {
  exportar
    .mockResolvedValueOnce("vazio")
    .mockRejectedValueOnce(new Error("privado"));
  await montar();
  await clicar();
  expect(aviso).toHaveBeenCalledWith(
    "Nenhum cliente cadastrado para exportar.",
  );
  await clicar();
  expect(erro).toHaveBeenCalledWith(
    "Não foi possível baixar a planilha. Tente novamente.",
  );
  expect(sucesso).not.toHaveBeenCalled();
});
