# Đường huấn luyện `h` — Lô 8.1

Chỉ dựng và kiểm đường PyTorch → ONNX, **chưa làm dữ liệu 8.2 hay fine-tune 8.3**. Không thay model của app, không upload. Tất cả trọng số, venv, cache, log, bản xuất đặt trong `D:\work_place\mathtwin-train`. Không chạy `mobile:build`, không đụng `apps/mobile/android`.

## Dựng môi trường

PowerShell tại gốc repo:

```powershell
./tools/train-h/setup.ps1
. ./tools/train-h/env.ps1
$trainPython = 'D:\work_place\mathtwin-train\venv\Scripts\python.exe'
& $trainPython -I tools/train-h/run.py inspect
& $trainPython -I tools/train-h/run.py export
& $trainPython -I tools/train-h/run.py validate
```

`setup.ps1` tạo venv độc lập bằng Python 3.11, không cài vào Python hệ thống. Có thể truyền `-Python <python.exe>`. `requirements.txt` ghim thư viện trực tiếp; `logs/environment.txt` ghi toàn bộ phiên bản đã cài. `fetch.py` chỉ tải HTTP GET các tệp công khai, revision cố định, kiểm byte và SHA-256. Không thực thi mã trong repo model; nạp `.pth` bằng `torch.load(weights_only=True)`, `load_state_dict(strict=True)`.

## Model và xuất

