/**
 * Recuperação de erro de chunk — O MECANISMO ÚNICO (issue #92, PWA-010).
 *
 * Até 13/09/2026 havia DOIS mecanismos concorrentes com chaves divergentes:
 * o GlobalErrorBoundary (`pwa_chunk_reload_done`, booleana em sessionStorage)
 * e o useUpdateCheck (`pwa_chunk_error_reload`, janela de 15s) chamando um
 * purge nuclear SEM checagem de rede, numa corrida de 1500ms contra o reload
 * do boundary. O purge apagava SW, TODOS os caches e o IndexedDB — podendo
 * deixar a base instalada sem app offline.
 *
 * Este módulo é o único dono da decisão. Três canais consomem a MESMA chave:
 *   · componentDidCatch do GlobalErrorBoundary (erro de render — a porta de
 *     UI e primeiro capturador);
 *   · listener 'error' instalado no main.tsx (chunk inicial, nunca lazy);
 *   · listener 'unhandledrejection' no main.tsx — a forma canônica do Vite
 *     para import() dinâmico fora do render, que ninguém escutava.
 * O pwa-sentinel pede recarga pela MESMA chave (subordinado). O
 * silent-guardian.js NUNCA é dono (é estático e sem hash na URL: seria a
 * peça mais velha do navegador decidindo sobre código mais novo).
 *
 * A DECISÃO É SÍNCRONA (check-and-set antes de qualquer await): no mesmo
 * contexto, o primeiro canal a chegar engaja e é o dono; o segundo lê o estado
 * já gravado e vira espectador (boundary mostra UI) ou no-op (listeners).
 * Não há transação atômica entre processos/abas.
 *
 * A ESCADA (o purge é o ÚLTIMO degrau, não o primeiro):
 *   1º engajamento por versão · ciclo NATURAL do service worker
 *      (update + SKIP_WAITING + reload no controllerchange) — quem cura
 *      mismatch de versão é o SW novo assumindo, não o cache vazio; sem SW,
 *      reload seco uma vez.
 *   2º engajamento por versão · purge SELETIVO, só com rede verificada por
 *      CONTEÚDO (portal cativo mente com 200): desregistrar SWs + apagar
 *      SÓ caches `app-cache-*` + location.replace.
 *   Depois · recusa: quem decide é o usuário, pelo botão.
 *
 * O que o caminho de chunk NUNCA toca: IndexedDB (catálogo offline —
 * aceite 4), `ikcous-identidade` e `supabase-images-cache` (sem elas o
 * fallback offline do sw.ts vira 503 "Loja em manutenção" — violação do
 * aceite 7), localStorage (a lista branca já protege o que importa).
 */
import { haOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { marcarRecargaPendente } from "@/lib/atualizacao/recarga-pendente";
import {
  haTrabalhoNaoSalvoAgora,
  momentoSeguroAgora,
  recarregarSeSeguro,
} from "@/lib/atualizacao/veto-de-recarga";
import {
  type MotivoDeRecarga,
  gravaMotivoDeRecarga,
  gravaOrigemDeAtualizacao,
} from "@/lib/motivo-de-recarga";
import { versaoLegivelDeResposta } from "@/lib/versao-do-servidor";

declare const __APP_VERSION__: string;

// Mesma forma de useUpdateCheck: a versão vem do define compile-time do
// Vite — NUNCA da global que o silent-guardian.js assina (ela é ponto de
// sincronização da build, substituído pelo identityBuildConfig; o runtime
// não a usa para decidir).
const VERSAO_DO_APP =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.0.0-dev";

// Prefixo `pwa_` de propósito: está na whitelist do purge
// (localStoragePurgeWhitelist.ts) e sobrevive a ele e ao handleReset.
export const CHAVE_RECUPERACAO_CHUNK = "pwa_chunk_recovery";
const CHAVE_RECUPERACAO_DA_VERSAO = `${CHAVE_RECUPERACAO_CHUNK}:${VERSAO_DO_APP}`;

/** Segundo evento dentro desta janela é espectador, não novo engajamento.
 * Mesma janela que a guarda antiga do hook (`pwa_chunk_error_reload`). */
export const JANELA_RECUPERACAO_CHUNK_MS = 15000;

/** Engajamentos automáticos por versão: 1 = ciclo do SW, 2 = purge seletivo.
 * A partir daí, recusa — até a versão mudar (deploy novo zera). */
export const MAX_ENGAJAMENTOS_POR_VERSAO = 2;

/** Prazo da sonda de rede: rede meia-aberta pendurada não pode virar o
 * novo spinner infinito, agora dentro do probe. */
export const PRAZO_SONDA_DE_REDE_MS = 5000;

/** Prazo do ciclo do SW antes de cair no reload seco. */
export const PRAZO_CICLO_DO_SW_MS = 2500;

/** Quanto esperar o `update()` do service worker (a busca do arquivo novo
 * dele) antes de desistir e seguir adiante. Sem este teto, um update pendurado
 * em rede ruim deixaria a recuperação ou o botão presos para sempre. */
const PRAZO_UPDATE_DO_SW_MS = 3000;

/** Quanto esperar o worker recém-descoberto em `registro.installing` terminar
 * o `install` (virar `installed`/`waiting`) antes de cair no reload seco. */
const PRAZO_INSTALACAO_DO_SW_MS = 4500;

/** Prazo do apply da versão nova (botão "Atualizar Agora") antes do reload
 * de segurança: no caso normal o controllerchange chega em segundos e
 * recarrega UMA vez; se nunca chegar (SW preso, aba não controlada), o
 * prazo recarrega do mesmo jeito — o instalador não pode pendurar. */
export const PRAZO_APLICACAO_UPDATE_MS = 1200;

/** Prazo do deleteDatabase aguardado: `blocked` com conexão aberta (o
 * dataVault mantém uma; Safari/iOS é pior) não pode travar a navegação. */
export const PRAZO_DELETE_DATABASE_MS = 4000;

export type AcaoDeRecuperacao = "ciclo-sw" | "purge" | "offline" | "recusar";

export interface DecisaoDeRecuperacao {
  /** `true` = este canal engajou e executa; `false` = só acompanha. */
  dono: boolean;
  acao: AcaoDeRecuperacao;
}

export type ResultadoDaRecuperacao =
  | "recarregou"
  | "purgou"
  | "sem-rede-verificada"
  | "recusado";

export interface OpcoesDeVetoDeRecuperacao {
  /** Quando `true`, ignora o veto passivo de tela (`TELAS_DE_COMPRA`,
   * `pedidoPendenteDoCheckout`, `adminDirty`), mas CONTINUA vetando se houver
   * `haOperacaoSensivel()` em voo (gravação de venda, envio de pedido, upload).
   * Usado apenas quando a tela já morreu (GlobalErrorBoundary) ou no clique
   * explícito em "Tentar de novo" de uma aba que falhou ao montar. */
  ignorarVetoDeTela?: boolean;
  /** Quando `true` junto de `ignorarVetoDeTela`, preserva o veto de trabalho
   * não salvo (`adminDirty`), evitando que "Tentar de novo" de uma aba que
   * falhou recarregue por cima de formulário sujo em outra tela do painel. */
  respeitarTrabalhoNaoSalvo?: boolean;
}

function momentoPermiteRecuperacao(
  opcoes?: OpcoesDeVetoDeRecuperacao,
): boolean {
  if (!opcoes?.ignorarVetoDeTela) {
    return momentoSeguroAgora();
  }
  if (haOperacaoSensivel()) return false;
  if (opcoes.respeitarTrabalhoNaoSalvo && haTrabalhoNaoSalvoAgora()) {
    return false;
  }
  return true;
}

function executarRecargaComVeto(
  recarregar: () => void,
  opcoes?: OpcoesDeVetoDeRecuperacao,
): boolean {
  if (!opcoes?.ignorarVetoDeTela) {
    return recarregarSeSeguro(recarregar);
  }
  if (momentoPermiteRecuperacao(opcoes)) {
    recarregar();
    return true;
  }
  marcarRecargaPendente();
  return false;
}

interface EstadoRecuperacao {
  versao: string;
  count: number;
  lastAt: number;
}

// ─── Reconhecimento do erro ──────────────────────────────────────────────────

const PADROES_DE_ERRO_DE_CHUNK = [
  "failed to fetch dynamically imported module",
  "error loading dynamically imported module",
  "loading chunk",
  "chunkloaderror",
  "importing a module script failed",
  "css chunk load failed",
  "unable to preload css",
  "unexpected token '<'",
] as const;

/** A lista que os DOIS mecanismos antigos mantinham separada, unificada
 * (o boundary era a mais restrita — é ela que vale, para não transformar
 * erro de parse genérico em recuperação de chunk). */
export function ehErroDeChunk(mensagem: string | null | undefined): boolean {
  if (!mensagem) return false;
  const msg = mensagem.toLowerCase();
  return PADROES_DE_ERRO_DE_CHUNK.some((padrao) => msg.includes(padrao));
}

// ─── A chave única ───────────────────────────────────────────────────────────

function lerEstadoLegado(): EstadoRecuperacao | null {
  const cru = localStorage.getItem(CHAVE_RECUPERACAO_CHUNK);
  if (!cru) return null;
  try {
    const parsed = JSON.parse(cru) as Partial<EstadoRecuperacao> | null;
    if (
      parsed &&
      typeof parsed.versao === "string" &&
      typeof parsed.count === "number" &&
      typeof parsed.lastAt === "number"
    ) {
      return {
        versao: parsed.versao,
        count: parsed.count,
        lastAt: parsed.lastAt,
      };
    }
  } catch {
    // JSON corrompido: tratar como primeira tentativa (mesma decisão do
    // readPurgeGuard do useUpdateCheck).
  }
  return null;
}

function lerEstadoDaVersao(): EstadoRecuperacao | null {
  const cru = localStorage.getItem(CHAVE_RECUPERACAO_DA_VERSAO);
  if (cru === null) return null;
  const parsed = JSON.parse(cru) as Partial<EstadoRecuperacao> | null;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    parsed.versao !== VERSAO_DO_APP ||
    typeof parsed.count !== "number" ||
    !Number.isInteger(parsed.count) ||
    parsed.count < 0 ||
    typeof parsed.lastAt !== "number" ||
    !Number.isFinite(parsed.lastAt)
  ) {
    throw new Error("Estado de recuperação da versão inválido");
  }
  return {
    versao: parsed.versao,
    count: parsed.count,
    lastAt: parsed.lastAt,
  };
}

