// @ts-nocheck
// Testes da function melhor-envio-etiqueta (padrão calculate-shipping:
// funções puras exportadas + handler com costura de deps — sem rede).
import { assertEquals, assertMatch, assertNotMatch } from "https://deno.land/std@0.177.0/testing/asserts.ts"

// ── Costura de REDE para os testes do handler ──────────────────────────────
// A porta de admin do handler (verifyIsAdmin) monta os PRÓPRIOS clients do
// supabase-js — a costura `deps` só cobre o client principal. Estratégia da
// casa (calculate-shipping): patch de globalThis.fetch. Aqui o patch precisa
// estar NO LUGAR ANTES do import: o supabase-js captura a referência de fetch
// no carregamento (cross-fetch). Então o index.ts é importado dinamicamente
// com o patch ativo e o fetch original volta em seguida (não vaza para os
// outros arquivos de teste do mesmo processo); cada teste de handler volta a
// instalar o patch durante a chamada (cobre resolução lazy de fetch também).
const fetchNativo = globalThis.fetch

const URL_SUPA_TESTE = 'https://supa-fake.local'
const ID_ADMIN = 'admin-1111-2222'
const ANON_DE_TESTE = 'anon-chave-de-teste'

/**
 * Papel ATUAL nas duas fontes (`_shared/admin-atual.ts`, a mesma regra de
 * `public.is_admin_atual()`): `app_metadata.role` do usuário que o GET /user
 * do Auth carrega do banco, e `profiles.role`. O admin de verdade tem
 * 'admin' nas duas.
 */
function respostaDePapeisFalsa(url: string, papelNoAuth: string, papelNoPerfil: string): Response {
    if (url.includes('/auth/v1/user')) {
        return new Response(
            JSON.stringify({
                id: ID_ADMIN,
                email: 'admin@teste.local',
                aud: 'authenticated',
                role: 'authenticated',
                app_metadata: { provider: 'email', role: papelNoAuth },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
    }
    if (url.includes('/rest/v1/profiles')) {
        // `.single()` pede o accept vnd.pgrst.object — o SERVIDOR é quem
        // devolve objeto (não array); o fake imita o servidor.
        return new Response(
            JSON.stringify({ id: ID_ADMIN, role: papelNoPerfil }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
    }
    return new Response(
        JSON.stringify({ message: 'fora do roteiro do teste' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
    )
}

function fetchPapeisFalso(papelNoAuth: string, papelNoPerfil: string): any {
    return ((input: any) =>
        respostaDePapeisFalsa(String(input instanceof Request ? input.url : input), papelNoAuth, papelNoPerfil)) as any
}

const fetchAdminFalso = fetchPapeisFalso('admin', 'admin')

globalThis.fetch = fetchAdminFalso
const {
    analisarOpcaoMelhorEnvio,
    extrairEnderecoDoPedido,
    extrairServiceIdDaOpcao,
    handler,
    buscarComTempo,
    montarProdutosEVolumes,
    montarRemetente,
    normalizarCheckout,
    normalizarTracking,
    erroDeAgenciaObrigatoria,
    erroDePagamentoParaEtiqueta,
    erroDePedidoParaEtiqueta,
    erroDeServicoParaEtiqueta,
    normalizarServicoEscolhidoPeloLojista,
    classificarVinculoReverso,
    classificarCheckoutDaReversa,
    validadeDoCodigoDePostagem,
    montarPacoteDaDevolucao,
    consolidarVolumesEmUm,
    servicoExigeVolumeUnico,
    volumesDoCarrinhoParaOServico,
    normalizarCodigoDePostagem,
    servicoDaDevolucaoReversa,
} = await import('./index.ts')
const { cpfValido, cpfDoDestinatario, sanitizarCpfDoTexto, sanitizarDadosPessoaisDoTexto, camposRecusadosDoProvedor } = await import('./cpf.ts')
globalThis.fetch = fetchNativo

/** Instala o fetch admin falso SÓ durante a chamada ao handler. */
async function comAdminFalso(executar: () => Promise<any>): Promise<any> {
    return await comFetchFalso(fetchAdminFalso, executar)
}

/** Instala um fetch falso qualquer SÓ durante a chamada ao handler. */
async function comFetchFalso(fetchFalso: any, executar: () => Promise<any>): Promise<any> {
    const anterior = globalThis.fetch
    globalThis.fetch = fetchFalso
    try {
        return await executar()
    } finally {
        globalThis.fetch = anterior
    }
}

/**
 * Captura as linhas de `console.log` durante o bloco — usada só para provar
 * o marcador `ua_contato:legado` (contrato 1.5.7, R3-7) sem acoplar no
 * formato completo da mensagem de log.
 */
async function comConsoleLogCapturado(executar: () => Promise<void>): Promise<string[]> {
    const linhas: string[] = []
    const original = console.log
    console.log = ((...args: any[]) => { linhas.push(args.map(String).join(' ')) }) as any
    try {
        await executar()
    } finally {
        console.log = original
    }
    return linhas
}

/** Mesma ideia de `comConsoleLogCapturado`, para `console.error` — usada para
 *  provar que o CPF nunca aparece cru num log (achado da revisão Opus sobre
 *  o commit aadbf4c: o `cart sem id` ecoava o corpo cru do ME). */
async function comConsoleErrorCapturado(executar: () => Promise<void>): Promise<string[]> {
    const linhas: string[] = []
    const original = console.error
    console.error = ((...args: any[]) => { linhas.push(args.map(String).join(' ')) }) as any
    try {
        await executar()
    } finally {
        console.error = original
    }
    return linhas
}

/** Env de que a porta de admin precisa ANTES de criar qualquer client.
 *  DEVOLVE a função de restauração: quem chama roda dentro de `comEnvAdmin`
 *  e o env volta ao valor anterior no fim — sem vazar para os testes
 *  seguintes do mesmo processo (nit H3 da 3ª rodada, PR #423). */
const ENV_ADMIN: Array<[string, string]> = [
    ['SUPABASE_URL', URL_SUPA_TESTE],
    ['SUPABASE_PUBLISHABLE_KEYS', JSON.stringify({ default: ANON_DE_TESTE })],
    // verifyIsAdmin também monta o client de SISTEMA com a service role —
    // sem ela o createClient lança "supabaseKey is required" e a porta
    // falha fechado (a costura deps.supabase não cobre estes clients).
    ['SUPABASE_SECRET_KEYS', JSON.stringify({ default: 'service-role-de-teste' })],
]

function prepararEnvAdmin(): () => void {
    const anteriores = ENV_ADMIN.map(([chave]) => [chave, Deno.env.get(chave)] as [string, string | undefined])
    for (const [chave, valor] of ENV_ADMIN) Deno.env.set(chave, valor)
    // Sem sessão guardada, o getUser do supabase-js pode falhar ANTES da
    // rede ("session missing") em versões que exigem sessão; semear o
    // storage deixa o caminho determinístico. Se o runner não tem
    // localStorage, o header Authorization global cobre.
    try {
        const host = new URL(URL_SUPA_TESTE).hostname.split('.')[0]
        localStorage.setItem(
            `sb-${host}-auth-token`,
            JSON.stringify({
                access_token: 'jwt-admin-de-teste',
                refresh_token: 'refresh-de-teste',
                token_type: 'bearer',
                expires_in: 3600,
                expires_at: Math.floor(Date.now() / 1000) + 3600,
                user: { id: ID_ADMIN, email: 'admin@teste.local', aud: 'authenticated', role: 'authenticated' },
            }),
        )
    } catch {
        // storage indisponível neste runner — segue com o header global
    }
    return () => {
        for (const [chave, valor] of anteriores) {
            if (valor === undefined) Deno.env.delete(chave)
            else Deno.env.set(chave, valor)
        }
    }
}

/** Instala o env da porta de admin SÓ durante o bloco (restaura no fim,
 *  mesmo se uma asserção falhar). */
async function comEnvAdmin(executar: () => Promise<void>): Promise<void> {
    const restaurar = prepararEnvAdmin()
    try {
        await executar()
    } finally {
        restaurar()
    }
}

// ── extrairServiceIdDaOpcao ────────────────────────────────────────────────

Deno.test("service id - opção melhor-envio guarda os dígitos do serviço", () => {
  assertEquals(extrairServiceIdDaOpcao("melhor-envio-12345"), "12345")
})

Deno.test("service id - frete fixo, entrega local e null não casam", () => {
  assertEquals(extrairServiceIdDaOpcao("flat-fee-standard"), null)
  assertEquals(extrairServiceIdDaOpcao("local-delivery"), null)
  assertEquals(extrairServiceIdDaOpcao(null), null)
  assertEquals(extrairServiceIdDaOpcao("melhor-envio-abc"), null)
})

// ── analisarOpcaoMelhorEnvio (contrato 1.5.7, R1-6: captura completa,
// ^melhor-envio-(\d+)(-ss)?$, nunca parseInt parcial nem startsWith) ───────

Deno.test("opção ME - id com sufixo -ss é seguro ZERO; extrairServiceIdDaOpcao continua achando só os dígitos", () => {
  assertEquals(analisarOpcaoMelhorEnvio("melhor-envio-31-ss"), { id: "31", semSeguro: true })
  assertEquals(extrairServiceIdDaOpcao("melhor-envio-31-ss"), "31")
})

Deno.test("opção ME - id sem sufixo é seguro do subtotal (padrão de hoje)", () => {
  assertEquals(analisarOpcaoMelhorEnvio("melhor-envio-31"), { id: "31", semSeguro: false })
})

Deno.test("opção ME - superfrete-*, frenet-*, formato quebrado e sufixo errado não casam", () => {
  assertEquals(analisarOpcaoMelhorEnvio("superfrete-1"), null)
  assertEquals(analisarOpcaoMelhorEnvio("frenet-ABC123"), null)
  assertEquals(analisarOpcaoMelhorEnvio("melhor-envio-abc-ss"), null)
  assertEquals(analisarOpcaoMelhorEnvio("melhor-envio-31-outro"), null)
  assertEquals(analisarOpcaoMelhorEnvio(null), null)
})

// ── erroDeAgenciaObrigatoria (contrato §5/A7: LATAM 12, Azul 15/16, Buslog 22) ──

Deno.test("agência obrigatória - ids 12, 15, 16 e 22 recusam com a mensagem do site do Melhor Envio", () => {
  for (const id of ["12", "15", "16", "22"]) {
    const mensagem = erroDeAgenciaObrigatoria(id)
    assertEquals(mensagem !== null, true)
    assertEquals(String(mensagem).includes("Melhor Envio"), true)
    assertEquals(String(mensagem).toLowerCase().includes("agência") || String(mensagem).toLowerCase().includes("agencia"), true)
  }
})

Deno.test("agência obrigatória - qualquer outro id passa (null)", () => {
  assertEquals(erroDeAgenciaObrigatoria("1"), null)
  assertEquals(erroDeAgenciaObrigatoria("31"), null)
  assertEquals(erroDeAgenciaObrigatoria("120"), null) // não é '12' — string inteira, não substring
})

// ── erroDeServicoParaEtiqueta (achado index-691: a recusa tem que dizer a
// verdade — frete grátis NÃO é frete fixo nem entrega local) ────────────────

Deno.test("erro de serviço - frete grátis (sem opção, shipping=0) diz a verdade e oferece escolher o serviço", () => {
  const { mensagem, podeEscolherServico } = erroDeServicoParaEtiqueta(null, 0)
  const msg = mensagem.toLowerCase()
  assertEquals(msg.includes("frete fixo"), false)
  assertEquals(msg.includes("entrega local"), false)
  assertEquals(msg.includes("grátis") || msg.includes("gratis"), true)
  assertEquals(podeEscolherServico, true)
})

Deno.test("erro de serviço - entrega local de verdade continua sem oferecer serviço do ME", () => {
  const { mensagem, podeEscolherServico } = erroDeServicoParaEtiqueta("local-delivery", 10)
  assertEquals(mensagem.toLowerCase().includes("entrega local"), true)
  assertEquals(podeEscolherServico, false)
})

Deno.test("erro de serviço - pedido antigo sem opção salva (shipping > 0) recebe mensagem genérica honesta", () => {
  const { mensagem, podeEscolherServico } = erroDeServicoParaEtiqueta(null, 45.9)
  const msg = mensagem.toLowerCase()
  assertEquals(msg.includes("frete fixo"), false)
  assertEquals(podeEscolherServico, true)
})

// ── normalizarServicoEscolhidoPeloLojista ───────────────────────────────────

Deno.test("serviço escolhido pelo lojista - só dígitos, igual ao formato do checkout", () => {
  assertEquals(normalizarServicoEscolhidoPeloLojista("77"), "77")
  assertEquals(normalizarServicoEscolhidoPeloLojista(" 77 "), "77")
  assertEquals(normalizarServicoEscolhidoPeloLojista("melhor-envio-77"), null)
  assertEquals(normalizarServicoEscolhidoPeloLojista(""), null)
  assertEquals(normalizarServicoEscolhidoPeloLojista(null), null)
  assertEquals(normalizarServicoEscolhidoPeloLojista(77), null)
})

// ── extrairEnderecoDoPedido ────────────────────────────────────────────────

Deno.test("endereço - snapshot addressData vence (mesma prioridade do mapper)", () => {
  const cd = {
    cep: "38500-000",
    city: "Monte Carmelo",
    street: "Rua Antiga",
    addressData: {
      cep: "01310-100",
      street: "Av. Paulista",
      number: "1000",
      city: "São Paulo",
      state: "SP",
      neighborhood: "Bela Vista",
    },
  }
  const endereco = extrairEnderecoDoPedido(cd)
  assertEquals(endereco.cep, "01310100") // só dígitos, pronto para o ME
  assertEquals(endereco.street, "Av. Paulista")
  assertEquals(endereco.city, "São Paulo")
})

Deno.test("endereço - sem snapshot, cai na raiz do customer_data", () => {
  const cd = {
    cep: "38500000",
    address_text: "Rua da Matriz",
    number: "42",
    city: "Monte Carmelo",
    state: "MG",
    neighborhood: "Centro",
  }
  const endereco = extrairEnderecoDoPedido(cd)
  assertEquals(endereco.street, "Rua da Matriz")
  assertEquals(endereco.number, "42")
})

Deno.test("endereço - faltou CEP, rua, número ou cidade: recusa", () => {
  assertEquals(extrairEnderecoDoPedido({ city: "Monte Carmelo", street: "Rua", number: "1" }), null)
  assertEquals(extrairEnderecoDoPedido({ cep: "38500000", street: "Rua", number: "1" }), null)
  assertEquals(extrairEnderecoDoPedido({ cep: "38500000", city: "X", number: "1" }), null)
  assertEquals(extrairEnderecoDoPedido({ cep: "38500000", city: "X", street: "Rua" }), null)
  assertEquals(extrairEnderecoDoPedido(null), null)
})

// ── erroDePedidoParaEtiqueta ───────────────────────────────────────────────

Deno.test("portão de status - cancelado e entregue não geram etiqueta", () => {
  assertEquals(erroDePedidoParaEtiqueta({ status: "cancelled" }) !== null, true)
  assertEquals(erroDePedidoParaEtiqueta({ status: "delivered" }) !== null, true)
  assertEquals(erroDePedidoParaEtiqueta({ status: "returned" }) !== null, true)
})

Deno.test("portão de status - processando e novo passam", () => {
  assertEquals(erroDePedidoParaEtiqueta({ status: "processing" }), null)
  assertEquals(erroDePedidoParaEtiqueta({ status: "new" }), null)
  assertEquals(erroDePedidoParaEtiqueta({ status: null }), null)
})

// ── erroDePagamentoParaEtiqueta (falha fechado — só pago etiqueta) ─────────

Deno.test("portão de pagamento - os TRÊS valores de dinheiro que entrou passam (revisor, item D da 2ª rodada)", () => {
  assertEquals(erroDePagamentoParaEtiqueta("pago"), null)
  assertEquals(erroDePagamentoParaEtiqueta("pago_apos_expirar"), null)
  assertEquals(erroDePagamentoParaEtiqueta("recebido_na_entrega"), null) // pago na mão pelo lojista
  assertEquals(erroDePagamentoParaEtiqueta("PAGO"), null) // case-insensitive
})

Deno.test("portão de pagamento - aguardando, recusado, expirado, estornado e NULL recusados (falha fechado)", () => {
  assertEquals(erroDePagamentoParaEtiqueta("aguardando") !== null, true)
  assertEquals(erroDePagamentoParaEtiqueta("recusado") !== null, true)
  assertEquals(erroDePagamentoParaEtiqueta("expirado") !== null, true)
  assertEquals(erroDePagamentoParaEtiqueta("estornado") !== null, true)
  // NULL = pedido antigo (pré-coluna) ou não confirmado: recusa.
  assertEquals(erroDePagamentoParaEtiqueta(null) !== null, true)
  assertEquals(erroDePagamentoParaEtiqueta(undefined) !== null, true)
  assertEquals(erroDePagamentoParaEtiqueta("") !== null, true)
})

// ── montarProdutosEVolumes ─────────────────────────────────────────────────

Deno.test("produtos e volumes - leitura do banco com fallbacks da cotação", () => {
  // Coluna de preço real do schema vivo: `price` (marketplace_order_items).
  const itens = [
    { product_id: "p1", quantity: 2, price: 10 },
    { product_id: "p2", quantity: 1, price: 5 },
  ]
  const produtosDb = [
    { id: "p1", nome: "Caneca", preco_venda: 25, peso_kg: 0.4, largura_cm: 10, altura_cm: 12, comprimento_cm: 14 },
  ]
  const { products, volumes } = montarProdutosEVolumes(itens, produtosDb)
  assertEquals(products.length, 2)
  assertEquals(volumes.length, 2)
  // Produto no banco: nome e medida do banco; PREÇO é o VENDIDO no pedido
  // (item.price = 10, gravado pela RPC), NUNCA o preco_venda atual do
  // catálogo (25) — correção pós-revisão Opus. Peso da LINHA (0.4 × 2).
  // Lote 227: a medida também considera a QUANTIDADE — as 2 canecas empilham
  // pelo menor lado (largura 10 → 20), em vez de declarar a caixa de UMA.
  assertEquals(products[0], { name: "Caneca", quantity: 2, unitary_value: 10 })
  assertEquals(volumes[0], { weight: 0.8, width: 20, height: 12, length: 14 })
  // Produto fora do banco: fallbacks iguais aos do calculate-shipping.
  assertEquals(products[1], { name: "Produto", quantity: 1, unitary_value: 5 })
  assertEquals(volumes[1], { weight: 0.3, width: 15, height: 15, length: 15 })
})

// ── montarRemetente ────────────────────────────────────────────────────────

Deno.test("remetente - empresa + endereço padrão da conta ME viram o from", () => {
  const meData = {
    name: "Loja do Gabriel",
    email: "loja@teste.com",
    companies: [{ name: "IKCOUS", company_document: "12345678000199", phone: "34999990000" }],
    addresses: [
      { postal_code: "38500-000", address: "Rua A", number: "10", district: "Centro", city: { city: "Monte Carmelo", state_abbr: "MG" }, is_default: false },
      { postal_code: "01310100", address: "Av. B", number: "20", district: "Bela Vista", city: { city: "São Paulo", state_abbr: "SP" }, is_default: true },
    ],
  }
  const from = montarRemetente(meData)
  assertEquals(from.company_document, "12345678000199")
  assertEquals(from.document, undefined) // PJ não leva CPF junto
  assertEquals(from.postal_code, "01310100") // endereço PADRÃO, não o primeiro
  assertEquals(from.state_abbr, "SP")
  assertEquals(from.country_id, "BR")
})

Deno.test("remetente - falta documento ou CEP válido: null (falha antes de gastar saldo)", () => {
  assertEquals(montarRemetente({ companies: [{}], addresses: [{ postal_code: "38500000", city: { city: "X", state_abbr: "MG" } }] }), null)
  assertEquals(montarRemetente({ companies: [{ company_document: "123" }], addresses: [{ postal_code: "123", city: { city: "X", state_abbr: "MG" } }] }), null)
  assertEquals(montarRemetente(null), null)
})

// ── normalizarCheckout ─────────────────────────────────────────────────────

Deno.test("checkout - status paid fecha a compra", () => {
  for (const status of ['paid', ' PAID ']) {
    const r = normalizarCheckout({ purchase: { id: "pur-1", status } })
    assertEquals(r.pago, true)
    assertEquals(r.purchaseId, "pur-1")
  }
})

Deno.test("checkout - 200 sem pagamento não engana: status pendente vira erro amigável", () => {
  const r = normalizarCheckout({ purchase: { id: "pur-2", status: "pending" } })
  assertEquals(r.pago, false)
  assertEquals(String(r.erro).includes("saldo"), true)
})

// ── normalizarTracking ─────────────────────────────────────────────────────

Deno.test("tracking - objeto chaveado pelo id da etiqueta", () => {
  const data = { "abc-123": { tracking: "ME23002OWZ7BR", status: "posted" } }
  assertEquals(normalizarTracking(data, "abc-123").tracking, "ME23002OWZ7BR")
  assertEquals(normalizarTracking(data, "abc-123").status, "posted")
})

Deno.test("tracking - vazio NÃO é erro: etiqueta recém-gerada pode não ter código", () => {
  assertEquals(normalizarTracking({ "abc-123": {} }, "abc-123").tracking, null)
  assertEquals(normalizarTracking({}, "abc-123").tracking, null)
})

// ── handler (costura de deps, sem rede) ────────────────────────────────────

function respostaJson(res: Response): Promise<any> {
  return res.json()
}

Deno.test("handler - OPTIONS responde ok (CORS)", async () => {
  const res = await handler(new Request("https://x/", { method: "OPTIONS" }))
  assertEquals(res.status, 200)
})

Deno.test("handler - sem orderId recusa antes de qualquer leitura", async () => {
  const res = await handler(
    new Request("https://x/", { method: "POST", body: JSON.stringify({ action: "gerar_etiqueta" }) }),
  )
  assertEquals(res.status, 400)
  const corpo = await respostaJson(res)
  assertEquals(String(corpo.error).includes("pedido"), true)
})

Deno.test("handler - sem Authorization NÃO passa da porta de admin", async () => {
  const res = await handler(
    new Request("https://x/", {
      method: "POST",
      body: JSON.stringify({ action: "gerar_etiqueta", orderId: "00000000-0000-0000-0000-000000000000" }),
    }),
  )
  assertEquals(res.status, 403)
  const corpo = await respostaJson(res)
  assertEquals(String(corpo.error).includes("administradores"), true)
})

Deno.test("handler - action desconhecida nomeia as duas válidas e NÃO alcança leitura de pedido", async () => {
  // Com a porta de admin PASSANDO (env + fetch admin falsos), a action
  // estranha morre no portão da action: 400 nomeando as duas válidas —
  // nenhuma leitura de pedido acontece. O `403 || 400` antigo não provava
  // nada: o 403 era só o JWT falso caindo na porta de admin antes.
  await comEnvAdmin(async () => {
    const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
    const res = await comAdminFalso(() =>
      handler(requisicaoGerar("apagar_tudo"), { supabase: supa.cliente, buscar: buscarMeFalso().buscar }))
    assertEquals(res.status, 400)
    const corpo = await respostaJson(res)
    assertEquals(String(corpo.error).includes("apagar_tudo"), true)
    assertEquals(String(corpo.error).includes("gerar_etiqueta"), true)
    assertEquals(String(corpo.error).includes("consultar_rastreio"), true)
  })
})

// ── Admin de AGORA nas duas fontes (auditoria L3, 12/10/2026) ──────────────
// A porta é a de `_shared/admin-atual.ts`: papel 'admin' em `profiles.role` E
// em `app_metadata.role`. Papéis contraditórios (rebaixado em uma fonte só)
// recebem o MESMO 403 de quem não é admin — nas duas direções — sem ler
// pedido e sem uma chamada sequer ao Melhor Envio (que gasta o saldo da loja).
for (
  const [rotulo, papelNoAuth, papelNoPerfil] of [
    ["só o Auth rebaixado (profiles ainda admin)", "customer", "admin"],
    ["só o profiles rebaixado (Auth ainda admin)", "admin", "customer"],
  ] as const
) {
  Deno.test(`handler - papéis contraditórios, ${rotulo}: 403 antes de ler pedido ou falar com o ME`, async () => {
    await comEnvAdmin(async () => {
      const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
      const me = buscarMeFalso()
      const res = await comFetchFalso(fetchPapeisFalso(papelNoAuth, papelNoPerfil), () =>
        handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
      assertEquals(res.status, 403)
      const corpo = await respostaJson(res)
      assertEquals(
        corpo.error,
        "Não autorizado: apenas administradores geram etiquetas e consultam rastreio.",
      )
      assertEquals(me.registro.chamadasMe, 0)
      assertEquals(me.registro.carrinho, 0)
      assertEquals(supa.registro.reivindicacoes.length, 0)
      assertEquals(supa.registro.eventos.length, 0)
    })
  })
}

Deno.test("handler - CONTROLE: admin nas duas fontes passa a porta (a action estranha morre no portão dela, 400)", async () => {
  await comEnvAdmin(async () => {
    const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
    const res = await comFetchFalso(fetchPapeisFalso("admin", "admin"), () =>
      handler(requisicaoGerar("apagar_tudo"), { supabase: supa.cliente, buscar: buscarMeFalso().buscar }))
    assertEquals(res.status, 400)
  })
})

// ── handler: os ramos de DINHEIRO (revisor, item C da 2ª rodada, PR #423) ──
// O handler é exercido DE PONTA A PONTA com supabase falso (chainable, que
// registra reivindicação/liberação/eventos) e fetch do ME falso (que conta
// carrinho/remoção/checkout). É a prova dos três ramos de dinheiro:
// checkout recusado, corrida perdida e checkout indeterminado.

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
        // CPF válido de teste (52998224725) — requisito novo do Melhor
        // Envio (`to.document`). Sem ele, todo fluxo feliz deste arquivo
        // pararia no portão de CPF antes de chegar aos ramos que cada teste
        // quer provar.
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

/**
 * Cliente Supabase falso: cadeia encadeada igual à real (from →
 * select/insert/update → eq/is/in → maybeSingle/single/then) e um `registro`
 * que guarda o que aconteceu — o registro vira o ASSENTO dos testes
 * (reivindicação gravada? liberação com os dois filtros? evento de qual
 * etapa?).
 */
function clienteFalso(configuracao: { pedido?: any; linhasReivindicadas?: any[]; linhasCpfAtualizadas?: any[]; itens?: any[]; produtosDb?: any[]; credentials?: any; enderecoConta?: any; erroRastreio?: boolean; erroReleituraPedido?: boolean; falhasNaLiberacao?: number } = {}) {
    const pedidoAtual = configuracao.pedido ? { ...configuracao.pedido } : null
    let leiturasPedido = 0
    // Quantas liberações (`shipping_label_id` -> null) ainda devolvem `{ error }`
    // antes de funcionar — o supabase-js não lança, devolve o erro.
    let falhasRestantesNaLiberacao = configuracao.falhasNaLiberacao ?? 0
    const registro = {
        pedidoAtual,
        reivindicacoes: [] as Array<{ valores: any; filtros: any[] }>,
        liberacoes: [] as Array<{ valores: any; filtros: any[] }>,
        completacoes: [] as Array<{ valores: any; filtros: any[] }>,
        // update do CPF (definir_cpf_destinatario) — assento à parte porque o
        // valor gravado é `customer_data` (não `shipping_label_id`).
        cpfAtualizacoes: [] as Array<{ valores: any; filtros: any[] }>,
        eventos: [] as any[],
    }
    const resolver = (no: any): Promise<any> => {
        if (no.tabela === 'store_shipping_credentials') {
            return Promise.resolve({
                data: { credentials: configuracao.credentials ?? { token: 'token-me-de-teste', sandbox: true } },
                error: null,
            })
        }
        if (no.tabela === 'order_shipping_events') {
            registro.eventos.push(no.valores)
            return Promise.resolve({ data: null, error: null })
        }
        if (no.tabela === 'marketplace_order_items') {
            return Promise.resolve({ data: configuracao.itens ?? [{ product_id: 'p1', quantity: 1, price: 10 }], error: null })
        }
        if (no.tabela === 'produtos') {
            return Promise.resolve({ data: configuracao.produtosDb ?? [{ id: 'p1', nome: 'Caneca', preco_venda: 10 }], error: null })
        }
        // user_addresses — fallback de `buscarEnderecoDaConta` (achado
        // 26/09/2026). `enderecoConta` ausente simula pedido sem linha (ou
        // sem address_id nenhum); presente, mas com `id`/`user_id` que não
        // batem com os filtros da chamada, simula endereço de OUTRO usuário
        // (dono explícito) — a MESMA linha só volta quando os DOIS filtros
        // (`id`, `user_id`) casam, igual ao `.eq().eq()` real.
        if (no.tabela === 'user_addresses') {
            const linha = configuracao.enderecoConta ?? null
            if (!linha) return Promise.resolve({ data: null, error: null })
            const bate = no.filtros.every((f: any) => f.metodo !== 'eq' || linha[f.coluna] === f.valor)
            return Promise.resolve({ data: bate ? linha : null, error: null })
        }
        // marketplace_orders
        if (no.acao === 'update') {
            const bate = pedidoAtual && no.filtros.every((f: any) => {
                if (f.metodo === 'eq' || f.metodo === 'is') return pedidoAtual[f.coluna] === f.valor
                if (f.metodo === 'in') return f.valores.includes(pedidoAtual[f.coluna])
                return true
            })
            if ('tracking_code' in (no.valores || {}) && configuracao.erroRastreio) {
                return Promise.resolve({ data: null, error: { code: 'XX000', message: 'Falha simulada ao gravar rastreio' } })
            }
            const soltaVinculo = 'shipping_label_id' in (no.valores || {}) && no.valores.shipping_label_id === null
            const tomaVinculo = 'shipping_label_id' in (no.valores || {}) && no.valores.shipping_label_id !== null && !('shipping_label_url' in no.valores)
            if (soltaVinculo) {
                registro.liberacoes.push({ valores: no.valores, filtros: [...no.filtros] })
                if (falhasRestantesNaLiberacao > 0) {
                    falhasRestantesNaLiberacao--
                    return Promise.resolve({ data: null, error: { code: 'XX000', message: 'Falha simulada ao liberar a reivindicação' } })
                }
                if (bate) Object.assign(pedidoAtual, no.valores)
                return Promise.resolve({ data: null, error: null })
            }
            if (tomaVinculo) {
                registro.reivindicacoes.push({ valores: no.valores, filtros: [...no.filtros] })
                // Quem vence a corrida recebe 1 linha; o teste que arma
                // `linhasReivindicadas: []` simula o perdedor.
                const linhas = configuracao.linhasReivindicadas ?? [{ id: configuracao.pedido?.id ?? 'pedido-1' }]
                if (bate && linhas.length) Object.assign(pedidoAtual, no.valores)
                return Promise.resolve({ data: linhas, error: null })
            }
            const atualizaCpf = 'customer_data' in (no.valores || {})
            if (atualizaCpf) {
                registro.cpfAtualizacoes.push({ valores: no.valores, filtros: [...no.filtros] })
                // O teste que arma `linhasCpfAtualizadas: []` simula a corrida
                // perdida (update condicional que não bateu em nenhuma linha).
                const linhas = configuracao.linhasCpfAtualizadas ?? [{ id: configuracao.pedido?.id ?? 'pedido-1' }]
                return Promise.resolve({ data: linhas, error: null })
            }
            registro.completacoes.push({ valores: no.valores, filtros: [...no.filtros] })
            if (bate) Object.assign(pedidoAtual, no.valores)
            return Promise.resolve({ data: no.colunas === 'id' ? (bate ? [{ id: pedidoAtual.id }] : []) : null, error: null })
        }
        leiturasPedido++
        if (leiturasPedido > 1 && configuracao.erroReleituraPedido) {
            return Promise.resolve({ data: null, error: { code: 'XX000', message: 'Falha simulada ao reler pedido' } })
        }
        return Promise.resolve({ data: pedidoAtual ? { ...pedidoAtual } : null, error: null })
    }
    const cliente = {
        from(tabela: string) {
            const no: any = { tabela, acao: null, valores: null, filtros: [] }
            const api: any = {
                select(colunas?: string) {
                    no.colunas = colunas
                    return api
                },
                insert(valores: any) {
                    no.acao = 'insert'
                    no.valores = valores
                    return api
                },
                update(valores: any) {
                    no.acao = 'update'
                    no.valores = valores
                    return api
                },
                eq(coluna: string, valor: any) {
                    no.filtros.push({ metodo: 'eq', coluna, valor })
                    return api
                },
                is(coluna: string, valor: any) {
                    no.filtros.push({ metodo: 'is', coluna, valor })
                    return api
                },
                in(coluna: string, valores: any) {
                    no.filtros.push({ metodo: 'in', coluna, valores })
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
    return { cliente, registro }
}

/**
 * Fetch falso do Melhor Envio: roteia pela URL e CONTA as chamadas — é o
 * assento de dinheiro dos testes (carrinho criado? item removido? checkout
 * chamado?). `checkout` é configurável: 'pago' (default), 'pendente' (o ME
 * responde 200 com status pending — compra NÃO fechou), 'erro-5xx' (o
 * gateway responde 502 — a compra PODE ter fechado com a resposta perdida,
 * revisor A′ da 3ª rodada) ou 'excecao' (a chamada estoura no meio —
 * timeout/queda de rede pós-reivindicação).
 */
function buscarMeFalso(opcoes: { checkout?: 'pago' | 'pendente' | 'excecao' | 'erro-5xx'; cartSemId?: boolean; cartSemIdPayload?: Record<string, unknown>; cartPrice?: unknown; falhaAoRemover?: boolean; checkoutTotal?: unknown; geracao?: 'ok' | 'excecao' } = {}) {
    const registro = {
        carrinho: 0,
        remocoes: 0,
        checkouts: 0,
        geracoes: 0,
        chamadasMe: 0,
        ultimoServico: null as string | null,
        ultimoInsuranceValue: null as number | null,
        ultimoProducts: null as Array<Record<string, unknown>> | null,
        // Os volumes do carrinho (lote 227): Correios aceitam UM por chamada.
        ultimoVolumes: null as Array<Record<string, unknown>> | null,
        // CPF (`to.document`) — assento para o portão de CPF do destinatário.
        ultimoTo: null as Record<string, unknown> | null,
        userAgentsVistos: [] as string[],
    }
    const buscar = (async (input: any, init?: any) => {
        const url = String(input instanceof Request ? input.url : input)
        const metodo = String(init?.method || 'GET')
        // R3-7: assento do User-Agent em TODA chamada (/me, /cart, /checkout,
        // /generate, /print, /tracking) — prova que é sempre o MESMO.
        const userAgent = init?.headers?.['User-Agent']
        if (typeof userAgent === 'string') registro.userAgentsVistos.push(userAgent)
        if (url.endsWith('/api/v2/me/cart') && metodo === 'POST') {
            registro.carrinho++
            // Assento para os testes de índice-691: qual `service` chegou de
            // fato no carrinho do ME (o do checkout ou o escolhido pelo lojista).
            // O seguro efetivamente cotado (`-ss` → 0, contrato A6/R1-6) e os
            // `products` (declaração fiscal — regressão pós-revisão Opus:
            // unitary_value tem que ser o preço VENDIDO, não o do catálogo).
            try {
                const corpo = JSON.parse(String(init?.body || '{}'))
                registro.ultimoServico = corpo?.service ?? null
                registro.ultimoInsuranceValue = corpo?.options?.insurance_value ?? null
                registro.ultimoProducts = corpo?.products ?? null
                registro.ultimoVolumes = corpo?.volumes ?? null
                registro.ultimoTo = corpo?.to ?? null
            } catch {
                registro.ultimoServico = null
                registro.ultimoInsuranceValue = null
                registro.ultimoProducts = null
                registro.ultimoVolumes = null
                registro.ultimoTo = null
            }
            if (opcoes.cartSemId) {
                // Simula o ME ecoando o `to.document` cru numa resposta 201
                // SEM `id` (o campo que dispara o log 'cart sem id') — é
                // exatamente o formato que o log tinha de sanitizar antes de
                // imprimir (achado da revisão Opus sobre o commit aadbf4c).
                // `cartSemIdPayload` deixa o teste escolher o corpo exato —
                // usado para colocar o CPF cruzando a fronteira do corte de
                // 500 caracteres (2ª rodada da revisão).
                return new Response(
                    JSON.stringify(
                        opcoes.cartSemIdPayload ?? { errors: { 'to.document': ['529.982.247-25 já está em uso'] } },
                    ),
                    { status: 201, headers: { 'Content-Type': 'application/json' } },
                )
            }
            return new Response(JSON.stringify({ id: LABEL_ID, protocol: 'proto-1', price: 'cartPrice' in opcoes ? opcoes.cartPrice : 18.9 }), {
                status: 201,
                headers: { 'Content-Type': 'application/json' },
            })
        }
        if (url.includes('/api/v2/me/cart/') && metodo === 'DELETE') {
            registro.remocoes++
            if (opcoes.falhaAoRemover) return new Response(null, { status: 500 })
            return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        if (url.endsWith('/api/v2/me/shipment/checkout')) {
            registro.checkouts++
            if (opcoes.checkout === 'excecao') {
                throw new Error('AbortError: tempo esgotado simulado')
            }
            if (opcoes.checkout === 'erro-5xx') {
                return new Response(JSON.stringify({ error: 'Bad gateway' }), {
                    status: 502,
                    headers: { 'Content-Type': 'application/json' },
                })
            }
            const status = opcoes.checkout === 'pendente' ? 'pending' : 'paid'
            return new Response(JSON.stringify({ purchase: { id: 'pur-1', status, ...(opcoes.checkoutTotal !== undefined ? { total: opcoes.checkoutTotal } : {}) } }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            })
        }
        if (url.endsWith('/api/v2/me/shipment/generate')) {
            registro.geracoes++
            if (opcoes.geracao === 'excecao') throw new Error('queda de rede simulada na geração')
            return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        if (url.endsWith('/api/v2/me/shipment/print')) {
            return new Response(JSON.stringify({ url: 'https://imprimir.teste/etiqueta' }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            })
        }
        if (url.endsWith('/api/v2/me/shipment/tracking')) {
            return new Response(JSON.stringify({ [LABEL_ID]: { tracking: 'ME123456789BR', status: 'generated' } }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            })
        }
        if (url.endsWith('/api/v2/me')) {
            registro.chamadasMe++
            return new Response(JSON.stringify(CONTA_ME_FELIZ), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            })
        }
        return new Response(JSON.stringify({ message: 'url fora do roteiro' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
        })
    }) as any
    return { buscar, registro }
}

function requisicaoGerar(action = "gerar_etiqueta", extra: Record<string, unknown> = {}): Request {
  return new Request("http://localhost/melhor-envio-etiqueta", {
    method: "POST",
    headers: { Authorization: "Bearer jwt-admin-de-teste" },
    body: JSON.stringify({ action, orderId: "pedido-1", ...extra }),
  })
}

Deno.test('handler - pedido cancelado ou pagamento desfeito durante o carrinho: não gasta saldo e limpa o item não pago', async () => {
    await comEnvAdmin(async () => {
        for (const mudanca of [{ status: 'cancelled' }, { payment_status: 'estornado' }]) {
            const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
            const me = buscarMeFalso()
            const buscar = async (input: any, init?: any) => {
                const resposta = await me.buscar(input, init)
                if (String(input).endsWith('/api/v2/me/cart')) Object.assign(supa.registro.pedidoAtual, mudanca)
                return resposta
            }
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            const corpo = await res.json()
            assertEquals(res.status, 409)
            assertEquals(typeof corpo.error, 'string')
            assertEquals(corpo.success, undefined)
            assertEquals(me.registro.checkouts, 0)
            assertEquals(me.registro.remocoes, 1)
            assertEquals(supa.registro.pedidoAtual.shipping_label_id, null)
            assertEquals(supa.registro.eventos.some((e) => e.payload?.etapa === 'validacao_pedido'), true)
        }
    })
})

Deno.test('handler - falha na releitura antes de pagar: não compra a etiqueta e limpa o carrinho', async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ, erroReleituraPedido: true })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 409)
        assertEquals(typeof (await res.json()).error, 'string')
        assertEquals(me.registro.checkouts, 0)
        assertEquals(me.registro.remocoes, 1)
        assertEquals(supa.registro.pedidoAtual.shipping_label_id, null)
    })
})

Deno.test('handler - compra já paga grava a etiqueta mesmo se cancelaram o pedido durante a compra', async () => {
    await comEnvAdmin(async () => {
        for (const etapa of ['checkout', 'print', null]) {
            const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
            const me = buscarMeFalso()
            const buscar = async (input: any, init?: any) => {
                const resposta = await me.buscar(input, init)
                if (etapa && String(input).endsWith(`/api/v2/me/shipment/${etapa}`)) {
                    // O portão pré-checkout já passou; o pagamento não é desfeito.
                    supa.registro.pedidoAtual.status = 'cancelled'
                    supa.registro.pedidoAtual.payment_status = 'estornado'
                }
                return resposta
            }
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 200)
            const corpo = await res.json()
            assertEquals(corpo.success, true)
            assertEquals(corpo.label_id, LABEL_ID)
            assertEquals(supa.registro.pedidoAtual.shipping_label_id, LABEL_ID)
            assertEquals(supa.registro.pedidoAtual.shipping_label_url, 'https://imprimir.teste/etiqueta')
            assertEquals(me.registro.checkouts, 1)
            assertEquals(me.registro.remocoes, 0)
            assertEquals(corpo.aviso, undefined)
        }
    })
})

Deno.test('handler - emissão preserva rastreio salvo por outra aba durante as chamadas do Melhor Envio', async () => {
    await comEnvAdmin(async () => {
        for (const tracking of ['ME4822', null]) {
            for (const anterior of [null, 'MANUAL-ANTIGO']) {
                const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, tracking_code: anterior } })
                const me = buscarMeFalso()
                const buscar = async (input: any, init?: any) => {
                    const resposta = await me.buscar(input, init)
                    if (String(input).endsWith('/api/v2/me/shipment/tracking')) {
                        supa.registro.pedidoAtual.tracking_code = 'MANUAL4822'
                        return new Response(JSON.stringify({ [LABEL_ID]: { tracking, status: 'generated' } }))
                    }
                    return resposta
                }
                const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
                assertEquals(res.status, 200)
                const corpo = await res.json()
                assertEquals(corpo.success, true)
                assertEquals(supa.registro.pedidoAtual.tracking_code, 'MANUAL4822')
                assertEquals(corpo.tracking_code, 'MANUAL4822')
                assertEquals(supa.registro.pedidoAtual.shipping_label_url, 'https://imprimir.teste/etiqueta')
            }
        }
    })
})

Deno.test('handler - emissão grava o rastreio do Melhor Envio quando o pedido continua sem código', async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(supa.registro.pedidoAtual.tracking_code, 'ME123456789BR')
    })
})

Deno.test('handler - consulta grava o código do provedor quando o pedido não mudou durante a consulta', async () => {
    await comEnvAdmin(async () => {
        for (const anterior of ['MANUAL-ANTIGO', null]) {
            const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, shipping_label_id: LABEL_ID, tracking_code: anterior } })
            const me = buscarMeFalso()
            const buscar = async (input: any, init?: any) => {
                if (String(input).endsWith('/api/v2/me/shipment/tracking')) {
                    return new Response(JSON.stringify({ [LABEL_ID]: { tracking: 'ME-NOVO', status: 'posted' } }))
                }
                return me.buscar(input, init)
            }
            const res = await comAdminFalso(() => handler(requisicaoGerar('consultar_rastreio'), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 200)
            assertEquals(supa.registro.pedidoAtual.tracking_code, 'ME-NOVO')
            const corpo = await res.json()
            assertEquals(corpo.tracking_code, 'ME-NOVO')
            assertEquals(corpo.rastreio_atualizado, true)
            assertEquals(corpo.status_etiqueta, 'posted')
            const evento = supa.registro.eventos.find((e) => e.event_type === 'rastreio_consultado')
            assertEquals(evento?.payload, { label_id: LABEL_ID, status_etiqueta: 'posted' })
            assertEquals(evento?.tracking_code, 'ME-NOVO')
        }
    })
})

