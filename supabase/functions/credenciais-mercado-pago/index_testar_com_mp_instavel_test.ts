// @ts-nocheck
// "Testar conexão" quando o Mercado Pago está INSTÁVEL (02/12/2026). Dinheiro:
// esta ação liga e DESLIGA o pagamento pelo app da loja. O defeito que estes
// testes prendem: "o Mercado Pago não respondeu" (tempo esgotado, rede, 429,
// 5xx, resposta torta) valia o mesmo que "chave RECUSADA" e desligava a loja —
// em dia de queda do Mercado Pago, lojistas tocando em "Testar conexão"
// derrubariam lojas boas.
//
// A régua (decisão do sócio, 02/12/2026): SÓ a chave RECUSADA de verdade
// (401/403 duas vezes seguidas na mesma tentativa, com ~3 s entre elas)
// desliga. Qualquer "não sei" NÃO mexe no estado (nem liga, nem desliga) e
// devolve um recado claro. Chaves, tokens e contas são todos FALSOS e legíveis;
// nenhuma chamada real ao Mercado Pago nem ao Supabase (dublês).
import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.177.0/testing/asserts.ts";

const fetchNativo = globalThis.fetch;
const ID_ADMIN = "admin-1111-2222";

const fetchAdminFalso = ((input: any) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (dados: unknown) =>
        new Response(JSON.stringify(dados), { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("/auth/v1/user")) {
        return json({
            id: ID_ADMIN,
            email: "admin@teste.local",
            aud: "authenticated",
            role: "authenticated",
            app_metadata: { provider: "email", role: "admin" },
        });
    }
    if (url.includes("/rest/v1/profiles")) return json({ id: ID_ADMIN, role: "admin" });
    return new Response(JSON.stringify({ message: "fora do roteiro" }), { status: 404 });
}) as any;

globalThis.fetch = fetchAdminFalso;
const { handler: handlerSemDono } = await import("./index.ts");
globalThis.fetch = fetchNativo;

const CHAVE_CIFRA = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256)));
const PUBLIC_KEY = "APP_USR-11111111-1111-4111-8111-111111111111";
const TOKEN = "APP_USR-token-falso-de-teste-9999";
const WEBHOOK = "segredo-falso-de-webhook-7777";
const CONTA_REAL = { id: 1, nickname: "Loja Teste", email: "dono@minhaloja.com.br", tags: ["normal"], site_id: "MLB" };

/** O recado exato (português simples) quando o Mercado Pago não deu resposta conclusiva. */
const RECADO_SEM_RESPOSTA =
    "Não conseguimos falar com o Mercado Pago agora. Seu pagamento ficou como estava. Tente de novo em alguns minutos.";

async function comAmbiente<T>(executar: () => Promise<T>): Promise<T> {
    const pares: Array<[string, string]> = [
        ["SUPABASE_URL", "https://supa-fake.local"],
        ["SUPABASE_PUBLISHABLE_KEYS", JSON.stringify({ default: "anon-de-teste" })],
        ["SUPABASE_SECRET_KEYS", JSON.stringify({ default: "service-role-de-teste" })],
        ["MP_CHAVES_ENCRYPTION_KEY", CHAVE_CIFRA],
        ["MP_SANDBOX_PAYER_EMAIL", ""],
    ];
    const anteriores = pares.map(([chave]) => [chave, Deno.env.get(chave)] as const);
    for (const [chave, valor] of pares) Deno.env.set(chave, valor);
    try {
        return await executar();
    } finally {
        for (const [chave, anterior] of anteriores) {
            if (anterior === undefined) Deno.env.delete(chave);
            else Deno.env.set(chave, anterior);
        }
    }
}

function banco() {
    const estado = {
        valor: null as string | null,
        loja: { pagamento_online: false, mp_public_key: null as string | null },
        updatesLoja: [] as any[],
        upserts: [] as any[],
    };
    const appSettings = {
        select() {
            return this;
        },
        eq() {
            return this;
        },
        maybeSingle() {
            return Promise.resolve({ data: estado.valor ? { value: estado.valor } : null, error: null });
        },
        upsert(linha: any) {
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
            Object.assign(estado.loja, linha);
            const resultado = { error: null, data: [{ id: 1 }] };
            const fim = {
                select: () => Promise.resolve(resultado),
                then: (ok: any, falhou: any) => Promise.resolve(resultado).then(ok, falhou),
            };
            return { eq: () => fim };
        },
    };
    return {
        cliente: {
            from: (nome: string) => (nome === "store_config" ? storeConfig : appSettings),
            rpc: (nome: string) => {
                assertEquals(nome, "pagamentos_a_reconciliar");
                return Promise.resolve({ data: [], error: null });
            },
        },
        estado,
        registro: () => JSON.parse(estado.valor!),
    };
}

/** Um passo do roteiro do Mercado Pago: status HTTP, ou uma falha de rede, ou um corpo torto. */
type Passo = number | "rede" | "tempo" | "torto";

/** Dublê do Mercado Pago que segue um ROTEIRO e conta as chamadas; chamar a mais é falha do teste. */
function roteiro(...passos: Passo[]) {
    const chamadas: string[] = [];
    const buscar = async (url: any, init?: RequestInit) => {
        const bearer = new Headers(init?.headers).get("Authorization") ?? "";
        chamadas.push(bearer);
        const passo = passos[chamadas.length - 1];
        if (passo === undefined) throw new Error("chamada a mais ao Mercado Pago além do roteiro");
        if (passo === "rede") throw new TypeError("falha de rede simulada");
        if (passo === "tempo") throw new DOMException("Tempo de espera do Mercado Pago esgotado.", "AbortError");
        if (passo === "torto") return new Response("<html>isto nao e json", { status: 200 });
        return new Response(JSON.stringify(passo === 200 ? CONTA_REAL : { message: "erro simulado" }), {
            status: passo,
            headers: { "Content-Type": "application/json" },
        });
    };
    return { buscar, chamadas };
}

type Ctx = {
    b: ReturnType<typeof banco>;
    esperas: number[];
    /** Relógio de mentira (ms): quando existe, a function o lê e a espera o avança. */
    relogio?: { t: number };
    /** A espera demora mais que o pedido (timer atrasado), em ms. */
    atrasoDaEspera?: number;
};