function gravarEstado(estado: EstadoRecuperacao): void {
  localStorage.setItem(CHAVE_RECUPERACAO_DA_VERSAO, JSON.stringify(estado));
}

function lerEstadoVigente(): EstadoRecuperacao {
  const novo = lerEstadoDaVersao();
  const legado = lerEstadoLegado();
  const compativel = legado?.versao === VERSAO_DO_APP ? legado : null;
  return {
    versao: VERSAO_DO_APP,
    count: Math.max(novo?.count ?? 0, compativel?.count ?? 0),
    lastAt: Math.max(novo?.lastAt ?? 0, compativel?.lastAt ?? 0),
  };
}

function engajamentoDisponivel(
  vigente: EstadoRecuperacao,
  agora: number,
): boolean {
  return !(
    (vigente.count > 0 &&
      agora - vigente.lastAt < JANELA_RECUPERACAO_CHUNK_MS) ||
    vigente.count + 1 > MAX_ENGAJAMENTOS_POR_VERSAO
  );
}

/** Relê as duas fontes em CADA decisão: um escritor antigo pode ter avançado.
 * O legado nunca é alterado. Máximos independentes preservam tanto o teto como
 * a janela, mesmo quando a maior contagem e o último instante vêm de fontes
 * diferentes. Isto não é transação entre abas; o escritor antigo não lê a
 * chave nova e não há teto conjunto retroativo entre antigo e novo. */
function reservarEngajamento(agora: number): number | null {
  const vigente = lerEstadoVigente();

  if (!engajamentoDisponivel(vigente, agora)) {
    // Importar também ao recusar: B pode sobrescrever o legado depois.
    gravarEstado(vigente);
    return null;
  }
  const count = vigente.count + 1;
  gravarEstado({ ...vigente, count, lastAt: agora });
  return count;
}

function leOnLine(): boolean {
  try {
    return typeof navigator === "undefined" || navigator.onLine !== false;
  } catch {
    return true;
  }
}

/** A decisão sincrona. Chamada por CADA canal ao capturar um erro de chunk;
 * o primeiro a chegar engaja (e é o dono da execução), o segundo recebe
 * "recusar" com dono=false e só acompanha. SEM internet não há recuperação
 * automática nenhuma — e a guarda não é consumida. */
export function reportarErroChunk(
  agora: number = Date.now(),
  estaOnline: boolean = leOnLine(),
): DecisaoDeRecuperacao {
  if (!estaOnline) {
    // Rede caída não é versão nova: nenhuma recarga/purga conserta, e a
    // tela honesta de offline é da UI (boundary).
    return { dono: true, acao: "offline" };
  }

  try {
    const count = reservarEngajamento(agora);
    if (count === null) return { dono: false, acao: "recusar" };

    return count === 1
      ? { dono: true, acao: "ciclo-sw" }
      : { dono: true, acao: "purge" };
  } catch {
    // Storage indisponível: não dá para saber o que já foi tentado — falha
    // fechado, sem recarga automática (mesma decisão do boundary antigo).
    return { dono: false, acao: "recusar" };
  }
}

/** Checagem SOMENTE-LEITURA do orçamento compartilhado: devolve `true` se uma
 * tentativa subordinada seria aceita agora, SEM gravar nem consumir orçamento.
 * Permite ao sentinela recusar antes da sonda de rede sem queimar tentativas
 * quando o dispositivo está offline. Storage indisponível falha fechado. */
export function podePedirRecargaSubordinada(
  agora: number = Date.now(),
): boolean {
  try {
    return engajamentoDisponivel(lerEstadoVigente(), agora);
  } catch {
    return false;
  }
}

/** A mesma chave e o mesmo teto para os OUTROS pedidores de recarga
 * (sentinela): cada autorização consome uma tentativa, inclusive a primeira. */
export function pedirRecargaSubordinada(agora: number = Date.now()): boolean {
  try {
    return reservarEngajamento(agora) !== null;
  } catch {
    return false;
  }
}

// ─── Sonda de rede por conteúdo ──────────────────────────────────────────────

/** "Rede verificada" é CONTEÚDO de /version.json — a MESMA definição do
 * módulo único `versao-do-servidor` (status ok + content-type json declarado
 * + corpo com `version` string): portal cativo e DNS sequestrado respondem
 * 200 com HTML e falham FECHADO aqui. Falso negativo (não purga) é
 * aceitável — a UI mostra a tela honesta de offline. A leitura é a mesma do
 * portão do useUpdateCheck; o que difere é a DECISÃO sobre `null`: aqui
 * recusa (purge sem rede provada apagaria o offline de quem tinha rede
 * mentindo), no portão liberta (fail-open). */
