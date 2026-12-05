// ============================================================================
// Edge function estornar-pagamento — Task 3 da frente "estorno de dinheiro
// pelo app" (plano 20260907).
//
// O CLIQUE DO LOJISTA em "Devolver dinheiro": recebe o refund_id da linha de
// order_refunds (nascida pela RPC de cancelamento ou por solicitar_estorno,
// Task 1), MARCA a linha ANTES de chamar o Mercado Pago, executa pelo
// executor único da Task 2 e grava o resultado.
//
// DINHEIRO — as proteções desta function:
//   * Admin-only: JWT do lojista validado com anon key e o papel ATUAL
//     exigido nas DUAS fontes — app_metadata do usuário que o Auth carrega
//     do banco E profiles com service role (a regra de is_admin_atual(),
//     20261197000000). Não-admin, ou admin rebaixado em qualquer das duas,
//     não lê NADA.
//   * A MARCA ANTES DO MP: `UPDATE order_refunds SET
//     status='em_processamento', tentativas=tentativas+1 WHERE id=$1 AND
//     status IN ('solicitado','em_processamento') AND tentativas=<lido>`.
//     Se 0 linhas voltaram, outro executor (cron/webhook/clique paralelo)
//     mudou a linha no meio — 409 sem chamar o MP. O `tentativas=<lido>` é
//     o que dá ao clique paralelo o 409 (o status sozinho não dá: a marca
//     do primeiro já deixa em_processamento). A fila do cron (Task 4) marca
//     só linhas `solicitado`, onde o status já é o CAS.
//   * A CHAVE DE IDEMPOTÊNCIA é o order_refunds.id (linha.id), SEMPRE —
//     quem monta o header é o executor (Task 2); esta function só garante
//     que a linha certa (o id certo) chega a ele.
//   * A CONCLUSÃO É ATÔMICA pela RPC concluir_estorno (migration
//     2026110000100): status da linha + soma de valor_estornado +
//     virada condicional de payment_status numa transação só — a edge NUNCA
//     soma valor_estornado na mão. A mesma RPC serve ao cron (T4) e ao
//     webhook (T5). No banco a RPC NÃO tem grant a authenticated (régua
//     confirmar_pagamento, laudo C1 do PR #439): esta edge chama com
//     SERVICE ROLE — a autorização do clique do lojista é AQUI (porta de
//     admin acima), não no banco.
//   * O TOKEN DO MP vem de resolverCredenciaisMp (_shared/credenciais-mp.ts,
//     tarefa mp-2): a chave do LOJISTA quando ela existe, a do ambiente
//     (MP_ACCESS_TOKEN) só quando não há cadastro nenhum, e NENHUMA quando o
//     cadastro existe mas não dá para decifrar. SEM token a function falha
//     ANTES de marcar a linha (nada fica preso em_processamento por falta de
//     configuração). Nunca se decide NADA de dinheiro pelo prefixo do token.
//   * Timeout: o buscar entregue ao executor já embute o fetchComTempo de
//     15 s (padrão da casa) — o executor pode ter o seu, e o de fora é o
//     freio garantido.
//
// ANTI-COLISÃO COM A TASK 2: o executor (_shared/estorno.ts) nasce em
// paralelo nesta frente. Esta function codifica contra a INTERFACE
// documentada no plano (LinhaEstorno/PedidoParaEstorno/ResultadoEstorno,
// redefinidas localmente abaixo) e só carrega o módulo DEPOIS que uma
// chamada passa pelas portas — `await import` dinâmico, injetável via
// deps.executarEstorno. Os testes (index_test.ts) sempre injetam o dublê
// (Restrição Global: nenhuma chamada real ao MP em teste); a integração com
// o módulo de verdade é validada pelo CI quando os PRs da T2 e da T3 se
// encontram.
// ============================================================================
import { serve } from "https://deno.land/std@0.177.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"
import { fetchComTempo } from "../_shared/mercadopago.ts"
// Tarefa mp-2 (15/09/2026): quem decide se o dinheiro volta pela chave do
// LOJISTA (cofre em app_settings) ou pela da plataforma (env) — e quem fecha
// a porta quando existe cadastro que não dá para decifrar.
import { resolverCredenciaisMp } from "../_shared/credenciais-mp.ts"
// Lote A (04/10/2026): a pergunta ao banco IMEDIATAMENTE antes do POST de
// refund (RPC autorizar_post_do_estorno, 20261196000000) — uma leitura da
// resposta, dois chamadores (esta edge e o cron reconciliar-pagamentos).
import {
    aplicarDiagnosticoDoPost,
    autorizacaoPeloBanco,
    cicloSemEnvioPorPrevoo,
    type AutorizacaoDoPost,
    type DiagnosticoDoPost,
    // A1 (15/10/2026): o MESMO teto que o robô usa para travar a linha.
    TETO_DE_TENTATIVAS_DO_POST,
} from "../_shared/estorno.ts"
// 14/10/2026: a ação `reemitir` (consulta o MP e entrega ao banco, que decide).
import { reemitirReembolsoDaDevolucao } from "../_shared/reemissao-do-reembolso.ts"
// A regra do admin de AGORA mora num lugar só (a mesma de is_admin_atual(),
// 20261197000000) — a ação `cancelar` da criar-pagamento usa a mesma.
import { adminAtualDaSessao } from "../_shared/admin-atual.ts"
import { codigoSeguroDoErro, identificadorSeguroDeLog } from "../_shared/erro-seguro.ts"

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// ── Interface do executor (Task 2, plano 20260907 — cópia FIEL da
// documentada; a fonte viva é _shared/estorno.ts quando a T2 chegar) ──────

