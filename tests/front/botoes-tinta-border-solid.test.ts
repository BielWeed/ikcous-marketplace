import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * O reset global de src/index.css (`button { border: none }`) deixa
 * `border-style: none` em todo <button>. A classe Tailwind `border` so define
 * a ESPESSURA, entao um botao com `border` e sem `border-solid` fica sem
 * contorno nenhum. Nas telas Tinta o contorno fino e parte do estilo.
 *
 * A varredura usa o AST do TypeScript: para cada <button> e <Button> pega a
 * className (literal, template, ternario, cn(...)) e resolve identificadores
 * que apontam para constantes de string do mesmo arquivo.
 */

const ARQUIVOS = [
  "src/components/ui/custom/AddressForm.tsx",
  "src/views/customer/AddressFormView.tsx",
  "src/components/ui/custom/FileirasDeVariacao.tsx",
  "src/components/account/PrivacidadeEMeusDados.tsx",
  "src/views/customer/AccountSettingsView.tsx",
  "src/views/customer/AboutStoreView.tsx",
  "src/views/customer/NotificationsView.tsx",
  "src/views/customer/ProfileView.tsx",
  "src/views/admin/AdminNotificationsView.tsx",
  "src/components/admin/products/SeletorDeAtributo.tsx",
  "src/components/admin/products/CampoDeCategoria.tsx",
  "src/components/admin/products/FolhaDeNovaCategoria.tsx",
  "src/components/admin/categorias/SeletorDeIcone.tsx",
];

// `border`, `border-2`, `border-t`, `border-x-4`, com variantes (hover:, md:)
// inclui largura arbitraria (`border-[1.5px]`); `border-[#fff]` e cor, nao entra
// eslint-disable-next-line security/detect-unsafe-regex -- regex curta aplicada a classes Tailwind deste repositorio, sem entrada externa.
const ESPESSURA = /^!?border(?:-[xytblrse])?(?:-\d+|-\[\d[\d.]*[a-z]*\])?$/;
const ESTILO = /^!?border-(?:solid|dashed|dotted|double)$/;
// tira as variantes (hover:, md:, dark:) e fica com a classe pura
const semVariante = (t: string) => t.slice(t.lastIndexOf(":") + 1);

// Varredura de prazo: cada `it` varre o painel inteiro (centenas de .tsx) e
// quatro deles varrem os MESMOS arquivos, so com outra regra no filtro. Ler e
// montar a arvore de cada arquivo uma vez so (e guardar o que a varredura achou)
// poe o custo no primeiro `it` de cada varredura, nao em todos. A fonte e a
// arvore sao lidas e nunca alteradas, entao dividir entre os `it` e seguro.
//
// O primeiro `it` que varre ainda paga o custo inteiro (~4 s nesta maquina), e o
// CI (padrao de 5 s) ja estourou num runner lento (PR #2354).
// Por isso os `it` que varrem levam prazo proprio: o que o teste afirma nao muda,
// so deixa de depender da velocidade de quem roda.
const PRAZO_DA_VARREDURA = 30_000;

const fontesLidas = new Map<string, string>();
function lerFonte(arquivo: string): string {
  let fonte = fontesLidas.get(arquivo);
  if (fonte === undefined) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminhos fixos das pastas varridas.
    fonte = readFileSync(resolve(process.cwd(), arquivo), "utf8");
    fontesLidas.set(arquivo, fonte);
  }
  return fonte;
}

