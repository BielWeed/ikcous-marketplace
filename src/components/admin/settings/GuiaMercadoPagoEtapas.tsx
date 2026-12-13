import { Copy, ExternalLink } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { GuiaCredenciaisEtapas } from "./GuiaCredenciaisEtapas";
import { SENHA_DOS_AVISOS_LA } from "./mercado-pago-conteudo";

const CAMPOS = [
  { id: "publica", rotulo: "Chave pública" },
  { id: "token", rotulo: "Chave secreta" },
  { id: "avisos", rotulo: "Senha dos avisos" },
] as const;

type EstadoCampo = "falta" | "rascunho" | "salva";

const TEXTO_DO_ESTADO = {
  falta: "Falta preencher",
  rascunho: "Falta salvar",
  salva: "Salva",
} as const;
const PAINEL_MERCADO_PAGO =
  "https://www.mercadopago.com.br/developers/panel/app";

function AbrirMercadoPago() {
  return (
    <a
      className="guia-credenciais-link"
      href={PAINEL_MERCADO_PAGO}
      target="_blank"
      rel="noopener noreferrer"
    >
      Abrir Mercado Pago <ExternalLink aria-hidden="true" size={15} />
    </a>
  );
}

export function GuiaMercadoPagoEtapas({
  endereco,
  ajuda,
  ajudaAntes = false,
  chaves,
  senhaDosAvisos,
  conferencia,
  progresso,
}: {
  readonly endereco: string | null | undefined;
  readonly ajuda?: ReactNode;
  readonly ajudaAntes?: boolean;
  readonly chaves: ReactNode;
  readonly senhaDosAvisos: ReactNode;
  readonly conferencia: ReactNode;
  readonly progresso?: Readonly<
    Record<(typeof CAMPOS)[number]["id"], EstadoCampo>
  >;
}) {
  const [retorno, setRetorno] = useState("");
  const campoEndereco = useRef<HTMLInputElement>(null);

  async function copiarEndereco() {
    if (!endereco) return;
    try {
      await navigator.clipboard.writeText(endereco);
      setRetorno("Endereço copiado.");
    } catch {
      campoEndereco.current?.focus();
      campoEndereco.current?.select();
      setRetorno("Endereço selecionado. Use Copiar no seu aparelho.");
    }
  }

  return (
    <GuiaCredenciaisEtapas
      nome="Mercado Pago"
      id="guia-mercado-pago"
      tom="pagamento"
      passos={[
        {
          rotulo: "Chaves",
          titulo: "Pegue e cole as chaves de produção",
          conteudo: (
            <>
              <AbrirMercadoPago />
              <ol className="list-decimal space-y-1 pl-5">
                <li>
                  Em <strong>Suas integrações</strong>, abra a aplicação desta
                  loja e entre em <strong>Credenciais de produção</strong>.
                  Ative as credenciais se o painel pedir.
                </li>
                <li>
                  Copie a <strong>chave pública</strong> e a{" "}
                  <strong>chave secreta</strong>, uma de cada vez, e cole nos
                  campos abaixo.
                </li>
              </ol>
              <p>
                Ainda não precisa salvar: o botão “Salvar chaves” está no passo
                3, o último.
              </p>
              {ajudaAntes ? (
                <>
                  {ajuda}
                  {chaves}
                </>
              ) : (
                <>
                  {chaves}
                  {ajuda}
                </>
              )}
            </>
          ),
        },
        {
          rotulo: "Avisos",
          titulo: "Configure os avisos de pagamento",
          conteudo: (
            <>
              <AbrirMercadoPago />
              <p>
                Na mesma aplicação, abra <strong>Notificações</strong> e entre
                na configuração dos avisos de pagamento. Escolha{" "}
                <strong>Produção</strong> e cole o endereço abaixo.
              </p>
              {endereco ? (
                <div className="guia-credenciais-aviso space-y-2">
                  <label className="block font-semibold">
                    Endereço de notificações da loja
                    <input
                      ref={campoEndereco}
                      className="guia-credenciais-endereco"
                      value={endereco}
                      readOnly
                    />
                  </label>
                  <button
                    className="guia-credenciais-link"
                    type="button"
                    onClick={copiarEndereco}
                  >
                    <Copy aria-hidden="true" size={15} /> Copiar endereço
                  </button>
                  <div role="status">{retorno}</div>
                </div>
              ) : (
                <p className="guia-credenciais-aviso">
                  O endereço de notificações ainda não está disponível para esta
                  loja.
                </p>
              )}
              <p>
                Marque <strong>Order (Mercado Pago)</strong> e, se aparecer,{" "}
                <strong>Pagamentos</strong>, e salve no Mercado Pago. Copie a{" "}
                <strong>senha dos avisos</strong> (lá aparece como “
                {SENHA_DOS_AVISOS_LA}”) e cole abaixo.
              </p>
              {senhaDosAvisos}
              <p>
                Para salvar, toque em “Já fiz, próximo passo” e depois em
                “Salvar chaves”.
              </p>
            </>
          ),
        },
        {
          rotulo: "Conferência",
          titulo: "Salve e teste a conexão",
          conteudo: (
            <>
              {progresso && (
                <dl className="guia-credenciais-resumo">
                  {CAMPOS.map((campo) => (
                    <div key={campo.id}>
                      <dt>{campo.rotulo}</dt>
                      <dd data-estado={progresso[campo.id]}>
                        {TEXTO_DO_ESTADO[progresso[campo.id]]}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <p>
                Ao salvar chaves novas, o app testa a conexão. Use{" "}
                <strong>Testar conexão</strong> para conferir de novo.
              </p>
              <p>
                Testar conexão não confere os avisos. Para isso, envie uma
                notificação de teste no painel do Mercado Pago.
              </p>
              {conferencia}
            </>
          ),
        },
      ]}
    />
  );
}
