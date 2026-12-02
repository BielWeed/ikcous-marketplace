// @ts-nocheck
// Testes da edge credenciais-mercado-pago — peça 20 (14/09/2026). Padrão da
// casa (estornar-pagamento/calculate-shipping): handler exportado com costura
// de deps, NENHUMA rede real — a chamada ao MP é DUBLÊ aqui (a Restrição
// Global veda chamada real ao MP em teste; as chaves dos testes são FALSAS de
// mentira, legíveis — nunca uma chave real de ninguém).
//
// Afirmativas nomeadas:
//   C1  sem JWT -> 401
//   C2  JWT de cliente comum -> 401 (e NADA foi gravado)
//   C3  acao desconhecida -> 400
//   C4  salvar (primeira vez) -> 200; o que dorme em app_settings NÃO contém
//       o token em claro (cifrou); a resposta traz só MÁSCARA, nunca o token
//   C5  salvar sem env de cifra (MP_CHAVES_ENCRYPTION_KEY) -> 503 falha
//       FECHADA, nada gravado em claro
//   C6  testar com fluxo feliz -> o fetch do MP recebeu Bearer com o token
//       DECIFRADO (igual ao original); resposta { conectado: true, ambiente
//       "producao" } e último teste gravado; resposta NÃO contém o token
//   C7  testar com 401 do MP -> conectado false com recado amigável, e o
//       token NÃO aparece em nenhuma parte da resposta
//   C8  ler -> máscaras presentes, token/ciphertext ausentes da resposta
//   C9  salvar de novo SEM token (só Public Key) -> mantém o token antigo:
//       o teste seguinte ainda conecta com o MESMO token decifrado
//   C10 testar sem token salvo -> 409 com recado
//   C11 salvar com Access Token malformado -> 400, nada gravado
//   C12 trocar o token derruba o ultimo_teste antigo (ele falava da chave
//       anterior — recado velho com cara de novo é pior que nenhum)
//   C13 peça 27: testar SEM dublê injetado (o caminho que produção corre,
//       fetch global patcheado) CONECTA — reproduz o defeito em que o default
//       de `buscar` era o fetchComTempo cru (assinatura (fetchFn, url, init)),
//       chamado como (url, init): a URL virava "função" e todo testar caía no
//       catch de rede, mesmo com chave boa e internet boa
//   C14 rede caiu DE VERDADE no caminho de produção (fetch global rejeita) ->
//       recado de internet honesto, distinto do recado de chave recusada (C7),
//       e a falha fica gravada no ultimo_teste
//   C15 mp-3: salvar PUBLICA a Public Key na ficha da loja
//       (store_config.mp_public_key, id = 1) — sem isso o checkout do cliente
//       nunca mostra o PIX, por mais que a tela diga "salvo"
//   C16 mp-3: ficha da loja recusou o UPDATE -> erro EXPLÍCITO na resposta
//       (nunca "salvo" calado com a loja sem a chave)
//   C17 mp-3: ligar_pix sem teste conectado -> 409 e a ficha NÃO liga
//   C18 mp-3: ligar_pix depois de teste conectado -> ficha liga e o registro
//       guarda pix_ligado_em/pix_ligado_por (uid de QUEM ligou)
//   C19 mp-3: ligar_pix com chave de TESTE -> liga, mas com aviso de que não
//       entra dinheiro de verdade
//   C20 mp-3: desligar_pix sempre desliga; e `ler` conta a verdade da ficha
//       (pix_ligado / public_key_na_loja)
//   C21 mp-8: ligar_pix publica a Public Key no MESMO update que acende o
//       PIX — acender com a ficha sem chave é beco sem saída no checkout
//   C22 mp-8: ligar_pix com registro SEM Public Key válida -> 409 pedindo
//       para salvar a chave primeiro, e a ficha NÃO liga
//   C23 mp-8: salvar com credencial NOVA desliga o PIX aceso no mesmo update
//       (com aviso); re-salvar sem trocar credencial NÃO desliga
//   C24/C24b mp-8+mp-10: UPDATE da ficha que não achou a linha id = 1 (zero
//       linhas, sem error) é FALHA explícita: 500 no salvar (e NADA se salva
//       — nem ficha, nem registro) e 500 no ligar_pix sem acender; a partir
//       da mp-10 o recado certo é "fale com o suporte", nunca "tente de novo"
//   C25 mp-8: carimbo de auditoria falhou DEPOIS de acender -> 200 com
//       pix_ligado true e aviso; a auditoria nunca diz "falhou" com o PIX aceso
//   C26 mp-10: trocar SÓ a Public Key (Access Token vazio, sem mexer no
//       token) com o PIX aceso TAMBÉM desliga o PIX — prende a mutação
//       `trocouPublicKey = false`, que a suíte deixava passar até aqui
//   C27 mp-10: `salvar` grava a FICHA antes do REGISTRO — uma ficha que
//       recusa no meio de uma troca de credencial não pode deixar a
//       credencial NOVA gravada com o PIX ainda aceso na chave ANTIGA
//   C28 mp-10: dois avisos de `ligar_pix` juntos saem com pontuação entre
//       eles (a mensagem de chave de TESTE não terminava em ponto)
//   C30 (25/09/2026): `GET /users/me` do MP responde 200 SEM `live_mode` (é
//       o real: o endpoint não devolve esse campo) e, sem `tags` nem outra
//       marca, `ambiente` fica null e a mensagem NÃO afirma "de teste" nem
//       "de produção"
//   A1–A11 (14/10/2026): o ambiente sai das MARCAS da conta (`tags`, e-mail,
//       prefixo `TEST-`), não de `live_mode`. Conta de TESTE sem modo de
//       teste declarado -> aviso novo ("Essas chaves são de TESTE...") em
//       salvar (inclusive na 1ª gravação), testar e retomar, sem mudar
//       `pix_ligado`/`faltando`; com `MP_SANDBOX_PAYER_EMAIL` -> o aviso curto
//       de sempre; conta REAL em modo declarado -> aviso do e-mail de teste;
//       produção sem modo ou ambiente sem marca -> nenhum aviso; o e-mail do
//       `/users/me` nunca sai em resposta, registro nem log
//   C31 formas de pagamento por loja (25/09/2026, B2): desligar_pix numa loja
//       SEM nenhuma forma "na entrega" -> a trigger do invariante recusa
//       (LOJA_SEM_FORMA_DE_PAGAMENTO) e a edge devolve 409 com recado
//       amigável, NUNCA o 500 genérico; o PIX continua aceso
//   C33–C38 (30/09/2026): ligar_pix sem a chave de assinatura do webhook da
//       PRÓPRIA loja -> 409 e nenhuma escrita; com a chave liga como antes;
//       salvar a chave depois do 409 destrava sem retestar; desligar_pix segue
//       livre; a MP_WEBHOOK_SECRET global não conta; registro legado/pela
//       metade (sem os campos ou sem o iv) também recusa
//   C32 formas de pagamento por loja (25/09/2026, B2): salvar com credencial
//       NOVA (desliga o PIX no mesmo update, mp-8) numa loja SEM nenhuma
//       forma "na entrega" -> mesma recusa, 409 com recado ESPECÍFICO de
//       troca de chave (mp-8 não relaxa: a credencial nova NÃO é gravada)
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";

// ── Costura de REDE para a porta de admin (verifyIsAdmin monta os PRÓPRIOS
// clients do supabase-js — a costura deps não os cobre). Mesma estratégia do
// estornar-pagamento: patch de globalThis.fetch ANTES do import dinâmico (o
// supabase-js captura a referência de fetch no carregamento) e reinstala o
// patch SÓ durante cada chamada de handler que passa pela porta.
const fetchNativo = globalThis.fetch;

const URL_SUPA_TESTE = "https://supa-fake.local";
const ID_ADMIN = "admin-1111-2222";
const ID_CLIENTE = "cliente-3333-4444";

// Chave de cifra dos testes: 32 bytes determinísticos em base64 — chave de
// MENTIRA, só para o AES rodar de verdade dentro do teste.
const CHAVE_CIFRA_TESTE = btoa(
    String.fromCharCode(
        ...Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256),
    ),
);

// Chaves FALSAS de mentira (legíveis de propósito — nada de chave real).
const PUBLIC_KEY_FALSA = "APP_USR-11111111-1111-4111-8111-111111111111";
const TOKEN_FALSO = "APP_USR-token-falso-de-teste-9999";
const TOKEN_FALSO_2 = "APP_USR-token-falso-de-teste-trocado-8888";
const WEBHOOK_FALSO = "segredo-falso-de-webhook-7777";