const arvoresMontadas = new Map<string, { fonte: string; sf: ts.SourceFile }>();
function arvoreDe(nome: string, fonte: string): ts.SourceFile {
  const guardada = arvoresMontadas.get(nome);
  if (guardada?.fonte === fonte) return guardada.sf;
  const sf = ts.createSourceFile(
    nome,
    fonte,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  arvoresMontadas.set(nome, { fonte, sf });
  return sf;
}

// Fora do lote visual: botao "Remover" do dialogo de capa (tela antiga, nunca
// aprovada no estilo Tinta). Ligar o contorno la mudaria uma tela fora do pedido.
const IGNORADOS = [
  "text-red-500 shadow-none transition-all hover:border-red-500/30",
];

// Opcoes da varredura dos componentes que viram <button> (LOTE-778, abaixo):
// quais tags ler, as constantes importadas de `@/...` e se o elemento sem
// className tambem entra (a base do componente pode trazer `border` sozinha).
type OpcoesDaVarredura = {
  tags?: string[];
  importados?: Map<string, ts.Expression>;
  semClassName?: boolean;
};

function classesDoBotao(
  fonte: string,
  nome = "arquivo.tsx",
  opcoes: OpcoesDaVarredura = {},
): { linha: number; classes: string; tag: string }[] {
  const tags = opcoes.tags ?? ["button", "Button"];
  const sf = arvoreDe(nome, fonte);

  const constantes = new Map<string, ts.Expression>(opcoes.importados);
  const coletar = (n: ts.Node) => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer
    ) {
      constantes.set(n.name.text, n.initializer);
    }
    ts.forEachChild(n, coletar);
  };
  coletar(sf);

  const textoDe = (n: ts.Node, visto: Set<string>): string => {
    if (ts.isStringLiteralLike(n)) return `${n.text} `;
    if (ts.isTemplateExpression(n)) {
      const spans = n.templateSpans
        .map((s) => `${textoDe(s.expression, visto)}${s.literal.text} `)
        .join("");
      return `${n.head.text} ${spans}`;
    }
    if (ts.isIdentifier(n)) {
      const alvo = constantes.get(n.text);
      if (alvo && !visto.has(n.text)) {
        return textoDe(alvo, new Set(visto).add(n.text));
      }
      return "";
    }
    let acc = "";
    ts.forEachChild(n, (c) => {
      acc += textoDe(c, visto);
    });
    return acc;
  };

  const achados: { linha: number; classes: string; tag: string }[] = [];
  const visitar = (n: ts.Node) => {
    const abertura = ts.isJsxElement(n)
      ? n.openingElement
      : ts.isJsxSelfClosingElement(n)
        ? n
        : null;
    const tag = abertura?.tagName.getText() ?? "";
    const tem = (nomeDaProp: string) =>
      abertura?.attributes.properties.some(
        (a) => ts.isJsxAttribute(a) && a.name.getText() === nomeDaProp,
      ) ?? false;
    // Componente com `asChild` nao vira <button>: o filho vira, e a varredura
    // o le pela tag dele.
    const filhoViraOBotao = opcoes.semClassName === true && tem("asChild");
    if (abertura && tags.includes(tag) && !filhoViraOBotao) {
      if (opcoes.semClassName && !tem("className")) {
        achados.push({
          linha: sf.getLineAndCharacterOfPosition(abertura.getStart()).line + 1,
          classes: "",
          tag,
        });
      }
      for (const p of abertura.attributes.properties) {
        if (
          ts.isJsxAttribute(p) &&
          p.name.getText() === "className" &&
          p.initializer
        ) {
          // <Button variant="outline"> traz `border` da variante: conta como espessura
          const outline = abertura.attributes.properties.some(
            (a) =>
              ts.isJsxAttribute(a) &&
              a.name.getText() === "variant" &&
              a.initializer?.getText().includes("outline"),
          );
          achados.push({
            linha:
              sf.getLineAndCharacterOfPosition(abertura.getStart()).line + 1,
            classes: `${outline ? "border " : ""}${textoDe(p.initializer, new Set())}`,
            tag,
          });
        }
      }
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return achados;
}

function semBorderSolid(classes: string): boolean {
  const toks = classes.split(/\s+/).filter(Boolean);
  return (
    toks.some((t) => {
      const pura = semVariante(t);
      // `border-0` zera a espessura: sem contorno de proposito, nao precisa de estilo
      return ESPESSURA.test(pura) && !pura.endsWith("-0");
    }) && !toks.some((t) => ESTILO.test(semVariante(t)))
  );
}

describe("botoes das telas Tinta: border precisa de border-solid", () => {
  it("controle: o detector distingue com e sem border-solid", () => {
    const ruim = `const X = "rounded border px-2"; export const A = () => <button className={\`flex \${X}\`} />;`;
    const bom = `const X = "rounded border border-solid px-2"; export const A = () => <button className={\`flex \${X}\`} />;`;
    const semBorda = `export const A = () => <button className="rounded px-2 border-transparent" />;`;
    const maiuscula = `export const A = () => <Button className={cn("border-t border-border", on && "x")} />;`;
    expect(classesDoBotao(ruim).map((a) => semBorderSolid(a.classes))).toEqual([
      true,
    ]);
    expect(classesDoBotao(bom).map((a) => semBorderSolid(a.classes))).toEqual([
      false,
    ]);
    expect(
      classesDoBotao(semBorda).map((a) => semBorderSolid(a.classes)),
    ).toEqual([false]);
    expect(
      classesDoBotao(maiuscula).map((a) => semBorderSolid(a.classes)),
    ).toEqual([true]);
  });

  for (const arquivo of ARQUIVOS) {
    it(`${arquivo}: nenhum botao com espessura de borda sem estilo`, () => {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminhos fixos da lista ARQUIVOS acima.
      const fonte = readFileSync(resolve(process.cwd(), arquivo), "utf8");
      const ruins = classesDoBotao(fonte, arquivo)
        .filter(
          (a) =>
            semBorderSolid(a.classes) &&
            !IGNORADOS.some((i) => a.classes.includes(i)),
        )
        .map((a) => `linha ${a.linha}: ${a.classes.trim().slice(0, 90)}`);
      expect(ruins).toEqual([]);
    });
  }
});

/**
 * LOTE-762: a mesma regra no painel inteiro, nao so nas telas Tinta. Botoes
 * com `border` apareciam sem contorno nenhum (ex.: o "Desfazer" do recebimento,
 * na ficha do pedido). O conserto e `border-solid` no botao, sem mexer no reset
 * global: o reset vale para a vitrine tambem, e la um botao com `border` hoje
 * sem contorno passaria a ter um.
 */
const PASTAS_DO_PAINEL = ["src/components/admin", "src/views/admin"];
// TelaDeVerificacaoFalhou fica fora: o App.tsx a importa direto, entao ela vai
// no pacote de abertura da vitrine, e este lote nao aumenta a vitrine.
const LAYOUTS_DO_PAINEL = ["src/components/layouts/ConexaoDoPainel.tsx"];

// Arquivos que algum PR aberto estiver editando ficam aqui, fora da varredura,
// para nao gerar conflito; quando o PR entrar, tirar o arquivo e acrescentar
// `border-solid` no que a varredura apontar. LOTE-768 esvaziou a lista: os
// lotes 751, 753, 754, 755 e 758 entraram (trem-256).
const EM_OUTRO_PR = new Set<string>([]);

// Botoes do caixa (PDV): o contorno vem de pdv.css (`border: 1px solid`, mais
// forte que o reset por ter classe + [data-slot]). O teste abaixo confere que a
// regra continua la; se ela sair, estes botoes voltam para a varredura.
const BORDA_NO_CSS_DO_PDV = ["pdv-secondary", "pdv-primary", "pdv-danger"];

function tsxDaPasta(pasta: string): string[] {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- pastas fixas de PASTAS_DO_PAINEL.
  return readdirSync(resolve(process.cwd(), pasta), {
    recursive: true,
    encoding: "utf8",
  })
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => `${pasta}/${f.replaceAll("\\", "/")}`);
}

