import { iniciarReleituraDoPagamentoPeloApp } from "@/lib/pagamento-pelo-app-no-painel";
import { supabase } from "@/lib/supabase";
import { comPrazo } from "@/utils/com-prazo";

const PRAZO_LEITURA_PIX_MS = 15_000;

/**
 * Relê no servidor (`credenciais-mercado-pago`, ação `ler`) se o pagamento
 * pelo app está ligado e se a Public Key está publicada na loja. Assim o
 * painel acompanha mudanças feitas em outro aparelho sem depender do retrato
 * do boot nem exigir abrir a sanfona "Mercado Pago".
 *
 * Erros de rede, prazo estourado ou resposta sem `pix_ligado` booleano são
 * ignorados (preservam o último estado conhecido). Uma publicação mais nova
 * (`publicarPagamentoPeloApp`) ou uma releitura posterior invalidam esta.
 */
export async function relerPagamentoPeloAppNoPainel(): Promise<void> {
  if (typeof supabase?.functions?.invoke !== "function") return;
  const aplicar = iniciarReleituraDoPagamentoPeloApp();
  try {
    const resultado = await comPrazo(
      Promise.resolve(
        supabase.functions.invoke("credenciais-mercado-pago", {
          body: { acao: "ler" },
        }),
      ),
      PRAZO_LEITURA_PIX_MS,
    );
    if (!resultado || resultado.error) return;
    const data = resultado.data as Record<string, unknown> | null | undefined;
    if (!data || typeof data.pix_ligado !== "boolean") return;
    aplicar(
      data.pix_ligado,
      typeof data.public_key_na_loja === "boolean"
        ? data.public_key_na_loja
        : undefined,
    );
  } catch {
    // Falha de rede ou prazo: preserva o último estado conhecido sem inventar.
  }
}
