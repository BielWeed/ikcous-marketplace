// Tarefa C3.4 (plano §5.3): traduz a falha de `registrar_venda_presencial`
// para uma frase em português que o balconista consegue agir — sem código,
// sem stack e sem `DOMException` crua na tela.
//
// POR QUE UM ARQUIVO PRÓPRIO, e não `src/lib/recusaDoPedido.ts`: aquele
// arquivo casa por TEXTO porque as 11 recusas de
// `create_marketplace_order_v23/v24` usam `RAISE EXCEPTION` sem `USING
// ERRCODE` — todas chegam como `P0001` (o cabeçalho dele, :1-16, é explícito
// sobre isso). `registrar_venda_presencial` é o oposto: TODA recusa levanta
// com `ERRCODE` explícito (migration 20261162000000, contexto da tarefa,
// fato 3). Casar por CÓDIGO é mais forte (o texto de uma frase pode mudar
// numa revisão futura da migration sem que o código mude) e mais barato do
// que decorar 12 frases — e misturar as duas réguas num arquivo só
// reabriria a confusão que o cabeçalho de `recusaDoPedido.ts` descreve.
//
// As mensagens de "22023" e "42501" abaixo são LITERAIS as que o banco já
// escreve (mesmas linhas citadas no comentário de cada `if`) — reescrevê-las
// aqui criaria DUAS verdades sobre a mesma recusa (risco medido na tarefa).

import { fraseEscritaPelaCasa } from "@/lib/frase-escrita-pela-casa";
import { ehConsultaSemResposta } from "@/lib/prazo-da-requisicao";

/** O que a tela precisa para decidir o que mostrar e se vale oferecer um
 * botão de "tentar de novo" — nunca a mensagem crua do erro. */
export interface FalhaDaVendaTraduzida {
  readonly mensagem: string;
  readonly podeTentarDeNovo: boolean;
  /** `true` só em 42501 (sem permissão/sessão): a saída não é "tentar de
   * novo" nem "começar venda nova" — é a CONTA que precisa ser renovada.
   * Achado "ANTES DE CRESCER" da revisão: sem este sinal, a tela convidava a
   * martelar um botão que nunca resolveria sozinho (`podeTentarDeNovo:
   * false` não diz POR QUE). */
  readonly precisaEntrarDeNovo: boolean;
}

/** Sem resposta do servidor, não sabemos se a venda foi registrada nem se
 * o rascunho foi salvo. O aviso orienta a manter a tela aberta. */
export const MENSAGEM_DE_REDE_DA_VENDA =
  "Não consegui falar com o servidor. Mantenha esta tela aberta e tente de novo quando a conexão voltar.";

export const ORIENTACAO_PARA_CONFERIR_VENDA_NO_BALCAO =
  "Em Pedidos, abra “Filtros e ferramentas” e toque em “Limpar tudo”, se aparecer. Depois, toque em “Abrir filtros”, escolha “Balcão” em “Canal da venda” e toque em “Fechar”. Confira se a venda já aparece na lista. Se ainda tiver dúvida, não refaça a venda.";

/** O banco estourou o tempo (57014): não sabemos se a venda entrou. A tela não
 * afirma que falhou nem que gravou — manda CONFERIR e só então repetir (a
 * mesma chave devolve o recibo se ela já existir). */
export const MENSAGEM_DE_DEMORA_DA_VENDA = `O servidor demorou demais para responder. ${ORIENTACAO_PARA_CONFERIR_VENDA_NO_BALCAO}`;

const FRASE_ACESSO_NEGADO =
  "Acesso negado: só a loja registra venda no balcão.";

const FALHA_DE_REDE: FalhaDaVendaTraduzida = {
  mensagem: MENSAGEM_DE_REDE_DA_VENDA,
  podeTentarDeNovo: true,
  precisaEntrarDeNovo: false,
};

/** O supabase-js devolve `{code, message}` tanto para `PostgrestError`
 * quanto para o erro sintético de função fora do cache de schema
 * (`PGRST202`) — nenhum dos dois tem um tipo público exportado, então lemos
 * pela FORMA, com guardas, em vez de importar um tipo interno da lib. */
function codigoDoErro(erro: unknown): string | null {
  if (typeof erro !== "object" || erro === null || !("code" in erro)) {
    return null;
  }
  const codigo = (erro as { code: unknown }).code;
  // `code: ""` é o que o postgrest-js devolve quando o `fetch` falhou (rede
  // caiu, prazo, aborto) — não veio resposta do servidor, então não há código.
  // Resposta de servidor sempre traz SQLSTATE ou PGRST.
  return typeof codigo === "string" && codigo !== "" ? codigo : null;
}

