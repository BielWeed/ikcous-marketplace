// @ts-nocheck
// TDD Wave 2B (T22-03, T22-04, T22-06) para `melhor-envio-etiqueta`:
// - T22-03: limite streaming de 64 KiB no corpo pré-auth retornando 413 com
//   CORS e 0 chamadas de rede, sem quebrar 400 "Corpo inválido." / "orderId".
// - T22-04: orçamento global de tempo nas chamadas ao ME, limitando etapas
//   suaves (/print, /tracking) para sempre preservar o UPDATE final no banco.
// - T22-06: status 204/205/304 em buscarComTempo, `.json()` seguro em
//   consultar_rastreio / /me / /cart devolvendo 502 claro, e validação de
//   labelId segura (rejeita `../`, aceita `label-abc-123` / `etiqueta-antiga`).
import {
    assert,
    assertEquals,
} from "https://deno.land/std@0.177.0/testing/asserts.ts"

const fetchNativo = globalThis.fetch
const URL_SUPA_TESTE = 'https://supa-fake.local'
const ID_ADMIN = 'admin-1111-2222'
const ANON_DE_TESTE = 'anon-chave-de-teste'

function fetchAdminFalso(input: any): Response {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/auth/v1/user')) {
        return new Response(
            JSON.stringify({
                id: ID_ADMIN,
                email: 'admin@teste.local',
                aud: 'authenticated',
                role: 'authenticated',
                app_metadata: { provider: 'email', role: 'admin' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
    }
    if (url.includes('/rest/v1/profiles')) {
        return new Response(
            JSON.stringify({ id: ID_ADMIN, role: 'admin' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
    }
    return new Response(JSON.stringify({ message: 'fora do roteiro' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
    })
}

globalThis.fetch = fetchAdminFalso as any
const { buscarComTempo, ehLabelIdSeguro, handler } = await import('./index.ts')
globalThis.fetch = fetchNativo

async function comAdminFalso(executar: () => Promise<any>): Promise<any> {
    const anterior = globalThis.fetch
    globalThis.fetch = fetchAdminFalso as any
    try {
        return await executar()
    } finally {
        globalThis.fetch = anterior
    }
}

async function comEnvAdmin(executar: () => Promise<void>): Promise<void> {
    const ENV_ADMIN: Array<[string, string]> = [
        ['SUPABASE_URL', URL_SUPA_TESTE],
        ['SUPABASE_PUBLISHABLE_KEYS', JSON.stringify({ default: ANON_DE_TESTE })],
        ['SUPABASE_SECRET_KEYS', JSON.stringify({ default: 'service-role-de-teste' })],
    ]
    const chaveStorage = `sb-${new URL(URL_SUPA_TESTE).hostname.split('.')[0]}-auth-token`
    let storageAnterior: string | null = null
    try { storageAnterior = localStorage.getItem(chaveStorage) } catch { /* indisponível */ }
    const anteriores = ENV_ADMIN.map(([k]) => [k, Deno.env.get(k)] as [string, string | undefined])
    for (const [k, v] of ENV_ADMIN) Deno.env.set(k, v)
    try {
        localStorage.setItem(
            chaveStorage,
            JSON.stringify({
                access_token: 'jwt-admin-de-teste',
                refresh_token: 'refresh-de-teste',
                token_type: 'bearer',
                expires_in: 3600,
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                user: { id: ID_ADMIN, email: 'admin@teste.local', aud: 'authenticated', role: 'authenticated' },
            }),
        )
    } catch { /* indisponível */ }
    try {
        await executar()
    } finally {
        try {
            if (storageAnterior === null) localStorage.removeItem(chaveStorage)
            else localStorage.setItem(chaveStorage, storageAnterior)
        } catch { /* indisponível */ }
        for (const [k, v] of anteriores) {
            if (v === undefined) Deno.env.delete(k)
            else Deno.env.set(k, v)
        }
    }
}

async function comConsoleErrorCapturado(executar: () => Promise<void>): Promise<string[]> {
    const original = console.error
    const linhas: string[] = []
    console.error = (...args: unknown[]) => {
        linhas.push(args.map((a) => String(a)).join(' '))
    }
    try {
        await executar()
    } finally {
        console.error = original
    }
    return linhas
}

const LABEL_ID = 'label-abc-123'

const PEDIDO_FELIZ = {
    id: 'pedido-1',
    status: 'processing',
    payment_status: 'pago',
    shipping: 24.9,
    subtotal: 10,
    tracking_code: null,
    shipping_label_id: null,
    shipping_label_url: null,
    total: 24.9,
    customer_name: 'Maria Souza',
    customer_data: {
        cep: '38500-000',
        street: 'Rua Antiga',
        number: '42',
        city: 'Monte Carmelo',
        state: 'MG',
        shipping_option_id: 'melhor-envio-1',
        cpf: '52998224725',
    },
}

const CONTA_ME_FELIZ = {
    name: 'Loja do Gabriel',
    companies: [{ name: 'IKCOUS', company_document: '12345678000199', phone: '34999990000' }],
    addresses: [
        {
            postal_code: '38500-000',
            address: 'Rua A',
            number: '10',
            district: 'Centro',
            city: { city: 'Monte Carmelo', state_abbr: 'MG' },
            is_default: true,
        },
    ],
}

function clienteFalso(pedidoBase: any = PEDIDO_FELIZ) {
    const pedidoAtual = { ...pedidoBase }
    const registro = {
        pedidoAtual,
        reivindicacoes: [] as any[],
        liberacoes: [] as any[],
        completacoes: [] as any[],
        eventos: [] as any[],
    }
    const resolver = (no: any): Promise<any> => {
        if (no.tabela === 'store_shipping_credentials') {
            return Promise.resolve({ data: { credentials: { token: 'token-me-de-teste', sandbox: true } }, error: null })
        }
        if (no.tabela === 'order_shipping_events') {
            registro.eventos.push(no.valores)
            return Promise.resolve({ data: null, error: null })
        }
        if (no.tabela === 'marketplace_order_items') {
            return Promise.resolve({ data: [{ product_id: 'p1', quantity: 1, price: 10 }], error: null })
        }
        if (no.tabela === 'produtos') {
            return Promise.resolve({ data: [{ id: 'p1', nome: 'Caneca', preco_venda: 10 }], error: null })
        }
        if (no.acao === 'update') {
            const solta = 'shipping_label_id' in (no.valores || {}) && no.valores.shipping_label_id === null
            const toma = 'shipping_label_id' in (no.valores || {}) && no.valores.shipping_label_id !== null && !('shipping_label_url' in no.valores)
            if (solta) {
                registro.liberacoes.push(no.valores)
                Object.assign(pedidoAtual, no.valores)
                return Promise.resolve({ data: null, error: null })
            }
            if (toma) {
                registro.reivindicacoes.push(no.valores)
                Object.assign(pedidoAtual, no.valores)
                return Promise.resolve({ data: [{ id: pedidoAtual.id }], error: null })
            }
            registro.completacoes.push(no.valores)
            Object.assign(pedidoAtual, no.valores)
            return Promise.resolve({ data: null, error: null })
        }
        return Promise.resolve({ data: { ...pedidoAtual }, error: null })
    }
    const cliente = {
        from(tabela: string) {
            const no: any = { tabela, acao: null, valores: null, filtros: [] }
            const api: any = {
                select() { return api },
                insert(valores: any) { no.acao = 'insert'; no.valores = valores; return api },
                update(valores: any) { no.acao = 'update'; no.valores = valores; return api },
                eq(coluna: string, valor: any) { no.filtros.push({ metodo: 'eq', coluna, valor }); return api },
                is(coluna: string, valor: any) { no.filtros.push({ metodo: 'is', coluna, valor }); return api },
                in(coluna: string, valores: any) { no.filtros.push({ metodo: 'in', coluna, valores }); return api },
                maybeSingle() { return api },
                single() { return api },
                then(res: any, rej: any) { return resolver(no).then(res, rej) },
            }
            return api
        },
    }
    return { cliente, registro }
}

function requisicao(action = 'gerar_etiqueta', extra: Record<string, unknown> = {}) {
    return new Request('http://localhost/melhor-envio-etiqueta', {
        method: 'POST',
        headers: { Authorization: 'Bearer jwt-admin-de-teste' },
        body: JSON.stringify({ action, orderId: 'pedido-1', ...extra }),
    })
}

function streamEmChunks(partes: Uint8Array[]) {
    let lidos = 0
    let cancelado = false
    const stream = new ReadableStream<Uint8Array>({
        pull(controle) {
            if (lidos >= partes.length) {
                controle.close()
                return
            }
            controle.enqueue(partes[lidos++])
        },
        cancel() {
            cancelado = true
        },
    })
    return { stream, lidos: () => lidos, cancelado: () => cancelado }
}

// ── T22-03: limite streaming de 64 KiB no corpo pré-auth ─────────────────────

Deno.test('T22-03: stream chunked > 64 KiB retorna 413 com CORS, 0 chamadas de rede e sem ler 3º chunk', async () => {
    const bloco33k = new Uint8Array(33 * 1024).fill(97)
    const origem = streamEmChunks([bloco33k, bloco33k, bloco33k])
    const fetchAnterior = globalThis.fetch
    let chamadasDeRede = 0
    globalThis.fetch = ((..._args: unknown[]) => {
        chamadasDeRede++
        return Promise.reject(new Error('nenhuma rede permitida para 413'))
    }) as any
    try {
        const res = await handler(new Request('https://x/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: origem.stream,
        }))
        assertEquals(res.status, 413)
        assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*')
        assertEquals(chamadasDeRede, 0)
        assertEquals(origem.lidos(), 2, 'não deve ler o 3º chunk depois de estourar 64 KiB no 2º')
        assertEquals(origem.cancelado(), true)
    } finally {
        globalThis.fetch = fetchAnterior
    }
})

Deno.test('T22-03: Content-Length > 64 KiB retorna 413 com CORS sem ler nenhum chunk e sem rede', async () => {
    const bloco = new Uint8Array(1024).fill(98)
    const origem = streamEmChunks([bloco, bloco])
    const fetchAnterior = globalThis.fetch
    let chamadasDeRede = 0
    globalThis.fetch = ((..._args: unknown[]) => {
        chamadasDeRede++
        return Promise.reject(new Error('nenhuma rede permitida'))
    }) as any
    try {
        const res = await handler(new Request('https://x/', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': String(64 * 1024 + 1),
            },
            body: origem.stream,
        }))
        assertEquals(res.status, 413)
        assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*')
        assertEquals(chamadasDeRede, 0)
        assertEquals(origem.lidos(), 0)
    } finally {
        globalThis.fetch = fetchAnterior
    }
})

Deno.test('T22-03: fronteira exata de 64 KiB aceita corpo válido (chega no 400 de orderId) e 64 KiB + 1 dá 413', async () => {
    const montarJsonComBytes = (bytes: number) => {
        const base = { action: 'gerar_etiqueta', pad: '' }
        const fixo = new TextEncoder().encode(JSON.stringify(base)).byteLength
        base.pad = 'x'.repeat(bytes - fixo)
        const texto = JSON.stringify(base)
        assertEquals(new TextEncoder().encode(texto).byteLength, bytes)
        return texto
    }
    const fetchAnterior = globalThis.fetch
    let chamadasDeRede = 0
    globalThis.fetch = ((..._args: unknown[]) => {
        chamadasDeRede++
        return Promise.reject(new Error('nenhuma rede esperada'))
    }) as any
    try {
        const okLimite = await handler(new Request('https://x/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: montarJsonComBytes(64 * 1024),
        }))
        assertEquals(okLimite.status, 400)
        assertEquals((await okLimite.json()).error, 'Id do pedido é obrigatório.')

        const acimaLimite = await handler(new Request('https://x/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: montarJsonComBytes(64 * 1024 + 1),
        }))
        assertEquals(acimaLimite.status, 413)
        assertEquals(acimaLimite.headers.get('Access-Control-Allow-Origin'), '*')
        assertEquals(chamadasDeRede, 0)
    } finally {
        globalThis.fetch = fetchAnterior
    }
})

// ── T22-04: orçamento global de tempo nas chamadas ao Melhor Envio ───────────

Deno.test('T22-04: quando sobra só a reserva do banco após generate, /print e /tracking são pulados e UPDATE final conclui 200', async () => {
    await comEnvAdmin(async () => {
        let relogio = 0
        let chamadasPrint = 0
        let chamadasTracking = 0
        const supa = clienteFalso()
        const buscar = ((input: any) => {
            const url = String(input)
            if (url.endsWith('/api/v2/me')) {
                relogio += 15_000
                return Promise.resolve(new Response(JSON.stringify(CONTA_ME_FELIZ), { status: 200 }))
            }
            if (url.endsWith('/api/v2/me/cart')) {
                relogio += 15_000
                return Promise.resolve(new Response(JSON.stringify({ id: LABEL_ID, protocol: 'proto-1', price: 18.9 }), { status: 201 }))
            }
            if (url.endsWith('/api/v2/me/shipment/checkout')) {
                relogio += 10_000
                return Promise.resolve(new Response(JSON.stringify({ purchase: { id: 'pur-1', status: 'paid' } }), { status: 200 }))
            }
            if (url.endsWith('/api/v2/me/shipment/generate')) {
                relogio += 2_000 // total gasto = 42_000ms de 45_000ms -> restam 3_000ms <= 5_000ms de reserva!
                return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }))
            }
            if (url.endsWith('/api/v2/me/shipment/print')) {
                chamadasPrint++
                return Promise.resolve(new Response(JSON.stringify({ url: 'https://imprimir.teste/etiqueta' }), { status: 200 }))
            }
            if (url.endsWith('/api/v2/me/shipment/tracking')) {
                chamadasTracking++
                return Promise.resolve(new Response(JSON.stringify({ [LABEL_ID]: { tracking: 'ME123', status: 'generated' } }), { status: 200 }))
            }
            return Promise.resolve(new Response('{}', { status: 404 }))
        }) as typeof fetch

        let res!: Response
        await comConsoleErrorCapturado(async () => {
            res = await comAdminFalso(() =>
                handler(requisicao(), {
                    supabase: supa.cliente,
                    buscar,
                    orcamentoGlobalMs: 45_000,
                    reservaBancoFinalMs: 5_000,
                    agoraMs: () => relogio,
                }))
        })
        assertEquals(res.status, 200)
        const corpo = await res.json()
        assertEquals(corpo.success, true)
        assertEquals(corpo.label_id, LABEL_ID)
        assertEquals(corpo.label_url, null)
        assertEquals(chamadasPrint, 0, '/print deve ser pulado quando só resta a reserva do banco')
        assertEquals(chamadasTracking, 0, '/tracking deve ser pulado quando só resta a reserva do banco')
        assertEquals(supa.registro.completacoes.length >= 1, true, 'UPDATE final no banco deve acontecer')
        assertEquals(supa.registro.eventos.some((e: any) => e.event_type === 'etiqueta_gerada'), true)
    })
})