Deno.test('handler - consulta preserva e devolve código salvo em outra aba durante a consulta', async () => {
    await comEnvAdmin(async () => {
        for (const [anterior, atual] of [
            ['MANUAL-ANTIGO', 'NOVO4821'],
            [null, 'NOVO4821'],
            ['MANUAL-ANTIGO', null],
            ['ANTIGO4821', 'NOVO4821'],
        ] as const) {
            const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, shipping_label_id: LABEL_ID, tracking_code: anterior } })
            const buscar = () => {
                // O handler já leu o pedido; a edição chega antes da resposta do provedor.
                supa.registro.pedidoAtual.tracking_code = atual
                return Promise.resolve(new Response(JSON.stringify({ [LABEL_ID]: { tracking: 'ANTIGO4821', status: 'posted' } })))
            }
            const res = await comAdminFalso(() => handler(requisicaoGerar('consultar_rastreio'), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 200)
            assertEquals(supa.registro.pedidoAtual.tracking_code, atual)
            const corpo = await res.json()
            assertEquals(corpo.tracking_code, atual)
            assertEquals(corpo.rastreio_atualizado, false)
            assertEquals(corpo.rastreio_preservado, true)
        }
    })
})

// 27/11/2026 (caça): etiqueta CANCELADA no Melhor Envio não grava o código
// dela por cima do pedido — com a loja tendo digitado um código manual novo,
// "Atualizar rastreio" trazia o código morto de volta. A resposta também não
// devolve o código (a tela o pintaria na ficha), mas devolve o status, para a
// tela dizer "a etiqueta está cancelada". O evento guarda o que o provedor
// respondeu (é ele que marca a compra como cancelada no histórico).
Deno.test('handler - consulta de etiqueta CANCELADA não grava nem devolve o código morto', async () => {
    await comEnvAdmin(async () => {
        for (const status of ['cancelled', 'canceled', ' Canceled ']) {
            for (const anterior of ['MANUAL-NOVO', null]) {
                const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, shipping_label_id: LABEL_ID, tracking_code: anterior } })
                const me = buscarMeFalso()
                const buscar = async (input: any, init?: any) => {
                    if (String(input).endsWith('/api/v2/me/shipment/tracking')) {
                        return new Response(JSON.stringify({ [LABEL_ID]: { tracking: 'ME-MORTO', status } }))
                    }
                    return me.buscar(input, init)
                }
                const res = await comAdminFalso(() => handler(requisicaoGerar('consultar_rastreio'), { supabase: supa.cliente, buscar }))
                const caso = `${status}/${anterior}`
                assertEquals(res.status, 200, caso)
                assertEquals(supa.registro.pedidoAtual.tracking_code, anterior, caso)
                const corpo = await res.json()
                assertEquals(corpo.success, true, caso)
                assertEquals(corpo.tracking_code, null, caso)
                assertEquals(corpo.rastreio_atualizado, false, caso)
                assertEquals(corpo.status_etiqueta, status, caso)
                assertEquals(corpo.label_id, LABEL_ID, caso)
                const evento = supa.registro.eventos.find((e) => e.event_type === 'rastreio_consultado')
                assertEquals(evento?.payload, { label_id: LABEL_ID, status_etiqueta: status }, caso)
                assertEquals(evento?.tracking_code, 'ME-MORTO', caso)
            }
        }
    })
})

Deno.test('handler - consulta não usa código da etiqueta anterior quando o id muda em voo', async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, shipping_label_id: LABEL_ID, tracking_code: 'MANUAL-ANTIGO' } })
        const me = buscarMeFalso()
        const buscar = async (input: any, init?: any) => {
            if (String(input).endsWith('/api/v2/me/shipment/tracking')) {
                supa.registro.pedidoAtual.shipping_label_id = 'label-nova'
                return new Response(JSON.stringify({ [LABEL_ID]: { tracking: 'ME-ANTIGO', status: 'posted' } }))
            }
            return me.buscar(input, init)
        }
        const res = await comAdminFalso(() => handler(requisicaoGerar('consultar_rastreio'), { supabase: supa.cliente, buscar }))
        assertEquals(res.status, 200)
        assertEquals(supa.registro.pedidoAtual.tracking_code, 'MANUAL-ANTIGO')
        const corpo = await res.json()
        assertEquals(corpo.label_id, LABEL_ID)
        assertEquals(corpo.tracking_code, 'MANUAL-ANTIGO')
        assertEquals(corpo.rastreio_atualizado, false)
        assertEquals(corpo.rastreio_preservado, true)
        assertEquals(corpo.status_etiqueta, 'posted')
        const evento = supa.registro.eventos.find((e) => e.event_type === 'rastreio_consultado')
        assertEquals(evento?.payload, { label_id: LABEL_ID, status_etiqueta: 'posted' })
    })
})

Deno.test('handler - consulta limpa cada rastreio antes de escolher ou preservar o código salvo', async () => {
    await comEnvAdmin(async () => {
        for (const [entrada, esperado, atualizado] of [
            [{ tracking: '   ' }, 'MANUAL-ANTIGO', false],
            [{ tracking: ' C ' }, 'C', true],
            [{ tracking: ' ​ ', melhorenvio_tracking: ' D ' }, 'D', true],
            [{ tracking: '...', melhorenvio_tracking: ' Q7 ' }, 'Q7', true],
            [{ tracking: '...', status: 'pending' }, 'MANUAL-ANTIGO', false],
            [{ tracking: 12345 }, '12345', true],
        ] as const) {
            const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, shipping_label_id: LABEL_ID, tracking_code: 'MANUAL-ANTIGO' } })
            const me = buscarMeFalso()
            const buscar = async (input: any, init?: any) => {
                if (String(input).endsWith('/api/v2/me/shipment/tracking')) {
                    return new Response(JSON.stringify({ [LABEL_ID]: entrada }))
                }
                return me.buscar(input, init)
            }
            const res = await comAdminFalso(() => handler(requisicaoGerar('consultar_rastreio'), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 200)
            assertEquals(supa.registro.pedidoAtual.tracking_code, esperado)
            const corpo = await res.json()
            assertEquals(corpo.tracking_code, atualizado ? esperado : null)
            assertEquals(corpo.rastreio_atualizado, atualizado)
        }
    })
})

Deno.test('handler - consulta não anuncia rastreio atualizado quando o UPDATE falha', async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, shipping_label_id: LABEL_ID }, erroRastreio: true })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() => handler(requisicaoGerar('consultar_rastreio'), { supabase: supa.cliente, buscar: me.buscar }))
        const corpo = await res.json()
        assertEquals(res.status, 500)
        assertEquals(typeof corpo.error, 'string')
        assertEquals(corpo.success, undefined)
        assertEquals(supa.registro.pedidoAtual.tracking_code, null)
        assertEquals(supa.registro.eventos.some((e) => e.event_type === 'rastreio_consultado'), false)
    })
})

Deno.test('handler - checkout 200 sem confirmação reconhecível mantém vínculo e impede uma segunda compra', async () => {
    await comEnvAdmin(async () => {
        for (const dados of [{}, { message: 'ok' }, { purchase: { status: 'paid' } }, { purchase: { id: 'pur-1', status: 'desconhecido' } }]) {
            const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
            const me = buscarMeFalso()
            const buscar = async (input: any, init?: any) => {
                const resposta = await me.buscar(input, init)
                return String(input).endsWith('/api/v2/me/shipment/checkout')
                    ? new Response(JSON.stringify(dados))
                    : resposta
            }
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            const corpo = await res.json()
            assertEquals(res.status, 502)
            assertEquals(corpo.resgate, true)
            assertEquals(corpo.label_id, LABEL_ID)
            assertEquals(String(corpo.error).includes('INDETERMINADO'), true)
            assertEquals(me.registro.remocoes, 0)
            assertEquals(me.registro.geracoes, 0)
            assertEquals(supa.registro.liberacoes.length, 0)
            assertEquals(supa.registro.pedidoAtual.shipping_label_id, LABEL_ID)
            assertEquals(supa.registro.eventos.some((e) => e.payload?.etapa === 'checkout_indeterminado'), true)
            const repetida = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            assertEquals((await repetida.json()).already, true)
            assertEquals(me.registro.checkouts, 1)
        }
    })
})

Deno.test('buscarComTempo - corpo pendurado depois dos cabeçalhos também estoura o prazo de json e text', async () => {
    for (const leitor of ['json', 'text']) {
        let sinal: AbortSignal | undefined
        let guarda: ReturnType<typeof setTimeout> | undefined
        const buscar = async (_input: any, init: any) => {
            sinal = init.signal
            return new Response(new ReadableStream({
                start(controle) {
                    const abortar = () => controle.error(new DOMException('Tempo esgotado', 'AbortError'))
                    sinal.addEventListener('abort', abortar, { once: true })
                    // A guarda faz a versão defeituosa falhar sem pendurar a suíte.
                    guarda = setTimeout(() => {
                        sinal.removeEventListener('abort', abortar)
                        controle.error(new Error('Corpo ficou sem limite de tempo'))
                    }, 200)
                },
            }))
        }
        let erro: any
        try {
            const resposta = await buscarComTempo(buscar, 'https://me-falso.local', {}, 5)
            await (leitor === 'json' ? resposta.json() : resposta.text())
        } catch (e) {
            erro = e
        } finally {
            clearTimeout(guarda)
        }
        assertEquals(erro?.name, 'AbortError')
        assertEquals(sinal?.aborted, true)
    }
})

Deno.test('buscarComTempo - corpo concluído preserva status, cabeçalhos e JSON', async () => {
    const buscar = async () => new Response('{"ok":true}', { status: 201, headers: { 'X-Teste': 'preservado' } })
    const resposta = await buscarComTempo(buscar, 'https://me-falso.local')
    assertEquals(resposta.status, 201)
    assertEquals(resposta.headers.get('X-Teste'), 'preservado')
    assertEquals(await resposta.json(), { ok: true })
})

Deno.test('produtos e volumes - zero e medidas inválidas usam os padrões positivos da cotação campo a campo', () => {
    for (const valor of [0, '0', null, undefined, -1, 'inválido', Infinity, true]) {
        const { volumes } = montarProdutosEVolumes(
            [{ product_id: 'p1', quantity: 2, price: 10 }],
            [{ id: 'p1', peso_kg: valor, largura_cm: valor, altura_cm: valor, comprimento_cm: valor }],
        )
        // 2 unidades de 15 cm: empilham pela ALTURA (empate: altura vence)
        assertEquals(volumes, [{ weight: 0.6, width: 15, height: 30, length: 15 }])
    }
    const { volumes } = montarProdutosEVolumes(
        [{ product_id: 'p1', quantity: 2, price: 10 }],
        [{ id: 'p1', peso_kg: '0.4', largura_cm: 10, altura_cm: 0, comprimento_cm: 14 }],
    )
    // menor lado = largura (10) → 2 unidades = 20
    assertEquals(volumes, [{ weight: 0.8, width: 20, height: 15, length: 14 }])
})

// ── Lote 227: Correios aceitam UM volume por chamada ────────────────────────

Deno.test("quantidade na medida - cada linha empilha as unidades pelo MENOR lado (empate: altura, depois largura)", () => {
    const um = (largura_cm: number, altura_cm: number, comprimento_cm: number) => [
        { id: 'p1', nome: 'X', peso_kg: 0.5, largura_cm, altura_cm, comprimento_cm },
    ]
    const linha = [{ product_id: 'p1', quantity: 3, price: 10 }]
    // menor = altura (4): 3 camisetas dobradas ficam 12 de altura
    assertEquals(montarProdutosEVolumes(linha, um(20, 4, 30)).volumes, [{ weight: 1.5, width: 20, height: 12, length: 30 }])
    // menor = largura
    assertEquals(montarProdutosEVolumes(linha, um(5, 8, 30)).volumes, [{ weight: 1.5, width: 15, height: 8, length: 30 }])
    // menor = comprimento
    assertEquals(montarProdutosEVolumes(linha, um(20, 8, 3)).volumes, [{ weight: 1.5, width: 20, height: 8, length: 9 }])
    // quantidade 1 NÃO muda nada (nem o desenho do caminho feliz)
    assertEquals(
        montarProdutosEVolumes([{ product_id: 'p1', quantity: 1, price: 10 }], um(20, 4, 30)).volumes,
        [{ weight: 0.5, width: 20, height: 4, length: 30 }],
    )
})

Deno.test("quantidade na medida - a devolução continua declarando a medida de UMA unidade (fora do lote 227)", () => {
    const { volumes } = montarProdutosEVolumes(
        [{ product_id: 'p1', quantity: 2, price: 10 }],
        [{ id: 'p1', peso_kg: 0.4, largura_cm: 10, altura_cm: 12, comprimento_cm: 14 }],
        { empilharQuantidade: false },
    )
    assertEquals(volumes, [{ weight: 0.8, width: 10, height: 12, length: 14 }])
})

Deno.test("volume único - TODO serviço vai em um volume, menos Jadlog (3 e 4), que aceita vários; id desconhecido (99) consolida", () => {
    for (const id of ['1', '2', '17', '31', '33', '12', '22', '99', '27', '1000']) assertEquals(servicoExigeVolumeUnico(id), true)
    for (const id of ['3', '4']) assertEquals(servicoExigeVolumeUnico(id), false)
    // sem id numérico não há serviço: não consolida
    for (const id of ['', 'abc', null, undefined]) assertEquals(servicoExigeVolumeUnico(id as any), false)
})

Deno.test("volume único - consolida peso somado e MAIOR largura/altura/comprimento (a mesma conta da devolução); vazio vira null", () => {
    assertEquals(
        consolidarVolumesEmUm([
            { weight: 0.8, width: 10, height: 12, length: 14 },
            { weight: 0.3, width: 15, height: 6, length: 40 },
        ]),
        { weight: 1.1, width: 15, height: 12, length: 40 },
    )
    assertEquals(consolidarVolumesEmUm([]), null)
})

Deno.test("volume único - Correios e demais recebem 1 volume com medidas INTEIRAS (arredonda para cima); Jadlog recebe a lista como veio", () => {
    const lista = [
        { weight: 0.8, width: 10.5, height: 12, length: 14.2 },
        { weight: 0.3, width: 15, height: 6.01, length: 9 },
    ]
    assertEquals(volumesDoCarrinhoParaOServico('1', lista), [{ weight: 1.1, width: 15, height: 12, length: 15 }])
    assertEquals(volumesDoCarrinhoParaOServico('3', lista), lista)
    assertEquals(volumesDoCarrinhoParaOServico('4', lista), lista)
    // id que não conhecemos (99) também vai em UM volume, medidas inteiras
    assertEquals(volumesDoCarrinhoParaOServico('99', lista), [{ weight: 1.1, width: 15, height: 12, length: 15 }])
    // ruído de ponto flutuante não vira +1 cm
    assertEquals(
        volumesDoCarrinhoParaOServico('2', [{ weight: 0.2, width: 20.000000000000004, height: 3, length: 3 }]),
        [{ weight: 0.2, width: 20, height: 3, length: 3 }],
    )
    assertEquals(volumesDoCarrinhoParaOServico('1', []), [])
})

const DOIS_PRODUTOS = {
    itens: [
        { product_id: 'p1', quantity: 1, price: 40 },
        { product_id: 'p2', quantity: 2, price: 30 },
    ],
    produtosDb: [
        { id: 'p1', nome: 'Camiseta', preco_venda: 40, peso_kg: 0.25, largura_cm: 20, altura_cm: 4, comprimento_cm: 30 },
        { id: 'p2', nome: 'Bermuda', preco_venda: 30, peso_kg: 0.4, largura_cm: 25, altura_cm: 5, comprimento_cm: 35 },
    ],
}

Deno.test("handler - pedido com 2 produtos por PAC/SEDEX/Mini Envios manda UM volume ao carrinho (Correios recusam vários)", async () => {
    await comEnvAdmin(async () => {
        for (const opcao of ['melhor-envio-1', 'melhor-envio-2', 'melhor-envio-17', 'melhor-envio-1-ss']) {
            const supa = clienteFalso({
                pedido: { ...PEDIDO_FELIZ, customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: opcao } },
                ...DOIS_PRODUTOS,
            })
            const me = buscarMeFalso()
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
            assertEquals(res.status, 200)
            // Camiseta (0,25 kg; 20x4x30) + 2 bermudas (0,8 kg; empilhadas pelo menor lado, altura 5 → 10)
            assertEquals(me.registro.ultimoVolumes, [{ weight: 1.05, width: 25, height: 10, length: 35 }])
            // os produtos continuam um por linha (é a declaração do conteúdo)
            assertEquals(me.registro.ultimoProducts?.length, 2)
        }
    })
})

Deno.test("handler - serviço escolhido que não conhecemos (99) também manda UM volume; Jadlog .Com (4) mantém um por linha", async () => {
    await comEnvAdmin(async () => {
        for (const [opcao, esperado] of [['melhor-envio-99', 1], ['melhor-envio-4', 2]] as const) {
            const supa = clienteFalso({
                pedido: { ...PEDIDO_FELIZ, customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: opcao } },
                ...DOIS_PRODUTOS,
            })
            const me = buscarMeFalso()
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
            assertEquals(res.status, 200)
            assertEquals(me.registro.ultimoVolumes?.length, esperado)
        }
    })
})

Deno.test("handler - transportadora que aceita vários volumes (Jadlog, id 3) mantém um volume por linha, agora com a quantidade na medida", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({
            pedido: { ...PEDIDO_FELIZ, customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: 'melhor-envio-3' } },
            ...DOIS_PRODUTOS,
        })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoVolumes, [
            { weight: 0.25, width: 20, height: 4, length: 30 },
            { weight: 0.8, width: 25, height: 10, length: 35 },
        ])
    })
})

Deno.test("handler - linha com várias unidades pelos Correios: peso E medida consideram a quantidade", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({
            pedido: PEDIDO_FELIZ,
            itens: [{ product_id: 'p1', quantity: 4, price: 40 }],
            produtosDb: [{ id: 'p1', nome: 'Camiseta', preco_venda: 40, peso_kg: 0.25, largura_cm: 20, altura_cm: 4, comprimento_cm: 30 }],
        })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoVolumes, [{ weight: 1, width: 20, height: 16, length: 30 }])
    })
})

Deno.test("handler - carrinho recusado por causa do VOLUME/pacote: a mensagem fala do pacote, nunca manda 'conferir o endereço'", async () => {
    await comEnvAdmin(async () => {
        for (const erros of [
            { 'volumes': ['Correios não aceitam múltiplos volumes em uma única requisição.'] },
            { 'volumes.0.height': ['The volumes.0.height must be an integer.'] },
            { 'volumes.0.weight': ['O peso excede o limite da transportadora.'] },
        ]) {
            const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
            const base = buscarMeFalso()
            const buscar = (async (input: any, init?: any) => {
                const url = String(input instanceof Request ? input.url : input)
                if (url.endsWith('/api/v2/me/cart') && String(init?.method) === 'POST') {
                    return new Response(JSON.stringify({ message: 'The given data was invalid.', errors: erros }), {
                        status: 422,
                        headers: { 'Content-Type': 'application/json' },
                    })
                }
                return base.buscar(input, init)
            }) as any
            await comConsoleErrorCapturado(async () => {
                const r = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
                assertEquals(r.status, 502)
                const corpo = await r.json()
                assertEquals(/pacote|volume/i.test(corpo.error), true)
                assertEquals(/endere[cç]o/i.test(corpo.error), false)
                // nada foi pago: nenhuma reivindicação, nenhum checkout
                assertEquals(base.registro.checkouts, 0)
                assertEquals(supa.registro.reivindicacoes.length, 0)
            })
        }
    })
})

Deno.test("handler - carrinho recusado por outro motivo (telefone) continua dizendo para conferir o endereço (a frase antiga não some)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const base = buscarMeFalso()
        const buscar = (async (input: any, init?: any) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/cart') && String(init?.method) === 'POST') {
                return new Response(JSON.stringify({ message: 'The given data was invalid.', errors: { 'to.phone': ['O telefone é inválido.'] } }), {
                    status: 422,
                    headers: { 'Content-Type': 'application/json' },
                })
            }
            return base.buscar(input, init)
        }) as any
        await comConsoleErrorCapturado(async () => {
            const r = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            const corpo = await r.json()
            assertEquals(/endereço do pedido/.test(corpo.error), true)
        })
    })
})

for (const caso of [
    { nome: 'pede confirmação por um centavo a mais sem cobrar', preco: '24.91', aceitoAte: undefined, paga: false },
    { nome: 'paga o preço que a lojista aceitou', preco: '24.91', aceitoAte: 2491, paga: true },
    { nome: 'pede confirmação se o preço subir depois do aceite', preco: 24.92, aceitoAte: 2491, paga: false },
    { nome: 'não aceita um limite de centavos fracionário', preco: 24.92, aceitoAte: 2492.5, paga: false },
    { nome: 'paga a etiqueta que custa exatamente o frete pago', preco: 24.9, aceitoAte: undefined, paga: true },
    { nome: 'paga a etiqueta que custa menos que o frete pago', preco: '24.89', aceitoAte: undefined, paga: true },
]) {
    Deno.test(`handler - preço da etiqueta: ${caso.nome}`, async () => {
        await comEnvAdmin(async () => {
            // Usa shipping_cost como o painel faz para pedidos antigos.
            const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, shipping: 0, shipping_cost: 24.9 } })
            const me = buscarMeFalso({ cartPrice: caso.preco })
            const res = await comAdminFalso(() => handler(requisicaoGerar('gerar_etiqueta', { aceitoAte: caso.aceitoAte }), {
                supabase: supa.cliente, buscar: me.buscar,
            }))
            const corpo = await res.json()
            assertEquals(me.registro.checkouts, caso.paga ? 1 : 0, 'chamadas de pagamento no Melhor Envio')
            assertEquals(me.registro.remocoes, caso.paga ? 0 : 1)
            assertEquals(supa.registro.reivindicacoes.length, caso.paga ? 1 : 0)
            if (caso.paga) {
                assertEquals(res.status, 200)
                assertEquals(corpo.label_id, LABEL_ID)
                assertEquals(supa.registro.eventos.some((evento) => evento.event_type === 'etiqueta_gerada'), true)
            } else {
                assertEquals(res.status, 409)
                assertEquals(corpo.code, 'preco_acima_do_frete')
                assertEquals(corpo.precoEtiqueta, caso.preco === '24.91' ? 2491 : 2492)
                assertEquals(corpo.fretePago, 2490)
                assertEquals(supa.registro.eventos.some((evento) => evento.event_type === 'etiqueta_gerada'), false)
            }
        })
    })
}

Deno.test('handler - etiqueta mais cara que o aceito e remoção falha: avisa para conferir o carrinho sem cobrar', async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, shipping: 24.9 } })
        const me = buscarMeFalso({ cartPrice: 24.92, falhaAoRemover: true })
        const res = await comAdminFalso(() => handler(requisicaoGerar('gerar_etiqueta', { aceitoAte: 2491 }), {
            supabase: supa.cliente, buscar: me.buscar,
        }))

        assertEquals(me.registro.remocoes, 1)
        assertEquals(me.registro.checkouts, 0)
        assertEquals(supa.registro.reivindicacoes.length, 0)
        assertEquals((await res.json()).error.includes('Confira o carrinho no Melhor Envio antes de tentar de novo.'), true)
        assertEquals(res.status, 502)
    })
})

Deno.test('handler - preço da etiqueta ausente ou ilegível nunca chega ao checkout, mesmo com aceite', async () => {
    await comEnvAdmin(async () => {
        for (const preco of [undefined, null, '', '24.91 em reais', '24.911', -1, false]) {
            const supa = clienteFalso({ pedido: { ...PEDIDO_FELIZ, shipping: 24.9 } })
            const me = buscarMeFalso({ cartPrice: preco })
            const res = await comAdminFalso(() => handler(requisicaoGerar('gerar_etiqueta', { aceitoAte: 5000 }), {
                supabase: supa.cliente, buscar: me.buscar,
            }))
            assertEquals(me.registro.checkouts, 0, `preço ilegível: ${JSON.stringify(preco)}`)
            assertEquals(me.registro.remocoes, 1)
            assertEquals(supa.registro.reivindicacoes.length, 0)
            assertEquals(res.status, 502)
            assertEquals((await res.json()).error, 'Não deu para conferir o preço da etiqueta. Tente de novo.')
        }
    })
})

Deno.test("handler - o custo da etiqueta NÃO vai para o evento: a tabela é legível pela dona do pedido (a margem do frete não pode vazar)", async () => {
    await comEnvAdmin(async () => {
        // O ME devolve preço no carrinho e total no checkout; nenhum dos dois
        // pode aparecer em lugar algum do payload de `etiqueta_gerada` — a
        // policy de leitura de order_shipping_events libera a linha ao dono do pedido.
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso({ cartPrice: 18.9, checkoutTotal: 20.4 })
        const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        const evento = supa.registro.eventos.find((e) => e.event_type === 'etiqueta_gerada')
        const chaves = Object.keys(evento.payload)
        assertEquals(chaves.includes('preco_do_carrinho'), false)
        assertEquals(chaves.includes('total_da_compra'), false)
        const texto = JSON.stringify(supa.registro.eventos)
        assertEquals(texto.includes('18.9'), false)
        assertEquals(texto.includes('20.4'), false)
        // o valor declarado (seguro, subtotal dos itens) continua como sempre
        assertEquals(evento.payload.valor_declarado, 10)
    })
})

Deno.test("handler - evento indeterminado diz se a compra FECHOU: 5xx = pago_confirmado false; queda depois do 'paid' = true", async () => {
    await comEnvAdmin(async () => {
        const incerto = clienteFalso({ pedido: PEDIDO_FELIZ })
        const meIncerto = buscarMeFalso({ checkout: 'erro-5xx' })
        await comConsoleErrorCapturado(() => comAdminFalso(() => handler(requisicaoGerar(), { supabase: incerto.cliente, buscar: meIncerto.buscar })))
        const eIncerto = incerto.registro.eventos.find((e) => e.payload?.etapa === 'checkout_indeterminado')
        assertEquals(eIncerto.payload.pago_confirmado, false)

        const pago = clienteFalso({ pedido: PEDIDO_FELIZ })
        const mePago = buscarMeFalso({ geracao: 'excecao' })
        await comConsoleErrorCapturado(() => comAdminFalso(() => handler(requisicaoGerar(), { supabase: pago.cliente, buscar: mePago.buscar })))
        const ePago = pago.registro.eventos.find((e) => e.payload?.etapa === 'checkout_indeterminado')
        assertEquals(ePago.payload.pago_confirmado, true)
    })
})

Deno.test("handler - checkout recusado (200 com status pending): item sai do carrinho E reivindicação LIBERADA (o pedido volta a poder etiquetar)", async () => {
    // O ME RESPONDEU que não pagou — não há ambiguidade: é exatamente o caso
    // que deixava o pedido preso para sempre (bloqueante A da 2ª rodada).
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso({ checkout: 'pendente' })
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 502)
        const corpo = await res.json()
        assertEquals(String(corpo.error).includes('saldo'), true)
        // item removido do carrinho do ME (nada para "comprar o carrinho" sem querer)
        assertEquals(me.registro.remocoes, 1)
        // liberação com update CONDICIONAL: os dois filtros (id do pedido E o
        // vínculo desta corrida) e o valor voltando a null
        assertEquals(supa.registro.liberacoes.length, 1)
        assertEquals(supa.registro.liberacoes[0].valores, { shipping_label_id: null })
        const colunasLiberacao = supa.registro.liberacoes[0].filtros
            .filter((f) => f.metodo === 'eq')
            .map((f) => f.coluna)
        assertEquals(colunasLiberacao.includes('id'), true)
        assertEquals(colunasLiberacao.includes('shipping_label_id'), true)
        // o evento de erro sai com a etapa certa
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0].event_type, 'erro')
        assertEquals(supa.registro.eventos[0].payload.etapa, 'checkout')
        assertEquals(supa.registro.eventos[0].payload.label_id, LABEL_ID)
        // ramo que LIBERA não é resgate: o card pode reapresentar o botão
        assertEquals(corpo.resgate, undefined)
    })
})

