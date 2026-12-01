// @ts-nocheck
/* eslint-disable security/detect-object-injection -- dublês de teste: as chaves vêm do cadastro lido pelo próprio teste e de literais fixos, nunca de entrada externa. */
/**
 * scripts/publicacao/publicar-functions-da-loja.sh — a validação (lista
 * fechada da loja cliente, veto à send-order-whatsapp) e a sequência INTEIRA
 * do ramo da loja ASSINANTE de .github/workflows/publicar-functions.yml, que
 * até 6ec20ff56 moravam no YAML (01/12/2026, T1-bis do plano E2 "um disparo
 * por versão": o job da frota precisa publicar pelo MESMO código, nunca por um
 * `supabase functions deploy` cru).
 *
 * Aqui o ARQUIVO roda de verdade, num bash filho, numa cópia mínima da árvore
 * com uma loja assinante INVENTADA no cadastro (ref que não existe) e um
 * ambiente LIMPO com um token inventado aqui mesmo. O `supabase` e a prova do
 * dinheiro (`node scripts/publicacao/verificar-pagamentos-ikcous.cjs`) são
 * funções do bash exportadas (ganham de qualquer binário do PATH) que anotam,
 * em ordem, cada chamada e as variáveis que ela enxerga. Nenhuma rede.
 *
 * O CONTROLE da mudança de lugar (o workflow de hoje, com cada chamada trocada
 * pelo corpo da etapa, é o workflow de 6ec20ff56, linha por linha, fora os
 * comentários) só roda onde o commit 6ec20ff56 existe no clone: no CI o
 * checkout é raso e o caso aparece como IGNORADO, nunca como verde. Ele prova
 * a MUDANÇA DE LUGAR; quem mudar a lógica de propósito apaga esse caso no
 * mesmo commit (o comportamento segue coberto pelos testes daqui e de
 * tests/ci_publicar_functions_test.ts).
 */
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";
import {
  ARQUIVO_DA_LOJA,
  ETAPAS_DA_LOJA,
  corpoDaEtapa,
  etapasChamadas,
  expandirWorkflow,
} from "./publicar_functions_da_loja_corpo.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const CAMINHO_WORKFLOW = ".github/workflows/publicar-functions.yml";
const COMMIT_DO_YAML = "6ec20ff56";
const SHA = "a".repeat(40);
const TOKEN_FALSO = "token-falso-do-teste";
const NOVA = "loja-teste-publicar";
const REF_NOVA = "lojatestedopublicarx";
const SEGREDO_NOVO = "SUPABASE_ACCESS_TOKEN_TESTE_PUBLICAR";
const FORA_DA_LISTA = "funcao-fora-da-lista";

const lerDoRepo = (rel: string) => Deno.readTextFileSync(join(RAIZ, rel));
const semComentarios = (texto: string) =>
  texto
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");

/** Cópia mínima da árvore: o arquivo, o cadastro (com a loja inventada) e as
 * functions que os casos pedem. */
function arvoreDeTeste(): string {
  const raiz = Deno.makeTempDirSync({ prefix: "publicar-da-loja-" });
  const copiar = (rel: string) => {
    const destino = join(raiz, rel);
    Deno.mkdirSync(join(destino, ".."), { recursive: true });
    Deno.copyFileSync(join(RAIZ, rel), destino);
  };
  for (const rel of [
    ARQUIVO_DA_LOJA,
    "scripts/frota/lojas.cjs",
    "scripts/frota/org-central.cjs",
    "scripts/frota/org-central.json",
  ])
    copiar(rel);
  const cadastro = JSON.parse(lerDoRepo("scripts/frota/lojas.json"));
  cadastro.lojas = {
    ...cadastro.lojas,
    [NOVA]: {
      ref: REF_NOVA,
      classe: "assinante",
      apelido: "Loja Teste do Publicar",
      segredoDoToken: SEGREDO_NOVO,
      functionsNomeadas: false,
    },
  };
  Deno.writeTextFileSync(
    join(raiz, "scripts/frota/lojas.json"),
    JSON.stringify(cadastro, null, 2),
  );
  for (const n of [
    "criar-pagamento",
    "webhook-mercadopago",
    "send-push",
    "send-order-whatsapp",
    FORA_DA_LISTA,
  ]) {
    Deno.mkdirSync(join(raiz, "supabase/functions", n), { recursive: true });
    Deno.writeTextFileSync(join(raiz, "supabase/functions", n, "index.ts"), "");
  }
  return raiz;
}

