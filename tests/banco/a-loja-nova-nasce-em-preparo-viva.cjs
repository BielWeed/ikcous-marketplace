"use strict";
/**
 * PROVA VIVA (sem migration nova) de que uma loja NOVA pode nascer "em preparo" na caderneta: INSERT como ativa e, na MESMA transação,
 * a porta public.frota_mudar_estado a põe em adormecida. Roda contra o Postgres EFÊMERO com as migrations aplicadas do zero
 * (rodar-isolado.cjs, clone exclusivo; nunca banco real).
 *
 * Decisão de origem: DECISAO-ENTRADA-DE-LOJA-02-12 (equipe/escala-de-assinantes), tarefa 1, item (a). A trava da 20261470 recusa
 * loja que NASCE adormecida; a decisão depende de a porta aceitar a troca dentro da transação do INSERT e de ninguém de fora
 * enxergar o meio do caminho.
 *
 * O QUE SE PROVA:
 *   (a) INSERT ativa + porta ativa->adormecida na mesma transação passa pela trava e pela porta; o histórico ganha UMA linha
 *       (de ativa, para adormecida, sha da release, motivo padrão, quem = session_user); a variável da porta fica desligada;
 *   (b) uma SEGUNDA conexão (o porteiro, o portão) nunca vê a loja ativa: nem com a transação aberta (antes e depois da porta) nem
 *       depois do COMMIT (a primeira coisa que ela vê já é adormecida);
 *   (c) resolver_loja_com_estado devolve adormecida SEM supabase_url e SEM publishable_key (como dono e como anon); a v1 devolve
 *       zero linhas; chave errada, zero linhas;
 *   (d) a saída continua sendo a porta: acordar exige a base (sha) certa; com ela a loja volta a ativa e o porteiro entrega URL e chave;
 *   (e) o limite: INSERT já adormecida é recusado (a razão da dança de duas etapas); porta que falha desfaz o INSERT junto (nada fica,
 *       nem histórico); loja com o ref da IKCOUS ou da Savy é recusada e desfeita; domínio repetido; linha antiga intacta;
 *   (f) rodar duas vezes: sem ON CONFLICT a repetição estoura na chave e desfaz tudo; com ON CONFLICT DO NOTHING e a loja
 *       adormecida a porta recusa (DIVERGENTE) e desfaz; ACHADO: com ON CONFLICT DO NOTHING e a loja JÁ ATIVA (no portão), a porta a
 *       adormece — a porta não distingue "acabou de nascer" de "já estava no ar", quem garante é o SQL impresso pela sessão;
 *   (g) duas conexões ao mesmo tempo com o mesmo id: a segunda espera a chave, e depois do COMMIT da primeira é recusada; um rastro só;
 *   (h) MUTANTES do fluxo (esquecer a porta; INSERT já adormecida; porta só depois do COMMIT) derrubam a prova (b)/(a) pelo motivo certo.
 *
 * USO: node tests/banco/rodar-isolado.cjs tests/banco/a-loja-nova-nasce-em-preparo-viva.cjs
 */
const assert = require("node:assert/strict");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");

const SHA_TOPO = "5".repeat(40);
const SHA_OUTRO = "6".repeat(40);
const MOTIVO = "por Prova: loja nova em preparo";
const CHAVE = "chave-da-prova-em-preparo";
const CAF = "cafkrminfnokvgjqtkle";
const SAVY = "gnjsrucsmjkajijrakzr";
const PORTA = "ikcous.frota_estado_pela_porta";

const loja = (id, ref = null) => ({
  id: `prep-${id}`,
  nome: `Loja ${id} em preparo`,
  dominio_publico: `${id}.preparo.teste`,
  project_ref:
    ref ?? `bbbbbbbbbbbbbbbb${String(id).padEnd(4, "x").slice(0, 4)}`,
  supabase_url: `https://${ref ?? `bbbbbbbbbbbbbbbb${String(id).padEnd(4, "x").slice(0, 4)}`}.supabase.co`,
  publishable_key: `sb_publishable_prep_${id}`,
});

