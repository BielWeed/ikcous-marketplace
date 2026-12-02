// A sonda da frota (a conferencia que abre o endereco de CADA loja antes e depois
// da release) nao pode entrar na conta de "visitas" da lojista. Achado de
// 02/12/2026: ela pede `/` com `Sec-Fetch-Mode: navigate` + `Sec-Fetch-Dest:
// document` (para o porteiro tratar como a 1a abertura de um navegador) e o
// `fetch` do Node se apresenta como `node` -- o contador a gravava como
// `pessoa/direto`, ~3 visitas falsas por endereco a cada passagem.
//
// O que dói aqui, nos DOIS sentidos:
//   - a sonda continuar contando como cliente (painel da lojista inflado);
//   - o conserto mudar o que a sonda RECEBE (se ela passasse a receber outra
//     pagina, o portao de release ficaria cego: deixaria de provar que o app
//     e o porteiro estao no ar).
// Por isso o teste roda a sonda REAL contra o porteiro REAL (so a rede e'
// dublê) e o classificador REAL do contador: nada aqui e' copia do que o
// script manda.
import { describe, expect, it } from "vitest";

import { classificarEntrada } from "@/hospedagem/contador";
import {
  SELECT_CONFIGURACAO_PUBLICA,
  atenderPorteiro,
} from "@/hospedagem/porteiro";
import type {
  AmbientePorteiro,
  EntradaCachePorteiro,
} from "@/hospedagem/porteiro";

import {
  CABECALHOS_DE_PRIMEIRA_ABERTURA,
  sondarEndereco,
  // @ts-expect-error Node entry é JavaScript nativo, sem declaração de tipos.
} from "../../scripts/frota/conferir-frota.mjs";

const ORIGEM = "https://projetoaaaaaaaaaaaaa.supabase.co";
const HOST = "loja-a.exemplo";
const AMBIENTE: AmbientePorteiro = {
  VITE_SUPABASE_URL: ORIGEM,
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_a",
};

