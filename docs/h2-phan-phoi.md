# Phân phối bộ đọc h2

Lô 8.4, 2026-12-04. Người dùng tự upload; repo không chứa trọng số và APK không đóng gói model. Ảnh và chữ bài làm không được upload.

## Nhập từ bộ nhớ máy

Chép đúng bốn tệp từ `.models/h2/` vào thư mục riêng của app trên điện thoại:

```text
Android/data/vn.mathtwin.app/files/import/h2/
  det.onnx
  encoder_fp16.onnx
  decoder_fp16.onnx
  vocab.txt
```

Mở **Cài đặt → Đọc chữ viết tay → Nhập từ bộ nhớ máy**. Android mới có thể hạn chế trình quản lý tệp truy cập `Android/data`; dùng cách chép tệp đã được cấp quyền trên thiết bị. App cũng nhận cùng cấu trúc `import/h2/` trong bộ nhớ nội bộ riêng của app nếu môi trường triển khai chép được vào đó. Không cần mạng để nhập hoặc đọc ảnh.

App kiểm dung lượng và SHA-256 của từng tệp. Khi h2 đủ tệp đã kiểm tra, app dùng h2; khi thiếu/hỏng h2 và h đủ tệp, app dùng h. Có thể quản lý h dự phòng trong chế độ nhà phát triển. Màn **Đo** chọn h và h2 riêng biệt, không tự đổi model.

## Người dùng tự upload lên GitHub Releases

1. Tự chọn repository và tag release. Upload đúng bốn tệp ở trên cùng `.models/h2/SHA256SUMS` làm năm assets của release. Không upload `training.json`, `calibration.json`, checkpoint hay dữ liệu huấn luyện.
2. Trong `tools/models/manifest.json`, sửa **cả bốn** mục `model: "h2"`: `repository` thành `owner/repo`, `revision` thành tag và `url` thành địa chỉ asset tương ứng:

   ```text
   https://github.com/<owner>/<repo>/releases/download/<tag>/<tệp>
   ```

   Giá trị hiện tại là mẫu để người dùng điền. Giữ nguyên `filename`, `bytes`, `sha256`, giấy phép và nguồn gốc model. Dùng release/assets có thể tải trực tiếp không cần đăng nhập.
3. Build lại APK sau khi điền URL để manifest native và giao diện cùng nhận cấu hình mới. Cài APK rồi bấm **Tải** trong Cài đặt. Khi URL còn là mẫu, app báo chưa cấu hình và vẫn cho nhập từ máy.

| Tệp | Byte | SHA-256 |
| --- | ---: | --- |
| det.onnx | 9929594 | `090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f` |
| encoder_fp16.onnx | 56709544 | `1a8a27ad2e2e7f69d798286a1e9e2dafa8ad86a1da87cf0d91f020cbea6c85cf` |
| decoder_fp16.onnx | 19857474 | `37436990ce4a0e850e9e11f13974a264665bf1ce663c190beb92e8f5bfd1cd81` |
| vocab.txt | 701 | `17f72cc46a4c2ac47bde547964df342d5b110eb325b3018940df173f43438da1` |

Tổng: **86.497.313 byte**. `SHA256SUMS` giúp người upload đối chiếu; app tin checksum trong manifest được đóng gói, không lấy checksum từ mạng.

Tải lần lượt vào `.part`, kiểm đủ byte và SHA-256 rồi mới đổi tên. **Hủy tải** dừng kết nối; bấm **Tải** lần nữa để tiếp tục phần tải dở nếu máy chủ hỗ trợ Range, hoặc tải lại tệp nếu máy chủ trả toàn bộ. Lỗi mạng vẫn giữ phần tải dở, có thể thử lại hoặc nhập từ máy. Sai checksum bị xóa và phải tải lại. Từng model có bộ tệp độc lập, xóa h/c không làm h2 mất bộ dò dòng.

Không có thao tác tạo Release hay upload tự động trong app hoặc trong Lô 8.4.
