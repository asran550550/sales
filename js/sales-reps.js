const SalesRepsManager = {
  editingId: null,
  editingCommissionPaid: 0,

  async init() {
    this.bindEvents();
    await this.render();
  },

  bindEvents() {
    document.getElementById('btn-add-sales-rep')?.addEventListener('click', () => this.openModal());
    document.getElementById('form-sales-rep')?.addEventListener('submit', (event) => this.save(event));
    document.getElementById('sales-reps-table-body')?.addEventListener('click', event => {
      const button = event.target.closest('[data-pay-sales-rep]');
      if (button) this.openPaymentModal(Number(button.dataset.paySalesRep));
    });
    document.getElementById('form-sales-rep-payment')?.addEventListener('submit', event => this.payCommission(event));
  },

  openModal(rep = null) {
    this.editingId = rep ? rep.id : null;
    this.editingCommissionPaid = rep ? Number(rep.commissionPaid) || 0 : 0;
    document.getElementById('sales-rep-modal-title').textContent = rep ? 'تعديل مندوب المبيعات' : 'إضافة مندوب مبيعات';
    document.getElementById('sales-rep-code').value = rep?.code || '';
    document.getElementById('sales-rep-name').value = rep?.name || '';
    document.getElementById('sales-rep-phone').value = rep?.phone || '';
    document.getElementById('sales-rep-notes').value = rep?.notes || '';
    document.getElementById('sales-rep-active').checked = rep ? rep.active !== false : true;
    App.openModal('modal-sales-rep');
  },

  async save(event) {
    event.preventDefault();
    const name = document.getElementById('sales-rep-name').value.trim();
    if (!name) {
      App.toast('اكتب اسم مندوب المبيعات', 'error');
      return;
    }

    const rep = {
      id: this.editingId,
      code: document.getElementById('sales-rep-code').value.trim(),
      name,
      phone: document.getElementById('sales-rep-phone').value.trim(),
      notes: document.getElementById('sales-rep-notes').value.trim(),
      active: document.getElementById('sales-rep-active').checked,
      commissionPaid: this.editingCommissionPaid,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    try {
      if (this.editingId) await db.update('salesReps', rep);
      else await db.add('salesReps', rep);
      App.closeModal('modal-sales-rep');
      App.toast(this.editingId ? 'تم تعديل مندوب المبيعات' : 'تم إضافة مندوب المبيعات', 'success');
      await this.render();
    } catch (err) {
      App.toast(err.message || 'تعذر حفظ مندوب المبيعات', 'error');
    }
  },

  async deleteRep(id) {
    const reps = await db.getAll('salesReps');
    const rep = reps.find(item => Number(item.id) === Number(id));
    if (!rep || !confirm(`هل تريد حذف مندوب المبيعات "${rep.name}"؟`)) return;
    try {
      await db.delete('salesReps', id);
      App.toast('تم حذف مندوب المبيعات', 'success');
      await this.render();
    } catch (err) {
      App.toast(err.message || 'تعذر حذف المندوب', 'error');
    }
  },

  async openPaymentModal(id) {
    try {
      const [rep, invoices, config] = await Promise.all([
        db.getById('salesReps', id),
        db.getAll('invoices'),
        db.getSetting('appConfig')
      ]);
      if (!rep) throw new Error('المندوب غير موجود');

      const financials = this.getFinancials(rep, invoices);
      if (financials.remaining <= 0) {
        App.toast('لا يوجد رصيد متاح للصرف', 'error');
        return;
      }

      this.paymentRepId = id;
      document.getElementById('sales-rep-payment-name').textContent = rep.name;
      document.getElementById('sales-rep-payment-balance').textContent =
        `${financials.remaining.toFixed(2)} ${(config && config.currency) || 'ج.م'}`;
      const amountInput = document.getElementById('sales-rep-payment-amount');
      amountInput.value = '';
      amountInput.max = financials.remaining.toFixed(2);
      App.openModal('modal-sales-rep-payment');
    } catch (err) {
      App.toast(err.message || 'تعذر تحميل رصيد المندوب', 'error');
    }
  },

  async payCommission(event) {
    event.preventDefault();
    const amount = Number(document.getElementById('sales-rep-payment-amount').value);
    try {
      await db.paySalesRep(this.paymentRepId, amount);
      App.closeModal('modal-sales-rep-payment');
      App.toast('تم صرف المبلغ وخصمه من رصيد المندوب', 'success');
      await this.render();
    } catch (err) {
      App.toast(err.message || 'تعذر صرف المبلغ', 'error');
    }
  },

  getFinancials(rep, invoices) {
    const assigned = (invoices || []).filter(invoice =>
      invoice.status !== 'refunded' && (
        Number(invoice.salesRepId) === Number(rep.id) ||
        (!invoice.salesRepId && invoice.salesRepName === rep.name)
      )
    );
    const sales = assigned.reduce((sum, invoice) => sum + (Number(invoice.total) || 0), 0);
    const profit = assigned.reduce((sum, invoice) => sum + (Number(invoice.netProfit) || 0), 0);
    const commission = assigned.reduce((sum, invoice) =>
      sum + Math.max(0, (Number(invoice.netProfit) || 0) * 0.20), 0);
    const paid = Number(rep.commissionPaid) || 0;
    return {
      assigned,
      sales,
      profit,
      commission,
      paid,
      remaining: Math.max(0, Math.round((commission - paid) * 100) / 100)
    };
  },

  async render() {
    const reps = await db.getAll('salesReps');
    const invoices = await db.getAll('invoices');
    const config = (await db.getSetting('appConfig')) || { currency: 'ج.م' };
    const curr = config.currency || 'ج.م';
    const completed = invoices.filter(invoice => invoice.status !== 'refunded');

    document.getElementById('sales-reps-count').textContent = `${reps.length} مندوب`;

    document.getElementById('sales-reps-table-body').innerHTML = reps.length ? reps.map(rep => {
      const { assigned, sales, profit, commission, paid, remaining } = this.getFinancials(rep, completed);

      return `
        <tr>
          <td><strong>${rep.code || '-'}</strong></td>
          <td><strong>${rep.name}</strong></td>
          <td>${rep.phone || '-'}</td>
          <td>${assigned.length}</td>
          <td>${sales.toFixed(2)} ${curr}</td>
          <td>${profit.toFixed(2)} ${curr}</td>
          <td><strong style="color:var(--success);">${commission.toFixed(2)} ${curr}</strong></td>
          <td>${paid.toFixed(2)} ${curr}</td>
          <td><strong>${remaining.toFixed(2)} ${curr}</strong></td>
          <td><span class="badge ${rep.active !== false ? 'badge-success' : 'badge-secondary'}">${rep.active !== false ? 'نشط' : 'متوقف'}</span></td>
          <td>
            <div style="display:flex; gap:.35rem;">
              <button class="btn btn-sm btn-primary" data-pay-sales-rep="${Number(rep.id)}" ${remaining <= 0 ? 'disabled' : ''}>صرف مبلغ</button>
              <button class="btn btn-sm btn-secondary" onclick='SalesRepsManager.openModal(${JSON.stringify(rep).replace(/'/g, '&#39;')})'>تعديل</button>
              <button class="btn btn-sm btn-danger" onclick="SalesRepsManager.deleteRep(${rep.id})">حذف</button>
            </div>
          </td>
        </tr>`;
    }).join('') : '<tr><td colspan="11" style="text-align:center;padding:2rem;color:var(--text-muted);">لا يوجد مندوبو مبيعات</td></tr>';
  }
};
