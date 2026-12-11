import { LocalBufferedInput } from "@/components/admin/LocalBufferedInput";
import {
  RascunhosBufferizados,
  useRascunhosBufferizados,
} from "@/components/admin/rascunhos-bufferizados";
import { type EnderecoDoCep, useBuscaCep } from "@/hooks/useBuscaCep";
import {
  type EnderecoGravado,
  type PartesDoEndereco,
  divergenciaDoEndereco,
  formatarCepDaLoja,
  lerEnderecoConferido,
  montarEnderecoDaLoja,
  motivoDoEnderecoIncompleto,
  normalizarPartes,
} from "@/lib/endereco-da-loja";
import { AlertTriangle, Loader2 } from "lucide-react";
import {
  type MutableRefObject,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

// Bloco "Endereço da loja" de Minha loja (painel simples §4): a FONTE ÚNICA do
// endereço. A lojista digita o CEP, a tela preenche rua, bairro, cidade e UF, e
// falta só o número. O componente guarda as PARTES e devolve, a cada mudança,
// as quatro colunas que já existem (`originCep`, `storeAddress`, `storeCity`,
// `storeState`) — quem salva é a tela (um Salvar, uma chamada).
//
// O que ele NÃO faz: gravar. E o CEP só se edita aqui — o Frete passa a ler.

/** Os quatro valores que o endereço grava (ver `montarEnderecoDaLoja`). */
export type ValoresDoEndereco = EnderecoGravado;

export interface MudancaDoEndereco {
  /** As 4 colunas prontas para gravar; `null` se incompleto ou se foi limpo. */
  readonly valores: ValoresDoEndereco | null;
  /** Por que ainda não dá para gravar (texto da lojista); `null` = pode. */
  readonly motivo: string | null;
  /** Difere do que está salvo? Sem isto a tela mandaria o endereço de graça. */
  readonly alterado: boolean;
}

interface EnderecoDaLojaProps {
  /** O que está salvo (`config.originCep` etc.). */
  readonly originCep: string | null | undefined;
  readonly storeAddress: string | null | undefined;
  readonly storeCity: string | null | undefined;
  readonly storeState: string | null | undefined;
  readonly onMudou: (mudanca: MudancaDoEndereco) => void;
  readonly onRascunhoMudou?: (pendente: boolean) => void;
  readonly lerMudancaAoVivoRef?: MutableRefObject<
    (() => MudancaDoEndereco) | null
  >;
  readonly disabled?: boolean;
  readonly remocaoBloqueada?: boolean;
}

const CAMPO =
  "h-11 w-full rounded-xl border border-admin-border bg-black/50 px-3.5 text-sm text-white placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-gold/60 disabled:opacity-50";
const ROTULO = "text-sm text-zinc-300";

const PARTES_VAZIAS: PartesDoEndereco = {
  cep: "",
  rua: "",
  numero: "",
  complemento: "",
  bairro: "",
  cidade: "",
  uf: "",
};

function digitosDoCep(cep: string): string {
  return cep.replace(/\D/g, "");
}

/** Mesmo endereço pelas MESMAS regras com que ele é gravado (vírgula,
 * travessão, espaços, hífen do CEP, caixa da UF — ver `normalizarPartes`). */
function mesmasPartes(a: PartesDoEndereco, b: PartesDoEndereco): boolean {
  const x = normalizarPartes(a);
  const y = normalizarPartes(b);
  return (
    x.cep === y.cep &&
    x.rua === y.rua &&
    x.numero === y.numero &&
    x.complemento === y.complemento &&
    x.bairro === y.bairro &&
    x.cidade === y.cidade &&
    x.uf === y.uf
  );
}

// Tamanhos que o formato e a identidade aguentam (a cidade vai no pacote da
// `save_store_identity`, que recusa mais de 160).
const MAXIMO = {
  rua: 120,
  numero: 20,
  complemento: 80,
  bairro: 80,
  cidade: 160,
} as const;

interface Salvo {
  readonly partes: PartesDoEndereco;
  /** O texto antigo, quando existe e NÃO se lê no formato novo. */
  readonly textoAntigo: string | null;
}

/** O que está salvo, em partes. Texto antigo ilegível não vira partes: a
 * cidade e o CEP salvos ficam, o resto fica em branco e o texto vai à vista. */
function lerSalvo(
  originCep: string | null | undefined,
  storeAddress: string | null | undefined,
  storeCity: string | null | undefined,
  storeState: string | null | undefined,
): Salvo {
  // Endereço retirado explicitamente. O CEP que sobrou é do frete,
  // não um campo preenchido no endereço público.
  if (storeAddress === "") return { partes: PARTES_VAZIAS, textoAntigo: null };
  const lido = lerEnderecoConferido(storeAddress, originCep);
  if (lido) return { partes: lido, textoAntigo: null };
  const texto = (storeAddress ?? "").trim();
  return {
    partes: {
      ...PARTES_VAZIAS,
      cep: formatarCepDaLoja(originCep),
      cidade: (storeCity ?? "").trim(),
      uf: (storeState ?? "").trim().toUpperCase(),
    },
    textoAntigo: texto || null,
  };
}

type ModoDaBusca = "preencher" | "completar" | "conferir";

function avaliarEstadoDoEndereco(entrada: {
  readonly partes: PartesDoEndereco;
  readonly salvo: Salvo;
  readonly textoAntigoParaRetirar: string | null;
  readonly buscando: boolean;
  readonly modoDoResultado: ModoDaBusca;
  readonly resultado: ReturnType<typeof useBuscaCep>["resultado"];
  readonly enderecoDeAntesDoCep: PartesDoEndereco | null;
}) {
  const {
    partes,
    salvo,
    textoAntigoParaRetirar,
    buscando,
    modoDoResultado,
    resultado,
    enderecoDeAntesDoCep,
  } = entrada;
  // CEP trocado e busca no ar: o CEP já é o novo, mas rua/bairro/cidade ainda
  // são os do CEP de antes — não vale gravar até a busca responder. (Só a
  // busca que REFAZ o endereço: conferir/completar não trocam o que está salvo.)
  const refazendoPeloCep = buscando && modoDoResultado === "preencher";
  const vazio = Object.values(partes).every((valor) => valor.trim() === "");
  // Um endereço legado pode existir mesmo com todos os campos já vazios.
  const retirandoTextoAntigo =
    vazio &&
    salvo.textoAntigo !== null &&
    salvo.textoAntigo === textoAntigoParaRetirar;
  const alterado = retirandoTextoAntigo || !mesmasPartes(partes, salvo.partes);
  // CEP trocado cuja busca NÃO confirmou o endereço novo, com o endereço ainda
  // igual ao de antes dele: gravar levaria o CEP novo junto da rua do CEP
  // velho. Mexer em qualquer campo do endereço desfaz a trava (ela afirma que
  // aquele endereço é daquele CEP, que pode ser novo demais para os
  // provedores). "Não encontrado" (nenhum provedor conhece) e falha da busca
  // (`indisponivel`, `demorou`) travam igual — a falha não prova que o CEP não
  // existe (a mensagem é outra), mas também não prova que o endereço de antes
  // serve. Sem alteração não há o que gravar, então também não há trava.
  const buscaSemEndereco =
    alterado &&
    resultado !== null &&
    resultado.tipo !== "achou" &&
    modoDoResultado === "preencher" &&
    enderecoDeAntesDoCep !== null &&
    mesmasPartes(partes, enderecoDeAntesDoCep);
  const buscaFalhou = buscaSemEndereco && resultado?.tipo !== "naoEncontrado";
  const motivo = vazio
    ? null
    : (motivoDoEnderecoIncompleto(partes) ??
      (refazendoPeloCep
        ? "aguarde a busca do CEP terminar."
        : buscaFalhou
          ? "não conseguimos buscar o CEP novo. Tente de novo ou preencha rua e cidade."
          : buscaSemEndereco
            ? "esse CEP não foi encontrado. Confira os números do CEP ou corrija o endereço aqui embaixo."
            : null));
  return { vazio, retirandoTextoAntigo, alterado, buscaFalhou, motivo };
}

export const EnderecoDaLoja = memo(function EnderecoDaLoja({
  originCep,
  storeAddress,
  storeCity,
  storeState,
  onMudou,
  onRascunhoMudou,
  lerMudancaAoVivoRef,
  disabled = false,
  remocaoBloqueada = false,
}: EnderecoDaLojaProps) {
  const {
    registro: informarRascunho,
    temRascunhoPendente,
    descarregarRascunhos,
  } = useRascunhosBufferizados({ propagarAoPai: true });
  const onRascunhoMudouRef = useRef(onRascunhoMudou);
  useLayoutEffect(() => {
    onRascunhoMudouRef.current = onRascunhoMudou;
  });
  useEffect(() => {
    onRascunhoMudouRef.current?.(temRascunhoPendente);
  }, [temRascunhoPendente]);
  useEffect(() => () => onRascunhoMudouRef.current?.(false), []);
  const salvo = useMemo(
    () => lerSalvo(originCep, storeAddress, storeCity, storeState),
    [originCep, storeAddress, storeCity, storeState],
  );
  const [partes, setPartes] = useState<PartesDoEndereco>(salvo.partes);
  const partesRef = useRef<PartesDoEndereco>(salvo.partes);
  const atualizarPartes = useCallback(
    (
      proximo:
        | PartesDoEndereco
        | ((atual: PartesDoEndereco) => PartesDoEndereco),
    ) => {
      const novo =
        typeof proximo === "function" ? proximo(partesRef.current) : proximo;
      partesRef.current = novo;
      setPartes(novo);
    },
    [],
  );
  const [textoAntigoParaRetirar, setTextoAntigoParaRetirar] = useState<
    string | null
  >(null);
  const textoAntigoParaRetirarRef = useRef<string | null>(null);

  // Dado que chega do banco (hidratação, outro ator, o próprio save) só
  // substitui a tela se a lojista NÃO tinha mexido desde o salvo anterior.
  const salvoAnterior = useRef(salvo.partes);
  useEffect(() => {
    const anterior = salvoAnterior.current;
    salvoAnterior.current = salvo.partes;
    if (mesmasPartes(anterior, salvo.partes)) return;
    if (mesmasPartes(partesRef.current, anterior)) {
      partesRef.current = salvo.partes;
      setPartes(salvo.partes);
    }
  }, [salvo.partes]);

  // ── Busca do CEP ──────────────────────────────────────────────────────
  // "preencher": a lojista MUDOU o CEP — rua/bairro/cidade/UF vêm dele.
  // "completar": o CEP é o mesmo (foco e saída do campo, loja de antes sem
  //   rua) — só os campos VAZIOS são preenchidos; o que está escrito fica.
  // "conferir": o CEP já estava salvo — só descobre a cidade dele para o
  //   aviso de divergência, sem tocar nos campos.
  const buscaAtual = useRef<{ modo: ModoDaBusca; cep: string }>({
    modo: "preencher",
    cep: "",
  });
  const [modoDoResultado, setModoDoResultado] =
    useState<ModoDaBusca>("preencher");
  const modoDoResultadoRef = useRef<ModoDaBusca>("preencher");
  // O que cada CEP respondeu nesta tela: não pergunta de novo.
  const enderecosDoCep = useRef(new Map<string, EnderecoDoCep>());
  // O endereço que estava na tela quando a lojista TROCOU o CEP. Se esse CEP
  // novo for "não encontrado", rua/número/cidade/UF continuam sendo os do CEP
  // de antes: enquanto ela não os tocar, o par CEP+endereço é uma mistura.
  const [enderecoDeAntesDoCep, setEnderecoDeAntesDoCep] =
    useState<PartesDoEndereco | null>(null);
  const enderecoDeAntesDoCepRef = useRef<PartesDoEndereco | null>(null);
  const [cidadeDoCep, setCidadeDoCep] = useState<{
    cep: string;
    cidade: string;
    uf: string;
  } | null>(null);

  // `soVazios`: não pisa no que já está escrito (rua digitada à mão etc.).
  const aplicarEndereco = (endereco: EnderecoDoCep, soVazios: boolean) =>
    atualizarPartes((atual) => {
      const escolhe = (escrito: string, doCep: string | undefined) =>
        soVazios && escrito.trim() !== "" ? escrito : (doCep ?? "");
      return {
        ...atual,
        rua: escolhe(atual.rua, endereco.logradouro),
        bairro: escolhe(atual.bairro, endereco.bairro),
        cidade: escolhe(atual.cidade, endereco.localidade),
        uf: escolhe(atual.uf, endereco.uf),
      };
    });

  const aoEncontrar = (endereco: EnderecoDoCep) => {
    const { modo, cep } = buscaAtual.current;
    enderecosDoCep.current.set(cep, endereco);
    setCidadeDoCep({
      cep,
      cidade: endereco.localidade ?? "",
      uf: endereco.uf ?? "",
    });
    // O CEP novo troca rua/bairro/cidade/UF (os de antes eram de outro CEP);
    // número e complemento ficam — foi ela quem digitou.
    if (modo === "preencher") aplicarEndereco(endereco, false);
    if (modo === "completar") aplicarEndereco(endereco, true);
  };
  const { buscando, buscar, resultado, limpar } = useBuscaCep(aoEncontrar, {
    avisarPorToast: false,
  });
  const buscandoAoVivoRef = useRef(buscando);
  const resultadoAoVivoRef = useRef(resultado);
  useEffect(() => {
    buscandoAoVivoRef.current = buscando;
    resultadoAoVivoRef.current = resultado;
  }, [buscando, resultado]);

  const iniciarBusca = useCallback(
    (modo: ModoDaBusca, cepLimpo: string) => {
      buscaAtual.current = { modo, cep: cepLimpo };
      modoDoResultadoRef.current = modo;
      buscandoAoVivoRef.current = true;
      resultadoAoVivoRef.current = null;
      setModoDoResultado(modo);
      void buscar(cepLimpo);
    },
    [buscar],
  );

  // Ao abrir a tela com CEP e cidade salvos, confere uma vez se o CEP é dessa
  // cidade. Rede fora ou CEP desconhecido: fica quieto (não é o que ela veio
  // fazer aqui).
  const cepSalvo = digitosDoCep(salvo.partes.cep);
  const temCidadeSalva = salvo.partes.cidade.trim() !== "";
  useEffect(() => {
    if (cepSalvo.length !== 8 || !temCidadeSalva) return;
    if (enderecosDoCep.current.has(cepSalvo)) return;
    iniciarBusca("conferir", cepSalvo);
  }, [cepSalvo, temCidadeSalva, iniciarBusca]);

  // O campo entrega o valor a cada saída (blur), mudando ou não: só o CEP
  // que MUDOU refaz o endereço.
  const mudarCep = (bruto: string) => {
    const partesAtuais = partesRef.current;
    const formatado = formatarCepDaLoja(bruto);
    const limpo = digitosDoCep(formatado);
    const mudou = limpo !== digitosDoCep(partesAtuais.cep);
    atualizarPartes((atual) => ({ ...atual, cep: formatado }));
    if (limpo.length !== 8) {
      if (mudou) {
        buscandoAoVivoRef.current = false;
        resultadoAoVivoRef.current = null;
        limpar();
      }
      return;
    }
    if (mudou) {
      const antesDoCep = { ...partesAtuais, cep: formatado };
      enderecoDeAntesDoCepRef.current = antesDoCep;
      setEnderecoDeAntesDoCep(antesDoCep);
      iniciarBusca("preencher", limpo);
      return;
    }
    const jaRespondeu = enderecosDoCep.current.get(limpo);
    if (jaRespondeu) {
      aplicarEndereco(jaRespondeu, true);
      return;
    }
    const buscaDesteCep = buscaAtual.current.cep === limpo;
    const preenchendo =
      buscaDesteCep && buscaAtual.current.modo === "preencher";
    if (preenchendo && buscandoAoVivoRef.current) return; // a busca em andamento já preenche tudo
    iniciarBusca(preenchendo ? "preencher" : "completar", limpo);
  };

  const mudar = (campo: keyof PartesDoEndereco) => (valor: string) =>
    atualizarPartes((atual) => ({
      ...atual,
      [campo]: campo === "uf" ? valor.toUpperCase().slice(0, 2) : valor,
    }));

  // ── O que a tela de cima recebe ───────────────────────────────────────
  const { vazio, retirandoTextoAntigo, alterado, buscaFalhou, motivo } =
    avaliarEstadoDoEndereco({
      partes,
      salvo,
      textoAntigoParaRetirar,
      buscando,
      modoDoResultado,
      resultado,
      enderecoDeAntesDoCep,
    });
  const valores = useMemo(
    () => (vazio || motivo ? null : montarEnderecoDaLoja(partes)),
    [vazio, motivo, partes],
  );

  useLayoutEffect(() => {
    if (!lerMudancaAoVivoRef) return;
    lerMudancaAoVivoRef.current = () => {
      descarregarRascunhos();
      const atual = avaliarEstadoDoEndereco({
        partes: partesRef.current,
        salvo,
        textoAntigoParaRetirar: textoAntigoParaRetirarRef.current,
        buscando: buscandoAoVivoRef.current,
        modoDoResultado: modoDoResultadoRef.current,
        resultado: resultadoAoVivoRef.current,
        enderecoDeAntesDoCep: enderecoDeAntesDoCepRef.current,
      });
      return {
        valores:
          atual.vazio || atual.motivo
            ? null
            : montarEnderecoDaLoja(partesRef.current),
        motivo: atual.motivo,
        alterado: atual.alterado,
      };
    };
    return () => {
      lerMudancaAoVivoRef.current = null;
    };
  }, [lerMudancaAoVivoRef, descarregarRascunhos, salvo]);

  // Quem chama pode passar uma função nova a cada render; ela fica numa ref
  // (atualizada antes do aviso) para o aviso sair só quando algo MUDA.
  const onMudouRef = useRef(onMudou);
  useLayoutEffect(() => {
    onMudouRef.current = onMudou;
  });
  useEffect(() => {
    onMudouRef.current({ valores, motivo, alterado });
  }, [valores, motivo, alterado]);
  useEffect(
    () => () =>
      onMudouRef.current({ valores: null, motivo: null, alterado: false }),
    [],
  );

  const aviso =
    cidadeDoCep && cidadeDoCep.cep === digitosDoCep(partes.cep)
      ? divergenciaDoEndereco(
          cidadeDoCep.cidade,
          cidadeDoCep.uf,
          partes.cidade,
          partes.uf,
        )
      : null;

  // Sem rua, cidade etc. antes da busca não há "o que foi mantido": a frase
  // passa a dizer que ela mesma pode preencher (os campos estão sempre na tela).
  // Antes de trocar o CEP, "antes" é o endereço salvo.
  const antesDaBusca = enderecoDeAntesDoCep ?? salvo.partes;
  const naoHaviaEndereco = [
    antesDaBusca.rua,
    antesDaBusca.numero,
    antesDaBusca.complemento,
    antesDaBusca.bairro,
    antesDaBusca.cidade,
    antesDaBusca.uf,
  ].every((parte) => parte.trim() === "");

  const mensagemDaBusca =
    modoDoResultado === "conferir" || !resultado
      ? null
      : resultado.tipo === "naoEncontrado"
        ? naoHaviaEndereco
          ? "CEP não encontrado. Se o CEP está certo, preencha rua e cidade abaixo."
          : "CEP não encontrado. Confira os números; o que estava preenchido foi mantido."
        : resultado.tipo === "achou"
          ? null
          : "Não foi possível buscar o CEP agora. Preencha o endereço à mão.";

  return (
    <RascunhosBufferizados.Provider value={informarRascunho}>
      <div className="space-y-4">
        {salvo.textoAntigo && (
          <div className="rounded-xl border border-amber-400/30 bg-amber-400/5 p-3.5 text-sm text-zinc-200">
            <p className="text-xs text-zinc-400">Endereço salvo até agora</p>
            <p className="mt-1 break-words">{salvo.textoAntigo}</p>
            <p className="mt-2 text-amber-300">
              Confirme pelo CEP: digite o CEP e o número abaixo para guardar o
              endereço no formato novo.
            </p>
            {!retirandoTextoAntigo && (
              <button
                type="button"
                disabled={disabled}
                className="mt-2 min-h-11 text-sm font-semibold underline disabled:opacity-50"
                onClick={() => {
                  limpar();
                  buscandoAoVivoRef.current = false;
                  resultadoAoVivoRef.current = null;
                  textoAntigoParaRetirarRef.current = salvo.textoAntigo;
                  setTextoAntigoParaRetirar(salvo.textoAntigo);
                  atualizarPartes(PARTES_VAZIAS);
                }}
              >
                Retirar endereço público
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-1">
            <label htmlFor="endereco-cep" className={ROTULO}>
              CEP da loja
            </label>
            <div className="mt-2">
              <LocalBufferedInput
                id="endereco-cep"
                value={partes.cep}
                onFlush={mudarCep}
                disabled={disabled}
                inputMode="numeric"
                autoComplete="postal-code"
                placeholder="00000-000"
                className={CAMPO}
              />
            </div>
            {buscando && (
              <p
                role="status"
                className="mt-1.5 flex items-center gap-1.5 text-xs text-zinc-400"
              >
                <Loader2 className="size-3.5 animate-spin" />
                Buscando o CEP…
              </p>
            )}
          </div>
        </div>

        {mensagemDaBusca && (
          <p role="status" className="text-sm text-amber-300">
            {mensagemDaBusca}
            {buscaFalhou && (
              <button
                type="button"
                onClick={() =>
                  iniciarBusca("preencher", digitosDoCep(partes.cep))
                }
                disabled={disabled}
                className="ml-2 font-semibold underline underline-offset-2 disabled:opacity-50"
              >
                Tentar de novo
              </button>
            )}
          </p>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label htmlFor="endereco-rua" className={ROTULO}>
              Rua
            </label>
            <div className="mt-2">
              <LocalBufferedInput
                id="endereco-rua"
                value={partes.rua}
                onFlush={mudar("rua")}
                maxLength={MAXIMO.rua}
                disabled={disabled}
                autoComplete="address-line1"
                className={CAMPO}
              />
            </div>
          </div>
          <div>
            <label htmlFor="endereco-numero" className={ROTULO}>
              Número
            </label>
            <div className="mt-2">
              <LocalBufferedInput
                id="endereco-numero"
                value={partes.numero}
                onFlush={mudar("numero")}
                maxLength={MAXIMO.numero}
                disabled={disabled}
                placeholder="Ex.: 1578"
                className={CAMPO}
              />
            </div>
          </div>
          <div>
            <label htmlFor="endereco-complemento" className={ROTULO}>
              Complemento <span className="text-zinc-500">(opcional)</span>
            </label>
            <div className="mt-2">
              <LocalBufferedInput
                id="endereco-complemento"
                value={partes.complemento}
                onFlush={mudar("complemento")}
                maxLength={MAXIMO.complemento}
                disabled={disabled}
                className={CAMPO}
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="endereco-bairro" className={ROTULO}>
              Bairro
            </label>
            <div className="mt-2">
              <LocalBufferedInput
                id="endereco-bairro"
                value={partes.bairro}
                onFlush={mudar("bairro")}
                maxLength={MAXIMO.bairro}
                disabled={disabled}
                className={CAMPO}
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="endereco-cidade" className={ROTULO}>
              Cidade
            </label>
            <div className="mt-2">
              <LocalBufferedInput
                id="endereco-cidade"
                value={partes.cidade}
                onFlush={mudar("cidade")}
                maxLength={MAXIMO.cidade}
                disabled={disabled}
                autoComplete="address-level2"
                className={CAMPO}
              />
            </div>
          </div>
          <div>
            <label htmlFor="endereco-uf" className={ROTULO}>
              UF
            </label>
            <div className="mt-2">
              <LocalBufferedInput
                id="endereco-uf"
                value={partes.uf}
                onFlush={mudar("uf")}
                disabled={disabled}
                autoComplete="address-level1"
                maxLength={2}
                placeholder="SP"
                className={CAMPO}
              />
            </div>
          </div>
        </div>

        {aviso && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/5 p-3.5 text-sm text-amber-200"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-300" />
            <span>{aviso}</span>
          </p>
        )}

        {vazio && alterado && (
          <p role="status" className="text-sm text-zinc-300">
            {remocaoBloqueada
              ? "Sua loja oferece retirada, e a retirada precisa deste endereço. Para tirar o endereço da vitrine, desligue a retirada em Ajustes → Entrega e frete."
              : "Ao salvar, o endereço sai da vitrine. O CEP do frete não muda."}
          </p>
        )}

        {motivo && (
          <p role="status" className="text-sm text-zinc-300">
            Para salvar o endereço: {motivo}
          </p>
        )}

        <p className="text-xs leading-relaxed text-zinc-400">
          Este é também o endereço de onde saem as entregas. Se você usa o
          Melhor Envio, as etiquetas saem com o endereço da sua conta Melhor
          Envio — confira se é este mesmo.
        </p>
      </div>
    </RascunhosBufferizados.Provider>
  );
});