export type LinhaEstorno = {
    id: string
    order_id: string
    amount: number
    status: 'solicitado' | 'em_processamento' | 'concluido' | 'falhou' | 'recusado'
    mp_refund_id: string | null
    tentativas: number
    // R1 (20261196000000) — ver _shared/estorno.ts.
    post_autorizado_em?: string | null
    criada_sob_autorizacao?: boolean | null
}

export type PedidoParaEstorno = {
    id: string
    gateway_payment_id: string
    total: number
    valor_estornado: number
    payment_status: string | null
    paid_at: string | null
    status: string
}

export type ResultadoEstorno =
    | { tipo: 'concluido'; mp_refund_id: string; mp_status: string; mp_status_detail: string | null; valor: number }
    | { tipo: 'em_processamento'; mp_refund_id: string | null; mp_status: string; diagnostico?: DiagnosticoDoPost }
    | { tipo: 'falhou'; motivo: string; codigo: string; diagnostico?: DiagnosticoDoPost }
    | { tipo: 'recusado'; motivo: string }
    | { tipo: 'tentar_depois'; motivo: string; retryAfterS?: number; diagnostico?: DiagnosticoDoPost; semEnvioPorPrevoo?: true }

export type ExecutorEstorno = (args: {
    linha: LinhaEstorno
    pedido: PedidoParaEstorno
    token: string
    buscar?: typeof fetch
    consultarTransacaoDaOrder?: (orderId: string) => Promise<string | null>
    // A order inteira (A1 da caça de 02/12/2026): liga a conferência dos
    // reembolsos que o MP já fez (ex.: pelo painel dele) antes do POST.
    consultarOrderDoEstorno?: (orderId: string) => Promise<Record<string, unknown> | null>
    // Item 1 do brief P0 (08/09/2026) / encargo da T5: os mp_refund_id das
    // OUTRAS linhas de order_refunds do mesmo pedido que já têm id gravado.
    idsJaReivindicados?: string[]
    // Lote A (04/10/2026): o executor pergunta ao banco, com a linha e o
    // pedido travados, se o POST ainda cabe — DEPOIS do GET da transação e
    // imediatamente antes do POST. Ausente = nenhum POST (falha fechada).
    autorizarAntesDoPost?: (linha: LinhaEstorno) => Promise<AutorizacaoDoPost>
}) => Promise<ResultadoEstorno>

/** Texto EXATO do plano (T3) para 202 — o lojista sabe quem confere e quando. */
const TEXTO_EM_PROCESSAMENTO = 'O Mercado Pago ainda está processando; eu confiro de novo em até 10 minutos.'