/** Roda uma chamada ao handler capturando TUDO que a function escreve em log. */
async function chamar(ctx: Ctx, corpo: unknown, buscar?: any) {
    const logs: string[] = [];
    const originais = { log: console.log, warn: console.warn, error: console.error, info: console.info };
    const capturar = (...args: unknown[]) => void logs.push(args.map((a) => String(a)).join(" "));
    console.log = console.warn = console.error = console.info = capturar;
    const anteriorFetch = globalThis.fetch;
    globalThis.fetch = fetchAdminFalso;
    try {
        const resposta = await handlerSemDono(
            new Request("http://local/credenciais-mercado-pago", {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-de-teste" },
                body: JSON.stringify(corpo),
            }),
            {
                supabase: ctx.b.cliente,
                donoAtual: async () => null,
                esperar: async (ms: number) => {
                    ctx.esperas.push(ms);
                    if (ctx.relogio) ctx.relogio.t += ms + (ctx.atrasoDaEspera ?? 0);
                },
                ...(ctx.relogio ? { relogio: () => ctx.relogio!.t } : {}),
                ...(buscar ? { buscar } : {}),
            },
        );
        return { status: resposta.status, corpo: await resposta.json(), logs: logs.join("\n") };
    } finally {
        globalThis.fetch = anteriorFetch;
        Object.assign(console, originais);
    }
}

/** Loja completa e LIGADA (as 3 chaves salvas, teste ok, ficha acesa) — o dublê já gravou tudo. */
async function lojaVendendo(): Promise<Ctx> {
    const ctx: Ctx = { b: banco(), esperas: [] };
    const r = await chamar(
        ctx,
        { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN, webhook_secret: WEBHOOK },
        roteiro(200).buscar,
    );
    assertEquals(r.status, 200);
    assertEquals(ctx.b.estado.loja.pagamento_online, true, "preparo: a loja nasce vendendo");
    ctx.b.estado.updatesLoja.length = 0;
    ctx.b.estado.upserts.length = 0;
    ctx.esperas.length = 0;
    return ctx;
}

/** Foto do que o dublê guarda: o registro (texto exato) e a ficha. */
function foto(ctx: Ctx) {
    return { registro: ctx.b.estado.valor, ficha: { ...ctx.b.estado.loja } };
}

function semSegredo(texto: string) {
    assertEquals(texto.includes(TOKEN), false, "o token nunca aparece");
    assertEquals(texto.includes(WEBHOOK), false, "a chave de notificações nunca aparece");
}

// ── Só a chave RECUSADA de verdade desliga ──────────────────────────────────

Deno.test("200: chave válida, a loja segue vendendo e o MP é chamado UMA vez (sem espera)", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const mp = roteiro(200);
        const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
        assertEquals(r.status, 200);
        assertEquals(r.corpo.conectado, true);
        assertEquals(r.corpo.pix_ligado, true);
        assertEquals(mp.chamadas.length, 1);
        assertEquals(mp.chamadas[0], `Bearer ${TOKEN}`);
        assertEquals(ctx.esperas, []);
        semSegredo(JSON.stringify(r.corpo) + r.logs);
    });
});

for (const recusa of [401, 403] as const) {
    Deno.test(`${recusa} + ${recusa} na mesma tentativa (~3 s entre elas): chave RECUSADA de verdade, desliga o pagamento`, async () => {
        await comAmbiente(async () => {
            const ctx = await lojaVendendo();
            const mp = roteiro(recusa, recusa);
            const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
            assertEquals(r.status, 200);
            assertEquals(r.corpo.conectado, false);
            assertStringIncludes(r.corpo.mensagem, "recusou a chave");
            assertEquals(r.corpo.pix_ligado, false);
            assertEquals(ctx.b.estado.loja.pagamento_online, false);
            assertEquals(ctx.b.estado.updatesLoja, [{ pagamento_online: false }]);
            assertStringIncludes(r.corpo.aviso, "Desliguei o pagamento pelo app");
            assertEquals(ctx.b.registro().ultimo_teste.conectado, false);
            assertEquals(mp.chamadas.length, 2, "a recusa é conferida uma segunda vez");
            assertEquals(ctx.esperas, [3000], "com ~3 s entre as duas tentativas");
            semSegredo(JSON.stringify(r.corpo) + r.logs);
        });
    });
}

Deno.test("401 uma vez e depois 200: foi engano, a chave vale — NÃO desliga e o teste fica verde", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const mp = roteiro(401, 200);
        const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
        assertEquals(r.status, 200);
        assertEquals(r.corpo.conectado, true);
        assertEquals(r.corpo.pix_ligado, true);
        assertEquals(ctx.b.estado.loja.pagamento_online, true);
        assertEquals(ctx.b.estado.updatesLoja, []);
        assertEquals(ctx.b.registro().ultimo_teste.conectado, true);
        assertEquals(mp.chamadas.length, 2);
        assertEquals(ctx.esperas, [3000]);
    });
});

Deno.test("403 uma vez e depois 200: também NÃO desliga", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const r = await chamar(ctx, { acao: "testar" }, roteiro(403, 200).buscar);
        assertEquals(r.corpo.conectado, true);
        assertEquals(ctx.b.estado.loja.pagamento_online, true);
    });
});

// ── Qualquer "não sei" deixa tudo como estava ───────────────────────────────

const NAO_SEI: Array<{ nome: string; passos: Passo[]; esperas: number[] }> = [
    { nome: "429 (Mercado Pago pediu calma)", passos: [429], esperas: [] },
    { nome: "500", passos: [500], esperas: [] },
    { nome: "503", passos: [503], esperas: [] },
    { nome: "tempo esgotado", passos: ["tempo"], esperas: [] },
    { nome: "rede caída", passos: ["rede"], esperas: [] },
    { nome: "200 com resposta torta (não é JSON)", passos: ["torto"], esperas: [] },
    { nome: "401 e depois 500 (a conferência não fechou)", passos: [401, 500], esperas: [3000] },
    { nome: "401 e depois tempo esgotado", passos: [401, "tempo"], esperas: [3000] },
    { nome: "401 e depois rede caída", passos: [401, "rede"], esperas: [3000] },
    { nome: "403 e depois 429", passos: [403, 429], esperas: [3000] },
];

for (const caso of NAO_SEI) {
    Deno.test(`não sei — ${caso.nome}: loja vendendo continua vendendo, NADA gravado, recado claro`, async () => {
        await comAmbiente(async () => {
            const ctx = await lojaVendendo();
            const antes = foto(ctx);
            const mp = roteiro(...caso.passos);
            const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
            // Contrato que a tela já consome: não-2xx com { erro } vira aviso na
            // tela (erroAmigavel) sem mexer no estado mostrado.
            assertEquals(r.status, 503);
            assertEquals(r.corpo, { erro: RECADO_SEM_RESPOSTA });
            assertEquals(foto(ctx), antes, "registro e ficha exatamente como estavam");
            assertEquals(ctx.b.estado.upserts, [], "nenhuma gravação do registro");
            assertEquals(ctx.b.estado.updatesLoja, [], "nenhuma escrita na ficha");
            assertEquals(ctx.b.estado.loja.pagamento_online, true);
            assertEquals(mp.chamadas.length, caso.passos.length);
            assertEquals(ctx.esperas, caso.esperas);
            semSegredo(JSON.stringify(r.corpo) + r.logs);
        });
    });
}

