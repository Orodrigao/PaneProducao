'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, Plus, RotateCw, Truck, CheckCheck, Check, X, Trash2, AlertTriangle, Save, Eye, Package, Printer } from 'lucide-react'
import { getCurrentUser, logout as authLogout, firstAllowedRoute } from '@/lib/auth'
import { todayKey, formatDateBR, showToastPS } from '@/lib/utils'
import { SupabaseRestError, supabaseRestFetch } from '@/lib/supabaseRest'
import {
  buildRomaneioProductOptions,
  compositionsFollowingOrder,
  exceedsRomaneioWeightLimit,
  filterCatalogBreadsForSearch,
  filterPendingRomaneioBreads,
  formatRomaneioQty,
  formatRomaneioWeightInGrams,
  isWeightControlledRomaneioProduct,
  labelRomaneioExtraName,
  nextRomaneioTripNumber,
  normalizeRomaneioQty,
  orderQuantitiesByBreadId,
  pendingReplacementQuantitiesByProductId,
  replacementQuantitiesByOptionKey,
  replacementsWithoutOption,
  parseRomaneioQty,
  romaneioCandidateBreadIds,
  romaneioEmptyDraftReason,
  romaneioExcessOverRequestedQty,
  romaneioOrderDiffersFromPlan,
  romaneioOrderProgressLabel,
  romaneioRequestedQuantities,
  restoreRomaneioDraft,
  ROMANEIO_WEIGHT_LIMIT_KG,
  sentQuantitiesByProductId,
  type RomaneioOrderRow,
  type RomaneioProductionComposition,
  type RomaneioReplacementPendingRow,
  type ReposicaoSemOpcao,
  type RomaneioSentItemRow,
  type RomaneioProductOption,
  type RomaneioUnit,
} from '@/lib/romaneioDraft'
import {
  formatRomaneioDateTime as fmtDateTime,
  formatRomaneioTime as fmtTime,
} from '@/lib/romaneioDateTime'
import { canSeeRomaneio } from '@/lib/romaneioAccess'
import {
  destinatarioDoCadastro,
  loadLojasClienteRomaneio,
  lojaClienteNoDia,
  segueRegrasDeCliente,
  type DestinatarioImpresso,
  type LojaClienteRomaneio,
} from '@/lib/lojasCliente'
import RomaneioSentSummary from '@/components/romaneio/RomaneioSentSummary'
import { validateRomaneioConference, type RomaneioConferenceVerdict } from '@/lib/romaneioConference'
import {
  canPerformRomaneioAction,
  loadCurrentRomaneioPermissions,
  type RomaneioAction,
  type RomaneioPermissions,
} from '@/lib/romaneioPermissions'

type Screen = 'init'|'login'|'painel'|'detalhe'|'criar'|'conferencia'|'admin'
type AdminTab = 'painel-adm'|'divergencias'|'fechamento'

interface Destination { id:string; name:string; code:string; active:boolean }
interface Bread { id:string; name:string; active:boolean; is_pj:boolean; unit?:string|null }
interface Romaneio { id:string; record_date:string; destination_id:string; trip_number:number; status:string; created_by:string; created_at?:string|null; obs?:string; sent_by?:string; sent_at?:string; confirmed_by?:string; confirmed_at?:string; destinations?:{name:string;code:string} }
interface RomaneioTripRow { trip_number:number|null }
interface RomaneioDraftExistingRow extends RomaneioTripRow { id:string }
interface RomItem { id:string; romaneio_id:string; product_id:string; product_source:string; product_name:string; qty_sent:number; qty_received?:number; qty_accepted?:number; divergence_reason?:string; obs?:string; item_status?:string; unit_price?:number }
interface RomaneioProductionCompositionRow { bread_id:string; planned_quantity:number|string|null; frozen_quantity:number|string|null; leftover_quantity:number|string|null; new_quantity:number|string|null }
interface CriarDraftCompositionStorage { [breadId:string]: RomaneioProductionComposition }
interface ConfEntry { rec:number; acc:number; motivo:string; itemObs:string; refused:boolean; refuseReason:string }
interface CriarDraft { destId:string; breads:Bread[]; qtys:Record<string,number>; orderQtys:Record<string,number>; previouslySentQtys:Record<string,number>; replacementPendingQtys?:Record<string,number>; replacementWithoutOption?:ReposicaoSemOpcao[]; productionCompositions?:CriarDraftCompositionStorage; planWithoutOrder?:boolean; orderRefreshFailed?:boolean; extras:Record<string,string>; trip:number; obs:string; extraInput:string }
interface CriarDraftStorage { date:string; activeDestId:string; drafts:Record<string,CriarDraft> }

const ROMANEIO_DRAFT_KEY = 'pane_romaneio_drafts_v1'

const ROMANEIO_SENDER = {
  store: 'Pane Julio',
  name: 'RGF PANE PIZZA LTDA',
  cnpj: '55.800.425/0001-77',
  ie: '0290735319',
}

const ROMANEIO_RECIPIENTS = {
  EX: {
    store: 'Exposicao',
    name: 'Buck Comercio de Alimentos LTDA - ME',
    location: 'Caxias do Sul, RS',
    cnpj: '28.994.014/0001-97',
  },
  JA: {
    store: 'Jardim',
    name: 'Sf & Salute Padaria e Cafeteria Ltda',
    cnpj: '58.286.372/0002-97',
  },
} as const

// ── utils ──────────────────────────────────────────────────────────
function statusLabel(s:string) { return ({separado:'Separado',enviado:'Enviado',conferido:'Conferido',com_divergencia:'Divergência',aprovado:'Aprovado',fechado:'Fechado'} as Record<string,string>)[s]||s }
function slugExtra() { return 'extra_'+Date.now() }
function entregaLabel(trip: number) { return `${trip}ª entrega` }
function draftHasItems(draft: CriarDraft | undefined) { return !!draft && Object.values(draft.qtys).some(qty => Number(qty) > 0) }
function hasAnyDraftItems(drafts: Record<string, CriarDraft>) { return Object.values(drafts).some(draftHasItems) }
function isUniqueViolation(error: unknown) { return error instanceof Error && error.message.includes('"code":"23505"') }
function normalizeDestination(value: string | null | undefined) {
  return (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
}
// Loja cliente no dia do romaneio: a razão social e o CNPJ vêm do cadastro (a
// JA vendida deixa de ser a SF & Salute a partir da data da venda). O nome da
// loja continua o do destino.
function recipientForDestination(destination: Romaneio['destinations'], cadastro: DestinatarioImpresso | null = null) {
  const base = recipientForDestinationTable(destination)
  return cadastro ? { store: base.store, ...cadastro } : base
}
function recipientForDestinationTable(destination: Romaneio['destinations']) {
  const code = normalizeDestination(destination?.code)
  if (code === 'EX') return ROMANEIO_RECIPIENTS.EX
  if (code === 'JA') return ROMANEIO_RECIPIENTS.JA

  const name = normalizeDestination(destination?.name)
  if (name.includes('EXPOS')) return ROMANEIO_RECIPIENTS.EX
  if (name.includes('JARDIM')) return ROMANEIO_RECIPIENTS.JA

  return {
    store: destination?.name || 'Destino nao identificado',
    name: 'Dados fiscais do destino nao configurados',
    cnpj: '',
  }
}
function readDraftStorage(): CriarDraftStorage | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = localStorage.getItem(ROMANEIO_DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CriarDraftStorage>
    if (!parsed.date || !parsed.drafts || typeof parsed.drafts !== 'object') return null
    return { date: parsed.date, activeDestId: parsed.activeDestId ?? '', drafts: parsed.drafts as Record<string, CriarDraft> }
  } catch {
    return null
  }
}
function writeDraftStorage(date: string, activeDestId: string, drafts: Record<string, CriarDraft>) {
  if (typeof window === 'undefined') return
  if (Object.keys(drafts).length === 0) {
    localStorage.removeItem(ROMANEIO_DRAFT_KEY)
    return
  }
  localStorage.setItem(ROMANEIO_DRAFT_KEY, JSON.stringify({ date, activeDestId, drafts }))
}
function formatDraftTotal(qtys: Record<string, number>, options: RomaneioProductOption[]) {
  const optionByKey = new Map(options.map(option => [option.key, option]))
  let units = 0
  let kg = 0
  Object.entries(qtys).forEach(([key, qty]) => {
    if (qty <= 0) return
    const unit = optionByKey.get(key)?.unit ?? 'un'
    if (unit === 'kg') kg += qty
    else units += qty
  })
  const parts: string[] = []
  if (units > 0) parts.push(`${formatRomaneioQty(units)} un`)
  if (kg > 0) parts.push(`${formatRomaneioQty(kg)} kg`)
  return parts.join(' · ') || '0 un'
}

function compositionLabel(composition: RomaneioProductionComposition | undefined, unit: string) {
  if (!composition) return ''
  const suffix = unit ? ` ${unit}` : ''
  return `Pão novo: ${formatRomaneioQty(composition.newQuantity)}${suffix} · Sobra: ${formatRomaneioQty(composition.leftoverQuantity)}${suffix} · Congelado: ${formatRomaneioQty(composition.frozenQuantity)}${suffix}`
}

