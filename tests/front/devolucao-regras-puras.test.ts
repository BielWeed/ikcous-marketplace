// Regras PURAS da devolução/troca (src/lib/devolucao.ts): rótulos pt-BR,
// leitores do jsonb das RPCs (a forma que a migration
// 20261175000000_a_devolucao_nasce_no_pedido.sql devolve), o espelho da
// máquina de estados e as regras do pedido do cliente (tipo previsto,
// resoluções permitidas, frete de ida, fotos obrigatórias).
import { describe, expect, it } from "vitest";

import {
  acoesDoCliente,
  acoesDoLojista,
  avisoDasCategoriasSemTroca,
  caminhoDaFoto,
  centavosDosItensQueNaoVieram,
  contagemDe,
  devolveFreteDeIda,
  enderecoParaDevolver,
  erroDoMotivo,
  erroDosItens,
  etapasDaDevolucao,
  explicacaoResolucao,
  formatarDia,
  fotosObrigatorias,
  instrucaoParaOCliente,
  lerDevolucaoDetalhe,
  lerDevolucoesDoPedido,
  lerElegibilidade,
  lerListaAdmin,
  lerRespostaEtiquetaReversa,
  lerResultadoConclusao,
  lerResultadoLiberacaoVinculo,
  lerResultadoSolicitacao,
  mensagemDoErro,
  mensagemDoErroDaEdge,
  notaDoEventoParaLoja,
  podeLiberarVinculoReverso,
  porqueMotivoIndisponivel,
  resolucoesDaConclusao,
  resolucoesPermitidas,
  rotuloMetodo,
  rotuloMotivo,
  rotuloResolucao,
  rotuloStatus,
  rotuloTipo,
  textoDoPrazo,
  tipoPrevisto,
  totalAbertas,
  valorDaSelecao,
} from "@/lib/devolucao";
import type { ItemElegivel } from "@/types/devolucao";

const POLITICA = {
  prazo_arrependimento_dias: 7,
  prazo_troca_dias: 30,
  prazo_vicio_dias: 90,
  aceita_troca: true,
  aceita_vale: true,
  exige_fotos_vicio: true,
  metodos_locais: ["entrega_na_loja", "coleta"],
  metodos_nacionais: ["etiqueta_reversa", "envio_proprio"],
  reembolso_momento: "ao_receber",
  frete_troca_pago_por: "cliente",
  categorias_sem_troca: [],
  texto_politica: null,
  endereco_devolucao: null,
  updated_at: "2026-09-26T10:00:00Z",
};

const ELEGIBILIDADE_CRUA = {
  pode: true,
  motivo_bloqueio: null,
  entregue_em: "2026-09-24T15:00:00Z",
  dias_desde_entrega: 2,
  modalidade: "nacional",
  metodos: ["etiqueta_reversa", "envio_proprio"],
  prazos: {
    arrependimento_ate: "2026-10-01",
    troca_ate: "2026-10-24",
    vicio_ate: "2026-12-23",
  },
  janelas: { arrependimento: true, troca: true, vicio: true },
  itens: [
    {
      order_item_id: "oi-1",
      product_id: "p-1",
      product_name: "Tênis",
      image_url: null,
      quantidade: 2,
      ja_devolvida: 0,
      disponivel: 2,
      valor_unitario: 99.9,
    },
  ],
  politica: POLITICA,
};

const DETALHE_CRU = {
  id: "d-1",
  protocolo: "DV260926-ABCDE",
  order_id: "o-1",
  user_id: "u-1",
  tipo: "arrependimento",
  motivo: "tamanho_pequeno",
  detalhe: null,
  resolucao_desejada: "reembolso",
  resolucao_final: null,
  modalidade: "nacional",
  metodo_retorno: "envio_proprio",
  status: "recebida",
  valor_itens: 199.8,
  valor_frete_ida: 20,
  valor_reembolso: null,
  refund_id: null,
  reembolso_manual: false,
  fotos: ["u-1/o-1/a.jpg"],
  codigo_rastreio: "AB123456789BR",
  codigo_postagem: null,
  etiqueta_url: null,
  me_reverse_id: "reservando:123:abc",
  coleta_em: null,
  mensagem_loja: null,
  observacao_inspecao: null,
  entregue_em: "2026-09-24T15:00:00Z",
  prazo_ate: "2026-10-01",
  politica: POLITICA,
  created_at: "2026-09-26T10:00:00Z",
  updated_at: "2026-09-26T10:00:00Z",
  aprovada_em: "2026-09-26T11:00:00Z",
  postada_em: "2026-09-26T12:00:00Z",
  recebida_em: "2026-09-27T12:00:00Z",
  concluida_em: null,
  encerrada_em: null,
  itens: [
    {
      id: "di-1",
      devolucao_id: "d-1",
      order_item_id: "oi-1",
      product_id: "p-1",
      variant_id: null,
      product_name: "Tênis",
      image_url: null,
      quantidade: 2,
      valor_unitario: 99.9,
      condicao: null,
      reestocar: null,
      reestocado_em: null,
    },
  ],
  eventos: [
    {
      id: 1,
      devolucao_id: "d-1",
      de_status: null,
      para_status: "solicitada",
      ator: "cliente",
      nota: null,
      created_by: "u-1",
      created_at: "2026-09-26T10:00:00Z",
    },
    // Status desconhecido (versão futura do banco) some da trilha sem
    // derrubar a ficha.
    { id: 2, para_status: "status_novo", ator: "loja", created_at: "x" },
  ],
  pedido: {
    id: "o-1",
    total: 219.8,
    shipping: 20,
    payment_method: "online",
    payment_status: "pago",
    canal: "online",
    customer_name: "Maria",
    whatsapp: "34999999999",
    shipping_label_id: null,
    shipping_option_id: "melhor-envio-1",
  },
};

const item = (extra: Partial<ItemElegivel> = {}): ItemElegivel => ({
  order_item_id: "oi-1",
  product_id: "p-1",
  product_name: "Tênis",
  image_url: null,
  quantidade: 2,
  ja_devolvida: 0,
  disponivel: 2,
  valor_unitario: 99.9,
  ...extra,
});

describe("rótulos pt-BR", () => {
  it("status, tipo, motivo, método e resolução falam a língua do cliente", () => {
    expect(rotuloStatus("em_transito")).toBe("A caminho");
    expect(rotuloStatus("concluida")).toBe("Concluída");
    expect(rotuloTipo("vicio")).toBe("Problema no produto");
    expect(rotuloMotivo("avariado_no_transporte")).toBe("Chegou danificado");
    expect(rotuloMotivo("outro")).toBe("Outro motivo");
    expect(rotuloMetodo("etiqueta_reversa")).toBe(
      "Código de postagem dos Correios",
    );
    expect(rotuloResolucao("vale")).toBe("Vale-troca");
  });

  // O app só grava a palavra "vale": quem cria o crédito (um cupom, por
  // exemplo) é a lojista, à mão. O texto não pode prometer crédito pronto.
  it("o vale-troca é descrito como combinado com a loja, sem prometer crédito criado pelo app", () => {
    const frase = explicacaoResolucao("vale");
    expect(frase).toBe(
      "A loja combina com você um vale para usar em outra compra nela.",
    );
    expect(frase).not.toMatch(/você recebe um crédito/i);
  });
});

