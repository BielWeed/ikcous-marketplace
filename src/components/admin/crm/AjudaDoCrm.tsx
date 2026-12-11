import { AdminHelpModal } from "@/components/admin/AdminHelpModal";
import { NOMES_DO_PAINEL } from "@/config/nomes-do-painel";

/**
 * "Como ler os relatórios" — a ajuda que era do Dashboard, agora dos
 * Relatórios (`admin-crm`). A ajuda antiga já chegou a documentar três KPIs que a tela
 * nunca teve (teste ajuda-do-dashboard-descreve-os-kpis-da-tela) — por isso
 * "Histórico completo (Visão geral)" abaixo descreve EXATAMENTE os blocos
 * que sobraram lá (Performance, Inteligência por categoria, Produtos mais
 * lucrativos). O carrossel "Métricas principais" (Volume total, Total de
 * pedidos, Ticket médio, Clientes únicos, de toda a vida da loja) saiu em
 * 28/09/2026: duplicava os 8 números do período que já aparecem no topo da
 * Visão geral.
 */
export function AjudaDoCrm({
  isOpen,
  onClose,
}: Readonly<{ isOpen: boolean; onClose: () => void }>) {
  return (
    <AdminHelpModal
      fecharAoVoltar
      isOpen={isOpen}
      onClose={onClose}
      title="Como ler os relatórios"
    >
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-zinc-400">
          A tela {NOMES_DO_PAINEL["admin-crm"]} junta o app e a loja física numa
          visão só: escolha o período no topo (Hoje, 7, 30 ou 90 dias, Mês ou
          Ano) e os números do período passam a contar aquele intervalo,
          comparados com o intervalo anterior. A lista de clientes e o histórico
          completo olham a vida inteira da loja; os valores dos grupos de
          clientes e a receita em risco somam os últimos 24 meses. Só entra
          dinheiro que entrou de verdade.
        </p>

        <div className="space-y-3">
          <h4 className="border-l-2 border-admin-gold pl-2 text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400">
            As abas
          </h4>
          <ul className="list-inside list-disc space-y-2 text-xs text-zinc-400">
            <li>
              <strong className="text-white">Visão geral:</strong> receita,
              pedidos, valor médio por venda, clientes, recompra, total já
              comprado por cliente (quanto um cliente já gastou, em média),
              receita em risco (últimos 24 meses) e taxa de devolução — e,
              abaixo, o histórico completo da loja. A primeira compra válida é a
              primeira compra paga de cada cliente identificado, sem contar
              compras canceladas ou devolvidas.
            </li>
            <li>
              <strong className="text-white">Clientes:</strong> a lista mostra
              todo mundo — quem já comprou, separado em grupos (pela última
              compra, pela frequência e pelo quanto gastou nos últimos 24 meses)
              — Melhores clientes, Fiéis, Podem não voltar, Parados há muito
              tempo e outros —, quem fez pedido e não pagou ("Pediu e não
              pagou") e quem se cadastrou e ainda não comprou ("Cadastrado,
              nunca comprou"). A lista mostra o total de toda a história de cada
              cliente; os valores exibidos nos grupos somam só os últimos 24
              meses. Toque num grupo para filtrar a lista; o botão de WhatsApp
              abre a conversa com um texto pronto para aquele grupo.
            </li>
            <li>
              <strong className="text-white">Canais:</strong> app × loja física
              (receita, pedidos e valor médio por venda) e o mix de formas de
              pagamento.
            </li>
            <li>
              <strong className="text-white">Funil e pedidos:</strong> de
              visitas a pedidos pagos. Cada vez que alguém abre a loja conta uma
              visita: o mesmo celular abrindo duas vezes conta duas, e quem vem
              pelo WhatsApp muitas vezes aparece como "direto", porque o
              WhatsApp não diz de onde a pessoa veio. Produtos vistos ainda não
              são medidos. As aberturas do seu próprio painel não contam, e a
              pré-visualização da barra de endereço do Chrome pode não contar.
              Abaixo, os pedidos por status com a idade do mais antigo parado.
            </li>
          </ul>
        </div>

        <div className="space-y-3">
          <h4 className="border-l-2 border-admin-gold pl-2 text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400">
            Histórico completo (Visão geral)
          </h4>
          <ul className="list-inside list-disc space-y-2 text-xs text-zinc-400">
            <li>
              <strong className="text-white">Histórico da loja:</strong>{" "}
              Histórico de pedidos e faturamento ao longo do tempo em gráficos
              interativos. O lucro dos gráficos desconta as devoluções e os
              estornos no dia da venda; a aba Resultado do Financeiro os conta
              no dia em que o dinheiro saiu.
            </li>
            <li>
              <strong className="text-white">Vendas por categoria:</strong>{" "}
              Divisão proporcional de faturamento, volume de vendas e valor
              médio por venda por categoria de produto.
            </li>
            <li>
              <strong className="text-white">
                Produtos que mais dão lucro:
              </strong>{" "}
              Os cinco produtos com maior lucro (preço de venda menos o custo
              cadastrado, descontadas as devoluções e os estornos) em pedidos
              válidos de todo o período. Venda sem custo (nem guardado no dia,
              nem cadastrado hoje) fica fora da conta do lucro, e a tela avisa
              quantos produtos ficaram de fora. Para achar os sem custo hoje,
              toque em "Cadastrar custo" no cartão "Produtos que mais dão
              lucro", ou abra Produtos e toque no aviso "produtos sem custo ·
              lucro parcial" no topo; cadastre o custo para ele entrar. A venda
              de um produto que já tinha custo guarda o custo do dia: mudar o
              custo depois não altera o lucro dela. As vendas feitas sem custo
              cadastrado, e as feitas antes de o app passar a guardar o custo do
              dia, usam o custo de hoje.
            </li>
          </ul>
        </div>
      </div>
    </AdminHelpModal>
  );
}