function RomaneioQuantityInput({
  value,
  allowDecimal,
  className = 'ps-qty',
  onValueChange,
}: {
  value: number
  allowDecimal: boolean
  className?: string
  onValueChange: (value: number) => void
}) {
  const [draftValue, setDraftValue] = useState(value ? formatRomaneioQty(value) : '')

  useEffect(() => {
    setDraftValue(value ? formatRomaneioQty(value) : '')
  }, [value])

  const changeValue = (rawValue: string) => {
    const sanitized = allowDecimal
      ? rawValue.replace(/[^\d,.]/g, '').replace(/([,.].*)[,.]/g, '$1')
      : rawValue.replace(/\D/g, '')
    setDraftValue(sanitized)
    if (!sanitized.endsWith(',') && !sanitized.endsWith('.')) {
      onValueChange(normalizeRomaneioQty(parseRomaneioQty(sanitized)))
    }
  }

  const commitValue = () => {
    const quantity = normalizeRomaneioQty(parseRomaneioQty(draftValue))
    setDraftValue(quantity ? formatRomaneioQty(quantity) : '')
    onValueChange(quantity)
  }

  return (
    <input
      className={className}
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      value={draftValue}
      placeholder="0"
      onChange={event => changeValue(event.target.value)}
      onBlur={commitValue}
    />
  )
}
// ── Supabase ────────────────────────────────────────────────────────
function RomaneioPrint({ rom, items, compositions = {}, lojasCliente = [] }: { rom: Romaneio; items: RomItem[]; compositions?: Record<string, RomaneioProductionComposition>; lojasCliente?: LojaClienteRomaneio[] }) {
  const recipient = recipientForDestination(rom.destinations, destinatarioDoCadastro(lojaClienteNoDia(lojasCliente, rom.destinations?.code, rom.record_date)))
  const totalSent = items.reduce((sum, item) => sum + Number(item.qty_sent || 0), 0)

  return (
    <section id="romaneio-print" aria-hidden="true">
      <header className="rom-print-header">
        <div>
          <h1>Romaneio de envio</h1>
          <p>{rom.destinations?.name || recipient.store} - Viagem {rom.trip_number}</p>
        </div>
        <div className="rom-print-meta">
          <div><span>Data</span><b>{formatDateBR(rom.record_date)}</b></div>
          <div><span>Status</span><b>{statusLabel(rom.status)}</b></div>
        </div>
      </header>

      <div className="rom-print-parties">
        <section>
          <h2>De / Remetente</h2>
          <p className="rom-print-store">{ROMANEIO_SENDER.store}</p>
          <p><b>{ROMANEIO_SENDER.name}</b></p>
          <p>CNPJ: {ROMANEIO_SENDER.cnpj}</p>
          <p>I.E.: {ROMANEIO_SENDER.ie}</p>
        </section>
        <section>
          <h2>Para / Destinatario</h2>
          <p className="rom-print-store">{recipient.store}</p>
          <p><b>{recipient.name}</b></p>
          {'location' in recipient && recipient.location && <p>{recipient.location}</p>}
          {recipient.cnpj && <p>CNPJ: {recipient.cnpj}</p>}
        </section>
      </div>

      <section className="rom-print-box">
        <h2>Informacoes de envio</h2>
        <div className="rom-print-grid">
          <div><span>Criado por</span><b>{rom.created_by || '-'}</b></div>
          <div><span>Criado em</span><b>{rom.created_at ? fmtDateTime(rom.created_at) : '-'}</b></div>
          <div><span>Enviado por</span><b>{rom.sent_by || '-'}</b></div>
          <div><span>Enviado em</span><b>{rom.sent_at ? fmtDateTime(rom.sent_at) : '-'}</b></div>
          <div><span>Conferido por</span><b>{rom.confirmed_by || '-'}</b></div>
          <div><span>Conferido em</span><b>{rom.confirmed_at ? fmtDateTime(rom.confirmed_at) : '-'}</b></div>
        </div>
        {rom.obs && (
          <div className="rom-print-notes">
            <span>Observacoes</span>
            <p>{rom.obs}</p>
          </div>
        )}
      </section>

      <section className="rom-print-box">
        <h2>Itens enviados</h2>
        <table className="rom-print-table">
          <thead>
            <tr>
              <th>Produto</th>
              <th>Origem planejada</th>
              <th>Enviado</th>
              <th>Recebido</th>
              <th>Aceito</th>
            </tr>
          </thead>
          <tbody>
            {items.map(item => (
              <tr key={item.id}>
                <td>{item.product_name}</td>
                <td>{compositionLabel(compositions[item.product_id], '') || '-'}</td>
                <td>{formatRomaneioQty(Number(item.qty_sent || 0))}</td>
                <td>{item.qty_received != null ? formatRomaneioQty(Number(item.qty_received)) : '-'}</td>
                <td>{item.qty_accepted != null ? formatRomaneioQty(Number(item.qty_accepted)) : '-'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total enviado</td>
              <td>{formatRomaneioQty(totalSent)}</td>
              <td></td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </section>

      <footer className="rom-print-signatures">
        <div>Responsavel pelo envio</div>
        <div>Responsavel pelo recebimento</div>
      </footer>
    </section>
  )
}

async function sbGet(table:string, params='') {
  const r=await supabaseRestFetch(`${table}?${params}`)
  return r.json()
}
async function sbPost(table:string, data:any) {
  const r=await supabaseRestFetch(table,{
    method:'POST', headers:{'Prefer':'return=representation'}, body:JSON.stringify(data)
  })
  return r.json()
}
async function sbPatch(table:string, data:any, match:Record<string,string>) {
  const q=Object.entries(match).map(([k,v])=>`${k}=eq.${v}`).join('&')
  const r=await supabaseRestFetch(`${table}?${q}`,{
    method:'PATCH', headers:{'Prefer':'return=representation'}, body:JSON.stringify(data)
  })
  return r.json()
}
async function sbDel(table:string, match:Record<string,string>) {
  const q=Object.entries(match).map(([k,v])=>`${k}=eq.${v}`).join('&')
  await supabaseRestFetch(`${table}?${q}`,{method:'DELETE'})
}
async function loadOpenReplacementPendings(destId: string, sourceRomaneioIds: string[]): Promise<RomaneioReplacementPendingRow[]> {
  if (!destId || sourceRomaneioIds.length === 0) return []
  const params = `destination_id=eq.${destId}&source_romaneio_id=in.(${sourceRomaneioIds.join(',')})&status=eq.aberta&product_source=eq.bread&select=product_id,product_name,pending_quantity`
  return await sbGet('romaneio_replacement_pending', params) as RomaneioReplacementPendingRow[]
}

async function loadStoreOrders(date: string, store: string): Promise<RomaneioOrderRow[]> {
  if (!store) return []
  return await sbGet('orders',`cancelled_at=is.null&order_date=eq.${date}&store=eq.${store}&quantity=gt.0&select=bread_id,quantity`) as RomaneioOrderRow[]
}

async function loadProductionCompositions(date: string, destinationCode: string | null | undefined) {
  const store = normalizeDestination(destinationCode).toLowerCase()
  if (store !== 'jc' && store !== 'ja') return {} as Record<string, RomaneioProductionComposition>

  const response = await supabaseRestFetch('rpc/get_romaneio_production_composition', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_production_date: date, p_store: store }),
  })
  const rows = await response.json() as RomaneioProductionCompositionRow[]
  const compositions: Record<string, RomaneioProductionComposition> = {}
  rows.forEach(row => {
    if (!row.bread_id) return
    compositions[row.bread_id] = {
      total: Math.max(0, Number(row.planned_quantity ?? 0)),
      newQuantity: Math.max(0, Number(row.new_quantity ?? 0)),
      leftoverQuantity: Math.max(0, Number(row.leftover_quantity ?? 0)),
      frozenQuantity: Math.max(0, Number(row.frozen_quantity ?? 0)),
    }
  })
  return compositions
}

// Aviso, não trava: se a consulta falhar, o Romaneio abre igual, só sem o aviso.
async function loadPlanWithoutOrder(date: string, destinationCode: string | null | undefined) {
  const store = normalizeDestination(destinationCode).toLowerCase()
  if (store !== 'jc' && store !== 'ja') return false

  try {
    const response = await supabaseRestFetch('rpc/get_romaneio_plan_without_order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_production_date: date, p_store: store }),
    })
    return (await response.json()) === true
  } catch {
    return false
  }
}

