// Defeito 6 (prévia Open Graph no middleware e regras puras da prévia):
//   1. grade legada com 2 grupos separados (Cor com estoque, Tamanho zerado):
//      `esgotadoNaPrevia` somava stock_increment (5 + 0 > 0) e dizia disponível,
//      contradizendo `produtoDisponivel` da vitrine e da ficha ("Esgotado");
//   2. variações à venda com preços diferentes: `og:title` omitia "a partir de";
//   3. URL marcador `placehold.co` em `imagem_urls`/`imagem_url` virava
//      `og:image` no WhatsApp em vez de ser filtrada igual `soFotosReais`.
import { afterEach, describe, expect, it, vi } from "vitest";

import { SELECT_CONFIGURACAO_PUBLICA } from "@/hospedagem/porteiro";
import {
  esgotadoNaPrevia,
  precoComFaixaDaPrevia,
} from "@/hospedagem/precoDaPrevia";
import middleware from "../../middleware";

const UA_ROBO = "WhatsApp/2.23.20.0 A";
const HASH = "b".repeat(64);

function uuidDe(chave: string): string {
  const hex = Array.from(chave, (c) =>
    c.charCodeAt(0).toString(16).padStart(2, "0"),
  )
    .join("")
    .padEnd(32, "0")
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function origemDe(chave: string): string {
  return `https://${`previa${chave}`.padEnd(20, "b").slice(0, 20)}.supabase.co`;
}

function asset(nome: string, largura: number, altura: number) {
  return {
    path: `v1/${HASH}/${nome}.png`,
    sha256: HASH,
    media_type: "image/png",
    bytes: 100,
    width: largura,
    height: altura,
  };
}

function identidadeFixture(nome: string, origin: string) {
  const header = asset("header", 64, 64);
  return {
    store_name: nome,
    store_city: null,
    store_state: null,
    logo_url: `${origin}/storage/v1/object/public/branding/${header.path}`,
    primary_color: "#111111",
    secondary_color: "#654321",
    accent_color: "#abcdef",
    branding_assets: {
      version: 1,
      originals: [header],
      header,
      loader: asset("loader", 64, 64),
      favicon: asset("favicon", 32, 32),
      apple_touch: asset("apple", 180, 180),
      icon_192: asset("icon192", 192, 192),
      icon_512: asset("icon512", 512, 512),
      maskable_512: asset("maskable", 512, 512),
      og: asset("og", 1200, 630),
    },
  };
}

const ENV_FROTA = {
  IKCOUS_FROTA_URL: "https://principal.supabase.co",
  IKCOUS_FROTA_APIKEY: "sb_publishable_frota_teste",
  IKCOUS_FROTA_CHAVE: "chave-ficticia-frota-previa",
  VITE_SUPABASE_URL: undefined,
  VITE_SUPABASE_PUBLISHABLE_KEY: undefined,
  VITE_SUPABASE_ANON_KEY: undefined,
  VERCEL_ENV: undefined,
  IKCOUS_DOMINIO_PRINCIPAL: undefined,
};

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function pedirPrevia(
  chave: string,
  produto: Record<string, unknown>,
  variacoes: readonly Record<string, unknown>[],
) {
  const host = `loja-previa-${chave}.exemplo`;
  const origem = origemDe(chave);
  const fetchFalso: typeof fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === "/rest/v1/rpc/resolver_loja_com_estado") {
      return json([
        {
          supabase_url: origem,
          publishable_key: `sb_publishable_${chave}`,
          estado: "ativa",
        },
      ]);
    }
    if (url.pathname === "/rest/v1/v_store_config") {
      if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA) {
        return json([
          {
            dominio_publico: host,
            mp_public_key: null,
            vapid_public_key: null,
            pagamento_online: false,
            manutencao: false,
          },
        ]);
      }
      return json([identidadeFixture("Loja Previa", origem)]);
    }
    if (url.pathname === "/rest/v1/vw_produtos_public") {
      return json([produto]);
    }
    if (url.pathname === "/rest/v1/product_variants") {
      return json(variacoes);
    }
    throw new Error(`URL inesperada no teste: ${url.toString()}`);
  };

  for (const [k, v] of Object.entries(ENV_FROTA)) vi.stubEnv(k, v);
  const fetchAnterior = globalThis.fetch;
  globalThis.fetch = fetchFalso;
  const espiao = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const resp = await middleware(
      new Request(`https://${host}/product-detail?id=${uuidDe(chave)}`, {
        headers: { "user-agent": UA_ROBO },
      }),
    );
    expect(resp.status).toBe(200);
    expect(resp.headers.get("x-ikcous-og")).toBe("produto");
    return { html: await resp.text(), origem };
  } finally {
    globalThis.fetch = fetchAnterior;
    espiao.mockRestore();
  }
}

