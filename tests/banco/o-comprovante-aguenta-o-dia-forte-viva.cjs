"use strict";

/**
 * O comprovante por e-mail aguenta o dia forte (20261700000000), provado num Postgres de verdade, só no clone do CI.
 *
 * O DEFEITO: o teto de comprovantes de pedido NÃO pago era 40 por loja a cada 24 h; o 41º ficava sem e-mail e a lojista não sabia. A migration
 * sobe o teto para 150 (o limite do Gmail da loja é 500 por dia, somando todo uso da conta) e põe o número num lugar só.
 *
 * O QUE ESTA PROVA MEDE (nenhuma edge function, nenhum e-mail e nenhum endpoint é tocado):
 *   DEFEITO      com o corpo da 20261672000000 (rollback-manual desta, dentro da transação), o 41º comprovante é recusado nas duas portas;
 *   CONSERTO     o 41º passa, o 150º passa, o 151º é recusado, nas DUAS portas, com o contador certo (recusar não gasta vaga, passar gasta uma);
 *   PAGO         o pedido pago continua furando o teto na porta comum (conta, nunca é recusado) e a visitante continua sem essa passagem;
 *   DESTINATÁRIO o teto de 10 por e-mail não mudou, e a pergunta "o teto da loja foi o motivo?" diz NÃO nesse caso;
 *   PERGUNTA     o_teto_do_comprovante_da_loja_foi_atingido() concorda com a reserva: tabela de bordas da janela de 24 h e 300 cenários aleatórios
 *                contra uma conta independente em JavaScript e contra o próprio reservar_vaga_de_email;
 *   UM LUGAR SÓ  nenhuma função de public tem o teto da loja escrito como número fora de teto_diario_do_comprovante_na_loja();
 *   PERMISSÃO    só o service_role executa as duas funções novas; search_path e tabela temporária hostis não desviam;
 *   MIGRATION    pré-voo recusa corpo desconhecido, ACL aberta e função nova com outro corpo (sem escrever nada); reaplicar 2x deixa o mesmo estado;
 *                rollback byte a byte (2x) devolve o defeito e tira as duas funções; dado antigo (contadores, pedido já recusado) intacto;
 *                conferência sabotada derruba tudo; fichas 251a/251b com sabotagens; 9 mutantes;
 *   CORRIDA      duas conexões reais disputam a última vaga: uma passa, a outra é recusada.
 *
 * USO: só pelo rodar-isolado.cjs (clone próprio do banco efêmero já migrado).
 */
/* eslint-disable security/detect-non-literal-fs-filename -- Caminhos de arquivos versionados; nao vem da rede. */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const { lerDatabaseUrlEfemera, falhar } = require("./efemero.cjs");
const {
  ROL_FECHADO_POR_CONSULTA,
} = require("../../scripts/publicacao/conferir-banco.cjs");
const {
  O_COMPROVANTE_AGUENTA_O_DIA_FORTE,
  desfazerOComprovanteAguentaODiaForteNaTransacao,
} = require("./o-comprovante-aguenta-o-dia-forte-posterior.cjs");

const RAIZ = path.resolve(__dirname, "../..");
const MIGRACAO = O_COMPROVANTE_AGUENTA_O_DIA_FORTE.nome;
const A = "251a-conferir-o-comprovante-aguenta-o-dia-forte-aplicado";
const B = "251b-antes-o-comprovante-aguenta-o-dia-forte-base-vigente";
const ler = (arquivo) => fs.readFileSync(path.join(RAIZ, arquivo), "utf8");
const SQL_MIGRACAO = ler(`supabase/migrations/${MIGRACAO}`);
const SQL_ROLLBACK = ler(`supabase/migrations/rollback-manual-${MIGRACAO}`);
const sqlDe = (consulta) => ler(`scripts/publicacao/consultas/${consulta}.sql`);

// A ESPECIFICACAO (escrita aqui de proposito, nao lida do banco): o que a migration promete.
const TETO_DA_LOJA = 150;
const TETO_ANTIGO = 40;
const TETO_DO_DESTINATARIO = 10;
const PORTAS = [
  "reivindicar_email_de_confirmacao",
  "reivindicar_comprovante_da_visitante",
];
const CHAVE_LOJA = "comprovante:loja";
const SIG_CONFIRMACAO = "public.reivindicar_email_de_confirmacao(uuid)";
const SIG_VISITANTE = "public.reivindicar_comprovante_da_visitante(uuid)";
const SIG_TETO = "public.teto_diario_do_comprovante_na_loja()";
const SIG_ATINGIDO = "public.o_teto_do_comprovante_da_loja_foi_atingido()";

let C;
const PROVAS = [];
const prova = (nome, corpo) => PROVAS.push({ nome, corpo });

async function emTransacao(fn) {
  await C.query("BEGIN");
  try {
    return await fn();
  } finally {
    await C.query("ROLLBACK");
  }
}

/** Tenta `fn` num SAVEPOINT; devolve {erro} (e volta o savepoint) ou {ok}. */
async function tentar(fn) {
  await C.query("SAVEPOINT tentativa");
  try {
    const ok = await fn();
    await C.query("RELEASE SAVEPOINT tentativa");
    return { ok };
  } catch (e) {
    await C.query("ROLLBACK TO SAVEPOINT tentativa");
    await C.query("RESET ROLE");
    return { erro: e };
  }
}

