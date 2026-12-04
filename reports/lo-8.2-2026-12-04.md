# Báo cáo Lô 8.2 — sửa review vòng 1, 2026-12-04

Trạng thái: hoàn tất dữ liệu Lô 8.2 theo `.ai/reviews/8.2-r1.md`; `arrowPolicy: ascii`, `complete: true` sau khi `verify-data.py` qua. Không fine-tune, không sang 8.3, không commit/upload.

## Trả lời từng mục review

1. **Đã sửa chính sách mũi tên:** ảnh giữ ký hiệu gốc `→`/`⟶`/`⇒`, nhãn tương ứng `->`/`->`/`=>`, lưu `originalText`. Vocab gốc có `-`, `>`, `=` và giữ nguyên SHA. Renderer vẽ ba kiểu mũi tên bằng nét, không phụ thuộc font có glyph. Thêm 180 ảnh tổng hợp: 60 đường đi, 60 hàng Dijkstra, 60 câu chọn đỉnh gần nhất; riêng phần thêm gồm 150 dòng `→`, 15 dòng `⟶`, 15 dòng `⇒`. Nhận lại 1 crop thật có mũi tên (4 ảnh gồm biến thể). Nguồn AI không có crop qua DP nào được nhận thêm; mọi crop đủ điều kiện sau ánh xạ đều được verify kiểm lại.
2. **Đã sửa manifest:** ghi `arrowPolicy: ascii`, `arrowMappings`, số dòng mũi tên theo nguồn/ký hiệu/kiểu mẫu. Prepare luôn ghi `complete: false`; verify chỉ ghi `complete: true` vào hai manifest sau khi mọi kiểm tra qua.
3. **Đã cập nhật thống kê:** bảng nguồn, số dòng mũi tên và tỷ lệ bỏ mới ở dưới.

## Tệp tạo/sửa trong vòng review này

- `tools/train-h/prepare-data.py`: ánh xạ ba ký hiệu, giữ ảnh/chữ gốc, bổ sung 180 ảnh và số liệu manifest.
- `tools/train-h/verify-data.py`: kiểm ánh xạ từng nhãn, nhận đủ crop qua cổng, tính lại độ phủ (ít nhất 150 dòng `→`), provenance và hoàn tất manifest sau khi qua kiểm tra.
- `tools/train-h/test-data.py`: mở rộng kiểm tra ánh xạ và cách vẽ ba ký hiệu gốc.
- `tools/train-h/DATA.md`: ghi chính sách đã duyệt, cách chạy và số lượng bổ sung.
- `tools/train-h/data-manifest.json`: thống kê/hash mới, không chứa câu bài làm thật.
- `.ai/train-h/report-8.2.md` (tệp này); tạo lại 30 mẫu và contact sheet trong `.ai/train-h/samples/` đã gitignore.
- Dữ liệu ngoài repo: `D:/work_place/mathtwin-train/data/lo-8.2/` (ảnh, train.jsonl, audit, manifest).

Không sửa app, mã sản phẩm hay tệp bảo vệ. Không chạy lại detector/DP; dùng nguyên crops/corpus đã dựng và các loại bỏ thủ công đã được review. Các untracked của công việc trước giữ nguyên.

## Dữ liệu cuối

Chỉ dùng `train.jsonl` để lập danh sách train ở lô sau. Không quét mọi PNG: `raw/` và PNG cũ có thể chứa dòng đã loại.

| Nguồn | Đầu vào | Crop gốc qua DP | Crop cuối | Tổng sau tăng cường | Tỷ lệ |
|---|---:|---:|---:|---:|---:|
| Thật train-dev | 15 cặp / 20 trang / 145 mảnh solution/table | 72 | 64 | 256 | 7,17% |
| AI generated-dung | 38 cặp / 44 trang / 195 mảnh solution/table | 68 | 68 | 136 | 3,81% |
| Tổng hợp | 4 ngữ liệu được phép | — | 3180 | 3180 | 89,03% |
| Tổng | | 140 | 3312 | 3572 | 100% |

Tỷ lệ bỏ mảnh truth sau mọi cổng: thật **81/145 = 55,86%** (trước 56,55%); AI **127/195 = 65,13%** (không đổi). Cặp không còn crop vẫn nằm trong mẫu số; còn crop thật của 12/15 cặp và AI của 27/38 cặp. Không lấy val-dev để bù. Loại nguyên dòng nếu vẫn có ký hiệu ngoài vocab hoặc nhãn sau ánh xạ dài quá giới hạn; không thay ngầm ký hiệu khác.

