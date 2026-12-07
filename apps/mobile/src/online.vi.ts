export const onlineVi = {
  retry: 'Thử lại',
  title: 'Đọc bằng AI online (Gemini)', key: 'Khóa API Gemini', save: 'Lưu khóa', check: 'Kiểm tra khóa', remove: 'Xóa khóa', defaultKey: 'khóa mặc định của app',
  enabled: 'Dùng bộ đọc online khi có mạng', connected: 'Có mạng', disconnected: 'Không có mạng',
  consent: 'Ảnh sẽ được gửi tới Google để đọc. Với gói miễn phí, Google có thể dùng dữ liệu để cải thiện sản phẩm. Nên tránh chụp tên và thông tin học sinh.',
  agree: 'Đồng ý và bật online', decline: 'Để sau', saved: 'Đã lưu khóa trên máy.', removed: 'Đã xóa khóa.', valid: 'Khóa dùng được.',
  storage: 'Không thể mở hoặc lưu kho khóa mã hóa. Hãy thử lại trong Cài đặt.',
  preview: 'Bản web chỉ giữ khóa trong bộ nhớ cho tới khi đóng hoặc tải lại trang.',
  settings: 'Mở Cài đặt', online: 'Đọc online', offline: 'Đọc offline', manual: 'Nhập đề bằng tay',
  reasons: {
    offline: 'không có mạng', auth: 'khóa không hợp lệ; hãy kiểm tra khóa trong Cài đặt', quota: 'hết lượt Gemini',
    server: 'Gemini đang gặp lỗi', timeout: 'Gemini phản hồi quá lâu', bad_response: 'Gemini trả dữ liệu không đọc được',
    blocked: 'Google chặn yêu cầu đọc ảnh', logprobs_unsupported: 'Gemini không hỗ trợ thông tin độ chắc',
    disabled: 'đã tắt online', no_key: 'chưa có khóa Gemini', consent: 'chưa đồng ý gửi ảnh tới Google', storage: 'kho khóa chưa sẵn sàng',
  },
  fallback: (reason: string, problem = false) => `${problem ? 'Nhập đề bằng tay' : 'Đã chuyển sang đọc offline'} (${reason}).`,
};

export function onlineReasonText(reason: string): string {
  return Object.hasOwn(onlineVi.reasons, reason) ? onlineVi.reasons[reason as keyof typeof onlineVi.reasons] : onlineVi.reasons.bad_response;
}
