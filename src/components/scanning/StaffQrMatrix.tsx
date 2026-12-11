import React, { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

export function StaffQrMatrix({ rows, size: displaySize }: { rows: string[]; size?: number }) {
  const { width } = useWindowDimensions();
  const size = displaySize ?? Math.min(250, Math.max(1, width - 108));
  // Fill all dark modules in one pass so fractional display scales do not leave seams between cells.
  const modules = useMemo(() => {
    const runs: string[] = [];
    rows.forEach((row, y) => {
      for (const run of row.matchAll(/1+/g)) {
        runs.push(`M${run.index} ${y}h${run[0].length}v1H${run.index}z`);
      }
    });
    return runs.join(' ');
  }, [rows]);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${rows.length} ${rows.length}`}>
      <Rect width={rows.length} height={rows.length} fill="white" />
      <Path d={modules} fill="black" />
    </Svg>
  );
}
