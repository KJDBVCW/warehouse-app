import { getDb } from '../../db/connection.js';
import { forbidden, notFound, ruleViolation } from '../../core/errors/index.js';
import { hasPermission } from '../../core/permissions/index.js';
import { canUseWarehouse } from '../../core/warehouseScope.js';

const db = () => getDb();

export const SUPPORTED_REF_TYPES = ['NK', 'XK', 'CK', 'LR', 'DK', 'LSX', 'KK', 'DMH', 'DBH', 'HD', 'BBCL'];

const INV_FN = {
  NK: 'INV_RECEIPT',
  XK: 'INV_ISSUE',
  CK: 'INV_TRANSFER',
  LR: 'INV_ASSEMBLY',
  DK: 'OPENING_BALANCE',
};

const TYPE_LABEL = {
  NK: 'Phiếu nhập kho',
  XK: 'Phiếu xuất kho',
  CK: 'Phiếu chuyển kho',
  LR: 'Phiếu lắp ráp / tháo dỡ',
  DK: 'Số dư đầu kỳ',
  LSX: 'Lệnh sản xuất',
  KK: 'Phiếu kiểm kê',
  DMH: 'Đơn mua hàng',
  DBH: 'Đơn bán hàng',
  HD: 'Hóa đơn',
  BBCL: 'Biên bản chênh lệch',
};

const STATUS_LABEL = {
  draft: 'Nháp',
  counting: 'Đang kiểm kê',
  pending_l1: 'Chờ duyệt cấp 1',
  pending_l2: 'Chờ duyệt cấp 2',
  approved: 'Đã duyệt',
  posted: 'Đã ghi sổ',
  closed: 'Đã đóng',
  cancelled: 'Đã hủy',
  active: 'Hiệu lực',
  pending: 'Chờ xử lý',
  in_progress: 'Đang xử lý',
  resolved: 'Đã xử lý',
};

const DENY_REASON = 'Bạn không có quyền xem chứng từ này';

function canViewInvDoc(actor, row) {
  const fn = INV_FN[row.doc_type];
  if (!fn) return false;
  if (!hasPermission(actor, fn, 'view') && !hasPermission(actor, fn, 'approve')) return false;
  if (row.doc_type === 'CK' && row.dest_warehouse_id) {
    return canUseWarehouse(actor, row.warehouse_id) || canUseWarehouse(actor, row.dest_warehouse_id);
  }
  return canUseWarehouse(actor, row.warehouse_id);
}

function canViewByType(actor, type, raw) {
  if (INV_FN[type]) return canViewInvDoc(actor, raw);
  if (type === 'DMH') {
    return (
      hasPermission(actor, 'PURCHASE_ORDER', 'view') ||
      hasPermission(actor, 'PURCHASE_ORDER', 'approve') ||
      hasPermission(actor, 'INV_RECEIPT', 'create')
    );
  }
  if (type === 'DBH') {
    return (
      hasPermission(actor, 'SALES_ORDER', 'view') ||
      hasPermission(actor, 'SALES_ORDER', 'approve') ||
      hasPermission(actor, 'INV_ISSUE', 'create')
    );
  }
  if (type === 'HD') {
    return hasPermission(actor, 'INVOICE', 'view');
  }
  if (type === 'LSX') {
    if (!hasPermission(actor, 'PRODUCTION_ORDER', 'view') && !hasPermission(actor, 'PRODUCTION_ORDER', 'approve')) {
      return false;
    }
    return canUseWarehouse(actor, raw.material_warehouse_id) || canUseWarehouse(actor, raw.finished_warehouse_id);
  }
  if (type === 'KK') {
    if (!hasPermission(actor, 'STOCKTAKE', 'view') && !hasPermission(actor, 'STOCKTAKE', 'approve')) {
      return false;
    }
    return canUseWarehouse(actor, raw.warehouse_id);
  }
  if (type === 'BBCL') {
    if (!hasPermission(actor, 'INV_TRANSFER', 'view')) return false;
    return canUseWarehouse(actor, raw.from_warehouse_id) || canUseWarehouse(actor, raw.to_warehouse_id);
  }
  return false;
}