function respostaAdminFalsa(): Response {
    // Admin de verdade: o papel ATUAL nas duas fontes (app_metadata aqui e
    // profiles abaixo) — a porta exige as duas (`_shared/admin-atual.ts`).
    return new Response(
        JSON.stringify({
            id: ID_ADMIN,
            email: "admin@teste.local",
            aud: "authenticated",
            role: "authenticated",
            app_metadata: { provider: "email", role: "admin" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
    );
}

/**
 * Papel ATUAL nas duas fontes (mesma regra de `public.is_admin_atual()`):
 * `app_metadata.role` do usuário que o GET /user do Auth carrega do BANCO, e
 * `profiles.role`. Mesmo molde do teste da estornar-pagamento.
 */
function fetchPapeisFalso(papelNoAuth: string, papelNoPerfil: string) {
    return ((input: any) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("/auth/v1/user")) {
            return new Response(
                JSON.stringify({
                    id: ID_ADMIN,
                    email: "admin@teste.local",
                    aud: "authenticated",
                    role: "authenticated",
                    app_metadata: { provider: "email", role: papelNoAuth },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }
        if (url.includes("/rest/v1/profiles")) {
            return new Response(
                JSON.stringify({ id: ID_ADMIN, role: papelNoPerfil }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }
        return new Response(JSON.stringify({ message: "fora do roteiro" }), {
            status: 404,
        });
    }) as any;
}

const fetchAdminFalso = ((input: any) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/auth/v1/user")) return respostaAdminFalsa();
    if (url.includes("/rest/v1/profiles")) {
        return new Response(
            JSON.stringify({ id: ID_ADMIN, role: "admin" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        );
    }
    return new Response(JSON.stringify({ message: "fora do roteiro" }), {
        status: 404,
    });
}) as any;

const fetchClienteFalso = ((input: any) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/auth/v1/user")) {
        return new Response(
            JSON.stringify({
                id: ID_CLIENTE,
                email: "cliente@teste.local",
                aud: "authenticated",
                role: "authenticated",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        );
    }
    if (url.includes("/rest/v1/profiles")) {
        return new Response(
            JSON.stringify({ id: ID_CLIENTE, role: "customer" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        );
    }
    return new Response(JSON.stringify({ message: "fora do roteiro" }), {
        status: 404,
    });
}) as any;

globalThis.fetch = fetchAdminFalso;
const { handler: handlerSemDonoInjetado, faltasParaReceber, classificarAmbienteDaConta } =
    await import("./index.ts");
globalThis.fetch = fetchNativo;

// (24/11/2026) Quem MUDA as chaves é só o DONO da loja (`dono_da_loja`). Os
// testes antigos falam de OUTRA coisa (cifra, ficha, teste de conexão) e
// seguem como eram: numa loja SEM dono cadastrado (tabela vazia), onde
// qualquer admin age. O `handler` daqui já injeta isso; os testes do dono (D1…)
// usam `handlerSemDonoInjetado` com o `donoAtual` que querem.
const handler = (req: Request, deps: Record<string, unknown> = {}) =>
    handlerSemDonoInjetado(req, {
        donoAtual: async () => null,
        // As 2 tentativas que confirmam chave recusada (3 s) não esperam de verdade.
        esperar: async () => {},
        ...deps,
    });

async function comFetch(
    fetchFalso: any,
    executar: () => Promise<any>,
): Promise<any> {
    const anterior = globalThis.fetch;
    globalThis.fetch = fetchFalso;
    try {
        return await executar();
    } finally {
        globalThis.fetch = anterior;
    }
}

/** Env que a porta de admin precisa ANTES de qualquer client. */
function prepararEnv(extra: Record<string, string> = {}): () => void {
    const pares: Array<[string, string]> = [
        ["SUPABASE_URL", URL_SUPA_TESTE],
        ["SUPABASE_PUBLISHABLE_KEYS", JSON.stringify({ default: "anon-de-teste" })],
        ["SUPABASE_SECRET_KEYS", JSON.stringify({ default: "service-role-de-teste" })],
        ["MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA_TESTE],
        // Loja SEM modo de teste declarado, salvo quando o teste pede o
        // contrário em `extra` — o PC de quem desenvolve pode ter a variável
        // setada, e o resultado dos testes não pode depender disso.
        ["MP_SANDBOX_PAYER_EMAIL", ""],
        ...Object.entries(extra),
    ];
    // Pares (nome, valor antigo) de uma vez — sem acesso indexado
    // (`anteriores[i]`), que a catraca de segurança do eslint acusa.
    const anteriores = pares.map(
        ([chave]) => [chave, Deno.env.get(chave)] as const,
    );
    for (const [chave, valor] of pares) Deno.env.set(chave, valor);
    return () => {
        for (const [chave, anterior] of anteriores) {
            if (anterior === undefined) Deno.env.delete(chave);
            else Deno.env.set(chave, anterior);
        }
    };
}

/**
 * Dublê do client: app_settings (guarda o valor e expira o que gravou) E
 * store_config (a ficha da loja que o checkout do cliente lê — id = 1).
 * `falhaNaLoja` simula o UPDATE recusado pela ficha (na vida real, o trigger
 * dominio_publico_so_muda_pela_frota recusando quem não é service_role);
 * `lojaSemLinha` simula o UPDATE que não acha a linha id = 1 (sem error e sem
 * linha afetada — recusa silenciosa); `estado.falhaNoUpsert` liga em pleno
 * roteiro a falha do app_settings, para provar o carimbo de auditoria caindo
 * DEPOIS de a ficha já ter acendido o PIX; `estado.falhaNaLojaAgora` é a
 * MESMA recusa de `falhaNaLoja`, mas ligável NO MEIO do roteiro (C27), para
 * provar que uma ficha que só passa a recusar DEPOIS de já haver credencial
 * antiga funcionando não deixa a credencial NOVA gravada; `estado.lojaSemLinhaAgora`
 * é o mesmo, para `lojaSemLinha` (C24b: a linha id = 1 some SÓ a partir de um
 * ponto do roteiro, não desde o primeiro `salvar`).
 */
function supabaseFalso(
    opcoes: {
        falhaNaLoja?: boolean;
        lojaSemLinha?: boolean;
        /**
         * C31/C32 (formas de pagamento por loja, 25/09/2026): simula a
         * trigger `store_config_exige_forma_de_pagamento`
         * (migration 20261174000000) recusando o UPDATE — mesma forma de
         * `falhaNaLoja`, mensagem diferente. As duas nunca coexistem: cada
         * teste liga uma ou outra.
         */
        falhaSemFormaDePagamento?: boolean;
    } = {},
) {
    const estado = {
        valor: null as string | null,
        falhaNoUpsert: false,
        falhaNaLojaAgora: false,
        lojaSemLinhaAgora: false,
        // Quantos upserts em app_settings ainda passam (Infinity = todos):
        // permite encenar "a 1ª gravação do registro passa e a 2ª estoura"
        // (o carimbo de auditoria depois da ficha).
        upsertsPermitidos: Infinity as number,
        // Ordem em que as duas tabelas foram tocadas ("ficha" | "registro"),
        // para provar ficha ANTES do registro (mp-10).
        ordem: [] as string[],
        upserts: [] as any[],
        loja: {
            pagamento_online: false as boolean,
            mp_public_key: null as string | null,
        },
        updatesLoja: [] as any[],
    };
    const appSettings = {
        select() {
            return this;
        },
        eq() {
            return this;
        },
        maybeSingle() {
            return Promise.resolve({
                data: estado.valor ? { value: estado.valor } : null,
                error: null,
            });
        },
        upsert(linha: any) {
            if (
                estado.falhaNoUpsert ||
                estado.upserts.length >= estado.upsertsPermitidos
            ) {
                return Promise.resolve({
                    error: { message: "app_settings fora do ar" },
                });
            }
            estado.ordem.push("registro");
            estado.upserts.push(linha);
            estado.valor = linha.value;
            return Promise.resolve({ error: null });
        },
    };
    const storeConfig = {
        select() {
            return this;
        },
        eq() {
            return this;
        },
        maybeSingle() {
            return Promise.resolve({ data: { ...estado.loja }, error: null });
        },
        update(linha: any) {
            estado.updatesLoja.push(linha);
            estado.ordem.push("ficha");
            // A trigger real só recusa quando a linha FINAL fica sem forma
            // nenhuma — ou seja, ao DESLIGAR `pagamento_online`. Ligar, ou só
            // publicar a Public Key, nunca esbarra nela.
            const recusa = (opcoes.falhaNaLoja || estado.falhaNaLojaAgora)
                ? { message: "DOMINIO_PUBLICO_SO_MUDA_PELA_FROTA" }
                : opcoes.falhaSemFormaDePagamento &&
                        linha.pagamento_online === false
                ? { message: "LOJA_SEM_FORMA_DE_PAGAMENTO" }
                : null;
            const zeroLinha = opcoes.lojaSemLinha || estado.lojaSemLinhaAgora;
            if (!recusa && !zeroLinha) Object.assign(estado.loja, linha);
            // O PostgREST devolve as linhas afetadas só quando pedem `select`;
            // sem linha afetada, `data` volta VAZIO e `error` nulo — é essa
            // recusa silenciosa que `lojaSemLinha`/`lojaSemLinhaAgora` encena.
            const resultado = {
                error: recusa,
                data: recusa ? null : zeroLinha ? [] : [{ id: 1 }],
            };
            // `.update(...).eq('id', 1).select('id')` — e o `.eq()` continua
            // aguardável sozinho (cadeia curta dos testes C1–C20).
            const fimDaCadeia = {
                select: () => Promise.resolve(resultado),
                then: (ok: any, falhou: any) =>
                    Promise.resolve(resultado).then(ok, falhou),
            };
            return { eq: () => fimDaCadeia };
        },
    };
    return {
        cliente: {
            from: (nome: string) =>
                nome === "store_config" ? storeConfig : appSettings,
            // Fila da reconciliação VAZIA: nenhum pedido aguardando pagamento
            // na conta atual, então trocar de conta segue livre (a recusa com
            // fila cheia é coberta em index_troca_de_conta_com_pagamento_aberto_test.ts).
            rpc: (nome: string) => {
                assertEquals(nome, "pagamentos_a_reconciliar");
                return Promise.resolve({ data: [], error: null });
            },
        },
        estado,
    };
}

function requisicao(corpo: unknown): Request {
    return new Request("http://local/credenciais-mercado-pago", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer jwt-de-teste",
        },
        body: JSON.stringify(corpo),
    });
}

/**
 * O formato REAL do `GET /users/me` (medido no repro de 14/10/2026): o
 * endpoint NÃO devolve `live_mode`; quem diz se a conta é de teste são as
 * `tags` (lista, com "test_user"), o e-mail (`@testuser.com`) e o apelido
 * (`TESTUSER<dígitos>`). Conta de produção traz `tags` sem "test_user".
 */
function contaReal(nickname = "Loja Teste") {
    return {
        id: 123456,
        nickname,
        email: "dono.da.loja@minhaloja.com.br",
        tags: ["normal", "credit_card_prepaid"],
        site_id: "MLB",
    };
}

function contaDeTeste(nickname = "TESTUSER1234567890") {
    return {
        id: 987654,
        nickname,
        email: "test_user_1234567890@testuser.com",
        tags: ["normal", "test_user"],
        site_id: "MLB",
    };
}

/** Chamada do MP DUBLÊ que anota o header que recebeu. */
function buscarMpFalso(status: number, corpo: unknown) {
    const anotacoes: Array<{ url: string; bearer: string }> = [];
    const buscar = (async (url: any, init?: RequestInit) => {
        anotacoes.push({
            url: String(url),
            bearer: new Headers(init?.headers).get("Authorization") ?? "",
        });
        return new Response(JSON.stringify(corpo), {
            status,
            headers: { "Content-Type": "application/json" },
        });
    }) as any;
    return { buscar, anotacoes };
}

Deno.test("credenciais-mercado-pago", async (t) => {
    await t.step("C1 — sem JWT -> 401", async () => {
        const desfazerEnv = prepararEnv();
        try {
            const req = new Request("http://local/x", {
                method: "POST",
                body: JSON.stringify({ acao: "ler" }),
            });
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(req)
            );
            assertEquals(resposta.status, 401);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C2 — JWT de cliente comum -> 401 e nada gravado", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const resposta = await comFetch(fetchClienteFalso, () =>
                handler(requisicao({ acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO }), { supabase: cliente })
            );
            assertEquals(resposta.status, 401);
            assertEquals(estado.upserts.length, 0);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C3 — acao desconhecida -> 400", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente } = supabaseFalso();
        try {
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(requisicao({ acao: "apagar-tudo" }), { supabase: cliente })
            );
            assertEquals(resposta.status, 400);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C4 — salvar cifra o token e só devolve máscara", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                        webhook_secret: WEBHOOK_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.configurado, true);
            assertEquals(corpo.mascara_token, `••••${TOKEN_FALSO.slice(-4)}`);
            assertEquals(corpo.public_key, PUBLIC_KEY_FALSA);
            // Nada do segredo em claro nem na resposta...
            const textoResposta = JSON.stringify(corpo);
            assertEquals(textoResposta.includes(TOKEN_FALSO), false);
            // ...nem no que dorme no banco (cifrou).
            assertEquals(estado.valor!.includes(TOKEN_FALSO), false);
            assertEquals(estado.valor!.includes(WEBHOOK_FALSO), false);
            assertEquals(JSON.parse(estado.valor!).public_key, PUBLIC_KEY_FALSA);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C5 — sem env de cifra -> 503 fechado, nada gravado", async () => {
        const desfazerEnv = prepararEnv({ MP_CHAVES_ENCRYPTION_KEY: "" });
        const { cliente, estado } = supabaseFalso();
        try {
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            assertEquals(resposta.status, 503);
            assertEquals(estado.upserts.length, 0);
            const corpo = await resposta.json();
            assertEquals(corpo.erro.includes("cofre"), true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C6 — testar fala com o MP com o token DECIFRADO", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            // salva primeiro
            await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            const { buscar, anotacoes } = buscarMpFalso(200, contaReal("Loja Teste"));
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(requisicao({ acao: "testar" }), { supabase: cliente, buscar })
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.conectado, true);
            assertEquals(corpo.ambiente, "producao");
            assertEquals(corpo.conta, "Loja Teste");
            // O Bearer que o MP recebeu é o token ORIGINAL (decifrou certo)…
            assertEquals(anotacoes.length, 1);
            assertEquals(anotacoes[0].bearer, `Bearer ${TOKEN_FALSO}`);
            assertEquals(anotacoes[0].url, "https://api.mercadopago.com/users/me");
            // …e a resposta NUNCA carrega o token.
            assertEquals(JSON.stringify(corpo).includes(TOKEN_FALSO), false);
            // O último teste ficou gravado.
            const salvo = JSON.parse(estado.valor!);
            assertEquals(salvo.ultimo_teste.conectado, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C7 — MP recusa (401) -> recado amigável sem vazar nada", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente } = supabaseFalso();
        try {
            await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            const { buscar } = buscarMpFalso(401, { message: "invalid token" });
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(requisicao({ acao: "testar" }), { supabase: cliente, buscar })
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.conectado, false);
            assertEquals(corpo.mensagem.includes("recusou"), true);
            assertEquals(JSON.stringify(corpo).includes(TOKEN_FALSO), false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C8 — ler devolve máscaras, nunca o segredo", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente } = supabaseFalso();
        try {
            await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                        webhook_secret: WEBHOOK_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(requisicao({ acao: "ler" }), { supabase: cliente })
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.mascara_token.startsWith("••••"), true);
            assertEquals(corpo.mascara_webhook.startsWith("••••"), true);
            const texto = JSON.stringify(corpo);
            assertEquals(texto.includes(TOKEN_FALSO), false);
            assertEquals(texto.includes(WEBHOOK_FALSO), false);
            assertEquals(texto.includes("cifrado"), false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C9 — salvar sem token mantém o antigo (segue decifrando)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente } = supabaseFalso();
        try {
            await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            const respostaSalvar = await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({ acao: "salvar", public_key: "APP_USR-22222222-2222-4222-8222-222222222222" }),
                    // Mudou só a Public Key: o teste roda com o MESMO token e,
                    // sem resposta do MP (02/12/2026, D1), o salvar não grava
                    // nada. O MP responde aqui para o salvar valer.
                    { supabase: cliente, buscar: buscarMpFalso(200, contaReal()).buscar },
                )
            );
            assertEquals(respostaSalvar.status, 200);
            const { buscar, anotacoes } = buscarMpFalso(200, contaDeTeste());
            const respostaTeste = await comFetch(fetchAdminFalso, () =>
                handler(requisicao({ acao: "testar" }), { supabase: cliente, buscar })
            );
            const corpo = await respostaTeste.json();
            assertEquals(corpo.conectado, true);
            assertEquals(corpo.ambiente, "teste");
            assertEquals(anotacoes[0].bearer, `Bearer ${TOKEN_FALSO}`);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C10 — testar sem token salvo -> 409", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente } = supabaseFalso();
        try {
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(requisicao({ acao: "testar" }), { supabase: cliente })
            );
            assertEquals(resposta.status, 409);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C11 — Access Token malformado -> 400 e nada gravado", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: "chave-cola-pela-metade",
                    }),
                    { supabase: cliente },
                )
            );
            assertEquals(resposta.status, 400);
            assertEquals(estado.upserts.length, 0);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C12 — trocar o token substitui o último teste antigo pelo teste do token NOVO (feito na hora, no salvar)", async () => {
        // 30/09/2026 (liberação automática): antes, trocar o token só ZERAVA
        // o `ultimo_teste` (null) e deixava o lojista testar à mão. Agora o
        // salvar testa o token novo NA HORA — o "Velha" não fala mais desta
        // chave e é trocado pelo resultado do teste dela, nunca fica velho.
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            const { buscar } = buscarMpFalso(200, contaReal("Velha"));
            await comFetch(fetchAdminFalso, () =>
                handler(requisicao({ acao: "testar" }), { supabase: cliente, buscar })
            );
            assertEquals(JSON.parse(estado.valor!).ultimo_teste.conta, "Velha");
            // Troca o token: o teste do token novo roda dentro do salvar.
            const nova = buscarMpFalso(200, contaReal("Nova"));
            await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO_2,
                    }),
                    { supabase: cliente, buscar: nova.buscar },
                )
            );
            const salvo = JSON.parse(estado.valor!);
            assertEquals(salvo.ultimo_teste.conta, "Nova");
            assertEquals(nova.anotacoes.length, 1);
            assertEquals(nova.anotacoes[0].bearer, `Bearer ${TOKEN_FALSO_2}`);
            assertEquals(salvo.mascara_token, `••••${TOKEN_FALSO_2.slice(-4)}`);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C13 — testar SEM dublê injetado (caminho de produção) conecta", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        // Fetch global patcheado (a mesma costura que os testes usam para a
        // porta de admin): rotas do Supabase caem no dublê de admin, a rota do
        // MP é anotada e respondida — NENHUMA rede real. É o caminho que a
        // produção corre quando ninguém injeta `buscar` em deps.
        const chamadasMp: string[] = [];
        const fetchProducao = ((input: any, init?: any) => {
            const url = String(input instanceof Request ? input.url : input);
            if (url.includes("api.mercadopago.com")) {
                chamadasMp.push(url);
                return Promise.resolve(
                    new Response(
                        JSON.stringify(contaReal("Loja Real")),
                        { status: 200, headers: { "Content-Type": "application/json" } },
                    ),
                );
            }
            return fetchAdminFalso(input, init);
        }) as any;
        try {
            await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            // SEM `buscar` nas deps: o default da function é quem fala.
            const resposta = await comFetch(fetchProducao, () =>
                handler(requisicao({ acao: "testar" }), { supabase: cliente })
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.conectado, true);
            assertEquals(corpo.conta, "Loja Real");
            assertEquals(chamadasMp.length, 1);
            assertEquals(chamadasMp[0], "https://api.mercadopago.com/users/me");
            const salvo = JSON.parse(estado.valor!);
            assertEquals(salvo.ultimo_teste.conectado, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C14 — rede caiu de verdade (produção) -> recado de internet honesto", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        // O fetch global REJEITA para o MP (internet fora de verdade) e as
        // rotas do Supabase seguem no dublê de admin. Distinto do C7 (o MP
        // RESPONDEU recusando a chave): aqui nem chegou a haver resposta.
        const fetchSemRede = ((input: any, init?: any) => {
            const url = String(input instanceof Request ? input.url : input);
            if (url.includes("api.mercadopago.com")) {
                return Promise.reject(new TypeError("falha de rede simulada"));
            }
            return fetchAdminFalso(input, init);
        }) as any;
        try {
            await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            const valorAntes = estado.valor;
            const errosNoConsole: string[] = [];
            const consoleErrorOriginal = console.error;
            console.error = (...args: unknown[]) => {
                errosNoConsole.push(args.map((a) => String(a)).join(" "));
            };
            let resposta: Response;
            try {
                resposta = await comFetch(fetchSemRede, () =>
                    handler(requisicao({ acao: "testar" }), { supabase: cliente })
                );
            } finally {
                console.error = consoleErrorOriginal;
            }
            // 02/12/2026: "o Mercado Pago não respondeu" NÃO é "chave recusada"
            // e não grava nem desliga nada: 503 com o recado em `erro` (o
            // formato que a tela já mostra) e o registro exatamente como estava.
            assertEquals(resposta.status, 503);
            const corpo = await resposta.json();
            assertEquals(corpo.conectado, undefined);
            // A causa técnica (nome do erro e texto) sai da tela mas continua
            // nos registros do servidor, que é onde quem mantém a loja olha.
            const logDaCausa = errosNoConsole.join("\n");
            assertEquals(logDaCausa.includes("TypeError"), true);
            assertEquals(logDaCausa.includes("falha de rede simulada"), true);
            assertEquals(logDaCausa.includes(TOKEN_FALSO), false);
            // O recado diz QUEM falhou (o Mercado Pago não foi alcançado, não
            // a internet do lojista) e que o pagamento ficou como estava, em
            // português simples: sem nome de erro (TypeError), sem "API" e sem
            // apontar para os registros da function, que a lojista não tem onde
            // abrir. A causa técnica fica só no console.error do servidor.
            assertEquals(
                corpo.erro,
                "Não conseguimos falar com o Mercado Pago agora. Seu pagamento ficou como estava. Tente de novo em alguns minutos.",
            );
            assertEquals(corpo.erro.includes("TypeError"), false);
            assertEquals(corpo.erro.includes("API"), false);
            assertEquals(corpo.erro.includes("function"), false);
            assertEquals(corpo.erro.includes("registros"), false);
            assertEquals(corpo.erro.includes("Confira a internet"), false);
            // Nada gravado: o último teste é o de antes, e o token não aparece.
            assertEquals(JSON.stringify(corpo).includes(TOKEN_FALSO), false);
            assertEquals(estado.valor, valorAntes);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C15 — salvar publica a Public Key na ficha da loja", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            assertEquals(resposta.status, 200);
            // A ficha que o checkout do cliente lê recebeu a MESMA Public Key.
            assertEquals(estado.loja.mp_public_key, PUBLIC_KEY_FALSA);
            assertEquals(estado.updatesLoja.length, 1);
            assertEquals(estado.updatesLoja[0].mp_public_key, PUBLIC_KEY_FALSA);
            // Publicar a chave NÃO liga o PIX sozinho (isso é ligar_pix).
            assertEquals(estado.loja.pagamento_online, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C16 — ficha recusou o UPDATE -> erro explícito, nunca calado", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso({ falhaNaLoja: true });
        try {
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            assertEquals(resposta.status, 500);
            const corpo = await resposta.json();
            assertEquals(corpo.erro.includes("ficha da loja"), true);
            // O segredo continua sem aparecer nem nesse caminho de erro.
            assertEquals(JSON.stringify(corpo).includes(TOKEN_FALSO), false);
            assertEquals(estado.loja.mp_public_key, null);
        } finally {
            desfazerEnv();
        }
    });

    // ══════════════════════════════════════════════════════════════════════
    // LIBERAÇÃO AUTOMÁTICA (30/09/2026). Do C17 ao C38 abaixo, cada teste que
    // antes ligava o PIX à mão (`ligar_pix` depois de `testar`) foi reescrito
    // para o comportamento novo: as três chaves + teste de conexão que passou
    // LIGAM sozinhos, `ligar_pix` virou "retomar" e `desligar_pix` virou
    // "pausar". Os L1–L20 são os casos NOVOS (limite, dado que já existia,
    // recusa do invariante, falha no meio da gravação).
    // ══════════════════════════════════════════════════════════════════════
    const RECADO_SEM_CHAVE_DE_ASSINATURA =
        "Cole a Chave de notificações (assinatura secreta do webhook do Mercado Pago) e salve para voltar a receber pelo app — sem ela o cliente escolhe PIX e o pagamento é recusado no fim da compra.";
    const OK_PRODUCAO = contaReal("Loja Teste");
    const TRES_CHAVES = {
        acao: "salvar",
        public_key: PUBLIC_KEY_FALSA,
        access_token: TOKEN_FALSO,
        webhook_secret: WEBHOOK_FALSO,
    };

    /** Uma chamada ao handler, com a porta de admin e (opcional) o MP dublê. */
    function chamar(cliente: any, corpo: unknown, buscar?: any) {
        return comFetch(fetchAdminFalso, () =>
            handler(requisicao(corpo), {
                supabase: cliente,
                ...(buscar ? { buscar } : {}),
            })
        );
    }

    // Os tokens são os dublês já usados nesta suíte. Um UUID usado como
    // token falso prova a guarda de igualdade independentemente do formato.
    const PUBLICA_UUID = "APP_USR-00000000-0000-4000-8000-000000000001";
    const RECADO_TOKEN =
        "A chave pública não pode ser o token secreto. Confira os campos.";

    for (const [nome, novo, salvo, publica, recado] of [
        [
            "fora do formato público",
            TOKEN_FALSO_2,
            null,
            TOKEN_FALSO,
            "Copie a chave pública (Public Key) no painel do Mercado Pago. Confira se não colou o token secreto.",
        ],
        ["igual ao token novo", PUBLICA_UUID, null, PUBLICA_UUID, RECADO_TOKEN],
        ["igual ao token salvo", undefined, PUBLICA_UUID, PUBLICA_UUID, RECADO_TOKEN],
        [
            "igual ao token salvo durante troca",
            TOKEN_FALSO_2,
            PUBLICA_UUID,
            PUBLICA_UUID,
            RECADO_TOKEN,
        ],
    ] as const) {
        await t.step(`salvar rejeita chave pública ${nome} sem gravar nem ecoar a entrada`, async () => {
            const desfazerEnv = prepararEnv();
            try {
                const { cliente, estado } = supabaseFalso();
                const { buscar, anotacoes } = buscarMpFalso(200, OK_PRODUCAO);
                if (salvo) {
                    const inicial = await chamar(cliente, {
                        ...TRES_CHAVES,
                        access_token: salvo,
                    }, buscar);
                    assertEquals(inicial.status, 200);
                    estado.upserts.length = 0;
                    estado.updatesLoja.length = 0;
                    anotacoes.length = 0;
                }

                const resposta = await chamar(cliente, {
                    acao: "salvar",
                    public_key: publica,
                    access_token: novo,
                }, buscar);
                const texto = await resposta.text();
                assertEquals(resposta.status, 400);
                assertEquals(texto.includes(publica), false);
                assertEquals(JSON.parse(texto), { erro: recado });
                assertEquals(anotacoes.length, 0);
                assertEquals(estado.updatesLoja.length, 0);
                assertEquals(estado.upserts.length, 0);
            } finally {
                desfazerEnv();
            }
        });
    }

    for (const [publica, token] of [
        [PUBLICA_UUID, TOKEN_FALSO],
        // par de teste inteiro: Public Key TEST- com token APP_USR- é par trocado (recusado)
        ["TEST-ABCDEF01-2345-4567-8ABC-DEF012345678", "TEST-token-falso-de-teste-1234"],
    ]) {
        await t.step(`salvar aceita UUID com prefixo ${publica.split("-")[0]}`, async () => {
            const desfazerEnv = prepararEnv();
            try {
                const { cliente, estado } = supabaseFalso();
                const { buscar } = buscarMpFalso(200, OK_PRODUCAO);
                const resposta = await chamar(cliente, {
                    ...TRES_CHAVES,
                    public_key: publica,
                    access_token: token,
                }, buscar);
                assertEquals(resposta.status, 200);
                assertEquals(estado.loja.mp_public_key, publica);
            } finally {
                desfazerEnv();
            }
        });
    }

    await t.step("uma chave legada fora do formato público não volta em ler nem é republicada ao retomar", async () => {
        const desfazerEnv = prepararEnv();
        try {
            const { cliente, estado } = supabaseFalso();
            await lojaLigada(cliente);
            estado.valor = JSON.stringify({
                ...JSON.parse(estado.valor!),
                public_key: TOKEN_FALSO,
                pagamento_pausado: true,
            });
            estado.loja = { pagamento_online: false, mp_public_key: null };
            estado.updatesLoja.length = 0;

            const leitura = await chamar(cliente, { acao: "ler" });
            const corpo = await leitura.json();
            assertEquals(corpo.public_key, null);
            assertEquals(corpo.faltando.includes("public_key"), true);

            const retomar = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(retomar.status, 409);
            assertEquals(estado.updatesLoja.length, 0);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("falha ao salvar não repõe na ficha uma chave legada fora do formato público", async () => {
        const desfazerEnv = prepararEnv();
        try {
            const { cliente, estado } = supabaseFalso();
            const { buscar } = await lojaLigada(cliente);
            estado.loja.mp_public_key = TOKEN_FALSO;
            estado.falhaNoUpsert = true;

            const resposta = await chamar(cliente, {
                acao: "salvar",
                public_key: PUBLICA_UUID,
            }, buscar);
            const texto = await resposta.text();
            assertEquals(resposta.status, 500);
            assertEquals(estado.loja.mp_public_key, null);
            assertEquals(texto.includes(TOKEN_FALSO), false);
            assertEquals(JSON.parse(texto).erro.includes("retirada"), true);
        } finally {
            desfazerEnv();
        }
    });

    /** MP dublê que estoura como a rede de verdade (nem chega a haver resposta). */
    function buscarMpRede() {
        const anotacoes: Array<{ url: string; bearer: string }> = [];
        const buscar = (async (url: any, init?: RequestInit) => {
            anotacoes.push({
                url: String(url),
                bearer: new Headers(init?.headers).get("Authorization") ?? "",
            });
            throw new TypeError("falha de rede simulada");
        }) as any;
        return { buscar, anotacoes };
    }

    /** As três chaves + teste que passa: a loja liga SOZINHA. */
    async function lojaLigada(cliente: any, corpoExtra: Record<string, unknown> = {}) {
        const mp = buscarMpFalso(200, OK_PRODUCAO);
        const r = await chamar(cliente, { ...TRES_CHAVES, ...corpoExtra }, mp.buscar);
        assertEquals(r.status, 200);
        return mp;
    }

    /** Salva credenciais e testa (conectado), SEM a chave de notificações. */
    async function prepararLojaTestada(
        cliente: any,
        segredoDeWebhook?: string,
    ): Promise<void> {
        await comFetch(fetchAdminFalso, () =>
            handler(
                requisicao({
                    acao: "salvar",
                    public_key: PUBLIC_KEY_FALSA,
                    access_token: TOKEN_FALSO,
                    ...(segredoDeWebhook
                        ? { webhook_secret: segredoDeWebhook }
                        : {}),
                }),
                { supabase: cliente },
            )
        );
        const { buscar } = buscarMpFalso(200, OK_PRODUCAO);
        await comFetch(fetchAdminFalso, () =>
            handler(requisicao({ acao: "testar" }), { supabase: cliente, buscar })
        );
    }

    await t.step("C17 — ligar_pix (retomar) com o teste falhado -> 409 e ficha desligada, sem escrita", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            // As 3 chaves salvas, mas o teste do salvar foi recusado: só
            // falta o teste.
            const mp = buscarMpFalso(401, { message: "invalid token" });
            await chamar(cliente, TRES_CHAVES, mp.buscar);
            const upsertsAntes = estado.upserts.length;
            estado.updatesLoja.length = 0;

            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 409);
            const corpo = await resposta.json();
            assertEquals(
                corpo.erro.includes("Teste a conexão com sucesso para voltar a receber pelo app"),
                true,
            );
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.updatesLoja.length, 0);
            assertEquals(estado.upserts.length, upsertsAntes);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C18 — salvar as três chaves com teste que passa LIGA sozinho: ficha antes do registro, carimbo de quem ligou", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const mp = buscarMpFalso(200, OK_PRODUCAO);
            const resposta = await chamar(cliente, TRES_CHAVES, mp.buscar);
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.faltando, []);
            assertEquals(corpo.pausado, false);
            // Chave de produção: nada de aviso de dinheiro de mentira.
            assertEquals(corpo.aviso, undefined);
            assertEquals(corpo.ultimo_teste.conectado, true);
            // O teste rodou UMA vez, com o token NOVO em claro.
            assertEquals(mp.anotacoes.length, 1);
            assertEquals(mp.anotacoes[0].bearer, `Bearer ${TOKEN_FALSO}`);
            // Ficha: um update só, com as DUAS colunas juntas (nunca aceso sem
            // chave) — e a ficha vem ANTES do registro (ordem mp-10).
            assertEquals(estado.updatesLoja.length, 1);
            assertEquals(estado.updatesLoja[0].pagamento_online, true);
            assertEquals(estado.updatesLoja[0].mp_public_key, PUBLIC_KEY_FALSA);
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(estado.ordem, ["ficha", "registro"]);
            // Auditoria: quem ligou e quando, no registro.
            const salvo = JSON.parse(estado.valor!);
            assertEquals(salvo.pix_ligado_por, ID_ADMIN);
            assertEquals(typeof salvo.pix_ligado_em, "string");
            assertEquals(salvo.ultimo_teste.conectado, true);
            // O segredo nunca aparece na resposta.
            assertEquals(JSON.stringify(corpo).includes(TOKEN_FALSO), false);
            // E o carimbo sobrevive a um novo salvar (auditoria não some).
            await chamar(cliente, { acao: "salvar", public_key: PUBLIC_KEY_FALSA });
            assertEquals(JSON.parse(estado.valor!).pix_ligado_por, ID_ADMIN);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C19 — chave de TESTE em loja com MODO DE TESTE declarado liga, mas com aviso de que não entra dinheiro de verdade", async () => {
        // 14/10/2026: sem o modo declarado a chave de teste NÃO liga mais
        // (ver A1); o sandbox legítimo (IKCOUS de desenvolvimento) segue igual.
        const desfazerEnv = prepararEnv({
            MP_SANDBOX_PAYER_EMAIL: "pagador-de-teste@testuser.com",
        });
        const { cliente, estado } = supabaseFalso();
        try {
            const mp = buscarMpFalso(200, contaDeTeste());
            const resposta = await chamar(cliente, TRES_CHAVES, mp.buscar);
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.aviso.includes("TESTE"), true);
            assertEquals(estado.loja.pagamento_online, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C20 — desligar_pix (pausar) desliga e registra a pausa; ler conta a verdade da ficha", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            const corpoLigado = await (await chamar(cliente, { acao: "ler" })).json();
            assertEquals(corpoLigado.pix_ligado, true);
            assertEquals(corpoLigado.public_key_na_loja, true);
            assertEquals(corpoLigado.pausado, false);
            assertEquals(corpoLigado.faltando, []);

            const respostaPausar = await chamar(cliente, { acao: "desligar_pix" });
            assertEquals(respostaPausar.status, 200);
            const corpoPausar = await respostaPausar.json();
            assertEquals(corpoPausar.pix_ligado, false);
            assertEquals(corpoPausar.pausado, true);
            assertEquals(estado.loja.pagamento_online, false);
            // A pausa fica no registro, com quem pausou e quando.
            const salvo = JSON.parse(estado.valor!);
            assertEquals(salvo.pagamento_pausado, true);
            assertEquals(salvo.pausado_por, ID_ADMIN);
            assertEquals(typeof salvo.pausado_em, "string");
            // Pausar NÃO apaga o carimbo de quem ligou (auditoria).
            assertEquals(salvo.pix_ligado_por, ID_ADMIN);
            // Ficha ANTES do registro também ao pausar.
            assertEquals(estado.ordem.slice(-2), ["ficha", "registro"]);

            const lidoPausado = await (await chamar(cliente, { acao: "ler" })).json();
            assertEquals(lidoPausado.pausado, true);
            assertEquals(lidoPausado.pix_ligado, false);

            // Ficha com OUTRA Public Key (semeada por fora): `ler` acusa a
            // divergência em vez de dizer que está tudo certo.
            estado.loja.mp_public_key = "APP_USR-publica-de-outra-loja";
            const corpoDivergente = await (await chamar(cliente, { acao: "ler" })).json();
            assertEquals(corpoDivergente.pix_ligado, false);
            assertEquals(corpoDivergente.public_key_na_loja, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C31 — pausar numa loja sem forma na entrega -> 409 amigável, PIX continua aceso e a pausa NÃO fica gravada", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso({
            falhaSemFormaDePagamento: true,
        });
        try {
            // A loja já vendia só pelo app (PIX aceso, nenhuma forma na
            // entrega) — é EXATAMENTE o estado que a trigger protege.
            await lojaLigada(cliente);
            const registroAntes = estado.valor;
            const resposta = await chamar(cliente, { acao: "desligar_pix" });
            assertEquals(resposta.status, 409);
            const corpo = await resposta.json();
            assertEquals(
                corpo.erro,
                "Ligue ao menos uma forma de pagamento na entrega antes de desligar o PIX pelo app.",
            );
            // Nunca o recado genérico "tente de novo" — a lojista precisa
            // saber O QUE fazer (tentar de novo dá o MESMO erro).
            assertEquals(corpo.erro.includes("tente de novo"), false);
            // A recusa da trigger impede a mutação: o PIX continua aceso e
            // o registro NÃO ganhou pausa nenhuma (senão a tela diria
            // "Pausado" com o PIX vendendo, e o próximo teste o religaria).
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(estado.valor, registroAntes);
            assertEquals(JSON.parse(estado.valor!).pagamento_pausado ?? false, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C32 — salvar credencial nova que FALHA no teste, numa loja sem forma na entrega -> 409 com recado de troca de chave; mp-8 não relaxa", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso({
            falhaSemFormaDePagamento: true,
        });
        try {
            await lojaLigada(cliente);
            const registroAntes = estado.valor;
            const publicaAntes = estado.loja.mp_public_key;
            // O token novo NÃO passa no teste: o alvo passa a ser desligado,
            // e desligar esbarra no invariante.
            const mp = buscarMpFalso(401, { message: "invalid token" });
            const resposta = await chamar(
                cliente,
                { ...TRES_CHAVES, access_token: TOKEN_FALSO_2, public_key: "APP_USR-33333333-3333-4333-8333-333333333333" },
                mp.buscar,
            );
            assertEquals(resposta.status, 409);
            const corpo = await resposta.json();
            // O teste da chave nova FALHOU (recusada): o recado diz isso e
            // manda conferir o Access Token ANTES de mandar ligar forma na
            // entrega — a lojista pode só ter colado a chave errada.
            assertEquals(
                corpo.erro.startsWith(
                    "O teste de conexão com as chaves novas não passou: confira o Access Token.",
                ),
                true,
            );
            assertEquals(
                corpo.erro.endsWith(
                    "Ligue ao menos uma forma de pagamento na entrega antes de trocar as chaves do Mercado Pago.",
                ),
                true,
            );
            // mp-8 não relaxa: a credencial NOVA não fica gravada em lugar
            // nenhum (nem app_settings, nem a Public Key na ficha).
            assertEquals(estado.valor, registroAntes);
            assertEquals(estado.loja.mp_public_key, publicaAntes);
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(JSON.stringify(corpo).includes(TOKEN_FALSO_2), false);
        } finally {
            desfazerEnv();
        }
    });

    // ── C33–C38 (30/09/2026): o PIX só acende com a CHAVE DE ASSINATURA DO
    // WEBHOOK da própria loja salva. criar-pagamento já recusa PIX sem ela
    // (409 pixSemChaveDeAssinatura); acender o interruptor sem a chave é o
    // cliente escolher PIX e tomar erro no fim da compra.

    await t.step("C33 — retomar sem a chave de assinatura salva -> 409 com recado e NENHUMA escrita", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await prepararLojaTestada(cliente);
            const upsertsAntes = estado.upserts.length;
            estado.updatesLoja.length = 0;

            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 409);
            const corpo = await resposta.json();
            assertEquals(corpo.erro, RECADO_SEM_CHAVE_DE_ASSINATURA);
            // A recusa vem ANTES de qualquer escrita: nem a ficha (o
            // interruptor), nem o registro (a pausa / o carimbo).
            assertEquals(estado.updatesLoja.length, 0);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.upserts.length, upsertsAntes);
            assertEquals(
                JSON.parse(estado.valor!).pix_ligado_por ?? null,
                null,
            );
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C34 — as três chaves + teste que passa ligam sozinhas (no testar); retomar depois é idempotente", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await prepararLojaTestada(cliente, WEBHOOK_FALSO);
            // Ninguém chamou ligar_pix: o `testar` já ligou.
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(JSON.parse(estado.valor!).pix_ligado_por, ID_ADMIN);
            const upsertsAntes = estado.upserts.length;
            estado.updatesLoja.length = 0;

            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.pausado, false);
            // Já estava ligado e em sincronia com a ficha: nada a escrever
            // na ficha, e o carimbo de quem ligou não é regravado.
            assertEquals(estado.updatesLoja.length, 0);
            assertEquals(JSON.parse(estado.valor!).pix_ligado_por, ID_ADMIN);
            assertEquals(estado.upserts.length, upsertsAntes);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C35 — o caminho do recado funciona: salvar a chave de notificações (com o teste que passa) liga sozinho, sem botão", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await prepararLojaTestada(cliente);
            const recusada = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(recusada.status, 409);
            assertEquals(estado.loja.pagamento_online, false);

            // Chave de notificações NOVA = credencial nova = teste na hora.
            const mp = buscarMpFalso(200, OK_PRODUCAO);
            const salvou = await chamar(
                cliente,
                {
                    acao: "salvar",
                    public_key: PUBLIC_KEY_FALSA,
                    webhook_secret: WEBHOOK_FALSO,
                },
                mp.buscar,
            );
            assertEquals(salvou.status, 200);
            assertEquals((await salvou.json()).pix_ligado, true);
            assertEquals(estado.loja.pagamento_online, true);
            // O teste do salvar usou o token JÁ SALVO (decifrado): o lojista
            // não colou o token de novo.
            assertEquals(mp.anotacoes.length, 1);
            assertEquals(mp.anotacoes[0].bearer, `Bearer ${TOKEN_FALSO}`);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C36 — pausar continua permitido SEM a chave de assinatura (loja ligada antes desta regra)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await prepararLojaTestada(cliente);
            // PIX já aceso por fora (loja que ligou antes desta regra).
            estado.loja.pagamento_online = true;
            const resposta = await chamar(cliente, { acao: "desligar_pix" });
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.pausado, true);
            assertEquals(estado.loja.pagamento_online, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C37 — a chave GLOBAL do ambiente (MP_WEBHOOK_SECRET) não conta: só a da loja", async () => {
        const desfazerEnv = prepararEnv({
            MP_WEBHOOK_SECRET: "segredo-global-da-plataforma-1234",
        });
        const { cliente, estado } = supabaseFalso();
        try {
            await prepararLojaTestada(cliente);
            // Nem sozinho (no testar), nem por retomar.
            assertEquals(estado.loja.pagamento_online, false);
            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 409);
            assertEquals((await resposta.json()).erro, RECADO_SEM_CHAVE_DE_ASSINATURA);
            assertEquals(estado.loja.pagamento_online, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C38 — registro que já existia: sem os campos do webhook, ou só o cifrado sem o iv -> 409", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await prepararLojaTestada(cliente, WEBHOOK_FALSO);
            // A loja ligou sozinha; simulamos a ficha desligada para provar a
            // recusa do retomar (nada de acender com registro pela metade).
            estado.loja.pagamento_online = false;
            estado.updatesLoja.length = 0;

            // (a) Registro gravado ANTES de existir a chave de webhook: os
            // campos nem existem no JSON (não são null, são ausentes).
            const completo = JSON.parse(estado.valor!);
            const legado = { ...completo };
            delete legado.webhook_cifrado;
            delete legado.webhook_iv;
            delete legado.mascara_webhook;
            estado.valor = JSON.stringify(legado);
            const semCampos = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(semCampos.status, 409);

            // (b) Registro pela metade: cifrado sem o iv não decifra nada —
            // mesma noção de "tem chave" que o criar-pagamento usa.
            estado.valor = JSON.stringify({ ...completo, webhook_iv: null });
            const semIv = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(semIv.status, 409);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.updatesLoja.length, 0);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C21 — retomar publica a Public Key no MESMO update que acende o PIX", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            await chamar(cliente, { acao: "desligar_pix" });
            // A ficha ficou SEM a Public Key (restauração de backup, escrita
            // manual no banco): acender o PIX assim é beco sem saída no fim da
            // compra — o Payment Brick não sobe sem a chave.
            estado.loja.mp_public_key = null;
            estado.updatesLoja.length = 0;

            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.pausado, false);
            assertEquals(corpo.public_key_na_loja, true);
            // As DUAS colunas no MESMO update — nunca aceso sem chave.
            assertEquals(estado.updatesLoja.length, 1);
            assertEquals(estado.updatesLoja[0].pagamento_online, true);
            assertEquals(estado.updatesLoja[0].mp_public_key, PUBLIC_KEY_FALSA);
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(estado.loja.mp_public_key, PUBLIC_KEY_FALSA);
            // A pausa saiu do registro.
            const salvo = JSON.parse(estado.valor!);
            assertEquals(salvo.pagamento_pausado, false);
            assertEquals(salvo.pausado_em ?? null, null);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C22 — retomar sem Public Key válida no registro -> 409 e nada escrito", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await prepararLojaTestada(cliente);
            // Registro antigo (gravado antes desta regra) sem Public Key: o
            // teste conecta, mas não há o que publicar na ficha.
            const registroSemChave = JSON.parse(estado.valor!);
            registroSemChave.public_key = "";
            estado.valor = JSON.stringify(registroSemChave);
            estado.updatesLoja.length = 0;

            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 409);
            const corpo = await resposta.json();
            assertEquals(corpo.erro.includes("Public Key"), true);
            // Recusou ANTES de escrever: ficha intocada e PIX apagado.
            assertEquals(estado.updatesLoja.length, 0);
            assertEquals(estado.loja.pagamento_online, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C23 — salvar credencial nova que FALHA no teste desliga o PIX aceso (mesmo update); re-salvar igual não desliga", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            estado.updatesLoja.length = 0;

            // Token NOVO que o MP recusa: a credencial que o PIX aceso usava
            // não existe mais, e a nova não passou — ficar aceso é toda
            // tentativa de PIX morrendo no cliente.
            const recusado = buscarMpFalso(401, { message: "invalid token" });
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO_2 },
                recusado.buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_desligado, true);
            assertEquals(corpo.aviso.includes("Desliguei"), true);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.faltando, ["teste"]);
            assertEquals(corpo.ultimo_teste.conectado, false);
            // Desligou no MESMO update que publicou a chave.
            assertEquals(estado.updatesLoja.length, 1);
            assertEquals(estado.updatesLoja[0].pagamento_online, false);
            assertEquals(estado.updatesLoja[0].mp_public_key, PUBLIC_KEY_FALSA);
            assertEquals(estado.loja.pagamento_online, false);
            // O token novo ficou gravado (cifrado) com o teste que falhou.
            assertEquals(
                JSON.parse(estado.valor!).mascara_token,
                `••••${TOKEN_FALSO_2.slice(-4)}`,
            );

            // De volta ao ar com o token que passa (salvar de novo, é troca)…
            await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO },
                buscarMpFalso(200, OK_PRODUCAO).buscar,
            );
            assertEquals(estado.loja.pagamento_online, true);
            estado.updatesLoja.length = 0;

            // ...e re-salvar SEM trocar credencial (a tela manda o token vazio)
            // não pode derrubar o PIX de quem está vendendo.
            const reSalvar = await chamar(cliente, {
                acao: "salvar",
                public_key: PUBLIC_KEY_FALSA,
            });
            assertEquals(reSalvar.status, 200);
            const corpoReSalvar = await reSalvar.json();
            assertEquals(corpoReSalvar.pix_desligado, undefined);
            assertEquals(corpoReSalvar.pix_ligado, true);
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(estado.updatesLoja[0].pagamento_online, undefined);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C24b — retomar com a ficha sem a linha id = 1 também é falha explícita e honesta", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            await chamar(cliente, { acao: "desligar_pix" });
            // A linha id = 1 some ENTRE a pausa e o retomar (ex.: restauração
            // de backup) — o mesmo estado que C24 encena.
            estado.lojaSemLinhaAgora = true;
            const carimboAntes = JSON.parse(estado.valor!).pix_ligado_em;

            const respostaLigar = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(respostaLigar.status, 500);
            const corpoLigar = await respostaLigar.json();
            assertEquals(corpoLigar.pix_ligado, undefined);
            assertEquals(corpoLigar.erro.includes("não existe"), true);
            assertEquals(corpoLigar.erro.includes("suporte"), true);
            assertEquals(corpoLigar.erro.includes("Tente de novo"), false);
            // Nada acendeu — e o registro não carimbou um "ligou" que não ligou.
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(JSON.parse(estado.valor!).pix_ligado_em, carimboAntes);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C25 — carimbo de auditoria falhou com o PIX já aceso (retomar) -> 200 com aviso, nunca 'falhou'", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            await chamar(cliente, { acao: "desligar_pix" });
            // Retomar grava 2 vezes: (1) tira a pausa, (2) carimba quem
            // ligou. Só a 2ª (o carimbo) estoura, DEPOIS de a ficha acender.
            estado.upsertsPermitidos = estado.upserts.length + 1;

            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            // A verdade do estado é a ficha: dizer "não consegui" com o PIX
            // aceso faz o lojista tentar de novo achando que está desligado.
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.erro, undefined);
            assertEquals(corpo.aviso.includes("quem ligou"), true);
            assertEquals(estado.loja.pagamento_online, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C26 — trocar SÓ a Public Key (sem mexer no Access Token) é troca de credencial: testa na hora e, se falhar, desliga o PIX aceso", async () => {
        // Prende a mutação `trocouPublicKey = false`: com ela, este cenário
        // (token vazio no corpo — nenhuma troca de TOKEN) não testaria nada e
        // a loja ficaria vendendo com o Payment Brick de OUTRA conta sem uma
        // palavra ao lojista.
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            estado.updatesLoja.length = 0;

            const PUBLIC_KEY_TROCADA = "APP_USR-44444444-4444-4444-8444-444444444444";
            const mp = buscarMpFalso(401, { message: "invalid token" });
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_TROCADA },
                mp.buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            // O teste rodou, com o token JÁ SALVO (decifrado). T1 (02/12/2026):
            // a recusa só vale confirmada — o 401 se repete e são DUAS chamadas.
            assertEquals(mp.anotacoes.length, 2);
            assertEquals(mp.anotacoes[0].bearer, `Bearer ${TOKEN_FALSO}`);
            assertEquals(mp.anotacoes[1].bearer, `Bearer ${TOKEN_FALSO}`);
            assertEquals(corpo.pix_desligado, true);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.loja.mp_public_key, PUBLIC_KEY_TROCADA);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C27 — salvar grava a FICHA antes do REGISTRO: uma ficha que passa a recusar não troca a credencial de quem já vende", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            assertEquals(estado.loja.pagamento_online, true);
            const registroAntesDaFalha = estado.valor;

            // A partir de agora, todo UPDATE na ficha é recusado (trigger
            // dominio_publico_so_muda_pela_frota caído, por exemplo).
            estado.falhaNaLojaAgora = true;

            const PUBLIC_KEY_NOVA = "APP_USR-44444444-4444-4444-8444-444444444444";
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_NOVA, access_token: TOKEN_FALSO_2 },
                buscarMpFalso(200, OK_PRODUCAO).buscar,
            );
            assertEquals(resposta.status, 500);
            // A credencial ANTIGA — a que está vendendo de verdade — não foi
            // tocada: com a ordem trocada (registro ANTES da ficha), este
            // `estado.valor` já estaria com o token/mascara NOVOS mesmo a
            // ficha tendo recusado.
            assertEquals(estado.valor, registroAntesDaFalha);
            assertEquals(
                JSON.parse(estado.valor!).mascara_token,
                `••••${TOKEN_FALSO.slice(-4)}`,
            );
            // A ficha também não mudou: PIX segue aceso com a chave antiga.
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(estado.loja.mp_public_key, PUBLIC_KEY_FALSA);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C28 — os dois avisos (chave de TESTE + carimbo falhou) saem com pontuação entre eles (testar)", async () => {
        // Chave de SANDBOX (gera o primeiro aviso, que termina em "de
        // verdade" sem ponto) + app_settings fora do ar NA 2ª gravação (gera
        // o segundo, depois de a ficha já ter acendido): os DOIS avisos saem
        // juntos.
        // Loja que DECLAROU o modo de teste (sandbox legítimo): segue o
        // aviso curto de sempre, que termina sem ponto.
        const desfazerEnv = prepararEnv({
            MP_SANDBOX_PAYER_EMAIL: "pagador-de-teste@testuser.com",
        });
        const { cliente, estado } = supabaseFalso();
        try {
            // As 3 chaves salvas com teste que FALHOU (401): ficha apagada.
            await chamar(cliente, TRES_CHAVES, buscarMpFalso(401, { message: "x" }).buscar);
            assertEquals(estado.loja.pagamento_online, false);
            // `testar` grava 2 vezes ao ligar: o resultado do teste e o
            // carimbo. Só o carimbo (a 2ª) estoura.
            estado.upsertsPermitidos = estado.upserts.length + 1;

            const { buscar } = buscarMpFalso(200, contaDeTeste());
            const resposta = await chamar(cliente, { acao: "testar" }, buscar);
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, true);
            // A frase da chave de TESTE termina em "de verdade" (sem ponto
            // no código-fonte) — sem a normalização, o `join(" ")` colava a
            // frase seguinte direto nela.
            assertEquals(
                corpo.aviso.includes("de verdade. O PIX está ligado"),
                true,
            );
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C29 — gravarRegistro falha DEPOIS de a ficha já ter desligado o PIX: a ficha volta ao que era e o recado diz que nada mudou (R2)", async () => {
        // Ordem ficha-primeiro (C27): a ficha já apagou `pagamento_online`
        // quando o `app_settings` (o registro cifrado) estoura. O registro
        // antigo (a credencial que vendia) continua de pé; então a ficha é
        // DEVOLVIDA ao que era — antes (30/09) ela ficava desligada com um
        // recado "desliguei por segurança", e a loja parava de vender por
        // causa de uma escrita que nem valeu.
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            assertEquals(estado.loja.pagamento_online, true);
            const registroAntesDaFalha = estado.valor;

            // A partir de agora, todo upsert em app_settings estoura — no
            // MEIO do próximo `salvar`, depois de a ficha já ter escrito.
            estado.falhaNoUpsert = true;

            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: "APP_USR-44444444-4444-4444-8444-444444444444", access_token: TOKEN_FALSO_2 },
                buscarMpFalso(401, { message: "invalid token" }).buscar,
            );
            assertEquals(resposta.status, 500);
            const corpo = await resposta.json();
            assertEquals(corpo.erro.includes("Não salvei as chaves"), true);
            assertEquals(corpo.erro.includes("nada mudou"), true);
            // A ficha voltou: ligada e com a Public Key ANTIGA.
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(estado.loja.mp_public_key, PUBLIC_KEY_FALSA);
            // O registro (a credencial) NÃO trocou: gravarRegistro recusou.
            assertEquals(estado.valor, registroAntesDaFalha);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("R2 — Public Key nova, ficha já ligada, teste OK e o registro estoura: a ficha NÃO fica com a chave nova e o registro velho", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            const registroAntes = estado.valor;
            estado.falhaNoUpsert = true;
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: "APP_USR-44444444-4444-4444-8444-444444444444" },
                buscarMpFalso(200, OK_PRODUCAO).buscar,
            );
            assertEquals(resposta.status, 500);
            const corpo = await resposta.json();
            assertEquals(corpo.erro.includes("nada mudou"), true);
            // O PIX segue ligado (o teste passou, não houve mudança de
            // pagamento) e a Public Key da ficha é a de antes.
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(estado.loja.mp_public_key, PUBLIC_KEY_FALSA);
            assertEquals(estado.valor, registroAntes);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("R2b — a reversão da ficha também falha: 500 pede o suporte e não promete que nada mudou", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            estado.falhaNoUpsert = true;
            // A ficha aceita o 1º update (publicar a chave nova) e recusa o
            // 2º (a reversão).
            const original = cliente.from;
            let updates = 0;
            cliente.from = (nome: string) => {
                const tabela = original(nome);
                if (nome !== "store_config") return tabela;
                return {
                    ...tabela,
                    update: (linha: any) => {
                        updates++;
                        if (updates >= 2) {
                            const recusa = { error: { message: "banco fora" }, data: null };
                            return {
                                eq: () => ({
                                    select: () => Promise.resolve(recusa),
                                    then: (ok: any) => Promise.resolve(recusa).then(ok),
                                }),
                            };
                        }
                        return tabela.update(linha);
                    },
                };
            };
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: "APP_USR-44444444-4444-4444-8444-444444444444" },
                buscarMpFalso(200, OK_PRODUCAO).buscar,
            );
            assertEquals(resposta.status, 500);
            const corpo = await resposta.json();
            assertEquals(corpo.erro.includes("suporte"), true);
            assertEquals(corpo.erro.includes("nada mudou"), false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("R1a — pausa gravada ENTRE a leitura e a escrita do testar: o testar herda a pausa fresca e NÃO religa", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            // Enquanto o MP responde ao teste, o lojista aperta Pausar
            // (ficha apagada + pausa no registro).
            const buscar = (async () => {
                estado.loja.pagamento_online = false;
                const r = JSON.parse(estado.valor!);
                r.pagamento_pausado = true;
                r.pausado_em = "2026-09-30T12:00:00.000Z";
                r.pausado_por = ID_ADMIN;
                estado.valor = JSON.stringify(r);
                return new Response(JSON.stringify(OK_PRODUCAO), { status: 200 });
            }) as any;
            estado.updatesLoja.length = 0;
            const resposta = await chamar(cliente, { acao: "testar" }, buscar);
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pausado, true);
            assertEquals(corpo.pix_ligado, false);
            // A pausa sobreviveu à gravação do resultado do teste...
            const salvo = JSON.parse(estado.valor!);
            assertEquals(salvo.pagamento_pausado, true);
            assertEquals(salvo.pausado_por, ID_ADMIN);
            assertEquals(salvo.ultimo_teste.conectado, true);
            // ...e a ficha continua apagada (nenhum update ligou).
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.updatesLoja.some((u: any) => u.pagamento_online === true), false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("R1b — pausa gravada durante o teste do SALVAR: o salvar herda a pausa fresca e não liga", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            const buscar = (async () => {
                estado.loja.pagamento_online = false;
                const r = JSON.parse(estado.valor!);
                r.pagamento_pausado = true;
                r.pausado_em = "2026-09-30T12:00:00.000Z";
                r.pausado_por = ID_ADMIN;
                estado.valor = JSON.stringify(r);
                return new Response(JSON.stringify(OK_PRODUCAO), { status: 200 });
            }) as any;
            estado.updatesLoja.length = 0;
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO_2 },
                buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pausado, true);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(JSON.parse(estado.valor!).pagamento_pausado, true);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.updatesLoja.some((u: any) => u.pagamento_online === true), false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("Ra — a rede do teste caiu e a loja só vende pelo app: o 409 diz que tentar de novo pode resolver", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso({ falhaSemFormaDePagamento: true });
        try {
            await lojaLigada(cliente);
            const resposta = await chamar(
                cliente,
                { ...TRES_CHAVES, access_token: TOKEN_FALSO_2 },
                buscarMpRede().buscar,
            );
            assertEquals(resposta.status, 409);
            const corpo = await resposta.json();
            assertEquals(corpo.erro.includes("tentar de novo pode resolver"), true);
            assertEquals(corpo.erro.includes("Ligue ao menos uma forma de pagamento na entrega"), true);
            assertEquals(estado.loja.pagamento_online, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("Rb — `testou` na resposta do salvar diz se o MP foi chamado (re-salvar igual: false)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente } = supabaseFalso();
        try {
            const primeira = await (await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, OK_PRODUCAO).buscar)).json();
            assertEquals(primeira.testou, true);
            const reSalvar = await (await chamar(cliente, { acao: "salvar", public_key: PUBLIC_KEY_FALSA })).json();
            assertEquals(reSalvar.testou, false);
        } finally {
            desfazerEnv();
        }
    });

    // ══════════════════════════════════════════════════════════════════════
    // CASOS NOVOS DA LIBERAÇÃO AUTOMÁTICA
    // ══════════════════════════════════════════════════════════════════════

    await t.step("L1 — sem a chave de notificações NÃO liga, mesmo com o teste que passou (a ficha só recebe a Public Key)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const mp = buscarMpFalso(200, OK_PRODUCAO);
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO },
                mp.buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.faltando, ["chave_notificacoes"]);
            assertEquals(corpo.ultimo_teste.conectado, true);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.updatesLoja.length, 1);
            assertEquals(Object.keys(estado.updatesLoja[0]), ["mp_public_key"]);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L2 — teste recusado (401) NÃO liga: o resultado fica gravado e o aviso diz o que fazer", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const mp = buscarMpFalso(401, { message: "invalid token" });
            const resposta = await chamar(cliente, TRES_CHAVES, mp.buscar);
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.faltando, ["teste"]);
            assertEquals(corpo.ultimo_teste.conectado, false);
            assertEquals(corpo.ultimo_teste.mensagem.includes("recusou"), true);
            assertEquals(corpo.aviso.includes("não ligou"), true);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(JSON.parse(estado.valor!).ultimo_teste.conectado, false);
            assertEquals(JSON.stringify(corpo).includes(TOKEN_FALSO), false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L3 — erro de REDE no teste do salvar: conectado=false, não liga, sem 500, e a resposta manda tocar em Testar", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const mp = buscarMpRede();
            const resposta = await chamar(cliente, TRES_CHAVES, mp.buscar);
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.ultimo_teste.conectado, false);
            assertEquals(corpo.aviso.includes("Testar conexão"), true);
            assertEquals(estado.loja.pagamento_online, false);
            // As chaves FORAM salvas (só o teste é que não deu para fazer).
            assertEquals(JSON.parse(estado.valor!).mascara_token, `••••${TOKEN_FALSO.slice(-4)}`);
            // E o `testar` manual depois, com a rede de volta, liga.
            const depois = await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, OK_PRODUCAO).buscar);
            assertEquals((await depois.json()).pix_ligado, true);
            assertEquals(estado.loja.pagamento_online, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L4 — trocar para um token que PASSA no teste mantém o PIX aceso (sem mexer em pagamento_online)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            estado.updatesLoja.length = 0;
            const mp = buscarMpFalso(200, OK_PRODUCAO);
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO_2 },
                mp.buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.pix_desligado, undefined);
            assertEquals(mp.anotacoes[0].bearer, `Bearer ${TOKEN_FALSO_2}`);
            // Estava ligado e continua: a ficha só recebeu a Public Key.
            assertEquals(Object.keys(estado.updatesLoja[0]), ["mp_public_key"]);
            assertEquals(JSON.parse(estado.valor!).pix_ligado_por, ID_ADMIN);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L5 — a PAUSA vence salvar e testar: nenhum dos dois religa; só retomar", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            await chamar(cliente, { acao: "desligar_pix" });
            assertEquals(estado.loja.pagamento_online, false);
            estado.updatesLoja.length = 0;

            // Salvar credencial nova com teste que PASSA: a pausa segura.
            const salvou = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO_2 },
                buscarMpFalso(200, OK_PRODUCAO).buscar,
            );
            const corpoSalvar = await salvou.json();
            assertEquals(corpoSalvar.pix_ligado, false);
            assertEquals(corpoSalvar.pausado, true);
            assertEquals(corpoSalvar.faltando, []);
            assertEquals(estado.loja.pagamento_online, false);
            // A pausa atravessa o salvar (o registro é regravado por inteiro).
            assertEquals(JSON.parse(estado.valor!).pagamento_pausado, true);

            // Testar com sucesso: também não religa.
            const testou = await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, OK_PRODUCAO).buscar);
            const corpoTestar = await testou.json();
            assertEquals(corpoTestar.conectado, true);
            assertEquals(corpoTestar.pix_ligado, false);
            assertEquals(corpoTestar.pausado, true);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.updatesLoja.some((u: any) => u.pagamento_online === true), false);
            assertEquals(JSON.parse(estado.valor!).pagamento_pausado, true);

            // Só "retomar" (ligar_pix) religa e limpa a pausa.
            const retomou = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(retomou.status, 200);
            assertEquals((await retomou.json()).pix_ligado, true);
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(JSON.parse(estado.valor!).pagamento_pausado, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L6 — retomar com falta -> 409 com o recado do que falta e NENHUMA escrita (nem a pausa sai)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            await chamar(cliente, { acao: "desligar_pix" });
            // Registro pela metade: o token cifrado sumiu (ex.: restauração).
            const registro = JSON.parse(estado.valor!);
            registro.token_cifrado = "";
            estado.valor = JSON.stringify(registro);
            const registroAntes = estado.valor;
            estado.updatesLoja.length = 0;
            const upsertsAntes = estado.upserts.length;

            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 409);
            assertEquals((await resposta.json()).erro.includes("Access Token"), true);
            assertEquals(estado.updatesLoja.length, 0);
            assertEquals(estado.upserts.length, upsertsAntes);
            // A pausa continua de pé (nada foi gravado).
            assertEquals(estado.valor, registroAntes);
            assertEquals(JSON.parse(estado.valor!).pagamento_pausado, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L7 — `ler` NUNCA escreve, nem quando o registro e a ficha discordam (sem registro, legado, ligado sem chave)", async () => {
        const desfazerEnv = prepararEnv();
        try {
            // (a) nenhum registro ainda: tudo falta, nada é escrito.
            {
                const { cliente, estado } = supabaseFalso();
                const corpo = await (await chamar(cliente, { acao: "ler" })).json();
                assertEquals(corpo.configurado, false);
                assertEquals(corpo.faltando, ["public_key", "access_token", "chave_notificacoes", "teste"]);
                assertEquals(corpo.pausado, false);
                assertEquals(estado.upserts.length, 0);
                assertEquals(estado.updatesLoja.length, 0);
            }
            // (b) ficha LIGADA por fora e registro sem a chave de
            // notificações: `ler` conta a falta, mas NÃO desliga sozinho.
            {
                const { cliente, estado } = supabaseFalso();
                await prepararLojaTestada(cliente);
                estado.loja.pagamento_online = true;
                estado.updatesLoja.length = 0;
                const upsertsAntes = estado.upserts.length;
                const corpo = await (await chamar(cliente, { acao: "ler" })).json();
                assertEquals(corpo.pix_ligado, true);
                assertEquals(corpo.faltando, ["chave_notificacoes"]);
                assertEquals(estado.loja.pagamento_online, true);
                assertEquals(estado.updatesLoja.length, 0);
                assertEquals(estado.upserts.length, upsertsAntes);
            }
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L8 — re-salvar IDÊNTICO não chama o MP nem mexe no estado (só republica a Public Key)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            const testeAntes = JSON.parse(estado.valor!).ultimo_teste;
            estado.updatesLoja.length = 0;

            const espia = buscarMpFalso(200, OK_PRODUCAO);
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA },
                espia.buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(espia.anotacoes.length, 0);
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.aviso, undefined);
            assertEquals(Object.keys(estado.updatesLoja[0]), ["mp_public_key"]);
            assertEquals(JSON.parse(estado.valor!).ultimo_teste, testeAntes);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L8b — re-salvar IDÊNTICO não corrige a ficha nem para um lado nem para o outro (loja que já existia com o estado antigo só muda quando algo MUDA)", async () => {
        const desfazerEnv = prepararEnv();
        try {
            // (a) tudo pronto, mas a ficha está desligada (desligada à mão no
            // modelo antigo): re-salvar igual NÃO liga.
            {
                const { cliente, estado } = supabaseFalso();
                await lojaLigada(cliente);
                estado.loja.pagamento_online = false;
                estado.updatesLoja.length = 0;
                const corpo = await (
                    await chamar(cliente, { acao: "salvar", public_key: PUBLIC_KEY_FALSA })
                ).json();
                assertEquals(corpo.pix_ligado, false);
                assertEquals(estado.loja.pagamento_online, false);
                assertEquals(Object.keys(estado.updatesLoja[0]), ["mp_public_key"]);
            }
            // (b) ficha ligada por fora com o registro sem a chave de
            // notificações: re-salvar igual NÃO desliga.
            {
                const { cliente, estado } = supabaseFalso();
                await prepararLojaTestada(cliente);
                estado.loja.pagamento_online = true;
                estado.updatesLoja.length = 0;
                const corpo = await (
                    await chamar(cliente, { acao: "salvar", public_key: PUBLIC_KEY_FALSA })
                ).json();
                assertEquals(corpo.pix_ligado, true);
                assertEquals(corpo.faltando, ["chave_notificacoes"]);
                assertEquals(estado.loja.pagamento_online, true);
                assertEquals(Object.keys(estado.updatesLoja[0]), ["mp_public_key"]);
            }
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L9 — faltasParaReceber: ordem fixa e uma falta por causa", () => {
        const teste = { quando: "x", conectado: true, mensagem: "ok", ambiente: null, conta: null };
        const completo = {
            public_key: PUBLIC_KEY_FALSA,
            token_cifrado: "c",
            token_iv: "i",
            mascara_token: "••••1",
            webhook_cifrado: "w",
            webhook_iv: "v",
            mascara_webhook: "••••2",
            ultimo_teste: teste,
            atualizado_em: "x",
        };
        assertEquals(faltasParaReceber(completo), []);
        assertEquals(faltasParaReceber(null), ["public_key", "access_token", "chave_notificacoes", "teste"]);
        assertEquals(faltasParaReceber(undefined).length, 4);
        assertEquals(faltasParaReceber({ ...completo, public_key: "" }), ["public_key"]);
        assertEquals(faltasParaReceber({ ...completo, public_key: "chave-sem-prefixo" }), ["public_key"]);
        assertEquals(faltasParaReceber({ ...completo, token_cifrado: "" }), ["access_token"]);
        assertEquals(faltasParaReceber({ ...completo, token_iv: "" }), ["access_token"]);
        assertEquals(faltasParaReceber({ ...completo, webhook_cifrado: null }), ["chave_notificacoes"]);
        assertEquals(faltasParaReceber({ ...completo, webhook_iv: null }), ["chave_notificacoes"]);
        assertEquals(faltasParaReceber({ ...completo, ultimo_teste: null }), ["teste"]);
        assertEquals(faltasParaReceber({ ...completo, ultimo_teste: { ...teste, conectado: false } }), ["teste"]);
        // Várias faltas saem na ORDEM fixa.
        assertEquals(
            faltasParaReceber({ ...completo, webhook_cifrado: null, public_key: "", ultimo_teste: null }),
            ["public_key", "chave_notificacoes", "teste"],
        );
        // A pausa NÃO é falta: registro pausado e completo não tem faltas.
        assertEquals(faltasParaReceber({ ...completo, pagamento_pausado: true }), []);
    });

    await t.step("L10 — testar que FALHA e o invariante recusa desligar: 200, o teste fica gravado, a ficha fica como estava e há aviso claro (sem 500)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso({
            falhaSemFormaDePagamento: true,
        });
        try {
            await lojaLigada(cliente);
            const resposta = await chamar(
                cliente,
                { acao: "testar" },
                buscarMpFalso(401, { message: "invalid token" }).buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.conectado, false);
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.aviso.includes("forma de pagamento na entrega"), true);
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(JSON.parse(estado.valor!).ultimo_teste.conectado, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L11 — testar reconcilia: liga quando tudo passa, e só escreve na ficha quando o estado MUDA", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await chamar(cliente, TRES_CHAVES, buscarMpFalso(401, { message: "x" }).buscar);
            assertEquals(estado.loja.pagamento_online, false);
            estado.updatesLoja.length = 0;

            const primeira = await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, OK_PRODUCAO).buscar);
            const corpo = await primeira.json();
            assertEquals(corpo.conectado, true);
            assertEquals(corpo.pix_ligado, true);
            // O painel de Ajustes infere "chave OK" a partir daqui: a resposta
            // diz o que a ficha REALMENTE carrega.
            assertEquals(corpo.public_key_na_loja, true);
            assertEquals(corpo.faltando, []);
            assertEquals(estado.updatesLoja.length, 1);
            assertEquals(estado.updatesLoja[0].pagamento_online, true);
            assertEquals(estado.updatesLoja[0].mp_public_key, PUBLIC_KEY_FALSA);
            assertEquals(JSON.parse(estado.valor!).pix_ligado_por, ID_ADMIN);

            // Segundo teste que passa: já está em sincronia, nada a escrever.
            await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, OK_PRODUCAO).buscar);
            assertEquals(estado.updatesLoja.length, 1);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L12 — testar que FALHA desliga o PIX aceso e conta isso", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            const resposta = await chamar(
                cliente,
                { acao: "testar" },
                buscarMpFalso(401, { message: "invalid token" }).buscar,
            );
            const corpo = await resposta.json();
            assertEquals(corpo.conectado, false);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.faltando, ["teste"]);
            assertEquals(corpo.aviso.includes("Desliguei"), true);
            assertEquals(estado.loja.pagamento_online, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L13 — ficha LIGADA com a Public Key errada/ausente é corrigida no reconcilia (não vira 'em sincronia' falso)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            estado.loja.mp_public_key = null;
            estado.updatesLoja.length = 0;
            const corpo = await (
                await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, OK_PRODUCAO).buscar)
            ).json();
            assertEquals(corpo.pix_ligado, true);
            assertEquals(estado.updatesLoja.length, 1);
            assertEquals(estado.updatesLoja[0].pagamento_online, true);
            assertEquals(estado.updatesLoja[0].mp_public_key, PUBLIC_KEY_FALSA);
            assertEquals(estado.loja.mp_public_key, PUBLIC_KEY_FALSA);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L14 — primeira vez: a ficha liga e o registro estoura -> reverte a ficha (nunca aceso sem registro por trás) e responde 500", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            estado.falhaNoUpsert = true;
            const resposta = await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, OK_PRODUCAO).buscar);
            assertEquals(resposta.status, 500);
            const corpo = await resposta.json();
            assertEquals(corpo.erro.includes("Não salvei as chaves"), true);
            // Sem registro gravado, a ficha NÃO pode ficar aceso (o
            // criar-pagamento cairia nas chaves da plataforma).
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.valor, null);
            assertEquals(estado.updatesLoja[estado.updatesLoja.length - 1], { mp_public_key: null, pagamento_online: false });
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L15 — token salvo ilegível + só a chave de notificações nova: o teste falha SEM 500, e o recado diz para colar de novo", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            const registro = JSON.parse(estado.valor!);
            registro.token_cifrado = "lixo-que-nao-decifra";
            estado.valor = JSON.stringify(registro);
            const espia = buscarMpFalso(200, OK_PRODUCAO);
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA, webhook_secret: "outro-segredo-de-webhook-1234" },
                espia.buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(espia.anotacoes.length, 0);
            assertEquals(corpo.ultimo_teste.conectado, false);
            assertEquals(corpo.ultimo_teste.mensagem.includes("Não consegui ler a chave salva"), true);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(estado.loja.pagamento_online, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L16 — dado que JÁ EXISTIA (registro sem os campos de pausa, ficha desligada, tudo completo): `ler` conta e não escreve; o próximo testar liga", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            // Volta ao formato de ANTES: sem nenhum campo de pausa, e a
            // ficha desligada (a loja tinha desligado no modelo manual).
            const registro = JSON.parse(estado.valor!);
            delete registro.pagamento_pausado;
            delete registro.pausado_em;
            delete registro.pausado_por;
            estado.valor = JSON.stringify(registro);
            estado.loja.pagamento_online = false;
            estado.updatesLoja.length = 0;
            const registroAntes = estado.valor;

            const lido = await (await chamar(cliente, { acao: "ler" })).json();
            assertEquals(lido.pausado, false);
            assertEquals(lido.faltando, []);
            assertEquals(lido.pix_ligado, false);
            assertEquals(estado.updatesLoja.length, 0);
            assertEquals(estado.valor, registroAntes);

            // Sem pausa registrada, a reconciliação do testar o liga.
            const testou = await (
                await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, OK_PRODUCAO).buscar)
            ).json();
            assertEquals(testou.pix_ligado, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L17 — pausar sem nenhum registro: só apaga a ficha (não inventa registro pela metade)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            // Loja que vendia pelas chaves da PLATAFORMA (sem registro).
            estado.loja.pagamento_online = true;
            const resposta = await chamar(cliente, { acao: "desligar_pix" });
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, false);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.upserts.length, 0);
            assertEquals(estado.valor, null);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L18 — pausar: a ficha apaga mas o registro estoura -> 500 honesto (a pausa não ficou registrada)", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            estado.falhaNoUpsert = true;
            const resposta = await chamar(cliente, { acao: "desligar_pix" });
            assertEquals(resposta.status, 500);
            const corpo = await resposta.json();
            assertEquals(corpo.erro.includes("pausa"), true);
            // A ficha apagou (o lado seguro), e a tela vai contar isso.
            assertEquals(estado.loja.pagamento_online, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L19 — retomar: o registro (tirar a pausa) estoura ANTES da ficha -> 500 e a ficha NÃO acende", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            await chamar(cliente, { acao: "desligar_pix" });
            estado.falhaNoUpsert = true;
            estado.updatesLoja.length = 0;
            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 500);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.updatesLoja.length, 0);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("L20 — testar com a ficha recusando LIGAR (linha sumiu): 200 com aviso do suporte, o teste fica gravado", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await chamar(cliente, TRES_CHAVES, buscarMpFalso(401, { message: "x" }).buscar);
            estado.lojaSemLinhaAgora = true;
            const resposta = await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, OK_PRODUCAO).buscar);
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.conectado, true);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.aviso.includes("suporte"), true);
            assertEquals(JSON.parse(estado.valor!).ultimo_teste.conectado, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("C30 — MP responde 200 sem `tags` (formato mínimo, sem marca nenhuma): sem afirmar ambiente", async () => {
        // Medido em 25/09/2026: `GET /users/me` do Mercado Pago NÃO devolve
        // `live_mode` (o struct oficial do SDK Go do MP só tem id, nickname,
        // first_name, last_name, country_id, email, site_id). Com credencial
        // de PRODUÇÃO a tela mostrava "Conectado! Conta X no ambiente de
        // teste." — sem marca nenhuma na resposta (nem `tags`, nem e-mail de
        // teste), `ambiente` cai em null e a mensagem não pode afirmar
        // nenhum dos dois ambientes. (14/10/2026: o ambiente passou a vir das
        // marcas da conta — `classificarAmbienteDaConta`; sem marca, igual.)
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await comFetch(fetchAdminFalso, () =>
                handler(
                    requisicao({
                        acao: "salvar",
                        public_key: PUBLIC_KEY_FALSA,
                        access_token: TOKEN_FALSO,
                    }),
                    { supabase: cliente },
                )
            );
            const { buscar } = buscarMpFalso(200, {
                id: 123456,
                nickname: "Loja Real",
                site_id: "MLB",
            });
            const resposta = await comFetch(fetchAdminFalso, () =>
                handler(requisicao({ acao: "testar" }), { supabase: cliente, buscar })
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.conectado, true);
            assertEquals(corpo.ambiente, null);
            assertEquals(corpo.mensagem.includes("de teste"), false);
            assertEquals(corpo.mensagem.includes("de produção"), false);
            assertEquals(corpo.mensagem.includes("Loja Real"), true);
            const salvo = JSON.parse(estado.valor!);
            assertEquals(salvo.ultimo_teste.ambiente, null);
        } finally {
            desfazerEnv();
        }
    });

    // ══════════════════════════════════════════════════════════════════════
    // CHAVE DE TESTE AVISA A LOJISTA (14/10/2026). O `GET /users/me` não traz
    // `live_mode`; o ambiente sai das MARCAS da conta (`tags`, e-mail, prefixo
    // do token). Conta de TESTE + loja que NÃO declarou o modo de teste =
    // falta nova `chave_de_teste`: o PIX não liga (e desliga se estava ligado
    // quando alguém testa/salva) e a lojista ouve o porquê. Só o
    // reconhecimento POSITIVO bloqueia; produção, sem marca e modo declarado
    // seguem exatamente como antes.
    // ══════════════════════════════════════════════════════════════════════
    const AVISO_BASE_DE_TESTE =
        'Essas chaves são de TESTE. Para vender de verdade, troque pelas chaves de PRODUÇÃO (aba "Credenciais de produção" no painel do Mercado Pago).';
    const AVISO_CHAVES_DE_TESTE = `${AVISO_BASE_DE_TESTE} O PIX fica desligado até lá.`;
    const AVISO_SANDBOX_DECLARADO =
        "Chave de TESTE: o PIX não vai receber dinheiro de verdade.";
    // Par de teste inteiro (TEST-/TEST-): o `salvar` recusa Public Key e token de
    // ambientes diferentes (02/12/2026).
    const TRES_CHAVES_COM_TOKEN_DE_TESTE = {
        ...TRES_CHAVES,
        public_key: "TEST-00000000-0000-4000-8000-000000000002",
        access_token: "TEST-token-falso-de-teste-5555",
    };

    /** Roda `executar` guardando tudo que for para o console (para provar o que NÃO vaza). */
    async function capturandoConsole<T>(
        executar: () => Promise<T>,
    ): Promise<{ resultado: T; linhas: string[] }> {
        const linhas: string[] = [];
        const originais = {
            log: console.log,
            info: console.info,
            warn: console.warn,
            error: console.error,
            debug: console.debug,
        };
        const gravar = (...args: unknown[]) => {
            linhas.push(
                args
                    .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
                    .join(" "),
            );
        };
        console.log = gravar;
        console.info = gravar;
        console.warn = gravar;
        console.error = gravar;
        console.debug = gravar;
        try {
            return { resultado: await executar(), linhas };
        } finally {
            Object.assign(console, originais);
        }
    }

    await t.step("A1 — salvar as três chaves de uma conta de TESTE sem modo de teste declarado: o PIX NÃO liga, `faltando` traz chave_de_teste e o aviso diz o porquê", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const mp = buscarMpFalso(200, contaDeTeste());
            const resposta = await chamar(cliente, TRES_CHAVES, mp.buscar);
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.aviso, AVISO_CHAVES_DE_TESTE);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.faltando, ["chave_de_teste"]);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(corpo.ultimo_teste.ambiente, "teste");
            assertEquals(JSON.parse(estado.valor!).ultimo_teste.ambiente, "teste");
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A2 — PRIMEIRA gravação de conta de TESTE sem a chave de notificações (nada liga): o aviso aparece mesmo assim", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente } = supabaseFalso();
        try {
            const mp = buscarMpFalso(200, contaDeTeste());
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO },
                mp.buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.aviso, AVISO_CHAVES_DE_TESTE);
            // Sem a chave de notificações nada ligaria de qualquer jeito; a
            // falta nova entra DEPOIS das de antes (ordem fixa).
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.faltando, ["chave_notificacoes", "chave_de_teste"]);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A3 — testar com conta de TESTE quando o PIX já estava ligado: DESLIGA, com o aviso e a falta", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            assertEquals(estado.loja.pagamento_online, true);
            const resposta = await chamar(
                cliente,
                { acao: "testar" },
                buscarMpFalso(200, contaDeTeste()).buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.ambiente, "teste");
            // Um aviso só: a frase "Desliguei..." não repete o que o aviso já diz.
            assertEquals(corpo.aviso, AVISO_CHAVES_DE_TESTE);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.faltando, ["chave_de_teste"]);
            assertEquals(estado.loja.pagamento_online, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A4 — testar com conta de TESTE e o PIX ainda desligado: aviso, e a ficha CONTINUA desligada", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            // As três chaves salvas, com o teste do salvar recusado (401).
            await chamar(cliente, TRES_CHAVES, buscarMpFalso(401, { message: "x" }).buscar);
            assertEquals(estado.loja.pagamento_online, false);
            const resposta = await chamar(
                cliente,
                { acao: "testar" },
                buscarMpFalso(200, contaDeTeste()).buscar,
            );
            const corpo = await resposta.json();
            assertEquals(corpo.aviso, AVISO_CHAVES_DE_TESTE);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.faltando, ["chave_de_teste"]);
            assertEquals(estado.loja.pagamento_online, false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A5 — conta de TESTE com modo de teste DECLARADO (MP_SANDBOX_PAYER_EMAIL): fica o aviso curto de sempre, não o novo", async () => {
        const desfazerEnv = prepararEnv({
            MP_SANDBOX_PAYER_EMAIL: "pagador-de-teste@testuser.com",
        });
        const { cliente } = supabaseFalso();
        try {
            const resposta = await chamar(
                cliente,
                TRES_CHAVES,
                buscarMpFalso(200, contaDeTeste()).buscar,
            );
            const corpo = await resposta.json();
            assertEquals(corpo.aviso, AVISO_SANDBOX_DECLARADO);
            // Comportamento de HOJE: o PIX liga, sem falta nenhuma.
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.faltando, []);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A6 — variável do modo de teste só com espaços conta como NÃO declarada (mesma regra do criar-pagamento)", async () => {
        const desfazerEnv = prepararEnv({ MP_SANDBOX_PAYER_EMAIL: "   " });
        const { cliente } = supabaseFalso();
        try {
            const resposta = await chamar(
                cliente,
                TRES_CHAVES,
                buscarMpFalso(200, contaDeTeste()).buscar,
            );
            const corpo = await resposta.json();
            assertEquals(corpo.aviso, AVISO_CHAVES_DE_TESTE);
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.faltando, ["chave_de_teste"]);
        } finally {
            desfazerEnv();
        }
    });

    const AVISO_MODO_DE_TESTE_EM_PRODUCAO =
        "Seu app está em modo de teste: os pagamentos com cartão vão ao Mercado Pago com um e-mail de teste no lugar do e-mail do cliente, o que pode fazer o cartão ser recusado. Peça para desligar o modo de teste (segredo MP_SANDBOX_PAYER_EMAIL) no servidor.";

    await t.step("A7 — produção avisa só com modo de teste declarado, sem alterar o PIX nem expor o segredo", async () => {
        for (const [extra, avisoEsperado] of [
            [{}, undefined],
            [{ MP_SANDBOX_PAYER_EMAIL: "" }, undefined],
            [{ MP_SANDBOX_PAYER_EMAIL: "   " }, undefined],
            [{ MP_SANDBOX_PAYER_EMAIL: "pagador-de-teste@testuser.com" }, AVISO_MODO_DE_TESTE_EM_PRODUCAO],
        ] as const) {
            const desfazerEnv = prepararEnv(extra);
            const { cliente } = supabaseFalso();
            try {
                const salvar = await chamar(
                    cliente,
                    TRES_CHAVES,
                    buscarMpFalso(200, contaReal()).buscar,
                );
                const corpoSalvar = await salvar.json();
                assertEquals(corpoSalvar.aviso, avisoEsperado);
                assertEquals(corpoSalvar.pix_ligado, true);
                assertEquals(corpoSalvar.ultimo_teste.ambiente, "producao");
                const testar = await chamar(
                    cliente,
                    { acao: "testar" },
                    buscarMpFalso(200, contaReal()).buscar,
                );
                const corpoTestar = await testar.json();
                assertEquals(corpoTestar.aviso, avisoEsperado);
                assertEquals(corpoTestar.ambiente, "producao");
                assertEquals(corpoTestar.pix_ligado, true);
                const corpoLer = await (await chamar(cliente, { acao: "ler" })).json();
                assertEquals(corpoLer.aviso, avisoEsperado);
                for (const corpo of [corpoSalvar, corpoTestar, corpoLer]) {
                    assertEquals(corpo.faltando, []);
                    assertEquals(JSON.stringify(corpo).includes("pagador-de-teste@testuser.com"), false);
                }
            } finally {
                desfazerEnv();
            }
        }
    });

    await t.step("A7b — produção em modo de teste avisa também com chaves incompletas, no re-salvar e durante a pausa", async () => {
        const desfazerEnv = prepararEnv({ MP_SANDBOX_PAYER_EMAIL: "pagador-ficticio@testuser.com" });
        const { cliente, estado } = supabaseFalso();
        try {
            const { resultado: respostas, linhas } = await capturandoConsole(async () => {
                const parcial = await (await chamar(cliente, { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO }, buscarMpFalso(200, contaReal()).buscar)).json();
                const completo = await (await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, contaReal()).buscar)).json();
                const repetido = await (await chamar(cliente, { acao: "salvar", public_key: PUBLIC_KEY_FALSA })).json();
                await chamar(cliente, { acao: "desligar_pix" });
                const pausado = await (await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, contaReal()).buscar)).json();
                const retomado = await (await chamar(cliente, { acao: "ligar_pix" })).json();
                return [parcial, completo, repetido, pausado, retomado];
            });
            for (const corpo of respostas) {
                assertEquals(corpo.aviso, AVISO_MODO_DE_TESTE_EM_PRODUCAO);
                assertEquals(JSON.stringify(corpo).includes("pagador-ficticio@testuser.com"), false);
            }
            assertEquals(respostas.map((r) => r.pix_ligado), [false, true, true, false, true]);
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(linhas.join("\n").includes("pagador-ficticio@testuser.com"), false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A8 — resposta SEM `tags` (formato do C30) nunca alarma: sem aviso, sem erro, PIX liga como hoje", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const resposta = await chamar(
                cliente,
                TRES_CHAVES,
                buscarMpFalso(200, { id: 123456, nickname: "Loja Real", site_id: "MLB" }).buscar,
            );
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.aviso, undefined);
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.ultimo_teste.ambiente, null);
            assertEquals(estado.loja.pagamento_online, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A8c — ambiente desconhecido em modo declarado segue sem aviso em salvar, testar e ler", async () => {
        const desfazerEnv = prepararEnv({ MP_SANDBOX_PAYER_EMAIL: "pagador-ficticio@testuser.com" });
        const { cliente } = supabaseFalso();
        try {
            const mp = buscarMpFalso(200, { id: 123456, nickname: "Loja Real", site_id: "MLB" }).buscar;
            for (const body of [TRES_CHAVES, { acao: "testar" }, { acao: "ler" }]) {
                const corpo = await (await chamar(cliente, body, mp)).json();
                assertEquals(corpo.aviso, undefined);
                assertEquals(corpo.pix_ligado, true);
                assertEquals(corpo.modo_de_teste, true);
                assertEquals(JSON.stringify(corpo).includes("pagador-ficticio@testuser.com"), false);
            }
        } finally {
            desfazerEnv();
        }
    });

    await t.step("N1 — a mensagem só fala de ambiente quando é de TESTE: produção e sem-marca ficam na frase neutra", async () => {
        const casos: Array<[string, unknown, string, string]> = [
            ["produção (tags sem marca de teste)", contaReal("Loja Real"), "Loja Real", 'Conectado! Conta "Loja Real".'],
            ["sem marca nenhuma (null)", { id: 1, nickname: "Loja Real", site_id: "MLB" }, "Loja Real", 'Conectado! Conta "Loja Real".'],
            ["sem apelido (produção)", { tags: ["normal"] }, "", "Conectado ao Mercado Pago!"],
            ["conta de TESTE", contaDeTeste("TESTUSER99"), "TESTUSER99", 'Conectado! Conta "TESTUSER99" no ambiente de teste.'],
        ];
        for (const [rotulo, conta, , esperada] of casos) {
            const desfazerEnv = prepararEnv();
            const { cliente, estado } = supabaseFalso();
            try {
                const salvar = await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, conta).buscar);
                assertEquals((await salvar.json()).ultimo_teste.mensagem, esperada, `salvar: ${rotulo}`);
                const testar = await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, conta).buscar);
                const corpo = await testar.json();
                assertEquals(corpo.mensagem, esperada, `testar: ${rotulo}`);
                assertEquals(JSON.parse(estado.valor!).ultimo_teste.mensagem, esperada, `gravado: ${rotulo}`);
            } finally {
                desfazerEnv();
            }
        }
        // O campo interno segue dizendo "producao" (só a FRASE ficou neutra).
        const desfazerEnv = prepararEnv();
        const { cliente } = supabaseFalso();
        try {
            const r = await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, contaReal()).buscar);
            assertEquals((await r.json()).ultimo_teste.ambiente, "producao");
        } finally {
            desfazerEnv();
        }
    });

    await t.step("N2 — `modo_de_teste` vem em ler, salvar e testar (true só com MP_SANDBOX_PAYER_EMAIL preenchida)", async () => {
        for (
            const [rotulo, extra, esperado] of [
                ["sem a variável", {}, false],
                ["variável vazia", { MP_SANDBOX_PAYER_EMAIL: "" }, false],
                ["variável só com espaços", { MP_SANDBOX_PAYER_EMAIL: "   " }, false],
                ["variável preenchida", { MP_SANDBOX_PAYER_EMAIL: "pagador@testuser.com" }, true],
            ] as const
        ) {
            const desfazerEnv = prepararEnv(extra);
            const { cliente } = supabaseFalso();
            try {
                // `ler` numa loja SEM registro nenhum (caminho curto de respostaLer).
                const lerVazio = await (await chamar(cliente, { acao: "ler" })).json();
                assertEquals(lerVazio.modo_de_teste, esperado, `ler sem registro: ${rotulo}`);
                const salvar = await (await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, contaReal()).buscar)).json();
                assertEquals(salvar.modo_de_teste, esperado, `salvar: ${rotulo}`);
                const lerComRegistro = await (await chamar(cliente, { acao: "ler" })).json();
                assertEquals(lerComRegistro.modo_de_teste, esperado, `ler: ${rotulo}`);
                const testar = await (await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, contaReal()).buscar)).json();
                assertEquals(testar.modo_de_teste, esperado, `testar: ${rotulo}`);
            } finally {
                desfazerEnv();
            }
        }
    });

    await t.step("N3 — fora `modo_de_teste` e `aviso`, a variável não muda a resposta nem o estado do PIX", async () => {
        const rodar = async (extra: Record<string, string>) => {
            const desfazerEnv = prepararEnv(extra);
            const { cliente, estado } = supabaseFalso();
            try {
                const conta = contaReal();
                const vistos: unknown[] = [];
                // Sem chave de notificações (nada liga) e depois com as três (liga).
                const parcial = await (await chamar(cliente, { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO }, buscarMpFalso(200, conta).buscar)).json();
                const completo = await (await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, conta).buscar)).json();
                const testar = await (await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, conta).buscar)).json();
                const lido = await (await chamar(cliente, { acao: "ler" })).json();
                for (const corpo of [parcial, completo, testar, lido]) {
                    // Tudo, MENOS o modo, seu aviso e o que muda a cada chamada (horas).
                    const {
                        modo_de_teste: _modoDeTeste,
                        aviso: _aviso,
                        atualizado_em: _atualizadoEm,
                        ultimo_teste: _ultimoTeste,
                        quando: _quando,
                        ...resto
                    } = corpo;
                    vistos.push(resto);
                }
                vistos.push(estado.loja.pagamento_online);
                return vistos;
            } finally {
                desfazerEnv();
            }
        };
        const semVariavel = await rodar({});
        const comVariavel = await rodar({ MP_SANDBOX_PAYER_EMAIL: "pagador@testuser.com" });
        assertEquals(comVariavel, semVariavel);
    });

    await t.step("A8b — cada marca sozinha basta: só a etiqueta test_user, ou só o e-mail @testuser.com", async () => {
        const marcas = [
            { tags: ["normal", "test_user"], nickname: "Loja", email: "dono@minhaloja.com.br" },
            { tags: ["normal"], nickname: "Loja", email: "TESTE_1@TESTUSER.COM" },
        ];
        for (const marca of marcas) {
            const desfazerEnv = prepararEnv();
            const { cliente } = supabaseFalso();
            try {
                const resposta = await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, marca).buscar);
                assertEquals((await resposta.json()).aviso, AVISO_CHAVES_DE_TESTE);
            } finally {
                desfazerEnv();
            }
        }
    });

    await t.step("A9 — token com prefixo TEST- é de teste mesmo sem marca na resposta", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente } = supabaseFalso();
        try {
            const { resultado, linhas } = await capturandoConsole(() =>
                chamar(
                    cliente,
                    TRES_CHAVES_COM_TOKEN_DE_TESTE,
                    buscarMpFalso(200, contaReal()).buscar,
                )
            );
            const corpo = await resultado.json();
            assertEquals(corpo.aviso, AVISO_CHAVES_DE_TESTE);
            assertEquals(corpo.ultimo_teste.ambiente, "teste");
            // O log diz o ambiente e QUAL marca disparou.
            assertEquals(
                linhas.includes("[credenciais-mp] ambiente da conta: teste (marca: prefixo)"),
                true,
            );
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A10 — ligar_pix (retomar) com a última checagem de uma conta de TESTE e sem modo declarado: 409 com a falta e NADA gravado", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, contaDeTeste()).buscar);
            await chamar(cliente, { acao: "desligar_pix" });
            const upsertsAntes = estado.upserts.length;
            estado.updatesLoja.length = 0;
            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 409);
            assertEquals((await resposta.json()).erro, AVISO_CHAVES_DE_TESTE);
            assertEquals(estado.loja.pagamento_online, false);
            assertEquals(estado.updatesLoja.length, 0);
            assertEquals(estado.upserts.length, upsertsAntes);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A10b — ligar_pix (retomar) com conta de TESTE em loja com MODO DE TESTE declarado: como hoje (liga, aviso curto)", async () => {
        const desfazerEnv = prepararEnv({
            MP_SANDBOX_PAYER_EMAIL: "pagador-de-teste@testuser.com",
        });
        const { cliente } = supabaseFalso();
        try {
            await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, contaDeTeste()).buscar);
            await chamar(cliente, { acao: "desligar_pix" });
            const resposta = await chamar(cliente, { acao: "ligar_pix" });
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.faltando, []);
            assertEquals(corpo.aviso, AVISO_SANDBOX_DECLARADO);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A12 — faltasParaReceber: só ambiente TESTE + modo explicitamente NÃO declarado vira falta (produção, null e modo declarado nunca)", () => {
        const completo = (ambiente: "teste" | "producao" | null) => ({
            public_key: PUBLIC_KEY_FALSA,
            token_cifrado: "c",
            token_iv: "i",
            mascara_token: "••••1",
            webhook_cifrado: "w",
            webhook_iv: "v",
            mascara_webhook: "••••2",
            ultimo_teste: { quando: "x", conectado: true, mensagem: "ok", ambiente, conta: null },
            atualizado_em: "x",
        });
        const tabela: Array<[string, "teste" | "producao" | null, boolean | undefined, string[]]> = [
            ["teste + modo NÃO declarado", "teste", false, ["chave_de_teste"]],
            ["teste + modo declarado", "teste", true, []],
            ["teste + modo não informado (nunca bloqueia por omissão)", "teste", undefined, []],
            ["produção + modo NÃO declarado", "producao", false, []],
            ["produção + modo declarado", "producao", true, []],
            ["sem marca (null) + modo NÃO declarado", null, false, []],
            ["sem marca (null) + modo declarado", null, true, []],
        ];
        for (const [rotulo, ambiente, modo, esperado] of tabela) {
            assertEquals(faltasParaReceber(completo(ambiente), modo), esperado, rotulo);
        }
        // Teste que NÃO conectou não vira "chave de teste": a falta é `teste`.
        assertEquals(
            faltasParaReceber(
                { ...completo("teste"), ultimo_teste: { quando: "x", conectado: false, mensagem: "x", ambiente: "teste", conta: null } },
                false,
            ),
            ["teste"],
        );
        // A falta nova entra DEPOIS das de antes (ordem fixa).
        assertEquals(
            faltasParaReceber({ ...completo("teste"), webhook_cifrado: null }, false),
            ["chave_notificacoes", "chave_de_teste"],
        );
        // A pausa segue não sendo falta.
        assertEquals(
            faltasParaReceber({ ...completo("producao"), pagamento_pausado: true }, false),
            [],
        );
    });

    await t.step("A13 — `ler` só lê: com `ultimo_teste.ambiente` null gravado nada muda; com `teste` gravado só a lista `faltando` conta a verdade, a ficha não é tocada", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            // Loja ligada com conta SEM marca (ambiente null gravado).
            await lojaLigada(cliente, {});
            await chamar(cliente, TRES_CHAVES, buscarMpFalso(200, { id: 1, nickname: "Loja Real" }).buscar);
            assertEquals(JSON.parse(estado.valor!).ultimo_teste.ambiente, null);
            const antes = estado.updatesLoja.length;
            const lido = await (await chamar(cliente, { acao: "ler" })).json();
            assertEquals(lido.pix_ligado, true);
            assertEquals(lido.faltando, []);
            assertEquals(estado.loja.pagamento_online, true);
            assertEquals(estado.updatesLoja.length, antes);
        } finally {
            desfazerEnv();
        }
        // Loja ligada no MODO DE TESTE; depois alguém tira o segredo: `ler`
        // não liga nem desliga nada (só testar/salvar mexem).
        const desfazerComModo = prepararEnv({ MP_SANDBOX_PAYER_EMAIL: "pagador@testuser.com" });
        const { cliente: c2, estado: e2 } = supabaseFalso();
        try {
            await chamar(c2, TRES_CHAVES, buscarMpFalso(200, contaDeTeste()).buscar);
            assertEquals(e2.loja.pagamento_online, true);
        } finally {
            desfazerComModo();
        }
        const desfazerSemModo = prepararEnv();
        try {
            const antes = e2.updatesLoja.length;
            const lido = await (await chamar(c2, { acao: "ler" })).json();
            assertEquals(lido.pix_ligado, true);
            assertEquals(lido.faltando, ["chave_de_teste"]);
            assertEquals(e2.loja.pagamento_online, true);
            assertEquals(e2.updatesLoja.length, antes);
        } finally {
            desfazerSemModo();
        }
    });

    await t.step("A14 — trocar a chave por uma de TESTE numa loja ligada, sem modo declarado: o salvar desliga o PIX, com UM aviso só; re-salvar sem trocar nada não mexe", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            await lojaLigada(cliente);
            assertEquals(estado.loja.pagamento_online, true);
            const corpo = await (
                await chamar(
                    cliente,
                    { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO_2 },
                    buscarMpFalso(200, contaDeTeste()).buscar,
                )
            ).json();
            assertEquals(corpo.pix_ligado, false);
            assertEquals(corpo.pix_desligado, true);
            assertEquals(corpo.faltando, ["chave_de_teste"]);
            assertEquals(corpo.aviso, AVISO_CHAVES_DE_TESTE);
            assertEquals(estado.loja.pagamento_online, false);
            // Re-salvar igual (nada mudou): não testa e não mexe em
            // `pagamento_online` (a ficha só recebe a Public Key, como sempre).
            estado.updatesLoja.length = 0;
            const again = await (
                await chamar(cliente, { acao: "salvar", public_key: PUBLIC_KEY_FALSA })
            ).json();
            assertEquals(again.testou, false);
            assertEquals(again.faltando, ["chave_de_teste"]);
            assertEquals(again.pix_ligado, false);
            assertEquals(estado.updatesLoja.map((u: any) => Object.keys(u)), [["mp_public_key"]]);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A15 — loja SEM forma de pagamento na entrega: testar com chave de TESTE não consegue desligar e NÃO afirma que o PIX está desligado", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso({ falhaSemFormaDePagamento: true });
        try {
            await lojaLigada(cliente);
            assertEquals(estado.loja.pagamento_online, true);
            const resposta = await chamar(cliente, { acao: "testar" }, buscarMpFalso(200, contaDeTeste()).buscar);
            assertEquals(resposta.status, 200);
            const corpo = await resposta.json();
            assertEquals(corpo.pix_ligado, true);
            assertEquals(corpo.faltando, ["chave_de_teste"]);
            assertEquals(corpo.aviso.includes(AVISO_BASE_DE_TESTE), true);
            assertEquals(corpo.aviso.includes("não consegui desligar"), true);
            assertEquals(corpo.aviso.includes("fica desligado"), false);
            assertEquals(corpo.aviso.includes("O teste de conexão não passou"), false);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A16 — salvar chave de TESTE nova em loja sem forma na entrega: 409, nada gravado, e o recado fala da chave de teste", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso({ falhaSemFormaDePagamento: true });
        try {
            await lojaLigada(cliente);
            const registroAntes = estado.valor;
            const resposta = await chamar(
                cliente,
                { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO_2 },
                buscarMpFalso(200, contaDeTeste()).buscar,
            );
            assertEquals(resposta.status, 409);
            assertEquals((await resposta.json()).erro.includes("TESTE"), true);
            assertEquals(estado.valor, registroAntes);
            assertEquals(estado.loja.pagamento_online, true);
        } finally {
            desfazerEnv();
        }
    });

    await t.step("A11 — o e-mail devolvido por /users/me não aparece em resposta, registro gravado nem log; o log diz ambiente e marca", async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        try {
            const conta = contaDeTeste();
            const { resultado: salvar, linhas: linhasSalvar } = await capturandoConsole(() =>
                chamar(cliente, TRES_CHAVES, buscarMpFalso(200, conta).buscar)
            );
            const corpoSalvar = await salvar.json();
            const { resultado: testar, linhas: linhasTestar } = await capturandoConsole(() =>
                chamar(cliente, { acao: "testar" }, buscarMpFalso(200, conta).buscar)
            );
            const corpoTestar = await testar.json();
            for (const texto of [
                JSON.stringify(corpoSalvar),
                JSON.stringify(corpoTestar),
                estado.valor!,
                ...linhasSalvar,
                ...linhasTestar,
            ]) {
                assertEquals(texto.toLowerCase().includes("testuser.com"), false);
                assertEquals(texto.includes(conta.email), false);
            }
            assertEquals(
                linhasSalvar.includes("[credenciais-mp] ambiente da conta: teste (marca: tag)"),
                true,
            );
            assertEquals(
                linhasTestar.includes("[credenciais-mp] ambiente da conta: teste (marca: tag)"),
                true,
            );
            // Conta real: o e-mail dela também não vaza.
            const real = contaReal();
            const { resultado, linhas } = await capturandoConsole(() =>
                chamar(cliente, { acao: "testar" }, buscarMpFalso(200, real).buscar)
            );
            const corpoReal = await resultado.json();
            for (const texto of [JSON.stringify(corpoReal), estado.valor!, ...linhas]) {
                assertEquals(texto.includes(real.email), false);
            }
            assertEquals(
                linhas.includes("[credenciais-mp] ambiente da conta: producao"),
                true,
            );
        } finally {
            desfazerEnv();
        }
    });
});

