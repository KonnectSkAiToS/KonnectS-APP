// UK tax estimates for KonnectS sellers: Income Tax (England, Wales and Northern Ireland bands),
// Class 4 National Insurance, the trading allowance, HMRC digital platform reporting and the VAT
// registration threshold. Pure functions, no Firestore, so they are easy to test.
//
// Every amount is in whole pence (integers) to avoid floating point errors.
// These are ESTIMATES to help sellers put money aside. They assume KonnectS is the seller's only
// trading income unless otherIncomePence is passed, and they do not cover Scottish rates,
// student loans, pensions, Gift Aid, marriage allowance or other reliefs.
//
// Sources (checked 18 Dec 2026):
// - Rates and thresholds for 2026/27: https://www.litrg.org.uk/resources/tax-and-national-insurance-contribution-rates
// - Trading allowance rises to £3,000 from 6 April 2027:
//   https://www.gov.uk/government/publications/income-tax-increasing-the-trading-allowance/increasing-the-trading-allowance
// - Platform reporting (goods-only sellers excluded below 30 sales and €2,000, about £1,700, a calendar year):
//   https://www.gov.uk/guidance/selling-goods-or-services-on-a-digital-platform

'use strict';

const POUND = 100;

// One entry per tax year (6 April to 5 April). Add a new year here when HMRC confirms its figures.
// Income Tax thresholds are frozen until April 2031, so 2027/28 repeats 2026/27 except for the
// higher trading allowance.
const TAX_YEARS = Object.freeze({
  '2026-27': Object.freeze({
    personalAllowance: 12570 * POUND,
    personalAllowanceTaperFrom: 100000 * POUND, // £1 of allowance lost for every £2 above this
    basicRateBand: 37700 * POUND,               // taxable income at 20% (so higher rate starts at £50,271 of income)
    additionalRateThreshold: 125140 * POUND,    // taxable income above this at 45%
    basicRate: 0.20,
    higherRate: 0.40,
    additionalRate: 0.45,
    tradingAllowance: 1000 * POUND,
    class4LowerProfitsLimit: 12570 * POUND,
    class4UpperProfitsLimit: 50270 * POUND,
    class4MainRate: 0.06,
    class4AdditionalRate: 0.02,
  }),
  '2027-28': Object.freeze({
    personalAllowance: 12570 * POUND,
    personalAllowanceTaperFrom: 100000 * POUND,
    basicRateBand: 37700 * POUND,
    additionalRateThreshold: 125140 * POUND,
    basicRate: 0.20,
    higherRate: 0.40,
    additionalRate: 0.45,
    tradingAllowance: 3000 * POUND,
    class4LowerProfitsLimit: 12570 * POUND,
    class4UpperProfitsLimit: 50270 * POUND,
    class4MainRate: 0.06,
    class4AdditionalRate: 0.02,
  }),
});

// HMRC "reporting rules for digital platforms" (calendar year). A seller of goods only is excluded
// when they make fewer than 30 sales AND receive less than €2,000; KonnectS converts that to £1,700.
const PLATFORM_REPORTING = Object.freeze({
  goodsSalesLimit: 30,
  goodsConsiderationLimit: 1700 * POUND,
});

// VAT registration: taxable turnover over the last 12 months above £90,000.
const VAT = Object.freeze({
  registrationThreshold: 90000 * POUND,
  warnAtFraction: 0.8, // start warning at £72,000
});

const pence = n => {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new TypeError('Amount must be a number of pence');
  return Math.max(0, Math.round(n));
};
const floorPence = n => Math.floor(n + 1e-9);

/** The tax year ('2026-27') that a date falls in. UK tax years start on 6 April. */
function taxYearFor(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) throw new TypeError('Invalid date');
  const y = d.getUTCFullYear();
  const startsThisYear = d.getUTCMonth() > 3 || (d.getUTCMonth() === 3 && d.getUTCDate() >= 6);
  const first = startsThisYear ? y : y - 1;
  return `${first}-${String((first + 1) % 100).padStart(2, '0')}`;
}

/** Start (inclusive) and end (exclusive) of a tax year, as UTC dates. */
function taxYearRange(taxYear) {
  const m = /^(\d{4})-(\d{2})$/.exec(taxYear || '');
  if (!m) throw new RangeError(`Bad tax year "${taxYear}", expected e.g. 2026-27`);
  const first = Number(m[1]);
  return { start: new Date(Date.UTC(first, 3, 6)), end: new Date(Date.UTC(first + 1, 3, 6)) };
}