/** Os falsos: `supabase` e a prova do dinheiro anotam a chamada e as chaves
 * do ambiente que enxergam; todo o resto do `node` é o node de verdade (o
 * `alvo` precisa do scripts/frota/lojas.cjs). */
const FALSOS = String.raw`
chaves() { env | cut -d= -f1 | grep -E '^(PROJETO|PEDIDAS|EXPECTED_SHA|SEGREDO|REF|NOMES|SUPABASE_ACCESS_TOKEN)$' | sort | tr '\n' ' '; }
supabase() {
  case "$1 $2" in
    "functions list")
      echo "list $4 antes=$(grep -c 'No ar ANTES' "$GITHUB_STEP_SUMMARY" || true) env=[$(chaves)]" >> "$REGISTRO_DO_TESTE"
      if [ "\${LISTA_FALHA:-}" = "1" ]; then echo "lista falsa falhou" >&2; return 1; fi
      echo "NAME | VERSION | lista-falsa-de-$4" ;;
    "functions deploy")
      echo "deploy $3 $5 $6 antes=$(grep -c 'No ar ANTES' "$GITHUB_STEP_SUMMARY" || true) env=[$(chaves)]" >> "$REGISTRO_DO_TESTE"
      if [ "\${DEPLOY_FALHA:-}" = "$3" ]; then return 7; fi ;;
    *) echo "supabase inesperado: $*" >> "$REGISTRO_DO_TESTE"; return 99 ;;
  esac
}
node() {
  if [ "$1" = "scripts/publicacao/verificar-pagamentos-ikcous.cjs" ]; then
    echo "prova $2 $3 env=[$(chaves)]" >> "$REGISTRO_DO_TESTE"
    return "\${PROVA_SAI:-0}"
  fi
  echo "node-cadastro $1 $2 env=[$(chaves)]" >> "$REGISTRO_DO_TESTE"
  command node "$@"
}
export -f chaves supabase node
`.replaceAll("\\${", "${");

/** O ambiente mínimo do filho (sem herdar nada do processo de teste). */
function ambienteBase(): Record<string, string> {
  const chaves = [
    "PATH",
    "Path",
    "SystemRoot",
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "TMPDIR",
    "HOME",
  ];
  return Object.fromEntries(
    chaves.map((k) => [k, Deno.env.get(k)]).filter(([, v]) => v !== undefined),
  );
}

/** Roda `bash <arquivo> <etapa>` na árvore de teste, com os falsos. */
async function rodar(
  etapa: string,
  extra: Record<string, string> = {},
  raiz = arvoreDeTeste(),
) {
  const registro = join(raiz, "registro.txt");
  const resumo = join(raiz, "resumo.md");
  const saida = join(raiz, "saida.txt");
  for (const f of [registro, resumo, saida]) Deno.writeTextFileSync(f, "");
  const r = await new Deno.Command("bash", {
    args: ["-c", `${FALSOS}\nbash ${ARQUIVO_DA_LOJA} ${etapa}`],
    cwd: raiz,
    clearEnv: true,
    env: {
      ...ambienteBase(),
      PROJETO: NOVA,
      PEDIDAS: "criar-pagamento,webhook-mercadopago",
      EXPECTED_SHA: SHA,
      GITHUB_SHA: SHA,
      GITHUB_OUTPUT: saida,
      GITHUB_STEP_SUMMARY: resumo,
      SUPABASE_ACCESS_TOKEN: TOKEN_FALSO,
      REGISTRO_DO_TESTE: registro,
      ...extra,
    },
    stdout: "piped",
    stderr: "piped",
  }).output();
  const dec = new TextDecoder();
  const linhas = Deno.readTextFileSync(registro)
    .split("\n")
    .filter((l) => l.trim() !== "");
  const out = {
    codigo: r.code,
    texto: dec.decode(r.stdout) + dec.decode(r.stderr),
    // só o que toca a loja (o node do cadastro fica à parte)
    chamadas: linhas.filter((l) => !l.startsWith("node-cadastro ")),
    cadastro: linhas.filter((l) => l.startsWith("node-cadastro ")),
    resumo: Deno.readTextFileSync(resumo),
    saida: Deno.readTextFileSync(saida),
  };
  Deno.removeSync(raiz, { recursive: true });
  return out;
}