Deno.test("classificarAmbienteDaConta — lê as MARCAS da conta (tags, e-mail, prefixo); sem sinal positivo é null", () => {
    const APP = "APP_USR-token-falso-de-teste-9999";
    const casos: Array<[string, unknown, string, "teste" | "producao" | null]> = [
        // ── "teste": qualquer marca positiva basta ──
        ["etiqueta test_user", { tags: ["normal", "test_user"], nickname: "Loja", email: "a@b.com" }, APP, "teste"],
        ["etiqueta test_user sozinha", { tags: ["test_user"] }, APP, "teste"],
        ["e-mail @testuser.com", { tags: ["normal"], email: "x@testuser.com" }, APP, "teste"],
        ["e-mail em MAIÚSCULAS", { tags: ["normal"], email: "TEST_USER_1@TESTUSER.COM" }, APP, "teste"],
        ["e-mail de teste sem tags", { email: "x@testuser.com" }, APP, "teste"],
        ["e-mail de teste com espaço em volta", { email: "  x@testuser.com " }, APP, "teste"],
        ["prefixo TEST- com a resposta vazia", {}, "TEST-token-falso-de-teste-9999", "teste"],
        ["prefixo TEST- mesmo com conta de aparência real", { tags: ["normal"], nickname: "Loja", email: "a@b.com" }, "TEST-token-falso-de-teste-9999", "teste"],
        ["prefixo TEST- com resposta que nem é objeto", null, "TEST-token-falso-de-teste-9999", "teste"],
        // ── "producao": tags É lista, sem marca de teste, apelido normal ──
        ["conta real com tags normais", { tags: ["normal"], nickname: "Loja Real", email: "dono@loja.com.br" }, APP, "producao"],
        ["conta real com lista de tags vazia", { tags: [], nickname: "Loja Real" }, APP, "producao"],
        ["@testuser.com.br NÃO é e-mail de teste", { tags: ["normal"], email: "x@testuser.com.br", nickname: "Loja" }, APP, "producao"],
        // ── null: sem sinal positivo, nunca se afirma nada ──
        ["sem tags e sem marca", { id: 1, nickname: "Loja Real", site_id: "MLB" }, APP, null],
        ["tags que não é lista (texto)", { tags: "test_user_nao_e_lista_mas_texto", nickname: "Loja" }, APP, null],
        ["tags que não é lista (objeto)", { tags: { test_user: true }, nickname: "Loja" }, APP, null],
        ["tags nula", { tags: null, nickname: "Loja" }, APP, null],
        ["só o apelido TESTUSER, sem tags", { nickname: "TESTUSER123456", email: "x@gmail.com" }, APP, null],
        ["apelido TESTUSER com tags normais não prova produção", { tags: ["normal"], nickname: "testuser99" }, APP, null],
        ["@testuser.com.br sem tags", { email: "x@testuser.com.br" }, APP, null],
        ["prefixo em minúsculas não vale (case sensitive)", {}, "test-token-falso-de-teste-9999", null],
        ["resposta nula", null, APP, null],
        ["resposta de texto", "olá", APP, null],
        ["resposta em lista", [{ tags: ["test_user"] }], APP, null],
        ["resposta indefinida", undefined, APP, null],
        ["e-mail que não é texto", { tags: ["normal"], email: 123 }, APP, "producao"],
    ];
    for (const [rotulo, dados, token, esperado] of casos) {
        assertEquals(classificarAmbienteDaConta(dados, token), esperado, rotulo);
    }
});

