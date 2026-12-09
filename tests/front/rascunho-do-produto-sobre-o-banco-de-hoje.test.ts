// O rascunho de edição por cima do produto como está no banco HOJE: o campo
// que a lojista não editou (igual à base do rascunho) vale o do banco; o que
// ela editou volta. Rascunho sem base volta inteiro, como sempre foi.
import {
  avisoDeCamposEmConflito,
  rascunhoSobreOBancoDeHoje,
} from "@/lib/rascunho-do-produto";
import { describe, expect, it } from "vitest";

const variacao = (id: string, valor: string, estoque = 1, ativa = true) => ({
  id,
  productId: "p",
  name: "Cor",
  value: valor,
  stockIncrement: estoque,
  active: ativa,
});

const base = {
  name: "Camiseta",
  price: "100",
  isActive: true,
  images: ["a.jpg"],
  variants: [variacao("v1", "Rosa"), variacao("v2", "Azul")],
};

describe("rascunhoSobreOBancoDeHoje", () => {
  it("campo igual à base vale o banco; o editado volta; avisa que o banco mudou", () => {
    const banco = { ...base, price: "90", isActive: false };
    const rascunho = { ...base, name: "Camiseta nova", baseDoRascunho: base };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos.name).toBe("Camiseta nova");
    expect(campos.price).toBe("90");
    expect(campos.isActive).toBe(false);
    expect(bancoMudou).toBe(true);
  });

  it("banco igual à base: nada muda e não avisa", () => {
    const rascunho = { ...base, name: "Camiseta nova", baseDoRascunho: base };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, base);

    expect(campos).toMatchObject({ name: "Camiseta nova", price: "100" });
    expect(bancoMudou).toBe(false);
  });

  it("rascunho SEM base (anterior à regra) volta inteiro, mesmo com o banco diferente", () => {
    const banco = { ...base, price: "90", isActive: false };
    const rascunho = { ...base, name: "Camiseta nova" };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos).toBe(rascunho);
    expect(bancoMudou).toBe(false);
  });

  it("fotos editadas nos dois aparelhos: preserva a ordem do rascunho e acrescenta a foto do banco", () => {
    const banco = { ...base, images: ["a.jpg", "b.jpg"] };
    const rascunho = {
      ...base,
      images: ["a.jpg", "x.jpg"],
      baseDoRascunho: base,
    };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos.images).toEqual(["a.jpg", "x.jpg", "b.jpg"]);
    expect(bancoMudou).toBe(true);
  });

  it("foto removida no rascunho sai, mas a adicionada em outro aparelho fica", () => {
    const banco = { ...base, images: ["a.jpg", "b.jpg"] };
    const rascunho = { ...base, images: [], baseDoRascunho: base };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos.images).toEqual(["b.jpg"]);
    expect(bancoMudou).toBe(true);
  });

  it("fotos editadas só no rascunho voltam como estão, sem aviso", () => {
    const rascunho = {
      ...base,
      images: ["a.jpg", "x.jpg"],
      baseDoRascunho: base,
    };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, base);

    expect(campos.images).toEqual(["a.jpg", "x.jpg"]);
    expect(bancoMudou).toBe(false);
  });

  it("fotos não editadas no rascunho valem as do banco de hoje, com aviso", () => {
    const banco = { ...base, images: ["a.jpg", "b.jpg"] };
    const rascunho = { ...base, baseDoRascunho: base };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos.images).toEqual(["a.jpg", "b.jpg"]);
    expect(bancoMudou).toBe(true);
  });

  it("foto adicionada no rascunho que já está no banco não se duplica pela mesma URL", () => {
    const banco = { ...base, images: ["a.jpg", "b.jpg", "x.jpg"] };
    const rascunho = {
      ...base,
      images: ["a.jpg", "x.jpg"],
      baseDoRascunho: base,
    };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos.images).toEqual(["a.jpg", "x.jpg", "b.jpg"]);
    expect(bancoMudou).toBe(true);
  });

  it.each([
    {
      caso: "capa cortada fica na mesma posição",
      editadas: ["a2.jpg", "b.jpg"],
      hoje: ["a.jpg", "b.jpg", "c.jpg"],
      esperado: ["a2.jpg", "b.jpg", "c.jpg"],
    },
    {
      caso: "Tornar principal preserva a capa escolhida",
      editadas: ["b.jpg", "a.jpg"],
      hoje: ["a.jpg", "b.jpg", "c.jpg"],
      esperado: ["b.jpg", "a.jpg", "c.jpg"],
    },
    {
      caso: "foto apagada no outro aparelho não volta com a inclusão dela",
      editadas: ["a.jpg", "b.jpg", "x.jpg"],
      hoje: ["a.jpg"],
      esperado: ["a.jpg", "x.jpg"],
    },
    {
      caso: "foto apagada nos dois aparelhos sai e a nova do banco fica",
      editadas: ["a.jpg"],
      hoje: ["a.jpg", "c.jpg"],
      esperado: ["a.jpg", "c.jpg"],
    },
    {
      caso: "foto removida por ela sai sem perder a inclusão do outro aparelho",
      editadas: ["b.jpg"],
      hoje: ["a.jpg", "b.jpg", "c.jpg"],
      esperado: ["b.jpg", "c.jpg"],
    },
  ])("$caso", ({ editadas, hoje, esperado }) => {
    const baseComDuasFotos = { ...base, images: ["a.jpg", "b.jpg"] };
    const rascunho = {
      ...baseComDuasFotos,
      images: editadas,
      baseDoRascunho: baseComDuasFotos,
    };
    const banco = { ...baseComDuasFotos, images: hoje };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos.images).toEqual(esperado);
    expect(bancoMudou).toBe(true);
  });

  it.each([
    { lado: "rascunho", antes: ["a.jpg"], editadas: null, hoje: ["b.jpg"] },
    { lado: "base", antes: null, editadas: ["x.jpg"], hoje: ["b.jpg"] },
    { lado: "banco", antes: ["a.jpg"], editadas: ["x.jpg"], hoje: null },
  ])(
    "fotos sem array no $lado mantêm o comportamento anterior",
    ({ antes, editadas, hoje }) => {
      const rascunho = {
        ...base,
        images: editadas,
        baseDoRascunho: { ...base, images: antes },
      };
      const banco = { ...base, images: hoje };

      const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

      expect(campos.images).toEqual(editadas);
      expect(bancoMudou).toBe(false);
    },
  );

  it("variação: a que ela editou volta; a que não editou vale o banco; a nova fica", () => {
    const editada = variacao("v1", "Rosa pink");
    const nova = variacao("temp-1", "Verde");
    const banco = {
      ...base,
      variants: [variacao("v1", "Rosa"), variacao("v2", "Azul", 1, false)],
    };
    const rascunho = {
      ...base,
      variants: [editada, variacao("v2", "Azul"), nova],
      baseDoRascunho: base,
    };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos.variants[0]).toEqual(editada);
    // v2 foi desligada no banco depois: o rascunho não a religa.
    expect(campos.variants[1].active).toBe(false);
    expect(campos.variants[2]).toEqual(nova);
    expect(bancoMudou).toBe(true);
  });

  it("variação que outra pessoa APAGOU no banco e ela não editou: não volta, e avisa que o banco mudou", () => {
    // v2 existia na base do rascunho, já não existe no banco de hoje.
    const banco = { ...base, variants: [variacao("v1", "Rosa")] };
    const rascunho = {
      ...base,
      name: "Outro",
      variants: [
        variacao("v1", "Rosa"),
        variacao("v2", "Azul"),
        variacao("temp-1", "Verde"),
      ],
      baseDoRascunho: base,
    };

    const { campos, bancoMudou } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos.variants.map((v: { id: string }) => v.id)).toEqual([
      "v1",
      "temp-1",
    ]);
    expect(bancoMudou).toBe(true);
  });

  it("variação apagada no banco que ELA editou: a do rascunho fica (é decisão dela)", () => {
    const banco = { ...base, variants: [variacao("v1", "Rosa")] };
    const editada = variacao("v2", "Azul royal");
    const rascunho = {
      ...base,
      variants: [variacao("v1", "Rosa"), editada],
      baseDoRascunho: base,
    };

    const { campos } = rascunhoSobreOBancoDeHoje(rascunho, banco);

    expect(campos.variants).toHaveLength(2);
    expect(campos.variants[1]).toEqual(editada);
  });

  it("controle: nenhuma variação apagada no banco — não avisa por causa da grade", () => {
    const rascunho = { ...base, name: "Outro", baseDoRascunho: base };

    expect(rascunhoSobreOBancoDeHoje(rascunho, base).bancoMudou).toBe(false);
  });

  it("estoque da variação que mudou por venda não conta como 'banco alterado'", () => {
    const banco = {
      ...base,
      variants: [variacao("v1", "Rosa", 0), variacao("v2", "Azul", 1)],
    };
    const rascunho = { ...base, name: "Outro", baseDoRascunho: base };

    expect(rascunhoSobreOBancoDeHoje(rascunho, banco).bancoMudou).toBe(false);
  });

  describe("campo mexido nos DOIS aparelhos (conflito)", () => {
    it("preço: base 100, rascunho 90, banco 150 — o rascunho ganha, mas avisa e lista o preço", () => {
      const banco = { ...base, price: "150" };
      const rascunho = { ...base, price: "90", baseDoRascunho: base };

      const { campos, bancoMudou, camposEmConflito } =
        rascunhoSobreOBancoDeHoje(rascunho, banco);

      expect(campos.price).toBe("90");
      expect(bancoMudou).toBe(true);
      expect(camposEmConflito).toEqual(["price"]);
    });

    it("controle: só o rascunho mexeu no preço — volta como está, sem aviso", () => {
      const rascunho = { ...base, price: "90", baseDoRascunho: base };

      const { campos, bancoMudou, camposEmConflito } =
        rascunhoSobreOBancoDeHoje(rascunho, base);

      expect(campos.price).toBe("90");
      expect(bancoMudou).toBe(false);
      expect(camposEmConflito).toEqual([]);
    });

    it("controle: só o banco mexeu no preço — vale o do banco, avisa que mudou, sem conflito", () => {
      const banco = { ...base, price: "150" };
      const rascunho = { ...base, name: "Outro", baseDoRascunho: base };

      const { campos, bancoMudou, camposEmConflito } =
        rascunhoSobreOBancoDeHoje(rascunho, banco);

      expect(campos.price).toBe("150");
      expect(bancoMudou).toBe(true);
      expect(camposEmConflito).toEqual([]);
    });

    it("controle: os dois aparelhos chegaram ao MESMO valor — não é conflito", () => {
      const banco = { ...base, price: "90" };
      const rascunho = { ...base, price: "90", baseDoRascunho: base };

      const { bancoMudou, camposEmConflito } = rascunhoSobreOBancoDeHoje(
        rascunho,
        banco,
      );

      expect(bancoMudou).toBe(false);
      expect(camposEmConflito).toEqual([]);
    });

    it("lista todos os campos em conflito, na ordem do formulário", () => {
      const banco = { ...base, price: "150", name: "Camiseta do banco" };
      const rascunho = {
        ...base,
        price: "90",
        name: "Camiseta do rascunho",
        baseDoRascunho: base,
      };

      const { camposEmConflito } = rascunhoSobreOBancoDeHoje(rascunho, banco);

      expect(camposEmConflito).toEqual(["name", "price"]);
    });

    it("variação editada nos dois lados — a do rascunho fica, mas avisa e lista as variações", () => {
      const editada = variacao("v1", "Rosa pink");
      const banco = {
        ...base,
        variants: [variacao("v1", "Rosa choque"), variacao("v2", "Azul")],
      };
      const rascunho = {
        ...base,
        variants: [editada, variacao("v2", "Azul")],
        baseDoRascunho: base,
      };

      const { campos, bancoMudou, camposEmConflito } =
        rascunhoSobreOBancoDeHoje(rascunho, banco);

      expect(campos.variants[0]).toEqual(editada);
      expect(bancoMudou).toBe(true);
      expect(camposEmConflito).toEqual(["variants"]);
    });

    it("controle: variação editada só no rascunho — sem conflito", () => {
      const rascunho = {
        ...base,
        variants: [variacao("v1", "Rosa pink"), variacao("v2", "Azul")],
        baseDoRascunho: base,
      };

      const { bancoMudou, camposEmConflito } = rascunhoSobreOBancoDeHoje(
        rascunho,
        base,
      );

      expect(bancoMudou).toBe(false);
      expect(camposEmConflito).toEqual([]);
    });

    it("controle: o estoque da variação (que muda por venda) não conta como conflito", () => {
      const banco = {
        ...base,
        variants: [variacao("v1", "Rosa", 0), variacao("v2", "Azul")],
      };
      const rascunho = {
        ...base,
        variants: [variacao("v1", "Rosa pink"), variacao("v2", "Azul")],
        baseDoRascunho: base,
      };

      const { camposEmConflito } = rascunhoSobreOBancoDeHoje(rascunho, banco);

      expect(camposEmConflito).toEqual([]);
    });

    it("rascunho sem base volta inteiro e sem conflito", () => {
      const rascunho = { ...base, price: "90" };

      const { camposEmConflito } = rascunhoSobreOBancoDeHoje(rascunho, {
        ...base,
        price: "150",
      });

      expect(camposEmConflito).toEqual([]);
    });
  });

  describe("avisoDeCamposEmConflito", () => {
    it("diz em português leigo quais campos mudaram nos dois aparelhos", () => {
      expect(avisoDeCamposEmConflito(["price"])).toBe(
        "Você e outro aparelho mudaram: Preço de venda. Confira antes de salvar.",
      );
      expect(avisoDeCamposEmConflito(["name", "price", "variants"])).toBe(
        "Você e outro aparelho mudaram: Nome, Preço de venda, Variações. Confira antes de salvar.",
      );
    });

    it("sem conflito não há aviso", () => {
      expect(avisoDeCamposEmConflito([])).toBeNull();
    });
  });
});
