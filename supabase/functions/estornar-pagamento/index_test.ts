// @ts-nocheck
// Testes da edge estornar-pagamento — Task 3 da frente "estorno de dinheiro
// pelo app" (plano 20260907). Padrão da casa (melhor-envio-etiqueta /
// calculate-shipping): handler exportado com costura de deps, NENHUMA rede
// real. F6/F10 e outros testes executam `_shared/estorno.ts` com fetch falso
// para conferir a requisição que seria enviada ao Mercado Pago.
//
// Afirmativas nomeadas (plano T3 Step 1):
//   F1  sem JWT -> 401
//   F2  JWT de cliente comum -> 401
//   F3  refund_id inexistente -> 404
//   F4  linha concluida -> 409 sem chamar o executor (nem MP)
//   F5  fluxo feliz (Payments, total) -> linha concluida via RPC
//       concluir_estorno, resposta {status, valor, texto} SEM mp_refund_id
//   F6  parcial -> resposta com o valor parcial; a RPC decide o resto
//   F7  in_process -> 202 com o texto exato do plano, linha em_processamento
//   F8  429/tentar_depois -> 202, ultimo_erro gravado, tentativas=1 na marca
//   F9  duas chamadas, a segunda perde a marca (0 linhas) -> 409 e UMA só
//       chamada ao fetch do MP
//   F10 X-Idempotency-Key recebido pelo fetch == refund_id (a chave é o id
//       da linha, nunca um id inventado aqui)
//   F11 desfecho terminal recusado/falhou grava estado+motivo com update
//       CONDICIONAL (só 'em_processamento') — e 0 linhas no desfecho
//       responde 409 estorno_ja_tratado (M1/M2 do laudo do PR #439)
import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts"
// Tarefa mp-2: as MESMAS primitivas de cifra da produção montam o registro
// do lojista nos testes M1/M2 do fim deste arquivo. Desde a tarefa mp-6 o
// fixture vem PRONTO de `_shared/credenciais-mp_fixtures.ts` — era a mesma
// montagem copiada em cinco suítes, e cópia de fixture envelhece calada
// quando a forma do registro em app_settings muda.
import {
    CHAVE_CIFRA_TESTE,
    registroMpDeTeste,
    TOKEN_LOJISTA_FALSO,
} from "../_shared/credenciais-mp_fixtures.ts"

// ── Costura de REDE para a porta de admin (verifyIsAdmin monta os PRÓPRIOS
// clients do supabase-js — a costura deps não os cobre). Mesma estratégia do
// melhor-envio-etiqueta: patch de globalThis.fetch ANTES do import dinâmico
// (o supabase-js captura a referência de fetch no carregamento) e reinstala
// o patch SÓ durante cada chamada de handler que passa pela porta.
const fetchNativo = globalThis.fetch

const URL_SUPA_TESTE = "https://supa-fake.local"
const ID_ADMIN = "admin-1111-2222"
const ID_CLIENTE = "cliente-3333-4444"
const REFUND_ID = "11111111-1111-4111-8111-111111111111"
const TEXTO_202 = "O Mercado Pago ainda está processando; eu confiro de novo em até 10 minutos."

function respostaAdminFalsa(): Response {
    // Admin de verdade: o papel ATUAL nas duas fontes (app_metadata aqui e
    // profiles abaixo) — a porta exige as duas desde a 20261197000000.
    return new Response(
        JSON.stringify({
            id: ID_ADMIN,
            email: "admin@teste.local",
            aud: "authenticated",
            role: "authenticated",
            app_metadata: { provider: "email", role: "admin" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
    )
}

const fetchAdminFalso = ((input: any) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes("/auth/v1/user")) return respostaAdminFalsa()
    if (url.includes("/rest/v1/profiles")) {
        return new Response(
            JSON.stringify({ id: ID_ADMIN, role: "admin" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }
    return new Response(JSON.stringify({ message: "fora do roteiro" }), { status: 404 })
}) as any

const fetchClienteFalso = ((input: any) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes("/auth/v1/user")) {
        return new Response(
            JSON.stringify({ id: ID_CLIENTE, email: "cliente@teste.local", aud: "authenticated", role: "authenticated" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }
    if (url.includes("/rest/v1/profiles")) {
        // profiles.role vivo: admin|gerente|vendedor|customer — o comum é customer.
        return new Response(
            JSON.stringify({ id: ID_CLIENTE, role: "customer" }),
            { status: 200, headers: { "Content-Type": "application/json" } },
        )
    }
    return new Response(JSON.stringify({ message: "fora do roteiro" }), { status: 404 })
}) as any

/**
 * Papel ATUAL nas duas fontes (20261197000000): `app_metadata.role` do usuário
 * que o GET /user do Auth carrega do BANCO, e `profiles.role`. O JWT do
 * pedido (AUTH_JWT_VELHO_ADMIN) diz admin nos dois casos — ele não decide.
 */
function fetchPapeisFalso(papelNoAuth: string, papelNoPerfil: string) {
    return ((input: any) => {
        const url = String(input instanceof Request ? input.url : input)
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
            )
        }
        if (url.includes("/rest/v1/profiles")) {
            return new Response(
                JSON.stringify({ id: ID_ADMIN, role: papelNoPerfil }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            )
        }
        return new Response(JSON.stringify({ message: "fora do roteiro" }), { status: 404 })
    }) as any
}

// JWT (não assinado — o Auth falso não confere) cujo payload ainda diz
// app_metadata.role = 'admin': o "JWT velho" de um admin rebaixado.
const AUTH_JWT_VELHO_ADMIN = "Bearer " + [
    btoa(JSON.stringify({ alg: "HS256", typ: "JWT" })),
    btoa(JSON.stringify({ sub: ID_ADMIN, role: "authenticated", app_metadata: { role: "admin" } })),
    "assinatura-de-teste",
].join(".")

globalThis.fetch = fetchAdminFalso
const { handler, TEXTO_LINHA_TRAVADA } = await import("./index.ts")
const {
    MOTIVO_LINHA_INCERTA,
    MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO,
    MOTIVO_REENVIO_SEM_CONSULTA,
    MOTIVO_SALDO_MUDOU_ANTES_DO_POST,
    MOTIVO_SALDO_NAO_COBRE_MAIS,
    TETO_DE_TENTATIVAS_DO_POST,
} = await import("../_shared/estorno.ts")
globalThis.fetch = fetchNativo

async function comFetch(fetchFalso: any, executar: () => Promise<any>): Promise<any> {
    const anterior = globalThis.fetch
    globalThis.fetch = fetchFalso
    try {
        return await executar()
    } finally {
        globalThis.fetch = anterior
    }
}

/** Env que a porta de admin (e o token do MP) precisam ANTES de qualquer client. */
function prepararEnv(extra: Record<string, string> = {}): () => void {
    const pares: Array<[string, string]> = [
        ["SUPABASE_URL", URL_SUPA_TESTE],
        ["SUPABASE_PUBLISHABLE_KEYS", JSON.stringify({ default: "anon-de-teste" })],
        ["SUPABASE_SECRET_KEYS", JSON.stringify({ default: "service-role-de-teste" })],
        ["MP_ACCESS_TOKEN", "TEST-0000000000000000-000000"],
        ...Object.entries(extra),
    ]
    const anteriores = pares.map(([chave]) => [chave, Deno.env.get(chave)] as [string, string | undefined])
    for (const [chave, valor] of pares) Deno.env.set(chave, valor)
    // Sem sessão guardada, o getUser do supabase-js pode falhar ANTES da rede
    // ("session missing") — mesma semente do melhor-envio-etiqueta.
    try {
        const host = new URL(URL_SUPA_TESTE).hostname.split(".")[0]
        localStorage.setItem(
            `sb-${host}-auth-token`,
            JSON.stringify({
                access_token: "jwt-de-teste",
                refresh_token: "refresh-de-teste",
                token_type: "bearer",
                expires_in: 3600,
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                user: { id: ID_ADMIN, email: "admin@teste.local", aud: "authenticated", role: "authenticated" },
            }),
        )
    } catch {
        // storage indisponível neste runner — o header global cobre
    }
    return () => {
        for (const [chave, valor] of anteriores) {
            if (valor === undefined) Deno.env.delete(chave)
            else Deno.env.set(chave, valor)
        }
    }
}

async function comEnv(extra: Record<string, string>, executar: () => Promise<void> | Promise<any>): Promise<any> {
    const restaurar = prepararEnv(extra)
    try {
        return await executar()
    } finally {
        restaurar()
    }
}

// ── Cliente Supabase falso (padrão melhor-envio: from() registra ação e
// filtros; o rpc() é o assento da RPC concluir_estorno — padrão
// reconciliar-pagamentos). A MARCA se reconhece por valores.status ===
// 'em_processamento': é o único update que a edge faz com esse status; o
// DESFECHO terminal (falhou/recusado) é o único com outro status.
function clienteSupaFalso(opts: {
    linha?: any
    linhaFinal?: any
    pedido?: any
    marcas?: number[]
    finais?: number[]
    rpcResultado?: any
    rpcErro?: any
    // Item 1 do brief P0 / encargo da T5 (relatório do executor do PR #447):
    // ids já reivindicados por OUTRAS linhas do mesmo pedido — a mesma
    // leitura que o cron (P0) já faz, para a mesma invariante (um refund do
    // MP credita UMA linha do ledger). Default []: os testes que não passam
    // esta opção preservam o comportamento de antes (nenhum id excluído).
    idsJaReivindicados?: string[]
    erroIdsJaReivindicados?: any
    // Tarefa mp-2: o registro CIFRADO do lojista, como ele dorme em
    // app_settings (_shared/credenciais-mp.ts). Default ausente — a loja que
    // ainda roda pelas chaves da plataforma, que é o que todos os testes
    // anteriores a esta tarefa exercitam.
    registroMp?: any
    // Lote A (04/10/2026): a resposta de autorizar_post_do_estorno (a
    // pergunta do executor ao banco antes do POST). Default: autorizado com o
    // MESMO pedido desta fixture (o banco não mudou nada no meio).
    autorizacao?: any
    // 14/10/2026: a resposta de registrar_diagnostico_do_estorno (o que a
    // linha tem DEPOIS de gravar: contador e carimbo) e o erro simulado.
    diagnostico?: any
    diagnosticoErro?: any
    // Reemissão (acao 'reemitir'): a devolução lida e a resposta da RPC
    // reemitir_reembolso_da_devolucao.
    devolucao?: any
    reemissao?: any
    reemissaoErro?: any
    // R1 (20261196000000): devolve a linha só com as colunas que o SELECT da
    // edge pediu — tirar uma coluna do SELECT tira o campo da linha, como no
    // PostgREST de verdade.
    projetarColunas?: boolean
} = {}) {
    const registro = {
        leiturasLinha: 0,
        // Colunas pedidas pelo .select() da LEITURA DA LINHA (a primeira
        // leitura simples) — o F12 confere que 'solicitado_por' segue no
        // SELECT da edge (gate 2b depende dela).
        colunasDaLinha: null as string | null,
        leiturasRegistroMp: 0,
        leiturasPedido: 0,
        leiturasIdsReivindicados: 0,
        filtrosIdsReivindicados: [] as any[],
        marcas: [] as any[],
        finais: [] as any[],
        atualizacoes: [] as any[],
        rpcs: [] as any[],
        // Fora de `rpcs` de propósito: os testes antigos contam em `rpcs` só
        // a concluir_estorno.
        autorizacoes: [] as any[],
        diagnosticos: [] as any[],
        reemissoes: [] as any[],
        leiturasDevolucao: 0,
        // A ordem em que o diagnóstico e o desfecho terminal foram gravados.
        ordem: [] as string[],
    }
    let chamadasDeMarca = 0
    let chamadasDeFim = 0
    const promessa = (valor: any) => Promise.resolve(valor)
    const cliente: any = {
        rpc(nome: string, args?: any) {
            if (nome === "autorizar_post_do_estorno") {
                registro.autorizacoes.push(args)
                return promessa({
                    data: opts.autorizacao ?? { decisao: "autorizado", pedido: opts.pedido },
                    error: null,
                })
            }
            if (nome === "registrar_diagnostico_do_estorno") {
                registro.diagnosticos.push(args)
                registro.ordem.push("diagnostico")
                return promessa({
                    data: opts.diagnosticoErro ? null : (opts.diagnostico ?? { transitorios: 1, post_incerto: false, mp_codigo: null }),
                    error: opts.diagnosticoErro ?? null,
                })
            }
            if (nome === "reemitir_reembolso_da_devolucao") {
                registro.reemissoes.push(args)
                return promessa({ data: opts.reemissaoErro ? null : (opts.reemissao ?? null), error: opts.reemissaoErro ?? null })
            }
            registro.rpcs.push({ nome, args })
            return promessa({ data: opts.rpcResultado ?? { concluido: true }, error: opts.rpcErro ?? null })
        },
        from(tabela: string) {
            const no: any = { tabela, acao: null, valores: null, filtros: [] as any[] }
            const api: any = {
                select(_colunas?: string) {
                    // Revisão de 29/09 (achado MÉDIO): capturar as colunas —
                    // o dublê devolve a linha INTEIRA, e sem isto remover
                    // 'solicitado_por' do SELECT da edge desarmaria o gate 2b
                    // (dinheiro) com a suíte verde.
                    no.colunas = _colunas ?? null
                    return api
                },
                update(valores: any) {
                    no.acao = "update"
                    no.valores = valores
                    return api
                },
                eq(coluna: string, valor: any) {
                    no.filtros.push({ metodo: "eq", coluna, valor })
                    return api
                },
                // Item 1 do brief P0 / encargo T5: `.neq('id', refundId)` e
                // `.not('mp_refund_id', 'is', null)` — chain IRMÃ de `.eq()`
                // acima, que a leitura dos ids já reivindicados usa.
                neq(coluna: string, valor: any) {
                    no.filtros.push({ metodo: "neq", coluna, valor })
                    return api
                },
                not(coluna: string, op: string, valor: any) {
                    no.filtros.push({ metodo: "not", coluna, op, valor })
                    return api
                },
                in(coluna: string, valores: any) {
                    no.filtros.push({ metodo: "in", coluna, valores })
                    return api
                },
                // R1: `.is('post_autorizado_em', null)` na escrita do recusado.
                is(coluna: string, valor: any) {
                    no.filtros.push({ metodo: "is", coluna, valor })
                    return api
                },
                maybeSingle() {
                    return api
                },
                single() {
                    return api
                },
                then(resolveu: any, rejeitou: any) {
                    return resolver(no).then(resolveu, rejeitou)
                },
            }
            return api
        },
    }
    function resolver(no: any) {
        // Tarefa mp-2: a leitura das credenciais do lojista passa pelo MESMO
        // client. Ramo PRÓPRIO — sem ele a leitura cairia no ramo da "leitura
        // simples da linha" abaixo, somando em `leiturasLinha` e disparando o
        // `linhaFinal` da 2a leitura: todos os testes de estado da linha
        // passariam a medir outra coisa em silêncio.
        if (no.tabela === "app_settings") {
            registro.leiturasRegistroMp++
            return promessa({
                data: opts.registroMp ? { value: JSON.stringify(opts.registroMp) } : null,
                error: null,
            })
        }
        if (no.tabela === "devolucoes") {
            registro.leiturasDevolucao++
            return promessa({ data: opts.devolucao ?? null, error: null })
        }
        if (no.tabela === "marketplace_orders") {
            registro.leiturasPedido++
            return promessa({ data: opts.pedido ?? null, error: null })
        }
        // A leitura dos ids já reivindicados se distingue da leitura simples
        // da linha (abaixo) pela presença de um filtro `.not()` — nenhuma
        // outra leitura desta edge usa esse método.
        if (no.acao === null && no.filtros.some((f: any) => f.metodo === "not")) {
            registro.leiturasIdsReivindicados++
            registro.filtrosIdsReivindicados = [...no.filtros]
            if (opts.erroIdsJaReivindicados) {
                return promessa({ data: null, error: opts.erroIdsJaReivindicados })
            }
            const ids = opts.idsJaReivindicados ?? []
            return promessa({ data: ids.map((mp_refund_id) => ({ mp_refund_id })), error: null })
        }
        if (no.acao === null) {
            registro.leiturasLinha++
            if (registro.leiturasLinha === 1) {
                registro.colunasDaLinha = no.colunas
            }
            // A 2a+ leitura simples (409 unificado do laudo do PR #439:
            // index.ts releu o status quando o UPDATE terminal perdeu a
            // linha) devolve linhaFinal se configurada — representa o que
            // o cron/webhook gravou no meio, não a linha original.
            if (registro.leiturasLinha > 1 && "linhaFinal" in opts) {
                return promessa({ data: opts.linhaFinal ?? null, error: null })
            }
            if (opts.projetarColunas && opts.linha && typeof no.colunas === "string") {
                const colunas = no.colunas.split(",").map((c: string) => c.trim())
                const projetada = Object.fromEntries(
                    Object.entries(opts.linha).filter(([k]) => colunas.includes(k)),
                )
                return promessa({ data: projetada, error: null })
            }
            return promessa({ data: opts.linha ?? null, error: null })
        }
        if (no.acao === "update" && no.valores?.status === "em_processamento") {
            registro.marcas.push({ valores: no.valores, filtros: [...no.filtros] })
            // .at(i) em vez de [i]: a indexação dinâmica de objeto é o único
            // warning que o eslint viu nesta suíte (catraca do PR #439, C2a).
            const linhas = opts.marcas?.at(chamadasDeMarca) ?? 1
            chamadasDeMarca++
            const resposta = Array.from({ length: linhas }, () => ({ id: REFUND_ID }))
            return promessa({ data: resposta, error: null })
        }
        if (no.acao === "update" && (no.valores?.status === "falhou" || no.valores?.status === "recusado")) {
            registro.finais.push({ valores: no.valores, filtros: [...no.filtros] })
            registro.ordem.push("final")
            const linhas = opts.finais?.at(chamadasDeFim) ?? 1
            chamadasDeFim++
            const resposta = Array.from({ length: linhas }, () => ({ id: REFUND_ID }))
            return promessa({ data: resposta, error: null })
        }
        registro.atualizacoes.push({ valores: no.valores, filtros: [...no.filtros] })
        return promessa({ data: null, error: null })
    }
    return { cliente, registro }
}

// ── Executor falso: registra os args, opcionalmente chama o fetch dublado
// (F9 conta se o fluxo chegou até ele) e devolve o resultado configurado.
function executorFalso(resultado: any, opts: { chamarMp?: boolean } = {}) {
    const registro = { chamadas: [] as any[] }
    const fn = async (args: any) => {
        registro.chamadas.push(args)
        if (opts.chamarMp && args.buscar) {
            await args.buscar("https://api.mercadopago.com/v1/payments/123456789/refunds", {
                method: "POST",
                headers: { "X-Idempotency-Key": args.linha.id, Authorization: `Bearer ${args.token}` },
                body: "{}",
            })
        }
        return resultado
    }
    return { fn, registro }
}

/** Fetch do MP falso: conta chamadas e guarda os headers. */
function fetchMpFalso() {
    const registro = { chamadas: 0, headers: [] as any[] }
    const buscar = ((_input: any, init?: any) => {
        registro.chamadas++
        registro.headers.push(init?.headers ?? {})
        return Promise.resolve(
            new Response(JSON.stringify({ id: 111222333, status: "approved", amount: 100 }), {
                status: 201,
                headers: { "Content-Type": "application/json" },
            }),
        )
    }) as any
    return { buscar, registro }
}

// ── Cenário base ───────────────────────────────────────────────────────────

const LINHA_SOLICITADA = {
    id: REFUND_ID,
    order_id: "99999999-9999-4999-8999-999999999999",
    amount: 100,
    status: "solicitado",
    mp_refund_id: null,
    tentativas: 0,
}

const PEDIDO_PAGO = {
    id: "99999999-9999-4999-8999-999999999999",
    gateway_payment_id: "123456789",
    total: 100,
    valor_estornado: 0,
    payment_status: "pago",
    paid_at: new Date().toISOString(),
    status: "cancelled",
}

function requisicao(corpo: any, authorization?: string): Request {
    const headers: Record<string, string> = { "Content-Type": "application/json" }
    if (authorization) headers.Authorization = authorization
    return new Request("https://edge.local/estornar-pagamento", {
        method: "POST",
        headers,
        body: JSON.stringify(corpo),
    })
}

const AUTH_ADMIN = "Bearer jwt-admin-de-teste"

// ── F1: sem JWT -> 401 (sem tocar o banco) ─────────────────────────────────

Deno.test("F1 - sem Authorization responde 401 e nao le o banco", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA })
    const resposta = await handler(requisicao({ refund_id: REFUND_ID }), { supabase: cliente })
    assertEquals(resposta.status, 401)
    assertEquals(registro.leiturasLinha, 0)
})

// ── F2: JWT de cliente comum -> 401 ────────────────────────────────────────

Deno.test("F2 - JWT de cliente comum responde 401", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA })
    const resposta = await comEnv({}, () =>
        comFetch(fetchClienteFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, "Bearer jwt-cliente-de-teste"), { supabase: cliente }),
        ),
    )
    assertEquals(resposta.status, 401)
    assertEquals(registro.leiturasLinha, 0)
})