// ── Main ──────────────────────────────────────────────────────────
export default function RomaneioPage() {
  const router = useRouter()
  const savingRomaneioRef = useRef(false)
  // Cada abertura do Novo Romaneio ou troca de data é uma rodada nova.
  const criarRoundRef = useRef(0)
  const [screen, setScreen] = useState<Screen>('init')
  const [permissions, setPermissions] = useState<RomaneioPermissions>([])
  const [dests, setDests] = useState<Destination[]>([])
  // EX e as lojas clientes ligadas: Ciabatta em kg, reposição e destinatário do cadastro.
  const [lojasCliente, setLojasCliente] = useState<LojaClienteRomaneio[]>([])
  const [breads, setBreads] = useState<Bread[]>([])
  const [prices, setPrices] = useState<Record<string,number>>({})
  const [loading, setLoading] = useState(false)
  const [loadingMsg, setLoadingMsg] = useState('Carregando...')
  const [initialLoadError, setInitialLoadError] = useState('')
  // painel
  const [romaneios, setRomaneios] = useState<Romaneio[]>([])
  // detalhe
  const [detailRom, setDetailRom] = useState<Romaneio|null>(null)
  const [detailItems, setDetailItems] = useState<RomItem[]>([])
  const [detailCompositions, setDetailCompositions] = useState<Record<string, RomaneioProductionComposition>>({})
  const [detailReplacementPendingQtys, setDetailReplacementPendingQtys] = useState<Record<string, number>>({})
  const [printAfterOpen, setPrintAfterOpen] = useState(false)
  // criar
  const [criarDate, setCriarDate] = useState(todayKey())
  const [criarDestId, setCriarDestId] = useState('')
  const [criarDrafts, setCriarDrafts] = useState<Record<string,CriarDraft>>({})
  // por destino, nunca global: trocar de aba nao pode herdar o erro da loja anterior
  const [criarDraftErrors, setCriarDraftErrors] = useState<Record<string,string>>({})
  const [catalogSearch, setCatalogSearch] = useState('')
  const [extraUnit, setExtraUnit] = useState<RomaneioUnit>('un')
  // conferencia
  const [confRomId, setConfRomId] = useState('')
  const [confRom, setConfRom] = useState<Romaneio|null>(null)
  const [confItems, setConfItems] = useState<RomItem[]>([])
  const [confData, setConfData] = useState<Record<string,ConfEntry>>({})
  // admin
  const [adminTab, setAdminTab] = useState<AdminTab>('painel-adm')
  const [adminRoms, setAdminRoms] = useState<Romaneio[]>([])
  const [divergItems, setDivergItems] = useState<any[]>([])
  // envio modal
  const [envioRomId, setEnvioRomId] = useState<string|null>(null)

  const showLoad = (msg='Carregando...') => { setLoadingMsg(msg); setLoading(true) }
  const hideLoad = () => setLoading(false)

  const handleSessionExpired = useCallback(() => {
    showToastPS('Sua sessão expirou. Entre novamente.')
    authLogout()
    router.replace('/login?force=email&returnTo=/romaneio')
  }, [router])
  const openExBilling = useCallback(() => router.push('/relatorios/romaneios'), [router])

  const handleInitialLoadError = (error: unknown) => {
    hideLoad()
    if (error instanceof SupabaseRestError && error.status === 401) {
      showToastPS('Sua sessão expirou. Entre novamente.')
      authLogout()
      router.replace('/login?force=email&returnTo=/romaneio')
      return
    }
    setInitialLoadError('Não foi possível carregar o Romaneio. Verifique a internet e tente novamente.')
  }

  const loadBase = useCallback(async () => {
    // Em paralelo, mas a falha só sobe depois das outras leituras: sessão vencida
    // continua caindo no aviso de sessão, como antes.
    const lojasPromise = loadLojasClienteRomaneio().then(
      carregadas => ({ lojas: carregadas.lojas, error: null as unknown }),
      (error: unknown) => ({ lojas: [] as LojaClienteRomaneio[], error }),
    )
    const [ds, bds, priceRows] = await Promise.all([
      sbGet('destinations','active=eq.true&order=name.asc'),
      sbGet('breads','active=eq.true&is_pj=eq.false&order=name.asc'),
      sbGet('product_prices','active=eq.true')
    ])
    const lojasResult = await lojasPromise
    if (lojasResult.error) throw lojasResult.error
    setDests(ds); setBreads(bds); setLojasCliente(lojasResult.lojas)
    const pm: Record<string,number> = {}
    priceRows.forEach((r:any) => { pm[r.product_id+'_'+r.destination_id] = r.unit_price })
    setPrices(pm)
    return { ds, bds }
  }, [])

  const loadPainel = useCallback(async (activePermissions: RomaneioPermissions = permissions) => {
    const date = todayKey()
    const roms = await sbGet('romaneios',`record_date=eq.${date}&order=created_at.desc&select=*,destinations(name,code)`)
    setRomaneios((roms as Romaneio[]).filter(rom => canSeeRomaneio(activePermissions, rom.destinations)))
  }, [permissions])

  // ── login ──────────────────────────────────────────────────────
  const enterRomaneio = async (activePermissions: RomaneioPermissions) => {
    setPermissions(activePermissions)
    setInitialLoadError('')
    showLoad('Carregando...')
    try {
      await loadBase()
      const managesRomaneio = canPerformRomaneioAction(activePermissions, 'manage')
      if (managesRomaneio) await loadAdminPainel()
      else await loadPainel(activePermissions)
      hideLoad()
      setScreen(managesRomaneio ? 'admin' : 'painel')
    } catch(e) { handleInitialLoadError(e) }
  }

  const goHome = () => {
    setPermissions([]); setScreen('login')
    authLogout(); router.push('/login')
  }

  // Auto-resolve: usa o usuário autenticado globalmente em vez do seletor interno.
  // Admins vão direto pro screen='admin'. Demais entram via doLogin no screen='painel'.
  useEffect(() => {
    const globalUser = getCurrentUser()
    if (!globalUser) { router.replace('/login'); return }
    let ativo = true
    ;(async () => {
      try {
        const activePermissions = await loadCurrentRomaneioPermissions()
        if (!ativo) return
        if (activePermissions.length > 0) {
          await enterRomaneio(activePermissions)
          if (!ativo) return
        } else router.replace(firstAllowedRoute(globalUser))
      } catch(e) {
        if (!ativo) return
        handleInitialLoadError(e)
      }
    })()
    return () => { ativo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router])

  // ── painel ──────────────────────────────────────────────────────
  const refreshPainel = async () => {
    showLoad('Atualizando...')
    try { await loadPainel(permissions) } catch(e) { showToastPS('Erro ao atualizar') }
    finally { hideLoad(); setScreen('painel') }
  }

  // ── detalhe ──────────────────────────────────────────────────────
  const openDetalhe = async (romId: string, printAfterLoad = false) => {
    showLoad('Carregando...')
    try {
      const [roms, items] = await Promise.all([
        sbGet('romaneios',`id=eq.${romId}&select=*,destinations(name,code)`),
        sbGet('romaneio_items',`romaneio_id=eq.${romId}&order=product_name.asc`)
      ])
      const rom = roms[0] as Romaneio | undefined
      const replacementRows = rom
        && segueRegrasDeCliente(lojasCliente, rom.destinations?.code, rom.record_date)
        && rom.record_date === todayKey()
        ? await loadOpenReplacementPendings(rom.destination_id, [rom.id])
        : []
      const plannedCompositions = rom ? await loadProductionCompositions(rom.record_date, rom.destinations?.code) : {}
      const detailOrders = rom && Object.keys(plannedCompositions).length
        ? await loadStoreOrders(rom.record_date, normalizeDestination(rom.destinations?.code).toLowerCase())
        : []
      const compositions = compositionsFollowingOrder(plannedCompositions, orderQuantitiesByBreadId(detailOrders))
      setDetailRom(rom ?? null)
      setDetailItems(items)
      setDetailCompositions(compositions)
      setDetailReplacementPendingQtys(pendingReplacementQuantitiesByProductId(replacementRows))
      setPrintAfterOpen(printAfterLoad)
      setScreen('detalhe')
    } catch(e) { showToastPS('Erro ao carregar') }
    finally { hideLoad() }
  }

  useEffect(() => {
    if (!printAfterOpen || screen !== 'detalhe' || !detailRom) return
    const timer = window.setTimeout(() => {
      window.print()
      setPrintAfterOpen(false)
    }, 150)
    return () => window.clearTimeout(timer)
  }, [detailItems.length, detailRom, printAfterOpen, screen])

  // ── criar ──────────────────────────────────────────────────────
  // O rascunho salvo traz só o que foi digitado; pedido, composição, viagens e
  // pendências são relidos, senão ele segue um pedido que já mudou. A loja que
  // não atualizar fica marcada e não fecha até atualizar.
  const refreshDraftOrders = async (destIds: string[], date: string) => {
    const round = criarRoundRef.current
    showLoad('Atualizando pedidos...')
    try {
      const results = await Promise.allSettled(destIds.map(destId => buildDraftForDest(destId, date)))
      // Data trocada ou romaneio reaberto no meio: a resposta é de outro rascunho.
      if (round !== criarRoundRef.current) return
      setCriarDrafts(prev => {
        const next = { ...prev }
        results.forEach((result, index) => {
          const current = next[destIds[index]]
          if (!current) return
          next[destIds[index]] = result.status === 'fulfilled'
            ? restoreRomaneioDraft(current, result.value)
            : { ...current, orderRefreshFailed: true }
        })
        return next
      })
    } finally { hideLoad() }
  }

  const openCriar = async () => {
    criarRoundRef.current += 1
    const saved = readDraftStorage()
    if (saved && Object.keys(saved.drafts).length > 0) {
      const firstDest = saved.activeDestId || Object.keys(saved.drafts)[0] || ''
      setCriarDate(saved.date)
      setCriarDrafts(saved.drafts)
      setCriarDestId(firstDest)
      setScreen('criar')
      showToastPS('Rascunho recuperado')
      await refreshDraftOrders(Object.keys(saved.drafts), saved.date)
      return
    }
    setCriarDate(todayKey())
    setCriarDestId('')
    setCriarDrafts({})
    setScreen('criar')
  }

  const buildDraftForDest = async (destId: string, date = criarDate): Promise<CriarDraft> => {
    const destinationCode = normalizeDestination(dests.find(destination => destination.id === destId)?.code)
    const [existing, orders, plannedCompositions, planWithoutOrder] = await Promise.all([
      sbGet('romaneios',`record_date=eq.${date}&destination_id=eq.${destId}&select=id,trip_number`),
      loadStoreOrders(date, destinationCode.toLowerCase()),
      loadProductionCompositions(date, destinationCode),
      loadPlanWithoutOrder(date, destinationCode),
    ])
    const existingRows = existing as RomaneioDraftExistingRow[]
    const regrasDeCliente = segueRegrasDeCliente(lojasCliente, destinationCode, date)
    const replacementRows = regrasDeCliente && date === todayKey()
      ? await loadOpenReplacementPendings(destId, existingRows.map(row => row.id))
      : []
    const previousItemRows = existingRows.length
      ? await sbGet('romaneio_items',`romaneio_id=in.(${existingRows.map(row => row.id).join(',')})&product_source=eq.bread&select=product_id,qty_sent`)
      : []
    const orderQtys = orderQuantitiesByBreadId(orders)
    // A composição só chega para a loja cujo pedido já foi gerado pelo
    // Planejamento (bug de 10/10: rascunho com pães da JA sem pedido mandou
    // separar pão que ninguém pediu nem assou). O pão novo vem do pedido, mesmo
    // editado depois; do Planejamento ficam congelado e sobra.
    const productionCompositions = compositionsFollowingOrder(plannedCompositions, orderQtys)
    const requestedQtys = romaneioRequestedQuantities(orderQtys, productionCompositions)
    const previouslySentQtys = sentQuantitiesByProductId(previousItemRows as RomaneioSentItemRow[])
    const replacementPendingQtys = pendingReplacementQuantitiesByProductId(replacementRows as RomaneioReplacementPendingRow[])
    let bds = breads
    const compositionIds = Object.keys(productionCompositions)
    const pendingIds = Object.keys(replacementPendingQtys)
    const ids = romaneioCandidateBreadIds(orders, compositionIds, pendingIds)
    if (ids.length) {
      const byOrder = await sbGet('breads',`id=in.(${ids.join(',')})&active=eq.true&is_pj=eq.false&order=name.asc`) as Bread[]
      if (byOrder.length) bds = byOrder
    }
    bds = filterPendingRomaneioBreads(bds, requestedQtys, previouslySentQtys, replacementPendingQtys)
    const opcoes = buildRomaneioProductOptions(bds, { ciabattaOnlyKg: regrasDeCliente })
    return {
      destId,
      breads: bds,
      qtys: replacementQuantitiesByOptionKey(opcoes, replacementPendingQtys),
      orderQtys: requestedQtys,
      previouslySentQtys,
      replacementPendingQtys,
      replacementWithoutOption: replacementsWithoutOption(opcoes, replacementRows as RomaneioReplacementPendingRow[]),
      productionCompositions,
      planWithoutOrder,
      extras: {},
      trip: nextRomaneioTripNumber(existingRows.map(row => row.trip_number)),
      obs: '',
      extraInput: '',
    }
  }

  const loadDraftForDest = async (destId: string) => {
    setCriarDraftErrors(prev => {
      if (!(destId in prev)) return prev
      const next = { ...prev }
      delete next[destId]
      return next
    })
    showLoad('Verificando viagens...')
    try {
      const draft = await buildDraftForDest(destId)
      setCriarDrafts(prev => ({ ...prev, [destId]: draft }))
    } catch(e) {
      setCriarDraftErrors(prev => ({ ...prev, [destId]: 'Não foi possível abrir o romaneio desta loja.' }))
      showToastPS('Erro')
    }
    finally { hideLoad() }
  }

  const onDestChange = async (destId: string) => {
    setCriarDestId(destId)
    setCatalogSearch('')
    setExtraUnit('un')
    if (!destId || criarDrafts[destId]) return
    await loadDraftForDest(destId)
  }

  const onCriarDateChange = (date: string) => {
    if (hasAnyDraftItems(criarDrafts) && !confirm('Trocar a data limpa os rascunhos abertos. Continuar?')) return
    criarRoundRef.current += 1
    setCriarDate(date)
    setCriarDestId('')
    setCriarDrafts({})
    writeDraftStorage(date, '', {})
  }

  const updateCriarDraft = (destId: string, updater: (draft: CriarDraft) => CriarDraft) => {
    setCriarDrafts(prev => {
      const current = prev[destId]
      if (!current) return prev
      return { ...prev, [destId]: updater(current) }
    })
  }

  const criarChangeQty = (id: string, delta: number) => {
    if (!criarDestId) return
    updateCriarDraft(criarDestId, draft => ({
      ...draft,
      qtys: { ...draft.qtys, [id]: normalizeRomaneioQty((draft.qtys[id] || 0) + delta) },
    }))
  }

  const setCriarQty = (id: string, value: string) => {
    if (!criarDestId) return
    const qty = normalizeRomaneioQty(parseRomaneioQty(value))
    updateCriarDraft(criarDestId, draft => ({ ...draft, qtys: { ...draft.qtys, [id]: qty } }))
  }

  const addCatalogBread = (bread: Bread) => {
    if (!criarDestId) return
    updateCriarDraft(criarDestId, draft => (
      draft.breads.some(b => b.id === bread.id)
        ? draft
        : { ...draft, breads: [...draft.breads, bread] }
    ))
    setCatalogSearch('')
    showToastPS('✅ '+bread.name+' adicionado')
  }

  const addExtra = () => {
    const draft = criarDrafts[criarDestId]
    if (!draft) return
    const rawName = draft.extraInput.trim()
    if (!rawName) return
    const name = labelRomaneioExtraName(rawName, extraUnit)
    const eid = slugExtra()
    updateCriarDraft(criarDestId, current => ({
      ...current,
      extras: { ...current.extras, [eid]: name },
      qtys: { ...current.qtys, [eid]: 0 },
      extraInput: '',
    }))
    setExtraUnit('un')
    showToastPS('✅ '+name+' adicionado')
  }
  const removeExtra = (eid: string) => {
    if (!criarDestId) return
    updateCriarDraft(criarDestId, draft => {
      const extras = { ...draft.extras }
      const qtys = { ...draft.qtys }
      delete extras[eid]
      delete qtys[eid]
      return { ...draft, extras, qtys }
    })
  }

  const saveCriarDrafts = () => {
    if (Object.keys(criarDrafts).length === 0) { showToastPS('Nenhum rascunho aberto'); return }
    writeDraftStorage(criarDate, criarDestId, criarDrafts)
    showToastPS('Rascunho salvo neste aparelho')
  }

  const fetchNextTripNumber = async (date: string, destId: string) => {
    const existing = await sbGet('romaneios',`record_date=eq.${date}&destination_id=eq.${destId}&select=trip_number`) as RomaneioTripRow[]
    return nextRomaneioTripNumber(existing.map(row => row.trip_number))
  }

  const saveRomaneio = async () => {
    const draft = criarDrafts[criarDestId]
    if (!draft) { showToastPS('Selecione uma loja'); return }
    if (draft.orderRefreshFailed) { showToastPS('⚠️ Atualize o pedido desta loja antes de fechar o romaneio'); return }
    const items = Object.entries(draft.qtys).filter(([,v])=>v>0)
    if (!items.length) { showToastPS('⚠️ Adicione ao menos um produto'); return }
    if (!criarDestId) { showToastPS('⚠️ Selecione o destino'); return }
    if (savingRomaneioRef.current) return
    savingRomaneioRef.current = true
    const criarDestCode = normalizeDestination(dests.find(destination => destination.id === criarDestId)?.code)
    const options = buildRomaneioProductOptions(draft.breads, { ciabattaOnlyKg: segueRegrasDeCliente(lojasCliente, criarDestCode, criarDate) })
    const optionByKey = new Map(options.map(option => [option.key, option]))
    const incompatibleDraftItem = items.find(([key]) => !key.startsWith('extra_') && !optionByKey.has(key))
    if (incompatibleDraftItem) {
      savingRomaneioRef.current = false
      showToastPS(`⚠️ Para a ${criarDestCode}, informe os produtos por peso em kg antes de fechar o romaneio`)
      return
    }
    const overweightItem = items.find(([key, quantity]) => {
      if (key.startsWith('extra_')) return exceedsRomaneioWeightLimit(draft.extras[key] || '', quantity)
      const option = optionByKey.get(key)
      return option && exceedsRomaneioWeightLimit(option.productName, quantity)
    })
    if (overweightItem) {
      savingRomaneioRef.current = false
      const key = overweightItem[0]
      const label = key.startsWith('extra_') ? draft.extras[key] : (optionByKey.get(key)?.displayName || 'produto')
      showToastPS(`Quantidade de ${label} acima do limite de 10 kg. Para 1.450 g, digite 1,450.`)
      return
    }
    showLoad('Fechando romaneio...')
    try {
      const insertHeader = (tripNumber: number) => sbPost('romaneios',[{
        record_date:criarDate, destination_id:criarDestId, trip_number:tripNumber,
        status:'separado', created_by:getCurrentUser()?.displayName || 'Usuário', obs:draft.obs||null
      }]) as Promise<{ id: string }[]>

      let tripNumber = await fetchNextTripNumber(criarDate, criarDestId)
      let rom: { id: string }[]
      try {
        rom = await insertHeader(tripNumber)
      } catch (headerErr) {
        if (!isUniqueViolation(headerErr)) throw headerErr
        tripNumber = await fetchNextTripNumber(criarDate, criarDestId)
        rom = await insertHeader(tripNumber)
      }
      const romId = rom[0].id
      const itemRows = items.map(([pid,qty]) => {
        const isExtra = pid.startsWith('extra_')
        const option = optionByKey.get(pid)
        const productId = isExtra ? pid : (option?.productId || pid)
        const name = isExtra ? draft.extras[pid] : (option?.productName || pid)
        const price = isExtra ? 0 : (prices[productId+'_'+criarDestId]||0)
        return { romaneio_id:romId, product_id:productId, product_source:isExtra?'extra':'bread', product_name:name, qty_sent:qty, unit_price:price, item_status:'pendente' }
      })
      try {
        await sbPost('romaneio_items', itemRows)
      } catch(itemErr) {
        try { await sbDel('romaneios',{id:romId}) } catch(_) {}
        throw itemErr
      }
      showToastPS(`✅ ${entregaLabel(tripNumber)} fechada!`)
      const nextDrafts = { ...criarDrafts }
      delete nextDrafts[criarDestId]
      const nextDest = Object.keys(nextDrafts)[0] || ''
      setCriarDrafts(nextDrafts)
      setCriarDestId(nextDest)
      writeDraftStorage(criarDate, nextDest, nextDrafts)
      await loadPainel()
      if (!nextDest) {
        if (canPerformRomaneioAction(permissions, 'manage')) {
          await loadAdminPainel()
          setScreen('admin')
        } else {
          setScreen('painel')
        }
      }
    } catch(e) {
      const msg = e instanceof Error ? e.message : 'Erro desconhecido'
      showToastPS('❌ Erro: '+(msg.length>100?msg.slice(0,100)+'...':msg), 5000)
    } finally {
      savingRomaneioRef.current = false
      hideLoad()
    }
  }

  // ── envio ──────────────────────────────────────────────────────
  const confirmEnvio = async () => {
    if (!envioRomId) return
    const romId = envioRomId
    setEnvioRomId(null)
    showLoad('Confirmando envio...')
    try {
      // Revalida o peso antes de enviar: um rascunho antigo pode ter sido
      // criado antes do bloqueio de 10 kg (gramas digitadas no campo de kg).
      const items = await sbGet('romaneio_items',`romaneio_id=eq.${romId}&select=product_name,qty_sent`) as Pick<RomItem,'product_name'|'qty_sent'>[]
      const overweight = items.find(it =>
        isWeightControlledRomaneioProduct(it.product_name) && (Number(it.qty_sent)||0) > ROMANEIO_WEIGHT_LIMIT_KG)
      if (overweight) {
        showToastPS(`Quantidade de ${overweight.product_name} acima do limite de 10 kg. Exclua e refaça o romaneio com o peso em kg (para 1.450 g, digite 1,450).`, 6000)
        return
      }
      await supabaseRestFetch('rpc/confirm_romaneio_departure', {
        method: 'POST',
        body: JSON.stringify({ p_romaneio_id: romId }),
      })
      showToastPS('✅ Romaneio marcado como enviado!')
      await loadPainel()
    } catch(e) { showToastPS('❌ Erro') }
    finally { hideLoad() }
  }

  // ── conferencia ──────────────────────────────────────────────────
  const openConferencia = async (romId: string) => {
    setConfRomId(romId)
    showLoad('Carregando romaneio...')
    try {
      const [roms, items] = await Promise.all([
        sbGet('romaneios',`id=eq.${romId}&select=*,destinations(name,code)`),
        sbGet('romaneio_items',`romaneio_id=eq.${romId}&order=product_name.asc`)
      ])
      setConfRom(roms[0]); setConfItems(items)
      const data: Record<string,ConfEntry> = {}
      items.forEach((it:RomItem) => {
        data[it.id] = { rec:it.qty_sent, acc:it.qty_sent, motivo:'', itemObs:'', refused:false, refuseReason:'' }
      })
      setConfData(data)
      setScreen('conferencia')
    } catch(e) { showToastPS('Erro ao carregar') }
    finally { hideLoad() }
  }

  const updateConf = (id:string, field:keyof ConfEntry, val:any) => {
    setConfData(prev => ({ ...prev, [id]: {...prev[id],[field]:val} }))
  }

  const recusarItem = (id:string) => {
    setConfData(prev => ({ ...prev, [id]: {...prev[id],refused:true,rec:0,acc:0} }))
  }
  const desfazerRecusa = (id:string, qtySent:number) => {
    setConfData(prev => ({ ...prev, [id]: {...prev[id],refused:false,rec:qtySent,acc:qtySent,refuseReason:''} }))
  }

  // "Confira recebido e aceito" servia para seis causas diferentes, entao quem
  // digitava o numero no campo de baixo nao tinha como saber o que a tela
  // queria. Foi a queixa da Marselle em 26/08: romaneio de 10, chegaram 11.
  const mensagemDaConferencia = (v: RomaneioConferenceVerdict) => {
    if (v.problem === 'acima-do-limite-de-peso') {
      return `Quantidade de ${v.productName} acima do limite de 10 kg. Para 1.450 g, digite 1,450.`
    }
    if (v.problem === 'aceito-maior-que-recebido') {
      return `Em ${v.productName} voce aceitou ${formatRomaneioQty(Number(v.accepted))} mas recebeu `
        + `${formatRomaneioQty(Number(v.received))}. Se chegou mais do que o romaneio pedia, `
        + `corrija primeiro o campo Recebido.`
    }
    if (v.problem === 'numero-negativo') {
      return `Quantidade negativa em ${v.productName}. Use zero e o motivo para item nao recebido.`
    }
    return `Falta digitar recebido e aceito de ${v.productName} antes de fechar.`
  }

  const saveConferencia = async () => {
    if (!confRomId || confItems.length === 0) {
      showToastPS('Carregue os itens do romaneio antes de salvar a conferência.')
      return
    }
    // A regra mora em src/lib/romaneioConference.ts para poder ser exercitada
    // sem navegador. Chamar de la e o que faz o teste valer: copia da regra em
    // dois lugares e teste que prova a copia.
    const veredito = validateRomaneioConference(confItems.map(item => {
      const conference = confData[item.id]
      return {
        productName: item.product_name,
        received: conference ? conference.rec : Number.NaN,
        accepted: conference ? conference.acc : Number.NaN,
        weightControlled: isWeightControlledRomaneioProduct(item.product_name),
      }
    }))
    if (!veredito.ok) {
      showToastPS(mensagemDaConferencia(veredito))
      return
    }
    showLoad('Salvando conferência...')
    try {
      const items = confItems.map(it => {
        const cd = confData[it.id]
        const motivo = cd.refused ? ('Recusado: '+cd.refuseReason) : cd.motivo
        return {
          id: it.id,
          qty_received: cd.rec,
          qty_accepted: cd.acc,
          divergence_reason: motivo || null,
          obs: cd.itemObs || null,
        }
      })
      const response = await supabaseRestFetch('rpc/confirm_romaneio_receipt', {
        method: 'POST',
        body: JSON.stringify({ p_romaneio_id: confRomId, p_items: items }),
      })
      const result = await response.json() as string
      const hasDiverg = result === 'com_divergencia'
      showToastPS(hasDiverg?'⚠️ Conferência salva com divergência':'✅ Conferência confirmada!')
      await loadPainel()
      setScreen('painel')
    } catch(e) { showToastPS('❌ Erro ao salvar') }
    finally { hideLoad() }
  }

  // ── admin ──────────────────────────────────────────────────────
  const loadAdminPainel = useCallback(async () => {
    const date = todayKey()
    const roms = await sbGet('romaneios',`record_date=eq.${date}&order=created_at.desc&select=*,destinations(name,code)`)
    setAdminRoms(roms)
    setAdminTab('painel-adm')
  }, [])

  const loadDiverg = async () => {
    const items = await sbGet('romaneio_items',`item_status=eq.divergencia&select=*,romaneios(record_date,trip_number,destinations(name,code))&order=created_at.desc`)
    setDivergItems(items)
    setAdminTab('divergencias')
  }

  const deleteRomaneio = async (romId: string) => {
    if (!confirm('Deletar este romaneio e todos os seus itens?')) return
    showLoad('Deletando...')
    try {
      await sbDel('romaneio_items',{romaneio_id:romId})
      await sbDel('romaneios',{id:romId})
      showToastPS('🗑 Deletado')
      await loadAdminPainel()
    } catch(e) { showToastPS('❌ Erro') }
    finally { hideLoad() }
  }

  const aprovarDiverg = async (romId: string) => {
    showLoad('Aprovando...')
    try {
      await supabaseRestFetch('rpc/approve_romaneio_divergence', {
        method: 'POST',
        body: JSON.stringify({ p_romaneio_id: romId, p_item_id: null }),
      })
      showToastPS('✅ Divergências aprovadas')
      await loadPainel()
      setScreen('painel')
    } catch(e) { showToastPS('❌ Erro') }
    finally { hideLoad() }
  }

  const aprovarItem = async (itemId: string) => {
    showLoad('Aprovando...')
    try {
      await supabaseRestFetch('rpc/approve_romaneio_divergence', {
        method: 'POST',
        body: JSON.stringify({ p_romaneio_id: null, p_item_id: itemId }),
      })
      showToastPS('✅ Item aprovado')
      await loadDiverg()
    } catch(e) { showToastPS('❌ Erro') }
    finally { hideLoad() }
  }

  // ── derived ──────────────────────────────────────────────────────
  const activeDraft = criarDestId ? criarDrafts[criarDestId] : undefined
  const activeDestinationIsCliente = segueRegrasDeCliente(lojasCliente, dests.find(destination => destination.id === criarDestId)?.code, criarDate)
  const activeOptions = activeDraft ? buildRomaneioProductOptions(activeDraft.breads, { ciabattaOnlyKg: activeDestinationIsCliente }) : []
  const catalogCandidates = activeDraft ? filterCatalogBreadsForSearch(breads, activeDraft.breads.map(b => b.id), catalogSearch) : []
  const criarTotalItems = activeDraft ? Object.values(activeDraft.qtys).filter(v=>v>0).length : 0
  const criarTotalQtyLabel = activeDraft ? formatDraftTotal(activeDraft.qtys, activeOptions) : '0 un'
  const criarDraftCount = Object.keys(criarDrafts).length
  const activeEmptyDraftReason = activeDraft ? romaneioEmptyDraftReason({
    productCount: activeOptions.length,
    extraCount: Object.keys(activeDraft.extras).length,
    orderQuantities: activeDraft.orderQtys,
  }) : null
  const activeDestError = criarDestId ? criarDraftErrors[criarDestId] : undefined
  const userDisplay = getCurrentUser()?.displayName || 'Usuário'
  const userColor = canPerformRomaneioAction(permissions, 'manage') ? '#2A2018' : '#8E4E22'
  const canAny = (action: RomaneioAction) =>
    canPerformRomaneioAction(permissions, action)
    || ['JC', 'JA', 'EX'].some(code => canPerformRomaneioAction(permissions, action, code))

  // ── Render: shell helpers ──────────────────────────────────────
  const Header = ({ subtitle, onBack }: { subtitle?: string; onBack?: () => void }) => (
    <header className="ps-header">
      <div className="ps-wordmark">
        {onBack && (
          <button className="ps-iconbtn" onClick={onBack} aria-label="Voltar">
            <ChevronLeft size={20}/>
          </button>
        )}
        <div className="ps-mark">P</div>
        <div className="ps-brand">
          <b>Romaneios</b>
          {subtitle && <span>{subtitle}</span>}
        </div>
      </div>
      <div className="ps-userchip">
        <div className="ps-avatar" style={{background: userColor}}>{userDisplay.charAt(0).toUpperCase()}</div>
        <b>{userDisplay}</b>
      </div>
    </header>
  )

  // ── Render ──────────────────────────────────────────────────────
  return (
    <>
      {/* TOAST */}

      {/* LOADING overlay */}
      {loading && (
        <div className="ps-loading-overlay">
          <div className="ps-spinner"/>
          <p>{loadingMsg}</p>
        </div>
      )}

      {/* ENVIO CONFIRM MODAL */}
      {envioRomId && (
        <div className="ps-sheet-overlay" onClick={e=>{if(e.target===e.currentTarget)setEnvioRomId(null)}}>
          <div className="ps-sheet confirm">
            <div className="ps-sheet-grab"/>
            <h3>Confirmar Envio</h3>
            <p>Confirmar que o romaneio foi enviado para a loja?</p>
            <div className="actions">
              <button className="ps-btn primary" onClick={confirmEnvio}>
                <Truck size={16}/> Confirmar Envio
              </button>
              <button className="ps-btn ghost" onClick={()=>setEnvioRomId(null)}>Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {/* INIT / LOGIN (auto-resolvido pela sessão global; seletor interno removido) */}
      {(screen==='init' || screen==='login') && initialLoadError && (
        <div className="ps-canvas">
          <div className="ps-shell">
            <div className="ps-empty" style={{margin:24}}>
              <AlertTriangle size={30} style={{display:'block',margin:'0 auto 8px'}}/>
              <p>{initialLoadError}</p>
              <button className="ps-btn primary" onClick={() => window.location.reload()}>Tentar novamente</button>
            </div>
          </div>
        </div>
      )}
      {(screen==='init' || screen==='login') && !initialLoadError && (
        <div className="ps-loading">
          <div className="ps-spinner"/>
          <p>Carregando...</p>
        </div>
      )}

      {/* PAINEL */}
      {screen==='painel' && (
        <div className="ps-canvas">
          <div className="ps-shell">
            <Header subtitle={`Hoje · ${formatDateBR(todayKey())}`}/>
            <div className="ps-scroll ps-pad">
              {canAny('create') && (
                <button className="ps-btn primary block" style={{marginTop:16}} onClick={openCriar}>
                  <Plus size={18}/> Novo Romaneio
                </button>
              )}

              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',margin:'18px 0 12px'}}>
                <div className="ps-label" style={{margin:0}}>Hoje · {formatDateBR(todayKey())}</div>
                <button className="ps-btn ghost sm" onClick={refreshPainel}>
                  <RotateCw size={14}/> Atualizar
                </button>
              </div>

              {romaneios.length===0 ? (
                <div className="ps-empty">
                  <Package size={36} style={{display:'block',margin:'0 auto 8px',opacity:.4}}/>
                  Nenhum romaneio hoje.
                </div>
              ) : (
                <div style={{display:'flex',flexDirection:'column',gap:12}}>
                  {romaneios.map(r=>(
                    <div key={r.id} className="ps-card">
                      <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:10}}>
                        <div style={{flex:1,minWidth:0}}>
                          <div className="ps-pname">{r.destinations?.name} · Viagem {r.trip_number}</div>
                          <div className="ps-card-meta" style={{textAlign:'left',marginTop:4}}>
                            Criado por {r.created_by}{r.created_at ? ` às ${fmtTime(r.created_at)}` : ''}
                            {r.sent_at&&` · Saiu ${fmtDateTime(r.sent_at)}`}
                            {r.confirmed_at&&` · Conf. ${fmtDateTime(r.confirmed_at)}`}
                          </div>
                        </div>
                        <span className={`ps-status ${r.status}`}>{statusLabel(r.status)}</span>
                      </div>
                      {r.obs && <div style={{fontSize:12,color:'var(--ink-soft)'}}>{r.obs}</div>}
                      <div className="ps-item-actions">
                        <button className="ps-btn ghost sm" onClick={()=>openDetalhe(r.id)}>
                          <Eye size={14}/> Ver itens
                        </button>
                        <button className="ps-btn info sm" onClick={()=>openDetalhe(r.id, true)}>
                          <Printer size={14}/> Imprimir
                        </button>
                        {canPerformRomaneioAction(permissions, 'send', r.destinations?.code)&&r.status==='separado'&&(
                          <button className="ps-btn info sm" onClick={()=>setEnvioRomId(r.id)}>
                            <Truck size={14}/> Marcar Enviado
                          </button>
                        )}
                        {canPerformRomaneioAction(permissions, 'receive', r.destinations?.code)&&r.status==='enviado'&&(
                          <button className="ps-btn success sm" onClick={()=>openConferencia(r.id)}>
                            <CheckCheck size={14}/> Conferir chegada
                          </button>
                        )}
                        {canPerformRomaneioAction(permissions, 'approve', r.destinations?.code)&&r.status==='com_divergencia'&&(
                          <button className="ps-btn success sm" onClick={()=>aprovarDiverg(r.id)}>
                            <Check size={14}/> Aprovar diverg.
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DETALHE */}
      {screen==='detalhe' && detailRom && (
        <>
        <div className="ps-canvas">
          <div className="ps-shell">
            <Header onBack={()=>setScreen('painel')} subtitle={statusLabel(detailRom.status)}/>
            <div className="ps-scroll ps-pad">
              <div className="ps-card" style={{marginTop:16}}>
                <div className="ps-pname">{detailRom.destinations?.name} · Viagem {detailRom.trip_number}</div>
                <div className="ps-card-meta" style={{textAlign:'left'}}>
                  Data: {formatDateBR(detailRom.record_date)} · Criado por: {detailRom.created_by}{detailRom.created_at ? ` às ${fmtTime(detailRom.created_at)}` : ''}
                  {detailRom.sent_at && <><br/>Enviado por {detailRom.sent_by} em {fmtDateTime(detailRom.sent_at)}</>}
                  {detailRom.confirmed_at && <><br/>Conferido por {detailRom.confirmed_by} em {fmtDateTime(detailRom.confirmed_at)}</>}
                </div>
                {detailRom.obs && <div style={{fontSize:13,color:'var(--ink-soft)',marginTop:4}}>{detailRom.obs}</div>}
                <span className={`ps-status ${detailRom.status}`} style={{alignSelf:'flex-start'}}>{statusLabel(detailRom.status)}</span>
              </div>

              <button className="ps-btn info block no-print" style={{marginTop:14}} onClick={()=>window.print()}>
                <Printer size={16}/> Imprimir romaneio
              </button>

              <div className="ps-label" style={{marginTop:20}}>Itens</div>
              {detailItems.length===0 && <div className="ps-empty">Nenhum item.</div>}
              <div style={{display:'flex',flexDirection:'column',gap:10}}>
                {detailItems.map(it=>{
                  const productionComposition = detailCompositions[it.product_id]
                  const replacementPendingQty = it.product_source === 'bread'
                    ? detailReplacementPendingQtys[it.product_id] || 0
                    : 0
                  return (
                    <div key={it.id} className="ps-item">
                      <div className="ps-item-head">
                        <div className="ps-item-name">{it.product_name}</div>
                        <span className={`ps-status ${it.item_status||'pendente'}`}>{it.item_status||'pendente'}</span>
                      </div>
                      <div className="ps-item-meta">
                        <span>Enviado: <b>{it.qty_sent}</b></span>
                        {it.qty_received!=null && <span>Recebido: <b>{it.qty_received}</b></span>}
                        {it.qty_accepted!=null && <span>Aceito: <b>{it.qty_accepted}</b></span>}
                      </div>
                      {productionComposition && (
                        <div style={{marginTop:6,padding:'8px 10px',borderRadius:12,background:'rgba(142, 78, 34, 0.08)',color:'var(--ink-soft)',fontSize:12,fontWeight:700,lineHeight:1.45}}>
                          {compositionLabel(productionComposition, '')}
                        </div>
                      )}
                      {replacementPendingQty > 0 && (
                        <div style={{display:'flex',alignItems:'center',gap:6,marginTop:6,padding:'8px 10px',borderRadius:12,background:'rgba(164, 55, 55, 0.10)',color:'var(--berry)',fontSize:13,fontWeight:800,lineHeight:1.35}}>
                          <AlertTriangle size={14}/>
                          <span>Reposição pendente: +{formatRomaneioQty(replacementPendingQty)}</span>
                        </div>
                      )}
                      {it.divergence_reason && (
                        <div style={{fontSize:12,color:'var(--berry)',fontWeight:600}}>
                          <AlertTriangle size={12} style={{verticalAlign:-2,marginRight:4}}/>
                          {it.divergence_reason}
                        </div>
                      )}
                      {it.obs && <div style={{fontSize:12,color:'var(--ink-soft)'}}>{it.obs}</div>}
                    </div>
                  )
                })}
              </div>

              {canPerformRomaneioAction(permissions, 'approve', detailRom.destinations?.code) && detailRom.status==='com_divergencia' && (
                <button className="ps-btn primary block" style={{marginTop:18}} onClick={()=>aprovarDiverg(detailRom.id)}>
                  <Check size={16}/> Aprovar divergências
                </button>
              )}
            </div>
          </div>
        </div>
        <RomaneioPrint rom={detailRom} items={detailItems} compositions={detailCompositions} lojasCliente={lojasCliente}/>
        </>
      )}

      {/* CRIAR */}
      {screen==='criar' && (
        <div className="ps-canvas">
          <div className="ps-shell">
            <Header onBack={()=>setScreen(canPerformRomaneioAction(permissions, 'manage') ? 'admin' : 'painel')} subtitle="Novo romaneio"/>
            <div className="ps-scroll ps-pad">
              <div className="ps-label" style={{marginTop:16}}>Data</div>
              <input type="date" value={criarDate} className="ps-input" style={{width:'100%'}}
                onChange={e=>onCriarDateChange(e.target.value)}/>

              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:10,marginTop:14}}>
                <div className="ps-label" style={{margin:0}}>Lojas</div>
                <button className="ps-btn ghost sm" onClick={saveCriarDrafts} disabled={criarDraftCount===0}>
                  <Save size={14}/> Salvar rascunho
                </button>
              </div>
              <div className="ps-tabs" role="tablist" style={{marginTop:8, overflowX:'auto'}}>
                {dests.filter(d => canPerformRomaneioAction(permissions, 'create', d.code)).map(d=>{
                  const draft = criarDrafts[d.id]
                  const hasItems = draftHasItems(draft)
                  return (
                    <button key={d.id} className="ps-tab" role="tab" aria-selected={criarDestId===d.id} onClick={()=>onDestChange(d.id)}>
                      {d.name}{hasItems ? ' •' : ''}
                    </button>
                  )
                })}
              </div>

              {!activeDraft && activeDestError && (
                <div className="ps-empty" style={{marginTop:14}}>
                  <AlertTriangle size={30} style={{display:'block',margin:'0 auto 8px'}}/>
                  <p>{activeDestError}</p>
                  <p>Verifique a internet e toque em Tentar de novo. Nada do que você já digitou em outras lojas foi perdido.</p>
                  <button className="ps-btn primary" onClick={() => loadDraftForDest(criarDestId)}>Tentar de novo</button>
                </div>
              )}

              {!activeDraft && !activeDestError && (
                <div className="ps-empty" style={{marginTop:14}}>
                  Selecione uma loja para abrir o romaneio.
                </div>
              )}

              {activeDraft && (
                <div className="ps-banner honey" style={{marginTop:14}}>
                  <span>{entregaLabel(activeDraft.trip)} para {dests.find(d=>d.id===criarDestId)?.name || 'esta loja'}</span>
                </div>
              )}

              {activeDraft?.orderRefreshFailed && (
                <div className="ps-banner crust" role="alert" style={{justifyContent:'flex-start',alignItems:'flex-start',flexWrap:'wrap',gap:8}}>
                  <AlertTriangle size={18} style={{flexShrink:0,marginTop:1}}/>
                  <span style={{fontWeight:500,lineHeight:1.4,flex:'1 1 200px'}}>
                    <b>Não foi possível atualizar o pedido desta loja.</b>{' '}
                    As metas abaixo podem estar antigas; o romaneio só fecha depois de atualizar. O que já foi digitado continua aqui.
                  </span>
                  <button className="ps-btn ghost sm" onClick={()=>void refreshDraftOrders([criarDestId], criarDate)}>
                    <RotateCw size={14}/> Tentar de novo
                  </button>
                </div>
              )}

              {activeDraft?.planWithoutOrder && (
                <div className="ps-banner crust" role="note" style={{justifyContent:'flex-start',alignItems:'flex-start',flexWrap:'nowrap'}}>
                  <AlertTriangle size={18} style={{flexShrink:0,marginTop:1}}/>
                  <span style={{fontWeight:500,lineHeight:1.4}}>
                    <b>O Planejamento tem pão para esta loja que não virou pedido.</b>{' '}
                    Esse pão não entrou no Forno nem na Geolar, e o Romaneio mostra só o que virou pedido. Antes de mandar pão a mais, confirme com o administrador; se precisar, adicione pela busca do catálogo abaixo.
                  </span>
                </div>
              )}

              {activeDraft && (
                <>
                  <div className="ps-label">Produtos</div>
                  <div style={{display:'flex',flexDirection:'column',gap:10}}>
                    {activeOptions.map(option=>{
                      const qty = activeDraft.qtys[option.key]||0
                      const productionComposition = activeDraft.productionCompositions?.[option.productId]
                      const orderQty = activeDraft.orderQtys?.[option.productId] || 0
                      const previouslySentQty = activeDraft.previouslySentQtys?.[option.productId] || 0
                      const replacementPendingQty = activeDraft.replacementPendingQtys?.[option.productId] || 0
                      const progressQty = previouslySentQty + qty
                      const excessQty = romaneioExcessOverRequestedQty({
                        ordered: orderQty,
                        previouslySent: previouslySentQty,
                        pendingReplacement: replacementPendingQty,
                        currentSent: qty,
                      })
                      return (
                        <div key={option.key} className={`ps-card ${qty>0?'active':''}`} style={replacementPendingQty > 0 ? {borderColor:'var(--berry)',boxShadow:'0 0 0 1px rgba(164, 55, 55, 0.18)'} : undefined}>
                          <div className="ps-card-head">
                            <div style={{display:'flex',alignItems:'baseline',gap:8,flexWrap:'wrap'}}>
                              <div className="ps-pname">{option.displayName}</div>
                              {orderQty > 0 && <span style={{fontSize:13,fontWeight:700,color:'var(--ink-soft)'}}>{romaneioOrderProgressLabel(orderQty, progressQty)}</span>}
                            </div>
                            <span className="ps-store-chip" style={{alignSelf:'flex-start',background:'var(--line-soft)',color:'var(--ink-soft)'}}>{option.unit}</span>
                          </div>
                          {replacementPendingQty > 0 && (
                            <div style={{display:'flex',alignItems:'center',gap:6,marginTop:8,padding:'8px 10px',borderRadius:12,background:'rgba(164, 55, 55, 0.10)',color:'var(--berry)',fontSize:13,fontWeight:800,lineHeight:1.35}}>
                              <AlertTriangle size={14}/>
                              <span>Reposição pendente: +{formatRomaneioQty(replacementPendingQty)} {option.unit}</span>
                            </div>
                          )}
                          {productionComposition && (
                            <div style={{marginTop:8,padding:'8px 10px',borderRadius:12,background:'rgba(142, 78, 34, 0.08)',color:'var(--ink-soft)',fontSize:12,fontWeight:700,lineHeight:1.45}}>
                              {compositionLabel(productionComposition, option.unit)}
                            </div>
                          )}
                          {romaneioOrderDiffersFromPlan(productionComposition) && (
                            <div role="note" style={{display:'flex',alignItems:'center',gap:6,marginTop:8,padding:'8px 10px',borderRadius:12,background:'rgba(178, 103, 40, 0.12)',color:'#8E4E22',fontSize:12,fontWeight:700,lineHeight:1.35}}>
                              <AlertTriangle size={13}/>
                              <span>Pedido diferente do Planejamento: pão novo planejado {formatRomaneioQty(productionComposition.plannedNewQuantity)} {option.unit}.</span>
                            </div>
                          )}
                          <div className="ps-stepper">
                            <button className="ps-step" onClick={()=>criarChangeQty(option.key,-option.step)} disabled={qty<=0} aria-label="Diminuir">
                              <span style={{fontSize:20,fontWeight:700}}>−</span>
                            </button>
                            <RomaneioQuantityInput
                              className={`ps-qty ${qty===0?'zero':''}`}
                              value={qty}
                              allowDecimal={option.allowDecimal}
                              onValueChange={value=>setCriarQty(option.key, String(value))}
                            />
                            <button className="ps-step" onClick={()=>criarChangeQty(option.key,option.step)} aria-label="Aumentar">
                              <span style={{fontSize:20,fontWeight:700}}>+</span>
                            </button>
                          </div>
                          {excessQty > 0 && (
                            <div style={{display:'flex',alignItems:'center',gap:6,marginTop:8,padding:'8px 10px',borderRadius:12,background:'rgba(178, 103, 40, 0.12)',color:'#8E4E22',fontSize:12,fontWeight:700,lineHeight:1.35}}>
                              <AlertTriangle size={13}/>
                              <span>Enviando {formatRomaneioQty(excessQty)} {option.unit} acima do pedido + pendência. Pode seguir se foi pedido extra da EX.</span>
                            </div>
                          )}
                          {isWeightControlledRomaneioProduct(option.productName) && (
                            <div style={{fontSize:12,color:'var(--ink-soft)',marginTop:8,lineHeight:1.4}}>
                              Peso enviado em kg. Ex.: <b>1,450</b> = 1.450 g. Máximo: 10 kg.
                              {qty > 0 && <div style={{fontWeight:700,color:'var(--ps-ink)'}}>{formatRomaneioQty(qty)} kg = {formatRomaneioWeightInGrams(qty)} g</div>}
                            </div>
                          )}
                        </div>
                      )
                    })}

                    {/* Extras */}
                    {Object.entries(activeDraft.extras).map(([eid,name])=>{
                      const qty = activeDraft.qtys[eid]||0
                      const isWeightExtra = isWeightControlledRomaneioProduct(name)
                      const step = isWeightExtra ? 0.1 : 1
                      return (
                        <div key={eid} className={`ps-card ${qty>0?'active':''}`}>
                          <div className="ps-card-head" style={{flexDirection:'row',alignItems:'flex-start',gap:8,justifyContent:'space-between'}}>
                            <div className="ps-pname" style={{fontStyle:'italic'}}>
                              {name} <span style={{fontSize:11,color:'var(--ink-faint)',fontStyle:'normal'}}>(especial)</span>
                            </div>
                            <button onClick={()=>removeExtra(eid)} className="ps-iconbtn" style={{width:30,height:30,fontSize:14}} aria-label="Remover">
                              <X size={14}/>
                            </button>
                          </div>
                          <div className="ps-stepper">
                            <button className="ps-step" onClick={()=>criarChangeQty(eid,-step)} disabled={qty<=0} aria-label="Diminuir">
                              <span style={{fontSize:20,fontWeight:700}}>−</span>
                            </button>
                            <RomaneioQuantityInput
                              className={`ps-qty ${qty===0?'zero':''}`}
                              value={qty}
                              allowDecimal={isWeightExtra}
                              onValueChange={value=>setCriarQty(eid, String(value))}
                            />
                            <button className="ps-step" onClick={()=>criarChangeQty(eid,step)} aria-label="Aumentar">
                              <span style={{fontSize:20,fontWeight:700}}>+</span>
                            </button>
                          </div>
                          {isWeightExtra && (
                            <div style={{fontSize:12,color:'var(--ink-soft)',marginTop:8,lineHeight:1.4}}>
                              Peso enviado em kg. Ex.: <b>1,450</b> = 1.450 g. Máximo: 10 kg.
                              {qty > 0 && <div style={{fontWeight:700,color:'var(--ps-ink)'}}>{formatRomaneioQty(qty)} kg = {formatRomaneioWeightInGrams(qty)} g</div>}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>

                  {/* Hoje só 'tudo-enviado' aparece de verdade: quando a loja não
                      pediu nada, buildDraftForDest cai no catálogo inteiro e a lista
                      nunca fica vazia (lessons.md 2026-07-20). O outro texto fica de
                      guarda para o dia em que esse atalho mudar — melhor um ramo sem
                      uso que uma mensagem mentindo para quem está separando. */}
                  {!!activeDraft.replacementWithoutOption?.length && (
                    <div className="ps-warning" role="alert" style={{marginTop:10}}>
                      Reposição pendente que não entra neste romaneio: {activeDraft.replacementWithoutOption
                        .map(item => `${item.productName} (${item.quantity.toLocaleString('pt-BR')})`).join(', ')}.
                      O produto não está entre os pães ativos do cadastro; peça a quem cuida do cadastro para conferir.
                    </div>
                  )}

                  {activeEmptyDraftReason && (
                    <div className="ps-empty" style={{marginTop:10}}>
                      {activeEmptyDraftReason === 'sem-pedido' ? (
                        <>
                          <p><b>Esta loja não tem pedido para hoje.</b></p>
                          <p>Nada a separar por enquanto. Se precisar mandar algo mesmo assim, use a busca do catálogo logo abaixo.</p>
                        </>
                      ) : (
                        <>
                          <p><b>Tudo que esta loja pediu hoje já saiu nas viagens anteriores.</b></p>
                          <p>Não há saldo pendente. Se precisar mandar algo a mais, use a busca do catálogo logo abaixo.</p>
                        </>
                      )}
                    </div>
                  )}

                  {/* Buscar produto no catálogo */}
                  <div style={{marginTop:18,paddingTop:14,borderTop:'1px dashed var(--ps-line)'}}>
                    <div className="ps-label" style={{marginTop:0}}>+ Adicionar produto do catálogo</div>
                    <input className="ps-input" style={{width:'100%'}}
                      placeholder="Buscar pão cadastrado (ex.: ciabatta)..." value={catalogSearch}
                      onChange={e=>setCatalogSearch(e.target.value)}/>
                    {catalogSearch.trim() && (
                      <div style={{display:'flex',flexDirection:'column',gap:6,marginTop:8}}>
                        {catalogCandidates.length===0 ? (
                          <div style={{fontSize:13,color:'var(--ink-soft)',lineHeight:1.4}}>
                            Nada novo com esse nome — pode já estar na lista acima. Se for um pão que ainda não existe, use “Pão especial / avulso” abaixo.
                          </div>
                        ) : catalogCandidates.map(bread=>(
                          <button key={bread.id} className="ps-btn ghost" style={{justifyContent:'space-between',width:'100%'}}
                            onClick={()=>addCatalogBread(bread)}>
                            <span>{bread.name}</span>
                            <Plus size={14}/>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Add extra */}
                  <div style={{marginTop:18,paddingTop:14,borderTop:'1px dashed var(--ps-line)'}}>
                    <div className="ps-label" style={{marginTop:0}}>+ Pão especial / avulso</div>
                    <div style={{display:'flex',gap:6,marginBottom:8}}>
                      <button className={`ps-btn ${extraUnit==='un'?'':'ghost'}`} style={{flex:1}} onClick={()=>setExtraUnit('un')}>Por unidade</button>
                      <button className={`ps-btn ${extraUnit==='kg'?'':'ghost'}`} style={{flex:1}} onClick={()=>setExtraUnit('kg')}>Por peso (kg)</button>
                    </div>
                    <div style={{display:'flex',gap:8,alignItems:'center'}}>
                      <input className="ps-input" style={{flex:1}}
                        placeholder={extraUnit==='kg'?'Nome do pão (em kg)...':'Nome do pão...'} value={activeDraft.extraInput}
                        onChange={e=>updateCriarDraft(criarDestId, draft => ({ ...draft, extraInput: e.target.value }))}
                        onKeyDown={e=>e.key==='Enter'&&addExtra()}/>
                      <button className="ps-btn" onClick={addExtra}>
                        <Plus size={14}/> Adicionar
                      </button>
                    </div>
                  </div>

                  <div style={{marginTop:16}}>
                    <div className="ps-label" style={{marginTop:0}}>Observações</div>
                    <textarea className="ps-textarea" placeholder="Observações sobre o romaneio..."
                      value={activeDraft.obs} onChange={e=>updateCriarDraft(criarDestId, draft => ({ ...draft, obs: e.target.value }))}/>
                  </div>
                </>
              )}
            </div>

            {/* Total bar fixa */}
            {activeDraft && (
              <div className="ps-totalbar">
                <div className="ps-total-num">
                  <b>{criarTotalItems}</b>
                  <span>produtos · {criarTotalQtyLabel}</span>
                </div>
                <div style={{display:'flex',gap:8,alignItems:'center'}}>
                  <button className="ps-btn ghost" onClick={saveCriarDrafts}>
                    <Save size={15}/> Salvar
                  </button>
                  <button className="ps-save" onClick={saveRomaneio} disabled={!criarTotalItems || loading}>
                    <Check size={16}/> Fechar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CONFERENCIA */}
      {screen==='conferencia' && confRom && (
        <div className="ps-canvas">
          <div className="ps-shell">
            <Header onBack={()=>setScreen('painel')} subtitle="Conferência"/>
            <div className="ps-scroll ps-pad">
              <div className="ps-card" style={{marginTop:16}}>
                <div className="ps-pname">{confRom.destinations?.name} · Viagem {confRom.trip_number}</div>
                <div className="ps-card-meta" style={{textAlign:'left'}}>
                  Enviado por {confRom.sent_by||'?'} em {fmtDateTime(confRom.sent_at)}
                </div>
              </div>

              <div className="ps-label">Confirme o que chegou ({confItems.length} itens)</div>
              <div style={{display:'flex',flexDirection:'column',gap:12}}>
                {confItems.map(it=>{
                  const cd = confData[it.id]
                  if (!cd) return null
                  const isWeightItem = isWeightControlledRomaneioProduct(it.product_name)
                  const hasDiverg = cd.rec!==it.qty_sent || cd.acc!==cd.rec
                  return (
                    <div key={it.id} className="ps-card">
                      <div className="ps-card-head" style={{flexDirection:'row',justifyContent:'space-between',alignItems:'flex-start',gap:10}}>
                        <div className="ps-pname" style={{flex:1,minWidth:0}}>{it.product_name}</div>
                        <span style={{fontSize:12,color:'var(--ink-soft)',whiteSpace:'nowrap'}}>Enviado: <b style={{color:'var(--ps-ink)'}}>{formatRomaneioQty(Number(it.qty_sent))}{isWeightItem ? ' kg' : ''}</b></span>
                      </div>

                      {cd.refused ? (
                        <div className="ps-refuse">
                          <div className="ps-refuse-head">
                            <X size={14}/> Item recusado
                          </div>
                          <input className="ps-input"
                            placeholder="Motivo da recusa (obrigatório)..."
                            value={cd.refuseReason} onChange={e=>updateConf(it.id,'refuseReason',e.target.value)}/>
                          <div style={{display:'flex',gap:8}}>
                            <button className="ps-btn danger sm" style={{flex:1}}>Confirmar recusa</button>
                            <button className="ps-btn ghost sm" onClick={()=>desfazerRecusa(it.id,it.qty_sent)}>Desfazer</button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="ps-fieldrow">
                            <div className="ps-fieldgroup">
                              <div className="ps-fieldlabel">Recebido</div>
                              <RomaneioQuantityInput value={cd.rec} allowDecimal={isWeightItem}
                                onValueChange={value=>updateConf(it.id,'rec',value)}/>
                              {isWeightItem && <div style={{fontSize:11,color:'var(--ink-soft)',marginTop:4}}>kg</div>}
                            </div>
                            <div className="ps-fieldgroup">
                              <div className="ps-fieldlabel">Aceito/Cobrável</div>
                              <RomaneioQuantityInput value={cd.acc} allowDecimal={isWeightItem}
                                onValueChange={value=>updateConf(it.id,'acc',value)}/>
                              {isWeightItem && <div style={{fontSize:11,color:'var(--ink-soft)',marginTop:4}}>kg</div>}
                            </div>
                          </div>
                          {hasDiverg && (
                            <>
                              <select className="ps-select"
                                value={cd.motivo} onChange={e=>updateConf(it.id,'motivo',e.target.value)}>
                                <option value="">Motivo da divergência...</option>
                                {['Veio menos','Veio mais','Quebrado','Queimado','Cru','Torto','Fora do padrão','Erro de lançamento','Outro'].map(m=>(
                                  <option key={m}>{m}</option>
                                ))}
                              </select>
                              <input className="ps-input"
                                placeholder="Observação (opcional)"
                                value={cd.itemObs} onChange={e=>updateConf(it.id,'itemObs',e.target.value)}/>
                            </>
                          )}
                          <button className="ps-btn danger sm" onClick={()=>recusarItem(it.id)}>
                            <X size={14}/> Recusar item
                          </button>
                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="ps-totalbar">
              <div className="ps-total-num">
                <b>{confItems.length}</b>
                <span>itens p/ conferir</span>
              </div>
              <button className="ps-save" onClick={saveConferencia}>
                <CheckCheck size={16}/> Salvar Conferência
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADMIN */}
      {screen==='admin' && (
        <div className="ps-canvas">
          <div className="ps-shell">
            <Header subtitle="Painel Admin"/>
            <div className="ps-pad" style={{marginTop:14}}>
              <div className="ps-tabs" role="tablist">
                {([['painel-adm','Painel'],['divergencias','Divergências'],['fechamento','Fechamento']] as const).map(([tab,label])=>(
                  <button key={tab} className="ps-tab" role="tab" aria-selected={adminTab===tab} onClick={async()=>{
                    if(tab==='painel-adm'){showLoad('...');try{await loadAdminPainel()}catch(e){}finally{hideLoad();setAdminTab('painel-adm')}}
                    else if(tab==='divergencias'){showLoad('...');try{await loadDiverg()}catch(e){}finally{hideLoad()}}
                    else setAdminTab(tab)
                  }}>{label}</button>
                ))}
              </div>
            </div>
            <div className="ps-scroll ps-pad">
              {/* Painel admin */}
              {adminTab==='painel-adm' && (
                <>
                  <button className="ps-btn primary block" style={{marginTop:16, marginBottom:14}} onClick={openCriar}>
                    <Plus size={18}/> Novo Romaneio
                  </button>
                  <div className="ps-label">Hoje · {formatDateBR(todayKey())}</div>
                  {adminRoms.length===0 && (
                    <div className="ps-empty">
                      <Package size={36} style={{display:'block',margin:'0 auto 8px',opacity:.4}}/>
                      Nenhum romaneio hoje.
                    </div>
                  )}
                  <div style={{display:'flex',flexDirection:'column',gap:12}}>
                    {adminRoms.map(r=>(
                      <div key={r.id} className="ps-card">
                        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:10}}>
                          <div style={{flex:1,minWidth:0}}>
                            <div className="ps-pname">{r.destinations?.name} · Viagem {r.trip_number}</div>
                            <div className="ps-card-meta" style={{textAlign:'left',marginTop:4}}>
                              Criado por {r.created_by}{r.created_at ? ` às ${fmtTime(r.created_at)}` : ''}
                              {r.sent_at&&` · Saiu ${fmtDateTime(r.sent_at)}`}
                              {r.confirmed_at&&` · Conf. ${fmtDateTime(r.confirmed_at)}`}
                            </div>
                          </div>
                          <span className={`ps-status ${r.status}`}>{statusLabel(r.status)}</span>
                        </div>
                        <div className="ps-item-actions">
                          <button className="ps-btn ghost sm" onClick={()=>openDetalhe(r.id)}>
                            <Eye size={14}/> Ver detalhes
                          </button>
                          <button className="ps-btn info sm" onClick={()=>openDetalhe(r.id, true)}>
                            <Printer size={14}/> Imprimir
                          </button>
                          {r.status==='com_divergencia' && (
                            <button className="ps-btn success sm" onClick={()=>aprovarDiverg(r.id)}>
                              <Check size={14}/> Aprovar diverg.
                            </button>
                          )}
                          <button className="ps-btn danger sm" onClick={()=>deleteRomaneio(r.id)} aria-label="Deletar">
                            <Trash2 size={14}/>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* Divergências */}
              {adminTab==='divergencias' && (
                <>
                  <div className="ps-label">Divergências pendentes ({divergItems.length})</div>
                  {divergItems.length===0 && (
                    <div className="ps-empty">
                      <Check size={36} style={{display:'block',margin:'0 auto 8px',opacity:.4}}/>
                      Nenhuma divergência pendente.
                    </div>
                  )}
                  <div style={{display:'flex',flexDirection:'column',gap:12}}>
                    {divergItems.map((it:any)=>(
                      <div key={it.id} className="ps-card">
                        <div className="ps-pname">{it.product_name}</div>
                        <div className="ps-card-meta" style={{textAlign:'left'}}>
                          {it.romaneios?.destinations?.name} · Viagem {it.romaneios?.trip_number} · {formatDateBR(it.romaneios?.record_date)}
                        </div>
                        <div className="ps-item-meta">
                          <span>Enviado: <b>{it.qty_sent}</b></span>
                          <span>Recebido: <b>{it.qty_received??'?'}</b></span>
                          <span>Aceito: <b>{it.qty_accepted??'?'}</b></span>
                        </div>
                        {it.divergence_reason && (
                          <div style={{fontSize:12,color:'var(--berry)',fontWeight:600}}>
                            <AlertTriangle size={12} style={{verticalAlign:-2,marginRight:4}}/>
                            {it.divergence_reason}
                          </div>
                        )}
                        <div className="ps-item-actions">
                          <button className="ps-btn success sm" onClick={()=>aprovarItem(it.id)}>
                            <Check size={14}/> Aprovar
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* Fechamento — soma das quantidades enviadas no dia, por loja.
                  Valores em reais ficam só no relatório oficial (Tabela Buck). */}
              {adminTab==='fechamento' && (
                <RomaneioSentSummary onOpenBilling={openExBilling} onSessionExpired={handleSessionExpired}/>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
