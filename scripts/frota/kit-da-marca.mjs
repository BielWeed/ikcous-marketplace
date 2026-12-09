#!/usr/bin/env node
/* eslint-disable security/detect-non-literal-fs-filename -- O unico caminho montado aqui e'
   raiz + "node_modules/.kit-da-marca-tmp/" + process.pid, sem entrada externa. */
// Gera o pacote de imagens da marca de uma loja nova. Empacota scripts/kitDaMarca.ts em
// memoria (mesmo padrao de scripts/identidade-bootstrap.mjs) porque o Node nao roda .ts com
// imports sem extensao. Nao usa rede nem credencial: so' le --logo e escreve em --dir.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import esbuild from "esbuild";

const raiz = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

const USO = `uso: node scripts/frota/kit-da-marca.mjs --dir <pasta> --loja <slug> --nome "<nome da loja>"
  --primaria "#RRGGBB" --secundaria "#RRGGBB" --destaque "#RRGGBB"
  [--cidade "<cidade>"] [--uf <UF>] [--logo <arquivo.png|jpg|svg>]
As cores vao entre aspas: no PowerShell, # sem aspas vira comentario.`;

const OBRIGATORIAS = [
  "dir",
  "loja",
  "nome",
  "primaria",
  "secundaria",
  "destaque",
];

export async function carregarNucleo() {
  const bundle = await esbuild.build({
    entryPoints: [path.join(raiz, "scripts", "kitDaMarca.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    target: "node22",
    external: ["sharp", "zod", "@supabase/supabase-js"],
  });
  const arquivo = path.join(
    raiz,
    "node_modules",
    ".kit-da-marca-tmp",
    `nucleo-${process.pid}.mjs`,
  );
  await fs.mkdir(path.dirname(arquivo), { recursive: true });
  await fs.writeFile(arquivo, bundle.outputFiles[0].text);
  try {
    return await import(pathToFileURL(arquivo).href);
  } finally {
    await fs.rm(arquivo, { force: true });
  }
}

async function principal(argv) {
  let valores;
  try {
    ({ values: valores } = parseArgs({
      args: argv,
      options: Object.fromEntries(
        [...OBRIGATORIAS, "cidade", "uf", "logo"].map((nome) => [
          nome,
          { type: "string" },
        ]),
      ),
    }));
  } catch (error) {
    console.error(`argumentos invalidos: ${error.message}\n${USO}`);
    return 1;
  }
  const preenchidas = new Set(
    Object.entries(valores)
      .filter(([, valor]) => valor)
      .map(([nome]) => nome),
  );
  const faltando = OBRIGATORIAS.filter((nome) => !preenchidas.has(nome));
  if (faltando.length > 0) {
    console.error(`falta ${faltando.map((n) => `--${n}`).join(", ")}\n${USO}`);
    return 1;
  }
  try {
    const nucleo = await carregarNucleo();
    const kit = await nucleo.gerarKitDaMarca(valores);
    console.log(
      [
        `pacote gerado (${valores.logo ? "a partir do logo" : "simbolo neutro"})`,
        `--kit     ${path.resolve(valores.dir)}`,
        `--valores ${path.resolve(kit.arquivoDeValores)}`,
        `imagem do link (confira com os olhos): ${path.resolve(valores.dir, "objetos", kit.assets.og.sha256)}`,
      ].join("\n"),
    );
    return 0;
  } catch (error) {
    console.error(`kit nao gerado: ${error.message}`);
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await principal(process.argv.slice(2));
}
