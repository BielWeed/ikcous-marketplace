import { ArrowDown, Copy, ExternalLink } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { GuiaCredenciaisEtapas } from "./GuiaCredenciaisEtapas";

const CAMPOS = [
  {
    id: "publica",
    nome: "Public Key",
    rotulo: "Chave pública",
    acao: "Ir para a Public Key",
  },
  {
    id: "token",
    nome: "Access Token",
    rotulo: "Chave secreta",
    acao: "Ir para o Access Token",
  },
  {
    id: "avisos",
    nome: "Assinatura secreta",
    rotulo: "Senha dos avisos",
    acao: "Ir para a assinatura secreta",
  },
] as const;

export type CampoGuiaMercadoPago = (typeof CAMPOS)[number]["id"];
type EstadoCampo = "falta" | "rascunho" | "salva";

const TEXTO_DO_ESTADO = {
  falta: "Falta preencher",
  rascunho: "Falta salvar",
  salva: "Salva",
} as const;

export function GuiaMercadoPagoEtapas({
  endereco,
  ajuda,
  irParaCampo,
  progresso,
}: {
  readonly endereco: string | null | undefined;
  readonly ajuda?: ReactNode;
  readonly irParaCampo?: (campo: CampoGuiaMercadoPago) => void;
  readonly progresso?: Readonly<Record<CampoGuiaMercadoPago, EstadoCampo>>;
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

  const faltando =
    progresso && CAMPOS.find((campo) => progresso[campo.id] === "falta");
  const proximoCampo =
    faltando?.id ??
    (progresso &&
      CAMPOS.find((campo) => progresso[campo.id] === "rascunho")?.id) ??
    "publica";

  function destinos(campos: readonly (typeof CAMPOS)[number][]) {
    return (
      <ul className="guia-credenciais__destinos">
        {campos.map((campo) => (
          <li key={campo.id}>
            <div>
              <strong>{campo.nome}</strong>
              <span>{campo.rotulo} no app da loja</span>
            </div>
            {irParaCampo && (
              <button
                type="button"
                className="guia-credenciais__link"
                onClick={() => irParaCampo(campo.id)}
              >
                <ArrowDown aria-hidden="true" size={14} /> {campo.acao}
              </button>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <GuiaCredenciaisEtapas
      nome="Mercado Pago"
      id="guia-mercado-pago"
      tom="pagamento"
      acaoFinal={
        irParaCampo
          ? {
              rotulo: faltando
                ? "Preencher o que falta"
                : "Abrir minhas chaves",
              executar: () => irParaCampo(proximoCampo),
            }
          : undefined
      }
      passos={[
        {
          rotulo: "Credenciais",
          titulo: "Pegue as credenciais de produção",
          conteudo: (
            <>
              <a
                className="guia-credenciais__link"
                href="https://www.mercadopago.com.br/developers/panel/app"
                target="_blank"
                rel="noopener noreferrer"
              >
                Abrir Mercado Pago <ExternalLink aria-hidden="true" size={15} />
              </a>
              <p>
                Abra Suas integrações, escolha a aplicação desta loja e entre em
                Credenciais de produção. Ative-as se o painel pedir.
              </p>
              <p>
                Copie uma chave por vez no Mercado Pago. Volte aqui e toque no
                campo correspondente para colar.
              </p>
              {destinos(CAMPOS.slice(0, 2))}
              {ajuda}
            </>
          ),
        },
        {
          rotulo: "Avisos",
          titulo: "Configure os avisos de pagamento",
          conteudo: (
            <>
              <p>
                Na mesma aplicação, abra Webhooks, escolha Produção e cole o
                endereço abaixo.
              </p>
              {endereco ? (
                <div className="guia-credenciais__aviso space-y-2">
                  <label className="block font-semibold">
                    Endereço de notificações da loja
                    <input
                      ref={campoEndereco}
                      className="guia-credenciais__endereco"
                      value={endereco}
                      readOnly
                    />
                  </label>
                  <button
                    className="guia-credenciais__link"
                    type="button"
                    onClick={copiarEndereco}
                  >
                    <Copy aria-hidden="true" size={15} /> Copiar endereço
                  </button>
                  <div role="status">{retorno}</div>
                </div>
              ) : (
                <p className="guia-credenciais__aviso">
                  O endereço de notificações ainda não está disponível para esta
                  loja.
                </p>
              )}
              <p>
                Marque Pagamentos e Pedidos, se disponível, e salve. Depois,
                copie a assinatura gerada e volte aqui para colar.
              </p>
              {destinos(CAMPOS.slice(2))}
            </>
          ),
        },
        {
          rotulo: "Conferir",
          titulo: "Salve e confira antes de receber",
          conteudo: (
            <>
              {progresso ? (
                <dl className="guia-credenciais__resumo">
                  {CAMPOS.map((campo) => (
                    <div key={campo.id}>
                      <dt>{campo.rotulo}</dt>
                      <dd data-estado={progresso[campo.id]}>
                        {TEXTO_DO_ESTADO[progresso[campo.id]]}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p>
                  Confira a chave pública, a chave secreta e a senha dos avisos
                  em Suas chaves.
                </p>
              )}
              <p>
                Toque em Salvar chaves. O teste de conexão confere o Access
                Token. Para conferir os avisos, envie uma notificação de teste
                no Mercado Pago.
              </p>
              <p className="guia-credenciais__aviso">
                Confira também se a conta do Mercado Pago tem uma chave Pix
                cadastrada.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
