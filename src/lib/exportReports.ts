import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface ExportTablePayload {
  title: string;
  subtitle: string;
  summaryText?: string;
  orientation?: 'portrait' | 'landscape';
  compact?: boolean;
  filename: string;
  headers: string[];
  rows: (string | number)[][];
}

export function exportToExcel(payload: ExportTablePayload) {
  const wsData = [
    [payload.title],
    [payload.subtitle],
    ...(payload.summaryText ? [[payload.summaryText]] : []),
    [],
    payload.headers,
    ...payload.rows,
  ];
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Laporan');
  XLSX.writeFile(wb, `${payload.filename}.xlsx`);
}

export function exportToPDF(payload: ExportTablePayload) {
  const orientation =
    payload.orientation ?? (payload.headers.length > 6 ? 'landscape' : 'portrait');
  const marginX = payload.compact ? 22 : 40;
  const doc = new jsPDF({
    orientation,
    unit: 'pt',
    format: 'a4',
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(payload.compact ? 12 : 14);
  doc.setTextColor(15, 41, 66);
  doc.text(payload.title, marginX, payload.compact ? 32 : 42);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(payload.compact ? 8.5 : 9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(payload.subtitle, marginX, payload.compact ? 46 : 58);

  let startY = payload.compact ? 56 : 72;
  if (payload.summaryText) {
    const pageW = doc.internal.pageSize.getWidth();
    doc.setFillColor(239, 246, 255);
    doc.setDrawColor(191, 219, 254);
    doc.setLineWidth(0.7);
    doc.roundedRect(marginX, startY, pageW - marginX * 2, 22, 5, 5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(16, 42, 86);
    doc.text(payload.summaryText, marginX + 10, startY + 14);
    startY += 30;
  }

  autoTable(doc, {
    startY,
    head: [payload.headers],
    body: payload.rows.map((r) => r.map((cell) => String(cell))),
    styles: {
      fontSize: payload.compact ? 7.2 : 8,
      cellPadding: payload.compact ? 2.8 : 4,
      overflow: 'linebreak',
    },
    headStyles: { fillColor: [15, 41, 66], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    margin: { left: marginX, right: marginX },
  });

  doc.save(`${payload.filename}.pdf`);
}

export type PDFColorTone = 'navy' | 'blue' | 'emerald' | 'red' | 'slate';

export interface PDFKeyValueRow {
  label: string;
  value: string;
  tone?: PDFColorTone;
  bold?: boolean;
  dividerBefore?: boolean;
}

export interface CloseShiftPDFPayload {
  branchName: string;
  shiftLabel: string;
  employeeName: string;
  openedAt: string;
  printedAt: string;
  yearMonth: string;
  reconciliationRows: PDFKeyValueRow[];
  storeSummaryRows: PDFKeyValueRow[];
  closingBalanceRows: PDFKeyValueRow[];
  expenseTotalLabel: string;
  expenseRows: [string, string, string][];
  operationalChecks: [string, string, string][];
  todayDateLabel?: string;
  todayFeeAccounts?: [string, string, string][];
  todaySummaryRows?: PDFKeyValueRow[];
  monthlyFeeAccounts: [string, string, string][];
  monthlyFeeSummaryRows: PDFKeyValueRow[];
  filename: string;
}

export function exportCloseShiftPDF(payload: CloseShiftPDFPayload) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 32;
  const contentW = pageW - marginX * 2;
  let y = 30;

  const toneRGB = (tone?: PDFColorTone): [number, number, number] => {
    switch (tone) {
      case 'blue':
        return [37, 99, 235];
      case 'emerald':
        return [22, 163, 74];
      case 'red':
        return [220, 38, 38];
      case 'slate':
        return [71, 85, 105];
      case 'navy':
      default:
        return [16, 42, 86];
    }
  };

  const ensureSpace = (neededH: number) => {
    if (y + neededH > pageH - 30) {
      doc.addPage();
      y = 30;
    }
  };

  const drawPill = (
    text: string,
    xRight: number,
    yBaseline: number,
    bg: [number, number, number],
    fg: [number, number, number],
    border?: [number, number, number]
  ) => {
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    const tw = doc.getTextWidth(text);
    const pw = tw + 14;
    const ph = 14;
    const px = xRight - pw;
    const py = yBaseline - 10;
    doc.setFillColor(...bg);
    if (border) {
      doc.setDrawColor(...border);
      doc.setLineWidth(0.7);
      doc.roundedRect(px, py, pw, ph, 4, 4, 'FD');
    } else {
      doc.roundedRect(px, py, pw, ph, 4, 4, 'F');
    }
    doc.setTextColor(...fg);
    doc.text(text, px + 7, yBaseline);
  };

  const drawKeyValueCard = (
    title: string,
    rows: PDFKeyValueRow[],
    opts?: {
      bg?: [number, number, number];
      border?: [number, number, number];
      titleColor?: [number, number, number];
      pill?: { text: string; bg: [number, number, number]; fg: [number, number, number] };
    }
  ) => {
    if (rows.length === 0) return;
    const rowH = 17;
    const headerH = 22;
    const dividerCount = rows.filter((r) => r.dividerBefore).length;
    const cardH = 14 + headerH + rows.length * rowH + dividerCount * 6 + 6;
    ensureSpace(cardH + 10);

    const bg = opts?.bg ?? [248, 250, 252];
    const border = opts?.border ?? [226, 232, 240];
    const titleColor = opts?.titleColor ?? [16, 42, 86];

    doc.setFillColor(...bg);
    doc.setDrawColor(...border);
    doc.setLineWidth(0.8);
    doc.roundedRect(marginX, y, contentW, cardH, 8, 8, 'FD');

    let cy = y + 20;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...titleColor);
    doc.text(title.toUpperCase(), marginX + 14, cy);

    if (opts?.pill) {
      drawPill(opts.pill.text, marginX + contentW - 14, cy, opts.pill.bg, opts.pill.fg);
    }

    cy += 14;
    for (const r of rows) {
      if (r.dividerBefore) {
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.6);
        doc.line(marginX + 14, cy - 8, marginX + contentW - 14, cy - 8);
        cy += 6;
      }
      doc.setFont('helvetica', r.bold ? 'bold' : 'normal');
      doc.setFontSize(r.bold ? 9.5 : 8.8);
      doc.setTextColor(r.bold ? 16 : 71, r.bold ? 42 : 85, r.bold ? 86 : 105);
      doc.text(r.label, marginX + 14, cy);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(r.bold ? 10 : 8.8);
      doc.setTextColor(...toneRGB(r.tone));
      doc.text(r.value, marginX + contentW - 14, cy, { align: 'right' });
      cy += rowH;
    }

    y += cardH + 10;
  };

  // Top Header Card
  const headerH = 54;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.8);
  doc.roundedRect(marginX, y, contentW, headerH, 8, 8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(16, 42, 86);
  doc.text(`${payload.shiftLabel} Sedang Aktif — ${payload.branchName}`, marginX + 14, y + 21);

  drawPill('SHIFT AKTIF', marginX + contentW - 14, y + 20, [239, 246, 255], [37, 99, 235], [191, 219, 254]);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Dibuka: ${payload.openedAt} oleh ${payload.employeeName}   •   Dicetak: ${payload.printedAt}`,
    marginX + 14,
    y + 39
  );
  y += headerH + 10;

  // 1. Rekonsiliasi Saldo BRILink
  drawKeyValueCard('Rekonsiliasi Saldo BRILink', payload.reconciliationRows);

  // 2. Ringkasan Toko (Minuman & Aksesoris)
  drawKeyValueCard('Ringkasan Toko (Minuman & Aksesoris)', payload.storeSummaryRows, {
    bg: [240, 253, 244],
    border: [187, 247, 208],
    titleColor: [6, 78, 59],
    pill: { text: 'Terpisah dari BRILink', bg: [209, 250, 229], fg: [6, 95, 70] },
  });

  // 3. 1. Modal Akhir
  drawKeyValueCard('1. Modal Akhir', payload.closingBalanceRows, {
    bg: [255, 255, 255],
    border: [226, 232, 240],
  });

  // 4. 3. Akumulasi Total Pengeluaran
  ensureSpace(70);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(16, 42, 86);
  doc.text(`3. Akumulasi Total Pengeluaran (${payload.yearMonth})`, marginX, y + 10);
  drawPill(`Total: ${payload.expenseTotalLabel}`, marginX + contentW, y + 10, [254, 242, 242], [220, 38, 38], [254, 202, 202]);
  y += 16;

  autoTable(doc, {
    startY: y,
    head: [['Keterangan', 'Akun / Kategori', 'Nominal']],
    body: payload.expenseRows.length > 0 ? payload.expenseRows : [['Belum ada data pengeluaran bulan ini', '-', 'Rp0']],
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.5 },
    headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 86], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [255, 255, 255] },
    columnStyles: { 2: { halign: 'right', fontStyle: 'bold', textColor: [220, 38, 38] } },
    margin: { left: marginX, right: marginX },
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 12;

  // 5. 4. Pemeriksaan Operasional
  ensureSpace(80);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(16, 42, 86);
  doc.text('4. Pemeriksaan Operasional', marginX, y + 10);
  y += 16;

  autoTable(doc, {
    startY: y,
    head: [['Item Pemeriksaan', 'Status', 'Catatan']],
    body: payload.operationalChecks,
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.5 },
    headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 86], fontStyle: 'bold' },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 1) {
        const val = String(data.cell.raw || '');
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = val === 'Normal' ? [22, 163, 74] : [220, 38, 38];
      }
    },
    margin: { left: marginX, right: marginX },
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 12;

  // 5b. FEE HARI INI PER ADMIN, FEE BRI HARI INI & SURPLUS / MINUS CABANG
  if (payload.todayFeeAccounts || payload.todaySummaryRows) {
    ensureSpace(90);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(16, 42, 86);
    doc.text(
      `FEE HARI INI PER ADMIN & SURPLUS / MINUS${payload.todayDateLabel ? ` (${payload.todayDateLabel})` : ''}`,
      marginX,
      y + 10
    );
    y += 16;

    const todayRows =
      payload.todayFeeAccounts && payload.todayFeeAccounts.length > 0
        ? payload.todayFeeAccounts
        : [['Belum ada transaksi BRILink hari ini', '-', 'Rp0']];

    autoTable(doc, {
      startY: y,
      head: [['Akun Admin', 'Transaksi Hari Ini', 'Fee BRILink Hari Ini']],
      body: todayRows,
      styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.5 },
      headStyles: { fillColor: [243, 246, 250], textColor: [16, 42, 86], fontStyle: 'bold' },
      columnStyles: { 2: { halign: 'right', fontStyle: 'bold', textColor: [22, 163, 74] } },
      margin: { left: marginX, right: marginX },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 8;

    if (payload.todaySummaryRows && payload.todaySummaryRows.length > 0) {
      drawKeyValueCard('Ringkasan Hari Ini (Fee BRI & Surplus / Minus)', payload.todaySummaryRows, {
        bg: [248, 250, 252],
        border: [203, 213, 225],
      });
    }
  }

  // 6. 5. AKUMULASI FEE BULANAN OUTLET
  if (payload.monthlyFeeAccounts.length > 0 || payload.monthlyFeeSummaryRows.length > 0) {
    ensureSpace(90);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(16, 42, 86);
    doc.text(`5. AKUMULASI FEE BULANAN OUTLET (${payload.yearMonth})`, marginX, y + 10);
    y += 16;

    autoTable(doc, {
      startY: y,
      head: [['Akun Admin', 'Transaksi', 'Laba BRILink']],
      body: payload.monthlyFeeAccounts,
      styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.5 },
      headStyles: { fillColor: [243, 246, 250], textColor: [16, 42, 86], fontStyle: 'bold' },
      columnStyles: { 2: { halign: 'right', fontStyle: 'bold', textColor: [22, 163, 74] } },
      margin: { left: marginX, right: marginX },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 8;

    drawKeyValueCard('Ringkasan Fee Outlet', payload.monthlyFeeSummaryRows, {
      bg: [248, 250, 252],
      border: [203, 213, 225],
    });
  }

  doc.save(`${payload.filename}.pdf`);
}

export interface ProductSalesShiftPDFPayload {
  branchName: string;
  shiftLabel: string;
  employeeName: string;
  openedAt: string;
  printedAt: string;
  totalSales: string;
  totalGrossProfit: string;
  totalCashPurchases: string;
  saleRows: [string, string, string, string, string][];
  filename: string;
}

export function exportProductSalesShiftPDF(payload: ProductSalesShiftPDFPayload) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 32;
  const contentW = pageW - marginX * 2;
  let y = 30;

  // Header Card
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.8);
  doc.roundedRect(marginX, y, contentW, 54, 8, 8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(16, 42, 86);
  doc.text(`LAPORAN PENJUALAN PRODUK (${payload.shiftLabel}) — ${payload.branchName}`, marginX + 14, y + 21);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Dibuka: ${payload.openedAt} oleh ${payload.employeeName}   •   Dicetak: ${payload.printedAt}`,
    marginX + 14,
    y + 39
  );
  y += 66;

  // Ringkasan Toko Card
  doc.setFillColor(240, 253, 244);
  doc.setDrawColor(187, 247, 208);
  doc.setLineWidth(0.8);
  doc.roundedRect(marginX, y, contentW, 84, 8, 8, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(6, 78, 59);
  doc.text('RINGKASAN TOKO (MINUMAN & AKSESORIS)', marginX + 14, y + 20);

  const summaryRows: [string, string, [number, number, number]][] = [
    ['Penjualan Produk (Minuman/Aksesoris)', payload.totalSales, [22, 163, 74]],
    ['Laba Kotor Toko (Shift Ini)', payload.totalGrossProfit, [22, 163, 74]],
    ['Pembelian Stok Toko (Tunai)', payload.totalCashPurchases, [71, 85, 105]],
  ];
  let sy = y + 36;
  for (const [lbl, val, rgb] of summaryRows) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(71, 85, 105);
    doc.text(lbl, marginX + 14, sy);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...rgb);
    doc.text(val, marginX + contentW - 14, sy, { align: 'right' });
    sy += 17;
  }
  y += 96;

  // Detail Penjualan Shift Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(16, 42, 86);
  doc.text('Rincian Transaksi Penjualan Produk Shift Ini', marginX, y + 10);
  y += 16;

  autoTable(doc, {
    startY: y,
    head: [['Waktu', 'Kasir', 'Item Produk', 'Omzet', 'Laba Kotor']],
    body:
      payload.saleRows.length > 0
        ? payload.saleRows
        : [['-', '-', 'Belum ada penjualan produk pada shift ini', 'Rp0', 'Rp0']],
    styles: { fontSize: 8.2, cellPadding: 4.5, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.5 },
    headStyles: { fillColor: [240, 253, 244], textColor: [6, 78, 59], fontStyle: 'bold' },
    columnStyles: {
      3: { halign: 'right', fontStyle: 'bold' },
      4: { halign: 'right', fontStyle: 'bold', textColor: [22, 163, 74] },
    },
    margin: { left: marginX, right: marginX },
  });

  doc.save(`${payload.filename}.pdf`);
}

