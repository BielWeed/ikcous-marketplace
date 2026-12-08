#!/usr/bin/env node
/* eslint-disable security/detect-non-literal-fs-filename -- Todo caminho lido/escrito aqui vem
   ou do proprio script (raiz + "node_modules/.identidade-bootstrap-tmp/" + process.pid, sem
   entrada externa) ou de flags de CLI (--valores, --subidos, --saida) que o OPERADOR local passa
   na propria maquina -- mesmo modelo de ameaca do eslint-disable de scripts/identidadeBootstrap.ts
   (kit local validado por sha256), nunca rede ou entrada nao confiavel. */
// Bootstrap da identidade real de UMA loja. Empacota scripts/identidadeBootstrap.ts em memoria
// (esbuild ja instalado; padrao do validar.mjs do kit A6a) porque o Node nao roda .ts com imports
// sem extensao. Nunca imprime DATABASE_URL, chave nem o caminho absoluto de um objeto do kit
// (ObjetoDoKit.arquivo -- filtrado pelo replacer nucleo.semArquivo em toda saida JSON).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import esbuild from "esbuild";
import frota from "./frota/canais-de-backend.json" with { type: "json" };

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mascarar = (texto, segredos = []) => {
  let saida = String(texto)
    .replace(/postgres(ql)?:\/\/[^\s'"]+/g, "<url-mascarada>")
    .replace(/\bBearer\s+[^\s'"]+/gi, "Bearer <segredo-mascarado>")
    .replace(
      /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
      "<segredo-mascarado>",
    )
    .replace(
      /\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+/g,
      "<segredo-mascarado>",
    )
    .replace(
      /\bSUPABASE_SERVICE_ROLE_KEY\s*[:=]\s*(['"]?)[^\s'"]+\1/gi,
      "SUPABASE_SERVICE_ROLE_KEY=<segredo-mascarado>",
    );
  for (const segredo of segredos) {
    if (typeof segredo === "string" && segredo.length >= 6) {
      saida = saida.replaceAll(segredo, "<segredo-mascarado>");
    }
  }
  return saida;
};

async function lerJsonDoOperador(caminho, flag, BootstrapError) {
  try {
    return JSON.parse(await fs.readFile(caminho, "utf8"));
  } catch (error) {
    // ANOTADO A5 da revisao A11d / A11g: arquivo ilegivel (ENOENT, sem
    // permissao, JSON invalido) e' entrada invalida do operador, nunca
    // "inesperado" (exit 1) com stack/caminho absoluto.
    const motivo =
      error?.code === "ENOENT"
        ? "arquivo nao encontrado"
        : error?.code === "EACCES" || error?.code === "EPERM"
          ? "sem permissao para ler"
          : "JSON invalido";
    throw new BootstrapError("VALORES", `arquivo ${flag} ilegivel: ${motivo}`);
  }
}

async function carregarNucleo() {
  const bundle = await esbuild.build({
    entryPoints: [path.join(raiz, "scripts", "identidadeBootstrap.ts")],
    bundle: true,
    write: false,
    platform: "node",
    format: "esm",
    target: "node22",
    // Medido em 10/09/2026 (rodando o bundle de verdade, sem "sharp" no
    // grafo de identidadeBootstrap.ts -> src/lib/{storeIdentity,publicStoreIdentity}.ts):
    // sem external nenhum, o bundle arrasta os 118 arquivos de
    // @supabase/supabase-js (realtime-js/functions-js incluidos, 1.36 MB);
    // com so' estes dois, 0 arquivos de node_modules entram no bundle
    // (ambos resolvem em runtime, de node_modules, pela import ESM comum --
    // ver a nota no relatorio desta tarefa). "sharp" nao aparece no grafo
    // desta ferramenta (so' o preparador de imagem o usa) -- nao e' external.
    external: ["@supabase/supabase-js", "zod"],
  });
  const arquivo = path.join(
    raiz,
    "node_modules",
    ".identidade-bootstrap-tmp",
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

function portaBanco(databaseUrl, nucleo) {
  async function chamar(sql, params) {
    const { Client } = await import("pg");
    const client = new Client({
      connectionString: databaseUrl,
      ssl: { rejectUnauthorized: false },
    });
    await client.connect();
    try {
      await client.query("BEGIN");
      // is_admin() autoriza service_role/postgres pelo current_setting('role');
      // LOCAL morre com a transacao (pooler em transaction mode) -- por isso
      // BEGIN/SET LOCAL/COMMIT vivem juntos, por CHAMADA (uma transacao nova
      // a cada ler()/gravar(), nunca uma so' compartilhada entre as duas).
      await client.query("SET LOCAL ROLE service_role");
      const { rows } = await client.query(sql, params);
      await client.query("COMMIT");
      return rows[0].r;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      await client.end();
    }
  }
  return {
    async ler() {
      return chamar("SELECT public.read_store_identity() AS r", []);
    },
    async gravar(rev, expected, desired) {
      try {
        return await chamar(
          "SELECT public.save_store_identity($1, $2::jsonb, $3::jsonb) AS r",
          [rev, JSON.stringify(expected), JSON.stringify(desired)],
        );
      } catch (error) {
        if (error?.code === "P0001" && /IDENTITY_CONFLICT/.test(error.message))
          throw new nucleo.BootstrapError("CONFLITO", "IDENTITY_CONFLICT");
        throw error;
      }
    },
  };
}

// cmd.exe/MSVCRT: entre aspas, aspa interna dobrada. Sem isso, um spawnSync
// com shell:true no Windows so' CONCATENA os elementos do array com espaco
// (DEP0190) -- medido offline (Step 3 do relatorio desta tarefa):
// ["--cache-control", "public, max-age=31536000, immutable"] chega ao
// processo filho como TRES argumentos separados ("public,", "max-age=...,",
// "immutable"), corrompendo o comando. Quotar cada parte e montar UM
// comando (sem args[]) preserva cada valor inteiro e nao dispara o aviso.
export const quotarWindows = (valor) =>
  `"${String(valor).replace(/"/g, '""')}"`;

// ANTES DE CRESCER da revisao A11e: quotar o elemento 0 (o executavel) so'
// e' seguro quando ele for um CAMINHO (absoluto, pode ter espaco -- "Program
// Files"). O fallback de executavelNpx devolve o literal "npx" (sem
// caminho, resolvido pelo PATH do cmd.exe) -- quota-lo entre aspas e'
// EXATAMENTE a forma que faz o %~dp0 do proprio npx.cmd resolver para o cwd
// do processo PAI em vez da pasta onde o arquivo de verdade mora (medido
// pela hub: "npx" quotado falha com ENOENT em npm-prefix.js; npx sem aspas
// funciona). Os demais argumentos sempre quotam (DEP0190 do spawnSync com
// shell:true).
export const quotarComando = (partes) =>
  partes
    .map((p, i) => (i === 0 && p === "npx" ? p : quotarWindows(p)))
    .join(" ");

// Medido pela hub em 10/09/2026 (loja real, ANTES de tocar o banco;
// reproduzido offline por um script de prova ("prova-npx-cmd.mjs") que vive
// FORA deste repositorio, no scratchpad da hub -- nao versionado aqui de
// proposito, so' a conclusao medida importa): no Windows, a `cli()` montava
// `"npx" "supabase" ...` -- "npx" ENTRE ASPAS e SEM CAMINHO.
// O cmd.exe, para um .cmd citado assim, expande `%~dp0` (usado pelo proprio
// npx.cmd para achar `node_modules\npm\bin\npx-cli.js`) para o CWD do
// processo PAI, nao para a pasta onde o npx.cmd de verdade mora. Num
// worktree isolado o CWD nao tem esse `node_modules`, e a chamada falha
// ANTES de rodar qualquer coisa: "Cannot find module
// '...worktree...\npm-prefix.js'" -> BootstrapError UPLOAD -> exit 3 no
// primeiro objeto (mesmo com a loja certa e o comando certo). Um CAMINHO
// ABSOLUTO entre aspas nao sofre disso (`%~dp0` do proprio arquivo): esta
// funcao devolve `<pasta do node.exe>\npx.cmd` quando esse arquivo existe
// (instalacao padrao do Node no Windows poe os dois lado a lado) e cai para
// o literal "npx" (resolvido pelo PATH) fora do Windows ou se o arquivo nao
// estiver la'.
// `path.win32` de proposito, nao `path`: a decisao e' sobre a PLATAFORMA
// recebida, nao sobre onde este codigo roda. No Windows `path` JA e'
// `path.win32` (mesmo resultado); no Linux do CI, `path.join` montaria
// `C:\Program Files\nodejs/npx.cmd` e o teste que simula win32 nunca
// reconheceria o caminho (2 testes vermelhos no run 34505922201, 10/09/2026).
export function executavelNpx({ plataforma, execPath, existe }) {
  if (plataforma !== "win32") return "npx";
  const candidato = path.win32.join(path.win32.dirname(execPath), "npx.cmd");
  return existe(candidato) ? candidato : "npx";
}

// Medido pela hub em 10/09/2026 (loja real, CLI supabase 2.109.1 via npx,
// Windows): `cp` com <src> ABSOLUTO de Windows (com "C:/..." ou "C:\\...")
// falha SEMPRE -- o CLI le "C:" como esquema de URL, nao como drive letter
// ({"code":"LegacyStorageUnsupportedOperationError","message":"Unsupported
// operation","suggestion":"Run cp -r <src> <dst> to copy between local
// directories."}). Com <src> RELATIVO ao diretorio atual (cwd = a propria
// pasta do arquivo, <src> = so' o nome) funciona: upload confirmado, sha e
// Content-Type corretos no objeto publico. Extraida como funcao pura (sem
// spawnSync) para o teste montar o MESMO array que `subir()` manda ao CLI,
// sem rede -- reusa executavelNpx (mesmo problema do %~dp0 documentado
// acima).
export function montarChamadaCp(
  objeto,
  { plataforma, execPath, existe, workdir },
) {
  const cwd = path.dirname(objeto.arquivo);
  const partes = [
    executavelNpx({ plataforma, execPath, existe }),
    "supabase",
    "storage",
    "cp",
    path.basename(objeto.arquivo),
    `ss:///branding/${objeto.path}`,
    "--content-type",
    objeto.mime,
    "--cache-control",
    // Medido pela hub em 10/09/2026 (loja real): o CLI 2.109.1 IGNORA esta
    // flag (antes ou depois dos posicionais) -- o objeto serve
    // "Cache-Control: no-cache" ate alguem regravar pelo painel/API. Nao ha'
    // o que fazer aqui alem de documentar; o valor e' o mesmo que
    // src/lib/uploadIdentityImage.ts:501 manda no metadata TUS para o upload
    // real pelo navegador -- mantido por inteiro (immutable incluso) porque
    // um CLI futuro que passe a HONRAR a flag nao deve perder o atributo por
    // causa de uma reducao feita so' porque este nao honra.
    "public, max-age=31536000, immutable",
    "--linked",
    "--experimental",
    "--workdir",
    // ANOTADO A da revisao A11f: `cwd` acima passou a ser a pasta do proprio
    // objeto (para o <src> relativo funcionar, comentario acima). As
    // invocacoes registradas da casa passam --workdir-supabase ABSOLUTO;
    // mas um valor RELATIVO (digitado da raiz do repo) PASSARIA a ser
    // interpretado pelo CLI contra a pasta do objeto no kit, em vez da pasta
    // que o OPERADOR digitou. O cwd do processo PAI
    // (este script) nunca muda -- quem passa a rodar com cwd diferente e' o
    // processo FILHO (o CLI supabase, via `cwd` acima); por isso o valor tem
    // de ser resolvido AQUI, no pai, antes de seguir para o filho (so' o
    // valor afetado pela troca de cwd do filho precisa disto; cli()/remover()
    // nao passam `cwd` ao spawnSync e continuam intocados).
    path.resolve(workdir),
  ];
  return { cwd, partes };
}

// ANOTADO B da revisao A11f: o destino ss:///branding/v1/<sha256>/<nome>
// costuma vir ecoado no JSON de erro do CLI, e um sha256 contem "409" em
// ~1,5% dos casos -- so' o campo statusCode do JSON confirma um conflito
// real de "objeto ja existe". A forma exata do campo e' PRESUMIDA, nao
// medida: ninguem tem o JSON cru de um `cp` 409 real do CLI 2.109.1 (o
// unico envelope observado, de outra classe de erro, e'
// {"_tag":"Error","error":{"code":...,"message":...}}, sem "statusCode").
// A regex casa a forma numerica ("statusCode":409) e a forma string
// ("statusCode":"409"), com espacos opcionais ao redor dos dois-pontos --
// se a forma real do CLI for outra (aninhada, por exemplo), a regex nao
// casa e o caminho FALHA FECHADO (409 vira erro generico de upload, exit
// 3, igual a nao ter esta funcao). Pura, sem nucleo/BootstrapError, para o
// teste checar as formas sem montar um erro completo.
export const ehConflito409 = (saidaCrua) =>
  /"statusCode"\s*:\s*"?409\b/.test(String(saidaCrua));

// Extraida do laco de execucao (mesmo espirito de montarChamadaCp/
// executavelNpx: pura, sem spawnSync, para o teste simular o resultado do
// CLI). Revisao A11g (BLOQUEIA): um 409 confirmado sempre e' erro
// ("conflito-409"), nunca sucesso silencioso -- "pular" um objeto que este
// script nao subiu faria o nucleo colocar o path em `subidos`, a lista que
// `--desfazer --subidos` APAGA do bucket, para um objeto que pode ter sido
// gravado por outra via (ex.: o painel administrativo).
export function interpretarResultadoCp(r) {
  if (r.status === 0) return { desfecho: "ok", stdout: r.stdout };
  const saidaCrua = r.stderr || r.stdout || "";
  if (ehConflito409(saidaCrua)) return { desfecho: "conflito-409", saidaCrua };
  return { desfecho: "falha", saidaCrua };
}

function portaStorage(workdir, nucleo) {
  const executar = (partes, cwd) => {
    const r =
      process.platform === "win32"
        ? spawnSync(quotarComando(partes), [], {
            encoding: "utf8",
            shell: true,
            cwd,
          })
        : spawnSync(partes[0], partes.slice(1), { encoding: "utf8", cwd });
    if (r.error)
      throw new nucleo.BootstrapError(
        "UPLOAD",
        `nao foi possivel executar supabase: ${mascarar(String(r.error))}`,
      );
    const resultado = interpretarResultadoCp(r);
    if (resultado.desfecho === "ok") return resultado.stdout;
    if (resultado.desfecho === "conflito-409")
      throw new nucleo.BootstrapError(
        "UPLOAD",
        `objeto ja existe no bucket (409); estadoNoBucket deveria ter pulado — conteudo diferente? ${mascarar(resultado.saidaCrua)}`,
      );
    throw new nucleo.BootstrapError(
      "UPLOAD",
      `supabase ${partes[2]} ${partes[3]} falhou: ${mascarar(resultado.saidaCrua)}`,
    );
  };
  const cli = (args, cwd) =>
    executar(
      [
        executavelNpx({
          plataforma: process.platform,
          execPath: process.execPath,
          existe: existsSync,
        }),
        "supabase",
        ...args,
        "--linked",
        "--experimental",
        "--workdir",
        workdir,
      ],
      cwd,
    );
  return {
    async subir(objeto) {
      const { cwd, partes } = montarChamadaCp(objeto, {
        plataforma: process.platform,
        execPath: process.execPath,
        existe: existsSync,
        workdir,
      });
      executar(partes, cwd);
    },
    async remover(paths) {
      // Chamado so' quando ha' algo para remover -- o nucleo (desfazer) ja
      // guarda essa condicao, mas a porta e' defensiva por conta propria.
      // Sem <src> local, nao precisa de cwd especial (undefined = cwd do
      // proprio processo, igual ao comportamento anterior a esta tarefa).
      if (!paths.length) return;
      cli(["storage", "rm", ...paths.map((p) => `ss:///branding/${p}`)]);
    },
  };
}

// O modo novo usa a mesma origem para as RPCs e para o bucket. Não usa a
// DATABASE_URL nem o CLI --linked, que poderiam apontar para projetos distintos.
const alvosReservados = new Set([
  "ikcous",
  "ikcous-publicada",
  "savy",
  "loja",
  "sandbox",
]);
const canaisPorRef = new Map(Object.entries(frota.canais));

function conferirAlvoNovo({ loja, alvoNovo }, origin, BootstrapError) {
  if (origin !== `https://${alvoNovo.ref}.supabase.co`)
    throw new BootstrapError(
      "VALORES",
      "--ref e VITE_SUPABASE_URL apontam para projetos diferentes",
    );
  if (
    alvosReservados.has(loja) ||
    (canaisPorRef.has(alvoNovo.ref) &&
      canaisPorRef.get(alvoNovo.ref).migrations !== loja) ||
    [...canaisPorRef].some(
      ([ref, canal]) => canal.migrations === loja && ref !== alvoNovo.ref,
    )
  )
    throw new BootstrapError(
      "VALORES",
      "--alvo-novo nao pode usar o alvo ou projeto de outra loja conhecida",
    );
}

function portasAlvoNovo(
  origin,
  chavePublica,
  chaveServico,
  fetchImpl,
  BootstrapError,
) {
  const cliente = (chave) =>
    createClient(origin, chave, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (input, init) =>
          fetchImpl(input, { ...init, redirect: "error" }),
      },
    });
  const admin = cliente(chaveServico);
  const branding = admin.storage.from("branding");
  return {
    async conferirDominio(esperado) {
      // A view projeta store_config.dominio_publico de id=1. A leitura
      // anônima também prova a chave pública antes de qualquer escrita.
      const { data, error } = await cliente(chavePublica)
        .from("v_store_config")
        .select("dominio_publico")
        .eq("id", 1)
        .limit(2)
        .retry(false);
      if (error || data?.length !== 1 || data[0].dominio_publico !== esperado)
        throw new BootstrapError(
          "ESTADO",
          "a ficha publica store_config.id=1 falta, nao pode ser lida ou nao bate com --dominio",
        );
    },
    banco: {
      async ler() {
        const { data, error } = await admin
          .rpc("read_store_identity", {}, { get: true })
          .retry(false);
        if (error || !data)
          throw new BootstrapError(
            "ESTADO",
            "nao foi possivel ler a identidade com a chave de servico deste projeto",
          );
        return data;
      },
      async gravar(rev, expected, desired) {
        const { data, error } = await admin
          .rpc("save_store_identity", {
            expected_revision: rev,
            expected_identity: expected,
            desired_identity: desired,
          })
          .retry(false);
        if (error?.code === "P0001" && error.message === "IDENTITY_CONFLICT")
          throw new BootstrapError("CONFLITO", "IDENTITY_CONFLICT");
        if (error || !data)
          throw new Error(
            "nao foi possivel confirmar a gravacao; confira o banco antes de repetir",
          );
        return data;
      },
    },
    storage: {
      async subir(objeto) {
        const { error } = await branding.upload(
          objeto.path,
          await fs.readFile(objeto.arquivo),
          {
            contentType: objeto.mime,
            cacheControl: "31536000",
            upsert: false,
          },
        );
        if (error)
          throw new BootstrapError(
            "UPLOAD",
            "falha ao subir objeto no bucket branding; banco ainda nao gravado",
          );
      },
    },
  };
}

// principal(argv, env, fabricas) -- exportado para o teste do lancador
// (tests/front/identidade-bootstrap-lancador.test.ts, achado A1 da revisao
// A11) rodar contra portas falsas em memoria, sem tocar banco, Storage nem
// rede. `fabricas` so' troca o que o teste precisa duplicar: as duas
// fabricas de porta e o fetchImpl (mesmo padrao do `portasFalsas` da suite
// do nucleo) e, opcionalmente, carregarNucleo. Os defaults sao as
// implementacoes reais deste arquivo -- o `main` no fim so' chama
// `principal(process.argv.slice(2), process.env, {})`.
export async function principal(argv, env, fabricas = {}) {
  const {
    portaBanco: fabricaPortaBanco = portaBanco,
    portaStorage: fabricaPortaStorage = portaStorage,
    fetchImpl = globalThis.fetch,
    carregarNucleo: fabricaCarregarNucleo = carregarNucleo,
    // Sobrescrever uma marca gravada NAO tem flag de linha de comando de
    // proposito: so' quem importa `principal` e sabe conferir a loja o pede
    // (scripts/frota/marca-da-base.mjs --trocar). So' vale com --alvo-novo.
    trocarMarca = null,
  } = fabricas;

  const segredosDoAmbiente = [
    env?.SUPABASE_SERVICE_ROLE_KEY,
    env?.VITE_SUPABASE_ANON_KEY,
    env?.DATABASE_URL,
  ].filter((v) => typeof v === "string" && v.length >= 6);
  const mascararComAmbiente = (texto) => mascarar(texto, segredosDoAmbiente);

  // ANOTADO da revisao A11 (.mjs:160): carregarNucleo() agora vive DENTRO do
  // try. Antes, uma falha do esbuild ou do import do bundle escapava ate o
  // `await principal()` do topo e o Node imprimia o stack cru (caminho
  // absoluto incluido) sem passar pelo `mascarar`. Sem nucleo carregado nao
  // ha' CODIGOS_DE_SAIDA para consultar -- 1 e' literal aqui porque e' o
  // mesmo valor de CODIGOS_DE_SAIDA.inesperado, so' que antes dele existir.
  let nucleo;
  try {
    nucleo = await fabricaCarregarNucleo();
  } catch (error) {
    console.error("inesperado:", mascararComAmbiente(error?.stack ?? error));
    return 1;
  }
  const { BootstrapError, CODIGOS_DE_SAIDA } = nucleo;
  const CODIGO_POR_ERRO = new Map([
    ["CONFLITO", CODIGOS_DE_SAIDA.conflito],
    ["ESTADO", CODIGOS_DE_SAIDA.recusa],
    ["UPLOAD", CODIGOS_DE_SAIDA.upload],
    ["CONFERENCIA", CODIGOS_DE_SAIDA.upload],
    // PROVA e' o unico erro em que o banco JA FOI GRAVADO -- codigo proprio
    // (6), nunca confundido com falha de upload/conferencia (achado C3 da
    // revisao A11).
    ["PROVA", CODIGOS_DE_SAIDA.prova],
  ]);

  let argumentos;
  try {
    argumentos = nucleo.lerArgumentos(argv);
  } catch (error) {
    console.error(mascararComAmbiente(error.message));
    return CODIGOS_DE_SAIDA.entrada;
  }

  const { DATABASE_URL, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY } = env;
  const { alvoNovo } = argumentos;
  if (
    trocarMarca &&
    (!alvoNovo || typeof trocarMarca.conferirAntesDeGravar !== "function")
  ) {
    console.error("trocar a marca so vale em alvo novo, com a conferencia");
    return CODIGOS_DE_SAIDA.entrada;
  }
  const chaveServico = alvoNovo ? env.SUPABASE_SERVICE_ROLE_KEY : undefined;
  if (
    alvoNovo &&
    (!VITE_SUPABASE_URL || !VITE_SUPABASE_ANON_KEY || !chaveServico)
  ) {
    console.error(
      "alvo novo exige VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY e SUPABASE_SERVICE_ROLE_KEY",
    );
    return CODIGOS_DE_SAIDA.entrada;
  }
  if (
    !alvoNovo &&
    (!DATABASE_URL || !VITE_SUPABASE_URL || !VITE_SUPABASE_ANON_KEY)
  ) {
    console.error(
      "faltam DATABASE_URL, VITE_SUPABASE_URL ou VITE_SUPABASE_ANON_KEY no ambiente",
    );
    return CODIGOS_DE_SAIDA.entrada;
  }
  let origin;
  try {
    origin = nucleo.normalizeSupabaseOrigin(VITE_SUPABASE_URL);
  } catch {
    // Mensagem propria em vez de deixar montarIdentidade confundir isto com
    // um valor de identidade ruim (ANOTADO da revisao A11: "VALORES: o build
    // recusaria esta linha: IDENTITY_ORIGIN" aponta para o arquivo de
    // valores quando o defeito e' o ambiente). Nunca imprime a URL inteira.
    console.error("VITE_SUPABASE_URL invalida");
    return CODIGOS_DE_SAIDA.entrada;
  }

  try {
    if (alvoNovo) conferirAlvoNovo(argumentos, origin, BootstrapError);
    nucleo.assertPublicSupabaseKey(VITE_SUPABASE_ANON_KEY);
  } catch (error) {
    console.error(
      error instanceof BootstrapError
        ? error.message
        : "VITE_SUPABASE_ANON_KEY invalida: use a chave publica deste projeto",
    );
    return CODIGOS_DE_SAIDA.entrada;
  }

  // --aplicar (bootstrap) exige --saida e recusa ANTES de tocar rede/banco:
  // descobrir so' depois de subir objetos e gravar que o relatorio nao tem
  // onde ser salvo seria pior que recusar cedo.
  if (argumentos.aplicar && argumentos.saida) {
    try {
      await fs.access(argumentos.saida);
      // ANOTADO da revisao A11 (.mjs:206): nao ecoar o caminho que o
      // operador passou em --saida (pode ser absoluto, com nome de usuario).
      console.error("o arquivo --saida ja existe, nao sobrescrevo");
      return CODIGOS_DE_SAIDA.entrada;
    } catch {
      // ENOENT esperado: arquivo nao existe, segue.
    }
  }

  // "modo" vem de aplicado, nunca da flag nem de acao: em dry-run, desfazer
  // ainda devolve acao "desfeito" com aplicado false (ANOTADO 1 da revisao
  // A11b) -- ler acao sozinho mentiria sobre o que aconteceu.
  const imprimirRelatorio = (relatorio) =>
    console.log(
      JSON.stringify(
        {
          ...relatorio,
          modo: relatorio.aplicado ? "APLICADO" : "DRY-RUN (nada gravado)",
        },
        nucleo.semArquivo,
        2,
      ),
    );
  try {
    const kit = await nucleo.lerKit(argumentos.kit, argumentos.loja);
    const valores = await lerJsonDoOperador(
      argumentos.valores,
      "--valores",
      BootstrapError,
    );
    const portas = {
      ...(alvoNovo
        ? portasAlvoNovo(
            origin,
            VITE_SUPABASE_ANON_KEY,
            chaveServico,
            fetchImpl,
            BootstrapError,
          )
        : {
            banco: fabricaPortaBanco(DATABASE_URL, nucleo),
            storage: fabricaPortaStorage(argumentos.workdirSupabase, nucleo),
          }),
      fetchImpl,
      supabaseUrl: VITE_SUPABASE_URL,
      chavePublica: VITE_SUPABASE_ANON_KEY,
    };
    if (trocarMarca) {
      // A loja e' conferida de novo DEPOIS de ler a revisao e de subir as
      // imagens, colado na escrita: o que mudar a identidade depois da leitura
      // a revisao recusa (IDENTITY_CONFLICT).
      const { gravar } = portas.banco;
      portas.banco = {
        ...portas.banco,
        async gravar(...args) {
          try {
            await trocarMarca.conferirAntesDeGravar();
          } catch {
            throw new BootstrapError(
              "ESTADO",
              "a loja nao passou na conferencia antes de gravar; a marca no banco nao mudou",
            );
          }
          return gravar(...args);
        },
      };
    }
    let relatorio;
    if (argumentos.desfazer) {
      let removerPaths = [];
      if (argumentos.subidos) {
        const anterior = await lerJsonDoOperador(
          argumentos.subidos,
          "--subidos",
          BootstrapError,
        );
        if (
          !anterior ||
          typeof anterior !== "object" ||
          !Array.isArray(anterior.subidos)
        )
          throw new BootstrapError(
            "VALORES",
            // ANOTADO da revisao A11 (.mjs:233): idem, sem ecoar o caminho
            // de --subidos.
            'arquivo --subidos ilegivel: falta campo "subidos" (array)',
          );
        removerPaths = anterior.subidos;
      } else {
        console.error(
          "aviso: sem --subidos, desfazer nao remove nenhum objeto do bucket (grava NULL so' com --aplicar)",
        );
      }
      console.log(
        `modo: desfazer -- removerPaths: ${removerPaths.length} path(s)`,
      );
      relatorio = await nucleo.desfazer(kit, valores, portas, {
        // Mesma regra do bootstrap: sem --aplicar e' dry-run (nada gravado
        // nem removido); --desfazer --aplicar executa de verdade. Correcao
        // da leitura anterior (o desfazer nao deveria "sempre aplicar" so'
        // por ser chamado pela CLI) -- ver
        // central/tarefa-A11c-desfazer-dry-run-relatorio.md.
        aplicar: argumentos.aplicar,
        removerPaths,
      });
    } else {
      const desired = nucleo.montarIdentidade(kit, valores, VITE_SUPABASE_URL);
      if (alvoNovo) await portas.conferirDominio(alvoNovo.dominio);
      const atual = await portas.banco.ler();
      const plano = nucleo.planejar(desired, atual, kit, {
        substituir: trocarMarca !== null,
      });
      console.log(
        `plano: ${plano.acao}${plano.acao === "bootstrap" ? "" : ` — ${plano.motivo}`} (revisao atual ${atual.revision})`,
      );
      if (plano.acao === "recusa") return CODIGOS_DE_SAIDA.recusa;
      relatorio = await nucleo.executar(plano, portas, {
        aplicar: argumentos.aplicar,
      });
      if (argumentos.aplicar && argumentos.saida) {
        // B1 (revisao A11, BLOQUEIA): imprimir o relatorio em stdout ANTES
        // de gravar --saida. stdout e' o canal que a hub ja captura e
        // mascara, e e' o unico que sobrevive se a gravacao do arquivo
        // falhar DEPOIS do banco ja gravado -- sem isto, a lista "subidos"
        // (o unico jeito de --desfazer --subidos saber o que remover) se
        // perdia por inteiro.
        imprimirRelatorio(relatorio);
        try {
          await fs.writeFile(
            argumentos.saida,
            JSON.stringify(relatorio, nucleo.semArquivo, 2),
            { flag: "wx" },
          );
        } catch (error) {
          // ANOTADO A1 da revisao A11d: PROVA (exit 6, "banco ja gravado")
          // so' faz sentido quando o banco de fato foi gravado NESTA rodada
          // (relatorio.aplicado === true -- plano.acao === "nada" tambem cai
          // aqui, com aplicado false, e a mensagem antiga mentia "revisao
          // null"). Sem grava, falha ao escrever --saida e' entrada invalida
          // (5), nao prova de escrita.
          //
          // ANOTADO A5 da revisao A11d: a mensagem nao ecoa mais o texto cru
          // do erro de fs (carrega o caminho absoluto, nome de usuario
          // incluso) -- so' o `code` (ENOENT etc.), que identifica a causa
          // sem vazar caminho.
          const causa = error?.code ?? "erro desconhecido";
          if (relatorio.aplicado) {
            console.error(
              `PROVA: BANCO JA GRAVADO (revisao ${relatorio.revisao}); falha ao gravar --saida (${causa})`,
            );
            return CODIGOS_DE_SAIDA.prova;
          }
          console.error(
            `falha ao gravar --saida (${causa}); nada foi gravado no banco`,
          );
          return CODIGOS_DE_SAIDA.entrada;
        }
        return CODIGOS_DE_SAIDA.ok;
      }
    }
    imprimirRelatorio(relatorio);
    return CODIGOS_DE_SAIDA.ok;
  } catch (error) {
    if (error instanceof BootstrapError) {
      console.error(`${error.code}: ${mascararComAmbiente(error.message)}`);
      return CODIGO_POR_ERRO.get(error.code) ?? CODIGOS_DE_SAIDA.entrada;
    }
    console.error("inesperado:", mascararComAmbiente(error?.stack ?? error));
    return CODIGOS_DE_SAIDA.inesperado;
  }
}

// So' executa quando este arquivo e' o modulo principal (`node
// identidade-bootstrap.mjs ...`) -- nunca quando um teste o importa
// (tests/front/identidade-bootstrap-lancador.test.ts importa `principal` e
// chama com portas falsas; sem esta guarda, o import sozinho ja tentaria
// ler process.argv/process.env reais e sair do processo do runner).
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await principal(process.argv.slice(2), process.env, {});
}
