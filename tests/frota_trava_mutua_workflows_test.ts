// @ts-nocheck
/* eslint-disable security/detect-object-injection -- teste: as chaves vêm de constantes e de mapas fechados deste arquivo; os caminhos são os workflows do próprio repositório. */
/**
 * O ENCAIXE DA TRAVA MÚTUA NOS TRÊS WORKFLOWS (T8 do plano E2, 01/12/2026):
 * `aplicar-migrations.yml`, `conferir-banco-da-loja.yml` (os jobs `conferir` e
 * `ledger`) e `publicar-functions.yml` recusam começar enquanto o `frota.yml`
 * está em andamento ou na fila e o alvo é loja da org. O que decide é o módulo
 * `scripts/frota/orquestrador/trava-mutua.mjs` (tests/frota_trava_mutua_test.ts);
 * AQUI se mede que cada job que mexe numa loja o CHAMA, no lugar certo e sem
 * brecha:
 *  - [TRAVA_PRESENTE] o job tem exatamente um passo que roda a trava;
 *  - [COMANDO] o comando é o de sempre, sem `|| true`, sem `;` e sem o projeto
 *    interpolado no script (vai por variável de ambiente);
 *  - [ENV_DA_TRAVA] o passo vê só `PROJETO` e o `github.token`; nenhum segredo de loja;
 *  - [SEM_ISENCAO] o passo não tem `if:` (vale em todo disparo, workflow_dispatch
 *    inclusive) nem `continue-on-error`, e o job também não;
 *  - [ORDEM] depois do checkout e do cadastro (o arquivo precisa existir e a loja
 *    ser conhecida), ANTES de qualquer passo com segredo ou que toque o banco;
 *  - [PERMISSAO] o token do job lê conteúdo e runs, e só isso (`actions: read` é o
 *    que deixa o `gh api` listar os runs do `frota.yml`);
 *  - [POS_TRAVA] NENHUM passo depois da trava pode rodar com a trava recusando:
 *    sem função de status no `if:` além de `success()` puro (nada de `always()`,
 *    `failure()`, `cancelled()`, `!success()`, `success() == false`, `success() || x`;
 *    também dentro de `${{ }}` ou de expressão maior, em qualquer caixa) e sem
 *    `continue-on-error` (a não ser `false`). Vale para TODOS os passos depois dela,
 *    não só o seguinte, em cada job que tem a trava.
 * E, RODADO em bash, o `run:` de verdade de cada workflow sai 0 numa loja de fora da
 * org e 1 numa loja desconhecida.
 *
 * O `environment: cofre-das-lojas` NÃO está aqui de propósito: a decisão está
 * pendente (ver o relatório da T8) e este teste não a pressupõe nem a proíbe.
 *
 * MUTANTES: `verificarTrava` é a MESMA função que julga os arquivos de verdade;
 * cada defeito plantado de volta no texto do YAML tem de deixá-la vermelha NA
 * CHAVE CERTA.
 */
