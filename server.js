const express = require('express');
const multer = require('multer');
const nodemailer = require('nodemailer');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');
const libre = require('libreoffice-convert');
const { PDFDocument } = require('pdf-lib');
const bodyParser = require('body-parser');

const app = express();
const PORT = 3000;

// חשוב: להוסיף פרסר לפני multer
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// אחסון קבצים
const storage = multer.diskStorage({
  destination: './uploads/',
  filename: (req, file, cb) => {
    cb(null, uuidv4() + path.extname(file.originalname));
  }
});

// סינון לקבלת Word בלבד
const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const allowedExt = /doc|docx/;
    const ext = path.extname(file.originalname).toLowerCase();
    const mime = file.mimetype;
    if (
      allowedExt.test(ext) &&
      (mime === 'application/msword' ||
        mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    ) {
      cb(null, true);
    } else {
      cb(new Error('רק קבצי Word מותרים'));
    }
  }
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.post('/upload', (req, res) => {
  upload.single('wordFile')(req, res, async (err) => {
    if (err) return res.status(400).send(err.message);
    const fileId = req.file.filename;
    const docxPath = path.join(__dirname, 'uploads', fileId);
    const pdfPath = path.join(__dirname, 'uploads', fileId + '.pdf');

    // המרת DOCX ל-PDF
    const docxBuf = fs.readFileSync(docxPath);
    libre.convert(docxBuf, '.pdf', undefined, (err, done) => {
      if (err) {
        console.error('Conversion error:', err);
        return res.status(500).send('שגיאה בהמרת קובץ ל-PDF');
      }
      fs.writeFileSync(pdfPath, done);
      // שליחת לינק חתימה
const link = `https://digital-signature-form.vercel.app/sign/${fileId}.pdf`;
      res.send(`<p>המסמך הומר ל-PDF! לחתום כאן:</p><a href="${link}">${link}</a>`);
    });
  });
});

// עמוד חתימה (מראה את ה-PDF ונותן אפשרות לחתום)
app.get('/sign/:pdfFile', (req, res) => {
  const pdfFile = req.params.pdfFile;
  res.send(`
    <html lang="he">
      <head>
        <meta charset="UTF-8"/>
        <title>חתימה דיגיטלית</title>
        <style>
          #signature { border: 2px solid black; border-radius: 8px; touch-action: none; }
          iframe { width: 600px; height: 400px; border: 1px solid #ccc; }
        </style>
        <script src="https://cdn.jsdelivr.net/npm/signature_pad@4.1.5/dist/signature_pad.umd.min.js"></script>
      </head>
      <body>
        <h2>המסמך ל-PDF</h2>
        <iframe src="/uploads/${pdfFile}"></iframe>
        <h3>חתום כאן עם העכבר או האצבע</h3>
        <canvas id="signature" width="600" height="200"></canvas><br/>
        <button onclick="clearSig()">נקה חתימה</button>
        <form method="POST" action="/sign/${pdfFile}">
          <input type="hidden" name="signatureData" id="signatureData"/>
          <button type="submit" onclick="prepareSig(event)">חתום ושלח</button>
        </form>

        <script>
          const canvas = document.getElementById('signature');
          const signaturePad = new SignaturePad(canvas, {minWidth: 1, maxWidth: 2.5, penColor: 'black'});

          function clearSig() {
            signaturePad.clear();
          }

          function prepareSig(e) {
            if (signaturePad.isEmpty()) {
              alert('אנא חתום לפני השליחה!');
              e.preventDefault();
            } else {
              const dataURL = signaturePad.toDataURL();
              document.getElementById('signatureData').value = dataURL;
            }
          }
        </script>
      </body>
    </html>
  `);
});

app.post('/sign/:pdfFile', async (req, res) => {
  try {
    const pdfFile = req.params.pdfFile;
    const pdfPath = path.join(__dirname, 'uploads', pdfFile);
    const { signatureData } = req.body;

    // קריאת PDF
    const existingPdfBytes = fs.readFileSync(pdfPath);

    // יצירת PDF חדש עם pdf-lib
    const pdfDoc = await PDFDocument.load(existingPdfBytes);
    const pages = pdfDoc.getPages();
    const lastPage = pages[pages.length - 1];

    // המרת חתימה לבופר
    const signatureBuffer = Buffer.from(signatureData.replace(/^data:image\/png;base64,/, ''), 'base64');
    const pngImage = await pdfDoc.embedPng(signatureBuffer);

    // הוספת חתימה בדף האחרון למיקום ולגודל שתרצה
    const { width, height } = lastPage.getSize();
    lastPage.drawImage(pngImage, {
      x: width - 220,
      y: 50,
      width: 150,
      height: 75,
    });

    const pdfBytes = await pdfDoc.save();
    const signedPdfPath = path.join(__dirname, 'uploads', 'signed_' + pdfFile);
    fs.writeFileSync(signedPdfPath, pdfBytes);

    // שליחת מייל עם הקובץ החתום
    let transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: 'yaelinathan@gmail.com',   // המייל שלך
        pass: 'oykj kukn hjmn cfpk'      // סיסמת אפליקציה
      }
    });

    await transporter.sendMail({
      from: '"חתימה דיגיטלית" <yaelinathan@gmail.com>',
      to: 'yaelinathan@gmail.com',
      subject: 'קובץ PDF חתום',
      text: 'מצורף קובץ PDF עם החתימה שלך.',
      attachments: [
        { filename: 'signed_' + pdfFile, path: signedPdfPath }
      ]
    });

    res.send('הקובץ נחתם ונשלח אליך במייל!');
  } catch (err) {
    console.error(err);
    res.status(500).send('אירעה שגיאה בחתימה ושליחת הקובץ');
  }
});

// הגשת קבצים סטטיים
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