Deno.test("não sei com a loja JÁ desligada: segue desligada (não liga por 'não sei') e o último teste não é sobrescrito", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        // Chave recusada de verdade: desliga e grava teste vermelho.
        await chamar(ctx, { acao: "testar" }, roteiro(401, 401).buscar);
        assertEquals(ctx.b.estado.loja.pagamento_online, false);
        const antes = foto(ctx);
        ctx.b.estado.updatesLoja.length = 0;
        ctx.b.estado.upserts.length = 0;
        const r = await chamar(ctx, { acao: "testar" }, roteiro(500).buscar);
        assertEquals(r.status, 503);
        assertEquals(foto(ctx), antes);
        assertEquals(ctx.b.estado.updatesLoja, []);
        assertEquals(ctx.b.registro().ultimo_teste.conectado, false, "o teste vermelho de antes continua valendo");
    });
});

Deno.test("não sei com a loja que NUNCA foi ligada (chaves salvas, sem teste ok): nada muda", async () => {
    await comAmbiente(async () => {
        const ctx: Ctx = { b: banco(), esperas: [] };
        // Salvar com o MP fora do ar: chaves guardadas, pagamento desligado.
        const s = await chamar(
            ctx,
            { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN, webhook_secret: WEBHOOK },
            roteiro(500).buscar,
        );
        assertEquals(s.status, 200);
        assertEquals(ctx.b.estado.loja.pagamento_online, false);
        const antes = foto(ctx);
        const r = await chamar(ctx, { acao: "testar" }, roteiro("tempo").buscar);
        assertEquals(r.status, 503);
        assertEquals(r.corpo, { erro: RECADO_SEM_RESPOSTA });
        assertEquals(foto(ctx), antes);
    });
});

// ── A mesma chave testada de novo, e a pausa da lojista ─────────────────────

Deno.test("mesma chave testada de novo: recusada desliga; depois 200 religa; depois 'não sei' não desliga", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const a = await chamar(ctx, { acao: "testar" }, roteiro(401, 401).buscar);
        assertEquals(a.corpo.pix_ligado, false);
        const b = await chamar(ctx, { acao: "testar" }, roteiro(200).buscar);
        assertEquals(b.status, 200);
        assertEquals(b.corpo.conectado, true);
        assertEquals(b.corpo.pix_ligado, true, "chave válida e lojista não pausou: religa sozinho");
        assertEquals(ctx.b.estado.loja.pagamento_online, true);
        const c = await chamar(ctx, { acao: "testar" }, roteiro(500).buscar);
        assertEquals(c.status, 503);
        assertEquals(ctx.b.estado.loja.pagamento_online, true);
        assertEquals(ctx.b.registro().ultimo_teste.conectado, true);
    });
});

Deno.test("pausa manual da lojista VENCE: chave válida não religa; chave recusada mantém pausado", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const pausa = await chamar(ctx, { acao: "desligar_pix" });
        assertEquals(pausa.status, 200);
        assertEquals(ctx.b.estado.loja.pagamento_online, false);
        const ok = await chamar(ctx, { acao: "testar" }, roteiro(200).buscar);
        assertEquals(ok.status, 200);
        assertEquals(ok.corpo.conectado, true);
        assertEquals(ok.corpo.pausado, true);
        assertEquals(ok.corpo.pix_ligado, false, "pausou: salvar ou testar não religam");
        assertEquals(ctx.b.estado.loja.pagamento_online, false);
        const recusada = await chamar(ctx, { acao: "testar" }, roteiro(401, 401).buscar);
        assertEquals(recusada.corpo.pausado, true);
        assertEquals(recusada.corpo.pix_ligado, false);
        // E um 'não sei' com a loja pausada também não muda nada.
        const antes = foto(ctx);
        const incerta = await chamar(ctx, { acao: "testar" }, roteiro(500).buscar);
        assertEquals(incerta.status, 503);
        assertEquals(foto(ctx), antes);
    });
});

// ── O recado e o log nunca carregam segredo ─────────────────────────────────

Deno.test("falha de rede: o log do servidor guarda o código seguro da causa técnica, nunca err.message bruto, token nem chave de notificações", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const r = await chamar(ctx, { acao: "testar" }, roteiro("rede").buscar);
        assertEquals(r.status, 503);
        assertStringIncludes(r.logs, "TypeError");
        assertEquals(r.logs.includes("falha de rede simulada"), false);
        semSegredo(r.logs + JSON.stringify(r.corpo));
        assertEquals(r.corpo.erro.includes("Bearer"), false);
        assertEquals(Object.keys(r.corpo), ["erro"]);
    });
});

// ── A1: o teste inteiro cabe num ORÇAMENTO de tempo (a tela espera 20 s) ─────
// 401 rápido + 3 s de espera + 2ª chamada pendurada 15 s passava de 18 s, colado
// no prazo da tela; a tela relia o estado ANTES de o servidor terminar e podia
// mostrar "ligado" com a loja já desligada. O orçamento total é de 14 s.

const ORCAMENTO_MS = 14_000;

type PassoComRelogio = { status?: number; demoraMs: number; pendura?: boolean };

/** Mercado Pago de mentira com latência: avança o relógio e anota o prazo que recebeu. */
function mpComRelogio(ctx: Ctx, ...passos: PassoComRelogio[]) {
    const prazos: Array<number | undefined> = [];
    const buscar = async (_url: any, _init?: RequestInit, tempoMs?: number) => {
        prazos.push(tempoMs);
        const passo = passos[prazos.length - 1];
        if (passo === undefined) throw new Error("chamada a mais ao Mercado Pago além do roteiro");
        if (passo.pendura) {
            // Pendurado até o prazo estourar (é o que o fetchComTempo faz).
            ctx.relogio!.t += tempoMs ?? 15_000;
            throw new DOMException("Tempo de espera do Mercado Pago esgotado.", "AbortError");
        }
        ctx.relogio!.t += passo.demoraMs;
        const status = passo.status ?? 200;
        return new Response(JSON.stringify(status === 200 ? CONTA_REAL : { message: "erro simulado" }), { status });
    };
    return { buscar, prazos };
}

async function lojaComRelogio(): Promise<Ctx> {
    const ctx = await lojaVendendo();
    ctx.relogio = { t: 1_000_000 };
    return ctx;
}