const SQL_INSERT = `INSERT INTO public.frota_lojas (id, nome, dominio_publico, project_ref, supabase_url, publishable_key, ativa)
  VALUES ($1, $2, $3, $4, $5, $6, true)`;
const SQL_INSERT_SEM_DUPLICAR = `${SQL_INSERT} ON CONFLICT (id) DO NOTHING`;
const SQL_INSERT_ADORMECIDA = `INSERT INTO public.frota_lojas (id, nome, dominio_publico, project_ref, supabase_url, publishable_key, ativa, estado)
  VALUES ($1, $2, $3, $4, $5, $6, true, 'adormecida')`;
const SQL_PORTA = `SELECT * FROM public.frota_mudar_estado(p_id => $1, p_ref => $2, p_de => $3, p_para => $4, p_sha => $5, p_base => $6,
  p_motivo => $7, p_confirmacao => NULL, p_valido_ate => clock_timestamp() + interval '30 minutes')`;

const params = (l) => [
  l.id,
  l.nome,
  l.dominio_publico,
  l.project_ref,
  l.supabase_url,
  l.publishable_key,
];
const inserir = (c, l, sql = SQL_INSERT) => c.query(sql, params(l));
const adormecer = (c, l, sha = SHA_TOPO) =>
  c.query(SQL_PORTA, [
    l.id,
    l.project_ref,
    "ativa",
    "adormecida",
    sha,
    null,
    MOTIVO,
  ]);
const acordar = (c, l, base) =>
  c.query(SQL_PORTA, [
    l.id,
    l.project_ref,
    "adormecida",
    "ativa",
    SHA_OUTRO,
    base,
    "por Prova: acordei a loja",
  ]);

const estadoVisto = async (c, l) =>
  (await c.query("SELECT estado FROM public.frota_lojas WHERE id = $1", [l.id]))
    .rows[0]?.estado ?? null;
const historicoDe = async (c, l) =>
  (
    await c.query(
      "SELECT loja_id, project_ref, de, para, sha, motivo, quem FROM public.frota_estado_historico WHERE loja_id = $1 ORDER BY id",
      [l.id],
    )
  ).rows;
const linhaDe = async (c, l) =>
  (
    await c.query(
      "SELECT id, nome, dominio_publico, project_ref, supabase_url, publishable_key, ativa, estado, estado_desde::text AS desde, estado_sha FROM public.frota_lojas WHERE id = $1",
      [l.id],
    )
  ).rows[0] ?? null;
const resolver = (c, versao, host, chave = CHAVE) =>
  c.query(
    `SELECT * FROM public.${versao === 1 ? "resolver_loja" : "resolver_loja_com_estado"}($1, $2)`,
    [host, chave],
  );

/** Roda `fn` numa transação SEMPRE desfeita (a escrita e o erro não vazam); devolve o erro (ou null). */
async function tentar(c, fn) {
  await c.query("BEGIN");
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  } finally {
    await c.query("ROLLBACK");
  }
}

/**
 * O fluxo da entrada em preparo, com um OBSERVADOR (outra conexão, como o porteiro e o portão) olhando depois de cada passo.
 * `modo` existe para os MUTANTES: "certo" é a decisão; os outros três são o que a prova tem de derrubar.
 * Devolve o que o observador viu; erro do fluxo sobe como falha de asserção com o código do banco.
 */
