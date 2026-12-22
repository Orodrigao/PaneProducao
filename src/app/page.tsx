'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser, logout as authLogout } from '@/lib/auth'
import {
  productionHomeFallbackRoute,
  resolveProductionHomeUserKey,
  type ProductionHomeUserKey,
} from '@/lib/productionHomeAccess'
import { aggregateWholePending, clampReuseProposal, subtractActiveReuseProposals } from '@/lib/breadLeftovers'
import {
  PRODUCTION_PLAN_STATUS_LABELS,
  nextProductionPlanDate,
  summarizePlanItemsByStore,
  storeNeedsOrderConversion,
  type ProductionPlanOrderItemInput,
  type ProductionPlanStatus,
  type ProductionPlanStore,
} from '@/lib/productionPlanning'
import { supabase } from '@/lib/supabase'
import { SupabaseRestError, supabaseRestFetch } from '@/lib/supabaseRest'
import { todayKey, showToast } from '@/lib/utils'
import { bakeryDayKey, readBakeryClock, shiftDateKey } from '@/lib/bakeryClock'
import {
  buildPjPrintSheet,
  type PjProductionPrintSource,
} from '@/lib/pjPrintSheet'
import { createPjPrintLoadTracker } from '@/lib/pjPrintWait'
import { buildOrderCopy, orderCopyConfirmation, type OrderCopyResult, type OrderCopyStore } from '@/lib/orderCopy'
import { LogOut, Clock, AlarmClock, Save, Minus, Plus, Check, CalendarCheck } from 'lucide-react'
import { PjProductionPlanningPanel } from '@/components/PjProductionPlanningPanel'
import { ProductionOrderHistory } from '@/components/ProductionOrderHistory'
import { StoreOrderNotes } from '@/components/StoreOrderNotes'
import { storeOrderFormObs, storeOrderNote } from '@/lib/storeOrderNote'

const DAYS_PT = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb']
const DAY_FULL_PT: Record<number,string> = {1:'Segunda',2:'Terça',3:'Quarta',4:'Quinta',5:'Sexta',6:'Sábado'}
const DELIVERY_MAP: Record<number,number> = {0:1,1:2,2:3,3:4,4:6,5:6,6:1}

type UserKey = ProductionHomeUserKey
type Store = 'jc'|'ja'|'ex'|'pj'
type Screen = 'init'|'login'|'main'|'geolar'

interface Bread { id:string; name:string; days:any; active:boolean; is_pj:boolean }
interface OrderRow { store:string; bread_id:string; quantity:number; obs:string; pj_client?:string; pj_delivery_date?:string; order_date:string }
type OrderMap = Record<string, Record<string, OrderRow>>
type ModalMode = 'none'|'new-bread'|'edit-bread'|'confirm-delete'

interface BreadForm { name:string; days:number[]; is_pj:boolean }
interface ReusePlanSummary { status:string; proposedQuantity:number; confirmedQuantity:number }
interface GeolarReuseGateState {
  status: 'loading' | 'ready' | 'error'
  hasPendingProposal: boolean
}
// Pedidos e encomendas da folha do Geolar só valem para a data escolhida
// depois que a recarga mais recente termina bem.
type GeolarSheetStatus = 'loading' | 'ready' | 'error'
interface ProductionPlanForOrder {
  id: string
  productionDate: string
  status: ProductionPlanStatus
  items: ProductionPlanOrderItemInput[]
  storeTotals: Record<ProductionPlanStore, number>
}

// ── utils ──────────────────────────────────────────────────────────
function deliveryDateKey(delivIdx: number) {
  // Uma leitura só do relógio: duas podem cair em lados diferentes da virada
  // do dia e mandar a entrega para a semana seguinte.
  const { dateKey, dayOfWeek } = readBakeryClock()
  let daysAhead = (delivIdx - dayOfWeek + 7) % 7
  if (daysAhead === 0) daysAhead = 7
  return shiftDateKey(dateKey, daysAhead)
}
function requestedProductionDate() {
  if (typeof window === 'undefined') return null
  const date = new URLSearchParams(window.location.search).get('date')
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null
}
function isMissingPjPrintContract(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { code?: string; message?: string }
  return candidate.code === 'PGRST202'
    && (candidate.message ?? '').includes('list_pj_production_for_oven_v2')
}
function parseDays(d: any): number[] {
  if (Array.isArray(d)) return d.map(Number)
  if (typeof d === 'string') return d.replace(/[{}\s]/g,'').split(',').map(Number).filter((n:number) => !isNaN(n))
  return []
}
function dateLabel(dateStr: string) {
  const d = new Date(dateStr + 'T12:00:00')
  return d.toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'2-digit' })
}
function operationalErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
  }
  return fallback
}
function deliveryDayLabel(delivIdx: number) {
  return dateLabel(deliveryDateKey(delivIdx))
}
function checkDeadline() {
  return false // pedidos sempre abertos
}
// Quantas horas faltam para as próximas 4h da manhã, no relógio da padaria.
//
// Antes a hora vinha de `nowBrasilia`, que atrasava 6 horas, e a faixa entre
// meia-noite e 03h59 devolvia zero fixo. Juntando as duas coisas, a tela
// mostrava "Prazo encerrando — Menos de 0h" todo dia das 4h às 10h da manhã,
// sem prazo nenhum ter estourado. Antes das 4h o encerramento é hoje mesmo, e
// não amanhã: é isso que o zero fixo escondia.
//
// Arredonda para cima porque o texto é "Menos de Xh": às 03h59 falta menos de
// uma hora, e "menos de 1h" é verdade enquanto "menos de 0h" não é nada.
const ORDER_CUTOFF_MINUTES = 4 * 60
function getHoursLeft() {
  const { hour, minute } = readBakeryClock()
  const now = hour * 60 + minute
  const minutesLeft = now < ORDER_CUTOFF_MINUTES
    ? ORDER_CUTOFF_MINUTES - now
    : 24 * 60 + ORDER_CUTOFF_MINUTES - now
  return Math.ceil(minutesLeft / 60)
}
function slugify(str: string) {
  return str.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]/g,'_').replace(/_+/g,'_').replace(/^_|_$/g,'') + Date.now()
}

// ── Supabase ────────────────────────────────────────────────────────
async function sbGet(table:string, params='') {
  const r = await supabaseRestFetch(`${table}?${params}`)
  return r.json()
}
async function sbUpsert(table:string, data:any) {
  const r = await supabaseRestFetch(table, {
    method:'POST', headers:{'Prefer':'resolution=merge-duplicates,return=representation'}, body:JSON.stringify(data)
  })
  return r.json()
}
async function sbInsert(table:string, data:any) {
  const r = await supabaseRestFetch(table, {
    method:'POST', headers:{'Prefer':'return=representation'}, body:JSON.stringify(data)
  })
  return r.json()
}
async function sbPatch(table:string, data:any, match:Record<string,string>) {
  const q = Object.entries(match).map(([k,v])=>`${k}=eq.${v}`).join('&')
  const r = await supabaseRestFetch(`${table}?${q}`, {
    method:'PATCH', headers:{'Prefer':'return=representation'}, body:JSON.stringify(data)
  })
  return r.json()
}
async function sbDel(table:string, match:Record<string,string>) {
  const q = Object.entries(match).map(([k,v])=>`${k}=eq.${v}`).join('&')
  await supabaseRestFetch(`${table}?${q}`, { method:'DELETE' })
}

