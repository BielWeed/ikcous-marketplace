"use strict";

// Prova viva da 20261715000000 (só Postgres efêmero; roda ISOLADA, num clone, pelo rodar-isolado.cjs): a devolução pode não ter
// dono (venda de balcão sem conta registrada pela loja) e, sem dono, NENHUM aviso é gravado. Aviso com usuario_id NULO é campanha:
// toda cliente lê (NotificationContext.tsx e notificacoes_select_policy), então um aviso sem dono publicaria a devolução.
//
// O que ela mede (cada cenário numa transação desfeita):
//   sem dono      grava com origem 'loja'; sem dono e origem 'cliente', ou origem desconhecida, o CHECK recusa;
//   nada de aviso aprovada, recusada, recebida, reprovada, concluída (troca, vale, reembolso combinado, reembolso no MP e com
//                 problema), o "liberado" do order_refunds e a auxiliar chamada direto: ZERO linhas novas em notificacoes;
//   com dono      os mesmos passos seguem avisando a dona, um por passo (nada muda para quem tem conta);
//   quem lê       devolução sem dono: cliente logada não vê (nem itens, nem histórico); a loja vê;
//   mutante       com os corpos de antes (sem a guarda) o aviso nasce com usuario_id NULO;
//   migration     quem já existia fica 'cliente'; reaplicar 2x e CRLF; rollback recusa com linha sem dono sem escrever; rollback
//                 devolve os corpos byte a byte e o NOT NULL, e deixa a coluna; pré-voo recusa corpo desconhecido; atômica;
//                 fichas 267a/267b.

/* eslint-disable security/detect-non-literal-fs-filename --
 * Caminhos fixos do repositório (migrations, rollbacks e fichas), nunca entrada externa. */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");
const {
  falhar,
  lerDatabaseUrlEfemera,
  anexarAoSummary,
} = require("./efemero.cjs");
const {
  desfazerALojaRegistraADevolucaoNaTransacao,
} = require("./a-loja-registra-a-devolucao-posterior.cjs");

const ARQUIVO = "20261715000000_a_devolucao_aguenta_nao_ter_dono.sql";
const RAIZ = path.join(__dirname, "..", "..");
const lerDe = (...p) =>
  fs.readFileSync(path.join(RAIZ, ...p), "utf8").replace(/\r\n/g, "\n");
const lerSql = (n) => lerDe("supabase", "migrations", n);
const ficha = (n) => lerDe("scripts", "publicacao", "consultas", `${n}.sql`);

const AVISA = "public.devolucao_avisa_o_cliente()";
const REEMB = "public.devolucao__avisar_reembolso(uuid,text,text,text,text)";
const H_AVISA_V = "68792e520aa47e6e62330718430d82a8";
const H_REEMB_V = "769267b826e4629b91da056c28b393da";
const F_A = "267a-conferir-a-devolucao-aguenta-nao-ter-dono-aplicado";
const F_B = "267b-antes-a-devolucao-aguenta-nao-ter-dono-base-vigente";

const U_CLIENTE = "a7150000-0000-4000-8000-000000000001";
const U_ADMIN = "a7150000-0000-4000-8000-000000000002";

async function valor(c, sql, params = []) {
  const r = await c.query(sql, params);
  return r.rows[0] ? r.rows[0][Object.keys(r.rows[0])[0]] : undefined;
}
const logar = (c, id) =>
  c.query("SELECT set_config('app.rpc.user_id', $1, true)", [id ?? ""]);
const avisos = (c) => valor(c, "SELECT count(*)::int FROM public.notificacoes");
const avisosSemDono = (c) =>
  valor(
    c,
    "SELECT count(*)::int FROM public.notificacoes WHERE usuario_id IS NULL",
  );
const hashVivo = (c, f) =>
  valor(
    c,
    "SELECT md5(replace(prosrc, chr(13), '')) FROM pg_proc WHERE oid = to_regprocedure($1)",
    [f],
  );

async function semear(c) {
  for (const [id, papel, meta] of [
    [U_CLIENTE, "customer", "{}"],
    [U_ADMIN, "admin", '{"role":"admin"}'],
  ]) {
    await c.query(
      "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@semdono.test', $2::jsonb)",
      [id, meta],
    );
    await c.query(
      "INSERT INTO public.profiles (id, full_name, role) VALUES ($1, 'Pessoa sintética', $2) ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role",
      [id, papel],
    );
  }
}