export async function verificarRedeDeVerdade(
  buscar: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const controle = new AbortController();
    const prazo = setTimeout(() => controle.abort(), PRAZO_SONDA_DE_REDE_MS);
    try {
      const resposta = await buscar("/version.json", {
        cache: "no-store",
        signal: controle.signal,
      });
      return (await versaoLegivelDeResposta(resposta)) !== null;
    } finally {
      clearTimeout(prazo);
    }
  } catch {
    return false;
  }
}

// ─── Degraus da escada ───────────────────────────────────────────────────────

/** Faz o service worker NOVO (waiting) assumir e recarrega no
 * controllerchange. Resolve `true` se assumiu (recarga feita ou pendente
 * pelo veto) e `false` se não havia waiting, o momento ficou ocupado ou o
 * prazo estourou — sem desregistrar NUNCA. Usado pelo ciclo do chunk e
 * pelo sentinela (motivos distintos). O botão de uma tela também pode
 * cancelar a sua própria recarga se a pessoa sair enquanto o worker assume. */
export async function assumirServiceWorkerNovoERecarregar(opcoes: {
  motivo: MotivoDeRecarga;
  prazoMs: number;
  signal?: AbortSignal;
  ignorarVetoDeTela?: boolean;
  respeitarTrabalhoNaoSalvo?: boolean;
}): Promise<boolean> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return false;
  }
  let registro: ServiceWorkerRegistration | undefined = undefined;
  try {
    registro = await navigator.serviceWorker.getRegistration();
  } catch {
    return false;
  }
  const esperando = registro?.waiting;
  if (
    opcoes.signal?.aborted ||
    !esperando ||
    !momentoPermiteRecuperacao(opcoes)
  )
    return false;

  return new Promise<boolean>((resolve) => {
    let prazo: ReturnType<typeof setTimeout> | null = null;
    let encerrado = false;
    const encerrar = (assumiu: boolean) => {
      if (encerrado) return;
      encerrado = true;
      if (prazo !== null) clearTimeout(prazo);
      try {
        navigator.serviceWorker.removeEventListener(
          "controllerchange",
          aoAssumir,
        );
      } catch {
        // ambiente sem removeEventListener: a promessa já resolveu
      }
      resolve(assumiu);
    };
    const aoAssumir = () => {
      if (encerrado) return;
      if (opcoes.signal?.aborted) {
        encerrar(false);
        return;
      }
      executarRecargaComVeto(() => {
        gravaMotivoDeRecarga(opcoes.motivo);
        window.location.reload();
      }, opcoes);
      // Mesmo vetada, a recarga já tem dono: o gate. Sem desregistro de reserva.
      encerrar(true);
    };
    prazo = setTimeout(() => encerrar(false), opcoes.prazoMs);
    try {
      navigator.serviceWorker.addEventListener("controllerchange", aoAssumir);
    } catch {
      encerrar(false);
      return;
    }
    try {
      esperando.postMessage({ type: "SKIP_WAITING" });
    } catch {
      encerrar(false);
    }
  });
}

/** Aguarda um service worker que já está em `registro.installing` concluir o
 * `install` (chegar a `installed`/`waiting`) ou encerrar (`redundant`/
 * `activated`), com teto finito e suporte a cancelamento via `signal`. Sempre
 * limpa o timer e os listeners ao encerrar. */
function esperarInstalacaoDoServiceWorker(
  registro: ServiceWorkerRegistration,
  instalando: ServiceWorker,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise<void>((resolve) => {
    let encerrado = false;
    let prazo: ReturnType<typeof setTimeout> | null = null;

    const encerrar = () => {
      if (encerrado) return;
      encerrado = true;
      if (prazo !== null) clearTimeout(prazo);
      try {
        instalando.removeEventListener("statechange", aoMudarEstado);
      } catch {
        // ambiente sem removeEventListener: a promessa já resolveu
      }
      if (signal) {
        try {
          signal.removeEventListener("abort", aoAbortar);
        } catch {
          // AbortSignal parcial: nada a limpar
        }
      }
      resolve();
    };

    const aoMudarEstado = () => {
      if (
        registro.waiting ||
        instalando.state === "installed" ||
        instalando.state === "activated" ||
        instalando.state === "redundant"
      ) {
        encerrar();
      }
    };

    const aoAbortar = () => {
      encerrar();
    };

    prazo = setTimeout(encerrar, PRAZO_INSTALACAO_DO_SW_MS);
    try {
      instalando.addEventListener("statechange", aoMudarEstado);
    } catch {
      encerrar();
      return;
    }
    if (signal && typeof signal.addEventListener === "function") {
      try {
        signal.addEventListener("abort", aoAbortar, { once: true });
      } catch {
        // Sem listener de abort: prazo e statechange ainda encerram.
      }
    }
    if (signal?.aborted) {
      encerrar();
      return;
    }
    aoMudarEstado();
  });
}

