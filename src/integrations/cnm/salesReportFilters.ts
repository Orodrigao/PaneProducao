import type { Locator, Page, Request } from 'playwright-core'
import { CnmCollectorError, type CnmSignal, type CnmStep } from './errors'
import { diagnoseCnmClick, settleWithin, type CnmScreenContext } from './screenDiagnosis'

// Tela "Relatório de vendas" do CNM (modelo público
// app/relatorioVendas/view/listaRelatorioVendas.html). Os filtros ficam num
// painel lateral aberto pelo botão "Filtros"; "Exibir por" e "Locais" são
// listas do plugin Chosen, que esconde a lista original da página. O robô usa
// a tela como uma pessoa: abre o painel e escolhe nas listas visíveis.
export const CNM_SELECTORS = {
  startDate: 'input[ng-model="vm.dataInicio"]',
  endDate: 'input[ng-model="vm.dataFim"]',
  openFilters: 'button[title="Filtros"]',
  filtersPanel: '#sidebarFiltrosRelatorioVendasElement',
  closeFilters: '#sidebarFiltrosRelatorioVendasElement .closebtn',
  grouping: '#cbTipoAgrupamento',
  groupingChosen: '#cbTipoAgrupamento_chosen',
  locations: '#cbLocaisFiltroRelatorioFluxoVendas',
  locationsChosen: '#cbLocaisFiltroRelatorioFluxoVendas_chosen',
  export: '#btnExport',
} as const

// Endereço da tela, depois do "#!" (CNM_SALES_REPORT_URL no coletor).
export const CNM_SALES_REPORT_ROUTE = '/relatorio/venda'

// Onde o retrato da tela confere que está no relatório de vendas.
const REPORT_SCREEN: CnmScreenContext = {
  route: CNM_SALES_REPORT_ROUTE,
  panelSelector: CNM_SELECTORS.filtersPanel,
}

export const CNM_ENDPOINTS = {
  salesReport: 'RelatorioVenda/listarRelatorio',
  salesExport: 'RelatorioVenda/gerarExcel',
} as const

// "Exibir por: Produto" na tela; no pedido ao servidor vira tipoAgrupamento "P".
export const CNM_GROUPING_LABEL = 'Produto'
export const CNM_GROUPING_VALUE = 'P'

// O CNM marca "Aplicar filtros" com a classe a-disabled (pointer-events: none)
// enquanto um relatório carrega. Ao abrir, a tela já carrega o relatório do
// dia de todas as lojas; quando ele termina, o CNM tira a marca num
// setTimeout fora do Angular, e a tela só redesenha no próximo clique de quem
// usa. Se essa primeira carga dá erro, a marca nunca sai. Era aí que o robô
// antigo travava. O robô fecha e reabre o painel "Filtros" (só faz o Angular
// redesenhar, não muda filtro) e, se a marca não sai, aciona o botão pelo
// próprio elemento e registra isso na saída.
export const CNM_APPLY_LOCKED_CLASS = 'a-disabled'
export const CNM_APPLY_UNLOCK_ATTEMPTS = 5
export const CNM_APPLY_UNLOCK_PAUSE_MS = 1_500

export type CnmReportRequestProblem = 'formato' | 'agrupamento' | 'periodo' | 'local'

export interface CnmReportExpectation {
  saleDate: string
  location: string
}

// O pedido que o CNM manda ao servidor é a prova do filtro: só serve o
// relatório por produto, do dia pedido, só do local pedido. Nunca todas as
// lojas: lista de locais vazia no CNM quer dizer "todos os locais".
export function checkCnmReportRequest(
  body: unknown,
  expected: CnmReportExpectation,
): CnmReportRequestProblem | null {
  if (!body || typeof body !== 'object') return 'formato'
  const filter = body as {
    tipoAgrupamento?: unknown
    stDataInicio?: unknown
    stDataFim?: unknown
    listaLocais?: unknown
  }
  if (filter.tipoAgrupamento !== CNM_GROUPING_VALUE) return 'agrupamento'
  if (filter.stDataInicio !== expected.saleDate || filter.stDataFim !== expected.saleDate) {
    return 'periodo'
  }
  const locations = Array.isArray(filter.listaLocais) ? filter.listaLocais : []
  const names = locations.map((location) => (
    location && typeof location === 'object'
      ? String((location as { descricao?: unknown }).descricao ?? '').trim()
      : ''
  ))
  if (names.length !== 1 || names[0] !== expected.location) return 'local'
  return null
}

const REQUEST_PROBLEM_TEXT: Record<CnmReportRequestProblem, string> = {
  formato: 'o pedido não pôde ser lido',
  agrupamento: 'o relatório não estava em Exibir por Produto',
  periodo: 'o período não era o dia pedido',
  local: 'o local não era só Pane Salute',
}

