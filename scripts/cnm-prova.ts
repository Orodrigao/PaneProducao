import { appendFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  createCnmCollectorConfig,
  downloadAndValidateCnmSalesReport,
  ensureCnmSession,
  parseCnmDownloadArgs,
  prepareCnmSalesReport,
} from '../src/integrations/cnm/collector'
import {
  launchCnmEphemeralBrowser,
  loginCnm,
  readCnmCredentials,
  publicCnmFailure,
  readCnmDeviceId,
  yesterdayInSaoPaulo,
  type CnmCredentials,
  type CnmEphemeralBrowser,
} from '../src/integrations/cnm/login'

// Prova da fase 0: entra no CNM com usuário e senha, baixa o XLS de um dia da
// JC e confere o arquivo. Não grava nada no ERP. O repositório é público, então
// a saída mostra só etapas e contagens: nenhum valor, produto ou captura de tela.

interface ProofSummary {
  dia: string
  etapa: string
  ok: boolean
  itens?: number
  totalConfere?: boolean
  avisos?: number
  codigo?: string
  mensagem?: string
}

// Um resumo final por execução: quem chega primeiro (sucesso, falha ou prazo
// geral) publica; os outros ficam calados.
let terminalClaimed = false

async function publish(summary: ProofSummary): Promise<void> {
  if (terminalClaimed) return
  terminalClaimed = true
  const text = JSON.stringify(summary, null, 2)
  console.log(text)
  const summaryPath = process.env.GITHUB_STEP_SUMMARY
  if (summaryPath) {
    await appendFile(summaryPath, `## Prova CNM, fase 0\n\n\`\`\`json\n${text}\n\`\`\`\n`)
  }
}

// Prazo geral menor que o do job (10 min): se estourar, ainda sai o resumo.
const GLOBAL_DEADLINE_MS = 8 * 60_000

function resolveDate(): string {
  const requested = process.env.CNM_PROVA_DATA?.trim()
  if (!requested) return yesterdayInSaoPaulo()
  return parseCnmDownloadArgs(['--date', requested]).saleDate
}

async function main(): Promise<void> {
  let credentials: CnmCredentials | null = null
  let session: CnmEphemeralBrowser | null = null
  let downloadDir: string | null = null
  let saleDate = ''
  let stage = 'preparar'
  const deadline = setTimeout(() => {
    if (terminalClaimed) return
    void publish({
      dia: saleDate || 'invalido',
      etapa: stage,
      ok: false,
      codigo: 'tempo_esgotado',
      mensagem: 'A prova passou de 8 minutos e foi encerrada.',
    }).finally(() => process.exit(1))
  }, GLOBAL_DEADLINE_MS)
  deadline.unref()

  try {
    saleDate = resolveDate()
    credentials = readCnmCredentials()
    const baseConfig = createCnmCollectorConfig()
    downloadDir = await mkdtemp(path.join(tmpdir(), 'cnm-prova-'))
    const config = { ...baseConfig, downloadDir }

    stage = 'abrir navegador'
    session = await launchCnmEphemeralBrowser(config, readCnmDeviceId())

    stage = 'login'
    await loginCnm(session.page, config, credentials)

    stage = 'abrir relatorio'
    await ensureCnmSession(session.page, config)
    await prepareCnmSalesReport(session.page, saleDate, config)

    stage = 'baixar e conferir xls'
    const result = await downloadAndValidateCnmSalesReport({
      page: session.page,
      config,
      saleDate,
      replace: false,
    })
    const { report } = result
    const totalMatches = report.reportedNetTotal === null
      ? false
      : Math.abs(report.reportedNetTotal - report.calculatedNetTotal) < 0.01

    await publish({
      dia: saleDate,
      etapa: 'concluida',
      ok: true,
      itens: report.items.length,
      totalConfere: totalMatches,
      avisos: report.warnings.length,
    })
  } catch (error: unknown) {
    const failure = publicCnmFailure(error, credentials)
    await publish({
      dia: saleDate || 'invalido',
      etapa: stage,
      ok: false,
      codigo: failure.codigo,
      mensagem: failure.mensagem,
    })
    process.exitCode = 1
  } finally {
    clearTimeout(deadline)
    await session?.browser.close().catch(() => undefined)
    if (downloadDir) await rm(downloadDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch(() => {
  console.log('A prova não conseguiu publicar o resumo.')
  process.exitCode = 1
})
