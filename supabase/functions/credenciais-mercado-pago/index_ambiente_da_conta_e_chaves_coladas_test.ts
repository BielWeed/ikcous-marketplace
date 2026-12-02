// @ts-nocheck
/**
 * Caça por mutação (25/11/2026) em `credenciais-mercado-pago/index.ts` — as
 * chaves do Mercado Pago da loja (dinheiro). Depois de `index_test.ts`, ainda
 * sobreviviam defeitos de UMA linha:
 *
 *   * `classificarAmbienteDaConta`: o prefixo `TEST-` vale só no INÍCIO do
 *     token (um token de produção que contém `TEST-` no meio é produção); o
 *     apelido `TESTUSER<dígitos>` precisa casar por inteiro (`TESTUSER` sem
 *     dígito, com letra antes ou depois NÃO é conta de teste e a conta com
 *     tags normais continua sendo de produção);
 *   * `salvar`: a chave colada com espaço ou quebra de linha (o clipboard faz
 *     isso) é aparada antes de comparar com o token, validar o formato,
 *     cifrar e gravar na ficha pública; a chave de notificações com espaços é
 *     medida SEM os espaços (7 caracteres + espaços continuam curtos demais);
 *   * `faltasParaReceber`: a chave pública com espaço nas pontas não conta
 *     como falta (a mesma regra do `salvar`).
 *
 * Sem rede, sem banco, sem segredo: tudo com valores inventados.
 */
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";

const URL_SUPA_TESTE = "https://supa-fake.local";
const ID_ADMIN = "admin-limites-fixture";
const PUBLIC_KEY_FALSA = "APP_USR-11111111-1111-4111-8111-111111111111";
const TOKEN_FALSO = "APP_USR-token-fixture-teste";
const CHAVE_CIFRA_TESTE = btoa(
    String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 1)),
);

function respostaJson(corpo: unknown): Response {
    return new Response(JSON.stringify(corpo), {
        headers: { "Content-Type": "application/json" },
    });
}

// Mesmo molde de `index_chave_de_notificacoes_curta_test.ts`: a porta de admin
// cria seus próprios clients; só Auth e perfil são atendidos aqui.
const fetchAdminFalso: typeof fetch = (input) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    assertEquals(url.origin, URL_SUPA_TESTE);
    if (url.pathname === "/auth/v1/user") {
        return Promise.resolve(respostaJson({
            id: ID_ADMIN,
            email: "admin@fixture.invalid",
            aud: "authenticated",
            role: "authenticated",
            app_metadata: { provider: "email", role: "admin" },
        }));
    }
    assertEquals(url.pathname, "/rest/v1/profiles");
    return Promise.resolve(respostaJson({ id: ID_ADMIN, role: "admin" }));
};

const fetchNativo = globalThis.fetch;
globalThis.fetch = fetchAdminFalso;
const { handler, classificarAmbienteDaConta, faltasParaReceber } = await (async () => {
    try {
        return await import("./index.ts");
    } finally {
        globalThis.fetch = fetchNativo;
    }
})();

