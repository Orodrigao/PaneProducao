// Conversa com a Focus; decisões e persistência ficam nas sete RPCs do banco.
export type Objeto = Record<string, unknown>
export type Tokens = { rgf?: string; sf?: string }
export type Resultado = 'ok' | 'sem_token' | 'token_recusado' | 'limite' | 'focus_fora' | 'erro'
export type Dependencias = {
  fetch: typeof fetch
  rpc: (nome: string, args: Objeto) => Promise<unknown>
  dormir: (ms: number) => Promise<void>
  agora: () => number
  tokens: Tokens
}
type Empresa = { cnpj: string; apelido: 'rgf' | 'sf'; ultima_versao: number }
type Contagem = { resultado: Resultado; paginas: number; novas: number; ciencias: number; xml_gravados: number; falhas: number }
const BASE = 'https://api.focusnfe.com.br/v2'
const ORCAMENTO = 75_000
const objeto = (v: unknown): Objeto => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Objeto : {}
const numero = (v: unknown): number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0
const valoresTokens = (tokens: Tokens) => Object.values(tokens).filter((t): t is string => typeof t === 'string' && t.length > 0)

export function lerTokens(ler: (nome: string) => string | undefined): Tokens {
  return { rgf: ler('FOCUS_NFE_TOKEN_RGF')?.trim() || undefined, sf: ler('FOCUS_NFE_TOKEN_SF')?.trim() || undefined }
}

export function sanear(texto: unknown, tokens: Tokens): string {
  let seguro = typeof texto === 'string' ? texto : ''
  for (const token of valoresTokens(tokens).sort((a,b) => b.length-a.length)) seguro = seguro.split(token).join('***')
  return seguro.replace(/[\r\n\u2028\u2029]+/g, ' ').slice(0, 300)
}
export function completa(valor: unknown): boolean { return valor === true || valor === 'true' || valor === 1 || valor === '1' }
export function reduzirDocumento(valor: unknown, tokens: Tokens): Objeto {
  const doc = objeto(valor)
  const texto = (v: unknown) => typeof v === 'string' ? sanear(v, tokens) : null
  return {
    chave: texto(doc.chave_nfe), cnpj_destinatario: texto(doc.cnpj_destinatario)?.replace(/\D/g, '') || null,
    documento_emitente: typeof doc.documento_emitente === 'string' && /^(?:\d{11}|\d{14})$/.test(doc.documento_emitente) ? doc.documento_emitente : null,
    nome_emitente: texto(doc.nome_emitente), valor_total: texto(doc.valor_total), data_emissao: texto(doc.data_emissao),
    situacao: texto(doc.situacao), manifestacao: texto(doc.manifestacao_destinatario),
    nfe_completa: completa(doc.nfe_completa), versao: typeof doc.versao === 'number' && Number.isSafeInteger(doc.versao) && doc.versao >= 0 ? doc.versao : null,
  }
}
export function classificarHttp(status: number): Resultado | null {
  if (status === 401 || status === 403) return 'token_recusado'
  if (status === 429) return 'limite'
  if (status >= 500) return 'focus_fora'
  return null
}
export function classificarCiencia(http: number, valor: unknown): 'registrada' | 'ja_registrada' | 'recusada' | 'falha_temporaria' {
  const doc = objeto(valor)
  if (http >= 500 || http === 404) return 'falha_temporaria'
  if (String(doc.status_sefaz) === '573') return 'ja_registrada'
  if (http === 200 && doc.status === 'evento_registrado') return 'registrada'
  if (/^\d{3}$/.test(String(doc.status_sefaz)) || http === 400 || http === 422) return 'recusada'
  return 'falha_temporaria'
}