function mensagemDoErro(erro: unknown): string | null {
  if (typeof erro !== "object" || erro === null || !("message" in erro)) {
    return null;
  }
  const mensagem = (erro as { message: unknown }).message;
  return typeof mensagem === "string" && mensagem.trim() !== ""
    ? mensagem
    : null;
}

/** Frase para a falha de CONSULTAR um código no Balcão. Repetir só ajuda
 * quando o problema é passageiro: código que o banco recusa de propósito
 * (22023, ex.: lixo da leitora com mais de 64 caracteres) e acesso negado
 * (42501) nunca se resolvem tentando de novo. */
export function fraseDaFalhaDoCodigo(erro: unknown): string {
  // Prazo da tela estourado (`aguardarComPrazo`): a rede está pendurada. A
  // consulta é só leitura, então "bipe de novo" é seguro.
  if (ehConsultaSemResposta(erro)) {
    return "A conexão está lenta, bipe de novo.";
  }
  const codigo = codigoDoErro(erro);
  if (codigo === "22023") {
    return "Esse código não parece válido. Confira a etiqueta.";
  }
  if (codigo === "42501") return "Sem permissão para consultar produtos.";
  return "Não consegui consultar esse código agora. Tente de novo.";
}

/** A RPC de venda informa o nome, mas não o ID da peça que ficou sem saldo. */
export function recusaDeEstoqueDaVenda(erro: unknown): boolean {
  return (
    codigoDoErro(erro) === "22023" &&
    (mensagemDoErro(erro)?.startsWith("Estoque insuficiente para o produto ") ??
      false)
  );
}

const FRASE_DESCONTO_MAIOR_QUE_SUBTOTAL =
  "O desconto não pode ser maior que o subtotal da venda.";

/** A RPC valida `desconto > subtotal` antes de `PDV01`: se a tela já bloqueia
 * desconto acima do subtotal local, esta recusa indica que o preço de algum
 * item baixou no servidor. */
export function recusaDeDescontoMaiorQueSubtotal(erro: unknown): boolean {
  return (
    codigoDoErro(erro) === "22023" &&
    fraseEscritaPelaCasa("22023", mensagemDoErro(erro)) ===
      FRASE_DESCONTO_MAIOR_QUE_SUBTOTAL
  );
}

/** Preços da mesma conferência que recusou o total, não de uma busca posterior. */
export interface PrecoAtualDaVenda {
  readonly product_id: string;
  readonly variant_id: string | null;
  readonly price: number;
}

export function precosDaVendaRecusada(erro: unknown): {
  readonly total: number;
  readonly itens: readonly PrecoAtualDaVenda[];
} | null {
  if (
    codigoDoErro(erro) !== "PDV01" ||
    !erro ||
    typeof erro !== "object" ||
    !("details" in erro) ||
    typeof erro.details !== "string"
  )
    return null;
  try {
    const detalhe = JSON.parse(erro.details);
    if (
      !detalhe ||
      typeof detalhe.total !== "number" ||
      !Number.isFinite(detalhe.total) ||
      detalhe.total < 0 ||
      !Array.isArray(detalhe.itens) ||
      detalhe.itens.length === 0 ||
      !detalhe.itens.every((item: unknown) => {
        if (!item || typeof item !== "object") return false;
        const i = item as Record<string, unknown>;
        return (
          typeof i.product_id === "string" &&
          (i.variant_id === null || typeof i.variant_id === "string") &&
          typeof i.price === "number" &&
          Number.isFinite(i.price) &&
          i.price >= 0
        );
      })
    )
      return null;
    return detalhe;
  } catch {
    return null;
  }
}