const tipo = (l: string) => l.split(" ")[0];

// ---------------------------------------------------------------------------
// 1. A lista fechada e o veto, pela sequência inteira
// ---------------------------------------------------------------------------

Deno.test("function fora da lista fechada é recusada antes de qualquer chamada à loja", async () => {
  const r = await rodar("loja", { PEDIDAS: FORA_DA_LISTA });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(
    r.texto,
    `::error::Loja cliente (${NOVA}) só admite as cinco Functions financeiras (mais as oito nomeadas`,
  );
  assertEquals(r.chamadas, [], "nenhuma lista, prova nem deploy");
  assertEquals(r.resumo, "");
});

Deno.test("function nomeada numa loja sem functionsNomeadas é recusada, também no meio do pedido", async () => {
  for (const pedidas of ["send-push", "criar-pagamento send-push"]) {
    const r = await rodar("loja", { PEDIDAS: pedidas });
    assertEquals(r.codigo, 1, r.texto);
    assertStringIncludes(
      r.texto,
      `::error::Loja cliente (${NOVA}) só admite as cinco Functions financeiras (as outras oito nomeadas só sobem na IKCOUS e na Savy)`,
    );
    assertEquals(r.chamadas, [], pedidas);
  }
});

Deno.test("send-order-whatsapp é recusada, sozinha ou no meio das financeiras", async () => {
  for (const pedidas of [
    "send-order-whatsapp",
    "criar-pagamento,send-order-whatsapp",
  ]) {
    const r = await rodar("loja", { PEDIDAS: pedidas });
    assertEquals(r.codigo, 1, r.texto);
    assertStringIncludes(
      r.texto,
      "::error::send-order-whatsapp foi despublicada em 11/08/2026 e não volta (DEPLOYMENT.md §2)",
    );
    assertEquals(r.chamadas, [], pedidas);
  }
});

Deno.test("expected_sha diferente do SHA do run é recusado antes de qualquer chamada à loja", async () => {
  const r = await rodar("loja", { EXPECTED_SHA: "b".repeat(40) });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(
    r.texto,
    "exige expected_sha completo e igual ao GITHUB_SHA",
  );
  assertEquals(r.chamadas, []);
});

Deno.test("a sequência é só da loja assinante: IKCOUS, loja e sandbox têm passos próprios e são recusadas sem chamada", async () => {
  for (const projeto of ["ikcous-publicada", "loja", "sandbox"]) {
    const r = await rodar("loja", { PROJETO: projeto });
    assertEquals(r.codigo, 1, `${projeto}: ${r.texto}`);
    assertStringIncludes(r.texto, `::error::${projeto} tem passos próprios`);
    assertEquals(r.chamadas, [], projeto);
    assertEquals(r.cadastro, [], `${projeto}: nem o cadastro é lido`);
  }
});