async function pedido(c, dono) {
  const id = crypto.randomUUID();
  await c.query(
    `INSERT INTO public.marketplace_orders
       (id, user_id, customer_name, customer_data, total, subtotal, status, canal, payment_method, payment_status)
     VALUES ($1, $2, 'Pessoa sintética', '{}'::jsonb, 50, 50, 'delivered', 'presencial', 'cash', 'recebido_na_entrega')`,
    [id, dono],
  );
  return id;
}

/** Uma devolução gravada direto pelo dono do banco (o caminho das RPCs é medido na prova da 20261716000000). */
async function devolucao(c, { dono = null, origem = "loja", pedidoId } = {}) {
  const id = crypto.randomUUID();
  const pid = pedidoId ?? (await pedido(c, dono));
  // origem null = INSERT sem a coluna, como todo INSERT de antes desta migration.
  const colunaOrigem = origem === null ? "" : ", origem";
  await c.query(
    `INSERT INTO public.devolucoes
       (id, protocolo, order_id, user_id, tipo, motivo, resolucao_desejada, modalidade, metodo_retorno, valor_itens, prazo_ate, politica${colunaOrigem})
     VALUES ($1, $2, $3, $4, 'vicio', 'defeito', 'reembolso', 'local', 'entrega_na_loja', 10, current_date + 30, '{}'::jsonb${origem === null ? "" : ", $5"})`,
    origem === null
      ? [id, `DV-${id.slice(0, 13)}`, pid, dono]
      : [id, `DV-${id.slice(0, 13)}`, pid, dono, origem],
  );
  return { id, pedidoId: pid };
}

const estado = (c, id, status, extra = "") =>
  c.query(
    `UPDATE public.devolucoes SET status = $2${extra}, updated_at = now() WHERE id = $1`,
    [id, status],
  );

/** Passa a devolução por todos os passos que hoje avisam a cliente. */
async function todosOsAvisos(c, dono) {
  const a = await devolucao(c, { dono });
  await estado(c, a.id, "aprovada");
  await estado(c, a.id, "recebida");
  await estado(c, a.id, "concluida", ", resolucao_final = 'troca'");
  const b = await devolucao(c, { dono });
  await estado(c, b.id, "recusada");
  const d = await devolucao(c, { dono });
  await estado(c, d.id, "reprovada");
  const e = await devolucao(c, { dono });
  await estado(c, e.id, "concluida", ", resolucao_final = 'vale'");
  const f = await devolucao(c, { dono });
  await estado(
    c,
    f.id,
    "concluida",
    ", resolucao_final = 'reembolso', reembolso_manual = true",
  );
  // Reembolso pelo MP sem linha ligada: "ainda não foi liberado".
  const g = await devolucao(c, { dono });
  await estado(c, g.id, "concluida", ", resolucao_final = 'reembolso'");
  // O gatilho do order_refunds: o "liberado" e o "com problema" passam pela auxiliar.
  for (const final of ["concluido", "recusado"]) {
    const h = await devolucao(c, { dono });
    const refund = await valor(
      c,
      `INSERT INTO public.order_refunds (order_id, amount, status, solicitado_por, motivo)
       VALUES ($1, 10, 'em_processamento', 'lojista', 'devolucao') RETURNING id`,
      [h.pedidoId],
    );
    await estado(
      c,
      h.id,
      "concluida",
      `, resolucao_final = 'reembolso', refund_id = '${refund}'`,
    );
    await c.query("UPDATE public.order_refunds SET status = $2 WHERE id = $1", [
      refund,
      final,
    ]);
  }
  const direto = await valor(
    c,
    "SELECT public.devolucao__avisar_reembolso($1::uuid, 'evento_da_prova', 'info', 'T', 'M')",
    [a.id],
  );
  return direto;
}

const PROVAS = [];
function prova(nome, corpo) {
  PROVAS.push({
    nome,
    corpo: async (c) => {
      await c.query("BEGIN");
      try {
        await semear(c);
        await corpo(c);
      } finally {
        await c.query("ROLLBACK");
      }
    },
  });
}

