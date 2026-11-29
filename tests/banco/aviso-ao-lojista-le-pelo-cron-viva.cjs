"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { criarBancada } = require("./conferencia-de-banco-comum.cjs");

const { rodarProva } = criarBancada({
  prefixo: "p236",
  arquivo: "20261683000000_aviso_ao_lojista_le_pelo_cron.sql",
  a: "236a-conferir-aviso-ao-lojista-le-pelo-cron-aplicado",
  b: "236b-antes-aviso-ao-lojista-le-pelo-cron-base-vigente",
  titulo: "Leitura dos avisos do lojista pelo cron (236a/236b)",
});
const A = "236a-conferir-aviso-ao-lojista-le-pelo-cron-aplicado";
const B = "236b-antes-aviso-ao-lojista-le-pelo-cron-base-vigente";
const ROLLBACK = fs.readFileSync(
  require.resolve(
    "../../supabase/migrations/rollback-manual-20261683000000_aviso_ao_lojista_le_pelo_cron.sql",
  ),
  "utf8",
);
const LEITURA = `SELECT chave FROM public.avisos_ao_lojista
  WHERE enviado = true AND chave IN ('p236:entregue', 'p236:pendente')`;

rodarProva(
  async ({
    MIGRATION,
    usar,
    montarBase,
    emTransacao,
    consulta,
    tentar,
    item,
    marcar,
  }) => {
    const base = await montarBase();
    await usar(base, (c) =>
      emTransacao(c, async () => {
        // O provisionador simula o Supabase legado; retire só da tabela os grants
        // automáticos para reproduzir o projeto novo sem privilégios padrão.
        await c.query(
          "REVOKE ALL ON public.avisos_ao_lojista FROM service_role",
        );
        await c.query(`INSERT INTO public.avisos_ao_lojista (chave, enviado)
      VALUES ('p236:entregue', true), ('p236:pendente', false)`);
        const leitura = item(A, "service_role: leitura");
        await consulta(c, B);
        await consulta(c, A, [leitura]);
        assert.equal(await tentar(c, "service_role", LEITURA), "42501");

        await c.query(MIGRATION);
        await c.query(MIGRATION);
        await consulta(c, A);
        await consulta(c, B, [leitura]);
        await c.query("SET LOCAL ROLE service_role");
        assert.deepEqual((await c.query(LEITURA)).rows, [
          { chave: "p236:entregue" },
        ]);
        await c.query("RESET ROLE");

        for (const papel of ["anon", "authenticated"]) {
          assert.equal(await tentar(c, papel, LEITURA), "42501");
        }
        for (const sql of [
          "INSERT INTO public.avisos_ao_lojista (chave) VALUES ('p236:direto')",
          "UPDATE public.avisos_ao_lojista SET enviado = true WHERE chave = 'p236:pendente'",
          "DELETE FROM public.avisos_ao_lojista WHERE chave = 'p236:pendente'",
        ]) {
          assert.equal(await tentar(c, "service_role", sql), "42501");
        }
        await c.query("SET LOCAL ROLE service_role");
        assert.equal(
          (
            await c.query(
              "SELECT public.reservar_aviso_ao_lojista('p236:rpc') AS estado",
            )
          ).rows[0].estado,
          "reservado",
        );
        await c.query("RESET ROLE");

        await c.query(ROLLBACK);
        await consulta(c, B);
        assert.equal(await tentar(c, "service_role", LEITURA), "42501");
        assert.equal((await c.query(LEITURA)).rowCount, 1);
        marcar(
          "sem grants padrão: 42501 → SELECT apenas → 42501; RPC e aviso gravado preservados",
        );
      }),
    );
  },
);
