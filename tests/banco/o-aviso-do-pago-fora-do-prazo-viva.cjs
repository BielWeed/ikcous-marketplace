"use strict";
/* eslint-disable security/detect-object-injection --
 * As chaves indexadas são os nomes constantes dos cenários e dos mutantes desta prova. */

/**
 * PROVA VIVA da 20261717000000 (o aviso do pagamento fora do prazo diz que a loja devolve). Só o clone efêmero do
 * rodar-isolado.cjs (o banco nasce de TODAS as migrations, esta inclusa); cada caso numa transação sempre desfeita.
 *
 * CENÁRIOS (o comportamento prometido; cada um levanta se falhar), sempre pela porta real do webhook
 * (confirmar_pagamento como service_role):
 *   S1-venceu            pedido expirado e depois pago: UM sino com a frase nova; o aviso repetido do MP não acende outro.
 *   S2-cancelado         pedido cancelado com a cobrança aberta e depois pago: a mesma frase.
 *   S3-pago-no-prazo     segue "Recebemos seu pagamento. Obrigado!".
 *   S4-convidado         sem conta não há sino.
 *
 * MIGRATION: rollback byte a byte (corpo da 20261692000000), reaplicar (LF e CRLF) é idempotente, aviso já gravado não
 * muda; pré-voo recusa corpo, atributo e gatilho desconhecidos (e a loja ainda sem a 1692); conferência sabotada derruba
 * tudo; fichas 269a/269b leem o estado certo e a 245a segue verde depois desta.
 *
 * USO: CI_BANCO_EFEMERO=1 DATABASE_URL=postgres://… node tests/banco/rodar-isolado.cjs tests/banco/o-aviso-do-pago-fora-do-prazo-viva.cjs
 */

const P = require("./prova-de-objeto-novo.cjs");
const { assert, prova } = P;

const NOME =
  "20261717000000_o_aviso_do_pago_fora_do_prazo_diz_que_a_loja_devolve.sql";
const MIGRATION = P.lerMigration(NOME);
const ROLLBACK = P.lerMigration(`rollback-manual-${NOME}`);
const M1692 = P.lerMigration(
  "20261692000000_os_avisos_da_cliente_nao_afirmam_o_que_nao_se_sabe.sql",
);
const M1027 = P.lerMigration("20261027000000_o_pagamento_avisa_o_cliente.sql");
const A = "269a-conferir-o-aviso-do-pago-fora-do-prazo-aplicado";
const B = "269b-antes-o-aviso-do-pago-fora-do-prazo-base-vigente";
const A245 = "245a-conferir-os-avisos-da-cliente-nao-afirmam-aplicado";

const FN = "notifica_cliente_de_mudanca_de_pagamento";
const PAGAMENTO = `public.${FN}()`;
const H_1692 = "1f25c460b13ff80a9065dbd5916fe2ee";
const H_NOVO = "5f2b4874eb94e7400cc62113dbcd2215";

const FRASE_NOVA =
  "Recebemos seu pagamento, mas o pedido tinha sido cancelado ou expirado, por isso ele não vai seguir. A loja vai entrar em contato para devolver o valor pago. Se ainda quiser a peça, pode fazer um pedido novo sem esperar: este valor volta para você do mesmo jeito.";
const FRASE_DA_1692 =
  "Recebemos seu pagamento, mas o pedido tinha sido cancelado ou expirado. A loja vai entrar em contato para resolver (reenvio, se ainda houver estoque, ou devolução do valor pago).";

const CLIENTE = "d1717000-0000-4000-8000-0000000000c1";
let SEQ = 0;
const novoId = () =>
  `d1717000-0000-4000-8000-${String(++SEQ).padStart(12, "0")}`;

