// Tax filing archive: turns KonnectS records into CSV + JSON filings, checksums them with SHA-256,
// uploads them to a private S3 bucket and keeps a pointer in Firestore at taxArchives/{archiveId}.
//
// Credentials come from Firebase secrets (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION,
// AWS_S3_TAX_BUCKET); nothing is stored in the repo. The S3 client is passed in, so tests use a fake.

'use strict';

const crypto = require('node:crypto');
const { platformReportingStatus, taxYearRange } = require('./taxCalculator');

const KINDS = Object.freeze({
  seller_annual_statement: 'Seller annual statement (tax year)',
  hmrc_platform_report: 'HMRC digital platform reporting export (calendar year)',
  company_tax_summary: 'Company Corporation Tax and VAT summary',
  employee_payroll: 'Employee payroll period (PAYE and NI)',
});

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const PERIOD = /^(\d{4}(-\d{2})?|\d{4}-\d{2}-\d{2})$/; // 2026, 2026-27 or 2026-04, 2026-04-30

/** Text cell for a CSV. Quotes when needed, and stops spreadsheet formula injection (=, +, -, @). */
function csvCell(value) {
  if (value === null || value === undefined) return '';
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(columns, rows) {
  const lines = [columns.map(csvCell).join(',')];
  for (const row of rows) lines.push(columns.map(c => csvCell(row[c])).join(','));
  return lines.join('\r\n') + '\r\n';
}

function sha256(body) {
  const digest = crypto.createHash('sha256').update(body).digest();
  return { hex: digest.toString('hex'), base64: digest.toString('base64') };
}

const toDate = v => (v && typeof v.toDate === 'function' ? v.toDate() : v instanceof Date ? v : v ? new Date(v) : null);
const gbp = p => (Number.isFinite(p) ? (p / 100).toFixed(2) : '');

/** Builds the CSV and JSON for one filing. Pure: no network. */
function buildFiling({ kind, period, subjectId = 'all', columns, rows, summary = {}, generatedAt = new Date() }) {
  if (!KINDS[kind]) throw new RangeError(`Unknown filing kind ${kind}`);
  if (!PERIOD.test(period || '')) throw new RangeError(`Bad period ${period}`);
  if (!SAFE_ID.test(subjectId)) throw new RangeError('Bad subject id');
  const csv = Buffer.from(toCsv(columns, rows), 'utf8');
  const json = Buffer.from(JSON.stringify({
    kind, description: KINDS[kind], period, subjectId,
    generatedAt: generatedAt.toISOString(), currency: 'GBP', columns, rowCount: rows.length, summary, rows,
  }, null, 2), 'utf8');
  return { kind, period, subjectId, generatedAt, csv, json, rowCount: rows.length, summary };
}

/**
 * Uploads a filing (CSV + JSON) and records it in taxArchives. Objects are never overwritten: each
 * upload gets its own key with the time and checksum, and S3 refuses a key that already exists.
 */
async function archiveFiling({ db, s3, PutObjectCommand, bucket, filing, createdBy, FieldValue }) {
  if (!bucket) throw new Error('AWS_S3_TAX_BUCKET is not set');
  const stamp = filing.generatedAt.toISOString().replace(/[:.]/g, '-');
  const files = {};
  for (const [ext, body, type] of [['csv', filing.csv, 'text/csv; charset=utf-8'], ['json', filing.json, 'application/json']]) {
    const sum = sha256(body);
    const key = `filings/${filing.kind}/${filing.period}/${filing.subjectId}/${stamp}-${sum.hex.slice(0, 12)}.${ext}`;
    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: type,
      ChecksumSHA256: sum.base64, // S3 recomputes it and rejects the upload if the bytes changed
      IfNoneMatch: '*',
      ServerSideEncryption: 'AES256',
      Metadata: { 'sha256-hex': sum.hex, kind: filing.kind, period: filing.period },
    }));
    files[ext] = { key, sha256: sum.hex, bytes: body.length, contentType: type };
  }
  const ref = db.collection('taxArchives').doc();
  await ref.set({
    kind: filing.kind, period: filing.period, subjectId: filing.subjectId,
    bucket, files, rowCount: filing.rowCount, summary: filing.summary,
    generatedAt: filing.generatedAt, createdBy, createdAt: FieldValue.serverTimestamp(),
  });
  return { archiveId: ref.id, files };
}

// ---------------------------------------------------------------------------
// Filing builders: each reads only what the server already recorded.
// ---------------------------------------------------------------------------

const ORDER_COLUMNS = ['orderId', 'paidAt', 'itemIds', 'grossGbp', 'deliveryGbp', 'platformFeeGbp', 'estimatedTaxHoldGbp', 'sellerNetGbp', 'livemode'];