// ── F2b/F2c/F2d: admin REBAIXADO com JWT velho dizendo admin -> 401 ────────
// A MESMA regra de public.is_admin_atual() (20261197000000): o papel 'admin'
// AGORA nas DUAS fontes. Papéis contraditórios não autorizam dinheiro — nas
// duas direções: nenhuma leitura/escrita no ledger, nenhuma RPC, nenhum POST
// ao MP (MP falso conta as chamadas).

for (const [rotulo, papelNoAuth, papelNoPerfil] of [
    ["F2b - só auth.users rebaixado (profiles ainda admin)", "customer", "admin"],
    ["F2c - só profiles rebaixado (auth.users ainda admin)", "admin", "customer"],
    ["F2d - rebaixado nas duas fontes", "customer", "customer"],
] as const) {
    Deno.test(`${rotulo}: JWT velho dizendo admin responde 401, sem ledger e sem MP`, async () => {
        const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_PAGO })
        const executor = executorFalso(
            { tipo: "concluido", mp_refund_id: "111222333", mp_status: "approved", mp_status_detail: null, valor: 100 },
            { chamarMp: true },
        )
        const mp = fetchMpFalso()
        const resposta = await comEnv({}, () =>
            comFetch(fetchPapeisFalso(papelNoAuth, papelNoPerfil), () =>
                handler(requisicao({ refund_id: REFUND_ID }, AUTH_JWT_VELHO_ADMIN), {
                    supabase: cliente,
                    executarEstorno: executor.fn,
                    buscar: mp.buscar,
                }),
            ),
        )
        assertEquals(resposta.status, 401)
        assertEquals(registro.leiturasLinha, 0)
        assertEquals(registro.marcas.length, 0)
        assertEquals(registro.rpcs.length, 0)
        assertEquals(executor.registro.chamadas.length, 0)
        assertEquals(mp.registro.chamadas, 0)
    })
}

Deno.test("F2e - CONTROLE: papel 'admin' nas duas fontes, com o MESMO JWT, passa a porta e conclui", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_PAGO })
    const executor = executorFalso(
        { tipo: "concluido", mp_refund_id: "111222333", mp_status: "approved", mp_status_detail: null, valor: 100 },
        { chamarMp: true },
    )
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchPapeisFalso("admin", "admin"), () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_JWT_VELHO_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    assertEquals(registro.marcas.length, 1)
    assertEquals(mp.registro.chamadas, 1)
})

// ── F3: refund_id inexistente -> 404 ───────────────────────────────────────

Deno.test("F3 - refund_id inexistente responde 404", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: null })
    const executor = executorFalso({ tipo: "concluido" })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 404)
    // O 404 veio DA LEITURA da linha (uma leitura, que voltou vazia) e parou
    // ali: nada marcado, nada gravado, nenhuma RPC, o pedido nem foi lido, o
    // executor de estorno não rodou e o MP não foi tocado.
    assertEquals(registro.leiturasLinha, 1)
    assertEquals(registro.marcas.length, 0)
    assertEquals(registro.finais.length, 0)
    assertEquals(registro.atualizacoes.length, 0)
    assertEquals(registro.rpcs.length, 0)
    assertEquals(registro.autorizacoes.length, 0)
    assertEquals(registro.leiturasPedido, 0)
    assertEquals(executor.registro.chamadas.length, 0)
    assertEquals(mp.registro.chamadas, 0)
})

Deno.test("F3b - refund_id com formato invalido responde 400 antes de ler o banco", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA })
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: "nao-e-uuid" }, AUTH_ADMIN), { supabase: cliente }),
        ),
    )
    assertEquals(resposta.status, 400)
    assertEquals(registro.leiturasLinha, 0)
})

// ── F4: linha concluída -> 409 sem executar nada ──────────────────────────

Deno.test("F4 - linha concluida responde 409 estorno_ja_tratado sem chamar executor nem MP", async () => {
    const { cliente } = clienteSupaFalso({ linha: { ...LINHA_SOLICITADA, status: "concluido" }, pedido: PEDIDO_PAGO })
    const executor = executorFalso({ tipo: "concluido" })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 409)
    const corpo = await resposta.json()
    assertEquals(corpo.erro, "estorno_ja_tratado")
    assertEquals(corpo.status, "concluido")
    assertEquals(executor.registro.chamadas.length, 0)
    assertEquals(mp.registro.chamadas, 0)
})

// ── F5: fluxo feliz total → RPC concluir_estorno, resposta sem mp_refund_id ─

