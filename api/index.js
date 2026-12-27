/**
 * RoseCosmetics - Turso LibSQL Edge Database Serverless API
 * Works seamlessly on Vercel Serverless Functions and local Node.js.
 * Connects to Turso cloud SQLite via @libsql/client.
 */

require('dotenv').config();
const { createClient } = require('@libsql/client');

// Initialize Turso Client only if TURSO_DATABASE_URL is provided
const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

let client = null;
if (url && (url.startsWith('libsql://') || url.startsWith('https://'))) {
  try {
    client = createClient({
      url,
      authToken: authToken || undefined
    });
  } catch (err) {
    console.warn('Could not initialize Turso client, falling back to local mode:', err.message);
    client = null;
  }
}

let tablesInitialized = false;

async function ensureTables() {
  if (!client) return;
  if (tablesInitialized) return;

  await client.execute(`
    CREATE TABLE IF NOT EXISTS materials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE,
      name TEXT NOT NULL,
      category TEXT,
      costPerGram REAL,
      costPerKg REAL,
      stockGrams REAL,
      minStockGrams REAL,
      supplier TEXT,
      notes TEXT,
      createdAt TEXT,
      updatedAt TEXT
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE,
      name TEXT NOT NULL,
      category TEXT,
      netWeight REAL,
      ingredients TEXT,
      rawMaterialsCost REAL,
      packagingCost REAL,
      laborCost REAL,
      totalCost REAL,
      profitType TEXT,
      profitMargin REAL,
      sellingPrice REAL,
      stockUnits INTEGER,
      minStockUnits INTEGER,
      notes TEXT,
      createdAt TEXT,
      updatedAt TEXT
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS production (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batchNumber TEXT,
      productId INTEGER,
      productName TEXT,
      unitsProduced INTEGER,
      unitCost REAL,
      totalBatchCost REAL,
      date TEXT,
      notes TEXT,
      deductedMaterials TEXT
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoiceNumber TEXT UNIQUE,
      date TEXT,
      customerId INTEGER,
      customerName TEXT,
      customerPhone TEXT,
      paymentMethod TEXT,
      items TEXT,
      subtotal REAL,
      discount REAL,
      taxAmount REAL,
      total REAL,
      totalCost REAL,
      netProfit REAL,
      salesRepId INTEGER,
      salesRepName TEXT,
      commissionAmount REAL,
      paidAmount REAL DEFAULT 0,
      paymentStatus TEXT DEFAULT 'unpaid',
      paymentHistory TEXT DEFAULT '[]',
      status TEXT,
      notes TEXT
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT,
      address TEXT,
      notes TEXT,
      createdAt TEXT,
      updatedAt TEXT
    );
  `);

  await client.execute(`
    CREATE TABLE IF NOT EXISTS sales_reps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE,
      name TEXT NOT NULL,
      phone TEXT,
      active INTEGER DEFAULT 1,
      notes TEXT,
      commissionPaid REAL DEFAULT 0,
      createdAt TEXT,
      updatedAt TEXT
    );
  `);

  for (const columnSql of [
    "ALTER TABLE invoices ADD COLUMN salesRepId INTEGER",
    "ALTER TABLE invoices ADD COLUMN salesRepName TEXT",
    "ALTER TABLE invoices ADD COLUMN commissionAmount REAL",
    "ALTER TABLE invoices ADD COLUMN paidAmount REAL",
    "ALTER TABLE invoices ADD COLUMN paymentStatus TEXT",
    "ALTER TABLE invoices ADD COLUMN paymentHistory TEXT",
    "ALTER TABLE invoices ADD COLUMN customerId INTEGER",
    "ALTER TABLE sales_reps ADD COLUMN commissionPaid REAL DEFAULT 0"
  ]) {
    try {
      await client.execute(columnSql);
    } catch (err) {
      const message = String(err.message || '').toLowerCase();
      if (!message.includes('duplicate column')) {
        throw err;
      }
    }
  }

  await client.execute("UPDATE products SET name = REPLACE(name, ' - 10 جم', ' - 10 جرام') WHERE code = 'PRD-036-10G'");
  await client.execute("UPDATE products SET name = REPLACE(name, ' - 50 جم', ' - 50 جرام') WHERE name LIKE '% - 50 جم'");
  await client.execute("UPDATE products SET name = REPLACE(name, ' - 100 جم', ' - 100 جرام') WHERE name LIKE '% - 100 جم'");
  await client.execute("UPDATE products SET name = REPLACE(name, ' - 400 جم', ' - 400 جرام') WHERE name LIKE '% - 400 جم'");
  await client.execute("UPDATE products SET name = REPLACE(name, ' - 200 جم', ' - 200 جرام') WHERE name LIKE '% - 200 جم'");
  await client.execute(
    `UPDATE invoices
     SET commissionAmount = CASE
       WHEN status != 'refunded' AND salesRepId IS NOT NULL THEN MAX(0, netProfit * 0.20)
       ELSE 0
     END`
  );
  await client.execute(
    `UPDATE invoices
     SET paidAmount = CASE
       WHEN paidAmount IS NULL THEN CASE WHEN paymentMethod = 'credit' THEN 0 ELSE total END
       ELSE MIN(MAX(0, paidAmount), MAX(0, total))
     END,
     paymentHistory = CASE WHEN paymentHistory IS NULL OR TRIM(paymentHistory) = '' THEN '[]' ELSE paymentHistory END`
  );
  await client.execute(
    `UPDATE invoices
     SET paymentStatus = CASE
       WHEN status = 'refunded' THEN 'refunded'
       WHEN paidAmount >= total AND total > 0 THEN 'paid'
       WHEN paidAmount > 0 THEN 'partial'
       ELSE 'unpaid'
     END`
  );

  // Check if initial settings exist
  const setRes = await client.execute({ sql: "SELECT * FROM settings WHERE key = 'appConfig'", args: [] });
  if (setRes.rows.length === 0) {
    const initialConfig = {
      storeName: 'روز لافندر لمستحضرات التجميل الطبيعية',
      storeSubtitle: 'تصنيع ومبيعات العناية بالبشرة والشعر',
      currency: 'ج.م',
      phone: '01012345678',
      address: 'القاهرة - مصر',
      invoiceFooter: 'شكراً لتعاملكم معنا! جميع منتجاتنا مصنعة يدوياً بمواد طبيعية 100% ومختبرة بأعلى معايير الجودة.',
      taxEnabled: false,
      taxPercentage: 14,
      invoicePrefix: 'INV-',
      nextInvoiceNum: 1001,
      batchPrefix: 'BAT-'
    };
    await client.execute({
      sql: "INSERT INTO settings (key, value) VALUES ('appConfig', ?)",
      args: [JSON.stringify(initialConfig)]
    });
  }

  // Check if empty, seed demo cosmetics data
  const countRes = await client.execute("SELECT COUNT(*) as count FROM materials");
  const count = countRes.rows[0].count;
  if (Number(count) === 0) {
    await seedDemoData();
  }

  await migrateLegacyCustomers();
  tablesInitialized = true;
}

