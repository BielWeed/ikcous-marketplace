// O que a CLI 3.0.0 faz com o eszip DEPOIS do contêiner, no próprio processo
// (supabase/cli v3.0.0, apps/cli/src/shared/functions/deploy.ts,
// bundleFunctionWithDocker): prefixo "EZBR" + brotli qualidade 6 + sha256.
// Imprime: <bytes do eszip> <bytes comprimidos>. Sai 1 se o eszip não existe.
"use strict";
const { readFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { brotliCompressSync, constants } = require("node:zlib");

const eszip = readFileSync(process.argv[2]);
const comprimido = Buffer.concat([
  Buffer.from("EZBR"),
  brotliCompressSync(eszip, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 6 },
  }),
]);
createHash("sha256").update(comprimido).digest("hex");
process.stdout.write(`${eszip.length} ${comprimido.length}\n`);