/** Degraus 1+2 da escada: ciclo NATURAL do SW — `update()` (com prazo finito)
 * para o worker novo nascer, espera por `installing` → `installed` quando
 * necessário, SKIP_WAITING e reload no controllerchange. Compartilhado com o
 * "Tentar de novo" de aba que falhou (`recarga-de-aba-que-falhou.ts`).
 *
 * IMPORTANTE: quando `registro.waiting` já existe, NÃO adiciona nenhum `await`
 * extra antes de `assumirServiceWorkerNovoERecarregar`. */
export async function recuperarPorCicloDoSW(
  signal?: AbortSignal,
  opcoes?: OpcoesDeVetoDeRecuperacao,
): Promise<boolean> {
  if (
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator) ||
    signal?.aborted ||
    !momentoPermiteRecuperacao(opcoes)
  ) {
    return false;
  }
  let registro: ServiceWorkerRegistration | undefined = undefined;
  try {
    registro = await navigator.serviceWorker.getRegistration();
  } catch {
    return false;
  }
  if (!registro || signal?.aborted || !momentoPermiteRecuperacao(opcoes)) {
    return false;
  }
  if (!registro.waiting) {
    if (typeof registro.update === "function") {
      let prazo: ReturnType<typeof setTimeout> | undefined = undefined;
      let aoAbortar: (() => void) | undefined = undefined;
      try {
        await Promise.race([
          Promise.resolve()
            .then(() => registro.update())
            .catch(() => undefined),
          new Promise<void>((resolve) => {
            prazo = setTimeout(resolve, PRAZO_UPDATE_DO_SW_MS);
            if (signal) {
              if (signal.aborted) {
                resolve();
                return;
              }
              if (typeof signal.addEventListener === "function") {
                aoAbortar = () => resolve();
                try {
                  signal.addEventListener("abort", aoAbortar, { once: true });
                } catch {
                  aoAbortar = undefined;
                }
              }
            }
          }),
        ]);
      } catch {
        // Sem update não há waiting novo: o assumir abaixo devolve false.
      } finally {
        clearTimeout(prazo);
        if (signal && aoAbortar) {
          try {
            signal.removeEventListener("abort", aoAbortar);
          } catch {
            // AbortSignal parcial: nada a limpar
          }
        }
      }
    }
    if (
      !registro.waiting &&
      !signal?.aborted &&
      momentoPermiteRecuperacao(opcoes)
    ) {
      const instalando = registro.installing;
      if (
        instalando &&
        instalando.state !== "installed" &&
        instalando.state !== "activated" &&
        instalando.state !== "redundant" &&
        typeof instalando.addEventListener === "function"
      ) {
        await esperarInstalacaoDoServiceWorker(registro, instalando, signal);
      }
    }
  }
  if (signal?.aborted || !momentoPermiteRecuperacao(opcoes)) {
    return false;
  }
  return assumirServiceWorkerNovoERecarregar({
    motivo: "recuperacao-erro-modulo",
    prazoMs: PRAZO_CICLO_DO_SW_MS,
    signal,
    ignorarVetoDeTela: opcoes?.ignorarVetoDeTela,
    respeitarTrabalhoNaoSalvo: opcoes?.respeitarTrabalhoNaoSalvo,
  });
}

/** O APPLY da versão nova — o "Atualizar Agora" do aviso, que vivia no
 * `useUpdateCheck.handleUpdate`: força o SW esperado a assumir
 * (`acionar(true)` → skipWaiting) e recarrega UMA vez no controllerchange.
 * A peça de 14/09 mediu o pendurar: se o controllerchange nunca chega (SW
 * preso em install falhando, client não controlado, múltiplas abas), nada
 * recarregava. O prazo de segurança garante o pior caso — recarrega do
 * mesmo jeito — e nasce ANTES do `acionar`, independente de ele resolver,
 * rejeitar, pendurar para sempre ou lançar no sincronismo: o instalador não
 * pode depender do comportamento de quem acionou.
 *
 * A HONESTIDADE DO TOAST (peça 22/09): este ponto NÃO sabe se uma versão
 * nova foi instalada — e o motivo era gravado ANTES de acionar, então até
 * rejeição/pendurado viravam "Sistema Atualizado" no boot seguinte. Agora:
 * grava a origem do build e só escreve o motivo nominal com EVIDÊNCIA (o
 * waiting assumiu o controle, no controllerchange); sem evidência até o
 * prazo, a recarga de segurança leva o motivo NEUTRO — e o boot ainda
 * reconfere a evidência comparando o build de chegada
 * (`atualizacaoTrocouDeBuild`). Sem desregistrar NUNCA. */
