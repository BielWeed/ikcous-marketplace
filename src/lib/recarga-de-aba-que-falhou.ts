/**
 * "Tentar de novo" de uma aba que não baixou — o caminho PRÓPRIO.
 *
 * Por que recarregar a página: o navegador (Chromium, medido) MEMORIZA a
 * falha de um `import("./X-hash.js")` e devolve a mesma falha sem ir à rede —
 * refazer o import no mesmo carregamento não adianta, e o React.lazy ainda
 * guarda a rejeição por cima. Só uma recarga zera essa memória. Recarregar é
 * seguro aqui: rascunho do checkout e pedido pendente moram em sessionStorage
 * e o carrinho em localStorage — todos sobrevivem à recarga.
 *
 * Antes do reload seco, tenta fazer o service worker NOVO assumir (update +
 * SKIP_WAITING): com a versão nova ainda esperando, o service worker antigo
 * devolveria o mesmo HTML velho do cache e a mesma tela falharia de novo. Sem
 * versão nova a recarga seca segue como sempre.
 *
 * Por que NÃO usa `recuperacao-chunk`: aquele orçamento é por VERSÃO (ciclo
 * do SW, depois purge seletivo) e existe para o caso "app velho pedindo
 * chunk que o deploy apagou". Um soluço de 3G não pode gastá-lo — gastar
 * deixa a cliente sem a recuperação de verdade quando ela for necessária.
 * Este caminho só recarrega; nunca desregistra SW nem apaga cache.
 *
 * Três saídas, nesta ordem:
 *   · rede NÃO verificada (lê /version.json por CONTEÚDO) → "sem-rede": não
 *     recarrega; a tela segue pedindo para verificar a conexão;
 *   · rede boa e a guarda de laço ainda tem recargas → recarrega;
 *   · rede boa, mas as recargas da janela acabaram → "esgotado": recarregar
 *     mais não conserta (e o laço seria pior); a tela pede para fechar e
 *     abrir o app, sem prometer rede.
 */
import { haOperacaoSensivel } from "@/lib/atualizacao/operacao-sensivel";
import { haTrabalhoNaoSalvoAgora } from "@/lib/atualizacao/veto-de-recarga";
import { gravaMotivoDeRecarga } from "@/lib/motivo-de-recarga";
import {
  recuperarPorCicloDoSW,
  verificarRedeDeVerdade,
} from "@/lib/recuperacao-chunk";

export const CHAVE_RECARGAS_DE_ABA_QUE_FALHOU = "pwa_aba_falhou_recargas";

/** Recargas deste caminho permitidas dentro da janela. */
export const MAX_RECARGAS_DE_ABA_QUE_FALHOU = 2;

/** Janela da guarda de laço (5 minutos). */
export const JANELA_RECARGAS_DE_ABA_QUE_FALHOU_MS = 5 * 60 * 1000;

export type ResultadoDoTentarDeNovo = "pagina-ficou" | "sem-rede" | "esgotado";

interface EstadoDaGuarda {
  inicio: number;
  count: number;
}

/** Reserva UMA recarga na guarda (check-and-set síncrono, sessionStorage:
 * é da aba e sobrevive à recarga). Storage indisponível = não dá para provar
 * que não há laço → recusa (falha fechado). */
export function reservarRecargaDeAbaQueFalhou(
  agora: number = Date.now(),
): boolean {
  try {
    let estado: EstadoDaGuarda = { inicio: agora, count: 0 };
    const cru = sessionStorage.getItem(CHAVE_RECARGAS_DE_ABA_QUE_FALHOU);
    if (cru) {
      const lido = JSON.parse(cru) as Partial<EstadoDaGuarda> | null;
      if (
        lido &&
        typeof lido.inicio === "number" &&
        typeof lido.count === "number" &&
        agora - lido.inicio < JANELA_RECARGAS_DE_ABA_QUE_FALHOU_MS
      ) {
        estado = { inicio: lido.inicio, count: lido.count };
      }
    }
    if (estado.count >= MAX_RECARGAS_DE_ABA_QUE_FALHOU) return false;
    sessionStorage.setItem(
      CHAVE_RECARGAS_DE_ABA_QUE_FALHOU,
      JSON.stringify({ inicio: estado.inicio, count: estado.count + 1 }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Quanto esperar a página sair depois do `reload()` antes de DESTRAVAR O
 * BOTÃO. Só serve ao lojista que CANCELOU o aviso do navegador (o
 * `beforeunload` de formulário sujo no painel): sem isto o botão ficaria
 * girando para sempre. NÃO prova que a recarga foi cancelada — num 3G a
 * página velha segue viva por segundos enquanto a nova não chega (medido:
 * HTML levando 6 s). Por isso o prazo NUNCA devolve a reserva da guarda:
 * nenhum valor de prazo separa "cancelou" de "está lenta", e devolver a
 * reserva de uma recarga que aconteceu desarmaria a guarda de laço. Custo
 * aceito: quem cancela o aviso gasta 1 das recargas da janela de 5 min. */
export const PRAZO_DA_PAGINA_SAIR_MS = 3500;

/** A reserva da guarda nasce ANTES de qualquer recarga (check-and-set; segura
 * mesmo que a página morra na hora) e fica gasta. Primeiro tenta ativar o
 * service worker novo via ciclo compartilhado (`update()` com teto + espera de
 * `installing` → `installed` + `SKIP_WAITING` + `controllerchange`, sem nunca
 * desregistrar SW nem apagar cache); sem ele, `reload()` seco. Se a recarga
 * acontece, a página some antes e a promessa nunca resolve (de propósito); se
 * a página continua viva passado o prazo, resolve "pagina-ficou" só para o
 * botão voltar. */
export async function tentarDeNovoAbaQueNaoBaixou(
  signal?: AbortSignal,
): Promise<ResultadoDoTentarDeNovo> {
  if (signal?.aborted) return "pagina-ficou";
  const temRede = await verificarRedeDeVerdade();
  if (signal?.aborted) return "pagina-ficou";
  if (!temRede) return "sem-rede";
  const impedidoAgora = () => haOperacaoSensivel() || haTrabalhoNaoSalvoAgora();
  // Operação sensível em voo (envio de pedido/pagamento, gravação, upload) ou
  // formulário sujo no painel não podem ser interrompidos pela recarga — nem
  // consomem a guarda de laço.
  if (impedidoAgora()) return "pagina-ficou";
  if (!reservarRecargaDeAbaQueFalhou()) return "esgotado";
  // A própria aba falhou ao montar e a cliente pediu explicitamente "Tentar de
  // novo": ignora o veto passivo de tela (TELAS_DE_COMPRA / PIX pendente), mas
  // preserva `haOperacaoSensivel()` e trabalho não salvo (`adminDirty`).
  const assumiu = await recuperarPorCicloDoSW(signal, {
    ignorarVetoDeTela: true,
    respeitarTrabalhoNaoSalvo: true,
  });
  if (signal?.aborted) return "pagina-ficou";
  if (!assumiu) {
    // Se uma operação sensível ou trabalho sujo começou durante o ciclo do SW,
    // não recarrega e destrava o botão imediatamente (sem esperar
    // PRAZO_DA_PAGINA_SAIR_MS).
    if (impedidoAgora()) return "pagina-ficou";
    gravaMotivoDeRecarga("recuperacao-erro-modulo");
    window.location.reload();
  } else if (impedidoAgora()) {
    return "pagina-ficou";
  }
  await new Promise<void>((resolve) =>
    setTimeout(resolve, PRAZO_DA_PAGINA_SAIR_MS),
  );
  return "pagina-ficou";
}