function orderRow(id, o) {
  const gross = o.grossAmount ?? o.amountPence;
  const fee = o.platformFee ?? o.commissionPence;
  return {
    orderId: id,
    paidAt: toDate(o.createdAt),
    itemIds: (o.itemIds || [o.itemId]).filter(Boolean).join(' '),
    grossGbp: gbp(gross),
    deliveryGbp: gbp(o.deliveryFee ?? o.deliveryPence ?? 0),
    platformFeeGbp: gbp(fee),
    estimatedTaxHoldGbp: gbp(o.estimatedTaxHold ?? 0),
    sellerNetGbp: gbp(o.sellerNetAmount ?? (Number.isFinite(gross) && Number.isFinite(fee) ? gross - fee : NaN)),
    livemode: o.livemode === true,
  };
}

const inRange = (d, start, end) => d && d >= start && d < end;
const liveOnly = o => o.status !== 'refunded' && o.livemode === true;

/** One seller's paid orders in a tax year (6 April to 5 April). */
async function sellerAnnualStatement(db, sellerId, taxYear) {
  const { start, end } = taxYearRange(taxYear);
  const snap = await db.collection('orders').where('sellerId', '==', sellerId).get();
  const rows = [];
  let gross = 0, fees = 0, hold = 0;
  for (const doc of snap.docs) {
    const o = doc.data();
    if (!liveOnly(o) || !inRange(toDate(o.createdAt), start, end)) continue;
    rows.push(orderRow(doc.id, o));
    gross += o.grossAmount ?? o.amountPence ?? 0;
    fees += o.platformFee ?? o.commissionPence ?? 0;
    hold += o.estimatedTaxHold ?? 0;
  }
  rows.sort((a, b) => a.paidAt - b.paidAt);
  return { columns: ORDER_COLUMNS, rows, summary: { sales: rows.length, grossPence: gross, platformFeesPence: fees, estimatedTaxHoldPence: hold } };
}

/**
 * HMRC digital platform reporting, per seller, for a calendar year: paid goods orders, plus completed
 * service bookings and rides (counted, since their payments do not pass through KonnectS).
 */
async function platformReport(db, year) {
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year + 1, 0, 1));
  const sellers = new Map();
  const get = uid => {
    if (!sellers.has(uid)) sellers.set(uid, { sellerId: uid, goodsSales: 0, goodsConsiderationPence: 0, feesPence: 0, serviceJobs: 0, rides: 0 });
    return sellers.get(uid);
  };
  const orders = await db.collection('orders').where('createdAt', '>=', start).where('createdAt', '<', end).get();
  for (const doc of orders.docs) {
    const o = doc.data();
    if (!liveOnly(o) || !o.sellerId) continue;
    const s = get(o.sellerId);
    s.goodsSales += 1;
    s.goodsConsiderationPence += o.grossAmount ?? o.amountPence ?? 0;
    s.feesPence += o.platformFee ?? o.commissionPence ?? 0;
  }
  const bookings = await db.collection('bookings').where('status', '==', 'completed').get();
  for (const doc of bookings.docs) {
    const b = doc.data();
    const worker = b.workerId || b.requestedWorkerId;
    if (worker && inRange(toDate(b.completedAt || b.workDoneAt || b.createdAt), start, end)) get(worker).serviceJobs += 1;
  }
  const rides = await db.collection('ride_requests').where('status', '==', 'completed').get();
  for (const doc of rides.docs) {
    const r = doc.data();
    if (r.driverId && inRange(toDate(r.completedAt || r.updatedAt || r.createdAt), start, end)) get(r.driverId).rides += 1;
  }
  // HMRC needs each reportable seller's identity, not just the totals. The account holds the name,
  // date of birth and address; the tax identifier (NINO or UTR, or a company number for a business)
  // has no collection step in the app yet, so rows say exactly what is missing.
  const ids = [...sellers.keys()];
  const identity = new Map();
  for (let i = 0; i < ids.length; i += 100) {
    const snaps = await db.getAll(...ids.slice(i, i + 100).map(uid => db.doc(`users/${uid}`)));
    for (const snap of snaps) identity.set(snap.id, sellerIdentity(snap.exists ? snap.data() : {}));
  }
  const rows = [];
  for (const s of sellers.values()) {
    const status = platformReportingStatus(s);
    const who = identity.get(s.sellerId) || sellerIdentity({});
    rows.push({
      sellerId: s.sellerId, reportable: status.reportable, reasons: status.reasons.join('; '),
      legalName: who.legalName, dateOfBirth: who.dateOfBirth, address: who.address, taxIdentifier: who.taxIdentifier, companyNumber: who.companyNumber,
      missingForHmrc: status.reportable ? who.missing.join('; ') : '',
      goodsSales: s.goodsSales, goodsConsiderationGbp: gbp(s.goodsConsiderationPence), platformFeesGbp: gbp(s.feesPence),
      serviceJobs: s.serviceJobs, rides: s.rides,
    });
  }
  rows.sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1));
  return {
    columns: ['sellerId', 'reportable', 'reasons', 'legalName', 'dateOfBirth', 'address', 'taxIdentifier', 'companyNumber', 'missingForHmrc',
      'goodsSales', 'goodsConsiderationGbp', 'platformFeesGbp', 'serviceJobs', 'rides'],
    rows,
    summary: {
      sellers: rows.length, reportable: rows.filter(r => r.reportable).length,
      reportableMissingIdentity: rows.filter(r => r.reportable && r.missingForHmrc).length, calendarYear: year,
    },
  };
}