describe("leitores do jsonb das RPCs", () => {
  it("lerElegibilidade lê a forma de devolucao_elegibilidade", () => {
    const e = lerElegibilidade(ELEGIBILIDADE_CRUA);
    expect(e?.pode).toBe(true);
    expect(e?.metodos).toEqual(["etiqueta_reversa", "envio_proprio"]);
    expect(e?.itens[0].disponivel).toBe(2);
    expect(e?.politica.prazo_vicio_dias).toBe(90);
    expect(e?.prazos.arrependimento_ate).toBe("2026-10-01");
  });

  it("lerElegibilidade recusa forma inesperada (sem `pode`, sem política)", () => {
    expect(lerElegibilidade({ ...ELEGIBILIDADE_CRUA, pode: "sim" })).toBeNull();
    expect(
      lerElegibilidade({ ...ELEGIBILIDADE_CRUA, politica: null }),
    ).toBeNull();
    expect(lerElegibilidade(null)).toBeNull();
  });

  it("lerResultadoSolicitacao exige id, protocolo, tipo e status conhecidos", () => {
    expect(
      lerResultadoSolicitacao({
        id: "d-1",
        protocolo: "DV1",
        tipo: "vicio",
        status: "solicitada",
      }),
    ).toEqual({
      id: "d-1",
      protocolo: "DV1",
      tipo: "vicio",
      status: "solicitada",
    });
    expect(
      lerResultadoSolicitacao({ id: "d-1", protocolo: "DV1", tipo: "x" }),
    ).toBeNull();
  });

  it("lerDevolucoesDoPedido lê a lista e recusa linha torta", () => {
    const linha = {
      id: "d-1",
      protocolo: "DV1",
      status: "aprovada",
      tipo: "troca",
      resolucao_desejada: "troca",
      metodo_retorno: "coleta",
      valor_itens: 50,
      created_at: "2026-09-26T10:00:00Z",
    };
    expect(lerDevolucoesDoPedido([linha])?.[0].metodo_retorno).toBe("coleta");
    expect(lerDevolucoesDoPedido([])).toEqual([]);
    expect(lerDevolucoesDoPedido([{ ...linha, status: "?" }])).toBeNull();
    expect(lerDevolucoesDoPedido({})).toBeNull();
  });

  it("lerDevolucaoDetalhe lê linha + itens + trilha + pedido, e descarta evento desconhecido", () => {
    const d = lerDevolucaoDetalhe(DETALHE_CRU);
    expect(d?.status).toBe("recebida");
    expect(d?.itens).toHaveLength(1);
    expect(d?.eventos.map((e) => e.para_status)).toEqual(["solicitada"]);
    expect(d?.pedido?.payment_status).toBe("pago");
    expect(d?.politica?.aceita_vale).toBe(true);
    // Achado 1 (rodada 6b, revisão de risco): `me_reverse_id` agora ENTRA no
    // tipo — é o dado que o painel precisa para a ação de destravar um
    // vínculo real preso (`admin_devolucao_liberar_vinculo_reverso`). A
    // leitura crua (aqui, um token de RESERVA) não decide sozinha se algo
    // aparece na tela: quem decide é `podeLiberarVinculoReverso`, que exclui
    // o prefixo `reservando:` de propósito — nenhum outro lugar do painel lê
    // este campo.
    expect(d?.me_reverse_id).toBe("reservando:123:abc");
  });

  it("lerListaAdmin completa a contagem com zero e soma as abertas", () => {
    const lista = lerListaAdmin({
      total: 1,
      contagem: { solicitada: 2, aprovada: 1, em_transito: 1, concluida: 9 },
      itens: [],
    });
    expect(lista).not.toBeNull();
    if (!lista) return;
    expect(contagemDe(lista.contagem, "recebida")).toBe(0);
    expect(totalAbertas(lista.contagem)).toBe(4);
    expect(lerListaAdmin({ total_count: 3 })).toBeNull();
  });

  it("lerResultadoConclusao lê refund_id e reembolso_manual", () => {
    expect(
      lerResultadoConclusao({
        id: "d-1",
        status: "concluida",
        resolucao: "reembolso",
        valor_reembolso: 219.8,
        refund_id: "r-1",
        reembolso_manual: false,
        reestocados: 2,
      }),
    ).toEqual({
      id: "d-1",
      status: "concluida",
      resolucao: "reembolso",
      valor_reembolso: 219.8,
      refund_id: "r-1",
      reembolso_manual: false,
      reestocados: 2,
      // Banco sem a 20261642000000 nao manda a chave: nenhuma peca esperando.
      sem_tamanho: 0,
      // Banco sem a 20261659000000 nao manda a chave: nenhuma peca de produto excluido.
      fora_do_estoque: 0,
    });
    expect(
      lerResultadoConclusao({
        id: "d-1",
        status: "concluida",
        resolucao: "troca",
        valor_reembolso: null,
        refund_id: null,
        reembolso_manual: false,
        reestocados: 1,
        sem_tamanho: 2,
      })?.sem_tamanho,
    ).toBe(2);
    expect(
      lerResultadoConclusao({
        id: "d-1",
        status: "concluida",
        resolucao: "troca",
        valor_reembolso: null,
        refund_id: null,
        reembolso_manual: false,
        reestocados: 0,
        sem_tamanho: 0,
        fora_do_estoque: 3,
      })?.fora_do_estoque,
    ).toBe(3);
  });

  it("etiqueta reversa: `codigo_postagem` é a verdade; `resgate` vira aviso", () => {
    const ok = lerRespostaEtiquetaReversa({
      ok: true,
      already: true,
      codigo_postagem: "PX123",
      etiqueta_url: "https://x/dce.pdf",
      me_reverse_id: "reservando:1:2",
    });
    expect(ok).toEqual({
      ok: true,
      dados: {
        codigo_postagem: "PX123",
        etiqueta_url: "https://x/dce.pdf",
        ja_existia: true,
        validade_ate: null,
        expirado: false,
        dcePendente: false,
        aviso: null,
      },
    });
    expect(
      lerRespostaEtiquetaReversa({ error: "Falhou no ME", resgate: true }),
    ).toEqual({ ok: false, erro: "Falhou no ME", resgate: true });
    expect(lerRespostaEtiquetaReversa({ ok: true }).ok).toBe(false);
  });

  it.each([
    ["cancelada", "Cancelada"],
    ["em_transito", "A caminho"],
  ])(
    "etiqueta reversa: mostra o rótulo do painel quando o status mudou para %s",
    (status, rotulo) => {
      expect(
        lerRespostaEtiquetaReversa({
          error: `Só devolução aprovada gera o código de postagem (status atual: "${status}").`,
        }),
      ).toEqual({
        ok: false,
        erro: `Só é possível gerar o código de postagem para devoluções aprovadas. Situação atual: ${rotulo}. Atualize a lista.`,
        resgate: false,
      });
    },
  );

  // Achado A2 (revisão de risco de 26/09/2026): os campos R6 (`dce_pendente`),
  // R8 (`expirado`) e o `aviso` novo de A1 chegavam na edge e o leitor os
  // descartava — o painel só via o toast de sucesso, nunca o aviso.
  it("etiqueta reversa: lê `dce_pendente`, `expirado` e `aviso` — os achados R6/R8/A1 chegam à tela", () => {
    const semDce = lerRespostaEtiquetaReversa({
      ok: true,
      already: false,
      codigo_postagem: "PX999",
      etiqueta_url: null,
      dce_pendente: true,
      aviso:
        "O código de postagem saiu, mas a DC-e não veio do Melhor Envio agora.",
    });
    expect(semDce.ok).toBe(true);
    if (semDce.ok) {
      expect(semDce.dados.dcePendente).toBe(true);
      expect(semDce.dados.aviso).toContain("DC-e");
    }

    const vencido = lerRespostaEtiquetaReversa({
      ok: true,
      already: true,
      codigo_postagem: "PX999",
      etiqueta_url: "https://x/dce.pdf",
      validade_ate: "2026-01-01T00:00:00.000Z",
      expirado: true,
      aviso: "O código de postagem venceu.",
    });
    expect(vencido.ok).toBe(true);
    if (vencido.ok) {
      expect(vencido.dados.expirado).toBe(true);
      expect(vencido.dados.aviso).toContain("venceu");
    }
  });
});

