// GLB 요약: 노드 트리, 재질 계수/텍스처, 이미지 크기
import { readFileSync } from 'node:fs';
const buf = readFileSync(process.argv[2]);
const len = buf.readUInt32LE(12);
const j = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
const full = process.argv.includes('--materials');
console.log('size', (buf.length / 1e6).toFixed(2), 'MB, nodes', j.nodes.length, 'meshes', j.meshes.length, 'materials', j.materials?.length, 'images', j.images?.length, 'ext', j.extensionsUsed);
for (const i of j.scenes[0].nodes) console.log('root', j.nodes[i].name, 'children', j.nodes[i].children?.length ?? 0);
if (full) for (const m of j.materials ?? []) console.log(m.name, JSON.stringify(m.pbrMetallicRoughness), m.normalTexture ? 'normal×' + (m.normalTexture.scale ?? 1) : '', m.extensions ? Object.keys(m.extensions) : '');
