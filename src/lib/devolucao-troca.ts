// A peça que a loja ENTREGA na troca (20261683000000) — código SÓ do painel.
//
// Mora fora de `src/lib/devolucao.ts` de propósito: aquele módulo entra num
// chunk que a vitrine baixa (a ficha de devolução da cliente usa ele), e tudo o
// que se acrescenta lá pesa para qualquer visitante (PR #2280: +0,47 kB no teto
// da vitrine). Aqui só o painel importa.
import { lerResultadoConclusao } from "@/lib/devolucao";
import type {
  PecaEntregueNaConclusao,
  ResultadoConclusaoDoPainel,
} from "@/types/devolucao";

type Objeto = Record<string, unknown>;

const ehObjeto = (v: unknown): v is Objeto =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const texto = (v: unknown): string | null => (typeof v === "string" ? v : null);

const numero = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

/** Lê um campo do objeto sem indexação dinâmica solta. */
const campo = (o: Objeto, chave: string): unknown =>
  Object.prototype.hasOwnProperty.call(o, chave)
    ? Object.getOwnPropertyDescriptor(o, chave)?.value
    : undefined;

/**
 * `entregues` da conclusão. Ausente (loja sem a migration) ou ilegível: lista
 * vazia. Linha sem produto ou sem quantidade positiva fica de fora: o aviso
 * nunca inventa uma peça que o servidor não disse.
 */
function lerPecasEntregues(v: unknown): PecaEntregueNaConclusao[] {
  if (!Array.isArray(v)) return [];
  const pecas: PecaEntregueNaConclusao[] = [];
  for (const linha of v) {
    if (!ehObjeto(linha)) continue;
    const productId = texto(campo(linha, "product_id"));
    const quantidade = numero(campo(linha, "quantidade"));
    const produto = texto(campo(linha, "produto"));
    if (!productId || !produto || quantidade === null || quantidade <= 0) {
      continue;
    }
    const tamanho = texto(campo(linha, "tamanho"));
    pecas.push({
      product_id: productId,
      variant_id: texto(campo(linha, "variant_id")),
      quantidade,
      produto,
      tamanho: tamanho?.trim() ? tamanho.trim() : null,
    });
  }
  return pecas;
}

/** `admin_devolucao_concluir` lido pelo painel: o de sempre + `entregues`. */
export function lerResultadoConclusaoDoPainel(
  v: unknown,
): ResultadoConclusaoDoPainel | null {
  const base = lerResultadoConclusao(v);
  if (!base || !ehObjeto(v)) return null;
  return { ...base, entregues: lerPecasEntregues(campo(v, "entregues")) };
}

/** "1 Blusa G" — quantidade, produto e, se houver, o tamanho. */
export function rotuloDaPecaEntregue(peca: {
  quantidade: number;
  produto: string;
  tamanho: string | null;
}): string {
  return [String(peca.quantidade), peca.produto.trim(), peca.tamanho ?? ""]
    .filter((parte) => parte !== "")
    .join(" ");
}

/**
 * O que a conclusão da troca diz sobre o estoque: "Saiu do estoque: 1 Blusa G."
 * Sem peça entregue, texto vazio.
 */
export function fraseDasPecasEntregues(
  pecas: readonly PecaEntregueNaConclusao[],
): string {
  if (pecas.length === 0) return "";
  return `Saiu do estoque: ${pecas.map(rotuloDaPecaEntregue).join(", ")}.`;
}
