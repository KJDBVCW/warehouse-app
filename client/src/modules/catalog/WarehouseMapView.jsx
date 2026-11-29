import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Drawer, Empty, Form, Input, InputNumber, Select, Space, Spin, Typography } from 'antd';
import { useMutation, useQuery } from '@tanstack/react-query';
import { layoutApi } from '../../api/layout.js';
import './warehouse-map.css';

const LABELS = { zone: 'Khu', rack: 'Kệ', bin: 'Ô', aisle: 'Lối đi', door: 'Cửa', exit: 'Lối thoát' };
const ARROWS = { right: '→', left: '←', up: '↑', down: '↓', both: '↔' };
const canLink = (kind) => ['zone', 'rack', 'bin'].includes(kind);
const initialMark = { kind: 'zone', locationId: null, label: '', x: 0.05, y: 0.05, width: 0.2, height: 0.12 };
const percent = (n) => `${n * 100}%`;

function MapPaper({ warehouse, version, marks, image, selected, onMark, onPlace, paperRef, onImageError }) {
  return <div className="warehouse-map-paper" ref={paperRef}>
    <div className="warehouse-map-heading">
      <strong>Sơ đồ kho {warehouse.code} – {warehouse.name}</strong>
      <span>{version ? `Phiên bản ${version}` : 'Bản xem trước'}</span>
    </div>
    {image && <div className="warehouse-map-canvas" onClick={onPlace}>
      <img src={image} alt={`Mặt bằng kho ${warehouse.code}`} onError={onImageError} />
      {marks.map((mark, index) => <button type="button" key={index} className="warehouse-map-mark" data-kind={mark.kind}
        aria-label={`${LABELS[mark.kind]} ${mark.label}`} aria-current={selected === index ? 'true' : undefined}
        style={{ left: percent(mark.x), top: percent(mark.y), width: percent(mark.width), height: percent(mark.height) }}
        onClick={(event) => { event.stopPropagation(); onMark?.(mark, index); }}>
        {mark.kind === 'aisle' && `${ARROWS[mark.direction] ?? ARROWS.both} `}{mark.label || LABELS[mark.kind]}
      </button>)}
    </div>}
    <div className="warehouse-map-legend">
      {Object.entries(LABELS).map(([kind, label]) => <span key={kind}><i data-kind={kind} />{label}</span>)}
    </div>
  </div>;
}

async function printPaper(element) {
  const popup = window.open('', '_blank');
  if (!popup) throw new Error('Cho phép trình duyệt mở cửa sổ in.');
  try {
    popup.opener = null;
    popup.document.title = element.querySelector('strong').textContent;
    const style = popup.document.createElement('style');
    style.textContent = `body{font-family:Arial;margin:8mm} @page{size:A4 landscape}`;
    popup.document.head.append(style);
    const styles = [...document.querySelectorAll('link[rel="stylesheet"]')].map((sheet) => new Promise((resolve) => {
      const link = popup.document.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      link.onload = link.onerror = resolve;
      popup.document.head.append(link);
    }));
    popup.document.body.append(element.cloneNode(true));
    const image = popup.document.querySelector('img');
    if (image) image.src = new URL(image.getAttribute('src'), window.location.href).href;
    await Promise.all([...styles, image?.decode()]);
    popup.focus();
    popup.print();
  } catch (error) {
    popup.close();
    throw error;
  }
}