Deno.test("etapa loja pedindo send-order-whatsapp em IKCOUS, loja e sandbox: quem recusa é a guarda da sequência, antes do cadastro e do veto", async () => {
  for (const projeto of ["ikcous-publicada", "loja", "sandbox"]) {
    const r = await rodar("loja", {
      PROJETO: projeto,
      PEDIDAS: "send-order-whatsapp",
    });
    assertEquals(r.codigo, 1, `${projeto}: ${r.texto}`);
    assertStringIncludes(r.texto, `::error::${projeto} tem passos próprios`);
    assert(!r.texto.includes("send-order-whatsapp foi despublicada"), r.texto);
    assertEquals(r.chamadas, [], projeto);
    assertEquals(r.cadastro, [], `${projeto}: nem o cadastro é lido`);
  }
});

// ---------------------------------------------------------------------------
// 1b. A etapa alvo pelo ARQUIVO real nas lojas que não passam pela sequência
// (o workflow chama `alvo` para TODA loja). Os controles do corpo só olham o
// que está entre os marcadores CORPO; estes casos rodam o arquivo inteiro, com
// o despacho `alvo)` e o que estiver fora dos marcadores.
// ---------------------------------------------------------------------------

const CADASTRO_REAL = JSON.parse(lerDoRepo("scripts/frota/lojas.json")).lojas;
const refDasFunctions = (projeto: string) =>
  CADASTRO_REAL[projeto].refDasFunctions ?? CADASTRO_REAL[projeto].ref;

Deno.test("etapa alvo: send-order-whatsapp é vetada em sandbox, loja (legado), IKCOUS e assinante, sozinha ou no meio, sem nada no GITHUB_OUTPUT", async () => {
  for (const projeto of ["sandbox", "loja", "ikcous-publicada", NOVA]) {
    for (const pedidas of [
      "send-order-whatsapp",
      "criar-pagamento,send-order-whatsapp",
    ]) {
      const r = await rodar("alvo", { PROJETO: projeto, PEDIDAS: pedidas });
      const caso = `${projeto} / ${pedidas}`;
      assertEquals(r.codigo, 1, `${caso}: ${r.texto}`);
      assertStringIncludes(
        r.texto,
        "::error::send-order-whatsapp foi despublicada em 11/08/2026 e não volta (DEPLOYMENT.md §2)",
        caso,
      );
      assertEquals(r.saida, "", caso);
      assertEquals(r.chamadas, [], caso);
    }
  }
});

Deno.test("etapa alvo: sandbox e loja (legado) aceitam uma function existente fora da lista da assinante, como hoje, com o ref das functions do cadastro", async () => {
  // a `loja` publica functions noutro projeto (refDasFunctions): o alvo tem
  // de devolver esse, não o ref do banco
  assert(refDasFunctions("loja") !== CADASTRO_REAL.loja.ref);
  for (const projeto of ["sandbox", "loja"]) {
    const r = await rodar("alvo", {
      PROJETO: projeto,
      PEDIDAS: `criar-pagamento,${FORA_DA_LISTA}`,
    });
    assertEquals(r.codigo, 0, `${projeto}: ${r.texto}`);
    assertEquals(
      r.saida,
      [
        `ref=${refDasFunctions(projeto)}`,
        `segredo=${CADASTRO_REAL[projeto].segredoDoToken}`,
        `nomes=criar-pagamento ${FORA_DA_LISTA}`,
        "modo=publicar",
        "",
      ].join("\n"),
      projeto,
    );
    assertEquals(r.chamadas, [], projeto);
  }
});

Deno.test("etapa alvo: a IKCOUS aceita financeira e nomeada (functionsNomeadas), com o segredo dela, e recusa o que está fora da lista", async () => {
  const ok = await rodar("alvo", {
    PROJETO: "ikcous-publicada",
    PEDIDAS: "criar-pagamento send-push",
  });
  assertEquals(ok.codigo, 0, ok.texto);
  assertEquals(
    ok.saida,
    [
      `ref=${refDasFunctions("ikcous-publicada")}`,
      `segredo=${CADASTRO_REAL["ikcous-publicada"].segredoDoToken}`,
      "nomes=criar-pagamento send-push",
      "modo=publicar",
      "",
    ].join("\n"),
  );
  const fora = await rodar("alvo", {
    PROJETO: "ikcous-publicada",
    PEDIDAS: FORA_DA_LISTA,
  });
  assertEquals(fora.codigo, 1, fora.texto);
  assertStringIncludes(
    fora.texto,
    "::error::Loja cliente (ikcous-publicada) só admite as cinco Functions financeiras (mais as oito nomeadas",
  );
  assertEquals(fora.saida, "");
});

