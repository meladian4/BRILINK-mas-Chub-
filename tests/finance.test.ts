import { describe, it, expect } from 'vitest';
import {
  calculateBrilinkTx,
  calculateWeightedAverageCost,
  calculateBalanceTotal,
  calculateShiftExpectedBalance,
  calculateSaleLine,
  calculateBranchProfit,
} from '../src/lib/finance';
import { parseIDR, getMonthDateRange } from '../src/lib/format';

describe('BRILink Transaction Financial Calculations (Integer IDR)', () => {
  it('calculates cash withdrawal fee and balance delta accurately', () => {
    const res = calculateBrilinkTx({
      nominal: 1_000_000,
      customerFee: 5_000,
      externalFee: 0,
      cashIn: 1_005_000,
      cashOut: 1_000_000,
      status: 'SUCCESS',
    });
    expect(res.netFee).toBe(5_000);
    expect(res.balanceDelta).toBe(5_000);
  });

  it('deducts external bank cost from net fee and balance delta', () => {
    const res = calculateBrilinkTx({
      nominal: 1_000_000,
      customerFee: 10_000,
      externalFee: 3_000,
      cashIn: 1_010_000,
      cashOut: 1_000_000,
      status: 'SUCCESS',
    });
    expect(res.netFee).toBe(7_000);
    expect(res.balanceDelta).toBe(7_000);
  });

  it('excludes FAILED transactions from income and balance movement', () => {
    const res = calculateBrilinkTx({
      nominal: 500_000,
      customerFee: 5_000,
      externalFee: 1_000,
      cashIn: 505_000,
      cashOut: 500_000,
      status: 'FAILED',
    });
    expect(res.netFee).toBe(0);
    expect(res.balanceDelta).toBe(0);
  });

  it('negates original financial impact on REVERSAL', () => {
    const orig = calculateBrilinkTx({
      nominal: 1_000_000,
      customerFee: 10_000,
      externalFee: 3_000,
      cashIn: 1_010_000,
      cashOut: 1_000_000,
      status: 'SUCCESS',
    });
    const rev = calculateBrilinkTx({
      nominal: 1_000_000,
      customerFee: 10_000,
      externalFee: 3_000,
      cashIn: 1_010_000,
      cashOut: 1_000_000,
      status: 'REVERSAL',
    });
    expect(orig.netFee + rev.netFee).toBe(0);
    expect(orig.balanceDelta + rev.balanceDelta).toBe(0);
  });
});

describe('Moving Weighted Average Cost (Inventory)', () => {
  it('computes equal-quantity average cost (Rp48,000 + Rp50,000 -> Rp49,000)', () => {
    const first = calculateWeightedAverageCost({
      existingStockBase: 0,
      existingAvgCostBase: 0,
      addedQtyBase: 1,
      purchaseSubtotal: 48_000,
    });
    expect(first.newAvgCostBase).toBe(48_000);

    const second = calculateWeightedAverageCost({
      existingStockBase: first.newStockBase,
      existingAvgCostBase: first.newAvgCostBase,
      addedQtyBase: 1,
      purchaseSubtotal: 50_000,
    });
    expect(second.newStockBase).toBe(2);
    expect(second.newAvgCostBase).toBe(49_000);
  });

  it('computes unequal-quantity weighted average cost in base units', () => {
    // 24 bottles @ Rp2,000 = Rp48,000; plus 12 bottles @ Rp2,600 = Rp31,200 => Rp79,200 / 36 = Rp2,200
    const res = calculateWeightedAverageCost({
      existingStockBase: 24,
      existingAvgCostBase: 2_000,
      addedQtyBase: 12,
      purchaseSubtotal: 31_200,
    });
    expect(res.newStockBase).toBe(36);
    expect(res.newAvgCostBase).toBe(2_200);
  });
});

describe('Shift Balance & Reconciliation', () => {
  it('calculates total balance and total reported balance with surplus/shortage', () => {
    const res = calculateBalanceTotal({
      atmPuput: 25_000_000,
      cash: 15_000_000,
      amanahBklpk: 10_000_000,
      surplusShortage: -25_000,
    });
    expect(res.totalBalance).toBe(50_000_000);
    expect(res.totalReportedBalance).toBe(49_975_000);
  });

  it('calculates total balance using optional app total when specified', () => {
    const res = calculateBalanceTotal({
      atmPuput: 20_000_000,
      cash: 10_000_000,
      optionalAppTotal: 5_000_000, // E.g. Amanah Rp3jt + Flip Rp2jt
      surplusShortage: 0,
    });
    expect(res.totalBalance).toBe(35_000_000);
    expect(res.totalReportedBalance).toBe(35_000_000);
  });

  it('reconciles expected closing balance from shift cash flows', () => {
    const expected = calculateShiftExpectedBalance({
      openingTotalBalance: 50_000_000,
      netBrilinkCashFlow: 450_000,
      totalProductSales: 120_000,
      totalExpenses: 70_000,
      totalCashPurchases: 200_000,
    });
    expect(expected).toBe(50_300_000);
  });
});

describe('Retail Sales & Consolidated Branch Profit', () => {
  it('computes COGS and gross profit using weighted average cost', () => {
    const line = calculateSaleLine({
      quantity: 3,
      unitMultiplier: 1,
      sellingPricePerUnit: 5_000,
      avgCostBase: 2_200,
    });
    expect(line.quantityBase).toBe(3);
    expect(line.subtotal).toBe(15_000);
    expect(line.cogs).toBe(6_600);
    expect(line.grossProfit).toBe(8_400);
  });

  it('calculates branch net operating profit without double-counting inventory purchases', () => {
    const res = calculateBranchProfit({
      brilinkNetFee: 600_000,
      operatingFeeSources: 150_000,
      accessoriesGrossProfit: 180_000,
      beverageGrossProfit: 90_000,
      operationalExpenses: 120_000,
    });
    expect(res.totalGrossOperatingIncome).toBe(1_020_000);
    expect(res.estimatedNetOperatingProfit).toBe(900_000);
  });
});

describe('Formatting & Date Utilities', () => {
  it('parses formatted IDR strings strictly to integer', () => {
    expect(parseIDR('1.250.000')).toBe(1_250_000);
    expect(parseIDR('Rp 50.000')).toBe(50_000);
    expect(parseIDR('-15.000')).toBe(-15_000);
  });

  it('computes exact calendar month ranges for non-destructive monthly accumulation', () => {
    expect(getMonthDateRange('2026-02')).toEqual({
      startDate: '2026-02-01',
      endDate: '2026-02-28',
    });
    expect(getMonthDateRange('2026-11')).toEqual({
      startDate: '2026-11-01',
      endDate: '2026-11-30',
    });
  });
});