Deno.test("F5 - fluxo feliz conclui via RPC e responde {status, valor, texto} sem mp_refund_id", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_PAGO })
    const executor = executorFalso(
        { tipo: "concluido", mp_refund_id: "111222333", mp_status: "approved", mp_status_detail: null, valor: 100 },
        { chamarMp: true },
    )
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    const corpo = await resposta.json()
    assertEquals(corpo.status, "concluido")
    assertEquals(corpo.valor, 100)
    // A resposta ao lojista NUNCA carrega o id do MP (Restrição Global).
    assertEquals(JSON.stringify(corpo).includes("111222333"), false)
    assertEquals("mp_refund_id" in corpo, false)
    // A MARCA aconteceu ANTES do executor (status em_processamento + tentativas 0+1).
    assertEquals(registro.marcas.length, 1)
    assertEquals(registro.marcas[0].valores.status, "em_processamento")
    assertEquals(registro.marcas[0].valores.tentativas, 1)
    // E a marca é CONDICIONAL (I2 do laudo do PR #439): os filtros exigem o id
    // E o estado vivo — sem o .in de status, dois cliques simultâneos chamam o
    // MP duas vezes; apagar esta linha da edge derruba esta asserção. Desde a
    // defesa em profundidade de 29/09, a marca também EXCLUI linha de sistema
    // (.neq do cron — se o gate 2b for pulado num dia, a marca devolve 0).
    // E o `.eq('tentativas', lido)` (CAS, 18/11/2026): o `.in` de status sozinho
    // NÃO fecha a corrida, porque a própria marca grava em_processamento — ver
    // o teste CAS-1 no fim deste arquivo.
    assertEquals(registro.marcas[0].filtros, [
        { metodo: "eq", coluna: "id", valor: REFUND_ID },
        { metodo: "in", coluna: "status", valores: ["solicitado", "em_processamento"] },
        { metodo: "eq", coluna: "tentativas", valor: 0 },
        { metodo: "neq", coluna: "solicitado_por", valor: "sistema" },
    ])
    // E a conclusão é ATÔMICA pela RPC (a edge não soma valor_estornado na mão).
    assertEquals(registro.rpcs.length, 1)
    assertEquals(registro.rpcs[0].nome, "concluir_estorno")
    assertEquals(registro.rpcs[0].args.p_refund_id, REFUND_ID)
    assertEquals(registro.rpcs[0].args.p_mp_refund_id, "111222333")
    assertEquals(registro.rpcs[0].args.p_mp_status, "approved")
    // O executor recebeu a linha CERTA (id = chave de idempotência) e o pedido.
    assertEquals(executor.registro.chamadas[0].linha.id, REFUND_ID)
    assertEquals(executor.registro.chamadas[0].linha.tentativas, 1)
    assertEquals(executor.registro.chamadas[0].pedido.gateway_payment_id, "123456789")
})

Deno.test("F5c - o MP CONFIRMOU mas a RPC concluir_estorno falha -> 202 em_processamento (nunca 200 'concluido': não se mente que gravou o que não gravou)", async () => {
    // Mutação: apagar o bloco `if (erroConcluir) {...}` da edge faria a
    // resposta cair no 200 'concluido' com a linha ainda em_processamento no
    // banco — o lojista leria "devolução concluída" sem o ledger registrar.
    const { cliente, registro } = clienteSupaFalso({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
        rpcErro: { message: "x" },
    })
    const executor = executorFalso(
        { tipo: "concluido", mp_refund_id: "111222333", mp_status: "approved", mp_status_detail: null, valor: 100 },
        { chamarMp: true },
    )
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 202)
    const corpo = await resposta.json()
    assertEquals(corpo.status, "em_processamento")
    assertEquals(corpo.status === "concluido", false)
    // O MP foi chamado e a RPC foi TENTADA (a falha é da gravação, não do MP).
    assertEquals(mp.registro.chamadas, 1)
    assertEquals(registro.rpcs.length, 1)
    assertEquals(registro.rpcs[0].nome, "concluir_estorno")
    // Nada marcou a linha como falhou/recusado: ela segue viva para o cron
    // completar pela mesma RPC (idempotente).
    assertEquals(registro.finais.length, 0)
})

// ── F5b: PIX (Orders API) → a edge PRECISA de consultarTransacaoDaOrder ────
// Conserto do laudo do PR #439 (07/09): sem passar consultarTransacaoDaOrder
// ao executor, todo estorno de pedido cujo gateway_payment_id é de ORDER (o
// caminho do PIX, único método vivo da loja) devolvia tentar_depois PARA
// SEMPRE — o clique do lojista nunca devolvia dinheiro. Este teste NÃO
// injeta deps.executarEstorno: usa o módulo real (_shared/estorno.ts) via o
// import dinâmico da edge, e o dublê de fetch responde às DUAS chamadas
// (GET da order, depois POST do refund-order).

const PEDIDO_ORDER = {
    id: "99999999-9999-4999-8999-999999999999",
    gateway_payment_id: "ORDTST05ABCDEFGHIJKLMNOPQR",
    total: 100,
    valor_estornado: 0,
    payment_status: "pago",
    paid_at: new Date().toISOString(),
    status: "cancelled",
}

/** Fetch falso que discrimina por MÉTODO: GET = consulta da order, POST = refund-order. */
function fetchOrderRefundFalso() {
    const registro = { chamadas: [] as any[] }
    const buscar = ((input: any, init?: any) => {
        const url = String(input instanceof Request ? input.url : input)
        const metodo = String(init?.method ?? "GET").toUpperCase()
        registro.chamadas.push({ url, metodo, init })
        if (metodo === "GET") {
            return new Response(
                JSON.stringify({
                    id: "ORDTST05ABCDEFGHIJKLMNOPQR",
                    status: "processed",
                    status_detail: "accredited",
                    transactions: { payments: [{ id: "PAY_X", status: "processed" }] },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            )
        }
        return new Response(
            JSON.stringify({ id: "ORDTST05ABCDEFGHIJKLMNOPQR", status: "refunded" }),
            { status: 201, headers: { "Content-Type": "application/json" } },
        )
    }) as any
    return { buscar, registro }
}

Deno.test("F5b - pedido PIX (order): a edge passa consultarTransacaoDaOrder e o corpo do refund leva o id do PAGAMENTO", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_ORDER })
    const mp = fetchOrderRefundFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                buscar: mp.buscar,
                // SEM executarEstorno: força a edge a usar o módulo real.
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    const corpo = await resposta.json()
    assertEquals(corpo.status, "concluido")
    assertEquals(corpo.valor, 100)

    // Uma chamada GET (consulta da transação) e uma POST (refund-order).
    const gets = mp.registro.chamadas.filter((c: any) => c.metodo === "GET")
    const posts = mp.registro.chamadas.filter((c: any) => c.metodo === "POST")
    assertEquals(gets.length, 1)
    assertEquals(posts.length, 1)

    // O GET da order sai AUTENTICADO com o token da edge (laudo Opus rodada 4,
    // mutante M-C: sem esta linha, token vazio passava verde e o PIX voltava a
    // "tentar_depois" para sempre com CI verde).
    assertEquals(gets[0].init.headers.Authorization, "Bearer TEST-0000000000000000-000000")

    // O corpo do POST leva o id do PAGAMENTO (PAY_X), nunca o id da order.
    const corpoPost = JSON.parse(posts[0].init.body)
    assertEquals(corpoPost.transactions[0].id, "PAY_X")

    // A chave de idempotência do POST é o refund_id da linha.
    assertEquals(posts[0].init.headers["X-Idempotency-Key"], REFUND_ID)

    assertEquals(registro.rpcs.length, 1)
    assertEquals(registro.rpcs[0].nome, "concluir_estorno")
})

// F5b-id (caça de mutantes de 02/12/2026, achado W6): o F5b acima prova o
// Authorization do GET da order, mas o dublê dele responde a QUALQUER url —
// então consultar uma order que não existe (`"x" + orderId`) passava VERDE.
// Efeito real: o MP responde 404, `consultarOrderDoEstorno` devolve null e todo
// "Devolver" de pedido PIX (id de order) ficaria em "tentar depois" para sempre.
// Aqui o dublê é ESTRITO: só a url exata da order do pedido devolve 200.
Deno.test("F5b-id - o GET da order do clique usa o gateway_payment_id do PEDIDO (a url exata), e uma order de outro id nao existe para o MP", async () => {
    const { cliente } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_ORDER })
    const urlsGet: string[] = []
    const buscar = ((input: any, init?: any) => {
        const url = String(input instanceof Request ? input.url : input)
        const metodo = String(init?.method ?? "GET").toUpperCase()
        if (metodo === "GET") {
            urlsGet.push(url)
            if (!url.endsWith(`/v1/orders/${PEDIDO_ORDER.gateway_payment_id}`)) {
                return new Response(JSON.stringify({ message: "order nao encontrada" }), { status: 404 })
            }
            return new Response(
                JSON.stringify({
                    id: PEDIDO_ORDER.gateway_payment_id,
                    status: "processed",
                    status_detail: "accredited",
                    transactions: { payments: [{ id: "PAY_X", status: "processed" }] },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            )
        }
        return new Response(
            JSON.stringify({ id: PEDIDO_ORDER.gateway_payment_id, status: "refunded" }),
            { status: 201, headers: { "Content-Type": "application/json" } },
        )
    }) as any
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar }),
        ),
    )
    assertEquals(resposta.status, 200)
    const corpo = await resposta.json()
    assertEquals(corpo.status, "concluido")
    // UMA consulta, na url exata: base do MP + /v1/orders/ + o id gravado no pedido.
    assertEquals(urlsGet.length, 1)
    assertEquals(urlsGet[0].endsWith(`/v1/orders/${PEDIDO_ORDER.gateway_payment_id}`), true, urlsGet[0])
})

// ── F5-A1a/b/c: a edge liga a conferência dos reembolsos que o MP já fez ───────
// A1 da caça de 02/12/2026 (a "lacuna de reembolso"): a lojista devolve parte
// do dinheiro no PAINEL do MP e clica "Devolver" no app antes de o aviso
// chegar. Estes testes usam o módulo REAL (sem executarEstorno injetado) e um
// MP falso cuja order já traz o reembolso do painel: se a edge passasse ao
// executor só o id da transação (consultarTransacaoDaOrder), o POST sairia.

/** MP falso: o GET devolve a order com os reembolsos dados; conta os POSTs. */
function fetchOrderComReembolsos(refunds: unknown[]) {
    const registro = { chamadas: [] as any[] }
    const buscar = ((input: any, init?: any) => {
        const metodo = String(init?.method ?? "GET").toUpperCase()
        registro.chamadas.push({ url: String(input instanceof Request ? input.url : input), metodo })
        if (metodo === "GET") {
            return new Response(
                JSON.stringify({
                    id: "ORDTST05ABCDEFGHIJKLMNOPQR",
                    status: "processed",
                    status_detail: "accredited",
                    transactions: { payments: [{ id: "PAY_X", status: "processed" }], refunds },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            )
        }
        return new Response(JSON.stringify({ id: "ORDTST05ABCDEFGHIJKLMNOPQR", status: "refunded" }), { status: 201 })
    }) as any
    const posts = () => registro.chamadas.filter((c: any) => c.metodo === "POST")
    return { buscar, registro, posts }
}

const REEMBOLSO_DO_PAINEL = { id: "REF-PAINEL", transaction_id: "PAY_X", amount: "40.00", status: "processed" }

Deno.test("F5-A1a - pedido PIX com R$ 40 já devolvidos no painel do MP: a edge NÃO envia o POST, responde 202 e a tentativa deste clique é desfeita", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: { ...LINHA_SOLICITADA, amount: 40 }, pedido: PEDIDO_ORDER })
    const mp = fetchOrderComReembolsos([REEMBOLSO_DO_PAINEL])
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    assertEquals(resposta.status, 202)
    assertEquals((await resposta.json()).status, "em_processamento")
    // Um GET (a order, com a lista) e NENHUM POST.
    assertEquals(mp.registro.chamadas.map((c: any) => c.metodo), ["GET"])
    assertEquals(mp.posts().length, 0)
    // O banco nem é perguntado: a autorização carimbaria a linha como "pode ter saído".
    assertEquals(registro.autorizacoes.length, 0)
    assertEquals(registro.rpcs.length, 0)
    // O motivo vai para a linha, e a marca deste clique (tentativas 1) é desfeita (volta a 0).
    assertEquals(
        registro.atualizacoes.some((u: any) => u.valores?.ultimo_erro === MOTIVO_REEMBOLSO_DO_MP_SEM_REGISTRO),
        true,
    )
    assertEquals(registro.marcas[0].valores.tentativas, 1)
    const desfeitos = registro.atualizacoes.filter((u: any) => u.valores && "tentativas" in u.valores && !("status" in u.valores))
    assertEquals(desfeitos.length, 1)
    assertEquals(desfeitos[0].valores, { tentativas: 0 })
})

Deno.test("F5-A1b - R$ 70 já devolvidos no painel + R$ 40 pedidos passam do total: `recusado` da casa, 200, nenhum POST", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: { ...LINHA_SOLICITADA, amount: 40 }, pedido: PEDIDO_ORDER })
    const mp = fetchOrderComReembolsos([{ ...REEMBOLSO_DO_PAINEL, amount: "70.00" }])
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).status, "recusado")
    assertEquals(mp.posts().length, 0)
    assertEquals(registro.autorizacoes.length, 0)
    assertEquals(registro.finais.length, 1)
    assertEquals(registro.finais[0].valores.status, "recusado")
    assertEquals(registro.finais[0].valores.ultimo_erro, MOTIVO_SALDO_NAO_COBRE_MAIS)
    // R1: a escrita do `recusado` exige que nenhum POST tenha sido autorizado.
    assertEquals(
        registro.finais[0].filtros.some((f: any) => f.metodo === "is" && f.coluna === "post_autorizado_em"),
        true,
    )
})

Deno.test("F5-A1c - controle: o mesmo pedido PIX SEM reembolso nenhum na order envia o POST normalmente (200 concluido)", async () => {
    const { cliente } = clienteSupaFalso({ linha: { ...LINHA_SOLICITADA, amount: 40 }, pedido: PEDIDO_ORDER })
    const mp = fetchOrderComReembolsos([])
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    assertEquals(resposta.status, 200)
    assertEquals(mp.registro.chamadas.map((c: any) => c.metodo), ["GET", "POST"])
})

