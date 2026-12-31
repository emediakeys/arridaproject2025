// Payment receipts as PDF, for students and the bursary. Each receipt has a
// QR code that opens verify.html?code=..., where anyone can check that the
// receipt is real and still valid (a reversed payment shows as reversed).
(function () {
  var qrReady = null;
  function loadQr() {
    if (window.qrcode) return Promise.resolve();
    if (!qrReady) qrReady = new Promise(function (ok, bad) {
      var s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
      s.onload = ok; s.onerror = function () { qrReady = null; bad(new Error('QR code library did not load')); };
      document.head.appendChild(s);
    });
    return qrReady;
  }
  function drawQr(doc, text, x, y, size) {
    var qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
    var n = qr.getModuleCount(), cell = size / n;
    doc.setFillColor(255, 255, 255); doc.rect(x - 1, y - 1, size + 2, size + 2, 'F');
    doc.setFillColor(0, 0, 0);
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (qr.isDark(r, c)) doc.rect(x + c * cell, y + r * cell, cell + 0.02, cell + 0.02, 'F');
  }
  // jsPDF's built-in font has no naira sign, so the PDF writes "NGN".
  function money(n) { return 'NGN ' + Number(n || 0).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function day(t) { return t ? new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; }
  var METHOD = { paystack: 'Paystack (online)', bank: 'Bank teller', pos: 'POS', cash: 'Cash' };

  async function download(db, reference) {
    var r = await db.rpc('receipt_details', { p_ref: reference });
    if (r.error) throw new Error(r.error.message);
    var p = r.data;
    if (!p || !p.receipt_no) throw new Error('This payment has no receipt yet.');
    await loadQr();
    var jsPDF = window.jspdf.jsPDF, doc = new jsPDF({ unit: 'mm', format: 'a5' });
    var w = doc.internal.pageSize.getWidth(), L = 14, y;

    doc.setFillColor(15, 58, 29); doc.rect(0, 0, w, 24, 'F');
    doc.setTextColor(255, 255, 255); doc.setFont('Helvetica', 'bold'); doc.setFontSize(10.5);
    doc.text('ARRIDA COLLEGE OF HEALTH SCIENCE TECHNOLOGY', w / 2, 10, { align: 'center' });
    doc.setFont('Helvetica', 'normal'); doc.setFontSize(8.5);
    doc.text('Suleja, Niger State  \u00b7  Bursary', w / 2, 16, { align: 'center' });

    doc.setTextColor(0, 0, 0); doc.setFont('Helvetica', 'bold'); doc.setFontSize(14);
    doc.text('PAYMENT RECEIPT', L, 36);
    doc.setFont('Helvetica', 'normal'); doc.setFontSize(9);
    doc.text('Receipt no. ' + p.receipt_no, w - L, 32, { align: 'right' });
    doc.text(day(p.date), w - L, 37, { align: 'right' });

    var rows = [
      ['Received from', p.name || ''],
      ['Application no.', p.admission_no || ''],
      p.matric_no ? ['Matric no.', p.matric_no] : null,
      ['Programme', p.programme || ''],
      ['Payment for', (p.label || p.fee_type || '') + (p.session ? ' (' + p.session + ')' : '')],
      ['Paid by', (METHOD[p.method] || p.method || '') + (p.bank_ref ? ', ' + p.bank_ref : '')],
      ['Reference', p.reference]
    ].filter(Boolean);
    y = 48;
    rows.forEach(function (row) {
      doc.setTextColor(90, 90, 90); doc.text(row[0], L, y);
      doc.setTextColor(0, 0, 0); doc.text(doc.splitTextToSize(String(row[1]), w - L - 52), 50, y);
      y += 7;
    });

    y += 2;
    doc.setDrawColor(200, 200, 200); doc.line(L, y, w - L, y); y += 8;
    doc.setFont('Helvetica', 'bold'); doc.setFontSize(12);
    doc.text('Amount paid', L, y); doc.text(money(p.amount), w - L, y, { align: 'right' });
    doc.setFont('Helvetica', 'normal'); doc.setFontSize(9);
    if (p.bill_total != null) {
      y += 7; doc.text('Bill total', L, y); doc.text(money(p.bill_total), w - L, y, { align: 'right' });
      y += 6; doc.text('Balance on this bill today', L, y); doc.text(money(p.balance_now), w - L, y, { align: 'right' });
    }
    if (p.status === 'Reversed') {
      y += 10; doc.setTextColor(170, 20, 20); doc.setFont('Helvetica', 'bold');
      doc.text('This payment was reversed' + (p.reversal_reason ? ': ' + p.reversal_reason : '.'), L, y);
      doc.setTextColor(0, 0, 0); doc.setFont('Helvetica', 'normal');
    }

    var url = location.origin + '/verify.html?code=' + encodeURIComponent(p.receipt_code);
    var qy = doc.internal.pageSize.getHeight() - 52;
    drawQr(doc, url, L, qy, 30);
    doc.setFontSize(8.5); doc.setTextColor(60, 60, 60);
    doc.text(doc.splitTextToSize('Scan the code, or visit ' + location.host + '/verify.html and enter ' + p.receipt_code + ', to check this receipt.', w - L - 52), 50, qy + 6);
    if (p.note) doc.text(doc.splitTextToSize(String(p.note), w - L - 52), 50, qy + 20);
    doc.save('Receipt-' + String(p.receipt_no).replace(/\//g, '-') + '.pdf');
  }

  window.ArridaReceipt = { download: download };
})();