- Checkpoint chính xác của `h`: [best_ep11.pth tại revision f1973b9](https://huggingface.co/vudang449/vietocr-vietnamese-handwriting/tree/f1973b930f907c378f6e3152ce9d8658724b228a), 151.785.927 byte; SHA-256 `f73bc43c152f882a7de3adc38be93901070ecc4b1bbf6ffa02440fd0906fa3ff`.
- VGG19-BN, pooling của VietOCR, projection 256; Transformer 6 encoder + 6 decoder, 8 head, FFN 2048; vị trí sin/cos 1024, từ vựng 233.
- `model.py` dựng kiến trúc khớp state dict. Nguồn kiến trúc: [VGG](https://github.com/pbcquoc/vietocr/blob/master/vietocr/model/backbone/vgg.py), [Transformer](https://github.com/pbcquoc/vietocr/blob/master/vietocr/model/seqmodel/transformer.py), [cấu hình](https://github.com/pbcquoc/vietocr/blob/master/config/base.yml). VietOCR của Phuoc Tran, Apache-2.0; xem [giấy phép upstream](https://github.com/pbcquoc/vietocr/blob/master/LICENSE).
- Đường train dùng `nn.Transformer` nguyên bản. Đường export triển khai attention bằng Linear/MatMul/Softmax trên cùng tham số, tránh reshape cố định chiều T của exporter MHA. `validate` đối chiếu hai đường trước khi so ONNX.
- Xuất opset 17, trọng số fp16, **I/O float32**: `image [B,3,32,W] → memory [S,B,256]`; `tokens int64 [T,B], memory float32 → logits float32 [B,233]`. Token 0 pad, 1 sos, 2 eos, 3 mask. `vocab.txt` sao chép nguyên byte; khác SHA thì dừng.
- Giữ LayerNorm ở fp32. Nếu chuyển cả LayerNorm sang fp16, ORT Node 1.31.1 lỗi native lúc tối ưu encoder, dù ORT Python 1.20.1 chạy được. Bản cuối chạy với tối ưu mặc định, không cần vá tham số session của sản phẩm.
- RGB chia 255, cao 32, giải mã greedy tối đa 128 bước. Lệnh `infer` nhận ảnh **một dòng** với resize bilinear; phép đo trang bên dưới dùng đúng `rotatedLineTensor`/supersampling của sản phẩm, không dùng PIL để thay chuẩn hóa của app.
- Checkpoint có `S = 2 × floor(W/4)` và bảng vị trí 1024: chiều rộng hữu dụng tối đa 2051 px. Bộ cắt dòng hiện có cap 4000 nhưng cả model gốc và bản xuất đều bị giới hạn bởi bảng vị trí này; lô 8.1 không thay reader hay kéo dài bảng vị trí.
- Không cần vá đồ thị gốc hay ánh xạ Linear nặc danh. `export/` có cả fp32 để debug và fp16 dùng đối chiếu. Không chép vào `.models/h2` ở lô này.

Suy luận một ảnh dòng được phép, đầu ra giữ ở `logs/infer.json` trên D::

```powershell
& $trainPython -I tools/train-h/run.py infer --image D:\work_place\mathtwin-train\probe-line.png
```

## Đo qua reader thật

```powershell
npm run build
npm run build:mvp -w @mathtwin/eval
node tools/train-h/compare.mjs --synthetic
node tools/train-h/compare.mjs
```

Lệnh không tham số chỉ mở 6 cặp `valDev` trong `split.json`, **chỉ** ở `D:\work_place\mathtwin-real-dev`. Thiếu ảnh thì dừng, không tự tìm trong `real-pairs*`/bộ kín. Đường dẫn sau giải liên kết cũng phải ở trong root cho phép. Cần ảnh `bai-1.jpg`, `bai-2.jpg`… và `lines.json` tại từng cặp. Không cần ảnh đề hay nhãn chấm để đo OCR.

Split đã cố định trước khi đo: train-dev 15, val-dev 6; phủ năm nhóm bài có trong dev. Không chia dòng của một cặp sang cả hai phía. Không mở dữ liệu train để tạo corpus trong lô này.

`compare.mjs` gọi **chính `HandwrittenLineReader`**, cùng detector đã kiểm hash, cùng tùy chọn `ratio=1.8, gap=2.5, threshold=.3`, ORT CPU 2 luồng. Hai model lần lượt đọc cùng trang. Báo CER vùng solution/table, CER bỏ dấu, dòng sai chữ số, số nhóm căn có conf ≥ .85 nhưng sai, thời gian (không gồm tạo session), số dòng thừa/thiếu. Căn bằng `alignWorkLines` và công thức CER của `mvp-pairs-cli.ts`. Conf nhóm lấy min của các dòng OCR; báo tử/mẫu để tính tỷ lệ. Dòng thừa không tính vào CER, như bộ đo gốc.

Chênh CER tính theo **điểm phần trăm**, xuất trừ gốc; đạt tương đương khi trị tuyệt đối ≤ .3, cổng dừng khi > 1. `logs/val-comparison.json` chỉ chứa số liệu, mã cặp và hash ảnh; ghi checkpoint sau mỗi cặp và chỉ đánh dấu complete khi đủ cả sáu. Đây là phép đo OCR, không phải bằng chứng về độ phủ hay an toàn chấm đầu–cuối của 8.3.

## Đo tốc độ huấn luyện

```powershell
& $trainPython -I tools/train-h/run.py benchmark --batch 1 --accumulation 4 --width 320 --length 64 --steps 16
```

Chỉ tensor/nhãn tổng hợp seed 81, không dùng dòng thật. AdamW + AMP fp16 + tích lũy gradient, kiểm loss hữu hạn và trọng số thực sự thay đổi; không lưu checkpoint. Đo sau warm-up, có cả backward và optimizer update; báo lines/s, peak allocated/reserved của PyTorch (không phải tổng VRAM của desktop). Không coi đây là một lượt fine-tune/chọn checkpoint. Không suy diễn số liệu này thành tốc độ ở chiều dài khác.

Trọng số do model card khai Apache-2.0; revision này không có tệp LICENSE riêng mặc dù manifest app trỏ tới đường dẫn LICENSE. Dữ liệu gốc [5CD-AI/Viet-Handwriting-OCR-v2](https://huggingface.co/datasets/5CD-AI/Viet-Handwriting-OCR-v2) khai CC BY-NC-ND 4.0. Ghi nhận nguồn theo phạm vi phi thương mại đã chốt; không tải dataset gốc trong 8.1.

Sau khi chạy xong **dừng để Claude review**. Không tự tạo dataset, không train miền, không chỉnh ngưỡng conf, không phân phối model.

Kiểm tra toàn repo, giữ nguyên tập test nhưng đưa cả cache Vitest/Vite về thư mục train. Native config loader tránh sinh bundle config tạm trong repo:

```powershell
npm test -- --config tools/train-h/vitest.config.mjs --configLoader native
```