describe("mensagens de erro", () => {
  it("a mensagem da RPC passa como veio; falha de rede vira frase nossa", () => {
    expect(
      mensagemDoErro(
        { message: "Envie ao menos uma foto do problema no produto." },
        "x",
      ),
    ).toBe("Envie ao menos uma foto do problema no produto.");
    expect(mensagemDoErro(new TypeError("Failed to fetch"), "x")).toContain(
      "Sem conexão",
    );
    expect(mensagemDoErro(null, "genérica")).toBe("genérica");
  });

  it("função ausente no banco (PGRST202/42883): frase de atualização em andamento; sem o código do banco continua a genérica", () => {
    const frase =
      "A devolução ainda não está ativada nesta loja (atualização em andamento). Nada foi registrado. Tente de novo em alguns minutos.";
    expect(
      mensagemDoErro(
        {
          message:
            "Could not find the function public.solicitar_estorno_com_estado_visto in the schema cache",
          code: "PGRST202",
        },
        "x",
      ),
    ).toBe(frase);
    expect(
      mensagemDoErro(
        {
          message: "function public.alguma_rpc(uuid) does not exist",
          code: "42883",
        },
        "x",
      ),
    ).toBe(frase);
    // Só o código, sem texto: ainda é a função que falta.
    expect(mensagemDoErro({ message: "?", code: "PGRST202" }, "x")).toBe(frase);
    // Sem o código do banco, a mensagem em inglês cai na genérica da ação.
    expect(
      mensagemDoErro(
        { message: "Could not find the function public.x in the schema cache" },
        "genérica",
      ),
    ).toBe("genérica");
    // Outros códigos não mudam: sessão e frase escrita à mão seguem como antes.
    expect(
      mensagemDoErro({ message: "JWT expired", code: "PGRST301" }, "x"),
    ).toContain("Sua sessão venceu");
    expect(
      mensagemDoErro({ message: "Valor invalido.", code: "22023" }, "x"),
    ).toBe("Valor invalido.");
  });

  it.each([
    ["42P01", 'relation "public.devolucoes" does not exist'],
    ["42703", 'column "valor_itens" does not exist'],
    ["42P02", "there is no parameter $1"],
  ])(
    "outro código da família 42 (%s) NÃO é função ausente: a frase de 'nada foi registrado' é só para PGRST202 e 42883",
    (code, message) => {
      // Tabela ou coluna que falta é outro problema: a frase de "nada foi registrado" seria uma afirmação sem prova.
      expect(mensagemDoErro({ message, code }, "genérica")).toBe("genérica");
    },
  );

  it("função ausente SEM texto: mensagem vazia, só espaços ou sem o campo cai na genérica, mesmo com PGRST202 (hoje o texto vazio vence o código)", () => {
    // DIVERGÊNCIA registrada: o teste de cima diz "só o código, sem texto: ainda é a função que falta", mas isso só vale com ALGUM
    // texto (o "?"); sem texto nenhum a função devolve a genérica antes de olhar o código. Este teste FIXA o comportamento de hoje.
    for (const message of ["", "   ", "\n"]) {
      expect(mensagemDoErro({ message, code: "PGRST202" }, "genérica")).toBe(
        "genérica",
      );
      expect(mensagemDoErro({ message, code: "42883" }, "genérica")).toBe(
        "genérica",
      );
    }
    expect(mensagemDoErro({ code: "PGRST202" }, "genérica")).toBe("genérica");
    // Com um único caractere de texto o código passa a mandar.
    expect(
      mensagemDoErro({ message: "?", code: "PGRST202" }, "genérica"),
    ).toContain("ainda não está ativada");
  });

  it("erro de sessão/permissão do banco vira frase em português (nunca JWT/RLS cru)", () => {
    const frases = [
      mensagemDoErro({ message: "JWT expired", code: "PGRST301" }, "x"),
      mensagemDoErro({ message: "JWT expired" }, "x"),
      mensagemDoErro(
        {
          message:
            'new row violates row-level security policy for table "devolucoes"',
          code: "42501",
        },
        "x",
      ),
      mensagemDoErro({ message: "permission denied for table x" }, "x"),
      // Sem texto útil, só o código do banco.
      mensagemDoErro({ message: "denied", code: "PGRST303" }, "x"),
    ];
    for (const f of frases) {
      expect(f).toContain("Sua sessão venceu");
      expect(f).not.toMatch(/jwt|row-level|permission denied|policy/i);
      // Dinheiro: manda conferir a devolução antes de repetir.
      expect(f).toContain("confira se a devolução já aparece");
    }
  });

  it.each([
    ["cancelled", "cancelado"],
    ["new", "novo"],
    ["pending", "pendente"],
    ["processing", "em preparação"],
    ["shipping", "em envio"],
    ["delivered", "entregue"],
    ["desconhecido", "desconhecido"],
  ])("traduz o status %s só na mensagem de conclusão", (status, traducao) => {
    const mensagem = (rotulo: string) =>
      `O pedido desta devolução não está mais entregue (status atual: ${rotulo}). Fale com o financeiro antes de concluir.`;

    expect(
      mensagemDoErro({ code: "22023", message: mensagem(status) }, "x"),
    ).toBe(mensagem(traducao));
    const outroErro = `Outra validação (status atual: ${status}).`;
    expect(mensagemDoErro({ code: "22023", message: outroErro }, "x")).toBe(
      outroErro,
    );
  });

  it("tempo esgotado vira frase em português e manda conferir antes de repetir", () => {
    const frases = [
      mensagemDoErro(
        {
          message: "canceling statement due to statement timeout",
          code: "57014",
        },
        "x",
      ),
      mensagemDoErro(
        { message: "canceling statement due to statement timeout" },
        "x",
      ),
      mensagemDoErro({ message: "Request timed out" }, "x"),
      mensagemDoErro({ message: "algo", code: "57014" }, "x"),
    ];
    for (const f of frases) {
      expect(f).toContain("O servidor demorou para responder");
      expect(f).toContain("Confira se a devolução já aparece");
      expect(f).not.toMatch(/statement|timeout|timed out/i);
    }
  });

  it("texto em inglês puro do banco cai na frase genérica da ação", () => {
    expect(
      mensagemDoErro(
        {
          message:
            'duplicate key value violates unique constraint "devolucoes_pkey"',
          code: "23505",
        },
        "Não foi possível enviar a foto.",
      ),
    ).toBe("Não foi possível enviar a foto.");
    expect(
      mensagemDoErro(
        { message: 'column "motivo" of relation "devolucoes" does not exist' },
        "genérica",
      ),
    ).toBe("genérica");
    expect(mensagemDoErro(new Error("Something went wrong"), "genérica")).toBe(
      "genérica",
    );
  });

  it("frase em português escrita à mão pela RPC continua passando como veio", () => {
    // RAISE EXCEPTION do banco (P0001) — mesmo sem acento e sem palavra óbvia.
    expect(
      mensagemDoErro(
        { message: "Item repetido nesta devolucao.", code: "P0001" },
        "x",
      ),
    ).toBe("Item repetido nesta devolucao.");
    // Com acento, sem código.
    expect(
      mensagemDoErro(
        { message: "A devolução espera o produto: ele ainda não voltou." },
        "x",
      ),
    ).toBe("A devolução espera o produto: ele ainda não voltou.");
    // O 42501 também é usado por mensagem escrita à mão: não é trocada por
    // "sessão venceu".
    expect(
      mensagemDoErro(
        {
          message: "Entre na sua conta para pedir uma devolução.",
          code: "42501",
        },
        "x",
      ),
    ).toBe("Entre na sua conta para pedir uma devolução.");
    expect(
      mensagemDoErro({ message: "Acesso negado.", code: "42501" }, "x"),
    ).toBe("Acesso negado.");
    // Código de RPC escrito à mão (22023/P0002) com mensagem sem acento.
    expect(
      mensagemDoErro({ message: "Valor invalido.", code: "22023" }, "x"),
    ).toBe("Valor invalido.");
  });

  it("mensagemDoErroDaEdge lê o `{error}` do corpo em error.context", async () => {
    const erro = {
      context: { json: () => Promise.resolve({ error: "Sem saldo no ME" }) },
    };
    expect(await mensagemDoErroDaEdge(erro, "genérica")).toBe(
      "Sem saldo no ME",
    );
    expect(await mensagemDoErroDaEdge({}, "genérica")).toBe("genérica");
  });
});