// ── Main Component ──────────────────────────────────────────────────
export default function ProducaoPage() {
  const router = useRouter()
  const [screen, setScreen] = useState<Screen>('init')
  const [currentUser, setCurrentUser] = useState<UserKey|null>(null)
  const [breads, setBreads] = useState<Bread[]>([])
  const [orders, setOrders] = useState<OrderMap>({})
  const [orderDate, setOrderDate] = useState(todayKey())
  const [delivIdx, setDelivIdx] = useState(() => DELIVERY_MAP[readBakeryClock().dayOfWeek] ?? 1)
  const [isLocked, setIsLocked] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMsg, setLoadingMsg] = useState('Carregando...')
  const [initialLoadError, setInitialLoadError] = useState('')
  const [activeTab, setActiveTab] = useState(0)
  const [syncState, setSyncState] = useState<''|'syncing'|'error'>('')
  // qty state per store: key = "store-breadId"
  const [qtys, setQtys] = useState<Record<string,number>>({})
  const [pendingLeftovers, setPendingLeftovers] = useState<Record<string,number>>({})
  const [reuseProposalQtys, setReuseProposalQtys] = useState<Record<string,number>>({})
  const [reusePlans, setReusePlans] = useState<Record<string,ReusePlanSummary>>({})
  const [productionPlanForOrder, setProductionPlanForOrder] = useState<ProductionPlanForOrder|null>(null)
  const [obsMap, setObsMap] = useState<Record<string,string>>({})
  const [pjClient, setPjClient] = useState('')
  const [pjDate, setPjDate] = useState('')
  // report
  const [reportDate, setReportDate] = useState(todayKey())
  const [reportOrders, setReportOrders] = useState<OrderMap>({})
  const [reportOrdersDate, setReportOrdersDate] = useState('')
  const reportReqRef = useRef(0) // descarta respostas fora de ordem ao trocar de data rápido
  // cópia de um pedido do relatório ainda não salva, por loja
  const [copyNotice, setCopyNotice] = useState<Partial<Record<Store, { sourceDate: string; targetDate: string; leftOut: string[] }>>>({})
  const copyInFlightRef = useRef(false) // segundo toque enquanto a cópia confere o Planejamento
  // Muda a cada troca de dia, edição, Salvar ou Planejamento no formulário de
  // pedido: a cópia que esperou a rede só vale se ninguém mexeu nele no meio.
  const orderFormChangeRef = useRef(0)
  const orderFormLoadsRef = useRef(0) // recargas do formulário ainda sem resposta
  // Dia cujas quantidades estão no formulário. Só muda quando a leitura dá
  // certo: com erro ou resposta atrasada de outro dia, o Salvar recusa.
  const orderFormLoadedDateRef = useRef('')
  const saveInFlightRef = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  // admin modal
  const [modal, setModal] = useState<ModalMode>('none')
  const [editingBread, setEditingBread] = useState<Bread|null>(null)
  const [breadForm, setBreadForm] = useState<BreadForm>({ name:'', days:[1,2,3,4,5,6], is_pj:false })
  const [deletingBread, setDeletingBread] = useState<Bread|null>(null)
  const [saving, setSaving] = useState(false)
  const [planningImportSaving, setPlanningImportSaving] = useState(false)
  // geolar date picker
  const [geolarDate, setGeolarDate] = useState(todayKey())
  const [geolarReuseGate, setGeolarReuseGate] = useState<GeolarReuseGateState>({ status: 'loading', hasPendingProposal: false })
  const [geolarOrders, setGeolarOrders] = useState<OrderMap>({})
  const [geolarEnc, setGeolarEnc] = useState<{client:string;name:string;qty:number}[]>([])
  const [geolarSheetStatus, setGeolarSheetStatus] = useState<GeolarSheetStatus>('loading')
  const geolarSheetRequestRef = useRef(0)
  const geolarReuseRequestRef = useRef(0)

  const showLoad = (msg='Carregando...') => { setLoadingMsg(msg); setLoading(true) }
  const hideLoad = () => setLoading(false)

  const loadBreads = useCallback(async () => {
    const data = await sbGet('breads','order=name.asc')
    orderFormChangeRef.current++ // a lista de pães do formulário mudou
    setBreads(data)
    return data as Bread[]
  }, [])

  const loadOrders = useCallback(async (dateKey: string): Promise<OrderMap> => {
    setSyncState('syncing')
    try {
      const rows: OrderRow[] = await sbGet('orders',`cancelled_at=is.null&order_date=eq.${dateKey}&select=store,bread_id,quantity,obs,pj_client,pj_delivery_date`)
      const map: OrderMap = {}
      rows.forEach(r => {
        if (!map[r.store]) map[r.store] = {}
        map[r.store][r.bread_id] = r
      })
      setSyncState('')
      return map
    } catch(e) {
      setSyncState('error')
      throw e
    }
  }, [])

  const loadReuseContext = useCallback(async (dateKey: string) => {
    try {
      const { data: sessionData } = await supabase.auth.getSession()
      if (!sessionData.session) {
        setPendingLeftovers({})
        setReuseProposalQtys({})
        setReusePlans({})
        return
      }

      const [leftoversResult, plansResult] = await Promise.all([
        supabase
          .from('sobras')
          .select('store, product_id, pending_quantity')
          .in('store', ['jc', 'ja'])
          .eq('product_source', 'bread')
          .lt('record_date', dateKey)
          .gt('pending_quantity', 0),
        supabase
          .from('bread_reuse_plans')
          .select('store, bread_id, proposed_quantity, confirmed_quantity, status, target_production_date'),
      ])
      if (leftoversResult.error) throw leftoversResult.error
      if (plansResult.error) throw plansResult.error

      const rawPending = aggregateWholePending(leftoversResult.data ?? [])
      const currentPlans = (plansResult.data ?? []).filter(plan => plan.target_production_date === dateKey)
      const pending = Object.fromEntries(
        subtractActiveReuseProposals(rawPending, plansResult.data ?? []).entries(),
      )
      const proposals: Record<string,number> = {}
      const loadedPlans: Record<string,ReusePlanSummary> = {}
      for (const plan of currentPlans) {
        if ((plan.store !== 'jc' && plan.store !== 'ja') || !plan.bread_id) continue
        const key = `${plan.store}-${plan.bread_id}`
        const proposedQuantity = Number(plan.proposed_quantity ?? 0)
        proposals[key] = plan.status === 'cancelled' ? 0 : proposedQuantity
        loadedPlans[key] = {
          status: String(plan.status),
          proposedQuantity,
          confirmedQuantity: Number(plan.confirmed_quantity ?? 0),
        }
      }
      setPendingLeftovers(pending)
      setReuseProposalQtys(proposals)
      setReusePlans(loadedPlans)
    } catch {
      setPendingLeftovers({})
      setReuseProposalQtys({})
      setReusePlans({})
    }
  }, [])

  const loadGeolarReuseGate = useCallback(async (dateKey: string) => {
    const requestId = ++geolarReuseRequestRef.current
    setGeolarReuseGate({ status: 'loading', hasPendingProposal: false })
    try {
      const { data, error } = await supabase
        .from('bread_reuse_plans')
        .select('id')
        .eq('target_production_date', dateKey)
        .eq('status', 'proposed')
        .in('store', ['jc', 'ja'])

      if (error) throw error
      if (requestId !== geolarReuseRequestRef.current) return
      setGeolarReuseGate({
        status: 'ready',
        hasPendingProposal: (data ?? []).length > 0,
      })
    } catch {
      if (requestId !== geolarReuseRequestRef.current) return
      setGeolarReuseGate({ status: 'error', hasPendingProposal: false })
    }
  }, [])

  const loadProductionPlanForOrders = useCallback(async (dateKey: string) => {
    try {
      const { data: planData, error: planError } = await supabase
        .from('production_plans')
        .select('id,production_date,status')
        .eq('production_date', dateKey)
        .neq('status', 'fechado')
        .maybeSingle()

      if (planError) throw planError
      if (!planData) {
        setProductionPlanForOrder(null)
        return null
      }

      const { data: itemData, error: itemError } = await supabase
        .from('production_plan_items')
        .select('store,bread_id,planned_quantity,frozen_quantity,leftover_proposed_quantity,leftover_confirmed_quantity,order_created_at')
        .eq('plan_id', planData.id)
        .in('store', ['jc', 'ja'])

      if (itemError) throw itemError

      const items = (itemData ?? []) as ProductionPlanOrderItemInput[]
      const loadedPlan: ProductionPlanForOrder = {
        id: String(planData.id),
        productionDate: String(planData.production_date),
        status: planData.status as ProductionPlanStatus,
        items,
        storeTotals: summarizePlanItemsByStore(items),
      }
      setProductionPlanForOrder(loadedPlan)
      return loadedPlan
    } catch {
      setProductionPlanForOrder(null)
      return null
    }
  }, [])

  // Geolar: encomendas marcadas para esta data. A programacao PJ deixou de ser
  // inferida pela entrega e vive no painel proprio, logo abaixo das lojas.
  // Devolve as encomendas para quem carrega a folha publicá-las junto com os
  // pedidos. Falha sobe: uma folha sem as encomendas da data não vale.
  const loadGeolarExtras = useCallback(async (dateKey: string) => {
    const encRows = await sbGet('orders', `cancelled_at=is.null&order_type=eq.encomenda&needs_production=eq.true&production_date=eq.${dateKey}&quantity=gt.0&select=product_name,bread_id,quantity,pj_client`)
    return (encRows as any[]).map(r => ({ client: r.pj_client || 'Encomenda', name: r.product_name || r.bread_id, qty: Number(r.quantity)||0 }))
  }, [])

  const initOrderState = useCallback((map: OrderMap, bds: Bread[]) => {
    const newQtys: Record<string,number> = {}
    const newObs: Record<string,string> = {}
    const stores = ['jc','ja','ex','pj']
    stores.forEach(store => {
      const sv = map[store] || {}
      bds.forEach(b => {
        newQtys[`${store}-${b.id}`] = sv[b.id]?.quantity || 0
      })
      newObs[store] = storeOrderFormObs(Object.values(sv))
    })
    setQtys(newQtys)
    setObsMap(newObs)
    const pjSv = map['pj'] || {}
    const firstPj = Object.values(pjSv)[0]
    if (firstPj) { setPjClient(firstPj.pj_client||''); setPjDate(firstPj.pj_delivery_date||'') }
  }, [])

  const login = async (user: UserKey) => {
    // No Geolar vale a regra da recarga: só a carga mais recente publica a
    // folha ou o erro. Uma abertura atrasada não desfaz a data já escolhida.
    const geolarRequestId = user === 'geolar' ? ++geolarSheetRequestRef.current : null
    const staleGeolar = () => geolarRequestId !== null && geolarRequestId !== geolarSheetRequestRef.current
    setCurrentUser(user)
    setInitialLoadError('')
    showLoad('Carregando cardápio...')
    try {
      const bds: Bread[] = await sbGet('breads','order=name.asc')
      if (staleGeolar()) return
      orderFormChangeRef.current++ // a lista de pães do formulário mudou
      setBreads(bds)
      const todayDelivIdx = DELIVERY_MAP[readBakeryClock().dayOfWeek] ?? 1
      setDelivIdx(todayDelivIdx)
      setIsLocked(checkDeadline())
      if (user === 'geolar') {
        const defDate = requestedProductionDate() ?? nextProductionPlanDate(bakeryDayKey())
        setGeolarDate(defDate)
        setGeolarSheetStatus('loading')
        await loadGeolarReuseGate(defDate)
        const map = await loadOrders(defDate)
        const enc = await loadGeolarExtras(defDate)
        if (staleGeolar()) return
        setGeolarOrders(map)
        setOrders(map)
        setGeolarEnc(enc)
        setGeolarSheetStatus('ready')
        hideLoad()
        setScreen('geolar')
        return
      }
      const defDate = deliveryDateKey(todayDelivIdx)
      const map = await loadOrders(defDate)
      setOrders(map)
      setOrderDate(defDate)
      initOrderState(map, bds)
      orderFormLoadedDateRef.current = defDate
      await loadReuseContext(defDate)
      await loadProductionPlanForOrders(defDate)
      setActiveTab(0)
      hideLoad()
      setScreen('main')
    } catch(e) {
      if (staleGeolar()) return
      hideLoad()
      if (e instanceof SupabaseRestError && e.status === 401) {
        showToast('Sua sessão expirou. Entre novamente.')
        authLogout()
        router.replace('/login?force=email&returnTo=/')
        return
      }
      setInitialLoadError('Não foi possível carregar a Produção. Verifique a internet e tente novamente.')
    }
  }

  const logout = () => {
    orderFormChangeRef.current++
    setCurrentUser(null)
    setBreads([]); setOrders({}); setQtys({}); setObsMap({})
    setPendingLeftovers({}); setReuseProposalQtys({}); setReusePlans({})
    setProductionPlanForOrder(null)
    setCopyNotice({})
    setActiveTab(0)
    setScreen('login')
    authLogout()
    router.push('/login')
  }

  // Auto-resolve: usa o usuário autenticado globalmente em vez do seletor interno.
  useEffect(() => {
    const globalUser = getCurrentUser()
    if (!globalUser) {
      router.replace('/login')
      return
    }
    const userKey = resolveProductionHomeUserKey(globalUser)
    if (userKey) { login(userKey); return }
    const fallbackRoute = productionHomeFallbackRoute(globalUser.allowedRoutes)
    if (fallbackRoute) router.replace(fallbackRoute)
    else setInitialLoadError('Seu usuário ainda não tem uma tela liberada na Produção. Peça ao administrador para conferir o seu acesso.')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router])

  // ── day change ──────────────────────────────────────────────────
  const changeDelivDay = async (idx: number) => {
    orderFormChangeRef.current++
    orderFormLoadsRef.current++
    setDelivIdx(idx)
    const newDate = deliveryDateKey(idx)
    setOrderDate(newDate)
    setCopyNotice({}) // o formulário recarrega do banco; a cópia não salva some junto
    orderFormLoadedDateRef.current = ''
    showLoad('Carregando pedidos...')
    try {
      const map = await loadOrders(newDate)
      setOrders(map)
      initOrderState(map, breads)
      orderFormLoadedDateRef.current = newDate
      await loadReuseContext(newDate)
      await loadProductionPlanForOrders(newDate)
    } catch(e) { showToast('Erro ao carregar pedidos.') }
    finally { hideLoad(); orderFormLoadsRef.current-- }
  }

  // ── save order ──────────────────────────────────────────────────
  const saveOrder = async (store: Store) => {
    const storeBreads = store === 'pj' ? breads.filter(b=>b.is_pj&&b.active) : breads.filter(b=>!b.is_pj&&b.active&&parseDays(b.days).includes(delivIdx))
    const date = deliveryDateKey(delivIdx)
    const obs = obsMap[store] || ''
    const rows: any[] = storeBreads.map(b => ({
      store, bread_id: b.id,
      quantity: qtys[`${store}-${b.id}`] || 0,
      order_date: date, order_type: 'producao', obs,
      ...(store==='pj' ? { pj_client: pjClient, pj_delivery_date: pjDate||null } : {})
    }))
    const isManagedStore = store === 'jc' || store === 'ja'
    const proposals = isManagedStore
      ? storeBreads.map(b => ({
          bread_id: b.id,
          quantity: reusePlans[`${store}-${b.id}`]?.status === 'confirmed'
            ? reusePlans[`${store}-${b.id}`].proposedQuantity
            : clampReuseProposal(
                reuseProposalQtys[`${store}-${b.id}`] ?? 0,
                qtys[`${store}-${b.id}`] ?? 0,
                (pendingLeftovers[`${store}-${b.id}`] ?? 0) + (reuseProposalQtys[`${store}-${b.id}`] ?? 0),
              ),
        }))
      : []
    // Só o administrador propõe reaproveitamento: a função do banco recusa os
    // demais, e a recusa viria depois de o pedido já estar gravado.
    const hasReuseContext = isManagedStore && currentUser === 'rodrigo' && storeBreads.some(b => {
      const key = `${store}-${b.id}`
      return (reuseProposalQtys[key] ?? 0) > 0
        || (Boolean(reusePlans[key]) && reusePlans[key].status !== 'cancelled')
    })

    if (isManagedStore) {
      const invalidConfirmed = storeBreads.find(b => {
        const key = `${store}-${b.id}`
        const plan = reusePlans[key]
        return plan?.status === 'confirmed'
          && (qtys[key] ?? 0) < plan.confirmedQuantity
      })
      if (invalidConfirmed) {
        showToast('O pedido não pode ficar abaixo da sobra já confirmada para a vitrine.')
        return
      }
    }

    // O formulário foi carregado para `orderDate`; depois da meia-noite a mesma
    // conta aponta para a semana seguinte e gravaria as quantidades lá.
    if (date !== orderDate) {
      showToast('O dia virou desde que o pedido foi aberto. Toque no dia em "Pães para qual dia?" para recarregar.', 6000)
      return
    }
    if (orderFormLoadsRef.current > 0) { showToast('Aguarde o pedido do dia carregar.'); return }
    if (orderFormLoadedDateRef.current !== date) {
      showToast('O pedido deste dia não carregou. Toque no dia em "Pães para qual dia?" para carregar de novo.', 6000)
      return
    }
    // Marca a gravação antes da primeira espera: nem outro Salvar nem a cópia do
    // relatório entram entre a leitura das quantidades acima e o fim do Salvar.
    if (saveInFlightRef.current) return
    orderFormChangeRef.current++
    saveInFlightRef.current = true
    if (hasReuseContext) {
      const session = await supabase.auth.getSession().then(result => result.data.session, () => null)
      if (!session) {
        saveInFlightRef.current = false
        showToast('Entre com e-mail para salvar o reaproveitamento junto com o pedido.')
        return
      }
    }
    // A loja não é quem confirma a sobra: relê a confirmação na hora de salvar,
    // porque a da tela pode ter falhado ao carregar ou mudado desde então.
    if (currentUser === 'lojaJa') {
      setSaving(true)
      const confirmedCheck = await supabase
        .from('bread_reuse_plans')
        .select('bread_id, confirmed_quantity')
        .eq('store', store)
        .eq('target_production_date', date)
        .eq('status', 'confirmed')
        .then(result => result, () => null)
      const belowConfirmed = confirmedCheck?.data?.find(plan =>
        storeBreads.some(b => b.id === plan.bread_id)
        && (qtys[`${store}-${plan.bread_id}`] ?? 0) < Number(plan.confirmed_quantity ?? 0))
      if (!confirmedCheck?.data || belowConfirmed) {
        setSaving(false)
        saveInFlightRef.current = false
        showToast(belowConfirmed
          ? `${storeBreads.find(b => b.id === belowConfirmed.bread_id)?.name}: o pedido não pode ficar abaixo de ${belowConfirmed.confirmed_quantity}, sobra já confirmada para a vitrine.`
          : 'Não foi possível conferir a sobra confirmada. O pedido não foi salvo; tente de novo.', 6000)
        return
      }
    }
    setSaving(true)
    setSyncState('syncing')
    try {
      await sbDel('orders', { store, order_date: date })
      await sbInsert('orders', rows)
      if (hasReuseContext) {
        const { error } = await supabase.rpc('save_bread_reuse_proposals', {
          p_target_production_date: date,
          p_store: store,
          p_proposals: proposals,
        })
        if (error) throw error
      }
      const newMap = { ...orders, [store]: {} }
      rows.forEach(r => { (newMap[store] as any)[r.bread_id] = r })
      setOrders(newMap)
      setCopyNotice(prev => { const next = { ...prev }; delete next[store]; return next })
      setSyncState('')
      showToast(hasReuseContext ? 'Pedido e reaproveitamento salvos!' : 'Pedido salvo!')
    } catch(e) {
      setSyncState('error')
      showToast(operationalErrorMessage(e, 'Erro ao salvar. Tente novamente.'))
    } finally { setSaving(false); saveInFlightRef.current = false }
  }

  const importPlanningAsOrder = async (store: ProductionPlanStore) => {
    const date = deliveryDateKey(delivIdx)
    const plan = productionPlanForOrder?.productionDate === date ? productionPlanForOrder : null
    if (!plan) {
      showToast('Nenhum planejamento salvo para esta data.')
      return
    }

    if (plan.storeTotals[store] <= 0) {
      showToast(`Planejamento sem quantidade para ${store.toUpperCase()}.`)
      return
    }

    const existingTotal = calcTotal(store)
    if (existingTotal > 0 && !window.confirm(`Substituir o pedido ${store.toUpperCase()} de ${dateLabel(date)} pelo Planejamento?\n\nPedido atual: ${existingTotal}\nPlanejamento: ${plan.storeTotals[store]}`)) {
      return
    }
    orderFormChangeRef.current++
    orderFormLoadsRef.current++

    setPlanningImportSaving(true)
    setSyncState('syncing')
    try {
      const actorName = getCurrentUser()?.displayName ?? currentUser ?? 'Usuário'
      const { error: importError } = await supabase.rpc('import_production_plan_order', {
        p_plan_id: plan.id,
        p_store: store,
        p_actor_name: actorName,
      })
      if (importError) throw importError
      orderFormLoadedDateRef.current = '' // o banco mudou; o formulário só vale relido

      const map = await loadOrders(date)
      setOrders(map)
      initOrderState(map, breads)
      orderFormLoadedDateRef.current = date
      setCopyNotice({}) // o formulário inteiro recarregou do banco
      await loadReuseContext(date)

      await loadProductionPlanForOrders(date)
      setSyncState('')
      showToast(`Pedido ${store.toUpperCase()} gerado pelo Planejamento.`)
    } catch(e) {
      setSyncState('error')
      showToast(operationalErrorMessage(e, 'Erro ao transformar o Planejamento em Pedido.'))
    } finally {
      setPlanningImportSaving(false)
      orderFormLoadsRef.current--
    }
  }

  // ── report ──────────────────────────────────────────────────────
  // Carrega o histórico de uma data ignorando respostas fora de ordem:
  // trocas rápidas de data disparam fetches concorrentes e só o último vale.
  const loadReport = useCallback(async (dateKey: string) => {
    const reqId = ++reportReqRef.current
    setLoadingMsg('Carregando...'); setLoading(true)
    try {
      const map = await loadOrders(dateKey)
      if (reqId === reportReqRef.current) { setReportOrders(map); setReportOrdersDate(dateKey) }
    } catch(e) {
      if (reqId === reportReqRef.current) showToast('Erro ao carregar.')
    } finally {
      if (reqId === reportReqRef.current) setLoading(false)
    }
  }, [loadOrders])

  // Só troca a data; o carregamento é feito pelo efeito que observa reportDate.
  const changeReportDate = (dateKey: string) => setReportDate(dateKey)

  // Lojas com pedido gerado pelo Planejamento nesta data; null quando não deu para conferir.
  const loadStoresOrderedFromPlanning = async (dateKey: string): Promise<Set<string> | null> => {
    try {
      const { data: plan, error: planError } = await supabase
        .from('production_plans')
        .select('id')
        .eq('production_date', dateKey)
        .maybeSingle()
      if (planError) throw planError
      if (!plan) return new Set()
      const { data: items, error: itemsError } = await supabase
        .from('production_plan_items')
        .select('store')
        .eq('plan_id', plan.id)
        .not('order_created_at', 'is', null)
      if (itemsError) throw itemsError
      return new Set((items ?? []).map(item => String(item.store)))
    } catch {
      return null
    }
  }

  // "Usar como base": preenche o formulário do dia escolhido em "Pães para qual
  // dia?" com o pedido do relatório. Não grava nada; quem salva é o Salvar
  // pedido, loja por loja. Ver src/lib/orderCopy.ts para o porquê.
  const copyReportToOrderForm = async (stores: OrderCopyStore[]) => {
    if (copyInFlightRef.current) return
    if (saveInFlightRef.current || planningImportSaving) { showToast('Aguarde o pedido terminar de salvar.'); return }
    // Troca de dia ou Planejamento ainda carregando: a resposta pendente vai
    // reescrever o formulário depois da cópia.
    if (orderFormLoadsRef.current > 0) { showToast('Aguarde o pedido do dia carregar.'); return }
    if (reportOrdersDate !== reportDate) { showToast('Aguarde o relatório deste dia carregar.'); return }
    // Uma data só para anunciar, copiar e salvar: a mesma conta do Salvar pedido.
    // Se o dia virou com a tela aberta, o formulário é de outra semana.
    const targetDate = orderDate
    const formChange = orderFormChangeRef.current
    const blockReason = () => {
      if (deliveryDateKey(delivIdx) !== targetDate) {
        return 'O dia virou desde que o pedido foi aberto. Toque no dia em "Pães para qual dia?" para recarregar.'
      }
      if (orderFormChangeRef.current !== formChange || saveInFlightRef.current || orderFormLoadsRef.current > 0) {
        return 'O pedido mudou enquanto eu conferia o Planejamento. Toque de novo em Usar como base.'
      }
      if (orderFormLoadedDateRef.current !== targetDate) {
        return 'O pedido deste dia não carregou. Toque no dia em "Pães para qual dia?" para carregar de novo.'
      }
      return null
    }
    const initialBlock = blockReason()
    if (initialBlock) { showToast(initialBlock, 6000); return }
    if (reportDate === targetDate) return
    const copies = stores.map(store => buildOrderCopy(store, reportOrders[store] ?? {}, todayBreads, breads))
    if (copies.every(copy => copy.copiedTotal === 0)) {
      showToast(`Nenhum pão de ${dateLabel(targetDate)} pedido em ${dateLabel(reportDate)}.`)
      return
    }

    copyInFlightRef.current = true
    try {
      let fromPlanning: Set<string> | null = new Set<string>()
      if (stores.some(store => store === 'jc' || store === 'ja')) {
        showLoad('Conferindo o Planejamento...')
        try {
          fromPlanning = await loadStoresOrderedFromPlanning(targetDate)
        } finally {
          hideLoad()
        }
        // A tela coberta barra o toque, não o teclado nem o relógio: confere de
        // novo, porque os totais e a data abaixo são os do momento do clique e
        // só valem se nada mexeu no formulário durante a consulta.
        if (!mountedRef.current) return
        const afterWait = blockReason()
        if (afterWait) { showToast(afterWait, 6000); return }
      }
      const confirmation = orderCopyConfirmation(dateLabel(reportDate), dateLabel(targetDate), copies.map(copy => ({
        store: copy.store,
        currentTotal: calcTotal(copy.store),
        copiedTotal: copy.copiedTotal,
        fromPlanning: fromPlanning ? fromPlanning.has(copy.store) : null,
      })))
      if (confirmation && !window.confirm(confirmation)) return
      // A confirmação pode ficar aberta até depois da meia-noite.
      const afterConfirm = blockReason()
      if (afterConfirm) { showToast(afterConfirm, 6000); return }
      applyOrderCopy(copies, targetDate)
    } finally {
      copyInFlightRef.current = false
    }
  }

  const applyOrderCopy = (copies: OrderCopyResult[], targetDate: string) => {
    copies.forEach(copy => Object.entries(copy.quantities).forEach(([key, quantity]) => setQty(key, quantity)))
    setCopyNotice(prev => {
      const next = { ...prev }
      copies.forEach(copy => {
        next[copy.store] = {
          sourceDate: reportDate,
          targetDate,
          leftOut: copy.leftOut.map(item => `${item.name} (${item.quantity})`),
        }
      })
      return next
    })
    const firstTab = tabDefs.findIndex(tab => tab.store === copies[0]?.store)
    if (firstTab >= 0) setActiveTab(firstTab)
  }

  // ── admin ────────────────────────────────────────────────────────
  const openNewBread = (isPJ: boolean) => {
    setEditingBread(null)
    setBreadForm({ name:'', days:[1,2,3,4,5,6], is_pj:isPJ })
    setModal('new-bread')
  }
  const openEditBread = (b: Bread) => {
    setEditingBread(b)
    setBreadForm({ name:b.name, days:parseDays(b.days), is_pj:b.is_pj })
    setModal('edit-bread')
  }
  const saveBreadForm = async () => {
    if (!breadForm.name.trim()) { showToast('Digite o nome.'); return }
    if (!breadForm.is_pj && !breadForm.days.length) { showToast('Selecione ao menos 1 dia.'); return }
    const id = editingBread?.id || slugify(breadForm.name)
    const days = breadForm.is_pj ? [0,1,2,3,4,5,6] : breadForm.days
    const data = { id, name:breadForm.name.trim(), days, active:true, is_pj:breadForm.is_pj }
    setSaving(true)
    try {
      await sbUpsert('breads', [data])
      await loadBreads()
      setModal('none')
      showToast(editingBread ? 'Atualizado!' : 'Cadastrado!')
    } catch(e) { showToast('Erro ao salvar.') }
    finally { setSaving(false) }
  }
  const confirmDelete = (b: Bread) => { setDeletingBread(b); setModal('confirm-delete') }
  const deleteBread = async () => {
    if (!deletingBread) return
    setSaving(true)
    try {
      await sbDel('breads', { id: deletingBread.id })
      await loadBreads()
      setModal('none')
      showToast('Excluído.')
    } catch(e) { showToast('Erro ao excluir.') }
    finally { setSaving(false) }
  }
  const toggleBread = async (b: Bread) => {
    const prev = b.active
    setBreads(bds => bds.map(x => x.id===b.id ? {...x,active:!prev} : x))
    try {
      await sbPatch('breads', { active:!prev }, { id:b.id })
      showToast((!prev ? b.name+' ativado' : b.name+' desativado'))
    } catch(e) {
      setBreads(bds => bds.map(x => x.id===b.id ? {...x,active:prev} : x))
      showToast('Erro ao salvar.')
    }
  }

  // ── geolar ───────────────────────────────────────────────────────
  const loadGeolar = async (dateKey: string) => {
    // A data do cabeçalho muda na hora. Catálogo, pedidos e encomendas só
    // entram juntos, e somente da recarga mais recente; até lá a folha não
    // vale para imprimir.
    const requestId = ++geolarSheetRequestRef.current
    setGeolarDate(dateKey)
    setGeolarSheetStatus('loading')
    showLoad('Carregando produção...')
    try {
      await loadGeolarReuseGate(dateKey)
      const bds: Bread[] = await sbGet('breads','order=name.asc')
      const map = await loadOrders(dateKey)
      const enc = await loadGeolarExtras(dateKey)
      if (requestId !== geolarSheetRequestRef.current) return
      orderFormChangeRef.current++ // a lista de pães do formulário mudou
      setBreads(bds)
      setGeolarOrders(map)
      setOrders(map)
      setGeolarEnc(enc)
      setGeolarSheetStatus('ready')
    } catch(e) {
      if (requestId !== geolarSheetRequestRef.current) return
      setGeolarSheetStatus('error')
      showToast('Erro ao carregar.')
    }
    finally { if (requestId === geolarSheetRequestRef.current) hideLoad() }
  }

  const generateWhatsApp = (ordMap: OrderMap, selectedDate?: string) => {
    const stores: Store[] = ['ex','jc','ja']
    const dLabel = selectedDate ? dateLabel(selectedDate) : deliveryDayLabel(delivIdx)
    const lines: string[] = []
    const bds = breads.filter(b=>!b.is_pj&&b.active)
    lines.push(`*Pane & Salute — Produção ${dLabel}*\n`)
    bds.forEach(b => {
      const vals = stores.map(s => ordMap[s]?.[b.id]?.quantity || 0)
      if (vals.reduce((a,c)=>a+c,0) > 0) lines.push(`${b.name}  ${vals[0]}+${vals[1]}+${vals[2]}`)
    })
    const oEX = storeOrderNote(Object.values(ordMap['ex']||{}))
    const oJC = storeOrderNote(Object.values(ordMap['jc']||{}))
    const oJA = storeOrderNote(Object.values(ordMap['ja']||{}))
    if (oEX||oJC||oJA) { lines.push(''); if(oEX)lines.push(`_Obs EX: ${oEX}_`); if(oJC)lines.push(`_Obs JC: ${oJC}_`); if(oJA)lines.push(`_Obs JA: ${oJA}_`) }
    const pjSv = ordMap['pj'] || {}
    const pjItems = breads.filter(b=>b.is_pj&&b.active&&(pjSv[b.id]?.quantity||0)>0)
    if (pjItems.length) {
      const fr = Object.values(pjSv)[0] as any
      lines.push(''); lines.push(`*PJ — ${fr?.pj_client||'—'} · ${fr?.pj_delivery_date||'—'}*`)
      pjItems.forEach(p => lines.push(`${p.name}: ${pjSv[p.id]?.quantity||0}`))
    }
    const text = lines.join('\n')
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(()=>showToast('Copiado! Cole no WhatsApp.')).catch(()=>prompt('Copie:',text))
    else prompt('Copie:',text)
  }

  // ── derived ──────────────────────────────────────────────────────
  const todayBreads = breads.filter(b=>!b.is_pj&&b.active&&parseDays(b.days).includes(delivIdx))
  const pjBreads = breads.filter(b=>b.is_pj&&b.active)
  const calcTotal = (store: Store) => {
    const bds = store==='pj' ? pjBreads : todayBreads
    return bds.reduce((a,b) => a + (qtys[`${store}-${b.id}`]||0), 0)
  }

  const tabDefs = currentUser === 'rodrigo'
    ? [{label:'JC',store:'jc'},{label:'JA',store:'ja'},{label:'Relatório',store:null},{label:'Admin',store:null}]
    : currentUser === 'marselle'
    ? [{label:'Loja EX',store:'ex'},{label:'Histórico',store:null}]
    : currentUser === 'gustavo'
    ? [{label:'Loja JC',store:'jc'},{label:'Histórico',store:null}]
    : currentUser === 'lojaJa'
    ? [{label:'Loja JA',store:'ja'},{label:'Histórico',store:null}]
    : [{label:'Histórico',store:null}]  // Elis: pedidos PJ migraram pro módulo dedicado /pedidos-pj

  // ── histórico: carrega ao abrir a aba e a cada troca de data ──────
  const reportTabLabel = tabDefs[activeTab]?.label
  // Geolar usa só a folha; antes de resolver o perfil também não há histórico aberto.
  const reportTabActive = currentUser !== null && currentUser !== 'geolar'
    && (reportTabLabel === 'Relatório' || reportTabLabel === 'Histórico')
  useEffect(() => {
    if (reportTabActive) loadReport(reportDate)
  }, [reportTabActive, reportDate, loadReport])

  // ── render helpers ───────────────────────────────────────────────
  const setQty = (key: string, val: number) => {
    orderFormChangeRef.current++
    const quantity = Math.max(0, val)
    setQtys(prev=>({...prev,[key]:quantity}))
    if (key.startsWith('jc-') || key.startsWith('ja-')) {
      setReuseProposalQtys(prev => ({
        ...prev,
        [key]: reusePlans[key]?.status === 'confirmed'
          ? prev[key] ?? reusePlans[key].proposedQuantity
          : clampReuseProposal(prev[key] ?? 0, quantity, (pendingLeftovers[key] ?? 0) + (prev[key] ?? 0)),
      }))
    }
  }

  const setReuseProposal = (key: string, val: number) => {
    if (reusePlans[key]?.status === 'confirmed') return
    orderFormChangeRef.current++
    setReuseProposalQtys(prev => ({
      ...prev,
      [key]: clampReuseProposal(val, qtys[key] ?? 0, (pendingLeftovers[key] ?? 0) + (prev[key] ?? 0)),
    }))
  }

  // ── Render ───────────────────────────────────────────────────────
  if ((screen === 'init' || screen === 'login') && initialLoadError) return (
    <div className="ps-canvas">
      <div className="ps-shell">
        <div className="ps-empty" style={{ margin:24 }}>
          <p>{initialLoadError}</p>
          {currentUser
            ? <button className="ps-btn primary" onClick={() => login(currentUser)}>Tentar novamente</button>
            : <button className="ps-btn primary" onClick={logout}>Sair</button>}
        </div>
      </div>
    </div>
  )
  if (screen === 'init' || screen === 'login') return (
    <div style={{ display:'flex', alignItems:'center', justifyContent:'center', height:'100vh', color:'var(--muted)' }}>
      <p>Carregando...</p>
    </div>
  )
  if (screen === 'geolar') return (
    <GeolarScreen
      breads={breads} orders={geolarOrders} geolarDate={geolarDate}
      enc={geolarEnc} sheetStatus={geolarSheetStatus}
      delivIdx={delivIdx}
      reuseGate={geolarReuseGate}
      onDateChange={loadGeolar}
      onWhatsApp={()=>generateWhatsApp(geolarOrders, geolarDate)}
      onOpenPending={()=>router.push(`/sobras/pendencias?date=${encodeURIComponent(geolarDate)}&store=jc`)}
      onRefreshReuse={()=>void loadGeolarReuseGate(geolarDate)}
      onLogout={logout}
      loading={loading} loadingMsg={loadingMsg}
    />
  )

  // main screen
  const activeStore = (tabDefs[activeTab]?.store as Store|null)
  const isOrderTab = activeStore === 'jc' || activeStore === 'ja' || activeStore === 'ex' || activeStore === 'pj'
  const isReportTab = reportTabActive
  const isAdminTab = tabDefs[activeTab]?.label === 'Admin'
  const planningImport = (activeStore === 'jc' || activeStore === 'ja') && productionPlanForOrder?.productionDate === orderDate
    && storeNeedsOrderConversion(productionPlanForOrder.items, activeStore)
    ? {
      status: productionPlanForOrder.status,
      total: productionPlanForOrder.storeTotals[activeStore],
    }
    : null

  const globalUser = getCurrentUser()
  const displayName = globalUser?.displayName ?? ''
  const userName = displayName || (currentUser === 'rodrigo' ? 'Rodrigo' : currentUser === 'gustavo' ? 'Gustavo' : currentUser === 'marselle' ? 'Marselle' : 'Elis')
  const avatarColor = currentUser === 'rodrigo' ? '#8E4E22' : currentUser === 'gustavo' ? '#8E4E22' : currentUser === 'marselle' ? '#2C7A8C' : '#A8392B'
  const userInitial = userName.trim().charAt(0).toUpperCase()

  const hoursLeft = getHoursLeft()
  const dlUrgent = isLocked || hoursLeft <= 2
  const dlTitle = isLocked ? 'Pedidos encerrados' : hoursLeft <= 2 ? 'Prazo encerrando' : 'Pedido aberto'
  const dlSub = isLocked ? 'Reabrem às 04h00'
    : hoursLeft <= 2 ? `Menos de ${hoursLeft}h — encerra às 04h00`
    : `Pães de ${deliveryDayLabel(delivIdx)} · até 04h00`

  return (
    <div className="ps-canvas">
      <div className="ps-shell ps-fadein">
        {/* Header */}
        <header className="ps-header">
          <div className="ps-wordmark" onClick={logout} style={{cursor:'pointer'}}>
            <div className="ps-mark">P</div>
            <div className="ps-brand">
              <b>Pane &amp; Salute</b>
              <span>Produção{syncState==='syncing'?' · sincronizando':syncState==='error'?' · erro':''}</span>
            </div>
          </div>
          <div className="ps-userwrap">
            <div className="ps-userchip">
              <div className="ps-avatar" style={{background:avatarColor}}>{userInitial}</div>
              <b>{userName}</b>
            </div>
            <button className="ps-iconbtn" onClick={logout} title="Sair" aria-label="Sair"><LogOut size={18} strokeWidth={1.85}/></button>
          </div>
        </header>

        {/* Banner de prazo */}
        <div className={'ps-deadline' + (dlUrgent ? ' urgent' : '')}>
          <div className="ps-dl-ic">{dlUrgent ? <AlarmClock size={19} strokeWidth={1.85}/> : <Clock size={19} strokeWidth={1.85}/>}</div>
          <div className="ps-dl-txt"><b>{dlTitle}</b><span>{dlSub}</span></div>
        </div>

        <div className="ps-pad" style={{paddingBottom:176}}>
          {/* Abas */}
          <div className="ps-tabs" role="tablist">
            {tabDefs.map((t,i) => (
              <button key={i} role="tab" aria-selected={i===activeTab} className="ps-tab" onClick={()=>setActiveTab(i)}>{t.label}</button>
            ))}
          </div>

          {isOrderTab && activeStore && copyNotice[activeStore as Store]?.targetDate === orderDate && (() => {
            const notice = copyNotice[activeStore as Store]!
            return (
              <div role="status" style={{ marginBottom: 12, padding: '12px 14px', border: '1px solid var(--honey-line)', borderRadius: 'var(--r-ctrl)', background: 'var(--honey-tint)', fontSize: 13 }}>
                <b style={{ display: 'block', fontSize: 14 }}>Cópia de {dateLabel(notice.sourceDate)} ainda não salva</b>
                <span>Confira as quantidades e aperte Salvar pedido. Sem salvar, o pedido de {dateLabel(notice.targetDate)} continua como estava.</span>
                {notice.leftOut.length > 0 && (
                  <span style={{ display: 'block', marginTop: 6 }}>Ficaram de fora porque não são feitos neste dia: {notice.leftOut.join(', ')}.</span>
                )}
              </div>
            )
          })()}
          {isOrderTab && activeStore && (
            <OrderForm
              store={activeStore as Store}
              breads={activeStore==='pj'?pjBreads:todayBreads}
              isPJ={activeStore==='pj'}
              delivIdx={delivIdx}
              isLocked={isLocked}
              qtys={qtys}
              pendingLeftovers={pendingLeftovers}
              reuseProposalQtys={reuseProposalQtys}
              reusePlans={reusePlans}
              canProposeReuse={currentUser === 'rodrigo'}
              planningImport={planningImport}
              planningImportSaving={planningImportSaving}
              obs={obsMap[activeStore]||''}
              pjClient={pjClient}
              pjDate={pjDate}
              onDelivChange={changeDelivDay}
              onQtyChange={(key,val)=>setQty(key,val)}
              onReuseChange={(key,val)=>setReuseProposal(key,val)}
              onImportPlanning={(activeStore === 'jc' || activeStore === 'ja')
                ? () => importPlanningAsOrder(activeStore)
                : undefined}
              onObsChange={(obs)=>setObsMap(prev=>({...prev,[activeStore]:obs}))}
              onPjClientChange={setPjClient}
              onPjDateChange={setPjDate}
            />
          )}
          {isReportTab && (
            <ReportView
              currentUser={currentUser!}
              storeFilter={currentUser==='marselle'?'ex':currentUser==='gustavo'?'jc':currentUser==='lojaJa'?'ja':currentUser==='elis'?'pj':undefined}
              breads={breads}
              reportDate={reportDate}
              reportOrders={reportOrders}
              pjBreads={pjBreads}
              onDateChange={changeReportDate}
              baseTargetDate={orderDate}
              onUseAsBase={stores=>void copyReportToOrderForm(stores)}
              onRefresh={()=>loadReport(reportDate)}
            />
          )}
          {isAdminTab && (
            <AdminView
              breads={breads}
              orders={orders}
              delivIdx={delivIdx}
              pjBreads={pjBreads}
              todayBds={todayBreads}
              onNewBread={openNewBread}
              onEditBread={openEditBread}
              onDeleteBread={confirmDelete}
              onToggleBread={toggleBread}
              onWhatsApp={()=>generateWhatsApp(orders)}
            />
          )}
        </div>

        {/* Barra de total */}
        {isOrderTab && !isLocked && activeStore && (
          <div className="ps-totalbar">
            <div className="ps-total-num"><b>{calcTotal(activeStore as Store)}</b><span>unidades</span></div>
            <button className="ps-save" disabled={saving} onClick={()=>saveOrder(activeStore as Store)}>
              <Save size={19} strokeWidth={1.85}/>{saving ? 'Salvando...' : activeStore==='pj'?'Salvar pedido PJ':'Salvar pedido'}
            </button>
          </div>
        )}

      {/* Modal */}
      {modal !== 'none' && (
        <div className="modal-overlay open" onClick={e=>{if(e.target===e.currentTarget)setModal('none')}}>
          <div className="modal-sheet">
            <div className="modal-handle"/>
            {(modal==='new-bread'||modal==='edit-bread') && (
              <BreadFormModal
                editingBread={editingBread}
                form={breadForm}
                onChange={setBreadForm}
                onSave={saveBreadForm}
                onCancel={()=>setModal('none')}
                saving={saving}
              />
            )}
            {modal==='confirm-delete' && deletingBread && (
              <div style={{padding:'20px 16px'}}>
                <h3 style={{marginBottom:12}}>Excluir {deletingBread.is_pj?'item PJ':'pão'}</h3>
                <p>Excluir <strong>{deletingBread.name}</strong>? Esta ação não pode ser desfeita.</p>
                <div style={{display:'flex',gap:10,marginTop:20}}>
                  <button className="btn btn-action danger" onClick={deleteBread} disabled={saving}>Excluir</button>
                  <button className="btn btn-action" onClick={()=>setModal('none')}>Cancelar</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Loading overlay */}
      {loading && (
        <div className="loading-overlay" style={{display:'flex'}}>
          <div className="spinner"/>
          <p>{loadingMsg}</p>
        </div>
      )}

        {/* Toast */}
      </div>
    </div>
  )
}

// ── Sub-components ──────────────────────────────────────────────────

function LoginScreen({ onLogin }: { onLogin:(u:UserKey)=>void }) {
  return (
    <div className="login-page">
      <div className="login-logo">
        <h1>Pane &amp; Salute</h1>
        <p>PRODUÇÃO</p>
        <div className="tagline">Cardápio do dia</div>
      </div>
      <div className="login-card">
        {[
          {key:'rodrigo',name:'Rodrigo',role:'Dono',cls:'av-amber'},
          {key:'marselle',name:'Marselle',role:'Expedição (EX)',cls:'av-teal'},
          {key:'elis',name:'Elis',role:'PJ',cls:'av-coral'},
          {key:'geolar',name:'Geolar',role:'Produção',cls:'av-gray'},
        ].map(u=>(
          <button key={u.key} className="login-btn" onClick={()=>onLogin(u.key as UserKey)}>
            <div className={`login-avatar ${u.cls}`}>{u.name[0]}</div>
            <div className="login-info">
              <div className="name">{u.name}</div>
              <div className="role">{u.role}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}

interface OrderFormProps {
  store:Store; breads:Bread[]; isPJ:boolean; delivIdx:number; isLocked:boolean
  qtys:Record<string,number>; obs:string; pjClient:string; pjDate:string
  pendingLeftovers:Record<string,number>
  reuseProposalQtys:Record<string,number>
  reusePlans:Record<string,ReusePlanSummary>
  canProposeReuse:boolean
  planningImport:{ status: ProductionPlanStatus; total: number }|null
  planningImportSaving:boolean
  onDelivChange:(idx:number)=>void
  onQtyChange:(key:string,val:number)=>void
  onReuseChange:(key:string,val:number)=>void
  onImportPlanning?:()=>void
  onObsChange:(obs:string)=>void
  onPjClientChange:(v:string)=>void
  onPjDateChange:(v:string)=>void
}

function OrderForm({ store, breads, isPJ, delivIdx, isLocked, qtys, pendingLeftovers, reuseProposalQtys, reusePlans, canProposeReuse, planningImport, planningImportSaving, obs, pjClient, pjDate, onDelivChange, onQtyChange, onReuseChange, onImportPlanning, onObsChange, onPjClientChange, onPjDateChange }:OrderFormProps) {
  const storeName = {jc:'Julio de Castilhos',ja:'Jardim América',ex:'Exposição',pj:'PJ'}[store]||store.toUpperCase()

  return (
    <div className="ps-fadein">
      {isPJ ? (
        <>
          <div className="ps-label">Cliente</div>
          <input className="ps-input" style={{width:'100%'}} type="text" placeholder="Nome do cliente" value={pjClient} onChange={e=>onPjClientChange(e.target.value)} disabled={isLocked}/>
          <div className="ps-label">Data de entrega</div>
          <input className="ps-input" style={{width:'100%'}} type="date" value={pjDate} onChange={e=>onPjDateChange(e.target.value)} disabled={isLocked}/>
        </>
      ) : (
        <>
          <div className="ps-label">Pães para qual dia?</div>
          <div className="ps-days" role="group">
            {[1,2,3,4,5,6].map(i=>(
              <button key={i} className="ps-day" aria-pressed={i===delivIdx} onClick={()=>onDelivChange(i)}>{DAYS_PT[i]}</button>
            ))}
          </div>
        </>
      )}

      {!isPJ && planningImport && (
        <div style={{ marginTop: 12, padding: '12px 14px', border: '1px solid var(--honey-line)', borderRadius: 'var(--r-ctrl)', background: 'var(--honey-tint)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <CalendarCheck size={18} />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <b style={{ fontSize: 14 }}>Planejamento salvo</b>
              <small style={{ color: 'var(--ink-soft)', fontWeight: 700 }}>
                {planningImport.total} pães · {PRODUCTION_PLAN_STATUS_LABELS[planningImport.status]}
              </small>
            </span>
          </div>
          <button
            type="button"
            className="ps-btn primary"
            disabled={isLocked || planningImportSaving || planningImport.total <= 0 || !onImportPlanning}
            onClick={onImportPlanning}
          >
            {planningImportSaving ? 'Gerando...' : 'Transformar em Pedido'}
          </button>
        </div>
      )}

      <div className="ps-section">
        <div className="bar"/>
        <b>{isPJ ? 'Itens do pedido' : DAY_FULL_PT[delivIdx]}</b>
        <span className="meta">{storeName}</span>
      </div>

      {breads.length === 0 ? (
        <div className="ps-empty">Nenhum pão disponível para {DAY_FULL_PT[delivIdx]}.</div>
      ) : (
        <div className="ps-grid">
          {breads.map(b=>{
            const key = `${store}-${b.id}`
            const val = qtys[key]||0
            const bdays = parseDays(b.days)
            const pending = pendingLeftovers[key] || 0
            const proposal = reuseProposalQtys[key] || 0
            const reusePlan = reusePlans[key]
            const confirmed = reusePlan?.status === 'confirmed'
            // Sobra já confirmada aparece para todos (explica o piso do pedido); propor é só do administrador.
            const canPlanReuse = (store === 'jc' || store === 'ja') && (confirmed || (canProposeReuse && (pending > 0 || Boolean(reusePlan))))
            const reuseLimit = Math.min(val, pending + proposal)
            return (
              <div key={b.id} className={'ps-card'+(val>0?' active':'')}>
                <div className="ps-card-head">
                  <div className="ps-order-bread-title">
                    <div className="ps-pname">{b.name}</div>
                    {(store === 'jc' || store === 'ja') && pending > 0 && <span className="ps-leftover-chip">Sobra: {pending}</span>}
                  </div>
                  {!isPJ && (
                    <div className="ps-pdays">
                      {[1,2,3,4,5,6].map(i=>(
                        <span key={i} className={'ps-pday'+(bdays.includes(i)?' on':'')}>{DAYS_PT[i]}</span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="ps-stepper">
                  <button className="ps-step" disabled={isLocked||val<=0} onClick={()=>onQtyChange(key,val-1)} aria-label="Diminuir"><Minus size={20} strokeWidth={1.85}/></button>
                  <input className={'ps-qty'+(val===0?' zero':'')} type="number" inputMode="numeric" min={0} value={val||''} placeholder="0"
                    onChange={e=>onQtyChange(key,parseInt(e.target.value)||0)} disabled={isLocked}/>
                  <button className="ps-step" disabled={isLocked} onClick={()=>onQtyChange(key,val+1)} aria-label="Aumentar"><Plus size={20} strokeWidth={1.85}/></button>
                </div>
                {canPlanReuse && (
                  <div className="ps-order-reuse">
                    {confirmed ? (
                      <div className="ps-order-reuse-confirmed">
                        <Check size={16} />
                        <span><b>{reusePlan.confirmedQuantity} da sobra confirmados</b><small>Já descontados da produção nova.</small></span>
                      </div>
                    ) : (
                      <>
                        <div className="ps-order-reuse-label"><span>Pretendo usar da sobra</span><small>Geolar ainda vai conferir</small></div>
                        <div className="ps-stepper compact">
                          <button className="ps-step" disabled={isLocked||proposal<=0} onClick={()=>onReuseChange(key,proposal-1)} aria-label="Diminuir uso da sobra"><Minus size={18} strokeWidth={1.85}/></button>
                          <input className={'ps-qty'+(proposal===0?' zero':'')} type="number" inputMode="numeric" min={0} max={reuseLimit} value={proposal||''} placeholder="0"
                            onChange={e=>onReuseChange(key,parseInt(e.target.value)||0)} disabled={isLocked}/>
                          <button className="ps-step" disabled={isLocked||proposal>=reuseLimit} onClick={()=>onReuseChange(key,proposal+1)} aria-label="Aumentar uso da sobra"><Plus size={18} strokeWidth={1.85}/></button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="ps-label">Observações</div>
      <textarea className="ps-textarea" placeholder="Ex: reforçar baguete, pegar croissant do congelado..." value={obs} onChange={e=>onObsChange(e.target.value)} disabled={isLocked}/>

      {isLocked && <div style={{marginTop:12,padding:'10px 14px',background:'var(--berry-tint)',border:'1px solid #E6B5AC',borderRadius:'var(--r-ctrl)',fontSize:13,color:'var(--berry)',fontWeight:600}}>Pedidos encerrados. Reabrem às 04h00.</div>}
    </div>
  )
}

interface ReportProps {
  currentUser:string; storeFilter?:string; breads:Bread[]; reportDate:string
  reportOrders:OrderMap; pjBreads:Bread[]
  onDateChange:(d:string)=>void; baseTargetDate:string; onUseAsBase:(stores:OrderCopyStore[])=>void; onRefresh:()=>void
}

// Substitui o antigo "Duplicar para hoje", que apagava o pedido de hoje. Este só
// preenche o formulário do dia escolhido; nada é gravado até o Salvar pedido.
function UseAsBaseButton({ label, baseTargetDate, onClick }:{ label:string; baseTargetDate:string; onClick:()=>void }) {
  return (
    <div style={{marginTop:'1rem',paddingTop:'1rem',borderTop:'1px solid var(--border)'}}>
      <div style={{fontSize:13,color:'var(--text-muted)',marginBottom:8}}>
        Copia estas quantidades para o pedido de {dateLabel(baseTargetDate)}. Nada é salvo até você conferir e apertar Salvar pedido.
      </div>
      <button className="btn-save" onClick={onClick}>{label}</button>
    </div>
  )
}

function ReportView({ currentUser, storeFilter, breads, reportDate, reportOrders, pjBreads, onDateChange, baseTargetDate, onUseAsBase, onRefresh }:ReportProps) {
  const isToday = reportDate === todayKey()
  const canUseAsBase = reportDate !== baseTargetDate
  const pjSv = reportOrders['pj'] || {}
  const pjItems = pjBreads.filter(b=>(pjSv[b.id]?.quantity||0)>0)

  return (
    <div>
      <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:'1rem',flexWrap:'wrap'}}>
        <span style={{fontSize:12,color:'var(--text-muted)'}}>Data:</span>
        <input type="date" value={reportDate} className="obs-area" style={{width:'auto',padding:'6px 10px',fontSize:13,minHeight:'auto'}} onChange={e=>onDateChange(e.target.value)}/>
        {isToday&&<span style={{fontSize:11,color:'var(--teal)',background:'var(--teal-bg)',border:'1px solid var(--teal-border)',padding:'2px 8px',borderRadius:10}}>hoje</span>}
        <button type="button" onClick={onRefresh} className="obs-area" style={{width:'auto',padding:'6px 10px',fontSize:13,minHeight:'auto',cursor:'pointer'}}>↻ Atualizar</button>
      </div>

      {/* PJ view */}
      {storeFilter==='pj' && (
        <>
          <div className="stat-row">
            <div className="stat-card" style={{gridColumn:'1/-1'}}>
              <div className="lbl">Total PJ</div>
              <div className="val">{pjItems.reduce((a,p)=>a+(pjSv[p.id]?.quantity||0),0)}</div>
            </div>
          </div>
          {!pjItems.length ? <div style={{color:'var(--text-muted)',fontSize:13}}>Nenhum pedido PJ nesta data.</div> : (
            <>
              {Object.values(pjSv)[0] && <div style={{fontSize:13,color:'var(--text-muted)',marginBottom:8}}>
                Cliente: <strong>{(Object.values(pjSv)[0] as any)?.pj_client}</strong> · Entrega: {(Object.values(pjSv)[0] as any)?.pj_delivery_date||'—'}
              </div>}
              <table className="report-table"><thead><tr><th>Item</th><th className="num">Qtd</th></tr></thead>
                <tbody>{pjItems.map(p=><tr key={p.id}><td>{p.name}</td><td className="num">{pjSv[p.id]?.quantity||0}</td></tr>)}</tbody>
              </table>
            </>
          )}
          {/* Sem cópia aqui: pedido PJ tem tela e regras próprias. */}
          <div style={{marginTop:'1rem',paddingTop:'1rem',borderTop:'1px solid var(--border)',fontSize:13,color:'var(--text-muted)'}}>
            Pedido PJ novo ou alterado se faz na tela <Link href="/pedidos-pj">Pedidos PJ</Link>.
          </div>
        </>
      )}

      {/* Single store view */}
      {storeFilter&&storeFilter!=='pj' && (() => {
        const sv = reportOrders[storeFilter] || {}
        const storeLabel = {ex:'Exposição',jc:'Julio de Castilhos',ja:'Jardim América'}[storeFilter]||storeFilter.toUpperCase()
        return (
          <>
            <ProductionOrderHistory storeLabel={storeLabel} breads={breads} orders={sv}/>
            {canUseAsBase && (storeFilter==='ex'||storeFilter==='jc') && (
              <UseAsBaseButton label="Usar como base do pedido" baseTargetDate={baseTargetDate} onClick={()=>onUseAsBase([storeFilter])}/>
            )}
          </>
        )
      })()}

      {/* Consolidated view (rodrigo) */}
      {!storeFilter && (() => {
        const stores: Store[] = ['ex','jc','ja']
        const regularBreads = breads.filter(b=>!b.is_pj&&b.active)
        const tots: Record<string,number> = { ex:0, jc:0, ja:0 }
        stores.forEach(s=>{ regularBreads.forEach(b=>{ tots[s]+=(reportOrders[s]?.[b.id]?.quantity||0) }) })
        const grand = Object.values(tots).reduce((a,c)=>a+c,0)
        return (
          <>
            <div className="stat-row">
              {stores.map(s=><div key={s} className="stat-card"><div className="lbl">{s.toUpperCase()}</div><div className="val">{tots[s]}</div></div>)}
            </div>
            <div style={{marginTop:'.75rem'}}><StoreOrderNotes orders={reportOrders} stores={stores}/></div>
            {/* O Forno e o Relatorio respondem perguntas diferentes e nada na tela dizia
                isso. Quem planeja olhando so este numero subestima, porque a producao PJ
                pode ser maior que a das lojas somadas. */}
            <div style={{marginTop:'.75rem',padding:'.6rem .75rem',border:'1px solid var(--border)',borderRadius:8,fontSize:13,color:'var(--text-muted)'}}>
              Este relatório conta <strong>só os pedidos das lojas</strong>. A produção PJ é programada à parte e não entra nestes números. O total do que vai ao forno está na tela <strong>Forno</strong>.
            </div>
            {grand===0 ? <div style={{color:'var(--text-muted)',fontSize:13}}>Nenhum pedido nesta data.</div> : <>
              <div className="section-label">Pedidos de {dateLabel(reportDate)}</div>
              <table className="report-table">
                <thead><tr><th>Pão</th><th className="num">EX</th><th className="num">JC</th><th className="num">JA</th><th className="num">Total</th></tr></thead>
                <tbody>
                  {regularBreads.filter(b=>stores.some(s=>(reportOrders[s]?.[b.id]?.quantity||0)>0)).map(b=>{
                    const vals = stores.map(s=>reportOrders[s]?.[b.id]?.quantity||0)
                    return <tr key={b.id}><td>{b.name}</td>{vals.map((v,i)=><td key={i} className={`num${v===0?' zero':''}`}>{v===0?'—':v}</td>)}<td className="num">{vals.reduce((a,c)=>a+c,0)}</td></tr>
                  })}
                  <tr><td>Total</td>{stores.map(s=><td key={s} className="num">{tots[s]}</td>)}<td className="num">{grand}</td></tr>
                </tbody>
              </table>
              {pjItems.length>0&&<>
                <div className="section-label" style={{marginTop:20}}>PJ — {(Object.values(pjSv)[0] as any)?.pj_client||'—'} · {(Object.values(pjSv)[0] as any)?.pj_delivery_date||'—'}</div>
                <table className="report-table"><thead><tr><th>Item</th><th className="num">Qtd</th></tr></thead>
                  <tbody>{pjItems.map(p=><tr key={p.id}><td>{p.name}</td><td className="num">{pjSv[p.id]?.quantity||0}</td></tr>)}</tbody>
                </table>
              </>}
            </>}
            {canUseAsBase && (
              <UseAsBaseButton label="Usar JC e JA como base do pedido" baseTargetDate={baseTargetDate} onClick={()=>onUseAsBase(['jc','ja'])}/>
            )}
          </>
        )
      })()}
    </div>
  )
}

interface AdminProps {
  breads:Bread[]; orders:OrderMap; delivIdx:number; pjBreads:Bread[]; todayBds:Bread[]
  onNewBread:(isPJ:boolean)=>void; onEditBread:(b:Bread)=>void
  onDeleteBread:(b:Bread)=>void; onToggleBread:(b:Bread)=>void; onWhatsApp:()=>void
}

function AdminView({ breads, orders, delivIdx, pjBreads, todayBds, onNewBread, onEditBread, onDeleteBread, onToggleBread, onWhatsApp }:AdminProps) {
  const regular = breads.filter(b=>!b.is_pj)
  const pj = breads.filter(b=>b.is_pj)
  const stores: Store[] = ['ex','jc','ja']

  // Print preview
  let grand = 0
  const printRows = todayBds.map(b=>{
    const vals = stores.map(s=>orders[s]?.[b.id]?.quantity||0)
    const tot = vals.reduce((a,c)=>a+c,0); grand+=tot
    return { ...b, vals, tot }
  }).filter(b=>b.tot>0)

  return (
    <div>
      {/* Pães das lojas: só consulta. Nome, dias e ativo vêm do Catálogo, que
          cria e mantém o pão (marcação Lojas). Editar aqui fazia os dois
          cadastros discordarem, e pão novo cadastrado só no Catálogo nunca
          chegava ao Planejamento. */}
      <div className="section-header">
        <div className="section-label" style={{margin:0}}>Pães das lojas ({regular.length})</div>
        <Link className="btn-save" style={{padding:'6px 14px',fontSize:12,textDecoration:'none'}} href="/produtos">Abrir o Catálogo</Link>
      </div>
      <div style={{color:'var(--text-muted)',fontSize:13,marginBottom:12}}>
        Para cadastrar ou mudar nome, dias ou se o pão está na produção, use o Catálogo: Fabricação própria, com <b>Lojas</b> marcado.
      </div>
      {regular.map(b=>(
        <div key={b.id} className={`admin-item${b.active?'':' inactive'}`}>
          <div className="admin-info">
            <div className="admin-name">{b.name}</div>
            <div className="admin-meta">
              {b.active ? '' : 'fora da produção · '}
              {parseDays(b.days).length===7?'todos os dias':parseDays(b.days).length===0?'sem dias marcados':parseDays(b.days).map(d=>DAYS_PT[d]).join(' · ')}
            </div>
          </div>
        </div>
      ))}

      {/* PJ items */}
      <div className="section-header" style={{marginTop:24}}>
        <div className="section-label" style={{margin:0}}>Itens PJ ({pj.length})</div>
        <button className="btn-save" style={{padding:'6px 14px',fontSize:12}} onClick={()=>onNewBread(true)}>+ Novo item PJ</button>
      </div>
      {!pj.length&&<div style={{color:'var(--text-muted)',fontSize:13,marginBottom:12}}>Nenhum item PJ.</div>}
      {pj.map(b=>(
        <div key={b.id} className={`admin-item${b.active?'':' inactive'}`}>
          <div className="admin-info">
            <div className="admin-name">{b.name}</div>
            <div className="admin-meta">Item exclusivo PJ</div>
          </div>
          <div className="admin-actions">
            <button className="icon-btn edit" onClick={()=>onEditBread(b)}>✎</button>
            <button className="icon-btn del" onClick={()=>onDeleteBread(b)}>✕</button>
            <button className={`toggle${b.active?' on':''}`} onClick={()=>onToggleBread(b)}/>
          </div>
        </div>
      ))}

      {/* Print preview */}
      <div className="section-label" style={{marginTop:24}}>Pré-visualização — Geolar</div>
      <div className="print-card">
        <h3>Pane &amp; Salute — Produção</h3>
        <div className="pmeta">Para {DAYS_PT[delivIdx]} · Gerado {new Date().toLocaleString('pt-BR')}</div>
        <div className="print-row ph"><span>Pão</span><span>EX</span><span>JC</span><span>JA</span><span>Total</span></div>
        {printRows.map(b=>(
          <div key={b.id} className="print-row">
            <span className="pname">{b.name}</span>
            {b.vals.map((v,i)=><span key={i}>{v}</span>)}
            <span className="ptotal">{b.tot}</span>
          </div>
        ))}
        <div className="print-row" style={{fontWeight:500,marginTop:8,paddingTop:8,borderTop:'1px solid var(--border)'}}>
          <span>TOTAL GERAL</span><span/><span/><span/><span className="ptotal">{grand}</span>
        </div>
      </div>
      <div className="btn-row" style={{marginTop:12}}>
        <button className="btn-save" onClick={onWhatsApp}>Copiar para WhatsApp</button>
        <button className="btn-action" onClick={()=>window.print()}>Imprimir</button>
      </div>
    </div>
  )
}

interface BreadFormModalProps {
  editingBread:Bread|null; form:BreadForm
  onChange:(f:BreadForm)=>void; onSave:()=>void; onCancel:()=>void; saving:boolean
}

function BreadFormModal({ editingBread, form, onChange, onSave, onCancel, saving }:BreadFormModalProps) {
  const toggleDay = (day:number) => {
    const newDays = form.days.includes(day) ? form.days.filter(d=>d!==day) : [...form.days,day]
    onChange({...form,days:newDays})
  }
  return (
    <div style={{padding:'20px 16px'}}>
      <h3 style={{marginBottom:16}}>{editingBread?'Editar':'Cadastrar'} {form.is_pj?'item PJ':'pão'}</h3>
      <div style={{marginBottom:14}}>
        <div className="section-label" style={{marginTop:0}}>Nome</div>
        <input className="obs-area" style={{minHeight:'auto',padding:'8px 12px'}} type="text"
          placeholder={form.is_pj?'Ex: Pão Fatiado PJ...':'Ex: Ciabatta, Baguete integral...'}
          value={form.name} onChange={e=>onChange({...form,name:e.target.value})}/>
      </div>
      {!form.is_pj && (
        <div style={{marginBottom:14}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}}>
            <div className="section-label" style={{margin:0}}>Dias disponíveis</div>
            <button type="button" className="btn-action sm" style={{fontSize:11,padding:'3px 10px'}}
              onClick={()=>onChange({...form,days:[1,2,3,4,5,6]})}>Seg–Sáb</button>
          </div>
          <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
            {DAYS_PT.map((d,i)=>(
              <button key={i} onClick={()=>i!==0&&toggleDay(i)} style={{
                padding:'6px 12px',borderRadius:'var(--radius-sm)',fontSize:12,fontWeight:500,cursor:i===0?'not-allowed':'pointer',
                opacity:i===0?0.35:1,fontFamily:'inherit',
                border:`1px solid ${form.days.includes(i)?'var(--amber-border)':'var(--border)'}`,
                background:form.days.includes(i)?'var(--amber-bg)':'var(--surface)',
                color:form.days.includes(i)?'var(--amber)':'var(--text-muted)'
              }}>{d}</button>
            ))}
          </div>
        </div>
      )}
      <div style={{display:'flex',gap:10,marginTop:20}}>
        <button className="btn-save" onClick={onSave} disabled={saving}>{saving?'Salvando...':editingBread?'Salvar':'Cadastrar'}</button>
        <button className="btn-action" onClick={onCancel}>Cancelar</button>
      </div>
    </div>
  )
}

interface GeolarProps {
  breads:Bread[]; orders:OrderMap; geolarDate:string; delivIdx:number
  enc:{client:string;name:string;qty:number}[]
  sheetStatus:GeolarSheetStatus
  reuseGate:GeolarReuseGateState
  onDateChange:(d:string)=>void; onWhatsApp:()=>void; onOpenPending:()=>void; onRefreshReuse:()=>void; onLogout:()=>void
  loading:boolean; loadingMsg:string
}

function GeolarScreen({ breads, orders, enc, sheetStatus, geolarDate, delivIdx, reuseGate, onDateChange, onWhatsApp, onOpenPending, onRefreshReuse, onLogout, loading, loadingMsg }:GeolarProps) {
  const todayBds = breads.filter(b=>!b.is_pj&&b.active)
  const stores: Store[] = ['ex','jc','ja']
  const regularBreadIds = new Set(todayBds.map(bread => bread.id))
  const [pjPrintProduction, setPjPrintProduction] = useState<PjProductionPrintSource[]>([])
  const pjPrintRequestRef = useRef(0)
  const [pjPrintLoads] = useState(createPjPrintLoadTracker)

  const readPjPrintProduction = useCallback(async () => {
    const requestId = ++pjPrintRequestRef.current
    // A folha das lojas precisa continuar útil para quem não pode consultar a
    // programação PJ e também quando a rede falha. Por isso esta leitura é opcional.
    try {
      const currentResult = await supabase.rpc('list_pj_production_for_oven_v2', {
        // A folha regular mostra a proxima saida, mas PJ pode ser antecipado
        // total ou parcialmente. Aqui entra tudo que a Geolar programou hoje,
        // sem filtrar pela data futura de entrega do pedido.
        p_production_date: bakeryDayKey(),
      })
      let data = currentResult.data
      let error = currentResult.error
      if (error && isMissingPjPrintContract(error)) {
        const legacyResult = await supabase.rpc('list_pj_production_for_oven', {
          p_production_date: bakeryDayKey(),
        })
        data = legacyResult.data
        error = legacyResult.error
      }
      if (requestId !== pjPrintRequestRef.current) return
      if (error) {
        setPjPrintProduction([])
        return
      }
      setPjPrintProduction((data ?? []) as PjProductionPrintSource[])
    } catch {
      if (requestId !== pjPrintRequestRef.current) return
      setPjPrintProduction([])
    }
  }, [])

  // Registra cada leitura para o botão de imprimir esperar a mais recente.
  const loadPjPrintProduction = useCallback(
    () => pjPrintLoads.track(readPjPrintProduction()),
    [pjPrintLoads, readPjPrintProduction],
  )

  useEffect(() => {
    void loadPjPrintProduction()
  }, [loadPjPrintProduction])

  useEffect(() => {
    const refreshAfterScheduling = () => void loadPjPrintProduction()
    window.addEventListener('pj-production-scheduled', refreshAfterScheduling)
    return () => window.removeEventListener('pj-production-scheduled', refreshAfterScheduling)
  }, [loadPjPrintProduction])

  const printRows = buildPjPrintSheet(
    breads.map(bread => ({
      breadId: bread.id,
      breadName: bread.name,
      storeQuantities: regularBreadIds.has(bread.id)
        ? stores.map(store => orders[store]?.[bread.id]?.quantity || 0)
        : stores.map(() => 0),
    })),
    pjPrintProduction,
  )
  const grand = printRows.reduce((total, row) => total + row.total, 0)

  const dLabel = (() => { const d=new Date(geolarDate+'T12:00:00'); return d.toLocaleDateString('pt-BR',{weekday:'long',day:'2-digit',month:'2-digit'}) })()

  const hasBreads = printRows.length > 0

  const sheetUnlocked = reuseGate.status === 'ready' && !reuseGate.hasPendingProposal
  const sheetReady = sheetUnlocked && sheetStatus === 'ready'

  // A impressão espera a folha redesenhar com a programação PJ recém-lida.
  const [printPending, setPrintPending] = useState(false)
  const [preparingPrint, setPreparingPrint] = useState(false)
  const [printCancelled, setPrintCancelled] = useState(false)
  useEffect(() => {
    if (!printPending) return
    setPrintPending(false)
    // ↻ Atualizar e a troca de data durante a espera podem fechar a trava de
    // sobras (a tela vira o aviso de bloqueio) ou deixar a folha com a data
    // nova no cabeçalho e os pedidos da anterior. Nos dois casos, nada de papel.
    if (sheetReady) window.print()
    else setPrintCancelled(true)
  }, [printPending, sheetReady])

  const printCancelledNotice = printCancelled && (
    <div className="ps-card no-print" role="status" style={{marginTop:12,borderColor:'var(--honey-line)',background:'var(--honey-tint)',fontSize:13}}>
      A impressão dos pães foi cancelada porque a lista de produção estava sendo atualizada ou ficou bloqueada enquanto a folha era preparada. Espere a lista carregar, confira a data e, com ela liberada, toque em Imprimir pães de novo.
    </div>
  )

  const printBreads = async () => {
    setPrintCancelled(false)
    setPreparingPrint(true)
    void loadPjPrintProduction()
    // Com a conexão parada sem erro, a leitura do PJ pode não terminar. Passado
    // o prazo, a folha sai com o que já está na tela.
    await pjPrintLoads.waitForLatest()
    setPreparingPrint(false)
    setPrintPending(true)
  }

  if (!sheetUnlocked) {
    return (
      <div id="app">
        <div className="topbar">
          <div className="topbar-logo" onClick={onLogout} style={{cursor:'pointer'}}>Pane &amp; Salute</div>
          <span className="topbar-badge tb-gray">Geolar</span>
          <button className="btn-logout" onClick={onLogout}>Sair</button>
        </div>
        <div style={{padding:'16px'}}>
          <div className="no-print" style={{display:'flex',alignItems:'center',gap:8,marginBottom:'1rem'}}>
            <span style={{fontSize:12,color:'var(--text-muted)'}}>Data dos pedidos:</span>
            <input type="date" value={geolarDate} className="obs-area" style={{width:'auto',padding:'6px 10px',fontSize:13,minHeight:'auto'}} onChange={e=>onDateChange(e.target.value)}/>
          </div>
          <div className="ps-card" role="alert" style={{borderColor: reuseGate.status === 'error' ? '#E6B5AC' : 'var(--honey-line)', background: reuseGate.status === 'error' ? 'var(--berry-tint)' : 'var(--honey-tint)'}}>
            <h3 style={{marginTop:0}}>{reuseGate.status === 'error' ? 'Não foi possível conferir as sobras' : reuseGate.status === 'loading' ? 'Conferindo sobras…' : 'Confira as sobras antes da produção'}</h3>
            <p style={{marginBottom:12}}>
              {reuseGate.status === 'error'
                ? 'Atualize a conferência antes de abrir a lista de produção.'
                : reuseGate.status === 'loading'
                  ? 'A lista só será liberada depois dessa conferência.'
                  : 'Existe reaproveitamento aguardando sua confirmação. A lista de produção fica bloqueada até definir o destino.'}
            </p>
            <div className="btn-row">
              {reuseGate.status === 'error' && <button className="btn-action" onClick={onRefreshReuse}>Tentar novamente</button>}
              <button className="btn-action" onClick={onOpenPending}>Conferir sobras e reaproveitamento</button>
            </div>
          </div>
          {printCancelledNotice}
        </div>
      </div>
    )
  }

  return (
    <div id="app">
      <div className="topbar">
        <div className="topbar-logo" onClick={onLogout} style={{cursor:'pointer'}}>Pane &amp; Salute</div>
        <span className="topbar-badge tb-gray">Geolar</span>
        <button className="btn-logout" onClick={onLogout}>Sair</button>
      </div>
      <div style={{padding:'16px'}}>
        <div className="no-print" style={{display:'flex',alignItems:'center',gap:8,marginBottom:'1rem'}}>
          <span style={{fontSize:12,color:'var(--text-muted)'}}>Data dos pedidos:</span>
          <input type="date" value={geolarDate} className="obs-area" style={{width:'auto',padding:'6px 10px',fontSize:13,minHeight:'auto'}} onChange={e=>onDateChange(e.target.value)}/>
        </div>
        <button className="btn-action no-print" style={{width:'100%',marginBottom:12}} onClick={onOpenPending}>
          Conferir sobras e reaproveitamento
        </button>

        {/* Folha, imprimir e copiar só com pedidos e encomendas da data escolhida. */}
        {sheetStatus === 'error' ? (
          <div className="ps-card" role="alert" style={{borderColor:'#E6B5AC',background:'var(--berry-tint)'}}>
            <h3 style={{marginTop:0}}>Não foi possível carregar os pedidos</h3>
            <p style={{marginBottom:12}}>Os pedidos das lojas ou as encomendas de {dLabel} não carregaram. Tente de novo para ver, imprimir ou copiar a lista.</p>
            <div className="btn-row">
              <button className="btn-action" onClick={()=>onDateChange(geolarDate)}>Tentar novamente</button>
            </div>
          </div>
        ) : sheetStatus === 'loading' ? (
          <div className="ps-card" role="status" style={{fontSize:13}}>
            Carregando a lista de produção de {dLabel}…
          </div>
        ) : (<>
          <StoreOrderNotes orders={orders} stores={stores}/>
          <div className="print-card">
            <h3>Pane &amp; Salute — Produção</h3>
            <div className="pmeta">Para {dLabel} · Gerado {new Date().toLocaleString('pt-BR')}</div>
            <div className="print-row print-row-pj ph"><span>Produto</span><span>EX</span><span>JC</span><span>JA</span><span>Total</span></div>
            {!printRows.length && <div style={{color:'var(--text-muted)',fontSize:13,padding:'12px 0',textAlign:'center'}}>Nenhum pedido para esta data.</div>}
            {printRows.map(b=>(
              <div key={b.breadId} className="print-row print-row-pj">
                <span className="pname">{b.breadName}</span>
                {b.storeQuantities.map((quantity,index)=><span key={index}>{quantity}</span>)}
                <span className="ptotal">
                  {b.total}
                  {b.pjQuantity !== null && <span className="print-pj-quantity"> ({b.pjQuantity} PJ)</span>}
                </span>
                {/* Linha própria, na largura toda e com quebra: dentro do Total
                    (sem quebra) a frase espremeria o nome do pão no celular. */}
                {b.pjWeightPending && (
                  <span style={{gridColumn:'1 / -1',textAlign:'left',whiteSpace:'normal',fontSize:11,color:'var(--text-muted)'}}>
                    + PJ por peso sem conversão em peças: ver o aviso no Forno
                  </span>
                )}
              </div>
            ))}
            {printRows.length>0&&<div className="print-row print-row-pj" style={{fontWeight:500,marginTop:8,paddingTop:8,borderTop:'1px solid var(--border)'}}>
              <span>TOTAL GERAL</span><span/><span/><span/><span className="ptotal">{grand}</span>
            </div>}
          </div>

          {/* Botões da lista de pães */}
          <div className="btn-row" style={{marginTop:10}}>
            <button className="btn-save" disabled={!hasBreads || preparingPrint} onClick={()=>void printBreads()}>
              {preparingPrint ? 'Preparando impressão…' : '🖨 Imprimir pães'}
            </button>
            <button className="btn-action" disabled={!hasBreads} onClick={()=>onWhatsApp()}>📋 Copiar texto</button>
          </div>
        </>)}
        {printCancelledNotice}

        {/* Encomendas marcadas pra produção neste dia */}
        {sheetStatus === 'ready' && enc.length > 0 && (
          <div className="print-card" style={{marginTop:16}}>
            <h3>🎂 Encomendas a produzir</h3>
            <div className="pmeta">Para {dLabel}</div>
            {Array.from(new Set(enc.map(e=>e.client))).map(client => (
              <div key={client} style={{marginTop:8}}>
                <div style={{fontSize:12,fontWeight:600,color:'var(--text-muted)',textTransform:'uppercase',letterSpacing:'.04em'}}>{client}</div>
                {enc.filter(e=>e.client===client).map((e,i)=>(
                  <div key={i} style={{display:'flex',justifyContent:'space-between',padding:'3px 0',fontSize:13}}>
                    <span>{e.name}</span><strong>{e.qty}</strong>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        <PjProductionPlanningPanel />

        <div className="btn-row" style={{marginTop:16}}>
          <button className="btn-action" onClick={()=>onDateChange(geolarDate)}>↻ Atualizar</button>
        </div>
      </div>

      {loading&&<div className="loading-overlay" style={{display:'flex'}}><div className="spinner"/><p>{loadingMsg}</p></div>}
    </div>
  )
}