export function filterMismatchError(
  problem: CnmReportRequestProblem,
  step: CnmStep,
): CnmCollectorError {
  return new CnmCollectorError(
    'filtro_divergente',
    `O robô parou antes de usar o relatório: ${REQUEST_PROBLEM_TEXT[problem]}.`,
    undefined,
    step,
  )
}

export function readRequestBody(request: Request): unknown {
  try {
    return request.postDataJSON()
  } catch {
    return null
  }
}

function stepError(step: CnmStep, message: string): CnmCollectorError {
  return new CnmCollectorError('relatorio_indisponivel', message, undefined, step)
}

// Erro do robô passa como está; erro do navegador vira o texto fixo do passo,
// porque a mensagem do Playwright pode citar o que foi digitado.
async function runStep<T>(step: CnmStep, message: string, action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    if (error instanceof CnmCollectorError) throw error
    throw stepError(step, message)
  }
}

function exactText(label: string): RegExp {
  return new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`)
}

async function selectedLabels(page: Page, selectSelector: string): Promise<string[]> {
  return page.evaluate((selector) => {
    const select = document.querySelector<HTMLSelectElement>(selector)
    if (!select) return []
    return Array.from(select.selectedOptions).map((option) => option.textContent?.trim() ?? '')
  }, selectSelector)
}

async function fillPeriod(page: Page, cnmDate: string, timeoutMs: number): Promise<void> {
  for (const selector of [CNM_SELECTORS.startDate, CNM_SELECTORS.endDate]) {
    await page.locator(selector).first().fill(cnmDate, { timeout: timeoutMs })
  }
  // O campo de data do CNM (uib-datepicker-popup) marca ng-invalid quando não
  // entende o texto.
  const accepted = await page.evaluate(
    ({ selectors, value }) => selectors.every((selector) => {
      const input = document.querySelector<HTMLInputElement>(selector)
      return Boolean(input && input.value === value && !input.classList.contains('ng-invalid'))
    }),
    { selectors: [CNM_SELECTORS.startDate, CNM_SELECTORS.endDate], value: cnmDate },
  )
  if (!accepted) throw stepError('periodo', 'O CNM não aceitou o período do dia pedido.')
}

async function waitPanelWidth(page: Page, open: boolean, timeoutMs: number): Promise<void> {
  // O painel abre e fecha com transição de largura (0 a 300 px).
  await page.waitForFunction(
    ({ selector, wantOpen }) => {
      const width = document.querySelector(selector)?.getBoundingClientRect().width ?? 0
      return wantOpen ? width >= 299 : width <= 1
    },
    { selector: CNM_SELECTORS.filtersPanel, wantOpen: open },
    { timeout: timeoutMs },
  )
}

// Clique que falhou sem retrato da tela (leitura recusada ou acima do teto):
// o robô não afirma causa que não viu.
export const CNM_CLICK_UNREAD_MESSAGE =
  'O clique na tela do relatório do CNM falhou e o robô não conseguiu ler a tela para dizer por quê.'

// Clique da montagem do relatório. Se falha, o robô tira o retrato da tela
// (o que está no centro do alvo, camadas abertas, painel) e para no subpasso.
// Alvo visível que não recebeu o clique é "clique recusado": algo por cima ou
// o CNM sem responder. Alvo que nem apareceu fica com o texto do subpasso.
// O retrato olha primeiro o mesmo alvo do clique; `wider` (opcional) só entra
// se ele não existir, para separar botão oculto de botão ausente.
async function clickOnReport(
  page: Page,
  target: Locator,
  step: CnmStep,
  texts: { refused: string, missing: string },
  timeoutMs: number,
  wider?: Locator,
): Promise<void> {
  try {
    await target.click({ timeout: timeoutMs })
  } catch {
    const clique = await diagnoseCnmClick(page, wider ? [target, wider] : [target], REPORT_SCREEN)
    if (!clique) {
      throw new CnmCollectorError('relatorio_indisponivel', CNM_CLICK_UNREAD_MESSAGE, undefined, step)
    }
    if (clique.botao === 'visivel') {
      throw new CnmCollectorError('clique_recusado', texts.refused, undefined, step, clique)
    }
    throw new CnmCollectorError('relatorio_indisponivel', texts.missing, undefined, step, clique)
  }
}

// Separa as duas paradas do botão "Filtros": o CNM não deixou clicar, ou o
// clique foi aceito e o painel não abriu.
async function openFiltersPanel(page: Page, timeoutMs: number, step: CnmStep): Promise<void> {
  const button = page.locator(`${CNM_SELECTORS.openFilters}:visible`).first()
  const anyButton = page.locator(CNM_SELECTORS.openFilters).first()
  await clickOnReport(page, button, step, {
    refused: 'O CNM não deixou o robô clicar no botão Filtros.',
    missing: 'O botão Filtros não apareceu na tela do relatório do CNM.',
  }, timeoutMs, anyButton)
  try {
    await waitPanelWidth(page, true, timeoutMs)
  } catch {
    throw new CnmCollectorError(
      'relatorio_indisponivel',
      'O robô clicou em Filtros, mas o painel do CNM não abriu.',
      undefined,
      step,
      await diagnoseCnmClick(page, [button, anyButton], REPORT_SCREEN),
    )
  }
}

async function reopenFiltersPanel(page: Page, timeoutMs: number): Promise<void> {
  await page.locator(CNM_SELECTORS.closeFilters).click({ timeout: timeoutMs })
  await waitPanelWidth(page, false, timeoutMs)
  await openFiltersPanel(page, timeoutMs, 'aplicar')
}

async function chooseGrouping(page: Page, timeoutMs: number): Promise<void> {
  const current = await selectedLabels(page, CNM_SELECTORS.grouping)
  if (current.length === 1 && current[0] === CNM_GROUPING_LABEL) return
  const container = page.locator(CNM_SELECTORS.groupingChosen)
  const opener = container.locator('a.chosen-single')
  await clickOnReport(page, opener, 'exibir_por', {
    refused: 'O CNM não deixou o robô abrir a lista Exibir por.',
    missing: 'A lista Exibir por não apareceu no painel Filtros do CNM.',
  }, timeoutMs)
  const option = container.locator('.chosen-results li.active-result')
    .filter({ hasText: exactText(CNM_GROUPING_LABEL) }).first()
  await clickOnReport(page, option, 'exibir_por', {
    refused: 'O CNM não deixou o robô escolher Produto em Exibir por.',
    missing: 'A opção Produto não apareceu na lista Exibir por do CNM.',
  }, timeoutMs)
  const chosen = await selectedLabels(page, CNM_SELECTORS.grouping)
  if (chosen.length !== 1 || chosen[0] !== CNM_GROUPING_LABEL) {
    throw stepError('exibir_por', 'A escolha de Exibir por Produto não ficou marcada no CNM.')
  }
}

async function removeOtherLocations(container: Locator, location: string, timeoutMs: number): Promise<void> {
  // Navegador limpo não traz escolha anterior; se trouxer, sai antes.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const others = container.locator('li.search-choice')
      .filter({ hasNotText: exactText(location) })
    if (await others.count() === 0) return
    await others.first().locator('a.search-choice-close').click({ timeout: timeoutMs })
  }
}

async function chooseLocation(page: Page, location: string, timeoutMs: number): Promise<void> {
  // A lista de locais chega do servidor depois de a tela abrir.
  await page.waitForFunction(
    ({ selector, label }) => Array.from(document.querySelectorAll(`${selector} option`))
      .some((option) => option.textContent?.trim() === label),
    { selector: CNM_SELECTORS.locations, label: location },
    { timeout: timeoutMs },
  )
  const container = page.locator(CNM_SELECTORS.locationsChosen)
  await removeOtherLocations(container, location, timeoutMs)
  const alreadyChosen = await container.locator('li.search-choice')
    .filter({ hasText: exactText(location) }).count()
  if (alreadyChosen === 0) {
    const opener = container.locator('.chosen-choices')
    await clickOnReport(page, opener, 'local', {
      refused: 'O CNM não deixou o robô abrir a lista de locais.',
      missing: 'A lista de locais não apareceu no painel Filtros do CNM.',
    }, timeoutMs)
    const option = container.locator('.chosen-results li.active-result')
      .filter({ hasText: exactText(location) }).first()
    await clickOnReport(page, option, 'local', {
      refused: 'O CNM não deixou o robô marcar o local Pane Salute.',
      missing: 'O local Pane Salute não apareceu na lista de locais do CNM.',
    }, timeoutMs)
  }
  const chosen = await selectedLabels(page, CNM_SELECTORS.locations)
  if (chosen.length !== 1 || chosen[0] !== location) {
    throw stepError('local', 'O local Pane Salute não ficou como único local marcado no CNM.')
  }
}

function applyButton(page: Page): Locator {
  return page.locator(`${CNM_SELECTORS.filtersPanel} button`)
    .filter({ hasText: /^\s*Aplicar filtros\s*$/ }).first()
}

// true quando o botão destravou; false quando continuou travado.
async function waitApplyUnlocked(page: Page, timeoutMs: number): Promise<boolean> {
  const button = applyButton(page)
  for (let attempt = 0; attempt <= CNM_APPLY_UNLOCK_ATTEMPTS; attempt += 1) {
    const locked = await button.evaluate(
      (element, lockedClass) => element.classList.contains(lockedClass),
      CNM_APPLY_LOCKED_CLASS,
      { timeout: timeoutMs },
    )
    if (!locked) return true
    if (attempt === CNM_APPLY_UNLOCK_ATTEMPTS) break
    await page.waitForTimeout(CNM_APPLY_UNLOCK_PAUSE_MS)
    await reopenFiltersPanel(page, timeoutMs)
  }
  return false
}

// Quem acompanha a montagem do relatório: o subpasso em andamento (para o
// prazo geral da prova dizer onde o robô estava) e os desvios contornados.
export interface CnmFilterObserver {
  onStep?: (step: CnmStep) => void
  onSignal?: (signal: CnmSignal) => void
}

export interface CnmReportPreparation {
  // O botão "Aplicar filtros" continuou travado e foi acionado pelo elemento.
  aplicarPorScript: boolean
}

async function applyAndCheck(
  page: Page,
  expected: CnmReportExpectation,
  timeoutMs: number,
  observer: CnmFilterObserver,
): Promise<CnmReportPreparation> {
  observer.onStep?.('aplicar')
  const unlocked = await runStep(
    'aplicar',
    'O botão Aplicar filtros do CNM não respondeu.',
    () => waitApplyUnlocked(page, timeoutMs),
  )

  // A espera do pedido nasce antes do clique e as duas correm juntas, para
  // nenhuma promessa ficar solta se o clique falhar.
  const request = await runStep('aplicar', 'O CNM não pediu o relatório depois de Aplicar filtros.', async () => {
    const [sent] = await Promise.all([
      page.waitForRequest(
        (candidate) => candidate.url().includes(CNM_ENDPOINTS.salesReport)
          && candidate.method() === 'POST',
        { timeout: timeoutMs },
      ),
      unlocked
        ? applyButton(page).click({ timeout: timeoutMs })
        // O aviso sai logo depois do clique e antes da resposta: clique que
        // falhou não avisa, e falha depois do clique ainda mostra o aviso.
        : applyButton(page)
          .evaluate((element) => (element as HTMLElement).click(), undefined, { timeout: timeoutMs })
          .then(() => observer.onSignal?.('aplicar_por_script')),
    ])
    return sent
  })

  observer.onStep?.('filtro_enviado')
  const problem = checkCnmReportRequest(readRequestBody(request), expected)
  if (problem) throw filterMismatchError(problem, 'filtro_enviado')

  observer.onStep?.('resposta_relatorio')
  const response = await settleWithin(request.response().catch(() => null), timeoutMs, null)
  if (!response || !response.ok()) {
    throw stepError('resposta_relatorio', 'O servidor do CNM não devolveu o relatório pedido.')
  }

  observer.onStep?.('botao_xls')
  await runStep('botao_xls', 'O CNM não liberou o XLS do relatório por produto para Pane Salute.', () =>
    page.waitForFunction(
      ({ exportSelector, header }) => {
        const exportButton = document.querySelector<HTMLButtonElement>(exportSelector)
        const hasProductHeader = Array.from(document.querySelectorAll('table th'))
          .some((cell) => cell.textContent?.trim() === header)
        return Boolean(exportButton && !exportButton.disabled && hasProductHeader)
      },
      { exportSelector: CNM_SELECTORS.export, header: CNM_GROUPING_LABEL },
      { timeout: timeoutMs },
    ))

  return { aplicarPorScript: !unlocked }
}

export async function applyCnmSalesFilters(
  page: Page,
  input: {
    saleDate: string
    cnmDate: string
    location: string
    timeoutMs: number
  },
  observer: CnmFilterObserver = {},
): Promise<CnmReportPreparation> {
  const { timeoutMs } = input
  const step = <T>(name: CnmStep, message: string, action: () => Promise<T>): Promise<T> => {
    observer.onStep?.(name)
    return runStep(name, message, action)
  }
  await step('periodo', 'O CNM não aceitou o período do dia pedido.', () =>
    fillPeriod(page, input.cnmDate, timeoutMs))
  await step('abrir_filtros', 'O painel Filtros do CNM não abriu.', () =>
    openFiltersPanel(page, timeoutMs, 'abrir_filtros'))
  await step('exibir_por', 'O robô não conseguiu escolher Exibir por Produto no CNM.', () =>
    chooseGrouping(page, timeoutMs))
  await step('local', 'O robô não conseguiu marcar o local Pane Salute no CNM.', () =>
    chooseLocation(page, input.location, timeoutMs))
  return applyAndCheck(page, { saleDate: input.saleDate, location: input.location }, timeoutMs, observer)
}
