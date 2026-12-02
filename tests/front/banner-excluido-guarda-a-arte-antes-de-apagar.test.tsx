// @vitest-environment jsdom
//
// Banner excluído, ou com a arte trocada ao editar, apagava a linha E o ARQUIVO
// da arte de vez (sem cópia, sem lixeira, fora do livro de registro). Produto
// já copia para `backup/` antes de soltar a foto. Agora o banner também:
//
//  - a arte vai para `backup/<nome>_<hora>.<ext>` ANTES de sair do bucket;
//  - se a cópia FALHAR (erro ou exceção), o arquivo NÃO é apagado: sobrar um
//    arquivo à toa custa espaço; apagar sem cópia custa a arte da lojista;
//  - arte que outro banner ainda usa, ou que já é uma cópia de segurança, não
//    é tocada; e o envio que a lojista cancelou (`deleteStorageFile`) continua
//    apagando de vez, porque aquela arte nunca foi de banner nenhum.
//
// Hook REAL; Supabase dublado.
import { useBanners } from "@/hooks/useBanners";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PASTA =
  "https://novalojagratisaaaaaa.supabase.co/storage/v1/object/public/banners/";
const MARCADO = "1791565996435-7tdkqgfb019-vw.png";
const COPIAS = [
  "1791565996435-7tdkqgfb019-240.webp",
  "1791565996435-7tdkqgfb019-480.webp",
  "1791565996435-7tdkqgfb019-960.webp",
];
const HORA = 1_800_000_000_000;

const h = vi.hoisted(() => ({
  eventos: [] as string[],
  copy: vi.fn(),
  remove: vi.fn(),
  linhas: [] as Record<string, unknown>[],
}));
const toasts = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ isAdmin: true }) }));
vi.mock("@/hooks/useDataVault", () => ({ useSyncListener: () => {} }));
vi.mock("@/lib/dataVault", () => ({
  DataVault: {
    init: async () => ({
      getAll: async () => [],
      replaceAll: async () => {},
      setLastSync: vi.fn(),
    }),
  },
}));
vi.mock("sonner", () => ({ toast: toasts }));
vi.mock("@/lib/supabase", () => {
  const lista = async () => ({ data: h.linhas, error: null });
  const ordenada = () => ({ order: () => ({ order: lista }) });
  return {
    supabase: {
      from: () => ({
        select: () => ({ ...ordenada(), eq: ordenada }),
        delete: () => ({
          eq: (_c: string, id: string) => ({
            select: async () => ({ data: [{ id }], error: null }),
          }),
        }),
        update: () => ({
          eq: () => ({
            select: async () => ({ data: [{ id: "b1" }], error: null }),
          }),
        }),
      }),
      // Loja sem as RPCs de ordem: a arrumação cai no caminho antigo.
      rpc: async () => ({ data: null, error: { code: "PGRST202" } }),
      storage: {
        from: (bucket: string) => {
          expect(bucket).toBe("banners");
          return { copy: h.copy, remove: h.remove };
        },
      },
    },
  };
});

// @ts-expect-error flag interna do React, como nos testes vizinhos.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const linha = (id: string, imagem: string, desktop?: string) => ({
  id,
  image_url: imagem,
  desktop_image_url: desktop ?? null,
  position: "home_top",
  active: true,
  order: Number(id.slice(1)),
});

const desmontagens: (() => Promise<void>)[] = [];
async function montar() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const raiz = createRoot(host);
  let atual: ReturnType<typeof useBanners> | undefined;
  function Sonda() {
    const hook = useBanners(true);
    useEffect(() => {
      atual = hook;
    });
    return null;
  }
  const ler = () => {
    if (!atual) throw new Error("Hook não montado");
    return atual;
  };
  desmontagens.push(async () => {
    await act(async () => raiz.unmount());
    host.remove();
  });
  await act(async () => raiz.render(<Sonda />));
  await act(async () => ler().refreshBanners(false, true));
  return ler;
}

const umTurno = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const soltarAFilaDeFundo = () => act(async () => umTurno());

