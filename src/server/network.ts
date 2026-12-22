/** 192.0.2.44 → 192.0.2.x. Enough to tell "at school" from "somewhere else". */
export function networkOf(address: string): string | null {
  const v4 = /^(\d+\.\d+\.\d+)\.\d+$/.exec(address);
  if (v4) return `${v4[1]}.x`;
  return address.includes(":") ? `${address.split(":").slice(0, 3).join(":")}::x` : null;
}