/**
 * Traduz a falha de `registrar_venda_presencial` (ou de qualquer coisa que
 * impeça a chamada de chegar lá — rede caindo, `DOMException` de um
 * `fetch` abortado) para `{mensagem, podeTentarDeNovo}`.
 *
 * A REGRA, por `erro.code`:
 *  · SEM `code` (string) — inclui `TypeError`, `DOMException` e qualquer
 *    erro que não veio do Postgres/PostgREST — é a mesma frase de "sem
 *    rede" do D3: orienta a manter a tela aberta e tentar de novo quando a
 *    conexão voltar, sem prometer que o cupom foi salvo. Isto também cobre o
 *    caso específico citado na tarefa, `TypeError: Failed to fetch`.
 *  · "PGRST202" — a RPC não existe neste servidor (schema cache sem a
 *    função — sintoma exato de uma migration não aplicada). Mensagem
 *    honesta em vez de "tente de novo" para sempre, porque tentar de novo
 *    nunca vai funcionar sozinho.
 *  · "42501" — Acesso negado/não autenticado (migration :220 e :227). A
 *    frase do banco JÁ é a certa; só repassamos.
 *  · "23505" — a `p_idempotency_key` já foi usada por OUTRO pedido
 *    (migration :250/:410) — não é o caso de "duplo toque" (que devolve
 *    `ja_existia:true` sem erro nenhum), é uma corrida perdida de verdade.
 *    Recuperar daqui é "começar uma venda nova" (gira a chave), não
 *    "tentar de novo" com a mesma chave. A frase diz que a venda não entrou
 *    só sem dúvida de uma resposta perdida antes.
 *  · "22023" — as 12 recusas de validação da migration (:264 a :460), todas
 *    com frase própria em português. `podeTentarDeNovo` só é `true` quando a
 *    frase é de ESTOQUE ("Estoque insuficiente…", migration :348 e :441/:460)
 *    — nesses casos o balconista pode ajustar a quantidade e reenviar; nas
 *    outras (forma de pagamento, motivo do desconto, cliente não encontrado…)
 *    tentar de novo sem mudar nada só repetiria a mesma recusa.
 *  · "PGRST301/302/303" — sessão vencida: entrar de novo (como 42501).
 *  · "40P01" "40001" "57014" "55P03" e prefixo "53" — banco ocupado: a
 *    transação foi desfeita por inteiro; convida a repetir (mesma chave).
 *  · prefixos "08" e "57P" — conexão/servidor caindo, pode ter gravado: frase
 *    de rede (a tela diz "talvez tenha entrado").
 *  · Qualquer outro `code` — desconhecido: frase genérica em português, NUNCA
 *    o texto cru do banco (vem em inglês); repetir é seguro pela chave.
 *
 * `haDuvidaDaTentativaAnterior`: uma resposta perdida antes, com esta mesma
 * chave, deixou a venda "talvez gravada". Só muda a frase do "ocupado" (53xx e
 * cia.), que sem isso negaria uma venda que pode existir.
 */
