import { expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn() } }))
import { supabase } from './supabase'
import { campoCsv, carregarPacoteResumo, gerarPacoteMes, mesPadraoPacote, montarCsvPacote, montarZipPacote, nomesPacote, type PacoteMes, type PacoteNota } from './nfePacoteMes'

const xml = '<a>ção</a>'
const nota: PacoteNota = { chave: '43261195000000000199550010008200011982000013', emitente: '[TESTE] A; "B"',
  emitente_cnpj: '95000000000199', numero: '820001', serie: '1', emissao: '2026-12-01T02:30:00Z', valor: '12.50',
  situacao: 'autorizada', pagamento: 'sem_pagamento', xml, sha256: createHash('sha256').update(xml, 'utf8').digest('hex'),
  tamanho: 12, motivo: null, origem: 'sefaz', entrou_em: '2026-12-02T12:00:00Z', mudanca: 'nova', aviso: '', versao: 1 }
const pacote: PacoteMes = { cnpj: '55800425000177', sigla: 'RGF', mes: '2026-11-01', geracao: 2,
  gerado_em: '2026-12-08T14:00:00Z', corte_em: '2026-12-08T14:00:00Z', notas: [nota] }

it('mês anterior considera Brasília na virada do ano e no começo do mês UTC', () => {
  expect(mesPadraoPacote(new Date('2027-01-01T04:00:00Z'))).toBe('2026-12')
  expect(mesPadraoPacote(new Date('2027-01-01T02:00:00Z'))).toBe('2026-11')
  expect(mesPadraoPacote(new Date('2026-12-01T02:59:59Z'))).toBe('2026-10')
})
it('CSV com BOM, CRLF, chave legível, CNPJ, vírgula e escape', () => {
  const csv = montarCsvPacote([nota])
  expect(csv.startsWith('\uFEFFchave;emitente;CNPJ do emitente;número;série;emissão;valor;')).toBe(true)
  expect(csv.split('\r\n')).toHaveLength(3)
  expect(csv).toContain('4326 1195 0000 0000 0199 5500 1000 8200 0119 8200 0013')
  expect(csv).toContain('"[TESTE] A; ""B""";95.000.000/0001-99;820001;1;30/11/2026 23:30;12,50;autorizada;sem pagamento;sim;')
  expect(csv).toContain('SEFAZ automática;02/12/2026 09:00;nova;12;')
  expect(csv).toContain('Não inclui XML de eventos')
  expect(montarCsvPacote([{ ...nota, xml: null, motivo: 'SEFAZ não liberou', origem: 'xml_manual' }])).toContain('não;SEFAZ não liberou;enviado à mão')
})
it('neutraliza todos os campos de texto, inclusive tab, CR, aspas, ponto e vírgula e quebra', () => {
  for (const prefixo of ['=', '+', '-', '@', '\t', '\r']) {
    expect(campoCsv(prefixo + 'fórmula')).toContain("'" + prefixo)
    expect(montarCsvPacote([{ ...nota, emitente: prefixo + 'fórmula', numero: prefixo + 'n', aviso: prefixo + 'aviso' }])).toContain("'" + prefixo)
  }
  expect(campoCsv('a;"b"\r\nc')).toBe('"a;""b""\r\nc"')
})
it('nomes, pasta canceladas, CSV e bytes corretos após SHA-256', async () => {
  expect(nomesPacote(pacote)).toEqual({ zip: 'XML-RGF-55800425000177-2026-11-2.zip', csv: 'lista-notas-RGF-2026-11.csv' })
  expect(nomesPacote({ ...pacote, sigla: '' }).zip).toContain('XML-55800425000177-55800425000177')
  const zip = await montarZipPacote({ ...pacote, notas: [{ ...nota, situacao: 'cancelada' }] })
  const texto = new TextDecoder().decode(zip)
  expect(texto).toContain('canceladas/' + nota.chave + '-nfe.xml')
  expect(texto).toContain(xml)
  expect(texto).toContain(nomesPacote(pacote).csv)
})
it('hash ou tamanho divergente aborta, inclusive depois de verificar outra nota', async () => {
  await expect(montarZipPacote({ ...pacote, notas: [nota, { ...nota, sha256: '0'.repeat(64) }] })).rejects.toThrow('Nenhum arquivo foi baixado')
  await expect(montarZipPacote({ ...pacote, notas: [{ ...nota, tamanho: 9 }] })).rejects.toThrow('não confere')
})
it('preserva BOM, espaços e quebras do texto guardado, byte por byte', async () => {
  const original = '\uFEFF \r\n<a>ção</a>\r\n'
  const bytes = new TextEncoder().encode(original)
  const zip = await montarZipPacote({ ...pacote, notas: [{ ...nota, xml: original, tamanho: bytes.length,
    sha256: createHash('sha256').update(original, 'utf8').digest('hex') }] })
  const view = new DataView(zip.buffer)
  const inicio = 30 + view.getUint16(26, true)
  expect(zip.subarray(inicio, inicio + bytes.length)).toEqual(bytes)
})
it('RPCs enviam mês explícito e propagam falhas, sem inventar geração', async () => {
  const rpc = vi.mocked(supabase.rpc)
  rpc.mockResolvedValueOnce({ data: { empresas: [], avisos: { sem_data: 0, meses_alterados: [] } }, error: null } as Awaited<ReturnType<typeof supabase.rpc>>)
  expect((await carregarPacoteResumo('2026-11')).empresas).toEqual([])
  expect(rpc).toHaveBeenLastCalledWith('nfe_pacote_mes_resumo', { p_mes: '2026-11-01' })
  rpc.mockResolvedValueOnce({ data: pacote, error: null } as Awaited<ReturnType<typeof supabase.rpc>>)
  expect(await gerarPacoteMes(pacote.cnpj, '2026-11')).toEqual(pacote)
  expect(rpc).toHaveBeenLastCalledWith('nfe_pacote_mes_gerar', { p_cnpj: pacote.cnpj, p_mes: '2026-11-01' })
  rpc.mockResolvedValueOnce({ data: null, error: { message: 'Sem permissão' } } as Awaited<ReturnType<typeof supabase.rpc>>)
  await expect(carregarPacoteResumo('2026-11')).rejects.toThrow('Sem permissão')
  await expect(gerarPacoteMes(pacote.cnpj, '2026-13')).rejects.toThrow('mês válido')
})
