// @ts-nocheck
// A DEVOLUCAO INTEIRA DEVOLVE O QUE FOI PAGO — prova offline do par 20261698000000 + rollback.
// O COMPORTAMENTO (o exemplo do defeito, 200 pedidos gerados, parcial, em partes, dupla devolucao, "Nao veio", fim a fim, corrida de duas
// conexoes, quatro mutantes, pre-voo, rollback byte a byte, dado antigo e atomicidade) e' provado em
// tests/banco/a-devolucao-inteira-devolve-o-que-foi-pago-viva.cjs. Aqui fica o que se prova so lendo o texto.
//
// Riscos: o corpo novo tem de ser o vigente (solicitar_devolucao da 20261684000000) mais SO os dois blocos declarados; o corpo do rollback
// tem de ser o vigente BYTE A BYTE; atributos e ACL nao mudam (nenhum GRANT/REVOKE); o pre-voo vem antes da troca e a conferencia
// depois; sem BEGIN/COMMIT de nivel superior (regra da casa: quem abre a transacao e' o aplicador).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  avaliarFase0,
  detectarTransacaoExplicita,
  removerRuido,
} = require("../scripts/db-prove-rollback.cjs");

const DIR = new URL("../", import.meta.url);
const VERSAO = "20261698000000";
const NOME = `${VERSAO}_a_devolucao_inteira_devolve_o_que_foi_pago.sql`;
const NOME_VIGENTE =
  "20261684000000_a_categoria_sem_troca_vale_a_da_compra.sql";
const ler = (n) =>
  Deno.readTextFileSync(new URL(`supabase/migrations/${n}`, DIR)).replace(
    /\r\n/g,
    "\n",
  );
const lerRepo = (rel) =>
  Deno.readTextFileSync(new URL(rel, DIR)).replace(/\r\n/g, "\n");
const migration = ler(NOME);
const rollback = ler(`rollback-manual-${NOME}`);
const md5 = (s) => createHash("md5").update(s).digest("hex");

const H = {
  vigente: "c7909c6b766ba20c6ed681d46072e8c8",
  novo: "2419b89c75e56b081d99c5ed943a8aef",
};
const A = "250a-conferir-a-devolucao-inteira-devolve-o-que-foi-pago-aplicado";
const B = "250b-antes-a-devolucao-inteira-devolve-o-que-foi-pago-base-vigente";
const MARCA = "CREATE OR REPLACE FUNCTION public.solicitar_devolucao(";

/** A definicao (do CREATE ao `$$;`) e o corpo da PRIMEIRA definicao de solicitar_devolucao do texto. */
function definicaoDe(sql) {
  const ini = sql.indexOf(MARCA);
  assert.ok(ini >= 0, "sem definicao de solicitar_devolucao");
  const abre = sql.indexOf("AS $$", ini) + "AS $$".length;
  const fecha = sql.indexOf("$$;", abre);
  return { def: sql.slice(ini, fecha + 3), corpo: sql.slice(abre, fecha) };
}
const VIGENTE = definicaoDe(ler(NOME_VIGENTE));
const NOVA = definicaoDe(migration);

// Os UNICOS dois blocos da 1698, na ordem do corpo. Tirados do corpo novo, dao o corpo vigente byte a byte.
const BLOCO_DECLARE = `  -- 20261698000000: a devolução que leva TODAS as unidades que ainda restam do pedido fecha no que foi pago pelos itens (ver o ajuste abaixo).
  v_fecha_o_pedido boolean;
  v_ajuste numeric(12, 2) := 0;
  v_soma_dos_itens numeric;
`;
const BLOCO_AJUSTE = `  -- 20261698000000: o rateio do cupom é por LINHA, cada uma arredondada uma vez, e a soma das linhas pode ficar um centavo (ou poucos)
  -- longe do que o pedido cobrou pelos itens: devolver o pedido INTEIRO devolvia R$ 159,69 de R$ 159,70 pagos. Quando esta devolução leva
  -- TODAS as unidades que ainda restam de TODAS as linhas (as outras devoluções que valem, mais esta, cobrem o pedido; o que a lojista
  -- marcou "Não veio" não conta, igual a v_ja lá em cima), a diferença entre o pago pelos itens depois do cupom (v_cupom_num) e a soma das
  -- linhas inteiras (a mesma conta do laço, com a quantidade toda) entra no valor, e a soma de todas as devoluções do pedido fecha no total.
  -- Só fecha quando os itens somam o subtotal do pedido (dado que não bate fica como era). Devolução parcial não passa por aqui.
  SELECT NOT EXISTS (
           SELECT 1 FROM public.marketplace_order_items oi
            WHERE oi.order_id = v_o.id
              AND oi.quantity > COALESCE((
                    SELECT sum(di.quantidade)
                      FROM public.devolucao_itens di JOIN public.devolucoes d ON d.id = di.devolucao_id
                     WHERE di.order_item_id = oi.id
                       AND d.status NOT IN ('recusada', 'cancelada', 'reprovada')
                       AND di.condicao IS DISTINCT FROM 'ausente'), 0)
         )
    INTO v_fecha_o_pedido;
  IF v_fecha_o_pedido AND v_o.subtotal > 0 THEN
    SELECT round(v_cupom_num, 2) - COALESCE(sum(round(oi.price * v_cupom_num * oi.quantity / v_cupom_den, 2)), 0),
           COALESCE(sum(oi.price * oi.quantity), 0)
      INTO v_ajuste, v_soma_dos_itens
      FROM public.marketplace_order_items oi
     WHERE oi.order_id = v_o.id;
    IF round(v_soma_dos_itens, 2) = round(v_o.subtotal, 2) THEN
      v_valor := GREATEST(v_valor + v_ajuste, 0);
    END IF;
  END IF;

`;

