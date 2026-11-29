"use strict";

/**
 * Prova VIVA da 20261687000000 (o nome completo de quem avalia/pergunta so o painel le): anon e authenticated perdem o SELECT
 * de public_profiles.full_name e ficam com id, avatar_url, created_at, cover_url e nome_publico.
 *
 *  CLIENTE    a cliente logada A nao le o full_name da autora B (42501 no SELECT, no `*` e no filtro/ordem por full_name);
 *             le id, nome publico e foto da B, e o embed do app (avaliacao/pergunta + nome publico) segue igual.
 *  VISITANTE  anon: 42501 no full_name; id/nome_publico respondem sem erro (zero linhas, a RLS); a vitrine segue abreviada.
 *  DONA       a propria cliente le o nome dela onde o app le (profiles).
 *  PAINEL     o admin atual segue lendo o nome completo pelas RPCs do dono (avaliacoes, perguntas, busca da media) e profiles.
 *  CONTROLE   sem a migration (rollback) a cliente A le o nome completo da B: o vazamento; os perfis que ja existiam nao mudam.
 *  ACL        rollback = ACL de fabrica byte a byte; reaplicar, CRLF e rollback repetido dao o mesmo estado.
 *  PRE-VOO    coluna desconhecida, PUBLIC, estado parcial, papel so com SELECT e full_name devolvido por coluna recusam; grant
 *             de outro grantor faz a conferencia recusar. Nada fica escrito.
 *  FICHAS     240b/240a no antes e no depois, e cada sabotagem cai na linha certa.
 *  CATALOGO   nenhum leitor de public_profiles roda como quem chama: so as duas views do dono e funcoes SECURITY DEFINER.
 *
 * Somente o clone descartavel do rodar-isolado.cjs (o banco ja migrado = DEPOIS). Cada prova termina em ROLLBACK.
 */

const P = require("./prova-de-objeto-novo.cjs");
const { assert, prova } = P;

const NOME = "20261687000000_o_nome_completo_so_o_painel_le.sql";
const A = "240a-conferir-o-nome-completo-so-o-painel-le-aplicado";
const B = "240b-antes-o-nome-completo-so-o-painel-le-base-vigente";
const ID = (n) => `b1687000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CLIENTE = ID(1);
const AUTORA = ID(2);
const ADMIN = ID(3);
const PRODUTO = ID(4);
const REVIEW = ID(5);
const PERGUNTA = ID(6);
const NOME_COMPLETO = "Bia Souza Lima";
const NOME_PUBLICO = "Bia L.";
const FOTO = "https://fixture.invalid/r1687-bia.png";

const q = async (sql, args) => (await P.conexao().query(sql, args)).rows;
const migration = () => P.lerMigration(NOME);
const rollback = () => P.lerMigration(`rollback-manual-${NOME}`);

async function semear() {
  // Fabrica do Supabase que o provisionar.cjs nao emula (so nesta transacao).
  await q(
    "GRANT USAGE ON SCHEMA auth, extensions TO anon, authenticated, service_role",
  );
  for (const [id, papel] of [
    [CLIENTE, "customer"],
    [AUTORA, "customer"],
    [ADMIN, "admin"],
  ]) {
    await q(
      "INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1::uuid, $1::text || '@r1687.fixture.invalid', jsonb_build_object('role', $2::text))",
      [id, papel],
    );
  }
  await q(
    `INSERT INTO public.profiles (id, full_name, avatar_url, role) VALUES
       ($1, 'Ana Clara Ficticia', NULL, 'customer'), ($2, $4, $5, 'customer'), ($3, 'Dona Ficticia', NULL, 'admin')`,
    [CLIENTE, AUTORA, ADMIN, NOME_COMPLETO, FOTO],
  );
  await q(
    "INSERT INTO public.produtos (id, nome, preco_venda, estoque, ativo) VALUES ($1, 'Produto r1687', 10, 5, true)",
    [PRODUTO],
  );
  await q(
    "INSERT INTO public.reviews (id, product_id, user_id, rating, comment, status) VALUES ($1, $2, $3, 5, 'avaliacao ficticia', 'publicada')",
    [REVIEW, PRODUTO, AUTORA],
  );
  await q(
    "INSERT INTO public.questions (id, product_id, user_id, question) VALUES ($1, $2, $3, 'Tem em azul?')",
    [PERGUNTA, PRODUTO, AUTORA],
  );
}

const como = (papel, uid, sql, params = []) =>
  P.tentar(papel, sql, params, { uid });
const recusou = (r, contexto) => {
  assert.equal(r.codigo, "42501", `${contexto}: ${JSON.stringify(r)}`);
  assert.match(r.erro, /permission denied/i, contexto);
};
const leu = (r, contexto) => {
  assert.equal(r.codigo, undefined, `${contexto}: ${r.erro}`);
  return r.linhas;
};
const NOME_DA_AUTORA =
  "SELECT full_name FROM public.public_profiles WHERE id = $1";

/** A ACL de public_profiles: tabela e cada coluna, como texto (byte a byte). */
const acl = async () => ({
  tabela: (
    await q(
      "SELECT relacl::text AS a FROM pg_class WHERE oid = 'public.public_profiles'::regclass",
    )
  )[0].a,
  colunas: await q(
    `SELECT attname::text AS c, attacl::text AS a FROM pg_attribute
      WHERE attrelid = 'public.public_profiles'::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
  ),
});
const perfis = async () =>
  (
    await q(
      "SELECT coalesce(md5(string_agg(p::text, '|' ORDER BY p.id)), '') AS h, count(*)::int AS n FROM public.public_profiles p",
    )
  )[0];

