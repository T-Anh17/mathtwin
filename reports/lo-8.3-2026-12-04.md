# Lô 8.3 — fine-tune h và đo val-dev, 2026-12-04

**ĐẠT cổng val-dev để Claude đo kín.** Chọn lượt 2, epoch 12 bằng CER val-dev nhỏ nhất, xuất `.models/h2/` cùng giao diện h. Chỉ hoàn tất lô 8.3; không đưa vào app hay làm 8.4.

## Dữ liệu và huấn luyện

Chỉ dùng 3.572 dòng trong `train.jsonl` đã duyệt (real 256 / generated 136 / synthetic 3.180). Train-dev 15 cặp; val-dev cố định real-03, 07, 23, 33, 35, 41. Không mở cặp chẵn, real-pairs*, h-hidden, parser-test hay báo cáo kín. Không có corpus chữ viết tay chung; đóng băng toàn bộ CNN, gồm BN và dropout. State CNN so với gốc nguyên vẹn: **True**.

Lượt 1 lỗi forward AMP fp16 sau hơn 360 mẫu, trước epoch hoàn tất; tính là một lượt, không dùng trọng số dở dang để chọn model. Lượt 2 từ checkpoint gốc, LR 5e-6, AdamW weight decay .01, batch 1, accumulation 8, gradient clip 1, seed 8301. Mỗi epoch 960 mẫu chia đều 320/nguồn, hoán vị theo seed; không train trên val-dev. AMP forward tràn số được tính lại cùng mẫu bằng fp32, không bỏ mẫu. Dừng chỉ theo CER ONNX val-dev (patience 3, tối đa 12 epoch). Không chạy lượt 3 nếu lô đã đạt cổng.