describe("ações permitidas por status", () => {
  it("cliente cancela em solicitada/aprovada e informa envio só quando cabe", () => {
    expect(
      acoesDoCliente({ status: "solicitada", metodo_retorno: "envio_proprio" }),
    ).toEqual(["cancelar"]);
    expect(
      acoesDoCliente({ status: "aprovada", metodo_retorno: "envio_proprio" }),
    ).toEqual(["informar_envio", "cancelar"]);
    // Etiqueta reversa: só depois do código de postagem (ele é o rastreio).
    expect(
      acoesDoCliente({
        status: "aprovada",
        metodo_retorno: "etiqueta_reversa",
      }),
    ).toEqual(["cancelar"]);
    expect(
      acoesDoCliente({
        status: "aprovada",
        metodo_retorno: "etiqueta_reversa",
        codigo_postagem: "PX1",
      }),
    ).toEqual(["informar_envio", "cancelar"]);
    expect(
      acoesDoCliente({ status: "aprovada", metodo_retorno: "coleta" }),
    ).toEqual(["cancelar"]);
    expect(
      acoesDoCliente({
        status: "em_transito",
        metodo_retorno: "envio_proprio",
      }),
    ).toEqual([]);
  });

  it("lojista segue a máquina de estados das RPCs", () => {
    expect(
      acoesDoLojista({ status: "solicitada", metodo_retorno: "coleta" }),
    ).toEqual(["aprovar", "recusar"]);
    expect(
      acoesDoLojista({
        status: "aprovada",
        metodo_retorno: "etiqueta_reversa",
      }),
    ).toEqual(["gerar_etiqueta", "marcar_em_transito", "marcar_recebida"]);
    // Achado A2 (revisão de risco de 26/09/2026): com código mas SEM o link
    // da DC-e, a ação continua disponível — "Buscar DC-e / conferir código"
    // (a edge já trata esse caminho sem compra nova).
    expect(
      acoesDoLojista({
        status: "aprovada",
        metodo_retorno: "etiqueta_reversa",
        codigo_postagem: "PX1",
        etiqueta_url: null,
      }),
    ).toEqual(["gerar_etiqueta", "marcar_em_transito", "marcar_recebida"]);
    // Código E link prontos: nada mais a buscar, a ação some.
    expect(
      acoesDoLojista({
        status: "aprovada",
        metodo_retorno: "etiqueta_reversa",
        codigo_postagem: "PX1",
        etiqueta_url: "https://x/dace.pdf",
      }),
    ).toEqual(["marcar_em_transito", "marcar_recebida"]);
    expect(
      acoesDoLojista({ status: "aprovada", metodo_retorno: "entrega_na_loja" }),
    ).toEqual(["marcar_recebida"]);
    expect(
      acoesDoLojista({
        status: "em_transito",
        metodo_retorno: "envio_proprio",
      }),
    ).toEqual(["marcar_recebida"]);
    expect(
      acoesDoLojista({ status: "recebida", metodo_retorno: "envio_proprio" }),
    ).toEqual(["concluir", "reprovar"]);
    for (const final of [
      "concluida",
      "recusada",
      "cancelada",
      "reprovada",
    ] as const) {
      expect(
        acoesDoLojista({ status: final, metodo_retorno: "envio_proprio" }),
      ).toEqual([]);
    }
  });

  // Achado 1 (rodada 6b, revisão de risco): espelho do guard "negar por
  // padrão" da RPC `admin_devolucao_liberar_vinculo_reverso`
  // (20261179000000) — decide quando o painel mostra a ação de destravar um
  // vínculo real preso. A fase de RESERVA (`reservando:...`) nunca precisa
  // disso: a própria edge desfaz sozinha se o cliente cancelar nessa janela.
  it("podeLiberarVinculoReverso: só com aprovada + etiqueta reversa + link REAL + sem código", () => {
    const base = {
      status: "aprovada" as const,
      metodo_retorno: "etiqueta_reversa" as const,
      me_reverse_id: "me-rev-1",
      codigo_postagem: null as string | null,
    };
    expect(podeLiberarVinculoReverso(base)).toBe(true);
    expect(podeLiberarVinculoReverso({ ...base, status: "em_transito" })).toBe(
      false,
    );
    expect(podeLiberarVinculoReverso({ ...base, status: "solicitada" })).toBe(
      false,
    );
    expect(
      podeLiberarVinculoReverso({ ...base, metodo_retorno: "envio_proprio" }),
    ).toBe(false);
    expect(podeLiberarVinculoReverso({ ...base, me_reverse_id: null })).toBe(
      false,
    );
    // Fase de reserva: nunca é "vínculo preso" — a edge resolve sozinha.
    expect(
      podeLiberarVinculoReverso({
        ...base,
        me_reverse_id: "reservando:1234567890:abc",
      }),
    ).toBe(false);
    // Código já saiu: nada para destravar (a RPC também recusa por esse
    // motivo — "não há vínculo preso para liberar").
    expect(podeLiberarVinculoReverso({ ...base, codigo_postagem: "PX1" })).toBe(
      false,
    );
  });

  it("lerResultadoLiberacaoVinculo lê o retorno de admin_devolucao_liberar_vinculo_reverso", () => {
    expect(
      lerResultadoLiberacaoVinculo({
        id: "d-1",
        me_reverse_id_liberado: "me-rev-1",
      }),
    ).toEqual({ id: "d-1", me_reverse_id_liberado: "me-rev-1" });
    // Reserva liberada: a RPC devolve o token, não um id do Melhor Envio.
    expect(
      lerResultadoLiberacaoVinculo({
        id: "d-1",
        me_reverse_id_liberado: "reservando:1234567890:abc",
      }),
    ).toEqual({
      id: "d-1",
      me_reverse_id_liberado: "reservando:1234567890:abc",
    });
    expect(
      lerResultadoLiberacaoVinculo({ me_reverse_id_liberado: "x" }),
    ).toBeNull();
    expect(lerResultadoLiberacaoVinculo(null)).toBeNull();
  });

  it("troca de política não fecha com reembolso", () => {
    expect(resolucoesDaConclusao("troca")).toEqual(["troca", "vale"]);
    expect(resolucoesDaConclusao("vicio")).toEqual([
      "reembolso",
      "troca",
      "vale",
    ]);
  });
});