Deno.test("A1 orçamento: 401 rápido + 401 rápido — prazos 7 s e 8 s, cabe em 14 s, e desliga (recusada de verdade)", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaComRelogio();
        const inicio = ctx.relogio!.t;
        const mp = mpComRelogio(ctx, { status: 401, demoraMs: 500 }, { status: 401, demoraMs: 500 });
        const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
        assertEquals(r.status, 200);
        assertEquals(r.corpo.pix_ligado, false);
        assertEquals(mp.prazos, [7000, 8000]);
        assert(ctx.relogio!.t - inicio <= ORCAMENTO_MS);
    });
});

Deno.test("A1 orçamento: 401 lento (7 s) e a 2ª chamada pendurada — a 2ª só recebe o que sobra (4 s), tudo em 14 s, e é 'não sei'", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaComRelogio();
        const inicio = ctx.relogio!.t;
        const antes = foto(ctx);
        const mp = mpComRelogio(ctx, { status: 401, demoraMs: 7000 }, { pendura: true, demoraMs: 0 });
        const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
        assertEquals(r.status, 503);
        assertEquals(mp.prazos, [7000, 4000]);
        assertEquals(ctx.relogio!.t - inicio, ORCAMENTO_MS);
        assertEquals(foto(ctx), antes);
    });
});

Deno.test("A1 orçamento: qualquer latência do 401, com a 2ª chamada pendurada, nunca passa de 14 s e nada muda", async () => {
    await comAmbiente(async () => {
        for (const latencia of [0, 500, 3000, 6000, 7000]) {
            const ctx = await lojaComRelogio();
            const inicio = ctx.relogio!.t;
            const antes = foto(ctx);
            const mp = mpComRelogio(ctx, { status: 401, demoraMs: latencia }, { pendura: true, demoraMs: 0 });
            const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
            assertEquals(r.status, 503, `latência ${latencia}`);
            assert(ctx.relogio!.t - inicio <= ORCAMENTO_MS, `latência ${latencia}: ${ctx.relogio!.t - inicio} ms`);
            assert(mp.prazos.every((p) => typeof p === "number" && p <= 8000), "toda chamada leva prazo menor que o padrão de 15 s");
            assertEquals(foto(ctx), antes);
        }
    });
});

Deno.test("A1 orçamento: a 1ª chamada pendurada também é limitada (7 s), sem espera nem 2ª chamada", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaComRelogio();
        const inicio = ctx.relogio!.t;
        const mp = mpComRelogio(ctx, { pendura: true, demoraMs: 0 });
        const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
        assertEquals(r.status, 503);
        assertEquals(mp.prazos, [7000]);
        assertEquals(ctx.esperas, []);
        assert(ctx.relogio!.t - inicio <= ORCAMENTO_MS);
    });
});

Deno.test("A1 orçamento: 401 que chegou tarde demais (sobra menos que o mínimo) NÃO é confirmado nem desliga: 'não sei', sem espera e sem 2ª chamada", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaComRelogio();
        const antes = foto(ctx);
        // O dublê ignora o prazo (como um fetch que não obedece): 12 s para devolver o 401.
        const mp = mpComRelogio(ctx, { status: 401, demoraMs: 12_000 });
        const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
        assertEquals(r.status, 503);
        assertEquals(r.corpo, { erro: RECADO_SEM_RESPOSTA });
        assertEquals(mp.prazos.length, 1);
        assertEquals(ctx.esperas, []);
        assertEquals(foto(ctx), antes);
    });
});

Deno.test("A1 orçamento: a espera atrasou (timer lento) e já não sobra o mínimo — a 2ª chamada não é feita e nada muda", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaComRelogio();
        ctx.atrasoDaEspera = 3000;
        const antes = foto(ctx);
        // 401 em 6 s: antes da espera ainda sobram 5 s; depois dela (6 s) sobram só 2 s.
        const mp = mpComRelogio(ctx, { status: 401, demoraMs: 6000 });
        const r = await chamar(ctx, { acao: "testar" }, mp.buscar);
        assertEquals(r.status, 503);
        assertEquals(mp.prazos.length, 1);
        assertEquals(foto(ctx), antes);
    });
});

// ── A2: o teste não pode regravar a chave ANTIGA por cima de uma chave nova ──
// O `testar` lê o registro, fala com o MP (segundos) e grava. Se outro admin ou
// outra aba salvar uma chave nova nesse meio-tempo, gravar a partir da leitura
// antiga apagaria a chave nova (loja sem pagamento) — e o resultado do teste é
// da chave ANTIGA, não pode virar o "teste verde" da nova.

const OUTRA_PUBLIC_KEY = "APP_USR-99999999-9999-4999-8999-999999999999";
const TOKEN_2 = "APP_USR-token-falso-de-teste-trocado-8888";
const OUTRO_WEBHOOK = "outro-segredo-falso-5555";
const RECADO_MUDOU =
    "As chaves foram alteradas enquanto testávamos, então não guardei este resultado e o pagamento ficou como estava. Toque em Testar conexão de novo.";

/** MP de mentira que, no meio do teste, deixa OUTRO admin mexer (roda `durante`) e responde 200. */
function mpEmQueAlguemMexeDurante(durante: () => Promise<void>) {
    return async () => {
        await durante();
        return new Response(JSON.stringify(CONTA_REAL), { status: 200 });
    };
}

Deno.test("A2: outro admin salva token NOVO durante o teste -> o teste NÃO regrava a chave antiga, não guarda o resultado e avisa", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        let depoisDoSalvar: ReturnType<typeof foto> | null = null;
        let escritasDepois = 0;
        const buscar = mpEmQueAlguemMexeDurante(async () => {
            const s = await chamar(
                ctx,
                { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_2, webhook_secret: WEBHOOK },
                roteiro(200).buscar,
            );
            assertEquals(s.status, 200);
            depoisDoSalvar = foto(ctx);
            escritasDepois = ctx.b.estado.upserts.length + ctx.b.estado.updatesLoja.length;
        });
        const r = await chamar(ctx, { acao: "testar" }, buscar);
        assertEquals(r.status, 409);
        assertEquals(r.corpo, { erro: RECADO_MUDOU });
        assertEquals(foto(ctx), depoisDoSalvar, "a chave nova segue intacta");
        assertEquals(ctx.b.registro().mascara_token, "••••8888");
        assertEquals(ctx.b.estado.upserts.length + ctx.b.estado.updatesLoja.length, escritasDepois, "o teste não escreveu nada");
        semSegredo(JSON.stringify(r.corpo) + r.logs);
    });
});