async function entrarEmPreparo(c, obs, l, modo = "certo") {
  const vistos = [];
  const olhar = async (rotulo) =>
    vistos.push([rotulo, await estadoVisto(obs, l)]);
  try {
    await c.query("BEGIN");
    if (modo === "insert-ja-adormecida") {
      await inserir(c, l, SQL_INSERT_ADORMECIDA);
    } else {
      await inserir(c, l);
    }
    await olhar("depois do INSERT, antes do COMMIT");
    if (modo === "porta-depois-do-commit") {
      await c.query("COMMIT");
      await olhar("depois do COMMIT do INSERT");
      await c.query("BEGIN");
    }
    if (modo !== "esquece-a-porta") {
      const r = await adormecer(c, l);
      assert.equal(
        r.rows[0]?.estado,
        "adormecida",
        "a porta devolveu a linha adormecida",
      );
      await olhar("depois da porta, antes do COMMIT");
    }
    await c.query("COMMIT");
    await olhar("depois do COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    if (e instanceof assert.AssertionError) throw e;
    assert.fail(`o fluxo falhou no banco (${e.code}): ${e.message}`);
  }
  const ativo = vistos.find(([, estado]) => estado === "ativa");
  assert.equal(
    ativo,
    undefined,
    `o observador viu a loja ativa (${ativo?.[0]}): o portão a cobraria pronta`,
  );
  assert.deepEqual(
    vistos.at(-1),
    ["depois do COMMIT", "adormecida"],
    "a primeira e a única coisa que o observador vê é a loja adormecida",
  );
  return vistos;
}

// ---------------------------------------------------------------------------
async function main() {
  const url = lerDatabaseUrlEfemera();
  const c = new Client({ connectionString: url });
  const obs = new Client({ connectionString: url });
  const c2 = new Client({ connectionString: url });
  await c.connect();
  await obs.connect();
  await c2.connect();
  let provas = 0;
  let mortos = 0;
  const prova = async (nome, fn) => {
    try {
      await fn();
    } catch (e) {
      console.error(`FALHOU: ${nome}`);
      throw e;
    }
    provas++;
    console.log(`ok - ${nome}`);
  };
  try {
    // Semente: a chave da caderneta e uma loja ativa JÁ no portão (a linha "que já estava lá").
    await c.query(
      "INSERT INTO public.frota_segredo (id, hash) VALUES (1, extensions.crypt($1, extensions.gen_salt('bf', 4))) ON CONFLICT (id) DO UPDATE SET hash = EXCLUDED.hash",
      [CHAVE],
    );
    const ANTIGA = loja("antiga", "aaaaaaaaaaaaaaaaaaab");
    await inserir(c, ANTIGA);
    const antes = await linhaDe(c, ANTIGA);
    assert.equal(antes.estado, "ativa");
    assert.equal(
      (
        await c.query(
          "SELECT count(*)::int AS n FROM public.frota_estado_historico",
        )
      ).rows[0].n,
      0,
      "o histórico nasce vazio no clone",
    );

    // (a)(b)(c) o caminho que a decisão escolheu
    const NOVA = loja("nova");
    await prova(
      "(a)(b) INSERT + porta na mesma transação: a loja nasce adormecida e ninguém de fora a vê ativa",
      async () => {
        await entrarEmPreparo(c, obs, NOVA);
        const l = await linhaDe(c, NOVA);
        assert.equal(l.estado, "adormecida");
        assert.equal(
          l.estado_sha,
          SHA_TOPO,
          "o sha da release do momento (base para acordar)",
        );
        assert.equal(
          l.ativa,
          true,
          "a coluna ativa segue true (só o estado muda)",
        );
        assert.equal(
          l.supabase_url,
          NOVA.supabase_url,
          "a ficha continua inteira na caderneta",
        );
        assert.deepEqual(await historicoDe(c, NOVA), [
          {
            loja_id: NOVA.id,
            project_ref: NOVA.project_ref,
            de: "ativa",
            para: "adormecida",
            sha: SHA_TOPO,
            motivo: MOTIVO,
            quem: "postgres",
          },
        ]);
        const v = await c.query("SELECT current_setting($1, true) AS v", [
          PORTA,
        ]);
        assert.ok(
          ["", null].includes(v.rows[0].v),
          "a variável da porta ficou desligada",
        );
      },
    );

    await prova(
      "(c) resolver_loja_com_estado: adormecida SEM url e SEM chave (dono e anon); v1 zero linhas; chave errada zero",
      async () => {
        const esperado = {
          id: NOVA.id,
          nome: NOVA.nome,
          dominio_publico: NOVA.dominio_publico,
          project_ref: NOVA.project_ref,
          supabase_url: null,
          publishable_key: null,
          estado: "adormecida",
        };
        assert.deepEqual((await resolver(c, 2, NOVA.dominio_publico)).rows, [
          esperado,
        ]);
        assert.deepEqual(
          (await resolver(c, 2, NOVA.dominio_publico.toUpperCase())).rows,
          [esperado],
          "o host é comparado em minúsculas",
        );
        assert.equal(
          (await resolver(c, 1, NOVA.dominio_publico)).rowCount,
          0,
          "a v1 não resolve loja fora do ar",
        );
        assert.equal(
          (await resolver(c, 2, NOVA.dominio_publico, "chave-errada")).rowCount,
          0,
        );
        await c.query("BEGIN");
        try {
          await c.query("SET LOCAL ROLE anon");
          assert.deepEqual((await resolver(c, 2, NOVA.dominio_publico)).rows, [
            esperado,
          ]);
          const sondaSql = JSON.stringify(
            (await resolver(c, 2, NOVA.dominio_publico)).rows,
          );
          assert.ok(
            !sondaSql.includes("sb_publishable_prep_nova") &&
              !sondaSql.includes("supabase.co"),
          );
        } finally {
          await c.query("ROLLBACK");
        }
      },
    );

    await prova(
      "a linha que já estava lá (ativa, no portão) não mudou, e continua resolvendo com URL e chave",
      async () => {
        assert.deepEqual(await linhaDe(c, ANTIGA), antes);
        assert.deepEqual(await historicoDe(c, ANTIGA), []);
        const r = (await resolver(c, 2, ANTIGA.dominio_publico)).rows[0];
        assert.equal(r.estado, "ativa");
        assert.equal(r.supabase_url, ANTIGA.supabase_url);
        assert.equal(r.publishable_key, ANTIGA.publishable_key);
      },
    );

    // (d) a saída é a porta
    await prova(
      "(d) acordar: base errada recusada sem escrever; base certa volta a ativa e o porteiro entrega URL e chave",
      async () => {
        const estadoAntes = await linhaDe(c, NOVA);
        const e = await tentar(c, () => acordar(c, NOVA, SHA_OUTRO));
        assert.match(e?.message ?? "(aceitou)", /FROTA_ESTADO_BASE_DIVERGENTE/);
        assert.deepEqual(await linhaDe(c, NOVA), estadoAntes);
        assert.equal((await historicoDe(c, NOVA)).length, 1);
        const r = await acordar(c, NOVA, SHA_TOPO);
        assert.equal(r.rows[0].estado, "ativa");
        assert.equal((await historicoDe(c, NOVA)).length, 2);
        const v = (await resolver(c, 2, NOVA.dominio_publico)).rows[0];
        assert.equal(v.estado, "ativa");
        assert.equal(v.supabase_url, NOVA.supabase_url);
        assert.equal(v.publishable_key, NOVA.publishable_key);
      },
    );

    // (e) o limite
    await prova(
      "(e1) INSERT já adormecida é recusado pela trava (por isso a dança de duas etapas), sem deixar linha",
      async () => {
        const L = loja("direta");
        const e = await tentar(c, () => inserir(c, L, SQL_INSERT_ADORMECIDA));
        assert.match(e?.message ?? "(aceitou)", /FROTA_ESTADO_SO_PELA_PORTA/);
        assert.equal(await linhaDe(c, L), null);
      },
    );

    await prova(
      "(e2) porta que falha no meio desfaz o INSERT junto: sem linha, sem histórico (atomicidade)",
      async () => {
        const L = loja("quebra");
        await c.query("BEGIN");
        await inserir(c, L);
        await assert.rejects(
          adormecer(c, L, "sha-que-nao-e-hex"),
          /FROTA_ESTADO_SHA_INVALIDO/,
        );
        // transação já abortada: um COMMIT vira ROLLBACK (é o que o MCP faria com o script inteiro).
        const fim = await c.query("COMMIT");
        assert.equal(
          fim.command,
          "ROLLBACK",
          "COMMIT de transação abortada desfaz tudo",
        );
        assert.equal(await linhaDe(c, L), null);
        assert.deepEqual(await historicoDe(c, L), []);
      },
    );

    await prova(
      "(e3) a trava das lojas que nunca dormem: ref da IKCOUS ou da Savy não entra em preparo, e o INSERT some junto",
      async () => {
        for (const ref of [CAF, SAVY]) {
          const L = loja(`colide${ref.slice(0, 3)}`, ref);
          await c.query("BEGIN");
          await inserir(c, L);
          await assert.rejects(
            adormecer(c, L),
            /FROTA_ESTADO_LOJA_QUE_NUNCA_DORME/,
          );
          await c.query("ROLLBACK");
          assert.equal(await linhaDe(c, L), null);
          assert.deepEqual(await historicoDe(c, L), []);
        }
      },
    );

    await prova(
      "(e4) domínio já usado por outra loja: INSERT recusado (23505) e nada é gravado",
      async () => {
        const L = {
          ...loja("repetida"),
          dominio_publico: ANTIGA.dominio_publico,
        };
        const e = await tentar(c, () => inserir(c, L));
        assert.equal(e?.code, "23505");
        assert.equal(await linhaDe(c, L), null);
      },
    );

    // (f) rodar duas vezes
    await prova(
      "(f1) repetir o INSERT sem ON CONFLICT: estoura a chave e a transação inteira se desfaz (a loja em preparo fica como está)",
      async () => {
        const L = loja("repete1");
        await entrarEmPreparo(c, obs, L);
        const antesDaRepeticao = await linhaDe(c, L);
        await c.query("BEGIN");
        await assert.rejects(inserir(c, L), (e) => e.code === "23505");
        assert.equal((await c.query("COMMIT")).command, "ROLLBACK");
        assert.deepEqual(await linhaDe(c, L), antesDaRepeticao);
        assert.equal((await historicoDe(c, L)).length, 1);
      },
    );

    await prova(
      "(f2) repetir com ON CONFLICT DO NOTHING com a loja adormecida: a porta recusa (DIVERGENTE) e desfaz, histórico intacto",
      async () => {
        const L = loja("repete2");
        await entrarEmPreparo(c, obs, L);
        const antesDaRepeticao = await linhaDe(c, L);
        await c.query("BEGIN");
        await inserir(c, L, SQL_INSERT_SEM_DUPLICAR);
        await assert.rejects(
          adormecer(c, L, SHA_OUTRO),
          /FROTA_ESTADO_DIVERGENTE/,
        );
        assert.equal((await c.query("COMMIT")).command, "ROLLBACK");
        assert.deepEqual(await linhaDe(c, L), antesDaRepeticao);
        assert.equal((await historicoDe(c, L)).length, 1);
      },
    );

    await prova(
      "(f3) ACHADO: ON CONFLICT DO NOTHING com a loja JÁ ATIVA (no portão): a porta a adormece — a porta não distingue 'nasceu agora' de 'já estava no ar'",
      async () => {
        const L = loja("noportao");
        await inserir(c, L);
        assert.equal(await estadoVisto(c, L), "ativa");
        await c.query("BEGIN");
        await inserir(c, L, SQL_INSERT_SEM_DUPLICAR); // não insere nada (já existe)
        await adormecer(c, L); // passa: de = ativa confere
        await c.query("COMMIT");
        assert.equal(
          await estadoVisto(c, L),
          "adormecida",
          "o SQL impresso pela sessão (tarefa 2) precisa recusar este caso: INSERT SEM ON CONFLICT, ou conferir que a linha não existia",
        );
      },
    );

    // (g) concorrência
    await prova(
      "(g1) duas conexões, mesmo id, INSERT sem ON CONFLICT: a segunda ESPERA a chave e, com o COMMIT da primeira, é recusada; um rastro só",
      async () => {
        const L = loja("corrida1");
        await c.query("BEGIN");
        await inserir(c, L);
        await adormecer(c, L);
        await c2.query("BEGIN");
        const segunda = inserir(c2, L).then(
          () => null,
          (e) => e,
        );
        await esperarTrava(obs);
        await c.query("COMMIT");
        const erro = await segunda;
        assert.equal(erro?.code, "23505");
        await c2.query("ROLLBACK");
        assert.equal(await estadoVisto(obs, L), "adormecida");
        assert.equal((await historicoDe(obs, L)).length, 1);
      },
    );

    await prova(
      "(g2) duas conexões, mesmo id, ON CONFLICT DO NOTHING: a segunda não insere e a porta dela recusa; um rastro só",
      async () => {
        const L = loja("corrida2");
        await c.query("BEGIN");
        await inserir(c, L);
        await adormecer(c, L);
        await c2.query("BEGIN");
        const segunda = inserir(c2, L, SQL_INSERT_SEM_DUPLICAR).then(
          () => null,
          (e) => e,
        );
        await esperarTrava(obs);
        await c.query("COMMIT");
        assert.equal(
          await segunda,
          null,
          "DO NOTHING espera e depois não faz nada",
        );
        await assert.rejects(
          adormecer(c2, L, SHA_OUTRO),
          /FROTA_ESTADO_DIVERGENTE/,
        );
        await c2.query("ROLLBACK");
        assert.equal(await estadoVisto(obs, L), "adormecida");
        assert.equal((await historicoDe(obs, L)).length, 1);
      },
    );

    // (h) mutantes
    const mutante = async (nome, modo, fragmento) => {
      const L = loja(`mut${mortos + 1}`);
      const e = await entrarEmPreparo(c, obs, L, modo).then(
        () => null,
        (erro) => erro,
      );
      assert.ok(e, `mutante "${nome}" SOBREVIVEU: a prova não o derrubou`);
      assert.match(
        e.message,
        fragmento,
        `mutante "${nome}" morreu pelo motivo errado: ${e.message}`,
      );
      mortos++;
      console.log(`ok - mutante morto: ${nome}`);
    };
    await mutante(
      "esquecer a porta (a loja fica ativa)",
      "esquece-a-porta",
      /observador viu a loja ativa/,
    );
    await mutante(
      "INSERT já adormecida (sem a dança)",
      "insert-ja-adormecida",
      /FROTA_ESTADO_SO_PELA_PORTA/,
    );
    await mutante(
      "porta só depois do COMMIT do INSERT (janela visível)",
      "porta-depois-do-commit",
      /observador viu a loja ativa \(depois do COMMIT do INSERT\)/,
    );

    console.log(
      `\na-loja-nova-nasce-em-preparo-viva: ${provas} provas ok; ${mortos} mutantes mortos`,
    );
    anexarAoSummary(
      "Loja nova nasce em preparo (PG17)",
      `${provas} provas, ${mortos} mutantes mortos.`,
    );
  } finally {
    await c.end().catch(() => {});
    await c2.end().catch(() => {});
    await obs.end().catch(() => {});
  }
}

/** Espera (até 5 s) haver uma sessão presa numa trava de transação: a prova de que a segunda conexão está ESPERANDO, não terminou. */
async function esperarTrava(obs) {
  for (let i = 0; i < 50; i++) {
    const r = await obs.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    );
    if (r.rows[0].n > 0) return;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  assert.fail("a segunda conexão não ficou esperando a chave");
}

main().catch((e) => falhar("LOJA_NOVA_EM_PREPARO", e.stack || e.message));
