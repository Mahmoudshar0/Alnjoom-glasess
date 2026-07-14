import * as XLSX from 'xlsx-js-style';
import { Invoice } from '../types';
import { formatDate } from './format';

const PERIOD_HEADER_STYLE = {
  font: { bold: true, sz: 12, },
  fill:{ patternType: 'solid', fgColor: { rgb: 'c4bd97' } },
};
const PERIOD_HEADER_STYLE_SUMMARY = {
  font: { bold: true, sz: 12},
};
const METHOD_HEADER_STYLE = {
  font: { bold: true, sz: 11 },
  fill: { patternType: 'solid', fgColor: { rgb: 'd9ead3' } },
};
const METHOD_TOTAL_STYLE = {
  font: { bold: true, sz: 11 },
  fill: { patternType: 'solid', fgColor: { rgb: 'b6d7a8' } },
};

/** Rows 1–4 on Summary: title, From/To dates, invoice count */
const PERIOD_HEADER_CELLS = ['A1', 'A2', 'B2', 'A3', 'B3', 'A4', 'B4'] as const;
const PERIOD_HEADER_CELLS_SUMMARY = ['A6', 'B6', 'C6', 'D6', 'E6', 'F6', 'G6', 'H6', 'I6', 'J6', 'K6'] as const;

function applyPeriodHeaderStyles(ws: XLSX.WorkSheet, methodStartRow: number, methodCount: number) {
  for (const ref of PERIOD_HEADER_CELLS) {
    const cell = ws[ref];
    if (cell) cell.s = PERIOD_HEADER_STYLE;
  }

  for (const ref of PERIOD_HEADER_CELLS_SUMMARY) {
    const cell = ws[ref];
    if (cell) cell.s = PERIOD_HEADER_STYLE_SUMMARY;
  }

  // Style the "Collected by Method" sub-section header row
  if (methodCount > 0) {
    const headerRef = `A${methodStartRow}`;
    const headerCell = ws[headerRef];
    if (headerCell) headerCell.s = METHOD_HEADER_STYLE;

    // Style each method row (label + amount columns)
    for (let r = methodStartRow + 1; r <= methodStartRow + methodCount; r++) {
      const aRef = `A${r}`;
      const bRef = `B${r}`;
      if (ws[aRef]) ws[aRef].s = METHOD_TOTAL_STYLE;
      if (ws[bRef]) ws[bRef].s = METHOD_TOTAL_STYLE;
    }
  }
}

function itemName(item: Invoice['orders'][0]['items'][0]): string {
  if (item.inventoryItem) {
    return [item.inventoryItem.brand, item.inventoryItem.model].filter(Boolean).join(' ');
  }
  return item.customItemName || '—';
}

