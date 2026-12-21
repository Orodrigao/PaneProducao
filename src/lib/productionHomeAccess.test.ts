import { describe, expect, it } from 'vitest'
import { productionHomeFallbackRoute, resolveProductionHomeUserKey } from './productionHomeAccess'

describe('resolveProductionHomeUserKey', () => {
  it('mantem expedicao de JC no contexto de Gustavo', () => {
    expect(resolveProductionHomeUserKey({ role: 'expedicao', store: 'jc' })).toBe('gustavo')
  })

  it('preserva o contexto de EX para expedicao fora de JC', () => {
    expect(resolveProductionHomeUserKey({ role: 'expedicao', store: 'ex' })).toBe('marselle')
  })

  it('da a Vendas JA o pedido da propria loja, nunca o da EX', () => {
    expect(resolveProductionHomeUserKey({ role: 'vendas', store: 'ja' })).toBe('lojaJa')
    expect(resolveProductionHomeUserKey({ role: 'vendas', store: 'ex' })).toBe('marselle')
  })

  it('preserva as projecoes existentes dos demais perfis', () => {
    expect(resolveProductionHomeUserKey({ role: 'admin', store: null })).toBe('rodrigo')
    expect(resolveProductionHomeUserKey({ role: 'financeiro', store: null })).toBe('elis')
    expect(resolveProductionHomeUserKey({ role: 'producao', store: 'jc' })).toBe('geolar')
  })
})

describe('productionHomeFallbackRoute', () => {
  it('nunca devolve a propria tela de Producao', () => {
    expect(productionHomeFallbackRoute(['/', '/romaneio'])).toBe('/romaneio')
    expect(productionHomeFallbackRoute(['/romaneio', '/'])).toBe('/romaneio')
  })

  it('avisa quando nao ha outra tela para ir', () => {
    expect(productionHomeFallbackRoute(['/'])).toBeNull()
    expect(productionHomeFallbackRoute([])).toBeNull()
  })
})
