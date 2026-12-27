/**
 * RoseCosmetics - IndexedDB Storage Engine & Data Management
 * Manages materials, recipes, products, production batches, invoices, and settings.
 * Supports full offline capability, JSON Backup & Restore.
 */

const DB_NAME = 'RoseCosmeticsDB';
const DB_VERSION = 3;

class CosmeticsDB {
  constructor() {
    this.db = null;
    this.isReady = false;
    this.useApi = false;
    this.readyPromise = this.init();
  }

  async _ensureDb() {
    if (!this.isReady) {
      await this.readyPromise;
    }
    return this.useApi ? true : this.db;
  }

  normalizeGramTerminology(value) {
    if (typeof value === 'string') {
      return value.replace(/(^|[^\u0600-\u06FF])جم(?=$|[^\u0600-\u06FF])/g, '$1جرام');
    }
    if (Array.isArray(value)) {
      return value.map(item => this.normalizeGramTerminology(item));
    }
    if (value && typeof value === 'object') {
      const normalized = {};
      Object.entries(value).forEach(([key, item]) => {
        normalized[key] = this.normalizeGramTerminology(item);
      });
      return normalized;
    }
    return value;
  }

  async init() {
    // Check if hosted on an online server providing /api
    if (typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http')) {
      try {
        const res = await fetch('/api/status');
        if (res.ok) {
          const status = await res.json();
          if (status.online) {
            this.useApi = true;
            this.isReady = true;
            console.log('🌸 Connected to RoseCosmetics Cloud Server Database!');
            this.updateOnlineBadge(true);
            await this.migrateLegacyCustomers().catch(error => {
              console.warn('Legacy customer migration warning:', error);
            });
            return true;
          }
        }
      } catch (e) {
        console.log('Running in local/offline mode.');
      }
    }

    this.updateOnlineBadge(false);
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        // Raw Materials Store (المواد الخام)
        if (!db.objectStoreNames.contains('materials')) {
          const matStore = db.createObjectStore('materials', { keyPath: 'id', autoIncrement: true });
          matStore.createIndex('name', 'name', { unique: false });
          matStore.createIndex('code', 'code', { unique: true });
          matStore.createIndex('category', 'category', { unique: false });
        }

        // Finished Products & Formula (المنتجات والتراكيب)
        if (!db.objectStoreNames.contains('products')) {
          const prodStore = db.createObjectStore('products', { keyPath: 'id', autoIncrement: true });
          prodStore.createIndex('name', 'name', { unique: false });
          prodStore.createIndex('code', 'code', { unique: true });
          prodStore.createIndex('category', 'category', { unique: false });
        }

        // Production Batches (سجل تشغيلات الإنتاج والتصنيع)
        if (!db.objectStoreNames.contains('production')) {
          const batchStore = db.createObjectStore('production', { keyPath: 'id', autoIncrement: true });
          batchStore.createIndex('productId', 'productId', { unique: false });
          batchStore.createIndex('date', 'date', { unique: false });
        }

        // Invoices Store (الفواتير)
        if (!db.objectStoreNames.contains('invoices')) {
          const invStore = db.createObjectStore('invoices', { keyPath: 'id', autoIncrement: true });
          invStore.createIndex('invoiceNumber', 'invoiceNumber', { unique: true });
          invStore.createIndex('date', 'date', { unique: false });
          invStore.createIndex('customerName', 'customerName', { unique: false });
          invStore.createIndex('status', 'status', { unique: false });
        }

        // Settings & Meta Store (الإعدادات)
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }

        if (!db.objectStoreNames.contains('salesReps')) {
          const repStore = db.createObjectStore('salesReps', { keyPath: 'id', autoIncrement: true });
          repStore.createIndex('name', 'name', { unique: false });
          repStore.createIndex('phone', 'phone', { unique: false });
        }