Deno.test("A2: outro admin troca só o token durante o teste (mesma Public Key e mesma chave de notificações) -> também não grava por cima", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        let depoisDoSalvar: ReturnType<typeof foto> | null = null;
        const buscar = mpEmQueAlguemMexeDurante(async () => {
            const s = await chamar(ctx, { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_2 }, roteiro(200).buscar);
            assertEquals(s.status, 200);
            depoisDoSalvar = foto(ctx);
        });
        const r = await chamar(ctx, { acao: "testar" }, buscar);
        assertEquals(r.status, 409);
        assertEquals(foto(ctx), depoisDoSalvar);
        assertEquals(ctx.b.registro().mascara_token, "••••8888");
    });
});

Deno.test("A2: outro admin troca só a Public Key durante o teste -> também não grava por cima", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        let depoisDoSalvar: ReturnType<typeof foto> | null = null;
        const buscar = mpEmQueAlguemMexeDurante(async () => {
            const s = await chamar(ctx, { acao: "salvar", public_key: OUTRA_PUBLIC_KEY }, roteiro(200).buscar);
            assertEquals(s.status, 200);
            depoisDoSalvar = foto(ctx);
        });
        const r = await chamar(ctx, { acao: "testar" }, buscar);
        assertEquals(r.status, 409);
        assertEquals(foto(ctx), depoisDoSalvar);
        assertEquals(ctx.b.registro().public_key, OUTRA_PUBLIC_KEY);
    });
});

Deno.test("A2: outro admin troca só a chave de notificações durante o teste -> também não grava por cima", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        let depoisDoSalvar: ReturnType<typeof foto> | null = null;
        const buscar = mpEmQueAlguemMexeDurante(async () => {
            const s = await chamar(
                ctx,
                { acao: "salvar", public_key: PUBLIC_KEY, webhook_secret: OUTRO_WEBHOOK },
                roteiro(200).buscar,
            );
            assertEquals(s.status, 200);
            depoisDoSalvar = foto(ctx);
        });
        const r = await chamar(ctx, { acao: "testar" }, buscar);
        assertEquals(r.status, 409);
        assertEquals(foto(ctx), depoisDoSalvar);
    });
});

Deno.test("A2 (controle): só a PAUSA muda durante o teste -> o teste grava, a pausa é preservada e a loja não religa", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const tokenAntes = ctx.b.registro().token_cifrado;
        const buscar = mpEmQueAlguemMexeDurante(async () => {
            const p = await chamar(ctx, { acao: "desligar_pix" });
            assertEquals(p.status, 200);
        });
        const r = await chamar(ctx, { acao: "testar" }, buscar);
        assertEquals(r.status, 200);
        assertEquals(r.corpo.conectado, true);
        assertEquals(r.corpo.pausado, true);
        assertEquals(r.corpo.pix_ligado, false);
        assertEquals(ctx.b.registro().pagamento_pausado, true);
        assertEquals(ctx.b.registro().token_cifrado, tokenAntes);
        assertEquals(ctx.b.estado.loja.pagamento_online, false);
    });
});

Deno.test("A2: o registro some durante o teste -> não recria nada a partir da leitura antiga", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const buscar = mpEmQueAlguemMexeDurante(async () => {
            ctx.b.estado.valor = null;
        });
        const r = await chamar(ctx, { acao: "testar" }, buscar);
        assertEquals(r.status, 409);
        assertEquals(ctx.b.estado.valor, null);
        assertEquals(ctx.b.estado.upserts, []);
    });
});

// ── D1: salvar com o MESMO token e o MP sem responder não desliga loja boa ───
// Mudar só a Public Key ou a chave de notificações (que o /users/me nem testa)
// roda o teste com o token que já vendia. Com o Mercado Pago fora do ar isso
// desligava a loja — o mesmo defeito do "Testar conexão".

const RECADO_SALVAR_SEM_RESPOSTA =
    "Não conseguimos falar com o Mercado Pago agora, então não salvei as alterações. Seu pagamento ficou como estava. Tente salvar de novo em alguns minutos.";

const SALVAR_MESMO_TOKEN: Array<{ nome: string; corpo: Record<string, unknown> }> = [
    { nome: "só a Public Key", corpo: { acao: "salvar", public_key: OUTRA_PUBLIC_KEY } },
    {
        nome: "só a chave de notificações",
        corpo: { acao: "salvar", public_key: PUBLIC_KEY, webhook_secret: OUTRO_WEBHOOK },
    },
    {
        nome: "o mesmo token colado de novo",
        corpo: { acao: "salvar", public_key: OUTRA_PUBLIC_KEY, access_token: TOKEN },
    },
];

for (const caso of SALVAR_MESMO_TOKEN) {
    for (const incerta of [500, 429, "rede", "tempo", "torto"] as const) {
        Deno.test(`D1: salvar ${caso.nome} com o MP sem resposta (${incerta}) -> 503, loja segue vendendo, NADA gravado`, async () => {
            await comAmbiente(async () => {
                const ctx = await lojaVendendo();
                const antes = foto(ctx);
                const r = await chamar(ctx, caso.corpo, roteiro(incerta).buscar);
                assertEquals(r.status, 503);
                assertEquals(r.corpo, { erro: RECADO_SALVAR_SEM_RESPOSTA });
                assertEquals(foto(ctx), antes, "registro, teste antigo e ficha exatamente como estavam");
                assertEquals(ctx.b.estado.upserts, []);
                assertEquals(ctx.b.estado.updatesLoja, []);
                assertEquals(ctx.b.estado.loja.pagamento_online, true);
                assertEquals(ctx.b.registro().ultimo_teste.conectado, true);
                semSegredo(JSON.stringify(r.corpo) + r.logs);
            });
        });
    }
}

Deno.test("D1 (controle): salvar com o MESMO token e o MP respondendo 200 salva normalmente (Public Key nova na ficha, segue ligada)", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const r = await chamar(ctx, { acao: "salvar", public_key: OUTRA_PUBLIC_KEY }, roteiro(200).buscar);
        assertEquals(r.status, 200);
        assertEquals(ctx.b.registro().public_key, OUTRA_PUBLIC_KEY);
        assertEquals(ctx.b.estado.loja.mp_public_key, OUTRA_PUBLIC_KEY);
        assertEquals(ctx.b.estado.loja.pagamento_online, true);
    });
});

Deno.test("D1 (controle): token NOVO com o MP sem resposta segue como hoje — chave não provada não liga: salva, desliga e avisa", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const r = await chamar(
            ctx,
            { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_2, webhook_secret: WEBHOOK },
            roteiro(500).buscar,
        );
        assertEquals(r.status, 200);
        assertEquals(r.corpo.pix_desligado, true);
        assertEquals(ctx.b.estado.loja.pagamento_online, false);
        assertEquals(ctx.b.registro().mascara_token, "••••8888");
        assertEquals(ctx.b.registro().ultimo_teste.conectado, false);
    });
});

