'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const tax = require('./taxCalculator');
const archive = require('./taxArchive');

const Y = '2026-27';
const P = n => Math.round(n * 100);

test('tax year boundaries are 6 April', () => {
  assert.equal(tax.taxYearFor(new Date('2026-04-05T23:59:59Z')), '2025-26');
  assert.equal(tax.taxYearFor(new Date('2026-04-06T00:00:00Z')), '2026-27');
  assert.equal(tax.taxYearFor(new Date('2027-01-31T12:00:00Z')), '2026-27');
  const r = tax.taxYearRange('2026-27');
  assert.equal(r.start.toISOString(), '2026-04-06T00:00:00.000Z');
  assert.equal(r.end.toISOString(), '2027-04-06T00:00:00.000Z');
});

test('income tax across the bands (2026/27, England, Wales and NI)', () => {
  assert.equal(tax.incomeTax(P(12570), Y).tax, 0);
  assert.equal(tax.incomeTax(P(20000), Y).tax, P(1486));
  assert.equal(tax.incomeTax(P(50270), Y).tax, P(7540));
  assert.equal(tax.incomeTax(P(60000), Y).tax, P(11432));
  // Personal allowance tapers: £110,000 keeps £7,570 of it.
  assert.equal(tax.personalAllowanceFor(P(110000), tax.TAX_YEARS[Y]), P(7570));
  assert.equal(tax.incomeTax(P(110000), Y).tax, P(33432));
  assert.equal(tax.personalAllowanceFor(P(125140), tax.TAX_YEARS[Y]), 0);
  assert.equal(tax.incomeTax(P(150000), Y).tax, P(53703));
});

test('Class 4 NI is 6% between the limits and 2% above', () => {
  assert.equal(tax.class4Nic(P(12570), Y), 0);
  assert.equal(tax.class4Nic(P(20000), Y), P(445.80));
  assert.equal(tax.class4Nic(P(60000), Y), P(2456.60));
});

test('trading allowance: tax free up to £1,000, then the bigger of allowance or expenses', () => {
  assert.equal(tax.tradingProfit({ grossPence: P(1000), taxYear: Y }).profit, 0);
  assert.equal(tax.tradingProfit({ grossPence: P(5000), expensesPence: P(250), taxYear: Y }).profit, P(4000));
  const big = tax.tradingProfit({ grossPence: P(5000), expensesPence: P(1500), taxYear: Y });
  assert.equal(big.profit, P(3500));
  assert.equal(big.usedTradingAllowance, false);
  // From 6 April 2027 the allowance is £3,000.
  assert.equal(tax.tradingProfit({ grossPence: P(2500), taxYear: '2027-28' }).profit, 0);
  assert.equal(tax.tradingProfit({ grossPence: P(4000), taxYear: '2027-28' }).profit, P(1000));
});

test('monthly estimates for £100, £2,000 and £10,000 a month', () => {
  const small = tax.estimateMonthlyTax({ monthlyGrossPence: P(100), taxYear: Y });
  assert.equal(small.totalPence, 0);
  const mid = tax.estimateMonthlyTax({ monthlyGrossPence: P(2000), taxYear: Y });
  assert.equal(mid.profitPence, P(23000));
  assert.equal(mid.incomeTaxPence, P(2086));
  assert.equal(mid.class4NicPence, P(625.80));
  assert.equal(mid.totalPence, P(2711.80));
  assert.equal(mid.monthlyTotalPence, 22599);
  const high = tax.estimateMonthlyTax({ monthlyGrossPence: P(10000), taxYear: Y });
  assert.equal(high.incomeTaxPence, P(38832));
  assert.equal(high.class4NicPence, P(3636.60));
  assert.equal(high.totalPence, P(42468.60));
});

test('other income uses the allowance first', () => {
  const e = tax.estimateAnnualTax({ grossPence: P(11000), otherIncomePence: P(30000), taxYear: Y });
  assert.equal(e.profitPence, P(10000));
  assert.equal(e.incomeTaxPence, P(2000)); // all at 20%
});

test('reserve per sale is the extra tax that sale adds, never more than the seller share', () => {
  // Still inside the personal allowance: nothing held.
  assert.equal(tax.reserveForSale({ ytdGrossPence: P(2000), saleGrossPence: P(100), taxYear: Y }), 0);
  // Well into basic rate: 20% tax + 6% NI on the profit.
  const hold = tax.reserveForSale({ ytdGrossPence: P(20000), saleGrossPence: P(100), saleFeePence: P(5), taxYear: Y });
  assert.equal(hold, P(26));
  const split = tax.splitSale({ grossPence: P(100), platformFeePence: P(5), ytdGrossPence: P(20000), taxYear: Y });
  assert.equal(split.grossAmount, split.platformFee + split.estimatedTaxHold + split.netWithdrawableAmount);
  assert.equal(split.estimatedTaxHold, P(26));
  assert.equal(tax.splitSale({ grossPence: P(100), platformFeePence: P(5), ytdGrossPence: P(20000), taxYear: Y, holdTax: false }).estimatedTaxHold, 0);
});

test('HMRC platform reporting flags', () => {
  assert.equal(tax.platformReportingStatus({ goodsSales: 29, goodsConsiderationPence: P(1699.99) }).reportable, false);
  assert.equal(tax.platformReportingStatus({ goodsSales: 30, goodsConsiderationPence: P(50) }).reportable, true);
  assert.equal(tax.platformReportingStatus({ goodsSales: 2, goodsConsiderationPence: P(1700) }).reportable, true);
  assert.equal(tax.platformReportingStatus({ serviceJobs: 1 }).reportable, true);
  assert.equal(tax.platformReportingStatus({ rides: 1 }).reportable, true);
});