function bandsFor(taxYear) {
  const cfg = TAX_YEARS[taxYear];
  if (!cfg) throw new RangeError(`No tax figures for ${taxYear}. Add them to TAX_YEARS in taxCalculator.js.`);
  return cfg;
}

/** Personal allowance after the taper: £1 less for every £2 of income over £100,000. */
function personalAllowanceFor(totalIncomePence, cfg) {
  const over = Math.max(0, totalIncomePence - cfg.personalAllowanceTaperFrom);
  return Math.max(0, cfg.personalAllowance - Math.floor(over / 2));
}

/** Income Tax on total income (all sources) for one tax year. */
function incomeTax(totalIncomePence, taxYear) {
  const cfg = bandsFor(taxYear);
  const income = pence(totalIncomePence);
  const allowance = personalAllowanceFor(income, cfg);
  const taxable = Math.max(0, income - allowance);
  const basic = Math.min(taxable, cfg.basicRateBand);
  const higher = Math.max(0, Math.min(taxable, cfg.additionalRateThreshold) - cfg.basicRateBand);
  const additional = Math.max(0, taxable - cfg.additionalRateThreshold);
  const tax = basic * cfg.basicRate + higher * cfg.higherRate + additional * cfg.additionalRate;
  return { personalAllowance: allowance, taxableIncome: taxable, basic, higher, additional, tax: floorPence(tax) };
}

/** Class 4 National Insurance on self-employed profits. */
function class4Nic(profitPence, taxYear) {
  const cfg = bandsFor(taxYear);
  const p = pence(profitPence);
  const main = Math.max(0, Math.min(p, cfg.class4UpperProfitsLimit) - cfg.class4LowerProfitsLimit);
  const upper = Math.max(0, p - cfg.class4UpperProfitsLimit);
  return floorPence(main * cfg.class4MainRate + upper * cfg.class4AdditionalRate);
}

/**
 * Taxable trading profit. Turnover up to the trading allowance is tax free. Above it, HMRC lets the
 * seller deduct whichever is bigger: their real expenses (KonnectS fees count) or the allowance.
 */
function tradingProfit({ grossPence, expensesPence = 0, taxYear }) {
  const cfg = bandsFor(taxYear);
  const gross = pence(grossPence);
  const expenses = pence(expensesPence);
  if (gross <= cfg.tradingAllowance) return { profit: 0, deduction: gross, usedTradingAllowance: true };
  const usedTradingAllowance = cfg.tradingAllowance > expenses;
  const deduction = usedTradingAllowance ? cfg.tradingAllowance : expenses;
  return { profit: Math.max(0, gross - deduction), deduction, usedTradingAllowance };
}

/**
 * Annual estimate for one seller. otherIncomePence is income from elsewhere (a job, a pension):
 * it uses up the allowance and bands first, and only the extra tax caused by KonnectS profit is
 * counted here.
 */
function estimateAnnualTax({ grossPence, expensesPence = 0, otherIncomePence = 0, taxYear, includeClass4 = true }) {
  const { profit, deduction, usedTradingAllowance } = tradingProfit({ grossPence, expensesPence, taxYear });
  const other = pence(otherIncomePence);
  const withTrading = incomeTax(other + profit, taxYear);
  const withoutTrading = incomeTax(other, taxYear);
  const incomeTaxDue = withTrading.tax - withoutTrading.tax;
  const nic = includeClass4 ? class4Nic(profit, taxYear) : 0;
  const total = incomeTaxDue + nic;
  const gross = pence(grossPence);
  return {
    taxYear,
    grossPence: gross,
    deductionPence: deduction,
    usedTradingAllowance,
    profitPence: profit,
    incomeTaxPence: incomeTaxDue,
    class4NicPence: nic,
    totalPence: total,
    effectiveRateOnGross: gross ? total / gross : 0,
  };
}

/**
 * Monthly view of an estimate, assuming the same income every month of the year
 * (e.g. £100, £2,000 or £10,000 a month).
 */
