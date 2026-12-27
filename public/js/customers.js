const CustomersManager = {
  customers: [],
  invoices: [],

  async init() {
    document.getElementById('btn-add-customer')?.addEventListener('click', () => this.openForm());
    document.getElementById('btn-import-legacy-customers')?.addEventListener('click', () => this.importLegacyCustomers());
    document.getElementById('customers-search')?.addEventListener('input', () => this.renderTable());
    document.getElementById('customers-purchases-sort')?.addEventListener('change', () => this.renderTable());
    document.getElementById('form-customer')?.addEventListener('submit', event => this.save(event));
    document.getElementById('customers-table-body')?.addEventListener('click', event => {
      const button = event.target.closest('[data-customer-action]');
      if (!button) return;
      const id = Number(button.dataset.id);
      if (button.dataset.customerAction === 'edit') this.openForm(this.customers.find(customer => Number(customer.id) === id));
      if (button.dataset.customerAction === 'delete') this.remove(id);
      if (button.dataset.customerAction === 'history') this.openPurchaseHistory(id);
    });
    await this.render();
  },

  escape(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  },

  async render() {
    const [customers, invoices] = await Promise.all([db.getAll('customers'), db.getAll('invoices')]);
    this.customers = Array.isArray(customers) ? customers : [];
    this.invoices = Array.isArray(invoices) ? invoices : [];
    this.renderTable();
  },

  async importLegacyCustomers() {
    try {
      const result = await db.migrateLegacyCustomers();
      await this.render();
      if (window.POS) await POS.populateCustomers();
      App.toast(
        `تمت إضافة ${Number(result.created) || 0} عميل وربط ${Number(result.linked) || 0} فاتورة`,
        'success'
      );
    } catch (error) {
      App.toast(error.message || 'تعذر استيراد العملاء من الفواتير القديمة', 'error');
    }
  },

  renderTable() {
    const body = document.getElementById('customers-table-body');
    const count = document.getElementById('customers-count');
    if (!body) return;

    const query = (document.getElementById('customers-search')?.value || '').trim().toLowerCase();
    let visible = this.customers.filter(customer =>
      !query || `${customer.name || ''} ${customer.phone || ''}`.toLowerCase().includes(query)
    );
    const sortMode = document.getElementById('customers-purchases-sort')?.value || 'name';
    if (sortMode === 'purchases-desc' || sortMode === 'purchases-asc') {
      const getTotalPurchases = customer => this.getCustomerInvoices(customer)
        .filter(invoice => invoice.status !== 'refunded')
        .reduce((sum, invoice) => sum + (Number(invoice.total) || 0), 0);
      visible = [...visible].sort((a, b) => {
        const difference = getTotalPurchases(a) - getTotalPurchases(b);
        return sortMode === 'purchases-desc'
          ? -difference || String(a.name || '').localeCompare(String(b.name || ''), 'ar')
          : difference || String(a.name || '').localeCompare(String(b.name || ''), 'ar');
      });
    } else {
      visible = [...visible].sort((a, b) =>
        String(a.name || '').localeCompare(String(b.name || ''), 'ar')
      );
    }
    if (count) count.textContent = `${this.customers.length} عميل`;
    if (!visible.length) {
      body.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:1.5rem;">${query ? 'لا توجد نتائج مطابقة' : 'لا يوجد عملاء مسجلون بعد'}</td></tr>`;
      return;
    }

    body.innerHTML = visible.map(customer => {
      const allCustomerInvoices = this.getCustomerInvoices(customer);
      const customerInvoices = allCustomerInvoices.filter(invoice => invoice.status !== 'refunded');
      const total = customerInvoices.reduce((sum, invoice) => sum + (Number(invoice.total) || 0), 0);
      const remaining = customerInvoices.reduce((sum, invoice) => {
        const paid = this.getInvoicePaidAmount(invoice);
        return sum + Math.max(0, (Number(invoice.total) || 0) - paid);
      }, 0);
      return `<tr>
        <td>${this.escape(customer.name)}</td>
        <td>${this.escape(customer.phone || '-')}</td>
        <td>${this.escape(customer.address || '-')}</td>
        <td>${customerInvoices.length}</td>
        <td>${total.toFixed(2)} ج.م</td>
        <td>${remaining.toFixed(2)} ج.م</td>
        <td>
          <button type="button" class="btn btn-sm btn-primary" data-customer-action="history" data-id="${Number(customer.id)}">سجل المشتريات (${allCustomerInvoices.length})</button>
          <button type="button" class="btn btn-sm btn-secondary" data-customer-action="edit" data-id="${Number(customer.id)}">تعديل</button>
          <button type="button" class="btn btn-sm btn-danger" data-customer-action="delete" data-id="${Number(customer.id)}">حذف</button>
        </td>
      </tr>`;
    }).join('');
  },

  getCustomerInvoices(customer) {
    return this.invoices.filter(invoice => {
      if (Number(invoice.customerId) === Number(customer.id)) return true;
      if (invoice.customerId) return false;
      if (customer.phone && invoice.customerPhone) {
        return String(customer.phone).trim() === String(invoice.customerPhone).trim();
      }
      return String(customer.name || '').trim() === String(invoice.customerName || '').trim();
    });
  },

  getInvoicePaidAmount(invoice) {
    const total = Math.max(0, Number(invoice.total) || 0);
    if (invoice.paidAmount == null) return invoice.paymentMethod === 'credit' ? 0 : total;
    return Math.max(0, Math.min(total, Number(invoice.paidAmount) || 0));
  },

  async openPurchaseHistory(id) {
    await this.render();
    const customer = this.customers.find(item => Number(item.id) === Number(id));
    if (!customer) return;

    const invoices = this.getCustomerInvoices(customer).sort((a, b) => new Date(b.date) - new Date(a.date));
    const activeInvoices = invoices.filter(invoice => invoice.status !== 'refunded');
    const total = activeInvoices.reduce((sum, invoice) => sum + (Number(invoice.total) || 0), 0);
    const paid = activeInvoices.reduce((sum, invoice) => sum + this.getInvoicePaidAmount(invoice), 0);
    const remaining = Math.max(0, total - paid);
    const config = (await db.getSetting('appConfig')) || {};
    const currency = config.currency || 'ج.م';

    document.getElementById('customer-history-name').textContent = customer.name || '';
    document.getElementById('customer-history-summary').textContent =
      `${invoices.length} فاتورة | إجمالي المشتريات: ${total.toFixed(2)} ${currency} | المدفوع: ${paid.toFixed(2)} ${currency} | المتبقي: ${remaining.toFixed(2)} ${currency}`;

    const body = document.getElementById('customer-history-table-body');
    if (!invoices.length) {
      body.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:1.5rem;">لا توجد فواتير مسجلة لهذا العميل بعد</td></tr>';
    } else {
      body.innerHTML = invoices.map(invoice => {
        const invoiceTotal = Math.max(0, Number(invoice.total) || 0);
        const invoicePaid = this.getInvoicePaidAmount(invoice);
        const invoiceRemaining = invoice.status === 'refunded' ? 0 : Math.max(0, invoiceTotal - invoicePaid);
        const paymentState = invoicePaid >= invoiceTotal && invoiceTotal > 0
          ? 'مدفوعة بالكامل'
          : invoicePaid > 0 ? 'مدفوعة جزئياً' : 'غير مدفوعة';
        const stateLabel = invoice.status === 'refunded' ? 'مسترجعة' : paymentState;
        const stateClass = invoice.status === 'refunded'
          ? 'badge-danger'
          : invoiceRemaining === 0 ? 'badge-success' : invoicePaid > 0 ? 'badge-warning' : 'badge-danger';
        const date = new Date(invoice.date);
        const dateLabel = Number.isNaN(date.getTime()) ? '-' : date.toLocaleDateString('ar-EG');
        const products = (Array.isArray(invoice.items) ? invoice.items : [])
          .map(item => `${item.productName || 'منتج'} (${Number(item.quantity) || 0})`)
          .join('، ');
        return `<tr style="${invoice.status === 'refunded' ? 'opacity:.65;' : ''}">
          <td>${dateLabel}</td>
          <td>${this.escape(invoice.invoiceNumber || '-')}</td>
          <td>${this.escape(products || '-')}</td>
          <td>${invoiceTotal.toFixed(2)} ${currency}</td>
          <td>${invoicePaid.toFixed(2)} ${currency}</td>
          <td>${invoiceRemaining.toFixed(2)} ${currency}</td>
          <td><span class="badge ${stateClass}">${stateLabel}</span></td>
        </tr>`;
      }).join('');
    }
    App.openModal('modal-customer-history');
  },

  openForm(customer = null) {
    document.getElementById('form-customer')?.reset();
    document.getElementById('customer-id').value = customer?.id || '';
    document.getElementById('customer-name').value = customer?.name || '';
    document.getElementById('customer-phone').value = customer?.phone || '';
    document.getElementById('customer-address').value = customer?.address || '';
    document.getElementById('customer-notes').value = customer?.notes || '';
    document.getElementById('customer-modal-title').textContent = customer ? 'تعديل بيانات العميل' : 'إضافة عميل';
    App.openModal('modal-customer');
  },

  async save(event) {
    event.preventDefault();
    const id = document.getElementById('customer-id').value;
    const customer = {
      name: document.getElementById('customer-name').value.trim(),
      phone: document.getElementById('customer-phone').value.trim(),
      address: document.getElementById('customer-address').value.trim(),
      notes: document.getElementById('customer-notes').value.trim()
    };
    if (!customer.name) {
      App.toast('اسم العميل مطلوب', 'error');
      return;
    }
    if (customer.phone && this.customers.some(existing =>
      String(existing.phone || '').trim() === customer.phone && Number(existing.id) !== Number(id)
    )) {
      App.toast('رقم الهاتف مسجل لعميل آخر', 'error');
      return;
    }

    try {
      const result = id
        ? await db.update('customers', { ...customer, id: Number(id) })
        : await db.add('customers', customer);
      if (result?.error) throw new Error(result.error);
      App.closeModal('modal-customer');
      App.toast(id ? 'تم تحديث بيانات العميل' : 'تمت إضافة العميل', 'success');
      await this.render();
    } catch (error) {
      App.toast(error.message || 'تعذر حفظ بيانات العميل', 'error');
    }
  },

  async remove(id) {
    const customer = this.customers.find(item => Number(item.id) === Number(id));
    if (!customer || !confirm(`هل تريد حذف العميل "${customer.name}"؟ ستظل بيانات الفواتير السابقة محفوظة.`)) return;
    try {
      const result = await db.delete('customers', id);
      if (result?.error) throw new Error(result.error);
      App.toast('تم حذف العميل', 'success');
      await this.render();
    } catch (error) {
      App.toast(error.message || 'تعذر حذف العميل', 'error');
    }
  }
};
