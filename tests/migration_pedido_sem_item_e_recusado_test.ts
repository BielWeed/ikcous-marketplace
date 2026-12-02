import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

// 20261696000000: o pedido sem item e recusado. As duas portas de compra (v23 e v24) ganham UMA guarda (o passo 0-ter-bis): p_items nulo,
// vazio ou que nao e lista e recusado antes de ler o carrinho. O resto das duas funcoes e identico, letra por letra, ao corpo vivo da
// 20261399997000. Este teste e ESTATICO (le os arquivos); o comportamento no Postgres e provado por
// tests/banco/o-pedido-sem-item-e-recusado-viva.cjs.
const require = createRequire(import.meta.url);
const NOME = "20261696000000_pedido_sem_item_e_recusado.sql";
const ROLLBACK = `rollback-manual-${NOME}`;
const ANTERIOR = "20261399997000_o_pedido_guarda_quem_vai_receber.sql";
const dir = new URL("../supabase/migrations/", import.meta.url);
const lerBruto = (rel: string) =>
  Deno.readTextFileSync(new URL(`../${rel}`, import.meta.url));
const ler = (rel: string) => lerBruto(rel).replace(/\r/g, "");
const lerMig = (nome: string) =>
  Deno.readTextFileSync(new URL(nome, dir)).replace(/\r/g, "");
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

const GUARDA_IF =
  "IF jsonb_array_length(CASE WHEN jsonb_typeof(p_items) = 'array' THEN p_items ELSE '[]'::jsonb END) = 0 THEN";
const FRASE = "Quantidade inválida para um dos itens.";
const ALVOS = [
  {
    fn: "create_marketplace_order_v23",
    hAntes: "a20220f6946409590654938f96b12a27",
    hDepois: "f80deb8867edcfb4c504759c491bb8e3",
  },
  {
    fn: "create_marketplace_order_v24",
    hAntes: "3e711f7cc9c94894a21024b34d0ed3b4",
    hDepois: "ecbd3b1cd9f120cf28b156572092a129",
  },
];

