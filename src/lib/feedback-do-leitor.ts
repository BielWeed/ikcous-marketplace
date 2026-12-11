// Bip + vibração de uma leitura de código de barras aceita ou recusada.
// Mora em src/lib/ (não em src/lib/leitor/) de propósito: é vizinho de
// src/utils/haptic.ts, e a tela do PDV pode querer usar o mesmo feedback
// fora do leitor. O repositório não tinha nada de áudio até agora
// (`grep -rn "AudioContext" src/` era vazio) e já tinha vibração pronta —
// este módulo reaproveita `haptic`, não reescreve.

import { haptic } from "@/utils/haptic";

export interface FeedbackDoLeitor {
  /** Bip curto + vibração leve: leitura aceita. */
  confirmar(): void;
  /** Bip grave + vibração de erro: código desconhecido/esgotado. */
  recusar(): void;
  /**
   * Destrava o `AudioContext` dentro de um toque do usuário (no iPhone
   * Safari/PWA o áudio criado fora de um gesto fica mudo). Idempotente.
   */
  destravar?(): void;
  /** Fecha o `AudioContext`. Idempotente. */
  encerrar(): void;
}

export interface OpcoesDoFeedbackDoLeitor {
  /** Padrão `true`. */
  readonly som?: boolean;
  /** Padrão `true`. */
  readonly vibracao?: boolean;
  /** Injeção para teste — padrão resolve `AudioContext`/`webkitAudioContext` do `globalThis`. */
  readonly criarContexto?: () => AudioContext | null;
}

/** Dó agudo — bip curto de confirmação. */
const FREQUENCIA_CONFIRMAR_HZ = 1046.5;
const DURACAO_CONFIRMAR_MS = 80;

/** Grave — bip mais longo de recusa. */
const FREQUENCIA_RECUSAR_HZ = 220;
const DURACAO_RECUSAR_MS = 250;

/** Baixo de propósito: é um balcão, não um alarme. */
const GANHO_DO_BIP = 0.05;

function resolverConstrutorPadrao(): typeof AudioContext | null {
  return (
    (globalThis as { AudioContext?: typeof AudioContext }).AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext ??
    null
  );
}

function precisaRetomar(ctx: AudioContext): boolean {
  const estado = ctx.state as string;
  return estado === "suspended" || estado === "interrupted";
}

function destravarContexto(ctx: AudioContext): void {
  try {
    if (precisaRetomar(ctx)) {
      ctx.resume().catch(() => {});
    }
    // No iOS Safari/PWA, disparar um buffer silencioso de 1 amostra dentro do
    // toque destrava a saída de áudio para os bips assíncronos da câmera.
    if (
      typeof ctx.createBuffer === "function" &&
      typeof ctx.createBufferSource === "function"
    ) {
      const buffer = ctx.createBuffer(1, 1, 22050);
      const fonte = ctx.createBufferSource();
      fonte.buffer = buffer;
      fonte.connect(ctx.destination);
      fonte.start(0);
    }
  } catch {
    // Som é enfeite — nunca pode derrubar a tela ou uma venda.
  }
}

let contextoPreDestravado: {
  ctx: AudioContext;
  ctor: typeof AudioContext;
} | null = null;
interface DestravadorAtivo {
  readonly destravar: () => void;
  readonly ctor: typeof AudioContext | null;
}
const destravadoresAtivos = new Set<DestravadorAtivo>();

/**
 * Destrava o áudio do leitor no toque que abre a câmera (ex.: botão "Ler com
 * a câmera" antes de o chunk sob demanda montar, ou aba "Câmera" no PDV).
 * No Android/desktop não altera o comportamento; no iPhone (Safari/PWA) evita
 * que o bip fique mudo por nascer fora de um toque.
 */
export function destravarAudioDoLeitor(): void {
  const Ctor = resolverConstrutorPadrao();
  if (!Ctor) return;
  let encontrouAtivo = false;
  for (const ativo of destravadoresAtivos) {
    if (ativo.ctor !== Ctor) {
      destravadoresAtivos.delete(ativo);
      continue;
    }
    encontrouAtivo = true;
    ativo.destravar();
  }
  if (encontrouAtivo) return;
  try {
    if (
      !contextoPreDestravado ||
      contextoPreDestravado.ctor !== Ctor ||
      contextoPreDestravado.ctx.state === "closed"
    ) {
      contextoPreDestravado = { ctx: new Ctor(), ctor: Ctor };
    }
    destravarContexto(contextoPreDestravado.ctx);
  } catch {
    contextoPreDestravado = null;
  }
}