describe("regras do pedido do cliente", () => {
  const todas = { arrependimento: true, troca: true, vicio: true };
  const soTrocaEVicio = { arrependimento: false, troca: true, vicio: true };
  const soVicio = { arrependimento: false, troca: false, vicio: true };
  const PRAZOS_ABERTOS = {
    arrependimento_ate: "2026-10-01",
    troca_ate: "2026-10-24",
    vicio_ate: "2026-12-23",
  };

  it("tipo previsto segue o servidor: problema → vício; senão arrependimento, depois troca", () => {
    expect(tipoPrevisto("defeito", todas)).toBe("vicio");
    expect(tipoPrevisto("nao_gostei", todas)).toBe("arrependimento");
    expect(tipoPrevisto("nao_gostei", soTrocaEVicio)).toBe("troca");
    expect(tipoPrevisto("nao_gostei", soVicio)).toBeNull();
    expect(
      tipoPrevisto("defeito", {
        arrependimento: true,
        troca: true,
        vicio: false,
      }),
    ).toBeNull();
  });

  it("reembolso só no arrependimento ou em problema; troca/vale pela política", () => {
    expect(resolucoesPermitidas("tamanho_grande", todas, POLITICA)).toEqual([
      "reembolso",
      "troca",
      "vale",
    ]);
    expect(
      resolucoesPermitidas("tamanho_grande", soTrocaEVicio, POLITICA),
    ).toEqual(["troca", "vale"]);
    expect(
      resolucoesPermitidas("defeito", soVicio, {
        aceita_troca: false,
        aceita_vale: false,
      }),
    ).toEqual(["reembolso", "troca"]);
    expect(resolucoesPermitidas(null, todas, POLITICA)).toEqual([]);
  });

  describe("motivo indisponível diz a verdade", () => {
    const FRASE_TROCA_OU_ARREPENDIMENTO =
      "O prazo para troca ou arrependimento terminou.";
    const FRASE_DESISTIR = "O prazo para desistir da compra terminou.";
    const FRASE_SEM_TROCA = "A loja não faz troca por tamanho ou gosto.";
    const FRASE_VICIO =
      "O prazo para reclamar de problema no produto terminou.";
    const online = {
      arrependimento_ate: "2026-10-01",
      troca_ate: null,
      vicio_ate: "2026-12-23",
    };
    const balcao = {
      arrependimento_ate: null,
      troca_ate: null,
      vicio_ate: "2026-12-23",
    };

    it("existe prazo de troca e ele passou: 'troca ou arrependimento terminou'", () => {
      expect(porqueMotivoIndisponivel("nao_gostei", PRAZOS_ABERTOS)).toBe(
        FRASE_TROCA_OU_ARREPENDIMENTO,
      );
    });

    it("online com troca desligada e arrependimento vencido: fala em desistir, não em 'a loja não faz troca'", () => {
      const frase = porqueMotivoIndisponivel("tamanho_grande", online);
      expect(frase).toBe(FRASE_DESISTIR);
      expect(frase).not.toBe(FRASE_SEM_TROCA);
    });

    it("balcão (sem arrependimento nem troca): a loja não faz troca por gosto", () => {
      expect(porqueMotivoIndisponivel("tamanho_grande", balcao)).toBe(
        FRASE_SEM_TROCA,
      );
    });

    it("problema no produto segue com a frase do vício, em qualquer canal", () => {
      expect(porqueMotivoIndisponivel("defeito", balcao)).toBe(FRASE_VICIO);
      expect(porqueMotivoIndisponivel("defeito", online)).toBe(FRASE_VICIO);
    });

    it("erroDoMotivo sem janela devolve a mesma frase de cada ramo", () => {
      const base = {
        detalhe: "",
        quantidadeDeFotos: 0,
        janelas: soVicio,
        politica: POLITICA,
        motivo: "nao_gostei" as const,
      };
      expect(erroDoMotivo({ ...base, prazos: PRAZOS_ABERTOS })).toBe(
        FRASE_TROCA_OU_ARREPENDIMENTO,
      );
      expect(erroDoMotivo({ ...base, prazos: online })).toBe(FRASE_DESISTIR);
      expect(erroDoMotivo({ ...base, prazos: balcao })).toBe(FRASE_SEM_TROCA);
    });
  });

  it("endereço para devolver: o da política; vazio, o da loja; nenhum, null", () => {
    expect(
      enderecoParaDevolver({ endereco_devolucao: " Rua Nova, 99 " }, "Loja"),
    ).toBe("Rua Nova, 99");
    expect(
      enderecoParaDevolver({ endereco_devolucao: "  " }, " Rua A, 10 "),
    ).toBe("Rua A, 10");
    expect(
      enderecoParaDevolver({ endereco_devolucao: null }, "Rua A, 10"),
    ).toBe("Rua A, 10");
    expect(enderecoParaDevolver({ endereco_devolucao: null }, null)).toBeNull();
    expect(
      enderecoParaDevolver({ endereco_devolucao: null }, undefined),
    ).toBeNull();
  });

  it.each([
    [1000, null] as const,
    [1001, "Use no máximo 1000 caracteres."] as const,
  ])(
    "detalhe com %i caracteres respeita a fronteira de 1000",
    (tamanho, erro) => {
      expect(
        erroDoMotivo({
          motivo: "outro",
          detalhe: "x".repeat(tamanho),
          quantidadeDeFotos: 0,
          janelas: todas,
          prazos: PRAZOS_ABERTOS,
          politica: POLITICA,
        }),
      ).toBe(erro);
    },
  );

  it.each([
    ...[0x200b, 0x200e, 0x2800, 0x3164].map((codigo) =>
      String.fromCodePoint(codigo),
    ),
    "Veio diferente do pedido",
  ])("outro motivo exige detalhe visível: %j", (detalhe) => {
    expect(
      erroDoMotivo({
        motivo: "outro",
        detalhe,
        quantidadeDeFotos: 0,
        janelas: todas,
        prazos: PRAZOS_ABERTOS,
        politica: POLITICA,
      }),
    ).toBe(
      detalhe === "Veio diferente do pedido"
        ? null
        : "Conte em poucas palavras o motivo da devolução.",
    );
  });

  it("fotos obrigatórias só em problema e quando a política exige", () => {
    expect(fotosObrigatorias("defeito", { exige_fotos_vicio: true })).toBe(
      true,
    );
    expect(fotosObrigatorias("defeito", { exige_fotos_vicio: false })).toBe(
      false,
    );
    expect(fotosObrigatorias("desisti", { exige_fotos_vicio: true })).toBe(
      false,
    );
    expect(
      erroDoMotivo({
        motivo: "defeito",
        detalhe: "",
        quantidadeDeFotos: 0,
        janelas: todas,
        prazos: PRAZOS_ABERTOS,
        politica: POLITICA,
      }),
    ).toBe("Envie ao menos uma foto do problema no produto.");
    expect(
      erroDoMotivo({
        motivo: "defeito",
        detalhe: "",
        quantidadeDeFotos: 1,
        janelas: todas,
        prazos: PRAZOS_ABERTOS,
        politica: POLITICA,
      }),
    ).toBeNull();
    expect(
      erroDoMotivo({
        motivo: "outro",
        detalhe: "  ",
        quantidadeDeFotos: 0,
        janelas: todas,
        prazos: PRAZOS_ABERTOS,
        politica: POLITICA,
      }),
    ).toBe("Conte em poucas palavras o motivo da devolução.");
  });

  // `0.29 * 100` dá 28.999999999999996 e `1.15 * 100` dá 114.99999999999999 em
  // ponto flutuante: só `Math.round` devolve o centavo certo (29 e 115). Os
  // esperados abaixo foram contados à mão em centavos inteiros (3 × 115 = 345).
  it("valor da seleção não perde centavo de preço que o ponto flutuante deixa abaixo (R$ 0,29 e R$ 1,15)", () => {
    expect(
      valorDaSelecao(
        [item({ valor_unitario: 0.29, quantidade: 1, disponivel: 1 })],
        new Map([["oi-1", 1]]),
      ),
    ).toBe(0.29);
    expect(
      valorDaSelecao(
        [item({ valor_unitario: 1.15, quantidade: 3, disponivel: 3 })],
        new Map([["oi-1", 3]]),
      ),
    ).toBe(3.45);
  });

  it("valor em centavos e frete de ida só quando o pedido volta inteiro", () => {
    const itens = [
      item(),
      item({
        order_item_id: "oi-2",
        quantidade: 1,
        disponivel: 1,
        valor_unitario: 0.1,
      }),
    ];
    expect(
      valorDaSelecao(
        itens,
        new Map([
          ["oi-1", 2],
          ["oi-2", 1],
        ]),
      ),
    ).toBe(199.9);
    expect(
      devolveFreteDeIda("arrependimento", itens, new Map([["oi-1", 2]])),
    ).toBe(false);
    expect(
      devolveFreteDeIda(
        "arrependimento",
        itens,
        new Map([
          ["oi-1", 2],
          ["oi-2", 1],
        ]),
      ),
    ).toBe(true);
    expect(
      devolveFreteDeIda(
        "troca",
        itens,
        new Map([
          ["oi-1", 2],
          ["oi-2", 1],
        ]),
      ),
    ).toBe(false);
    // O que já estava em devolução ativa conta para "o pedido todo".
    const jaParcial = [item({ ja_devolvida: 1, disponivel: 1 })];
    expect(devolveFreteDeIda("vicio", jaParcial, new Map([["oi-1", 1]]))).toBe(
      true,
    );
    expect(erroDosItens(new Map())).toBe(
      "Escolha ao menos um item para devolver.",
    );
  });

  it("caminho da foto começa pela pasta do usuário (a policy do bucket exige)", () => {
    expect(caminhoDaFoto("u-1", "o-1", "abc", "image/jpeg")).toBe(
      "u-1/o-1/abc.jpg",
    );
    expect(caminhoDaFoto("u-1", "o-1", "abc", "image/png")).toBe(
      "u-1/o-1/abc.png",
    );
  });
});

