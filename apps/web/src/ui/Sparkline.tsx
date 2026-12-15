interface Props {
  values: number[];
  width?: number;
  height?: number;
  color?: string;
  min?: number;
  max?: number;
  fill?: boolean;
}

/** 최근 이력 미니 트렌드 */
export function Sparkline({ values, width = 90, height = 22, color = '#38bdf8', min, max, fill = true }: Props) {
  if (values.length < 2) return <svg width={width} height={height} />;
  let lo = min ?? Math.min(...values);
  let hi = max ?? Math.max(...values);
  if (hi - lo < 1e-6) {
    hi += 1;
    lo -= 1;
  }
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => [i * step, height - 2 - ((v - lo) / (hi - lo)) * (height - 4)] as const);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  return (
    <svg width={width} height={height} className="spark">
      {fill && <path d={`${d}L${width},${height}L0,${height}Z`} fill={color} opacity={0.12} />}
      <path d={d} fill="none" stroke={color} strokeWidth={1.4} strokeLinejoin="round" />
      <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={2} fill={color} />
    </svg>
  );
}
