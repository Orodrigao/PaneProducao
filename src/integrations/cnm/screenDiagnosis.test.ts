import type { Locator, Page } from 'playwright-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  classifyCnmHit,
  CNM_DIAGNOSIS_TIMEOUT_MS,
  diagnoseCnmClick,
  readCnmLayers,
  sanitizeCnmClickDiagnosis,
  summarizeCnmScreen,
  type CnmScreenFacts,
} from './screenDiagnosis'

const context = { route: '/relatorio/venda', panelSelector: '#sidebarFiltrosRelatorioVendasElement' }

// Tela do relatório com o botão visível e nada por cima.
function facts(change: Partial<CnmScreenFacts> = {}): CnmScreenFacts {
  return {
    route: true,
    panel: true,
    panelWidth: 0,
    target: 'visivel',
    centerInViewport: true,
    hitFound: true,
    hitSelf: true,
    hitLayers: [],
    layers: [],
    ...change,
  }
}

// O que o CNM monta quando abre a janela de dados de contato: a janela (que
// também é uma .modal) e o fundo escuro.
const contactWindow = facts({
  hitSelf: false,
  hitLayers: ['janela_dados_contato', 'janela_modal'],
  layers: ['janela_dados_contato', 'janela_modal', 'fundo_modal'],
})

describe('retrato da tela do CNM', () => {
  it('diz qual camada está no centro do botão, na ordem de quem cobre', () => {
    expect(classifyCnmHit(contactWindow)).toBe('janela_dados_contato')
    expect(classifyCnmHit(facts({ hitSelf: false, hitLayers: ['janela_modal'] }))).toBe('janela_modal')
    expect(classifyCnmHit(facts({ hitSelf: false, hitLayers: ['fundo_modal'] }))).toBe('fundo_modal')
    expect(classifyCnmHit(facts({ hitSelf: false, hitLayers: ['aviso_sweetalert'] }))).toBe('aviso_sweetalert')
    expect(classifyCnmHit(facts({ hitSelf: false, hitLayers: [] }))).toBe('outro')
    expect(classifyCnmHit(facts())).toBe('proprio_botao')
  })

  it('botão fora da tela, oculto, ausente ou sem nada no ponto', () => {
    expect(classifyCnmHit(facts({ centerInViewport: false }))).toBe('fora_da_tela')
    expect(classifyCnmHit(facts({ hitFound: false }))).toBe('nada')
    expect(classifyCnmHit(facts({ target: 'oculto' }))).toBe('nada')
    expect(classifyCnmHit(facts({ target: 'ausente' }))).toBe('nada')
  })

  it('resume só com vocabulário fixo, sem texto que a página mande', () => {
    expect(summarizeCnmScreen(contactWindow)).toEqual({
      telaRelatorio: true,
      botao: 'visivel',
      noCentro: 'janela_dados_contato',
      camadas: ['janela_dados_contato', 'janela_modal', 'fundo_modal'],
      painelLargura: 0,
    })
    const strange = summarizeCnmScreen({
      ...facts(),
      route: 'sim' as unknown as boolean,
      target: 'Nome do usuário',
      panelWidth: Number.NaN,
      layers: ['Senha incorreta', 'fundo_modal', '<b>aviso</b>'],
      hitSelf: false,
      hitLayers: ['Senha incorreta'],
    })
    expect(strange).toEqual({
      telaRelatorio: false,
      botao: 'ausente',
      noCentro: 'nada',
      camadas: ['fundo_modal'],
      painelLargura: 0,
    })
    expect(summarizeCnmScreen(facts({ panelWidth: 299.6 })).painelLargura).toBe(300)
    expect(summarizeCnmScreen(facts({ route: false })).telaRelatorio).toBe(false)
    expect(summarizeCnmScreen(facts({ panel: false })).telaRelatorio).toBe(false)
  })

  it('a saída confere o retrato de novo e descarta o que não é do vocabulário', () => {
    expect(sanitizeCnmClickDiagnosis({
      telaRelatorio: true,
      botao: 'visivel',
      noCentro: 'Seu telefone',
      camadas: ['janela_modal', 'Dados de contato'],
      painelLargura: 300,
      texto: 'Nome da empresa',
    })).toEqual({
      telaRelatorio: true,
      botao: 'visivel',
      noCentro: 'outro',
      camadas: ['janela_modal'],
      painelLargura: 300,
    })
    expect(sanitizeCnmClickDiagnosis(undefined)).toBeUndefined()
    expect(sanitizeCnmClickDiagnosis('janela_modal')).toBeUndefined()
  })
})

