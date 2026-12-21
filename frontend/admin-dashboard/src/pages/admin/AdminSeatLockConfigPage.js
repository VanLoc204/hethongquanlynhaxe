import React, { useState, useEffect, useContext, useCallback } from 'react';
import API_BASE_URL from '../../config/api';
import { AuthContext } from '../../context/AuthContext';

const API_BASE = API_BASE_URL;
const PRESET_MINUTES = [1, 3, 5, 10, 15];

const AdminSeatLockConfigPage = () => {
  const { token } = useContext(AuthContext);
  const [currentMinutes, setCurrentMinutes] = useState(5);
  const [inputMinutes, setInputMinutes] = useState('5');
  const [updatedAt, setUpdatedAt] = useState(null);
  const [updatedBy, setUpdatedBy] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (msg, type = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  const fetchConfig = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/system/seat-lock-config`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (res.ok && data.success && data.data) {
        const mins = Number(data.data.lockDurationMinutes) || 5;
        setCurrentMinutes(mins);
        setInputMinutes(String(mins));
        setUpdatedAt(data.data.updatedAt || null);
        setUpdatedBy(data.data.updatedBy || null);
      }
    } catch (err) {
      showToast('Không thể tải cấu hình thời gian giữ ghế.', 'error');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchConfig();
  }, [fetchConfig]);

  const handleSave = async (e) => {
    e.preventDefault();
    const parsed = Number(inputMinutes);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 60) {
      showToast('Vui lòng nhập số nguyên từ 1 đến 60 phút.', 'error');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`${API_BASE}/api/system/seat-lock-config`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ lockDurationMinutes: parsed })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setCurrentMinutes(parsed);
        setInputMinutes(String(parsed));
        setUpdatedAt(data.data?.updatedAt || new Date().toISOString());
        setUpdatedBy(data.data?.updatedBy || null);
        showToast(data.message || `Đã cập nhật thời gian giữ ghế thành ${parsed} phút.`);
      } else {
        showToast(data.message || 'Không thể lưu cấu hình.', 'error');
      }
    } catch (err) {
      showToast('Lỗi kết nối máy chủ khi lưu cấu hình.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const formattedUpdatedAt = updatedAt
    ? new Date(updatedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    : 'Chưa từng chỉnh sửa (đang dùng mặc định)';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {toast && (
        <div
          style={{
            position: 'fixed',
            top: '20px',
            right: '24px',
            zIndex: 2000,
            padding: '12px 18px',
            borderRadius: '10px',
            background: toast.type === 'error' ? '#fef2f2' : '#ecfdf5',
            color: toast.type === 'error' ? '#b91c1c' : '#047857',
            border: `1px solid ${toast.type === 'error' ? '#fecaca' : '#a7f3d0'}`,
            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
            fontWeight: '600',
            fontSize: '0.88rem'
          }}
        >
          {toast.msg}
        </div>
      )}

      {/* Header card */}
      <div
        style={{
          background: '#ffffff',
          borderRadius: '12px',
          border: '1px solid #e2e8f0',
          padding: '1.5rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: '800', color: '#0f172a' }}>
              Cấu hình Thời gian Khóa Giữ Chỗ Ghế
            </h2>
            <p style={{ margin: '6px 0 0', fontSize: '0.88rem', color: '#64748b' }}>
              Điều chỉnh thời gian khóa ghế tạm thời khi chọn ghế. Thay đổi có hiệu lực ngay lập tức trên{' '}
              <strong>Trang đặt vé khách hàng</strong>, <strong>Chatbot AI đặt vé</strong> và <strong>Quầy bán vé nhân viên</strong>.
            </p>
          </div>

          <div
            style={{
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              borderRadius: '10px',
              padding: '10px 18px',
              textAlign: 'right'
            }}
          >
            <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#1e40af', textTransform: 'uppercase' }}>
              Đang áp dụng hiện tại
            </div>
            <div style={{ fontSize: '1.4rem', fontWeight: '800', color: '#1d4ed8', fontFamily: 'monospace' }}>
              {loading ? '...' : `${currentMinutes} phút (${currentMinutes * 60}s)`}
            </div>
          </div>
        </div>
      </div>

      {/* Main configuration form */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '1.25rem'
        }}
      >
        <form
          onSubmit={handleSave}
          style={{
            background: '#ffffff',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
            padding: '1.5rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '1rem'
          }}
        >
          <div style={{ fontWeight: '700', fontSize: '0.98rem', color: '#0f172a' }}>
            Thay đổi thời gian giữ ghế
          </div>

          <div>
            <label
              htmlFor="seat-lock-minutes"
              style={{ display: 'block', fontSize: '0.84rem', fontWeight: '600', color: '#334155', marginBottom: '6px' }}
            >
              Thời gian giữ chỗ (phút — từ 1 đến 60)
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <input
                id="seat-lock-minutes"
                type="number"
                min={1}
                max={60}
                step={1}
                value={inputMinutes}
                onChange={(e) => setInputMinutes(e.target.value)}
                style={{
                  width: '140px',
                  padding: '10px 12px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '1rem',
                  fontWeight: '700',
                  color: '#0f172a'
                }}
              />
              <span style={{ fontSize: '0.88rem', color: '#64748b' }}>
                phút ({Number(inputMinutes) > 0 ? Number(inputMinutes) * 60 : 0} giây)
              </span>
            </div>
          </div>

          <div>
            <div style={{ fontSize: '0.8rem', fontWeight: '600', color: '#475569', marginBottom: '8px' }}>
              Chọn nhanh mức phổ biến:
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {PRESET_MINUTES.map((mins) => {
                const active = Number(inputMinutes) === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => setInputMinutes(String(mins))}
                    style={{
                      padding: '6px 14px',
                      borderRadius: '8px',
                      border: `1px solid ${active ? '#2563eb' : '#cbd5e1'}`,
                      background: active ? '#eff6ff' : '#f8fafc',
                      color: active ? '#1d4ed8' : '#334155',
                      fontWeight: '700',
                      fontSize: '0.82rem',
                      cursor: 'pointer'
                    }}
                  >
                    {mins} phút
                  </button>
                );
              })}
            </div>
          </div>

          <div style={{ paddingTop: '6px', display: 'flex', gap: '10px', alignItems: 'center' }}>
            <button
              type="submit"
              disabled={saving || loading}
              style={{
                padding: '10px 20px',
                borderRadius: '8px',
                border: 'none',
                background: saving ? '#93c5fd' : '#2563eb',
                color: '#ffffff',
                fontWeight: '700',
                fontSize: '0.88rem',
                cursor: saving ? 'not-allowed' : 'pointer'
              }}
            >
              {saving ? 'Đang lưu...' : 'Lưu & Áp dụng ngay'}
            </button>
            <button
              type="button"
              onClick={() => setInputMinutes(String(currentMinutes))}
              disabled={saving}
              style={{
                padding: '10px 16px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#475569',
                fontWeight: '600',
                fontSize: '0.85rem',
                cursor: 'pointer'
              }}
            >
              Hoàn tác
            </button>
          </div>
        </form>

        {/* Scope & audit info card */}
        <div
          style={{
            background: '#ffffff',
            borderRadius: '12px',
            border: '1px solid #e2e8f0',
            padding: '1.5rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.85rem'
          }}
        >
          <div style={{ fontWeight: '700', fontSize: '0.98rem', color: '#0f172a' }}>
            Phạm vi đồng bộ tự động
          </div>
          <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '0.85rem', color: '#475569', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <li><strong>Trang Tìm chuyến & Đặt vé khách hàng:</strong> Tự động cập nhật đồng hồ đếm ngược, cảnh báo hết hạn và nhãn giữ chỗ.</li>
            <li><strong>Trợ lý Chatbot AI khách hàng:</strong> Tự động áp dụng vào modal đặt vé nhanh qua AI.</li>
            <li><strong>Quầy bán vé nhân viên:</strong> Đồng bộ trực tiếp thời gian giữ chỗ và tín hiệu SSE real-time.</li>
            <li><strong>An toàn giao dịch:</strong> Các ghế đang giữ trước thời điểm đổi vẫn giữ nguyên hạn cũ; các lượt chọn ghế mới sẽ áp dụng thời gian mới ngay lập tức mà không cần khởi động lại server.</li>
          </ul>
          <div style={{ marginTop: 'auto', paddingTop: '10px', borderTop: '1px solid #e2e8f0', fontSize: '0.8rem', color: '#64748b' }}>
            <div><strong>Cập nhật lần cuối:</strong> {formattedUpdatedAt}</div>
            {updatedBy?.name && (
              <div><strong>Người cập nhật:</strong> {updatedBy.name} ({updatedBy.role})</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminSeatLockConfigPage;
