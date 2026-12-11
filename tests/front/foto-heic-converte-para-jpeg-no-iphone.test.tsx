// @vitest-environment jsdom
//
// Fotos HEIC/HEIF tiradas no iPhone (Safari/PWA):
//  1. Quando o aparelho decodifica HEIC (iOS Safari/PWA), a foto é convertida
//     para JPEG real no próprio aparelho antes de entrar na lista ou subir
//     (cadastro de produto/banner via `prepararFoto` e devolução via
//     `SolicitarDevolucaoSheet` + `useDevolucaoCliente`).
//  2. Quando o aparelho NÃO decodifica HEIC (Android/desktop) ou o canvas falha,
//     mantém a mensagem amigável atual e NUNCA envia o arquivo HEIC cru ao
//     servidor nem afrouxa `TIPOS_DE_FOTO`.
import { act, createElement } from "react";
import { type Root, createRoot } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SolicitarDevolucaoSheet } from "@/components/devolucao/SolicitarDevolucaoSheet";
import {
  type DevolucaoDoCliente,
  useDevolucaoCliente,
} from "@/hooks/useDevolucaoCliente";
import { TIPOS_DE_FOTO } from "@/lib/devolucao";
import { converterHeicParaJpeg, prepararFoto } from "@/lib/recusa-de-foto";
import type { ElegibilidadeDevolucao } from "@/types/devolucao";

const { rpc, upload, remove, storageFrom } = vi.hoisted(() => {
  const upload = vi.fn();
  const remove = vi.fn();
  return {
    rpc: vi.fn(),
    upload,
    remove,
    storageFrom: vi.fn(() => ({ upload, remove })),
  };
});

vi.mock("@/lib/supabase", () => ({
  supabase: { rpc, storage: { from: storageFrom } },
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

// @ts-expect-error flag interna do React, sem tipo público.
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ELEGIBILIDADE: ElegibilidadeDevolucao = {
  pode: true,
  motivo_bloqueio: null,
  entregue_em: "2026-09-24T15:00:00Z",
  dias_desde_entrega: 2,
  modalidade: "nacional",
  metodos: ["etiqueta_reversa", "envio_proprio"],
  prazos: {
    arrependimento_ate: "2026-10-01",
    troca_ate: "2026-10-24",
    vicio_ate: "2026-12-23",
  },
  janelas: { arrependimento: true, troca: true, vicio: true },
  itens: [
    {
      order_item_id: "oi-1",
      product_id: "p-1",
      product_name: "Tênis",
      image_url: null,
      quantidade: 1,
      ja_devolvida: 0,
      disponivel: 1,
      valor_unitario: 100,
    },
  ],
  politica: {
    prazo_arrependimento_dias: 7,
    prazo_troca_dias: 30,
    prazo_vicio_dias: 90,
    aceita_troca: true,
    aceita_vale: true,
    exige_fotos_vicio: true,
    metodos_locais: ["entrega_na_loja", "coleta"],
    metodos_nacionais: ["etiqueta_reversa", "envio_proprio"],
    reembolso_momento: "ao_receber",
    frete_troca_pago_por: "cliente",
    categorias_sem_troca: [],
    texto_politica: null,
    endereco_devolucao: null,
    updated_at: null,
  },
};

function simularDecodificacaoHeicNoIphone(opcoes?: {
  largura?: number;
  altura?: number;
  tipoSaida?: string;
  blobNulo?: boolean;
}) {
  const largura = opcoes?.largura ?? 2400;
  const altura = opcoes?.altura ?? 1800;
  const bitmapClose = vi.fn();
  const createImageBitmapMock = vi.fn(async () => ({
    width: largura,
    height: altura,
    close: bitmapClose,
  }));
  vi.stubGlobal("createImageBitmap", createImageBitmapMock);

  const fillRect = vi.fn();
  const drawImage = vi.fn();
  const contexto = { fillStyle: "", fillRect, drawImage };
  let dimensoesGravadas: { width: number; height: number } | null = null;
  let tipoPedido = "";

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    contexto as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    cb,
    tipo,
  ) {
    dimensoesGravadas = { width: this.width, height: this.height };
    tipoPedido = tipo ?? "";
    if (opcoes?.blobNulo) {
      cb(null);
      return;
    }
    cb(
      new Blob(["bytes-jpeg-convertidos"], {
        type: opcoes?.tipoSaida ?? tipo ?? "image/jpeg",
      }),
    );
  });

  return {
    createImageBitmapMock,
    bitmapClose,
    contexto,
    fillRect,
    drawImage,
    lerDimensoes: () => dimensoesGravadas,
    lerTipoPedido: () => tipoPedido,
  };
}

function simularAparelhoSemHeic() {
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => {
      throw new Error("EncodingError: formato HEIC não suportado");
    }),
  );
  class ImagemQueFalha {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_valor: string) {
      queueMicrotask(() => this.onerror?.());
    }
  }
  vi.stubGlobal("Image", ImagemQueFalha);
  class URLComObjectURL extends URL {
    static createObjectURL = vi.fn(() => "blob:heic-falha");
    static revokeObjectURL = vi.fn();
  }
  vi.stubGlobal("URL", URLComObjectURL);
}