// ── F6: parcial → valor parcial na resposta ────────────────────────────────

Deno.test("F6 - estorno parcial envia R$ 30 ao MP e preserva o payment_status devolvido pela RPC", async () => {
    // Os mesmos R$ 30 podem deixar saldo ou completar a devolução acumulada.
    // No segundo caso o status precisa vir da RPC, não do pedido lido antes.
    for (const [valorAnterior, statusDaRpc] of [[0, "pago"], [70, "estornado"]] as const) {
        const { cliente, registro } = clienteSupaFalso({
            linha: { ...LINHA_SOLICITADA, amount: 30 },
            pedido: { ...PEDIDO_PAGO, valor_estornado: valorAnterior },
            rpcResultado: { concluido: true, payment_status: statusDaRpc },
        })
        const envios: Array<{ metodo: string | undefined; url: string; corpo: BodyInit | null | undefined }> = []
        const buscar: typeof fetch = async (input, init) => {
            envios.push({ metodo: init?.method, url: String(input), corpo: init?.body })
            return Response.json({ id: 444555666, status: "approved", amount: 30 }, { status: 201 })
        }
        const resposta = await comEnv({}, () =>
            comFetch(fetchAdminFalso, () =>
                handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar }),
            ),
        )
        assertEquals(envios.length, 1)
        assertEquals(envios[0].metodo, "POST")
        assertEquals(envios[0].url, "https://api.mercadopago.com/v1/payments/123456789/refunds")
        assertEquals(JSON.parse(String(envios[0].corpo)), { amount: 30 })

        assertEquals(resposta.status, 200)
        const corpo = await resposta.json()
        assertEquals(corpo.status, "concluido")
        assertEquals(corpo.valor, 30)
        assertEquals(corpo.payment_status, statusDaRpc)
        // A edge NÃO escreve valor_estornado/payment_status: uma chamada à RPC, nada além.
        assertEquals(registro.rpcs.map(({ nome }) => nome), ["concluir_estorno"])
        const escreveuPedido = registro.atualizacoes.some((u) => u.valores && ("valor_estornado" in u.valores || "payment_status" in u.valores))
        assertEquals(escreveuPedido, false)
    }
})

// ── F7: in_process → 202 com o texto exato ────────────────────────────────

Deno.test("F7 - in_process responde 202 com o texto exato e mantem a linha em processamento", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_PAGO })
    const executor = executorFalso({ tipo: "em_processamento", mp_refund_id: "777888999", mp_status: "in_process" })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 202)
    const corpo = await resposta.json()
    assertEquals(corpo.status, "em_processamento")
    assertEquals(corpo.texto, TEXTO_202)
    // A linha JÁ está marcada em_processamento (a marca de antes do MP); a
    // edge só grava o diagnóstico do MP — nenhum update de status final.
    const statusGravado = registro.atualizacoes.some((u) => u.valores?.status && u.valores.status !== "em_processamento")
    assertEquals(statusGravado, false)
    const diagnostico = registro.atualizacoes.find((u) => u.valores?.mp_status === "in_process")
    assertEquals(Boolean(diagnostico), true)
    // E é CONDICIONAL (M1-resto do laudo do PR #439): sem o .in de status, o
    // webhook concluindo a linha no meio faria este UPDATE sobrescrever
    // mp_status de uma linha já concluída; apagar o .in derruba esta asserção.
    assertEquals(diagnostico.filtros, [
        { metodo: "eq", coluna: "id", valor: REFUND_ID },
        { metodo: "in", coluna: "status", valores: ["em_processamento"] },
    ])
})

// ── F8: 429/tentar_depois → 202, ultimo_erro gravado, tentativas=1 ────────

Deno.test("F8 - 429 (tentar_depois) responde 202, grava ultimo_erro e a marca contabilizou tentativas=1", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_PAGO })
    const executor = executorFalso({ tipo: "tentar_depois", motivo: "O Mercado Pago está limitando as chamadas agora.", retryAfterS: 30 })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 202)
    const corpo = await resposta.json()
    assertEquals(corpo.status, "em_processamento")
    assertEquals(corpo.texto, TEXTO_202)
    // A linha CONTINUA em_processamento (a marca), com o erro registrado.
    const comErro = registro.atualizacoes.find((u) => u.valores?.ultimo_erro === "O Mercado Pago está limitando as chamadas agora.")
    assertEquals(Boolean(comErro), true)
    assertEquals(comErro.valores.status, undefined)
    // E é CONDICIONAL (M1-resto do laudo do PR #439), mesma razão do F7:
    // apagar o .in derruba esta asserção.
    assertEquals(comErro.filtros, [
        { metodo: "eq", coluna: "id", valor: REFUND_ID },
        { metodo: "in", coluna: "status", valores: ["em_processamento"] },
    ])
    assertEquals(registro.marcas.length, 1)
    assertEquals(registro.marcas[0].valores.tentativas, 1)
})

// ── F9: corrida — segunda chamada perde a marca → 409, UMA chamada ao MP ──

Deno.test("F9 - segunda chamada que perde a marca responde 409 e o MP so' e' chamado uma vez", async () => {
    // marcas[0] = 1 (a primeira marca pega), marcas[1] = 0 (a segunda vê a
    // linha fora de solicitado/em_processamento — outro executor concluiu no
    // meio; e' o TOCTOU que a marca existe para fechar).
    const { cliente, registro } = clienteSupaFalso({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
        marcas: [1, 0],
    })
    const executor = executorFalso(
        { tipo: "concluido", mp_refund_id: "111222333", mp_status: "approved", mp_status_detail: null, valor: 100 },
        { chamarMp: true },
    )
    const mp = fetchMpFalso()
    const deps = { supabase: cliente, executarEstorno: executor.fn, buscar: mp.buscar }
    const primeira = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () => handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), deps)),
    )
    assertEquals(primeira.status, 200)
    const segunda = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () => handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), deps)),
    )
    assertEquals(segunda.status, 409)
    assertEquals(mp.registro.chamadas, 1)
    assertEquals(executor.registro.chamadas.length, 1)
    assertEquals(registro.rpcs.length, 1)
    // As DUAS marcas foram condicionais (I2): a segunda chamada também pediu o
    // .in de status — foi ele que devolveu 0 linhas, e não um acidente do dublê.
    assertEquals(registro.marcas.length, 2)
    assertEquals(registro.marcas[1].filtros, [
        { metodo: "eq", coluna: "id", valor: REFUND_ID },
        { metodo: "in", coluna: "status", valores: ["solicitado", "em_processamento"] },
        // CAS (18/11/2026): só vence a marca que ainda vê o `tentativas` que leu.
        { metodo: "eq", coluna: "tentativas", valor: 0 },
        // Defesa em profundidade de 29/09: a marca também exclui sistema.
        { metodo: "neq", coluna: "solicitado_por", valor: "sistema" },
    ])
})

// ── F10: X-Idempotency-Key == refund_id ───────────────────────────────────

Deno.test("F10 - primeiro POST e reenvio do mesmo estorno usam o refund_id como chave", async () => {
    const banco = { linha: { ...LINHA_SOLICITADA, criada_sob_autorizacao: true }, pedido: PEDIDO_PAGO }
    const { cliente, registro } = clienteSupaFalso(banco)
    const chamadas: Array<{ metodo: string; url: string; chave: string | null }> = []
    const buscar: typeof fetch = async (input, init) => {
        const metodo = init?.method ?? "GET"
        chamadas.push({ metodo, url: String(input), chave: new Headers(init?.headers).get("X-Idempotency-Key") })
        if (metodo === "GET") return Response.json(MP_SEM_REEMBOLSO)
        // A primeira resposta não confirma se o POST chegou; a consulta antes
        // de repetir esclarece que ainda não houve devolução.
        if (chamadas.length === 1) return Response.json({ message: "indisponível" }, { status: 503 })
        return Response.json({ id: 111222333, status: "approved", amount: 100 }, { status: 201 })
    }
    const enviar = () => comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar }),
        ),
    )

    const primeira = await enviar()
    assertEquals(primeira.status, 202)
    assertEquals((await primeira.json()).status, "em_processamento")
    assertEquals(registro.autorizacoes.length, 1)

    // O Supabase falso não persiste UPDATEs. A nova leitura enxerga a marca
    // e o carimbo do POST anterior, como no banco real.
    Object.assign(banco.linha, {
        status: registro.marcas[0].valores.status,
        tentativas: registro.marcas[0].valores.tentativas,
        post_autorizado_em: new Date().toISOString(),
    })
    const repetida = await enviar()
    assertEquals(repetida.status, 200)
    assertEquals((await repetida.json()).status, "concluido")
    assertEquals(chamadas.map(({ metodo }) => metodo), ["POST", "GET", "POST"])
    const url = "https://api.mercadopago.com/v1/payments/123456789/refunds"
    assertEquals(chamadas.filter(({ metodo }) => metodo === "POST"), [
        { metodo: "POST", url, chave: REFUND_ID },
        { metodo: "POST", url, chave: REFUND_ID },
    ])
})

// ── extras de contrato da porta e da marca ────────────────────────────────

Deno.test("extra - metodo GET responde 405 sem tocar nada", async () => {
    const resposta = await handler(new Request("https://edge.local/estornar-pagamento", { method: "GET" }), {})
    assertEquals(resposta.status, 405)
})

Deno.test("extra - sem MP_ACCESS_TOKEN a edge falha 500 ANTES de marcar a linha (nada fica preso)", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_PAGO })
    const executor = executorFalso({ tipo: "concluido", valor: 100 })
    const resposta = await comEnv({ MP_ACCESS_TOKEN: "" }, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
            }),
        ),
    )
    assertEquals(resposta.status, 500)
    assertEquals(registro.marcas.length, 0)
    assertEquals(executor.registro.chamadas.length, 0)
})

// ── F11: desfecho terminal falhou/recusado — o único ramo que grava estado
// TERMINAL numa linha de dinheiro (M2 do laudo do PR #439: nenhum dos 13
// testes passava por ele). O update é condicional como a MARCA (M1): só
// substitui 'em_processamento'.

Deno.test("F11 - recusado grava estado terminal com motivo e o update so' pega linha em_processamento", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_PAGO })
    const executor = executorFalso({ tipo: "recusado", motivo: "o cartão do estorno foi negado pelo banco emissor" })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    const corpo = await resposta.json()
    assertEquals(corpo.status, "recusado")
    assertEquals(corpo.valor, 100)
    assertEquals(corpo.texto, "A devolução não foi feita: o cartão do estorno foi negado pelo banco emissor")
    // O desfecho terminal foi gravado COM o motivo leigo...
    assertEquals(registro.finais.length, 1)
    assertEquals(registro.finais[0].valores.status, "recusado")
    assertEquals(registro.finais[0].valores.ultimo_erro, "o cartão do estorno foi negado pelo banco emissor")
    // ...e é CONDICIONAL (M1): id E status='em_processamento' — estado
    // terminal só substitui a marca; concluído por cron/webhook no meio
    // NÃO é sobrescrito. R1 (20261196000000): o `recusado` exige também
    // post_autorizado_em IS NULL — se outro executor autorizou um POST desta
    // linha no meio, 0 linhas e a reserva fica.
    assertEquals(registro.finais[0].filtros, [
        { metodo: "eq", coluna: "id", valor: REFUND_ID },
        { metodo: "in", coluna: "status", valores: ["em_processamento"] },
        { metodo: "is", coluna: "post_autorizado_em", valor: null },
    ])
    // Estado terminal não passa pela RPC de soma — recusado é recusado.
    assertEquals(registro.rpcs.length, 0)
})

Deno.test("F11b - falhou grava estado terminal com motivo", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_PAGO })
    const executor = executorFalso({ tipo: "falhou", motivo: "o Mercado Pago não respondeu sobre o estorno", codigo: "mp_sem_resposta" })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    const corpo = await resposta.json()
    assertEquals(corpo.status, "falhou")
    assertEquals(corpo.texto, "A devolução não foi concluída: o Mercado Pago não respondeu sobre o estorno")
    assertEquals(registro.finais.length, 1)
    assertEquals(registro.finais[0].valores.status, "falhou")
    assertEquals(registro.finais[0].valores.ultimo_erro, "o Mercado Pago não respondeu sobre o estorno")
    assertEquals(registro.rpcs.length, 0)
})

Deno.test("F11c - desfecho que perde a linha (cron concluiu no meio) responde 409 estorno_ja_tratado", async () => {
    // marcas[0] = 1 (a marca pega), finais[0] = 0 (o cron concluiu a linha
    // entre o executor e o desfecho): o update terminal não pega ninguém e a
    // edge responde o REAL, não o seu resultado (M1 do laudo do PR #439).
    const { cliente, registro } = clienteSupaFalso({
        linha: LINHA_SOLICITADA,
        // O que o cron/webhook gravou no meio — a releitura do 409
        // unificado (anotado no laudo do PR #439) tem de trazer ESTE
        // status, não o da linha original.
        linhaFinal: { ...LINHA_SOLICITADA, status: "concluido" },
        pedido: PEDIDO_PAGO,
        marcas: [1],
        finais: [0],
    })
    const executor = executorFalso({ tipo: "falhou", motivo: "timeout" })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 409)
    const corpo = await resposta.json()
    assertEquals(corpo.erro, "estorno_ja_tratado")
    // O 409 novo agora tem o mesmo formato do 409 do passo 2 ({erro, status}).
    assertEquals(corpo.status, "concluido")
    assertEquals(registro.marcas.length, 1)
})

