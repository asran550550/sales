const CustomersManager = {
  customers: [],
  invoices: [],

  async init() {
    document.getElementById('btn-add-customer')?.addEventListener('click', () => this.openForm());
    document.getElementById('customers-search')?.addEventListener('input', () => this.renderTable());
    document.getElementById('form-customer')?.addEventListener('submit', event => this.save(event));
    document.getElementById('customers-table-body')?.addEventListener('click', event => {
      const button = event.target.closest('[data-customer-action]');
      if (!button) return;
      const id = Number(button.dataset.id);
      if (button.dataset.customerAction === 'edit') this.openForm(this.customers.find(customer => Number(customer.id) === id));
      if (button.dataset.customerAction === 'delete') this.remove(id);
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

  renderTable() {
    const body = document.getElementById('customers-table-body');
    const count = document.getElementById('customers-count');
    if (!body) return;

    const query = (document.getElementById('customers-search')?.value || '').trim().toLowerCase();
    const visible = this.customers.filter(customer =>
      !query || `${customer.name || ''} ${customer.phone || ''}`.toLowerCase().includes(query)
    );
    if (count) count.textContent = `${this.customers.length} عميل`;
    if (!visible.length) {
      body.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:1.5rem;">${query ? 'لا توجد نتائج مطابقة' : 'لا يوجد عملاء مسجلون بعد'}</td></tr>`;
      return;
    }

    body.innerHTML = visible.map(customer => {
      const customerInvoices = this.invoices.filter(invoice => {
        if (invoice.status === 'refunded') return false;
        if (Number(invoice.customerId) === Number(customer.id)) return true;
        if (invoice.customerId) return false;
        if (customer.phone && invoice.customerPhone) return String(customer.phone).trim() === String(invoice.customerPhone).trim();
        return !customer.phone && String(customer.name || '').trim() === String(invoice.customerName || '').trim();
      });
      const total = customerInvoices.reduce((sum, invoice) => sum + (Number(invoice.total) || 0), 0);
      const remaining = customerInvoices.reduce((sum, invoice) => {
        const paid = Number(invoice.paidAmount) || 0;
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
          <button type="button" class="btn btn-sm btn-secondary" data-customer-action="edit" data-id="${Number(customer.id)}">تعديل</button>
          <button type="button" class="btn btn-sm btn-danger" data-customer-action="delete" data-id="${Number(customer.id)}">حذف</button>
        </td>
      </tr>`;
    }).join('');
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
