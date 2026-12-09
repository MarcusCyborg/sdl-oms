import assert from 'node:assert/strict';
import { buildXlsxWorkbook, sanitizeSpreadsheetText, unzipXlsxEntries } from '../lib/export/xlsx.ts';

assert.equal(sanitizeSpreadsheetText('=SUM(A1)'), "'=SUM(A1)");
assert.equal(sanitizeSpreadsheetText('+cmd|calc'), "'+cmd|calc");
assert.equal(sanitizeSpreadsheetText('  -10+20'), "'  -10+20");
assert.equal(sanitizeSpreadsheetText('@SUM(1,2)'), "'@SUM(1,2)");
assert.equal(sanitizeSpreadsheetText('Bình thường\u0007\u0001'), 'Bình thường');

const buf = buildXlsxWorkbook([
  {
    name: 'Ton/Kho: 2026 * [Test] Very Long Sheet Name Exceeding 31 Chars',
    title: 'BÁO CÁO KIỂM TRA XLSX',
    subtitle: 'OMS SDL',
    metaLines: [
      ['Người xuất', 'Kho'],
      ['Công thức thử', '=1+1'],
    ],
    columns: [
      { header: 'SKU', width: 14, type: 'text' },
      { header: 'Tên SP', width: 30, type: 'text' },
      { header: 'Số lượng', width: 12, type: 'number' },
      { header: 'Biến động', width: 12, type: 'signed' },
      { header: 'Thành tiền', width: 16, type: 'currency' },
    ],
    rows: [
      ['SKU-1', '=SUM(A1)&"x"', 10, -3, 120000],
      ['SKU-2', 'Nước <mát> Sài Gòn', 5, 5, 50000],
    ],
    totalsRow: ['TỔNG', '', 15, 2, 170000],
  },
  {
    name: 'Sheet 2',
    title: 'SHEET THỨ HAI',
    columns: [{ header: 'Cột A', width: 15, type: 'text' }],
    rows: [['Giá trị A']],
  },
]);

assert.equal(buf[0], 0x50);
assert.equal(buf[1], 0x4b);
assert.equal(buf[2], 0x03);
assert.equal(buf[3], 0x04);

const entries = unzipXlsxEntries(buf);
assert.ok(entries.has('[Content_Types].xml'));
assert.ok(entries.has('xl/workbook.xml'));
assert.ok(entries.has('xl/styles.xml'));
assert.ok(entries.has('xl/worksheets/sheet1.xml'));
assert.ok(entries.has('xl/worksheets/sheet2.xml'));

const workbookXml = entries.get('xl/workbook.xml') ?? '';
assert.ok(!workbookXml.includes('Very Long Sheet Name Exceeding'));
assert.ok(workbookXml.includes('Sheet 2'));

const sheet1Xml = entries.get('xl/worksheets/sheet1.xml') ?? '';
assert.ok(sheet1Xml.includes('&apos;=SUM(A1)&amp;&quot;x&quot;'));
assert.ok(sheet1Xml.includes('&apos;=1+1'));
assert.ok(sheet1Xml.includes('Nước &lt;mát&gt; Sài Gòn'));
assert.ok(sheet1Xml.includes('<c r="C7" s="4" t="n"><v>10</v></c>'));
assert.ok(sheet1Xml.includes('<c r="D7" s="6" t="n"><v>-3</v></c>'));
assert.ok(sheet1Xml.includes('<c r="E7" s="5" t="n"><v>120000</v></c>'));
assert.ok(sheet1Xml.includes('<autoFilter'));
assert.ok(sheet1Xml.includes('ySplit="6"'));

console.log('PASS test-exports-unit');
