import {
  momentoSeguroAgora,
  recarregarSeSeguro,
} from "@/lib/atualizacao/veto-de-recarga";
import { criarCanalDeAbas } from "@/lib/canal-de-abas";
import { gravaMotivoDeRecarga } from "@/lib/motivo-de-recarga";
/**
 * PWA Sentinel — The Guardian
 * Camada 3 da v23.0 OMNIPOTENCE.
 * Este script roda fora do ciclo de vida principal do React para monitorar a saúde do SW.
 * Se o SW travar ou falhar em responder corações (heartbeats), o Sentinel intervém.
 *
 * Issue #92: o sentinela NÃO é mais uma porta paralela de recarga. Ele pede
 * recarga pela MESMA chave única de @/lib/recuperacao-chunk (uma recuperação
 * por vez) e, antes de desregistrar qualquer coisa, tenta o caminho gentil:
 * um SW waiting pronto assume (SKIP_WAITING → controllerchange → reload) —
 * desregistrar numa transição de SW atiraria no próprio motor da
 * recuperação. O desregistro sobra como último recurso, sem waiting pronto.
 */
import {
  assumirServiceWorkerNovoERecarregar,
  pedirRecargaSubordinada,
  podePedirRecargaSubordinada,
  verificarRedeDeVerdade,
} from "@/lib/recuperacao-chunk";

/** Prazo para o waiting pronto assumir antes de recorrer ao desregistro.
 * Mesmo prazo do ciclo do SW no módulo único. */
const PRAZO_ASSUMIR_SW_MS = 2500;

/** A recuperação do pulso perdido, extraída para ser testável sem relógio:
 * subordinada à chave única, waiting primeiro, desregistro por último. */
export async function recuperarPulsoPerdido(
  registros: readonly ServiceWorkerRegistration[],
): Promise<void> {
  // Não ativa nem desregistra o worker durante uma gravação sensível.
  if (!momentoSeguroAgora()) return;
  // Checagem somente-leitura: evita sondar a rede ou tocar no SW quando a
  // janela/teto compartilhado já está fechado, SEM queimar orçamento offline.
  if (!podePedirRecargaSubordinada()) {
    console.warn(
      "[PWA Sentinel] Recuperação recente já engajada pela chave única; sentinel não intervém agora.",
    );
    return;
  }

  // Com waiting pronto, reservamos a tentativa na chave única antes de enviar
  // SKIP_WAITING (check-and-set síncrono contra corrida com ChunkLoadError).
  // Sem waiting, NÃO consumimos orçamento antes de provar a rede: ticks
  // offline repetidos não podem esgotar a versão.
  let reservado = false;
  if (registros.some((registro) => Boolean(registro?.waiting))) {
    if (!pedirRecargaSubordinada()) {
      console.warn(
        "[PWA Sentinel] Recuperação recente já engajada pela chave única; sentinel não intervém agora.",
      );
      return;
    }
    reservado = true;
  }

  const assumiu = await assumirServiceWorkerNovoERecarregar({
    motivo: "recuperacao-sentinela",
    prazoMs: PRAZO_ASSUMIR_SW_MS,
  });
  if (assumiu) {
    if (!reservado) pedirRecargaSubordinada();
    return;
  }
  if (!momentoSeguroAgora()) return;

  // Nunca desregistrar o SW sem rede verificada por conteúdo (/version.json):
  // offline ou em portal cativo, destruir o SW derruba o modo offline e joga
  // a cliente na tela de erro do navegador (mesmo invariante da issue #92).
  if (!(await verificarRedeDeVerdade())) {
    console.warn(
      "[PWA Sentinel] Rede não verificada; preservando o Service Worker offline.",
    );
    return;
  }
  // A sonda de rede pode ter atravessado o início de uma operação sensível ou
  // outro canal (ChunkLoadError) pode ter engajado a chave única no intervalo.
  if (!momentoSeguroAgora()) return;
  if (!reservado && !pedirRecargaSubordinada()) {
    console.warn(
      "[PWA Sentinel] Recuperação recente já engajada pela chave única; sentinel não intervém agora.",
    );
    return;
  }

  for (const registro of registros) {
    // A consulta do waiting e cada desregistro podem ter atravessado uma RPC.
    if (!momentoSeguroAgora()) return;
    try {
      await registro.unregister();
    } catch (e) {
      console.warn("[PWA Sentinel] Falha ao desregistrar:", e);
    }
  }
  console.warn(
    "[PWA Sentinel] 🔌 Service Worker Unregistered. Forcing reload.",
  );
  // Laudo #2 (P-1): motivo nominal — o boot não anuncia "Sistema
  // Atualizado" para uma recuperação de pulso.
  recarregarSeSeguro(() => {
    gravaMotivoDeRecarga("recuperacao-sentinela");
    window.location.reload();
  });
}

export const initSentinel = () => {
  if (!navigator.serviceWorker) return;

  console.log(
    "[PWA-Sentinel] Guardian active. Monitoring Service Worker health...",
  );

  let lastHeartbeat = Date.now();
  // Se o navegador não oferecer ou bloquear o canal, o pulso segue pela
  // resposta direta do service worker.
  const channel = criarCanalDeAbas("sw-heartbeat");

  const handleHeartbeatAck = (data: any) => {
    if (data === "HEARTBEAT_ACK") {
      lastHeartbeat = Date.now();
    }
  };

  if (channel)
    channel.onmessage = (event) => {
      handleHeartbeatAck(event.data);
    };

  // Standard Direct Service Worker message communication listener
  navigator.serviceWorker.addEventListener("message", (event) => {
    handleHeartbeatAck(event.data);
  });

  let lastCheck = Date.now();

  // Verificação de pulso a cada 30 segundos
  setInterval(() => {
    const now = Date.now();
    const timeSinceLastCheck = now - lastCheck;
    lastCheck = now;

    // Se a aba estiver oculta, pausamos as verificações de pulso para evitar pings desnecessários
    if (document.visibilityState === "hidden") {
      lastHeartbeat = now;
      return;
    }

    // Se o tempo desde o último check for maior que 45 segundos (quando deveria ser ~30 segundos),
    // significa que a aba foi suspensa/minimizada no celular ou computador.
    // Nesse caso, o Service Worker e o timer estavam pausados, então não consideramos perda de pulso.
    if (timeSinceLastCheck > 45000) {
      console.log(
        `[PWA Sentinel] ⏸️ Tab suspension detected (timer delayed by ${timeSinceLastCheck}ms). Resetting heartbeat window.`,
      );
      lastHeartbeat = now;
      return;
    }

    if (!navigator.serviceWorker.controller) {
      lastHeartbeat = now;
      return;
    }

    const timeSinceLastPulse = now - lastHeartbeat;

    if (timeSinceLastPulse > 300000) {
      // 5 minutos sem sinal = falha crítica
      console.error(
        `[PWA Sentinel] ⚠️ CRITICAL: Service Worker pulse lost (${timeSinceLastPulse}ms). Triggering Emergency Recovery...`,
      );

      navigator.serviceWorker.getRegistrations().then((registrations) => {
        void recuperarPulsoPerdido(registrations);
      });
    } else {
      // Quiet heart-ping
      navigator.serviceWorker.controller?.postMessage("HEARTBEAT_PING");
    }
  }, 30000);
};