// ── Admin de AGORA nas duas fontes (auditoria L3, 12/10/2026) ──────────────
// A porta desta edge é a MESMA de `estornar-pagamento` e do `cancelar` da
// `criar-pagamento` (`_shared/admin-atual.ts`): papel 'admin' em
// `profiles.role` E em `app_metadata.role`. Papéis contraditórios (alguém
// rebaixado em uma fonte só) não mexem nas chaves de pagamento — nas duas
// direções: nada lido, nada gravado, nenhuma chamada ao MP. A resposta é a
// MESMA de quem não é admin (401 com o recado de sempre).
for (
    const [rotulo, papelNoAuth, papelNoPerfil] of [
        ["só o Auth rebaixado (profiles ainda admin)", "customer", "admin"],
        ["só o profiles rebaixado (Auth ainda admin)", "admin", "customer"],
    ] as const
) {
    Deno.test(`credenciais-mercado-pago — papéis contraditórios, ${rotulo}: 401 e nada lido nem gravado`, async () => {
        const desfazerEnv = prepararEnv();
        const { cliente, estado } = supabaseFalso();
        const mp = buscarMpFalso(200, { id: 1, nickname: "Loja" });
        try {
            for (
                const corpo of [
                    { acao: "salvar", public_key: PUBLIC_KEY_FALSA, access_token: TOKEN_FALSO },
                    { acao: "ligar_pix" },
                    { acao: "ler" },
                ]
            ) {
                const resposta = await comFetch(fetchPapeisFalso(papelNoAuth, papelNoPerfil), () =>
                    handler(requisicao(corpo), { supabase: cliente, buscar: mp.buscar })
                );
                assertEquals(resposta.status, 401, `acao ${corpo.acao}`);
                assertEquals(
                    (await resposta.json()).erro,
                    "Não autorizado: só o dono da loja mexe nas chaves de pagamento.",
                );
            }
            assertEquals(estado.upserts.length, 0);
            assertEquals(estado.updatesLoja.length, 0);
            assertEquals(mp.anotacoes.length, 0);
        } finally {
            desfazerEnv();
        }
    });
}