Deno.test('T22-04: orçamento global esgotado antes do checkout aborta sem chamar /checkout e registra indeterminado', async () => {
    await comEnvAdmin(async () => {
        let relogio = 0
        let checkouts = 0
        const supa = clienteFalso()
        const buscar = ((input: any) => {
            const url = String(input)
            if (url.endsWith('/api/v2/me')) {
                relogio += 25_000
                return Promise.resolve(new Response(JSON.stringify(CONTA_ME_FELIZ), { status: 200 }))
            }
            if (url.endsWith('/api/v2/me/cart')) {
                relogio += 21_000 // total = 46_000ms > 45_000ms
                return Promise.resolve(new Response(JSON.stringify({ id: LABEL_ID, protocol: 'proto-1', price: 18.9 }), { status: 201 }))
            }
            if (url.endsWith('/api/v2/me/shipment/checkout')) {
                checkouts++
                return Promise.resolve(new Response(JSON.stringify({ purchase: { id: 'pur-1', status: 'paid' } }), { status: 200 }))
            }
            return Promise.resolve(new Response('{}', { status: 404 }))
        }) as typeof fetch

        let res!: Response
        await comConsoleErrorCapturado(async () => {
            res = await comAdminFalso(() =>
                handler(requisicao(), {
                    supabase: supa.cliente,
                    buscar,
                    orcamentoGlobalMs: 45_000,
                    agoraMs: () => relogio,
                }))
        })
        assertEquals(checkouts, 0, 'com orçamento global esgotado não pode disparar /checkout')
        assertEquals(res.status, 502)
        const corpo = await res.json()
        assertEquals(corpo.resgate, true)
        const ev = supa.registro.eventos.find((e: any) => e.payload?.etapa === 'checkout_indeterminado')
        assertEquals(ev?.payload?.pago_confirmado, false)
        assertEquals(String(ev?.error_message).includes('tempo esgotado'), true)
    })
})

