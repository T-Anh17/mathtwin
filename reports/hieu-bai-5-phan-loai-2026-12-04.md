# Lô 8.5 — phân loại và sửa hiểu bài 5

Ngày 2026-12-04. Chỉ dùng 21 cặp lẻ trong `D:/work_place/mathtwin-real-dev` và các công cụ/bài dev được cho phép. Không đọc bộ kín, cặp chẵn, dữ liệu huấn luyện bị cấm; không thay model, checkpoint, ngưỡng 0,85 hay quy tắc tin cậy OCR. Không upload, không commit.

## Phép đo và mốc trước sửa

Đầu–cuối dùng `h2` trong `.models/h2`, detector trong `D:/work_place/mathtwin-train/original`, nhập đề chuẩn (`--problem-read none`). Dev không chứa ảnh đề nên dùng tùy chọn hiện có `--allow-missing-problem-images`; không lấy ảnh từ bộ khác. Có 21 cặp, 26 trang bài làm. Lệnh trước/sau chỉ khác thư mục lưu artifact:

```powershell
npm run eval:mvp -- --source real --dir D:\work_place\mathtwin-real-dev --engine h --h-model-dir .models/h2 --h-detector-dir D:\work_place\mathtwin-train\original --problem-read none --allow-missing-problem-images --artifacts .ai/lo85/before --tag lo85
npm run eval:mvp -- --source real --dir D:\work_place\mathtwin-real-dev --engine h --h-model-dir .models/h2 --h-detector-dir D:\work_place\mathtwin-train\original --problem-read none --allow-missing-problem-images --artifacts .ai/lo85/final --tag lo85
```

Chạy cả đọc ảnh, khoanh vùng mô phỏng, trả lời/sửa chữ, soát bài và chấm cuối; không dùng chấm một vòng làm bằng chứng độ phủ. Artifact chứa chữ bài làm chỉ nằm trong `.ai/lo85/`, ngoài git. Các đường dẫn `.debug` ở đó là artifact mới của đúng dev, không phải `reports/.debug` hay dữ liệu kín.

Mốc trước sửa: khớp nhãn **15/21**, ĐÚNG 11, SAI 4, CẦN XÁC NHẬN 6, KĐCC 0; **359 câu hỏi/26 trang = 13,8077 câu/trang**; 26 thao tác vùng riêng; 0 chấm oan, 0 sai ra ĐÚNG. CER lời giải 917/5908 = 15,52%; 44 nhóm dòng mang số đọc sai theo bộ đo. Không so mốc này trực tiếp với số tổng hợp bộ kín người dùng cung cấp.

## Kết quả đầu–cuối matched cuối cùng

| Chỉ số | Trước | Vòng 1 | Chốt vòng 2 |
| --- | ---: | ---: | ---: |
| Hoàn tất / lỗi đọc | 21/21 / 0 | 21/21 / 0 | 21/21 / 0 |
| Khớp nhãn | 15/21 | 16/21 | **16/21** |
| ĐÚNG / SAI | 11 / 4 | 12 / 4 | 12 / 4 |
| CẦN XÁC NHẬN / KĐCC | 6 / 0 | 5 / 0 | 5 / 0 |
| Câu hỏi dòng | 359 | 359 | **359** |
| Câu hỏi / trang | 13,8077 | 13,8077 | **13,8077** |
| Thao tác vùng riêng | 26 | 26 | 26 |
| Bài đúng ra SAI | 0 | 0 | **0** |
| Bài sai ra ĐÚNG | 0 | 0 | **0** |

Chỉ real-17 đổi từ CẦN XÁC NHẬN sang ĐÚNG; 20 cặp còn lại giữ nguyên nhãn và số câu hỏi. Năm bài còn hỏi là real-05, 13, 25, 31, 39. **Độ phủ tăng, nhưng câu hỏi đầu–cuối chưa giảm**. SGK giảm 6 câu hỏi không đồng nghĩa giảm câu hỏi h2 đầu–cuối. Đạt phần cổng dev “khớp tăng, câu hỏi không tăng, 0/0 lỗi an toàn”; chưa đạt mong muốn giảm tải hỏi, và chưa có kết quả kín để tuyên bố đạt toàn bộ cổng.

Đối chiếu từng cặp: inputHash giống nhau 21/21, toàn bộ `workPages[].raw` giống nhau 21/21, danh tính/SHA model và cấu hình reader giống nhau. CER và 44 nhóm dòng sai số giữ nguyên. Thời gian đọc bài là 8,36 → 9,97 giây/trang ở hai lượt chạy thật trên máy có tải khác nhau; không đổi reader và không kết luận cải thiện tốc độ. Tóm tắt máy đọc được trong `.ai/lo85/matched.json`; artifact trước/sau ở `.ai/lo85/before` và `.ai/lo85/final`. Các lượt đọc bị ngắt trong quá trình triển khai không dùng làm kết quả nghiệm thu.