// ── Só o DONO da loja troca as chaves (24/11/2026) ─────────────────────────
// Um administrador NOMEADO que pudesse trocar o Access Token desviaria as
// vendas da loja para a conta dele. Mudam o destino: `salvar` (e qualquer ação
// desconhecida, que nasce restrita). Ficam abertas a qualquer admin: `ler`,
// `testar` (usa a chave JÁ salva), `desligar_pix` (pausar) e `ligar_pix`
// (retomar, que só reconcilia com o que já está salvo).
//   D1 nomeado: salvar -> 403, e NADA gravado, na ficha nem no registro, e NADA
//      enviado ao Mercado Pago; ação desconhecida idem
//   D2 dono passa; D3 loja sem dono (tabela vazia) passa como antes
//   D4 leitura do dono falha -> 503 (nunca libera por falha), nada gravado
//   D5 ler/testar/ligar_pix/desligar_pix abertos ao nomeado, sem nem consultar o dono
//   D6 sem ser admin segue 401 antes de consultar o dono
//   D7 a leitura PADRÃO (sem donoAtual injetado) lê dono_da_loja pelo client
const ID_OUTRO_DONO = "dono-5555-6666";
const WEBHOOK_DO_INVASOR = "segredo-do-invasor-1234";

function donoFalso(dono: string | null | Error) {
    const leituras = { n: 0 };
    const donoAtual = async () => {
        leituras.n++;
        if (dono instanceof Error) throw dono;
        return dono;
    };
    return { donoAtual, leituras };
}