// ── T1: salvar com o MESMO token confirma a recusa antes de desligar ─────────
// O `salvar` que só muda a Public Key ou a chave de notificações (ou cola o mesmo
// token) testa o token que JÁ vendia. Um 401 isolado do Mercado Pago (engano
// dele) desligava a loja boa: a mesma régua do "Testar conexão" — 401/403 duas
// vezes seguidas, ~3 s entre elas, dentro do mesmo orçamento de 14 s.

for (const caso of SALVAR_MESMO_TOKEN) {
    for (const recusa of [401, 403] as const) {
        Deno.test(`T1: salvar ${caso.nome}, ${recusa} UMA vez e depois 200 -> foi engano: NÃO desliga, salva e fica verde`, async () => {
            await comAmbiente(async () => {
                const ctx = await lojaVendendo();
                const mp = roteiro(recusa, 200);
                const r = await chamar(ctx, caso.corpo, mp.buscar);
                assertEquals(r.status, 200);
                assertEquals(mp.chamadas.length, 2, "a recusa é conferida uma segunda vez");
                assertEquals(ctx.esperas, [3000], "com ~3 s entre as duas tentativas");
                assertEquals(ctx.b.estado.loja.pagamento_online, true, "a loja segue vendendo");
                assertEquals(
                    ctx.b.estado.updatesLoja.some((u: any) => u.pagamento_online === false),
                    false,
                    "nenhuma escrita desligou o pagamento",
                );
                assertEquals(ctx.b.registro().ultimo_teste.conectado, true, "o teste guardado é o verde");
                assertEquals(r.corpo.pix_desligado, undefined);
                assertEquals(ctx.b.registro().public_key, caso.corpo.public_key);
                semSegredo(JSON.stringify(r.corpo) + r.logs);
            });
        });
    }
}

Deno.test("T1 (controle): salvar o mesmo token com 401 + 401 (recusada de verdade) desliga como sempre, avisa e grava", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const mp = roteiro(401, 401);
        const r = await chamar(ctx, { acao: "salvar", public_key: OUTRA_PUBLIC_KEY }, mp.buscar);
        assertEquals(r.status, 200);
        assertEquals(mp.chamadas.length, 2);
        assertEquals(ctx.esperas, [3000]);
        assertEquals(r.corpo.pix_desligado, true);
        assertStringIncludes(r.corpo.aviso, "Desliguei o pagamento pelo app");
        assertEquals(ctx.b.estado.loja.pagamento_online, false);
        assertEquals(ctx.b.registro().ultimo_teste.conectado, false);
        assertEquals(ctx.b.registro().public_key, OUTRA_PUBLIC_KEY);
        semSegredo(JSON.stringify(r.corpo) + r.logs);
    });
});

Deno.test("T1: salvar o mesmo token com 401 e depois 'não sei' -> 503, NADA gravado (a conferência não fechou)", async () => {
    await comAmbiente(async () => {
        for (const segundo of [500, "rede", "tempo"] as const) {
            const ctx = await lojaVendendo();
            const antes = foto(ctx);
            const r = await chamar(ctx, { acao: "salvar", public_key: OUTRA_PUBLIC_KEY }, roteiro(401, segundo).buscar);
            assertEquals(r.status, 503, `segundo passo ${segundo}`);
            assertEquals(r.corpo, { erro: RECADO_SALVAR_SEM_RESPOSTA });
            assertEquals(foto(ctx), antes);
            assertEquals(ctx.b.estado.upserts, []);
            assertEquals(ctx.b.estado.updatesLoja, []);
        }
    });
});

Deno.test("T1 orçamento: salvar o mesmo token com 401 + 401 rápidos — prazos 7 s e 8 s, tudo em 14 s", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaComRelogio();
        const inicio = ctx.relogio!.t;
        const mp = mpComRelogio(ctx, { status: 401, demoraMs: 500 }, { status: 401, demoraMs: 500 });
        const r = await chamar(ctx, { acao: "salvar", public_key: OUTRA_PUBLIC_KEY }, mp.buscar);
        assertEquals(r.status, 200);
        assertEquals(r.corpo.pix_desligado, true);
        assertEquals(mp.prazos, [7000, 8000]);
        assert(ctx.relogio!.t - inicio <= ORCAMENTO_MS);
    });
});

Deno.test("T1 orçamento: salvar o mesmo token com 401 lento (7 s) e a 2ª chamada pendurada — só recebe o que sobra (4 s), 503 e nada muda", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaComRelogio();
        const inicio = ctx.relogio!.t;
        const antes = foto(ctx);
        const mp = mpComRelogio(ctx, { status: 401, demoraMs: 7000 }, { pendura: true, demoraMs: 0 });
        const r = await chamar(ctx, { acao: "salvar", public_key: OUTRA_PUBLIC_KEY }, mp.buscar);
        assertEquals(r.status, 503);
        assertEquals(mp.prazos, [7000, 4000]);
        assertEquals(ctx.relogio!.t - inicio, ORCAMENTO_MS);
        assertEquals(foto(ctx), antes);
    });
});

Deno.test("T1 (borda): token NOVO recusado 401 + 401 segue como hoje — salva, desliga e avisa (a chave nova é a errada)", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const mp = roteiro(401, 401);
        const r = await chamar(
            ctx,
            { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_2, webhook_secret: WEBHOOK },
            mp.buscar,
        );
        assertEquals(r.status, 200);
        assertEquals(mp.chamadas.length, 2);
        assertEquals(r.corpo.pix_desligado, true);
        assertEquals(ctx.b.estado.loja.pagamento_online, false);
        assertEquals(ctx.b.registro().mascara_token, "••••8888");
    });
});

Deno.test("T1 (borda): token NOVO com 401 uma vez e depois 200 também liga — recusa isolada não derruba chave boa", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const r = await chamar(
            ctx,
            { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_2, webhook_secret: WEBHOOK },
            roteiro(401, 200).buscar,
        );
        assertEquals(r.status, 200);
        assertEquals(r.corpo.pix_desligado, undefined);
        assertEquals(ctx.b.estado.loja.pagamento_online, true);
        assertEquals(ctx.b.registro().ultimo_teste.conectado, true);
        assertEquals(ctx.b.registro().mascara_token, "••••8888");
    });
});

// ── T2: salvar não pode apagar o salvamento de OUTRO admin feito durante o teste
// O `salvar` lê o registro, fala com o MP (segundos) e grava montando o registro
// novo a partir da leitura antiga. Se outro admin salvou nesse meio-tempo, o
// salvamento dele se perdia em silêncio (e a ficha ficava com a Public Key de
// um e o registro de outro). Mesma comparação do `testar` (A2): token+iv, Public
// Key e chave de notificações; mudou -> 409 e NADA é gravado por este salvar.