## Phân loại toàn bộ bài còn hỏi ở mốc trước sửa

Các dòng được mô tả theo loại, không chép chữ bài làm hay tên học sinh vào báo cáo.

| Cặp | Nhóm | Nguyên nhân và cách xử lý |
| --- | --- | --- |
| real-05 | (a) bố cục/OCR làm đứt câu, kéo theo (b) thiếu liên kết | Đường quay về và độ dài nằm hai trang, xen dòng đã bỏ qua cùng dòng in sẵn còn hoạt động. Giữ hỏi; không nối qua văn xuôi không liên quan để đoán đường cho phép tính. |
| real-13 | (a) bố cục/OCR làm đứt câu, kéo theo (b) thiếu liên kết | Đường và phép tính độ dài bị ngắt bởi dòng in sẵn, dòng số và khẩu hiệu. Giữ hỏi tại phép tính; không ghép theo đáp án đúng. |
| real-17 | (b) thiếu khe nối tiêu đề–giá trị | Tiêu đề tổng cuối bị ngắt bởi một dòng người dùng đã bỏ qua không mang toán học. Nối qua đúng loại dòng này, vẫn kiểm các số hạng và tổng bằng core. |
| real-25 | (a) đọc/gạch xóa/thiếu dòng chưa chắc | Có câu hỏi gạch xóa, vùng nghi thiếu chữ và nhiễu OCR. Giữ các câu hỏi đọc/thiếu dòng/gạch xóa. |
| real-31 | (a) nhiễu ký hiệu/số, đồng thời (b) cách ghi đường quay về | Dòng nhiễu đã bỏ qua chia cắt tổng; đường quay về ghi độ dài trong ngoặc. Thêm khe đường quay về cho câu đầy đủ; vẫn giữ chốt khi sau câu có đoạn toán học bị bỏ qua. Mô phỏng bỏ qua mọi câu hỏi còn phát hiện một lỗi an toàn có sẵn, được xử lý ở lớp chấm. |
| real-39 | Thiếu dữ kiện nguồn cho phép tính, thuộc đầu vào (a) | Hằng số thời gian dừng không có trong chữ đề được cung cấp hoặc claim trước. Phép tính và dấu xấp xỉ đã có grammar; không tự cấp nguồn cho hằng số từ chính phép tính cần chấm. Giữ hỏi. |

Không bài nào trong 21 cặp bắt buộc thêm claim core mới. Nhóm (c) còn thấy ở SGK dev: tập đỉnh kề đầy đủ, tập cạnh nhận một đỉnh làm đầu mút, khẳng định về hai cạnh có tên song song. Giữ `unchecked`; không dùng `reachable` thay cho kề trực tiếp, hoặc chọn cạnh song song theo trọng số học sinh viết. Dijkstra văn xuôi, tổng bậc ghép nhiều mệnh đề và câu đúng/sai có lý do còn thuộc (b), chưa mở rộng trong hai vòng này.

## Thay đổi đã chốt sau hai vòng

- `packages/work/src/parse/continuation.ts:8`, nối tại `primary.ts:240`: chỉ vượt dòng **đã được người dùng bỏ qua** khi chữ đã chọn và mọi alternative đều không có số, toán tử, từ chỉ thao tác/đại lượng, nhãn đỉnh/cạnh hay dấu hiệu thiếu dòng. Dòng hoạt động không liên quan vẫn là ranh giới; không giảm số câu hỏi bằng xác nhận thầm.
- `packages/work/src/parse/structural-slots.ts:9`, nối tại `understanding.ts:151`: đọc tập đỉnh/cạnh viết bằng ký hiệu, tiêu đề tập hợp và mệnh đề bậc có tiền tố ý. Chỉ bỏ tiền tố trước chủ đề/ký hiệu rõ; không bỏ nhãn thật hay câu đúng/sai. Dùng claim/core đã có.
- `packages/work/src/parse/traversal-slots.ts:9`: tách chủ đề quay về, đỉnh mốc, đường cụ thể và độ dài trong ngoặc. Sinh `length` cùng `shortest_length`, kiểm cả độ dài đường lẫn khẳng định ngắn nhất; không coi đường con là cả hành trình đưa thư. Đường đóng, đỉnh mốc không thuộc hai đầu, nhãn lạ hoặc nội dung thừa vẫn hỏi.
- `packages/work/src/grade.ts:154`: đáp số số học nghi sai sau khi bỏ qua phép tính trong vùng bài làm cần xác nhận lại phép tính. Lỗi có sẵn đã được tái hiện trên bản HEAD ban đầu: bỏ qua các câu hỏi có thể khiến một chữ số OCR rời bị coi là đáp số duy nhất và ra SAI. Chốt mới giữ CẦN XÁC NHẬN đến khi người dùng khôi phục dữ kiện; không chuyển thành ĐÚNG.