function chamarComDono(cliente: any, corpo: unknown, deps: Record<string, unknown>) {
    return comFetch(fetchAdminFalso, () =>
        handlerSemDonoInjetado(requisicao(corpo), { supabase: cliente, ...deps })
    );
}

/** Loja que JÁ vende: as três chaves salvas pelo dono e o teste passado. */
async function lojaJaVendendo(cliente: any) {
    const mp = buscarMpFalso(200, contaReal("Loja Teste"));
    const r = await chamarComDono(
        cliente,
        {
            acao: "salvar",
            public_key: PUBLIC_KEY_FALSA,
            access_token: TOKEN_FALSO,
            webhook_secret: WEBHOOK_FALSO,
        },
        { donoAtual: async () => ID_ADMIN, buscar: mp.buscar },
    );
    assertEquals(r.status, 200);
    return mp;
}

const SALVAR_OUTRO_TOKEN = {
    acao: "salvar",
    public_key: "APP_USR-22222222-2222-4222-8222-222222222222",
    access_token: TOKEN_FALSO_2,
    webhook_secret: WEBHOOK_DO_INVASOR,
};

Deno.test("credenciais-mercado-pago — D1: administrador NOMEADO não troca as chaves: 403, nada gravado e nada vai ao Mercado Pago", async () => {
    const desfazerEnv = prepararEnv();
    try {
        const { cliente, estado } = supabaseFalso();
        const mp = await lojaJaVendendo(cliente);
        const registroAntes = estado.valor;
        const lojaAntes = JSON.stringify(estado.loja);
        const upsertsAntes = estado.upserts.length;
        const updatesAntes = estado.updatesLoja.length;
        const chamadasAoMpAntes = mp.anotacoes.length;

        for (
            const corpo of [
                SALVAR_OUTRO_TOKEN,
                // só a Public Key, mantendo o token salvo: também muda o destino
                { acao: "salvar", public_key: SALVAR_OUTRO_TOKEN.public_key },
                { acao: "apagar_tudo" },
                {},
            ]
        ) {
            const { donoAtual } = donoFalso(ID_OUTRO_DONO);
            const resposta = await chamarComDono(cliente, corpo, { donoAtual, buscar: mp.buscar });
            const texto = await resposta.text();
            assertEquals(resposta.status, 403, JSON.stringify(corpo));
            assertEquals(
                JSON.parse(texto).erro,
                "Não autorizado: só o dono da loja mexe nas chaves de pagamento.",
            );
            assertEquals(texto.includes(TOKEN_FALSO_2), false);
        }
        assertEquals(estado.valor, registroAntes);
        assertEquals(JSON.stringify(estado.loja), lojaAntes);
        assertEquals(estado.upserts.length, upsertsAntes);
        assertEquals(estado.updatesLoja.length, updatesAntes);
        assertEquals(mp.anotacoes.length, chamadasAoMpAntes);
    } finally {
        desfazerEnv();
    }
});