// ── T-1: ids já reivindicados por OUTRAS linhas do mesmo pedido (encargo do
// P0, relatório do executor do PR #447 — "a edge do clique chama
// executarEstorno SEM idsJaReivindicados"). Mesma leitura que o cron (P0) já
// faz, para a MESMA invariante do laudo do PR #440 (achado 1): um refund do
// MP credita UMA linha do ledger. SEM injetar deps.executarEstorno: força a
// edge a usar o módulo real (_shared/estorno.ts), mesmo motivo do F5b — é lá
// que `idsJaReivindicados` de fato exclui o candidato.

/** Fetch falso: POST devolve 4296 (pré-veredito "já estornado"); o GET de
 * confirmação devolve um refund aprovado de R$100 com id 'ref-outra-linha' —
 * o MESMO valor da linha, mas gravado por OUTRA linha do pedido. */
function fetchT1Falso() {
    const registro = { chamadas: [] as any[] }
    const buscar = ((_input: any, init?: any) => {
        const metodo = String(init?.method ?? "GET").toUpperCase()
        registro.chamadas.push({ metodo })
        if (metodo === "POST") {
            return Promise.resolve(
                new Response(JSON.stringify({ cause: [{ code: 4296 }] }), { status: 404 }),
            )
        }
        return Promise.resolve(
            new Response(
                JSON.stringify({
                    status: "approved",
                    transaction_amount_refunded: 100,
                    refunds: [{ id: "ref-outra-linha", amount: 100, status: "approved" }],
                }),
                { status: 200 },
            ),
        )
    }) as any
    return { buscar, registro }
}

Deno.test("T-1 - a edge lê os ids já reivindicados por OUTRAS linhas e a segunda NÃO conclui com o refund da primeira (mutação m5: apagar a passagem do parâmetro derruba)", async () => {
    const { cliente, registro } = clienteSupaFalso({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
        idsJaReivindicados: ["ref-outra-linha"],
    })
    const mp = fetchT1Falso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                buscar: mp.buscar,
                // SEM executarEstorno: força o módulo real, igual ao F5b.
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    const corpo = await resposta.json()
    // 'ref-outra-linha' já foi reivindicado por OUTRA linha — esta linha NÃO
    // pode concluir com ele (decidirConclusaoPelaConsulta exclui o
    // candidato); com pré-veredito (4296), o desfecho é 'falhou'.
    assertEquals(corpo.status, "falhou")
    // A edge LEU os ids já reivindicados ANTES de chamar o executor, com a
    // MESMA forma de query que o cron (P0) já usa.
    assertEquals(registro.leiturasIdsReivindicados, 1)
    assertEquals(registro.filtrosIdsReivindicados, [
        { metodo: "eq", coluna: "order_id", valor: LINHA_SOLICITADA.order_id },
        { metodo: "neq", coluna: "id", valor: REFUND_ID },
        { metodo: "not", coluna: "mp_refund_id", op: "is", valor: null },
    ])
    assertEquals(registro.rpcs.length, 0)
})

Deno.test("T-1b - SEM outra linha reivindicando o refund (idsJaReivindicados vazio), a MESMA resposta do MP conclui — controle positivo", async () => {
    const { cliente } = clienteSupaFalso({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
        idsJaReivindicados: [],
    })
    const mp = fetchT1Falso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    const corpo = await resposta.json()
    assertEquals(corpo.status, "concluido")
})

Deno.test("T-1c - FALHA ao ler os ids já reivindicados por outras linhas -> 500, NENHUM POST ao MP, nenhuma marca e nenhum concluir_estorno (sem a leitura, o refund de outra linha poderia ser creditado de novo)", async () => {
    // Mutação: apagar o `if (erroIdsReivindicados) {...}` da edge deixaria
    // `linhasReivindicadas` null virar [] e o estorno seguiria sem excluir os
    // refunds que outras linhas já reivindicaram.
    const { cliente, registro } = clienteSupaFalso({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
        idsJaReivindicados: ["ref-outra-linha"],
        erroIdsJaReivindicados: { message: "banco fora" },
    })
    const mp = fetchT1Falso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                buscar: mp.buscar,
                // SEM executarEstorno: o módulo real, igual ao T-1.
            }),
        ),
    )
    assertEquals(resposta.status, 500)
    await resposta.text()
    assertEquals(registro.leiturasIdsReivindicados, 1)
    assertEquals(mp.registro.chamadas.length, 0, "nenhum POST/GET ao MP")
    assertEquals(registro.marcas.length, 0, "a linha NÃO é marcada em_processamento")
    assertEquals(registro.rpcs.length, 0, "nenhum concluir_estorno")
    assertEquals(registro.finais.length, 0)
})

// ── Tarefa mp-2 (15/09/2026): de QUEM é o token que devolve o dinheiro ─────
//
// A chave do lojista (Ajustes > Pagamentos > Mercado Pago) passou a valer:
// `resolverCredenciaisMp` (_shared/credenciais-mp.ts) escolhe entre a chave
// do LOJISTA (registro cifrado em app_settings) e a da PLATAFORMA
// (MP_ACCESS_TOKEN), e FECHA quando existe cadastro que não dá para decifrar.
// Aqui isso decide de qual conta o dinheiro volta — estornar pela conta
// errada é dinheiro que sai de quem não vendeu.
//
// M1 prova o token decifrado chegando ao executor E ao Bearer do MP (o
// ambiente tem o token da plataforma, DIFERENTE de propósito: sem isso a
// asserção passaria por coincidência). M2 prova a falha fechada — e que a
// linha NÃO é marcada em_processamento, a mesma razão do passo 4 da edge:
// nada fica preso na fila por falta de configuração.

// O fixture compartilhado recebe o cofre por parâmetro (`envFalso` lá
// dentro), então montar o registro NÃO precisa mais de `comEnv` em volta —
// só a chamada do handler precisa, que é quem lê o Deno.env de verdade.

Deno.test("M1 - com chave do LOJISTA cadastrada, o token do executor e o Bearer do MP sao o DECIFRADO dele, nunca o MP_ACCESS_TOKEN da plataforma", async () => {
    const { cliente } = clienteSupaFalso({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
        registroMp: await registroMpDeTeste(),
    })
    const executor = executorFalso(
        { tipo: "concluido", mp_refund_id: "111222333", mp_status: "approved", mp_status_detail: null, valor: 100 },
        { chamarMp: true },
    )
    const mp = fetchMpFalso()
    const resposta = await comEnv({ MP_CHAVES_ENCRYPTION_KEY: CHAVE_CIFRA_TESTE }, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    assertEquals(executor.registro.chamadas[0].token, TOKEN_LOJISTA_FALSO)
    assertEquals(mp.registro.headers[0].Authorization, `Bearer ${TOKEN_LOJISTA_FALSO}`)
})

Deno.test("M2 - chave do lojista cadastrada + cofre ausente: falha FECHADA (500), executor nao chamado e linha NAO marcada", async () => {
    const registroCifrado = await registroMpDeTeste()
    const { cliente, registro } = clienteSupaFalso({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
        registroMp: registroCifrado,
    })
    const executor = executorFalso({ tipo: "concluido" }, { chamarMp: true })
    const mp = fetchMpFalso()
    // Sem MP_CHAVES_ENCRYPTION_KEY no ambiente, e COM o MP_ACCESS_TOKEN da
    // plataforma (o `prepararEnv` sempre o define) — é essa combinação que
    // distingue "falhou fechado" de "caiu na chave da plataforma".
    Deno.env.delete("MP_CHAVES_ENCRYPTION_KEY")
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 500)
    assertEquals(executor.registro.chamadas.length, 0)
    assertEquals(mp.registro.chamadas, 0)
    // Passo 4 da edge: sem token não há execução — e uma linha marcada
    // em_processamento sem chamada é fila parada à toa.
    assertEquals(registro.marcas.length, 0)
})

// ── F12 (missão pagamentos, 29/09/2026): linha de RASTREIO de chargeback ────
// (solicitado_por 'sistema', VIVA) NÃO é executável pelo clique do lojista.
// O webhook nasce linhas 'sistema' em_processamento para CONTABILIZAR
// chargeback em análise (dinheiro que já se moveu por fora do app);
// executá-la aqui seria um POST de refund NOVO durante a disputa aberta —
// dupla saída se o banco liquidar a favor da loja. O cron já exclui essas
// linhas com este motivo; este teste trava a MESMA regra na porta do clique.

Deno.test("F12 - linha solicitado_por 'sistema' (chargeback em_processamento) responde 409 estorno_de_sistema SEM marcar, SEM executor e SEM MP", async () => {
    const { cliente, registro } = clienteSupaFalso({
        linha: { ...LINHA_SOLICITADA, status: "em_processamento", solicitado_por: "sistema" },
        pedido: PEDIDO_PAGO,
    })
    const executor = executorFalso({ tipo: "concluido" })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 409)
    const corpo = await resposta.json()
    assertEquals(corpo.erro, "estorno_de_sistema")
    assertEquals(corpo.status, "em_processamento")
    assertEquals(executor.registro.chamadas.length, 0)
    assertEquals(mp.registro.chamadas, 0)
    // Nada é marcado: a linha de contabilidade segue como está, e o cron
    // continua sendo o único caminho de conclusão dela (pela consulta, sem POST).
    assertEquals(registro.marcas.length, 0)
    // Revisão de 29/09 (achado MÉDIO): o dublê devolve a linha inteira e
    // ignora colunas — sem esta asserção, REMOVER 'solicitado_por' do SELECT
    // da edge desarmaria o gate 2b (undefined !== 'sistema') com a suíte
    // verde. A coluna que sustenta o gate fica PRESA aqui.
    assertEquals(String(registro.colunasDaLinha).includes("solicitado_por"), true)
})

Deno.test("F12b - defesa em profundidade: a MARCA de uma linha legítima carrega .neq('solicitado_por','sistema') — o MESMO filtro do cron", async () => {
    // Se uma refatura futura pular o gate 2b, a marca de uma linha de
    // rastreio precisa devolver 0 linhas (nada executado). Este teste prende
    // o filtro na marca de um fluxo NORMAL (linha de cliente, executada):
    // os filtros da marca têm de incluir o .neq do cron.
    const { cliente, registro } = clienteSupaFalso({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
    })
    const executor = executorFalso({ tipo: "concluido" })
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: fetchMpFalso().buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    assertEquals(registro.marcas.length, 1)
    const temNeqSistema = registro.marcas[0].filtros.some(
        (f: any) => f.metodo === "neq" && f.coluna === "solicitado_por" && f.valor === "sistema",
    )
    assertEquals(temNeqSistema, true)
})


// ── LEASE (Lote A, 04/10/2026 — achado causal do 01765261): a edge entrega
// ao executor a pergunta ao banco feita IMEDIATAMENTE antes do POST
// (autorizar_post_do_estorno). Com o módulo REAL (sem injetar o executor):
// o banco dizendo "não cabe mais" => nenhum POST, 202, a linha fica
// em_processamento com o motivo em ultimo_erro — nunca terminal.

Deno.test("LEASE-E1 - o banco diz que o POST não cabe mais numa linha que NUNCA teve POST: NENHUM POST, recusado (R1), escrita condicionada ao carimbo", async () => {
    // R1 (revisão Opus de 14d77a5b): antes, 202 e a linha preservada — e
    // sem POST nenhum ela ficava reservada para sempre. A linha INCERTA no
    // mesmo nao_cabe segue preservada: LEASE-E1b, abaixo.
    const { cliente, registro } = clienteSupaFalso({
        linha: { ...LINHA_SOLICITADA, amount: 20 },
        pedido: { ...PEDIDO_ORDER, valor_estornado: 20 },
        autorizacao: { decisao: "nao_cabe", disponivel: 10 },
    })
    const mp = fetchOrderRefundFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).status, "recusado")
    assertEquals(mp.registro.chamadas.filter((c: any) => c.metodo === "POST").length, 0, "nenhum POST saiu")
    assertEquals(registro.autorizacoes, [{ p_refund_id: REFUND_ID, p_valor: 20 }])
    assertEquals(registro.finais.length, 1)
    assertEquals(registro.finais[0].valores.ultimo_erro, MOTIVO_SALDO_NAO_COBRE_MAIS)
    assertEquals(
        registro.finais[0].filtros.some((f: any) => f.metodo === "is" && f.coluna === "post_autorizado_em" && f.valor === null),
        true,
        "o recusado só pega linha sem POST autorizado",
    )
    assertEquals(registro.rpcs.length, 0, "nada concluído")
})