/** The identity HMRC's digital platform report asks for, from a users/{uid} doc, and what is missing. */
function sellerIdentity(u) {
  const str = v => (typeof v === 'string' ? v.trim() : '');
  const legalName = str(u.legalName) || str(u.fullName) || [str(u.firstName), str(u.lastName)].filter(Boolean).join(' ');
  const dateOfBirth = /^\d{4}-\d{2}-\d{2}$/.test(str(u.dateOfBirth)) ? str(u.dateOfBirth) : '';
  const address = str(u.postalAddress) || str(u.location?.address);
  const taxIdentifier = str(u.taxIdentifier);
  const companyNumber = str(u.companyNumber);
  const missing = [];
  if (!legalName) missing.push('legal name');
  if (!address) missing.push('address');
  if (!taxIdentifier && !companyNumber) missing.push('NINO/UTR or company number');
  if (!companyNumber && !dateOfBirth) missing.push('date of birth');
  return { legalName, dateOfBirth, address, taxIdentifier, companyNumber, missing };
}

/** Company ledger months (company_tax_ledger/{yyyy-mm}) inside a tax year. */
async function companyTaxSummary(db, taxYear) {
  const { start, end } = taxYearRange(taxYear);
  const snap = await db.collection('company_tax_ledger').get();
  const rows = [];
  const totals = { platformFeePence: 0, grossSalesPence: 0, orders: 0 };
  for (const doc of snap.docs) {
    const m = /^(\d{4})-(\d{2})$/.exec(doc.id);
    if (!m) continue;
    const monthStart = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
    // Tax years start on 6 April, so April is split; this summary is by calendar month and lists
    // April in the tax year it starts.
    if (monthStart < new Date(Date.UTC(start.getUTCFullYear(), 3, 1)) || monthStart >= new Date(Date.UTC(end.getUTCFullYear(), 3, 1))) continue;
    const d = doc.data();
    rows.push({ period: doc.id, orders: d.orders || 0, grossSalesGbp: gbp(d.grossSalesPence || 0), platformFeeGbp: gbp(d.platformFeePence || 0) });
    totals.platformFeePence += d.platformFeePence || 0;
    totals.grossSalesPence += d.grossSalesPence || 0;
    totals.orders += d.orders || 0;
  }
  rows.sort((a, b) => (a.period < b.period ? -1 : 1));
  return { columns: ['period', 'orders', 'grossSalesGbp', 'platformFeeGbp'], rows, summary: totals };
}

const PAYROLL_COLUMNS = ['employeeId', 'period', 'payDate', 'taxCode', 'niCategory', 'grossPayGbp', 'payeGbp', 'employeeNiGbp', 'employerNiGbp', 'pensionGbp', 'netPayGbp'];

/** Every employee's payroll record for one period (e.g. 2026-04). */
async function payrollPeriod(db, period) {
  const employees = await db.collection('employee_payroll_ledger').listDocuments();
  const snaps = await Promise.all(employees.map(e => e.collection('periods').doc(period).get()));
  const rows = [];
  for (const doc of snaps) {
    if (!doc.exists) continue;
    const p = doc.data();
    rows.push({
      employeeId: doc.ref.parent.parent.id, period: p.period, payDate: p.payDate, taxCode: p.taxCode, niCategory: p.niCategory,
      grossPayGbp: gbp(p.grossPayPence), payeGbp: gbp(p.payePence), employeeNiGbp: gbp(p.employeeNiPence),
      employerNiGbp: gbp(p.employerNiPence), pensionGbp: gbp(p.pensionPence || 0), netPayGbp: gbp(p.netPayPence),
    });
  }
  rows.sort((a, b) => (a.employeeId < b.employeeId ? -1 : 1));
  return { columns: PAYROLL_COLUMNS, rows, summary: { employees: rows.length } };
}

/** A seller's paid turnover over the 12 months before `now`, for the VAT threshold check. */
async function sellerRollingTurnover(db, sellerId, now = new Date()) {
  const from = new Date(now.getTime() - 365 * 24 * 3600 * 1000);
  const snap = await db.collection('orders').where('sellerId', '==', sellerId).get();
  let total = 0;
  for (const doc of snap.docs) {
    const o = doc.data();
    if (liveOnly(o) && inRange(toDate(o.createdAt), from, now)) total += o.grossAmount ?? o.amountPence ?? 0;
  }
  return total;
}

module.exports = { sellerIdentity, KINDS, sellerRollingTurnover, csvCell, toCsv, sha256, buildFiling, archiveFiling, sellerAnnualStatement, platformReport, companyTaxSummary, payrollPeriod, orderRow };