export function criarFeedbackDoLeitor(
  opcoes: OpcoesDoFeedbackDoLeitor = {},
): FeedbackDoLeitor {
  const somLigado = opcoes.som ?? true;
  const vibracaoLigada = opcoes.vibracao ?? true;
  const usaConstrutorPadrao = !opcoes.criarContexto;
  // `null` explícito, distinto de "ainda não decidido": permite diferenciar
  // "sem AudioContext neste navegador" de "ainda não tentamos criar".
  const criarContexto: () => AudioContext | null =
    opcoes.criarContexto ??
    (() => {
      const Ctor = resolverConstrutorPadrao();
      return Ctor ? new Ctor() : null;
    });

  // O AudioContext nasce no toque que abre o leitor (`destravarAudioDoLeitor` /
  // `destravar`) ou, se não houve toque antes, de forma preguiçosa na primeira
  // chamada de confirmar/recusar — nunca fora de um gesto na montagem.
  let contexto: AudioContext | null = null;
  let contextoJaTentado = false;
  let contextoDestravado = false;
  let encerrado = false;

  if (usaConstrutorPadrao && somLigado && contextoPreDestravado) {
    const Ctor = resolverConstrutorPadrao();
    const pre = contextoPreDestravado;
    contextoPreDestravado = null;
    if (Ctor && pre.ctor === Ctor && pre.ctx.state !== "closed") {
      contexto = pre.ctx;
      contextoJaTentado = true;
      contextoDestravado = !precisaRetomar(pre.ctx);
    }
  }

  function obterContexto(): AudioContext | null {
    if (!contextoJaTentado) {
      contextoJaTentado = true;
      try {
        contexto = criarContexto();
      } catch {
        // Som é enfeite — nunca pode derrubar uma venda.
        contexto = null;
      }
    }
    return contexto;
  }

  function destravar(): void {
    if (!somLigado || encerrado) return;
    const ctx = obterContexto();
    if (!ctx) return;
    if (contextoDestravado && !precisaRetomar(ctx)) return;
    destravarContexto(ctx);
    if (!precisaRetomar(ctx)) {
      contextoDestravado = true;
    }
  }

  const registroDestravador: DestravadorAtivo | null =
    usaConstrutorPadrao && somLigado
      ? { destravar, ctor: resolverConstrutorPadrao() }
      : null;
  if (registroDestravador) {
    destravadoresAtivos.add(registroDestravador);
  }

  function tocarBip(frequenciaHz: number, duracaoMs: number): void {
    if (!somLigado || encerrado) return;
    const ctx = obterContexto();
    if (!ctx) return;

    try {
      if (precisaRetomar(ctx)) {
        // Retomada assíncrona: se falhar (gesto ainda não aconteceu de
        // verdade, autoplay bloqueado...), ignora — o bip simplesmente não
        // toca desta vez.
        ctx.resume().catch(() => {});
      }

      const oscilador = ctx.createOscillator();
      const ganho = ctx.createGain();
      oscilador.type = "square";
      oscilador.frequency.value = frequenciaHz;
      ganho.gain.value = GANHO_DO_BIP;
      oscilador.connect(ganho);
      ganho.connect(ctx.destination);
      oscilador.start();
      oscilador.stop(ctx.currentTime + duracaoMs / 1000);
    } catch {
      // Som é enfeite — nunca pode derrubar uma venda.
    }
  }

  function confirmar(): void {
    if (vibracaoLigada) {
      haptic.light();
    }
    tocarBip(FREQUENCIA_CONFIRMAR_HZ, DURACAO_CONFIRMAR_MS);
  }

  function recusar(): void {
    if (vibracaoLigada) {
      haptic.error();
    }
    tocarBip(FREQUENCIA_RECUSAR_HZ, DURACAO_RECUSAR_MS);
  }

  function encerrar(): void {
    if (encerrado) return;
    encerrado = true;
    if (registroDestravador) {
      destravadoresAtivos.delete(registroDestravador);
    }
    if (contexto) {
      try {
        contexto.close();
      } catch {
        // Idempotente e sem efeito colateral visível — encerrar não pode
        // lançar por cima de quem está fechando a tela do PDV.
      }
    }
  }

  return { confirmar, recusar, destravar, encerrar };
}
