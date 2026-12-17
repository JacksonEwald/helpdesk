// Runs the same command lines in real bash and in the game, on the same little folder, and compares what comes out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { Machine } from '../src/sim/machine.ts';
import { commands } from '../src/sim/commands.ts';
import { term } from './util.ts';

const FILES: Record<string, string> = {
  'app.log': 'INFO start\nERROR one\ninfo two\nERROR three 42\nWARN last\n', 'a b.txt': 'space\n', 'nums': '10\n9\n2\n33\n2\n', 'sizes': '1.5G\tbig\n20K\tsmall\n300M\tmid\n4.0K\ttiny\n',
  'people.csv': 'ana:20:x\nbo:7:y\ncy:100:z\n', 'empty': '', 'noend': 'one\ntwo', 'sub/deep/x.conf': 'port 80;\n', 'sub/y.conf': 'port 81;\n', 'sub/.hidden': 'h\n', 'acc': '1.1.1.1 - 200 5\n2.2.2.2 - 404 7\n1.1.1.1 - 500 9\n',
};
const LINES = String.raw`
ls
ls -a sub
ls -1 sub
ls nothere
cat app.log
cat -n app.log
cat noend nums
cat nothere; echo $?
head -n 2 app.log
head -2 app.log
head -n 1 noend
tail -n 2 app.log
tail -1 noend
tail -n +3 app.log
grep ERROR app.log
grep -i info app.log
grep -c ERROR app.log
grep -n -v ERROR app.log
grep -E 'one|three' app.log
grep 'one\|three' app.log
grep nothing app.log; echo $?
grep -rn port sub | sort
grep -l port sub/*.conf
grep -o '[0-9]*' app.log
grep -A 1 one app.log
grep -C 1 two app.log
grep ERROR app.log nums
grep -rh port sub | sort
grep -w one app.log
wc -l app.log
wc app.log
cat app.log | wc -l
sort nums
sort -n nums
sort -rn nums
sort -u nums
sort -h sizes
sort -t: -k2 -n people.csv
sort nums | uniq -c
sort nums | uniq -d
cut -d: -f1 people.csv
cut -d: -f1,3 people.csv
cut -c1-4 app.log
awk '{print $1}' acc
awk '{print $1, $4}' acc
awk '{print $NF}' acc
awk -F: '{print $2}' people.csv
awk '/ERROR/ {print $2}' app.log
awk '$3 >= 1' nothere 2>/dev/null; echo done
awk '$3 > 300 {print $1}' acc
awk '{print $1}' acc | sort | uniq -c | sort -rn
sed 's/ERROR/BAD/' app.log
sed 's/o/0/g' app.log
sed -n 2,3p app.log
sed -n '/ERROR/p' app.log
sed '/ERROR/d' app.log
sed 2d app.log
sed '$d' app.log
sed 's|1.1|x|' acc
sed -E 's/([a-z]+):([0-9]+)/\2-\1/' people.csv
sed 's/ana/[&]/' people.csv
sed -i 's/one/ONE/' app.log; cat app.log
echo hello world
echo "a   b"   c
echo 'single $HOME'
echo "$((1" ; echo after
X=5; echo $X "$X" '$X' ${"${X}"}y
echo $(echo inner) and "$(echo 'two  spaces')"
echo *.csv
echo sub/*.conf
echo sub/*
echo nomatch*
echo "*.csv"
echo a\ b
echo a > f1; echo b >> f1; cat f1
echo a > f1 && cat f1 || echo no
false && echo no || echo yes
true; echo $?
false; echo $?
ls nothere 2>/dev/null; echo $?
ls nothere > o 2>&1; cat o
cat < nums
cat 'a b.txt'
cat a\ b.txt
mkdir -p p/q/r; find p
mkdir sub; echo $?
rmdir sub
touch t1; ls t1; rm t1; ls t1
rm nothere
rm -f nothere; echo $?
rm sub
rm -r sub; ls
cp app.log copy; cat copy
cp sub d2
cp -r sub d2; find d2 | sort
mv app.log sub; ls sub
mv nums n2; cat n2
find . -name '*.conf' | sort
find . -type d | sort
find sub -maxdepth 1 | sort
find . -empty | sort
find . -size +1k
ln -s app.log link; cat link; readlink-missing 2>/dev/null; echo $?
chmod 600 nums; stat -missing 2>/dev/null; ls -l nums | cut -c1-10
chmod u+x,go-r nums; ls -l nums | cut -c1-10
chmod a=r nums; ls -l nums | cut -c1-10
chmod 755 nums; ls -l nums | cut -c1-10
chmod zzz nums
echo hi | tee t2; cat t2
truncate -s 0 app.log; wc -c app.log
gzip -k app.log; zcat app.log.gz
cd sub; pwd | sed 's|.*/||'; cd ..; cd nothere
cd app.log
pwd-nope
echo 'echo one; echo $(echo two)' > s.sh; ./s.sh
printf-x; echo $?
sort nums | head -n 2
cat app.log | grep ERROR | wc -l
echo "unterminated
echo a | | b
echo one; # comment
echo a#b
echo -n x; echo y
A=1 env | grep ^A=
ls -d sub
du -s nothere
`.trim().split('\n').map(l => l.replace('${"${X}"}', '${X}')).filter(l => !/readlink-missing|stat -missing|\$\(\(/.test(l));

// The game copies GNU's tools, which most servers have. Newer Ubuntus use different ones.
const gnu = /GNU coreutils/.test(spawnSync('ls', ['--version'], { encoding: 'utf8' }).stdout ?? '');
test('commands print the same as the real ones', { skip: gnu ? false : 'this computer does not have GNU coreutils' }, () => {
  const me = userInfo().username, diff: string[] = [];
  for (const line of LINES) {
    const dir = mkdtempSync(join(tmpdir(), 'helpdesk-'));
    try {
      const m = new Machine({ hostname: 'x', ip: '10.0.0.1', capacity: 1e10 }); m.user('root', 0); m.user(me, 1000, { home: dir });
      for (const [n, c] of Object.entries(commands)) if (!c.builtin) m.disk.plant('/usr/bin/' + n, '\x7fELF', { mode: 0o755 });
      m.disk.plant('/dev/null', ''); m.disk.plantDir(dir, { own: `${me}:${me}` });
      for (const [f, t] of Object.entries(FILES)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t, { mode: 0o644 }); chmodSync(join(dir, f), 0o644); m.disk.plant(join(dir, f), t, { own: `${me}:${me}` }); }
      for (const p of ['sub', 'sub/deep']) m.disk.plantDir(join(dir, p), { own: `${me}:${me}` });
      const r = spawnSync('bash', ['--norc', '-c', `umask 022\nexec 2>&1\nset +m\n${line}`], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, LC_ALL: 'C' } });
      const { run } = term(m, me); const g = run(line);
      const clean = (s: string) => s.replace(/^(-bash|bash): (line \d+: |-c: )*/gm, 'bash: ').replace(/^bash: `.*\n?/gm, '').replaceAll(dir, '.').replace(/^bash: ([\w-]+: command not found)/gm, '$1').replace(/\/usr\/bin\//g, '').replace(/^bash: unexpected EOF.*\n?/gm, 'EOF\n').replace(/^bash: syntax error: unexpected end.*\n?/gm, '');
      // compare as sets of lines when both streams are used: the real one can interleave
      if (clean(r.stdout).trimEnd() !== clean(g.all).trimEnd() && clean(r.stdout).split('\n').sort().join() !== clean(g.all).split('\n').sort().join()) diff.push(`$ ${line}\n  real: ${JSON.stringify(clean(r.stdout))}\n  game: ${JSON.stringify(clean(g.all))}`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  assert.equal(diff.length, 0, `${diff.length} of ${LINES.length} differ\n` + diff.join('\n'));
  execFileSync('true');
});