// O simulador de celular desenha a VITRINE dentro do painel: o contorno dele
// segue o da vitrine (onde o reset tambem vale), nao a regra do painel.
const IMITA_A_VITRINE = "src/components/admin/PhoneSimulator.tsx";

const ARQUIVOS_DO_PAINEL = [
  ...PASTAS_DO_PAINEL.flatMap(tsxDaPasta),
  ...LAYOUTS_DO_PAINEL,
]
  .filter((f) => !EM_OUTRO_PR.has(f) && f !== IMITA_A_VITRINE)
  .sort();

// Medido no navegador: o reset `border: none` deixa a espessura em `medium`
// (3 px). `border-t border-solid` mostra 1 px em cima e 3 px nos outros lados;
// so um lado pede `border-0` antes (`border-0 border-t border-solid`).
// eslint-disable-next-line security/detect-unsafe-regex -- regex curta aplicada a classes Tailwind deste repositorio, sem entrada externa.
const LADO = /^!?border-[xytblrse](?:-\d+|-\[\d[\d.]*[a-z]*\])?$/;
// eslint-disable-next-line security/detect-unsafe-regex -- idem: classes Tailwind deste repositorio.
const CHEIA = /^!?border(?:-\d+|-\[\d[\d.]*[a-z]*\])?$/;
function ladoSemZerarOsOutros(classes: string): boolean {
  const toks = classes.split(/\s+/).filter(Boolean);
  return (
    toks.some((t) => LADO.test(semVariante(t))) &&
    toks.some((t) => ESTILO.test(semVariante(t))) &&
    !toks.some((t) => CHEIA.test(t))
  );
}

