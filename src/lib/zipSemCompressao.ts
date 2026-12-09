/** ZIP clássico, método STORED. Não depende de DOM, rede ou do domínio de NF-e. */
export interface ZipArquivo { nome: string; bytes: Uint8Array }
const MAX32 = 0xffffffff
const tabelaCrc = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value >>> 0
})
export function crc32(bytes: Uint8Array): number {
  let crc = MAX32
  for (const byte of bytes) crc = (crc >>> 8) ^ tabelaCrc[(crc ^ byte) & 255]
  return (crc ^ MAX32) >>> 0
}
// O ZIP clássico guarda a hora local do relógio, sem fuso. Quem abre o arquivo
// no Brasil precisa ver a hora de Brasília, não a de UTC.
function relogioDos(data: Date, fusoHorario: string): { dia: number; hora: number } {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: fusoHorario, year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(data)
  const parte = (tipo: Intl.DateTimeFormatPartTypes) => Number(partes.find(p => p.type === tipo)?.value)
  let [ano, mes, dia, hora, minuto, segundo] = [parte('year'), parte('month'), parte('day'), parte('hour'), parte('minute'), parte('second')]
  if (ano < 1980) [ano, mes, dia, hora, minuto, segundo] = [1980, 1, 1, 0, 0, 0]
  if (ano > 2107) [ano, mes, dia, hora, minuto, segundo] = [2107, 12, 31, 23, 59, 58]
  return { dia: ((ano - 1980) << 9) | (mes << 5) | dia, hora: (hora << 11) | (minuto << 5) | Math.floor(segundo / 2) }
}
export function zipSemCompressao(arquivos: readonly ZipArquivo[], data = new Date(),
  fusoHorario = 'America/Sao_Paulo'): Uint8Array<ArrayBuffer> {
  if (arquivos.length > 65535) throw new Error('O pacote excede 65.535 arquivos. ZIP64 não é suportado.')
  if (!Number.isFinite(data.getTime())) throw new Error('Data inválida para o pacote.')
  const nomes = new Set<string>()
  const entradas = arquivos.map(arquivo => {
    if (!arquivo.nome || arquivo.nome.includes('\\') || arquivo.nome.startsWith('/') ||
      arquivo.nome.split('/').some(parte => parte === '..' || parte === '.') || arquivo.nome.includes('\0') || nomes.has(arquivo.nome)) {
      throw new Error('Nome de arquivo inválido ou repetido no pacote.')
    }
    nomes.add(arquivo.nome)
    const nome = new TextEncoder().encode(arquivo.nome)
    if (nome.length > 65535 || arquivo.bytes.length > MAX32) throw new Error('Arquivo excede o limite do ZIP clássico.')
    return { ...arquivo, nomeBytes: nome }
  })
  const locais = entradas.reduce((total, a) => total + 30 + a.nomeBytes.length + a.bytes.length, 0)
  const central = entradas.reduce((total, a) => total + 46 + a.nomeBytes.length, 0)
  if (locais + central + 22 > MAX32) throw new Error('O pacote excede 4 GB. ZIP64 não é suportado.')
  const bytes = new Uint8Array(locais + central + 22)
  const view = new DataView(bytes.buffer)
  const { dia, hora } = relogioDos(data, fusoHorario)
  const u16 = (offset: number, value: number) => view.setUint16(offset, value, true)
  const u32 = (offset: number, value: number) => view.setUint32(offset, value, true)
  let offset = 0
  let dir = locais
  for (const a of entradas) {
    const checksum = crc32(a.bytes)
    u32(offset, 0x04034b50); u16(offset + 4, 20); u16(offset + 6, 0x0800)
    u16(offset + 10, hora); u16(offset + 12, dia); u32(offset + 14, checksum)
    u32(offset + 18, a.bytes.length); u32(offset + 22, a.bytes.length); u16(offset + 26, a.nomeBytes.length)
    bytes.set(a.nomeBytes, offset + 30); bytes.set(a.bytes, offset + 30 + a.nomeBytes.length)
    u32(dir, 0x02014b50); u16(dir + 4, 20); u16(dir + 6, 20); u16(dir + 8, 0x0800)
    u16(dir + 12, hora); u16(dir + 14, dia); u32(dir + 16, checksum)
    u32(dir + 20, a.bytes.length); u32(dir + 24, a.bytes.length); u16(dir + 28, a.nomeBytes.length)
    u32(dir + 42, offset); bytes.set(a.nomeBytes, dir + 46)
    offset += 30 + a.nomeBytes.length + a.bytes.length
    dir += 46 + a.nomeBytes.length
  }
  u32(dir, 0x06054b50); u16(dir + 8, entradas.length); u16(dir + 10, entradas.length)
  u32(dir + 12, central); u32(dir + 16, locais)
  return bytes
}
