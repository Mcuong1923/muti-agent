import json
from pathlib import Path

p = Path('qa/t-103-final')
local = json.loads((p / 'source-before.json').read_text())['files']
for suffix, sha in [('a16', 'a16af3c3d1f71538b131f9a8f925441263469e15'),
                    ('82475', '82475ff4dc5d85932a2e5cbb97a51e3c4e2f37b3'),
                    ('a834', 'a834b29449445f5f73d7af417f2e1b0e4b2d6313')]:
    tree = json.loads((p / f'integration-tree-{suffix}.log').read_text())
    remote = {x['path']: x for x in tree['tree'] if x['type'] == 'blob'}
    common = sorted(local.keys() & remote.keys())
    result = {'sha': sha, 'truncated': tree.get('truncated'), 'localCount': len(local),
              'remoteBlobCount': len(remote), 'comparedCount': len(common),
              'matchingCount': sum(local[x]['blob'] == remote[x]['sha'] for x in common),
              'mismatches': [{'path': x, 'localBlob': local[x]['blob'], 'remoteBlob': remote[x]['sha']}
                             for x in common if local[x]['blob'] != remote[x]['sha']],
              'localOnly': sorted(local.keys() - remote.keys()),
              'remoteOnly': sorted(remote.keys() - local.keys())}
    (p / f'integration-comparison-{suffix}.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result, indent=2))
ci = json.loads((p / 'ci-run-progress.log').read_text())
print('CI', ci['status'], ci['conclusion'])
for job in ci['jobs']:
    print(job['name'], job['status'], job['conclusion'])