function prepararEnv(): () => void {
    const pares: Array<[string, string]> = [
        ["SUPABASE_URL", URL_SUPA_TESTE],
        ["SUPABASE_PUBLISHABLE_KEYS", JSON.stringify({ default: "anon-fixture" })],
        ["SUPABASE_SECRET_KEYS", JSON.stringify({ default: "service-fixture" })],
        ["MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA_TESTE],
        ["MP_SANDBOX_PAYER_EMAIL", ""],
    ];
    const anteriores = pares.map(([nome]) => [nome, Deno.env.get(nome)] as const);
    for (const [nome, valor] of pares) Deno.env.set(nome, valor);
    return () => {
        for (const [nome, anterior] of anteriores) {
            if (anterior === undefined) Deno.env.delete(nome);
            else Deno.env.set(nome, anterior);
        }
    };
}

function supabaseFalso() {
    const estado = {
        valor: null as string | null,
        loja: { pagamento_online: false, mp_public_key: null } as Record<string, unknown>,
        upserts: [] as unknown[],
        updatesLoja: [] as unknown[],
    };
    const appSettings = {
        select() { return this; },
        eq() { return this; },
        maybeSingle() {
            return Promise.resolve({
                data: estado.valor === null ? null : { value: estado.valor },
                error: null,
            });
        },
        upsert(linha: { value: string }) {
            estado.upserts.push(linha);
            estado.valor = linha.value;
            return Promise.resolve({ error: null });
        },
    };
    const storeConfig = {
        select() { return this; },
        eq() { return this; },
        maybeSingle() {
            return Promise.resolve({ data: { ...estado.loja }, error: null });
        },
        update(linha: Record<string, unknown>) {
            estado.updatesLoja.push({ ...linha });
            return {
                eq() {
                    return {
                        select() {
                            Object.assign(estado.loja, linha);
                            return Promise.resolve({ data: [{ id: 1 }], error: null });
                        },
                    };
                },
            };
        },
    };
    return {
        estado,
        cliente: {
            from(nome: string) {
                return nome === "app_settings" ? appSettings : storeConfig;
            },
            // Só a troca de conta (token novo sobre registro salvo) consulta a
            // fila de pagamentos em aberto; aqui ela está sempre vazia.
            rpc(nome: string) {
                assertEquals(nome, "pagamentos_a_reconciliar");
                return Promise.resolve({ data: [], error: null });
            },
        },
    };
}

function salvarCom(corpo: Record<string, unknown>, bancoJaUsado?: ReturnType<typeof supabaseFalso>) {
    // `bancoJaUsado`: repete o salvar em cima do que o salvar anterior gravou
    // (é assim que se testa "token já salvo").
    const { cliente, estado } = bancoJaUsado ?? supabaseFalso();
    const chamadasMp: Array<{ url: string; autorizacao: string | null }> = [];
    const buscar = (url: string, init?: RequestInit): Promise<Response> => {
        chamadasMp.push({ url, autorizacao: new Headers(init?.headers).get("Authorization") });
        return Promise.resolve(respostaJson({
            id: 123456,
            nickname: "Loja Fixture",
            email: "loja@fixture.invalid",
            tags: ["normal"],
            site_id: "MLB",
        }));
    };
    const chamar = () =>
        handler(
            new Request("http://local/credenciais-mercado-pago", {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-fixture" },
                body: JSON.stringify({ acao: "salvar", ...corpo }),
            }),
            { supabase: cliente, buscar, donoAtual: async () => ID_ADMIN },
        );
    return { chamar, estado, chamadasMp, banco: { cliente, estado } };
}

async function comAmbiente(fn: () => Promise<void>) {
    const desfazerEnv = prepararEnv();
    const fetchAnterior = globalThis.fetch;
    globalThis.fetch = fetchAdminFalso;
    try {
        await fn();
    } finally {
        globalThis.fetch = fetchAnterior;
        desfazerEnv();
    }
}

// ── ambiente da conta ─────────────────────────────────────────────────

Deno.test("classificarAmbienteDaConta - TEST- só vale no INÍCIO do token; no meio é produção", () => {
    const real = { tags: ["normal"], nickname: "Loja Real", email: "dono@fixture.invalid" };
    assertEquals(classificarAmbienteDaConta(real, "APP_USR-123-TEST-456"), "producao");
    assertEquals(classificarAmbienteDaConta(real, "xTEST-123"), "producao");
    assertEquals(classificarAmbienteDaConta(real, "TEST-123"), "teste");
    // sem tags e sem marca, o token com TEST- no meio continua sem sinal positivo
    assertEquals(classificarAmbienteDaConta({ nickname: "Loja Real" }, "APP_USR-123-TEST-456"), null);
})

Deno.test("classificarAmbienteDaConta - apelido TESTUSER<dígitos> casa por inteiro: sem dígito, com letra antes ou depois não é conta de teste", () => {
    const APP = "APP_USR-token-falso-de-teste-9999";
    // tags normais + apelido que NÃO é de teste = produção
    for (const apelido of ["testuser", "TESTUSER", "xTESTUSER123", "TESTUSER123x", "meu TESTUSER123", "TESTUSER 123"]) {
        assertEquals(
            classificarAmbienteDaConta({ tags: ["normal"], nickname: apelido, email: "a@fixture.invalid" }, APP),
            "producao",
            apelido,
        );
    }
    // com apelido de teste e tags normais: não prova produção (nem teste) = null
    for (const apelido of ["TESTUSER1", "testuser99", "TESTUSER123456"]) {
        assertEquals(
            classificarAmbienteDaConta({ tags: ["normal"], nickname: apelido, email: "a@fixture.invalid" }, APP),
            null,
            apelido,
        );
    }
})

// ── faltasParaReceber ──────────────────────────────────────────────────

Deno.test("faltasParaReceber - chave pública com espaço ou quebra de linha nas pontas NÃO é falta; chave com texto no meio é", () => {
    const base = {
        token_cifrado: "c",
        token_iv: "i",
        webhook_cifrado: "w",
        webhook_iv: "v",
        ultimo_teste: { quando: "x", conectado: true, mensagem: "ok", ambiente: null, conta: null },
    };
    assertEquals(faltasParaReceber({ ...base, public_key: PUBLIC_KEY_FALSA }), []);
    assertEquals(faltasParaReceber({ ...base, public_key: `  ${PUBLIC_KEY_FALSA}\n` }), []);
    assertEquals(faltasParaReceber({ ...base, public_key: `${PUBLIC_KEY_FALSA} x` }), ["public_key"]);
    assertEquals(faltasParaReceber({ ...base, public_key: `APP_USR-1111 1111-1111-4111-8111-111111111111` }), ["public_key"]);
})

Deno.test("faltasParaReceber - `conectado` só conta quando é o booleano true (texto 'true' e número 1 são falta)", () => {
    const base = {
        public_key: PUBLIC_KEY_FALSA,
        token_cifrado: "c",
        token_iv: "i",
        webhook_cifrado: "w",
        webhook_iv: "v",
    };
    for (const conectado of ["true", 1, "sim", null, undefined, 0, false]) {
        assertEquals(
            faltasParaReceber({ ...base, ultimo_teste: { conectado, ambiente: null } }),
            ["teste"],
            String(conectado),
        );
    }
    assertEquals(faltasParaReceber({ ...base, ultimo_teste: { conectado: true, ambiente: null } }), []);
})

// ── salvar com chave colada com espaço ───────────────────────────────────────

Deno.test("salvar - chave pública, token e chave de notificações coladas com espaço e quebra de linha são aparados antes de testar, cifrar e gravar na ficha", async () => {
    await comAmbiente(async () => {
        const { chamar, estado, chamadasMp } = salvarCom({
            public_key: `  ${PUBLIC_KEY_FALSA}\n`,
            access_token: `\t${TOKEN_FALSO}  `,
            webhook_secret: "  chave-de-notificacoes-fixture \n",
        });
        const resposta = await chamar();
        const corpo = await resposta.json();
        assertEquals(resposta.status, 200);
        assertEquals(corpo.public_key, PUBLIC_KEY_FALSA);
        // o Mercado Pago recebeu o token SEM os espaços
        assertEquals(chamadasMp, [{ url: "https://api.mercadopago.com/users/me", autorizacao: `Bearer ${TOKEN_FALSO}` }]);
        // a chave pública que dorme no banco e a da ficha pública estão aparadas
        assertEquals(JSON.parse(estado.valor!).public_key, PUBLIC_KEY_FALSA);
        assertEquals(estado.loja.mp_public_key, PUBLIC_KEY_FALSA);
        assertEquals(estado.loja.pagamento_online, true);
    });
});

Deno.test("salvar - chave pública igual ao token (um dos dois com espaço colado) é recusada sem consultar o Mercado Pago nem gravar", async () => {
    await comAmbiente(async () => {
        for (const corpo of [
            { public_key: `${TOKEN_FALSO}  `, access_token: TOKEN_FALSO },
            { public_key: TOKEN_FALSO, access_token: `\n${TOKEN_FALSO}` },
        ]) {
            const { chamar, estado, chamadasMp } = salvarCom(corpo);
            const resposta = await chamar();
            assertEquals(resposta.status, 400);
            assertEquals((await resposta.json()).erro, "A chave pública não pode ser o token secreto. Confira os campos.");
            assertEquals(chamadasMp, []);
            assertEquals(estado.upserts, []);
            assertEquals(estado.updatesLoja, []);
        }
    });
});

Deno.test("salvar - chave de notificações é medida SEM os espaços: 7 caracteres com espaço em volta continua curta demais", async () => {
    await comAmbiente(async () => {
        const { chamar, estado, chamadasMp } = salvarCom({
            public_key: PUBLIC_KEY_FALSA,
            access_token: TOKEN_FALSO,
            webhook_secret: "   abcdefg   ",
        });
        const resposta = await chamar();
        assertEquals(resposta.status, 400);
        assertEquals((await resposta.json()).erro, "A chave de notificações parece curta demais. Confira se copiou inteira.");
        assertEquals(chamadasMp, []);
        assertEquals(estado.upserts, []);
    });
});

// ── salvar com par de ambientes trocado (02/12/2026) ─────────────────────────
// O único par TEST- observado até hoje é Public Key TEST- com token TEST-; nunca
// vimos Public Key APP_USR- com token TEST-, e só esse par é recusado. A recusa
// é só de TEXTO. A direção contrária (Public Key TEST- + token
// APP_USR-) NÃO é recusada de propósito: não foi provada (pendência: medir o
// prefixo da Public Key de uma aplicação Orders), e duas chaves APP_USR- de
// contas diferentes não se distinguem e seguem passando.

const PUBLIC_KEY_TESTE = "TEST-22222222-2222-4222-8222-222222222222";
const TOKEN_TESTE = "TEST-token-fixture-teste";
const FRASE_PAR_TROCADO =
    "A chave pública e o token secreto não combinam: o token é de teste e a chave pública não. Copie os dois da MESMA tela do Mercado Pago.";

Deno.test("salvar - Public Key TEST- com token APP_USR- NOVO é ACEITA (200, grava, testa no MP): essa direção não foi provada inválida", async () => {
    await comAmbiente(async () => {
        const { chamar, estado, chamadasMp } = salvarCom({
            public_key: PUBLIC_KEY_TESTE,
            access_token: TOKEN_FALSO,
        });
        const resposta = await chamar();
        assertEquals(resposta.status, 200);
        assertEquals(estado.loja.mp_public_key, PUBLIC_KEY_TESTE);
        assertEquals(JSON.parse(estado.valor!).public_key, PUBLIC_KEY_TESTE);
        assertEquals(chamadasMp.length, 1);
    });
});

Deno.test("salvar - Public Key APP_USR- com token TEST- novo é recusada com a frase do par, sem consultar o MP nem gravar nada", async () => {
    await comAmbiente(async () => {
        const { chamar, estado, chamadasMp } = salvarCom({
            public_key: PUBLIC_KEY_FALSA,
            access_token: TOKEN_TESTE,
        });
        const resposta = await chamar();
        assertEquals(resposta.status, 400);
        assertEquals((await resposta.json()).erro, FRASE_PAR_TROCADO);
        assertEquals(chamadasMp, []);
        assertEquals(estado.upserts, []);
        assertEquals(estado.updatesLoja, []);
    });
});

Deno.test("salvar - só a Public Key TEST- trocada, com o token APP_USR- JÁ SALVO: ACEITA (200), como era antes", async () => {
    await comAmbiente(async () => {
        const primeiro = salvarCom({ public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO });
        assertEquals((await primeiro.chamar()).status, 200);

        const segundo = salvarCom({ public_key: PUBLIC_KEY_TESTE }, primeiro.banco);
        const resposta = await segundo.chamar();
        assertEquals(resposta.status, 200);
        assertEquals(primeiro.estado.loja.mp_public_key, PUBLIC_KEY_TESTE);
        assertEquals(JSON.parse(primeiro.estado.valor!).public_key, PUBLIC_KEY_TESTE);
    });
});

Deno.test("salvar - só a Public Key APP_USR- trocada, com o token TEST- já salvo: recusa, e o que estava salvo continua intacto", async () => {
    await comAmbiente(async () => {
        const primeiro = salvarCom({ public_key: PUBLIC_KEY_TESTE, access_token: TOKEN_TESTE });
        assertEquals((await primeiro.chamar()).status, 200);
        const salvoAntes = primeiro.estado.valor;
        const upsertsAntes = primeiro.estado.upserts.length;
        const updatesAntes = primeiro.estado.updatesLoja.length;
        const lojaAntes = { ...primeiro.estado.loja };

        const segundo = salvarCom({ public_key: PUBLIC_KEY_FALSA }, primeiro.banco);
        const resposta = await segundo.chamar();
        assertEquals(resposta.status, 400);
        assertEquals((await resposta.json()).erro, FRASE_PAR_TROCADO);
        assertEquals(segundo.chamadasMp, []);
        assertEquals(primeiro.estado.valor, salvoAntes);
        assertEquals(primeiro.estado.upserts.length, upsertsAntes);
        assertEquals(primeiro.estado.updatesLoja.length, updatesAntes);
        assertEquals(primeiro.estado.loja, lojaAntes);
    });
});

Deno.test("salvar - regressão: APP_USR-/APP_USR- e TEST-/TEST- seguem salvando (200), inclusive re-salvar a mesma chave de teste sem token novo", async () => {
    await comAmbiente(async () => {
        const producao = salvarCom({ public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO });
        assertEquals((await producao.chamar()).status, 200);

        const teste = salvarCom({ public_key: PUBLIC_KEY_TESTE, access_token: TOKEN_TESTE });
        assertEquals((await teste.chamar()).status, 200);
        assertEquals(teste.estado.loja.mp_public_key, PUBLIC_KEY_TESTE);

        // mesma Public Key de teste, token de teste já salvo (o campo do token fica vazio)
        const resalvar = salvarCom({ public_key: PUBLIC_KEY_TESTE }, teste.banco);
        assertEquals((await resalvar.chamar()).status, 200);
    });
});

Deno.test("salvar - token NOVO manda na comparação: Public Key TEST- + token TEST- novo passa mesmo com token APP_USR- velho salvo (a lojista está trocando de ambiente), e o contrário com token TEST- velho", async () => {
    await comAmbiente(async () => {
        const velho = salvarCom({ public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO });
        assertEquals((await velho.chamar()).status, 200);

        const troca = salvarCom({ public_key: PUBLIC_KEY_TESTE, access_token: TOKEN_TESTE }, velho.banco);
        const resposta = await troca.chamar();
        assertEquals(resposta.status, 200);
        assertEquals(velho.estado.loja.mp_public_key, PUBLIC_KEY_TESTE);

        // agora o salvo é TEST-/TEST-; Public Key APP_USR- com token APP_USR- NOVO
        // (voltando para produção) não é comparada com o token TEST- velho
        const volta = salvarCom({ public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO }, velho.banco);
        assertEquals((await volta.chamar()).status, 200);
        assertEquals(velho.estado.loja.mp_public_key, PUBLIC_KEY_FALSA);
    });
});

Deno.test("salvar - token salvo que o cofre não decifra NÃO barra pelo par: segue o caminho de antes (nunca vira a frase do par trocado)", async () => {
    await comAmbiente(async () => {
        // O token salvo é TEST-: se o cofre o lesse, a Public Key APP_USR- abaixo
        // seria recusada; ilegível, não há com o que comparar.
        const primeiro = salvarCom({ public_key: PUBLIC_KEY_TESTE, access_token: TOKEN_TESTE });
        assertEquals((await primeiro.chamar()).status, 200);
        // estraga o segredo guardado: o cofre não consegue mais abri-lo
        const registro = JSON.parse(primeiro.estado.valor!);
        registro.token_cifrado = "lixo-que-nao-e-base64-valido";
        primeiro.estado.valor = JSON.stringify(registro);

        const segundo = salvarCom({ public_key: PUBLIC_KEY_FALSA }, primeiro.banco);
        const resposta = await segundo.chamar();
        const corpo = await resposta.json();
        assertEquals(corpo.erro === FRASE_PAR_TROCADO, false);
    });
});

Deno.test("salvar - chave pública igual ao token continua com a frase de antes (vem antes da checagem do par)", async () => {
    await comAmbiente(async () => {
        const { chamar } = salvarCom({ public_key: PUBLIC_KEY_TESTE, access_token: PUBLIC_KEY_TESTE });
        const resposta = await chamar();
        assertEquals(resposta.status, 400);
        assertEquals((await resposta.json()).erro, "A chave pública não pode ser o token secreto. Confira os campos.");
    });
});

Deno.test("salvar - chave pública malformada com token TEST- recebe a frase de copiar a chave pública, não a do par (o formato vem antes da checagem do par)", async () => {
    const FRASE_COPIE_A_CHAVE_PUBLICA =
        "Copie a chave pública (Public Key) no painel do Mercado Pago. Confira se não colou o token secreto.";
    await comAmbiente(async () => {
        // Cada uma NÃO começa com TEST-, então a checagem do par também as pegaria: só a ordem decide qual frase sai.
        for (const malformada of ["APP_USR-curta", "chave-que-nao-e-do-mp", `${PUBLIC_KEY_FALSA}-sobra`]) {
            const { chamar, estado, chamadasMp } = salvarCom({
                public_key: malformada,
                access_token: TOKEN_TESTE,
            });
            const resposta = await chamar();
            assertEquals(resposta.status, 400, malformada);
            assertEquals((await resposta.json()).erro, FRASE_COPIE_A_CHAVE_PUBLICA, malformada);
            assertEquals(chamadasMp, [], malformada);
            assertEquals(estado.upserts, [], malformada);
            assertEquals(estado.updatesLoja, [], malformada);
        }
    });
});

Deno.test("salvar - chave pública só de espaços é 'cole a chave'; token com texto antes do APP_USR- é recusado", async () => {
    await comAmbiente(async () => {
        const vazia = salvarCom({ public_key: "   \n ", access_token: TOKEN_FALSO });
        const r1 = await vazia.chamar();
        assertEquals(r1.status, 400);
        assertEquals((await r1.json()).erro, "Cole a Public Key do Mercado Pago.");
        assertEquals(vazia.estado.upserts, []);

        const tokenRuim = salvarCom({ public_key: PUBLIC_KEY_FALSA, access_token: `chave: ${TOKEN_FALSO}` });
        const r2 = await tokenRuim.chamar();
        assertEquals(r2.status, 400);
        assertEquals(tokenRuim.chamadasMp, []);
        assertEquals(tokenRuim.estado.upserts, []);
    });
});