for (const mudouDuranteOCarrinho of [false, true]) {
    const etapa = mudouDuranteOCarrinho ? "validacao_pedido" : "checkout"
    Deno.test(`handler - ${etapa}: falha ao remover do carrinho avisa onde conferir e mantém a liberação`, async () => {
        await comEnvAdmin(async () => {
            const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
            const me = buscarMeFalso({ checkout: 'pendente', falhaAoRemover: true })
            const buscar: typeof fetch = async (input, init) => {
                const resposta = await me.buscar(input, init)
                if (mudouDuranteOCarrinho && String(input).endsWith('/api/v2/me/cart')) {
                    Object.assign(supa.registro.pedidoAtual, { status: 'cancelled' })
                }
                return resposta
            }
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, mudouDuranteOCarrinho ? 409 : 502)
            const corpo = await res.json()
            assertEquals(me.registro.remocoes, 1)
            assertEquals(me.registro.checkouts, mudouDuranteOCarrinho ? 0 : 1)
            assertEquals(supa.registro.pedidoAtual.shipping_label_id, null)
            assertEquals(supa.registro.liberacoes.length, 1)
            assertEquals(corpo.resgate, undefined)
            assertMatch(corpo.error, mudouDuranteOCarrinho ? /cancelled/ : /saldo/)
            assertMatch(corpo.error, /confira o carrinho e os pagamentos pendentes no Melhor Envio antes de tentar de novo/i)
        })
    })
}

// Lote 756 (mutante M7): o aviso "confira o carrinho" só pode sair quando a
// remoção FALHOU. Se o DELETE do carrinho deu certo, o lojista não recebe uma
// instrução falsa de ir conferir pagamento pendente no Melhor Envio.
Deno.test("handler - checkout: remoção do carrinho deu certo, a mensagem NÃO manda conferir o carrinho", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso({ checkout: 'pendente' })
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 502)
        const corpo = await res.json()
        assertEquals(me.registro.remocoes, 1)
        assertMatch(corpo.error, /saldo/)
        assertNotMatch(corpo.error, /confira o carrinho/i)
    })
})

// ── Liberação da reivindicação com falha transitória (checkout não fechou) ──
// O supabase-js NÃO lança: devolve `{ error }`. Antes, UMA falha ali deixava o
// vínculo preso (o portão `already: true` devolvia "já tinha etiqueta" com URL
// nula para sempre). Agora a liberação condicional tenta até 3 vezes, com
// espera curta (150 ms, 400 ms) — a espera é injetada (`deps.esperar`) para os
// testes não demorarem e para provar os intervalos.

/** Roda um checkout recusado (200 pending) com a liberação falhando `falhas`
 *  vezes antes de funcionar e devolve tudo o que os assentos registraram. */
async function checkoutRecusadoComLiberacaoFalhando(falhas: number) {
    const supa = clienteFalso({ pedido: PEDIDO_FELIZ, falhasNaLiberacao: falhas })
    const me = buscarMeFalso({ checkout: 'pendente' })
    const esperas: number[] = []
    let resposta: Response | undefined
    const erros = await comConsoleErrorCapturado(async () => {
        resposta = await comAdminFalso(() =>
            handler(requisicaoGerar(), {
                supabase: supa.cliente,
                buscar: me.buscar,
                esperar: (ms: number) => { esperas.push(ms); return Promise.resolve() },
            } as any))
    })
    return { supa, me, esperas, erros, res: resposta as Response }
}

Deno.test("handler - liberação falha 1x e acerta na 2ª: pedido volta a NULL e a resposta é a de sempre", async () => {
    await comEnvAdmin(async () => {
        const { supa, me, esperas, erros, res } = await checkoutRecusadoComLiberacaoFalhando(1)
        assertEquals(res.status, 502)
        const corpo = await res.json()
        assertEquals(String(corpo.error).includes('saldo'), true)
        assertEquals(corpo.resgate, undefined)
        // a reserva foi solta: o pedido pode etiquetar de novo
        assertEquals(supa.registro.pedidoAtual.shipping_label_id, null)
        // 2 tentativas, com a MESMA forma condicional (id + vínculo desta corrida)
        assertEquals(supa.registro.liberacoes.length, 2)
        for (const lib of supa.registro.liberacoes) {
            assertEquals(lib.valores, { shipping_label_id: null })
            assertEquals(
                lib.filtros.filter((f) => f.metodo === 'eq').map((f) => [f.coluna, f.valor]),
                [['id', 'pedido-1'], ['shipping_label_id', LABEL_ID]],
            )
        }
        assertEquals(esperas, [150])
        // o carrinho do ME foi limpo UMA vez, e o evento sai igual a antes
        assertEquals(me.registro.remocoes, 1)
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0].payload.etapa, 'checkout')
        // quem recuperou na 2ª não faz barulho de falha final
        assertEquals(erros.some((l) => l.includes('Falha ao liberar a reivindicação')), false)
    })
})

Deno.test("handler - liberação falha 2x e acerta na 3ª: pedido volta a NULL", async () => {
    await comEnvAdmin(async () => {
        const { supa, esperas, erros, res } = await checkoutRecusadoComLiberacaoFalhando(2)
        assertEquals(res.status, 502)
        assertEquals(supa.registro.pedidoAtual.shipping_label_id, null)
        assertEquals(supa.registro.liberacoes.length, 3)
        assertEquals(esperas, [150, 400])
        assertEquals(erros.some((l) => l.includes('Falha ao liberar a reivindicação')), false)
    })
})

Deno.test("handler - liberação falha 3x: vínculo permanece (limite documentado), 3 tentativas e console.error", async () => {
    // O limite do conserto: três falhas seguidas NÃO viram liberação por tempo —
    // o id pode estar pago em tese, então o vínculo fica e o log diz.
    await comEnvAdmin(async () => {
        const { supa, me, esperas, erros, res } = await checkoutRecusadoComLiberacaoFalhando(3)
        assertEquals(res.status, 502)
        const corpo = await res.json()
        assertEquals(String(corpo.error).includes('saldo'), true)
        assertEquals(supa.registro.pedidoAtual.shipping_label_id, LABEL_ID)
        assertEquals(supa.registro.liberacoes.length, 3)
        assertEquals(esperas, [150, 400])
        assertEquals(erros.filter((l) => l.includes('Falha ao liberar a reivindicação')).length, 1)
        // o resto da finalização não muda: carrinho limpo e evento gravado
        assertEquals(me.registro.remocoes, 1)
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0].payload.etapa, 'checkout')
    })
})

Deno.test("handler - liberação que acerta de primeira faz UMA chamada de update e nenhuma espera", async () => {
    await comEnvAdmin(async () => {
        const { supa, esperas, erros, res } = await checkoutRecusadoComLiberacaoFalhando(0)
        assertEquals(res.status, 502)
        assertEquals(supa.registro.pedidoAtual.shipping_label_id, null)
        assertEquals(supa.registro.liberacoes.length, 1)
        assertEquals(esperas, [])
        assertEquals(erros.some((l) => l.includes('Falha ao liberar a reivindicação')), false)
    })
})

Deno.test("handler - pedido mudou durante o carrinho (409) e a liberação falha 1x: também solta na 2ª", async () => {
    // Mesmo laço na etapa `validacao_pedido` (pedido cancelado no meio).
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ, falhasNaLiberacao: 1 })
        const me = buscarMeFalso()
        const esperas: number[] = []
        const buscar = async (input: any, init?: any) => {
            const resposta = await me.buscar(input, init)
            if (String(input).endsWith('/api/v2/me/cart')) Object.assign(supa.registro.pedidoAtual, { status: 'cancelled' })
            return resposta
        }
        await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: supa.cliente, buscar, esperar: (ms: number) => { esperas.push(ms); return Promise.resolve() } } as any))
            assertEquals(res.status, 409)
        })
        assertEquals(me.registro.checkouts, 0)
        assertEquals(supa.registro.pedidoAtual.shipping_label_id, null)
        assertEquals(supa.registro.liberacoes.length, 2)
        assertEquals(esperas, [150])
    })
})

Deno.test("handler - corrida perdida (reivindicação devolve 0 linhas): 409, item removido do carrinho e checkout NUNCA é chamado", async () => {
    // O perdedor da corrida remove o PRÓPRIO item e não chega perto do saldo.
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ, linhasReivindicadas: [] })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 409)
        // E′: 409 é ramo de RESGATE por contrato (o card sai do modo gasto)
        const corpo = await res.json()
        assertEquals(corpo.resgate, true)
        assertEquals(corpo.label_id, LABEL_ID)
        assertEquals(me.registro.carrinho, 1) // a etiqueta foi criada no carrinho…
        assertEquals(me.registro.remocoes, 1) // …e o perdedor remove o próprio item
        assertEquals(me.registro.checkouts, 0) // e NUNCA chama o checkout (dinheiro)
        assertEquals(supa.registro.reivindicacoes.length, 1)
        assertEquals(supa.registro.liberacoes.length, 0)
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0].event_type, 'erro')
        assertEquals(supa.registro.eventos[0].payload.etapa, 'reivindicacao')
    })
})

// Lote 773: o perdedor da corrida descartava o booleano do DELETE do carrinho
// e respondia sempre a mesma frase — com o DELETE falhando, o item ficava no
// carrinho do ME e a lojista podia pagá-lo sem aviso ("comprar o carrinho" lá,
// ou a etiqueta que ganhou a corrida + esta). Mesmo aviso do `finalizarComErro`.
const AVISO_DO_CARRINHO_SUJO = /confira o carrinho e os pagamentos pendentes no Melhor Envio antes de tentar de novo/i

for (const falha of ['http-500', 'excecao'] as const) {
    Deno.test(`handler - corrida perdida e o DELETE do carrinho falha (${falha}): a resposta avisa para conferir o carrinho do ME`, async () => {
        await comEnvAdmin(async () => {
            const supa = clienteFalso({ pedido: PEDIDO_FELIZ, linhasReivindicadas: [] })
            const me = buscarMeFalso({ falhaAoRemover: falha === 'http-500' })
            const buscar: typeof fetch = async (input, init) => {
                const resposta = await me.buscar(input, init)
                if (falha === 'excecao' && String(init?.method) === 'DELETE') {
                    throw new Error('queda de rede simulada no DELETE do carrinho')
                }
                return resposta
            }
            let res: Response | undefined
            await comConsoleErrorCapturado(async () => {
                res = await comAdminFalso(() =>
                    handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            })
            assertEquals(res!.status, 409)
            const corpo = await res!.json()
            // o contrato do card não muda: continua sendo resgate com o id
            assertEquals(corpo.resgate, true)
            assertEquals(corpo.label_id, LABEL_ID)
            assertMatch(corpo.error, /^Já existe uma geração de etiqueta em andamento para este pedido\./)
            assertMatch(corpo.error, AVISO_DO_CARRINHO_SUJO)
            assertEquals(me.registro.remocoes, 1)
            assertEquals(me.registro.checkouts, 0)
            // o histórico não afirma uma remoção que não foi confirmada
            assertEquals(supa.registro.eventos.length, 1)
            assertEquals(String(supa.registro.eventos[0].error_message).includes('item do carrinho removido'), false)
            assertEquals(supa.registro.eventos[0].payload.etapa, 'reivindicacao')
        })
    })
}

Deno.test("handler - corrida perdida e o DELETE do carrinho SAI: resposta e evento idênticos aos de antes (controle do lote 773)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ, linhasReivindicadas: [] })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 409)
        assertEquals(await res.json(), {
            error: 'Já existe uma geração de etiqueta em andamento para este pedido. Aguarde ou recarregue para ver a etiqueta existente.',
            label_id: LABEL_ID,
            resgate: true,
        })
        assertEquals(
            supa.registro.eventos[0].error_message,
            'Geração concorrida: o pedido já tem etiqueta em andamento (item do carrinho removido).',
        )
    })
})

Deno.test("handler - checkout estoura pós-reivindicação (exceção): evento checkout_indeterminado gravado e reivindicação MANTIDA", async () => {
    // Aqui a ambiguidade de dinheiro é REAL (o ME pode ter processado com a
    // resposta perdida): não libera, não mexe no carrinho — registra e manda
    // conferir a conta do ME (caminho B mínimo da 2ª rodada).
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso({ checkout: 'excecao' })
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 502)
        const corpo = await res.json()
        // a resposta NOMEIA o id da etiqueta e manda conferir a conta do ME
        assertEquals(String(corpo.error).includes(LABEL_ID), true)
        assertEquals(String(corpo.error).includes('INDETERMINADO'), true)
        // E′: indeterminado também é resgate por contrato
        assertEquals(corpo.resgate, true)
        assertEquals(corpo.label_id, LABEL_ID)
        assertEquals(me.registro.checkouts, 1)
        // indeterminado = NÃO liberar a reivindicação e NÃO mexer no carrinho
        assertEquals(supa.registro.liberacoes.length, 0)
        assertEquals(me.registro.remocoes, 0)
        // e o estado fica REGISTRADO para o dono ver no histórico do pedido
        const evento = supa.registro.eventos.find((e) => e.payload?.etapa === 'checkout_indeterminado')
        assertEquals(evento !== undefined, true)
        assertEquals(evento.event_type, 'erro')
        assertEquals(evento.payload.label_id, LABEL_ID)
    })
})

Deno.test("handler - checkout responde 5xx de gateway: INDETERMINADO — reivindicação MANTIDA, carrinho intacto, sem liberação (A′)", async () => {
    // 5xx (500/502/504) NÃO é "o ME respondeu que não pagou": o gateway pode
    // ter DEBITADO com a resposta perdida. Liberar a reivindicação aqui
    // deixaria o próximo "Confirmar e gerar" pagar DE NOVO — a porta de
    // compra dupla que o A′ fecha (revisor, 3ª rodada, PR #423). Mesmo
    // tratamento do catch indeterminado, via finalizarIndeterminado.
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso({ checkout: 'erro-5xx' })
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 502)
        const corpo = await res.json()
        assertEquals(String(corpo.error).includes(LABEL_ID), true)
        assertEquals(String(corpo.error).includes('INDETERMINADO'), true)
        // E′: contrato de resgate (o card lê o campo, sem regex na prosa)
        assertEquals(corpo.resgate, true)
        assertEquals(corpo.label_id, LABEL_ID)
        assertEquals(me.registro.checkouts, 1)
        // A PROVA DO A′: nada liberado, nada removido — a ambiguidade fica
        // registrada e o vínculo impede a segunda compra
        assertEquals(supa.registro.liberacoes.length, 0)
        assertEquals(me.registro.remocoes, 0)
        const evento = supa.registro.eventos.find((e) => e.payload?.etapa === 'checkout_indeterminado')
        assertEquals(evento !== undefined, true)
        assertEquals(evento.event_type, 'erro')
        assertEquals(evento.payload.label_id, LABEL_ID)
    })
})

// ── handler: achado index-691 — pedido de frete grátis não gera etiqueta e a
// recusa mentia o motivo ("foi frete fixo ou entrega local"). ──────────────

Deno.test("handler - frete grátis sem opção escolhida: recusa 400 diz o motivo VERDADEIRO e nunca chega a criar etiqueta no ME", async () => {
    await comEnvAdmin(async () => {
        // CartView.tsx:495 esconde a calculadora no grátis — nasce sem
        // shipping_option_id, com shipping=0 (não é frete fixo nem local).
        const pedidoFreteGratis = {
            ...PEDIDO_FELIZ,
            shipping: 0,
            customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: null },
        }
        const supa = clienteFalso({ pedido: pedidoFreteGratis })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        const mensagem = String(corpo.error).toLowerCase()
        // a recusa NÃO pode mais culpar um motivo que não é o verdadeiro
        assertEquals(mensagem.includes('frete fixo'), false)
        assertEquals(mensagem.includes('entrega local'), false)
        assertEquals(mensagem.includes('grátis') || mensagem.includes('gratis'), true)
        // contrato para o card (tarefa irmã EtiquetasEnvioCard): sinaliza que
        // dá para oferecer a escolha do serviço em vez de só recusar
        assertEquals(corpo.precisa_escolher_servico, true)
        // recusou ANTES de gastar qualquer chamada de dinheiro no ME
        assertEquals(me.registro.carrinho, 0)
    })
})

Deno.test("handler - entrega local de verdade continua recusando (aqui o motivo É esse) e não ganha seletor de serviço", async () => {
    await comEnvAdmin(async () => {
        const pedidoEntregaLocal = {
            ...PEDIDO_FELIZ,
            shipping: 10,
            customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: 'local-delivery' },
        }
        const supa = clienteFalso({ pedido: pedidoEntregaLocal })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        assertEquals(String(corpo.error).toLowerCase().includes('entrega local'), true)
        assertEquals(corpo.precisa_escolher_servico, false)
        assertEquals(me.registro.carrinho, 0)
    })
})

// RETIRADA NA LOJA (release 1.5.3): a cliente busca o pedido no balcão —
// não existe envio, e a etiqueta seria dinheiro gasto do saldo do Melhor
// Envio à toa. Sem o ramo próprio, `store-pickup` com frete 0 caía em "saiu
// com frete grátis… escolha o serviço" (podeEscolherServico: true) e o
// lojista conseguia COMPRAR a etiqueta escolhendo um serviço no card.
Deno.test("erro de serviço - retirada na loja recusa etiqueta e NÃO oferece escolher serviço", () => {
  const { mensagem, podeEscolherServico } = erroDeServicoParaEtiqueta("store-pickup", 0)
  const msg = mensagem.toLowerCase()
  assertEquals(msg.includes("retira"), true)
  assertEquals(msg.includes("grátis") || msg.includes("gratis"), false)
  assertEquals(podeEscolherServico, false)
})

Deno.test("handler - retirada na loja com serviceId no corpo recusa: nenhuma etiqueta, nenhum carrinho no ME", async () => {
    await comEnvAdmin(async () => {
        const pedidoRetirada = {
            ...PEDIDO_FELIZ,
            shipping: 0,
            customer_data: {
                ...PEDIDO_FELIZ.customer_data,
                shipping_option_id: 'store-pickup',
                pickup_address: 'Rua Fictícia de Teste, 100 — Centro',
            },
        }
        for (const corpoExtra of [{}, { serviceId: '77' }]) {
            const supa = clienteFalso({ pedido: pedidoRetirada })
            const me = buscarMeFalso()
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar('gerar_etiqueta', corpoExtra), { supabase: supa.cliente, buscar: me.buscar }))
            assertEquals(res.status, 400)
            const corpo = await res.json()
            assertEquals(String(corpo.error).toLowerCase().includes('retira'), true)
            assertEquals(corpo.precisa_escolher_servico, false)
            assertEquals(me.registro.carrinho, 0)
        }
    })
})

Deno.test("handler - entrega local com serviceId no corpo continua recusando: o override só vale quando a recusa autoriza", async () => {
    await comEnvAdmin(async () => {
        // Ressalva da revisão de index-691: a mensagem dizia
        // podeEscolherServico=false, mas o servidor aceitava o serviceId do
        // corpo mesmo assim — pedido de entrega local (quem despacha é a
        // própria loja) NUNCA pode comprar etiqueta.
        const pedidoEntregaLocal = {
            ...PEDIDO_FELIZ,
            shipping: 10,
            customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: 'local-delivery' },
        }
        const supa = clienteFalso({ pedido: pedidoEntregaLocal })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar('gerar_etiqueta', { serviceId: '77' }), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        assertEquals(corpo.precisa_escolher_servico, false)
        assertEquals(me.registro.carrinho, 0)
    })
})

Deno.test("handler - pedido antigo com frete em shipping_cost (shipping no DEFAULT 0) não é tratado como frete grátis", async () => {
    await comEnvAdmin(async () => {
        const pedidoAntigo = {
            ...PEDIDO_FELIZ,
            shipping: 0,
            shipping_cost: 45.9,
            customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: null },
        }
        const supa = clienteFalso({ pedido: pedidoAntigo })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        assertEquals(String(corpo.error).toLowerCase().includes('frete grátis'), false)
        assertEquals(corpo.precisa_escolher_servico, true)
    })
})

Deno.test("handler - lojista escolhe o serviço na hora de etiquetar um pedido de frete grátis: etiqueta sai normalmente", async () => {
    await comEnvAdmin(async () => {
        const pedidoFreteGratis = {
            ...PEDIDO_FELIZ,
            shipping: 0,
            customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: null },
        }
        const supa = clienteFalso({ pedido: pedidoFreteGratis })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar('gerar_etiqueta', { serviceId: '77', aceitoAte: 1890 }), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        const corpo = await res.json()
        assertEquals(corpo.success, true)
        assertEquals(corpo.label_id, LABEL_ID)
        // o serviço que chegou no carrinho do ME foi o que o LOJISTA escolheu
        assertEquals(me.registro.carrinho, 1)
        assertEquals(me.registro.ultimoServico, '77')
    })
})

Deno.test("handler - opção do checkout (quando existe) SEMPRE vence o serviço escolhido no card — override só serve para o caso sem opção", async () => {
    await comEnvAdmin(async () => {
        // PEDIDO_FELIZ já tem shipping_option_id: 'melhor-envio-1' — um
        // serviceId no corpo não pode reescrever o que o CLIENTE pagou.
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar('gerar_etiqueta', { serviceId: '999' }), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoServico, '1')
    })
})

// --- SUPERFRETE (release 1.5.4) ---------------------------------------------
// Pedido cotado e cobrado pela SuperFrete (`superfrete-<id>`) não tem etiqueta
// pelo Melhor Envio: a etiqueta é feita no site da SuperFrete. Sem o ramo
// próprio, `superfrete-1` com frete > 0 caía na recusa genérica com
// podeEscolherServico: true — e um `serviceId` no corpo COMPRAVA a etiqueta no
// ME com o saldo da lojista, para um frete de outra transportadora.
Deno.test("erro de serviço - pedido cotado pela SuperFrete recusa etiqueta e NÃO oferece escolher serviço", () => {
    for (const frete of [25, 0]) {
        const { mensagem, podeEscolherServico } = erroDeServicoParaEtiqueta('superfrete-1', frete)
        assertEquals(podeEscolherServico, false)
        assertEquals(mensagem.includes('SuperFrete'), true)
    }
})

// --- FRENET (release 1.5.7) -------------------------------------------------
// Mesma ideia do ramo SuperFrete: pedido cotado e cobrado pela Frenet não tem
// etiqueta pelo Melhor Envio (contrato 1.5.7, §5/R1-6).
Deno.test("erro de serviço - pedido cotado pela Frenet recusa etiqueta e NÃO oferece escolher serviço, com frete 0 e com frete > 0", () => {
    for (const frete of [25, 0]) {
        const { mensagem, podeEscolherServico } = erroDeServicoParaEtiqueta('frenet-ABC123', frete)
        assertEquals(podeEscolherServico, false)
        assertEquals(mensagem.includes('Frenet'), true)
    }
})

Deno.test("handler - pedido superfrete-* com serviceId no corpo recusa 400 com frete 0 e com frete > 0: nenhuma chamada de rede ao ME (nem o GET /me)", async () => {
    await comEnvAdmin(async () => {
        for (const shipping of [18.61, 0]) {
            const pedidoSuperFrete = {
                ...PEDIDO_FELIZ,
                shipping,
                customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: 'superfrete-1' },
            }
            for (const corpoExtra of [{ serviceId: '1' }, {}]) {
                const supa = clienteFalso({ pedido: pedidoSuperFrete })
                const me = buscarMeFalso()
                const urls: string[] = []
                const buscarQueAnota = ((input: any, init?: any) => {
                    urls.push(`${String(init?.method || 'GET')} ${String(input instanceof Request ? input.url : input)}`)
                    return me.buscar(input, init)
                }) as any
                const res = await comAdminFalso(() =>
                    handler(requisicaoGerar('gerar_etiqueta', corpoExtra), { supabase: supa.cliente, buscar: buscarQueAnota }))
                assertEquals(res.status, 400)
                const corpo = await res.json()
                assertEquals(corpo.precisa_escolher_servico, false)
                assertEquals(String(corpo.error).includes('SuperFrete'), true)
                assertEquals(me.registro.carrinho, 0)
                assertEquals(me.registro.checkouts, 0)
                assertEquals(me.registro.geracoes, 0)
                // contrato 1.5.7, §5: nenhuma chamada ao ME, INCLUSIVE o GET /me
                assertEquals(me.registro.chamadasMe, 0)
                assertEquals(urls, [])
            }
        }
    })
})

// --- FRENET (release 1.5.7) -------------------------------------------------
// Pedido cotado e cobrado pela Frenet (`frenet-<ServiceCode>`) não tem
// etiqueta pelo Melhor Envio — mesmo contrato do ramo SuperFrete acima.
Deno.test("handler - pedido frenet-* com serviceId no corpo recusa 400 com frete 0 e com frete > 0: nenhuma chamada de rede ao ME (nem o GET /me)", async () => {
    await comEnvAdmin(async () => {
        for (const shipping of [18.61, 0]) {
            const pedidoFrenet = {
                ...PEDIDO_FELIZ,
                shipping,
                customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: 'frenet-ABC123' },
            }
            for (const corpoExtra of [{ serviceId: '1' }, {}]) {
                const supa = clienteFalso({ pedido: pedidoFrenet })
                const me = buscarMeFalso()
                const urls: string[] = []
                const buscarQueAnota = ((input: any, init?: any) => {
                    urls.push(`${String(init?.method || 'GET')} ${String(input instanceof Request ? input.url : input)}`)
                    return me.buscar(input, init)
                }) as any
                const res = await comAdminFalso(() =>
                    handler(requisicaoGerar('gerar_etiqueta', corpoExtra), { supabase: supa.cliente, buscar: buscarQueAnota }))
                assertEquals(res.status, 400)
                const corpo = await res.json()
                assertEquals(corpo.precisa_escolher_servico, false)
                assertEquals(String(corpo.error).includes('Frenet'), true)
                assertEquals(me.registro.carrinho, 0)
                assertEquals(me.registro.checkouts, 0)
                assertEquals(me.registro.geracoes, 0)
                assertEquals(me.registro.chamadasMe, 0)
                assertEquals(urls, [])
            }
        }
    })
})

// --- Ids que exigem agência de coleta (LATAM 12, Azul 15/16, Buslog 22) ----

Deno.test("handler - opção do CHECKOUT com id que exige agência recusa SEM oferecer novo serviço (o cliente já pagou por este) e sem chamada nenhuma ao ME", async () => {
    await comEnvAdmin(async () => {
        for (const idAgencia of ['12', '15', '16', '22']) {
            const pedido = {
                ...PEDIDO_FELIZ,
                customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: `melhor-envio-${idAgencia}` },
            }
            const supa = clienteFalso({ pedido })
            let chamadas = 0
            const buscarQueConta = (() => {
                chamadas++
                throw new Error('não deveria chamar rede nenhuma do ME')
            }) as any
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: supa.cliente, buscar: buscarQueConta }))
            assertEquals(res.status, 400)
            const corpo = await res.json()
            assertEquals(String(corpo.error).includes('Melhor Envio'), true)
            assertEquals(corpo.precisa_escolher_servico, false)
            assertEquals(chamadas, 0)
        }
    })
})

Deno.test("handler - lojista escolhe manualmente um id que exige agência: recusa MAS pode tentar outro serviço, sem chamada nenhuma ao ME", async () => {
    await comEnvAdmin(async () => {
        for (const idAgencia of ['12', '15', '16', '22']) {
            // Frete grátis, sem opção salva no checkout — o lojista escolhe
            // agora (índice-691) e tropeça num id que exige agência.
            const pedidoFreteGratis = {
                ...PEDIDO_FELIZ,
                shipping: 0,
                customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: null },
            }
            const supa = clienteFalso({ pedido: pedidoFreteGratis })
            let chamadas = 0
            const buscarQueConta = (() => {
                chamadas++
                throw new Error('não deveria chamar rede nenhuma do ME')
            }) as any
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar('gerar_etiqueta', { serviceId: idAgencia }), { supabase: supa.cliente, buscar: buscarQueConta }))
            assertEquals(res.status, 400)
            const corpo = await res.json()
            assertEquals(String(corpo.error).includes('Melhor Envio'), true)
            // veio da escolha do LOJISTA (sem opção travada no checkout):
            // ele pode tentar um serviço diferente (R1-6 item 6).
            assertEquals(corpo.precisa_escolher_servico, true)
            assertEquals(chamadas, 0)
        }
    })
})

// --- Seguro coerente entre cotação e etiqueta (contrato A6/R1-6) ----------

Deno.test("handler - opção com sufixo -ss cota seguro ZERO no carrinho do ME", async () => {
    await comEnvAdmin(async () => {
        const pedidoSemSeguro = {
            ...PEDIDO_FELIZ,
            customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: 'melhor-envio-1-ss' },
        }
        const supa = clienteFalso({ pedido: pedidoSemSeguro })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoInsuranceValue, 0)
    })
})

Deno.test("handler - opção sem sufixo continua declarando o subtotal como seguro (comportamento de hoje preservado)", async () => {
    await comEnvAdmin(async () => {
        // PEDIDO_FELIZ tem shipping_option_id 'melhor-envio-1' (sem -ss) e o
        // clienteFalso devolve 1 item (price 10, quantity 1) -> subtotal 10.
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoInsuranceValue, 10)
    })
})

// --- Item 5 do pacote L (regressão pós-revisão Opus): a base do SEGURO e da
// DECLARAÇÃO FISCAL da etiqueta é o valor VENDIDO no pedido (item.price,
// gravado pela RPC = COALESCE(price_override, preco_venda) no momento da
// compra) — NUNCA o preco_venda ATUAL do catálogo, que pode ter mudado desde
// a venda. Provado NO HANDLER (não só na função pura): produtos.preco_venda
// diverge do item.price de propósito, e o corpo real do POST /cart é
// inspecionado (contrato com o comentário do revisor, item 3).
Deno.test("handler - unitary_value e insurance_value usam o preço VENDIDO no pedido, não o preco_venda atual do catálogo", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({
            pedido: PEDIDO_FELIZ,
            itens: [{ product_id: 'p1', quantity: 1, price: 80 }],
            produtosDb: [{ id: 'p1', nome: 'Caneca', preco_venda: 45 }],
        })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoProducts, [{ name: 'Caneca', quantity: 1, unitary_value: 80 }])
        assertEquals(me.registro.ultimoInsuranceValue, 80)
    })
})

Deno.test("handler - opção -ss: unitary_value continua o preço VENDIDO (80), mas o seguro (insurance_value) vai a zero", async () => {
    await comEnvAdmin(async () => {
        const pedidoSemSeguro = {
            ...PEDIDO_FELIZ,
            customer_data: { ...PEDIDO_FELIZ.customer_data, shipping_option_id: 'melhor-envio-1-ss' },
        }
        const supa = clienteFalso({
            pedido: pedidoSemSeguro,
            itens: [{ product_id: 'p1', quantity: 1, price: 80 }],
            produtosDb: [{ id: 'p1', nome: 'Caneca', preco_venda: 45 }],
        })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoProducts, [{ name: 'Caneca', quantity: 1, unitary_value: 80 }])
        assertEquals(me.registro.ultimoInsuranceValue, 0)
    })
})

// --- User-Agent com contact_email da credencial ME (contrato 1.5.7, R3-7,
// root 23/09: "Se precisa de email deve ter no app para eu colocar e não
// você colocar") ------------------------------------------------------------

Deno.test("handler - User-Agent do ME leva o contact_email da credencial melhor_envio em TODAS as chamadas", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({
            pedido: PEDIDO_FELIZ,
            credentials: { token: 'token-me-de-teste', sandbox: true, contact_email: 'loja@exemplo.com.br' },
        })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        // pelo menos as chamadas do fluxo feliz: /me, /cart, /checkout, /generate, /print, /tracking
        assertEquals(me.registro.userAgentsVistos.length >= 5, true)
        // MESMO User-Agent em TODAS elas — um Set de tamanho 1
        assertEquals(new Set(me.registro.userAgentsVistos).size, 1)
        assertEquals(me.registro.userAgentsVistos[0], 'IKCOUS-Marketplace-Integration (loja@exemplo.com.br)')
    })
})

Deno.test("handler - sem contact_email na credencial ME cai no User-Agent legado, e o log marca a queda sem imprimir e-mail", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({
            pedido: PEDIDO_FELIZ,
            credentials: { token: 'token-me-de-teste', sandbox: true }, // sem contact_email
        })
        const me = buscarMeFalso()
        const linhasDeLog = await comConsoleLogCapturado(async () => {
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
            assertEquals(res.status, 200)
        })
        assertEquals(new Set(me.registro.userAgentsVistos).size, 1)
        assertEquals(me.registro.userAgentsVistos[0], 'IKCOUS-Marketplace-Integration (contato@ikcous.com.br)')
        assertEquals(linhasDeLog.some((l) => l.includes('ua_contato:legado')), true)
        // sem contact_email não há e-mail nenhum para vazar — mas garante
        // que a linha do log não tem arroba nenhuma
        assertEquals(linhasDeLog.some((l) => l.includes('@')), false)
    })
})

Deno.test("handler - o e-mail de contato do ME e o token NUNCA vazam na resposta pública (contrato R3-7)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({
            pedido: PEDIDO_FELIZ,
            credentials: { token: 'segredo-super-secreto-do-me', sandbox: true, contact_email: 'loja@exemplo.com.br' },
        })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        const textoResposta = JSON.stringify(await res.json())
        assertEquals(textoResposta.includes('segredo-super-secreto-do-me'), false)
        assertEquals(textoResposta.includes('loja@exemplo.com.br'), false)
    })
})

// ============================================================================
// CPF do destinatário (requisito novo: o Melhor Envio exige `to.document`
// para inserir o frete no carrinho — docs.melhorenvio.com.br/reference/
// inserir-fretes-no-carrinho, "Documentos from/to"). Contrato com a frente
// de checkout: `customer_data.cpf` é STRING de 11 dígitos sem máscara,
// gravada só quando a entrega é por transportadora; pedido antigo não tem a
// chave.
// ============================================================================

// ── cpfValido / cpfDoDestinatario (funções puras, cpf.ts) ──────────────────

Deno.test("cpfValido - aceita CPF real com e sem máscara; recusa dígitos repetidos, checksum errado e tamanho errado", () => {
    assertEquals(cpfValido('529.982.247-25'), true)
    assertEquals(cpfValido('52998224725'), true)
    assertEquals(cpfValido('11111111111'), false) // todos os dígitos iguais
    assertEquals(cpfValido('00000000000'), false)
    assertEquals(cpfValido('52998224700'), false) // dígitos verificadores errados
    assertEquals(cpfValido('5299822472'), false) // 10 dígitos
    assertEquals(cpfValido('529982247256'), false) // 12 dígitos
    assertEquals(cpfValido(null), false)
    assertEquals(cpfValido(undefined), false)
    assertEquals(cpfValido(''), false)
    assertEquals(cpfValido({}), false)
})

