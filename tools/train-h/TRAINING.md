# Lô 8.3 — fine-tune cục bộ

Không đổi app/manifest, không mở tập kín, không upload. Venv có sẵn của 8.1; không cài thêm thư viện. Chỉ `data/lo-8.2/train.jsonl` là danh sách huấn luyện. Script kiểm hash danh sách, từng PNG, split, vocab và checkpoint gốc trước khi train. 3.572 dòng: real 256, generated 136, synthetic 3.180; không có dữ liệu chữ viết tay chung.

```powershell
. ./tools/train-h/env.ps1
$trainPython = 'D:\work_place\mathtwin-train\venv\Scripts\python.exe'
& $trainPython -I tools/train-h/test-train.py
& $trainPython -I tools/train-h/train.py --run 1 *> D:\work_place\mathtwin-train\logs\lo-8.3-run-1.log
# Tiếp tục từ epoch đã hoàn tất, giữ nguyên tất cả tham số:
& $trainPython -I tools/train-h/train.py --run 1 --resume
```

`--run` chỉ nhận 1/2/3, tạo cấu hình độc quyền trong `D:\work_place\mathtwin-train\lo-8.3\run-N`; không được xóa thư mục để lách số lượt. Mọi lượt bắt đầu từ `original/best_ep11.pth`. Resume giữ optimizer, scaler, RNG, best CER và số epoch không cải thiện. Nếu gián đoạn giữa epoch, chạy lại epoch đó từ checkpoint hoàn tất trước; epoch chưa hoàn tất không được chọn. Lỗi ở bước khởi tạo trước cập nhật trọng số có thể tiếp tục bằng `--resume`.

Mặc định: AdamW LR `5e-6`, weight decay `.01`, AMP fp16, batch 1, accumulation 8, clip gradient 1, seed 8301, tối đa 12 epoch, patience 3. Mỗi epoch 960 mẫu, đúng 320 mỗi nguồn; trộn thứ tự bằng seed riêng mỗi epoch. Trong mỗi nguồn, lấy chu kỳ hoán vị không hoàn lại rồi mới lặp; các biến thể được chuẩn bị ở 8.2, không tăng cường thêm ở đây. CNN đóng băng toàn bộ, gồm BatchNorm statistics và dropout; Transformer được cập nhật. `--freeze features` cho phép cập nhật projection CNN nhưng vẫn giữ VGG features/BN. Không dùng nhãn chấm để chọn trọng số.

Nếu forward fp16 tạo loss không hữu hạn, tính lại đúng mẫu đó bằng fp32 trước backward; không bỏ mẫu. Đếm `fp32ForwardRetries` và AMP skipped updates từng epoch. Lượt 1 đã dừng vì forward fp16 tràn số trước khi bổ sung cơ chế này; lượt lỗi vẫn tính trong tối đa ba lượt.

Sau từng epoch: lưu candidate, xuất ONNX bằng đường 8.1, chạy chính `compare.mjs` trên đủ sáu cặp `valDev` cố định. **CER ONNX toàn trang căn dòng DP** là tiêu chí duy nhất cho best checkpoint và early stopping; loss train, sai số và conf chỉ được báo. Mốc gốc cũng được quyền thắng nếu không epoch nào cải thiện. Không dùng val-dev cho gradient. Dừng trước khi mở epoch mới khi đã dùng 5,5 giờ; cấu hình đang dùng đủ nhỏ để một epoch cộng phép đo nằm trong phần thời gian còn lại của giới hạn 6 giờ.

`history.json` ghi loss theo token, CER, thời gian, source counts, optimizer updates/AMP skips, peak VRAM. `latest.pt` chứa model/optimizer/scaler/RNG; `best.pth` chứa state dict tốt nhất; `val-NN.json` chỉ có số liệu/ID/hash, không chứa chữ bài làm. Log và checkpoint không được commit/upload.

Đo ứng viên đã fine-tune (không áp cổng tương đương 8.1):

```powershell
node tools/train-h/compare.mjs --fine-tuned --candidate .models/h2 --output D:\work_place\mathtwin-train\lo-8.3\final-comparison.json
```

Phép đo giữ nguyên detector gốc, ratio 1.8, gap 2.5, threshold .3, ORT CPU 2 luồng. Báo hash thực của hai encoder/decoder/vocab. `confidence` là các ngưỡng tích lũy, `wrong/accepted` trên nhóm dòng DP có truth lời giải/bảng; conf nhóm = min các dòng. Dòng thiếu không thể trở thành dòng confident. Chỉ đề xuất ngưỡng sau huấn luyện, không dùng ngưỡng để chọn checkpoint. `--fine-tuned` chỉ bỏ exit code của cổng tương đương 8.1, không tự xác nhận đạt cổng 8.3.

`eval:mvp` có tham số dành cho đo local `--h-model-dir`, `--h-detector-dir`, `--artifacts`; không đổi manifest của app. Hash thực của mọi tệp được đưa vào fingerprint, kiểm vocab và detector gốc. Dùng cùng đường reader/ORT hai luồng cho model gốc và h2. `--artifacts` đưa cả checkpoint riêng tư và báo cáo ra ngoài repo.

`node tools/train-h/stage-val.mjs` chép đúng sáu cặp vào `lo-8.3/val-pairs`, chỉ ảnh `bai-*`/`de-*` nếu có, truth, lines, nhãn chấm và metadata; không dùng `h-lines.json`. Lưu hash cả nguồn/bản sao. Dev được cấp không có ảnh đề: dùng `--allow-missing-problem-images --problem-read none`. Đề được nhập từ truth vào luồng form với canvas trắng 1 px nội bộ, không gọi bộ đọc đề/dò hình. Metadata có hash ảnh đề bị lược khỏi bản dev thì chỉ hash ảnh đề đó được bỏ qua; hash ảnh bài làm vẫn bắt buộc. Tùy chọn này không dùng được với `--problem-read b`, không được viện dẫn làm số đo đọc đề/hình. Cả hai model dùng đúng cùng thư mục và chế độ; việc hỏi, sửa, soát bài và chấm chạy toàn bộ luồng `runMvpSample` hiện hành.

```powershell
node tools/train-h/stage-val.mjs
npm run eval:mvp -- --source real --dir D:\work_place\mathtwin-train\lo-8.3\val-pairs --engine h --problem-read none --allow-missing-problem-images --h-model-dir D:\work_place\mathtwin-train\original --h-detector-dir D:\work_place\mathtwin-train\original --artifacts D:\work_place\mathtwin-train\lo-8.3\matched --date 2026-12-04 --tag h-old
# Giữ nguyên lệnh, chỉ đổi --h-model-dir thành D:\work_place\mathtwin\.models\h2 và --tag thành h2.
./tools/train-h/plot-curves.ps1 -RunDirectory D:\work_place\mathtwin-train\lo-8.3\run-2
```