/** Roda `fn` com `sql` aplicado num savepoint e desfaz (a sabotagem nunca vaza para a proxima). */
async function sabotado(sql, fn) {
  await q("SAVEPOINT sabotagem");
  try {
    await q(sql);
    return await fn();
  } finally {
    await q("ROLLBACK TO SAVEPOINT sabotagem");
    await q("RELEASE SAVEPOINT sabotagem");
  }
}

prova(
  "a cliente logada nao le o nome completo de quem avaliou (SELECT, * e filtro); nome publico, foto e o embed do app seguem",
  () =>
    P.emTransacao(async () => {
      await semear();
      recusou(
        await como("authenticated", CLIENTE, NOME_DA_AUTORA, [AUTORA]),
        "full_name direto",
      );
      recusou(
        await como(
          "authenticated",
          CLIENTE,
          "SELECT * FROM public.public_profiles",
        ),
        "select=*",
      );
      recusou(
        await como(
          "authenticated",
          CLIENTE,
          "SELECT id FROM public.public_profiles WHERE full_name ILIKE 'Bia%'",
        ),
        "filtro por full_name",
      );
      recusou(
        await como(
          "authenticated",
          CLIENTE,
          "SELECT id FROM public.public_profiles ORDER BY full_name",
        ),
        "ordem por full_name",
      );
      recusou(
        await como(
          "authenticated",
          CLIENTE,
          `SELECT r.id, pp.full_name FROM public.reviews r
             LEFT JOIN public.public_profiles pp ON pp.id = r.user_id WHERE r.id = $1`,
          [REVIEW],
        ),
        "embed pedindo full_name",
      );
      assert.deepEqual(
        leu(
          await como(
            "authenticated",
            CLIENTE,
            "SELECT id, nome_publico, avatar_url, (created_at IS NOT NULL) AS tem_data, cover_url FROM public.public_profiles WHERE id = $1",
            [AUTORA],
          ),
          "colunas publicas",
        ),
        [
          {
            id: AUTORA,
            nome_publico: NOME_PUBLICO,
            avatar_url: FOTO,
            tem_data: true,
            cover_url: null,
          },
        ],
      );
      // O que o app pede: user:public_profiles(nome_publico, avatar_url) em reviews e em questions.
      assert.deepEqual(
        leu(
          await como(
            "authenticated",
            CLIENTE,
            `SELECT 'r' AS k, r.id, pp.nome_publico, pp.avatar_url FROM public.reviews r
               LEFT JOIN public.public_profiles pp ON pp.id = r.user_id WHERE r.id = $1
             UNION ALL
             SELECT 'q', qu.id, pp.nome_publico, pp.avatar_url FROM public.questions qu
               LEFT JOIN public.public_profiles pp ON pp.id = qu.user_id WHERE qu.id = $2`,
            [REVIEW, PERGUNTA],
          ),
          "embed do app",
        ),
        [
          { k: "r", id: REVIEW, nome_publico: NOME_PUBLICO, avatar_url: FOTO },
          {
            k: "q",
            id: PERGUNTA,
            nome_publico: NOME_PUBLICO,
            avatar_url: FOTO,
          },
        ],
      );
      // A busca do app (useReviews/useQuestions) filtra por nome_publico.
      assert.deepEqual(
        leu(
          await como(
            "authenticated",
            CLIENTE,
            "SELECT id FROM public.public_profiles WHERE nome_publico ILIKE '%Bia%'",
          ),
          "busca por nome publico",
        ),
        [{ id: AUTORA }],
      );
    }),
);

