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
// só o resumo publicado abaixo.
const output = guardCnmPublicOutput()

interface ProofSummary {
  dia: string
  etapa: string
  ok: boolean
  itens?: number
  totalConfere?: boolean
  avisos?: number
  codigo?: string
  mensagem?: string
  escritasOcultas?: number
}

// Um resumo final por execução: quem chega primeiro (sucesso, falha, erro solto
// ou prazo geral) publica; os outros ficam calados.
let terminalClaimed = false
let saleDate = ''
let stage = 'preparar'

async function publish(summary: ProofSummary): Promise<void> {
  if (terminalClaimed) return
  terminalClaimed = true
  const text = JSON.stringify({ ...summary, escritasOcultas: output.hiddenWrites() }, null, 2)
  output.publish(text)
  const summaryPath = process.env.GITHUB_STEP_SUMMARY
  if (summaryPath) {
    await appendFile(summaryPath, `## Prova CNM, fase 0\n\n\`\`\`json\n${text}\n\`\`\`\n`)
  }
}

function failAndExit(codigo: string, mensagem: string): void {
  void publish({ dia: saleDate || 'invalido', etapa: stage, ok: false, codigo, mensagem })
    .catch(() => undefined)
    .finally(() => process.exit(1))
}

// Promessa rejeitada sem dono ou exceção fora do fluxo: sem isto o Node
// imprimiria o erro cru no log público. Depois do resumo publicado, só pode ser
// sobra do navegador fechado e é ignorada.
process.on('unhandledRejection', () => {
  if (!terminalClaimed) {
    failAndExit('erro_inesperado', 'Erro fora do fluxo do robô; detalhes omitidos porque a saída é pública.')
  }
})
process.on('uncaughtException', () => {
  if (!terminalClaimed) {
    failAndExit('erro_inesperado', 'Erro fora do fluxo do robô; detalhes omitidos porque a saída é pública.')
  }
})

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
    failAndExit('tempo_esgotado', 'A prova passou de 8 minutos e foi encerrada.')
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
    await session?.browser.close().catch(() => undefined)
    if (downloadDir) await rm(downloadDir, { recursive: true, force: true }).catch(() => undefined)
    clearTimeout(deadline)
  }
}

main().catch(() => {
  output.publish('A prova não conseguiu publicar o resumo.')
  process.exitCode = 1
})
