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
import { assertEquals, assertStringIncludes } from "https://deno.land/std@0.177.0/testing/asserts.ts";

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
                esperar: async (ms: number) => void ctx.esperas.push(ms),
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

Deno.test("falha de rede: o log do servidor guarda a causa técnica, mas NUNCA o token nem a chave de notificações", async () => {
    await comAmbiente(async () => {
        const ctx = await lojaVendendo();
        const r = await chamar(ctx, { acao: "testar" }, roteiro("rede").buscar);
        assertEquals(r.status, 503);
        assertStringIncludes(r.logs, "falha de rede simulada");
        semSegredo(r.logs + JSON.stringify(r.corpo));
        assertEquals(r.corpo.erro.includes("Bearer"), false);
        assertEquals(Object.keys(r.corpo), ["erro"]);
    });
});