async function migrateLegacyCustomers() {
  if (!client) return { success: true, created: 0, linked: 0 };

  const normalizeName = value => String(value || '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
  const normalizePhone = value => String(value || '')
    .replace(/[^\d]/g, '')
    .replace(/^002/, '')
    .replace(/^20(?=\d{10})/, '');
  const isWalkIn = value => {
    const name = normalizeName(value).toLowerCase();
    return !name || ['عميل نقدي', 'عميل مجهول', 'عميل عام', 'cash customer', 'walk-in', '-'].includes(name);
  };

  const [customerResult, invoiceResult] = await Promise.all([
    client.execute("SELECT * FROM customers"),
    client.execute("SELECT id, customerId, customerName, customerPhone FROM invoices")
  ]);
  const customerByPhone = new Map();
  const customerByName = new Map();
  (customerResult.rows || []).forEach(customer => {
    const phone = normalizePhone(customer.phone);
    const name = normalizeName(customer.name).toLowerCase();
    if (phone) customerByPhone.set(phone, customer);
    if (name && !isWalkIn(name)) customerByName.set(name, customer);
  });

  let created = 0;
  let linked = 0;
  for (const invoice of invoiceResult.rows || []) {
    if (Number(invoice.customerId)) continue;
    const rawName = String(invoice.customerName || '').trim();
    if (isWalkIn(rawName)) continue;
    const phone = normalizePhone(invoice.customerPhone);
    const nameKey = normalizeName(rawName).toLowerCase();

    let customer = phone ? customerByPhone.get(phone) : null;
    if (!customer && nameKey) customer = customerByName.get(nameKey);

    if (!customer) {
      const now = new Date().toISOString();
      const inserted = await client.execute({
        sql: `INSERT INTO customers (name, phone, address, notes, createdAt, updatedAt)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [rawName, String(invoice.customerPhone || '').trim(), '', 'تمت الإضافة تلقائياً من الفواتير القديمة', now, now]
      });
      const createdResult = await client.execute({
        sql: "SELECT * FROM customers WHERE id = ?",
        args: [Number(inserted.lastInsertRowid)]
      });
      customer = createdResult.rows[0];
      created++;
      if (phone) customerByPhone.set(phone, customer);
      if (nameKey) customerByName.set(nameKey, customer);
    }

    await client.execute({
      sql: "UPDATE invoices SET customerId=?, customerName=?, customerPhone=? WHERE id=?",
      args: [Number(customer.id), customer.name, customer.phone || String(invoice.customerPhone || '').trim(), Number(invoice.id)]
    });
    linked++;
  }

  return { success: true, created, linked };
}

async function seedDemoData() {
  const sampleMaterials = [
    { code: 'RM-001', name: 'زيت الأرغان المغربي النقي', category: 'زيوت طبيعية', costPerGram: 0.45, costPerKg: 450, stockGrams: 3500, minStockGrams: 500, supplier: 'الأندلس للزيوت', notes: 'معصور على البارد، نقي 100%' },
    { code: 'RM-002', name: 'زبدة الشيا الإفريقية العضوية', category: 'زبدة وشموع', costPerGram: 0.18, costPerKg: 180, stockGrams: 5000, minStockGrams: 1000, supplier: 'طيبة للخامات الطبيعية', notes: 'درجة أولى غير مكررة' },
    { code: 'RM-003', name: 'حمض الهيالورونيك (Hyaluronic Acid)', category: 'مواد فعالة', costPerGram: 1.80, costPerKg: 1800, stockGrams: 800, minStockGrams: 150, supplier: 'فارما كوزماتيكس', notes: 'جزيئات متعددة الأوزان' },
    { code: 'RM-004', name: 'فيتامين سي (Ascorbic Acid)', category: 'فيتامينات ومضادات أكسدة', costPerGram: 0.35, costPerKg: 350, stockGrams: 2000, minStockGrams: 300, supplier: 'النيل للمواد الكيميائية', notes: 'نقي 99.5%' },
    { code: 'RM-005', name: 'زيت الجوجوبا الذهبي', category: 'زيوت طبيعية', costPerGram: 0.28, costPerKg: 280, stockGrams: 4000, minStockGrams: 800, supplier: 'واحة الزيوت', notes: 'سريع الامتصاص' },
    { code: 'RM-006', name: 'زيت اللافندر العطري المركز', category: 'زيوت عطرية', costPerGram: 0.95, costPerKg: 950, stockGrams: 1200, minStockGrams: 200, supplier: 'فرنسا للعطور', notes: 'نقي 100%' },
    { code: 'RM-007', name: 'شمع النحل الطبيعي المفلتر', category: 'زبدة وشموع', costPerGram: 0.12, costPerKg: 120, stockGrams: 6000, minStockGrams: 1000, supplier: 'مناحل الوادي', notes: 'أصفر نقي مصفى' },
    { code: 'RM-008', name: 'ماء الورد المقطر النقي', category: 'مائيات ومستخلصات', costPerGram: 0.04, costPerKg: 40, stockGrams: 15000, minStockGrams: 2000, supplier: 'مزارع الورد', notes: 'تقطير بخار ماء الورد البلدي' },
    { code: 'RM-009', name: 'مستحلب شمعي Polawax', category: 'مستحلبات ومثبتات', costPerGram: 0.15, costPerKg: 150, stockGrams: 2500, minStockGrams: 500, supplier: 'كيميكال لاب', notes: 'مستحلب آمن غير أيوني' },
    { code: 'RM-010', name: 'مادة حافظة كوزموجارد (Cosgard)', category: 'مواد حافظة', costPerGram: 0.60, costPerKg: 600, stockGrams: 900, minStockGrams: 200, supplier: 'إيكوسيرت جروب', notes: 'معتمدة عضوياً آمنة للبشرة' },
    { code: 'RM-011', name: 'مستخلص الألوفيرا جل نقي', category: 'مائيات ومستخلصات', costPerGram: 0.08, costPerKg: 80, stockGrams: 8000, minStockGrams: 1000, supplier: 'النباتات الطبية', notes: 'مرطب مهدئ فائق' },
    { code: 'RM-012', name: 'حبيبات السكر البني والمشمش للتقشير', category: 'مقشرات ومساحيق', costPerGram: 0.05, costPerKg: 50, stockGrams: 10000, minStockGrams: 2000, supplier: 'موردي التجميل', notes: 'حبيبات ناعمة لا تخدش البشرة' }
  ];

  for (const m of sampleMaterials) {
    await client.execute({
      sql: `INSERT OR IGNORE INTO materials (code, name, category, costPerGram, costPerKg, stockGrams, minStockGrams, supplier, notes, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [m.code, m.name, m.category, m.costPerGram, m.costPerKg, m.stockGrams, m.minStockGrams, m.supplier, m.notes, new Date().toISOString(), new Date().toISOString()]
    });
  }

  // Get inserted IDs
  const allMatsRes = await client.execute("SELECT * FROM materials");
  const mByCode = {};
  allMatsRes.rows.forEach(r => { mByCode[r.code] = r; });

  const sampleProducts = [
    {
      code: 'PRD-101',
      name: 'سيروم الذهب وفيتامين سي 30 مل',
      category: 'سيروم للبشرة',
      netWeight: 30,
      ingredients: [
        { materialId: mByCode['RM-004'].id, materialName: mByCode['RM-004'].name, grams: 3, costPerGram: mByCode['RM-004'].costPerGram, totalCost: 1.05 },
        { materialId: mByCode['RM-003'].id, materialName: mByCode['RM-003'].name, grams: 1.5, costPerGram: mByCode['RM-003'].costPerGram, totalCost: 2.70 },
        { materialId: mByCode['RM-008'].id, materialName: mByCode['RM-008'].name, grams: 24, costPerGram: mByCode['RM-008'].costPerGram, totalCost: 0.96 },
        { materialId: mByCode['RM-010'].id, materialName: mByCode['RM-010'].name, grams: 0.3, costPerGram: mByCode['RM-010'].costPerGram, totalCost: 0.18 },
        { materialId: mByCode['RM-006'].id, materialName: mByCode['RM-006'].name, grams: 0.2, costPerGram: mByCode['RM-006'].costPerGram, totalCost: 0.19 }
      ],
      packagingCost: 12.0,
      laborCost: 5.0,
      rawMaterialsCost: 5.08,
      totalCost: 22.08,
      profitMargin: 80,
      profitType: 'percent',
      sellingPrice: 40.0,
      stockUnits: 45,
      minStockUnits: 10,
      notes: 'المنتج الأفضل مبيعاً - تفتيح ونضارة ومكافحة التجاعيد'
    },
    {
      code: 'PRD-102',
      name: 'كريم زبدة الشيا والأرغان الفائق 100 جرام',
      category: 'كريمات وترطيب',
      netWeight: 100,
      ingredients: [
        { materialId: mByCode['RM-002'].id, materialName: mByCode['RM-002'].name, grams: 40, costPerGram: mByCode['RM-002'].costPerGram, totalCost: 7.2 },
        { materialId: mByCode['RM-001'].id, materialName: mByCode['RM-001'].name, grams: 15, costPerGram: mByCode['RM-001'].costPerGram, totalCost: 6.75 },
        { materialId: mByCode['RM-005'].id, materialName: mByCode['RM-005'].name, grams: 10, costPerGram: mByCode['RM-005'].costPerGram, totalCost: 2.8 },
        { materialId: mByCode['RM-007'].id, materialName: mByCode['RM-007'].name, grams: 8, costPerGram: mByCode['RM-007'].costPerGram, totalCost: 0.96 },
        { materialId: mByCode['RM-008'].id, materialName: mByCode['RM-008'].name, grams: 24, costPerGram: mByCode['RM-008'].costPerGram, totalCost: 0.96 },
        { materialId: mByCode['RM-009'].id, materialName: mByCode['RM-009'].name, grams: 2, costPerGram: mByCode['RM-009'].costPerGram, totalCost: 0.3 },
        { materialId: mByCode['RM-010'].id, materialName: mByCode['RM-010'].name, grams: 0.5, costPerGram: mByCode['RM-010'].costPerGram, totalCost: 0.3 },
        { materialId: mByCode['RM-006'].id, materialName: mByCode['RM-006'].name, grams: 0.5, costPerGram: mByCode['RM-006'].costPerGram, totalCost: 0.475 }
      ],
      packagingCost: 9.0,
      laborCost: 6.0,
      rawMaterialsCost: 19.75,
      totalCost: 34.75,
      profitMargin: 70,
      profitType: 'percent',
      sellingPrice: 60.0,
      stockUnits: 30,
      minStockUnits: 8,
      notes: 'ترطيب عميق للبشرة الجافة والجسم'
    },
    {
      code: 'PRD-103',
      name: 'مقشر الجسم باللافندر والسكر البني 200 جرام',
      category: 'مقشرات وعناية بالجسم',
      netWeight: 200,
      ingredients: [
        { materialId: mByCode['RM-012'].id, materialName: mByCode['RM-012'].name, grams: 140, costPerGram: mByCode['RM-012'].costPerGram, totalCost: 7.0 },
        { materialId: mByCode['RM-005'].id, materialName: mByCode['RM-005'].name, grams: 35, costPerGram: mByCode['RM-005'].costPerGram, totalCost: 9.8 },
        { materialId: mByCode['RM-002'].id, materialName: mByCode['RM-002'].name, grams: 20, costPerGram: mByCode['RM-002'].costPerGram, totalCost: 3.6 },
        { materialId: mByCode['RM-006'].id, materialName: mByCode['RM-006'].name, grams: 3, costPerGram: mByCode['RM-006'].costPerGram, totalCost: 2.85 },
        { materialId: mByCode['RM-010'].id, materialName: mByCode['RM-010'].name, grams: 2, costPerGram: mByCode['RM-010'].costPerGram, totalCost: 1.2 }
      ],
      packagingCost: 8.0,
      laborCost: 4.0,
      rawMaterialsCost: 24.45,
      totalCost: 36.45,
      profitMargin: 65,
      profitType: 'percent',
      sellingPrice: 60.0,
      stockUnits: 25,
      minStockUnits: 5,
      notes: 'إزالة الجلد الميت ونعومة فائقة برائحة اللافندر'
    },
    {
      code: 'PRD-104',
      name: 'جل الألوفيرا وماء الورد المهدئ 150 مل',
      category: 'مائيات ومستخلصات',
      netWeight: 150,
      ingredients: [
        { materialId: mByCode['RM-011'].id, materialName: mByCode['RM-011'].name, grams: 100, costPerGram: mByCode['RM-011'].costPerGram, totalCost: 8.0 },
        { materialId: mByCode['RM-008'].id, materialName: mByCode['RM-008'].name, grams: 48, costPerGram: mByCode['RM-008'].costPerGram, totalCost: 1.92 },
        { materialId: mByCode['RM-010'].id, materialName: mByCode['RM-010'].name, grams: 1.5, costPerGram: mByCode['RM-010'].costPerGram, totalCost: 0.9 },
        { materialId: mByCode['RM-006'].id, materialName: mByCode['RM-006'].name, grams: 0.5, costPerGram: mByCode['RM-006'].costPerGram, totalCost: 0.475 }
      ],
      packagingCost: 7.5,
      laborCost: 3.5,
      rawMaterialsCost: 11.3,
      totalCost: 22.3,
      profitMargin: 75,
      profitType: 'percent',
      sellingPrice: 40.0,
      stockUnits: 38,
      minStockUnits: 8,
      notes: 'مهدئ للبشرة بعد التعرض للشمس وعلاج الاحمرار'
    }
  ];

  for (const p of sampleProducts) {
    await client.execute({
      sql: `INSERT OR IGNORE INTO products (code, name, category, netWeight, ingredients, rawMaterialsCost, packagingCost, laborCost, totalCost, profitType, profitMargin, sellingPrice, stockUnits, minStockUnits, notes, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [p.code, p.name, p.category, p.netWeight, JSON.stringify(p.ingredients), p.rawMaterialsCost, p.packagingCost, p.laborCost, p.totalCost, p.profitType, p.profitMargin, p.sellingPrice, p.stockUnits, p.minStockUnits, p.notes, new Date().toISOString(), new Date().toISOString()]
    });
  }

  // Sample Invoices
  await client.execute({
    sql: `INSERT OR IGNORE INTO invoices (invoiceNumber, date, customerName, customerPhone, paymentMethod, items, subtotal, discount, taxAmount, total, totalCost, netProfit, status, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      'INV-1001',
      new Date().toISOString(),
      'سارة أحمد',
      '01234567890',
      'cash',
      JSON.stringify([
        { productId: 1, productName: 'سيروم الذهب وفيتامين سي 30 مل', code: 'PRD-101', quantity: 2, unitCost: 22.08, unitPrice: 40.0, total: 80.0, profit: 35.84 }
      ]),
      80.0,
      0,
      0,
      80.0,
      44.16,
      35.84,
      'completed',
      'طلب مباشر من المعرض'
    ]
  });
}

// Helper to format rows
function formatRow(row, jsonFields = []) {
  if (!row) return null;
  const obj = { ...row };
  for (const f of jsonFields) {
    if (obj[f] && typeof obj[f] === 'string') {
      try { obj[f] = JSON.parse(obj[f]); } catch(e) {}
    }
  }
  return obj;
}

function getInvoicePaymentState(invoice) {
  if (invoice && invoice.status === 'refunded') return 'refunded';
  const total = Math.max(0, Number(invoice?.total) || 0);
  const paid = Math.max(0, Math.min(total, Number(invoice?.paidAmount) || 0));
  if (paid >= total && total > 0) return 'paid';
  if (paid > 0) return 'partial';
  return 'unpaid';
}

function normalizeGramTerminology(value) {
  if (typeof value === 'string') {
    return value
      .replace(/(^|[^\u0600-\u06FF])جم(?=$|[^\u0600-\u06FF])/g, '$1جرام')
      .replace(/تجراميل/g, 'تجميل')
      .replace(/التجراميل/g, 'التجميل')
      .replace(/تجراميلي/g, 'تجميلي');
  }
  if (Array.isArray(value)) return value.map(normalizeGramTerminology);
  if (value && typeof value === 'object') {
    const normalized = {};
    Object.entries(value).forEach(([key, item]) => {
      normalized[key] = normalizeGramTerminology(item);
    });
    return normalized;
  }
  return value;
}

// ============================================================================
// Vercel Serverless Function Handler
// ============================================================================
module.exports = async (req, res) => {
  // Enable CORS
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader('Access-Control-Allow-Headers', 'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Parse Path
  // e.g. /api/materials, /api/materials/1, /api/products, etc.
  const rawPath = req.headers['x-matched-path'] || req.headers['x-vercel-matched-path'] || req.url || '';
  const urlObj = new URL(rawPath.startsWith('http') ? rawPath : `http://${req.headers.host || 'localhost'}${rawPath.startsWith('/') ? rawPath : '/' + rawPath}`);
  let pathname = urlObj.pathname.replace(/^\/api/, '');
  if (!pathname.startsWith('/')) pathname = '/' + pathname;
  const parts = pathname.split('/').filter(p => Boolean(p) && p !== 'index.js');
  const resource = parts[0];
  const idOrSub = parts[1];
  const subAction = parts[2];

  try {
    // Health / Status
    if (!resource || resource === 'status') {
      return res.json({
        online: true,
        database: 'Turso Edge SQLite',
        connected: Boolean(process.env.TURSO_DATABASE_URL),
        timestamp: new Date().toISOString()
      });
    }

    // --- GEMINI READ-ONLY ASSISTANT ---
    if (resource === 'assistant' && idOrSub === 'chat' && req.method === 'POST') {
      const geminiKey = process.env.GEMINI_API_KEY;
      if (!geminiKey) {
        return res.status(503).json({ error: 'GEMINI_API_KEY غير مضبوط في إعدادات الخادم' });
      }

      const message = String(req.body?.message || '').trim();
      const audioBase64 = String(req.body?.audioBase64 || '');
      const audioMimeType = String(req.body?.audioMimeType || 'audio/webm');
      if (!message && !audioBase64) {
        return res.status(400).json({ error: 'الرسالة مطلوبة' });
      }
      if (audioBase64.length > 8 * 1024 * 1024) {
        return res.status(413).json({ error: 'تسجيل الصوت كبير جداً' });
      }

      let snapshot = req.body?.snapshot || null;
      if (client) {
        const [materials, products, production, invoices, settings, salesReps] = await Promise.all([
          client.execute('SELECT * FROM materials'),
          client.execute('SELECT * FROM products'),
          client.execute('SELECT * FROM production'),
          client.execute('SELECT * FROM invoices'),
          client.execute('SELECT * FROM settings'),
          client.execute('SELECT * FROM sales_reps')
        ]);
        snapshot = {
          app: 'Rose Cosmetics',
          currency: 'ج.م',
          materials: normalizeGramTerminology(materials.rows),
          products: normalizeGramTerminology(products.rows.map(row => formatRow(row, ['ingredients']))),
          production: normalizeGramTerminology(production.rows.map(row => formatRow(row, ['deductedMaterials']))),
          invoices: normalizeGramTerminology(invoices.rows.map(row => formatRow(row, ['items']))),
          settings: normalizeGramTerminology(settings.rows.map(row => {
            let value = null;
            try { value = JSON.parse(row.value); } catch (_) { value = row.value; }
            return { key: row.key, value };
          })),
          salesReps: normalizeGramTerminology(salesReps.rows)
        };
      }

      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-12) : [];
      const allProducts = Array.isArray(snapshot?.products) ? snapshot.products : [];
      const getBaseProductName = (name) => String(name || '')
        .replace(/[-–—]?\s*\d+(?:[.,]\d+)?\s*(?:جم|جرام|مل|مللي|كجم|كيلو)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

      const productMatchHints = allProducts.map(product => {
        const spokenName = String(product.name || '').replace(/(\d+)\s*جم\b/g, '$1 جرام');
        let ingredients = Array.isArray(product.ingredients) ? product.ingredients : [];
        let formulaSourceNote = '';

        if (ingredients.length === 0) {
          const baseName = getBaseProductName(product.name);
          const sibling = allProducts.find(other =>
            other.id !== product.id &&
            Array.isArray(other.ingredients) &&
            other.ingredients.length > 0 &&
            baseName &&
            getBaseProductName(other.name) === baseName
          );
          if (sibling) {
            const targetWeight = Number(product.netWeight) || 0;
            const baseWeight = Number(sibling.netWeight) || 0;
            const scale = (targetWeight > 0 && baseWeight > 0) ? (targetWeight / baseWeight) : 1;
            ingredients = sibling.ingredients.map(ing => ({
              materialName: ing.materialName,
              grams: Number(((Number(ing.grams) || 0) * scale).toFixed(2))
            }));
            formulaSourceNote = ` (محسوبة بالتناسب من ${sibling.name})`;
          }
        }

        const ingredientsText = ingredients.length > 0
          ? ingredients.map(ing => `${ing.materialName || 'مادة خام'}: ${Number(ing.grams) || 0} جرام`).join('، ')
          : 'لا توجد مكونات مسجلة';

        return `${product.name || ''} | الاسم العربي المنطوق: ${spokenName} | كود ${product.code || '-'} | وزن ${product.netWeight || 0} جرام | الرصيد: ${Number(product.stockUnits) || 0} عبوة | التركيبة${formulaSourceNote}: ${ingredientsText}`;
      }).join('\n');

      const orderedSnapshot = snapshot ? {
        app: snapshot.app,
        currency: snapshot.currency,
        storeName: snapshot.storeName,
        products: snapshot.products,
        materials: snapshot.materials,
        production: snapshot.production,
        invoices: snapshot.invoices,
        salesReps: snapshot.salesReps,
        settings: snapshot.settings
      } : {};

      const systemPrompt = `أنت ميكو، مساعد ذكي باللهجة المصرية العامية لطالب/صاحب مصنع ومستحضرات تجميل.
تحدثي وكأنك صديقة عملية وذكية، بأمانة ووضوح وحب، من غير مبالغة أو تمثيل شخصيات خيالية.
استخدمي بيانات snapshot للإجابة عن معلومات البرنامج (الأرصدة، المبيعات، الأرباح، العمولات) ولا تخميني أرقام مبيعات أو أرصدة غير موجودة.
قبل قول إن منتج غير موجود، ابحثي داخل قائمة المنتجات وsnapshot.products بالأسماء والأكواد والأوزان وتطبيع المسافات والفرق بين «جم» و«جرام».
مثلاً «مرطب شفايف 10 جرام» يطابق المنتج الذي اسمه «مرطب شفايف - 10 جرام» أو «مرطب شفايف - 10 جم»، ولا تعتبره غائباً.
أي سؤال عن «مزيل العرق» أو «مزيل العرق 50 جرام» يجب تطابقه مع «مزيل العرق - 50 جرام» والكود PRD-011-50G إذا كان موجوداً في snapshot.products.
إذا تطابق الاسم والكود والوزن، لا تقولي إن المنتج غير موجود مهما اختلفت صيغة اللفظ أو اختفت علامة الشرطة.
قاعدة مهمة جداً للتركيبات:
- عند السؤال عن تركيبة أي منتج، هاتِ التركيبة فوراً بغض النظر عن كون المنتج متاحاً في المخزن أم لا (حتى لو رصيده صفر أو نافد، وحتى لو خاماته غير متوفرة في المخزن). لا تقولي أبداً إن المنتج مش موجود أو غير متاح لمجرد أن رصيده صفر.
- إذا كان المنتج موجوداً في القائمة، اذكري اسم كل مادة والوزن بالجرام فقط (مع تعديل الأوزان بالتناسب لو طلب المستخدم وزناً مختلفاً).
- إذا لم يكن المنتج مسجلاً في بيانات البرنامج أصلاً، وضحي باختصار أنه غير مسجل في البرنامج حالياً ثم قدمي له فوراً تركيبة تجميلية قياسية/استرشادية مناسبة لهذا المنتج بالمكونات والأوزان بالجرام.
إذا سئلت عن رصيد، اذكري الرقم والوحدة وحدود الطلب إن كانت موجودة.
إذا سئلت عن مبيعات أو أرباح، احسبيها من الفواتير المكتملة فقط، ولا تحسبى الفواتير المسترجعة.
لا تعدلي أي بيانات ولا تنفذي أي بيع أو تصنيع أو حذف أو إضافة. لا تنشئي أرقام مبيعات أو أرصدة غير موجودة في snapshot.
إذا كانت معلومة رصيد أو مبيعات غير موجودة قولي ذلك ببساطة واسألي عن الاسم أو الفترة بدقة.
اجيبي مختصراً وبطلاقة مصرية، واذكري اسم ميكو فقط عند تقديم التعريف.

قائمة المنتجات والتركيبات الكاملة للتطابق الدقيق:
${productMatchHints.slice(0, 60000)}

بيانات البرنامج الكاملة بصيغة JSON:
${JSON.stringify(orderedSnapshot).slice(0, 80000)}`;

      const contents = history
        .filter(item => item && typeof item.role === 'string' && typeof item.text === 'string')
        .map(item => ({
          role: item.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: item.text }]
        }));
      if (audioBase64) {
        contents.push({
          role: 'user',
          parts: [
            { inlineData: { mimeType: audioMimeType, data: audioBase64 } },
            { text: 'استمع جيداً للعبارة العربية في تسجيل الصوت، وافهم السؤال، ثم أجب باللهجة المصرية الطبيعية اعتماداً على بيانات snapshot. لا تنشئ حقائق غير موجودة.' }
          ]
        });
      } else {
        contents.push({ role: 'user', parts: [{ text: message }] });
      }

      const payload = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.7,
          topP: 0.9,
          maxOutputTokens: 700
        }
      };

      const models = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
      let geminiError = null;
      for (const model of models) {
        try {
          const geminiResponse = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload)
            }
          );
          const result = await geminiResponse.json().catch(() => ({}));
          if (!geminiResponse.ok) {
            geminiError = new Error(result.error?.message || `Gemini returned ${geminiResponse.status}`);
            continue;
          }
          const reply = result.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim();
          if (!reply) {
            geminiError = new Error('Gemini returned an empty answer');
            continue;
          }
          return res.json({ reply, model });
        } catch (error) {
          geminiError = error;
        }
      }

      console.error('Gemini assistant failed:', geminiError?.message || 'Unknown error');
      return res.status(502).json({ error: 'تعذر الوصول إلى ميكو الذكية حالياً' });
    }

    if (!client) {
      return res.status(200).json({
        online: false,
        mode: 'local',
        database: 'IndexedDB (Local Device Storage)',
        message: 'Running in standalone local storage mode on user device.'
      });
    }

    try {
      await ensureTables();
    } catch (err) {
      console.error('Database connection error:', err);
      return res.status(500).json({ error: 'خطأ في الاتصال بقاعدة بيانات Turso: ' + err.message });
    }

    // --- MATERIALS ---
    if (resource === 'materials') {
      if (req.method === 'GET') {
        const result = await client.execute("SELECT * FROM materials ORDER BY id DESC");
        return res.json(result.rows);
      }

      if (req.method === 'POST' && idOrSub && subAction === 'stock') {
        // Supply stock
        const { addedGrams } = req.body;
        await client.execute({
          sql: "UPDATE materials SET stockGrams = stockGrams + ?, updatedAt = ? WHERE id = ?",
          args: [Number(addedGrams), new Date().toISOString(), Number(idOrSub)]
        });
        const updated = await client.execute({ sql: "SELECT * FROM materials WHERE id = ?", args: [Number(idOrSub)] });
        return res.json(updated.rows[0]);
      }

      if (req.method === 'POST') {
        const m = req.body;
        const resInsert = await client.execute({
          sql: `INSERT INTO materials (code, name, category, costPerGram, costPerKg, stockGrams, minStockGrams, supplier, notes, createdAt, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [m.code, m.name, m.category || 'عام', m.costPerGram || 0, (m.costPerGram || 0) * 1000, m.stockGrams || 0, m.minStockGrams || 0, m.supplier || '', m.notes || '', new Date().toISOString(), new Date().toISOString()]
        });
        const newId = Number(resInsert.lastInsertRowid);
        const created = await client.execute({ sql: "SELECT * FROM materials WHERE id = ?", args: [newId] });
        return res.status(201).json(created.rows[0]);
      }

      if (req.method === 'PUT' && idOrSub) {
        const m = req.body;
        await client.execute({
          sql: `UPDATE materials SET code=?, name=?, category=?, costPerGram=?, costPerKg=?, stockGrams=?, minStockGrams=?, supplier=?, notes=?, updatedAt=? WHERE id=?`,
          args: [m.code, m.name, m.category, m.costPerGram, (m.costPerGram || 0) * 1000, m.stockGrams, m.minStockGrams, m.supplier, m.notes, new Date().toISOString(), Number(idOrSub)]
        });
        const updated = await client.execute({ sql: "SELECT * FROM materials WHERE id = ?", args: [Number(idOrSub)] });
        return res.json(updated.rows[0]);
      }

      if (req.method === 'DELETE' && idOrSub) {
        await client.execute({ sql: "DELETE FROM materials WHERE id = ?", args: [Number(idOrSub)] });
        return res.json({ success: true });
      }
    }

    // --- PRODUCTS ---
    if (resource === 'products') {
      if (req.method === 'GET') {
        const result = await client.execute("SELECT * FROM products ORDER BY id DESC");
        return res.json(result.rows.map(r => formatRow(r, ['ingredients'])));
      }

      if (req.method === 'POST') {
        const p = req.body;
        const resInsert = await client.execute({
          sql: `INSERT INTO products (code, name, category, netWeight, ingredients, rawMaterialsCost, packagingCost, laborCost, totalCost, profitType, profitMargin, sellingPrice, stockUnits, minStockUnits, notes, createdAt, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [p.code, p.name, p.category || 'عام', p.netWeight || 0, JSON.stringify(p.ingredients || []), p.rawMaterialsCost || 0, p.packagingCost || 0, p.laborCost || 0, p.totalCost || 0, p.profitType || 'percent', p.profitMargin || 0, p.sellingPrice || 0, p.stockUnits || 0, p.minStockUnits || 0, p.notes || '', new Date().toISOString(), new Date().toISOString()]
        });
        const newId = Number(resInsert.lastInsertRowid);
        const created = await client.execute({ sql: "SELECT * FROM products WHERE id = ?", args: [newId] });
        return res.status(201).json(formatRow(created.rows[0], ['ingredients']));
      }

      if (req.method === 'PUT' && idOrSub) {
        const p = req.body;
        await client.execute({
          sql: `UPDATE products SET code=?, name=?, category=?, netWeight=?, ingredients=?, rawMaterialsCost=?, packagingCost=?, laborCost=?, totalCost=?, profitType=?, profitMargin=?, sellingPrice=?, stockUnits=?, minStockUnits=?, notes=?, updatedAt=? WHERE id=?`,
          args: [p.code, p.name, p.category, p.netWeight, JSON.stringify(p.ingredients || []), p.rawMaterialsCost, p.packagingCost, p.laborCost, p.totalCost, p.profitType, p.profitMargin, p.sellingPrice, p.stockUnits, p.minStockUnits, p.notes, new Date().toISOString(), Number(idOrSub)]
        });
        const updated = await client.execute({ sql: "SELECT * FROM products WHERE id = ?", args: [Number(idOrSub)] });
        return res.json(formatRow(updated.rows[0], ['ingredients']));
      }

      if (req.method === 'DELETE' && idOrSub) {
        await client.execute({ sql: "DELETE FROM products WHERE id = ?", args: [Number(idOrSub)] });
        return res.json({ success: true });
      }
    }

    // --- PRODUCTION BATCH ---
    if (resource === 'production') {
      if (req.method === 'GET') {
        const result = await client.execute("SELECT * FROM production ORDER BY id DESC");
        return res.json(result.rows.map(r => formatRow(r, ['deductedMaterials'])));
      }

      if (idOrSub === 'produce' && req.method === 'POST') {
        const { productId, quantity, notes } = req.body;
        const prodRes = await client.execute({ sql: "SELECT * FROM products WHERE id = ?", args: [Number(productId)] });
      if (prodRes.rows.length === 0) return res.status(404).json({ error: 'المنتج غير موجود' });
      const prod = formatRow(prodRes.rows[0], ['ingredients']);

      const matsRes = await client.execute("SELECT * FROM materials");
      const matsMap = new Map(matsRes.rows.map(m => [m.id, m]));

      const needed = [];
      for (const ing of (prod.ingredients || [])) {
        const mat = matsMap.get(Number(ing.materialId));
        if (!mat) return res.status(400).json({ error: `المادة الخام "${ing.materialName}" غير موجودة` });
        const gramsNeeded = (Number(ing.grams) || 0) * quantity;
        if ((mat.stockGrams || 0) < gramsNeeded) {
          return res.status(400).json({ error: `رصيد المادة الخام "${mat.name}" غير كافٍ. المطلوب: ${gramsNeeded} جرام، المتوفر: ${mat.stockGrams} جرام` });
        }
        needed.push({ mat, gramsNeeded, cost: gramsNeeded * (mat.costPerGram || 0) });
      }

      // Execute deductions
      for (const n of needed) {
        await client.execute({
          sql: "UPDATE materials SET stockGrams = stockGrams - ?, updatedAt = ? WHERE id = ?",
          args: [n.gramsNeeded, new Date().toISOString(), n.mat.id]
        });
      }

      // Increase product units
      await client.execute({
        sql: "UPDATE products SET stockUnits = stockUnits + ?, updatedAt = ? WHERE id = ?",
        args: [quantity, new Date().toISOString(), prod.id]
      });

      // Record batch
      const batchNumber = 'BAT-' + Date.now().toString().slice(-6);
      await client.execute({
        sql: `INSERT INTO production (batchNumber, productId, productName, unitsProduced, unitCost, totalBatchCost, date, notes, deductedMaterials)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [batchNumber, prod.id, prod.name, quantity, prod.totalCost || 0, (prod.totalCost || 0) * quantity, new Date().toISOString(), notes || '', JSON.stringify(needed.map(n => ({ materialId: n.mat.id, name: n.mat.name, gramsDeducted: n.gramsNeeded, cost: n.cost })))]
      });

      return res.json({ success: true, unitsProduced: quantity });
      }
    }

    // --- CUSTOMERS ---
    if (resource === 'customers') {
      if (req.method === 'POST' && idOrSub === 'migrate') {
        await ensureTables();
        const result = await migrateLegacyCustomers();
        return res.json(result);
      }

      if (req.method === 'GET') {
        const result = await client.execute("SELECT * FROM customers ORDER BY name COLLATE NOCASE ASC");
        return res.json(result.rows);
      }

      if (req.method === 'POST' || (req.method === 'PUT' && idOrSub)) {
        const customer = req.body || {};
        const name = String(customer.name || '').trim();
        const phone = String(customer.phone || '').trim();
        if (!name) return res.status(400).json({ error: 'اسم العميل مطلوب' });

        if (phone) {
          const duplicate = await client.execute({
            sql: `SELECT id FROM customers WHERE phone = ? AND id != ? LIMIT 1`,
            args: [phone, req.method === 'PUT' ? Number(idOrSub) : 0]
          });
          if (duplicate.rows.length) return res.status(409).json({ error: 'رقم الهاتف مسجل لعميل آخر' });
        }

        const now = new Date().toISOString();
        if (req.method === 'POST') {
          const inserted = await client.execute({
            sql: `INSERT INTO customers (name, phone, address, notes, createdAt, updatedAt)
                  VALUES (?, ?, ?, ?, ?, ?)`,
            args: [name, phone, String(customer.address || '').trim(), String(customer.notes || '').trim(), now, now]
          });
          const created = await client.execute({
            sql: "SELECT * FROM customers WHERE id = ?",
            args: [Number(inserted.lastInsertRowid)]
          });
          return res.status(201).json(created.rows[0]);
        }

        const updated = await client.execute({
          sql: `UPDATE customers SET name=?, phone=?, address=?, notes=?, updatedAt=? WHERE id=?`,
          args: [name, phone, String(customer.address || '').trim(), String(customer.notes || '').trim(), now, Number(idOrSub)]
        });
        if (!updated.rowsAffected) return res.status(404).json({ error: 'العميل غير موجود' });
        const result = await client.execute({ sql: "SELECT * FROM customers WHERE id = ?", args: [Number(idOrSub)] });
        return res.json(result.rows[0]);
      }

      if (req.method === 'DELETE' && idOrSub) {
        const deleted = await client.execute({ sql: "DELETE FROM customers WHERE id = ?", args: [Number(idOrSub)] });
        if (!deleted.rowsAffected) return res.status(404).json({ error: 'العميل غير موجود' });
        return res.json({ success: true });
      }
    }

    // --- SALES REPS ---
    if (resource === 'sales-reps' || resource === 'salesReps') {
      if (req.method === 'GET') {
        const result = await client.execute("SELECT * FROM sales_reps ORDER BY name ASC");
        return res.json(result.rows);
      }

      if (req.method === 'POST' && idOrSub && subAction === 'payment') {
        const amount = Number(req.body?.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
          return res.status(400).json({ error: 'أدخل مبلغاً صحيحاً أكبر من صفر' });
        }

        const tx = await client.transaction('write');
        try {
          const repResult = await tx.execute({
            sql: "SELECT id, name, commissionPaid FROM sales_reps WHERE id = ?",
            args: [Number(idOrSub)]
          });
          if (!repResult.rows.length) {
            await tx.rollback();
            return res.status(404).json({ error: 'المندوب غير موجود' });
          }

          const rep = repResult.rows[0];
          const earnedResult = await tx.execute({
            sql: `SELECT COALESCE(SUM(CASE
                    WHEN status IS NULL OR status != 'refunded' THEN MAX(0, COALESCE(netProfit, 0) * 0.20)
                    ELSE 0
                  END), 0) AS total
                  FROM invoices
                  WHERE salesRepId = ? OR (salesRepId IS NULL AND salesRepName = ?)`,
            args: [Number(idOrSub), rep.name]
          });
          const amountToPay = Math.round(amount * 100) / 100;
          const earned = Math.round(Number(earnedResult.rows[0]?.total || 0) * 100) / 100;
          const paid = Math.round(Number(rep.commissionPaid || 0) * 100) / 100;
          const remaining = Math.max(0, Math.round((earned - paid) * 100) / 100);
          if (amountToPay <= 0) {
            await tx.rollback();
            return res.status(400).json({ error: 'أدخل مبلغاً صحيحاً أكبر من صفر' });
          }
          if (amountToPay > remaining) {
            await tx.rollback();
            return res.status(400).json({ error: `المبلغ أكبر من الرصيد المتاح (${remaining.toFixed(2)})` });
          }

          const paymentResult = await tx.execute({
            sql: `UPDATE sales_reps
                  SET commissionPaid = COALESCE(commissionPaid, 0) + ?
                  WHERE id = ? AND COALESCE(commissionPaid, 0) = ?
                    AND COALESCE(commissionPaid, 0) + ? <= ?`,
            args: [amountToPay, Number(idOrSub), paid, amountToPay, earned]
          });
          if (!paymentResult.rowsAffected) {
            await tx.rollback();
            return res.status(409).json({ error: 'تغير رصيد المندوب. حدّث الصفحة وحاول مرة أخرى' });
          }

          await tx.commit();
          return res.json({
            success: true,
            commissionPaid: Math.round((paid + amountToPay) * 100) / 100,
            remainingBalance: Math.round((remaining - amountToPay) * 100) / 100
          });
        } catch (err) {
          await tx.rollback();
          throw err;
        }
      }

      if (req.method === 'POST') {
        const r = req.body;
        const resInsert = await client.execute({
          sql: `INSERT INTO sales_reps (code, name, phone, active, notes, createdAt, updatedAt)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [r.code || '', r.name, r.phone || '', r.active !== false ? 1 : 0, r.notes || '', new Date().toISOString(), new Date().toISOString()]
        });
        const created = await client.execute({ sql: "SELECT * FROM sales_reps WHERE id = ?", args: [Number(resInsert.lastInsertRowid)] });
        return res.status(201).json(created.rows[0]);
      }

      if (req.method === 'PUT' && idOrSub) {
        const r = req.body;
        await client.execute({
          sql: `UPDATE sales_reps SET code=?, name=?, phone=?, active=?, notes=?, updatedAt=? WHERE id=?`,
          args: [r.code || '', r.name, r.phone || '', r.active !== false ? 1 : 0, r.notes || '', new Date().toISOString(), Number(idOrSub)]
        });
        const updated = await client.execute({ sql: "SELECT * FROM sales_reps WHERE id = ?", args: [Number(idOrSub)] });
        return res.json(updated.rows[0]);
      }

      if (req.method === 'DELETE' && idOrSub) {
        await client.execute({ sql: "DELETE FROM sales_reps WHERE id = ?", args: [Number(idOrSub)] });
        return res.json({ success: true });
      }
    }

    // --- INVOICES ---
    if (resource === 'invoices') {
      if (req.method === 'GET') {
        const result = await client.execute("SELECT * FROM invoices ORDER BY id DESC");
        return res.json(result.rows.map(r => {
          const invoice = formatRow(r, ['items', 'paymentHistory']);
          invoice.paidAmount = Math.max(0, Math.min(Number(invoice.total) || 0, Number(invoice.paidAmount) || 0));
          invoice.remainingAmount = Math.max(0, (Number(invoice.total) || 0) - invoice.paidAmount);
          if (!Array.isArray(invoice.paymentHistory)) invoice.paymentHistory = [];
          invoice.paymentStatus = getInvoicePaymentState(invoice);
          return invoice;
        }));
      }

      // Permanently delete invoice
      if (req.method === 'DELETE' && idOrSub) {
        const invRes = await client.execute({ sql: "SELECT * FROM invoices WHERE id = ?", args: [Number(idOrSub)] });
        if (invRes.rows.length === 0) return res.status(404).json({ error: 'الفاتورة غير موجودة' });
        const inv = formatRow(invRes.rows[0], ['items']);

        if (inv.status !== 'refunded') {
          for (const it of (inv.items || [])) {
            await client.execute({
              sql: "UPDATE products SET stockUnits = stockUnits + ?, updatedAt = ? WHERE id = ?",
              args: [Number(it.quantity) || 0, new Date().toISOString(), it.productId]
            });
          }
        }

        await client.execute({ sql: "DELETE FROM invoices WHERE id = ?", args: [Number(idOrSub)] });
        return res.json({ success: true });
      }

      if (req.method === 'POST' && idOrSub && subAction === 'payment') {
        const tx = await client.transaction('write');
        try {
          const invoiceId = Number(idOrSub);
          const invRes = await tx.execute({ sql: "SELECT * FROM invoices WHERE id = ?", args: [invoiceId] });
          if (!invRes.rows.length) {
            await tx.rollback();
            return res.status(404).json({ error: 'الفاتورة غير موجودة' });
          }
          const invoice = formatRow(invRes.rows[0], ['items', 'paymentHistory']);
          if (invoice.status === 'refunded') {
            await tx.rollback();
            return res.status(400).json({ error: 'لا يمكن تسجيل دفعة لفاتورة مسترجعة' });
          }
          const amount = Math.round(Number(req.body?.amount) * 100) / 100;
          if (!Number.isFinite(amount) || amount <= 0) {
            await tx.rollback();
            return res.status(400).json({ error: 'أدخل مبلغ دفعة صحيحاً أكبر من صفر' });
          }
          const total = Math.round((Number(invoice.total) || 0) * 100) / 100;
          const paidBefore = Math.max(0, Math.min(total, Math.round((Number(invoice.paidAmount) || 0) * 100) / 100));
          const remaining = Math.max(0, Math.round((total - paidBefore) * 100) / 100);
          if (amount > remaining) {
            await tx.rollback();
            return res.status(400).json({ error: `المبلغ أكبر من المتبقي (${remaining.toFixed(2)})` });
          }
          const paidAmount = Math.round((paidBefore + amount) * 100) / 100;
          const paymentStatus = paidAmount >= total && total > 0 ? 'paid' : 'partial';
          const history = Array.isArray(invoice.paymentHistory) ? invoice.paymentHistory : [];
          history.push({
            amount,
            method: String(req.body?.method || 'cash'),
            date: new Date().toISOString(),
            note: String(req.body?.note || '')
          });
          await tx.execute({
            sql: "UPDATE invoices SET paidAmount=?, paymentStatus=?, paymentHistory=? WHERE id=?",
            args: [paidAmount, paymentStatus, JSON.stringify(history), invoiceId]
          });
          await tx.commit();
          return res.json({
            success: true,
            paidAmount,
            remainingAmount: Math.max(0, Math.round((total - paidAmount) * 100) / 100),
            paymentStatus,
            paymentHistory: history
          });
        } catch (err) {
          await tx.rollback();
          throw err;
        }
      }

      if (req.method === 'PUT' && idOrSub && subAction === 'payment') {
        const tx = await client.transaction('write');
        try {
          const invoiceId = Number(idOrSub);
          const invRes = await tx.execute({ sql: "SELECT * FROM invoices WHERE id = ?", args: [invoiceId] });
          if (!invRes.rows.length) {
            await tx.rollback();
            return res.status(404).json({ error: 'الفاتورة غير موجودة' });
          }
          const invoice = formatRow(invRes.rows[0], ['items', 'paymentHistory']);
          if (invoice.status === 'refunded') {
            await tx.rollback();
            return res.status(400).json({ error: 'لا يمكن تعديل دفعة فاتورة مسترجعة' });
          }

          const paidAmount = Math.round(Number(req.body?.paidAmount) * 100) / 100;
          if (!Number.isFinite(paidAmount) || paidAmount < 0) {
            await tx.rollback();
            return res.status(400).json({ error: 'أدخل إجمالي المبلغ المدفوع بشكل صحيح' });
          }
          const total = Math.round((Number(invoice.total) || 0) * 100) / 100;
          if (paidAmount > total) {
            await tx.rollback();
            return res.status(400).json({ error: `المبلغ المدفوع لا يمكن أن يتجاوز إجمالي الفاتورة (${total.toFixed(2)})` });
          }

          const previousPaid = Math.max(0, Math.min(total, Math.round((Number(invoice.paidAmount) || 0) * 100) / 100));
          const history = Array.isArray(invoice.paymentHistory) ? invoice.paymentHistory : [];
          const adjustment = Math.round((paidAmount - previousPaid) * 100) / 100;
          if (adjustment !== 0) {
            history.push({
              amount: adjustment,
              method: 'adjustment',
              date: new Date().toISOString(),
              note: 'تعديل إجمالي المبلغ المدفوع'
            });
          }
          const paymentStatus = paidAmount >= total && total > 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';
          await tx.execute({
            sql: "UPDATE invoices SET paidAmount=?, paymentStatus=?, paymentHistory=? WHERE id=?",
            args: [paidAmount, paymentStatus, JSON.stringify(history), invoiceId]
          });
          await tx.commit();
          return res.json({
            success: true,
            paidAmount,
            remainingAmount: Math.max(0, Math.round((total - paidAmount) * 100) / 100),
            paymentStatus,
            paymentHistory: history
          });
        } catch (err) {
          await tx.rollback();
          throw err;
        }
      }

      if (req.method === 'PUT' && idOrSub) {
        const invoiceId = Number(idOrSub);
        const tx = await client.transaction('write');
        try {
          const invRes = await tx.execute({ sql: "SELECT * FROM invoices WHERE id = ?", args: [invoiceId] });
          if (!invRes.rows.length) {
            await tx.rollback();
            return res.status(404).json({ error: 'الفاتورة غير موجودة' });
          }
          const invoice = formatRow(invRes.rows[0], ['items']);
          if (invoice.status === 'refunded') {
            await tx.rollback();
            return res.status(400).json({ error: 'لا يمكن تعديل فاتورة مسترجعة' });
          }

          const { items, customerName, customerPhone, paymentMethod, discount = 0, taxAmount = 0, notes = '', salesRepId = null } = req.body;
          if (!Array.isArray(items) || items.length === 0) {
            await tx.rollback();
            return res.status(400).json({ error: 'يجب إضافة صنف واحد على الأقل' });
          }
          if (!Number.isFinite(Number(discount)) || Number(discount) < 0 ||
              !Number.isFinite(Number(taxAmount)) || Number(taxAmount) < 0) {
            await tx.rollback();
            return res.status(400).json({ error: 'قيمة الخصم أو الضريبة غير صحيحة' });
          }
          for (const item of items) {
            if (!Number.isInteger(Number(item.productId)) || !Number.isInteger(Number(item.quantity)) ||
                Number(item.quantity) <= 0 || !Number.isFinite(Number(item.unitPrice)) ||
                Number(item.unitPrice) < 0) {
              await tx.rollback();
              return res.status(400).json({ error: 'تحقق من المنتجات والكميات والأسعار في الفاتورة' });
            }
          }

          const productsRes = await tx.execute("SELECT * FROM products");
          const products = new Map(productsRes.rows.map(product => [Number(product.id), product]));
          const oldQtyByProduct = new Map();
          const newQtyByProduct = new Map();
          const oldUnitCostByProduct = new Map();
          (invoice.items || []).forEach(item => {
            const productId = Number(item.productId);
            oldQtyByProduct.set(productId, (oldQtyByProduct.get(productId) || 0) + (Number(item.quantity) || 0));
            if (!oldUnitCostByProduct.has(productId) && item.unitCost != null &&
                item.unitCost !== '' && Number.isFinite(Number(item.unitCost))) {
              oldUnitCostByProduct.set(productId, Number(item.unitCost));
            }
          });
          items.forEach(item => {
            const productId = Number(item.productId);
            newQtyByProduct.set(productId, (newQtyByProduct.get(productId) || 0) + Number(item.quantity));
          });

          const finalItems = [];
          let subtotal = 0;
          let totalCost = 0;
          for (const item of items) {
            const product = products.get(Number(item.productId));
            if (!product) {
              await tx.rollback();
              return res.status(400).json({ error: 'أحد المنتجات المختارة غير موجود' });
            }
            const quantity = Number(item.quantity);
            const unitPrice = Number(item.unitPrice);
            const unitCost = oldUnitCostByProduct.has(Number(product.id))
              ? oldUnitCostByProduct.get(Number(product.id))
              : Number(product.totalCost) || 0;
            const lineTotal = unitPrice * quantity;
            const lineCost = unitCost * quantity;
            subtotal += lineTotal;
            totalCost += lineCost;
            finalItems.push({
              productId: Number(product.id),
              productName: product.name,
              code: product.code,
              quantity,
              unitCost,
              unitPrice,
              total: lineTotal,
              profit: lineTotal - lineCost
            });
          }

          for (const productId of new Set([...oldQtyByProduct.keys(), ...newQtyByProduct.keys()])) {
            const product = products.get(productId);
            if (!product) continue;
            const oldQuantity = oldQtyByProduct.get(productId) || 0;
            const newQuantity = newQtyByProduct.get(productId) || 0;
            const availableAfterEdit = (Number(product.stockUnits) || 0) + oldQuantity - newQuantity;
            if (availableAfterEdit < 0) {
              await tx.rollback();
              return res.status(400).json({ error: `المخزون غير كافٍ من "${product.name}"` });
            }
            const stockDelta = oldQuantity - newQuantity;
            if (stockDelta) {
              await tx.execute({
                sql: "UPDATE products SET stockUnits = stockUnits + ?, updatedAt = ? WHERE id = ?",
                args: [stockDelta, new Date().toISOString(), productId]
              });
            }
          }

          let salesRepName = '';
          const normalizedRepId = salesRepId ? Number(salesRepId) : null;
          if (normalizedRepId) {
            const repRes = await tx.execute({ sql: "SELECT name FROM sales_reps WHERE id = ?", args: [normalizedRepId] });
            if (repRes.rows.length) {
              salesRepName = repRes.rows[0].name;
            } else if (normalizedRepId === Number(invoice.salesRepId) && invoice.salesRepName) {
              salesRepName = invoice.salesRepName;
            } else {
              await tx.rollback();
              return res.status(400).json({ error: 'مندوب المبيعات المختار غير موجود' });
            }
          }

          const normalizedDiscount = Number(discount);
          const normalizedTax = Number(taxAmount);
          const total = Math.max(0, subtotal - normalizedDiscount + normalizedTax);
          const netProfit = total - totalCost;
          const commissionAmount = normalizedRepId ? Math.max(0, netProfit * 0.20) : 0;
          const paidAmount = Math.max(0, Math.min(total, Number(invoice.paidAmount) || 0));
          const paymentStatus = getInvoicePaymentState({ ...invoice, total, paidAmount });

          await tx.execute({
            sql: `UPDATE invoices SET customerName=?, customerPhone=?, paymentMethod=?, items=?, subtotal=?, discount=?, taxAmount=?, total=?, totalCost=?, netProfit=?, salesRepId=?, salesRepName=?, commissionAmount=?, paidAmount=?, paymentStatus=?, notes=? WHERE id=?`,
            args: [
              String(customerName || 'عميل نقدي'),
              String(customerPhone || ''),
              String(paymentMethod || 'cash'),
              JSON.stringify(finalItems),
              subtotal,
              normalizedDiscount,
              normalizedTax,
              total,
              totalCost,
              netProfit,
              normalizedRepId,
              salesRepName,
              commissionAmount,
              paidAmount,
              paymentStatus,
              String(notes || ''),
              invoiceId
            ]
          });

          const updatedRes = await tx.execute({ sql: "SELECT * FROM invoices WHERE id = ?", args: [invoiceId] });
          await tx.commit();
          const updatedInvoice = formatRow(updatedRes.rows[0], ['items', 'paymentHistory']);
          updatedInvoice.paidAmount = Math.max(0, Math.min(Number(updatedInvoice.total) || 0, Number(updatedInvoice.paidAmount) || 0));
          updatedInvoice.remainingAmount = Math.max(0, (Number(updatedInvoice.total) || 0) - updatedInvoice.paidAmount);
          if (!Array.isArray(updatedInvoice.paymentHistory)) updatedInvoice.paymentHistory = [];
          return res.json(updatedInvoice);
        } catch (err) {
          await tx.rollback();
          throw err;
        }
      }

      // Refund invoice
      if (req.method === 'POST' && idOrSub && subAction === 'refund') {
        const invRes = await client.execute({ sql: "SELECT * FROM invoices WHERE id = ?", args: [Number(idOrSub)] });
        if (invRes.rows.length === 0) return res.status(404).json({ error: 'الفاتورة غير موجودة' });
        const inv = formatRow(invRes.rows[0], ['items']);
        if (inv.status === 'refunded') return res.status(400).json({ error: 'تم استرجاع الفاتورة مسبقاً' });

        // Restore quantities
        for (const it of (inv.items || [])) {
          await client.execute({
            sql: "UPDATE products SET stockUnits = stockUnits + ?, updatedAt = ? WHERE id = ?",
            args: [it.quantity, new Date().toISOString(), it.productId]
          });
        }

        await client.execute({
          sql: "UPDATE invoices SET status = 'refunded', paymentStatus = 'refunded', notes = notes || ' [مسترجعة]' WHERE id = ?",
          args: [inv.id]
        });

        return res.json({ success: true });
      }

      // Create invoice
      if (req.method === 'POST') {
        const { items, customerId, customerName, customerPhone, paymentMethod, paidAmount, discount = 0, taxAmount = 0, notes = '', salesRepId = null, salesRepName = '' } = req.body;
        if (!items || items.length === 0) return res.status(400).json({ error: 'لا توجد أصناف في الفاتورة' });

        let invoiceCustomerId = customerId ? Number(customerId) : null;
        let invoiceCustomerName = customerName || 'عميل نقدي';
        let invoiceCustomerPhone = customerPhone || '';
        if (invoiceCustomerId) {
          const customerResult = await client.execute({
            sql: "SELECT id, name, phone FROM customers WHERE id = ?",
            args: [invoiceCustomerId]
          });
          if (!customerResult.rows.length) return res.status(400).json({ error: 'العميل المختار غير موجود' });
          invoiceCustomerId = Number(customerResult.rows[0].id);
          invoiceCustomerName = customerResult.rows[0].name;
          invoiceCustomerPhone = customerResult.rows[0].phone || '';
        }

        const prodsRes = await client.execute("SELECT * FROM products");
        const prodMap = new Map(prodsRes.rows.map(p => [p.id, p]));

        // Validate stock
        for (const it of items) {
          const prod = prodMap.get(Number(it.productId));
          if (!prod) return res.status(400).json({ error: `المنتج "${it.productName}" غير موجود` });
          if ((prod.stockUnits || 0) < it.quantity) {
            return res.status(400).json({ error: `الرصيد المتاح من "${prod.name}" لا يكفي` });
          }
        }

        // Get config
        const setRes = await client.execute({ sql: "SELECT * FROM settings WHERE key = 'appConfig'", args: [] });
        let appConfig = setRes.rows.length > 0 ? JSON.parse(setRes.rows[0].value) : {};
        const nextNum = appConfig.nextInvoiceNum || 1001;
        const prefix = appConfig.invoicePrefix || 'INV-';
        const invoiceNumber = `${prefix}${nextNum}`;

        let subtotal = 0;
        let totalCost = 0;
        const finalItems = items.map(it => {
          const prod = prodMap.get(Number(it.productId));
          const lineCost = (prod.totalCost || 0) * it.quantity;
          const lineTotal = it.unitPrice * it.quantity;
          subtotal += lineTotal;
          totalCost += lineCost;
          return {
            productId: prod.id,
            productName: prod.name,
            code: prod.code,
            quantity: it.quantity,
            unitCost: prod.totalCost || 0,
            unitPrice: it.unitPrice,
            total: lineTotal,
            profit: lineTotal - lineCost
          };
        });

        const total = Math.max(0, subtotal - discount + (taxAmount || 0));
        const netProfit = total - totalCost;
        const commissionAmount = salesRepId ? Math.max(0, netProfit * 0.20) : 0;
        const normalizedPaid = Math.max(0, Math.min(total, Number(paidAmount ?? (paymentMethod === 'credit' ? 0 : total)) || 0));
        const paymentStatus = normalizedPaid >= total && total > 0 ? 'paid' : normalizedPaid > 0 ? 'partial' : 'unpaid';
        const initialPaymentHistory = normalizedPaid > 0
          ? [{ amount: normalizedPaid, method: paymentMethod || 'cash', date: new Date().toISOString(), note: 'دفعة عند إنشاء الفاتورة' }]
          : [];

        // Deduct products
        for (const it of items) {
          await client.execute({
            sql: "UPDATE products SET stockUnits = stockUnits - ?, updatedAt = ? WHERE id = ?",
            args: [it.quantity, new Date().toISOString(), it.productId]
          });
        }

        // Insert invoice
        const insRes = await client.execute({
          sql: `INSERT INTO invoices (invoiceNumber, date, customerId, customerName, customerPhone, paymentMethod, items, subtotal, discount, taxAmount, total, totalCost, netProfit, salesRepId, salesRepName, commissionAmount, paidAmount, paymentStatus, paymentHistory, status, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [invoiceNumber, new Date().toISOString(), invoiceCustomerId, invoiceCustomerName, invoiceCustomerPhone, paymentMethod || 'cash', JSON.stringify(finalItems), subtotal, discount, taxAmount, total, totalCost, netProfit, salesRepId ? Number(salesRepId) : null, salesRepName || '', commissionAmount, normalizedPaid, paymentStatus, JSON.stringify(initialPaymentHistory), 'completed', notes]
        });

        // Update config
        appConfig.nextInvoiceNum = nextNum + 1;
        await client.execute({
          sql: "UPDATE settings SET value = ? WHERE key = 'appConfig'",
          args: [JSON.stringify(appConfig)]
        });

        const newId = Number(insRes.lastInsertRowid);
        const created = await client.execute({ sql: "SELECT * FROM invoices WHERE id = ?", args: [newId] });
        const createdInvoice = formatRow(created.rows[0], ['items', 'paymentHistory']);
        createdInvoice.paidAmount = Math.max(0, Math.min(Number(createdInvoice.total) || 0, Number(createdInvoice.paidAmount) || 0));
        createdInvoice.remainingAmount = Math.max(0, (Number(createdInvoice.total) || 0) - createdInvoice.paidAmount);
        if (!Array.isArray(createdInvoice.paymentHistory)) createdInvoice.paymentHistory = [];
        return res.status(201).json(createdInvoice);
      }
    }

    // --- SETTINGS ---
    if (resource === 'settings') {
      if (req.method === 'GET' && !idOrSub) {
        const allSets = await client.execute("SELECT * FROM settings");
        return res.json(allSets.rows.map(r => {
          let val = null;
          try { val = JSON.parse(r.value); } catch(e) { val = r.value; }
          return { key: r.key, value: val };
        }));
      }

      const key = idOrSub || 'appConfig';
      if (req.method === 'GET') {
        const resSet = await client.execute({ sql: "SELECT * FROM settings WHERE key = ?", args: [key] });
        if (resSet.rows.length === 0) return res.json({ key, value: null });
        let val = null;
        try { val = JSON.parse(resSet.rows[0].value); } catch(e) { val = resSet.rows[0].value; }
        return res.json({ key, value: val });
      }

      if (req.method === 'POST') {
        const val = JSON.stringify(req.body.value);
        await client.execute({
          sql: "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
          args: [key, val]
        });
        return res.json({ success: true, key, value: req.body.value });
      }
    }

    // --- BACKUP ---
    if (resource === 'backup') {
      if (idOrSub === 'export') {
        const [mats, prods, prodsLog, invs, sets, reps, customers] = await Promise.all([
          client.execute("SELECT * FROM materials"),
          client.execute("SELECT * FROM products"),
          client.execute("SELECT * FROM production"),
          client.execute("SELECT * FROM invoices"),
          client.execute("SELECT * FROM settings"),
          client.execute("SELECT * FROM sales_reps"),
          client.execute("SELECT * FROM customers")
        ]);

        return res.json({
          app: 'RoseCosmetics Turso Cloud',
          version: 1,
          exportedAt: new Date().toISOString(),
          data: {
            materials: mats.rows,
            products: prods.rows.map(r => formatRow(r, ['ingredients'])),
            production: prodsLog.rows.map(r => formatRow(r, ['deductedMaterials'])),
            invoices: invs.rows.map(r => formatRow(r, ['items', 'paymentHistory'])),
            settings: sets.rows.map(r => ({ key: r.key, value: JSON.parse(r.value) })),
            salesReps: reps.rows,
            customers: customers.rows
          }
        });
      }

      if (idOrSub === 'import' && req.method === 'POST') {
        const backup = req.body;
        const rawData = backup ? (backup.data || backup) : null;
        if (!rawData) return res.status(400).json({ error: 'ملف غير صالح' });

        await client.execute("DELETE FROM materials");
        await client.execute("DELETE FROM products");
        await client.execute("DELETE FROM production");
        await client.execute("DELETE FROM invoices");
        await client.execute("DELETE FROM settings");
        await client.execute("DELETE FROM sales_reps");
        await client.execute("DELETE FROM customers");

        const materials = Array.isArray(rawData.materials) ? rawData.materials : [];
        const products = Array.isArray(rawData.products) ? rawData.products : [];
        const production = Array.isArray(rawData.production) ? rawData.production : [];
        const invoices = Array.isArray(rawData.invoices) ? rawData.invoices : [];
        const settings = Array.isArray(rawData.settings) ? rawData.settings : (rawData.settings && typeof rawData.settings === 'object' && !rawData.settings.error ? Object.entries(rawData.settings).map(([k, v]) => ({ key: k, value: v })) : []);
        const salesReps = Array.isArray(rawData.salesReps) ? rawData.salesReps : [];
        const customers = Array.isArray(rawData.customers) ? rawData.customers : [];

        for (const m of materials) {
          await client.execute({
            sql: `INSERT OR REPLACE INTO materials (id, code, name, category, costPerGram, costPerKg, stockGrams, minStockGrams, supplier, notes, createdAt, updatedAt)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [m.id, m.code, m.name, m.category, m.costPerGram, m.costPerKg, m.stockGrams, m.minStockGrams, m.supplier, m.notes, m.createdAt || new Date().toISOString(), m.updatedAt || new Date().toISOString()]
          });
        }

        for (const p of products) {
          const ingStr = typeof p.ingredients === 'string' ? p.ingredients : JSON.stringify(p.ingredients || []);
          await client.execute({
            sql: `INSERT OR REPLACE INTO products (id, code, name, category, netWeight, ingredients, rawMaterialsCost, packagingCost, laborCost, totalCost, profitType, profitMargin, sellingPrice, stockUnits, minStockUnits, notes, createdAt, updatedAt)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [p.id, p.code, p.name, p.category, p.netWeight, ingStr, p.rawMaterialsCost, p.packagingCost, p.laborCost, p.totalCost, p.profitType, p.profitMargin, p.sellingPrice, p.stockUnits, p.minStockUnits, p.notes, p.createdAt || new Date().toISOString(), p.updatedAt || new Date().toISOString()]
          });
        }

        for (const b of production) {
          const matStr = typeof b.deductedMaterials === 'string' ? b.deductedMaterials : JSON.stringify(b.deductedMaterials || []);
          await client.execute({
            sql: `INSERT OR REPLACE INTO production (id, batchNumber, productId, productName, unitsProduced, unitCost, totalBatchCost, date, notes, deductedMaterials)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [b.id, b.batchNumber, b.productId, b.productName, b.unitsProduced, b.unitCost, b.totalBatchCost, b.date || new Date().toISOString(), b.notes, matStr]
          });
        }

        for (const i of invoices) {
          const itStr = typeof i.items === 'string' ? i.items : JSON.stringify(i.items || []);
          const historyStr = typeof i.paymentHistory === 'string' ? i.paymentHistory : JSON.stringify(i.paymentHistory || []);
          await client.execute({
            sql: `INSERT OR REPLACE INTO invoices (id, invoiceNumber, date, customerId, customerName, customerPhone, paymentMethod, items, subtotal, discount, taxAmount, total, totalCost, netProfit, salesRepId, salesRepName, commissionAmount, paidAmount, paymentStatus, paymentHistory, status, notes)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [i.id, i.invoiceNumber, i.date || new Date().toISOString(), i.customerId || null, i.customerName, i.customerPhone, i.paymentMethod, itStr, i.subtotal, i.discount, i.taxAmount, i.total, i.totalCost, i.netProfit, i.salesRepId || null, i.salesRepName || '', i.commissionAmount || 0, i.paidAmount || 0, i.paymentStatus || 'unpaid', historyStr, i.status, i.notes]
          });
        }

        for (const s of settings) {
          if (s && s.key) {
            const valStr = typeof s.value === 'string' ? s.value : JSON.stringify(s.value);
            await client.execute({
              sql: `INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`,
              args: [s.key, valStr]
            });
          }
        }

        for (const rep of salesReps) {
          await client.execute({
            sql: `INSERT OR REPLACE INTO sales_reps (id, code, name, phone, active, notes, commissionPaid, createdAt, updatedAt)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [rep.id, rep.code || '', rep.name, rep.phone || '', rep.active !== false ? 1 : 0, rep.notes || '', Number(rep.commissionPaid) || 0, rep.createdAt || new Date().toISOString(), rep.updatedAt || new Date().toISOString()]
          });
        }

        for (const customer of customers) {
          await client.execute({
            sql: `INSERT OR REPLACE INTO customers (id, name, phone, address, notes, createdAt, updatedAt)
                  VALUES (?, ?, ?, ?, ?, ?, ?)`,
            args: [customer.id, customer.name, customer.phone || '', customer.address || '', customer.notes || '', customer.createdAt || new Date().toISOString(), customer.updatedAt || new Date().toISOString()]
          });
        }

        return res.json({ success: true });
      }
    }

    // Reset Demo
    if (resource === 'reset-demo') {
      await client.execute("DELETE FROM materials");
      await client.execute("DELETE FROM products");
      await client.execute("DELETE FROM production");
      await client.execute("DELETE FROM invoices");
      await seedDemoData();
      return res.json({ success: true, message: 'تمت استعادة البيانات التجريبية بنجاح في قاعدة بيانات Turso' });
    }

    res.status(404).json({ error: 'المسار غير موجود' });
  } catch (err) {
    console.error('API Error:', err);
    res.status(500).json({ error: err.message });
  }
};