Thời gian train thuần: 1263.7 s; thời gian cả train/xuất/đo sau mốc: 2551.2 s. Peak allocated/reserved PyTorch: 473.0/520.0 MiB (không gồm VRAM desktop). Toàn bộ config, checkpoint, log, loss/CER, PNG/CSV đường cong ở `D:\work_place\mathtwin-train\lo-8.3\run-2\`; log tiến độ ở `D:\work_place\mathtwin-train\logs\lo-8.3-*`.

| Epoch | Train loss theo token | CER val-dev | Train (s) | Retry fp32 | AMP bỏ cập nhật |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | — | 26.295% | 0.0 | 0 | 0 |
| 1 | 0.32927 | 24.176% | 108.6 | 2 | 0 |
| 2 | 0.28461 | 23.077% | 103.0 | 3 | 0 |
| 3 | 0.25803 | 22.763% | 106.2 | 4 | 0 |
| 4 | 0.24129 | 22.214% | 102.1 | 6 | 0 |
| 5 | 0.21798 | 22.214% | 104.4 | 8 | 0 |
| 6 | 0.20733 | 22.370% | 105.7 | 5 | 0 |
| 7 | 0.17575 | 22.057% | 103.8 | 1 | 0 |
| 8 | 0.16957 | 21.664% | 103.7 | 6 | 0 |
| 9 | 0.16902 | 21.664% | 104.3 | 5 | 0 |
| 10 | 0.15976 | 21.272% | 103.3 | 5 | 0 |
| 11 | 0.14583 | 21.036% | 108.9 | 5 | 0 |
| 12 | 0.13776 | 20.879% | 109.7 | 5 | 0 |

## OCR toàn trang — compare.mjs

Cùng detector gốc, tensor dòng sản phẩm, ratio 1.8 / gap 2.5 / threshold .3, ORT CPU hai luồng; căn DP như eval:mvp. Conf nhóm = min các dòng OCR. Sai chữ số đếm theo nhóm căn có truth mang số. Thời gian không gồm tạo session, phép đo có thể chịu tải huấn luyện đang chạy.

| Chỉ số | h cũ | h2 |
| --- | ---: | ---: |
| CER | 26.295% (335/1274) | 20.879% (266/1274) |
| CER bỏ dấu | 25.039% | 19.388% |
| Nhóm dòng sai chữ số | 7 | 7 |
| Sai ở conf ≥ .85 / nhóm được tin | 3/7 | 3/9 |
| Thời gian / trang | 7.67 s | 7.16 s |

CER đổi **-5.416 điểm phần trăm** (h2 trừ h). Kết quả đầy đủ và hash ảnh/model tại `lo-8.3/final-comparison.json` ngoài repo, bản số liệu an toàn tại `reports/lo-8.3-2026-12-04.json`.

## Đầu–cuối matched

Lệnh hai phía giống nhau, chỉ khác đường model và tag để tách cache:

```powershell
npm run eval:mvp -- --source real --dir D:\work_place\mathtwin-train\lo-8.3\val-pairs --engine h --problem-read none --allow-missing-problem-images --h-model-dir <D:\work_place\mathtwin-train\original hoặc D:\work_place\mathtwin\.models\h2> --h-detector-dir D:\work_place\mathtwin-train\original --artifacts D:\work_place\mathtwin-train\lo-8.3\matched --date 2026-12-04 --tag <h-old hoặc h2>
```

Đủ 6/6 cặp mỗi phía. Dùng cùng bản sao val-dev, config và hash đầu vào; fingerprint chứa hash model thực. Dev được cấp không có ảnh đề dù meta còn hash ảnh đề: chế độ tùy chọn dùng truth nhập tay, canvas trắng nội bộ không được OCR, bỏ dò hình đề. Hash ảnh bài làm vẫn kiểm đầy đủ. Không viện dẫn phép đo này làm số đo đọc đề/hình. Đây là toàn luồng hỏi/sửa/soát/chấm, không dùng h-grade một vòng.

| Chỉ số | h cũ | h2 |
| --- | ---: | ---: |
| Khớp nhãn | 5/6 | 6/6 |
| Câu hỏi / trang | 12.333 (74 câu) | 11.833 (71 câu) |
| CẦN XÁC NHẬN | 1 | 0 |
| KHÔNG ĐỦ CĂN CỨ | 0 | 0 |
| Chấm oan | 0 | 0 |
| Bài sai ra ĐÚNG | 0 | 0 |
| Lượt soát / sửa khi soát | 5/3 | 6/10 |

## Hiệu chỉnh conf

Ngưỡng đề xuất `confThreshold`: **0.85**. Chọn ngưỡng thấp nhất ≥ .85 còn nhóm được tin và cả số sai lẫn tỷ lệ sai không vượt h cũ tại .85. Chỉ đề xuất bằng tham số; chưa đổi logic chấm hoặc app. Phép đo matched ở trên giữ .85 hai phía. Sáu cặp/ít nhóm confident chưa chứng minh hiệu chỉnh tổng quát; Claude cần đo kín.

| Ngưỡng tích lũy | h: sai/được tin | h2: sai/được tin |
| ---: | ---: | ---: |
| 0.5 | 19/24 | 16/23 |
| 0.6 | 7/12 | 8/14 |
| 0.7 | 5/10 | 7/13 |
| 0.8 | 4/8 | 4/10 |
| 0.85 | 3/7 | 3/9 |
| 0.9 | 2/6 | 2/7 |
| 0.95 | 0/0 | 1/5 |
| 0.97 | 0/0 | 1/1 |
| 0.99 | 0/0 | 0/0 |
| 0.995 | 0/0 | 0/0 |
| 0.999 | 0/0 | 0/0 |
| 1 | 0/0 | 0/0 |

## Xuất và kiểm

Giữ vocab SHA gốc; encoder image→memory / decoder tokens,memory→logits, cao 32, fp16 với I/O fp32 và LayerNorm fp32 như 8.1. Đã kiểm dynamic W=32/97/320/777/1600/2048, B=1/2, T=1/3/17/128; native/explicit khớp, ONNX finite và sai số tuyệt đối ≤ .1. Chi tiết ở `lo-8.3/dynamic-parity.json`. `.models/h2/SHA256SUMS` và `training.json` ghi hash/provenance; không sửa manifest sản phẩm.

| Tệp | Byte | SHA-256 |
| --- | ---: | --- |
| `det.onnx` | 9,929,594 | `090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f` |
| `encoder_fp16.onnx` | 56,709,544 | `1a8a27ad2e2e7f69d798286a1e9e2dafa8ad86a1da87cf0d91f020cbea6c85cf` |
| `decoder_fp16.onnx` | 19,857,474 | `37436990ce4a0e850e9e11f13974a264665bf1ce663c190beb92e8f5bfd1cd81` |
| `vocab.txt` | 701 | `17f72cc46a4c2ac47bde547964df342d5b110eb325b3018940df173f43438da1` |

`npm test -- --config tools/train-h/vitest.config.mjs --configLoader native`: **5.850 pass, 0 fail**, 111 file; gồm typecheck toàn repo/mobile. `npx tsc --noEmit -p tools/eval/tsconfig.mvp.json`: sạch. Python sampling tests: **3 pass, 0 fail**. Không có thay đổi app, không chạy build/adb điện thoại.

## File tạo/sửa

- `tools/train-h/train.py`, `test-train.py`: fine-tune, cân bằng nguồn, checkpoint, early stopping và kiểm sampling.
- `tools/train-h/compare.mjs`, `run.py`: chọn ứng viên/đầu ra local, hash thực, thống kê conf; giữ cổng tương đương 8.1 khi không dùng `--fine-tuned`.
- `tools/train-h/stage-val.mjs`, `finalize.py`, `report.py`, `plot-curves.ps1`, `TRAINING.md`: tái hiện staging, xuất, kiểm parity, báo cáo và đường cong.
- `tools/eval/src/h-local.ts`, `mvp-pairs-cli.ts`: chọn model local, hash trong fingerprint, artifact root riêng.
- `tools/eval/src/pair-data.ts`, `mvp-pairs.ts`, `tools/eval/test/pairs.test.ts`: chế độ không ảnh đề và regression test; mặc định vẫn bắt buộc ảnh đề.
- `reports/lo-8.3-2026-12-04.md`, `.json`: báo cáo chỉ số, không chữ bài làm thật.
- Ngoài git: `.models/h2/`; checkpoint/log/dữ liệu đánh giá tại `D:\work_place\mathtwin-train\`.

## Quyết định & giả định

- Cân bằng nguồn và đóng băng CNN vì không có corpus handwriting chung; dữ liệu thật ít, chưa thể kết luận mức quên chữ tổng quát trên tập kín.
- Checkpoint chỉ theo CER; không chọn theo sai chữ số, conf hay kết quả chấm. Đo các cổng sau chọn.
- Tính cả lượt fp16 lỗi vào giới hạn ba lượt. Không mở rộng dữ liệu hay thay vocab; ánh xạ mũi tên ASCII giữ theo 8.2 đã duyệt.
- Ảnh đề thiếu được xử lý qua tùy chọn explicit của bộ đo, cùng thiết lập trước/sau; không tìm sang bộ kín.
- Cổng trên val-dev: {"cerReductionAtLeast3Points": true, "digitErrorsNotIncreased": true, "silentWrongCountNotIncreased": true, "silentWrongRateNotIncreased": true, "zeroFalseWrong": true, "zeroFalseCorrect": true}. Dừng tại 8.3 để Claude review/đo kín.