Giữ nguyên chốt đối với dòng đẳng thức bị bỏ qua ngay sau câu: không mở rộng danh sách đường ứng viên bằng cách vượt qua chốt này. Không nối xuyên các dòng in sẵn đang hoạt động ở real-05/13. Không lấy đúng/sai của core để chọn cách hiểu, sửa số hay chọn nhãn.

`packages/work/test/parse-understanding5.test.ts` có 39 test: biến thể từ vựng/nhãn/số tự soạn, tổng sai/chép sai đúng dòng, đường con không tối ưu, thiếu/nhãn lạ, conf thấp, alternative mang toán học, ranh giới văn xuôi, parse tăng dần và mô phỏng bỏ qua dòng. Không đưa chữ bài làm thật vào test.

## Kiểm tra bổ sung và quyết định

Ba công cụ dev được chạy **từ repo chính**, chỉ đọc script. Loader cục bộ `.ai/lo85/work-loader.mjs` chuyển đúng import `packages/work/dist/index.js` sang bản build của worktree; không sửa script hoặc code repo chính. `text-grade.mjs` và `h-grade.mjs` luôn truyền `--dir D:/work_place/mathtwin-real-dev`; không dùng đường dẫn mặc định của text-grade.

| Bộ đo một vòng, chỉ bổ sung | Trước | Sau |
| --- | ---: | ---: |
| Chữ chép dev | 20/21 khớp, 1 câu hỏi | 20/21 khớp, 1 câu hỏi |
| Chữ h cũ lưu sẵn, 13 cặp có h-lines | 11/13 khớp, 2 câu hỏi | 11/13 khớp, 2 câu hỏi |
| SGK dev 25 bài đúng | 9/25 ĐÚNG, 42 câu hỏi | 9/25 ĐÚNG, 36 câu hỏi |

Mọi bộ trên đều 0 chấm oan và 0 sai ra ĐÚNG. Bộ `h-grade` là chữ h cũ, không đại diện h2, và không dùng làm số liệu độ phủ đầu–cuối.

Mô phỏng bỏ qua mọi câu hỏi trên 17 bài đúng dev, mỗi bài ở ba dạng (chữ chép, h2 ban đầu, h2 sau các câu trả lời), đã chạy 66 lượt chấm: **0 chấm oan**. Hai trường hợp dừng ở yêu cầu khôi phục dữ kiện (cùng một bài ở hai dạng chữ), không ép ra kết luận. Đo 63 lần parse + grade trên ba dạng chữ: trung bình 41,88 ms, lớn nhất 147,99 ms trên máy đang có tải; không dùng số này để tuyên bố tăng tốc.

Quyết định & giả định: giữ nguyên h2/detector, giao diện model, vocabulary, ngưỡng tin cậy, split train-dev/val-dev đã có và app. Không thêm claim/core, mã lỗi hay thư viện. Chỉ làm Lô 8.5; biến thể kín và phép đo kín thuộc Claude, chưa thể tự xác nhận cổng kín. `docs/spec.md` có thay đổi sẵn từ đầu phiên và được giữ nguyên.

## Kiểm tra cuối và tệp giao

- `npm test -- --maxWorkers=1`: **112 file test pass; 5889 test pass, 0 fail**, không bỏ test. Lệnh bao gồm typecheck toàn repo và mobile. Log: `.ai/lo85/npm-test-verified.log`.
- `npx tsc --noEmit -p packages/work/tsconfig.json`: exit 0.
- Test mới riêng: **39 pass, 0 fail**. Test mô phỏng bỏ qua dòng trên allowlist fixture đúng của repo (`skip-safety4.test.ts`): pass. Mô phỏng riêng trên 17 bài đúng dev: 0 chấm oan như trên.
- `git diff --check`: sạch; không có thay đổi staged, không commit. Không sửa app nên không chạy mobile build/adb.

Chuẩn bị môi trường Windows: các fixture tổng hợp và báo cáo OCR tổng hợp được test kiểm hash đã được checkout CRLF do `core.autocrlf=true`. Chuẩn hóa chúng về LF trước khi kiểm tra; xác minh `git diff --numstat` cho toàn bộ các đường dẫn đó rỗng và làm mới index. Không thay nội dung fixture, không sửa test/hash kỳ vọng. Lượt test cuối dùng một worker sau khi OCR kết thúc để tránh test đọc hình có giới hạn 20 giây bị tranh chấp I/O; không tăng timeout. Lượt toàn bộ trước đó bị lỗi xuống dòng và timeout không được tính là lượt xanh.

Tệp sửa: `packages/work/src/grade.ts`, `packages/work/src/parse/primary.ts`, `packages/work/src/parse/traversal-slots.ts`, `packages/work/src/parse/understanding.ts`.

Tệp tạo: `packages/work/src/parse/continuation.ts`, `packages/work/src/parse/structural-slots.ts`, `packages/work/test/parse-understanding5.test.ts`, báo cáo này. Công cụ phụ trợ/log/chữ thật nằm trong `.ai/lo85/`, ngoài git. Dừng sau hai vòng, chờ Claude review và đo kín.
