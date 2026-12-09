import { supabase } from '@/lib/supabase'
import { formatCnpj } from '@/lib/nfeInbox'
import { zipSemCompressao, type ZipArquivo } from '@/lib/zipSemCompressao'

export interface PacoteNota {
  chave: string; emitente: string | null; emitente_cnpj: string; numero: string; serie: string
  emissao: string | null; valor: number | string | null; situacao: string; pagamento: string
  xml: string | null; sha256: string | null; tamanho: number; motivo: string | null
  origem: string; entrou_em: string; mudanca: string; aviso: string; versao: number
}
export interface PacoteGeracao { numero: number; gerado_em: string; gerado_por: string }
export interface PacoteEmpresa {
  cnpj: string; sigla: string; total: number; com_xml: number; sem_xml: number
  canceladas: number; denegadas: number; sem_pagamento: number; robo_ligado: boolean
  geracoes: PacoteGeracao[]; mudaram: number
}
export interface PacoteResumo {
  empresas: PacoteEmpresa[]
  avisos: { sem_data: number; meses_alterados: { sigla: string; mes: string; gerado_em: string; mudaram: number }[] }
}
export interface PacoteMes {
  cnpj: string; sigla: string; mes: string; geracao: number; gerado_em: string; corte_em: string; notas: PacoteNota[]
}
export function mesAtualBrasilia(data = new Date()): string {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).formatToParts(data)
  return partes.find(p => p.type === 'year')!.value + '-' + partes.find(p => p.type === 'month')!.value
}
export function mesPadraoPacote(data = new Date()): string {
  const [ano, mes] = mesAtualBrasilia(data).split('-').map(Number)
  return new Date(Date.UTC(ano, mes - 2, 1)).toISOString().slice(0, 7)
}
function dataMes(mes: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new Error('Escolha um mês válido.')
  return mes + '-01'
}
export async function carregarPacoteResumo(mes: string): Promise<PacoteResumo> {
  const { data, error } = await supabase.rpc('nfe_pacote_mes_resumo', { p_mes: dataMes(mes) })
  if (error) throw new Error(error.message)
  if (!data || !Array.isArray(data.empresas) || !data.avisos) throw new Error('O banco não devolveu o resumo do mês.')
  return data as PacoteResumo
}
export async function gerarPacoteMes(cnpj: string, mes: string): Promise<PacoteMes> {
  const { data, error } = await supabase.rpc('nfe_pacote_mes_gerar', { p_cnpj: cnpj, p_mes: dataMes(mes) })
  if (error) throw new Error(error.message)
  if (!data || !Array.isArray(data.notas)) throw new Error('O banco não devolveu as notas do pacote.')
  return data as PacoteMes
}
export function dataBrasilia(valor: string | null): string {
  return valor ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(valor)).replace(', ', ' ') : ''
}
export function campoCsv(valor: unknown): string {
  let texto = valor == null ? '' : String(valor)
  if (/^[=+\-@\t\r]/.test(texto)) texto = "'" + texto
  return /[";\r\n]/.test(texto) ? '"' + texto.replace(/"/g, '""') + '"' : texto
}
const colunas = ['chave', 'emitente', 'CNPJ do emitente', 'número', 'série', 'emissão', 'valor', 'situação fiscal',
  'pagamento', 'XML no pacote', 'motivo de faltar', 'origem', 'entrou no ERP em', 'mudança desde a geração anterior',
  'tamanho do XML em bytes', 'SHA-256 do XML', 'aviso']
export function montarCsvPacote(notas: readonly PacoteNota[]): string {
  const linhas = notas.map(n => [n.chave.match(/.{1,4}/g)?.join(' ') ?? n.chave, n.emitente, formatCnpj(n.emitente_cnpj),
    n.numero, n.serie, dataBrasilia(n.emissao), n.valor == null ? '' : Number(n.valor).toFixed(2).replace('.', ','),
    n.situacao, n.pagamento === 'sem_pagamento' ? 'sem pagamento' : 'a pagar', n.xml !== null ? 'sim' : 'não', n.motivo,
    n.origem === 'sefaz' ? 'SEFAZ automática' : 'enviado à mão', dataBrasilia(n.entrou_em), n.mudanca,
    n.tamanho, n.sha256, [n.aviso, 'Emissão no horário de Brasília. Não inclui XML de eventos (cancelamento, carta de correção).'].filter(Boolean).join(' '),
  ])
  return '\uFEFF' + [colunas, ...linhas].map(linha => linha.map(campoCsv).join(';')).join('\r\n') + '\r\n'
}
function siglaArquivo(pacote: Pick<PacoteMes, 'sigla' | 'cnpj'>): string {
  // Os nomes de empresas do cadastro podem ter barras e acentos; nunca viram caminhos.
  return pacote.sigla?.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '-') || pacote.cnpj
}
export function nomesPacote(pacote: Pick<PacoteMes, 'sigla' | 'cnpj' | 'mes' | 'geracao'>) {
  const mes = pacote.mes.slice(0, 7)
  return { zip: `XML-${siglaArquivo(pacote)}-${pacote.cnpj}-${mes}-${pacote.geracao}.zip`,
    csv: `lista-notas-${siglaArquivo(pacote)}-${mes}.csv` }
}
export async function montarZipPacote(pacote: PacoteMes): Promise<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder()
  const arquivos: ZipArquivo[] = []
  for (const nota of pacote.notas) {
    if (nota.xml === null) continue
    const bytes = encoder.encode(nota.xml)
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
    if (hash !== nota.sha256 || bytes.length !== nota.tamanho) {
      throw new Error('O XML da nota ' + nota.numero + ' não confere com o guardado no ERP. Nenhum arquivo foi baixado. Gere o pacote de novo.')
    }
    if (!/^\d{44}$/.test(nota.chave)) throw new Error('O banco devolveu uma chave de NF-e inválida.')
    arquivos.push({ nome: (nota.situacao === 'cancelada' ? 'canceladas/' : '') + nota.chave + '-nfe.xml', bytes })
  }
  arquivos.push({ nome: nomesPacote(pacote).csv, bytes: encoder.encode(montarCsvPacote(pacote.notas)) })
  return zipSemCompressao(arquivos, new Date(pacote.gerado_em))
}