Deno.test("1698: avaliarFase0 nao recusa o par migration+rollback", () => {
  const res = avaliarFase0({
    sqlMigration: migration,
    sqlRollback: rollback,
    temRollback: true,
  });
  assert.equal(
    res.recusado,
    false,
    `motivos: ${(res.motivos || []).join("; ")}`,
  );
});

Deno.test("1698: nenhum arquivo do par abre ou fecha transacao de nivel superior; os dois tem lock_timeout antes do pre-voo; LF", () => {
  for (const sql of [migration, rollback]) {
    assert.deepEqual(detectarTransacaoExplicita(removerRuido(sql)).achados, []);
    const iLock = sql.indexOf("SET LOCAL lock_timeout = '5s';");
    assert.ok(iLock >= 0 && iLock < sql.indexOf("DO $preflight"));
  }
  for (const n of [NOME, `rollback-manual-${NOME}`])
    assert.ok(
      !Deno.readTextFileSync(new URL(`supabase/migrations/${n}`, DIR)).includes(
        "\r",
      ),
      n,
    );
});

Deno.test("1698: os md5 conhecidos sao os dos corpos REAIS: o vigente (20261684000000) e o novo", () => {
  assert.equal(md5(VIGENTE.corpo), H.vigente);
  assert.equal(md5(NOVA.corpo), H.novo);
});

Deno.test("1698: o corpo novo e o vigente com SO os dois blocos declarados (o ajuste antes da trava de arredondamento) e todo o resto igual", () => {
  let esperado = NOVA.def;
  for (const bloco of [BLOCO_DECLARE, BLOCO_AJUSTE]) {
    assert.equal(
      esperado.split(bloco).length - 1,
      1,
      "bloco sem alvo unico no corpo novo",
    );
    esperado = esperado.replace(bloco, "");
  }
  assert.equal(
    esperado,
    VIGENTE.def,
    "tirados os dois blocos, volta ao corpo da 1684 byte a byte",
  );
  // O ajuste vem DEPOIS do laco que soma as linhas e ANTES da trava LEAST (que continua valendo) e do frete de ida.
  const iLaco = NOVA.corpo.indexOf("END LOOP;\n\n  -- 20261698000000");
  const iAjuste = NOVA.corpo.indexOf(
    "v_valor := GREATEST(v_valor + v_ajuste, 0);",
  );
  const iTrava = NOVA.corpo.indexOf(
    "v_valor := LEAST(v_valor, GREATEST(round(v_o.subtotal - COALESCE(v_o.discount, 0), 2), 0));",
  );
  const iFrete = NOVA.corpo.indexOf("v_frete := COALESCE(v_o.shipping, 0);");
  assert.ok(
    iLaco > 0 && iLaco < iAjuste && iAjuste < iTrava && iTrava < iFrete,
  );
  // O valor por unidade gravado no item e o reembolso real (limitado ao saldo) nao mudam.
  assert.ok(
    NOVA.corpo.includes(
      "v_valor_unit := round(v_oi.price * v_fator_desconto, 2);",
    ),
  );
  // A cobertura usa o MESMO criterio de v_ja: o que nao veio e as devolucoes recusadas, canceladas ou reprovadas nao contam.
  assert.equal(
    NOVA.corpo.split("AND di.condicao IS DISTINCT FROM 'ausente'").length - 1,
    3,
  );
  assert.equal(
    NOVA.corpo.split("d.status NOT IN ('recusada', 'cancelada', 'reprovada')")
      .length - 1,
    2,
  );
});

