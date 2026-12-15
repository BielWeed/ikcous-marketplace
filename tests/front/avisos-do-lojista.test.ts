import { describe, expect, it } from "vitest";

import {
  type EntradaDeAvisos,
  LIMIAR_PADRAO_DE_ESTOQUE,
  montarAvisos,
  precisaDeReposicao,
} from "@/utils/avisos-do-lojista";

const VAZIO: EntradaDeAvisos = {
  pedidos: [],
  perguntasPendentes: 0,
  avaliacoes: [],
  produtos: [],
};

describe("precisaDeReposicao — a guarda e' de LIMIAR, nao binaria", () => {
  it("usa o estoque_minimo do proprio produto quando ele existe", () => {
    expect(precisaDeReposicao(2, 2)).toBe(true);
    expect(precisaDeReposicao(1, 2)).toBe(true);
    expect(precisaDeReposicao(3, 2)).toBe(false);
  });

  it("cai no padrao do projeto (5) quando estoque_minimo e' nulo", () => {
    expect(LIMIAR_PADRAO_DE_ESTOQUE).toBe(5);
    expect(precisaDeReposicao(5, null)).toBe(true);
    expect(precisaDeReposicao(6, null)).toBe(false);
  });

  it("estoque zerado tambem precisa de reposicao", () => {
    expect(precisaDeReposicao(0, null)).toBe(true);
  });

  it("um estoque_minimo de zero nao vira o padrao 5", () => {
    // `?? 5` e' obrigatorio aqui; `|| 5` transformaria 0 em 5 e acusaria
    // reposicao em produto que o lojista marcou como "nunca avisar".
    expect(precisaDeReposicao(3, 0)).toBe(false);
    expect(precisaDeReposicao(0, 0)).toBe(true);
  });
});

