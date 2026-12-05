import type { Task } from '@mathtwin/core';

export const entryVi = {
  title: 'Gõ đề', edges: 'Các cạnh', hint: 'Ví dụ: AB 3, BC 4, AC 5. Đỉnh cô lập: đỉnh: E. Tên cạnh: @a: AB 3.',
  photoHint: 'Nhìn ảnh phía trên, gõ mỗi cạnh một cụm.', manualHint: 'Gõ mỗi cạnh một cụm, rồi chọn đề hỏi gì.',
  question: 'Đề hỏi', moreTasks: 'Thêm…', previewGraph: 'Xem đồ thị vừa nhập',
  edit: 'Sửa trên hình', graph: 'Đồ thị vừa nhập', solve: 'Giải', editProblem: 'Sửa đề',
  changePhoto: 'Đổi ảnh', rotate: 'Xoay', close: 'Đóng ảnh', zoom: 'Phóng to ảnh đề',
  more: 'Tùy chọn khác', format: 'Hình thức câu hỏi', optional: 'Không chỉ định', all: 'Tất cả đỉnh',
  degreeVertices: 'Các đỉnh cần tính bậc', noGraph: 'Nhập các cạnh hoặc đỉnh của đồ thị.',
  noTask: 'Chọn dạng bài theo đề.', endpoints: 'Chọn đủ đỉnh đầu và đỉnh cuối.', start: 'Chọn đỉnh xuất phát.',
  weights: 'Nhập trọng số cho mọi cạnh.', invalid: 'Kiểm tra lại các tham số của đề.',
  noSequence: 'Nhập dãy bậc của đề.', noStatements: 'Nhập các nhận định cần kiểm tra.', edgeReferences: 'Các cạnh theo tên hoặc hai đầu mút',
  fixEdges: 'Sửa phần các cạnh đang báo lỗi.', unresolved: 'Xác nhận các chỗ máy đọc chưa chắc.',
  errorAt: (start: number, end: number) => `Ký tự ${start + 1}–${end}`,
  tasks: {
    elements: 'Các yếu tố', degree: 'Bậc', path: 'Đường đi', connectivity: 'Liên thông', euler: 'Euler',
    hamilton: 'Hamilton', shortest_path: 'Đường ngắn nhất', tsp: 'Người du lịch', postman: 'Người đưa thư',
    degree_sequence: 'Dãy bậc', statements: 'Nhận định',
  } satisfies Record<Task['type'], string>,
};
