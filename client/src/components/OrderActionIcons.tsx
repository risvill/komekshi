import Svg, { Path, Rect } from 'react-native-svg';

type IconProps = {
  size?: number;
  color?: string;
};

export function EditIcon({
  size = 26,
  color = '#555555',
}: IconProps) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
    >
      <Path
        d="M9 38 Q7 39 8 35 L11 25 L29 7 Q33 3 37 7 L40 10 Q44 14 40 18 L22 36Z"
        stroke={color}
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      <Path
        d="M26 11 L36 21 M11 27 L20 36"
        stroke={color}
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function CopyIcon({
  size = 26,
  color = '#555555',
}: IconProps) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
    >
      <Rect
        x={5}
        y={4}
        width={28}
        height={29}
        rx={7}
        stroke={color}
        strokeWidth={2.6}
      />

      <Rect
        x={14}
        y={12}
        width={29}
        height={29}
        rx={7}
        fill="#FFFFFF"
        stroke={color}
        strokeWidth={2.6}
      />
    </Svg>
  );
}