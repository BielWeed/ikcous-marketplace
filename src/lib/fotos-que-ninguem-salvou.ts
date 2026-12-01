// A foto que a lojista ENVIOU no formulário de produto e nunca salvou (desistiu
// do produto novo, descartou o rascunho, tirou a foto ou a recortou antes de
// salvar) ficava no armazenamento para sempre: a original e as 3 cópias
// reduzidas, sem nada apontando para elas e pagas por loja.
//
// Apagar é irreversível, então a regra é a do banner (AdminBannersView), mais
// fechada: só sai a foto que
//   1. tem a cara exata de um envio desta tela (`nomeDaFotoEnviada`: este
//      Supabase, bucket `products`, raiz, `<uuid>[-vw|-vj].<ext>`);
//   2. nenhum rascunho de produto guardado no aparelho cita (outro produto,
//      outra aba) -- tirando, se quem chama pedir, o rascunho que a própria
//      tela está deixando para trás;
//   3. nada SALVO no banco usa: galeria ou capa de produto (inclusive o
//      excluído, que a view do painel ainda mostra), variação, item de pedido,
//      item de devolução, banner. A foto e as 3 cópias reduzidas contam.
// Qualquer dúvida (o aparelho não deixa ler o armazenamento, uma consulta
// falhou ou não respondeu) = não apaga nada. Sobrar arquivo custa centavos;
// apagar a foto de um produto à venda é irreversível.
import {
  descartarFotosDoProduto,
  nomeDaFotoEnviada,
} from "@/lib/descartar-fotos-do-produto";
import { lerSupabaseUrl } from "@/lib/env-valores";
import { nomesDasCopias } from "@/lib/piramide-da-foto-nomes";

const PREFIXO_PUBLICO = "/storage/v1/object/public/products/";
// `chaveDoRascunhoDoProduto`: `ikcous_product_form_draft[_edit_<id>]:<uid>`.
const MARCA_DO_RASCUNHO = "ikcous_product_form_draft";

/** As URLs citadas por algum rascunho de produto do aparelho, ou `null` se
 * não deu para ler o armazenamento (aí ninguém pode afirmar que estão livres). */
function citadasEmRascunho(
  urls: readonly string[],
  rascunhoIgnorado: string | null | undefined,
): Set<string> | null {
  try {
    const citadas = new Set<string>();
    for (let i = 0; i < localStorage.length; i++) {
      const chave = localStorage.key(i);
      if (!chave?.includes(MARCA_DO_RASCUNHO) || chave === rascunhoIgnorado) {
        continue;
      }
      const texto = localStorage.getItem(chave) ?? "";
      for (const url of urls) if (texto.includes(url)) citadas.add(url);
    }
    return citadas;
  } catch {
    return null;
  }
}

/** Todos os endereços de cada foto: a original e as cópias reduzidas. */
function enderecosDaFoto(url: string, nome: string): string[] {
  const pasta = `${new URL(lerSupabaseUrl()).origin}${PREFIXO_PUBLICO}`;
  return [url, ...(nomesDasCopias(nome) ?? []).map((c) => `${pasta}${c}`)];
}

type Resposta = { data: Record<string, unknown>[] | null; error: unknown };

/** Os endereços (dentre `enderecos`) que algo salvo no banco usa, ou `null`
 * se alguma consulta falhou. */
async function usadosNoBanco(
  enderecos: readonly string[],
): Promise<Set<string> | null> {
  const { supabase } = await import("@/lib/supabase");
  const lista = [...enderecos];
  // Literal de array do Postgres, com cada endereço entre aspas (o mesmo do
  // `backupProductMediaAfterDelete`).
  const literal = `{${lista.map((u) => JSON.stringify(u)).join(",")}}`;
  // A view e as tabelas não têm as colunas no tipo gerado de forma uniforme.
  const de = (tabela: string) => (supabase.from as any)(tabela);
  const consultas: Array<PromiseLike<Resposta>> = [
    de("vw_produtos_admin")
      .select("imagem_url, imagem_urls")
      .filter("imagem_urls", "ov", literal),
    de("vw_produtos_admin")
      .select("imagem_url, imagem_urls")
      .in("imagem_url", lista),
    de("product_variants").select("image_url").in("image_url", lista),
    de("marketplace_order_items").select("image_url").in("image_url", lista),
    de("devolucao_itens").select("image_url").in("image_url", lista),
    de("banners").select("image_url, desktop_image_url").in("image_url", lista),
    de("banners")
      .select("image_url, desktop_image_url")
      .in("desktop_image_url", lista),
  ];
  const respostas = await Promise.all(consultas);
  const usados = new Set<string>();
  for (const { data, error } of respostas) {
    if (error || !Array.isArray(data)) return null;
    for (const linha of data) {
      for (const valor of Object.values(linha)) {
        const valores = Array.isArray(valor) ? valor : [valor];
        for (const v of valores) {
          if (typeof v === "string" && lista.includes(v)) usados.add(v);
        }
      }
    }
  }
  return usados;
}

/**
 * Apaga do bucket `products` (original + 3 cópias reduzidas) as fotos de
 * `urls` que ninguém salvou -- ver as três regras no topo do arquivo. Devolve
 * as URLs que mandou apagar. Nunca lança.
 *
 * A leitura dos rascunhos é SÍNCRONA, antes de qualquer espera: quem chama ao
 * sair da tela vê o rascunho exatamente como ficou naquele instante.
 */
export async function apagarFotosQueNinguemSalvou(
  urls: readonly string[],
  opcoes: { rascunhoIgnorado?: string | null } = {},
): Promise<string[]> {
  try {
    const candidatas = new Map<string, string>();
    for (const url of urls) {
      const nome = nomeDaFotoEnviada(url);
      if (nome) candidatas.set(url, nome);
    }
    if (candidatas.size === 0) return [];
    const citadas = citadasEmRascunho(
      [...candidatas.keys()],
      opcoes.rascunhoIgnorado,
    );
    if (!citadas) return [];
    const livres = [...candidatas].filter(([url]) => !citadas.has(url));
    if (livres.length === 0) return [];
    const enderecos = new Map(
      livres.map(([url, nome]) => [url, enderecosDaFoto(url, nome)]),
    );
    const usados = await usadosNoBanco([...enderecos.values()].flat());
    if (!usados) return [];
    const apagar = livres
      .map(([url]) => url)
      .filter((url) => !enderecos.get(url)?.some((e) => usados.has(e)));
    if (apagar.length > 0) await descartarFotosDoProduto(apagar);
    return apagar;
  } catch (erro) {
    console.warn("[apagarFotosQueNinguemSalvou] nada apagado:", erro);
    return [];
  }
}
