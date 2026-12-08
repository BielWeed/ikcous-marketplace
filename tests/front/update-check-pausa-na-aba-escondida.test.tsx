// @vitest-environment jsdom
// O módulo virtual do PWA não resolve neste runner (ver use-update-check-contrato).
// Executa o efeito REAL lido do fonte, sem copiar seu corpo nem alterar produção,
// conectado ao helper REAL de `@/lib/atualizacao/throttle-checagem`.
import {
  CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO,
  INTERVALO_CHECAGEM_ATUALIZACAO_MS,
  PISO_CHECAGEM_INTERVALO_MS,
  PISO_CHECAGEM_VISIBILIDADE_MS,
  reservarJanelaDeChecagem,
} from "@/lib/atualizacao/throttle-checagem";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fontes = import.meta.glob<string>("/src/hooks/useUpdateCheck.ts", {
  query: "?raw",
  import: "default",
  eager: true,
});
const fonte = Object.values(fontes)[0] ?? "";
const inicio = fonte.indexOf(
  "  useEffect(() => {\n    if (!registration) return;",
);
const fimDoEfeito =
  "  }, [registration, fetchServerVersion, SAFE_APP_VERSION]);";
const fim = fonte.indexOf(fimDoEfeito, inicio);

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function montarOculto(versaoDoServidor: string | null) {
  expect(inicio).toBeGreaterThan(0);
  expect(fim).toBeGreaterThan(inicio);
  const efeito = fonte.slice(inicio, fim + fimDoEfeito.length);
  const visibilidade = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("hidden");
  const lerVersao = vi.fn(async () => versaoDoServidor);
  const atualizar = vi.fn(async () => {});
  let limpar: (() => void) | undefined;
  const executar = new Function(
    "useEffect",
    "registration",
    "fetchServerVersion",
    "SAFE_APP_VERSION",
    "setNewVersion",
    "INTERVALO_CHECAGEM_ATUALIZACAO_MS",
    "PISO_CHECAGEM_INTERVALO_MS",
    "PISO_CHECAGEM_VISIBILIDADE_MS",
    "reservarJanelaDeChecagem",
    efeito,
  );
  executar(
    (corpo: () => () => void) => {
      limpar = corpo();
    },
    { update: atualizar },
    lerVersao,
    "1.5.264",
    vi.fn(),
    INTERVALO_CHECAGEM_ATUALIZACAO_MS,
    PISO_CHECAGEM_INTERVALO_MS,
    PISO_CHECAGEM_VISIBILIDADE_MS,
    reservarJanelaDeChecagem,
  );
  return { visibilidade, lerVersao, atualizar, limpar: () => limpar?.() };
}

it("não consulta versão nem SW (nem grava localStorage) em 20 minutos escondida; com versão nova, consulta ao voltar e no próximo intervalo visível", async () => {
  vi.useFakeTimers();
  const { visibilidade, lerVersao, atualizar, limpar } =
    montarOculto("1.5.265");
  try {
    await vi.advanceTimersByTimeAsync(1_200_000);
    expect(lerVersao).not.toHaveBeenCalled();
    expect(atualizar).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBeNull();

    visibilidade.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_200_000);
    expect(lerVersao).toHaveBeenCalledTimes(2);
    expect(atualizar).toHaveBeenCalledTimes(2);
  } finally {
    limpar();
  }
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(1_200_000);
  expect(lerVersao).toHaveBeenCalledTimes(2);
  expect(atualizar).toHaveBeenCalledTimes(2);
});

it("ao voltar para a aba visível, pula registration.update() quando a versão do servidor é igual à local ou null", async () => {
  vi.useFakeTimers();
  const igual = montarOculto("1.5.264");
  try {
    igual.visibilidade.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(igual.lerVersao).toHaveBeenCalledTimes(1);
    expect(igual.atualizar).not.toHaveBeenCalled();
  } finally {
    igual.limpar();
  }

  localStorage.clear();
  const nulo = montarOculto(null);
  try {
    nulo.visibilidade.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(nulo.lerVersao).toHaveBeenCalledTimes(1);
    expect(nulo.atualizar).not.toHaveBeenCalled();
  } finally {
    nulo.limpar();
  }
});