        if (!db.objectStoreNames.contains('customers')) {
          const customerStore = db.createObjectStore('customers', { keyPath: 'id', autoIncrement: true });
          customerStore.createIndex('name', 'name', { unique: false });
          customerStore.createIndex('phone', 'phone', { unique: false });
        }
      };

      request.onsuccess = async (event) => {
        this.db = event.target.result;
        this.isReady = true;
        try {
          await this.ensureInitialSettings();
        } catch (e) {
          console.error('Error seeding initial settings:', e);
        }
        resolve(this.db);
      };

      request.onerror = (event) => {
        console.error('IndexedDB Error:', event.target.error);
        reject(event.target.error);
      };
    });
  }

  async ensureInitialSettings() {
    const existing = await this.getSetting('appConfig');
    if (!existing) {
      await this.setSetting('appConfig', {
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
      });
    }

    await this.migrateLegacyCustomers();

    if (!this.useApi) {
      const invoiceTx = this.db.transaction('invoices', 'readwrite');
      const invoiceStore = invoiceTx.objectStore('invoices');
      invoiceStore.getAll().onsuccess = event => {
        (event.target.result || []).forEach(invoice => {
          if (invoice.status === 'refunded') {
            invoice.commissionAmount = 0;
            invoice.paymentStatus = 'refunded';
          } else if (invoice.salesRepId) {
            invoice.commissionAmount = Math.max(0, (Number(invoice.netProfit) || 0) * 0.20);
          } else {
            invoice.commissionAmount = 0;
          }
          const total = Math.max(0, Number(invoice.total) || 0);
          if (invoice.paidAmount == null) {
            invoice.paidAmount = invoice.paymentMethod === 'credit' ? 0 : total;
          } else {
            invoice.paidAmount = Math.max(0, Math.min(total, Number(invoice.paidAmount) || 0));
          }
          if (!Array.isArray(invoice.paymentHistory)) invoice.paymentHistory = [];
          if (!invoice.paymentStatus) {
            invoice.paymentStatus = invoice.status === 'refunded'
              ? 'refunded'
              : invoice.paidAmount >= total && total > 0 ? 'paid'
              : invoice.paidAmount > 0 ? 'partial'
              : 'unpaid';
          }
          invoiceStore.put(invoice);
        });
      };
    }

    // If completely empty, seed demo data for cosmetics
    const materialsCount = await this.count('materials');
    const productsCount = await this.count('products');
    if (materialsCount === 0 || productsCount === 0) {
      await this.seedDemoData();
    }
  }

  updateOnlineBadge(isOnline) {
    setTimeout(() => {
      const badge = document.querySelector('.status-indicator span:last-child');
      const dot = document.querySelector('.status-dot');
      if (badge) {
        badge.textContent = isOnline ? 'متصل بالسيرفر السحابي (أونلاين) ☁️' : 'يعمل بدون إنترنت (محلي)';
      }
      if (dot && isOnline) {
        dot.style.background = '#38bdf8';
        dot.style.boxShadow = '0 0 8px #38bdf8';
      }
    }, 300);
  }

  async migrateLegacyCustomers() {
    await this._ensureDb();
    if (this.useApi) {
      const res = await fetch('/api/customers/migrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'تعذر ترحيل العملاء من الفواتير القديمة');
      return result;
    }

    const normalizeName = value => String(value || '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim();
    const normalizePhone = value => String(value || '').replace(/[^\d]/g, '').replace(/^002/, '').replace(/^20(?=\d{10})/, '');
    const isWalkIn = value => {
      const name = normalizeName(value).toLowerCase();
      return !name || ['عميل نقدي', 'عميل مجهول', 'عميل عام', 'cash customer', 'walk-in', '-'].includes(name);
    };

    const [customers, invoices] = await Promise.all([
      this.getAll('customers'),
      this.getAll('invoices')
    ]);
    const customerByPhone = new Map();
    const customerByName = new Map();
    let nextCustomerId = 1;
    (customers || []).forEach(customer => {
      const id = Number(customer.id) || 0;
      if (id >= nextCustomerId) nextCustomerId = id + 1;
      const phone = normalizePhone(customer.phone);
      const name = normalizeName(customer.name).toLowerCase();
      if (phone) customerByPhone.set(phone, customer);
      if (name && !isWalkIn(name)) customerByName.set(name, customer);
    });

    let created = 0;
    let linked = 0;
    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(['customers', 'invoices'], 'readwrite');
      const customerStore = tx.objectStore('customers');
      const invoiceStore = tx.objectStore('invoices');

      (invoices || []).forEach(invoice => {
        if (Number(invoice.customerId)) return;

        const rawName = String(invoice.customerName || '').trim();
        if (isWalkIn(rawName)) return;
        const phone = normalizePhone(invoice.customerPhone);
        const nameKey = normalizeName(rawName).toLowerCase();

        let customer = phone ? customerByPhone.get(phone) : null;
        if (!customer && nameKey) customer = customerByName.get(nameKey);

        if (!customer) {
          const now = new Date().toISOString();
          const id = nextCustomerId++;
          customer = {
            id,
            name: rawName,
            phone: String(invoice.customerPhone || '').trim(),
            address: '',
            notes: 'تمت الإضافة تلقائياً من الفواتير القديمة',
            createdAt: now,
            updatedAt: now
          };
          customerStore.put(customer);
          created++;
          if (phone) customerByPhone.set(phone, customer);
          if (nameKey) customerByName.set(nameKey, customer);
        }

        invoice.customerId = Number(customer.id);
        if (!String(invoice.customerPhone || '').trim() && customer.phone) {
          invoice.customerPhone = customer.phone;
        }
        invoice.customerName = customer.name;
        invoiceStore.put(invoice);
        linked++;
      });

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('تعذر ترحيل العملاء'));
    });

    return { success: true, created, linked };
  }

  // --- Generic Store Operations ---

  async getAll(storeName) {
    await this._ensureDb();
    if (this.useApi) {
      try {
        const res = await fetch(`/api/${storeName}`);
        const result = await res.json();
        return this.normalizeGramTerminology(result);
      } catch (e) {
        console.error(`API getAll ${storeName} error:`, e);
      }
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve(this.normalizeGramTerminology(req.result || []));
      req.onerror = () => reject(req.error);
    });
  }

  async getById(storeName, id) {
    await this._ensureDb();
    if (this.useApi) {
      const all = await this.getAll(storeName);
      return all.find(i => Number(i.id) === Number(id));
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.get(Number(id) || id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async add(storeName, item) {
    await this._ensureDb();
    if (this.useApi) {
      const res = await fetch(`/api/${storeName}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item)
      });
      return await res.json();
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.add(item);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async update(storeName, item) {
    await this._ensureDb();
    if (this.useApi) {
      const res = await fetch(`/api/${storeName}/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item)
      });
      return await res.json();
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.put(item);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async paySalesRep(id, amount) {
    await this._ensureDb();
    const normalizedAmount = Math.round(Number(amount) * 100) / 100;
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      throw new Error('أدخل مبلغاً صحيحاً أكبر من صفر');
    }

    if (this.useApi) {
      const res = await fetch(`/api/sales-reps/${id}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: normalizedAmount })
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'تعذر تسجيل صرف المبلغ');
      return result;
    }

    return new Promise((resolve, reject) => {
      try {
        const tx = this.db.transaction(['salesReps', 'invoices'], 'readwrite');
        const repRequest = tx.objectStore('salesReps').get(Number(id));
        const invoicesRequest = tx.objectStore('invoices').getAll();
        let rep;
        let invoices;
        let result;
        let loaded = 0;

        const processPayment = () => {
          loaded += 1;
          if (loaded !== 2) return;
          try {
            if (!rep) throw new Error('المندوب غير موجود');
            const earned = invoices.reduce((sum, invoice) => {
              const assigned = Number(invoice.salesRepId) === Number(rep.id) ||
                (!invoice.salesRepId && invoice.salesRepName === rep.name);
              if (!assigned || invoice.status === 'refunded') return sum;
              return sum + Math.max(0, (Number(invoice.netProfit) || 0) * 0.20);
            }, 0);
            const paid = Number(rep.commissionPaid) || 0;
            const remaining = Math.max(0, Math.round((earned - paid) * 100) / 100);
            if (normalizedAmount > remaining) {
              throw new Error(`المبلغ أكبر من الرصيد المتاح (${remaining.toFixed(2)})`);
            }

            rep.commissionPaid = Math.round((paid + normalizedAmount) * 100) / 100;
            tx.objectStore('salesReps').put(rep);
            result = {
              success: true,
              commissionPaid: rep.commissionPaid,
              remainingBalance: Math.round((remaining - normalizedAmount) * 100) / 100
            };
          } catch (err) {
            tx.abort();
            reject(err);
          }
        };

        repRequest.onsuccess = () => {
          rep = repRequest.result;
          processPayment();
        };
        invoicesRequest.onsuccess = () => {
          invoices = invoicesRequest.result || [];
          processPayment();
        };
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error || new Error('تعذر تسجيل صرف المبلغ'));
        tx.onabort = () => reject(tx.error || new Error('تعذر تسجيل صرف المبلغ'));
      } catch (err) {
        reject(err);
      }
    });
  }

  async delete(storeName, id) {
    await this._ensureDb();
    if (this.useApi) {
      const res = await fetch(`/api/${storeName}/${id}`, { method: 'DELETE' });
      return await res.json();
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.delete(Number(id) || id);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async count(storeName) {
    await this._ensureDb();
    if (this.useApi) {
      const all = await this.getAll(storeName);
      return all.length;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => reject(req.error);
    });
  }

  async clear(storeName) {
    await this._ensureDb();
    if (this.useApi) return true;
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.clear();
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  // --- Settings ---

  async getSetting(key) {
    await this._ensureDb();
    if (this.useApi) {
      try {
        const res = await fetch(`/api/settings/${key}`);
        const data = await res.json();
        return data.value;
      } catch (e) {
        console.error(`API getSetting ${key} error:`, e);
      }
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('settings', 'readonly');
      const store = tx.objectStore('settings');
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  }

  async setSetting(key, value) {
    await this._ensureDb();
    if (this.useApi) {
      await fetch(`/api/settings/${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value })
      });
      return true;
    }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('settings', 'readwrite');
      const store = tx.objectStore('settings');
      const req = store.put({ key, value });
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  // --- Production Logic: Batch Manufacture ---
  /**
   * Produce a batch of finished cosmetic products:
   * Deducts raw materials in grams from inventory,
   * Increases finished product units in stock,
   * Logs the production batch with ingredients and total cost.
   */
  async produceBatch(productId, unitsToProduce, notes = '') {
    await this._ensureDb();
    if (this.useApi) {
      const res = await fetch('/api/production/produce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, quantity: unitsToProduce, notes })
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'فشل تشغيل الدفعة');
      }
      return await res.json();
    }
    await this._ensureDb();
    const product = await this.getById('products', productId);
    if (!product) throw new Error('المنتج غير موجود');
    if (unitsToProduce <= 0) throw new Error('الكمية المراد إنتاجها يجب أن تكون أكبر من صفر');

    // 1. Check stock of all raw materials
    const materials = await this.getAll('materials');
    const materialsMap = new Map(materials.map(m => [m.id, m]));

    const neededMaterials = [];
    for (const ing of (product.ingredients || [])) {
      const mat = materialsMap.get(Number(ing.materialId));
      if (!mat) {
        throw new Error(`المادة الخام "${ing.materialName || '#' + ing.materialId}" غير موجودة في قاعدة البيانات`);
      }
      const totalGramsNeeded = (Number(ing.grams) || 0) * unitsToProduce;
      if (mat.stockGrams < totalGramsNeeded) {
        throw new Error(`رصيد المادة الخام "${mat.name}" غير كافٍ. المطلوب: ${totalGramsNeeded.toLocaleString()} جرام، المتاح حالياً: ${mat.stockGrams.toLocaleString()} جرام`);
      }
      neededMaterials.push({
        material: mat,
        gramsNeeded: totalGramsNeeded,
        costPerGram: mat.costPerGram || 0,
        totalCost: totalGramsNeeded * (mat.costPerGram || 0)
      });
    }

    // 2. Perform transaction to deduct materials and update product stock
    const tx = this.db.transaction(['materials', 'products', 'production', 'settings'], 'readwrite');
    const matStore = tx.objectStore('materials');
    const prodStore = tx.objectStore('products');
    const batchStore = tx.objectStore('production');

    // Deduct raw materials
    for (const item of neededMaterials) {
      item.material.stockGrams = Math.max(0, item.material.stockGrams - item.gramsNeeded);
      item.material.updatedAt = new Date().toISOString();
      matStore.put(item.material);
    }

    // Increase product units
    product.stockUnits = (product.stockUnits || 0) + unitsToProduce;
    product.updatedAt = new Date().toISOString();
    prodStore.put(product);

    // Create batch log
    const batchNumber = 'BAT-' + Date.now().toString().slice(-6);
    const batchRecord = {
      batchNumber,
      productId: product.id,
      productName: product.name,
      unitsProduced: unitsToProduce,
      unitCost: product.totalCost || 0,
      totalBatchCost: (product.totalCost || 0) * unitsToProduce,
      date: new Date().toISOString(),
      notes: notes || 'تشغيل إنتاج روتيني',
      deductedMaterials: neededMaterials.map(item => ({
        materialId: item.material.id,
        name: item.material.name,
        gramsDeducted: item.gramsNeeded,
        cost: item.totalCost
      }))
    };
    batchStore.add(batchRecord);

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve({ success: true, batchRecord });
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- Sales & Invoice Logic ---
  /**
   * Process a sales invoice:
   * Deducts finished products from stock,
   * Generates sequential invoice number,
   * Saves invoice.
   */
  async createInvoice(invoiceData) {
    await this._ensureDb();
    if (this.useApi) {
      const res = await fetch('/api/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(invoiceData)
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'فشلت عملية البيع');
      }
      return await res.json();
    }
    const { items, customerId = null, customerName, customerPhone, paymentMethod, paidAmount, discount = 0, taxAmount = 0, notes = '', salesRepId = null, salesRepName = '' } = invoiceData;

    if (!items || items.length === 0) {
      throw new Error('لا توجد أصناف في الفاتورة');
    }

    const products = await this.getAll('products');
    const productsMap = new Map(products.map(p => [p.id, p]));
    const customer = customerId ? await this.getById('customers', Number(customerId)) : null;
    if (customerId && !customer) throw new Error('العميل المختار غير موجود');

    // Validate stock
    for (const item of items) {
      const prod = productsMap.get(Number(item.productId));
      if (!prod) throw new Error(`المنتج "${item.productName}" غير موجود`);
      if ((prod.stockUnits || 0) < item.quantity) {
        throw new Error(`الكمية المتاحة من "${prod.name}" لا تكفي (${prod.stockUnits || 0} عبوة متاحة، المطلوب: ${item.quantity})`);
      }
    }

    // Config for invoice sequence
    const appConfig = (await this.getSetting('appConfig')) || {};
    const nextNum = appConfig.nextInvoiceNum || 1001;
    const prefix = appConfig.invoicePrefix || 'INV-';
    const invoiceNumber = `${prefix}${nextNum}`;

    let subtotal = 0;
    let totalCost = 0;
    const finalItems = items.map(it => {
      const prod = productsMap.get(Number(it.productId));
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
    const paymentHistory = normalizedPaid > 0
      ? [{ amount: normalizedPaid, method: paymentMethod || 'cash', date: new Date().toISOString(), note: 'دفعة عند إنشاء الفاتورة' }]
      : [];

    const invoiceRecord = {
      invoiceNumber,
      date: new Date().toISOString(),
      customerId: customer ? Number(customer.id) : null,
      customerName: customer ? customer.name : (customerName || 'عميل نقدي'),
      customerPhone: customer ? (customer.phone || '') : (customerPhone || ''),
      paymentMethod: paymentMethod || 'cash',
      items: finalItems,
      subtotal,
      discount,
      taxAmount,
      total,
      totalCost,
      netProfit,
      salesRepId: salesRepId ? Number(salesRepId) : null,
      salesRepName: salesRepName || '',
      commissionAmount,
      paidAmount: normalizedPaid,
      paymentStatus,
      paymentHistory,
      status: 'completed',
      notes
    };

    const tx = this.db.transaction(['products', 'invoices', 'settings'], 'readwrite');
    const prodStore = tx.objectStore('products');
    const invStore = tx.objectStore('invoices');
    const setStore = tx.objectStore('settings');

    // Deduct stock
    for (const it of items) {
      const prod = productsMap.get(Number(it.productId));
      prod.stockUnits = Math.max(0, (prod.stockUnits || 0) - it.quantity);
      prod.updatedAt = new Date().toISOString();
      prodStore.put(prod);
    }

    // Store invoice
    invStore.add(invoiceRecord);

    // Update config invoice counter
    appConfig.nextInvoiceNum = nextNum + 1;
    setStore.put({ key: 'appConfig', value: appConfig });

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(invoiceRecord);
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- Refund / Void Invoice ---
  async refundInvoice(invoiceId, reason = '') {
    await this._ensureDb();
    const invoice = await this.getById('invoices', invoiceId);
    if (!invoice) throw new Error('الفاتورة غير موجودة');
    if (invoice.status === 'refunded') throw new Error('تم استرجاع هذه الفاتورة مسبقاً');

    const tx = this.db.transaction(['products', 'invoices'], 'readwrite');
    const prodStore = tx.objectStore('products');
    const invStore = tx.objectStore('invoices');

    // Return quantities to stock
    for (const it of (invoice.items || [])) {
      const req = prodStore.get(it.productId);
      req.onsuccess = () => {
        const prod = req.result;
        if (prod) {
          prod.stockUnits = (prod.stockUnits || 0) + it.quantity;
          prodStore.put(prod);
        }
      };
    }

    invoice.status = 'refunded';
    invoice.paymentStatus = 'refunded';
    invoice.refundDate = new Date().toISOString();
    invoice.refundReason = reason || 'إرجاع بناءً على رغبة العميل';
    invStore.put(invoice);

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(invoice);
      tx.onerror = () => reject(tx.error);
    });
  }

  async updateInvoice(invoiceId, invoiceData) {
    await this._ensureDb();
    if (this.useApi) {
      const res = await fetch(`/api/invoices/${invoiceId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(invoiceData)
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'تعذر تعديل الفاتورة');
      }
      return await res.json();
    }

    const invoice = await this.getById('invoices', invoiceId);
    if (!invoice) throw new Error('الفاتورة غير موجودة');
    if (invoice.status === 'refunded') throw new Error('لا يمكن تعديل فاتورة مسترجعة');
    const { items, customerName, customerPhone, paymentMethod, discount = 0, taxAmount = 0, notes = '', salesRepId = null } = invoiceData;
    if (!Array.isArray(items) || items.length === 0) throw new Error('يجب إضافة صنف واحد على الأقل');
    if (!Number.isFinite(Number(discount)) || Number(discount) < 0 ||
        !Number.isFinite(Number(taxAmount)) || Number(taxAmount) < 0) {
      throw new Error('قيمة الخصم أو الضريبة غير صحيحة');
    }

    const products = await this.getAll('products');
    const productsMap = new Map(products.map(product => [Number(product.id), product]));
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

    let subtotal = 0;
    let totalCost = 0;
    const finalItems = items.map(item => {
      if (!Number.isInteger(Number(item.productId)) || !Number.isInteger(Number(item.quantity)) ||
          Number(item.quantity) <= 0 || !Number.isFinite(Number(item.unitPrice)) || Number(item.unitPrice) < 0) {
        throw new Error('تحقق من المنتجات والكميات والأسعار في الفاتورة');
      }
      const productId = Number(item.productId);
      const product = productsMap.get(productId);
      if (!product) throw new Error('أحد المنتجات المختارة غير موجود');
      const quantity = Number(item.quantity);
      const unitPrice = Number(item.unitPrice);
      const unitCost = oldUnitCostByProduct.has(productId)
        ? oldUnitCostByProduct.get(productId)
        : Number(product.totalCost) || 0;
      const lineTotal = unitPrice * quantity;
      const lineCost = unitCost * quantity;
      subtotal += lineTotal;
      totalCost += lineCost;
      newQtyByProduct.set(productId, (newQtyByProduct.get(productId) || 0) + quantity);
      return {
        productId,
        productName: product.name,
        code: product.code,
        quantity,
        unitCost,
        unitPrice,
        total: lineTotal,
        profit: lineTotal - lineCost
      };
    });

    let salesRepName = '';
    const normalizedRepId = salesRepId ? Number(salesRepId) : null;
    if (normalizedRepId) {
      const rep = await this.getById('salesReps', normalizedRepId);
      if (rep) salesRepName = rep.name;
      else if (normalizedRepId === Number(invoice.salesRepId) && invoice.salesRepName) salesRepName = invoice.salesRepName;
      else throw new Error('مندوب المبيعات المختار غير موجود');
    }

    const stockDeltas = new Map();
    for (const productId of new Set([...oldQtyByProduct.keys(), ...newQtyByProduct.keys()])) {
      const product = productsMap.get(productId);
      if (!product) continue;
      const oldQuantity = oldQtyByProduct.get(productId) || 0;
      const newQuantity = newQtyByProduct.get(productId) || 0;
      const stockDelta = oldQuantity - newQuantity;
      if ((Number(product.stockUnits) || 0) + stockDelta < 0) {
        throw new Error(`المخزون غير كافٍ من "${product.name}"`);
      }
      stockDeltas.set(productId, stockDelta);
    }

    const total = Math.max(0, subtotal - Number(discount) + Number(taxAmount));
    const netProfit = total - totalCost;
    const paidAmount = Math.max(0, Math.min(total, Number(invoice.paidAmount) || 0));
    const paymentStatus = invoice.status === 'refunded'
      ? 'refunded'
      : paidAmount >= total && total > 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';
    const updatedInvoice = {
      ...invoice,
      customerName: String(customerName || 'عميل نقدي'),
      customerPhone: String(customerPhone || ''),
      paymentMethod: String(paymentMethod || 'cash'),
      items: finalItems,
      subtotal,
      discount: Number(discount),
      taxAmount: Number(taxAmount),
      total,
      totalCost,
      netProfit,
      salesRepId: normalizedRepId,
      salesRepName,
      commissionAmount: normalizedRepId ? Math.max(0, netProfit * 0.20) : 0,
      paidAmount,
      paymentStatus,
      paymentHistory: Array.isArray(invoice.paymentHistory) ? invoice.paymentHistory : [],
      notes: String(notes || ''),
      updatedAt: this.nextInvoiceUpdatedAt(invoice.updatedAt)
    };

    const tx = this.db.transaction(['products', 'invoices'], 'readwrite');
    const productStore = tx.objectStore('products');
    const invoiceStore = tx.objectStore('invoices');
    let transactionError = null;
    const invoiceRequest = invoiceStore.get(Number(invoiceId) || invoiceId);
    invoiceRequest.onsuccess = () => {
      const currentInvoice = invoiceRequest.result;
      if (!currentInvoice || currentInvoice.status === 'refunded' ||
          currentInvoice.updatedAt !== invoice.updatedAt) {
        transactionError = new Error('تم تعديل الفاتورة في جلسة أخرى. أعد فتحها وحاول مجدداً');
        tx.abort();
      }
    };
    for (const productId of new Set([...stockDeltas.keys(), ...newQtyByProduct.keys()])) {
      const req = productStore.get(productId);
      req.onsuccess = () => {
        const product = req.result;
        if (!product) {
          if ((newQtyByProduct.get(productId) || 0) > 0) {
            transactionError = new Error('أحد المنتجات المختارة غير موجود');
            tx.abort();
          }
          return;
        }
        const stockDelta = stockDeltas.get(productId) || 0;
        const nextStock = (Number(product.stockUnits) || 0) + stockDelta;
        if (nextStock < 0) {
          transactionError = new Error(`المخزون غير كافٍ من "${product.name}"`);
          tx.abort();
          return;
        }
        if (stockDelta) {
          product.stockUnits = nextStock;
          product.updatedAt = new Date().toISOString();
          productStore.put(product);
        }
      };
    }
    invoiceStore.put(updatedInvoice);

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(updatedInvoice);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(transactionError || tx.error || new Error('فشل حفظ تعديل الفاتورة'));
    });
  }

  nextInvoiceUpdatedAt(previousValue) {
    const previousTime = Date.parse(previousValue || '');
    return new Date(Math.max(Date.now(), Number.isFinite(previousTime) ? previousTime + 1 : 0)).toISOString();
  }

  async recordInvoicePayment(invoiceId, amount, method = 'cash', note = '') {
    await this._ensureDb();
    const normalizedAmount = Math.round(Number(amount) * 100) / 100;
    if (!Number.isFinite(normalizedAmount) || normalizedAmount <= 0) {
      throw new Error('أدخل مبلغ دفعة صحيحاً أكبر من صفر');
    }

    if (this.useApi) {
      const res = await fetch(`/api/invoices/${invoiceId}/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: normalizedAmount, method, note })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'تعذر تسجيل دفعة الفاتورة');
      return result;
    }

    const invoice = await this.getById('invoices', invoiceId);
    if (!invoice) throw new Error('الفاتورة غير موجودة');
    if (invoice.status === 'refunded') throw new Error('لا يمكن تسجيل دفعة لفاتورة مسترجعة');
    const total = Math.round((Number(invoice.total) || 0) * 100) / 100;
    const paidBefore = Math.max(0, Math.min(total, Math.round((Number(invoice.paidAmount) || 0) * 100) / 100));
    const remaining = Math.max(0, Math.round((total - paidBefore) * 100) / 100);
    if (normalizedAmount > remaining) throw new Error(`المبلغ أكبر من المتبقي (${remaining.toFixed(2)})`);

    const paidAmount = Math.round((paidBefore + normalizedAmount) * 100) / 100;
    const paymentHistory = Array.isArray(invoice.paymentHistory) ? [...invoice.paymentHistory] : [];
    paymentHistory.push({
      amount: normalizedAmount,
      method: String(method || 'cash'),
      date: new Date().toISOString(),
      note: String(note || '')
    });
    const updatedInvoice = {
      ...invoice,
      paidAmount,
      paymentStatus: paidAmount >= total && total > 0 ? 'paid' : 'partial',
      paymentHistory
    };
    await this.update('invoices', updatedInvoice);
    return {
      success: true,
      paidAmount,
      remainingAmount: Math.max(0, Math.round((total - paidAmount) * 100) / 100),
      paymentStatus: updatedInvoice.paymentStatus,
      paymentHistory
    };
  }

  async setInvoicePaidAmount(invoiceId, amount) {
    await this._ensureDb();
    const paidAmount = Math.round(Number(amount) * 100) / 100;
    if (!Number.isFinite(paidAmount) || paidAmount < 0) {
      throw new Error('أدخل إجمالي المبلغ المدفوع بشكل صحيح');
    }

    if (this.useApi) {
      const res = await fetch(`/api/invoices/${invoiceId}/payment`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paidAmount })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'تعذر تعديل المبلغ المدفوع');
      return result;
    }

    const invoice = await this.getById('invoices', invoiceId);
    if (!invoice) throw new Error('الفاتورة غير موجودة');
    if (invoice.status === 'refunded') throw new Error('لا يمكن تعديل دفعة فاتورة مسترجعة');
    const total = Math.round((Number(invoice.total) || 0) * 100) / 100;
    if (paidAmount > total) throw new Error(`المبلغ المدفوع لا يمكن أن يتجاوز إجمالي الفاتورة (${total.toFixed(2)})`);

    const previousPaid = Math.max(0, Math.min(total, Math.round((Number(invoice.paidAmount) || 0) * 100) / 100));
    const paymentHistory = Array.isArray(invoice.paymentHistory) ? [...invoice.paymentHistory] : [];
    const adjustment = Math.round((paidAmount - previousPaid) * 100) / 100;
    if (adjustment !== 0) {
      paymentHistory.push({
        amount: adjustment,
        method: 'adjustment',
        date: new Date().toISOString(),
        note: 'تعديل إجمالي المبلغ المدفوع'
      });
    }
    const paymentStatus = paidAmount >= total && total > 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';
    const updatedInvoice = { ...invoice, paidAmount, paymentStatus, paymentHistory };
    await this.update('invoices', updatedInvoice);
    return {
      success: true,
      paidAmount,
      remainingAmount: Math.max(0, Math.round((total - paidAmount) * 100) / 100),
      paymentStatus,
      paymentHistory
    };
  }

  async deleteInvoice(invoiceId) {
    await this._ensureDb();

    if (this.useApi) {
      const res = await fetch(`/api/invoices/${invoiceId}`, {
        method: 'DELETE'
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'تعذر حذف الفاتورة');
      }
      return await res.json();
    }

    const invoice = await this.getById('invoices', invoiceId);
    if (!invoice) throw new Error('الفاتورة غير موجودة');

    const tx = this.db.transaction(['products', 'invoices'], 'readwrite');
    const prodStore = tx.objectStore('products');
    const invStore = tx.objectStore('invoices');

    if (invoice.status !== 'refunded') {
      for (const it of (invoice.items || [])) {
        const req = prodStore.get(it.productId);
        req.onsuccess = () => {
          const prod = req.result;
          if (prod) {
            prod.stockUnits = (prod.stockUnits || 0) + (Number(it.quantity) || 0);
            prod.updatedAt = new Date().toISOString();
            prodStore.put(prod);
          }
        };
      }
    }

    invStore.delete(Number(invoiceId) || invoiceId);

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve({ success: true });
      tx.onerror = () => reject(tx.error);
    });
  }

  // --- Backup & Restore ---
  async exportFullBackup() {
    await this._ensureDb();
    if (this.useApi) {
      try {
        const res = await fetch('/api/backup/export');
        if (res.ok) {
          const apiBackup = await res.json();
          if (apiBackup && apiBackup.data) return apiBackup;
        }
      } catch (e) {
        console.warn('API backup export failed, falling back to local collections:', e);
      }
    }

    const [materials, products, production, invoices, settings, salesReps, customers] = await Promise.all([
      this.getAll('materials').catch(() => []),
      this.getAll('products').catch(() => []),
      this.getAll('production').catch(() => []),
      this.getAll('invoices').catch(() => []),
      this.getAll('settings').catch(() => []),
      this.getAll('salesReps').catch(() => []),
      this.getAll('customers').catch(() => [])
    ]);

    const cleanMaterials = Array.isArray(materials) ? materials : [];
    const cleanProducts = Array.isArray(products) ? products : [];
    const cleanProduction = Array.isArray(production) ? production : [];
    const cleanInvoices = Array.isArray(invoices) ? invoices : [];
    
    let cleanSettings = [];
    if (Array.isArray(settings)) {
      cleanSettings = settings.filter(s => s && s.key);
    } else if (settings && typeof settings === 'object' && !settings.error) {
      if (settings.key) {
        cleanSettings = [settings];
      } else {
        cleanSettings = Object.entries(settings).map(([k, v]) => ({ key: k, value: v }));
      }
    }

    const backupData = {
      app: 'RoseCosmetics',
      version: 1,
      exportedAt: new Date().toISOString(),
      counts: {
        materials: cleanMaterials.length,
        products: cleanProducts.length,
        production: cleanProduction.length,
        invoices: cleanInvoices.length
      },
      data: {
        materials: cleanMaterials,
        products: cleanProducts,
        production: cleanProduction,
        invoices: cleanInvoices,
        salesReps: Array.isArray(salesReps) ? salesReps : [],
        customers: Array.isArray(customers) ? customers : [],
        settings: cleanSettings
      }
    };

    return backupData;
  }

  async importFullBackup(backupObj) {
    await this._ensureDb();
    if (!backupObj) {
      throw new Error('ملف النسخة الاحتياطية فارغ أو غير صالح');
    }

    // Extract data regardless of wrapper format (supports backupObj.data or root backupObj)
    const rawData = backupObj.data || backupObj;

    // 1. Normalize Materials
    const materials = Array.isArray(rawData.materials) ? rawData.materials : [];

    // 2. Normalize Products (auto-parse ingredients if stringified JSON from SQL)
    const rawProducts = Array.isArray(rawData.products) ? rawData.products : [];
    const products = rawProducts.map(p => {
      const copy = { ...p };
      if (typeof copy.ingredients === 'string') {
        try { copy.ingredients = JSON.parse(copy.ingredients); } catch(e) {}
      }
      return copy;
    });

    // 3. Normalize Production Batches (auto-parse deductedMaterials)
    const rawProduction = Array.isArray(rawData.production) ? rawData.production : [];
    const production = rawProduction.map(b => {
      const copy = { ...b };
      if (typeof copy.deductedMaterials === 'string') {
        try { copy.deductedMaterials = JSON.parse(copy.deductedMaterials); } catch(e) {}
      }
      return copy;
    });

    // 4. Normalize Invoices (auto-parse items if stringified JSON from SQL)
    const rawInvoices = Array.isArray(rawData.invoices) ? rawData.invoices : [];
    const invoices = rawInvoices.map(inv => {
      const copy = { ...inv };
      if (typeof copy.items === 'string') {
        try { copy.items = JSON.parse(copy.items); } catch(e) {}
      }
      return copy;
    });

    // 5. Normalize Settings
    let settings = [];
    if (Array.isArray(rawData.settings)) {
      settings = rawData.settings.filter(s => s && s.key);
    } else if (rawData.settings && typeof rawData.settings === 'object' && !rawData.settings.error) {
      if (rawData.settings.key) {
        settings = [rawData.settings];
      } else {
        settings = Object.entries(rawData.settings).map(([k, v]) => ({ key: k, value: v }));
      }
    }
    const salesReps = Array.isArray(rawData.salesReps) ? rawData.salesReps : [];
    const customers = Array.isArray(rawData.customers) ? rawData.customers : [];

    // Validate that the file actually contains any cosmetic system data
    if (materials.length === 0 && products.length === 0 && invoices.length === 0 && customers.length === 0) {
      throw new Error('الملف لا يحتوي على سجلات مطابقة (مواد خام أو منتجات أو فواتير)');
    }

    // A. If running against Cloud / Remote Database (Turso API mode)
    if (this.useApi) {
      const res = await fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data: { materials, products, production, invoices, settings, salesReps, customers }
        })
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'فشل استيراد النسخة الاحتياطية في السيرفر السحابي');
      }
      return {
        materials: materials.length,
        products: products.length,
        production: production.length,
        invoices: invoices.length
      };
    }

    // B. If running in Local / Offline Storage mode (IndexedDB)
    return new Promise((resolve, reject) => {
      try {
        const tx = this.db.transaction(['materials', 'products', 'production', 'invoices', 'settings', 'salesReps', 'customers'], 'readwrite');

        tx.onabort = () => reject(tx.error || new Error('فشلت عملية حفظ النسخة في المتصفح'));
        tx.onerror = () => reject(tx.error || new Error('خطأ في قاعدة بيانات المتصفح'));
        tx.oncomplete = () => resolve({
          materials: materials.length,
          products: products.length,
          production: production.length,
          invoices: invoices.length
        });

        // Clear existing stores cleanly
        tx.objectStore('materials').clear();
        tx.objectStore('products').clear();
        tx.objectStore('production').clear();
        tx.objectStore('invoices').clear();
        tx.objectStore('settings').clear();
        tx.objectStore('salesReps').clear();
        tx.objectStore('customers').clear();

        const matStore = tx.objectStore('materials');
        for (const m of materials) {
          if (m && typeof m === 'object') {
            matStore.put(m);
          }
        }

        const prodStore = tx.objectStore('products');
        for (const p of products) {
          if (p && typeof p === 'object') {
            prodStore.put(p);
          }
        }

        const batchStore = tx.objectStore('production');
        for (const b of production) {
          if (b && typeof b === 'object') {
            batchStore.put(b);
          }
        }

        const invStore = tx.objectStore('invoices');
        for (const i of invoices) {
          if (i && typeof i === 'object') {
            invStore.put(i);
          }
        }

        const setStore = tx.objectStore('settings');
        for (const s of settings) {
          if (s && s.key) {
            setStore.put(s);
          }
        }

        const repStore = tx.objectStore('salesReps');
        for (const rep of salesReps) {
          if (rep && typeof rep === 'object') {
            repStore.put(rep);
          }
        }

        const customerStore = tx.objectStore('customers');
        for (const customer of customers) {
          if (customer && typeof customer === 'object') {
            customerStore.put(customer);
          }
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  // --- Seed Realistic Cosmetics Demo Data ---
  async seedDemoData() {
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
      await this.add('materials', {
        ...m,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    }

    const allMats = await this.getAll('materials');
    const mByCode = {};
    allMats.forEach(m => { mByCode[m.code] = m; });

    // Sample Products with dynamic formulation calculations
    const sampleProducts = [
      {
        code: 'PRD-101',
        name: 'سيروم الذهب وفيتامين سي 30 مل',
        category: 'سيروم للبشرة',
        netWeight: 30, // 30 grams
        ingredients: [
          { materialId: mByCode['RM-004'].id, materialName: mByCode['RM-004'].name, grams: 3, costPerGram: mByCode['RM-004'].costPerGram, totalCost: 3 * mByCode['RM-004'].costPerGram },
          { materialId: mByCode['RM-003'].id, materialName: mByCode['RM-003'].name, grams: 1.5, costPerGram: mByCode['RM-003'].costPerGram, totalCost: 1.5 * mByCode['RM-003'].costPerGram },
          { materialId: mByCode['RM-008'].id, materialName: mByCode['RM-008'].name, grams: 24, costPerGram: mByCode['RM-008'].costPerGram, totalCost: 24 * mByCode['RM-008'].costPerGram },
          { materialId: mByCode['RM-010'].id, materialName: mByCode['RM-010'].name, grams: 0.3, costPerGram: mByCode['RM-010'].costPerGram, totalCost: 0.3 * mByCode['RM-010'].costPerGram },
          { materialId: mByCode['RM-006'].id, materialName: mByCode['RM-006'].name, grams: 0.2, costPerGram: mByCode['RM-006'].costPerGram, totalCost: 0.2 * mByCode['RM-006'].costPerGram }
        ],
        packagingCost: 12.0, // زجاجة قطارة كهرمانية + ستيكر فاخر + علبة
        laborCost: 5.0,
        rawMaterialsCost: 0, // Calculated below
        totalCost: 0,
        profitMargin: 80, // % margin
        profitType: 'percent',
        sellingPrice: 0,
        stockUnits: 45,
        minStockUnits: 10,
        notes: 'المنتج الأفضل مبيعاً - تفتيح ونضارة ومكافحة التجاعيد',
        createdAt: new Date().toISOString()
      },
      {
        code: 'PRD-102',
        name: 'كريم زبدة الشيا والأرغان الفائق 100 جرام',
        category: 'كريمات وترطيب',
        netWeight: 100, // 100 grams
        ingredients: [
          { materialId: mByCode['RM-002'].id, materialName: mByCode['RM-002'].name, grams: 40, costPerGram: mByCode['RM-002'].costPerGram, totalCost: 40 * mByCode['RM-002'].costPerGram },
          { materialId: mByCode['RM-001'].id, materialName: mByCode['RM-001'].name, grams: 15, costPerGram: mByCode['RM-001'].costPerGram, totalCost: 15 * mByCode['RM-001'].costPerGram },
          { materialId: mByCode['RM-005'].id, materialName: mByCode['RM-005'].name, grams: 10, costPerGram: mByCode['RM-005'].costPerGram, totalCost: 10 * mByCode['RM-005'].costPerGram },
          { materialId: mByCode['RM-007'].id, materialName: mByCode['RM-007'].name, grams: 8, costPerGram: mByCode['RM-007'].costPerGram, totalCost: 8 * mByCode['RM-007'].costPerGram },
          { materialId: mByCode['RM-008'].id, materialName: mByCode['RM-008'].name, grams: 24, costPerGram: mByCode['RM-008'].costPerGram, totalCost: 24 * mByCode['RM-008'].costPerGram },
          { materialId: mByCode['RM-009'].id, materialName: mByCode['RM-009'].name, grams: 2, costPerGram: mByCode['RM-009'].costPerGram, totalCost: 2 * mByCode['RM-009'].costPerGram },
          { materialId: mByCode['RM-010'].id, materialName: mByCode['RM-010'].name, grams: 0.5, costPerGram: mByCode['RM-010'].costPerGram, totalCost: 0.5 * mByCode['RM-010'].costPerGram },
          { materialId: mByCode['RM-006'].id, materialName: mByCode['RM-006'].name, grams: 0.5, costPerGram: mByCode['RM-006'].costPerGram, totalCost: 0.5 * mByCode['RM-006'].costPerGram }
        ],
        packagingCost: 9.0, // برطمان ألومنيوم أنيق + استيكر
        laborCost: 6.0,
        rawMaterialsCost: 0,
        totalCost: 0,
        profitMargin: 70, // % margin
        profitType: 'percent',
        sellingPrice: 0,
        stockUnits: 30,
        minStockUnits: 8,
        notes: 'ترطيب عميق للبشرة الجافة والجسم',
        createdAt: new Date().toISOString()
      },
      {
        code: 'PRD-103',
        name: 'مقشر الجسم باللافندر والسكر البني 200 جرام',
        category: 'مقشرات وعناية بالجسم',
        netWeight: 200,
        ingredients: [
          { materialId: mByCode['RM-012'].id, materialName: mByCode['RM-012'].name, grams: 140, costPerGram: mByCode['RM-012'].costPerGram, totalCost: 140 * mByCode['RM-012'].costPerGram },
          { materialId: mByCode['RM-005'].id, materialName: mByCode['RM-005'].name, grams: 35, costPerGram: mByCode['RM-005'].costPerGram, totalCost: 35 * mByCode['RM-005'].costPerGram },
          { materialId: mByCode['RM-002'].id, materialName: mByCode['RM-002'].name, grams: 20, costPerGram: mByCode['RM-002'].costPerGram, totalCost: 20 * mByCode['RM-002'].costPerGram },
          { materialId: mByCode['RM-006'].id, materialName: mByCode['RM-006'].name, grams: 3, costPerGram: mByCode['RM-006'].costPerGram, totalCost: 3 * mByCode['RM-006'].costPerGram },
          { materialId: mByCode['RM-010'].id, materialName: mByCode['RM-010'].name, grams: 2, costPerGram: mByCode['RM-010'].costPerGram, totalCost: 2 * mByCode['RM-010'].costPerGram }
        ],
        packagingCost: 8.0,
        laborCost: 4.0,
        rawMaterialsCost: 0,
        totalCost: 0,
        profitMargin: 65,
        profitType: 'percent',
        sellingPrice: 0,
        stockUnits: 25,
        minStockUnits: 5,
        notes: 'إزالة الجلد الميت ونعومة فائقة برائحة اللافندر',
        createdAt: new Date().toISOString()
      },
      {
        code: 'PRD-104',
        name: 'جل الألوفيرا وماء الورد المهدئ 150 مل',
        category: 'مائيات ومستخلصات',
        netWeight: 150,
        ingredients: [
          { materialId: mByCode['RM-011'].id, materialName: mByCode['RM-011'].name, grams: 100, costPerGram: mByCode['RM-011'].costPerGram, totalCost: 100 * mByCode['RM-011'].costPerGram },
          { materialId: mByCode['RM-008'].id, materialName: mByCode['RM-008'].name, grams: 48, costPerGram: mByCode['RM-008'].costPerGram, totalCost: 48 * mByCode['RM-008'].costPerGram },
          { materialId: mByCode['RM-010'].id, materialName: mByCode['RM-010'].name, grams: 1.5, costPerGram: mByCode['RM-010'].costPerGram, totalCost: 1.5 * mByCode['RM-010'].costPerGram },
          { materialId: mByCode['RM-006'].id, materialName: mByCode['RM-006'].name, grams: 0.5, costPerGram: mByCode['RM-006'].costPerGram, totalCost: 0.5 * mByCode['RM-006'].costPerGram }
        ],
        packagingCost: 7.5,
        laborCost: 3.5,
        rawMaterialsCost: 0,
        totalCost: 0,
        profitMargin: 75,
        profitType: 'percent',
        sellingPrice: 0,
        stockUnits: 38,
        minStockUnits: 8,
        notes: 'مهدئ للبشرة بعد التعرض للشمس وعلاج الاحمرار',
        createdAt: new Date().toISOString()
      },
      {
        code: 'PRD-1000',
        name: 'كريم الأساس والترطيب الفائق (معادلة 1000 جرام)',
        category: 'كريمات وترطيب',
        netWeight: 1000,
        ingredients: [
          { materialId: mByCode['RM-002'].id, materialName: mByCode['RM-002'].name, grams: 350, costPerGram: mByCode['RM-002'].costPerGram, totalCost: 350 * mByCode['RM-002'].costPerGram },
          { materialId: mByCode['RM-001'].id, materialName: mByCode['RM-001'].name, grams: 120, costPerGram: mByCode['RM-001'].costPerGram, totalCost: 120 * mByCode['RM-001'].costPerGram },
          { materialId: mByCode['RM-005'].id, materialName: mByCode['RM-005'].name, grams: 80, costPerGram: mByCode['RM-005'].costPerGram, totalCost: 80 * mByCode['RM-005'].costPerGram },
          { materialId: mByCode['RM-007'].id, materialName: mByCode['RM-007'].name, grams: 60, costPerGram: mByCode['RM-007'].costPerGram, totalCost: 60 * mByCode['RM-007'].costPerGram },
          { materialId: mByCode['RM-008'].id, materialName: mByCode['RM-008'].name, grams: 350, costPerGram: mByCode['RM-008'].costPerGram, totalCost: 350 * mByCode['RM-008'].costPerGram },
          { materialId: mByCode['RM-009'].id, materialName: mByCode['RM-009'].name, grams: 30, costPerGram: mByCode['RM-009'].costPerGram, totalCost: 30 * mByCode['RM-009'].costPerGram },
          { materialId: mByCode['RM-010'].id, materialName: mByCode['RM-010'].name, grams: 5, costPerGram: mByCode['RM-010'].costPerGram, totalCost: 5 * mByCode['RM-010'].costPerGram },
          { materialId: mByCode['RM-006'].id, materialName: mByCode['RM-006'].name, grams: 5, costPerGram: mByCode['RM-006'].costPerGram, totalCost: 5 * mByCode['RM-006'].costPerGram }
        ],
        packagingCost: 20.0,
        laborCost: 10.0,
        rawMaterialsCost: 0,
        totalCost: 0,
        profitMargin: 50,
        profitType: 'percent',
        sellingPrice: 0,
        stockUnits: 15,
        minStockUnits: 3,
        notes: 'التركيبة الأساسية المحسوبة على حجرام الكيلو (1000 جرام) لاشتقاق وتوليد العبوات بأحجام مختلفة',
        createdAt: new Date().toISOString()
      }
    ];

    // Compute prices precisely
    for (const p of sampleProducts) {
      let rawCost = 0;
      for (const ing of p.ingredients) {
        rawCost += ing.totalCost;
      }
      p.rawMaterialsCost = Math.round(rawCost * 100) / 100;
      p.totalCost = Math.round((p.rawMaterialsCost + p.packagingCost + p.laborCost) * 100) / 100;
      
      let price = 0;
      if (p.profitType === 'percent') {
        price = p.totalCost * (1 + (p.profitMargin / 100));
      } else {
        price = p.totalCost + p.profitMargin;
      }
      p.sellingPrice = Math.ceil(price / 5) * 5; // rounded neatly to nearest 5
      await this.add('products', p);
    }

    // Add 2 initial sample invoices for demo stats
    const prods = await this.getAll('products');
    if (prods.length >= 2) {
      await this.createInvoice({
        customerName: 'سارة أحمد',
        customerPhone: '01234567890',
        paymentMethod: 'cash',
        items: [
          { productId: prods[0].id, productName: prods[0].name, quantity: 2, unitPrice: prods[0].sellingPrice },
          { productId: prods[1].id, productName: prods[1].name, quantity: 1, unitPrice: prods[1].sellingPrice }
        ],
        discount: 10,
        notes: 'طلب توصيل منزلي'
      });

      await this.createInvoice({
        customerName: 'نورا محمود',
        customerPhone: '01122334455',
        paymentMethod: 'card',
        items: [
          { productId: prods[2].id, productName: prods[2].name, quantity: 1, unitPrice: prods[2].sellingPrice },
          { productId: prods[3].id, productName: prods[3].name, quantity: 2, unitPrice: prods[3].sellingPrice }
        ],
        discount: 0,
        notes: 'شراء مباشر من المعرض'
      });
    }
  }
}

// Global DB instance
const db = new CosmeticsDB();