export function aplicarAtualizacaoPendenteERecarregar(opcoes: {
  acionar: (forcar: boolean) => Promise<void> | void;
  motivo: MotivoDeRecarga;
  prazoMs: number;
}): void {
  gravaOrigemDeAtualizacao(VERSAO_DO_APP);

  let recarregou = false;
  let prazo: ReturnType<typeof setTimeout> | null = null;

  const aoAssumir = () => {
    // EVIDÊNCIA de atualização aplicada: o SW waiting assumiu o controle.
    // Só aqui o motivo pedido pelo chamador vale escrever.
    recarregarUmaVez(opcoes.motivo);
  };

  const limparOuvinte = () => {
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      try {
        navigator.serviceWorker.removeEventListener(
          "controllerchange",
          aoAssumir,
        );
      } catch {
        // sem removeEventListener: a recarga é o fim do caminho mesmo assim
      }
    }
  };

  const recarregarUmaVez = (motivo: MotivoDeRecarga) => {
    if (recarregou) return;
    // Este caminho acaba AQUI, recarregando ou sendo vetado: o prazo e o ouvinte
    // que sobrariam não podem tentar de novo por conta própria (sem laço).
    recarregou = true;
    if (prazo !== null) clearTimeout(prazo);
    limparOuvinte();
    // VETO LOCAL no instante do reload (atualização única e obrigatória,
    // 16/10/2026): o instalador decidiu começar num momento seguro, mas a
    // pessoa pode ter entrado no checkout enquanto o SW assumia. Vetado, não
    // recarrega: a recarga fica PENDENTE e o gate a faz no próximo ponto de
    // parada seguro. O motivo só é gravado por quem de fato recarregar.
    recarregarSeSeguro(() => {
      gravaMotivoDeRecarga(motivo);
      window.location.reload();
    });
  };

  // O prazo armado ANTES de qualquer await/then: nenhuma forma de `acionar`
  // (resolvida, rejeitada, pendente para sempre, throw síncrono) impede a
  // recarga de segurança.
  prazo = setTimeout(() => {
    // Sem controllerchange até aqui: SEM evidência de atualização. Motivo
    // neutro — o boot nunca anuncia "Sistema Atualizado" por um apply que
    // não confirmou. Se o build mesmo assim trocou, é o boot quem provê a
    // evidência, não este caminho.
    recarregarUmaVez("atualizacao-nao-confirmada");
  }, opcoes.prazoMs);

  if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
    try {
      navigator.serviceWorker.addEventListener("controllerchange", aoAssumir);
    } catch {
      // Sem o ouvinte, o prazo de segurança é o único caminho de recarga.
    }
  }

  try {
    void Promise.resolve(opcoes.acionar(true)).catch(() => {
      // Rejeição não é o fim do caminho: o prazo já está armado e recarrega.
      // Engolir aqui evita rejeição não-tratada num caminho que tem dono.
    });
  } catch {
    // Throw SÍNCRONO do acionar: não derruba o instalador — o prazo cuida.
  }
}

async function derrubarServiceWorkers(): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  try {
    const registros = await navigator.serviceWorker.getRegistrations();
    for (const registro of registros) {
      try {
        await registro.unregister();
      } catch {
        // um registro teimoso não bloqueia os outros
      }
    }
  } catch {
    // Sem lista de registros: segue para os caches.
  }
}

/** Apaga SOMENTE os caches `app-cache-<versao>` — as versões antigas do
 * precache. Preserva `ikcous-identidade` (a ficha da loja) e
 * `supabase-images-cache`, exatamente como o `activate` do sw.ts preserva
 * num update normal. Compartilhado com o purge de versão obrigatória do
 * useUpdateCheck: uma definição, dois consumidores. */
export async function apagarCachesDoApp(): Promise<number> {
  if (typeof caches === "undefined") return 0;
  try {
    const nomes = await caches.keys();
    let apagados = 0;
    for (const nome of nomes) {
      if (!nome.startsWith("app-cache-")) continue;
      if (await caches.delete(nome)) apagados += 1;
    }
    return apagados;
  } catch {
    return 0;
  }
}

function registraLaudoForense(m: string, d: Record<string, unknown>): void {
  try {
    const logs = JSON.parse(localStorage.getItem("pwa_forensics") || "[]");
    localStorage.setItem(
      "pwa_forensics",
      JSON.stringify(
        [{ t: new Date().toISOString(), m, d }, ...logs].slice(0, 10),
      ),
    );
  } catch {
    // Laudo é melhor esforço: nunca bloqueia o fluxo de recuperação.
  }
}

/** O deleteDatabase AGUARDADO (aceite 5) — para o purge de versão
 * obrigatória, o único caminho que apaga IndexedDB de propósito. Promessifica
 * o request com prazo + onblocked que lauda em pwa_forensics e segue:
 * conexão aberta do dataVault transforma "await" literal no novo spinner
 * infinito. O caminho de chunk NÃO usa isto (não apaga IndexedDB). */