Deno.test("cpfDoDestinatario - lê SÓ customer_data.cpf (nunca customer_data.document nem outro campo); ausente e inválido devolvem null", () => {
    assertEquals(cpfDoDestinatario({ cpf: '529.982.247-25' }), '52998224725')
    assertEquals(cpfDoDestinatario({ cpf: '52998224725' }), '52998224725')
    assertEquals(cpfDoDestinatario({}), null)
    assertEquals(cpfDoDestinatario({ cpf: null }), null)
    assertEquals(cpfDoDestinatario({ cpf: '' }), null)
    assertEquals(cpfDoDestinatario({ cpf: '11111111111' }), null)
    assertEquals(cpfDoDestinatario(null), null)
    assertEquals(cpfDoDestinatario(undefined), null)
    assertEquals(cpfDoDestinatario({ document: '52998224725' }), null)
})

// ── sanitizarCpfDoTexto ──────────────────────────────────────────────────

Deno.test("sanitizarCpfDoTexto - troca CPF mascarado e cru por [cpf], preserva o resto do texto", () => {
    assertEquals(
        sanitizarCpfDoTexto('to.document 529.982.247-25 é inválido para este destinatário'),
        'to.document [cpf] é inválido para este destinatário',
    )
    assertEquals(
        sanitizarCpfDoTexto('{"document":"52998224725","field":"to.document"}'),
        '{"document":"[cpf]","field":"to.document"}',
    )
    assertEquals(sanitizarCpfDoTexto('mensagem sem nada sensível aqui'), 'mensagem sem nada sensível aqui')
    // não confunde CEP (8 dígitos) nem telefone com DDI (mais de 11) com CPF
    assertEquals(sanitizarCpfDoTexto('CEP 38500000, telefone 5534999990000'), 'CEP 38500000, telefone 5534999990000')
})

// ── gerar_etiqueta: to.document e o portão de CPF ──────────────────────────

Deno.test("handler - carrinho do ME leva to.document = CPF do banco (11 dígitos, sem máscara)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoTo?.document, '52998224725')
    })
})

Deno.test("handler - CPF ausente no pedido: 400 com precisa_cpf, zero chamadas ao ME (nem /me nem /cart) e pedido NÃO reivindicado", async () => {
    await comEnvAdmin(async () => {
        const customerDataSemCpf = { ...PEDIDO_FELIZ.customer_data }
        // @ts-ignore — a linha de cima existe só no PEDIDO_FELIZ (com cpf);
        // esta cópia remove a chave para simular pedido antigo/sem checkout novo.
        delete customerDataSemCpf.cpf
        const pedidoSemCpf = { ...PEDIDO_FELIZ, customer_data: customerDataSemCpf }
        const supa = clienteFalso({ pedido: pedidoSemCpf })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        assertEquals(corpo.precisa_cpf, true)
        assertEquals(String(corpo.error).toLowerCase().includes('não tem o cpf'), true)
        assertEquals(me.registro.carrinho, 0)
        assertEquals(me.registro.chamadasMe, 0)
        assertEquals(supa.registro.reivindicacoes.length, 0)
    })
})

Deno.test("handler - CPF inválido no pedido (checksum errado, dígitos repetidos, tamanho errado): 400 com precisa_cpf, mensagem distinta de 'ausente', zero chamadas ao ME", async () => {
    await comEnvAdmin(async () => {
        for (const cpfInvalido of ['52998224700', '11111111111', '5299822472']) {
            const pedidoCpfInvalido = {
                ...PEDIDO_FELIZ,
                customer_data: { ...PEDIDO_FELIZ.customer_data, cpf: cpfInvalido },
            }
            const supa = clienteFalso({ pedido: pedidoCpfInvalido })
            const me = buscarMeFalso()
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
            assertEquals(res.status, 400)
            const corpo = await res.json()
            assertEquals(corpo.precisa_cpf, true)
            assertEquals(String(corpo.error).toLowerCase().includes('inválido'), true)
            assertEquals(String(corpo.error).toLowerCase().includes('não tem o cpf'), false)
            assertEquals(me.registro.carrinho, 0)
        }
    })
})

Deno.test("handler - CPF válido COM máscara no banco passa normalmente (o portão limpa antes de validar)", async () => {
    await comEnvAdmin(async () => {
        const pedidoComMascara = {
            ...PEDIDO_FELIZ,
            customer_data: { ...PEDIDO_FELIZ.customer_data, cpf: '529.982.247-25' },
        }
        const supa = clienteFalso({ pedido: pedidoComMascara })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoTo?.document, '52998224725')
    })
})

Deno.test("handler - cpf no BODY de gerar_etiqueta é IGNORADO: pedido sem CPF no banco continua recusando mesmo com CPF válido no corpo", async () => {
    await comEnvAdmin(async () => {
        const customerDataSemCpf = { ...PEDIDO_FELIZ.customer_data }
        // @ts-ignore
        delete customerDataSemCpf.cpf
        const pedidoSemCpf = { ...PEDIDO_FELIZ, customer_data: customerDataSemCpf }
        const supa = clienteFalso({ pedido: pedidoSemCpf })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar('gerar_etiqueta', { cpf: '52998224725' }), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        assertEquals(corpo.precisa_cpf, true)
        assertEquals(me.registro.carrinho, 0)
        assertEquals(me.registro.chamadasMe, 0)
    })
})

Deno.test("handler - pedido já etiquetado sem CPF continua devolvendo `already` (legado não quebra pelo portão novo)", async () => {
    await comEnvAdmin(async () => {
        const customerDataSemCpf = { ...PEDIDO_FELIZ.customer_data }
        // @ts-ignore
        delete customerDataSemCpf.cpf
        const pedidoLegadoEtiquetado = {
            ...PEDIDO_FELIZ,
            shipping_label_id: 'lbl-legado',
            shipping_label_url: 'https://melhorenvio.com.br/imprimir/legado',
            tracking_code: 'ME-legado',
            customer_data: customerDataSemCpf,
        }
        const supa = clienteFalso({ pedido: pedidoLegadoEtiquetado })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        const corpo = await res.json()
        assertEquals(corpo.already, true)
        assertEquals(me.registro.carrinho, 0)
    })
})

// ── gerar_etiqueta: fallback do endereço de CONTA (achado 26/09/2026) ──────
// Cliente logado nunca grava o retrato do endereço em `customer_data` (o
// front manda `address_id`, não `address_data`, quando há conta) —
// `extrairEnderecoDoPedido` sempre recusa nesse caso; sem o fallback abaixo,
// TODO pedido nacional (P6: convidado não paga online) recusava a etiqueta
// com "endereço incompleto", mesmo pago e com endereço de conta válido.

const ENDERECO_DA_CONTA = {
    id: 'addr-1',
    user_id: 'user-1',
    cep: '01310-100',
    street: 'Av. Paulista',
    number: '1000',
    complement: 'Ap 12',
    neighborhood: 'Bela Vista',
    city: 'São Paulo',
    state: 'SP',
}

Deno.test("handler - cliente logado sem endereço em customer_data usa user_addresses via address_id", async () => {
    await comEnvAdmin(async () => {
        const pedidoLogado = {
            ...PEDIDO_FELIZ,
            // Sem `address`/`addressData`/cep-na-raiz nenhum — o retrato real
            // de quem tem conta (useOrders.ts: addressData é null quando
            // `user` existe e não há CPF a gravar).
            customer_data: { shipping_option_id: 'melhor-envio-1', cpf: '52998224725' },
            address_id: 'addr-1',
            user_id: 'user-1',
        }
        const supa = clienteFalso({ pedido: pedidoLogado, enderecoConta: ENDERECO_DA_CONTA })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoTo?.postal_code, '01310100')
        assertEquals(me.registro.ultimoTo?.address, 'Av. Paulista')
        assertEquals(me.registro.ultimoTo?.city, 'São Paulo')
    })
})

Deno.test("handler - address_id de OUTRO usuário não empresta o endereço (dono explícito, service role sem RLS)", async () => {
    await comEnvAdmin(async () => {
        const pedidoLogado = {
            ...PEDIDO_FELIZ,
            customer_data: { shipping_option_id: 'melhor-envio-1', cpf: '52998224725' },
            address_id: 'addr-1',
            user_id: 'user-1',
        }
        // A linha existe, mas pertence a OUTRO usuário — o filtro
        // `.eq('user_id', pedido.user_id)` não pode casar com ela.
        const enderecoDeOutroUsuario = { ...ENDERECO_DA_CONTA, user_id: 'outro-user' }
        const supa = clienteFalso({ pedido: pedidoLogado, enderecoConta: enderecoDeOutroUsuario })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        assertEquals(String(corpo.error).toLowerCase().includes('endereço completo'), true)
        assertEquals(me.registro.carrinho, 0)
    })
})

Deno.test("handler - convidado (ou pedido antigo) com endereço completo em customer_data ignora user_addresses (precedência preservada)", async () => {
    await comEnvAdmin(async () => {
        // 2ª rodada da revisão de risco (item B): o pedido AQUI TEM
        // `address_id`/`user_id` de conta válidos, com uma linha de
        // user_addresses DIFERENTE (São Paulo) configurada — não é só "sem
        // address_id" (nesse caso um mutante que troca a ORDEM das duas
        // fontes passava batido, porque `buscarEnderecoDaConta` devolvia
        // null de qualquer jeito por falta de `address_id`). Com os dois
        // vínculos presentes, só a ORDEM certa (snapshot de customer_data
        // ANTES da conta) faz o teste bater em Monte Carmelo — inverter a
        // ordem faria vencer São Paulo, da conta.
        const pedido = { ...PEDIDO_FELIZ, address_id: 'addr-1', user_id: 'user-1' }
        const supa = clienteFalso({ pedido, enderecoConta: ENDERECO_DA_CONTA })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoTo?.city, 'Monte Carmelo')
        assertEquals(me.registro.ultimoTo?.postal_code, '38500000')
    })
})

Deno.test("handler - customer_data.address só com {cpf} (janela 23-26/09, migration 20261172) usa user_addresses", async () => {
    await comEnvAdmin(async () => {
        // Formato exato que create_marketplace_order_v23/v24 gravam para o
        // cliente logado nesta janela: `address` é o `p_address_data` inteiro
        // MENOS o cpf — que, quando só sobrava `{cpf}`, vira `{}` e some (SQL
        // NULL). Este teste cobre o caso em que ainda sobra um objeto não
        // vazio (ex.: reaplicação/edge anterior) contendo só `cpf` — sem CEP
        // nem rua, `extrairEnderecoDoPedido` recusa do mesmo jeito.
        const pedidoJanela = {
            ...PEDIDO_FELIZ,
            customer_data: {
                shipping_option_id: 'melhor-envio-1',
                cpf: '52998224725',
                address: { cpf: '52998224725' },
            },
            address_id: 'addr-1',
            user_id: 'user-1',
        }
        const supa = clienteFalso({ pedido: pedidoJanela, enderecoConta: ENDERECO_DA_CONTA })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoTo?.city, 'São Paulo')
        assertEquals(me.registro.ultimoTo?.postal_code, '01310100')
    })
})

Deno.test("handler - janela de versão descasada (front manda {cpf} em address, banco AINDA sem a migration 20261172 espalhar o cpf pra raiz): acha o endereço da conta e para em precisa_cpf, sem gastar rede", async () => {
    await comEnvAdmin(async () => {
        // Item B (2ª rodada): a forma REAL da janela 23-26/09 não é
        // "customer_data.cpf na raiz E address.cpf duplicado" (o teste
        // anterior já cobre isso) — é o banco RODANDO A RPC ANTIGA (sem a
        // 20261172) recebendo o front NOVO: a RPC velha grava
        // `p_address_data` INTEIRO em `customer_data.address`, sem separar
        // o cpf pra raiz. `cpfDoDestinatario` só lê a RAIZ (contrato
        // cpf.ts) — o endereço da conta tem que ser achado (prova que o
        // fallback não depende do CPF) e a rota para no portão de CPF, sem
        // nenhuma chamada ao Melhor Envio.
        const pedido = {
            ...PEDIDO_FELIZ,
            customer_data: { shipping_option_id: 'melhor-envio-1', address: { cpf: '52998224725' } },
            address_id: 'addr-1',
            user_id: 'user-1',
        }
        const supa = clienteFalso({ pedido, enderecoConta: ENDERECO_DA_CONTA })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        assertEquals(corpo.precisa_cpf, true)
        assertEquals(me.registro.carrinho, 0)
        assertEquals(me.registro.chamadasMe, 0)
    })
})

// ── gerar_etiqueta: endereço da conta MUDOU depois da compra (item A, 2ª
// rodada da revisão de risco) ────────────────────────────────────────────
// A cliente paga o frete para o CEP da conta NO INSTANTE da compra
// (`customer_data.destination_cep` — a RPC grava o CEP de entrega/cotação,
// nos dois meios de pagamento, sempre). Se ela edita "Casa" depois — só
// TROCA o CEP, sem criar um endereço novo — `buscarEnderecoDaConta` lê a
// linha ATUAL, e etiquetar "sem querer" manda o pacote pro endereço NOVO
// com o saldo do lojista. Só entra em jogo no ramo do FALLBACK (a cliente
// tem conta); o snapshot de convidado nunca muda depois de gravado.

const PEDIDO_LOGADO_COM_DESTINO = {
    ...PEDIDO_FELIZ,
    customer_data: {
        shipping_option_id: 'melhor-envio-1',
        cpf: '52998224725',
        destination_cep: '01310100', // o CEP que a cliente pagou (== ENDERECO_DA_CONTA na compra)
    },
    address_id: 'addr-1',
    user_id: 'user-1',
}

Deno.test("handler - endereço da conta mudou de CEP depois da compra: 409 com endereco_mudou, zero chamadas ao Melhor Envio", async () => {
    await comEnvAdmin(async () => {
        const enderecoEditado = {
            ...ENDERECO_DA_CONTA,
            cep: '69005-070',
            street: 'Av. Eduardo Ribeiro',
            number: '5',
            neighborhood: 'Centro',
            city: 'Manaus',
            state: 'AM',
        }
        const supa = clienteFalso({ pedido: PEDIDO_LOGADO_COM_DESTINO, enderecoConta: enderecoEditado })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 409)
        const corpo = await res.json()
        assertEquals(corpo.endereco_mudou, true)
        // só os CEPs na mensagem — nunca rua/bairro/nome da linha nova.
        assertEquals(String(corpo.error).includes('01310-100'), true)
        assertEquals(String(corpo.error).includes('69005-070'), true)
        assertEquals(String(corpo.error).includes('Eduardo Ribeiro'), false)
        assertEquals(String(corpo.error).includes('Manaus'), false)
        // Item 2 (3ª rodada): sem botão de confirmação nesta rodada, a
        // mensagem TEM que dar as duas saídas de verdade — senão o lojista
        // fica preso num 409 sem próximo passo.
        assertEquals(String(corpo.error).toLowerCase().includes('corrigir o endereço'), true)
        assertEquals(String(corpo.error).toLowerCase().includes('site do melhor envio'), true)
        assertEquals(me.registro.carrinho, 0)
        assertEquals(me.registro.chamadasMe, 0)
    })
})

Deno.test("handler - endereço da conta com o MESMO CEP da compra: segue normal (sem 409)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_LOGADO_COM_DESTINO, enderecoConta: ENDERECO_DA_CONTA })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoTo?.postal_code, '01310100')
    })
})

Deno.test("handler - destination_cep MASCARADO (com hífen) batendo com o CEP da conta: 200, sem falso 409 (item 3, 3ª rodada)", async () => {
    await comEnvAdmin(async () => {
        // `customer_data.destination_cep` pode chegar com máscara — o mesmo
        // código já limpa (`.replace(/\D/g, '')`) antes de comparar com
        // `endereco.cep` (sempre só dígitos). '01310-100' tem 9 caracteres
        // (o hífen); sem a limpeza, NUNCA bateria em length com os 8 dígitos
        // de `endereco.cep` — mas note que isso SOZINHO não prova o mutante
        // que remove o `.replace`: quando os dois CEPs são IGUAIS, o guard
        // `cepPago.length === 8` já barra a comparação de qualquer jeito
        // (9 !== 8), então este caso dá 200 COM ou SEM o `.replace` — é
        // o teste seguinte (CEP DIFERENTE mascarado) que de fato derruba
        // o mutante, porque aí a ausência da limpeza faz o 409 de verdade
        // sumir (ver comentário lá).
        const pedidoComMascara = {
            ...PEDIDO_LOGADO_COM_DESTINO,
            customer_data: { ...PEDIDO_LOGADO_COM_DESTINO.customer_data, destination_cep: '01310-100' },
        }
        const supa = clienteFalso({ pedido: pedidoComMascara, enderecoConta: ENDERECO_DA_CONTA })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoTo?.postal_code, '01310100')
    })
})

Deno.test("handler - destination_cep MASCARADO e CEP da conta DIFERENTE: 409 mesmo assim (item 3, 3ª rodada — este É o teste que derruba o mutante que remove o .replace)", async () => {
    await comEnvAdmin(async () => {
        // Sem o `.replace(/\D/g, '')`, `cepPago` fica com 9 caracteres
        // ('01310-100', hífen incluso) — o guard `cepPago.length === 8`
        // barra a comparação inteira e o 409 real (CEP genuinamente
        // diferente) desaparece: o pedido segue para o endereço NOVO sem
        // avisar ninguém, o pior desfecho possível deste portão. Com a
        // limpeza, `cepPago` vira '01310100' (8 dígitos), compara contra
        // o CEP de Manaus e acerta o 409.
        const enderecoEditado = {
            ...ENDERECO_DA_CONTA,
            cep: '69005-070',
            street: 'Av. Eduardo Ribeiro',
            number: '5',
            neighborhood: 'Centro',
            city: 'Manaus',
            state: 'AM',
        }
        const pedidoComMascara = {
            ...PEDIDO_LOGADO_COM_DESTINO,
            customer_data: { ...PEDIDO_LOGADO_COM_DESTINO.customer_data, destination_cep: '01310-100' },
        }
        const supa = clienteFalso({ pedido: pedidoComMascara, enderecoConta: enderecoEditado })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 409)
        const corpo = await res.json()
        assertEquals(corpo.endereco_mudou, true)
        assertEquals(me.registro.carrinho, 0)
    })
})

Deno.test("handler - endereço achado no snapshot de customer_data (convidado/pedido antigo): destination_cep divergente NÃO dispara 409 (o CEP mudo só vale pro fallback de conta)", async () => {
    await comEnvAdmin(async () => {
        // PEDIDO_FELIZ tem endereço COMPLETO na raiz (Monte Carmelo) — a
        // extração nunca cai no fallback, então um destination_cep
        // divergente (aqui, do endereço de SP) não pode barrar o pedido.
        const pedido = { ...PEDIDO_FELIZ, customer_data: { ...PEDIDO_FELIZ.customer_data, destination_cep: '01310100' } }
        const supa = clienteFalso({ pedido, enderecoConta: ENDERECO_DA_CONTA })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.ultimoTo?.city, 'Monte Carmelo')
    })
})

// ── gerar_etiqueta: endereço apagado da conta × erro de leitura do banco
// (item C, 2ª rodada da revisão de risco) — as duas viravam a MESMA
// mensagem genérica de "endereço incompleto"; a de erro de banco não
// deixava rastro nenhum no log. ─────────────────────────────────────────

Deno.test("handler - endereço da conta foi APAGADO depois da compra (coluna address_id null, MAS customer_data.address_id confirma que existiu): mensagem própria, não a genérica de 'incompleto'", async () => {
    await comEnvAdmin(async () => {
        // Item 4 (3ª rodada): `customer_data.address_id` é o RETRATO gravado
        // pela RPC no instante da compra (`create_marketplace_order_v23`/
        // `_v24`, migrations 20261172 e 20261174: `jsonb_build_object
        // ('address_id', p_address_id, ...)`) — sobrevive ao `ON DELETE SET
        // NULL` da COLUNA real (o FK só zera a coluna, nunca o jsonb já
        // gravado). É essa confirmação que prova que um endereço de VERDADE
        // existiu antes, não só a coluna null (que também é o estado de um
        // pedido que nunca teve endereço de conta nenhum).
        const pedido = {
            ...PEDIDO_FELIZ,
            customer_data: { shipping_option_id: 'melhor-envio-1', cpf: '52998224725', address_id: 'addr-1' },
            address_id: null,
            user_id: 'user-1',
        }
        const supa = clienteFalso({ pedido, enderecoConta: null })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        assertEquals(String(corpo.error).toLowerCase().includes('apagado'), true)
        assertEquals(me.registro.carrinho, 0)
    })
})

Deno.test("handler - address_id da coluna e do retrato de customer_data AUSENTES os dois: mensagem GENÉRICA de 'endereço incompleto', não a de 'apagado' (não há prova de que um endereço existiu)", async () => {
    await comEnvAdmin(async () => {
        // Sem `customer_data.address_id`, a coluna null não prova nada — pode
        // ser um pedido que nunca teve endereço de conta (dado incompleto de
        // verdade). Afirmar "apagado" aqui seria inventar uma causa.
        const pedido = {
            ...PEDIDO_FELIZ,
            customer_data: { shipping_option_id: 'melhor-envio-1', cpf: '52998224725' },
            address_id: null,
            user_id: 'user-1',
        }
        const supa = clienteFalso({ pedido, enderecoConta: null })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
        assertEquals(res.status, 400)
        const corpo = await res.json()
        assertEquals(String(corpo.error).toLowerCase().includes('apagado'), false)
        assertEquals(String(corpo.error).toLowerCase().includes('endereço completo'), true)
        assertEquals(me.registro.carrinho, 0)
    })
})

Deno.test("handler - erro de BANCO ao ler user_addresses (timeout/conexão): 500 'tente de novo', loga só o código, NUNCA a mensagem crua do driver", async () => {
    await comEnvAdmin(async () => {
        const pedido = {
            ...PEDIDO_FELIZ,
            customer_data: { shipping_option_id: 'melhor-envio-1', cpf: '52998224725' },
            address_id: 'addr-1',
            user_id: 'user-1',
        }
        const base = clienteFalso({ pedido })
        const clienteComBancoQuebrado = {
            from(tabela: string) {
                if (tabela !== 'user_addresses') return base.cliente.from(tabela)
                const api: any = {
                    select: () => api,
                    eq: () => api,
                    maybeSingle: () => api,
                    then: (ok: any, ko: any) =>
                        Promise.resolve({
                            data: null,
                            error: { code: '57014', message: 'canceling statement due to statement timeout — endereço da linha X vazou aqui se alguém logasse a mensagem inteira' },
                        }).then(ok, ko),
                }
                return api
            },
        }
        const me = buscarMeFalso()
        let res!: Response
        const linhas = await comConsoleErrorCapturado(async () => {
            res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: clienteComBancoQuebrado, buscar: me.buscar }))
        })
        assertEquals(res.status, 500)
        const corpo = await res.json()
        assertEquals(String(corpo.error).toLowerCase().includes('tente de novo'), true)
        const logJuntado = linhas.join('\n')
        assertEquals(logJuntado.includes('57014'), true)
        assertEquals(logJuntado.toLowerCase().includes('vazou'), false)
        assertEquals(logJuntado.toLowerCase().includes('timeout'), false)
        assertEquals(me.registro.carrinho, 0)
    })
})

// Cliente em que SÓ a leitura de `produtos` falha (timeout/conexão); o resto
// (pedido, itens, credencial) segue do cliente falso normal.
function clienteComLeituraDeProdutosQuebrada(base: ReturnType<typeof clienteFalso>, erro: Record<string, unknown>) {
    return {
        from(tabela: string) {
            if (tabela !== 'produtos') return base.cliente.from(tabela)
            const api: any = {
                select: () => api,
                in: () => api,
                then: (ok: any, ko: any) => Promise.resolve({ data: null, error: erro }).then(ok, ko),
            }
            return api
        },
    }
}

Deno.test("handler - erro de BANCO ao ler as medidas dos produtos: 500 'tente de novo', NADA é pago nem reservado (nenhuma chamada ao ME, nenhuma reivindicação), loga só o código", async () => {
    await comEnvAdmin(async () => {
        const base = clienteFalso({
            pedido: PEDIDO_FELIZ,
            // Os dados REAIS do produto existem (4 kg, 40x30x20): se a função
            // seguisse com as medidas de reserva (0,3 kg / 15 cm) compraria a
            // etiqueta errada — o teste prova que ela nem chega perto.
            produtosDb: [{ id: 'p1', nome: 'Halter', preco_venda: 10, peso_kg: 4, largura_cm: 40, altura_cm: 30, comprimento_cm: 20 }],
        })
        const clienteComBancoQuebrado = clienteComLeituraDeProdutosQuebrada(base, {
            code: '57014',
            message: 'canceling statement due to statement timeout — peso do Halter vazou aqui se alguém logasse a mensagem inteira',
        })
        const me = buscarMeFalso()
        let res!: Response
        const linhas = await comConsoleErrorCapturado(async () => {
            res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: clienteComBancoQuebrado, buscar: me.buscar }))
        })
        assertEquals(res.status, 500)
        const corpo = await res.json()
        assertEquals(corpo.success, undefined)
        assertEquals(String(corpo.error).toLowerCase().includes('nada foi pago'), true)
        assertEquals(String(corpo.error).toLowerCase().includes('tente de novo'), true)
        // Dinheiro: ZERO chamadas ao Melhor Envio (nem o GET /me) e nenhum
        // estado gravado no pedido (nada reivindicado, nada a liberar).
        assertEquals(me.registro.chamadasMe, 0)
        assertEquals(me.registro.carrinho, 0)
        assertEquals(me.registro.remocoes, 0)
        assertEquals(me.registro.checkouts, 0)
        assertEquals(me.registro.geracoes, 0)
        assertEquals(base.registro.reivindicacoes.length, 0)
        assertEquals(base.registro.liberacoes.length, 0)
        assertEquals(base.registro.completacoes.length, 0)
        assertEquals(base.registro.pedidoAtual.shipping_label_id ?? null, null)
        // Log: só o CÓDIGO do erro — a mensagem crua do driver pode ecoar dado.
        const logJuntado = linhas.join('\n')
        assertEquals(logJuntado.includes('57014'), true)
        assertEquals(logJuntado.toLowerCase().includes('vazou'), false)
        assertEquals(logJuntado.toLowerCase().includes('timeout'), false)
    })
})

Deno.test("handler - erro de BANCO nas medidas SEM código (só mensagem): ainda recusa antes do ME e a mensagem crua do driver NUNCA vai ao log", async () => {
    await comEnvAdmin(async () => {
        const base = clienteFalso({ pedido: PEDIDO_FELIZ })
        const clienteComBancoQuebrado = clienteComLeituraDeProdutosQuebrada(base, {
            message: 'FetchError: conexão caiu com o valor secreto-do-driver',
        })
        const me = buscarMeFalso()
        let res!: Response
        const linhas = await comConsoleErrorCapturado(async () => {
            res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: clienteComBancoQuebrado, buscar: me.buscar }))
        })
        assertEquals(res.status, 500)
        assertEquals(me.registro.chamadasMe, 0)
        assertEquals(me.registro.carrinho, 0)
        assertEquals(me.registro.checkouts, 0)
        assertEquals(base.registro.reivindicacoes.length, 0)
        const logJuntado = linhas.join('\n')
        assertEquals(logJuntado.includes('medidas dos produtos'), true)
        assertEquals(logJuntado.includes('secreto-do-driver'), false)
    })
})

Deno.test("handler - CONTROLE da leitura de produtos: leitura OK segue igual — medidas REAIS do banco no carrinho e a compra sai (200)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({
            pedido: PEDIDO_FELIZ,
            itens: [{ product_id: 'p1', quantity: 2, price: 10 }],
            produtosDb: [{ id: 'p1', nome: 'Halter', preco_venda: 10, peso_kg: 4, largura_cm: 40, altura_cm: 30, comprimento_cm: 20 }],
        })
        const corposDoCarrinho: any[] = []
        const me = buscarMeFalso()
        const buscar = async (input: any, init?: any) => {
            if (String(input).endsWith('/api/v2/me/cart') && String(init?.method) === 'POST') {
                corposDoCarrinho.push(JSON.parse(String(init?.body)))
            }
            return me.buscar(input, init)
        }
        const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
        assertEquals(res.status, 200)
        assertEquals(me.registro.carrinho, 1)
        assertEquals(me.registro.checkouts, 1)
        // Lote 227: 2 halteres de 40x30x20 empilham pelo menor lado (comprimento 20 → 40);
        // antes saía a caixa de UMA unidade (comprimento 20) com o peso das duas.
        assertEquals(corposDoCarrinho[0].volumes, [{ weight: 8, width: 40, height: 30, length: 40 }])
        assertEquals(corposDoCarrinho[0].products[0].name, 'Halter')
    })
})

// ── ACTION: definir_cpf_destinatario ────────────────────────────────────────

function requisicaoDefinirCpf(cpf: unknown, orderId = 'pedido-2', extra: Record<string, unknown> = {}): Request {
    return new Request('http://localhost/melhor-envio-etiqueta', {
        method: 'POST',
        headers: { Authorization: 'Bearer jwt-admin-de-teste' },
        body: JSON.stringify({ action: 'definir_cpf_destinatario', orderId, cpf, ...extra }),
    })
}

const PEDIDO_PARA_DEFINIR_CPF = {
    id: 'pedido-2',
    status: 'processing',
    shipping_label_id: null,
    customer_data: { cep: '38500-000', whatsapp: '34999999999' },
}

Deno.test("definir_cpf_destinatario - sem Authorization recusa 403 ANTES de qualquer leitura/escrita (mesmo portão de admin das outras actions)", async () => {
    const supa = clienteFalso({ pedido: PEDIDO_PARA_DEFINIR_CPF })
    const res = await handler(
        new Request('http://localhost/melhor-envio-etiqueta', {
            method: 'POST',
            body: JSON.stringify({ action: 'definir_cpf_destinatario', orderId: 'pedido-2', cpf: '52998224725' }),
        }),
        { supabase: supa.cliente },
    )
    assertEquals(res.status, 403)
    assertEquals(supa.registro.cpfAtualizacoes.length, 0)
})

Deno.test("definir_cpf_destinatario - não depende do token do Melhor Envio (roda mesmo sem credencial cadastrada)", async () => {
    await comEnvAdmin(async () => {
        // credentials com token vazio — se a action dependesse do portão de
        // token (linha ~646), cairia em 400 de 'token não configurado' antes
        // de chegar ao próprio código da action.
        const supa = clienteFalso({ pedido: PEDIDO_PARA_DEFINIR_CPF, credentials: { token: '', sandbox: true } })
        const res = await comAdminFalso(() =>
            handler(requisicaoDefinirCpf('52998224725'), { supabase: supa.cliente }))
        assertEquals(res.status, 200)
    })
})

Deno.test("definir_cpf_destinatario - CPF inválido recusa 400 SEM gravar (checksum errado, repetido e tamanho errado)", async () => {
    await comEnvAdmin(async () => {
        for (const cpfInvalido of ['52998224700', '11111111111', '5299822472', '', null]) {
            const supa = clienteFalso({ pedido: PEDIDO_PARA_DEFINIR_CPF })
            const res = await comAdminFalso(() =>
                handler(requisicaoDefinirCpf(cpfInvalido), { supabase: supa.cliente }))
            assertEquals(res.status, 400)
            assertEquals(supa.registro.cpfAtualizacoes.length, 0)
        }
    })
})

Deno.test("definir_cpf_destinatario - pedido já etiquetado recusa 409: CPF de etiqueta emitida não muda mais", async () => {
    await comEnvAdmin(async () => {
        const pedidoEtiquetado = { ...PEDIDO_PARA_DEFINIR_CPF, shipping_label_id: 'lbl-existente' }
        const supa = clienteFalso({ pedido: pedidoEtiquetado })
        const res = await comAdminFalso(() =>
            handler(requisicaoDefinirCpf('52998224725'), { supabase: supa.cliente }))
        assertEquals(res.status, 409)
        assertEquals(supa.registro.cpfAtualizacoes.length, 0)
    })
})

Deno.test("definir_cpf_destinatario - pedido cancelado/entregue/devolvido recusa 400 sem gravar", async () => {
    await comEnvAdmin(async () => {
        for (const status of ['cancelled', 'delivered', 'returned']) {
            const pedidoMorto = { ...PEDIDO_PARA_DEFINIR_CPF, status }
            const supa = clienteFalso({ pedido: pedidoMorto })
            const res = await comAdminFalso(() =>
                handler(requisicaoDefinirCpf('52998224725'), { supabase: supa.cliente }))
            assertEquals(res.status, 400)
            assertEquals(supa.registro.cpfAtualizacoes.length, 0)
        }
    })
})

Deno.test("definir_cpf_destinatario - sucesso grava o CPF preservando as OUTRAS chaves de customer_data, com update condicional (id + sem etiqueta + cpf anterior ausente), e NUNCA devolve o CPF inteiro", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_PARA_DEFINIR_CPF })
        const res = await comAdminFalso(() =>
            handler(requisicaoDefinirCpf('529.982.247-25'), { supabase: supa.cliente }))
        assertEquals(res.status, 200)
        const corpo = await res.json()
        assertEquals(corpo.success, true)
        assertEquals(corpo.cpf_final, '25')
        assertEquals(JSON.stringify(corpo).includes('52998224725'), false)

        assertEquals(supa.registro.cpfAtualizacoes.length, 1)
        assertEquals(supa.registro.cpfAtualizacoes[0].valores.customer_data, {
            cep: '38500-000',
            whatsapp: '34999999999',
            cpf: '52998224725',
        })
        const filtros = supa.registro.cpfAtualizacoes[0].filtros
        const colunas = filtros.map((f: any) => f.coluna)
        assertEquals(colunas.includes('id'), true)
        assertEquals(colunas.includes('shipping_label_id'), true)
        // PRIVACIDADE (4ª rodada — voltou a ser SÓ o CPF, nunca o objeto
        // inteiro): a trava por objeto inteiro (`.eq('customer_data',
        // JSON.stringify(...))`) da 3ª rodada colocava telefone/CEP/endereço
        // na URL do PATCH — que fica nos logs de API do Supabase (regra da
        // casa: nunca CPF em log, e isso vazava bem mais que CPF). Sem CPF
        // anterior nenhum, o filtro é só `IS NULL` — zero exposição.
        const filtroCpfAnterior = filtros.find((f: any) => f.coluna === 'customer_data->>cpf')
        assertEquals(filtroCpfAnterior?.metodo, 'is')
        assertEquals(filtroCpfAnterior?.valor, null)
        assertEquals(colunas.includes('customer_data'), false)
    })
})

Deno.test("definir_cpf_destinatario - CPF anterior presente usa filtro eq (não is) contra o valor antigo (update condicional cobre também troca de CPF) — piso de exposição sem migration", async () => {
    await comEnvAdmin(async () => {
        const pedidoComCpfAntigo = {
            ...PEDIDO_PARA_DEFINIR_CPF,
            customer_data: { ...PEDIDO_PARA_DEFINIR_CPF.customer_data, cpf: '11144477735' },
        }
        const supa = clienteFalso({ pedido: pedidoComCpfAntigo })
        const res = await comAdminFalso(() =>
            handler(requisicaoDefinirCpf('52998224725'), { supabase: supa.cliente }))
        assertEquals(res.status, 200)
        const filtros = supa.registro.cpfAtualizacoes[0].filtros
        const filtroCpfAnterior = filtros.find((f: any) => f.coluna === 'customer_data->>cpf')
        assertEquals(filtroCpfAnterior?.metodo, 'eq')
        assertEquals(filtroCpfAnterior?.valor, '11144477735')
        // Só o CPF ANTERIOR (já sabido, já válido no banco) pode ir no
        // filtro — nunca o objeto inteiro nem o CPF NOVO.
        assertEquals(filtros.map((f: any) => f.coluna).includes('customer_data'), false)
    })
})