describe("banner excluído ou com arte trocada: a arte é guardada antes de sair", () => {
  beforeEach(() => {
    h.eventos = [];
    h.copy.mockReset().mockImplementation(async (de: string, para: string) => {
      h.eventos.push(`copy ${de} -> ${para}`);
      return { data: { path: para }, error: null };
    });
    h.remove.mockReset().mockImplementation(async (nomes: string[]) => {
      h.eventos.push(`remove ${nomes.join(",")}`);
      return { data: [], error: null };
    });
    h.linhas = [];
    toasts.success.mockClear();
    toasts.error.mockClear();
    vi.spyOn(Date, "now").mockReturnValue(HORA);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    for (const desmontar of desmontagens.splice(0)) await desmontar();
    vi.restoreAllMocks();
  });

  it("excluir: copia a arte para backup/ ANTES de apagar o arquivo e as 3 cópias reduzidas", async () => {
    h.linhas = [linha("b1", `${PASTA}${MARCADO}`)];
    const ler = await montar();

    await act(async () => ler().deleteBanner("b1"));
    await soltarAFilaDeFundo();

    expect(h.eventos).toEqual([
      `copy ${MARCADO} -> backup/1791565996435-7tdkqgfb019-vw_${HORA}.png`,
      `remove ${[MARCADO, ...COPIAS].join(",")}`,
    ]);
    expect(toasts.success).toHaveBeenCalledWith("Banner excluído com sucesso!");
  });

  it("excluir com arte de celular e de computador diferentes: guarda as duas", async () => {
    h.linhas = [linha("b1", `${PASTA}celular.jpg`, `${PASTA}computador.jpg`)];
    const ler = await montar();

    await act(async () => ler().deleteBanner("b1"));
    await soltarAFilaDeFundo();

    expect(h.copy).toHaveBeenCalledWith(
      "celular.jpg",
      `backup/celular_${HORA}.jpg`,
    );
    expect(h.copy).toHaveBeenCalledWith(
      "computador.jpg",
      `backup/computador_${HORA}.jpg`,
    );
    expect(h.remove).toHaveBeenCalledWith(["celular.jpg"]);
    expect(h.remove).toHaveBeenCalledWith(["computador.jpg"]);
  });

  it("BORDA: a cópia dá erro: o arquivo NÃO é apagado e a exclusão do banner segue", async () => {
    h.copy.mockResolvedValue({ data: null, error: { message: "cota" } });
    h.linhas = [linha("b1", `${PASTA}arte.png`)];
    const ler = await montar();

    await act(async () => ler().deleteBanner("b1"));
    await soltarAFilaDeFundo();

    expect(h.copy).toHaveBeenCalledTimes(1);
    expect(h.remove).not.toHaveBeenCalled();
    expect(toasts.success).toHaveBeenCalledWith("Banner excluído com sucesso!");
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it("BORDA: a cópia levanta exceção: o arquivo NÃO é apagado e a exclusão segue", async () => {
    h.copy.mockRejectedValue(new Error("rede caiu"));
    h.linhas = [linha("b1", `${PASTA}arte.png`)];
    const ler = await montar();

    await act(async () => ler().deleteBanner("b1"));
    await soltarAFilaDeFundo();

    expect(h.remove).not.toHaveBeenCalled();
    expect(toasts.success).toHaveBeenCalledWith("Banner excluído com sucesso!");
  });

  it("BORDA: a falha em UMA arte não segura a outra: a que copiou sai, a que falhou fica", async () => {
    h.copy.mockImplementation(async (de: string) =>
      de === "celular.jpg"
        ? { data: null, error: { message: "cota" } }
        : { data: { path: "x" }, error: null },
    );
    h.linhas = [linha("b1", `${PASTA}celular.jpg`, `${PASTA}computador.jpg`)];
    const ler = await montar();

    await act(async () => ler().deleteBanner("b1"));
    await soltarAFilaDeFundo();

    expect(h.remove).toHaveBeenCalledExactlyOnceWith(["computador.jpg"]);
  });

  it("controle: arte que outro banner ainda usa não é copiada nem apagada", async () => {
    h.linhas = [
      linha("b1", `${PASTA}${MARCADO}`),
      linha("b2", `${PASTA}outra.png`, `${PASTA}${MARCADO}`),
    ];
    const ler = await montar();

    await act(async () => ler().deleteBanner("b1"));
    await soltarAFilaDeFundo();

    expect(h.copy).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("BORDA: arte que já é cópia de segurança (backup/) não é copiada de novo nem apagada", async () => {
    h.linhas = [linha("b1", `${PASTA}backup/arte_1700000000000.png`)];
    const ler = await montar();

    await act(async () => ler().deleteBanner("b1"));
    await soltarAFilaDeFundo();

    expect(h.copy).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
    expect(toasts.success).toHaveBeenCalledWith("Banner excluído com sucesso!");
  });

  it("controle: arte que não é do bucket (outro endereço) segue o caminho de sempre, sem cópia", async () => {
    h.linhas = [linha("b1", "https://loja.test/banner.jpg")];
    const ler = await montar();

    await act(async () => ler().deleteBanner("b1"));
    await soltarAFilaDeFundo();

    expect(h.copy).not.toHaveBeenCalled();
    expect(h.remove).toHaveBeenCalledExactlyOnceWith(["banner.jpg"]);
  });

  it("trocar a arte ao editar: guarda a arte ANTIGA antes de apagá-la", async () => {
    h.linhas = [linha("b1", `${PASTA}velha.png`)];
    const ler = await montar();

    await act(async () =>
      ler().updateBanner("b1", { imageUrl: `${PASTA}nova.png` }),
    );
    await soltarAFilaDeFundo();

    expect(h.eventos).toEqual([
      `copy velha.png -> backup/velha_${HORA}.png`,
      "remove velha.png",
    ]);
  });

  it("BORDA: trocar a arte e a cópia falha: a arte antiga fica no bucket e a troca vale", async () => {
    h.copy.mockResolvedValue({ data: null, error: { message: "cota" } });
    h.linhas = [linha("b1", `${PASTA}velha.png`)];
    const ler = await montar();

    await act(async () =>
      ler().updateBanner("b1", { imageUrl: `${PASTA}nova.png` }),
    );
    await soltarAFilaDeFundo();

    expect(h.remove).not.toHaveBeenCalled();
    expect(toasts.success).toHaveBeenCalledWith(
      "Banner atualizado com sucesso!",
    );
  });

  it("controle: o envio que a lojista cancelou (deleteStorageFile) apaga de vez, sem cópia", async () => {
    h.linhas = [];
    const ler = await montar();

    await act(async () => {
      await ler().deleteStorageFile(`${PASTA}enviada-e-cancelada.png`);
    });

    expect(h.copy).not.toHaveBeenCalled();
    expect(h.remove).toHaveBeenCalledExactlyOnceWith([
      "enviada-e-cancelada.png",
    ]);
  });
});