function estimateMonthlyTax({ monthlyGrossPence, monthlyExpensesPence = 0, otherIncomePence = 0, taxYear, includeClass4 = true }) {
  const annual = estimateAnnualTax({
    grossPence: pence(monthlyGrossPence) * 12,
    expensesPence: pence(monthlyExpensesPence) * 12,
    otherIncomePence,
    taxYear,
    includeClass4,
  });
  return { ...annual, monthlyGrossPence: pence(monthlyGrossPence), monthlyTotalPence: Math.ceil(annual.totalPence / 12) };
}

/**
 * How much of one sale to hold back for HMRC: the extra tax the sale adds on top of the seller's
 * earnings so far this tax year. Never more than the seller's share of the sale.
 */
function reserveForSale({ ytdGrossPence = 0, ytdFeesPence = 0, saleGrossPence, saleFeePence = 0, otherIncomePence = 0, taxYear, includeClass4 = true }) {
  const before = estimateAnnualTax({ grossPence: ytdGrossPence, expensesPence: ytdFeesPence, otherIncomePence, taxYear, includeClass4 });
  const after = estimateAnnualTax({
    grossPence: pence(ytdGrossPence) + pence(saleGrossPence),
    expensesPence: pence(ytdFeesPence) + pence(saleFeePence),
    otherIncomePence,
    taxYear,
    includeClass4,
  });
  const sellerShare = Math.max(0, pence(saleGrossPence) - pence(saleFeePence));
  return Math.min(sellerShare, Math.max(0, after.totalPence - before.totalPence));
}

/**
 * Splits one completed sale: what the buyer paid, KonnectS's fee, the tax hold, and what the seller
 * can withdraw. grossAmount = platformFee + estimatedTaxHold + netWithdrawableAmount.
 */
function splitSale({ grossPence, platformFeePence, ytdGrossPence = 0, ytdFeesPence = 0, taxYear, holdTax = true }) {
  const gross = pence(grossPence);
  const fee = Math.min(gross, pence(platformFeePence));
  const hold = holdTax ? reserveForSale({ ytdGrossPence, ytdFeesPence, saleGrossPence: gross, saleFeePence: fee, taxYear }) : 0;
  return { grossAmount: gross, platformFee: fee, estimatedTaxHold: hold, netWithdrawableAmount: gross - fee - hold };
}

/**
 * Whether KonnectS must report this seller to HMRC for a calendar year. Sellers of goods only are
 * excluded below 30 sales and £1,700; anyone paid for services, rides or rentals is reported.
 */
function platformReportingStatus({ goodsSales = 0, goodsConsiderationPence = 0, serviceJobs = 0, rides = 0, rentals = 0 }, limits = PLATFORM_REPORTING) {
  const reasons = [];
  if (goodsSales >= limits.goodsSalesLimit) reasons.push(`goods: ${goodsSales} sales (limit ${limits.goodsSalesLimit})`);
  if (pence(goodsConsiderationPence) >= limits.goodsConsiderationLimit) reasons.push(`goods: £${(goodsConsiderationPence / POUND).toFixed(2)} received (limit £${limits.goodsConsiderationLimit / POUND})`);
  if (serviceJobs > 0) reasons.push(`services: ${serviceJobs} jobs`);
  if (rides > 0) reasons.push(`rides: ${rides} trips`);
  if (rentals > 0) reasons.push(`rentals: ${rentals}`);
  return { reportable: reasons.length > 0, reasons };
}

/** VAT warning from the last 12 months' taxable turnover: 'ok', 'approaching' or 'exceeded'. */
function vatThresholdStatus(rolling12MonthTurnoverPence, cfg = VAT) {
  const t = pence(rolling12MonthTurnoverPence);
  const level = t > cfg.registrationThreshold ? 'exceeded' : t >= cfg.registrationThreshold * cfg.warnAtFraction ? 'approaching' : 'ok';
  return { level, turnoverPence: t, thresholdPence: cfg.registrationThreshold, remainingPence: Math.max(0, cfg.registrationThreshold - t) };
}

module.exports = {
  TAX_YEARS, PLATFORM_REPORTING, VAT,
  taxYearFor, taxYearRange, personalAllowanceFor, incomeTax, class4Nic, tradingProfit,
  estimateAnnualTax, estimateMonthlyTax, reserveForSale, splitSale, platformReportingStatus, vatThresholdStatus,
};
