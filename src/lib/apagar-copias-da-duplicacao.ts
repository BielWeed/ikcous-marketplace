// Duplicar produto copia cada foto para um arquivo PRÓPRIO da cópia
// (`copiarImagemParaDuplicacao`, useProducts) antes de gravar o produto novo.
// Se uma das cópias falha no meio, nenhum produto é criado -- e as cópias que
// já tinham terminado (ou terminam depois, rede lenta) ficavam no
// armazenamento sem dono, um lote novo a cada "duplicar de novo".
//
// Só se apaga o que tem a cara exata de uma cópia de duplicação DESTA loja
// (`..._copia_<uuid>[-vw|-vj].<ext>` no bucket `products`) e que não é o
// próprio endereço de origem (foto de fora do armazenamento volta como está).
// Numa cópia marcada saem também as 3 cópias reduzidas, que a duplicação
// copiou junto. Melhor esforço: nunca lança.
import { caminhoDaImagemDoProduto } from "@/lib/copiar-imagem-para-duplicacao";
import { lerSupabaseUrl } from "@/lib/env-valores";
import { nomesDasCopias } from "@/lib/piramide-da-foto-nomes";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const NOME_DA_COPIA = new RegExp(
  `_copia_${UUID}(?:(?:-v[wj])?\\.[A-Za-z0-9]{2,5})?$`,
);

function caminhoDaCopiaDaLoja(origem: string, copia: string): string | null {
  if (copia === origem) return null;
  try {
    if (new URL(copia).origin !== new URL(lerSupabaseUrl()).origin) return null;
  } catch {
    return null;
  }
  const caminho = caminhoDaImagemDoProduto(copia);
  if (!caminho || caminho.startsWith("backup/") || caminho.includes(".."))
    return null;
  return NOME_DA_COPIA.test(caminho) ? caminho : null;
}

/**
 * Espera cada cópia (a que ainda está a caminho também) e apaga as que
 * terminaram. `copias`: origem -> promessa da URL da cópia, como a tela de
 * produtos as guarda (`copiasPorUrl`).
 */
export async function apagarCopiasDaDuplicacaoQueFalhou(
  copias: ReadonlyMap<string, Promise<string>>,
): Promise<void> {
  try {
    const resultados = await Promise.allSettled(
      [...copias].map(async ([origem, copia]) =>
        caminhoDaCopiaDaLoja(origem, await copia),
      ),
    );
    const caminhos = resultados.flatMap((r) =>
      r.status === "fulfilled" && r.value
        ? [r.value, ...(nomesDasCopias(r.value) ?? [])]
        : [],
    );
    if (caminhos.length === 0) return;
    const { supabase } = await import("@/lib/supabase");
    const { error } = await supabase.storage.from("products").remove(caminhos);
    if (error) {
      console.error("[apagarCopiasDaDuplicacao] não apagou:", caminhos, error);
    }
  } catch (erro) {
    console.error("[apagarCopiasDaDuplicacao] falha ao apagar:", erro);
  }
}