interface FakeProbePage {
  evaluateFails?: boolean
  evaluateHangs?: boolean
  elementMissing?: boolean
  answer?: CnmScreenFacts
}

function fakePage(options: FakeProbePage = {}) {
  const seen: unknown[] = []
  let disposed = 0
  const element = { dispose: async () => { disposed += 1 } }
  const probe = {
    elementHandle: async () => {
      if (options.elementMissing) throw new Error('locator.elementHandle: Timeout 1000ms exceeded')
      return element
    },
  } as unknown as Locator
  const page = {
    evaluate: async (_fn: unknown, arg: { element: unknown }) => {
      seen.push(arg.element)
      if (options.evaluateFails) throw new Error('Execution context was destroyed')
      if (options.evaluateHangs) return new Promise(() => undefined)
      return options.answer ?? contactWindow
    },
  } as unknown as Page
  return { page, probe, seen, disposed: () => disposed, element }
}

describe('retrato tirado na página', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('manda o botão à página e devolve o retrato resumido', async () => {
    const { page, probe, seen, disposed, element } = fakePage()
    expect(await diagnoseCnmClick(page, probe, context)).toMatchObject({
      noCentro: 'janela_dados_contato',
      botao: 'visivel',
    })
    expect(seen).toEqual([element])
    expect(disposed()).toBe(1)
  })

  it('botão que não existe vai como ausente, sem derrubar o retrato', async () => {
    const { page, probe, seen } = fakePage({ elementMissing: true, answer: facts({ target: 'ausente' }) })
    expect(await diagnoseCnmClick(page, probe, context)).toMatchObject({ botao: 'ausente', noCentro: 'nada' })
    expect(seen).toEqual([null])
  })

  it('leitura que falha ou trava não segura a parada do robô', async () => {
    const failing = fakePage({ evaluateFails: true })
    expect(await diagnoseCnmClick(failing.page, failing.probe, context)).toBeUndefined()
    expect(await readCnmLayers(failing.page, context)).toBeUndefined()

    vi.useFakeTimers()
    const hanging = fakePage({ evaluateHangs: true })
    const pending = diagnoseCnmClick(hanging.page, hanging.probe, context)
    await vi.advanceTimersByTimeAsync(CNM_DIAGNOSIS_TIMEOUT_MS)
    expect(await pending).toBeUndefined()
  })

  it('olha primeiro o mesmo alvo do clique; o localizador amplo só entra se ele não existir', async () => {
    const { page, seen } = fakePage()
    const clicked = { elementHandle: async () => ({ id: 'visível', dispose: async () => undefined }) } as unknown as Locator
    const hiddenCopy = { id: 'cópia oculta', dispose: async () => undefined }
    const wider = { elementHandle: async () => hiddenCopy } as unknown as Locator
    await diagnoseCnmClick(page, [clicked, wider], context)
    expect(seen).toEqual([expect.objectContaining({ id: 'visível' })])

    const missing = {
      elementHandle: async () => { throw new Error('locator.elementHandle: Timeout 1000ms exceeded') },
    } as unknown as Locator
    await diagnoseCnmClick(page, [missing, wider], context)
    expect(seen[1]).toBe(hiddenCopy)
  })

  it('o censo das camadas não precisa de botão', async () => {
    const { page, seen } = fakePage()
    expect(await readCnmLayers(page, context)).toEqual(['janela_dados_contato', 'janela_modal', 'fundo_modal'])
    expect(seen).toEqual([null])
  })
})
