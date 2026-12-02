import { appendFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  createCnmCollectorConfig,
  downloadAndValidateCnmSalesReport,
  ensureCnmSession,
  parseCnmDownloadArgs,
  prepareCnmSalesReport,
  type CnmCollectorError,
} from '../src/integrations/cnm/collector'
import {
  launchCnmEphemeralBrowser,
  loginCnm,
  readCnmCredentials,
  readCnmDeviceId,
  redactCnmSecrets,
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

async function publish(summary: ProofSummary): Promise<void> {
  const text = JSON.stringify(summary, null, 2)
  console.log(text)
  const summaryPath = process.env.GITHUB_STEP_SUMMARY
  if (summaryPath) {
    await appendFile(summaryPath, `## Prova CNM, fase 0\n\n\`\`\`json\n${text}\n\`\`\`\n`)
  }
}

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
    const known = error as Partial<CnmCollectorError>
    const rawMessage = error instanceof Error ? error.message : 'Falha desconhecida.'
    await publish({
      dia: saleDate || 'invalido',
      etapa: stage,
      ok: false,
      codigo: known.code ?? 'erro_desconhecido',
      mensagem: redactCnmSecrets(rawMessage, credentials).split('\n')[0]?.slice(0, 300),
    })
    process.exitCode = 1
  } finally {
    await session?.browser.close().catch(() => undefined)
    if (downloadDir) await rm(downloadDir, { recursive: true, force: true })
  }
}

void main()
