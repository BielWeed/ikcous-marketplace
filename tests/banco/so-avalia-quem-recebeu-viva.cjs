"use strict";

// Somente o clone descartável de rodar-isolado.cjs. Cada prova termina em ROLLBACK.
const P = require("./prova-de-objeto-novo.cjs");
const { assert, prova } = P;

const NOME = "20261682000000_so_avalia_quem_recebeu.sql";
const A = "235a-conferir-so-avalia-quem-recebeu-aplicado";
const B = "235b-antes-so-avalia-quem-recebeu-base-vigente";
const ID = (n) => `b1682000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CLIENTE = ID(1);
const OUTRA = ID(2);
const PRODUTO = ID(3);
const OUTRO_PRODUTO = ID(4);

async function semear() {
  const c = P.conexao();
  for (const uid of [CLIENTE, OUTRA]) {
    await c.query(
      "INSERT INTO auth.users (id,email) VALUES ($1::uuid,$1::text || '@r1682.fixture.invalid')",
      [uid],
    );
    await c.query(
      "INSERT INTO public.profiles (id,full_name,role) VALUES ($1,'Pessoa ficticia','customer')",
      [uid],
    );
  }
  await c.query(
    `INSERT INTO public.produtos (id,nome,preco_venda,estoque,ativo,custo) VALUES
      ($1,'Produto ficticio A',100,10,true,40),($2,'Produto ficticio B',100,10,true,40)`,
    [PRODUTO, OUTRO_PRODUTO],
  );
  await c.query(`INSERT INTO public.store_config (id,enable_reviews) VALUES (1,true)
    ON CONFLICT (id) DO UPDATE SET enable_reviews = true`);
}

async function pedido(status, pagamento, uid = CLIENTE, produto = PRODUTO) {
  const c = P.conexao();
  await c.query(
    `INSERT INTO public.marketplace_orders (id,user_id,customer_data,customer_name,subtotal,total,payment_status,status)
     VALUES ($1,$2,'{}'::jsonb,'Pessoa ficticia',100,100,$3,$4)`,
    [ID(5), uid, pagamento, status],
  );
  await c.query(
    "INSERT INTO public.marketplace_order_items (order_id,product_id,quantity,price) VALUES ($1,$2,1,100)",
    [ID(5), produto],
  );
}

const avaliar = (uid = CLIENTE, autora = uid) =>
  P.tentar(
    "authenticated",
    `INSERT INTO public.reviews (id,product_id,user_id,rating,comment,status)
     VALUES ($1,$2,$3,4,'Produto ficticio','pendente') RETURNING id`,
    [ID(6), PRODUTO, autora],
    { uid },
  );

const guardadas = async () =>
  (
    await P.conexao().query(
      "SELECT to_jsonb(r) AS linha FROM public.reviews r WHERE id = $1",
      [ID(6)],
    )
  ).rows;

prova(
  "pedido próprio entregue e com o produto aceita avaliação pendente e selo automático",
  () =>
    P.emTransacao(async () => {
      await semear();
      await pedido("delivered", "pago");
      const r = await avaliar();
      assert.equal(r.codigo, undefined, r.erro);
      assert.deepEqual(r.linhas, [{ id: ID(6) }]);
      const [{ linha }] = await guardadas();
      assert.equal(linha.status, "pendente");
      assert.equal(linha.verified, true);
    }),
);

prova(
  "pedido entregue ainda não pago aceita sem selo: entrega, não pagamento, é o portão",
  () =>
    P.emTransacao(async () => {
      await semear();
      await pedido("delivered", "aguardando");
      const r = await avaliar();
      assert.equal(r.codigo, undefined, r.erro);
      assert.equal((await guardadas())[0].linha.verified, false);
    }),
);

for (const [nome, montar, autoria] of [
  ["sem pedido", async () => {}],
  ["pedido pendente", () => pedido("pending", "aguardando")],
  ["pedido pago, mas não entregue", () => pedido("processing", "pago")],
  ["pedido cancelado", () => pedido("cancelled", "pago")],
  ["entrega de outra pessoa", () => pedido("delivered", "pago", OUTRA)],
  [
    "entrega sem o produto",
    () => pedido("delivered", "pago", CLIENTE, OUTRO_PRODUTO),
  ],
  ["autoria de outra pessoa", () => pedido("delivered", "pago", OUTRA), OUTRA],
]) {
  prova(`recusa ${nome} pela política de INSERT e não cria avaliação`, () =>
    P.emTransacao(async () => {
      await semear();
      await montar();
      const r = await avaliar(CLIENTE, autoria);
      assert.equal(r.codigo, "42501", r.erro);
      assert.match(r.erro, /row-level security policy.*reviews/i);
      assert.deepEqual(await guardadas(), []);
    }),
  );
}

prova(
  "controle antes da migration aceita sem pedido; aplicar e desfazer não reescrevem a avaliação antiga",
  () =>
    P.emTransacao(async () => {
      const sql = P.lerMigration(NOME);
      const desfazer = P.lerMigration(`rollback-manual-${NOME}`);
      await semear();
      await P.conexao().query(desfazer);
      const r = await avaliar();
      assert.equal(r.codigo, undefined, r.erro);
      const antes = await guardadas();
      assert.equal(antes.length, 1);
      await P.conexao().query(sql);
      assert.deepEqual(await guardadas(), antes);
      await P.conexao().query(desfazer);
      assert.deepEqual(await guardadas(), antes);
    }),
);

prova(
  "as fichas comprovam a política posterior e a condição anterior restaurada",
  () =>
    P.emTransacao(async () => {
      for (const [consulta, ok] of [
        [A, true],
        [B, false],
      ]) {
        const { rows } = await P.conexao().query(P.lerConsulta(consulta));
        assert.equal(rows.length, 3);
        assert.equal(
          rows.every((r) => r.ok === true),
          ok,
          JSON.stringify(rows),
        );
      }
      await P.conexao().query(P.lerMigration(`rollback-manual-${NOME}`));
      for (const [consulta, ok] of [
        [A, false],
        [B, true],
      ]) {
        const { rows } = await P.conexao().query(P.lerConsulta(consulta));
        assert.equal(rows.length, 3);
        assert.equal(
          rows.every((r) => r.ok === true),
          ok,
          JSON.stringify(rows),
        );
      }
    }),
);

async function main() {
  await P.conectar();
  try {
    await P.executar("avaliacao so apos entrega");
  } finally {
    await P.conexao().end();
  }
}

main().catch((erro) => P.falhar("FALHOU", erro.message));