export function mensagemDaFalhaDaVenda(
  erro: unknown,
  haDuvidaDaTentativaAnterior = false,
): FalhaDaVendaTraduzida {
  const codigo = codigoDoErro(erro);
  const mensagemDoBanco = mensagemDoErro(erro);

  if (codigo === null) return FALHA_DE_REDE;

  if (codigo === "PGRST202") {
    return {
      mensagem:
        "O balcão ainda não está liberado neste servidor. Avise quem cuida do app.",
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: false,
    };
  }

  if (codigo === "42501") {
    // migration :220 ('Acesso negado…') e :227 ('Não autorizado…'). Só passa a
    // frase que a casa escreveu: o 42501 NATIVO do Postgres ("permission
    // denied for function registrar_venda_presencial") cai na frase da casa.
    return {
      mensagem:
        fraseEscritaPelaCasa(codigo, mensagemDoBanco) ?? FRASE_ACESSO_NEGADO,
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: true,
    };
  }

  if (codigo === "23505") {
    // migration :250 e :410 — chave de idempotência já usada por OUTRO pedido
    // (outro canal ou outro balconista). A venda deste balconista com esta
    // chave não existe: se existisse, a RPC devolveria `ja_existia`. Com uma
    // resposta perdida antes, a tela não afirma isso (a dúvida é pegajosa e o
    // título já diz "Não sabemos"): manda conferir antes da venda nova.
    return {
      mensagem: haDuvidaDaTentativaAnterior
        ? "Esta tentativa não foi aceita. Antes de começar uma venda nova, confira em Pedidos se ela já entrou."
        : "Esta venda não foi registrada. Toque em Começar uma venda nova e registre de novo.",
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: false,
    };
  }

  if (codigo === "PDV01") {
    const atualizacao = precosDaVendaRecusada(erro);
    return {
      mensagem: atualizacao
        ? `O valor mudou: agora é R$ ${atualizacao.total.toLocaleString(
            "pt-BR",
            {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            },
          )}. Confira e registre de novo.`
        : "O valor da venda mudou. Volte à venda e confira os preços.",
      podeTentarDeNovo: atualizacao !== null,
      precisaEntrarDeNovo: false,
    };
  }

  if (codigo === "22023") {
    // Peça do cupom que saiu do catálogo (desativada, apagada, ou com a
    // variação desativada) depois de entrar na venda. O banco recusa com
    // "Produto <nome> não disponível." e, como a peça não é achada, o nome vem
    // vazio e a frase sai "Produto não encontrado não disponível." (migration
    // 20261280000000, perto de "não disponível"). Convida a tirar a peça e
    // registrar de novo — sem travar o botão e sem mandar apagar a venda.
    const daCasa = fraseEscritaPelaCasa(codigo, mensagemDoBanco);
    const peca = daCasa?.match(/^Produto (.+) não disponível\.$/);
    if (peca) {
      const qual =
        peca[1] === "não encontrado"
          ? "Alguma peça desta venda saiu do catálogo (foi desativada ou apagada)."
          : `A peça "${peca[1]}" saiu do catálogo (foi desativada ou apagada).`;
      return {
        mensagem: `${qual} Volte à venda, tire a peça que saiu e registre de novo.`,
        podeTentarDeNovo: true,
        precisaEntrarDeNovo: false,
      };
    }
    if (daCasa === "Cliente não encontrado.") {
      return {
        mensagem:
          "Cliente não encontrado. Volte à venda, troque ou tire o cliente e registre de novo.",
        podeTentarDeNovo: false,
        precisaEntrarDeNovo: false,
      };
    }
    const variacao = daCasa?.match(
      /^Escolha uma variação para o produto (.+)\.$/,
    );
    if (variacao) {
      const qual =
        variacao[1] === "selecionado"
          ? "Um produto desta venda agora tem variações."
          : `O produto "${variacao[1]}" agora tem variações.`;
      return {
        mensagem: `${qual} Volte à venda, tire esse item, adicione de novo escolhendo a variação e registre de novo.`,
        podeTentarDeNovo: false,
        precisaEntrarDeNovo: false,
      };
    }
    if (daCasa === FRASE_DESCONTO_MAIOR_QUE_SUBTOTAL) {
      const subtotalAtualizado =
        erro &&
        typeof erro === "object" &&
        "subtotalAtualizado" in erro &&
        typeof (erro as { subtotalAtualizado: unknown }).subtotalAtualizado ===
          "number" &&
        Number.isFinite(
          (erro as { subtotalAtualizado: number }).subtotalAtualizado,
        ) &&
        (erro as { subtotalAtualizado: number }).subtotalAtualizado >= 0
          ? (erro as { subtotalAtualizado: number }).subtotalAtualizado
          : null;
      return {
        mensagem:
          subtotalAtualizado !== null
            ? `O valor dos itens mudou: o subtotal agora é R$ ${subtotalAtualizado.toLocaleString(
                "pt-BR",
                {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                },
              )}. Ajuste o desconto e registre de novo.`
            : "O desconto ficou maior que o subtotal atual da venda. Confira os preços, ajuste o desconto e registre de novo.",
        podeTentarDeNovo: true,
        precisaEntrarDeNovo: false,
      };
    }
    return {
      mensagem: daCasa ?? "Não foi possível registrar a venda.",
      podeTentarDeNovo: daCasa?.includes("Estoque insuficiente") ?? false,
      precisaEntrarDeNovo: false,
    };
  }

  // Sessão vencida no PostgREST (JWT expirado/inválido/ausente): a chamada nem
  // chegou à função, nada foi gravado. Mesma saída do 42501 — entrar de novo.
  if (codigo === "PGRST301" || codigo === "PGRST302" || codigo === "PGRST303") {
    return {
      mensagem: `Sua sessão expirou. O rascunho só volta se o navegador conseguiu guardá-lo. ${ORIENTACAO_PARA_CONFERIR_VENDA_NO_BALCAO}`,
      podeTentarDeNovo: false,
      precisaEntrarDeNovo: true,
    };
  }

  // Falha PASSAGEIRA do banco. A RPC é uma função só: erro levantado nela
  // desfaz cabeçalho, itens e baixa de estoque juntos, e a mesma chave de
  // idempotência devolve o pedido que já existe — repetir é seguro.
  if (codigo === "40P01") {
    return {
      mensagem:
        "Outra venda estava mexendo nos mesmos produtos. Toque em Registrar venda de novo.",
      podeTentarDeNovo: true,
      precisaEntrarDeNovo: false,
    };
  }
  // Estouro de tempo do banco: o servidor cancelou o comando, mas a tela não
  // tem como PROVAR que a venda não entrou (a resposta pode ter ficado para
  // trás). Como no "sem rede": nem sucesso nem falha — conferir e repetir.
  if (codigo === "57014") {
    return {
      mensagem: MENSAGEM_DE_DEMORA_DA_VENDA,
      podeTentarDeNovo: true,
      precisaEntrarDeNovo: false,
    };
  }
  if (codigo === "40001" || codigo === "55P03" || codigo.startsWith("53")) {
    return {
      // "Ocupado" prova que ESTA tentativa foi desfeita, nada sobre a anterior:
      // com uma resposta perdida antes (`haDuvidaDaTentativaAnterior`), afirmar
      // "não foi registrada" / "o estoque não foi descontado" seria falso se a
      // primeira já tinha gravado. A tela acrescenta a frase da dúvida.
      mensagem: haDuvidaDaTentativaAnterior
        ? "O sistema estava ocupado e esta tentativa não foi concluída. Toque em Registrar venda de novo."
        : "O sistema estava ocupado e a venda não foi registrada. Toque em Registrar venda de novo — o estoque não foi descontado.",
      podeTentarDeNovo: true,
      precisaEntrarDeNovo: false,
    };
  }

  // Conexão caída (08) ou servidor desligando (57P): a queda pode vir DEPOIS do
  // commit. Cai na frase de rede, que a tela lê como "talvez tenha entrado" —
  // afirmar "não foi registrada" aqui seria falso se o commit saiu.
  if (codigo.startsWith("08") || codigo.startsWith("57P")) {
    return FALHA_DE_REDE;
  }

  // Código desconhecido: NUNCA mostramos o código nem a frase do banco — ela
  // chega em inglês ("deadlock detected"), sem sentido para o balconista. Como
  // o erro veio do servidor, a transação foi desfeita; e como repetir com a
  // mesma chave é idempotente, o botão continua disponível (desabilitá-lo
  // deixaria só "Começar uma venda nova", que apaga a venda sem nada gravado).
  return {
    mensagem:
      "Não foi possível registrar a venda agora. Confira a conexão e tente de novo; se continuar, avise o suporte.",
    podeTentarDeNovo: true,
    precisaEntrarDeNovo: false,
  };
}

