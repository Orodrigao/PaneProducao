import type { Locator, Page } from 'playwright-core'
import type { CnmClickDiagnosis, CnmHitTarget, CnmLayer } from './errors'

// Retrato da tela do CNM para a saída pública da prova. O repositório é
// público: o retrato diz só tipos de vocabulário fixo, verdadeiro ou falso e a
// largura do painel, nunca texto da tela, captura ou dado da conta.

// Camadas que o CNM abre por cima da tela. A ordem é a de quem cobre o centro
// do botão. Vem primeiro a janela de dados de contato: o CNM a abre na tela
// inicial para administrador geral sem telefone verificado (homeController, no
// JavaScript público), ela não fecha pelo teclado nem clicando fora e reabre se
// for dispensada. Como o robô entra pela tela inicial e só troca o endereço
// para o relatório, a janela continuaria por cima dele.
export const CNM_LAYER_SELECTORS: ReadonlyArray<readonly [CnmLayer, string]> = [
  ['janela_dados_contato', '.modal-dados-contato-wrapper'],
  ['aviso_sweetalert', '.sweet-alert, .sweet-overlay'],
  ['janela_modal', '.modal'],
  ['fundo_modal', '.modal-backdrop'],
]

export const CNM_LAYERS: readonly CnmLayer[] = CNM_LAYER_SELECTORS.map(([layer]) => layer)

// Teto do retrato: ele nunca segura a parada do robô.
export const CNM_DIAGNOSIS_TIMEOUT_MS = 5_000

// Tela em que o retrato é tirado: endereço e painel que a identificam.
export interface CnmScreenContext {
  route: string
  panelSelector: string
}

// O que a página informa, antes de virar vocabulário fixo.
export interface CnmScreenFacts {
  route: boolean
  panel: boolean
  panelWidth: number
  target: string
  centerInViewport: boolean
  hitFound: boolean
  hitSelf: boolean
  hitLayers: string[]
  layers: string[]
}

const TARGET_STATES = ['ausente', 'oculto', 'visivel'] as const

export function classifyCnmHit(facts: CnmScreenFacts): CnmHitTarget {
  if (facts.target !== 'visivel') return 'nada'
  if (facts.centerInViewport !== true) return 'fora_da_tela'
  if (facts.hitFound !== true) return 'nada'
  if (facts.hitSelf === true) return 'proprio_botao'
  const hitLayers = Array.isArray(facts.hitLayers) ? facts.hitLayers : []
  return CNM_LAYERS.find((layer) => hitLayers.includes(layer)) ?? 'outro'
}

// Só passa o que é do vocabulário: o que vier fora dele some.
export function summarizeCnmScreen(facts: CnmScreenFacts): CnmClickDiagnosis {
  const layers = Array.isArray(facts.layers) ? facts.layers : []
  const width = Number(facts.panelWidth)
  return {
    telaRelatorio: facts.route === true && facts.panel === true,
    botao: TARGET_STATES.find((state) => state === facts.target) ?? 'ausente',
    noCentro: classifyCnmHit(facts),
    camadas: CNM_LAYERS.filter((layer) => layers.includes(layer)),
    painelLargura: Number.isFinite(width) ? Math.max(0, Math.min(9_999, Math.round(width))) : 0,
  }
}

// Mesmo filtro, para um retrato que chega de fora do robô (a saída pública
// confere de novo o que vai publicar).
export function sanitizeCnmClickDiagnosis(value: unknown): CnmClickDiagnosis | undefined {
  if (!value || typeof value !== 'object') return undefined
  const diagnosis = value as Partial<Record<keyof CnmClickDiagnosis, unknown>>
  const hitTargets: readonly CnmHitTarget[] = ['proprio_botao', ...CNM_LAYERS, 'fora_da_tela', 'nada', 'outro']
  const layers = Array.isArray(diagnosis.camadas) ? diagnosis.camadas : []
  const width = Number(diagnosis.painelLargura)
  return {
    telaRelatorio: diagnosis.telaRelatorio === true,
    botao: TARGET_STATES.find((state) => state === diagnosis.botao) ?? 'ausente',
    noCentro: hitTargets.find((target) => target === diagnosis.noCentro) ?? 'outro',
    camadas: CNM_LAYERS.filter((layer) => layers.includes(layer)),
    painelLargura: Number.isFinite(width) ? Math.max(0, Math.min(9_999, Math.round(width))) : 0,
  }
}