function formatRefItem(type, raw, relation, relationLabel, actor) {
  if (!raw) return null;
  const docNo = type === 'HD' ? `${raw.serial_no}/${raw.invoice_no}` : raw.doc_no;
  const canOpen = canViewByType(actor, type, raw);
  if (!canOpen) {
    return {
      type,
      typeLabel: TYPE_LABEL[type] || type,
      id: null,
      docNo,
      docDate: null,
      postingDate: null,
      status: null,
      statusLabel: null,
      relation,
      relationLabel: relationLabel || TYPE_LABEL[type] || type,
      canOpen: false,
      denyReason: DENY_REASON,
    };
  }
  const docDate = type === 'HD' ? raw.invoice_date : raw.doc_date ?? null;
  const postingDate = type === 'HD' ? raw.posting_date ?? raw.invoice_date : raw.posting_date ?? raw.doc_date ?? null;
  return {
    type,
    typeLabel: TYPE_LABEL[type] || type,
    id: raw.id,
    docNo,
    docDate,
    postingDate,
    status: raw.status ?? null,
    statusLabel: STATUS_LABEL[raw.status] ?? raw.status ?? '',
    relation,
    relationLabel: relationLabel || TYPE_LABEL[type] || type,
    canOpen: true,
    denyReason: null,
  };
}

function normalizeType(rawType) {
  const t = String(rawType ?? '').trim().toUpperCase();
  if (t === 'TRANSFER_DISCREPANCY') return 'BBCL';
  if (!SUPPORTED_REF_TYPES.includes(t)) {
    throw ruleViolation('INVALID_DOC_TYPE', `Loại chứng từ tham chiếu không hợp lệ: ${rawType}`);
  }
  return t;
}

function addUnique(list, seen, item) {
  if (!item) return;
  const key = `${item.type}:${item.docNo}`;
  if (seen.has(key)) return;
  seen.add(key);
  list.push(item);
}

function invReasonLabel(doc) {
  if (doc.doc_type === 'NK') {
    if (doc.reason === 'purchase') return 'Phiếu nhập mua';
    if (doc.reason === 'sales_return') return 'Hàng bán trả lại';
    if (doc.reason === 'production_finished') return 'Nhập thành phẩm SX';
    if (doc.reason === 'production_scrap') return 'Nhập phế liệu SX';
    if (doc.reason === 'material_return') return 'Trả NVL thừa';
    if (doc.reason === 'stocktake_surplus') return 'Nhập thừa kiểm kê';
    return 'Phiếu nhập kho';
  }
  if (doc.doc_type === 'XK') {
    if (doc.reason === 'sales') return 'Phiếu xuất bán';
    if (doc.reason === 'supplier_return') return 'Trả hàng NCC';
    if (doc.reason === 'production_material') return 'Xuất NVL sản xuất';
    if (doc.reason === 'stocktake_shortage') return 'Xuất thiếu kiểm kê';
    if (doc.reason === 'transfer_loss') return 'Xuất hao hụt chuyển kho';
    return 'Phiếu xuất kho';
  }
  return TYPE_LABEL[doc.doc_type] || doc.doc_type;
}