test('VAT threshold warnings (£90,000 rolling)', () => {
  assert.equal(tax.vatThresholdStatus(P(71999)).level, 'ok');
  assert.equal(tax.vatThresholdStatus(P(72000)).level, 'approaching');
  assert.equal(tax.vatThresholdStatus(P(90000)).level, 'approaching');
  assert.equal(tax.vatThresholdStatus(P(90000.01)).level, 'exceeded');
});

test('bad input is refused', () => {
  assert.throws(() => tax.incomeTax(NaN, Y), TypeError);
  assert.throws(() => tax.incomeTax(100, '2019-20'), RangeError);
});

test('CSV cells are quoted and cannot start a spreadsheet formula', () => {
  assert.equal(archive.csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(archive.csvCell('a,b'), '"a,b"');
  assert.equal(archive.csvCell(-5), '-5');
  assert.equal(archive.toCsv(['a', 'b'], [{ a: 1, b: 'x' }]), 'a,b\r\n1,x\r\n');
});

test('archiveFiling uploads CSV and JSON with SHA-256 checksums and records the pointer', async () => {
  const sent = [];
  const s3 = { send: async cmd => { sent.push(cmd.input); return {}; } };
  class PutObjectCommand { constructor(input) { this.input = input; } }
  const saved = {};
  const db = { collection: name => ({ doc: () => ({ id: 'arch1', set: async data => { saved[name] = data; } }) }) };
  const filing = archive.buildFiling({
    kind: 'seller_annual_statement', period: Y, subjectId: 'seller1',
    columns: ['orderId', 'grossGbp'], rows: [{ orderId: 'o1', grossGbp: '10.00' }],
    summary: { sales: 1 }, generatedAt: new Date('2027-04-10T09:00:00Z'),
  });
  const out = await archive.archiveFiling({ db, s3, PutObjectCommand, bucket: 'tax-bucket', filing, createdBy: 'admin1', FieldValue: { serverTimestamp: () => 'ts' } });
  assert.equal(out.archiveId, 'arch1');
  assert.equal(sent.length, 2);
  for (const put of sent) {
    const digest = crypto.createHash('sha256').update(put.Body).digest();
    assert.equal(put.ChecksumSHA256, digest.toString('base64'));
    assert.equal(put.Metadata['sha256-hex'], digest.toString('hex'));
    assert.equal(put.IfNoneMatch, '*');
    assert.equal(put.ServerSideEncryption, 'AES256');
    assert.match(put.Key, /^filings\/seller_annual_statement\/2026-27\/seller1\/2027-04-10T09-00-00-000Z-[0-9a-f]{12}\.(csv|json)$/);
  }
  assert.equal(saved.taxArchives.files.csv.sha256, crypto.createHash('sha256').update(filing.csv).digest('hex'));
  assert.equal(saved.taxArchives.rowCount, 1);
  await assert.rejects(archive.archiveFiling({ db, s3, PutObjectCommand, bucket: '', filing }), /AWS_S3_TAX_BUCKET/);
});

test('seller statement only counts live, paid orders in the tax year', async () => {
  const orders = [
    { id: 'a', data: { sellerId: 's', livemode: true, status: 'paid', createdAt: new Date('2026-05-01'), grossAmount: 1000, platformFee: 50 } },
    { id: 'b', data: { sellerId: 's', livemode: false, status: 'paid', createdAt: new Date('2026-05-02'), grossAmount: 999, platformFee: 50 } },
    { id: 'c', data: { sellerId: 's', livemode: true, status: 'paid', createdAt: new Date('2026-04-05'), grossAmount: 777, platformFee: 50 } },
    { id: 'd', data: { sellerId: 's', livemode: true, status: 'refunded', createdAt: new Date('2026-06-01'), grossAmount: 500, platformFee: 25 } },
  ];
  const db = { collection: () => ({ where: () => ({ get: async () => ({ docs: orders.map(o => ({ id: o.id, data: () => o.data })) }) }) }) };
  const st = await archive.sellerAnnualStatement(db, 's', Y);
  assert.deepEqual(st.rows.map(r => r.orderId), ['a']);
  assert.equal(st.summary.grossPence, 1000);
  assert.equal(st.summary.platformFeesPence, 50);
});

test('sellerIdentity: says what HMRC still needs for a reportable seller', () => {
  const { sellerIdentity } = require('./taxArchive');
  const none = sellerIdentity({});
  assert.deepEqual(none.missing, ['legal name', 'address', 'NINO/UTR or company number', 'date of birth']);
  const person = sellerIdentity({ fullName: 'A Seller', dateOfBirth: '1990-01-31', location: { address: '1 High St, SW11 1AA' }, taxIdentifier: 'QQ123456C' });
  assert.deepEqual(person.missing, []);
  assert.equal(person.legalName, 'A Seller');
  const company = sellerIdentity({ legalName: 'Seller Ltd', postalAddress: '2 Low Rd', companyNumber: '01234567' });
  assert.deepEqual(company.missing, []);
  assert.equal(sellerIdentity({ fullName: 'B', dateOfBirth: '31/01/1990', location: { address: 'x' }, taxIdentifier: 't' }).missing.join(), 'date of birth');
});