async function recusa(c, fn, padrao) {
  await c.query("SAVEPOINT recusa");
  try {
    await assert.rejects(fn, padrao);
  } finally {
    await c.query("ROLLBACK TO SAVEPOINT recusa");
    await c.query("RELEASE SAVEPOINT recusa");
  }
}

prova(
  "(sem dono) a devolução da loja grava com user_id NULO; sem dono e origem 'cliente', ou origem desconhecida, o CHECK recusa",
  async (c) => {
    const { id } = await devolucao(c, { dono: null, origem: "loja" });
    assert.equal(
      await valor(c, "SELECT user_id FROM public.devolucoes WHERE id = $1", [
        id,
      ]),
      null,
    );
    await recusa(
      c,
      () => devolucao(c, { dono: null, origem: "cliente" }),
      /devolucoes_sem_dono_so_pela_loja/,
    );
    await recusa(
      c,
      () => devolucao(c, { dono: null, origem: null }),
      /devolucoes_sem_dono_so_pela_loja/,
    );
    await recusa(
      c,
      () => devolucao(c, { dono: U_CLIENTE, origem: "vendedor" }),
      /devolucoes_origem_check/,
    );
    // Sem informar origem (todo INSERT de antes): 'cliente'.
    const antiga = await devolucao(c, { dono: U_CLIENTE, origem: null });
    assert.equal(
      await valor(c, "SELECT origem FROM public.devolucoes WHERE id = $1", [
        antiga.id,
      ]),
      "cliente",
    );
  },
);

prova(
  "(nada de aviso) sem dono, nenhum passo (aprovar, recusar, receber, reprovar, concluir, liberar, problema, auxiliar direta) grava uma linha em notificacoes",
  async (c) => {
    const antes = await avisos(c);
    const direto = await todosOsAvisos(c, null);
    assert.equal(direto, false, "a auxiliar diz que não avisou");
    assert.equal(await avisosSemDono(c), 0, "aviso sem dono seria campanha");
    assert.equal(await avisos(c), antes);
  },
);

prova(
  "(com dono) os mesmos passos seguem avisando a dona, e só ela (nenhuma linha sem dono)",
  async (c) => {
    const antes = await avisos(c);
    const direto = await todosOsAvisos(c, U_CLIENTE);
    assert.equal(direto, true);
    const daDona = await valor(
      c,
      "SELECT count(*)::int FROM public.notificacoes WHERE usuario_id = $1",
      [U_CLIENTE],
    );
    assert.ok(daDona >= 9, `a dona tinha de receber os avisos (${daDona})`);
    assert.equal(await avisosSemDono(c), 0);
    assert.equal((await avisos(c)) - antes, daDona);
  },
);

prova(
  "(registrada pela loja) 'aprovada' não avisa a dona (a peça já está na loja); 'recebida' e 'recusada' avisam; a pedida pela cliente segue avisando 'aprovada'",
  async (c) => {
    const titulos = async (id) =>
      (
        await c.query(
          "SELECT titulo FROM public.notificacoes WHERE dados ->> 'devolucao_id' = $1 ORDER BY titulo",
          [id],
        )
      ).rows.map((r) => r.titulo);
    for (const [origem, naAprovacao] of [
      ["loja", []],
      ["cliente", ["Devolução aprovada"]],
    ]) {
      const { id } = await devolucao(c, { dono: U_CLIENTE, origem });
      await estado(c, id, "aprovada");
      assert.deepEqual(await titulos(id), naAprovacao, `${origem}: aprovada`);
      await estado(c, id, "recebida");
      assert.deepEqual(
        await titulos(id),
        [...naAprovacao, "Produto recebido pela loja"],
        `${origem}: recebida`,
      );
      const outra = await devolucao(c, { dono: U_CLIENTE, origem });
      await estado(c, outra.id, "recusada");
      assert.deepEqual(await titulos(outra.id), ["Devolução não aprovada"]);
    }
  },
);

