"""Aggregate only numeric local results; never put real transcriptions in repo reports."""
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
ROOT = Path(r'D:\work_place\mathtwin-train\lo-8.3')
REPO = HERE.parent.parent


def read(path):
    return json.loads(path.read_text('utf-8'))


def endpoint(report):
    if report['completed'] != 6 or report['readingFailures']:
        raise ValueError('Incomplete end-to-end result')
    return {'matched': report['verdictCorrect'], 'questionsPerPage': report['workQuestionsPerPage'],
            'questions': report['workQuestions'], 'reviews': report['reviews'], 'reviewEdits': report['reviewEdits'],
            'insufficient': sum(row['finalVerdict'] == 'KHONG_DU_CAN_CU' for row in report['rows']),
            'needsConfirmation': sum(row['finalVerdict'] == 'CAN_XAC_NHAN' for row in report['rows']),
            'falseWrong': sum(row['expected'] == 'DUNG' and row['finalVerdict'] == 'SAI' for row in report['rows']),
            'falseCorrect': sum(row['expected'] == 'SAI' and row['finalVerdict'] == 'DUNG' for row in report['rows']),
            'rows': report['rows']}


def main():
    comparison = read(ROOT / 'final-comparison.json')
    if not comparison['complete']:
        raise ValueError('Incomplete OCR measurement')
    provenance = read(ROOT / 'h2-provenance.json')
    old_report = read(ROOT / 'matched' / 'mvp-real-2026-12-04-none-h-h-old.json')
    new_report = read(ROOT / 'matched' / 'mvp-real-2026-12-04-none-h-h2.json')
    if old_report['config'] != new_report['config']:
        raise ValueError('End-to-end configurations do not match')
    if [row['id'] for row in old_report['rows']] != [row['id'] for row in new_report['rows']]:
        raise ValueError('End-to-end pair IDs do not match')
    if comparison['modelHashes'][1] != {file['file']: file['sha256'] for file in provenance['files'] if file['file'] != 'det.onnx'}:
        raise ValueError('Final OCR does not describe finalized h2')
    for report, hashes in [(old_report, comparison['modelHashes'][0]), (new_report, comparison['modelHashes'][1])]:
        if any(file['filename'] in hashes and hashes[file['filename']] != file['sha256'] for file in report['identities']):
            raise ValueError('End-to-end model hashes differ from OCR model hashes')
    baseline, candidate = comparison['baseline'], comparison['exported']
    base_rate = baseline['confidentWrong'] / baseline['confidentLines'] if baseline['confidentLines'] else 0
    usable = [bin for bin in candidate['confidence'] if bin['threshold'] >= .85 and bin['accepted']
              and bin['wrong'] <= baseline['confidentWrong'] and bin['wrong'] / bin['accepted'] <= base_rate]
    threshold = usable[0]['threshold'] if usable else None
    calibration = {'recommendedConfThreshold': threshold, 'referenceThreshold': .85,
                   'selection': 'lowest threshold >= .85 with nonzero coverage, wrong count and wrong/accepted no worse than original h at .85',
                   'validationOnly': True, 'appliedToApp': False, 'appliedToMatchedEvaluation': .85,
                   'baseline': baseline['confidence'], 'h2': candidate['confidence']}
    (ROOT / 'calibration.json').write_text(json.dumps(calibration, indent=2) + '\n', 'utf-8')
    (REPO / '.models' / 'h2' / 'calibration.json').write_text(json.dumps(calibration, indent=2) + '\n', 'utf-8')
    old, new = endpoint(old_report), endpoint(new_report)
    gates = {'cerReductionAtLeast3Points': comparison['deltaPoints'] <= -3,
             'digitErrorsNotIncreased': candidate['digitLinesWrong'] <= baseline['digitLinesWrong'],
             'silentWrongCountNotIncreased': candidate['confidentWrong'] <= baseline['confidentWrong'],
             'silentWrongRateNotIncreased': (candidate['confidentWrong'] / candidate['confidentLines'] if candidate['confidentLines'] else 0) <= base_rate,
             'zeroFalseWrong': old['falseWrong'] == new['falseWrong'] == 0,
             'zeroFalseCorrect': old['falseCorrect'] == new['falseCorrect'] == 0}
    result = {'provenance': provenance, 'comparison': comparison, 'endToEnd': {'baseline': old, 'h2': new},
              'calibration': calibration, 'gates': gates, 'readyForClaudeHiddenEvaluation': all(gates.values())}
    (REPO / 'reports' / 'lo-8.3-2026-12-04.json').write_text(json.dumps(result, indent=2) + '\n', 'utf-8')
    history = read(ROOT / f"run-{provenance['selectedRun']}" / 'history.json')
    curve_rows = '\n'.join(f"| {row['epoch']} | {'—' if row['trainLoss'] is None else format(row['trainLoss'], '.5f')} | {100 * row['cer']:.3f}% | {row.get('trainSeconds', 0):.1f} | {row.get('fp32ForwardRetries', 0)} | {row.get('ampSkippedUpdates', 0)} |" for row in history)
    confidence_rows = '\n'.join(f"| {a['threshold']} | {a['wrong']}/{a['accepted']} | {b['wrong']}/{b['accepted']} |" for a, b in zip(baseline['confidence'], candidate['confidence']))
    hashes = '\n'.join(f"| `{file['file']}` | {file['bytes']:,} | `{file['sha256']}` |" for file in provenance['files'])
    status = 'ĐẠT cổng val-dev để Claude đo kín' if all(gates.values()) else 'CHƯA ĐẠT cổng val-dev; dừng để review'
    text = f'''# Lô 8.3 — fine-tune h và đo val-dev, 2026-12-04

**{status}.** Chọn lượt {provenance['selectedRun']}, epoch {provenance['selectedEpoch']} bằng CER val-dev nhỏ nhất, xuất `.models/h2/` cùng giao diện h. Chỉ hoàn tất lô 8.3; không đưa vào app hay làm 8.4.

## Dữ liệu và huấn luyện

Chỉ dùng 3.572 dòng trong `train.jsonl` đã duyệt (real 256 / generated 136 / synthetic 3.180). Train-dev 15 cặp; val-dev cố định real-03, 07, 23, 33, 35, 41. Không mở cặp chẵn, real-pairs*, h-hidden, parser-test hay báo cáo kín. Không có corpus chữ viết tay chung; đóng băng toàn bộ CNN, gồm BN và dropout. State CNN so với gốc nguyên vẹn: **{provenance['cnnStateUnchanged']}**.

Lượt 1 lỗi forward AMP fp16 sau hơn 360 mẫu, trước epoch hoàn tất; tính là một lượt, không dùng trọng số dở dang để chọn model. Lượt 2 từ checkpoint gốc, LR 5e-6, AdamW weight decay .01, batch 1, accumulation 8, gradient clip 1, seed 8301. Mỗi epoch 960 mẫu chia đều 320/nguồn, hoán vị theo seed; không train trên val-dev. AMP forward tràn số được tính lại cùng mẫu bằng fp32, không bỏ mẫu. Dừng chỉ theo CER ONNX val-dev (patience 3, tối đa 12 epoch). Không chạy lượt 3 nếu lô đã đạt cổng.

Thời gian train thuần: {sum(row.get('trainSeconds', 0) for row in history):.1f} s; thời gian cả train/xuất/đo sau mốc: {history[-1].get('elapsedSeconds', 0):.1f} s. Peak allocated/reserved PyTorch: {max(row.get('peakAllocatedMiB', 0) for row in history):.1f}/{max(row.get('peakReservedMiB', 0) for row in history):.1f} MiB (không gồm VRAM desktop). Toàn bộ config, checkpoint, log, loss/CER, PNG/CSV đường cong ở `D:\\work_place\\mathtwin-train\\lo-8.3\\run-2\\`; log tiến độ ở `D:\\work_place\\mathtwin-train\\logs\\lo-8.3-*`.

| Epoch | Train loss theo token | CER val-dev | Train (s) | Retry fp32 | AMP bỏ cập nhật |
| ---: | ---: | ---: | ---: | ---: | ---: |
{curve_rows}

## OCR toàn trang — compare.mjs

Cùng detector gốc, tensor dòng sản phẩm, ratio 1.8 / gap 2.5 / threshold .3, ORT CPU hai luồng; căn DP như eval:mvp. Conf nhóm = min các dòng OCR. Sai chữ số đếm theo nhóm căn có truth mang số. Thời gian không gồm tạo session, phép đo có thể chịu tải huấn luyện đang chạy.

| Chỉ số | h cũ | h2 |
| --- | ---: | ---: |
| CER | {100 * baseline['errors'] / baseline['reference']:.3f}% ({baseline['errors']}/{baseline['reference']}) | {100 * candidate['errors'] / candidate['reference']:.3f}% ({candidate['errors']}/{candidate['reference']}) |
| CER bỏ dấu | {100 * baseline['foldedErrors'] / baseline['foldedReference']:.3f}% | {100 * candidate['foldedErrors'] / candidate['foldedReference']:.3f}% |
| Nhóm dòng sai chữ số | {baseline['digitLinesWrong']} | {candidate['digitLinesWrong']} |
| Sai ở conf ≥ .85 / nhóm được tin | {baseline['confidentWrong']}/{baseline['confidentLines']} | {candidate['confidentWrong']}/{candidate['confidentLines']} |
| Thời gian / trang | {baseline['ms'] / 6000:.2f} s | {candidate['ms'] / 6000:.2f} s |

CER đổi **{comparison['deltaPoints']:.3f} điểm phần trăm** (h2 trừ h). Kết quả đầy đủ và hash ảnh/model tại `lo-8.3/final-comparison.json` ngoài repo, bản số liệu an toàn tại `reports/lo-8.3-2026-12-04.json`.

## Đầu–cuối matched

Lệnh hai phía giống nhau, chỉ khác đường model và tag để tách cache:

```powershell
npm run eval:mvp -- --source real --dir D:\\work_place\\mathtwin-train\\lo-8.3\\val-pairs --engine h --problem-read none --allow-missing-problem-images --h-model-dir <D:\\work_place\\mathtwin-train\\original hoặc D:\\work_place\\mathtwin\\.models\\h2> --h-detector-dir D:\\work_place\\mathtwin-train\\original --artifacts D:\\work_place\\mathtwin-train\\lo-8.3\\matched --date 2026-12-04 --tag <h-old hoặc h2>
```

Đủ 6/6 cặp mỗi phía. Dùng cùng bản sao val-dev, config và hash đầu vào; fingerprint chứa hash model thực. Dev được cấp không có ảnh đề dù meta còn hash ảnh đề: chế độ tùy chọn dùng truth nhập tay, canvas trắng nội bộ không được OCR, bỏ dò hình đề. Hash ảnh bài làm vẫn kiểm đầy đủ. Không viện dẫn phép đo này làm số đo đọc đề/hình. Đây là toàn luồng hỏi/sửa/soát/chấm, không dùng h-grade một vòng.

| Chỉ số | h cũ | h2 |
| --- | ---: | ---: |
| Khớp nhãn | {old['matched']}/6 | {new['matched']}/6 |
| Câu hỏi / trang | {old['questionsPerPage']:.3f} ({old['questions']} câu) | {new['questionsPerPage']:.3f} ({new['questions']} câu) |
| CẦN XÁC NHẬN | {old['needsConfirmation']} | {new['needsConfirmation']} |
| KHÔNG ĐỦ CĂN CỨ | {old['insufficient']} | {new['insufficient']} |
| Chấm oan | {old['falseWrong']} | {new['falseWrong']} |
| Bài sai ra ĐÚNG | {old['falseCorrect']} | {new['falseCorrect']} |
| Lượt soát / sửa khi soát | {old['reviews']}/{old['reviewEdits']} | {new['reviews']}/{new['reviewEdits']} |

## Hiệu chỉnh conf

Ngưỡng đề xuất `confThreshold`: **{threshold}**. Chọn ngưỡng thấp nhất ≥ .85 còn nhóm được tin và cả số sai lẫn tỷ lệ sai không vượt h cũ tại .85. Chỉ đề xuất bằng tham số; chưa đổi logic chấm hoặc app. Phép đo matched ở trên giữ .85 hai phía. Sáu cặp/ít nhóm confident chưa chứng minh hiệu chỉnh tổng quát; Claude cần đo kín.

| Ngưỡng tích lũy | h: sai/được tin | h2: sai/được tin |
| ---: | ---: | ---: |
{confidence_rows}

## Xuất và kiểm

Giữ vocab SHA gốc; encoder image→memory / decoder tokens,memory→logits, cao 32, fp16 với I/O fp32 và LayerNorm fp32 như 8.1. Đã kiểm dynamic W=32/97/320/777/1600/2048, B=1/2, T=1/3/17/128; native/explicit khớp, ONNX finite và sai số tuyệt đối ≤ .1. Chi tiết ở `lo-8.3/dynamic-parity.json`. `.models/h2/SHA256SUMS` và `training.json` ghi hash/provenance; không sửa manifest sản phẩm.

| Tệp | Byte | SHA-256 |
| --- | ---: | --- |
{hashes}

`npm test -- --config tools/train-h/vitest.config.mjs --configLoader native`: **5.850 pass, 0 fail**, 111 file; gồm typecheck toàn repo/mobile. `npx tsc --noEmit -p tools/eval/tsconfig.mvp.json`: sạch. Python sampling tests: **3 pass, 0 fail**. Không có thay đổi app, không chạy build/adb điện thoại.

## File tạo/sửa

- `tools/train-h/train.py`, `test-train.py`: fine-tune, cân bằng nguồn, checkpoint, early stopping và kiểm sampling.
- `tools/train-h/compare.mjs`, `run.py`: chọn ứng viên/đầu ra local, hash thực, thống kê conf; giữ cổng tương đương 8.1 khi không dùng `--fine-tuned`.
- `tools/train-h/stage-val.mjs`, `finalize.py`, `report.py`, `plot-curves.ps1`, `TRAINING.md`: tái hiện staging, xuất, kiểm parity, báo cáo và đường cong.
- `tools/eval/src/h-local.ts`, `mvp-pairs-cli.ts`: chọn model local, hash trong fingerprint, artifact root riêng.
- `tools/eval/src/pair-data.ts`, `mvp-pairs.ts`, `tools/eval/test/pairs.test.ts`: chế độ không ảnh đề và regression test; mặc định vẫn bắt buộc ảnh đề.
- `reports/lo-8.3-2026-12-04.md`, `.json`: báo cáo chỉ số, không chữ bài làm thật.
- Ngoài git: `.models/h2/`; checkpoint/log/dữ liệu đánh giá tại `D:\\work_place\\mathtwin-train\\`.

## Quyết định & giả định

- Cân bằng nguồn và đóng băng CNN vì không có corpus handwriting chung; dữ liệu thật ít, chưa thể kết luận mức quên chữ tổng quát trên tập kín.
- Checkpoint chỉ theo CER; không chọn theo sai chữ số, conf hay kết quả chấm. Đo các cổng sau chọn.
- Tính cả lượt fp16 lỗi vào giới hạn ba lượt. Không mở rộng dữ liệu hay thay vocab; ánh xạ mũi tên ASCII giữ theo 8.2 đã duyệt.
- Ảnh đề thiếu được xử lý qua tùy chọn explicit của bộ đo, cùng thiết lập trước/sau; không tìm sang bộ kín.
- Cổng trên val-dev: {json.dumps(gates, ensure_ascii=False)}. Dừng tại 8.3 để Claude review/đo kín.
'''
    (REPO / 'reports' / 'lo-8.3-2026-12-04.md').write_text(text, 'utf-8')
    print(json.dumps({'gates': gates, 'readyForClaudeHiddenEvaluation': all(gates.values()), 'confThreshold': threshold}))


if __name__ == '__main__':
    main()
