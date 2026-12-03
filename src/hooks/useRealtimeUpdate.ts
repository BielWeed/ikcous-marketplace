import { useLeaderElection } from "@/hooks/useLeaderElection";
import { criarCanalDeAbas } from "@/lib/canal-de-abas";
import {
  abrirAposSaidaDoCanal,
  registrarSaidaDoCanal,
} from "@/lib/realtime-saidas";
import { supabase } from "@/lib/supabase";
import { useEffect, useRef } from "react";

/**
 * useRealtimeUpdate
 * Camada 1 da v21.0 ZENITH.
 * Assina um canal de Broadcast do Supabase para receber notificações de deploy em tempo real.
 * Otimizado via useLeaderElection para abrir conexão com Supabase apenas na aba líder.
 * Abas secundárias recebem os pings via BroadcastChannel local.
 *
 * Peça 22/09: este hook NÃO avisa por conta própria — nenhum toast aqui.
 * O ÚNICO avisador de atualização é o gate (o gate de atualização via
 * useUpdateCheck), que respeita "Depois"/soneca, telas de compra e admin
 * dirty. O papel do ping é só acionar o deep checkUpdate (e propagar o ping
 * às abas secundárias).
 */
export function useRealtimeUpdate(
  onUpdateDetected: (version?: string) => void,
  userId?: string,
) {
  const callbackRef = useRef(onUpdateDetected);
  const { isLeader } = useLeaderElection();

  useEffect(() => {
    callbackRef.current = onUpdateDetected;
  }, [onUpdateDetected]);

  useEffect(() => {
    // Visitante SEM LOGIN não abre canal de tempo real (teto de conexões do
    // plano na Black Friday; o painel do lojista divide esse teto com a
    // vitrine). O ping de deploy só adianta a checagem de versão: sem ele a
    // visitante é avisada pela checagem periódica e ao voltar à aba do
    // `useUpdateCheck` (20 min / visibilitychange). Nem BroadcastChannel: o
    // líder sem canal não tem ping para repassar.
    if (!userId) {
      console.log(
        "[RealtimeUpdate] Sem sessão: sem canal de tempo real; a atualização é pela checagem periódica.",
      );
      return;
    }

    let activeChannel: ReturnType<typeof supabase.channel> | null = null;
    let isUnmounting = false;
    let setupTimeoutId: ReturnType<typeof setTimeout> | null = null;

    // Shared BroadcastChannel for cross-tab realtime synchronization
    const bc = criarCanalDeAbas("ikcous_realtime_updates");

    if (isLeader || !bc) {
      console.log(
        "[RealtimeUpdate] Current tab is LEADER. Deferring Supabase Realtime subscription...",
      );

      const setupRealtime = () => {
        if (isUnmounting) return;

        // Cleanup previous channel before creating a new one
        if (activeChannel) {
          console.log("[RealtimeUpdate] Removing previous channel instance...");
          void registrarSaidaDoCanal("pwa-system-signals", activeChannel);
          activeChannel = null;
        }

        abrirAposSaidaDoCanal(
          "pwa-system-signals",
          () => !isUnmounting,
          () => {
            if (isUnmounting) return;
            console.log(
              `[RealtimeUpdate] Initializing pwa-system-signals channel${userId ? ` for user ${userId.slice(0, 8)}` : " (public)"}...`,
            );
            const channel = supabase.channel("pwa-system-signals");
            activeChannel = channel;

            channel
              .on("broadcast", { event: "deploy-ping" }, (payload) => {
                if (isUnmounting || activeChannel !== channel) return;

                let data = payload.payload;
                if (data instanceof ArrayBuffer) {
                  data = { version: "binary-v24" };
                }
                console.log(
                  "[RealtimeUpdate-Leader] Deploy signal received from Supabase:",
                  data,
                );

                const newVersion = data?.version;
                // Sem toast paralelo (peça 22/09): quem avisa é o gate único.
                // Trigger callback for self
                callbackRef.current(newVersion);

                // Propagate update event to secondary tabs
                try {
                  bc?.postMessage({ type: "deploy-ping", payload: data });
                  console.log(
                    "[RealtimeUpdate-Leader] Propagated deploy signal to other tabs via BroadcastChannel.",
                  );
                } catch (e) {
                  console.warn(
                    "[RealtimeUpdate-Leader] Broadcast channel propagation failed:",
                    e,
                  );
                }
              })
              .subscribe((status, err) => {
                if (isUnmounting || activeChannel !== channel) return;

                if (status === "SUBSCRIBED") {
                  console.log(
                    "[RealtimeUpdate] Active and Subscribed: pwa-system-signals",
                  );
                } else if (status === "CHANNEL_ERROR") {
                  const errMessage =
                    (err as any)?.message ||
                    (typeof (err as any) === "string" ? (err as any) : "");
                  const isNormalClose =
                    errMessage.includes("1000") ||
                    errMessage.includes("normal");
                  const isAbnormalClose =
                    errMessage.includes("1006") ||
                    errMessage.includes("abnormal");
                  if (isNormalClose) {
                    console.log(
                      "[RealtimeUpdate] Channel closed normally (socket closed: 1000)",
                    );
                  } else if (isAbnormalClose) {
                    console.warn(
                      "[RealtimeUpdate] Channel closed abnormally (socket closed: 1006). SDK will auto-reconnect.",
                    );
                  } else if (import.meta.env.DEV) {
                    console.warn(
                      "[RealtimeUpdate] Channel unavailable (Silent in Dev):",
                      errMessage || "Connection failed",
                    );
                  } else {
                    console.error(
                      "[RealtimeUpdate] Channel error:",
                      errMessage || "Connection failed",
                    );
                  }
                } else if (status === "TIMED_OUT") {
                  console.warn(
                    "[RealtimeUpdate] Channel timed out. SDK will auto-reconnect.",
                  );
                } else if (status === "CLOSED") {
                  console.log(
                    "[RealtimeUpdate] Channel closed. SDK will auto-reconnect.",
                  );
                }
              });
          },
        );
      };

      setupTimeoutId = setTimeout(setupRealtime, 400);
    } else {
      console.log(
        "[RealtimeUpdate] Current tab is SECONDARY. Relying on Leader Tab via BroadcastChannel...",
      );

      bc.onmessage = (event) => {
        if (isUnmounting) return;

        if (event.data?.type === "deploy-ping") {
          const data = event.data.payload;
          console.log(
            "[RealtimeUpdate-Follower] Received update ping from Leader Tab via BroadcastChannel:",
            data,
          );

          const newVersion = data?.version;
          // Sem toast paralelo (peça 22/09): o gate único avisa — aqui é
          // só acionar o checkUpdate nesta aba também.
          // Trigger callback for self
          callbackRef.current(newVersion);
        }
      };
    }

    return () => {
      console.log(
        "[RealtimeUpdate] Context cleaning up (isLeader:",
        isLeader,
        ")...",
      );
      isUnmounting = true;
      if (setupTimeoutId) {
        clearTimeout(setupTimeoutId);
      }
      if (bc) {
        bc.onmessage = null;
        bc.close();
      }
      if (activeChannel) {
        const channelToCleanup = activeChannel;
        activeChannel = null;
        void registrarSaidaDoCanal("pwa-system-signals", channelToCleanup);
      }
    };
  }, [isLeader, userId]);
}
