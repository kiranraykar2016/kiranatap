import type { InventoryItem, LanguageName } from '../types';

export const SHOP_NAME = 'KiranaTap';
export const SHOP_AVATAR_URL = '/src/assets/images/shop_kirana_avatar_1795759733681.jpg';

export const OWNER_PROFILES = [
  'Ramesh Kumar (Owner)',
  'Lakshmi Devi (Co-owner)',
  'Karthik R. (Counter Staff)',
];

export const INITIAL_INVENTORY_ITEMS: InventoryItem[] = [
  {
    id: 'sugar',
    name: 'Sugar',
    hindi: 'चीनी',
    kannada: 'ಸಕ್ಕರೆ',
    tamil: 'சர்க்கரை',
    unit: '1kg',
    packQuantity: 1000,
    packUnit: 'g',
    kind: 'weight',
    priceRs: 45,
    quantity: 20,
  },
  {
    id: 'rice',
    name: 'Rice',
    hindi: 'चावल',
    kannada: 'ಅಕ್ಕಿ',
    tamil: 'அரிசி',
    unit: '1kg',
    packQuantity: 1000,
    packUnit: 'g',
    kind: 'weight',
    priceRs: 60,
    quantity: 15,
  },
  {
    id: 'tea',
    name: 'Tea',
    hindi: 'चाय पत्ती',
    kannada: 'ಚಹಾ',
    tamil: 'தேயிலை',
    unit: '250g',
    packQuantity: 250,
    packUnit: 'g',
    kind: 'weight',
    priceRs: 80,
    quantity: 4,
  },
  {
    id: 'milk',
    name: 'Milk',
    hindi: 'दूध',
    kannada: 'ಹಾಲು',
    tamil: 'பால்',
    unit: '1L',
    packQuantity: 1000,
    packUnit: 'ml',
    kind: 'volume',
    priceRs: 30,
    quantity: 10,
  },
];

export function formatRsClient(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return Number.isInteger(rounded) ? `Rs ${rounded}` : `Rs ${rounded.toFixed(2)}`;
}

export function formatStockQuantity(qty: number): string {
  const rounded = Math.round(qty * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, '');
}

export type StockStatus = 'out' | 'low' | 'ok';

export function getStockStatus(quantity: number): StockStatus {
  if (quantity <= 0) return 'out';
  if (quantity < 5) return 'low';
  return 'ok';
}

export function formatMultilingualAliases(item: {
  hindi: string;
  kannada: string;
  tamil: string;
}): string {
  return [item.hindi, item.kannada, item.tamil].filter((v) => v && v.trim()).join(' · ');
}

export function previewLineTotalClient(
  inventory: Array<{
    name: string;
    packQuantity: number;
    kind: 'weight' | 'volume' | 'count';
    priceRs: number;
  }>,
  name: string,
  quantity: number,
  unit: string
): number {
  const item = inventory.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (!item || !Number.isFinite(quantity) || quantity <= 0) return 0;

  const u = unit.trim().toLowerCase();
  let baseAmount = quantity * item.packQuantity;

  if (item.kind === 'weight') {
    if (u === 'kg' || u === 'kilogram' || u === 'kilograms' || u === 'kilo') {
      baseAmount = quantity * 1000;
    } else if (u === 'g' || u === 'gm' || u === 'gms' || u === 'gram' || u === 'grams') {
      baseAmount = quantity;
    }
  } else if (item.kind === 'volume') {
    if (u === 'l' || u === 'ltr' || u === 'liter' || u === 'litre' || u === 'liters' || u === 'litres') {
      baseAmount = quantity * 1000;
    } else if (u === 'ml' || u === 'milliliter' || u === 'millilitre') {
      baseAmount = quantity;
    }
  } else {
    baseAmount = quantity;
  }

  return Math.round((baseAmount / item.packQuantity) * item.priceRs * 100) / 100;
}

export interface CsvImportRowInput {
  name: string;
  hindi: string;
  kannada: string;
  tamil: string;
  unit: string;
  price: number;
  quantity: number;
}

export interface CsvPreviewRow {
  rowNumber: number;
  raw: Record<string, string>;
  parsed?: CsvImportRowInput;
  action?: 'add' | 'update';
  existingItem?: InventoryItem;
  errors: string[];
}

export interface CsvParseResult {
  headerError: string | null;
  rows: CsvPreviewRow[];
  validRows: CsvImportRowInput[];
  errorCount: number;
}

const REQUIRED_CSV_COLUMNS = ['name', 'hindi', 'kannada', 'tamil', 'unit', 'price', 'quantity'] as const;

function parseCsvLines(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    rows.push(currentRow);
  }

  return rows;
}