const RECADO_MUDOU_SALVANDO =
    "As chaves foram alteradas por outra pessoa enquanto testávamos, então não salvei nada e o pagamento ficou como estava. Confira as chaves nesta tela e salve de novo.";
const TOKEN_3 = "APP_USR-token-falso-de-teste-do-admin-a-6666";

/** Como `mpEmQueAlguemMexeDurante`, mas só na PRIMEIRA chamada (o `salvar` pode chamar o MP mais de uma vez). */
function mpEmQueAlguemMexeUmaVez(durante: () => Promise<void>) {
    let jaMexeu = false;
    return async () => {
        if (!jaMexeu) {
            jaMexeu = true;
            await durante();
        }
        return new Response(JSON.stringify(CONTA_REAL), { status: 200 });
    };
}

const O_QUE_O_OUTRO_ADMIN_SALVA: Array<{ nome: string; corpo: Record<string, unknown>; confere: (ctx: Ctx) => void }> = [
    {
        nome: "token NOVO",
        corpo: { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_2, webhook_secret: WEBHOOK },
        confere: (ctx) => assertEquals(ctx.b.registro().mascara_token, "••••8888"),
    },
    {
        nome: "só a Public Key",
        corpo: { acao: "salvar", public_key: OUTRA_PUBLIC_KEY },
        confere: (ctx) => assertEquals(ctx.b.registro().public_key, OUTRA_PUBLIC_KEY),
    },
    {
        nome: "só a chave de notificações",
        corpo: { acao: "salvar", public_key: PUBLIC_KEY, webhook_secret: OUTRO_WEBHOOK },
        confere: (ctx) => assertEquals(ctx.b.registro().mascara_webhook, "••••5555"),
    },
];

const O_QUE_O_ADMIN_A_SALVA: Array<{ nome: string; corpo: Record<string, unknown> }> = [
    { nome: "só a Public Key (token salvo)", corpo: { acao: "salvar", public_key: OUTRA_PUBLIC_KEY } },
    {
        nome: "um token NOVO",
        corpo: { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN_3 },
    },
];

for (const a of O_QUE_O_ADMIN_A_SALVA) {
    for (const b of O_QUE_O_OUTRO_ADMIN_SALVA) {
        Deno.test(`T2: admin A salva ${a.nome} e, durante o teste, admin B salva ${b.nome} -> A leva 409 e NÃO grava nada por cima`, async () => {
            await comAmbiente(async () => {
                const ctx = await lojaVendendo();
                let depoisDeB: ReturnType<typeof foto> | null = null;
                let escritasDepoisDeB = 0;
                const buscar = mpEmQueAlguemMexeUmaVez(async () => {
                    const s = await chamar(ctx, b.corpo, roteiro(200).buscar);
                    assertEquals(s.status, 200, "o salvamento do admin B passa");
                    depoisDeB = foto(ctx);
                    escritasDepoisDeB = ctx.b.estado.upserts.length + ctx.b.estado.updatesLoja.length;
                });
                const r = await chamar(ctx, a.corpo, buscar);
                assertEquals(r.status, 409);
                assertEquals(r.corpo, { erro: RECADO_MUDOU_SALVANDO });
                assertEquals(foto(ctx), depoisDeB, "o que o admin B salvou segue intacto");
                b.confere(ctx);
                assertEquals(
                    ctx.b.estado.upserts.length + ctx.b.estado.updatesLoja.length,
                    escritasDepoisDeB,
                    "o admin A não escreveu nada (nem registro, nem ficha)",
                );
                semSegredo(JSON.stringify(r.corpo) + r.logs);
            });
        });
    }
}

Deno.test("T2 (borda): primeira configuração — outro admin salva PRIMEIRO durante o teste -> o salvar de A leva 409 e não sobrescreve", async () => {
    await comAmbiente(async () => {
        const ctx: Ctx = { b: banco(), esperas: [] };
        let depoisDeB: ReturnType<typeof foto> | null = null;
        const buscar = mpEmQueAlguemMexeUmaVez(async () => {
            const s = await chamar(
                ctx,
                { acao: "salvar", public_key: OUTRA_PUBLIC_KEY, access_token: TOKEN_2 },
                roteiro(200).buscar,
            );
            assertEquals(s.status, 200);
            depoisDeB = foto(ctx);
        });
        const r = await chamar(ctx, { acao: "salvar", public_key: PUBLIC_KEY, access_token: TOKEN }, buscar);
        assertEquals(r.status, 409);
        assertEquals(foto(ctx), depoisDeB);
        assertEquals(ctx.b.registro().mascara_token, "••••8888");
    });
});

Deno.test("T2 (borda): o registro some durante o teste -> o salvar não recria nada a partir da leitura antiga", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const buscar = mpEmQueAlguemMexeUmaVez(async () => {
            ctx.b.estado.valor = null;
        });
        const r = await chamar(ctx, { acao: "salvar", public_key: OUTRA_PUBLIC_KEY }, buscar);
        assertEquals(r.status, 409);
        assertEquals(ctx.b.estado.valor, null);
        assertEquals(ctx.b.estado.upserts, []);
        assertEquals(ctx.b.estado.updatesLoja, []);
    });
});

Deno.test("T2 (controle): só a PAUSA muda durante o teste do salvar -> salva, a pausa é preservada e a loja não religa", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const buscar = mpEmQueAlguemMexeUmaVez(async () => {
            const p = await chamar(ctx, { acao: "desligar_pix" });
            assertEquals(p.status, 200);
        });
        const r = await chamar(ctx, { acao: "salvar", public_key: OUTRA_PUBLIC_KEY }, buscar);
        assertEquals(r.status, 200);
        assertEquals(ctx.b.registro().public_key, OUTRA_PUBLIC_KEY);
        assertEquals(ctx.b.registro().pagamento_pausado, true);
        assertEquals(ctx.b.estado.loja.pagamento_online, false);
    });
});

Deno.test("T2 (controle): sem ninguém mexendo, re-salvar a mesma Public Key (sem teste) segue funcionando", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const r = await chamar(ctx, { acao: "salvar", public_key: PUBLIC_KEY });
        assertEquals(r.status, 200);
        assertEquals(r.corpo.testou, false);
    });
});

