/**
 * Pure Integer IDR Financial Calculation Module.
 * Mirrors PostgreSQL RPC formulas for instant UI preview & automated unit tests.
 * All monetary inputs and outputs are strictly integers (IDR) — zero floating-point drift.
 */

import type { TxStatus } from '../types/database';

export function calculateBrilinkTx(params: {
  nominal: number;
  customerFee: number;
  externalFee: number;
  cashIn: number;
  cashOut: number;
  status: TxStatus;
}): { netFee: number; balanceDelta: number } {
  const customerFee = Math.trunc(params.customerFee);
  const externalFee = Math.trunc(params.externalFee);
  const cashIn = Math.trunc(params.cashIn);
  const cashOut = Math.trunc(params.cashOut);

  if (params.status === 'FAILED') {
    return { netFee: 0, balanceDelta: 0 };
  }
  if (params.status === 'REVERSAL') {
    return {
      netFee: -(customerFee - externalFee),
      balanceDelta: -(cashIn - cashOut - externalFee),
    };
  }
  return {
    netFee: customerFee - externalFee,
    balanceDelta: cashIn - cashOut - externalFee,
  };
}

/**
 * Moving Weighted Average Cost (integer IDR per base unit).
 * NEW_AVG = ROUND((existingStock * existingAvgCost + purchaseSubtotal) / (existingStock + addedQtyBase))
 */
export function calculateWeightedAverageCost(params: {
  existingStockBase: number;
  existingAvgCostBase: number;
  addedQtyBase: number;
  purchaseSubtotal: number;
}): { newStockBase: number; newAvgCostBase: number; unitCostBase: number } {
  const existingStock = Math.trunc(params.existingStockBase);
  const existingAvg = Math.trunc(params.existingAvgCostBase);
  const addedQty = Math.trunc(params.addedQtyBase);
  const subtotal = Math.trunc(params.purchaseSubtotal);

  if (addedQty <= 0) {
    throw new Error('Jumlah pembelian harus lebih dari 0');
  }

  const effectiveExisting = Math.max(0, existingStock);
  const newStockBase = existingStock + addedQty;
  const unitCostBase = Math.round(subtotal / addedQty);

  const totalQty = effectiveExisting + addedQty;
  const totalValue = effectiveExisting * existingAvg + subtotal;
  const newAvgCostBase = totalQty > 0 ? Math.round(totalValue / totalQty) : unitCostBase;

  return { newStockBase, newAvgCostBase, unitCostBase };
}

export function calculateBalanceTotal(params: {
  atmPuput: number;
  cash: number;
  amanahBklpk?: number;
  optionalAppTotal?: number;
  surplusShortage?: number;
}): { totalBalance: number; totalReportedBalance: number } {
  const appTotal = params.optionalAppTotal !== undefined
    ? Math.trunc(params.optionalAppTotal)
    : Math.trunc(params.amanahBklpk ?? 0);
  const totalBalance =
    Math.trunc(params.atmPuput) + Math.trunc(params.cash) + appTotal;
  const totalReportedBalance = totalBalance + Math.trunc(params.surplusShortage ?? 0);
  return { totalBalance, totalReportedBalance };
}

export function calculateShiftExpectedBalance(params: {
  openingTotalBalance: number;
  netBrilinkCashFlow: number;
  totalProductSales: number;
  totalExpenses: number;
  totalCashPurchases: number;
}): number {
  return (
    Math.trunc(params.openingTotalBalance) +
    Math.trunc(params.netBrilinkCashFlow) +
    Math.trunc(params.totalProductSales) -
    Math.trunc(params.totalExpenses) -
    Math.trunc(params.totalCashPurchases)
  );
}

export function calculateSaleLine(params: {
  quantity: number;
  unitMultiplier: number;
  sellingPricePerUnit: number;
  avgCostBase: number;
}): { quantityBase: number; subtotal: number; cogs: number; grossProfit: number } {
  const qty = Math.trunc(params.quantity);
  const mult = Math.trunc(params.unitMultiplier);
  const quantityBase = qty * mult;
  const subtotal = qty * Math.trunc(params.sellingPricePerUnit);
  const cogs = quantityBase * Math.trunc(params.avgCostBase);
  const grossProfit = subtotal - cogs;
  return { quantityBase, subtotal, cogs, grossProfit };
}

export function calculateBranchProfit(params: {
  brilinkNetFee: number;
  operatingFeeSources: number;
  accessoriesGrossProfit: number;
  beverageGrossProfit: number;
  otherGrossProfit?: number;
  operationalExpenses: number;
}): { totalGrossOperatingIncome: number; estimatedNetOperatingProfit: number } {
  const totalGrossOperatingIncome =
    Math.trunc(params.brilinkNetFee) +
    Math.trunc(params.operatingFeeSources) +
    Math.trunc(params.accessoriesGrossProfit) +
    Math.trunc(params.beverageGrossProfit) +
    Math.trunc(params.otherGrossProfit ?? 0);

  const estimatedNetOperatingProfit =
    totalGrossOperatingIncome - Math.trunc(params.operationalExpenses);

  return { totalGrossOperatingIncome, estimatedNetOperatingProfit };
}