prova(
  "o visitante: 42501 no full_name; id e nome publico sem erro (zero linhas pela RLS); a vitrine segue abreviada e com a foto",
  () =>
    P.emTransacao(async () => {
      await semear();
      recusou(
        await como("anon", "", NOME_DA_AUTORA, [AUTORA]),
        "anon full_name",
      );
      recusou(
        await como("anon", "", "SELECT * FROM public.public_profiles"),
        "anon *",
      );
      assert.deepEqual(
        leu(
          await como(
            "anon",
            "",
            "SELECT id, nome_publico, avatar_url FROM public.public_profiles",
          ),
          "anon colunas publicas",
        ),
        [],
      );
      assert.deepEqual(
        leu(
          await como(
            "anon",
            "",
            `SELECT author_name, author_avatar_url FROM public.vw_reviews_public WHERE id = $1
             UNION ALL
             SELECT author_name, author_avatar_url FROM public.vw_questions_public WHERE id = $2`,
            [REVIEW, PERGUNTA],
          ),
          "vitrine",
        ),
        [
          { author_name: NOME_PUBLICO, author_avatar_url: FOTO },
          { author_name: NOME_PUBLICO, author_avatar_url: FOTO },
        ],
      );
    }),
);

prova(
  "a propria cliente le o nome completo onde o app le (profiles) e o nome publico dela em public_profiles",
  () =>
    P.emTransacao(async () => {
      await semear();
      assert.deepEqual(
        leu(
          await como(
            "authenticated",
            AUTORA,
            "SELECT full_name FROM public.profiles WHERE id = $1",
            [AUTORA],
          ),
          "profiles da dona",
        ),
        [{ full_name: NOME_COMPLETO }],
      );
      assert.deepEqual(
        leu(
          await como(
            "authenticated",
            AUTORA,
            "SELECT nome_publico FROM public.public_profiles WHERE id = $1",
            [AUTORA],
          ),
          "nome publico da dona",
        ),
        [{ nome_publico: NOME_PUBLICO }],
      );
      recusou(
        await como("authenticated", AUTORA, NOME_DA_AUTORA, [AUTORA]),
        "dona em public_profiles",
      );
    }),
);

prova(
  "o painel (admin atual) segue lendo o nome completo pelas RPCs do dono e por profiles; a service_role tambem",
  () =>
    P.emTransacao(async () => {
      await semear();
      const [{ r: avaliacoes }] = leu(
        await como(
          "authenticated",
          ADMIN,
          "SELECT public.get_admin_reviews_paged('', 'all', 0, 50, 'todas') AS r",
        ),
        "get_admin_reviews_paged",
      );
      assert.deepEqual(
        avaliacoes.data.filter((l) => l.id === REVIEW).map((l) => l.user),
        [{ full_name: NOME_COMPLETO }],
      );
      const [{ r: perguntas }] = leu(
        await como(
          "authenticated",
          ADMIN,
          "SELECT public.get_admin_questions_paged('', 'all', 0, 50) AS r",
        ),
        "get_admin_questions_paged",
      );
      assert.deepEqual(
        perguntas.data
          .filter((l) => l.id === PERGUNTA)
          .map((l) => l.user.full_name),
        [NOME_COMPLETO],
      );
      // get_reviews_metrics busca o autor por public_profiles.full_name, como o dono da funcao.
      const metricas = leu(
        await como(
          "authenticated",
          ADMIN,
          "SELECT average_rating::float8 AS m FROM public.get_reviews_metrics('Souza Lima', NULL)",
        ),
        "get_reviews_metrics",
      );
      assert.deepEqual(metricas, [{ m: 5 }]);
      assert.deepEqual(
        leu(
          await como(
            "authenticated",
            ADMIN,
            "SELECT full_name FROM public.profiles WHERE id = $1",
            [AUTORA],
          ),
          "profiles pelo admin",
        ),
        [{ full_name: NOME_COMPLETO }],
      );
      // O painel nao le full_name em public_profiles: a recusa vale para o admin tambem.
      recusou(
        await como("authenticated", ADMIN, NOME_DA_AUTORA, [AUTORA]),
        "admin direto",
      );
      leu(
        await como("service_role", "", NOME_DA_AUTORA, [AUTORA]),
        "service_role",
      );
      const [{ sr }] = await q(
        "SELECT has_column_privilege('service_role', 'public.public_profiles', 'full_name', 'SELECT') AS sr",
      );
      assert.equal(sr, true);
    }),
);