prova(
  "(quem lê) devolução sem dono: a cliente logada não vê nada dela (nem itens nem histórico); a loja vê",
  async (c) => {
    const { id } = await devolucao(c, { dono: null });
    await c.query(
      "INSERT INTO public.devolucao_eventos (devolucao_id, para_status, ator) VALUES ($1, 'solicitada', 'loja')",
      [id],
    );
    const ver = async (quem, sql) => {
      await logar(c, quem);
      await c.query("SET LOCAL ROLE authenticated");
      try {
        return await valor(c, sql, [id]);
      } finally {
        await c.query("RESET ROLE");
      }
    };
    const devs = "SELECT count(*)::int FROM public.devolucoes WHERE id = $1";
    const eventos =
      "SELECT count(*)::int FROM public.devolucao_eventos WHERE devolucao_id = $1";
    assert.equal(await ver(U_CLIENTE, devs), 0);
    assert.equal(await ver(U_CLIENTE, eventos), 0);
    assert.equal(await ver(U_ADMIN, devs), 1);
    assert.equal(await ver(U_ADMIN, eventos), 1);
  },
);

prova(
  "(mutante) com os corpos de antes (sem a guarda), o aviso nasce com usuario_id NULO: é o vazamento que a guarda fecha",
  async (c) => {
    const [avisaVelho, reembVelho] = [
      lerSql("20261645000000_o_aviso_do_vale_troca_diz_que_a_loja_combina.sql"),
      lerSql(
        "20261225000000_o_reembolso_da_devolucao_so_e_liberado_quando_o_dinheiro_sai.sql",
      ),
    ];
    const definicao = (texto, nome, tag) => {
      const ini = texto.indexOf(`CREATE OR REPLACE FUNCTION public.${nome}(`);
      const abre = texto.indexOf(`AS ${tag}`, ini) + `AS ${tag}`.length;
      return texto.slice(ini, texto.indexOf(`${tag};`, abre) + tag.length + 1);
    };
    await c.query(
      definicao(avisaVelho, "devolucao_avisa_o_cliente", "$avisa_o_cliente$"),
    );
    assert.equal(await hashVivo(c, AVISA), H_AVISA_V);
    const a = await devolucao(c, { dono: null });
    await estado(c, a.id, "aprovada");
    assert.equal(await avisosSemDono(c), 1, "o gatilho velho vazaria");
    await c.query(
      definicao(
        reembVelho,
        "devolucao__avisar_reembolso",
        "$avisar_reembolso$",
      ),
    );
    assert.equal(await hashVivo(c, REEMB), H_REEMB_V);
    await c.query(
      "SELECT public.devolucao__avisar_reembolso($1::uuid, 'x', 'info', 'T', 'M')",
      [a.id],
    );
    assert.equal(await avisosSemDono(c), 2, "a auxiliar velha vazaria");
  },
);

// ---------------------------------------------------------------------------------------------------------------------------------
const MIGRATION = lerSql(ARQUIVO);
const ROLLBACK = lerSql(`rollback-manual-${ARQUIVO}`);

const retrato = async (c) =>
  valor(
    c,
    "SELECT COALESCE(jsonb_agg(to_jsonb(d) - 'origem' ORDER BY d.id), '[]'::jsonb)::text FROM public.devolucoes d",
  );
const atributos = (c) =>
  valor(
    c,
    `SELECT jsonb_agg((to_jsonb(p) - 'prosrc') ORDER BY p.oid)::text FROM pg_proc p
      WHERE p.oid IN (to_regprocedure($1), to_regprocedure($2))`,
    [AVISA, REEMB],
  );
const naoNulo = (c) =>
  valor(
    c,
    "SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.devolucoes'::regclass AND attname = 'user_id'",
  );
async function conferirFicha(c, nome, esperado) {
  const { rows } = await c.query(ficha(nome));
  assert.ok(rows.length >= 4, nome);
  assert.equal(
    rows.every((r) => r.ok === true),
    esperado,
    `${nome}: ${JSON.stringify(rows.filter((r) => !r.ok))}`,
  );
}