import { parse } from "https://deno.land/std@0.177.0/encoding/yaml.ts";
import { fromFileUrl, join } from "https://deno.land/std@0.177.0/path/mod.ts";
import {
  assert,
  assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts";

const RAIZ = fromFileUrl(new URL("..", import.meta.url));
const SEM_SANITIZAR = { sanitizeOps: false, sanitizeResources: false };
const NOME_DO_PASSO =
  "Recusa começar com a frota das lojas em andamento (loja da org)";
const COMANDO =
  'node scripts/frota/orquestrador/trava-mutua.mjs recusar-se-frota "$PROJETO"';

/** Os jobs que mexem numa loja, por workflow (os `verificar-ikcous-*` só leem o legado/CAF). */
const JOBS_POR_ARQUIVO = {
  "aplicar-migrations.yml": ["aplicar"],
  "conferir-banco-da-loja.yml": ["conferir", "ledger"],
  "publicar-functions.yml": ["publicar"],
};

const lerWorkflow = (arquivo) =>
  Deno.readTextFileSync(join(RAIZ, ".github/workflows", arquivo)).replace(
    /\r\n/g,
    "\n",
  );

function exigir(chave, condicao, mensagem) {
  if (!condicao) throw new Error(`[${chave}] ${mensagem}`);
}

const comoTexto = (passo) => JSON.stringify(passo);
const temSegredo = (passo) => /secrets\./.test(comoTexto(passo));
const rodaTrava = (p) =>
  typeof p?.run === "string" && p.run.includes("trava-mutua.mjs");
const ehCheckout = (p) =>
  typeof p?.uses === "string" && p.uses.startsWith("actions/checkout@");
/**
 * O passo que valida a loja no cadastro: ou chama `lojas.cjs validar` direto, ou chama a
 * etapa `alvo` do script da publicação (que é quem roda `lojas.cjs validar` desde que o
 * corpo saiu do YAML). Só essa etapa conta: `conferir-segredo`, `prova` etc. não validam.
 */
const ehCadastro = (p) =>
  typeof p?.run === "string" &&
  /lojas\.cjs\s+validar\b|publicar-functions-da-loja\.sh\s+alvo(?![\w-])/.test(
    p.run,
  );
/** Roda o script que fala com o banco da loja, ou o CLI do Supabase (linha de comando de verdade, nunca comentário). */
const tocaBanco = (p) =>
  typeof p?.run === "string" &&
  /conferir-banco\.cjs|aplicar-migrations\.cjs|^\s*node -e|^\s*supabase\s+functions\s+(deploy|list)\b/m.test(
    p.run,
  );

/**
 * No GitHub, um `if:` que cita QUALQUER função de status (`success()`, `always()`,
 * `failure()`, `cancelled()`) perde o "só roda se o passo anterior passou" implícito:
 * quem decide passa a ser a própria expressão. Por isso a regra é: a condição de um
 * passo POSTERIOR à trava que cita função de status é recusada, EXCETO `success()` puro
 * (o padrão do GitHub, que continua só rodando com tudo antes verde). Aceito:
 * `success()` sozinho e `success() && <condição sem função de status>`. Recusado:
 *  - `always()`, `failure()`, `cancelled()`, em qualquer lugar (também dentro de `!`);
 *  - `success()` negado (`!success()`, `!(success())`, `!!success()`, `!(success() && x)`),
 *    comparado (`success() == false`, `success() != true`, `false == success()`) ou
 *    ligado por `||` (com `||` a trava recusando faz o outro lado rodar o passo);
 * em qualquer caixa, com espaço antes do parêntese, dentro ou fora de `${{ }}`.
 * É conservadora de propósito: `success() && (a || b)` também é recusado. Texto entre
 * aspas simples (`== 'failure'`, `== 'always()'`) não é chamada e não conta.
 */
function condicaoRodaComATravaRecusando(condicao) {
  const c = String(condicao).replace(/'(?:[^']|'')*'/g, "''");
  if (/\b(?:always|failure|cancelled)\s*\(/i.test(c)) return true;
  // sem função de status o GitHub embute `success() &&`: o passo só roda com a trava verde
  if (!/\bsuccess\s*\(/i.test(c)) return false;
  return (
    /!(?!=)\s*[(!]/.test(c) ||
    /!(?!=)\s*success\s*\(/i.test(c) ||
    /\bsuccess\s*\(\s*\)[\s)]*[=!<>]/i.test(c) ||
    /[=!<>]=?[\s(]*success\s*\(/i.test(c) ||
    /\|\|/.test(c)
  );
}

/** Julga um texto de workflow (o real ou um mutante). Lança na 1ª violação. */
function verificarTrava(arquivo, yamlCru) {
  const doc = parse(yamlCru);
  for (const nomeDoJob of JOBS_POR_ARQUIVO[arquivo]) {
    const job = doc.jobs?.[nomeDoJob];
    exigir("TRAVA_PRESENTE", job, `${arquivo}: o job ${nomeDoJob} sumiu`);
    const passos = job.steps ?? [];
    const quem = `${arquivo}/${nomeDoJob}`;
    const indices = passos.flatMap((p, i) => (rodaTrava(p) ? [i] : []));
    exigir(
      "TRAVA_PRESENTE",
      indices.length === 1,
      `${quem}: ${indices.length} passos rodam a trava (esperava 1)`,
    );
    const i = indices[0];
    const passo = passos[i];
    exigir(
      "TRAVA_PRESENTE",
      passo.name === NOME_DO_PASSO,
      `${quem}: o passo da trava tem o nome ${JSON.stringify(passo.name)}`,
    );
    exigir(
      "COMANDO",
      String(passo.run).trim() === COMANDO,
      `${quem}: o comando é ${JSON.stringify(passo.run)}`,
    );
    exigir(
      "ENV_DA_TRAVA",
      JSON.stringify(Object.keys(passo.env ?? {}).sort()) ===
        JSON.stringify(["GH_TOKEN", "PROJETO"]) &&
        passo.env.GH_TOKEN === "${{ github.token }}" &&
        passo.env.PROJETO === "${{ inputs.projeto }}",
      `${quem}: env do passo = ${JSON.stringify(passo.env)}`,
    );
    exigir(
      "SEM_ISENCAO",
      !("if" in passo) &&
        !("continue-on-error" in passo) &&
        !("continue-on-error" in job),
      `${quem}: o passo (ou o job) tem if/continue-on-error`,
    );
    const antes = passos.slice(0, i);
    exigir(
      "ORDEM",
      antes.some(ehCheckout),
      `${quem}: a trava vem ANTES do checkout (o arquivo ainda não existe)`,
    );
    exigir(
      "ORDEM",
      antes.some(ehCadastro),
      `${quem}: a trava vem ANTES do passo que valida a loja no cadastro`,
    );
    exigir(
      "ORDEM",
      !antes.some(temSegredo),
      `${quem}: um passo com segredo roda ANTES da trava`,
    );
    exigir(
      "ORDEM",
      !antes.some(tocaBanco),
      `${quem}: um passo que toca o banco roda ANTES da trava`,
    );
    const permissoes = job.permissions ?? doc.permissions;
    exigir(
      "PERMISSAO",
      JSON.stringify(permissoes ?? null) ===
        JSON.stringify({ contents: "read", actions: "read" }),
      `${quem}: permissões efetivas = ${JSON.stringify(permissoes)} (esperava contents: read + actions: read)`,
    );
    // nenhum passo POSTERIOR à trava roda quando ela recusa (a trava falha o job; um
    // `always()` e afins fariam o passo seguinte, que usa segredo, rodar mesmo assim)
    passos.slice(i + 1).forEach((depois, k) => {
      const onde = `${quem}: o passo ${i + 2 + k} (${JSON.stringify(depois?.name ?? depois?.uses ?? "sem nome")})`;
      const condicao = String(depois?.if ?? "");
      exigir(
        "POS_TRAVA",
        !condicaoRodaComATravaRecusando(condicao),
        `${onde} tem um \`if\` que o faz rodar com a trava recusando: ${JSON.stringify(condicao)}`,
      );
      const tolerar = depois?.["continue-on-error"];
      exigir(
        "POS_TRAVA",
        tolerar === undefined ||
          String(tolerar).trim().toLowerCase() === "false",
        `${onde} tem continue-on-error: ${JSON.stringify(tolerar)}`,
      );
    });
  }
}

// -------------------------------------------------------------- o que é real

Deno.test({
  name: "os três workflows chamam a trava mútua no lugar certo, sem brecha",
  ...SEM_SANITIZAR,
}, () => {
  for (const arquivo of Object.keys(JOBS_POR_ARQUIVO))
    verificarTrava(arquivo, lerWorkflow(arquivo));
});

Deno.test({
  name: "o `run:` de verdade de cada workflow roda: loja de fora da org sai 0, loja desconhecida sai 1",
  ...SEM_SANITIZAR,
}, async () => {
  const rodarBash = async (script, projeto) => {
    const r = await new Deno.Command("bash", {
      args: ["-c", script],
      cwd: RAIZ,
      // sem GH_TOKEN e sem rede: se a trava tentasse consultar o GitHub, falharia
      env: { PATH: Deno.env.get("PATH") ?? "", PROJETO: projeto },
      clearEnv: true,
      stdout: "piped",
      stderr: "piped",
    }).output();
    const dec = new TextDecoder();
    return {
      codigo: r.code,
      saida: dec.decode(r.stdout) + dec.decode(r.stderr),
    };
  };
  for (const [arquivo, jobs] of Object.entries(JOBS_POR_ARQUIVO)) {
    const doc = parse(lerWorkflow(arquivo));
    for (const nomeDoJob of jobs) {
      const passo = doc.jobs[nomeDoJob].steps.find(rodaTrava);
      for (const loja of ["loja", "sandbox", "ikcous-publicada", "savy"]) {
        const r = await rodarBash(passo.run, loja);
        assertEquals(
          r.codigo,
          0,
          `${arquivo}/${nomeDoJob} ${loja}: ${r.saida}`,
        );
      }
      const ruim = await rodarBash(passo.run, "nao-existe");
      assertEquals(ruim.codigo, 1, `${arquivo}/${nomeDoJob}: ${ruim.saida}`);
      assert(ruim.saida.includes("::error::"), ruim.saida);
    }
  }
});

Deno.test({
  name: "o workflow da frota continua de pé do outro lado: o nome do arquivo que a trava consulta existe e é só dispatch",
  ...SEM_SANITIZAR,
}, () => {
  const frota = parse(lerWorkflow("frota.yml"));
  assertEquals(Object.keys(frota.on ?? frota[true]), ["workflow_dispatch"]);
});

// ------------------------------------------------------------------ mutantes

/** Os passos do YAML em texto: [início, fim) de linha do passo `nome` (n-ésima vez). */
function blocoDoPasso(linhas, nome, ocorrencia = 1) {
  let visto = 0;
  for (let i = 0; i < linhas.length; i++) {
    if (!linhas[i].includes(`- name: ${nome}`)) continue;
    if (++visto !== ocorrencia) continue;
    const recuo = linhas[i].indexOf("- name:");
    let fim = i + 1;
    while (fim < linhas.length) {
      const l = linhas[fim];
      const r = l.search(/\S/);
      // o próximo passo do mesmo job, ou o fim do job (recuo menor)
      if (r !== -1 && r <= recuo) break;
      fim++;
    }
    // comentários que antecedem o passo seguinte ficam com ele
    while (fim > i + 1 && /^\s*#/.test(linhas[fim - 1])) fim--;
    return [i, fim];
  }
  return null;
}

function mutar(yaml, nome, ocorrencia, fn) {
  const linhas = yaml.split("\n");
  const b = blocoDoPasso(linhas, nome, ocorrencia);
  if (!b) return null;
  const novo = fn(linhas, b[0], b[1]);
  return novo ? novo.join("\n") : null;
}

const removerPasso =
  (ocorrencia = 1) =>
  (yaml) =>
    mutar(yaml, NOME_DO_PASSO, ocorrencia, (l, a, b) => [
      ...l.slice(0, a),
      ...l.slice(b),
    ]);

/** Põe `linha` (com o recuo das chaves do passo) logo depois do `- name:` do passo. */
const incluirNoPasso = (linha) => (yaml) =>
  mutar(yaml, NOME_DO_PASSO, 1, (l, a) => {
    const recuo = " ".repeat(l[a].indexOf("- name:") + 2);
    return [...l.slice(0, a + 1), `${recuo}${linha}`, ...l.slice(a + 1)];
  });

/** Põe `linha` dentro do `env:` do passo (recuo de uma chave do env). */
const incluirNoEnvDoPasso = (linha) => (yaml) =>
  mutar(yaml, NOME_DO_PASSO, 1, (l, a, b) => {
    const k = l.slice(a, b).findIndex((x) => /^\s*env:\s*$/.test(x));
    if (k === -1) return null;
    const recuo = " ".repeat(l[a + k].search(/\S/) + 2);
    return [
      ...l.slice(0, a + k + 1),
      `${recuo}${linha}`,
      ...l.slice(a + k + 1),
    ];
  });

const trocarNoPasso = (de, para) => (yaml) =>
  mutar(yaml, NOME_DO_PASSO, 1, (l, a, b) => {
    const bloco = l.slice(a, b).join("\n");
    if (!bloco.includes(de)) return null;
    return [
      ...l.slice(0, a),
      ...bloco.replace(de, () => para).split("\n"),
      ...l.slice(b),
    ];
  });

/** Move o passo da trava para ANTES (ou DEPOIS) do passo `marca` (início do `- ` dele). */
const moverPasso = (marca, onde) => (yaml) => {
  const linhas = yaml.split("\n");
  const b = blocoDoPasso(linhas, NOME_DO_PASSO, 1);
  if (!b) return null;
  const bloco = linhas.slice(b[0], b[1]);
  const resto = [...linhas.slice(0, b[0]), ...linhas.slice(b[1])];
  const i = resto.findIndex((l) => l.includes(marca));
  if (i === -1) return null;
  const alvo =
    onde === "antes"
      ? i
      : (() => {
          const recuo = resto[i].search(/\S/);
          let f = i + 1;
          while (
            f < resto.length &&
            !(resto[f].search(/\S/) !== -1 && resto[f].search(/\S/) <= recuo)
          )
            f++;
          return f;
        })();
  return [...resto.slice(0, alvo), ...bloco, ...resto.slice(alvo)].join("\n");
};

/**
 * Os passos que vêm DEPOIS da trava do job (`job` = n-ésima trava do arquivo):
 * linha de início de cada um e onde o job termina. Comentário e linha em branco
 * entre passos não contam; o recuo dos `- ` é o do passo da trava.
 */
function passosDepoisDaTrava(linhas, job) {
  const b = blocoDoPasso(linhas, NOME_DO_PASSO, job);
  if (!b) return null;
  const recuo = linhas[b[0]].indexOf("- name:");
  const inicios = [];
  let fimDoJob = linhas.length;
  for (let j = b[1]; j < linhas.length; j++) {
    const r = linhas[j].search(/\S/);
    if (r === -1 || linhas[j].trim().startsWith("#")) continue;
    if (r < recuo) {
      fimDoJob = j;
      break;
    }
    if (r === recuo && linhas[j].slice(r).startsWith("- ")) inicios.push(j);
  }
  return { recuo, inicios, fimDoJob };
}

/**
 * Planta `linha` (`chave: valor`) num passo POSTERIOR à trava: o primeiro ou o
 * último depois dela, no job `job` do arquivo. Se o passo já tem a chave (os
 * `if:` do publicar-functions), troca o valor; senão põe a chave logo abaixo do
 * `- name:`. Devolve null se o arquivo não tem esse job/passo.
 */
const noPassoDepoisDaTrava =
  (linha, { qual = "primeiro", job = 1 } = {}) =>
  (yaml) => {
    const linhas = yaml.split("\n");
    const p = passosDepoisDaTrava(linhas, job);
    if (!p || p.inicios.length === 0) return null;
    const k = qual === "ultimo" ? p.inicios.length - 1 : 0;
    const a = p.inicios[k];
    const fim = p.inicios[k + 1] ?? p.fimDoJob;
    const recuoDasChaves = " ".repeat(p.recuo + 2);
    const chave = linha.split(":")[0];
    const jaTem = linhas
      .slice(a + 1, fim)
      .findIndex((l) => l.startsWith(`${recuoDasChaves}${chave}:`));
    if (jaTem !== -1) {
      const novo = [...linhas];
      novo[a + 1 + jaTem] = `${recuoDasChaves}${linha}`;
      return novo.join("\n");
    }
    return [
      ...linhas.slice(0, a + 1),
      `${recuoDasChaves}${linha}`,
      ...linhas.slice(a + 1),
    ].join("\n");
  };

/**
 * [POS_TRAVA] Formas de fazer um passo POSTERIOR rodar mesmo com a trava
 * recusando. (`if: !x()` puro é tag YAML: no GitHub a negação vai dentro de `${{ }}`.)
 */
const CONDICOES_QUE_RODAM_COM_A_TRAVA_RECUSANDO = [
  "if: always()",
  "if: ${{ always() }}",
  "if: failure()",
  "if: ${{ !cancelled() }}",
  "if: success() || failure()",
  "if: ${{ ALWAYS ( ) }}",
  "if: ${{ inputs.projeto == 'savy' || failure() }}",
  "if: ${{ !success() }}",
  "if: ${{ !(success()) }}",
  "if: success() == false",
  "if: success() != true",
  "if: success() || failure()",
  "if: Always()",
  "if: ${{ ! ( success ( ) ) }}",
  "if: success() || inputs.projeto == 'savy'",
  "if: ${{ inputs.projeto == 'savy' || success() }}",
  "if: ${{ !(success() && inputs.projeto == 'loja') }}",
  "if: ${{ false == success() }}",
];

const MUTANTES = [
  ...CONDICOES_QUE_RODAM_COM_A_TRAVA_RECUSANDO.map((cond) => [
    `\`${cond}\` no passo seguinte à trava (roda mesmo com a trava recusando)`,
    noPassoDepoisDaTrava(cond),
    "POS_TRAVA",
  ]),
  [
    "`if: always()` no passo seguinte à trava do 2º job do arquivo (ledger)",
    noPassoDepoisDaTrava("if: always()", { job: 2 }),
    "POS_TRAVA",
  ],
  [
    "`if: always()` no ÚLTIMO passo do job, bem longe da trava",
    noPassoDepoisDaTrava("if: always()", { qual: "ultimo" }),
    "POS_TRAVA",
  ],
  [
    "`if: failure()` no último passo do 2º job do arquivo (ledger)",
    noPassoDepoisDaTrava("if: failure()", { qual: "ultimo", job: 2 }),
    "POS_TRAVA",
  ],
  [
    "`continue-on-error: true` no passo seguinte à trava",
    noPassoDepoisDaTrava("continue-on-error: true"),
    "POS_TRAVA",
  ],
  [
    "`continue-on-error: ${{ true }}` no último passo do job",
    noPassoDepoisDaTrava("continue-on-error: ${{ true }}", { qual: "ultimo" }),
    "POS_TRAVA",
  ],
  ["trava removida (1ª ocorrência)", removerPasso(1), "TRAVA_PRESENTE"],
  [
    "trava removida só do 2º job do arquivo (ledger)",
    removerPasso(2),
    "TRAVA_PRESENTE",
  ],
  [
    "trava duplicada no mesmo job",
    (y) =>
      mutar(y, NOME_DO_PASSO, 1, (l, a, b) => [
        ...l.slice(0, b),
        ...l.slice(a, b),
        ...l.slice(b),
      ]),
    "TRAVA_PRESENTE",
  ],
  [
    "`continue-on-error: true` na trava",
    incluirNoPasso("continue-on-error: true"),
    "SEM_ISENCAO",
  ],
  [
    "`if:` que pula a trava em workflow_dispatch",
    incluirNoPasso("if: github.event_name != 'workflow_dispatch'"),
    "SEM_ISENCAO",
  ],
  [
    "`if: always()` na trava (roda, mas o passo pode ser pulado por outra condição)",
    incluirNoPasso("if: ${{ always() }}"),
    "SEM_ISENCAO",
  ],
  [
    "trava ANTES do checkout (o arquivo ainda não existe)",
    moverPasso("- uses: actions/checkout@", "antes"),
    "ORDEM",
  ],
  [
    "`actions: read` removido das permissões",
    (y) =>
      y.includes("\n  actions: read")
        ? y.replace("\n  actions: read", "")
        : y.includes("\n      actions: read")
          ? y.replace("\n      actions: read", "")
          : null,
    "PERMISSAO",
  ],
  [
    "permissão de escrita no conteúdo",
    (y) =>
      y.includes("contents: read")
        ? y.replace("contents: read", "contents: write")
        : null,
    "PERMISSAO",
  ],
  [
    "GH_TOKEN vem de secrets.GITHUB_TOKEN em vez de github.token",
    trocarNoPasso("${{ github.token }}", "${{ secrets.GITHUB_TOKEN }}"),
    "ENV_DA_TRAVA",
  ],
  [
    "GH_TOKEN some do passo (o gh não autentica)",
    (y) =>
      mutar(y, NOME_DO_PASSO, 1, (l, a, b) => [
        ...l.slice(0, a),
        ...l.slice(a, b).filter((x) => !x.includes("GH_TOKEN:")),
        ...l.slice(b),
      ]),
    "ENV_DA_TRAVA",
  ],
  [
    "um segredo de loja vaza para o passo da trava",
    incluirNoEnvDoPasso(
      "SUPABASE_ACCESS_TOKEN_SAVY: ${{ secrets.SUPABASE_ACCESS_TOKEN_SAVY }}",
    ),
    "ENV_DA_TRAVA",
  ],
  [
    "comando com `|| true` (a recusa nunca derruba o job)",
    trocarNoPasso(
      'recusar-se-frota "$PROJETO"',
      'recusar-se-frota "$PROJETO" || true',
    ),
    "COMANDO",
  ],
  [
    "subcomando que não existe (o CLI sempre recusa ou nunca consulta)",
    trocarNoPasso("recusar-se-frota", "avisar-da-frota"),
    "COMANDO",
  ],
  [
    "projeto interpolado direto no script (injeção)",
    trocarNoPasso('"$PROJETO"', '"${{ inputs.projeto }}"'),
    "COMANDO",
  ],
  [
    "o passo ganha outro nome (o resumo do run não o acha mais)",
    trocarNoPasso(
      "Recusa começar com a frota das lojas em andamento (loja da org)",
      "Confere a frota",
    ),
    "TRAVA_PRESENTE",
  ],
];

Deno.test({
  name: "mutantes do WORKFLOW: cada defeito plantado de volta deixa a verificação VERMELHA na chave certa",
  ...SEM_SANITIZAR,
}, () => {
  const sobreviventes = [];
  let aplicados = 0;
  for (const [descricao, mutador, chaveEsperada] of MUTANTES) {
    let efeitos = 0;
    for (const arquivo of Object.keys(JOBS_POR_ARQUIVO)) {
      const original = lerWorkflow(arquivo);
      const mutado = mutador(original);
      if (mutado === null || mutado === original) continue;
      efeitos++;
      let chave = null;
      try {
        verificarTrava(arquivo, mutado);
      } catch (e) {
        chave =
          /^\[([A-Z_]+)\]/.exec(String(e.message))?.[1] ?? `outro:${e.message}`;
      }
      if (chave !== chaveEsperada)
        sobreviventes.push(
          `${descricao} em ${arquivo}: esperava [${chaveEsperada}], veio ${chave}`,
        );
    }
    if (efeitos > 0) aplicados++;
    else
      sobreviventes.push(
        `${descricao}: o mutante não se aplicou a arquivo nenhum`,
      );
  }
  assertEquals(
    sobreviventes,
    [],
    `mutantes sobreviventes:\n${sobreviventes.join("\n")}`,
  );
  assert(
    aplicados === MUTANTES.length,
    `só ${aplicados} de ${MUTANTES.length} mutantes se aplicaram`,
  );
});

Deno.test({
  name: "[POS_TRAVA] a regra não é paranoica: condição comum, `failure` como texto, comentário e `continue-on-error: false` passam",
  ...SEM_SANITIZAR,
}, () => {
  const inofensivas = [
    "if: inputs.projeto == 'savy'",
    "if: steps.alvo.outputs.modo != 'listar'",
    "if: steps.alvo.outputs.resultado == 'failure' && inputs.projeto != 'loja'",
    "if: success()",
    "if: ${{ success() && inputs.projeto == 'loja' }}",
    "if: ${{ SUCCESS() && inputs.projeto != 'loja' }}",
    "if: ${{ success() && !inputs.pular }}",
    "if: inputs.projeto == 'always()'",
    "continue-on-error: false",
    "# if: always()",
  ];
  for (const linha of inofensivas)
    for (const qual of ["primeiro", "ultimo"])
      for (const arquivo of Object.keys(JOBS_POR_ARQUIVO)) {
        const original = lerWorkflow(arquivo);
        const mutado = noPassoDepoisDaTrava(linha, { qual })(original);
        assert(
          mutado && mutado !== original,
          `${arquivo}: ${linha} não se aplicou`,
        );
        // as outras chaves continuam passando: só o POS_TRAVA está em jogo aqui
        verificarTrava(arquivo, mutado);
      }
});

Deno.test({
  name: "[POS_TRAVA] a função que julga o `if`: qualquer função de status recusa, salvo `success()` puro",
  ...SEM_SANITIZAR,
}, () => {
  const recusadas = [
    "always()",
    "Always()",
    "ALWAYS ()",
    "failure()",
    "cancelled()",
    "${{ !cancelled() }}",
    "!success()",
    "! success ()",
    "${{ !success() }}",
    "${{ !(success()) }}",
    "${{ ! ( success ( ) ) }}",
    "${{ !!success() }}",
    "${{ !(success() && inputs.projeto == 'loja') }}",
    "success() == false",
    "success() != true",
    "${{ (success()) != true }}",
    "${{ false == success() }}",
    "success() || failure()",
    "success() || inputs.projeto == 'savy'",
    "${{ inputs.projeto == 'savy' || success() }}",
    "success() && inputs.a == 'x' || inputs.b == 'y'",
    "success() && failure()",
    "inputs.projeto == 'savy' || failure()",
    "steps.alvo.outputs.resultado == 'failure' || always()",
  ];
  const aceitas = [
    "",
    "inputs.projeto == 'savy'",
    "steps.alvo.outputs.resultado == 'failure'",
    "steps.alvo.outputs.resultado != 'failure' && inputs.projeto != 'loja'",
    "inputs.projeto == 'always()'",
    "success()",
    "SUCCESS()",
    "success ( )",
    "${{ success() }}",
    "success() && inputs.projeto == 'loja'",
    "${{ success() && inputs.projeto != 'loja' }}",
    "${{ success() && !inputs.pular }}",
    "${{ inputs.projeto == 'loja' && success() }}",
  ];
  const erradas = [
    ...recusadas
      .filter((c) => !condicaoRodaComATravaRecusando(c))
      .map((c) => `deveria RECUSAR: ${c}`),
    ...aceitas
      .filter((c) => condicaoRodaComATravaRecusando(c))
      .map((c) => `deveria ACEITAR: ${c}`),
  ];
  assertEquals(erradas, [], erradas.join("\n"));
});

Deno.test({
  name: "[POS_TRAVA] a trava mais um passo posterior com `always()` num yaml mínimo: reprova; o mesmo passo sem `always()`, não",
  ...SEM_SANITIZAR,
}, () => {
  const molde = (extra) =>
    [
      "name: x",
      "on:",
      "  workflow_dispatch:",
      "permissions:",
      "  contents: read",
      "  actions: read",
      "jobs:",
      "  publicar:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - uses: actions/checkout@v4",
      '      - run: node scripts/frota/lojas.cjs validar "$PROJETO"',
      `      - name: ${NOME_DO_PASSO}`,
      "        env:",
      "          PROJETO: ${{ inputs.projeto }}",
      "          GH_TOKEN: ${{ github.token }}",
      `        run: ${COMANDO}`,
      "      - name: usa segredo",
      ...extra,
      "        run: echo oi",
    ].join("\n");
  verificarTrava("publicar-functions.yml", molde([]));
  verificarTrava(
    "publicar-functions.yml",
    molde(["        if: inputs.x == 'a'"]),
  );
  let chave = null;
  try {
    verificarTrava("publicar-functions.yml", molde(["        if: always()"]));
  } catch (e) {
    chave = /^\[([A-Z_]+)\]/.exec(String(e.message))?.[1];
  }
  assertEquals(chave, "POS_TRAVA");
});

Deno.test({
  name: "mutante por arquivo: a trava DEPOIS do passo que usa segredo/toca o banco derruba a ordem",
  ...SEM_SANITIZAR,
}, () => {
  // o passo que usa segredo ou toca o banco, em cada arquivo
  const marcas = {
    "aplicar-migrations.yml": '- name: "Prova, apply e verificação"',
    "conferir-banco-da-loja.yml": "- name: Confere o segredo",
    "publicar-functions.yml": "- name: Confere o segredo\n",
  };
  for (const [arquivo, marca] of Object.entries(marcas)) {
    const original = lerWorkflow(arquivo);
    const linhas = original.split("\n");
    const b = blocoDoPasso(linhas, NOME_DO_PASSO, 1);
    assert(b, `${arquivo}: sem o passo da trava`);
    const bloco = linhas.slice(b[0], b[1]);
    const resto = [...linhas.slice(0, b[0]), ...linhas.slice(b[1])];
    const i = resto.findIndex((l) => l.includes(marca.trim()));
    assert(i !== -1, `${arquivo}: sem a marca ${marca}`);
    const mutado = [...resto.slice(0, i), ...bloco, ...resto.slice(i)].join(
      "\n",
    );
    // trava logo ANTES do passo com segredo continua certa; DEPOIS dele, não:
    verificarTrava(arquivo, mutado);
    const f = resto.slice(i + 1).findIndex((l) => /^\s{6}- /.test(l));
    // o passo seguinte do job; se esse é o último passo, o fim do arquivo
    const corte = f === -1 ? resto.length : i + 1 + f;
    const depois = [
      ...resto.slice(0, corte),
      ...bloco,
      ...resto.slice(corte),
    ].join("\n");
    let chave = null;
    try {
      verificarTrava(arquivo, depois);
    } catch (e) {
      chave = /^\[([A-Z_]+)\]/.exec(String(e.message))?.[1];
    }
    assertEquals(
      chave,
      "ORDEM",
      `${arquivo}: trava depois do passo com segredo não foi reprovada`,
    );
  }
});

Deno.test({
  name: "o teste não é vazio: um workflow sem trava é reprovado",
  ...SEM_SANITIZAR,
}, () => {
  let chave = null;
  try {
    verificarTrava(
      "publicar-functions.yml",
      "name: x\non:\n  workflow_dispatch:\njobs:\n  publicar:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo oi\n",
    );
  } catch (e) {
    chave = /^\[([A-Z_]+)\]/.exec(String(e.message))?.[1];
  }
  assertEquals(chave, "TRAVA_PRESENTE");
});