Deno.test("LEASE-E1b - a MESMA situação numa linha com POST autorizado antes (post_autorizado_em, pelo SELECT real): 202, linha preservada, nada terminal", async () => {
    const { cliente, registro } = clienteSupaFalso({
        linha: {
            ...LINHA_SOLICITADA,
            amount: 20,
            status: "em_processamento",
            tentativas: 1,
            criada_sob_autorizacao: true,
            post_autorizado_em: "2026-10-04T10:00:00Z",
        },
        pedido: { ...PEDIDO_ORDER, valor_estornado: 20 },
        autorizacao: { decisao: "nao_cabe", disponivel: 10 },
        // A linha chega ao executor SÓ com o que o SELECT da edge pediu: sem
        // post_autorizado_em no SELECT, ela pareceria nunca enviada.
        projetarColunas: true,
    })
    const mp = fetchOrderRefundFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                buscar: mp.buscar,
                // SEM executarEstorno: o módulo real, igual ao F5b.
            }),
        ),
    )
    assertEquals(resposta.status, 202)
    assertEquals((await resposta.json()).status, "em_processamento")
    assertEquals(mp.registro.chamadas.filter((c: any) => c.metodo === "POST").length, 0, "nenhum POST saiu")
    // A1 (15/10/2026): a linha já teve envio — a consulta do reenvio (sem
    // reembolso) e o GET da transação vêm ANTES da pergunta ao banco.
    assertEquals(mp.registro.chamadas.filter((c: any) => c.metodo === "GET").length, 2, "consulta do reenvio + GET da transação, ANTES da pergunta")
    assertEquals(registro.autorizacoes, [{ p_refund_id: REFUND_ID, p_valor: 20 }])
    assertEquals(registro.finais.length, 0, "nada terminal")
    assertEquals(registro.rpcs.length, 0, "nada concluído")
    const adiamento = registro.atualizacoes.find((u: any) => u.valores && "ultimo_erro" in u.valores)
    assertEquals(String(adiamento?.valores.ultimo_erro).startsWith(MOTIVO_SALDO_MUDOU_ANTES_DO_POST), true)
    assertEquals(String(adiamento?.valores.ultimo_erro).includes(MOTIVO_LINHA_INCERTA), true)
    assertEquals(adiamento?.filtros.some((f: any) => f.metodo === "in" && f.valores.includes("em_processamento")), true)
})

Deno.test("LEASE-E2 - com executor injetado, a edge passa autorizarAntesDoPost e ela pergunta ao banco pela linha e pelo valor", async () => {
    const { cliente, registro } = clienteSupaFalso({ linha: { ...LINHA_SOLICITADA, amount: 30 }, pedido: PEDIDO_PAGO })
    let resposta: any = null
    const executor = async (args: any) => {
        resposta = await args.autorizarAntesDoPost(args.linha)
        return { tipo: "tentar_depois", motivo: "teste" }
    }
    await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor,
                buscar: fetchMpFalso().buscar,
            }),
        ),
    )
    assertEquals(registro.autorizacoes, [{ p_refund_id: REFUND_ID, p_valor: 30 }])
    assertEquals(resposta?.decisao, "autorizado")
    assertEquals(resposta?.pedido?.id, PEDIDO_PAGO.id)
})


// ── LINHA INCERTA (Lote A, 04/10/2026 — achado do coordenador em 1a823e3f):
// o clique numa linha que JÁ estava em_processamento (tentativas lidas >= 1:
// a edge marca 2) com o pedido já sem saldo NUNCA vira recusado — a reserva
// fica. Linha nova (solicitado, tentativas 0) sem saldo: recusado como antes.
// Módulo REAL do executor (sem injetar), igual ao F5b.

Deno.test("INCERTA-E1 - clique numa linha já em processamento (POST anterior possível) com o pedido em 90: 202, ZERO POST, nada terminal, motivo no ultimo_erro", async () => {
    const { cliente, registro } = clienteSupaFalso({
        linha: { ...LINHA_SOLICITADA, amount: 20, status: "em_processamento", tentativas: 1 },
        pedido: { ...PEDIDO_PAGO, valor_estornado: 90 },
    })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    assertEquals(resposta.status, 202)
    assertEquals((await resposta.json()).status, "em_processamento")
    assertEquals(mp.registro.chamadas, 0, "zero chamada ao MP")
    assertEquals(registro.finais.length, 0, "nada terminal: a reserva fica")
    const adiamento = registro.atualizacoes.find((u: any) => u.valores && "ultimo_erro" in u.valores)
    assertEquals(String(adiamento?.valores.ultimo_erro).includes(MOTIVO_LINHA_INCERTA), true)
})

Deno.test("INCERTA-E2 (controle) - linha NOVA (solicitado, tentativas 0) com o pedido em 90: recusado como antes, zero chamada ao MP", async () => {
    const { cliente, registro } = clienteSupaFalso({
        linha: { ...LINHA_SOLICITADA, amount: 20 },
        pedido: { ...PEDIDO_PAGO, valor_estornado: 90 },
    })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).status, "recusado")
    assertEquals(mp.registro.chamadas, 0)
    assertEquals(registro.finais.length, 1)
    assertEquals(registro.finais[0].valores.status, "recusado")
})

// ── R1 (revisão Opus de 14d77a5b): linha nascida depois da 20261196000000
// que só passou por tentativas SEM POST (tentativas 2, sem carimbo) não é
// incerta — a guarda a recusa e a reserva é liberada. A coluna
// criada_sob_autorizacao tem de vir no SELECT da edge: sem ela a linha cai
// no critério LEGADO (tentativas > 1 = incerta) e fica presa.

Deno.test("R1-E1 - linha nova (criada_sob_autorizacao) com tentativas 2 e sem POST autorizado, pedido em 90: recusado, zero chamada ao MP", async () => {
    const { cliente, registro } = clienteSupaFalso({
        linha: {
            ...LINHA_SOLICITADA,
            amount: 20,
            status: "em_processamento",
            tentativas: 2,
            criada_sob_autorizacao: true,
            post_autorizado_em: null,
        },
        pedido: { ...PEDIDO_PAGO, valor_estornado: 90 },
        projetarColunas: true,
    })
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).status, "recusado")
    assertEquals(mp.registro.chamadas, 0, "zero chamada ao MP")
    assertEquals(registro.finais.length, 1)
    assertEquals(registro.finais[0].valores.status, "recusado")
    assertEquals(
        registro.finais[0].filtros.some((f: any) => f.metodo === "is" && f.coluna === "post_autorizado_em" && f.valor === null),
        true,
    )
    assertEquals(
        String(registro.colunasDaLinha).includes("post_autorizado_em") &&
            String(registro.colunasDaLinha).includes("criada_sob_autorizacao"),
        true,
        "o SELECT da linha traz as duas colunas do critério",
    )
})

Deno.test("R1-E2 - o recusado perdeu a corrida para um POST autorizado no meio (0 linhas no UPDATE condicionado): 409 com o estado real, nada sobrescrito", async () => {
    const { cliente, registro } = clienteSupaFalso({
        linha: { ...LINHA_SOLICITADA, amount: 20 },
        linhaFinal: { status: "em_processamento" },
        pedido: { ...PEDIDO_ORDER, valor_estornado: 20 },
        autorizacao: { decisao: "nao_cabe", disponivel: 10 },
        finais: [0],
    })
    const mp = fetchOrderRefundFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    assertEquals(resposta.status, 409)
    assertEquals(await resposta.json(), { erro: "estorno_ja_tratado", status: "em_processamento" })
    assertEquals(mp.registro.chamadas.filter((c: any) => c.metodo === "POST").length, 0)
    // A escrita que perdeu era a do recusado condicionada ao carimbo.
    assertEquals(registro.finais.length, 1)
    assertEquals(
        registro.finais[0].filtros.some((f: any) => f.metodo === "is" && f.coluna === "post_autorizado_em"),
        true,
    )
})

// ── 14/10/2026 — reembolso da devolução, parte TypeScript ───────────────────
// D4/D5/D6: o diagnóstico do POST (código do MP + carimbo de incerteza) é
// gravado ANTES do desfecho; o limite de falhas "nada saiu"; nada interno em
// `ultimo_erro`. Usa o executor REAL com o MP dublado (a edge carrega o módulo).

function fetchMpComResposta(status: number, corpo: unknown) {
    const registro = { chamadas: 0 }
    const buscar = ((_input: any, _init?: any) => {
        registro.chamadas++
        return Promise.resolve(
            new Response(typeof corpo === "string" ? corpo : JSON.stringify(corpo), {
                status,
                headers: { "Content-Type": "application/json" },
            }),
        )
    }) as any
    return { buscar, registro }
}

async function executarComMp(opts: Parameters<typeof clienteSupaFalso>[0], status: number, corpo: unknown) {
    const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA, pedido: PEDIDO_PAGO, ...opts })
    const mp = fetchMpComResposta(status, corpo)
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    return { resposta, registro, mp }
}

Deno.test("G1 (M6) - 428 'sem saldo' em errors[]: 202, diagnóstico 'nada saiu' gravado, linha SEGUE em_processamento e ultimo_erro NÃO revela saldo nem código", async () => {
    const { resposta, registro } = await executarComMp({ diagnostico: { transitorios: 1, post_incerto: false } }, 428, {
        errors: [{ code: "insufficient_money_for_refund", message: "saldo insuficiente na conta" }],
    })
    assertEquals(resposta.status, 202)
    assertEquals(registro.diagnosticos, [
        { p_refund_id: REFUND_ID, p_mp_codigo: "insufficient_money_for_refund", p_post_incerto: false, p_transitorio: true },
    ])
    assertEquals(registro.finais.length, 0)
    const comErro = registro.atualizacoes.find((u: any) => typeof u.valores?.ultimo_erro === "string")
    assertEquals(Boolean(comErro), true)
    assertEquals(/saldo|insufficient|conta/i.test(comErro.valores.ultimo_erro), false)
})

Deno.test("G2 (D4) - a 5ª falha 'nada saiu' SEM carimbo vira falhou, e só DEPOIS de gravar o diagnóstico; ultimo_erro neutro", async () => {
    const { resposta, registro } = await executarComMp({ diagnostico: { transitorios: 5, post_incerto: false } }, 428, {
        errors: [{ code: "insufficient_money_for_refund" }],
    })
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).status, "falhou")
    assertEquals(registro.ordem, ["diagnostico", "final"])
    assertEquals(registro.finais[0].valores.status, "falhou")
    assertEquals(/saldo|insufficient|conta/i.test(registro.finais[0].valores.ultimo_erro), false)
})

Deno.test("G3 (D4) - mesma 5ª falha, mas COM carimbo de incerteza gravado antes: NUNCA vira falhou (fica em consulta)", async () => {
    const { resposta, registro } = await executarComMp({ diagnostico: { transitorios: 5, post_incerto: true } }, 428, {
        errors: [{ code: "insufficient_money_for_refund" }],
    })
    assertEquals(resposta.status, 202)
    assertEquals(registro.finais.length, 0)
})

Deno.test("G4 (D6) - código DESCONHECIDO: falhou, mas o diagnóstico foi gravado ANTES, com o carimbo de incerteza e o código do MP (nunca 'nada saiu')", async () => {
    const { resposta, registro } = await executarComMp({}, 400, { errors: [{ code: "codigo_novo_do_mp" }] })
    assertEquals(resposta.status, 200)
    assertEquals(registro.diagnosticos, [
        { p_refund_id: REFUND_ID, p_mp_codigo: "codigo_novo_do_mp", p_post_incerto: true, p_transitorio: false },
    ])
    assertEquals(registro.ordem, ["diagnostico", "final"])
    // o código do MP NÃO vai para a coluna que a cliente lê
    assertEquals(JSON.stringify(registro.finais[0].valores).includes("codigo_novo_do_mp"), false)
})

Deno.test("G5 (D4) - se o diagnóstico NÃO grava, a linha NÃO vira falhou: 202 e nenhum desfecho terminal", async () => {
    const { resposta, registro } = await executarComMp({ diagnosticoErro: { message: "banco fora" } }, 400, {
        errors: [{ code: "codigo_novo_do_mp" }],
    })
    assertEquals(resposta.status, 202)
    assertEquals(registro.finais.length, 0)
})

Deno.test("G6 (D5) - 'em andamento' (refund_in_progress): 202, carimbo gravado, a linha NUNCA vira falhou", async () => {
    const { resposta, registro } = await executarComMp({}, 409, { errors: [{ code: "refund_in_progress" }] })
    assertEquals(resposta.status, 202)
    assertEquals(registro.diagnosticos[0].p_post_incerto, true)
    assertEquals(registro.diagnosticos[0].p_transitorio, false)
    assertEquals(registro.finais.length, 0)
})

// ── A1 do crítico do reembolso A/B (15/10/2026): o clique não reenvia sem
// perguntar ao MP, e não fura a trava do robô. A chave de idempotência do MP
// vale 24 h: reenviar depois disso uma linha cujo POST anterior criou o
// reembolso (resposta perdida) cria o SEGUNDO — a cliente recebe em dobro. O MP
// dublado REPROVA: todo POST de reembolso num cenário proibido é violação
// registrada (e respondida 201, como o MP de verdade). Módulo REAL do executor.

function mpQueVigiaOPost(gets: Array<{ status: number; corpo: unknown }>, opts: { postProibido: boolean }) {
    const registro = { chamadas: [] as Array<{ url: string; metodo: string; chave?: string }>, violacoes: [] as string[] }
    let i = 0
    const buscar = ((input: any, init?: any) => {
        const url = String(input instanceof Request ? input.url : input)
        const metodo = String(init?.method ?? "GET").toUpperCase()
        registro.chamadas.push({ url, metodo, chave: init?.headers?.["X-Idempotency-Key"] })
        if (metodo === "POST") {
            if (opts.postProibido) registro.violacoes.push(url)
            return Promise.resolve(new Response(JSON.stringify({ id: 9999, status: "approved", amount: 50 }), { status: 201 }))
        }
        const r = gets[Math.min(i, gets.length - 1)]
        i++
        return Promise.resolve(new Response(typeof r.corpo === "string" ? r.corpo : JSON.stringify(r.corpo), { status: r.status }))
    }) as any
    return { buscar, registro }
}

