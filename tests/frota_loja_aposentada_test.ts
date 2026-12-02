// @ts-nocheck
/* eslint-disable security/detect-object-injection, security/detect-non-literal-require -- teste: chaves vêm de constantes e do cadastro de fixture; os caminhos são da árvore temporária criada aqui. */
/**
 * LOJA APOSENTADA (02/12/2026, achado M3 de CACA-SAIDA-DE-LOJA-02-12): quando uma
 * loja sai, a entrada dela no lojas.json ganha `aposentada: true` e o endereço
 * <slug>.vercel.app fica RESERVADO (decisão C3: nunca reaproveitado, as clientes
 * antigas ainda têm o link). Antes, o validador (lojas.cjs) recusava o campo
 * ("campo desconhecido aposentada") e TODO leitor do cadastro falhava fechado:
 * marcar uma loja derrubava a frota inteira, então o dono só podia APAGAR a
 * entrada, e o endereço ficava livre para a próxima loja.
 *
 * O QUE ESTES TESTES MEDEM (com o validador de verdade, sem dublê dele):
 *  (a) um lojas.json com uma loja aposentada é lido normalmente, o cadastro das
 *      outras lojas sai idêntico, e `aposentada` malformada continua falhando fechado;
 *  (b) o ref da aposentada nunca é de uma loja nova (o endereço em si, que o
 *      nova-loja recusa lendo o JSON cru, é provado em
 *      tests/frota_nova_loja_comando_test.ts, "endereco (C3)");
 *  (c) a aposentada não entra em nenhuma rodada: nem em assinantes, nem no mapa
 *      de refs, nem no inventário do orquestrador, nem nos workflows gerados, e o
 *      passo de workflow a recusa como "loja desconhecida".
 */
import { createRequire } from "node:module";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { montarInventario } from "../scripts/frota/orquestrador/inventario.mjs";

const require = createRequire(import.meta.url);
const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const lojasMod = require(join(RAIZ, "scripts/frota/lojas.cjs"));
const gerador = require(join(RAIZ, "scripts/frota/lojas-nos-workflows.cjs"));

const SAIU = "loja-que-saiu";
const REF_SAIU = "qrstuvwxyzqrstuvwxyz";
const SEGREDO_SAIU = "SUPABASE_ACCESS_TOKEN_LOJA_QUE_SAIU";

const jsonDeHoje = () =>
  JSON.parse(Deno.readTextFileSync(join(RAIZ, "scripts/frota/lojas.json")));

/** O lojas.json de hoje + uma loja que saiu, marcada `aposentada` (ou como pedido). */
function jsonComAposentada(marca = true) {
  const j = jsonDeHoje();
  j.lojas[SAIU] = {
    ref: REF_SAIU,
    classe: "assinante",
    apelido: "Loja Saiu",
    segredoDoToken: SEGREDO_SAIU,
    functionsNomeadas: false,
    aposentada: marca,
  };
  return j;
}

Deno.test("aposentada (a): o lojas.json com uma loja aposentada é lido, e as outras lojas saem idênticas", () => {
  const hoje = lojasMod.validarCadastro(jsonDeHoje());
  const comAposentada = lojasMod.validarCadastro(jsonComAposentada());
  assertEquals(
    JSON.stringify(comAposentada.lojas),
    JSON.stringify(hoje.lojas),
    "marcar uma loja não pode mexer no cadastro das outras",
  );
  assertEquals(comAposentada.aposentadas, [SAIU]);
  assertEquals(hoje.aposentadas, []);
});

