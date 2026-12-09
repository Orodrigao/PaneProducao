// Erros do robô do CNM. Fica num arquivo sem dependências para o coletor, o
// login e a tela de vendas usarem sem um importar o outro em círculo.

export type CnmCollectorErrorCode =
  | 'argumento_invalido'
  | 'sessao_expirada'
  | 'relatorio_indisponivel'
  | 'filtro_divergente'
  | 'download_falhou'
  | 'arquivo_divergente'
  | 'credenciais_ausentes'
  | 'login_indisponivel'
  | 'login_recusado'
  | 'usuario_em_uso'
  | 'usar_aqui_falhou'
  | 'limite_usuarios'
  | 'clique_recusado'

// Subpasso exato em que o robô parou. Vocabulário fixo: vai para a saída
// pública da prova e nunca carrega dado da conta ou de venda.
export type CnmStep =
  | 'abrir_login'
  | 'enviar_login'
  | 'resposta_login'
  | 'usar_aqui'
  | 'confirmar_entrada'
  | 'tela_relatorio'
  | 'recarregar_relatorio'
  | 'periodo'
  | 'abrir_filtros'
  | 'exibir_por'
  | 'local'
  | 'aplicar'
  | 'filtro_enviado'
  | 'resposta_relatorio'
  | 'botao_xls'
  | 'gerar_xls'

// Sinais do caminho que o robô tomou sem falhar, também de vocabulário fixo:
// - login_recarregou: a página recarregou enquanto o robô lia o resultado do
//   login, e ele continuou lendo depois da recarga;
// - aplicar_por_script: o botão "Aplicar filtros" continuou travado pelo CNM
//   e o robô o acionou pelo próprio elemento.
export type CnmSignal = 'login_recarregou' | 'aplicar_por_script'

// Camadas do CNM que ficam por cima da tela e podem receber o clique no lugar
// do botão. Vocabulário fixo: a saída pública diz só o tipo da camada, nunca
// o texto dela.
export type CnmLayer =
  | 'janela_dados_contato'
  | 'aviso_sweetalert'
  | 'janela_modal'
  | 'fundo_modal'

// O que estava no centro do botão quando o clique falhou.
export type CnmHitTarget = 'proprio_botao' | CnmLayer | 'fora_da_tela' | 'nada' | 'outro'

// Retrato da tela quando um clique da montagem do relatório falha: se a tela
// era mesmo a do relatório, se o botão existia e estava visível, o que estava
// no centro dele, as camadas abertas e a largura do painel "Filtros" (0 a 300).
export interface CnmClickDiagnosis {
  telaRelatorio: boolean
  botao: 'ausente' | 'oculto' | 'visivel'
  noCentro: CnmHitTarget
  camadas: CnmLayer[]
  painelLargura: number
}

export class CnmCollectorError extends Error {
  constructor(
    public readonly code: CnmCollectorErrorCode,
    message: string,
    public readonly evidencePath?: string,
    public readonly step?: CnmStep,
    // Retrato da tela quando a parada foi num clique do relatório.
    public readonly clique?: CnmClickDiagnosis,
  ) {
    super(message)
    this.name = 'CnmCollectorError'
  }
}
