import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Divider, Input, Popover, Space, Spin, Tag, Typography } from 'antd';
import {
  ArrowRightOutlined,
  CheckSquareOutlined,
  CompassOutlined,
  FileTextOutlined,
  FilterOutlined,
  InboxOutlined,
  SearchOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { aiApi } from '../api/aiDashboard.js';
import { fmtQty } from './catalog.jsx';
import { fmtMoney } from '../api/inventory.js';
import { useReferenceModal } from './ReferenceModalHost.jsx';
import { useCan } from '../auth/usePermission.js';

/**
 * Khung tìm kiếm thông minh AI trên Header:
 * - Đầu ô: icon kính lúp (SearchOutlined)
 * - Cuối ô: nhãn chữ AI nổi bật
 * - Khi ấn vào ô: hiện gợi ý cách nhập từ khóa tìm kiếm cơ bản & tìm kiếm nhiều điều kiện (bấm dùng ngay)
 * - Hỗ trợ phím tắt Ctrl+K, gõ tiếng Việt tự nhiên & kết hợp nhiều điều kiện (loai:, kho:, trangthai:, thang:, tu:, den:)
 */
export default function AiSmartSearch() {
  const navigate = useNavigate();
  const { can } = useCan();
  const { openReference } = useReferenceModal();
  const inputRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 240);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(true);
        setTimeout(() => inputRef.current?.focus?.(), 20);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const suggestionsQ = useQuery({
    queryKey: ['ai-suggestions'],
    queryFn: aiApi.suggestions,
    staleTime: 5 * 60_000,
  });

  const searchQ = useQuery({
    queryKey: ['ai-search', debounced],
    queryFn: () => aiApi.search(debounced),
    enabled: open && debounced.length > 0,
    keepPreviousData: true,
  });

  const go = (route) => {
    setOpen(false);
    navigate(route);
  };

  const openDoc = (docType, id) => {
    setOpen(false);
    openReference({ type: docType, id, canOpen: true });
  };

  const applyPrompt = (qText) => {
    setQuery(qText);
    setDebounced(qText);
    setTimeout(() => inputRef.current?.focus?.(), 20);
  };

  const appendToken = (token) => {
    setQuery((prev) => {
      const base = prev.trim();
      const next = base ? `${base} ${token}` : token;
      return next;
    });
    setTimeout(() => inputRef.current?.focus?.(), 20);
  };

  const sug = suggestionsQ.data;
  const basicList = Array.isArray(sug) ? sug : sug?.basic ?? [];
  const multiList = Array.isArray(sug) ? [] : sug?.multi ?? [];
  const operators = Array.isArray(sug) ? [] : sug?.operators ?? [];

  const res = searchQ.data;
  const hasResults =
    res &&
    (res.actions?.length ||
      res.approvals?.length ||
      res.documents?.length ||
      res.stocks?.length ||
      res.lots?.length ||
      res.lowStocks?.length);

  const content = (
    <div style={{ width: 620, maxWidth: '90vw', maxHeight: '75vh', overflowY: 'auto' }}>
      {!debounced ? (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {/* 1. Gợi ý tìm kiếm cơ bản */}
          <div>
            <div className="ai-guide-heading">
              <SearchOutlined style={{ color: '#2a8c9c' }} />
              <span>1. Tìm kiếm cơ bản (nhập từ khóa tự nhiên, mã phiếu hoặc mã hàng)</span>
            </div>
            <Space wrap size={[6, 6]} style={{ marginTop: 6 }}>
              {basicList.map((s) => (
                <Tag
                  key={s.query}
                  color="cyan"
                  style={{ cursor: 'pointer', padding: '3px 10px', borderRadius: 99, margin: 0 }}
                  onClick={() => applyPrompt(s.query)}
                >
                  {s.label}
                </Tag>
              ))}
            </Space>
            <div className="ai-guide-note">
              VD nhập trực tiếp: <code>NK2026-00001</code> · <code>tồn hạt nhựa PP</code> · <code>lô sắp hết hạn 15 ngày</code>
            </div>
          </div>

          <Divider style={{ margin: '2px 0' }} />

          {/* 2. Gợi ý tìm kiếm nhiều điều kiện */}
          <div>
            <div className="ai-guide-heading">
              <FilterOutlined style={{ color: '#1677ff' }} />
              <span>2. Tìm kiếm nhiều điều kiện (kết hợp nhiều tiêu chí cùng lúc)</span>
            </div>
            <div className="ai-multi-grid">
              {multiList.map((m) => (
                <button
                  key={m.query}
                  type="button"
                  className="ai-multi-card"
                  onClick={() => applyPrompt(m.query)}
                >
                  <code className="ai-multi-card__code">{m.label}</code>
                  <span className="ai-multi-card__hint">{m.hint}</span>
                </button>
              ))}
            </div>

            {operators.length > 0 && (
              <div className="ai-operator-box">
                <div style={{ fontSize: 11.5, fontWeight: 600, color: '#595959', marginBottom: 6 }}>
                  Cú pháp điều kiện hỗ trợ (bấm để chèn vào ô tìm kiếm):
                </div>
                <div className="ai-operator-list">
                  {operators.map((op) => (
                    <button
                      key={op.token}
                      type="button"
                      className="ai-operator-chip"
                      onClick={() => appendToken(op.token)}
                    >
                      <code>{op.token}</code>
                      <span>{op.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Space>
      ) : searchQ.isLoading && !res ? (
        <div style={{ padding: 20, textAlign: 'center' }}>
          <Spin size="small" /> <Typography.Text type="secondary" style={{ marginLeft: 8 }}>AI đang phân tích dữ liệu kho...</Typography.Text>
        </div>
      ) : (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {res?.summary && (
            <div className="ai-summary-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <Typography.Text strong style={{ fontSize: 12.5, color: '#1b6d7a' }}>
                  Trợ lý tìm kiếm AI
                </Typography.Text>
                <Tag color={res.mode === 'gemini_hybrid' ? 'blue' : 'cyan'} style={{ margin: 0, fontSize: 11 }}>
                  {res.mode === 'gemini_hybrid' ? 'AI Gemini' : 'AI NLU'}
                </Tag>
              </div>
              <div style={{ fontSize: 13, color: '#262626', lineHeight: 1.45 }}>{res.summary}</div>
              {res.parsedConditions?.length > 0 && (
                <Space wrap size={[6, 6]} style={{ marginTop: 8 }}>
                  {res.parsedConditions.map((c, idx) => (
                    <Tag key={`${c.key}-${idx}`} color="blue" style={{ margin: 0, fontSize: 11.5 }}>
                      {c.label}
                    </Tag>
                  ))}
                </Space>
              )}
            </div>
          )}

          {res?.actions?.length > 0 && (
            <div>
              <div className="ai-section-title">Màn hình & Tác vụ nhanh</div>
              <div className="ai-result-list">
                {res.actions.map((a) => (
                  <button key={a.key} type="button" className="ai-result-item" onClick={() => go(a.route)}>
                    <CompassOutlined style={{ color: '#2a8c9c', fontSize: 15 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="ai-result-item__title">{a.label}</div>
                      <div className="ai-result-item__desc">{a.desc}</div>
                    </div>
                    <ArrowRightOutlined style={{ color: '#8c8c8c', fontSize: 12 }} />
                  </button>
                ))}
              </div>
            </div>
          )}

          {res?.approvals?.length > 0 && (
            <div>
              <div className="ai-section-title">Chứng từ chờ bạn duyệt ({res.approvals.length})</div>
              <div className="ai-result-list">
                {res.approvals.map((a) => (
                  <button
                    key={`${a.docType}-${a.id}`}
                    type="button"
                    className="ai-result-item"
                    onClick={() => openDoc(a.docType, a.id)}
                  >
                    <CheckSquareOutlined style={{ color: '#fa8c16', fontSize: 15 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="ai-result-item__title">
                        {a.docNo} · {a.docTypeName}
                      </div>
                      <div className="ai-result-item__desc">
                        {a.warehouseCode ? `Kho ${a.warehouseCode}` : 'Toàn công ty'} · {a.createdByName} · {fmtMoney(a.totalAmount)}
                      </div>
                    </div>
                    <Tag color="orange" style={{ margin: 0 }}>{a.requiredRoleName}</Tag>
                  </button>
                ))}
              </div>
            </div>
          )}

          {res?.documents?.length > 0 && (
            <div>
              <div className="ai-section-title">Chứng từ liên quan ({res.documents.length})</div>
              <div className="ai-result-list">
                {res.documents.map((d) => (
                  <button
                    key={`${d.docType}-${d.id}`}
                    type="button"
                    className="ai-result-item"
                    onClick={() => openDoc(d.docType, d.id)}
                  >
                    <FileTextOutlined style={{ color: '#1677ff', fontSize: 15 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="ai-result-item__title">
                        <Tag color="geekblue" style={{ marginRight: 6 }}>{d.docType}</Tag>
                        {d.docNo}
                      </div>
                      <div className="ai-result-item__desc">
                        {d.docDate} {d.warehouseCode ? `· Kho ${d.warehouseCode}` : ''} {d.partnerName ? `· ${d.partnerName}` : ''} {d.note ? `· ${d.note}` : ''}
                      </div>
                    </div>
                    {d.totalAmount > 0 && <Typography.Text strong style={{ fontSize: 12 }}>{fmtMoney(d.totalAmount)}</Typography.Text>}
                  </button>
                ))}
              </div>
              {can('DOC_SEARCH', 'view') && !res.parsedConditions?.length && (
                <Typography.Link onClick={() => go(`/general/documents?${new URLSearchParams({ q: debounced })}`)}>
                  Xem thêm trong Tra cứu chứng từ
                </Typography.Link>
              )}
            </div>
          )}

          {res?.stocks?.length > 0 && (
            <div>
              <div className="ai-section-title">Tồn kho & Vị trí ({res.stocks.length})</div>
              <div className="ai-result-list">
                {res.stocks.map((s, idx) => (
                  <button key={`${s.itemCode}-${s.binCode}-${idx}`} type="button" className="ai-result-item" onClick={() => go(s.route)}>
                    <InboxOutlined style={{ color: '#2a8c9c', fontSize: 15 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="ai-result-item__title">
                        {s.itemCode} – {s.itemName}
                      </div>
                      <div className="ai-result-item__desc">
                        Kho {s.warehouseCode} · {s.binCode} {s.lotNo ? `· Lô ${s.lotNo}` : ''}
                      </div>
                    </div>
                    <Tag color="green" style={{ margin: 0 }}>
                      {fmtQty(s.qty)} {s.unitCode}
                    </Tag>
                  </button>
                ))}
              </div>
            </div>
          )}

          {res?.lots?.length > 0 && (
            <div>
              <div className="ai-section-title">Lô hàng sắp hết hạn / FEFO ({res.lots.length})</div>
              <div className="ai-result-list">
                {res.lots.map((l, idx) => (
                  <button key={`${l.lotId}-${idx}`} type="button" className="ai-result-item" onClick={() => go(l.route)}>
                    <WarningOutlined style={{ color: l.isExpired ? '#cf1322' : '#fa8c16', fontSize: 15 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="ai-result-item__title">
                        Lô {l.lotNo} · {l.itemCode} – {l.itemName}
                      </div>
                      <div className="ai-result-item__desc">
                        Kho {l.warehouseCode} · Tồn {fmtQty(l.qty)} {l.unitCode}
                      </div>
                    </div>
                    <Tag color={l.isExpired ? 'red' : 'volcano'} style={{ margin: 0 }}>
                      HSD: {l.expDate}
                    </Tag>
                  </button>
                ))}
              </div>
            </div>
          )}

          {res?.lowStocks?.length > 0 && (
            <div>
              <div className="ai-section-title">Vật tư dưới định mức tồn tối thiểu ({res.lowStocks.length})</div>
              <div className="ai-result-list">
                {res.lowStocks.map((ls) => (
                  <button key={ls.itemId} type="button" className="ai-result-item" onClick={() => go(ls.route)}>
                    <WarningOutlined style={{ color: '#cf1322', fontSize: 15 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="ai-result-item__title">
                        {ls.itemCode} – {ls.itemName}
                      </div>
                      <div className="ai-result-item__desc">
                        Tồn hiện tại: {fmtQty(ls.qty)} / Định mức tối thiểu: {fmtQty(ls.minStock)} {ls.unitCode}
                      </div>
                    </div>
                    <Tag color="red" style={{ margin: 0 }}>
                      Thiếu {fmtQty(ls.shortage)}
                    </Tag>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!hasResults && !searchQ.isFetching && (
            <Typography.Text type="secondary" style={{ fontSize: 12.5 }}>
              Không tìm thấy bản ghi khớp trực tiếp. Xóa ô tìm kiếm để xem hướng dẫn cú pháp nhiều điều kiện hoặc mở{' '}
              <Typography.Link onClick={() => go('/general/documents')}>Tra cứu chứng từ</Typography.Link>.
            </Typography.Text>
          )}
        </Space>
      )}
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="bottomLeft"
      arrow={false}
      content={content}
      overlayInnerStyle={{ padding: 14, borderRadius: 10 }}
    >
      <div className="ai-search-wrap">
        <Input
          ref={inputRef}
          allowClear
          className="ai-search-input"
          prefix={<SearchOutlined style={{ color: '#2a8c9c', fontSize: 15 }} />}
          suffix={
            <span className="ai-badge-pill" title="Tìm kiếm thông minh bằng AI (Ctrl+K)">
              AI
            </span>
          }
          placeholder="Tìm kiếm thông minh: từ khóa cơ bản hoặc nhiều điều kiện... (Ctrl+K)"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onPressEnter={() => {
            setDebounced(query.trim());
            setOpen(true);
          }}
        />
      </div>
    </Popover>
  );
}
