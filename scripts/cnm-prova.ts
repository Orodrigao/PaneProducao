import { appendFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  createCnmCollectorConfig,
  downloadAndValidateCnmSalesReport,
  ensureCnmSession,
  parseCnmDownloadArgs,
  prepareCnmSalesReport,
  readCnmReportLayers,
  reloadCnmSalesReport,
} from '../src/integrations/cnm/collector'
import type { CnmLayer, CnmSignal, CnmStep } from '../src/integrations/cnm/errors'
import {
  CNM_EXIT_GRACE_MS,
  CNM_LOGOUT_TIMEOUT_MS,
  createCnmProofReporter,
  guardCnmPublicOutput,
  launchCnmEphemeralBrowser,
  loginCnm,
  logoutCnm,
  readCnmCredentials,
  publicCnmFailure,
  readCnmDeviceId,
  readCnmExclusiveUser,
  yesterdayInSaoPaulo,
  type CnmCredentials,
  type CnmEphemeralBrowser,
  type CnmProofSummary,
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
// Vai no resumo mesmo quando a prova falha depois do login.
let usarAquiClicado = false
// Desvios que o robô contornou (recarga no login, botão destravado pelo robô).
const sinais = new Set<CnmSignal>()
// Subpasso em andamento na montagem do relatório e no XLS, para o prazo geral
// e o erro fora do fluxo dizerem onde o robô estava.
let passoAtual: CnmStep | undefined
// Camadas por cima do relatório ao chegar nele e depois da recarga.
const camadas: { chegada?: CnmLayer[], recarga?: CnmLayer[] } = {}

function currentStep(): { passo?: CnmStep } {
  return passoAtual ? { passo: passoAtual } : {}
}

function layersSeen(): { camadas?: { chegada?: CnmLayer[], recarga?: CnmLayer[] } } {
  return camadas.chegada || camadas.recarga ? { camadas: { ...camadas } } : {}
}

// Promessa rejeitada sem dono ou exceção fora do fluxo: sem isto o Node
// imprimiria o erro cru no log público.
function onUnexpectedError(): void {
  reporter.unexpected({
    dia: saleDate || 'invalido',
    etapa: stage,
    ok: false,
    codigo: 'erro_inesperado',
    mensagem: 'Erro fora do fluxo do robô; detalhes omitidos porque a saída é pública.',
    ...currentStep(),
    ...layersSeen(),
    sinais: [...sinais],
    usarAquiClicado,
    sairClicado: false,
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
  const deadlineAt = Date.now() + GLOBAL_DEADLINE_MS
  const deadline = setTimeout(() => {
    reporter.failAndExit({
      dia: saleDate || 'invalido',
      etapa: stage,
      ok: false,
      codigo: 'tempo_esgotado',
      mensagem: 'A prova passou de 8 minutos e foi encerrada.',
      ...currentStep(),
      ...layersSeen(),
      sinais: [...sinais],
      usarAquiClicado,
      sairClicado: false,
    })
  }, GLOBAL_DEADLINE_MS)
  deadline.unref()

  let summary: CnmProofSummary
  try {
    saleDate = resolveDate()
    credentials = readCnmCredentials()
    const baseConfig = createCnmCollectorConfig()
    downloadDir = await mkdtemp(path.join(tmpdir(), 'cnm-prova-'))
    const config = { ...baseConfig, downloadDir }

    stage = 'abrir navegador'
    session = await launchCnmEphemeralBrowser(config, readCnmDeviceId())

    stage = 'login'
    await loginCnm(session.page, config, credentials, {
      exclusiveUser: readCnmExclusiveUser(),
      onUseHere: () => {
        usarAquiClicado = true
      },
      onSignal: (signal) => {
        sinais.add(signal)
      },
    })

    stage = 'abrir relatorio'
    passoAtual = 'tela_relatorio'
    await ensureCnmSession(session.page, config)
    // O robô chega ao relatório vindo da tela inicial, sem recarregar a
    // página: conta o que está por cima, recarrega e conta de novo.
    camadas.chegada = await readCnmReportLayers(session.page)
    passoAtual = 'recarregar_relatorio'
    await reloadCnmSalesReport(session.page, config)
    camadas.recarga = await readCnmReportLayers(session.page)
    await prepareCnmSalesReport(session.page, saleDate, config, {
      onStep: (step) => {
        passoAtual = step
      },
      onSignal: (signal) => {
        sinais.add(signal)
      },
    })

    stage = 'baixar e conferir xls'
    passoAtual = 'gerar_xls'
    const result = await downloadAndValidateCnmSalesReport({
      page: session.page,
      config,
      saleDate,
      replace: false,
    })
    passoAtual = undefined
    const { report } = result
    const totalMatches = report.reportedNetTotal === null
      ? false
      : Math.abs(report.reportedNetTotal - report.calculatedNetTotal) < 0.01

    summary = {
      dia: saleDate,
      etapa: 'concluida',
      ok: true,
      itens: report.items.length,
      totalConfere: totalMatches,
      avisos: report.warnings.length,
      ...layersSeen(),
      usarAquiClicado,
      sairClicado: false,
    }
  } catch (error: unknown) {
    const failure = publicCnmFailure(error, credentials)
    process.exitCode = 1
    summary = {
      dia: saleDate || 'invalido',
      etapa: stage,
      ok: false,
      codigo: failure.codigo,
      mensagem: failure.mensagem,
      // Erro sem subpasso próprio (navegação, leitor do XLS) fica com o
      // subpasso em que o robô estava.
      ...(failure.passo ? { passo: failure.passo } : currentStep()),
      ...layersSeen(),
      ...(failure.clique ? { clique: failure.clique } : {}),
      usarAquiClicado,
      sairClicado: false,
    }
  }

  try {
    // Com ou sem sucesso, o robô tenta sair do CNM. O tempo do "Sair" cabe no
    // prazo geral com folga para o resumo; sem folga, o robô nem tenta.
    // O resumo já guardou a falha; daqui em diante o prazo geral e o erro
    // fora do fluxo falam do "Sair", não do último subpasso do relatório.
    stage = 'sair'
    passoAtual = undefined
    let sairClicado = false
    if (session) {
      const budget = Math.min(CNM_LOGOUT_TIMEOUT_MS, deadlineAt - Date.now() - CNM_EXIT_GRACE_MS)
      sairClicado = await logoutCnm(session.page, budget)
    }
    await reporter.publish({ ...summary, sinais: [...sinais], usarAquiClicado, sairClicado })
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
