import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import { CnmCollectorError } from './errors'
import {
  applyCnmSalesFilters,
  checkCnmReportRequest,
  CNM_APPLY_UNLOCK_ATTEMPTS,
  CNM_CLICK_UNREAD_MESSAGE,
  CNM_ENDPOINTS,
} from './salesReportFilters'

const saleDate = '2026-07-10'
const input = { saleDate, cnmDate: '10/07/2026', location: 'Pane Salute', timeoutMs: 5_000 }
const allLocations = ['Pane Salute JA', 'Pane Salute', 'Exposicao']

describe('pedido do relatório de vendas', () => {
  const ok = {
    tipoAgrupamento: 'P',
    stDataInicio: saleDate,
    stDataFim: saleDate,
    listaLocais: [{ id: 61286, descricao: 'Pane Salute' }],
  }
  const expected = { saleDate, location: 'Pane Salute' }

  it('aceita só produto, o dia pedido e só Pane Salute', () => {
    expect(checkCnmReportRequest(ok, expected)).toBeNull()
  })

  it('recusa todos os locais, duas lojas, nome parecido, outro dia e outro formato', () => {
    expect(checkCnmReportRequest({ ...ok, listaLocais: [] }, expected)).toBe('local')
    expect(checkCnmReportRequest({ ...ok, listaLocais: undefined }, expected)).toBe('local')
    expect(checkCnmReportRequest({
      ...ok,
      listaLocais: [{ descricao: 'Pane Salute' }, { descricao: 'Exposicao' }],
    }, expected)).toBe('local')
    expect(checkCnmReportRequest({ ...ok, listaLocais: [{ descricao: 'Pane Salute JA' }] }, expected))
      .toBe('local')
    expect(checkCnmReportRequest({ ...ok, stDataFim: '2026-07-11' }, expected)).toBe('periodo')
    expect(checkCnmReportRequest({ ...ok, tipoAgrupamento: 'V' }, expected)).toBe('agrupamento')
    expect(checkCnmReportRequest(null, expected)).toBe('formato')
  })
})

interface FakeFilterOptions {
  // Quantas leituras do botão "Aplicar filtros" dão travado (a-disabled).
  applyLockedChecks?: number
  // Locais que a lista do CNM oferece.
  locations?: string[]
  // Locais já marcados quando a tela abre.
  preselectedLocations?: string[]
  // O campo de data recusa o texto digitado.
  periodRejected?: boolean
  // A escolha de "Produto" não fica marcada.
  groupingSticks?: boolean
  // Substitui o corpo do pedido que o CNM manda ao servidor.
  requestBody?: unknown
  // O servidor devolve erro ao relatório.
  responseFails?: boolean
  // O botão do XLS não liga.
  exportStaysOff?: boolean
  // O clique pelo elemento falha no navegador.
  scriptClickFails?: boolean
  // O CNM não manda o pedido do relatório depois do clique.
  requestNeverSent?: boolean
  // Camada do CNM por cima do botão "Filtros" (recebe o clique no lugar dele),
  // a partir da abertura de número coverAfterOpens (0 = desde o começo).
  filtersCover?: string
  coverAfterOpens?: number
  // O clique em "Filtros" é aceito, mas o painel não abre.
  panelNeverOpens?: boolean
  // O botão "Filtros" não existe na tela.
  filtersButtonMissing?: boolean
  // Camada por cima da lista "Exibir por".
  groupingCover?: string
  // A página não deixa ler a tela (contexto destruído, por exemplo).
  screenUnreadable?: boolean
}

// Erro que o Playwright dá quando outra coisa recebe o clique; cita a tela.
const interceptError = () => new Error(
  'locator.click: Timeout 5000ms exceeded.\n<div class="modal fade in">Telefone (51) 9</div> intercepts pointer events',
)

type Filter = { hasText?: RegExp, hasNotText?: RegExp }

