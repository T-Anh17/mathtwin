# Dữ liệu Lô 8.2

Chỉ chuẩn bị dữ liệu, không fine-tune hay thay model app. Dữ liệu/nhãn thật nằm tại `D:\work_place\mathtwin-train\data\lo-8.2\`; bộ soát 30 dòng nằm trong `.ai/train-h/samples/` đã gitignore. Không upload các thư mục này. `data-manifest.json` trong repo chỉ có số liệu tổng hợp, ký tự đơn, ID và hash; không có câu bài làm hay ảnh.

## Chạy lại

```powershell
. ./tools/train-h/env.ps1
npm run build
npm run build:mvp -w @mathtwin/eval
node tools/train-h/prepare-crops.mjs
$trainPython = 'D:\work_place\mathtwin-train\venv\Scripts\python.exe'
& $trainPython -I tools/train-h/test-data.py
# Chính sách ascii đã được Claude chốt tại .ai/reviews/8.2-r1.md.
& $trainPython -I tools/train-h/prepare-data.py --arrow-policy ascii
& $trainPython -I tools/train-h/verify-data.py
npm test -- --config tools/train-h/vitest.config.mjs --configLoader native
```

Lệnh cắt không nhận đường dẫn tùy ý. Nó kiểm split 8.1 nguyên vẹn, root thật sau giải liên kết, ID train-dev và hash bốn tệp model gốc; chỉ đọc `bai-*`/`lines.json` của 15 cặp train-dev. Không đọc ảnh đề, nhãn chấm, `h-lines.json`, hay sáu cặp val-dev. Nguồn AI chỉ là đúng 38 thư mục có thật ở `.ai/data/generated-dung` (thiếu ID 09, 10). Thiếu nguồn thì dừng; không tìm nguồn thay thế trong tập kín.

`HandwrittenLineReader` chạy với `ratio=1.8, gap=2.5, threshold=.3`. Adapter ghi lại đầu ra detector và tensor đi vào encoder; đối chiếu bit bằng `rotatedLineTensor` trước khi lưu PNG RGB cao 32. PNG làm tròn RGB về 8 bit, sai số lượng tử tối đa 0,5/255; không đổi cách lấy mẫu. Bộ cắt lưu checkpoint sau mỗi trang để tiếp tục khi gián đoạn.

Nhãn dùng trực tiếp `alignWorkLines` của eval. Chỉ nhận một ảnh dò được → 1–4 mảnh truth cùng trang/cùng vùng solution hoặc table, không gạch xóa; không gán cả nhãn cho từng mảnh ảnh của nhóm N:1. Các cổng cố định: CER bỏ dấu và ký hiệu ≤15%, CER nguyên văn ≤25%, dãy số phải trùng nguyên vẹn; nhãn 6–126 ký tự, crop rộng ≤2051. Đối thủ căn khác ở cùng trang phải cách ít nhất 0,12 CER bỏ dấu. Dòng bị cắt cụt hoặc vị trí crop không duy nhất bị bỏ. Không dùng kết luận đúng/sai hay độ tin OCR để chọn nhãn. Đây là nhãn tự căn có lọc, vẫn cần reviewer soi mẫu; không tuyên bố được gán tay hoàn toàn.

Đã soát mắt toàn bộ 140 crop qua cổng DP ở lần chuẩn bị này, loại thêm 8 crop thật có phần chữ/số đọc được của dòng lân cận lọt vào khung. `crop-exclusions.json` chỉ lưu ID, SHA ảnh và lý do, không sửa truth. Hash thay đổi thì dừng để soát lại. Đây là loại bỏ thủ công sau DP trên train-dev, không phải thay cổng OCR/conf của app.

## Nguồn và biến thể

- Dòng thật: mỗi crop đủ vocab có bản gốc và 3 biến thể. Các cặp có thể không còn crop sau cổng lọc; báo cả số cặp đầu vào và số dòng thật được nhận, không bù bằng val-dev.
- AI: nhãn từ `lines.json` lời giải gốc của 38 cặp; dùng cùng cổng cắt/căn với ảnh thật. Mỗi crop đủ vocab có bản gốc và một biến thể.
- Tổng hợp: 3.000 ảnh nền, chia đều 750 cho mỗi ngữ liệu truth train-dev / `testdata/work-text/dev` / SGK dev / mẫu miền tự soạn; thêm 180 ảnh mẫu mũi tên (60 đường đi, 60 hàng Dijkstra, 60 câu chọn đỉnh gần nhất), tổng 3.180 ảnh. Trong phần thêm có 150 dòng `→`, 15 dòng `⟶`, 15 dòng `⇒`; ba kiểu được vẽ bằng nét đúng ký hiệu gốc. Phần work-text lấy `work.json:claims[].raw` chuẩn, không lấy `lines.json` có nhiễu OCR cố ý. Câu dài được tách ở ranh giới từ thành tối đa 110 ký tự trước khi kiểm vocab. Không đọc các nhánh work-text khác. ID SGK lấy đúng danh sách 25 bài của `.ai/data/sgk/dev-grade.mjs`; chỉ lấy `solution_part` của các ID này từ tệp JSON dùng chung. Dòng tổng hợp lưu cả nguồn gốc, ID cặp/bài/fixture và chữ gốc ngoài repo.

Font viết tay: Patrick Hand, Mali, Sriracha từ [Google Fonts](https://github.com/google/fonts), SIL OFL 1.1. Revision và SHA-256 font/OFL trong `fonts.json`; bộ tải chỉ GET các tệp công khai đã ghim. Kiểm glyph cho toàn bộ chữ Việt có dấu trước khi vẽ; từng dòng cũng được kiểm glyph, mũi tên vẽ bằng nét. Nền kẻ ngang/ô li, bút xanh/đen. Khoảng 6% dòng tổng hợp có một cụm số bị gạch chéo trong lề riêng, không che chữ đích; cụm bị xóa không thuộc nhãn.

Tăng cường: xoay trong ±3° (giảm góc ở dòng dài để độ dời mép ≤2 px), co giãn ngang 0,92–1,08 và dọc 0,95–1,05, contrast 0,85–1,15, nhiễu Gaussian sigma 0,5–2/255. Xoay mở rộng khung để không cắt chữ, sau đó resize cao 32. Seed 8202, không phụ thuộc thời gian. Tỷ lệ nguồn và lượng biến thể đặt trước khi đo val; không phải kết quả tối ưu hóa trên validation.

## Ký hiệu và soát dữ liệu

Vocab `h` không có `→`. Chính sách `ascii` được Claude chốt trong `.ai/reviews/8.2-r1.md`: ảnh giữ `→`/`⟶`, nhãn `->`; ảnh giữ `⇒`, nhãn `=>` (vocab gốc có cả `=` và `>`). Mọi dòng lưu `originalText`; áp dụng cả crop thật/AI và tổng hợp. Không sửa vocab. `reject`/`pending` chỉ giữ để tái hiện trạng thái cũ, không thể qua verify để hoàn tất. Các ký hiệu ngoài vocab khác bị loại nguyên dòng, ghi lý do/ký hiệu vào audit; không xóa hay thay thầm. Cổng kiểm phủ đếm trên 3.180 ảnh thực sự được sinh: chữ số nhiều chữ số, `= + → ( ) ,`, `v1`, nhãn hoa/thường và hàng bảng Dijkstra; riêng `→` phải có ít nhất 150 dòng.

`train.jsonl` là danh sách duy nhất để huấn luyện ở lô sau, có đường dẫn tương đối, nhãn, provenance, parent/variant và SHA-256. Không tự quét mọi PNG trong thư mục data để train: `raw/` còn chứa crop bị loại do vocab. Không tạo danh sách train bằng corpus thô. Không tạo tập validation trộn trong dữ liệu train.

`prepare-data.py` luôn xuất `complete: false`; chỉ khi `verify-data.py` qua mọi kiểm tra mới ghi `complete: true` vào hai manifest. Verify kiểm mọi SHA ảnh, kích thước/RGB, vocab, chiều dài, ánh xạ nhãn so với `originalText`, độ phủ mũi tên, nguồn gốc cặp, liên kết parent, nhận đủ crop qua cổng sau ánh xạ và 30 ảnh mẫu. Mẫu seed 8232 được lấy ngẫu nhiên phân tầng: 10 thật / 10 AI / 10 tổng hợp, chỉ bản gốc để có 30 dòng khác nhau. Mở `index.html` hoặc ba ảnh `contact-*.png` cùng `labels.jsonl` để soát. Histogram chữ số/dấu thanh, nguồn, các lý do bỏ và tỷ lệ giữ truth fragment đều nằm trong manifest. Tỷ lệ bỏ cuối tính sau cả lọc căn và lọc vocab.

Dừng tại đây để review 8.2. Không chạy train, chọn checkpoint/ngưỡng conf, xuất h2 hay đo đầu–cuối 8.3.