/** A linha do dia 3: um POST no dia 1 (carimbado) cuja resposta se perdeu. */
const LINHA_JA_ENVIADA = {
    ...LINHA_SOLICITADA,
    amount: 50,
    status: "em_processamento",
    tentativas: 1,
    criada_sob_autorizacao: true,
    post_autorizado_em: "2026-10-12T10:00:00.000Z",
}
const PEDIDO_DE_200 = { ...PEDIDO_PAGO, total: 200, status: "delivered" }
const MP_SEM_REEMBOLSO = { id: 123456789, status: "approved", transaction_amount_refunded: 0, refunds: [] }
const MP_COM_REF1 = {
    id: 123456789,
    status: "approved",
    transaction_amount_refunded: 50,
    refunds: [{ id: 7001, status: "approved", amount: 50, date_created: "2026-10-12T10:00:05.000Z" }],
}

async function cliqueComMp(linha: any, mp: ReturnType<typeof mpQueVigiaOPost>, extras: any = {}) {
    const { cliente, registro } = clienteSupaFalso({ linha, pedido: PEDIDO_DE_200, projetarColunas: true, ...extras })
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    return { resposta, registro }
}

Deno.test("A1-E1 - clique numa linha JÁ enviada + o MP prova que nada voltou: consulta ANTES, 1 POST com a mesma chave, concluído", async () => {
    const mp = mpQueVigiaOPost([{ status: 200, corpo: MP_SEM_REEMBOLSO }], { postProibido: false })
    const { resposta, registro } = await cliqueComMp(LINHA_JA_ENVIADA, mp)
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).status, "concluido")
    assertEquals(mp.registro.chamadas.map((c) => c.metodo), ["GET", "POST"])
    assertEquals(mp.registro.chamadas[1].chave, REFUND_ID)
    assertEquals(registro.rpcs.length, 1, "concluir_estorno")
})

Deno.test("A1-E2 - clique numa linha JÁ enviada + o MP JÁ fez o reembolso (REF1): ZERO POST, adota o REF1 e conclui", async () => {
    const mp = mpQueVigiaOPost([{ status: 200, corpo: MP_COM_REF1 }], { postProibido: true })
    const { resposta, registro } = await cliqueComMp(LINHA_JA_ENVIADA, mp)
    assertEquals(mp.registro.violacoes, [], "nenhum POST: seria o REF2, dinheiro em dobro")
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).status, "concluido")
    assertEquals(registro.rpcs.length, 1)
    assertEquals(registro.rpcs[0].nome, "concluir_estorno")
    assertEquals(registro.rpcs[0].args.p_mp_refund_id, "7001")
    assertEquals(registro.autorizacoes.length, 0, "o banco nem é perguntado: nada vai sair")
})

for (const [nome, get] of [
    ["GET 500", { status: 500, corpo: { message: "erro" } }],
    ["corpo ilegível", { status: 200, corpo: "<html>gateway</html>" }],
    ["acumulado ausente", { status: 200, corpo: { id: 123456789, status: "approved" } }],
] as Array<[string, { status: number; corpo: unknown }]>) {
    Deno.test(`A1-E3 - clique numa linha JÁ enviada + consulta indeterminada (${nome}): 202, ZERO POST, nada terminal, motivo leigo`, async () => {
        const mp = mpQueVigiaOPost([get], { postProibido: true })
        const { resposta, registro } = await cliqueComMp(LINHA_JA_ENVIADA, mp)
        assertEquals(mp.registro.violacoes, [])
        assertEquals(resposta.status, 202)
        assertEquals(await resposta.json(), { status: "em_processamento", texto: TEXTO_202 })
        assertEquals(registro.finais.length, 0)
        assertEquals(registro.autorizacoes.length, 0)
        assertEquals(registro.diagnosticos.length, 0, "nada foi enviado: nenhum diagnóstico de POST")
        const adiamento = registro.atualizacoes.find((u: any) => u.valores && "ultimo_erro" in u.valores)
        assertEquals(adiamento?.valores.ultimo_erro, MOTIVO_REENVIO_SEM_CONSULTA)
    })
}

Deno.test("A1-E4 - clique numa linha TRAVADA (tentativas no teto do robô): 409 com texto leigo, NADA marcado, ZERO chamada ao MP, executor nunca chamado", async () => {
    const executor = executorFalso({ tipo: "concluido", mp_refund_id: "x", mp_status: "approved", mp_status_detail: null, valor: 50 }, { chamarMp: true })
    const mp = mpQueVigiaOPost([{ status: 200, corpo: MP_SEM_REEMBOLSO }], { postProibido: true })
    const { cliente, registro } = clienteSupaFalso({
        linha: { ...LINHA_JA_ENVIADA, tentativas: TETO_DE_TENTATIVAS_DO_POST },
        pedido: PEDIDO_DE_200,
    })
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                buscar: mp.buscar,
                executarEstorno: executor.fn,
            }),
        ),
    )
    assertEquals(resposta.status, 409)
    assertEquals(await resposta.json(), { erro: "estorno_em_conferencia", status: "em_processamento", texto: TEXTO_LINHA_TRAVADA })
    assertEquals(TEXTO_LINHA_TRAVADA, "Esta devolução está sendo conferida com o Mercado Pago; não dá para reenviar agora.")
    assertEquals(mp.registro.chamadas.length, 0, "zero chamada ao MP")
    assertEquals(executor.registro.chamadas.length, 0)
    assertEquals(registro.marcas.length, 0, "a linha não é marcada")
    assertEquals(registro.leiturasRegistroMp, 0, "nem a credencial é lida")
    assertEquals(registro.autorizacoes.length, 0)
})

Deno.test("A1-E4b (controle) - uma tentativa ABAIXO do teto ainda passa pela porta (e segue para a consulta antes do reenvio)", async () => {
    const mp = mpQueVigiaOPost([{ status: 200, corpo: MP_SEM_REEMBOLSO }], { postProibido: false })
    const { resposta } = await cliqueComMp({ ...LINHA_JA_ENVIADA, tentativas: TETO_DE_TENTATIVAS_DO_POST - 1 }, mp)
    assertEquals(resposta.status, 200)
    assertEquals(mp.registro.chamadas.map((c) => c.metodo), ["GET", "POST"])
})

// P1 do Codex no #888: o clique que parou só na consulta antes do reenvio não
// gasta tentativa — senão quatro cliques com o MP confuso levam a linha à
// trava (409) sem envio nenhum.
const LINHA_PAROU_ANTES_DO_POST = {
    ...LINHA_SOLICITADA,
    amount: 50,
    status: "em_processamento",
    tentativas: 1,
    criada_sob_autorizacao: true,
    post_autorizado_em: null,
}

const desfazimentos = (registro: any) =>
    registro.atualizacoes.filter((u: any) => u.valores && "tentativas" in u.valores && !("status" in u.valores))

Deno.test("A1-E6 (P1 Codex) - clique com pré-voo inconclusivo: ZERO POST e a marca deste clique é DESFEITA (tentativas volta a 1, condicionado ao 2 gravado)", async () => {
    const mp = mpQueVigiaOPost([{ status: 500, corpo: {} }], { postProibido: true })
    const { resposta, registro } = await cliqueComMp(LINHA_PAROU_ANTES_DO_POST, mp)
    assertEquals(mp.registro.violacoes, [])
    assertEquals(resposta.status, 202)
    assertEquals(registro.marcas.length, 1)
    assertEquals(registro.marcas[0].valores.tentativas, 2)
    const d = desfazimentos(registro)
    assertEquals(d.length, 1)
    assertEquals(d[0].valores, { tentativas: 1 })
    assertEquals(d[0].filtros.some((f: any) => f.metodo === "eq" && f.coluna === "tentativas" && f.valor === 2), true)
    assertEquals(d[0].filtros.some((f: any) => f.metodo === "in" && f.valores.includes("em_processamento")), true)
})

Deno.test("A1-E7 (controle) - clique cujo POST de verdade sai e falha (500): a tentativa CONTA, nada é desfeito", async () => {
    const registroMp = { chamadas: [] as string[] }
    const buscar = ((_input: any, init?: any) => {
        const metodo = String(init?.method ?? "GET").toUpperCase()
        registroMp.chamadas.push(metodo)
        return Promise.resolve(
            metodo === "POST"
                ? new Response("{}", { status: 500 })
                : new Response(JSON.stringify(MP_SEM_REEMBOLSO), { status: 200 }),
        )
    }) as any
    const { resposta, registro } = await cliqueComMp(LINHA_JA_ENVIADA, { buscar, registro: registroMp } as any)
    assertEquals(resposta.status, 202)
    assertEquals(registroMp.chamadas, ["GET", "POST"])
    assertEquals(desfazimentos(registro).length, 0)
})

Deno.test("A1-E5 (controle) - linha NOVA (solicitado, tentativas 0): POST direto, ZERO GET — o primeiro envio não fica mais lento", async () => {
    const mp = mpQueVigiaOPost([{ status: 500, corpo: {} }], { postProibido: false })
    const { resposta } = await cliqueComMp({ ...LINHA_SOLICITADA, amount: 50 }, mp)
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).status, "concluido")
    assertEquals(mp.registro.chamadas.map((c) => c.metodo), ["POST"])
})

// ── acao 'reemitir' ─────────────────────────────────────────────────────────

const DEVOLUCAO_ID = "d0000000-0000-4000-8000-000000000001"
const ESPERADA_ID = "e0000000-0000-4000-8000-000000000002"
const PEDIDO_ORDER_REEMISSAO = { ...PEDIDO_PAGO, gateway_payment_id: "ORD01ABCDEFOLUIMWQKDXYZ01", status: "delivered" }
const ORDER_SEM_REEMBOLSO = {
    id: "ORD01ABCDEFOLUIMWQKDXYZ01",
    status: "processed",
    transactions: { payments: [{ id: "PAY1", status: "processed" }] },
}

function reemissao(corpo: any = { acao: "reemitir", devolucao_id: DEVOLUCAO_ID, refund_esperado: ESPERADA_ID }, authorization: string | undefined = AUTH_ADMIN) {
    return requisicao(corpo, authorization)
}

Deno.test("RE1 - reemitir SEM credencial do MP: 500 ANTES de ler a devolução e ANTES de qualquer RPC (nenhuma linha nasce)", async () => {
    const { cliente, registro } = clienteSupaFalso({ devolucao: { id: DEVOLUCAO_ID, order_id: PEDIDO_PAGO.id }, linha: LINHA_SOLICITADA, pedido: PEDIDO_ORDER_REEMISSAO })
    const mp = fetchMpComResposta(200, ORDER_SEM_REEMBOLSO)
    const resposta = await comEnv({ MP_ACCESS_TOKEN: "" }, () =>
        comFetch(fetchAdminFalso, () => handler(reemissao(), { supabase: cliente, buscar: mp.buscar })),
    )
    assertEquals(resposta.status, 500)
    assertEquals(registro.reemissoes.length, 0)
    assertEquals(registro.leiturasDevolucao, 0)
    assertEquals(mp.registro.chamadas, 0)
})

Deno.test("RE2 - reemitir por quem NÃO é admin atual: 401, nada lido, nada chamado", async () => {
    const { cliente, registro } = clienteSupaFalso({ devolucao: { id: DEVOLUCAO_ID, order_id: PEDIDO_PAGO.id } })
    const mp = fetchMpComResposta(200, ORDER_SEM_REEMBOLSO)
    const resposta = await comEnv({}, () =>
        comFetch(fetchClienteFalso, () => handler(reemissao(), { supabase: cliente, buscar: mp.buscar })),
    )
    assertEquals(resposta.status, 401)
    assertEquals(registro.reemissoes.length, 0)
    assertEquals(registro.leiturasDevolucao, 0)
    assertEquals(mp.registro.chamadas, 0)
})

Deno.test("RE3 - uuids inválidos: 400 antes da porta de admin", async () => {
    const { cliente, registro } = clienteSupaFalso({})
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () => handler(reemissao({ acao: "reemitir", devolucao_id: "x", refund_esperado: ESPERADA_ID }), { supabase: cliente })),
    )
    assertEquals(resposta.status, 400)
    assertEquals(registro.reemissoes.length, 0)
})

Deno.test("RE4 - fluxo: admin autenticado é o p_ator, a consulta ao MP é GET, e o banco decide ('reemitido')", async () => {
    const { cliente, registro } = clienteSupaFalso({
        devolucao: { id: DEVOLUCAO_ID, order_id: PEDIDO_PAGO.id },
        linha: { ...LINHA_SOLICITADA, id: ESPERADA_ID },
        pedido: PEDIDO_ORDER_REEMISSAO,
        reemissao: { resultado: "reemitido", detalhe: "tentativa_nova", refund_id: "novo" },
    })
    const mp = fetchMpComResposta(200, ORDER_SEM_REEMBOLSO)
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () => handler(reemissao(), { supabase: cliente, buscar: mp.buscar })),
    )
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).resultado, "reemitido")
    assertEquals(registro.reemissoes, [{
        p_devolucao_id: DEVOLUCAO_ID,
        p_ator: ID_ADMIN,
        p_refund_esperado: ESPERADA_ID,
        p_consulta: { resultado: "nao_achou" },
    }])
    assertEquals(mp.registro.chamadas, 1)
})

