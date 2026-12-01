const SalesRepsManager = {
  editingId: null,

  async init() {
    this.bindEvents();
    await this.render();
  },

  bindEvents() {
    document.getElementById('btn-add-sales-rep')?.addEventListener('click', () => this.openModal());
    document.getElementById('form-sales-rep')?.addEventListener('submit', (event) => this.save(event));
  },

  openModal(rep = null) {
    this.editingId = rep ? rep.id : null;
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

  async render() {
    const reps = await db.getAll('salesReps');
    const invoices = await db.getAll('invoices');
    const config = (await db.getSetting('appConfig')) || { currency: 'ج.م' };
    const curr = config.currency || 'ج.م';
    const completed = invoices.filter(invoice => invoice.status !== 'refunded');

    document.getElementById('sales-reps-count').textContent = `${reps.length} مندوب`;

    document.getElementById('sales-reps-table-body').innerHTML = reps.length ? reps.map(rep => {
      const assigned = completed.filter(invoice =>
        Number(invoice.salesRepId) === Number(rep.id) ||
        (!invoice.salesRepId && invoice.salesRepName === rep.name)
      );
      const sales = assigned.reduce((sum, invoice) => sum + (Number(invoice.total) || 0), 0);
      const profit = assigned.reduce((sum, invoice) => sum + (Number(invoice.netProfit) || 0), 0);
      const commission = assigned.reduce((sum, invoice) => {
        const amount = Number(invoice.commissionAmount);
        return sum + (Number.isFinite(amount) ? amount : Math.max(0, (Number(invoice.netProfit) || 0) * 0.10));
      }, 0);

      return `
        <tr>
          <td><strong>${rep.code || '-'}</strong></td>
          <td><strong>${rep.name}</strong></td>
          <td>${rep.phone || '-'}</td>
          <td>${assigned.length}</td>
          <td>${sales.toFixed(2)} ${curr}</td>
          <td>${profit.toFixed(2)} ${curr}</td>
          <td><strong style="color:var(--success);">${commission.toFixed(2)} ${curr}</strong></td>
          <td><span class="badge ${rep.active !== false ? 'badge-success' : 'badge-secondary'}">${rep.active !== false ? 'نشط' : 'متوقف'}</span></td>
          <td>
            <div style="display:flex; gap:.35rem;">
              <button class="btn btn-sm btn-secondary" onclick='SalesRepsManager.openModal(${JSON.stringify(rep).replace(/'/g, '&#39;')})'>تعديل</button>
              <button class="btn btn-sm btn-danger" onclick="SalesRepsManager.deleteRep(${rep.id})">حذف</button>
            </div>
          </td>
        </tr>`;
    }).join('') : '<tr><td colspan="9" style="text-align:center;padding:2rem;color:var(--text-muted);">لا يوجد مندوبو مبيعات</td></tr>';
  }
};
