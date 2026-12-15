import { deflateRawSync, crc32 } from 'node:zlib';
// Deterministic large-workspace fixture shared by benchmarks and scale tests.
import { emptyWorkspace, createAccount } from '../../v3/dist/domain.js';

export function bigWorkspace(n = 50000, years = 5) {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const w = emptyWorkspace();
  const ids = ['chk', 'sav', 'card'];
  createAccount(
    w,
    { name: 'Checking', kind: 'checking', currency: 'USD', openingMinor: 500000 },
    'chk'
  );
  createAccount(
    w,
    { name: 'Savings', kind: 'savings', currency: 'USD', openingMinor: 1000000 },
    'sav'
  );
  createAccount(w, { name: 'Card', kind: 'credit-card', currency: 'USD', openingMinor: 0 }, 'card');
  const merchants = Array.from({ length: 400 }, (_, i) => `Merchant ${i}`);
  const cats = [
    'Groceries',
    'Dining',
    'Fuel',
    'Utilities',
    'Rent',
    'Shopping',
    'Health',
    'Travel',
    'Subscriptions',
    'Misc',
  ];
  const start = Date.UTC(2026 - years, 0, 1),
    span = years * 365;
  for (let i = 0; i < n; i++) {
    const date = new Date(start + Math.floor(rnd() * span) * 86400000).toISOString().slice(0, 10);
    const r = rnd();
    if (r < 0.04) {
      const amt = 1000 + Math.floor(rnd() * 50000),
        pairId = `p${i}`;
      const common = {
        currency: 'USD',
        date,
        description: 'Transfer',
        kind: 'transfer',
        category: 'Transfer',
        pairId,
      };
      w.entries.push(
        { ...common, id: `e${i}a`, accountId: 'chk', deltaMinor: -amt },
        { ...common, id: `e${i}b`, accountId: 'sav', deltaMinor: amt }
      );
      i++;
    } else if (r < 0.1) {
      w.entries.push({
        id: `e${i}`,
        accountId: 'chk',
        currency: 'USD',
        date,
        description: 'Payroll',
        kind: 'income',
        category: 'Income',
        deltaMinor: 150000 + Math.floor(rnd() * 100000),
      });
    } else {
      w.entries.push({
        id: `e${i}`,
        accountId: ids[rnd() < 0.5 ? 0 : 2],
        currency: 'USD',
        date,
        description: merchants[Math.floor(rnd() * merchants.length)],
        kind: 'expense',
        category: cats[Math.floor(rnd() * cats.length)],
        deltaMinor: -(100 + Math.floor(rnd() * 20000)),
      });
    }
  }
  return w;
}

/** A small .xlsx built by hand: a zip of the few XML parts Excel writes. */
export function makeXLSX(
  sheet,
  { shared = [], styles = '', date1904 = false, store = false } = {}
) {
  const parts = {
    '[Content_Types].xml': '<Types/>',
    'xl/workbook.xml': `<workbook><workbookPr${date1904 ? ' date1904="1"' : ''}/><sheets><sheet name="Activity" sheetId="1" r:id="rId7"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="rId7" Type="worksheet" Target="worksheets/data.xml"/></Relationships>',
    'xl/worksheets/data.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
    'xl/sharedStrings.xml': `<sst>${shared.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`,
    'xl/styles.xml': styles,
  };
  const local = [],
    central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const raw = Buffer.from(text),
      data = store ? raw : deflateRawSync(raw),
      n = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(store ? 0 : 8, 8);
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(store ? 0 : 8, 10);
    dir.writeUInt32LE(crc32(raw), 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(n.length, 28);
    dir.writeUInt32LE(offset, 42);
    local.push(head, n, data);
    central.push(dir, n);
    offset += 30 + n.length + data.length;
  }
  const dirBytes = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(dirBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, dirBytes, end]));
}
