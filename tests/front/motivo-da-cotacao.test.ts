// O motivo que a edge grava em `shipping_calculation_logs.error_message` nem
// sempre é frase da loja: no ramo de falha de API é o corpo BRUTO que a
// transportadora devolveu ("Melhor Envio API retornou 422: {...}"). A
// lojista não lê JSON nem HTML — o histórico mostra uma frase, e o texto
// traduzido inteiro fica no `title` (aqui é só a tradução, pura).
import {
  motivoDaCotacao,
  nomeDoProvedorNoHistorico,
} from "@/lib/motivo-da-cotacao";
import { describe, expect, it } from "vitest";

const FRASE =
  "A transportadora não respondeu direito (erro 422). Tente de novo mais tarde.";
const CHAVE_RECUSADA =
  "A transportadora recusou a chave de acesso. Confira a chave em Transportadoras e toque em Testar.";
const CEP_RECUSADO = "A transportadora não aceitou o CEP do cliente.";

describe("motivoDaCotacao", () => {
  it.each([
    [
      "Falha ao gravar a cotação: canceling statement due to statement timeout",
      "A cotação foi calculada, mas o banco demorou demais para guardá-la.",
    ],
    [
      "configuracao_mudou_durante_cotacao: a configuração do frete mudou duas vezes durante a cotação; nada foi gravado.",
      "A configuração do frete mudou durante a cotação; nada foi guardado. Tente de novo.",
    ],
  ])("traduz a falha ao salvar: %s", (motivo, frase) => {
    expect(motivoDaCotacao(motivo)).toBe(frase);
  });
  it.each([
    "there is no unique or exclusion constraint matching the ON CONFLICT specification",
    "ON CONFLICT DO UPDATE command cannot affect row a second time",
    "duplicate key value violates unique constraint",
    "new row violates check constraint",
    'relation "shipping_quotes_cache" does not exist',
    'column "cart_hash" does not exist',
    "function salvar_cotacao() does not exist",
  ])("traduz a falha do banco ao guardar a cotação: %s", (detalhe) => {
    expect(motivoDaCotacao(`Falha ao gravar a cotação: ${detalhe}`)).toBe(
      "A cotação foi calculada, mas não pôde ser salva. Algumas opções de frete podem não ter aparecido para a cliente.",
    );
  });

  it("frase em português que a edge escreveu passa igual", () => {
    const credencial =
      'Sem credencial cadastrada para o provedor "melhor_envio". Conecte a transportadora para cotar entregas fora da cidade.';
    expect(motivoDaCotacao(credencial)).toBe(credencial);
  });

  it("preserva a orientação completa sobre loja sem transportadora conectada", () => {
    const motivo =
      "Loja sem transportadora conectada para entregas fora da cidade (o frete de taxa fixa foi descontinuado). Conecte Melhor Envio, Frenet ou SuperFrete para cotar o frete nacional.";
    expect(motivoDaCotacao(motivo)).toBe(motivo);
  });

  it("explica que nenhuma opção de envio ficou disponível", () => {
    expect(motivoDaCotacao("Nenhum método de envio retornado.")).toBe(
      "Nenhuma opção de envio ficou disponível para esta cotação.",
    );
  });

  it("401 e 403 = chave recusada: a lojista troca a chave, não espera", () => {
    for (const status of ["401", "403"]) {
      expect(
        motivoDaCotacao(`Melhor Envio API retornou ${status}: {"message":"x"}`),
      ).toBe(CHAVE_RECUSADA);
    }
  });

  it("422 com cep_destino no corpo = o CEP do cliente não foi aceito", () => {
    expect(
      motivoDaCotacao(
        'Melhor Envio API retornou 422: {"errors":{"postal_code":["O campo cep_destino está invalido"]}}',
      ),
    ).toBe(CEP_RECUSADO);
  });

  it("422 SEM cep_destino é a frase genérica, com o número", () => {
    expect(
      motivoDaCotacao(
        'Melhor Envio API retornou 422: {"errors":{"weight":["inválido"]}}',
      ),
    ).toBe(FRASE);
  });

  it("outro status (500) é a frase genérica com o número; o texto solto do corpo não vaza", () => {
    expect(
      motivoDaCotacao("Frenet API retornou 500: Internal Server Error"),
    ).toBe(
      "A transportadora não respondeu direito (erro 500). Tente de novo mais tarde.",
    );
  });

  it("JSON cru ou HTML cru, sem número, viram a frase sem número", () => {
    const semNumero =
      "A transportadora não respondeu direito. Tente de novo mais tarde.";
    expect(motivoDaCotacao('{"message":"Server Error"}')).toBe(semNumero);
    expect(motivoDaCotacao('[{"erro":1}]')).toBe(semNumero);
    expect(
      motivoDaCotacao("<!DOCTYPE html><html><body>502</body></html>"),
    ).toBe(semNumero);
    expect(motivoDaCotacao("  <html>Bad Gateway</html>")).toBe(semNumero);
  });

  it("falha de vários provedores (separador ' | '): cada parte é traduzida, o id vira o nome", () => {
    const nomeDe = (id: string) =>
      id === "melhor_envio"
        ? "Melhor Envio"
        : id === "frenet"
          ? "Frenet"
          : null;
    expect(
      motivoDaCotacao(
        'melhor_envio: Melhor Envio API retornou 502: <html>x</html> | frenet: Sem credencial cadastrada para o provedor "frenet".',
        nomeDe,
      ),
    ).toBe(
      'Melhor Envio: A transportadora não respondeu direito (erro 502). Tente de novo mais tarde. | Frenet: Sem credencial cadastrada para o provedor "frenet".',
    );
  });

  it("se o corpo já começa com o nome da transportadora, o prefixo não repete", () => {
    const nomeDe = (id: string) =>
      id === "melhor_envio" ? "Melhor Envio" : null;
    expect(
      motivoDaCotacao(
        "melhor_envio: Melhor Envio: resposta inesperada.",
        nomeDe,
      ),
    ).toBe("Melhor Envio: resposta inesperada.");
  });

  // Frases reais da edge (provedores.ts `chamarComTempo` e `lerJson`): o texto
  // depois de "tempo esgotado: " / "falha de rede: " é a mensagem do runtime
  // ("The signal has been aborted", "error sending request…") — inglês técnico
  // que a lojista não lê.
  const DEMOROU =
    "A transportadora demorou demais para responder. Tente de novo mais tarde.";
  const SEM_CONEXAO =
    "Não deu para falar com a transportadora (sem conexão). Tente de novo mais tarde.";
  const SEM_NUMERO =
    "A transportadora não respondeu direito. Tente de novo mais tarde.";

  it("'tempo esgotado: …' vira a frase de demora e o texto técnico não vaza", () => {
    expect(motivoDaCotacao("tempo esgotado: The signal has been aborted")).toBe(
      DEMOROU,
    );
  });

  it("'falha de rede: …' vira a frase de conexão e o texto técnico não vaza", () => {
    expect(
      motivoDaCotacao(
        "falha de rede: error sending request for url (https://x.test/)",
      ),
    ).toBe(SEM_CONEXAO);
  });

  it("'resposta não é JSON válido' vira a frase sem número, com ou sem o nome na frente", () => {
    expect(motivoDaCotacao("Melhor Envio: resposta não é JSON válido.")).toBe(
      SEM_NUMERO,
    );
  });

  it("com vários provedores, o id vira o nome e cada parte é traduzida", () => {
    const nomeDe = (id: string) =>
      id === "superfrete"
        ? "SuperFrete"
        : id === "frenet"
          ? "Frenet"
          : id === "melhor_envio"
            ? "Melhor Envio"
            : null;
    expect(
      motivoDaCotacao(
        "superfrete: tempo esgotado: The signal has been aborted | frenet: falha de rede: dns error | melhor_envio: Melhor Envio: resposta não é JSON válido.",
        nomeDe,
      ),
    ).toBe(
      `SuperFrete: ${DEMOROU} | Frenet: ${SEM_CONEXAO} | Melhor Envio: ${SEM_NUMERO}`,
    );
  });

  it("a frase em português da edge sobre o corpo ilegível passa igual", () => {
    const lido =
      "o corpo da resposta não pôde ser lido (tempo esgotado ou conexão caiu).";
    expect(motivoDaCotacao(lido)).toBe(lido);
  });

  it.each([
    [
      'SuperFrete API retornou 429: {"message":"falhou"}',
      "A transportadora recebeu consultas demais. Tente de novo mais tarde.",
    ],
    [
      "Token do Melhor Envio ausente",
      "Falta a chave de acesso. Salve a chave em Ajustes → Entrega e frete → Fora da sua região → Transportadoras.",
    ],
    [
      "Token da SuperFrete ausente",
      "Falta a chave de acesso. Salve a chave em Ajustes → Entrega e frete → Fora da sua região → Transportadoras.",
    ],
    [
      "Token da Frenet ausente",
      "Falta a chave de acesso. Salve a chave em Ajustes → Entrega e frete → Fora da sua região → Transportadoras.",
    ],
  ])("explica o motivo conhecido: %s", (motivo, frase) => {
    expect(motivoDaCotacao(motivo)).toBe(frase);
  });

  it("explica a falha desconhecida e conserva um trecho do original para o suporte", () => {
    const original = "Unexpected response";
    const frase = "Não foi possível concluir a cotação.";
    expect(motivoDaCotacao(original)).toBe(`${frase} (${original})`);
    expect(motivoDaCotacao("x".repeat(500))).toBe(
      `${frase} (${"x".repeat(160)}…)`,
    );
  });

  it("distingue falha desconhecida ao salvar de falha ao calcular", () => {
    expect(
      motivoDaCotacao("Falha ao gravar a cotação: Unexpected response"),
    ).toBe("A cotação foi calculada, mas não pôde ser salva.");
  });

  it.each(['{"message":"Bad Gateway"}', "<html>Bad Gateway</html>"])(
    "não mostra o corpo bruto no histórico quando falha ao salvar: %s",
    (corpo) => {
      expect(motivoDaCotacao(`Falha ao gravar a cotação: ${corpo}`)).toBe(
        "A cotação foi calculada, mas não pôde ser salva.",
      );
    },
  );

  it("vazio ou nulo devolve vazio (linha com campo nulo não derruba a seção)", () => {
    expect(motivoDaCotacao("")).toBe("");
    expect(motivoDaCotacao(null)).toBe("");
    expect(motivoDaCotacao(undefined)).toBe("");
  });
});