/** 409 da linha travada (A1, 15/10/2026): o que a lojista lê. */
export const TEXTO_LINHA_TRAVADA = 'Esta devolução está sendo conferida com o Mercado Pago; não dá para reenviar agora.'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const json = (corpo: unknown, status: number): Response =>
    new Response(JSON.stringify(corpo), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

/**
 * O projeto está migrando das chaves legados para as novas
 * (publishable/secret). MESMA cópia do melhor-envio-etiqueta: lê a nova e
 * cai para a legada.
 */
function readKey(newVar: string, legacyVar: string): string {
    try {
        const parsed = JSON.parse(Deno.env.get(newVar) ?? '{}')
        if (parsed?.default) return parsed.default
    } catch {
        // variável ausente ou JSON inválido — segue para o fallback
    }
    return Deno.env.get(legacyVar) ?? ''
}

/**
 * Verifica se quem chamou é admin AGORA. Valida o JWT com o anon key e exige o
 * papel 'admin' nas DUAS fontes atuais — a MESMA regra de
 * `public.is_admin_atual()` (migration 20261197000000), para a função de banco
 * e a edge terem uma autoridade só:
 *   - `user.app_metadata.role` de `auth.getUser()`: o GET /user do Auth
 *     carrega o usuário do BANCO (auth.users.raw_app_meta_data de agora),
 *     nunca as claims do JWT — um JWT velho dizendo admin não decide nada;
 *   - `profiles.role`, lido com service role.
 * Papéis contraditórios (rebaixado só em uma das fontes) NÃO autorizam
 * dinheiro. A regra mora em `_shared/admin-atual.ts` (04/10/2026), a mesma da
 * ação `cancelar` da criar-pagamento.
 */
async function verifyIsAdmin(
    authHeader: string | null,
    supabaseUrl: string,
    serviceRoleKey: string,
): Promise<boolean> {
    const adminId = await adminAtualDaSessao(authHeader, {
        url: supabaseUrl,
        chavePublica: readKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'),
        chaveDeServico: serviceRoleKey,
        rotulo: '[estornar-pagamento]',
    })
    return adminId !== null
}

/**
 * Costura de teste (padrão da casa): cliente do Supabase, fetch e executor
 * injetáveis. Em produção nada muda.
 */
export type EstornoDeps = {
    supabase?: any
    buscar?: typeof fetch
    executarEstorno?: ExecutorEstorno
}

export async function handler(req: Request, deps: EstornoDeps = {}): Promise<Response> {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders })
    }
    if (req.method !== 'POST') {
        return json({ erro: 'Use POST com { refund_id }.' }, 405)
    }

    let body: { refund_id?: unknown; acao?: unknown; devolucao_id?: unknown; refund_esperado?: unknown }
    try {
        body = await req.json()
    } catch {
        return json({ erro: 'Corpo inválido: esperado JSON { refund_id }.' }, 400)
    }
    // `null` é JSON válido: passa pelo try acima e `body.acao` lançaria TypeError
    // (500 cru, sem CORS, antes mesmo da porta de admin). Só objeto segue.
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return json({ erro: 'Corpo inválido: esperado JSON { refund_id }.' }, 400)
    }

    if (body.acao === 'reemitir') return await reemitir(req, body, deps)

    const refundId = typeof body.refund_id === 'string' ? body.refund_id.trim() : ''
    if (!UUID_RE.test(refundId)) {
        return json({ erro: 'refund_id inválido: esperado o id (uuid) da devolução.' }, 400)
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const serviceRoleKey = readKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')

    // Porta de admin ANTES de qualquer leitura/escrita — dinheiro.
    const authHeader = req.headers.get('Authorization')
    const isAdmin = await verifyIsAdmin(authHeader, supabaseUrl, serviceRoleKey)
    if (!isAdmin) {
        return json({ erro: 'Não autorizado: apenas administradores devolvem dinheiro pelo painel.' }, 401)
    }

    const supabase = deps.supabase ?? createClient(supabaseUrl, serviceRoleKey)

    try {
        // 1. A linha do ledger (service role: RLS de order_refunds não cobre
        //    a edge, e a porta de admin já filtreou quem chegou até aqui).
        const { data: linha, error: erroLinha } = await supabase
            .from('order_refunds')
            // post_autorizado_em/criada_sob_autorizacao (R1, 20261196000000):
            // o executor decide por elas se a linha pode já ter chegado ao MP.
            .select('id, order_id, amount, status, mp_refund_id, tentativas, solicitado_por, post_autorizado_em, criada_sob_autorizacao')
            .eq('id', refundId)
            .maybeSingle()
        if (erroLinha) {
            console.error('[estornar-pagamento] Erro ao ler a linha:', codigoSeguroDoErro(erroLinha))
            return json({ erro: 'Não consegui ler a devolução agora. Tente novamente em instantes.' }, 500)
        }
        if (!linha) {
            return json({ erro: 'Devolução não encontrada.' }, 404)
        }

        // 2. Só linha VIVA é executável: concluido/falhou/recusado são
        //    passado (o botão da T6 nem aparece; aqui é a defesa de baixo).
        if (linha.status !== 'solicitado' && linha.status !== 'em_processamento') {
            return json({ erro: 'estorno_ja_tratado', status: linha.status }, 409)
        }

        // 2b. A linha de RASTREIO do sistema (solicitado_por 'sistema') é
        //     CONTABILIDADE, não ordem de devolução: ela nasce no webhook
        //     para dar razão a dinheiro que JÁ SE MOVEU por fora do app
        //     (chargeback em análise / estorno feito no painel do MP).
        //     Executá-la pelo clique do lojista seria um POST de refund NOVO
        //     durante a disputa aberta — devolver de novo o que já voltou,
        //     e saída DUPLA se o banco liquidar a favor da loja depois. O
        //     cron (reconciliar-pagamentos) exclui essas linhas exatamente
        //     por este motivo; aqui é a MESMA regra, na porta do clique.
        //     Nada é marcado, nada é executado — o cron segue sendo o único
        //     caminho de conclusão dessa linha (por CONSULTA, sem POST).
        //     (Missão pagamentos, 29/09/2026 — achado de dupla saída.)
        if (linha.solicitado_por === 'sistema') {
            return json({ erro: 'estorno_de_sistema', status: linha.status }, 409)
        }

        // 2c. Linha TRAVADA (A1 do crítico do reembolso A/B, 15/10/2026): com
        //     `tentativas` no teto o robô parou de reenviar e só CONSULTA o MP
        //     (pode haver um reembolso feito lá cuja resposta se perdeu, e a
        //     chave de idempotência só vale 24 h). O clique não fura essa
        //     trava: nada é marcado, nada é lido do MP, nenhum POST.
        if (Number(linha.tentativas ?? 0) >= TETO_DE_TENTATIVAS_DO_POST) {
            return json({ erro: 'estorno_em_conferencia', status: linha.status, texto: TEXTO_LINHA_TRAVADA }, 409)
        }

        // 3. O pedido da linha (o executor valida pagamento/prazo/saldo).
        const { data: pedido, error: erroPedido } = await supabase
            .from('marketplace_orders')
            .select('id, gateway_payment_id, total, valor_estornado, payment_status, paid_at, status')
            .eq('id', linha.order_id)
            .maybeSingle()
        if (erroPedido || !pedido) {
            console.error(
                '[estornar-pagamento] Pedido da devolução não carregou:',
                erroPedido ? codigoSeguroDoErro(erroPedido) : 'nao_encontrado',
            )
            return json({ erro: 'Não consegui ler o pedido desta devolução agora. Tente novamente em instantes.' }, 500)
        }

        // 3b. Ids já reivindicados por OUTRAS linhas do mesmo pedido (encargo
        //     do P0, relatório do executor do PR #447: esta edge chamava
        //     executarEstorno SEM idsJaReivindicados). MESMA leitura que o
        //     cron já faz (reconciliar-pagamentos/index.ts, P0) para a MESMA
        //     invariante (laudo do PR #440, achado 1): um refund do MP
        //     credita UMA linha do ledger — sem isto, uma segunda linha
        //     pendente do mesmo pedido podia concluir com o dinheiro de
        //     outra.
        const { data: linhasReivindicadas, error: erroIdsReivindicados } = await supabase
            .from('order_refunds')
            .select('mp_refund_id')
            .eq('order_id', linha.order_id)
            .neq('id', refundId)
            .not('mp_refund_id', 'is', null)
        if (erroIdsReivindicados) {
            console.error('[estornar-pagamento] Erro ao ler ids já reivindicados:', codigoSeguroDoErro(erroIdsReivindicados))
            return json({ erro: 'Não consegui ler a devolução agora. Tente novamente em instantes.' }, 500)
        }
        const idsJaReivindicados = (linhasReivindicadas ?? [])
            .map((r: any) => r.mp_refund_id)
            .filter((id: unknown): id is string => typeof id === 'string')

        // 4. Token do MP ANTES da marca: sem token não há execução — e uma
        //    linha marcada em_processamento sem chamada é fila parada à toa
        //    (o cron recuperaria em 2 min, mas não há por que marcar).
        //
        //    Tarefa mp-2 (15/09/2026): o token sai de `resolverCredenciaisMp`
        //    (_shared/credenciais-mp.ts), não mais do Deno.env cru — é a
        //    chave do LOJISTA quando ele cadastrou uma (Ajustes > Pagamentos
        //    > Mercado Pago), e só a da plataforma quando não há cadastro
        //    nenhum. Com cadastro ilegível (cofre fora do ar, chave trocada)
        //    a resolução FECHA: devolver dinheiro pela conta da plataforma
        //    seria tirar de quem não vendeu. O recado ao lojista é o mesmo
        //    que já existia para "sem credencial" — o que muda é só de onde
        //    a credencial vem.
        const credenciaisMp = await resolverCredenciaisMp(supabase)
        const token = credenciaisMp.token ?? ''
        if (!token) {
            // Só origem e motivo: token nenhum, de ninguém, entra em log.
            console.error(
                `[estornar-pagamento] sem credencial do Mercado Pago (origem: ${credenciaisMp.origem}, motivo: ${credenciaisMp.motivo ?? 'sem_token'}).`,
            )
            return json(
                { erro: 'A devolução não pôde ser iniciada agora (integração com o Mercado Pago sem credencial). Tente novamente em instantes; se persistir, contate o suporte.' },
                500,
            )
        }

        // 5. A MARCA — antes do MP, update CONDICIONAL. `tentativas` usa o
        //    valor lido +1 (a API de update não exprime `tentativas+1` em
        //    SQL).
        //    O `.eq('tentativas', lido)` é um COMPARE-AND-SWAP (18/11/2026): o
        //    `.in` de status SOZINHO não fecha a corrida, porque a própria marca
        //    grava em_processamento — a segunda requisição simultânea (duplo
        //    clique, duas abas) também casava e chamava o MP outra vez, com
        //    tentativas 1 nas duas (então a consulta antes do reenvio era
        //    pulada). Com o CAS, de duas requisições que leram o MESMO valor o
        //    banco deixa passar UMA; a outra volta 0 linhas = o 409 abaixo. A
        //    chave de idempotência continua sendo a segunda barreira, não a
        //    única. Clique que chega DEPOIS da marca já lê o valor novo e segue
        //    como o reenvio de sempre (linha em_processamento é reenviável),
        //    passando pela consulta antes do reenvio. O desfazer lá embaixo
        //    (`.eq('tentativas', anterior+1)`) casa com o valor gravado aqui.
        //    O `.neq('solicitado_por', 'sistema')` é DEFESA EM PROFUNDIDADE
        //    (achado da revisão de 29/09): o MESMO filtro que o cron usa na
        //    própria fila — se uma refatura futura pular o gate 2b, a marca
        //    de uma linha de rastreio ainda devolve 0 linhas e NADA é
        //    executado. Hoje é inalcançável (2b vem antes); amanhã, é o cinto
        //    que sobra quando o suspensário escapar.
        const { data: marcada, error: erroMarca } = await supabase
            .from('order_refunds')
            .update({
                status: 'em_processamento',
                tentativas: Number(linha.tentativas ?? 0) + 1,
                updated_at: new Date().toISOString(),
            })
            .eq('id', refundId)
            .in('status', ['solicitado', 'em_processamento'])
            .eq('tentativas', Number(linha.tentativas ?? 0))
            .neq('solicitado_por', 'sistema')
            .select()
        if (erroMarca) {
            console.error('[estornar-pagamento] Erro ao marcar a linha:', codigoSeguroDoErro(erroMarca))
            return json({ erro: 'Não consegui marcar a devolução agora. Tente novamente em instantes.' }, 500)
        }
        if (!Array.isArray(marcada) || marcada.length === 0) {
            // 0 linhas: entre o carregamento e a marca, outro executor mudou
            // o estado OU a contagem (cron, webhook, clique paralelo — que
            // vence o CAS de `tentativas` e deixa este perder) — NÃO chama o MP.
            return json({ erro: 'estorno_em_execucao' }, 409)
        }

        // 6. O executor único (Task 2) e a consulta da transação da order —
        //    PIX (único método vivo da loja) vem pela Orders API, que grava
        //    o id da ORDER em gateway_payment_id, não o da transação de
        //    pagamento que o refund-order exige no corpo; SEM esta consulta
        //    o executor devolve tentar_depois para sempre e o clique do
        //    lojista nunca devolve dinheiro em pedido PIX (achado da T4,
        //    confirmado no laudo do PR #439). O buscar entregue JÁ tem o
        //    corte de 15 s do fetchComTempo — o freio vale mesmo se o
        //    executor confiar no fetch cru.
        const moduloEstorno = deps.executarEstorno
            ? null
            : await import('../_shared/estorno.ts')
        const executar = deps.executarEstorno ?? moduloEstorno!.executarEstorno
        const resultadoDoExecutor = await executar({
            linha: {
                id: linha.id,
                order_id: linha.order_id,
                amount: Number(linha.amount),
                status: 'em_processamento',
                mp_refund_id: linha.mp_refund_id ?? null,
                tentativas: Number(linha.tentativas ?? 0) + 1,
                post_autorizado_em: linha.post_autorizado_em ?? null,
                criada_sob_autorizacao: linha.criada_sob_autorizacao ?? null,
            },
            pedido: {
                id: pedido.id,
                gateway_payment_id: pedido.gateway_payment_id,
                total: Number(pedido.total),
                valor_estornado: Number(pedido.valor_estornado ?? 0),
                payment_status: pedido.payment_status ?? null,
                paid_at: pedido.paid_at ?? null,
                status: pedido.status,
            },
            token,
            // Assinatura LARGA (URL | RequestInfo, a mesma de typeof fetch):
            // o executor da Task 2 declara buscar?: typeof fetch, e uma
            // lambda de (url: string) não é atribuível a ele — o deno check
            // da integração real (I3 do laudo) pegou exatamente isto. O
            // fetchComTempo quer string: Request vira .url, URL/string
            // viram String(input).
            buscar: (input: URL | RequestInfo, init?: RequestInit) =>
                fetchComTempo(
                    deps.buscar ?? fetch,
                    input instanceof Request ? input.url : String(input),
                    init,
                ),
            // Closure com o token e o buscar desta edge (fetch cru — a
            // própria consultarOrderDoEstorno já embute o fetchComTempo de
            // 15 s por dentro de consultarOrder). Só existe quando o módulo
            // real foi carregado: um executor injetado por teste não
            // precisa desta consulta (o dublê ignora ou não a chama).
            // A order INTEIRA, não só o id da transação: o mesmo GET dá a
            // transação e a lista de reembolsos que o MP já fez, e o executor
            // a confere antes do POST (A1 da caça de 02/12/2026: reembolso
            // feito no painel do MP antes de o aviso chegar). Passar só
            // consultarTransacaoDaOrder desliga a conferência.
            consultarOrderDoEstorno: moduloEstorno
                ? (orderId: string) =>
                    moduloEstorno!.consultarOrderDoEstorno({
                        orderId,
                        token,
                        buscar: deps.buscar ?? fetch,
                    })
                : undefined,
            // Item 3b acima: as OUTRAS linhas do pedido que já reivindicaram
            // um mp_refund_id — a mesma invariante que o cron (P0) já passa.
            idsJaReivindicados,
            // Lote A (04/10/2026, achado causal do 01765261): o retrato do
            // pedido lido no passo 3 pode envelhecer até o POST (o GET da
            // transação fica no meio, e o webhook pode registrar um refund do
            // painel nesse tempo). O executor pergunta ao banco — linha e
            // pedido travados, saldo relido — logo antes do POST; não cabe =
            // nada sai, a linha fica em_processamento e o motivo vai para
            // ultimo_erro (ramo tentar_depois abaixo).
            autorizarAntesDoPost: autorizacaoPeloBanco((nome, argumentos) => supabase.rpc(nome, argumentos)),
        })

        // 6b. O DIAGNÓSTICO do POST (código do MP + carimbo de incerteza) é
        //     gravado ANTES de qualquer desfecho, e é ele quem decide o limite
        //     das falhas "nada saiu" (5 -> falhou; com carimbo, nunca). Se não
        //     der para gravar, a linha NÃO vira `falhou`. O motivo interno só
        //     mora na tabela de diagnóstico: `ultimo_erro` a cliente lê.
        const resultado = await aplicarDiagnosticoDoPost(
            (nome, argumentos) => supabase.rpc(nome, argumentos),
            refundId,
            resultadoDoExecutor as any,
        ) as ResultadoEstorno

        // 7. O resultado vira estado + resposta. Nenhum texto carrega
        //    mp_refund_id ou jargão (Restrição Global); valor é NÚMERO cru —
        //    quem formata em R$ é o front (M4 do PR #436).
        if (resultado.tipo === 'concluido') {
            const { data: concluida, error: erroConcluir } = await supabase
                .rpc('concluir_estorno', {
                    p_refund_id: refundId,
                    // '' (refund sem id legível na resposta) vira NULL — o
                    // COALESCE da RPC preserva o que já existia; string vazia
                    // na coluna violaria 'gravado só quando existe de
                    // verdade' (revisão de 29/09).
                    p_mp_refund_id: resultado.mp_refund_id || null,
                    p_mp_status: resultado.mp_status,
                    p_mp_status_detail: resultado.mp_status_detail,
                })
            if (erroConcluir) {
                // O MP confirmou — a linha fica em_processamento e o
                // cron/webhook completam pela MESMA RPC (idempotente, P13).
                // Mentir "concluído" sem gravação é pior que admitir "ainda
                // não terminei de registrar".
                console.error('[estornar-pagamento] concluir_estorno falhou (cron completa):', codigoSeguroDoErro(erroConcluir))
                return json({ status: 'em_processamento', texto: TEXTO_EM_PROCESSAMENTO }, 202)
            }
            const valor = Number(resultado.valor ?? linha.amount)
            return json({
                status: 'concluido',
                valor,
                texto: 'A devolução foi concluída: o Mercado Pago confirmou e o dinheiro volta para o cliente — PIX cai na conta dele; cartão aparece como crédito na fatura.',
                // Diagnóstico interno da RPC (valor_estornado/payment_status
                // do pedido) — sem id do MP.
                payment_status: concluida?.payment_status ?? null,
            }, 200)
        }

        if (resultado.tipo === 'em_processamento') {
            // O MP ficou de processar (PIX em contingência é 201 in_process):
            // a linha JÁ está marcada; grava só o diagnóstico. CONDICIONAL
            // (M1-resto do laudo do PR #439): na era T4/T5 o webhook pode
            // concluir a linha no meio (RPC concluir_estorno) — sem o .in,
            // esta escrita de diagnóstico sobrescreveria mp_status de uma
            // linha já concluída. Sem asserção de linhas (é diagnóstico,
            // não dinheiro): 0 linhas afetadas é silenciosamente aceitável.
            const { error: erroDiag } = await supabase
                .from('order_refunds')
                .update({
                    mp_refund_id: resultado.mp_refund_id ?? undefined,
                    mp_status: resultado.mp_status,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', refundId)
                .in('status', ['em_processamento'])
            if (erroDiag) console.error('[estornar-pagamento] Falha ao gravar diagnóstico do MP (suave):', codigoSeguroDoErro(erroDiag))
            return json({ status: 'em_processamento', texto: TEXTO_EM_PROCESSAMENTO }, 202)
        }

        if (resultado.tipo === 'tentar_depois') {
            // 429/5xx/rede: NÃO é falha definitiva. Mantém em_processamento
            // com o erro registrado — o cron (T4) repete com a MESMA chave.
            // Mesma condição do ramo acima (M1-resto): o webhook pode ter
            // concluído a linha no meio, e sem o .in este UPDATE gravaria
            // ultimo_erro numa linha já concluída.
            const { error: erroAdio } = await supabase
                .from('order_refunds')
                .update({
                    ultimo_erro: resultado.motivo,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', refundId)
                .in('status', ['em_processamento'])
            if (erroAdio) console.error('[estornar-pagamento] Falha ao gravar o adiamento (suave):', codigoSeguroDoErro(erroAdio))
            // P1 do Codex no #888: o clique parou só na consulta antes do
            // reenvio (nada saiu) — a marca deste clique não conta. Volta
            // `tentativas` ao valor lido, CONDICIONADO ao que a marca gravou
            // (outro executor no meio = 0 linhas, nada desfeito). Sem isso,
            // cliques com o MP confuso levavam a linha à trava sem envio nenhum.
            if (cicloSemEnvioPorPrevoo(resultado as any)) {
                const tentativaAnterior = Number(linha.tentativas ?? 0)
                const { error: erroDesfazer } = await supabase
                    .from('order_refunds')
                    .update({ tentativas: tentativaAnterior })
                    .eq('id', refundId)
                    .in('status', ['em_processamento'])
                    .eq('tentativas', tentativaAnterior + 1)
                if (erroDesfazer) console.error('[estornar-pagamento] Falha ao desfazer a tentativa sem envio (suave):', codigoSeguroDoErro(erroDesfazer))
            }
            return json({ status: 'em_processamento', texto: TEXTO_EM_PROCESSAMENTO }, 202)
        }

        if (resultado.tipo === 'falhou' || resultado.tipo === 'recusado') {
            // Definitivo: guarda o estado e o motivo leigo (a T6 mostra o
            // botão "Tentar de novo" só para falhou — nova linha, nova chave).
            // O update é CONDICIONAL como a MARCA (M1 do laudo do PR #439):
            // estado terminal só substitui 'em_processamento' — se a T4/T5
            // concluiu no meio, 0 linhas voltam e NADA é sobrescrito.
            let terminal = supabase
                .from('order_refunds')
                .update({
                    status: resultado.tipo,
                    ultimo_erro: resultado.motivo,
                    updated_at: new Date().toISOString(),
                })
                .eq('id', refundId)
                .in('status', ['em_processamento'])
            // R1 (20261196000000): `recusado` = nenhum POST saiu. Se outro
            // executor autorizou um POST desta linha depois da nossa leitura,
            // o carimbo existe e 0 linhas voltam (409 abaixo, estado real).
            if (resultado.tipo === 'recusado') terminal = terminal.is('post_autorizado_em', null)
            const { data: fim, error: erroFim } = await terminal.select()
            if (erroFim) {
                console.error('[estornar-pagamento] Falha ao gravar o desfecho:', codigoSeguroDoErro(erroFim))
                return json({ erro: 'A devolução terminou, mas o registro falhou. Atualize a página para ver o estado real.' }, 500)
            }
            if (!Array.isArray(fim) || fim.length === 0) {
                // Outro executor (cron/webhook) mudou a linha no meio: o
                // estado terminal DELE fica — responder o real, não o nosso.
                // Unifica o formato com o 409 de cima (passo 2, {erro, status}
                // — anotado no laudo do PR #439): uma releitura rápida diz
                // qual é esse estado real (a T6 consome o campo).
                const { data: linhaAtual, error: erroReleitura } = await supabase
                    .from('order_refunds')
                    .select('status')
                    .eq('id', refundId)
                    .maybeSingle()
                if (erroReleitura) {
                    // Sem isto, `status: null` teria dois significados (linha sumiu
                    // × não consegui ler) e nenhum rastro no log (laudo rodada 3).
                    console.error('[estornar-pagamento] Erro ao reler a linha para o 409:', codigoSeguroDoErro(erroReleitura))
                }
                return json({ erro: 'estorno_ja_tratado', status: linhaAtual?.status ?? null }, 409)
            }
            const valor = Number(linha.amount)
            return json({
                status: resultado.tipo,
                valor,
                texto: resultado.tipo === 'falhou'
                    ? `A devolução não foi concluída: ${resultado.motivo}`
                    : `A devolução não foi feita: ${resultado.motivo}`,
            }, 200)
        }

        // Resultado fora da união tipada — executor novo com forma nova:
        // falha alto, nunca silenciosamente "ok".
        console.error(
            '[estornar-pagamento] Resultado desconhecido do executor:',
            identificadorSeguroDeLog((resultado as { tipo?: unknown } | null)?.tipo),
        )
        return json({ erro: 'Resposta inesperada do executor da devolução.' }, 500)
    } catch (err) {
        console.error('[estornar-pagamento] Erro de topo:', codigoSeguroDoErro(err))
        return json({ erro: 'Não foi possível processar a devolução agora. Tente novamente em instantes.' }, 500)
    }
}

/**
 * A ação `reemitir` (14/10/2026): `{ acao: 'reemitir', devolucao_id, refund_esperado }`.
 * Mesma porta de admin da execução; o ator que o banco confere é o admin
 * AUTENTICADO desta requisição. Sem credencial do MP a ação recusa ANTES de ler
 * ou criar qualquer coisa (nenhuma linha nasce sem poder consultar o MP).
 * Devolve `{ resultado, detalhe, ... }` do banco, ou `indeterminado` quando o MP
 * não deixou saber. NÃO executa a tentativa nova: ela nasce `solicitado` e vai
 * pela ação normal `{ refund_id }` (ou pelo cron), com a chave dela.
 */
async function reemitir(
    req: Request,
    body: { devolucao_id?: unknown; refund_esperado?: unknown },
    deps: EstornoDeps,
): Promise<Response> {
    const devolucaoId = typeof body.devolucao_id === 'string' ? body.devolucao_id.trim() : ''
    const refundEsperado = typeof body.refund_esperado === 'string' ? body.refund_esperado.trim() : ''
    if (!UUID_RE.test(devolucaoId) || !UUID_RE.test(refundEsperado)) {
        return json({ erro: 'Informe devolucao_id e refund_esperado (uuid): a devolução e a linha que a tela mostrava.' }, 400)
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const serviceRoleKey = readKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
    const adminId = await adminAtualDaSessao(req.headers.get('Authorization'), {
        url: supabaseUrl,
        chavePublica: readKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'),
        chaveDeServico: serviceRoleKey,
        rotulo: '[estornar-pagamento]',
    })
    if (adminId === null) {
        return json({ erro: 'Não autorizado: apenas administradores devolvem dinheiro pelo painel.' }, 401)
    }

    const supabase = deps.supabase ?? createClient(supabaseUrl, serviceRoleKey)
    try {
        const credenciaisMp = await resolverCredenciaisMp(supabase)
        const token = credenciaisMp.token ?? ''
        if (!token) {
            console.error(
                `[estornar-pagamento] reemitir sem credencial do Mercado Pago (origem: ${credenciaisMp.origem}, motivo: ${credenciaisMp.motivo ?? 'sem_token'}).`,
            )
            return json(
                { erro: 'A devolução não pôde ser reemitida agora (integração com o Mercado Pago sem credencial). Tente novamente em instantes; se persistir, contate o suporte.' },
                500,
            )
        }
        const resposta = await reemitirReembolsoDaDevolucao({
            supabase,
            devolucaoId,
            refundEsperado,
            ator: adminId,
            token,
            buscar: (input: URL | RequestInfo, init?: RequestInit) =>
                fetchComTempo(
                    deps.buscar ?? fetch,
                    input instanceof Request ? input.url : String(input),
                    init,
                ),
        })
        return json(resposta.corpo, resposta.http)
    } catch (err) {
        console.error('[estornar-pagamento] Erro de topo ao reemitir:', codigoSeguroDoErro(err))
        return json({ erro: 'Não foi possível reemitir o reembolso agora. Tente novamente em instantes.' }, 500)
    }
}

// `(req) => handler(req)`, e não `serve(handler)` direto: o `serve` do std
// passa um segundo argumento (ConnInfo) que cairia em `deps`.
const isTesting = Deno.mainModule.endsWith('_test.ts') || Deno.mainModule.endsWith('_test.js') || Deno.mainModule.includes('index_test')
if (!isTesting) serve((req: Request) => handler(req))
