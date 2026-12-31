// Transcripts and certificates as PDF. Both carry a QR code that opens
// verify.html?code=..., where whoever receives the paper can check that the
// college issued it. A transcript prints the copy of the results frozen when
// the registrar issued it, so the paper and the check always agree.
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
  function day(t) { return t ? new Date(t).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric' }) : ''; }
  function verifyUrl(code) { return location.origin + '/verify.html?code=' + encodeURIComponent(code); }
  function fixed(n) { return n == null || n === '' ? '' : Number(n).toFixed(2); }
  var COLLEGE = 'ARRIDA COLLEGE OF HEALTH SCIENCE TECHNOLOGY';

  async function transcript(d) {
    await loadQr();
    var jsPDF = window.jspdf.jsPDF, doc = new jsPDF({ unit: 'mm', format: 'a4' });
    var w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight(), L = 16, R = w - 16, y;
    var st = d.student || {}, title = d.kind === 'statement' ? 'STATEMENT OF RESULT' : 'ACADEMIC TRANSCRIPT';

    function header() {
      doc.setFillColor(15, 58, 29); doc.rect(0, 0, w, 22, 'F');
      doc.setTextColor(255, 255, 255); doc.setFont('Helvetica', 'bold'); doc.setFontSize(11);
      doc.text(COLLEGE, w / 2, 10, { align: 'center' });
      doc.setFont('Helvetica', 'normal'); doc.setFontSize(8.5);
      doc.text('Suleja, Niger State  \u00b7  Office of the Registrar', w / 2, 16, { align: 'center' });
      doc.setTextColor(0, 0, 0);
    }
    function footer(page) {
      doc.setFontSize(7.5); doc.setTextColor(110, 110, 110);
      doc.text(st.name + '  \u00b7  ' + (st.matric_no || st.admission_no) + '  \u00b7  check code ' + d.verify_code + '  \u00b7  page ' + page, w / 2, h - 8, { align: 'center' });
      doc.setTextColor(0, 0, 0);
    }
    var page = 1;
    function room(need) { if (y + need > h - 20) { footer(page); doc.addPage(); page += 1; header(); y = 32; } }

    header();
    doc.setFont('Helvetica', 'bold'); doc.setFontSize(14); doc.text(title, L, 34);
    doc.setFont('Helvetica', 'normal'); doc.setFontSize(9);
    doc.text('Issued ' + day(d.issued_at), R, 34, { align: 'right' });
    y = 44;
    [['Name', st.name], ['Matric no.', st.matric_no || ''], ['Admission no.', st.admission_no], ['Programme', st.programme],
     d.certificate ? ['Award', (d.certificate.award ? d.certificate.award + ', ' : '') + (d.certificate.final_class || '') + ' (' + day(d.certificate.graduation_date) + ')'] : ['Status', d.status === 'graduated' ? 'Graduated' : d.status === 'withdrawn' ? 'Withdrawn' : 'Current student'],
     d.certificate ? ['Certificate no.', d.certificate.certificate_no] : null,
     ['Sent to', d.destination_name + (d.destination_address ? ', ' + d.destination_address : '')]
    ].filter(Boolean).forEach(function (r) {
      doc.setTextColor(90, 90, 90); doc.text(r[0], L, y); doc.setTextColor(0, 0, 0);
      var lines = doc.splitTextToSize(String(r[1] || ''), R - 52); doc.text(lines, 52, y); y += 5.5 * lines.length;
    });
    y += 3;

    var cols = [L, L + 22, R - 44, R - 30, R - 14];   // code, title, units, grade, point
    function tableHead() {
      doc.setFillColor(240, 243, 240); doc.rect(L, y - 4, R - L, 6, 'F'); doc.setFont('Helvetica', 'bold'); doc.setFontSize(8);
      doc.text('Code', cols[0] + 1, y); doc.text('Course', cols[1], y); doc.text('Units', cols[2], y); doc.text('Grade', cols[3], y); doc.text('Point', cols[4], y);
      doc.setFont('Helvetica', 'normal'); y += 6;
    }
    (d.semesters || []).forEach(function (s) {
      room(26);
      doc.setFont('Helvetica', 'bold'); doc.setFontSize(10); doc.text(s.semester, L, y); y += 6;
      tableHead();
      (s.courses || []).forEach(function (c) {
        room(6);
        var t = doc.splitTextToSize(c.title || '', cols[2] - cols[1] - 3);
        doc.setFontSize(8.5); doc.text(c.code || '', cols[0] + 1, y); doc.text(t, cols[1], y);
        doc.text(String(c.units == null ? '' : c.units), cols[2], y); doc.text(c.grade || '', cols[3], y); doc.text(c.point == null ? '' : String(c.point), cols[4], y);
        y += 4.6 * t.length;
      });
      room(8);
      doc.setFontSize(8.5); doc.setTextColor(60, 60, 60);
      doc.text('Units taken ' + s.units_taken + ', passed ' + s.units_passed + '.  GPA ' + fixed(s.gpa) + '.  CGPA ' + fixed(s.cgpa) + '.', L, y + 1);
      doc.setTextColor(0, 0, 0); y += 9;
    });
    if ((d.earlier || []).length) {
      room(20);
      doc.setFont('Helvetica', 'bold'); doc.setFontSize(10); doc.text('Earlier results (from the old records)', L, y); y += 6;
      tableHead();
      d.earlier.forEach(function (c) {
        room(6); doc.setFontSize(8.5);
        doc.text(c.code || '', cols[0] + 1, y); doc.text(doc.splitTextToSize(c.title || '', cols[2] - cols[1] - 3)[0], cols[1], y);
        doc.text(String(c.units == null ? '' : c.units), cols[2], y); doc.text(c.grade || '', cols[3], y); y += 4.6;
      });
      y += 4;
    }
    var last = (d.semesters || [])[(d.semesters || []).length - 1];
    room(50);
    doc.setDrawColor(200, 200, 200); doc.line(L, y, R, y); y += 7;
    doc.setFont('Helvetica', 'bold'); doc.setFontSize(10.5);
    doc.text('Cumulative GPA: ' + (last ? fixed(last.cgpa) : 'none yet') + (d.certificate && d.certificate.final_class ? '   \u00b7   ' + d.certificate.final_class : ''), L, y);
    doc.setFont('Helvetica', 'normal'); doc.setFontSize(8);
    if ((d.scale || []).length) {
      y += 6;
      doc.text(doc.splitTextToSize('Grades: ' + d.scale.map(function (g) { return g.grade + ' ' + g.min + '\u2013' + g.max + ' (' + g.point + ')'; }).join(', ') + '.', R - L), L, y);
    }
    var qy = Math.max(y + 8, h - 52);
    drawQr(doc, verifyUrl(d.verify_code), L, qy, 30);
    doc.setFontSize(8.5); doc.setTextColor(60, 60, 60);
    doc.text(doc.splitTextToSize('Scan the code, or visit ' + location.host + '/verify.html and enter ' + d.verify_code + ', to check this ' + (d.kind === 'statement' ? 'statement' : 'transcript') + '.', R - 52), 52, qy + 6);
    if (d.note) doc.text(doc.splitTextToSize(String(d.note), R - 52), 52, qy + 16);
    doc.setTextColor(0, 0, 0);
    doc.text('Registrar', R, qy + 28, { align: 'right' });
    doc.line(R - 50, qy + 23, R, qy + 23);
    footer(page);
    doc.save((d.kind === 'statement' ? 'Statement-' : 'Transcript-') + String(st.matric_no || st.admission_no).replace(/\//g, '-') + '.pdf');
  }

  // A plain certificate the registry can print on the college's paper. The
  // school's own design (crest, signatures, seal) is still to come.
  async function certificate(c) {
    await loadQr();
    var jsPDF = window.jspdf.jsPDF, doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
    var w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight();
    doc.setDrawColor(15, 58, 29); doc.setLineWidth(1.2); doc.rect(10, 10, w - 20, h - 20);
    doc.setLineWidth(0.3); doc.rect(13, 13, w - 26, h - 26);
    doc.setTextColor(15, 58, 29); doc.setFont('Times', 'bold'); doc.setFontSize(22);
    doc.text(COLLEGE, w / 2, 38, { align: 'center' });
    doc.setFont('Times', 'normal'); doc.setFontSize(11); doc.setTextColor(60, 60, 60);
    doc.text('Suleja, Niger State', w / 2, 46, { align: 'center' });
    doc.setTextColor(0, 0, 0); doc.setFontSize(13);
    doc.text('This is to certify that', w / 2, 66, { align: 'center' });
    doc.setFont('Times', 'bold'); doc.setFontSize(26); doc.text(c.name || '', w / 2, 80, { align: 'center' });
    doc.setFont('Times', 'normal'); doc.setFontSize(13);
    doc.text('having completed the approved course of study and satisfied the examiners, was awarded the', w / 2, 94, { align: 'center' });
    doc.setFont('Times', 'bold'); doc.setFontSize(17);
    doc.text(c.award || c.programme || '', w / 2, 106, { align: 'center' });
    doc.setFont('Times', 'normal'); doc.setFontSize(13);
    if (c.award && c.programme) doc.text('in ' + c.programme, w / 2, 115, { align: 'center' });
    doc.text('with ' + (c.final_class || '') + ', on ' + day(c.graduation_date) + '.', w / 2, c.award && c.programme ? 124 : 116, { align: 'center' });
    doc.setFontSize(10);
    doc.line(w / 2 - 110, 146, w / 2 - 40, 146); doc.text('Provost', w / 2 - 75, 152, { align: 'center' });
    doc.line(w / 2 + 40, 146, w / 2 + 110, 146); doc.text('Registrar', w / 2 + 75, 152, { align: 'center' });
    drawQr(doc, verifyUrl(c.verify_code), 22, h - 50, 26);
    doc.setFontSize(8.5); doc.setTextColor(60, 60, 60);
    doc.text('Certificate no. ' + c.certificate_no, 52, h - 40);
    doc.text((c.matric_no ? 'Matric no. ' + c.matric_no + '   \u00b7   ' : '') + 'Check at ' + location.host + '/verify.html with code ' + c.verify_code, 52, h - 34);
    doc.save('Certificate-' + String(c.certificate_no).replace(/\//g, '-') + '.pdf');
  }

  window.ArridaExitPdf = { transcript: transcript, certificate: certificate };
})();
