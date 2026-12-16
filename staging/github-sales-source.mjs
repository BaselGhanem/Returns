const cohort = `BaselGhanem/Returns`;
const branch = `returns-sales-upload`;
const filesApi = `https://api.github.com/repos/${cohort}/contents?ref=${branch}`;
const historicalFile = `Returns_Sales_Template (2).xlsx`;
const xlsxModule = `https://cdn.jsdelivr.net/npm/xlsx@0.18.5/xlsx.mjs`;
const clean = value => String(value ?? ``).trim();
const normalized = value => clean(value).toLocaleLowerCase(`ar`).replace(/\s+/g, ` `);
const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, `0`)).join(``);
const hash = async value => hex(await crypto.subtle.digest(`SHA-256`, new TextEncoder().encode(JSON.stringify(value))));
const requireValue = (value, code) => {
  if (!value) throw Object.assign(new Error(code), { code });
};

function saleDate(value, xlsx) {
  if (value instanceof Date && Number.isFinite(+value)) return value.toISOString().slice(0, 10);
  const date = typeof value === `number` ? xlsx.SSF.parse_date_code(value) : null;
  const parts = date ? [date.y, date.m, date.d] : clean(value).match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)?.slice(1);
  if (!parts) return ``;
  const [year, month, day] = parts.map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? parsed.toISOString().slice(0, 10) : ``;
}

function units(value) {
  const text = clean(value).replace(/[٠-٩]/g, digit => String(`٠١٢٣٤٥٦٧٨٩`.indexOf(digit))).replace(/٬/g, `,`);
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) ? Number(text.replace(/,/g, ``)) : NaN;
}

export async function readSalesCatalog(workbooks, xlsx, scopeKey) {
  requireValue(Boolean(scopeKey), `invalid-sales-scope`);
  const pharmacies = new Map(), owners = new Map(), datesByFile = [];
  for (const { name, bytes } of workbooks) {
    const workbook = xlsx.read(bytes, { type: `array`, cellDates: true });
    const sheet = workbook.Sheets.Sales;
    requireValue(sheet, `invalid-github-sales-workbook`);
    const rows = xlsx.utils.sheet_to_json(sheet, { defval: ``, raw: false });
    const raw = xlsx.utils.sheet_to_json(sheet, { defval: ``, raw: true });
    requireValue(rows.length > 0 && raw.length === rows.length, `invalid-github-sales-workbook`);
    let first = ``, last = ``;
    for (const [index, row] of rows.entries()) {
      const rep = normalized(row[`اسم المندوب`]), code = clean(row[`كود الصيدلية`]);
      const date = saleDate(raw[index][`تاريخ البيع`], xlsx);
      requireValue(rep && code && date, `invalid-github-sales-row`);
      if (!first || date < first) first = date;
      if (!last || date > last) last = date;
      const seen = owners.get(code) ?? new Set();
      seen.add(rep);
      owners.set(code, seen);
      if (rep !== scopeKey) continue;
      const pharmacyName = clean(row[`اسم الصيدلية`]), productName = clean(row[`اسم الصنف`]);
      const batch = clean(row.Batch || row[`الباتش`]);
      const sold = units(row[`الكمية المباعة`]), bonus = units(row[`البونص`] || row[`الكمية المجانية`] || `0`);
      requireValue(pharmacyName && productName && batch && Number.isSafeInteger(sold)
        && Number.isSafeInteger(bonus) && Number.isSafeInteger(sold + bonus)
        && sold + bonus > 0, `invalid-github-sales-row`);
      const pharmacy = pharmacies.get(code) ?? { pharmacyCode: code, pharmacyName, batches: new Map() };
      requireValue(normalized(pharmacy.pharmacyName) === normalized(pharmacyName), `conflicting-github-pharmacy`);
      const product = normalized(productName), key = JSON.stringify([product, batch]);
      const sale = pharmacy.batches.get(key) ?? { product, productName, batch, totalPurchased: 0 };
      sale.totalPurchased += sold + bonus;
      requireValue(Number.isSafeInteger(sale.totalPurchased), `invalid-github-sales-row`);
      pharmacy.batches.set(key, sale);
      pharmacies.set(code, pharmacy);
    }
    datesByFile.push({ name, first, last });
  }
  datesByFile.sort((a, b) => a.first.localeCompare(b.first));
  requireValue(datesByFile.every((file, index) => index === 0 || datesByFile[index - 1].last < file.first),
    `overlapping-github-sales-files`);
  const catalog = new Map();
  const stock = new Map();
  await Promise.all([...pharmacies.values()].map(async ({ pharmacyCode, pharmacyName, batches }) => {
    requireValue(owners.get(pharmacyCode).size === 1, `conflicting-github-pharmacy`);
    const id = await hash(pharmacyCode);
    const entries = await Promise.all([...batches.values()].map(async ({ product, productName, batch, totalPurchased }) => ({
      id: await hash([`return-batch-v1`, pharmacyCode, product, batch]), productName, batch, totalPurchased
    })));
    catalog.set(id, { id, pharmacyCode, pharmacyName, entries: entries.sort((a, b) => a.id.localeCompare(b.id)) });
    for (const item of entries) stock.set(item.id, { ...item, pharmacyId: id });
  }));
  return { catalog, stock, datesByFile };
}