export function parseAndValidateInventoryCsv(
  csvText: string,
  currentInventory: InventoryItem[]
): CsvParseResult {
  const matrix = parseCsvLines(csvText);
  if (matrix.length === 0) {
    return {
      headerError: 'CSV file is empty. Expected columns: name, hindi, kannada, tamil, unit, price, quantity.',
      rows: [],
      validRows: [],
      errorCount: 1,
    };
  }

  const rawHeaders = matrix[0].map((h) => h.trim().toLowerCase());
  const missingColumns = REQUIRED_CSV_COLUMNS.filter((col) => !rawHeaders.includes(col));
  if (missingColumns.length > 0) {
    return {
      headerError: `Missing required CSV column(s): ${missingColumns.join(', ')}. Required headers: name, hindi, kannada, tamil, unit, price, quantity.`,
      rows: [],
      validRows: [],
      errorCount: 1,
    };
  }

  if (matrix.length === 1) {
    return {
      headerError: 'CSV contains only a header row and no product rows.',
      rows: [],
      validRows: [],
      errorCount: 1,
    };
  }

  if (matrix.length - 1 > 200) {
    return {
      headerError: `CSV has ${matrix.length - 1} rows. Maximum allowed per upload is 200 rows.`,
      rows: [],
      validRows: [],
      errorCount: 1,
    };
  }

  const colIndex: Record<string, number> = {};
  for (const col of REQUIRED_CSV_COLUMNS) {
    colIndex[col] = rawHeaders.indexOf(col);
  }

  const seenNames = new Set<string>();
  const rows: CsvPreviewRow[] = [];
  const validRows: CsvImportRowInput[] = [];
  let errorCount = 0;

  for (let i = 1; i < matrix.length; i += 1) {
    const cells = matrix[i];
    const rowNumber = i + 1;
    const raw: Record<string, string> = {};
    for (const col of REQUIRED_CSV_COLUMNS) {
      raw[col] = (cells[colIndex[col]] ?? '').trim();
    }

    const rowErrors: string[] = [];
    const name = raw.name;
    const unit = raw.unit;
    const price = Number(raw.price);
    const quantity = Number(raw.quantity);

    if (!name) {
      rowErrors.push('Product name is required.');
    } else if (name.length > 80) {
      rowErrors.push('Product name must be 80 characters or fewer.');
    } else if (seenNames.has(name.toLowerCase())) {
      rowErrors.push(`Duplicate product "${name}" in this CSV.`);
    }

    if (!unit) {
      rowErrors.push('Unit is required (e.g. 1kg, 250g, 1L, 1 pack).');
    } else if (unit.length > 30) {
      rowErrors.push('Unit must be 30 characters or fewer.');
    }

    if (!raw.price || !Number.isFinite(price) || price <= 0 || price > 100000) {
      rowErrors.push('Price must be a positive number (Rs 1 to Rs 100000).');
    }

    if (raw.quantity === '' || !Number.isFinite(quantity) || quantity < 0 || quantity > 100000) {
      rowErrors.push('Quantity must be 0 or greater.');
    }

    if (name) {
      seenNames.add(name.toLowerCase());
    }

    const existingItem = name
      ? currentInventory.find((inv) => inv.name.toLowerCase() === name.toLowerCase())
      : undefined;

    if (rowErrors.length > 0) {
      errorCount += 1;
      rows.push({
        rowNumber,
        raw,
        action: existingItem ? 'update' : 'add',
        existingItem,
        errors: rowErrors,
      });
    } else {
      const parsed: CsvImportRowInput = {
        name,
        hindi: raw.hindi,
        kannada: raw.kannada,
        tamil: raw.tamil,
        unit,
        price: Math.round(price * 100) / 100,
        quantity: Math.round(quantity * 100) / 100,
      };
      validRows.push(parsed);
      rows.push({
        rowNumber,
        raw,
        parsed,
        action: existingItem ? 'update' : 'add',
        existingItem,
        errors: [],
      });
    }
  }

  return {
    headerError: null,
    rows,
    validRows,
    errorCount,
  };
}

export const SAMPLE_INVENTORY_CSV = [
  'name,hindi,kannada,tamil,unit,price,quantity',
  'Sugar,चीनी,ಸಕ್ಕರೆ,சர்க்கரை,1kg,48,25',
  'Paneer,पनीर,ಪನೀರ್,பனீர்,200g,90,8',
  'Cooking Oil,खाना पकाने का तेल,ಅಡುಗೆ ಎಣ್ಣೆ,சமையல் எண்ணெய்,1L,145,12',
  'Toor Dal,तूर दाल,ತೊಗರಿ ಬೇಳೆ,துவரம் பருப்பு,1kg,160,4',
].join('\n');

export interface SamplePrompt {
  id: string;
  language: LanguageName | 'Unlisted';
  label: string;
  text: string;
}

export const SAMPLE_PROMPTS: SamplePrompt[] = [
  {
    id: 'hi-order',
    language: 'Hindi',
    label: 'Hindi · 500g चीनी + 2L दूध',
    text: 'मुझे 500 ग्राम चीनी और 2 लीटर दूध चाहिए',
  },
  {
    id: 'kn-order',
    language: 'Kannada',
    label: 'Kannada · 2kg ಅಕ್ಕಿ + 500g ಟೀ',
    text: '2 ಕೆಜಿ ಅಕ್ಕಿ ಮತ್ತು 500 ಗ್ರಾಂ ಟೀ ಕೊಡಿ',
  },
  {
    id: 'ta-order',
    language: 'Tamil',
    label: 'Tamil · 500ml பால் + 1kg சர்க்கரை',
    text: '500 மிலி பால் மற்றும் 1 கிலோ சர்க்கரை வேண்டும்',
  },
  {
    id: 'en-mixed-order',
    language: 'English',
    label: 'English · 500g Sugar + Paneer',
    text: 'Please pack 500g sugar, 1kg rice, and 200g paneer',
  },
  {
    id: 'hi-unlisted',
    language: 'Unlisted',
    label: 'Hindi · Paneer Only (Unlisted)',
    text: 'क्या आपके पास 200 ग्राम पनीर है? कितने का है?',
  },
  {
    id: 'kn-unlisted',
    language: 'Unlisted',
    label: 'Kannada · Oil Only (Unlisted)',
    text: 'ಅಡುಗೆ ಎಣ್ಣೆ 1 ಲೀಟರ್ ಬೆಲೆ ಎಷ್ಟು?',
  },
];
