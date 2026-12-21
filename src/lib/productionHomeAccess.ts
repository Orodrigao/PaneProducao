import type { AppUser } from './auth'

export type ProductionHomeUserKey = 'rodrigo' | 'gustavo' | 'marselle' | 'elis' | 'geolar' | 'lojaJa'

export function resolveProductionHomeUserKey(
  user: Pick<AppUser, 'role' | 'store'>,
): ProductionHomeUserKey | null {
  if (user.role === 'admin') return 'rodrigo'
  if (user.role === 'expedicao' && user.store === 'jc') return 'gustavo'
  if (user.role === 'expedicao') return 'marselle'
  // Vendas da JA faz o pedido da própria loja; nunca cai no formulário da EX.
  if (user.role === 'vendas' && user.store === 'ja') return 'lojaJa'
  if (user.role === 'vendas') return 'marselle'
  if (user.role === 'financeiro') return 'elis'
  if (user.role === 'producao') return 'geolar'
  return null
}

// Para onde vai quem não tem perfil na tela de Produção. Nunca devolve '/':
// mandar a pessoa de volta para a própria tela a deixava em "Carregando..."
// para sempre.
export function productionHomeFallbackRoute(allowedRoutes: readonly string[]): string | null {
  return allowedRoutes.find(route => route !== '/' && route !== '*') ?? null
}