prova(
  "(migration) rollback byte a byte e recusa com linha sem dono; quem já existia vira 'cliente'; reaplicar 2x e CRLF; fichas 267a/267b",
  async (c) => {
    await desfazerALojaRegistraADevolucaoNaTransacao(c);
    await conferirFicha(c, F_A, true);
    await conferirFicha(c, F_B, false);
    const attr = await atributos(c);
    const comDono = await devolucao(c, {
      dono: U_CLIENTE,
      origem: "cliente",
    });
    const semDono = await devolucao(c, { dono: null });

    // Com linha sem dono: recusa e nada é escrito.
    const antes = await retrato(c);
    await recusa(c, () => c.query(ROLLBACK), /B1_ROLLBACK_RECUSADO/);
    assert.equal(await naoNulo(c), false);
    assert.equal(await retrato(c), antes);
    await conferirFicha(c, F_A, true);

    await c.query("DELETE FROM public.devolucoes WHERE id = $1", [semDono.id]);
    const linhas = await retrato(c);
    await c.query(ROLLBACK);
    await c.query(ROLLBACK); // duas vezes não quebra
    assert.equal(await hashVivo(c, AVISA), H_AVISA_V);
    assert.equal(await hashVivo(c, REEMB), H_REEMB_V);
    assert.equal(await naoNulo(c), true);
    assert.equal(await atributos(c), attr);
    assert.equal(await retrato(c), linhas, "nenhum dado mudou");
    await conferirFicha(c, F_A, false);
    await conferirFicha(c, F_B, true);

    // Dado que já existia antes da migration (sem a coluna) fica 'cliente'.
    await c.query(
      "ALTER TABLE public.devolucoes DROP CONSTRAINT devolucoes_sem_dono_so_pela_loja",
    );
    await c.query("ALTER TABLE public.devolucoes DROP COLUMN origem");
    await conferirFicha(c, F_B, true);
    await c.query(MIGRATION);
    await c.query(MIGRATION);
    await c.query(MIGRATION.replace(/\n/g, "\r\n"));
    assert.equal(
      await valor(c, "SELECT origem FROM public.devolucoes WHERE id = $1", [
        comDono.id,
      ]),
      "cliente",
    );
    assert.equal(await retrato(c), linhas);
    assert.equal(await naoNulo(c), false);
    assert.equal(await atributos(c), attr);
    await conferirFicha(c, F_A, true);
    await conferirFicha(c, F_B, false);
  },
);

prova(
  "(migration) corpo desconhecido: migration e rollback recusam sem escrever; conferência sabotada derruba tudo",
  async (c) => {
    await desfazerALojaRegistraADevolucaoNaTransacao(c);
    await c.query("SAVEPOINT alheio");
    const def = await valor(
      c,
      "SELECT pg_get_functiondef(to_regprocedure($1))",
      [AVISA],
    );
    await c.query(def.replace("v_estado text;", "v_estado text; -- alheio"));
    const estranho = await hashVivo(c, AVISA);
    for (const sql of [MIGRATION, ROLLBACK]) {
      await recusa(c, () => c.query(sql), /B1_BASELINE_DIVERGENT/);
      assert.equal(await hashVivo(c, AVISA), estranho);
    }
    await c.query("ROLLBACK TO SAVEPOINT alheio");

    await c.query(ROLLBACK);
    const alvo =
      "IF (SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.devolucoes'::regclass AND attname = 'user_id') THEN";
    assert.equal(MIGRATION.split(alvo).length - 1, 1);
    await recusa(
      c,
      () => c.query(MIGRATION.replace(alvo, "IF true THEN")),
      /conferencia 20261715/,
    );
    assert.equal(await naoNulo(c), true, "nada ficou pela metade");
    assert.equal(await hashVivo(c, AVISA), H_AVISA_V);
  },
);

async function main() {
  const c = new Client({ connectionString: lerDatabaseUrlEfemera() });
  try {
    await c.connect();
  } catch (erro) {
    falhar("INDETERMINADO", `Não conectei no banco efêmero: ${erro.message}`);
  }
  const linhas = [];
  let falhas = 0;
  try {
    for (const { nome, corpo } of PROVAS) {
      try {
        await corpo(c);
        console.log(`  PASSOU ${nome}`);
        linhas.push(`- ✅ ${nome}`);
      } catch (erro) {
        falhas += 1;
        console.error(`  FALHOU ${nome}\n    ${erro.message}`);
        linhas.push(`- ❌ ${nome}\n  - \`${erro.message}\``);
      }
    }
  } finally {
    await c.end().catch(() => {});
  }
  anexarAoSummary(
    "Prova viva: a devolução aguenta não ter dono (rpc-ci)",
    linhas.join("\n"),
  );
  if (falhas > 0) falhar("FALHOU", `${falhas} de ${PROVAS.length} provas.`);
  console.log(
    `\n[sem-dono] ${PROVAS.length}/${PROVAS.length} provas passaram.`,
  );
}

main().catch((erro) => falhar("PROVA", erro.stack ?? String(erro)));