Số dòng có ít nhất một ký hiệu mũi tên gốc: thật **4 ảnh / 1 crop**, AI **0**, tổng hợp **653**, toàn bộ **657** (gồm biến thể). Trong tổng hợp: **605 dòng `→`**, **15 dòng `⟶`**, **33 dòng `⇒`**; vượt cổng ≥150 dòng `→`. Verify đối chiếu nhãn ASCII với `originalText` trên mọi dòng.

Đúng detector/sampler của h, lề 1,8; hash tensor encoder đối chiếu `rotatedLineTensor` đã có từ bước cắt trước. Giữ nguyên cổng DP, 8 crop thật loại do lẫn chữ/số lân cận và hash của chúng. Không sửa truth.

Corpus gồm 969 mục trước tách dòng; work-text lấy claim.raw chuẩn của 6480 fixture dev, SGK chỉ 25 ID dev trong allowlist. Tổng hợp cuối: 750 ảnh truth train-dev / 750 work-text dev / 750 SGK dev / 930 mẫu miền tự soạn. Vocab SHA giữ nguyên `17f72cc46a4c2ac47bde547964df342d5b110eb325b3018940df173f43438da1`.

Ba font Patrick Hand/Mali/Sriracha, 1060 ảnh/font; revision/SHA trong fonts.json, OFL 1.1, đã kiểm glyph tiếng Việt có dấu. 1614 nền kẻ ngang / 1566 nền ô li; 185 ảnh có số bị gạch chéo trong lề riêng, không che chữ đích. Seed 8202.

Phủ trên 3180 ảnh tổng hợp: `=` 1071 dòng; `+` 595; `(` 944; `)` 1024; `,` 1051; số nhiều chữ số 1505; `v1` 300; bảng Dijkstra 215; nhãn hoa/thường 150. Các ký hiệu ngoài vocab còn bị loại nguyên dòng: `∞`, `≈`, `·`, `−`; audit cục bộ giữ lý do. Histogram đầy đủ theo nguồn nằm trong data-manifest.json.

Histogram chữ số (3572 mẫu, gồm biến thể): 0:909, 1:2259, 2:1162, 3:1174, 4:1128, 5:1039, 6:740, 7:724, 8:716, 9:702. Dấu thanh theo NFD: sắc 3937, huyền 5536, nặng 3401, hỏi 2063, ngã 915.

30 mẫu ngẫu nhiên phân tầng (10 thật / 10 AI / 10 tổng hợp, seed 8232) tại `.ai/train-h/samples/`: index.html, labels.jsonl và contact-1/2/3.png. Đã xem cả ba contact sheet mới, gồm crop thật vừa nhận lại và mẫu tổng hợp có mũi tên. Đã xem riêng ảnh bổ sung hàng Dijkstra, câu gần nhất, `⟶` và `⇒`: ký hiệu ảnh khớp chữ gốc, nhãn ASCII theo chính sách. Ảnh/nhãn chỉ ở máy, không trong phần đưa vào git.

## Kiểm tra

- `verify-data.py`: **3572 ảnh**, SHA/kích thước/RGB, nhãn/vocab, parent/provenance, đủ crop sau ánh xạ, độ phủ mũi tên và 30 mẫu đều qua; **0 val-dev trong train**, `readyForTraining: true`.
- Python `test-data.py`: **5 pass / 0 fail**.
- `npm test -- --config tools/train-h/vitest.config.mjs --configLoader native`: **111 tệp pass; 5850 test pass / 0 fail**, 77,07 giây; log `.ai/train-h/8.2-r1-npm-test.txt`.
- Typecheck root và mobile trong npm test: đã qua. `git diff --check`: sạch; không có thay đổi ở tệp tracked/bảo vệ.
- Không đổi app nên không mobile:build, không adb. Không chạy đo OCR/đầu–cuối hoặc huấn luyện.

## Quyết định & giả định

Áp dụng nguyên quyết định mũi tên của Claude; chọn `=>` cho `⇒` vì `=` và `>` đều có trong vocab. Bổ sung cố định 180 ảnh để đảm bảo riêng ký hiệu `→` có ít nhất 150 dòng; lượng này và hỗn hợp nguồn không tối ưu theo validation. Giữ split 15/6 byte nguyên vẹn; không mở nội dung val-dev, chỉ kiểm ID/provenance chống rò rỉ, không mở bộ kín. Giữ nguyên vocab/model/app, không tuyên bố cải thiện CER. Hoàn tất đúng Lô 8.2 và dừng chờ review.