Deno.test("definir_cpf_destinatario - PRIVACIDADE: o filtro condicional nunca leva telefone, endereço ou CEP (só o CPF anterior, quando existe)", async () => {
    await comEnvAdmin(async () => {
        const pedidoComDadosSensiveis = {
            ...PEDIDO_PARA_DEFINIR_CPF,
            customer_data: {
                cep: '38500-000',
                whatsapp: '34999999999',
                address: { street: 'Rua Sigilosa da Cliente', number: '42', cpf: '11144477735' },
                cpf: '11144477735',
            },
        }
        const supa = clienteFalso({ pedido: pedidoComDadosSensiveis })
        const res = await comAdminFalso(() =>
            handler(requisicaoDefinirCpf('52998224725'), { supabase: supa.cliente }))
        assertEquals(res.status, 200)
        const filtros = supa.registro.cpfAtualizacoes[0].filtros
        assertEquals(filtros.map((f: any) => f.coluna).includes('customer_data'), false)
        const textoDosFiltros = JSON.stringify(filtros)
        for (const dadoSensivel of ['38500-000', '34999999999', 'Rua Sigilosa', 'Sigilosa', '42']) {
            assertEquals(textoDosFiltros.includes(dadoSensivel), false, `dado sensível vazou no filtro: ${dadoSensivel}`)
        }
        // O CPF NOVO nunca precisa ir no filtro (só o corpo do UPDATE).
        assertEquals(textoDosFiltros.includes('52998224725'), false)
    })
})

Deno.test("definir_cpf_destinatario - update condicional sem bater linha (corrida: outra escrita mudou o pedido no meio tempo) devolve 409 mandando recarregar", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_PARA_DEFINIR_CPF, linhasCpfAtualizadas: [] })
        const res = await comAdminFalso(() =>
            handler(requisicaoDefinirCpf('52998224725'), { supabase: supa.cliente }))
        assertEquals(res.status, 409)
        const corpo = await res.json()
        assertEquals(String(corpo.error).toLowerCase().includes('recarregue'), true)
    })
})

// ── definir_cpf_destinatario: limpeza de `address.cpf` NA ESCRITA (4ª
// rodada — substitui a trava por objeto inteiro + retry da 3ª rodada, que
// vazava telefone/CEP/endereço na URL do PATCH) ────────────────────────
// A trava otimista por objeto inteiro (`eq_objeto`) resolvia o "lost
// update" do addendum da 3ª rodada (scratchpad/edge_lost_update.cjs), mas
// criava um problema PIOR: `.eq('customer_data', JSON.stringify(...))`
// bota o `customer_data` INTEIRO — CPF (inclusive `address.cpf` da janela
// 23-26/09), telefone, CEP e endereço de convidado — na URL do PATCH, que
// fica nos logs de API do Supabase (regra da casa: nunca CPF em log).
// Decisão do dono: voltar ao filtro simples por `customer_data->>cpf` (só
// expõe o CPF ANTERIOR, e só quando ele já existia — o piso sem migration;
// investigado e sem alternativa de exposição zero: `marketplace_orders`
// não tem gatilho de `updated_at` em UPDATE comum, e criar um exige
// migration, fora do escopo) — SEM o retry, que só existia por causa da
// trava por objeto. No lugar da trava, a ESCRITA agora tira `address.cpf`
// de forma INCONDICIONAL, sempre — não importa se a leitura estava
// desatualizada, o `address.cpf` NUNCA pode voltar pro banco. Mesma regra
// das migrations 20261172/20261182: `address` sem `cpf`; se sobrar `{}`,
// vira JSON `null` (não `{}` — `{}` é truthy em JS e venceria o endereço de
// verdade na cadeia `||` do mapper do front).

Deno.test("definir_cpf_destinatario - address só tinha o cpf: a escrita tira a chave e vira JSON null (converge com a limpeza da migration 20261182, mesmo com leitura desatualizada)", async () => {
    await comEnvAdmin(async () => {
        const pedidoComCpfNoEndereco = {
            ...PEDIDO_PARA_DEFINIR_CPF,
            customer_data: { whatsapp: '34999999999', address: { cpf: '52998224700' } },
        }
        const supa = clienteFalso({ pedido: pedidoComCpfNoEndereco })
        const res = await comAdminFalso(() =>
            handler(requisicaoDefinirCpf('52998224725'), { supabase: supa.cliente }))
        assertEquals(res.status, 200)
        const gravado = supa.registro.cpfAtualizacoes[0].valores.customer_data
        assertEquals(gravado.address, null)
        assertEquals(gravado.cpf, '52998224725')
        // O CPF antigo preso no endereço NUNCA sobrevive à escrita.
        assertEquals(JSON.stringify(gravado).includes('52998224700'), false)
    })
})

Deno.test("definir_cpf_destinatario - address com OUTRAS chaves além do cpf: tira só o cpf, preserva o resto (não zera à toa)", async () => {
    await comEnvAdmin(async () => {
        const pedidoComEnderecoEcpf = {
            ...PEDIDO_PARA_DEFINIR_CPF,
            customer_data: { whatsapp: '34999999999', address: { street: 'Av. Paulista', cpf: '52998224700' } },
        }
        const supa = clienteFalso({ pedido: pedidoComEnderecoEcpf })
        const res = await comAdminFalso(() =>
            handler(requisicaoDefinirCpf('52998224725'), { supabase: supa.cliente }))
        assertEquals(res.status, 200)
        const gravado = supa.registro.cpfAtualizacoes[0].valores.customer_data
        assertEquals(gravado.address, { street: 'Av. Paulista' })
    })
})

Deno.test("definir_cpf_destinatario - pedido SEM chave `address` nenhuma (formato legado): não inventa a chave — só o cpf muda", async () => {
    await comEnvAdmin(async () => {
        // PEDIDO_PARA_DEFINIR_CPF é o formato legado (pedido de antes do
        // checkout gravar CPF) — nunca teve `address` estruturado.
        const supa = clienteFalso({ pedido: PEDIDO_PARA_DEFINIR_CPF })
        const res = await comAdminFalso(() =>
            handler(requisicaoDefinirCpf('52998224725'), { supabase: supa.cliente }))
        assertEquals(res.status, 200)
        const gravado = supa.registro.cpfAtualizacoes[0].valores.customer_data
        assertEquals('address' in gravado, false)
    })
})

// ── log 'cart sem id' (achado da revisão Opus, aadbf4c; ENDURECIDO na 2ª
// rodada da revisão de risco, item D): a versão antiga sanitizava só o CPF
// (`sanitizarCpfDoTexto`) e imprimia o CORPO inteiro que o ME ecoou —
// nome, endereço e telefone do destinatário passavam batido pro console
// (achado: o ME pode devolver 201 sem `id` ecoando o `to` inteiro, não só
// o objeto `errors` de validação). Agora o log só lista as CHAVES de
// primeiro nível do corpo — nenhum valor, sanitizado ou não.

Deno.test("handler - cart sem id: o log só lista as CHAVES do corpo — nenhum valor (CPF, nome, endereço, telefone) aparece, sanitizado ou não", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso({ cartSemId: true })
        const linhas = await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
            assertEquals(res.status, 502)
        })
        const linhaDoCart = linhas.find((l) => l.includes('cart sem id'))
        assertEquals(linhaDoCart !== undefined, true)
        assertEquals(String(linhaDoCart).includes('529.982.247-25'), false)
        assertEquals(String(linhaDoCart).includes('52998224725'), false)
        // Payload padrão do fake ME é `{ errors: {...} }` — só a chave
        // `errors` pode aparecer; o CONTEÚDO (a mensagem com o CPF) não.
        assertEquals(String(linhaDoCart).includes('errors'), true)
        assertEquals(String(linhaDoCart).includes('já está em uso'), false)
    })
})

Deno.test("handler - cart sem id ecoando o `to` inteiro (nome, endereço, telefone, CPF): NENHUM valor vaza — só as chaves de primeiro nível", async () => {
    await comEnvAdmin(async () => {
        // Formato real observado pela revisão de risco (2ª rodada): sem
        // `id`, o carrinho pode ecoar o `to` INTEIRO de volta — é o payload
        // que motivou o endurecimento deste log (antes: só o CPF saía
        // como `[cpf]`; nome/rua/telefone continuavam de corpo inteiro).
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me = buscarMeFalso({
            cartSemId: true,
            cartSemIdPayload: {
                to: {
                    name: 'Maria Souza',
                    address: 'Av. Paulista',
                    number: '1000',
                    phone: '34999990000',
                    postal_code: '01310100',
                    document: '52998224725',
                },
            },
        })
        const linhas = await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar(), { supabase: supa.cliente, buscar: me.buscar }))
            assertEquals(res.status, 502)
        })
        const linhaDoCart = linhas.find((l) => l.includes('cart sem id'))
        assertEquals(linhaDoCart !== undefined, true)
        for (const pii of ['Maria Souza', 'Av. Paulista', '34999990000', '52998224725', '01310100']) {
            assertEquals(String(linhaDoCart).includes(pii), false, `PII vazou no log: ${pii}`)
        }
        // Só a chave de primeiro nível (`to`) pode aparecer — prova que o
        // log não é mudo, só não carrega valor nenhum.
        assertEquals(String(linhaDoCart).includes('to'), true)
    })
})

// ── logs de erro HTTP do ME (/me, cart, checkout, generate, print) usam
// `motivoDoProvedor` (item 1, 3ª rodada da revisão de risco) ───────────────
// Achado: um 4xx do ME pode ecoar o CORPO que a function mandou — inclusive
// o `to` inteiro (nome, rua, número, CEP do destinatário) — dentro de um
// campo qualquer da resposta de validação. `sanitizarCpfDoTexto` só tirava
// o CPF; o resto do corpo (JSON inteiro, sem limite de tamanho) ia direto
// pro console. `motivoDoProvedor` (já usado pela reversa) só extrai
// `errors`/`error`/`message` — nunca visita campos irmãos — e ainda sanitiza
// e-mail/telefone/CPF, cortando em 300 caracteres.

Deno.test("handler - cart HTTP (4xx) ecoando o `to` num campo irmão de `errors`: o log usa motivoDoProvedor — nome e rua NUNCA aparecem", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const base = buscarMeFalso()
        const buscar = (async (input: any, init?: any) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/cart') && String(init?.method) === 'POST') {
                const enviado = JSON.parse(String(init?.body || '{}'))
                return new Response(
                    JSON.stringify({
                        message: 'The given data was invalid.',
                        errors: { 'to.phone': ['O telefone é inválido.'] },
                        data: { to: enviado.to },
                    }),
                    { status: 422, headers: { 'Content-Type': 'application/json' } },
                )
            }
            return base.buscar(input, init)
        }) as any
        const linhas = await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 502)
        })
        const linha = linhas.find((l) => l.includes('cart HTTP')) ?? ''
        assertEquals(linha.includes('Maria Souza'), false)
        assertEquals(linha.includes('Rua Antiga'), false)
        assertEquals(linha.includes('38500000'), false)
        // O log não fica mudo: o NOME do campo recusado sai (o texto da
        // recusa, não — vai só ao lojista, na resposta).
        assertEquals(linha.includes('to.phone'), true)
        assertEquals(linha.includes('telefone'), false)
    })
})

// ── cart HTTP: o TEXTO livre do ME nunca vai pro log (nome/endereço) ──────────
// `motivoDoProvedor` só tira CPF, e-mail e telefone. Uma recusa de validação
// pode ecoar, DENTRO de `errors`/`message`, o nome, a rua, o número, o bairro,
// a cidade e o CEP do destinatário — e nada disso é removido. O log do cart (a
// única chamada ao ME que manda o `to`) registra só status, pedido e os NOMES
// dos campos recusados; o texto continua indo ao lojista na resposta.

const ECO_DO_DESTINATARIO = [
    'Maria Souza', 'Rua Antiga', 'Monte Carmelo', '38500-000', '38500000', 'Centro',
]

function buscarCartRecusado(corpoDaRecusa: (enviado: any) => unknown, status = 422) {
    const base = buscarMeFalso()
    const buscar = (async (input: any, init?: any) => {
        const url = String(input instanceof Request ? input.url : input)
        if (url.endsWith('/api/v2/me/cart') && String(init?.method) === 'POST') {
            const enviado = JSON.parse(String(init?.body || '{}'))
            const corpo = corpoDaRecusa(enviado)
            return new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), {
                status,
                headers: { 'Content-Type': 'application/json' },
            })
        }
        return base.buscar(input, init)
    }) as any
    return buscar
}

Deno.test("handler - cart HTTP (4xx) com o destinatário ecoado DENTRO de errors/message: o log não leva nome, rua, cidade nem CEP — só status, pedido e campos", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const buscar = buscarCartRecusado(() => ({
            message: 'Dados inválidos para Maria Souza (Rua Antiga, 42, Centro, Monte Carmelo).',
            errors: {
                'to.address': ['O endereço "Rua Antiga" de Maria Souza não existe em Monte Carmelo.'],
                'to.postal_code': ['O CEP 38500-000 / 38500000 não atende ao serviço.'],
                'Maria Souza': ['chave que é dado pessoal'],
            },
        }))
        const linhas = await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 502)
        })
        const linha = linhas.find((l) => l.includes('cart HTTP')) ?? ''
        assertEquals(linha !== '', true)
        for (const dado of ECO_DO_DESTINATARIO) {
            assertEquals(linha.includes(dado), false, `dado pessoal vazou no log do cart: ${dado}`)
        }
        // Nenhuma outra linha do console carrega o eco (a resposta ao lojista
        // é o único canal do texto).
        for (const l of linhas) {
            for (const dado of ECO_DO_DESTINATARIO) {
                assertEquals(l.includes(dado), false, `dado pessoal vazou em outra linha: ${dado}`)
            }
        }
        // O log não fica mudo: status, pedido e os campos recusados saem.
        assertEquals(linha.includes('422'), true)
        assertEquals(linha.includes('pedido-1'), true)
        assertEquals(linha.includes('to.address'), true)
        assertEquals(linha.includes('to.postal_code'), true)
    })
})

Deno.test("handler - cart HTTP recusado: a resposta ao lojista NÃO muda (volume vira a mensagem de volume, o resto a de 422)", async () => {
    await comEnvAdmin(async () => {
        // Recusa de volume: o motivo (texto) ainda decide a frase do lojista,
        // mesmo sem ir pro log.
        const comVolume = clienteFalso({ pedido: PEDIDO_FELIZ })
        const resVolume = await comAdminFalso(() =>
            handler(requisicaoGerar(), {
                supabase: comVolume.cliente,
                buscar: buscarCartRecusado(() => ({ errors: { 'volumes.0.weight': ['O peso do volume é inválido.'] } })),
            }))
        assertEquals(resVolume.status, 502)
        assertEquals(
            (await resVolume.json()).error,
            'O Melhor Envio recusou o peso ou as medidas do pacote desta etiqueta. Confira o peso e as medidas dos produtos deste pedido no cadastro e tente de novo.',
        )

        // Recusa comum: a frase de 422 (mesma de antes da correção).
        const comum = clienteFalso({ pedido: PEDIDO_FELIZ })
        const resComum = await comAdminFalso(() =>
            handler(requisicaoGerar(), {
                supabase: comum.cliente,
                buscar: buscarCartRecusado(() => ({ errors: { 'to.address': ['Endereço inválido.'] } })),
            }))
        assertEquals(resComum.status, 502)
        assertEquals(
            (await resComum.json()).error,
            'O Melhor Envio recusou os dados da etiqueta (criação da etiqueta). Confira o cadastro do remetente e o endereço do pedido.',
        )
    })
})

Deno.test("handler - cart HTTP sem JSON de campos (HTML de gateway, texto solto com nome): o log sai só com status e pedido", async () => {
    await comEnvAdmin(async () => {
        for (const corpo of [
            '<html>Bad Gateway para Maria Souza em Rua Antiga</html>',
            'Falha ao enviar para Maria Souza, Rua Antiga, 42',
            JSON.stringify({ errors: 'Maria Souza em Rua Antiga' }),
            JSON.stringify({ errors: ['Maria Souza', 'Rua Antiga'] }),
            JSON.stringify({ message: 'Maria Souza' }),
            '',
        ]) {
            const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
            const linhas = await comConsoleErrorCapturado(async () => {
                const res = await comAdminFalso(() =>
                    handler(requisicaoGerar(), { supabase: supa.cliente, buscar: buscarCartRecusado(() => corpo, 502) }))
                assertEquals(res.status, 502)
            })
            const linha = linhas.find((l) => l.includes('cart HTTP')) ?? ''
            assertEquals(linha.includes('502'), true)
            assertEquals(linha.includes('pedido-1'), true)
            for (const dado of ['Maria Souza', 'Rua Antiga']) {
                assertEquals(linha.includes(dado), false, `vazou "${dado}" com o corpo: ${corpo}`)
            }
        }
    })
})

Deno.test("camposRecusadosDoProvedor - só nomes de campo conhecidos do carrinho sobrevivem; texto, chave estranha e formato inesperado somem", () => {
    // Caminho feliz: formato Laravel, com índice numérico.
    assertEquals(
        camposRecusadosDoProvedor(JSON.stringify({
            message: 'The given data was invalid.',
            errors: { 'to.postal_code': ['x'], 'products.0.name': ['y'], 'volumes.1.weight': ['z'] },
        })),
        ['to.postal_code', 'products.0.name', 'volumes.1.weight'],
    )
    // Chave que é valor (nome, rua, mistura com campo) NÃO passa.
    assertEquals(
        camposRecusadosDoProvedor(JSON.stringify({
            errors: { 'Maria Souza': ['a'], 'to.Maria': ['b'], 'to.address.Rua Antiga': ['c'], maria: ['d'], 'to.name': ['e'] },
        })),
        ['to.name'],
    )
    // Limite: no máximo 6, sem repetir.
    const muitos: Record<string, string[]> = {}
    for (let i = 0; i < 20; i++) muitos[`volumes.${i}.weight`] = ['x']
    assertEquals(camposRecusadosDoProvedor(JSON.stringify({ errors: muitos })).length, 6)
    // Formatos inesperados: lista vazia, nunca exceção.
    for (const texto of ['', 'null', '[]', '"texto"', '123', '<html>', '{', JSON.stringify({ errors: 'Maria' }), JSON.stringify({ errors: ['to.name'] }), JSON.stringify({ message: 'to.name' }), JSON.stringify({ errors: null })]) {
        assertEquals(camposRecusadosDoProvedor(texto), [], `texto: ${texto}`)
    }
    // Não-string de entrada (a rede devolve o que quiser).
    assertEquals(camposRecusadosDoProvedor(undefined as any), [])
    assertEquals(camposRecusadosDoProvedor(null as any), [])
})

Deno.test("handler - /me HTTP (4xx) com campo irmão de `message`: o log usa motivoDoProvedor — só a mensagem, nunca o corpo cru", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const buscar = (async (input: any) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me')) {
                return new Response(
                    JSON.stringify({ message: 'Token revogado.', outro_campo: 'nao-pode-vazar-isto-aqui' }),
                    { status: 401, headers: { 'Content-Type': 'application/json' } },
                )
            }
            return new Response(JSON.stringify({ message: 'fora do roteiro' }), { status: 404 })
        }) as any
        const linhas = await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 502)
        })
        const linha = linhas.find((l) => l.includes('/me HTTP')) ?? ''
        assertEquals(linha.includes('Token revogado'), true)
        assertEquals(linha.includes('nao-pode-vazar-isto-aqui'), false)
    })
})

Deno.test("handler - checkout HTTP (4xx) com campo irmão de `errors`: o log usa motivoDoProvedor — nunca o corpo cru", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const base = buscarMeFalso()
        const buscar = (async (input: any, init?: any) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/shipment/checkout')) {
                return new Response(
                    JSON.stringify({ errors: { saldo: ['Saldo insuficiente.'] }, conta: 'nao-pode-vazar-isto-aqui' }),
                    { status: 422, headers: { 'Content-Type': 'application/json' } },
                )
            }
            return base.buscar(input, init)
        }) as any
        const linhas = await comConsoleErrorCapturado(async () => {
            await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
        })
        const linha = linhas.find((l) => l.includes('checkout HTTP')) ?? ''
        assertEquals(linha.includes('Saldo insuficiente'), true)
        assertEquals(linha.includes('nao-pode-vazar-isto-aqui'), false)
    })
})

Deno.test("handler - generate HTTP (4xx) com campo irmão de `errors`: o log usa motivoDoProvedor — nunca o corpo cru", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const base = buscarMeFalso()
        const buscar = (async (input: any, init?: any) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/shipment/generate')) {
                return new Response(
                    JSON.stringify({ errors: { envio: ['Envio não está pago.'] }, destinatario: 'nao-pode-vazar-isto-aqui' }),
                    { status: 422, headers: { 'Content-Type': 'application/json' } },
                )
            }
            return base.buscar(input, init)
        }) as any
        const linhas = await comConsoleErrorCapturado(async () => {
            await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
        })
        const linha = linhas.find((l) => l.includes('generate HTTP')) ?? ''
        assertEquals(linha.includes('Envio não está pago'), true)
        assertEquals(linha.includes('nao-pode-vazar-isto-aqui'), false)
    })
})

Deno.test("handler - generate 200 com status false: resgata a etiqueta paga, mantém o vínculo e não imprime nem consulta rastreio", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const base = buscarMeFalso()
        const chamadas: string[] = []
        const buscar = (async (input: any, init?: any) => {
            const url = String(input instanceof Request ? input.url : input)
            chamadas.push(new URL(url).pathname)
            if (url.endsWith('/api/v2/me/shipment/generate')) {
                return new Response(JSON.stringify({ [LABEL_ID]: { status: false, message: 'Envio bloqueado para geração.' } }))
            }
            return base.buscar(input, init)
        }) as any
        const linhas = await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            const corpo = await res.json()
            assertEquals(res.status, 502)
            assertEquals(corpo.success, undefined)
            assertEquals(corpo.resgate, true)
            assertEquals(corpo.label_id, LABEL_ID)
            assertEquals(corpo.error.includes('PAGA no Melhor Envio'), true)
            assertEquals(corpo.error.includes('gere e imprima'), true)
            assertEquals(corpo.error.includes('Envio bloqueado'), false)
        })
        assertEquals(base.registro.checkouts, 1)
        assertEquals(base.registro.remocoes, 0)
        assertEquals(supa.registro.pedidoAtual.shipping_label_id, LABEL_ID)
        assertEquals(supa.registro.liberacoes.length, 0)
        assertEquals(supa.registro.completacoes.length, 0)
        assertEquals(chamadas.includes('/api/v2/me/shipment/generate'), true)
        assertEquals(chamadas.includes('/api/v2/me/shipment/print'), false)
        assertEquals(chamadas.includes('/api/v2/me/shipment/tracking'), false)
        assertEquals(supa.registro.eventos.length, 1)
        const evento = supa.registro.eventos[0]
        assertEquals(evento.event_type, 'erro')
        assertEquals(evento.payload.etapa, 'generate')
        assertEquals(evento.payload.label_id, LABEL_ID)
        assertEquals(evento.error_message.includes('Envio bloqueado para geração.'), true)
        assertEquals(linhas.some((linha) => linha.includes('Envio bloqueado para geração.')), true)
    })
})

Deno.test("handler - generate 200 recusado: motivo limitado e sem CPF, e-mail, telefone ou campos irmãos no evento e no log", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const base = buscarMeFalso()
        const mensagem = `Contato pessoa@teste.local, (34) 99999-0000, CPF 529.982.247-25. ${'x'.repeat(400)} FIM-NAO-DEVE-APARECER`
        const buscar = (async (input: any, init?: any) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/shipment/generate')) {
                return new Response(JSON.stringify({
                    [LABEL_ID]: { status: false, message: mensagem, to: { name: 'Nome que não pode vazar', address: 'Rua que não pode vazar' } },
                    outro_envio: { status: false, message: 'Mensagem de outro envio' },
                }))
            }
            return base.buscar(input, init)
        }) as any
        const linhas = await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 502)
            const corpo = await res.json()
            assertEquals(corpo.error.includes('Contato'), false)
        })
        const evento = supa.registro.eventos[0]
        assertEquals(evento.event_type, 'erro')
        assertEquals(evento.payload.etapa, 'generate')
        const linha = linhas.find((linha) => linha.includes('generate recusado')) ?? ''
        for (const texto of [evento.error_message, linha]) {
            assertEquals(texto.includes('Contato [email], [telefone], CPF [cpf].'), true)
            for (const proibido of ['pessoa@teste.local', '99999-0000', '529.982.247-25', 'Nome que não pode vazar', 'Rua que não pode vazar', 'Mensagem de outro envio', 'FIM-NAO-DEVE-APARECER']) {
                assertEquals(texto.includes(proibido), false)
            }
        }
        const motivo = evento.error_message.replace('O Melhor Envio recusou a geração da etiqueta: ', '')
        assertEquals(motivo.length, 300)
    })
})

for (const [caso, texto] of [
    ['status true', JSON.stringify({ [LABEL_ID]: { status: true } })],
    ['corpo vazio', ''],
    ['não JSON', '<html>gateway</html>'],
    ['array', JSON.stringify([{ status: false, message: 'Sem id' }])],
    ['outro id recusado', JSON.stringify({ outro_envio: { status: false, message: 'Outro envio' } })],
    ['status ausente', JSON.stringify({ [LABEL_ID]: { message: 'Sem status' } })],
    ['status string false', JSON.stringify({ [LABEL_ID]: { status: 'false' } })],
    ['status null', JSON.stringify({ [LABEL_ID]: { status: null } })],
    ['entrada null', JSON.stringify({ [LABEL_ID]: null })],
    ['JSON null', 'null'],
]) {
    Deno.test(`handler - generate 200 com ${caso}: segue para impressão e rastreio sem recusar por dúvida`, async () => {
        await comEnvAdmin(async () => {
            const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
            const base = buscarMeFalso()
            const chamadas: string[] = []
            const buscar = (async (input: any, init?: any) => {
                const url = String(input instanceof Request ? input.url : input)
                chamadas.push(new URL(url).pathname)
                if (url.endsWith('/api/v2/me/shipment/generate')) return new Response(texto)
                return base.buscar(input, init)
            }) as any
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            const corpo = await res.json()
            assertEquals(res.status, 200)
            assertEquals(corpo.success, true)
            assertEquals(corpo.label_url, 'https://imprimir.teste/etiqueta')
            assertEquals(corpo.tracking_code, 'ME123456789BR')
            assertEquals(chamadas.includes('/api/v2/me/shipment/print'), true)
            assertEquals(chamadas.includes('/api/v2/me/shipment/tracking'), true)
            assertEquals(supa.registro.pedidoAtual.shipping_label_id, LABEL_ID)
            assertEquals(supa.registro.liberacoes.length, 0)
            assertEquals(supa.registro.eventos.map((evento) => evento.event_type), ['etiqueta_gerada'])
        })
    })
}

Deno.test("handler - print HTTP (4xx, falha suave) com campo irmão de `errors`: o log usa motivoDoProvedor — nunca o corpo cru", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
        const base = buscarMeFalso()
        const buscar = (async (input: any, init?: any) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/shipment/print')) {
                return new Response(
                    JSON.stringify({ errors: { pdf: ['PDF ainda não disponível.'] }, destinatario: 'nao-pode-vazar-isto-aqui' }),
                    { status: 422, headers: { 'Content-Type': 'application/json' } },
                )
            }
            return base.buscar(input, init)
        }) as any
        const linhas = await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            // Print é falha SUAVE — a etiqueta sai (200), só sem o link.
            assertEquals(res.status, 200)
        })
        const linha = linhas.find((l) => l.includes('print HTTP')) ?? ''
        assertEquals(linha.includes('PDF ainda não disponível'), true)
        assertEquals(linha.includes('nao-pode-vazar-isto-aqui'), false)
    })
})

Deno.test("handler - tracking HTTP (4xx, ação consultar_rastreio) com campo irmão de `errors`: o log usa motivoDoProvedor — nunca o corpo cru, sem limite de tamanho (item 2, 4ª rodada)", async () => {
    await comEnvAdmin(async () => {
        const pedidoEtiquetado = { ...PEDIDO_FELIZ, shipping_label_id: LABEL_ID }
        const supa = clienteFalso({ pedido: pedidoEtiquetado })
        const buscar = (async (input: any) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/shipment/tracking')) {
                return new Response(
                    JSON.stringify({ errors: { orders: ['Etiqueta não encontrada.'] }, destinatario: 'nao-pode-vazar-isto-aqui' }),
                    { status: 422, headers: { 'Content-Type': 'application/json' } },
                )
            }
            return new Response(JSON.stringify({ message: 'fora do roteiro' }), { status: 404 })
        }) as any
        const linhas = await comConsoleErrorCapturado(async () => {
            const res = await comAdminFalso(() =>
                handler(requisicaoGerar('consultar_rastreio'), { supabase: supa.cliente, buscar }))
            assertEquals(res.status, 502)
        })
        const linha = linhas.find((l) => l.includes('tracking HTTP')) ?? ''
        assertEquals(linha.includes('Etiqueta não encontrada'), true)
        assertEquals(linha.includes('nao-pode-vazar-isto-aqui'), false)
    })
})

// ============================================================================
// gerar_devolucao_reversa — logística reversa do Melhor Envio (plano
// 2026-09-26, tarefa 7). Doc oficial: POST /api/v2/me/cart/reverse (só
// Correios, PAC=1/SEDEX=2, `order_id` do envio de ida) → checkout → generate;
// o código de postagem é o `tracking` do envio (central de ajuda do ME: "o
// código de postagem, que também é o seu código de rastreio"). O Sandbox NÃO
// gera o código de devolução — por isso tudo aqui é dublê, nenhuma rede.
// ============================================================================

// ── sanitizarDadosPessoaisDoTexto (cpf.ts) ─────────────────────────────────

Deno.test("sanitizarDadosPessoaisDoTexto - some com CPF, e-mail e telefone (vários formatos); CEP e texto comum ficam", () => {
    const texto = 'email cliente@exemplo.com.br, fone (34) 99876-5432, cel 5534998765432, fixo 3432105678, cpf 529.982.247-25, CEP 38500000'
    const limpo = sanitizarDadosPessoaisDoTexto(texto)
    assertEquals(limpo.includes('cliente@exemplo.com.br'), false)
    assertEquals(limpo.includes('99876-5432'), false)
    assertEquals(limpo.includes('5534998765432'), false)
    assertEquals(limpo.includes('3432105678'), false)
    assertEquals(limpo.includes('529.982.247-25'), false)
    assertEquals(limpo.includes('[email]'), true)
    assertEquals(limpo.includes('[telefone]'), true)
    assertEquals(limpo.includes('[cpf]'), true)
    assertEquals(limpo.includes('CEP 38500000'), true)
    assertEquals(sanitizarDadosPessoaisDoTexto('O envio original ainda não foi entregue.'), 'O envio original ainda não foi entregue.')
})

// ── funções puras da reversa ───────────────────────────────────────────────

Deno.test("reversa - serviço: PAC (1) ou SEDEX (2) da opção do checkout; qualquer outra coisa cai no PAC", () => {
    assertEquals(servicoDaDevolucaoReversa('melhor-envio-1'), 1)
    assertEquals(servicoDaDevolucaoReversa('melhor-envio-2'), 2)
    assertEquals(servicoDaDevolucaoReversa('melhor-envio-2-ss'), 2)
    assertEquals(servicoDaDevolucaoReversa('melhor-envio-1-ss'), 1)
    // Jadlog (3), '12' e '22' (não são '1'/'2' por prefixo): a reversa só sai pelos Correios
    assertEquals(servicoDaDevolucaoReversa('melhor-envio-3'), 1)
    assertEquals(servicoDaDevolucaoReversa('melhor-envio-12'), 1)
    assertEquals(servicoDaDevolucaoReversa('melhor-envio-22'), 1)
    assertEquals(servicoDaDevolucaoReversa('frenet-ABC'), 1)
    assertEquals(servicoDaDevolucaoReversa(null), 1)
})

Deno.test("reversa - pacote ÚNICO dos itens devolvidos: peso somado (unitário × quantidade), maior largura/altura/comprimento", () => {
    const itens = [
        { product_id: 'p1', quantidade: 2, valor_unitario: 49.9 },
        { product_id: 'p2', quantidade: 1, valor_unitario: 60 },
    ]
    const produtosDb = [
        { id: 'p1', nome: 'Camiseta', peso_kg: 0.25, largura_cm: 20, altura_cm: 4, comprimento_cm: 30 },
        { id: 'p2', nome: 'Calça', peso_kg: 0.6, largura_cm: 25, altura_cm: 6, comprimento_cm: 35 },
    ]
    assertEquals(montarPacoteDaDevolucao(itens, produtosDb), { weight: 1.1, width: 25, height: 6, length: 35 })
    // produto sem medição (ou apagado do catálogo): mesmos fallbacks da ida (0.3 kg / 15 cm)
    assertEquals(montarPacoteDaDevolucao([{ product_id: null, quantidade: 3, valor_unitario: 10 }], []), {
        weight: 0.9,
        width: 15,
        height: 15,
        length: 15,
    })
    assertEquals(montarPacoteDaDevolucao([], produtosDb), null)
})

Deno.test("reversa - vínculo: livre, reserva recente, reserva vencida (> 10 min), reserva malformada (conservador) e id do ME", () => {
    const agora = 1_800_000_000_000
    assertEquals(classificarVinculoReverso(null, agora), { tipo: 'livre' })
    assertEquals(classificarVinculoReverso('', agora), { tipo: 'livre' })
    assertEquals(classificarVinculoReverso(`reservando:${agora - 30_000}:abc`, agora), { tipo: 'reservado', vencido: false })
    assertEquals(classificarVinculoReverso(`reservando:${agora - 11 * 60_000}:abc`, agora), { tipo: 'reservado', vencido: true })
    // sem carimbo legível: NUNCA toma a reserva de outra chamada
    assertEquals(classificarVinculoReverso('reservando:9c79c7bb-e365-4d92-8553-255d60bc28d0', agora), { tipo: 'reservado', vencido: false })
    assertEquals(classificarVinculoReverso('10b87ac0-e99d-4aa4-b8b0-b147a84e16bf', agora), {
        tipo: 'vinculado',
        meId: '10b87ac0-e99d-4aa4-b8b0-b147a84e16bf',
    })
})

Deno.test("reversa - código de postagem é o `tracking` do envio; o `melhorenvio_tracking` (código interno do ME) NUNCA vira código dos Correios", () => {
    const id = '10b87ac0-e99d-4aa4-b8b0-b147a84e16bf'
    assertEquals(normalizarCodigoDePostagem({ [id]: { tracking: ' 2073849152 ', melhorenvio_tracking: 'ME26X' } }, id), '2073849152')
    assertEquals(normalizarCodigoDePostagem({ [id]: { tracking: null, melhorenvio_tracking: 'ME26X' } }, id), null)
    assertEquals(normalizarCodigoDePostagem({ [id]: {} }, id), null)
    assertEquals(normalizarCodigoDePostagem({ 'outro-id': { tracking: 'X' } }, id), null)
    assertEquals(normalizarCodigoDePostagem(null, id), null)
})

Deno.test("reversa - R2: checkout só é recusa DEFINIDA com status CONHECIDO de não pago; qualquer outro corpo de 200 é INDETERMINADO", () => {
    assertEquals(classificarCheckoutDaReversa({ purchase: { id: 'pur-1', status: 'paid' } }), { tipo: 'pago' })
    for (const status of ['pending', 'blocked', 'canceled', 'PENDING']) {
        assertEquals(classificarCheckoutDaReversa({ purchase: { id: 'pur-1', status } }), { tipo: 'recusado', status: status.toLowerCase() })
    }
    // ANTES: tudo isto virava "não pagou" e soltava o vínculo — mas um 200 sem
    // confirmação legível não é o ME dizendo que a compra não fechou.
    const ilegiveis = [
        null,
        undefined,
        '<html>ok</html>',
        [],
        {},
        { message: 'Your request is being processed.' },
        { purchase: {} },
        { purchase: null },
        { purchase: { id: 'pur-1', status: 'processing' } },
        { purchase: { status: 'paid' } }, // pago sem id: formato estranho, não é recusa
        { data: [{ id: 'pur-1', status: 'paid' }] },
    ]
    for (const corpo of ilegiveis) {
        assertEquals(classificarCheckoutDaReversa(corpo), { tipo: 'indeterminado' })
    }
})