// ---------------------------------------------------------------------------
// 2. A ordem: ANTES gravado, prova do dinheiro, deploy, lista do depois
// ---------------------------------------------------------------------------

Deno.test("caminho feliz: ANTES no resumo, prova do dinheiro, um deploy por nome e a lista do depois, nessa ordem", async () => {
  const r = await rodar("loja");
  assertEquals(r.codigo, 0, r.texto);
  assertEquals(r.chamadas.map(tipo), [
    "list",
    "prova",
    "deploy",
    "deploy",
    "list",
  ]);
  assert(r.chamadas[0].startsWith(`list ${REF_NOVA} antes=0`), r.chamadas[0]);
  assert(r.chamadas[1].startsWith(`prova --loja ${NOVA} `), r.chamadas[1]);
  // o "No ar ANTES" já está no resumo quando o primeiro deploy começa
  assert(
    r.chamadas[2].startsWith(
      `deploy criar-pagamento ${REF_NOVA} --yes antes=1 `,
    ),
    r.chamadas[2],
  );
  assert(
    r.chamadas[3].startsWith(
      `deploy webhook-mercadopago ${REF_NOVA} --yes antes=1 `,
    ),
    r.chamadas[3],
  );
  const iAntes = r.resumo.indexOf(`## No ar ANTES em \`${REF_NOVA}\``);
  const iDepois = r.resumo.indexOf(`## Publicado em \`${REF_NOVA}\``);
  assert(iAntes >= 0 && iDepois > iAntes, r.resumo);
  assertStringIncludes(r.resumo, `lista-falsa-de-${REF_NOVA}`);
  assertStringIncludes(r.texto, `Projeto: ${NOVA} (${REF_NOVA})`);
  assertStringIncludes(
    r.texto,
    `::group::supabase functions deploy criar-pagamento --project-ref ${REF_NOVA}`,
  );
});

Deno.test("prova do dinheiro que falha = ZERO deploys e nenhuma lista do depois, com o código da prova", async () => {
  const r = await rodar("loja", { PROVA_SAI: "5" });
  assertEquals(r.codigo, 5, r.texto);
  assertEquals(r.chamadas.map(tipo), ["list", "prova"]);
  assertStringIncludes(r.resumo, "## No ar ANTES");
  assert(!r.resumo.includes("## Publicado"), r.resumo);
});

Deno.test("lista do ANTES que falha = nem prova nem deploy, e o motivo dito", async () => {
  const r = await rodar("loja", { LISTA_FALHA: "1" });
  assertEquals(r.codigo, 1, r.texto);
  assertEquals(r.chamadas.map(tipo), ["list"]);
  assertStringIncludes(
    r.texto,
    `::error::não deu para listar o que está no ar em ${REF_NOVA} ANTES do deploy`,
  );
  assertEquals(r.resumo, "");
});

Deno.test("segredo vazio = para antes da lista, da prova e do deploy, dizendo o NOME do segredo", async () => {
  const r = await rodar("loja", { SUPABASE_ACCESS_TOKEN: "" });
  assertEquals(r.codigo, 1, r.texto);
  assertStringIncludes(
    r.texto,
    `::error::segredo ${SEGREDO_NOVO} ausente no repositório`,
  );
  assertEquals(r.chamadas, []);
});

