// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves vêm de constantes e do YAML versionado do próprio workflow, nunca de entrada externa. */
/**
 * O workflow `.github/workflows/vigia-de-gasto.yml` (02/12/2026): o vigia diário
 * do gasto do Supabase, que roda com um segredo de ALCANCE DE ORGANIZAÇÃO
 * (`SUPABASE_ACCESS_TOKEN_VIGIA`). O risco que estes testes fecham é esse
 * segredo chegar a quem não devia, ou o vigia ficar mudo sem ninguém ver.
 *
 * O que é medido, no YAML de verdade:
 *  - gatilhos: SÓ `schedule` (diário) e `workflow_dispatch`; nenhum pull_request,
 *    nenhum pull_request_target, nenhum push. O job da coleta ainda recusa PR,
 *    fork e ramo que não seja o padrão;
 *  - permissões mínimas: nada no topo; `contents: read` + `actions: read` +
 *    `issues: read` na coleta (nenhuma escrita); `issues: write` SÓ no job do
 *    aviso;
 *  - os dois segredos (o token e a chave da cifra) aparecem UMA vez cada, no passo
 *    `coleta`, com o nome que o programa lê, nunca no checkout, na leitura da
 *    issue, na varredura, no upload nem no job do aviso; `persist-credentials:
 *    false` em todo checkout; nenhuma `${{ }}` dentro de um `run:`; ações presas
 *    por SHA;
 *  - a ordem: a varredura de segredo vem ANTES de qualquer upload, e o upload só
 *    roda se a varredura passou;
 *  - o passo do histórico (o bloco `run:` é EXTRAÍDO e rodado em bash com um `gh`
 *    de mentira): primeira rodada, baixado, e todo erro vira "erro" (nunca
 *    "primeira" calada); a varredura enxerga token de verdade e não acusa saída
 *    limpa.
 *
 * MUTANTES: `verificarWorkflow` é a MESMA função que julga o arquivo real; cada
 * defeito plantado de volta tem de deixá-la VERMELHA.
 */
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import {
  fromFileUrl,
  join,
  toFileUrl,
} from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const WORKFLOW = join(RAIZ, ".github/workflows/vigia-de-gasto.yml");
const coletar = await import(
  toFileUrl(join(RAIZ, "scripts/ci/vigia-de-gasto/coletar.mjs")).href
);
const SEGREDO = coletar.NOME_DO_SEGREDO;
const cofre = await import(
  toFileUrl(join(RAIZ, "scripts/ci/vigia-de-gasto/cofre.mjs")).href
);
const CHAVE = cofre.NOME_DA_CHAVE;
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const TEXTO = Deno.readTextFileSync(WORKFLOW);

const PRESO = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;