describe("linha do tempo, prazos e instruções", () => {
  it("nacional passa por 'A caminho'; recusada termina em etapa negativa", () => {
    expect(
      etapasDaDevolucao({
        status: "aprovada",
        metodo_retorno: "envio_proprio",
      }).map((e) => `${e.status}:${e.estado}`),
    ).toEqual([
      "solicitada:feita",
      "aprovada:atual",
      "em_transito:pendente",
      "recebida:pendente",
      "concluida:pendente",
    ]);
    expect(
      etapasDaDevolucao({ status: "recusada", metodo_retorno: "coleta" }).map(
        (e) => `${e.status}:${e.estado}`,
      ),
    ).toEqual(["solicitada:feita", "recusada:negativa"]);
    expect(
      etapasDaDevolucao({
        status: "concluida",
        metodo_retorno: "entrega_na_loja",
      }).every((e) => e.estado === "feita"),
    ).toBe(true);
  });

  it("datas do banco não escorregam de fuso e o prazo fala em dias", () => {
    expect(formatarDia("2026-10-01")).toBe("01/10/2026");
    const hoje = new Date(2026, 8, 29, 23, 30);
    expect(textoDoPrazo("2026-10-01", hoje)).toBe("faltam 2 dias");
    expect(textoDoPrazo("2026-09-29", hoje)).toBe("vence hoje");
    expect(textoDoPrazo("2026-09-27", hoje)).toBe("venceu há 2 dias");
  });

  it("coleta aprovada sem data válida diz que a loja vai combinar o horário", () => {
    const devolucao = lerDevolucaoDetalhe({
      ...DETALHE_CRU,
      status: "aprovada",
      metodo_retorno: "coleta",
    });
    if (!devolucao) throw new Error("Devolução de teste inválida.");

    for (const coleta_em of ["invalida", null]) {
      const texto = instrucaoParaOCliente({ ...devolucao, coleta_em }, {});
      expect(texto).toBe(
        "A loja vai combinar com você o dia e o horário da coleta no endereço do pedido.",
      );
      expect(texto).not.toContain("Invalid Date");
      expect(texto).not.toContain("em .");
    }
  });

  it("instrução de entrega na loja traz endereço e horário", () => {
    const d = lerDevolucaoDetalhe({
      ...DETALHE_CRU,
      status: "aprovada",
      metodo_retorno: "entrega_na_loja",
    });
    expect(d).not.toBeNull();
    if (!d) return;
    const texto = instrucaoParaOCliente(d, {
      endereco: "Rua A, 10",
      horario: "Seg a Sex, 9h às 18h",
    });
    expect(texto).toContain("Rua A, 10");
    expect(texto).toContain("Seg a Sex, 9h às 18h");
  });

  // "Eu mesmo envio": a cliente de outra cidade precisa saber PARA ONDE
  // mandar o pacote — antes a frase só falava em postar e informar o rastreio.
  it("envio próprio aprovado diz para onde mandar o pacote (troca e devolução)", () => {
    for (const tipo of ["arrependimento", "troca"]) {
      const d = lerDevolucaoDetalhe({
        ...DETALHE_CRU,
        status: "aprovada",
        tipo,
        metodo_retorno: "envio_proprio",
      });
      expect(d).not.toBeNull();
      if (!d) return;
      const texto = instrucaoParaOCliente(d, { endereco: "Rua A, 10" });
      expect(texto).toContain("Envie para: Rua A, 10");
    }
  });

  it("concluída com vale-troca: a loja combina o valor e o uso, sem dizer que o vale já foi emitido", () => {
    const d = lerDevolucaoDetalhe({
      ...DETALHE_CRU,
      status: "concluida",
      resolucao_final: "vale",
    });
    expect(d).not.toBeNull();
    if (!d) return;
    const texto = instrucaoParaOCliente(d, {});
    expect(texto).toBe(
      "A devolução foi resolvida com vale-troca. A loja combina com você o valor e como usar. Se não tiver notícia, fale com a loja. Se usar o vale numa compra pelo app, a peça nova tem devolução própria naquele pedido.",
    );
    expect(texto).not.toMatch(/foi emitido/i);
  });

  it("envio próprio: o frete de volta não volta sozinho pelo app (devolução) e na troca se combina com a loja", () => {
    const base = {
      ...DETALHE_CRU,
      status: "aprovada",
      metodo_retorno: "envio_proprio",
    };
    for (const tipo of ["arrependimento", "vicio"]) {
      const d = lerDevolucaoDetalhe({ ...base, tipo });
      expect(d).not.toBeNull();
      if (!d) return;
      const texto = instrucaoParaOCliente(d, { endereco: "Rua A, 10" });
      expect(texto).toContain(
        "Guarde o comprovante do frete e peça o valor à loja: ele não volta sozinho pelo app.",
      );
      expect(texto).not.toContain("ele não é devolvido sozinho");
    }
    const troca = lerDevolucaoDetalhe({ ...base, tipo: "troca" });
    expect(troca).not.toBeNull();
    if (!troca) return;
    const textoTroca = instrucaoParaOCliente(troca, { endereco: "Rua A, 10" });
    expect(textoTroca).toContain(
      "Guarde o comprovante do frete e combine com a loja.",
    );
    expect(textoTroca).not.toContain("peça o valor à loja");
  });

  it("envio próprio sem endereço cadastrado manda pedir o endereço à loja, sem inventar", () => {
    const d = lerDevolucaoDetalhe({
      ...DETALHE_CRU,
      status: "aprovada",
      metodo_retorno: "envio_proprio",
    });
    expect(d).not.toBeNull();
    if (!d) return;
    const texto = instrucaoParaOCliente(d, { endereco: "  " });
    expect(texto).not.toContain("Envie para:");
    expect(texto).toContain("Peça o endereço de envio à loja");
  });

  // Achado A2 (revisão de risco de 26/09/2026): a instrução prometia "(botão
  // Etiqueta)" mesmo quando `etiqueta_url` ainda era nulo — e o botão só
  // existe no card do cliente com `etiqueta_url` preenchido
  // (DevolucaoDoPedidoCard.tsx). Sem código nenhum, sem promessa nenhuma.
  it("etiqueta reversa: a instrução só promete o botão Etiqueta quando a DC-e (etiqueta_url) já existe", () => {
    const semCodigo = lerDevolucaoDetalhe({
      ...DETALHE_CRU,
      status: "aprovada",
      metodo_retorno: "etiqueta_reversa",
      codigo_postagem: null,
      etiqueta_url: null,
    });
    expect(semCodigo).not.toBeNull();
    if (semCodigo) {
      const texto = instrucaoParaOCliente(semCodigo, {});
      expect(texto).not.toContain("botão Etiqueta");
      expect(texto.toLowerCase()).toContain("gerando o código");
    }

    const codigoSemDce = lerDevolucaoDetalhe({
      ...DETALHE_CRU,
      status: "aprovada",
      metodo_retorno: "etiqueta_reversa",
      codigo_postagem: "PX123BR",
      etiqueta_url: null,
    });
    expect(codigoSemDce).not.toBeNull();
    if (codigoSemDce) {
      const texto = instrucaoParaOCliente(codigoSemDce, {});
      expect(texto).not.toContain("botão Etiqueta");
      expect(texto.toLowerCase()).toContain("declaração de conteúdo");
    }

    const codigoComDce = lerDevolucaoDetalhe({
      ...DETALHE_CRU,
      status: "aprovada",
      metodo_retorno: "etiqueta_reversa",
      codigo_postagem: "PX123BR",
      etiqueta_url: "https://x/dace.pdf",
    });
    expect(codigoComDce).not.toBeNull();
    if (codigoComDce) {
      const texto = instrucaoParaOCliente(codigoComDce, {});
      expect(texto).toContain("botão Etiqueta");
    }
  });
});