/** A instrução CREATE inteira da função, como está no arquivo. */
function createNoArquivo(sql) {
  const i = sql.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${FN}(`);
  assert.ok(i >= 0, "sem definição");
  const abre = /\nAS (\$[A-Za-z_0-9]*\$)\n/.exec(sql.slice(i));
  const fim = sql.indexOf(`\n${abre[1]};`, i + abre.index + abre[0].length);
  return sql.slice(i, fim + abre[1].length + 2);
}
/** O prosrc que um arquivo instala: o que fica entre as duas marcas. */
function corpoNoArquivo(sql) {
  const def = createNoArquivo(sql);
  const ini = def.indexOf("AS $$") + "AS $$".length;
  return def.slice(ini, def.lastIndexOf("$$;"));
}
assert.equal(P.md5(corpoNoArquivo(M1692)), H_1692, "o corpo da 1692 mudou");
assert.equal(P.md5(corpoNoArquivo(MIGRATION)), H_NOVO);
assert.equal(P.md5(corpoNoArquivo(ROLLBACK)), H_1692);

const q = async (sql, params = []) =>
  (await P.conexao().query(sql, params)).rows;
const prosrc = async () =>
  (
    await q("SELECT prosrc FROM pg_proc WHERE oid = to_regprocedure($1)", [
      PAGAMENTO,
    ])
  )[0].prosrc.replace(/\r/g, "");
const hashVivo = async () => P.md5(await prosrc());

async function semear() {
  await q(
    `INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@1717.fixture.invalid', '{}')
     ON CONFLICT (id) DO NOTHING`,
    [CLIENTE],
  );
  await q(
    `INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Cliente ficticia 1717', 'customer')
     ON CONFLICT (id) DO NOTHING`,
    [CLIENTE],
  );
}

/** Pedido do app com cobrança na vaga, no estado pedido. */
async function pedido({ status, pagamento, usuario = CLIENTE }) {
  const id = novoId();
  await q(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, status, payment_method, payment_status,
        gateway_payment_id)
     VALUES ($1::uuid, $2, 'Cliente ficticia 1717', '{}'::jsonb, 10, 10, $3, 'online', $4, 'ORD1717-' || $1::text)`,
    [id, usuario, status, pagamento],
  );
  return id;
}

/** O webhook confirmando o pagamento, como a edge chama. */
async function confirmar(id) {
  const linhas = await P.como(
    "service_role",
    "SELECT public.confirmar_pagamento($1::uuid, $2, 'pago') AS r",
    [id, `ORD1717-${id}`],
  );
  return linhas[0].r;
}

const sinos = (id) =>
  q(
    `SELECT titulo, mensagem, usuario_id FROM public.notificacoes
      WHERE dados ->> 'order_id' = $1 ORDER BY created_at, id`,
    [id],
  );

const AVISO_TARDIO = {
  titulo: "Pagamento recebido após o cancelamento",
  mensagem: FRASE_NOVA,
  usuario_id: CLIENTE,
};

const CENARIOS = {
  async "S1-venceu"() {
    await semear();
    const id = await pedido({ status: "cancelled", pagamento: "expirado" });
    assert.equal(await confirmar(id), "pago_apos_expirar");
    assert.deepEqual(await sinos(id), [AVISO_TARDIO]);
    assert.equal(await confirmar(id), "ja_pago");
    assert.equal(
      (await sinos(id)).length,
      1,
      "o MP repetindo não repete o sino",
    );
  },
  async "S2-cancelado"() {
    await semear();
    const id = await pedido({ status: "cancelled", pagamento: "aguardando" });
    assert.equal(await confirmar(id), "pago_apos_expirar");
    assert.deepEqual(await sinos(id), [AVISO_TARDIO]);
  },
  async "S3-pago-no-prazo"() {
    await semear();
    const id = await pedido({ status: "pending", pagamento: "aguardando" });
    assert.equal(await confirmar(id), "pago");
    assert.deepEqual(await sinos(id), [
      {
        titulo: "Pagamento confirmado",
        mensagem: "Recebemos seu pagamento. Obrigado!",
        usuario_id: CLIENTE,
      },
    ]);
  },
  async "S4-convidado"() {
    const id = await pedido({
      status: "cancelled",
      pagamento: "expirado",
      usuario: null,
    });
    assert.equal(await confirmar(id), "pago_apos_expirar");
    assert.deepEqual(await sinos(id), []);
  },
};