export function apagarIndexedDBAguardando(
  nome = "ikcous-datavault",
  prazoMs: number = PRAZO_DELETE_DATABASE_MS,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let terminado = false;
    let prazo: ReturnType<typeof setTimeout> | null = null;
    const terminar = (apagou: boolean) => {
      if (terminado) return;
      terminado = true;
      if (prazo !== null) clearTimeout(prazo);
      resolve(apagou);
    };
    prazo = setTimeout(() => terminar(false), prazoMs);
    try {
      const pedido = indexedDB.deleteDatabase(nome);
      pedido.onsuccess = () => terminar(true);
      pedido.onerror = () => terminar(false);
      pedido.onblocked = () => {
        registraLaudoForense("DATAVAULT_DELETE_BLOQUEADO", { nome });
        // segue: o prazo resolve — travar aqui é o spinner sem fim novo.
      };
    } catch {
      terminar(false);
    }
  });
}

/** Navegação do purge (aceite 6): location.replace não empilha histórico;
 * pathname+search preservados (o `?source=pwa` da base instalada sobrevive);
 * SEM `?forceUpdate=` — zero consumidores, e a força de recarregar vem do
 * SW desregistrado/SW novo, não de query que ninguém lê. */
export function navegarPreservandoEndereco(): void {
  try {
    window.location.replace(window.location.pathname + window.location.search);
  } catch {
    window.location.reload();
  }
}

/** Executa o que a decisão sincrona nomeou. Quem não é dono não executa
 * NADA — é aqui que a corrida entre canais termina. */
export async function executarRecuperacaoChunk(
  decisao: DecisaoDeRecuperacao,
  opcoes?: OpcoesDeVetoDeRecuperacao,
  signal?: AbortSignal,
): Promise<ResultadoDaRecuperacao> {
  if (
    !decisao.dono ||
    decisao.acao === "offline" ||
    decisao.acao === "recusar"
  ) {
    return "recusado";
  }

  if (decisao.acao === "ciclo-sw") {
    // Degraus 1+2: o ciclo natural primeiro — no caso clássico pós-deploy
    // (aba antiga pedindo chunk velho já deletado) o reload seco sozinho faz
    // LAÇO: o SW velho re-serva o HTML velho do cache e o mesmo chunk 404
    // volta. Quem cura é o SW novo assumindo.
    const assumiu = await recuperarPorCicloDoSW(undefined, opcoes);
    if (assumiu) return "recarregou";
    // Degrau 1 na terra: sem SW para assumir, um reload seco, uma vez.
    return executarRecargaComVeto(() => {
      gravaMotivoDeRecarga("recuperacao-erro-modulo");
      window.location.reload();
    }, opcoes)
      ? "recarregou"
      : "recusado";
  }

  // Degrau 3, o ÚLTIMO: purge seletivo. Só com rede provada por conteúdo.
  if (!(await verificarRedeDeVerdade())) {
    return "sem-rede-verificada";
  }
  // Quem pediu pode ter desistido durante a sonda: nada é apagado.
  if (signal?.aborted || !momentoPermiteRecuperacao(opcoes)) return "recusado";
  await derrubarServiceWorkers();
  await apagarCachesDoApp();
  return executarRecargaComVeto(() => {
    gravaMotivoDeRecarga("recuperacao-erro-modulo");
    navegarPreservandoEndereco();
  }, opcoes)
    ? "purgou"
    : "recusado";
}

// ─── Prefetch especulativo em voo ────────────────────────────────────────────

// Prefetches especulativos (`usePrefetchOnHover.prefetchView`, disparados por
// `usePredictiveNavigation`, `useBehavioralPrefetch` ou hover/touch) que batem
// em 404 após um deploy NUNCA podem forçar recarga da tela viva nem poluir
// `recargaPendente`: o `__vitePreload` do Vite dispara `vite:preloadError` e
// `<link rel="stylesheet">` error ANTES de a Promise rejeitar no `.catch()`.
// Contador ref-counted com função de liberação idempotente (mesmo padrão de
// `marcarOperacaoSensivel`) para múltiplos prefetches concorrentes.
let prefetchesEspeculativosAtivos = 0;

export function marcarPrefetchEspeculativo(): () => void {
  prefetchesEspeculativosAtivos += 1;
  let encerrado = false;
  return () => {
    if (encerrado) return;
    encerrado = true;
    prefetchesEspeculativosAtivos = Math.max(
      0,
      prefetchesEspeculativosAtivos - 1,
    );
  };
}

export function haPrefetchEspeculativoEmVoo(): boolean {
  return prefetchesEspeculativosAtivos > 0;
}

// ─── Os canais globais (main.tsx) ────────────────────────────────────────────

function extrairMensagemDeErro(motivo: unknown): string {
  if (motivo instanceof Error) return motivo.message;
  if (typeof motivo === "string") return motivo;
  return "";
}