function resolveInvDocReferences(doc, actor, out, seen) {
  // 1. Chứng từ gốc (source_type / source_id)
  if (doc.source_type && doc.source_id) {
    if (doc.source_type === 'DMH') {
      const po = db().prepare('SELECT * FROM purchase_orders WHERE id = ?').get(doc.source_id);
      addUnique(out, seen, formatRefItem('DMH', po, 'source', 'Đơn mua hàng', actor));
    } else if (doc.source_type === 'DBH') {
      const so = db().prepare('SELECT * FROM sales_orders WHERE id = ?').get(doc.source_id);
      addUnique(out, seen, formatRefItem('DBH', so, 'source', 'Đơn bán hàng', actor));
    } else if (doc.source_type === 'LSX') {
      const lsx = db().prepare('SELECT * FROM production_orders WHERE id = ?').get(doc.source_id);
      addUnique(out, seen, formatRefItem('LSX', lsx, 'source', 'Lệnh sản xuất', actor));
    } else if (doc.source_type === 'KK') {
      const kk = db().prepare('SELECT * FROM stocktakes WHERE id = ?').get(doc.source_id);
      addUnique(out, seen, formatRefItem('KK', kk, 'source', 'Phiếu kiểm kê', actor));
    } else if (doc.source_type === 'TRANSFER_DISCREPANCY') {
      const bbcl = db().prepare('SELECT * FROM transfer_discrepancies WHERE id = ?').get(doc.source_id);
      if (bbcl) {
        addUnique(out, seen, formatRefItem('BBCL', bbcl, 'source', 'Biên bản chênh lệch', actor));
        const ck = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(bbcl.document_id);
        addUnique(out, seen, formatRefItem('CK', ck, 'origin_transfer', 'Phiếu chuyển kho gốc', actor));
      }
    } else if (['NK', 'XK', 'CK', 'LR', 'DK'].includes(doc.source_type)) {
      const src = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(doc.source_id);
      if (src) {
        const lbl =
          doc.doc_type === 'XK' && doc.reason === 'supplier_return'
            ? 'Phiếu nhập gốc'
            : doc.doc_type === 'NK' && doc.reason === 'sales_return'
              ? 'Phiếu xuất gốc'
              : TYPE_LABEL[src.doc_type];
        addUnique(out, seen, formatRefItem(src.doc_type, src, 'source', lbl, actor));
      }
    }
  }

  // 2. Chứng từ kho con trỏ ngược về phiếu này (vd: NK -> XK trả NCC; XK -> NK hàng bán trả lại)
  const children = db()
    .prepare('SELECT * FROM inventory_documents WHERE source_type = ? AND source_id = ? ORDER BY id ASC')
    .all(doc.doc_type, doc.id);
  for (const ch of children) {
    addUnique(out, seen, formatRefItem(ch.doc_type, ch, 'child', invReasonLabel(ch), actor));
  }

  // 3. Hóa đơn liên kết qua invoice_document_links
  const invoices = db()
    .prepare(
      `SELECT inv.*
       FROM invoices inv
       JOIN invoice_document_links l ON l.invoice_id = inv.id
       WHERE l.document_id = ?
       ORDER BY inv.id ASC`,
    )
    .all(doc.id);
  for (const inv of invoices) {
    const lbl = inv.direction === 'purchase' ? 'Hóa đơn mua' : 'Hóa đơn bán';
    addUnique(out, seen, formatRefItem('HD', inv, 'invoice', lbl, actor));
  }

  // 4. Với CK: biên bản chênh lệch & phiếu xử lý chênh lệch
  if (doc.doc_type === 'CK') {
    const discs = db()
      .prepare('SELECT * FROM transfer_discrepancies WHERE document_id = ? ORDER BY id ASC')
      .all(doc.id);
    for (const d of discs) {
      addUnique(out, seen, formatRefItem('BBCL', d, 'discrepancy', 'Biên bản chênh lệch', actor));
      if (d.resolution_doc_id) {
        const rdoc = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(d.resolution_doc_id);
        if (rdoc) {
          addUnique(out, seen, formatRefItem(rdoc.doc_type, rdoc, 'discrepancy_resolution', 'Phiếu xử lý chênh lệch', actor));
        }
      }
    }
  }

  // 5. Với NK / XK: phiếu kiểm kê sinh ra phiếu này (qua surplus_doc_id / shortage_doc_id)
  if (doc.doc_type === 'NK' || doc.doc_type === 'XK') {
    const sts = db()
      .prepare('SELECT * FROM stocktakes WHERE surplus_doc_id = ? OR shortage_doc_id = ? ORDER BY id ASC')
      .all(doc.id, doc.id);
    for (const st of sts) {
      addUnique(out, seen, formatRefItem('KK', st, 'stocktake', 'Phiếu kiểm kê', actor));
    }
  }

  // 6. Chứng từ điều chỉnh (TV5) 2 chiều
  if (doc.adjusted_document_id) {
    const orig = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(doc.adjusted_document_id);
    if (orig) {
      addUnique(out, seen, formatRefItem(orig.doc_type, orig, 'adjusted_original', 'Chứng từ gốc được điều chỉnh', actor));
    }
  }
  const adjs = db()
    .prepare('SELECT * FROM inventory_documents WHERE adjusted_document_id = ? ORDER BY id ASC')
    .all(doc.id);
  for (const a of adjs) {
    addUnique(out, seen, formatRefItem(a.doc_type, a, 'adjustment', 'Phiếu điều chỉnh', actor));
  }
}

