'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { HandCoins, Plus, RefreshCw } from 'lucide-react'
import ReceivableForm from '@/components/ReceivableForm'
import ReceivableList from '@/components/ReceivableList'
import ReceivablePaymentDialog from '@/components/ReceivablePaymentDialog'
import PjOrdersToBillPanel from '@/components/PjOrdersToBillPanel'
import BuckWeeksToBillPanel from '@/components/BuckWeeksToBillPanel'
import { loadFinanceAccounts, type FinanceAccountRow } from '@/lib/finance'
import {
  cancelReceivable,
  correctReceivableDueDate,
  formatReceivableMoney,
  getReceivableErrorMessage,
  loadReceivableCustomers,
  loadPjOrdersToBill,
  loadReceivables,
  isLojaClienteOrigin,
  parseDueDateInput,
  reverseReceivableReceipt,
  splitReceivable,
  sortReceivables,
  summarizeReceivables,
  validateDueDateCorrection,
  type PjOrderToBillRow,
  type ReceivableCustomerOption,
  type ReceivableReceiptRow,
  type ReceivableRow,
} from '@/lib/receivables'
import {
  loadBuckReceivableDetails,
  loadLojaClienteWeeksToBill,
  type BuckReceivableDetail,
  type BuckWeekToBillRow,
} from '@/lib/buckWeeklyBilling'
import { formatDateBR, showToast } from '@/lib/utils'
import { discoverPjFlowPilot, type PjFlow } from '@/lib/pjFlowPilot'