const MUTANTES = {
  "corpo-anterior": {
    vermelhos: ["S1-venceu", "S2-cancelado"],
    instalar: () => q(ROLLBACK),
  },
  "avisa-sempre-o-pago": {
    vermelhos: ["S1-venceu", "S2-cancelado"],
    instalar: async () => {
      const def = (
        await q("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [
          PAGAMENTO,
        ])
      )[0].d.replace(/\r/g, "");
      const trecho = "WHEN 'pago_apos_expirar' THEN";
      assert.equal(def.split(trecho).length - 1, 1);
      await q(def.replace(trecho, "WHEN 'nunca' THEN"));
    },
  },
};

async function rodarCenario(nome, mutante) {
  try {
    await P.emTransacao(
      CENARIOS[nome],
      mutante ? () => MUTANTES[mutante].instalar() : undefined,
    );
    return null;
  } catch (e) {
    return e.message || String(e);
  }
}

for (const nome of Object.keys(CENARIOS))
  prova(`${nome} (corpos vivos)`, async () => {
    const erro = await rodarCenario(nome, null);
    assert.equal(erro, null, `${nome}: ${erro}`);
  });

for (const [mutante, { vermelhos }] of Object.entries(MUTANTES))
  prova(
    `MUTANTE ${mutante}: vermelho exatamente em ${vermelhos.join(", ")}`,
    async () => {
      const caidos = [];
      for (const nome of Object.keys(CENARIOS))
        if (await rodarCenario(nome, mutante)) caidos.push(nome);
      assert.deepEqual(caidos.sort(), [...vermelhos].sort(), mutante);
    },
  );

const SEM = { funcoes: [FN] };
const fotoDaFuncao = async () =>
  (
    await q(
      `SELECT (to_jsonb(p) - 'prosrc')::text AS catalogo FROM pg_proc p WHERE p.oid = to_regprocedure($1)`,
      [PAGAMENTO],
    )
  )[0].catalogo;

prova(
  "M-rollback: devolve o corpo da 1692 byte a byte, não muda OID/ACL nem aviso gravado; reaplicar a migration volta",
  () =>
    P.emTransacao(async () => {
      assert.equal(await hashVivo(), H_NOVO, "o CI nasce com esta migration");
      const catalogo = await fotoDaFuncao();
      const resto = await P.retrato(SEM);

      assert.equal(await P.aplicar(ROLLBACK), null);
      assert.equal(await prosrc(), corpoNoArquivo(M1692), "byte a byte");
      assert.equal(await fotoDaFuncao(), catalogo);
      assert.deepEqual(await P.retrato(SEM), resto);

      // Um aviso gravado com o texto antigo fica como está depois do apply, e o apply não cria aviso.
      await semear();
      const antigo = await pedido({
        status: "cancelled",
        pagamento: "expirado",
      });
      assert.equal(await confirmar(antigo), "pago_apos_expirar");
      const gravado = await sinos(antigo);
      assert.deepEqual(
        gravado.map((s) => s.mensagem),
        [FRASE_DA_1692],
      );
      const total = async () =>
        (await q("SELECT count(*)::int AS n FROM public.notificacoes"))[0].n;
      const n = await total();
      assert.equal(await P.aplicar(ROLLBACK), null, "rollback reaplicável");
      assert.equal(await P.aplicar(MIGRATION), null);
      assert.equal(await total(), n, "o apply não cria aviso");
      assert.deepEqual(await sinos(antigo), gravado, "aviso antigo intacto");
      assert.equal(await hashVivo(), H_NOVO);
      assert.equal(await fotoDaFuncao(), catalogo);
    }),
);

prova("M-reaplicar: a migration reaplicada (LF e CRLF) é idempotente", () =>
  P.emTransacao(async () => {
    const catalogo = await fotoDaFuncao();
    for (const sql of [MIGRATION, P.emCRLF(MIGRATION)]) {
      assert.equal(await P.aplicar(sql), null);
      assert.equal(await hashVivo(), H_NOVO);
      assert.equal(await fotoDaFuncao(), catalogo);
    }
  }),
);