Deno.test("aposentada (a): carregarLojas lê do disco o arquivo com a aposentada (o caminho que todo workflow usa)", () => {
  const dir = Deno.makeTempDirSync({ prefix: "lojas-aposentada-" });
  try {
    const arquivo = join(dir, "lojas.json");
    Deno.writeTextFileSync(arquivo, JSON.stringify(jsonComAposentada()));
    const cad = lojasMod.carregarLojas(arquivo);
    assertEquals(cad.aposentadas, [SAIU]);
    assert(Object.hasOwn(cad.lojas, "savy"));
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("aposentada (a): `aposentada` que não é booleano falha FECHADO; `false` é loja ativa comum", () => {
  for (const ruim of ["sim", "true", 1, 0, null, {}, []]) {
    let msg = "";
    try {
      lojasMod.validarCadastro(jsonComAposentada(ruim));
    } catch (e) {
      msg = e.message;
    }
    assertStringIncludes(
      msg,
      "aposentada precisa ser true ou false",
      String(ruim),
    );
  }
  const ativa = lojasMod.validarCadastro(jsonComAposentada(false));
  assertEquals(ativa.aposentadas, []);
  assert(Object.hasOwn(ativa.lojas, SAIU), "aposentada:false = loja ativa");
});

Deno.test("aposentada (a): a aposentada continua sendo validada como loja (ref torto, campo estranho e nome fora do formato recusam)", () => {
  const recusa = (alterar, trecho) => {
    const j = jsonComAposentada();
    alterar(j);
    let msg = "";
    try {
      lojasMod.validarCadastro(j);
    } catch (e) {
      msg = e.message;
    }
    assertStringIncludes(msg, trecho);
  };
  recusa((j) => (j.lojas[SAIU].ref = "abc"), "ref precisa casar");
  recusa((j) => (j.lojas[SAIU].extra = 1), "campo desconhecido extra");
  recusa((j) => (j.lojas["Loja Saiu"] = j.lojas[SAIU]), "fora do formato");
});

Deno.test("aposentada (b): o ref da loja que saiu continua reservado, nenhuma loja nova o recebe (um banco, uma loja)", () => {
  const j = jsonComAposentada();
  j.lojas["loja-nova"] = {
    ref: REF_SAIU,
    classe: "assinante",
    apelido: "Nova",
    segredoDoToken: "SUPABASE_ACCESS_TOKEN_LOJA_NOVA",
    functionsNomeadas: false,
  };
  let msg = "";
  try {
    lojasMod.validarCadastro(j);
  } catch (e) {
    msg = e.message;
  }
  assertStringIncludes(msg, "um banco, uma loja");
});

Deno.test("aposentada (c): fora de assinantes, do mapa de refs e dos alvos dos scripts", () => {
  const cad = lojasMod.validarCadastro(jsonComAposentada());
  assert(!lojasMod.assinantes(cad).some((l) => l.projeto === SAIU));
  assert(!Object.hasOwn(lojasMod.refsPorProjeto(cad), SAIU));
  assert(!Object.hasOwn(lojasMod.alvosDasAssinantes(cad), SAIU));
  assertEquals(lojasMod.lojaDoProjeto(SAIU, cad), null);
});

Deno.test("aposentada (c): o passo de workflow recusa a aposentada como loja desconhecida, sem ler segredo", () => {
  const cad = lojasMod.validarCadastro(jsonComAposentada());
  const out = [];
  const codigo = lojasMod.cli(["validar", SAIU], {
    saida: { out: (l) => out.push(l), err: (l) => out.push(l) },
    cadastro: cad,
    env: { [SEGREDO_SAIU]: "valor" },
  });
  assertEquals(codigo, 1);
  assertStringIncludes(out.join("\n"), "::error::loja desconhecida");
});

Deno.test("aposentada (c): o inventário do orquestrador não a atualiza nem a lista como recusada", () => {
  const ikcous = "cafkrminfnokvgjqtkle";
  const savy = "gnjsrucsmjkajijrakzr";
  const canal = (nome, alvo, extra = {}) => ({
    nome,
    migrations: alvo,
    functions: alvo,
    functionsPublicaveis: ["criar-pagamento"],
    ...extra,
  });
  const canais = {
    canais: {
      [ikcous]: canal("IKCOUS", "ikcous-publicada", { canario: true }),
      [savy]: canal("Savy", "savy"),
    },
  };
  const hoje = montarInventario({
    cadastro: lojasMod.validarCadastro(jsonDeHoje()),
    canais,
  });
  const comAposentada = montarInventario({
    cadastro: lojasMod.validarCadastro(jsonComAposentada()),
    canais,
  });
  assertEquals(comAposentada, hoje);
  assert(!comAposentada.lojas.some((l) => l.projeto === SAIU));
  assert(!comAposentada.recusadas.some((l) => l.projeto === SAIU));
});

Deno.test("aposentada (c): os workflows gerados não ganham menu nem segredo da aposentada (o YAML volta idêntico)", () => {
  const hoje = lojasMod.validarCadastro(jsonDeHoje());
  const comAposentada = lojasMod.validarCadastro(jsonComAposentada());
  for (const arquivo of gerador.workflowsComBlocos(gerador.DIR_WORKFLOWS)) {
    const atual = Deno.readTextFileSync(arquivo);
    assertEquals(
      gerador.sincronizar(atual, comAposentada),
      gerador.sincronizar(atual, hoje),
      arquivo,
    );
  }
});