Deno.test("RE5 (M1) - o MP responde 500 à consulta: 200 indeterminado, o banco NÃO é chamado", async () => {
    const { cliente, registro } = clienteSupaFalso({
        devolucao: { id: DEVOLUCAO_ID, order_id: PEDIDO_PAGO.id },
        linha: { ...LINHA_SOLICITADA, id: ESPERADA_ID },
        pedido: PEDIDO_ORDER_REEMISSAO,
    })
    const mp = fetchMpComResposta(500, {})
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () => handler(reemissao(), { supabase: cliente, buscar: mp.buscar })),
    )
    assertEquals(resposta.status, 200)
    assertEquals((await resposta.json()).resultado, "indeterminado")
    assertEquals(registro.reemissoes.length, 0)
})

// ── CAS da MARCA (18/11/2026) ───────────────────────────────────────────────
// A marca grava `em_processamento` e filtra `status IN ('solicitado',
// 'em_processamento')`: a SEGUNDA requisição simultânea também casa com esse
// filtro (a primeira acabou de deixar a linha em_processamento) e devolvia 1
// linha. Só o `.eq('tentativas', <lido>)` fecha a janela: duas requisições que
// leram o MESMO valor disputam um UPDATE condicional e o banco deixa passar UMA.
//
// O dublê abaixo tem ESTADO (a linha vive na memória) e avalia os filtros do
// UPDATE de verdade, de forma atômica como o Postgres faz — o clienteSupaFalso
// acima devolve o que se configurou e por isso não consegue provar corrida.
// De propósito, a RPC concluir_estorno NÃO muda o estado aqui: o que se mede é a
// MARCA com o vencedor ainda em voo (depois que ele termina, o filtro de status
// já recusava o segundo, e o teste passaria sem a correção).
function clienteSupaComEstado(opts: {
    linha: any
    pedido: any
    // Barreira: a leitura da linha só devolve quando N requisições já leram —
    // garante que todas viram o MESMO retrato antes de qualquer marca.
    leitoresSimultaneos?: number
    // Roda logo depois de uma leitura da linha: outro executor (cron) mexendo
    // no meio, entre o carregamento e a marca.
    depoisDaLeitura?: (estado: any) => void
}) {
    const estado: any = { ...opts.linha }
    const registro = {
        leituras: [] as any[],
        updates: [] as Array<{ valores: any; filtros: any[]; casou: boolean }>,
        rpcs: [] as any[],
    }
    let chegadas = 0
    let liberar: () => void = () => {}
    const barreira = new Promise<void>((resolve) => {
        liberar = resolve
    })
    let socorro: number | undefined
    const casa = (filtros: any[]) =>
        filtros.every((f) => {
            const atual = estado[f.coluna]
            if (f.metodo === "eq") return atual === f.valor
            if (f.metodo === "neq") return atual !== f.valor
            if (f.metodo === "in") return f.valores.includes(atual)
            if (f.metodo === "is") return f.valor === null ? atual == null : atual === f.valor
            return true
        })
    const promessa = (valor: any) => Promise.resolve(valor)
    const cliente: any = {
        rpc(nome: string, args?: any) {
            if (nome === "autorizar_post_do_estorno") {
                return promessa({ data: { decisao: "autorizado", pedido: opts.pedido }, error: null })
            }
            if (nome === "registrar_diagnostico_do_estorno") {
                return promessa({ data: { transitorios: 1, post_incerto: false, mp_codigo: null }, error: null })
            }
            registro.rpcs.push({ nome, args })
            return promessa({ data: { concluido: true }, error: null })
        },
        from(tabela: string) {
            const no: any = { tabela, acao: null, valores: null, filtros: [] as any[] }
            const api: any = {
                select: () => api,
                update(valores: any) {
                    no.acao = "update"
                    no.valores = valores
                    return api
                },
                eq(coluna: string, valor: any) {
                    no.filtros.push({ metodo: "eq", coluna, valor })
                    return api
                },
                neq(coluna: string, valor: any) {
                    no.filtros.push({ metodo: "neq", coluna, valor })
                    return api
                },
                not(coluna: string, op: string, valor: any) {
                    no.filtros.push({ metodo: "not", coluna, op, valor })
                    return api
                },
                in(coluna: string, valores: any) {
                    no.filtros.push({ metodo: "in", coluna, valores })
                    return api
                },
                is(coluna: string, valor: any) {
                    no.filtros.push({ metodo: "is", coluna, valor })
                    return api
                },
                maybeSingle: () => api,
                single: () => api,
                then(resolveu: any, rejeitou: any) {
                    return resolver(no).then(resolveu, rejeitou)
                },
            }
            return api
        },
    }
    async function resolver(no: any) {
        if (no.tabela === "app_settings") return { data: null, error: null }
        if (no.tabela === "marketplace_orders") return { data: opts.pedido, error: null }
        if (no.tabela !== "order_refunds") return { data: null, error: null }
        if (no.acao === "update") {
            // O UPDATE condicional INTEIRO é decidido e aplicado de uma vez, sem
            // `await` no meio: é a atomicidade da linha no Postgres.
            const casou = casa(no.filtros)
            registro.updates.push({ valores: no.valores, filtros: [...no.filtros], casou })
            if (!casou) return { data: [], error: null }
            Object.assign(estado, Object.fromEntries(Object.entries(no.valores).filter(([, v]) => v !== undefined)))
            return { data: [{ id: estado.id }], error: null }
        }
        if (no.filtros.some((f: any) => f.metodo === "not")) return { data: [], error: null }
        // Leitura da linha: o retrato é tirado na CHEGADA, a resposta só sai
        // depois da barreira — como uma resposta de rede que demora.
        const retrato = { ...estado }
        registro.leituras.push(retrato)
        chegadas++
        const n = opts.leitoresSimultaneos ?? 0
        if (n > 0 && chegadas <= n) {
            if (chegadas === n) {
                if (socorro !== undefined) clearTimeout(socorro)
                liberar()
            } else {
                // Rede de segurança: se o outro leitor nunca chegar, o teste
                // falha por asserção em vez de pendurar.
                socorro = setTimeout(liberar, 3000)
            }
            await barreira
        }
        opts.depoisDaLeitura?.(estado)
        return { data: retrato, error: null }
    }
    return { cliente, registro, estado }
}

const executorQueConclui = () =>
    executorFalso(
        { tipo: "concluido", mp_refund_id: "111222333", mp_status: "approved", mp_status_detail: null, valor: 100 },
        { chamarMp: true },
    )

Deno.test("CAS-1 - dois cliques que leram o MESMO `tentativas` (duplo clique / duas abas): só UM marca e chama o MP, o outro recebe 409 estorno_em_execucao", async () => {
    const { cliente, registro, estado } = clienteSupaComEstado({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
        leitoresSimultaneos: 2,
    })
    const executor = executorQueConclui()
    const mp = fetchMpFalso()
    const deps = { supabase: cliente, executarEstorno: executor.fn, buscar: mp.buscar }
    const [a, b] = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            Promise.all([
                handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), deps),
                handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), deps),
            ]),
        ),
    )
    // A janela estava ABERTA: as duas requisições leram solicitado/0.
    assertEquals(registro.leituras.slice(0, 2).map((l: any) => [l.status, l.tentativas]), [
        ["solicitado", 0],
        ["solicitado", 0],
    ])
    // Uma conclui, a outra recebe o 409 que o cabeçalho da edge promete.
    assertEquals([a.status, b.status].sort(), [200, 409])
    const perdedora = a.status === 409 ? a : b
    assertEquals(await perdedora.json(), { erro: "estorno_em_execucao" })
    // O que importa: UM POST ao MP, UM executor, UMA conclusão.
    assertEquals(mp.registro.chamadas, 1)
    assertEquals(executor.registro.chamadas.length, 1)
    assertEquals(registro.rpcs.filter((r: any) => r.nome === "concluir_estorno").length, 1)
    // As duas marcas foram tentadas e uma só venceu; a contagem subiu UMA vez.
    const marcas = registro.updates.filter((u: any) => u.valores?.status === "em_processamento")
    assertEquals(marcas.map((m: any) => m.casou).sort(), [false, true])
    assertEquals(estado.tentativas, 1)
})

Deno.test("CAS-2 - o cron mexeu na linha ENTRE a leitura do clique e a marca: o clique recebe 409, ZERO POST, e não sobrescreve a contagem do cron", async () => {
    const { cliente, estado } = clienteSupaComEstado({
        linha: LINHA_SOLICITADA,
        pedido: PEDIDO_PAGO,
        // O cron marcou DUAS vezes (2 ciclos) enquanto a resposta da leitura
        // do clique estava em voo: tentativas 0 -> 2, status em_processamento.
        depoisDaLeitura: (e) => {
            e.status = "em_processamento"
            e.tentativas = 2
        },
    })
    const executor = executorQueConclui()
    const mp = fetchMpFalso()
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), {
                supabase: cliente,
                executarEstorno: executor.fn,
                buscar: mp.buscar,
            }),
        ),
    )
    assertEquals(resposta.status, 409)
    assertEquals(await resposta.json(), { erro: "estorno_em_execucao" })
    assertEquals(mp.registro.chamadas, 0)
    assertEquals(executor.registro.chamadas.length, 0)
    assertEquals(estado.tentativas, 2, "a contagem do cron fica intacta")
})

Deno.test("CAS-3 (controle) - clique ÚNICO numa linha em_processamento com tentativas 1 (o reenvio legítimo): a marca passa, tentativas vai a 2, 1 POST", async () => {
    const { cliente, registro, estado } = clienteSupaComEstado({ linha: LINHA_JA_ENVIADA, pedido: PEDIDO_DE_200 })
    const mp = mpQueVigiaOPost([{ status: 200, corpo: MP_SEM_REEMBOLSO }], { postProibido: false })
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    assertEquals(resposta.status, 200)
    assertEquals(mp.registro.chamadas.map((c) => c.metodo), ["GET", "POST"])
    const marca = registro.updates.find((u: any) => u.valores?.status === "em_processamento")
    assertEquals(marca?.casou, true)
    assertEquals(estado.tentativas, 2)
})

Deno.test("CAS-4 (controle) - o DESFAZER do pré-voo inconclusivo continua casando com o valor que a marca CAS gravou: tentativas volta a 1", async () => {
    const { cliente, registro, estado } = clienteSupaComEstado({
        linha: LINHA_PAROU_ANTES_DO_POST,
        pedido: PEDIDO_DE_200,
    })
    const mp = mpQueVigiaOPost([{ status: 500, corpo: {} }], { postProibido: true })
    const resposta = await comEnv({}, () =>
        comFetch(fetchAdminFalso, () =>
            handler(requisicao({ refund_id: REFUND_ID }, AUTH_ADMIN), { supabase: cliente, buscar: mp.buscar }),
        ),
    )
    assertEquals(resposta.status, 202)
    assertEquals(mp.registro.violacoes, [])
    const desfazer = registro.updates.find(
        (u: any) => u.valores && "tentativas" in u.valores && !("status" in u.valores),
    )
    assertEquals(desfazer?.casou, true, "o UPDATE do desfazer casou com a marca CAS (tentativas 2)")
    assertEquals(estado.tentativas, 1)
    assertEquals(estado.status, "em_processamento")
})

// ── Corpo que não é um objeto JSON: 400 em JSON, com CORS, antes de tudo ───
// `null` é JSON válido: o try/catch do parse não dispara e a leitura de
// `body.acao` lançava TypeError (500 cru, sem CORS, antes da porta de admin).
// `[]`, `5` e `"x"` já caíam no 400 normal por acaso (propriedade undefined);
// ficam aqui como CONTROLE para a checagem nova não os transformar em outra coisa.
for (const [rotulo, corpoBruto] of [
    ["null", "null"],
    ["JSON quebrado", "{"],
    ["lista", "[]"],
    ["número", "5"],
    ["texto", '"x"'],
] as const) {
    Deno.test(`CORPO - ${rotulo}: 400 em JSON com CORS, sem porta de admin, sem ledger e sem MP`, async () => {
        const { cliente, registro } = clienteSupaFalso({ linha: LINHA_SOLICITADA })
        let chamadasDeRede = 0
        const fetchContador = (() => {
            chamadasDeRede++
            return new Response("{}", { status: 200 })
        }) as any
        const resposta = await comEnv({}, () =>
            comFetch(fetchContador, () =>
                handler(
                    new Request("https://edge.local/estornar-pagamento", {
                        method: "POST",
                        headers: { "Content-Type": "application/json", Authorization: AUTH_ADMIN },
                        body: corpoBruto,
                    }),
                    { supabase: cliente },
                ),
            ),
        )
        assertEquals(resposta.status, 400)
        assertEquals(resposta.headers.get("Access-Control-Allow-Origin"), "*")
        assertEquals(resposta.headers.get("Content-Type"), "application/json")
        assertEquals(typeof (await resposta.json()).erro, "string")
        assertEquals(registro.leiturasLinha, 0)
        assertEquals(chamadasDeRede, 0)
    })
}
