/**
 * RoseCosmetics - Invoices History & Log Management (سجل الفواتير)
 * Complete log of sales invoices, detailed breakdown, reprint, and return/refund capability.
 */

const InvoicesManager = {
  searchQuery: '',
  statusFilter: 'all',
  editingInvoice: null,
  editProducts: [],
  editSalesReps: [],
  editCurrency: 'ج.م',

  async init() {
    this.bindEvents();
    await this.render();
  },

  bindEvents() {
    const searchInput = document.getElementById('search-invoices');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value.trim().toLowerCase();
        this.render();
      });
    }

    const filterStatus = document.getElementById('filter-invoice-status');
    if (filterStatus) {
      filterStatus.addEventListener('change', (e) => {
        this.statusFilter = e.target.value;
        this.render();
      });
    }

    const editForm = document.getElementById('form-invoice-edit');
    if (editForm) {
      editForm.addEventListener('submit', (event) => this.saveInvoiceEdit(event));
    }

    const addItemButton = document.getElementById('btn-edit-invoice-add-item');
    if (addItemButton) addItemButton.addEventListener('click', () => this.addEditItem());

    const itemsContainer = document.getElementById('edit-invoice-items');
    if (itemsContainer) {
      itemsContainer.addEventListener('input', () => this.updateEditTotals());
      itemsContainer.addEventListener('change', (event) => {
        if (event.target.matches('.edit-invoice-product')) {
          const product = this.editProducts.find(item => Number(item.id) === Number(event.target.value));
          const row = event.target.closest('[data-invoice-item]');
          if (product && row) row.querySelector('.edit-invoice-price').value = Number(product.sellingPrice) || 0;
        }
        this.updateEditTotals();
      });
      itemsContainer.addEventListener('click', (event) => {
        const removeButton = event.target.closest('.btn-edit-invoice-remove-item');
        if (removeButton) {
          removeButton.closest('[data-invoice-item]').remove();
          this.updateEditTotals();
        }
      });
    }

    ['edit-invoice-discount', 'edit-invoice-tax'].forEach(id => {
      document.getElementById(id)?.addEventListener('input', () => this.updateEditTotals());
    });
  },

  async render() {
    const list = await db.getAll('invoices');
    const tbody = document.getElementById('invoices-table-body');
    const config = (await db.getSetting('appConfig')) || { currency: 'ج.م' };
    const curr = config.currency || 'ج.م';

    if (!tbody) return;

    // Sort descending by date
    let filtered = [...list].sort((a, b) => new Date(b.date) - new Date(a.date));

    if (this.statusFilter !== 'all') {
      if (['unpaid', 'partial', 'paid'].includes(this.statusFilter)) {
        filtered = filtered.filter(i => this.getPaymentState(i) === this.statusFilter);
      } else {
        filtered = filtered.filter(i => i.status === this.statusFilter);
      }
    }

    if (this.searchQuery) {
      filtered = filtered.filter(i =>
        (i.invoiceNumber && i.invoiceNumber.toLowerCase().includes(this.searchQuery)) ||
        (i.customerName && i.customerName.toLowerCase().includes(this.searchQuery)) ||
        (i.customerPhone && i.customerPhone.includes(this.searchQuery))
      );
    }

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="11" style="text-align:center; padding: 2.5rem; color:var(--text-muted);">
            لا توجد فواتير مطابقة
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = filtered.map(inv => {
      const isRefunded = inv.status === 'refunded';
      const paymentState = this.getPaymentState(inv);
      const paidAmount = this.getPaidAmount(inv);
      const remainingAmount = Math.max(0, (Number(inv.total) || 0) - paidAmount);
      const dateStr = new Date(inv.date).toLocaleDateString('ar-EG', {
        year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
      const paymentText = {
        cash: 'نقدي',
        card: 'بطاقة',
        transfer: 'تحويل',
        credit: 'آجل'
      }[inv.paymentMethod] || inv.paymentMethod;

      const itemsSummary = (inv.items || []).map(it => `${it.productName} (${it.quantity})`).join(', ');

      return `
        <tr style="${isRefunded ? 'opacity: 0.7; background-color: #fff1f2;' : ''}">
          <td>
            <span class="invoice-mobile-label">رقم الفاتورة والتاريخ:</span>
            <strong style="color:var(--primary-dark);">${inv.invoiceNumber}</strong>
            <div style="font-size:0.78rem; color:var(--text-secondary); margin-top:.15rem;">${dateStr}</div>
          </td>
          <td>
            <span class="invoice-mobile-label">العميل:</span>
            <strong>${inv.customerName}</strong>
            ${inv.customerPhone ? `<div style="font-size:0.75rem; color:var(--text-muted);">${inv.customerPhone}</div>` : ''}
          </td>
          <td>
            <div style="max-width:220px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-size:0.8rem;" title="${itemsSummary}">
              ${itemsSummary}
            </div>
            <span class="badge badge-secondary" style="font-size:0.7rem;">${(inv.items || []).length} أصناف</span>
          </td>
          <td>
            <strong style="font-size:1rem; color:var(--text-primary);">${(inv.total || 0).toFixed(2)} ${curr}</strong>
            ${inv.discount > 0 ? `<div style="font-size:0.72rem; color:var(--danger);">خصم: ${inv.discount} ${curr}</div>` : ''}
          </td>
          <td>
            <span class="badge ${isRefunded ? 'badge-secondary' : 'badge-success'}">
              ${isRefunded ? '0.00' : `+${(inv.netProfit || 0).toFixed(2)} ${curr}`}
            </span>
          </td>
          <td>
            <span class="badge badge-secondary">${paymentText}</span>
            <div style="margin-top:.25rem;">
              <span class="badge ${paymentState === 'paid' ? 'badge-success' : paymentState === 'partial' ? 'badge-warning' : 'badge-danger'}">
                ${paymentState === 'paid' ? 'مدفوعة بالكامل' : paymentState === 'partial' ? 'مدفوعة جزئيًا' : 'غير مدفوعة'}
              </span>
            </div>
          </td>
          <td><strong style="color:var(--success);">${paidAmount.toFixed(2)} ${curr}</strong></td>
          <td><strong style="color:${remainingAmount > 0 ? 'var(--danger)' : 'var(--success)'};">${remainingAmount.toFixed(2)} ${curr}</strong></td>
          <td>
            ${inv.salesRepName ? `<strong>${inv.salesRepName}</strong><div style="font-size:.72rem;color:var(--success);">عمولة: ${(inv.status === 'refunded' ? 0 : Math.max(0, (Number(inv.netProfit) || 0) * 0.20)).toFixed(2)} ${curr}</div>` : '<span class="badge badge-secondary">بدون مندوب</span>'}
          </td>
          <td>
            <div style="display:flex; flex-wrap:wrap; gap: 0.35rem;">
              <button class="btn btn-sm btn-secondary" onclick="InvoicesManager.viewInvoice(${inv.id})" title="عرض التفاصيل">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
              </button>
              ${!isRefunded && paymentState !== 'paid' ? `
                <button class="btn btn-sm btn-primary" onclick="InvoicesManager.recordPayment(${inv.id})" title="تسجيل دفعة">
                  دفع
                </button>
              ` : ''}
              ${!isRefunded ? `
                <button class="btn btn-sm btn-secondary" onclick="InvoicesManager.adjustPaidAmount(${inv.id})" title="تعديل إجمالي ما دفعه العميل حتى الآن">
                  تعديل المدفوع
                </button>
              ` : ''}
              <button class="btn btn-sm btn-primary" onclick="InvoicesManager.reprintThermal(${inv.id})" title="طباعة إيصال حراري">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
              </button>
              ${!isRefunded ? `
                <button class="btn btn-sm btn-secondary" onclick="InvoicesManager.openEditInvoice(${inv.id})" title="تعديل الفاتورة">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"></path></svg>
                </button>
              ` : ''}
              ${!isRefunded ? `
                <button class="btn btn-sm btn-danger" onclick="InvoicesManager.refundInvoice(${inv.id})" title="استرجاع الفاتورة وإعادة البضاعة للمخزن">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="1 4 1 10 7 10"></polyline><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path></svg>
                </button>
              ` : ''}
              <button class="btn btn-sm btn-danger" onclick="InvoicesManager.deleteInvoice(${inv.id})" title="حذف الفاتورة نهائياً">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14H6L5 6"></path><path d="M8 6V4h8v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  getPaidAmount(invoice) {
    const total = Math.max(0, Number(invoice?.total) || 0);
    return Math.max(0, Math.min(total, Number(invoice?.paidAmount) || 0));
  },

  getPaymentState(invoice) {
    if (invoice?.status === 'refunded') return 'refunded';
    const total = Math.max(0, Number(invoice?.total) || 0);
    const paid = this.getPaidAmount(invoice);
    if (paid >= total && total > 0) return 'paid';
    if (paid > 0) return 'partial';
    return 'unpaid';
  },

  async recordPayment(id) {
    const invoice = await db.getById('invoices', id);
    if (!invoice) return;
    const state = this.getPaymentState(invoice);
    if (state === 'paid' || state === 'refunded') {
      App.toast(state === 'refunded' ? 'لا يمكن دفع فاتورة مسترجعة' : 'الفاتورة مدفوعة بالكامل', 'info');
      return;
    }
    const paid = this.getPaidAmount(invoice);
    const remaining = Math.max(0, (Number(invoice.total) || 0) - paid);
    const amount = prompt(`المبلغ المتبقي: ${remaining.toFixed(2)}\nأدخل مبلغ الدفعة`, remaining.toFixed(2));
    if (amount === null) return;
    try {
      await db.recordInvoicePayment(id, amount, invoice.paymentMethod || 'cash', 'دفعة لاحقة');
      App.toast('تم تسجيل الدفعة وخصمها من رصيد الفاتورة', 'success');
      await this.render();
      if (window.App) await App.updateDashboard();
    } catch (err) {
      App.toast(err.message || 'تعذر تسجيل الدفعة', 'error');
    }
  },

  async adjustPaidAmount(id) {
    const invoice = await db.getById('invoices', id);
    if (!invoice) return;
    if (invoice.status === 'refunded') {
      App.toast('لا يمكن تعديل دفعة فاتورة مسترجعة', 'error');
      return;
    }
    const total = Math.max(0, Number(invoice.total) || 0);
    const currentPaid = this.getPaidAmount(invoice);
    const amount = prompt(
      `إجمالي الفاتورة: ${total.toFixed(2)}\nالمدفوع حالياً: ${currentPaid.toFixed(2)}\nاكتب إجمالي ما دفعه العميل حتى الآن:`,
      currentPaid.toFixed(2)
    );
    if (amount === null) return;
    if (!amount.trim()) {
      App.toast('أدخل إجمالي المبلغ المدفوع', 'error');
      return;
    }
    try {
      await db.setInvoicePaidAmount(id, amount);
      App.toast('تم تعديل المبلغ المدفوع والمتبقي للفاتورة', 'success');
      await this.render();
      if (window.App) await App.updateDashboard();
    } catch (err) {
      App.toast(err.message || 'تعذر تعديل المبلغ المدفوع', 'error');
    }
  },

  escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[character]);
  },

  async openEditInvoice(id) {
    try {
      const invoice = await db.getById('invoices', id);
      if (!invoice) throw new Error('الفاتورة غير موجودة');
      if (invoice.status === 'refunded') throw new Error('لا يمكن تعديل فاتورة مسترجعة');

      [this.editProducts, this.editSalesReps] = await Promise.all([
        db.getAll('products'),
        db.getAll('salesReps')
      ]);
      const config = (await db.getSetting('appConfig')) || {};
      this.editCurrency = config.currency || 'ج.م';
      this.editingInvoice = invoice;

      document.getElementById('edit-invoice-number').textContent = invoice.invoiceNumber;
      document.getElementById('edit-invoice-customer').value = invoice.customerName || '';
      document.getElementById('edit-invoice-phone').value = invoice.customerPhone || '';
      document.getElementById('edit-invoice-payment').value = invoice.paymentMethod || 'cash';
      document.getElementById('edit-invoice-discount').value = Number(invoice.discount) || 0;
      document.getElementById('edit-invoice-tax').value = Number(invoice.taxAmount) || 0;
      document.getElementById('edit-invoice-notes').value = invoice.notes || '';

      const repSelect = document.getElementById('edit-invoice-sales-rep');
      const selectedRepId = invoice.salesRepId || (this.editSalesReps.find(rep => rep.name === invoice.salesRepName) || {}).id || '';
      const reps = this.editSalesReps.filter(rep => rep.active !== false || Number(rep.id) === Number(selectedRepId));
      repSelect.innerHTML = '<option value="">بدون مندوب</option>' +
        reps.map(rep => `<option value="${Number(rep.id)}">${this.escapeHtml(rep.name)}</option>`).join('') +
        (selectedRepId && !reps.some(rep => Number(rep.id) === Number(selectedRepId))
          ? `<option value="${Number(selectedRepId)}">${this.escapeHtml(invoice.salesRepName || 'مندوب سابق')}</option>`
          : '');
      repSelect.value = selectedRepId ? String(selectedRepId) : '';

      const itemsContainer = document.getElementById('edit-invoice-items');
      itemsContainer.innerHTML = (invoice.items || []).map(item => this.createEditItemRow(item)).join('');
      this.updateEditTotals();
      App.openModal('modal-invoice-edit');
    } catch (err) {
      App.toast(err.message || 'تعذر فتح تعديل الفاتورة', 'error');
    }
  },

  createEditItemRow(item = {}) {
    const hasProduct = this.editProducts.some(product => Number(product.id) === Number(item.productId));
    const options = this.editProducts.map(product =>
      `<option value="${Number(product.id)}" ${Number(product.id) === Number(item.productId) ? 'selected' : ''}>${this.escapeHtml(product.name)}</option>`
    ).join('') + (item.productId && !hasProduct
      ? `<option value="${Number(item.productId)}" selected disabled>${this.escapeHtml(item.productName || 'منتج غير متاح')} (غير متاح - احذف الصنف أو اختر منتجاً آخر)</option>`
      : '');
    return `
      <tr data-invoice-item>
        <td><select class="form-control edit-invoice-product" required>${options}</select></td>
        <td><input class="form-control edit-invoice-quantity" type="number" min="1" step="1" required value="${Number(item.quantity) || 1}"></td>
        <td><input class="form-control edit-invoice-price" type="number" min="0" step="0.01" required value="${Number(item.unitPrice) || 0}"></td>
        <td><button type="button" class="btn btn-sm btn-danger btn-edit-invoice-remove-item" title="حذف الصنف">×</button></td>
      </tr>`;
  },

  addEditItem() {
    if (!this.editProducts.length) {
      App.toast('لا توجد منتجات لإضافتها للفاتورة', 'warning');
      return;
    }
    const product = this.editProducts[0];
    document.getElementById('edit-invoice-items').insertAdjacentHTML('beforeend', this.createEditItemRow({
      productId: product.id,
      quantity: 1,
      unitPrice: product.sellingPrice
    }));
    this.updateEditTotals();
  },

  updateEditTotals() {
    const rows = [...document.querySelectorAll('#edit-invoice-items [data-invoice-item]')];
    const subtotal = rows.reduce((sum, row) => {
      const quantity = Number(row.querySelector('.edit-invoice-quantity').value) || 0;
      const price = Number(row.querySelector('.edit-invoice-price').value) || 0;
      return sum + quantity * price;
    }, 0);
    const discount = Number(document.getElementById('edit-invoice-discount').value) || 0;
    const tax = Number(document.getElementById('edit-invoice-tax').value) || 0;
    document.getElementById('edit-invoice-subtotal').textContent = `${subtotal.toFixed(2)} ${this.editCurrency}`;
    document.getElementById('edit-invoice-total').textContent = `${Math.max(0, subtotal - discount + tax).toFixed(2)} ${this.editCurrency}`;
  },

  async saveInvoiceEdit(event) {
    event.preventDefault();
    if (!this.editingInvoice) return;
    const items = [...document.querySelectorAll('#edit-invoice-items [data-invoice-item]')].map(row => ({
      productId: Number(row.querySelector('.edit-invoice-product').value),
      quantity: Number(row.querySelector('.edit-invoice-quantity').value),
      unitPrice: Number(row.querySelector('.edit-invoice-price').value)
    }));
    if (!items.length) {
      App.toast('يجب إضافة صنف واحد على الأقل', 'error');
      return;
    }
    const salesRepId = document.getElementById('edit-invoice-sales-rep').value;
    const invoiceData = {
      items,
      customerName: document.getElementById('edit-invoice-customer').value.trim(),
      customerPhone: document.getElementById('edit-invoice-phone').value.trim(),
      paymentMethod: document.getElementById('edit-invoice-payment').value,
      discount: Number(document.getElementById('edit-invoice-discount').value) || 0,
      taxAmount: Number(document.getElementById('edit-invoice-tax').value) || 0,
      notes: document.getElementById('edit-invoice-notes').value.trim(),
      salesRepId: salesRepId ? Number(salesRepId) : null
    };

    try {
      await db.updateInvoice(this.editingInvoice.id, invoiceData);
      App.closeModal('modal-invoice-edit');
      this.editingInvoice = null;
      App.toast('تم تعديل الفاتورة وتحديث المخزون والعمولة', 'success');
      await this.render();
      if (window.ProductsManager) await ProductsManager.render();
      if (window.POS) await POS.refreshCatalog();
      if (window.InventoryManager) await InventoryManager.render();
      if (window.SalesRepsManager) await SalesRepsManager.render();
      if (window.App) await App.updateDashboard();
    } catch (err) {
      console.error(err);
      App.toast(err.message || 'تعذر تعديل الفاتورة', 'error');
    }
  },

  async viewInvoice(id) {
    const inv = await db.getById('invoices', id);
    if (!inv) return;

    const modal = document.getElementById('modal-invoice-detail');
    if (!modal) return;

    const config = (await db.getSetting('appConfig')) || { currency: 'ج.م' };
    const curr = config.currency || 'ج.م';

    document.getElementById('inv-detail-num').textContent = inv.invoiceNumber;
    document.getElementById('inv-detail-date').textContent = new Date(inv.date).toLocaleString('ar-EG');
    document.getElementById('inv-detail-customer').textContent = `${inv.customerName} ${inv.customerPhone ? '(' + inv.customerPhone + ')' : ''}`;
    const paymentState = this.getPaymentState(inv);
    document.getElementById('inv-detail-status').innerHTML = inv.status === 'refunded'
      ? '<span class="badge badge-danger">فاتورة مسترجعة وملغية</span>'
      : `<span class="badge ${paymentState === 'paid' ? 'badge-success' : paymentState === 'partial' ? 'badge-warning' : 'badge-danger'}">${paymentState === 'paid' ? 'مدفوعة بالكامل' : paymentState === 'partial' ? 'مدفوعة جزئيًا' : 'غير مدفوعة'}</span>`;
    const commission = inv.status === 'refunded' ? 0 : Math.max(0, (Number(inv.netProfit) || 0) * 0.20);
    document.getElementById('inv-detail-customer').textContent =
      `${inv.customerName} ${inv.customerPhone ? '(' + inv.customerPhone + ')' : ''}` +
      (inv.salesRepName ? ` — مندوب: ${inv.salesRepName} — العمولة: ${commission.toFixed(2)} ${curr}` : ' — بدون مندوب');

    const tbody = document.getElementById('inv-detail-items');
    tbody.innerHTML = (inv.items || []).map(it => `
      <tr>
        <td><strong>${it.productName}</strong></td>
        <td>${(it.unitCost || 0).toFixed(2)} ${curr}</td>
        <td>${(it.unitPrice || 0).toFixed(2)} ${curr}</td>
        <td style="text-align:center;">${it.quantity}</td>
        <td><strong>${(it.total || 0).toFixed(2)} ${curr}</strong></td>
        <td><span class="badge badge-success">+${(it.profit || 0).toFixed(2)} ${curr}</span></td>
      </tr>
    `).join('');

    document.getElementById('inv-detail-subtotal').textContent = `${(inv.subtotal || 0).toFixed(2)} ${curr}`;
    document.getElementById('inv-detail-discount').textContent = `${(inv.discount || 0).toFixed(2)} ${curr}`;
    document.getElementById('inv-detail-tax').textContent = `${(inv.taxAmount || 0).toFixed(2)} ${curr}`;
    document.getElementById('inv-detail-total').textContent = `${(inv.total || 0).toFixed(2)} ${curr}`;
    document.getElementById('inv-detail-profit').textContent = `${(inv.netProfit || 0).toFixed(2)} ${curr}`;
    const paidAmount = this.getPaidAmount(inv);
    const remainingAmount = Math.max(0, (Number(inv.total) || 0) - paidAmount);
    document.getElementById('inv-detail-paid').textContent = `${paidAmount.toFixed(2)} ${curr}`;
    document.getElementById('inv-detail-remaining').textContent = `${remainingAmount.toFixed(2)} ${curr}`;

    const printBtn = document.getElementById('btn-modal-reprint');
    if (printBtn) {
      printBtn.onclick = () => this.reprintThermal(inv.id);
    }
    const editButton = document.getElementById('btn-modal-edit-invoice');
    if (editButton) {
      editButton.style.display = inv.status === 'refunded' ? 'none' : 'inline-flex';
      editButton.onclick = () => {
        App.closeModal('modal-invoice-detail');
        this.openEditInvoice(inv.id);
      };
    }

    App.openModal('modal-invoice-detail');
  },

  async reprintThermal(id) {
    const inv = await db.getById('invoices', id);
    if (!inv) return;
    if (window.POS) {
      POS.printThermalReceipt(inv);
    }
  },

  async refundInvoice(id) {
    if (!confirm('هل تريد بالتأكيد استرجاع هذه الفاتورة؟ سيتم إعادة كميات المنتجات إلى المخزن تلقائياً.')) {
      return;
    }
    const reason = prompt('أدخل سبب الإرجاع (اختياري):', 'إرجاع بناءً على رغبة العميل');

    try {
      await db.refundInvoice(id, reason);
      App.toast('تم استرجاع الفاتورة وإعادة المنتجات إلى المخزن بنجاح', 'success');
      await this.render();
      if (window.ProductsManager) await ProductsManager.render();
      if (window.POS) await POS.refreshCatalog();
      if (window.App) await App.updateDashboard();
    } catch (err) {
      console.error(err);
      App.toast(err.message || 'تعذر استرجاع الفاتورة', 'error');
    }
  },

  async deleteInvoice(id) {
    const invoice = await db.getById('invoices', id);
    if (!invoice) {
      App.toast('الفاتورة غير موجودة', 'error');
      return;
    }

    const stockMessage = invoice.status === 'refunded'
      ? 'لن يؤثر الحذف على المخزون لأن الفاتورة مسترجعة مسبقاً.'
      : 'سيتم إرجاع كميات الأصناف إلى المخزون قبل حذف الفاتورة.';

    if (!confirm(`هل تريد حذف الفاتورة ${invoice.invoiceNumber} نهائياً؟\n${stockMessage}\nلا يمكن التراجع عن هذا الإجراء.`)) {
      return;
    }

    try {
      await db.deleteInvoice(id);
      App.toast('تم حذف الفاتورة بنجاح', 'success');
      await this.render();
      if (window.ProductsManager) await ProductsManager.render();
      if (window.POS) await POS.refreshCatalog();
      if (window.InventoryManager) await InventoryManager.render();
      if (window.App) await App.updateDashboard();
    } catch (err) {
      console.error(err);
      App.toast(err.message || 'تعذر حذف الفاتورة', 'error');
    }
  }
};
