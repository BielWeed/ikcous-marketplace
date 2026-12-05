import {
  FRASE_PEDIDO_PASSA_DO_MAXIMO,
  classificarRecusaDoPedido,
} from "@/lib/recusaDoPedido";
import { describe, expect, it } from "vitest";

const p0001 = (message: string) => ({ code: "P0001", message });

describe("classificarRecusaDoPedido", () => {
  it("os valores mudaram -> reconferir o carrinho", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "Os valores do pedido mudaram. Atualize o carrinho e tente novamente.",
      ),
    );
    expect(r.acao).toBe("reconferir_carrinho");
    expect(r.mensagem).toContain("Os valores do pedido mudaram");
  });

  it("cotacao de frete expirada -> recotar o frete", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "A cotação de frete expirou. Calcule o frete novamente e refaça o pedido.",
      ),
    );
    expect(r.acao).toBe("recotar_frete");
  });

  it("estoque insuficiente com numero -> ajustar, e diz quanto ha", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "Estoque insuficiente para o produto Camiseta Azul (Disponível: 2, Solicitado: 5)",
      ),
    );
    expect(r.acao).toBe("ajustar_estoque");
    expect(r.produto).toBe("Camiseta Azul");
    expect(r.disponivel).toBe(2);
  });

  it("estoque insuficiente SEM numero (corrida no debito) -> ajustar, sem quantidade", () => {
    const r = classificarRecusaDoPedido(
      p0001("Estoque insuficiente para o produto Caneca"),
    );
    expect(r.acao).toBe("ajustar_estoque");
    expect(r.produto).toBe("Caneca");
    expect(r.disponivel).toBeUndefined();
  });

  it("produto indisponivel -> remover do carrinho, nomeando o produto", () => {
    const r = classificarRecusaDoPedido(
      p0001("Produto Caneca Branca não disponível."),
    );
    expect(r.acao).toBe("remover_item");
    expect(r.produto).toBe("Caneca Branca");
  });

  it("variacao nao escolhida -> escolher variacao", () => {
    const r = classificarRecusaDoPedido(
      p0001("Escolha uma variação para o produto Tênis."),
    );
    expect(r.acao).toBe("escolher_variacao");
    expect(r.produto).toBe("Tênis");
  });

  it("cupom invalido -> remover o cupom", () => {
    const r = classificarRecusaDoPedido(
      p0001("Cupom BEMVINDO10 inválido ou expirado."),
    );
    expect(r.acao).toBe("remover_cupom");
  });

  // Item 16 do laudo de 29/08: a recusa final do pedido diz o MOTIVO real
  // (migration 20261025000000, nas funções v23 e v24). Cada frase nova tem
  // de continuar oferecendo a mesma ação: remover o cupom.
  it("cupom inexistente -> remover o cupom, preservando a frase do banco", () => {
    const r = classificarRecusaDoPedido(
      p0001("O cupom BEMVINDO10 não existe. Confira o código."),
    );
    expect(r.acao).toBe("remover_cupom");
    expect(r.mensagem).toBe("O cupom BEMVINDO10 não existe. Confira o código.");
  });

  it("cupom desativado pela loja -> remover o cupom", () => {
    const r = classificarRecusaDoPedido(
      p0001("O cupom INVERNO está desativado pela loja."),
    );
    expect(r.acao).toBe("remover_cupom");
  });

  // Issue #645 (08/10/2026): a loja desligou a chave de cupons entre a tela e
  // o clique. Frase SEM código de cupom; o pedido não nasceu — a saída é
  // tirar o cupom aqui mesmo, nunca "Ver meus pedidos" (conferir_antes).
  it("cupons desligados pela loja -> remover o cupom, preservando a frase do banco", () => {
    const r = classificarRecusaDoPedido(
      p0001("Os cupons estão desativados nesta loja."),
    );
    expect(r.acao).toBe("remover_cupom");
    expect(r.mensagem).toBe("Os cupons estão desativados nesta loja.");
  });

  it("cupom expirado com data -> remover o cupom", () => {
    const r = classificarRecusaDoPedido(
      p0001("O cupom INVERNO expirou em 01/08/2026 23:59."),
    );
    expect(r.acao).toBe("remover_cupom");
  });

  // O banco formata `valid_until` na sessão em UTC: o cupom que "vale até
  // 25/11" (fim do dia em Brasília) chega como "expirou em 26/11/2026 02:59",
  // dia errado e hora que ainda nem chegou. A cliente não pode ler essa data.
  it("cupom expirado NAO repassa a data em UTC do banco, e diz que venceu", () => {
    const r = classificarRecusaDoPedido(
      p0001("O cupom NATAL expirou em 26/11/2026 02:59."),
    );
    expect(r.acao).toBe("remover_cupom");
    expect(r.mensagem).not.toContain("26/11/2026");
    expect(r.mensagem).not.toContain("02:59");
    expect(r.mensagem).toBe("O cupom NATAL venceu.");
  });

  it("cupom com limite de usos atingido -> remover o cupom", () => {
    const r = classificarRecusaDoPedido(
      p0001("O cupom PRIMEIRA já atingiu o limite de usos."),
    );
    expect(r.acao).toBe("remover_cupom");
  });

  it("cupom com compra mínima não atingida -> remover o cupom, e a frase diz o valor", () => {
    const r = classificarRecusaDoPedido(
      p0001("O cupom LOJA10 exige uma compra mínima de R$ 150,00."),
    );
    expect(r.acao).toBe("remover_cupom");
    expect(r.mensagem).toContain("R$ 150,00");
  });

  it("nome de cupom com quebra de linha NAO perde a acao", () => {
    const r = classificarRecusaDoPedido(
      p0001("O cupom BEM\nVINDO não existe. Confira o código."),
    );
    expect(r.acao).toBe("remover_cupom");
  });

  it("entrega local fora da faixa -> trocar a entrega", () => {
    const r = classificarRecusaDoPedido(
      p0001("Entrega local não disponível para o CEP informado."),
    );
    expect(r.acao).toBe("trocar_entrega");
  });

  // 🔴 REVISÃO A8 (frete v2, 03/09): as três recusas NOVAS do portão de
  // entrega da RPC emendada (20261081000000). Antes viravam `conferir_antes`
  // com texto cru — sem botão de saída no último clique. O verbo do banco
  // manda: "escolha uma entrega" -> trocar_entrega; "calcule o frete" ->
  // recotar_frete.
  it("pedido sem opção de entrega -> trocar a entrega (o banco diz 'escolha uma opção')", () => {
    const r = classificarRecusaDoPedido(
      p0001("Escolha uma opção de entrega antes de finalizar o pedido."),
    );
    expect(r.acao).toBe("trocar_entrega");
    expect(r.mensagem).toBe(
      "Escolha uma opção de entrega antes de finalizar o pedido.",
    );
  });

  it("id de taxa fixa (payload velho) -> trocar a entrega (o banco diz 'escolha uma entrega válida')", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "Opção de entrega inválida. Volte ao carrinho e escolha uma entrega válida.",
      ),
    );
    expect(r.acao).toBe("trocar_entrega");
  });

  it("id não reconhecido -> recotar o frete (o banco diz 'calcule o frete')", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "Opção de entrega não reconhecida. Volte ao carrinho, calcule o frete e finalize de novo.",
      ),
    );
    expect(r.acao).toBe("recotar_frete");
  });

  it("endereco invalido -> trocar endereco", () => {
    const r = classificarRecusaDoPedido(
      p0001("Endereço inválido ou não pertence ao usuário."),
    );
    expect(r.acao).toBe("trocar_endereco");
  });

  it("quantidade invalida -> reconferir o carrinho", () => {
    const r = classificarRecusaDoPedido(
      p0001("Quantidade inválida para um dos itens."),
    );
    expect(r.acao).toBe("reconferir_carrinho");
  });

  // As duas saidas que NAO sao recusa de regra. `mensagemAmigavelErroPedido` ja
  // distingue as duas, e perder a distincao aqui faria a tela oferecer "tente de
  // novo" para um pedido que PODE ter sido criado -- que e' como se duplica pedido.
  it("erro de SQLSTATE generico -> tentar de novo", () => {
    const r = classificarRecusaDoPedido({
      code: "40P01",
      message: "deadlock detected",
    });
    expect(r.acao).toBe("tentar_de_novo");
  });

  // Pedido grande demais (R$ 99.999.999,99 e mais): o banco guarda o total em
  // numeric(10,2) e o INSERT estoura com 22003. O total é o mesmo a cada
  // tentativa, então "tente de novo" nunca funcionaria — e a pessoa precisa
  // saber que o problema é o valor, não a internet.
  it("22003 (valor grande demais para o pedido) -> reconferir o carrinho, dizendo que passou do maximo, NUNCA tentar de novo", () => {
    const r = classificarRecusaDoPedido({
      code: "22003",
      message: "numeric field overflow",
    });
    expect(r.acao).toBe("reconferir_carrinho");
    expect(r.mensagem).toBe(FRASE_PEDIDO_PASSA_DO_MAXIMO);
    expect(r.mensagem).toContain("passa do máximo");
    expect(r.mensagem).not.toContain("Tente novamente");
  });

  it("22003 sem message tambem e o limite do valor (o codigo basta)", () => {
    expect(classificarRecusaDoPedido({ code: "22003" }).acao).toBe(
      "reconferir_carrinho",
    );
  });

  it("vizinhos de 22003 NAO viram 'passou do maximo': 22012 (divisao por zero) e 22P02 continuam 'tentar de novo'; 22003 minusculo nao e SQLSTATE e cai em conferir antes", () => {
    expect(classificarRecusaDoPedido({ code: "22012" }).acao).toBe(
      "tentar_de_novo",
    );
    expect(classificarRecusaDoPedido({ code: "22P02" }).acao).toBe(
      "tentar_de_novo",
    );
    expect(classificarRecusaDoPedido({ code: "22003x" }).acao).toBe(
      "conferir_antes",
    );
  });

  it("P0001 com a frase do banco continua mandando no texto, mesmo que a frase cite 22003", () => {
    const r = classificarRecusaDoPedido(
      p0001("Os valores do pedido mudaram. Erro 22003."),
    );
    expect(r.acao).toBe("reconferir_carrinho");
    expect(r.mensagem).toBe("Os valores do pedido mudaram. Erro 22003.");
  });

  it("erro SEM code (rede/gateway) -> conferir antes, NUNCA tentar de novo", () => {
    const r = classificarRecusaDoPedido({ message: "Failed to fetch" });
    expect(r.acao).toBe("conferir_antes");
  });

  it("P0001 com texto desconhecido -> conferir antes, e preserva o texto do banco", () => {
    const r = classificarRecusaDoPedido(
      p0001("Uma recusa que ainda nao existe."),
    );
    expect(r.acao).toBe("conferir_antes");
    expect(r.mensagem).toBe("Uma recusa que ainda nao existe.");
  });

  // 🔴 Achados da revisao de contexto limpo, 28/08/2026. Os tres primeiros sao o
  // achado que BLOQUEOU a primeira versao: sem eles, o painel dizia "confira se o
  // pedido apareceu" enquanto o toast, do lado, dizia "tente novamente" -- duas
  // instrucoes opostas para a MESMA falha, na MESMA tela.
  it.each(["PGRST301", "PGRST303", "SESSAO_DO_PEDIDO_AUSENTE"])(
    "%s pede novo login e informa que nenhum pedido foi criado",
    (code) => {
      expect(classificarRecusaDoPedido({ code })).toEqual({
        acao: "entrar_na_conta",
        mensagem:
          "Sua sessão venceu. Entre de novo e finalize; nenhum pedido foi criado.",
      });
    },
  );

  it.each(["PGRST202", "PGRST302"])(
    "%s prova que a chamada nem chegou ao banco -> tentar de novo, igual ao toast",
    (code) => {
      const r = classificarRecusaDoPedido({ code, message: "qualquer" });
      expect(r.acao).toBe("tentar_de_novo");
    },
  );

  it("nome de produto com quebra de linha NAO perde a acao", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "Estoque insuficiente para o produto Caneca\nAzul (Disponível: 2, Solicitado: 5)",
      ),
    );
    expect(r.acao).toBe("ajustar_estoque");
    expect(r.produto).toBe("Caneca\nAzul");
    expect(r.disponivel).toBe(2);
  });

  it("nome de produto vazio NAO perde a acao", () => {
    const r = classificarRecusaDoPedido(
      p0001("Estoque insuficiente para o produto "),
    );
    expect(r.acao).toBe("ajustar_estoque");
    expect(r.produto).toBe("");
  });

  // 🔴 ITEM 3c (12/09/2026): seis recusas do portão de entrega
  // (20261038000000/20261039000000 em diante) caíam em `conferir_antes`,
  // que devolve "Ver meus pedidos" — mas em nenhum dos seis casos existe
  // pedido para ver.
  it("loja sem CEP de origem (convidado) -> entrar na conta", () => {
    const r = classificarRecusaDoPedido(
      p0001("A loja ainda está configurando a entrega. Fale com a loja."),
    );
    expect(r.acao).toBe("entrar_na_conta");
  });

  it("convidado fora da cidade da loja -> entrar na conta", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "Compra sem conta é só com entrega na cidade da loja. Entre na sua conta para receber em outro endereço.",
      ),
    );
    expect(r.acao).toBe("entrar_na_conta");
  });

  // O FREIO DO PEDIDO DE VISITANTE NA ENTREGA (27/10/2026 — migration
  // 20261394000000): o pedido provadamente não nasceu (a RPC recusa antes de
  // reservar) e a saída é entrar na conta. Sem a regra, as duas frases caíam
  // em `conferir_antes` ("Ver meus pedidos") sobre um pedido que não existe.
  it("visitante com mais de 10 unidades -> entrar na conta, com a frase do banco", () => {
    const frase =
      "Sem entrar na conta, o pedido aceita até 10 unidades. Entre na conta para comprar mais.";
    const r = classificarRecusaDoPedido(p0001(frase));
    expect(r.acao).toBe("entrar_na_conta");
    expect(r.mensagem).toBe(frase);
  });

  it("loja com muitos pedidos de visitante esperando -> entrar na conta, com a frase do banco", () => {
    const frase =
      "Estamos com muitos pedidos aguardando agora. Entre na conta para finalizar o seu.";
    const r = classificarRecusaDoPedido(p0001(frase));
    expect(r.acao).toBe("entrar_na_conta");
    expect(r.mensagem).toBe(frase);
  });

  it("as duas frases do freio so valem inteiras: um texto parecido NAO vira entrar na conta", () => {
    // Borda: o padrao e' ancorado. Uma frase que so COMECA igual (outra redacao, outro limite) cai em conferir_antes,
    // o destino seguro de texto desconhecido, e nao ganha um botao que nao corresponde ao que o banco disse.
    for (const frase of [
      "Sem entrar na conta, o pedido aceita até 10 unidades.",
      "Sem entrar na conta, o pedido aceita até 20 unidades. Entre na conta para comprar mais.",
      "Estamos com muitos pedidos aguardando agora.",
      "Estamos com muitos pedidos aguardando agora. Entre na conta para finalizar o seu pedido.",
    ])
      expect(classificarRecusaDoPedido(p0001(frase)).acao).toBe(
        "conferir_antes",
      );
  });

  // A V23 RECUSA O PAGAMENTO PELO APP (27/10/2026 — migration 20261394200000): a porta do "pagar na
  // entrega" recusa p_payment_method 'online' para todo mundo, ANTES de reservar qualquer coisa. No app
  // isso nunca aparece (o checkout manda 'online' so para a v24); e' rede de seguranca. O pedido
  // provadamente nao nasceu e o que a pessoa precisa e' escolher OUTRA forma de pagamento (nunca "tentar
  // de novo" o mesmo envio, e nunca "ver meus pedidos" sobre um pedido que nao existe).
  it("a v23 recusou o pagamento pelo app -> escolher outra forma de pagamento, com a frase do banco", () => {
    const frase =
      "O pagamento pelo app é feito em outra etapa. Para este pedido, escolha pagar na retirada ou na entrega.";
    const r = classificarRecusaDoPedido(p0001(frase));
    expect(r.acao).toBe("trocar_pagamento");
    expect(r.mensagem).toBe(frase);
  });

  it("a frase da v23 so vale inteira: um texto parecido NAO vira escolher outra forma de pagamento", () => {
    // Borda: o padrao e' ancorado. Uma frase que so COMECA igual (outra redacao) cai em conferir_antes, o
    // destino seguro de texto desconhecido, e nao ganha um botao que nao corresponde ao que o banco disse.
    for (const frase of [
      "O pagamento pelo app é feito em outra etapa.",
      "O pagamento pelo app é feito em outra etapa. Para este pedido, escolha pagar na retirada ou na entrega ou fale com a loja.",
      "Pagamento pelo app é feito em outra etapa. Para este pedido, escolha pagar na retirada ou na entrega.",
    ])
      expect(classificarRecusaDoPedido(p0001(frase)).acao).toBe(
        "conferir_antes",
      );
  });

  it("cobertura local recusa o CEP entregue -> trocar o endereço", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "Esta loja só faz entrega na cidade dela. Confira o CEP de entrega.",
      ),
    );
    expect(r.acao).toBe("trocar_endereco");
  });

  it("nenhum CEP de entrega informado -> trocar o endereço", () => {
    const r = classificarRecusaDoPedido(p0001("Informe o CEP de entrega."));
    expect(r.acao).toBe("trocar_endereco");
  });

  it("chave de idempotência sem dono legítimo -> reconferir o carrinho, não tentar de novo", () => {
    // A mesma chave (gerada do CONTEÚDO do carrinho) volta idêntica se nada
    // mudar — "tentar de novo" sem trocar nada bateria na mesma recusa.
    const r = classificarRecusaDoPedido(
      p0001(
        "Não foi possível criar o pedido. Atualize a página e tente de novo.",
      ),
    );
    expect(r.acao).toBe("reconferir_carrinho");
  });

  it("frete cotado para outro CEP -> recotar o frete", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "O frete foi cotado para outro CEP. Volte ao carrinho, calcule o frete para o CEP de entrega e finalize de novo.",
      ),
    );
    expect(r.acao).toBe("recotar_frete");
  });

  // REGRA FRETE × PAGAMENTO (dono, 21/09/2026 — migration 20261168000000):
  // a MESMA frase sai da v23 (transportadora recusada sempre) e da v24
  // (pix/card/cash com transportadora). Frase da revisão da supervisão —
  // manda pagar o PIX no app, nunca "escolher entrega local" (impossível
  // para quem recebe em outra cidade). Sem regra, caía em conferir_antes
  // ("Ver meus pedidos") sem pedido nenhum ter nascido.
  it("transportadora exige pagamento antecipado -> trocar a entrega", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "Envio por transportadora exige pagamento antecipado. Pague com PIX no app para finalizar este envio.",
      ),
    );
    expect(r.acao).toBe("trocar_entrega");
    expect(r.mensagem).toContain("transportadora exige pagamento antecipado");
  });

  // FORMAS DE PAGAMENTO POR LOJA (25/09/2026 — migration 20261174000000): a
  // loja desligou pix/card/cash na entrega ou o PIX pelo app ENTRE a tela
  // filtrar e o clique chegar ao banco. CORRIGIDO DUAS VEZES: a revisão Opus
  // do commit 085282c3 (anotação 1) trocou `trocar_entrega` (manda para o
  // CARRINHO, botão que nem fala de pagamento) por `tentar_de_novo` — e o
  // RE-review do commit 3c90059d bloqueou ESSA troca, porque o cabeçalho
  // deste arquivo proíbe TEXTO DO BANCO (P0001 com `message`) virar
  // `tentar_de_novo`, sem exceção nova sem passar pelas DUAS já escritas e
  // pelo portão `recusa-e-toast-nao-divergem.test.ts`. A ação correta é a
  // terceira: `trocar_pagamento`, um destino PRÓPRIO que também fecha o
  // painel e mantém a pessoa no checkout (mesmo `so_fechar` de
  // `tentar_de_novo`), mas sem fingir para o resto do código que o banco não
  // escreveu um texto — o rótulo do botão diz "Escolher outra forma de
  // pagamento", não "Tentar de novo".
  it("forma de pagamento desligada pela loja -> trocar de forma de pagamento (o checkout já recarregou a config sozinho)", () => {
    const r = classificarRecusaDoPedido(
      p0001(
        "Esta forma de pagamento não está disponível nesta loja. Escolha outra.",
      ),
    );
    expect(r.acao).toBe("trocar_pagamento");
    expect(r.mensagem).toBe(
      "Esta forma de pagamento não está disponível nesta loja. Escolha outra.",
    );
  });

  // O LIMITE DE PEDIDOS PELO APP SEM PAGAR (migration 20261704000000): a conta
  // com 3 pedidos pelo app que terminaram sem pagamento nas últimas 24 h tem o
  // próximo recusado. Nenhum pedido nasceu; a mensagem INTEIRA (com a hora de
  // liberação) chega à cliente e a saída é pagar de outro jeito.
  it("4º pedido pelo app sem pagar em 24 h -> trocar de forma de pagamento, com a frase inteira e a hora de liberação", () => {
    const frase =
      "Você já fez 3 pedidos pelo app nas últimas 24 horas que não chegaram a ser pagos, e cada um deixa as peças reservadas enquanto espera. Um novo pedido pelo app fica liberado em 03/12/2026 às 14:05. Se precisar antes, fale com a loja.";
    const r = classificarRecusaDoPedido(p0001(frase));
    expect(r.acao).toBe("trocar_pagamento");
    expect(r.mensagem).toBe(frase);
    expect(r.produto).toBeUndefined();
  });

  it("a frase do limite só casa pelo começo: outra frase parecida cai no caso genérico conferir_antes", () => {
    const r = classificarRecusaDoPedido(
      p0001("Você já fez pedidos demais. Tente depois."),
    );
    expect(r.acao).toBe("conferir_antes");
  });

  // A COMPRA QUE DÁ R$ 0,00 NÃO SE PAGA PELO APP (migration 20261236000000): a
  // v24 recusa o pedido de total zero pelo app ANTES de reservar estoque e
  // gastar a vaga do cupom. O pedido provadamente não nasceu e a saída é
  // OUTRA forma de pagamento (a retirada/entrega aceita total zero), nunca
  // "tentar de novo" o mesmo pagamento pelo app.
  it("compra de R$ 0,00 pelo app -> trocar de forma de pagamento, com a frase do banco intacta", () => {
    const frase =
      "Este pedido não tem valor a pagar pelo app. Escolha pagar na retirada ou na entrega, ou fale com a loja.";
    const r = classificarRecusaDoPedido(p0001(frase));
    expect(r.acao).toBe("trocar_pagamento");
    expect(r.mensagem).toBe(frase);
    expect(r.produto).toBeUndefined();
  });

  it("a frase do total zero só casa inteira: variação dela cai no caso genérico conferir_antes", () => {
    const r = classificarRecusaDoPedido(
      p0001("Este pedido não tem valor a pagar pelo app."),
    );
    expect(r.acao).toBe("conferir_antes");
  });

  it("o nome guloso continua resolvendo parenteses dentro do nome", () => {
    // Provado pela revisao: o `.+` guloso ja acertava isto, e trocar para
    // `[\s\S]*` nao pode ter quebrado. Nome do produto contendo o proprio
    // formato da mensagem.
    const r = classificarRecusaDoPedido(
      p0001(
        "Estoque insuficiente para o produto Kit (Disponível: 9, Solicitado: 1) (Disponível: 2, Solicitado: 5)",
      ),
    );
    expect(r.produto).toBe("Kit (Disponível: 9, Solicitado: 1)");
    expect(r.disponivel).toBe(2);
  });
  // A PAUSA DE VENDAS (26/11/2026 — migration 20261600000000, gatilho
  // `a_loja_aceita_pedido_novo` em marketplace_orders): a loja em manutenção ou
  // com as vendas pausadas recusa o INSERT ANTES de o pedido nascer. Sem regra,
  // as duas frases caíam em `conferir_antes` ("Ver meus pedidos" + Finalizar
  // travado) sobre um pedido que provadamente não existe.
  it.each([
    "A loja está em manutenção. Tente de novo mais tarde.",
    "Esta loja não está aceitando pedidos agora.",
  ])(
    "loja sem aceitar pedido (%s) -> aguardar a loja, frase intacta",
    (frase) => {
      const r = classificarRecusaDoPedido(p0001(frase));
      expect(r.acao).toBe("aguardar_a_loja");
      expect(r.mensagem).toBe(frase);
      expect(r.resultado).toBeUndefined();
      expect(r.produto).toBeUndefined();
    },
  );

  it("a frase da pausa só casa inteira: variação dela cai no caso genérico conferir_antes", () => {
    const r = classificarRecusaDoPedido(
      p0001("Esta loja não está aceitando pedidos agora"),
    );
    expect(r.acao).toBe("conferir_antes");
  });
});