// Página falsa com as regras da tela "Relatório de vendas" do CNM: painel
// lateral de filtros, listas do Chosen e o botão "Aplicar filtros" que pode
// ficar travado. Registra o que o robô fez, na ordem.
function fakeFilterPage(options: FakeFilterOptions = {}) {
  const calls: string[] = []
  const offered = options.locations ?? allLocations
  let grouping = ['Venda']
  const marked = [...(options.preselectedLocations ?? [])]
  let lockedLeft = options.applyLockedChecks ?? 0
  let panelOpen = false
  let applied = false
  let opens = 0
  const filtersCovered = () => Boolean(options.filtersCover) && opens >= (options.coverAfterOpens ?? 0)
  // Camada no centro do alvo, pelo seletor do alvo.
  const coverOf = (selector: string): string | undefined => {
    if (selector.includes('button[title="Filtros"]')) return filtersCovered() ? options.filtersCover : undefined
    if (selector.includes('#cbTipoAgrupamento_chosen a.chosen-single')) return options.groupingCover
    return undefined
  }

  const matches = (label: string, filter?: Filter) =>
    (!filter?.hasText || filter.hasText.test(label))
    && (!filter?.hasNotText || !filter.hasNotText.test(label))

  const locator = (selector: string, filter?: Filter) => {
    const handle = {
      first: () => handle,
      locator: (sub: string) => locator(`${selector} ${sub}`, filter),
      filter: (next: Filter) => locator(selector, next),
      fill: async (value: string) => { calls.push(`preencher ${selector} ${value}`) },
      elementHandle: async () => {
        if (options.filtersButtonMissing && selector.includes('button[title="Filtros"]')) {
          throw new Error('locator.elementHandle: Timeout 1000ms exceeded')
        }
        return { selector, dispose: async () => undefined }
      },
      count: async () => {
        if (selector.endsWith('li.search-choice')) {
          return marked.filter((label) => matches(label, filter)).length
        }
        throw new Error(`contagem inesperada: ${selector}`)
      },
      evaluate: async (_fn: unknown, arg: unknown) => {
        if (arg === 'a-disabled') {
          const locked = lockedLeft > 0
          lockedLeft -= 1
          calls.push(locked ? 'Aplicar travado' : 'Aplicar livre')
          return locked
        }
        if (options.scriptClickFails) throw new Error('locator.evaluate: Element is not attached to the DOM')
        calls.push('clicar Aplicar pelo elemento')
        applied = true
        return undefined
      },
      click: async () => {
        if (selector.includes('.closebtn')) {
          panelOpen = false
          calls.push('fechar Filtros')
        } else if (selector.includes('button[title="Filtros"]')) {
          if (options.filtersButtonMissing) throw new Error('locator.click: Timeout 5000ms exceeded')
          if (coverOf(selector)) throw interceptError()
          opens += 1
          panelOpen = !options.panelNeverOpens
          calls.push('abrir Filtros')
        } else if (selector.includes('#cbTipoAgrupamento_chosen a.chosen-single')) {
          if (coverOf(selector)) throw interceptError()
          calls.push('abrir Exibir por')
        } else if (selector.includes('#cbTipoAgrupamento_chosen .chosen-results')) {
          const label = ['Venda', 'Produto', 'Cliente'].find((option) => matches(option, filter))
          if (!label) throw new Error('opção ausente')
          if (!options.groupingSticks) grouping = [label]
          calls.push(`escolher ${label}`)
        } else if (selector.includes('_chosen .chosen-choices')) {
          calls.push('abrir Locais')
        } else if (selector.includes('_chosen .chosen-results')) {
          const label = offered.find((option) => matches(option, filter))
          if (!label) throw new Error('local ausente')
          marked.push(label)
          calls.push(`marcar ${label}`)
        } else if (selector.includes('a.search-choice-close')) {
          const index = marked.findIndex((label) => matches(label, filter))
          calls.push(`tirar ${marked[index]}`)
          marked.splice(index, 1)
        } else if (selector.includes('#sidebarFiltrosRelatorioVendasElement button')) {
          if (!panelOpen) throw new Error('painel fechado')
          calls.push('clicar Aplicar')
          applied = true
        } else {
          throw new Error(`clique inesperado: ${selector}`)
        }
      },
    }
    return handle
  }

  const body = () => options.requestBody ?? {
    tipoAgrupamento: grouping[0] === 'Produto' ? 'P' : 'V',
    stDataInicio: saleDate,
    stDataFim: saleDate,
    listaLocais: marked.map((descricao) => ({ descricao })),
  }

  const page = {
    locator,
    evaluate: async (_fn: unknown, arg: unknown) => {
      if (arg && typeof arg === 'object' && 'layers' in arg) {
        // Retrato da tela: o que está no centro do alvo do clique.
        const element = (arg as unknown as { element: { selector: string } | null }).element
        const cover = element ? coverOf(element.selector) : undefined
        calls.push(`retrato da tela ${element?.selector ?? 'sem alvo'}`)
        if (options.screenUnreadable) throw new Error('page.evaluate: Execution context was destroyed')
        return {
          route: true,
          panel: true,
          panelWidth: panelOpen ? 300 : 0,
          target: element ? 'visivel' : 'ausente',
          centerInViewport: true,
          hitFound: true,
          hitSelf: !cover,
          // O fundo escuro fica fora da janela; as janelas ficam dentro de .modal.
          hitLayers: !cover ? [] : cover === 'fundo_modal' ? [cover] : [cover, 'janela_modal'],
          layers: cover ? [...new Set([cover, 'janela_modal', 'fundo_modal'])] : [],
        }
      }
      if (arg === '#cbTipoAgrupamento') return grouping
      if (arg === '#cbLocaisFiltroRelatorioFluxoVendas') return [...marked]
      calls.push('conferir período')
      return !options.periodRejected
    },
    waitForFunction: async (_fn: unknown, arg: Record<string, unknown>) => {
      if ('wantOpen' in arg) {
        if (panelOpen !== arg.wantOpen) throw new Error('tempo esgotado')
        return {}
      }
      if ('label' in arg) {
        if (!offered.includes(String(arg.label))) throw new Error('tempo esgotado')
        return {}
      }
      calls.push('esperar botão do XLS')
      if (options.exportStaysOff) throw new Error('tempo esgotado')
      return {}
    },
    waitForRequest: async (predicate: (candidate: unknown) => boolean) => {
      expect(predicate({
        url: () => `https://cnm.invalid/controleNaMaoService/${CNM_ENDPOINTS.salesReport}`,
        method: () => 'POST',
      })).toBe(true)
      // Como o Playwright: o pedido só sai se o botão foi acionado.
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (!applied || options.requestNeverSent) throw new Error('tempo esgotado')
      calls.push('pedido do relatório')
      return {
        postDataJSON: () => body(),
        response: async () => ({ ok: () => !options.responseFails }),
      }
    },
    waitForTimeout: async () => { calls.push('pausa') },
  }
  return { page: page as unknown as Page, calls, marked }
}