export default function ContasReceberPage() {
  const [receivables, setReceivables] = useState<ReceivableRow[]>([])
  const [customers, setCustomers] = useState<ReceivableCustomerOption[]>([])
  const [accounts, setAccounts] = useState<FinanceAccountRow[]>([])
  const [pjOrdersToBill, setPjOrdersToBill] = useState<PjOrderToBillRow[]>([])
  const [buckWeeks, setBuckWeeks] = useState<BuckWeekToBillRow[]>([])
  const [buckDetails, setBuckDetails] = useState<Map<string, BuckReceivableDetail>>(new Map())
  const [pjFlows, setPjFlows] = useState<PjFlow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [paymentTarget, setPaymentTarget] = useState<ReceivableRow | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [rows, customerRows, accountRows, pjRows, flows, buckRows] = await Promise.all([
        loadReceivables(),
        loadReceivableCustomers(),
        loadFinanceAccounts(),
        loadPjOrdersToBill(),
        discoverPjFlowPilot(),
        loadLojaClienteWeeksToBill(),
      ])
      setPjFlows(flows)
      setReceivables(rows)
      setCustomers(customerRows)
      setAccounts(accountRows)
      setPjOrdersToBill(pjRows)
      setBuckWeeks(buckRows)
      // De onde saiu o valor de cada cobrança da Buck: romaneios e ajustes.
      setBuckDetails(await loadBuckReceivableDetails(rows.filter(row => isLojaClienteOrigin(row.origin)).map(row => row.id)))
    } catch (loadError) {
      console.error(loadError)
      setError('Não foi possível carregar as cobranças. Confira sua permissão e tente novamente.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const totals = useMemo(() => summarizeReceivables(receivables), [receivables])
  const ordered = useMemo(() => sortReceivables(receivables), [receivables])

  // O estorno e de um pedaco: os demais recebimentos da cobranca continuam.
  async function handleReverseReceipt(receipt: ReceivableReceiptRow) {
    const reason = window.prompt('Por que este recebimento será estornado?')?.trim()
    if (!reason) return
    setBusyId(receipt.receivable_id)
    try {
      await reverseReceivableReceipt(receipt.id, reason, crypto.randomUUID())
      showToast('Recebimento estornado e retirado do livro.')
      await load()
    } catch (actionError) {
      console.error(actionError)
      showToast(getReceivableErrorMessage(actionError, 'Não foi possível estornar o recebimento.'))
    } finally {
      setBusyId(null)
    }
  }

  async function handleCancel(receivable: ReceivableRow) {
    const reason = window.prompt('Por que esta cobrança será cancelada?')?.trim()
    if (!reason) return
    setBusyId(receivable.id)
    try {
      await cancelReceivable(receivable.id, reason, crypto.randomUUID())
      showToast('Cobrança cancelada e preservada no histórico.')
      await load()
    } catch (actionError) {
      console.error(actionError)
      showToast(getReceivableErrorMessage(actionError, 'Não foi possível cancelar a cobrança.'))
    } finally {
      setBusyId(null)
    }
  }

  function openPjConditions(receivable: ReceivableRow, action: 'due' | 'split'): boolean {
    if (error || loading) { showToast('Recarregue as cobranças antes de alterar condições.'); return true }
    const flow = pjFlows.find(row => receivable.origin === 'pedido_pj' && row.id === receivable.origin_ref)
    if (!flow) return false
    if (!(action === 'due' ? flow.can_correct_due : flow.can_split)) {
      showToast('Sem permissão para alterar estas condições na ficha PJ.'); return true
    }
    window.location.assign(`/pedidos-pj?pedido=${encodeURIComponent(flow.id)}&financeiro=${action}`)
    return true
  }

  async function handleSplit(receivable: ReceivableRow) {
    if (openPjConditions(receivable, 'split')) return
    const resposta = window.prompt('Dividir esta cobrança em quantas vezes? (2 ou 3)', '2')?.trim()
    if (!resposta) return
    const parcelas = Number(resposta)
    if (!Number.isInteger(parcelas) || parcelas < 2) {
      showToast('Informe 2 ou mais parcelas.')
      return
    }
    setBusyId(receivable.id)
    try {
      await splitReceivable(receivable.id, parcelas, crypto.randomUUID())
      showToast(`Cobrança dividida em ${parcelas} parcelas.`)
      await load()
    } catch (actionError) {
      console.error(actionError)
      showToast(getReceivableErrorMessage(actionError, 'Não foi possível dividir a cobrança.'))
    } finally {
      setBusyId(null)
    }
  }

  async function handleCorrectDueDate(receivable: ReceivableRow) {
    if (openPjConditions(receivable, 'due')) return
    const digitado = window.prompt('Novo vencimento (DD/MM/AAAA):', formatDateBR(receivable.due_date))?.trim()
    if (!digitado) return
    const dueDate = parseDueDateInput(digitado)
    if (!dueDate) {
      showToast('Data inválida. Escreva dia, mês e ano, como em 28/09/2026.')
      return
    }
    // O banco decide, mas dizer agora evita fazer a pessoa escrever o motivo
    // para só então descobrir que a data não servia.
    const limite = validateDueDateCorrection(dueDate, receivable)
    if (limite) {
      showToast(limite)
      return
    }
    const reason = window.prompt('Por que o vencimento está sendo alterado?')?.trim()
    if (!reason) return
    setBusyId(receivable.id)
    try {
      await correctReceivableDueDate(receivable.id, dueDate, reason, crypto.randomUUID())
      showToast('Vencimento corrigido.')
      await load()
    } catch (actionError) {
      console.error(actionError)
      showToast(getReceivableErrorMessage(actionError, 'Não foi possível corrigir o vencimento.'))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="ps-canvas">
      <div className="ps-shell">
        <header className="ps-header">
          <div className="ps-wordmark">
            <div className="ps-mark"><HandCoins size={18} /></div>
            <div className="ps-brand"><b>Contas a receber</b><span>Clientes PJ e lojas clientes · quem deve e quanto</span></div>
          </div>
          <button className="ps-iconbtn" onClick={() => void load()} aria-label="Atualizar cobranças" title="Atualizar"><RefreshCw size={17} /></button>
        </header>

        <div className="ps-scroll ps-pad">
          <div className="ps-banner honey">
            <b>Quem deve para a padaria</b>
            <small>Ao registrar o recebimento, o dinheiro entra sozinho no livro-caixa, no mês do faturamento.</small>
          </div>

          <div className="ps-fieldrow" style={{ marginTop: 12 }}>
            <div className="ps-card" style={{ flex: 1, borderColor: totals.atrasado > 0 ? 'var(--berry)' : undefined }}>
              <small>Atrasado</small>
              <b style={{ display: 'block', marginTop: 4 }}>{formatReceivableMoney(totals.atrasado)}</b>
            </div>
            <div className="ps-card" style={{ flex: 1 }}>
              <small>A vencer</small>
              <b style={{ display: 'block', marginTop: 4 }}>{formatReceivableMoney(totals.aVencer)}</b>
            </div>
            <div className="ps-card" style={{ flex: 1 }}>
              <small>Já recebido</small>
              <b style={{ display: 'block', marginTop: 4 }}>{formatReceivableMoney(totals.recebidoNoPeriodo)}</b>
            </div>
          </div>

          <PjOrdersToBillPanel orders={pjOrdersToBill} onBilled={load} />

          <BuckWeeksToBillPanel weeks={buckWeeks} onBilled={load} loading={loading} loadError={error} />

          {showForm ? (
            <ReceivableForm
              customers={customers}
              onCancel={() => setShowForm(false)}
              onSaved={async () => { setShowForm(false); await load() }}
            />
          ) : (
            <div className="ps-fieldrow" style={{ marginTop: 14 }}>
              <button className="ps-btn primary block" onClick={() => setShowForm(true)}><Plus size={16} /> Nova cobrança</button>
            </div>
          )}

          {error && (
            <div className="ps-card" style={{ marginTop: 14, borderColor: 'var(--berry)' }}>
              <b>Não carregou</b><p style={{ margin: '6px 0 10px' }}>{error}</p>
              <button className="ps-btn ghost sm" onClick={() => void load()}>Tentar novamente</button>
            </div>
          )}

          {paymentTarget && (
            <ReceivablePaymentDialog
              receivable={paymentTarget}
              accounts={accounts}
              onClose={() => setPaymentTarget(null)}
              onSaved={async () => { setPaymentTarget(null); await load() }}
            />
          )}

          <div className="ps-label">Cobranças</div>
          {loading ? <div className="ps-empty">Carregando cobranças...</div> : (
            <ReceivableList
              receivables={ordered}
              busyId={busyId}
              buckDetails={buckDetails}
              onPay={receivable => setPaymentTarget(receivable)}
              onReverseReceipt={receipt => void handleReverseReceipt(receipt)}
              onCancel={receivable => void handleCancel(receivable)}
              onCorrectDueDate={receivable => void handleCorrectDueDate(receivable)}
              onSplit={receivable => void handleSplit(receivable)}
            />
          )}
        </div>
      </div>
    </div>
  )
}