export async function fetchSalesWorkbooks(fetchFile = fetch) {
  const response = await fetchFile(filesApi, { cache: `no-cache` });
  requireValue(response.ok, `github-sales-unavailable`);
  const listing = await response.json();
  requireValue(Array.isArray(listing), `github-sales-unavailable`);
  const files = listing.filter(item => item.type === `file` && (item.name === historicalFile
    || /^sales_\d{4}(?:-\d{2}(?:-\d{2})?)?(?:_to_\d{4}-\d{2}-\d{2})?\.xlsx$/i.test(item.name)));
  requireValue(files.length > 0 && files.length <= 24, `github-sales-files-missing`);
  const workbooks = [];
  for (const { name, sha, size } of files) {
    requireValue(/^[a-f0-9]{40}$/.test(sha) && Number.isSafeInteger(size) && size > 0 && size <= 25 * 1024 * 1024,
      `invalid-github-sales-workbook`);
    const url = `https://raw.githubusercontent.com/${cohort}/${branch}/${encodeURIComponent(name)}`;
    const book = await fetchFile(url, { cache: `no-cache` });
    requireValue(book.ok, `github-sales-unavailable`);
    const bytes = await book.arrayBuffer();
    requireValue(bytes.byteLength === size, `github-sales-changed-during-load`);
    const prefix = new TextEncoder().encode(`blob ${size}\0`);
    const data = new Uint8Array(prefix.length + size);
    data.set(prefix);
    data.set(new Uint8Array(bytes), prefix.length);
    requireValue(hex(await crypto.subtle.digest(`SHA-1`, data)) === sha, `github-sales-changed-during-load`);
    workbooks.push({ name, bytes });
  }
  return workbooks;
}

function page(items, { pageSize = 60, after = null } = {}) {
  const offset = after ? items.findIndex(row => row.id === after) + 1 : 0;
  requireValue(Number.isSafeInteger(pageSize) && pageSize > 0 && pageSize <= 75 && (!after || offset > 0),
    `invalid-github-sales-page`);
  const rows = items.slice(offset, offset + pageSize);
  return { rows, after: offset + rows.length < items.length ? rows.at(-1).id : null };
}

export function githubSalesApi(profile, { supportedBatches, sendRequest, readCorrections, sendCorrection,
  loadWorkbook = fetchSalesWorkbooks, loadXlsx = () => import(xlsxModule) }) {
  let catalogPromise;
  const data = () => {
    requireValue(profile?.active === true && profile.role === `representative`, `invalid-sales-scope`);
    catalogPromise ??= Promise.all([loadWorkbook(), loadXlsx()])
      .then(([workbooks, xlsx]) => readSalesCatalog(workbooks, xlsx, profile.scopeKey))
      .catch(error => { catalogPromise = null; throw error; });
    return catalogPromise;
  };
  return {
    async listSparkPharmacies(_db, _profile, options) {
      return page([...((await data()).catalog.values())].sort((a, b) => a.id.localeCompare(b.id)), options);
    },
    async listSparkBatches(_db, _profile, pharmacyId, options) {
      return page((await data()).catalog.get(pharmacyId)?.entries ?? [], options);
    },
    async loadSparkAvailability(_db, _profile, balanceId) {
      const item = (await data()).stock.get(balanceId);
      requireValue(item, `batch-not-purchased`);
      return { available: item.totalPurchased, label: `المشتراة حسب المبيعات` };
    },
    async submitSparkReturn(db, uid, request) {
      requireValue(uid === profile.boundUid, `invalid-sales-scope`);
      const { stock } = await data();
      for (const line of request.lines) {
        const item = stock.get(line.balanceId);
        requireValue(item?.pharmacyId === request.pharmacyId && line.quantity <= item.totalPurchased,
          `batch-not-purchased`);
      }
      const ids = new Set(request.lines.map(line => line.balanceId));
      const found = new Map();
      let after = null;
      do {
        const result = await supportedBatches(db, profile, request.pharmacyId, { pageSize: 4, after });
        for (const item of result.rows) if (ids.has(item.id)) found.set(item.id, item);
        after = result.after;
      } while (after && found.size < ids.size);
      const lines = request.lines.map(line => {
        const approved = found.get(line.balanceId);
        requireValue(approved?.catalogPage && line.quantity <= approved.totalPurchased,
          `github-batch-not-ready-for-submission`);
        return { balanceId: line.balanceId, quantity: line.quantity, catalogPage: approved.catalogPage };
      });
      return sendRequest(db, uid, { ...request, lines });
    },
    listSparkCorrections: readCorrections,
    correctSparkReturn: sendCorrection
  };
}
