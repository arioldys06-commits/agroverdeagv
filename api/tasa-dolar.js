const zlib = require('zlib');

const BCRD_URL = 'https://cdn.bancentral.gov.do/documents/estadisticas/mercado-cambiario/documents/TASA_DOLAR_REFERENCIA_MC.xlsx';
const MESES = { Ene:1, Feb:2, Mar:3, Abr:4, May:5, Jun:6, Jul:7, Ago:8, Aug:8, Sep:9, Oct:10, Nov:11, Dic:12 };

function unzipEntry(buf, wanted) {
  // Find End Of Central Directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip eocd not found');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('zip central dir');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    if (name === wanted) {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const comp = buf.subarray(dataStart, dataStart + compSize);
      return method === 0 ? comp : zlib.inflateRawSync(comp);
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error('entry not found: ' + wanted);
}

function parseRate(buf) {
  const shared = unzipEntry(buf, 'xl/sharedStrings.xml').toString('utf8');
  const strings = [...shared.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m =>
    m[1].replace(/<[^>]+>/g, '').trim());
  const sheet = unzipEntry(buf, 'xl/worksheets/sheet1.xml').toString('utf8');
  const rows = [...sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)];
  for (let i = rows.length - 1; i >= 0; i--) {
    const cells = {};
    for (const c of rows[i][1].matchAll(/<c r="([A-E])\d+"[^>]*(?:t="s")?[^>]*><v>([^<]+)<\/v>/g)) {
      cells[c[1]] = c[2];
    }
    const year = parseInt(cells.A, 10);
    const day = parseInt(cells.C, 10);
    const compra = parseFloat(cells.D);
    const venta = parseFloat(cells.E);
    const mesTxt = strings[parseInt(cells.B, 10)] || '';
    const month = MESES[mesTxt.trim()];
    if (year > 2000 && day >= 1 && day <= 31 && month && compra > 0 && venta > 0) {
      return { compra, venta, fecha: `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}` };
    }
  }
  throw new Error('no rate row');
}

module.exports = async (req, res) => {
  try {
    const r = await fetch(BCRD_URL, { headers: { 'User-Agent': 'agroverdeagv.com tasa dolar' } });
    if (!r.ok) throw new Error('BCRD ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    const rate = parseRate(buf);
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(200).json({ ...rate, fuente: 'Banco Central de la República Dominicana (BCRD), tasa de referencia del mercado spot' });
  } catch (e) {
    res.setHeader('Cache-Control', 's-maxage=300');
    res.status(502).json({ error: 'No se pudo leer la tasa del BCRD' });
  }
};