Deno.test("credenciais-mercado-pago — D2/D3: o DONO troca as chaves, e a loja SEM dono cadastrado (tabela vazia) segue como antes", async () => {
    const desfazerEnv = prepararEnv();
    try {
        for (const [nome, dono] of [["dono", ID_ADMIN], ["sem dono", null]] as const) {
            const { cliente, estado } = supabaseFalso();
            const mp = buscarMpFalso(200, contaReal("Loja Teste"));
            const { donoAtual } = donoFalso(dono);
            const resposta = await chamarComDono(cliente, SALVAR_OUTRO_TOKEN, { donoAtual, buscar: mp.buscar });
            assertEquals(resposta.status, 200, nome);
            assertEquals(estado.upserts.length > 0, true, nome);
            // O teste de conexão rodou com o token NOVO (comportamento de sempre).
            assertEquals(mp.anotacoes[0].bearer, `Bearer ${TOKEN_FALSO_2}`, nome);
        }
        // uuid: a caixa não importa
        const { cliente } = supabaseFalso();
        const mp = buscarMpFalso(200, contaReal("Loja Teste"));
        const r = await chamarComDono(cliente, SALVAR_OUTRO_TOKEN, {
            donoAtual: async () => ID_ADMIN.toUpperCase(),
            buscar: mp.buscar,
        });
        assertEquals(r.status, 200);
    } finally {
        desfazerEnv();
    }
});