prova(
  "M-preflight: corpo, atributo, gatilho e loja sem a 1692 são recusados antes de escrever",
  () =>
    P.emTransacao(async () => {
      const casos = [
        [
          "corpo estranho",
          async () => {
            const d = (
              await q("SELECT pg_get_functiondef(to_regprocedure($1)) AS d", [
                PAGAMENTO,
              ])
            )[0].d;
            await q(
              d.replace("RETURN NEW;\nEND;", "RETURN NEW;\nEND; -- estranho"),
            );
          },
        ],
        ["loja ainda na 20261027000000", () => q(createNoArquivo(M1027))],
        [
          "SECURITY INVOKER",
          () => q(`ALTER FUNCTION ${PAGAMENTO} SECURITY INVOKER`),
        ],
        [
          "gatilho desligado",
          () =>
            q(
              "ALTER TABLE public.marketplace_orders DISABLE TRIGGER tr_pagamento_avisa_o_cliente",
            ),
        ],
      ];
      for (const [rotulo, estragar] of casos) {
        for (const sql of [MIGRATION, ROLLBACK]) {
          await q("SAVEPOINT estrago");
          await estragar();
          const antes = await hashVivo();
          await P.recusa(sql, /B1_BASELINE_DIVERGENT/);
          assert.equal(await hashVivo(), antes, `${rotulo}: nada escrito`);
          await q("ROLLBACK TO SAVEPOINT estrago");
          await q("RELEASE SAVEPOINT estrago");
        }
      }
      assert.equal(await P.aplicar(MIGRATION), null);
    }),
);

prova(
  "M-atomica: a conferência final sabotada derruba a migration inteira",
  () =>
    P.emTransacao(async () => {
      assert.equal(await P.aplicar(ROLLBACK), null);
      const sabotada = MIGRATION.replace(
        `IS DISTINCT FROM '${H_NOVO}' THEN`,
        "IS DISTINCT FROM '00000000000000000000000000000000' THEN",
      );
      assert.notEqual(sabotada, MIGRATION, "a sabotagem não achou o trecho");
      await P.recusa(sabotada, /B1_RESULTADO_DIVERGENT/);
      assert.equal(await hashVivo(), H_1692, "nada ficou do sino novo");
    }),
);

prova(
  "C-consultas: 269a/269b leem depois, antes e estragado; a 245a segue verde com esta aplicada",
  () =>
    P.emTransacao(async () => {
      const CORPO = `${FN}: corpo (md5)`;
      const LIGADO = `${FN}: atributos e gatilho do pedido ligado`;
      assert.deepEqual(await P.consulta(A), []);
      assert.deepEqual(await P.consulta(B), [CORPO]);
      assert.deepEqual(await P.consulta(A245), [], "245a depois da sucessora");

      await q("SAVEPOINT estrago");
      await q(
        "ALTER TABLE public.marketplace_orders DISABLE TRIGGER tr_pagamento_avisa_o_cliente",
      );
      assert.deepEqual(await P.consulta(A), [LIGADO]);
      await q("ROLLBACK TO SAVEPOINT estrago");
      await q("RELEASE SAVEPOINT estrago");

      assert.equal(await P.aplicar(ROLLBACK), null);
      assert.deepEqual(await P.consulta(B), []);
      assert.deepEqual(await P.consulta(A), [CORPO]);
      assert.deepEqual(await P.consulta(A245), []);
    }),
);

(async () => {
  await P.conectar();
  await P.conexao().query("GRANT USAGE ON SCHEMA auth TO authenticated, anon");
  try {
    await P.executar(
      "Prova viva: o aviso do pagamento fora do prazo (20261717000000)",
    );
  } finally {
    await P.conexao().end();
  }
})().catch((e) => P.falhar("INDETERMINADO", e.stack || String(e)));