async function comoServico(sql, params = [], conexao = C) {
  await conexao.query("SET LOCAL ROLE service_role");
  try {
    return (await conexao.query(sql, params)).rows[0];
  } finally {
    await conexao.query("RESET ROLE");
  }
}

let seq = 0;
async function pedido({ pago = false, email, conexao = C } = {}) {
  seq += 1;
  const id = randomUUID();
  const dono = email || `cliente-${seq}-${id.slice(0, 8)}@example.invalid`;
  await conexao.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_phone, customer_data,
        total, subtotal, payment_status, payment_method, canal)
     VALUES ($1, NULL, 'Cliente Sintetico', '34900001700', jsonb_build_object('email', $2::text),
             50, 50, $3, 'cash', 'online')`,
    [id, dono, pago ? "pago" : "aguardando"],
  );
  return { id, email: dono };
}

const reservar = async (porta, id, conexao = C) =>
  (await comoServico(`SELECT public.${porta}($1::uuid) AS r`, [id], conexao)).r;

/** Vagas ja gastas numa chave (o que o dia ja consumiu), em duas horas da janela. */
async function gasto(chave, n, horasAtras = [3, 1]) {
  if (n <= 0) return;
  const primeira = Math.floor(n / 2);
  const partes = n > 1 ? [primeira, n - primeira] : [n];
  for (const [i, parte] of partes.entries()) {
    await C.query(
      `INSERT INTO public.email_da_loja_contadores (chave, hora, n)
       VALUES ($1, date_trunc('hour', now()) - ($2::int * interval '1 hour'), $3)`,
      [chave, horasAtras[i % horasAtras.length], parte],
    );
  }
}
const somaDe = async (chave) =>
  Number(
    (
      await C.query(
        "SELECT coalesce(sum(n), 0) AS n FROM public.email_da_loja_contadores WHERE chave = $1",
        [chave],
      )
    ).rows[0].n,
  );
const marcado = async (id) =>
  (
    await C.query(
      "SELECT confirmation_email_sent_at IS NOT NULL AS m FROM public.marketplace_orders WHERE id = $1",
      [id],
    )
  ).rows[0].m;
const chaveDoDestinatario = async (email) =>
  (await C.query("SELECT public.chave_do_destinatario($1) AS h", [email]))
    .rows[0].h;
const atingido = async () =>
  (await comoServico(`SELECT ${SIG_ATINGIDO} AS r`)).r;
const hashVivo = async (assinatura) =>
  (
    await C.query(
      "SELECT md5(replace(prosrc, chr(13), '')) AS h FROM pg_proc WHERE oid = to_regprocedure($1)",
      [assinatura],
    )
  ).rows[0]?.h ?? null;

/** Um retrato dos quatro objetos: atributos, ACL, comentario e corpo (menos o OID, que o CREATE OR REPLACE mantem). */
async function retrato() {
  const { rows } = await C.query(
    `SELECT a AS sig, coalesce(md5(replace(p.prosrc, chr(13), '')), 'AUSENTE') AS corpo,
            coalesce(md5((to_jsonb(p) - 'prosrc' - 'oid')::text), 'AUSENTE') AS atributos,
            coalesce(md5(obj_description(p.oid, 'pg_proc')), 'SEM COMENTARIO') AS comentario
       FROM unnest($1::text[]) AS a
       LEFT JOIN pg_proc p ON p.oid = to_regprocedure(a)
      ORDER BY a`,
    [[SIG_CONFIRMACAO, SIG_VISITANTE, SIG_TETO, SIG_ATINGIDO]],
  );
  return rows
    .map(
      (x) =>
        `${x.sig} corpo=${x.corpo} atributos=${x.atributos} comentario=${x.comentario}`,
    )
    .join("\n");
}
/** O dado que a migration NAO pode tocar: todos os contadores e os pedidos de teste. */
async function retratoDosDados() {
  const { rows } = await C.query(
    `SELECT (SELECT coalesce(md5(string_agg(c::text, '|' ORDER BY c.chave, c.hora)), '') FROM public.email_da_loja_contadores c) AS contadores,
            (SELECT coalesce(md5(string_agg(o::text, '|' ORDER BY o.id)), '') FROM public.marketplace_orders o) AS pedidos`,
  );
  return JSON.stringify(rows[0]);
}

/** O mesmo SQL da migration sem os dois blocos de conferencia (para os mutantes: a conferencia reprovaria o sabotado antes de a prova medir). */
function semConferencias(sql) {
  return sql
    .replace(
      /DO \$preflight_20261700000000\$[\s\S]*?END \$preflight_20261700000000\$;/,
      "",
    )
    .replace(
      /DO \$posvoo_20261700000000\$[\s\S]*?END \$posvoo_20261700000000\$;/,
      "",
    );
}

// ── O que o conserto promete (o miolo que os mutantes tentam derrubar) ──────────────────────────────────────────

async function provarAFronteira(porta, n, pago = false) {
  await C.query("DELETE FROM public.email_da_loja_contadores");
  await gasto(CHAVE_LOJA, n);
  const p = await pedido({ pago });
  const aceito = await reservar(porta, p.id);
  const ctx = `${porta} com ${n} ja gastos${pago ? " (pedido pago)" : ""}`;
  const devia = pago && porta === PORTAS[0] ? true : n < TETO_DA_LOJA;
  assert.equal(aceito, devia, `${ctx}: aceito`);
  assert.equal(await marcado(p.id), devia, `${ctx}: marca do pedido`);
  assert.equal(
    await somaDe(CHAVE_LOJA),
    n + (devia ? 1 : 0),
    `${ctx}: o contador da loja (recusar nao gasta vaga, passar gasta uma)`,
  );
  assert.equal(
    await somaDe(`comprovante_dest:${await chaveDoDestinatario(p.email)}`),
    devia ? 1 : 0,
    `${ctx}: o contador do destinatario desfeito na recusa`,
  );
}

async function provarAsFronteiras() {
  for (const porta of PORTAS)
    for (const n of [0, 1, 39, 40, 41, 100, 149, 150, 151, 300])
      await provarAFronteira(porta, n);
}

async function provarOPago() {
  // Porta comum: o pago fura o teto (conta, nunca e recusado) mesmo com a loja cheia e com o destinatario no teto.
  for (const n of [149, 150, 500]) await provarAFronteira(PORTAS[0], n, true);
  await C.query("DELETE FROM public.email_da_loja_contadores");
  const p = await pedido({ pago: true });
  await gasto(`comprovante_dest:${await chaveDoDestinatario(p.email)}`, 50);
  await gasto(CHAVE_LOJA, 500);
  assert.equal(
    await reservar(PORTAS[0], p.id),
    true,
    "pago passa com destinatario e loja estourados",
  );
  assert.equal(await somaDe(CHAVE_LOJA), 501, "e o pago conta");
  // Porta da visitante: NAO tem a passagem do pago (o e-mail deixado depois da compra nunca fura o teto).
  for (const n of [149, 150]) await provarAFronteira(PORTAS[1], n, true);
}

async function provarODestinatarioEAPergunta() {
  await C.query("DELETE FROM public.email_da_loja_contadores");
  const email = `mesma-cliente-${randomUUID().slice(0, 8)}@example.invalid`;
  for (let i = 1; i <= TETO_DO_DESTINATARIO; i += 1) {
    const p = await pedido({ email });
    assert.equal(
      await reservar(PORTAS[0], p.id),
      true,
      `comprovante ${i} da mesma cliente`,
    );
  }
  const onze = await pedido({ email });
  assert.equal(
    await reservar(PORTAS[0], onze.id),
    false,
    "o 11o da mesma cliente e recusado (teto de 10 nao mudou)",
  );
  assert.equal(
    await somaDe(CHAVE_LOJA),
    TETO_DO_DESTINATARIO,
    "a recusa do destinatario nao gasta vaga da loja",
  );
  assert.equal(
    await atingido(),
    false,
    "o teto da LOJA nao foi o motivo desta recusa",
  );
  const outro = await pedido({
    email: `outra-${randomUUID().slice(0, 8)}@example.invalid`,
  });
  assert.equal(
    await reservar(PORTAS[1], outro.id),
    true,
    "outra cliente passa (a loja esta longe do teto)",
  );
}

async function provarAPerguntaEmTabela() {
  const casos = [
    ["sem nenhuma linha", [], false],
    ["149 num balde de 5 h atras", [["comprovante:loja", 5, 149]], false],
    ["150 num balde de 5 h atras", [["comprovante:loja", 5, 150]], true],
    ["151 num balde de 5 h atras", [["comprovante:loja", 5, 151]], true],
    ["149 no balde da hora de agora", [["comprovante:loja", 0, 149]], false],
    ["150 no balde da hora de agora", [["comprovante:loja", 0, 150]], true],
    [
      "75 + 75 (1 h e 23 h atras: o balde de 23 h ainda esta na janela)",
      [
        ["comprovante:loja", 1, 75],
        ["comprovante:loja", 23, 75],
      ],
      true,
    ],
    [
      "75 + 75 (1 h e 24 h atras: o balde de 24 h ja saiu)",
      [
        ["comprovante:loja", 1, 75],
        ["comprovante:loja", 24, 75],
      ],
      false,
    ],
    ["150 num balde de 24 h atras", [["comprovante:loja", 24, 150]], false],
    ["500 num balde de 25 h atras", [["comprovante:loja", 25, 500]], false],
    [
      "o contador do codigo nao conta",
      [
        ["codigo:loja", 0, 500],
        ["comprovante:loja", 0, 10],
      ],
      false,
    ],
    [
      "o contador do destinatario nao conta",
      [["comprovante_dest:abc", 0, 500]],
      false,
    ],
    [
      "100 + 50 em horas diferentes",
      [
        ["comprovante:loja", 2, 100],
        ["comprovante:loja", 0, 50],
      ],
      true,
    ],
  ];
  for (const [nome, linhas, esperado] of casos) {
    await C.query("DELETE FROM public.email_da_loja_contadores");
    for (const [chave, horasAtras, n] of linhas)
      await C.query(
        `INSERT INTO public.email_da_loja_contadores (chave, hora, n)
         VALUES ($1, date_trunc('hour', now()) - ($2::int * interval '1 hour'), $3)`,
        [chave, horasAtras, n],
      );
    assert.equal(await atingido(), esperado, `pergunta: ${nome}`);
  }
}

// ── As provas ───────────────────────────────────────────────────────────────────────────────────────────────

prova(
  "CONSERTO: o 41o passa, o 150o passa e o 151o e recusado, nas duas portas, com o contador certo",
  () => emTransacao(provarAsFronteiras),
);

prova(
  "DEFEITO (controle): com o corpo da 20261672000000 no ar, o 41o comprovante e recusado nas duas portas",
  () =>
    emTransacao(async () => {
      const desfez = await desfazerOComprovanteAguentaODiaForteNaTransacao(C);
      assert.equal(
        desfez,
        true,
        "a migration esta no ar (o controle precisa desfazer algo)",
      );
      assert.equal(
        await hashVivo(SIG_CONFIRMACAO),
        "24763229a7c050b33f8728ab96a56132",
      );
      assert.equal(
        await hashVivo(SIG_VISITANTE),
        "4a5dce466475568c912d11a9a1af39a8",
      );
      assert.equal(
        await hashVivo(SIG_TETO),
        null,
        "a funcao do teto nao existe no corpo antigo",
      );
      for (const porta of PORTAS) {
        await C.query("DELETE FROM public.email_da_loja_contadores");
        await gasto(CHAVE_LOJA, TETO_ANTIGO);
        const p = await pedido();
        assert.equal(
          await reservar(porta, p.id),
          false,
          `${porta}: o 41o do dia e recusado com o teto de 40`,
        );
        assert.equal(await marcado(p.id), false, `${porta}: e fica sem marca`);
        await C.query("DELETE FROM public.email_da_loja_contadores");
        await gasto(CHAVE_LOJA, TETO_ANTIGO - 1);
        const quarenta = await pedido();
        assert.equal(
          await reservar(porta, quarenta.id),
          true,
          `${porta}: o 40o ainda passava`,
        );
      }
    }),
);

prova(
  "PAGO: o pedido pago fura o teto na porta comum e a visitante nao tem a passagem",
  () => emTransacao(provarOPago),
);

prova(
  "DESTINATARIO: o teto de 10 por e-mail nao mudou e a pergunta do teto da loja diz NAO nesse caso",
  () => emTransacao(provarODestinatarioEAPergunta),
);

prova(
  "PERGUNTA: o_teto_do_comprovante_da_loja_foi_atingido nas bordas da janela de 24 h",
  () => emTransacao(provarAPerguntaEmTabela),
);

prova(
  "PERGUNTA: 300 cenarios aleatorios, a pergunta concorda com a conta em JavaScript e com a propria reserva",
  () =>
    emTransacao(async () => {
      let estado = 0x1700;
      const aleatorio = () => {
        estado = (estado + 0x6d2b79f5) | 0;
        let t = Math.imul(estado ^ (estado >>> 15), 1 | estado);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const inteiro = (a, b) => a + Math.floor(aleatorio() * (b - a + 1));
      let atingidos = 0;
      for (let i = 0; i < 300; i += 1) {
        await C.query("SAVEPOINT cenario");
        await C.query("DELETE FROM public.email_da_loja_contadores");
        const horas = new Set();
        const alvo = inteiro(110, 190);
        let dentro = 0;
        let restante = alvo;
        const baldes = inteiro(1, 6);
        for (let b = 0; b < baldes; b += 1) {
          let k;
          do k = inteiro(0, 23);
          while (horas.has(k));
          horas.add(k);
          const n =
            b === baldes - 1
              ? Math.max(restante, 0)
              : inteiro(0, Math.min(restante, 80));
          restante -= n;
          dentro += n;
          await C.query(
            `INSERT INTO public.email_da_loja_contadores (chave, hora, n)
           VALUES ($1, date_trunc('hour', now()) - ($2::int * interval '1 hour'), $3)`,
            [CHAVE_LOJA, k, n],
          );
        }
        // Ruido que NAO pode contar: balde fora da janela (24 a 30 h), outro contador.
        for (const [chave, k, n] of [
          [CHAVE_LOJA, inteiro(24, 30), inteiro(0, 300)],
          ["codigo:loja", inteiro(0, 23), inteiro(0, 300)],
        ])
          await C.query(
            `INSERT INTO public.email_da_loja_contadores (chave, hora, n)
           VALUES ($1, date_trunc('hour', now()) - ($2::int * interval '1 hour'), $3)`,
            [chave, k, n],
          );
        const oraculo = dentro >= TETO_DA_LOJA;
        const resposta = await atingido();
        assert.equal(
          resposta,
          oraculo,
          `cenario ${i}: ${dentro} dentro da janela`,
        );
        const reserva = await comoServico(
          "SELECT public.reservar_vaga_de_email($1, public.teto_diario_do_comprovante_na_loja()) AS r",
          [CHAVE_LOJA],
        );
        assert.equal(
          reserva.r,
          !oraculo,
          `cenario ${i}: a pergunta e a reserva discordam (${dentro})`,
        );
        if (oraculo) atingidos += 1;
        await C.query("ROLLBACK TO SAVEPOINT cenario");
      }
      assert.ok(
        atingidos > 40 && atingidos < 260,
        `os cenarios cobrem os dois lados (${atingidos} de 300 atingidos)`,
      );
    }),
);

prova(
  "UM LUGAR SO: o teto da loja nao esta escrito como numero em nenhuma outra funcao; as duas reservas leem a funcao do teto",
  () =>
    emTransacao(async () => {
      const { rows } = await C.query(
        `SELECT p.proname, p.prosrc FROM pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
          AND p.prosrc ~* 'v_teto_do_comprovante_na_loja\\s+CONSTANT\\s+integer\\s*:=\\s*[0-9]'`,
      );
      assert.deepEqual(
        rows.map((x) => x.proname),
        ["teto_diario_do_comprovante_na_loja"],
        "o numero do teto da loja mora numa funcao so",
      );
      for (const sig of [SIG_CONFIRMACAO, SIG_VISITANTE]) {
        const { rows: corpo } = await C.query(
          "SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure($1)",
          [sig],
        );
        assert.match(
          corpo[0].prosrc,
          /v_teto_do_comprovante_na_loja CONSTANT integer := public\.teto_diario_do_comprovante_na_loja\(\);/,
          `${sig} le o teto da funcao`,
        );
      }
      assert.equal(
        (await comoServico(`SELECT ${SIG_TETO} AS r`)).r,
        TETO_DA_LOJA,
        "a funcao devolve 150",
      );
    }),
);

prova(
  "PERMISSAO: so o service_role executa as duas funcoes novas; search_path e tabela temporaria hostis nao desviam",
  () =>
    emTransacao(async () => {
      for (const sig of [SIG_TETO, SIG_ATINGIDO]) {
        for (const papel of ["anon", "authenticated"]) {
          const r = await tentar(async () => {
            await C.query(`SET LOCAL ROLE ${papel}`);
            await C.query(`SELECT ${sig}`);
          });
          assert.equal(r.erro?.code, "42501", `${papel} nao executa ${sig}`);
        }
        const { rows } = await C.query(
          `SELECT has_function_privilege('service_role', $1, 'EXECUTE') AS sv,
                has_function_privilege('anon', $1, 'EXECUTE') AS an,
                has_function_privilege('authenticated', $1, 'EXECUTE') AS au,
                EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                         WHERE p.oid = to_regprocedure($1) AND x.grantee = 0 AND x.privilege_type = 'EXECUTE') AS publico`,
          [sig],
        );
        assert.deepEqual(
          rows[0],
          { sv: true, an: false, au: false, publico: false },
          `ACL de ${sig}`,
        );
      }
      // Tabela temporaria com o MESMO nome (e 9999 vagas) na frente do search_path: a funcao cita public.email_da_loja_contadores.
      await C.query("DELETE FROM public.email_da_loja_contadores");
      await C.query(
        "CREATE TEMP TABLE email_da_loja_contadores (chave text, hora timestamptz, n integer) ON COMMIT DROP",
      );
      await C.query(
        "INSERT INTO pg_temp.email_da_loja_contadores VALUES ('comprovante:loja', date_trunc('hour', now()), 9999)",
      );
      await C.query("SET LOCAL search_path = pg_temp, public");
      assert.equal(
        await atingido(),
        false,
        "a tabela temporaria hostil nao desvia a pergunta",
      );
      const p = await pedido();
      assert.equal(await reservar(PORTAS[0], p.id), true, "nem a reserva");
      await C.query("RESET search_path");
    }),
);

prova(
  "MIGRATION: sem BEGIN/COMMIT de nivel superior, e o detector de BEGIN; pega um sabotado",
  async () => {
    const topo = /^\s*(BEGIN|COMMIT)\s*;/im;
    assert.equal(
      topo.test(SQL_MIGRACAO),
      false,
      "a migration nao abre transacao",
    );
    assert.equal(
      topo.test(SQL_ROLLBACK),
      false,
      "o rollback nao abre transacao",
    );
    assert.equal(
      topo.test(`BEGIN;\n${SQL_MIGRACAO}`),
      true,
      "controle: o detector pega o BEGIN;",
    );
  },
);

prova(
  "MIGRATION: o pre-voo recusa corpo desconhecido, ACL aberta e funcao nova com outro corpo, sem escrever nada",
  () =>
    emTransacao(async () => {
      const antes = await retrato();
      const recusas = [
        [
          "corpo desconhecido de uma reserva",
          `CREATE OR REPLACE FUNCTION public.reivindicar_email_de_confirmacao(p_order_id uuid) RETURNS boolean
           LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN false; END; $$`,
          /B1_BASELINE_DIVERGENT: public\.reivindicar_email_de_confirmacao\(uuid\) tem corpo inesperado/,
        ],
        [
          "ACL aberta",
          `GRANT EXECUTE ON FUNCTION ${SIG_VISITANTE} TO anon`,
          /B1_BASELINE_DIVERGENT: public\.reivindicar_comprovante_da_visitante\(uuid\) tem assinatura, atributos ou EXECUTE inesperado/,
        ],
        [
          "funcao nova ja existente com outro corpo",
          `CREATE OR REPLACE FUNCTION public.teto_diario_do_comprovante_na_loja() RETURNS integer
           LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$ BEGIN RETURN 999; END; $$`,
          /B1_BASELINE_DIVERGENT: public\.teto_diario_do_comprovante_na_loja\(\) ja existe com outro corpo/,
        ],
        [
          "reservar_vaga_de_email diferente",
          `CREATE OR REPLACE FUNCTION public.reservar_vaga_de_email(p_chave text, p_teto integer) RETURNS boolean
           LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN true; END; $$`,
          /B1_BASELINE_DIVERGENT: public\.reservar_vaga_de_email\(text,integer\) tem corpo inesperado/,
        ],
      ];
      for (const [nome, sabotagem, esperado] of recusas) {
        await C.query("SAVEPOINT recusa");
        await C.query(sabotagem);
        const sabotado = await retrato();
        const r = await tentar(() => C.query(SQL_MIGRACAO));
        assert.ok(r.erro, `${nome}: o pre-voo tinha de recusar`);
        assert.match(r.erro.message, esperado, nome);
        assert.equal(
          await retrato(),
          sabotado,
          `${nome}: a recusa nao escreveu nada`,
        );
        await C.query("ROLLBACK TO SAVEPOINT recusa");
        assert.equal(await retrato(), antes, `${nome}: voltou ao que era`);
      }
    }),
);

prova(
  "MIGRATION: reaplicar duas vezes deixa o mesmo estado (corpo, atributos, ACL, comentario) e nenhum dado muda",
  () =>
    emTransacao(async () => {
      const p = await pedido();
      await gasto(CHAVE_LOJA, 77);
      const retratoAntes = await retrato();
      const dadosAntes = await retratoDosDados();
      for (const rodada of [1, 2]) {
        await C.query(SQL_MIGRACAO);
        assert.equal(
          await retrato(),
          retratoAntes,
          `reaplicar (${rodada}) deixa o mesmo retrato`,
        );
        assert.equal(
          await retratoDosDados(),
          dadosAntes,
          `reaplicar (${rodada}) nao toca dado`,
        );
      }
      assert.equal(await marcado(p.id), false);
    }),
);

prova(
  "MIGRATION: rollback byte a byte (2x) devolve o defeito e tira as duas funcoes; reaplicar devolve o conserto; o dado nao muda",
  () =>
    emTransacao(async () => {
      const velho = await pedido();
      await gasto(CHAVE_LOJA, TETO_ANTIGO);
      const dadosAntes = await retratoDosDados();
      const retratoNovo = await retrato();

      for (const rodada of [1, 2]) {
        await C.query(SQL_ROLLBACK);
        assert.equal(
          await hashVivo(SIG_CONFIRMACAO),
          "24763229a7c050b33f8728ab96a56132",
          `rollback ${rodada}: reserva comum`,
        );
        assert.equal(
          await hashVivo(SIG_VISITANTE),
          "4a5dce466475568c912d11a9a1af39a8",
          `rollback ${rodada}: reserva da visitante`,
        );
        assert.equal(
          await hashVivo(SIG_TETO),
          null,
          `rollback ${rodada}: a funcao do teto saiu`,
        );
        assert.equal(
          await hashVivo(SIG_ATINGIDO),
          null,
          `rollback ${rodada}: a pergunta saiu`,
        );
        assert.equal(
          await retratoDosDados(),
          dadosAntes,
          `rollback ${rodada}: nenhum dado mudou`,
        );
      }
      // O defeito esta de volta: com 40 gastos, o 41o e recusado. Esse pedido fica "recusado ANTES do apply".
      assert.equal(
        await reservar(PORTAS[0], velho.id),
        false,
        "o defeito voltou (41o recusado)",
      );
      assert.equal(await marcado(velho.id), false);
      const dadosDoDefeito = await retratoDosDados();

      // Aplicar: nenhuma linha reescrita; o pedido recusado antes continua sem marca e agora passa.
      await C.query(SQL_MIGRACAO);
      assert.equal(
        await retratoDosDados(),
        dadosDoDefeito,
        "aplicar nao reescreve dado",
      );
      assert.equal(
        await marcado(velho.id),
        false,
        "o pedido recusado antes do apply segue sem marca",
      );
      assert.equal(
        await reservar(PORTAS[0], velho.id),
        true,
        "e passa a ser aceito (a lojista reenvia ou a visitante tenta de novo)",
      );
      assert.equal(
        await somaDe(CHAVE_LOJA),
        TETO_ANTIGO + 1,
        "o que ja tinha sido gasto continua contando, agora contra 150",
      );
      assert.equal(
        await retrato(),
        retratoNovo,
        "o retrato depois de aplicar e o da arvore",
      );
    }),
);

prova(
  "MIGRATION: a conferencia final sabotada derruba tudo (nada fica gravado)",
  () =>
    emTransacao(async () => {
      const antes = await retrato();
      const sabotada = SQL_MIGRACAO.replace(
        "IF public.teto_diario_do_comprovante_na_loja() IS DISTINCT FROM 150 THEN",
        "IF public.teto_diario_do_comprovante_na_loja() IS DISTINCT FROM 151 THEN",
      );
      assert.notEqual(sabotada, SQL_MIGRACAO, "a sabotagem aplicou");
      // Desfaz antes, para o estado de partida ser o "antes" de uma loja de verdade.
      await C.query(SQL_ROLLBACK);
      const base = await retrato();
      const r = await tentar(() => C.query(sabotada));
      assert.ok(r.erro, "a conferencia final reprovou");
      assert.match(
        r.erro.message,
        /B2_POSTFLIGHT_FAILED: o teto do comprovante nao e 150/,
      );
      assert.equal(
        await retrato(),
        base,
        "o savepoint desfez o que a migration escreveu antes de a conferencia reprovar",
      );
      assert.notEqual(base, antes);
    }),
);

prova(
  "FICHAS: 251a positiva com a migration, 251b positiva depois do rollback, cada sabotagem derruba exatamente a linha dela",
  () =>
    emTransacao(async () => {
      const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA));
      const ler2 = async (consulta) => {
        const { rows } = await C.query(sqlDe(consulta));
        assert.deepEqual(
          rows.map((x) => x.item).sort(),
          [...rol.get(consulta)].sort(),
          `${consulta}: rol fechado`,
        );
        return rows;
      };
      const reprovadas = async (consulta) =>
        (await ler2(consulta)).filter((x) => x.ok !== true).map((x) => x.item);

      assert.deepEqual(
        await reprovadas(A),
        [],
        "251a positiva com a migration no ar",
      );
      assert.equal(
        (await reprovadas(B)).length,
        6,
        "251b com a migration no ar: 2 corpos e as 4 linhas das funcoes novas reprovam",
      );

      const [
        ,
        corpoConfirmacao,
        corpoVisitante,
        atribReservas,
        corpoTeto,
        atribTeto,
        corpoAtingido,
        atribAtingido,
        apoio,
      ] = rol.get(A);
      const sabotagens = [
        [
          "corpo do teto",
          `CREATE OR REPLACE FUNCTION public.teto_diario_do_comprovante_na_loja() RETURNS integer LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $$ BEGIN RETURN 151; END; $$`,
          [corpoTeto],
        ],
        [
          "ACL do teto aberta",
          `GRANT EXECUTE ON FUNCTION ${SIG_TETO} TO anon`,
          [atribTeto],
        ],
        [
          "pergunta volatil",
          `ALTER FUNCTION ${SIG_ATINGIDO} VOLATILE`,
          [atribAtingido],
        ],
        [
          "pergunta apagada",
          `DROP FUNCTION ${SIG_ATINGIDO}`,
          [corpoAtingido, atribAtingido],
        ],
        [
          "reserva comum aberta ao authenticated",
          `GRANT EXECUTE ON FUNCTION ${SIG_CONFIRMACAO} TO authenticated`,
          [atribReservas],
        ],
        [
          "reservar_vaga_de_email trocada",
          `CREATE OR REPLACE FUNCTION public.reservar_vaga_de_email(p_chave text, p_teto integer) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN true; END; $$`,
          [apoio],
        ],
        [
          "reserva da visitante com outro corpo",
          `CREATE OR REPLACE FUNCTION public.reivindicar_comprovante_da_visitante(p_order_id uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN false; END; $$`,
          [corpoVisitante],
        ],
        [
          "reserva comum com outro corpo",
          `CREATE OR REPLACE FUNCTION public.reivindicar_email_de_confirmacao(p_order_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$ BEGIN RETURN false; END; $$`,
          [corpoConfirmacao],
        ],
      ];
      for (const [nome, sql, esperadas] of sabotagens) {
        await C.query("SAVEPOINT ficha");
        await C.query(sql);
        assert.deepEqual(
          (await reprovadas(A)).sort(),
          [...esperadas].sort(),
          `sabotagem "${nome}"`,
        );
        await C.query("ROLLBACK TO SAVEPOINT ficha");
      }

      await C.query(SQL_ROLLBACK);
      assert.deepEqual(
        await reprovadas(B),
        [],
        "251b positiva depois do rollback (a base vigente)",
      );
      assert.equal(
        (await reprovadas(A)).length,
        6,
        "251a depois do rollback: reprova o que a migration cria",
      );
      await C.query(SQL_MIGRACAO);
      assert.deepEqual(
        await reprovadas(A),
        [],
        "251a positiva outra vez depois de reaplicar",
      );
    }),
);

prova(
  "FICHAS ANTIGAS: 21a, 212a e 225a seguem positivas com o corpo novo",
  () =>
    emTransacao(async () => {
      for (const consulta of [
        "21a-conferir-teto-de-email-aplicado",
        "212a-conferir-a-visitante-deixa-o-email-aplicado",
        "225a-conferir-o-comprovante-nao-gasta-a-cota-do-codigo-aplicado",
      ]) {
        const { rows } = await C.query(sqlDe(consulta));
        assert.ok(rows.length > 0, consulta);
        assert.deepEqual(
          rows.filter((x) => x.ok !== true),
          [],
          consulta,
        );
      }
    }),
);

// ── Mutantes: cada sabotagem do SQL da migration tem de ser pega por uma prova de COMPORTAMENTO ──────────────

async function provarOComportamento() {
  await provarAsFronteiras();
  await provarOPago();
  await provarODestinatarioEAPergunta();
  await provarAPerguntaEmTabela();
}

const MUTANTES = [
  [
    "o teto vale 40 outra vez",
    "v_teto_do_comprovante_na_loja CONSTANT integer := 150;",
    "v_teto_do_comprovante_na_loja CONSTANT integer := 40;",
  ],
  [
    "o teto vale 151",
    "v_teto_do_comprovante_na_loja CONSTANT integer := 150;",
    "v_teto_do_comprovante_na_loja CONSTANT integer := 151;",
  ],
  [
    "a porta da visitante com um 40 escrito (nao le a funcao)",
    "\n  v_teto_do_comprovante_na_loja CONSTANT integer := public.teto_diario_do_comprovante_na_loja();",
    "\n  v_teto_do_comprovante_na_loja CONSTANT integer := 40;",
  ],
  [
    "a porta comum com um 40 escrito (nao le a funcao)",
    "\n    v_teto_do_comprovante_na_loja CONSTANT integer := public.teto_diario_do_comprovante_na_loja();",
    "\n    v_teto_do_comprovante_na_loja CONSTANT integer := 40;",
  ],
  [
    "a porta comum perde a passagem do pedido pago",
    "CASE WHEN v_pago THEN NULL ELSE v_teto_do_comprovante_na_loja END",
    "v_teto_do_comprovante_na_loja",
  ],
  [
    "a pergunta usa > em vez de >=",
    "RETURN v_soma >= public.teto_diario_do_comprovante_na_loja();",
    "RETURN v_soma > public.teto_diario_do_comprovante_na_loja();",
  ],
  [
    "a pergunta responde sempre falso",
    "RETURN v_soma >= public.teto_diario_do_comprovante_na_loja();",
    "RETURN false;",
  ],
  [
    "a pergunta soma qualquer contador",
    "WHERE c.chave = 'comprovante:loja'\n       AND c.hora >",
    "WHERE c.hora >",
  ],
  [
    "a pergunta olha 48 h",
    "AND c.hora > v_hora - INTERVAL '24 hours';",
    "AND c.hora > v_hora - INTERVAL '48 hours';",
  ],
  [
    "a pergunta esquece o balde da hora de agora",
    "AND c.hora > v_hora - INTERVAL '24 hours';",
    "AND c.hora > v_hora - INTERVAL '24 hours' AND c.hora < v_hora;",
  ],
];

for (const [nome, de, para] of MUTANTES) {
  prova(`MUTANTE: ${nome}`, () =>
    emTransacao(async () => {
      const sabotado = semConferencias(SQL_MIGRACAO);
      const vezes = sabotado.split(de).length - 1;
      assert.ok(vezes >= 1, `o trecho a sabotar existe (${vezes}x)`);
      const mutante = sabotado.replace(de, para);
      assert.notEqual(mutante, sabotado, "a sabotagem aplicou");
      await C.query(mutante);
      const r = await tentar(provarOComportamento);
      assert.ok(
        r.erro,
        `o mutante "${nome}" SOBREVIVEU: a prova de comportamento nao o pegou`,
      );
      console.log(
        `  [mutante morto] ${nome} -> ${String(r.erro.message).split("\n")[0].slice(0, 110)}`,
      );
    }),
  );
}

prova(
  "CORRIDA: duas conexoes disputam a ultima vaga e so uma passa (uma por porta)",
  async () => {
    const C2 = new Client({ connectionString: lerDatabaseUrlEfemera() });
    await C2.connect();
    const ids = [];
    try {
      const agora = new Date();
      if (agora.getMinutes() === 59 && agora.getSeconds() >= 57)
        await new Promise((r) => setTimeout(r, 4000));
      await C.query("DELETE FROM public.email_da_loja_contadores");
      await C.query(
        "INSERT INTO public.email_da_loja_contadores (chave, hora, n) VALUES ($1, date_trunc('hour', now()), $2)",
        [CHAVE_LOJA, TETO_DA_LOJA - 1],
      );
      const a = await pedido();
      const b = await pedido();
      ids.push(a.id, b.id);
      const pidDaB = (await C2.query("SELECT pg_backend_pid() AS pid")).rows[0]
        .pid;

      await C.query("BEGIN");
      await C.query("SET LOCAL ROLE service_role");
      const ganhou = (
        await C.query(`SELECT public.${PORTAS[0]}($1::uuid) AS r`, [a.id])
      ).rows[0].r;
      assert.equal(ganhou, true, "a 150a vaga e da primeira conexao");
      // pg_stat_activity so mostra a espera de outra sessao a quem nao trocou de papel.
      await C.query("RESET ROLE");

      await C2.query("BEGIN");
      await C2.query("SET LOCAL ROLE service_role");
      const segunda = C2.query(`SELECT public.${PORTAS[1]}($1::uuid) AS r`, [
        b.id,
      ]);
      let esperando = false;
      for (let i = 0; i < 50 && !esperando; i += 1) {
        await new Promise((r) => setTimeout(r, 100));
        const { rows } = await C.query(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
          [pidDaB],
        );
        esperando = rows[0]?.wait_event_type === "Lock";
      }
      assert.equal(
        esperando,
        true,
        "a segunda conexao espera a linha do contador (a corrida e real)",
      );
      await C.query("COMMIT");
      const perdeu = (await segunda).rows[0].r;
      await C2.query("ROLLBACK");
      assert.equal(
        perdeu,
        false,
        "a segunda, que viu o contador em 150 depois da espera, e recusada",
      );
      assert.equal(
        await somaDe(CHAVE_LOJA),
        TETO_DA_LOJA,
        "o contador parou no teto",
      );
      assert.equal(await marcado(a.id), true);
      assert.equal(await marcado(b.id), false);
      assert.equal(
        await atingido(),
        true,
        "e a pergunta confirma: foi o teto da loja",
      );
    } finally {
      await C2.end().catch(() => {});
      await C.query("ROLLBACK").catch(() => {});
      await C.query("RESET ROLE").catch(() => {});
      if (ids.length)
        await C.query(
          "DELETE FROM public.marketplace_orders WHERE id = ANY($1::uuid[])",
          [ids],
        );
      await C.query("DELETE FROM public.email_da_loja_contadores");
    }
  },
);

async function main() {
  const url = lerDatabaseUrlEfemera();
  assert.equal(
    new URL(url).pathname,
    "/prova_o_comprovante_aguenta_o_dia_forte_viva",
    "execute somente via rodar-isolado.cjs",
  );
  C = new Client({ connectionString: url });
  await C.connect();
  let falhas = 0;
  try {
    for (const { nome, corpo } of PROVAS) {
      try {
        await corpo();
        console.log(`  ok  ${nome}`);
      } catch (e) {
        falhas += 1;
        console.error(
          `  FALHOU  ${nome}\n    ${String(e.message).split("\n").join("\n    ")}`,
        );
        await C.query("ROLLBACK").catch(() => {});
      }
    }
  } finally {
    await C.end();
  }
  if (falhas > 0)
    falhar(
      "FALHOU",
      `${falhas} de ${PROVAS.length} provas do comprovante falharam.`,
    );
  console.log(
    `[comprovante-aguenta-o-dia-forte] ${PROVAS.length}/${PROVAS.length} provas passaram.`,
  );
}

main().catch((e) => falhar("FALHOU", e.message));
