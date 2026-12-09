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
  createCnmProofReporter,
  guardCnmPublicOutput,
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

// Daqui em diante, nada que uma biblioteca escreva no console chega ao log:
// só o resumo publicado pelo robô.
const output = guardCnmPublicOutput()

const reporter = createCnmProofReporter({
  output,
  appendSummary: async (markdown) => {
    const summaryPath = process.env.GITHUB_STEP_SUMMARY
    if (summaryPath) await appendFile(summaryPath, markdown)
  },
  exit: (code) => process.exit(code),
  setExitCode: (code) => {
    process.exitCode = code
  },
})

let saleDate = ''
let stage = 'preparar'

// Promessa rejeitada sem dono ou exceção fora do fluxo: sem isto o Node
// imprimiria o erro cru no log público.
function onUnexpectedError(): void {
  reporter.unexpected({
    dia: saleDate || 'invalido',
    etapa: stage,
    ok: false,
    codigo: 'erro_inesperado',
    mensagem: 'Erro fora do fluxo do robô; detalhes omitidos porque a saída é pública.',
  })
}
process.on('unhandledRejection', onUnexpectedError)
process.on('uncaughtException', onUnexpectedError)

// Prazo geral menor que o do job (10 min). Encerra o processo mesmo que o
// resumo já tenha saído e a limpeza do navegador tenha travado.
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
  const deadline = setTimeout(() => {
    reporter.failAndExit({
      dia: saleDate || 'invalido',
      etapa: stage,
      ok: false,
      codigo: 'tempo_esgotado',
      mensagem: 'A prova passou de 8 minutos e foi encerrada.',
    })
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

    await reporter.publish({
      dia: saleDate,
      etapa: 'concluida',
      ok: true,
      itens: report.items.length,
      totalConfere: totalMatches,
      avisos: report.warnings.length,
    })
  } catch (error: unknown) {
    const failure = publicCnmFailure(error, credentials)
    process.exitCode = 1
    await reporter.publish({
      dia: saleDate || 'invalido',
      etapa: stage,
      ok: false,
      codigo: failure.codigo,
      mensagem: failure.mensagem,
    })
  } finally {
    await session?.browser.close().catch(() => undefined)
    if (downloadDir) await rm(downloadDir, { recursive: true, force: true }).catch(() => undefined)
    clearTimeout(deadline)
  }
}

// Só chega aqui se a gravação do resumo falhar; o JSON já foi para o log, e o
// log continua só com ele.
main().catch(() => {
  process.exitCode = 1
})
