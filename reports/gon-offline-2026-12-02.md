# Lô 7.4 — Làm gọn app offline

Ngày: 2026-12-02. Nền đã duyệt: `c4bade81`, `dd102afe`, `a0d45898`. Phạm vi của Codex: sửa vị trí nút Sửa đề, test, TypeScript, build và kiểm tra APK. Thử hai nhánh trên preview web do Claude thực hiện riêng; báo cáo này không xác nhận kết quả preview. Không gọi adb, không đo điện thoại, không commit.

## Thay đổi

- `apps/mobile/src/SessionScreen.tsx`: truyền callback sửa đề cho màn lời giải, bỏ nút đứng bên ngoài màn này.
- `apps/mobile/src/SolutionScreen.tsx`: đặt Sửa đề trong `.content`, dưới tiêu đề nội dung; vẫn khóa khi bận và mở lại cùng luồng sửa đề.
- `apps/mobile/test/entry.test.ts`: cập nhật test lịch sử qua callback của màn lời giải; vẫn kiểm tra điền sẵn đề và giữ bố cục đã lưu.
- Tạo báo cáo này và các log/kết quả kiểm tra `reports/lo-7.4-*`.

## Đường từ mở app tới lời giải

So luồng nhập thủ công từ một ảnh ở commit trước giai đoạn 7 (`de520106`) với hiện tại, chế độ nhà phát triển tắt, không tải model. Đếm mỗi lần chuyển màn là một bước; không tính mở ứng dụng/camera hệ thống, thao tác bàn phím, cuộn hay thời gian người dùng.

| Trước | Sau |
| --- | --- |
| Trang chủ → Chụp đề → Xác nhận đề → Sửa đồ thị → Xác nhận đề → Lời giải | Trang chủ → Nhập đề (có ảnh, ô cạnh, chip dạng bài/tham số) → Lời giải |
| **5 lần chuyển màn**, có quay lại màn xác nhận | **2 lần chuyển màn**, chỉ một màn nhập đề |

Trong luồng mới, một đề 5 đỉnh có trọng số và yêu cầu đường ngắn nhất cần **1 lần chụp + gõ một dòng cạnh + tối đa 4 chạm** trên form: dạng bài, đỉnh đầu, đỉnh cuối, Giải. Đây là đếm theo cấu trúc code, không phải phép đo thao tác người dùng trên preview. Test tự động hiện có kiểm tra ảnh đề → gõ `AB 3, BC 4, AC 5` → chọn dạng/đỉnh → lời giải dài 5, và các nhánh chấm cùng ảnh/thêm ảnh tới giai đoạn xử lý bài làm. Claude phụ trách xác nhận tương tác thực tế trên preview.

## Công nhập đề của Lô 7.3

Giữ kết quả đã duyệt, không đo lại hoặc chọn bớt mẫu: **60 bài core + 116 ảnh synthetic-fig split test = 176 mẫu**. Nguồn đầy đủ: [nhap-de-2026-12-02.md](nhap-de-2026-12-02.md) và [JSON](nhap-de-2026-12-02.json).

Mỗi ô ghi **trung bình / trung vị / tối đa**.

| Tập | n | Thao tác cũ | Ký tự cạnh mới | Chạm mới | Tổng mới |
| --- | ---: | ---: | ---: | ---: | ---: |
| Core | 60 | 14,6 / 14 / 38 | 15,7 / 14 / 40 | 3,9 / 3 / 24 | 19,6 / 18 / 44 |
| Synthetic-fig test | 116 | 21,5 / 15 / 62 | 38,0 / 33 / 114 | 2,0 / 2 / 2 | 40,0 / 35 / 116 |
| Gộp, ≤ 5 đỉnh | 154 | 15,7 / 15 / 38 | 23,7 / 19 / 67 | 2,7 / 2 / 24 | 26,4 / 23 / 69 |
| Gộp, 6–8 đỉnh | 14 | 33,4 / 39 / 42 | 59,8 / 73 / 82 | 2,2 / 2 / 4 | 62,0 / 75 / 84 |
| Gộp, ≥ 9 đỉnh | 8 | 60,5 / 60,5 / 62 | 107,5 / 107,5 / 114 | 2,0 / 2 / 2 | 109,5 / 109,5 / 116 |
| Toàn bộ | 176 | 19,1 / 15 / 62 | 30,4 / 29 / 114 | 2,6 / 2 / 24 | 33,0 / 31 / 116 |

Hai thang đo khác đơn vị: cũ tính một ô gõ là một thao tác, mới tính từng ký tự UTF-16. Không suy ra tốc độ hoặc phần trăm tiết kiệm từ hai tổng. Chữ bổ sung cho dãy bậc/nhận định báo riêng ở nguồn (core TB 2,6; toàn bộ TB 0,9 ký tự), chưa cộng vào tổng mới. Không có đo thời gian nhập thực tế.

## Những gì nằm sau chế độ nhà phát triển

- Công tắc đọc đề B, model B và nút Đọc đề bằng máy; giao diện xác nhận máy đọc cũ.
- Gợi ý hình từ ảnh D, thông tin model/thử nghiệm D.
- Màn Đo, Demo, `SessionTimings`, tên giai đoạn nội bộ.
- SHA-256/tên tệp model, biến thể CPU/WASM, nhập model từ tệp.

Chế độ mặc định tắt, lưu cục bộ có xử lý lỗi. Trang chủ chụp/tải ảnh và giải được khi chưa có model. Cài đặt thường giữ model Đọc chữ viết tay, trạng thái/dung lượng/tải/xóa, dung lượng ảnh/lịch sử và xóa toàn bộ. Ẩn giao diện không gỡ mã hoặc thư viện của các tính năng được giữ; giải và chấm vẫn chạy thuật toán offline, ảnh ở máy.