// A promessa ou o valor de reserva, o que vier primeiro; o relógio é desfeito
// no fim para não segurar o processo.
export async function settleWithin<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), Math.max(0, ms))
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// Lê a página. As funções de dentro são anônimas de propósito: nome de função
// declarada ali dentro faz o tsx injetar um ajudante que não existe na página.
async function readScreenFacts(
  page: Page,
  element: unknown,
  context: CnmScreenContext,
): Promise<CnmScreenFacts> {
  return page.evaluate((arg) => {
    const target = arg.element as Element | null
    const layers = arg.layers
      .filter((entry) => Array.from(document.querySelectorAll(entry[1]))
        .some((node) => node.getClientRects().length > 0
          && getComputedStyle(node).visibility !== 'hidden'))
      .map((entry) => entry[0])
    const panel = document.querySelector(arg.panelSelector)
    let state = 'ausente'
    let centerInViewport = false
    let hitFound = false
    let hitSelf = false
    let hitLayers: string[] = []
    if (target) {
      const shown = target.getClientRects().length > 0
        && getComputedStyle(target).visibility !== 'hidden'
      state = shown ? 'visivel' : 'oculto'
      if (shown) {
        const rect = target.getBoundingClientRect()
        const x = rect.left + rect.width / 2
        const y = rect.top + rect.height / 2
        centerInViewport = x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight
        const hit = centerInViewport ? document.elementFromPoint(x, y) : null
        if (hit) {
          hitFound = true
          hitSelf = hit === target || target.contains(hit)
          hitLayers = arg.layers
            .filter((entry) => hit.closest(entry[1]) !== null)
            .map((entry) => entry[0])
        }
      }
    }
    return {
      route: window.location.hash.includes(arg.route),
      panel: panel !== null,
      panelWidth: panel ? panel.getBoundingClientRect().width : 0,
      target: state,
      centerInViewport,
      hitFound,
      hitSelf,
      hitLayers,
      layers,
    }
  }, {
    element,
    route: context.route,
    panelSelector: context.panelSelector,
    layers: CNM_LAYER_SELECTORS.map(([layer, selector]) => [layer, selector] as [string, string]),
  })
}

// Primeiro alvo que existe na página, na ordem dada: o mesmo localizador do
// clique vem antes do localizador amplo, que só separa oculto de ausente.
async function firstElement(probes: readonly Locator[]) {
  for (const probe of probes) {
    const element = await probe.elementHandle({ timeout: 1_000 }).catch(() => null)
    if (element) return element
  }
  return null
}

// Retrato da tela quando um clique falhou. Nunca lança erro e nunca passa do
// teto: sem retrato, a parada segue sem ele.
export async function diagnoseCnmClick(
  page: Page,
  probes: Locator | readonly Locator[],
  context: CnmScreenContext,
): Promise<CnmClickDiagnosis | undefined> {
  const attempt = (async () => {
    const element = await firstElement(Array.isArray(probes) ? probes : [probes as Locator])
    try {
      return summarizeCnmScreen(await readScreenFacts(page, element, context))
    } finally {
      await element?.dispose().catch(() => undefined)
    }
  })().catch(() => undefined)
  return settleWithin(attempt, CNM_DIAGNOSIS_TIMEOUT_MS, undefined)
}

// Camadas abertas em qualquer lugar da tela, sem botão em vista.
export async function readCnmLayers(
  page: Page,
  context: CnmScreenContext,
): Promise<CnmLayer[] | undefined> {
  const attempt = readScreenFacts(page, null, context)
    .then((facts) => summarizeCnmScreen(facts).camadas)
    .catch(() => undefined)
  return settleWithin(attempt, CNM_DIAGNOSIS_TIMEOUT_MS, undefined)
}