describe("precoDaPrevia — disponibilidade por grupo e faixa aPartirDe", () => {
  it("grade legada com Cor em estoque e Tamanho zerado é esgotada (mesma regra de produtoDisponivel)", () => {
    expect(
      esgotadoNaPrevia(5, [
        { name: "Cor", active: true, stock_increment: 5, price_override: null },
        {
          name: "Tamanho",
          active: true,
          stock_increment: 0,
          price_override: null,
        },
      ]),
    ).toBe(true);
  });

  it("grade legada com estoque em ambos os grupos segue disponível", () => {
    expect(
      esgotadoNaPrevia(0, [
        { name: "Cor", active: true, stock_increment: 5, price_override: null },
        {
          name: "Tamanho",
          active: true,
          stock_increment: 2,
          price_override: null,
        },
      ]),
    ).toBe(false);
  });

  it("grupo zerado totalmente desativado não derruba a disponibilidade do outro grupo ativo", () => {
    expect(
      esgotadoNaPrevia(0, [
        { name: "Cor", active: true, stock_increment: 5, price_override: null },
        {
          name: "Tamanho",
          active: false,
          stock_increment: 0,
          price_override: null,
        },
      ]),
    ).toBe(false);
  });

  it("precoComFaixaDaPrevia marca aPartirDe só quando há preços diferentes entre opções à venda", () => {
    expect(
      precoComFaixaDaPrevia(50, [
        {
          name: "Tamanho",
          active: true,
          stock_increment: 3,
          price_override: 40,
        },
        {
          name: "Tamanho",
          active: true,
          stock_increment: 3,
          price_override: 90,
        },
      ]),
    ).toEqual({ preco: 40, aPartirDe: true });

    expect(
      precoComFaixaDaPrevia(50, [
        {
          name: "Tamanho",
          active: true,
          stock_increment: 0,
          price_override: 40,
        },
        {
          name: "Tamanho",
          active: true,
          stock_increment: 3,
          price_override: 90,
        },
      ]),
    ).toEqual({ preco: 90, aPartirDe: false });

    expect(
      precoComFaixaDaPrevia(50, [
        {
          name: "Tamanho",
          active: true,
          stock_increment: 3,
          price_override: 50,
        },
        {
          name: "Tamanho",
          active: true,
          stock_increment: 3,
          price_override: 50,
        },
      ]),
    ).toEqual({ preco: 50, aPartirDe: false });
  });
});

describe("middleware — og:title e og:image coerentes com a ficha", () => {
  it('grade legada com Cor disponível e Tamanho zerado: og:title anuncia "Esgotado"', async () => {
    const { html } = await pedirPrevia(
      "legadoesg",
      {
        nome: "Vestido Longo",
        descricao: "desc",
        preco_venda: 120,
        estoque: 5,
        imagem_url: "https://cdn.exemplo.com/v.jpg",
        imagem_urls: [],
      },
      [
        { name: "Cor", active: true, stock_increment: 5, price_override: null },
        {
          name: "Tamanho",
          active: true,
          stock_increment: 0,
          price_override: null,
        },
      ],
    );

    const ogTitle = html.match(
      /<meta property="og:title" content="([^"]*)" \/>/,
    )?.[1];
    expect(ogTitle).toBe("Vestido Longo - Esgotado | Loja Previa");
  });

  it('variações à venda com preços diferentes: og:title anuncia "a partir de R$ ..."', async () => {
    const { html } = await pedirPrevia(
      "apartir",
      {
        nome: "Vestido Longo",
        descricao: "desc",
        preco_venda: 80,
        estoque: 6,
        imagem_url: "https://cdn.exemplo.com/v.jpg",
        imagem_urls: [],
      },
      [
        {
          name: "Tamanho",
          active: true,
          stock_increment: 3,
          price_override: 49.9,
        },
        {
          name: "Tamanho",
          active: true,
          stock_increment: 3,
          price_override: 89.9,
        },
      ],
    );

    const ogTitle = html.match(
      /<meta property="og:title" content="([^"]*)" \/>/,
    )?.[1];
    expect(ogTitle).toBe("Vestido Longo - a partir de R$ 49,90 | Loja Previa");
  });

  it("ignora marcador placehold.co e usa a próxima foto real como og:image", async () => {
    const { html } = await pedirPrevia(
      "phreal",
      {
        nome: "Bolsa Couro",
        descricao: "desc",
        preco_venda: 150,
        estoque: 3,
        imagem_url: "https://placehold.co/600x400?text=Sem+Imagem",
        imagem_urls: [
          "https://placehold.co/600x600?text=Sem+Imagem",
          "https://cdn.exemplo.com/bolsa-real.jpg",
        ],
      },
      [],
    );

    const ogImage = html.match(
      /<meta property="og:image" content="([^"]*)" \/>/,
    )?.[1];
    expect(ogImage).toBe("https://cdn.exemplo.com/bolsa-real.jpg");
    expect(html).not.toContain("placehold.co");
    expect(html).not.toContain('property="og:image:width"');
  });

  it("quando só há marcador placehold.co, cai na arte OG da loja (1200x630)", async () => {
    const { html, origem } = await pedirPrevia(
      "phfallback",
      {
        nome: "Bolsa Sem Foto",
        descricao: "desc",
        preco_venda: 150,
        estoque: 3,
        imagem_url: "https://placehold.co/600x400?text=Sem+Imagem",
        imagem_urls: ["//placehold.co/600x600?text=Sem+Imagem"],
      },
      [],
    );

    const ogImage = html.match(
      /<meta property="og:image" content="([^"]*)" \/>/,
    )?.[1];
    expect(ogImage).toBe(
      `${origem}/storage/v1/object/public/branding/v1/${HASH}/og.png`,
    );
    expect(html).not.toContain("placehold.co");
    expect(html).toContain('<meta property="og:image:width" content="1200" />');
    expect(html).toContain('<meta property="og:image:height" content="630" />');
  });
});