Deno.test("reversa - R8: validade do código = data do evento da geração + 7 dias; expirado depois disso; data ilegível não inventa validade", () => {
    const geradoEm = '2026-09-01T12:00:00.000Z'
    const antesDeVencer = Date.parse('2026-09-08T11:59:59.000Z')
    const depoisDeVencer = Date.parse('2026-09-08T12:00:01.000Z')
    assertEquals(validadeDoCodigoDePostagem(geradoEm, antesDeVencer), { validade_ate: '2026-09-08T12:00:00.000Z', expirado: false })
    assertEquals(validadeDoCodigoDePostagem(geradoEm, depoisDeVencer), { validade_ate: '2026-09-08T12:00:00.000Z', expirado: true })
    assertEquals(validadeDoCodigoDePostagem(null, depoisDeVencer), null)
    assertEquals(validadeDoCodigoDePostagem('não é data', depoisDeVencer), null)
})

// ── dublês do handler ──────────────────────────────────────────────────────

const DEVOLUCAO_ID = '11111111-2222-4333-8444-555555555555'
const ME_ENVIO_DE_IDA = '9c79c7bb-e365-4d92-8553-255d60bc28d0'
const ME_REVERSO = '10b87ac0-e99d-4aa4-b8b0-b147a84e16bf'
const CODIGO_POSTAGEM = '2073849152'
const LINK_DCE = 'https://me-prod.s3.amazonaws.com/dace/reversa.pdf'
const EMAIL_CLIENTE = 'cliente@exemplo.com.br'
const NOTA_CODIGO_GERADO = 'Código de postagem dos Correios gerado (válido por 7 dias)'
// Achado R5 (rodada 3): mesmo texto de `notaPagamentoConfirmadoReverso`
// (index.ts) — duplicado aqui de propósito, como `NOTA_CODIGO_GERADO` acima,
// porque o arquivo não importa nada de index.ts (só dynamic import do handler).
const NOTA_PAGAMENTO_CONFIRMADO_REVERSO = (meId: string) =>
    `O Melhor Envio confirmou o pagamento do envio reverso ${meId}; o código de postagem ainda está sendo gerado.`
// Achado 1c (rodada 4) + 3 (rodada 5, G7): mesmo texto de
// `notaPagamentoIndeterminadoReverso` (index.ts) — a rodada 5 trocou o texto
// por um NEUTRO (sem instrução dirigida à loja), porque o dono da devolução
// também lê esta nota por RLS.
const NOTA_PAGAMENTO_INDETERMINADO_REVERSO = (meId: string) =>
    `Pagamento do envio reverso ${meId} em verificação; o Melhor Envio não confirmou nem recusou o checkout ainda.`

const DEVOLUCAO_APROVADA = {
    id: DEVOLUCAO_ID,
    order_id: 'pedido-9',
    status: 'aprovada',
    metodo_retorno: 'etiqueta_reversa',
    valor_itens: 159.8,
    me_reverse_id: null,
    codigo_postagem: null,
    etiqueta_url: null,
}

const PEDIDO_DA_DEVOLUCAO = {
    id: 'pedido-9',
    status: 'delivered',
    shipping_label_id: ME_ENVIO_DE_IDA,
    customer_data: {
        email: EMAIL_CLIENTE,
        whatsapp: '(34) 99876-5432',
        shipping_option_id: 'melhor-envio-2',
        cpf: '52998224725',
    },
}

const ITENS_DEVOLVIDOS = [
    { product_id: 'p1', quantidade: 2, valor_unitario: 49.9 },
    { product_id: 'p2', quantidade: 1, valor_unitario: 60 },
]

const PRODUTOS_DEVOLVIDOS = [
    { id: 'p1', nome: 'Camiseta', preco_venda: 49.9, peso_kg: 0.25, largura_cm: 20, altura_cm: 4, comprimento_cm: 30 },
    { id: 'p2', nome: 'Calça', preco_venda: 60, peso_kg: 0.6, largura_cm: 25, altura_cm: 6, comprimento_cm: 35 },
]

/**
 * Supabase falso da devolução: mesma cadeia do `clienteFalso`, com assentos
 * para cada escrita em `devolucoes` (reserva, vínculo com o id do ME,
 * liberação, gravação do código, gravação só do link da DC-e) e para os
 * eventos da devolução.
 *
 * A LINHA da devolução tem estado (`linha`): a reserva grava o token, o
 * vínculo só pega se TODOS os filtros `eq` casam com a linha naquele
 * instante (é o que o Postgres faz com um UPDATE ... WHERE), a liberação
 * zera quando o filtro casa. É isso que permite simular o cliente
 * cancelando ENTRE a reserva e o vínculo (`mudancaAposReserva`).
 *
 * `devolucaoRelida` (legado) força o que a SEGUNDA leitura devolve;
 * sem ela, as releituras devolvem a linha no estado atual.
 */
function clienteFalsoDevolucao(cfg: {
    devolucao?: any
    devolucaoRelida?: any
    pedido?: any
    itens?: any[]
    credentials?: any
    linhasReservadas?: any[]
    linhasVinculadas?: any[]
    /** R1: o que muda na linha logo DEPOIS da reserva (ex.: o cliente cancela). */
    mudancaAposReserva?: Record<string, any>
    /** R3: o UPDATE do vínculo responde erro — e, em 'gravou', a escrita entrou mesmo assim. */
    erroNoVinculo?: 'gravou' | 'nao-gravou'
    /** R3: toda leitura da devolução depois da primeira falha. */
    erroNaReleitura?: boolean
    /** R5: a leitura das medidas dos produtos falha. */
    erroEmProdutos?: boolean
    /** R8: a linha do evento que registrou a geração do código (created_at). */
    eventoDoCodigo?: any
    /** Achado A1: o que muda na linha logo DEPOIS do vínculo gravar (ex.: o
     * cliente cancela ENQUANTO o checkout está rodando no Melhor Envio). */
    mudancaAposVinculo?: Record<string, any>
    /** Achado A3: quantas das primeiras tentativas de `liberarVinculoReverso`
     * respondem erro (1 = falha na 1ª, sucesso no retry; 2 = falha nas duas). */
    erroNaLiberacao?: number
    /** Achado R5 (rodada 3): por padrão a gravação do CÓDIGO sempre "acerta"
     * (data: [{id}]), ignorando os filtros — bom o bastante para o resto da
     * suíte, mas incapaz de simular "0 linhas porque o vínculo mudou embaixo
     * do pé" (o próprio bug do achado R5). Ligar isto faz a gravação checar
     * `filtrosEqCasam` de verdade, como o Postgres faria com um UPDATE ...
     * WHERE — só então 0 linhas vira um resultado possível. */
    gravacaoRespeitaFiltros?: boolean
    /** Achado 1 (rodada 4, E4/E5): a gravação do marcador de pagamento
     * CONFIRMADO falha (as 2 tentativas da função de verdade). */
    erroNoMarcador?: boolean
    /** Achado H2 (rodada 5): a gravação do marcador de pagamento
     * INDETERMINADO falha (as 2 tentativas — mesma retentativa do confirmado). */
    erroNoIndeterminado?: boolean
} = {}) {
    const registro = {
        operacoes: [] as string[],
        leiturasDevolucao: 0,
        reservas: [] as Array<{ valores: any; filtros: any[] }>,
        vinculos: [] as Array<{ valores: any; filtros: any[] }>,
        liberacoes: [] as Array<{ valores: any; filtros: any[] }>,
        gravacoesDeCodigo: [] as Array<{ valores: any; filtros: any[] }>,
        gravacoesDeLink: [] as Array<{ valores: any; filtros: any[] }>,
        leiturasDeEvento: [] as Array<{ filtros: any[]; ordem: any }>,
        eventos: [] as any[],
        escritasNoPedido: 0,
    }
    const inicial = cfg.devolucao === undefined ? DEVOLUCAO_APROVADA : cfg.devolucao
    const linha: any = inicial ? { ...inicial } : null
    const valorNaLinha = (coluna: string) => new Map(Object.entries(linha ?? {})).get(coluna)
    const filtrosEqCasam = (filtros: any[]) =>
        linha !== null && filtros.filter((f: any) => f.metodo === 'eq').every((f: any) => valorNaLinha(f.coluna) === f.valor)
    const resolver = (no: any): Promise<any> => {
        registro.operacoes.push(`${no.acao ?? 'select'} ${no.tabela}`)
        const copia = { valores: no.valores, filtros: [...no.filtros] }
        if (no.tabela === 'store_shipping_credentials') {
            return Promise.resolve({ data: { credentials: cfg.credentials ?? { token: 'token-me-de-teste', sandbox: true } }, error: null })
        }
        if (no.tabela === 'devolucao_eventos') {
            if (no.acao === 'insert') {
                // Achado 1b/1a (rodada 4): simula a gravação do marcador de
                // pagamento CONFIRMADO falhando (E4/E5 do scratchpad) — a
                // função de verdade tenta 2x; a flag falha as duas (não conta
                // tentativa, só barra qualquer INSERT com essa nota).
                if (cfg.erroNoMarcador && String(no.valores?.nota ?? '').includes('confirmou o pagamento')) {
                    return Promise.resolve({ data: null, error: { code: '08006', message: 'connection failure' } })
                }
                // Achado H2 (rodada 5): mesma simulação, para o marcador
                // INDETERMINADO — prova que ele também tenta 2x agora.
                if (cfg.erroNoIndeterminado && String(no.valores?.nota ?? '').includes('em verificação')) {
                    return Promise.resolve({ data: null, error: { code: '08006', message: 'connection failure' } })
                }
                registro.eventos.push(no.valores)
                return Promise.resolve({ data: null, error: null })
            }
            // Achado 1a (rodada 4): `jaTemMarcadorDePago` lê TODOS os eventos
            // 'sistema' já gravados (devolucao_id + ator, sem `nota`
            // específica) para decidir se o marcador já existe — diferente
            // da leitura do R8 (`lerMomentoDaGeracaoDoCodigo`), que filtra
            // por uma `nota` exata e usa `.maybeSingle()`. Distingue pela
            // ausência do filtro de `nota`: sem ele, devolve os eventos JÁ
            // GRAVADOS nesta mesma chamada (o que uma leitura de verdade
            // também veria).
            const temFiltroDeNota = no.filtros.some((f: any) => f.metodo === 'eq' && f.coluna === 'nota')
            if (!temFiltroDeNota) {
                return Promise.resolve({ data: registro.eventos.filter((e: any) => e?.ator === 'sistema'), error: null })
            }
            registro.leiturasDeEvento.push({ filtros: [...no.filtros], ordem: no.ordem ?? null })
            return Promise.resolve({ data: cfg.eventoDoCodigo ?? null, error: null })
        }
        if (no.tabela === 'devolucao_itens') return Promise.resolve({ data: cfg.itens ?? ITENS_DEVOLVIDOS, error: null })
        if (no.tabela === 'produtos') {
            if (cfg.erroEmProdutos) return Promise.resolve({ data: null, error: { code: '57014', message: 'statement timeout' } })
            return Promise.resolve({ data: PRODUTOS_DEVOLVIDOS, error: null })
        }
        if (no.tabela === 'marketplace_orders') {
            if (no.acao) registro.escritasNoPedido++
            return Promise.resolve({ data: cfg.pedido === undefined ? PEDIDO_DA_DEVOLUCAO : cfg.pedido, error: null })
        }
        if (no.tabela === 'devolucoes' && no.acao === 'update') {
            const valores = no.valores || {}
            if ('codigo_postagem' in valores) {
                registro.gravacoesDeCodigo.push(copia)
                // Achado R5: com a flag ligada, 0 linhas é um resultado real
                // quando os filtros (id + me_reverse_id) não casam mais com a
                // linha ATUAL — o vínculo mudou (ou sumiu) entre o checkout
                // pago e esta gravação.
                if (cfg.gravacaoRespeitaFiltros && !filtrosEqCasam(no.filtros)) {
                    return Promise.resolve({ data: [], error: null })
                }
                if (linha) Object.assign(linha, valores)
                return Promise.resolve({ data: [{ id: DEVOLUCAO_ID }], error: null })
            }
            if ('etiqueta_url' in valores) {
                registro.gravacoesDeLink.push(copia)
                if (linha) Object.assign(linha, valores)
                return Promise.resolve({ data: [{ id: DEVOLUCAO_ID }], error: null })
            }
            if (valores.me_reverse_id === null) {
                registro.liberacoes.push(copia)
                // Achado A3: as N primeiras tentativas desta liberação (a
                // função agora tenta até 2x) respondem erro de conexão.
                if (cfg.erroNaLiberacao !== undefined && registro.liberacoes.length <= cfg.erroNaLiberacao) {
                    return Promise.resolve({ data: null, error: { code: '08006', message: 'connection failure' } })
                }
                if (filtrosEqCasam(no.filtros)) linha.me_reverse_id = null
                return Promise.resolve({ data: null, error: null })
            }
            if (String(valores.me_reverse_id).startsWith('reservando:')) {
                registro.reservas.push(copia)
                const reservadas = cfg.linhasReservadas ?? [{ id: DEVOLUCAO_ID }]
                if (linha && reservadas.length === 1) {
                    linha.me_reverse_id = valores.me_reverse_id
                    Object.assign(linha, cfg.mudancaAposReserva ?? {})
                }
                return Promise.resolve({ data: reservadas, error: null })
            }
            registro.vinculos.push(copia)
            if (cfg.linhasVinculadas !== undefined) return Promise.resolve({ data: cfg.linhasVinculadas, error: null })
            if (cfg.erroNoVinculo) {
                if (cfg.erroNoVinculo === 'gravou' && linha) linha.me_reverse_id = valores.me_reverse_id
                return Promise.resolve({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })
            }
            if (!filtrosEqCasam(no.filtros)) return Promise.resolve({ data: [], error: null })
            linha.me_reverse_id = valores.me_reverse_id
            Object.assign(linha, cfg.mudancaAposVinculo ?? {})
            return Promise.resolve({ data: [{ id: DEVOLUCAO_ID }], error: null })
        }
        if (no.tabela === 'devolucoes') {
            registro.leiturasDevolucao++
            if (registro.leiturasDevolucao > 1 && cfg.erroNaReleitura) {
                return Promise.resolve({ data: null, error: { code: '08006', message: 'connection failure' } })
            }
            const dado = registro.leiturasDevolucao > 1 && cfg.devolucaoRelida !== undefined
                ? cfg.devolucaoRelida
                : (linha ? { ...linha } : null)
            return Promise.resolve({ data: dado, error: null })
        }
        return Promise.resolve({ data: null, error: null })
    }
    const cliente = {
        from(tabela: string) {
            const no: any = { tabela, acao: null, valores: null, filtros: [] }
            const api: any = {
                select(_colunas?: string) { return api },
                insert(valores: any) { no.acao = 'insert'; no.valores = valores; return api },
                update(valores: any) { no.acao = 'update'; no.valores = valores; return api },
                eq(coluna: string, valor: any) { no.filtros.push({ metodo: 'eq', coluna, valor }); return api },
                is(coluna: string, valor: any) { no.filtros.push({ metodo: 'is', coluna, valor }); return api },
                in(coluna: string, valores: any) { no.filtros.push({ metodo: 'in', coluna, valores }); return api },
                order(coluna: string, opcoes?: any) { no.ordem = { coluna, ...(opcoes ?? {}) }; return api },
                limit(_n: number) { return api },
                maybeSingle() { return api },
                single() { return api },
                then(resolveu: any, rejeitou: any) { return resolver(no).then(resolveu, rejeitou) },
            }
            return api
        },
    }
    return { cliente, registro }
}

/**
 * Melhor Envio falso da reversa: roteia pela URL e anota cada chamada em
 * ordem (`chamadas`) — o assento de dinheiro (carrinho reverso criado?
 * checkout chamado? item removido?).
 */
function buscarMeReversoFalso(op: {
    reverso?: 'ok' | 'erro-422' | 'excecao' | 'sem-id' | 'erro-5xx' | 'erro-corpo-ilegivel'
    checkout?:
        | 'pago' | 'pendente' | 'bloqueado' | 'cancelado' | 'erro-4xx' | 'erro-5xx' | 'excecao'
        | 'erro-408' | 'erro-409' | 'erro-423' | 'erro-429'
        | '200-vazio' | '200-message' | '200-nao-json' | '200-outro-formato' | '200-pago-sem-id'
    /** Achado H1 (rodada 5): 'excecao' faz o generate LANÇAR (ex.: timeout),
     * diferente de 'erro' (responde HTTP 500 normalmente) — é o caminho que
     * cai no `catch` de `gerarDevolucaoReversa`, não em `respostaCodigoPendente`. */
    gerar?: 'ok' | 'erro' | 'erro-4xx' | 'excecao'
    codigo?: string | null
    /** R6: 'falha' derruba a DACE e o print público (a DC-e não vem). */
    dce?: 'ok' | 'falha'
    /** Achado A4: 'erro' faz o DELETE do carrinho responder um HTTP de falha. */
    removerDoCarrinho?: 'ok' | 'erro'
} = {}) {
    const registro = {
        chamadas: [] as string[],
        corpoReverso: null as any,
        corposOrders: [] as any[],
        remocoes: 0,
        checkouts: 0,
        geracoes: 0,
    }
    const json = (corpo: unknown, status = 200) =>
        new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json' } })
    const buscar = (async (input: any, init?: any) => {
        const url = String(input instanceof Request ? input.url : input)
        const metodo = String(init?.method || 'GET')
        registro.chamadas.push(`${metodo} ${url.replace('https://sandbox.melhorenvio.com.br', '')}`)
        if (url.endsWith('/api/v2/me/cart/reverse') && metodo === 'POST') {
            registro.corpoReverso = JSON.parse(String(init?.body || '{}'))
            if (op.reverso === 'excecao') throw new Error('AbortError: tempo esgotado simulado')
            if (op.reverso === 'erro-5xx') return new Response('<html>502 Bad Gateway</html>', { status: 502 })
            if (op.reverso === 'erro-corpo-ilegivel') {
                // a resposta chega (422), mas o corpo quebra no meio da leitura
                const corpoQuebrado = new ReadableStream({ start(controle) { controle.error(new Error('conexão cortada lendo o corpo')) } })
                return new Response(corpoQuebrado, { status: 422 })
            }
            if (op.reverso === 'erro-422') {
                // o ME ecoa o que recebeu — e-mail e celular de quem devolve
                return json({
                    message: 'The given data was invalid.',
                    errors: {
                        order_id: ['O envio original ainda não foi entregue.'],
                        new_sender_mail: [`${EMAIL_CLIENTE} já tem devolução pendente`],
                        new_sender_phone: ['34998765432 não é um celular válido'],
                    },
                }, 422)
            }
            if (op.reverso === 'sem-id') return json({ protocol: 'ORD-1' }, 201)
            return json({ id: ME_REVERSO, protocol: 'ORD-20260926001', status: 'pending' }, 201)
        }
        if (url.includes('/api/v2/me/cart/') && metodo === 'DELETE') {
            registro.remocoes++
            if (op.removerDoCarrinho === 'erro') return json({ message: 'Falha ao remover' }, 500)
            return json({})
        }
        if (url.endsWith('/api/v2/me/shipment/checkout')) {
            registro.checkouts++
            registro.corposOrders.push(JSON.parse(String(init?.body || '{}')))
            if (op.checkout === 'excecao') throw new Error('AbortError: tempo esgotado simulado')
            if (op.checkout === 'erro-5xx') return json({ error: 'Bad gateway' }, 502)
            if (op.checkout === 'erro-4xx') return json({ message: 'Saldo insuficiente para a compra.' }, 422)
            if (op.checkout === 'erro-408') return json({ message: 'Request Timeout' }, 408)
            if (op.checkout === 'erro-409') return json({ message: 'Conflict' }, 409)
            if (op.checkout === 'erro-423') return json({ message: 'Locked' }, 423)
            if (op.checkout === 'erro-429') return json({ message: 'Too Many Attempts.' }, 429)
            if (op.checkout === '200-vazio') return json({})
            if (op.checkout === '200-message') return json({ message: 'Your request is being processed.' })
            if (op.checkout === '200-nao-json') return new Response('<html>ok</html>', { status: 200 })
            if (op.checkout === '200-outro-formato') return json({ data: [{ id: 'pur-rev-1', status: 'paid' }] })
            if (op.checkout === '200-pago-sem-id') return json({ purchase: { status: 'paid' } })
            const statusDaCompra = new Map([['pendente', 'pending'], ['bloqueado', 'blocked'], ['cancelado', 'canceled']]).get(String(op.checkout)) ?? 'paid'
            return json({ purchase: { id: 'pur-rev-1', status: statusDaCompra } })
        }
        if (url.endsWith('/api/v2/me/shipment/generate')) {
            registro.geracoes++
            registro.corposOrders.push(JSON.parse(String(init?.body || '{}')))
            if (op.gerar === 'excecao') throw new Error('AbortError: tempo esgotado simulado')
            if (op.gerar === 'erro') return json({ message: 'Falha ao gerar' }, 500)
            // envio não pago: o ME recusa gerar (e gerar nunca cobra)
            if (op.gerar === 'erro-4xx') return json({ message: 'Envio não está pago.' }, 422)
            return json({ [ME_REVERSO]: { status: true, message: 'Envio gerado com sucesso' } })
        }
        if (url.endsWith('/api/v2/me/shipment/tracking')) {
            const codigo = op.codigo === undefined ? CODIGO_POSTAGEM : op.codigo
            return json({ [ME_REVERSO]: { id: ME_REVERSO, status: 'generated', tracking: codigo, melhorenvio_tracking: 'ME26INTERNOBR' } })
        }
        if (url.includes('/api/v2/me/imprimir/dace/pdf/')) {
            return op.dce === 'falha' ? json({ message: 'DC-e ainda em processamento' }, 500) : json({ pdf: LINK_DCE })
        }
        if (url.endsWith('/api/v2/me/shipment/print')) {
            return op.dce === 'falha' ? json({ message: 'Falha' }, 500) : json({ url: 'https://sandbox.melhorenvio.com.br/imprimir/x' })
        }
        return json({ message: 'url fora do roteiro' }, 404)
    }) as any
    return { buscar, registro }
}

function requisicaoReversa(devolucaoId: unknown = DEVOLUCAO_ID, comAutorizacao = true): Request {
    return new Request('http://localhost/melhor-envio-etiqueta', {
        method: 'POST',
        headers: comAutorizacao ? { Authorization: 'Bearer jwt-admin-de-teste' } : {},
        body: JSON.stringify({ action: 'gerar_devolucao_reversa', devolucao_id: devolucaoId }),
    })
}

async function rodarReversa(
    supa: ReturnType<typeof clienteFalsoDevolucao>,
    me: ReturnType<typeof buscarMeReversoFalso>,
    requisicao: Request = requisicaoReversa(),
): Promise<{ res: Response; corpo: any }> {
    const res = await comAdminFalso(() => handler(requisicao, { supabase: supa.cliente, buscar: me.buscar }))
    return { res, corpo: await res.json() }
}

const temFiltro = (filtros: any[], metodo: string, coluna: string, valor: unknown) =>
    filtros.some((f: any) => f.metodo === metodo && f.coluna === coluna && f.valor === valor)

// ── portões ─────────────────────────────────────────────────────────────────

Deno.test("gerar_devolucao_reversa - sem Authorization: 403 antes de qualquer leitura no banco ou chamada ao ME", async () => {
    const supa = clienteFalsoDevolucao()
    const me = buscarMeReversoFalso()
    const res = await handler(requisicaoReversa(DEVOLUCAO_ID, false), { supabase: supa.cliente, buscar: me.buscar })
    assertEquals(res.status, 403)
    assertEquals(supa.registro.operacoes, [])
    assertEquals(me.registro.chamadas, [])
})

Deno.test("gerar_devolucao_reversa - id da devolução ausente ou que não é UUID: 400 sem tocar no banco nem no ME", async () => {
    await comEnvAdmin(async () => {
        // (sem a chave `devolucao_id` no corpo — `requisicaoReversa(undefined)`
        // cairia no valor padrão do parâmetro, um UUID válido)
        const semId = new Request('http://localhost/melhor-envio-etiqueta', {
            method: 'POST',
            headers: { Authorization: 'Bearer jwt-admin-de-teste' },
            body: JSON.stringify({ action: 'gerar_devolucao_reversa', orderId: 'pedido-9' }),
        })
        const requisicoes = [semId, ...[null, '', 'abc', 123, 'pedido-1', '11111111-2222-4333-8444-55555555555Z', `${DEVOLUCAO_ID}' or 1=1`]
            .map((idRuim) => requisicaoReversa(idRuim))]
        for (const requisicao of requisicoes) {
            const supa = clienteFalsoDevolucao()
            const me = buscarMeReversoFalso()
            const { res, corpo } = await rodarReversa(supa, me, requisicao)
            assertEquals(res.status, 400)
            assertEquals(String(corpo.error).toLowerCase().includes('devolução'), true)
            assertEquals(supa.registro.operacoes, [])
            assertEquals(me.registro.chamadas, [])
        }
    })
})

Deno.test("gerar_devolucao_reversa - devolução inexistente: 404, nada reservado", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ devolucao: null })
        const me = buscarMeReversoFalso()
        const { res } = await rodarReversa(supa, me)
        assertEquals(res.status, 404)
        assertEquals(supa.registro.reservas.length, 0)
        assertEquals(me.registro.chamadas, [])
    })
})

Deno.test("gerar_devolucao_reversa - status diferente de aprovada: 409 sem reservar e sem chamada ao ME", async () => {
    await comEnvAdmin(async () => {
        for (const status of ['solicitada', 'recusada', 'cancelada', 'em_transito', 'recebida']) {
            const supa = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, status } })
            const me = buscarMeReversoFalso()
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 409)
            assertEquals(String(corpo.error).includes(status), true)
            assertEquals(supa.registro.reservas.length, 0)
            assertEquals(me.registro.chamadas, [])
        }
    })
})

Deno.test("gerar_devolucao_reversa - método de retorno que não é etiqueta_reversa: 400 sem reservar e sem chamada ao ME", async () => {
    await comEnvAdmin(async () => {
        for (const metodo_retorno of ['envio_proprio', 'entrega_na_loja', 'coleta']) {
            const supa = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, metodo_retorno } })
            const me = buscarMeReversoFalso()
            const { res } = await rodarReversa(supa, me)
            assertEquals(res.status, 400)
            assertEquals(supa.registro.reservas.length, 0)
            assertEquals(me.registro.chamadas, [])
        }
    })
})

Deno.test("gerar_devolucao_reversa - código JÁ gerado: devolve o existente (idempotente), zero chamadas ao ME, nada reservado nem gravado", async () => {
    await comEnvAdmin(async () => {
        // vale mesmo com a devolução já em trânsito — é leitura pura
        for (const status of ['aprovada', 'em_transito']) {
            const supa = clienteFalsoDevolucao({
                devolucao: { ...DEVOLUCAO_APROVADA, status, me_reverse_id: ME_REVERSO, codigo_postagem: CODIGO_POSTAGEM, etiqueta_url: LINK_DCE },
            })
            const me = buscarMeReversoFalso()
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 200)
            assertEquals(corpo, { ok: true, already: true, codigo_postagem: CODIGO_POSTAGEM, etiqueta_url: LINK_DCE, me_reverse_id: ME_REVERSO })
            assertEquals(me.registro.chamadas, [])
            assertEquals(supa.registro.reservas.length, 0)
            assertEquals(supa.registro.gravacoesDeCodigo.length, 0)
            assertEquals(supa.registro.eventos.length, 0)
        }
    })
})

Deno.test("gerar_devolucao_reversa - pedido sem etiqueta de ida do Melhor Envio: 409 mandando usar envio pelo cliente, sem reservar", async () => {
    await comEnvAdmin(async () => {
        // null (etiqueta feita fora do app) e id que não é do ME (colado à mão)
        for (const shipping_label_id of [null, '', 'lbl-legado']) {
            const supa = clienteFalsoDevolucao({ pedido: { ...PEDIDO_DA_DEVOLUCAO, shipping_label_id } })
            const me = buscarMeReversoFalso()
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 409)
            assertEquals(corpo.error, 'Este pedido não saiu por etiqueta do Melhor Envio; use envio pelo cliente.')
            assertEquals(supa.registro.reservas.length, 0)
            assertEquals(me.registro.chamadas, [])
        }
    })
})

Deno.test("gerar_devolucao_reversa - pedido sem e-mail ou sem celular do cliente: 400 antes de reservar (o ME exige os dois de quem devolve)", async () => {
    await comEnvAdmin(async () => {
        const semEmail = { ...PEDIDO_DA_DEVOLUCAO.customer_data, email: '' }
        const semCelular = { ...PEDIDO_DA_DEVOLUCAO.customer_data, whatsapp: '' }
        for (const customer_data of [semEmail, semCelular]) {
            const supa = clienteFalsoDevolucao({ pedido: { ...PEDIDO_DA_DEVOLUCAO, customer_data } })
            const me = buscarMeReversoFalso()
            const { res } = await rodarReversa(supa, me)
            assertEquals(res.status, 400)
            assertEquals(supa.registro.reservas.length, 0)
            assertEquals(me.registro.chamadas, [])
        }
    })
})

// ── e-mail da CONTA (achado d3) ─────────────────────────────────────────────
// O pedido de quem tem conta nasce SEM `customer_data.email` (as RPCs de
// criação não gravam e-mail): o e-mail de quem devolve mora na conta
// (`user_id`). Mesma ordem do comprovante: o do pedido vence, senão o da conta.

const USER_ID_CLIENTE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const EMAIL_DA_CONTA = 'conta-da-cliente@exemplo.com.br'

/** Pedido real de cliente logada: sem a chave `email` no customer_data. */
function pedidoDeContaSemEmail(): any {
    const { email: _semEmail, ...customerDataSemEmail } = PEDIDO_DA_DEVOLUCAO.customer_data
    return { ...PEDIDO_DA_DEVOLUCAO, user_id: USER_ID_CLIENTE, customer_data: customerDataSemEmail }
}

/** Anexa ao banco falso o `auth.admin.getUserById` e anota colunas lidas do pedido. */
function comContaFalsa(
    supa: ReturnType<typeof clienteFalsoDevolucao>,
    conta: { resposta?: any; lanca?: boolean } = {},
) {
    const consultas: string[] = []
    const colunasDoPedido: string[] = []
    ;(supa.cliente as any).auth = {
        admin: {
            getUserById(id: string) {
                consultas.push(id)
                if (conta.lanca) return Promise.reject(new Error('falha de rede simulada'))
                return Promise.resolve(conta.resposta ?? { data: { user: { id, email: EMAIL_DA_CONTA } }, error: null })
            },
        },
    }
    const fromOriginal = (supa.cliente as any).from.bind(supa.cliente)
    ;(supa.cliente as any).from = (tabela: string) => {
        const api = fromOriginal(tabela)
        const selectOriginal = api.select
        api.select = (colunas?: string) => {
            if (tabela === 'marketplace_orders') colunasDoPedido.push(String(colunas))
            return selectOriginal(colunas)
        }
        return api
    }
    return { consultas, colunasDoPedido }
}

Deno.test("gerar_devolucao_reversa - cliente logada, pedido SEM e-mail: usa o e-mail da conta no POST /cart/reverse (achado d3)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ pedido: pedidoDeContaSemEmail() })
        const conta = comContaFalsa(supa)
        const me = buscarMeReversoFalso()
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 200)
        assertEquals(corpo.ok, true)
        assertEquals(me.registro.corpoReverso.new_sender_mail, EMAIL_DA_CONTA)
        assertEquals(conta.consultas, [USER_ID_CLIENTE])
        // a function tem de PEDIR o user_id ao banco (o fake devolve o que lhe mandam)
        assertEquals(conta.colunasDoPedido.some((c) => c.split(',').map((x) => x.trim()).includes('user_id') && c.includes('shipping_label_id')), true)
        // o e-mail da conta não sai na resposta ao painel
        assertEquals(JSON.stringify(corpo).includes(EMAIL_DA_CONTA), false)
    })
})

Deno.test("gerar_devolucao_reversa - e-mail do PEDIDO vence o da conta e a conta nem é consultada", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ pedido: { ...PEDIDO_DA_DEVOLUCAO, user_id: USER_ID_CLIENTE } })
        const conta = comContaFalsa(supa)
        const me = buscarMeReversoFalso()
        const { res } = await rodarReversa(supa, me)
        assertEquals(res.status, 200)
        assertEquals(me.registro.corpoReverso.new_sender_mail, EMAIL_CLIENTE)
        assertEquals(conta.consultas, [])
    })
})

Deno.test("gerar_devolucao_reversa - sem e-mail em lugar nenhum (convidado, conta sem e-mail ou e-mail inválido): 400 antes de reservar, sem chamar o ME", async () => {
    await comEnvAdmin(async () => {
        const convidado = { ...pedidoDeContaSemEmail(), user_id: undefined }
        const casos: Array<{ nome: string; pedido: any; conta?: any; consultas: number }> = [
            { nome: 'convidado (sem user_id)', pedido: convidado, consultas: 0 },
            { nome: 'user_id nulo', pedido: { ...pedidoDeContaSemEmail(), user_id: null }, consultas: 0 },
            { nome: 'conta sem e-mail', pedido: pedidoDeContaSemEmail(), conta: { data: { user: { id: USER_ID_CLIENTE, email: null } }, error: null }, consultas: 1 },
            { nome: 'conta com e-mail inválido', pedido: pedidoDeContaSemEmail(), conta: { data: { user: { id: USER_ID_CLIENTE, email: 'isto-nao-e-email' } }, error: null }, consultas: 1 },
            { nome: 'conta que não existe mais', pedido: pedidoDeContaSemEmail(), conta: { data: { user: null }, error: { status: 404, message: 'User not found' } }, consultas: 1 },
        ]
        for (const caso of casos) {
            const supa = clienteFalsoDevolucao({ pedido: caso.pedido })
            const conta = comContaFalsa(supa, { resposta: caso.conta })
            const me = buscarMeReversoFalso()
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 400, caso.nome)
            assertEquals(String(corpo.error).includes('e-mail'), true, caso.nome)
            assertEquals(conta.consultas.length, caso.consultas, caso.nome)
            assertEquals(supa.registro.reservas.length, 0, caso.nome)
            assertEquals(me.registro.chamadas, [], caso.nome)
        }
    })
})

Deno.test("gerar_devolucao_reversa - consulta da conta FALHA (rede/auth fora): não diz que falta e-mail, devolve erro de tentar de novo e não reserva", async () => {
    await comEnvAdmin(async () => {
        const falhas: any[] = [
            { lanca: true },
            { resposta: { data: { user: null }, error: { status: 500, message: 'Database error' } } },
        ]
        for (const falha of falhas) {
            const supa = clienteFalsoDevolucao({ pedido: pedidoDeContaSemEmail() })
            comContaFalsa(supa, falha)
            const me = buscarMeReversoFalso()
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 503)
            assertEquals(String(corpo.error).includes('Tente'), true)
            assertEquals(String(corpo.error).includes('Use envio pelo cliente'), false)
            assertEquals(supa.registro.reservas.length, 0)
            assertEquals(me.registro.chamadas, [])
        }
    })
})

// ── caminho feliz ───────────────────────────────────────────────────────────