function collectReferencesForRecord(type, raw, actor) {
  const out = [];
  const seen = new Set();

  if (INV_FN[type]) {
    resolveInvDocReferences(raw, actor, out, seen);
    return out;
  }

  if (type === 'DMH') {
    const nks = db()
      .prepare("SELECT * FROM inventory_documents WHERE source_type = 'DMH' AND source_id = ? ORDER BY id ASC")
      .all(raw.id);
    const invDocIds = [];
    for (const nk of nks) {
      invDocIds.push(nk.id);
      addUnique(out, seen, formatRefItem(nk.doc_type, nk, 'receipt', invReasonLabel(nk), actor));
      // Trả hàng NCC từ phiếu nhập kho này
      const rets = db()
        .prepare("SELECT * FROM inventory_documents WHERE source_type = 'NK' AND source_id = ? ORDER BY id ASC")
        .all(nk.id);
      for (const ret of rets) {
        invDocIds.push(ret.id);
        addUnique(out, seen, formatRefItem(ret.doc_type, ret, 'supplier_return', invReasonLabel(ret), actor));
      }
    }
    if (invDocIds.length) {
      const ph = invDocIds.map(() => '?').join(',');
      const invs = db()
        .prepare(
          `SELECT DISTINCT inv.*
           FROM invoices inv
           JOIN invoice_document_links l ON l.invoice_id = inv.id
           WHERE l.document_id IN (${ph})
           ORDER BY inv.id ASC`,
        )
        .all(...invDocIds);
      for (const inv of invs) {
        addUnique(out, seen, formatRefItem('HD', inv, 'invoice', 'Hóa đơn mua', actor));
      }
    }
    return out;
  }

  if (type === 'DBH') {
    const xks = db()
      .prepare("SELECT * FROM inventory_documents WHERE source_type = 'DBH' AND source_id = ? ORDER BY id ASC")
      .all(raw.id);
    const invDocIds = [];
    for (const xk of xks) {
      invDocIds.push(xk.id);
      addUnique(out, seen, formatRefItem(xk.doc_type, xk, 'issue', invReasonLabel(xk), actor));
      // Hàng bán trả lại từ phiếu xuất kho này
      const rets = db()
        .prepare("SELECT * FROM inventory_documents WHERE source_type = 'XK' AND source_id = ? ORDER BY id ASC")
        .all(xk.id);
      for (const ret of rets) {
        invDocIds.push(ret.id);
        addUnique(out, seen, formatRefItem(ret.doc_type, ret, 'sales_return', invReasonLabel(ret), actor));
      }
    }
    if (invDocIds.length) {
      const ph = invDocIds.map(() => '?').join(',');
      const invs = db()
        .prepare(
          `SELECT DISTINCT inv.*
           FROM invoices inv
           JOIN invoice_document_links l ON l.invoice_id = inv.id
           WHERE l.document_id IN (${ph})
           ORDER BY inv.id ASC`,
        )
        .all(...invDocIds);
      for (const inv of invs) {
        addUnique(out, seen, formatRefItem('HD', inv, 'invoice', 'Hóa đơn bán', actor));
      }
    }
    return out;
  }

  if (type === 'LSX') {
    const docs = db()
      .prepare("SELECT * FROM inventory_documents WHERE source_type = 'LSX' AND source_id = ? ORDER BY id ASC")
      .all(raw.id);
    for (const d of docs) {
      addUnique(out, seen, formatRefItem(d.doc_type, d, 'production_doc', invReasonLabel(d), actor));
    }
    return out;
  }

  if (type === 'KK') {
    const ids = new Set();
    if (raw.surplus_doc_id) ids.add(raw.surplus_doc_id);
    if (raw.shortage_doc_id) ids.add(raw.shortage_doc_id);
    const linked = db()
      .prepare("SELECT * FROM inventory_documents WHERE source_type = 'KK' AND source_id = ? ORDER BY id ASC")
      .all(raw.id);
    for (const d of linked) {
      ids.delete(d.id);
      addUnique(out, seen, formatRefItem(d.doc_type, d, 'stocktake_doc', invReasonLabel(d), actor));
    }
    for (const id of ids) {
      const d = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(id);
      if (d) addUnique(out, seen, formatRefItem(d.doc_type, d, 'stocktake_doc', invReasonLabel(d), actor));
    }
    return out;
  }

  if (type === 'HD') {
    const docs = db()
      .prepare(
        `SELECT d.*
         FROM inventory_documents d
         JOIN invoice_document_links l ON l.document_id = d.id
         WHERE l.invoice_id = ?
         ORDER BY d.id ASC`,
      )
      .all(raw.id);
    for (const d of docs) {
      addUnique(out, seen, formatRefItem(d.doc_type, d, 'linked_doc', invReasonLabel(d), actor));
      if (d.source_type === 'DMH' && d.source_id) {
        const po = db().prepare('SELECT * FROM purchase_orders WHERE id = ?').get(d.source_id);
        addUnique(out, seen, formatRefItem('DMH', po, 'purchase_order', 'Đơn mua hàng', actor));
      } else if (d.source_type === 'DBH' && d.source_id) {
        const so = db().prepare('SELECT * FROM sales_orders WHERE id = ?').get(d.source_id);
        addUnique(out, seen, formatRefItem('DBH', so, 'sales_order', 'Đơn bán hàng', actor));
      }
    }
    return out;
  }

  if (type === 'BBCL') {
    const ck = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(raw.document_id);
    if (ck) {
      addUnique(out, seen, formatRefItem('CK', ck, 'transfer', 'Phiếu chuyển kho', actor));
    }
    if (raw.resolution_doc_id) {
      const rdoc = db().prepare('SELECT * FROM inventory_documents WHERE id = ?').get(raw.resolution_doc_id);
      if (rdoc) {
        addUnique(out, seen, formatRefItem(rdoc.doc_type, rdoc, 'resolution', invReasonLabel(rdoc), actor));
      }
    }
    return out;
  }

  return out;
}

