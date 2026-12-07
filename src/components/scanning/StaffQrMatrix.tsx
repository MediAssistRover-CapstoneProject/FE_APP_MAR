import React from 'react';
import Svg, { Rect } from 'react-native-svg';

export function StaffQrMatrix({ rows }: { rows: string[] }) {
  return (
    <Svg width={250} height={250} viewBox={`0 0 ${rows.length} ${rows.length}`}>
      <Rect width={rows.length} height={rows.length} fill="white" />
      {rows.map((row, y) => row.split('').map((value, x) =>
        value === '1' ? <Rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="black" /> : null
      ))}
    </Svg>
  );
}