// 20261405400000: com cupom o servidor fecha o valor da linha numa conta só (3 x 50,00 com cupom de 2,00 = 148,00), mas o item guarda o preço de
// UMA unidade arredondado (49,33). O desconto do item "Não veio" é a parte dele no `valor_itens` do servidor, nunca `quantidade x preço` solto.
describe("centavosDosItensQueNaoVieram — a parte do que não veio no valor do servidor", () => {
  const linha = (quantidade: number, valor_unitario: number) => ({
    quantidade,
    valor_unitario,
  });

  it("nada ausente não desconta nada; valor zerado não desconta nada", () => {
    expect(centavosDosItensQueNaoVieram(14800, [linha(3, 49.33)], [])).toBe(0);
    expect(
      centavosDosItensQueNaoVieram(
        0,
        [linha(1, 10), linha(1, 10)],
        [linha(1, 10)],
      ),
    ).toBe(0);
  });

  it("tudo ausente desconta o valor INTEIRO do servidor (148,00), não os 147,99 de quantidade x preço", () => {
    const itens = [linha(3, 49.33)];
    expect(centavosDosItensQueNaoVieram(14800, itens, itens)).toBe(14800);
    // Também com duas linhas: tudo ausente = o valor todo.
    const duas = [linha(1, 49.33), linha(2, 49.33)];
    expect(centavosDosItensQueNaoVieram(14800, duas, duas)).toBe(14800);
  });

  it("sem cupom a parte é exatamente quantidade x preço (o total das linhas é o próprio valor)", () => {
    const meia = linha(3, 10);
    const calca = linha(2, 100);
    expect(centavosDosItensQueNaoVieram(23000, [meia, calca], [meia])).toBe(
      3000,
    );
    expect(centavosDosItensQueNaoVieram(23000, [meia, calca], [calca])).toBe(
      20000,
    );
    // A conta de ponto flutuante que erra no centavo (0,29 x 100 = 28.999...) fecha em centavos inteiros.
    const um = linha(1, 0.29);
    const dois = linha(1, 1.15);
    expect(centavosDosItensQueNaoVieram(144, [um, dois], [um])).toBe(29);
  });

  it("com cupom: a parte do ausente é proporcional e o que veio fecha o centavo (296,00: metade é 148,00, não 148,01)", () => {
    const a = linha(3, 49.33);
    const b = linha(3, 49.33);
    expect(centavosDosItensQueNaoVieram(29600, [a, b], [a])).toBe(14800);
    // 1 de 3 unidades iguais (linhas separadas): 148,00 / 3 arredondado, nunca mais que o valor do servidor.
    const c = linha(1, 49.33);
    const d = linha(2, 49.33);
    expect(centavosDosItensQueNaoVieram(14800, [c, d], [c])).toBe(4933);
    expect(centavosDosItensQueNaoVieram(14800, [c, d], [d])).toBe(9867);
    expect(
      centavosDosItensQueNaoVieram(14800, [c, d], [c]) +
        centavosDosItensQueNaoVieram(14800, [c, d], [d]),
    ).toBe(14800);
  });

  it("desconta 99 centavos quando a metade ausente vale 98,5 centavos", () => {
    const a = linha(1, 1);
    const b = linha(1, 1);
    expect(centavosDosItensQueNaoVieram(197, [a, b], [a])).toBe(99);
  });

  it("bordas: linhas de preço zero não dividem por zero; o desconto nunca passa do valor do servidor", () => {
    const gratis = linha(2, 0);
    const outra = linha(1, 0);
    expect(centavosDosItensQueNaoVieram(5000, [gratis, outra], [gratis])).toBe(
      0,
    );
    // Valor do servidor MENOR que as linhas (a trava de arredondamento cortou): o que não veio nunca passa do valor.
    const a = linha(3, 6.67);
    const b = linha(3, 6.67);
    expect(centavosDosItensQueNaoVieram(2000, [a, b], [a])).toBeLessThanOrEqual(
      2000,
    );
    expect(centavosDosItensQueNaoVieram(99, [a], [a])).toBe(99);
  });
});