async function failureOf(options: FakeFilterOptions): Promise<CnmCollectorError> {
  const { page } = fakeFilterPage(options)
  try {
    await applyCnmSalesFilters(page, input)
  } catch (error) {
    if (error instanceof CnmCollectorError) return error
    throw error
  }
  throw new Error('o robô não parou')
}

describe('filtros do relatório pela tela', () => {
  it('segue a ordem da pessoa: período, Filtros, Produto, Pane Salute e Aplicar', async () => {
    const { page, calls, marked } = fakeFilterPage()
    const result = await applyCnmSalesFilters(page, input)
    expect(result).toEqual({ aplicarPorScript: false })
    expect(marked).toEqual(['Pane Salute'])
    const order = ['conferir período', 'abrir Filtros', 'escolher Produto', 'marcar Pane Salute',
      'clicar Aplicar', 'pedido do relatório', 'esperar botão do XLS']
    expect(calls.filter((call) => order.includes(call))).toEqual(order)
    expect(calls.filter((call) => call.startsWith('preencher'))).toEqual([
      'preencher input[ng-model="vm.dataInicio"] 10/07/2026',
      'preencher input[ng-model="vm.dataFim"] 10/07/2026',
    ])
  })

  it('tira outro local já marcado antes de deixar só Pane Salute', async () => {
    const { page, calls, marked } = fakeFilterPage({ preselectedLocations: ['Exposicao'] })
    await applyCnmSalesFilters(page, input)
    expect(marked).toEqual(['Pane Salute'])
    expect(calls.indexOf('tirar Exposicao')).toBeLessThan(calls.indexOf('marcar Pane Salute'))
  })

  it('com Aplicar travado, fecha e reabre Filtros até o botão destravar', async () => {
    const { page, calls } = fakeFilterPage({ applyLockedChecks: 2 })
    const result = await applyCnmSalesFilters(page, input)
    expect(result).toEqual({ aplicarPorScript: false })
    expect(calls.filter((call) => call === 'fechar Filtros')).toHaveLength(2)
    expect(calls).toContain('clicar Aplicar')
    expect(calls).not.toContain('clicar Aplicar pelo elemento')
  })

  it('com Aplicar sempre travado, aciona o botão pelo elemento e avisa', async () => {
    const { page, calls } = fakeFilterPage({ applyLockedChecks: Number.POSITIVE_INFINITY })
    const signals: string[] = []
    const result = await applyCnmSalesFilters(page, input, { onSignal: (signal) => signals.push(signal) })
    expect(result).toEqual({ aplicarPorScript: true })
    expect(signals).toEqual(['aplicar_por_script'])
    expect(calls.filter((call) => call === 'fechar Filtros')).toHaveLength(CNM_APPLY_UNLOCK_ATTEMPTS)
    expect(calls).toContain('clicar Aplicar pelo elemento')
    expect(calls).not.toContain('clicar Aplicar')
  })

  it('o aviso do clique pelo elemento fica registrado mesmo se o passo seguinte falhar', async () => {
    const { page } = fakeFilterPage({ applyLockedChecks: Number.POSITIVE_INFINITY, responseFails: true })
    const signals: string[] = []
    await expect(applyCnmSalesFilters(page, input, { onSignal: (signal) => signals.push(signal) }))
      .rejects.toMatchObject({ code: 'relatorio_indisponivel', step: 'resposta_relatorio' })
    expect(signals).toEqual(['aplicar_por_script'])
  })

  it('clique pelo elemento que falha não avisa e para no passo aplicar', async () => {
    const { page } = fakeFilterPage({ applyLockedChecks: Number.POSITIVE_INFINITY, scriptClickFails: true })
    const signals: string[] = []
    await expect(applyCnmSalesFilters(page, input, { onSignal: (signal) => signals.push(signal) }))
      .rejects.toMatchObject({ code: 'relatorio_indisponivel', step: 'aplicar' })
    expect(signals).toEqual([])
  })

  it('clique pelo elemento feito, mas sem pedido do CNM: avisa o clique e para em aplicar', async () => {
    const { page } = fakeFilterPage({ applyLockedChecks: Number.POSITIVE_INFINITY, requestNeverSent: true })
    const signals: string[] = []
    await expect(applyCnmSalesFilters(page, input, { onSignal: (signal) => signals.push(signal) }))
      .rejects.toMatchObject({ code: 'relatorio_indisponivel', step: 'aplicar' })
    expect(signals).toEqual(['aplicar_por_script'])
  })

  it('informa o subpasso em andamento, na ordem da tela', async () => {
    const { page } = fakeFilterPage()
    const steps: string[] = []
    await applyCnmSalesFilters(page, input, { onStep: (step) => steps.push(step) })
    expect(steps).toEqual([
      'periodo', 'abrir_filtros', 'exibir_por', 'local',
      'aplicar', 'filtro_enviado', 'resposta_relatorio', 'botao_xls',
    ])
  })

  it('com Aplicar livre, não avisa nada', async () => {
    const { page } = fakeFilterPage()
    const signals: string[] = []
    await applyCnmSalesFilters(page, input, { onSignal: (signal) => signals.push(signal) })
    expect(signals).toEqual([])
  })

  it('para no subpasso que falhou, com o código dele e texto fixo', async () => {
    const cases: Array<[FakeFilterOptions, string]> = [
      [{ periodRejected: true }, 'periodo'],
      [{ groupingSticks: true }, 'exibir_por'],
      [{ locations: ['Pane Salute JA', 'Exposicao'] }, 'local'],
      [{ responseFails: true }, 'resposta_relatorio'],
      [{ exportStaysOff: true }, 'botao_xls'],
    ]
    for (const [options, step] of cases) {
      const failure = await failureOf(options)
      expect(failure.code).toBe('relatorio_indisponivel')
      expect(failure.step).toBe(step)
      // O aviso do subpasso vem antes da operação: o último aviso é o da parada.
      const steps: string[] = []
      await applyCnmSalesFilters(fakeFilterPage(options).page, input, { onStep: (name) => steps.push(name) })
        .catch(() => undefined)
      expect(steps.at(-1)).toBe(step)
      expect(failure.message).not.toMatch(/tempo esgotado|ausente|inesperad/)
    }
  })

  it('camada por cima do botão Filtros: para em abrir_filtros com clique recusado e o retrato da tela', async () => {
    const failure = await failureOf({ filtersCover: 'janela_dados_contato' })
    expect(failure).toMatchObject({
      code: 'clique_recusado',
      step: 'abrir_filtros',
      message: 'O CNM não deixou o robô clicar no botão Filtros.',
      clique: {
        telaRelatorio: true,
        botao: 'visivel',
        noCentro: 'janela_dados_contato',
        camadas: ['janela_dados_contato', 'janela_modal', 'fundo_modal'],
        painelLargura: 0,
      },
    })
    // O texto do Playwright cita a tela do CNM: não vai para a mensagem.
    expect(failure.message).not.toMatch(/intercepts|Telefone|Timeout/)
  })

  it('clique em Filtros aceito e painel que não abre: outra parada, com o retrato', async () => {
    const failure = await failureOf({ panelNeverOpens: true })
    expect(failure).toMatchObject({
      code: 'relatorio_indisponivel',
      step: 'abrir_filtros',
      message: 'O robô clicou em Filtros, mas o painel do CNM não abriu.',
      clique: { botao: 'visivel', noCentro: 'proprio_botao', painelLargura: 0, camadas: [] },
    })
  })

  it('botão Filtros ausente: para em abrir_filtros dizendo que ele não apareceu', async () => {
    const failure = await failureOf({ filtersButtonMissing: true })
    expect(failure).toMatchObject({
      code: 'relatorio_indisponivel',
      step: 'abrir_filtros',
      message: 'O botão Filtros não apareceu na tela do relatório do CNM.',
      clique: { botao: 'ausente', noCentro: 'nada' },
    })
  })

  it('camada que aparece ao reabrir Filtros no Aplicar para em aplicar, não em abrir_filtros', async () => {
    const failure = await failureOf({ applyLockedChecks: 1, filtersCover: 'fundo_modal', coverAfterOpens: 1 })
    expect(failure).toMatchObject({
      code: 'clique_recusado',
      step: 'aplicar',
      clique: { noCentro: 'fundo_modal' },
    })
  })

  it('camada por cima da lista Exibir por: para em exibir_por com o retrato', async () => {
    const failure = await failureOf({ groupingCover: 'aviso_sweetalert' })
    expect(failure).toMatchObject({
      code: 'clique_recusado',
      step: 'exibir_por',
      clique: { noCentro: 'aviso_sweetalert' },
    })
  })

  it('sem nada por cima, nenhum retrato é tirado', async () => {
    const { page, calls } = fakeFilterPage()
    await applyCnmSalesFilters(page, input)
    expect(calls.filter((call) => call.startsWith('retrato da tela'))).toEqual([])
  })

  it('retrato do botão Filtros olha o mesmo botão visível que recebeu o clique', async () => {
    const { page, calls } = fakeFilterPage({ filtersCover: 'janela_dados_contato' })
    await applyCnmSalesFilters(page, input).catch(() => undefined)
    expect(calls.filter((call) => call.startsWith('retrato da tela'))).toEqual([
      'retrato da tela button[title="Filtros"]:visible',
    ])
  })

  it('clique que falha sem retrato da tela não afirma causa', async () => {
    const failure = await failureOf({ filtersCover: 'janela_dados_contato', screenUnreadable: true })
    expect(failure).toMatchObject({
      code: 'relatorio_indisponivel',
      step: 'abrir_filtros',
      message: CNM_CLICK_UNREAD_MESSAGE,
    })
    expect(failure.clique).toBeUndefined()
  })

  it('pedido com filtro diferente do escolhido para antes do XLS', async () => {
    const cases: Array<[unknown, RegExp]> = [
      [{ tipoAgrupamento: 'P', stDataInicio: saleDate, stDataFim: saleDate, listaLocais: [] }, /só Pane Salute/],
      [{ tipoAgrupamento: 'V', stDataInicio: saleDate, stDataFim: saleDate, listaLocais: [{ descricao: 'Pane Salute' }] }, /Produto/],
    ]
    for (const [requestBody, text] of cases) {
      const failure = await failureOf({ requestBody })
      expect(failure.code).toBe('filtro_divergente')
      expect(failure.step).toBe('filtro_enviado')
      expect(failure.message).toMatch(text)
    }
  })
})
