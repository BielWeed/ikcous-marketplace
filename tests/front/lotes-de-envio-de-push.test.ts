import {
  LIMITE_BYTES_POR_LOTE_PUSH,
  LIMITE_TOKENS_POR_LOTE_PUSH,
  type MensagemPush,
  type TokenPush,
  bytesJsonUtf8,
  enviarTokensEmLotes,
  fatiarLotesDePush,
} from "@/lib/lotes-de-envio-de-push";
import { ehUuidValido, uuidDeUsuarioValido } from "@/lib/uuid-valido";
import { describe, expect, it, vi } from "vitest";

const MENSAGEM: MensagemPush = {
  title: "Oferta de hoje",
  body: "Confira as novidades com frete grátis 🚀",
  url: "/search",
};

function criarTokens(total: number, sufixo = ""): TokenPush[] {
  return Array.from({ length: total }, (_, i) => ({
    endpoint: `https://push.example/${i + 1}${sufixo}`,
    keys: { p256dh: `p${i + 1}`, auth: `a${i + 1}` },
  }));
}

describe("fatiarLotesDePush — limites de 200 tokens e 180 KB UTF-8 reais", () => {
  it("lista vazia devolve zero lotes", () => {
    expect(fatiarLotesDePush(MENSAGEM, [])).toEqual([]);
  });

  it("exatamente 200 tokens curtos cabem em 1 único lote", () => {
    const tokens = criarTokens(LIMITE_TOKENS_POR_LOTE_PUSH);
    const lotes = fatiarLotesDePush(MENSAGEM, tokens);
    expect(lotes).toHaveLength(1);
    expect(lotes[0]).toHaveLength(200);
    expect(
      bytesJsonUtf8({ ...MENSAGEM, tokens: lotes[0] }),
    ).toBeLessThanOrEqual(LIMITE_BYTES_POR_LOTE_PUSH);
  });

  it("201 tokens geram 2 lotes [200, 1] preservando ordem exata", () => {
    const tokens = criarTokens(201);
    const lotes = fatiarLotesDePush(MENSAGEM, tokens);
    expect(lotes.map((l) => l.length)).toEqual([200, 1]);
    expect(lotes.flat()).toEqual(tokens);
  });

  it("450 tokens geram 3 lotes [200, 200, 50] preservando ordem exata", () => {
    const tokens = criarTokens(450);
    const lotes = fatiarLotesDePush(MENSAGEM, tokens);
    expect(lotes.map((l) => l.length)).toEqual([200, 200, 50]);
    expect(lotes.flat()).toEqual(tokens);
  });

  it("respeita bytes UTF-8 reais (emojis 4 bytes / acentos 2 bytes), nunca .length UTF-16", () => {
    // Cada caractere '🚀' tem 2 code units UTF-16 mas 4 bytes UTF-8.
    // 10.000 emojis = 20.000 chars UTF-16, mas 40.000 bytes UTF-8 por token.
    // 6 tokens -> ~240 KB UTF-8 (> 180 KB), embora em UTF-16 fosse ~120k chars.
    const tokens = criarTokens(6, `/${"🚀".repeat(10_000)}`);
    const lotes = fatiarLotesDePush(MENSAGEM, tokens);

    expect(lotes.length).toBeGreaterThan(1);
    for (const lote of lotes) {
      expect(bytesJsonUtf8({ ...MENSAGEM, tokens: lote })).toBeLessThanOrEqual(
        LIMITE_BYTES_POR_LOTE_PUSH,
      );
    }
    expect(lotes.flat()).toEqual(tokens);
  });

  it("token único maior que o limite não entra em loop nem gera lote vazio", () => {
    const gigante = criarTokens(
      1,
      `/${"x".repeat(LIMITE_BYTES_POR_LOTE_PUSH + 5000)}`,
    );
    const normal = criarTokens(2);
    const lotes = fatiarLotesDePush(MENSAGEM, [
      normal[0],
      gigante[0],
      normal[1],
    ]);

    expect(lotes.map((l) => l.length)).toEqual([1, 1, 1]);
    expect(lotes.flat()).toEqual([normal[0], gigante[0], normal[1]]);
  });
});