/** Os problemas do workflow, ou `[]` se está como o desenho manda. */
function verificarWorkflow(texto: string): string[] {
  const p: string[] = [];
  let doc;
  try {
    doc = parse(texto);
  } catch {
    return ["o YAML não se lê"];
  }
  const gatilhos = Object.keys(doc?.on ?? {}).sort();
  if (gatilhos.join() !== "schedule,workflow_dispatch") {
    p.push(`gatilhos devem ser só schedule e workflow_dispatch: ${gatilhos}`);
  }
  const crons = (doc?.on?.schedule ?? []).map((s) => s.cron);
  if (
    crons.length !== 1 ||
    !/^\d{1,2} \d{1,2} \* \* \*$/.test(crons[0] ?? "")
  ) {
    p.push("o agendamento tem de ser UM cron diário");
  }
  if (JSON.stringify(doc?.permissions) !== "{}") {
    p.push("o topo tem de ter `permissions: {}`");
  }
  if (Object.keys(doc?.jobs ?? {}).join() !== "coletar,avisar") {
    p.push("os jobs devem ser coletar e avisar");
  }
  const coletarJob = doc?.jobs?.coletar ?? {};
  const avisarJob = doc?.jobs?.avisar ?? {};
  if (
    JSON.stringify(coletarJob.permissions) !==
    JSON.stringify({ contents: "read", actions: "read", issues: "read" })
  ) {
    p.push("a coleta só pode ter contents, actions e issues, todos read");
  }
  if (
    JSON.stringify(avisarJob.permissions) !==
    JSON.stringify({ contents: "read", issues: "write" })
  ) {
    p.push("o aviso só pode ter contents: read e issues: write");
  }
  const guarda = String(coletarJob.if ?? "");
  for (const trecho of ["pull_request", "repository.fork", "default_branch"]) {
    if (!guarda.includes(trecho))
      p.push(`a guarda da coleta não cita ${trecho}`);
  }
  const guardaDoAviso = String(avisarJob.if ?? "");
  if (!guardaDoAviso.includes("needs.coletar.outputs.vermelho == 'true'")) {
    p.push("o aviso só roda com vermelho == 'true'");
  }
  // a coleta que QUEBRA antes de gravar a saída também tem de avisar: vigia
  // cego sem issue é silêncio que parece "tudo certo"
  if (!guardaDoAviso.includes("needs.coletar.result == 'failure'")) {
    p.push("o aviso também roda quando a coleta falha (vigia cego)");
  }
  // o job que estoura o tempo termina como "cancelled", não como "failure"
  if (!guardaDoAviso.includes("needs.coletar.result == 'cancelled'")) {
    p.push("o aviso também roda quando a coleta é cancelada (tempo estourado)");
  }
  if (!guardaDoAviso.includes("always()")) p.push("o aviso roda com always()");
  if (avisarJob.needs !== "coletar") p.push("o aviso depende da coleta");
  for (const [nome, job] of [
    ["coletar", coletarJob],
    ["avisar", avisarJob],
  ]) {
    if (typeof job["timeout-minutes"] !== "number")
      p.push(`${nome} sem timeout`);
    if (job["runs-on"] !== "ubuntu-latest")
      p.push(`${nome}: runner fixo do GitHub`);
  }
  if (coletarJob.outputs?.vermelho !== "${{ steps.coleta.outputs.vermelho }}") {
    p.push("a saída vermelho vem do passo coleta");
  }
  if (doc?.concurrency?.["cancel-in-progress"] !== false) {
    p.push("a rodada em curso não pode ser cancelada");
  }

  // --- segredos ---
  const ocorrencias = texto.match(/secrets\s*[.[:]\s*[\w${]*/g) ?? [];
  if (ocorrencias.join() !== `secrets.${SEGREDO},secrets.${CHAVE}`) {
    p.push(
      `só o token e a chave, uma vez cada: ${JSON.stringify(ocorrencias)}`,
    );
  }
  if (/^\s*environment\s*:/m.test(texto)) p.push("sem `environment`");
  const passos = (job) => job.steps ?? [];
  const todos = [...passos(coletarJob), ...passos(avisarJob)];
  const comSegredo = todos.filter((s) =>
    JSON.stringify(s).includes("secrets."),
  );
  if (comSegredo.length !== 1 || comSegredo[0].id !== "coleta") {
    p.push("o segredo só pode estar no passo `coleta`");
  }
  const coleta = passos(coletarJob).find((s) => s.id === "coleta");
  if (coleta) {
    if (coleta.env?.[SEGREDO] !== `\${{ secrets.${SEGREDO} }}`) {
      p.push(
        "o passo coleta tem de receber o segredo pelo nome que o programa lê",
      );
    }
    if (coleta.env?.[CHAVE] !== `\${{ secrets.${CHAVE} }}`) {
      p.push("o passo coleta tem de receber a chave da cifra pelo nome");
    }
    if (
      Object.keys(coleta.env ?? {})
        .sort()
        .join() !==
      [
        SEGREDO,
        CHAVE,
        "VIGIA_CICLO_DIA",
        "VIGIA_HISTORICO",
        "VIGIA_LIMITE_USD_POR_LOJA",
      ]
        .sort()
        .join()
    ) {
      p.push("o ambiente do passo coleta mudou");
    }
    if (coleta.run !== "node scripts/ci/vigia-de-gasto/coletar.mjs") {
      p.push("o passo coleta roda o programa de coleta e mais nada");
    }
  } else p.push("falta o passo `coleta`");

  // --- checkout, run, uses ---
  for (const s of todos) {
    if (typeof s.uses === "string" && s.uses.startsWith("actions/checkout")) {
      if (s.with?.["persist-credentials"] !== false)
        p.push("checkout sem persist-credentials: false");
    }
    if (typeof s.uses === "string" && !PRESO.test(s.uses.split(" ")[0])) {
      p.push(`ação não presa a SHA: ${s.uses}`);
    }
    if (typeof s.run === "string" && s.run.includes("${{")) {
      p.push(`expressão dentro de run: ${s.name ?? s.id}`);
    }
  }
  if (!/^\s*-?\s*uses:\s*[\w./-]+@[0-9a-f]{40} # v\d+/m.test(texto)) {
    p.push("falta a etiqueta no comentário da ação presa");
  }

  // --- ordem e varredura ---
  const nomes = passos(coletarJob).map((s) => s.id ?? s.uses ?? s.name);
  const indice = (id) => passos(coletarJob).findIndex((s) => s.id === id);
  const iColeta = indice("coleta");
  const iVarredura = indice("varredura");
  const uploads = passos(coletarJob)
    .map((s, i) => [s, i])
    .filter(([s]) =>
      String(s.uses ?? "").startsWith("actions/upload-artifact"),
    );
  if (uploads.length !== 2) p.push("devem ser 2 uploads (estado e aviso)");
  if (iVarredura < 0 || iVarredura < iColeta)
    p.push("a varredura vem depois da coleta");
  if (!String(passos(coletarJob)[iVarredura]?.if ?? "").includes("always()")) {
    p.push("a varredura roda sempre (always)");
  }
  for (const [s, i] of uploads) {
    if (i < iVarredura) p.push("upload antes da varredura");
    if (!String(s.if ?? "").includes("steps.varredura.outcome == 'success'")) {
      p.push("o upload só roda se a varredura passou");
    }
    const caminho = s.with?.path;
    if (
      !["vigia-saida/estado.json", "vigia-saida/aviso.json"].includes(caminho)
    ) {
      p.push(`upload de um caminho fora do combinado: ${caminho}`);
    }
    if (s.with?.["if-no-files-found"] !== "error")
      p.push("upload sem if-no-files-found: error");
  }
  const estado = uploads.find(
    ([s]) => s.with?.name === "vigia-de-gasto-estado",
  );
  if (!estado || estado[0].with?.["retention-days"] !== 90) {
    p.push("o estado fica 90 dias como artefato `vigia-de-gasto-estado`");
  }
  const varredura = String(passos(coletarJob)[iVarredura]?.run ?? "");
  for (const padrao of [
    "sbp_",
    "sb_secret_",
    "eyJ",
    "Bearer",
    "uthorization",
  ]) {
    if (!varredura.includes(padrao))
      p.push(`a varredura não procura ${padrao}`);
  }
  if (nomes.length === 0) p.push("coletar sem passos");

  // --- o histórico: só a última rodada BEM-SUCEDIDA serve de ponto de partida ---
  const historico = String(
    passos(coletarJob).find((s) => s.id === "historico")?.run ?? "",
  );
  if (
    !historico.includes("--status success") ||
    !historico.includes("--limit 1")
  ) {
    p.push(
      "o histórico vem da última rodada bem-sucedida (--status success --limit 1)",
    );
  }

  // o histórico só olha rodadas do ramo padrão: rodada à mão de outro ramo pode
  // sair "success" sem coletar nada, e viraria um ponto de partida vazio
  const passoHistorico = passos(coletarJob).find((s) => s.id === "historico");
  if (!historico.includes('--branch "$RAMO_PADRAO"')) {
    p.push('o histórico filtra o ramo padrão (--branch "$RAMO_PADRAO")');
  }
  if (
    passoHistorico?.env?.RAMO_PADRAO !==
    "${{ github.event.repository.default_branch }}"
  ) {
    p.push("RAMO_PADRAO vem do ramo padrão do repositório, por env:");
  }

  // `--branch` compara só o NOME do ramo: um PR de fork com um ramo homônimo
  // entra na lista. Só rodada agendada ou disparada à mão serve.
  const listagens = historico
    .split("\n")
    .filter((l) => l.includes("gh run list"));
  if (
    listagens.length === 0 ||
    !listagens.every((l) => l.includes(' --event "$1" '))
  ) {
    p.push("toda listagem do histórico filtra o evento (--event)");
  }
  const eventos = [...historico.matchAll(/\$\(listar (\w+)\)/g)].map(
    (m) => m[1],
  );
  if (eventos.sort().join() !== "schedule,workflow_dispatch") {
    p.push("o histórico só aceita rodada agendada ou disparada à mão");
  }

  // --- a issue aberta (o último aviso, cifrado nela) é lida ANTES da coleta ---
  const iAberta = passos(coletarJob).findIndex((s) => s.id === "aberta");
  const aberta = passos(coletarJob)[iAberta];
  const lerIssue = String(aberta?.run ?? "");
  if (iAberta < 0 || iAberta > iColeta) {
    p.push("a issue aberta é lida antes da coleta");
  }
  for (const trecho of [
    "--label vigia-de-gasto",
    "--state open",
    "--limit 1",
    "--json number,body,author,comments",
    "vigia-issue-aberta/issue.json",
  ]) {
    if (!lerIssue.includes(trecho))
      p.push(`a leitura da issue não tem ${trecho}`);
  }
  if (aberta?.env?.GH_TOKEN !== "${{ github.token }}") {
    p.push("a leitura da issue usa o GITHUB_TOKEN do run");
  }

  // --- o job do aviso ---
  const baixa = passos(avisarJob).find((s) =>
    String(s.uses ?? "").startsWith("actions/download-artifact"),
  );
  if (baixa?.["continue-on-error"] !== true) {
    p.push(
      "o download do aviso não pode derrubar o job (aviso ausente = cego)",
    );
  }
  const aviso = passos(avisarJob).find((s) =>
    String(s.run ?? "").includes("avisar.mjs"),
  );
  if (
    !aviso ||
    aviso.run !==
      "node scripts/ci/vigia-de-gasto/avisar.mjs vigia-aviso/aviso.json"
  ) {
    p.push("o aviso roda avisar.mjs sobre o aviso.json baixado");
  } else if (aviso.env?.GH_TOKEN !== "${{ github.token }}") {
    p.push("o aviso usa o GITHUB_TOKEN do run");
  }
  return p;
}

// ---------- o arquivo de verdade ----------

Deno.test("workflow: o arquivo real está como o desenho manda", () => {
  assertEquals(verificarWorkflow(TEXTO), []);
});

Deno.test("workflow: o nome do segredo é o que a coleta lê", () => {
  assertEquals(SEGREDO, "SUPABASE_ACCESS_TOKEN_VIGIA");
  assertStringIncludes(TEXTO, `secrets.${SEGREDO}`);
  // o segredo das lojas nunca é usado aqui
  assert(!TEXTO.includes("SUPABASE_ACCESS_TOKEN_LOJAS"));
});

// ---------- o bloco que baixa o histórico, rodado de verdade ----------

function blocoRun(id: string): string {
  const doc = parse(TEXTO);
  for (const job of Object.values(doc.jobs)) {
    for (const passo of job.steps) if (passo.id === id) return passo.run;
  }
  throw new Error(`passo ${id} não achado`);
}

/** Roda um bloco `run:` em bash, numa pasta nova, com um `gh` de mentira no PATH. */
async function rodarBloco(
  script: string,
  { gh, extra = {} }: { gh: string; extra?: Record<string, string> },
) {
  const dir = Deno.makeTempDirSync({ prefix: "vigia-workflow-" });
  try {
    Deno.mkdirSync(join(dir, "bin"));
    Deno.writeTextFileSync(join(dir, "bin", "gh"), gh);
    const saida = join(dir, "output.txt");
    Deno.writeTextFileSync(saida, "");
    const r = await new Deno.Command("bash", {
      args: [
        "-c",
        `chmod +x ./bin/gh; export PATH="$PWD/bin:$PATH"\n${script}`,
      ],
      cwd: dir,
      env: {
        GITHUB_OUTPUT: "output.txt",
        GH_TOKEN: "x",
        REPOSITORIO: "dono/repo",
        RAMO_PADRAO: "main",
        ...extra,
      },
      stdout: "piped",
      stderr: "piped",
    }).output();
    const dec = new TextDecoder();
    return {
      codigo: r.code,
      saida: dec.decode(r.stdout) + dec.decode(r.stderr),
      outputs: Deno.readTextFileSync(saida),
      arquivos: [...Deno.readDirSync(dir)].map((e) => e.name),
      estadoNoLugar: (() => {
        try {
          Deno.statSync(join(dir, "vigia-estado-anterior", "estado.json"));
          return true;
        } catch {
          return false;
        }
      })(),
    };
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
}

/**
 * Um `gh` falso. `run list` imprime "createdAt id" (o formato do `--jq`) conforme o
 * `--event` pedido: FAKE_ID é a rodada agendada, FAKE_MANUAL ("quando id") a
 * disparada à mão e FAKE_LIST=falha derruba (FAKE_LIST=falha-manual, só a da mão).
 * Sem `--event`, como no GitHub, vem a mais recente de QUALQUER evento: a de um PR
 * de fork com um ramo de mesmo nome (id 999). `run download` anota o id pedido e
 * cria o arquivo (ou falha).
 */
const GH_FALSO = `#!/bin/bash
case "$1 $2" in
  "run list")
    [ "$FAKE_LIST" = "falha" ] && exit 1
    if [ -n "$EXIGE_RAMO" ]; then
      case " $* " in *" --branch $EXIGE_RAMO "*) ;; *) exit 1 ;; esac
    fi
    evento=""
    while [ $# -gt 0 ]; do
      if [ "$1" = "--event" ]; then evento="$2"; fi
      shift
    done
    case "$evento" in
      schedule) [ -z "$FAKE_ID" ] || echo "2026-12-10T09:23:00Z $FAKE_ID" ;;
      workflow_dispatch)
        [ "$FAKE_LIST" = "falha-manual" ] && exit 1
        [ -z "$FAKE_MANUAL" ] || echo "$FAKE_MANUAL"
        ;;
      *) echo "2026-12-31T23:59:00Z 999" ;;
    esac
    ;;
  "run download")
    [ -z "$ANOTAR_ID" ] || echo "id=$3" >> "$GITHUB_OUTPUT"
    [ "$FAKE_DOWNLOAD" = "falha" ] && exit 1
    destino=""
    while [ $# -gt 0 ]; do
      if [ "$1" = "--dir" ]; then destino="$2"; fi
      shift
    done
    [ "$FAKE_DOWNLOAD" = "ok" ] && echo '{}' > "$destino/estado.json"
    if [ "$FAKE_DOWNLOAD" = "subpasta" ]; then
      mkdir -p "$destino/vigia-de-gasto-estado"
      echo '{}' > "$destino/vigia-de-gasto-estado/estado.json"
    fi
    exit 0
    ;;
esac
exit 0
`;

for (const [nome, extra, esperado] of [
  [
    "primeira rodada: nenhuma rodada bem-sucedida antes",
    { FAKE_ID: "" },
    "primeira",
  ],
  [
    "rodada anterior achada e estado baixado",
    { FAKE_ID: "123", FAKE_DOWNLOAD: "ok" },
    "baixado",
  ],
  [
    "rodada anterior achada e o gh pôs o arquivo numa subpasta",
    { FAKE_ID: "123", FAKE_DOWNLOAD: "subpasta" },
    "baixado",
  ],
  [
    "rodada anterior achada, mas o download falha",
    { FAKE_ID: "123", FAKE_DOWNLOAD: "falha" },
    "erro",
  ],
  [
    "rodada anterior achada, o download passa mas o arquivo não veio",
    { FAKE_ID: "123", FAKE_DOWNLOAD: "vazio" },
    "erro",
  ],
  ["a listagem das rodadas falha", { FAKE_LIST: "falha" }, "erro"],
  [
    "a listagem das rodadas à mão falha (a agendada veio)",
    { FAKE_ID: "123", FAKE_DOWNLOAD: "ok", FAKE_LIST: "falha-manual" },
    "erro",
  ],
] as Array<[string, Record<string, string>, string]>) {
  Deno.test(
    `workflow: histórico, ${nome} vira "${esperado}"`,
    SEM_SANITIZAR,
    async () => {
      const r = await rodarBloco(blocoRun("historico"), {
        gh: GH_FALSO,
        extra,
      });
      assertEquals(r.codigo, 0, r.saida);
      assertEquals(r.outputs, `situacao=${esperado}\n`);
      // "baixado" sempre deixa o arquivo no caminho que o programa lê
      assertEquals(r.estadoNoLugar, esperado === "baixado");
      assert(
        !r.saida.includes("123 "),
        "o id da rodada não precisa ir para o log",
      );
    },
  );
}

Deno.test(
  "workflow: histórico, só pergunta pelas rodadas do ramo padrão (--branch)",
  SEM_SANITIZAR,
  async () => {
    // o gh falso só responde se vier `--branch main`; sem o filtro, vira "erro"
    const r = await rodarBloco(blocoRun("historico"), {
      gh: GH_FALSO,
      extra: { EXIGE_RAMO: "main", RAMO_PADRAO: "main", FAKE_ID: "" },
    });
    assertEquals(r.outputs, "situacao=primeira\n");
    // o valor vem do ambiente, não de um literal no script
    const outro = await rodarBloco(blocoRun("historico"), {
      gh: GH_FALSO,
      extra: { EXIGE_RAMO: "principal", RAMO_PADRAO: "principal", FAKE_ID: "" },
    });
    assertEquals(outro.outputs, "situacao=primeira\n");
  },
);

Deno.test(
  "workflow: histórico, rodada de PR de fork nunca é o ponto de partida, e vale a mais recente",
  SEM_SANITIZAR,
  async () => {
    for (const [nome, extra, esperado] of [
      ["só existe a do fork", {}, "situacao=primeira\n"],
      [
        "agendada, com uma do fork mais nova",
        { FAKE_ID: "123" },
        "id=123\nsituacao=baixado\n",
      ],
      [
        "só a disparada à mão",
        { FAKE_MANUAL: "2026-12-09T10:00:00Z 456" },
        "id=456\nsituacao=baixado\n",
      ],
      [
        "à mão mais nova que a agendada",
        { FAKE_ID: "123", FAKE_MANUAL: "2026-12-10T15:00:00Z 456" },
        "id=456\nsituacao=baixado\n",
      ],
      [
        "agendada mais nova que a à mão",
        { FAKE_ID: "123", FAKE_MANUAL: "2026-12-09T15:00:00Z 456" },
        "id=123\nsituacao=baixado\n",
      ],
    ] as Array<[string, Record<string, string>, string]>) {
      const r = await rodarBloco(blocoRun("historico"), {
        gh: GH_FALSO,
        extra: { FAKE_DOWNLOAD: "ok", ANOTAR_ID: "1", ...extra },
      });
      assertEquals(r.codigo, 0, `${nome}: ${r.saida}`);
      assertEquals(r.outputs, esperado, nome);
    }
  },
);

Deno.test(
  "workflow: histórico, o passo nunca falha por erro do gh (a coleta decide o que fazer)",
  SEM_SANITIZAR,
  async () => {
    const quebrado = "#!/bin/bash\nexit 7\n";
    const r = await rodarBloco(blocoRun("historico"), { gh: quebrado });
    assertEquals(r.codigo, 0);
    assertEquals(r.outputs, "situacao=erro\n");
  },
);

// ---------- a varredura, rodada de verdade ----------

async function varrer(arquivos: Record<string, string>) {
  const script = `${blocoRun("varredura")}`;
  const dir = Deno.makeTempDirSync({ prefix: "vigia-varredura-" });
  try {
    if (Object.keys(arquivos).length > 0) {
      Deno.mkdirSync(join(dir, "vigia-saida"));
      for (const [n, t] of Object.entries(arquivos)) {
        Deno.writeTextFileSync(join(dir, "vigia-saida", n), t);
      }
    }
    const r = await new Deno.Command("bash", {
      args: ["-c", script],
      cwd: dir,
      stdout: "piped",
      stderr: "piped",
    }).output();
    return r.code;
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
}

Deno.test(
  "workflow: a varredura barra token e deixa passar saída limpa",
  SEM_SANITIZAR,
  async () => {
    // montados em tempo de execução (o secretlint barra o literal)
    const sbp = `sbp_${"ab12".repeat(10)}`;
    const jwt = `eyJ${"abcdefghij"}.${"klmnopqrst"}.assinatura`;
    const limpo = JSON.stringify({
      versao: 1,
      titulo: "Supabase: o vigia de gasto ficou cego",
      chaves: { cego: 2 },
    });
    assertEquals(await varrer({ "aviso.json": limpo, "estado.json": "{}" }), 0);
    assertEquals(
      await varrer({}),
      0,
      "sem a pasta de saída não há o que varrer",
    );
    for (const sujo of [
      `{"x":"${sbp}"}`,
      `{"x":"sb_secret_${"Zz9_".repeat(5)}"}`,
      `{"x":"${jwt}"}`,
      `{"x":"Bearer ${"abc123".repeat(4)}"}`,
      `{"cabecalho":"Authorization: x"}`,
    ]) {
      assertEquals(
        await varrer({ "aviso.json": limpo, "estado.json": sujo }),
        1,
        sujo.slice(0, 30),
      );
    }
  },
);

// ---------- o bloco que lê a issue aberta, rodado de verdade ----------

Deno.test(
  "workflow: a issue aberta vira arquivo; se o gh falhar não há arquivo e o passo não falha",
  SEM_SANITIZAR,
  async () => {
    for (const [gh, esperado] of [
      [`#!/bin/bash\necho '[{"number":7}]'\n`, '[{"number":7}]\n'],
      ["#!/bin/bash\nprintf '[{\"num'\nexit 7\n", null],
    ] as Array<[string, string | null]>) {
      const r = await rodarBloco(
        `${blocoRun("aberta")}\nif [ -f vigia-issue-aberta/issue.json ]; then printf 'ARQUIVO:'; cat vigia-issue-aberta/issue.json; fi`,
        { gh },
      );
      assertEquals(r.codigo, 0, r.saida);
      if (esperado === null) assert(!r.saida.includes("ARQUIVO:"), r.saida);
      else assertStringIncludes(r.saida, `ARQUIVO:${esperado}`);
    }
  },
);

Deno.test(
  "workflow: a varredura deixa passar o estado cifrado de verdade",
  SEM_SANITIZAR,
  async () => {
    const chave = cofre.lerChave({ [CHAVE]: btoa("k".repeat(32)) });
    const estado = cofre.fecharEstado({ versao: 1, dias: {} }, chave);
    assertEquals(await varrer({ "estado.json": estado }), 0);
  },
);

// ---------- mutantes ----------

const MUTANTES: Array<[string, (t: string) => string]> = [
  [
    "gatilho pull_request",
    (t) => t.replace("on:\n  schedule:", "on:\n  pull_request:\n  schedule:"),
  ],
  [
    "gatilho pull_request_target",
    (t) =>
      t.replace("on:\n  schedule:", "on:\n  pull_request_target:\n  schedule:"),
  ],
  [
    "histórico de qualquer rodada, até a que falhou",
    (t) => t.replace("--status success", "--status completed"),
  ],
  [
    "gatilho push",
    (t) => t.replace("on:\n  schedule:", "on:\n  push:\n  schedule:"),
  ],
  [
    "agendamento a cada minuto",
    (t) => t.replace('"23 9 * * *"', '"* * * * *"'),
  ],
  [
    "dois agendamentos",
    (t) =>
      t.replace(
        '    - cron: "23 9 * * *"',
        '    - cron: "23 9 * * *"\n    - cron: "23 21 * * *"',
      ),
  ],
  [
    "permissões do topo soltas",
    (t) => t.replace("permissions: {}\n", "permissions: write-all\n"),
  ],
  [
    "a coleta com escrita em issues",
    (t) => t.replace("      issues: read\n", "      issues: write\n"),
  ],
  ["a coleta sem issues: read", (t) => t.replace("      issues: read\n", "")],
  [
    "a chave da cifra também no passo que lê a issue",
    (t) =>
      t.replace(
        "        id: aberta\n        env:\n",
        `        id: aberta\n        env:\n          X: \${{ secrets.${CHAVE} }}\n`,
      ),
  ],
  [
    "a coleta sem a chave da cifra",
    (t) => t.replace(`secrets.${CHAVE}`, `vars.${CHAVE}`),
  ],
  [
    "a leitura da issue pega também as fechadas",
    (t) => t.replace("--state open", "--state all"),
  ],
  [
    "o aviso não roda quando a coleta estoura o tempo",
    (t) => t.replace(" || needs.coletar.result == 'cancelled'", ""),
  ],
  [
    "a coleta sem actions: read",
    (t) =>
      t.replace(
        "      contents: read\n      actions: read\n",
        "      contents: read\n",
      ),
  ],
  [
    "o aviso com contents: write",
    (t) =>
      t.replace(
        "      contents: read\n      issues: write\n",
        "      contents: write\n      issues: write\n",
      ),
  ],
  [
    "sem a guarda de fork",
    (t) => t.replace(" && !github.event.repository.fork", ""),
  ],
  [
    "sem a guarda do ramo padrão",
    (t) =>
      t.replace(
        " && github.ref == format('refs/heads/{0}', github.event.repository.default_branch)",
        "",
      ),
  ],
  [
    "sem a guarda de PR",
    (t) => t.replace("github.event_name != 'pull_request' && ", ""),
  ],
  [
    "o segredo no checkout",
    (t) =>
      t.replace(
        "        with:\n          persist-credentials: false\n\n      # Só o `fetch`",
        `        env:\n          X: \${{ secrets.${SEGREDO} }}\n        with:\n          persist-credentials: false\n\n      # Só o \`fetch\``,
      ),
  ],
  [
    "o segredo no passo da varredura",
    (t) =>
      t.replace(
        "        id: varredura\n",
        `        id: varredura\n        env:\n          X: \${{ secrets.${SEGREDO} }}\n`,
      ),
  ],
  [
    "o segredo das lojas no lugar",
    (t) => t.replaceAll(SEGREDO, "SUPABASE_ACCESS_TOKEN_LOJAS"),
  ],
  ["secrets: inherit", (t) => `${t}\n    secrets: inherit\n`],
  [
    "segredo dinâmico",
    (t) => t.replace(`secrets.${SEGREDO}`, "secrets[format('X_{0}', 'A')]"),
  ],
  [
    "checkout guardando credencial",
    (t) => t.replace("persist-credentials: false", "persist-credentials: true"),
  ],
  [
    "entrada interpolada num run",
    (t) =>
      t.replace(
        'echo "situacao=$situacao" >> "$GITHUB_OUTPUT"',
        'echo "situacao=${{ inputs.limite_usd_por_loja }}" >> "$GITHUB_OUTPUT"',
      ),
  ],
  [
    "ação por etiqueta",
    (t) => t.replace(/(actions\/setup-node)@[0-9a-f]{40} # v7/, "$1@v7"),
  ],
  [
    "upload sem esperar a varredura",
    (t) => t.replace(" && steps.varredura.outcome == 'success'", ""),
  ],
  [
    "upload de um caminho solto",
    (t) => t.replace("path: vigia-saida/aviso.json", "path: vigia-saida"),
  ],
  [
    "upload que não falha sem arquivo",
    (t) => t.replace("if-no-files-found: error", "if-no-files-found: ignore"),
  ],
  [
    "estado guardado por 1 dia",
    (t) => t.replace("retention-days: 90", "retention-days: 1"),
  ],
  [
    "a varredura não roda se a coleta falhar",
    (t) =>
      t.replace(
        "        id: varredura\n        if: ${{ always() }}\n",
        "        id: varredura\n",
      ),
  ],
  [
    "a varredura sem procurar token sbp_",
    (t) => t.replace("-e 'sbp_[A-Za-z0-9]{20,}' ", ""),
  ],
  [
    "a coleta com mais variáveis de ambiente",
    (t) =>
      t.replace(
        "          VIGIA_CICLO_DIA:",
        "          OUTRA: 1\n          VIGIA_CICLO_DIA:",
      ),
  ],
  [
    "a coleta roda outro programa",
    (t) =>
      t.replace(
        "run: node scripts/ci/vigia-de-gasto/coletar.mjs",
        "run: node scripts/ci/vigia-de-gasto/coletar.mjs --verbose",
      ),
  ],
  [
    "o aviso roda mesmo sem vermelho",
    (t) =>
      t.replace(
        " && (needs.coletar.outputs.vermelho == 'true' || needs.coletar.result == 'failure' || needs.coletar.result == 'cancelled')",
        "",
      ),
  ],
  [
    "o aviso não roda quando a coleta quebra",
    (t) => t.replace(" || needs.coletar.result == 'failure'", ""),
  ],
  [
    "o download do aviso derruba o job quando o aviso não existe",
    (t) => t.replace("        continue-on-error: true\n", ""),
  ],
  [
    "o histórico sem o filtro do ramo padrão",
    (t) => t.replace(' --branch "$RAMO_PADRAO"', ""),
  ],
  [
    "o histórico sem o filtro de evento (rodada de fork entra)",
    (t) => t.replace(' --event "$1"', ""),
  ],
  [
    "o histórico aceita rodada de PR",
    (t) => t.replace("$(listar workflow_dispatch)", "$(listar pull_request)"),
  ],
  [
    "o ramo padrão fixo no ambiente do passo, e não o do repositório",
    (t) =>
      t.replace(
        "RAMO_PADRAO: ${{ github.event.repository.default_branch }}",
        "RAMO_PADRAO: main",
      ),
  ],
  ["o aviso sem o job da coleta", (t) => t.replace("    needs: coletar\n", "")],
  ["sem timeout na coleta", (t) => t.replace("    timeout-minutes: 60\n", "")],
  [
    "runner do interruptor no job do segredo",
    (t) =>
      t.replace(
        "    runs-on: ubuntu-latest\n    timeout-minutes: 60",
        "    runs-on: ${{ vars.CI_RUNNER || 'ubuntu-latest' }}\n    timeout-minutes: 60",
      ),
  ],
  [
    "rodada em curso cancelada",
    (t) => t.replace("cancel-in-progress: false", "cancel-in-progress: true"),
  ],
  [
    "environment no job",
    (t) =>
      t.replace(
        "    timeout-minutes: 60\n",
        "    timeout-minutes: 60\n    environment: producao\n",
      ),
  ],
  [
    "saída vermelho que não vem da coleta",
    (t) =>
      t.replace(
        "steps.coleta.outputs.vermelho",
        "steps.varredura.outputs.vermelho",
      ),
  ],
];

for (const [nome, mutar] of MUTANTES) {
  Deno.test(`workflow: mutante reprovado, ${nome}`, () => {
    const mutado = mutar(TEXTO);
    assert(mutado !== TEXTO, `o mutante "${nome}" não mudou nada`);
    const problemas = verificarWorkflow(mutado);
    assert(problemas.length > 0, `o mutante "${nome}" passou na verificação`);
    // um mutante que só quebra o YAML não prova nada sobre a regra mutada
    assert(
      !problemas.includes("o YAML não se lê"),
      `o mutante "${nome}" quebrou o YAML em vez de plantar o defeito`,
    );
  });
}

// ---------- o texto do bloco do histórico: mutantes que mudam o COMPORTAMENTO ----------

const MUTANTES_DO_HISTORICO: Array<[string, (t: string) => string]> = [
  [
    "lista que falha vira primeira rodada",
    (t) => t.replace('situacao="erro"\n', 'situacao="primeira"\n'),
  ],
  [
    "o histórico sem o filtro do ramo padrão",
    (t) => t.replace(' --branch "$RAMO_PADRAO"', ""),
  ],
  [
    "download que falha vira baixado",
    (t) => t.replace(' && [ -n "$achado" ]', ""),
  ],
];
for (const [nome, mutar] of MUTANTES_DO_HISTORICO) {
  Deno.test(
    `workflow: histórico, mutante reprovado, ${nome}`,
    SEM_SANITIZAR,
    async () => {
      const original = blocoRun("historico");
      const mutado = mutar(original);
      assert(mutado !== original, nome);
      const casos: Array<[Record<string, string>, string]> = [
        [{ FAKE_ID: "" }, "primeira"],
        [{ FAKE_ID: "", EXIGE_RAMO: "main" }, "primeira"],
        [{ FAKE_ID: "123", FAKE_DOWNLOAD: "ok" }, "baixado"],
        [{ FAKE_ID: "123", FAKE_DOWNLOAD: "falha" }, "erro"],
        [{ FAKE_ID: "123", FAKE_DOWNLOAD: "vazio" }, "erro"],
        [{ FAKE_LIST: "falha" }, "erro"],
      ];
      let reprovou = false;
      for (const [extra, esperado] of casos) {
        const r = await rodarBloco(mutado, { gh: GH_FALSO, extra });
        if (r.outputs !== `situacao=${esperado}\n`) reprovou = true;
      }
      assert(reprovou, `o mutante "${nome}" passou`);
    },
  );
}
