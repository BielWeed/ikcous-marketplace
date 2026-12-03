// @vitest-environment jsdom
// Cada rodada da checagem podia custar 2 pedidos à CDN (/version.json + sw.js
// pelo registration.update()). A cada 3 min, um painel aberto 8 h/dia gastava
// ~9.600 pedidos/mês (medido em 26/11/2026) — com 60 lojas, mais da metade do
// limite mensal do plano. O intervalo é de 20 min; a volta à aba continua
// checando com piso de 60 s; `registration.update()` só roda quando há versão
// nova legível diferente da local; e o carimbo em `localStorage`
// (`pwa_last_update_check_at`) deduplica múltiplas abas sem aba líder.
//
// Mesma técnica de update-check-pausa-na-aba-escondida: o módulo virtual do
// PWA não resolve neste runner, então executa o efeito REAL lido do fonte,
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

const MINUTO = 60_000;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function montarEfeito(
  opcoes: {
    versaoLocal?: string;
    versaoDoServidor?: string | null;
    falharUpdate?: boolean;
  } = {},
) {
  const versaoLocal = opcoes.versaoLocal ?? "1.5.264";
  const versaoDoServidor =
    opcoes.versaoDoServidor === undefined ? "1.5.265" : opcoes.versaoDoServidor;
  expect(inicio).toBeGreaterThan(0);
  expect(fim).toBeGreaterThan(inicio);
  const efeito = fonte.slice(inicio, fim + fimDoEfeito.length);
  const visibilidade = vi
    .spyOn(document, "visibilityState", "get")
    .mockReturnValue("visible");
  const lerVersao = vi.fn(async () => versaoDoServidor);
  const atualizar = opcoes.falharUpdate
    ? vi.fn(async () => {
        throw new Error("sw update falhou");
      })
    : vi.fn(async () => {});
  const definirNovaVersao = vi.fn();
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
    versaoLocal,
    definirNovaVersao,
    INTERVALO_CHECAGEM_ATUALIZACAO_MS,
    PISO_CHECAGEM_INTERVALO_MS,
    PISO_CHECAGEM_VISIBILIDADE_MS,
    reservarJanelaDeChecagem,
  );
  const voltarParaAba = async () => {
    visibilidade.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    visibilidade.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    lerVersao,
    atualizar,
    definirNovaVersao,
    voltarParaAba,
    limpar: () => limpar?.(),
  };
}

it("com a aba visível e versão nova no servidor, confere a cada 20 min e chama registration.update()", async () => {
  vi.useFakeTimers();
  const { lerVersao, atualizar, definirNovaVersao, limpar } = montarEfeito({
    versaoLocal: "1.5.264",
    versaoDoServidor: "1.5.265",
  });
  try {
    await vi.advanceTimersByTimeAsync(3 * MINUTO);
    expect(lerVersao).not.toHaveBeenCalled();
    expect(atualizar).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(16 * MINUTO);
    expect(lerVersao).not.toHaveBeenCalled();
    expect(atualizar).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1 * MINUTO);
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(definirNovaVersao).toHaveBeenCalledWith("1.5.265");
    expect(atualizar).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(20 * MINUTO);
    expect(lerVersao).toHaveBeenCalledTimes(2);
    expect(atualizar).toHaveBeenCalledTimes(2);
  } finally {
    limpar();
  }
});

it("quando ver === SAFE_APP_VERSION, consulta /version.json mas NÃO chama registration.update()", async () => {
  vi.useFakeTimers();
  const { lerVersao, atualizar, definirNovaVersao, voltarParaAba, limpar } =
    montarEfeito({
      versaoLocal: "1.5.264",
      versaoDoServidor: "1.5.264",
    });
  try {
    await vi.advanceTimersByTimeAsync(20 * MINUTO);
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(definirNovaVersao).not.toHaveBeenCalled();
    expect(atualizar).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2 * MINUTO);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(2);
    expect(definirNovaVersao).not.toHaveBeenCalled();
    expect(atualizar).not.toHaveBeenCalled();
  } finally {
    limpar();
  }
});