describe("nomeDoProvedorNoHistorico", () => {
  const nomeDe = (id: string) =>
    id === "melhor_envio"
      ? "Melhor Envio"
      : id === "superfrete"
        ? "SuperFrete"
        : id === "frenet"
          ? "Frenet"
          : null;

  it("traduz o id para o nome da transportadora", () => {
    expect(nomeDoProvedorNoHistorico("melhor_envio", nomeDe)).toBe(
      "Melhor Envio",
    );
    expect(nomeDoProvedorNoHistorico("superfrete", nomeDe)).toBe("SuperFrete");
  });

  it("vários ligados (lista com vírgula) e o selo '(Cache)' da edge", () => {
    expect(nomeDoProvedorNoHistorico("melhor_envio, frenet", nomeDe)).toBe(
      "Melhor Envio, Frenet",
    );
    expect(nomeDoProvedorNoHistorico("frenet (Cache)", nomeDe)).toBe(
      "Frenet (resposta guardada)",
    );
  });

  it("id desconhecido não vira nome inventado: só troca '_' por espaço", () => {
    expect(nomeDoProvedorNoHistorico("flat_fee", nomeDe)).toBe("flat fee");
  });

  it("nulo vira vazio", () => {
    expect(nomeDoProvedorNoHistorico(null, nomeDe)).toBe("");
  });
});
