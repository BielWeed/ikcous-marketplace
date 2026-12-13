export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  public: {
    Tables: {
      // Contrato aditivo da 20261330; não consultar store_config para este dado privado.
      config_mototaxi: {
        Row: { id: number; whatsapp: string | null; nome: string | null };
        Insert: { id?: number; whatsapp?: string | null; nome?: string | null };
        Update: { id?: number; whatsapp?: string | null; nome?: string | null };
        Relationships: [];
      };
      _ninja_migrations: {
        Row: {
          applied_at: string | null;
          checksum: string | null;
          filename: string | null;
          id: number;
        };
        Insert: {
          applied_at?: string | null;
          checksum?: string | null;
          filename?: string | null;
          id?: number;
        };
        Update: {
          applied_at?: string | null;
          checksum?: string | null;
          filename?: string | null;
          id?: number;
        };
        Relationships: [];
      };
      _retrato_business_hours_20261029: {
        Row: {
          business_hours: string | null;
          id: number | null;
        };
        Insert: {
          business_hours?: string | null;
          id?: number | null;
        };
        Update: {
          business_hours?: string | null;
          id?: number | null;
        };
        Relationships: [];
      };
      _retrato_primary_color_20260980: {
        Row: {
          id: number | null;
          primary_color: string | null;
        };
        Insert: {
          id?: number | null;
          primary_color?: string | null;
        };
        Update: {
          id?: number | null;
          primary_color?: string | null;
        };
        Relationships: [];
      };
      analytics_events: {
        Row: {
          created_at: string | null;
          event_type: string;
          id: string;
          metadata: Json | null;
          product_id: string | null;
          source_view: string | null;
          user_id: string | null;
        };
        Insert: {
          created_at?: string | null;
          event_type: string;
          id?: string;
          metadata?: Json | null;
          product_id?: string | null;
          source_view?: string | null;
          user_id?: string | null;
        };
        Update: {
          created_at?: string | null;
          event_type?: string;
          id?: string;
          metadata?: Json | null;
          product_id?: string | null;
          source_view?: string | null;
          user_id?: string | null;
        };
        Relationships: [];
      };
      answers: {
        Row: {
          answer: string;
          created_at: string;
          id: string;
          question_id: string;
          user_id: string;
        };
        Insert: {
          answer: string;
          created_at?: string;
          id?: string;
          question_id: string;
          user_id: string;
        };
        Update: {
          answer?: string;
          created_at?: string;
          id?: string;
          question_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "answers_question_id_fkey";
            columns: ["question_id"];
            isOneToOne: false;
            referencedRelation: "questions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "answers_question_id_fkey";
            columns: ["question_id"];
            isOneToOne: false;
            referencedRelation: "vw_questions_with_answers_count";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "answers_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fk_answers_user_public_profiles";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "public_profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      answers_dedup_backup_20260812: {
        Row: {
          answer: string;
          apagado_em: string;
          created_at: string;
          id: string;
          question_id: string;
          user_id: string;
        };
        Insert: {
          answer: string;
          apagado_em?: string;
          created_at: string;
          id: string;
          question_id: string;
          user_id: string;
        };
        Update: {
          answer?: string;
          apagado_em?: string;
          created_at?: string;
          id?: string;
          question_id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      app_settings: {
        Row: {
          created_at: string | null;
          description: string | null;
          key: string;
          updated_at: string | null;
          value: string;
        };
        Insert: {
          created_at?: string | null;
          description?: string | null;
          key: string;
          updated_at?: string | null;
          value: string;
        };
        Update: {
          created_at?: string | null;
          description?: string | null;
          key?: string;
          updated_at?: string | null;
          value?: string;
        };
        Relationships: [];
      };
      assinatura_da_loja: {
        Row: {
          atualizado_em: string;
          ciclo: string;
          gerenciar_url: string | null;
          id: number;
          inicio_em: string | null;
          observacao: string | null;
          pausa_em: string | null;
          plano: string;
          proxima_cobranca_em: string | null;
          recursos: string[];
          status: string;
          suporte_whatsapp: string | null;
          teste_ate: string | null;
          valor_mensal: number | null;
        };
        Insert: {
          atualizado_em?: string;
          ciclo?: string;
          gerenciar_url?: string | null;
          id?: number;
          inicio_em?: string | null;
          observacao?: string | null;
          pausa_em?: string | null;
          plano: string;
          proxima_cobranca_em?: string | null;
          recursos?: string[];
          status: string;
          suporte_whatsapp?: string | null;
          teste_ate?: string | null;
          valor_mensal?: number | null;
        };
        Update: {
          atualizado_em?: string;
          ciclo?: string;
          gerenciar_url?: string | null;
          id?: number;
          inicio_em?: string | null;
          observacao?: string | null;
          pausa_em?: string | null;
          plano?: string;
          proxima_cobranca_em?: string | null;
          recursos?: string[];
          status?: string;
          suporte_whatsapp?: string | null;
          teste_ate?: string | null;
          valor_mensal?: number | null;
        };
        Relationships: [];
      };
      avisos_ao_lojista: {
        Row: {
          chave: string;
          enviado: boolean;
          reservado_em: string;
        };
        Insert: {
          chave: string;
          enviado?: boolean;
          reservado_em?: string;
        };
        Update: {
          chave?: string;
          enviado?: boolean;
          reservado_em?: string;
        };
        Relationships: [];
      };
      banners: {
        Row: {
          desktop_image_url: string | null;
          active: boolean | null;
          badge_text: string | null;
          button_bg_color: string | null;
          button_text: string | null;
          button_text_color: string | null;
          created_at: string;
          end_date: string | null;
          font_family: string | null;
          id: string;
          image_url: string;
          link: string | null;
          order: number | null;
          overlay_color: string | null;
          overlay_opacity: number | null;
          position: string | null;
          product_id: string | null;
          show_text_overlay: boolean | null;
          start_date: string | null;
          subtitle: string | null;
          subtitle_color: string | null;
          template_type: string | null;
          title: string | null;
          title_color: string | null;
        };
        Insert: {
          desktop_image_url?: string | null;
          active?: boolean | null;
          badge_text?: string | null;
          button_bg_color?: string | null;
          button_text?: string | null;
          button_text_color?: string | null;
          created_at?: string;
          end_date?: string | null;
          font_family?: string | null;
          id?: string;
          image_url: string;
          link?: string | null;
          order?: number | null;
          overlay_color?: string | null;
          overlay_opacity?: number | null;
          position?: string | null;
          product_id?: string | null;
          show_text_overlay?: boolean | null;
          start_date?: string | null;
          subtitle?: string | null;
          subtitle_color?: string | null;
          template_type?: string | null;
          title?: string | null;
          title_color?: string | null;
        };
        Update: {
          desktop_image_url?: string | null;
          active?: boolean | null;
          badge_text?: string | null;
          button_bg_color?: string | null;
          button_text?: string | null;
          button_text_color?: string | null;
          created_at?: string;
          end_date?: string | null;
          font_family?: string | null;
          id?: string;
          image_url?: string;
          link?: string | null;
          order?: number | null;
          overlay_color?: string | null;
          overlay_opacity?: number | null;
          position?: string | null;
          product_id?: string | null;
          show_text_overlay?: boolean | null;
          start_date?: string | null;
          subtitle?: string | null;
          subtitle_color?: string | null;
          template_type?: string | null;
          title?: string | null;
          title_color?: string | null;
        };
        Relationships: [];
      };
      cart_items: {
        Row: {
          created_at: string;
          id: string;
          product_id: string;
          quantity: number;
          updated_at: string;
          user_id: string;
          variant_id: string;
          variant_names: string | null;
        };
        Insert: {
          created_at?: string;
          id?: string;
          product_id: string;
          quantity?: number;
          updated_at?: string;
          user_id: string;
          variant_id?: string;
          variant_names?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          product_id?: string;
          quantity?: number;
          updated_at?: string;
          user_id?: string;
          variant_id?: string;
          variant_names?: string | null;
        };
        Relationships: [];
      };
      categorias: {
        Row: {
          icone: string | null;
          icone_forma: string | null;
          ativo: boolean | null;
          created_at: string;
          descricao: string | null;
          id: string;
          nome: string;
          slug: string | null;
        };
        Insert: {
          icone?: string | null;
          icone_forma?: string | null;
          ativo?: boolean | null;
          created_at?: string;
          descricao?: string | null;
          id?: string;
          nome: string;
          slug?: string | null;
        };
        Update: {
          icone?: string | null;
          icone_forma?: string | null;
          ativo?: boolean | null;
          created_at?: string;
          descricao?: string | null;
          id?: string;
          nome?: string;
          slug?: string | null;
        };
        Relationships: [];
      };
      config_pagamento_cartao: {
        Row: {
          credito: boolean;
          debito: boolean;
          id: number;
          parcelas_max: number;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          credito?: boolean;
          debito?: boolean;
          id?: number;
          parcelas_max?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          credito?: boolean;
          debito?: boolean;
          id?: number;
          parcelas_max?: number;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      contestacoes_decisao_final: {
        Row: {
          decidido_em: string;
          decisao: string;
          mp_chargeback_case_id: string;
          mp_chargeback_id: string;
          order_id: string;
          origem: string;
          valor_do_caso: number | null;
        };
        Insert: {
          decidido_em?: string;
          decisao: string;
          mp_chargeback_case_id: string;
          mp_chargeback_id: string;
          order_id: string;
          origem: string;
          valor_do_caso?: number | null;
        };
        Update: {
          decidido_em?: string;
          decisao?: string;
          mp_chargeback_case_id?: string;
          mp_chargeback_id?: string;
          order_id?: string;
          origem?: string;
          valor_do_caso?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "contestacoes_decisao_final_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      coupons: {
        Row: {
          active: boolean | null;
          alcance: string;
          code: string;
          created_at: string;
          id: string;
          min_purchase: number | null;
          type: string;
          usage_count: number | null;
          usage_limit: number | null;
          valid_until: string | null;
          value: number;
        };
        Insert: {
          active?: boolean | null;
          alcance?: string;
          code: string;
          created_at?: string;
          id?: string;
          min_purchase?: number | null;
          type: string;
          usage_count?: number | null;
          usage_limit?: number | null;
          valid_until?: string | null;
          value: number;
        };
        Update: {
          active?: boolean | null;
          alcance?: string;
          code?: string;
          created_at?: string;
          id?: string;
          min_purchase?: number | null;
          type?: string;
          usage_count?: number | null;
          usage_limit?: number | null;
          valid_until?: string | null;
          value?: number;
        };
        Relationships: [];
      };
      cupom_clientes: {
        Row: {
          coupon_id: string;
          criado_em: string;
          user_id: string;
        };
        Insert: {
          coupon_id: string;
          criado_em?: string;
          user_id: string;
        };
        Update: {
          coupon_id?: string;
          criado_em?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "cupom_clientes_coupon_id_fkey";
            columns: ["coupon_id"];
            isOneToOne: false;
            referencedRelation: "coupons";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "cupom_clientes_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      devolucao_eventos: {
        Row: {
          ator: string;
          created_at: string;
          created_by: string | null;
          de_status: string | null;
          devolucao_id: string;
          id: number;
          nota: string | null;
          para_status: string;
        };
        Insert: {
          ator: string;
          created_at?: string;
          created_by?: string | null;
          de_status?: string | null;
          devolucao_id: string;
          id?: number;
          nota?: string | null;
          para_status: string;
        };
        Update: {
          ator?: string;
          created_at?: string;
          created_by?: string | null;
          de_status?: string | null;
          devolucao_id?: string;
          id?: number;
          nota?: string | null;
          para_status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "devolucao_eventos_devolucao_id_fkey";
            columns: ["devolucao_id"];
            isOneToOne: false;
            referencedRelation: "devolucoes";
            referencedColumns: ["id"];
          },
        ];
      };
      desistencias_por_contato: {
        Row: {
          conferida_em: string | null;
          contato: string;
          contato_tipo: string;
          email_enviado: boolean;
          id: string;
          motivo: string | null;
          numero_digitado: string | null;
          pedido_id: string | null;
          protocolo: string;
          recebida_em: string;
          status: string;
        };
        Insert: {
          conferida_em?: string | null;
          contato: string;
          contato_tipo: string;
          email_enviado?: boolean;
          id?: string;
          motivo?: string | null;
          numero_digitado?: string | null;
          pedido_id?: string | null;
          protocolo: string;
          recebida_em?: string;
          status?: string;
        };
        Update: {
          conferida_em?: string | null;
          contato?: string;
          contato_tipo?: string;
          email_enviado?: boolean;
          id?: string;
          motivo?: string | null;
          numero_digitado?: string | null;
          pedido_id?: string | null;
          protocolo?: string;
          recebida_em?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "desistencias_por_contato_pedido_id_fkey";
            columns: ["pedido_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      devolucao_itens: {
        Row: {
          condicao: string | null;
          devolucao_id: string;
          id: string;
          image_url: string | null;
          order_item_id: string;
          product_id: string | null;
          product_name: string | null;
          quantidade: number;
          reestocado_em: string | null;
          reestocar: boolean | null;
          valor_unitario: number;
          variant_id: string | null;
        };
        Insert: {
          condicao?: string | null;
          devolucao_id: string;
          id?: string;
          image_url?: string | null;
          order_item_id: string;
          product_id?: string | null;
          product_name?: string | null;
          quantidade: number;
          reestocado_em?: string | null;
          reestocar?: boolean | null;
          valor_unitario: number;
          variant_id?: string | null;
        };
        Update: {
          condicao?: string | null;
          devolucao_id?: string;
          id?: string;
          image_url?: string | null;
          order_item_id?: string;
          product_id?: string | null;
          product_name?: string | null;
          quantidade?: number;
          reestocado_em?: string | null;
          reestocar?: boolean | null;
          valor_unitario?: number;
          variant_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "devolucao_itens_devolucao_id_fkey";
            columns: ["devolucao_id"];
            isOneToOne: false;
            referencedRelation: "devolucoes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "devolucao_itens_order_item_id_fkey";
            columns: ["order_item_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_order_items";
            referencedColumns: ["id"];
          },
        ];
      };
      devolucao_itens_entregues: {
        Row: {
          custo_unitario: number | null;
          devolucao_id: string;
          entregue_em: string;
          id: string;
          preco_unitario: number | null;
          product_id: string;
          quantidade: number;
          variant_id: string | null;
        };
        Insert: {
          custo_unitario?: number | null;
          devolucao_id: string;
          entregue_em?: string;
          id?: string;
          preco_unitario?: number | null;
          product_id: string;
          quantidade: number;
          variant_id?: string | null;
        };
        Update: {
          custo_unitario?: number | null;
          devolucao_id?: string;
          entregue_em?: string;
          id?: string;
          preco_unitario?: number | null;
          product_id?: string;
          quantidade?: number;
          variant_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "devolucao_itens_entregues_devolucao_id_fkey";
            columns: ["devolucao_id"];
            isOneToOne: false;
            referencedRelation: "devolucoes";
            referencedColumns: ["id"];
          },
        ];
      };
      devolucao_conferencia_mp: {
        Row: { aviso: string; devolucao_id: string };
        Insert: { aviso: string; devolucao_id: string };
        Update: { aviso?: string; devolucao_id?: string };
        Relationships: [
          {
            foreignKeyName: "devolucao_conferencia_mp_devolucao_id_fkey";
            columns: ["devolucao_id"];
            isOneToOne: true;
            referencedRelation: "devolucoes";
            referencedColumns: ["id"];
          },
        ];
      };
      devolucoes: {
        Row: {
          aprovada_em: string | null;
          codigo_postagem: string | null;
          codigo_rastreio: string | null;
          coleta_em: string | null;
          concluida_em: string | null;
          created_at: string;
          detalhe: string | null;
          encerrada_em: string | null;
          entregue_em: string | null;
          etiqueta_url: string | null;
          fotos: string[];
          id: string;
          me_reverse_id: string | null;
          mensagem_loja: string | null;
          metodo_retorno: string;
          modalidade: string;
          motivo: string;
          observacao_inspecao: string | null;
          order_id: string;
          origem: string;
          origem_saida: string | null;
          politica: Json;
          postada_em: string | null;
          prazo_ate: string;
          protocolo: string;
          recebida_em: string | null;
          reembolso_manual: boolean;
          refund_id: string | null;
          resolucao_desejada: string;
          resolucao_final: string | null;
          saida_registrada_em: string | null;
          status: string;
          tipo: string;
          updated_at: string;
          user_id: string | null;
          valor_frete_ida: number;
          valor_itens: number;
          valor_reembolso: number | null;
        };
        Insert: {
          aprovada_em?: string | null;
          codigo_postagem?: string | null;
          codigo_rastreio?: string | null;
          coleta_em?: string | null;
          concluida_em?: string | null;
          created_at?: string;
          detalhe?: string | null;
          encerrada_em?: string | null;
          entregue_em?: string | null;
          etiqueta_url?: string | null;
          fotos?: string[];
          id?: string;
          me_reverse_id?: string | null;
          mensagem_loja?: string | null;
          metodo_retorno: string;
          modalidade: string;
          motivo: string;
          observacao_inspecao?: string | null;
          origem?: string;
          origem_saida?: string | null;
          order_id: string;
          politica: Json;
          postada_em?: string | null;
          prazo_ate: string;
          protocolo: string;
          recebida_em?: string | null;
          reembolso_manual?: boolean;
          refund_id?: string | null;
          resolucao_desejada: string;
          resolucao_final?: string | null;
          saida_registrada_em?: string | null;
          status?: string;
          tipo: string;
          updated_at?: string;
          user_id?: string | null;
          valor_frete_ida?: number;
          valor_itens: number;
          valor_reembolso?: number | null;
        };
        Update: {
          aprovada_em?: string | null;
          codigo_postagem?: string | null;
          codigo_rastreio?: string | null;
          coleta_em?: string | null;
          concluida_em?: string | null;
          created_at?: string;
          detalhe?: string | null;
          encerrada_em?: string | null;
          entregue_em?: string | null;
          etiqueta_url?: string | null;
          fotos?: string[];
          id?: string;
          me_reverse_id?: string | null;
          mensagem_loja?: string | null;
          metodo_retorno?: string;
          modalidade?: string;
          motivo?: string;
          observacao_inspecao?: string | null;
          origem?: string;
          origem_saida?: string | null;
          order_id?: string;
          politica?: Json;
          postada_em?: string | null;
          prazo_ate?: string;
          protocolo?: string;
          recebida_em?: string | null;
          reembolso_manual?: boolean;
          refund_id?: string | null;
          resolucao_desejada?: string;
          resolucao_final?: string | null;
          saida_registrada_em?: string | null;
          status?: string;
          tipo?: string;
          updated_at?: string;
          user_id?: string | null;
          valor_frete_ida?: number;
          valor_itens?: number;
          valor_reembolso?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "devolucoes_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "devolucoes_refund_id_fkey";
            columns: ["refund_id"];
            isOneToOne: false;
            referencedRelation: "order_refunds";
            referencedColumns: ["id"];
          },
        ];
      };
      favorites: {
        Row: {
          created_at: string;
          id: string;
          product_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          product_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          product_id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      fin_caixa_sessoes: {
        Row: {
          aberto_em: string;
          aberto_por: string | null;
          conta_id: string;
          diferenca: number | null;
          fechado_em: string | null;
          fechado_por: string | null;
          id: string;
          observacao: string | null;
          status: string;
          valor_abertura: number;
          valor_contado: number | null;
          valor_esperado: number | null;
        };
        Insert: {
          aberto_em?: string;
          aberto_por?: string | null;
          conta_id: string;
          diferenca?: number | null;
          fechado_em?: string | null;
          fechado_por?: string | null;
          id?: string;
          observacao?: string | null;
          status?: string;
          valor_abertura: number;
          valor_contado?: number | null;
          valor_esperado?: number | null;
        };
        Update: {
          aberto_em?: string;
          aberto_por?: string | null;
          conta_id?: string;
          diferenca?: number | null;
          fechado_em?: string | null;
          fechado_por?: string | null;
          id?: string;
          observacao?: string | null;
          status?: string;
          valor_abertura?: number;
          valor_contado?: number | null;
          valor_esperado?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "fin_caixa_sessoes_conta_id_fkey";
            columns: ["conta_id"];
            isOneToOne: false;
            referencedRelation: "fin_contas";
            referencedColumns: ["id"];
          },
        ];
      };
      fin_categorias: {
        Row: {
          ativa: boolean;
          created_at: string;
          grupo_dre: string;
          id: string;
          natureza: string;
          nome: string;
          ordem: number;
          sistema: boolean;
        };
        Insert: {
          ativa?: boolean;
          created_at?: string;
          grupo_dre: string;
          id?: string;
          natureza: string;
          nome: string;
          ordem?: number;
          sistema?: boolean;
        };
        Update: {
          ativa?: boolean;
          created_at?: string;
          grupo_dre?: string;
          id?: string;
          natureza?: string;
          nome?: string;
          ordem?: number;
          sistema?: boolean;
        };
        Relationships: [];
      };
      fin_contas: {
        Row: {
          ativa: boolean;
          created_at: string;
          id: string;
          nome: string;
          ordem: number;
          saldo_inicial: number;
          saldo_inicial_em: string;
          sistema: boolean;
          tipo: string;
          updated_at: string;
        };
        Insert: {
          ativa?: boolean;
          created_at?: string;
          id?: string;
          nome: string;
          ordem?: number;
          saldo_inicial?: number;
          saldo_inicial_em?: string;
          sistema?: boolean;
          tipo: string;
          updated_at?: string;
        };
        Update: {
          ativa?: boolean;
          created_at?: string;
          id?: string;
          nome?: string;
          ordem?: number;
          saldo_inicial?: number;
          saldo_inicial_em?: string;
          sistema?: boolean;
          tipo?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      fin_lancamento_tentativas: {
        Row: {
          chave: string;
          conteudo_hash: string;
          criado_em: string;
          ids: string[];
        };
        Insert: {
          chave: string;
          conteudo_hash: string;
          criado_em?: string;
          ids: string[];
        };
        Update: {
          chave?: string;
          conteudo_hash?: string;
          criado_em?: string;
          ids?: string[];
        };
        Relationships: [];
      };
      fin_lancamentos: {
        Row: {
          caixa_sessao_id: string | null;
          cancelado_em: string | null;
          cancelado_por: string | null;
          categoria_id: string | null;
          conta_destino_id: string | null;
          conta_id: string;
          created_at: string;
          criado_por: string | null;
          data_competencia: string;
          data_realizacao: string | null;
          data_vencimento: string | null;
          descricao: string;
          forma_pagamento: string | null;
          grupo_parcelas: string | null;
          id: string;
          motivo_cancelamento: string | null;
          observacao: string | null;
          origem: string;
          parcela: number | null;
          parcelas: number | null;
          status: string;
          tipo: string;
          updated_at: string;
          valor: number;
        };
        Insert: {
          caixa_sessao_id?: string | null;
          cancelado_em?: string | null;
          cancelado_por?: string | null;
          categoria_id?: string | null;
          conta_destino_id?: string | null;
          conta_id: string;
          created_at?: string;
          criado_por?: string | null;
          data_competencia: string;
          data_realizacao?: string | null;
          data_vencimento?: string | null;
          descricao: string;
          forma_pagamento?: string | null;
          grupo_parcelas?: string | null;
          id?: string;
          motivo_cancelamento?: string | null;
          observacao?: string | null;
          origem?: string;
          parcela?: number | null;
          parcelas?: number | null;
          status: string;
          tipo: string;
          updated_at?: string;
          valor: number;
        };
        Update: {
          caixa_sessao_id?: string | null;
          cancelado_em?: string | null;
          cancelado_por?: string | null;
          categoria_id?: string | null;
          conta_destino_id?: string | null;
          conta_id?: string;
          created_at?: string;
          criado_por?: string | null;
          data_competencia?: string;
          data_realizacao?: string | null;
          data_vencimento?: string | null;
          descricao?: string;
          forma_pagamento?: string | null;
          grupo_parcelas?: string | null;
          id?: string;
          motivo_cancelamento?: string | null;
          observacao?: string | null;
          origem?: string;
          parcela?: number | null;
          parcelas?: number | null;
          status?: string;
          tipo?: string;
          updated_at?: string;
          valor?: number;
        };
        Relationships: [
          {
            foreignKeyName: "fin_lancamentos_caixa_sessao_id_fkey";
            columns: ["caixa_sessao_id"];
            isOneToOne: false;
            referencedRelation: "fin_caixa_sessoes";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fin_lancamentos_categoria_id_fkey";
            columns: ["categoria_id"];
            isOneToOne: false;
            referencedRelation: "fin_categorias";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fin_lancamentos_conta_destino_id_fkey";
            columns: ["conta_destino_id"];
            isOneToOne: false;
            referencedRelation: "fin_contas";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "fin_lancamentos_conta_id_fkey";
            columns: ["conta_id"];
            isOneToOne: false;
            referencedRelation: "fin_contas";
            referencedColumns: ["id"];
          },
        ];
      };
      // Escrito à mão (migration 20261440000000), no formato do gerador; não regenerar por cima.
      // No máximo UMA linha por banco (`id` é a trava boolean sempre true). Só `fiscal_cadastro_salvar` escreve.
      // `regime` e `atividade` são `text` com CHECK no banco: o gerador não vê o CHECK, então aqui são `string`.
      fiscal_cadastro: {
        Row: {
          aberta_em: string | null;
          atividade: string;
          atualizado_em: string;
          atualizado_por: string;
          id: boolean;
          regime: string;
          vende_no_app_desde: string | null;
        };
        Insert: {
          aberta_em?: string | null;
          atividade: string;
          atualizado_em?: string;
          atualizado_por: string;
          id?: boolean;
          regime: string;
          vende_no_app_desde?: string | null;
        };
        Update: {
          aberta_em?: string | null;
          atividade?: string;
          atualizado_em?: string;
          atualizado_por?: string;
          id?: boolean;
          regime?: string;
          vende_no_app_desde?: string | null;
        };
        Relationships: [];
      };
      // Escrito à mão (migration 20261440000000). `id` é GENERATED ALWAYS AS IDENTITY: nunca se envia.
      fiscal_cadastro_log: {
        Row: {
          antes: Json | null;
          depois: Json;
          id: number;
          quando: string;
          quem: string;
        };
        Insert: {
          antes?: Json | null;
          depois: Json;
          id?: never;
          quando?: string;
          quem: string;
        };
        Update: {
          antes?: Json | null;
          depois?: Json;
          id?: never;
          quando?: string;
          quem?: string;
        };
        Relationships: [];
      };
      // Escrito à mão (migration 20261450000000), no formato do gerador; não regenerar por cima.
      // Cadastro de fornecedores da loja: só o admin de agora lê e escreve (RLS por rls_admin_atual()).
      // Os CHECKs (nome 1-80, WhatsApp só dígitos 10-13, Instagram só o usuário, site https, UF, observações) o gerador não vê.
      fornecedores: {
        Row: {
          atualizado_em: string;
          cidade: string | null;
          criado_em: string;
          favorito: boolean;
          id: string;
          instagram: string | null;
          nome: string;
          observacoes: string | null;
          site: string | null;
          uf: string | null;
          whatsapp: string | null;
        };
        Insert: {
          atualizado_em?: string;
          cidade?: string | null;
          criado_em?: string;
          favorito?: boolean;
          id?: string;
          instagram?: string | null;
          nome: string;
          observacoes?: string | null;
          site?: string | null;
          uf?: string | null;
          whatsapp?: string | null;
        };
        Update: {
          atualizado_em?: string;
          cidade?: string | null;
          criado_em?: string;
          favorito?: boolean;
          id?: string;
          instagram?: string | null;
          nome?: string;
          observacoes?: string | null;
          site?: string | null;
          uf?: string | null;
          whatsapp?: string | null;
        };
        Relationships: [];
      };
      marketplace_ai_state: {
        Row: {
          component_name: string;
          state_json: Json;
          updated_at: string | null;
        };
        Insert: {
          component_name: string;
          state_json: Json;
          updated_at?: string | null;
        };
        Update: {
          component_name?: string;
          state_json?: Json;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      marketplace_order_history: {
        Row: {
          created_at: string | null;
          created_by: string | null;
          id: string;
          new_status: string;
          notes: string | null;
          old_status: string | null;
          order_id: string;
        };
        Insert: {
          created_at?: string | null;
          created_by?: string | null;
          id?: string;
          new_status: string;
          notes?: string | null;
          old_status?: string | null;
          order_id: string;
        };
        Update: {
          created_at?: string | null;
          created_by?: string | null;
          id?: string;
          new_status?: string;
          notes?: string | null;
          old_status?: string | null;
          order_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "marketplace_order_history_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      marketplace_order_internal_notes: {
        Row: {
          note: string;
          order_id: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          note: string;
          order_id: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          note?: string;
          order_id?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "marketplace_order_internal_notes_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: true;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      marketplace_order_item_custo: {
        Row: {
          custo: number;
          item_id: string;
          registrado_em: string;
        };
        Insert: {
          custo: number;
          item_id: string;
          registrado_em?: string;
        };
        Update: {
          custo?: number;
          item_id?: string;
          registrado_em?: string;
        };
        Relationships: [
          {
            foreignKeyName: "marketplace_order_item_custo_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: true;
            referencedRelation: "marketplace_order_items";
            referencedColumns: ["id"];
          },
        ];
      };
      marketplace_order_items: {
        Row: {
          created_at: string | null;
          id: string;
          image_url: string | null;
          order_id: string | null;
          price: number;
          product_id: string | null;
          product_name: string | null;
          quantity: number;
          variacao_nome_na_compra: string | null;
          variacao_valor_na_compra: string | null;
          variant_id: string | null;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          image_url?: string | null;
          order_id?: string | null;
          price: number;
          product_id?: string | null;
          product_name?: string | null;
          quantity: number;
          variacao_nome_na_compra?: string | null;
          variacao_valor_na_compra?: string | null;
          variant_id?: string | null;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          image_url?: string | null;
          order_id?: string | null;
          price?: number;
          product_id?: string | null;
          product_name?: string | null;
          quantity?: number;
          variacao_nome_na_compra?: string | null;
          variacao_valor_na_compra?: string | null;
          variant_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "marketplace_order_items_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "marketplace_order_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "produtos";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "marketplace_order_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_admin";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "marketplace_order_items_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "marketplace_order_items_variant_id_fkey";
            columns: ["variant_id"];
            isOneToOne: false;
            referencedRelation: "product_variants";
            referencedColumns: ["id"];
          },
        ];
      };
      marketplace_order_payment_history: {
        Row: {
          acao: string;
          created_at: string;
          created_by: string | null;
          id: string;
          order_id: string;
          payment_status_antes: string | null;
          payment_status_depois: string | null;
        };
        Insert: {
          acao: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          order_id: string;
          payment_status_antes?: string | null;
          payment_status_depois?: string | null;
        };
        Update: {
          acao?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          order_id?: string;
          payment_status_antes?: string | null;
          payment_status_depois?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "marketplace_order_payment_history_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      marketplace_orders: {
        Row: {
          address_id: string | null;
          canal: string;
          cancelled_after_shipping: boolean;
          confirmation_email_sent_at: string | null;
          coupon_code: string | null;
          coupon_id: string | null;
          coupon_usage_returned: boolean;
          created_at: string;
          customer_data: Json;
          customer_name: string;
          customer_phone: string | null;
          discount: number | null;
          // Retratos do pedido guardados antes da 1675 não trazem esta coluna.
          estorno_manual_origem_saida?: string | null;
          estorno_manual_registrado_em: string | null;
          expires_at: string | null;
          gateway_payment_id: string | null;
          id: string;
          idempotency_key: string | null;
          metodo_online: string | null;
          notes: string | null;
          observation: string | null;
          pagamento_recebido_em: string | null;
          pagamento_recebido_por: string | null;
          paid_at: string | null;
          parcelas: number | null;
          payment_method: string | null;
          payment_status: string | null;
          returned_to_seller_at: string | null;
          shipping: number | null;
          shipping_cost: number | null;
          shipping_label_id: string | null;
          shipping_label_url: string | null;
          status: string;
          stock_returned_at: string | null;
          subtotal: number;
          tentativas_de_pagamento: number;
          total: number;
          total_amount: number | null;
          tracking_code: string | null;
          updated_at: string;
          user_id: string | null;
          valor_estornado: number;
          vendedor_id: string | null;
        };
        Insert: {
          address_id?: string | null;
          canal?: string;
          cancelled_after_shipping?: boolean;
          confirmation_email_sent_at?: string | null;
          coupon_code?: string | null;
          coupon_id?: string | null;
          coupon_usage_returned?: boolean;
          created_at?: string;
          customer_data: Json;
          customer_name: string;
          customer_phone?: string | null;
          discount?: number | null;
          estorno_manual_origem_saida?: string | null;
          estorno_manual_registrado_em?: string | null;
          expires_at?: string | null;
          gateway_payment_id?: string | null;
          id?: string;
          idempotency_key?: string | null;
          metodo_online?: string | null;
          notes?: string | null;
          observation?: string | null;
          pagamento_recebido_em?: string | null;
          pagamento_recebido_por?: string | null;
          paid_at?: string | null;
          parcelas?: number | null;
          payment_method?: string | null;
          payment_status?: string | null;
          returned_to_seller_at?: string | null;
          shipping?: number | null;
          shipping_cost?: number | null;
          shipping_label_id?: string | null;
          shipping_label_url?: string | null;
          status?: string;
          stock_returned_at?: string | null;
          subtotal: number;
          tentativas_de_pagamento?: number;
          total: number;
          total_amount?: number | null;
          tracking_code?: string | null;
          updated_at?: string;
          user_id?: string | null;
          valor_estornado?: number;
          vendedor_id?: string | null;
        };
        Update: {
          address_id?: string | null;
          canal?: string;
          cancelled_after_shipping?: boolean;
          confirmation_email_sent_at?: string | null;
          coupon_code?: string | null;
          coupon_id?: string | null;
          coupon_usage_returned?: boolean;
          created_at?: string;
          customer_data?: Json;
          customer_name?: string;
          customer_phone?: string | null;
          discount?: number | null;
          estorno_manual_origem_saida?: string | null;
          estorno_manual_registrado_em?: string | null;
          expires_at?: string | null;
          gateway_payment_id?: string | null;
          id?: string;
          idempotency_key?: string | null;
          metodo_online?: string | null;
          notes?: string | null;
          observation?: string | null;
          pagamento_recebido_em?: string | null;
          pagamento_recebido_por?: string | null;
          paid_at?: string | null;
          parcelas?: number | null;
          payment_method?: string | null;
          payment_status?: string | null;
          returned_to_seller_at?: string | null;
          shipping?: number | null;
          shipping_cost?: number | null;
          shipping_label_id?: string | null;
          shipping_label_url?: string | null;
          status?: string;
          stock_returned_at?: string | null;
          subtotal?: number;
          tentativas_de_pagamento?: number;
          total?: number;
          total_amount?: number | null;
          tracking_code?: string | null;
          updated_at?: string;
          user_id?: string | null;
          valor_estornado?: number;
          vendedor_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_marketplace_orders_address";
            columns: ["address_id"];
            isOneToOne: false;
            referencedRelation: "user_addresses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "marketplace_orders_coupon_id_fkey";
            columns: ["coupon_id"];
            isOneToOne: false;
            referencedRelation: "coupons";
            referencedColumns: ["id"];
          },
        ];
      };
      notificacoes: {
        Row: {
          acao: Json | null;
          created_at: string;
          dados: Json | null;
          id: string;
          lida: boolean | null;
          mensagem: string | null;
          tipo: string | null;
          titulo: string;
          usuario_id: string | null;
        };
        Insert: {
          acao?: Json | null;
          created_at?: string;
          dados?: Json | null;
          id?: string;
          lida?: boolean | null;
          mensagem?: string | null;
          tipo?: string | null;
          titulo: string;
          usuario_id?: string | null;
        };
        Update: {
          acao?: Json | null;
          created_at?: string;
          dados?: Json | null;
          id?: string;
          lida?: boolean | null;
          mensagem?: string | null;
          tipo?: string | null;
          titulo?: string;
          usuario_id?: string | null;
        };
        Relationships: [];
      };
      order_refund_diagnostico: {
        Row: {
          atualizado_em: string;
          criado_em: string;
          mp_codigo: string | null;
          post_incerto_em: string | null;
          refund_id: string;
          transitorios: number;
        };
        Insert: {
          atualizado_em?: string;
          criado_em?: string;
          mp_codigo?: string | null;
          post_incerto_em?: string | null;
          refund_id: string;
          transitorios?: number;
        };
        Update: {
          atualizado_em?: string;
          criado_em?: string;
          mp_codigo?: string | null;
          post_incerto_em?: string | null;
          refund_id?: string;
          transitorios?: number;
        };
        Relationships: [
          {
            foreignKeyName: "order_refund_diagnostico_refund_id_fkey";
            columns: ["refund_id"];
            isOneToOne: true;
            referencedRelation: "order_refunds";
            referencedColumns: ["id"];
          },
        ];
      };
      order_refund_prova: {
        Row: {
          por_fora_liberado_em: string | null;
          refund_id: string;
          substituida_por_manual_em: string | null;
        };
        Insert: {
          por_fora_liberado_em?: string | null;
          refund_id: string;
          substituida_por_manual_em?: string | null;
        };
        Update: {
          por_fora_liberado_em?: string | null;
          refund_id?: string;
          substituida_por_manual_em?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "order_refund_prova_refund_id_fkey";
            columns: ["refund_id"];
            isOneToOne: true;
            referencedRelation: "order_refunds";
            referencedColumns: ["id"];
          },
        ];
      };
      order_refunds: {
        Row: {
          amount: number;
          chave_da_solicitacao: string | null;
          concluido_em: string | null;
          created_at: string;
          criada_sob_autorizacao: boolean | null;
          id: string;
          motivo: string | null;
          mp_chargeback_case_id: string | null;
          mp_chargeback_id: string | null;
          mp_chargeback_valor_do_caso: number | null;
          mp_refund_id: string | null;
          mp_status: string | null;
          mp_status_detail: string | null;
          order_id: string;
          post_autorizado_em: string | null;
          solicitado_por: string;
          status: string;
          tentativas: number;
          ultimo_erro: string | null;
          updated_at: string;
        };
        Insert: {
          amount: number;
          chave_da_solicitacao?: string | null;
          concluido_em?: string | null;
          created_at?: string;
          criada_sob_autorizacao?: boolean | null;
          id?: string;
          motivo?: string | null;
          mp_chargeback_case_id?: string | null;
          mp_chargeback_id?: string | null;
          mp_chargeback_valor_do_caso?: number | null;
          mp_refund_id?: string | null;
          mp_status?: string | null;
          mp_status_detail?: string | null;
          order_id: string;
          post_autorizado_em?: string | null;
          solicitado_por: string;
          status?: string;
          tentativas?: number;
          ultimo_erro?: string | null;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          chave_da_solicitacao?: string | null;
          concluido_em?: string | null;
          created_at?: string;
          criada_sob_autorizacao?: boolean | null;
          id?: string;
          motivo?: string | null;
          mp_chargeback_case_id?: string | null;
          mp_chargeback_id?: string | null;
          mp_chargeback_valor_do_caso?: number | null;
          mp_refund_id?: string | null;
          mp_status?: string | null;
          mp_status_detail?: string | null;
          order_id?: string;
          post_autorizado_em?: string | null;
          solicitado_por?: string;
          status?: string;
          tentativas?: number;
          ultimo_erro?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "order_refunds_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      order_shipping_events: {
        Row: {
          created_at: string;
          error_message: string | null;
          event_type: string;
          id: string;
          label_url: string | null;
          order_id: string;
          payload: Json;
          protocol: string | null;
          provider: string;
          tracking_code: string | null;
        };
        Insert: {
          created_at?: string;
          error_message?: string | null;
          event_type: string;
          id?: string;
          label_url?: string | null;
          order_id: string;
          payload?: Json;
          protocol?: string | null;
          provider?: string;
          tracking_code?: string | null;
        };
        Update: {
          created_at?: string;
          error_message?: string | null;
          event_type?: string;
          id?: string;
          label_url?: string | null;
          order_id?: string;
          payload?: Json;
          protocol?: string | null;
          provider?: string;
          tracking_code?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "order_shipping_events_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      otp_verifications: {
        Row: {
          attempts: number;
          created_at: string | null;
          email: string;
          expires_at: string;
          id: string;
          order_id: string;
          otp_code: string;
          verified: boolean | null;
          whatsapp: string;
        };
        Insert: {
          attempts?: number;
          created_at?: string | null;
          email: string;
          expires_at: string;
          id?: string;
          order_id: string;
          otp_code: string;
          verified?: boolean | null;
          whatsapp: string;
        };
        Update: {
          attempts?: number;
          created_at?: string | null;
          email?: string;
          expires_at?: string;
          id?: string;
          order_id?: string;
          otp_code?: string;
          verified?: boolean | null;
          whatsapp?: string;
        };
        Relationships: [
          {
            foreignKeyName: "otp_verifications_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      pedido_cobranca_ao_cancelar: {
        Row: {
          cancelado_em: string;
          gateway_payment_id: string | null;
          metodo_online: string | null;
          order_id: string;
          payment_status: string | null;
          tentativas: number;
        };
        Insert: {
          cancelado_em?: string;
          gateway_payment_id?: string | null;
          metodo_online?: string | null;
          order_id: string;
          payment_status?: string | null;
          tentativas: number;
        };
        Update: {
          cancelado_em?: string;
          gateway_payment_id?: string | null;
          metodo_online?: string | null;
          order_id?: string;
          payment_status?: string | null;
          tentativas?: number;
        };
        Relationships: [
          {
            foreignKeyName: "pedido_cobranca_ao_cancelar_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: true;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      pagamentos_sem_registro: {
        Row: {
          mp_id: string;
          origem: string;
          pedido_id: string | null;
          primeira_vez_em: string;
          resolvida_em: string | null;
          tipo: string;
          ultima_vez_em: string;
          valor: number | null;
          vezes: number;
        };
        Insert: {
          mp_id: string;
          origem: string;
          pedido_id?: string | null;
          primeira_vez_em: string;
          resolvida_em?: string | null;
          tipo: string;
          ultima_vez_em: string;
          valor?: number | null;
          vezes: number;
        };
        Update: {
          mp_id?: string;
          origem?: string;
          pedido_id?: string | null;
          primeira_vez_em?: string;
          resolvida_em?: string | null;
          tipo?: string;
          ultima_vez_em?: string;
          valor?: number | null;
          vezes?: number;
        };
        Relationships: [];
      };
      pedidos_de_privacidade: {
        Row: {
          atendido_em: string | null;
          atendido_por: string | null;
          criado_em: string;
          email_novo: string | null;
          id: string;
          observacao: string | null;
          situacao: string;
          tipo: string;
          user_id: string;
        };
        Insert: {
          atendido_em?: string | null;
          atendido_por?: string | null;
          criado_em?: string;
          email_novo?: string | null;
          id?: string;
          observacao?: string | null;
          situacao?: string;
          tipo: string;
          user_id: string;
        };
        Update: {
          atendido_em?: string | null;
          atendido_por?: string | null;
          criado_em?: string;
          email_novo?: string | null;
          id?: string;
          observacao?: string | null;
          situacao?: string;
          tipo?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      politica_devolucao: {
        Row: {
          aceita_troca: boolean;
          aceita_vale: boolean;
          categorias_sem_troca: string[];
          endereco_devolucao: string | null;
          exige_fotos_vicio: boolean;
          frete_troca_pago_por: string;
          id: number;
          metodos_locais: string[];
          metodos_nacionais: string[];
          prazo_arrependimento_dias: number;
          prazo_troca_dias: number;
          prazo_vicio_dias: number;
          reembolso_momento: string;
          texto_politica: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          aceita_troca?: boolean;
          aceita_vale?: boolean;
          categorias_sem_troca?: string[];
          endereco_devolucao?: string | null;
          exige_fotos_vicio?: boolean;
          frete_troca_pago_por?: string;
          id?: number;
          metodos_locais?: string[];
          metodos_nacionais?: string[];
          prazo_arrependimento_dias?: number;
          prazo_troca_dias?: number;
          prazo_vicio_dias?: number;
          reembolso_momento?: string;
          texto_politica?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          aceita_troca?: boolean;
          aceita_vale?: boolean;
          categorias_sem_troca?: string[];
          endereco_devolucao?: string | null;
          exige_fotos_vicio?: boolean;
          frete_troca_pago_por?: string;
          id?: number;
          metodos_locais?: string[];
          metodos_nacionais?: string[];
          prazo_arrependimento_dias?: number;
          prazo_troca_dias?: number;
          prazo_vicio_dias?: number;
          reembolso_momento?: string;
          texto_politica?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      product_variants: {
        Row: {
          active: boolean | null;
          codigo_barras: string | null;
          created_at: string;
          id: string;
          image_url: string | null;
          name: string;
          price_override: number | null;
          product_id: string;
          sku: string | null;
          stock_increment: number | null;
          value: string;
        };
        Insert: {
          active?: boolean | null;
          codigo_barras?: string | null;
          created_at?: string;
          id?: string;
          image_url?: string | null;
          name: string;
          price_override?: number | null;
          product_id: string;
          sku?: string | null;
          stock_increment?: number | null;
          value: string;
        };
        Update: {
          active?: boolean | null;
          codigo_barras?: string | null;
          created_at?: string;
          id?: string;
          image_url?: string | null;
          name?: string;
          price_override?: number | null;
          product_id?: string;
          sku?: string | null;
          stock_increment?: number | null;
          value?: string;
        };
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "produtos";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "product_variants_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_admin";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "product_variants_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_public";
            referencedColumns: ["id"];
          },
        ];
      };
      produtos: {
        Row: {
          altura_cm: number | null;
          ativo: boolean | null;
          calculated_points: number | null;
          categoria: string | null;
          codigo: string | null;
          codigo_barras: string | null;
          comprimento_cm: number | null;
          custo: number | null;
          data_cadastro: string;
          deleted_at: string | null;
          descricao: string | null;
          estoque: number | null;
          estoque_minimo: number | null;
          fornecedor_id: string | null;
          frete_gratis: boolean | null;
          id: string;
          imagem_url: string | null;
          imagem_urls: string[] | null;
          is_bestseller: boolean | null;
          largura_cm: number | null;
          meta_description: string | null;
          meta_title: string | null;
          nome: string;
          peso_kg: number | null;
          preco_original: number | null;
          preco_venda: number;
          rating: number | null;
          review_count: number | null;
          sold: number | null;
          tags: string[] | null;
          ultima_atualizacao: string;
        };
        Insert: {
          altura_cm?: number | null;
          ativo?: boolean | null;
          calculated_points?: number | null;
          categoria?: string | null;
          codigo?: string | null;
          codigo_barras?: string | null;
          comprimento_cm?: number | null;
          custo?: number | null;
          data_cadastro?: string;
          deleted_at?: string | null;
          descricao?: string | null;
          estoque?: number | null;
          estoque_minimo?: number | null;
          fornecedor_id?: string | null;
          frete_gratis?: boolean | null;
          id?: string;
          imagem_url?: string | null;
          imagem_urls?: string[] | null;
          is_bestseller?: boolean | null;
          largura_cm?: number | null;
          meta_description?: string | null;
          meta_title?: string | null;
          nome: string;
          peso_kg?: number | null;
          preco_original?: number | null;
          preco_venda: number;
          rating?: number | null;
          review_count?: number | null;
          sold?: number | null;
          tags?: string[] | null;
          ultima_atualizacao?: string;
        };
        Update: {
          altura_cm?: number | null;
          ativo?: boolean | null;
          calculated_points?: number | null;
          categoria?: string | null;
          codigo?: string | null;
          codigo_barras?: string | null;
          comprimento_cm?: number | null;
          custo?: number | null;
          data_cadastro?: string;
          deleted_at?: string | null;
          descricao?: string | null;
          estoque?: number | null;
          estoque_minimo?: number | null;
          fornecedor_id?: string | null;
          frete_gratis?: boolean | null;
          id?: string;
          imagem_url?: string | null;
          imagem_urls?: string[] | null;
          is_bestseller?: boolean | null;
          largura_cm?: number | null;
          meta_description?: string | null;
          meta_title?: string | null;
          nome?: string;
          peso_kg?: number | null;
          preco_original?: number | null;
          preco_venda?: number;
          rating?: number | null;
          review_count?: number | null;
          sold?: number | null;
          tags?: string[] | null;
          ultima_atualizacao?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          company_id: string | null;
          cover_url: string | null;
          cpf: string | null;
          created_at: string | null;
          full_name: string | null;
          id: string;
          role: string | null;
          updated_at: string | null;
          whatsapp: string | null;
        };
        Insert: {
          avatar_url?: string | null;
          company_id?: string | null;
          cover_url?: string | null;
          cpf?: string | null;
          created_at?: string | null;
          full_name?: string | null;
          id: string;
          role?: string | null;
          updated_at?: string | null;
          whatsapp?: string | null;
        };
        Update: {
          avatar_url?: string | null;
          company_id?: string | null;
          cover_url?: string | null;
          cpf?: string | null;
          created_at?: string | null;
          full_name?: string | null;
          id?: string;
          role?: string | null;
          updated_at?: string | null;
          whatsapp?: string | null;
        };
        Relationships: [];
      };
      public_profiles: {
        Row: {
          avatar_url: string | null;
          cover_url: string | null;
          created_at: string | null;
          full_name: string | null;
          id: string;
          nome_publico: string;
        };
        Insert: {
          avatar_url?: string | null;
          cover_url?: string | null;
          created_at?: string | null;
          full_name?: string | null;
          id: string;
          nome_publico?: never;
        };
        Update: {
          avatar_url?: string | null;
          cover_url?: string | null;
          created_at?: string | null;
          full_name?: string | null;
          id?: string;
          nome_publico?: never;
        };
        Relationships: [
          {
            foreignKeyName: "public_profiles_id_fkey";
            columns: ["id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      push_notifications_log: {
        Row: {
          body: string;
          created_by: string | null;
          id: string;
          recipient_count: number | null;
          sent_at: string;
          status: string | null;
          title: string;
          url: string | null;
        };
        Insert: {
          body: string;
          created_by?: string | null;
          id?: string;
          recipient_count?: number | null;
          sent_at?: string;
          status?: string | null;
          title: string;
          url?: string | null;
        };
        Update: {
          body?: string;
          created_by?: string | null;
          id?: string;
          recipient_count?: number | null;
          sent_at?: string;
          status?: string | null;
          title?: string;
          url?: string | null;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          auth: string;
          created_at: string;
          endpoint: string;
          id: string;
          p256dh: string;
          user_id: string | null;
        };
        Insert: {
          auth: string;
          created_at?: string;
          endpoint: string;
          id?: string;
          p256dh: string;
          user_id?: string | null;
        };
        Update: {
          auth?: string;
          created_at?: string;
          endpoint?: string;
          id?: string;
          p256dh?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      questions: {
        Row: {
          created_at: string;
          id: string;
          product_id: string;
          question: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          product_id: string;
          question: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          product_id?: string;
          question?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "fk_questions_user_public_profiles";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "public_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "questions_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "produtos";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "questions_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_admin";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "questions_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "questions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      reconciliacao_visitas: {
        Row: {
          cobranca_terminal: string | null;
          order_id: string;
          visitado_em: string;
        };
        Insert: {
          cobranca_terminal?: string | null;
          order_id: string;
          visitado_em: string;
        };
        Update: {
          cobranca_terminal?: string | null;
          order_id?: string;
          visitado_em?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reconciliacao_visitas_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: true;
            referencedRelation: "marketplace_orders";
            referencedColumns: ["id"];
          },
        ];
      };
      review_votes: {
        Row: {
          created_at: string;
          id: string;
          review_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          review_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          review_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "review_votes_review_id_fkey";
            columns: ["review_id"];
            isOneToOne: false;
            referencedRelation: "reviews";
            referencedColumns: ["id"];
          },
        ];
      };
      reviews: {
        Row: {
          comment: string | null;
          created_at: string;
          helpful: number | null;
          id: string;
          merchant_reply: string | null;
          merchant_reply_at: string | null;
          product_id: string;
          rating: number;
          status: string;
          user_id: string;
          verified: boolean | null;
        };
        Insert: {
          comment?: string | null;
          created_at?: string;
          helpful?: number | null;
          id?: string;
          merchant_reply?: string | null;
          merchant_reply_at?: string | null;
          product_id: string;
          rating: number;
          status?: string;
          user_id: string;
          verified?: boolean | null;
        };
        Update: {
          comment?: string | null;
          created_at?: string;
          helpful?: number | null;
          id?: string;
          merchant_reply?: string | null;
          merchant_reply_at?: string | null;
          product_id?: string;
          rating?: number;
          status?: string;
          user_id?: string;
          verified?: boolean | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_reviews_user_public_profiles";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "public_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "produtos";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_admin";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      saude_da_reconciliacao: {
        Row: {
          degradado: boolean;
          etapas_com_falha: string[];
          id: number;
          rodadas_degradadas_seguidas: number;
          ultima_rodada_em: string;
          ultima_saudavel_em: string | null;
        };
        Insert: {
          degradado: boolean;
          etapas_com_falha: string[];
          id: number;
          rodadas_degradadas_seguidas: number;
          ultima_rodada_em: string;
          ultima_saudavel_em?: string | null;
        };
        Update: {
          degradado?: boolean;
          etapas_com_falha?: string[];
          id?: number;
          rodadas_degradadas_seguidas?: number;
          ultima_rodada_em?: string;
          ultima_saudavel_em?: string | null;
        };
        Relationships: [];
      };
      shipping_calculation_logs: {
        Row: {
          cart_items: Json;
          created_at: string;
          destination_cep: string;
          error_message: string | null;
          id: number;
          origin_cep: string;
          provider: string;
          response_time_ms: number;
          status: string;
        };
        Insert: {
          cart_items: Json;
          created_at?: string;
          destination_cep: string;
          error_message?: string | null;
          id?: number;
          origin_cep: string;
          provider: string;
          response_time_ms: number;
          status: string;
        };
        Update: {
          cart_items?: Json;
          created_at?: string;
          destination_cep?: string;
          error_message?: string | null;
          id?: number;
          origin_cep?: string;
          provider?: string;
          response_time_ms?: number;
          status?: string;
        };
        Relationships: [];
      };
      shipping_quotes_cache: {
        Row: {
          cart_hash: string;
          created_at: string;
          destination_cep: string;
          id: string;
          options: Json;
          origin_cep: string;
        };
        Insert: {
          cart_hash: string;
          created_at?: string;
          destination_cep: string;
          id?: string;
          options: Json;
          origin_cep: string;
        };
        Update: {
          cart_hash?: string;
          created_at?: string;
          destination_cep?: string;
          id?: string;
          options?: Json;
          origin_cep?: string;
        };
        Relationships: [];
      };
      store_config: {
        Row: {
          business_hours: string | null;
          created_at: string | null;
          dominio_publico: string | null;
          enable_coupons: boolean | null;
          enable_reviews: boolean | null;
          enabled_shipping_methods: string[] | null;
          entrega_confirmada_em: string | null;
          free_shipping_card_style: string;
          free_shipping_min: number | null;
          home_sections: Json | null;
          id: number;
          local_cep_range: string | null;
          local_delivery_days: number;
          local_delivery_enabled: boolean;
          local_delivery_fee: number;
          logo_url: string | null;
          manutencao: boolean;
          min_app_version: string | null;
          mp_public_key: string | null;
          national_benefit_scope: string;
          national_discount_type: string | null;
          national_discount_value: number;
          national_shipping_min: number;
          national_shipping_strategy: string;
          origin_cep: string | null;
          pagamento_confirmado_em: string | null;
          pagamento_online: boolean;
          primary_color: string | null;
          secondary_color: string | null;
          accent_color: string | null;
          branding_assets: Json | null;
          push_marketing_enabled: boolean | null;
          real_time_sales_alerts: boolean | null;
          share_text: string | null;
          shipping_coverage: string;
          shipping_fee: number | null;
          shipping_provider: string;
          store_address: string | null;
          store_city: string | null;
          store_name: string | null;
          store_state: string | null;
          store_description: string | null;
          store_legal_name: string | null;
          store_legal_document: string | null;
          store_support_email: string | null;
          theme_mode: string | null;
          updated_at: string | null;
          vapid_public_key: string | null;
          whatsapp_number: string | null;
        };
        Insert: {
          business_hours?: string | null;
          created_at?: string | null;
          dominio_publico?: string | null;
          enable_coupons?: boolean | null;
          enable_reviews?: boolean | null;
          enabled_shipping_methods?: string[] | null;
          entrega_confirmada_em?: string | null;
          free_shipping_card_style?: string;
          free_shipping_min?: number | null;
          home_sections?: Json | null;
          id: number;
          local_cep_range?: string | null;
          local_delivery_days?: number;
          local_delivery_enabled?: boolean;
          local_delivery_fee?: number;
          logo_url?: string | null;
          manutencao?: boolean;
          min_app_version?: string | null;
          mp_public_key?: string | null;
          national_benefit_scope?: string;
          national_discount_type?: string | null;
          national_discount_value?: number;
          national_shipping_min?: number;
          national_shipping_strategy?: string;
          origin_cep?: string | null;
          pagamento_confirmado_em?: string | null;
          pagamento_online?: boolean;
          primary_color?: string | null;
          secondary_color?: string | null;
          accent_color?: string | null;
          branding_assets?: Json | null;
          push_marketing_enabled?: boolean | null;
          real_time_sales_alerts?: boolean | null;
          share_text?: string | null;
          shipping_coverage?: string;
          shipping_fee?: number | null;
          shipping_provider?: string;
          store_address?: string | null;
          store_city?: string | null;
          store_name?: string | null;
          store_state?: string | null;
          store_description?: string | null;
          store_legal_name?: string | null;
          store_legal_document?: string | null;
          store_support_email?: string | null;
          theme_mode?: string | null;
          updated_at?: string | null;
          vapid_public_key?: string | null;
          whatsapp_number?: string | null;
        };
        Update: {
          business_hours?: string | null;
          created_at?: string | null;
          dominio_publico?: string | null;
          enable_coupons?: boolean | null;
          enable_reviews?: boolean | null;
          enabled_shipping_methods?: string[] | null;
          entrega_confirmada_em?: string | null;
          free_shipping_card_style?: string;
          free_shipping_min?: number | null;
          home_sections?: Json | null;
          id?: number;
          local_cep_range?: string | null;
          local_delivery_days?: number;
          local_delivery_enabled?: boolean;
          local_delivery_fee?: number;
          logo_url?: string | null;
          manutencao?: boolean;
          min_app_version?: string | null;
          mp_public_key?: string | null;
          national_benefit_scope?: string;
          national_discount_type?: string | null;
          national_discount_value?: number;
          national_shipping_min?: number;
          national_shipping_strategy?: string;
          origin_cep?: string | null;
          pagamento_confirmado_em?: string | null;
          pagamento_online?: boolean;
          primary_color?: string | null;
          secondary_color?: string | null;
          accent_color?: string | null;
          branding_assets?: Json | null;
          push_marketing_enabled?: boolean | null;
          real_time_sales_alerts?: boolean | null;
          share_text?: string | null;
          shipping_coverage?: string;
          shipping_fee?: number | null;
          shipping_provider?: string;
          store_address?: string | null;
          store_city?: string | null;
          store_name?: string | null;
          store_state?: string | null;
          store_description?: string | null;
          store_legal_name?: string | null;
          store_legal_document?: string | null;
          store_support_email?: string | null;
          theme_mode?: string | null;
          updated_at?: string | null;
          vapid_public_key?: string | null;
          whatsapp_number?: string | null;
        };
        Relationships: [];
      };
      store_shipping_credentials: {
        Row: {
          credentials: Json;
          provider: string;
          updated_at: string;
        };
        Insert: {
          credentials: Json;
          provider: string;
          updated_at?: string;
        };
        Update: {
          credentials?: Json;
          provider?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_addresses: {
        Row: {
          cep: string;
          city: string;
          complement: string | null;
          created_at: string | null;
          id: string;
          is_default: boolean | null;
          name: string;
          neighborhood: string;
          number: string;
          recipient_name: string;
          reference: string | null;
          state: string;
          street: string;
          updated_at: string | null;
          user_id: string;
        };
        Insert: {
          cep: string;
          city: string;
          complement?: string | null;
          created_at?: string | null;
          id?: string;
          is_default?: boolean | null;
          name: string;
          neighborhood: string;
          number: string;
          recipient_name: string;
          reference?: string | null;
          state: string;
          street: string;
          updated_at?: string | null;
          user_id: string;
        };
        Update: {
          cep?: string;
          city?: string;
          complement?: string | null;
          created_at?: string | null;
          id?: string;
          is_default?: boolean | null;
          name?: string;
          neighborhood?: string;
          number?: string;
          recipient_name?: string;
          reference?: string | null;
          state?: string;
          street?: string;
          updated_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      visitas_por_dia: {
        Row: {
          canal: string;
          contagem: number;
          dia: string;
        };
        Insert: {
          canal: string;
          contagem?: number;
          dia: string;
        };
        Update: {
          canal?: string;
          contagem?: number;
          dia?: string;
        };
        Relationships: [];
      };
      vor_receipts: {
        Row: {
          action_type: string;
          created_at: string | null;
          id: string;
          input_data: Json;
          output_data: Json;
          previous_hash: string | null;
          proof_hash: string;
          verified: boolean | null;
        };
        Insert: {
          action_type: string;
          created_at?: string | null;
          id?: string;
          input_data?: Json;
          output_data?: Json;
          previous_hash?: string | null;
          proof_hash: string;
          verified?: boolean | null;
        };
        Update: {
          action_type?: string;
          created_at?: string | null;
          id?: string;
          input_data?: Json;
          output_data?: Json;
          previous_hash?: string | null;
          proof_hash?: string;
          verified?: boolean | null;
        };
        Relationships: [];
      };
    };
    Views: {
      sales_overview: {
        Row: {
          average_ticket: number | null;
          gross_revenue: number | null;
          net_revenue: number | null;
          sales_day: string | null;
          total_orders: number | null;
        };
        Relationships: [];
      };
      v_store_config: {
        Row: {
          business_hours: string | null;
          created_at: string | null;
          dominio_publico: string | null;
          enable_coupons: boolean | null;
          enable_reviews: boolean | null;
          enabled_shipping_methods: string[] | null;
          entrega_local_liberada: boolean | null;
          free_shipping_card_style: string | null;
          free_shipping_min: number | null;
          home_sections: Json | null;
          id: number | null;
          local_cep_range: string | null;
          local_delivery_days: number | null;
          local_delivery_enabled: boolean | null;
          local_delivery_fee: number | null;
          logo_url: string | null;
          manutencao: boolean | null;
          min_app_version: string | null;
          mp_public_key: string | null;
          national_benefit_scope: string | null;
          national_discount_type: string | null;
          national_discount_value: number | null;
          national_shipping_min: number | null;
          national_shipping_strategy: string | null;
          origin_cep: string | null;
          pagamento_na_entrega_liberado: boolean | null;
          pagamento_online: boolean | null;
          primary_color: string | null;
          secondary_color: string | null;
          accent_color: string | null;
          branding_assets: Json | null;
          push_marketing_enabled: boolean | null;
          real_time_sales_alerts: boolean | null;
          store_address: string | null;
          store_description: string | null;
          store_legal_name: string | null;
          store_legal_document: string | null;
          store_support_email: string | null;
          share_text: string | null;
          shipping_coverage: string | null;
          shipping_fee: number | null;
          shipping_provider: string | null;
          store_city: string | null;
          store_name: string | null;
          store_state: string | null;
          theme_mode: string | null;
          updated_at: string | null;
          vapid_public_key: string | null;
          whatsapp_number: string | null;
        };
        Insert: {
          business_hours?: string | null;
          created_at?: string | null;
          dominio_publico?: string | null;
          enable_coupons?: boolean | null;
          enable_reviews?: boolean | null;
          enabled_shipping_methods?: string[] | null;
          free_shipping_card_style?: string | null;
          free_shipping_min?: number | null;
          home_sections?: Json | null;
          id?: number | null;
          local_cep_range?: string | null;
          local_delivery_days?: number | null;
          local_delivery_enabled?: boolean | null;
          local_delivery_fee?: number | null;
          logo_url?: string | null;
          manutencao?: boolean | null;
          min_app_version?: string | null;
          mp_public_key?: string | null;
          national_benefit_scope?: string | null;
          national_discount_type?: string | null;
          national_discount_value?: number | null;
          national_shipping_min?: number | null;
          national_shipping_strategy?: string | null;
          origin_cep?: string | null;
          pagamento_online?: boolean | null;
          primary_color?: string | null;
          secondary_color?: string | null;
          accent_color?: string | null;
          branding_assets?: Json | null;
          push_marketing_enabled?: boolean | null;
          real_time_sales_alerts?: boolean | null;
          share_text?: string | null;
          shipping_coverage?: string | null;
          shipping_fee?: number | null;
          shipping_provider?: string | null;
          store_city?: string | null;
          store_name?: string | null;
          store_state?: string | null;
          theme_mode?: string | null;
          updated_at?: string | null;
          vapid_public_key?: string | null;
          whatsapp_number?: string | null;
        };
        Update: {
          business_hours?: string | null;
          created_at?: string | null;
          dominio_publico?: string | null;
          enable_coupons?: boolean | null;
          enable_reviews?: boolean | null;
          enabled_shipping_methods?: string[] | null;
          free_shipping_card_style?: string | null;
          free_shipping_min?: number | null;
          home_sections?: Json | null;
          id?: number | null;
          local_cep_range?: string | null;
          local_delivery_days?: number | null;
          local_delivery_enabled?: boolean | null;
          local_delivery_fee?: number | null;
          logo_url?: string | null;
          manutencao?: boolean | null;
          min_app_version?: string | null;
          mp_public_key?: string | null;
          national_benefit_scope?: string | null;
          national_discount_type?: string | null;
          national_discount_value?: number | null;
          national_shipping_min?: number | null;
          national_shipping_strategy?: string | null;
          origin_cep?: string | null;
          pagamento_online?: boolean | null;
          primary_color?: string | null;
          secondary_color?: string | null;
          accent_color?: string | null;
          branding_assets?: Json | null;
          push_marketing_enabled?: boolean | null;
          real_time_sales_alerts?: boolean | null;
          share_text?: string | null;
          shipping_coverage?: string | null;
          shipping_fee?: number | null;
          shipping_provider?: string | null;
          store_city?: string | null;
          store_name?: string | null;
          store_state?: string | null;
          theme_mode?: string | null;
          updated_at?: string | null;
          vapid_public_key?: string | null;
          whatsapp_number?: string | null;
        };
        Relationships: [];
      };
      vw_produtos_admin: {
        Row: {
          altura_cm: number | null;
          ativo: boolean | null;
          calculated_points: number | null;
          categoria: string | null;
          codigo: string | null;
          codigo_barras: string | null;
          comprimento_cm: number | null;
          custo: number | null;
          data_cadastro: string | null;
          deleted_at: string | null;
          descricao: string | null;
          estoque: number | null;
          estoque_minimo: number | null;
          fornecedor_id: string | null;
          frete_gratis: boolean | null;
          id: string | null;
          imagem_url: string | null;
          imagem_urls: string[] | null;
          is_bestseller: boolean | null;
          largura_cm: number | null;
          meta_description: string | null;
          meta_title: string | null;
          nome: string | null;
          peso_kg: number | null;
          preco_original: number | null;
          preco_venda: number | null;
          rating: number | null;
          review_count: number | null;
          sold: number | null;
          tags: string[] | null;
          ultima_atualizacao: string | null;
        };
        Insert: {
          altura_cm?: number | null;
          ativo?: boolean | null;
          calculated_points?: number | null;
          categoria?: string | null;
          codigo?: string | null;
          codigo_barras?: string | null;
          comprimento_cm?: number | null;
          custo?: number | null;
          data_cadastro?: string | null;
          deleted_at?: string | null;
          descricao?: string | null;
          estoque?: number | null;
          estoque_minimo?: number | null;
          fornecedor_id?: string | null;
          frete_gratis?: boolean | null;
          id?: string | null;
          imagem_url?: string | null;
          imagem_urls?: string[] | null;
          is_bestseller?: boolean | null;
          largura_cm?: number | null;
          meta_description?: string | null;
          meta_title?: string | null;
          nome?: string | null;
          peso_kg?: number | null;
          preco_original?: number | null;
          preco_venda?: number | null;
          rating?: number | null;
          review_count?: number | null;
          sold?: number | null;
          tags?: string[] | null;
          ultima_atualizacao?: string | null;
        };
        Update: {
          altura_cm?: number | null;
          ativo?: boolean | null;
          calculated_points?: number | null;
          categoria?: string | null;
          codigo?: string | null;
          codigo_barras?: string | null;
          comprimento_cm?: number | null;
          custo?: number | null;
          data_cadastro?: string | null;
          deleted_at?: string | null;
          descricao?: string | null;
          estoque?: number | null;
          estoque_minimo?: number | null;
          fornecedor_id?: string | null;
          frete_gratis?: boolean | null;
          id?: string | null;
          imagem_url?: string | null;
          imagem_urls?: string[] | null;
          is_bestseller?: boolean | null;
          largura_cm?: number | null;
          meta_description?: string | null;
          meta_title?: string | null;
          nome?: string | null;
          peso_kg?: number | null;
          preco_original?: number | null;
          preco_venda?: number | null;
          rating?: number | null;
          review_count?: number | null;
          sold?: number | null;
          tags?: string[] | null;
          ultima_atualizacao?: string | null;
        };
        Relationships: [];
      };
      vw_produtos_public: {
        Row: {
          altura_cm: number | null;
          ativo: boolean | null;
          calculated_points: number | null;
          categoria: string | null;
          codigo: string | null;
          codigo_barras: string | null;
          comprimento_cm: number | null;
          data_cadastro: string | null;
          descricao: string | null;
          estoque: number | null;
          frete_gratis: boolean | null;
          id: string | null;
          imagem_url: string | null;
          imagem_urls: string[] | null;
          is_bestseller: boolean | null;
          largura_cm: number | null;
          meta_description: string | null;
          meta_title: string | null;
          nome: string | null;
          peso_kg: number | null;
          preco_original: number | null;
          preco_venda: number | null;
          rating: number | null;
          review_count: number | null;
          sold: number | null;
          tags: string[] | null;
          ultima_atualizacao: string | null;
        };
        Insert: {
          altura_cm?: number | null;
          ativo?: boolean | null;
          calculated_points?: number | null;
          categoria?: string | null;
          codigo?: string | null;
          codigo_barras?: string | null;
          comprimento_cm?: number | null;
          data_cadastro?: string | null;
          descricao?: string | null;
          estoque?: number | null;
          frete_gratis?: boolean | null;
          id?: string | null;
          imagem_url?: string | null;
          imagem_urls?: string[] | null;
          is_bestseller?: boolean | null;
          largura_cm?: number | null;
          meta_description?: string | null;
          meta_title?: string | null;
          nome?: string | null;
          peso_kg?: number | null;
          preco_original?: number | null;
          preco_venda?: number | null;
          rating?: number | null;
          review_count?: number | null;
          sold?: number | null;
          tags?: string[] | null;
          ultima_atualizacao?: string | null;
        };
        Update: {
          altura_cm?: number | null;
          ativo?: boolean | null;
          calculated_points?: number | null;
          categoria?: string | null;
          codigo?: string | null;
          codigo_barras?: string | null;
          comprimento_cm?: number | null;
          data_cadastro?: string | null;
          descricao?: string | null;
          estoque?: number | null;
          frete_gratis?: boolean | null;
          id?: string | null;
          imagem_url?: string | null;
          imagem_urls?: string[] | null;
          is_bestseller?: boolean | null;
          largura_cm?: number | null;
          meta_description?: string | null;
          meta_title?: string | null;
          nome?: string | null;
          peso_kg?: number | null;
          preco_original?: number | null;
          preco_venda?: number | null;
          rating?: number | null;
          review_count?: number | null;
          sold?: number | null;
          tags?: string[] | null;
          ultima_atualizacao?: string | null;
        };
        Relationships: [];
      };
      vw_questions_public: {
        Row: {
          author_avatar_url: string | null;
          author_name: string | null;
          created_at: string | null;
          id: string | null;
          product_id: string | null;
          question: string | null;
        };
        Insert: {
          author_avatar_url?: never;
          author_name?: never;
          created_at?: string | null;
          id?: string | null;
          product_id?: string | null;
          question?: string | null;
        };
        Update: {
          author_avatar_url?: never;
          author_name?: never;
          created_at?: string | null;
          id?: string | null;
          product_id?: string | null;
          question?: string | null;
        };
        Relationships: [];
      };
      vw_questions_with_answers_count: {
        Row: {
          answers_count: number | null;
          created_at: string | null;
          id: string | null;
          product_id: string | null;
          question: string | null;
          user_id: string | null;
        };
        Insert: {
          answers_count?: never;
          created_at?: string | null;
          id?: string | null;
          product_id?: string | null;
          question?: string | null;
          user_id?: string | null;
        };
        Update: {
          answers_count?: never;
          created_at?: string | null;
          id?: string | null;
          product_id?: string | null;
          question?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "fk_questions_user_public_profiles";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "public_profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "questions_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "produtos";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "questions_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_admin";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "questions_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "vw_produtos_public";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "questions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      vw_reviews_public: {
        Row: {
          author_avatar_url: string | null;
          author_name: string | null;
          comment: string | null;
          created_at: string | null;
          helpful: number | null;
          id: string | null;
          merchant_reply: string | null;
          merchant_reply_at: string | null;
          product_id: string | null;
          rating: number | null;
          verified: boolean | null;
        };
        Insert: {
          author_avatar_url?: never;
          author_name?: never;
          comment?: string | null;
          created_at?: string | null;
          helpful?: number | null;
          id?: string | null;
          merchant_reply?: string | null;
          merchant_reply_at?: string | null;
          product_id?: string | null;
          rating?: number | null;
          verified?: boolean | null;
        };
        Update: {
          author_avatar_url?: never;
          author_name?: never;
          comment?: string | null;
          created_at?: string | null;
          helpful?: number | null;
          id?: string | null;
          merchant_reply?: string | null;
          merchant_reply_at?: string | null;
          product_id?: string | null;
          rating?: number | null;
          verified?: boolean | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      salvar_config_mototaxi: {
        Args: { p_whatsapp: string | null; p_nome: string | null };
        Returns: Json;
      };
      answer_question_if_current: {
        Args: { p_answer: string; p_question_id: string; p_versao_vista: Json };
        Returns: boolean;
      };
      answer_question_atomic:
        | {
            Args: { p_answer: string; p_question_id: string };
            Returns: undefined;
          }
        | {
            Args: {
              p_admin_id: string;
              p_answer: string;
              p_question_id: string;
            };
            Returns: undefined;
          };
      check_is_admin: { Args: never; Returns: boolean };
      admin_desistencia_marcar: {
        Args: { p_id: string };
        Returns: boolean;
      };
      admin_desistencias_conferidas: {
        Args: { p_ler_itens?: boolean; p_pagina?: number };
        Returns: Json;
      };
      admin_desistencias_dos_pedidos: {
        Args: { p_pedidos: string[] };
        Returns: Json;
      };
      admin_desistencias_listar: {
        Args: { p_ler_itens?: boolean; p_pagina?: number };
        Returns: Json;
      };
      admin_devolucao_concluir: {
        Args: {
          p_entregues?: Json;
          p_id: string;
          p_itens: Json;
          p_observacao?: string | null;
          p_resolucao: string;
          p_valor_reembolso?: number | null;
        };
        Returns: Json;
      };
      admin_devolucao_concluir_com_origem: {
        Args: {
          p_entregues?: Json;
          p_id: string;
          p_itens: Json;
          p_observacao?: string | null;
          p_origem_saida?: string | null;
          p_resolucao: string;
          p_valor_reembolso?: number | null;
        };
        Returns: Json;
      };
      admin_devolucao_decidir: {
        Args: {
          p_aprovar: boolean;
          p_coleta_em?: string | null;
          p_id: string;
          p_mensagem?: string | null;
        };
        Returns: Json;
      };
      admin_devolucao_desfazer_registro: {
        Args: { p_id: string };
        Returns: Json;
      };
      admin_devolucao_liberar_vinculo_reverso: {
        Args: { p_conferi_no_melhor_envio?: boolean; p_id: string };
        Returns: Json;
      };
      admin_devolucao_reembolso_por_fora: {
        Args: { p_devolucao_id: string; p_refund_esperado: string };
        Returns: Json;
      };
      admin_devolucao_reembolso_por_fora_apos_espera: {
        Args: {
          p_confirmacao: string;
          p_devolucao_id: string;
          p_refund_esperado: string;
        };
        Returns: Json;
      };
      admin_devolucao_reembolso_por_fora_com_origem: {
        Args: {
          p_devolucao_id: string;
          p_refund_esperado: string;
          p_origem_saida?: string | null;
        };
        Returns: Json;
      };
      admin_devolucao_reemitir_reembolso: {
        Args: { p_devolucao_id: string; p_manual?: boolean };
        Returns: Json;
      };
      admin_devolucao_registrar: {
        Args: {
          p_codigo?: string | null;
          p_evento: string;
          p_id: string;
          p_nota?: string | null;
        };
        Returns: Json;
      };
      admin_devolucao_registrar_na_loja: {
        Args: {
          p_detalhe: string | null;
          p_itens: Json;
          p_motivo: string;
          p_order_id: string;
          p_resolucao: string;
        };
        Returns: Json;
      };
      admin_devolucao_reprovar: {
        Args: { p_id: string; p_motivo: string };
        Returns: Json;
      };
      admin_devolucoes_listar: {
        Args: {
          p_busca?: string | null;
          p_limite?: number;
          p_offset?: number;
          p_status?: string | null;
        };
        Returns: Json;
      };
      admin_cupom_clientes: {
        Args: { p_coupon_id: string };
        Returns: {
          email: string | null;
          nome: string | null;
          user_id: string;
        }[];
      };
      admin_cupom_definir_clientes: {
        Args: { p_clientes: string[]; p_coupon_id: string };
        Returns: number;
      };
      cupons_do_checkout: {
        Args: { p_subtotal: number };
        Returns: {
          aplica: boolean;
          codigo: string;
          desconto: number;
          exclusivo: boolean;
          falta: number;
          minimo: number;
          tipo: string;
          valido_ate: string | null;
          valor: number;
        }[];
      };
      anular_venda_presencial: {
        Args: { p_motivo: string; p_order_id: string };
        Returns: Json;
      };
      apagar_categoria_vazia: {
        Args: { p_id: string };
        Returns: Json;
      };
      categorias_com_uso: {
        Args: never;
        Returns: Json;
      };
      renomear_categoria: {
        Args: { p_id: string; p_novo_nome: string };
        Returns: Json;
      };
      assinatura_da_loja_ler: {
        Args: never;
        Returns: Json;
      };
      autorizar_post_do_estorno: {
        Args: { p_refund_id: string; p_valor: number };
        Returns: Json;
      };
      cancelar_devolucao: {
        Args: { p_id: string };
        Returns: Json;
      };
      cancelar_pedido_com_cobranca: {
        Args: {
          p_ator: string;
          p_notes?: string;
          p_order_id: string;
          p_pagamento_esperado: string;
          p_vaga_esperada: string;
        };
        Returns: Json;
      };
      check_user_confirmation_status: {
        Args: { p_email: string };
        Returns: Json;
      };
      concluir_estorno: {
        Args: {
          p_mp_refund_id?: string;
          p_mp_status?: string;
          p_mp_status_detail?: string;
          p_refund_id: string;
        };
        Returns: Json;
      };
      confirmar_aviso_ao_lojista: {
        Args: { p_chave: string };
        Returns: boolean;
      };
      confirmar_pagamento: {
        Args: { p_order_id: string; p_payment_id: string; p_status: string };
        Returns: string;
      };
      confirmar_retorno_do_produto: {
        Args: { p_order_id: string };
        Returns: Json;
      };
      contar_entrada: { Args: { p_canal: string }; Returns: undefined };
      create_marketplace_order: {
        Args: {
          p_address_id: string;
          p_coupon_code?: string;
          p_customer_name?: string;
          p_customer_phone?: string;
          p_items: Json;
          p_observation?: string;
          p_payment_method: string;
        };
        Returns: string;
      };
      create_marketplace_order_v22: {
        Args: {
          p_address_data?: Json;
          p_address_id: string;
          p_coupon_code: string;
          p_customer_name: string;
          p_customer_phone: string;
          p_items: Json;
          p_observation: string;
          p_payment_method: string;
          p_shipping_cost: number;
          p_total_amount: number;
        };
        Returns: string;
      };
      create_marketplace_order_v23: {
        Args: {
          p_address_data: Json;
          p_address_id: string;
          p_coupon_code: string;
          p_customer_name: string;
          p_customer_phone: string;
          p_destination_cep: string;
          p_idempotency_key?: string;
          p_items: Json;
          p_observation: string;
          p_payment_method: string;
          p_shipping_cost: number;
          p_shipping_option_id: string;
          p_total_amount: number;
        };
        Returns: string;
      };
      create_marketplace_order_v24: {
        Args: {
          p_address_data: Json;
          p_address_id: string;
          p_coupon_code: string;
          p_customer_name: string;
          p_customer_phone: string;
          p_destination_cep: string;
          p_idempotency_key?: string;
          p_items: Json;
          p_observation: string;
          p_payment_method: string;
          p_shipping_cost: number;
          p_shipping_option_id: string;
          p_total_amount: number;
        };
        Returns: string;
      };
      buscar_clientes_do_balcao: {
        Args: { p_limite: number; p_search: string };
        Returns: Json;
      };
      buscar_por_codigo_barras: {
        Args: { p_codigo: string };
        Returns: Json;
      };
      crm_clientes: {
        Args: {
          p_busca?: string | null;
          p_limite?: number;
          p_offset?: number;
          p_segmento?: string | null;
        };
        Returns: Json;
      };
      crm_visao: {
        Args: { p_fim: string; p_inicio: string };
        Returns: Json;
      };
      crm_visitas: {
        Args: { p_fim: string; p_inicio: string };
        Returns: Json;
      };
      decrement_stock: {
        Args: { p_id: string; quantity: number };
        Returns: undefined;
      };
      devolver_cupons_de_pedidos_mortos: { Args: never; Returns: number };
      devolver_estoque: { Args: { p_order_id: string }; Returns: number };
      devolver_uso_cupom: { Args: { p_order_id: string }; Returns: number };
      expirar_pedidos_vencidos: { Args: never; Returns: number };
      f_digitos: { Args: { "": string }; Returns: string };
      f_unaccent: { Args: { "": string }; Returns: string };
      devolucao_detalhe: {
        Args: { p_id: string };
        Returns: Json;
      };
      devolucao_elegibilidade: {
        Args: { p_order_id: string };
        Returns: Json;
      };
      devolucoes_desfeitas_pela_loja: {
        Args: { p_ids: string[] };
        Returns: Json;
      };
      devolucoes_do_pedido: {
        Args: { p_order_id: string };
        Returns: Json;
      };
      fin_caixa_abrir: {
        Args: { p_conta_id?: string | null; p_valor_abertura: number };
        Returns: Json;
      };
      fin_caixa_atual: {
        Args: never;
        Returns: Json;
      };
      fin_caixa_fechar: {
        Args: { p_observacao?: string | null; p_valor_contado: number };
        Returns: Json;
      };
      fin_caixa_fechar_sessao: {
        Args: {
          p_observacao?: string;
          p_sessao_id: string;
          p_valor_contado: number;
        };
        Returns: Json;
      };
      fin_caixa_historico: {
        Args: { p_limite?: number };
        Returns: Json;
      };
      fin_caixa_movimentar: {
        Args: {
          p_conta_contrapartida?: string | null;
          p_descricao: string;
          p_tipo: string;
          p_valor: number;
        };
        Returns: Json;
      };
      fin_caixa_movimentar_com_chave: {
        Args: {
          p_chave: string;
          p_conta_contrapartida?: string;
          p_descricao: string;
          p_sessao_id: string;
          p_tipo: string;
          p_valor: number;
        };
        Returns: Json;
      };
      fin_categoria_salvar: {
        Args: { p: Json };
        Returns: Json;
      };
      fin_categorias_listar: {
        Args: never;
        Returns: Json;
      };
      fin_conta_salvar: {
        Args: { p: Json };
        Returns: Json;
      };
      fin_contas_listar: {
        Args: never;
        Returns: Json;
      };
      fin_dre: {
        Args: { p_fim: string; p_inicio: string };
        Returns: Json;
      };
      fin_extrato: {
        Args: { p_conta_id?: string | null; p_fim: string; p_inicio: string };
        Returns: Json;
      };
      fin_lancamento_baixar: {
        Args: {
          p_conta_id?: string | null;
          p_data?: string | null;
          p_id: string;
        };
        Returns: Json;
      };
      fin_lancamento_cancelar: {
        Args: { p_id: string; p_motivo: string };
        Returns: Json;
      };
      fin_lancamento_salvar: {
        Args: { p: Json };
        Returns: Json;
      };
      fin_previstos: {
        Args: { p_tipo: string };
        Returns: Json;
      };
      fin_resumo: {
        Args: { p_fim: string; p_inicio: string };
        Returns: Json;
      };
      // Escrito à mão (migration 20261440000000): só o dono da loja grava; devolve a linha de fiscal_cadastro.
      fiscal_cadastro_salvar: {
        Args: { p: Json };
        Returns: Json;
      };
      generate_order_otp_v1: {
        Args: { p_email: string; p_order_fragment: string; p_whatsapp: string };
        Returns: boolean;
      };
      generate_order_otp_v2: {
        Args: { p_email: string; p_order_fragment: string; p_whatsapp: string };
        Returns: Json;
      };
      get_active_products_internal: {
        Args: never;
        Returns: {
          altura_cm: number | null;
          ativo: boolean | null;
          calculated_points: number | null;
          categoria: string | null;
          codigo: string | null;
          codigo_barras: string | null;
          comprimento_cm: number | null;
          custo: number | null;
          data_cadastro: string;
          deleted_at: string | null;
          descricao: string | null;
          estoque: number | null;
          estoque_minimo: number | null;
          fornecedor_id: string | null;
          frete_gratis: boolean | null;
          id: string;
          imagem_url: string | null;
          imagem_urls: string[] | null;
          is_bestseller: boolean | null;
          largura_cm: number | null;
          meta_description: string | null;
          meta_title: string | null;
          nome: string;
          peso_kg: number | null;
          preco_original: number | null;
          preco_venda: number;
          rating: number | null;
          review_count: number | null;
          sold: number | null;
          tags: string[] | null;
          ultima_atualizacao: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "produtos";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      get_admin_analytics_v2: {
        Args: { p_limit_days?: number };
        Returns: Json;
      };
      get_admin_customers_paged: {
        Args: {
          p_page?: number;
          p_page_size?: number;
          p_search?: string;
          p_sort_direction?: string;
          p_sort_field?: string;
        };
        Returns: Json;
      };
      get_admin_dashboard_stats: { Args: never; Returns: Json };
      get_admin_dashboard_summary: { Args: never; Returns: Json };
      get_admin_executive_summary: { Args: never; Returns: Json };
      get_admin_list_paginated: {
        Args: {
          p_filter_status?: string;
          p_page_number?: number;
          p_page_size?: number;
          p_search_query?: string;
          p_table_name: string;
        };
        Returns: Json;
      };
      get_admin_orders_cancelados_recentes: {
        Args: {
          p_dias?: number | null;
          p_page?: number;
          p_page_size?: number;
        };
        Returns: Json;
      };
      get_admin_orders_paged: {
        Args: {
          p_canal?: string;
          p_end_date?: string;
          p_page?: number;
          p_page_size?: number;
          p_payment_status?: string;
          p_search?: string;
          p_start_date?: string;
          p_status?: string;
        };
        Returns: Json;
      };
      get_admin_products_paged: {
        Args: {
          p_category?: string;
          p_page?: number;
          p_page_size?: number;
          p_search?: string;
          p_status?: string;
          p_stock?: string;
        };
        Returns: Json;
      };
      get_admin_questions_paged: {
        Args: {
          p_filter?: string;
          p_page?: number;
          p_page_size?: number;
          p_search?: string;
        };
        Returns: Json;
      };
      get_admin_reviews_paged: {
        Args: {
          p_page?: number;
          p_page_size?: number;
          p_rating?: string;
          p_search?: string;
          p_status?: string;
        };
        Returns: Json;
      };
      get_admin_user_detail: { Args: { p_user_id: string }; Returns: Json };
      get_category_analytics: {
        Args: { end_date: string; start_date: string };
        Returns: {
          avg_ticket: number;
          name: string;
          orders: number;
          value: number;
        }[];
      };
      get_category_sales: {
        Args: { end_date: string; start_date: string };
        Returns: Json;
      };
      get_coupon_stats: {
        Args: never;
        Returns: {
          active_coupons: number;
          avg_discount: number;
          total_coupons: number;
          total_uses: number;
        }[];
      };
      get_customer_intelligence: {
        Args: never;
        Returns: {
          customer_id: string;
          customer_name: string;
          is_push_subscribed: boolean;
          last_order_at: string;
          ltv_score: number;
          order_count: number;
          total_spent: number;
        }[];
      };
      get_inventory_health: {
        Args: never;
        Returns: {
          current_stock: number;
          days_remaining: number;
          product_id: string;
          product_name: string;
          sales_last_30d: number;
        }[];
      };
      get_my_complete_profile: {
        Args: never;
        Returns: {
          avatar_url: string;
          cover_url: string;
          created_at: string;
          full_name: string;
          id: string;
          role: string;
          whatsapp: string;
        }[];
      };
      get_my_cpf: {
        Args: never;
        Returns: string;
      };
      get_orders_by_otp_v1: {
        Args: { p_email: string; p_otp: string };
        Returns: Json;
      };
      get_orders_by_otp_v2: {
        Args: {
          p_email: string;
          p_fragmento: string;
          p_otp: string;
          p_whatsapp: string;
        };
        Returns: Json;
      };
      get_orders_by_whatsapp_v3: {
        Args: {
          p_customer_email: string;
          p_order_fragment: string;
          p_phone_number: string;
        };
        Returns: Json[];
      };
      get_product_optimization_data: {
        Args: never;
        Returns: {
          current_min: number;
          id: string;
          name: string;
          velocity: number;
        }[];
      };
      get_product_recommendations: {
        Args: { p_limit?: number; p_product_id: string };
        Returns: {
          altura_cm: number | null;
          ativo: boolean | null;
          calculated_points: number | null;
          categoria: string | null;
          codigo: string | null;
          codigo_barras: string | null;
          comprimento_cm: number | null;
          custo: number | null;
          data_cadastro: string;
          deleted_at: string | null;
          descricao: string | null;
          estoque: number | null;
          estoque_minimo: number | null;
          fornecedor_id: string | null;
          frete_gratis: boolean | null;
          id: string;
          imagem_url: string | null;
          imagem_urls: string[] | null;
          is_bestseller: boolean | null;
          largura_cm: number | null;
          meta_description: string | null;
          meta_title: string | null;
          nome: string;
          peso_kg: number | null;
          preco_original: number | null;
          preco_venda: number;
          rating: number | null;
          review_count: number | null;
          sold: number | null;
          tags: string[] | null;
          ultima_atualizacao: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "produtos";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      get_product_stats: { Args: never; Returns: Json[] };
      get_products_with_variants: { Args: never; Returns: Json[] };
      get_retention_analytics: {
        Args: never;
        Returns: {
          month: string;
          retention_rate: number;
          returning_customers: number;
          total_customers: number;
        }[];
      };
      get_retention_rate: { Args: never; Returns: number };
      get_reviews_metrics: {
        Args: { p_rating?: number; p_search?: string };
        Returns: {
          average_rating: number;
          total_replied: number;
          total_verified: number;
        }[];
      };
      get_sales_analytics: {
        Args: { end_date: string; start_date: string };
        Returns: {
          day: string;
          orders: number;
          revenue: number;
          ticket: number;
        }[];
      };
      get_segmented_push_count: {
        Args: {
          p_days_inactive?: number;
          p_min_ltv?: number;
          p_segment?: string;
        };
        Returns: number;
      };
      get_segmented_push_targets: {
        Args: {
          p_days_inactive?: number;
          p_min_ltv?: number;
          p_segment?: string;
        };
        Returns: {
          auth: string;
          endpoint: string;
          p256dh: string;
          user_id: string;
        }[];
      };
      increment_helpful: { Args: { review_id: string }; Returns: undefined };
      is_admin: { Args: never; Returns: boolean };
      is_admin_atual: { Args: never; Returns: boolean };
      informar_email_da_visitante: {
        Args: { p_email: string; p_order_id: string };
        Returns: Json;
      };
      informar_envio_devolucao: {
        Args: { p_codigo_rastreio: string; p_id: string };
        Returns: Json;
      };
      is_local_cep: {
        Args: {
          p_dest_cep: string;
          p_local_cep_range: string;
          p_origin_cep: string;
        };
        Returns: boolean;
      };
      liberar_aviso_ao_lojista: { Args: { p_chave: string }; Returns: boolean };
      liberar_cobranca_do_pedido: {
        Args: { p_gateway_payment_id?: string | null; p_order_id: string };
        Returns: boolean;
      };
      liberar_email_de_confirmacao: {
        Args: { p_order_id: string };
        Returns: undefined;
      };
      marcar_visitas_da_reconciliacao: {
        Args: {
          p_cobrancas_terminais?: string[];
          p_terminais?: string[];
          p_visitados: string[];
        };
        Returns: number;
      };
      move_banner_atomic: {
        Args: { p_banner_id: string; p_direcao: string; p_position: string };
        Returns: string;
      };
      nivel_do_banco: { Args: never; Returns: number };
      nome_publico_de: { Args: { p_nome: string }; Returns: string };
      normalize_banners_atomic: {
        Args: {
          p_position: string;
          p_prioritario?: string;
          p_prioritario_depois?: boolean;
        };
        Returns: number;
      };
      order_refund__liberavel_apos_espera: {
        Args: { p_refund_id: string };
        Returns: boolean;
      };
      order_refund__pode_ter_saido: {
        Args: { p_refund_id: string };
        Returns: boolean;
      };
      pagamentos_a_reconciliar: {
        Args: never;
        Returns: {
          gateway_payment_id: string;
          order_id: string;
        }[];
      };
      anotar_pagamento_sem_registro: {
        Args: {
          p_mp_id: string;
          p_origem: string;
          p_pedido_id: string | null;
          p_tipo: string;
          p_valor: number | null;
        };
        Returns: string;
      };
      painel_inicio: {
        Args: never;
        Returns: Json;
      };
      pecas_sem_tamanho_da_devolucao: {
        Args: { p_order_id: string };
        Returns: {
          devolucao_item_id: string;
        }[];
      };
      pecas_sem_tamanho_pendentes: {
        Args: { p_produto_id?: string };
        Returns: {
          criada_em: string;
          id: string;
          order_id: string | null;
          origem: string;
          produto_id: string;
        }[];
      };
      pedido__mudar_status: {
        Args: {
          p_ator: string;
          p_ator_admin: boolean;
          p_new_status: string;
          p_notes: string;
          p_order_id: string;
          p_pela_edge: boolean;
        };
        Returns: Json;
      };
      pedido__saldo_a_estornar: {
        Args: { p_order_id: string };
        Returns: number;
      };
      pedido_reembolsos_e_saldo: {
        Args: { p_order_id: string };
        Returns: Json;
      };
      perfil_publico_avaliacoes: {
        Args: { p_autor: string };
        Returns: {
          comment: string | null;
          created_at: string;
          helpful: number | null;
          id: string;
          merchant_reply: string | null;
          merchant_reply_at: string | null;
          product_id: string | null;
          produto_imagem_url: string | null;
          produto_nome: string | null;
          rating: number;
          verified: boolean | null;
        }[];
      };
      perfil_publico_perguntas: {
        Args: { p_autor: string };
        Returns: {
          answers: Json;
          created_at: string;
          id: string;
          product_id: string | null;
          produto_imagem_url: string | null;
          produto_nome: string | null;
          question: string;
        }[];
      };
      record_vor_action: {
        Args: {
          p_action_type: string;
          p_input_data: Json;
          p_output_data: Json;
          p_proof_hash: string;
        };
        Returns: undefined;
      };
      reemitir_reembolso_da_devolucao: {
        Args: {
          p_ator: string;
          p_consulta: Json;
          p_devolucao_id: string;
          p_refund_esperado: string;
        };
        Returns: Json;
      };
      registrar_contestacao_no_ledger: {
        Args: {
          p_case_id: string;
          p_casos_na_order: number;
          p_decisao: string;
          p_mp_chargeback_id: string;
          p_order_id: string;
          p_valor_caso: number;
          p_valor_estimado: number;
        };
        Returns: Json;
      };
      registrar_diagnostico_do_estorno: {
        Args: {
          p_mp_codigo?: string;
          p_post_incerto?: boolean;
          p_refund_id: string;
          p_transitorio?: boolean;
        };
        Returns: Json;
      };
      registrar_estorno_externo_do_mp: {
        Args: {
          p_mp_refund_id: string;
          p_mp_status: string;
          p_mp_status_detail: string;
          p_order_id: string;
          p_valor: number;
        };
        Returns: Json;
      };
      registrar_desistencia_por_contato: {
        Args: {
          p_numero: string;
          p_contato_tipo: string;
          p_contato: string;
          p_motivo: string;
        };
        Returns: Json;
      };
      registrar_estorno_manual: { Args: { p_order_id: string }; Returns: Json };
      registrar_estorno_manual_apos_espera: {
        Args: {
          p_confirmacao: string;
          p_order_id: string;
          p_refund_esperado: string;
        };
        Returns: Json;
      };
      registrar_estorno_manual_com_origem: {
        Args: { p_order_id: string; p_origem_saida?: string | null };
        Returns: Json;
      };
      registrar_pagamento_recebido: {
        Args: { p_order_id: string; p_recebido: boolean };
        Returns: Json;
      };
      registrar_venda_presencial: {
        Args: {
          p_cliente_nome?: string | null;
          p_cliente_user_id?: string | null;
          p_cliente_whatsapp?: string | null;
          p_desconto?: number;
          p_idempotency_key?: string | null;
          p_itens: unknown;
          p_observacao?: string | null;
          p_pagamento: string;
          p_total_esperado?: number | null;
        };
        Returns: Json;
      };
      reivindicar_comprovante_da_visitante: {
        Args: { p_order_id: string };
        Returns: boolean;
      };
      reivindicar_email_de_confirmacao: {
        Args: { p_order_id: string };
        Returns: boolean;
      };
      reorder_banners_atomic: {
        Args: {
          p_banner_id_1: string;
          p_banner_id_2: string;
          p_position: string;
        };
        Returns: undefined;
      };
      reply_review_atomic:
        | { Args: { p_reply: string; p_review_id: string }; Returns: undefined }
        | {
            Args: { p_admin_id: string; p_reply: string; p_review_id: string };
            Returns: undefined;
          };
      read_store_identity: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      reservar_aviso_ao_lojista: { Args: { p_chave: string }; Returns: string };
      resolver_peca_sem_tamanho: {
        Args: { p_peca_id: string; p_variant_id: string | null };
        Returns: Json;
      };
      rls_admin_atual: { Args: never; Returns: boolean };
      salvar_config_pagamento_cartao: {
        Args: { p_credito: boolean; p_debito: boolean; p_parcelas_max: number };
        Returns: Json;
      };
      salvar_politica_de_devolucao: {
        Args: { p: Json };
        Returns: Json;
      };
      salvar_produto_com_grade: {
        Args: {
          p_produto_id: string;
          p_base_atualizado_em: string | null;
          p_produto: Json;
          p_variantes: Json;
          p_apagar: string[];
        };
        Returns: Json;
      };
      saude_da_loja: { Args: never; Returns: Json };
      saude_da_reconciliacao_registrar: {
        Args: { p_degradado: boolean; p_etapas_com_falha: string[] };
        Returns: undefined;
      };
      save_store_identity: {
        Args: {
          expected_revision: string;
          expected_identity: Json;
          desired_identity: Json;
        };
        Returns: Json;
      };
      set_my_cpf: {
        Args: { p_cpf: string };
        Returns: undefined;
      };
      situacao_das_vendas_da_loja: {
        Args: never;
        Returns: Json;
      };
      solicitar_devolucao: {
        Args: {
          p_detalhe?: string | null;
          p_fotos?: string[];
          p_itens: Json;
          p_metodo: string;
          p_motivo: string;
          p_order_id: string;
          p_resolucao: string;
        };
        Returns: Json;
      };
      solicitar_estorno: {
        Args: { p_amount: number; p_motivo: string; p_order_id: string };
        Returns: Json;
      };
      solicitar_estorno_com_chave: {
        Args: {
          p_amount: number;
          p_chave: string;
          p_motivo: string;
          p_order_id: string;
        };
        Returns: Json;
      };
      solicitar_estorno_com_estado_visto: {
        Args: {
          p_amount: number;
          p_chave: string;
          p_motivo: string;
          p_order_id: string;
          p_quantidade_vista: number;
        };
        Returns: Json;
      };
      solicitar_estorno_repetindo: {
        Args: { p_motivo: string; p_refund_id: string };
        Returns: Json;
      };
      swap_banner_order: {
        Args: { banner_id_1: string; banner_id_2: string };
        Returns: undefined;
      };
      sync_cart_atomic: { Args: { p_cart_items: Json }; Returns: undefined };
      update_my_profile_secure: {
        Args: {
          p_avatar_url?: string;
          p_cover_url?: string;
          p_full_name?: string;
          p_whatsapp?: string;
        };
        Returns: undefined;
      };
      avancar_status_do_pedido: {
        Args: {
          p_order_id: string;
          p_status_esperado: string;
          p_new_status: string;
          p_notes?: string | null;
        };
        Returns: Json;
      };
      update_order_status_atomic: {
        Args: {
          p_new_status: string;
          p_notes?: string;
          p_order_id: string;
          p_silent?: boolean;
        };
        Returns: Json;
      };
      upsert_store_config: { Args: { config_json: Json }; Returns: Json };
      vaga_do_cupom_presa: { Args: { p_code: string }; Returns: Json };
      validate_coupon_secure: {
        Args: { p_code: string; p_subtotal: number };
        Returns: {
          discount_amount: number;
          discount_type: string;
          error_message: string;
          is_valid: boolean;
        }[];
      };
      validate_coupon_secure_v2: {
        Args: { p_code: string; p_subtotal: number };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