function ehUrlDeAssetDaMesmaOrigem(urlBruta: string | null): boolean {
  if (!urlBruta) return false;
  const limpa = urlBruta.trim();
  if (!limpa) return false;
  try {
    const loc = window.location;
    const origem =
      typeof loc?.origin === "string" &&
      loc.origin.length > 0 &&
      loc.origin !== "null"
        ? loc.origin
        : null;
    if (!origem) return false;
    const base =
      typeof loc.href === "string" && loc.href.length > 0
        ? loc.href
        : `${origem}${typeof loc.pathname === "string" ? loc.pathname : "/"}`;
    const resolvida = new URL(limpa, base);
    return (
      resolvida.origin === origem &&
      resolvida.pathname.startsWith("/assets/") &&
      resolvida.pathname.length > "/assets/".length
    );
  } catch {
    return false;
  }
}

type TipoDeRecursoAsset = "script" | "stylesheet";

function tipoDeRecursoAssetEmErro(
  alvo: EventTarget | null,
): TipoDeRecursoAsset | null {
  if (!alvo || typeof alvo !== "object") return null;
  const elemento = alvo as {
    tagName?: unknown;
    src?: unknown;
    href?: unknown;
    rel?: unknown;
    getAttribute?: (nome: string) => string | null;
  };
  const tag =
    typeof elemento.tagName === "string" ? elemento.tagName.toUpperCase() : "";
  if (tag === "SCRIPT") {
    const url =
      (typeof elemento.getAttribute === "function"
        ? elemento.getAttribute("src")
        : null) ?? (typeof elemento.src === "string" ? elemento.src : null);
    return ehUrlDeAssetDaMesmaOrigem(url) ? "script" : null;
  }
  if (tag === "LINK") {
    const relBruto =
      (typeof elemento.getAttribute === "function"
        ? elemento.getAttribute("rel")
        : null) ?? (typeof elemento.rel === "string" ? elemento.rel : "");
    const rels = relBruto.trim().toLowerCase().split(/\s+/);
    // `<link rel="modulepreload">` é dica especulativa de pré-busca: o
    // `__vitePreload` do Vite injeta esses `<link>` sem aguardar load/error,
    // então um 404 pós-deploy dispara `error` assincronamente mesmo após o
    // `.finally()` de `prefetchView`. Se o módulo for de fato necessário no
    // boot ou numa navegação real, `<script>`, `vite:preloadError`,
    // `unhandledrejection` ou ErrorBoundary capturam a falha real.
    if (!rels.includes("stylesheet")) {
      return null;
    }
    const url =
      (typeof elemento.getAttribute === "function"
        ? elemento.getAttribute("href")
        : null) ?? (typeof elemento.href === "string" ? elemento.href : null);
    return ehUrlDeAssetDaMesmaOrigem(url) ? "stylesheet" : null;
  }
  return null;
}

/** Registra UMA vez — no main.tsx, chunk inicial, nunca lazy: se o chunk que
 * falhar for o do próprio mecanismo, ninguém o recupera. Cobre 'error' na
 * fase de captura (script e link stylesheet de /assets/ same-origin e
 * mensagens de chunk), 'unhandledrejection' (import() dinâmico fora do render)
 * e 'vite:preloadError' (sem preventDefault cego), ignorando falhas de
 * prefetch especulativo em voo. Devolve o desinstalador. */
export function instalarCanaisDeErroChunk(): () => void {
  const engajarCanalGlobal = () => {
    if (!leOnLine()) return;
    if (!momentoSeguroAgora()) {
      marcarRecargaPendente();
      return;
    }
    void executarRecuperacaoChunk(reportarErroChunk());
  };
  const aoErro = (evento: Event) => {
    const mensagem =
      "message" in evento && typeof evento.message === "string"
        ? evento.message
        : "";
    if (ehErroDeChunk(mensagem)) {
      engajarCanalGlobal();
      return;
    }
    const tipoRecurso = tipoDeRecursoAssetEmErro(evento.target);
    if (!tipoRecurso) return;
    if (tipoRecurso === "stylesheet" && haPrefetchEspeculativoEmVoo()) return;
    engajarCanalGlobal();
  };
  const naRejeicao = (evento: PromiseRejectionEvent) => {
    const mensagem = extrairMensagemDeErro(evento.reason);
    if (!ehErroDeChunk(mensagem)) return;
    engajarCanalGlobal();
  };
  const noPreloadError = (evento: Event) => {
    // NUNCA chamar evento.preventDefault() cegamente: quando offline, com
    // cota esgotada ou durante prefetch especulativo concorrente com navegação
    // real, o erro precisa propagar até LocalErrorBoundary /
    // GlobalErrorBoundary / unhandledrejection em vez de silenciar o import.
    if (haPrefetchEspeculativoEmVoo()) return;
    const payload: unknown = (evento as { payload?: unknown }).payload;
    const mensagem = extrairMensagemDeErro(payload);
    if (!ehErroDeChunk(mensagem)) return;
    engajarCanalGlobal();
  };
  window.addEventListener("error", aoErro, true);
  window.addEventListener("unhandledrejection", naRejeicao);
  window.addEventListener("vite:preloadError", noPreloadError);
  return () => {
    window.removeEventListener("error", aoErro, true);
    window.removeEventListener("unhandledrejection", naRejeicao);
    window.removeEventListener("vite:preloadError", noPreloadError);
  };
}