describe("avisoDasCategoriasSemTroca — só a troca de política recusa a categoria", () => {
  it("troca: uma categoria, várias, e espaços/vazias fora", () => {
    expect(
      avisoDasCategoriasSemTroca("troca", {
        categorias_sem_troca: ["Brincos"],
      }),
    ).toBe(
      "A loja não troca por tamanho ou gosto produtos da categoria Brincos. Se algum item escolhido for dela, o pedido pode ser recusado.",
    );
    expect(
      avisoDasCategoriasSemTroca("troca", {
        categorias_sem_troca: [" A ", "", "B", "C"],
      }),
    ).toContain("das categorias A, B e C.");
    expect(
      avisoDasCategoriasSemTroca("troca", { categorias_sem_troca: [" ", ""] }),
    ).toBeNull();
  });

  it("desistência, defeito e motivo ainda não escolhido: o banco não confere a categoria", () => {
    const politica = { categorias_sem_troca: ["Brincos"] };
    expect(avisoDasCategoriasSemTroca("arrependimento", politica)).toBeNull();
    expect(avisoDasCategoriasSemTroca("vicio", politica)).toBeNull();
    expect(avisoDasCategoriasSemTroca(null, politica)).toBeNull();
  });
});

describe("notaDoEventoParaLoja — o histórico do painel não diz que o app emitiu vale", () => {
  const concluidaPelaLoja = {
    para_status: "concluida" as const,
    ator: "loja" as const,
  };

  it("concluída pela loja com o texto do banco: diz que a loja cria o vale", () => {
    const texto = notaDoEventoParaLoja({
      ...concluidaPelaLoja,
      nota: "Vale-troca emitido",
    });
    expect(texto).toBe(
      "Resolvida com vale-troca (o vale é criado pela loja, fora do app)",
    );
    expect(texto).not.toContain("emitido");
  });

  it("o mesmo texto em outro status fica como veio", () => {
    expect(
      notaDoEventoParaLoja({
        para_status: "aprovada",
        ator: "loja",
        nota: "Vale-troca emitido",
      }),
    ).toBe("Vale-troca emitido");
  });

  it("o reembolso sai em reais brasileiros", () => {
    // formatCurrency põe espaço inseparável depois do "R$".
    expect(
      notaDoEventoParaLoja({
        ...concluidaPelaLoja,
        nota: "Reembolso de R$ 1,234.50 pelo Mercado Pago",
      })?.replace(/\s/g, " "),
    ).toBe("Reembolso de R$ 1.234,50 pelo Mercado Pago");
  });

  it("a troca e a nota vazia", () => {
    expect(
      notaDoEventoParaLoja({
        ...concluidaPelaLoja,
        nota: "Troca combinada com a loja",
      }),
    ).toBe("Troca combinada com a loja");
    expect(notaDoEventoParaLoja({ ...concluidaPelaLoja, nota: null })).toBe(
      null,
    );
    expect(notaDoEventoParaLoja({ ...concluidaPelaLoja, nota: "" })).toBe(null);
  });
});