function loadRawRecord(type, id) {
  if (INV_FN[type]) {
    const row = db().prepare('SELECT * FROM inventory_documents WHERE id = ? AND doc_type = ?').get(id, type);
    return row ?? null;
  }
  if (type === 'DMH') return db().prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id) ?? null;
  if (type === 'DBH') return db().prepare('SELECT * FROM sales_orders WHERE id = ?').get(id) ?? null;
  if (type === 'HD') return db().prepare('SELECT * FROM invoices WHERE id = ?').get(id) ?? null;
  if (type === 'LSX') return db().prepare('SELECT * FROM production_orders WHERE id = ?').get(id) ?? null;
  if (type === 'KK') return db().prepare('SELECT * FROM stocktakes WHERE id = ?').get(id) ?? null;
  if (type === 'BBCL') return db().prepare('SELECT * FROM transfer_discrepancies WHERE id = ?').get(id) ?? null;
  return null;
}

/**
 * GĐ6C – API tham chiếu 2 chiều: GET /api/documents/:type/:id/references
 */
export function getDocumentReferences(rawType, id, actor) {
  const type = normalizeType(rawType);
  const raw = loadRawRecord(type, id);
  if (!raw) throw notFound('Không tìm thấy chứng từ.');
  if (!canViewByType(actor, type, raw)) {
    throw forbidden('Bạn không có quyền xem chứng từ này.');
  }
  return collectReferencesForRecord(type, raw, actor);
}

/**
 * Gắn mảng `references` nhỏ gọn vào từng dòng danh sách (cho cột "Tham chiếu" trên khung danh sách chung).
 */
export function attachReferencesToRows(rawType, rows, actor) {
  if (!rows?.length) return rows;
  const type = normalizeType(rawType);
  return rows.map((row) => {
    const raw = loadRawRecord(type, row.id);
    const references = raw ? collectReferencesForRecord(type, raw, actor) : [];
    return { ...row, references };
  });
}