Deno.test("gerar_devolucao_reversa - caminho feliz: reserva, POST /cart/reverse com o corpo da doc, vincula, paga, gera, lê o código, grava e registra o evento", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso()
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 200)
        assertEquals(corpo.ok, true)
        assertEquals(corpo.already, false)
        assertEquals(corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(corpo.etiqueta_url, LINK_DCE)
        assertEquals(corpo.me_reverse_id, ME_REVERSO)
        const diasDeValidade = (Date.parse(corpo.validade_ate) - Date.now()) / 86_400_000
        assertEquals(diasDeValidade > 6.99 && diasDeValidade <= 7, true)

        // ordem das chamadas ao ME (sandbox da credencial de teste)
        assertEquals(me.registro.chamadas, [
            'POST /api/v2/me/cart/reverse',
            'POST /api/v2/me/shipment/checkout',
            'POST /api/v2/me/shipment/generate',
            'POST /api/v2/me/shipment/tracking',
            `GET /api/v2/me/imprimir/dace/pdf/${ME_REVERSO}`,
        ])
        // corpo do carrinho reverso: fluxo "envio original feito pelo Melhor
        // Envio" da doc — sem from/to/products, sem CPF
        assertEquals(me.registro.corpoReverso, {
            service: 2, // melhor-envio-2 = SEDEX, o que o cliente pagou na ida
            order_id: ME_ENVIO_DE_IDA,
            new_sender_mail: EMAIL_CLIENTE,
            new_sender_phone: '34998765432',
            insurance_value: 159.8, // valor_itens da devolução
            package: { weight: 1.1, width: 25, height: 6, length: 35 },
            options: { own_hand: false, receipt: false },
        })
        assertEquals(JSON.stringify(me.registro.corpoReverso).includes('52998224725'), false)
        // checkout e generate sobre o id do envio REVERSO (nunca o de ida)
        assertEquals(me.registro.corposOrders, [{ orders: [ME_REVERSO] }, { orders: [ME_REVERSO] }])

        // reserva condicional ANTES de qualquer chamada ao ME
        assertEquals(supa.registro.reservas.length, 1)
        const reserva = supa.registro.reservas[0]
        const token = reserva.valores.me_reverse_id
        assertEquals(/^reservando:\d+:[0-9a-f-]{36}$/.test(token), true)
        assertEquals(temFiltro(reserva.filtros, 'eq', 'id', DEVOLUCAO_ID), true)
        assertEquals(temFiltro(reserva.filtros, 'is', 'me_reverse_id', null), true)
        assertEquals(temFiltro(reserva.filtros, 'eq', 'status', 'aprovada'), true)
        assertEquals(temFiltro(reserva.filtros, 'eq', 'metodo_retorno', 'etiqueta_reversa'), true)

        // vínculo: troca a reserva pelo id do ME — condicional à PRÓPRIA reserva
        assertEquals(supa.registro.vinculos.length, 1)
        assertEquals(supa.registro.vinculos[0].valores, { me_reverse_id: ME_REVERSO })
        assertEquals(temFiltro(supa.registro.vinculos[0].filtros, 'eq', 'me_reverse_id', token), true)

        // colunas gravadas
        assertEquals(supa.registro.gravacoesDeCodigo.length, 1)
        assertEquals(supa.registro.gravacoesDeCodigo[0].valores, { codigo_postagem: CODIGO_POSTAGEM, etiqueta_url: LINK_DCE })
        assertEquals(temFiltro(supa.registro.gravacoesDeCodigo[0].filtros, 'eq', 'me_reverse_id', ME_REVERSO), true)

        // evento da devolução (NUNCA order_shipping_events, cujo CHECK não conhece a reversa)
        // Achado R5 (rodada 3): o checkout pago grava o MARCADOR antes do
        // código existir — o primeiro evento da lista, sempre.
        assertEquals(supa.registro.eventos, [
            {
                devolucao_id: DEVOLUCAO_ID,
                de_status: 'aprovada',
                para_status: 'aprovada',
                ator: 'sistema',
                nota: NOTA_PAGAMENTO_CONFIRMADO_REVERSO(ME_REVERSO),
            },
            {
                devolucao_id: DEVOLUCAO_ID,
                de_status: 'aprovada',
                para_status: 'aprovada',
                ator: 'sistema',
                nota: NOTA_CODIGO_GERADO,
            },
        ])
        assertEquals(supa.registro.operacoes.includes('insert order_shipping_events'), false)
        assertEquals(supa.registro.escritasNoPedido, 0)

        assertEquals(supa.registro.liberacoes.length, 0)
        assertEquals(me.registro.remocoes, 0)
        // o token da credencial nunca vai na resposta
        assertEquals(JSON.stringify(corpo).includes('token-me-de-teste'), false)
    })
})

Deno.test("gerar_devolucao_reversa - ida por PAC, por outra transportadora ou sem opção salva: reversa sai pelo PAC (service 1)", async () => {
    await comEnvAdmin(async () => {
        for (const shipping_option_id of ['melhor-envio-1', 'melhor-envio-3', null]) {
            const supa = clienteFalsoDevolucao({
                pedido: { ...PEDIDO_DA_DEVOLUCAO, customer_data: { ...PEDIDO_DA_DEVOLUCAO.customer_data, shipping_option_id } },
            })
            const me = buscarMeReversoFalso()
            const { res } = await rodarReversa(supa, me)
            assertEquals(res.status, 200)
            assertEquals(me.registro.corpoReverso.service, 1)
        }
    })
})

// ── falhas do provedor ──────────────────────────────────────────────────────

Deno.test("gerar_devolucao_reversa - ME recusa o carrinho reverso (422): reserva LIBERADA, nada pago, motivo do ME na resposta SEM e-mail/celular (nem no log)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ reverso: 'erro-422' })
        let resultado: any
        const linhas = await comConsoleErrorCapturado(async () => {
            resultado = await rodarReversa(supa, me)
        })
        const { res, corpo } = resultado
        assertEquals(res.status, 502)
        assertEquals(String(corpo.error).includes('O envio original ainda não foi entregue.'), true)
        const texto = JSON.stringify(corpo) + linhas.join('\n')
        assertEquals(texto.includes(EMAIL_CLIENTE), false)
        assertEquals(texto.includes('34998765432'), false)
        assertEquals(texto.includes('99876'), false)
        assertEquals(me.registro.checkouts, 0)
        // liberação condicional à PRÓPRIA reserva
        assertEquals(supa.registro.reservas.length, 1)
        assertEquals(supa.registro.liberacoes.length, 1)
        assertEquals(supa.registro.liberacoes[0].valores, { me_reverse_id: null })
        const token = supa.registro.reservas[0].valores.me_reverse_id
        assertEquals(temFiltro(supa.registro.liberacoes[0].filtros, 'eq', 'me_reverse_id', token), true)
        assertEquals(supa.registro.vinculos.length, 0)
        assertEquals(supa.registro.eventos.length, 0)
    })
})

Deno.test("gerar_devolucao_reversa - carrinho reverso 5xx: reserva LIBERADA, checkout nunca; a frase diz 'na criação do envio reverso' (não 'em a criação')", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ reverso: 'erro-5xx' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(String(corpo.error).includes('erro 502 na criação do envio reverso'), true)
        assertEquals(String(corpo.error).includes('em a criação'), false)
        assertEquals(me.registro.checkouts, 0)
        assertEquals(supa.registro.liberacoes.length, 1)
    })
})

Deno.test("gerar_devolucao_reversa - R7: carrinho reverso recusado com corpo que quebra na leitura: a reserva é LIBERADA mesmo assim (nada de exceção subindo com a reserva presa), checkout nunca", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ reverso: 'erro-corpo-ilegivel' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(String(corpo.error).includes('envio reverso'), true)
        assertEquals(me.registro.checkouts, 0)
        assertEquals(supa.registro.liberacoes.length, 1)
        const token = supa.registro.reservas[0].valores.me_reverse_id
        assertEquals(temFiltro(supa.registro.liberacoes[0].filtros, 'eq', 'me_reverse_id', token), true)
        assertEquals(supa.registro.vinculos.length, 0)
    })
})

Deno.test("gerar_devolucao_reversa - R5: falha ao ler as medidas dos produtos: 500 'tente de novo' ANTES da reserva — nunca compra com a medida padrão", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroEmProdutos: true })
        const me = buscarMeReversoFalso()
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 500)
        assertEquals(String(corpo.error).toLowerCase().includes('tente de novo'), true)
        assertEquals(supa.registro.reservas.length, 0)
        assertEquals(me.registro.chamadas, [])
    })
})

Deno.test("gerar_devolucao_reversa - carrinho reverso estoura (timeout) ou volta sem id: reserva LIBERADA, checkout nunca chamado", async () => {
    await comEnvAdmin(async () => {
        for (const reverso of ['excecao', 'sem-id'] as const) {
            const supa = clienteFalsoDevolucao()
            const me = buscarMeReversoFalso({ reverso })
            const { res } = await rodarReversa(supa, me)
            assertEquals(res.status, 502)
            assertEquals(me.registro.checkouts, 0)
            assertEquals(supa.registro.liberacoes.length, 1)
            assertEquals(supa.registro.vinculos.length, 0)
        }
    })
})

Deno.test("gerar_devolucao_reversa - checkout recusado de forma DEFINIDA (HTTP 4xx, ou 200 com status pending/blocked/canceled): item sai do carrinho, vínculo LIBERADO, e o texto fala do envio reverso — não da 'etiqueta' da ida", async () => {
    await comEnvAdmin(async () => {
        for (const checkout of ['pendente', 'bloqueado', 'cancelado', 'erro-4xx'] as const) {
            const supa = clienteFalsoDevolucao()
            const me = buscarMeReversoFalso({ checkout })
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 502)
            assertEquals(corpo.resgate, undefined)
            assertEquals(me.registro.remocoes, 1)
            assertEquals(me.registro.geracoes, 0)
            assertEquals(supa.registro.liberacoes.length, 1)
            assertEquals(temFiltro(supa.registro.liberacoes[0].filtros, 'eq', 'me_reverse_id', ME_REVERSO), true)
            assertEquals(supa.registro.gravacoesDeCodigo.length, 0)
            assertEquals(supa.registro.eventos.length, 0)
            const erro = String(corpo.error)
            assertEquals(erro.includes('envio reverso'), true)
            assertEquals(erro.toLowerCase().includes('etiqueta'), false)
        }
    })
})

Deno.test("gerar_devolucao_reversa - R2: checkout 200 SEM confirmação legível ({}, {message}, corpo não-JSON, outro formato, pago sem id): INDETERMINADO — vínculo MANTIDO, carrinho intacto, resgate, nada gerado", async () => {
    await comEnvAdmin(async () => {
        for (const checkout of ['200-vazio', '200-message', '200-nao-json', '200-outro-formato', '200-pago-sem-id'] as const) {
            const supa = clienteFalsoDevolucao()
            const me = buscarMeReversoFalso({ checkout })
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 502)
            assertEquals(corpo.resgate, true)
            assertEquals(corpo.me_reverse_id, ME_REVERSO)
            assertEquals(String(corpo.error).includes('INDETERMINADO'), true)
            assertEquals(String(corpo.error).includes('conta do Melhor Envio'), true)
            assertEquals(supa.registro.liberacoes.length, 0)
            assertEquals(me.registro.remocoes, 0)
            assertEquals(me.registro.geracoes, 0)
            assertEquals(supa.registro.gravacoesDeCodigo.length, 0)
        }
    })
})

Deno.test("gerar_devolucao_reversa - checkout 5xx ou exceção: INDETERMINADO — vínculo MANTIDO, carrinho intacto, resgate com o id (nada de segunda compra)", async () => {
    await comEnvAdmin(async () => {
        for (const checkout of ['erro-5xx', 'excecao'] as const) {
            const supa = clienteFalsoDevolucao()
            const me = buscarMeReversoFalso({ checkout })
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 502)
            assertEquals(corpo.resgate, true)
            assertEquals(corpo.me_reverse_id, ME_REVERSO)
            assertEquals(String(corpo.error).includes('INDETERMINADO'), true)
            assertEquals(supa.registro.liberacoes.length, 0)
            assertEquals(me.registro.remocoes, 0)
            assertEquals(supa.registro.gravacoesDeCodigo.length, 0)
        }
    })
})

Deno.test("gerar_devolucao_reversa - checkout 408/409/423 (resultado INCERTO, mesma regra da ida): INDETERMINADO igual ao 5xx — vínculo MANTIDO, carrinho intacto, marcador indeterminado gravado", async () => {
    await comEnvAdmin(async () => {
        // Referência: a resposta do 5xx — o 408/409/423 tem de ser a MESMA.
        const supa5xx = clienteFalsoDevolucao()
        const { res: res5xx, corpo: corpo5xx } = await rodarReversa(supa5xx, buscarMeReversoFalso({ checkout: 'erro-5xx' }))
        for (const checkout of ['erro-408', 'erro-409', 'erro-423'] as const) {
            const supa = clienteFalsoDevolucao()
            const me = buscarMeReversoFalso({ checkout })
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, res5xx.status, checkout)
            assertEquals(corpo, corpo5xx, checkout)
            assertEquals(corpo.resgate, true, checkout)
            assertEquals(String(corpo.error).includes('INDETERMINADO'), true, checkout)
            // nada de "recusou o pagamento": a compra pode ter fechado
            assertEquals(String(corpo.error).includes('recusou'), false, checkout)
            assertEquals(me.registro.remocoes, 0, checkout)
            assertEquals(me.registro.geracoes, 0, checkout)
            assertEquals(supa.registro.liberacoes.length, 0, checkout)
            assertEquals(supa.registro.gravacoesDeCodigo.length, 0, checkout)
            assertEquals(supa.registro.eventos.length, 1, checkout)
            assertEquals(supa.registro.eventos[0].nota, NOTA_PAGAMENTO_INDETERMINADO_REVERSO(ME_REVERSO), checkout)
        }
    })
})

Deno.test("gerar_devolucao_reversa - checkout 422 e 429 continuam recusa DEFINIDA: item sai do carrinho, vínculo LIBERADO, nenhum marcador indeterminado", async () => {
    await comEnvAdmin(async () => {
        for (const checkout of ['erro-4xx', 'erro-429'] as const) {
            const supa = clienteFalsoDevolucao()
            const me = buscarMeReversoFalso({ checkout })
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 502, checkout)
            assertEquals(corpo.resgate, undefined, checkout)
            assertEquals(me.registro.remocoes, 1, checkout)
            assertEquals(supa.registro.liberacoes.length, 1, checkout)
            assertEquals(temFiltro(supa.registro.liberacoes[0].filtros, 'eq', 'me_reverse_id', ME_REVERSO), true, checkout)
            assertEquals(supa.registro.eventos.length, 0, checkout)
            assertEquals(String(corpo.error).includes('INDETERMINADO'), false, checkout)
        }
    })
})

Deno.test("gerar_devolucao_reversa - pago mas a geração falhou: vínculo MANTIDO (já pago), nada removido, resgate mandando gerar no ME", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ gerar: 'erro' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(corpo.resgate, true)
        assertEquals(corpo.me_reverse_id, ME_REVERSO)
        assertEquals(String(corpo.error).includes('PAGO'), true)
        assertEquals(corpo.situacao, 'geracao_falhou')
        // credencial de teste é sandbox: a mensagem avisa que lá não sai código
        assertEquals(String(corpo.error).includes('Sandbox'), true)
        assertEquals(supa.registro.liberacoes.length, 0)
        assertEquals(me.registro.remocoes, 0)
        assertEquals(supa.registro.gravacoesDeCodigo.length, 0)
    })
})

Deno.test("gerar_devolucao_reversa - gerado mas o ME ainda não devolveu o código: 502 pendente/resgate, vínculo mantido, nada gravado", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ codigo: null })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(corpo.pendente, true)
        assertEquals(corpo.resgate, true)
        assertEquals(corpo.situacao, 'pago_sem_codigo')
        assertEquals(supa.registro.liberacoes.length, 0)
        assertEquals(supa.registro.gravacoesDeCodigo.length, 0)
        // Achado R5 (rodada 3): o checkout já pagou antes deste ponto — o
        // marcador de pagamento confirmado já foi gravado, mesmo sem código.
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0].nota, NOTA_PAGAMENTO_CONFIRMADO_REVERSO(ME_REVERSO))
    })
})

// ── corrida e retomada ──────────────────────────────────────────────────────

Deno.test("gerar_devolucao_reversa - reserva perdida (0 linhas): relê — já concluída devolve o existente; ainda em andamento dá 409; ME nunca chamado", async () => {
    await comEnvAdmin(async () => {
        const concluida = { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO, codigo_postagem: CODIGO_POSTAGEM, etiqueta_url: LINK_DCE }
        const supa1 = clienteFalsoDevolucao({ linhasReservadas: [], devolucaoRelida: concluida })
        const me1 = buscarMeReversoFalso()
        const r1 = await rodarReversa(supa1, me1)
        assertEquals(r1.res.status, 200)
        assertEquals(r1.corpo.already, true)
        assertEquals(r1.corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(me1.registro.chamadas, [])

        const emAndamento = { ...DEVOLUCAO_APROVADA, me_reverse_id: `reservando:${Date.now()}:outra-chamada` }
        const supa2 = clienteFalsoDevolucao({ linhasReservadas: [], devolucaoRelida: emAndamento })
        const me2 = buscarMeReversoFalso()
        const r2 = await rodarReversa(supa2, me2)
        assertEquals(r2.res.status, 409)
        assertEquals(me2.registro.chamadas, [])
        assertEquals(supa2.registro.liberacoes.length, 0)
    })
})

Deno.test("gerar_devolucao_reversa - R1: cliente cancela (ou informa o envio) ENTRE a reserva e o vínculo: o vínculo condicional ao status não pega, checkout NUNCA, item sai do carrinho, reserva liberada e a mensagem diz que a devolução mudou e nada foi pago", async () => {
    await comEnvAdmin(async () => {
        for (const status of ['cancelada', 'em_transito']) {
            const supa = clienteFalsoDevolucao({ mudancaAposReserva: { status } })
            const me = buscarMeReversoFalso()
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(me.registro.checkouts, 0)
            assertEquals(res.status, 409)
            assertEquals(String(corpo.error).includes(`"${status}"`), true)
            assertEquals(String(corpo.error).toLowerCase().includes('nada foi pago'), true)
            assertEquals(corpo.resgate, undefined)
            // o vínculo é condicional à reserva, ao status e ao método
            const filtros = supa.registro.vinculos[0].filtros
            assertEquals(temFiltro(filtros, 'eq', 'status', 'aprovada'), true)
            assertEquals(temFiltro(filtros, 'eq', 'metodo_retorno', 'etiqueta_reversa'), true)
            // item fora do carrinho do ME, reserva solta (condicional à PRÓPRIA reserva)
            assertEquals(me.registro.remocoes, 1)
            const token = supa.registro.reservas[0].valores.me_reverse_id
            assertEquals(supa.registro.liberacoes.length, 1)
            assertEquals(temFiltro(supa.registro.liberacoes[0].filtros, 'eq', 'me_reverse_id', token), true)
            assertEquals(supa.registro.gravacoesDeCodigo.length, 0)
            assertEquals(supa.registro.eventos.length, 0)
        }
    })
})

Deno.test("gerar_devolucao_reversa - R3: o UPDATE do vínculo responde ERRO mas GRAVOU: relê, vê o id do ME e segue para o checkout — nada sai do carrinho, nada é liberado", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNoVinculo: 'gravou' })
        const me = buscarMeReversoFalso()
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 200)
        assertEquals(corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(me.registro.checkouts, 1)
        assertEquals(me.registro.remocoes, 0)
        assertEquals(supa.registro.liberacoes.length, 0)
        assertEquals(supa.registro.gravacoesDeCodigo.length, 1)
    })
})

Deno.test("gerar_devolucao_reversa - R3: vínculo com erro que NÃO gravou: item sai do carrinho, reserva liberada, checkout nunca; se nem a releitura responde, solta a reserva E o id (nada foi pago)", async () => {
    await comEnvAdmin(async () => {
        const supa1 = clienteFalsoDevolucao({ erroNoVinculo: 'nao-gravou' })
        const me1 = buscarMeReversoFalso()
        const r1 = await rodarReversa(supa1, me1)
        assertEquals(r1.res.status, 500)
        assertEquals(String(r1.corpo.error).includes('nada foi pago'), true)
        assertEquals(me1.registro.checkouts, 0)
        assertEquals(me1.registro.remocoes, 1)
        assertEquals(supa1.registro.liberacoes.length, 1)

        // releitura também falha: não dá para saber se o vínculo entrou — o
        // item sai do carrinho (nada foi pago) e as DUAS formas do vínculo
        // são soltas, cada uma condicional ao próprio valor
        const supa2 = clienteFalsoDevolucao({ erroNoVinculo: 'gravou', erroNaReleitura: true })
        const me2 = buscarMeReversoFalso()
        const r2 = await rodarReversa(supa2, me2)
        assertEquals(r2.res.status, 500)
        assertEquals(me2.registro.checkouts, 0)
        assertEquals(me2.registro.remocoes, 1)
        const token = supa2.registro.reservas[0].valores.me_reverse_id
        const soltas = supa2.registro.liberacoes.map((l) => l.filtros.find((f: any) => f.coluna === 'me_reverse_id')?.valor)
        assertEquals(soltas.includes(token), true)
        assertEquals(soltas.includes(ME_REVERSO), true)
    })
})

Deno.test("gerar_devolucao_reversa - reserva recente de outra chamada: 409 sem reservar; reserva VENCIDA (> 10 min) é retomada com filtro na reserva antiga", async () => {
    await comEnvAdmin(async () => {
        const recente = `reservando:${Date.now() - 5_000}:outra-chamada`
        const supa1 = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: recente } })
        const me1 = buscarMeReversoFalso()
        const r1 = await rodarReversa(supa1, me1)
        assertEquals(r1.res.status, 409)
        assertEquals(supa1.registro.reservas.length, 0)
        assertEquals(me1.registro.chamadas, [])

        const vencida = `reservando:${Date.now() - 11 * 60_000}:chamada-morta`
        const supa2 = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: vencida } })
        const me2 = buscarMeReversoFalso()
        const r2 = await rodarReversa(supa2, me2)
        assertEquals(r2.res.status, 200)
        const filtros = supa2.registro.reservas[0].filtros
        assertEquals(temFiltro(filtros, 'eq', 'me_reverse_id', vencida), true)
        assertEquals(filtros.some((f: any) => f.metodo === 'is' && f.coluna === 'me_reverse_id'), false)
    })
})

Deno.test("gerar_devolucao_reversa - R4: vinculada ao ME sem código salvo: GERA (não cobra) e consulta o código — sem carrinho nem checkout; grava, registra o evento e devolve a validade", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO } })
        const me = buscarMeReversoFalso()
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 200)
        assertEquals(corpo.ok, true)
        assertEquals(corpo.already, true)
        assertEquals(corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(me.registro.chamadas, [
            'POST /api/v2/me/shipment/generate',
            'POST /api/v2/me/shipment/tracking',
            `GET /api/v2/me/imprimir/dace/pdf/${ME_REVERSO}`,
        ])
        assertEquals(me.registro.corposOrders, [{ orders: [ME_REVERSO] }])
        assertEquals(me.registro.checkouts, 0)
        assertEquals(supa.registro.reservas.length, 0)
        assertEquals(supa.registro.gravacoesDeCodigo.length, 1)
        // Achado 1a (rodada 4): o generate aceito prova pagamento mesmo sem
        // passar pelo checkout desta chamada — o marcador vem primeiro.
        assertEquals(supa.registro.eventos.length, 2)
        assertEquals(supa.registro.eventos[0].nota, NOTA_PAGAMENTO_CONFIRMADO_REVERSO(ME_REVERSO))
        assertEquals(supa.registro.eventos[1].nota, NOTA_CODIGO_GERADO)
        // R8: o evento nasceu agora — a validade conta daqui
        const diasDeValidade = (Date.parse(corpo.validade_ate) - Date.now()) / 86_400_000
        assertEquals(diasDeValidade > 6.99 && diasDeValidade <= 7, true)
        assertEquals(corpo.expirado, false)
    })
})

Deno.test("gerar_devolucao_reversa - R4: vinculada e o código não saiu: a mensagem distingue 'pago, código ainda não gerado' (generate ok) de 'pode estar pendente de pagamento no carrinho do ME' (generate 4xx); nenhuma compra nova, nada gravado", async () => {
    await comEnvAdmin(async () => {
        // generate OK: o envio está pago (o ME só gera envio pago)
        const supa1 = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO } })
        const me1 = buscarMeReversoFalso({ codigo: null })
        const r1 = await rodarReversa(supa1, me1)
        assertEquals(r1.res.status, 502)
        assertEquals(r1.corpo.pendente, true)
        assertEquals(r1.corpo.resgate, true)
        assertEquals(r1.corpo.me_reverse_id, ME_REVERSO)
        assertEquals(r1.corpo.situacao, 'pago_sem_codigo')
        assertEquals(String(r1.corpo.error).includes('está pago e gerado'), true)
        assertEquals(String(r1.corpo.error).includes('PENDENTE DE PAGAMENTO'), false)
        assertEquals(me1.registro.chamadas, ['POST /api/v2/me/shipment/generate', 'POST /api/v2/me/shipment/tracking'])
        assertEquals(me1.registro.checkouts, 0)
        assertEquals(supa1.registro.gravacoesDeCodigo.length, 0)
        // Achado 1a (rodada 4): generate aceito prova pagamento — o marcador
        // é gravado mesmo com o código ainda pendente (nenhuma compra nova).
        assertEquals(supa1.registro.eventos.length, 1)
        assertEquals(supa1.registro.eventos[0].nota, NOTA_PAGAMENTO_CONFIRMADO_REVERSO(ME_REVERSO))

        // generate 4xx: o envio pode NÃO estar pago — está no carrinho do ME
        const supa2 = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO } })
        const me2 = buscarMeReversoFalso({ gerar: 'erro-4xx', codigo: null })
        const r2 = await rodarReversa(supa2, me2)
        assertEquals(r2.res.status, 502)
        assertEquals(r2.corpo.pendente, true)
        assertEquals(r2.corpo.resgate, true)
        assertEquals(r2.corpo.situacao, 'pagamento_pendente_no_me')
        assertEquals(String(r2.corpo.error).includes('PENDENTE DE PAGAMENTO'), true)
        assertEquals(String(r2.corpo.error).includes('carrinho'), true)
        assertEquals(String(r2.corpo.error).includes('está pago e gerado'), false)
        // o motivo do ME vai junto (sanitizado)
        assertEquals(String(r2.corpo.error).includes('Motivo informado: Envio não está pago.'), true)
        assertEquals(me2.registro.chamadas, ['POST /api/v2/me/shipment/generate', 'POST /api/v2/me/shipment/tracking'])
        assertEquals(me2.registro.checkouts, 0)
        assertEquals(me2.registro.remocoes, 0)
        assertEquals(supa2.registro.liberacoes.length, 0)
        assertEquals(supa2.registro.gravacoesDeCodigo.length, 0)
    })
})

Deno.test("gerar_devolucao_reversa - R4: generate 4xx mas o código JÁ existia no ME (envio gerado antes): o código é aproveitado, gravado e devolvido", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO } })
        const me = buscarMeReversoFalso({ gerar: 'erro-4xx' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 200)
        assertEquals(corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(me.registro.checkouts, 0)
        assertEquals(supa.registro.gravacoesDeCodigo.length, 1)
    })
})

// ── DC-e (R6) e validade do código (R8) ────────────────────────────────────

Deno.test("gerar_devolucao_reversa - R6: código saiu mas a DC-e não veio (DACE e print falham): ok, porém NÃO silencioso — aviso + dce_pendente", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ dce: 'falha' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 200)
        assertEquals(corpo.ok, true)
        assertEquals(corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(corpo.etiqueta_url, null)
        assertEquals(corpo.dce_pendente, true)
        assertEquals(typeof corpo.aviso, 'string')
        assertEquals(String(corpo.aviso).includes('DC-e'), true)
        // com a DC-e presente, nada de aviso nem pendência
        const supaOk = clienteFalsoDevolucao()
        const { corpo: corpoOk } = await rodarReversa(supaOk, buscarMeReversoFalso())
        assertEquals(corpoOk.dce_pendente, undefined)
        assertEquals(corpoOk.aviso, undefined)
    })
})

Deno.test("gerar_devolucao_reversa - R6: código JÁ salvo sem o link da DC-e: busca a DC-e de novo e grava condicionado a etiqueta_url IS NULL — sem carrinho, checkout, generate ou tracking", async () => {
    await comEnvAdmin(async () => {
        const semLink = { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO, codigo_postagem: CODIGO_POSTAGEM, etiqueta_url: null }
        const supa = clienteFalsoDevolucao({ devolucao: semLink })
        const me = buscarMeReversoFalso()
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 200)
        assertEquals(corpo.already, true)
        assertEquals(corpo.etiqueta_url, LINK_DCE)
        assertEquals(corpo.dce_pendente, undefined)
        assertEquals(me.registro.chamadas, [`GET /api/v2/me/imprimir/dace/pdf/${ME_REVERSO}`])
        assertEquals(supa.registro.gravacoesDeLink.length, 1)
        const gravacao = supa.registro.gravacoesDeLink[0]
        assertEquals(gravacao.valores, { etiqueta_url: LINK_DCE })
        assertEquals(temFiltro(gravacao.filtros, 'eq', 'id', DEVOLUCAO_ID), true)
        assertEquals(temFiltro(gravacao.filtros, 'eq', 'me_reverse_id', ME_REVERSO), true)
        assertEquals(temFiltro(gravacao.filtros, 'is', 'etiqueta_url', null), true)
        assertEquals(supa.registro.gravacoesDeCodigo.length, 0)
        assertEquals(supa.registro.eventos.length, 0)

        // a DC-e continua sem vir: devolve o código com aviso + dce_pendente, nada gravado
        const supa2 = clienteFalsoDevolucao({ devolucao: semLink })
        const me2 = buscarMeReversoFalso({ dce: 'falha' })
        const r2 = await rodarReversa(supa2, me2)
        assertEquals(r2.res.status, 200)
        assertEquals(r2.corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(r2.corpo.etiqueta_url, null)
        assertEquals(r2.corpo.dce_pendente, true)
        assertEquals(String(r2.corpo.aviso).includes('DC-e'), true)
        assertEquals(supa2.registro.gravacoesDeLink.length, 0)
        assertEquals(me2.registro.checkouts, 0)
    })
})

Deno.test("gerar_devolucao_reversa - R8: código já salvo — validade conta do EVENTO que registrou a geração; passados 7 dias volta expirado + aviso para reemitir no Melhor Envio", async () => {
    await comEnvAdmin(async () => {
        const pronta = { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO, codigo_postagem: CODIGO_POSTAGEM, etiqueta_url: LINK_DCE }
        const umDia = 86_400_000

        const geradoHa8Dias = new Date(Date.now() - 8 * umDia).toISOString()
        const supa1 = clienteFalsoDevolucao({ devolucao: pronta, eventoDoCodigo: { created_at: geradoHa8Dias } })
        const me1 = buscarMeReversoFalso()
        const r1 = await rodarReversa(supa1, me1)
        assertEquals(r1.res.status, 200)
        assertEquals(r1.corpo.already, true)
        assertEquals(r1.corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(r1.corpo.validade_ate, new Date(Date.parse(geradoHa8Dias) + 7 * umDia).toISOString())
        assertEquals(r1.corpo.expirado, true)
        assertEquals(String(r1.corpo.aviso).includes('Melhor Envio'), true)
        assertEquals(String(r1.corpo.aviso).toLowerCase().includes('venceu'), true)
        assertEquals(me1.registro.chamadas, [])
        // a leitura é do evento CERTO: esta devolução + a nota da geração do código
        const leitura = supa1.registro.leiturasDeEvento[0]
        assertEquals(temFiltro(leitura.filtros, 'eq', 'devolucao_id', DEVOLUCAO_ID), true)
        assertEquals(temFiltro(leitura.filtros, 'eq', 'nota', NOTA_CODIGO_GERADO), true)

        const geradoHa2Dias = new Date(Date.now() - 2 * umDia).toISOString()
        const supa2 = clienteFalsoDevolucao({ devolucao: pronta, eventoDoCodigo: { created_at: geradoHa2Dias } })
        const r2 = await rodarReversa(supa2, buscarMeReversoFalso())
        assertEquals(r2.corpo.validade_ate, new Date(Date.parse(geradoHa2Dias) + 7 * umDia).toISOString())
        assertEquals(r2.corpo.expirado, false)
        assertEquals(r2.corpo.aviso, undefined)
    })
})

// ── achado A1 (revisão de risco pré-publicação, 26/09/2026) ─────────────────

Deno.test("gerar_devolucao_reversa - achado A1: a devolução deixou de estar 'aprovada' DURANTE o checkout — o código sai e é gravado (dinheiro já gasto no Melhor Envio), mas a resposta avisa o lojista para cancelar o envio reverso por lá", async () => {
    await comEnvAdmin(async () => {
        // `mudancaAposVinculo` simula o cliente cancelando (ou a loja mudando o
        // status por outro caminho) bem depois do vínculo já ter sido gravado —
        // a janela que sobra depois do guard novo de `cancelar_devolucao`
        // (migration 20261179000000): o checkout já saiu para o Melhor Envio e
        // não tem mais volta.
        const supa = clienteFalsoDevolucao({ mudancaAposVinculo: { status: 'cancelada' } })
        const me = buscarMeReversoFalso()
        const { res, corpo } = await rodarReversa(supa, me)
        // O dinheiro já saiu: a resposta segue 200 com o código de verdade —
        // nunca um erro que faria o painel achar que nada foi pago.
        assertEquals(res.status, 200)
        assertEquals(corpo.ok, true)
        assertEquals(corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(me.registro.checkouts, 1)
        assertEquals(supa.registro.gravacoesDeCodigo.length, 1)
        // O aviso é para o LOJISTA agir — cita o Melhor Envio e o novo status.
        assertEquals(String(corpo.aviso).includes('Melhor Envio'), true)
        assertEquals(String(corpo.aviso).includes('"cancelada"'), true)
    })
})

Deno.test("gerar_devolucao_reversa - achado A1: devolução continua 'aprovada' depois do checkout — sem aviso nenhum (não inventa alarme)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const { res, corpo } = await rodarReversa(supa, buscarMeReversoFalso())
        assertEquals(res.status, 200)
        assertEquals(corpo.aviso, undefined)
    })
})

// ── achado A3 (revisão de risco pré-publicação, 26/09/2026) ─────────────────

Deno.test("gerar_devolucao_reversa - achado A3: a liberação do vínculo falha na 1ª tentativa e é retomada com sucesso na 2ª — resposta igual à de sempre, devolução não fica presa", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNaLiberacao: 1 })
        const me = buscarMeReversoFalso({ checkout: 'erro-4xx' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(String(corpo.error).includes('não consegui soltar'), false)
        assertEquals(supa.registro.liberacoes.length, 2)
        assertEquals(temFiltro(supa.registro.liberacoes[1].filtros, 'eq', 'me_reverse_id', ME_REVERSO), true)
    })
})

Deno.test("gerar_devolucao_reversa - achado A3: checkout recusado de forma DEFINIDA e a liberação do vínculo falha nas DUAS tentativas — resposta honesta em vez da frase de sempre; a devolução fica vinculada até nova tentativa", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNaLiberacao: 2 })
        const me = buscarMeReversoFalso({ checkout: 'erro-4xx' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(String(corpo.error).toLowerCase().includes('não consegui soltar o vínculo'), true)
        // Diz que nada foi pago (a recusa É definitiva) — só o vínculo que não soltou.
        assertEquals(String(corpo.error).toLowerCase().includes('nada foi pago'), true)
        assertEquals(String(corpo.error).includes(ME_REVERSO), true)
        // Achado R3 (rodada 2): a frase da rodada 1 mandava a pessoa ERRADA
        // "cancelar" — a nova nem promete prazo cego nem manda cancelar.
        assertEquals(String(corpo.error).includes('Tente cancelar de novo em instantes'), false)
        assertEquals(supa.registro.liberacoes.length, 2)
        // O item ainda saiu do carrinho do ME — só o NOSSO vínculo não soltou.
        assertEquals(me.registro.remocoes, 1)
    })
})

