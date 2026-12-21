// Minimal XLSX reader for cut lists: unzip (DecompressionStream), first
// worksheet, shared/inline strings and numbers. No external library.

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function unzip(buffer) {
  const data = new Uint8Array(buffer);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Файлът не е XLSX (ZIP)');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const files = new Map();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('Повреден XLSX файл');
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true), extra = view.getUint16(p + 30, true), comment = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    const name = dec.decode(data.subarray(p + 46, p + 46 + nameLen));
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    files.set(name, {method, raw: data.subarray(start, start + size)});
    p += 46 + nameLen + extra + comment;
  }
  return {
    has: name => files.has(name),
    async text(name) {
      const f = files.get(name);
      if (!f) return null;
      const bytes = f.method === 0 ? f.raw : f.method === 8 ? await inflate(f.raw) : null;
      if (!bytes) throw new Error('Неподдържана компресия в XLSX');
      return dec.decode(bytes);
    },
  };
}

const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const texts = xml => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => unescape(m[1])).join('');

function colIndex(ref) {
  let n = 0;
  for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

// Rows of the first worksheet as arrays of strings/numbers.
export async function readRows(buffer) {
  const zip = await unzip(buffer);
  const shared = [];
  const ss = await zip.text('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(texts(m[1]));
  let sheet = 'xl/worksheets/sheet1.xml';
  const wb = await zip.text('xl/workbook.xml'), rels = await zip.text('xl/_rels/workbook.xml.rels');
  const first = wb && wb.match(/<sheet\b[^>]*r:id="([^"]+)"/);
  if (first && rels) {
    const t = rels.match(new RegExp(`<Relationship\\b[^>]*Id="${first[1]}"[^>]*Target="([^"]+)"`)) ||
      rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${first[1]}"`));
    if (t) sheet = t[1].startsWith('/') ? t[1].slice(1) : 'xl/' + t[1].replace(/^\.\//, '');
  }
  const xml = await zip.text(sheet);
  if (!xml) throw new Error('Няма работен лист в XLSX файла');
  const rows = [];
  for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], body = c[2] || '';
      const ref = attrs.match(/\br="([A-Z]+\d+)"/);
      const type = (attrs.match(/\bt="(\w+)"/) || [])[1];
      const v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let val = null;
      if (type === 's') val = shared[+v] ?? '';
      else if (type === 'inlineStr') val = texts(body);
      else if (type === 'str' || type === 'e') val = v == null ? '' : unescape(v);
      else if (type === 'b') val = v === '1';
      else if (v != null && v !== '') val = Number(v);
      row[ref ? colIndex(ref[1]) : row.length] = val;
    }
    const n = (r[1].match(/\br="(\d+)"/) || [])[1];
    rows[n ? n - 1 : rows.length] = row;
  }
  return Array.from(rows, r => r || []);
}

const COLUMNS = {
  a: [/размер\s*[аa]/i, /^a\b/i, /дължина|length/i],
  b: [/размер\s*[бb]/i, /^b\b/i, /ширина|width/i],
  h: [/дебелина|thickness/i],
  n: [/^брой|бр\.?$|количество|qty|quantity|count/i],
  label: [/етикет|label|означение|име|name/i],
  material: [/материал|material/i],
};

// Find the header row and columns; return panels [label, a, b, h] and notes.
export function cutListFromRows(rows) {
  let header = -1, cols = null;
  for (let i = 0; i < Math.min(rows.length, 20) && header < 0; i++) {
    const cells = (rows[i] || []).map(v => (v == null ? '' : String(v).trim()));
    const found = {};
    for (const [key, patterns] of Object.entries(COLUMNS)) {
      for (const re of patterns) {
        const j = cells.findIndex((c, k) => c && re.test(c) && !Object.values(found).includes(k));
        if (j >= 0) { found[key] = j; break; }
      }
    }
    if (found.a != null && found.b != null) { header = i; cols = found; }
  }
  if (header < 0) throw new Error('Не са намерени колони за размерите (напр. „Размер А“ и „Размер Б“)');
  const panels = [], skipped = [];
  const num = v => (typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.').replace(/[^\d.]/g, '')));
  for (let i = header + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    if (!r.some(v => v != null && v !== '')) continue;
    const a = Math.round(num(r[cols.a])), b = Math.round(num(r[cols.b]));
    let h = cols.h != null ? num(r[cols.h]) : NaN;
    if (!(h > 0) && cols.material != null) {
      const m = String(r[cols.material] ?? '').match(/(\d+(?:[.,]\d+)?)\s*мм|(\d+(?:[.,]\d+)?)\s*mm/i);
      if (m) h = num(m[1] || m[2]);
    }
    h = Math.max(1, Math.round(h));
    const n = cols.n != null ? Math.round(num(r[cols.n])) : 1;
    if (!(a > 0 && b > 0 && h > 0 && n > 0)) { skipped.push(i + 1); continue; }
    const raw = cols.label != null && r[cols.label] != null ? String(r[cols.label]).trim() : '';
    const names = raw ? raw.split(/\s*[,;]\s*/).filter(Boolean) : [];
    for (let k = 0; k < n; k++) {
      const label = names.length === n ? names[k] : (names[0] || 'Ред ' + (i + 1)) + (n > 1 && names.length !== n ? '-' + (k + 1) : '');
      panels.push([label, a, b, h]);
    }
  }
  return {panels, skipped, header: header + 1, columns: cols};
}

export async function readCutList(buffer) {
  return cutListFromRows(await readRows(buffer));
}