describe("enviarTokensEmLotes — agregação, parada em falha/desmonte e continuação segura", () => {
  it("agrega entregues, falharam, mortos (removidas) e falhas iguais entre lotes", async () => {
    const tokens = criarTokens(450);
    const enviarLote = vi.fn(async (_msg: MensagemPush, lote: TokenPush[]) => ({
      data: {
        enviados: lote.length - 1,
        falharam: 1,
        removidas: 1,
        naoTentados: 0,
        falhas: [
          {
            status: 410,
            motivo: "push service respondeu 410 Gone",
            quantidade: 1,
          },
        ],
      },
      error: null,
    }));

    const resultado = await enviarTokensEmLotes({
      mensagem: MENSAGEM,
      tokens,
      enviarLote,
    });

    expect(enviarLote).toHaveBeenCalledTimes(3);
    expect(resultado.envioConfirmado).toBe(true);
    expect(resultado.entregues).toBe(447);
    expect(resultado.falharam).toBe(3);
    expect(resultado.mortos).toBe(3);
    expect(resultado.naoTentados).toBe(0);
    expect(resultado.tokensRestantes).toEqual([]);
    expect(resultado.incertos).toBe(0);
    expect(resultado.tokensIncertos).toEqual([]);
    expect(resultado.falhas).toEqual([
      {
        status: 410,
        motivo: "push service respondeu 410 Gone",
        quantidade: 3,
      },
    ]);
  });

  it("falha no lote 2 separa lote 2 em tokensIncertos e preserva só lote 3 em tokensRestantes sem repetir lote 1 nem lote 2", async () => {
    const tokens = criarTokens(450);
    const enviarLote = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          enviados: 200,
          falharam: 0,
          removidas: 0,
          naoTentados: 0,
          falhas: [],
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: new Error("502 Bad Gateway"),
      });

    const resultado = await enviarTokensEmLotes({
      mensagem: MENSAGEM,
      tokens,
      enviarLote,
    });

    expect(enviarLote).toHaveBeenCalledTimes(2);
    expect(resultado.envioConfirmado).toBe(true);
    expect(resultado.parouPor).toBe("erro_de_lote");
    expect(resultado.entregues).toBe(200);
    expect(resultado.incertos).toBe(200);
    expect(resultado.tokensIncertos).toEqual(tokens.slice(200, 400));
    expect(resultado.naoTentados).toBe(50);
    expect(resultado.tokensRestantes).toEqual(tokens.slice(400));
  });

  it("falha no último lote devolve só tokensIncertos e deixa tokensRestantes vazio", async () => {
    const tokens = criarTokens(400);
    const enviarLote = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          enviados: 200,
          falharam: 0,
          removidas: 0,
          naoTentados: 0,
          falhas: [],
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: new Error("504 Gateway Timeout"),
      });

    const resultado = await enviarTokensEmLotes({
      mensagem: MENSAGEM,
      tokens,
      enviarLote,
    });

    expect(enviarLote).toHaveBeenCalledTimes(2);
    expect(resultado.envioConfirmado).toBe(true);
    expect(resultado.parouPor).toBe("erro_de_lote");
    expect(resultado.entregues).toBe(200);
    expect(resultado.incertos).toBe(200);
    expect(resultado.tokensIncertos).toEqual(tokens.slice(200, 400));
    expect(resultado.naoTentados).toBe(0);
    expect(resultado.tokensRestantes).toEqual([]);
  });

  it("lote 1 com entregues === 0 e lote 2 com erro deixa envioConfirmado=false", async () => {
    const tokens = criarTokens(250);
    const enviarLote = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          enviados: 0,
          falharam: 200,
          removidas: 0,
          naoTentados: 0,
          falhas: [],
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: new Error("500"),
      });

    const resultado = await enviarTokensEmLotes({
      mensagem: MENSAGEM,
      tokens,
      enviarLote,
    });

    expect(resultado.envioConfirmado).toBe(false);
    expect(resultado.entregues).toBe(0);
    expect(resultado.parouPor).toBe("erro_de_lote");
  });

  it("estouro de tempo (naoTentados > 0) no lote 1 de 3 lotes junta o resto exato do lote 1 com lotes 2 e 3", async () => {
    const tokens = criarTokens(450);
    const enviarLote = vi.fn().mockResolvedValueOnce({
      data: {
        enviados: 150,
        falharam: 10,
        removidas: 4,
        naoTentados: 40,
        falhas: [],
      },
      error: null,
    });

    const resultado = await enviarTokensEmLotes({
      mensagem: MENSAGEM,
      tokens,
      enviarLote,
    });

    expect(enviarLote).toHaveBeenCalledTimes(1);
    expect(resultado.parouPor).toBe("tempo_esgotado");
    expect(resultado.entregues).toBe(150);
    expect(resultado.falharam).toBe(10);
    expect(resultado.mortos).toBe(4);
    expect(resultado.naoTentados).toBe(290);
    expect(resultado.tokensRestantes).toEqual(tokens.slice(160));
    expect(resultado.incertos).toBe(0);
    expect(resultado.tokensIncertos).toEqual([]);
  });

  it("para antes do lote 2 se deveParar() virar true apos lote 1", async () => {
    const tokens = criarTokens(450);
    let parar = false;
    const enviarLote = vi.fn(async (_msg: MensagemPush, lote: TokenPush[]) => {
      parar = true;
      return {
        data: {
          enviados: lote.length,
          falharam: 0,
          naoTentados: 0,
          falhas: [],
        },
        error: null,
      };
    });

    const resultado = await enviarTokensEmLotes({
      mensagem: MENSAGEM,
      tokens,
      enviarLote,
      deveParar: () => parar,
    });

    expect(enviarLote).toHaveBeenCalledTimes(1);
    expect(resultado.interrompido).toBe(true);
    expect(resultado.parouPor).toBe("interrompido");
    expect(resultado.entregues).toBe(200);
    expect(resultado.tokensRestantes).toEqual(tokens.slice(200));
  });
});

describe("uuidDeUsuarioValido / ehUuidValido — guarda contra 22P02", () => {
  it.each([
    "00000000-0000-4000-8000-000000000001",
    "550e8400-e29b-41d4-a716-446655440000",
    "550E8400-E29B-41D4-A716-446655440000",
  ])("aceita UUID valido: %s", (uuid) => {
    expect(ehUuidValido(uuid)).toBe(true);
    expect(uuidDeUsuarioValido(uuid)).toBe(uuid);
  });

  it.each([
    "",
    "   ",
    "cliente-1",
    "sem-custo",
    "estoque-baixo",
    "all",
    "vip",
    "00000000-0000-4000-8000-000000000001\n",
    " 00000000-0000-4000-8000-000000000001",
    "00000000-0000-4000-8000-00000000000g",
    null,
    undefined,
    123,
  ])("rejeita valor nao-UUID: %j", (valor) => {
    expect(ehUuidValido(valor)).toBe(false);
    expect(uuidDeUsuarioValido(valor)).toBeUndefined();
  });
});