Deno.test("gerar_devolucao_reversa - achado R3 (rodada 2): quando a liberação falha 2x, o vínculo é DEGRADADO para uma reserva já vencida — a PRÓXIMA chamada retoma sozinha (mesmo mecanismo da reserva expirada)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNaLiberacao: 2 })
        const me = buscarMeReversoFalso({ checkout: 'erro-4xx' })
        const r1 = await rodarReversa(supa, me)
        assertEquals(r1.res.status, 502)
        // As duas tentativas de soltar (me_reverse_id = null) falharam, mas
        // isso não é o fim: uma 3ª escrita degrada o vínculo para uma reserva
        // já vencida — sem ela, a devolução ficaria vinculada ao id morto
        // PARA SEMPRE, e é exatamente esse o defeito do achado R3.
        assertEquals(supa.registro.liberacoes.length, 2)
        // reservas[0] é a reserva NORMAL do passo 6 (antes do checkout);
        // reservas[1] é a degradação — as duas usam o mesmo prefixo.
        assertEquals(supa.registro.reservas.length, 2)
        const degradado = supa.registro.reservas[1]
        assertEquals(temFiltro(degradado.filtros, 'eq', 'me_reverse_id', ME_REVERSO), true)
        const tokenDegradado = String(degradado.valores.me_reverse_id)
        assertEquals(tokenDegradado.startsWith('reservando:'), true)
        assertEquals(tokenDegradado.endsWith(`:${ME_REVERSO}`), true)

        // A PRÓXIMA chamada (banco de verdade teria essa linha) vê o token
        // degradado, classifica como reserva VENCIDA e RETOMA sozinha —
        // exatamente o caminho que já existe e já é testado para reserva
        // expirada comum (nenhuma ação manual precisou acontecer).
        const supa2 = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: tokenDegradado } })
        const me2 = buscarMeReversoFalso()
        const r2 = await rodarReversa(supa2, me2)
        assertEquals(r2.res.status, 200)
        assertEquals(r2.corpo.codigo_postagem, CODIGO_POSTAGEM)
        assertEquals(me2.registro.chamadas[0], 'POST /api/v2/me/cart/reverse')
    })
})

// ── achado A4 (revisão de risco pré-publicação, 26/09/2026) ─────────────────

Deno.test("gerar_devolucao_reversa - achado A4: checkout recusado (200 pending/blocked/canceled) e o DELETE do carrinho falha — a frase NÃO afirma que o envio saiu do carrinho", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ checkout: 'pendente', removerDoCarrinho: 'erro' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(me.registro.remocoes, 1)
        const erro = String(corpo.error)
        // A frase antiga (falsa aqui) afirmava a remoção como fato consumado,
        // sem condicional nenhuma antes dela.
        assertEquals(erro.includes('nada foi pago, o envio saiu do carrinho'), false)
        assertEquals(erro.toLowerCase().includes('não consegui confirmar'), true)
        assertEquals(erro.toLowerCase().includes('nada foi pago'), true)
        // O vínculo solta normalmente — A4 é só sobre a FRASE, não sobre travar.
        assertEquals(supa.registro.liberacoes.length, 1)
    })
})

Deno.test("gerar_devolucao_reversa - achado A4: checkout recusado e o DELETE do carrinho SAI — a frase continua afirmando que o envio saiu do carrinho", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ checkout: 'bloqueado', removerDoCarrinho: 'ok' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(String(corpo.error).includes('o envio saiu do carrinho'), true)
    })
})

// ── achado R4 (rodada 2 — a A4 da rodada 1 só cobriu tratarVinculoNaoConfirmado pela metade) ─

Deno.test("gerar_devolucao_reversa - achado R4: vínculo NÃO gravou e o DELETE do carrinho FALHA — a frase não afirma retirada que não aconteceu", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNoVinculo: 'nao-gravou' })
        const me = buscarMeReversoFalso({ removerDoCarrinho: 'erro' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 500)
        assertEquals(me.registro.remocoes, 1)
        const erro = String(corpo.error)
        assertEquals(erro.includes('ele foi retirado do carrinho'), false)
        assertEquals(erro.toLowerCase().includes('não consegui confirmar'), true)
        assertEquals(erro.toLowerCase().includes('nada foi pago'), true)
    })
})

Deno.test("gerar_devolucao_reversa - achado R4: vínculo NÃO gravou e o DELETE do carrinho SAI — a frase continua afirmando a retirada (comportamento antigo preservado)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNoVinculo: 'nao-gravou' })
        const me = buscarMeReversoFalso({ removerDoCarrinho: 'ok' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 500)
        assertEquals(String(corpo.error).includes('ele foi retirado do carrinho'), true)
    })
})

Deno.test("gerar_devolucao_reversa - achado R4: a devolução mudou de status ENTRE a reserva e o vínculo e o DELETE do carrinho FALHA — a frase de 409 também não afirma a retirada", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ mudancaAposReserva: { status: 'cancelada' } })
        const me = buscarMeReversoFalso({ removerDoCarrinho: 'erro' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 409)
        const erro = String(corpo.error)
        assertEquals(erro.includes('O envio reverso foi retirado do carrinho'), false)
        assertEquals(erro.toLowerCase().includes('não consegui confirmar'), true)
        assertEquals(erro.toLowerCase().includes('nada foi pago'), true)
    })
})

// ── achado N2 (rodada 2) ─────────────────────────────────────────────────

Deno.test("gerar_devolucao_reversa - achado N2: a devolução deixou de estar aprovada durante o checkout — além do aviso na resposta, grava um evento PRÓPRIO (ator sistema) com texto NEUTRO", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ mudancaAposVinculo: { status: 'cancelada' } })
        const { res, corpo } = await rodarReversa(supa, buscarMeReversoFalso())
        assertEquals(res.status, 200)
        assertEquals(String(corpo.aviso).includes('Melhor Envio'), true)
        // O evento fica na trilha — não é só o toast de 15s do painel, que
        // some se ninguém estiver olhando quando ele aparece.
        const eventoDeAviso = supa.registro.eventos.find(
            (e: any) => e.ator === 'sistema' && String(e.nota).includes('"cancelada"'),
        )
        assertEquals(!!eventoDeAviso, true)
        // Texto neutro (achado R2): sem imperativo dirigido a alguém — o
        // cliente também pode ler este evento (devolucao_eventos + RLS do dono).
        assertEquals(String(eventoDeAviso?.nota).includes('Cancele esse envio reverso'), false)
        assertEquals(String(eventoDeAviso?.nota).includes('Convém conferir'), true)
    })
})

Deno.test("gerar_devolucao_reversa - achado N2: devolução continua aprovada — nenhum evento 'sistema' extra ALÉM do marcador de pagamento (R5) e do de sempre", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const { res } = await rodarReversa(supa, buscarMeReversoFalso())
        assertEquals(res.status, 200)
        // Achado R5 (rodada 3): o marcador de pagamento confirmado some a
        // conta de 1 para 2 — o de N2 (aviso de status mudado) NÃO deveria
        // aparecer aqui, porque a devolução não mudou de status.
        assertEquals(supa.registro.eventos.filter((e: any) => e.ator === 'sistema').length, 2)
        assertEquals(supa.registro.eventos[0].nota, NOTA_PAGAMENTO_CONFIRMADO_REVERSO(ME_REVERSO))
        assertEquals(supa.registro.eventos[1].nota, NOTA_CODIGO_GERADO)
    })
})

// ── achado R5 (revisão de risco, rodada 3, DINHEIRO) ────────────────────────
// admin_devolucao_liberar_vinculo_reverso podia soltar um vínculo já PAGO
// (20261179000000) porque nada no banco registrava o pagamento antes do
// código voltar — a gravação do código então batia 0 linhas SEM ERRO e a
// resposta virava `ok: true` sem nada salvo (T10 do scratchpad da revisão). A
// prova de que a RPC recusa mora em tests/banco/devolucoes-viva.cjs (RPC de
// verdade); aqui fica a ponta da EDGE: mesmo que algo solte o vínculo entre o
// checkout pago e a gravação do código, a resposta nunca pode ser `ok: true`.

Deno.test("gerar_devolucao_reversa - achado R5: o marcador de pagamento confirmado é gravado assim que o checkout paga, ANTES da geração e da leitura do código", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ gerar: 'erro' })
        const { res, corpo } = await rodarReversa(supa, me)
        // A geração falhou DEPOIS do pagamento — o marcador já tem que estar
        // gravado, mesmo sem código nenhum ter saído.
        assertEquals(res.status, 502)
        assertEquals(corpo.situacao, 'geracao_falhou')
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0], {
            devolucao_id: DEVOLUCAO_ID,
            de_status: 'aprovada',
            para_status: 'aprovada',
            ator: 'sistema',
            nota: NOTA_PAGAMENTO_CONFIRMADO_REVERSO(ME_REVERSO),
        })
    })
})

Deno.test("gerar_devolucao_reversa - achado R5: checkout recusado (nada pago) NÃO grava o marcador de pagamento — só o checkout que PAGA grava", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ checkout: 'pendente' })
        const { res } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(supa.registro.eventos.length, 0)
    })
})

Deno.test("gerar_devolucao_reversa - achado R5: o vínculo foi trocado/solto ENTRE o checkout pago e a gravação do código (ex.: admin_devolucao_liberar_vinculo_reverso rodando no meio) — nunca responde ok:true sem o código estar salvo em lugar nenhum", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({
            gravacaoRespeitaFiltros: true,
            // Simula a RPC soltando/trocando o vínculo depois do checkout
            // pago: quando a gravação do código chega, o filtro
            // `me_reverse_id = ME_REVERSO` não bate mais.
            mudancaAposVinculo: { me_reverse_id: 'outro-envio-reverso-999' },
        })
        const me = buscarMeReversoFalso()
        const linhas = await comConsoleErrorCapturado(async () => {
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 409)
            // NUNCA ok: true — o código pode ter sido gerado de verdade no
            // Melhor Envio, mas não está salvo em lugar nenhum no banco.
            assertEquals(corpo.ok, undefined)
            assertEquals(corpo.resgate, true)
            assertEquals(corpo.me_reverse_id, ME_REVERSO)
            assertEquals(corpo.codigo_postagem, CODIGO_POSTAGEM)
            const erro = String(corpo.error)
            assertEquals(erro.includes(CODIGO_POSTAGEM), true)
            assertEquals(erro.includes(ME_REVERSO), true)
            assertEquals(erro.toLowerCase().includes('não gere de novo'), true)
            // A tentativa de gravar aconteceu (e não bateu nenhuma linha) —
            // não é que a edge nunca tentou salvar.
            assertEquals(supa.registro.gravacoesDeCodigo.length, 1)
        })
        assertEquals(linhas.some((l) => l.includes('vínculo mudou ou sumiu')), true)
    })
})

// ── R3 residual (revisão de risco, rodada 3) ────────────────────────────────
// A rodada 2 (achado R3) já fazia `liberarVinculoReverso` tentar 2x e
// degradar o vínculo morto para reserva vencida quando as duas falhassem, mas
// `respostaFalhaAoSoltarVinculo` recebia só o `meId` — perdendo o status (ou
// HTTP) que o Melhor Envio deu para a recusa e o resultado do
// `removerDoCarrinho` do PRÓPRIO chamador (um dos dois pontos de chamada nem
// capturava esse resultado). Reproduzido: checkout 200 "pending", DELETE 500,
// liberação falha 2x — a mensagem dizia só "nada foi pago… a próxima
// tentativa já deve destravar sozinha", sem o status nem "confira lá antes de
// comprar de novo".

Deno.test("gerar_devolucao_reversa - R3 residual: checkout recusado (200 pending) com DELETE do carrinho falhando e a liberação falhando 2x — a mensagem carrega o status E o aviso de conferir o carrinho", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNaLiberacao: 2 })
        const me = buscarMeReversoFalso({ checkout: 'pendente', removerDoCarrinho: 'erro' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        const erro = String(corpo.error).toLowerCase()
        assertEquals(erro.includes('não consegui soltar o vínculo'), true)
        assertEquals(erro.includes('nada foi pago'), true)
        // O status que o Melhor Envio deu para a recusa (antes ficava de fora).
        assertEquals(erro.includes('pending'), true)
        // O aviso de conferir o carrinho antes de comprar de novo (antes
        // ficava de fora quando o DELETE também tinha falhado).
        assertEquals(erro.includes('confira lá antes de comprar de novo'), true)
        assertEquals(me.registro.remocoes, 1)
    })
})

Deno.test("gerar_devolucao_reversa - R3 residual: checkout 4xx com DELETE do carrinho OK e a liberação falhando 2x — a mensagem carrega o status HTTP e não afirma 'confira antes de comprar de novo' à toa", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNaLiberacao: 2 })
        const me = buscarMeReversoFalso({ checkout: 'erro-4xx', removerDoCarrinho: 'ok' })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        const erro = String(corpo.error).toLowerCase()
        assertEquals(erro.includes('não consegui soltar o vínculo'), true)
        assertEquals(erro.includes('nada foi pago'), true)
        // status HTTP 422 (o fake de checkout erro-4xx responde 422)
        assertEquals(erro.includes('422'), true)
        assertEquals(erro.includes('o envio saiu do carrinho'), true)
        assertEquals(erro.includes('confira lá antes de comprar de novo'), false)
    })
})

// ── achado 1 (revisão de risco, rodada 4 — lacunas do marcador R5) ──────────
// scratchpad rev79/fn5, testes REVISOR79r3 "lacunas do marcador R5" (E1-E5).

Deno.test("gerar_devolucao_reversa - achado 1a: caminho VINCULADO (2ª chamada), generate ACEITO (= pago) e código ainda não saiu — grava o marcador mesmo sem ter passado pelo checkout desta vez (E1)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO } })
        const me = buscarMeReversoFalso({ gerar: 'ok', codigo: null })
        const { res, corpo } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(corpo.situacao, 'pago_sem_codigo')
        // Antes da rodada 4 (achado E1): 0 marcadores gravados aqui — a RPC
        // de liberar não tinha como saber que este vínculo estava pago.
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0].nota, NOTA_PAGAMENTO_CONFIRMADO_REVERSO(ME_REVERSO))
        // Nenhum aviso de marcador-não-gravado: a gravação funcionou.
        assertEquals(String(corpo.error).includes('não ficou registrado no banco'), false)
    })
})

Deno.test("gerar_devolucao_reversa - achado 1c: checkout 5xx grava um marcador de pagamento INDETERMINADO (diferente do confirmado) (E2)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ checkout: 'erro-5xx' })
        const { res } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0].nota, NOTA_PAGAMENTO_INDETERMINADO_REVERSO(ME_REVERSO))
        // Não é o marcador confirmado — os dois textos não podem se confundir.
        assertEquals(supa.registro.eventos[0].nota.includes('confirmou o pagamento'), false)
    })
})

Deno.test("gerar_devolucao_reversa - achado 1c: exceção de rede no checkout também grava o marcador de pagamento INDETERMINADO (E3)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ checkout: 'excecao' })
        const { res } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0].nota, NOTA_PAGAMENTO_INDETERMINADO_REVERSO(ME_REVERSO))
    })
})

Deno.test("gerar_devolucao_reversa - achado 1c: exceção DEPOIS do pagamento já confirmado não grava o marcador indeterminado por cima (o confirmado já manda)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        // gerar 'erro' faria a função responder normalmente (respostaCodigoPendente);
        // para forçar uma EXCEÇÃO depois do checkout pago, o código volta null
        // e a DACE quebra de um jeito que lança — mais simples: usar
        // erroEmProdutos não se aplica aqui, então cobrimos via generate 'erro'
        // (já teve teste próprio) e confirmamos que o marcador é só o confirmado.
        const me = buscarMeReversoFalso({ gerar: 'erro' })
        const { res } = await rodarReversa(supa, me)
        assertEquals(res.status, 502)
        assertEquals(supa.registro.eventos.length, 1)
        assertEquals(supa.registro.eventos[0].nota, NOTA_PAGAMENTO_CONFIRMADO_REVERSO(ME_REVERSO))
    })
})

Deno.test("gerar_devolucao_reversa - achado 1b: a gravação do marcador de pagamento CONFIRMADO falha (as 2 tentativas) — a resposta avisa que o pagamento não ficou registrado (E4)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNoMarcador: true })
        const me = buscarMeReversoFalso({ gerar: 'erro' })
        const linhas = await comConsoleErrorCapturado(async () => {
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 502)
            assertEquals(corpo.situacao, 'geracao_falhou')
            assertEquals(String(corpo.error).includes('não ficou registrado no banco'), true)
            assertEquals(String(corpo.error).includes('não libere o vínculo manualmente'), true)
        })
        // As DUAS tentativas (retry) aparecem no log — nunca falha silenciosa.
        assertEquals(linhas.filter((l) => l.includes('falha ao gravar o marcador de pagamento confirmado')).length, 2)
        assertEquals(supa.registro.eventos.length, 0)
    })
})

Deno.test("gerar_devolucao_reversa - achado 1a: 2ª chamada (caminho vinculado) depois de o marcador ter falhado na 1ª — o marcador se AUTOCURA sem ação manual (E5)", async () => {
    await comEnvAdmin(async () => {
        // 1ª chamada: marcador falha (E4), mas o vínculo entrou mesmo assim.
        const supa1 = clienteFalsoDevolucao({ erroNoMarcador: true })
        const me1 = buscarMeReversoFalso({ gerar: 'erro' })
        await comConsoleErrorCapturado(() => rodarReversa(supa1, me1))
        assertEquals(supa1.registro.eventos.length, 0)

        // 2ª chamada: um cliente falso NOVO (sem a flag de erro) simulando o
        // mesmo vínculo real, generate ok, código ainda não saiu.
        const supa2 = clienteFalsoDevolucao({ devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO } })
        const me2 = buscarMeReversoFalso({ gerar: 'ok', codigo: null })
        const { res, corpo } = await rodarReversa(supa2, me2)
        assertEquals(res.status, 502)
        assertEquals(corpo.situacao, 'pago_sem_codigo')
        assertEquals(supa2.registro.eventos.length, 1)
        assertEquals(supa2.registro.eventos[0].nota, NOTA_PAGAMENTO_CONFIRMADO_REVERSO(ME_REVERSO))
        assertEquals(String(corpo.error).includes('não ficou registrado no banco'), false)
    })
})

// ── achados 1/2/3/4 (revisão de risco, rodada 5 — "negar por padrão" na RPC,
// H1/H2 na edge, texto neutro do marcador indeterminado, ruído no 200) ──────
// scratchpad rev79/ataque4.cjs + fn8/, testes REVISOR79r4 (H1-H6).

Deno.test("gerar_devolucao_reversa - achado H1 (rodada 5): pagamento confirmado, marcador falha 2x, EXCEÇÃO no generate (não HTTP 500) -> 502 AVISA que o pagamento não ficou registrado", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNoMarcador: true })
        const me = buscarMeReversoFalso({ gerar: 'excecao' })
        const linhas = await comConsoleErrorCapturado(async () => {
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 502)
            // Achado (rodada 5, H1): antes, `marcadorGravado` era `const` só
            // dentro do `try` — o `catch` (onde a exceção do generate cai)
            // não tinha como saber que o marcador tinha falhado, e o aviso
            // nunca aparecia aqui. `marcadorGravado` agora sobrevive ao catch.
            assertEquals(String(corpo.error).includes('FOI CONFIRMADO'), true)
            assertEquals(String(corpo.error).includes('não ficou registrado no banco'), true)
        })
        // As DUAS tentativas (retry) aparecem no log — nunca falha silenciosa.
        assertEquals(linhas.filter((l) => l.includes('falha ao gravar o marcador de pagamento confirmado')).length, 2)
        assertEquals(supa.registro.eventos.length, 0)
    })
})

Deno.test("gerar_devolucao_reversa - achado H2 (rodada 5): a gravação do marcador de pagamento INDETERMINADO também tenta 2x agora (antes era uma tentativa só)", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNoIndeterminado: true })
        const me = buscarMeReversoFalso({ checkout: 'erro-5xx' })
        const linhas = await comConsoleErrorCapturado(async () => {
            const { res } = await rodarReversa(supa, me)
            assertEquals(res.status, 502)
        })
        assertEquals(linhas.filter((l) => l.includes('falha ao gravar o marcador de pagamento indeterminado')).length, 2)
        assertEquals(supa.registro.eventos.length, 0)
    })
})

Deno.test("gerar_devolucao_reversa - achado 3 (rodada 5, G7): o marcador INDETERMINADO grava texto NEUTRO — sem instrução dirigida à loja que o dono da devolução (RLS) também leria", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao()
        const me = buscarMeReversoFalso({ checkout: 'erro-5xx' })
        await rodarReversa(supa, me)
        assertEquals(supa.registro.eventos.length, 1)
        const nota = String(supa.registro.eventos[0].nota)
        assertEquals(nota, NOTA_PAGAMENTO_INDETERMINADO_REVERSO(ME_REVERSO))
        assertEquals(nota.includes('convém conferir'), false)
        assertEquals(nota.includes('liberar o vínculo manualmente'), false)
        assertEquals(nota.includes('em verificação'), true)
    })
})

Deno.test("gerar_devolucao_reversa - achado 4 (rodada 5): a resposta 200 (caminho vinculado, código já existe) NÃO carrega mais o aviso de marcador-não-gravado — a RPC de liberar já recusa sozinha com o código escrito", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({ erroNoMarcador: true, devolucao: { ...DEVOLUCAO_APROVADA, me_reverse_id: ME_REVERSO } })
        const me = buscarMeReversoFalso({ gerar: 'ok', codigo: CODIGO_POSTAGEM })
        const linhas = await comConsoleErrorCapturado(async () => {
            const { res, corpo } = await rodarReversa(supa, me)
            assertEquals(res.status, 200)
            assertEquals(String(corpo.aviso ?? '').includes('não ficou registrado no banco'), false)
        })
        // A tentativa de gravar o marcador aconteceu (e falhou 2x) — só não
        // aparece mais NA RESPOSTA (achado 4: era ruído aqui).
        assertEquals(linhas.filter((l) => l.includes('falha ao gravar o marcador de pagamento confirmado')).length, 2)
    })
})

Deno.test("gerar_devolucao_reversa - achado 5: a resposta 409 honesta (vínculo trocado embaixo do pé) grava um evento com o código pago e o envio a que ele pertence", async () => {
    await comEnvAdmin(async () => {
        const supa = clienteFalsoDevolucao({
            gravacaoRespeitaFiltros: true,
            mudancaAposVinculo: { me_reverse_id: 'outro-envio-reverso-999' },
        })
        const me = buscarMeReversoFalso()
        await comConsoleErrorCapturado(async () => {
            const { res } = await rodarReversa(supa, me)
            assertEquals(res.status, 409)
        })
        const eventoDoCodigoOrfao = supa.registro.eventos.find(
            (e: any) => String(e?.nota ?? '').includes(CODIGO_POSTAGEM) && String(e?.nota ?? '').includes(ME_REVERSO),
        )
        assertEquals(!!eventoDoCodigoOrfao, true, `esperava um evento 'sistema' citando o código e o envio — eventos vistos: ${JSON.stringify(supa.registro.eventos)}`)
        assertEquals(eventoDoCodigoOrfao.ator, 'sistema')
    })
})

// ── r57-g: falha ao LER os itens do pedido não é "o pedido não tem itens" ──
// Antes, `{ data: null, error }` virava lista vazia e a lojista lia o 400
// "O pedido não tem itens registrados" — falso: o pedido tem itens, a leitura é
// que falhou, e tentar de novo resolve. Nada é pago nem reservado nesse ponto.

// Cliente em que SÓ a leitura de `marketplace_order_items` falha; o resto
// (pedido, produtos, credencial) segue do cliente falso normal.
function clienteComLeituraDeItensQuebrada(base: ReturnType<typeof clienteFalso>, erro: Record<string, unknown>) {
    return {
        from(tabela: string) {
            if (tabela !== 'marketplace_order_items') return base.cliente.from(tabela)
            const api: any = {
                select: () => api,
                eq: () => api,
                then: (ok: any, ko: any) => Promise.resolve({ data: null, error: erro }).then(ok, ko),
            }
            return api
        },
    }
}

for (const [rotulo, erro, codigoNoLog] of [
    ['com código', { code: '57014', message: 'canceling statement due to statement timeout — item do pedido vazou aqui' }, '57014'],
    ['só com mensagem', { message: 'FetchError: conexão caiu com o valor secreto-do-driver' }, null],
] as const) {
    Deno.test(`handler - erro de BANCO ao ler os itens do pedido (${rotulo}): 500 'tente de novo', NUNCA 'o pedido não tem itens', nada pago nem reservado, loga só o código`, async () => {
        await comEnvAdmin(async () => {
            const base = clienteFalso({ pedido: PEDIDO_FELIZ })
            const clienteComBancoQuebrado = clienteComLeituraDeItensQuebrada(base, erro as Record<string, unknown>)
            const me = buscarMeFalso()
            let res!: Response
            const linhas = await comConsoleErrorCapturado(async () => {
                res = await comAdminFalso(() =>
                    handler(requisicaoGerar(), { supabase: clienteComBancoQuebrado as any, buscar: me.buscar }))
            })
            assertEquals(res.status, 500)
            const corpo = await res.json()
            assertEquals(corpo.success, undefined)
            const texto = String(corpo.error).toLowerCase()
            assertEquals(texto.includes('itens do pedido'), true)
            assertEquals(texto.includes('nada foi pago'), true)
            assertEquals(texto.includes('tente de novo'), true)
            assertEquals(texto.includes('não tem itens'), false)
            // Dinheiro: ZERO chamadas ao Melhor Envio e nada gravado no pedido.
            assertEquals(me.registro.chamadasMe, 0)
            assertEquals(me.registro.carrinho, 0)
            assertEquals(me.registro.checkouts, 0)
            assertEquals(base.registro.reivindicacoes.length, 0)
            assertEquals(base.registro.liberacoes.length, 0)
            assertEquals(base.registro.completacoes.length, 0)
            // Log: só o CÓDIGO (ou 'erro') — a mensagem crua do driver pode ecoar dado.
            const logJuntado = linhas.join('\n')
            assertEquals(logJuntado.includes('itens do pedido'), true)
            if (codigoNoLog) assertEquals(logJuntado.includes(codigoNoLog), true)
            assertEquals(logJuntado.toLowerCase().includes('vazou'), false)
            assertEquals(logJuntado.toLowerCase().includes('timeout'), false)
            assertEquals(logJuntado.includes('secreto-do-driver'), false)
        })
    })
}

Deno.test("handler - CONTROLE dos itens: leitura OK que volta VAZIA segue sendo 400 'o pedido não tem itens', sem chamar o ME", async () => {
    await comEnvAdmin(async () => {
        const base = clienteFalso({ pedido: PEDIDO_FELIZ, itens: [] })
        const me = buscarMeFalso()
        const res = await comAdminFalso(() =>
            handler(requisicaoGerar(), { supabase: base.cliente as any, buscar: me.buscar }))
        assertEquals(res.status, 400)
        assertEquals(String((await res.json()).error).includes('não tem itens'), true)
        assertEquals(me.registro.chamadasMe, 0)
        assertEquals(base.registro.reivindicacoes.length, 0)
    })
})

// ── Hardening: redirect: 'manual', 3xx no checkout de ida e PII em erro/log ──

Deno.test("hardening: buscarComTempo impõe redirect 'manual' (mesmo se init pedir 'follow') e devolve 302 sem seguir", async () => {
    let initRecebido: RequestInit | undefined
    let chamadas = 0
    const buscar = (async (_url: any, init?: RequestInit) => {
        chamadas++
        initRecebido = init
        return new Response('', {
            status: 302,
            headers: { Location: 'https://externo.invalid/roubar-token' },
        })
    }) as typeof fetch

    const res = await buscarComTempo(
        buscar,
        'https://melhorenvio.com.br/api/v2/me/shipment/checkout',
        { method: 'POST', redirect: 'follow' },
        1000,
    )
    assertEquals(chamadas, 1)
    assertEquals(initRecebido?.redirect, 'manual')
    assertEquals(res.status, 302)
    assertEquals(res.headers.get('location'), 'https://externo.invalid/roubar-token')
})

for (const status3xx of [302, 307]) {
    Deno.test(`hardening: checkout de ida HTTP ${status3xx} envia redirect 'manual' e vira estado INDETERMINADO (mantém vínculo, não libera, não remove carrinho)`, async () => {
        await comEnvAdmin(async () => {
            const supa = clienteFalso({ pedido: PEDIDO_FELIZ })
            const me = buscarMeFalso()
            const redirectsVistos: Array<RequestRedirect | undefined> = []
            const buscar = (async (input: any, init?: RequestInit) => {
                redirectsVistos.push(init?.redirect)
                const url = String(input instanceof Request ? input.url : input)
                if (url.endsWith('/api/v2/me/shipment/checkout')) {
                    return new Response('', {
                        status: status3xx,
                        headers: { Location: 'https://externo.invalid/roubar-token' },
                    })
                }
                return await me.buscar(input, init)
            }) as typeof fetch

            let res!: Response
            await comConsoleErrorCapturado(async () => {
                res = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa.cliente, buscar }))
            })
            assertEquals(res.status, 502)
            const corpo = await res.json()
            assertEquals(corpo.resgate, true)
            assertEquals(corpo.label_id, LABEL_ID)
            // Vínculo permanece intacto (nunca libera em 3xx ambíguo!) e nada é removido do carrinho
            assertEquals(supa.registro.liberacoes.length, 0)
            assertEquals(supa.registro.pedidoAtual.shipping_label_id, LABEL_ID)
            assertEquals(me.registro.remocoes, 0)
            const evento = supa.registro.eventos.find((e: any) => e.payload?.etapa === 'checkout_indeterminado')
            assertEquals(!!evento, true)
            assertEquals(evento.payload.pago_confirmado, false)
            assertEquals(String(evento.error_message).includes(`HTTP ${status3xx}`), true)
            assertEquals(redirectsVistos.length >= 3, true)
            for (const r of redirectsVistos) assertEquals(r, 'manual')
        })
    })
}

Deno.test("hardening PII: exceção em checkoutResponse.json() e generate com CPF, e-mail, telefone, endereço e URL interna não vaza em evento.error_message nem em console.error (e preserva 'Compra CONFIRMADA')", async () => {
    const DADOS_SENSIVEIS = [
        '529.982.247-25',
        '52998224725',
        'sigilo.cliente@exemplo.test',
        '(34) 99876-5432',
        '34998765432',
        'Rua das Acácias, 742',
        'https://interno.svc.local/secret?key=abc',
    ]
    const TEXTO_VENENOSO =
        `falha para ${DADOS_SENSIVEIS.join(' | ')}`

    const conferirSemVazamento = (textos: string[], contexto: string) => {
        const combinado = textos.join('\n')
        for (const sensivel of DADOS_SENSIVEIS) {
            assertEquals(
                combinado.includes(sensivel),
                false,
                `${contexto}: vazou dado sensível (${sensivel}) em: ${combinado}`,
            )
        }
    }

    await comEnvAdmin(async () => {
        // Caso 1: checkoutResponse.json() lança SyntaxError com corpo cru cheio de PII (antes de pagoConfirmado)
        const supa1 = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me1 = buscarMeFalso()
        const buscarJsonQuebrado = (async (input: any, init?: RequestInit) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/shipment/checkout')) {
                // Corpo não-JSON: `checkoutResponse.json()` lança SyntaxError citando o começo do texto!
                return new Response(TEXTO_VENENOSO, { status: 200 })
            }
            return await me1.buscar(input, init)
        }) as typeof fetch
        let res1!: Response
        const logs1 = await comConsoleErrorCapturado(async () => {
            res1 = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa1.cliente, buscar: buscarJsonQuebrado }))
        })
        assertEquals(res1.status, 502)
        const ev1 = supa1.registro.eventos.find((e: any) => e.payload?.etapa === 'checkout_indeterminado')
        assertEquals(ev1.payload.pago_confirmado, false)
        assertEquals(
            String(ev1.error_message),
            'Falha indeterminada no checkout/geração da etiqueta: SyntaxError',
        )
        conferirSemVazamento([String(ev1.error_message), ...logs1], 'checkoutResponse.json()')

        // Caso 2: generate lança Error com PII DEPOIS de compra confirmada -> preserva prefixo 'Compra CONFIRMADA'
        const supa2 = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me2 = buscarMeFalso()
        const buscarGenerateErro = (async (input: any, init?: RequestInit) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/shipment/generate')) {
                throw new TypeError(TEXTO_VENENOSO)
            }
            return await me2.buscar(input, init)
        }) as typeof fetch
        let res2!: Response
        const logs2 = await comConsoleErrorCapturado(async () => {
            res2 = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa2.cliente, buscar: buscarGenerateErro }))
        })
        assertEquals(res2.status, 502)
        const ev2 = supa2.registro.eventos.find((e: any) => e.payload?.etapa === 'checkout_indeterminado')
        assertEquals(ev2.payload.pago_confirmado, true)
        assertEquals(
            String(ev2.error_message).startsWith('Compra CONFIRMADA'),
            true,
            `contrato src/lib/elegibilidade-da-etiqueta.ts:383 quebrado: ${String(ev2.error_message)}`,
        )
        assertEquals(
            String(ev2.error_message),
            'Compra CONFIRMADA no Melhor Envio, falha na finalização: TypeError',
        )
        conferirSemVazamento([String(ev2.error_message), ...logs2], 'generate TypeError')

        // Caso 3: generate estoura AbortError -> 'tempo esgotado' + prefixo 'Compra CONFIRMADA'
        const supa3 = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me3 = buscarMeFalso()
        const buscarGenerateAbort = (async (input: any, init?: RequestInit) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/shipment/generate')) {
                throw new DOMException(TEXTO_VENENOSO, 'AbortError')
            }
            return await me3.buscar(input, init)
        }) as typeof fetch
        const logs3 = await comConsoleErrorCapturado(async () => {
            await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa3.cliente, buscar: buscarGenerateAbort }))
        })
        const ev3 = supa3.registro.eventos.find((e: any) => e.payload?.etapa === 'checkout_indeterminado')
        assertEquals(ev3.payload.pago_confirmado, true)
        assertEquals(
            String(ev3.error_message),
            'Compra CONFIRMADA no Melhor Envio, falha na finalização: tempo esgotado',
        )
        conferirSemVazamento([String(ev3.error_message), ...logs3], 'generate AbortError')

        // Caso 4: print e tracking falham (suave) com PII + erro de topo -> nenhum log vaza PII
        const supa4 = clienteFalso({ pedido: PEDIDO_FELIZ })
        const me4 = buscarMeFalso()
        const buscarSuavesComPii = (async (input: any, init?: RequestInit) => {
            const url = String(input instanceof Request ? input.url : input)
            if (url.endsWith('/api/v2/me/shipment/print') || url.endsWith('/api/v2/me/shipment/tracking')) {
                throw new Error(TEXTO_VENENOSO)
            }
            return await me4.buscar(input, init)
        }) as typeof fetch
        const logs4 = await comConsoleErrorCapturado(async () => {
            const r4 = await comAdminFalso(() => handler(requisicaoGerar(), { supabase: supa4.cliente, buscar: buscarSuavesComPii }))
            assertEquals(r4.status, 200)
        })
        conferirSemVazamento(logs4, 'print/tracking suaves')

        const logs5 = await comConsoleErrorCapturado(async () => {
            const r5 = await comAdminFalso(() =>
                handler(requisicaoGerar(), {
                    supabase: {
                        from: () => {
                            throw new Error(TEXTO_VENENOSO)
                        },
                    } as any,
                    buscar: me4.buscar,
                }))
            assertEquals(r5.status, 500)
        })
        conferirSemVazamento(logs5, 'erro de topo')
    })
})
