/* eslint-disable security/detect-non-literal-fs-filename -- Lê apenas módulos resolvidos das dependências e fontes do checkout em listas fechadas. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import ts from "typescript";
import { type Plugin, build } from "vite";
import { describe, expect, it, vi } from "vitest";
import { zodSemJsonSchema } from "../../scripts/dependenciasEnxutasDaLoja";

const versoes = vi.hoisted(() => new Map<string, string>());
vi.mock("node:module", async (original) => {
  const modulo = await original<typeof import("node:module")>();
  return {
    ...modulo,
    createRequire: (url: string | URL) => {
      const real = modulo.createRequire(url);
      return Object.assign((id: string) => {
        const valor = real(id);
        return versoes.has(id) ? { ...valor, version: versoes.get(id) } : valor;
      }, real);
    },
  };
});

const require = createRequire(import.meta.url);
interface Ganchos {
  buildStart(): void;
  generateBundle(): void;
  transform(codigo: string, id: string): string | null;
}
function resolver(alvo: string): string {
  if (alvo.startsWith("zod/"))
    return path.join(
      path.dirname(require.resolve("zod/package.json")),
      alvo.slice(4),
    );
  return require.resolve(alvo);
}
const alvos = [
  [zodSemJsonSchema, "zod/v4/core/to-json-schema.js"],
  [zodSemJsonSchema, "zod/v4/core/json-schema-processors.js"],
] as const;

function pluginsLigados(codigo: string): string[] {
  const fonte = ts.createSourceFile(
    "vite.config.ts",
    codigo,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const exportacao = fonte.statements.find(ts.isExportAssignment);
  if (!exportacao || !ts.isCallExpression(exportacao.expression)) return [];
  const configurar = exportacao.expression.arguments[0];
  if (
    !configurar ||
    !ts.isArrowFunction(configurar) ||
    !ts.isBlock(configurar.body)
  )
    return [];
  // Só o return direto da configuração principal. Não conta preview, comentário,
  // string ou uma chamada que não participe do array plugins retornado.
  const retorno = configurar.body.statements.find(ts.isReturnStatement);
  if (!retorno?.expression || !ts.isObjectLiteralExpression(retorno.expression))
    return [];
  const plugins = retorno.expression.properties.find(
    (prop) =>
      ts.isPropertyAssignment(prop) && prop.name.getText(fonte) === "plugins",
  );
  if (
    !plugins ||
    !ts.isPropertyAssignment(plugins) ||
    !ts.isArrayLiteralExpression(plugins.initializer)
  )
    return [];
  return plugins.initializer.elements.flatMap((item) =>
    ts.isCallExpression(item) &&
    ts.isIdentifier(item.expression) &&
    item.expression.text === "zodSemJsonSchema"
      ? [item.expression.text]
      : [],
  );
}

describe("dependências enxutas da loja — substituição fechada", () => {
  it("reprova upgrade não revisado de zod", () => {
    versoes.set("zod/package.json", "99.0.0");
    try {
      expect(() =>
        (zodSemJsonSchema() as unknown as Ganchos).buildStart(),
      ).toThrow(/revisar.*99.0.0/);
    } finally {
      versoes.clear();
    }
  });
  it.each(alvos)(
    "substitui somente o módulo validado: %s / %s",
    (criar, alvo) => {
      const plugin = criar() as unknown as Ganchos;
      const id = resolver(alvo);
      const codigo = readFileSync(id, "utf8");
      plugin.buildStart();
      expect(plugin.transform?.(codigo, id)).toEqual(expect.any(String));
      expect(plugin.transform?.(codigo, id.replaceAll("/", "\\"))).toEqual(
        plugin.transform?.(codigo, id),
      );
      expect(plugin.transform?.(codigo, "C:/repo/src/qualquer.js")).toBeNull();
    },
  );

  it.each(alvos)("falha alto se mudar o conteúdo: %s / %s", (criar, alvo) => {
    const plugin = criar() as unknown as Ganchos;
    const id = resolver(alvo);
    const codigo = readFileSync(id, "utf8");
    expect(() => plugin.transform?.(`${codigo}\n// mudou`, id)).toThrow(
      /revisar/i,
    );
  });

  it("falha alto se a resolução não passar pelos módulos esperados", () => {
    const plugin = zodSemJsonSchema() as unknown as Ganchos;
    plugin.buildStart();
    expect(() => plugin.generateBundle()).toThrow(/módulos não encontrados/);
  });

  it("não substitui o parsing nem o registro do zod", () => {
    const zod = zodSemJsonSchema() as unknown as Ganchos;
    expect(zod.transform("", resolver("zod/v4/core/parse.js"))).toBeNull();
    expect(zod.transform("", resolver("zod/v4/core/registries.js"))).toBeNull();
  });

  it("está ligado no build real", () => {
    const config = readFileSync("vite.config.ts", "utf8");
    expect(pluginsLigados(config)).toEqual(["zodSemJsonSchema"]);
  });

  it("comentar zodSemJsonSchema na lista real faz a guarda reprovar", () => {
    const config = readFileSync("vite.config.ts", "utf8");
    const chamada = "zodSemJsonSchema(),";
    expect(config.split(chamada)).toHaveLength(2);
    const desligado = config.replace(chamada, `// ${chamada}`);
    expect(pluginsLigados(desligado)).not.toContain("zodSemJsonSchema");
  });

  it("ignora chamadas fora de plugins e a lista de preview", () => {
    expect(
      pluginsLigados(`
export default defineConfig(async () => {
  // zodSemJsonSchema()
  const texto = "zodSemJsonSchema()";
  zodSemJsonSchema();
  if (isPreview) return { plugins: [zodSemJsonSchema()] };
  return { plugins: [] };
});
`),
    ).toEqual([]);
  });
});

const ENTRADA = "virtual:prova-dependencias-loja";

async function compilar(codigo: string, plugins: Plugin[] = []) {
  const saida = await build({
    configFile: false,
    envFile: false,
    logLevel: "silent",
    resolve: { alias: { "@": path.resolve("src") } },
    plugins: [
      ...plugins,
      {
        name: "entrada-da-prova",
        resolveId: (id) => (id === ENTRADA ? `\0${id}` : null),
        load: (id) => (id === `\0${ENTRADA}` ? codigo : null),
      },
    ],
    build: {
      write: false,
      minify: false,
      lib: { entry: ENTRADA, formats: ["cjs"] },
      rollupOptions: {
        input: ENTRADA,
        onwarn(aviso, avisar) {
          if (aviso.code === "MISSING_EXPORT") throw new Error(aviso.message);
          avisar(aviso);
        },
      },
    },
  });
  const rodada = Array.isArray(saida) ? saida[0] : saida;
  if (!("output" in rodada)) throw new Error("Build sem saída");
  const chunk = rodada.output.find((c) => c.type === "chunk")!;
  const modulo = {
    exports: {} as Record<string, (...args: unknown[]) => unknown>,
  };
  new Function("require", "module", "exports", chunk.code)(
    require,
    modulo,
    modulo.exports,
  );
  return { api: modulo.exports, codigo: chunk.code };
}

// Recorta a expressão REAL, via AST, sem copiar a regra nem exportar coisa
// de teste no componente de produção. Renomear/remover o schema reprova alto.
function inicializador(arquivo: string, nome: string): string {
  const fonte = ts.createSourceFile(
    arquivo,
    readFileSync(arquivo, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const encontrados: string[] = [];
  function visitar(no: ts.Node) {
    if (
      ts.isVariableDeclaration(no) &&
      ts.isIdentifier(no.name) &&
      no.name.text === nome &&
      no.initializer
    )
      encontrados.push(no.initializer.getText(fonte));
    ts.forEachChild(no, visitar);
  }
  visitar(fonte);
  expect(encontrados).toHaveLength(1);
  return encontrados[0];
}

describe("zod enxuto — propriedades públicas dos schemas", () => {
  it("preserva limites e formatos de string, number, bigint e date, inclusive em shape", async () => {
    const entrada = `
import { z } from "zod";
export function propriedades() {
 const strings = [z.string(),z.string().min(8).max(9),z.string().min(1).min(8).max(20).max(9),z.string().length(4),z.email(),z.string().regex(/teste/),z.base64()];
 const numeros = [z.number(),z.number().min(-2).max(9),z.number().gt(0).lt(100),z.int(),z.int32(),z.float32(),z.number().multipleOf(2),z.number().multipleOf(0.5)];
 const inteiros = [z.bigint(),z.bigint().min(-4n).max(15n),z.int64(),z.uint64()];
 const datas = [z.date(),z.date().min(new Date("2026-01-01")).max(new Date("2026-12-31"))];
 const cep = z.object({cep:z.string().min(8).max(9)}).shape.cep;
 return {
  strings:strings.map(s=>({min:s.minLength,max:s.maxLength,format:s.format})),
  numeros:numeros.map(s=>({min:s.minValue,max:s.maxValue,isInt:s.isInt,format:s.format})),
  inteiros:inteiros.map(s=>({min:s.minValue,max:s.maxValue,format:s.format})),
  datas:datas.map(s=>({min:s.minDate,max:s.maxDate})),
  cep:{min:cep.minLength,max:cep.maxLength}
 };
}
`;
    const original = await compilar(entrada);
    const enxuto = await compilar(entrada, [zodSemJsonSchema()]);
    const esperado = original.api.propriedades();
    expect(esperado).toMatchObject({ cep: { min: 8, max: 9 } });
    expect(enxuto.api.propriedades()).toEqual(esperado);
  }, 30_000);

  it("mantém aggregateChecks e auxiliares fiéis ao módulo original travado", () => {
    const id = resolver("zod/v4/core/json-schema-processors.js");
    const original = readFileSync(id, "utf8");
    const inicio = "const narrowMin =";
    const fim = "const formatMap =";
    expect(original.split(inicio)).toHaveLength(2);
    expect(original.split(fim)).toHaveLength(2);
    const agregado = original.slice(
      original.indexOf(inicio),
      original.indexOf(fim),
    );
    const enxuto = (zodSemJsonSchema() as unknown as Ganchos).transform(
      original,
      id,
    );
    expect(enxuto).toContain(agregado);
  });
});

describe("zod enxuto — regras reais de formulários", () => {
  it("endereço, avaliação e checkout mantêm dados, mensagens, caminhos e resolver em todos os modos", async () => {
    const endereco = inicializador(
      "src/components/ui/custom/AddressForm.tsx",
      "addressSchema",
    );
    const avaliacao = inicializador(
      "src/components/ui/custom/ReviewForm.tsx",
      "reviewSchema",
    );
    const checkout = inicializador(
      "src/views/customer/CheckoutView.tsx",
      "dynamicSchema",
    );
    // O recorte do `dynamicSchema` cita constantes de módulo da view (os
    // tetos dos campos e `avisoDeTeto`): saem da MESMA fonte, uma a uma, para
    // não haver segunda cópia dos números no teste. `avisoDeTeto` tem tipo no
    // parâmetro: o trecho passa pelo transpilador antes de entrar no pacote
    // (que é JavaScript puro).
    const constantesDoCheckout = [
      "TETO_NOME_DO_CHECKOUT",
      "TETO_RUA_DO_CHECKOUT",
      "TETO_NUMERO_DO_CHECKOUT",
      "TETO_BAIRRO_DO_CHECKOUT",
      "TETO_CIDADE_DO_CHECKOUT",
      "avisoDeTeto",
    ]
      .map(
        (nome) =>
          ts.transpileModule(
            `const ${nome} = ${inicializador("src/views/customer/CheckoutView.tsx", nome)};`,
            { compilerOptions: { target: ts.ScriptTarget.ESNext } },
          ).outputText,
      )
      .join("\n");
    const entrada = `
import * as z from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { cpfValido } from "@/lib/cpf";
import { normalizarUf, ufBrasileiraValida } from "@/lib/uf-brasileira";
import { nomeTemConteudoVisivel } from "@/lib/nome-visivel";
import { celularBrasileiroCompleto, mensagemDeWhatsappIncompleto } from "@/lib/telefone-br";
const addressSchema = ${endereco};
const reviewSchema = ${avaliacao};
${constantesDoCheckout}
const useMemo = (criar) => criar();
const address = {name:"Casa fictícia",cep:"12345-678",street:"Rua de teste",number:"10",neighborhood:"Bairro fictício",city:"Cidade de teste",state:"SP",recipient_name:"Pessoa fictícia",is_default:true};
const compra = {name:"Pessoa fictícia",whatsapp:"11987654321",cep:"12345-678",street:"Rua de teste",number:"10",neighborhood:"Bairro fictício",city:"Cidade de teste",state:"SP",cpf:"52998224725"};
export async function validar() {
 const cenarios = [
  [addressSchema, [address,{}, {...address,cep:"12345-67"}, {...address,name:" ",number:" ",recipient_name:" "}, {...address,extra:"retirado"},null,{...address,state:"Minas Gerais"}]],
  [reviewSchema,[{rating:5,comment:"Ótimo"},{rating:1,comment:""}, {rating:0,comment:" "}, {rating:"5",comment:"teste"},{}]],
 ];
 for (const user of [null, {id:"pessoa-ficticia"}]) {
  for (const exigeCpfDoDestinatario of [false,true]) {
   for (const ehRetirada of [false,true]) {
    // Só quem tem conta pode estar "sem endereço salvo" (o componente exige
    // \`!!user\`); para a visitante o valor nem é lido.
    for (const contaSemEnderecoSalvo of user ? [false,true] : [false]) {
     const dynamicSchema = ${checkout};
     cenarios.push([dynamicSchema, [compra,{}, {...compra,whatsapp:"1134567890"}, {...compra,cep:"12345-67",street:" ",number:""}, {...compra,cpf:""}, {...compra,cpf:"11111111111"}, {...compra,street:"x".repeat(300),number:"9".repeat(30)}, {...compra,street:"",number:"",neighborhood:"",city:"",state:""}]]);
    }
   }
  }
 }
 return Promise.all(cenarios.map(async ([schema, entradas]) => Promise.all(entradas.map(async (dados) => {
  const r = schema.safeParse(dados);
  const assincrono = await schema.safeParseAsync(dados);
  return {
   resultado:r.success ? {data:r.data} : {issues:r.error.issues},
   assincrono:assincrono.success ? {data:assincrono.data} : {issues:assincrono.error.issues},
   resolver:await zodResolver(schema)(dados, {}, {criteriaMode:"all",shouldUseNativeValidation:false,fields:{}})
  };
 }))));
}
`;
    const original = await compilar(entrada);
    const enxuto = await compilar(entrada, [zodSemJsonSchema()]);
    const esperado = (await original.api.validar()) as {
      resultado: { data?: unknown; issues?: unknown };
    }[][];
    expect(await enxuto.api.validar()).toEqual(esperado);
    expect(esperado).toHaveLength(14);
    expect(esperado[0][0].resultado.data).toBeDefined();
    expect(esperado[0][2].resultado.issues).toBeDefined();
    expect(esperado[1][2].resultado.issues).toBeDefined();
    for (const casos of esperado.slice(2)) {
      expect(casos[0].resultado.data).toBeDefined();
      expect(casos[2].resultado.issues).toBeDefined();
    }
    // Tetos de endereço do checkout (r50-c): valem para o visitante (os
    // quatro primeiros cenários do checkout, `user = null`) e NÃO para quem
    // tem conta (os oito últimos, `user = { id }`), que usa o endereço salvo.
    // Ordem: visitante x CPF x retirada (não/sim); depois conta x CPF x
    // retirada x sem endereço salvo (não/sim).
    // Retirada na loja (12/11/2026): o visitante que retira só precisa do
    // CEP — rua, número, bairro, cidade e estado deixam de ser exigidos (e
    // os tetos deles deixam de valer), como já era para quem tem conta.
    // Retirada com conta (26/11/2026): a conta SEM endereço salvo que retira
    // informa o CEP com a régua da visitante; o resto da conta não o exige.
    for (const [i, casos] of esperado.slice(2).entries()) {
      const comConta = i >= 4;
      const ehRetirada = comConta ? ((i - 4) >> 1) % 2 === 1 : i % 2 === 1;
      const semEnderecoSalvo = comConta && (i - 4) % 2 === 1;
      expect(casos[6].resultado.issues === undefined, `cenário ${i}`).toBe(
        comConta || ehRetirada,
      );
      expect(
        casos[7].resultado.issues === undefined,
        `endereço vazio, cenário ${i}`,
      ).toBe(comConta || ehRetirada);
      const problemas = (casos[3].resultado.issues ?? []) as {
        path: unknown[];
      }[];
      expect(
        problemas.some((p) => p.path[0] === "cep"),
        `CEP incompleto, cenário ${i}`,
      ).toBe(!comConta || (semEnderecoSalvo && ehRetirada));
    }
  }, 30_000);
});

describe("zod enxuto — geração removida, validação mantida", () => {
  it("mantém parse, safeParse, assíncrono e o resolver, e recusa JSON Schema explicitamente", async () => {
    const entrada = `
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
const s = z.object({ email:z.email(), senha:z.string().min(8), extra:z.string().optional(), dados:z.json().optional() });
export async function validar() {
 const entradas = [{email:"cliente@example.test",senha:"senha-ficticia",dados:{lista:[1,true,null,"valor"]}}, {email:"cliente@example.test",senha:"senha-ficticia",dados:()=>1}, {email:"nao",senha:"curta"}, {}, null];
 return Promise.all(entradas.map(async x => {
   const r = s.safeParse(x);
   return {
     sincrono:r.success ? r.data : r.error.issues,
     assincrono:JSON.parse(JSON.stringify(await s.safeParseAsync(x))),
     resolver:await zodResolver(s)(x, {}, {criteriaMode:"all",shouldUseNativeValidation:false,fields:{}})
   };
 }));
}
export function gerar() { return z.toJSONSchema(s); }
export function gerarMetodo() { return s.toJSONSchema(); }
export function gerarStandard() { return s["~standard"].jsonSchema.input({}); }
`;
    const original = await compilar(entrada);
    const enxuto = await compilar(entrada, [zodSemJsonSchema()]);
    expect(await enxuto.api.validar()).toEqual(await original.api.validar());
    expect(original.api.gerar()).toHaveProperty("properties.email");
    for (const gerar of [
      enxuto.api.gerar,
      enxuto.api.gerarMetodo,
      enxuto.api.gerarStandard,
    ])
      expect(() => gerar()).toThrow(/JSON Schema/);
    expect(enxuto.codigo.length).toBeLessThan(original.codigo.length);
  }, 30_000);
});

describe("zod enxuto — teto de tamanho antes de validar elemento (GHSA-mrhx-c7xc-m3w5)", () => {
  it("coleção maior que o limite falha com UM problema, sem validar cada elemento; dentro do limite nada muda", async () => {
    const entrada = `
import { z } from "zod";
export function teto() {
 const lista = z.array(z.number()).max(2);
 const conjunto = z.set(z.number()).max(2);
 const enorme = Array.from({ length: 5000 }, () => "nao-e-numero");
 const enormeConjunto = new Set(enorme.map((_, i) => "x" + i));
 const resumo = (r) => r.success ? { ok: r.data } : { codigos: r.error.issues.map((i) => i.code), caminhos: r.error.issues.map((i) => i.path.join(".")) };
 return {
  acima: resumo(lista.safeParse(enorme)),
  acimaConjunto: resumo(conjunto.safeParse(enormeConjunto)),
  dentroValido: resumo(lista.safeParse([1, 2])),
  dentroInvalido: resumo(lista.safeParse(["a", "b"])),
  vazio: resumo(lista.safeParse([])),
  naoLista: resumo(lista.safeParse("texto")),
 };
}
`;
    const original = await compilar(entrada);
    const enxuto = await compilar(entrada, [zodSemJsonSchema()]);
    const esperado = original.api.teto() as Record<string, unknown>;
    expect(enxuto.api.teto()).toEqual(esperado);
    // Em 4.6.5 isto devolvia um problema por elemento (5001), não um.
    expect(esperado.acima).toEqual({ codigos: ["too_big"], caminhos: [""] });
    expect(esperado.acimaConjunto).toEqual({
      codigos: ["too_big"],
      caminhos: [""],
    });
    expect(esperado.dentroValido).toEqual({ ok: [1, 2] });
    // Dentro do limite o elemento continua sendo validado, com caminho próprio.
    expect(esperado.dentroInvalido).toEqual({
      codigos: ["invalid_type", "invalid_type"],
      caminhos: ["0", "1"],
    });
    expect(esperado.vazio).toEqual({ ok: [] });
    // Não é lista: o teto não age (igual ao 4.6.5, que também acrescenta too_big
    // por medir o "length" da string) e o tipo errado continua sendo o 1º problema.
    expect(esperado.naoLista).toEqual({
      codigos: ["invalid_type", "too_big"],
      caminhos: ["", ""],
    });
  }, 30_000);
});