prova(
  "controle: sem a migration a cliente A le o nome completo da B (o vazamento); os perfis que ja existiam nao mudam em nenhum sentido",
  () =>
    P.emTransacao(async () => {
      assert.equal(await P.aplicar(rollback()), null);
      await semear();
      const antes = await perfis();
      assert.ok(antes.n >= 3);
      assert.deepEqual(
        leu(
          await como("authenticated", CLIENTE, NOME_DA_AUTORA, [AUTORA]),
          "controle",
        ),
        [{ full_name: NOME_COMPLETO }],
      );
      assert.deepEqual(
        leu(await como("anon", "", NOME_DA_AUTORA, [AUTORA]), "controle anon"),
        [],
      );
      assert.equal(await P.aplicar(migration()), null);
      assert.deepEqual(await perfis(), antes);
      recusou(
        await como("authenticated", CLIENTE, NOME_DA_AUTORA, [AUTORA]),
        "depois",
      );
      recusou(await como("anon", "", NOME_DA_AUTORA, [AUTORA]), "depois anon");
      assert.equal(await P.aplicar(rollback()), null);
      assert.deepEqual(await perfis(), antes);
    }),
);

prova(
  "rollback devolve a ACL de fabrica byte a byte; reaplicar, CRLF e rollback repetido dao o mesmo estado",
  () =>
    P.emTransacao(async () => {
      const depois = await acl();
      assert.ok(
        depois.colunas.some((c) => c.c === "nome_publico" && c.a !== null),
        "o banco migrado ja tem o recorte",
      );
      assert.equal(await P.aplicar(migration()), null);
      assert.deepEqual(await acl(), depois, "reaplicar");
      assert.equal(await P.aplicar(P.emCRLF(migration())), null);
      assert.deepEqual(await acl(), depois, "CRLF");

      assert.equal(await P.aplicar(rollback()), null);
      const antes = await acl();
      assert.deepEqual(
        antes.colunas.filter((c) => c.a !== null),
        [],
        "sobrou grant de coluna",
      );
      // A mesma ACL que os privilegios de fabrica dao a uma tabela nova do mesmo dono.
      await q("CREATE TABLE public.zz_r1687_fabrica (id int)");
      const [{ a: fabrica }] = await q(
        "SELECT relacl::text AS a FROM pg_class WHERE oid = 'public.zz_r1687_fabrica'::regclass",
      );
      assert.equal(antes.tabela, fabrica);
      assert.equal(await P.aplicar(rollback()), null);
      assert.deepEqual(await acl(), antes, "rollback repetido e' no-op");
      assert.equal(await P.aplicar(P.emCRLF(rollback())), null);
      assert.deepEqual(await acl(), antes, "rollback CRLF");
      assert.equal(await P.aplicar(migration()), null);
      assert.deepEqual(await acl(), depois, "ida e volta");
    }),
);

prova(
  "pre-voo recusa estado divergente e a conferencia recusa grant de outro grantor, sem deixar nada escrito",
  () =>
    P.emTransacao(async () => {
      // Do estado DEPOIS: full_name devolvido por coluna nao e' nem o antes nem o depois.
      await sabotado(
        "GRANT SELECT (full_name) ON public.public_profiles TO authenticated",
        async () => {
          const antes = await acl();
          await P.recusa(
            migration(),
            /B1_BASELINE_DIVERGENT: os privilégios de leitura/,
          );
          assert.deepEqual(await acl(), antes);
        },
      );
      assert.equal(await P.aplicar(rollback()), null);
      const base = await acl();
      for (const [sql, padrao] of [
        [
          "ALTER TABLE public.public_profiles ADD COLUMN zz_r1687 text",
          /B1_BASELINE_DIVERGENT: colunas de public\.public_profiles/,
        ],
        [
          "GRANT SELECT ON public.public_profiles TO PUBLIC",
          /B1_BASELINE_DIVERGENT: PUBLIC/,
        ],
        [
          "REVOKE SELECT ON public.public_profiles FROM anon",
          /B1_BASELINE_DIVERGENT: os privilégios de leitura/,
        ],
        [
          "REVOKE ALL ON public.public_profiles FROM authenticated; GRANT SELECT ON public.public_profiles TO authenticated",
          /B1_BASELINE_DIVERGENT: authenticated não tem outro privilégio/,
        ],
      ]) {
        await sabotado(sql, async () => {
          const antes = await acl();
          await P.recusa(migration(), padrao);
          assert.deepEqual(await acl(), antes, sql);
        });
      }
      // Grant de outro grantor: o REVOKE do dono nao o alcanca e a conferencia recusa o apply inteiro.
      await sabotado(
        `CREATE ROLE zz_r1687_grantor NOLOGIN;
         GRANT SELECT ON public.public_profiles TO zz_r1687_grantor WITH GRANT OPTION;
         SET LOCAL ROLE zz_r1687_grantor;
         GRANT SELECT ON public.public_profiles TO authenticated;
         RESET ROLE;`,
        async () => {
          const antes = await acl();
          await P.recusa(
            migration(),
            /conferencia 20261687000000: authenticated ainda lê/,
          );
          assert.deepEqual(await acl(), antes);
        },
      );
      assert.deepEqual(await acl(), base);
    }),
);