Deno.test('T22-04: /print pendurado é cortado pelo saldo restante acima da reserva e permite UPDATE final concluir 200', async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso()
        let printAbortado = false
        let chamadasTracking = 0
        const buscar = (async (input: any, init?: RequestInit) => {
            const url = String(input)
            if (url.endsWith('/api/v2/me')) return new Response(JSON.stringify(CONTA_ME_FELIZ), { status: 200 })
            if (url.endsWith('/api/v2/me/cart')) return new Response(JSON.stringify({ id: LABEL_ID, protocol: 'proto-1', price: 18.9 }), { status: 201 })
            if (url.endsWith('/api/v2/me/shipment/checkout')) return new Response(JSON.stringify({ purchase: { id: 'pur-1', status: 'paid' } }), { status: 200 })
            if (url.endsWith('/api/v2/me/shipment/generate')) return new Response(JSON.stringify({}), { status: 200 })
            if (url.endsWith('/api/v2/me/shipment/print')) {
                return await new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => {
                        printAbortado = true
                        reject(new DOMException('Abortado', 'AbortError'))
                    }, { once: true })
                })
            }
            if (url.endsWith('/api/v2/me/shipment/tracking')) {
                chamadasTracking++
                return new Response(JSON.stringify({}), { status: 200 })
            }
            return new Response('{}', { status: 404 })
        }) as typeof fetch

        const inicio = performance.now()
        let res!: Response
        await comConsoleErrorCapturado(async () => {
            res = await comAdminFalso(() =>
                handler(requisicao(), {
                    supabase: supa.cliente,
                    buscar,
                    orcamentoGlobalMs: 120,
                    reservaBancoFinalMs: 60,
                }))
        })
        const duracao = performance.now() - inicio
        assertEquals(res.status, 200)
        assertEquals(printAbortado, true, '/print pendurado deveria ser abortado pelo saldo do orçamento')
        assertEquals(chamadasTracking, 0, '/tracking deve ser pulado depois que /print consumiu a folga')
        assert(duracao < 1500, `chamada demorou ${duracao}ms (não respeitou orçamento de 120ms)`)
        assertEquals(supa.registro.completacoes.length >= 1, true)
    })
})