Deno.test("1698: so aditiva: fora do corpo, nada de DROP, ALTER, GRANT, REVOKE nem escrita; pre-voo antes e conferencia depois", () => {
  const fora = removerRuido(migration.replace(NOVA.def, ""));
  assert.doesNotMatch(
    fora,
    /\b(DROP|ALTER|TRUNCATE|GRANT|REVOKE|INSERT INTO|DELETE FROM|UPDATE public|COMMENT ON)\b/i,
  );
  const codigo = migration
    .split("\n")
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
  assert.equal(codigo.split("CREATE OR REPLACE FUNCTION").length - 1, 1);
  assert.ok(
    codigo.indexOf("$preflight_20261698$") <
      codigo.indexOf("CREATE OR REPLACE FUNCTION"),
  );
  assert.ok(
    codigo.indexOf("CREATE OR REPLACE FUNCTION") <
      codigo.indexOf("$conferencia_20261698$"),
  );
  // O corpo novo so LE (o ajuste e' conta; nenhuma tabela nova e' escrita alem do que o corpo vigente ja escreve).
  assert.equal(
    NOVA.corpo.split("INSERT INTO").length,
    VIGENTE.corpo.split("INSERT INTO").length,
  );
  assert.equal(
    NOVA.corpo.split("UPDATE public.").length,
    VIGENTE.corpo.split("UPDATE public.").length,
  );
});

Deno.test("1698: o rollback devolve o corpo da 20261684000000 BYTE A BYTE, aceita (desta, vigente) e confere o vigente depois", () => {
  const doRollback = definicaoDe(rollback);
  assert.equal(doRollback.def, VIGENTE.def);
  assert.equal(md5(doRollback.corpo), H.vigente);
  assert.ok(
    rollback.includes(`v_hash NOT IN ('${H.vigente}', '${H.novo}')`),
    "o pre-voo do rollback aceita o corpo desta e o vigente (rodar duas vezes)",
  );
  assert.ok(
    rollback.includes(`IS DISTINCT FROM '${H.vigente}'`),
    "a conferencia do rollback exige o vigente",
  );
  assert.equal(
    removerRuido(rollback).split("CREATE OR REPLACE FUNCTION").length - 1,
    1,
  );
});

Deno.test("1698: o pre-voo cita (vigente, desta), recusa por conteudo, atributos e ACL; a conferencia fotografa os atributos", () => {
  assert.ok(migration.includes(`v_hash NOT IN ('${H.vigente}', '${H.novo}')`));
  assert.ok(migration.includes(`IS DISTINCT FROM '${H.novo}'`));
  for (const marca of [
    "B1_BASELINE_DIVERGENT: corpo vivo de solicitar_devolucao",
    "B1_BASELINE_DIVERGENT: atributos de solicitar_devolucao",
    "B1_BASELINE_DIVERGENT: ACL de solicitar_devolucao",
    "ikcous.solicitar_devolucao16980_atributos",
    "(to_jsonb(p) - 'prosrc') = current_setting(",
  ])
    assert.ok(migration.includes(marca), `falta ${marca}`);
});

Deno.test("1698: scripts/db-apply.cjs tem entrada NOVA, e cada marcador aparece o numero de vezes declarado no corpo novo", () => {
  const { VERIFICACOES } = require("../scripts/db-apply.cjs");
  const entrada = new Map(Object.entries(VERIFICACOES)).get(NOME);
  assert.ok(entrada, "sem entrada em VERIFICACOES o apply nao confere o corpo");
  assert.equal(entrada.length, 1);
  assert.equal(entrada[0].funcao, "solicitar_devolucao");
  for (const m of entrada[0].esperado)
    assert.equal(
      NOVA.corpo.split(m.texto).length - 1,
      m.vezes,
      `marcador: ${m.texto}`,
    );
});