Deno.test("deploy que falha no meio para a sequência com o código do CLI: nenhum deploy seguinte e nenhuma lista do depois", async () => {
  const r = await rodar("loja", { DEPLOY_FALHA: "criar-pagamento" });
  assertEquals(r.codigo, 7, r.texto);
  assertEquals(r.chamadas.map(tipo), ["list", "prova", "deploy"]);
});

// ---------------------------------------------------------------------------
// 3. Cada etapa vê SÓ as variáveis do passo correspondente do workflow
// ---------------------------------------------------------------------------

Deno.test("cada etapa enxerga só o env do seu passo: o cadastro sem token, a prova sem REF/NOMES, o deploy sem PROJETO/PEDIDAS", async () => {
  const r = await rodar("loja", {
    // variáveis que um chamador deixasse por aí não vazam para as etapas
    REF: "refdochamadorerradoz",
    NOMES: "nome-do-chamador",
    SEGREDO: "SEGREDO_DO_CHAMADOR",
  });
  assertEquals(r.codigo, 0, r.texto);
  assert(r.cadastro.length > 0);
  for (const l of r.cadastro)
    assert(l.endsWith("env=[EXPECTED_SHA PEDIDAS PROJETO ]"), l);
  const [antes, prova, deploy, , depois] = r.chamadas;
  assert(antes.endsWith("env=[REF SUPABASE_ACCESS_TOKEN ]"), antes);
  assert(prova.endsWith("env=[PROJETO SUPABASE_ACCESS_TOKEN ]"), prova);
  assert(deploy.endsWith("env=[NOMES REF SUPABASE_ACCESS_TOKEN ]"), deploy);
  assert(depois.endsWith("env=[REF SUPABASE_ACCESS_TOKEN ]"), depois);
  assert(!r.chamadas.join("\n").includes("refdochamadorerradoz"));
  assert(!r.chamadas.join("\n").includes("nome-do-chamador"));
});

Deno.test("etapa desconhecida ou ausente: uso errado (saída 2), nenhuma chamada", async () => {
  for (const etapa of ["", "deploy", "tudo"]) {
    const r = await rodar(etapa);
    assertEquals(r.codigo, 2, `${JSON.stringify(etapa)}: ${r.texto}`);
    assertEquals(r.chamadas, []);
  }
});

// ---------------------------------------------------------------------------
// 4. O workflow chama o arquivo, na MESMA ordem da sequência
// ---------------------------------------------------------------------------

Deno.test("publicar-functions.yml: a validação e os passos da assinante chamam o arquivo, na ordem da sequência, sem deploy cru", () => {
  const yaml = lerDoRepo(CAMINHO_WORKFLOW);
  assertEquals(etapasChamadas(yaml), ["alvo", ...ETAPAS_DA_LOJA]);
  // os passos da assinante (a guarda deles) chamam o arquivo e nada mais
  const passos = yaml.split("\n      - ").slice(1);
  const daAssinante = passos.filter((p) =>
    p.includes(
      "if: inputs.projeto != 'ikcous-publicada' && inputs.projeto != 'loja' && inputs.projeto != 'sandbox'",
    ),
  );
  assertEquals(
    daAssinante.map((p) => p.match(/\n\s+run: (.+)/)?.[1]),
    ETAPAS_DA_LOJA.map((e) => `bash ${ARQUIVO_DA_LOJA} ${e}`),
  );
  for (const p of daAssinante)
    assert(!semComentarios(p).includes("supabase functions deploy"), p);
  // a sequência do arquivo (o caminho do job da frota) é a mesma ordem
  const sh = lerDoRepo(ARQUIVO_DA_LOJA);
  const corpoDaSequencia = sh.slice(sh.indexOf("sequencia_da_loja() {"));
  const chamadas = [...corpoDaSequencia.matchAll(/bash "\$0" ([a-z-]+)/g)].map(
    (m) => m[1],
  );
  assertEquals(chamadas, ["alvo", ...ETAPAS_DA_LOJA]);
});

// ---------------------------------------------------------------------------
// 5. CONTROLE da mudança de lugar (só com o histórico no clone)
// ---------------------------------------------------------------------------