Deno.test("credenciais-mercado-pago — D4: a leitura do dono FALHA -> 503 e salvar não grava nada (nunca libera por falha)", async () => {
    const desfazerEnv = prepararEnv();
    try {
        const { cliente, estado } = supabaseFalso();
        const mp = await lojaJaVendendo(cliente);
        const registroAntes = estado.valor;
        const updatesAntes = estado.updatesLoja.length;
        const chamadasAoMpAntes = mp.anotacoes.length;
        const { donoAtual, leituras } = donoFalso(
            new Error("permission denied for table dono_da_loja SEGREDO-DO-BANCO"),
        );
        let resposta: Response;
        const logs: string[] = [];
        const erroOriginal = console.error;
        console.error = (...args: unknown[]) => logs.push(args.map(String).join(" "));
        try {
            resposta = await chamarComDono(cliente, SALVAR_OUTRO_TOKEN, { donoAtual, buscar: mp.buscar });
        } finally {
            console.error = erroOriginal;
        }
        const texto = await resposta.text();
        assertEquals(resposta.status, 503);
        assertEquals(leituras.n, 1);
        assertEquals(texto.includes("SEGREDO-DO-BANCO"), false);
        assertEquals(logs.join("\n").includes("SEGREDO-DO-BANCO"), false);
        assertEquals(estado.valor, registroAntes);
        assertEquals(estado.updatesLoja.length, updatesAntes);
        assertEquals(mp.anotacoes.length, chamadasAoMpAntes);
    } finally {
        desfazerEnv();
    }
});

Deno.test("credenciais-mercado-pago — D5: ler, testar, pausar e retomar seguem abertos ao NOMEADO, usam só a chave já salva e nem consultam o dono", async () => {
    const desfazerEnv = prepararEnv();
    try {
        const { cliente, estado } = supabaseFalso();
        await lojaJaVendendo(cliente);
        // O dono do banco está fora do ar: as ações abertas não podem depender dele.
        const { donoAtual, leituras } = donoFalso(new Error("fora do ar"));
        const tokenAntes = JSON.parse(estado.valor!).token_cifrado;

        const mp = buscarMpFalso(200, contaReal("Loja Teste"));
        const ler = await chamarComDono(cliente, { acao: "ler" }, { donoAtual });
        assertEquals(ler.status, 200);

        const testar = await chamarComDono(cliente, { acao: "testar" }, { donoAtual, buscar: mp.buscar });
        assertEquals(testar.status, 200);
        // Falou com o MP com a chave JÁ salva — ninguém escolheu outra.
        assertEquals(mp.anotacoes[0].bearer, `Bearer ${TOKEN_FALSO}`);

        const pausar = await chamarComDono(cliente, { acao: "desligar_pix" }, { donoAtual });
        assertEquals(pausar.status, 200);
        assertEquals((await pausar.json()).pausado, true);
        assertEquals(estado.loja.pagamento_online, false);

        const retomar = await chamarComDono(cliente, { acao: "ligar_pix" }, { donoAtual });
        assertEquals(retomar.status, 200);
        assertEquals(estado.loja.pagamento_online, true);

        assertEquals(leituras.n, 0);
        // Nada disso trocou a chave nem a conta.
        assertEquals(JSON.parse(estado.valor!).token_cifrado, tokenAntes);
    } finally {
        desfazerEnv();
    }
});

Deno.test("credenciais-mercado-pago — D6: sem ser admin continua 401, ANTES de consultar o dono", async () => {
    const desfazerEnv = prepararEnv();
    try {
        const { cliente, estado } = supabaseFalso();
        const { donoAtual, leituras } = donoFalso(ID_OUTRO_DONO);
        const resposta = await comFetch(fetchClienteFalso, () =>
            handlerSemDonoInjetado(requisicao(SALVAR_OUTRO_TOKEN), { supabase: cliente, donoAtual })
        );
        assertEquals(resposta.status, 401);
        assertEquals(leituras.n, 0);
        assertEquals(estado.upserts.length, 0);
    } finally {
        desfazerEnv();
    }
});

Deno.test("credenciais-mercado-pago — D7: a leitura PADRÃO lê dono_da_loja pelo client da function (nomeado 403, dono e tabela vazia passam, erro e forma estranha 503)", async () => {
    const desfazerEnv = prepararEnv();
    try {
        const casos: Array<[string, unknown, number]> = [
            ["nomeado", { data: [{ user_id: ID_OUTRO_DONO }], error: null }, 403],
            ["dono", { data: [{ user_id: ID_ADMIN }], error: null }, 200],
            ["tabela vazia", { data: [], error: null }, 200],
            ["tabela ausente (migration 1383 não aplicada)", { data: null, error: { message: "relation does not exist", code: "42P01" } }, 503],
            ["resposta sem lista", { data: null, error: null }, 503],
            ["a consulta lança", new Error("rede caiu"), 503],
        ];
        for (const [nome, resposta, esperado] of casos) {
            const { cliente, estado } = supabaseFalso();
            const lidas: string[] = [];
            const fromOriginal = cliente.from;
            cliente.from = (tabela: string) =>
                tabela === "dono_da_loja"
                    ? {
                        select: (colunas: string) => {
                            lidas.push(colunas);
                            if (resposta instanceof Error) throw resposta;
                            return Promise.resolve(resposta);
                        },
                    }
                    : fromOriginal(tabela);
            const mp = buscarMpFalso(200, contaReal("Loja Teste"));
            const r = await chamarComDono(cliente, SALVAR_OUTRO_TOKEN, { buscar: mp.buscar });
            assertEquals(r.status, esperado, nome);
            assertEquals(lidas, ["user_id"], nome);
            if (esperado !== 200) {
                assertEquals(estado.upserts.length, 0, nome);
                assertEquals(estado.updatesLoja.length, 0, nome);
                assertEquals(mp.anotacoes.length, 0, nome);
            }
        }
    } finally {
        desfazerEnv();
    }
});

Deno.test("credenciais-mercado-pago — CONTROLE: admin nas duas fontes passa a porta e lê", async () => {
    const desfazerEnv = prepararEnv();
    const { cliente } = supabaseFalso();
    try {
        const resposta = await comFetch(fetchPapeisFalso("admin", "admin"), () =>
            handler(requisicao({ acao: "ler" }), { supabase: cliente })
        );
        assertEquals(resposta.status, 200);
    } finally {
        desfazerEnv();
    }
});
