// Entrar na lista de lojas que usam o `/render/image/` e DECISÃO DE CUSTO, 02/12/2026.
//
// Todas as lojas moram na organização paga do Supabase, e lá a transformação de
// imagem responde 200 -- mas NÃO é de graça: passadas as 100 primeiras imagens
// de origem distintas da organização, cobra US$ 5 por 1.000 imagens de origem
// por mês (cerca de R$ 4.950/mês a 300 lojas, se todas entrassem). Quem testa
// "a loja responde 200 em /render/" e põe a loja na lista liga essa cobrança
// sem perceber. As lojas novas já são servidas sem custo pela pirâmide de 3
// tamanhos (240/480/960 px). Este teste trava a lista: mexer nela obriga a
// passar por aqui, onde a mensagem diz que quem aprova é o dono.
import {
  ORIGENS_QUE_TRANSFORMAM,
  projetoDaFotoTransforma,
} from "@/lib/imageUrl";
import { describe, expect, it } from "vitest";

// A lista conhecida hoje (02/12/2026): só a Savy.
const LISTA_APROVADA_PELO_DONO = ["https://gnjsrucsmjkajijrakzr.supabase.co"];

const AVISO =
  "Incluir loja em ORIGENS_QUE_TRANSFORMAM (src/lib/imageUrl.ts) custa US$ 5 por " +
  "1.000 imagens de origem por mês (depois das 100 primeiras da organização). " +
  "Peça aprovação do dono e atualize este teste e o runbook " +
  "docs/runbooks/restaurar-ou-mover-loja-que-ja-vende.md. A loja nova já " +
  "tem foto leve pela pirâmide de 3 tamanhos, sem custo.";

describe("lista de lojas com transformação de imagem", () => {
  it("é exatamente a que o dono aprovou", () => {
    expect([...ORIGENS_QUE_TRANSFORMAM].sort(), AVISO).toEqual(
      [...LISTA_APROVADA_PELO_DONO].sort(),
    );
  });

  it("cada loja da lista transforma e nenhuma loja fora dela transforma", () => {
    for (const origem of LISTA_APROVADA_PELO_DONO) {
      expect(
        projetoDaFotoTransforma(`${origem}/storage/v1/object/public/p/a.jpg`),
        AVISO,
      ).toBe(true);
    }
    // IKCOUS (desenvolvimento) e uma loja qualquer nova: nenhuma na lista.
    for (const origem of [
      "https://cafkrminfnokvgjqtkle.supabase.co",
      "https://novalojagratisaaaaaa.supabase.co",
    ]) {
      expect(
        projetoDaFotoTransforma(`${origem}/storage/v1/object/public/p/a.jpg`),
        AVISO,
      ).toBe(false);
    }
  });
});