## Kiểm tra tự động

- `npm test`: exit 0; **110 tệp pass, 5.842 test pass, 0 fail**. Thời gian Vitest 102,03 s. Log: [lo-7.4-npm-test.txt](lo-7.4-npm-test.txt).
- `npx tsc --noEmit -p apps/mobile`: exit 0, không lỗi. Log: [lo-7.4-mobile-tsc.txt](lo-7.4-mobile-tsc.txt) (rỗng khi thành công). `npm test` cũng đã kiểm tra kiểu ở root và mobile.
- `npm run mobile:build`: exit 0, **BUILD SUCCESSFUL**, với `MOBILE_BUILD_NO_PIPES=1`, `JAVA_HOME=C:\Program Files\Android\Android Studio\jbr`. Log: [lo-7.4-mobile-build.txt](lo-7.4-mobile-build.txt).
- Đóng gói sạch bổ sung: Gradle `:app:clean :app:assembleDebug --no-daemon --max-workers=4`, cùng JBR/SDK và `-Pandroid.aapt2FromMavenOverride=<SDK>/build-tools/36.0.0/aapt2.exe`; exit 0, **BUILD SUCCESSFUL** trong 1 phút 25 giây. Chỉ xóa/tạo lại đầu ra build của app trong workspace, giữ thư viện native vừa build. Log: [lo-7.4-apk-clean-build.txt](lo-7.4-apk-clean-build.txt).
- `git diff --check`: sạch. Không thay đổi `packages/core`, `packages/work`, `packages/reader*`, đặc tả hay các tệp hướng dẫn được bảo vệ.

## APK và chênh lệch dung lượng

APK cuối (debug, `arm64-v8a`): **`D:\work_place\mathtwin\apps\mobile\android\app\build\outputs\apk\debug\app-debug.apk`**.

| Bản | Byte | MB thập phân | MiB |
| --- | ---: | ---: | ---: |
| `mobile:build`, đóng gói tăng dần | 27.061.855 | 27,061855 | 25,808196 |
| Đóng gói sạch, APK cuối | **22.573.225** | **22,573225** | **21,527505** |
| Mốc 2026-11-30 theo prompt | ≈ 22.900.000 | 22,9 | ≈ 21,839 |

- APK cuối **nhỏ hơn mốc 22,9 MB khoảng 326.775 byte = 0,327 MB (1,43%)**. Vì mốc cũ đã làm tròn và không còn APK gốc để so từng mục, không quy chính xác chênh nhỏ này cho một thay đổi mã cụ thể, cũng không coi đó là mức tiết kiệm do gỡ ONNX Android.
- Số 27,06 MB ở lần build tăng dần lớn hơn mốc khoảng 4,162 MB. Đối chiếu hai APK vừa tạo: **cùng danh sách mục, nội dung từng mục giống hệt, tổng dữ liệu nén cùng 22.396.928 byte**. Đóng gói sạch giảm **4.488.630 byte**; phần ngoài dữ liệu nén giảm từ 4.664.927 xuống 176.297 byte. Như vậy phần phình này là khoảng trống/cấu trúc của archive tăng dần, không phải thêm thư viện, model hay mã UI. Bằng chứng: [lo-7.4-apk-comparison.json](lo-7.4-apk-comparison.json).
- Thành phần nén chính: native llama.cpp/C++ **9.502.396 byte**, DEX **5.995.300 byte**, ONNX Runtime **Web WASM 4.504.736 byte**, web khác **669.977 byte**, phần khác **1.724.519 byte**. WASM vẫn phục vụ bộ đọc chữ viết tay; ẩn tính năng phát triển không tự loại mã khỏi APK.
- Kiểm tra ZIP/DEX: chỉ ABI `arm64-v8a`; không có thư viện ONNX Runtime Android, lớp `ai/onnxruntime` hoặc hai asset giấy phép ONNX Android đã bỏ. Bundle `index-B3poDekY.js` trong APK khớp từng byte với `apps/mobile/dist/assets/` vừa build. Kết quả: [lo-7.4-apk-check.json](lo-7.4-apk-check.json); bản tăng dần: [lo-7.4-apk-incremental.json](lo-7.4-apk-incremental.json).
- SHA-256 APK cuối: `f10f712c34be7a3be81408b35e6bde9f194e478fccd503e66a8a9af14aad1bc8`.

## Quyết định & giả định

- Chỉ làm Lô 7.4 và điểm nhẹ Sửa đề được giao; không mở rộng luồng sửa ở các màn khác. Không thêm dependency, chuỗi hiển thị hoặc gọi mạng.
- Dùng callback tùy chọn để màn lời giải mở trong nhánh xem lời giải của luồng chấm vẫn tương thích với cách gọi hiện có.
- Đếm bước theo chuyển màn, tách khỏi số chạm/ký tự của phép đo công nhập. Chưa coi đếm bằng code là kết quả preview.
- Mốc 22,9 MB ngày 2026-11-30 là số đã làm tròn trong prompt; dùng MB thập phân (1 MB = 1.000.000 byte), đồng thời báo MiB để tránh lẫn đơn vị. Không có APK gốc của mốc này để đối chiếu từng tệp.
- Theo chỉ định của người dùng, preview giao Claude. Phần offline Android là quyết định đã chốt ở prompt giai đoạn 4 và 7, khác kiến trúc cloud/web ban đầu của spec; không sửa đặc tả hoặc các tệp hướng dẫn.