describe("foto HEIC no iPhone: converte para JPEG e mantém recusa sem decodificador", () => {
  const raizes: Root[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    rpc.mockResolvedValue({ data: null, error: null });
    upload.mockResolvedValue({ data: { path: "ok" }, error: null });
    remove.mockResolvedValue({ data: [], error: null });
    vi.stubGlobal("crypto", { randomUUID: () => "uuid-heic-1" });
  });

  afterEach(() => {
    for (const raiz of raizes.splice(0)) {
      act(() => raiz.unmount());
    }
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("prepararFoto (produto/banner): converte HEIC/HEIF decodificável para JPEG com fundo branco e teto de 1600px", async () => {
    const duble = simularDecodificacaoHeicNoIphone({
      largura: 2400,
      altura: 1800,
    });
    const heic = new File(["heic-cru"], "IMG_0042.HEIC", {
      type: "image/heic",
      lastModified: 1700000000000,
    });

    const resultado = await prepararFoto(heic);

    expect(resultado.recusa).toBeNull();
    expect(resultado.arquivo).not.toBeNull();
    expect(resultado.arquivo?.type).toBe("image/jpeg");
    expect(resultado.arquivo?.name).toBe("IMG_0042.jpg");
    expect(resultado.arquivo?.lastModified).toBe(1700000000000);
    expect(duble.lerTipoPedido()).toBe("image/jpeg");
    expect(duble.lerDimensoes()).toEqual({ width: 1600, height: 1200 });
    expect(duble.contexto.fillStyle).toBe("#FFFFFF");
    expect(duble.fillRect).toHaveBeenCalledWith(0, 0, 1600, 1200);
    expect(duble.bitmapClose).toHaveBeenCalledTimes(1);

    // Também cobre .HEIF chegando sem MIME do seletor do iOS.
    const heifSemTipo = new File(["heif-cru"], "FOTO_09.HEIF", { type: "" });
    const resultadoHeif = await prepararFoto(heifSemTipo);
    expect(resultadoHeif.recusa).toBeNull();
    expect(resultadoHeif.arquivo?.type).toBe("image/jpeg");
    expect(resultadoHeif.arquivo?.name).toBe("FOTO_09.jpg");
  });

  it("prepararFoto (produto/banner): sem decodificador HEIC (Android), mantém a mensagem amigável e não devolve o HEIC", async () => {
    simularAparelhoSemHeic();
    const heic = new File(["heic-cru"], "IMG_0042.HEIC", {
      type: "image/heic",
    });

    const resultado = await prepararFoto(heic);

    expect(resultado.arquivo).toBeNull();
    expect(resultado.recusa).toBe(
      'Não conseguimos abrir a foto "IMG_0042.HEIC". Salve como JPG ou PNG e tente de novo.',
    );
  });

  it("converterHeicParaJpeg / prepararFoto: se toBlob falhar ou não gerar JPEG, nunca devolve HEIC cru", async () => {
    simularDecodificacaoHeicNoIphone({ blobNulo: true });
    const heic = new File(["heic-cru"], "IMG_0043.heic", {
      type: "image/heic",
    });

    expect(await converterHeicParaJpeg(heic)).toBeNull();
    const recusada = await prepararFoto(heic);
    expect(recusada.arquivo).toBeNull();
    expect(recusada.recusa).toContain("Salve como JPG ou PNG");

    vi.restoreAllMocks();
    simularDecodificacaoHeicNoIphone({ tipoSaida: "image/png" });
    expect(await converterHeicParaJpeg(heic)).toBeNull();
  });

  it("SolicitarDevolucaoSheet: aceita HEIC decodificável no iPhone e entrega JPEG convertido para enviarFoto", async () => {
    simularDecodificacaoHeicNoIphone({ largura: 1200, altura: 900 });
    const enviarFoto = vi
      .fn()
      .mockResolvedValue({ ok: true, valor: "u-1/o-1/foto.jpg" });
    const solicitar = vi.fn().mockResolvedValue({
      ok: true,
      valor: { id: "dev-1", protocolo: "DEV-0001" },
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const raiz = createRoot(host);
    raizes.push(raiz);

    await act(async () => {
      raiz.render(
        <SolicitarDevolucaoSheet
          aberto
          onAbertoMudou={vi.fn()}
          elegibilidade={ELEGIBILIDADE}
          userId="u-1"
          enderecoDaLoja="Rua A, 10"
          horarioDaLoja="Seg a Sex, 9h às 18h"
          solicitar={solicitar}
          enviarFoto={enviarFoto}
          descartarFotos={vi.fn()}
        />,
      );
    });

    const folha = () =>
      document.querySelector<HTMLElement>('[data-testid="folha-devolucao"]');
    const botao = (texto: string) =>
      Array.from(folha()?.querySelectorAll("button") ?? []).find(
        (b) =>
          b.textContent?.trim() === texto ||
          b.getAttribute("aria-label") === texto,
      );
    const clicar = async (el: HTMLElement | null | undefined) => {
      expect(el).toBeTruthy();
      await act(async () => {
        el?.click();
        for (let i = 0; i < 10; i++) await Promise.resolve();
      });
    };

    // Item único de 1 unidade já vem marcado: avança para o passo das fotos.
    await clicar(botao("Continuar"));
    await clicar(
      folha()?.querySelector<HTMLInputElement>(
        'input[type="radio"][value="avariado_no_transporte"]',
      ),
    );

    const entrada = folha()?.querySelector<HTMLInputElement>(
      '[data-testid="entrada-fotos-devolucao"]',
    );
    expect(entrada).toBeTruthy();
    Object.defineProperty(entrada, "files", {
      configurable: true,
      value: [new File(["heic-cru"], "IMG_0042.HEIC", { type: "image/heic" })],
    });
    await act(async () => {
      entrada?.dispatchEvent(new Event("change", { bubbles: true }));
      for (let i = 0; i < 15; i++) await Promise.resolve();
    });

    expect(toast.error).not.toHaveBeenCalled();
    const fotos = Array.from(folha()?.querySelectorAll("button") ?? []).filter(
      (b) => b.getAttribute("aria-label")?.startsWith("Remover foto"),
    );
    expect(fotos).toHaveLength(1);

    await clicar(botao("Continuar"));
    await clicar(
      folha()?.querySelector<HTMLInputElement>(
        'input[type="radio"][value="reembolso"]',
      ),
    );
    await clicar(
      folha()?.querySelector<HTMLInputElement>(
        'input[type="radio"][value="envio_proprio"]',
      ),
    );
    await clicar(botao("Continuar"));
    await clicar(botao("Confirmar devolução"));

    expect(enviarFoto).toHaveBeenCalledTimes(1);
    const arquivoEnviado = enviarFoto.mock.calls[0][0] as File;
    expect(arquivoEnviado.type).toBe("image/jpeg");
    expect(arquivoEnviado.name).toBe("IMG_0042.jpg");
  });

  it("SolicitarDevolucaoSheet: sem decodificador HEIC (Android), mantém a recusa amigável e não adiciona a foto", async () => {
    simularAparelhoSemHeic();
    const enviarFoto = vi.fn();

    const host = document.createElement("div");
    document.body.appendChild(host);
    const raiz = createRoot(host);
    raizes.push(raiz);

    await act(async () => {
      raiz.render(
        <SolicitarDevolucaoSheet
          aberto
          onAbertoMudou={vi.fn()}
          elegibilidade={ELEGIBILIDADE}
          userId="u-1"
          enderecoDaLoja="Rua A, 10"
          horarioDaLoja="Seg a Sex, 9h às 18h"
          solicitar={vi.fn()}
          enviarFoto={enviarFoto}
          descartarFotos={vi.fn()}
        />,
      );
    });

    const folha = () =>
      document.querySelector<HTMLElement>('[data-testid="folha-devolucao"]');
    const botaoContinuar = Array.from(
      folha()?.querySelectorAll("button") ?? [],
    ).find((b) => b.textContent?.trim() === "Continuar");
    await act(async () => {
      botaoContinuar?.click();
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    const entrada = folha()?.querySelector<HTMLInputElement>(
      '[data-testid="entrada-fotos-devolucao"]',
    );
    Object.defineProperty(entrada, "files", {
      configurable: true,
      value: [new File(["heic-cru"], "IMG_0042.HEIC", { type: "image/heic" })],
    });
    await act(async () => {
      entrada?.dispatchEvent(new Event("change", { bubbles: true }));
      for (let i = 0; i < 15; i++) await Promise.resolve();
    });

    expect(toast.error).toHaveBeenCalledWith(
      'A foto "IMG_0042.HEIC" não é JPG, PNG ou WEBP. Escolha outra.',
    );
    expect(enviarFoto).not.toHaveBeenCalled();
  });

  it("useDevolucaoCliente.enviarFoto: converte HEIC decodificável para JPEG antes do upload e não afrouxa TIPOS_DE_FOTO", async () => {
    expect(TIPOS_DE_FOTO).toEqual(["image/jpeg", "image/png", "image/webp"]);
    simularDecodificacaoHeicNoIphone({ largura: 1200, altura: 900 });

    const leituras: DevolucaoDoCliente[] = [];
    function Sonda() {
      leituras.push(useDevolucaoCliente("o-1", false));
      return null;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const raiz = createRoot(host);
    raizes.push(raiz);
    await act(async () => {
      raiz.render(createElement(Sonda));
    });

    let desfecho: unknown;
    await act(async () => {
      desfecho = await leituras[leituras.length - 1].enviarFoto(
        new File(["heic-cru"], "IMG_0042.HEIC", { type: "image/heic" }),
        "u-1",
      );
    });

    expect(desfecho).toEqual({ ok: true, valor: "u-1/o-1/uuid-heic-1.jpg" });
    expect(storageFrom).toHaveBeenCalledWith("devolucoes");
    expect(upload).toHaveBeenCalledTimes(1);
    const [caminho, arquivoSubido, opcoes] = upload.mock.calls[0] as [
      string,
      File,
      { contentType: string; upsert: boolean },
    ];
    expect(caminho).toBe("u-1/o-1/uuid-heic-1.jpg");
    expect(arquivoSubido.type).toBe("image/jpeg");
    expect(arquivoSubido.name).toBe("IMG_0042.jpg");
    expect(opcoes).toEqual({ contentType: "image/jpeg", upsert: false });
  });

  it("useDevolucaoCliente.enviarFoto: sem decodificador HEIC, recusa sem nunca enviar ao bucket", async () => {
    simularAparelhoSemHeic();

    const leituras: DevolucaoDoCliente[] = [];
    function Sonda() {
      leituras.push(useDevolucaoCliente("o-1", false));
      return null;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const raiz = createRoot(host);
    raizes.push(raiz);
    await act(async () => {
      raiz.render(createElement(Sonda));
    });

    let desfecho: unknown;
    await act(async () => {
      desfecho = await leituras[leituras.length - 1].enviarFoto(
        new File(["heic-cru"], "IMG_0042.HEIC", { type: "image/heic" }),
        "u-1",
      );
    });

    expect(desfecho).toEqual({
      ok: false,
      erro: "Envie fotos em JPG, PNG ou WEBP.",
    });
    expect(upload).not.toHaveBeenCalled();
  });
});