// Limita caracteres e bytes durante a leitura, não depois de alocar o corpo inteiro.
export async function lerLimitado(resposta: Response, limite: number): Promise<string> {
  const leitor = resposta.body?.getReader()
  if (!leitor) throw new Error('Resposta vazia.')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let texto = '', bytes = 0
  try {
    while (true) {
      const { value, done } = await leitor.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > limite * 4) throw new Error('Resposta grande demais.')
      texto += decoder.decode(value, { stream: true })
      if (texto.length > limite) throw new Error('Resposta grande demais.')
    }
    texto += decoder.decode()
    if (texto.length > limite) throw new Error('Resposta grande demais.')
    return texto
  } finally { await leitor.cancel() }
}
class SemTempo extends Error {}
class SemCota extends Error {}
class FalhaBanco extends Error {}
export class CredencialRecusada extends Error {}
class EncerrarEmpresa extends Error { constructor(readonly resultado: Resultado) { super('Consulta interrompida.') } }

function empresasDaRodada(valor: unknown): Empresa[] {
  if (!Array.isArray(valor) || valor.length !== 2) throw new FalhaBanco()
  const empresas = valor.map(objeto)
  if (empresas[0].cnpj !== '55800425000177' || empresas[0].apelido !== 'rgf'
    || empresas[1].cnpj !== '58286372000106' || empresas[1].apelido !== 'sf'
    || empresas.some(e => typeof e.ultima_versao !== 'number' || !Number.isSafeInteger(e.ultima_versao) || e.ultima_versao < 0)) throw new FalhaBanco()
  return empresas as Empresa[]
}
export function criarHandler(deps: Dependencias): (pedido: Request) => Promise<Response> {
  return async pedido => {
    const inicio = deps.agora()
    const responder = (valor: unknown, status = 200) => Response.json(valor, { status, headers: { 'Cache-Control': 'no-store' } })
    if (pedido.method !== 'POST') return responder({ resultado: 'metodo_invalido' }, 405)
    const segredo = pedido.headers.get('x-notas-focus-cron-secret')
    if (!segredo) return responder({ resultado: 'nao_autorizada' }, 401)
    const rpc = async (nome: string, args: Objeto = {}): Promise<unknown> => {
      try { return await deps.rpc(nome, { p_secret: segredo, ...args }) }
      catch (erro) {
        if (erro instanceof CredencialRecusada) throw erro
        throw new FalhaBanco('Não foi possível registrar a rodada.')
      }
    }
    let abertura: Objeto
    try { abertura = objeto(await rpc('notas_focus_iniciar')) }
    catch (erro) {
      return erro instanceof CredencialRecusada
        ? responder({ resultado: 'nao_autorizada' }, 401)
        : responder({ resultado: 'indisponivel' }, 503)
    }
    if (abertura.resultado === 'ocupado') return responder({ resultado: 'ocupado' })
    if (abertura.resultado !== 'iniciada' || typeof abertura.execucao !== 'string') return responder({ resultado: 'erro' }, 500)
    const execucao = abertura.execucao
    // Resultados existem desde o início, inclusive para a empresa ainda não visitada.
    const empresas: Empresa[] = [
      { cnpj: '55800425000177', apelido: 'rgf', ultima_versao: 0 },
      { cnpj: '58286372000106', apelido: 'sf', ultima_versao: 0 },
    ]
    const contagens: Record<string, Contagem> = {}
    const mensagens: Record<string, string> = {}
    for (const e of empresas) contagens[e.apelido] = { resultado: 'erro', paginas: 0, novas: 0, ciencias: 0, xml_gravados: 0, falhas: 0 }
    const rodarRpc = (nome: string, args: Objeto) => rpc(nome, { p_execucao: execucao, ...args })
    const temTempo = () => deps.agora() - inicio < ORCAMENTO
    const ultimas = new Map<string, number>()
    async function focus(empresa: Empresa, caminho: string, opcoes: RequestInit = {}, limite = ORCAMENTO): Promise<Response> {
      const conferirTempo = () => {
        if (!temTempo()) throw new SemTempo()
        if (deps.agora() - inicio >= limite) throw new SemCota()
      }
      conferirTempo()
      const token = deps.tokens[empresa.apelido] ?? ''
      const anterior = ultimas.get(token)
      if (anterior !== undefined) {
        const espera = Math.max(0, 700 - (deps.agora() - anterior))
        if (espera > 0) await deps.dormir(espera)
      }
      conferirTempo()
      ultimas.set(token, deps.agora())
      const resposta = await deps.fetch(BASE + caminho, {
        ...opcoes, headers: { Accept: 'application/json', Authorization: 'Basic ' + btoa(token + ':'), ...opcoes.headers },
        signal: AbortSignal.timeout(Math.min(20_000, 90_000 - (deps.agora() - inicio))), redirect: 'error',
      })
      const tipo = classificarHttp(resposta.status)
      if (tipo === 'token_recusado' || tipo === 'limite') {
        await resposta.body?.cancel()
        throw new EncerrarEmpresa(tipo)
      }
      return resposta
    }
    async function buscar(empresa: Empresa, contagem: Contagem, limite: number) {
      let cursor = empresa.ultima_versao
      for (let pagina = 0; pagina < 5; pagina++) {
        let documentos: unknown
        try {
          const resposta = await focus(empresa, '/nfes_recebidas?cnpj=' + empresa.cnpj + '&versao=' + cursor, {}, limite)
          if (resposta.status !== 200) {
            const tipo = classificarHttp(resposta.status) ?? 'erro'
            await resposta.body?.cancel()
            throw new EncerrarEmpresa(tipo)
          }
          documentos = JSON.parse(await lerLimitado(resposta, 1_000_000))
        } catch (erro) {
          if (erro instanceof SemTempo || erro instanceof SemCota || erro instanceof EncerrarEmpresa) throw erro
          if (erro instanceof SyntaxError || erro instanceof Error && erro.message === 'Resposta grande demais.') throw new EncerrarEmpresa('erro')
          throw new EncerrarEmpresa('focus_fora')
        }
        if (!Array.isArray(documentos) || documentos.length > 100) throw new EncerrarEmpresa('erro')
        const registro = objeto(await rodarRpc('notas_focus_registrar_pagina', {
          p_cnpj: empresa.cnpj, p_documentos: documentos.map(d => reduzirDocumento(d, deps.tokens)),
        }))
        if (typeof registro.ultima_versao !== 'number' || !Number.isSafeInteger(registro.ultima_versao) || registro.ultima_versao < 0) throw new FalhaBanco()
        contagem.paginas++
        contagem.novas += numero(registro.novas)
        if (documentos.length < 100 || registro.ultima_versao <= cursor) break
        cursor = registro.ultima_versao
      }
      contagem.resultado = 'ok'
    }
    async function ciencia(empresa: Empresa, chave: string, contagem: Contagem, limite: number) {
      let resultado: ReturnType<typeof classificarCiencia> = 'falha_temporaria'
      let mensagem = 'A Focus ainda não confirmou a ciência. A busca tentará de novo.'
      try {
        const resposta = await focus(empresa, '/nfes_recebidas/' + chave + '/manifesto', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tipo: 'ciencia' }),
        }, limite)
        let corpo: unknown
        try { corpo = JSON.parse(await lerLimitado(resposta, 20_000)) } catch { corpo = null }
        resultado = classificarCiencia(resposta.status, corpo)
        if (resultado === 'recusada') mensagem = 'O pedido de ciência desta nota foi recusado.'
        else if (resultado === 'registrada' || resultado === 'ja_registrada') mensagem = 'Ciência registrada.'
        const texto = objeto(corpo).mensagem_sefaz ?? objeto(corpo).mensagem
        if (typeof texto === 'string') mensagem = sanear(texto, deps.tokens)
      } catch (erro) { if (erro instanceof SemTempo || erro instanceof SemCota || erro instanceof EncerrarEmpresa) throw erro }
      await rodarRpc('notas_focus_registrar_ciencia', { p_chave: chave, p_resultado: resultado, p_mensagem: sanear(mensagem, deps.tokens) })
      if (resultado === 'registrada' || resultado === 'ja_registrada') contagem.ciencias++
      else contagem.falhas++
    }
    async function baixarXml(empresa: Empresa, chave: string, contagem: Contagem, limite: number) {
      let xml: string | undefined
      try {
        const resposta = await focus(empresa, '/nfes_recebidas/' + chave + '.xml', { headers: { Accept: 'application/xml' } }, limite)
        if (resposta.status === 200) {
          xml = await lerLimitado(resposta, 2_000_000)
          // Uma resposta que repete o token não pode guardá-lo nem alterar o original para disfarçá-lo.
          if (valoresTokens(deps.tokens).some(token => xml?.includes(token))) xml = undefined
        } else await resposta.body?.cancel()
      } catch (erro) { if (erro instanceof SemTempo || erro instanceof SemCota || erro instanceof EncerrarEmpresa) throw erro }
      if (xml === undefined) {
        await rodarRpc('notas_focus_registrar_falha_xml', { p_chave: chave, p_mensagem: 'O XML completo não pôde ser baixado. A busca tentará de novo.' })
        contagem.falhas++
      } else {
        const registro = objeto(await rodarRpc('notas_focus_gravar_xml', { p_chave: chave, p_xml: xml }))
        if (registro.resultado === 'gravou' || registro.resultado === 'completou') contagem.xml_gravados++
        else if (registro.resultado !== 'ja_tinha') contagem.falhas++
      }
    }
    let finalizou = false
    try {
      const recebidas = empresasDaRodada(abertura.empresas)
      const comToken = recebidas.filter(e => deps.tokens[e.apelido])
      for (const empresa of recebidas) {
        const contagem = contagens[empresa.apelido]
        if (!deps.tokens[empresa.apelido]) { contagem.resultado = 'sem_token'; continue }
        if (!temTempo()) {
          mensagens[empresa.apelido] = 'A rodada acabou o tempo antes de concluir esta empresa.'
          continue
        }
        const limite = ORCAMENTO * (comToken.indexOf(empresa) + 1) / comToken.length
        const temCota = () => deps.agora() - inicio < limite
        try {
          await buscar(empresa, contagem, limite)
          if (!temCota()) continue
          const pendencias = await rodarRpc('notas_focus_pendencias', { p_cnpj: empresa.cnpj, p_limite: 60 })
          if (!Array.isArray(pendencias) || pendencias.length > 60) throw new FalhaBanco()
          for (const valor of pendencias) {
            if (!temCota()) break
            const pendencia = objeto(valor)
            if (typeof pendencia.chave !== 'string' || !/^\d{44}$/.test(pendencia.chave)
              || !['ciencia', 'xml'].includes(String(pendencia.acao))) throw new FalhaBanco()
            if (pendencia.acao === 'ciencia') await ciencia(empresa, pendencia.chave, contagem, limite)
            else await baixarXml(empresa, pendencia.chave, contagem, limite)
          }
        } catch (erro) {
          if (erro instanceof SemCota || erro instanceof SemTempo) {
            if (contagem.paginas > 0) contagem.resultado = 'ok'
            else mensagens[empresa.apelido] = 'A rodada acabou o tempo antes de concluir esta empresa.'
            continue
          }
          if (erro instanceof EncerrarEmpresa) { contagem.resultado = erro.resultado; contagem.falhas++; continue }
          contagem.resultado = 'erro'; contagem.falhas++
          throw erro // Falha de banco interrompe a rodada inteira.
        }
      }
    } catch {
      for (const e of empresas) if (contagens[e.apelido].resultado === 'erro') mensagens[e.apelido] = 'Não foi possível concluir a busca nesta rodada.'
    } finally {
      try {
        await rodarRpc('notas_focus_finalizar', { p_resultados: empresas.map(e => ({
          cnpj: e.cnpj, resultado: contagens[e.apelido].resultado,
          mensagem: mensagens[e.apelido] ?? null,
        })) })
        finalizou = true
      } catch { /* A expiração no banco libera a próxima rodada quando o transporte falha. */ }
    }
    return responder({ resultado: finalizou ? 'concluida' : 'erro', empresas: contagens })
  }
}