// LOTE-780: tag escolhida na hora (`const Acao = desabilitado ? "button" : "a"`)
// vira <button> num dos casos; sem isto `<Acao className=...>` some da varredura.
function tagsQueViramBotao(fonte: string): string[] {
  const sf = ts.createSourceFile("x.tsx", fonte, ts.ScriptTarget.Latest, true);
  const tags: string[] = [];
  const visitar = (n: ts.Node) => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      ts.isConditionalExpression(n.initializer) &&
      [n.initializer.whenTrue, n.initializer.whenFalse].some(
        (r) => ts.isStringLiteralLike(r) && r.text === "button",
      )
    ) {
      tags.push(n.name.text);
    }
    ts.forEachChild(n, visitar);
  };
  visitar(sf);
  return tags;
}

const achadosDoPainel = new Map<string, ReturnType<typeof classesDoBotao>>();

function botoesDoPainel(regra: (classes: string) => boolean): string[] {
  return ARQUIVOS_DO_PAINEL.flatMap((arquivo) => {
    // LOTE-780: constantes importadas de `@/` (ex.: SECUNDARIO dos cupons nos
    // fornecedores) e tags escolhidas na hora tambem entram.
    let achados = achadosDoPainel.get(arquivo);
    if (!achados) {
      const fonte = lerFonte(arquivo);
      achados = classesDoBotao(fonte, arquivo, {
        tags: ["button", "Button", ...tagsQueViramBotao(fonte)],
        importados: constantesImportadas(fonte),
      });
      achadosDoPainel.set(arquivo, achados);
    }
    return achados
      .filter((a) => {
        const toks = a.classes.split(/\s+/);
        return (
          regra(a.classes) &&
          !IGNORADOS.some((i) => a.classes.includes(i)) &&
          !BORDA_NO_CSS_DO_PDV.some((c) => toks.includes(c))
        );
      })
      .map(
        (a) =>
          `${arquivo}:${a.linha}: ${a.classes.trim().replace(/\s+/g, " ").slice(0, 90)}`,
      );
  });
}