export function exportPeriodInvoicesToExcel(
  invoices: Invoice[],
  dateFrom: string,
  dateTo: string,
  collectedByMethod: Record<string, number> = {},
): void {
  // Determine in-range period boundaries for filtering payments
  const periodStart = new Date(dateFrom.includes('T') ? dateFrom : `${dateFrom}T00:00:00.000Z`);
  const periodEnd   = new Date(dateTo.includes('T')   ? dateTo   : `${dateTo}T23:59:59.999Z`);
  const isPaymentInRange = (dateStr: string) => {
    const d = new Date(dateStr);
    return d >= periodStart && d <= periodEnd;
  };

  // Compute totals from in-range payments only
  const totalCollected = invoices.reduce(
    (s, inv) => s + inv.payments.filter(p => isPaymentInRange(p.date)).reduce((ps, p) => ps + p.amount, 0),
    0,
  );
  const totalBilled = invoices.reduce((s, i) => s + i.totalAmount, 0);
  const totalOutstanding = totalBilled - totalCollected;

  // Sort method entries descending by amount
  const methodEntries = Object.entries(collectedByMethod).sort((a, b) => b[1] - a[1]);
  const methodCount = methodEntries.length;

  // Build summary rows
  // Row layout:
  //   1: title
  //   2: From
  //   3: To
  //   4: Invoice Count
  //   5: (blank)
  //   6: invoice table header
  //   7..N: invoice rows
  //   N+1: (blank)
  //   N+2: Period Totals row
  //   N+3: (blank)  ← only if methods exist
  //   N+4: "Collected by Method" header  ← only if methods exist
  //   N+5..N+4+methodCount: one row per method
  const invoiceDataRows: (string | number)[][] = invoices.map((inv, i) => [
    i + 1,
    formatDate(inv.createdAt),
    inv.customer?.name ?? '',
    inv.customer?.phone ?? '',
    inv.status,
    inv.paymentMethod ?? '',
    inv.totalAmount,
    // Collected = in-range payments for this invoice
    inv.payments.filter(p => isPaymentInRange(p.date)).reduce((s, p) => s + p.amount, 0),
    inv.totalAmount - inv.payments.filter(p => isPaymentInRange(p.date)).reduce((s, p) => s + p.amount, 0),
    inv.orders?.length ?? 0,
    inv.notes ?? '',
  ]);

  const summaryRows: (string | number)[][] = [
    ['Period Invoice Report'],
    ['From', formatDate(dateFrom)],
    ['To', formatDate(dateTo)],
    ['Invoice Count', invoices.length],
    [],
    [
      'Invoice #',
      'Date',
      'Customer',
      'Phone',
      'Status',
      'Payment Method',
      'Total (KWD)',
      'Collected in Period (KWD)',
      'Remaining (KWD)',
      'Orders',
      'Notes',
    ],
    ...invoiceDataRows,
    [],
    ['', '', '', '', '', 'Period Totals', totalBilled, totalCollected, totalOutstanding, '', ''],
  ];

  // The row number (1-indexed) where "Collected by Method" block starts
  const totalsRowIndex = 6 + invoiceDataRows.length + 1 + 1; // header(1) + blank(1) + data rows + blank(1) + totals(1)
  let methodStartRow = 0;

  if (methodCount > 0) {
    summaryRows.push([]); // blank separator
    methodStartRow = summaryRows.length + 1; // 1-indexed
    summaryRows.push(['Collected by Method (KWD)', '']);
    methodEntries.forEach(([method, amount]) => {
      summaryRows.push([method, amount]);
    });
  }

  // ── Line Items sheet ──
  const lineItemRows: (string | number)[][] = [
    [
      'Invoice #',
      'Invoice Date',
      'Customer',
      'Phone',
      'Order #',
      'Order Date',
      'Order Status',
      'Item',
      'Qty',
      'Unit Price (KWD)',
      'Line Total (KWD)',
    ],
  ];

  invoices.forEach((inv, invIdx) => {
    inv.orders?.forEach((order, orderIdx) => {
      order.items.forEach(item => {
        lineItemRows.push([
          invIdx + 1,
          formatDate(inv.createdAt),
          inv.customer?.name ?? '',
          inv.customer?.phone ?? '',
          orderIdx + 1,
          formatDate(order.createdAt),
          order.status,
          itemName(item),
          item.quantity,
          item.price,
          item.price * item.quantity,
        ]);
      });
    });
  });

  // ── Payments sheet — in-range payments only ──
  const paymentRows: (string | number)[][] = [
    ['Invoice #', 'Invoice Date', 'Customer', 'Payment Date', 'Method', 'Amount (KWD)', 'Notes'],
  ];

  invoices.forEach((inv, invIdx) => {
    inv.payments
      ?.filter(p => isPaymentInRange(p.date))
      .forEach(p => {
        paymentRows.push([
          invIdx + 1,
          formatDate(inv.createdAt),
          inv.customer?.name ?? '',
          formatDate(p.date),
          p.method,
          p.amount,
          p.notes ?? '',
        ]);
      });
  });

  // Method totals footer in payments sheet
  if (methodCount > 0 && paymentRows.length > 1) {
    paymentRows.push([]);
    paymentRows.push(['', '', '', '', 'Total by Method', '', '']);
    methodEntries.forEach(([method, amount]) => {
      paymentRows.push(['', '', '', '', method, amount, '']);
    });
  }

  const wb = XLSX.utils.book_new();

  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  applyPeriodHeaderStyles(summarySheet, methodStartRow, methodCount);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lineItemRows), 'Line Items');

  if (paymentRows.length > 1) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(paymentRows), 'Payments');
  }

  const filename = `invoices-${dateFrom}-to-${dateTo}.xlsx`;
  XLSX.writeFile(wb, filename);
}