prova(
  "fichas 240b/240a: o antes e o depois, e cada sabotagem cai na linha certa",
  () =>
    P.emTransacao(async () => {
      const MUDAM = [
        "public_profiles: SELECT da tabela inteira para anon e authenticated",
        "public_profiles: anon le full_name",
        "public_profiles: authenticated le full_name",
        "public_profiles: grants por coluna (quantos)",
      ].sort();
      assert.deepEqual(await P.consulta(A), []);
      assert.deepEqual(await P.consulta(B), MUDAM);
      for (const [sql, itens] of [
        [
          "GRANT SELECT (full_name) ON public.public_profiles TO authenticated",
          [
            "public_profiles: authenticated le full_name",
            "public_profiles: grants por coluna (quantos)",
          ],
        ],
        [
          "REVOKE SELECT (nome_publico) ON public.public_profiles FROM anon",
          [
            "public_profiles: anon e authenticated leem id, avatar_url, created_at, cover_url e nome_publico",
            "public_profiles: grants por coluna (quantos)",
          ],
        ],
        [
          "GRANT SELECT ON public.public_profiles TO anon",
          [
            "public_profiles: SELECT da tabela inteira para anon e authenticated",
            "public_profiles: anon le full_name",
          ],
        ],
        [
          "REVOKE SELECT ON public.public_profiles FROM service_role",
          ["public_profiles: service_role le a tabela inteira"],
        ],
        [
          "GRANT REFERENCES ON public.public_profiles TO PUBLIC",
          [
            "public_profiles: PUBLIC sem privilegio e anon/authenticated fora de pg_read_all_data",
          ],
        ],
      ]) {
        await sabotado(sql, async () =>
          assert.deepEqual(await P.consulta(A), [...itens].sort(), sql),
        );
      }
      assert.equal(await P.aplicar(rollback()), null);
      assert.deepEqual(await P.consulta(B), []);
      assert.deepEqual(await P.consulta(A), MUDAM);
      await sabotado(
        "GRANT SELECT (full_name) ON public.public_profiles TO anon",
        async () =>
          assert.deepEqual(await P.consulta(B), [
            "public_profiles: grants por coluna (quantos)",
          ]),
      );
      await sabotado(
        "ALTER TABLE public.public_profiles ADD COLUMN zz_r1687 text",
        async () =>
          assert.deepEqual(await P.consulta(B), [
            "public_profiles: RLS ligada e as 6 colunas conhecidas",
          ]),
      );
    }),
);

prova(
  "catalogo: nenhum leitor de public_profiles roda como quem chama — so as duas views do dono e funcoes SECURITY DEFINER",
  () =>
    P.emTransacao(async () => {
      // strpos, nao LIKE: no LIKE o `_` casa qualquer caractere e 'public_profiles' acharia 'public.profiles'.
      assert.deepEqual(
        await q(
          `SELECT p.oid::regprocedure::text AS f FROM pg_proc p
            WHERE p.pronamespace NOT IN ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
              AND strpos(lower(p.prosrc), 'public_profiles') > 0 AND NOT p.prosecdef ORDER BY 1`,
        ),
        [],
      );
      assert.deepEqual(
        await q(
          `SELECT DISTINCT v.relname::text AS v, v.reloptions::text AS o
             FROM pg_depend d
             JOIN pg_rewrite w ON w.oid = d.objid
             JOIN pg_class v ON v.oid = w.ev_class
            WHERE d.classid = 'pg_rewrite'::regclass AND d.refclassid = 'pg_class'::regclass
              AND d.refobjid = 'public.public_profiles'::regclass AND v.oid <> 'public.public_profiles'::regclass
            ORDER BY 1`,
        ),
        [
          { v: "vw_questions_public", o: null },
          { v: "vw_reviews_public", o: null },
        ],
      );
    }),
);

async function main() {
  await P.conectar();
  try {
    await P.executar("o nome completo so o painel le");
  } finally {
    await P.conexao().end();
  }
}

main().catch((erro) => P.falhar("FALHOU", erro.message));