Deno.test("1698: publicacao: lote de apply normal 250a/250b, rol fechado (4 linhas), cita os md5 certos, registrado nos workflows e na lista de rol fechado", () => {
  const canais = JSON.parse(lerRepo("scripts/frota/canais-de-backend.json"));
  const lote = canais.provasDeObjetos.filter((p) => p.versoes.includes(VERSAO));
  assert.equal(lote.length, 1, "UM lote para a 20261698000000");
  assert.deepEqual(lote[0].versoes, [VERSAO]);
  assert.equal(lote[0].consulta, A);
  assert.equal(lote[0].ausenciaConfirmadaPor, B);
  assert.ok(!("backfillLedger" in lote[0]) && !("nuncaAplicar" in lote[0]));
  const a = lerRepo(`scripts/publicacao/consultas/${A}.sql`);
  const b = lerRepo(`scripts/publicacao/consultas/${B}.sql`);
  assert.ok(a.includes(`'${H.novo}'`) && !b.includes(`'${H.novo}'`));
  assert.ok(b.includes(`'${H.vigente}'`) && !a.includes(`'${H.vigente}'`));
  for (const sql of [a, b]) {
    assert.doesNotMatch(
      removerRuido(sql),
      /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|LOCK)\b/i,
    );
    assert.ok(sql.includes("md5(replace(p.prosrc, chr(13), ''))"));
    // So catalogo: nunca le pedido, devolucao nem item.
    assert.doesNotMatch(
      removerRuido(sql),
      /\bFROM\s+(public\.)?(marketplace_orders|marketplace_order_items|devolucoes|devolucao_itens)\b/i,
    );
  }
  const {
    ROL_FECHADO_POR_CONSULTA,
  } = require("../scripts/publicacao/conferir-banco.cjs");
  for (const [nome, sql] of [
    [A, a],
    [B, b],
  ]) {
    const rol = new Map(Object.entries(ROL_FECHADO_POR_CONSULTA)).get(nome);
    assert.equal(rol.length, 4, `${nome}: rol fechado de 4 linhas`);
    for (const item of rol)
      assert.ok(sql.includes(`'${item}'`), `${nome}: falta a linha ${item}`);
  }
  for (const wf of [
    ".github/workflows/conferir-banco-da-loja.yml",
    ".github/workflows/rpc-ci.yml",
  ])
    for (const nome of [A, B])
      assert.ok(lerRepo(wf).includes(nome), `${wf} nao registra ${nome}`);
  const liberacao = lerRepo("scripts/frota/publicar-release.mjs");
  assert.ok(liberacao.includes(`"${A}"`) && liberacao.includes(`"${B}"`));
  const rpc = lerRepo(".github/workflows/rpc-ci.yml");
  const prova =
    "tests/banco/a-devolucao-inteira-devolve-o-que-foi-pago-viva.cjs";
  assert.equal(
    rpc.split(prova).length - 1,
    1,
    "a prova tem UM passo no rpc-ci",
  );
  const textoDaProva = lerRepo(prova);
  for (const marca of ["comMutante(", "esperando", "(corrida)"])
    assert.ok(textoDaProva.includes(marca), `a prova viva perdeu ${marca}`);
});

Deno.test("1698: as fichas antigas que fixam o corpo de solicitar_devolucao aceitam o corpo novo como sucessor; as 'antes' nunca", () => {
  const dir = "scripts/publicacao/consultas/";
  const doNome = (prefixo) =>
    [...Deno.readDirSync(new URL(dir, DIR))]
      .map((e) => e.name)
      .find((n) => n.startsWith(prefixo));
  for (const prefixo of ["144a-", "157a-", "214a-", "229a-", "237a-"])
    assert.ok(
      lerRepo(dir + doNome(prefixo)).includes(H.novo),
      `${prefixo}: nao aceita o corpo da 1698 (ficaria 'nao' depois do apply)`,
    );
  for (const prefixo of ["144b-", "157b-", "214b-", "229b-", "237b-"]) {
    const nome = doNome(prefixo);
    if (nome)
      assert.ok(
        !lerRepo(dir + nome).includes(H.novo),
        `${prefixo}: o ANTES nunca aceita o corpo novo`,
      );
  }
});

Deno.test("1698: a cadeia de posteriores conhece a migration: o helper da 1684 a desfaz ANTES do rollback da 1684 e a reaplica depois", () => {
  const helper = lerRepo(
    "tests/banco/a-devolucao-inteira-devolve-o-que-foi-pago-posterior.cjs",
  );
  assert.ok(helper.includes(`"${NOME}"`));
  assert.ok(helper.includes(H.novo) && helper.includes(H.vigente));
  assert.ok(helper.includes("return false"), "repetir nao reaplica o rollback");
  const da1684 = lerRepo(
    "tests/banco/a-categoria-sem-troca-vale-a-da-compra-posterior.cjs",
  );
  const chamada = da1684.indexOf(
    "desfazerADevolucaoInteiraDevolveOPagoNaTransacao(",
  );
  assert.ok(chamada > 0, "o helper da 1684 nao desfaz a 1698 antes");
  assert.ok(chamada < da1684.indexOf("A_CATEGORIA_DA_COMPRA.noAr", chamada));
  assert.ok(
    da1684.indexOf("reaplicarADevolucaoInteiraDevolveOPagoNaTransacao(") >
      da1684.indexOf("async function reaplicarCategoriaDaCompraNaTransacao"),
    "a 1698 volta depois de a 1684 ser reaplicada",
  );
});