/**
 * O que uma falha do envio diz sobre a DÚVIDA "esta venda pode já ter sido
 * gravada com esta chave" (o `talvezGravada` do estado da venda):
 *
 *  · `abre` — a resposta se perdeu (sem `code`, 08xxx, 57Pxx): a venda pode
 *    ter entrado depois do commit. É exatamente o que `mensagemDaFalhaDaVenda`
 *    traduz como a frase de rede, e por isso é derivado dela.
 *  · `fecha` — recusa de NEGÓCIO: 22023 (as recusas de validação e de estoque)
 *    e PDV01 (o total mudou). A RPC confere a chave de idempotência ANTES de
 *    validar qualquer coisa (migration 20261280000000, passo 2) e, se a venda
 *    já existisse, devolveria `ja_existia`. Uma recusa destas só sai quando a
 *    venda NÃO existe. (A recusa 22023 "já foi anulada", montada pela própria
 *    tela, também fecha: ali a venda é CONHECIDA, não há dúvida.)
 *  · `mantem` — todo o resto: não diz nada sobre a tentativa anterior. 53xx,
 *    40001, 40P01, 57014 e 55P03 desfazem SÓ esta tentativa; 42501 e
 *    PGRST301/302/303 voltam do portão de sessão, que vem ANTES da conferência
 *    da chave; PGRST202 e 23505 e os códigos desconhecidos idem. Na dúvida,
 *    mantém: perder a dúvida custa uma venda em dobro, mantê-la custa só um
 *    aviso a mais.
 */
export type EfeitoDaFalhaNaDuvida = "abre" | "fecha" | "mantem";

export function efeitoDaFalhaNaDuvida(erro: unknown): EfeitoDaFalhaNaDuvida {
  const traduzida = mensagemDaFalhaDaVenda(erro).mensagem;
  if (
    traduzida === MENSAGEM_DE_REDE_DA_VENDA ||
    traduzida === MENSAGEM_DE_DEMORA_DA_VENDA
  ) {
    return "abre";
  }
  const codigo = codigoDoErro(erro);
  if (codigo === "22023" || codigo === "PDV01") return "fecha";
  return "mantem";
}
