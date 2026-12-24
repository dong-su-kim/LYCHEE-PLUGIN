// 압축 없이 묶는 작은 zip 만들기: zip([[경로, 글자]]) → Blob
const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = bytes => { let c = 0xFFFFFFFF; for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

export function zip(files) {
  const enc = new TextEncoder();
  const d = new Date();
  const time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1;
  const date = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate();
  const body = [], dir = [];
  let at = 0;
  const record = (size, fields) => {
    const v = new DataView(new ArrayBuffer(size));
    let p = 0;
    fields.forEach(([bytes, n]) => { if (bytes === 4) v.setUint32(p, n, true); else v.setUint16(p, n, true); p += bytes; });
    return new Uint8Array(v.buffer);
  };
  files.forEach(([name, text]) => {
    const n = enc.encode(name), data = enc.encode(text);
    // 판 20, 이름은 UTF-8(0x0800), 압축 없음
    const common = [[2, 20], [2, 0x0800], [2, 0], [2, time], [2, date], [4, crc32(data)], [4, data.length], [4, data.length], [2, n.length], [2, 0]];
    const head = record(30, [[4, 0x04034b50], ...common]);
    dir.push(record(46, [[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), n);
    body.push(head, n, data);
    at += head.length + n.length + data.length;
  });
  const dirSize = dir.reduce((s, x) => s + x.length, 0);
  const end = record(22, [[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, dirSize], [4, at], [2, 0]]);
  return new Blob([...body, ...dir, end], { type: 'application/zip' });
}
