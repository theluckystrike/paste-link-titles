// Bypass probes of the self address check (s1112a P1). Each page names a private host in another spelling.
import { expect, it } from 'vitest';
import { pointsToSkipped } from '../src/title';
const probes: [string, boolean][] = [
 ['<link rel="alternate canonical" href="http://10.0.0.1/">', true],
 ["<link rel='canonical' href='http://10.0.0.1/'>", true],
 ['<link rel=canonical href=http://10.0.0.1/>', true],
 ['<link href="http://10.0.0.1/" rel="canonical">', true],
 ['<link rel="canonical" href="//10.0.0.1/x">', true],
 ['<link rel="canonical" href="http://[::1]/">', true],
 ['<link rel="canonical" href="http://2130706433/">', true],
 ['<link rel="canonical" href="http://0x7f.1/">', true],
 ['<link rel="canonical" href="http://localhost./">', true],
 ['<link rel="canonical" href="  http://10.0.0.1/  ">', true],
 ['<link rel="canonical" href="http&#58;//10.0.0.1/">', true],
 ['<link\nrel="canonical"\nhref="http://10.0.0.1/">', true],
 ['<link rel="canonical" href="http://user@10.0.0.1/">', true],
 ['<meta content="http://10.0.0.1/" property="og:url">', true],
 ['<link rel="canonical" href="https://example.com/">', false],
];
for (const [h, want] of probes) it(h, () => expect(pointsToSkipped(h, 'https://pub.example.com/x', 'localhost')).toBe(want));