// ── T22-06: 204 em buscarComTempo, .json() -> 502, e labelId seguro ──────────

for (const statusSemCorpo of [204, 205, 304]) {
    Deno.test(`T22-06: buscarComTempo trata HTTP ${statusSemCorpo} com stream vazio sem lançar TypeError`, async () => {
        let cancelou = false
        const buscar = (() => Promise.resolve({
            status: statusSemCorpo,
            statusText: 'No Content',
            headers: new Headers({ 'X-ME-Status': String(statusSemCorpo) }),
            body: new ReadableStream({
                start(c) { c.close() },
                cancel() { cancelou = true },
            }),
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
        })) as unknown as typeof fetch

        const res = await buscarComTempo(buscar, 'https://me.local/api/v2/me/cart/label-abc-123', { method: 'DELETE' }, 1000)
        assertEquals(res.status, statusSemCorpo)
        assertEquals(res.body, null)
        assertEquals(res.headers.get('X-ME-Status'), String(statusSemCorpo))
        assertEquals(typeof cancelou, 'boolean')
    })
}

Deno.test('T22-06: DELETE /cart/{id} retornando 204 com stream vazio conta como removido (409 preco_acima_do_frete, não 502)', async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso()
        const urlsDelete: string[] = []
        const buscar = ((input: any, init?: RequestInit) => {
            const url = String(input)
            if (url.endsWith('/api/v2/me')) return Promise.resolve(new Response(JSON.stringify(CONTA_ME_FELIZ), { status: 200 }))
            if (url.endsWith('/api/v2/me/cart')) {
                // Preço 99.90 > frete 24.90 -> dispara removerDoCarrinho antes de retornar 409
                return Promise.resolve(new Response(JSON.stringify({ id: LABEL_ID, protocol: 'proto-1', price: 99.9 }), { status: 201 }))
            }
            if (init?.method === 'DELETE' && url.includes('/api/v2/me/cart/')) {
                urlsDelete.push(url)
                return Promise.resolve({
                    status: 204,
                    statusText: 'No Content',
                    headers: new Headers(),
                    body: new ReadableStream({ start(c) { c.close() } }),
                    arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)),
                } as unknown as Response)
            }
            return Promise.resolve(new Response('{}', { status: 404 }))
        }) as typeof fetch

        const res = await comAdminFalso(() => handler(requisicao(), { supabase: supa.cliente, buscar }))
        assertEquals(res.status, 409)
        const corpo = await res.json()
        assertEquals(corpo.code, 'preco_acima_do_frete')
        assertEquals(urlsDelete.length, 1)
        assertEquals(urlsDelete[0].endsWith(`/api/v2/me/cart/${LABEL_ID}`), true)
    })
})