describe("botoes do painel: border precisa de border-solid", () => {
  it("a varredura enxerga o painel (nao passa por lista vazia)", () => {
    expect(ARQUIVOS_DO_PAINEL.length).toBeGreaterThan(100);
    expect(ARQUIVOS_DO_PAINEL).toContain(
      "src/components/admin/AdminErrorState.tsx",
    );
  });

  it("controle: `border-0` nao conta, e um lado so sem `border-0` reprova", () => {
    expect(semBorderSolid("rounded border-0 bg-transparent")).toBe(false);
    expect(ladoSemZerarOsOutros("border-b border-solid border-x")).toBe(true);
    expect(ladoSemZerarOsOutros("border-0 border-b border-solid")).toBe(false);
    expect(ladoSemZerarOsOutros("border border-b-2 border-solid")).toBe(false);
  });

  it("o contorno dos botoes do caixa continua no pdv.css", () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho fixo do pdv.css.
    const css = readFileSync(
      resolve(process.cwd(), "src/components/admin/pdv/pdv.css"),
      "utf8",
    );
    expect(css).toMatch(
      /\.pdv-secondary\[data-slot\],\s*\.pdv-primary\[data-slot\],\s*\.pdv-danger\[data-slot\] \{[^}]*border: 1px solid/,
    );
  });

  it(
    "nenhum botao do painel com espessura de borda sem estilo",
    () => {
      expect(botoesDoPainel(semBorderSolid)).toEqual([]);
    },
    PRAZO_DA_VARREDURA,
  );

  it(
    "botao com borda de um lado so zera os outros lados (`border-0`)",
    () => {
      expect(botoesDoPainel(ladoSemZerarOsOutros)).toEqual([]);
    },
    PRAZO_DA_VARREDURA,
  );

  // LOTE-768: o "Desfazer" do recebimento recebe a classe por prop
  // (`<DesfazerRecebimento className=...>` vira `<button className={className}>`),
  // entao a varredura acima, que so le <button>/<Button>, nao o enxerga.
  it("o Desfazer do recebimento na ficha do pedido tem `border-solid`", () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminho fixo do OrderDetail.
    const fonte = readFileSync(
      resolve(process.cwd(), "src/components/admin/orders/OrderDetail.tsx"),
      "utf8",
    );
    const sf = ts.createSourceFile(
      "OrderDetail.tsx",
      fonte,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const classes: string[] = [];
    const visitar = (n: ts.Node) => {
      if (
        (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) &&
        n.tagName.getText() === "DesfazerRecebimento"
      ) {
        for (const p of n.attributes.properties) {
          if (
            ts.isJsxAttribute(p) &&
            p.name.getText() === "className" &&
            p.initializer &&
            ts.isStringLiteral(p.initializer)
          ) {
            classes.push(p.initializer.text);
          }
        }
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
    expect(classes).toHaveLength(1);
    expect(classes.filter(semBorderSolid)).toEqual([]);
  });
});

/**
 * LOTE-778: os botoes das janelas de confirmacao (AlertDialogCancel e
 * AlertDialogAction) e os botoes de fechar do Radix tambem viram <button>, e
 * o mesmo reset os deixa sem contorno; a varredura acima so le
 * <button>/<Button>. Aqui a classe conferida e a FINAL: a base do componente
 * mais a className, juntadas pelo mesmo `cn` (twMerge) que o componente usa.
 * O AlertDialogCancel herda `buttonVariants({ variant: "outline" })`, que traz
 * `border` sem estilo: ele entra mesmo sem className.
 */
/**
 * LOTE-780: a classe BASE de um componente de src/components/ui, lida do
 * proprio arquivo: o primeiro `cn(...)` dentro da funcao, com as strings e o
 * `buttonVariants({ variant })` que ele recebe (a className de quem usa fica
 * de fora). Assim a varredura confere a base de verdade, nao uma copia.
 */
function classesDaBase(arquivo: string, funcao: string): string {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminhos fixos de src/components/ui.
  const fonte = readFileSync(resolve(process.cwd(), arquivo), "utf8");
  const sf = ts.createSourceFile(
    arquivo,
    fonte,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const alvo = sf.statements.find(
    (s): s is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(s) && s.name?.text === funcao,
  );
  if (!alvo) throw new Error(`${funcao} nao existe em ${arquivo}`);
  let chamada: ts.CallExpression | undefined;
  const achar = (n: ts.Node) => {
    if (
      !chamada &&
      ts.isCallExpression(n) &&
      ts.isIdentifier(n.expression) &&
      n.expression.text === "cn"
    ) {
      chamada = n;
    }
    ts.forEachChild(n, achar);
  };
  achar(alvo);
  if (!chamada) throw new Error(`${funcao} sem cn(...) em ${arquivo}`);
  const partes = chamada.arguments.map((arg) => {
    if (ts.isStringLiteralLike(arg)) return arg.text;
    if (
      ts.isCallExpression(arg) &&
      arg.expression.getText() === "buttonVariants"
    ) {
      const obj = arg.arguments[0];
      const variante =
        obj && ts.isObjectLiteralExpression(obj)
          ? obj.properties
              .filter(ts.isPropertyAssignment)
              .find((p) => p.name.getText() === "variant")?.initializer
          : undefined;
      return buttonVariants(
        variante && ts.isStringLiteralLike(variante)
          ? {
              variant: variante.text as "outline",
            }
          : {},
      );
    }
    return "";
  });
  return cn(...partes);
}

const ALERT_DIALOG = "src/components/ui/alert-dialog.tsx";
const SELECT = "src/components/ui/select.tsx";
const CHECKBOX = "src/components/ui/checkbox.tsx";

const BASE_DOS_COMPONENTES = new Map<string, string>([
  ["AlertDialogCancel", classesDaBase(ALERT_DIALOG, "AlertDialogCancel")],
  ["AlertDialogAction", classesDaBase(ALERT_DIALOG, "AlertDialogAction")],
  // Radix Close sem asChild: <button> com a className pura, sem base
  ["DialogPrimitive.Close", ""],
  ["DialogClose", ""],
  ["SheetClose", ""],
  ["SelectTrigger", classesDaBase(SELECT, "SelectTrigger")],
  // Switch e TabsTrigger viram <button> tambem, mas a borda da base deles e
  // transparente: aqui conta so o que a tela escreve na className.
  ["Switch", ""],
  ["TabsTrigger", ""],
]);

// O contorno destes vem do CSS da tela (`border: 1px solid`, classe ganha do
// reset `button`). O teste abaixo confere que a regra continua la.
const BORDA_NO_CSS_DA_TELA = new Map<string, string>([
  ["produto-secundario", "src/components/admin/products/catalogo-produtos.css"],
  ["produto-principal", "src/components/admin/products/catalogo-produtos.css"],
  ["produto-perigo", "src/components/admin/products/catalogo-produtos.css"],
  ["ajustes-secundario", "src/components/admin/settings/ajustes.css"],
]);

const importadasDaFonte = new Map<string, Map<string, ts.Expression>>();
const declaradasDoArquivo = new Map<string, Map<string, ts.Expression>>();

// Constantes de classe importadas de `@/...` (ex.: SECUNDARIO dos cupons):
// sem isto `className={SECUNDARIO}` some da varredura.
function constantesImportadas(fonte: string): Map<string, ts.Expression> {
  const guardado = importadasDaFonte.get(fonte);
  if (guardado) return guardado;
  const sf = ts.createSourceFile("x.tsx", fonte, ts.ScriptTarget.Latest, true);
  const mapa = new Map<string, ts.Expression>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier))
      continue;
    const modulo = st.moduleSpecifier.text;
    const nomes = st.importClause?.namedBindings;
    if (!modulo.startsWith("@/") || !nomes || !ts.isNamedImports(nomes))
      continue;
    const base = resolve(process.cwd(), "src", modulo.slice(2));
    const arquivo = [".ts", ".tsx"].map((e) => base + e).find(existsSync);
    if (!arquivo) continue;
    let declaradas = declaradasDoArquivo.get(arquivo);
    if (!declaradas) {
      declaradas = new Map<string, ts.Expression>();
      const outro = arvoreDe(arquivo, lerFonte(arquivo));
      for (const s of outro.statements) {
        if (!ts.isVariableStatement(s)) continue;
        for (const d of s.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.initializer)
            declaradas.set(d.name.text, d.initializer);
        }
      }
      declaradasDoArquivo.set(arquivo, declaradas);
    }
    for (const el of nomes.elements) {
      const alvo = declaradas.get((el.propertyName ?? el.name).text);
      if (alvo) mapa.set(el.name.text, alvo);
    }
  }
  importadasDaFonte.set(fonte, mapa);
  return mapa;
}