const HTML_ASSADO = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8" />
<title>Loja A | Lugar Nenhum</title>
<style id="dynamic-branding-style">:root {--primary-color:#000000;}</style>
</head>
<body><div class="cinematic-text">Loja A</div></body>
</html>`;

function ativo(nome: string, largura: number, altura: number) {
  const hash = "a".repeat(64);
  return {
    path: `v1/${hash}/${nome}.png`,
    sha256: hash,
    media_type: "image/png",
    bytes: 100,
    width: largura,
    height: altura,
  };
}

function linhaDaLoja() {
  const header = ativo("header", 64, 64);
  return {
    store_name: "Loja A",
    store_city: null,
    store_state: null,
    logo_url: `${ORIGEM}/storage/v1/object/public/branding/${header.path}`,
    primary_color: "#111111",
    secondary_color: "#654321",
    accent_color: "#ABCDEF",
    branding_assets: {
      version: 1,
      originals: [header],
      header,
      loader: ativo("loader", 64, 64),
      favicon: ativo("favicon", 32, 32),
      apple_touch: ativo("apple", 180, 180),
      icon_192: ativo("icon192", 192, 192),
      icon_512: ativo("icon512", 512, 512),
      maskable_512: ativo("maskable", 512, 512),
      og: ativo("og", 1200, 630),
    },
  };
}

/** Rede falsa: o banco da loja e o HTML assado. Nada sai da maquina. */
const redeDoPorteiro = (async (entrada: RequestInfo | URL) => {
  const url = new URL(
    entrada instanceof Request ? entrada.url : String(entrada),
  );
  const json = (corpo: unknown) =>
    new Response(JSON.stringify(corpo), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  if (url.pathname === "/index.html")
    return new Response(HTML_ASSADO, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  if (url.pathname === "/rest/v1/vw_produtos_public") return json([]);
  if (url.pathname === "/rest/v1/banners") return json([]);
  if (url.pathname === "/rest/v1/v_store_config") {
    if (url.searchParams.get("select") === SELECT_CONFIGURACAO_PUBLICA)
      return json([
        {
          dominio_publico: HOST,
          mp_public_key: null,
          vapid_public_key: null,
          pagamento_online: false,
          manutencao: false,
        },
      ]);
    return json([linhaDaLoja()]);
  }
  throw new Error(`URL nao mapeada no duble: ${url.toString()}`);
}) as typeof fetch;

interface Passagem {
  readonly caminho: string;
  readonly cabecalhos: Headers;
  readonly corpo: string;
  readonly status: number;
  readonly selos: Record<string, string | null>;
  readonly entradas: ReturnType<typeof classificarEntrada>[];
}

/**
 * Leva cada pedido da sonda ao porteiro de verdade e anota o que o contador
 * (`classificarEntrada`, o MESMO que o `middleware.ts` chama dentro de
 * `contarEntrada`) decidiria para ele. `cabecalhosDaSonda` troca o que a
 * sonda manda (so o controle usa).
 */
function ligarASondaAoPorteiro(
  passagens: Passagem[],
  cabecalhosDaSonda?: Record<string, string>,
) {
  const cache = new Map<string, EntradaCachePorteiro>();
  return async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (cabecalhosDaSonda !== undefined && String(url).includes("/?t=")) {
      for (const k of [...headers.keys()]) headers.delete(k);
      for (const [k, v] of Object.entries(cabecalhosDaSonda)) headers.set(k, v);
    }
    const pedido = new Request(String(url), { ...init, headers });
    const entradas: ReturnType<typeof classificarEntrada>[] = [];
    const resposta = await atenderPorteiro(pedido, AMBIENTE, {
      fetchImpl: redeDoPorteiro,
      cache,
      contarEntrada: (_conexao, p) =>
        entradas.push(
          classificarEntrada({
            metodo: p.method,
            url: new URL(p.url),
            cabecalhos: p.headers,
          }),
        ),
    });
    const copia = resposta.clone();
    passagens.push({
      caminho: new URL(String(url)).pathname,
      cabecalhos: headers,
      corpo: await copia.text(),
      status: resposta.status,
      selos: {
        porteiro: resposta.headers.get("x-ikcous-porteiro"),
        caderneta: resposta.headers.get("x-ikcous-caderneta"),
      },
      entradas,
    });
    return resposta;
  };
}

describe("a sonda da frota nao entra na conta de visitas da loja", () => {
  it("as amostras de `/` que a sonda REAL faz sao classificadas como previa, nunca como pessoa", async () => {
    const passagens: Passagem[] = [];
    const sonda = await sondarEndereco(HOST, {
      fetchImpl: ligarASondaAoPorteiro(passagens) as typeof fetch,
      amostras: 3,
      esperar: async () => {},
    });
    const paginas = passagens.filter((p) => p.caminho === "/");
    expect(paginas).toHaveLength(3);
    // O porteiro chegou a contar (o ramo foi exercitado): 1 entrada por pagina.
    for (const p of paginas) expect(p.entradas).toEqual([{ tipo: "previa" }]);
    // E nenhuma passagem da sonda soma em "visitas".
    expect(
      passagens.flatMap((p) => p.entradas).filter((e) => e?.tipo === "pessoa"),
    ).toEqual([]);
    expect(sonda.errosPagina).toEqual([]);
  });

  it("a sonda continua pedindo COMO NAVEGADOR e recebe a mesma pagina: mesmo corpo e mesmos selos do pedido sem o sinal", async () => {
    const comSinal: Passagem[] = [];
    const semSinal: Passagem[] = [];
    await sondarEndereco(HOST, {
      fetchImpl: ligarASondaAoPorteiro(comSinal) as typeof fetch,
      amostras: 1,
      esperar: async () => {},
    });
    await sondarEndereco(HOST, {
      fetchImpl: ligarASondaAoPorteiro(semSinal, {
        "sec-fetch-dest": "document",
        "sec-fetch-mode": "navigate",
      }) as typeof fetch,
      amostras: 1,
      esperar: async () => {},
    });
    const a = comSinal.find((p) => p.caminho === "/");
    const b = semSinal.find((p) => p.caminho === "/");
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    // Continua sendo o app da loja (e nao a previa de link de OG), servido pelo
    // porteiro: titulo da loja, selo `ok`, caderneta `hit`/`miss` -- o que o
    // portao da release prova.
    expect(a?.status).toBe(200);
    expect(a?.corpo).toContain("<title>Loja A");
    expect(a?.selos.porteiro).toBe("ok");
    // Byte a byte igual ao que o MESMO porteiro serve ao pedido antigo.
    expect(a?.corpo).toBe(b?.corpo);
    expect(a?.status).toBe(b?.status);
    expect(a?.selos).toEqual(b?.selos);
    // Prova de que o sinal e' a UNICA diferenca para o contador: o pedido
    // antigo (so Sec-Fetch) ainda e' contado como cliente, canal direto.
    expect(b?.entradas).toEqual([{ tipo: "pessoa", canal: "direto" }]);
    expect(a?.entradas).toEqual([{ tipo: "previa" }]);
  });

  it("os cabecalhos da sonda mantem a navegacao de documento (o que faz o middleware rodar) e acrescentam o sinal", () => {
    expect(CABECALHOS_DE_PRIMEIRA_ABERTURA).toMatchObject({
      "sec-fetch-dest": "document",
      "sec-fetch-mode": "navigate",
    });
    // O sinal vai por cabecalho que so o contador le; nao se troca o
    // user-agent (um UA de robo pode ganhar rota propria no porteiro).
    expect(
      Object.keys(CABECALHOS_DE_PRIMEIRA_ABERTURA).map((k) => k.toLowerCase()),
    ).not.toContain("user-agent");
    const entrada = classificarEntrada({
      metodo: "GET",
      url: new URL(`https://${HOST}/?t=1`),
      cabecalhos: new Headers(CABECALHOS_DE_PRIMEIRA_ABERTURA),
    });
    expect(entrada).toEqual({ tipo: "previa" });
  });
});