// O corpo de uma funcao: do `AS $function$` ate o `$function$;` que a fecha.
const corpo = (sql: string, fn: string) => {
  const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  assert.ok(ini >= 0, `${fn}: definicao ausente`);
  const ab = sql.indexOf("AS $function$\n", ini) + "AS $function$\n".length;
  const fim = sql.indexOf("\n$function$;", ab);
  assert.ok(fim > ab, `${fn}: fim do corpo ausente`);
  return sql.slice(ab, fim + 1);
};
const cabecalho = (sql: string, fn: string) => {
  const ini = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`);
  return sql.slice(ini, sql.indexOf("AS $function$\n", ini));
};
/** Tira do corpo novo o bloco da guarda (do comentario 0-ter-bis ate antes do comentario do 0-quater). */
const semAGuarda = (novo: string) => {
  const ini = novo.indexOf("    -- 0-ter-bis.");
  const fim = novo.indexOf("    -- 0-quater.");
  assert.ok(ini > 0 && fim > ini, "bloco da guarda nao achado");
  return novo.slice(0, ini) + novo.slice(fim);
};

const migration = lerMig(NOME);
const rollback = lerMig(ROLLBACK);
const anterior = lerMig(ANTERIOR);

Deno.test("1696: os corpos de antes sao os da 3997 (hash); o novo so ACRESCENTA a guarda; o rollback devolve o de antes byte a byte", () => {
  for (const a of ALVOS) {
    const vigente = corpo(anterior, a.fn);
    const novo = corpo(migration, a.fn);
    // prosrc = tudo entre os dois $function$ (a quebra de linha depois do primeiro entra)
    assert.equal(md5(`\n${vigente}`), a.hAntes, `${a.fn}: hash do vigente`);
    assert.equal(md5(`\n${novo}`), a.hDepois, `${a.fn}: hash do novo`);
    assert.notEqual(vigente, novo);
    // O novo, sem o bloco da guarda, e o vigente: nada mais mudou (nem uma letra).
    assert.equal(
      semAGuarda(novo),
      vigente,
      `${a.fn}: alem da guarda algo mais mudou`,
    );
    // O cabecalho (assinatura, atributos, search_path) e identico.
    assert.equal(cabecalho(migration, a.fn), cabecalho(anterior, a.fn));
    // Rollback: o corpo de antes, byte a byte, e o pre-voo exige o do depois.
    assert.equal(
      corpo(rollback, a.fn),
      vigente,
      `${ROLLBACK}: corpo de ${a.fn}`,
    );
    assert.ok(rollback.includes(`'${a.hDepois}'`));
    assert.ok(rollback.includes(`'${a.hAntes}'`));
  }
});

Deno.test("1696: a guarda e UMA expressao sem OR, vem depois do passo 0, do 0-bis e do 0-ter e antes do 0-quater e de qualquer leitura de p_items; recusa com a frase que o app ja conhece", () => {
  const recusa = ler("src/lib/recusaDoPedido.ts");
  for (const a of ALVOS) {
    const novo = corpo(migration, a.fn);
    assert.equal(
      novo.split(GUARDA_IF).length,
      2,
      `${a.fn}: a guarda aparece uma vez`,
    );
    const iGuarda = novo.indexOf(GUARDA_IF);
    // Depois de tudo que nao depende do carrinho e antes do que le p_items.
    const iZero = novo.indexOf("-- 0. IDEMPOT");
    const iBis = novo.indexOf("-- 0-bis.");
    const iTer = novo.indexOf("-- 0-ter.");
    const iQuater = novo.indexOf("-- 0-quater.");
    const iLeitura = novo.indexOf("jsonb_array_elements(p_items)");
    assert.ok(
      iZero > 0 && iZero < iBis && iBis < iTer && iTer < iGuarda,
      `${a.fn}: a guarda tem de vir depois do 0, do 0-bis e do 0-ter`,
    );
    assert.ok(
      iGuarda < iQuater && iGuarda < iLeitura,
      `${a.fn}: a guarda tem de vir antes do 0-quater e de ler o carrinho`,
    );
    // Uma expressao so, sem OR (o Postgres nao garante a ordem de avaliacao do OR).
    const bloco = novo.slice(iGuarda, novo.indexOf("END IF;", iGuarda));
    assert.ok(!/\bOR\b/.test(bloco), `${a.fn}: a guarda nao pode usar OR`);
    // A frase e a de sempre, com o motivo estavel no DETAIL.
    assert.ok(bloco.includes(`RAISE EXCEPTION '${FRASE}'`), a.fn);
    assert.ok(bloco.includes("USING DETAIL = 'pedido_sem_item: "), a.fn);
    // A guarda nao escreve nada: nao ha INSERT, UPDATE nem PERFORM dentro dela.
    assert.ok(!/\b(INSERT|UPDATE|DELETE|PERFORM)\b/.test(bloco), a.fn);
  }
  // O app ja classifica a frase como "volte ao carrinho e confira" (nenhum codigo novo no front).
  assert.ok(
    /padrao: \/\^Quantidade inválida para um dos itens\\\.\$\/,\s+acao: "reconferir_carrinho"/.test(
      recusa,
    ),
    "recusaDoPedido.ts deixou de classificar a frase como reconferir_carrinho",
  );
});

Deno.test("1696: sem BEGIN/COMMIT, so CREATE OR REPLACE das duas funcoes; nada de DROP, DELETE, UPDATE, INSERT, GRANT, REVOKE, ALTER nem tabela; tudo em LF", () => {
  for (const [rotulo, sql, bruto] of [
    ["migration", migration, Deno.readTextFileSync(new URL(NOME, dir))],
    ["rollback", rollback, Deno.readTextFileSync(new URL(ROLLBACK, dir))],
  ] as const) {
    assert.ok(!bruto.includes("\r"), `${rotulo}: tem CR`);
    // fora de comentario e fora dos corpos das funcoes (os corpos sao os de sempre e tem INSERT/UPDATE deles)
    let fora = sql;
    for (const a of ALVOS) fora = fora.replace(corpo(sql, a.fn), "");
    const semComentario = fora
      .split("\n")
      .filter((l) => !/^\s*--/.test(l))
      .join("\n");
    assert.ok(
      !/^\s*(BEGIN|COMMIT|START TRANSACTION|ROLLBACK)\s*;/im.test(
        semComentario,
      ),
      `${rotulo}: abre transacao propria`,
    );
    assert.ok(
      !/\bDROP\s+(TABLE|COLUMN|FUNCTION|TRIGGER|POLICY|INDEX)\b/i.test(
        semComentario,
      ),
      `${rotulo}: DROP`,
    );
    assert.ok(!/\bDELETE\s+FROM\b/i.test(semComentario), `${rotulo}: DELETE`);
    assert.ok(
      !/\bUPDATE\s+public\./i.test(semComentario),
      `${rotulo}: UPDATE de tabela`,
    );
    assert.ok(!/\bINSERT\s+INTO\b/i.test(semComentario), `${rotulo}: INSERT`);
    assert.ok(
      !/\b(GRANT|REVOKE)\b/.test(semComentario.replace(/'[^']*'/g, "")),
      `${rotulo}: ACL`,
    );
    assert.ok(
      !/\bALTER\s+(TABLE|FUNCTION)\b/i.test(semComentario),
      `${rotulo}: ALTER`,
    );
    assert.ok(!/\bCREATE\s+TABLE\b/i.test(semComentario), `${rotulo}: tabela`);
    // lock_timeout e statement_timeout locais, como as vizinhas (nada de SET de sessao)
    assert.ok(/^SET LOCAL lock_timeout = '5s';$/m.test(sql), rotulo);
    assert.ok(/^SET LOCAL statement_timeout = '30s';$/m.test(sql), rotulo);
  }
  // so as duas funcoes sao redefinidas
  assert.equal(
    [...migration.matchAll(/^CREATE OR REPLACE FUNCTION public\.(\w+)\(/gm)]
      .map((m) => m[1])
      .join(","),
    "create_marketplace_order_v23,create_marketplace_order_v24",
  );
  // pre-voo antes do primeiro CREATE; pos-voo depois do ultimo; NOTIFY no fim
  const iPre = migration.indexOf("B1_BASELINE_DIVERGENT");
  const iCreate = migration.indexOf("CREATE OR REPLACE FUNCTION");
  const iPos = migration.indexOf("POSVOO_20261696000000");
  assert.ok(iPre > 0 && iPre < iCreate && iCreate < iPos);
  assert.ok(migration.trimEnd().endsWith("NOTIFY pgrst, 'reload schema';"));
  // o pre-voo aceita o corpo VIGENTE ou o NOVO (idempotente: aplicar duas vezes nao quebra)
  for (const a of ALVOS) {
    assert.ok(
      migration.includes(`'${a.hAntes}'`) &&
        migration.includes(`'${a.hDepois}'`),
      a.fn,
    );
  }
  // o pos-voo confere a guarda uma vez e a fotografia dos atributos
  assert.ok(migration.includes("exatamente uma vez"));
  assert.ok(
    migration.includes("current_setting('ikcous.pedidosemitem_atributos')"),
  );
});

Deno.test("1696: as consultas 249a/249b tem nove linhas fechadas, so catalogo (nenhum pedido, nenhum item lido), cada uma com o hash do seu lado", () => {
  const a = ler(
    "scripts/publicacao/consultas/249a-conferir-o-pedido-sem-item-e-recusado-aplicado.sql",
  );
  const b = ler(
    "scripts/publicacao/consultas/249b-antes-o-pedido-sem-item-e-recusado-base-vigente.sql",
  );
  for (const [rotulo, sql] of [
    ["249a", a],
    ["249b", b],
  ] as const) {
    const sem = sql
      .split("\n")
      .filter((l) => !/^\s*--/.test(l))
      .join("\n");
    assert.ok(
      !/\b(marketplace_orders|marketplace_order_items|user_addresses|profiles|customer_data)\b/i.test(
        sem,
      ),
      `${rotulo}: le dado`,
    );
    assert.ok(
      !/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT|REVOKE)\b/i.test(sem),
      `${rotulo}: escreve`,
    );
    assert.equal(
      sem.match(/\bSELECT '([^']+)'/g)?.length,
      9,
      `${rotulo}: rol fechado de 9 linhas`,
    );
  }
  for (const x of ALVOS) {
    assert.ok(
      a.includes(`'${x.hDepois}'`),
      `249a aceita o corpo novo de ${x.fn}`,
    );
    assert.ok(
      !a.includes(`'${x.hAntes}'`),
      `249a nao aceita o corpo de antes de ${x.fn}`,
    );
    assert.ok(
      b.includes(`'${x.hAntes}'`),
      `249b aceita o corpo de antes de ${x.fn}`,
    );
    assert.ok(
      !b.includes(`'${x.hDepois}'`),
      `249b nao aceita o corpo novo de ${x.fn}`,
    );
  }
});

Deno.test("1696: o lote esta registrado em todos os lugares da cadeia (rol fechado, canais, db-apply, workflows, sucessoras da 99, nivel exigido, consultas vizinhas)", async () => {
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  const { CONSULTAS_DE_ROL_FECHADO } = await import(
    "../scripts/frota/publicar-release.mjs"
  );
  const A = "249a-conferir-o-pedido-sem-item-e-recusado-aplicado";
  const B = "249b-antes-o-pedido-sem-item-e-recusado-base-vigente";
  assert.ok(A in ROL_FECHADO_POR_CONSULTA && B in ROL_FECHADO_POR_CONSULTA);
  // eslint-disable-next-line security/detect-object-injection -- Nome literal desta migration, nunca entrada externa.
  assert.equal(ROL_FECHADO_POR_CONSULTA[A].length, 9);
  // eslint-disable-next-line security/detect-object-injection -- Nome literal desta migration, nunca entrada externa.
  assert.equal(ROL_FECHADO_POR_CONSULTA[B].length, 9);
  assert.ok(CONSULTAS_DE_ROL_FECHADO.has(A) && CONSULTAS_DE_ROL_FECHADO.has(B));
  const canais = JSON.parse(ler("scripts/frota/canais-de-backend.json"));
  const entradas = canais.provasDeObjetos.filter(
    (p: { consulta: string }) => p.consulta === A,
  );
  assert.equal(entradas.length, 1);
  assert.deepEqual(entradas[0].versoes, ["20261696000000"]);
  assert.equal(entradas[0].ausenciaConfirmadaPor, B);
  // db-apply exige os marcadores da migration, uma vez em cada corpo
  const dbApply = ler("scripts/db-apply.cjs");
  assert.ok(dbApply.includes(`"${NOME}"`));
  assert.ok(dbApply.includes("'pedido_sem_item: "));
  // os dois workflows citam as consultas e a prova viva entra uma vez no job do dinheiro
  const rpc = ler(".github/workflows/rpc-ci.yml");
  assert.equal(rpc.split("o-pedido-sem-item-e-recusado-viva.cjs").length, 2);
  assert.ok(
    rpc.includes(`consultas/${A}.sql`) && rpc.includes(`consultas/${B}.sql`),
  );
  assert.ok(ler(".github/workflows/conferir-banco-da-loja.yml").includes(A));
  // o nivel que o codigo exige cobre esta migration, no JSON e no espelho do porteiro (>=: uma migration
  // mais nova, como a 1698, sobe o nivel sem desfazer esta; o "e o da mais nova" quem prova e o
  // `node scripts/frota/nivel-exigido.mjs --conferir` + tests/frota_nivel_exigido_test.ts)
  const nivelDoJson = JSON.parse(
    ler("src/hospedagem/nivel-exigido.json"),
  ).nivel;
  assert.ok(nivelDoJson >= 20261696000000, `nivel ${nivelDoJson} < 1696`);
  const nivelDoTs = /NIVEL_EXIGIDO = (\d{14});/.exec(
    ler("src/hospedagem/nivel-exigido.ts"),
  )?.[1];
  assert.ok(
    nivelDoTs !== undefined && Number(nivelDoTs) >= 20261696000000,
    `espelho do porteiro ${nivelDoTs} < 1696`,
  );
  // as consultas vizinhas aceitam o corpo novo como sucessor, UMA vez cada
  const v23 = ALVOS[0].hDepois;
  const v24 = ALVOS[1].hDepois;
  const vizinhas: [string, string[]][] = [
    ["31a-conferir-endereco-da-compra-fica-no-pedido", [v23, v24]],
    ["37a-conferir-compra-de-zero-reais-nao-se-paga-pelo-app-aplicado", [v24]],
    ["47a-conferir-a-loja-escolhe-como-entrega-aplicado", [v23, v24]],
    ["81a-conferir-compra-online-trava-preco-e-chave-aplicado", [v23, v24]],
    ["89a-conferir-o-pedido-pelo-app-exige-conta-aplicado", [v23, v24]],
    [
      "106a-conferir-o-pedido-de-visitante-na-entrega-tem-freio-aplicado",
      [v23, v24],
    ],
    ["111a-conferir-a-v23-recusa-o-pagamento-pelo-app-aplicado", [v23]],
    [
      "115a-conferir-o-desconto-do-cupom-e-arredondado-ao-centavo-aplicado",
      [v23, v24],
    ],
    ["150a-conferir-o-pedido-guarda-quem-vai-receber-aplicado", [v23, v24]],
  ];
  for (const [consulta, hashes] of vizinhas) {
    const sql = ler(`scripts/publicacao/consultas/${consulta}.sql`);
    for (const h of hashes) {
      assert.equal(
        sql.split(`'${h}'`).length,
        2,
        `${consulta}: devia aceitar ${h} exatamente uma vez`,
      );
    }
  }
  // as sucessoras da 99 conhecem a migration, com os dois pares, e ela vem DEPOIS da 3997 (a ordem de aplicacao)
  const suc = ler("tests/banco/sucessoras-da-99.cjs");
  assert.ok(suc.includes(`"${NOME}"`));
  assert.ok(suc.includes(`["${NOME}", 2]`));
  assert.ok(
    suc.indexOf(`"${NOME}"`) >
      suc.indexOf('"20261399997000_o_pedido_guarda_quem_vai_receber.sql"'),
  );
});

Deno.test("1696: pedido antigo (inclusive o vazio que o defeito deixou) NAO e tocado: a migration nao le nem escreve linha de pedido, e o rollback deixa os pedidos como estao", () => {
  for (const sql of [migration, rollback]) {
    let fora = sql;
    for (const a of ALVOS) fora = fora.replace(corpo(sql, a.fn), "");
    const sem = fora
      .split("\n")
      .filter((l) => !/^\s*--/.test(l))
      .join("\n");
    assert.ok(
      !/marketplace_orders|marketplace_order_items/i.test(sem),
      "fora dos corpos nao toca pedido nem item de pedido",
    );
  }
  assert.ok(
    /Pedido vazio que[\s\S]{0,12}já exista[\s\S]{0,80}CONTINUA lá/.test(
      migration,
    ) && /não reescreve dado/.test(rollback),
    "o cabecalho tem de dizer o que acontece com os dados existentes",
  );
});

// A SEGUNDA GUARDA (0-ter-ter, 2a caca de 02/12/2026): item malformado (quantity nula/ausente/texto/booleano/fracionaria/<=0, linha que nao e objeto,
// product_id ausente) e lista com mais de 100 linhas. O comportamento e provado em tests/banco/o-pedido-sem-item-e-recusado-viva.cjs; aqui a FORMA,
// que e o que o Postgres nao garante sozinho: a ordem dos WHEN (cast so depois da checagem de tipo e de forma) e a posicao antes de qualquer trava.
const TER_TER_IF =
  "    IF (CASE\n         WHEN jsonb_array_length(p_items) > 100 THEN true\n";
Deno.test("1696: a guarda do item malformado (0-ter-ter) vem logo depois da do pedido sem item, antes do freio do visitante e de qualquer trava, e ordena os WHEN do tamanho ao cast", () => {
  const recusa = ler("src/lib/recusaDoPedido.ts");
  assert.ok(
    recusa.includes("Quantidade inválida para um dos itens"),
    "a frase deixou de existir no app",
  );
  for (const a of ALVOS) {
    const novo = corpo(migration, a.fn);
    assert.equal(
      novo.split(TER_TER_IF).length,
      2,
      `${a.fn}: a guarda aparece uma vez`,
    );
    const iBis = novo.indexOf(GUARDA_IF);
    const iTerTer = novo.indexOf(TER_TER_IF);
    const iQuater = novo.indexOf("-- 0-quater.");
    // O lock da chave de idempotencia (passo 0, 'pedido_online:') vem ANTES, como sempre; o que a guarda precede e' o lock GLOBAL do visitante.
    const iLock = novo.indexOf(
      "hashtextextended('pedido_visitante_na_entrega'",
    );
    assert.ok(iLock > 0, a.fn);
    const iTrava = novo.indexOf("FOR NO KEY UPDATE");
    assert.ok(iBis > 0 && iBis < iTerTer, `${a.fn}: depois do 0-ter-bis`);
    assert.ok(
      iTerTer < iQuater && iTerTer < iLock && iTerTer < iTrava,
      `${a.fn}: antes do 0-quater, do advisory lock do visitante e das travas de linha`,
    );
    const bloco = novo.slice(iTerTer, novo.indexOf("END IF;", iTerTer));
    // Sem OR (a ordem de avaliacao do OR nao e garantida): a ordem vem do CASE, do tamanho ao cast.
    assert.ok(!/\bOR\b/.test(bloco), `${a.fn}: o 0-ter-ter nao pode usar OR`);
    const ordem = [
      "WHEN jsonb_array_length(p_items) > 100 THEN true",
      "ELSE EXISTS (",
      "WHEN jsonb_typeof(e->'product_id') IS DISTINCT FROM 'string' THEN false",
      "WHEN jsonb_typeof(e->'quantity') IS DISTINCT FROM 'number' THEN false",
      "WHEN (e->>'quantity') !~ '^[1-9][0-9]{0,9}$' THEN false",
      "WHEN (e->'quantity')::numeric > 2147483647 THEN false",
    ];
    let anterior = -1;
    for (const trecho of ordem) {
      assert.equal(bloco.split(trecho).length, 2, `${a.fn}: ${trecho} uma vez`);
      const i = bloco.indexOf(trecho);
      assert.ok(i > anterior, `${a.fn}: fora de ordem: ${trecho}`);
      anterior = i;
    }
    // A frase de sempre e o motivo novo no DETAIL, uma vez; nada escreve nem trava.
    assert.ok(bloco.includes(`RAISE EXCEPTION '${FRASE}'`), a.fn);
    assert.equal(novo.split("'pedido_item_invalido: ").length, 2, a.fn);
    assert.ok(
      bloco.includes(
        "USING DETAIL = 'pedido_item_invalido: p_items com mais de 100 linhas",
      ),
      a.fn,
    );
    assert.ok(!/\b(INSERT|UPDATE|DELETE|PERFORM)\b/.test(bloco), a.fn);
  }
});

Deno.test("1696: o pre-voo, o pos-voo e o db-apply conhecem as DUAS guardas; o rollback continua devolvendo o corpo vigente da 3997 (so o hash 'desta' mudou)", () => {
  assert.ok(
    migration.includes("replace(v_src, 'pedido_item_invalido: ', '')") &&
      migration.includes(
        "nao traz a guarda do item malformado e da lista grande exatamente uma vez",
      ),
    "o pos-voo nao confere a segunda guarda",
  );
  const dbApply = ler("scripts/db-apply.cjs");
  assert.equal(
    dbApply.split('"WHEN jsonb_array_length(p_items) > 100 THEN true"').length,
    3,
  );
  assert.equal(dbApply.split('"\'pedido_item_invalido: "').length, 3);
  for (const a of ALVOS) {
    // O rollback nao muda: o corpo vigente de antes, byte a byte, e nada da guarda nova dentro dele.
    const bodyRb = corpo(rollback, a.fn);
    assert.equal(bodyRb, corpo(anterior, a.fn));
    assert.ok(!bodyRb.includes("pedido_item_invalido"), a.fn);
    assert.equal(md5(`\n${bodyRb}`), a.hAntes);
  }
});