const achadosDasJanelas = new Map<string, ReturnType<typeof classesDoBotao>>();

function botoesDasJanelas(
  regra: (classes: string) => boolean,
  arquivos: string[] = ARQUIVOS_DO_PAINEL,
): string[] {
  return arquivos.flatMap((arquivo) => {
    let achados = achadosDasJanelas.get(arquivo);
    if (!achados) {
      const fonte = lerFonte(arquivo);
      achados = classesDoBotao(fonte, arquivo, {
        tags: [...BASE_DOS_COMPONENTES.keys()],
        importados: constantesImportadas(fonte),
        semClassName: true,
      });
      achadosDasJanelas.set(arquivo, achados);
    }
    return achados
      .filter((a) => {
        const final = cn(BASE_DOS_COMPONENTES.get(a.tag), a.classes);
        const toks = final.split(/\s+/);
        return regra(final) && !toks.some((t) => BORDA_NO_CSS_DA_TELA.has(t));
      })
      .map(
        (a) =>
          `${arquivo}:${a.linha}: <${a.tag}> ${a.classes.trim().replace(/\s+/g, " ").slice(0, 90) || "(sem className)"}`,
      );
  });
}

describe("janelas de confirmacao do painel: border precisa de border-solid", () => {
  it("controle: Cancel sem className acusa; `border-0` do Cancel zera a base", () => {
    const tags = [...BASE_DOS_COMPONENTES.keys()];
    // Base do Cancel como era antes do LOTE-780 (`border` sem estilo), para o
    // controle seguir valendo depois que a base real ganhou `border-solid`.
    const bases = new Map(BASE_DOS_COMPONENTES).set(
      "AlertDialogCancel",
      buttonVariants({ variant: "outline" }),
    );
    const final = (fonte: string) =>
      classesDoBotao(fonte, "x.tsx", { tags, semClassName: true }).map((a) =>
        semBorderSolid(cn(bases.get(a.tag), a.classes)),
      );
    expect(
      final("const A = () => <AlertDialogCancel>x</AlertDialogCancel>;"),
    ).toEqual([true]);
    expect(
      final(
        'const A = () => <AlertDialogCancel className="border-0">x</AlertDialogCancel>;',
      ),
    ).toEqual([false]);
    expect(
      final(
        'const A = () => <AlertDialogCancel className="border-solid">x</AlertDialogCancel>;',
      ),
    ).toEqual([false]);
    expect(
      final(
        'const A = () => <AlertDialogAction className="rounded border border-red-500">x</AlertDialogAction>;',
      ),
    ).toEqual([true]);
    expect(
      final("const A = () => <AlertDialogAction>x</AlertDialogAction>;"),
    ).toEqual([false]);
    // asChild: o filho e quem vira o <button>
    expect(
      final(
        'const A = () => <SheetClose asChild><Button className="border" /></SheetClose>;',
      ),
    ).toEqual([]);
  });

  it("controle: constante importada de `@/` entra na classe", () => {
    const fonte =
      'import { SECUNDARIO } from "@/components/admin/coupons/apresentacao";';
    const importados = constantesImportadas(fonte);
    expect(importados.has("SECUNDARIO")).toBe(true);
  });

  it("o contorno dos botoes de produto e de ajustes continua no CSS da tela", () => {
    for (const [classe, arquivo] of BORDA_NO_CSS_DA_TELA) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- caminhos fixos de BORDA_NO_CSS_DA_TELA.
      const css = readFileSync(resolve(process.cwd(), arquivo), "utf8");
      // blocos `seletores { regras }` cujo seletor (sozinho ou na lista) e a classe
      const blocos = css.split("}").filter((bloco) =>
        bloco
          .split("{")[0]
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .split(",")
          .some((seletor) => seletor.trim() === `.${classe}`),
      );
      expect(
        blocos.some((bloco) => bloco.includes("border: 1px solid")),
        classe,
      ).toBe(true);
    }
  });

  it(
    "nenhum botao de janela com espessura de borda sem estilo",
    () => {
      expect(botoesDasJanelas(semBorderSolid)).toEqual([]);
    },
    PRAZO_DA_VARREDURA,
  );

  it(
    "botao de janela com borda de um lado so zera os outros lados",
    () => {
      expect(botoesDasJanelas(ladoSemZerarOsOutros)).toEqual([]);
    },
    PRAZO_DA_VARREDURA,
  );
});