// ── L1: o prazo chega ao fetch de PRODUÇÃO (sem `deps.buscar`) ───────────────
// Todos os testes de orçamento injetam `buscar` e por isso não provam que a
// costura de produção (`fetchComTempo(fetch, url, init, tempoMs)`) repassa o
// prazo: sem ele cada chamada voltaria a esperar 15 s e o teste inteiro passaria
// de 14 s. Aqui NÃO há `deps.buscar`: o `fetch` global é falso e PENDURADO (só
// responde ao sinal de aborto) e o `setTimeout` é espiado para ler o prazo que o
// `fetchComTempo` armou — e disparado logo, para o teste não esperar segundos.

/**
 * Roda `executar` com o `fetch` global interceptado e devolve APENAS os prazos
 * (ms) armados pelo `fetchComTempo` imediatamente antes de cada chamada a
 * `api.mercadopago.com` — ignorando timers de auth/DB (ex.: `comTempoLimite`
 * de 4 s no banco ou futuros timers em `_shared/admin-atual.ts`), mantendo
 * 100% da prova original de que o prazo do orçamento chega ao fetch do MP.
 */
async function comMpPenduradoNoFetchGlobal(
    corpoDoMp: (init: RequestInit | undefined) => Promise<Response>,
    executar: () => Promise<unknown>,
    opcoes: { acelerarDisparoDoMp?: boolean } = {},
): Promise<number[]> {
    const prazosArmados: number[] = [];
    const setTimeoutReal = globalThis.setTimeout;
    const clearTimeoutReal = globalThis.clearTimeout;
    const fetchAnterior = globalThis.fetch;
    const timersAtivos = new Map<
        ReturnType<typeof setTimeout>,
        { ms: number; fn: (...args: unknown[]) => unknown; args: unknown[] }
    >();
    let ultimoTimerId: ReturnType<typeof setTimeout> | undefined;

    globalThis.setTimeout = ((fn: any, ms?: number, ...resto: unknown[]) => {
        const id = setTimeoutReal(fn, ms, ...resto);
        if (typeof ms === "number" && ms >= 1000) {
            timersAtivos.set(id, { ms, fn, args: resto });
            ultimoTimerId = id;
        }
        return id;
    }) as any;
    globalThis.clearTimeout = ((id?: ReturnType<typeof setTimeout>) => {
        if (id !== undefined) timersAtivos.delete(id);
        return clearTimeoutReal(id);
    }) as any;
    globalThis.fetch = ((input: any, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes("api.mercadopago.com")) {
            const ativo = ultimoTimerId !== undefined
                ? timersAtivos.get(ultimoTimerId)
                : undefined;
            if (ativo) {
                prazosArmados.push(ativo.ms);
                if (opcoes.acelerarDisparoDoMp) {
                    const idOriginal = ultimoTimerId!;
                    timersAtivos.delete(idOriginal);
                    clearTimeoutReal(idOriginal);
                    setTimeoutReal(ativo.fn, 1, ...ativo.args);
                }
            }
            return corpoDoMp(init);
        }
        return fetchAdminFalso(input, init);
    }) as any;
    try {
        await executar();
    } finally {
        globalThis.setTimeout = setTimeoutReal;
        globalThis.clearTimeout = clearTimeoutReal;
        globalThis.fetch = fetchAnterior;
    }
    return prazosArmados;
}

/** Um fetch que nunca responde: só termina se o sinal for abortado. */
const mpPendurado = (init: RequestInit | undefined) =>
    new Promise<Response>((_ok, falhou) => {
        init?.signal?.addEventListener("abort", () => falhou(new DOMException("abortado", "AbortError")));
    });

async function chamarSemBuscarInjetado(ctx: Ctx, corpo: unknown) {
    const resposta = await handlerSemDono(
        new Request("http://local/credenciais-mercado-pago", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: "Bearer jwt-de-teste" },
            body: JSON.stringify(corpo),
        }),
        {
            supabase: ctx.b.cliente,
            donoAtual: async () => null,
            esperar: async (ms: number) => void ctx.esperas.push(ms),
        },
    );
    return { status: resposta.status, corpo: await resposta.json() };
}

Deno.test("L1: o 'Testar conexão' SEM buscar injetado arma no fetch de produção o prazo de 7 s da 1ª chamada", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        let resposta: { status: number; corpo: any } | null = null;
        const silencio = { ...console };
        console.log = console.warn = console.error = console.info = () => {};
        let prazos: number[];
        try {
            prazos = await comMpPenduradoNoFetchGlobal(
                mpPendurado,
                async () => {
                    resposta = await chamarSemBuscarInjetado(ctx, { acao: "testar" });
                },
                { acelerarDisparoDoMp: true },
            );
        } finally {
            Object.assign(console, silencio);
        }
        assertEquals(resposta!.status, 503, "pendurado até o prazo = 'não sei'");
        assertEquals(prazos, [7000], "o prazo da 1ª tentativa (14 - 3 - 4 s), não os 15 s do padrão");
    });
});

Deno.test("L1: o 'salvar' do mesmo token SEM buscar injetado arma 7 s e 8 s no fetch de produção (401 + 401)", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const mp401 = () => Promise.resolve(new Response(JSON.stringify({ message: "x" }), { status: 401 }));
        let resposta: { status: number; corpo: any } | null = null;
        const silencio = { ...console };
        console.log = console.warn = console.error = console.info = () => {};
        let prazos: number[];
        try {
            prazos = await comMpPenduradoNoFetchGlobal(mp401, async () => {
                resposta = await chamarSemBuscarInjetado(ctx, { acao: "salvar", public_key: OUTRA_PUBLIC_KEY });
            });
        } finally {
            Object.assign(console, silencio);
        }
        assertEquals(resposta!.status, 200);
        assertEquals(resposta!.corpo.pix_desligado, true, "401 + 401 desliga");
        assertEquals(prazos, [7000, 8000]);
    });
});

Deno.test("hardening: executarTesteDeConexao envia redirect 'manual' e trata 302 sem seguir nem desligar a loja", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const antes = foto(ctx);
        let initRecebido: RequestInit | undefined;
        let chamadas = 0;
        const buscar302 = (_url: string, init?: RequestInit) => {
            chamadas++;
            initRecebido = init;
            return Promise.resolve(
                new Response("", {
                    status: 302,
                    headers: { Location: "https://externo.invalid/roubar-token" },
                }),
            );
        };

        const r = await chamar(ctx, { acao: "testar" }, buscar302);
        assertEquals(chamadas, 1);
        assertEquals(initRecebido?.redirect, "manual");
        assertEquals(r.status, 503);
        assertEquals(r.corpo, { erro: RECADO_SEM_RESPOSTA });
        assertEquals(ctx.b.estado.loja.pagamento_online, true);
        assertEquals(foto(ctx), antes, "302 não desliga a loja nem altera a configuração");
        semSegredo(JSON.stringify(r.corpo) + r.logs);
    });
});