Deno.test('T22-06: HTML 200 em consultar_rastreio retorna 502 com mensagem de rastreio (não 500 "gerar a etiqueta") e sem vazar PII no log', async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ ...PEDIDO_FELIZ, shipping_label_id: LABEL_ID })
        const buscar = (() =>
            Promise.resolve(new Response('<html><body>502 Bad Gateway CPF 529.982.247-25</body></html>', {
                status: 200,
                headers: { 'Content-Type': 'text/html' },
            }))) as typeof fetch

        let res!: Response
        const logs = await comConsoleErrorCapturado(async () => {
            res = await comAdminFalso(() =>
                handler(requisicao('consultar_rastreio'), { supabase: supa.cliente, buscar }))
        })
        assertEquals(res.status, 502)
        const corpo = await res.json()
        assertEquals(String(corpo.error).toLowerCase().includes('rastreio'), true, `mensagem inesperada: ${corpo.error}`)
        assertEquals(String(corpo.error).toLowerCase().includes('gerar a etiqueta'), false)
        assertEquals(logs.join('\n').includes('529.982.247-25'), false)
        assertEquals(supa.registro.eventos.some((e: any) => e.error_message === 'tracking JSON inválido'), true)
    })
})

Deno.test('T22-06: HTML 200 em /me e /cart retorna 502 claro antes de qualquer reivindicação ou checkout', async () => {
    await comEnvAdmin(async () => {
        // Caso /me HTML 200
        const supaMe = clienteFalso()
        const buscarMeHtml = ((input: any) => {
            if (String(input).endsWith('/api/v2/me')) {
                return Promise.resolve(new Response('<html>Manutenção</html>', { status: 200 }))
            }
            return Promise.resolve(new Response('{}', { status: 404 }))
        }) as typeof fetch
        let resMe!: Response
        await comConsoleErrorCapturado(async () => {
            resMe = await comAdminFalso(() => handler(requisicao(), { supabase: supaMe.cliente, buscar: buscarMeHtml }))
        })
        assertEquals(resMe.status, 502)
        assertEquals(String((await resMe.json()).error).toLowerCase().includes('remetente'), true)
        assertEquals(supaMe.registro.reivindicacoes.length, 0)

        // Caso /cart HTML 201
        const supaCart = clienteFalso()
        const buscarCartHtml = ((input: any) => {
            const url = String(input)
            if (url.endsWith('/api/v2/me')) return Promise.resolve(new Response(JSON.stringify(CONTA_ME_FELIZ), { status: 200 }))
            if (url.endsWith('/api/v2/me/cart')) return Promise.resolve(new Response('<html>Gateway</html>', { status: 201 }))
            return Promise.resolve(new Response('{}', { status: 404 }))
        }) as typeof fetch
        let resCart!: Response
        await comConsoleErrorCapturado(async () => {
            resCart = await comAdminFalso(() => handler(requisicao(), { supabase: supaCart.cliente, buscar: buscarCartHtml }))
        })
        assertEquals(resCart.status, 502)
        assertEquals(String((await resCart.json()).error).toLowerCase().includes('carrinho'), true)
        assertEquals(supaCart.registro.reivindicacoes.length, 0)
    })
})