it("quando ver === null (falha de rede ou manutenção), NÃO chama registration.update()", async () => {
  vi.useFakeTimers();
  const { lerVersao, atualizar, definirNovaVersao, voltarParaAba, limpar } =
    montarEfeito({
      versaoLocal: "1.5.264",
      versaoDoServidor: null,
    });
  try {
    await vi.advanceTimersByTimeAsync(20 * MINUTO);
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(definirNovaVersao).not.toHaveBeenCalled();
    expect(atualizar).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2 * MINUTO);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(2);
    expect(definirNovaVersao).not.toHaveBeenCalled();
    expect(atualizar).not.toHaveBeenCalled();
  } finally {
    limpar();
  }
});

it("voltar à aba confere, mas trocar de aba de novo em menos de 1 min não repete a checagem", async () => {
  vi.useFakeTimers();
  const { lerVersao, atualizar, voltarParaAba, limpar } = montarEfeito({
    versaoLocal: "1.5.264",
    versaoDoServidor: "1.5.265",
  });
  try {
    await vi.advanceTimersByTimeAsync(10_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledTimes(1);

    // Troca rápida de aba: 20 s e 50 s depois da checagem.
    await vi.advanceTimersByTimeAsync(20_000);
    await voltarParaAba();
    await vi.advanceTimersByTimeAsync(30_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledTimes(1);

    // Passado o piso de 1 min, a volta à aba confere de novo.
    await vi.advanceTimersByTimeAsync(11_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(2);
    expect(atualizar).toHaveBeenCalledTimes(2);
  } finally {
    limpar();
  }
});

it("2ª aba aberta dentro do piso (visibilitychange 60 s e setInterval 19 min) não repete /version.json", async () => {
  vi.useFakeTimers();
  const aba1 = montarEfeito({
    versaoLocal: "1.5.264",
    versaoDoServidor: "1.5.264",
  });
  // Aba 2 nasce 10 min depois da Aba 1 (timers escalonados).
  await vi.advanceTimersByTimeAsync(10 * MINUTO);
  const aba2 = montarEfeito({
    versaoLocal: "1.5.264",
    versaoDoServidor: "1.5.264",
  });
  try {
    // Em t = 20 min: setInterval da Aba 1 dispara e grava pwa_last_update_check_at.
    await vi.advanceTimersByTimeAsync(10 * MINUTO);
    expect(aba1.lerVersao).toHaveBeenCalledTimes(1);
    expect(aba2.lerVersao).not.toHaveBeenCalled();
    expect(localStorage.getItem(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBe(
      String(Date.now()),
    );

    // Em t = 20 min 20 s: volta à aba dentro do piso de 60 s é deduplicada pelo localStorage.
    await vi.advanceTimersByTimeAsync(20_000);
    await aba2.voltarParaAba();
    expect(aba2.lerVersao).not.toHaveBeenCalled();

    // Em t = 30 min: setInterval da Aba 2 dispara, mas só passaram 10 min (< 19 min): pula!
    await vi.advanceTimersByTimeAsync(10 * MINUTO - 20_000);
    expect(aba2.lerVersao).not.toHaveBeenCalled();

    // Em t = 40 min: setInterval da Aba 1 (20 min desde a última >= 19 min): confere de novo.
    await vi.advanceTimersByTimeAsync(10 * MINUTO);
    expect(aba1.lerVersao).toHaveBeenCalledTimes(2);
    expect(aba2.lerVersao).not.toHaveBeenCalled();
  } finally {
    aba1.limpar();
    aba2.limpar();
  }
});

it("localStorage bloqueado (SecurityError) cai no fallback em memória sem quebrar", async () => {
  vi.useFakeTimers();
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Blocked", "SecurityError");
  });
  const { lerVersao, atualizar, voltarParaAba, limpar } = montarEfeito({
    versaoLocal: "1.5.264",
    versaoDoServidor: "1.5.265",
  });
  try {
    await vi.advanceTimersByTimeAsync(10_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledTimes(1);

    // Dentro de 60 s o fallback em memória ainda segura a segunda chamada.
    await vi.advanceTimersByTimeAsync(20_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(1);

    // Após 60 s permite novamente.
    await vi.advanceTimersByTimeAsync(45_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(2);
    expect(atualizar).toHaveBeenCalledTimes(2);
  } finally {
    limpar();
  }
});

it("relógio que volta para trás (carimbo da última checagem no futuro) não trava a conferência", async () => {
  vi.useFakeTimers();
  const { lerVersao, atualizar, voltarParaAba, limpar } = montarEfeito({
    versaoLocal: "1.5.264",
    versaoDoServidor: "1.5.265",
  });
  try {
    await vi.advanceTimersByTimeAsync(10_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(1);

    // O aparelho corrige o relógio 2 h para trás: a última checagem fica
    // "no futuro" tanto em memória quanto no localStorage. Sem tratar a idade
    // negativa, o piso pularia toda conferência pelas próximas 2 h.
    vi.setSystemTime(Date.now() - 120 * MINUTO);
    await vi.advanceTimersByTimeAsync(5_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(2);
    expect(atualizar).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(CHAVE_ULTIMA_CHECAGEM_ATUALIZACAO)).toBe(
      String(Date.now()),
    );

    // Com o carimbo refeito no relógio novo, o piso de 1 min volta a valer.
    await vi.advanceTimersByTimeAsync(20_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(2);
  } finally {
    limpar();
  }
});

it("falha em registration.update() é capturada no catch sem rejeição não tratada", async () => {
  vi.useFakeTimers();
  const erro = vi.spyOn(console, "error").mockImplementation(() => {});
  const { lerVersao, atualizar, limpar } = montarEfeito({
    versaoLocal: "1.5.264",
    versaoDoServidor: "1.5.265",
    falharUpdate: true,
  });
  try {
    await vi.advanceTimersByTimeAsync(20 * MINUTO);
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledTimes(1);
    expect(erro).toHaveBeenCalledWith(
      "[PWA] Failed to check for SW update:",
      expect.any(Error),
    );
  } finally {
    limpar();
  }
});

it("jitter negativo do setInterval (tick #1 atrasa 15 ms, tick #2 chega 19m 59.985s depois) dispara normalmente sem pular para 40 min", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T12:00:00.000Z"));
  const { lerVersao, atualizar, limpar } = montarEfeito({
    versaoLocal: "1.5.264",
    versaoDoServidor: "1.5.265",
  });
  try {
    await vi.advanceTimersByTimeAsync(20 * MINUTO - 1);
    // Tick #1 sofre 15 ms de atraso no relógio real (ex.: GC/main thread ocupado).
    vi.setSystemTime(Date.now() + 15);
    await vi.advanceTimersByTimeAsync(1);
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledTimes(1);

    // Tick #2 dispara na grade original de 40 min (elapsed = 19m 59.985s >= 19m).
    vi.setSystemTime(Date.now() - 15);
    await vi.advanceTimersByTimeAsync(20 * MINUTO);
    expect(lerVersao).toHaveBeenCalledTimes(2);
    expect(atualizar).toHaveBeenCalledTimes(2);
  } finally {
    limpar();
  }
});

it("visibilitychange em t = 30 s pós-boot não faz o setInterval de 20 min ser descartado (elapsed = 19m 30s >= 19m)", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T12:00:00.000Z"));
  const { lerVersao, atualizar, voltarParaAba, limpar } = montarEfeito({
    versaoLocal: "1.5.264",
    versaoDoServidor: "1.5.265",
  });
  try {
    await vi.advanceTimersByTimeAsync(30_000);
    await voltarParaAba();
    expect(lerVersao).toHaveBeenCalledTimes(1);
    expect(atualizar).toHaveBeenCalledTimes(1);

    // 1º setInterval dispara em t = 20 min (19m 30s após o visibilitychange).
    await vi.advanceTimersByTimeAsync(20 * MINUTO - 30_000);
    expect(lerVersao).toHaveBeenCalledTimes(2);
    expect(atualizar).toHaveBeenCalledTimes(2);
  } finally {
    limpar();
  }
});