async function yamlAntigo(): Promise<string | null> {
  const r = await new Deno.Command("git", {
    args: ["-C", RAIZ, "show", `${COMMIT_DO_YAML}:${CAMINHO_WORKFLOW}`],
    stdout: "piped",
    stderr: "piped",
  }).output();
  return r.code === 0 ? new TextDecoder().decode(r.stdout) : null;
}
const temHistorico =
  new Deno.Command("git", {
    args: ["-C", RAIZ, "cat-file", "-e", `${COMMIT_DO_YAML}^{commit}`],
    stdout: "null",
    stderr: "null",
  }).outputSync().code === 0;

/** Linhas não vazias, sem comentário e sem espaço no fim. */
const linhasDeCodigo = (s: string) =>
  semComentarios(s)
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l !== "");
const semEspaco = (s: string) => s.replace(/\s+/g, "");

/** O corpo do `run:` de um passo do YAML antigo, pelo `name:`. */
function runAntigo(yaml: string, nome: string): string {
  const passo = yaml
    .split("\n      - ")
    .find((p) => p.startsWith(`name: ${nome}\n`));
  assert(passo, `passo ${nome} não achado em ${COMMIT_DO_YAML}`);
  const i = passo.indexOf("run: ");
  return passo.slice(i + "run: ".length).replace(/^\|\n/, "");
}

const PASSO_DA_ETAPA = {
  alvo: "Resolve o projeto e valida os nomes",
  "conferir-segredo": "Confere o segredo da loja assinante",
  "no-ar-antes": "Lista o que está no ar ANTES na loja assinante",
  prova: "Prova somente leitura do banco da loja assinante antes de publicar",
  publicar: "Publica loja assinante, uma function por vez",
  publicado: "Lista o que ficou publicado na loja assinante",
};

Deno.test({
  name: "CONTROLE: o workflow de hoje, com cada chamada trocada pelo corpo da etapa, é o de 6ec20ff56 linha por linha (fora comentários)",
  ignore: !temHistorico,
  fn: async () => {
    const antigo = await yamlAntigo();
    assert(antigo);
    const expandido = expandirWorkflow(
      lerDoRepo(CAMINHO_WORKFLOW),
      lerDoRepo(ARQUIVO_DA_LOJA),
    );
    assertEquals(linhasDeCodigo(expandido), linhasDeCodigo(antigo));
  },
});

Deno.test({
  name: "CONTROLE: o corpo de cada etapa é o run: do passo de 6ec20ff56, ignorando espaço",
  ignore: !temHistorico,
  fn: async () => {
    const antigo = await yamlAntigo();
    assert(antigo);
    const sh = lerDoRepo(ARQUIVO_DA_LOJA);
    for (const [etapa, nome] of Object.entries(PASSO_DA_ETAPA))
      assertEquals(
        semEspaco(corpoDaEtapa(sh, etapa)),
        semEspaco(runAntigo(antigo, nome)),
        etapa,
      );
  },
});

Deno.test({
  name: "CONTROLE do controle: uma letra trocada no corpo reprova as duas comparações",
  ignore: !temHistorico,
  fn: async () => {
    const antigo = await yamlAntigo();
    assert(antigo);
    const sh = lerDoRepo(ARQUIVO_DA_LOJA);
    const mutado = sh.replace(
      "criar-pagamento|webhook-mercadopago|",
      "criar-pagamento|webhook-mercadopagx|",
    );
    assert(mutado !== sh, "a mutação não achou o texto");
    assert(
      semEspaco(corpoDaEtapa(mutado, "alvo")) !==
        semEspaco(runAntigo(antigo, PASSO_DA_ETAPA.alvo)),
    );
    assert(
      linhasDeCodigo(
        expandirWorkflow(lerDoRepo(CAMINHO_WORKFLOW), mutado),
      ).join("\n") !== linhasDeCodigo(antigo).join("\n"),
    );
  },
});
