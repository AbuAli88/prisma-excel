// server/app.js
require("dotenv").config();
const express = require("express");
const multer = require("multer");
const xlsx = require("xlsx");
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();
const app = express();
app.use(express.json());

// multer بالذاكرة (نقرأ الملف مباشرة من buffer)
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 } // حد 10MB
});

// دوال تحقق بسيطة
const isValidEmail = (email) => {
  if (!email) return false;
  const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return re.test(String(email).toLowerCase());
};

const isValidPhone = (phone) => {
  if (!phone) return false;
  // السماح بالأرقام ومسافات و+ و-، تأكد طول معقول بين 7-20
  const cleaned = String(phone).replace(/[^\d]/g, "");
  return cleaned.length >= 7 && cleaned.length <= 20;
};

const isValidDate = (value) => {
  if (!value) return false;
  const d = new Date(value);
  return !isNaN(d.getTime());
};

// POST /import/customers
app.post("/import/customers", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "No file uploaded. Use field name 'file'." });
    }

    // قراءة ملف Excel من الذاكرة
    const workbook = xlsx.read(req.file.buffer, { type: "buffer" });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) {
      return res.status(400).json({ success: false, message: "Excel file contains no sheets." });
    }

    const sheet = workbook.Sheets[sheetName];
    const rows = xlsx.utils.sheet_to_json(sheet, { defval: null }); // defval to keep missing keys explicit

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ success: false, message: "Excel sheet is empty." });
    }

    const validRows = [];
    const invalidRows = [];

    rows.forEach((row, index) => {
      // تأكد من وجود رؤوس الأعمدة كما هو مطلوب
      const fullName = row.fullName ?? row.fullname ?? row.FullName ?? null;
      const email = row.email ?? row.Email ?? null;
      const phone = row.phone ?? row.phoneNumber ?? row.phone_number ?? null;
      const city = row.city ?? row.City ?? null;
      const joinedAt = row.joinedAt ?? row.joined_at ?? row.JoinedAt ?? null;

      const errors = [];

      if (!fullName || String(fullName).trim() === "") {
        errors.push("fullName missing");
      }
      if (!isValidEmail(email)) {
        errors.push("invalid or missing email");
      }
      if (!isValidPhone(phone)) {
        errors.push("invalid or missing phone");
      }
      if (!city || String(city).trim() === "") {
        errors.push("city missing");
      }
      if (!isValidDate(joinedAt)) {
        errors.push("invalid or missing joinedAt (date)");
      }

      if (errors.length === 0) {
        // تحضير الكائن للادخال
        validRows.push({
          fullName: String(fullName).trim(),
          email: String(email).toLowerCase().trim(),
          phone: phone ? String(phone).trim() : null,
          city: city ? String(city).trim() : null,
          joinedAt: new Date(joinedAt),
        });
      } else {
        invalidRows.push({
          row: index + 2, // +2 لأن العنوان row 1 عادة
          errors,
          raw: row
        });
      }
    });

    if (validRows.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid rows to import.",
        invalidCount: invalidRows.length,
        invalidRows
      });
    }

    // استخدام createMany مع skipDuplicates true لتجاوز الإيميلات المكررة
    const result = await prisma.customer.createMany({
      data: validRows,
      skipDuplicates: true
    });

    return res.json({
      success: true,
      message: `Imported ${result.count} customers (attempted ${validRows.length}).`,
      attempted: validRows.length,
      inserted: result.count,
      invalidCount: invalidRows.length,
      invalidRowsSample: invalidRows.slice(0, 10) // إظهار بعض العينات فقط
    });
  } catch (error) {
    console.error("Import error:", error);
    return res.status(500).json({ success: false, message: "Internal Server Error" });
  }
});

// GET /customers
app.get("/customers", async (req, res) => {
  try {
    const customers = await prisma.customer.findMany({ orderBy: { id: "asc" } });
    res.json(customers);
  } catch (error) {
    console.error("Fetch customers error:", error);
    res.status(500).json({ success: false, message: "Internal Server Error" });
  }
});

// Health
app.get("/", (req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