Deno.test('T22-06: labelId inseguro (../, /, ?, >128 chars, número) é rejeitado com 502 antes de reivindicar/pagar, mas label-abc-123 segue aceito', async () => {
    await comEnvAdmin(async () => {
        for (const idInvalido of ['../me/balance', 'abc/def', 'id?x=1', 'id#frag', 'a'.repeat(129), 12345, '   ']) {
            const supa = clienteFalso()
            let checkouts = 0
            let deletes = 0
            const buscar = ((input: any, init?: RequestInit) => {
                const url = String(input)
                if (url.endsWith('/api/v2/me')) return Promise.resolve(new Response(JSON.stringify(CONTA_ME_FELIZ), { status: 200 }))
                if (url.endsWith('/api/v2/me/cart')) {
                    return Promise.resolve(new Response(JSON.stringify({ id: idInvalido, protocol: 'p', price: 18.9 }), { status: 201 }))
                }
                if (url.endsWith('/api/v2/me/shipment/checkout')) checkouts++
                if (init?.method === 'DELETE') deletes++
                return Promise.resolve(new Response('{}', { status: 200 }))
            }) as typeof fetch

            let res!: Response
            await comConsoleErrorCapturado(async () => {
                res = await comAdminFalso(() => handler(requisicao(), { supabase: supa.cliente, buscar }))
            })
            assertEquals(res.status, 502, `id inválido ${String(idInvalido)} deveria retornar 502`)
            assertEquals(supa.registro.reivindicacoes.length, 0, `id inválido ${String(idInvalido)} não pode reivindicar`)
            assertEquals(checkouts, 0, `id inválido ${String(idInvalido)} não pode chamar checkout`)
            assertEquals(deletes, 0, `id inválido ${String(idInvalido)} não pode disparar DELETE`)
        }

        // Controle positivo: IDs não-UUID usados pelos testes ('label-abc-123' e 'etiqueta-antiga') seguem aceitos!
        for (const idValido of ['label-abc-123', 'etiqueta-antiga', 'etiqueta_2026_01']) {
            const supa = clienteFalso()
            const buscar = ((input: any) => {
                const url = String(input)
                if (url.endsWith('/api/v2/me')) return Promise.resolve(new Response(JSON.stringify(CONTA_ME_FELIZ), { status: 200 }))
                if (url.endsWith('/api/v2/me/cart')) return Promise.resolve(new Response(JSON.stringify({ id: idValido, protocol: 'p', price: 18.9 }), { status: 201 }))
                if (url.endsWith('/api/v2/me/shipment/checkout')) return Promise.resolve(new Response(JSON.stringify({ purchase: { id: 'pur-1', status: 'paid' } }), { status: 200 }))
                if (url.endsWith('/api/v2/me/shipment/generate')) return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }))
                if (url.endsWith('/api/v2/me/shipment/print')) return Promise.resolve(new Response(JSON.stringify({ url: 'https://imprimir.teste/ok' }), { status: 200 }))
                if (url.endsWith('/api/v2/me/shipment/tracking')) return Promise.resolve(new Response(JSON.stringify({ [idValido]: { tracking: 'ME123', status: 'generated' } }), { status: 200 }))
                return Promise.resolve(new Response('{}', { status: 404 }))
            }) as typeof fetch
            const res = await comAdminFalso(() => handler(requisicao(), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 200, `id válido ${idValido} deve continuar sendo aceito`)
            assertEquals((await res.json()).label_id, idValido)
        }
    })
})

