# Lô 8.1 — khảo sát và dựng đường huấn luyện `h`

**Trạng thái: đã dựng và kiểm đường kỹ thuật; CHƯA đóng cổng nghiệm thu 8.1 vì thiếu ảnh val-dev tại đường dẫn được phép. DỪNG, chưa sang 8.2.**

Không thay model app, reader, parser, core hay ngưỡng conf. Không sửa các tài liệu bị cấm; không chạy `mobile:build`/adb hay ghi vào `apps/mobile/android`. Không commit, push hoặc upload.

## 1. Nguồn trọng số, kiến trúc và giấy phép

Tìm được **đúng** checkpoint PyTorch của model `h`, không phải checkpoint thay thế: [vudang449/vietocr-vietnamese-handwriting, revision f1973b930f907c378f6e3152ce9d8658724b228a](https://huggingface.co/vudang449/vietocr-vietnamese-handwriting/tree/f1973b930f907c378f6e3152ce9d8658724b228a). Tệp đã tải và kiểm byte/SHA-256:

| Tệp gốc | Byte | SHA-256 |
| --- | ---: | --- |
| best_ep11.pth | 151785927 | f73bc43c152f882a7de3adc38be93901070ecc4b1bbf6ffa02440fd0906fa3ff |
| encoder_fp16.onnx | 56840986 | 76d0f32db0b8e2e9fe511fc8f2fabc4714279056446f71e019889252a33cc585 |
| decoder_fp16.onnx | 20200927 | 9074104e8bf7f78da53f5fc003cae1ef4c54b4c811069fa893c41980d13531c1 |
| vocab.txt | 701 | 17f72cc46a4c2ac47bde547964df342d5b110eb325b3018940df173f43438da1 |

Detector giữ nguyên từ manifest app: 9.929.594 byte, SHA-256 `090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f`, [release ocr-v1](https://github.com/duchoa1297/vietocr-onnx/releases/tag/ocr-v1).

Kiến trúc VGG19-BN + Transformer, **37.650.217 tham số**; projection 256, 8 attention head, 6 lớp encoder + 6 decoder, FFN 2048, bảng vị trí sin/cos 1024. Nguồn kiến trúc: [VGG](https://github.com/pbcquoc/vietocr/blob/master/vietocr/model/backbone/vgg.py), [Transformer](https://github.com/pbcquoc/vietocr/blob/master/vietocr/model/seqmodel/transformer.py), [base config](https://github.com/pbcquoc/vietocr/blob/master/config/base.yml). Pooling còn được đối chiếu trực tiếp từ ONNX gốc. Nạp toàn bộ state dict bằng `weights_only=True`, `strict=True` đã thành công.

Bảng ký tự **233 token**, giữ nguyên byte, kể cả token dấu cách; 0 pad, 1 sos, 2 eos, 3 mask. Không thêm/thay ký tự. `run.py` dừng nếu SHA bảng ký tự khác. Không yêu cầu đổi vocabulary để dựng đường kỹ thuật này.

[Model card](https://huggingface.co/vudang449/vietocr-vietnamese-handwriting) khai Apache-2.0; revision này không có LICENSE riêng trong danh sách tệp, dù manifest app hiện có URL LICENSE. [VietOCR upstream](https://github.com/pbcquoc/vietocr/blob/master/LICENSE) là Apache-2.0. Dữ liệu huấn luyện gốc [5CD-AI/Viet-Handwriting-OCR-v2](https://huggingface.co/datasets/5CD-AI/Viet-Handwriting-OCR-v2) khai CC BY-NC-ND 4.0 và hiện gated. Chỉ ghi nguồn theo phạm vi phi thương mại đã chốt; không tải dataset, không đăng nhập hay chấp thuận điều khoản.

## 2. Môi trường và đường xuất

Mọi tệp lớn và môi trường nằm dưới **`D:\work_place\mathtwin-train`**:

- `venv/`: Python 3.11.9 riêng; PyTorch **2.5.1+cu121**, CUDA khả dụng; torchvision 0.20.1+cu121, NumPy 1.26.4, ONNX 1.17.0, ORT Python 1.20.1, onnxconverter-common 1.14.0.
- `cache/`, `tmp/`: HF/torch/pip/npm và cache kiểm thử; `env.ps1` thiết lập trước các lệnh. Native loader của cấu hình test tránh bundle config tạm trong repo. Cache import script ban đầu đã chuyển sang thư mục train; các lần chạy sau tắt ghi bytecode script.
- `original/`: checkpoint, bốn tệp `h`, provenance có URL/revision/hash.
- `export/`: fp32 debug, fp16 dùng kiểm, vocab nguyên byte.
- `logs/`: phiên bản đầy đủ, kiểm nạp/xuất/số học, benchmark, so synthetic, build/typecheck và npm test. Không có chữ bài làm thật trong báo cáo repo.

`pip check`: **No broken requirements found.** Không cài/chỉnh Python hệ thống. Thư viện VietOCR thử trong venv đã gỡ; code dùng kiến trúc dựng trực tiếp, không thực thi Python tải từ model repo.

Đường train dùng `nn.Transformer` nguyên bản. Đường export tính attention bằng Linear/MatMul/Softmax trên cùng trọng số để giữ chiều T động. Xuất opset 17, trọng số fp16 và I/O float32:

| Thành phần | Đầu vào | Đầu ra |
| --- | --- | --- |
| encoder | `image float32 [B,3,32,W]` | `memory float32 [S,B,256]` |
| decoder | `tokens int64 [T,B]`, `memory float32 [S,B,256]` | `logits float32 [B,233]` |

**Giữ LayerNorm fp32**: bản chuyển cả LayerNorm thành fp16 làm ORT Node **1.31.1** lỗi native `0xC0000005` khi tối ưu encoder, dù Python ORT chạy được. Bản cuối nạp/chạy được với tối ưu ORT mặc định; không cần đổi tham số session hay code reader sản phẩm. Đây là xử lý ổn định số học trong đồ thị, không đổi giao diện.

| Tệp xuất cuối | Byte | SHA-256 |
| --- | ---: | --- |
| encoder_fp16.onnx | 56709544 | 752b298c0676eb2fa2b3d27c34d1c496ef3fd8cc866d30c2c5a70f69e1bb8930 |
| decoder_fp16.onnx | 19857474 | 50d1edf18b190ebedb4d44d9adb26095b7269c9e789b76bbb89b134ac1182b49 |
| vocab.txt | 701 | 17f72cc46a4c2ac47bde547964df342d5b110eb325b3018940df173f43438da1 |

Ảnh RGB chia 255, cao 32; phép đo trang dùng chính bộ cắt xoay/supersampling của reader. Suy luận PyTorch trên một dòng tổng hợp công khai đã chạy, kết thúc bằng EOS, không truncated; không dùng ảnh thật để smoke-test.

Giới hạn có sẵn được giữ: `S = 2 × floor(W/4)` và buffer vị trí 1024, tức W tối đa hữu dụng 2051 px. Bộ cắt hiện có cap 4000 nhưng cả model gốc lẫn bản xuất đều có giới hạn buffer này. Không sửa reader/kéo dài buffer ở 8.1.

## 3. Bằng chứng kiểm tương đương và cổng còn thiếu

**Kiểm số học bản cuối** (`logs/validate.json`): W = 32, 97, 320, 777, 1600, 2048; B = 1 và 2; T = 1, 3, 17, 128. Attention export fp32 khớp đường PyTorch nguyên bản trong tolerance của script. **24/24 tổ hợp logits có argmax giống ONNX `h` gốc**; chênh tuyệt đối lớn nhất với gốc: memory 0,004883, logits 0,007841. Đây là tensor tổng hợp, không phải chứng nhận CER val-dev.

**Kiểm tích hợp**: `compare.mjs --synthetic` chạy hai model bằng chính `HandwrittenLineReader`, detector gốc, `ratio=1.8, gap=2.5, threshold=.3`, Node ORT CPU 2 luồng. Ba thư mục đầu theo thứ tự tên trong `testdata/images-synthetic-hw`: `01-elements-multigraph-dancing-perspective`, `01-elements-multigraph-dancing-straight`, `01-elements-multigraph-patrick-perspective`.

| Chỉ số, tổng 3 trang | `h` gốc | Xuất lại |
| --- | ---: | ---: |
| Dòng OCR | 34 | 34 |
| Trang chữ OCR trùng nguyên văn | 3/3 | 3/3 |
| CER solution/table, căn DP | 10/172 = 5,814% | 10/172 = 5,814% |
| CER bỏ dấu | 8/172 = 4,651% | 8/172 = 4,651% |
| Nhóm dòng sai chữ số | 0 | 0 |
| Nhóm conf ≥ 0,85 nhưng sai / tổng nhóm conf ≥ 0,85 | 0/4 | 0/4 |
| Thời gian đọc, không gồm tạo session | 15,797 s | 11,874 s |

**Chênh CER = 0 điểm %.** Ba trang cùng nhóm bài, lần lượt chạy gốc rồi xuất; không suy diễn tốc độ hay CER này ra tập thật. Căn dòng, lọc vùng solution/table và đếm số dùng định nghĩa của `eval:mvp`; báo thêm dòng thừa/thiếu, không tính dòng thừa vào CER. Chi tiết không chứa chữ OCR ở `logs/synthetic-comparison.json`.

**Val-dev chưa đo được.** Đã kiểm `D:\work_place\mathtwin-real-dev`: có 21 cặp lẻ nhưng chỉ có JSON, không có ảnh `bai-*.jpg/png`. Chạy `node tools/train-h/compare.mjs` dừng rõ tại `real-03` vì thiếu ảnh, không tạo CER giả. Không tự mở/tìm trong `mathtwin-real-pairs*`, thư mục draft hay báo cáo debug/kín để lấy ảnh/crop thay thế. Đã gửi yêu cầu chép ảnh dev vào root được phép trong lúc tiếp tục công việc độc lập.

Cần Claude/người dùng đặt ảnh của sáu cặp val bên dưới vào đúng root cho phép, rồi chạy lại lệnh đo. **Cổng ≤ 0,3 điểm % trên val-dev chưa có bằng chứng; cổng > 1 điểm % chưa đánh giá.** Không coi synthetic hoặc tensor parity là thay thế cổng đó. Chưa đo đầu–cuối và không đưa ra kết luận mới về chấm oan/sai ra ĐÚNG.

## 4. Split cố định theo cặp

Chọn trước khi đo OCR, lưu `tools/train-h/split.json`; ưu tiên phủ đủ năm nhóm bài thực sự có trong 21 cặp. Không chia dòng cùng một cặp vào hai phía.

**Val-dev (6)**: `real-03` (Hamilton), `real-07` (Euler), `real-23` (shortest_path), `real-33` (postman), `real-35` (TSP), `real-41` (shortest_path).

**Train-dev (15)**: `real-01`, `real-05`, `real-09`, `real-11`, `real-13`, `real-15`, `real-17`, `real-19`, `real-21`, `real-25`, `real-27`, `real-29`, `real-31`, `real-37`, `real-39`.

Chưa cắt/gán nhãn dòng thật, chưa sinh corpus; đó là phạm vi 8.2.

## 5. Tốc độ huấn luyện ước lượng bằng phép đo

`run.py benchmark --batch 1 --accumulation 4 --width 320 --length 64 --steps 16` trên **GTX 1650 4 GB**, PyTorch 2.5.1+cu121:

| Chỉ số | Kết quả |
| --- | ---: |
| 16 microstep đo sau warm-up | 4,031 s |
| Tốc độ | **3,969 dòng/s** |
| Peak allocated PyTorch | **709,7 MiB** |
| Peak reserved PyTorch | **732 MiB** |
| Optimizer thực sự cập nhật trọng số | Có |
| AMP scale ban đầu → cuối | 65536 → 16384 |

Bao gồm forward, loss, backward, tích lũy và AdamW `foreach=False`; có kiểm loss hữu hạn và cập nhật tham số. Tensor/nhãn tổng hợp seed 81, không lưu checkpoint đã cập nhật; chỉ là phép ước lượng thông lượng cho đúng kích thước này. Đỉnh PyTorch không bao gồm CUDA context hay VRAM desktop. Chưa đo tốc độ corpus thật hoặc thực hiện một lượt fine-tune miền.

## 6. Tệp tạo và kiểm tra

Chỉ thêm mới:

- `tools/train-h/env.ps1`, `setup.ps1`, `requirements.txt`: môi trường riêng/cache D: và cài đặt tái lập.
- `tools/train-h/fetch.py`: tải revision cố định, xác minh byte/hash.
- `tools/train-h/model.py`, `run.py`: kiến trúc, nạp, suy luận, xuất, đối chiếu và benchmark.
- `tools/train-h/split.json`: 15/6 cố định.
- `tools/train-h/compare.mjs`: đo OCR qua reader sản phẩm, chỉ root/val được phép; kiểm hash baseline, vocab và chống đường dẫn liên kết ra ngoài root.
- `tools/train-h/vitest.config.mjs`: kế thừa cấu hình gốc, chỉ chuyển cache sang thư mục train.
- `tools/train-h/README.md`: cách chạy, nguồn, giới hạn và điểm dừng.
- Báo cáo này.

`npm run build` và `npm run build:mvp -w @mathtwin/eval`: **PASS**. `npm test` chạy cả typecheck gốc và app: **110 file pass, 5.842 test pass, 0 fail**, 109,29 s ở lượt chạy lại sau cài đặt. Lượt đầu gặp 4 timeout khi đang cài PyTorch; không sửa sản phẩm để xử lý. `node --check tools/train-h/compare.mjs`, nạp strict, export/checker, dynamic parity, suy luận PyTorch, so synthetic và `pip check`: **PASS**.

Lệnh kiểm cuối `npm test -- --config tools/train-h/vitest.config.mjs --configLoader native`, với cache chuyển về D:, cũng **110 file pass, 5.842 test pass, 0 fail**, 96,25 s; typecheck gốc và app sạch. Log: `D:\work_place\mathtwin-train\logs\npm-test-final.txt`.

## Quyết định & giả định

1. Dùng đúng `best_ep11.pth`; không cần khảo sát checkpoint gần đúng sau khi đã xác minh đúng trọng số.
2. Dựng kiến trúc trực tiếp theo VietOCR để tránh dependency huấn luyện không dùng, không tự tải backbone. Giữ LayerNorm fp32 sau khi phát hiện lỗi runtime Node; kiểm bản cuối với tối ưu mặc định.
3. Dùng tensor/dòng tổng hợp cho kiểm đường kỹ thuật và đo tốc độ, không dùng dữ liệu val để train hay corpus. Chưa có checkpoint mới đã fine-tune.
4. Giữ bảng ký tự và giới hạn vị trí gốc. Chưa quyết định xử lý ký hiệu ngoài vocabulary ở lô dữ liệu.
5. Chỉ chấp nhận ảnh thật ở root được prompt 8 cho phép; không kế thừa quyền mở `real-pairs-all` của prompt KS-OCR-2 cũ. Thiếu ảnh là việc cần bổ sung để đóng 8.1, không tự mở rộng quyền dữ liệu.
6. **Dừng tại 8.1 chờ review và bổ sung bằng chứng val-dev. Không sang 8.2.**

## 7. Bổ sung của Claude — đo val-dev (2026-12-02)

Claude chép ảnh bài làm của 21 cặp dev lẻ từ bộ 42 cặp sang `D:\work_place\mathtwin-real-dev` (không chép cặp chẵn), rồi chạy `node tools/train-h/compare.mjs`.

| Val-dev 6 cặp (real-03, 07, 23, 33, 35, 41) | `h` gốc | Xuất lại |
| --- | ---: | ---: |
| Trang chữ OCR trùng nguyên văn | 6/6 | 6/6 |
| CER solution/table, căn DP | 335/1274 = 26,30% | 335/1274 = 26,30% |
| CER bỏ dấu | 319/1274 = 25,04% | 319/1274 = 25,04% |
| Nhóm dòng sai chữ số | 7 | 7 |
| conf ≥ 0,85 mà sai | 3/7 | 3/7 |
| Thời gian đọc 6 trang | 52,1 s | 45,4 s |

**Chênh CER 0 điểm % → cổng tương đương 8.1 đạt.** CER bỏ dấu gần bằng CER có dấu: lỗi chủ yếu không nằm ở dấu mà ở ký tự/số/ký hiệu — mục tiêu cho dữ liệu 8.2.