function MapEditor({ warehouse, floor, map, onSaved, onCancel }) {
  const { message } = App.useApp();
  const [base] = useState(map);
  const [marks, setMarks] = useState(map?.marks ?? []);
  const [selected, setSelected] = useState(null);
  const [mark, setMark] = useState(initialMark);
  const [reason, setReason] = useState('');
  const [file, setFile] = useState(null);
  const [fileUrl, setFileUrl] = useState(null);
  const [broken, setBroken] = useState(false);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const image = fileUrl ?? (base ? layoutApi.warehouseMapImage(warehouse.id, base.version) : null);
  const locations = { zone: floor.zones ?? [], rack: floor.racks ?? [], bin: floor.bins ?? [] };
  const options = (locations[mark.kind] ?? []).map((row) => ({ value: row.id, label: row.name ? `${row.code} – ${row.name}` : row.code, code: row.code }));
  const publish = useMutation({
    mutationFn: () => layoutApi.publishWarehouseMap(warehouse.id, { baseVersion: base?.version ?? 0, marks, reason: reason.trim() }, file),
    onSuccess: onSaved,
  });

  function place(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    setMark((value) => ({ ...value,
      x: Math.min(1 - value.width, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
      y: Math.min(1 - value.height, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
    }));
  }

  function saveMark() {
    if (!mark.label.trim() || (canLink(mark.kind) && !mark.locationId)) {
      message.warning('Chọn mã vị trí hoặc nhập tên lớp đánh dấu.');
      return;
    }
    if (mark.x + mark.width > 1 || mark.y + mark.height > 1) {
      message.warning('Vùng đánh dấu phải nằm trong khung ảnh.');
      return;
    }
    if (mark.locationId && marks.some((row, index) => index !== selected && row.kind === mark.kind && row.locationId === mark.locationId)) {
      message.warning('Mã vị trí đã được gắn trên sơ đồ.');
      return;
    }
    setMarks((rows) => selected === null ? [...rows, mark] : rows.map((row, index) => index === selected ? mark : row));
    setSelected(null);
    setMark(initialMark);
  }

  function editMark(value, index) {
    setSelected(index);
    setMark(value);
  }

  const draftPending = selected !== null || Boolean(mark.locationId || mark.label.trim());
  return <Space direction="vertical" size="middle" className="warehouse-map-editor">
    {!preview && <>
      <label className="warehouse-map-upload">Ảnh nền PNG hoặc JPEG (tối đa 4 MB)
        <input title="Chọn tệp" type="file" accept="image/png,image/jpeg" onChange={(event) => {
          const picked = event.target.files?.[0];
          if (!picked) return;
          if (!['image/png', 'image/jpeg'].includes(picked.type) || picked.size > 4 * 1024 * 1024) {
            message.error('Chọn ảnh PNG hoặc JPEG không quá 4 MB.'); return;
          }
          setBroken(false);
          setFile(picked);
        }} />
      </label>
      <Form layout="vertical" className="warehouse-map-fields">
        <Form.Item label="Loại đánh dấu">
          <Select placeholder="Chọn loại đánh dấu" value={mark.kind} options={Object.entries(LABELS).map(([value, label]) => ({ value, label }))}
            onChange={(kind) => setMark({ ...mark, kind, locationId: null, label: '', direction: undefined })} />
        </Form.Item>
        {mark.kind === 'aisle' && <Form.Item label="Hướng lối đi">
          <Select placeholder="Chọn hướng lối đi" value={mark.direction ?? 'both'} options={Object.entries(ARROWS).map(([value, label]) => ({ value, label }))}
            onChange={(direction) => setMark({ ...mark, direction })} />
        </Form.Item>}
        <Form.Item label={canLink(mark.kind) ? 'Mã vị trí' : 'Tên trên sơ đồ'}>
          {canLink(mark.kind) ? <Select placeholder="Chọn mã vị trí" aria-label="Mã vị trí" value={mark.locationId ?? undefined} options={options} showSearch optionFilterProp="label"
            onChange={(locationId, option) => setMark({ ...mark, locationId, label: option.code })} />
            : <Input placeholder="Ví dụ: Lối đi chính" value={mark.label} maxLength={80} onChange={(event) => setMark({ ...mark, label: event.target.value })} />}
        </Form.Item>
        {[['x', 'Ngang'], ['y', 'Dọc'], ['width', 'Rộng'], ['height', 'Cao']].map(([key, label]) => <Form.Item label={`${label} (%)`} key={key}>
          <InputNumber placeholder={label + " (%)"} aria-label={label} min={key === 'width' || key === 'height' ? 1 : 0} max={100} value={Number((mark[key] * 100).toFixed(2))}
            onChange={(value) => { if (value !== null) setMark({ ...mark, [key]: value / 100 }); }} />
        </Form.Item>)}
      </Form>
      <Space wrap>
        <Button onClick={saveMark} disabled={!image}>{selected === null ? 'Thêm vào sơ đồ' : 'Cập nhật vùng'}</Button>
        {selected !== null && <Button danger onClick={() => {
          setMarks((rows) => rows.filter((_, index) => selected !== index)); setSelected(null); setMark(initialMark);
        }}>Bỏ vùng khỏi bản nháp</Button>}
        <Typography.Text type="secondary">Bấm ảnh để đặt vị trí. Bấm một vùng đã gắn để sửa.</Typography.Text>
      </Space>
    </>}
    {broken && <Alert type="error" message="Ảnh nền không mở được. Chọn ảnh khác." showIcon />}
    <MapPaper warehouse={warehouse} image={image} marks={marks} selected={preview ? null : selected}
      onMark={preview ? undefined : editMark} onPlace={preview ? undefined : place} onImageError={() => setBroken(true)} />
    {preview && <label className="warehouse-map-upload">Lý do cập nhật
      <Input.TextArea placeholder="Nhập lý do" value={reason} maxLength={400} onChange={(event) => setReason(event.target.value)} />
    </label>}
    {publish.error && <Alert type="error" showIcon message={publish.error.message} />}
    <Space wrap>
      <Button onClick={onCancel}>Đóng bản nháp</Button>
      {preview ? <>
        <Button onClick={() => setPreview(false)}>Sửa tiếp</Button>
        <Button type="primary" onClick={() => publish.mutate()} loading={publish.isPending} disabled={!reason.trim() || broken}>Xác nhận phiên bản</Button>
      </> : <Button type="primary" disabled={!image || broken || draftPending} onClick={() => setPreview(true)}>Xem trước sơ đồ</Button>}
    </Space>
  </Space>;
}

export default function WarehouseMapView({ warehouse, floor, canEdit, onClose, onLocation }) {
  const { message } = App.useApp();
  const [editing, setEditing] = useState(false);
  const ref = useRef(null);
  const query = useQuery({ queryKey: ['warehouse-map', warehouse.id], queryFn: () => layoutApi.warehouseMap(warehouse.id), refetchOnWindowFocus: false });
  const map = query.data;
  return <Drawer open title="Sơ đồ nền kho" width={1000} onClose={onClose}>
    {query.isPending && <Spin />}
    {query.error && <Alert type="error" message={query.error.message} showIcon />}
    {query.isSuccess && (editing ? <MapEditor warehouse={warehouse} floor={floor} map={map}
      onSaved={() => { setEditing(false); void query.refetch(); message.success('Đã lưu phiên bản sơ đồ kho.'); }}
      onCancel={() => { setEditing(false); void query.refetch(); }} /> : <Space direction="vertical" className="warehouse-map-editor">
      <Space wrap>
        {canEdit && <Button type="primary" onClick={() => setEditing(true)}>{map ? 'Chỉnh bản nháp' : 'Thêm ảnh mặt bằng'}</Button>}
        {map && <Button onClick={() => printPaper(ref.current).catch((error) => message.error(error.message))}>In sơ đồ</Button>}
      </Space>
      {map ? <MapPaper warehouse={warehouse} version={map.version} marks={map.marks} paperRef={ref}
        image={layoutApi.warehouseMapImage(warehouse.id, map.version)} onMark={onLocation} /> : <Empty description="Kho chưa có sơ đồ nền." />}
    </Space>)}
  </Drawer>;
}