export interface FinalMonthlyReportPDFPayload {
  branchName: string;
  monthLabel: string;
  daysInMonth: number;
  printedAt: string;
  profitRows: PDFKeyValueRow[];
  totalBranchProfitText: string;
  expenseTotalText: string;
  expenseRows: [string, string, string][];
  openAdjustmentRows?: [string, string, string][];
  openAdjustmentNetText?: string;
  depositFormulaText: string;
  depositTotalText: string;
  bonusRows: PDFKeyValueRow[];
  dailyProfitRows: PDFKeyValueRow[];
  filename: string;
}

export function exportFinalMonthlyReportPDF(payload: FinalMonthlyReportPDFPayload) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 32;
  const contentW = pageW - marginX * 2;
  let y = 30;

  const toneRGB = (tone?: PDFColorTone): [number, number, number] => {
    switch (tone) {
      case 'blue':
        return [37, 99, 235];
      case 'emerald':
        return [22, 163, 74];
      case 'red':
        return [220, 38, 38];
      case 'slate':
        return [71, 85, 105];
      case 'navy':
      default:
        return [16, 42, 86];
    }
  };

  const ensureSpace = (neededH: number) => {
    if (y + neededH > pageH - 30) {
      doc.addPage();
      y = 30;
    }
  };

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(37, 99, 235);
  doc.text('BIGBOOK APPS • FORMAT LAPORAN AKHIR', marginX, y + 10);

  doc.setFontSize(14);
  doc.setTextColor(16, 42, 86);
  doc.text(`OUTLET ${payload.branchName.toUpperCase()}`, marginX, y + 27);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Periode: ${payload.monthLabel} (${payload.daysInMonth} Hari)  •  Dicetak: ${payload.printedAt}`,
    marginX,
    y + 41
  );

  // Total Laba Kios Badge
  const badgeW = 148;
  doc.setFillColor(16, 42, 86);
  doc.roundedRect(marginX + contentW - badgeW, y + 2, badgeW, 38, 6, 6, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(191, 219, 254);
  doc.text('TOTAL LABA OUTLET', marginX + contentW - 10, y + 15, { align: 'right' });
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text(payload.totalBranchProfitText, marginX + contentW - 10, y + 31, { align: 'right' });

  doc.setDrawColor(16, 42, 86);
  doc.setLineWidth(1.5);
  doc.line(marginX, y + 48, marginX + contentW, y + 48);
  y += 60;

  // Helper to draw key-value card
  const drawKVCard = (
    title: string,
    rows: PDFKeyValueRow[],
    bg: [number, number, number] = [248, 250, 252],
    border: [number, number, number] = [226, 232, 240]
  ) => {
    const rowH = 16;
    const dividers = rows.filter((r) => r.dividerBefore).length;
    const cardH = 28 + rows.length * rowH + dividers * 6 + 4;
    ensureSpace(cardH + 10);

    doc.setFillColor(...bg);
    doc.setDrawColor(...border);
    doc.setLineWidth(0.8);
    doc.roundedRect(marginX, y, contentW, cardH, 7, 7, 'FD');

    let cy = y + 18;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(16, 42, 86);
    doc.text(title, marginX + 12, cy);
    cy += 14;

    for (const r of rows) {
      if (r.dividerBefore) {
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.6);
        doc.line(marginX + 12, cy - 8, marginX + contentW - 12, cy - 8);
        cy += 6;
      }
      doc.setFont('helvetica', r.bold ? 'bold' : 'normal');
      doc.setFontSize(r.bold ? 9.2 : 8.5);
      doc.setTextColor(r.bold ? 16 : 51, r.bold ? 42 : 65, r.bold ? 86 : 85);
      doc.text(r.label, marginX + 12, cy);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...toneRGB(r.tone));
      doc.text(r.value, marginX + contentW - 12, cy, { align: 'right' });
      cy += rowH;
    }

    y += cardH + 10;
  };

  // 1. Rincian Laba & Pembagian Fee Admin
  drawKVCard('1. RINCIAN LABA & PEMBAGIAN FEE ADMIN', payload.profitRows);

  // 2. Rincian Pengeluaran Sebulan
  ensureSpace(65);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(16, 42, 86);
  doc.text('2. RINCIAN PENGELUARAN SEBULAN (SYNC APLIKASI)', marginX, y + 10);
  doc.setTextColor(220, 38, 38);
  doc.text(`Total: ${payload.expenseTotalText}`, marginX + contentW, y + 10, { align: 'right' });
  y += 15;

  autoTable(doc, {
    startY: y,
    head: [['Keterangan Pengeluaran', 'Tanggal / Kategori', 'Nominal']],
    body:
      payload.expenseRows.length > 0
        ? payload.expenseRows
        : [['Belum ada pengeluaran tercatat pada bulan ini', '-', 'Rp0']],
    styles: {
      fontSize: 7.5,
      cellPadding: 3,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: { fillColor: [248, 250, 252], textColor: [16, 42, 86], fontStyle: 'bold' },
    columnStyles: { 2: { halign: 'right', fontStyle: 'bold', textColor: [220, 38, 38] } },
    margin: { left: marginX, right: marginX },
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 10;

  // Optional: Gantungan Surplus / Minus Belum Diselesaikan
  if (payload.openAdjustmentRows && payload.openAdjustmentRows.length > 0) {
    ensureSpace(60);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(180, 83, 9);
    doc.text('GANTUNGAN SURPLUS / MINUS BELUM DISELESAIKAN', marginX, y + 10);
    if (payload.openAdjustmentNetText) {
      doc.text(`Net: ${payload.openAdjustmentNetText}`, marginX + contentW, y + 10, { align: 'right' });
    }
    y += 15;

    autoTable(doc, {
      startY: y,
      head: [['Keterangan / Remark', 'Tanggal / Jenis', 'Sisa Gantungan']],
      body: payload.openAdjustmentRows,
      styles: {
        fontSize: 7.5,
        cellPadding: 3,
        textColor: [30, 41, 59],
        lineColor: [253, 230, 138],
        lineWidth: 0.5,
      },
      headStyles: { fillColor: [255, 251, 235], textColor: [146, 64, 14], fontStyle: 'bold' },
      columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } },
      margin: { left: marginX, right: marginX },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 30) + 10;
  }

  // 3. Sisa Laba yang Disetor
  ensureSpace(48);
  doc.setFillColor(236, 253, 245);
  doc.setDrawColor(110, 231, 183);
  doc.setLineWidth(0.9);
  doc.roundedRect(marginX, y, contentW, 40, 7, 7, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(6, 78, 59);
  doc.text('3. SISA LABA YANG DISETOR', marginX + 12, y + 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(6, 95, 70);
  doc.text(payload.depositFormulaText, marginX + 12, y + 30);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(22, 163, 74);
  doc.text(payload.depositTotalText, marginX + contentW - 12, y + 25, { align: 'right' });
  y += 50;

  // 4. Bonus Transaksi & 5. Laba Harian
  drawKVCard('4. BONUS TRANSAKSI PER ADMIN', payload.bonusRows);
  drawKVCard(`5. RATA-RATA LABA HARIAN (÷ ${payload.daysInMonth} HARI)`, payload.dailyProfitRows);

  doc.save(`${payload.filename}.pdf`);
}

export interface OpenSurplusMinusPDFPayload {
  branchName: string;
  monthLabel: string;
  printedAt: string;
  totalSurplusText: string;
  totalMinusText: string;
  netText: string;
  rows: (string | number)[][];
  filename: string;
}

export function exportOpenSurplusMinusPDF(payload: OpenSurplusMinusPDFPayload) {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 32;
  const contentW = pageW - marginX * 2;
  let y = 30;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(180, 83, 9);
  doc.text('BIGBOOK APPS • LAPORAN SURPLUS / MINUS BELUM SELESAI', marginX, y + 10);

  doc.setFontSize(14);
  doc.setTextColor(16, 42, 86);
  doc.text(`OUTLET ${payload.branchName.toUpperCase()}`, marginX, y + 27);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Periode: ${payload.monthLabel}  •  Dicetak: ${payload.printedAt}`, marginX, y + 41);

  doc.setDrawColor(180, 83, 9);
  doc.setLineWidth(1.5);
  doc.line(marginX, y + 48, marginX + contentW, y + 48);
  y += 60;

  // Summary box
  doc.setFillColor(255, 251, 235);
  doc.setDrawColor(253, 230, 138);
  doc.setLineWidth(0.9);
  doc.roundedRect(marginX, y, contentW, 52, 7, 7, 'FD');

  const colW = contentW / 3;
  const summaryItems = [
    { label: 'TOTAL SURPLUS (OPEN)', value: payload.totalSurplusText, color: [22, 163, 74] as [number, number, number] },
    { label: 'TOTAL MINUS (OPEN)', value: payload.totalMinusText, color: [220, 38, 38] as [number, number, number] },
    { label: 'SELISIH BERSIH', value: payload.netText, color: [16, 42, 86] as [number, number, number] },
  ];
  summaryItems.forEach((item, idx) => {
    const cx = marginX + idx * colW + 12;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 53, 15);
    doc.text(item.label, cx, y + 18);
    doc.setFontSize(11);
    doc.setTextColor(...item.color);
    doc.text(item.value, cx, y + 36);
  });
  y += 64;

  if (payload.rows.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Tidak ada catatan Surplus / Minus yang belum diselesaikan pada periode ini.', marginX, y + 14);
  } else {
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [['No', 'Tanggal', 'Tipe', 'Karyawan', 'Keterangan', 'Total', 'Terbayar', 'Sisa']],
      body: payload.rows,
      styles: { fontSize: 7.5, cellPadding: 4, textColor: [30, 41, 59] },
      headStyles: { fillColor: [180, 83, 9], textColor: [255, 255, 255], fontStyle: 'bold' },
      columnStyles: {
        0: { halign: 'center', cellWidth: 24 },
        5: { halign: 'right' },
        6: { halign: 'right' },
        7: { halign: 'right', fontStyle: 'bold' },
      },
    });
  }

  doc.save(`${payload.filename}.pdf`);
}