describe("montarAvisos", () => {
  it("sem nada pendente devolve lista vazia", () => {
    expect(montarAvisos(VAZIO)).toEqual([]);
  });

  it("um pedido pendente vira aviso que abre AQUELE pedido", () => {
    const avisos = montarAvisos({
      ...VAZIO,
      pedidos: [
        {
          id: "ped-1",
          customer_name: "Maria Silva",
          total: 22.9,
          created_at: "2026-08-24T10:00:00.000Z",
        },
      ],
    });

    expect(avisos).toHaveLength(1);
    expect(avisos[0].tipo).toBe("pedido");
    expect(avisos[0].destino).toEqual({ view: "admin-orders", id: "ped-1" });
    expect(avisos[0].contaNoCracha).toBe(true);
    expect(avisos[0].titulo).toContain("Maria Silva");
  });

  it("perguntas pendentes viram UM aviso com a contagem", () => {
    const avisos = montarAvisos({ ...VAZIO, perguntasPendentes: 3 });

    expect(avisos).toHaveLength(1);
    expect(avisos[0].tipo).toBe("pergunta");
    expect(avisos[0].destino).toEqual({
      view: "admin-qa",
      limparFiltros: true,
    });
    expect(avisos[0].titulo).toContain("3");
  });

  it("zero perguntas pendentes NAO vira aviso", () => {
    expect(montarAvisos({ ...VAZIO, perguntasPendentes: 0 })).toEqual([]);
  });

  it("devolucoes solicitadas viram UM aviso que conta no cracha, logo depois dos pedidos", () => {
    const avisos = montarAvisos({
      ...VAZIO,
      perguntasPendentes: 1,
      devolucoesSolicitadas: 1,
      pedidos: [
        {
          id: "ped-1",
          customer_name: "Ana",
          total: 10,
          created_at: "2026-08-24T10:00:00.000Z",
        },
      ],
    });

    expect(avisos.map((a) => a.tipo)).toEqual([
      "pedido",
      "devolucao",
      "pergunta",
    ]);
    const devolucao = avisos[1];
    expect(devolucao.titulo).toBe("1 devolução esperando sua resposta");
    expect(devolucao.destino).toEqual({
      view: "admin-devolucoes",
      soSolicitadas: true,
    });
    expect(devolucao.contaNoCracha).toBe(true);
    expect(montarAvisos({ ...VAZIO, devolucoesSolicitadas: 0 })).toEqual([]);
  });

  it("ordena desistencias logo depois das devolucoes e antes da privacidade", () => {
    const avisos = montarAvisos({
      ...VAZIO,
      devolucoesSolicitadas: 1,
      desistenciasPorConferir: 1,
      pedidosDePrivacidadeAbertos: 1,
    });

    expect(avisos.map((a) => a.tipo)).toEqual([
      "devolucao",
      "desistencia",
      "privacidade",
    ]);
  });

  it("pedidos de privacidade abertos viram UM aviso que conta no cracha, abre Ajustes e vem depois da devolucao", () => {
    const um = montarAvisos({ ...VAZIO, pedidosDePrivacidadeAbertos: 1 });
    expect(um).toHaveLength(1);
    expect(um[0].tipo).toBe("privacidade");
    expect(um[0].titulo).toBe("1 pedido de privacidade esperando resposta");
    expect(um[0].destino).toEqual({
      view: "admin-settings",
      id: "privacidade",
    });
    expect(um[0].contaNoCracha).toBe(true);

    const varios = montarAvisos({
      ...VAZIO,
      perguntasPendentes: 1,
      devolucoesSolicitadas: 1,
      pedidosDePrivacidadeAbertos: 3,
    });
    expect(varios.map((a) => a.tipo)).toEqual([
      "devolucao",
      "privacidade",
      "pergunta",
    ]);
    expect(varios[1].titulo).toBe(
      "3 pedidos de privacidade esperando resposta",
    );
  });

  it("zero pedido de privacidade, ou fonte ausente, nao vira aviso", () => {
    expect(montarAvisos({ ...VAZIO, pedidosDePrivacidadeAbertos: 0 })).toEqual(
      [],
    );
    expect(montarAvisos(VAZIO)).toEqual([]);
  });

  it("avaliacao sem resposta vira aviso; com resposta nao entra na lista", () => {
    const avisos = montarAvisos({
      ...VAZIO,
      avaliacoes: [
        {
          id: "av-1",
          product_id: "prod-1",
          nomeDoProduto: "Bobbie Goods",
          rating: 5,
          created_at: "2026-08-24T09:00:00.000Z",
        },
      ],
    });

    expect(avisos).toHaveLength(1);
    expect(avisos[0].tipo).toBe("avaliacao");
    // Sem status = publicada: a tela abre só com as "Sem resposta" (em "Todas" a avaliação do aviso
    // podia ficar na página 2 ou 3).
    // E leva o id e a data dela, para a tela ir à página certa.
    expect(avisos[0].destino).toEqual({
      view: "admin-reviews",
      limparFiltros: true,
      soSemResposta: true,
      avaliacaoCitada: { id: "av-1", criadaEm: "2026-08-24T09:00:00.000Z" },
    });
  });

  it("produto acabando vira aviso que abre AQUELE produto, e NAO conta no cracha", () => {
    const avisos = montarAvisos({
      ...VAZIO,
      produtos: [
        {
          id: "prod-9",
          name: "Caneta 3D",
          stock: 2,
          estoqueMinimo: null,
          created_at: "2026-08-20T09:00:00.000Z",
        },
      ],
    });

    expect(avisos).toHaveLength(1);
    expect(avisos[0].tipo).toBe("estoque");
    expect(avisos[0].destino).toEqual({
      view: "admin-product-form",
      id: "prod-9",
    });
    expect(avisos[0].contaNoCracha).toBe(false);
  });

  it("produto com estoque suficiente nao vira aviso", () => {
    const avisos = montarAvisos({
      ...VAZIO,
      produtos: [
        {
          id: "prod-9",
          name: "Caneta 3D",
          stock: 40,
          estoqueMinimo: null,
          created_at: "2026-08-20T09:00:00.000Z",
        },
      ],
    });

    expect(avisos).toEqual([]);
  });

  it("ordena por urgencia: pedido, pergunta, avaliacao, estoque", () => {
    const avisos = montarAvisos({
      produtos: [
        {
          id: "p",
          name: "X",
          stock: 1,
          estoqueMinimo: null,
          created_at: "2026-08-24T12:00:00.000Z",
        },
      ],
      avaliacoes: [
        {
          id: "a",
          product_id: "p",
          nomeDoProduto: "X",
          rating: 4,
          created_at: "2026-08-24T12:00:00.000Z",
        },
      ],
      perguntasPendentes: 1,
      pedidos: [
        {
          id: "o",
          customer_name: "N",
          total: 1,
          created_at: "2026-08-24T12:00:00.000Z",
        },
      ],
    });

    expect(avisos.map((a) => a.tipo)).toEqual([
      "pedido",
      "pergunta",
      "avaliacao",
      "estoque",
    ]);
  });

  it("dentro do mesmo tipo, o mais recente vem primeiro", () => {
    const avisos = montarAvisos({
      ...VAZIO,
      pedidos: [
        {
          id: "velho",
          customer_name: "A",
          total: 1,
          created_at: "2026-08-20T10:00:00.000Z",
        },
        {
          id: "novo",
          customer_name: "B",
          total: 1,
          created_at: "2026-08-24T10:00:00.000Z",
        },
      ],
    });

    expect(avisos.map((a) => a.destino.id)).toEqual(["novo", "velho"]);
  });

  it("o id do aviso e' unico por tipo+origem — dois tipos com o mesmo id de origem nao colidem", () => {
    const avisos = montarAvisos({
      ...VAZIO,
      pedidos: [
        {
          id: "mesmo",
          customer_name: "A",
          total: 1,
          created_at: "2026-08-24T10:00:00.000Z",
        },
      ],
      produtos: [
        {
          id: "mesmo",
          name: "X",
          stock: 0,
          estoqueMinimo: null,
          created_at: "2026-08-24T10:00:00.000Z",
        },
      ],
    });

    const ids = avisos.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
