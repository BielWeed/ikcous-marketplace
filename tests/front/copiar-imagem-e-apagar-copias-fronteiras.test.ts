import { beforeEach, describe, expect, it, vi } from "vitest";

const storageRemove = vi.fn();

vi.mock("@/lib/supabase", () => ({
  supabase: {
    storage: {
      from: () => ({
        remove: (...args: unknown[]) => storageRemove(...args),
      }),
    },
  },
}));

import { apagarCopiasDaDuplicacaoQueFalhou } from "@/lib/apagar-copias-da-duplicacao";
import {
  caminhoDaCopiaSemMarca,
  caminhoDaImagemDoProduto,
} from "@/lib/copiar-imagem-para-duplicacao";

const BUCKET = "https://loja.supabase.co/storage/v1/object/public/products/";
const UUID = "11111111-1111-4111-8111-111111111111";
const UUIDV4 =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

describe("caminhoDaImagemDoProduto — fronteiras de URL e caminho", () => {
  it("aceita apenas HTTPS em host *.supabase.co sem porta ou credenciais", () => {
    expect(
      caminhoDaImagemDoProduto(
        "http://loja.supabase.co/storage/v1/object/public/products/abc.jpg",
      ),
    ).toBeNull();
    expect(
      caminhoDaImagemDoProduto(
        "https://evil.com/storage/v1/object/public/products/abc.jpg",
      ),
    ).toBeNull();
    expect(
      caminhoDaImagemDoProduto(
        "https://loja.supabase.co.evil.com/storage/v1/object/public/products/abc.jpg",
      ),
    ).toBeNull();
    expect(
      caminhoDaImagemDoProduto(
        "https://a.b.supabase.co/storage/v1/object/public/products/abc.jpg",
      ),
    ).toBeNull();
    expect(
      caminhoDaImagemDoProduto(
        "https://loja.supabase.co:8443/storage/v1/object/public/products/abc.jpg",
      ),
    ).toBeNull();
    expect(
      caminhoDaImagemDoProduto(
        `https://${"usuario"}@loja.supabase.co/storage/v1/object/public/products/abc.jpg`,
      ),
    ).toBeNull();
    expect(
      caminhoDaImagemDoProduto(
        `https://${"usuario"}:${"segredo"}@loja.supabase.co/storage/v1/object/public/products/abc.jpg`,
      ),
    ).toBeNull();
    expect(caminhoDaImagemDoProduto("nao-e-url")).toBeNull();
  });

  it("permite subpastas (inclusive backup/) e remove query/hash do caminho", () => {
    expect(caminhoDaImagemDoProduto(`${BUCKET}backup/abc.jpg`)).toBe(
      "backup/abc.jpg",
    );
    expect(caminhoDaImagemDoProduto(`${BUCKET}pasta.v1/abc.jpg?v=2#topo`)).toBe(
      "pasta.v1/abc.jpg",
    );
  });

  it("bloqueia caminho vazio, encoding inválido, barras invertidas e segmentos '.', '..', ''", () => {
    expect(caminhoDaImagemDoProduto(BUCKET)).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}%E0%A4%A`)).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}pasta%5Cabc.jpg`)).toBeNull();
    expect(
      caminhoDaImagemDoProduto(`${BUCKET}pasta/%2e%2e/abc.jpg`),
    ).toBeNull();
    expect(
      caminhoDaImagemDoProduto(`${BUCKET}pasta%2f%2e%2e%2fabc.jpg`),
    ).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}..`)).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}%2e`)).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}pasta/./abc.jpg`)).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}pasta//abc.jpg`)).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}pasta/`)).toBeNull();
  });

  it("bloqueia caracteres de controle (\\t, \\n, \\r, %00) que o parser WHATWG URL remove ou preserva", () => {
    expect(caminhoDaImagemDoProduto(`${BUCKET}pasta/.\t./abc.jpg`)).toBeNull();
    expect(
      caminhoDaImagemDoProduto(`${BUCKET}pasta/%2\te%2e/abc.jpg`),
    ).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}pasta\n/abc.jpg`)).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}pasta\r/abc.jpg`)).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}pasta%00/abc.jpg`)).toBeNull();
    expect(caminhoDaImagemDoProduto(`${BUCKET}abc.jpg%00`)).toBeNull();
  });
});

describe("caminhoDaCopiaSemMarca — nomes sem extensão e pontos em pastas", () => {
  it("mantém extensão quando existe após a última barra", () => {
    expect(caminhoDaCopiaSemMarca("pasta.v1/abc.jpg")).toMatch(
      new RegExp(`^pasta\\.v1/abc_copia_${UUIDV4}\\.jpg$`),
    );
  });

  it("suporta nomes sem extensão (raiz ou subpasta) e pontos na pasta", () => {
    expect(caminhoDaCopiaSemMarca("abc")).toMatch(
      new RegExp(`^abc_copia_${UUIDV4}$`),
    );
    expect(caminhoDaCopiaSemMarca("pasta/abc")).toMatch(
      new RegExp(`^pasta/abc_copia_${UUIDV4}$`),
    );
    expect(caminhoDaCopiaSemMarca("pasta.v1/abc")).toMatch(
      new RegExp(`^pasta\\.v1/abc_copia_${UUIDV4}$`),
    );
  });

  it("não trata ponto inicial do arquivo ou ponto final isolado como extensão", () => {
    expect(caminhoDaCopiaSemMarca("pasta/.oculto")).toMatch(
      new RegExp(`^pasta/\\.oculto_copia_${UUIDV4}$`),
    );
    expect(caminhoDaCopiaSemMarca("pasta/abc.")).toMatch(
      new RegExp(`^pasta/abc\\._copia_${UUIDV4}$`),
    );
  });
});

describe("apagarCopiasDaDuplicacaoQueFalhou — cópias sem extensão e marca", () => {
  beforeEach(() => {
    storageRemove.mockReset().mockResolvedValue({ data: [], error: null });
    vi.stubEnv("VITE_SUPABASE_URL", "https://loja.supabase.co");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("apaga cópias sem extensão (raiz e subpasta)", async () => {
    const copias = new Map<string, Promise<string>>([
      [`${BUCKET}foto`, Promise.resolve(`${BUCKET}foto_copia_${UUID}`)],
      [
        `${BUCKET}pasta/foto`,
        Promise.resolve(`${BUCKET}pasta/foto_copia_${UUID}`),
      ],
    ]);

    await apagarCopiasDaDuplicacaoQueFalhou(copias);

    expect(storageRemove).toHaveBeenCalledTimes(1);
    expect(storageRemove.mock.calls[0]?.[0]).toEqual([
      `foto_copia_${UUID}`,
      `pasta/foto_copia_${UUID}`,
    ]);
  });

  it("não aceita sufixo -vw ou -vj sem extensão", async () => {
    const copias = new Map<string, Promise<string>>([
      [`${BUCKET}foto`, Promise.resolve(`${BUCKET}foto_copia_${UUID}-vw`)],
      [`${BUCKET}foto2`, Promise.resolve(`${BUCKET}foto2_copia_${UUID}-vj`)],
    ]);

    await apagarCopiasDaDuplicacaoQueFalhou(copias);

    expect(storageRemove).not.toHaveBeenCalled();
  });
});
