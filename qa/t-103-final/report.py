import datetime
import hashlib
import json
from pathlib import Path
import struct

ROOT = Path.cwd()
P = ROOT / 'qa/t-103-final'
def load(name):
    return json.loads((P / name).read_text())
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
def save(name, value):
    (P / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')

before = load('source-before.json')['files']
after = load('source-after.json')['files']
assert before == after
exact = load('integration-comparison-82475.json')
assert exact['matchingCount'] == exact['localCount'] == exact['remoteBlobCount'] == 858
assert not exact['mismatches'] and not exact['localOnly'] and not exact['remoteOnly']
simulation = load('simulation.log')
assert (P / 'simulation.log').read_bytes() == (P / 'simulation-repeat.log').read_bytes()
summary = {}
for key, expected in [('before', (115, 31, 48, 0, 4)), ('afterFifo', (84, 18, 8, 4, 0)), ('after', (84, 8, 8, 4, 0))]:
    run = simulation[key]
    m = run['metrics']
    assert (run['wallMinutes'], run['reviewWaitMinutes'], run['reviewExecutionMinutes'],
            run['rejectedBy']['gate'], run['rejectedBy']['reviewer']) == expected
    assert run['rejectedBy']['uniqueTickets'] == m['rejectedTickets'] == 4
    assert m['ticketCount'] == 20 and m['rejectRate'] == .2
    assert len(run['workload']) == len(run['fixture']) == 20
    assert all(x['ok'] for x in run['fixture'])
    summary[key] = {'wallMinutes': run['wallMinutes'], 'agentMinutes': m['agentMs']/60000,
                    'averageBusySeats': m['averageBusySeats'], 'reviewWaitMinutes': run['reviewWaitMinutes'],
                    'reviewExecutionMinutes': run['reviewExecutionMinutes'], 'rejectedBy': run['rejectedBy'],
                    'ticketCount': m['ticketCount'], 'rejectRate': m['rejectRate'],
                    'machineMinutes': run['machineMinutes'], 'gateCount': m['gateCount'],
                    'gateMinutes': m['gateMs']/60000, 'roleMinutes': {k: v/60000 for k,v in m['roleMs'].items()}}
save('simulation-comparison.json', {'executions': 2, 'identicalBytes': True,
     'sha256': digest(P / 'simulation.log'), 'fakeAgentProcessesPerExecution': 40,
     'schedulesPerExecution': 3, 'results': summary,
     'shards': [x for x in simulation['after']['machine'] if x['phase'] == 'shard'],
     'qa': [x for x in simulation['after']['events'] if x['phase'] == 'qa-visual'],
     'matchesDocumentation': True, 'documentation': before['docs/hq-simulation.md'],
     'kpi': {'duration60to70': False, 'busySeatsOver5': False, 'reviewWaitUnder15': True, 'rejectRateUnder15Percent': False},
     'limits': ['Đồng hồ logic, không phải thời gian chạy engine thật.',
                'Mỗi lần chạy thực thi 40 fake-agent Codex/Antigravity; hai lịch sau dùng chung lượt fixture thứ hai.',
                'Không đo quota, token, CPU, thời gian spawn hay tài nguyên shard; gate/shard giả định đủ máy.',
                'Giữ 20 vé, 4 lỗi, 7 ghế, phụ thuộc và thời lượng; không đổi mẫu để đạt KPI.',
                'ETA nhánh dài là thứ tự Lead giao vé; engine chỉ bảo đảm priority và peer trong cùng priority.']})

engine = ROOT / 'server/hq/engine.mjs'
assert digest(engine) == before['server/hq/engine.mjs']['sha256']
lines = engine.read_text().splitlines()
excerpt = ['Nguồn: server/hq/engine.mjs', 'SHA256: ' + digest(engine)]
for start, end in [(260, 269), (438, 459), (461, 491), (1003, 1009), (1073, 1096)]:
    excerpt += [''] + [f'{i}: {lines[i-1]}' for i in range(start, end+1)]
(P / 'engine-semantics.log').write_text('\n'.join(excerpt) + '\n')

original = load('t163-style-original.log')
assert original['sha'] == before['server/hq/ui/style.css']['blob']
images = []
for width in [1440, 390]:
    source = ROOT / f'qa/t-103-spacing/metrics-{width}.png'
    copied = P / f'inherited-metrics-{width}.png'
    assert digest(source) == digest(copied)
    size = struct.unpack('>II', copied.read_bytes()[16:24])
    images.append({'path': str(copied.relative_to(ROOT)), 'source': str(source.relative_to(ROOT)),
                   'sha256': digest(copied), 'dimensions': list(size), 'freshCapture': False})
save('ui-provenance.json', {'ticket': 'T-163', 'images': images,
     'visualInspection': 'Đã xem cả hai ảnh; nút tách khỏi trường và kết quả, ghi chú rõ, không thấy tràn ngang.',
     'fixtureOnly': True, 'fixture': before['qa/t-103-spacing/fixture.html'],
     'style': before['server/hq/ui/style.css'], 'styleMatchesOriginalT163Blob': True,
     'originalCommit': 'd58790f3a547ad5888a80b61b1a1db3b50c9d988',
     'inheritedMeasurementsFromCEO': {'widths': [1440, 390], 'fieldToButtonPx': 16,
                                     'buttonToResultPx': 16, 'resultToNotePx': 12,
                                     'emptyResultToNotePx': 12, 'overflow': False, 'focusVisible': True},
     'freshAttempt': {'passed': False, 'reason': 'macOS bootstrap_check_in Permission denied (1100)',
                      'automaticApproval': 'Rejected: approval request failed'},
     'limits': 'Ảnh kế thừa từ kiểm tra CEO, không phải ảnh mới hay UI live. Số trong ảnh là dữ liệu fixture minh họa, không phải KPI mô phỏng.'})

latest = load('integration-branch-final.log')['commit']['sha']
tree = load('integration-tree-latest.log')
remote = {x['path']: x for x in tree['tree'] if x['type'] == 'blob'}
common = sorted(before.keys() & remote.keys())
comparison = {'sha': latest, 'truncated': tree['truncated'], 'comparedCount': len(common),
              'matchingCount': sum(before[x]['blob'] == remote[x]['sha'] for x in common),
              'mismatches': [{'path': x, 'localBlob': before[x]['blob'], 'remoteBlob': remote[x]['sha']}
                             for x in common if before[x]['blob'] != remote[x]['sha']],
              'remoteOnly': sorted(remote.keys()-before.keys()), 'localOnly': sorted(before.keys()-remote.keys())}
save('integration-comparison-latest.json', comparison)
ci = load('ci-run-latest.log')
ci_summary = {k: v for k, v in ci.items() if k != 'jobs'}
ci_summary['jobs'] = [{k: j[k] for k in ['name', 'status', 'conclusion', 'startedAt', 'completedAt']} for j in ci['jobs']]
ci_summary['exactSnapshotRuns'] = load('ci-exact-snapshot-runs.log')
ci_summary['exactSnapshotThreeOSConfirmed'] = False
ci_summary['reason'] = 'Chưa có run cho 82475ff4; run mới thuộc mã khác. Không dùng CI fcc1a055 hay run xanh main thay thế.'
save('ci-summary.json', ci_summary)

checks = {label: load(label+'.result.json') for label in ['unit-tests-cache-isolated', 'eslint-final', 'module-map', 'regressions-t161', 'build', 'simulation', 'simulation-repeat']}
assert all(x['exitCode'] == 0 for x in checks.values())
report = {'ticket': 'T-164', 'agent': 'gpt-6-1-sol', 'at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
          'scope': 'qa/t-103-final/', 'status': 'Đã kiểm local; CI đúng SHA chưa đủ, ảnh mới bị sandbox chặn.',
          'node': '24.22.2', 'npm': '11.19.1',
          'environment': {'TMPDIR': str(ROOT / '.tmp-verify-164-r307'), 'GIT_CEILING_DIRECTORIES': str(ROOT / '.tmp-verify-164-r307'),
                          'NO_PROXY': 'localhost,127.0.0.1,::1', 'no_proxy': 'localhost,127.0.0.1,::1', 'TURBOPACK': 'unset',
                          'CLANG_MODULE_CACHE_PATH': str(ROOT / '.tmp-verify-164-r307/clang-cache'),
                          'SWIFT_MODULECACHE_PATH': str(ROOT / '.tmp-verify-164-r307/swift-cache')},
          'verifiedSnapshot': exact, 'sourceIntegrity': load('source-comparison.json'),
          'accept': checks, 'unit': {'tests': 556, 'pass': 555, 'fail': 0, 'skip': 1,
                                   'skipReason': 'Windows native process cleanup không chạy trên macOS'},
          'initialUnitFailure': {'test': 'the menu bar app type-checks', 'cause': 'Cache Cocoa ngoài sandbox bị EPERM',
                                 'resolution': 'Chuyển cache Clang/Swift vào TMP riêng rồi chạy lại đầy đủ; không sửa nguồn.'},
          't161': {'freshTests': 19, 'freshPass': 19,
                   'regressions': ['Burst chia ui-first/ui-second, bỏ qua vé còn chờ phụ thuộc.',
                                   'Peer cùng priority chạy trước work mới; priority cao hơn vẫn chạy trước peer.'],
                   'controls': ['Gate đang nạp không mất ghế peer.', 'Peer đợi người bận không giữ ghế rảnh vô hạn.',
                                'Giữ direct, work stealing 5 phút, chuyển 429 và gate/review flow.'],
                   'redBeforeEvidence': 'Nhật ký T-161 xác nhận 2 test đỏ trước sửa; lượt này chỉ chạy engine mới, không sửa nguồn để tái hiện bản cũ.'},
          'simulation': 'qa/t-103-final/simulation-comparison.json',
          'engineComparison': {'evidence': 'qa/t-103-final/engine-semantics.log',
                               'rejects': 'Reviewer reject và gate fail đều tăng ticket.rejects; computeMetrics đếm vé duy nhất rejects > 0.',
                               'scheduling': 'poolAssignee tránh ghế đã có vé ready; tick sort priority rồi peer rồi createdAt, choosePeer đồng bộ sau nạp gate.'},
          'ui': 'qa/t-103-final/ui-provenance.json', 'ci': ci_summary,
          'latestIntegrationComparison': comparison,
          'handoff': {'to': 'gpt-6-3-astra', 'messages': ['M-838', 'M-840', 'M-841', 'M-842'],
                      'requiredFollowup': 'Theo dõi CI đúng phiên bản cần nghiệm thu và đủ 3 OS trước aggregate; latest integration khác snapshot đã kiểm.'},
          'productionChanged': False, 'runningServerRestarted': False, 'sourceModified': False,
          'buildDist': '.next-verify', 'buildDistRetained': True,
          'limits': ['Chưa xác nhận CI 3 OS cho đúng 82475ff4.', 'Chưa chụp lại Chromium do sandbox và automatic approval rejection.',
                     'Không nghiệm thu KPI tổng: 84 phút, 3.9286/7 ghế, 20% trả lại đều hụt; chỉ review wait 8 phút đạt.']}
report['artifacts'] = {str(f.relative_to(ROOT)): digest(f) for f in sorted(P.iterdir())
                       if f.is_file() and f.name not in {'report.json', 'report.md', 'SHA256SUMS'}}
save('report.json', report)
text = '''# T-164 — Kiểm toàn dự án sau T-161–163

- Bản đã kiểm: **82475ff4dc5d85932a2e5cbb97a51e3c4e2f37b3**, 858/858 blob khớp GitHub API; SHA256 trước/sau 858 tệp không đổi.
- Node 24.22.2: toàn suite **555 đạt, 1 bỏ qua Windows, 0 lỗi**; ESLint, module-map, 19/19 hồi quy và build webpack `.next-verify` đều thoát 0. Giữ nguyên dist.
- Lần đầu Swift không ghi cache Cocoa ngoài sandbox; chuyển cache vào TMP riêng rồi chạy lại đầy đủ thành công, không sửa nguồn.

| Lịch | Phút đợt | Ghế bận / 7 | Chờ / chạy review | Gate / reviewer / vé duy nhất bị trả |
|---|---:|---:|---:|---:|
| Trước | 115 | 3,4783 | 31 / 48 | 0 / 4 / 4 |
| Sau FIFO | 84 | 3,9286 | 18 / 8 | 4 / 0 / 4 |
| Sau ưu tiên peer | 84 | 3,9286 | 8 / 8 | 4 / 0 / 4 |

Hai lần gọi script cho JSON trùng byte, mỗi lần chạy 40 tiến trình fake-agent Codex/Antigravity. Mẫu giữ 20 vé, 4 lỗi, 7 ghế. Bốn shard logic 69–74, QA nhìn 74–84. Khớp docs và quy tắc engine: gate fail cũng tăng rejects; tổng vé duy nhất bị trả là 4/20 = 20%. Đạt chờ review <15 phút; hụt đích 60–70 phút, >5/7 ghế và <15% trả lại. Đây là mô phỏng đồng hồ logic, không đo quota, token, CPU, spawn hay thời gian engine thực.

Hai hồi quy T-161 qua trên engine hiện tại: burst tận dụng ghế rảnh và peer cùng priority có lượt trước việc mới. Các đối chứng priority cao hơn, gate đang nạp, peer bận, direct, work stealing, 429 và gate/review cũng qua. Không tái sửa engine để chạy bản cũ; bằng chứng đỏ trước sửa lấy từ nhật ký T-161.

Đã xem ảnh desktop 1440 và mobile 390 được CEO kiểm ở T-163, sao chép nguyên byte vào phạm vi ticket. CSS hiện tại khớp blob CSS bản T-163. Khoảng cách 16/16/12px, kết quả rỗng 12px, không tràn và focus-visible là số đo kế thừa từ CEO; ảnh mới bị macOS chặn Chromium. Hệ thống duyệt tự động từ chối chạy ngoài sandbox (`approval request failed`). Ảnh là fixture, không phải UI live; các con số trong ảnh chỉ minh họa.

Chưa có run CI cho đúng SHA 82475ff4 (gh run list --commit trả []). CI mới thuộc các bản T-122/T-167 khác snapshot local, đã lưu đối chiếu blob từng tệp và tình trạng job. Không dùng fcc1a055 hoặc run xanh cũ thay thế. Đã báo Lead theo dõi CI đúng phiên bản và đủ 3 OS trước aggregate; không push, restart hay triển khai production.

Chi tiết và hash bằng chứng: `report.json`, `SHA256SUMS`; số đo: `simulation-comparison.json`; trạng thái CI tại thời điểm chốt: `ci-summary.json`; nguồn ảnh và giới hạn: `ui-provenance.json`.
'''
(P / 'report.md').write_text(text)
hashes = [f'{digest(f)}  {f.relative_to(ROOT)}' for f in sorted(P.iterdir()) if f.is_file() and f.name != 'SHA256SUMS']
(P / 'SHA256SUMS').write_text('\n'.join(hashes) + '\n')
print('report.json SHA256', digest(P / 'report.json'))
print('latest comparison:', json.dumps(comparison, ensure_ascii=False))
print('latest CI:', ci['headSha'], ci['status'], ci['conclusion'])