/**
 * LOTE-780: o que sobrou sem contorno depois do LOTE-778 estava nas BASES de
 * src/components/ui (SelectTrigger, Checkbox e AlertDialogCancel, que valem
 * para a loja inteira, vitrine junto) e na constante SECUNDARIO dos cupons,
 * que os fornecedores importam. O conserto e na base: todo uso herda.
 */
const BASES_COM_CONTORNO: [string, string][] = [
  [SELECT, "SelectTrigger"],
  [CHECKBOX, "Checkbox"],
  [ALERT_DIALOG, "AlertDialogCancel"],
];

// Vitrine: tudo de src fora do painel e das proprias bases de ui.
const ARQUIVOS_DA_VITRINE = [
  "src/App.tsx",
  ...["src/views", "src/components", "src/hooks"].flatMap(tsxDaPasta),
]
  .filter(
    (f) =>
      !f.startsWith("src/components/ui/") &&
      !f.startsWith("src/components/admin/") &&
      !f.startsWith("src/views/admin/") &&
      !ARQUIVOS_DO_PAINEL.includes(f),
  )
  .sort();

describe("bases de src/components/ui: border precisa de border-solid", () => {
  it("controle: a base lida do arquivo traz a espessura `border`", () => {
    for (const [arquivo, funcao] of BASES_COM_CONTORNO) {
      expect(
        classesDaBase(arquivo, funcao).split(/\s+/),
        `${funcao}`,
      ).toContain("border");
    }
  });

  for (const [arquivo, funcao] of BASES_COM_CONTORNO) {
    it(`${funcao} (${arquivo}) tem border-solid na base`, () => {
      expect(semBorderSolid(classesDaBase(arquivo, funcao))).toBe(false);
    });
  }

  it("SECUNDARIO dos cupons tem border-solid", () => {
    const fonte =
      'import { SECUNDARIO } from "@/components/admin/coupons/apresentacao";';
    const alvo = constantesImportadas(fonte).get("SECUNDARIO");
    expect(alvo).toBeDefined();
    const classes = alvo?.getText() ?? "";
    expect(classes.split(/\s+/)).toContain("border");
    expect(semBorderSolid(classes.replace(/[`$]/g, " "))).toBe(false);
  });

  it('controle: tag escolhida na hora (`? "button" : "a"`) entra na varredura', () => {
    const fonte =
      'const Acao = off ? "button" : "a"; const A = () => <Acao className="rounded border" />;';
    expect(
      classesDoBotao(fonte, "x.tsx", {
        tags: ["button", ...tagsQueViramBotao(fonte)],
      }).map((a) => semBorderSolid(a.classes)),
    ).toEqual([true]);
  });

  it("a varredura enxerga a vitrine (nao passa por lista vazia)", () => {
    expect(ARQUIVOS_DA_VITRINE.length).toBeGreaterThan(40);
    expect(ARQUIVOS_DA_VITRINE).toContain("src/views/customer/CartView.tsx");
    expect(ARQUIVOS_DA_VITRINE).toContain("src/App.tsx");
  });

  it(
    "nenhum botao de janela da vitrine com espessura de borda sem estilo",
    () => {
      expect(botoesDasJanelas(semBorderSolid, ARQUIVOS_DA_VITRINE)).toEqual([]);
    },
    PRAZO_DA_VARREDURA,
  );
});
