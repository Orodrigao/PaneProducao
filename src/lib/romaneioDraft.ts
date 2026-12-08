export type RomaneioUnit = 'un' | 'kg'

export const ROMANEIO_WEIGHT_LIMIT_KG = 10

export interface RomaneioBreadLite {
  id: string
  name: string
  unit?: string | null
}

export interface RomaneioProductOption {
  key: string
  productId: string
  productName: string
  displayName: string
  unit: RomaneioUnit
  step: number
  allowDecimal: boolean
}

export interface BuildRomaneioProductOptionsOptions {
  ciabattaOnlyKg?: boolean
}

export interface RomaneioOrderRow {
  bread_id: string | null
  quantity: number | string | null
}

export interface RomaneioSentItemRow {
  product_id: string | null
  qty_sent: number | string | null
}

export interface RomaneioReplacementPendingRow {
  product_id: string | null
  product_name?: string | null
  pending_quantity: number | string | null
}

export interface ReposicaoSemOpcao {
  productId: string
  productName: string
  quantity: number
}

export interface RomaneioExcessRequest {
  ordered: number
  previouslySent: number
  pendingReplacement: number
  currentSent: number
}

export interface RomaneioProductionComposition {
  total: number
  newQuantity: number
  leftoverQuantity: number
  frozenQuantity: number
  /**
   * Pão novo do Planejamento descontando só a sobra conferida. Difere do pedido
   * quando o pedido mudou depois da conversão ou a sobra proposta ainda não foi
   * conferida (a Geolar não imprime antes disso).
   */
  plannedNewQuantity?: number
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

export function isCiabattaName(name: string): boolean {
  return normalizeText(name).includes('ciabatta')
}

export function isMiniCroissantName(name: string): boolean {
  const normalized = normalizeText(name)
  return normalized.includes('mini') && normalized.includes('croissant')
}

export function isPizzaRomanaName(name: string): boolean {
  return normalizeText(name).includes('pizza romana')
}

export function isWeightControlledRomaneioProduct(name: string): boolean {
  const normalized = normalizeText(name)
  if (normalized.includes('(un)')) return false
  if (normalized.includes('(kg)')) return true
  return isCiabattaName(name) || isMiniCroissantName(name) || isPizzaRomanaName(name)
}

export function labelRomaneioExtraName(name: string, unit: RomaneioUnit): string {
  const trimmed = name.trim()
  const normalized = normalizeText(trimmed)
  if (unit === 'kg') {
    return normalized.includes('(kg)') ? trimmed : `${trimmed} (kg)`
  }
  if (normalized.includes('(un)')) return trimmed
  return isWeightControlledRomaneioProduct(trimmed) ? `${trimmed} (un)` : trimmed
}

export function exceedsRomaneioWeightLimit(name: string, quantity: number): boolean {
  return isWeightControlledRomaneioProduct(name) && quantity > ROMANEIO_WEIGHT_LIMIT_KG
}

function unitFromCatalog(unit?: string | null): RomaneioUnit {
  return normalizeText(unit ?? '').includes('kg') ? 'kg' : 'un'
}

function withUnitLabel(name: string, unit: RomaneioUnit): string {
  const normalized = normalizeText(name)
  if (normalized.includes(`(${unit})`)) return name
  return `${name} (${unit})`
}

function makeOption(
  bread: RomaneioBreadLite,
  unit: RomaneioUnit,
  forceUnitLabel = false,
): RomaneioProductOption {
  const unitKey = unit === 'kg' ? '__kg' : ''
  return {
    key: `${bread.id}${unitKey}`,
    productId: bread.id,
    productName: forceUnitLabel ? withUnitLabel(bread.name, unit) : bread.name,
    displayName: forceUnitLabel ? withUnitLabel(bread.name, unit) : bread.name,
    unit,
    step: unit === 'kg' ? 0.1 : 1,
    allowDecimal: unit === 'kg',
  }
}

export function buildRomaneioProductOptions(
  breads: RomaneioBreadLite[],
  options: BuildRomaneioProductOptionsOptions = {},
): RomaneioProductOption[] {
  return breads.flatMap(bread => {
    if (isCiabattaName(bread.name)) {
      if (options.ciabattaOnlyKg) {
        return [
          {
            ...makeOption(bread, 'kg', true),
            key: `${bread.id}__kg`,
          },
        ]
      }
      return [
        makeOption(bread, 'un', true),
        {
          ...makeOption(bread, 'kg', true),
          key: `${bread.id}__kg`,
        },
      ]
    }

    const unit = isMiniCroissantName(bread.name) || isPizzaRomanaName(bread.name) ? 'kg' : unitFromCatalog(bread.unit)
    return [makeOption(bread, unit, unit === 'kg' && isWeightControlledRomaneioProduct(bread.name))]
  })
}

export function filterCatalogBreadsForSearch<T extends { id: string; name: string }>(
  catalog: T[],
  alreadyPresentIds: Set<string> | string[],
  query: string,
  limit = 8,
): T[] {
  const present = alreadyPresentIds instanceof Set ? alreadyPresentIds : new Set(alreadyPresentIds)
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  const matches: T[] = []
  for (const bread of catalog) {
    if (present.has(bread.id)) continue
    const normalizedName = normalizeText(bread.name)
    if (tokens.every(token => normalizedName.includes(token))) matches.push(bread)
    if (matches.length >= limit) break
  }
  return matches
}

export function nextRomaneioTripNumber(trips: Array<number | null | undefined>): number {
  const maxTrip = trips.reduce<number>((max, trip) => {
    const value = typeof trip === 'number' ? trip : Number(trip)
    if (!Number.isFinite(value) || value < 1) return max
    return Math.max(max, Math.trunc(value))
  }, 0)
  return maxTrip + 1
}

export function orderQuantitiesByBreadId(rows: RomaneioOrderRow[]): Record<string, number> {
  return rows.reduce<Record<string, number>>((quantities, row) => {
    if (!row.bread_id) return quantities
    const quantity = Number(row.quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) return quantities

    quantities[row.bread_id] = (quantities[row.bread_id] ?? 0) + quantity
    return quantities
  }, {})
}

// O pedido manda no pão novo: Produção, Forno e Geolar leem o pedido, e em
// 08/10/2026 a JC baixou o gorgonzola de 8 para 4 depois de gerar o pedido pelo
// Planejamento enquanto o Romaneio seguia mandando separar 8. Do Planejamento
// ficam só congelado e sobra, que o pedido não tem; sem pedido editado, o total
// continua igual ao planejado.
export function compositionsFollowingOrder(
  compositions: Record<string, RomaneioProductionComposition>,
  orderQuantities: Record<string, number>,
): Record<string, RomaneioProductionComposition> {
  return Object.fromEntries(Object.entries(compositions).map(([breadId, composition]) => {
    const ordered = Math.max(0, orderQuantities[breadId] ?? 0)
    return [breadId, {
      ...composition,
      newQuantity: ordered,
      total: ordered + composition.frozenQuantity + composition.leftoverQuantity,
      plannedNewQuantity: composition.plannedNewQuantity ?? composition.newQuantity,
    }]
  }))
}

// Meta de separação por pão: o pedido, ou o total da composição quando ela
// existe. Total 0 não sobrepõe o pedido (bug de 15/09: JC e JA zerados).
export function romaneioRequestedQuantities(
  orderQuantities: Record<string, number>,
  compositions: Record<string, RomaneioProductionComposition>,
): Record<string, number> {
  const requested = { ...orderQuantities }
  Object.entries(compositions).forEach(([breadId, composition]) => {
    if (composition.total > 0) requested[breadId] = composition.total
  })
  return requested
}

export function romaneioOrderDiffersFromPlan(
  composition: RomaneioProductionComposition | undefined,
): composition is RomaneioProductionComposition & { plannedNewQuantity: number } {
  return composition?.plannedNewQuantity !== undefined
    && composition.plannedNewQuantity !== composition.newQuantity
}

export interface RomaneioRestorableDraft {
  breads: Array<{ id: string }>
  qtys: Record<string, number>
  extras: Record<string, string>
  obs: string
  extraInput: string
  replacementWithoutOption?: ReposicaoSemOpcao[]
}

// Rascunho salvo no aparelho guarda só o que a pessoa digitou; pedido,
// composição, viagens e pendências vêm do banco de novo, senão o rascunho
// recuperado segue um pedido que já mudou. Pão que só estava no rascunho
// (adicionado pela busca ou já todo enviado) continua na lista, e por isso sai
// do aviso de reposição que não entra: ele está na tela e vai no romaneio.
export function restoreRomaneioDraft<D extends RomaneioRestorableDraft>(saved: D, fresh: D): D {
  const freshIds = new Set(fresh.breads.map(bread => bread.id))
  const breads = [...fresh.breads, ...saved.breads.filter(bread => !freshIds.has(bread.id))]
  const restored = Object.assign({}, fresh, {
    breads,
    qtys: saved.qtys,
    extras: saved.extras,
    obs: saved.obs,
    extraInput: saved.extraInput,
  })
  if (!fresh.replacementWithoutOption) return restored
  const visibleIds = new Set(breads.map(bread => bread.id))
  return Object.assign(restored, {
    replacementWithoutOption: fresh.replacementWithoutOption.filter(item => !visibleIds.has(item.productId)),
  })
}

export function romaneioCandidateBreadIds(
  orderRows: RomaneioOrderRow[],
  compositionBreadIds: string[],
  pendingReplacementBreadIds: string[],
): string[] {
  return [...new Set([
    ...orderRows.map(row => row.bread_id).filter((id): id is string => Boolean(id)),
    ...compositionBreadIds.filter(Boolean),
    ...pendingReplacementBreadIds.filter(Boolean),
  ])]
}

export function sentQuantitiesByProductId(rows: RomaneioSentItemRow[]): Record<string, number> {
  return rows.reduce<Record<string, number>>((quantities, row) => {
    if (!row.product_id) return quantities
    const quantity = Number(row.qty_sent)
    if (!Number.isFinite(quantity) || quantity <= 0) return quantities

    quantities[row.product_id] = (quantities[row.product_id] ?? 0) + quantity
    return quantities
  }, {})
}

export function pendingReplacementQuantitiesByProductId(rows: RomaneioReplacementPendingRow[]): Record<string, number> {
  return rows.reduce<Record<string, number>>((quantities, row) => {
    if (!row.product_id) return quantities
    const quantity = Number(row.pending_quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) return quantities

    quantities[row.product_id] = (quantities[row.product_id] ?? 0) + quantity
    return quantities
  }, {})
}

/**
 * A reposição chega por produto, mas o rascunho guarda a quantidade pela chave
 * da opção mostrada: Ciabatta da loja cliente e pão por peso usam `<id>__kg`.
 * Na chave do produto ela ficava sem campo na tela e travava o fechamento do
 * romaneio ("informe os produtos por peso em kg").
 */
export function replacementQuantitiesByOptionKey(
  options: RomaneioProductOption[],
  pendingByProductId: Record<string, number>,
): Record<string, number> {
  const quantities: Record<string, number> = {}
  for (const [productId, quantity] of Object.entries(pendingByProductId)) {
    if (!(quantity > 0)) continue
    const matching = options.filter(option => option.productId === productId)
    // Loja cliente tem uma opção por produto. Com duas (Ciabatta em un e kg),
    // fica a de kg: a Ciabatta da loja cliente sai por peso.
    const option = matching.length === 1
      ? matching[0]
      : matching.find(item => item.unit === 'kg') ?? matching[0]
    if (option) quantities[option.key] = (quantities[option.key] ?? 0) + quantity
  }
  return quantities
}

/**
 * Reposição aberta de produto que não aparece no rascunho (pão desativado no
 * cadastro depois da conferência). Ela não entra no romaneio; a tela avisa qual
 * é, em vez de travar o fechamento ou esconder a pendência.
 */
export function replacementsWithoutOption(
  options: RomaneioProductOption[],
  rows: RomaneioReplacementPendingRow[],
): ReposicaoSemOpcao[] {
  const withOption = new Set(options.map(option => option.productId))
  const byProduct = new Map<string, ReposicaoSemOpcao>()
  for (const row of rows) {
    if (!row.product_id || withOption.has(row.product_id)) continue
    const quantity = Number(row.pending_quantity)
    if (!Number.isFinite(quantity) || quantity <= 0) continue
    const current = byProduct.get(row.product_id)
    if (current) current.quantity += quantity
    else byProduct.set(row.product_id, { productId: row.product_id, productName: row.product_name?.trim() || row.product_id, quantity })
  }
  return [...byProduct.values()]
}

export function filterPendingRomaneioBreads<T extends { id: string }>(
  breads: T[],
  orderQuantities: Record<string, number>,
  previouslySentQuantities: Record<string, number>,
  pendingReplacementQuantities: Record<string, number> = {},
): T[] {
  return breads.filter(bread => {
    const ordered = orderQuantities[bread.id] ?? 0
    const previouslySent = previouslySentQuantities[bread.id] ?? 0
    const pendingReplacement = pendingReplacementQuantities[bread.id] ?? 0
    return pendingReplacement > 0 || ordered <= 0 || previouslySent < ordered
  })
}

export function romaneioExcessOverRequestedQty(request: RomaneioExcessRequest): number {
  const remainingOrder = Math.max(0, request.ordered - request.previouslySent)
  const requested = remainingOrder + request.pendingReplacement
  return normalizeRomaneioQty(Math.max(0, request.currentSent - requested))
}

export function romaneioOrderProgressLabel(ordered: number, separated: number): string {
  const remaining = normalizeRomaneioQty(Math.max(0, ordered - separated))
  return `${formatRomaneioQty(separated)} de ${formatRomaneioQty(ordered)} (faltam ${formatRomaneioQty(remaining)})`
}

export function parseRomaneioQty(value: string): number {
  const normalized = value.trim().replace(',', '.')
  if (!normalized) return 0
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0
}

export function normalizeRomaneioQty(value: number): number {
  return Math.max(0, Math.round(value * 1000) / 1000)
}

export function formatRomaneioQty(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
}

export function formatRomaneioWeightInGrams(valueKg: number): string {
  return Math.round(valueKg * 1000).toLocaleString('pt-BR')
}

export type RomaneioEmptyDraftReason = 'sem-pedido' | 'tudo-enviado'

/**
 * Explica por que o rascunho do romaneio carregou sem nenhum produto para
 * separar, distinguindo "a loja não pediu nada hoje" de "já saiu tudo nas
 * viagens anteriores" — a pessoa da expedição precisa saber qual é o caso.
 */
export function romaneioEmptyDraftReason(input: {
  productCount: number
  extraCount: number
  orderQuantities: Record<string, number>
}): RomaneioEmptyDraftReason | null {
  if (input.productCount > 0 || input.extraCount > 0) return null

  const totalOrdered = Object.values(input.orderQuantities).reduce((sum, qty) => {
    const quantity = Number(qty)
    if (!Number.isFinite(quantity) || quantity <= 0) return sum
    return sum + quantity
  }, 0)

  return totalOrdered <= 0 ? 'sem-pedido' : 'tudo-enviado'
}