Deno.test('T22-03 borda: Content-Length mentindo para menos não burla limite streaming de 64 KiB', async () => {
    const bloco33k = new Uint8Array(33 * 1024).fill(100)
    const origem = streamEmChunks([bloco33k, bloco33k, bloco33k])
    const fetchAnterior = globalThis.fetch
    let chamadasDeRede = 0
    globalThis.fetch = ((..._args: unknown[]) => {
        chamadasDeRede++
        return Promise.reject(new Error('sem rede'))
    }) as any
    try {
        const res = await handler(new Request('https://x/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': '16' },
            body: origem.stream,
        }))
        assertEquals(res.status, 413)
        assertEquals(res.headers.get('Access-Control-Allow-Origin'), '*')
        assertEquals(chamadasDeRede, 0)
        assertEquals(origem.lidos(), 2)
    } finally {
        globalThis.fetch = fetchAnterior
    }
})

Deno.test('T22-04/T22-06 bordas: buscarComTempo com tempoMs <= 0 aborta sem chamar fetch e ehLabelIdSeguro valida limites exatos', async () => {
    let chamou = 0
    const buscar = (() => {
        chamou++
        return Promise.resolve(new Response('{}', { status: 200 }))
    }) as typeof fetch
    for (const tempo of [0, -1, Number.NaN]) {
        let erro: any
        try {
            await buscarComTempo(buscar, 'https://me.local', {}, tempo)
        } catch (e) {
            erro = e
        }
        assertEquals(erro?.name, 'AbortError')
    }
    assertEquals(chamou, 0)

    assertEquals(ehLabelIdSeguro('a'), true)
    assertEquals(ehLabelIdSeguro('a'.repeat(128)), true)
    assertEquals(ehLabelIdSeguro('a'.repeat(129)), false)
    assertEquals(ehLabelIdSeguro('label-abc-123'), true)
    assertEquals(ehLabelIdSeguro('etiqueta-antiga'), true)
    assertEquals(ehLabelIdSeguro(''), false)
    assertEquals(ehLabelIdSeguro('../cart'), false)
    assertEquals(ehLabelIdSeguro('abc%2fdef'), false)
    assertEquals(ehLabelIdSeguro('id com espaco'), false)
    assertEquals(ehLabelIdSeguro(null), false)
    assertEquals(ehLabelIdSeguro(123), false)
})
